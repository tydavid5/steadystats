// Aggregate health and metrics, no usernames or IPs.
import { handleHealth } from "../src/handler.js";

export default async function handler(req, res) {
  const response = handleHealth();
  res.status(response.status);
  for (const [key, value] of response.headers) res.setHeader(key, value);
  res.send(await response.text());
}
