// Unit tests for ShipCheck storage + seeder + trigger behaviour
// (src/storage.js, src/seeder.js, src/index.js) with the Forge runtime
// mocked: '@forge/kvs' is an in-memory Map, '@forge/api' answers from a
// test-controlled request handler, '@forge/resolver' is the identity.
//   npm test   (== node --test test/scoring.test.js test/storage-seeder.test.js)
// Mocking must happen BEFORE the modules under test are imported, so all
// imports below are dynamic (top-level await).
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The generated src/appInfo.js is written from package.json by
// scripts/write-app-info.mjs, so the test must read the same source — a
// hardcoded literal here broke after the 4.1.0 → 4.2.0 bump (round-4 I-D).
const packageVersion = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

// --- Forge mocks -----------------------------------------------------------
const store = new Map();
const kvsMock = {
  async get(key) { return store.has(key) ? store.get(key) : undefined; },
  async set(key, value) { store.set(key, value); },
  async delete(key) { store.delete(key); },
};
mock.module('@forge/kvs', { exports: { kvs: kvsMock, __store: store } });

const requestHandler = { fn: null };
const okEmpty = async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) });
mock.module('@forge/api', {
  exports: {
    route: (strings, ...values) => {
      let out = strings[0];
      values.forEach((v, i) => { out += String(v) + strings[i + 1]; });
      return out;
    },
    asUser: () => { throw new Error('asUser is not used on this path'); },
    asApp: () => ({ requestJira: async (url, options) => requestHandler.fn(url, options) }),
    __requestHandler: requestHandler,
  },
});
mock.module('@forge/resolver', { exports: { makeResolver: (def) => def } });

const storage = await import('../src/storage.js');
const seeder = await import('../src/seeder.js');
const indexMod = await import('../src/index.js');

beforeEach(() => {
  store.clear();
  requestHandler.fn = okEmpty;
});

const SEED_RECORD = {
  versionId: '10001', versionName: '2.4',
  issueKeys: ['DEMO-30', 'DEMO-31'], seededBy: 'user-1',
  createdAt: '2026-11-30T00:00:00.000Z',
};

async function seedStore() {
  await storage.setSeedRecord('DEMO', { ...SEED_RECORD });
  await storage.setChecklist('DEMO', '10001', [
    { id: 'item-1', label: 'Step 1', done: true, doneBy: 'user-1', doneAt: '2026-11-30T00:00:00.000Z' },
    { id: 'item-2', label: 'Step 2', done: false, doneBy: null, doneAt: null },
  ]);
  await storage.registerSnapshotTarget('DEMO', '10001');
}

test('getChecklist returns the default without storing it (read-only read)', async () => {
  const items = await storage.getChecklist('DEMO', '10001');
  assert.equal(items.length, 4);
  assert.ok(items.every((i) => i.done === false));
  assert.equal(store.has('checklist:DEMO:10001'), false);
  // ...but an explicitly stored checklist is returned as stored.
  await storage.setChecklist('DEMO', '10001', [{ id: 'item-1', label: 'Step 1', done: true, doneBy: 'u', doneAt: 'x' }]);
  const saved = await storage.getChecklist('DEMO', '10001');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].done, true);
});

test('getConfig returns defaults without storing them', async () => {
  const cfg = await storage.getConfig('DEMO');
  assert.equal(cfg.staleDays, 14);
  assert.equal(store.has('config:DEMO'), false);
});

test('removeDemoRelease: 404 deletes are "already gone", record is cleared', async () => {
  await seedStore();
  requestHandler.fn = async (url, options = {}) => {
    if ((options.method || 'GET') === 'DELETE') {
      return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    }
    return okEmpty();
  };
  const res = await seeder.removeDemoRelease('DEMO', 'user-1');
  assert.equal(res.ok, true);
  assert.match(res.note, /already gone/);
  assert.equal(await storage.getSeedRecord('DEMO'), undefined);
  assert.equal(store.has('checklist:DEMO:10001'), false);
  assert.deepEqual(await storage.listSnapshotTargets(), []);
});

test('removeDemoRelease: a real (non-404) failure keeps the record for retry', async () => {
  await seedStore();
  requestHandler.fn = async (url, options = {}) => {
    const method = options.method || 'GET';
    if (method === 'DELETE' && url.includes('/issue/DEMO-31')) {
      return { ok: false, status: 500, text: async () => 'Internal error', json: async () => ({}) };
    }
    if (method === 'DELETE') {
      return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    }
    return okEmpty();
  };
  const res = await seeder.removeDemoRelease('DEMO', 'user-1');
  assert.equal(res.ok, false);
  assert.match(res.error, /DEMO-31/);
  assert.match(res.error, /already gone/); // the 404'd item is reported, not hidden
  assert.match(res.error, /retried/);
  const record = await storage.getSeedRecord('DEMO');
  assert.equal(record.versionId, '10001');
});

test('removeDemoRelease: only the seeder may remove the demo', async () => {
  await seedStore();
  const res = await seeder.removeDemoRelease('DEMO', 'user-2');
  assert.equal(res.ok, false);
  assert.match(res.error, /Only the user who loaded/);
  assert.equal((await storage.getSeedRecord('DEMO')).versionId, '10001');
});

test('dailySnapshot unregisters a target whose version no longer exists', async () => {
  await storage.registerSnapshotTarget('DEMO', '10001');
  requestHandler.fn = async (url) => {
    if (url.includes('/project/DEMO/version')) {
      return { ok: true, status: 200, text: async () => '[]', json: async () => [] };
    }
    return okEmpty();
  };
  const results = await indexMod.dailySnapshot();
  assert.equal(results.length, 1);
  assert.equal(results[0].unregistered, true);
  assert.deepEqual(await storage.listSnapshotTargets(), []);
});

test('withTimeout resolves fast promises and rejects on timeout', async () => {
  assert.equal(await indexMod.withTimeout(Promise.resolve(42), 1000, 'boom'), 42);
  await assert.rejects(
    indexMod.withTimeout(new Promise(() => {}), 10, 'timed out'),
    /timed out/,
  );
});

test('getAppInfo reports the generated version and environment', async () => {
  const info = await indexMod.handler.getAppInfo();
  assert.equal(info.version, packageVersion);
  assert.equal(info.environment, 'development');
});
