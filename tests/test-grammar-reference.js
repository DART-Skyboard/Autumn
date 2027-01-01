/* Node tests for js/autumn-grammar-reference.js — assert-based, no deps.
 * Run: node tests/test-grammar-reference.js   (from deliverable/)        */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'js', 'autumn-grammar-reference.js');
const G = require(SRC);

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

/* --- static tables --------------------------------------------------- */
check('API shape', () => {
  assert.deepStrictEqual(Object.keys(G).sort(),
    ['CHARACTERS', 'PUNCTUATION', 'RULES', 'SPELLING_RULES', 'allocate',
     'annotate', 'check', 'correct', 'harvestWordNet', 'isKnownWord',
     'lexiconSize', 'loadLexiconAssets', 'mergeIntoGrammarDict',
     'registerLexicon', 'spell', 'vowelPattern']);
  assert.strictEqual(G.annotate, G.allocate);
});

check('character reference covers ASCII letters/digits/punctuation/space, frozen', () => {
  const chars = Object.keys(G.CHARACTERS);
  assert.strictEqual(chars.length, 100); // 52 letters + 10 digits + 32 punct + 6 space
  for (const ch of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' +
                   '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~ \t\n\r\v\f')
    assert.ok(G.CHARACTERS[ch], 'missing character ' + JSON.stringify(ch));
  assert.ok(Object.isFrozen(G.CHARACTERS) && Object.isFrozen(G.CHARACTERS.a));
  assert.ok(Object.isFrozen(G.PUNCTUATION) && Object.isFrozen(G.RULES));
  assert.ok(Object.isFrozen(G.RULES.closedClass.articles));
  assert.throws(() => { 'use strict'; G.CHARACTERS.a.tool = 'Knife'; }, TypeError);
});

check('vowel order a=1..u=5 and classes', () => {
  assert.deepStrictEqual(
    ['a', 'e', 'i', 'o', 'u'].map(c => G.CHARACTERS[c].vowelOrder), [1, 2, 3, 4, 5]);
  assert.strictEqual(G.CHARACTERS.E.class, 'vowel');
  assert.strictEqual(G.CHARACTERS.b.class, 'consonant');
  assert.strictEqual(G.CHARACTERS['7'].class, 'digit');
  assert.strictEqual(G.CHARACTERS['7'].value, 7);
  assert.strictEqual(G.CHARACTERS[' '].class, 'space');
  assert.strictEqual(G.CHARACTERS['?'].class, 'punctuation');
});

check('punctuation roles and Maze affinity (ash-radian PUNCT)', () => {
  assert.strictEqual(G.PUNCTUATION['.'].role, 'sentence-terminator');
  assert.strictEqual(G.PUNCTUATION[','].role, 'clause-separator');
  assert.strictEqual(G.PUNCTUATION[';'].role, 'clause-separator');
  assert.strictEqual(G.PUNCTUATION['"'].role, 'quote');
  assert.strictEqual(G.PUNCTUATION["'"].role, 'apostrophe-contraction');
  assert.strictEqual(G.PUNCTUATION['-'].role, 'hyphen');
  assert.strictEqual(G.PUNCTUATION['...'].role, 'ellipsis');
  assert.strictEqual(G.PUNCTUATION['?'].role, 'question');
  assert.strictEqual(G.PUNCTUATION['!'].role, 'exclamation');
  assert.strictEqual(G.PUNCTUATION['('].role, 'bracket-open');
  assert.strictEqual(G.PUNCTUATION[']'].role, 'bracket-close');
  for (const ch of '+-*/^%()<>,.:;!?') {           // ash-radian PUNCT verbatim
    assert.strictEqual(G.CHARACTERS[ch].tool, 'Maze', ch);
    assert.strictEqual(G.CHARACTERS[ch].seedTool, 'Maze', ch);
    assert.strictEqual(G.PUNCTUATION[ch].inAshPunct, true, ch);
  }
  for (const ch of Object.keys(G.PUNCTUATION))
    assert.strictEqual(G.PUNCTUATION[ch].tool, 'Maze', ch);
  assert.strictEqual(G.CHARACTERS['3'].tool, 'Maze');       // digits share Maze
  assert.strictEqual(G.CHARACTERS.a.seedTool, 'Envelope');  // ash-radian letter seed
  assert.ok(['GEO', 'MAR', 'AERO'].includes(G.CHARACTERS.a.shell));
});

check('RULES: closed class, suffixes, templates, sequence, contractions, numbers', () => {
  const cc = G.RULES.closedClass;
  for (const k of ['articles', 'pronouns', 'prepositions', 'conjunctions',
                   'auxiliaries', 'determiners', 'negation', 'interrogatives'])
    assert.ok(Array.isArray(cc[k]) && cc[k].length > 0, k);
  assert.deepStrictEqual(cc.articles, ['a', 'an', 'the']);
  assert.ok(cc.auxiliaries.includes('am') && cc.interrogatives.includes('why'));
  assert.ok(G.RULES.suffixPos.noun.includes('tion'));
  assert.ok(G.RULES.suffixPos.verb.includes('ing'));
  assert.ok(G.RULES.suffixPos.adjective.includes('ful'));
  assert.ok(G.RULES.suffixPos.adverb.includes('ly'));
  assert.strictEqual(G.RULES.templates.statement_pos, '[SUBJ] [VP] [OBJ_OR_COMP].');
  assert.ok(G.RULES.sequence.sentenceStructure.includes('Subject-Verb-Object'));
  assert.ok(G.RULES.sequence.questionInversion.length >= 3);
  assert.ok(G.RULES.sequence.capitalization.length >= 3);
  assert.strictEqual(G.RULES.contractions["don't"], 'do not');
  assert.strictEqual(G.RULES.numberWords.twenty, 20);
  assert.deepStrictEqual(G.RULES.tools,
    ['Maze', 'Puzzle', 'Envelope', 'Hammer', 'Stick', 'Knife', 'Scissors']);
});

/* --- allocate() ------------------------------------------------------ */
check('punctuation-heavy prompt', () => {
  const a = G.allocate("Wait... what?! (really); yes: no, maybe - don't stop!");
  assert.strictEqual(a.order.sentenceCount, 2);
  assert.strictEqual(a.sentences[0].type, 'interrogative');
  assert.strictEqual(a.sentences[0].terminator, '?!');
  assert.strictEqual(a.sentences[1].type, 'exclamatory');
  assert.strictEqual(a.order.terminalPunctuation, '!');
  assert.ok(a.order.punctuationCount >= 9);
  const roles = a.punctuation.map(p => p.role);
  for (const r of ['ellipsis', 'question', 'exclamation', 'bracket-open',
                   'clause-separator', 'hyphen'])
    assert.ok(roles.includes(r), 'missing punctuation role ' + r);
  assert.strictEqual(a.punctuation.find(p => p.char === '...').role, 'ellipsis');
  assert.ok(a.characters.every(c => c.tool && c.shell && c.name && c.class));
  assert.strictEqual(a.characters.length, a.input.length);
  assert.strictEqual(a.grammar.contractions[0].expanded, 'do not');
});

check('voice-transcript prompt: fillers, no punctuation, run-on tolerated', () => {
  const a = G.allocate('um uh i was thinking we could maybe go to the store later ' +
                       'and then uh get some food and stuff you know');
  assert.strictEqual(a.order.sentenceCount, 1);
  assert.strictEqual(a.order.terminalPunctuation, null);
  assert.strictEqual(a.order.capitalization.startsCapitalized, false);
  assert.strictEqual(a.grammar.voiceTranscript.likely, true);
  assert.strictEqual(a.grammar.voiceTranscript.missingPunctuation, true);
  assert.deepStrictEqual(a.grammar.fillers, ['um', 'uh', 'uh']);
  assert.strictEqual(a.sentences[0].type, 'declarative');
  assert.strictEqual(a.sentences[0].subject, 'i');
  assert.strictEqual(a.sentences[0].predicate, 'was thinking');
  assert.ok(a.grammar.tenseHints.includes('past-continuous'));
  const long = G.allocate('um ' + 'we went to the place and then we saw the thing and '.repeat(4) +
                          'then we came home');
  assert.strictEqual(long.order.runOn, true);
  assert.strictEqual(long.grammar.voiceTranscript.runOn, true);
});

check('question: wh-inversion and yes/no inversion, with and without ?', () => {
  const q = G.allocate('What is she building?');
  assert.strictEqual(q.sentences[0].type, 'interrogative');
  assert.strictEqual(q.sentences[0].subject, 'she');
  assert.strictEqual(q.sentences[0].predicate, 'is building');
  assert.strictEqual(q.grammar.intent, 'question_what');
  assert.ok(q.grammar.tenseHints.includes('present-continuous'));
  assert.strictEqual(q.tokens[0].pos, 'interrogative');

  const yn = G.allocate('Is she ready?');
  assert.strictEqual(yn.sentences[0].type, 'interrogative');
  assert.strictEqual(yn.sentences[0].subject, 'she');
  assert.strictEqual(yn.sentences[0].object, 'ready');
  assert.strictEqual(yn.grammar.intent, 'question_yn');

  const spoken = G.allocate('what time is it');
  assert.strictEqual(spoken.sentences[0].type, 'interrogative');
  assert.strictEqual(spoken.sentences[0].subject, 'it');
});

check('contraction expansion and negation', () => {
  const a = G.allocate("She doesn't have the keys, and I can't find mine.");
  assert.deepStrictEqual(a.grammar.contractions.map(c => c.expanded),
    ['does not', 'cannot']);
  assert.strictEqual(a.grammar.expandedText,
    'She does not have the keys, and I cannot find mine.');
  assert.strictEqual(a.grammar.negated, true);
  assert.strictEqual(a.grammar.intent, 'statement_neg');
  assert.strictEqual(a.sentences[0].subject, 'She');
  assert.strictEqual(a.sentences[0].object, 'the keys');
  const poss = G.allocate("The dog's ball is red.");
  assert.strictEqual(poss.grammar.contractions.length, 0); // possessive, not a contraction
});

check('numbers: words, hyphenated, decimal, grouped, ordinal', () => {
  const a = G.allocate('She has twenty-one apples, 3.5 liters, 1,000 grams and the first key.');
  const nums = a.tokens.filter(t => t.pos === 'number');
  assert.deepStrictEqual(nums.map(t => t.text), ['twenty-one', '3.5', '1,000', 'first']);
  assert.deepStrictEqual(nums.map(t => t.value), [21, 3.5, 1000, 1]);
  assert.strictEqual(nums[3].ordinal, true);
  assert.strictEqual(a.order.sentenceCount, 1); // decimal point does not split
  assert.strictEqual(a.sentences[0].object, 'twenty-one apples');
  const digitChars = a.characters.filter(c => c.class === 'digit');
  assert.ok(digitChars.length > 0 && digitChars.every(c => c.tool === 'Maze'));
});

check('SVO, fragment, imperative, abbreviation, empty/null input', () => {
  const svo = G.allocate('The cat chased the ball.');
  assert.strictEqual(svo.sentences[0].type, 'declarative');
  assert.strictEqual(svo.sentences[0].subject, 'The cat');
  assert.strictEqual(svo.sentences[0].predicate, 'chased');
  assert.strictEqual(svo.sentences[0].object, 'the ball');
  assert.ok(svo.grammar.tenseHints.includes('past'));

  const frag = G.allocate('the big red ball');
  assert.strictEqual(frag.sentences[0].type, 'fragment');
  assert.strictEqual(frag.sentences[0].predicate, null);

  const imp = G.allocate('Open the envelope.');
  assert.strictEqual(imp.sentences[0].mood, 'imperative');
  assert.strictEqual(imp.sentences[0].impliedSubject, 'you');
  assert.strictEqual(imp.sentences[0].object, 'the envelope');
  assert.strictEqual(imp.grammar.intent, 'command_do');

  const abbr = G.allocate('Dr. Smith paid 3.14 dollars. Wow!');
  assert.strictEqual(abbr.order.sentenceCount, 2);
  assert.strictEqual(abbr.sentences[1].type, 'exclamatory');
  assert.ok(abbr.grammar.tenseHints.includes('past'));

  for (const empty of ['', null, undefined]) {
    const e = G.allocate(empty);
    assert.strictEqual(e.order.sentenceCount, 0);
    assert.strictEqual(e.order.terminalPunctuation, null);
    assert.deepStrictEqual(e.tokens, []);
  }
  assert.deepStrictEqual(G.annotate('Hello there.'), G.allocate('Hello there.'));
});

/* --- mergeIntoGrammarDict -------------------------------------------- */
check('mergeIntoGrammarDict fills missing keys without overwriting', () => {
  const dict = {
    vowels: { primary: ['a'], buoyancy_weight: { a: 9 } },
    consonants: { by_class: { stops: ['p'] } },
    punctuation: { markers: { '.': { id: 'CUSTOM', signal: 'keep-me' } } }
  };
  const out = G.mergeIntoGrammarDict(dict);
  assert.strictEqual(out, dict);
  assert.deepStrictEqual(dict.vowels.primary, ['a', 'e', 'i', 'o', 'u']); // filled, not replaced
  assert.strictEqual(dict.vowels.buoyancy_weight.a, 9);                  // existing value kept
  assert.strictEqual(dict.vowels.buoyancy_weight.e, 0.92);               // missing filled
  assert.deepStrictEqual(dict.vowels.order, { a: 1, e: 2, i: 3, o: 4, u: 5 });
  assert.deepStrictEqual(dict.consonants.by_class.stops, ['p', 'b', 't', 'd', 'k', 'g']);
  assert.deepStrictEqual(dict.consonants.by_class.nasals, ['m', 'n', 'ng']);
  assert.strictEqual(dict.consonants.tool_affinity.stops.tool, 'HAMMER');
  assert.strictEqual(dict.punctuation.markers['.'].id, 'CUSTOM');         // never overwritten
  assert.strictEqual(dict.punctuation.markers['?'].tool_trigger, 'MAZE');
  assert.strictEqual(dict.punctuation.markers['...'].id, 'P_ELLIPSIS');
  assert.ok(dict.punctuation.markers["'"] && dict.punctuation.markers['(']);
  // filled values are copies, not the frozen tables
  dict.vowels.primary.push('y');
  assert.ok(!G.RULES.vowels.includes('y'));

  const fresh = G.mergeIntoGrammarDict({});
  assert.deepStrictEqual(fresh.vowels.primary, ['a', 'e', 'i', 'o', 'u']);
  assert.ok(fresh.consonants.by_class.fricatives.includes('sh'));
  assert.ok(Object.keys(fresh.punctuation.markers).length >= 33);
  assert.ok(G.mergeIntoGrammarDict(null).vowels); // tolerates junk input
});

/* --- browser behaviour: off-switch + self-mount ----------------------- */
const code = fs.readFileSync(SRC, 'utf8');
check('off-switch: window.AUTUMN_GRAMMAR_REFERENCE === false does nothing', () => {
  const win = { AUTUMN_GRAMMAR_REFERENCE: false };
  vm.runInNewContext(code, { window: win, setInterval, clearInterval, console });
  assert.strictEqual(win.AutumnGrammarReference, undefined);
});

(async () => {
  const win = {};
  vm.runInNewContext(code, { window: win, setInterval, clearInterval, console });
  assert.ok(win.AutumnGrammarReference, 'browser global set');
  assert.strictEqual(typeof win.AutumnGrammarReference.allocate, 'function');
  win.AutumnGrammarEngine = {};               // engine loads after us
  await new Promise(r => setTimeout(r, 350)); // poll is every 100ms
  assert.strictEqual(win.AutumnGrammarEngine.grammarReference, win.AutumnGrammarReference);
  passed++;
  console.log('ok - self-mount attached as AutumnGrammarEngine.grammarReference');

  // absent engine: must not throw (poll simply expires)
  const win2 = {};
  vm.runInNewContext(code, { window: win2, setInterval, clearInterval, console });
  assert.ok(win2.AutumnGrammarReference);

  console.log('\nSample allocate() output for "What is she building?"\n');
  console.log(JSON.stringify(G.allocate('What is she building?'), null, 2));
  console.log('\n' + passed + ' checks passed');
})().catch(err => { console.error(err); process.exit(1); });
