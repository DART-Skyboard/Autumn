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
    spelling: {
      silentE: 'VCe: long vowel, silent final e (make, pine); drop e before -ing (hoping), double consonant to keep short vowel (hopping).',
      vowelDigraph: 'Two vowels together act together/long and quiet a following vowel (learned: ea together, -ed e silent).',
      counts: 'VV+CC+V quiets last vowel; V+CC+V does not; VV+C+e silences final e.'
    },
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
  /* Spell checking + grammar correction (local, deterministic)          */
  /*                                                                     */
  /* No outside connector: candidates come from (a) the built-in common */
  /* lexicon below, (b) same-origin app assets registered at runtime    */
  /* (nlp/english-lexicon.json, nlp/corpora-*.json via                  */
  /* loadLexiconAssets()), and (c) WordNet buckets already loaded by    */
  /* the app (window.AutumnWordNet._data) harvested by                   */
  /* harvestWordNet(). Ranking: edit distance, phonetic key, vowel/     */
  /* consonant pattern transforms, POS/intent context from allocate(),  */
  /* then common-word rank.                                             */
  /*                                                                     */
  /* Vowel/consonant spelling rules (user's formulation, 2027-01-01):   */
  /* two vowels together act together and are long, which shortens/     */
  /* quiets the vowel that follows (learned: ea together, the e of -ed  */
  /* is silent); one vowel + two consonants + a vowel does not silence  */
  /* it the same way; two vowels + one consonant silences the final e   */
  /* (please, breathe pattern family); and vowel-consonant-e (VCe)     */
  /* makes the first vowel long with a silent final e (make, pine).    */
  /* vowelPattern() encodes these so correction can prefer candidates   */
  /* that obey them (e.g. adding/dropping a silent e, doubling a        */
  /* consonant to keep a vowel short: hop -> hopping, hope -> hoping). */
  /* ------------------------------------------------------------------ */

  var SPELLING_RULES = {
    silentE: 'Vowel + consonant + final e: the vowel is long and the e ' +
      'is silent (make, pine, hope). Drop the e before -ing/-ed ' +
      '(hoping, hoped); keep it before a consonant suffix (hopeful).',
    vowelDigraph: 'Two vowels together act together as one long vowel ' +
      '(ea in learned, ai in rain); a following vowel is quieted — ' +
      'the e of -ed in learned is silent.',
    shortVowel: 'One vowel closed by consonant(s) is short (hop, pin, ' +
      'learn- stem vowel shortened by the digraph+consonants). Double ' +
      'the final consonant before -ing/-ed to keep it short ' +
      '(hopping, pinned) instead of adding silent e.',
    vowelConsonantCounts: 'Pattern counts decide silence: VV + CC + V ' +
      'quiets the last vowel (learned); V + CC + V does not silence it ' +
      'the same way; VV + C + e silences the final e.',
    ieEi: 'i before e except after c, or when sounding like a in ' +
      'neighbor/weigh (believe, receive, eight).',
    yToI: 'Consonant + y becomes i before -es/-ed/-er (try->tries, ' +
      'happy->happier); keep y before -ing (trying).'
  };

  function isVowelCh(ch) { return 'aeiou'.indexOf(ch) >= 0; }

  // Classify the vowel/consonant skeleton of a word and whether its
  // final e is silent under the rules above.
  function vowelPattern(word) {
    var w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
    var skeleton = w.split('').map(function (ch) {
      return isVowelCh(ch) ? 'V' : 'C';
    }).join('');
    var silentE = false, rule = null, longVowel = null;
    var m;
    if (/[aeiou][aeiou][^aeiou]e$/.test(w)) {
      silentE = true; rule = 'vowel-digraph + consonant + silent e';
    } else if ((m = w.match(/([aeiou])([^aeiou])e$/)) && w.length > 2 &&
        !/(ee|oe|ye)$/.test(w)) {
      silentE = true; longVowel = m[1]; rule = 'silent-e (VCe)';
    } else if (/[aeiou][aeiou][^aeiou][^aeiou]e[ds]?$/.test(w) ||
               /ea[^aeiou][^aeiou]ed$/.test(w)) {
      silentE = true; rule = 'vowel digraph quiets following e (learned)';
    }
    var digraphs = w.match(/[aeiou][aeiou]/g) || [];
    return { word: w, skeleton: skeleton, digraphs: digraphs,
             silentE: silentE, longVowel: longVowel, rule: rule,
             vowelCount: (w.match(/[aeiou]/g) || []).length,
             consonantCount: w.length - (w.match(/[aeiou]/g) || []).length };
  }

  /* Built-in common lexicon (rank = position; earlier = more common). */
  var COMMON_WORDS = ('the of and a an to in is you that it he was for on are as with his they i at be this have from or one had by words but not what all were we when your can said there use each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first water been call who oil its now find long down day did get come made may part over new sound take only little work know place year live me back give most very after thing our just name good sentence man think say great where help through much before line right too mean old any same tell boy follow came want show also around form three small set put end does another well large must big even such because turn here why ask went men read need land different home us move try kind hand picture again change off play spell air away animal house point page letter mother answer found study still learn should world high every near add food between own below country plant last school father keep tree never start city earth eye light thought head under story saw left few while along might close something seem next hard open example begin life always those both paper together got group often run important children side feet car mile night walk white sea began grow took river four carry state once book hear stop without second later miss idea enough eat face watch far indian really almost let above girl sometimes mountain cut young talk soon list song being leave family body music color stand sun questions fish area mark dog horse birds problem complete room knew since ever piece told usually friends easy heard order red door sure become top ship across today during short better best however low hours black products happened whole measure remember early waves reached listen wind rock space covered fast several hold himself toward five step morning passed vowel true hundred against pattern numeral table north slowly money map busy pulled draw voice seen cold cried plan notice south sing war ground fall king town unit figure certain field travel wood fire upon done english road half ten fly gave box finally wait correct oh quickly person became produce fact street inch multiply nothing course stay wheel full force blue object decide surface deep moon island foot system busy test record boat common gold possible plane stead dry wonder laugh thousand ago ran check game shape equate hot miss brought heat snow tire bring yes distant fill east paint language among grand ball yet wave drop heart present heavy dance engine position arm wide sail material size vary settle speak weight general ice matter circle pair include divide syllable felt perhaps pick sudden count square reason length represent art subject region energy hunt probable bed brother egg ride cell believe fraction forest sit race window store summer train sleep prove lone leg exercise wall catch mount wish sky board joy winter sat written wild instrument kept glass grass cow job edge sign visit past soft fun bright gas weather month million bear finish happy hope flower clothe strange gone jump baby eight village meet root buy raise solve metal whether push seven paragraph third shall held hair describe cook floor either result burn hill safe cat century consider type law bit coast copy phrase silent tall sand soil roll temperature finger industry value fight lie beat excite natural view sense capital chair danger fruit rich thick soldier process operate practice separate difficult doctor please protect noon whose locate ring character insect caught period indicate radio spoke atom human history effect electric expect crop modern element hit student corner party supply whose imagine provide suffix especially segment rule molecule determine human history effect electric expect crop modern element hit student corner party supply imagine provide especially segment rule molecule determine ' +
  'grammar spelling correction spell check learned learn learning silent vowel vowels consonant consonants pattern patterns research analysis prompt prompts neural network networks index indexes shell socket bay connector connectors connect connected disconnect hugging face model models file files data allocate allocation decipher conversation voice text chat window microphone grammar correct corrected sentence sentences word words letter letters punctuation capitalization tense agreement subject verb object pronoun pronouns adjective adverb noun nouns verbs adjectives adverbs question questions answer answers please thank thanks hello autumn ergo radian reflex ash tree leatr shell64 native seed chunk chunks state states tool tools maze puzzle envelope hammer stick knife scissors degrees angle angles variable variables library libraries resource resources browse browsing internet website page pages image images audio video videos book books server servers game games robotic sensory sensor sensors upload uploaded profile theme panel panels button buttons settings account admin user users sign login token tokens manifest shard shards tensor tensors decoder decode decoded lookup inference generate generated generating response responses reply replies talk talking speak speaking listen listening read reading write writing type typing keyboard screen recording test testing check checking fix fixed build built building assemble assembled sync synced store stored storage memory journal emotion emotions sigma checkpoint checkpoints buoyancy geological maritime aerospace foundation performance ' +
  'time year people way day man woman child world life hand part place case week company system program question work government number night point home water room mother area money story fact month different lot right study book eye job word business issue side kind head house service friend father power hour game line political end everyone among ever stand bad lose however member pay law meet car nearly include continue set later community much name five once white least president learn real change team minute best several idea kid body information nothing ago right lead social understand whether watch together follow around parent only stop face anything create public already speak others read level allow add office spend door health person art sure such war history party result change morning reason research girl moment himself air teacher force education love human feeling price produce fact morning reason research ' +
  'able above abroad absent absorb abstract absurd abuse access accident accompany account accurate accuse achieve acid acknowledge acquire across act action active actor actress actual adapt addition address adequate adjust admire admission admit adult advance advantage adventure advertise advice advise affair affect afford afraid after again age agency agenda agent agree ahead aid aim alarm album alcohol alert alike alive alley allow ally almost alone aloud already also alter although always amazing amount analysis ancient anger angle angry animal announce annual another answer anticipate anxiety any apart apartment apologize apparent appeal appear apple application apply appointment appreciate approach appropriate approve april architect area argue arise armed army arrange arrest arrive arrow article artist ashamed ask asleep aspect assess asset assign assist associate assume assure athlete atmosphere attach attack attempt attend attention attitude attract audience author automatic autumn available average avoid awake award aware awful baby back background bad bag bake balance ball ban band bank bar bare bargain barn barrier base basic basket bath battle bay beach bean bear beat beautiful become bed bee beef before begin behave behavior behind belief bell belong below belt bench bend benefit beside best bet better between beyond bible bid big bill bind bird birth bit bite bitter black blade blame blank blast bleed bless blind block blood blow blue board boat body boil bold bolt bomb bond bone book boost boot border borrow boss bother bottle bottom bounce bound bowl brain branch brave bread break breath breathe breeze brick bridge brief bright bring broad broken brother brow brown brush bubble budget build bullet bundle burden burn burst bury bus bush business busy but butter button buy buyer cable cage cake calculate calendar calm camera camp campaign campus can cancel cancer candidate candle canvas capable capital captain capture car carbon card care career careful carpet carry cart case cash cast castle casual cat catch cattle cause cease ceiling celebrate cell center central century ceremony certain chain chair chalk champion chance change chapter charge charity chart chase cheap check cheese chemical chest chicken chief child choice choose church cigarette circle cite citizen city civil claim class classic classify classroom clause clean clear clerk clever click client climate climb clock close cloth clothes cloud club clue coach coast coat code coffee cold collapse colleague collect college color column combat come comedy comfort command comment commercial common communicate community company compare compete complain complete complex component compose compound computer concentrate concept concern concert conclude condition conduct conference confidence confirm conflict confuse congratulate congress connect conscious consider consist constant consult contact contain contemporary content contest context continue contract contrast control convenient conversation cook cookie cool cope copy core corn correct cost cottage cotton couch could count county couple course court cousin cover crack craft crash crazy cream create credit crew crime crisis criterion critic crop cross crowd crucial cruel crush cry cultural culture cup cure curious current curtain curve custom customer cut cycle daily damage dance danger dare dark data date daughter dawn dead deal dear death debate debt decade decide decision declare decline decorate decrease deep deer defeat defend define definitely degree delay deliver demand democracy demonstrate dense deny department depend deposit depth deputy derive describe desert design desk desperate destroy detail detect develop device devote diagram dialogue diamond diary die diet differ difficult dig dimension dinner direct dirt dirty disagree disappear disaster discipline discount discover discuss disease dish dismiss display distance distant distinct distribute district divide doctor document dog doll domain door dose double doubt down dozen draft drag drain drama draw dream dress drift drink drive drop drown drum dry duck due dull dump during dust dutch duty each eager ear early earn earth ease easily east easy eat economic edge edit education effort egg either elbow elder elect elegant element elephant elevator elite else embarrass embrace emerge emotion employ empty enable encounter end enemy energy enforce engage engine english enhance enjoy enough ensure enter entire entry envelope episode equal equipment error escape especially essay establish estate estimate ethics evaluate even evening event every evidence evil exact example exceed exchange excite excuse exercise exhibit exist exit expand expect expense experience experiment explain explode export expose express extend extra eye fabric face facility fact factor fade fail faint fair faith fall false familiar famous fan fancy far farm fashion fast fat fate father fault favorite fear feather feature february federal fee feed feel fellow female fence festival fetch fever few fiber fiction field fierce fifth fight figure file fill film final finance find fine finger finish fire firm first fish fishing fit fitness fix flag flame flash flat flavor flee flesh flight float flood floor flour flow fluent fly focus fog fold folk follow food fool foot for force foreign forest forget forgive fork form formal former fort fortune forward found frame framework free freeze frequency frequent fresh friend frog from front frost fruit fuel full fun function fundamental funeral funny fur furniture further future gain galaxy gallery game gap garage garbage garden gas gate gather gay gear gender gene general genius genre gentle genuine gesture ghost giant gift girl give glad glance glass global glory glove glow goal goat god gold golden golf good government grab grace grade gradually grain grand grant grape graph grasp grass grateful grave gray great green greet grief grin grip grocery ground group grow growth guarantee guard guess guest guide guilty guitar gun guy habit habitat hair half hall hand handle hang happen happy harbor hard harm harvest hat hate have hazard head heal health hear heart heat heaven heavy heel height helicopter hell hello helmet help hence her herb here hero herself hesitate hey hidden high highlight highly highway hill him himself hint hire his history hit hobby hockey hold hole holy home honest honey honor hope horizon horn horrible horse hospital host hotel hour house however huge human humor hunt hurry hurt husband hypothesis ice icon idea ideal identify idle ignore ill illegal illness image imagine immediate immigrant immune impact implement imply import impose improve incentive incident include income increase indeed index indicate individual industrial industry infant infection inflation influence inform ingredient initial initially inner input inquiry insect inside insight insist inspire install instance instead instrument insurance intellectual intelligence intend intense interaction interest internal international internet interpret interrupt interview introduce invent invest investigate invite involve iron island issue item jacket january japanese jazz jeans jet job join joint joke journal journey joy judge juice jump junior jury just justify keen keep key kick kid kill kind kingdom kiss kit kitchen knee knife knock know label labor lack ladder lady lake lamp land landscape lane language lap large largely laser last late later laugh laundry law lawsuit layer lazy lead leaf league lean learn leather leave lecture left leg legal lemon lend length lens less lesson let letter level liberal library license life lift light like limit line link lion liquid list listen literally literature little live load loan local locate lock log lonely long look loose lose loss lot loud love lovely lover low lower luck luggage lunch lung luxury machine mad magazine magic mail main maintain major make male mall manage manner manufacturer many map march margin marine mark market marriage married mask mass master match material math matter maximum may maybe meal mean meanwhile measure meat mechanism media medical meet member memory mental mention menu mere merely mess metal meter method middle might mild milk mind mine minimum minor minute miracle mirror miss missile mission mistake mix mode model modest mom moment monitor month mood moon moral more moreover morning most mostly mother motion motor mount mouse mouth move movie much multiple murder muscle museum music must mutual myself mystery myth naked name narrow nation native natural near nearby nearly neck need negative negotiate neighbor neither nerve nervous nest net network never nevertheless new news newspaper next nice night noble nobody nod noise nomination none nonetheless nor normal normally north northern nose notable note nothing notice notion novel now nuclear number numerous nurse nut oak object obligation observation observe obtain obvious occasion occupation occur ocean odd off offense offer officer official often oh oil ok old olympic on once one onion online only onto open operate opinion opponent opportunity option or orange order ordinary organ organic organization origin other others ought our ourselves out outcome outside oven over overall overcome owe own owner pace pack package page pain paint pair palace palm pan panel panic pant paper parade parent park part participant particular partly partner party pass passage passenger passion past patch path patient pattern pause pay peace peak peanut peer penalty people pepper per perfect perform perhaps period permanent permit person personal pet phase phenomenon philosophy phone photo phrase physical piano pick picture pie piece pig pile pilot pin pink pioneer pipe pitch place plain plan plane planet plant plastic plate platform play please pleasure plenty plot plus pocket poem poet poetry point pole police policy poll pollution pool poor pop popular population porch port portion pose position positive possess possibility post pot potato potential pound pour poverty powder power practical praise pray precisely predict prefer premise premium preparation presence present president press pressure pretend pretty prevent previous price pride priest primarily prime principal print prior prison privacy private prize probably problem procedure proceed process produce profession professor profile profit program progress project promise proof proper property prospect protect proud prove provide psychology public publication publish pull punishment purchase pure purpose pursue push put qualify quality quarter queen question quick quietly quit quite quote race radical radio rail rain raise range rank rapid rare rate rather ratio raw reach react read ready real realm rear reason rebel recall receive recent recipe recognition recognize recommend record recover red reduce refer reflect reform refrigerator refuse regard region register regular regulate reinforce reject relate release relevant relief rely remain remarkable remember remind remote remove rent repair repeat replace reply report represent republic request require rescue resemble reservation resident resist resolution resolve resort resource respect respond response responsibility rest restaurant restore restriction result retain retire return reveal revenue review revolution reward rhythm rice rich rid ride rifle right rigid ring riot rise risk rival river road roast robot rock rocket role roll romantic roof rookie room root rope rough roughly round route routine row rub rude rule run rural rush russian ruthless sad safe sail salad salary sale salt same sample sanction sand satisfaction sauce save say scale scan scared scenario scene schedule scheme scholar school science scope score scratch screen script sea search season seat second secret section sector secure see seed seek seem segment seize select self sell seminar senior sense sensitive sentence separate sequence series serious serve session set setting settle seven several severe sex shade shake shall shame shape share sharp she sheet shelf shell shelter shift shine ship shirt shock shoe shoot shop shore short shot should shoulder shout show shower shut sick side sigh sight sign signal significance significant silence silent silk silly silver similar simple simply sin since sing singer single sink sir sister sit site situation six size ski skill skin slave sleep slice slide slight slim slip slope slow small smart smell smile smoke smooth snake snap snow so soccer social society sock sodium soft software soil solar soldier solid solution solve some son song soon sophisticated sorry sort soul sound soup source south southern space spare speak special species speech speed spend sphere spill spin spirit split spokesman sport spot spread spring square squeeze stability stable staff stage stair stake stand standard star stare start state statement station status stay steady steal steel steep stem step stick still stir stock stomach stone stop storage store storm story straight strange strategic stream street strength strengthen stress stretch strict strike string strip stroke strong structure struggle student studio study stuff stupid style subject submit substance succeed such sudden suffer sugar suggest suicide suit summer super supply support suppose supreme sure surface surgery surprise surround survey survive suspect sustain swear sweat sweep sweet swim swing switch symbol symptom system table tackle tail take tale talent talk tall tank tap tape target task taste tax tea teach team tear technical technique technology teen telephone telescope tell temperature temporary ten tend tennis tension tent term terrible territory test text than thank theater their theme theory therapy there therefore thick thief thin thing think third thorough those though thought thousand threat three throat through throw thus ticket tide tie tight till timber time tin tiny tip tire title to tobacco today toe together tomato tomorrow tone tongue tonight too tool tooth top topic toss total touch tough tour toward tower town toy trace track trade tradition traffic trail train transfer transform translate transport travel tray treat treaty tree trend trial tribe trick trigger trip troop trouble truck true truly trunk trust truth try tube tune tunnel turkey turn tv twelve twenty twice twin two type typical ugly ultimate unable uncle under undergo uniform union unique unit united universe unknown unless unlike unlikely until up upon upper urban urge us use used useful user usual utility vacation valley valuable value van various vary vast vegetable vehicle venture version versus very vessel veteran via victim victory video view village violate violence violent virtual virus visible vision visit visual vital voice volume volunteer vote voter vs vulnerable wage wait wake walk wall wander want war warm warn wash waste watch water wave way weak wealth weapon wear weather weave wedding week weekend weigh welcome welfare well west western wet what whatever wheat wheel when where whereas whether which while whisper white who whole whom whose why wide wife wild will win wind window wine wing winner winter wipe wire wisdom wise wish with withdraw within without witness wolf woman wonder wood wooden word work worker world worried worry worth would wound wrap wrist write writer wrong yard yeah year yell yellow yes yesterday yet yield you young your yours yourself youth zone zoo ' +
  'learned learnt spelt spelled travelled traveled cancelled canceled labelled labeled modelled modeled focussed focused behaviour behavior colour color flavour flavor honour honor labour labor neighbour neighbor organisation organization recognise recognize realise realize apologise apologize centre center theatre theater metre meter fibre fiber licence license defence defense offence offense practise practice programme program catalogue catalog dialogue dialog analogue analog cheque check tyre tire kerb curb storey story pyjamas pajamas grey gray mould mold plough plow dough though through thought thorough tough enough cough rough laugh daughter slaughter weight eight neighbor weigh freight height straight ' +
  'cant wont dont isnt arent wasnt werent havent hasnt hadnt doesnt didnt couldnt shouldnt wouldnt mustnt aint gonna wanna gotta kinda sorta dunno yeah yep nope okay ok hi hello hey bye goodbye please thanks thank welcome sorry excuse pardon maybe perhaps probably definitely certainly absolutely exactly actually basically literally seriously honestly hopefully luckily fortunately unfortunately meanwhile otherwise however therefore furthermore moreover nevertheless nonetheless instead besides finally eventually recently currently previously originally naturally obviously clearly simply really very quite rather pretty fairly almost nearly mostly mainly especially particularly generally usually normally typically frequently occasionally sometimes rarely never always often seldom hardly barely scarcely').split(/\s+/);

  var LEXICON = new Map();       // word -> {pos:Set, rank}
  var LEX_BY_LENGTH = new Map(); // length -> [word]
  var LEX_BY_FIRST = new Map();  // first letter -> [word]
  var LEX_BY_PHONETIC = new Map(); // phonetic key -> [word]
  var lexiconSources = {};
  function lexAdd(word, pos, rank) {
    var w = String(word || '').toLowerCase().replace(/^[^a-z]+|[^a-z'-]+$/g, '');
    if (!w || !/^[a-z][a-z'-]*$/.test(w)) return;
    var e = LEXICON.get(w);
    if (!e) {
      e = { pos: new Set(), rank: rank == null ? 100000 : rank };
      LEXICON.set(w, e);
      var bucket = LEX_BY_LENGTH.get(w.length) || [];
      bucket.push(w); LEX_BY_LENGTH.set(w.length, bucket);
      var fb = LEX_BY_FIRST.get(w[0]) || [];
      fb.push(w); LEX_BY_FIRST.set(w[0], fb);
      var pk = phoneticKey(w);
      var pb = LEX_BY_PHONETIC.get(pk) || [];
      pb.push(w); LEX_BY_PHONETIC.set(pk, pb);
    }
    if (pos) e.pos.add(pos);
    if (rank != null && rank < e.rank) e.rank = rank;
  }
  COMMON_WORDS.forEach(function (w, i) { lexAdd(w, null, i); });
  // Code terms are real words: never let spell correction corrupt
  // them (loop -> look broke Python questions live).
  var CODE_TERMS = ('loop loops looping python javascript typescript java rust golang kotlin swift ' +
    'function functions variable variables iterable iterables indentation syntax compile compiler ' +
    'runtime debugging refactor algorithm algorithms boolean integer integers string strings array arrays ' +
    'dictionary dictionaries tuple tuples lambda recursion recursive asynchronous callback callbacks ' +
    'parameter parameters argument arguments return returns import imports module modules class classes ' +
    'object objects method methods property properties constructor interface interfaces enum enums ' +
    'namespace namespaces pointer pointers dereference regex queryset middleware backend frontend ' +
    'api apis json html css sql git github repository repositories branch branches commit commits ' +
    'deploy deployment server servers client clients database databases query queries schema schemas ' +
    'index indexes indexing cache caches token tokens authentication authorization encryption').split(/\s+/);
  CODE_TERMS.forEach(function (w) { lexAdd(w, 'noun', 300); });
  // Conversation terms are real words too: recap -> recipe broke
  // story recaps live, so never let spell correction corrupt them.
  ('recap recaps recapped recapping summarize summarise summarized ' +
   'summarised summary summaries retell retells retold').split(/\s+/)
    .forEach(function (w) { lexAdd(w, 'verb', 300); });
  Object.keys(CLOSED_CLASS).forEach(function (k) {
    CLOSED_CLASS[k].forEach(function (w) { lexAdd(w, k, 10); });
  });
  VERBS.forEach(function (w) { lexAdd(w, 'verb', 500); });
  ADJECTIVES.forEach(function (w) { lexAdd(w, 'adjective', 600); });
  Object.keys(CONTRACTIONS).forEach(function (w) { lexAdd(w, 'contraction', 50); });
  Object.keys(NUMBER_WORDS).forEach(function (w) { lexAdd(w, 'number', 100); });

  // Morphological variants so known stems accept -s/-ed/-ing/-er/-est/-ly
  // with silent-e drop, consonant doubling, and y->i applied.
  function stemForms(w) {
    var out = [w];
    if (/e$/.test(w) && !/(ee|ye|oe)$/.test(w)) out.push(w.slice(0, -1));
    if (/[^aeiou]y$/.test(w)) out.push(w.slice(0, -1) + 'i');
    if (/([aeiou])([^aeiouwxy])$/.test(w) && w.length <= 5) {
      out.push(w + w.slice(-1)); // hop -> hopp- (hopping)
    }
    return out;
  }
  ['s', 'es', 'ed', 'd', 'ing', 'er', 'est', 'ly', 'ness', 'ment'].forEach(
    function (sfx) {
      COMMON_WORDS.slice(0, 1200).forEach(function (w) {
        if (/(ed|ing|ly)$/.test(w)) return;
        stemForms(w).forEach(function (stem) {
          if (sfx === 'es' && !/(s|x|z|ch|sh|[^aeiou]y)$/.test(w) &&
              !/i$/.test(stem)) return;
          lexAdd(stem + sfx, null, 5000);
        });
      });
    });

  var IRREGULAR_VERBS = { // base: [past, participle]
    be: ['was', 'been'], become: ['became', 'become'], begin: ['began', 'begun'],
    break: ['broke', 'broken'], bring: ['brought', 'brought'],
    build: ['built', 'built'], buy: ['bought', 'bought'],
    catch: ['caught', 'caught'], choose: ['chose', 'chosen'],
    come: ['came', 'come'], cut: ['cut', 'cut'], deal: ['dealt', 'dealt'],
    do: ['did', 'done'], draw: ['drew', 'drawn'], drive: ['drove', 'driven'],
    eat: ['ate', 'eaten'], fall: ['fell', 'fallen'], feel: ['felt', 'felt'],
    fight: ['fought', 'fought'], find: ['found', 'found'],
    fly: ['flew', 'flown'], forget: ['forgot', 'forgotten'],
    get: ['got', 'got'], give: ['gave', 'given'], go: ['went', 'gone'],
    grow: ['grew', 'grown'], have: ['had', 'had'], hear: ['heard', 'heard'],
    hold: ['held', 'held'], keep: ['kept', 'kept'], know: ['knew', 'known'],
    lead: ['led', 'led'], learn: ['learned', 'learned'],
    leave: ['left', 'left'], let: ['let', 'let'], lie: ['lay', 'lain'],
    lose: ['lost', 'lost'], make: ['made', 'made'], mean: ['meant', 'meant'],
    meet: ['met', 'met'], pay: ['paid', 'paid'], put: ['put', 'put'],
    read: ['read', 'read'], rise: ['rose', 'risen'], run: ['ran', 'run'],
    say: ['said', 'said'], see: ['saw', 'seen'], sell: ['sold', 'sold'],
    send: ['sent', 'sent'], set: ['set', 'set'], sing: ['sang', 'sung'],
    sit: ['sat', 'sat'], speak: ['spoke', 'spoken'], spend: ['spent', 'spent'],
    stand: ['stood', 'stood'], take: ['took', 'taken'],
    teach: ['taught', 'taught'], tell: ['told', 'told'],
    think: ['thought', 'thought'], throw: ['threw', 'thrown'],
    understand: ['understood', 'understood'], wear: ['wore', 'worn'],
    win: ['won', 'won'], write: ['wrote', 'written']
  };
  var PAST_TO_BASE = {}, PARTICIPLE_TO_BASE = {};
  Object.keys(IRREGULAR_VERBS).forEach(function (base) {
    lexAdd(base, 'verb', 400);
    lexAdd(IRREGULAR_VERBS[base][0], 'verb', 400);
    lexAdd(IRREGULAR_VERBS[base][1], 'verb', 400);
    PAST_TO_BASE[IRREGULAR_VERBS[base][0]] = base;
    PARTICIPLE_TO_BASE[IRREGULAR_VERBS[base][1]] = base;
  });

  function lexiconSize() { return LEXICON.size; }

  // Register same-origin app lexicon assets / WordNet buckets. Accepts:
  // english-lexicon.json shape, corpora-*.json shape, arrays of words,
  // {word:[{pos,def,syn}]} WordNet buckets, AutumnWordNet {_data:{a,i,s}}.
  function registerLexicon(data, source) {
    var added = 0;
    function add(w, pos) {
      var before = LEXICON.size; lexAdd(w, pos, 20000);
      if (LEXICON.size > before) added++;
    }
    function addList(list, pos) {
      (list || []).forEach(function (item) {
        if (typeof item === 'string') add(item, pos);
        else if (item && typeof item === 'object') {
          if (item.present) { add(item.present, 'verb'); add(item.past, 'verb'); }
          else if (item.word) add(item.word, pos);
        }
      });
    }
    if (!data) return { added: 0, size: LEXICON.size };
    if (Array.isArray(data)) addList(data, null);
    else if (typeof data === 'object') {
      if (data._data) { // AutumnWordNet buckets: word -> senses
        Object.keys(data._data).forEach(function (k) {
          var bucket = data._data[k] || {};
          Object.keys(bucket).forEach(function (w) {
            var senses = bucket[w];
            var pos = Array.isArray(senses) && senses[0] && senses[0].pos;
            add(w.replace(/_/g, ' ').split(' ')[0],
                pos === 'adj' ? 'adjective'
                  : pos === 'adv' ? 'adverb' : pos);
          });
        });
      }
      addList(data.nouns, 'noun'); addList(data.verbs, 'verb');
      addList(data.adjectives || data.adjs, 'adjective');
      addList(data.adverbs, 'adverb'); addList(data.number_words, 'number');
      if (data.function_words) {
        Object.keys(data.function_words).forEach(function (k) {
          addList(data.function_words[k], k);
        });
      }
      // WordNet bucket: keys are words, values sense arrays.
      var keys = Object.keys(data);
      var looksWordNet = keys.length > 20 && keys.slice(0, 20).every(
        function (k) { return Array.isArray(data[k]); });
      if (looksWordNet) {
        keys.forEach(function (w) {
          var pos = data[w][0] && data[w][0].pos;
          add(w.replace(/_/g, ' ').split(' ')[0],
              pos === 'adj' ? 'adjective' : pos === 'adv' ? 'adverb' : pos);
        });
      }
    }
    if (source) lexiconSources[source] = (lexiconSources[source] || 0) + added;
    return { added: added, size: LEXICON.size, sources: clone(lexiconSources) };
  }
  function harvestWordNet() {
    var wn = root && root.AutumnWordNet;
    if (wn && wn._data) return registerLexicon(wn, 'wordnet');
    return { added: 0, size: LEXICON.size };
  }
  // Same-origin app assets only (no outside connector).
  function loadLexiconAssets(fetchImpl) {
    var f = fetchImpl || (root && root.fetch);
    if (typeof f !== 'function') {
      return Promise.resolve({ added: 0, size: LEXICON.size });
    }
    var files = ['nlp/english-lexicon.json', 'nlp/corpora-nouns.json',
                 'nlp/corpora-verbs.json', 'nlp/corpora-adjs.json',
                 'nlp/corpora-adverbs.json'];
    return Promise.all(files.map(function (url) {
      return Promise.resolve().then(function () { return f(url); })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (d) { return d ? registerLexicon(d, url).added : 0; })
        .catch(function () { return 0; });
    })).then(function (counts) {
      harvestWordNet();
      return { added: counts.reduce(function (a, b) { return a + b; }, 0),
               size: LEXICON.size, sources: clone(lexiconSources) };
    });
  }

  function isKnownWord(word) {
    var w = String(word || '').toLowerCase();
    if (!w) return true;
    if (LEXICON.has(w) || CONTRACTIONS[w]) return true;
    if (/^[a-z]+'[a-z]+$/.test(w)) { // possessive / contraction stem
      var stem = w.replace(/'s$/, '').replace(/'$/, '');
      if (LEXICON.has(stem)) return true;
    }
    if (w.indexOf('-') > 0) {
      return w.split('-').every(function (p) { return isKnownWord(p); });
    }
    // Morphology: strip suffix, restore silent e / undouble / y.
    var m = w.match(/^(.+?)(ingly|edly|ness|ment|ing|est|ers|er|ed|ly|es|s)$/);
    if (m) {
      var stem = m[1];
      var tries = [stem, stem + 'e',
        stem.replace(/([^aeiou])\1$/, '$1'),
        stem.replace(/i$/, 'y')];
      if (tries.some(function (t) { return LEXICON.has(t); })) return true;
    }
    return false;
  }

  function phoneticKey(w) {
    var s = String(w || '').toLowerCase()
      .replace(/[^a-z]/g, '')
      .replace(/ph/g, 'f').replace(/gh/g, 'g').replace(/ck/g, 'k')
      .replace(/qu/g, 'kw').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's')
      .replace(/c/g, 'k').replace(/z/g, 's').replace(/v/g, 'f')
      .replace(/[^a-z]/g, '');
    if (!s) return '';
    var first = s[0];
    var rest = s.slice(1).replace(/[aeiouyhw]/g, '')
      .replace(/(.)\1+/g, '$1');
    return first + rest;
  }
  function editDistance(a, b) { // Damerau (adjacent transposition = 1)
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 3) return 99;
    var d = [];
    for (var i = 0; i <= la; i++) { d.push([i]); }
    for (var j = 1; j <= lb; j++) d[0][j] = j;
    for (i = 1; i <= la; i++) {
      for (j = 1; j <= lb; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1,
                           d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[la][lb];
  }
  // Pattern transforms a speller plausibly missed (silent e, doubling,
  // digraph swaps, ie/ei, y/i). Returns candidate -> rule name.
  function patternTransforms(w) {
    var out = {};
    function put(c, rule) { if (c && c !== w && !out[c]) out[c] = rule; }
    put(w + 'e', 'silent-e');
    if (/e$/.test(w)) put(w.slice(0, -1), 'silent-e');
    put(w.replace(/(.)\1/g, '$1'), 'double-consonant');
    for (var i = 1; i < w.length; i++) {
      if (!isVowelCh(w[i])) put(w.slice(0, i + 1) + w[i] + w.slice(i + 1),
                                'double-consonant');
    }
    put(w.replace(/ie/g, 'ei'), 'ie-ei'); put(w.replace(/ei/g, 'ie'), 'ie-ei');
    put(w.replace(/y$/, 'i'), 'y-to-i'); put(w.replace(/i$/, 'y'), 'y-to-i');
    put(w.replace(/er$/, 're'), 'er-re'); put(w.replace(/re$/, 'er'), 'er-re');
    put(w.replace(/or$/, 'our'), 'or-our'); put(w.replace(/our$/, 'or'), 'or-our');
    put(w.replace(/ize$/, 'ise'), 'ize-ise'); put(w.replace(/ise$/, 'ize'), 'ize-ise');
    // Vowel digraph / single-vowel swaps (voice-transcript vowel errors).
    var digraphs = ['ea', 'ee', 'ai', 'ay', 'oa', 'ow', 'ie', 'ei', 'ou', 'oo'];
    digraphs.forEach(function (dg) {
      if (w.indexOf(dg) >= 0) {
        digraphs.forEach(function (alt) {
          put(w.replace(dg, alt), 'vowel-digraph');
        });
        put(w.replace(dg, dg[0]), 'vowel-digraph');
      }
    });
    for (i = 0; i < w.length; i++) {
      if (isVowelCh(w[i])) {
        'aeiou'.split('').forEach(function (v) {
          put(w.slice(0, i) + v + w.slice(i + 1), 'vowel-substitution');
        });
      }
    }
    return out;
  }

  var HOMOPHONES = {
    their: ['there', "they're"], there: ['their', "they're"],
    your: ["you're"], its: ["it's"], to: ['too', 'two'],
    too: ['to', 'two'], then: ['than'], weather: ['whether'],
    hear: ['here'], here: ['hear'], right: ['write'], write: ['right'],
    know: ['no'], no: ['know'], new: ['knew'], knew: ['new'],
    by: ['buy', 'bye'], buy: ['by'], week: ['weak'], weak: ['week'],
    principal: ['principle'], principle: ['principal'],
    affect: ['effect'], effect: ['affect'], accept: ['except'],
    except: ['accept'], loose: ['lose'], lose: ['loose'],
    quiet: ['quite'], quite: ['quiet'], breath: ['breathe'],
    breathe: ['breath'], advice: ['advise'], advise: ['advice'],
    practice: ['practise'], stationary: ['stationery'],
    stationery: ['stationary'], sight: ['site'], site: ['sight'],
    past: ['passed'], passed: ['past'], led: ['lead'], lead: ['led'],
    through: ['threw'], threw: ['through'], where: ['wear', 'ware'],
    wear: ['where'], whole: ['hole'], hole: ['whole']
  };

  // spell(word, {pos, intent, limit}) -> ranked local candidates.
  function spell(word, opts) {
    opts = opts || {};
    harvestWordNet();
    var raw = String(word || '').trim();
    var w = raw.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '');
    var known = isKnownWord(w);
    var scored = new Map();
    function consider(cand, rule, bonus) {
      if (!cand || cand === w || !LEXICON.has(cand)) return;
      var dist = editDistance(w, cand);
      var maxDist = w.length <= 4 ? 1 : w.length <= 7 ? 2 : 3;
      if (dist > maxDist && !bonus) return;
      var entry = LEXICON.get(cand);
      var score = 100 - dist * 22 - Math.min(30, entry.rank / 250);
      if (phoneticKey(w) === phoneticKey(cand)) score += 14;
      if (cand[0] === w[0]) score += 6;
      if (opts.pos && entry.pos.has(opts.pos)) score += 12;
      if (opts.pos === 'verb' && PAST_TO_BASE[cand]) score += 6;
      score += bonus || 0;
      var prev = scored.get(cand);
      if (!prev || score > prev.score) {
        scored.set(cand, { word: cand, score: Math.round(score * 10) / 10,
          distance: dist, rule: rule || 'edit-distance',
          pos: Array.from(entry.pos), pattern: vowelPattern(cand) });
      }
    }
    if (known) {
      (HOMOPHONES[w] || []).forEach(function (c) {
        scored.set(c, { word: c, score: 82, distance: editDistance(w, c),
          rule: 'homophone', pos: [], pattern: vowelPattern(c) });
      });
      return { word: raw, normalized: w, known: true,
               pattern: vowelPattern(w),
               candidates: Array.from(scored.values())
                 .slice(0, opts.limit || 5),
               lexiconSize: LEXICON.size, sources: clone(lexiconSources) };
    }
    var transforms = patternTransforms(w);
    Object.keys(transforms).forEach(function (c) {
      consider(c, transforms[c], 8);
    });
    (HOMOPHONES[w] || []).forEach(function (c) {
      consider(c.replace(/'/g, ''), 'homophone', 10);
      if (c.indexOf("'") > 0 && !scored.has(c)) {
        scored.set(c, { word: c, score: 82, distance: editDistance(w, c),
          rule: 'homophone', pos: [], pattern: vowelPattern(c) });
      }
    });
    var maxDist = w.length <= 4 ? 1 : w.length <= 7 ? 2 : 3;
    // Indexed scan (WordNet-scale safe): same first letter or same
    // phonetic key, length within edit range. Pattern transforms and
    // homophones above already cover cross-letter spelling rules.
    var seenCand = new Set();
    [].concat(LEX_BY_FIRST.get(w[0]) || [],
              LEX_BY_PHONETIC.get(phoneticKey(w)) || [])
      .forEach(function (cand) {
        if (seenCand.has(cand)) return;
        seenCand.add(cand);
        if (Math.abs(cand.length - w.length) > maxDist) return;
        consider(cand, 'edit-distance', 0);
      });
    var candidates = Array.from(scored.values())
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, opts.limit || 5);
    return { word: raw, normalized: w, known: known,
             pattern: vowelPattern(w), candidates: candidates,
             lexiconSize: LEXICON.size,
             sources: clone(lexiconSources) };
  }

  /* ----- grammar correction ----- */

  var PROPER_WORDS = {};
  ('monday tuesday wednesday thursday friday saturday sunday january ' +
   'february march april may june july august september october november ' +
   'december english french spanish german italian autumn leatr ergo hugging france spain germany italy america canada mexico japan china india').split(' ')
    .forEach(function (w) { PROPER_WORDS[w] =
      w.charAt(0).toUpperCase() + w.slice(1); });
  PROPER_WORDS.leatr = 'LEATR'; PROPER_WORDS.ergo = 'Ergo';
  PROPER_WORDS.autumn = 'Autumn';

  function thirdPerson(base) {
    if (base === 'have') return 'has';
    if (base === 'be') return 'is';
    if (/(s|x|z|ch|sh|o)$/.test(base)) return base + 'es';
    if (/[^aeiou]y$/.test(base)) return base.slice(0, -1) + 'ies';
    return base + 's';
  }
  function pastForm(base) {
    if (IRREGULAR_VERBS[base]) return IRREGULAR_VERBS[base][0];
    if (/e$/.test(base)) return base + 'd';
    if (/[^aeiou]y$/.test(base)) return base.slice(0, -1) + 'ied';
    if (/^[a-z]*[aeiou][^aeiouwxy]$/.test(base) && base.length <= 5) {
      return base + base.slice(-1) + 'ed'; // hop -> hopped (short vowel)
    }
    return base + 'ed';
  }
  function ingForm(base) {
    if (base === 'lie') return 'lying';
    if (/ie$/.test(base)) return base.slice(0, -2) + 'ying';
    if (/e$/.test(base) && !/(ee|ye|oe)$/.test(base)) {
      return base.slice(0, -1) + 'ing'; // hope -> hoping (silent e drops)
    }
    if (/^[a-z]*[aeiou][^aeiouwxy]$/.test(base) && base.length <= 5) {
      return base + base.slice(-1) + 'ing'; // hop -> hopping
    }
    return base + 'ing';
  }
  function baseVerbForm(w) {
    if (PAST_TO_BASE[w]) return PAST_TO_BASE[w];
    if (PARTICIPLE_TO_BASE[w]) return PARTICIPLE_TO_BASE[w];
    if (VERBS.has(w)) return w;
    var m = w.match(/^(.+?)(ing|ed|es|s)$/);
    if (m) {
      var tries = [m[1], m[1] + 'e', m[1].replace(/([^aeiou])\1$/, '$1'),
                   m[1].replace(/i$/, 'y')];
      for (var i = 0; i < tries.length; i++) {
        if (VERBS.has(tries[i]) || IRREGULAR_VERBS[tries[i]]) return tries[i];
      }
    }
    return null;
  }

  VERBS.forEach(function (base) {
    if (SETS.auxiliaries.has(base)) return;
    lexAdd(thirdPerson(base), 'verb', 450);
    lexAdd(pastForm(base), 'verb', 450);
    lexAdd(ingForm(base), 'verb', 450);
  });
  ('mat rug hat bat rat pat sat fat flat chat brat frog log fog jog ' +
   'pig wig dig fig big rig cup pup mud bud sun fun run gun bun bus ' +
   'fox box six fix mix wax tax max yes yet web wet wed').split(' ')
    .forEach(function (w) { lexAdd(w, null, 800); });
  ['learned', 'spelling', 'grammar', 'received', 'hoping', 'hopping']
    .forEach(function (w) { lexAdd(w, null, 300); });

  var MISSING_APOSTROPHE = { dont: "don't", cant: "can't", wont: "won't",
    isnt: "isn't", arent: "aren't", wasnt: "wasn't", werent: "weren't",
    havent: "haven't", hasnt: "hasn't", hadnt: "hadn't",
    doesnt: "doesn't", didnt: "didn't", couldnt: "couldn't",
    shouldnt: "shouldn't", wouldnt: "wouldn't", im: "I'm", ive: "I've",
    ill: "I'll", youre: "you're", theyre: "they're", thats: "that's",
    whats: "what's", lets: "let's" };

  // correct(text, opts) -> {input, corrected, changed, corrections,
  // unknown, allocation} — allocation is of the corrected text, so the
  // socket researches the corrected query against the index.
  function correct(text, opts) {
    opts = opts || {};
    var input = text == null ? '' : String(text);
    var corrections = [], unknown = [];
    function note(from, to, rule, detail) {
      if (from === to) return;
      corrections.push({ from: from, to: to, rule: rule,
                         detail: detail || null });
    }
    var work = input.replace(/\s+/g, ' ').trim();
    if (work !== input.trim()) {
      note(input.trim(), work, 'spacing', 'Collapsed repeated whitespace.');
    }
    // Punctuation spacing.
    var spaced = work.replace(/\s+([,.!?;:])/g, '$1')
                     .replace(/([,.!?;:])([A-Za-z])/g, '$1 $2');
    if (spaced !== work) { note(work, spaced, 'punctuation-spacing'); work = spaced; }

    var allocation0 = allocate(work);
    var posByWord = allocation0.tokens
      .filter(function (t) { return t.type === 'word'; })
      .map(function (t) { return t.pos; });

    // Tokenize keeping punctuation as separate tokens.
    var rawTokens = work.match(/[A-Za-z]+(?:'[A-Za-z]+)?|\d+(?:\.\d+)?|[^\sA-Za-z\d]/g) || [];
    var words = []; // {text, lower, punct} sequence
    rawTokens.forEach(function (t) {
      if (/^[A-Za-z]/.test(t)) words.push({ text: t, lower: t.toLowerCase() });
      else if (/^\d/.test(t)) words.push({ text: t, lower: t, number: true });
      else words.push({ text: t, punct: true });
    });

    // 1) Fillers + repeated words (voice transcripts).
    var kept = [], wordIdx = -1;
    words.forEach(function (tok) {
      if (!tok.punct) wordIdx++;
      tok.pos = posByWord[wordIdx] || null;
      tok.wordIndex = wordIdx;
      if (!tok.punct && FILLERS.indexOf(tok.lower) >= 0 &&
          opts.keepFillers !== true) {
        note(tok.text, '', 'filler-removal',
             'Voice filler removed before research.');
        return;
      }
      var prev = kept[kept.length - 1];
      if (!tok.punct && prev && !prev.punct && prev.lower === tok.lower &&
          ['had', 'that'].indexOf(tok.lower) < 0) {
        note(tok.text, '', 'repeated-word', 'Duplicated word removed.');
        return;
      }
      kept.push(tok);
    });
    words = kept;

    // 2) Spell checking, context-ranked. Proper nouns / acronyms kept.
    words.forEach(function (tok, i) {
      if (tok.punct || tok.number) return;
      var w = tok.lower;
      if (isKnownWord(w)) return;
      // Code context: identifiers/constructs are not misspellings.
      if (CODE_TERMS.indexOf(w) !== -1) return;
      if (/\b(python|javascript|typescript|code|coding|programming|function|loop|variable|syntax|compile|debug)\b/i.test(work) &&
          /^[a-z][a-z0-9_]*$/.test(w)) return;
      var sentenceStart = i === 0 ||
        (words[i - 1] && words[i - 1].punct &&
         /[.!?]/.test(words[i - 1].text));
      if (/^[A-Z][a-z]+$/.test(tok.text) && !sentenceStart) return; // proper
      if (/^[A-Z]{2,}$/.test(tok.text)) return; // acronym
      var res = spell(w, { pos: tok.pos, limit: 5 });
      var best = res.candidates[0];
      var threshold = w.length <= 3 ? 78 : 62;
      if (best && best.score >= threshold) {
        var replacement = best.word;
        if (/^[A-Z]/.test(tok.text)) {
          replacement = replacement.charAt(0).toUpperCase() +
            replacement.slice(1);
        }
        note(tok.text, replacement, 'spelling:' + best.rule,
             'Local lexicon candidate (score ' + best.score + ').');
        tok.text = replacement; tok.lower = replacement.toLowerCase();
      } else {
        unknown.push(tok.text);
      }
    });

    function wordAt(i) { // nth word token (skipping punctuation)
      var n = -1;
      for (var k = 0; k < words.length; k++) {
        if (!words[k].punct && ++n === i) return words[k];
      }
      return null;
    }
    function wordList() { return words.filter(function (t) { return !t.punct; }); }
    function setWord(tok, to, rule, detail) {
      if (!tok || tok.text === to) return;
      note(tok.text, to, rule, detail);
      tok.text = to; tok.lower = to.toLowerCase();
    }

    // 3) Homophone / function-word context rules.
    words.forEach(function (tok) {
      if (!tok.punct && MISSING_APOSTROPHE[tok.lower]) {
        var to = MISSING_APOSTROPHE[tok.lower];
        if (/^[A-Z]/.test(tok.text)) {
          to = to.charAt(0).toUpperCase() + to.slice(1);
        }
        note(tok.text, to, 'missing-apostrophe');
        tok.text = to; tok.lower = to.toLowerCase();
      }
    });
    var wl = wordList();
    wl.forEach(function (tok, i) {
      var prev = wl[i - 1], next = wl[i + 1];
      var p = prev && prev.lower, n = next && next.lower;
      if (tok.lower === 'their' && (n === 'is' || n === 'are' || n === 'was')) {
        setWord(tok, 'there', 'homophone:their-there');
      } else if (tok.lower === 'there' && next &&
                 ['house', 'car', 'book', 'name', 'work'].indexOf(n) >= 0) {
        setWord(tok, 'their', 'homophone:there-their');
      } else if (tok.lower === 'your' && n === 'welcome') {
        setWord(tok, "you're", 'homophone:your-youre');
      } else if (tok.lower === 'its' && (n === 'a' || n === 'the' ||
                 n === 'not' || n === 'going' || n === 'quite' ||
                 n === 'quiet' || n === 'very' || n === 'so')) {
        setWord(tok, "it's", 'homophone:its-its');
      } else if (tok.lower === 'to' && next &&
                 ['much', 'many', 'late', 'early', 'big', 'small']
                   .indexOf(n) >= 0) {
        setWord(tok, 'too', 'homophone:to-too');
      } else if (tok.lower === 'then' && prev &&
                 ['more', 'better', 'bigger', 'smaller', 'faster', 'rather']
                   .indexOf(p) >= 0) {
        setWord(tok, 'than', 'homophone:then-than');
      } else if (tok.lower === 'weather' && next &&
                 ['to', 'or', 'i', 'you', 'it'].indexOf(n) >= 0) {
        setWord(tok, 'whether', 'homophone:weather-whether');
      } else if (tok.lower === 'loose' && p && p !== 'a' && p !== 'the' &&
                 ['i', 'you', 'we', 'they', 'he', 'she'].indexOf(p) >= 0) {
        setWord(tok, 'lose', 'homophone:loose-lose');
      } else if (tok.lower === 'were' && prev &&
                 ['know', 'ask', 'wonder', 'tell'].indexOf(p) >= 0) {
        setWord(tok, 'where', 'homophone:were-where');
      } else if (tok.lower === 'quiet' && next &&
                 ['good', 'big', 'small', 'sure', 'right'].indexOf(n) >= 0) {
        setWord(tok, 'quite', 'homophone:quiet-quite');
      }
    });

    // 4) Agreement + tense.
    wl = wordList();
    wl.forEach(function (tok, i) {
      var prev = wl[i - 1], next = wl[i + 1];
      var p = prev && prev.lower, n = next && next.lower;
      var w = tok.lower;
      // a/an
      if ((w === 'a' || w === 'an') && next) {
        var vowelSound = /^[aeiou]/i.test(n) &&
          !/^(uni|use|user|euro|one|once)/.test(n);
        if (/^(hour|honest|heir)/.test(n)) vowelSound = true;
        setWord(tok, vowelSound ? 'an' : 'a', 'article-agreement');
        return;
      }
      // be-verb agreement
      if (p === 'i' && (w === 'is' || w === 'are')) {
        setWord(tok, 'am', 'subject-verb-agreement');
      } else if (['he', 'she', 'it'].indexOf(p) >= 0 && w === 'are') {
        setWord(tok, 'is', 'subject-verb-agreement');
      } else if (['they', 'we', 'you'].indexOf(p) >= 0 && w === 'is') {
        setWord(tok, 'are', 'subject-verb-agreement');
      } else if (['he', 'she', 'it'].indexOf(p) >= 0 && w === 'were') {
        setWord(tok, 'was', 'subject-verb-agreement');
      } else if (['they', 'we', 'you'].indexOf(p) >= 0 && w === 'was') {
        setWord(tok, 'were', 'subject-verb-agreement');
      } else if (['he', 'she', 'it'].indexOf(p) >= 0 && w === "don't") {
        setWord(tok, "doesn't", 'subject-verb-agreement');
      } else if (['they', 'we', 'you', 'i'].indexOf(p) >= 0 &&
                 w === "doesn't") {
        setWord(tok, "don't", 'subject-verb-agreement');
      } else if (['he', 'she', 'it'].indexOf(p) >= 0 && w === 'have') {
        setWord(tok, 'has', 'subject-verb-agreement');
      } else if (['they', 'we', 'you', 'i'].indexOf(p) >= 0 && w === 'has') {
        setWord(tok, 'have', 'subject-verb-agreement');
      }
      // Lexical verb agreement: he go -> goes; they goes -> go.
      var base = baseVerbForm(w);
      if (base && !SETS.auxiliaries.has(base) && !SETS.auxiliaries.has(w)) {
        if (['he', 'she', 'it'].indexOf(p) >= 0 && w === base) {
          setWord(tok, thirdPerson(base), 'subject-verb-agreement');
        } else if (['they', 'we', 'you', 'i'].indexOf(p) >= 0 &&
                   w === thirdPerson(base)) {
          setWord(tok, base, 'subject-verb-agreement');
        }
      }
      // Tense: did/will/modal + past -> base; has/have + past -> participle.
      var prev2 = wl[i - 2] && wl[i - 2].lower;
      var auxBefore = ['did', 'will', 'would', 'can', 'could', 'shall',
        'should', 'may', 'might', 'must'].indexOf(p) >= 0 ||
        (SETS.pronouns.has(p || '') &&
         ['did', 'will', 'would', 'can', 'could', 'shall', 'should',
          'may', 'might', 'must'].indexOf(prev2) >= 0);
      if (auxBefore && base && w !== base &&
          !SETS.auxiliaries.has(w)) {
        setWord(tok, base, 'tense-after-auxiliary',
                'Base form follows auxiliary.');
      } else if (['has', 'have', 'had'].indexOf(p) >= 0 && base &&
                 IRREGULAR_VERBS[base] &&
                 w === IRREGULAR_VERBS[base][0] &&
                 w !== IRREGULAR_VERBS[base][1]) {
        setWord(tok, IRREGULAR_VERBS[base][1], 'tense-perfect-participle');
      } else if (['am', 'is', 'are', 'was', 'were'].indexOf(p) >= 0 &&
                 base && w === base && base !== 'be') {
        setWord(tok, ingForm(base), 'tense-continuous',
                'Progressive -ing after be-verb (silent-e/doubling rules).');
      }
      // more/most + comparative redundancy.
      if ((w === 'more' || w === 'most') && next &&
          /^(better|worse|best|worst)$/.test(n)) {
        note(tok.text, '', 'comparative-redundancy');
        tok.text = ''; tok.lower = ''; tok.removed = true;
      }
    });
    words = words.filter(function (t) { return !t.removed; });

    // Yesterday/tomorrow tense anchors (first lexical verb only).
    wl = wordList();
    var lowers = wl.map(function (t) { return t.lower; });
    if (lowers.indexOf('yesterday') >= 0) {
      for (var yi = 0; yi < wl.length; yi++) {
        var yb = baseVerbForm(wl[yi].lower);
        if (yb && wl[yi].lower === yb && yb !== 'be') {
          setWord(wl[yi], pastForm(yb), 'tense-yesterday-anchor');
          break;
        }
      }
    }

    // 5) Run-on splitting: long unpunctuated voice transcripts split at
    // "and then <pronoun>" / conjunction + new subject clauses.
    var hasTerminator = words.some(function (t) {
      return t.punct && /[.!?]/.test(t.text);
    });
    if (!hasTerminator && wordList().length >= 10) {
      var out = [], sinceBreak = 0;
      for (var ri = 0; ri < words.length; ri++) {
        var tok2 = words[ri];
        var n1 = words[ri + 1], n2 = words[ri + 2], n3 = words[ri + 3];
        var isAndThen = !tok2.punct && tok2.lower === 'and' &&
          n1 && !n1.punct && n1.lower === 'then' &&
          n2 && !n2.punct && SETS.pronouns.has(n2.lower);
        var isConjSubject = !tok2.punct &&
          ['and', 'but', 'so'].indexOf(tok2.lower) >= 0 &&
          n1 && !n1.punct && SETS.pronouns.has(n1.lower) &&
          n2 && !n2.punct && (SETS.auxiliaries.has(n2.lower) ||
            baseVerbForm(n2.lower));
        if (sinceBreak >= 3 && (isAndThen || isConjSubject)) {
          out.push({ text: '.', punct: true, inserted: true });
          note('(run-on)', '.', 'run-on-split',
               'Voice run-on split into sentences.');
          if (isAndThen) ri += 1; // drop "and then"
          else ri += 0;           // drop conjunction below
          sinceBreak = 0;
          continue; // conjunction token itself is dropped
        }
        out.push(tok2);
        if (!tok2.punct) sinceBreak++;
      }
      words = out;
    }

    // 6) Rebuild with capitalization + terminal punctuation.
    var sentencesText = [], cur = [];
    words.forEach(function (tok) {
      if (tok.punct && /[.!?]/.test(tok.text)) {
        cur.push(tok); sentencesText.push(cur); cur = [];
      } else cur.push(tok);
    });
    if (cur.length) sentencesText.push(cur);
    var rebuilt = sentencesText.map(function (sent) {
      var hasTerm = sent.length && sent[sent.length - 1].punct &&
        /[.!?]/.test(sent[sent.length - 1].text);
      var text = '';
      sent.forEach(function (tok, idx) {
        if (tok.punct) { text += tok.text; return; }
        var w2 = tok.text;
        if (tok.lower === 'i') w2 = 'I';
        else if (PROPER_WORDS[tok.lower] && idx > 0) {
          w2 = PROPER_WORDS[tok.lower];
        }
        if (idx === 0 || (sent[idx - 1] && sent[idx - 1].punct &&
            /[.!?]/.test(sent[idx - 1].text))) {
          var cap = w2.charAt(0).toUpperCase() + w2.slice(1);
          if (cap !== w2) {
            note(w2, cap, 'capitalization', 'Sentence-initial capital.');
            w2 = cap;
          }
        }
        text += (text && !/[(["']$/.test(text) ? ' ' : '') + w2;
      });
      text = text.trim();
      if (text && !hasTerm && opts.terminalPunctuation !== false) {
        var alloc = allocate(text);
        var term = alloc.grammar.interrogative ? '?' : '.';
        note('(end)', term, 'terminal-punctuation');
        text += term;
      }
      return text;
    }).filter(Boolean).join(' ');

    return { input: input, corrected: rebuilt,
             changed: rebuilt !== input.trim(),
             corrections: corrections, unknown: unknown,
             allocation: allocate(rebuilt),
             lexiconSize: LEXICON.size };
  }
  function check(text, opts) {
    var c = correct(text, opts);
    return { input: c.input, corrected: c.corrected, changed: c.changed,
             corrections: c.corrections, unknown: c.unknown,
             allocation: c.allocation };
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
    correct: correct,
    check: check,
    spell: spell,
    isKnownWord: isKnownWord,
    vowelPattern: vowelPattern,
    registerLexicon: registerLexicon,
    harvestWordNet: harvestWordNet,
    loadLexiconAssets: loadLexiconAssets,
    lexiconSize: lexiconSize,
    SPELLING_RULES: SPELLING_RULES,
    mergeIntoGrammarDict: mergeIntoGrammarDict
  };
  Object.freeze(api);

  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (root) {
    root.AutumnGrammarReference = api;
    // Local assets only: same-origin lexicon JSON + already-loaded
    // WordNet buckets. No outside connector for spell checking.
    if (typeof document !== 'undefined' &&
        root.AUTUMN_GRAMMAR_LEXICON !== false) {
      loadLexiconAssets().catch(function () {});
      var harvestTries = 0;
      var harvestTimer = setInterval(function () {
        harvestWordNet();
        if (++harvestTries >= 30) clearInterval(harvestTimer);
      }, 1000);
    }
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
