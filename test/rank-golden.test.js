import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateRank } from "../src/rank.js";
import {
  fetchStatsGraphQL,
  mapGraphQLStats,
} from "../src/github.js";
import { handleStats, _resetCacheForTests } from "../src/handler.js";

// Golden fixtures copied from incumbent tests/calculateRank.test.js at
// commit d650a91, exact percentiles included.
const incumbentFixtures = [
  ["new user C", { all_commits: false, commits: 0, prs: 0, issues: 0, reviews: 0, repos: 0, stars: 0, followers: 0 }, "C", 100],
  ["beginner B-", { all_commits: false, commits: 125, prs: 25, issues: 10, reviews: 5, repos: 0, stars: 25, followers: 5 }, "B-", 65.02918514848255],
  ["median B+", { all_commits: false, commits: 250, prs: 50, issues: 25, reviews: 10, repos: 0, stars: 50, followers: 10 }, "B+", 46.09375],
  ["median all commits B+", { all_commits: true, commits: 1000, prs: 50, issues: 25, reviews: 10, repos: 0, stars: 50, followers: 10 }, "B+", 46.09375],
  ["advanced A", { all_commits: false, commits: 500, prs: 100, issues: 50, reviews: 20, repos: 0, stars: 200, followers: 40 }, "A", 20.841471354166664],
  ["expert A+", { all_commits: false, commits: 1000, prs: 200, issues: 100, reviews: 40, repos: 0, stars: 800, followers: 160 }, "A+", 5.575988339442828],
  ["sindresorhus S", { all_commits: false, commits: 1300, prs: 1500, issues: 4500, reviews: 1000, repos: 0, stars: 600000, followers: 50000 }, "S", 0.4578556547153667],
];

for (const [name, input, level, percentile] of incumbentFixtures) {
  test(`golden incumbent fixture: ${name}`, () => {
    const rank = calculateRank(input);
    assert.equal(rank.level, level);
    // Incumbent uses toBeCloseTo for the beginner fixture, float order
    // can differ in the last bits across engines.
    assert.ok(Math.abs(rank.percentile - percentile) < 1e-12, String(rank.percentile));
  });
}

// Hand computed boundary cases. Setting every cdf to the same value t
// makes the weighted score exactly t, so percentile is (1 - t) * 100.
// Exponential stats invert as -median * log2(1 - t), log normal stats
// as median * t / (1 - t). Each threshold is checked at the boundary
// and just above it, where the level must drop to the next band.
const THRESHOLDS = [1, 12.5, 25, 37.5, 50, 62.5, 75, 87.5, 100];
const LEVELS = ["S", "A+", "A", "A-", "B+", "B", "B-", "C+", "C"];

function statsForScore(t) {
  const exp = (median) => -median * Math.log2(1 - t);
  const log = (median) => (median * t) / (1 - t);
  return {
    all_commits: false,
    commits: exp(250),
    prs: exp(50),
    issues: exp(25),
    reviews: exp(2),
    repos: 0,
    stars: log(50),
    followers: log(10),
  };
}

for (let i = 0; i < THRESHOLDS.length; i++) {
  const threshold = THRESHOLDS[i];
  test(`golden boundary percentile ${threshold} is ${LEVELS[i]}`, () => {
    if (threshold === 100) {
      const rank = calculateRank(statsForScore(0));
      assert.equal(rank.percentile, 100);
      assert.equal(rank.level, "C");
      return;
    }
    const t = 1 - threshold / 100;
    const at = calculateRank(statsForScore(t));
    assert.ok(Math.abs(at.percentile - threshold) < 1e-9, String(at.percentile));
    // A hair more score crosses into this band, a hair less drops out.
    const inside = calculateRank(statsForScore(t * (1 + 1e-9) + 1e-12));
    assert.equal(inside.level, LEVELS[i]);
    const outside = calculateRank(statsForScore(t * (1 - 1e-7)));
    assert.equal(outside.level, LEVELS[i + 1]);
    assert.ok(outside.percentile > threshold);
  });
}

test("all_commits median switch: 1000 all time equals 250 last year", () => {
  const base = { prs: 50, issues: 25, reviews: 10, repos: 0, stars: 50, followers: 10 };
  const lastYear = calculateRank({ ...base, all_commits: false, commits: 250 });
  const allTime = calculateRank({ ...base, all_commits: true, commits: 1000 });
  const allTimeLow = calculateRank({ ...base, all_commits: true, commits: 250 });
  assert.equal(allTime.percentile, lastYear.percentile);
  assert.ok(allTimeLow.percentile > lastYear.percentile);
});

const okJson = (body) => ({ ok: true, status: 200, json: async () => body });

function gqlUser(nodes, pageInfo = { hasNextPage: false, endCursor: null }) {
  return {
    name: "5",
    login: "tydavid5",
    commits: { totalCommitContributions: 390 },
    reviews: { totalPullRequestReviewContributions: 2 },
    repositoriesContributedTo: { totalCount: 33 },
    pullRequests: { totalCount: 70 },
    openIssues: { totalCount: 1 },
    closedIssues: { totalCount: 2 },
    followers: { totalCount: 6 },
    repositories: { totalCount: nodes.length, nodes, pageInfo },
  };
}

test("stars: forks count, exclude_repo filters by name", () => {
  const user = gqlUser([
    { name: "own", stargazers: { totalCount: 3 } },
    { name: "forked", stargazers: { totalCount: 99 } },
    { name: "hidden", stargazers: { totalCount: 50 } },
  ]);
  assert.equal(mapGraphQLStats(user).stars, 152);
  assert.equal(mapGraphQLStats(user, { excludeRepos: ["hidden"] }).stars, 102);
});

test("stars pagination: default first page only, opt in follows exact incumbent condition", async () => {
  const page1 = gqlUser(
    [{ name: "a", stargazers: { totalCount: 5 } }],
    { hasNextPage: true, endCursor: "cursor1" },
  );
  const page2 = { repositories: { totalCount: 2, nodes: [{ name: "b", stargazers: { totalCount: 7 } }], pageInfo: { hasNextPage: false, endCursor: null } } };
  let calls = 0;
  const fetchFn = async (url, init) => {
    calls++;
    const vars = JSON.parse(init.body).variables;
    return okJson({ data: { user: vars.after ? page2 : page1 } });
  };
  const def = await fetchStatsGraphQL("tydavid5", { fetchFn, token: "t" });
  assert.equal(def.stars, 5);
  assert.equal(calls, 1);
  calls = 0;
  const multi = await fetchStatsGraphQL("tydavid5", { fetchFn, token: "t", multiPageStars: true });
  assert.equal(multi.stars, 12);
  assert.equal(calls, 2);
});

test("stars pagination stops when a page contains a zero star repo", async () => {
  const page1 = gqlUser(
    [
      { name: "a", stargazers: { totalCount: 5 } },
      { name: "z", stargazers: { totalCount: 0 } },
    ],
    { hasNextPage: true, endCursor: "cursor1" },
  );
  let calls = 0;
  const fetchFn = async () => {
    calls++;
    return okJson({ data: { user: page1 } });
  };
  const stats = await fetchStatsGraphQL("tydavid5", { fetchFn, token: "t", multiPageStars: true });
  assert.equal(stats.stars, 5);
  assert.equal(calls, 1);
});

test("include_all_commits uses REST author search total, no date window", async () => {
  const seen = [];
  const fetchFn = async (url) => {
    seen.push(url);
    if (url.includes("/search/commits")) return okJson({ total_count: 1234 });
    return okJson({ data: { user: gqlUser([]) } });
  };
  const stats = await fetchStatsGraphQL("tydavid5", {
    fetchFn,
    token: "t",
    includeAllCommits: true,
  });
  assert.equal(stats.commits, 1234);
  assert.equal(stats.allCommits, true);
  const searchUrl = seen.find((u) => u.includes("/search/commits"));
  assert.match(decodeURIComponent(searchUrl), /q=author:tydavid5&/);
  assert.doesNotMatch(decodeURIComponent(searchUrl), /committer-date/);
});

test("commits_year sends startTime Jan 1 UTC", async () => {
  let vars;
  const fetchFn = async (url, init) => {
    vars = JSON.parse(init.body).variables;
    return okJson({ data: { user: gqlUser([]) } });
  };
  await fetchStatsGraphQL("tydavid5", { fetchFn, token: "t", commitsYear: "2025" });
  assert.equal(vars.startTime, "2025-01-01T00:00:00Z");
});

test("handler include_all_commits switches rank median and label", async () => {
  _resetCacheForTests();
  const fetchFn = async (url) => {
    if (url.includes("/search/commits")) return okJson({ total_count: 1000 });
    return okJson({ data: { user: gqlUser([{ name: "a", stargazers: { totalCount: 50 } }]) } });
  };
  const res = await handleStats(
    "https://x.test/api?username=tydavid5&include_all_commits=true",
    { fetchFn, token: "t" },
  );
  const body = await res.text();
  assert.match(body, /Total Commits:/);
  assert.doesNotMatch(body, /last year/);
  assert.match(body, />1k</);
});
