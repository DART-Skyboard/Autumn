/* Grammar correction + spell checking.
 * Run: node tests/test-grammar-correct.js  (no dependencies) */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

global.Shell64Native = require('../js/shell64-native.js');
const G = require('../js/autumn-grammar-reference.js');
global.AutumnGrammarReference = G;
const Learn = require('../js/shell64-learn.js');
const Requests = require('../js/autumn-requests.js');
global.AutumnRequests = Requests;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok - ' + name);
}

async function main() {
  await test('spell: ranked local candidates, known words, unknowns', () => {
    const r = G.spell('recieve');
    assert.strictEqual(r.known, false);
    assert.strictEqual(r.candidates[0].word, 'receive');
    assert.strictEqual(r.candidates[0].rule, 'ie-ei');
    assert.strictEqual(G.spell('libary').candidates[0].word, 'library');
    assert.strictEqual(G.spell('grammer').candidates[0].word, 'grammar');
    assert.strictEqual(G.spell('learned').known, true);
    assert.strictEqual(G.spell('zzqxw').candidates.length, 0);
    assert(G.lexiconSize() > 10000);
  });

  await test('silent-e / vowel-digraph patterns (learned rule)', () => {
    const learned = G.vowelPattern('learned');
    assert.strictEqual(learned.skeleton, 'CVVCCVC');
    assert.deepStrictEqual(learned.digraphs, ['ea']);
    assert.strictEqual(learned.silentE, true);
    assert.match(learned.rule, /digraph quiets following e/);
    const make = G.vowelPattern('make');
    assert.strictEqual(make.silentE, true);
    assert.strictEqual(make.longVowel, 'a');
    assert.strictEqual(G.correct('the learnde vowel is silent').corrected,
      'The learned vowel is silent.');
    assert.strictEqual(G.correct('i am hopng to lern').corrected,
      'I am hoping to learn.');
    assert.ok(G.RULES.spelling.silentE.includes('VCe'));
    assert.ok(G.RULES.spelling.vowelDigraph.includes('learned'));
  });

  await test('lexicon assets register (english-lexicon + WordNet shape)', () => {
    const lex = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..',
      'Autumn', 'nlp', 'english-lexicon.json'), 'utf8'));
    const before = G.lexiconSize();
    const r = G.registerLexicon(lex, 'nlp/english-lexicon.json');
    assert(r.added > 1000 && G.lexiconSize() > before);
    const wn = G.registerLexicon(
      { _data: { a: { aardvark: [{ pos: 'noun', def: 'x', syn: [] }] } } },
      'wordnet');
    assert(wn.size >= G.lexiconSize() - 1);
    assert.strictEqual(G.isKnownWord('aardvark'), true);
  });

  await test('correction: spelling, agreement, tense, articles', () => {
    const cases = [
      ['i recieved teh grammer book yesterday',
       'I received the grammar book yesterday.'],
      ['she dont know were the libary is',
       "She doesn't know where the library is."],
      ['he go to school every day', 'He goes to school every day.'],
      ['they is happy', 'They are happy.'],
      ['did you went their', 'Did you go their?'],
      ['I have went to the store', 'I have gone to the store.'],
      ['she is go to the store', 'She is going to the store.'],
      ['a hour ago an university student came',
       'An hour ago a university student came.'],
      ['your welcome its a pleasure', "You're welcome it's a pleasure."],
      ['what is teh capital of france', 'What is the capital of France?'],
      ['more better then that', 'Better than that.']
    ];
    cases.forEach(([input, expected]) => {
      const c = G.correct(input);
      assert.strictEqual(c.corrected, expected, input);
      assert(c.changed && c.corrections.length > 0, input);
      c.corrections.forEach(x => assert(x.rule, JSON.stringify(x)));
      assert.strictEqual(c.allocation.input, expected);
    });
    const clean = G.correct('She is ready.');
    assert.strictEqual(clean.changed, false);
    assert.deepStrictEqual(clean.corrections, []);
    assert.strictEqual(G.correct('The cat sat on the mat.').changed, false);
  });

  await test('correction: voice run-ons + fillers split', () => {
    const c = G.correct(
      'um i went to the store and then i bought milk and then i came home');
    assert.strictEqual(c.corrected,
      'I went to the store. I bought milk. I came home.');
    assert(c.corrections.some(x => x.rule === 'run-on-split'));
    assert(c.corrections.some(x => x.rule === 'filler-removal'));
    assert.strictEqual(c.allocation.sentences.length, 3);
  });

  await test('operate researches the corrected query and learns rules', async () => {
    const learner = Learn.createLearner({ storage: null, seedChunks: [] });
    let researched = null;
    const r = await learner.operate('she dont know were teh libary is', {
      research: allocation => {
        researched = allocation;
        return [{ type: 'native', payload: { hits: [], totalHits: 0 } }];
      },
      respond: ctx => 'read: ' + ctx.correctedPrompt
    });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.result.correctedPrompt,
      "She doesn't know where the library is.");
    assert.strictEqual(researched.input, r.result.correctedPrompt);
    assert.strictEqual(r.result.response,
      "read: She doesn't know where the library is.");
    assert(r.result.correction.corrections.length >= 3);
    const correctionEntries = learner.chunks()
      .flatMap(c => c.entries)
      .filter(e => e.key.startsWith('correction:'));
    assert(correctionEntries.length >= 3,
      JSON.stringify(correctionEntries.map(e => e.key)));
    assert(correctionEntries.every(e => e.value.rule));
    // Structural only: no raw corrected sentence stored by default.
    assert(!JSON.stringify(learner.chunks())
      .includes("doesn't know where"));
    learner.chunks().forEach(c =>
      assert(global.Shell64Native.validateChunk(c).ok));
    // Correction can be opted out.
    const raw = await learner.operate('teh libary', {
      correct: false, research: () => [], respond: () => 'ok'
    });
    assert.strictEqual(raw.result.correctedPrompt, 'teh libary');
    assert.strictEqual(raw.result.correction, null);
  });

  await test('request commands: grammar correct / spell / check', () => {
    const c = Requests.request('grammar correct she dont know were teh libary is');
    assert.strictEqual(c.ok, true);
    assert.strictEqual(c.action, 'grammar.correct');
    assert.strictEqual(c.result.corrected,
      "She doesn't know where the library is.");
    const s = Requests.request('grammar spell recieve');
    assert.strictEqual(s.action, 'grammar.spell');
    assert.strictEqual(s.result.candidates[0].word, 'receive');
    const chk = Requests.request('grammar check he go home');
    assert.strictEqual(chk.action, 'grammar.check');
    assert.strictEqual(chk.result.corrected, 'He goes home.');
    assert.strictEqual(Requests.request('grammar correct').ok, false);
    const help = Requests.request('help');
    assert(help.result.requests.some(
      r => r.command === 'grammar correct <text>'));
    assert(help.result.requests.some(
      r => r.command === 'grammar spell <word>'));
  });

  await test('chat correction note + toggle', () => {
    const store = new Map();
    global.localStorage = {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    };
    global.sessionStorage = global.localStorage;
    delete require.cache[require.resolve('../js/autumn-connectors.js')];
    const Conn = require('../js/autumn-connectors.js');
    global.AutumnConnectors = Conn;
    const correction = G.correct('she dont know were teh libary is');
    const ctx = { allocation: correction.allocation, correction,
                  research: [] };
    assert.strictEqual(Conn.correctionNotesEnabled(), true);
    assert(Conn.composeErgoReply(ctx)
      .includes('I read that as: “She doesn\'t know where the library is.”'));
    Conn.setCorrectionNotesEnabled(false);
    assert.strictEqual(Conn.correctionNotesEnabled(), false);
    assert(!Conn.composeErgoReply(ctx).includes('I read that as'));
    const off = Requests.request('grammar correction notes off');
    assert.strictEqual(off.ok, true);
    assert.strictEqual(off.result.correctionNotes, false);
    const on = Requests.request('grammar correction notes on');
    assert.strictEqual(on.result.correctionNotes, true);
    assert(Conn.composeErgoReply(ctx).includes('I read that as'));
  });

  console.log('\n' + passed + ' grammar-correct tests passed');
}

main().catch(err => { console.error(err); process.exit(1); });
