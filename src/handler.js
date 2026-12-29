import { fetchStats } from "./github.js";
import { calculateRank } from "./rank.js";
import { renderCard, renderDegraded } from "./svg.js";
import {
  CircuitBreaker,
  ConcurrencyGate,
  LruMap,
  etagFor,
  ifNoneMatchMatches,
  safeReason,
} from "./reliability.js";
import { MemoryStore } from "./store.js";
import {
  FixedWindowLimiter,
  Metrics,
  TokenBucket,
  hashKey,
  jitteredFreshMs,
} from "./scale.js";

// Reliability design, the whole point of this service:
// 1. Long edge cache with stale while revalidate and stale if error.
// 2. Bounded in memory last good card, or a persistent store adapter
//    (Cloudflare Cache API or KV) so stale fallback survives restarts.
// 3. Request coalescing, a concurrency gate, and a circuit breaker so
//    upstream load stays bounded even under a username flood.
// 4. Degraded SVG on total failure. GET always returns a valid image
//    with status 200, so a profile never shows a broken icon.
// 5. Never silent wrong data: stale age, source, and partial state are
//    in headers, partial and search based cards carry a footnote, and
//    stale data older than the max stale age is not served at all.

export const RELIABILITY_DEFAULTS = {
  freshMs: 6 * 60 * 60 * 1000,
  swrMs: 24 * 60 * 60 * 1000,
  maxStaleMs: 7 * 24 * 60 * 60 * 1000,
  partialFreshMs: 5 * 60 * 1000,
  negativeMs: 10 * 60 * 1000,
  maxEntries: 5000,
  maxBytes: 16 * 1024 * 1024,
  maxConcurrentUpstream: 8,
  // Scale admission control, per instance. Budget is GitHub points
  // per hour at the assumed cost per refresh, reserve below the
  // 5000 point operator limit so refresh stops before GitHub does.
  upstreamBudgetPerHour: 3500,
  upstreamBurst: 500,
  assumedCostPerRefresh: 1,
  perIpUpstreamPerMinute: 30,
  perUsernameUpstreamPerHour: 12,
  freshnessJitter: 0.1,
  upstreamQueueLimit: 0,
  upstreamQueueTimeoutMs: 3000,
  breakerThreshold: 3,
  breakerOpenMs: 60_000,
};

const USERNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const REPO_RE = /^[a-zA-Z0-9._-]{1,100}$/;

const defaultStore = new MemoryStore({
  maxEntries: RELIABILITY_DEFAULTS.maxEntries,
  maxBytes: RELIABILITY_DEFAULTS.maxBytes,
});
const negativeCache = new LruMap({ maxEntries: 5000, maxBytes: 2 * 1024 * 1024, sizeOf: () => 64 });
const attemptCache = new LruMap({ maxEntries: 5000, maxBytes: 2 * 1024 * 1024, sizeOf: () => 64 });
const metrics = new Metrics();
const ipLimiter = new FixedWindowLimiter({
  limit: RELIABILITY_DEFAULTS.perIpUpstreamPerMinute,
  windowMs: 60_000,
});
const usernameLimiter = new FixedWindowLimiter({
  limit: RELIABILITY_DEFAULTS.perUsernameUpstreamPerHour,
  windowMs: 60 * 60 * 1000,
});
const upstreamBudget = new TokenBucket({
  capacity: RELIABILITY_DEFAULTS.upstreamBurst,
  refillPerHour: RELIABILITY_DEFAULTS.upstreamBudgetPerHour,
});
const inflight = new Map();
const background = new Set();
const breaker = new CircuitBreaker({
  failureThreshold: RELIABILITY_DEFAULTS.breakerThreshold,
  openMs: RELIABILITY_DEFAULTS.breakerOpenMs,
});
const gate = new ConcurrencyGate(RELIABILITY_DEFAULTS.maxConcurrentUpstream);

const SECURITY_HEADERS = {
  "content-type": "image/svg+xml; charset=utf-8",
  "content-security-policy": "default-src 'none'; sandbox",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "cross-origin",
};

function cacheControl(freshSeconds, swrSeconds) {
  return `public, max-age=${freshSeconds}, s-maxage=${freshSeconds}, stale-while-revalidate=${swrSeconds}, stale-if-error=${swrSeconds}`;
}

// Cache key normalization: unknown parameters are ignored so they
// cannot bust the cache, username and repo names are case folded,
// exclude_repo is deduplicated, sorted, validated, and capped.
export const CACHE_SECONDS_DEFAULT = 21600;
export const CACHE_SECONDS_MIN = 300;
export const CACHE_SECONDS_MAX = 21600;

export function normalizeParams(params, nowMs) {
  const username = (params.get("username") ?? "").trim();
  const cacheSecondsRaw = params.get("cache_seconds");
  const cacheSecondsParsed = cacheSecondsRaw === null ? NaN : Number(cacheSecondsRaw);
  const hasCacheSeconds = Number.isFinite(cacheSecondsParsed);
  const cacheSeconds = hasCacheSeconds
    ? Math.min(CACHE_SECONDS_MAX, Math.max(CACHE_SECONDS_MIN, Math.floor(cacheSecondsParsed)))
    : CACHE_SECONDS_DEFAULT;
  const includeAllCommits = params.get("include_all_commits") === "true";
  const yearRaw = params.get("commits_year") ?? "";
  const currentYear = new Date(nowMs).getUTCFullYear();
  const commitsYear =
    /^\d{4}$/.test(yearRaw) && Number(yearRaw) >= 2008 && Number(yearRaw) <= currentYear
      ? yearRaw
      : undefined;
  const excludeRepos = [
    ...new Set(
      (params.get("exclude_repo") ?? "")
        .split(",")
        .map((name) => name.trim().toLowerCase())
        .filter((name) => REPO_RE.test(name)),
    ),
  ]
    .sort()
    .slice(0, 50);
  // cache_seconds controls freshness only, never the data key, so a
  // short cache profile and a default public card share one last
  // good entry and one coalesced upstream refresh.
  const key = [username.toLowerCase(), includeAllCommits ? "all" : "year", commitsYear ?? "", excludeRepos.join(",")].join("|");
  return { username, includeAllCommits, commitsYear, excludeRepos, cacheSeconds, hasCacheSeconds, key };
}

async function respond(body, { method, ifNoneMatch, status = 200, headers = {} }) {
  const etag = headers.etag ?? (await etagFor(body));
  const allHeaders = { ...SECURITY_HEADERS, ...headers, etag };
  if (status === 200 && ifNoneMatchMatches(ifNoneMatch, etag)) {
    return new Response(null, { status: 304, headers: allHeaders });
  }
  if (method === "HEAD") {
    return new Response(null, {
      status,
      headers: { ...allHeaders, "content-length": String(new TextEncoder().encode(body).length) },
    });
  }
  return new Response(body, { status, headers: allHeaders });
}

function entryHeaders(entry, nowMs, cfg, cacheState, extra = {}, freshMsOverride) {
  const ageSeconds = Math.max(0, Math.floor((nowMs - entry.at) / 1000));
  const freshFor = entry.partial ? cfg.partialFreshMs : (freshMsOverride ?? cfg.freshMs);
  const remainingFresh = Math.max(0, Math.floor((freshFor - (nowMs - entry.at)) / 1000));
  const isStale = cacheState.startsWith("stale");
  return {
    "cache-control": isStale
      ? cacheControl(60, Math.floor(cfg.swrMs / 1000))
      : cacheControl(freshMsOverride ? remainingFresh : Math.max(60, remainingFresh), Math.floor(cfg.swrMs / 1000)),
    age: String(ageSeconds),
    "x-cache": cacheState,
    "x-stats-source": entry.source ?? "unknown",
    ...(entry.partial ? { "x-stats-partial": "true" } : {}),
    ...(isStale ? { "x-stale-age": String(ageSeconds) } : {}),
    ...(entry.etag ? { etag: entry.etag } : {}),
    ...extra,
  };
}

export async function handleStats(url, options = {}) {
  const {
    fetchFn = fetch,
    token,
    multiPageStars = false,
    method: methodOption,
    headers: headerOption,
    store = defaultStore,
    waitUntil,
    policy,
    config = {},
    clientIp,
    metrics: metricsOption,
  } = options;
  const cfg = { ...RELIABILITY_DEFAULTS, ...config };
  const m = metricsOption ?? metrics;
  breaker.failureThreshold = cfg.breakerThreshold;
  breaker.openMs = cfg.breakerOpenMs;
  gate.max = cfg.maxConcurrentUpstream;
  ipLimiter.limit = cfg.perIpUpstreamPerMinute;
  usernameLimiter.limit = cfg.perUsernameUpstreamPerHour;
  upstreamBudget.configure({
    capacity: cfg.upstreamBudgetPerHour === 0 ? 0 : cfg.upstreamBurst,
    refillPerHour: cfg.upstreamBudgetPerHour,
  });
  m.inc("requests");
  const nowMs = typeof options.now === "function" ? options.now() : (options.now ?? Date.now());
  const method = (methodOption ?? "GET").toUpperCase();
  const requestHeaders = headerOption instanceof Headers ? headerOption : new Headers(headerOption ?? {});
  const ifNoneMatch = requestHeaders.get("if-none-match");
  const reply = (body, opts) => respond(body, { method, ifNoneMatch, ...opts });

  if (method !== "GET" && method !== "HEAD") {
    return reply(renderDegraded("Use GET to fetch a stats card."), {
      status: 405,
      headers: { "cache-control": "no-store", allow: "GET, HEAD" },
    });
  }

  const { username, includeAllCommits, commitsYear, excludeRepos, cacheSeconds, hasCacheSeconds, key } = normalizeParams(
    new URL(url).searchParams,
    nowMs,
  );
  // An explicit cache_seconds can only shorten freshness, bounded
  // 300 to 21600 seconds. No parameter keeps the deployment default,
  // 21600 seconds here and longer in public scale mode.
  const requestedFreshMs = hasCacheSeconds ? Math.min(cfg.freshMs, cacheSeconds * 1000) : undefined;
  if (!USERNAME_RE.test(username)) {
    m.inc("invalid");
    return reply(renderDegraded("Add ?username=your-github-name to see stats."), {
      headers: { "cache-control": cacheControl(300, 3600), "x-cache": "invalid" },
    });
  }

  let hit;
  try {
    hit = await store.get(key);
  } catch {
    hit = undefined;
  }
  if (hit && (typeof hit.svg !== "string" || !Number.isFinite(hit.at))) hit = undefined;
  if (hit && nowMs - hit.at > cfg.maxStaleMs) {
    hit = undefined;
    Promise.resolve(store.delete(key)).catch(() => {});
  }
  const freshFor = hit?.partial
    ? cfg.partialFreshMs
    : (requestedFreshMs ?? jitteredFreshMs(key, cfg.freshMs, cfg.freshnessJitter));
  if (hit && nowMs - hit.at < freshFor) {
    m.inc("fresh");
    return reply(hit.svg, { headers: entryHeaders(hit, nowMs, cfg, "fresh", {}, requestedFreshMs) });
  }

  const negative = negativeCache.get(key);
  if (!hit && negative && nowMs - negative.at < cfg.negativeMs) {
    m.inc("negative");
    return reply(negative.svg, {
      headers: {
        "cache-control": cacheControl(60, 300),
        "x-cache": "negative",
        "x-stale-reason": negative.reason,
      },
    });
  }

  const revalidate = () => {
    const existing = inflight.get(key);
    if (existing) return existing;
    const task = (async () => {
      // Admission control, leader only: coalesced followers above
      // never reach here, so a viral profile cannot trip its own
      // per username limit. Blocked refresh serves stale or
      // degraded, it never queues and never calls upstream.
      const admissionCost = token ? cfg.assumedCostPerRefresh : 6;
      if (clientIp) {
        const ipCheck = ipLimiter.allow(hashKey(clientIp), nowMs);
        if (!ipCheck.allowed) {
          m.inc("abuse_blocked_ip");
          const err = new Error("per ip upstream limit");
          err.code = "ABUSE_LIMIT";
          err.retryAfterSeconds = ipCheck.retryAfterSeconds;
          throw err;
        }
      }
      const userCheck = usernameLimiter.allow(username.toLowerCase(), nowMs);
      if (!userCheck.allowed) {
        m.inc("abuse_blocked_username");
        const err = new Error("per username upstream limit");
        err.code = "ABUSE_LIMIT";
        err.retryAfterSeconds = userCheck.retryAfterSeconds;
        throw err;
      }
      const budgetCheck = upstreamBudget.tryConsume(admissionCost, nowMs);
      if (!budgetCheck.allowed) {
        m.inc("budget_blocked");
        const err = new Error("upstream budget reserve");
        err.code = "BUDGET_LIMIT";
        err.retryAfterSeconds = budgetCheck.retryAfterSeconds;
        throw err;
      }
      if (!breaker.tryAcquire(nowMs)) {
        const err = new Error("circuit open");
        err.code = "CIRCUIT_OPEN";
        err.retryAfterSeconds = breaker.retryAfterSeconds(nowMs);
        throw err;
      }
      const gateAcquired = await gate.acquire({
        maxQueue: cfg.upstreamQueueLimit,
        timeoutMs: cfg.upstreamQueueTimeoutMs,
      });
      if (!gateAcquired) {
        breaker.abandonProbe();
        upstreamBudget.consumeAdditional(-admissionCost, nowMs);
        m.inc("busy_blocked");
        const err = new Error("upstream busy");
        err.code = "UPSTREAM_BUSY";
        err.retryAfterSeconds = 30;
        throw err;
      }
      m.inc("upstream_attempts");
      try {
        const stats = await fetchStats(username, {
          fetchFn,
          token,
          includeAllCommits,
          commitsYear,
          excludeRepos,
          multiPageStars,
          policy,
        });
        breaker.recordSuccess();
        m.inc("upstream_success");
        if (Number.isFinite(stats.rateLimitCost)) {
          m.inc("graphql_points", stats.rateLimitCost);
          // Learn the real cost: spend any excess over the assumed
          // cost from the budget as debt, refund any saving.
          const delta = stats.rateLimitCost - admissionCost;
          if (delta > 0) upstreamBudget.consumeAdditional(delta, nowMs);
          else if (delta < 0) upstreamBudget.consumeAdditional(delta, nowMs);
        }
        const svg = renderCard(stats, calculateRank({ ...stats, all_commits: includeAllCommits }));
        const entry = {
          svg,
          at: nowMs,
          source: stats.source ?? "unknown",
          partial: Boolean(stats.partial),
          etag: await etagFor(svg),
        };
        const downgrade =
          hit && !hit.partial && hit.source === "graphql" &&
          (entry.partial || entry.source !== "graphql");
        if (!downgrade) {
          try {
            await store.set(key, entry, Math.floor(cfg.maxStaleMs / 1000));
          } catch {
            // Persistence failure is not a card failure.
          }
        }
        return { entry, downgrade: Boolean(downgrade) };
      } catch (err) {
        m.inc("upstream_failure");
        // Client errors such as a missing user do not count toward
        // the breaker, a flood of bad usernames must not deny real
        // users. Rate limits and upstream failures do count.
        if (
          err.code !== "CIRCUIT_OPEN" &&
          err.code !== "UPSTREAM_BUSY" &&
          !err.notFound &&
          !(typeof err.status === "number" && err.status >= 400 && err.status < 500 && !err.rateLimited)
        ) {
          breaker.recordFailure(nowMs);
        } else {
          breaker.abandonProbe();
        }
        throw err;
      } finally {
        gate.release();
      }
    })();
    inflight.set(key, task);
    const cleanup = () => {
      if (inflight.get(key) === task) inflight.delete(key);
    };
    task.then(cleanup, cleanup);
    return task;
  };

  if (hit && nowMs - hit.at < cfg.swrMs) {
    // Background revalidation cooldown per key, so a failing
    // upstream is retried at most every 5 minutes per card.
    const lastAttempt = attemptCache.get(key);
    if (lastAttempt && nowMs - lastAttempt.at < 5 * 60 * 1000) {
      m.inc("stale_revalidate");
      return reply(hit.svg, { headers: entryHeaders(hit, nowMs, cfg, "stale-revalidate", {}, requestedFreshMs) });
    }
    attemptCache.set(key, { at: nowMs });
    const task = revalidate().catch(() => {});
    background.add(task);
    task.finally(() => background.delete(task));
    if (waitUntil) waitUntil(task);
    m.inc("stale_revalidate");
    return reply(hit.svg, { headers: entryHeaders(hit, nowMs, cfg, "stale-revalidate", {}, requestedFreshMs) });
  }

  try {
    const { entry, downgrade } = await revalidate();
    if (downgrade) {
      m.inc("stale");
      return reply(hit.svg, {
        headers: entryHeaders(hit, nowMs, cfg, "stale", {
          "x-stale-reason": entry.partial ? "partial" : "rest-search",
        }, requestedFreshMs),
      });
    }
    m.inc("miss");
    return reply(entry.svg, { headers: entryHeaders(entry, nowMs, cfg, "miss", {}, requestedFreshMs) });
  } catch (err) {
    const reason = safeReason(err);
    if (hit) {
      m.inc("stale");
      return reply(hit.svg, {
        headers: entryHeaders(hit, nowMs, cfg, "stale", {
          "x-stale-reason": reason,
          ...(err.retryAfterSeconds ? { "retry-after": String(err.retryAfterSeconds) } : {}),
        }, requestedFreshMs),
      });
    }
    const message =
      reason === "not-found"
        ? "GitHub user not found. Check the username."
        : reason === "rate-limited" || reason === "circuit-open" || reason === "busy" || reason === "abuse-limit" || reason === "budget-limit"
          ? "Stats are refreshing. Check back in a few minutes."
          : "Stats temporarily unavailable. Check back soon.";
    const svg = renderDegraded(message);
    const retryAfter = Math.min(3600, Math.max(30, err.retryAfterSeconds ?? 60));
    m.inc("degraded");
    if (reason === "not-found") {
      negativeCache.set(key, { svg, at: nowMs, reason });
    }
    return reply(svg, {
      headers: {
        "cache-control": cacheControl(Math.min(retryAfter, 300), 300),
        "x-cache": "degraded",
        "x-stale-reason": reason,
        "retry-after": String(retryAfter),
      },
    });
  }
}

export function _resetCacheForTests() {
  defaultStore.clear();
  negativeCache.clear();
  attemptCache.clear();
  inflight.clear();
  background.clear();
  breaker.reset();
  gate.reset();
  metrics.reset();
  ipLimiter.reset();
  usernameLimiter.reset();
  upstreamBudget.reset();
}

// Aggregate health and metrics. No usernames, IPs, or token state,
// safe to expose publicly. Per instance numbers: at scale, scrape
// or aggregate across instances, do not read one instance as global.
export function handleHealth(options = {}) {
  const nowMs = typeof options.now === "function" ? options.now() : (options.now ?? Date.now());
  const body = {
    status: "ok",
    service: "github-stats-card",
    metrics: (options.metrics ?? metrics).snapshot(nowMs),
    upstream: {
      budget: upstreamBudget.snapshot(nowMs),
      breakerOpen: breaker.openedAt !== null,
      concurrentUpstream: gate.active,
      inflightKeys: inflight.size,
    },
    caches: {
      lastGoodEntries: defaultStore.size,
      negativeEntries: negativeCache.size,
      ipLimiterEntries: ipLimiter.size,
      usernameLimiterEntries: usernameLimiter.size,
    },
  };
  return new Response(JSON.stringify(body, null, 2), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export function getMetricsSnapshot(nowMs) {
  return metrics.snapshot(nowMs);
}

export async function _drainBackgroundForTests() {
  await Promise.allSettled([...background]);
}
