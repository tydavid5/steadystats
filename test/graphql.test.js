import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchStats, fetchStatsGraphQL, mapGraphQLStats, GRAPHQL_QUERY } from "../src/github.js";
import { calculateRank } from "../src/rank.js";
import { handleStats, _resetCacheForTests } from "../src/handler.js";

// Fixture shaped like a real GraphQL user payload, values near the
// last verified incumbent card for tydavid5, Dec 24 2026.
const gqlUser = {
  name: "5",
  login: "tydavid5",
  commits: { totalCommitContributions: 390 },
  reviews: { totalPullRequestReviewContributions: 2 },
  repositoriesContributedTo: { totalCount: 33 },
  pullRequests: { totalCount: 70 },
  openIssues: { totalCount: 1 },
  closedIssues: { totalCount: 2 },
  followers: { totalCount: 6 },
  repositories: {
    totalCount: 67,
    nodes: [
      { name: "bloop", stargazers: { totalCount: 1 } },
      { name: "flop-testnet-agent-guide", stargazers: { totalCount: 1 } },
      { name: "anfaani", stargazers: { totalCount: 0 } },
    ],
  },
};

const okJson = (body) => ({ ok: true, status: 200, json: async () => body });

test("graphql query carries incumbent definitions", () => {
  assert.match(GRAPHQL_QUERY, /totalCommitContributions/);
  assert.match(GRAPHQL_QUERY, /totalPullRequestReviewContributions/);
  assert.match(GRAPHQL_QUERY, /ownerAffiliations: OWNER/);
  assert.doesNotMatch(GRAPHQL_QUERY, /restrictedContributionsCount/);
  assert.doesNotMatch(GRAPHQL_QUERY, /isFork/);
});

test("graphql mapping sums stars, adds open and closed issues", () => {
  const stats = mapGraphQLStats(gqlUser);
  assert.deepEqual(
    [stats.stars, stats.commits, stats.prs, stats.issues, stats.reviews, stats.followers, stats.source],
    [2, 390, 70, 3, 2, 6, "graphql"],
  );
  const rank = calculateRank(stats);
  assert.equal(rank.level, "B-");
  assert.ok(rank.percentile > 62.5 && rank.percentile < 70, String(rank.percentile));
});

test("graphql fetch posts one query with bearer token from option only", async () => {
  let seen;
  const fetchFn = async (url, init) => {
    seen = { url, init };
    return okJson({ data: { user: gqlUser } });
  };
  const stats = await fetchStatsGraphQL("tydavid5", { fetchFn, token: "test-token" });
  assert.equal(stats.commits, 390);
  assert.match(seen.url, /\/graphql$/);
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers.authorization, "Bearer test-token");
  assert.equal(JSON.parse(seen.init.body).variables.login, "tydavid5");
});

test("graphql without token refuses, never calls network", async () => {
  await assert.rejects(
    fetchStatsGraphQL("tydavid5", { fetchFn: async () => { throw new Error("must not call"); } }),
    /operator token/,
  );
});

test("graphql partial data serves arrived fields and flags partial", async () => {
  const partial = { ...gqlUser, reviews: null, followers: null };
  const fetchFn = async () => okJson({
    data: { user: partial },
    errors: [{ type: "SERVICE_UNAVAILABLE", message: "reviews field timed out" }],
  });
  const stats = await fetchStatsGraphQL("tydavid5", { fetchFn, token: "t" });
  assert.equal(stats.partial, true);
  assert.equal(stats.commits, 390);
  assert.equal(stats.reviews, 0);
  assert.equal(stats.followers, 0);
});

test("graphql repositories refused by fine-grained token supplements exact stars", async () => {
  const partial = { ...gqlUser, repositories: null };
  const fetchFn = async (url) => {
    if (url.endsWith("/graphql")) {
      return okJson({
        data: { user: partial },
        errors: [{
          type: "FORBIDDEN",
          path: ["user", "repositories"],
          message: "Resource not accessible by personal access token",
        }],
      });
    }
    return okJson([
      { name: "bloop", fork: false, stargazers_count: 1 },
      { name: "flop-testnet-agent-guide", fork: false, stargazers_count: 1 },
      { name: "anfaani", fork: false, stargazers_count: 0 },
    ]);
  };
  const stats = await fetchStatsGraphQL("tydavid5", { fetchFn, token: "t" });
  assert.equal(stats.stars, 2);
  assert.equal(stats.starsSource, "rest-repos");
  assert.equal(stats.partial, undefined);
  assert.equal(stats.commits, 390);
});

test("graphql rate limit error type is flagged", async () => {
  const fetchFn = async () => okJson({
    data: { user: null },
    errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }],
  });
  await assert.rejects(fetchStatsGraphQL("tydavid5", { fetchFn, token: "t" }), (err) => {
    assert.equal(err.rateLimited, true);
    assert.equal(err.code, "RATE_LIMITED");
    return true;
  });
});

test("graphql http 403 is flagged rate limited", async () => {
  const fetchFn = async () => ({ ok: false, status: 403, json: async () => ({}) });
  await assert.rejects(fetchStatsGraphQL("tydavid5", { fetchFn, token: "t" }), (err) => {
    assert.equal(err.rateLimited, true);
    return true;
  });
});

test("graphql failure falls back to labelled rest search", async () => {
  const fetchFn = async (url) => {
    if (url.endsWith("/graphql")) return { ok: false, status: 502, json: async () => ({}) };
    if (url.includes("/repos")) return okJson([{ fork: false, stargazers_count: 2 }]);
    if (url.includes("/users/")) return okJson({ login: "tydavid5", name: "5", followers: 6 });
    if (url.includes("reviewed-by")) return okJson({ total_count: 10 });
    if (url.includes("/search/commits")) return okJson({ total_count: 582 });
    if (url.includes("type%3Apr")) return okJson({ total_count: 75 });
    return okJson({ total_count: 3 });
  };
  const stats = await fetchStats("tydavid5", { fetchFn, token: "t" });
  assert.equal(stats.source, "rest-search");
  assert.equal(stats.graphqlError, "502");
  assert.equal(stats.commits, 582);
});

test("handler exposes stats source header", async () => {
  _resetCacheForTests();
  const fetchFn = async () => okJson({ data: { user: gqlUser } });
  const res = await handleStats("https://x.test/api?username=tydavid5", { fetchFn, token: "t" });
  assert.equal(res.headers.get("x-stats-source"), "graphql");
  assert.match(await res.text(), />390</);
});
