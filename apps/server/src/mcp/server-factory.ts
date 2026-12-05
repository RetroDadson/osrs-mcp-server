import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Kysely } from 'kysely';
import type { Database } from '../db/types.js';
import { registerAllTools } from './tools.js';

const SERVER_NAME = 'osrs-mcp';
const SERVER_VERSION = '0.1.0';

const INSTRUCTIONS = `This server exposes OSRS player data tracked by the OSRS MCP RuneLite plugin for one login.
Every tool is scoped to whichever login authenticated this connection, and always describes exactly the
one character that login tracks - there is no cross-login access and no player selection needed.
This server does not do gear recommendations, DPS calculations, or task-efficiency ranking - it only
exposes accurate, well-labeled current state (items by name and slot, Slayer task, kill counts, Combat
Achievement tiers, etc). Combining that with a goal (e.g. "best gear for X given items I own") is left to
your own OSRS domain knowledge.
The plugin sends a snapshot hourly while the player is logged in (plus on login, on logout, when a Slayer
task changes, when a quest or achievement diary task is completed, on a level-up, and whenever the player
presses "Sync now" in the RuneLite panel), so snapshot data can be up to an hour old. Results carry
last_synced - mention how old the data is when it matters, and suggest pressing "Sync now" if the player
needs it fresher.`;

/** One fresh McpServer per session, with `loginId` bound into every tool's closure at creation time. */
export function createMcpServerForLogin(db: Kysely<Database>, loginId: string): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerAllTools(server, { db, loginId });
  return server;
}
