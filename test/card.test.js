import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateRank } from "../src/rank.js";
import { handleStats, _resetCacheForTests, _drainBackgroundForTests } from "../src/handler.js";

function mockFetch(routes) {
  return async (url) => {
    for (const [match, body] of routes) {
      if (url.includes(match)) {
        return { ok: true, status: 200, json: async () => body };
      }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

const goodRoutes = [
  ["/users/tydavid5/repos", [{ fork: false, stargazers_count: 2 }, { fork: true, stargazers_count: 99 }]],
  ["/users/tydavid5", { login: "tydavid5", name: "5", followers: 6 }],
  ["type%3Apr", { total_count: 75 }],
  ["type%3Aissue", { total_count: 3 }],
  ["reviewed-by", { total_count: 3 }],
  ["/search/commits", { total_count: 405 }],
];

test("rank: strong junior numbers land near the B line", () => {
  const rank = calculateRank({ stars: 2, prs: 75, commits: 405, issues: 3, reviews: 3, followers: 6 });
  assert.ok(["B", "B-"].includes(rank.level), rank.level);
  assert.ok(rank.percentile > 55 && rank.percentile < 70, String(rank.percentile));
});

test("rank: empty profile is C, huge profile is S", () => {
  assert.equal(calculateRank({ stars: 0, prs: 0, commits: 0, issues: 0, reviews: 0, followers: 0 }).level, "C");
  assert.equal(
    calculateRank({ stars: 5000, prs: 2000, commits: 5000, issues: 500, reviews: 200, followers: 5000 }).level,
    "S",
  );
});

test("handler renders a card from mocked GitHub responses", async () => {
  _resetCacheForTests();
  // Order matters: reviewed-by query also contains type:pr, so put it first.
  const routes = [
    ["reviewed-by", { total_count: 3 }],
    ...goodRoutes.filter(([m]) => m !== "reviewed-by"),
  ];
  const res = await handleStats("https://x.test/api?username=tydavid5", { fetchFn: mockFetch(routes) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /image\/svg\+xml/);
  assert.match(res.headers.get("cache-control"), /stale-while-revalidate/);
  const body = await res.text();
  assert.match(body, /GitHub Stats/);
  assert.match(body, />75</);
  assert.match(body, />405</);
});

test("handler serves stale card when GitHub fails after a good fetch", async () => {
  _resetCacheForTests();
  const routes = [["reviewed-by", { total_count: 3 }], ...goodRoutes.filter(([m]) => m !== "reviewed-by")];
  const first = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: mockFetch(routes),
    now: 0,
  });
  assert.equal(first.headers.get("x-cache"), "miss");
  const failing = async () => ({ ok: false, status: 403, json: async () => ({}) });
  const second = await handleStats("https://x.test/api?username=tydavid5", {
    fetchFn: failing,
    now: 7 * 60 * 60 * 1000,
  });
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("x-cache"), "stale-revalidate");
  assert.equal(second.headers.get("x-stale-age"), String(7 * 60 * 60));
  await _drainBackgroundForTests();
  assert.match(await second.text(), /GitHub Stats/);
});

test("handler returns degraded SVG, never a broken image, on total failure", async () => {
  _resetCacheForTests();
  const failing = async () => ({ ok: false, status: 429, json: async () => ({}) });
  const res = await handleStats("https://x.test/api?username=nobody-here", { fetchFn: failing });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<svg/);
});

test("handler rejects bad usernames with a helpful card", async () => {
  const res = await handleStats("https://x.test/api?username=<script>", {
    fetchFn: async () => { throw new Error("must not be called"); },
  });
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /username=/);
  assert.doesNotMatch(body, /<script>/);
});
