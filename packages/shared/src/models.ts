import { z } from 'zod';
import { AccountTypeSchema, CropStateSchema, SlayerTaskOutcomeSchema, ClueTierSchema } from './enums.js';

export const FarmingPatchSchema = z
  .object({
    name: z.string(),
    state: CropStateSchema.optional(),
    raw_value: z.number().int().default(0),
    produce: z.string().optional(),
  })
  .strict();
export type FarmingPatch = z.infer<typeof FarmingPatchSchema>;

export const SlayerTaskSchema = z
  .object({
    task: z.string(),
    master: z.string().optional(),
    amount_remaining: z.number().int(),
    initial_amount: z.number().int(),
    points: z.number().int(),
    task_streak: z.number().int(),
    wilderness_streak: z.number().int(),
  })
  .strict();
export type SlayerTask = z.infer<typeof SlayerTaskSchema>;

export const RenameLoginSchema = z
  .object({
    new_name: z.string(),
  })
  .strict();
export type RenameLogin = z.infer<typeof RenameLoginSchema>;

const OccurredAtSchema = z.iso.datetime({ offset: true }).optional();

export const SlayerTaskCompletedEventSchema = z
  .object({
    type: z.literal('slayer_task_completed'),
    occurred_at: OccurredAtSchema,
    task: z.string(),
    master: z.string().optional(),
    amount_completed: z.number().int(),
    outcome: SlayerTaskOutcomeSchema,
  })
  .strict();
export type SlayerTaskCompletedEvent = z.infer<typeof SlayerTaskCompletedEventSchema>;

export const ClueCompletedEventSchema = z
  .object({
    type: z.literal('clue_completed'),
    occurred_at: OccurredAtSchema,
    tier: ClueTierSchema,
  })
  .strict();
export type ClueCompletedEvent = z.infer<typeof ClueCompletedEventSchema>;

export const SyncEventSchema = z.discriminatedUnion('type', [SlayerTaskCompletedEventSchema, ClueCompletedEventSchema]);
export type SyncEvent = z.infer<typeof SyncEventSchema>;

/** Generous cap on events per sync - an hour of play produces a handful, not hundreds. */
export const MAX_EVENTS_PER_SYNC = 200;

/**
 * Partial update payload for `POST /api/update`. Every field except `name` is optional (a
 * `null`/absent field means "unchanged", not "clear the value"). `name` is no longer used to
 * route the request (auth resolves the login from the token alone) but the plugin still sends it
 * for its own internal stale-state gating, so it stays required on the wire.
 *
 * The player's position and world number are deliberately not part of this payload: together they
 * are enough to find a player in-game, and they add nothing for an AI assistant. Nor is anything that
 * only means something in real time (current HP/prayer/run energy, the NPC being fought): the plugin
 * sends an hourly snapshot (plus on-demand syncs), so those would always be stale. Unknown keys from
 * older plugin builds are stripped, not rejected.
 *
 * `events` carries discrete things that happened since the last sync, each stamped with when it
 * happened in-game, so they keep their real time even though they arrive in a later batch.
 */
export const LoginUpdateSchema = z.object({
  name: z.string(),
  skills: z.array(z.number().int()).optional(),
  quests: z.array(z.number().int().min(0).max(255)).optional(),
  inventory: z.array(z.number().int()).optional(),
  equipment: z.array(z.number().int()).optional(),
  bank: z.array(z.number().int()).optional(),
  shared_bank: z.array(z.number().int()).optional(),
  rune_pouch: z.array(z.number().int()).optional(),
  quiver: z.array(z.number().int()).optional(),
  seed_vault: z.array(z.number().int()).optional(),
  deposited: z.array(z.number().int()).optional(),
  diary_vars: z.array(z.number().int()).optional(),
  collection_log_v2: z.array(z.number().int()).optional(),
  potion_storage: z.array(z.number().int()).optional(),
  slayer_task: SlayerTaskSchema.optional(),
  combat_achievements: z.array(z.number().int()).optional(),
  farming_patches: z.array(FarmingPatchSchema).optional(),
  account_type: AccountTypeSchema.optional(),
  events: z.array(SyncEventSchema).max(MAX_EVENTS_PER_SYNC).optional(),
  last_updated: z.iso.datetime({ offset: true }).optional(),
});
export type LoginUpdate = z.infer<typeof LoginUpdateSchema>;

/**
 * Full login snapshot as returned by `get-data` / the MCP tools - `LoginUpdateSchema` minus the
 * write-only `events`, plus `last_synced`: when the plugin last synced, which (unlike
 * `last_updated`, the newest per-field change) is how fresh the snapshot actually is.
 */
export const LoginSnapshotSchema = LoginUpdateSchema.omit({ events: true }).extend({
  last_synced: z.iso.datetime({ offset: true }).optional(),
});
export type LoginSnapshot = z.infer<typeof LoginSnapshotSchema>;

export const CreateLoginRequestSchema = z
  .object({
    login_name: z.string(),
    captcha_response: z.string().optional().default(''),
  })
  .strict();
export type CreateLoginRequest = z.infer<typeof CreateLoginRequestSchema>;

export const CreateLoginResponseSchema = z.object({
  login_name: z.string(),
  token: z.string(),
});
export type CreateLoginResponse = z.infer<typeof CreateLoginResponseSchema>;

export const AmILoggedInResponseSchema = z.object({
  login_name: z.string(),
});
export type AmILoggedInResponse = z.infer<typeof AmILoggedInResponseSchema>;

export const CaptchaConfigSchema = z.object({
  enabled: z.boolean(),
  sitekey: z.string(),
});
export type CaptchaConfig = z.infer<typeof CaptchaConfigSchema>;

export const AggregateSkillDataSchema = z.object({
  time: z.iso.datetime({ offset: true }),
  data: z.array(z.number().int()),
});
export type AggregateSkillData = z.infer<typeof AggregateSkillDataSchema>;

export type LoginSkillData = AggregateSkillData[];

export const SkillDataPeriodSchema = z.enum(['Day', 'Week', 'Month', 'Year']);
export type SkillDataPeriod = z.infer<typeof SkillDataPeriodSchema>;
