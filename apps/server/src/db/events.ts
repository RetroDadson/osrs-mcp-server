import type { Kysely } from 'kysely';
import type { AccountType, SyncEvent } from '@osrs-mcp/shared';
import type { Database } from './types.js';

export interface SlayerTaskCompletionInput {
  task: string;
  master: string | null;
  amountCompleted: number;
  outcome: string;
  completedAt: Date;
}

export async function recordSlayerTaskCompletion(
  db: Kysely<Database>,
  loginId: string,
  input: SlayerTaskCompletionInput,
): Promise<void> {
  await db
    .insertInto('slayer_task_history')
    .values({
      login_id: loginId,
      task: input.task,
      master: input.master,
      amount_completed: input.amountCompleted,
      outcome: input.outcome,
      completed_at: input.completedAt,
    })
    .execute();
}

export async function recordClueCompletion(
  db: Kysely<Database>,
  loginId: string,
  tier: string,
  completedAt: Date,
): Promise<void> {
  await db.insertInto('clue_completions').values({ login_id: loginId, tier, completed_at: completedAt }).execute();
}

/** How far ahead of server time an event may claim to have happened (client clock drift). */
export const OCCURRED_AT_MAX_SKEW_MS = 5 * 60 * 1000;
/** Oldest an event may claim to be - a sync queue is drained hourly, so anything older is a bad clock. */
export const OCCURRED_AT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * When an event happened, as reported by the plugin, clamped to a sane window. Clamping (rather
 * than rejecting the whole update) means one bad client clock can't wedge a sync that the plugin
 * would otherwise keep retrying with the same events. Missing means "now" (receipt time).
 */
export function resolveOccurredAt(occurredAt: string | undefined, now: Date = new Date()): Date {
  if (occurredAt === undefined) return now;
  const millis = Date.parse(occurredAt);
  if (Number.isNaN(millis)) return now;
  if (millis > now.getTime() + OCCURRED_AT_MAX_SKEW_MS) return now;
  const oldest = now.getTime() - OCCURRED_AT_MAX_AGE_MS;
  return new Date(Math.max(millis, oldest));
}

/** Writes every event from one sync atomically, so a failed sync that the plugin retries doesn't half-duplicate. */
export async function recordSyncEvents(
  db: Kysely<Database>,
  loginId: string,
  events: readonly SyncEvent[],
  now: Date = new Date(),
): Promise<void> {
  const clues = events.filter((e) => e.type === 'clue_completed');
  const slayerTasks = events.filter((e) => e.type === 'slayer_task_completed');
  if (clues.length === 0 && slayerTasks.length === 0) return;

  await db.transaction().execute(async (trx) => {
    if (clues.length > 0) {
      await trx
        .insertInto('clue_completions')
        .values(
          clues.map((e) => ({ login_id: loginId, tier: e.tier, completed_at: resolveOccurredAt(e.occurred_at, now) })),
        )
        .execute();
    }
    if (slayerTasks.length > 0) {
      await trx
        .insertInto('slayer_task_history')
        .values(
          slayerTasks.map((e) => ({
            login_id: loginId,
            task: e.task,
            master: e.master ?? null,
            amount_completed: e.amount_completed,
            outcome: e.outcome,
            completed_at: resolveOccurredAt(e.occurred_at, now),
          })),
        )
        .execute();
    }
  });
}

export async function upsertHiscoreActivity(
  db: Kysely<Database>,
  loginId: string,
  activityName: string,
  score: number,
): Promise<void> {
  await db
    .insertInto('hiscore_activities')
    .values({ login_id: loginId, activity_name: activityName, score })
    .onConflict((oc) => oc.columns(['login_id', 'activity_name']).doUpdateSet({ score, last_updated: new Date() }))
    .execute();
}

/**
 * Hiscores-detected account type. Never overwrites a plugin-reported value: the hiscores can't
 * see Group Ironman (GIM players rank on the regular board), so it would clobber a correct GIM
 * type with 'regular'.
 */
export async function updateAccountType(db: Kysely<Database>, loginId: string, accountType: AccountType): Promise<void> {
  await db
    .updateTable('logins')
    .set({ account_type: accountType, account_type_last_checked: new Date(), account_type_source: 'hiscores' })
    .where('login_id', '=', loginId)
    .where((eb) => eb.or([eb('account_type_source', 'is', null), eb('account_type_source', '!=', 'plugin')]))
    .execute();
}

/** Plugin-reported account type, read from the game client - authoritative, always wins. */
export async function reportAccountType(db: Kysely<Database>, loginId: string, accountType: AccountType): Promise<void> {
  await db
    .updateTable('logins')
    .set({ account_type: accountType, account_type_last_checked: new Date(), account_type_source: 'plugin' })
    .where('login_id', '=', loginId)
    .execute();
}

export interface ItemMetadataInput {
  itemId: number;
  name: string;
  highAlch: number | null;
  lowAlch: number | null;
  tradeable: boolean;
  membersOnly: boolean | null;
}

export async function upsertItemMetadata(db: Kysely<Database>, input: ItemMetadataInput): Promise<void> {
  await db
    .insertInto('item_metadata')
    .values({
      item_id: input.itemId,
      name: input.name,
      high_alch: input.highAlch,
      low_alch: input.lowAlch,
      tradeable: input.tradeable,
      members_only: input.membersOnly,
    })
    .onConflict((oc) =>
      oc.column('item_id').doUpdateSet({
        name: input.name,
        high_alch: input.highAlch,
        low_alch: input.lowAlch,
        tradeable: input.tradeable,
        members_only: input.membersOnly,
        last_synced: new Date(),
      }),
    )
    .execute();
}

export interface SlayerTaskHistoryEntry {
  task: string;
  master: string | null;
  amountCompleted: number;
  outcome: string;
  completedAt: Date;
}

export async function getSlayerTaskHistory(
  db: Kysely<Database>,
  loginId: string,
  limit: number,
): Promise<SlayerTaskHistoryEntry[]> {
  const rows = await db
    .selectFrom('slayer_task_history')
    .select(['task', 'master', 'amount_completed', 'outcome', 'completed_at'])
    .where('login_id', '=', loginId)
    .orderBy('completed_at', 'desc')
    .limit(limit)
    .execute();

  return rows.map((r) => ({
    task: r.task,
    master: r.master,
    amountCompleted: r.amount_completed,
    outcome: r.outcome,
    completedAt: r.completed_at,
  }));
}

export interface ClueCompletionEntry {
  tier: string;
  completedAt: Date;
}

export async function getClueCompletions(
  db: Kysely<Database>,
  loginId: string,
  tier: string | undefined,
  limit: number,
): Promise<ClueCompletionEntry[]> {
  let query = db
    .selectFrom('clue_completions')
    .select(['tier', 'completed_at'])
    .where('login_id', '=', loginId)
    .orderBy('completed_at', 'desc')
    .limit(limit);

  if (tier !== undefined) {
    query = query.where('tier', '=', tier);
  }

  const rows = await query.execute();
  return rows.map((r) => ({ tier: r.tier, completedAt: r.completed_at }));
}

export async function getHiscoreActivities(db: Kysely<Database>, loginId: string): Promise<Record<string, number>> {
  const rows = await db
    .selectFrom('hiscore_activities')
    .select(['activity_name', 'score'])
    .where('login_id', '=', loginId)
    .execute();

  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.activity_name] = row.score;
  }
  return result;
}

export interface ItemMetadataEntry {
  name: string;
  highAlch: number | null;
  lowAlch: number | null;
  tradeable: boolean;
}

/** Missing ids are simply absent from the returned map, not an error. Empty input short-circuits. */
export async function getItemMetadataBatch(
  db: Kysely<Database>,
  itemIds: number[],
): Promise<Map<number, ItemMetadataEntry>> {
  const result = new Map<number, ItemMetadataEntry>();
  if (itemIds.length === 0) return result;

  const rows = await db
    .selectFrom('item_metadata')
    .select(['item_id', 'name', 'high_alch', 'low_alch', 'tradeable'])
    .where('item_id', 'in', itemIds)
    .execute();

  for (const row of rows) {
    result.set(row.item_id, { name: row.name, highAlch: row.high_alch, lowAlch: row.low_alch, tradeable: row.tradeable });
  }
  return result;
}
