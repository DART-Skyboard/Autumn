/* shell64-learn tests: node tests/test-shell64-learn.js (no deps) */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

global.Shell64Native = require('../js/shell64-native.js');
global.AutumnGrammarReference = require('../js/autumn-grammar-reference.js');
const Learn = require('../js/shell64-learn.js');
const Nat = global.Shell64Native;

const seedDir = path.join(__dirname, '..', 'shell64-native', 'seed');
const seedChunks = ['chunk-0001-grammar.json', 'chunk-0002-punctuation.json',
  'chunk-0003-sequence.json'].map(f =>
  JSON.parse(fs.readFileSync(path.join(seedDir, f), 'utf8')));
const seedBefore = JSON.stringify(seedChunks);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok - ' + name);
}
function memStorage() {
  const m = {};
  return { getItem: k => (k in m ? m[k] : null),
           setItem: (k, v) => { m[k] = String(v); }, _m: m };
}

async function main() {
  await test('prompt interaction condenses into learned chunks', () => {
    const l = Learn.createLearner({ storage: null, seedChunks });
    const r = l.learnInteraction({ prompt: 'What is she building? 1+1=' });
    assert(r.added > 0);
    const st = l.status();
    assert(st.learnedStates > 0 && st.learnedChunks >= 3);
    assert.strictEqual(st.contentEnabled, false);
    // Structural only: no raw prompt text anywhere in learned chunks.
    assert(!JSON.stringify(l.chunks()).includes('building'));
    l.chunks().forEach(c => assert(Nat.validateChunk(c).ok,
      Nat.validateChunk(c).errors.join(';')));
    assert(Nat.validateManifest(l.manifest()).ok);
  });

  await test('dedupe + mean-angle update on repeat observations', () => {
    const l = Learn.createLearner({ storage: null, seedChunks });
    l.learnInteraction({ prompt: 'Hello there.' });
    const before = l.status().learnedStates;
    const r2 = l.learnInteraction({ prompt: 'Hello there.' });
    assert(r2.deduped > 0 || r2.updated > 0);
    assert.strictEqual(l.status().learnedStates, before);
    const toolEntry = l.chunks().flatMap(c => c.entries)
      .find(e => e.key.startsWith('socket:tool:'));
    assert(toolEntry && toolEntry.count >= 2);
    assert(toolEntry.value.learn.observations >= 2);
    assert(Math.abs(toolEntry.angle) <= 45);
  });

  await test('seed chunks never mutated; assemble seed+learned', () => {
    const l = Learn.createLearner({ storage: null, seedChunks });
    l.learnInteraction({ prompt: 'Assemble the index, please.' });
    const idx = l.assembleWithSeed(seedChunks);
    assert.strictEqual(idx.format, 'shell64-index');
    assert(idx.counts.states > 56);
    assert.strictEqual(JSON.stringify(seedChunks), seedBefore);
  });

  await test('Ergo interaction learns state entries', () => {
    const l = Learn.createLearner({ storage: null, seedChunks });
    const r = l.learnErgo({ ok: true, result: {
      shardPath: 'shell64/shard-00000.s64c',
      entries: [{ tensor: 't0', tool: 'm', shell: 'GEO',
        frp: 'Foundation', role: 'x', coding: 'ans', totalStates: 100,
        statesDecoded: 2, illegalCount: 0,
        sample: [{ text: 'mdb0.1' }, { text: 'md-0.1' }] }] } });
    assert.strictEqual(r.added, 1);
    const e = l.chunks().flatMap(c => c.entries)
      .find(x => x.key.startsWith('ergo:'));
    assert(e && e.field && e.members.length === 2);
    assert(Nat.validateChunk(l.chunks().find(c => c.kind === 'state')).ok);
  });

  await test('socket adapters: research, book, media, game, sensory', () => {
    const l = Learn.createLearner({ storage: null, seedChunks });
    l.learnSource({ type: 'research', payload: {
      title: 'Maze roots', text: 'The maze seeds context.' } });
    l.learnSource({ type: 'book', payload: { text: 'Chapter one. It begins.' } });
    l.learnSource({ type: 'video', payload: {
      transcript: 'A panther runs.', duration: 12 } });
    l.learnSource({ type: 'game', payload: { kind: 'level-complete', tool: 'h' } });
    l.learnSource({ type: 'sensory', payload: { kind: 'proximity', shell: 'MAR' } });
    const st = l.status();
    assert(st.learnedStates > 5);
    ['research', 'book', 'video', 'game', 'sensory'].forEach(t =>
      assert(st.adapters.includes(t), t));
  });

  await test('consent: disabled learning stores nothing', () => {
    const l = Learn.createLearner({ storage: null, enabled: false });
    l.learnInteraction({ prompt: 'Do not learn this.' });
    assert.strictEqual(l.status().learnedStates, 0);
  });

  await test('persistence round-trip via storage', () => {
    const storage = memStorage();
    const l1 = Learn.createLearner({ storage, seedChunks });
    l1.learnInteraction({ prompt: 'Persist me structurally.' });
    const n = l1.status().learnedStates;
    const l2 = Learn.createLearner({ storage, seedChunks });
    assert.strictEqual(l2.status().learnedStates, n);
  });

  await test('operate: allocate -> research -> respond -> learn', async () => {
    const l = Learn.createLearner({ storage: null, seedChunks });
    const env = await l.operate('What is 1+1?', {
      research: async () => [{ type: 'research',
        payload: { text: 'One plus one equals two.' } }],
      respond: ({ allocation }) =>
        'Intent ' + allocation.grammar.intent + ': two.'
    });
    assert(env.ok && env.result.response.includes('two'));
    assert(env.result.learned.added > 0);
    assert(env.result.status.learnedStates > 0);
  });

  await test('admin gating: sync + content learning', async () => {
    const l = Learn.createLearner({ storage: null, seedChunks });
    l.learnInteraction({ prompt: 'Gate check.' });
    const denied = await l.syncToGitHub({ auth: { username: 'someone' } });
    assert.strictEqual(denied.ok, false);
    assert.strictEqual(denied.error, 'admin-only');
    assert.strictEqual(l.setContentEnabled(true).ok, false);
    // Admin sync with stubbed fetch + token (header only).
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, method: (init && init.method) || 'GET',
                   auth: init && init.headers && init.headers.Authorization });
      if (!init || !init.method) return { ok: false, status: 404 };
      return { ok: true, json: async () => ({ commit: { sha: 'abc123' } }) };
    };
    const okSync = await l.syncToGitHub({
      auth: { username: 'dartsolarpunk', token: 'test-token' }, fetchImpl });
    assert(okSync.ok, JSON.stringify(okSync));
    assert(okSync.result.files.length >= 2);
    assert(okSync.result.files.every(f =>
      f.path.startsWith('ashtree/shell64-native/learned/')));
    assert(calls.every(c => c.auth === 'token test-token'));
  });

  await test('requests routes: learn status guest, sync/assemble admin', async () => {
    global.Shell64Learn = Learn.createLearner({ storage: null, seedChunks });
    global.Shell64NativeSeed = { chunks: seedChunks };
    global._ghAuth = null;
    delete require.cache[require.resolve('../js/autumn-requests.js')];
    const Requests = require('../js/autumn-requests.js');
    const st = Requests.request('shell64 learn status');
    assert(st.ok && typeof st.result.learnedStates === 'number');
    assert.strictEqual(Requests.request('shell64 learn sync').error,
      'admin-only');
    assert.strictEqual(Requests.request('shell64 learn assemble').error,
      'admin-only');
    global._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
    const asm = Requests.request('shell64 learn assemble');
    assert(asm.ok && asm.result.counts.states >= 56);
    global._ghAuth = null;
  });

  console.log('\n' + passed + ' tests passed');
}
main().catch(err => { console.error(err); process.exit(1); });
