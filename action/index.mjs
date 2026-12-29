import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fetchStats } from "../src/github.js";
import { calculateRank } from "../src/rank.js";
import { renderCard } from "../src/svg.js";

const input = (name, fallback = "") =>
  process.env[`INPUT_${name.toUpperCase().replaceAll("-", "_")}`] || fallback;

export async function generateCard({ username, token, outputPath, includeAllCommits = false, fetchFn = fetch }) {
  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(username || "")) {
    throw new Error("A valid GitHub username is required");
  }
  const stats = await fetchStats(username, { fetchFn, token, includeAllCommits });
  const rank = calculateRank({
    all_commits: includeAllCommits,
    commits: stats.commits,
    prs: stats.prs,
    issues: stats.issues,
    reviews: stats.reviews,
    stars: stats.stars,
    followers: stats.followers,
  });
  const svg = renderCard({ ...stats, allCommits: includeAllCommits }, rank);
  await mkdir(dirname(outputPath) || ".", { recursive: true });
  await writeFile(outputPath, svg);
  return { stats, rank, svg, outputPath };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outputPath = input("output-path", "steadystats.svg");
  const result = await generateCard({
    username: input("username"),
    token: input("token") || undefined,
    outputPath,
    includeAllCommits: input("include-all-commits") === "true",
  });
  if (process.env.GITHUB_OUTPUT) {
    await writeFile(process.env.GITHUB_OUTPUT, `output-path=${outputPath}\n`, { flag: "a" });
  }
  console.log(`SteadyStats wrote ${outputPath} for ${result.stats.username}, rank ${result.rank.level}`);
}
