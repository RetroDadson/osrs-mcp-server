import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  ClueTotalsArgsSchema,
  HistoryArgsSchema,
  ItemsArgsSchema,
  KillCountArgsSchema,
  SKILL_NAMES,
  type LoginSnapshot,
} from '@osrs-mcp/shared';
import { getClueCompletions, getHiscoreActivities, getSlayerTaskHistory } from '../db/events.js';
import type { ToolContext } from './context.js';
import { EQUIPMENT_SLOT_NAMES, fetchLoginSnapshot, resolveFlatItems } from './resolve.js';

const DEFAULT_HISTORY_LIMIT = 20;
const CLUE_ACTIVITY_PREFIX = 'Clue Scrolls';

function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

/**
 * Snapshot-backed tools wrap their data with `last_synced` - the plugin syncs hourly (or when the
 * player presses "Sync now"), so the caller needs to know how old the answer is.
 */
function snapshotResult(snapshot: LoginSnapshot, data: unknown): CallToolResult {
  return jsonResult({ last_synced: snapshot.last_synced ?? null, data });
}

const AS_OF_LAST_SYNC = 'As of the last plugin sync (see last_synced in the result).';

export function registerAllTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'get_status',
    {
      description:
        'Overview of this login as of the last plugin sync: account type, active Slayer task, and last_synced (when the plugin last sent data - it syncs hourly while the player is logged in, or on demand when they press "Sync now"). Real-time state (current hitpoints/prayer, what the player is fighting, location, world) is deliberately not tracked. account_type is one of regular, ironman, hardcore_ironman, ultimate, group_ironman, hardcore_group_ironman, or unranked_group_ironman - every non-regular mode is an ironman (no Grand Exchange or trading outside the group), and group modes share items with teammates via group storage (shared_bank).',
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      return jsonResult({
        name: snapshot.name,
        account_type: snapshot.account_type ?? null,
        slayer_task: snapshot.slayer_task ?? null,
        last_synced: snapshot.last_synced ?? null,
      });
    },
  );

  server.registerTool(
    'get_items',
    {
      description:
        "Resolves items in a given container (inventory, bank, equipment, seed_vault, shared_bank, or quiver) to item names, quantities, and alch values. Equipment entries are labeled with their slot name. quiver is the ammo stack held in Dizana's quiver (empty if none). " + AS_OF_LAST_SYNC,
      inputSchema: ItemsArgsSchema.shape,
    },
    async ({ container }) => {
      const snapshot = await fetchLoginSnapshot(ctx);
      const flat = snapshot[container];

      const slotNames = container === 'equipment' ? EQUIPMENT_SLOT_NAMES : undefined;
      return snapshotResult(snapshot, await resolveFlatItems(ctx, flat, slotNames));
    },
  );

  server.registerTool(
    'get_skills',
    {
      description: `Skill XP, keyed by skill name. ${AS_OF_LAST_SYNC}`,
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      const xp = snapshot.skills ?? [];
      const result: Record<string, number> = {};
      SKILL_NAMES.forEach((skillName, index) => {
        const value = xp[index];
        if (value !== undefined) result[skillName] = value;
      });
      return snapshotResult(snapshot, result);
    },
  );

  server.registerTool(
    'get_quests',
    {
      description: `Raw quest-state byte array. Not decoded into quest names/stages. ${AS_OF_LAST_SYNC}`,
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      return snapshotResult(snapshot, snapshot.quests ?? null);
    },
  );

  server.registerTool(
    'get_slayer_task',
    {
      description:
        'Slayer task (task name, master, progress, points, streaks), or null if none active. A new or finished task syncs immediately; kill progress is as of the last plugin sync (see last_synced in the result).',
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      return snapshotResult(snapshot, snapshot.slayer_task ?? null);
    },
  );

  server.registerTool(
    'get_slayer_history',
    {
      description:
        'Completed Slayer tasks, most recent first. Only covers tasks completed while the plugin was connected - a gap in coverage during downtime is possible.',
      inputSchema: HistoryArgsSchema.shape,
    },
    async ({ limit }) => {
      const history = await getSlayerTaskHistory(ctx.db, ctx.loginId, limit ?? DEFAULT_HISTORY_LIMIT);
      return jsonResult(history);
    },
  );

  server.registerTool(
    'get_kill_counts',
    {
      description:
        'Boss/activity kill counts from the OSRS Hiscores (authoritative, but bosses only rank after 5 kills - expect 0 until then). Excludes clue scroll counts; use get_clue_totals for those.',
      inputSchema: KillCountArgsSchema.shape,
    },
    async ({ boss }) => {
      const activities = await getHiscoreActivities(ctx.db, ctx.loginId);
      const result: Record<string, number> = {};
      for (const [name, score] of Object.entries(activities)) {
        if (name.startsWith(CLUE_ACTIVITY_PREFIX)) continue;
        if (boss && name.toLowerCase() !== boss.toLowerCase()) continue;
        result[name] = score;
      }
      return jsonResult(result);
    },
  );

  server.registerTool(
    'get_combat_achievements',
    {
      description: `Combat Achievement tier-completion counts: [easy, medium, hard, elite, master, grandmaster]. ${AS_OF_LAST_SYNC}`,
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      return snapshotResult(snapshot, snapshot.combat_achievements ?? null);
    },
  );

  server.registerTool(
    'get_clue_totals',
    {
      description:
        'Clue scroll completion totals per tier from the OSRS Hiscores (authoritative, gap-resilient - reconciled independently of plugin uptime).',
      inputSchema: ClueTotalsArgsSchema.shape,
    },
    async ({ tier }) => {
      const activities = await getHiscoreActivities(ctx.db, ctx.loginId);
      const result: Record<string, number> = {};
      for (const [name, score] of Object.entries(activities)) {
        if (!name.startsWith(CLUE_ACTIVITY_PREFIX)) continue;
        if (tier && !name.toLowerCase().includes(tier.toLowerCase())) continue;
        result[name] = score;
      }
      return jsonResult(result);
    },
  );

  server.registerTool(
    'get_clue_completion_history',
    {
      description:
        'Timestamped clue scroll completions, most recent first. Best-effort/plugin-uptime-gapped (unlike get_clue_totals) - use this for "when" questions, get_clue_totals for authoritative counts.',
      inputSchema: HistoryArgsSchema.shape,
    },
    async ({ limit }) => {
      const history = await getClueCompletions(ctx.db, ctx.loginId, undefined, limit ?? DEFAULT_HISTORY_LIMIT);
      return jsonResult(history);
    },
  );

  server.registerTool(
    'get_farming_patches',
    {
      description:
        `Tracked farming patch states. Only distinguishes empty vs. occupied (raw_value) - growth stage isn't decoded since it depends on crop type, which isn't tracked. ${AS_OF_LAST_SYNC}`,
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      return snapshotResult(snapshot, snapshot.farming_patches ?? null);
    },
  );

  server.registerTool(
    'get_collection_log',
    {
      description: `Collection log entries, resolved to item names. ${AS_OF_LAST_SYNC}`,
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      const itemIds = snapshot.collection_log_v2 ?? [];
      const asPairs = itemIds.flatMap((id) => [id, 1]);
      return snapshotResult(snapshot, await resolveFlatItems(ctx, asPairs));
    },
  );

  server.registerTool(
    'get_achievement_diary_progress',
    {
      description: `Raw achievement diary progress values. Not decoded into diary names/tiers. ${AS_OF_LAST_SYNC}`,
    },
    async () => {
      const snapshot = await fetchLoginSnapshot(ctx);
      return snapshotResult(snapshot, snapshot.diary_vars ?? null);
    },
  );
}
