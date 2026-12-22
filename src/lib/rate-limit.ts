/**
 * Minimal in-memory fixed-window rate limiter.
 *
 * Suitable for a single long-lived Node process. On serverless platforms
 * each instance has its own map, so this is best-effort abuse damping,
 * not a hard guarantee. Replace with a shared store (e.g. Redis/Upstash)
 * if the app moves to multi-instance serverless.
 */

const buckets = new Map<string, number[]>();

const MAX_KEYS = 10_000;

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;

  if (buckets.size > MAX_KEYS) {
    for (const [k, hits] of buckets) {
      const fresh = hits.filter((t) => t > cutoff);
      if (fresh.length === 0) buckets.delete(k);
      else buckets.set(k, fresh);
    }
  }

  const hits = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return false;
  }
  hits.push(now);
  buckets.set(key, hits);
  return true;
}
