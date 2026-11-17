import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import express from 'express';
import request from 'supertest';
import { createRateLimiter, rateLimitMiddleware } from '../src/rateLimit.js';

function clock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

describe('createRateLimiter', () => {
  it('allows `capacity` requests, then refuses until tokens refill', () => {
    const c = clock();
    const rl = createRateLimiter({ capacity: 3, refillPerSec: 1, now: c.now });
    expect([1, 2, 3].map(() => rl.take('a').allowed)).toEqual([true, true, true]);
    const denied = rl.take('a');
    expect(denied).toEqual({ allowed: false, remaining: 0, retryAfterSec: 1 });
    c.advance(1000);
    expect(rl.take('a').allowed).toBe(true);
  });

  it('keeps separate buckets per key', () => {
    const rl = createRateLimiter({ capacity: 1, refillPerSec: 1, now: () => 0 });
    expect(rl.take('a').allowed).toBe(true);
    expect(rl.take('a').allowed).toBe(false);
    expect(rl.take('b').allowed).toBe(true);
  });

  it('drops full idle buckets when maxKeys is reached', () => {
    const c = clock();
    const rl = createRateLimiter({ capacity: 2, refillPerSec: 1, now: c.now, maxKeys: 3 });
    ['a', 'b', 'c'].forEach((k) => rl.take(k));
    c.advance(2000);
    rl.take('d');
    expect(rl.size()).toBe(1);
  });

  it('rejects invalid settings', () => {
    expect(() => createRateLimiter({ capacity: 0, refillPerSec: 1 })).toThrow(RangeError);
    expect(() => createRateLimiter({ capacity: 1, refillPerSec: NaN })).toThrow(RangeError);
  });

  // Property: over any window, allowed requests <= capacity + refill * elapsed.
  it('never allows more than capacity + refillPerSec * elapsed', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 20 }),
      fc.double({ min: 0.1, max: 10, noNaN: true }),
      fc.array(fc.integer({ min: 0, max: 2000 }), { minLength: 1, maxLength: 200 }),
      (capacity, refillPerSec, gaps) => {
        const c = clock();
        const rl = createRateLimiter({ capacity, refillPerSec, now: c.now });
        let allowed = 0;
        for (const gap of gaps) {
          c.advance(gap);
          if (rl.take('k').allowed) allowed += 1;
        }
        const elapsedSec = gaps.reduce((s, g) => s + g, 0) / 1000;
        return allowed <= capacity + refillPerSec * elapsedSec + 1e-9;
      },
    ), { numRuns: 500 });
  });
});

describe('rateLimitMiddleware', () => {
  it('returns 429 JSON with Retry-After', async () => {
    const app = express();
    app.get('/x', rateLimitMiddleware(createRateLimiter({ capacity: 1, refillPerSec: 0.1 })), (req, res) => res.send('ok'));
    await request(app).get('/x').expect(200);
    const res = await request(app).get('/x').expect(429);
    expect(res.body.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBe('10');
  });
});
