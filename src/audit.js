import { fetchStats } from "./github.js";
import { calculateRank } from "./rank.js";

export const FORMULA = {
  version: "github-readme-stats d650a91",
  weights: { stars: 4, prs: 3, commits: 2, issues: 1, reviews: 1, followers: 1 },
  medians: { stars: 50, prs: 50, commits: 250, issues: 25, reviews: 2, followers: 10 },
  thresholds: { S: 1, "A+": 12.5, A: 25, "A-": 37.5, "B+": 50, B: 62.5, "B-": 75, "C+": 87.5, C: 100 },
};

export async function buildAudit(username, options = {}) {
  const stats = await fetchStats(username, options);
  const rank = calculateRank({
    all_commits: Boolean(options.includeAllCommits),
    commits: stats.commits, prs: stats.prs, issues: stats.issues,
    reviews: stats.reviews, stars: stats.stars, followers: stats.followers,
  });
  return {
    product: "SteadyStats",
    username: stats.username,
    inputs: {
      stars: stats.stars, commits: stats.commits, prs: stats.prs,
      issues: stats.issues, reviews: stats.reviews, followers: stats.followers,
    },
    rank: { level: rank.level, percentile: Number(rank.percentile.toFixed(1)) },
    source: stats.source,
    partial: Boolean(stats.partial),
    formula: FORMULA,
    attribution: "Calculation and definitions match anuraghazra/github-readme-stats at commit d650a91.",
    computedAt: new Date(options.now ?? Date.now()).toISOString(),
  };
}

export async function handleAudit(url, options = {}) {
  const username = new URL(url).searchParams.get("username")?.trim() ?? "";
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=21600, stale-while-revalidate=86400", "x-content-type-options": "nosniff" };
  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(username)) {
    return new Response(JSON.stringify({ error: "Add ?username=your-github-name" }), { status: 400, headers });
  }
  try {
    return new Response(JSON.stringify(await buildAudit(username, options)), { headers });
  } catch {
    return new Response(JSON.stringify({ error: "Stats are unavailable right now. The card endpoint still serves the last good card." }), { status: 502, headers: { ...headers, "cache-control": "no-store" } });
  }
}
