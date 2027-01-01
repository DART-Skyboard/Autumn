'use strict';
/* CONNECTORS connected-state feedback: pill state machine, toast,
 * persisted meta across reload, error reason, disconnect reset.
 * Run: node tests/test-connect-state.js */
const assert = require('assert');
const path = require('path');
let passed = 0;
function ok(n) { passed++; console.log('ok - ' + n); }
function storageStub() {
  const m = new Map();
  return { getItem: k => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k), _map: m };
}
const MANIFEST = { complete: true, shards_done: 65, shards_total: 65,
  manifest: { a: { output: 'shell64/model-00001-of-00065.s64c' } } };
function fresh(fetchImpl) {
  global.localStorage = storageStub();
  global.sessionStorage = storageStub();
  global._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
  global.fetch = fetchImpl;
  const p = path.join(__dirname, '..', 'js', 'autumn-connectors.js');
  delete require.cache[require.resolve(p)];
  return require(p);
}
const okFetch = () => Promise.resolve({ ok: true, status: 200,
  json: () => Promise.resolve(MANIFEST), headers: { get: () => null } });

(async () => {
  // idle -> connecting -> connected, pill/toast/shards/timestamp
  let release;
  const gate = new Promise(r => { release = r; });
  let C = fresh(() => gate.then(okFetch));
  assert.strictEqual(C.connectionState().pill, '○ Not connected');
  const pending = C.connectErgo();
  assert.strictEqual(C.connectionState().state, 'connecting');
  assert.ok(C.connectionState().pill.includes('Connecting'));
  assert.ok(C.connectionState().toast.text.includes('Connecting'));
  release();
  const r = await pending;
  assert.strictEqual(r.ok, true);
  const cs = C.connectionState();
  assert.strictEqual(cs.state, 'connected');
  assert.strictEqual(cs.pill, '● Connected');
  assert.strictEqual(cs.shards_done, 65);
  assert.strictEqual(cs.shards_total, 65);
  assert.ok(cs.fetchedAt && cs.toast.text.includes('● Connected'));
  assert.ok(global.localStorage.getItem('autumn.ergo.connection.v1'));
  ok('idle/connecting/connected pill + toast + shards + timestamp');

  // persisted across reload (fresh module, same localStorage)
  const saved = global.localStorage;
  const p = path.join(__dirname, '..', 'js', 'autumn-connectors.js');
  delete require.cache[require.resolve(p)];
  global.localStorage = saved; global.fetch = okFetch;
  C = require(p);
  assert.strictEqual(C.connectionState().state, 'connected');
  assert.ok(C.connectionState().fetchedAt);
  ok('connected state persisted across reload/panel reopen');

  // disconnect resets
  C.disconnectHuggingFace();
  assert.strictEqual(C.connectionState().state, 'idle');
  assert.strictEqual(C.connectionState().pill, '○ Not connected');
  assert.ok(C.connectionState().toast.text.includes('Disconnected'));
  assert.strictEqual(global.localStorage.getItem('autumn.ergo.connection.v1'), null);
  ok('disconnect resets pill/meta with toast');

  // failure shows error pill + reason
  C = fresh(() => Promise.reject(new Error('Failed to fetch')));
  const fr = await C.connectErgo();
  assert.strictEqual(fr.ok, false);
  assert.strictEqual(C.connectionState().state, 'error');
  assert.ok(C.connectionState().pill.includes('Connection failed'));
  assert.ok(C.connectionState().error.includes('Failed to fetch'));
  assert.ok(C.connectionState().toast.text.includes('Failed to fetch'));
  ok('fetch failure = error pill with reason (CORS/network visible)');

  // HTTP error reason
  C = fresh(() => Promise.resolve({ ok: false, status: 503,
    json: () => Promise.resolve({}), headers: { get: () => null } }));
  await C.connectErgo();
  assert.ok(C.connectionState().error.includes('503'));
  ok('HTTP error reason surfaced');

  console.log(passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
