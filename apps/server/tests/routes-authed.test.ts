import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tokenHash } from '../src/auth/index.js';
import { createLogin } from '../src/db/logins.js';
import { getClueCompletions, getSlayerTaskHistory } from '../src/db/events.js';
import { buildTestApp, closeTestApp, TEST_SECRET, type TestApp } from './helpers/test-app.js';
import { startTestDb, stopTestDb, type TestDb } from './helpers/test-db.js';

describe('authed routes', () => {
  let testDb: TestDb;
  let testApp: TestApp;
  const loginName = 'authedroutes';
  const token = 'the-token';

  beforeAll(async () => {
    testDb = await startTestDb();
    await createLogin(testDb.db, {
      name: loginName,
      tokenHash: tokenHash(token, TEST_SECRET),
    });
    testApp = await buildTestApp(testDb);
  }, 60_000);

  afterAll(async () => {
    await closeTestApp(testApp);
    await stopTestDb(testDb);
  });

  function authed(overrides: Record<string, unknown> = {}) {
    return { headers: { authorization: token }, ...overrides };
  }

  it('rejects requests without an Authorization header with 400', async () => {
    const res = await testApp.app.inject({ method: 'GET', url: '/api/am-i-logged-in' });
    expect(res.statusCode).toBe(400);
  });

  it('am-i-logged-in returns 200 with the resolved login_name', async () => {
    const res = await testApp.app.inject({ method: 'GET', url: '/api/am-i-logged-in', ...authed() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ login_name: loginName });
  });

  it('rename updates the login name and rejects an invalid new name', async () => {
    await createLogin(testDb.db, { name: 'renametest', tokenHash: tokenHash('t', TEST_SECRET) });
    const ok = await testApp.app.inject({
      method: 'PUT',
      url: '/api/rename',
      headers: { authorization: 't' },
      payload: { new_name: 'renamed' },
    });
    expect(ok.statusCode).toBe(200);

    const check = await testApp.app.inject({ method: 'GET', url: '/api/am-i-logged-in', headers: { authorization: 't' } });
    expect(check.json()).toEqual({ login_name: 'renamed' });

    const bad = await testApp.app.inject({
      method: 'PUT',
      url: '/api/rename',
      headers: { authorization: 't' },
      payload: { new_name: 'not valid!!' },
    });
    expect(bad.statusCode).toBe(400);
  });

  describe('update', () => {
    it('accepts a partial update, eventually persists it via the batcher, and stamps last_synced_at', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({ payload: { name: loginName, combat_achievements: [1, 2, 3, 4, 5, 6] } }),
      });
      expect(res.statusCode).toBe(200);

      await testApp.batcher.flush();
      const login = await testDb.db
        .selectFrom('logins')
        .select(['combat_achievements', 'last_synced_at'])
        .where('login_name', '=', loginName)
        .executeTakeFirstOrThrow();
      expect(login.combat_achievements).toEqual([1, 2, 3, 4, 5, 6]);
      expect(login.last_synced_at).not.toBeNull();
    });

    it('stamps last_synced_at even when nothing in the snapshot changed', async () => {
      await testDb.db
        .updateTable('logins')
        .set({ last_synced_at: new Date(0) })
        .where('login_name', '=', loginName)
        .execute();

      const res = await testApp.app.inject({ method: 'POST', url: '/api/update', ...authed({ payload: { name: loginName } }) });
      expect(res.statusCode).toBe(200);

      const login = await testDb.db
        .selectFrom('logins')
        .select('last_synced_at')
        .where('login_name', '=', loginName)
        .executeTakeFirstOrThrow();
      expect(login.last_synced_at!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    });

    it('ignores the real-time stats and interacting fields an older plugin build may still send', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({
          payload: { name: loginName, stats: [1, 2, 3, 4, 5, 6], interacting: { name: 'Gargoyle', scale: 30, ratio: 15 } },
        }),
      });
      expect(res.statusCode).toBe(200);
    });

    it('stores the quiver ammo stack', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({ payload: { name: loginName, quiver: [892, 250] } }),
      });
      expect(res.statusCode).toBe(200);

      await testApp.batcher.flush();
      const login = await testDb.db
        .selectFrom('logins')
        .select('quiver')
        .where('login_name', '=', loginName)
        .executeTakeFirstOrThrow();
      expect(login.quiver).toEqual([892, 250]);
    });

    it('rejects a quiver that is not exactly one item pair', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({ payload: { name: loginName, quiver: [892, 250, 893, 10] } }),
      });
      expect(res.statusCode).toBe(400);
    });

    it('stores a plugin-reported account type immediately', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({ payload: { name: loginName, account_type: 'group_ironman' } }),
      });
      expect(res.statusCode).toBe(200);

      const login = await testDb.db
        .selectFrom('logins')
        .select(['account_type', 'account_type_source'])
        .where('login_name', '=', loginName)
        .executeTakeFirstOrThrow();
      expect(login).toEqual({ account_type: 'group_ironman', account_type_source: 'plugin' });
    });

    it('rejects an unknown account type', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({ payload: { name: loginName, account_type: 'gim' } }),
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('update events', () => {
    it('records clue and slayer completions at the time they happened in-game', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({
          payload: {
            name: loginName,
            events: [
              { type: 'clue_completed', tier: 'elite', occurred_at: new Date(Date.now() - 30 * 60_000).toISOString() },
              {
                type: 'slayer_task_completed',
                task: 'Abyssal demons',
                master: 'Duradel',
                amount_completed: 150,
                outcome: 'completed',
                occurred_at: new Date(Date.now() - 10 * 60_000).toISOString(),
              },
            ],
          },
        }),
      });
      expect(res.statusCode).toBe(200);

      const login = await testDb.db
        .selectFrom('logins')
        .select('login_id')
        .where('login_name', '=', loginName)
        .executeTakeFirstOrThrow();
      const clues = await getClueCompletions(testDb.db, login.login_id, 'elite', 5);
      expect(clues).toHaveLength(1);
      expect(clues[0]!.completedAt.getTime()).toBeLessThan(Date.now() - 25 * 60_000);
      const slayer = await getSlayerTaskHistory(testDb.db, login.login_id, 5);
      expect(slayer[0]).toMatchObject({ task: 'Abyssal demons', master: 'Duradel', amountCompleted: 150 });
    });

    it('rejects an event with an over-long slayer task name', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({
          payload: {
            name: loginName,
            events: [{ type: 'slayer_task_completed', task: 'x'.repeat(101), amount_completed: 1, outcome: 'completed' }],
          },
        }),
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects a death event', async () => {
      const res = await testApp.app.inject({
        method: 'POST',
        url: '/api/update',
        ...authed({ payload: { name: loginName, events: [{ type: 'death', killer: 'Gargoyle' }] } }),
      });
      expect(res.statusCode).toBe(400);
    });

    it.each(['/api/slayer-task-completed', '/api/clue-completed', '/api/death'])('no longer serves %s', async (url) => {
      const res = await testApp.app.inject({ method: 'POST', url, ...authed({ payload: { name: loginName } }) });
      expect(res.statusCode).toBe(404);
    });
  });

  it("get-data returns the login's own snapshot", async () => {
    const res = await testApp.app.inject({
      method: 'GET',
      url: '/api/get-data?from_time=1970-01-01T00:00:00.000Z',
      ...authed(),
    });
    expect(res.statusCode).toBe(200);
    const snapshot = res.json();
    expect(snapshot.name).toBe(loginName);
  });

  it.each(['Day', 'Week', 'Month', 'Year'])('get-skill-data accepts period=%s', async (period) => {
    const res = await testApp.app.inject({
      method: 'GET',
      url: `/api/get-skill-data?period=${period}`,
      ...authed(),
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
  });

  it('get-skill-data rejects an invalid period', async () => {
    const res = await testApp.app.inject({
      method: 'GET',
      url: '/api/get-skill-data?period=Century',
      ...authed(),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('update abuse guard', () => {
  let testDb: TestDb;
  let testApp: TestApp;
  const token = 'rate-limited-token';
  const otherToken = 'other-rate-limited-token';

  beforeAll(async () => {
    testDb = await startTestDb();
    await createLogin(testDb.db, { name: 'ratelimited', tokenHash: tokenHash(token, TEST_SECRET) });
    await createLogin(testDb.db, { name: 'ratelimitedother', tokenHash: tokenHash(otherToken, TEST_SECRET) });
    testApp = await buildTestApp(testDb, { updateMinIntervalMs: 60_000 });
  }, 60_000);

  afterAll(async () => {
    await closeTestApp(testApp);
    await stopTestDb(testDb);
  });

  function update(authToken: string) {
    return testApp.app.inject({
      method: 'POST',
      url: '/api/update',
      headers: { authorization: authToken },
      payload: { name: 'x' },
    });
  }

  it('rejects a second update for the same login inside the interval with 429 and Retry-After', async () => {
    expect((await update(token)).statusCode).toBe(200);
    const second = await update(token);
    expect(second.statusCode).toBe(429);
    expect(Number(second.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('does not limit other logins', async () => {
    expect((await update(otherToken)).statusCode).toBe(200);
  });
});
