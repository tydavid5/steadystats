import { LruMap } from "./reliability.js";

// Store interface: async get(key), async set(key, entry, ttlSeconds),
// async delete(key). Entry shape: { svg, at, source, partial, etag }.
// The handler owns freshness decisions, the store only persists the
// last good card so stale fallback survives instance restarts.

export class MemoryStore {
  constructor({ maxEntries = 500, maxBytes = 2 * 1024 * 1024 } = {}) {
    this.lru = new LruMap({
      maxEntries,
      maxBytes,
      sizeOf: (entry) => entry.svg.length + 128,
    });
  }

  async get(key) {
    return this.lru.get(key);
  }

  async set(key, entry) {
    return this.lru.set(key, entry);
  }

  async delete(key) {
    return this.lru.delete(key);
  }

  clear() {
    this.lru.clear();
  }

  get size() {
    return this.lru.size;
  }
}

// Cloudflare Cache API adapter. Pass caches.default in a Worker. The
// cache key is a synthetic URL on a reserved host, never a real route.
// Cache API is per data center and entries can be evicted under
// pressure, so this is a durability boost, not a guarantee.
export function createCloudflareCacheStore(cache, { baseUrl = "https://steadystats-cache.invalid" } = {}) {
  const requestFor = (key) => new Request(`${baseUrl}/${encodeURIComponent(key)}`);
  return {
    async get(key) {
      const res = await cache.match(requestFor(key));
      if (!res) return undefined;
      const at = Number(res.headers.get("x-stored-at"));
      if (!Number.isFinite(at)) return undefined;
      return {
        svg: await res.text(),
        at,
        source: res.headers.get("x-stats-source") || "unknown",
        partial: res.headers.get("x-stats-partial") === "true",
        etag: res.headers.get("etag") || undefined,
      };
    },
    async set(key, entry, ttlSeconds = 7 * 24 * 60 * 60) {
      const headers = {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": `public, max-age=${Math.max(60, Math.floor(ttlSeconds))}`,
        "x-stored-at": String(entry.at),
        "x-stats-source": entry.source || "unknown",
      };
      if (entry.partial) headers["x-stats-partial"] = "true";
      if (entry.etag) headers.etag = entry.etag;
      await cache.put(requestFor(key), new Response(entry.svg, { headers }));
      return true;
    },
    async delete(key) {
      return cache.delete(requestFor(key));
    },
  };
}

// Cloudflare KV adapter. Pass a KV namespace binding. KV is eventually
// consistent across regions, writes are the scarce free tier resource,
// so the handler only writes on a fresh fetch, never per request.
export function createKvStore(kv, { prefix = "card:" } = {}) {
  return {
    async get(key) {
      const raw = await kv.get(prefix + key);
      if (!raw) return undefined;
      try {
        const entry = JSON.parse(raw);
        if (typeof entry?.svg !== "string" || !Number.isFinite(entry?.at)) return undefined;
        return entry;
      } catch {
        return undefined;
      }
    },
    async set(key, entry, ttlSeconds = 7 * 24 * 60 * 60) {
      await kv.put(prefix + key, JSON.stringify(entry), {
        expirationTtl: Math.max(60, Math.floor(ttlSeconds)),
      });
      return true;
    },
    async delete(key) {
      await kv.delete(prefix + key);
      return true;
    },
  };
}
