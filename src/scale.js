// Scale primitives and capacity maths. Everything here is bounded,
// allocation light, and edge compatible: no Node APIs, no timers,
// state lives in capped LRU maps or plain counters.
//
// Honest scope: limiters, budget, and metrics in this file are per
// instance. A global flood across many edge locations is bounded per
// location, not globally. The shared store, CDN cache, and long
// freshness are what keep total upstream load low. A Durable Object
// or platform rate limiting rule is the global upgrade path, see
// DISTRIBUTION.md capacity section.

import { LruMap } from "./reliability.js";

// Aggregate counters only. No usernames, no IPs, no tokens ever land
// in metrics, so a snapshot is safe to expose on a health endpoint.
export class Metrics {
  constructor() {
    this.counters = new Map();
    this.startedAt = Date.now();
  }

  inc(name, amount = 1) {
    if (!Number.isFinite(amount) || amount === 0) return;
    this.counters.set(name, (this.counters.get(name) ?? 0) + amount);
  }

  get(name) {
    return this.counters.get(name) ?? 0;
  }

  snapshot(nowMs = Date.now()) {
    const counters = Object.fromEntries(
      [...this.counters.entries()].sort(([a], [b]) => a.localeCompare(b)),
    );
    const requests = counters.requests ?? 0;
    const degraded = counters.degraded ?? 0;
    const stale = (counters.stale ?? 0) + (counters.stale_revalidate ?? 0);
    return {
      uptimeSeconds: Math.max(0, Math.floor((nowMs - this.startedAt) / 1000)),
      counters,
      ratios: {
        degradedShare: requests ? round4(degraded / requests) : 0,
        staleShare: requests ? round4(stale / requests) : 0,
        freshShare: requests ? round4((counters.fresh ?? 0) / requests) : 0,
      },
    };
  }

  reset() {
    this.counters.clear();
    this.startedAt = Date.now();
  }
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

// FNV-1a hash so limiter keys never retain a raw IP address in memory
// longer than the request, and metrics never see one at all.
export function hashKey(value) {
  let hash = 0x811c9dc5;
  const text = String(value);
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// Fixed window limiter with capped state. Fixed windows can admit up
// to 2x the limit across a window boundary, acceptable for abuse
// control where the goal is bounding upstream cost, not fairness.
export class FixedWindowLimiter {
  constructor({ limit, windowMs, maxEntries = 5000 }) {
    this.limit = Math.max(0, Math.floor(limit));
    this.windowMs = Math.max(1000, Math.floor(windowMs));
    this.windows = new LruMap({ maxEntries, maxBytes: 1024 * 1024, sizeOf: () => 64 });
  }

  // limit 0 means disabled, always allowed.
  allow(key, nowMs) {
    if (this.limit === 0) return { allowed: true, remaining: Infinity, retryAfterSeconds: 0 };
    const windowStart = Math.floor(nowMs / this.windowMs) * this.windowMs;
    const entry = this.windows.get(key);
    if (!entry || entry.windowStart !== windowStart) {
      this.windows.set(key, { windowStart, count: 1 });
      return { allowed: true, remaining: this.limit - 1, retryAfterSeconds: 0 };
    }
    if (entry.count >= this.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((windowStart + this.windowMs - nowMs) / 1000)),
      };
    }
    entry.count += 1;
    return { allowed: true, remaining: this.limit - entry.count, retryAfterSeconds: 0 };
  }

  reset() {
    this.windows.clear();
  }

  get size() {
    return this.windows.size;
  }
}

// Token bucket for the global upstream budget. Refills smoothly so a
// burst at the top of the hour cannot spend the whole GitHub quota
// and then serve degraded cards for 50 minutes. Capacity caps the
// burst, refill rate caps the sustained spend.
export class TokenBucket {
  constructor({ capacity, refillPerHour }) {
    this.capacity = Math.max(0, capacity);
    this.refillPerMs = Math.max(0, refillPerHour) / 3_600_000;
    this.tokens = this.capacity;
    this.lastRefillAt = null;
  }

  // Apply operator config. Increasing capacity tops tokens up by
  // the difference so a larger configured burst is actually usable
  // on a cold instance, decreasing clamps without creating debt.
  configure({ capacity, refillPerHour }) {
    if (capacity !== undefined && capacity !== this.capacity) {
      if (capacity > this.capacity) this.tokens += capacity - this.capacity;
      this.capacity = Math.max(0, capacity);
      if (this.tokens > this.capacity) this.tokens = this.capacity;
    }
    if (refillPerHour !== undefined) {
      this.refillPerMs = Math.max(0, refillPerHour) / 3_600_000;
    }
  }

  refill(nowMs) {
    if (this.lastRefillAt === null) {
      this.lastRefillAt = nowMs;
      return;
    }
    const elapsed = Math.max(0, nowMs - this.lastRefillAt);
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
    this.lastRefillAt = nowMs;
  }

  // capacity 0 means disabled, always allowed.
  tryConsume(cost, nowMs) {
    if (this.capacity === 0) return { allowed: true, remaining: Infinity, retryAfterSeconds: 0 };
    this.refill(nowMs);
    if (this.tokens >= cost) {
      this.tokens -= cost;
      return { allowed: true, remaining: Math.floor(this.tokens), retryAfterSeconds: 0 };
    }
    const deficit = cost - this.tokens;
    const retryAfterSeconds =
      this.refillPerMs > 0 ? Math.max(1, Math.ceil(deficit / this.refillPerMs / 1000)) : 3600;
    return { allowed: false, remaining: Math.floor(this.tokens), retryAfterSeconds };
  }

  // Record spend learned after the fact, for example the real
  // GraphQL rateLimit cost when it exceeds the assumed cost. Tokens
  // may go negative, that is debt the refill must repay first.
  consumeAdditional(cost, nowMs) {
    if (this.capacity === 0 || !(cost > 0)) return;
    this.refill(nowMs);
    this.tokens -= cost;
  }

  snapshot(nowMs) {
    this.refill(nowMs);
    return {
      capacity: this.capacity,
      refillPerHour: Math.round(this.refillPerMs * 3_600_000),
      tokens: Math.floor(this.tokens),
    };
  }

  reset() {
    this.tokens = this.capacity;
    this.lastRefillAt = null;
  }
}

// Deterministic per key freshness jitter, plus or minus the given
// fraction, so thousands of cards cached in the same minute do not
// all expire in the same minute and stampede upstream together.
export function jitteredFreshMs(key, freshMs, jitterFraction = 0.1) {
  if (!(jitterFraction > 0) || !(freshMs > 0)) return freshMs;
  const hash = parseInt(hashKey(key), 16);
  const unit = (hash % 10000) / 10000; // 0 to just under 1
  const factor = 1 + (unit * 2 - 1) * Math.min(0.5, jitterFraction);
  return Math.round(freshMs * factor);
}

// Capacity model. Inputs are explicit so every number in
// DISTRIBUTION.md can be recomputed and challenged.
//
// - users: distinct usernames with a card embedded.
// - viewsPerUserPerDay: profile views that request the card image.
//   GitHub Camo and the CDN absorb most of these before origin.
// - activeFraction: share of users viewed at least once per freshness
//   window. 1 is the worst case used in the plan tables.
// - freshHours: cache freshness. Refresh demand per user per day is
//   24 / freshHours when viewed in one location.
// - edgeLocations: effective locations that independently expire and
//   refresh the same card. 1 with an origin shield or shared store,
//   about 5 for per data center cache with a global audience, 20 is
//   the sensitivity case. This multiplier is the whole ballgame.
// - variantsPerUser: distinct parameter combinations per username.
// - costPerRefresh: GraphQL points. Query shape estimate is 1, see
//   DISTRIBUTION.md. Sensitivity at 2 and 5.
// - peakFactor: peak hour refresh demand over average hour.
// - cdnHitRate: share of views served without reaching origin,
//   before counting refresh triggers themselves.
export function capacityModel({
  users,
  viewsPerUserPerDay = 20,
  activeFraction = 1,
  freshHours = 24,
  edgeLocations = 1,
  variantsPerUser = 1,
  costPerRefresh = 1,
  peakFactor = 3,
  cdnHitRate = 0.99,
  svgBytes = 2048,
} = {}) {
  const viewsPerDay = users * viewsPerUserPerDay;
  const refreshesPerDay =
    users * activeFraction * variantsPerUser * edgeLocations * (24 / freshHours);
  const refreshesPerHourAvg = refreshesPerDay / 24;
  const pointsPerHourAvg = refreshesPerHourAvg * costPerRefresh;
  const pointsPerHourPeak = pointsPerHourAvg * peakFactor;
  // Origin sees at least every refresh trigger, plus cache misses.
  const originRequestsPerDay = Math.min(
    viewsPerDay,
    Math.max(refreshesPerDay, viewsPerDay * (1 - cdnHitRate)),
  );
  return {
    users,
    viewsPerDay,
    viewsPerMonth: viewsPerDay * 30,
    refreshesPerDay: Math.round(refreshesPerDay),
    refreshesPerHourAvg: Math.round(refreshesPerHourAvg),
    pointsPerHourAvg: Math.round(pointsPerHourAvg),
    pointsPerHourPeak: Math.round(pointsPerHourPeak),
    originRequestsPerDay: Math.round(originRequestsPerDay),
    effectiveCdnHitRate: viewsPerDay ? round4(1 - originRequestsPerDay / viewsPerDay) : 0,
    kvWritesPerDay: Math.round(refreshesPerDay),
    kvReadsPerDay: Math.round(originRequestsPerDay),
    bandwidthGbPerMonth: round4((viewsPerDay * 30 * svgBytes) / 1e9),
  };
}

// Largest user count whose peak hour refresh spend stays inside a
// points budget, under the same assumptions as capacityModel.
export function maxUsersForBudget({
  budgetPointsPerHour = 3500,
  freshHours = 24,
  edgeLocations = 1,
  variantsPerUser = 1,
  costPerRefresh = 1,
  peakFactor = 3,
  activeFraction = 1,
} = {}) {
  const pointsPerUserPeakHour =
    (activeFraction * variantsPerUser * edgeLocations * costPerRefresh * peakFactor) /
    freshHours;
  return Math.floor(budgetPointsPerHour / pointsPerUserPeakHour);
}

// Cloudflare Workers cost estimate, published rates Dec 2026:
// Paid $5 minimum, 10M requests and 30M CPU ms included, then $0.30
// per million requests and $0.02 per million CPU ms. KV reads 10M
// included then $0.50 per million, writes 1M included then $5 per
// million. Free plan is $0 inside 100k requests per day and KV
// 100k reads plus 1k writes per day, and stops at the cap.
export function cloudflareMonthlyCost({
  workerRequestsPerMonth,
  cpuMsPerRequest = 2,
  kvReadsPerMonth = 0,
  kvWritesPerMonth = 0,
} = {}) {
  const over = (used, included) => Math.max(0, used - included);
  const total =
    5 +
    (over(workerRequestsPerMonth, 10_000_000) / 1e6) * 0.3 +
    (over(workerRequestsPerMonth * cpuMsPerRequest, 30_000_000) / 1e6) * 0.02 +
    (over(kvReadsPerMonth, 10_000_000) / 1e6) * 0.5 +
    (over(kvWritesPerMonth, 1_000_000) / 1e6) * 5;
  return Math.round(total * 100) / 100;
}

// Environment config for scale knobs, shared by Worker and Vercel
// adapters. Public mode lengthens freshness to 24 hours, stale while
// revalidate to 7 days, and negative cache to 1 hour. Every value is
// clamped so a typo in a dashboard cannot disable protection or set
// a freshness of a year.
export function scaleConfigFromEnv(env = {}) {
  const publicMode = env.STATS_PUBLIC_MODE === "true";
  const num = (value, fallback, min, max) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };
  const freshHours = num(env.STATS_FRESH_HOURS, publicMode ? 24 : 6, 1, 72);
  const negativeMinutes = num(env.STATS_NEGATIVE_MINUTES, publicMode ? 60 : 10, 1, 1440);
  return {
    publicMode,
    config: {
      freshMs: freshHours * 60 * 60 * 1000,
      swrMs: (publicMode ? 7 * 24 : 24) * 60 * 60 * 1000,
      negativeMs: negativeMinutes * 60 * 1000,
      upstreamBudgetPerHour: num(env.STATS_UPSTREAM_BUDGET_PER_HOUR, 3500, 0, 5000),
      perIpUpstreamPerMinute: num(env.STATS_PER_IP_UPSTREAM_PER_MINUTE, 30, 0, 10000),
      perUsernameUpstreamPerHour: num(env.STATS_PER_USERNAME_UPSTREAM_PER_HOUR, 12, 0, 10000),
      upstreamQueueLimit: publicMode ? 64 : 0,
      upstreamQueueTimeoutMs: 3000,
    },
  };
}
