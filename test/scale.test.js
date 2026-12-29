import { test } from "node:test";
import assert from "node:assert/strict";
import {
  handleHealth,
  handleStats,
  _resetCacheForTests,
} from "../src/handler.js";
import {
  FixedWindowLimiter,
  Metrics,
  TokenBucket,
  capacityModel,
  cloudflareMonthlyCost,
  hashKey,
  jitteredFreshMs,
  maxUsersForBudget,
  scaleConfigFromEnv,
} from "../src/scale.js";
import { ConcurrencyGate } from "../src/reliability.js";

const okJson = (body) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
const gqlUser = (login = "tydavid5") => ({
  name: "5",
  login,
  commits: { totalCommitContributions: 390 },
  reviews: { totalPullRequestReviewContributions: 2 },
  repositoriesContributedTo: { totalCount: 33 },
  pullRequests: { totalCount: 70 },
  openIssues: { totalCount: 1 },
  closedIssues: { totalCount: 2 },
  followers: { totalCount: 6 },
  repositories: { totalCount: 1, nodes: [{ name: "bloop", stargazers: { totalCount: 2 } }] },
});
const gqlOk = async () => okJson({ data: { rateLimit: { cost: 1 }, user: gqlUser() } });
const policy = { retries: 0, sleep: async () => {}, random: () => 0 };

test("capacity model refresh demand scales with users, freshness, locations", () => {
  const base = capacityModel({ users: 10000, freshHours: 24, edgeLocations: 1 });
  assert.equal(base.viewsPerDay, 200000);
  assert.equal(base.refreshesPerDay, 10000);
  assert.equal(base.pointsPerHourAvg, 417);
  assert.equal(base.pointsPerHourPeak, 1250);
  const fiveLocations = capacityModel({ users: 10000, freshHours: 24, edgeLocations: 5 });
  assert.equal(fiveLocations.refreshesPerDay, 50000);
  assert.equal(fiveLocations.pointsPerHourPeak, 6250);
  const sixHour = capacityModel({ users: 1000, freshHours: 6, edgeLocations: 1 });
  assert.equal(sixHour.refreshesPerDay, 4000);
});

test("max users inside budget reserve", () => {
  assert.equal(maxUsersForBudget({ freshHours: 24, edgeLocations: 1 }), 28000);
  assert.equal(maxUsersForBudget({ freshHours: 24, edgeLocations: 5 }), 5600);
  assert.equal(maxUsersForBudget({ freshHours: 6, edgeLocations: 1 }), 7000);
  assert.equal(maxUsersForBudget({ freshHours: 72, edgeLocations: 1 }), 84000);
});

test("cloudflare cost estimate crosses included allowances", () => {
  assert.equal(cloudflareMonthlyCost({ workerRequestsPerMonth: 1000000 }), 5);
  assert.equal(
    cloudflareMonthlyCost({
      workerRequestsPerMonth: 60_000_000,
      kvReadsPerMonth: 3_000_000,
      kvWritesPerMonth: 3_000_000,
    }),
    31.8,
  );
});

test("fixed window limiter bounds and resets", () => {
  const limiter = new FixedWindowLimiter({ limit: 2, windowMs: 60_000 });
  assert.equal(limiter.allow("a", 0).allowed, true);
  assert.equal(limiter.allow("a", 1000).allowed, true);
  const blocked = limiter.allow("a", 2000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 58);
  assert.equal(limiter.allow("b", 2000).allowed, true);
  assert.equal(limiter.allow("a", 60_000).allowed, true);
  const disabled = new FixedWindowLimiter({ limit: 0, windowMs: 60_000 });
  assert.equal(disabled.allow("a", 0).allowed, true);
});

test("token bucket burst, refill, debt, configure top up", () => {
  const bucket = new TokenBucket({ capacity: 2, refillPerHour: 3600 });
  assert.equal(bucket.tryConsume(2, 0).allowed, true);
  assert.equal(bucket.tryConsume(1, 0).allowed, false);
  assert.equal(bucket.tryConsume(1, 1000).allowed, true);
  bucket.consumeAdditional(5, 1000);
  assert.equal(bucket.tryConsume(1, 2000).allowed, false);
  bucket.configure({ capacity: 100, refillPerHour: 3600 });
  assert.equal(bucket.tryConsume(50, 2000).allowed, true);
});

test("freshness jitter is deterministic and bounded", () => {
  const a = jitteredFreshMs("user-a|year||", 24 * 60 * 60 * 1000, 0.1);
  const b = jitteredFreshMs("user-a|year||", 24 * 60 * 60 * 1000, 0.1);
  assert.equal(a, b);
  assert.ok(a >= 0.9 * 24 * 60 * 60 * 1000);
  assert.ok(a <= 1.1 * 24 * 60 * 60 * 1000);
  assert.equal(hashKey("203.0.113.7").length, 8);
});

test("public mode env config lengthens freshness and clamps typos", () => {
  const pub = scaleConfigFromEnv({ STATS_PUBLIC_MODE: "true" });
  assert.equal(pub.config.freshMs, 24 * 60 * 60 * 1000);
  assert.equal(pub.config.swrMs, 7 * 24 * 60 * 60 * 1000);
  assert.equal(pub.config.negativeMs, 60 * 60 * 1000);
  assert.equal(pub.config.upstreamQueueLimit, 64);
  const typo = scaleConfigFromEnv({
    STATS_FRESH_HOURS: "9999",
    STATS_UPSTREAM_BUDGET_PER_HOUR: "99999",
    STATS_PER_IP_UPSTREAM_PER_MINUTE: "-5",
  });
  assert.equal(typo.config.freshMs, 72 * 60 * 60 * 1000);
  assert.equal(typo.config.upstreamBudgetPerHour, 5000);
  assert.equal(typo.config.perIpUpstreamPerMinute, 0);
});

test("per IP abuse limit blocks upstream, serves degraded SVG", async () => {
  _resetCacheForTests();
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return gqlOk();
  };
  const config = { perIpUpstreamPerMinute: 2, perUsernameUpstreamPerHour: 0 };
  for (let i = 0; i < 2; i += 1) {
    const res = await handleStats(`https://x.test/api?username=user-${i}`, {
      fetchFn, token: "t", policy, config, clientIp: "203.0.113.7", now: 0,
    });
    assert.equal(res.headers.get("x-cache"), "miss");
  }
  const blocked = await handleStats("https://x.test/api?username=user-9", {
    fetchFn, token: "t", policy, config, clientIp: "203.0.113.7", now: 1000,
  });
  assert.equal(blocked.status, 200);
  assert.equal(blocked.headers.get("x-stale-reason"), "abuse-limit");
  assert.match(await blocked.text(), /<svg/);
  assert.equal(calls, 2);
  const otherIp = await handleStats("https://x.test/api?username=user-9", {
    fetchFn, token: "t", policy, config, clientIp: "198.51.100.9", now: 1000,
  });
  assert.equal(otherIp.headers.get("x-cache"), "miss");
});

test("per username variant limit blocks variant flood", async () => {
  _resetCacheForTests();
  let calls = 0;
  const fetchFn = async (url) => {
    calls += 1;
    if (String(url).includes("/search/commits")) return okJson({ total_count: 500 });
    return gqlOk();
  };
  const config = { perUsernameUpstreamPerHour: 2 };
  const now = Date.UTC(2026, 11, 29);
  await handleStats("https://x.test/api?username=tydavid5", { fetchFn, token: "t", policy, config, now });
  await handleStats("https://x.test/api?username=tydavid5&include_all_commits=true", {
    fetchFn, token: "t", policy, config, now,
  });
  const blocked = await handleStats("https://x.test/api?username=tydavid5&commits_year=2025", {
    fetchFn, token: "t", policy, config, now: now + 1000,
  });
  assert.equal(blocked.headers.get("x-stale-reason"), "abuse-limit");
  assert.equal(calls, 3); // GraphQL, GraphQL plus commit search, then blocked
});

test("upstream budget reserve blocks refresh, stale still served", async () => {
  _resetCacheForTests();
  const config = {
    upstreamBudgetPerHour: 360,
    upstreamBurst: 1,
    perUsernameUpstreamPerHour: 0,
    freshMs: 1000,
    swrMs: 1000,
  };
  const first = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: gqlOk, token: "t", policy, config, now: 0,
  });
  assert.equal(first.headers.get("x-cache"), "miss");
  const second = await handleStats("https://x.test/api?username=other-user", {
    fetchFn: gqlOk, token: "t", policy, config, now: 0,
  });
  assert.equal(second.headers.get("x-stale-reason"), "budget-limit");
  const stale = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: gqlOk, token: "t", policy, config, now: 5000,
  });
  assert.equal(stale.headers.get("x-cache"), "stale");
  assert.equal(stale.headers.get("x-stale-reason"), "budget-limit");
});

test("metrics and health endpoint aggregate without identifiers", async () => {
  _resetCacheForTests();
  const m = new Metrics();
  await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: gqlOk, token: "secret", policy, metrics: m, clientIp: "203.0.113.7",
  });
  await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: gqlOk, token: "secret", policy, metrics: m, clientIp: "203.0.113.7",
  });
  const snapshot = m.snapshot();
  assert.equal(snapshot.counters.requests, 2);
  assert.equal(snapshot.counters.fresh, 1);
  assert.equal(snapshot.counters.graphql_points, 1);
  const health = handleHealth({ metrics: m });
  assert.equal(health.status, 200);
  const body = await health.text();
  const parsed = JSON.parse(body);
  assert.equal(parsed.status, "ok");
  assert.doesNotMatch(body, /tydavid5|203\.0\.113|secret/);
});

test("bounded queue admits waiting cold requests, caps the rest", async () => {
  const gate = new ConcurrencyGate(1);
  assert.equal(await gate.acquire({ maxQueue: 1, timeoutMs: 1000 }), true);
  const waiting = gate.acquire({ maxQueue: 1, timeoutMs: 1000 });
  assert.equal(await gate.acquire({ maxQueue: 1, timeoutMs: 1000 }), false);
  gate.release();
  assert.equal(await waiting, true);
  gate.release();
  assert.equal(gate.active, 0);
});

test("graphql rate limit cost is captured for budget learning", async () => {
  _resetCacheForTests();
  const m = new Metrics();
  const fetchFn = async () =>
    okJson({ data: { rateLimit: { cost: 3, remaining: 4997 }, user: gqlUser() } });
  const res = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn, token: "t", policy, metrics: m,
  });
  assert.equal(res.headers.get("x-cache"), "miss");
  assert.equal(m.snapshot().counters.graphql_points, 3);
});
