const SWEEP_INTERVAL_MS = 60 * 1000;

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * Per-login abuse guard for `POST /api/update`. The plugin owns the sync cadence (an hourly
 * snapshot plus user-triggered "Sync now"); this only protects the service from a buggy or hostile
 * client hammering it, so the limit is deliberately loose: at most one accepted update per login
 * every `minIntervalMs`. In-process and single-instance, like the auth cache.
 */
export class UpdateRateLimiter {
  private readonly lastAccepted = new Map<string, number>();
  private lastSweep: number;

  constructor(
    private readonly minIntervalMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.lastSweep = now();
  }

  check(loginId: string): RateLimitDecision {
    if (this.minIntervalMs <= 0) return { allowed: true };

    const now = this.now();
    if (now - this.lastSweep >= SWEEP_INTERVAL_MS) {
      this.sweep(now);
    }

    const last = this.lastAccepted.get(loginId);
    if (last !== undefined && now - last < this.minIntervalMs) {
      const remainingMs = this.minIntervalMs - (now - last);
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
    }

    this.lastAccepted.set(loginId, now);
    return { allowed: true };
  }

  private sweep(now: number): void {
    for (const [loginId, last] of this.lastAccepted) {
      if (now - last >= this.minIntervalMs) {
        this.lastAccepted.delete(loginId);
      }
    }
    this.lastSweep = now;
  }
}
