import { handleAudit } from "../src/audit.js";
export default async function handler(req, res) {
  const response = await handleAudit(`https://${req.headers.host}${req.url}`, { token: process.env.GITHUB_TOKEN || undefined });
  res.status(response.status);
  for (const [key, value] of response.headers) res.setHeader(key, value);
  res.send(await response.text());
}
