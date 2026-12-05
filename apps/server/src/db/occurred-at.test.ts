import { describe, expect, it } from 'vitest';
import { OCCURRED_AT_MAX_AGE_MS, OCCURRED_AT_MAX_SKEW_MS, resolveOccurredAt } from './events.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');

describe('resolveOccurredAt', () => {
  it('uses the reported time when it is inside the allowed window', () => {
    expect(resolveOccurredAt('2026-12-02T11:15:00.000Z', NOW)).toEqual(new Date('2026-12-02T11:15:00.000Z'));
  });

  it('falls back to now when the time is missing', () => {
    expect(resolveOccurredAt(undefined, NOW)).toBe(NOW);
  });

  it('falls back to now when the time is unparseable', () => {
    expect(resolveOccurredAt('not a date', NOW)).toBe(NOW);
  });

  it('tolerates small forward clock skew', () => {
    const slightlyAhead = new Date(NOW.getTime() + OCCURRED_AT_MAX_SKEW_MS - 1000);
    expect(resolveOccurredAt(slightlyAhead.toISOString(), NOW)).toEqual(slightlyAhead);
  });

  it('clamps a time too far in the future to now', () => {
    const farAhead = new Date(NOW.getTime() + OCCURRED_AT_MAX_SKEW_MS + 1000);
    expect(resolveOccurredAt(farAhead.toISOString(), NOW)).toBe(NOW);
  });

  it('clamps a time older than the max age to the oldest allowed time', () => {
    const ancient = new Date(NOW.getTime() - OCCURRED_AT_MAX_AGE_MS - 60_000);
    expect(resolveOccurredAt(ancient.toISOString(), NOW)).toEqual(new Date(NOW.getTime() - OCCURRED_AT_MAX_AGE_MS));
  });
});
