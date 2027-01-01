/*
 * autumn-grammar-reference.js — static grammar reference for Autumn (DART Meadow).
 *
 * LEATR reflexive shell system, NOT weighted ML: every table below is a fixed,
 * hand-authored reference and allocate() is deterministic rule application
 * (closed-class lookup, suffix rules, SVO order) with no learned weights,
 * no network, and no dependencies. Plain classic script; works in the
 * browser (window.AutumnGrammarReference) and in Node (module.exports).
 *
 * Off-switch (browser only): set window.AUTUMN_GRAMMAR_REFERENCE = false
 * before this script loads and it does nothing at all.
 *
 * Alignment with the existing engine / dictionary / ash-radian:
 *  - 7 Natural Tools, in order: Maze, Puzzle, Envelope, Hammer, Stick,
 *    Knife, Scissors. 3 BRPN shells: GEO (Geological), MAR (Maritime),
 *    AERO (Aerospace). Tool -> primary shell follows autumn-grammar-engine.js
 *    (Maze/Scissors GEO, Puzzle/Envelope/Stick MAR, Hammer/Knife AERO).
 *  - Punctuation and digits share Maze, per ash-radian.js (its PUNCT
 *    operator/punctuation string; digits and '=' are also Maze). That rule is
 *    extended here to every ASCII punctuation/symbol character, so a
 *    character's `tool` is its grammar affinity while `seedTool` records the
 *    ash-radian seed tool (letters Envelope, digits/punctuation Maze,
 *    anything else Envelope). Existing grammar-dictionary.json punctuation
 *    markers keep their own tool_trigger values — mergeIntoGrammarDict()
 *    never overwrites them; only newly filled markers get MAZE.
 *  - Vowel order a=1, e=2, i=3, o=4, u=5 (engine LexicalAnalyzer).
 *    Vowel tool affinity uses the engine's tool->vowel map, first tool that
 *    carries the vowel (a Maze, e Puzzle, i Stick, o Envelope, u Scissors);
 *    Hammer (a) and Knife (i) are recorded as altTool.
 *  - Consonant tool affinity uses grammar-dictionary.json consonants.by_class
 *    + tool_affinity (stops Hammer, fricatives Knife, nasals Envelope,
 *    liquids Stick, affricates Scissors, approximants Maze). The three
 *    consonant letters the dictionary only lists inside digraphs are placed
 *    by their usual sound: c/q with the stops, x with the affricates.
 *  - Closed-class word sets, suffix POS lists, sentence templates and the
 *    number-word set are copied from the engine's GR / NUMBER_WORDS tables,
 *    with one correction: 'am' is added to auxiliaries (the engine lists it
 *    in FUNCTION_SKIP but omitted it from GR.AUXILIARIES).
 */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : null;
  if (root && root.AUTUMN_GRAMMAR_REFERENCE === false) return; // off-switch

  /* ------------------------------------------------------------------ */
  /* Frozen reference tables                                             */
  /* ------------------------------------------------------------------ */

  function deepFreeze(o) {
    if (!o || typeof o !== 'object' || Object.isFrozen(o)) return o;
    Object.getOwnPropertyNames(o).forEach(function (k) { deepFreeze(o[k]); });
    return Object.freeze(o);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var TOOLS = ['Maze', 'Puzzle', 'Envelope', 'Hammer', 'Stick', 'Knife', 'Scissors'];
  var TOOL_SHELL = { // engine primary shell per tool, short BRPN codes
    Maze: 'GEO', Puzzle: 'MAR', Envelope: 'MAR', Hammer: 'AERO',
    Stick: 'MAR', Knife: 'AERO', Scissors: 'GEO'
  };
  var SHELLS = {
    GEO:  { code: 'GEO',  name: 'Geological', tools: ['Maze', 'Scissors'] },
    MAR:  { code: 'MAR',  name: 'Maritime',   tools: ['Puzzle', 'Envelope', 'Stick'] },
    AERO: { code: 'AERO', name: 'Aerospace',  tools: ['Hammer', 'Knife'] }
  };
  var VOWEL_ORDER = { a: 1, e: 2, i: 3, o: 4, u: 5 };
  var ASH_PUNCT = '+-*/^%()<>,.:;!?'; // ash-radian PUNCT, verbatim

  // char -> [name, role, signal, extra flags]
  // role is the primary grammatical function; flags mark terminators etc.
  var PUNCT_DEFS = {
    '!':  ['exclamation mark', 'exclamation', 'emphatic', { terminator: true }],
    '"':  ['double quotation mark', 'quote', 'attribution', { paired: true }],
    '#':  ['number sign', 'symbol', 'number_or_tag', {}],
    '$':  ['dollar sign', 'symbol', 'currency', {}],
    '%':  ['percent sign', 'operator', 'percent', {}],
    '&':  ['ampersand', 'conjunction-symbol', 'join', {}],
    "'":  ['apostrophe', 'apostrophe-contraction', 'contraction_or_possessive', {}],
    '(':  ['left parenthesis', 'bracket-open', 'group_open', { paired: true }],
    ')':  ['right parenthesis', 'bracket-close', 'group_close', { paired: true }],
    '*':  ['asterisk', 'operator', 'multiply_or_note', {}],
    '+':  ['plus sign', 'operator', 'add', {}],
    ',':  ['comma', 'clause-separator', 'clause_link', {}],
    '-':  ['hyphen-minus', 'hyphen', 'aside_interject', {}],
    '.':  ['full stop', 'sentence-terminator', 'declarative_end', { terminator: true }],
    '/':  ['slash', 'separator', 'alternative_or_divide', {}],
    ':':  ['colon', 'clause-separator', 'elaboration', {}],
    ';':  ['semicolon', 'clause-separator', 'compound_join', {}],
    '<':  ['less-than sign', 'operator', 'relation_less', {}],
    '=':  ['equals sign', 'operator', 'equality', {}],
    '>':  ['greater-than sign', 'operator', 'relation_greater', {}],
    '?':  ['question mark', 'question', 'interrogative', { terminator: true }],
    '@':  ['at sign', 'symbol', 'address_or_mention', {}],
    '[':  ['left square bracket', 'bracket-open', 'group_open', { paired: true }],
    '\\': ['backslash', 'separator', 'escape_or_path', {}],
    ']':  ['right square bracket', 'bracket-close', 'group_close', { paired: true }],
    '^':  ['caret', 'operator', 'exponent_or_caret', {}],
    '_':  ['underscore', 'word-joiner', 'join', {}],
    '`':  ['backtick', 'quote', 'code_or_quote', { paired: true }],
    '{':  ['left curly bracket', 'bracket-open', 'group_open', { paired: true }],
    '|':  ['vertical bar', 'separator', 'alternative', {}],
    '}':  ['right curly bracket', 'bracket-close', 'group_close', { paired: true }],
    '~':  ['tilde', 'symbol', 'approximation', {}],
    '...': ['ellipsis', 'ellipsis', 'trailing_thought', { multiChar: true }]
  };

  var DIGIT_NAMES = ['zero', 'one', 'two', 'three', 'four',
                     'five', 'six', 'seven', 'eight', 'nine'];
  // dictionary consonants.by_class (single letters; digraphs live in RULES)
  var CONSONANT_CLASS = {};
  [['stops', 'pbtdkgcq', 'Hammer'], ['fricatives', 'fvszh', 'Knife'],
   ['nasals', 'mn', 'Envelope'], ['liquids', 'lr', 'Stick'],
   ['affricates', 'jx', 'Scissors'], ['approximants', 'wy', 'Maze']
  ].forEach(function (row) {
    row[1].split('').forEach(function (ch) {
      CONSONANT_CLASS[ch] = { consonantClass: row[0], tool: row[2] };
    });
  });
  var VOWEL_TOOL = { a: ['Maze', 'Hammer'], e: ['Puzzle', null], i: ['Stick', 'Knife'],
                     o: ['Envelope', null], u: ['Scissors', null] };
  var SPACE_DEFS = {
    ' ':  ['space', 'word-separator'],
    '\t': ['tab', 'word-separator'],
    '\n': ['line feed', 'line-break'],
    '\r': ['carriage return', 'line-break'],
    '\v': ['vertical tab', 'word-separator'],
    '\f': ['form feed', 'page-break']
  };

  function charEntry(ch) {
    var cp = ch.codePointAt(0), lower = ch.toLowerCase(), e;
    if (Object.prototype.hasOwnProperty.call(VOWEL_ORDER, lower) && /^[a-z]$/i.test(ch)) {
      e = { char: ch, codePoint: cp, 'class': 'vowel',
            name: (ch === lower ? 'lowercase' : 'uppercase') + ' vowel ' + ch,
            role: 'vowel', case: ch === lower ? 'lower' : 'upper',
            vowelOrder: VOWEL_ORDER[lower],
            tool: VOWEL_TOOL[lower][0], altTool: VOWEL_TOOL[lower][1],
            seedTool: 'Envelope' };
    } else if (/^[a-z]$/i.test(ch)) {
      var cc = CONSONANT_CLASS[lower];
      e = { char: ch, codePoint: cp, 'class': 'consonant',
            name: (ch === lower ? 'lowercase' : 'uppercase') + ' consonant ' + ch,
            role: 'consonant', case: ch === lower ? 'lower' : 'upper',
            consonantClass: cc.consonantClass, vowelOrder: 0,
            tool: cc.tool, altTool: null, seedTool: 'Envelope' };
    } else if (/^[0-9]$/.test(ch)) {
      e = { char: ch, codePoint: cp, 'class': 'digit',
            name: 'digit ' + DIGIT_NAMES[+ch], role: 'digit', value: +ch,
            word: DIGIT_NAMES[+ch], tool: 'Maze', altTool: null, seedTool: 'Maze' };
    } else if (Object.prototype.hasOwnProperty.call(SPACE_DEFS, ch)) {
      e = { char: ch, codePoint: cp, 'class': 'space',
            name: SPACE_DEFS[ch][0], role: SPACE_DEFS[ch][1],
            tool: 'Envelope', altTool: null, seedTool: 'Envelope' };
    } else if (Object.prototype.hasOwnProperty.call(PUNCT_DEFS, ch)) {
      var d = PUNCT_DEFS[ch];
      e = { char: ch, codePoint: cp, 'class': 'punctuation', name: d[0],
            role: d[1], signal: d[2], terminator: !!d[3].terminator,
            paired: !!d[3].paired,
            inAshPunct: ASH_PUNCT.indexOf(ch) >= 0,
            tool: 'Maze', altTool: null, seedTool: 'Maze' };
    } else { // non-ASCII / control: never throw, classify by shape
      var isLetter = /\p{L}/u.test(ch), isDigit = /\p{N}/u.test(ch), isSpace = /\s/.test(ch);
      e = { char: ch, codePoint: cp,
            'class': isSpace ? 'space' : isDigit ? 'digit' : isLetter ? 'consonant' : 'punctuation',
            name: 'unicode character U+' + cp.toString(16).toUpperCase(),
            role: isSpace ? 'word-separator' : isDigit ? 'digit' : isLetter ? 'letter' : 'symbol',
            tool: 'Envelope', altTool: null, seedTool: 'Envelope' };
    }
    e.shell = TOOL_SHELL[e.tool];
    return e;
  }

  // Every ASCII letter (both cases), digit, punctuation mark and whitespace.
  var CHARACTERS = {};
  (function buildCharacters() {
    var all = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' +
              '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~' + ' \t\n\r\v\f';
    all.split('').forEach(function (ch) { CHARACTERS[ch] = charEntry(ch); });
  })();

  var PUNCTUATION = {};
  Object.keys(PUNCT_DEFS).forEach(function (ch) {
    var d = PUNCT_DEFS[ch];
    PUNCTUATION[ch] = {
      char: ch, name: d[0], role: d[1], signal: d[2],
      terminator: !!d[3].terminator, paired: !!d[3].paired,
      multiChar: !!d[3].multiChar,
      inAshPunct: ch.length === 1 && ASH_PUNCT.indexOf(ch) >= 0,
      tool: 'Maze', shell: TOOL_SHELL.Maze
    };
  });

  /* Closed-class sets: engine GR verbatim ('am' added to auxiliaries). */
  var CLOSED_CLASS = {
    articles: ['a', 'an', 'the'],
    pronouns: ['i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
               'my', 'your', 'his', 'its', 'our', 'their', 'mine', 'yours', 'hers', 'ours',
               'theirs', 'myself', 'yourself', 'himself', 'herself', 'itself',
               'ourselves', 'themselves', 'who', 'whom', 'whose', 'which',
               'that', 'this', 'these', 'those'],
    prepositions: ['in', 'on', 'at', 'by', 'for', 'to', 'of', 'with', 'from', 'about', 'above',
                   'below', 'between', 'through', 'during', 'before', 'after', 'against',
                   'along', 'among', 'around', 'behind', 'beside', 'beyond', 'inside',
                   'outside', 'over', 'under', 'until', 'upon', 'within', 'without',
                   'into', 'onto', 'off', 'out', 'up', 'down', 'near', 'across', 'toward', 'towards'],
    conjunctions: ['and', 'or', 'but', 'nor', 'for', 'yet', 'so', 'although', 'because',
                   'since', 'unless', 'while', 'whereas', 'whether', 'if', 'than', 'as',
                   'both', 'either', 'neither', 'though'],
    auxiliaries: ['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
                  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'may', 'might',
                  'must', 'can', 'could', 'need', 'ought', 'going'],
    determiners: ['all', 'any', 'both', 'each', 'every', 'few', 'many', 'more', 'most',
                  'much', 'no', 'other', 'several', 'some', 'such', 'enough', 'little', 'less', 'least'],
    negation: ['not', 'no', 'never', 'neither', 'nor', 'nobody', 'nothing',
               'nowhere', 'none', 'hardly', 'barely', 'scarcely'],
    interrogatives: ['who', 'what', 'where', 'when', 'why', 'how', 'which', 'whose', 'whom']
  };
  var SETS = {};
  Object.keys(CLOSED_CLASS).forEach(function (k) { SETS[k] = new Set(CLOSED_CLASS[k]); });

  var SUFFIX_POS = { // engine GR *_SFX verbatim
    noun: ['tion', 'sion', 'ness', 'ment', 'ity', 'ence', 'ance', 'er', 'or', 'ist',
           'ism', 'age', 'ship', 'hood', 'dom', 'ture', 'ure', 'ology', 'cy', 'ry'],
    verb: ['ing', 'ed', 'ize', 'ise', 'ify', 'ate', 'en', 'fy'],
    adjective: ['ful', 'less', 'ous', 'ive', 'al', 'ic', 'ical', 'able', 'ible', 'ant',
                'ent', 'ary', 'ory', 'ish', 'some', 'esque'],
    adverb: ['ly', 'ward', 'wards', 'wise']
  };

  var TEMPLATES = { // engine GR.TEMPLATES verbatim
    question_what: '[SUBJ] [COP] [DEF].', question_how: '[ACTION] by [PROCESS].',
    question_why: '[SUBJ] [VB] because [CAUSE].', question_when: '[SUBJ] [TENSE_MARK] [TIME].',
    question_where: '[SUBJ] [COP] [LOC].', question_who: '[AGENT] [VP] [OBJ].',
    question_yn: '[MODAL], [SUBJ] [VP].', statement_pos: '[SUBJ] [VP] [OBJ_OR_COMP].',
    statement_neg: '[SUBJ] [NEG_AUX] [VB_BASE] [OBJ_OR_COMP].',
    command_do: 'Understood. [SUBJ] [VP] [MOD].', command_tell: '[SUBJ]: [EXPLANATION].',
    exclamation: 'Noted. [SUBJ] [VP] [MOD].', compound: '[CLAUSE1], [CONJ], [CLAUSE2].',
    'default': '[SUBJ] [VP] [COMP].'
  };

  var NUMBER_WORDS = { // engine NUMBER_WORDS, with values; ordinals flagged
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
    nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
    sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
    forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
    hundred: 100, thousand: 1000, million: 1000000, billion: 1000000000, trillion: 1000000000000,
    first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7,
    eighth: 8, ninth: 9, tenth: 10
  };
  var ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth',
                  'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

  var CONTRACTIONS = {
    "i'm": 'I am', "i've": 'I have', "i'll": 'I will', "i'd": 'I would',
    "you're": 'you are', "you've": 'you have', "you'll": 'you will', "you'd": 'you would',
    "he's": 'he is', "she's": 'she is', "it's": 'it is', "we're": 'we are',
    "we've": 'we have', "we'll": 'we will', "we'd": 'we would',
    "they're": 'they are', "they've": 'they have', "they'll": 'they will', "they'd": 'they would',
    "that's": 'that is', "there's": 'there is', "here's": 'here is', "what's": 'what is',
    "who's": 'who is', "where's": 'where is', "when's": 'when is', "why's": 'why is',
    "how's": 'how is', "let's": 'let us',
    "isn't": 'is not', "aren't": 'are not', "wasn't": 'was not', "weren't": 'were not',
    "haven't": 'have not', "hasn't": 'has not', "hadn't": 'had not',
    "don't": 'do not', "doesn't": 'does not', "didn't": 'did not',
    "won't": 'will not', "wouldn't": 'would not', "can't": 'cannot', "couldn't": 'could not',
    "shouldn't": 'should not', "mustn't": 'must not', "shan't": 'shall not',
    "ain't": 'is not', "y'all": 'you all', "gonna": 'going to', "wanna": 'want to',
    "gotta": 'have got to', "kinda": 'kind of'
  };

  var FILLERS = ['um', 'uh', 'erm', 'er', 'hmm', 'mm', 'mhm', 'uh-huh'];
  var ABBREVIATIONS = ['mr', 'mrs', 'ms', 'dr', 'st', 'jr', 'sr', 'prof', 'etc', 'vs', 'approx'];

  var RULES = {
    system: 'LEATR reflexive shell system (static reference, not weighted ML)',
    tools: TOOLS.slice(),
    toolShell: clone(TOOL_SHELL),
    shells: clone(SHELLS),
    ashPunct: ASH_PUNCT,
    vowelOrder: clone(VOWEL_ORDER),
    vowels: ['a', 'e', 'i', 'o', 'u'],
    consonantClasses: { // grammar-dictionary.json consonants.by_class verbatim
      stops: ['p', 'b', 't', 'd', 'k', 'g'], fricatives: ['f', 'v', 's', 'z', 'sh', 'zh', 'h', 'th'],
      nasals: ['m', 'n', 'ng'], liquids: ['l', 'r'], affricates: ['ch', 'j'],
      approximants: ['w', 'y']
    },
    closedClass: clone(CLOSED_CLASS),
    suffixPos: clone(SUFFIX_POS),
    templates: clone(TEMPLATES),
    numberWords: clone(NUMBER_WORDS),
    ordinals: ORDINALS.slice(),
    contractions: clone(CONTRACTIONS),
    fillers: FILLERS.slice(),
    sequence: {
      capitalization: [
        'Capitalize the first word of a sentence.',
        'Capitalize the pronoun I and proper nouns anywhere in a sentence.',
        'Do not capitalize common nouns, verbs or adjectives mid-sentence.',
        'A lowercase sentence start with no terminal punctuation is read as a voice transcript, not an error.'
      ],
      sentenceStructure: 'English declarative order is Subject-Verb-Object (SVO): ' +
        '[determiner adjective* noun] subject, then [auxiliary* negation? main-verb] predicate, ' +
        'then object/complement, then prepositional and adverbial modifiers.',
      patterns: [
        'determiner before adjective before noun (the big ball)',
        'auxiliary before main verb (is running, has eaten, will go)',
        'negation after the first auxiliary (is not ready, do not go)',
        'adverb after the verb or before an adjective (runs quickly, very big)',
        'preposition before its noun phrase (in the morning, with her)'
      ],
      questionInversion: [
        'Yes/no question: move the first auxiliary before the subject (She is ready. -> Is she ready?).',
        'Wh-question: interrogative word first, then auxiliary, then subject, then main verb (What is she building?).',
        'With no auxiliary, insert do/does/did before the subject and use the base verb (Did she go?).',
        'A question with no question mark is still interrogative if it opens with an interrogative or an inverted auxiliary.'
      ],
      contractions: 'A contraction joins a pronoun/auxiliary or auxiliary/negation pair with an ' +
        'apostrophe; expand it before assigning subject/predicate (don\'t -> do not, it\'s -> it is). ' +
        'A trailing \'s on a noun is possessive, not a contraction.',
      numberWords: 'Number words (one, twenty, first) and digit forms (1, 20, 1st) both fill the ' +
        'quantity slot before a noun; hyphenated compounds (twenty-one) count as one number.',
      punctuationSpacing: 'No space before . , ; : ? ! ; one space after. Quotes and brackets ' +
        'hug the words they enclose. An ellipsis (...) marks trailing or omitted speech.'
    }
  };

  deepFreeze(CHARACTERS); deepFreeze(PUNCTUATION); deepFreeze(RULES);

  /* ------------------------------------------------------------------ */
  /* allocate(): deterministic annotation of one prompt                  */
  /* ------------------------------------------------------------------ */

  // Small open-class verb lexicon so SVO extraction works on plain prompts;
  // suffix rules cover the rest. Irregular past forms included.
  var VERBS = new Set(('be am is are was were been being have has had do does did go went gone ' +
    'make made take took taken see saw seen know knew known get got give gave given find found ' +
    'tell told become became leave left feel felt put bring brought begin began keep kept hold held ' +
    'write wrote written stand stood hear heard let mean meant set meet met run ran pay paid sit sat ' +
    'speak spoke spoken lie lay lead led read grow grew lose lost fall fell send sent build built ' +
    'understand understood draw drew break broke spend spent cut rise rose drive drove buy bought ' +
    'wear wore choose chose eat ate throw threw catch caught deal dealt fight fought teach taught ' +
    'win won forget forgot sing sang fly flew like love want need look use work play live move try ' +
    'ask help talk walk call open close start stop show turn change follow create speak listen watch ' +
    'wait hope wish think thought believe remember happen stay reach kill remain suggest raise pass ' +
    'sell require report decide pull return explain carry develop receive agree support hit produce ' +
    'cover catch draw choose cause point listen produce eat cover catch draw choose').split(' '));
  var IMPERATIVE_STARTERS = new Set(['open', 'close', 'tell', 'show', 'make', 'build', 'give',
    'take', 'write', 'draw', 'create', 'find', 'list', 'explain', 'describe', 'check', 'look',
    'turn', 'start', 'stop', 'add', 'remove', 'send', 'read', 'play', 'run', 'help', 'name']);
  var ADJECTIVES = new Set(('big small good bad new old great happy sad ready sure right wrong ' +
    'long short high low young large little own other same able red blue green black white').split(' '));
  var SUFFIX_EXCEPTIONS = new Set(['king', 'thing', 'ring', 'string', 'during', 'family',
    'only', 'early', 'likely', 'apply', 'reply', 'water', 'paper', 'number', 'letter',
    'morning', 'evening', 'something', 'anything', 'nothing', 'then', 'when', 'often',
    'children', 'women', 'men', 'listen', 'happen']);
  var INTERJECTIONS = new Set(['wow', 'oh', 'ah', 'yes', 'yeah', 'yep', 'nope', 'hey', 'hi', 'hello']);
  var PAST_IRREGULAR = new Set(('went made took saw knew got gave found told became left felt ' +
    'brought began kept held wrote stood heard meant met ran paid sat spoke lay led grew lost ' +
    'fell sent built understood drew broke spent rose drove bought wore chose ate threw caught ' +
    'dealt fought taught won forgot sang flew thought was were had did').split(' '));

  function suffixPos(w) {
    if (w.length < 4 || SUFFIX_EXCEPTIONS.has(w)) return null;
    var order = ['adverb', 'noun', 'verb', 'adjective'], best = null;
    order.forEach(function (pos) {
      SUFFIX_POS[pos].forEach(function (sfx) {
        if (w.length > sfx.length + 1 && w.slice(-sfx.length) === sfx &&
            (!best || sfx.length > best.sfx.length)) best = { pos: pos, sfx: sfx };
      });
    });
    return best ? best.pos : null;
  }

  function expandContraction(lower) {
    if (Object.prototype.hasOwnProperty.call(CONTRACTIONS, lower)) return CONTRACTIONS[lower];
    if (/n't$/.test(lower)) return lower.slice(0, -3) + ' not';
    if (/'re$/.test(lower)) return lower.slice(0, -3) + ' are';
    if (/'ve$/.test(lower)) return lower.slice(0, -3) + ' have';
    if (/'ll$/.test(lower)) return lower.slice(0, -3) + ' will';
    if (/'d$/.test(lower)) return lower.slice(0, -2) + ' would';
    return null; // trailing 's on an unknown stem: possessive, leave alone
  }

  function classifyWord(text, isFirstWord) {
    var w = text.toLowerCase();
    var expanded = expandContraction(w);
    if (expanded) return { pos: 'contraction', role: 'contraction', expanded: expanded };
    if (FILLERS.indexOf(w) >= 0) return { pos: 'filler', role: 'filler' };
    if (INTERJECTIONS.has(w)) return { pos: 'interjection', role: 'interjection' };
    if (w === 'maybe' || w === 'perhaps') return { pos: 'adverb', role: 'modifier' };
    if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, w))
      return { pos: 'number', role: 'quantity', value: NUMBER_WORDS[w],
               ordinal: ORDINALS.indexOf(w) >= 0 };
    if (/^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-/.test(w)) {
      var parts = w.split('-');
      if (NUMBER_WORDS[parts[1]] != null)
        return { pos: 'number', role: 'quantity', value: NUMBER_WORDS[parts[0]] + NUMBER_WORDS[parts[1]] };
    }
    // Closed class, most specific first; interrogatives win at sentence start.
    if (isFirstWord && SETS.interrogatives.has(w)) return { pos: 'interrogative', role: 'question-word' };
    if (SETS.articles.has(w)) return { pos: 'article', role: 'determiner' };
    if (SETS.negation.has(w) && w !== 'no') return { pos: 'negation', role: 'deny' };
    if (SETS.auxiliaries.has(w)) return { pos: 'auxiliary', role: 'tense' };
    if (SETS.pronouns.has(w)) return { pos: 'pronoun', role: 'person' };
    if (SETS.interrogatives.has(w)) return { pos: 'interrogative', role: 'question-word' };
    if (SETS.conjunctions.has(w)) return { pos: 'conjunction', role: 'join' };
    if (SETS.prepositions.has(w)) return { pos: 'preposition', role: 'link' };
    if (SETS.determiners.has(w) || w === 'no') return { pos: 'determiner', role: 'determiner' };
    if (VERBS.has(w)) return { pos: 'verb', role: 'action' };
    if (/(s|es)$/.test(w) && VERBS.has(w.replace(/e?s$/, ''))) return { pos: 'verb', role: 'action' };
    if (ADJECTIVES.has(w)) return { pos: 'adjective', role: 'modifier' };
    var sp = suffixPos(w);
    if (sp) return { pos: sp, role: sp === 'verb' ? 'action' : sp === 'noun' ? 'content' : 'modifier' };
    if (/^[A-Z]/.test(text) && !isFirstWord) return { pos: 'proper-noun', role: 'content' };
    return { pos: 'noun', role: 'content' };
  }

  var TOKEN_RE = /(\.\.\.|…)|(\d[\d,]*(?:\.\d+)?(?:st|nd|rd|th)?|\.\d+)|([A-Za-z]+(?:'[A-Za-z]+)?(?:-[A-Za-z]+(?:'[A-Za-z]+)?)*)|([?!]+|--+)|(\p{L}+)|(\S)/uy;

  function tokenize(input) {
    var tokens = [], i = 0, firstWordSeen = false;
    while (i < input.length) {
      if (/\s/.test(input[i])) { i++; continue; }
      TOKEN_RE.lastIndex = i;
      var m = TOKEN_RE.exec(input);
      if (!m) { i++; continue; }
      var text = m[0], start = i, end = i + text.length, t;
      if (m[2] != null) {
        var ordinal = /(st|nd|rd|th)$/.test(text);
        t = { text: text, start: start, end: end, type: 'number', pos: 'number',
              role: 'quantity', value: parseFloat(text.replace(/,/g, '')), ordinal: ordinal };
      } else if (m[3] != null || m[5] != null) {
        var c = classifyWord(text, !firstWordSeen);
        firstWordSeen = true;
        t = { text: text, start: start, end: end, type: 'word', pos: c.pos, role: c.role };
        if (c.expanded) t.expanded = c.expanded;
        if (c.value != null) t.value = c.value;
        if (c.ordinal) t.ordinal = true;
      } else {
        var key = text === '…' ? '...' : /^[?!]+$/.test(text) ? text[0]
                : /^--+$/.test(text) ? '-' : text;
        var p = PUNCTUATION[key];
        t = { text: text, start: start, end: end, type: 'punctuation', pos: 'punctuation',
              role: p ? p.role : 'symbol' };
        if (/^[.!?]$/.test(text) || /^[?!]+$/.test(text)) t.terminator = true;
      }
      if (t.type === 'punctuation' && t.terminator) firstWordSeen = false;
      var prevTok = tokens[tokens.length - 1];
      if (prevTok && prevTok.type === 'punctuation' &&
          (prevTok.text === ',' || prevTok.text === ';')) t.precededByComma = true;
      t.index = tokens.length;
      t.grammaticalRole = t.role;
      tokens.push(t);
      i = end;
    }
    return tokens;
  }

  function isVerbish(t) {
    return t.type === 'word' && (t.pos === 'verb' || t.pos === 'auxiliary' ||
      (t.pos === 'contraction' && /\b(am|is|are|was|were|have|has|had|do|does|did|will|would|can|could|shall|should|must|may|might|not)\b/.test(t.expanded || '')));
  }
  function phrase(toks) {
    return toks.length ? toks.map(function (t) { return t.text; }).join(' ') : null;
  }

  // Split tokens into sentences on . ? ! clusters; abbreviations, initials
  // and decimals do not split. Ellipsis ends a sentence only at the end or
  // before a capitalized word. No terminator at all -> one sentence.
  function splitSentences(input, tokens) {
    var sentences = [], cur = [];
    function flush(terminator) {
      var words = cur.filter(function (t) { return t.type !== 'punctuation'; });
      if (!words.length) { cur = []; return; }
      sentences.push({ tokens: cur.slice(), terminator: terminator || null,
        text: input.slice(cur[0].start, cur[cur.length - 1].end).trim() });
      cur = [];
    }
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      cur.push(t);
      if (t.type !== 'punctuation') continue;
      var next = tokens[i + 1];
      if (t.text === '...' || t.text === '…') {
        if (!next || /^[A-Z]/.test(next.text)) flush('...');
        continue;
      }
      if (!t.terminator) continue;
      if (t.text === '.') {
        var prev = tokens[i - 1];
        if (prev && prev.type === 'word' &&
            (ABBREVIATIONS.indexOf(prev.text.toLowerCase()) >= 0 || /^[A-Z]$/.test(prev.text)))
          continue;
      }
      // swallow closing quotes/brackets into this sentence
      while (next && next.type === 'punctuation' && /^["')\]}]$/.test(next.text)) {
        cur.push(next); i++; next = tokens[i + 1];
      }
      flush(t.text);
    }
    flush(null);
    return sentences;
  }

  function analyzeSentence(s) {
    var words = s.tokens.filter(function (t) { return t.type !== 'punctuation' && t.pos !== 'filler' && t.pos !== 'interjection'; });
    var lower = words.map(function (t) { return t.text.toLowerCase(); });
    var type, mood = 'declarative';
    var startsInterrogative = words.length && SETS.interrogatives.has(lower[0]);
    var inverted = words.length > 1 && words[0].pos === 'auxiliary' &&
                   (words[1].pos === 'pronoun' || words[1].pos === 'noun' || words[1].pos === 'article');
    var hasVerb = words.some(isVerbish);
    if (s.terminator && s.terminator.indexOf('?') >= 0) type = 'interrogative';
    else if (s.terminator && s.terminator.indexOf('!') >= 0) type = 'exclamatory';
    else if (startsInterrogative && hasVerb) type = 'interrogative';
    else if (inverted && !s.terminator) type = 'interrogative';
    else if (!hasVerb) type = 'fragment';
    else type = 'declarative';
    if (type === 'interrogative') mood = 'interrogative';
    if (type === 'exclamatory') mood = 'exclamatory';

    var subject = null, predicate = null, object = null, impliedSubject = null;
    var body = words.slice();
    // Leading adverbial prepositional phrase up to a comma: analyze the rest.
    if (body.length > 2 && body[0].pos === 'preposition') {
      var commaAt = s.tokens.findIndex(function (t) { return t.text === ','; });
      if (commaAt > 0) {
        var after = s.tokens.slice(commaAt + 1)
          .filter(function (t) { return t.type !== 'punctuation' && t.pos !== 'filler'; });
        if (after.some(isVerbish)) body = after;
      }
    }
    var imperative = type === 'declarative' && body.length &&
      (IMPERATIVE_STARTERS.has(lower[words.indexOf(body[0])] || body[0].text.toLowerCase()) ||
       (body[0].text.toLowerCase() === 'please' && body[1] && body[1].pos === 'verb')) &&
      !(body[1] && body[1].pos === 'auxiliary');
    if (imperative) mood = 'imperative';

    if (type === 'interrogative') {
      var rest = startsInterrogative ? body.slice(1) : body.slice();
      var auxAt = rest.findIndex(function (t) { return t.pos === 'auxiliary' || t.pos === 'contraction'; });
      if (auxAt >= 0 && rest[auxAt + 1]) {
        var subjEnd = auxAt + 1;
        // subject = pronoun, or determiner? adjective* noun
        if (rest[subjEnd].pos !== 'pronoun') {
          while (subjEnd < rest.length &&
                 ['article', 'determiner', 'adjective', 'number'].indexOf(rest[subjEnd].pos) >= 0) subjEnd++;
          if (subjEnd < rest.length) subjEnd++; // the noun itself
        } else subjEnd++;
        var subjToks = rest.slice(auxAt + 1, subjEnd);
        var predToks = [rest[auxAt]].concat(rest.slice(subjEnd).filter(isVerbish).slice(0, 2));
        var objToks = rest.slice(subjEnd).filter(function (t) { return predToks.indexOf(t) < 0; });
        subject = phrase(subjToks); predicate = phrase(predToks);
        object = phrase(trimObject(objToks));
        markRoles(subjToks, 'subject'); markRoles(predToks, 'predicate'); markRoles(trimObject(objToks), 'object');
      }
    } else if (imperative) {
      impliedSubject = 'you';
      var vAt = body[0].text.toLowerCase() === 'please' ? 1 : 0;
      predicate = body[vAt].text;
      markRoles([body[vAt]], 'predicate');
      var oToks = trimObject(body.slice(vAt + 1));
      object = phrase(oToks); markRoles(oToks, 'object');
    } else if (hasVerb) {
      var pAt = -1;
      for (var i = 0; i < body.length; i++) {
        if (!isVerbish(body[i])) continue;
        var prev = body[i - 1];
        if (prev && (prev.pos === 'article' || prev.pos === 'determiner') &&
            body[i].pos === 'verb') continue; // "the run is..." noun use
        pAt = i; break;
      }
      if (pAt >= 0) {
        var subj = body.slice(0, pAt).filter(function (t) {
          return t.pos !== 'conjunction' && t.pos !== 'adverb'; });
        var pEnd = pAt;
        while (pEnd < body.length &&
               (isVerbish(body[pEnd]) || body[pEnd].pos === 'negation' ||
                (body[pEnd].pos === 'adverb' && pEnd === pAt + 1))) pEnd++;
        var pred = body.slice(pAt, pEnd);
        var afterPred = body.slice(pEnd);
        if (afterPred.length && afterPred[0].pos === 'preposition' &&
            pred[pred.length - 1].pos === 'verb' && afterPred.length > 1 &&
            ['pronoun', 'article', 'determiner', 'noun', 'proper-noun'].indexOf(afterPred[1].pos) >= 0) {
          pred = pred.concat(afterPred[0]); afterPred = afterPred.slice(1);
        }
        var obj = trimObject(afterPred);
        subject = phrase(subj); predicate = phrase(pred); object = phrase(obj);
        markRoles(subj, 'subject'); markRoles(pred, 'predicate'); markRoles(obj, 'object');
      }
    } else if (words.length) { // fragment: leading noun phrase, if any
      var np = [];
      for (var j = 0; j < words.length; j++) {
        if (['article', 'determiner', 'adjective', 'number', 'noun', 'proper-noun', 'pronoun']
            .indexOf(words[j].pos) < 0) break;
        np.push(words[j]);
        if (words[j].pos === 'noun' || words[j].pos === 'proper-noun' || words[j].pos === 'pronoun') break;
      }
      subject = phrase(np); markRoles(np, 'subject');
    }
    return { type: type, mood: mood, subject: subject, predicate: predicate,
             object: object, impliedSubject: impliedSubject, hasVerb: hasVerb,
             startsInterrogative: startsInterrogative, wordCount: words.length };
  }
  function trimObject(toks) {
    var out = [];
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (out.length && t.precededByComma) break;
      if (t.pos === 'conjunction' || t.pos === 'interrogative') break;
      if (out.length && t.pos === 'preposition') break;
      if (!out.length && t.pos === 'adverb') continue;
      out.push(t);
    }
    return out;
  }
  function markRoles(toks, role) { toks.forEach(function (t) { t.role = role; }); }

  function intentOf(s, a) {
    var first = s.tokens.filter(function (t) { return t.type === 'word'; })[0];
    var w = first ? first.text.toLowerCase() : '';
    if (['hi', 'hello', 'hey', 'howdy'].indexOf(w) >= 0 && a.wordCount <= 4) return 'greeting';
    if (['bye', 'goodbye'].indexOf(w) >= 0) return 'farewell';
    if (a.type === 'interrogative')
      return SETS.interrogatives.has(w) ? 'question_' + w : 'question_yn';
    if (a.mood === 'imperative') return w === 'tell' || w === 'explain' || w === 'describe'
      ? 'command_tell' : 'command_do';
    if (a.type === 'exclamatory') return 'exclamation';
    if (a.type === 'fragment') return 'fragment';
    var negated = s.tokens.some(function (t) {
      return t.pos === 'negation' || /\bnot\b/.test(t.expanded || ''); });
    return negated ? 'statement_neg' : 'statement_pos';
  }

  function tenseHints(tokens) {
    var hints = [], words = tokens.filter(function (t) { return t.type === 'word'; });
    var text = ' ' + words.map(function (t) {
      return (t.expanded || t.text).toLowerCase(); }).join(' ') + ' ';
    function add(h) { if (hints.indexOf(h) < 0) hints.push(h); }
    if (/\b(will|shall)\b/.test(text) || /\bgoing to\b/.test(text)) add('future');
    if (/\b(would|could|might)\b/.test(text)) add('conditional');
    if (/\b(was|were)\b/.test(text) && /\b\w+ing\b/.test(text)) add('past-continuous');
    else if (/\b(was|were|had|did)\b/.test(text) ||
             words.some(function (t) { return t.pos === 'verb' &&
               (/ed$/.test(t.text.toLowerCase()) || PAST_IRREGULAR.has(t.text.toLowerCase())); }))
      add('past');
    if (/\b(am|is|are)\b/.test(text) && /\b\w+ing\b/.test(text)) add('present-continuous');
    if (/\b(has|have)\b/.test(text) && /\b\w+(ed|en)\b/.test(text)) add('present-perfect');
    if (!hints.length && words.some(isVerbish)) add('present');
    return hints;
  }

  function allocate(prompt) {
    var input = prompt == null ? '' : String(prompt);

    var characters = [];
    for (var i = 0; i < input.length;) {
      var ch = String.fromCodePoint(input.codePointAt(i));
      var e = CHARACTERS[ch] || charEntry(ch);
      characters.push({ index: i, char: ch, codePoint: e.codePoint, 'class': e['class'],
        name: e.name, role: e.role, tool: e.tool, shell: e.shell,
        seedTool: e.seedTool, vowelOrder: e.vowelOrder || 0 });
      i += ch.length;
    }

    var tokens = tokenize(input);
    var rawSentences = splitSentences(input, tokens);
    var sentences = rawSentences.map(function (s, idx) {
      var a = analyzeSentence(s);
      return { index: idx, text: s.text, type: a.type, mood: a.mood,
               terminator: s.terminator, subject: a.subject, predicate: a.predicate,
               object: a.object, complement: a.object, impliedSubject: a.impliedSubject,
               intent: intentOf(s, a) };
    });

    var punctuation = [];
    tokens.forEach(function (t) {
      if (t.type !== 'punctuation') return;
      // Expand clusters / ellipsis into one entry per mark position, except
      // ellipsis which is a single mark.
      if (t.text === '...' || t.text === '…') {
        punctuation.push({ index: t.start, char: '...', role: 'ellipsis',
                           name: 'ellipsis', tool: 'Maze', shell: 'GEO', terminator: false });
      } else {
        t.text.split('').forEach(function (ch, k) {
          var p = PUNCTUATION[ch];
          punctuation.push({ index: t.start + k, char: ch,
            role: p ? p.role : 'symbol', name: p ? p.name : 'symbol',
            tool: 'Maze', shell: 'GEO', terminator: !!(p && p.terminator) });
        });
      }
    });

    var wordTokens = tokens.filter(function (t) { return t.type !== 'punctuation'; });
    var firstWord = wordTokens[0];
    var letters = input.replace(/[^A-Za-z]/g, '');
    var startsCapitalized = !!(firstWord && /^[A-Z]/.test(firstWord.text));
    var terminal = sentences.length ? sentences[sentences.length - 1].terminator : null;
    var fillers = tokens.filter(function (t) { return t.pos === 'filler'; })
                        .map(function (t) { return t.text.toLowerCase(); });
    var runOn = wordTokens.length > 25 && sentences.length <= 1;
    var voiceLikely = fillers.length > 0 ||
      (!terminal && !startsCapitalized && wordTokens.length >= 4);

    var contractions = tokens.filter(function (t) { return t.pos === 'contraction'; })
      .map(function (t) { return { text: t.text, expanded: t.expanded, start: t.start, end: t.end }; });
    var expandedText = input;
    contractions.slice().reverse().forEach(function (c) {
      var exp = c.expanded;
      if (/^[A-Z]/.test(c.text)) exp = exp.charAt(0).toUpperCase() + exp.slice(1);
      expandedText = expandedText.slice(0, c.start) + exp + expandedText.slice(c.end);
    });
    var hints = tenseHints(tokens);

    return {
      input: input,
      characters: characters,
      tokens: tokens,
      sentences: sentences,
      punctuation: punctuation,
      order: {
        characterCount: characters.length,
        tokenCount: tokens.length,
        wordCount: wordTokens.length,
        sentenceCount: sentences.length,
        punctuationCount: punctuation.length,
        punctuationDensity: input.length
          ? +(punctuation.length / input.length).toFixed(4) : 0,
        capitalization: {
          startsCapitalized: startsCapitalized,
          sentenceInitialCapitals: rawSentences.map(function (s) {
            var w = s.tokens.filter(function (t) { return t.type !== 'punctuation'; })[0];
            return !!(w && /^[A-Z]/.test(w.text));
          }),
          allCaps: letters.length > 1 && letters === letters.toUpperCase(),
          hasCapital: /[A-Z]/.test(input),
          style: !letters ? 'none'
            : letters === letters.toUpperCase() && letters.length > 1 ? 'uppercase'
            : startsCapitalized ? 'sentence' : 'lowercase'
        },
        terminalPunctuation: terminal,
        hasTerminalPunctuation: !!terminal,
        runOn: runOn
      },
      grammar: {
        intent: sentences.length ? sentences[0].intent : 'fragment',
        intents: sentences.map(function (s) { return s.intent; }),
        tense: hints[0] || null,
        tenseHints: hints,
        contractions: contractions,
        contractionsExpanded: contractions.map(function (c) {
          return { from: c.text, to: c.expanded }; }),
        expandedText: expandedText,
        negated: tokens.some(function (t) {
          return t.pos === 'negation' || /\bnot\b/.test(t.expanded || ''); }),
        interrogative: sentences.some(function (s) { return s.type === 'interrogative'; }),
        fillers: fillers,
        voiceTranscript: {
          likely: voiceLikely, fillers: fillers,
          missingPunctuation: punctuation.length === 0, runOn: runOn
        }
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* mergeIntoGrammarDict(): fill missing keys, never overwrite          */
  /* ------------------------------------------------------------------ */

  var DICT_VOWELS = {
    primary: ['a', 'e', 'i', 'o', 'u'],
    extended_en: ['ae', 'ai', 'ao', 'au', 'ea', 'ee', 'ei', 'eu', 'ia', 'ie',
                  'io', 'oa', 'oe', 'oi', 'oo', 'ou', 'ua', 'ue', 'ui', 'uo'],
    order: clone(VOWEL_ORDER),
    buoyancy_weight: { a: 1.0, e: 0.92, i: 0.84, o: 0.76, u: 0.68,
      note: 'Descending weight mirrors LEATR tool order - open vowels carry highest buoyancy' },
    emotional_resonance: {
      a: ['assertive', 'direct', 'grounding'], e: ['expressive', 'relational', 'aware'],
      i: ['introspective', 'precise', 'analytical'], o: ['open', 'communal', 'empathetic'],
      u: ['uncertain', 'searching', 'transitional'] }
  };
  var DICT_TOOL_AFFINITY = {
    stops: { tool: 'HAMMER', index: 4, reason: 'Impact / force phonetics' },
    fricatives: { tool: 'KNIFE', index: 6, reason: 'Cutting / dividing phonetics' },
    nasals: { tool: 'ENVELOPE', index: 3, reason: 'Containing / resonant phonetics' },
    liquids: { tool: 'STICK', index: 5, reason: 'Flow / extension phonetics' },
    affricates: { tool: 'SCISSORS', index: 7, reason: 'Dual-action phonetics' },
    approximants: { tool: 'MAZE', index: 1, reason: 'Orientation / pathway phonetics' }
  };
  var MARKER_IDS = { '.': 'P_PERIOD', '?': 'P_QUESTION', '!': 'P_EXCLAIM', ',': 'P_COMMA',
    ';': 'P_SEMI', ':': 'P_COLON', '...': 'P_ELLIPSIS', '-': 'P_DASH', '"': 'P_QUOTE',
    "'": 'P_APOSTROPHE', '(': 'P_PAREN_OPEN', ')': 'P_PAREN_CLOSE',
    '[': 'P_BRACKET_OPEN', ']': 'P_BRACKET_CLOSE', '{': 'P_BRACE_OPEN', '}': 'P_BRACE_CLOSE' };

  function fillMissing(target, defaults) {
    Object.keys(defaults).forEach(function (k) {
      var dv = defaults[k];
      if (target[k] === undefined) { target[k] = clone(dv); return; }
      if (Array.isArray(dv) && Array.isArray(target[k])) {
        dv.forEach(function (item) { if (target[k].indexOf(item) < 0) target[k].push(clone(item)); });
      } else if (dv && typeof dv === 'object' && target[k] && typeof target[k] === 'object' &&
                 !Array.isArray(target[k])) {
        fillMissing(target[k], dv);
      }
      // any existing scalar/array/object value is left exactly as found
    });
  }
  function ensureObject(parent, key) {
    if (parent[key] === undefined) parent[key] = {};
    return (parent[key] && typeof parent[key] === 'object' && !Array.isArray(parent[key]))
      ? parent[key] : null;
  }

  function mergeIntoGrammarDict(dict) {
    if (!dict || typeof dict !== 'object' || Array.isArray(dict)) dict = {};
    var vowels = ensureObject(dict, 'vowels');
    if (vowels) fillMissing(vowels, DICT_VOWELS);
    var consonants = ensureObject(dict, 'consonants');
    if (consonants) {
      var byClass = ensureObject(consonants, 'by_class');
      if (byClass) fillMissing(byClass, RULES.consonantClasses);
      var affinity = ensureObject(consonants, 'tool_affinity');
      if (affinity) fillMissing(affinity, DICT_TOOL_AFFINITY);
    }
    var punctuation = ensureObject(dict, 'punctuation');
    if (punctuation) {
      var markers = ensureObject(punctuation, 'markers');
      if (markers) {
        Object.keys(PUNCTUATION).forEach(function (ch) {
          if (markers[ch] !== undefined) return; // never overwrite
          var p = PUNCTUATION[ch];
          markers[ch] = {
            id: MARKER_IDS[ch] || ('P_' + p.name.toUpperCase().replace(/[^A-Z]+/g, '_')),
            signal: p.signal, emotion_bias: 'neutral', tool_trigger: 'MAZE'
          };
        });
      }
    }
    return dict;
  }

  /* ------------------------------------------------------------------ */
  /* API + self-mount                                                    */
  /* ------------------------------------------------------------------ */

  var api = {
    CHARACTERS: CHARACTERS,
    PUNCTUATION: PUNCTUATION,
    RULES: RULES,
    allocate: allocate,
    annotate: allocate,
    mergeIntoGrammarDict: mergeIntoGrammarDict
  };
  Object.freeze(api);

  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (root) {
    root.AutumnGrammarReference = api;
    // Poll briefly for the grammar engine and attach as .grammarReference.
    // Never throw if it is absent (or frozen); give up after ~5 seconds.
    var tries = 0;
    var timer = null;
    function tryMount() {
      try {
        var engine = root.AutumnGrammarEngine;
        if (engine && (typeof engine === 'object' || typeof engine === 'function')) {
          if (!engine.grammarReference) engine.grammarReference = api;
          if (timer) clearInterval(timer);
          return true;
        }
      } catch (e) { /* absent or frozen: stay silent */ }
      if (++tries >= 50 && timer) clearInterval(timer);
      return false;
    }
    if (!tryMount() && typeof setInterval !== 'undefined') timer = setInterval(tryMount, 100);
  }
})();
