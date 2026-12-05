import { describe, expect, it } from 'vitest';
import { UpdateRateLimiter } from './update-rate-limiter.js';

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('UpdateRateLimiter', () => {
  it('allows the first update for a login', () => {
    const limiter = new UpdateRateLimiter(1000, clock().now);
    expect(limiter.check('1')).toEqual({ allowed: true });
  });

  it('rejects a second update inside the interval with a whole-second Retry-After', () => {
    const c = clock();
    const limiter = new UpdateRateLimiter(1000, c.now);
    limiter.check('1');
    c.advance(200);
    expect(limiter.check('1')).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it('rounds Retry-After up for longer intervals', () => {
    const c = clock();
    const limiter = new UpdateRateLimiter(5000, c.now);
    limiter.check('1');
    c.advance(1500);
    expect(limiter.check('1')).toEqual({ allowed: false, retryAfterSeconds: 4 });
  });

  it('allows the update again once the interval has passed', () => {
    const c = clock();
    const limiter = new UpdateRateLimiter(1000, c.now);
    limiter.check('1');
    c.advance(1000);
    expect(limiter.check('1')).toEqual({ allowed: true });
  });

  it('does not let a rejected update extend the wait', () => {
    const c = clock();
    const limiter = new UpdateRateLimiter(1000, c.now);
    limiter.check('1');
    c.advance(900);
    limiter.check('1');
    c.advance(100);
    expect(limiter.check('1')).toEqual({ allowed: true });
  });

  it('limits each login independently', () => {
    const limiter = new UpdateRateLimiter(1000, clock().now);
    limiter.check('1');
    expect(limiter.check('2')).toEqual({ allowed: true });
  });

  it('is disabled by a zero interval', () => {
    const limiter = new UpdateRateLimiter(0, clock().now);
    limiter.check('1');
    expect(limiter.check('1')).toEqual({ allowed: true });
  });

  it('sweeps expired entries without forgetting live ones', () => {
    const c = clock();
    const limiter = new UpdateRateLimiter(120_000, c.now);
    limiter.check('old');
    c.advance(119_000);
    limiter.check('recent');
    c.advance(2_000); // past the 60s sweep and past 'old's interval, still inside 'recent's
    expect(limiter.check('old')).toEqual({ allowed: true });
    expect(limiter.check('recent').allowed).toBe(false);
  });
});
