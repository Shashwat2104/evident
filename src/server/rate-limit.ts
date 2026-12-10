// shortcut: counts live in this serverless instance's memory only, so limits are per instance and reset on cold start.
// Upgrade when a shared store is allowed (constitution 4.9 documents this limitation).
const hits = new Map<string, number[]>();

/** Returns true if the call is allowed, false if `key` already used `limit` calls in the last `windowMs`. */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
  return true;
}

/** Tests only. */
export function resetRateLimits(): void {
  hits.clear();
}
