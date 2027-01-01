/*
 * autumn-requests.js — in-app request surface for Autumn.
 *
 * Plain classic script, no dependencies. Browser: window.AutumnRequests.
 * Node: module.exports (pure logic; globals are read dynamically so tests
 * and late-loading modules can stub window.AutumnGrammarReference,
 * window.Shell64Native, window.Shell64NativeSeed, window.AutumnConnectors
 * and window._ghAuth).
 *
 *   AutumnRequests.request(text) -> { ok, action, result }
 *                                |  { ok: false, action, error, message }
 *   (A Promise of the same shape when the routed handler is async,
 *    e.g. "connector ergo connect".) It never throws.
 *
 * Access model:
 *   - Guests and general signed-in users: grammar allocate/check,
 *     connectors list, Ergo status, transmute, shell64 status, help.
 *   - Ergo connect (fetching the model manifest) needs a signed-in user.
 *   - ADMIN-ONLY: building/assembling shell64 and handling the model file
 *     (Ergo header/range inspection, model inspect/download/load). Admin =
 *     window._ghAuth.isAdmin === true, or _ghAuth.role === 'admin', or the
 *     signed-in username equals window.AUTUMN_ADMIN_USERNAME
 *     (default 'dartsolarpunk' — the account handling the model file).
 *     Non-admins get { ok: false, error: 'admin-only', ... }.
 *   This is a UI/request gate; it is not a substitute for server-side
 *   enforcement wherever a real credential or file write is involved.
 *
 * Seed data: load shell64-native/seed/*.json and expose it as
 *   window.Shell64NativeSeed = { manifest: <manifest.json>,
 *                               chunks: [<chunk>, ...] }   // or chunksById
 * before issuing shell64 build/assemble/status requests.
 */
(function (global) {
  'use strict';

  var ERGO_BUCKET_URL =
    'https://huggingface.co/buckets/dartspacepunk/Shell-64-Ergo-Uncensored-bucket';
  var ERGO_INDEX_URL = ERGO_BUCKET_URL + '/resolve/shell64/index.json';
  var TRANSMUTE_URL =
    'https://github.com/DART-Skyboard/shell64/tree/main/tools/transmute';
  var DEFAULT_ADMIN_USERNAME = 'dartsolarpunk';

  var REQUESTS = [
    { command: 'grammar allocate <text>', access: 'guest',
      description: 'Allocate Tool Radian states for <text> via AutumnGrammarReference.allocate.' },
    { command: 'grammar check <text>', access: 'guest',
      description: 'Check <text>: local spell/grammar correction + allocation of the corrected text.' },
    { command: 'grammar correct <text>', access: 'guest',
      description: 'Correct spelling/grammar in <text> locally; returns corrected text + corrections with rule names.' },
    { command: 'grammar spell <word>', access: 'guest',
      description: 'Spell-check one word locally; ranked candidates from the in-app lexicon/WordNet.' },
    { command: 'grammar correction notes on|off', access: 'guest',
      description: 'Toggle the “I read that as…” correction note in chat replies.' },
    { command: 'shell64 status', access: 'guest',
      description: 'Report seeded Native Shell64 (Ash Tree) chunks, if loaded.' },
    { command: 'shell64 learn status', access: 'guest',
      description: 'Native shell64 socket learning status: learned chunks/states, sources, consent.' },
    { command: 'shell64 learn sync', access: 'admin',
      description: 'ADMIN-ONLY. Sync learned shell64 chunks to private leatr-ash (ashtree/shell64-native/learned/).' },
    { command: 'shell64 learn assemble', access: 'admin',
      description: 'ADMIN-ONLY. Assemble seed + learned chunks into the native shell64 index.' },
    { command: 'shell64 operate <text>', access: 'guest',
      description: 'Socket operator: allocate <text>, research via connectors (Ergo admin-gated), respond, learn.' },
    { command: 'shell64 build', access: 'admin',
      description: 'ADMIN-ONLY. Build a shell64-native manifest from the seeded chunks.' },
    { command: 'shell64 assemble', access: 'admin',
      description: 'ADMIN-ONLY. Assemble seeded chunks into a single shell64 index.' },
    { command: 'connector ergo status', access: 'guest',
      description: 'Ergo Shell64 connector status and last fetched manifest summary.' },
    { command: 'connector ergo connect', access: 'guest',
      description: 'Connect Ergo Shell64: fetch the public bucket index.json manifest. No HF login required.' },
    { command: 'connector hf status', access: 'guest',
      description: 'Hugging Face connection status (public / OAuth / token; login optional).' },
    { command: 'connector hf disconnect', access: 'guest',
      description: 'Disconnect Hugging Face / Ergo and clear the stored token on this device.' },
    { command: 'connector ergo chat on|off', access: 'admin',
      description: 'ADMIN-ONLY. Route main-chat prompts to Ergo decoded-index lookup (not inference).' },
    { command: 'connector ergo inspect', access: 'admin',
      description: 'ADMIN-ONLY. Model-file handling: range-fetch the first bytes of the first Ergo shard.' },
    { command: 'model inspect', access: 'admin',
      description: 'ADMIN-ONLY. Alias for "connector ergo inspect".' },
    { command: 'connector transmute', access: 'guest',
      description: 'Transmute converter link and description.' },
    { command: 'connectors list', access: 'guest',
      description: 'List connectors with status and access level.' },
    { command: 'help', access: 'guest',
      description: 'List accepted requests.' }
  ];

  /* ---------------- auth / admin gate ---------------- */

  function auth() {
    return (global && global._ghAuth) || null;
  }

  function adminUsername() {
    var configured = global && global.AUTUMN_ADMIN_USERNAME;
    return (typeof configured === 'string' && configured)
      ? configured : DEFAULT_ADMIN_USERNAME;
  }

  // Pure helpers: pass an auth object (defaults to window._ghAuth).
  function isSignedIn(a) {
    a = a === undefined ? auth() : a;
    return !!(a && a.username && a.loggedIn !== false);
  }

  function isAdmin(a) {
    a = a === undefined ? auth() : a;
    if (!a || a.loggedIn === false) return false;
    if (a.isAdmin === true) return true;
    if (typeof a.role === 'string' && a.role.toLowerCase() === 'admin') return true;
    return !!(a.username &&
      String(a.username).toLowerCase() === adminUsername().toLowerCase());
  }

  function authState() {
    var a = auth();
    return {
      signedIn: isSignedIn(a),
      username: isSignedIn(a) ? String(a.username) : null,
      isAdmin: isAdmin(a),
      adminUsername: adminUsername()
    };
  }

  function adminOnly(action) {
    return {
      ok: false,
      action: action,
      error: 'admin-only',
      message: 'Admin-only: building/assembling shell64 and handling the ' +
        'model file are restricted to the admin account (' +
        adminUsername() + ').'
    };
  }

  function signInRequired(action) {
    return {
      ok: false,
      action: action,
      error: 'sign-in-required',
      message: 'Sign in to enable account connectors.'
    };
  }

  function fail(action, error, message) {
    return { ok: false, action: action, error: error, message: message };
  }

  function ok(action, result) {
    return { ok: true, action: action, result: result };
  }

  // Wrap a possibly-async handler result; never reject/throw.
  function settle(action, value) {
    if (value && typeof value.then === 'function') {
      return value.then(
        function (v) { return (v && typeof v.ok === 'boolean') ? v : ok(action, v); },
        function (err) {
          return fail(action, 'handler-error',
            String((err && err.message) || err));
        }
      );
    }
    return (value && typeof value.ok === 'boolean') ? value : ok(action, value);
  }

  /* ---------------- seed / native helpers ---------------- */

  function seed() {
    var s = global && global.Shell64NativeSeed;
    if (!s) return null;
    var chunks = [];
    if (Array.isArray(s)) {
      chunks = s;
      return { manifest: null, chunks: chunks };
    }
    if (Array.isArray(s.chunks)) chunks = s.chunks;
    else if (s.chunksById && typeof s.chunksById === 'object') {
      chunks = Object.keys(s.chunksById).map(function (id) { return s.chunksById[id]; });
    }
    return { manifest: s.manifest || null, chunks: chunks };
  }

  function nativeStatus() {
    var s = seed();
    if (!s || (!s.manifest && s.chunks.length === 0)) {
      return {
        seeded: false,
        message: 'Seed chunks not loaded. Load shell64-native/seed/*.json ' +
          'into window.Shell64NativeSeed = { manifest, chunks }.'
      };
    }
    var states = s.chunks.reduce(function (n, c) {
      return n + ((c && c.entries && c.entries.length) || 0);
    }, 0);
    return {
      seeded: true,
      chunks: s.chunks.length,
      states: states,
      chunkIds: s.chunks.map(function (c) { return c && c.id; }),
      hasManifest: !!s.manifest,
      manifestOrder: (s.manifest && s.manifest.assembly &&
        s.manifest.assembly.order) || null
    };
  }

  function connectorsList() {
    var c = global && global.AutumnConnectors;
    if (c && typeof c.list === 'function') return c.list();
    var a = authState();
    return [
      { id: 'ergo-shell64', name: 'Ergo Shell64', access: 'signed-in',
        url: ERGO_BUCKET_URL, indexUrl: ERGO_INDEX_URL,
        status: 'not connected' },
      { id: 'transmute', name: 'Transmute converter', access: 'guest',
        url: TRANSMUTE_URL, status: 'link' },
      { id: 'shell64-native', name: 'Native Shell64 (Ash Tree)',
        access: 'admin', status: nativeStatus(),
        note: a.isAdmin ? 'admin: build/assemble enabled'
                        : 'build/assemble are admin-only' }
    ];
  }

  /* ---------------- request router ---------------- */

  function request(text) {
    try {
      return route(typeof text === 'string' ? text.trim() : '');
    } catch (err) {
      return fail('unknown', 'handler-error',
        String((err && err.message) || err));
    }
  }

  function route(raw) {
    if (!raw) {
      return fail('help', 'empty-request',
        'Empty request. Try "help".');
    }
    var lower = raw.toLowerCase().replace(/\s+/g, ' ');
    var m;

    if (lower === 'help' || lower === '?') {
      return ok('help', { requests: REQUESTS, auth: authState() });
    }

    if (lower === 'connectors list' || lower === 'connectors' ||
        lower === 'connector list') {
      return ok('connectors.list', { connectors: connectorsList(), auth: authState() });
    }

    if (lower === 'connector transmute' || lower === 'transmute') {
      return ok('connector.transmute', {
        name: 'Transmute converter',
        url: TRANSMUTE_URL,
        description: 'Converts models/data into shell64 form (variables/' +
          'degrees Tool Radian states) for the LEATR reflexive shell system.'
      });
    }

    // Grammar: keep the argument's original case.
    if (/^grammar\s+correction\s+notes\s+(on|off)$/i.test(raw)) {
      var connNotes = global && global.AutumnConnectors;
      if (!connNotes ||
          typeof connNotes.setCorrectionNotesEnabled !== 'function') {
        return fail('grammar.correction.notes', 'connector-unavailable',
          'AutumnConnectors is not loaded (load js/autumn-connectors.js).');
      }
      return ok('grammar.correction.notes', {
        correctionNotes: connNotes.setCorrectionNotesEnabled(
          /on$/i.test(raw)) });
    }
    m = raw.match(/^grammar\s+(allocate|check|correct|spell)\s+([\s\S]+)$/i);
    if (m) {
      var verb = m[1].toLowerCase();
      var arg = m[2].trim();
      var action = 'grammar.' + verb;
      var ref = global && global.AutumnGrammarReference;
      if (!ref) {
        return fail(action, 'grammar-reference-unavailable',
          'AutumnGrammarReference is not loaded, so grammar ' + verb +
          ' cannot run yet.');
      }
      if (verb === 'correct' || verb === 'spell') {
        var fn = verb === 'correct' ? ref.correct : ref.spell;
        if (typeof fn !== 'function') {
          return fail(action, 'grammar-reference-unavailable',
            'AutumnGrammarReference.' + verb + ' is not available.');
        }
        return settle(action, fn.call(ref,
          verb === 'spell' ? arg.split(/\s+/)[0] : arg));
      }
      if (verb === 'allocate') {
        if (typeof ref.allocate !== 'function') {
          return fail(action, 'grammar-reference-unavailable',
            'AutumnGrammarReference.allocate is not available.');
        }
        return settle(action, ref.allocate(arg));
      }
      var checker = (typeof ref.check === 'function' && ref.check) ||
                    (typeof ref.validate === 'function' && ref.validate) ||
                    (typeof ref.allocate === 'function' && ref.allocate);
      if (!checker) {
        return fail(action, 'grammar-reference-unavailable',
          'AutumnGrammarReference has no check/validate/allocate.');
      }
      return settle(action, checker.call(ref, arg));
    }
    if (/^grammar\s+(allocate|check|correct|spell)\s*$/i.test(raw)) {
      return fail('grammar', 'missing-argument',
        'Usage: grammar allocate|check|correct <text> | grammar spell <word>');
    }

    if (lower === 'shell64 status') {
      return ok('shell64.status', nativeStatus());
    }

    if (lower === 'shell64 learn status' || lower === 'shell64 learn') {
      var learn0 = global && global.Shell64Learn;
      if (!learn0 || typeof learn0.status !== 'function') {
        return fail('shell64.learn.status', 'shell64-learn-unavailable',
          'Shell64Learn is not loaded (load js/shell64-learn.js).');
      }
      return settle('shell64.learn.status', learn0.status());
    }

    if (lower === 'shell64 learn sync' ||
        lower === 'shell64 learn assemble') {
      var lAction = lower === 'shell64 learn sync'
        ? 'shell64.learn.sync' : 'shell64.learn.assemble';
      if (!isAdmin()) return adminOnly(lAction);
      var learn1 = global && global.Shell64Learn;
      if (!learn1) {
        return fail(lAction, 'shell64-learn-unavailable',
          'Shell64Learn is not loaded (load js/shell64-learn.js).');
      }
      if (lAction === 'shell64.learn.sync') {
        return settle(lAction, learn1.syncToGitHub());
      }
      try {
        var seedChunks = seed() ? seed().chunks : [];
        var learnedIndex = learn1.assembleWithSeed(seedChunks);
        return ok(lAction, { index: learnedIndex,
                             counts: learnedIndex.counts,
                             learned: learn1.status() });
      } catch (err) {
        return fail(lAction, 'shell64-error',
          String((err && err.message) || err));
      }
    }

    m = raw.match(/^shell64\s+operate\s+([\s\S]+)$/i);
    if (m) {
      var learn2 = global && global.Shell64Learn;
      if (!learn2 || typeof learn2.operate !== 'function') {
        return fail('shell64.operate', 'shell64-learn-unavailable',
          'Shell64Learn is not loaded (load js/shell64-learn.js).');
      }
      return settle('shell64.operate', learn2.operate(m[1].trim()));
    }

    if (lower === 'shell64 build' || lower === 'shell64 assemble') {
      var sAction = lower === 'shell64 build' ? 'shell64.build' : 'shell64.assemble';
      if (!isAdmin()) return adminOnly(sAction);
      var native = global && global.Shell64Native;
      if (!native) {
        return fail(sAction, 'shell64-native-unavailable',
          'Shell64Native is not loaded (load js/shell64-native.js).');
      }
      var s = seed();
      if (!s || s.chunks.length === 0) {
        return fail(sAction, 'seed-not-loaded',
          'Seed chunks not loaded. Load shell64-native/seed/*.json into ' +
          'window.Shell64NativeSeed = { manifest, chunks }.');
      }
      try {
        if (sAction === 'shell64.build') {
          var manifest = native.buildManifest(s.chunks);
          return ok(sAction, {
            manifest: manifest,
            chunks: manifest.chunks.length,
            states: manifest.chunks.reduce(function (n, c) { return n + c.states; }, 0)
          });
        }
        var useManifest = s.manifest || native.buildManifest(s.chunks);
        var byId = {};
        s.chunks.forEach(function (c) { byId[c.id] = c; });
        var index = native.assemble(useManifest, byId);
        return ok(sAction, { index: index, counts: index.counts });
      } catch (err) {
        return fail(sAction, 'shell64-error',
          String((err && err.message) || err));
      }
    }

    if (lower === 'connector ergo status' || lower === 'ergo status') {
      var conn = global && global.AutumnConnectors;
      if (conn && typeof conn.ergoStatus === 'function') {
        return settle('connector.ergo.status', conn.ergoStatus());
      }
      return ok('connector.ergo.status', {
        name: 'Ergo Shell64',
        url: ERGO_BUCKET_URL,
        indexUrl: ERGO_INDEX_URL,
        connected: false,
        status: 'connector not loaded (load js/autumn-connectors.js)'
      });
    }

    if (lower === 'connector hf status' || lower === 'hf status') {
      var connHf = global && global.AutumnConnectors;
      if (connHf && typeof connHf.hfStatus === 'function') {
        return settle('connector.hf.status', connHf.hfStatus());
      }
      return fail('connector.hf.status', 'connector-unavailable',
        'AutumnConnectors is not loaded (load js/autumn-connectors.js).');
    }
    if (lower === 'connector hf disconnect' || lower === 'hf disconnect' ||
        lower === 'connector ergo disconnect') {
      var connDc = global && global.AutumnConnectors;
      if (connDc && typeof connDc.disconnectHuggingFace === 'function') {
        return settle('connector.hf.disconnect',
          connDc.disconnectHuggingFace());
      }
      return fail('connector.hf.disconnect', 'connector-unavailable',
        'AutumnConnectors is not loaded (load js/autumn-connectors.js).');
    }
    if (/^(connector\s+)?ergo\s+chat\s+(on|off)$/.test(lower)) {
      if (!isAdmin()) return adminOnly('connector.ergo.chat');
      var connChat = global && global.AutumnConnectors;
      if (!connChat || typeof connChat.setErgoChatEnabled !== 'function') {
        return fail('connector.ergo.chat', 'connector-unavailable',
          'AutumnConnectors is not loaded (load js/autumn-connectors.js).');
      }
      return ok('connector.ergo.chat', {
        chatEnabled: connChat.setErgoChatEnabled(/on$/.test(lower)),
        note: 'Main-chat prompts route to Ergo decoded-index lookup ' +
          '(not inference) while Ergo is connected.'
      });
    }
    if (lower === 'connector ergo connect' || lower === 'ergo connect') {
      var conn2 = global && global.AutumnConnectors;
      if (!conn2 || typeof conn2.connectErgo !== 'function') {
        return fail('connector.ergo.connect', 'connector-unavailable',
          'AutumnConnectors is not loaded (load js/autumn-connectors.js).');
      }
      return settle('connector.ergo.connect', conn2.connectErgo());
    }

    // Model-file handling: admin-only, however it is phrased.
    if (lower === 'connector ergo inspect' || lower === 'ergo inspect' ||
        /^model\s+(inspect|handle|download|load|fetch)\b/.test(lower) ||
        /^connector\s+ergo\s+(inspect|download|load|fetch)\b/.test(lower)) {
      if (!isAdmin()) return adminOnly('connector.ergo.inspect');
      var conn3 = global && global.AutumnConnectors;
      if (!conn3 || typeof conn3.inspectErgoHeader !== 'function') {
        return fail('connector.ergo.inspect', 'connector-unavailable',
          'AutumnConnectors is not loaded (load js/autumn-connectors.js).');
      }
      return settle('connector.ergo.inspect', conn3.inspectErgoHeader());
    }

    return fail('unknown', 'unknown-request',
      'Unknown request: ' + JSON.stringify(raw) + '. Try "help".');
  }

  var api = {
    request: request,
    REQUESTS: REQUESTS,
    isAdmin: isAdmin,
    isSignedIn: isSignedIn,
    authState: authState,
    adminUsername: adminUsername,
    nativeStatus: nativeStatus,
    connectorsList: connectorsList,
    ERGO_BUCKET_URL: ERGO_BUCKET_URL,
    ERGO_INDEX_URL: ERGO_INDEX_URL,
    TRANSMUTE_URL: TRANSMUTE_URL,
    DEFAULT_ADMIN_USERNAME: DEFAULT_ADMIN_USERNAME
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.AutumnRequests = api;
  }
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
