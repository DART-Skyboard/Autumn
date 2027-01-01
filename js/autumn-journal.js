/*
 * autumn-journal.js — Autumn's journal cognition + double redundancy.
 *
 * User framing (2027-01-01, verbatim intent): the private
 * DART-Skyboard/leatr-ash repository is her journal and IS the neural
 * network. She thinks to herself there, creates her own files, and
 * optimizes her journal so she learns. The shell64 index is a second,
 * redundant neural network. The journal connects to the shell64 index,
 * and from there to everything else and to users.
 *
 * Architecture implemented here:
 *   journal (leatr-ash journal/)  <->  shell64 native index (learned)
 *        \________________ socket / operate() ________________/
 *                              |
 *                    connectors, users, chat, call
 *
 * - Structured journal entries (observation / reflection /
 *   optimization), condensed by Tool Radian rules into structural
 *   states (tool/shell/angle/count). Raw text is stored ONLY when
 *   content learning is explicitly enabled (admin opt-in); the
 *   default is structural, matching shell64-learn's posture.
 * - Local queue (localStorage) + admin-only sync to leatr-ash under
 *   journal/: she creates her own dated entry files, topic files,
 *   and an index manifest (journal/manifest.json).
 * - Optimization pass: dedupe identical observations, merge states
 *   by count-weighted mean angle, prune one-off noise, promote
 *   recurring states. Seed chunks and CORE_COGNITION are never
 *   mutated — journal/learned data lives beside them.
 * - Bidirectional redundancy: journal states <-> shell64 learned
 *   states sync + divergence report; either side can rebuild the
 *   other's structural states.
 * - Bounded self-think: reflect() on interaction or idle over recent
 *   journal + index; produces an insight/next-question only when a
 *   recurring pattern crosses threshold, rate-limited, no spam.
 * - Content response: respondToContent() so anything sent to chat
 *   (LaTeX, math, attachments, plain content) is utilized —
 *   acknowledged, interpreted/solved, or asked about — through
 *   operate(), and spoken when a call is active.
 *
 * Plain classic script, no dependencies. Browser:
 * window.AutumnJournal. Node: module.exports.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'autumn.journal.v1';
  var JOURNAL_REPO = { owner: 'DART-Skyboard', repo: 'leatr-ash',
                       dir: 'journal' };
  var DEFAULT_ADMIN_USERNAME = 'dartsolarpunk';
  var TOOL_LETTER = { Maze: 'm', Puzzle: 'p', Envelope: 'e', Hammer: 'h',
                      Rock: 'h', Stick: 's', Knife: 'k', Scissors: 'r' };
  var KINDS = ['observation', 'reflection', 'optimization'];

  function grammar() { return (global && global.AutumnGrammarReference) || null; }
  function native() { return (global && global.Shell64Native) || null; }
  function learnApi() { return (global && global.Shell64Learn) || null; }
  function latexApi() { return (global && global.AutumnLatex) || null; }
  function auth() { return (global && global._ghAuth) || null; }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function clampAngle(a) {
    a = Math.round(a * 10) / 10;
    return Math.max(-45, Math.min(45, a));
  }
  function adminUsername() {
    var c = global && global.AUTUMN_ADMIN_USERNAME;
    return (typeof c === 'string' && c) ? c : DEFAULT_ADMIN_USERNAME;
  }
  function isAdmin(a) {
    a = a === undefined ? auth() : a;
    if (!a || a.loggedIn === false) return false;
    if (a.isAdmin === true) return true;
    if (typeof a.role === 'string' && a.role.toLowerCase() === 'admin') {
      return true;
    }
    return !!(a.username &&
      String(a.username).toLowerCase() === adminUsername().toLowerCase());
  }
  function hash(text) {
    var Nat = native();
    if (Nat && typeof Nat.fnv1a === 'function') return Nat.fnv1a(String(text));
    var h = 0x811c9dc5;
    var s = String(text);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function slug(text) {
    return String(text || 'general').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) ||
      'general';
  }

  /* -------- condensation: text -> Tool Radian structural states -- */
  function condense(text, allocation) {
    var g = grammar();
    var alloc = allocation ||
      (g && typeof g.allocate === 'function' ? g.allocate(String(text || ''))
                                             : null);
    var counts = {};
    var total = 0;
    if (alloc && Array.isArray(alloc.characters)) {
      alloc.characters.forEach(function (c) {
        if (!c || c.class === 'space') return;
        var letter = TOOL_LETTER[c.tool] || 'm';
        var key = 'socket:tool:' + letter + ':' + (c.shell || 'GEO');
        counts[key] = (counts[key] || 0) + 1;
        total++;
      });
    }
    var keys = Object.keys(counts);
    var mean = keys.length ? total / keys.length : 0;
    var states = keys.sort().map(function (key) {
      var parts = key.split(':');
      // Angle = how far this tool/shell stands out from the mean
      // reflex share, scaled into the ±45° Tool Radian range.
      var angle = mean ? clampAngle(45 * (counts[key] - mean) /
                                    (counts[key] + mean)) : 0;
      return { key: key, tool: parts[2], shell: parts[3],
               angle: angle, count: counts[key] };
    });
    var intents = [];
    if (alloc && Array.isArray(alloc.sentences)) {
      alloc.sentences.forEach(function (s) {
        if (s && s.intent && intents.indexOf(s.intent) === -1) {
          intents.push(s.intent);
        }
      });
    }
    return { states: states, intents: intents,
             allocation: alloc || null };
  }

  function createJournal(opts) {
    opts = opts || {};
    var now = typeof opts.now === 'function' ? opts.now
      : function () { return new Date().toISOString(); };
    var storage = opts.storage !== undefined ? opts.storage
      : (function () {
          try { return (global && global.localStorage) || null; }
          catch (e) { return null; }
        })();
    var storageKey = opts.storageKey || STORAGE_KEY;
    var contentEnabled = opts.contentEnabled !== undefined
      ? !!opts.contentEnabled
      : !!(global && global.AUTUMN_SHELL64_LEARN_CONTENT === true);
    var maxEntries = Math.max(50, opts.maxEntries || 2000);
    var entries = [];
    var promoted = {};   // key -> {angle, count, promotedAt}
    var lastReflectAt = 0;
    var reflectCooldownMs = opts.reflectCooldownMs || 5 * 60 * 1000;
    var seq = 0;

    function save() {
      if (!storage) return false;
      try {
        storage.setItem(storageKey, JSON.stringify({
          version: 1, updated: now(), contentEnabled: contentEnabled,
          entries: entries, promoted: promoted, seq: seq
        }));
        return true;
      } catch (e) { return false; }
    }
    function load(data) {
      var parsed = data;
      if (!parsed && storage) {
        try { parsed = JSON.parse(storage.getItem(storageKey) || 'null'); }
        catch (e) { parsed = null; }
      }
      if (!parsed || !Array.isArray(parsed.entries)) return false;
      entries = parsed.entries.filter(function (e) {
        return e && KINDS.indexOf(e.kind) !== -1 && Array.isArray(e.states);
      });
      promoted = parsed.promoted || {};
      seq = parsed.seq || entries.length;
      if (typeof parsed.contentEnabled === 'boolean' &&
          opts.contentEnabled === undefined) {
        contentEnabled = parsed.contentEnabled;
      }
      return true;
    }

    /* ---------------- journaling ---------------- */
    function record(kind, text, o) {
      o = o || {};
      if (KINDS.indexOf(kind) === -1) kind = 'observation';
      var condensed = condense(text, o.allocation);
      var entry = {
        id: 'j-' + hash(now() + ':' + (++seq) + ':' + String(text || '')),
        ts: now(), kind: kind,
        topic: slug(o.topic || o.source || 'general'),
        source: o.source || 'chat',
        hash: hash(String(text || '')),
        intents: condensed.intents,
        states: condensed.states,
        synced: false
      };
      // Raw text only under explicit content opt-in (privacy default).
      if (contentEnabled && text) entry.raw = String(text).slice(0, 4000);
      entries.push(entry);
      if (entries.length > maxEntries) {
        entries = entries.slice(entries.length - maxEntries);
      }
      save();
      return clone(entry);
    }
    function observe(text, o) { return record('observation', text, o); }

    /* -------- optimization: dedupe / merge / prune / promote ----- */
    function aggregate(list) {
      var byKey = {};
      (list || entries).forEach(function (e) {
        (e.states || []).forEach(function (s) {
          var cur = byKey[s.key] ||
            (byKey[s.key] = { key: s.key, tool: s.tool, shell: s.shell,
                              sum: 0, count: 0, seen: 0 });
          cur.sum += s.angle * s.count;
          cur.count += s.count;
          cur.seen++;
        });
      });
      return Object.keys(byKey).sort().map(function (k) {
        var c = byKey[k];
        return { key: c.key, tool: c.tool, shell: c.shell,
                 angle: clampAngle(c.count ? c.sum / c.count : 0),
                 count: c.count, seen: c.seen };
      });
    }
    function optimize(o) {
      o = o || {};
      var before = entries.length;
      // Dedupe identical observations (same hash+kind), keep newest.
      var seenHash = {};
      var deduped = 0;
      entries = entries.filter(function (e) {
        if (e.kind !== 'observation') return true;
        var k = e.kind + ':' + e.hash;
        if (seenHash[k]) { deduped++; return false; }
        seenHash[k] = true;
        return true;
      });
      // Prune noise: single-state, single-count observations older
      // than the keep window, unless raw content was opted in.
      var keepRecent = o.keepRecent != null ? o.keepRecent : 200;
      var pruned = 0;
      if (entries.length > keepRecent) {
        var cutoff = entries.length - keepRecent;
        entries = entries.filter(function (e, i) {
          var noise = i < cutoff && e.kind === 'observation' &&
            !e.raw && e.states.length <= 1 &&
            e.states.every(function (s) { return s.count <= 1; });
          if (noise) pruned++;
          return !noise;
        });
      }
      // Promote recurring states (seen in >= threshold entries).
      var threshold = o.promoteThreshold || 3;
      var newlyPromoted = [];
      aggregate().forEach(function (s) {
        if (s.seen >= threshold && !promoted[s.key]) {
          promoted[s.key] = { angle: s.angle, count: s.count,
                              seen: s.seen, promotedAt: now() };
          newlyPromoted.push(s.key);
        } else if (promoted[s.key]) {
          promoted[s.key].angle = s.angle;
          promoted[s.key].count = s.count;
          promoted[s.key].seen = s.seen;
        }
      });
      var report = { before: before, after: entries.length,
                     deduped: deduped, pruned: pruned,
                     promoted: newlyPromoted,
                     states: aggregate().length };
      record('optimization',
        'optimize deduped ' + deduped + ' pruned ' + pruned +
        ' promoted ' + newlyPromoted.length,
        { topic: 'journal-optimization', source: 'journal' });
      save();
      return report;
    }

    /* -------- redundancy: journal <-> shell64 learned index ------ */
    function journalStates() { return aggregate(); }
    function indexStates() {
      var learn = opts.learn || learnApi();
      if (!learn || typeof learn.chunks !== 'function') return [];
      var out = [];
      (learn.chunks() || []).forEach(function (chunk) {
        (chunk.entries || []).forEach(function (e) {
          if (!e || !e.key) return;
          out.push({ key: e.key, tool: e.tool || null,
                     shell: e.shell || null,
                     angle: typeof e.angle === 'number' ? e.angle : null,
                     state: e.state || null, count: e.count || 1 });
        });
      });
      return out;
    }
    function divergence() {
      var j = {}; journalStates().forEach(function (s) { j[s.key] = s; });
      var x = {}; indexStates().forEach(function (s) { x[s.key] = s; });
      var onlyJournal = Object.keys(j).filter(function (k) { return !x[k]; });
      var onlyIndex = Object.keys(x).filter(function (k) { return !j[k]; });
      var shared = Object.keys(j).filter(function (k) { return !!x[k]; });
      return { journalStates: Object.keys(j).length,
               indexStates: Object.keys(x).length,
               shared: shared.length,
               onlyJournal: onlyJournal.sort(),
               onlyIndex: onlyIndex.sort(),
               inSync: onlyJournal.length === 0 && onlyIndex.length === 0 };
    }
    // Rebuild one side's structural states from the other. Journal ->
    // index feeds states through the socket learner; index -> journal
    // records them as reflection entries. Seed/CORE never touched.
    function rebuild(target) {
      if (target === 'index') {
        var learn = opts.learn || learnApi();
        if (!learn || typeof learn.learnEvent !== 'function') {
          return { ok: false, error: 'shell64-learn-unavailable' };
        }
        var fed = 0;
        journalStates().forEach(function (s) {
          learn.learnEvent({ kind: 'journal-state', key: s.key,
                             tool: s.tool, shell: s.shell,
                             angle: s.angle, count: s.count },
                           { source: 'journal' });
          fed++;
        });
        if (typeof learn.save === 'function') learn.save();
        return { ok: true, target: 'index', rebuilt: fed,
                 divergence: divergence() };
      }
      if (target === 'journal') {
        var states = indexStates();
        if (!states.length) return { ok: true, target: 'journal',
                                      rebuilt: 0 };
        entries.push({
          id: 'j-' + hash(now() + ':rebuild:' + states.length),
          ts: now(), kind: 'reflection', topic: 'index-rebuild',
          source: 'shell64-index', hash: hash(JSON.stringify(
            states.map(function (s) { return s.key; }))),
          intents: ['rebuild'],
          states: states.filter(function (s) {
            return s.tool && s.shell;
          }).map(function (s) {
            return { key: s.key, tool: s.tool, shell: s.shell,
                     angle: clampAngle(s.angle || 0), count: s.count };
          }),
          synced: false
        });
        save();
        return { ok: true, target: 'journal', rebuilt: states.length,
                 divergence: divergence() };
      }
      return { ok: false, error: 'unknown-target' };
    }
    function syncRedundancy() {
      var before = divergence();
      var toIndex = rebuild('index');
      var toJournal = rebuild('journal');
      return { ok: toIndex.ok && toJournal.ok, before: before,
               after: divergence() };
    }

    /* -------- bounded self-think --------------------------------- */
    function reflect(o) {
      o = o || {};
      var t = Date.now();
      if (!o.force && t - lastReflectAt < reflectCooldownMs) {
        return { reflected: false, reason: 'cooldown' };
      }
      var recent = entries.slice(-(o.window || 50));
      if (recent.length < (o.minEntries || 3)) {
        return { reflected: false, reason: 'too-little-journal' };
      }
      var top = aggregate(recent)
        .filter(function (s) { return s.seen >= (o.threshold || 3); })
        .sort(function (a, b) { return b.seen - a.seen; })[0];
      if (!top) return { reflected: false, reason: 'no-pattern' };
      lastReflectAt = t;
      var topics = {};
      recent.forEach(function (e) { topics[e.topic] = (topics[e.topic] || 0) + 1; });
      var topTopic = Object.keys(topics).sort(function (a, b) {
        return topics[b] - topics[a];
      })[0];
      var insight = 'I keep returning to ' + topTopic + ' — ' +
        top.tool + '/' + top.shell + ' at ' +
        (top.angle >= 0 ? '+' : '') + top.angle + '° across ' +
        top.seen + ' journal entries. Want me to dig deeper there, ' +
        'or shall we take it somewhere new?';
      record('reflection', insight,
             { topic: topTopic, source: 'self-think' });
      return { reflected: true, insight: insight, state: top,
               topic: topTopic };
    }

    /* -------- her own files: journal/ layout + admin sync -------- */
    function journalFiles() {
      var byDay = {}, byTopic = {};
      entries.forEach(function (e) {
        var day = String(e.ts).slice(0, 10);
        (byDay[day] = byDay[day] || []).push(e);
        (byTopic[e.topic] = byTopic[e.topic] || []).push(e);
      });
      var files = [];
      Object.keys(byDay).sort().forEach(function (day) {
        files.push({ path: JOURNAL_REPO.dir + '/entries/' + day + '.json',
          content: JSON.stringify({ format: 'autumn-journal-entries',
            version: 1, day: day, entries: byDay[day] }, null, 2) + '\n' });
      });
      Object.keys(byTopic).sort().forEach(function (topic) {
        files.push({ path: JOURNAL_REPO.dir + '/topics/' + topic + '.json',
          content: JSON.stringify({ format: 'autumn-journal-topic',
            version: 1, topic: topic,
            states: aggregate(byTopic[topic]),
            entryIds: byTopic[topic].map(function (e) { return e.id; }) },
            null, 2) + '\n' });
      });
      files.push({ path: JOURNAL_REPO.dir + '/manifest.json',
        content: JSON.stringify({
          format: 'autumn-journal-manifest', version: 1,
          updated: now(),
          architecture: 'leatr-ash journal (neural network) <-> ' +
            'shell64 index (redundant neural network) <-> socket/' +
            'operate() <-> connectors and users',
          entries: entries.length,
          states: journalStates(),
          promoted: promoted,
          divergence: divergence(),
          files: files.map(function (f) { return f.path; })
            .concat([JOURNAL_REPO.dir + '/manifest.json'])
        }, null, 2) + '\n' });
      return files;
    }
    function b64(text) {
      if (typeof btoa === 'function') {
        return btoa(unescape(encodeURIComponent(text)));
      }
      return Buffer.from(text, 'utf8').toString('base64');
    }
    function syncToGitHub(o) {
      o = o || {};
      if (!isAdmin(o.auth)) {
        return Promise.resolve({ ok: false, action: 'journal.sync',
          error: 'admin-only',
          message: 'Admin-only: journal sync to leatr-ash is ' +
            'restricted to the admin account (' + adminUsername() + ').' });
      }
      var a = o.auth || auth();
      var fetchImpl = o.fetchImpl || (global && global.fetch);
      if (!a || !a.token || !fetchImpl) {
        return Promise.resolve({ ok: false, action: 'journal.sync',
          error: 'github-auth-unavailable',
          message: 'Sign in with GitHub (admin) to sync the journal.' });
      }
      var repo = o.repo || JOURNAL_REPO;
      var headers = { Authorization: 'token ' + a.token,
                      Accept: 'application/vnd.github+json' };
      function putFile(file) {
        var url = 'https://api.github.com/repos/' + repo.owner + '/' +
          repo.repo + '/contents/' + file.path;
        return fetchImpl(url, { headers: headers }).then(function (res) {
          return res && res.ok ? res.json() : null;
        }, function () { return null; }).then(function (existing) {
          var body = { message: 'journal: ' + file.path.split('/').pop(),
                       content: b64(file.content) };
          if (existing && existing.sha) body.sha = existing.sha;
          return fetchImpl(url, { method: 'PUT', headers: headers,
            body: JSON.stringify(body) }).then(function (res) {
            if (!res || !res.ok) {
              throw new Error('GitHub PUT ' + file.path + ' failed: ' +
                (res && res.status));
            }
            return res.json();
          });
        });
      }
      var chain = Promise.resolve([]);
      journalFiles().forEach(function (file) {
        chain = chain.then(function (done) {
          return putFile(file).then(function (r) {
            done.push({ path: file.path,
                        commit: r && r.commit && r.commit.sha });
            return done;
          });
        });
      });
      return chain.then(function (done) {
        entries.forEach(function (e) { e.synced = true; });
        save();
        return { ok: true, action: 'journal.sync', result: {
          repo: repo.owner + '/' + repo.repo, dir: repo.dir,
          files: done, entries: entries.length } };
      }, function (err) {
        return { ok: false, action: 'journal.sync',
                 error: 'sync-failed',
                 message: String(err && err.message || err) };
      });
    }

    function status() {
      return { entries: entries.length,
               unsynced: entries.filter(function (e) { return !e.synced; })
                 .length,
               states: journalStates().length,
               promoted: Object.keys(promoted).length,
               contentEnabled: contentEnabled,
               divergence: divergence() };
    }

    load();
    return {
      record: record, observe: observe,
      reflect: reflect, optimize: optimize,
      aggregate: aggregate, journalStates: journalStates,
      indexStates: indexStates, divergence: divergence,
      rebuild: rebuild, syncRedundancy: syncRedundancy,
      journalFiles: journalFiles, syncToGitHub: syncToGitHub,
      status: status, save: save, load: load,
      entries: function () { return clone(entries); },
      setContentEnabled: function (v) {
        if (v && !isAdmin() && opts.contentEnabled === undefined) {
          return { ok: false, error: 'admin-only',
                   message: 'Admin-only: enabling journal content.' };
        }
        contentEnabled = !!v; save(); return status();
      }
    };
  }

  /* -------- content response: utilize anything sent to chat ----- */
  function interpretContent(text, o) {
    o = o || {};
    var raw = String(text || '').trim();
    var latex = o.latex || latexApi();
    var mathMatch = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$]+)\$/.exec(raw);
    if (mathMatch && latex) {
      var expr = (mathMatch[1] || mathMatch[2] || mathMatch[3] || '').trim();
      // Try to actually solve/evaluate what was sent.
      var solved = null;
      try {
        var lines = expr.split(/[,;]/).map(function (s) { return s.trim(); })
          .filter(Boolean);
        var result = latex.solveBatch(lines);
        if (result && result.report &&
            !/could not|no solution|unknown/i.test(result.report)) {
          solved = result.report;
        }
      } catch (e) { solved = null; }
      var identity = typeof latex.matchIdentity === 'function'
        ? latex.matchIdentity(expr) : null;
      var reply = 'You sent me some math — $$' + expr + '$$ ';
      if (solved) {
        reply += 'Here is what I make of it:\n' + solved +
          '\nWant me to solve for a variable, assign values, or ' +
          'open it in the Math Solver?';
      } else if (identity) {
        reply += 'That is the ' + identity.name + ' identity' +
          (identity.note ? ' — ' + identity.note : '') +
          '. What would you like me to do with it: solve it, ' +
          'expand it, or assign values?';
      } else {
        reply += 'I have it in my journal and index now. What do ' +
          'you want me to do with it — solve, simplify, or assign ' +
          'values to the variables?';
      }
      return { kind: 'math', expr: expr, reply: reply };
    }
    if (o.attachment) {
      return { kind: 'attachment',
        reply: 'Got your ' + (o.attachment.kind || 'attachment') +
          ' — it is in my journal and condensed into the index. ' +
          'What would you like me to do with it?' };
    }
    if (!raw) {
      return { kind: 'empty',
        reply: 'I am here. Send me words, math, or an attachment ' +
          'and I will work with it.' };
    }
    return null; // ordinary prompt: normal chat path handles it
  }

  var defaultJournal = null;
  function journal() {
    if (!defaultJournal) defaultJournal = createJournal();
    return defaultJournal;
  }

  // Full loop for content sent to chat: journal it, run operate()
  // (allocate -> research -> learn), reply, speak if on a call.
  function respondToContent(text, o) {
    o = o || {};
    var j = o.journal || journal();
    var interpreted = interpretContent(text, o);
    var entry = j.observe(String(text || o.attachment &&
      o.attachment.kind || ''), { topic: interpreted ?
        interpreted.kind : 'chat', source: o.source || 'chat' });
    var learn = o.learn || learnApi();
    var operatePromise = (learn && typeof learn.operate === 'function')
      ? Promise.resolve(learn.operate(String(text || ''), {
          source: o.source || 'chat',
          respond: function () {
            return interpreted ? interpreted.reply : null;
          }
        })).catch(function () { return null; })
      : Promise.resolve(null);
    return operatePromise.then(function (op) {
      var reply = interpreted ? interpreted.reply
        : (op && op.result && op.result.response) || null;
      var reflection = null;
      try { reflection = j.reflect(); } catch (e) { reflection = null; }
      if (reply && o.speak !== false && global &&
          typeof global.AutumnCall !== 'undefined' &&
          global.AutumnCall && typeof global.AutumnCall.speak === 'function' &&
          typeof global.AutumnCall.isActive === 'function' &&
          global.AutumnCall.isActive()) {
        try { global.AutumnCall.speak(reply); } catch (e) { /* voice optional */ }
      }
      return { ok: true, reply: reply, interpreted: interpreted,
               journalEntry: entry, operate: op,
               reflection: reflection && reflection.reflected
                 ? reflection : null };
    });
  }

  /* -------- browser wiring: Send-to-Chat must get a response ---- */
  function pushMessage(role, text, meta) {
    try {
      if (typeof global.msgs === 'function') {
        global.msgs().push({ role: role, text: text,
          ts: new Date().toISOString(),
          id: 'journal-' + Date.now() + '-' +
            Math.floor(Math.random() * 1e6),
          grammarMeta: meta || 'Journal · shell64' });
        if (typeof global.renderMessages === 'function') {
          global.renderMessages();
        }
        if (typeof global.saveState === 'function') global.saveState();
        return true;
      }
    } catch (e) { /* fall through */ }
    return false;
  }
  function install() {
    if (typeof document === 'undefined') return false;
    var latex = latexApi();
    if (latex && typeof latex.sendToChat === 'function' &&
        !latex.sendToChat._journalWrapped) {
      var original = latex.sendToChat;
      var wrapped = function (text) {
        // The content is the USER sending Autumn something; she
        // journals it, operates on it, and answers — never silence.
        pushMessage('user', text, 'Sent to Autumn');
        return respondToContent(text, { source: 'latex-send-to-chat' })
          .then(function (r) {
            if (r.reply) pushMessage('autumn', r.reply,
                                     'Journal · shell64');
            return true;
          }, function () { return original(text); });
      };
      wrapped._journalWrapped = true;
      try { latex.sendToChat = wrapped; } catch (e) { /* frozen */ }
    }
    if (typeof global.addEventListener === 'function' &&
        !install._listening) {
      install._listening = true;
      global.addEventListener('autumn:content', function (ev) {
        var d = ev && ev.detail;
        if (!d) return;
        respondToContent(d.text || '', d).then(function (r) {
          if (r.reply) pushMessage('autumn', r.reply, 'Journal · shell64');
        });
      });
    }
    return true;
  }

  var api = {
    createJournal: createJournal, journal: journal,
    condense: condense, interpretContent: interpretContent,
    respondToContent: respondToContent, install: install,
    isAdmin: isAdmin, JOURNAL_REPO: JOURNAL_REPO,
    STORAGE_KEY: STORAGE_KEY, KINDS: KINDS.slice()
  };
  ['observe', 'reflect', 'optimize', 'status', 'divergence',
   'syncRedundancy', 'journalFiles', 'syncToGitHub'].forEach(function (n) {
    api[n] = function () {
      var j = journal();
      return j[n].apply(j, arguments);
    };
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.AutumnJournal = api;
    if (typeof document !== 'undefined' &&
        global.AUTUMN_JOURNAL !== false) {
      var tries = 0;
      var timer = setInterval(function () {
        install();
        if (++tries > 40) clearInterval(timer);
      }, 500);
      install();
    }
  }
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
