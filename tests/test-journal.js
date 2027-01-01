/* Journal cognition + double redundancy: leatr-ash journal (NN) <->
 * shell64 index (redundant NN), optimization, self-think bounds,
 * admin-only sync, structural-by-default privacy, and content
 * response (LaTeX sent to chat gets utilized + answered).
 * Run: node tests/test-journal.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let passed = 0;
function ok(name) { passed++; console.log('ok - ' + name); }

global.AutumnGrammarReference =
  require(path.join(ROOT, 'js', 'autumn-grammar-reference.js'));
global.Shell64Native = require(path.join(ROOT, 'js', 'shell64-native.js'));
global.AutumnLatex = require(path.join(ROOT, 'js', 'autumn-latex.js'));
const J = require(path.join(ROOT, 'js', 'autumn-journal.js'));

function memStorage() {
  const m = {};
  return { getItem: k => (k in m ? m[k] : null),
           setItem: (k, v) => { m[k] = String(v); },
           removeItem: k => { delete m[k]; } };
}
let tick = 0;
const now = () => new Date(Date.UTC(2027, 0, 1, 3, tick++)).toISOString();

/* condense + structural privacy default */
(function condensePrivacy() {
  const j = J.createJournal({ storage: memStorage(), now });
  const e = j.observe('The quadratic formula solves equations.',
                      { topic: 'math' });
  assert.strictEqual(e.kind, 'observation');
  assert.ok(e.states.length >= 2, 'tool/shell states condensed');
  e.states.forEach(s => {
    assert.ok(s.key.startsWith('socket:tool:'));
    assert.ok(s.angle >= -45 && s.angle <= 45, 'Tool Radian range');
  });
  assert.strictEqual(e.raw, undefined, 'no raw text by default');
  const j2 = J.createJournal({ storage: memStorage(), now,
                               contentEnabled: true });
  assert.ok(j2.observe('hello journal').raw, 'raw only on opt-in');
  ok('condense: Tool Radian states, structural-by-default privacy');
})();

/* optimization: dedupe, prune, promote, mean-angle merge */
(function optimize() {
  const j = J.createJournal({ storage: memStorage(), now });
  for (let i = 0; i < 4; i++) {
    j.observe('Math math math, equations everywhere ' + i,
              { topic: 'math' });
  }
  j.observe('Math math math, equations everywhere 0', { topic: 'math' });
  const r = j.optimize({ keepRecent: 1000, promoteThreshold: 3 });
  assert.strictEqual(r.deduped, 1, 'identical observation deduped');
  assert.ok(r.promoted.length >= 1, 'recurring states promoted');
  const st = j.status();
  assert.ok(st.promoted >= 1 && st.entries >= 5);
  assert.ok(j.entries().some(e => e.kind === 'optimization'),
            'optimization itself journaled');
  ok('optimize: dedupe + promote recurring + journaled pass');
})();

/* redundancy: divergence, rebuild both ways */
(function redundancy() {
  const fed = [];
  const fakeLearn = {
    chunks: () => [{ entries: [
      { key: 'socket:tool:m:GEO', tool: 'm', shell: 'GEO',
        angle: 2.5, count: 3 },
      { key: 'lex:abc:noun', count: 1 }] }],
    learnEvent: (ev) => { fed.push(ev); return { ok: true }; },
    save: () => true
  };
  const j = J.createJournal({ storage: memStorage(), now,
                              learn: fakeLearn });
  j.observe('Maze geometry and envelope fields.', { topic: 'tools' });
  const d = j.divergence();
  assert.ok(d.journalStates >= 1 && d.indexStates === 2);
  assert.ok(Array.isArray(d.onlyJournal) && Array.isArray(d.onlyIndex));
  const toIndex = j.rebuild('index');
  assert.ok(toIndex.ok && toIndex.rebuilt >= 1 && fed.length >= 1,
            'journal rebuilds index states');
  const before = j.entries().length;
  const toJournal = j.rebuild('journal');
  assert.ok(toJournal.ok && j.entries().length === before + 1,
            'index rebuilds journal states');
  assert.ok(j.entries().slice(-1)[0].states
    .some(s => s.key === 'socket:tool:m:GEO'));
  ok('redundancy: divergence report + rebuild either direction');
})();

/* bounded self-think */
(function selfThink() {
  const j = J.createJournal({ storage: memStorage(), now,
                              reflectCooldownMs: 60000 });
  assert.strictEqual(j.reflect().reflected, false, 'too little journal');
  for (let i = 0; i < 4; i++) {
    j.observe('Shell64 index learning loop iteration ' + i,
              { topic: 'shell64' });
  }
  const r = j.reflect({ force: true });
  assert.ok(r.reflected && /shell64/.test(r.insight),
            'insight from recurring pattern');
  assert.strictEqual(j.reflect().reason, 'cooldown', 'no spam');
  ok('self-think: pattern insight, cooldown-bounded');
})();

/* her own files + admin-only sync */
(async function filesSync() {
  const j = J.createJournal({ storage: memStorage(), now });
  j.observe('First journal entry about math.', { topic: 'math' });
  const files = j.journalFiles();
  const paths = files.map(f => f.path);
  assert.ok(paths.some(p => /^journal\/entries\/2027-01-01\.json$/.test(p)),
            'dated entry file');
  assert.ok(paths.includes('journal/topics/math.json'), 'topic file');
  assert.ok(paths.includes('journal/manifest.json'), 'index manifest');
  const manifest = JSON.parse(
    files.find(f => f.path === 'journal/manifest.json').content);
  assert.ok(/leatr-ash journal/.test(manifest.architecture));
  assert.ok(!JSON.stringify(files).includes('First journal entry'),
            'structural only in synced files by default');

  const denied = await j.syncToGitHub({ auth: { username: 'guest' } });
  assert.strictEqual(denied.error, 'admin-only');
  const puts = [];
  const fetchImpl = (url, o) => {
    if (o && o.method === 'PUT') {
      puts.push(url);
      return Promise.resolve({ ok: true, status: 201,
        json: () => Promise.resolve({ commit: { sha: 'abc' } }) });
    }
    return Promise.resolve({ ok: false, status: 404,
      json: () => Promise.resolve({}) });
  };
  const done = await j.syncToGitHub({
    auth: { username: 'dartsolarpunk', token: 'test-token' },
    fetchImpl });
  assert.ok(done.ok && puts.length === files.length,
            'admin sync creates her journal files');
  assert.ok(puts.every(u => u.includes('/leatr-ash/contents/journal/')));
  ok('journal files: dated/topic/manifest, admin-only sync');
})().then(async () => {

  /* content response: LaTeX sent to chat is utilized + answered */
  const j = J.createJournal({ storage: memStorage(), now });
  let operated = null;
  const fakeLearn = {
    operate: (prompt, o) => {
      operated = prompt;
      return Promise.resolve({ ok: true, result: {
        response: o.respond({}) } });
    },
    chunks: () => []
  };
  const r = await J.respondToContent(
    '$$\\Delta = b^{2}-4ac,\\quad x = \\frac{-b \\pm \\sqrt{\\Delta}}{2a}$$',
    { journal: j, learn: fakeLearn, source: 'latex-send-to-chat' });
  assert.ok(operated, 'operate() triggered');
  assert.ok(r.reply && /You sent me some math/.test(r.reply),
            'acknowledges the math');
  assert.ok(/solve|assign|Math Solver/i.test(r.reply),
            'offers/utilizes next step');
  assert.strictEqual(j.entries().length >= 1, true, 'journaled');
  const att = J.interpretContent('', { attachment: { kind: 'image' } });
  assert.ok(/Got your image/.test(att.reply));
  assert.strictEqual(J.interpretContent('hello there'), null,
                     'ordinary prompt uses normal chat path');
  ok('content response: math acknowledged via operate(), journaled');

  /* wiring */
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(index.includes('js/autumn-journal.js'), 'script wired');
  const latexSrc = fs.readFileSync(
    path.join(ROOT, 'js', 'autumn-latex.js'), 'utf8');
  assert.ok(latexSrc.includes("role: 'user'"),
            'send-to-chat posts as user, not Autumn');
  assert.ok(latexSrc.includes('autumn:content'),
            'send-to-chat dispatches content event');
  ok('wiring: index script + send-to-chat user role/event');

  console.log('\n' + passed + ' passed');
}).catch(e => { console.error(e); process.exit(1); });
