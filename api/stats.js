// Vercel adapter. Personal scale home only: Hobby caps pause the
// deployment at the limit, which is the incumbent failure mode.
// Public scale belongs on Cloudflare Workers, see DISTRIBUTION.md.
import { handleStats } from "../src/handler.js";
import { scaleConfigFromEnv } from "../src/scale.js";

export default async function handler(req, res) {
  const url = `https://${req.headers.host}${req.url}`;
  const { config } = scaleConfigFromEnv(process.env);
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
  const response = await handleStats(url, {
    method: req.method,
    headers: req.headers,
    token: process.env.GITHUB_TOKEN,
    // Incumbent operator opt in, off by default like the public instance.
    multiPageStars: process.env.FETCH_MULTI_PAGE_STARS === "true",
    config,
    clientIp: forwarded || req.headers["x-real-ip"] || undefined,
  });
  res.status(response.status);
  for (const [key, value] of response.headers) res.setHeader(key, value);
  res.send(await response.text());
}
