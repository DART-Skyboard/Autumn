/* Autumn Apple Music (web) — MusicKit JS.
 *
 * Honest viability: MusicKit JS runs in any modern browser (not only
 * Apple devices), but it needs a developer token: a JWT signed server-side
 * with the team's MusicKit private key (.p8). That key must never ship in
 * this static site, so the token is fetched from the leatr relay
 * (GET /musickit-token), which signs it only when MUSICKIT_TEAM_ID /
 * MUSICKIT_KEY_ID / MUSICKIT_PRIVATE_KEY are set in its host environment.
 * Until then this panel shows the exact setup status and offers the
 * music.apple.com alternative instead of pretending to play.
 * Full-length playback also needs the listener to authorize with an
 * Apple Music subscription; without one MusicKit serves previews.
 */
(function (global) {
  'use strict';
  var RELAY = 'https://leatr-ash.onrender.com';
  var music = null, configured = false, status = 'not-checked';
  var panel = null, listEl = null, statusEl = null, queryEl = null;

  function setStatus(text) {
    status = text;
    if (statusEl) statusEl.textContent = text;
  }

  function loadMusicKit() {
    return new Promise(function (resolve, reject) {
      if (global.MusicKit) return resolve(global.MusicKit);
      var s = document.createElement('script');
      s.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
      s.onload = function () { resolve(global.MusicKit); };
      s.onerror = function () { reject(new Error('MusicKit JS failed to load')); };
      document.head.appendChild(s);
    });
  }

  function fetchDeveloperToken() {
    return fetch(RELAY + '/musickit-token').then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j.token) {
          var e = new Error(j.setup || 'Developer token unavailable');
          e.setup = j.setup || null; e.code = r.status;
          throw e;
        }
        return j.token;
      });
    });
  }

  function configure() {
    if (configured) return Promise.resolve(music);
    setStatus('Checking Apple Music setup…');
    return fetchDeveloperToken().then(function (token) {
      return loadMusicKit().then(function (MusicKit) {
        return MusicKit.configure({
          developerToken: token,
          app: { name: 'Autumn', build: 'leatr.xyz' }
        }).then(function () {
          music = MusicKit.getInstance();
          configured = true;
          setStatus(music.isAuthorized
            ? 'Connected to Apple Music.'
            : 'Ready — connect your Apple Music account to play full songs.');
          return music;
        });
      });
    }).catch(function (e) {
      setStatus('Apple Music on web needs one setup step: ' +
        (e.setup || e.message) +
        ' Until then, use the iOS app for full playback, or open music.apple.com.');
      throw e;
    });
  }

  function authorize() {
    return configure().then(function (m) {
      return m.authorize().then(function () {
        setStatus('Connected to Apple Music.');
      });
    }).catch(function (e) {
      if (configured) setStatus('Authorization did not complete: ' + e.message);
    });
  }

  function search(term) {
    return configure().then(function (m) {
      setStatus('Searching…');
      return m.api.music('/v1/catalog/' + m.storefrontId + '/search', {
        term: term, types: 'songs,albums,artists', limit: 15
      }).then(function (res) {
        var d = (res && res.data && res.data.results) || {};
        var items = [];
        ((d.songs && d.songs.data) || []).forEach(function (x) {
          items.push({ id: x.id, type: 'song', title: x.attributes.name,
                       artist: x.attributes.artistName });
        });
        ((d.albums && d.albums.data) || []).forEach(function (x) {
          items.push({ id: x.id, type: 'album', title: x.attributes.name,
                       artist: x.attributes.artistName });
        });
        setStatus(items.length ? '' : 'No results.');
        renderResults(items);
        return items;
      });
    }).catch(function (e) {
      if (configured) setStatus('Search failed: ' + e.message);
      return [];
    });
  }

  function play(item) {
    return configure().then(function (m) {
      var kind = item.type === 'album' ? 'albums' : 'songs';
      return m.setQueue({ [kind]: [item.id] }).then(function () {
        return m.play();
      }).then(function () {
        setStatus('Playing: ' + item.title + ' — ' + item.artist +
          (m.isAuthorized ? '' : ' (preview — connect for full songs)'));
      });
    }).catch(function (e) {
      if (configured) setStatus('Could not play: ' + e.message);
    });
  }

  function renderResults(items) {
    if (!listEl) return;
    listEl.innerHTML = '';
    items.forEach(function (item) {
      var row = document.createElement('button');
      row.type = 'button';
      row.style.cssText = 'display:block;width:100%;text-align:left;background:none;' +
        'border:none;border-bottom:1px solid var(--border,rgba(255,255,255,.12));' +
        'color:inherit;padding:8px 4px;cursor:pointer;font:inherit';
      row.textContent = (item.type === 'album' ? '▦ ' : '♪ ') +
        item.title + ' — ' + item.artist;
      row.onclick = function () { play(item); };
      listEl.appendChild(row);
    });
  }

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'autumn-music-panel';
    panel.style.cssText = 'position:fixed;right:18px;bottom:110px;width:min(360px,92vw);' +
      'max-height:70vh;overflow:auto;z-index:9999;border-radius:14px;padding:14px;' +
      'background:color-mix(in srgb, var(--panel,#101828) 72%, transparent);' +
      'backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);' +
      'border:1px solid var(--border,rgba(255,255,255,.18));color:var(--text,#fff);' +
      'box-shadow:0 18px 50px rgba(0,0,0,.45);display:none';
    panel.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;cursor:move" id="am-hdr">' +
      '<strong style="flex:1;letter-spacing:1px;font-size:12px">♪ APPLE MUSIC</strong>' +
      '<button type="button" id="am-close" aria-label="Close" style="background:none;border:none;color:inherit;cursor:pointer;font-size:15px">✕</button></div>' +
      '<div style="display:flex;gap:6px;margin:10px 0">' +
      '<input id="am-q" type="text" placeholder="Search songs and albums" ' +
      'style="flex:1;background:rgba(0,0,0,.25);border:1px solid var(--border,rgba(255,255,255,.18));' +
      'border-radius:8px;color:inherit;padding:8px">' +
      '<button type="button" id="am-go" style="border-radius:8px;padding:8px 12px;cursor:pointer">Search</button></div>' +
      '<button type="button" id="am-auth" style="border-radius:999px;padding:7px 14px;cursor:pointer;margin-bottom:8px">Connect Apple Music</button> ' +
      '<a href="https://music.apple.com" target="_blank" rel="noopener" ' +
      'style="color:inherit;opacity:.75;font-size:12px">Open music.apple.com</a>' +
      '<div id="am-status" style="font-size:12px;opacity:.8;margin:6px 0"></div>' +
      '<div id="am-list"></div>' +
      '<div style="display:flex;gap:10px;margin-top:10px">' +
      '<button type="button" id="am-prev">⏮</button>' +
      '<button type="button" id="am-toggle">⏯</button>' +
      '<button type="button" id="am-next">⏭</button></div>';
    document.body.appendChild(panel);
    statusEl = panel.querySelector('#am-status');
    listEl = panel.querySelector('#am-list');
    queryEl = panel.querySelector('#am-q');
    panel.querySelector('#am-close').onclick = close;
    panel.querySelector('#am-auth').onclick = authorize;
    panel.querySelector('#am-go').onclick = function () {
      if (queryEl.value.trim()) search(queryEl.value.trim());
    };
    queryEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && queryEl.value.trim()) search(queryEl.value.trim());
    });
    panel.querySelector('#am-toggle').onclick = function () {
      if (!music) return configure().catch(function () {});
      if (music.isPlaying) music.pause(); else music.play();
    };
    panel.querySelector('#am-next').onclick = function () {
      if (music) music.skipToNextItem();
    };
    panel.querySelector('#am-prev').onclick = function () {
      if (music) music.skipToPreviousItem();
    };
    // Drag by header (themed overlay card, app visible behind).
    var hdr = panel.querySelector('#am-hdr'), drag = null;
    hdr.addEventListener('pointerdown', function (e) {
      var r = panel.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      panel.style.left = r.left + 'px'; panel.style.top = r.top + 'px';
      panel.style.right = 'auto'; panel.style.bottom = 'auto';
      hdr.setPointerCapture(e.pointerId);
    });
    hdr.addEventListener('pointermove', function (e) {
      if (!drag) return;
      panel.style.left = (e.clientX - drag.dx) + 'px';
      panel.style.top = (e.clientY - drag.dy) + 'px';
    });
    hdr.addEventListener('pointerup', function () { drag = null; });
  }

  function open() {
    if (!panel) buildPanel();
    panel.style.display = 'block';
    configure().catch(function () {}); // status line explains setup if gated
  }
  function close() { if (panel) panel.style.display = 'none'; }

  global.AutumnMusic = {
    open: open, close: close, search: search, play: play,
    authorize: authorize,
    status: function () { return status; },
    isConfigured: function () { return configured; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
