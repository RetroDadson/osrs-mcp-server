import { type Kysely, sql } from 'kysely';

/**
 * The plugin now exports an hourly snapshot (plus on-demand syncs) instead of streaming every
 * second, so data that only means anything in real time is no longer collected:
 *
 * - `logins.stats` (current HP, prayer and run energy) - stale within seconds.
 * - `logins.interacting` (the NPC currently being fought) - stale within seconds.
 * - `deaths` - the plugin no longer reports deaths or what killed the player.
 *
 * Each dropped `logins` column had a per-column `*_last_update` trigger from the baseline, which
 * has to go before the column does.
 *
 * It also adds `logins.last_synced_at`, stamped on every accepted update. The per-column
 * `*_last_update` timestamps (and the `last_updated` derived from them) only move when a value
 * actually changes, so they can't say how fresh the snapshot is; this can.
 */
const DROPPED_LOGIN_COLUMNS = ['stats', 'interacting'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const column of DROPPED_LOGIN_COLUMNS) {
    await sql`DROP TRIGGER ${sql.raw(`set_${column}_timestamp`)} ON osrsmcp.logins`.execute(db);
    await sql`DROP FUNCTION ${sql.raw(`osrsmcp.update_${column}_timestamp`)}()`.execute(db);
  }
  await sql`
    ALTER TABLE osrsmcp.logins
      DROP COLUMN stats, DROP COLUMN stats_last_update,
      DROP COLUMN interacting, DROP COLUMN interacting_last_update
  `.execute(db);
  await sql`DROP TABLE osrsmcp.deaths`.execute(db);
  await sql`ALTER TABLE osrsmcp.logins ADD COLUMN last_synced_at TIMESTAMPTZ`.execute(db);
}

/** Restores the columns' and table's shape only. The dropped data is gone for good. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE osrsmcp.logins DROP COLUMN last_synced_at`.execute(db);
  await sql`
    CREATE TABLE osrsmcp.deaths (
      id BIGSERIAL PRIMARY KEY,
      login_id BIGINT NOT NULL REFERENCES osrsmcp.logins (login_id) ON DELETE CASCADE,
      died_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      killer TEXT
    )
  `.execute(db);
  await sql`CREATE INDEX deaths_login_idx ON osrsmcp.deaths (login_id, died_at DESC)`.execute(db);

  await sql`
    ALTER TABLE osrsmcp.logins
      ADD COLUMN stats_last_update TIMESTAMPTZ, ADD COLUMN stats INTEGER[],
      ADD COLUMN interacting_last_update TIMESTAMPTZ, ADD COLUMN interacting JSONB
  `.execute(db);
  for (const column of DROPPED_LOGIN_COLUMNS) {
    await sql`
      CREATE OR REPLACE FUNCTION ${sql.raw(`osrsmcp.update_${column}_timestamp`)}()
      RETURNS TRIGGER AS $$
      BEGIN
        NEW.${sql.raw(`${column}_last_update`)} = NOW();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `.execute(db);
    await sql`
      CREATE TRIGGER ${sql.raw(`set_${column}_timestamp`)}
      BEFORE UPDATE ON osrsmcp.logins
      FOR EACH ROW
      WHEN (OLD.${sql.raw(column)} IS DISTINCT FROM NEW.${sql.raw(column)})
      EXECUTE FUNCTION ${sql.raw(`osrsmcp.update_${column}_timestamp`)}()
    `.execute(db);
  }
}
