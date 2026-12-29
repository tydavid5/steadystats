// Bounded reliability primitives. Everything here has a hard size or
// time bound so abuse or a sick upstream cannot grow memory, queue
// work without limit, or hammer GitHub.

export class LruMap {
  constructor({ maxEntries = 500, maxBytes = 2 * 1024 * 1024, sizeOf = () => 1 } = {}) {
    this.maxEntries = Math.max(1, maxEntries);
    this.maxBytes = Math.max(1, maxBytes);
    this.sizeOf = sizeOf;
    this.map = new Map();
    this.bytes = 0;
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  peek(key) {
    return this.map.get(key)?.value;
  }

  set(key, value) {
    const bytes = Math.max(1, this.sizeOf(value));
    if (bytes > this.maxBytes) return false;
    const old = this.map.get(key);
    if (old) {
      this.bytes -= old.bytes;
      this.map.delete(key);
    }
    this.map.set(key, { value, bytes });
    this.bytes += bytes;
    while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      const oldest = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      this.bytes -= oldest.bytes;
    }
    return true;
  }

  delete(key) {
    const old = this.map.get(key);
    if (!old) return false;
    this.bytes -= old.bytes;
    return this.map.delete(key);
  }

  clear() {
    this.map.clear();
    this.bytes = 0;
  }

  get size() {
    return this.map.size;
  }
}

export class CircuitBreaker {
  constructor({ failureThreshold = 3, openMs = 60_000 } = {}) {
    this.failureThreshold = Math.max(1, failureThreshold);
    this.openMs = Math.max(0, openMs);
    this.failures = 0;
    this.openedAt = null;
    this.probeInFlight = false;
  }

  // Returns true when a call may proceed. After the open window one
  // half open probe is admitted, concurrent callers still fail fast.
  tryAcquire(now) {
    if (this.openedAt === null) return true;
    if (now - this.openedAt < this.openMs) return false;
    if (this.probeInFlight) return false;
    this.probeInFlight = true;
    return true;
  }

  abandonProbe() {
    this.probeInFlight = false;
  }

  recordSuccess() {
    this.failures = 0;
    this.openedAt = null;
    this.probeInFlight = false;
  }

  recordFailure(now) {
    this.probeInFlight = false;
    this.failures += 1;
    if (this.failures >= this.failureThreshold) this.openedAt = now;
  }

  retryAfterSeconds(now) {
    if (this.openedAt === null) return 0;
    return Math.max(0, Math.ceil((this.openedAt + this.openMs - now) / 1000));
  }

  reset() {
    this.failures = 0;
    this.openedAt = null;
    this.probeInFlight = false;
  }
}

// Fixed concurrency gate. Callers beyond the limit fail fast and serve
// stale or degraded instead of queueing without bound.
export class ConcurrencyGate {
  constructor(max = 8) {
    this.max = Math.max(1, max);
    this.active = 0;
    this.queue = [];
  }

  tryAcquire() {
    if (this.active >= this.max) return false;
    this.active += 1;
    return true;
  }

  // Bounded queue with timeout. Cold bursts wait briefly for a slot
  // instead of all degrading, but the queue itself is capped so a
  // flood cannot grow memory or latency without bound. Resolves
  // true when a slot is held, false on queue full or timeout.
  acquire({ maxQueue = 0, timeoutMs = 2000 } = {}) {
    if (this.tryAcquire()) return Promise.resolve(true);
    if (this.queue.length >= maxQueue) return Promise.resolve(false);
    return new Promise((resolve) => {
      const waiter = { resolve, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this.queue.indexOf(waiter);
        if (index >= 0) this.queue.splice(index, 1);
        resolve(false);
      }, Math.max(1, timeoutMs));
      this.queue.push(waiter);
    });
  }

  release() {
    const waiter = this.queue.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(true); // slot transfers, active count unchanged
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }

  reset() {
    this.active = 0;
    for (const waiter of this.queue.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve(false);
    }
  }
}

const SAFE_REASONS = new Set([
  "error", "timeout", "rate-limited", "not-found", "upstream",
  "circuit-open", "busy", "partial", "graphql", "rest-search",
  "abuse-limit", "budget-limit",
]);

// Error text from upstream is never reflected. It can echo request
// details, so only an allowlisted reason code reaches headers or body.
export function safeReason(err) {
  if (!err) return "error";
  if (err.code === "CIRCUIT_OPEN") return "circuit-open";
  if (err.code === "UPSTREAM_BUSY") return "busy";
  if (err.code === "ABUSE_LIMIT") return "abuse-limit";
  if (err.code === "BUDGET_LIMIT") return "budget-limit";
  if (err.code === "TIMEOUT" || err.name === "TimeoutError" || err.name === "AbortError") return "timeout";
  if (err.rateLimited || err.status === 403 || err.status === 429) return "rate-limited";
  if (err.notFound || err.status === 404 || err.code === "NOT_FOUND") return "not-found";
  if (typeof err.status === "number") return "upstream";
  return "error";
}

export function isSafeReason(value) {
  return SAFE_REASONS.has(value);
}

export async function etagFor(body) {
  const bytes = new TextEncoder().encode(body);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `"sha256-${hex.slice(0, 32)}"`;
}

export function ifNoneMatchMatches(header, etag) {
  if (!header || !etag) return false;
  return header
    .split(",")
    .map((part) => part.trim().replace(/^W\//, ""))
    .some((candidate) => candidate === "*" || candidate === etag);
}
