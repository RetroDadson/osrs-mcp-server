import { describe, expect, it } from 'vitest';
import {
  CreateLoginRequestSchema,
  FarmingPatchSchema,
  LoginSnapshotSchema,
  LoginUpdateSchema,
  MAX_EVENTS_PER_SYNC,
  SlayerTaskSchema,
  SyncEventSchema,
} from './models.js';

describe('LoginUpdateSchema', () => {
  it('accepts a payload with only name set (partial update)', () => {
    const result = LoginUpdateSchema.safeParse({ name: 'Zezima' });
    expect(result.success).toBe(true);
  });

  it('accepts a full snapshot payload', () => {
    const result = LoginUpdateSchema.safeParse({
      name: 'Zezima',
      skills: new Array(24).fill(0),
      combat_achievements: [1, 2, 3, 4, 5, 6],
      slayer_task: {
        task: 'Gargoyles',
        amount_remaining: 5,
        initial_amount: 10,
        points: 2,
        task_streak: 1,
        wilderness_streak: 0,
      },
      farming_patches: [{ name: 'Herb patch (Falador)', raw_value: 0 }],
    });
    expect(result.success).toBe(true);
  });

  it('does NOT deny unknown fields (the plugin client may send extra fields to ignore)', () => {
    const result = LoginUpdateSchema.safeParse({ name: 'Zezima', some_future_field: 123 });
    expect(result.success).toBe(true);
  });

  it('requires name', () => {
    expect(LoginUpdateSchema.safeParse({ skills: [1] }).success).toBe(false);
  });

  it('strips real-time fields an older plugin build may still send, rather than rejecting', () => {
    const result = LoginUpdateSchema.safeParse({
      name: 'Zezima',
      stats: [1, 2, 3, 4, 5, 6],
      interacting: { name: 'Gargoyle', scale: 30, ratio: 15 },
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('stats');
    expect(result.data).not.toHaveProperty('interacting');
  });

  it('accepts a batch of events', () => {
    const result = LoginUpdateSchema.safeParse({
      name: 'Zezima',
      events: [
        { type: 'clue_completed', occurred_at: '2026-12-02T10:00:00.000Z', tier: 'hard' },
        { type: 'slayer_task_completed', task: 'Gargoyles', amount_completed: 10, outcome: 'completed' },
      ],
    });
    expect(result.success).toBe(true);
  });

  it(`rejects more than ${MAX_EVENTS_PER_SYNC} events`, () => {
    const events = new Array(MAX_EVENTS_PER_SYNC + 1).fill({ type: 'clue_completed', tier: 'easy' });
    expect(LoginUpdateSchema.safeParse({ name: 'Zezima', events }).success).toBe(false);
  });
});

describe('LoginSnapshotSchema', () => {
  it('carries last_synced but not the write-only events', () => {
    const result = LoginSnapshotSchema.parse({
      name: 'Zezima',
      last_synced: '2026-12-02T10:00:00.000Z',
      events: [{ type: 'clue_completed', tier: 'easy' }],
    });
    expect(result.last_synced).toBe('2026-12-02T10:00:00.000Z');
    expect(result).not.toHaveProperty('events');
  });
});

describe('FarmingPatchSchema', () => {
  it('defaults raw_value to 0 when absent', () => {
    const result = FarmingPatchSchema.parse({ name: 'Herb patch (Falador)' });
    expect(result.raw_value).toBe(0);
  });

  it('rejects unknown fields', () => {
    expect(FarmingPatchSchema.safeParse({ name: 'x', raw_value: 0, extra: true }).success).toBe(false);
  });
});

describe('SlayerTaskSchema', () => {
  it('accepts a task without master (best-effort/optional)', () => {
    const result = SlayerTaskSchema.safeParse({
      task: 'Gargoyles',
      amount_remaining: 5,
      initial_amount: 10,
      points: 2,
      task_streak: 1,
      wilderness_streak: 0,
    });
    expect(result.success).toBe(true);
  });
});

describe('SyncEventSchema', () => {
  it('accepts a slayer completion without master or occurred_at', () => {
    const result = SyncEventSchema.safeParse({
      type: 'slayer_task_completed',
      task: 'Gargoyles',
      amount_completed: 10,
      outcome: 'completed',
    });
    expect(result.success).toBe(true);
  });

  it('rejects unknown fields on an event (e.g. a death killer or location)', () => {
    const result = SyncEventSchema.safeParse({ type: 'clue_completed', tier: 'hard', world_x: 3200 });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown event type, including deaths', () => {
    expect(SyncEventSchema.safeParse({ type: 'death', killer: 'Gargoyle' }).success).toBe(false);
  });

  it('rejects an invalid clue tier', () => {
    expect(SyncEventSchema.safeParse({ type: 'clue_completed', tier: 'legendary' }).success).toBe(false);
  });

  it('rejects an occurred_at that is not an ISO datetime', () => {
    expect(SyncEventSchema.safeParse({ type: 'clue_completed', tier: 'easy', occurred_at: 'yesterday' }).success).toBe(
      false,
    );
  });
});

describe('CreateLoginRequestSchema', () => {
  it('defaults captcha_response to an empty string', () => {
    const result = CreateLoginRequestSchema.parse({ login_name: 'my-login' });
    expect(result.captcha_response).toBe('');
  });

  it('rejects unknown fields (e.g. a client-supplied token or a leftover member_names array)', () => {
    const withToken = CreateLoginRequestSchema.safeParse({ login_name: 'my-login', token: 'client-supplied' });
    expect(withToken.success).toBe(false);

    const withMemberNames = CreateLoginRequestSchema.safeParse({ login_name: 'my-login', member_names: ['a'] });
    expect(withMemberNames.success).toBe(false);
  });
});
