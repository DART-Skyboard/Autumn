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
        assert.ok(e.angle >= 0 && e.angle <= 45, e.key + ' angle is a magnitude');
        assert.ok(Number.isInteger(e.mag) && e.prec >= 1 && e.prec <= 6, e.key);
        assert.strictEqual(Native.formatState(e), e.state, e.key);
        assert.deepStrictEqual(Native.parseState(e.state).state, e.state);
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
    tampered[chunks[0].id].entries[0].value = { tampered: true };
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

  /* ---- Tool Radian state grammar (SPEC §3 / ash-radian) ---- */

  await test('parse/format round-trip incl. db- and precision 1..6', () => {
    for (const state of ['md-0.1', 'mdb0.1', 'md0.0', 'mfdb0.0',
        'mfdb-0.02', 'rd+45.0', 'hd-45.000000', 'edb9.4', 'pfd+0.000001',
        'sdb-12.5', 'kdb0.0']) {
      const parsed = Native.parseState(state);
      assert.ok(parsed, state);
      assert.strictEqual(Native.formatState(parsed), state);
      assert.strictEqual(parsed.state, state);
      assert.ok(Number.isInteger(parsed.mag));
    }
    const neg = Native.parseState('mfdb-0.02');
    assert.strictEqual(neg.tool, 'm');
    assert.strictEqual(neg.field, true);
    assert.strictEqual(neg.kind, 'db-');
    assert.strictEqual(neg.mag, 2);
    assert.strictEqual(neg.prec, 2);
    assert.strictEqual(neg.signedAngle, -0.02);
    assert.strictEqual(Native.TOOL_NAMES.h, 'Hammer/Rock');
    assert.deepStrictEqual(Native.ENTRY_KINDS, ['d-', 'd+', 'db', 'db-', 'd']);
  });

  await test('sign lives in kind; >45 and illegal states rejected', () => {
    for (const bad of ['md-45.1', 'mdb45.1', 'md-45.000001', 'md0.1',
        'md-0.0', 'md+0.0', 'mdb-0.0', 'md0', 'md-0', 'xd-0.1',
        'md-0.1234567', 'mfd-0.1x', 'md--0.1', '', null, 42]) {
      assert.strictEqual(Native.parseState(bad), null, JSON.stringify(bad));
    }
    assert.ok(Native.parseState('md-45.0'));
    assert.ok(Native.parseState('md-44.999999'));
    // Entry validation: neutral d only at 0.0, d-/d+ non-zero,
    // signed angle numeral and float-drift angles rejected.
    const base = { key: 'x', tool: 'm', field: false, value: null };
    const badEntries = [
      { ...base, kind: 'd', mag: 300, prec: 1, angle: 30, state: 'md30.0' },
      { ...base, kind: 'd-', mag: 0, prec: 1, angle: 0, state: 'md-0.0' },
      { ...base, kind: 'd+', mag: 0, prec: 1, angle: 0, state: 'md+0.0' },
      { ...base, kind: 'db-', mag: 0, prec: 1, angle: 0, state: 'mdb-0.0' },
      { ...base, kind: 'd-', mag: 451, prec: 1, angle: 45.1, state: 'md-45.1' },
      { ...base, kind: 'd-', mag: 1, prec: 1, angle: -0.1, state: 'md-0.1' },
      { ...base, kind: 'd-', mag: 1, prec: 7, angle: 0.1, state: 'md-0.1' },
      { ...base, kind: 'd-', mag: 1.5, prec: 1, angle: 0.15, state: 'md-0.1' },
      { ...base, kind: 'd-', mag: 1, prec: 1, angle: 0.1234567, state: 'md-0.1' },
      { ...base, kind: 'd-', mag: 2, prec: 1, angle: 0.2, state: 'md-0.1' },
    ];
    badEntries.forEach((e) => {
      assert.strictEqual(Native.validateEntry(e).ok, false,
        JSON.stringify(e) + ' -> ' + Native.validateEntry(e).errors);
    });
    assert.throws(() => Native.formatState(
      { tool: 'm', field: false, kind: 'd', mag: 1, prec: 1 }), /inconsistent/);
    assert.throws(() => Native.formatState(
      { tool: 'm', field: false, kind: 'd-', angle: -0.1, prec: 1 }), /magnitude/);
  });

  await test('worked example: 1=md-0.1, +=mdb0.1, ==md0.0, mfdb0.0=(1+1=)', () => {
    assert.strictEqual(Native.encodeChar('1'), 'md-0.1');
    assert.strictEqual(Native.encodeChar('+'), 'mdb0.1');
    assert.strictEqual(Native.encodeChar('='), 'md0.0');
    const enc = Native.encode('(1+1=)');
    assert.deepStrictEqual(enc.tokens.map((t) => t.state),
      ['md-0.1', 'mdb0.1', 'md-0.1', 'md0.0']);
    assert.deepStrictEqual(enc.members, enc.tokens.map((t) => t.state));
    assert.strictEqual(enc.field, 'mfdb0.0');
    // Seed table spot checks (ash-radian seed()).
    assert.strictEqual(Native.encodeChar('9'), 'md-0.9');
    assert.strictEqual(Native.encodeChar('a'), 'ed+0.1');
    assert.strictEqual(Native.encodeChar('z'), 'ed+2.6');
    assert.strictEqual(Native.encodeChar('A'), 'ed+3.1');
    assert.strictEqual(Native.encodeChar('Z'), 'ed+5.6');
    assert.strictEqual(Native.encodeChar('.'), 'mdb1.2');
    assert.strictEqual(Native.encodeChar(','), 'mdb1.1');
  });

  await test('field members ordered; angle is truncated mean, db if mixed', () => {
    assert.strictEqual(
      Native.fieldState(['md-0.1', 'mdb0.1', 'md-0.1', 'md0.0']).state, 'mfdb0.0');
    assert.strictEqual(Native.fieldState(['md-0.1', 'md-0.2']).state, 'mfd-0.1');
    assert.strictEqual(Native.fieldState(['ed+0.1', 'ed+0.2']).state, 'efd+0.1');
    // Mixed data + building data, negative mean -> db-.
    assert.strictEqual(Native.fieldState(['md-0.3', 'ed+0.1']).state, 'mfdb-0.1');
    // Order is preserved in members even though the mean is order-free.
    const entry = Native.entryFromState('mfdb0.0', 'field:(1+1=)',
      { text: '(1+1=)' },
      { members: ['md-0.1', 'mdb0.1', 'md-0.1', 'md0.0'], count: 1, src: 'test' });
    assert.deepStrictEqual(Native.validateEntry(entry).errors, []);
    const wrongMean = { ...entry, members: ['md-0.1', 'md-0.1'] };
    assert.strictEqual(Native.validateEntry(wrongMean).ok, false);
    const noMembers = { ...entry };
    delete noMembers.members;
    assert.strictEqual(Native.validateEntry(noMembers).ok, false);
  });

  await test('63 checkpoints: 7 tools x 3 shells x 3 FRP, sigma+emotion', () => {
    const cps = Native.checkpoints();
    assert.strictEqual(cps.length, 63);
    assert.strictEqual(new Set(cps.map((c) => c.tool + c.shell + c.frp)).size, 63);
    assert.deepStrictEqual(Native.SHELLS, ['GEO', 'MAR', 'AERO']);
    assert.deepStrictEqual(Native.FRP_STAGES,
      ['Foundation', 'Reflex', 'Performance']);
    assert.strictEqual(Native.stageOf('1'), 'Foundation');
    assert.strictEqual(Native.stageOf('+'), 'Reflex');
    assert.strictEqual(Native.stageOf('.'), 'Performance');
    // Neutral baseline adds nothing; emotion valence signs the context
    // angle (values match ash-radian context()).
    assert.strictEqual(Native.contextAngle('1', {}), null);
    assert.strictEqual(Native.contextAngle('1', { emotion: 'neutral' }), null);
    assert.strictEqual(Native.contextAngle('1', { emotion: 'worried', shell: 'MAR' }), -78);
    assert.strictEqual(Native.contextAngle('1', { emotion: 'happy', shell: 'MAR' }), 63);
    const detail = Native.contextDetail('1', { emotion: 'worried', shell: 'MAR' });
    assert.strictEqual(detail.checkpoints.length, 63);
    assert.strictEqual(detail.emotion.name, 'worried');
    assert.strictEqual(detail.emotion.tool, 'p');
    assert.strictEqual(detail.sigma.m, detail.masterSigma);
    assert.deepStrictEqual(Object.keys(detail.sigma).sort(),
      ['e', 'h', 'k', 'm', 'p', 'r', 's']);
    assert.strictEqual(Object.keys(Native.EMOTIONS).length, 26);
  });

  await test('mean-angle assignment: seed + contexts, truncated, clamped', () => {
    assert.strictEqual(Native.assignAngle('1', []).state, 'md-0.1');
    assert.strictEqual(Native.assignAngle('1', [-3, -5]).state, 'md-0.3');
    assert.strictEqual(Native.assignAngle('1', [-2], 2).state, 'md-0.15');
    assert.strictEqual(Native.assignAngle('1', [-9999]).state, 'md-45.0');
    assert.strictEqual(Native.assignAngle('=', [100]).state, 'md0.0');
    // Context from the 63 checks folds in as one context angle.
    const ctx = Native.contextAngle('1', { emotion: 'worried', shell: 'MAR' });
    assert.strictEqual(Native.assignAngle('1', [ctx]).state, 'md-3.9');
  });

  await test('condensation: count/src, repeats raise count, separate precision', () => {
    const entries = Native.condense(['1+1=', '1+1='], { src: 'math tutor example' });
    const byText = {};
    entries.forEach((e) => { byText[e.value.text] = e; });
    assert.strictEqual(byText['1'].state, 'md-0.1');
    assert.strictEqual(byText['1'].count, 4);
    assert.strictEqual(byText['(1+1=)'].state, 'mfdb0.0');
    assert.strictEqual(byText['(1+1=)'].count, 2);
    assert.strictEqual(byText['(1+1=)'].src, 'math tutor example');
    assert.deepStrictEqual(byText['(1+1=)'].members,
      ['md-0.1', 'mdb0.1', 'md-0.1', 'md0.0']);
    entries.forEach((e) =>
      assert.deepStrictEqual(Native.validateEntry(e).errors, [], e.key));
    // Sharing a state is allowed by default...
    const shared = Native.condense(['1+1=2', '1+1=']);
    assert.strictEqual(
      shared.filter((e) => e.field).every((e) => e.state === 'mfdb0.0'), true);
    // ...separate:true gains decimal places (<= 6) instead of a new type.
    const separated = Native.condense(['1+1=2', '1+1='], { separate: true });
    const fields = separated.filter((e) => e.field);
    assert.strictEqual(fields[0].state, 'mfdb0.0');
    assert.strictEqual(fields[1].state, 'mfdb-0.02');
    assert.strictEqual(fields[1].prec, 2);
    // Growth into an existing entry set; field byte cap stops sequences.
    const grown = Native.condenseInto(entries.slice(), '2+2=');
    assert.ok(grown.some((e) => e.value.text === '(2+2=)'));
    const capped = Native.condense('1+1=', { maxBytes: 1 });
    assert.strictEqual(capped.some((e) => e.field), false);
  });

  await test('seed covers all 7 tools, Scissors, worked example, affinity labels', () => {
    const all = chunks.flatMap((c) => c.entries);
    assert.deepStrictEqual([...new Set(all.map((e) => e.tool))].sort(),
      ['e', 'h', 'k', 'm', 'p', 'r', 's']);
    const byKey = {};
    all.forEach((e) => { byKey[e.key] = e; });
    assert.strictEqual(byKey['char:1'].state, 'md-0.1');
    assert.strictEqual(byKey['char:+'].state, 'mdb0.1');
    assert.strictEqual(byKey['char:='].state, 'md0.0');
    assert.strictEqual(byKey['sequence:worked-example'].state, 'mfdb0.0');
    assert.deepStrictEqual(byKey['sequence:worked-example'].members,
      ['md-0.1', 'mdb0.1', 'md-0.1', 'md0.0']);
    assert.ok(byKey['tool:scissors'].tool === 'r');
    assert.strictEqual(byKey['sequence:angle-limit'], undefined);
    // Seed/field-mean entries match seed()/fieldState; affinity/rule
    // entries are explicitly labelled with their seed state.
    all.forEach((e) => {
      assert.ok(['seed', 'affinity', 'field-mean', 'rule'].includes(e.provenance), e.key);
      assert.ok(Native.SHELLS.includes(e.shell), e.key);
      assert.ok(Native.FRP_STAGES.includes(e.frp), e.key);
      assert.ok(e.emotion && Number.isInteger(e.sigma), e.key);
      assert.strictEqual(e.count, 1, e.key);
      assert.ok(typeof e.src === 'string' && e.src.length, e.key);
      if (e.field) {
        assert.ok(Array.isArray(e.members) && e.members.length, e.key);
        assert.strictEqual(Native.fieldState(e.members, e.prec).state, e.state, e.key);
      }
      if (e.provenance === 'seed') assert.strictEqual(e.state, e.seedState, e.key);
      if (e.provenance === 'affinity' || e.provenance === 'rule') {
        assert.ok(Native.parseState(e.seedState), e.key);
      }
    });
    assert.strictEqual(byKey['punct:period'].state, 'mdb1.2');
    assert.strictEqual(byKey['punct:period'].affinityTool, 'k');
    assert.strictEqual(byKey['class:digit'].state, 'mfd-0.45');
    // Chunk kinds map to Training families.
    assert.strictEqual(Native.CHUNK_KIND_FAMILIES.grammar.family, 'grammar');
    assert.strictEqual(Native.CHUNK_KIND_FAMILIES.rule.family, 'syntax');
    chunks.forEach((c) => assert.ok(Native.TRAINING_FAMILIES.includes(c.family)));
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
