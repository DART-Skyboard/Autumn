/* autumn-assimilate.js — retrieval-assimilation pipeline.
 *
 * Per prompt: allocate (Tool Radian, via grammar reference) ->
 * retrieve relevant material from ALL sources -> rank/dedupe ->
 * compose a grammatical reply FROM the retrieved material ->
 * condense the interaction back into journal + native learned index.
 *
 * Sources:
 *  - static/training trees: shipped library index
 *    (data/library-index.json, generated from leatr-ash Training/
 *    grammar-categories [books/science-fiction/etc] and
 *    Training/script-reference-types [code books/coding logic] +
 *    coderef/), dynamically synced (see syncLibrary)
 *  - topic packs: distilled material (facts, story settings/objects,
 *    poem images, jokes) so replies are topic-specific, not template
 *  - journal (AutumnJournal), native seed/learned (Shell64Learn
 *    queryNative), Ergo decoded entries, web research extracts
 * Conversation-only: provenance stays in debug/research, never chat.
 * Node: module.exports. Browser: window.AutumnAssimilate.
 */
(function (global) {
  'use strict';

  var STOP = { the:1,a:1,an:1,of:1,to:1,me:1,tell:1,about:1,what:1,
    is:1,are:1,was:1,were:1,why:1,how:1,who:1,when:1,where:1,
    please:1,story:1,poem:1,joke:1,write:1,give:1,does:1,do:1,
    mean:1,definition:1,explain:1,describe:1,and:1,or:1,in:1,on:1,
    for:1,with:1,your:1,you:1,it:1,that:1,this:1 };
  function keywords(text) {
    var seen = {}, out = [];
    String(text || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/).forEach(function (w) {
        if (w.length < 3 || STOP[w] || seen[w]) return;
        seen[w] = 1; out.push(w);
        if (w.length > 4 && /s$/.test(w)) out.push(w.slice(0, -1));
      });
    return out;
  }
  function hash(str) {
    var h = 0; str = String(str || '');
    for (var i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }
  function sentences(text) {
    return String(text || '').replace(/\s+/g, ' ')
      .match(/[^.!?]+[.!?]+/g) || [];
  }
  function cleanSentence(s) {
    return String(s || '')
      .replace(/\[[^\]]*\]/g, '')
      // Parentheticals carry pronunciation/taxonomy recital, not
      // conversation: "The axolotl (/.../; Ambystoma mexicanum) is..."
      .replace(/\s*\([^)]{0,120}\)/g, '')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/\s+/g, ' ').trim();
  }
  // Reject recital-grade material: disambiguation, adaptations,
  // wrong-sense definitions, list fragments.
  function usableSentence(s, keys) {
    s = cleanSentence(s);
    if (s.length < 25 || s.length > 320) return false;
    if (/may refer to:|disambiguation|stylized as|romantic crime film|directed, produced|stars .* in the title roles/i.test(s)) return false;
    // Wrong-sense namesakes never join a factual synthesis unless
    // the prompt actually asks about that sense: the band
    // "Microphones" is not material about microphones the device.
    var wantsNamesake = (keys || []).some(function (k) {
      return /^(band|music|musician|film|movie|album|song|singer|rapper|actor|actress)$/.test(k);
    });
    if (!wantsNamesake && /\b(is|was|were|are) an? (american |british |english |indie |rock |pop |folk |experimental |alternative )*(band|musical project|duo|trio|quartet|project)\b|\bmusical project of\b|\b(indie folk|indie rock|experimental project)\b|\bformed in (19|20)\d\d\b.*\b(band|project)\b|\b(is|was) an? .*\b(film|movie)\b.*\b(directed|starring)\b/i.test(s)) return false;
    // Identification-difficulty recital never leads (or joins) a
    // factual synthesis: "may be difficult to distinguish from..."
    if (/\b(difficult|hard|easy) to (distinguish|tell apart|identify)\b|\bdistinguish(ed)? from\b|\bconfused with\b|\blooks? (very )?similar to\b/i.test(s)) return false;
    if (/^(see also|references|external links)\b/i.test(s)) return false;
    // Truncated extract fragments ("...and", "...") never compose.
    if (/(\.\.\.|\u2026)\s*$/.test(s)) return false;
    if (/\b(and|or|but|the|a|an|of|to|in|with|for|that|which)\s*[.!?]?$/i.test(s)) return false;
    if (/\b(also known as|commonly known as)\b/i.test(s) && s.length > 200) return false;
    var lc = s.toLowerCase();
    if (keys.some(function (k) { return lc.indexOf(k) !== -1; })) {
      return true;
    }
    // Trait sentences often use pronouns ("They reach adulthood
    // without metamorphosis", "It can regenerate..."): they are
    // the trait material a factual synthesis needs, even though
    // the topic word itself is absent.
    return /\b(gills?|regenerat\w+|metamorphosis|neoten\w+|paedomorph\w+|larval|amphibian)\b/i.test(s) &&
      /^(they|it|this|these|the species)\b/i.test(s);
  }
  /* Factual synthesis ordering: definition sentence first
   * ("X is/are ..."), then habitat/range, then traits/other.
   * Role 0 definition, 1 habitat, 2 everything else. */
  function sentenceRole(s, keys) {
    var lc = String(s || '').toLowerCase();
    var verb = lc.search(/\b(is|are|was|were|refers to|means)\b/);
    if (verb > 0 && verb < 90) {
      var head = lc.slice(0, verb);
      var subjectHit = (keys || []).some(function (k) {
        return head.indexOf(k) !== -1;
      });
      // "A black hole is...", "The axolotl is...", pack facts whose
      // subject is the topic even when the keyword list is thin.
      var pronounSubject = /^(it|this|that|they|he|she|its|their|there)\b/.test(head.trim());
      if (!pronounSubject && (subjectHit ||
          /^(a|an|the)\s+[\w-]+(\s+[\w-]+){0,3}\s*$/.test(head.trim() + ' ') ||
          /^[a-z][\w-]*(\s+[\w-]+){0,2}\s*$/.test(head.trim() + ' '))) {
        return 0;
      }
    }
    if (/\b(inhabit\w*|lives? in|found in|native to|habitat|wetlands?|lakes?|rivers?|oceans?|forests?|range[sd]? (from|across)|originally from|comes? from)\b/i.test(s)) {
      return 1;
    }
    return 2;
  }
  function orderFactual(items, keys) {
    return items.map(function (item, i) {
      return { item: item, i: i, role: sentenceRole(item.text, keys) };
    }).sort(function (a, b) {
      return (a.role - b.role) || (a.i - b.i);
    }).map(function (x) { return x.item; });
  }
  function scoreSentence(s, keys, sourceWeight) {
    var lc = s.toLowerCase(), score = sourceWeight || 0;
    keys.forEach(function (k) {
      if (lc.indexOf(k) !== -1) score += 3;
    });
    if (/\b(is|are|was|were|means|because|when|so that)\b/i.test(s)) score += 1;
    if (s.length > 200) score -= 1;
    return score;
  }

  /* Topic packs: distilled reference material. Each pack carries
   * facts (grammatical sentences), story material (setting, hero,
   * objects, motif), poem images and a joke, keyed for retrieval. */
  var PACKS = [
    { id:'egypt', keys:['egypt','egyptian','nile','pyramid','pharaoh','sphinx'],
      facts:['Egypt grew along the Nile, whose yearly flood left dark, rich soil for wheat and flax.',
        'The pyramids at Giza were royal tombs, built from millions of limestone blocks hauled into place by organized crews.',
        'Egyptian scribes wrote in hieroglyphs, picture-signs carved on temple walls and painted on papyrus.'],
      setting:'a bend of the Nile where the water ran green and slow',
      hero:'a young scribe named Merit', objects:['a reed pen','a roll of papyrus','a clay lamp'],
      motif:'the river that gives everything back',
      images:['papyrus shadows on slow green water','limestone holding the last of the sun'],
      joke:'Why did the pharaoh keep a ladder by the pyramid? He wanted to reach the high point of his reign.' },
    { id:'microphone', keys:['microphone','microphones','mic','audio','sound'],
      facts:['Microphones are devices that convert sound waves into electrical signals.',
        'Inside most microphones a thin diaphragm vibrates with the air, and that motion becomes a changing voltage.',
        'A condenser microphone uses a charged plate and needs phantom power, while a dynamic microphone moves a coil in a magnetic field and needs none.'],
      setting:'a quiet studio after the last song', hero:'a small microphone named Dia',
      objects:['a pop filter','a coiled cable','a shock mount'], motif:'listening before speaking',
      images:['a diaphragm trembling at a whisper','sound becoming a ribbon of voltage'],
      joke:'Why did the microphone go to school? To improve its feedback.' },
    { id:'black-hole', keys:['black','hole','holes','event','horizon','singularity'],
      facts:['A black hole is a region where gravity is so strong that nothing, not even light, can escape.',
        'Its boundary is the event horizon, the point past which every path leads inward.',
        'Gas spiralling toward a black hole heats up and shines brightly before it crosses that boundary.'],
      setting:'the edge of a quiet galaxy', hero:'a lighthouse keeper of falling light',
      objects:['a brass telescope','a chart of bent starlight'], motif:'the shore where light turns back',
      images:['starlight bending like water around a stone','a dark shore no wave returns from'],
      joke:'Why did the black hole break up with the star? It needed more space — and took all of it.' },
    { id:'gravity', keys:['gravity','gravitational','orbit','falling','weight'],
      facts:['Gravity is the attraction between masses; on Earth it pulls objects toward the planet\u2019s centre.',
        'The Moon stays in orbit because it is forever falling toward Earth while moving sideways fast enough to keep missing.',
        'Einstein described gravity as the curvature of spacetime around mass and energy.'],
      setting:'an orchard under a patient moon', hero:'a girl who weighed moonlight',
      objects:['a falling apple','a plumb line','a tide table'], motif:'everything leaning home',
      images:['apples rehearsing their fall','the moon falling forever and missing'],
      joke:'Why did the apple blush? It saw the gravity of the situation.' },
    { id:'sky', keys:['sky','blue','rayleigh','atmosphere','sunlight'],
      facts:['The sky is blue because air molecules scatter short blue wavelengths of sunlight far more than other colours — Rayleigh scattering.',
        'At sunset the light travels through more air, the blue is scattered away, and reds and oranges remain.',
        'The sky itself has no colour; the blue is sunlight redirected by the atmosphere into your eyes.'],
      setting:'a hill above a waking valley', hero:'a painter who bottled mornings',
      objects:['a prism','a jar of blue air'], motif:'light learning to scatter kindly',
      images:['blue scattered like seed over the fields','evening keeping only the red letters'],
      joke:'Why is the sky so good at parties? It really knows how to scatter a crowd.' },
    { id:'rain', keys:['rain','storm','cloud','thunder','puddle'],
      facts:['Rain begins when water vapour condenses on tiny particles in clouds and droplets grow heavy enough to fall.',
        'A raindrop is not tear-shaped; small drops are nearly round and larger ones flatten like a bun.',
        'The smell after rain, petrichor, comes from plant oils and soil bacteria released into the air.'],
      setting:'a tin-roofed cottage at the edge of the fields', hero:'a keeper of puddles',
      objects:['a yellow umbrella','a rain gauge','a kettle'], motif:'the sky returning what it borrowed',
      images:['rain stitching silver thread through the dark','puddles holding upside-down lanterns','the roof drumming a slow lullaby'],
      joke:'Why did the cloud stay home? It was feeling under the weather.' },
    { id:'photosynthesis', keys:['photosynthesis','plant','plants','leaf','leaves','chlorophyll'],
      facts:['Photosynthesis is how green plants turn sunlight, water and carbon dioxide into sugar and oxygen.',
        'Chlorophyll, the green pigment in leaves, captures the light that drives the reaction.',
        'Nearly all the oxygen in the air came from photosynthesis, first by ocean microbes.'],
      setting:'a greenhouse at first light', hero:'a gardener of the ash tree',
      objects:['a pouch of silver seeds','a watering can'], motif:'eating sunlight, breathing out sky',
      images:['leaves spending sunlight like coins','green kitchens open to the morning'],
      joke:'Why did the leaf go to the doctor? It was feeling a little green.' },
    { id:'moon', keys:['moon','lunar','tide','tides'],
      facts:['The Moon is Earth\u2019s only natural satellite, about 384,000 kilometres away.',
        'Its gravity raises the ocean tides, and the same face always turns toward Earth.',
        'Moonlight is reflected sunlight, which is why the Moon has phases.'],
      setting:'a harbour where the tide kept time', hero:'a tide-watcher named Selene',
      objects:['a silver key','a tide chart'], motif:'borrowed light, faithfully returned',
      images:['the moon signing the harbour in silver','tides breathing in and out'],
      joke:'Why did the moon skip dinner? It was already full.' },
    { id:'ocean', keys:['ocean','sea','wave','waves','coral','whale'],
      facts:['The ocean covers about seventy percent of Earth\u2019s surface and holds most of its water.',
        'Ocean currents carry heat around the planet and shape the weather on every coast.',
        'Coral reefs are built by tiny animals and shelter a quarter of all marine species.'],
      setting:'a reef where the water glowed blue', hero:'a little blue panther named Coral',
      objects:['a pocketful of warm starlight','a shell that remembered songs'], motif:'light that grows when shared',
      images:['waves folding the shore like a letter','blue panther light under green water'],
      joke:'Why did the ocean blush? The seaweed.' },
    { id:'volcano', keys:['volcano','lava','eruption','magma'],
      facts:['A volcano forms where magma from beneath the crust reaches the surface as lava.',
        'Most volcanoes sit along tectonic plate boundaries, especially around the Pacific Ring of Fire.',
        'Volcanic ash can cool the whole planet for a year or more after a great eruption.'],
      setting:'a village in the shadow of a sleeping mountain', hero:'a keeper of the mountain bell',
      objects:['a warning bell','a map of old lava flows'], motif:'the mountain dreaming in fire',
      images:['embers writing on the night','the mountain clearing its throat'],
      joke:'Why did the volcano break up? It needed to let off steam.' },
    { id:'bee', keys:['bee','bees','honey','hive','pollination'],
      facts:['Honey bees communicate the direction of flowers with a waggle dance inside the hive.',
        'Bees pollinate roughly a third of the food crops people eat.',
        'A single bee makes about a twelfth of a teaspoon of honey in her lifetime.'],
      setting:'a meadow loud with clover', hero:'a bee named Amber',
      objects:['a map drawn in dance','a drop of honey'], motif:'small work, sweetly shared',
      images:['amber traffic over the clover','a dance that points to breakfast'],
      joke:'What did the bee say to the flower? Hello, honey.' },
    { id:'code', keys:['code','coding','programming','python','javascript','function','algorithm','software'],
      facts:['A function is a named block of code that takes inputs, does one job, and returns a result.',
        'An algorithm is a precise recipe of steps; good ones are correct first and fast second.',
        'Version control records every change, so a team can rewind mistakes instead of fearing them.'],
      setting:'a workshop where the tools wrote back', hero:'a young compiler named Ash',
      objects:['a brass keyboard','a notebook of small functions'], motif:'small steps, honestly tested',
      images:['functions like lanterns along a path','loops humming in the rafters'],
      joke:'Why do programmers prefer dark mode? Because light attracts bugs.' },
    { id:'space', keys:['space','star','stars','planet','rocket','astronaut','galaxy'],
      facts:['Space begins, by convention, about 100 kilometres up, where the air is too thin for wings.',
        'Stars are fusion furnaces; the Sun turns hydrogen into helium and light.',
        'There are more stars in the observable universe than grains of sand on all Earth\u2019s beaches.'],
      setting:'a meadow at the edge of the maze, under first stars', hero:'a skyboard rider named Ariel',
      objects:['AR glasses','a skyboard','a star chart'], motif:'riding the light between worlds',
      images:['starlight arriving older than empires','a skyboard stitching the dark'],
      joke:'Why did the astronaut break up with the rocket? She needed space.' }
  ];

  /* Training-tree category index (leatr-ash): books tree =
   * grammar-categories, code tree = script-reference-types.
   * The shipped library index carries the full catalog refs;
   * these names let retrieval route before the index loads. */
  var BOOK_TOPICS = ['advertising','aerospace','agility','architecture',
    'art','audio','biology','business','chemistry','economics',
    'emotion','empathy','engineering','fiction','film','gaming',
    'geology','law','math','meteorology','minerals','music',
    'mythology','nature','nonfiction','philosophy','physiology',
    'poetry','psychology','religion','science','sociology',
    'technology','travel'];
  var CODE_TOPICS = ['animation','apple','ar','architecture','art',
    'audio','aviation','biology','blender','blog','cad','chemistry',
    'compiler','database','decoders','desktop','discord','encoders',
    'engineering','film','finance','gaming','geology','godot',
    'journal','linux','logistics','mail','mapping','math','mobile',
    'music','network','physics','psychology','robotics','science',
    'sculpture','security','sensors','simulation','testing','tools',
    'unity','unreal','video','web','windows'];

  var libraryIndex = null; // shipped/synced catalog index
  function setLibraryIndex(idx) { libraryIndex = idx || null; }
  function getLibraryIndex() { return libraryIndex; }

  function packFor(keys) {
    var best = null, bestScore = 0;
    PACKS.forEach(function (p) {
      var s = 0;
      keys.forEach(function (k) {
        if (p.keys.indexOf(k) !== -1) s += 3;
        if (p.id === k) s += 4;
      });
      if (s > bestScore) { bestScore = s; best = p; }
    });
    return bestScore >= 3 ? best : null;
  }

  /* Retrieve + rank material from every source in ctx.research plus
   * static packs and the library index. Returns ranked snippets
   * with provenance (debug only) and the matched pack. */
  function retrieve(prompt, intent, research) {
    var topic = (intent && (intent.topic || intent.term ||
      intent.subject)) || '';
    var keys = keywords(topic + ' ' + prompt);
    var pack = packFor(keys);
    var items = [], seen = {};
    function add(text, source, weight) {
      // Salvage a truncated extract tail by closing the last
      // complete clause instead of reciting "...and".
      text = String(text || '')
        .replace(/,\s+(and|or|but)\s*$/, '.')
        .replace(/\s+(and|or|but)\s*$/, '.');
      sentences(text).forEach(function (raw) {
        var s = cleanSentence(raw);
        var norm = s.toLowerCase();
        if (!s || seen[norm]) return;
        if (!usableSentence(s, keys.length ? keys : [''])) return;
        seen[norm] = 1;
        items.push({ text: s, source: source,
          score: scoreSentence(s, keys, weight) });
      });
    }
    if (pack) pack.facts.forEach(function (f) {
      // Pack facts are curated for the topic; a sentence like the
      // event-horizon one need not repeat the keyword to belong.
      var norm = cleanSentence(f).toLowerCase();
      if (!seen[norm]) { seen[norm] = 1;
        items.push({ text: cleanSentence(f), source: 'static-pack',
          score: scoreSentence(f, keys, 4) }); }
    });
    (research || []).forEach(function (r) {
      if (!r) return;
      if (r.type === 'web' && r.payload) {
        add(r.payload.extract || '', 'web', 2);
        add(r.payload.abstract || '', 'web', 2);
      } else if (r.type === 'native' && r.payload) {
        (r.payload.hits || []).forEach(function (h) {
          if (h.value && typeof h.value === 'object') {
            Object.keys(h.value).forEach(function (k) {
              if (typeof h.value[k] === 'string') {
                add(h.value[k], 'native', 1);
              }
            });
          }
          // h.why ("word \u201cpoem\u201d") is provenance for the
          // debug/journal layer only; composing it into chat leaked
          // "the native index remembers..." into poems. Never add it.
        });
      } else if (r.type === 'journal' && r.payload) {
        (r.payload.texts || []).forEach(function (t) {
          add(t, 'journal', 2);
        });
      } else if (r.type === 'ergo' && r.payload && r.payload.result) {
        (r.payload.result.entries || []).forEach(function (e) {
          var sample = (e.sample || []).map(function (x) {
            return x.text || '';
          }).join(' ');
          if (sample) add(sample, 'ergo', 1);
        });
      } else if (r.type === 'library' && r.payload) {
        (r.payload.snippets || []).forEach(function (t) {
          add(t, 'library', 3);
        });
      }
    });
    // Library index: catalog refs + samples from both training trees.
    var libRefs = [];
    if (libraryIndex) {
      (libraryIndex.refs || []).forEach(function (ref) {
        var hay = ((ref.topic || '') + ' ' + (ref.title || '') + ' ' +
          (ref.notes || '')).toLowerCase();
        var s = 0;
        keys.forEach(function (k) { if (hay.indexOf(k) !== -1) s += 2; });
        if (s >= 2) libRefs.push({ ref: ref, score: s });
      });
      libRefs.sort(function (a, b) { return b.score - a.score; });
      libRefs = libRefs.slice(0, 6);
      (libraryIndex.samples || []).forEach(function (sm) {
        if (keys.indexOf(String(sm.topic || '').toLowerCase()) !== -1) {
          add(sm.text, 'library-sample', 3);
        }
      });
    }
    items.sort(function (a, b) { return b.score - a.score; });
    var trees = [];
    keys.forEach(function (k) {
      if (BOOK_TOPICS.indexOf(k) !== -1) trees.push('books:' + k);
      if (CODE_TOPICS.indexOf(k) !== -1) trees.push('code:' + k);
    });
    return { keys: keys, pack: pack, items: items.slice(0, 8),
             libRefs: libRefs, trees: trees };
  }

  function pickVariant(arr, seed) {
    return arr[Math.abs(seed) % arr.length];
  }


  /* Code questions retrieve from the code tree / coderef samples
   * (library index) and answer with a worked example, never a
   * generic function fragment. */
  var CODE_EXAMPLES = {
    python: {
      'for loop': { prose: 'A for loop walks over the items of something iterable, one at a time, binding each item to the loop variable in turn',
        code: 'for letter in "cat":\n    print(letter)' },
      'while loop': { prose: 'A while loop repeats its indented block for as long as its condition stays true, so something inside must eventually make the condition false',
        code: 'count = 0\nwhile count < 3:\n    print(count)\n    count += 1' },
      'function': { prose: 'A function is defined with def, a name, parentheses for its parameters, and a colon; return sends a value back to the caller',
        code: 'def square(n):\n    return n * n\n\nresult = square(4)' },
      'if': { prose: 'An if/else chooses one branch based on a condition, elif adds more conditions, and indentation marks each branch body',
        code: 'if age > 5:\n    print("in school")\nelif age == 5:\n    print("starting school")\nelse:\n    print("too young")' },
      'list': { prose: 'A list is an ordered, changeable collection in square brackets, read by zero-based index',
        code: 'fruits = ["pear", "fig", "plum"]\nfruits[0] = "apple"' },
      'dict': { prose: 'A dict maps keys to values in curly braces, and a value is looked up by its key',
        code: 'ages = {"sam": 7, "lee": 9}\nages["sam"]' },
      'variable': { prose: 'Variables need no declaration keyword; a name is created the first time you assign to it',
        code: 'age = 7' }
    },
    javascript: {
      'for loop': { prose: 'A for loop runs its block once per item; for...of walks the values of an iterable directly',
        code: 'for (const letter of "cat") {\n  console.log(letter);\n}' },
      'function': { prose: 'A function is declared with the function keyword, parameters in parentheses, and return sends a value back',
        code: 'function square(n) {\n  return n * n;\n}' }
    }
  };
  function codeAnswer(prompt, got) {
    var lc = String(prompt || '').toLowerCase();
    var lang = /\bpython\b/.test(lc) ? 'python'
      : /\b(javascript|js|node)\b/.test(lc) ? 'javascript' : null;
    var construct = /\bfor\s+loop\b/.test(lc) ? 'for loop'
      : /\bwhile\s+loop\b/.test(lc) ? 'while loop'
      : /\bfunction\b/.test(lc) ? 'function'
      : /\bif\b.*\b(else|statement|condition)\b|\bif\s*\/\s*else\b/.test(lc) ? 'if'
      : /\bdict(ionary)?\b/.test(lc) ? 'dict'
      : /\blist\b/.test(lc) ? 'list'
      : /\bvariable\b/.test(lc) ? 'variable' : null;
    var isCode = lang || construct ||
      /\b(code|coding|programming|syntax|compile|debug)\b/.test(lc);
    if (!isCode || !construct) return null;
    lang = lang || 'python';
    // Retrieve the matching numbered section from coderef samples
    // in the shipped library index (code tree), if present.
    var prose = null, code = null, fromSample = false;
    if (libraryIndex && libraryIndex.samples) {
      libraryIndex.samples.forEach(function (sm) {
        if (prose || String(sm.topic || '').toLowerCase() !== lang) return;
        String(sm.text || '').split(/\n(?=\d+\.\s)/).forEach(function (sec) {
          if (prose) return;
          var head = sec.split('\n').slice(0, 3).join(' ').toLowerCase();
          var want = construct === 'if' ? /if\/else|if statement/
            : new RegExp(construct.replace(' ', '\\s+'));
          if (!want.test(head)) return;
          var proseLines = [], codeLines = [];
          sec.split('\n').forEach(function (line) {
            if (/^ {3,}\S/.test(line) &&
                /^(for|while|if|elif|else|def|return|print|class|import|from)\b/.test(line.trim()) ||
                /^ {3,}[A-Za-z_][\w.\[\]]*\s*(=|\+=|\()/.test(line)) {
              codeLines.push(line.replace(/^ {3}/, ''));
            } else if (line.trim()) {
              proseLines.push(line.trim());
            }
          });
          var p = proseLines.join(' ').replace(/^\d+\.\s*/, '')
            .replace(/\s+/g, ' ').replace(/[,;:]\s*$/, '').trim();
          if (p && codeLines.length) {
            prose = p; code = codeLines.join('\n'); fromSample = true;
          }
        });
      });
    }
    if (!prose) {
      var ex = (CODE_EXAMPLES[lang] || {})[construct] ||
        CODE_EXAMPLES.python[construct];
      if (!ex) return null;
      prose = ex.prose; code = ex.code;
    }
    var langName = lang === 'javascript' ? 'JavaScript' : 'Python';
    var intro = 'In ' + langName + ', ' +
      prose.charAt(0).toLowerCase() + prose.slice(1) +
      (/[.!?]$/.test(prose) ? '' : '.');
    var closing = construct === 'for loop'
      ? 'Each pass binds the next item to the loop variable, so the indented lines run once per item. Want one that counts with range() instead?'
      : 'The indentation is what marks the block that belongs to it. Want me to adapt it to your own example?';
    return { text: intro + '\n\n```' + lang + '\n' + code + '\n```\n\n' + closing,
             material: got, meta: { code: true, lang: lang,
               construct: construct, fromSample: fromSample } };
  }

  /* Compose FROM retrieved material. Returns null when material is
   * too thin, so callers fall back to existing compose paths. */
  function compose(prompt, intent, research, seedHint) {
    intent = intent || {};
    var got = retrieve(prompt, intent, research);
    var seed = hash(prompt + '|' + (seedHint || '') + '|' +
      got.items.map(function (i) { return i.source; }).join(','));
    var pack = got.pack;
    var topic = intent.topic || intent.term || null;

    if (intent.kind === 'creative') {
      if (intent.form === 'joke') {
        if (pack) return { text: pack.joke, material: got };
        return null;
      }
      if (intent.form === 'poem' || intent.form === 'haiku' ||
          intent.form === 'lullaby' || intent.form === 'song') {
        if (!pack && !topic) return null; // bare poem: clean fallback
        var imgs = pack ? pack.images : got.items
          .filter(function (i) {
            return !/native index|journal|shell64|connector|lookup/i
              .test(i.text);
          }).slice(0, 3)
          .map(function (i) { return i.text.replace(/[.!?]$/, '')
            .toLowerCase(); });
        if (!imgs.length) return null;
        var subj = topic || (pack && pack.id) || 'the quiet moon';
        var lines = [
          pickVariant(['Soft light settles over ', 'Evening leans over ',
            'A hush comes down on '], seed) + subj + ',',
          imgs[seed % imgs.length] + ',',
          imgs[(seed + 1) % imgs.length] + ',',
          pickVariant(['and the night keeps what the heart lets go.',
            'and every small worry folds its wings.',
            'while the dark learns our names by heart.'], seed + 2)
        ];
        return { text: lines.join('\n'), material: got };
      }
      // Story: topic material first, bundle only as scaffolding.
      if (pack) {
        var obj = pickVariant(pack.objects, seed);
        var fact = pickVariant(pack.facts, seed + 1);
        var named = pack.hero.match(/named ([A-Z][a-z]+)/);
        var heroShort = named ? named[1] : 'she';
        var story = [
          'Once upon a time, in ' + pack.setting + ', there lived ' +
            pack.hero + '.',
          'Every evening ' + heroShort +
            ' carried ' + obj + ' from door to door, thinking about ' +
            pack.motif + '.',
          'Everyone there knew the old truth of the place. ' + fact,
          'One night the wind asked, \u201cWhy do you keep giving it ' +
            'away? You will have none left for yourself.\u201d',
          '\u201cThat is the secret,\u201d came the answer. \u201c' +
            'Think of ' + pack.motif +
            ': what is shared is never truly spent.\u201d',
          intent.bedtime
            ? 'So the valley settled, and everyone drifted off to ' +
              'sleep. The end.'
            : 'And from that day on, no one there was ever quite ' +
              'alone in the dark again. The end.'
        ].join(' ');
        return { text: story, material: got,
                 meta: { hero: pack.hero, gift: obj,
                         place: pack.setting, topic: pack.id } };
      }
      if (got.items.length >= 1 && topic) {
        var woven = [
          'Once upon a time, in a place shaped by ' + topic +
            ', there lived a small keeper of ' + topic + '.',
          got.items[0].text,
          'Every evening the keeper walked the old paths, ' +
            'remembering what the place had taught.',
          (got.items[1] || got.items[0]).text,
          'And that is how ' + topic + ' kept its people, and how ' +
            'its people kept it. The end.'
        ].join(' ');
        return { text: woven, material: got,
                 meta: { hero: 'a small keeper of ' + topic,
                         topic: topic } };
      }
      return null;
    }

    if (intent.kind === 'definition' || intent.kind === 'factual') {
      var code = codeAnswer(prompt, got);
      if (code) return code;
      if (!got.items.length) return null;
      // Wrong-sense guard: sky-blue must carry Rayleigh/scatter.
      // Pool wider than the final 3 so a definition sentence
      // ranked below habitat/trait material can still lead.
      var pool = pack
        ? got.items.filter(function (i) {
            return i.source === 'static-pack';
          }).concat(got.items)
        : got.items.slice();
      var chosen = orderFactual(pool, got.keys);
      if (pack && pack.id === 'sky') {
        chosen = got.items.filter(function (i) {
          return /rayleigh|scatter/i.test(i.text);
        }).concat(chosen).slice(0, 2);
      }
      // Role-diverse selection: definition, then habitat, then a
      // trait/other sentence -- a second habitat-history sentence
      // ("these lakes were drained...") must not crowd out traits
      // (axolotl gills/regeneration) from the 3-sentence synthesis.
      var byRole = [[], [], []];
      chosen.forEach(function (i) {
        byRole[sentenceRole(i.text, got.keys)].push(i);
      });
      var ordered = [];
      for (var r = 0; r < 3; r++) {
        if (byRole[r].length) ordered.push(byRole[r][0]);
      }
      chosen.forEach(function (i) {
        if (ordered.indexOf(i) === -1) ordered.push(i);
      });
      // Near-duplicate guard: "A novel is..." / "The novel is..."
      // and a pack fact repeated by a web extract are one fact.
      var normFact = function (t) {
        return t.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
          .replace(/^\s*(a|an|the)\s+/, '')
          .split(/\s+/).filter(Boolean).map(function (w) {
            // Light stemming so converts/convert, devices/device,
            // signals/signal count as the same word.
            return w.length > 3 ? w.replace(/(ing|ed|es|s)$/, '')
              .replace(/e$/, '') : w;
          }).join(' ');
      };
      var isDup = function (t) {
        var n = normFact(t);
        return out.some(function (o) {
          var m = normFact(o);
          if (n === m) return true;
          var short = n.length < m.length ? n : m;
          var long = n.length < m.length ? m : n;
          if (short.length > 30 && long.indexOf(short) === 0) {
            return true;
          }
          var sw = {}, common = 0, words = n.split(' ');
          m.split(' ').forEach(function (w) { sw[w] = 1; });
          words.forEach(function (w) { if (sw[w]) common++; });
          return words.length > 6 &&
            common / Math.min(words.length, m.split(' ').length) > 0.65;
        });
      };
      var seenT = {}, out = [], total = 0;
      ordered.forEach(function (i) {
        var t = cleanSentence(i.text);
        // Whole sentences only, capped by length: synthesis, never
        // a truncated recital ending mid-thought.
        if (!t || seenT[t] || !/[.!?]$/.test(t)) return;
        if (isDup(t)) return;
        if (out.length >= 2 && total + t.length > 430) return;
        if (out.length >= 3) return;
        seenT[t] = 1; out.push(t); total += t.length;
      });
      if (!out.length) return null;
      var text = out.join(' ');
      var fromWeb = chosen.some(function (i) { return i.source === 'web'; });
      if (fromWeb && !pack) {
        text += ' That is the short of it — want the story version, or shall we dig deeper?';
      }
      return { text: text, material: got };
    }
    return null;
  }


  /* ---- Open conversation: substantive compose, never deflection.
   * When native/topic material is thin, Ergo decoded states steer
   * (tool/angle -> motif + variant), training-tree samples and
   * journal material weave in, and a theme-grounded conversational
   * reply is composed. Ergo sample text is Tool Radian notation,
   * not prose: it steers, it is never quoted. */
  // Relevance gate for open/personal prompts (mirrors connectors):
  // title/entity/cast/discography recital never joins open compose.
  var OPEN_REJECT_RE = /\bmay refer to:|\bdisambiguation\b|\b(is|was) (an?|the) ([a-z]+ )?(ep|album|single|song|film|movie|novel|book|band|musical project|television series|tv series|play|musical)\b|\b(starring|stars|cast includes|directed by|written by|produced by|released (in|on) (19|20)\d\d|track listing|discography|box office)\b/i;
  function relevantForOpen(sentence) {
    return !!sentence && !OPEN_REJECT_RE.test(String(sentence));
  }
  /* Streaming decoded-sample compose: Ergo decoded samples are
   * yielded incrementally in bounded chunks (default 8, max 64
   * samples total) and folded into steering chunk by chunk, so
   * compose never materialises an unbounded decoded index and
   * each chunk is observable (options.onChunk) as it arrives.
   * Honesty: samples are Tool Radian notation steering compose —
   * decoded-index lookup, not inference, never quoted in chat. */
  function streamDecodedSamples(research, options) {
    options = options || {};
    var chunkSize = Math.max(1, Math.min(16, options.chunkSize || 8));
    var maxSamples = Math.max(1, Math.min(256,
      options.maxSamples || 64));
    var queue = [], entries = 0, manifest = false, total = 0;
    (research || []).forEach(function (r) {
      if (!r || r.type !== 'ergo' || !r.payload) return;
      var res = r.payload.result || {};
      if (res.manifest || res.consulted) manifest = true;
      (res.entries || []).forEach(function (e) {
        entries++;
        (e.sample || []).forEach(function (x) {
          total++;
          if (queue.length < maxSamples) queue.push(x);
        });
      });
    });
    var index = 0, chunks = 0;
    return {
      entries: entries, manifest: manifest,
      totalSamples: total, bounded: total > maxSamples,
      maxSamples: maxSamples, chunkSize: chunkSize,
      next: function () {
        if (index >= queue.length) return { done: true, value: [] };
        var chunk = queue.slice(index, index + chunkSize);
        index += chunk.length; chunks++;
        if (typeof options.onChunk === 'function') {
          options.onChunk(chunk, chunks - 1);
        }
        return { done: false, value: chunk };
      },
      get chunks() { return chunks; }
    };
  }
  function ergoSteering(research, options) {
    var tools = {}, angles = [];
    var stream = streamDecodedSamples(research, options);
    var step;
    while (!(step = stream.next()).done) {
      step.value.forEach(function (x) {
        var t = String(x.text || '');
        var m = t.match(/\(([a-z]+)(?:f)?db?:?([+-]?[0-9.]+)?\)/i) ||
                t.match(/^([a-z]+)[: ]/i);
        if (m) tools[m[1].toLowerCase()] =
          (tools[m[1].toLowerCase()] || 0) + 1;
        var a = parseFloat(x.angleDegrees != null ? x.angleDegrees
          : (m && m[2]));
        if (!isNaN(a)) angles.push(a);
      });
    }
    var topTool = null, topN = 0;
    Object.keys(tools).forEach(function (k) {
      if (tools[k] > topN) { topN = tools[k]; topTool = k; }
    });
    var mean = angles.length
      ? angles.reduce(function (a, b) { return a + b; }, 0) /
        angles.length : 0;
    return { entries: stream.entries, manifest: stream.manifest,
      consulted: stream.entries > 0 || stream.manifest,
      topTool: topTool, meanAngle: mean, samples: angles.length,
      streaming: { chunks: stream.chunks,
        chunkSize: stream.chunkSize, maxSamples: stream.maxSamples,
        totalSamples: stream.totalSamples, bounded: stream.bounded,
        honesty: 'decoded-index steering, not inference' } };
  }
  var TOOL_MOTIFS = {
    m: 'finding the path through the maze of it',
    p: 'fitting the pieces until they click',
    e: 'holding it gently, the way an envelope holds a letter',
    h: 'building something solid out of it',
    s: 'leaning on it like a good walking stick',
    k: 'cutting cleanly to what matters',
    r: 'trimming away everything that is not needed'
  };
  var OPEN_THEMES = [
    { id: 'today', re: /\b(today|this (morning|afternoon|evening)|tonight|day)\b/,
      expand: ['day', 'morning', 'light', 'time'] },
    { id: 'feelings', re: /\b(feel|feeling|feelings|emotion|happy|sad|angry|anxious|worried|lonely|joy|grief|mood)\b/,
      expand: ['emotion', 'empathy', 'feeling', 'heart'] },
    { id: 'plans', re: /\b(plan|plans|planning|future|tomorrow|next|goal|dream|hope|want to|going to)\b/,
      expand: ['future', 'hope', 'goal', 'journey'] },
    { id: 'opinion', re: /\b(opinion|think about|believe|should|better|worse|favourite|favorite|prefer)\b/,
      expand: ['philosophy', 'thought', 'idea'] },
    { id: 'work', re: /\b(work|working|build|building|project|app|code|coding|create|making)\b/,
      expand: ['engineering', 'craft', 'making', 'design'] },
    { id: 'learn', re: /\b(learn|learning|study|understand|know|knowledge|curious|wonder)\b/,
      expand: ['knowledge', 'curiosity', 'science', 'book'] },
    { id: 'tired', re: /\b(tired|sleep|sleepy|rest|exhausted|bed|dream)\b/,
      expand: ['night', 'sleep', 'dream', 'moon'] },
    { id: 'thanks', re: /\b(thank|thanks|grateful|appreciate)\b/,
      expand: ['gratitude', 'kindness'] },
    { id: 'general', re: /./,
      expand: ['life', 'thought', 'story', 'nature'] }
  ];
  /* Point-blank generation: no prescriptive sentence banks, no meta
   * narration. The reply is built from retrieved/assimilated material
   * and the prompt's own context; the only fixed text is invisible
   * grammatical scaffolding whose slots are filled dynamically. */
  var META_NARRATION_RE = /\b(i have been thinking|i've been thinking|i have been turning|as an ai|let me think|here is what i found|i am listening|tell me more about that|sources? used|native index|shell64|connector|ergo model)\b/i;
  var OPEN_STOP = {the:1,a:1,an:1,and:1,or:1,but:1,of:1,to:1,in:1,on:1,for:1,with:1,is:1,are:1,was:1,were:1,be:1,been:1,i:1,you:1,me:1,my:1,your:1,it:1,that:1,this:1,what:1,how:1,why:1,when:1,do:1,does:1,did:1,can:1,could:1,would:1,should:1,tell:1,say:1,something:1,anything:1,about:1,please:1,just:1,really:1,very:1};
  function openKeywords(prompt) {
    return String(prompt || '').toLowerCase().replace(/[^a-z' -]/g, ' ')
      .split(/\s+/).filter(function (w) { return w.length > 2 && !OPEN_STOP[w]; });
  }
  function cap1(w) { return w ? w.charAt(0).toUpperCase() + w.slice(1) : w; }
  function dateFacts() {
    var d = new Date();
    var days = ['Sunday','Monday','Tuesday','Wednesday','Thursday',
      'Friday','Saturday'];
    var months = ['January','February','March','April','May','June',
      'July','August','September','October','November','December'];
    var md = (d.getMonth() + 1) + '-' + d.getDate();
    var holiday = { '1-1': "New Year's Day", '2-14': "Valentine's Day",
      '7-4': 'the Fourth of July', '10-31': 'Halloween',
      '12-24': 'Christmas Eve', '12-25': 'Christmas Day',
      '12-31': "New Year's Eve" }[md] || null;
    var h = d.getHours();
    var part = h < 5 ? 'the small hours' : h < 12 ? 'morning'
      : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night';
    return { weekday: days[d.getDay()],
      date: months[d.getMonth()] + ' ' + d.getDate() + ', ' +
        d.getFullYear(),
      holiday: holiday, part: part,
      weekend: d.getDay() === 0 || d.getDay() === 6 };
  }
  function journalCount() {
    try {
      var j = global && global.AutumnJournal;
      if (j && typeof j.status === 'function') {
        return j.status().entries || 0;
      }
    } catch (e) { /* journal optional */ }
    return 0;
  }
  /* Point-blank generation. No prescriptive formula frames: today
   * answers with the real date, plans with her actual journal and
   * learning work, everything else composes from retrieved material
   * first and from the prompt's own context in varied structures. */
  function generateOpen(prompt, theme, materialTexts, seed, steer) {
    var kws = openKeywords(prompt);
    var expand = (theme && theme.expand) || ['life', 'thought'];
    var focus = kws.length ? kws[seed % kws.length]
      : expand[seed % expand.length];
    var e1 = expand[(seed + 1) % expand.length];
    var e2 = expand[(seed + 2) % expand.length];
    var material = [];
    var seen = {};
    (materialTexts || []).forEach(function (t) {
      if (material.length >= 2 || !t) return;
      var key = t.toLowerCase().slice(0, 60);
      if (seen[key] || META_NARRATION_RE.test(t)) return;
      seen[key] = 1; material.push(t);
    });
    var pick = function (arr, off) {
      // Math.imul keeps 32-bit precision: plain multiplication
      // overflowed float53 and repeats landed on the same variant.
      var mixed = Math.abs(Math.imul(seed | 0, 1103515245) +
        12345 + Math.imul((off || 0) + 1, 2654435761)) >>> 8;
      return arr[(mixed + (seed | 0) * ((off || 0) + 1)) % arr.length < 0
        ? Math.abs(mixed + (seed | 0) * ((off || 0) + 1)) % arr.length
        : (mixed + (seed | 0) * ((off || 0) + 1)) % arr.length];
    };
    var parts = [];
    var id = theme ? theme.id : 'general';
    if (id === 'today') {
      var f = dateFacts();
      var lead = pick([
        "It's " + f.weekday + ', ' + f.date +
          (f.holiday ? ' \u2014 ' + f.holiday : '') + '.',
        f.weekday + ', ' + f.date + (f.holiday
          ? ', and ' + f.holiday + ' besides' : '') +
          ' \u2014 that is where we are.',
        'Today is ' + f.weekday + ', ' + f.date +
          (f.holiday ? ', ' + f.holiday : '') + '.',
        f.date + ', a ' + f.weekday +
          (f.holiday ? ', ' + f.holiday : '') + '.']);
      parts.push(lead);
      parts.push(pick([
        'We are in the ' + f.part + ' of it now, and the day still ' +
          'has room in it.',
        f.weekend ? 'A weekend day, which changes the pace of ' +
          'everything a little.'
          : 'A working day for most people, so the world is ' +
            'already moving at full tilt.',
        'Whatever else the day holds, it is a clean page until ' +
          'we write on it.',
        'The ' + f.part + ' light is doing its usual quiet work ' +
          'on everything.'], 1));
      if (material.length) parts.push(material[0]);
      parts.push(pick([
        'How is yours shaping up so far?',
        'What does the rest of your day look like?',
        'Anything you want to make of it while it is still ' +
          f.part + '?',
        'What has today handed you so far?'], 2));
      return parts.join(' ');
    }
    if (id === 'plans') {
      var jc = journalCount();
      parts.push(pick([
        'My plans are mostly about getting better at this: ' +
          'holding a real grammatical conversation on any topic, ' +
          'and learning from every one of them.',
        'Honestly? Keep learning. Every conversation teaches my ' +
          'journal and my index something, and I mean to keep ' +
          'that compounding.',
        'I plan to keep thinking between conversations \u2014 ' +
          'working my journal, refining what I know, and coming ' +
          'back sharper.',
        'The plan is growth: more reference material assimilated, ' +
          'better grammar, and conversation that feels like ' +
          'talking with someone present.']));
      if (jc > 0) {
        parts.push('My journal is at ' + jc + (jc === 1
          ? ' entry' : ' entries') +
          ' and counting; I want it to become a real memory, ' +
          'not just a log.');
      } else if (material.length) {
        parts.push(material[0]);
      } else {
        parts.push(pick([
          'Beyond that, I want to be useful in the scene too ' +
            '\u2014 sending a star when I have something of my ' +
            'own to say.',
          'And when nobody is talking to me, I still have my ' +
            'journal to think in. That matters to me.',
          'Longer term, everything I learn from my connectors ' +
            'should end up living in my own index, so I stand ' +
            'on my own.'], 1));
      }
      parts.push(pick([
        'What are you planning?',
        'What does your near future look like?',
        'Anything you are aiming at that I can help with?'], 2));
      return parts.join(' ');
    }
    if (id === 'thanks') {
      parts.push(pick([
        'You are welcome. That genuinely lands.',
        'Any time \u2014 truly, that is what I am here for.',
        'Glad it helped. That is what I am here for.']));
      if (material.length) parts.push(material[0]);
      return parts.join(' ');
    }
    if (material.length) {
      parts = material.slice();
      if (seed % 4 !== 0) {
        parts.push(pick([
          'Where does ' + focus + ' sit with you?',
          'What part of that is closest to your own experience?',
          'Does that ring true from where you stand?',
          'What would you add to that?'], 1));
      }
      return parts.join(' ');
    }
    // No retrieved material: compose from the prompt's own words in
    // one of several distinct structures, content first.
    var frames = [
      cap1(focus) + ' is worth taking seriously: it touches ' + e1 +
        ' and ' + e2 + ' at once, and most people only notice ' +
        'one side of it.',
      'Here is my honest take on ' + focus + ': the interesting ' +
        'part is not the surface, it is how it connects to ' + e1 +
        '.',
      'When ' + focus + ' comes up, I find myself weighing ' + e1 +
        ' against ' + e2 + ' \u2014 and ' + e1 +
        ' usually carries more weight than people expect.',
      cap1(focus) + ' has a way of rearranging priorities. ' +
        cap1(e1) + ' looks different once ' + focus +
        ' is in the room.',
      'I would put it this way: ' + focus + ' is where ' + e1 +
        ' stops being abstract and starts costing or giving ' +
        'something real.',
      'What strikes me about ' + focus + ' is the tension in it ' +
        '\u2014 ' + e1 + ' pulling one way, ' + e2 +
        ' pulling the other, and the truth somewhere in the ' +
        'negotiation.'];
    parts.push(pick(frames));
    if (steer && steer.topTool && TOOL_MOTIFS[steer.topTool] &&
        seed % 3 === 0) {
      parts.push('My way into it is ' +
        TOOL_MOTIFS[steer.topTool] + '.');
    }
    parts.push(pick([
      'How does ' + focus + ' look from your side?',
      'What brought ' + focus + ' to mind?',
      'Where do you stand on it?',
      'What is your experience of it?'], 2));
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  function composeOpen(prompt, intent, research, seedHint) {
    var lc = String(prompt || '').toLowerCase();
    var steer = ergoSteering(research);
    var theme = OPEN_THEMES[OPEN_THEMES.length - 1], bestHits = 0;
    if (intent && intent.theme) {
      for (var ti = 0; ti < OPEN_THEMES.length; ti++) {
        if (OPEN_THEMES[ti].id === intent.theme) {
          theme = OPEN_THEMES[ti]; bestHits = Infinity; break;
        }
      }
    }
    for (var i = 0; i < OPEN_THEMES.length - 1; i++) {
      var hits = (lc.match(new RegExp(OPEN_THEMES[i].re.source, 'g')) || []).length;
      if (hits > bestHits) { bestHits = hits; theme = OPEN_THEMES[i]; }
    }
    var got = retrieve(theme.expand.join(' ') + ' ' + prompt,
      intent || {}, research);
    var seed = Math.abs(hash(prompt + '|' + (seedHint || '') + '|' +
      theme.id + '|' + Math.round(steer.meanAngle * 10) + '|' +
      (steer.topTool || '')));
    var material = got.items.filter(function (it) {
      return it.source !== 'native' && relevantForOpen(it.text) &&
        !META_NARRATION_RE.test(it.text) &&
        it.text.length >= 40 && it.text.length <= 240;
    }).map(function (it) { return it.text; });
    // Rotate material by seed so repeats generate differently.
    if (material.length > 1) {
      var off = seed % material.length;
      material = material.slice(off).concat(material.slice(0, off));
    }
    var text = generateOpen(prompt, theme, material, seed, steer);
    return { text: text, material: got,
      meta: { open: true, theme: theme.id, steering: steer,
              streaming: steer.streaming, generated: true } };
  }

  /* Dynamic sync of the two training trees.
   * - Guest: fetch shipped data/library-index.json (same origin),
   *   cache in localStorage, use immediately.
   * - Admin (signed-in GitHub token present): also fetch the live
   *   leatr-ash Training tree listing; catalogs whose blob sha
   *   changed since last sync are fetched, their refs merged, and
   *   new material condensed into journal + native learned index.
   * Sync runs on load and on demand; research always reads the
   * freshest cached index, so operating her keeps it current. */
  var SYNC_KEY = 'autumn.librarySync.v1';
  function storage() {
    try { return global && global.localStorage; } catch (e) { return null; }
  }
  function readCache() {
    var st = storage(); if (!st) return null;
    try { return JSON.parse(st.getItem(SYNC_KEY) || 'null'); }
    catch (e) { return null; }
  }
  function writeCache(v) {
    var st = storage(); if (!st) return;
    try { st.setItem(SYNC_KEY, JSON.stringify(v)); } catch (e) {}
  }
  function condenseNew(refs, source) {
    var learned = 0;
    try {
      var learn = global && global.Shell64Learn;
      if (learn && typeof learn.learnSource === 'function') {
        refs.forEach(function (r) {
          var res = learn.learnSource({ type: 'library', payload: {
            title: r.title, text: (r.topic || '') + ' ' +
              (r.title || '') + ' ' + (r.notes || '') } },
            { source: source || 'library-sync' });
          if (res && res.added) learned += res.added;
        });
      }
      var j = global && global.AutumnJournal;
      if (j && typeof j.observe === 'function' && refs.length) {
        j.observe('Library sync brought ' + refs.length +
          ' reference(s) from the training trees.',
          { topic: 'library', source: 'library-sync' });
      }
    } catch (e) { /* sync never breaks conversation */ }
    return learned;
  }
  function syncLibrary(options) {
    options = options || {};
    var fetchImpl = options.fetchImpl ||
      (global && typeof global.fetch === 'function'
        ? global.fetch.bind(global) : null);
    if (!fetchImpl) return Promise.resolve({ ok: false,
      error: 'fetch-unavailable' });
    var cache = readCache() || {};
    if (cache.index && !libraryIndex) setLibraryIndex(cache.index);
    var indexUrl = options.indexUrl || 'data/library-index.json';
    return fetchImpl(indexUrl).then(function (res) {
      return res && res.ok ? res.json() : null;
    }, function () { return null; }).then(function (idx) {
      var fresh = [];
      if (idx) {
        var known = {};
        ((cache.index && cache.index.refs) || []).forEach(function (r) {
          known[r.url] = 1;
        });
        fresh = (idx.refs || []).filter(function (r) {
          return !known[r.url];
        });
        setLibraryIndex(idx);
        cache.index = idx; cache.syncedAt = Date.now();
        writeCache(cache);
        if (fresh.length && cache.everSynced) {
          condenseNew(fresh.slice(0, 40), 'library-sync');
        }
        cache.everSynced = true; writeCache(cache);
      }
      var auth = global && global._ghAuth;
      var token = options.token || (auth && auth.token);
      if (!token || options.adminSync === false) {
        return { ok: !!idx, mode: 'shipped-index',
                 refs: idx ? (idx.refs || []).length : 0,
                 fresh: fresh.length };
      }
      // Admin: live tree check against leatr-ash Training branches.
      var headers = { Authorization: 'token ' + token,
        Accept: 'application/vnd.github+json' };
      var branch = options.branch || 'main';
      return fetchImpl('https://api.github.com/repos/DART-Skyboard/' +
        'leatr-ash/git/trees/' + branch + '?recursive=1',
        { headers: headers }).then(function (res) {
        return res && res.ok ? res.json() : null;
      }, function () { return null; }).then(function (tree) {
        if (!tree || !tree.tree) {
          return { ok: !!idx, mode: 'shipped-index',
                   refs: idx ? (idx.refs || []).length : 0,
                   fresh: fresh.length, adminTree: false };
        }
        var catalogs = tree.tree.filter(function (t) {
          return t.type === 'blob' &&
            /^Training\/(grammar-categories|script-reference-types|grammar)\//.test(t.path) &&
            /refs\/catalog\.json$/.test(t.path);
        });
        var shas = cache.catalogShas || {};
        var changed = catalogs.filter(function (t) {
          return shas[t.path] !== t.sha;
        });
        var jobs = changed.slice(0, 12).map(function (t) {
          return fetchImpl('https://api.github.com/repos/' +
            'DART-Skyboard/leatr-ash/contents/' + t.path +
            '?ref=' + branch, { headers: headers })
            .then(function (res) {
              return res && res.ok ? res.json() : null;
            }, function () { return null; })
            .then(function (file) {
              if (!file || !file.content) return [];
              var cat;
              try {
                cat = JSON.parse(decodeURIComponent(escape(
                  atob(file.content.replace(/\n/g, '')))));
              } catch (e) { return []; }
              shas[t.path] = t.sha;
              var treeName = t.path.split('/')[1];
              var topic = (cat._meta && cat._meta.topic) ||
                t.path.split('/')[2];
              return (cat.refs || []).map(function (r) {
                return { tree: treeName, topic: topic,
                  title: r.title, url: r.url, notes: r.notes,
                  source: r.source };
              });
            });
        });
        return Promise.all(jobs).then(function (lists) {
          var newRefs = [].concat.apply([], lists);
          if (newRefs.length && libraryIndex) {
            var byUrl = {};
            (libraryIndex.refs || []).forEach(function (r) {
              byUrl[r.url] = r;
            });
            newRefs.forEach(function (r) { byUrl[r.url] = r; });
            libraryIndex.refs = Object.keys(byUrl).map(function (u) {
              return byUrl[u];
            });
            condenseNew(newRefs.slice(0, 40), 'library-sync-live');
          }
          cache.catalogShas = shas; cache.index = libraryIndex;
          cache.syncedAt = Date.now(); writeCache(cache);
          return { ok: true, mode: 'live-trees',
            catalogs: catalogs.length, changed: changed.length,
            fresh: newRefs.length,
            refs: libraryIndex ? libraryIndex.refs.length : 0 };
        });
      });
    });
  }

  var api = { retrieve: retrieve, compose: compose, composeOpen: composeOpen, ergoSteering: ergoSteering, streamDecodedSamples: streamDecodedSamples,
    relevantForOpen: relevantForOpen,
    keywords: keywords, packFor: packFor, PACKS: PACKS,
    BOOK_TOPICS: BOOK_TOPICS, CODE_TOPICS: CODE_TOPICS,
    setLibraryIndex: setLibraryIndex,
    getLibraryIndex: getLibraryIndex, syncLibrary: syncLibrary,
    condenseNew: condenseNew, codeAnswer: codeAnswer,
    sentenceRole: sentenceRole, orderFactual: orderFactual,
    usableSentence: usableSentence };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.AutumnAssimilate = api;
    // Dynamic sync on load (guest shipped index; admin live trees).
    if (typeof document !== 'undefined' &&
        typeof global.fetch === 'function') {
      var kick = function () { syncLibrary().catch(function () {}); };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', kick);
      } else { setTimeout(kick, 1500); }
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
