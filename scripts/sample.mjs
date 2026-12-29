// Renders a sample card. With GITHUB_TOKEN in the environment it runs
// the GraphQL path matching incumbent definitions. Without a token it
// uses labelled REST search. Falls back to fixture numbers if the API
// is rate limited, and says so. Token is never printed.
import { writeFileSync } from "node:fs";
import { fetchStats } from "../src/github.js";
import { calculateRank } from "../src/rank.js";
import { renderCard } from "../src/svg.js";

const username = process.argv[2] ?? "tydavid5";
let stats;
try {
  stats = await fetchStats(username, { token: process.env.GITHUB_TOKEN });
  console.log("live public API:", JSON.stringify(stats));
} catch (err) {
  console.log(`public API failed (${err.message}), using fixture numbers`);
  stats = { username, name: "5", stars: 2, commits: 405, prs: 75, issues: 3, reviews: 3, followers: 6 };
}
const rank = calculateRank(stats);
console.log("rank:", JSON.stringify(rank));
writeFileSync(new URL("../sample.svg", import.meta.url), renderCard(stats, rank));
console.log("wrote sample.svg");
