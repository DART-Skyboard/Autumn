/*
 * autumn-connectors.js — self-mounting connector menu for Autumn.
 *
 * Plain classic script, no dependencies. Load after (or before — globals
 * are read dynamically) js/shell64-native.js and js/autumn-requests.js.
 * Node: module.exports exposes the pure logic (constants, auth/admin
 * helpers, manifest summary); DOM mounting only happens in a browser.
 *
 * Mounting: polls for #hdr-key-btn / #gh-user-menu / header and injects a
 * "CONNECTORS" button + panel beside KEYS/profile. If none appear after
 * polling, a fixed-position button is added instead. Off-switch:
 * set window.AUTUMN_CONNECTORS = false before this script loads.
 *
 * Access model:
 *   - Guests: connector list, Ergo status, Transmute link, grammar
 *     requests. Account connectors need sign-in.
 *   - General signed-in users: + Ergo connect (fetch index.json manifest).
 *   - ADMIN-ONLY: building/assembling Native Shell64 and handling the
 *     model file (Ergo header/range inspection). Admin =
 *     window._ghAuth.isAdmin === true, or _ghAuth.role === 'admin', or the
 *     signed-in username equals window.AUTUMN_ADMIN_USERNAME
 *     (default 'dartsolarpunk'). Those controls are disabled with a note
 *     for everyone else, and the underlying functions refuse as well.
 *     This is a UI gate, not server-side enforcement.
 */
(function (global) {
  'use strict';

  var ERGO_BUCKET_URL =
    'https://huggingface.co/buckets/dartspacepunk/Shell-64-Ergo-Uncensored-bucket';
  var ERGO_RESOLVE_BASE = ERGO_BUCKET_URL + '/resolve/';
  var ERGO_INDEX_URL = ERGO_RESOLVE_BASE + 'shell64/index.json';
  var TRANSMUTE_URL =
    'https://github.com/DART-Skyboard/shell64/tree/main/tools/transmute';
  var DEFAULT_ADMIN_USERNAME = 'dartsolarpunk';
  var STORAGE_KEY = 'autumn.ergo.shell64.manifest';
  var POLL_MS = 250;
  var POLL_TRIES = 40; // ~10s, then fall back to a fixed-position button.

  var ergoManifest = null;   // in-memory copy of the fetched index.json
  var ergoFetchedAt = null;

  /* ---------------- auth / admin gate (pure) ---------------- */

  function auth() { return (global && global._ghAuth) || null; }

  function adminUsername() {
    var configured = global && global.AUTUMN_ADMIN_USERNAME;
    return (typeof configured === 'string' && configured)
      ? configured : DEFAULT_ADMIN_USERNAME;
  }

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

  /* ---------------- Ergo manifest (pure helpers) ---------------- */

  function summarizeManifest(manifest) {
    if (!manifest || typeof manifest !== 'object') return null;
    function pick() {
      for (var i = 0; i < arguments.length; i++) {
        if (manifest[arguments[i]] !== undefined) return manifest[arguments[i]];
      }
      return undefined;
    }
    var shards = pick('shards', 'files', 'parts');
    return {
      complete: pick('complete', 'is_complete', 'done') === true,
      shards_done: pick('shards_done', 'done_shards', 'completed_shards'),
      shards_total: pick('shards_total', 'total_shards',
        Array.isArray(shards) ? '__len__' : 'shard_count'),
      shardCount: Array.isArray(shards) ? shards.length : undefined,
      keys: Object.keys(manifest)
    };
  }

  // Normalize the shards_total placeholder used above.
  function fixSummary(summary, manifest) {
    if (summary && summary.shards_total === '__len__') {
      var shards = manifest.shards || manifest.files || manifest.parts;
      summary.shards_total = Array.isArray(shards) ? shards.length : undefined;
    }
    return summary;
  }

  function firstShardUrl(manifest) {
    var path = firstShardPath(manifest);
    if (!path) return null;
    if (/^https?:\/\//i.test(path)) return path;
    return ERGO_RESOLVE_BASE + String(path).replace(/^\/+/, '');
  }

  function storedManifest() {
    if (ergoManifest) return ergoManifest;
    try {
      if (global && global.localStorage) {
        var raw = global.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          ergoManifest = JSON.parse(raw);
          return ergoManifest;
        }
      }
    } catch (e) { /* storage unavailable / corrupt: treat as not connected */ }
    return null;
  }

  function ergoStatus() {
    var manifest = storedManifest();
    var summary = manifest ? fixSummary(summarizeManifest(manifest), manifest) : null;
    return {
      id: 'ergo-shell64',
      name: 'Ergo Shell64',
      url: ERGO_BUCKET_URL,
      indexUrl: ERGO_INDEX_URL,
      connected: !!manifest,
      fetchedAt: ergoFetchedAt,
      complete: summary ? summary.complete : undefined,
      shards_done: summary ? summary.shards_done : undefined,
      shards_total: summary ? summary.shards_total : undefined,
      status: manifest
        ? ('manifest loaded: complete=' + summary.complete +
           ', shards ' + summary.shards_done + '/' + summary.shards_total)
        : 'not connected'
    };
  }

  function fetchFn() {
    if (global && typeof global.fetch === 'function') return global.fetch.bind(global);
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  /*
   * Connect = fetch shell64/index.json and keep the manifest (memory +
   * localStorage). Signed-in users only. This does NOT download the model:
   * the ~500GB model cannot load whole. The .s64c decoder
   * (js/shell64-decoder.js, window.Shell64Decoder) range-fetches shard
   * headers/dictionaries/chunks on demand; see converseErgo() below.
   * Full in-browser inference is still out of scope.
   */
  function connectErgo() {
    if (!isSignedIn()) {
      return Promise.resolve({
        ok: false, action: 'connector.ergo.connect',
        error: 'sign-in-required',
        message: 'guest — sign in to enable account connectors'
      });
    }
    var doFetch = fetchFn();
    if (!doFetch) {
      return Promise.resolve({
        ok: false, action: 'connector.ergo.connect',
        error: 'fetch-unavailable', message: 'fetch() is not available here.'
      });
    }
    return doFetch(ERGO_INDEX_URL, { headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('index.json HTTP ' + res.status);
        return res.json();
      })
      .then(function (manifest) {
        ergoManifest = manifest;
        ergoFetchedAt = new Date().toISOString();
        try {
          if (global && global.localStorage) {
            global.localStorage.setItem(STORAGE_KEY, JSON.stringify(manifest));
          }
        } catch (e) { /* manifest may exceed storage quota; memory copy kept */ }
        var summary = fixSummary(summarizeManifest(manifest), manifest);
        return {
          ok: true, action: 'connector.ergo.connect',
          result: {
            url: ERGO_BUCKET_URL, indexUrl: ERGO_INDEX_URL,
            complete: summary.complete,
            shards_done: summary.shards_done,
            shards_total: summary.shards_total,
            fetchedAt: ergoFetchedAt,
            note: 'Manifest stored. Shard lookup needs ' +
              'js/shell64-decoder.js (range-fetch .s64c decoder); ' +
              'the ~500GB model cannot load whole.'
          }
        };
      })
      .catch(function (err) {
        return {
          ok: false, action: 'connector.ergo.connect',
          error: 'fetch-failed',
          message: String((err && err.message) || err)
        };
      });
  }

  /*
   * ADMIN-ONLY model-file handling: range-fetch the first bytes of the
   * first shard named by the manifest (header inspection). Never downloads
   * a whole shard, let alone the whole model.
   */
  function inspectErgoHeader(byteCount) {
    if (!isAdmin()) {
      return Promise.resolve({
        ok: false, action: 'connector.ergo.inspect', error: 'admin-only',
        message: 'Admin-only: handling the model file is restricted to ' +
          'the admin account (' + adminUsername() + ').'
      });
    }
    var doFetch = fetchFn();
    if (!doFetch) {
      return Promise.resolve({
        ok: false, action: 'connector.ergo.inspect',
        error: 'fetch-unavailable', message: 'fetch() is not available here.'
      });
    }
    var n = Math.max(1, Math.min(65536, Math.floor(byteCount) || 256));
    var ready = storedManifest()
      ? Promise.resolve({ ok: true })
      : connectErgo();
    return ready.then(function (connected) {
      if (!connected.ok) return connected;
      var url = firstShardUrl(ergoManifest);
      if (!url) {
        return {
          ok: false, action: 'connector.ergo.inspect',
          error: 'no-shard-in-manifest',
          message: 'Manifest names no shard file to inspect. Keys: ' +
            Object.keys(ergoManifest || {}).join(', ')
        };
      }
      return doFetch(url, { headers: { Range: 'bytes=0-' + (n - 1) } })
        .then(function (res) {
          return res.arrayBuffer().then(function (buf) {
            var bytes = new Uint8Array(buf);
            var hex = [];
            for (var i = 0; i < Math.min(16, bytes.length); i++) {
              var h = bytes[i].toString(16);
              hex.push(h.length < 2 ? '0' + h : h);
            }
            return {
              ok: res.ok || res.status === 206,
              action: 'connector.ergo.inspect',
              result: {
                url: url,
                httpStatus: res.status,
                rangeHonored: res.status === 206,
                contentRange: res.headers && res.headers.get
                  ? res.headers.get('content-range') : null,
                bytesReceived: bytes.length,
                headerHex: hex.join(' '),
                note: 'Header inspection only. Full inference needs the ' +
                  '.s64c decoder (rANS) + range-fetch streaming.'
              }
            };
          });
        });
    }).catch(function (err) {
      return {
        ok: false, action: 'connector.ergo.inspect',
        error: 'fetch-failed', message: String((err && err.message) || err)
      };
    });
  }

  /*
   * ADMIN-ONLY Ergo lookup ("converse"): prompt allocation result in
   * (autumn-grammar-reference allocate() shape), decoded .s64c index
   * entries out. Delegates to js/shell64-decoder.js
   * (window.Shell64Decoder.createErgoClient) with the bucket resolve
   * base; shardPath defaults to the first shard named by the manifest.
   * Bounded by maxTensors / maxStatesPerTensor; ANS chunks are fetched
   * whole (see shell64-decoder.js header). This is lookup/inspection,
   * not inference. Admin-gated like inspectErgoHeader because it
   * handles model-file bytes.
   */
  function ergoDecoder() {
    return (global && global.Shell64Decoder) || null;
  }

  function converseErgo(allocation, options) {
    options = options || {};
    if (!isAdmin()) {
      return Promise.resolve({
        ok: false, action: 'connector.ergo.converse', error: 'admin-only',
        message: 'Admin-only: handling the model file is restricted to ' +
          'the admin account (' + adminUsername() + ').'
      });
    }
    var decoder = ergoDecoder();
    if (!decoder || typeof decoder.createErgoClient !== 'function') {
      return Promise.resolve({
        ok: false, action: 'connector.ergo.converse',
        error: 'decoder-not-loaded',
        message: 'Load js/shell64-decoder.js first (window.Shell64Decoder).'
      });
    }
    var ready = (options.shardPath || storedManifest())
      ? Promise.resolve({ ok: true })
      : connectErgo();
    return ready.then(function (connected) {
      if (!connected.ok) return connected;
      var shardPath = options.shardPath || firstShardPath(ergoManifest);
      if (!shardPath) {
        return {
          ok: false, action: 'connector.ergo.converse',
          error: 'no-shard-in-manifest',
          message: 'Manifest names no shard file; pass options.shardPath.'
        };
      }
      var client = decoder.createErgoClient({
        baseUrl: ERGO_RESOLVE_BASE,
        fetchImpl: fetchFn() || undefined
      });
      return client.converse(allocation, {
        shardPath: shardPath,
        maxTensors: options.maxTensors,
        perGroup: options.perGroup,
        maxStatesPerTensor: options.maxStatesPerTensor,
        sampleStates: options.sampleStates
      }).then(function (result) {
        return {
          ok: true, action: 'connector.ergo.converse', result: result
        };
      });
    }).catch(function (err) {
      return {
        ok: false, action: 'connector.ergo.converse',
        error: 'converse-failed',
        message: String((err && err.message) || err)
      };
    });
  }

  // First shard path (not URL) named by the manifest, if any.
  function firstShardPath(manifest) {
    if (!manifest || typeof manifest !== 'object') return null;
    var list = manifest.shards || manifest.files || manifest.parts || null;
    var first = Array.isArray(list) ? list[0] : null;
    var path = null;
    if (typeof first === 'string') path = first;
    else if (first && typeof first === 'object') {
      path = first.path || first.file || first.name || first.url || null;
    }
    if (!path && typeof manifest.first_shard === 'string') {
      path = manifest.first_shard;
    }
    // Real bucket index shape: manifest is an object keyed by source
    // shard with {output: 'shell64/model-00002-of-00065.s64c', ...},
    // and tensor_files maps tensor name -> shard path.
    if (!path && manifest.manifest && typeof manifest.manifest === 'object') {
      var keys = Object.keys(manifest.manifest).sort();
      for (var i = 0; i < keys.length && !path; i++) {
        var entry = manifest.manifest[keys[i]];
        if (entry && typeof entry.output === 'string') path = entry.output;
      }
    }
    if (!path && manifest.tensor_files &&
        typeof manifest.tensor_files === 'object') {
      var tfKeys = Object.keys(manifest.tensor_files);
      if (tfKeys.length) path = manifest.tensor_files[tfKeys[0]];
    }
    if (!path) return null;
    if (/^https?:\/\//i.test(path)) {
      return path.indexOf(ERGO_RESOLVE_BASE) === 0
        ? path.slice(ERGO_RESOLVE_BASE.length) : path;
    }
    return String(path).replace(/^\/+/, '');
  }

  /* ---------------- Native Shell64 (Ash Tree) ---------------- */

  function seed() {
    var s = global && global.Shell64NativeSeed;
    if (!s) return null;
    if (Array.isArray(s)) return { manifest: null, chunks: s };
    var chunks = [];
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
        id: 'shell64-native', name: 'Native Shell64 (Ash Tree)',
        seeded: false,
        status: 'seed chunks not loaded (window.Shell64NativeSeed)'
      };
    }
    var states = s.chunks.reduce(function (n, c) {
      return n + ((c && c.entries && c.entries.length) || 0);
    }, 0);
    var learn = (global && global.Shell64Learn &&
                 typeof global.Shell64Learn.status === 'function')
      ? global.Shell64Learn.status() : null;
    return {
      id: 'shell64-native', name: 'Native Shell64 (Ash Tree)',
      seeded: true, chunks: s.chunks.length, states: states,
      learned: learn,
      learnedStates: learn ? learn.learnedStates : 0,
      chunkIds: s.chunks.map(function (c) { return c && c.id; }),
      status: s.chunks.length + ' seeded chunk(s), ' + states + ' state(s)'
    };
  }

  // ADMIN-ONLY. Routed through AutumnRequests when present so there is a
  // single gate; falls back to Shell64Native directly (gate re-checked).
  function nativeAction(verb) {
    var action = 'shell64.' + verb;
    if (!isAdmin()) {
      return {
        ok: false, action: action, error: 'admin-only',
        message: 'Admin-only: building/assembling shell64 is restricted ' +
          'to the admin account (' + adminUsername() + ').'
      };
    }
    var requests = global && global.AutumnRequests;
    if (requests && typeof requests.request === 'function') {
      return requests.request('shell64 ' + verb);
    }
    var native = global && global.Shell64Native;
    var s = seed();
    if (!native || !s || s.chunks.length === 0) {
      return {
        ok: false, action: action, error: 'seed-not-loaded',
        message: 'Load js/shell64-native.js and the seed chunks ' +
          '(window.Shell64NativeSeed) first.'
      };
    }
    try {
      if (verb === 'build') {
        return { ok: true, action: action,
                 result: { manifest: native.buildManifest(s.chunks) } };
      }
      var byId = {};
      s.chunks.forEach(function (c) { byId[c.id] = c; });
      var index = native.assemble(s.manifest || native.buildManifest(s.chunks), byId);
      return { ok: true, action: action, result: { index: index, counts: index.counts } };
    } catch (err) {
      return { ok: false, action: action, error: 'shell64-error',
               message: String((err && err.message) || err) };
    }
  }

  function list() {
    var a = authState();
    return [
      Object.assign(ergoStatus(), { access: 'signed-in',
        inspectAccess: 'admin' }),
      { id: 'transmute', name: 'Transmute converter', access: 'guest',
        url: TRANSMUTE_URL, status: 'link',
        description: 'Converts models/data into shell64 form (variables/' +
          'degrees Tool Radian states) for the LEATR reflexive shell system.' },
      Object.assign(nativeStatus(), { access: 'admin',
        note: a.isAdmin ? 'admin: build/assemble enabled'
                        : 'build/assemble are admin-only (' +
                          adminUsername() + ')' })
    ];
  }

  var api = {
    ERGO_BUCKET_URL: ERGO_BUCKET_URL,
    ERGO_RESOLVE_BASE: ERGO_RESOLVE_BASE,
    ERGO_INDEX_URL: ERGO_INDEX_URL,
    TRANSMUTE_URL: TRANSMUTE_URL,
    DEFAULT_ADMIN_USERNAME: DEFAULT_ADMIN_USERNAME,
    STORAGE_KEY: STORAGE_KEY,
    isAdmin: isAdmin,
    isSignedIn: isSignedIn,
    authState: authState,
    adminUsername: adminUsername,
    list: list,
    ergoStatus: ergoStatus,
    connectErgo: connectErgo,
    inspectErgoHeader: inspectErgoHeader,
    converseErgo: converseErgo,
    ergoDecoderLoaded: function () { return !!ergoDecoder(); },
    nativeStatus: nativeStatus,
    buildNative: function () { return nativeAction('build'); },
    assembleNative: function () { return nativeAction('assemble'); },
    summarizeManifest: function (m) { return fixSummary(summarizeManifest(m), m || {}); },
    firstShardUrl: firstShardUrl,
    mount: mount
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.AutumnConnectors = api;
  }

  /* ---------------- panel UI (browser only) ---------------- */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function injectStyles() {
    if (document.getElementById('autumn-connectors-style')) return;
    var style = el('style');
    style.id = 'autumn-connectors-style';
    style.textContent = [
      '.autumn-connectors-btn{cursor:pointer}',
      '.autumn-connectors-btn--fixed{position:fixed;right:16px;bottom:16px;z-index:99998;',
      ' padding:8px 14px;border-radius:8px;border:1px solid var(--aut-ui-btn-border,var(--border,rgba(0,255,204,.35)));',
      ' background:var(--aut-ui-btn-fill,var(--panel,rgba(6,16,32,.72)));color:var(--aut-ui-btn-ink,var(--text,#c8e6f0));',
      ' backdrop-filter:blur(var(--aut-ui-blur,18px));-webkit-backdrop-filter:blur(var(--aut-ui-blur,18px));',
      ' font:600 12px system-ui,sans-serif;letter-spacing:.08em}',
      '.autumn-connectors-panel{position:fixed;top:56px;right:16px;z-index:99999;width:min(430px,calc(100vw - 32px));',
      ' max-height:calc(100vh - 80px);overflow:auto;border-radius:var(--r,14px);padding:14px 16px;',
      ' background:var(--aut-ui-surface-fill,var(--panel,rgba(6,16,32,.72)));',
      ' backdrop-filter:blur(var(--aut-ui-blur,18px));-webkit-backdrop-filter:blur(var(--aut-ui-blur,18px));',
      ' color:var(--aut-ui-ink,var(--text,#c8e6f0));border:1px solid var(--aut-ui-border-soft,var(--border,rgba(0,255,204,.12)));',
      ' box-shadow:0 18px 50px rgba(0,0,0,.45),0 0 24px var(--aut-ui-glow-b,transparent);font:13px/1.5 system-ui,sans-serif}',
      '.autumn-connectors-panel .ac-header{display:flex;align-items:center;gap:8px;cursor:move;user-select:none;',
      ' -webkit-user-select:none;touch-action:none;margin:-4px -6px 4px;padding:4px 6px;border-radius:8px}',
      '.autumn-connectors-panel .ac-header h3{flex:1}',
      '.autumn-connectors-panel h3{margin:0 0 4px;font-size:13px;letter-spacing:.12em;color:var(--cyan,#00ffcc)}',
      '.autumn-connectors-panel h4{margin:14px 0 4px;font-size:12px;letter-spacing:.06em;color:var(--bright,var(--text,#d0e8f0))}',
      '.autumn-connectors-panel a{color:var(--cyan,#00ffcc);word-break:break-all}',
      '.autumn-connectors-panel .ac-note{opacity:.8;font-size:12px}',
      '.autumn-connectors-panel .ac-status{font-size:12px;opacity:.92;word-break:break-word}',
      '.autumn-connectors-panel button{cursor:pointer;margin:6px 6px 0 0;padding:5px 12px;border-radius:7px;',
      ' border:1px solid var(--aut-ui-btn-border,var(--border,rgba(0,255,204,.35)));',
      ' background:var(--aut-ui-btn-fill,rgba(0,255,204,.08));color:var(--aut-ui-btn-ink,var(--text,#c8e6f0));',
      ' font:600 12px system-ui,sans-serif}',
      '.autumn-connectors-panel button:hover{background:var(--aut-ui-btn-fill-hi,rgba(0,255,204,.16))}',
      '.autumn-connectors-panel button[disabled]{cursor:not-allowed;opacity:.4}',
      '.autumn-connectors-panel input[type=text]{width:calc(100% - 92px);padding:6px 8px;border-radius:7px;',
      ' border:1px solid var(--aut-ui-border-soft,var(--border,rgba(0,255,204,.2)));',
      ' background:var(--aut-ui-input,rgba(255,255,255,.06));color:inherit}',
      '.autumn-connectors-panel pre{white-space:pre-wrap;word-break:break-word;font-size:11px;',
      ' background:var(--aut-ui-bubble-fill,rgba(255,255,255,.05));border-radius:8px;padding:8px;max-height:220px;overflow:auto}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function showResult(pre, value) {
    pre.hidden = false;
    try { pre.textContent = JSON.stringify(value, null, 2); }
    catch (e) { pre.textContent = String(value); }
  }

  // Draggable header, same pattern as arc-studio/url-preview panels:
  // mousedown/touchstart on header (not buttons), document move/up.
  function makeDraggable(panel, header) {
    if (header.__acDrag) return; header.__acDrag = true;
    var drag = false, ox = 0, oy = 0;
    function start(cx, cy) {
      drag = true;
      var r = panel.getBoundingClientRect();
      ox = cx - r.left; oy = cy - r.top;
      panel.style.transform = 'none';
      panel.style.left = r.left + 'px'; panel.style.top = r.top + 'px'; panel.style.right = 'auto';
    }
    function move(cx, cy) {
      if (!drag) return;
      panel.style.left = Math.max(0, Math.min(window.innerWidth - 80, cx - ox)) + 'px';
      panel.style.top = Math.max(0, Math.min(window.innerHeight - 60, cy - oy)) + 'px';
    }
    function end() {
      if (!drag) return; drag = false;
      try { localStorage.setItem('autumn-connectors-pos', JSON.stringify({ left: panel.style.left, top: panel.style.top })); } catch (e) {}
    }
    header.addEventListener('mousedown', function (e) { if (e.target.tagName !== 'BUTTON') start(e.clientX, e.clientY); });
    document.addEventListener('mousemove', function (e) { move(e.clientX, e.clientY); });
    document.addEventListener('mouseup', end);
    header.addEventListener('touchstart', function (e) { if (e.target.tagName !== 'BUTTON') { var t = e.touches[0]; start(t.clientX, t.clientY); } }, { passive: true });
    document.addEventListener('touchmove', function (e) { if (drag && e.touches.length === 1) { var t = e.touches[0]; move(t.clientX, t.clientY); } }, { passive: true });
    document.addEventListener('touchend', end);
    try {
      var saved = JSON.parse(localStorage.getItem('autumn-connectors-pos') || 'null');
      if (saved && saved.left) { panel.style.left = saved.left; panel.style.top = saved.top; panel.style.right = 'auto'; }
    } catch (e) {}
  }

  function renderPanel(panel) {
    var a = authState();
    panel.textContent = '';

    var close = el('button', null, '✕');
    close.style.cssText = 'float:right;margin:0;padding:2px 9px';
    close.setAttribute('aria-label', 'Close connectors panel');
    close.addEventListener('click', function () { panel.hidden = true; });
    var header = el('div', 'ac-header');
    header.appendChild(el('h3', null, 'CONNECTORS'));
    close.style.cssText = 'margin:0;padding:2px 9px';
    header.appendChild(close);
    panel.appendChild(header);
    makeDraggable(panel, header);
    panel.appendChild(el('div', 'ac-status',
      a.signedIn
        ? ('Signed in as ' + a.username + (a.isAdmin ? ' (admin)' : ''))
        : 'guest — sign in to enable account connectors'));

    var out = el('pre');
    out.hidden = true;

    function actionButton(label, enabled, disabledTitle, handler) {
      var btn = el('button', null, label);
      btn.type = 'button';
      if (!enabled) {
        btn.disabled = true;
        btn.title = disabledTitle || '';
      } else {
        btn.addEventListener('click', function () {
          btn.disabled = true;
          Promise.resolve()
            .then(handler)
            .then(function (r) { showResult(out, r); renderPanel(panel); panel.appendChild(out); showResult(out, r); })
            .catch(function (err) {
              showResult(out, { ok: false, message: String((err && err.message) || err) });
            })
            .then(function () { btn.disabled = false; });
        });
      }
      return btn;
    }

    /* (a) Ergo Shell64 */
    var ergo = ergoStatus();
    panel.appendChild(el('h4', null, 'Ergo Shell64 — model source'));
    var ergoLink = el('a', null, ERGO_BUCKET_URL);
    ergoLink.href = ERGO_BUCKET_URL;
    ergoLink.target = '_blank';
    ergoLink.rel = 'noopener noreferrer';
    panel.appendChild(ergoLink);
    panel.appendChild(el('div', 'ac-status', 'Status: ' + ergo.status));
    panel.appendChild(el('p', 'ac-note',
      'Connect fetches shell64/index.json (complete / shards_done / ' +
      'shards_total) and stores the manifest. The ~500GB model cannot ' +
      'load whole; with js/shell64-decoder.js loaded, the admin can ' +
      'range-fetch shard headers and decoded index entries ' +
      '(converseErgo) on demand.'));
    panel.appendChild(actionButton('Connect', a.signedIn,
      'Sign in to enable account connectors',
      function () { return connectErgo(); }));
    panel.appendChild(actionButton('Inspect header (admin)', a.isAdmin,
      'Admin-only: handling the model file is restricted to ' + a.adminUsername,
      function () { return inspectErgoHeader(); }));
    if (!a.isAdmin) {
      panel.appendChild(el('div', 'ac-note',
        'Model-file handling (header inspection) is admin-only (' +
        a.adminUsername + ').'));
    }

    /* (b) Transmute */
    panel.appendChild(el('h4', null, 'Transmute converter'));
    var transmuteLink = el('a', null, TRANSMUTE_URL);
    transmuteLink.href = TRANSMUTE_URL;
    transmuteLink.target = '_blank';
    transmuteLink.rel = 'noopener noreferrer';
    panel.appendChild(transmuteLink);
    panel.appendChild(el('p', 'ac-note',
      'Converts models/data into shell64 form — variables/degrees Tool ' +
      'Radian states for the LEATR reflexive shell system.'));

    /* (c) Native Shell64 (Ash Tree) */
    var native = nativeStatus();
    panel.appendChild(el('h4', null, 'Native Shell64 (Ash Tree)'));
    panel.appendChild(el('div', 'ac-status', 'Seeded chunks: ' + native.status));
    panel.appendChild(el('div', 'ac-status',
      'Learned (socket): ' + (native.learned
        ? native.learned.learnedStates + ' state(s) in ' +
          native.learned.learnedChunks + ' chunk(s)' +
          (native.learned.contentEnabled ? ', content learning ON'
                                         : ', structural only')
        : 'learning module not loaded')));
    panel.appendChild(el('p', 'ac-note',
      'Build/assemble shell64 chunks locally from the seeded grammar, ' +
      'punctuation and sequence chunks.'));
    panel.appendChild(actionButton('Build (admin)', a.isAdmin,
      'Admin-only: building shell64 is restricted to ' + a.adminUsername,
      function () { return nativeAction('build'); }));
    panel.appendChild(actionButton('Learn sync (admin)', a.isAdmin,
      'Admin-only: syncing learned shell64 is restricted to ' + a.adminUsername,
      function () {
        var req = global && global.AutumnRequests;
        return req ? req.request('shell64 learn sync')
          : { ok: false, message: 'AutumnRequests not loaded' };
      }));
    panel.appendChild(actionButton('Learn assemble (admin)', a.isAdmin,
      'Admin-only: assembling shell64 is restricted to ' + a.adminUsername,
      function () {
        var req = global && global.AutumnRequests;
        return req ? req.request('shell64 learn assemble')
          : { ok: false, message: 'AutumnRequests not loaded' };
      }));
    panel.appendChild(actionButton('Assemble (admin)', a.isAdmin,
      'Admin-only: assembling shell64 is restricted to ' + a.adminUsername,
      function () { return nativeAction('assemble'); }));
    if (!a.isAdmin) {
      panel.appendChild(el('div', 'ac-note',
        'Building/assembling shell64 is admin-only (' + a.adminUsername + ').'));
    }

    /* (d) In-app request box */
    panel.appendChild(el('h4', null, 'Request'));
    panel.appendChild(el('p', 'ac-note',
      'Try: grammar allocate <text> · connectors list · ' +
      'connector ergo status · help' +
      (a.isAdmin ? ' · shell64 assemble' : '')));
    var row = el('div');
    var input = el('input');
    input.type = 'text';
    input.placeholder = 'help';
    input.setAttribute('aria-label', 'Autumn request');
    var send = el('button', null, 'Send');
    send.type = 'button';
    function submit() {
      var text = input.value.trim();
      if (!text) return;
      var requests = global && global.AutumnRequests;
      if (!requests || typeof requests.request !== 'function') {
        showResult(out, { ok: false, error: 'requests-unavailable',
          message: 'AutumnRequests is not loaded (load js/autumn-requests.js).' });
        return;
      }
      Promise.resolve(requests.request(text)).then(
        function (r) { showResult(out, r); },
        function (err) {
          showResult(out, { ok: false, message: String((err && err.message) || err) });
        });
    }
    send.addEventListener('click', submit);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') submit();
    });
    row.appendChild(input);
    row.appendChild(send);
    panel.appendChild(row);
    panel.appendChild(out);
  }

  var mounted = false;
  function mount() {
    if (mounted) return true;
    if (typeof document === 'undefined') return false;
    if (global && global.AUTUMN_CONNECTORS === false) return false;
    if (document.getElementById('autumn-connectors-btn')) { mounted = true; return true; }

    var keysBtn = document.getElementById('hdr-key-btn');
    var userMenu = document.getElementById('gh-user-menu');
    var header = document.querySelector('header');
    if (!keysBtn && !userMenu && !header) return false; // keep polling

    injectStyles();
    var panel = el('div', 'autumn-connectors-panel');
    panel.id = 'autumn-connectors-panel';
    panel.hidden = true;
    document.body.appendChild(panel);

    var btn = el('button', 'autumn-connectors-btn', 'CONNECTORS');
    btn.type = 'button';
    btn.id = 'autumn-connectors-btn';
    btn.title = 'Connectors — Ergo Shell64, Transmute, Native Shell64';
    btn.addEventListener('click', function () {
      if (panel.hidden) renderPanel(panel); // refresh auth/status on open
      panel.hidden = !panel.hidden;
    });

    if (keysBtn && keysBtn.parentNode) {
      if (keysBtn.className) btn.className += ' ' + keysBtn.className;
      keysBtn.parentNode.insertBefore(btn, keysBtn.nextSibling);
    } else if (userMenu && userMenu.parentNode) {
      userMenu.parentNode.insertBefore(btn, userMenu);
    } else if (header) {
      header.appendChild(btn);
    } else {
      return false; // not ready yet; caller keeps polling / falls back
    }
    mounted = true;
    return true;
  }

  function mountFixed() {
    if (mounted || typeof document === 'undefined' || !document.body) return;
    if (global && global.AUTUMN_CONNECTORS === false) return;
    injectStyles();
    var panel = el('div', 'autumn-connectors-panel');
    panel.id = 'autumn-connectors-panel';
    panel.hidden = true;
    document.body.appendChild(panel);
    var btn = el('button',
      'autumn-connectors-btn autumn-connectors-btn--fixed', 'CONNECTORS');
    btn.type = 'button';
    btn.id = 'autumn-connectors-btn';
    btn.addEventListener('click', function () {
      if (panel.hidden) renderPanel(panel);
      panel.hidden = !panel.hidden;
    });
    document.body.appendChild(btn);
    mounted = true;
  }

  function autoMount() {
    if (typeof document === 'undefined') return;          // Node: pure logic
    if (global && global.AUTUMN_CONNECTORS === false) return; // off-switch
    var tries = 0;
    (function poll() {
      if (global && global.AUTUMN_CONNECTORS === false) return;
      if (document.body && mount()) return;
      tries++;
      if (tries >= POLL_TRIES) { mountFixed(); return; }
      setTimeout(poll, POLL_MS);
    })();
  }

  autoMount();
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
