// In-memory token-bucket rate limiter, one bucket per key (client IP).

/**
 * @param {{ capacity: number, refillPerSec: number, now?: () => number, maxKeys?: number }} opts
 */
export function createRateLimiter({ capacity, refillPerSec, now = Date.now, maxKeys = 10_000 }) {
  if (!(capacity > 0) || !(refillPerSec > 0)) throw new RangeError('capacity and refillPerSec must be > 0');
  const buckets = new Map();
  const fullAfterMs = (capacity / refillPerSec) * 1000;

  function sweep(t) {
    for (const [key, b] of buckets) {
      if (t - b.updated >= fullAfterMs) buckets.delete(key); // full again, same as a fresh bucket
    }
  }

  /**
   * Take one token for `key`.
   * @returns {{ allowed: boolean, remaining: number, retryAfterSec: number }}
   */
  function take(key) {
    const t = now();
    let b = buckets.get(key);
    if (!b) {
      if (buckets.size >= maxKeys) sweep(t);
      b = { tokens: capacity, updated: t };
      buckets.set(key, b);
    } else {
      const elapsed = Math.max(0, t - b.updated) / 1000;
      b.tokens = Math.min(capacity, b.tokens + elapsed * refillPerSec);
      b.updated = t;
    }
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, remaining: Math.floor(b.tokens), retryAfterSec: 0 };
    }
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((1 - b.tokens) / refillPerSec) };
  }

  return { take, size: () => buckets.size };
}

/** Express middleware that answers 429 with a JSON error when the bucket is empty. */
export function rateLimitMiddleware(limiter) {
  return (req, res, next) => {
    const r = limiter.take(req.ip ?? 'unknown');
    if (r.allowed) return next();
    res.set('Retry-After', String(r.retryAfterSec));
    return res.status(429).json({ code: 'RATE_LIMITED', message: `Too many requests; retry in ${r.retryAfterSec} s` });
  };
}
