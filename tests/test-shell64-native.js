/*
 * test-shell64-native.js — Node assert tests for the connector +
 * shell64-native layer. Run: node tests/test-shell64-native.js
 * (from the deliverable root, or anywhere — paths are relative to this file)
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const Native = require(path.join(root, 'js', 'shell64-native.js'));
const Requests = require(path.join(root, 'js', 'autumn-requests.js'));
const Connectors = require(path.join(root, 'js', 'autumn-connectors.js'));

const seedDir = path.join(root, 'shell64-native', 'seed');
const manifest = JSON.parse(fs.readFileSync(path.join(seedDir, 'manifest.json'), 'utf8'));
const chunkFiles = [
  'chunk-0001-grammar.json',
  'chunk-0002-punctuation.json',
  'chunk-0003-sequence.json'
];
const chunks = chunkFiles.map((f) =>
  JSON.parse(fs.readFileSync(path.join(seedDir, f), 'utf8')));
const chunksById = {};
chunks.forEach((c) => { chunksById[c.id] = c; });

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log('ok - ' + name); });
}

async function main() {
  /* ---- seed chunks + manifest ---- */

  await test('seed chunks validate against the schema', () => {
    chunks.forEach((chunk) => {
      const r = Native.validateChunk(chunk);
      assert.deepStrictEqual(r.errors, [], chunk.id);
      assert.ok(chunk.entries.length > 0, chunk.id + ' has entries');
      chunk.entries.forEach((e) => {
        assert.ok(Native.TOOLS.includes(e.tool));
        assert.ok(Native.ENTRY_KINDS.includes(e.kind));
        assert.ok(e.angle >= -45 && e.angle <= 45, e.key + ' angle in degrees');
        assert.strictEqual(typeof e.field, 'boolean');
      });
    });
  });

  await test('manifest validates and lists seed chunks in order', () => {
    assert.deepStrictEqual(Native.validateManifest(manifest).errors, []);
    assert.strictEqual(manifest.format, 'shell64-native');
    assert.strictEqual(manifest.version, 1);
    assert.deepStrictEqual(manifest.assembly.order, chunks.map((c) => c.id));
    manifest.chunks.forEach((meta, i) => {
      assert.strictEqual(meta.order, i);
      assert.strictEqual(meta.kind, chunks[i].kind);
      assert.strictEqual(meta.states, chunks[i].entries.length);
      // Checksum/bytes recomputed with the assembler logic must match.
      assert.strictEqual(meta.checksum, Native.entriesChecksum(chunks[i].entries));
      assert.strictEqual(meta.bytes, Native.entriesBytes(chunks[i].entries));
      assert.match(meta.checksum, /^[0-9a-f]{8}$/);
    });
  });

  await test('canonical JSON is key-order independent; FNV-1a is stable', () => {
    assert.strictEqual(
      Native.canonicalJSON({ b: 1, a: [{ d: 2, c: 3 }] }),
      '{"a":[{"c":3,"d":2}],"b":1}');
    assert.strictEqual(Native.fnv1a(''), '811c9dc5'); // FNV offset basis
    assert.strictEqual(Native.fnv1a('shell64'), Native.fnv1a('shell64'));
    assert.notStrictEqual(Native.fnv1a('shell64'), Native.fnv1a('shell65'));
  });

  await test('validation rejects bad tool/kind/angle/field', () => {
    const bad = { id: 'x', kind: 'grammar', entries: [
      { key: 'k', tool: 'z', field: 'yes', kind: 'd?', angle: 90, value: null }
    ] };
    const r = Native.validateChunk(bad);
    assert.strictEqual(r.ok, false);
    assert.ok(r.errors.length >= 4, r.errors.join('; '));
    assert.strictEqual(Native.validateChunk(null).ok, false);
    assert.strictEqual(Native.validateManifest({}).ok, false);
  });

  /* ---- assemble / split round-trip ---- */

  let index;
  await test('assemble produces a single shell64 index', () => {
    index = Native.assemble(manifest, chunksById);
    assert.strictEqual(index.format, 'shell64-index');
    const total = chunks.reduce((n, c) => n + c.entries.length, 0);
    assert.strictEqual(index.states.length, total);
    assert.strictEqual(index.counts.states, total);
    assert.strictEqual(index.counts.chunks, 3);
    assert.deepStrictEqual(
      index.states.map((s) => s.key),
      chunks.flatMap((c) => c.entries.map((e) => e.key)));
    const byToolTotal = Object.values(index.counts.byTool)
      .reduce((a, b) => a + b, 0);
    assert.strictEqual(byToolTotal, total);
  });

  await test('assemble verifies checksums and order', () => {
    const tampered = JSON.parse(JSON.stringify(chunksById));
    tampered[chunks[0].id].entries[0].angle = 1;
    assert.throws(() => Native.assemble(manifest, tampered), /checksum mismatch/);

    const reordered = JSON.parse(JSON.stringify(manifest));
    reordered.assembly.order.reverse();
    assert.throws(() => Native.assemble(reordered, chunksById), /order/);

    assert.throws(() => Native.assemble(manifest, {}), /missing chunk/);
  });

  await test('split + reassemble round-trips the states', () => {
    const split = Native.splitIndex(index, 10);
    assert.ok(split.chunks.every((c) => c.entries.length <= 10));
    assert.deepStrictEqual(Native.validateManifest(split.manifest).errors, []);
    const byId = {};
    split.chunks.forEach((c) => { byId[c.id] = c; });
    const again = Native.assemble(split.manifest, byId);
    assert.deepStrictEqual(again.states, index.states);
    assert.strictEqual(again.counts.states, index.counts.states);
    assert.throws(() => Native.splitIndex(index, 0), /positive integer/);
  });

  await test('buildManifest reproduces the seed manifest checksums', () => {
    const built = Native.buildManifest(chunks, { created: manifest.created });
    assert.deepStrictEqual(built, manifest);
  });

  /* ---- Ergo / Transmute constants ---- */

  await test('Ergo URL constants', () => {
    const bucket =
      'https://huggingface.co/buckets/dartspacepunk/Shell-64-Ergo-Uncensored-bucket';
    assert.strictEqual(Connectors.ERGO_BUCKET_URL, bucket);
    assert.strictEqual(Connectors.ERGO_INDEX_URL,
      bucket + '/resolve/shell64/index.json');
    assert.strictEqual(Requests.ERGO_BUCKET_URL, bucket);
    assert.strictEqual(Requests.ERGO_INDEX_URL, Connectors.ERGO_INDEX_URL);
    assert.strictEqual(Connectors.TRANSMUTE_URL,
      'https://github.com/DART-Skyboard/shell64/tree/main/tools/transmute');
    assert.strictEqual(Requests.TRANSMUTE_URL, Connectors.TRANSMUTE_URL);
  });

  await test('manifest summary + first shard URL (pure logic)', () => {
    const fake = { complete: false, shards_done: 3, shards_total: 9,
                   shards: [{ path: 'shell64/shard-0000.s64c' }] };
    const s = Connectors.summarizeManifest(fake);
    assert.strictEqual(s.complete, false);
    assert.strictEqual(s.shards_done, 3);
    assert.strictEqual(s.shards_total, 9);
    assert.strictEqual(Connectors.firstShardUrl(fake),
      Connectors.ERGO_BUCKET_URL + '/resolve/shell64/shard-0000.s64c');
    assert.strictEqual(Connectors.firstShardUrl({}), null);
  });

  /* ---- request parser routing ---- */

  // Stubs on the shared global, as the browser page would provide them.
  globalThis.Shell64Native = Native;
  globalThis.Shell64NativeSeed = { manifest, chunks };
  globalThis.AutumnConnectors = Connectors;
  const allocated = [];
  globalThis.AutumnGrammarReference = {
    allocate(text) { allocated.push(text); return { text, states: ['ed-0.0'] }; }
  };

  await test('help / connectors list / transmute / unknown (guest)', () => {
    delete globalThis._ghAuth;
    const help = Requests.request('help');
    assert.strictEqual(help.ok, true);
    assert.ok(Array.isArray(help.result.requests));
    assert.ok(Requests.REQUESTS.some((r) => r.command === 'shell64 assemble' &&
      r.access === 'admin'));

    const list = Requests.request('Connectors List'); // case-insensitive
    assert.strictEqual(list.ok, true);
    assert.strictEqual(list.result.connectors.length, 3);

    const transmute = Requests.request('connector transmute');
    assert.strictEqual(transmute.ok, true);
    assert.strictEqual(transmute.result.url, Connectors.TRANSMUTE_URL);

    const unknown = Requests.request('frobnicate the shell');
    assert.strictEqual(unknown.ok, false);
    assert.strictEqual(unknown.error, 'unknown-request');
    assert.strictEqual(Requests.request('').ok, false);
    assert.strictEqual(Requests.request(null).ok, false); // never throws
    assert.strictEqual(Requests.request(42).ok, false);
  });

  await test('grammar allocate/check route to the stub reference (guest)', () => {
    delete globalThis._ghAuth;
    const r = Requests.request('grammar allocate Hello, Ash Tree');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.action, 'grammar.allocate');
    assert.strictEqual(r.result.text, 'Hello, Ash Tree'); // case preserved
    const check = Requests.request('GRAMMAR CHECK hello');
    assert.strictEqual(check.ok, true);
    assert.strictEqual(check.action, 'grammar.check');
    assert.deepStrictEqual(allocated, ['Hello, Ash Tree', 'hello']);
    assert.strictEqual(Requests.request('grammar allocate').ok, false);
  });

  await test('shell64 status is readable by guests; ergo status too', () => {
    delete globalThis._ghAuth;
    const status = Requests.request('shell64 status');
    assert.strictEqual(status.ok, true);
    assert.strictEqual(status.result.seeded, true);
    assert.strictEqual(status.result.chunks, 3);
    const ergo = Requests.request('connector ergo status');
    assert.strictEqual(ergo.ok, true);
    assert.strictEqual(ergo.result.indexUrl, Connectors.ERGO_INDEX_URL);
  });

  /* ---- admin gating ---- */

  await test('non-admins (guest + general user) cannot build/assemble', () => {
    for (const auth of [undefined,
                        { username: 'someone-else', loggedIn: true },
                        { username: 'dartsolarpunk', loggedIn: false }]) {
      if (auth) globalThis._ghAuth = auth; else delete globalThis._ghAuth;
      for (const cmd of ['shell64 build', 'shell64 assemble',
                         'connector ergo inspect', 'model inspect',
                         'model download']) {
        const r = Requests.request(cmd);
        assert.strictEqual(r.ok, false, cmd + ' as ' + JSON.stringify(auth));
        assert.strictEqual(r.error, 'admin-only', cmd);
      }
      assert.strictEqual(Connectors.buildNative().error, 'admin-only');
      assert.strictEqual(Connectors.assembleNative().error, 'admin-only');
    }
  });

  await test('guest cannot connect Ergo; signed-in user can reach connector', async () => {
    delete globalThis._ghAuth;
    const guest = Requests.request('connector ergo connect');
    assert.strictEqual(guest.ok, false);
    assert.strictEqual(guest.error, 'sign-in-required');
    const guestDirect = await Connectors.connectErgo();
    assert.strictEqual(guestDirect.error, 'sign-in-required');
    const guestInspect = await Connectors.inspectErgoHeader();
    assert.strictEqual(guestInspect.error, 'admin-only');

    // General signed-in user: connect is allowed (stub fetch, no network).
    globalThis._ghAuth = { username: 'someone-else', loggedIn: true };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      assert.strictEqual(url, Connectors.ERGO_INDEX_URL);
      return { ok: true, status: 200,
               json: async () => ({ complete: true, shards_done: 9, shards_total: 9 }) };
    };
    try {
      const r = await Requests.request('connector ergo connect');
      assert.strictEqual(r.ok, true);
      assert.strictEqual(r.result.complete, true);
      assert.strictEqual(r.result.shards_done, 9);
      assert.strictEqual(r.result.shards_total, 9);
      assert.strictEqual(Connectors.ergoStatus().connected, true);
    } finally {
      globalThis.fetch = realFetch;
    }
    // ...but model-file handling is still admin-only for them.
    assert.strictEqual(Requests.request('connector ergo inspect').error,
      'admin-only');
  });

  await test('admin (default username) can build and assemble', () => {
    globalThis._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
    assert.strictEqual(Requests.isAdmin(), true);
    assert.strictEqual(Connectors.isAdmin(), true);

    const built = Requests.request('shell64 build');
    assert.strictEqual(built.ok, true);
    assert.strictEqual(built.result.chunks, 3);
    assert.deepStrictEqual(
      built.result.manifest.chunks.map((c) => c.checksum),
      manifest.chunks.map((c) => c.checksum));

    const assembled = Requests.request('Shell64 Assemble');
    assert.strictEqual(assembled.ok, true);
    assert.strictEqual(assembled.result.counts.states, index.counts.states);
    assert.deepStrictEqual(assembled.result.index.states, index.states);
  });

  await test('admin via isAdmin flag, role, and configured username', () => {
    globalThis._ghAuth = { username: 'whoever', loggedIn: true, isAdmin: true };
    assert.strictEqual(Requests.request('shell64 build').ok, true);

    globalThis._ghAuth = { username: 'whoever', loggedIn: true, role: 'admin' };
    assert.strictEqual(Requests.isAdmin(), true);

    globalThis.AUTUMN_ADMIN_USERNAME = 'model-keeper';
    globalThis._ghAuth = { username: 'model-keeper', loggedIn: true };
    assert.strictEqual(Requests.isAdmin(), true);
    assert.strictEqual(Connectors.isAdmin(), true);
    globalThis._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
    assert.strictEqual(Requests.isAdmin(), false,
      'configured admin replaces the default');
    delete globalThis.AUTUMN_ADMIN_USERNAME;
  });

  await test('admin inspect range-fetches only the first shard bytes', async () => {
    globalThis._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
    const realFetch = globalThis.fetch;
    const seen = [];
    globalThis.fetch = async (url, opts) => {
      seen.push({ url, opts });
      if (url === Connectors.ERGO_INDEX_URL) {
        return { ok: true, status: 200, json: async () => ({
          complete: false, shards_done: 1, shards_total: 9,
          shards: ['shell64/shard-0000.s64c'] }) };
      }
      assert.strictEqual(opts.headers.Range, 'bytes=0-255');
      return { ok: false, status: 206,
               headers: { get: (h) => h === 'content-range'
                 ? 'bytes 0-255/500000000000' : null },
               arrayBuffer: async () => new Uint8Array([0x73, 0x36, 0x34]).buffer };
    };
    try {
      const connected = await Connectors.connectErgo(); // loads shard list
      assert.strictEqual(connected.ok, true);
      const r = await Requests.request('connector ergo inspect');
      assert.strictEqual(r.ok, true);
      assert.strictEqual(r.result.rangeHonored, true);
      assert.strictEqual(r.result.bytesReceived, 3);
      assert.strictEqual(r.result.headerHex, '73 36 34');
      assert.ok(seen.some((s) => s.url.endsWith('/resolve/shell64/shard-0000.s64c')));
    } finally {
      globalThis.fetch = realFetch;
      delete globalThis._ghAuth;
    }
  });

  console.log('\n' + passed + ' tests passed');
}

main().catch((err) => {
  console.error('FAIL:', err && err.stack || err);
  process.exit(1);
});
