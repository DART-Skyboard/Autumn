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
    return String(s || '').replace(/\[[^\]]*\]/g, '')
      .replace(/\s+/g, ' ').trim();
  }
  // Reject recital-grade material: disambiguation, adaptations,
  // wrong-sense definitions, list fragments.
  function usableSentence(s, keys) {
    s = cleanSentence(s);
    if (s.length < 25 || s.length > 320) return false;
    if (/may refer to:|disambiguation|stylized as|romantic crime film|directed, produced|stars .* in the title roles/i.test(s)) return false;
    if (/^(see also|references|external links)\b/i.test(s)) return false;
    var lc = s.toLowerCase();
    return keys.some(function (k) { return lc.indexOf(k) !== -1; });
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
          if (h.why) add('The native index remembers ' + h.why + '.',
            'native', 0);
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
        var imgs = pack ? pack.images : got.items.slice(0, 3)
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
        var story = [
          'Once upon a time, in ' + pack.setting + ', there lived ' +
            pack.hero + '.',
          'Every evening ' + pack.hero.split(' ').slice(-1)[0] +
            ' carried ' + obj + ' from door to door, thinking about ' +
            pack.motif + '.',
          fact,
          'One night the wind asked, \u201cWhy do you keep giving it ' +
            'away? You will have none left for yourself.\u201d',
          '\u201cThat is the secret,\u201d came the answer. \u201c' +
            pack.motif.charAt(0).toUpperCase() + pack.motif.slice(1) +
            ' — what is shared is never truly spent.\u201d',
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

    if (intent.kind === 'definition' || intent.kind === 'factual' ||
        intent.kind === 'conversation') {
      if (!got.items.length) return null;
      // Wrong-sense guard: sky-blue must carry Rayleigh/scatter.
      var chosen = pack
        ? got.items.filter(function (i) {
            return i.source === 'static-pack';
          }).concat(got.items).slice(0, 3)
        : got.items.slice(0, 3);
      if (pack && pack.id === 'sky') {
        chosen = got.items.filter(function (i) {
          return /rayleigh|scatter/i.test(i.text);
        }).concat(chosen).slice(0, 2);
      }
      var seenT = {}, out = [];
      chosen.forEach(function (i) {
        if (seenT[i.text]) return; seenT[i.text] = 1; out.push(i.text);
      });
      return { text: out.join(' '), material: got };
    }
    return null;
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

  var api = { retrieve: retrieve, compose: compose,
    keywords: keywords, packFor: packFor, PACKS: PACKS,
    BOOK_TOPICS: BOOK_TOPICS, CODE_TOPICS: CODE_TOPICS,
    setLibraryIndex: setLibraryIndex,
    getLibraryIndex: getLibraryIndex, syncLibrary: syncLibrary,
    condenseNew: condenseNew };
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
