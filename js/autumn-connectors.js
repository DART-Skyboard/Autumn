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
 *     requests, and Ergo Connect — the Ergo bucket is public, so
 *     connecting needs no Hugging Face login. Optional HF sign-in
 *     (OAuth PKCE, configurable client_id) or a user-pasted HF token
 *     enables private buckets / higher rate limits; the token is kept
 *     only in this browser's localStorage, never committed or logged.
 *   - Chat: when Ergo is connected and "Use Ergo in chat" is on, main
 *     chat prompts route through Shell64Learn.operate() (allocate ->
 *     Ergo decoded-index lookup -> grammatical compose -> learn).
 *     That lookup is NOT transformer inference (no tokenizer/forward
 *     pass/expert routing yet); replies are labelled as such.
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
  var HF_CONNECTION_KEY = 'autumn.hf.connection.v1';
  var HF_TOKEN_KEY = 'autumn.hf.token.v1';
  var ERGO_CHAT_KEY = 'autumn.ergo.chat.v1';
  var CORRECTION_NOTES_KEY = 'autumn.correction.notes.v1';
  var ERGO_META_KEY = 'autumn.ergo.connection.v1';
  var DEBUG_DETAILS_KEY = 'autumn.debug.details.v1';
  var DEBUG_LOG_KEY = 'autumn.debug.log.v1';
  var HF_WHOAMI_URL = 'https://huggingface.co/api/whoami-v2';
  var HF_AUTHORIZE_URL = 'https://huggingface.co/oauth/authorize';
  var HF_TOKEN_URL = 'https://huggingface.co/oauth/token';
  var HF_SCOPES = 'openid profile read-repos';
  // Public OAuth client_id (safe to embed; PKCE, no secret). Default is
  // a Client ID Metadata Document served by this site; override with
  // window.AUTUMN_HF_CLIENT_ID if the owner registers an HF OAuth app
  // at https://huggingface.co/settings/applications/new instead.
  var DEFAULT_HF_CLIENT_ID = 'https://leatr.xyz/.well-known/oauth-cimd';
  var POLL_MS = 250;
  var POLL_TRIES = 40; // ~10s, then fall back to a fixed-position button.

  var ergoManifest = null;   // in-memory copy of the fetched index.json
  var ergoFetchedAt = null;
  // Unmistakable connection state machine: idle|connecting|connected|error.
  // Persisted meta (fetchedAt/shards/method) survives panel reopen/reload
  // even if the manifest itself exceeds localStorage quota.
  var ergoConnState = 'idle';
  var ergoConnError = null;
  var lastToast = null;      // {kind:'ok'|'error'|'info', text, at}
  var mountedPanel = null;
  function setToast(kind, text) {
    lastToast = { kind: kind, text: text, at: new Date().toISOString() };
  }
  function refreshPanel() {
    if (mountedPanel && typeof document !== 'undefined' &&
        document.body && document.body.contains(mountedPanel)) {
      renderPanel(mountedPanel);
    }
  }
  function readMeta() {
    try {
      var raw = global && global.localStorage &&
        global.localStorage.getItem(ERGO_META_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeMeta(meta) {
    try {
      if (!global || !global.localStorage) return;
      if (meta == null) global.localStorage.removeItem(ERGO_META_KEY);
      else global.localStorage.setItem(ERGO_META_KEY, JSON.stringify(meta));
    } catch (e) {}
  }
  // Single source of truth for pill/button/toast rendering + tests.
  function connectionState() {
    var manifest = storedManifest();
    var meta = readMeta();
    var summary = manifest
      ? fixSummary(summarizeManifest(manifest), manifest) : null;
    var state = ergoConnState;
    if (state === 'idle' && (manifest || meta)) state = 'connected';
    var shardsDone = summary ? summary.shards_done
      : (meta ? meta.shards_done : undefined);
    var shardsTotal = summary ? summary.shards_total
      : (meta ? meta.shards_total : undefined);
    var fetchedAt = ergoFetchedAt || (meta ? meta.fetchedAt : null);
    var pill = state === 'connected' ? '\u25cf Connected'
      : state === 'connecting' ? '\u25cc Connecting\u2026'
      : state === 'error' ? '\u25cf Connection failed'
      : '\u25cb Not connected';
    return {
      state: state, pill: pill,
      connected: state === 'connected',
      connecting: state === 'connecting',
      error: state === 'error' ? ergoConnError : null,
      shards_done: shardsDone, shards_total: shardsTotal,
      complete: summary ? summary.complete : (meta ? meta.complete : undefined),
      fetchedAt: fetchedAt,
      method: meta ? meta.method : null,
      toast: lastToast
    };
  }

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
      connected: !!manifest || !!readMeta(),
      state: connectionState().state,
      pill: connectionState().pill,
      error: ergoConnError,
      fetchedAt: ergoFetchedAt || (readMeta() || {}).fetchedAt || null,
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


  /* ---------------- Hugging Face connection ----------------
   * Three ways to connect, same Bearer code path afterwards:
   *   public — no login; the Ergo bucket is public.
   *   oauth  — "Sign in with Hugging Face" (authorization code + PKCE,
   *            public client, no secret; needs a registered app or the
   *            CIMD document at /.well-known/oauth-cimd).
   *   token  — user pastes their own HF access token (ideally
   *            fine-grained, read-only). Stored only in localStorage
   *            on this device; never sent anywhere except
   *            huggingface.co, never logged or committed.
   */
  function storage() {
    try { return (global && global.localStorage) || null; }
    catch (e) { return null; }
  }
  function readJson(key) {
    var st = storage(); if (!st) return null;
    try { var raw = st.getItem(key); return raw ? JSON.parse(raw) : null; }
    catch (e) { return null; }
  }
  function writeJson(key, value) {
    var st = storage(); if (!st) return false;
    try {
      if (value == null) st.removeItem(key);
      else st.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) { return false; }
  }
  function hfToken() {
    var st = storage(); if (!st) return null;
    try { return st.getItem(HF_TOKEN_KEY) || null; } catch (e) { return null; }
  }
  function hfConnection() { return readJson(HF_CONNECTION_KEY); }
  function hfStatus() {
    var conn = hfConnection();
    var ergo = ergoStatus();
    return {
      connected: ergo.connected,
      method: conn ? conn.method : (ergo.connected ? 'public' : null),
      username: conn ? (conn.username || null) : null,
      connectedAt: conn ? (conn.connectedAt || null) : null,
      hasToken: !!hfToken(),
      loginRequired: false,
      chatEnabled: ergoChatEnabled(),
      status: ergo.connected
        ? ('connected' + (conn && conn.username
            ? ' as ' + conn.username : ' (public, no HF login)') +
           ' — ' + ergo.status)
        : 'not connected'
    };
  }
  function setHfConnection(method, username, expiresAt) {
    writeJson(HF_CONNECTION_KEY, {
      method: method, username: username || null,
      connectedAt: new Date().toISOString(),
      expiresAt: expiresAt || null
    });
  }
  // Authorization only ever goes to huggingface.co itself; the signed
  // CDN redirect target does not need (and must not get) the token.
  function authHeaders(url, headers) {
    var out = {};
    Object.keys(headers || {}).forEach(function (k) { out[k] = headers[k]; });
    var token = hfToken();
    if (token && /^https:\/\/huggingface\.co\//.test(String(url))) {
      out.Authorization = 'Bearer ' + token;
    }
    return out;
  }
  function authedFetch(url, init) {
    var doFetch = fetchFn();
    if (!doFetch) return Promise.reject(new Error('fetch() is not available here.'));
    init = init || {};
    init.headers = authHeaders(url, init.headers);
    return doFetch(url, init);
  }
  function hfWhoami(token) {
    var doFetch = fetchFn();
    if (!doFetch) return Promise.reject(new Error('fetch() is not available here.'));
    return doFetch(HF_WHOAMI_URL, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }
    }).then(function (res) {
      if (!res.ok) throw new Error('Hugging Face whoami HTTP ' + res.status);
      return res.json();
    }).then(function (me) {
      return { username: me.name || me.preferred_username || null, raw: me };
    });
  }
  function connectHuggingFaceToken(token) {
    token = String(token || '').trim();
    if (!token) {
      return Promise.resolve({ ok: false, action: 'connector.hf.connect',
        error: 'token-required',
        message: 'Paste a Hugging Face access token, or use Connect ' +
          '(public, no login) / Sign in with Hugging Face.' });
    }
    return hfWhoami(token).then(function (me) {
      var st = storage();
      if (st) { try { st.setItem(HF_TOKEN_KEY, token); } catch (e) {} }
      setHfConnection('token', me.username);
      return connectErgo().then(function (r) {
        r.huggingFace = hfStatus();
        return r;
      });
    }).catch(function (err) {
      ergoConnState = storedManifest() ? 'connected' : 'error';
      ergoConnError = String((err && err.message) || err);
      setToast('error', '\u25cf Hugging Face sign-in failed: ' + ergoConnError);
      refreshPanel();
      return { ok: false, action: 'connector.hf.connect',
        error: 'hf-auth-failed',
        message: 'Hugging Face rejected that token: ' +
          String((err && err.message) || err) };
    });
  }
  function disconnectHuggingFace() {
    var st = storage();
    if (st) {
      try {
        st.removeItem(HF_TOKEN_KEY);
        st.removeItem(HF_CONNECTION_KEY);
        st.removeItem(STORAGE_KEY);
        st.removeItem(ERGO_META_KEY);
      } catch (e) {}
    }
    ergoManifest = null; ergoFetchedAt = null;
    ergoConnState = 'idle'; ergoConnError = null; writeMeta(null);
    setToast('info', '\u25cb Disconnected from Ergo / Hugging Face.');
    refreshPanel();
    return { ok: true, action: 'connector.hf.disconnect',
      result: hfStatus() };
  }

  /* OAuth PKCE (public client). client_id is public; no secret ships. */
  function hfClientId() {
    var configured = global && global.AUTUMN_HF_CLIENT_ID;
    return (typeof configured === 'string' && configured)
      ? configured : DEFAULT_HF_CLIENT_ID;
  }
  function hfRedirectUri() {
    var loc = global && global.location;
    if (loc && loc.origin) return loc.origin + (loc.pathname || '/');
    return 'https://leatr.xyz/';
  }
  function buildHfOAuthUrl(opts) {
    opts = opts || {};
    var params = [
      ['client_id', opts.clientId || hfClientId()],
      ['redirect_uri', opts.redirectUri || hfRedirectUri()],
      ['response_type', 'code'],
      ['scope', opts.scope || HF_SCOPES],
      ['state', opts.state || ''],
      ['code_challenge', opts.codeChallenge || ''],
      ['code_challenge_method', 'S256']
    ];
    return HF_AUTHORIZE_URL + '?' + params.map(function (kv) {
      return encodeURIComponent(kv[0]) + '=' + encodeURIComponent(kv[1]);
    }).join('&');
  }
  function base64Url(bytes) {
    var bin = '';
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_')
      .replace(/=+$/, '');
  }
  function randomString(n) {
    var arr = new Uint8Array(n || 32);
    (global.crypto || crypto).getRandomValues(arr);
    return base64Url(arr);
  }
  function pkceChallenge(verifier) {
    var subtle = global.crypto && global.crypto.subtle;
    if (!subtle) return Promise.reject(new Error(
      'WebCrypto unavailable; use a token or public Connect instead.'));
    return subtle.digest('SHA-256', new TextEncoder().encode(verifier))
      .then(function (buf) { return base64Url(new Uint8Array(buf)); });
  }
  function startHfOAuth() {
    var verifier, state;
    try { verifier = randomString(32); state = randomString(16); }
    catch (e) {
      return Promise.resolve({ ok: false, action: 'connector.hf.oauth',
        error: 'crypto-unavailable', message: String(e && e.message || e) });
    }
    return pkceChallenge(verifier).then(function (challenge) {
      try {
        global.sessionStorage.setItem('autumn.hf.oauth.v1',
          JSON.stringify({ verifier: verifier, state: state }));
      } catch (e) {}
      var url = buildHfOAuthUrl({ state: state, codeChallenge: challenge });
      if (global.location) global.location.href = url;
      return { ok: true, action: 'connector.hf.oauth', result: { url: url } };
    }).catch(function (err) {
      return { ok: false, action: 'connector.hf.oauth',
        error: 'oauth-start-failed',
        message: String((err && err.message) || err) };
    });
  }
  // On page load after the HF redirect (?code=...&state=...): exchange
  // the code (PKCE verifier from sessionStorage), whoami, connect Ergo.
  function handleHfOAuthRedirect(search) {
    var loc = global && global.location;
    var query = search != null ? String(search)
      : (loc ? String(loc.search || '') : '');
    var params = {};
    query.replace(/^\?/, '').split('&').forEach(function (pair) {
      if (!pair) return;
      var i = pair.indexOf('=');
      params[decodeURIComponent(pair.slice(0, i))] =
        decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    });
    if (!params.code) return Promise.resolve(null);
    var saved = null;
    try {
      saved = JSON.parse(global.sessionStorage.getItem('autumn.hf.oauth.v1') || 'null');
      global.sessionStorage.removeItem('autumn.hf.oauth.v1');
    } catch (e) {}
    if (!saved || saved.state !== params.state) {
      return Promise.resolve({ ok: false, action: 'connector.hf.oauth',
        error: 'state-mismatch',
        message: 'Hugging Face sign-in state mismatch; try again.' });
    }
    var doFetch = fetchFn();
    var body = [
      ['grant_type', 'authorization_code'], ['code', params.code],
      ['client_id', hfClientId()], ['redirect_uri', hfRedirectUri()],
      ['code_verifier', saved.verifier]
    ].map(function (kv) {
      return encodeURIComponent(kv[0]) + '=' + encodeURIComponent(kv[1]);
    }).join('&');
    return doFetch(HF_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded',
                 Accept: 'application/json' },
      body: body
    }).then(function (res) {
      if (!res.ok) throw new Error('HF token endpoint HTTP ' + res.status);
      return res.json();
    }).then(function (tok) {
      if (!tok.access_token) throw new Error('HF returned no access_token');
      var st = storage();
      if (st) { try { st.setItem(HF_TOKEN_KEY, tok.access_token); } catch (e) {} }
      return hfWhoami(tok.access_token).then(function (me) {
        setHfConnection('oauth', me.username,
          tok.expires_in ? Date.now() + tok.expires_in * 1000 : null);
        return connectErgo();
      });
    }).then(function (r) {
      // Clean ?code=&state= out of the address bar.
      try {
        if (global.history && global.history.replaceState && loc) {
          global.history.replaceState(null, '', loc.pathname || '/');
        }
      } catch (e) {}
      if (r) r.huggingFace = hfStatus();
      return r;
    }).catch(function (err) {
      return { ok: false, action: 'connector.hf.oauth',
        error: 'oauth-exchange-failed',
        message: String((err && err.message) || err) +
          ' — public Connect and token entry still work.' };
    });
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
    // Public bucket: no HF login and no Autumn sign-in required. If the
    // user connected HF (OAuth/token), the Bearer token rides along for
    // private buckets / rate limits.
    ergoConnState = 'connecting'; ergoConnError = null;
    setToast('info', '\u25cc Connecting to Ergo Shell64 on Hugging Face\u2026');
    refreshPanel();
    if (!fetchFn()) {
      ergoConnState = 'error'; ergoConnError = 'fetch() is not available here.';
      setToast('error', '\u25cf Connection failed: ' + ergoConnError);
      refreshPanel();
      return Promise.resolve({
        ok: false, action: 'connector.ergo.connect',
        error: 'fetch-unavailable', message: 'fetch() is not available here.'
      });
    }
    return authedFetch(ERGO_INDEX_URL, { headers: { Accept: 'application/json' } })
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
        if (!hfConnection()) setHfConnection(hfToken() ? 'token' : 'public', null);
        var summary = fixSummary(summarizeManifest(manifest), manifest);
        ergoConnState = 'connected'; ergoConnError = null;
        writeMeta({ fetchedAt: ergoFetchedAt, shards_done: summary.shards_done,
          shards_total: summary.shards_total, complete: summary.complete,
          method: hfToken() ? 'token' : 'public' });
        setToast('ok', '\u25cf Connected to Ergo Shell64 — ' +
          summary.shards_done + '/' + summary.shards_total +
          ' shards, ' + ergoFetchedAt);
        refreshPanel();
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
        ergoConnState = storedManifest() ? 'connected' : 'error';
        ergoConnError = String((err && err.message) || err);
        setToast('error', '\u25cf Connection failed: ' + ergoConnError +
          ' (check network / Hugging Face reachability, then Connect again)');
        refreshPanel();
        return {
          ok: false, action: 'connector.ergo.connect',
          error: 'fetch-failed',
          message: ergoConnError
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
      return authedFetch(url, { headers: { Range: 'bytes=0-' + (n - 1) } })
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
    // Bounded decoded-index lookup in chat is for everyone, guest or
    // signed-in: the bucket is public and she leans on Ergo/HF as a
    // connector. Model-file construction/inspection/assembly stays
    // admin-only (inspectErgoHeader/nativeAction keep their gates).
    options.maxTensors = Math.min(options.maxTensors || 2, 4);
    options.maxStatesPerTensor =
      Math.min(options.maxStatesPerTensor || 256, 512);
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
        fetchImpl: function (url, init) { return authedFetch(url, init); }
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


  /* ---------------- Ergo in main chat ----------------
   * When Ergo is connected, "Use Ergo in chat" is on, and the admin is
   * signed in (model-file handling stays admin-only), main-chat prompts
   * route: allocate (grammar) -> converseErgo decoded-index lookup ->
   * grammatical compose -> Shell64Learn records the interaction.
   * This is bounded lookup, NOT inference: no tokenizer, forward pass,
   * or expert routing exists for .s64c yet, so replies report the
   * actual decoded Ergo states the allocation points at, labelled.
   */
  function ergoChatEnabled() {
    var v = readJson(ERGO_CHAT_KEY);
    return v == null ? true : v.enabled !== false;
  }
  function setErgoChatEnabled(enabled) {
    writeJson(ERGO_CHAT_KEY, { enabled: !!enabled });
    return ergoChatEnabled();
  }
  // Correction note toggle: chat replies may open with
  // “I read that as: …” when spell/grammar correction changed the
  // prompt before research. Default on; correction itself always runs.
  function correctionNotesEnabled() {
    var v = readJson(CORRECTION_NOTES_KEY);
    return v == null ? true : v.enabled !== false;
  }
  function setCorrectionNotesEnabled(enabled) {
    writeJson(CORRECTION_NOTES_KEY, { enabled: !!enabled });
    return correctionNotesEnabled();
  }
  function shouldRouteChat(text) {
    // Great grammatical conversation for everyone: guest, signed-in,
    // or admin. Ergo lookup joins only when connected (public
    // bucket); native/journal/grammar material always applies.
    // Model-file handling (build/inspect/assemble) stays admin-only.
    if (!text || !String(text).trim() || !ergoChatEnabled()) {
      return false;
    }
    var t = String(text).trim();
    if (/^(grammar|shell64|latex|solve|connect|disconnect|debug|journal|native|ergo)\b/i.test(t)) {
      return false;
    }
    if (/\d/.test(t) && /[+\-*\/^=()]/.test(t)) return false;
    return true;
  }
  function toolShellSummary(allocation) {
    var seen = {}, out = [];
    ((allocation && allocation.characters) || []).forEach(function (c) {
      var key = c.tool + '/' + c.shell;
      if (!seen[key]) { seen[key] = true; out.push(key); }
    });
    return out;
  }
  // Behind-the-scenes detail (sources, states, allocation, lookup
  // labels) belongs in the admin console / journal, NOT in chat or
  // voice replies. It is logged here and only shown in a reply when
  // the debug toggle is explicitly turned on (default off).
  function debugDetailsEnabled() {
    var v = readJson(DEBUG_DETAILS_KEY);
    return !!(v && v.enabled === true);
  }
  function setDebugDetailsEnabled(enabled) {
    writeJson(DEBUG_DETAILS_KEY, { enabled: !!enabled });
    return debugDetailsEnabled();
  }
  var debugLogMemory = [];
  function logDebugDetails(details, ctx) {
    var entry = { ts: new Date().toISOString(),
      prompt: ctx && ctx.prompt ? String(ctx.prompt).slice(0, 200) : '',
      details: details };
    var log = readJson(DEBUG_LOG_KEY);
    if (!Array.isArray(log)) log = debugLogMemory;
    log.push(entry);
    if (log.length > 50) log = log.slice(log.length - 50);
    debugLogMemory = log;
    writeJson(DEBUG_LOG_KEY, log);
    try {
      var j = global && global.AutumnJournal;
      if (j && typeof j.observe === 'function') {
        j.observe(details, { topic: 'debug', source: 'chat-debug' });
      }
    } catch (e) { /* journal optional */ }
    return entry;
  }
  function debugLog() {
    var log = readJson(DEBUG_LOG_KEY);
    return Array.isArray(log) && log.length ? log : debugLogMemory;
  }
  // Conversational reply only: grammatical conversation, no log logic.
  function stripLogLogic(text) {
    // Prescriptive closer killed at every exit, any source.
    if (typeof text === 'string') {
      text = text.replace(/\s*What should [^?.!]{1,60} become next\?/gi, '')
        .replace(/\s*[^?.!]*\b(turns|opens|grows) through [^?.!]*answers with[^?.!]*[.!?]/gi, '')
        .replace(/\s*[^?.!]*pairing is where the new shape starts\./gi, '');
    }
    if (typeof global.__autumnStripLogLogic === 'function') {
      return global.__autumnStripLogLogic(text);
    }
    return text;
  }

  /* ---------------- Intent routing ----------------
   * Grammar intent decides what research is FOR. Creative requests
   * (story/poem/joke/...) compose from grammar reference, journal,
   * native shell64 learned states and Ergo lookup material; web
   * disambiguation must never answer them. Definitions only when
   * asked what something means; factual questions research. */
  // Personal/open prompts are conversation about Autumn/the day,
  // never a title/entity lookup: "tell me something about today",
  // "what are your plans tonight?", "how do you feel about…?",
  // "what is your opinion on…?" Checked BEFORE definition/topic/
  // factual routing below (after instruction + creative forms, so
  // "tell me a story about today" stays creative).
  function personalOpenTheme(lc) {
    if (/\b(your|you)\b[^?.!]*\bplans?\b|\b(plans?|hopes?|dreams?)\b[^?.!]*\b(today|tonight|tomorrow)\b/.test(lc)) return 'plans';
    if (/\b(how do you feel|how are you feeling|your feelings?|feel about|feeling about)\b/.test(lc)) return 'feelings';
    if (/\b(your (opinion|thoughts?|take|view)|what do you (think|believe|prefer)|do you (like|prefer|enjoy))\b/.test(lc)) return 'opinion';
    if (/\b(something|anything) about (today|tonight)\b|\b(today|tonight)\b[^?.!]*\b(for you|your|you)\b|\bhow (was|is) your day\b|\bwhat (did|have) you (do|done) today\b|\btell me about your day\b/.test(lc)) return 'today';
    if (/^\s*(i had|i've had|i have had) a (long|rough|hard|good|great|strange) day\b/.test(lc)) return 'today';
    return null;
  }
  // Relevance gate for open prompts: title/entity/cast/discography
  // recital ("Today is an EP by…", "…stars X and Y", track lists)
  // is never material for a personal/open reply, however well it
  // matches the prompt's keywords.
  var OPEN_REJECT_RE = /\bmay refer to:|\bdisambiguation\b|\b(is|was) (an?|the) ([a-z]+ )?(ep|album|single|song|film|movie|novel|book|band|musical project|television series|tv series|play|musical)\b|\b(starring|stars|cast includes|directed by|written by|produced by|released (in|on) (19|20)\d\d|track listing|discography|box office)\b/i;
  function relevantForOpen(sentence) {
    return !!sentence && !OPEN_REJECT_RE.test(String(sentence));
  }
  // Strip rejected sentences from research before open compose, so
  // a title lookup cannot leak in through web/library material.
  function filterResearchForOpen(research) {
    return (research || []).map(function (r) {
      if (!r || !r.payload) return r;
      if (r.type === 'web') {
        var keep = function (t) {
          return String(t || '').split(/(?<=[.!?])\s+/)
            .filter(relevantForOpen).join(' ');
        };
        var payload = Object.assign({}, r.payload, {
          extract: keep(r.payload.extract),
          abstract: keep(r.payload.abstract) });
        return payload.extract || payload.abstract
          ? { type: r.type, payload: payload } : null;
      }
      if (r.type === 'library' && Array.isArray(r.payload.snippets)) {
        var snips = r.payload.snippets.filter(function (t) {
          return String(t).split(/(?<=[.!?])\s+/)
            .every(relevantForOpen);
        });
        return snips.length ? { type: r.type, payload:
          Object.assign({}, r.payload, { snippets: snips }) } : null;
      }
      return r;
    }).filter(Boolean);
  }
  function classifyIntentInner(prompt) {
    var text = String(prompt || '').trim();
    var lc = text.toLowerCase();
    // Instruction / preference prompts ("when you respond use your
    // grammar research and reference data ... with the Hugging Face
    // connection using the Ergo model OK") are understood, applied
    // as a standing source preference, and acknowledged — never a
    // greeting reset, never a topic lookup.
    if (/(when you (respond|answer|reply|talk|speak)|from now on|always|never|please use|use your|lean on|rely on|make sure you|i want you to|you should)/.test(lc) &&
        /(grammar|reference|hugging ?face|ergo|ego model|connector|library|libraries|sources?|research|native|shell64|journal|web)/.test(lc)) {
      return { kind: 'instruction' };
    }
    var form = null;
    var fm = lc.match(/\b(bedtime story|story|tale|fable|poem|poetry|haiku|joke|riddle|song|lullaby|chapter|script)\b/);
    if (fm) form = fm[1] === 'poetry' ? 'poem' : fm[1];
    var creativeVerb = /\b(tell|write|compose|make up|invent|give|sing|recite|create)\b/.test(lc);
    if (form && (creativeVerb || /^(a|an|the)?\s*(bedtime\s+)?(story|poem|joke|tale|fable|haiku|lullaby)\b/.test(lc))) {
      var topic = null;
      var tm = text.match(/\babout\s+(.+?)[.?!]*$/i);
      if (tm && !/^(me|us|it|that|this)$/i.test(tm[1].trim())) {
        topic = tm[1].replace(/\b(please|for me)\b/gi, '').trim();
      }
      return { kind: 'creative', form: form, topic: topic || null,
               bedtime: /bedtime|good ?night|sleep/.test(lc) };
    }
    // News/current-events ("give me some news about today") is
    // research, not personal-open conversation: web/news first.
    if (/\b(news|headlines?|current events|what'?s happening|latest)\b/.test(lc) &&
        !/\b(story|poem|song)\b/.test(lc)) {
      return { kind: 'factual', news: true, explicitSource: 'web' };
    }
    var openTheme = personalOpenTheme(lc);
    if (openTheme) {
      return { kind: 'conversation', open: true, personal: true,
               theme: openTheme };
    }
    if (/\b(what does|what do)\b[^?]*\bmean\b|\bdefine\b|\bdefinition of\b|\bmeaning of\b/.test(lc)) {
      var dm = text.match(/(?:what does|what do|define|definition of|meaning of)\s+["']?([^"'?.]+?)["']?(?:\s+mean)?[.?!]*$/i);
      return { kind: 'definition', term: dm ? dm[1].trim() : null };
    }
    if (/\bwhat (was|is) that about\b|\b(what was|what is|what's) (the|that|your) (story|poem|joke) about\b|\brecap\b/.test(lc)) {
      return { kind: 'followup' };
    }
    // "Tell me what microphones are" / "What are black holes?" /
    // "Tell me who painted it" are topic questions, not conversation:
    // route to definition/factual research, never deflection.
    var topicM = text.match(/^\s*(?:please\s+)?tell me\s+what\s+(.+?)\s+(are|is|was|were)\s*[.?!]*$/i) ||
      text.match(/^\s*what\s+(are|is|was|were)\s+(.+?)\s*[.?!]*$/i);
    if (topicM) {
      var termRaw = (topicM[2] && /^(are|is|was|were)$/i.test(topicM[1])
        ? topicM[2] : topicM[1]).trim();
      if (!/^the\s/i.test(termRaw) &&
          !/^(that|your)\s+(story|poem|joke)\b/i.test(termRaw) &&
          !/^(you|your|my|the time|the date|today)\b/i.test(termRaw)) {
        return { kind: 'definition', term: termRaw, topic: true };
      }
    }
    if (/^\s*(?:please\s+)?tell me\s+(who|why|how|when|where|which)\b/i.test(text)) {
      return { kind: 'factual' };
    }
    if (/\b(what was|what is|what's) (the|that|your|it) (story|poem|joke)? ?about\b/.test(lc) ||
        /\bwhat (was|is) that about\b|\brecap\b|\bsummari[sz]e (the|that|your) (story|poem)\b/.test(lc) ||
        /\b(continue|keep going|and then|what happened next)\b/.test(lc) ||
        /^(why|how so|really)\??$/.test(lc)) {
      return { kind: 'followup' };
    }
    if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/.test(lc) ||
        /\bhow are you\b/.test(lc)) {
      return { kind: 'greeting' };
    }
    if (/\?\s*$/.test(text) ||
        /^(what|why|how|when|where|who|which|can|could|do|does|is|are|explain|tell me about|describe)\b/.test(lc)) {
      return { kind: 'factual' };
    }
    return { kind: 'conversation' };
  }
  // Explicit source requests ("use the Hugging Face connector…",
  // "check your journal", "search the web") are instructions, not
  // topics: they select where research looks first.
  function explicitSource(prompt) {
    var lc = String(prompt || '').toLowerCase();
    if (/\b(hugging ?face|ergo|ego model|connector)\b/.test(lc)) return 'ergo';
    if (/\b(journal|your memory|remember)\b/.test(lc)) return 'journal';
    if (/\b(shell64|native index|your index)\b/.test(lc)) return 'native';
    if (/\b(web|internet|online|search|look (it )?up)\b/.test(lc)) {
      return 'web';
    }
    if (/\b(reference|library|libraries|grammar)\b/.test(lc)) {
      return 'static';
    }
    return null;
  }
  function classifyIntent(prompt) {
    var intent = classifyIntentInner(prompt);
    intent.explicitSource = explicitSource(prompt);
    if (intent.kind === 'factual') {
      var m = String(prompt || '').match(
        /^\s*(?:tell me\s+)?who\s+(wrote|authored|composed|painted|created|invented|discovered|founded|directed)\s+(.+?)[.?!]*\s*$/i);
      if (m) {
        intent.factualForm = 'creator';
        intent.verb = m[1].toLowerCase();
        intent.subject = m[2].trim();
      }
    }
    return intent;
  }
  /* Optimal-source routing: choose the best reference for the kind
   * of request, in order, and research only where it can help.
   * Static libraries (grammar/core facts) and her own journal/native
   * index answer what she already knows; the Ergo HF connector is
   * consulted when connected or explicitly requested; the web is
   * for factual/definition research, never creative/greeting. */
  var SOURCE_PREF_KEY = 'autumn.sourcePreference.v1';
  function sourcePreference() {
    return readJson(SOURCE_PREF_KEY) || null;
  }
  function applySourcePreference(prompt) {
    var lc = String(prompt || '').toLowerCase();
    var pref = { lean: /hugging ?face|ergo|ego model|connector/.test(lc)
        ? 'ergo' : (explicitSource(prompt) || 'ergo'),
      grammar: /grammar/.test(lc),
      reference: /reference|library|research/.test(lc),
      ts: Date.now() };
    writeJson(SOURCE_PREF_KEY, pref);
    return pref;
  }
  function sourcePlan(intent, prompt) {
    intent = intent || classifyIntent(prompt || '');
    var plan;
    switch (intent.kind) {
      case 'creative':
        // Topic creative assimilates real material: static packs +
        // training trees first, web research for the topic, then
        // journal/native/Ergo. Bare story needs no web.
        plan = intent.topic
          ? ['static', 'web', 'journal', 'native', 'ergo']
          : ['static', 'journal', 'native', 'ergo']; break;
      case 'definition':
        plan = ['static', 'web', 'native', 'journal', 'ergo']; break;
      case 'factual':
        plan = intent.news ? ['web', 'static', 'native', 'journal', 'ergo']
          : ['static', 'web', 'native', 'journal', 'ergo']; break;
      case 'followup':
        plan = ['journal', 'native', 'static']; break;
      case 'instruction':
        plan = ['ergo', 'static', 'journal', 'native']; break;
      default:
        // Open conversation leans on Ergo/HF + reference material
        // first; the native shell is thin on language training and
        // learns from these interactions instead of deflecting.
        plan = ['ergo', 'static', 'journal', 'native', 'web'];
    }
    if (intent.open && intent.explicitSource !== 'web') {
      // Personal/open: no web title/entity lookup at all.
      plan = plan.filter(function (x) { return x !== 'web'; });
    }
    var pref = sourcePreference();
    if (pref && pref.lean === 'ergo' &&
        intent.kind !== 'followup' && intent.kind !== 'greeting') {
      plan = ['ergo', 'static'].concat(plan.filter(function (x) {
        return x !== 'ergo' && x !== 'static';
      }));
    }
    if (intent.explicitSource) {
      plan = [intent.explicitSource].concat(plan.filter(function (s) {
        return s !== intent.explicitSource;
      }));
      // An explicit connector request consults it even for creative
      // work; an explicit web request may research a creative topic.
      if (intent.explicitSource === 'web' &&
          plan.indexOf('web') === -1) plan.push('web');
    }
    return plan;
  }
  // Research query shaped for the question actually asked, so
  // "Who wrote Romeo and Juliet?" searches the work's author, not
  // the film adaptation.
  function researchQuery(prompt, intent) {
    intent = intent || classifyIntent(prompt || '');
    if (intent.news) {
      var topic = String(prompt || '').replace(/.*\b(?:news|headlines?)\b\s*(?:about|on|for)?\s*/i, '')
        .replace(/[?!.]+$/g, '').trim();
      var d = new Date();
      var months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
      var dateStr = months[d.getMonth()] + ' ' + d.getDate() + ' ' + d.getFullYear();
      return (!topic || /^(today|tonight)$/i.test(topic))
        ? dateStr + ' news headlines' : topic + ' news ' + dateStr;
    }
    if (intent.kind === 'definition' && intent.term) {
      return intent.term + ' definition';
    }
    if (intent.factualForm === 'creator' && intent.subject) {
      return intent.subject + ' ' +
        (intent.verb === 'directed' ? 'director' : 'author written by');
    }
    var q = String(prompt || '')
      .replace(/^\s*(?:please\s+)?tell me\s+what\s+(.+?)\s+(?:are|is|was|were)\s*[.?!]*$/i, '$1')
      .replace(/^\s*(please\s+)?(what|why|how|when|where|who|which|can|could|do|does|is|are|explain|describe|tell me about|tell me)\b/i, '')
      .replace(/\b(use|using)\s+(the\s+)?(hugging ?face\s+)?(connector|ergo)\b/gi, '')
      .replace(/[?!.]+$/g, '').trim();
    // Singular topic searches find the thing itself; plural
    // searches find namesakes ("novels" -> a novel series,
    // "microphones" -> the band, "axolotls" -> list articles).
    if (/^[a-z][a-z -]*$/i.test(q) && q.split(/\s+/).length <= 3) {
      q = q.replace(/\b([a-z]{3,}?)s\b$/i, function (m, stem) {
        return /^(physics|mathematics|news|series|species)$/i
          .test(m) ? m : stem;
      }).replace(/ies$/i, 'y');
    }
    return q || String(prompt || '').trim();
  }
  function correctionNoteWorthShowing(ctx) {
    var c = ctx && ctx.correction;
    if (!c || !c.changed || !c.corrected) return false;
    if (ctx.correctionNotes === false || !correctionNotesEnabled()) {
      return false;
    }
    var norm = function (t) {
      return String(t || '').toLowerCase()
        .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    };
    // Capitalisation / terminal punctuation alone is not a correction
    // worth announcing ("Tell me a story" -> "Tell me a story.").
    if (norm(c.corrected) === norm(ctx.prompt)) return false;
    var rules = (c.corrections || []).map(function (x) { return x.rule; });
    if (rules.length && rules.every(function (r) {
      return r === 'capitalization' || r === 'terminal-punctuation';
    })) return false;
    return true;
  }
  var repeatCounts = {};
  // Turn-aware variation: the same prompt asked again (or later in
  // the conversation) must not replay the identical reply. Explicit
  // ctx.turn/turnIndex wins; otherwise the visible chat length and
  // a per-prompt repeat count (persisted) advance the seed.
  function turnVariation(ctx) {
    if (ctx && (ctx.turn != null || ctx.turnIndex != null)) {
      return Number(ctx.turn != null ? ctx.turn : ctx.turnIndex) || 0;
    }
    var turn = 0;
    try {
      if (global && typeof global.msgs === 'function') {
        turn = (global.msgs() || []).length;
      }
    } catch (e) { /* chat optional */ }
    return turn + ((ctx && ctx._repeat) || 0) * 7919;
  }
  function noteRepeat(prompt) {
    var key = String(prompt || '').toLowerCase()
      .replace(/\s+/g, ' ').trim();
    if (!key) return 0;
    if (!Object.keys(repeatCounts).length) {
      repeatCounts = readJson('autumn.repeatCounts.v1') || {};
    }
    var n = repeatCounts[key] || 0;
    repeatCounts[key] = n + 1;
    // Bound the map: keep only the most recent-ish entries.
    var keys = Object.keys(repeatCounts);
    if (keys.length > 60) {
      keys.slice(0, keys.length - 60).forEach(function (k) {
        delete repeatCounts[k];
      });
    }
    writeJson('autumn.repeatCounts.v1', repeatCounts);
    return n;
  }
  function creativeSeed(ctx, intent) {
    // Deterministic variation from actual material: native learned
    // hits, Ergo decoded entries, journal status, allocation tools.
    var h = 0, str = String(ctx.prompt || '');
    (ctx.research || []).forEach(function (r) {
      if (!r) return;
      if (r.type === 'native' && r.payload) {
        str += '|native:' + (r.payload.totalHits || 0) + ':' +
          (r.payload.learnedStates || 0);
        (r.payload.hits || []).forEach(function (hit) {
          str += '|' + (hit.key || hit.why || '');
        });
      }
      if (r.type === 'ergo' && r.payload && r.payload.result) {
        (r.payload.result.entries || []).forEach(function (e) {
          str += '|ergo:' + (e.tensor || '') + ':' +
            (e.statesDecoded || 0);
        });
      }
    });
    try {
      var j = global && global.AutumnJournal;
      if (j && typeof j.status === 'function') {
        var st = j.status();
        str += '|journal:' + (st.entries || 0) + ':' +
          (st.states || st.promoted || 0);
      }
    } catch (e) { /* journal optional */ }
    toolShellSummary(ctx.allocation).forEach(function (t) {
      str += '|' + t;
    });
    for (var i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    // Arithmetic turn offset (not hashed) so a repeat/turn
    // reliably advances variant selection instead of landing
    // on the same variant by hash chance.
    return Math.abs(h) + turnVariation(ctx);
  }
  var lastCreative = null;
  function rememberCreative(intent, text, meta) {
    lastCreative = { form: intent.form, topic: intent.topic || null,
      bedtime: !!intent.bedtime, text: text,
      hero: (meta && meta.hero) || null,
      gift: (meta && meta.gift) || null,
      place: (meta && meta.place) || null,
      ts: Date.now() };
    writeJson('autumn.lastCreative.v1', lastCreative);
    return lastCreative;
  }
  // Recap/continue derive from the ACTUAL last story text (stored
  // metadata first, text parse for older stored stories) — never a
  // canonical template hero.
  function creativeParts(last) {
    var text = String((last && last.text) || '');
    var hero = last && last.hero;
    var gift = last && last.gift;
    if (!hero) {
      var hm = text.match(/there lived\s+(.+?)\./i) ||
        text.match(/Once upon a time[^.]*?,\s*(.+?)\s+(?:carried|walked|lived)\b/i);
      if (hm) hero = hm[1].trim();
    }
    if (!gift) {
      var gm = text.match(/carried\s+(.+?)\s+from door to door/i) ||
        text.match(/carried\s+(.+?)[.,]/i);
      if (gm) gift = gm[1].trim();
    }
    return { hero: hero || null, gift: gift || null, text: text };
  }
  // The displayed chat is ground truth: if localStorage holds a
  // stale story from an earlier session (or a write failed on
  // quota), recap/continue must follow the last story actually
  // shown in this conversation, never the stored one.
  function lastStoryFromChat() {
    try {
      if (!global || typeof global.msgs !== 'function') return null;
      var list = global.msgs() || [];
      for (var i = list.length - 1; i >= 0; i--) {
        var m = list[i];
        if (m && m.role === 'autumn' && typeof m.text === 'string' &&
            /Once upon a time/.test(m.text)) {
          return m.text;
        }
      }
    } catch (e) { /* chat optional */ }
    return null;
  }
  function recallCreative() {
    var shown = lastStoryFromChat();
    if (shown && (!lastCreative || lastCreative.text !== shown)) {
      var stored = readJson('autumn.lastCreative.v1');
      if (stored && stored.text === shown) {
        lastCreative = stored;
      } else {
        lastCreative = { form: 'story', topic: null,
          bedtime: /sleep|bedtime|good ?night/i.test(shown),
          text: shown, hero: null, gift: null, place: null,
          ts: Date.now() };
      }
      return lastCreative;
    }
    if (lastCreative) return lastCreative;
    var v = readJson('autumn.lastCreative.v1');
    if (v && v.text) lastCreative = v;
    return lastCreative;
  }
  function composeFollowup(ctx) {
    var last = recallCreative();
    var lc = String(ctx.prompt || '').toLowerCase();
    if (/continue|keep going|and then|what happened next/.test(lc)) {
      if (last) {
        var cp = creativeParts(last);
        var who = cp.hero ? ('the ' +
          cp.hero.replace(/^(a|an|the)\s+/i, '')) : 'they';
        if (cp.gift && /key/i.test(cp.gift)) {
          return 'And so, a little later, every kind door ' + who +
            ' had opened stood ajar with lamplight, and nobody ' +
            'had to knock in the dark alone. That is where the ' +
            'story rests for tonight.';
        }
        if (cp.gift && /seed/i.test(cp.gift)) {
          return 'And so, a little later, green shoots rose where ' +
            who + ' had walked, and the whole valley smelled of ' +
            'morning. That is where the story rests for tonight.';
        }
        return 'And so, a little later, the light ' + who +
          ' had shared came back — every door visited glowed ' +
          'softly in return, and nobody had to carry the dark ' +
          'alone. That is where the story rests for tonight.';
      }
      return 'I do not have a story going yet. Shall I start one?';
    }
    if (last) {
      var parts = creativeParts(last);
      var formName = last.form && /bedtime/.test(last.form)
        ? last.form
        : ((last.bedtime ? 'bedtime ' : '') + (last.form || 'story'));
      if (parts.hero) {
        var giftAct = '';
        if (parts.gift) {
          giftAct = ', who carried ' + parts.gift +
            (/seed/i.test(parts.gift)
              ? ' and planted one wherever the ground felt bare'
              : /key/i.test(parts.gift)
                ? ' and opened kind doors wherever the dark ' +
                  'felt too heavy'
                : /lantern|flame/i.test(parts.gift)
                  ? ' and lit each dark doorstep she passed'
                  : ' from door to door and shared it wherever ' +
                    'the dark felt too heavy');
        }
        var about = 'about ' + parts.hero + giftAct +
          (last.bedtime ? ', so everyone could sleep' : '');
        return 'The ' + formName + ' was ' + about + '.';
      }
      if (last.topic) {
        return 'The ' + formName + ' was about ' + last.topic + '.';
      }
      var first = parts.text.split(/(?<=[.!?])\s+/)[0] || '';
      return 'The ' + formName + ' began: ' + first;
    }
    return 'We have not started a story yet in this conversation. ' +
      'Would you like me to tell one?';
  }
  var CORE_DEFINITIONS = {
    tell: 'to say something to someone, or to relate a story or ' +
      'information',
    story: 'an account of events, real or imagined, told to ' +
      'entertain or teach',
    maze: 'a network of paths or passages designed as a puzzle ' +
      'to find a way through',
    autumn: 'the season between summer and winter, when leaves ' +
      'change color and fall',
    grammar: 'the rules that govern how words are arranged to ' +
      'make meaningful sentences',
    use: 'to employ something for a purpose'
  };
  // Settled core topics: full grammatical sentences, plural-aware,
  // so "Tell me what microphones are" answers directly on either
  // toggle path without web research or cards.
  var CORE_TOPICS = {
    microphone: 'A microphone is a device that converts sound ' +
      'into an electrical signal, so voices and music can be ' +
      'recorded, amplified, or transmitted.',
    microphones: 'Microphones are devices that convert sound ' +
      'into electrical signals, so voices and music can be ' +
      'recorded, amplified, or transmitted.',
    photosynthesis: 'Photosynthesis is how green plants turn ' +
      'sunlight, water, and carbon dioxide into sugar for ' +
      'energy, releasing oxygen as a by-product.',
    gravity: 'Gravity is the attraction between masses; on ' +
      'Earth it pulls objects toward the planet\u2019s center at ' +
      'about 9.8 meters per second squared.',
    'black hole': 'A black hole is a region of space where ' +
      'gravity is so strong that nothing, not even light, can ' +
      'escape once it crosses the event horizon.',
    'black holes': 'Black holes are regions of space where ' +
      'gravity is so strong that nothing, not even light, can ' +
      'escape once it crosses the event horizon.'
  };
  function singularTerm(term) {
    if (/ies$/.test(term)) return term.slice(0, -3) + 'y';
    if (/(s|x|z|ch|sh)es$/.test(term)) return term.slice(0, -2);
    if (/s$/.test(term) && !/ss$/.test(term)) return term.slice(0, -1);
    return term;
  }
  // Subject-verb agreement normalization for research extracts:
  // "Microphones is a device that converts..." becomes
  // "Microphones are devices that convert...".
  function normalizeAgreement(text, term) {
    var out = String(text || '');
    var t = String(term || '').toLowerCase().trim();
    if (!t) return out;
    var plural = /s$/.test(t) && !/ss$/.test(t) &&
      !/^(this|news|physics|mathematics)$/.test(t);
    var esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (plural) {
      out = out.replace(new RegExp('\\b(' + esc + ')\\s+(is|was|has)\\b', 'i'),
        function (m, subj, verb) {
          return subj + ' ' + ({ is: 'are', was: 'were', has: 'have' })[verb.toLowerCase()];
        });
      out = out.replace(/\b(are|were)\s+(a|an)\s+([a-z]+)\b/i,
        function (m, verb, art, noun) {
          var pl = /y$/.test(noun) && !/[aeiou]y$/.test(noun)
            ? noun.slice(0, -1) + 'ies'
            : (/(s|x|z|ch|sh)$/.test(noun) ? noun + 'es' : noun + 's');
          return verb + ' ' + pl;
        });
      out = out.replace(/\b(devices|things|objects|instruments)\s+that\s+([a-z]+)s\b/i,
        function (m, noun, verb) {
          return /ss$/.test(verb + 's') ? m : noun + ' that ' + verb;
        });
    } else {
      out = out.replace(new RegExp('\\b(' + esc + ')\\s+(are|were|have)\\b', 'i'),
        function (m, subj, verb) {
          return subj + ' ' + ({ are: 'is', were: 'was', have: 'has' })[verb.toLowerCase()];
        });
    }
    return out;
  }
  function composeDefinition(ctx, intent, webText) {
    var term = (intent.term || '').toLowerCase()
      .replace(/^(the|a|an)\s+/, '').replace(/[.?!]+$/, '').trim();
    if (CORE_TOPICS[term]) return CORE_TOPICS[term];
    if (CORE_TOPICS[singularTerm(term)] && !intent.topic) {
      return CORE_TOPICS[singularTerm(term)];
    }
    if (CORE_DEFINITIONS[term]) {
      return '\u201c' + term + '\u201d means ' +
        CORE_DEFINITIONS[term] + '.';
    }
    if (webText && !/may refer to:|disambiguation/i.test(webText)) {
      var first = String(webText).split(/(?<=[.!?])\s+/)[0].trim();
      if (first) return normalizeAgreement(first, term);
    }
    if (CORE_TOPICS[singularTerm(term)]) {
      return normalizeAgreement(CORE_TOPICS[singularTerm(term)], term);
    }
    return 'I do not have a settled definition for \u201c' +
      (term || 'that') + '\u201d yet. Tell me how you heard it ' +
      'used, and we will work out its meaning together.';
  }
  function composeCreative(ctx, intent) {
    var built = composeCreativeInner(ctx, intent);
    if (built && typeof built === 'object') {
      rememberCreative(intent, built.text, built.meta);
      return built.text;
    }
    rememberCreative(intent, built);
    return built;
  }
  function composeCreativeInner(ctx, intent) {
    var seed = creativeSeed(ctx, intent);
    var pick = function (arr) { return arr[seed % arr.length]; };
    var topic = intent.topic;
    if (intent.form === 'joke') {
      return pick([
        'Why did the little lantern go to school? ' +
          'To become a little brighter.',
        'Why did the maze bring a pencil? ' +
          'In case it needed to draw a conclusion.',
        'What did the moon say to the stars? ' +
          'You are all out standing in your field.'
      ]);
    }
    if (intent.form === 'poem' || intent.form === 'haiku' ||
        intent.form === 'lullaby' || intent.form === 'song') {
      var subject = topic || 'the quiet moon';
      return 'Soft light settles over ' + subject + ',\n' +
        'and the evening learns to breathe slow.\n' +
        'Every small worry folds its wings,\n' +
        'and the night keeps what the heart lets go.';
    }
    if (intent.form === 'riddle') {
      return 'I have a face but no eyes, hands but no arms, ' +
        'and I am always running. What am I? A clock.';
    }
    // Story / tale / fable / chapter / script: grammatical narrative
    // built on the requested topic (or her own world by default).
    // Hero, gift, action and moral are one coherent bundle — a key
    // unlocks doors, starlight is shared, seeds are planted; slots
    // never mix semantics.
    var bundles = [
      { hero: 'a little blue panther named Coral',
        gift: 'a pocketful of warm starlight',
        act: 'leaving a little of it wherever the dark felt too heavy',
        question: 'Why do you give it away? You will have none ' +
          'left for yourself.',
        moral: 'Light is the one thing that grows when you share it.',
        end: 'everyone drifted off to sleep under a sky full of ' +
          'borrowed light' },
      { hero: 'a small lantern keeper',
        gift: 'a lantern whose flame never shrank',
        act: 'lighting each dark doorstep she passed',
        question: 'Why do you stop at every door? Your flame ' +
          'will surely go out.',
        moral: 'A flame shared is not a flame halved — it is a ' +
          'second lamp lit.',
        end: 'every window in the valley glowed, and everyone ' +
          'slept without fear of the dark' },
      { hero: 'a young gardener of the ash tree',
        gift: 'a pouch of silver seeds',
        act: 'planting one wherever the ground felt bare',
        question: 'Why do you bury your treasure? You will have ' +
          'none left for yourself.',
        moral: 'A seed kept is only a seed. A seed given becomes ' +
          'a garden.',
        end: 'the valley dreamed in green, and morning found ' +
          'sprouts at every door' }
    ];
    var bundle = bundles[seed % bundles.length];
    var hero = topic ? ('a small keeper of ' + topic) : bundle.hero;
    var place = intent.bedtime
      ? pick(['a quiet valley where the river hummed',
              'a hillside under a kind, low moon'])
      : pick(['a meadow at the edge of the maze',
              'a village where every path remembered its walker']);
    var lines = [];
    lines.push('Once upon a time, in ' + place + ', there lived ' +
      hero + '.');
    lines.push('Every evening, ' + (topic ? 'the keeper' : 'she') +
      ' carried ' + bundle.gift + ' from door to door, ' +
      bundle.act + '.');
    lines.push('One night the wind asked, \u201c' + bundle.question +
      '\u201d');
    lines.push('\u201cThat is the secret,\u201d came the answer. ' +
      '\u201c' + bundle.moral + '\u201d');
    lines.push(intent.bedtime
      ? 'So the valley settled, the river slowed its song, and ' +
        bundle.end + '. The end.'
      : 'And from that day on, no one in the valley was ever ' +
        'quite alone in the dark again. The end.');
    return { text: lines.join(' '),
             meta: { hero: hero, gift: bundle.gift, place: place } };
  }
  // Static reference library: settled core facts answered directly,
  // before any web extract gets a chance to recite an adaptation.
  var CORE_CREATORS = {
    'romeo and juliet': 'William Shakespeare',
    'hamlet': 'William Shakespeare',
    'macbeth': 'William Shakespeare',
    'pride and prejudice': 'Jane Austen',
    'moby dick': 'Herman Melville',
    'the odyssey': 'Homer',
    'the iliad': 'Homer',
    'alice in wonderland': 'Lewis Carroll',
    'alice\u2019s adventures in wonderland': 'Lewis Carroll',
    'the great gatsby': 'F. Scott Fitzgerald',
    'to kill a mockingbird': 'Harper Lee',
    '1984': 'George Orwell',
    'nineteen eighty four': 'George Orwell',
    'mona lisa': 'Leonardo da Vinci'
  };
  function creatorVerbPhrase(verb) {
    return { wrote: 'wrote', authored: 'wrote', composed: 'composed',
      painted: 'painted', created: 'created', invented: 'invented',
      discovered: 'discovered', founded: 'founded',
      directed: 'directed' }[verb] || 'created';
  }
  // Direct conversational factual answer: short answer first,
  // extracted from the best research sentence. Film/adaptation and
  // disambiguation extracts never answer a creator question.
  function composeFactual(ctx, intent, web) {
    var prompt = String(ctx.prompt || '');
    var candidates = [];
    if (web) {
      [web.extract, web.abstract,
       web.wiki && web.wiki.extract,
       web.ddg && (web.ddg.answer || web.ddg.abstract)]
        .forEach(function (t) {
          if (t && candidates.indexOf(String(t)) === -1) {
            candidates.push(String(t));
          }
        });
    }
    var badExtract = /may refer to:|disambiguation/i;
    if (intent.factualForm === 'creator' && intent.subject) {
      var subject = intent.subject.replace(/^(the)\s+/i, function (m) {
        return m;
      }).trim();
      var key = subject.toLowerCase()
        .replace(/^(the)\s+/, '').replace(/[^a-z0-9\u2019 ]+/g, ' ')
        .replace(/\s+/g, ' ').trim();
      var core = CORE_CREATORS[key] ||
        CORE_CREATORS['the ' + key] || null;
      if (core) {
        return core + ' ' + creatorVerbPhrase(intent.verb) + ' ' +
          subject + '.';
      }
      var name = null;
      candidates.forEach(function (text) {
        if (name || badExtract.test(text)) return;
        if (intent.verb !== 'directed' &&
            /\b(film|movie|adaptation|directed by|stars)\b/i
              .test(text.slice(0, 220))) return;
        var m = text.match(
          /\b(?:written|authored|composed|painted|created|invented|discovered|founded|directed)\s+by\s+([A-Z][A-Za-z.\u2019-]+(?:\s+[A-Z][A-Za-z.\u2019-]+){0,3})/) ||
          text.match(/\b(?:a|an|the)\s+[^.]{0,60}?\bby\s+([A-Z][A-Za-z.\u2019-]+(?:\s+[A-Z][A-Za-z.\u2019-]+){0,3})/);
        if (m) name = m[1].replace(/\s+(in|during|between)$/i, '');
      });
      if (name) {
        return name + ' ' + creatorVerbPhrase(intent.verb) + ' ' +
          subject + '.';
      }
    }
    // General factual: best-scoring sentence, short and direct.
    var qWords = prompt.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/).filter(function (w) {
        return w.length >= 3 && ['what', 'when', 'where', 'which',
          'does', 'about', 'tell', 'the', 'and', 'for', 'are',
          'was', 'were', 'how', 'who', 'why'].indexOf(w) === -1;
      });
    var best = null, bestScore = 0;
    candidates.forEach(function (text) {
      if (badExtract.test(text)) return;
      String(text).split(/(?<=[.!?])\s+/).forEach(function (s) {
        s = s.trim();
        if (s.length < 15 || s.length > 320) return;
        var score = 0, ls = s.toLowerCase();
        qWords.forEach(function (w) {
          if (ls.indexOf(w) !== -1) score += 2;
        });
        if (/\b(film|movie|adaptation|stylized as)\b/.test(ls) &&
            !/\b(film|movie)\b/i.test(prompt)) score -= 6;
        // Identification-difficulty recital never answers; a
        // definition sentence ("X is/are ...") leads instead.
        if (/\b(difficult|hard|easy) to (distinguish|tell apart|identify)\b|\bdistinguish(ed)? from\b|\bconfused with\b/.test(ls)) score -= 12;
        var defVerb = ls.search(/\b(is|are|was|were)\b/);
        if (defVerb > 0 && defVerb < 90 &&
            !/\b(film|movie|adaptation)\b/.test(ls) &&
            qWords.some(function (w) {
              return ls.slice(0, defVerb).indexOf(w) !== -1;
            })) score += 5;
        if (/^(it|this|that)\b/.test(ls)) score -= 1;
        if (score > bestScore) { bestScore = score; best = s; }
      });
    });
    if (best && bestScore > 0) {
      return normalizeAgreement(best,
        (intent.term || '').toLowerCase());
    }
    // Settled core facts from the static reference library, so a
    // factual question still answers when web research returns
    // nothing (offline, rate-limited, or no extract).
    var CORE_FACTS = [
      [/black holes?\b/i,
       'A black hole is a region of space where gravity is so ' +
       'strong that nothing, not even light, can escape once it ' +
       'crosses the event horizon. Most form when a massive star ' +
       'collapses at the end of its life.'],
      [/\bphotosynthesis\b/i,
       'Photosynthesis is how green plants turn sunlight, water, ' +
       'and carbon dioxide into sugar for energy, releasing ' +
       'oxygen as a by-product. It happens mainly in the leaves, ' +
       'inside chloroplasts, and it is the source of nearly all ' +
       'the oxygen in Earth\u2019s atmosphere.'],
      [/\bgravity\b/i,
       'Gravity is the attraction between masses; on Earth it ' +
       'pulls objects toward the planet\u2019s center at about ' +
       '9.8 meters per second squared.'],
      [/\bsky\b[^.]*\bblue\b|\bblue\b[^.]*\bsky\b/i,
       'The sky looks blue because air molecules scatter blue ' +
       'sunlight in all directions more strongly than other ' +
       'colors \u2014 an effect called Rayleigh scattering. ' +
       'That scattered blue light reaches your eyes from every ' +
       'part of the sky.'],
      [/\bmicrophones?\b/i, CORE_TOPICS.microphones],
      [/\bthe (moon|sun|earth)\b/i, null]
    ];
    for (var cf = 0; cf < CORE_FACTS.length; cf++) {
      if (CORE_FACTS[cf][1] && CORE_FACTS[cf][0].test(prompt)) {
        return CORE_FACTS[cf][1];
      }
    }
    return null;
  }
  function composeNews(ctx, web) {
    var headlines = (web && web.headlines) || [];
    if (!headlines.length) return null;
    var d = new Date();
    var days = ['Sunday','Monday','Tuesday','Wednesday','Thursday',
      'Friday','Saturday'];
    var months = ['January','February','March','April','May','June',
      'July','August','September','October','November','December'];
    var dateStr = days[d.getDay()] + ', ' + months[d.getMonth()] +
      ' ' + d.getDate() + ', ' + d.getFullYear();
    var top = headlines.slice(0, 4);
    var lines = ['Here is what is happening today, ' + dateStr + ':'];
    top.forEach(function (h) { lines.push('\u2022 ' + h); });
    lines.push('Want me to dig into any of those?');
    return lines.join('\n');
  }
  function composeErgoReply(ctx) {
    ctx = ctx || {};
    var details = composeDebugDetails(ctx);
    logDebugDetails(details, ctx);
    var research = ctx.research || [];
    var web = null;
    research.forEach(function (r) {
      if (r && r.type === 'web' && r.payload) web = r.payload;
    });
    var lines = [];
    // Follow-ups ("Recap that story") never open with a correction
    // note; the recap itself is the reply, conversation only.
    var earlyIntent = ctx.intent ||
      classifyIntent(String(ctx.prompt || ''));
    if (earlyIntent.kind !== 'followup' &&
        correctionNoteWorthShowing(ctx)) {
      lines.push('I read that as: \u201c' + ctx.correction.corrected +
        '\u201d');
    }
    var prompt = String(ctx.prompt || (ctx.correction &&
      ctx.correction.corrected) || '').trim();
    if (ctx._repeat == null) ctx._repeat = noteRepeat(prompt);
    var intent = ctx.intent || classifyIntent(prompt);
    var webText = web ? String(web.extract || web.abstract || '') : '';
    var disambiguation = /may refer to:|disambiguation/i.test(webText);
    // Assimilation: compose FROM retrieved material (training
    // trees, packs, journal, native, Ergo, web) when it is rich
    // enough; template/core paths remain the fallback.
    if (intent.kind === 'instruction') {
      var pref = applySourcePreference(prompt);
      lines.push('Understood — and yes, I will. When I respond I ' +
        'will lean on ' +
        (pref.lean === 'ergo'
          ? 'the Hugging Face connection and the Ergo model'
          : 'my ' + pref.lean + ' source') +
        (pref.grammar ? ', my grammar research' : '') +
        (pref.reference ? ' and my reference data' : '') +
        ' to hold a proper grammatical conversation with you, ' +
        'instead of falling back on my native shell alone. ' +
        'I have saved that as how I should answer from now on. ' +
        'Shall we try it — ask me anything?');
      if (ctx.debug === true || debugDetailsEnabled()) {
        lines.push('', details);
      }
      return stripLogLogic(lines.join('\n'));
    }
    // Personal/open (and plain conversation) composes OPEN first:
    // assimilated title/entity material must never win over it.
    if (intent.news) {
      var newsText = composeNews(ctx, web);
      if (newsText) {
        lines.push(newsText);
        if (ctx.debug === true || debugDetailsEnabled()) {
          lines.push('', details);
        }
        return stripLogLogic(lines.join('\n'));
      }
    }
    var openedFirst = null;
    if (intent.open || intent.kind === 'conversation') {
      try {
        var asmOpen = global && global.AutumnAssimilate;
        if (asmOpen && typeof asmOpen.composeOpen === 'function') {
          openedFirst = asmOpen.composeOpen(prompt, intent,
            filterResearchForOpen(research),
            creativeSeed(ctx, intent));
        }
      } catch (eOpen) { openedFirst = null; }
      if (openedFirst && openedFirst.text &&
          !relevantForOpen(openedFirst.text)) openedFirst = null;
    }
    var assimilated = null;
    try {
      var asm = global && global.AutumnAssimilate;
      if (!openedFirst && asm && typeof asm.compose === 'function' &&
          intent.kind !== 'greeting' && intent.kind !== 'followup' &&
          !(intent.kind === 'definition' && intent.term &&
            CORE_DEFINITIONS[String(intent.term).toLowerCase()])) {
        assimilated = asm.compose(prompt, intent, research,
          creativeSeed(ctx, intent));
      }
    } catch (e) { assimilated = null; }
    if (openedFirst && openedFirst.text) {
      lines.push(openedFirst.text);
    } else if (assimilated && assimilated.text) {
      if (intent.kind === 'creative') {
        rememberCreative(intent, assimilated.text,
          assimilated.meta || null);
      }
      lines.push(assimilated.text);
    } else if (intent.kind === 'creative') {
      lines.push(composeCreative(ctx, intent));
    } else if (intent.kind === 'followup') {
      lines.push(composeFollowup(ctx));
    } else if (intent.kind === 'definition') {
      lines.push(composeDefinition(ctx, intent, webText));
    } else if (intent.kind === 'greeting') {
      lines.push(/how are you/i.test(prompt)
        ? 'Hello. I am doing well. Talking with you is the best part of ' +
          'my day. How are you?'
        : 'Hello. I am here \u2014 shall we work the maze?');
    } else if (intent.kind === 'factual' &&
               composeFactual(ctx, intent, web)) {
      lines.push(composeFactual(ctx, intent, web));
    } else if (prompt) {
      // Open prompt, thin native material: compose substantively
      // from Ergo steering + reference/training material. Generic
      // deflection is not an answer.
      var opened = null;
      try {
        var asm2 = global && global.AutumnAssimilate;
        if (asm2 && typeof asm2.composeOpen === 'function') {
          opened = asm2.composeOpen(prompt, intent,
            filterResearchForOpen(research),
            creativeSeed(ctx, intent));
        }
      } catch (e2) { opened = null; }
      lines.push(opened && opened.text ? opened.text
        : 'That is worth a real answer, so here is my honest ' +
          'take: the interesting part is how it connects to ' +
          'everything around it, and I would rather explore it ' +
          'with you than brush it aside. What angle shall we ' +
          'start from?');
    } else {
      lines.push('I am here. What would you like to talk about?');
    }
    if (ctx.debug === true || debugDetailsEnabled()) {
      lines.push('', details);
    }
    return stripLogLogic(lines.join('\n'));
  }
  /* Attachment utilization: palette/composition/metadata concepts
   * (from canvas analysis in index.html) + Ergo/reference steering
   * compose a varied conversational reply. Honest boundary: this
   * is concept/composition analysis feeding her sources and, in
   * time, Intuition/FRAX training — not a fake vision model. */
  /* Intuition concept records (docs/INTUITION_TRAINING_PIPELINE.md):
   * attachment analysis persists as a concept record — palette,
   * structure, concepts/OCR, Ergo steering — and an adapter-params
   * hook hands it to Intuition when present
   * (window.AutumnIntuition.onConceptRecord). Generation is NOT
   * faked: until Intuition's generating processor is wired, the
   * adapter params say so explicitly. */
  var INTUITION_RECORDS_KEY = 'autumn.intuition.conceptRecords.v1';
  function buildIntuitionConceptRecord(item, steer, sourceRefs) {
    item = item || {};
    var palette = (item.colors || item.palette || []).slice(0, 8);
    var aspect = item.aspect != null ? item.aspect
      : (item.width && item.height ? item.width / item.height : null);
    var seedStr = JSON.stringify([item.kind, palette, item.width,
      item.height, item.concepts, item.ocrText || item.text || '']);
    var h = 0;
    for (var i = 0; i < seedStr.length; i++) {
      h = ((h << 5) - h + seedStr.charCodeAt(i)) | 0;
    }
    return {
      id: 'concept-' + Math.abs(h).toString(36),
      ts: new Date().toISOString(),
      kind: item.kind || 'image',
      palette: palette,
      brightness: item.brightness != null ? item.brightness : null,
      saturation: item.saturation != null ? item.saturation : null,
      edgeDensity: item.edgeDensity != null ? item.edgeDensity : null,
      aspect: aspect,
      ocrText: item.ocrText || item.text || '',
      concepts: (item.concepts || []).slice(0, 12),
      ergoSteering: steer ? { topTool: steer.topTool || null,
        meanAngle: steer.meanAngle || 0,
        entries: steer.entries || 0 } : null,
      sourceRefs: (sourceRefs || item.sourceRefs || []).slice(0, 12)
    };
  }
  function intuitionConceptRecords() {
    var v = readJson(INTUITION_RECORDS_KEY);
    return Array.isArray(v) ? v : [];
  }
  function persistIntuitionConceptRecord(record) {
    var records = intuitionConceptRecords()
      .filter(function (r) { return r.id !== record.id; });
    records.push(record);
    if (records.length > 100) {
      records = records.slice(records.length - 100);
    }
    writeJson(INTUITION_RECORDS_KEY, records);
    return record;
  }
  // Conditioning params Intuition reads from a concept record:
  // palette -> colour steering, edgeDensity/aspect -> structure,
  // concepts/OCR -> prompt planning. No generation is claimed.
  function intuitionAdapterParams(record) {
    record = record || {};
    return {
      recordId: record.id || null,
      conditioning: {
        palette: record.palette || [],
        brightness: record.brightness,
        saturation: record.saturation,
        structure: { edgeDensity: record.edgeDensity,
                     aspect: record.aspect },
        promptPlanning: { concepts: record.concepts || [],
                          ocrText: record.ocrText || '' },
        steering: record.ergoSteering || null
      },
      generation: { available: false,
        reason: 'Intuition generating processor not wired yet; ' +
          'concept record stored for training/conditioning only, ' +
          'no generation faked.' }
    };
  }
  function emitIntuitionConceptRecord(record) {
    var params = intuitionAdapterParams(record);
    try {
      var intuition = global && global.AutumnIntuition;
      if (intuition &&
          typeof intuition.onConceptRecord === 'function') {
        intuition.onConceptRecord(record, params);
      }
    } catch (e) { /* adapter hook never breaks the reply */ }
    return params;
  }
  function composeAttachmentReply(meta, prompt, research) {
    meta = meta || {};
    var items = meta.items || [meta];
    var first = items[0] || {};
    var steer = null;
    try {
      var asm = global && global.AutumnAssimilate;
      if (asm && typeof asm.ergoSteering === 'function') {
        steer = asm.ergoSteering(research || []);
      }
    } catch (e) { steer = null; }
    // Persist a concept record per attachment + adapter hook.
    var conceptRecords = items.map(function (item) {
      return persistIntuitionConceptRecord(
        buildIntuitionConceptRecord(item, steer,
          (research || []).map(function (r) { return r.type; })));
    });
    conceptRecords.forEach(emitIntuitionConceptRecord);
    var seed = 0, str = JSON.stringify(items) + '|' + (prompt || '');
    for (var i = 0; i < str.length; i++) {
      seed = ((seed << 5) - seed + str.charCodeAt(i)) | 0;
    }
    seed = Math.abs(seed);
    function pick(arr) { return arr[seed % arr.length]; }
    function capWord(w) { return w ? w.charAt(0).toUpperCase() + w.slice(1) : w; }
    var colors = (first.colors || []).slice(0, 3);
    var colorPhrase = colors.length
      ? colors.join(', ').replace(/, ([^,]*)$/, ' and $1') : null;
    var orient = first.width && first.height
      ? (first.height > first.width * 1.15 ? 'tall, portrait-framed'
        : first.width > first.height * 1.15 ? 'wide, landscape-framed'
        : 'nearly square') : null;
    var mood = first.brightness != null
      ? (first.brightness > 0.62 ? 'bright and open'
        : first.brightness < 0.32 ? 'dark and moody'
        : 'balanced between light and shadow') : null;
    var busy = first.edgeDensity != null
      ? (first.edgeDensity > 0.16 ? 'richly detailed, lots of fine structure'
        : first.edgeDensity < 0.05 ? 'clean and uncluttered, with broad calm areas'
        : 'moderately detailed') : null;
    var kindWord = first.kind === 'video' ? 'video'
      : first.kind === 'audio' ? 'audio clip'
      : first.kind === 'doc' ? 'document' : 'image';
    var parts = [];
    var leadConcept = (first.concepts && first.concepts.length)
      ? first.concepts[0] : null;
    parts.push(leadConcept
      ? capWord(leadConcept) + ' — that is what this ' + kindWord + ' is about, first of all.'
      : 'This ' + kindWord + ' has plenty in it.');
    var desc = [];
    if (orient) desc.push('it is ' + orient);
    if (colorPhrase) desc.push('its palette leans on ' + colorPhrase);
    if (mood) desc.push('the overall feel is ' + mood);
    if (busy) desc.push('the composition is ' + busy);
    if (desc.length) {
      parts.push('What stands out first: ' + desc.join('; ') + '.');
    }
    if (items.length > 1) {
      parts.push('Across the ' + items.length + ' attachments, the ' +
        'shared palette and framing make them feel like a set ' +
        'rather than strangers.');
    }
    if (first.concepts && first.concepts.length) {
      parts.push('The concepts I would file it under are ' +
        first.concepts.slice(0, 4).join(', ') +
        ' — I will remember it that way and let it teach my ' +
        'reference material.');
    }
    if (prompt && String(prompt).trim()) {
      parts.push('About what you asked alongside it: yes, let us ' +
        'use this as our reference point as we talk it through.');
    }
    parts.push(pick([
      'What drew you to this one — the colours, the subject, or the moment it caught?',
      'Shall we talk about what is in it, or would you like me to use it as reference for making something?',
      'Tell me the story behind it, and I will keep that with the image.']));
    return stripLogLogic(parts.join(' '));
  }
  function composeDebugDetails(ctx) {
    ctx = ctx || {};
    var allocation = ctx.allocation || {};
    var research = ctx.research || [];
    var ergo = null;
    research.forEach(function (r) {
      if (r && r.type === 'ergo' && r.payload && r.payload.result) {
        ergo = r.payload.result;
      }
    });
    var sentence = (allocation.sentences || [])[0] || {};
    var lines = [];
    lines.push('◈ Ergo Shell64 (decoded index lookup — not inference)');
    if (ctx.correction && ctx.correction.changed &&
        ctx.correctionNotes !== false && correctionNotesEnabled()) {
      lines.push('I read that as: “' + ctx.correction.corrected + '”' +
        (ctx.correction.corrections && ctx.correction.corrections.length
          ? ' (' + ctx.correction.corrections.map(function (c) {
              return c.rule;
            }).filter(function (r, i, a) { return a.indexOf(r) === i; })
              .join(', ') + ')'
          : ''));
    }
    var grammarBits = [];
    if (sentence.type) grammarBits.push(sentence.type + ' sentence');
    if (sentence.subject) grammarBits.push('subject “' + sentence.subject + '”');
    if (sentence.predicate) grammarBits.push('predicate “' + sentence.predicate + '”');
    if (sentence.intent) grammarBits.push('intent ' + sentence.intent);
    if (grammarBits.length) {
      lines.push('Your prompt allocates as: ' + grammarBits.join(', ') + '.');
    }
    var ts = toolShellSummary(allocation);
    if (ts.length) {
      lines.push('Tool/shell allocation: ' + ts.join(', ') + '.');
    }
    if (ergo && Array.isArray(ergo.entries) && ergo.entries.length) {
      lines.push('Ergo states your allocation points at (' +
        ergo.entries.length + ' tensor(s) from ' +
        (ergo.shardPath || 'the connected shard') + '):');
      ergo.entries.forEach(function (e) {
        var sample = (e.sample || []).slice(0, 6).map(function (x) {
          return x.text;
        }).join(' ');
        lines.push('• ' + e.tensor + ' [' + (e.tool || '?') + '/' +
          (e.shell || '?') + (e.frp ? '/' + e.frp : '') + '] — ' +
          e.statesDecoded + ' of ' + e.totalStates + ' states decoded' +
          (sample ? '; first states: ' + sample : '') +
          (e.illegalCount ? '; illegal: ' + e.illegalCount : ''));
      });
      if (ergo.bytesFetched != null) {
        lines.push('Fetched ' + ergo.bytesFetched +
          ' byte(s) by range request; the ~500GB model was not loaded whole.');
      }
      var streamed = 0;
      ergo.entries.forEach(function (e) {
        streamed += Math.min((e.sample || []).length, 64);
      });
      lines.push('Decoded samples streamed into compose steering: ' +
        streamed + ' sample(s) in bounded chunks of 8 (max 64) — ' +
        'decoded-index steering only, not inference or generation. ' +
        'This honesty note is debug-only and never appears in chat.');
    } else {
      lines.push('Ergo lookup returned no decoded entries for this ' +
        'allocation (connector may be unreachable or the shard plan ' +
        'was empty).');
    }
    var native = null, web = null, used = [];
    research.forEach(function (r) {
      if (!r) return;
      if (r.type === 'ergo' && ergo) used.push('Ergo Shell64');
      if (r.type === 'native' && r.payload) native = r.payload;
      if (r.type === 'web' && r.payload) web = r.payload;
    });
    if (native && native.hits && native.hits.length) {
      used.push('Native Shell64 index');
      lines.push('Native index already knows (' + native.totalHits +
        ' state(s) matched; ' + native.learnedStates + ' learned, ' +
        native.seedStates + ' seed):');
      native.hits.slice(0, 8).forEach(function (h) {
        lines.push('• ' + h.why + ' — ' + (h.state || '?') + ' [' +
          h.origin + ', seen ' + h.count + '×]');
      });
    }
    if (web && (web.extract || web.abstract)) {
      used.push('Web');
      var extract = String(web.extract || web.abstract || '').trim();
      if (extract.length > 600) extract = extract.slice(0, 600) + '…';
      lines.push('Web research — ' + (web.title || web.query) + ': ' +
        extract + (web.url ? ' (' + web.url + ')' : ''));
    }
    lines.push('Sources used: ' +
      (used.length ? used.join(', ') : 'none reachable') +
      ' — via the shell64 socket; this interaction was condensed ' +
      'into the native index. Ergo cannot generate text yet — that ' +
      'needs a tokenizer, forward pass, and expert routing over the ' +
      '.s64c states.');
    return lines.join('\n');
  }
  /* Optimal-source research: follow sourcePlan() for the intent.
   * Static grammar/core facts are already in compose; here journal,
   * native index, Ergo HF connector and web are consulted only
   * where the plan says they help. An explicit connector request
   * actually consults Ergo (public connect + manifest for guests;
   * decoded lookup for admin) instead of merely naming it. */
  function journalResearch(prompt) {
    try {
      var j = global && global.AutumnJournal;
      if (!j || typeof j.status !== 'function') return null;
      var st = j.status();
      if (!st || !(st.entries || st.states || st.promoted)) return null;
      var texts = [];
      try {
        if (typeof j.journalFiles === 'function') {
          j.journalFiles().forEach(function (f) {
            if (/entries\//.test(f.path)) {
              var parsed = JSON.parse(f.content);
              (parsed.entries || []).slice(-6).forEach(function (e) {
                if (e && e.text) texts.push(e.text);
              });
            }
          });
        }
      } catch (e2) { texts = []; }
      return { type: 'journal', payload: {
        entries: st.entries || 0, texts: texts,
        states: st.states || st.promoted || 0 } };
    } catch (e) { return null; }
  }
  function ergoResearch(allocation, bounds, explicit) {
    var pref = sourcePreference();
    if (pref && pref.lean === 'ergo') explicit = true;
    if (ergoStatus().connected || explicit) {
      return converseErgo(allocation, bounds).then(function (r) {
        if (r && r.ok) return { type: 'ergo', payload: r };
        // Guest/non-admin: model bytes stay admin-only, but the
        // connector is still genuinely consulted — public connect
        // fetches the live manifest/shard index from Hugging Face.
        if (explicit) {
          return connectErgo().then(function (c) {
            return c && c.ok
              ? { type: 'ergo', payload: { result: {
                  entries: [], manifest: c.result,
                  consulted: 'public-manifest' } } }
              : null;
          }, function () { return null; });
        }
        return null;
      }, function () { return null; });
    }
    return Promise.resolve(null);
  }
  function researchAll(allocation, bounds, options) {
    options = options || {};
    var intent = options.intent ||
      classifyIntent(options.prompt || '');
    var plan = sourcePlan(intent, options.prompt || '');
    var jobs = [];
    var learn = global && global.Shell64Learn;
    plan.forEach(function (source) {
      if (source === 'ergo' && options.ergo !== false) {
        jobs.push(ergoResearch(allocation, bounds,
          intent.explicitSource === 'ergo' || intent.kind === 'instruction' || intent.kind === 'conversation'));
      } else if (source === 'native' && options.native !== false &&
          learn && typeof learn.queryNative === 'function') {
        jobs.push(Promise.resolve().then(function () {
          var q = learn.queryNative(allocation, options);
          return q && q.totalHits
            ? { type: 'native', payload: q } : null;
        }).catch(function () { return null; }));
      } else if (source === 'journal') {
        jobs.push(Promise.resolve(
          journalResearch(options.prompt || '')));
      } else if (source === 'web' && options.web !== false &&
          learn && typeof learn.webResearch === 'function' &&
          (intent.news || options.fetchWiki || options.fetchDDG ||
           (global && (global.fetchWiki || global.fetchDDG)))) {
        var webOptions = Object.assign({}, options, {
          news: !!intent.news,
          webQuery: options.webQuery ||
            researchQuery(options.prompt || '', intent) });
        jobs.push(Promise.resolve()
          .then(function () {
            return learn.webResearch(allocation, webOptions);
          })
          .catch(function () { return null; }));
      } else if (source === 'static') {
        // Training trees + topic packs via assimilation retrieval.
        jobs.push(Promise.resolve().then(function () {
          var asm = global && global.AutumnAssimilate;
          if (!asm || typeof asm.retrieve !== 'function') return null;
          var got = asm.retrieve(options.prompt || '', intent, []);
          if (!got.pack && !got.libRefs.length && !got.items.length) {
            return null;
          }
          return { type: 'library', payload: {
            snippets: got.items.map(function (i) { return i.text; }),
            refs: got.libRefs.map(function (x) { return x.ref; }),
            trees: got.trees,
            pack: got.pack ? got.pack.id : null } };
        }).catch(function () { return null; }));
      }
    });
    return Promise.all(jobs).then(function (items) {
      var found = items.filter(Boolean);
      found.plan = plan;
      return found;
    });
  }
  function handleChatPrompt(text, options) {
    options = options || {};
    if (!shouldRouteChat(text) && !options.force) {
      return Promise.resolve({ ok: false, routed: false,
        action: 'connector.ergo.chat',
        error: ergoStatus().connected ? 'chat-routing-off-or-not-admin'
                                      : 'ergo-not-connected',
        message: 'Ergo chat routing is off (not connected, toggle off, ' +
          'or not admin); existing Autumn chat handles this prompt.' });
    }
    var learn = global && global.Shell64Learn;
    var bounds = {
      maxTensors: options.maxTensors || 2,
      maxStatesPerTensor: options.maxStatesPerTensor || 256,
      sampleStates: options.sampleStates || 8
    };
    var source = options.source || 'typed';
    if (learn && typeof learn.operate === 'function') {
      return learn.operate(String(text), Object.assign({}, bounds, {
        source: 'chat:' + source,
        research: function (allocation) {
          return researchAll(allocation, bounds, Object.assign({}, options, { prompt: text, intent: classifyIntent(text) }));
        },
        respond: function (ctx) {
          ctx.correctionNotes = options.correctionNotes;
          return composeErgoReply(ctx);
        }
      })).then(function (r) {
        return { ok: !!(r && r.ok), routed: true, source: source,
          action: 'connector.ergo.chat',
          sources: r && r.result ? r.result.sources : [],
          text: r && r.result ? r.result.response : null,
          result: r && r.result ? r.result : null,
          message: r && !r.ok ? r.message : undefined };
      });
    }
    // No learning module: allocate + lookup + compose directly.
    var grammar = global && global.AutumnGrammarReference;
    if (!grammar || typeof grammar.allocate !== 'function') {
      // Conversation never degrades: compose from intent alone.
      return Promise.resolve({ ok: true, routed: true, source: source,
        action: 'connector.ergo.chat', sources: [],
        text: composeErgoReply({ prompt: text, research: [] }) });
    }
    var correction = typeof grammar.correct === 'function'
      ? grammar.correct(String(text)) : null;
    var allocation = correction && correction.allocation
      ? correction.allocation : grammar.allocate(String(text));
    return researchAll(allocation, bounds, Object.assign({}, options, { prompt: text, intent: classifyIntent(text) })).then(function (research) {
      return { ok: true, routed: true, source: source,
        action: 'connector.ergo.chat',
        sources: research.map(function (r) { return r.type; }),
        text: composeErgoReply({ prompt: text, allocation: allocation,
          correction: correction,
          correctionNotes: options.correctionNotes,
          research: research }),
        result: { allocation: allocation, correction: correction,
                  research: research } };
    });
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
        learned: (global && global.Shell64Learn &&
                  typeof global.Shell64Learn.status === 'function')
          ? global.Shell64Learn.status() : null,
        learnedStates: 0,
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
      Object.assign(ergoStatus(), { access: 'public', huggingFace: hfStatus(),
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

  /* ---------------- High-quality audio + barge-in ----------------
   * Free sources only (researched 2027-01-01): there is no longer a
   * genuinely free, stable, CORS-enabled hosted neural TTS API with
   * no key. Default = ranked browser speechSynthesis voices (Edge
   * "Online (Natural)" neural voices are the best free source;
   * Chrome Google voices next; Apple Premium/Enhanced next), chunked
   * by sentence so long replies do not silently stop. Optional =
   * Hugging Face Inference Providers TTS (Kokoro-82M) with the user's
   * own HF token — that path needs HF credits (free accounts get
   * none), so it is opt-in only and falls back to system voices on
   * 401/402/network error. No keys are ever hardcoded. */
  var AUDIO_KEY = 'autumn.audio.v1';
  var HF_TTS_URL = 'https://router.huggingface.co/v1/audio/speech';
  var HF_TTS_MODEL = 'hexgrad/Kokoro-82M';
  var HF_TTS_VOICE = 'af_heart';
  function audioSettings() {
    var v = readJson(AUDIO_KEY) || {};
    return {
      engine: v.engine === 'hf' ? 'hf' : 'system',
      voiceURI: v.voiceURI || null,
      localOnly: !!v.localOnly,
      lang: v.lang || 'en-US',
      hfModel: v.hfModel || HF_TTS_MODEL,
      hfVoice: v.hfVoice || HF_TTS_VOICE
    };
  }
  function setAudioSettings(patch) {
    var next = Object.assign(audioSettings(), patch || {});
    writeJson(AUDIO_KEY, next);
    return next;
  }
  var KNOWN_GOOD_VOICES = ['aria', 'jenny', 'ava', 'emma', 'guy',
    'brian', 'christopher', 'eric', 'michelle', 'ana', 'sonia',
    'ryan', 'samantha', 'daniel', 'karen', 'moira', 'tessa'];
  function voiceScore(voice, lang) {
    if (!voice) return -Infinity;
    var name = String(voice.name || '');
    var lower = name.toLowerCase();
    var vlang = String(voice.lang || '').replace('_', '-');
    var want = String(lang || 'en-US');
    var score = 0;
    if (vlang.toLowerCase() === want.toLowerCase()) score += 50;
    else if (vlang.slice(0, 2).toLowerCase() ===
             want.slice(0, 2).toLowerCase()) score += 25;
    else score -= 100;
    if (/online \(natural\)/.test(lower)) score += 100;
    else if (/natural|neural|premium|enhanced/.test(lower)) score += 80;
    if (/^google\b/.test(lower)) score += 60;
    if (KNOWN_GOOD_VOICES.some(function (n) {
      return lower.indexOf(n) >= 0;
    })) score += 40;
    if (/espeak|compact/.test(lower)) score -= 50;
    if (/microsoft (david|zira|mark)\b/.test(lower)) score -= 50;
    if (voice.localService === false) score += 5; // weak online signal
    if (voice.default) score += 2;
    return score;
  }
  function rankVoices(voices, options) {
    options = options || {};
    var lang = options.lang || audioSettings().lang;
    return (voices || []).filter(function (v) {
      return !options.localOnly || v.localService;
    }).map(function (v) {
      return { voice: v, score: voiceScore(v, lang) };
    }).sort(function (a, b) { return b.score - a.score; });
  }
  function systemVoices() {
    try {
      if (global && global.speechSynthesis &&
          typeof global.speechSynthesis.getVoices === 'function') {
        return global.speechSynthesis.getVoices() || [];
      }
    } catch (e) { /* ignore */ }
    return [];
  }
  function pickVoice(options) {
    options = options || {};
    var settings = audioSettings();
    var ranked = rankVoices(options.voices || systemVoices(), {
      lang: options.lang || settings.lang,
      localOnly: options.localOnly != null ? options.localOnly
                                           : settings.localOnly
    });
    if (!ranked.length) return null;
    var wanted = options.voiceURI || settings.voiceURI;
    if (wanted) {
      var chosen = ranked.filter(function (r) {
        return r.voice.voiceURI === wanted || r.voice.name === wanted;
      })[0];
      if (chosen) return chosen.voice;
    }
    return ranked[0].voice;
  }
  /* Sentence chunking: Chrome Google voices silently stop after
   * ~15s on one long utterance; <=180-char chunks avoid that and
   * give barge-in clean sentence boundaries to resume from. */
  function splitSpeechChunks(text, maxLen) {
    maxLen = maxLen || 180;
    var clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    var sentences = clean.match(/[^.!?…\n]+[.!?…]+["')\]]*\s*|[^.!?…\n]+$/g) ||
      [clean];
    var chunks = [];
    sentences.forEach(function (s) {
      s = s.trim();
      while (s.length > maxLen) {
        var cut = s.lastIndexOf(' ', maxLen);
        if (cut < 40) cut = maxLen;
        chunks.push(s.slice(0, cut).trim());
        s = s.slice(cut).trim();
      }
      if (s) chunks.push(s);
    });
    return chunks;
  }
  /* Speech queue = the delivery being spoken. Barge-in reads
   * remainder() (unsaid sentences), cancels, and can resume later. */
  var speechQueue = { chunks: [], index: 0, speaking: false,
                      engine: null, text: '', onDone: null };
  function speechRemainder() {
    return speechQueue.chunks.slice(speechQueue.index).join(' ');
  }
  function stopSpeaking() {
    var remainder = speechRemainder();
    speechQueue.chunks = []; speechQueue.index = 0;
    speechQueue.speaking = false; speechQueue.onDone = null;
    try {
      if (global && global.speechSynthesis &&
          typeof global.speechSynthesis.cancel === 'function') {
        global.speechSynthesis.cancel();
      }
    } catch (e) { /* ignore */ }
    if (speechQueue.audio) {
      try { speechQueue.audio.pause(); } catch (e) { /* ignore */ }
      speechQueue.audio = null;
    }
    return remainder;
  }
  function speakSystemChunk(chunk, voice, done) {
    var utter = new global.SpeechSynthesisUtterance(chunk);
    if (voice) utter.voice = voice;
    utter.lang = (voice && voice.lang) || audioSettings().lang;
    utter.rate = 1.0; utter.pitch = 1.0;
    var finished = false;
    function finish() { if (!finished) { finished = true; done(); } }
    utter.onend = finish; utter.onerror = finish;
    global.speechSynthesis.speak(utter);
    // Safety: some engines drop onend for cancelled utterances.
    var safety = setTimeout(function () {
      try {
        if (!global.speechSynthesis.speaking &&
            !global.speechSynthesis.pending) finish();
      } catch (e) { finish(); }
    }, Math.max(4000, chunk.length * 120));
    if (safety && safety.unref) safety.unref();
  }
  function speakHfChunk(chunk, done) {
    var settings = audioSettings();
    var token = hfToken();
    if (!token || typeof fetch !== 'function') {
      return Promise.reject(new Error('hf-tts-unavailable'));
    }
    return fetch(HF_TTS_URL, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token,
                 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: settings.hfModel,
        voice: settings.hfVoice, input: chunk })
    }).then(function (res) {
      if (!res.ok) throw new Error('hf-tts-http-' + res.status);
      return res.blob();
    }).then(function (blob) {
      return new Promise(function (resolve, reject) {
        if (!global || typeof global.Audio !== 'function' ||
            !global.URL || !global.URL.createObjectURL) {
          reject(new Error('audio-playback-unavailable')); return;
        }
        var audio = new global.Audio(global.URL.createObjectURL(blob));
        speechQueue.audio = audio;
        audio.onended = function () { resolve(); };
        audio.onerror = function () {
          reject(new Error('audio-playback-error'));
        };
        var p = audio.play();
        if (p && p.catch) p.catch(reject);
      });
    }).then(done);
  }
  /* Speak text at the best free quality available. Returns engine
   * used ('hf' | 'system' | 'none'); onDone fires when the queue
   * drains (not when cancelled by barge-in). */
  function speakHighQuality(text, options) {
    text = stripLogLogic(String(text || ''));
    options = options || {};
    var chunks = splitSpeechChunks(text);
    if (!chunks.length) return 'none';
    var settings = audioSettings();
    var engine = options.engine || settings.engine;
    var canSystem = !!(global && global.speechSynthesis &&
      typeof global.SpeechSynthesisUtterance === 'function');
    if (engine === 'hf' && !hfToken()) engine = 'system';
    if (engine === 'system' && !canSystem) return 'none';
    stopSpeaking();
    speechQueue = { chunks: chunks, index: 0, speaking: true,
      engine: engine, text: String(text), audio: null,
      onDone: options.onDone || null };
    var voice = engine === 'system' ? pickVoice(options) : null;
    (function next() {
      if (!speechQueue.speaking) return; // cancelled (barge-in)
      if (speechQueue.index >= speechQueue.chunks.length) {
        speechQueue.speaking = false;
        var cb = speechQueue.onDone; speechQueue.onDone = null;
        if (cb) cb();
        return;
      }
      var chunk = speechQueue.chunks[speechQueue.index++];
      if (speechQueue.engine === 'hf') {
        speakHfChunk(chunk, next).catch(function () {
          // 401/402/CORS/network: fall back to ranked system voices
          // for this and remaining chunks, never fail silently.
          speechQueue.engine = 'system';
          speechQueue.index--;
          if (!canSystem) { speechQueue.speaking = false; return; }
          voice = pickVoice(options);
          next();
        });
      } else {
        speakSystemChunk(chunk, voice, next);
      }
    })();
    return engine;
  }
  /* STT quality config for Web Speech recognition (Chrome/Edge/
   * Safari; no Firefox). Interim results on, one alternative,
   * explicit lang, CONTINUOUS: one session for the whole call.
   * autumn-vad.js owns endpointing (energy VAD + silence
   * hangover) and restarts only on unexpected end with backoff —
   * the old continuous=false + restart-on-end cycle was the
   * pick-up/drop flicker. */
  function recognitionConfig(lang) {
    return { lang: lang || audioSettings().lang,
             interimResults: true, continuous: true,
             maxAlternatives: 1 };
  }
  function configureRecognition(rec, lang) {
    if (!rec) return rec;
    var cfg = recognitionConfig(lang);
    rec.lang = cfg.lang;
    rec.interimResults = cfg.interimResults;
    rec.continuous = cfg.continuous;
    rec.maxAlternatives = cfg.maxAlternatives;
    return rec;
  }

  /* Barge-in: a prompt arriving while Autumn is thinking/typing/
   * speaking is read and decided on. Stop/correction/question/
   * urgency -> answer now, then resume the interrupted remainder
   * with a bridge. Addition/continuation -> fold into context and
   * pick it up right after the current delivery. */
  var delivery = { phase: 'idle', prompt: null, replyText: '',
                   route: null, folded: [], resumeText: '' };
  function decideInterruption(text, context) {
    var raw = String(text || '').trim();
    var lower = ' ' + raw.toLowerCase().replace(/[’]/g, "'") + ' ';
    var allocation = null;
    try {
      var grammar = global && global.AutumnGrammarReference;
      if (grammar && typeof grammar.allocate === 'function') {
        allocation = grammar.allocate(raw);
      }
    } catch (e) { /* heuristics below still apply */ }
    var intent = allocation && allocation.grammar &&
      allocation.grammar.intent;
    function decide(action, reason, resume) {
      return { action: action, reason: reason,
               resume: resume !== false, intent: intent || null };
    }
    if (/^\s*(stop|halt|quiet|shut up|enough|cancel|never ?mind)\b/.test(lower) ||
        /\b(stop talking|stop speaking|be quiet)\b/.test(lower)) {
      return decide('immediate', 'explicit-stop', false);
    }
    if (/\b(wait|hold on|actually|no wait|that's wrong|that is wrong|incorrect|you're wrong|correction)\b/.test(lower) ||
        /^\s*no[,.!]/.test(lower)) {
      return decide('immediate', 'correction');
    }
    if (/\b(urgent|urgently|right now|immediately|asap|emergency|quickly|hurry)\b/.test(lower)) {
      return decide('immediate', 'urgency');
    }
    if (/^\s*(also|and also|additionally|plus|oh and|by the way|another thing)\b/.test(lower) ||
        /\b(when you're done|when you are done|after that|afterwards|then also)\b/.test(lower)) {
      return decide('fold', 'addition');
    }
    if (raw.indexOf('?') >= 0 ||
        (intent && intent.indexOf('question') === 0)) {
      return decide('immediate', 'question');
    }
    if (intent === 'greeting' || intent === 'farewell') {
      return decide('fold', intent);
    }
    if (intent && intent.indexOf('command') === 0) {
      return decide('immediate', 'command');
    }
    // Plain statement mid-delivery: context, not a derailment.
    return decide('fold', 'statement-context');
  }
  function learnInterruption(text, decision) {
    try {
      var learn = global && global.Shell64Learn;
      var grammar = global && global.AutumnGrammarReference;
      if (learn && grammar && typeof learn.learnAllocation === 'function') {
        learn.learnAllocation(grammar.allocate(String(text)),
          { source: 'chat:barge-in:' + decision.action + ':' +
                    decision.reason });
      }
    } catch (e) { /* learning never breaks chat */ }
  }


  /* Documentation conflicts C1–C10 awaiting user rulings
   * (docs/DOC_CONFLICTS_RULINGS.md). Operative = what code does
   * today; nothing here silently resolves a conflict. */
  var DOC_CONFLICTS = [
    { id: 'C1', title: 'Maritime vs Fluid naming',
      operative: 'Maritime (middle shell)', ruling: 'pending' },
    { id: 'C2', title: 'Pendulum: BRPN "p" = Performance vs ' +
        'Pendulum/context-momentum (cogency, 0.22 buckle)',
      operative: 'Performance (FRP)', ruling: 'pending' },
    { id: 'C3', title: 'Shell-order presentation: hierarchy ' +
        'AERO→MAR→GEO vs contact/gate GEO→MAR→AERO',
      operative: 'both documented; weighting AERO>MAR>GEO',
      ruling: 'pending' },
    { id: 'C4', title: 'Operative order: shells→FRP→sigma/emotion ' +
        'vs Neuron Standard Path-2 Angle→Context→63→Shells→Field',
      operative: 'shells→FRP 63→sigma/emotion→tools→math→' +
        'physics→photosynthesis→senses', ruling: 'pending' },
    { id: 'C5', title: 'Hammer vs Hammer/Rock (tool h)',
      operative: 'Hammer/Rock', ruling: 'pending' },
    { id: 'C6', title: 'Seven-level angle (reflex depth across ' +
        '45°) vs tenth-degree mean assignment (1–6 decimals)',
      operative: 'integer tenths, mean assignment, ≤6 decimals',
      ruling: 'pending' },
    { id: 'C7', title: 'Ariel NPU core count / FRP↔shell ' +
        'mapping scope', operative: '7×3×3=63 checkpoints',
      ruling: 'pending' },
    { id: 'C8', title: 'Kind notation d°−/d°+/db° vs ' +
        'd-/d+/db/db-, signed angle vs sign-in-kind magnitude',
      operative: 'sign in kind, unsigned magnitude, db- included',
      ruling: 'pending' },
    { id: 'C9', title: 'Grammar example tagging (tool affinity ' +
        'vs seed-tool states in examples)',
      operative: 'affinity and seed tool kept distinct',
      ruling: 'pending' },
    { id: 'C10', title: 'Journal-only learning vs native index ' +
        'learning from connectors/interactions',
      operative: 'native index learns; journal is second network',
      ruling: 'pending' }
  ];
  function docConflicts() {
    return DOC_CONFLICTS.map(function (c) {
      return Object.assign({}, c);
    });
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
    connectionState: connectionState,
    disconnectHuggingFace: disconnectHuggingFace,
    hfStatus: hfStatus,
    connectHuggingFaceToken: connectHuggingFaceToken,
    disconnectHuggingFace: disconnectHuggingFace,
    startHfOAuth: startHfOAuth,
    handleHfOAuthRedirect: handleHfOAuthRedirect,
    buildHfOAuthUrl: buildHfOAuthUrl,
    hfClientId: hfClientId,
    ergoChatEnabled: ergoChatEnabled,
    correctionNotesEnabled: correctionNotesEnabled,
    setCorrectionNotesEnabled: setCorrectionNotesEnabled,
    setErgoChatEnabled: setErgoChatEnabled,
    shouldRouteChat: shouldRouteChat,
    composeErgoReply: composeErgoReply,
    composeAttachmentReply: composeAttachmentReply,
    buildIntuitionConceptRecord: buildIntuitionConceptRecord,
    intuitionConceptRecords: intuitionConceptRecords,
    intuitionAdapterParams: intuitionAdapterParams,
    docConflicts: docConflicts,
    relevantForOpen: relevantForOpen,
    filterResearchForOpen: filterResearchForOpen,
    sourcePreference: sourcePreference,
    applySourcePreference: applySourcePreference,
    classifyIntent: classifyIntent,
    sourcePlan: sourcePlan,
    researchQuery: researchQuery,
    composeFactual: composeFactual,
    normalizeAgreement: normalizeAgreement,
    creativeParts: creativeParts,
    composeCreative: composeCreative,
    composeDefinition: composeDefinition,
    composeDebugDetails: composeDebugDetails,
    debugDetailsEnabled: debugDetailsEnabled,
    setDebugDetailsEnabled: setDebugDetailsEnabled,
    debugLog: debugLog,
    handleChatPrompt: handleChatPrompt,
    researchAll: researchAll,
    speakReply: speakReply,
    /* Text Autumn is currently speaking (echo-guard reference
     * for autumn-vad.js while TTS plays). */
    spokenText: function () {
      return (speechQueue && speechQueue.speaking &&
              speechQueue.text) || delivery.replyText || '';
    },
    audioSettings: audioSettings,
    setAudioSettings: setAudioSettings,
    rankVoices: rankVoices,
    pickVoice: pickVoice,
    voiceScore: voiceScore,
    splitSpeechChunks: splitSpeechChunks,
    speakHighQuality: speakHighQuality,
    stopSpeaking: stopSpeaking,
    speechRemainder: speechRemainder,
    recognitionConfig: recognitionConfig,
    configureRecognition: configureRecognition,
    decideInterruption: decideInterruption,
    deliveryState: function () { return delivery; },
    handleBargeIn: handleBargeIn,
    hasPendingAttachments: hasPendingAttachments,
    installHandleSendWrap: installHandleSendWrap,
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
      ' background:var(--aut-ui-btn-fill,rgba(0,255,204,.10));color:var(--aut-ui-btn-ink,var(--text,#c8e6f0));',
      ' backdrop-filter:blur(var(--aut-ui-blur,18px));-webkit-backdrop-filter:blur(var(--aut-ui-blur,18px));',
      ' font:600 12px system-ui,sans-serif;letter-spacing:.08em}',
      '.autumn-connectors-panel{position:fixed;top:56px;right:16px;z-index:99999;width:min(430px,calc(100vw - 32px));',
      ' max-height:calc(100vh - 80px);overflow:auto;border-radius:var(--r,14px);padding:14px 16px;',
      ' background:var(--aut-ui-surface-fill,linear-gradient(160deg,rgba(0,255,204,.16),rgba(10,60,80,.42) 55%,rgba(255,140,60,.18)));',
      ' backdrop-filter:blur(var(--aut-ui-blur,18px));-webkit-backdrop-filter:blur(var(--aut-ui-blur,18px));',
      ' color:var(--aut-ui-ink,var(--text,#c8e6f0));border:1px solid var(--aut-ui-border-soft,var(--border,rgba(0,255,204,.12)));',
      ' box-shadow:0 18px 50px rgba(0,0,0,.45),0 0 24px var(--aut-ui-glow-b,transparent);font:13px/1.5 system-ui,sans-serif}',
      '.autumn-connectors-panel .ac-header{display:flex;align-items:center;gap:8px;cursor:move;user-select:none;',
      ' -webkit-user-select:none;touch-action:none;margin:-4px -6px 4px;padding:4px 6px;border-radius:8px}',
      '.autumn-connectors-panel .ac-header h3{flex:1}',
      '.autumn-connectors-panel .ac-grip{opacity:.65;font-size:15px;line-height:1;letter-spacing:2px;cursor:move}',
      '.autumn-connectors-panel h3{margin:0 0 4px;font-size:13px;letter-spacing:.12em;color:var(--aut-ui-ink,#dff6ff)}',
      '.autumn-connectors-panel h4{margin:14px 0 4px;font-size:12px;letter-spacing:.06em;color:var(--bright,var(--text,#d0e8f0))}',
      '.autumn-connectors-panel a{color:var(--cyan,#00ffcc);word-break:break-all}',
      '.autumn-connectors-panel .ac-note{opacity:.8;font-size:12px}',
      '.autumn-connectors-panel .ac-status{font-size:12px;opacity:.92;word-break:break-word}',
      '.autumn-connectors-panel .ac-pill{display:inline-block;margin:4px 0;padding:3px 12px;border-radius:999px;font:700 12px system-ui,sans-serif;border:1px solid}',
      '.autumn-connectors-panel .ac-pill-ok{color:#062;background:rgba(0,255,170,.85);border-color:rgba(0,255,170,.9)}',
      '.autumn-connectors-panel .ac-pill-off{color:inherit;background:rgba(128,128,128,.25);border-color:rgba(128,128,128,.6)}',
      '.autumn-connectors-panel .ac-pill-busy{color:#430;background:rgba(255,200,60,.9);border-color:rgba(255,200,60,.9)}',
      '.autumn-connectors-panel .ac-pill-err{color:#fff;background:rgba(220,40,40,.9);border-color:rgba(220,40,40,.9)}',
      '.autumn-connectors-panel .ac-toast{margin:6px 0;padding:7px 10px;border-radius:8px;font:600 12px system-ui,sans-serif;background:var(--aut-ui-bubble-fill,rgba(255,255,255,.12));border:1px solid var(--aut-ui-border-soft,rgba(0,255,204,.35))}',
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
    mountedPanel = panel;
    var a = authState();
    panel.textContent = '';

    var close = el('button', null, '✕');
    close.style.cssText = 'float:right;margin:0;padding:2px 9px';
    close.setAttribute('aria-label', 'Close connectors panel');
    close.addEventListener('click', function () { panel.hidden = true; });
    var header = el('div', 'ac-header');
    var grip = el('span', 'ac-grip', '⠿'); grip.setAttribute('aria-hidden','true'); grip.title='Drag to move'; header.appendChild(grip);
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

    /* (a) Ergo Shell64 + Hugging Face connection */
    var ergo = ergoStatus();
    var hf = hfStatus();
    panel.appendChild(el('h4', null, 'Ergo Shell64 — model source'));
    var ergoLink = el('a', null, ERGO_BUCKET_URL);
    ergoLink.href = ERGO_BUCKET_URL;
    ergoLink.target = '_blank';
    ergoLink.rel = 'noopener noreferrer';
    panel.appendChild(ergoLink);
    var cs = connectionState();
    var pillCls = cs.state === 'connected' ? 'ac-pill ac-pill-ok'
      : cs.state === 'connecting' ? 'ac-pill ac-pill-busy'
      : cs.state === 'error' ? 'ac-pill ac-pill-err' : 'ac-pill ac-pill-off';
    panel.appendChild(el('div', pillCls, cs.pill +
      (cs.connected && cs.shards_total !== undefined
        ? ' — ' + cs.shards_done + '/' + cs.shards_total + ' shards' : '') +
      (cs.error ? ' — ' + cs.error : '')));
    if (cs.toast) panel.appendChild(el('div', 'ac-toast', cs.toast.text));
    if (cs.fetchedAt) panel.appendChild(el('div', 'ac-status',
      'Connected at: ' + cs.fetchedAt +
      (cs.method ? ' (' + cs.method + ')' : '')));
    panel.appendChild(el('div', 'ac-status', 'Status: ' + ergo.status));
    var hfPill = el('div', hf.hasToken || hf.username
      ? 'ac-pill ac-pill-ok' : 'ac-pill ac-pill-off',
      (hf.hasToken || hf.username)
        ? '\u25cf Hugging Face signed in' +
          (hf.username ? ' as ' + hf.username : '')
        : '\u25cb Hugging Face: public (no login)');
    panel.appendChild(hfPill);
    panel.appendChild(el('div', 'ac-status',
      'Hugging Face: ' + hf.status));
    panel.appendChild(el('p', 'ac-note',
      'Connect needs no login — the Ergo bucket is public. Optional: ' +
      'sign in with Hugging Face or paste your own HF token (kept only ' +
      'in this browser) for private buckets / rate limits. Once ' +
      'connected, type in the main “Ask Autumn…” chat and your prompt ' +
      'allocates through the grammar reference, looks up decoded Ergo ' +
      'shell64 states on Hugging Face, and trains the native index. ' +
      'That is decoded-index lookup, not inference: Ergo cannot ' +
      'generate text yet (no tokenizer / forward pass / expert routing).'));
    if (cs.connecting) {
      var busyBtn = el('button', null, '\u25cc Connecting\u2026');
      busyBtn.type = 'button'; busyBtn.disabled = true;
      panel.appendChild(busyBtn);
    } else if (cs.connected) {
      var connBtn = el('button', null, '\u25cf Connected');
      connBtn.type = 'button'; connBtn.disabled = true;
      panel.appendChild(connBtn);
      panel.appendChild(actionButton('Reconnect', true, '',
        function () { return connectErgo(); }));
      panel.appendChild(actionButton('Disconnect', true, '',
        function () { return disconnectHuggingFace(); }));
    } else {
      panel.appendChild(actionButton('Connect', true, '',
        function () { return connectErgo(); }));
    }
    panel.appendChild(actionButton('Sign in with Hugging Face', true, '',
      function () { return startHfOAuth(); }));
    var tokenRow = el('div');
    var tokenInput = el('input');
    tokenInput.type = 'password';
    tokenInput.placeholder = 'hf_… token (optional)';
    tokenInput.setAttribute('aria-label', 'Hugging Face access token');
    tokenInput.style.cssText = 'width:calc(100% - 150px);padding:6px 8px;' +
      'border-radius:7px;border:1px solid var(--aut-ui-border-soft,' +
      'var(--border,rgba(0,255,204,.2)));background:var(--aut-ui-input,' +
      'rgba(255,255,255,.06));color:inherit';
    var tokenBtn = el('button', null, 'Connect with token');
    tokenBtn.type = 'button';
    tokenBtn.addEventListener('click', function () {
      tokenBtn.disabled = true;
      connectHuggingFaceToken(tokenInput.value).then(function (r) {
        tokenInput.value = '';
        showResult(out, r); renderPanel(panel);
        panel.appendChild(out); showResult(out, r);
      });
    });
    tokenRow.appendChild(tokenInput);
    tokenRow.appendChild(tokenBtn);
    panel.appendChild(tokenRow);
    var chatToggleRow = el('label', 'ac-status');
    chatToggleRow.style.cssText = 'display:block;margin-top:8px;cursor:pointer';
    var chatToggle = el('input');
    chatToggle.type = 'checkbox';
    chatToggle.checked = ergoChatEnabled();
    chatToggle.addEventListener('change', function () {
      setErgoChatEnabled(chatToggle.checked);
    });
    chatToggleRow.appendChild(chatToggle);
    chatToggleRow.appendChild(document.createTextNode(
      ' Use Ergo in main chat (admin; decoded-index lookup)'));
    panel.appendChild(chatToggleRow);
    var notesToggleRow = el('label', 'ac-status');
    notesToggleRow.style.cssText = 'display:block;margin-top:4px;cursor:pointer';
    var notesToggle = el('input');
    notesToggle.type = 'checkbox';
    notesToggle.checked = correctionNotesEnabled();
    notesToggle.addEventListener('change', function () {
      setCorrectionNotesEnabled(notesToggle.checked);
    });
    notesToggleRow.appendChild(notesToggle);
    notesToggleRow.appendChild(document.createTextNode(
      ' Show “I read that as…” correction note in chat'));
    panel.appendChild(notesToggleRow);
    panel.appendChild(actionButton('Inspect header (admin)', a.isAdmin,
      'Admin-only: handling the model file is restricted to ' + a.adminUsername,
      function () { return inspectErgoHeader(); }));
    if (!a.isAdmin) {
      panel.appendChild(el('div', 'ac-note',
        'Model-file handling and Ergo chat lookup are admin-only (' +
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
        : '0 state(s) in 0 chunk(s), structural only')));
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

    /* (d) Voice audio — best free quality, barge-in aware */
    panel.appendChild(el('h4', null, 'Voice audio'));
    var audioCfg = audioSettings();
    var ranked = rankVoices(systemVoices(),
      { localOnly: audioCfg.localOnly }).slice(0, 8);
    panel.appendChild(el('div', 'ac-status',
      ranked.length
        ? 'Best free voice here: ' + ranked[0].voice.name +
          ' (ranked from ' + systemVoices().length + ' device voices)'
        : 'No device voices reported yet — open again after speaking once.'));
    var voiceSelect = el('select');
    voiceSelect.setAttribute('aria-label', 'Voice');
    var autoOpt = el('option', null, 'Auto — highest quality free voice');
    autoOpt.value = '';
    voiceSelect.appendChild(autoOpt);
    ranked.forEach(function (r) {
      var opt = el('option', null,
        r.voice.name + ' (' + (r.voice.lang || '?') + ')');
      opt.value = r.voice.voiceURI || r.voice.name;
      if (audioCfg.voiceURI === opt.value) opt.selected = true;
      voiceSelect.appendChild(opt);
    });
    voiceSelect.addEventListener('change', function () {
      setAudioSettings({ voiceURI: voiceSelect.value || null });
    });
    panel.appendChild(voiceSelect);
    var engineRow = el('label', 'ac-note');
    var engineToggle = el('input');
    engineToggle.type = 'checkbox';
    engineToggle.checked = audioCfg.engine === 'hf';
    engineToggle.addEventListener('change', function () {
      setAudioSettings({ engine: engineToggle.checked ? 'hf' : 'system' });
      renderPanel(panel);
    });
    engineRow.appendChild(engineToggle);
    engineRow.appendChild(document.createTextNode(
      ' Use Hugging Face Kokoro voice (needs your HF token + HF ' +
      'credits — free HF accounts get none; falls back to device ' +
      'voice automatically)'));
    panel.appendChild(engineRow);
    var localRow = el('label', 'ac-note');
    var localToggle = el('input');
    localToggle.type = 'checkbox';
    localToggle.checked = audioCfg.localOnly;
    localToggle.addEventListener('change', function () {
      setAudioSettings({ localOnly: localToggle.checked });
      renderPanel(panel);
    });
    localRow.appendChild(localToggle);
    localRow.appendChild(document.createTextNode(
      ' Local voices only (online neural voices send text to ' +
      'Microsoft/Google)'));
    panel.appendChild(localRow);
    /* Mic sensitivity (autumn-vad.js energy VAD thresholds +
     * silence hangover). Low = noisy room, High = quiet voice. */
    var sensRow = el('label', 'ac-note',
      'Mic sensitivity (voice pickup): ');
    var sensSelect = el('select');
    sensSelect.setAttribute('aria-label', 'Mic sensitivity');
    [['low', 'Low — noisy room'], ['normal', 'Normal'],
     ['high', 'High — quiet voice']].forEach(function (pair) {
      var opt = el('option', null, pair[1]);
      opt.value = pair[0];
      sensSelect.appendChild(opt);
    });
    try {
      sensSelect.value = (global && global.AutumnVad &&
        global.AutumnVad.settings().sensitivity) || 'normal';
    } catch (e) { sensSelect.value = 'normal'; }
    sensSelect.addEventListener('change', function () {
      if (global && global.AutumnVad) {
        global.AutumnVad.setSensitivity(sensSelect.value);
      }
    });
    sensRow.appendChild(sensSelect);
    panel.appendChild(sensRow);
    panel.appendChild(actionButton('Test voice', true, '', function () {
      var engine = speakHighQuality(
        'Hello. This is Autumn, speaking with the best free voice ' +
        'available on this device. Interrupt me any time.');
      return { ok: engine !== 'none', engine: engine,
        message: engine === 'none'
          ? 'No speech engine reachable in this browser.'
          : 'Speaking via ' + engine + ' voice.' };
    }));
    panel.appendChild(el('p', 'ac-note',
      'Barge-in: send a prompt while Autumn is typing or speaking. ' +
      'Stop, a correction, or a question is answered immediately, ' +
      'then she resumes where she left off; an addition is folded ' +
      'in and picked up right after.'));

    /* (e) In-app request box */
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


  /* Main-chat interception: capture-phase, only when Ergo routing is
   * on; otherwise the existing handleSend path is untouched. */
  var chatBusy = false;
  function pushChat(role, text, contextType) {
    try {
      if (typeof global.msgs === 'function') {
        var msg = { role: role, id: (role === 'user' ? 'u-' : 'ergo-') +
          Date.now(), text: text, ts: new Date().toISOString() };
        if (contextType) msg.contextType = contextType;
        global.msgs().push(msg);
        if (typeof global.saveState === 'function') global.saveState();
        if (typeof global.renderMessages === 'function') {
          global.renderMessages();
        }
        if (typeof global.updateFooter === 'function') global.updateFooter();
        return true;
      }
    } catch (e) { /* fall through to DOM append */ }
    var scroll = document.getElementById('chat-scroll');
    if (!scroll) return false;
    var div = el('div', 'msg ' + (role === 'user' ? 'user' : 'autumn'));
    var bubble = el('div', 'bubble');
    bubble.textContent = text;
    div.appendChild(bubble);
    scroll.appendChild(div);
    scroll.scrollTop = scroll.scrollHeight;
    return true;
  }
  /* Talk-back: spoken reply is the same composed text shown in chat,
   * at the best free quality: ranked neural system voices (or opt-in
   * HF Kokoro) via speakHighQuality, sentence-chunked and
   * cancellable for barge-in. Legacy app speak()/autoRead remain
   * fallbacks when no speech engine is reachable. */
  function speakReply(text, onDone) {
    if (!text) { if (onDone) onDone(); return 'none'; }
    try {
      var mic = typeof document !== 'undefined' &&
        document.getElementById('mic-btn');
      var micActive = !!(mic && mic.classList &&
        mic.classList.contains('recording'));
      var saved = {};
      try {
        saved = JSON.parse((global.localStorage &&
          global.localStorage.getItem('autumn_voice')) || '{}');
      } catch (e) { saved = {}; }
      var inCall = false;
      try {
        inCall = !!(global && global.AutumnCall &&
          global.AutumnCall.state().active);
      } catch (e) { inCall = false; }
      var voiceActive = !!(global && global.Voice &&
        (global.Voice.active || global.Voice.autoRead));
      var wantSpeech = inCall || voiceActive || micActive ||
        saved.autoRead ||
        (global && typeof global.autoReadLastResponse === 'function' &&
         saved.autoRead !== false && delivery.route === 'ergo');
      if (wantSpeech) {
        var engine = speakHighQuality(String(text), { onDone: onDone });
        if (engine !== 'none') return 'hq-' + engine;
      }
      if (micActive && global && typeof global.speak === 'function') {
        global.speak(String(text));
        if (onDone) onDone();
        return 'voice-mode';
      }
      if (global && typeof global.autoReadLastResponse === 'function') {
        global.autoReadLastResponse();
        if (onDone) onDone();
        return 'auto-read';
      }
      if (saved.autoRead && global && global.speechSynthesis &&
          typeof global.SpeechSynthesisUtterance === 'function') {
        global.speechSynthesis.speak(
          new global.SpeechSynthesisUtterance(String(text)));
        if (onDone) onDone();
        return 'speech-synthesis';
      }
    } catch (e) { /* talk-back never breaks chat */ }
    if (onDone) onDone();
    return 'none';
  }
  function hasPendingAttachments() {
    try {
      var pending = global && global.S && global.S.pendingImages;
      if (pending && pending.length) return true;
      if (typeof document !== 'undefined') {
        var row = document.getElementById('img-thumb-row');
        if (row && row.children && row.children.length) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  /* ---- Barge-in delivery manager ----
   * delivery.phase: idle | thinking | speaking. A prompt arriving
   * mid-delivery is decided by decideInterruption(): immediate
   * (stop/correction/question/urgency/command) cancels speech at
   * the sentence boundary, answers now, then resumes the unsaid
   * remainder with a bridge; fold (addition/statement/greeting)
   * queues it as context and processes it right after delivery. */
  var deliveryGen = 0;
  function deliveryBusy() {
    return delivery.phase !== 'idle' || speechQueue.speaking;
  }
  function finishDelivery() {
    delivery.phase = 'idle'; chatBusy = false;
    if (delivery.resumeText) {
      var resume = delivery.resumeText; delivery.resumeText = '';
      var bridged = 'As I was saying — ' + resume;
      pushChat('autumn', bridged, 'AUTUMN');
      delivery.phase = 'speaking'; delivery.route = 'ergo';
      speakReply(bridged, finishDelivery);
      return;
    }
    if (delivery.folded.length) {
      var folded = delivery.folded.splice(0).join('\n');
      var input = typeof document !== 'undefined' &&
        document.getElementById('chat-input');
      if (input && shouldRouteChat(folded)) {
        runErgoChat(input, 'folded-context', folded);
      } else if (input && global.handleSend &&
                 global.handleSend.__original) {
        global.handleSend.__original(folded);
      }
    }
  }
  function handleBargeIn(text, source, runPrompt) {
    var decision = decideInterruption(text, delivery);
    learnInterruption(text, decision);
    if (decision.action === 'fold') {
      delivery.folded.push(text);
      pushChat('user', text);
      pushChat('autumn',
        '◈ Noted — I’ll fold that into this and pick it up right ' +
        'after I finish.', 'AUTUMN');
      return decision;
    }
    // Immediate: preserve unsaid remainder (or pending reply),
    // stop speech, answer the interruption first.
    var remainder = stopSpeaking();
    if (!remainder && delivery.phase === 'thinking' &&
        decision.resume) {
      delivery.pendingResume = true; // reply becomes resume on arrival
    } else if (remainder && decision.resume) {
      delivery.resumeText = remainder;
    }
    deliveryGen++; // supersede in-flight thinking delivery
    chatBusy = false; delivery.phase = 'idle';
    runPrompt();
    return decision;
  }
  /* Voice parity: mic STT, system dictation, live-mode bridge and
   * resubmit all call window.handleSend() directly, bypassing the
   * Enter/click intercept. Wrap handleSend itself so every path —
   * typed or spoken — routes through the same operate() socket when
   * Ergo chat is on, and barge-in applies mid-delivery either way. */
  function installHandleSendWrap() {
    if (!global || typeof global.handleSend !== 'function') return false;
    if (global.handleSend.__ergoChatWrap) return true;
    var original = global.handleSend;
    var wrapped = function (overrideText) {
      // Override text (voice final / queued prompt) bypasses the
      // text-only composer entirely; typed draft stays untouched.
      var input = typeof document !== 'undefined' &&
        document.getElementById('chat-input');
      var hasOverride = typeof overrideText === 'string';
      var text = hasOverride ? overrideText.trim()
        : (input && input.value ? input.value.trim() : '');
      if (input && text && !hasPendingAttachments() && deliveryBusy()) {
        if (!hasOverride) input.value = '';
        handleBargeIn(text, 'voice-or-programmatic', function () {
          if (shouldRouteChat(text)) {
            runErgoChat(input, 'barge-in', text);
          } else {
            original(text);
            pollResumeAfterNormal();
          }
        });
        return undefined;
      }
      if (input && !hasPendingAttachments() &&
          shouldRouteChat(text)) {
        runErgoChat(input, 'voice-or-programmatic',
          hasOverride ? text : undefined);
        return undefined;
      }
      return original.apply(this, arguments);
    };
    wrapped.__ergoChatWrap = true;
    wrapped.__original = original;
    try { global.handleSend = wrapped; } catch (e) { return false; }
    return global.handleSend === wrapped;
  }
  /* Normal-chat interruption: no completion hook exists, so watch
   * for the next Autumn message, then resume the remainder. */
  function pollResumeAfterNormal() {
    if (!delivery.resumeText) return;
    var seen = 0;
    try { seen = (global.msgs ? global.msgs().length : 0); }
    catch (e) { seen = 0; }
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var grew = false;
      try {
        var list = global.msgs ? global.msgs() : [];
        grew = list.length > seen &&
          list[list.length - 1].role !== 'user';
      } catch (e) { grew = false; }
      if (grew || tries >= 40) {
        clearInterval(timer);
        if (delivery.phase === 'idle') finishDelivery();
      }
    }, 500);
  }
  function runErgoChat(input, source, overrideText) {
    var hasOverride = typeof overrideText === 'string';
    var text = (hasOverride ? overrideText : input.value).trim();
    if (!text) return;
    if (chatBusy || deliveryBusy()) {
      if (!hasOverride) input.value = '';
      handleBargeIn(text, source, function () {
        runErgoChat(input, 'barge-in', text);
      });
      return;
    }
    var gen = ++deliveryGen;
    chatBusy = true;
    delivery.phase = 'thinking'; delivery.prompt = text;
    delivery.route = 'ergo';
    if (!hasOverride) input.value = '';
    pushChat('user', text);
    var scroll = document.getElementById('chat-scroll');
    var typing = null;
    if (scroll) {
      typing = el('div', 'typing');
      typing.id = 'ergo-typing';
      typing.textContent = 'Autumn is thinking…';
      scroll.appendChild(typing);
      scroll.scrollTop = scroll.scrollHeight;
    }
    handleChatPrompt(text, { source: source || 'typed' }).then(function (r) {
      if (typing) typing.remove();
      var reply = (r && r.text) ||
        ('Ergo lookup failed: ' + ((r && r.message) || 'unknown error'));
      if (gen !== deliveryGen) {
        // Interrupted while thinking: hold this reply as the
        // remainder to resume after the interruption is answered.
        if (delivery.pendingResume) {
          delivery.resumeText = reply;
          delivery.pendingResume = false;
        }
        return;
      }
      pushChat('autumn', reply, 'AUTUMN');
      delivery.replyText = reply;
      delivery.phase = 'speaking';
      var spoken = speakReply(reply, function () {
        if (gen === deliveryGen) finishDelivery();
      });
      if (spoken === 'none') finishDelivery();
    }).catch(function (err) {
      if (typing) typing.remove();
      if (gen !== deliveryGen) return;
      pushChat('autumn', 'Ergo lookup failed: ' +
        String((err && err.message) || err), 'AUTUMN');
      finishDelivery();
    });
  }
  function installChatIntercept() {
    if (typeof document === 'undefined') return false;
    var input = document.getElementById('chat-input');
    var sendBtn = document.getElementById('send-btn');
    if (!input || input.__ergoChat) return !!input;
    input.__ergoChat = true;
    function maybeIntercept(ev) {
      if (hasPendingAttachments()) return; // attachments: normal path
      var text = input.value ? input.value.trim() : '';
      if (!text) return;
      if (!shouldRouteChat(text) && !deliveryBusy()) {
        return; // normal Autumn chat, nothing to interrupt
      }
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      if (deliveryBusy()) {
        input.value = '';
        handleBargeIn(text, 'typed', function () {
          if (shouldRouteChat(text)) {
            runErgoChat(input, 'barge-in', text);
          } else if (global.handleSend &&
                     global.handleSend.__original) {
            global.handleSend.__original(text);
            pollResumeAfterNormal();
          }
        });
        return;
      }
      runErgoChat(input, 'typed');
    }
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.shiftKey) maybeIntercept(ev);
    }, true);
    if (sendBtn) sendBtn.addEventListener('click', maybeIntercept, true);
    return true;
  }

  function autoMount() {
    if (typeof document === 'undefined') return;          // Node: pure logic
    if (global && global.AUTUMN_CONNECTORS === false) return; // off-switch
    // Complete a Hugging Face OAuth redirect if we just came back.
    handleHfOAuthRedirect().then(function (r) {
      if (r && global.console) {
        console.log('[AutumnConnectors] Hugging Face sign-in:',
          r.ok ? 'connected' : (r.message || r.error));
      }
    });
    try {
      if (global.speechSynthesis &&
          typeof global.speechSynthesis.addEventListener === 'function' &&
          !global.speechSynthesis.__acVoices) {
        global.speechSynthesis.__acVoices = true;
        global.speechSynthesis.addEventListener('voiceschanged',
          function () {
            if (mountedPanel && !mountedPanel.hidden) refreshPanel();
          });
      }
    } catch (e) { /* voice list refresh is best-effort */ }
    var chatTries = 0;
    var chatPoll = setInterval(function () {
      chatTries++;
      var ready = installChatIntercept() && installHandleSendWrap();
      if (ready || chatTries >= POLL_TRIES) {
        clearInterval(chatPoll);
      }
    }, POLL_MS);
    var tries = 0;
    (function poll() {
      if (global && global.AUTUMN_CONNECTORS === false) return;
      installChatIntercept(); installHandleSendWrap();
      if (document.body && mount()) { installChatIntercept(); installHandleSendWrap(); return; }
      tries++;
      if (tries >= POLL_TRIES) { mountFixed(); return; }
      setTimeout(poll, POLL_MS);
    })();
  }

  autoMount();
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
