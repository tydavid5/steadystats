import { test } from "node:test";
import assert from "node:assert/strict";
import { handleStats, normalizeParams, _resetCacheForTests, _drainBackgroundForTests } from "../src/handler.js";
import { fetchWithPolicy } from "../src/github.js";
import { LruMap, CircuitBreaker } from "../src/reliability.js";
import { MemoryStore, createKvStore, createCloudflareCacheStore } from "../src/store.js";

const okJson = (body, headers) => ({ ok: true, status: 200, headers: new Headers(headers), json: async () => body });
const gqlUser = (login = "tydavid5") => ({
  name: "5", login,
  commits: { totalCommitContributions: 390 },
  reviews: { totalPullRequestReviewContributions: 2 },
  repositoriesContributedTo: { totalCount: 33 },
  pullRequests: { totalCount: 70 },
  openIssues: { totalCount: 1 }, closedIssues: { totalCount: 2 },
  followers: { totalCount: 6 },
  repositories: { totalCount: 1, nodes: [{ name: "bloop", stargazers: { totalCount: 2 } }] },
});
const gqlOk = async () => okJson({ data: { user: gqlUser() } });
const noSleep = async () => {};
const policy = { retries: 0, sleep: noSleep, random: () => 0 };

test("cache key normalization folds case, sorts excludes, ignores junk params", () => {
  const a = normalizeParams(new URLSearchParams("username=TyDavid5&exclude_repo=Bloop,anfaani,bloop&cachebust=1"), 0);
  const b = normalizeParams(new URLSearchParams("username=tydavid5&exclude_repo=anfaani,BLOOP&other=x"), 0);
  assert.equal(a.key, b.key);
  assert.deepEqual(a.excludeRepos, ["anfaani", "bloop"]);
  const bad = normalizeParams(new URLSearchParams("username=x&commits_year=1800&exclude_repo=<script>"), 0);
  assert.equal(bad.commitsYear, undefined);
  assert.deepEqual(bad.excludeRepos, []);
});

test("cache_seconds is bounded, defaults to 21600, and does not change the data key", () => {
  const base = normalizeParams(new URLSearchParams("username=tydavid5"), 0);
  assert.equal(base.cacheSeconds, 21600);
  assert.equal(base.hasCacheSeconds, false);
  assert.equal(normalizeParams(new URLSearchParams("username=tydavid5&cache_seconds=1"), 0).cacheSeconds, 300);
  assert.equal(normalizeParams(new URLSearchParams("username=tydavid5&cache_seconds=999999"), 0).cacheSeconds, 21600);
  assert.equal(normalizeParams(new URLSearchParams("username=tydavid5&cache_seconds=900.9"), 0).cacheSeconds, 900);
  const invalid = normalizeParams(new URLSearchParams("username=tydavid5&cache_seconds=soon"), 0);
  assert.equal(invalid.cacheSeconds, 21600);
  assert.equal(invalid.hasCacheSeconds, false);
  const short = normalizeParams(new URLSearchParams("username=tydavid5&cache_seconds=900"), 0);
  assert.equal(short.key, base.key);
});

test("cache_seconds=900 sets a 900 second header and refreshes after expiry with stale fallback", async () => {
  _resetCacheForTests();
  const store = new MemoryStore();
  let calls = 0;
  const fetchFn = async () => { calls += 1; return okJson({ data: { user: gqlUser() } }); };
  const first = await handleStats("https://x.test/api?username=tydavid5&cache_seconds=900", {
    fetchFn, token: "t", policy, store, now: 0,
  });
  assert.equal(first.headers.get("x-cache"), "miss");
  assert.match(first.headers.get("cache-control"), /max-age=900, s-maxage=900/);
  const fresh = await handleStats("https://x.test/api?username=tydavid5&cache_seconds=900", {
    fetchFn, token: "t", policy, store, now: 899_000,
  });
  assert.equal(fresh.headers.get("x-cache"), "fresh");
  assert.match(fresh.headers.get("cache-control"), /max-age=1, s-maxage=1/);
  assert.equal(calls, 1);
  const stale = await handleStats("https://x.test/api?username=tydavid5&cache_seconds=900", {
    fetchFn, token: "t", policy, store, now: 901_000,
  });
  assert.equal(stale.headers.get("x-cache"), "stale-revalidate");
  assert.match(await stale.text(), /<svg/);
  await _drainBackgroundForTests();
  assert.equal(calls, 2);
  const refreshed = await handleStats("https://x.test/api?username=tydavid5&cache_seconds=900", {
    fetchFn, token: "t", policy, store, now: 902_000,
  });
  assert.equal(refreshed.headers.get("x-cache"), "fresh");
  assert.match(refreshed.headers.get("cache-control"), /max-age=899, s-maxage=899/);
});

test("short cache still serves stale when refresh fails", async () => {
  _resetCacheForTests();
  const store = new MemoryStore();
  await handleStats("https://x.test/api?username=tydavid5&cache_seconds=900", {
    fetchFn: gqlOk, token: "t", policy, store, now: 0,
  });
  const failing = async () => ({ ok: false, status: 502, headers: new Headers(), json: async () => ({}) });
  const stale = await handleStats("https://x.test/api?username=tydavid5&cache_seconds=900", {
    fetchFn: failing, token: "t", policy, store, now: 901_000,
  });
  assert.equal(stale.headers.get("x-cache"), "stale-revalidate");
  assert.match(await stale.text(), /<svg/);
  await _drainBackgroundForTests();
});

test("concurrent same username requests coalesce to one upstream fetch", async () => {
  _resetCacheForTests();
  let calls = 0;
  let release;
  const fetchFn = () => { calls += 1; return new Promise((r) => { release = () => r(okJson({ data: { user: gqlUser() } })); }); };
  const pending = Array.from({ length: 10 }, () =>
    handleStats("https://x.test/api?username=tydavid5", { fetchFn, token: "t", policy }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  release();
  const responses = await Promise.all(pending);
  assert.ok(responses.every((r) => r.status === 200));
});

test("upstream timeout is bounded and degraded card still returns 200 SVG", async () => {
  _resetCacheForTests();
  const fetchFn = () => new Promise(() => {});
  const res = await handleStats("https://x.test/api?username=slow-user", {
    fetchFn, token: "secret-token-value",
    policy: { timeoutMs: 20, retries: 0, sleep: noSleep },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-stale-reason"), "timeout");
  const body = await res.text();
  assert.match(body, /<svg/);
  assert.doesNotMatch(body, /secret-token-value/);
});

test("retry is bounded, transient only, rate limits never retry", async () => {
  let calls = 0;
  const flaky = async () => { calls += 1; return calls < 2 ? { ok: false, status: 503, headers: new Headers(), json: async () => ({}) } : okJson({}); };
  await fetchWithPolicy(flaky, "https://api.github.com/x", {}, { retries: 1, sleep: noSleep, random: () => 0 });
  assert.equal(calls, 2);
  calls = 0;
  const limited = async () => { calls += 1; return { ok: false, status: 429, headers: new Headers({ "retry-after": "120" }), json: async () => ({}) }; };
  await assert.rejects(fetchWithPolicy(limited, "https://api.github.com/x", {}, { retries: 2, sleep: noSleep }), (err) => {
    assert.equal(err.rateLimited, true);
    assert.equal(err.retryAfterSeconds, 120);
    return true;
  });
  assert.equal(calls, 1);
});

test("circuit breaker opens after repeated failures and fails fast", async () => {
  _resetCacheForTests();
  let calls = 0;
  const failing = async () => { calls += 1; return { ok: false, status: 502, headers: new Headers(), json: async () => ({}) }; };
  for (let i = 0; i < 3; i += 1) {
    const res = await handleStats(`https://x.test/api?username=user-${i}`, { fetchFn: failing, token: "t", policy, now: 1000 });
    assert.equal(res.status, 200);
  }
  const callsBefore = calls;
  const res = await handleStats("https://x.test/api?username=user-9", { fetchFn: failing, token: "t", policy, now: 2000 });
  assert.equal(res.headers.get("x-stale-reason"), "circuit-open");
  assert.equal(calls, callsBefore);
  assert.match(await res.text(), /<svg/);
});

test("breaker half open admits one probe after window", () => {
  const b = new CircuitBreaker({ failureThreshold: 1, openMs: 1000 });
  b.recordFailure(0);
  assert.equal(b.tryAcquire(500), false);
  assert.equal(b.tryAcquire(1500), true);
  assert.equal(b.tryAcquire(1500), false);
  b.recordSuccess();
  assert.equal(b.tryAcquire(1600), true);
});

test("LRU evicts by entries and bytes", () => {
  const lru = new LruMap({ maxEntries: 2, maxBytes: 100, sizeOf: (v) => v.length });
  lru.set("a", "12345"); lru.set("b", "12345");
  lru.get("a");
  lru.set("c", "12345");
  assert.equal(lru.peek("b"), undefined);
  assert.ok(lru.peek("a"));
  const bytes = new LruMap({ maxEntries: 10, maxBytes: 10, sizeOf: (v) => v.length });
  bytes.set("a", "12345678"); bytes.set("b", "12345678");
  assert.equal(bytes.size, 1);
  assert.equal(bytes.set("huge", "x".repeat(50)), false);
});

test("stale older than max stale age is not served", async () => {
  _resetCacheForTests();
  const store = new MemoryStore();
  const first = await handleStats("https://x.test/api?username=tydavid5", { fetchFn: gqlOk, token: "t", policy, store, now: 0 });
  assert.equal(first.headers.get("x-cache"), "miss");
  const failing = async () => ({ ok: false, status: 502, headers: new Headers(), json: async () => ({}) });
  const res = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: failing, token: "t", policy, store, now: 8 * 24 * 60 * 60 * 1000,
  });
  assert.equal(res.headers.get("x-cache"), "degraded");
});

test("partial data is flagged in header and on card, cached only briefly", async () => {
  _resetCacheForTests();
  const partial = { ...gqlUser(), reviews: null };
  const fetchFn = async () => okJson({ data: { user: partial }, errors: [{ type: "SERVICE_UNAVAILABLE", message: "x" }] });
  const res = await handleStats("https://x.test/api?username=tydavid5", { fetchFn, token: "t", policy, now: 0 });
  assert.equal(res.headers.get("x-stats-partial"), "true");
  assert.match(await res.text(), /Partial data/);
});

test("partial result never replaces a complete cached card", async () => {
  _resetCacheForTests();
  const store = new MemoryStore();
  await handleStats("https://x.test/api?username=tydavid5", { fetchFn: gqlOk, token: "t", policy, store, now: 0 });
  const partial = { ...gqlUser(), reviews: null };
  const fetchFn = async () => okJson({ data: { user: partial }, errors: [{ type: "SERVICE_UNAVAILABLE", message: "x" }] });
  const res = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn, token: "t", policy, store, now: 25 * 60 * 60 * 1000,
  });
  assert.equal(res.headers.get("x-cache"), "stale");
  assert.equal(res.headers.get("x-stale-reason"), "partial");
  assert.doesNotMatch(await res.text(), /Partial data/);
});

test("rate limit with no stale returns degraded SVG 200 with retry after", async () => {
  _resetCacheForTests();
  const fetchFn = async () => ({ ok: false, status: 429, headers: new Headers({ "retry-after": "180" }), json: async () => ({}) });
  const res = await handleStats("https://x.test/api?username=limited-user", { fetchFn, token: "t", policy });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-stale-reason"), "rate-limited");
  assert.equal(res.headers.get("retry-after"), "180");
  assert.match(await res.text(), /<svg/);
});

test("not found is negative cached, second request costs no upstream call", async () => {
  _resetCacheForTests();
  let calls = 0;
  const fetchFn = async () => { calls += 1; return okJson({ data: { user: null }, errors: [{ type: "NOT_FOUND", message: "no" }] }); };
  const first = await handleStats("https://x.test/api?username=ghost-user", { fetchFn, token: "t", policy, now: 0 });
  assert.match(await first.text(), /not found/);
  const second = await handleStats("https://x.test/api?username=ghost-user", { fetchFn, token: "t", policy, now: 60_000 });
  assert.equal(second.headers.get("x-cache"), "negative");
  assert.equal(calls, 1);
});

test("ETag conditional request returns 304, HEAD returns headers only", async () => {
  _resetCacheForTests();
  const first = await handleStats("https://x.test/api?username=tydavid5", { fetchFn: gqlOk, token: "t", policy });
  const etag = first.headers.get("etag");
  assert.ok(etag);
  const conditional = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: gqlOk, token: "t", policy, headers: { "if-none-match": etag },
  });
  assert.equal(conditional.status, 304);
  assert.equal(await conditional.text(), "");
  const head = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: gqlOk, token: "t", policy, method: "HEAD",
  });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.ok(Number(head.headers.get("content-length")) > 100);
});

test("security headers present, error text never echoes token", async () => {
  _resetCacheForTests();
  const fetchFn = async () => { throw new Error("failed with Bearer secret-token-value"); };
  const res = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn, token: "secret-token-value", policy: { retries: 0, sleep: noSleep },
  });
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-security-policy"), /default-src 'none'/);
  const body = await res.text();
  assert.doesNotMatch(body, /secret-token-value/);
  for (const [, value] of res.headers) assert.doesNotMatch(value, /secret-token-value/);
});

test("concurrency gate fails fast instead of queueing without bound", async () => {
  _resetCacheForTests();
  let release;
  const slow = () => new Promise((r) => { release = () => r(okJson({ data: { user: gqlUser() } })); });
  const first = handleStats("https://x.test/api?username=user-a", {
    fetchFn: slow, token: "t", policy, config: { maxConcurrentUpstream: 1 },
  });
  await new Promise((r) => setTimeout(r, 20));
  const second = await handleStats("https://x.test/api?username=user-b", {
    fetchFn: slow, token: "t", policy, config: { maxConcurrentUpstream: 1 },
  });
  assert.equal(second.headers.get("x-stale-reason"), "busy");
  assert.match(await second.text(), /<svg/);
  release();
  assert.equal((await first).status, 200);
});

test("KV and Cache API store adapters round trip entries", async () => {
  const kvData = new Map();
  const kv = {
    get: async (k) => kvData.get(k) ?? null,
    put: async (k, v) => kvData.set(k, v),
    delete: async (k) => kvData.delete(k),
  };
  const kvStore = createKvStore(kv);
  await kvStore.set("k", { svg: "<svg/>", at: 5, source: "graphql", partial: false, etag: '"x"' }, 3600);
  assert.equal((await kvStore.get("k")).at, 5);

  const cacheData = new Map();
  const cache = {
    match: async (req) => cacheData.get(req.url)?.clone(),
    put: async (req, res) => cacheData.set(req.url, res),
    delete: async (req) => cacheData.delete(req.url),
  };
  const cacheStore = createCloudflareCacheStore(cache);
  await cacheStore.set("k", { svg: "<svg/>", at: 7, source: "graphql", partial: true, etag: '"y"' }, 3600);
  const entry = await cacheStore.get("k");
  assert.equal(entry.at, 7);
  assert.equal(entry.partial, true);
});

test("persistent store serves stale across handler instances", async () => {
  _resetCacheForTests();
  const store = new MemoryStore();
  await handleStats("https://x.test/api?username=tydavid5", { fetchFn: gqlOk, token: "t", policy, store, now: 0 });
  _resetCacheForTests();
  const failing = async () => ({ ok: false, status: 502, headers: new Headers(), json: async () => ({}) });
  const res = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: failing, token: "t", policy, store, now: 25 * 60 * 60 * 1000,
  });
  assert.equal(res.headers.get("x-cache"), "stale");
  await _drainBackgroundForTests();
});

test("missing user flood does not trip the circuit breaker", async () => {
  _resetCacheForTests();
  const notFound = async () => okJson({ data: { user: null }, errors: [{ type: "NOT_FOUND", message: "no" }] });
  for (let i = 0; i < 5; i += 1) {
    await handleStats(`https://x.test/api?username=ghost-${i}`, { fetchFn: notFound, token: "t", policy, now: 1000 });
  }
  const res = await handleStats("https://x.test/api?username=tydavid5", { fetchFn: gqlOk, token: "t", policy, now: 2000 });
  assert.equal(res.headers.get("x-cache"), "miss");
});

test("exclude_repo matching is case insensitive end to end", async () => {
  _resetCacheForTests();
  const res = await handleStats("https://x.test/api?username=tydavid5&exclude_repo=BLOOP", {
    fetchFn: gqlOk, token: "t", policy,
  });
  assert.match(await res.text(), /Total Stars Earned:<\/text>\s*<text[^>]*>0</);
});
