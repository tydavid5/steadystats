import { handleHealth, handleStats } from "./handler.js";
import { handleAudit } from "./audit.js";
import { scaleConfigFromEnv } from "./scale.js";
import { createCloudflareCacheStore, createKvStore } from "./store.js";

// Cloudflare Workers entry. Bindings expected at deploy time:
// - GITHUB_TOKEN secret, operator read only token, never in code
// - STATS_KV optional KV namespace for cross region last good cards
// - FETCH_MULTI_PAGE_STARS optional "true" operator opt in
// - STATS_PUBLIC_MODE "true" for public scale: 24 hour freshness,
//   7 day stale while revalidate, 1 hour negative cache. Individual
//   STATS_* overrides are clamped in scaleConfigFromEnv.
// Without KV, the Cache API store keeps last good cards per data
// center. Background revalidation is kept alive with waitUntil.
// Put a zone cache rule in front for profile traffic so cache hits
// do not invoke the Worker at all where the plan allows it.
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") return handleHealth();
    if (url.pathname === "/api/audit") return handleAudit(request.url, { token: env.GITHUB_TOKEN || undefined });
    const store = env.STATS_KV
      ? createKvStore(env.STATS_KV)
      : createCloudflareCacheStore(caches.default);
    const { config } = scaleConfigFromEnv(env);
    return handleStats(request.url, {
      method: request.method,
      headers: request.headers,
      token: env.GITHUB_TOKEN,
      multiPageStars: env.FETCH_MULTI_PAGE_STARS === "true",
      store,
      config,
      clientIp: request.headers.get("cf-connecting-ip") ?? undefined,
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
  },
};
