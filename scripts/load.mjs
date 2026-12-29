// Load test with mocked upstream. No network, no token.
// Usage: node scripts/load.mjs
//
// Scenarios:
// 1. Warm cache: 1000 users, 10000 views, all fresh hits.
// 2. Cold unique: 1000 distinct usernames, upstream latency 20 ms,
//    concurrency gate 8, admission budget raised for the test.
// 3. Viral same user: 500 concurrent views of one cold username,
//    must coalesce to 1 upstream fetch.
// 4. Enumeration: 200 missing usernames twice, second pass must be
//    negative cached with zero upstream calls.
import { performance } from "node:perf_hooks";
import { handleStats, _resetCacheForTests, getMetricsSnapshot } from "../src/handler.js";
import { MemoryStore } from "../src/store.js";

const okJson = (body) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
const gqlUser = (login) => ({
  name: login,
  login,
  commits: { totalCommitContributions: 100 },
  reviews: { totalPullRequestReviewContributions: 2 },
  repositoriesContributedTo: { totalCount: 5 },
  pullRequests: { totalCount: 20 },
  openIssues: { totalCount: 1 },
  closedIssues: { totalCount: 2 },
  followers: { totalCount: 10 },
  repositories: { totalCount: 1, nodes: [{ name: "repo", stargazers: { totalCount: 3 } }] },
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const policy = { retries: 0, sleep: async () => {}, random: () => 0 };

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function runBatch(label, tasks) {
  const started = performance.now();
  const latencies = [];
  const states = new Map();
  await Promise.all(
    tasks.map(async (task) => {
      const t0 = performance.now();
      const res = await task();
      latencies.push(performance.now() - t0);
      const state = res.headers.get("x-cache") ?? res.headers.get("x-stale-reason") ?? "none";
      states.set(state, (states.get(state) ?? 0) + 1);
      await res.text();
    }),
  );
  latencies.sort((a, b) => a - b);
  const wallMs = performance.now() - started;
  console.log(
    `${label}: ${tasks.length} requests, wall ${wallMs.toFixed(0)} ms, ` +
      `${Math.round(tasks.length / (wallMs / 1000))} req/s, ` +
      `p50 ${percentile(latencies, 50).toFixed(1)} ms, p95 ${percentile(latencies, 95).toFixed(1)} ms, ` +
      `states ${JSON.stringify(Object.fromEntries(states))}`,
  );
  return { wallMs, states };
}

// Scenario 1, warm cache.
_resetCacheForTests();
{
  const store = new MemoryStore({ maxEntries: 5000, maxBytes: 16 * 1024 * 1024 });
  let upstream = 0;
  const fetchFn = async (url, init) => {
    upstream += 1;
    const login = JSON.parse(init.body).variables.login;
    return okJson({ data: { rateLimit: { cost: 1 }, user: gqlUser(login) } });
  };
  const config = { upstreamBudgetPerHour: 5000, upstreamBurst: 5000, perUsernameUpstreamPerHour: 0 };
  for (let i = 0; i < 1000; i += 1) {
    await handleStats(`https://x.test/api?username=user-${i}`, {
      fetchFn, token: "t", policy, store, config, now: 0,
    });
  }
  const upstreamAfterWarm = upstream;
  const tasks = [];
  for (let view = 0; view < 10000; view += 1) {
    const i = view % 1000;
    tasks.push(() =>
      handleStats(`https://x.test/api?username=user-${i}`, {
        fetchFn, token: "t", policy, store, config, now: 60_000,
      }),
    );
  }
  // Run in waves so the test harness itself is not the bottleneck.
  for (let wave = 0; wave < tasks.length; wave += 1000) {
    await runBatch(`warm wave ${wave / 1000 + 1}`, tasks.slice(wave, wave + 1000));
  }
  console.log(`warm cache upstream calls during 10000 views: ${upstream - upstreamAfterWarm}`);
}

// Scenario 2, cold unique usernames, gate backpressure visible.
_resetCacheForTests();
{
  let upstream = 0;
  const fetchFn = async (url, init) => {
    upstream += 1;
    await sleep(20);
    const login = JSON.parse(init.body).variables.login;
    return okJson({ data: { rateLimit: { cost: 1 }, user: gqlUser(login) } });
  };
  const config = {
    upstreamBudgetPerHour: 5000,
    upstreamBurst: 5000,
    perUsernameUpstreamPerHour: 0,
    maxConcurrentUpstream: 8,
    upstreamQueueLimit: 256,
    upstreamQueueTimeoutMs: 3000,
  };
  const tasks = Array.from({ length: 1000 }, (_, i) => () =>
    handleStats(`https://x.test/api?username=cold-${i}`, { fetchFn, token: "t", policy, config }),
  );
  await runBatch("cold unique 1000 concurrent", tasks);
  console.log(`cold unique upstream calls admitted: ${upstream}, bounded queue 256, rest fail fast degraded`);
}

// Scenario 3, viral same username coalescing.
_resetCacheForTests();
{
  let upstream = 0;
  const fetchFn = async () => {
    upstream += 1;
    await sleep(20);
    return okJson({ data: { rateLimit: { cost: 1 }, user: gqlUser("viral-user") } });
  };
  const tasks = Array.from({ length: 500 }, () => () =>
    handleStats("https://x.test/api?username=viral-user", { fetchFn, token: "t", policy }),
  );
  await runBatch("viral same user 500 concurrent", tasks);
  console.log(`viral upstream calls: ${upstream}`);
}

// Scenario 4, enumeration negative cache.
_resetCacheForTests();
{
  let upstream = 0;
  const fetchFn = async () => {
    upstream += 1;
    return okJson({ data: { user: null }, errors: [{ type: "NOT_FOUND", message: "no" }] });
  };
  const config = { upstreamBudgetPerHour: 5000, upstreamBurst: 5000, perUsernameUpstreamPerHour: 0, upstreamQueueLimit: 256 };
  for (let pass = 1; pass <= 2; pass += 1) {
    const before = upstream;
    const tasks = Array.from({ length: 200 }, (_, i) => () =>
      handleStats(`https://x.test/api?username=ghost-${i}`, {
        fetchFn, token: "t", policy, config, now: pass * 60_000,
      }),
    );
    await runBatch(`enumeration pass ${pass}`, tasks);
    console.log(`enumeration pass ${pass} upstream calls: ${upstream - before}`);
  }
}

console.log("metrics snapshot:", JSON.stringify(getMetricsSnapshot(), null, 2));
