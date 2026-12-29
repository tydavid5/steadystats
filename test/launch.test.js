import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildAudit, handleAudit } from "../src/audit.js";
import { generateCard } from "../action/index.mjs";

const graphql = {
  data: { rateLimit: { cost: 1 }, user: {
    name: "5", login: "tydavid5",
    commits: { totalCommitContributions: 408 },
    reviews: { totalPullRequestReviewContributions: 4 },
    repositoriesContributedTo: { totalCount: 30 },
    pullRequests: { totalCount: 75 },
    openIssues: { totalCount: 1 }, closedIssues: { totalCount: 2 },
    followers: { totalCount: 6 },
    repositories: { totalCount: 2, nodes: [{ name: "a", stargazers: { totalCount: 1 } }, { name: "b", stargazers: { totalCount: 1 } }], pageInfo: { hasNextPage: false, endCursor: null } },
  } },
};
const fetchFn = async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => graphql });

test("audit proof exposes inputs formula source attribution", async () => {
  const audit = await buildAudit("tydavid5", { fetchFn, token: "test", now: Date.UTC(2026, 11, 29) });
  assert.equal(audit.product, "SteadyStats");
  assert.equal(audit.inputs.reviews, 4);
  assert.equal(audit.rank.level, "B");
  assert.match(audit.attribution, /github-readme-stats/);
});

test("audit endpoint rejects bad username without upstream", async () => {
  const res = await handleAudit("https://steadystats.example/api/audit?username=bad_name", { fetchFn });
  assert.equal(res.status, 400);
});

test("action generates committed SVG", async () => {
  const out = new URL("../.tmp-steadystats.svg", import.meta.url).pathname;
  const result = await generateCard({ username: "tydavid5", token: "test", outputPath: out, fetchFn });
  assert.match(result.svg, /GitHub Stats/);
  assert.match(await readFile(out, "utf8"), /top 61\.2%/);
});

test("launch assets carry SteadyStats name and funnel", async () => {
  const landing = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const action = await readFile(new URL("../action.yml", import.meta.url), "utf8");
  assert.match(landing, /never go blank/);
  assert.match(landing, /Copy Markdown/);
  assert.match(action, /name: SteadyStats/);
});
