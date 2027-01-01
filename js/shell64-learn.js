/*
 * shell64-learn.js — the shell64 socket learning loop for Autumn / LEATR.
 *
 * shell64 is the socket between the neural network (Ash Tree Reflex) and
 * the index file, and a bay storing that index: the LLM by Tool Radian
 * rules, built from everything learned — user prompts, connected
 * resources, libraries, connector interactions (Ergo), research results,
 * uploaded media/books, game/server/sensory events — condensed and
 * stored in the native index just like a weight file, except the states
 * are variables and degrees, never weight decimals.
 *
 * Both halves of the socket live here:
 *   1. Indexing: creates/maintains its own index by Tool Radian rules.
 *      Interactions condense (grammar allocate -> checkpoints/sigma/
 *      mean-angle) into learned chunks, separate from and never mutating
 *      the seed chunks or CORE_COGNITION, checksummed and manifest-listed
 *      so seed + learned assemble into the large native file.
 *   2. Operator: allocate -> research/analyze via connectors/libraries ->
 *      post back to the requester, feeding what it learns back into the
 *      index (operate()).
 *
 * Intake is a general socket interface: source adapters all condense
 * through the same Tool Radian pipeline. Built in: prompt, connector/ergo,
 * research/web, document/book, media (metadata/transcript/caption),
 * game/server/sensory event. Register more with registerAdapter().
 *
 * Consent posture (SigmaAnalytics-style): by default only condensed
 * structural states are stored — hashes, counts, grammar structure,
 * Tool Radian states — never raw prompt/response text. Raw text is
 * condensed into entries only when content learning is explicitly
 * enabled (window.AUTUMN_SHELL64_LEARN_CONTENT === true, or admin
 * setContentEnabled(true)). Learning itself can be turned off with
 * window.AUTUMN_SHELL64_LEARN === false or consent 'no' in storage.
 * Accumulation is local (localStorage, per user); syncing learned chunks
 * to the private leatr-ash repo is admin-only and uses the signed-in
 * GitHub account's existing auth (window._ghAuth), token in header only.
 *
 * Plain classic script, no dependencies. Browser: window.Shell64Learn
 * (a default learner + createLearner). Node: module.exports.
 */
(function (global) {
  'use strict';

  var STORAGE_PREFIX = 'autumn.shell64.learned.v1:';
  var CONSENT_KEY = 'autumn.shell64.learn.consent';
  var DEFAULT_ADMIN_USERNAME = 'dartsolarpunk';
  var LEARNED_REPO = { owner: 'DART-Skyboard', repo: 'leatr-ash',
                       dir: 'ashtree/shell64-native/learned' };
  var TOOL_LETTER = { Maze: 'm', Puzzle: 'p', Envelope: 'e', Hammer: 'h',
                      Rock: 'h', Stick: 's', Knife: 'k', Scissors: 'r' };
  var KIND_FAMILY = { grammar: 'grammar', lexicon: 'grammar-categories',
                      rule: 'syntax', state: 'script-reference-types' };

  function native() { return (global && global.Shell64Native) || null; }
  function grammar() { return (global && global.AutumnGrammarReference) || null; }
  function connectors() { return (global && global.AutumnConnectors) || null; }
  function auth() { return (global && global._ghAuth) || null; }

  function adminUsername() {
    var c = global && global.AUTUMN_ADMIN_USERNAME;
    return (typeof c === 'string' && c) ? c : DEFAULT_ADMIN_USERNAME;
  }
  function isAdmin(a) {
    a = a === undefined ? auth() : a;
    if (!a || a.loggedIn === false) return false;
    if (a.isAdmin === true) return true;
    if (typeof a.role === 'string' && a.role.toLowerCase() === 'admin') return true;
    return !!(a.username &&
      String(a.username).toLowerCase() === adminUsername().toLowerCase());
  }
  function isSignedIn(a) {
    a = a === undefined ? auth() : a;
    return !!(a && a.username && a.loggedIn !== false);
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function truncDiv(a, b) { return Math.trunc(a / b); }

  /* ---------------- learner ---------------- */

  function createLearner(opts) {
    opts = opts || {};
    var Nat = opts.native || native();
    if (!Nat) throw new Error('shell64-learn: Shell64Native is required');
    var maxPerChunk = Math.max(16, opts.maxEntriesPerChunk || 256);
    var now = typeof opts.now === 'function' ? opts.now
      : function () { return new Date().toISOString(); };
    var storage = opts.storage !== undefined ? opts.storage : defaultStorage();
    var storageKey = opts.storageKey || (STORAGE_PREFIX + userTag());
    var contentEnabled = opts.contentEnabled !== undefined
      ? !!opts.contentEnabled
      : !!(global && global.AUTUMN_SHELL64_LEARN_CONTENT === true);
    var enabled = opts.enabled !== undefined ? !!opts.enabled
      : !(global && global.AUTUMN_SHELL64_LEARN === false);

    var chunksByKind = { grammar: [], lexicon: [], rule: [], state: [] };
    var byKey = {};        // key -> {chunk, entry}
    var seedByKey = {};    // key -> seed entry (read-only reference)
    var stats = freshStats();
    var adapters = {};

    function freshStats() {
      return { interactions: 0, added: 0, updated: 0, deduped: 0,
               bySource: {}, lastLearnedAt: null, failures: 0 };
    }
    function userTag() {
      var a = auth();
      return (a && a.username) ? String(a.username).toLowerCase() : 'guest';
    }
    function defaultStorage() {
      try {
        return (global && global.localStorage) || null;
      } catch (e) { return null; }
    }
    function consentOff() {
      if (!enabled) return true;
      try {
        return !!(storage && storage.getItem(CONSENT_KEY) === 'no');
      } catch (e) { return false; }
    }

    /* ----- seed reference (never mutated) ----- */
    function setSeed(seedChunks) {
      seedByKey = {};
      (seedChunks || []).forEach(function (chunk) {
        ((chunk && chunk.entries) || []).forEach(function (entry) {
          if (entry && entry.key && !seedByKey[entry.key]) {
            seedByKey[entry.key] = entry;
          }
        });
      });
      return Object.keys(seedByKey).length;
    }
    if (opts.seedChunks) setSeed(opts.seedChunks);
    else if (global && global.Shell64NativeSeed) {
      var s = global.Shell64NativeSeed;
      setSeed(Array.isArray(s) ? s : (s.chunks || []));
    }

    /* ----- chunk management ----- */
    function chunkFor(kind) {
      var list = chunksByKind[kind];
      var last = list[list.length - 1];
      if (!last || last.entries.length >= maxPerChunk) {
        var num = String(list.length + 1);
        while (num.length < 4) num = '0' + num;
        last = { id: 'chunk-learned-' + kind + '-' + num, kind: kind,
                 family: KIND_FAMILY[kind], entries: [] };
        list.push(last);
      }
      return last;
    }
    function allChunks() {
      var out = [];
      ['grammar', 'lexicon', 'rule', 'state'].forEach(function (kind) {
        chunksByKind[kind].forEach(function (c) {
          if (c.entries.length) out.push(c);
        });
      });
      return out;
    }
    function learnedCount() {
      return allChunks().reduce(function (n, c) {
        return n + c.entries.length;
      }, 0);
    }

    /* ----- dedupe + mean-angle update ----- */
    function signedUnits(entry, prec) {
      var p = Nat.parseState(entry.state);
      var units = p.mag * Math.pow(10, prec - p.prec);
      return p.neg ? -units : units;
    }
    function kindFor(signed, wasDb) {
      if (signed === 0) return wasDb ? 'db' : 'd';
      if (wasDb) return signed < 0 ? 'db-' : 'db';
      return signed < 0 ? 'd-' : 'd+';
    }
    // Observe one entry candidate. Returns 'added'|'updated'|'deduped'.
    function observe(kind, candidate, source) {
      var existing = byKey[candidate.key];
      if (!existing) {
        var seedEntry = seedByKey[candidate.key];
        if (seedEntry && !candidate.field) {
          // Merge with the existing (seed) state by mean, without
          // mutating the seed: the learned entry carries the merged
          // accumulator and records its seed origin.
          candidate = mergeObservation(clone(candidate), seedEntry, source);
          candidate.value = candidate.value || {};
          candidate.value.learn = candidate.value.learn || {};
          candidate.value.learn.fromSeed = true;
        }
        var chunk = chunkFor(kind);
        chunk.entries.push(candidate);
        byKey[candidate.key] = { chunk: chunk, entry: candidate };
        stats.added++;
        return 'added';
      }
      var entry = existing.entry;
      if (entry.field || candidate.field) {
        var sameMembers = JSON.stringify(entry.members || []) ===
                          JSON.stringify(candidate.members || []);
        if (sameMembers) {
          entry.count = (entry.count || 1) + 1;
          bumpLearn(entry, source);
          stats.deduped++;
          return 'deduped';
        }
        // Different sequence under one key: variant key, never fabricate
        // members to hit a target mean (validator: state==fieldState).
        candidate = clone(candidate);
        candidate.key = candidate.key + ':' +
          Nat.fnv1a(JSON.stringify(candidate.members || []));
        return observe(kind, candidate, source);
      }
      var merged = mergeObservation(entry, candidate, source);
      var idx = existing.chunk.entries.indexOf(entry);
      existing.chunk.entries[idx] = merged;
      byKey[candidate.key] = { chunk: existing.chunk, entry: merged };
      stats.updated++;
      return 'updated';
    }
    function bumpLearn(entry, source) {
      entry.value = entry.value || {};
      var learn = entry.value.learn = entry.value.learn || {};
      learn.observations = (learn.observations || entry.count || 1);
      learn.sources = learn.sources || {};
      if (source) learn.sources[source] = (learn.sources[source] || 0) + 1;
      learn.lastSeen = now();
    }
    // Count-weighted truncated mean of signed integer units at common
    // precision, exact accumulator kept in value.learn to avoid drift.
    function mergeObservation(entry, observation, source) {
      var prec = Math.min(6, Math.max(entry.prec || 1, observation.prec || 1));
      var learn = (entry.value && entry.value.learn) || {};
      var obsCount = observation.count || 1;
      var baseSum, baseObs;
      if (typeof learn.sumUnits === 'number' && learn.prec) {
        baseSum = learn.sumUnits * Math.pow(10, prec - learn.prec);
        baseObs = learn.observations || entry.count || 1;
      } else {
        baseObs = entry.count || 1;
        baseSum = signedUnits(entry, prec) * baseObs;
      }
      var sum = baseSum + signedUnits(observation, prec) * obsCount;
      var observations = baseObs + obsCount;
      var mean = truncDiv(sum, observations);
      var wasDb = entry.kind === 'db' || entry.kind === 'db-' ||
                  observation.kind === 'db' || observation.kind === 'db-';
      var state = Nat.makeState(entry.tool, false, kindFor(mean, wasDb),
                                Math.abs(mean), prec);
      var value = clone(entry.value || {});
      value.learn = {
        sumUnits: sum, prec: prec, observations: observations,
        sources: (learn.sources || {}), lastSeen: now()
      };
      if (source) {
        value.learn.sources[source] =
          (value.learn.sources[source] || 0) + obsCount;
      }
      if (learn.fromSeed) value.learn.fromSeed = true;
      var extra = { count: observations, provenance: 'condensed',
                    src: entry.src || observation.src || '' };
      ['shell', 'frp', 'emotion', 'sigma'].forEach(function (k) {
        if (entry[k] !== undefined) extra[k] = entry[k];
        else if (observation[k] !== undefined) extra[k] = observation[k];
      });
      return Nat.entryFromState(state, entry.key, value, extra);
    }

    /* ----- condensation helpers ----- */
    function hashKey(prefix, text) {
      return prefix + Nat.fnv1a(String(text));
    }
    function fieldEntry(key, text, value, source, context) {
      var enc = Nat.encode(text, context ? function (ch) {
        var c = Nat.contextAngle(ch, context);
        return c === null ? null : [c];
      } : undefined);
      var p = Nat.parseState(enc.field);
      var extra = { count: 1, provenance: 'condensed', src: source || '',
                    members: enc.members };
      if (context && context.emotion) extra.emotion = context.emotion;
      if (context && context.shell) extra.shell = context.shell;
      return Nat.entryFromState(p, key, value, extra);
    }

    // Allocation -> lexicon + rule + sequence-field entries.
    // Structural by default: keys/values carry hashes and grammar
    // structure, not raw text, unless content learning is enabled.
    function learnAllocation(allocation, o) {
      o = o || {};
      if (!allocation || consentOff()) return emptyResult('allocation');
      var source = o.source || 'prompt';
      var context = { emotion: o.emotion, shell: o.shell, reflex: o.reflex };
      var result = emptyResult(source);

      (allocation.tokens || []).forEach(function (tok) {
        if (!tok || !tok.text || tok.type === 'punctuation') return;
        var lower = String(tok.text).toLowerCase();
        var value = { pos: tok.pos || null,
                      role: tok.grammaticalRole || tok.role || null,
                      type: tok.type };
        if (contentEnabled) value.text = lower;
        else value.textHash = Nat.fnv1a(lower);
        var entry = fieldEntry(
          'lex:' + (contentEnabled ? lower : Nat.fnv1a(lower)) + ':' +
            (tok.pos || 'word'),
          lower, value, source, context);
        tally(result, observe('lexicon', entry, source));
      });

      (allocation.sentences || []).forEach(function (sen) {
        if (!sen) return;
        var value = {
          type: sen.type, mood: sen.mood || null, intent: sen.intent || null,
          tense: (allocation.grammar && allocation.grammar.tense) || null,
          negated: !!(allocation.grammar && allocation.grammar.negated),
          interrogative: !!(allocation.grammar &&
                            allocation.grammar.interrogative),
          hasSubject: !!sen.subject, hasPredicate: !!sen.predicate,
          hasObject: !!sen.object
        };
        if (contentEnabled) {
          value.subject = sen.subject || null;
          value.predicate = sen.predicate || null;
          value.object = sen.object || null;
        }
        var keyText = [sen.intent, sen.type, value.tense,
                       value.hasSubject, value.hasPredicate,
                       value.hasObject].join('|');
        var entry = fieldEntry('rule:' + Nat.fnv1a(keyText),
          (sen.intent || 'statement') + (sen.terminator || '.'),
          value, source, context);
        tally(result, observe('rule', entry, source));
      });

      // Per tool/shell data-point observations (non-field): repeats
      // merge by count-weighted mean angle, the training update.
      var toolShell = {};
      (allocation.characters || []).forEach(function (c) {
        var letter = TOOL_LETTER[c.tool] || 'm';
        var k = letter + '|' + (c.shell || 'GEO');
        toolShell[k] = (toolShell[k] || 0) + 1;
      });
      Object.keys(toolShell).forEach(function (k) {
        var parts = k.split('|');
        var rep = { m: '1', p: '?', e: 'a', h: '!', s: '-', k: '/', r: 'x' }[parts[0]];
        var assigned = Nat.assignAngle(rep, function (ch) {
          var c = Nat.contextAngle(ch, context);
          return c === null ? null : [c];
        });
        var entry = Nat.entryFromState(
          Nat.makeState(parts[0], false, assigned.kind, assigned.mag,
                        assigned.prec),
          'socket:tool:' + parts[0] + ':' + parts[1],
          { tool: parts[0], shell: parts[1],
            lastCount: toolShell[k] },
          { count: 1, provenance: 'condensed', src: source,
            shell: parts[1] });
        tally(result, observe('state', entry, source));
      });

      if (allocation.input) {
        var seqValue = {
          intent: allocation.grammar && allocation.grammar.intent,
          tense: allocation.grammar && allocation.grammar.tense,
          order: allocation.order ? {
            characterCount: allocation.order.characterCount,
            tokenCount: allocation.order.tokenCount,
            sentenceCount: allocation.order.sentenceCount,
            punctuationCount: allocation.order.punctuationCount,
            runOn: !!allocation.order.runOn
          } : null,
          inputHash: Nat.fnv1a(String(allocation.input))
        };
        if (contentEnabled) seqValue.text = String(allocation.input);
        var seq = fieldEntry(hashKey('seq:', allocation.input),
          String(allocation.input), seqValue, source, context);
        tally(result, observe('grammar', seq, source));
        if (contentEnabled) {
          Nat.condense(String(allocation.input),
            { src: source, emotion: o.emotion, shell: o.shell,
              reflex: o.reflex }).forEach(function (entry) {
            tally(result, observe('grammar', entry, source));
          });
        }
      }
      return finish(result, source);
    }

    // Ergo converse/inspect result -> state entries. Sample text is a
    // Tool Radian state string; parse it for angle (sample.mag/sign are
    // the source weight's codes, not angle magnitude).
    function learnErgo(ergoResult, o) {
      o = o || {};
      var result = emptyResult('connector:ergo');
      if (!ergoResult || consentOff()) return result;
      var inner = ergoResult.result || ergoResult;
      if (inner.ok === false) { stats.failures++; return result; }
      (inner.entries || []).forEach(function (e) {
        var members = [];
        (e.sample || []).forEach(function (s) {
          if (s && typeof s.text === 'string' && Nat.parseState(s.text)) {
            members.push(s.text);
          }
        });
        if (!members.length) return;
        var p = Nat.fieldState(members.map(function (m) {
          return Nat.parseState(m);
        }));
        var value = {
          tensor: e.tensor, tool: e.tool, shell: e.shell, frp: e.frp,
          role: e.role, coding: e.coding, totalStates: e.totalStates,
          statesDecoded: e.statesDecoded, illegalCount: e.illegalCount || 0,
          shardPath: inner.shardPath || o.shardPath || null
        };
        var entry = Nat.entryFromState(p,
          'ergo:' + Nat.fnv1a((value.shardPath || '') + '/' + e.tensor),
          value, { count: 1, provenance: 'condensed',
                   src: 'connector:ergo', members: members,
                   shell: e.shell, frp: e.frp });
        tally(result, observe('state', entry, 'connector:ergo'));
      });
      if (inner.manifest || inner.shards_total !== undefined ||
          inner.complete !== undefined) {
        var mEntry = fieldEntry('connector:ergo:manifest', 'ergo',
          { complete: !!inner.complete,
            shardsTotal: inner.shards_total || inner.shardsTotal || null,
            shardsDone: inner.shards_done || inner.shardsDone || null },
          'connector:ergo', null);
        tally(result, observe('state', mEntry, 'connector:ergo'));
      }
      return finish(result, 'connector:ergo');
    }

    // Generic structured event (game/server/sensory/connector/library):
    // structural fields condense to a field state; no raw payload stored
    // unless content learning is on.
    function learnEvent(event, o) {
      o = o || {};
      var result = emptyResult(o.source || 'event');
      if (!event || consentOff()) return result;
      var source = o.source || event.source || 'event';
      var kind = event.kind || event.type || 'event';
      var text = [kind, event.tool || '', event.shell || '',
                  event.emotion || ''].join(' ');
      var value = { kind: kind, source: source,
                    keys: Object.keys(event).sort(),
                    payloadHash: Nat.fnv1a(JSON.stringify(event)) };
      ['tool', 'shell', 'emotion', 'frp'].forEach(function (k) {
        if (event[k] !== undefined) value[k] = event[k];
      });
      if (contentEnabled) value.payload = clone(event);
      var entry = fieldEntry('event:' + Nat.fnv1a(source + '|' + kind + '|' +
        value.payloadHash), text || kind, value, source,
        { emotion: event.emotion, shell: event.shell });
      tally(result, observe('state', entry, source));
      return finish(result, source);
    }

    // Text-bearing sources: research/web results, documents/books,
    // media transcripts/captions. Allocation runs first (operator half),
    // then condensation (indexing half).
    function learnText(text, o) {
      o = o || {};
      var result = emptyResult(o.source || 'document');
      if (!text || consentOff()) return result;
      var g = opts.grammar || grammar();
      if (g && typeof g.allocate === 'function') {
        mergeResult(result, learnAllocation(g.allocate(String(text)), o));
      }
      if (contentEnabled) {
        Nat.condense(String(text).slice(0, 20000),
          { src: o.source || 'document' }).forEach(function (entry) {
          tally(result, observe('grammar', entry, o.source || 'document'));
        });
      }
      return finish(result, o.source || 'document');
    }

    // Corrections condense as learned rule states: the index learns
    // which grammar/spelling rules fired, so operating it improves.
    // Structural by default (rule + hashes); raw from/to only when
    // content learning is explicitly enabled.
    function learnCorrections(correction, o) {
      o = o || {};
      var result = emptyResult(o.source || 'correction');
      if (!correction || consentOff()) return result;
      (correction.corrections || []).forEach(function (c) {
        if (!c || !c.rule) return;
        var value = { rule: c.rule,
                      fromHash: Nat.fnv1a(String(c.from || '')),
                      toHash: Nat.fnv1a(String(c.to || '')) };
        if (contentEnabled) { value.from = c.from; value.to = c.to; }
        var entry = fieldEntry(
          'correction:' + c.rule + ':' +
            Nat.fnv1a(String(c.from || '') + '>' + String(c.to || '')),
          c.rule, value, o.source || 'correction', o);
        tally(result, observe('rule', entry, o.source || 'correction'));
      });
      return finish(result, o.source || 'correction');
    }

    function learnInteraction(interaction, o) {
      o = o || {};
      var result = emptyResult(o.source || 'interaction');
      if (!interaction || consentOff()) return result;
      stats.interactions++;
      var allocation = interaction.allocation;
      if (!allocation && interaction.prompt) {
        var g = opts.grammar || grammar();
        if (g && typeof g.allocate === 'function') {
          allocation = g.allocate(String(interaction.prompt));
        }
      }
      if (allocation) {
        mergeResult(result, learnAllocation(allocation,
          Object.assign({}, o, { source: o.source || 'prompt' })));
      }
      if (interaction.correction) {
        mergeResult(result, learnCorrections(interaction.correction, o));
      }
      if (interaction.ergo) {
        mergeResult(result, learnErgo(interaction.ergo, o));
      }
      (interaction.research || []).forEach(function (item) {
        mergeResult(result, learnSource(item, o));
      });
      if (interaction.response) {
        var g2 = opts.grammar || grammar();
        if (g2 && typeof g2.allocate === 'function') {
          mergeResult(result, learnAllocation(
            g2.allocate(String(interaction.response)),
            Object.assign({}, o, { source: 'response' })));
        }
      }
      // Interaction field: idempotent per prompt+response+source.
      var idText = [interaction.prompt || '', interaction.response || '',
                    o.source || ''].join('|');
      var entry = fieldEntry('interaction:' + Nat.fnv1a(idText),
        (allocation && allocation.grammar &&
         allocation.grammar.intent) || 'interaction',
        { intent: allocation && allocation.grammar &&
                  allocation.grammar.intent,
          hasErgo: !!interaction.ergo,
          researchCount: (interaction.research || []).length,
          promptHash: Nat.fnv1a(String(interaction.prompt || '')),
          responseHash: Nat.fnv1a(String(interaction.response || '')) },
        o.source || 'interaction', o);
      tally(result, observe('state', entry, o.source || 'interaction'));
      return finish(result, o.source || 'interaction');
    }

    /* ----- socket source adapters ----- */
    // Every source the socket receives condenses through the same
    // pipeline. Adapter: fn(payload, opts, learner) -> learn result.
    function registerAdapter(type, fn) {
      if (typeof fn !== 'function') {
        throw new Error('shell64-learn: adapter must be a function');
      }
      adapters[type] = fn;
      return api;
    }
    registerAdapter('prompt', function (p, o) {
      return learnInteraction({ prompt: p.text || p.prompt,
        allocation: p.allocation }, o);
    });
    registerAdapter('ergo', function (p, o) { return learnErgo(p, o); });
    registerAdapter('connector', function (p, o) {
      if (p && (p.entries || p.manifest)) return learnErgo(p, o);
      return learnEvent(p, Object.assign({}, o,
        { source: (o && o.source) || 'connector' }));
    });
    ['research', 'web', 'document', 'book', 'library'].forEach(function (t) {
      registerAdapter(t, function (p, o) {
        var text = typeof p === 'string' ? p
          : [p.title, p.text, p.extract, p.abstract, p.snippet, p.summary].filter(Boolean).join('\n');
        return learnText(text, Object.assign({}, o,
          { source: (o && o.source) || t }));
      });
    });
    ['media', 'image', 'audio', 'video'].forEach(function (t) {
      registerAdapter(t, function (p, o) {
        // Metadata / transcript / caption where the app supports it;
        // raw media bytes never enter the index.
        var text = [p.caption, p.transcript, p.description, p.alt]
          .filter(Boolean).join('\n');
        var r = text ? learnText(text, Object.assign({}, o,
          { source: (o && o.source) || t })) : emptyResult(t);
        mergeResult(r, learnEvent(
          { kind: t, mediaType: p.mediaType || t,
            duration: p.duration || null, width: p.width || null,
            height: p.height || null, hasTranscript: !!p.transcript },
          Object.assign({}, o, { source: (o && o.source) || t })));
        return r;
      });
    });
    registerAdapter('native', function () {
      return emptyResult('native');
    });
    ['game', 'server', 'sensory', 'robotic'].forEach(function (t) {
      registerAdapter(t, function (p, o) {
        return learnEvent(p, Object.assign({}, o,
          { source: (o && o.source) || t }));
      });
    });

    function learnSource(item, o) {
      o = o || {};
      if (!item) return emptyResult('unknown');
      var type = item.type || item.source || 'event';
      var fn = adapters[type] || adapters.event ||
        function (p, oo) { return learnEvent(p, oo); };
      try {
        return fn(item.payload !== undefined ? item.payload : item, o, api) ||
          emptyResult(type);
      } catch (err) {
        stats.failures++;
        return { ok: false, source: type, error: String(err && err.message || err),
                 added: 0, updated: 0, deduped: 0 };
      }
    }

    /* ----- native index query (seed + learned, read-only) ----- */
    function queryNative(allocation, o) {
      o = o || {};
      var hits = [], seen = {};
      function add(entry, origin, why) {
        if (!entry || seen[entry.key]) return;
        seen[entry.key] = true;
        hits.push({ key: entry.key, state: entry.state || null,
          count: entry.count || 1, origin: origin, why: why,
          value: entry.value ? clone(entry.value) : null });
      }
      function lookup(key, why) {
        if (byKey[key]) add(byKey[key].entry, 'learned', why);
        else if (seedByKey[key]) add(seedByKey[key], 'seed', why);
      }
      ((allocation && allocation.tokens) || []).forEach(function (tok) {
        if (!tok || !tok.text || tok.type === 'punctuation') return;
        var lower = String(tok.text).toLowerCase();
        lookup('lex:' + Nat.fnv1a(lower) + ':' + (tok.pos || 'word'),
               'word “' + lower + '”');
        lookup('lex:' + lower + ':' + (tok.pos || 'word'),
               'word “' + lower + '”');
      });
      ((allocation && allocation.sentences) || []).forEach(function (sen) {
        if (!sen) return;
        var tense = (allocation.grammar && allocation.grammar.tense) || null;
        var keyText = [sen.intent, sen.type, tense, !!sen.subject,
                       !!sen.predicate, !!sen.object].join('|');
        lookup('rule:' + Nat.fnv1a(keyText),
               'grammar rule ' + (sen.intent || sen.type || 'sentence'));
      });
      var toolShell = {};
      ((allocation && allocation.characters) || []).forEach(function (c) {
        var letter = TOOL_LETTER[c.tool] || 'm';
        toolShell[letter + '|' + (c.shell || 'GEO')] = true;
      });
      Object.keys(toolShell).forEach(function (k) {
        var parts = k.split('|');
        lookup('socket:tool:' + parts[0] + ':' + parts[1],
               'tool/shell ' + parts[0] + '/' + parts[1]);
      });
      var max = o.maxHits || 12;
      return { hits: hits.slice(0, max), totalHits: hits.length,
               learnedStates: learnedCount(),
               seedStates: Object.keys(seedByKey).length };
    }

    function webQuery(allocation) {
      var sen = ((allocation && allocation.sentences) || [])[0] || {};
      var words = ((allocation && allocation.tokens) || [])
        .filter(function (t) {
          return t && t.text && t.type !== 'punctuation' &&
            ['noun', 'proper-noun', 'verb'].indexOf(t.pos) !== -1;
        }).map(function (t) { return t.text; });
      var q = [sen.subject, sen.predicate].filter(Boolean).join(' ') ||
        words.slice(0, 6).join(' ') ||
        String((allocation && allocation.input) || '').slice(0, 120);
      return q.trim();
    }
    // Real dated headlines: Wikipedia Current Events portal for
    // today (falling back to yesterday early in the day), parsed
    // from wikitext bullets. Public, CORS-open, no key.
    function fetchHeadlines() {
      var doFetch = (global && global.fetch) ||
        (typeof fetch === 'function' ? fetch : null);
      if (!doFetch) return Promise.resolve([]);
      var months = ['January','February','March','April','May',
        'June','July','August','September','October','November',
        'December'];
      var attempt = function (offsetDays) {
        var d = new Date(Date.now() - offsetDays * 86400000);
        var page = 'Portal:Current_events/' + d.getFullYear() + '_' +
          months[d.getMonth()] + '_' + d.getDate();
        var url = 'https://en.wikipedia.org/w/api.php?action=parse' +
          '&prop=wikitext&format=json&origin=*&page=' +
          encodeURIComponent(page);
        return doFetch(url).then(function (r) {
          return r && r.ok ? r.json() : null;
        }).then(function (data) {
          var text = data && data.parse && data.parse.wikitext &&
            data.parse.wikitext['*'];
          if (!text) return [];
          var out = [];
          text.split('\n').forEach(function (line) {
            if (out.length >= 6) return;
            var m = line.match(/^\*+\s*(.+)$/);
            if (!m) return;
            var t = m[1]
              .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
              .replace(/\[https?:\/\/[^\s\]]+\s*([^\]]*)\]/g, '$1')
              .replace(/'''?/g, '').replace(/<[^>]+>/g, '')
              .replace(/\s+/g, ' ').trim();
            // Headline bullets end with a source link, e.g.
            // "... routes. (Reuters)" — strip it, then require a
            // real sentence, not a section label/topic link.
            t = t.replace(/\s*\([^()]*\)\s*$/, '').trim();
            if (t.length >= 40 && /[.!?]/.test(t) &&
                !/^(see also|references)/i.test(t)) out.push(t);
          });
          return out;
        }).catch(function () { return []; });
      };
      return attempt(0).then(function (h) {
        return h.length ? h : attempt(1);
      });
    }
    function webResearch(allocation, o) {
      o = o || {};
      var q = o.webQuery || webQuery(allocation);
      if (!q) return Promise.resolve(null);
      if (o.news) {
        return fetchHeadlines().then(function (headlines) {
          if (!headlines.length) return null;
          return { type: 'web', payload: { query: q, news: true,
            headlines: headlines,
            title: "Today's headlines",
            extract: headlines.join(' '), abstract: '',
            url: 'https://en.wikipedia.org/wiki/Portal:Current_events' } };
        });
      }
      var fetchWiki = o.fetchWiki ||
        (global && global.fetchWiki) || null;
      var fetchDDG = o.fetchDDG || (global && global.fetchDDG) || null;
      var jobs = [];
      if (fetchWiki) jobs.push(Promise.resolve()
        .then(function () { return fetchWiki(q); })
        .catch(function () { return null; }));
      if (fetchDDG) jobs.push(Promise.resolve()
        .then(function () { return fetchDDG(q); })
        .catch(function () { return null; }));
      if (!jobs.length) return Promise.resolve(null);
      return Promise.all(jobs).then(function (rs) {
        var wiki = rs[0] || null;
        var ddg = (fetchWiki ? rs[1] : rs[0]) || null;
        var payload = { query: q, wiki: wiki, ddg: ddg,
          title: (wiki && wiki.title) || (ddg && ddg.heading) || q,
          extract: (wiki && wiki.extract) || '',
          abstract: (ddg && (ddg.abstract || ddg.answer)) || '',
          url: (wiki && wiki.url) || (ddg && ddg.abstractUrl) || '' };
        return (payload.extract || payload.abstract)
          ? { type: 'web', payload: payload } : null;
      });
    }

    /* ----- operator: allocate -> research -> respond -> learn ----- */
    function operate(prompt, o) {
      o = o || {};
      var g = opts.grammar || grammar();
      if (!g || typeof g.allocate !== 'function') {
        return Promise.resolve({ ok: false, action: 'shell64.operate',
          error: 'grammar-reference-unavailable',
          message: 'AutumnGrammarReference is not loaded.' });
      }
      // Correct first: spell/grammar correction (local, no connector)
      // so research operates the index with the corrected query.
      var correction = null;
      if (o.correct !== false && typeof g.correct === 'function') {
        try { correction = g.correct(String(prompt || '')); }
        catch (e) { correction = null; }
      }
      var correctedPrompt = correction ? correction.corrected
                                       : String(prompt || '');
      var allocation = correction && correction.allocation
        ? correction.allocation : g.allocate(correctedPrompt);
      // Core order of operations: buoyancy -> tools -> emotion ->
      // 63 checks -> data kind -> natural-order ladder -> solution.
      var ashOrder = null;
      if (global && global.AutumnAshOrder) {
        try {
          ashOrder = global.AutumnAshOrder.execute(correctedPrompt, {
            allocation: allocation,
            mediaKinds: o.mediaKinds || [],
            intent: o.intent || null });
          allocation.ashOrder = ashOrder;
          if (global.__ashCanvasContext) {
            allocation.ashCanvas = global.__ashCanvasContext.canvas;
          }
          if (typeof global._reflexMapExecute === 'function') {
            global._reflexMapExecute(ashOrder.trace, ashOrder.propagation);
          }
        } catch (e) { ashOrder = null; }
      }
      var researchPromise;
      if (typeof o.research === 'function') {
        researchPromise = Promise.resolve()
          .then(function () { return o.research(allocation); });
      } else {
        var jobs = [];
        if (o.native !== false) {
          jobs.push(Promise.resolve().then(function () {
            var q = queryNative(allocation, o);
            return q.totalHits
              ? { type: 'native', payload: q } : null;
          }).catch(function () { return null; }));
        }
        var conn = opts.connectors || connectors();
        if (conn && typeof conn.converseErgo === 'function' &&
            o.ergo !== false) {
          jobs.push(Promise.resolve(conn.converseErgo(allocation, o))
            .then(function (r) {
              return (r && r.ok) ? { type: 'ergo', payload: r } : null;
            }, function () { return null; }));
        }
        if (o.web === true && global &&
            (typeof global.fetchWiki === 'function' ||
             typeof global.fetchDDG === 'function')) {
          jobs.push(webResearch(allocation, o));
        }
        researchPromise = Promise.all(jobs).then(function (items) {
          return items.filter(Boolean);
        });
      }
      return researchPromise.then(function (research) {
        research = research || [];
        var respond = typeof o.respond === 'function' ? o.respond
          : (typeof opts.respond === 'function' ? opts.respond : null);
        var response = respond
          ? respond({ prompt: prompt, correctedPrompt: correctedPrompt,
                      correction: correction, allocation: allocation,
                      research: research })
          : null;
        return Promise.resolve(response).then(function (responseText) {
          var learned = learnInteraction({
            prompt: correctedPrompt, originalPrompt: prompt,
            correction: correction, allocation: allocation,
            research: research, response: responseText || null
          }, o);
          save();
          return { ok: true, action: 'shell64.operate', result: {
            allocation: allocation, research: research,
            prompt: prompt, correctedPrompt: correctedPrompt,
            correction: correction ? {
              corrected: correction.corrected,
              changed: correction.changed,
              corrections: correction.corrections,
              unknown: correction.unknown } : null,
            sources: research.map(function (r) { return r.type; }),
            ashOrder: ashOrder ? { buoyancy: ashOrder.buoyancy,
              emotion: ashOrder.emotion, kind: ashOrder.kind,
              ladder: ashOrder.ladder, checks: ashOrder.checks,
              solution: ashOrder.solution,
              learned: ashOrder.learned } : null,
            response: responseText || null, learned: learned,
            status: status()
          } };
        });
      });
    }

    /* ----- status / manifest / assemble ----- */
    function status() {
      var chunks = allChunks();
      return {
        enabled: !consentOff(), contentEnabled: contentEnabled,
        learnedChunks: chunks.length, learnedStates: learnedCount(),
        chunkIds: chunks.map(function (c) { return c.id; }),
        seedStates: Object.keys(seedByKey).length,
        stats: clone(stats), storageKey: storageKey,
        adapters: Object.keys(adapters).sort()
      };
    }
    function manifest() {
      var chunks = allChunks();
      return chunks.length
        ? Nat.buildManifest(clone(chunks), { created: now() })
        : { format: Nat.MANIFEST_FORMAT, version: Nat.VERSION,
            created: now(), chunks: [], assembly: { order: [] } };
    }
    function assembleWithSeed(seedChunks) {
      var seedList = seedChunks || currentSeedChunks();
      var chunks = clone(seedList).concat(clone(allChunks()));
      if (!chunks.length) {
        return { format: Nat.INDEX_FORMAT, version: Nat.VERSION,
                 created: now(), states: [],
                 counts: { chunks: 0, states: 0 } };
      }
      var m = Nat.buildManifest(chunks, { created: now() });
      var byId = {};
      chunks.forEach(function (c) { byId[c.id] = c; });
      return Nat.assemble(m, byId);
    }
    function currentSeedChunks() {
      var s = global && global.Shell64NativeSeed;
      if (!s) return [];
      if (Array.isArray(s)) return s;
      if (Array.isArray(s.chunks)) return s.chunks;
      if (s.chunksById) {
        return Object.keys(s.chunksById).map(function (id) {
          return s.chunksById[id];
        });
      }
      return [];
    }

    /* ----- persistence ----- */
    function serialize() {
      return { version: 1, updated: now(), contentEnabled: contentEnabled,
               chunks: clone(allChunks()), stats: clone(stats) };
    }
    function save() {
      if (!storage) return false;
      try {
        storage.setItem(storageKey, JSON.stringify(serialize()));
        return true;
      } catch (e) { return false; }
    }
    function load(data) {
      var parsed = data;
      if (!parsed && storage) {
        try { parsed = JSON.parse(storage.getItem(storageKey) || 'null'); }
        catch (e) { parsed = null; }
      }
      if (!parsed || !Array.isArray(parsed.chunks)) return false;
      chunksByKind = { grammar: [], lexicon: [], rule: [], state: [] };
      byKey = {};
      parsed.chunks.forEach(function (chunk) {
        if (!chunk || !chunksByKind[chunk.kind]) return;
        var check = Nat.validateChunk(chunk);
        if (!check.ok) return;
        chunksByKind[chunk.kind].push(chunk);
        chunk.entries.forEach(function (entry) {
          byKey[entry.key] = { chunk: chunk, entry: entry };
        });
      });
      if (parsed.stats) stats = Object.assign(freshStats(), parsed.stats);
      if (typeof parsed.contentEnabled === 'boolean' &&
          opts.contentEnabled === undefined) {
        contentEnabled = parsed.contentEnabled;
      }
      return true;
    }

    /* ----- admin sync to private leatr-ash ----- */
    function syncToGitHub(o) {
      o = o || {};
      if (!isAdmin(o.auth)) {
        return Promise.resolve({ ok: false, action: 'shell64.learn.sync',
          error: 'admin-only',
          message: 'Admin-only: syncing learned shell64 chunks is ' +
            'restricted to the admin account (' + adminUsername() + ').' });
      }
      var a = o.auth || auth();
      var fetchImpl = o.fetchImpl || (global && global.fetch);
      if (!a || !a.token || !fetchImpl) {
        return Promise.resolve({ ok: false, action: 'shell64.learn.sync',
          error: 'github-auth-unavailable',
          message: 'Sign in with GitHub (admin) to sync learned chunks.' });
      }
      var repo = o.repo || LEARNED_REPO;
      var files = allChunks().map(function (chunk) {
        return { path: repo.dir + '/' + chunk.id + '.json',
                 content: JSON.stringify(chunk, null, 2) + '\n' };
      });
      files.push({ path: repo.dir + '/manifest.json',
                   content: JSON.stringify(manifest(), null, 2) + '\n' });
      var headers = { Authorization: 'token ' + a.token,
                      Accept: 'application/vnd.github+json' };
      function putFile(file) {
        var url = 'https://api.github.com/repos/' + repo.owner + '/' +
          repo.repo + '/contents/' + file.path;
        return fetchImpl(url, { headers: headers }).then(function (res) {
          return res && res.ok ? res.json() : null;
        }, function () { return null; }).then(function (existing) {
          var body = {
            message: 'shell64 learned chunks: ' + file.path.split('/').pop(),
            content: b64(file.content)
          };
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
      files.forEach(function (file) {
        chain = chain.then(function (done) {
          return putFile(file).then(function (r) {
            done.push({ path: file.path,
                        commit: r && r.commit && r.commit.sha });
            return done;
          });
        });
      });
      return chain.then(function (done) {
        return { ok: true, action: 'shell64.learn.sync', result: {
          repo: repo.owner + '/' + repo.repo, dir: repo.dir,
          files: done, learnedStates: learnedCount() } };
      }, function (err) {
        return { ok: false, action: 'shell64.learn.sync',
                 error: 'sync-failed',
                 message: String(err && err.message || err) };
      });
    }
    function b64(text) {
      if (typeof btoa === 'function') {
        return btoa(unescape(encodeURIComponent(text)));
      }
      return Buffer.from(text, 'utf8').toString('base64');
    }

    /* ----- result bookkeeping ----- */
    function emptyResult(source) {
      return { ok: true, source: source, added: 0, updated: 0, deduped: 0 };
    }
    function tally(result, outcome) {
      if (outcome === 'added') result.added++;
      else if (outcome === 'updated') result.updated++;
      else if (outcome === 'deduped') result.deduped++;
    }
    function mergeResult(into, from) {
      if (!from) return into;
      into.added += from.added || 0;
      into.updated += from.updated || 0;
      into.deduped += from.deduped || 0;
      return into;
    }
    function finish(result, source) {
      stats.bySource[source] = (stats.bySource[source] || 0) + 1;
      stats.lastLearnedAt = now();
      result.learnedStates = learnedCount();
      save();
      return result;
    }

    var api = {
      learnAllocation: learnAllocation,
      learnErgo: learnErgo,
      learnEvent: learnEvent,
      learnText: learnText,
      learnInteraction: learnInteraction,
      learnCorrections: learnCorrections,
      learnSource: learnSource,
      registerAdapter: registerAdapter,
      adapters: function () { return Object.keys(adapters).sort(); },
      operate: operate,
      queryNative: queryNative,
      webResearch: webResearch,
      status: status,
      manifest: manifest,
      chunks: function () { return clone(allChunks()); },
      assembleWithSeed: assembleWithSeed,
      setSeed: setSeed,
      serialize: serialize,
      save: save,
      load: load,
      syncToGitHub: syncToGitHub,
      setEnabled: function (v) { enabled = !!v; return status(); },
      setContentEnabled: function (v) {
        // Enabling raw-content learning is an admin decision.
        if (v && !isAdmin() && opts.contentEnabled === undefined) {
          return { ok: false, error: 'admin-only',
                   message: 'Admin-only: enabling content learning.' };
        }
        contentEnabled = !!v; save(); return status();
      },
      isAdmin: isAdmin, isSignedIn: isSignedIn
    };
    load();
    return api;
  }

  /* ---------------- default learner + socket hooks ---------------- */

  var defaultLearner = null;
  function learner() {
    if (!defaultLearner) {
      if (!native()) return null;
      defaultLearner = createLearner();
    }
    return defaultLearner;
  }

  var hooksInstalled = false;
  function installHooks() {
    if (hooksInstalled || !global) return false;
    var learn = learner();
    if (!learn) return false;
    hooksInstalled = true;

    // Seed may arrive after this script (async loader in index.html).
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('shell64-native-seed-loaded', function (ev) {
        var detail = ev && ev.detail;
        if (detail && detail.chunks) learn.setSeed(detail.chunks);
      });
      // General socket intake: any app surface can post an interaction.
      global.addEventListener('shell64:interaction', function (ev) {
        if (ev && ev.detail) learn.learnSource(ev.detail);
      });
    }

    // Wrap connector/request surfaces as they appear (soft load order).
    var tries = 0;
    (function poll() {
      wrapConnectors(learn);
      wrapRequests(learn);
      if (++tries < 50 && typeof setTimeout === 'function') {
        setTimeout(poll, 200);
      }
    })();
    return true;
  }
  function wrapOnce(obj, name, wrapper) {
    if (!obj || typeof obj[name] !== 'function' || obj[name]._shell64Learn) {
      return;
    }
    var original = obj[name];
    var wrapped = wrapper(original);
    wrapped._shell64Learn = true;
    try { obj[name] = wrapped; } catch (e) { /* frozen surface */ }
  }
  function wrapConnectors(learn) {
    var conn = connectors();
    if (!conn) return;
    ['converseErgo', 'inspectErgoHeader', 'connectErgo'].forEach(function (name) {
      wrapOnce(conn, name, function (original) {
        return function () {
          var args = arguments;
          return Promise.resolve(original.apply(conn, args)).then(function (r) {
            try {
              if (r && r.ok) {
                if (name === 'converseErgo') {
                  learn.learnInteraction({ allocation: args[0], ergo: r },
                    { source: 'connector:ergo' });
                } else {
                  learn.learnErgo(r, {});
                }
                learn.save();
              }
            } catch (e) { /* learning never breaks the connector */ }
            return r;
          });
        };
      });
    });
    ['buildNative', 'assembleNative'].forEach(function (name) {
      wrapOnce(conn, name, function (original) {
        return function () {
          var r = original.apply(conn, arguments);
          try {
            if (r && r.ok) {
              learn.learnEvent({ kind: name }, { source: 'connector:native' });
            }
          } catch (e) { /* ignore */ }
          return r;
        };
      });
    });
  }
  function wrapRequests(learn) {
    var req = global && global.AutumnRequests;
    if (!req) return;
    wrapOnce(req, 'request', function (original) {
      return function (text) {
        var r = original.call(req, text);
        var settle = function (env) {
          try {
            if (env && env.ok && !env._shell64Learned) {
              env._shell64Learned = true;
              if (env.action === 'grammar.correct' ||
                  env.action === 'grammar.check') {
                if (env.result && env.result.allocation) {
                  learn.learnAllocation(env.result.allocation,
                    { source: 'prompt' });
                }
                learn.learnCorrections(env.result, { source: 'request' });
              } else if (env.action === 'grammar.allocate') {
                learn.learnAllocation(env.result, { source: 'prompt' });
              } else if (String(env.action).indexOf('shell64.learn') !== 0 &&
                         env.action !== 'help') {
                learn.learnEvent({ kind: env.action },
                  { source: 'request' });
              }
              learn.save();
            }
          } catch (e) { /* ignore */ }
          return env;
        };
        return (r && typeof r.then === 'function') ? r.then(settle) : settle(r);
      };
    });
  }

  var api = {
    createLearner: createLearner,
    learner: learner,
    installHooks: installHooks,
    LEARNED_REPO: LEARNED_REPO,
    STORAGE_PREFIX: STORAGE_PREFIX,
    isAdmin: isAdmin,
    isSignedIn: isSignedIn
  };
  // Convenience delegates to the default learner.
  ['learnAllocation', 'learnErgo', 'learnEvent', 'learnText',
   'learnInteraction', 'learnCorrections', 'learnSource', 'operate',
   'queryNative',
   'webResearch', 'status', 'manifest',
   'chunks', 'assembleWithSeed', 'syncToGitHub'].forEach(function (name) {
    api[name] = function () {
      var learn = learner();
      if (!learn) {
        return { ok: false, error: 'shell64-native-unavailable',
                 message: 'Load js/shell64-native.js first.' };
      }
      return learn[name].apply(learn, arguments);
    };
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.Shell64Learn = api;
    if (global.AUTUMN_SHELL64_LEARN !== false &&
        typeof document !== 'undefined') {
      installHooks();
    }
  }
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
