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
    return !!(text && String(text).trim() && ergoStatus().connected &&
      ergoChatEnabled() && isAdmin());
  }
  function toolShellSummary(allocation) {
    var seen = {}, out = [];
    ((allocation && allocation.characters) || []).forEach(function (c) {
      var key = c.tool + '/' + c.shell;
      if (!seen[key]) { seen[key] = true; out.push(key); }
    });
    return out;
  }
  // Pure composer: grammatical reply from allocation + Ergo lookup.
  function composeErgoReply(ctx) {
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
  /* Research breadth: every connected resource in-app, in parallel —
   * Ergo shell64 index (Hugging Face), native seed+learned index, and
   * web (the app's own fetchWiki/fetchDDG). Each degrades to absent
   * offline/guest; the reply cites what was actually used. */
  function researchAll(allocation, bounds, options) {
    options = options || {};
    var jobs = [];
    jobs.push(converseErgo(allocation, bounds).then(function (r) {
      return (r && r.ok) ? { type: 'ergo', payload: r } : null;
    }, function () { return null; }));
    var learn = global && global.Shell64Learn;
    if (options.native !== false && learn &&
        typeof learn.queryNative === 'function') {
      jobs.push(Promise.resolve().then(function () {
        var q = learn.queryNative(allocation, options);
        return q && q.totalHits ? { type: 'native', payload: q } : null;
      }).catch(function () { return null; }));
    }
    if (options.web !== false && learn &&
        typeof learn.webResearch === 'function' &&
        (options.fetchWiki || options.fetchDDG ||
         (global && (global.fetchWiki || global.fetchDDG)))) {
      jobs.push(Promise.resolve()
        .then(function () { return learn.webResearch(allocation, options); })
        .catch(function () { return null; }));
    }
    return Promise.all(jobs).then(function (items) {
      return items.filter(Boolean);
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
          return researchAll(allocation, bounds, options);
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
      return Promise.resolve({ ok: false, routed: true,
        action: 'connector.ergo.chat', error: 'grammar-unavailable',
        message: 'AutumnGrammarReference is not loaded.' });
    }
    var correction = typeof grammar.correct === 'function'
      ? grammar.correct(String(text)) : null;
    var allocation = correction && correction.allocation
      ? correction.allocation : grammar.allocate(String(text));
    return researchAll(allocation, bounds, options).then(function (research) {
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
    handleChatPrompt: handleChatPrompt,
    researchAll: researchAll,
    speakReply: speakReply,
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
  /* Talk-back: spoken reply is the same composed text shown in chat.
   * Voice mode (mic active) speaks via the app's speak() so voice,
   * speed and pitch settings apply; otherwise the speaker toggle
   * governs via autoReadLastResponse(). Fallback: speechSynthesis
   * when the saved voice setting has autoRead on. */
  function speakReply(text) {
    if (!text) return 'none';
    try {
      var mic = typeof document !== 'undefined' &&
        document.getElementById('mic-btn');
      var micActive = !!(mic && mic.classList &&
        mic.classList.contains('recording'));
      if (micActive && global && typeof global.speak === 'function') {
        global.speak(String(text));
        return 'voice-mode';
      }
      if (global && typeof global.autoReadLastResponse === 'function') {
        global.autoReadLastResponse();
        return 'auto-read';
      }
      var saved = {};
      try {
        saved = JSON.parse((global.localStorage &&
          global.localStorage.getItem('autumn_voice')) || '{}');
      } catch (e) { saved = {}; }
      if (saved.autoRead && global && global.speechSynthesis &&
          typeof global.SpeechSynthesisUtterance === 'function') {
        global.speechSynthesis.speak(
          new global.SpeechSynthesisUtterance(String(text)));
        return 'speech-synthesis';
      }
    } catch (e) { /* talk-back never breaks chat */ }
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
  /* Voice parity: mic STT, system dictation, live-mode bridge and
   * resubmit all call window.handleSend() directly, bypassing the
   * Enter/click intercept. Wrap handleSend itself so every path —
   * typed or spoken — routes through the same operate() socket when
   * Ergo chat is on; otherwise the original runs untouched. */
  function installHandleSendWrap() {
    if (!global || typeof global.handleSend !== 'function') return false;
    if (global.handleSend.__ergoChatWrap) return true;
    var original = global.handleSend;
    var wrapped = function () {
      var input = typeof document !== 'undefined' &&
        document.getElementById('chat-input');
      if (input && !hasPendingAttachments() &&
          shouldRouteChat(input.value)) {
        runErgoChat(input, 'voice-or-programmatic');
        return undefined;
      }
      return original.apply(this, arguments);
    };
    wrapped.__ergoChatWrap = true;
    wrapped.__original = original;
    try { global.handleSend = wrapped; } catch (e) { return false; }
    return global.handleSend === wrapped;
  }
  function runErgoChat(input, source) {
    var text = input.value.trim();
    if (!text || chatBusy) return;
    chatBusy = true;
    input.value = '';
    pushChat('user', text);
    var scroll = document.getElementById('chat-scroll');
    var typing = null;
    if (scroll) {
      typing = el('div', 'typing');
      typing.id = 'ergo-typing';
      typing.textContent = '◈ Ergo shell64 lookup…';
      scroll.appendChild(typing);
      scroll.scrollTop = scroll.scrollHeight;
    }
    handleChatPrompt(text, { source: source || 'typed' }).then(function (r) {
      if (typing) typing.remove();
      pushChat('autumn', (r && r.text) ||
        ('Ergo lookup failed: ' + ((r && r.message) || 'unknown error')),
        'ERGO SHELL64');
      speakReply((r && r.text) || '');
    }).catch(function (err) {
      if (typing) typing.remove();
      pushChat('autumn', 'Ergo lookup failed: ' +
        String((err && err.message) || err), 'ERGO SHELL64');
    }).then(function () { chatBusy = false; });
  }
  function installChatIntercept() {
    if (typeof document === 'undefined') return false;
    var input = document.getElementById('chat-input');
    var sendBtn = document.getElementById('send-btn');
    if (!input || input.__ergoChat) return !!input;
    input.__ergoChat = true;
    function maybeIntercept(ev) {
      if (hasPendingAttachments()) return; // attachments: normal path
      if (!shouldRouteChat(input.value)) return; // normal Autumn chat
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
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
