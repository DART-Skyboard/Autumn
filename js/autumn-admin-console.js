/* Shell64 Console + Admin Console wiring.
 *
 * The user's REAL Admin Console is the existing drawer in index.html:
 * DATA / ASH / MESSAGES (inbox for user feedback) / LIVE FEED /
 * AGENTS. ⚙ ADMIN CONSOLE buttons (profile menu + Data & Account)
 * toggle THAT console directly. Signed in as dartsolarpunk =
 * administrator, always enabled; no Enable/Disable toggle exists. This module's newer
 * journal/shell64 status+commands live as the SHELL64 tab inside
 * that console, and as a secondary, clearly-labeled ◈ SHELL64
 * CONSOLE panel (window._autOpenShell64Console).
 *
 * Admin-only: dartsolarpunk (window._autAdminAllowed when present).
 * Off-switch: window.AUTUMN_ADMIN_CONSOLE = false before load.
 */
(function (global) {
  'use strict';

  var ADMIN_USERNAME = 'dartsolarpunk';
  var LOG_MAX = 200;
  var logLines = [];

  function isAdmin() {
    if (global && typeof global._autAdminAllowed === 'function') {
      try { return !!global._autAdminAllowed(); } catch (e) { /* fall */ }
    }
    var auth = (global && global._ghAuth) || {};
    if (auth.loggedIn && auth.username === ADMIN_USERNAME) return true;
    var conn = global && global.AutumnConnectors;
    if (conn && typeof conn.isAdmin === 'function') {
      try { return !!conn.isAdmin(); } catch (e) { return false; }
    }
    return false;
  }

  function log(kind, text) {
    var line = { ts: new Date().toISOString(), kind: kind || 'info',
                 text: String(text == null ? '' : text) };
    logLines.push(line);
    if (logLines.length > LOG_MAX) logLines.splice(0, logLines.length - LOG_MAX);
    renderLog();
    return line;
  }

  function safe(fn, fallback) {
    try { var v = fn(); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }

  /* Pure-ish status snapshot; every source optional so the console
   * still opens if a module failed to load. */
  function collectStatus(g) {
    g = g || global || {};
    var learn = safe(function () {
      return g.Shell64Learn && g.Shell64Learn.status();
    }, null);
    var journal = safe(function () {
      return g.AutumnJournal && g.AutumnJournal.status();
    }, null);
    var conn = g.AutumnConnectors || {};
    var ergo = safe(function () {
      return conn.ergoStatus && conn.ergoStatus();
    }, null);
    var nativeSt = safe(function () {
      return conn.nativeStatus && conn.nativeStatus();
    }, null);
    var hf = safe(function () {
      return conn.hfStatus && conn.hfStatus();
    }, null);
    return {
      admin: isAdmin(),
      adminEnabled: isAdmin(), /* identity: dartsolarpunk = always on */
      user: safe(function () {
        return (g._ghAuth && g._ghAuth.username) || null;
      }, null),
      journal: journal ? {
        entries: journal.entries, unsynced: journal.unsynced,
        states: journal.states, promoted: journal.promoted,
        divergence: journal.divergence
      } : null,
      shell64: learn ? {
        enabled: learn.enabled,
        learnedStates: learn.learnedStates,
        learnedChunks: learn.learnedChunks,
        seedStates: learn.seedStates,
        adapters: learn.adapters
      } : null,
      native: nativeSt ? {
        seeded: nativeSt.seeded,
        learnedStates: nativeSt.learnedStates,
        status: nativeSt.status
      } : null,
      ergo: ergo ? {
        connected: ergo.connected, state: ergo.state,
        shards: (ergo.shards_done != null && ergo.shards_total != null)
          ? ergo.shards_done + '/' + ergo.shards_total : null,
        status: ergo.status
      } : null,
      huggingFace: hf ? {
        signedIn: !!(hf.signedIn || hf.username || hf.connected),
        username: hf.username || null
      } : null
    };
  }

  function formatStatus(s) {
    s = s || collectStatus();
    var lines = [];
    lines.push('user: ' + (s.user || '(signed out)') +
      ' · admin: ' + (s.admin ? 'yes' : 'no') +
      ' · admin enabled: ' + (s.adminEnabled ? 'yes' : 'no'));
    lines.push(s.journal
      ? 'journal (leatr-ash): ' + s.journal.entries + ' entries, ' +
        s.journal.unsynced + ' unsynced, ' + s.journal.states +
        ' states, ' + s.journal.promoted + ' promoted' +
        (s.journal.divergence
          ? ', divergence ' + JSON.stringify(s.journal.divergence) : '')
      : 'journal: module not loaded');
    lines.push(s.shell64
      ? 'shell64 native index: ' + s.shell64.learnedStates +
        ' learned states in ' + s.shell64.learnedChunks +
        ' chunks, seed ' + s.shell64.seedStates + ' states, learning ' +
        (s.shell64.enabled ? 'on' : 'off')
      : 'shell64: learn module not loaded');
    if (s.native) lines.push('native seed: ' + s.native.status);
    lines.push(s.ergo
      ? 'ergo connector: ' + s.ergo.status +
        (s.ergo.shards ? ' (' + s.ergo.shards + ' shards)' : '')
      : 'ergo connector: not loaded');
    if (s.huggingFace) {
      lines.push('hugging face: ' + (s.huggingFace.signedIn
        ? 'signed in' + (s.huggingFace.username
            ? ' as ' + s.huggingFace.username : '')
        : 'not signed in'));
    }
    return lines.join('\n');
  }

  var HELP = [
    'status — journal / shell64 / learned / connectors snapshot',
    'shell64 learn status|sync|assemble',
    'grammar correct|check|allocate <text> · grammar spell <word>',
    'journal status|optimize|reflect|sync|divergence',
    'native status|build|assemble',
    'ergo status · connectors',
    'conflicts — doc conflicts C1–C10 awaiting rulings (docs/DOC_CONFLICTS_RULINGS.md)',
    'debug on|off|log — behind-the-scenes detail in chat replies (default off)',
    'drawer — open the Admin Console (DATA/ASH/MESSAGES/LIVE FEED/AGENTS)',
    'clear — clear log · close — close console · help'
  ].join('\n');

  function stringifyResult(r) {
    if (r == null) return '(no result)';
    if (typeof r === 'string') return r;
    if (r.message && r.ok !== undefined) {
      return (r.ok ? 'ok: ' : 'error: ') + r.message +
        (r.result !== undefined
          ? '\n' + safeJson(r.result) : '');
    }
    return safeJson(r);
  }
  function safeJson(v) {
    try {
      var s = JSON.stringify(v, null, 1);
      return s && s.length > 4000 ? s.slice(0, 4000) + '\n…' : s;
    } catch (e) { return String(v); }
  }

  /* Run one console command. Returns a Promise<string> for the log.
   * Delegates to AutumnRequests for shell64/grammar so admin gating
   * and learning hooks stay in one place. */
  function runCommand(raw, g) {
    g = g || global || {};
    var cmd = String(raw || '').trim();
    var lower = cmd.toLowerCase().replace(/\s+/g, ' ');
    if (!cmd) return Promise.resolve('');
    if (!isAdmin()) {
      return Promise.resolve('Admin-only: sign in as ' +
        ADMIN_USERNAME + ' to use the console.');
    }
    var done = function (text) { log('out', text); return text; };
    try {
      if (lower === 'help' || lower === '?') return Promise.resolve(done(HELP));
      if (lower === 'status') {
        return Promise.resolve(done(formatStatus(collectStatus(g))));
      }
      if (lower === 'clear') {
        logLines.length = 0; renderLog();
        return Promise.resolve('');
      }
      if (lower === 'close' || lower === 'exit') {
        closeConsole();
        return Promise.resolve('');
      }
      if (lower === 'drawer' || lower === 'admin drawer') {
        openDrawer(g);
        return Promise.resolve(done('Admin drawer opened ' +
          '(DATA / ASH / MESSAGES / LIVE FEED / AGENTS).'));
      }
      if (lower.indexOf('journal') === 0) {
        var j = g.AutumnJournal;
        if (!j) return Promise.resolve(done('Journal module not loaded.'));
        var sub = lower.slice('journal'.length).trim() || 'status';
        if (sub === 'status') {
          return Promise.resolve(done('journal: ' +
            safeJson(j.status())));
        }
        if (sub === 'optimize' || sub === 'reflect' ||
            sub === 'divergence') {
          return Promise.resolve(j[sub]()).then(function (r) {
            return done('journal ' + sub + ': ' + stringifyResult(r));
          });
        }
        if (sub === 'sync') {
          return Promise.resolve(j.syncToGitHub()).then(function (r) {
            return done('journal sync: ' + stringifyResult(r));
          });
        }
        return Promise.resolve(done(
          'Usage: journal status|optimize|reflect|sync|divergence'));
      }
      if (lower.indexOf('debug') === 0) {
        var dc = g.AutumnConnectors || {};
        var dsub = lower.slice('debug'.length).trim() || 'log';
        if ((dsub === 'on' || dsub === 'off') &&
            dc.setDebugDetailsEnabled) {
          return Promise.resolve(done('debug details in chat: ' +
            (dc.setDebugDetailsEnabled(dsub === 'on') ? 'on' : 'off')));
        }
        if (dsub === 'log' && dc.debugLog) {
          var entries = dc.debugLog();
          return Promise.resolve(done(entries.length
            ? entries.map(function (e) {
                return e.ts + ' ' + e.prompt + '\n' + e.details;
              }).join('\n---\n')
            : 'debug log empty'));
        }
        return Promise.resolve(done('Usage: debug on|off|log'));
      }
      if (lower === 'conflicts' || lower === 'rulings' ||
          lower === 'doc conflicts') {
        var cc = g.AutumnConnectors || {};
        if (cc.docConflicts) {
          return Promise.resolve(done(cc.docConflicts().map(
            function (c) {
              return c.id + ' [' + c.ruling + '] ' + c.title +
                ' — operative: ' + c.operative;
            }).join('\n')));
        }
        return Promise.resolve(done(
          'Connectors module not loaded; see ' +
          'docs/DOC_CONFLICTS_RULINGS.md.'));
      }
      if (lower === 'ergo status' || lower === 'connectors') {
        var conn = g.AutumnConnectors || {};
        var parts = [];
        if (conn.ergoStatus) parts.push('ergo: ' + safeJson(conn.ergoStatus()));
        if (conn.list) parts.push('connectors: ' + safeJson(conn.list()));
        return Promise.resolve(done(parts.join('\n') ||
          'Connectors module not loaded.'));
      }
      if (lower.indexOf('native') === 0) {
        var c2 = g.AutumnConnectors || {};
        var nsub = lower.slice('native'.length).trim() || 'status';
        if (nsub === 'status' && c2.nativeStatus) {
          return Promise.resolve(done('native: ' +
            safeJson(c2.nativeStatus())));
        }
        if ((nsub === 'build' || nsub === 'assemble') &&
            c2[nsub + 'Native']) {
          return Promise.resolve(c2[nsub + 'Native']())
            .then(function (r) {
              return done('native ' + nsub + ': ' + stringifyResult(r));
            });
        }
        return Promise.resolve(done(
          'Usage: native status|build|assemble'));
      }
      /* shell64 learn … / grammar … / anything else AutumnRequests
       * knows (help, requests list, …). */
      var req = g.AutumnRequests;
      if (req && typeof req.request === 'function') {
        return Promise.resolve(req.request(cmd)).then(function (r) {
          return done(stringifyResult(r));
        });
      }
      return Promise.resolve(done(
        'Unknown command. Try "help".'));
    } catch (e) {
      return Promise.resolve(done('error: ' +
        String((e && e.message) || e)));
    }
  }

  function openDrawer(g) {
    g = g || global || {};
    if (!isAdmin()) return false;
    /* Administration is identity-based and always enabled for
       dartsolarpunk — nothing to enable, no toggle state. */
    if (typeof g._autOpenAdminDrawer === 'function') {
      g._autOpenAdminDrawer();
      return true;
    }
    return false;
  }

  function adminConsoleOpen(g) {
    g = g || global || {};
    if (typeof g._autAdminConsoleOpen === 'function') {
      try { return !!g._autAdminConsoleOpen(); } catch (e) { /* fall */ }
    }
    if (typeof document !== 'undefined') {
      var ov = document.getElementById('adm-overlay');
      return !!(ov && ov.classList.contains('adm-open'));
    }
    return false;
  }

  /* ⚙ ADMIN CONSOLE: toggle the existing DATA/ASH/MESSAGES/LIVE
   * FEED/AGENTS console (with its inbox). */
  function toggleAdminConsole(g) {
    g = g || global || {};
    if (!isAdmin()) {
      if (g && typeof g._toast === 'function') {
        g._toast('Admin Console is admin-only (' + ADMIN_USERNAME + ').');
      }
      return false;
    }
    if (adminConsoleOpen(g)) {
      if (typeof g._autCloseAdminDrawer === 'function') {
        g._autCloseAdminDrawer();
      }
      return false;
    }
    return openDrawer(g);
  }

  /* ---------------- panel UI (browser only) ---------------- */

  var panel = null;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function clampPanel() {
    if (!panel || panel.hidden) return;
    var w = panel.offsetWidth, h = panel.offsetHeight;
    if (!w || !h) return;
    var r = panel.getBoundingClientRect();
    var gap = 8;
    var maxX = Math.max(gap, window.innerWidth - w - gap);
    var maxY = Math.max(gap, window.innerHeight - h - gap);
    var nx = Math.max(gap, Math.min(r.left, maxX));
    var ny = Math.max(gap, Math.min(r.top, maxY));
    panel.style.left = nx + 'px';
    panel.style.top = ny + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.transform = 'none';
  }

  function renderStatus() {
    if (!panel) return;
    var box = panel.querySelector('.aut-admcon-status');
    if (box) box.textContent = formatStatus(collectStatus());
  }

  function renderLog() {
    if (!panel || typeof document === 'undefined') return;
    var box = panel.querySelector('.aut-admcon-log');
    if (!box) return;
    box.textContent = logLines.map(function (l) {
      return (l.kind === 'cmd' ? '› ' : '') + l.text;
    }).join('\n');
    box.scrollTop = box.scrollHeight;
  }

  function buildPanel() {
    panel = el('section', 'aut-admcon');
    panel.id = 'autumn-shell64-console';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Shell64 Console');
    panel.hidden = true;

    var hdr = el('div', 'aut-admcon-hdr');
    hdr.appendChild(el('span', 'aut-admcon-grip', '⠿'));
    hdr.appendChild(el('span', 'aut-admcon-title', '◈ SHELL64 CONSOLE'));
    var drawerBtn = el('button', 'aut-admcon-btn', 'Admin drawer');
    drawerBtn.type = 'button';
    drawerBtn.title = 'DATA / ASH / MESSAGES / LIVE FEED / AGENTS';
    drawerBtn.addEventListener('click', function () {
      openDrawer(global);
      log('out', 'Admin drawer opened.');
    });
    hdr.appendChild(drawerBtn);
    var refreshBtn = el('button', 'aut-admcon-btn', '↻');
    refreshBtn.type = 'button';
    refreshBtn.title = 'Refresh status';
    refreshBtn.addEventListener('click', renderStatus);
    hdr.appendChild(refreshBtn);
    var closeBtn = el('button', 'aut-admcon-btn aut-admcon-close', '✕');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close Shell64 Console');
    closeBtn.addEventListener('click', closeConsole);
    hdr.appendChild(closeBtn);
    panel.appendChild(hdr);

    panel.appendChild(el('pre', 'aut-admcon-status'));

    var quick = el('div', 'aut-admcon-quick');
    ['status', 'shell64 learn status', 'shell64 learn sync',
     'shell64 learn assemble', 'journal optimize', 'journal sync',
     'grammar correct ', 'help'].forEach(function (cmd) {
      var b = el('button', 'aut-admcon-chip', cmd.trim());
      b.type = 'button';
      b.addEventListener('click', function () {
        if (/ $/.test(cmd)) {
          var input = panel.querySelector('.aut-admcon-input');
          if (input) { input.value = cmd; input.focus(); }
          return;
        }
        submit(cmd);
      });
      quick.appendChild(b);
    });
    panel.appendChild(quick);

    panel.appendChild(el('pre', 'aut-admcon-log'));

    var form = el('div', 'aut-admcon-form');
    var input = el('input', 'aut-admcon-input');
    input.type = 'text';
    input.placeholder = 'command — try "help"';
    input.setAttribute('aria-label', 'Admin console command');
    input.autocomplete = 'off';
    input.spellcheck = false;
    var runBtn = el('button', 'aut-admcon-btn aut-admcon-run', 'Run');
    runBtn.type = 'button';
    var go = function () {
      var v = input.value;
      input.value = '';
      submit(v);
    };
    runBtn.addEventListener('click', go);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); go(); }
      if (ev.key === 'Escape') closeConsole();
    });
    form.appendChild(input);
    form.appendChild(runBtn);
    panel.appendChild(form);

    document.body.appendChild(panel);
    bindDrag(hdr);
    window.addEventListener('resize', clampPanel);
    return panel;
  }

  function submit(cmd) {
    cmd = String(cmd || '').trim();
    if (!cmd) return Promise.resolve('');
    log('cmd', cmd);
    return runCommand(cmd).then(function () { renderStatus(); });
  }

  function bindDrag(hdr) {
    var startX, startY, origX, origY, dragging = false;
    hdr.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest && ev.target.closest('button')) return;
      var r = panel.getBoundingClientRect();
      startX = ev.clientX; startY = ev.clientY;
      origX = r.left; origY = r.top; dragging = true;
      hdr.classList.add('dragging');
      if (hdr.setPointerCapture) {
        try { hdr.setPointerCapture(ev.pointerId); } catch (e) {}
      }
    });
    hdr.addEventListener('pointermove', function (ev) {
      if (!dragging) return;
      panel.style.left = (origX + ev.clientX - startX) + 'px';
      panel.style.top = (origY + ev.clientY - startY) + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.transform = 'none';
      clampPanel();
    });
    var end = function () {
      dragging = false;
      hdr.classList.remove('dragging');
      try {
        var r = panel.getBoundingClientRect();
        localStorage.setItem('autumn.adminConsole.pos',
          JSON.stringify({ x: r.left, y: r.top }));
      } catch (e) { /* private mode */ }
    };
    hdr.addEventListener('pointerup', end);
    hdr.addEventListener('pointercancel', end);
  }

  function openShell64Console() {
    if (typeof document === 'undefined') return false;
    if (!isAdmin()) {
      if (global && typeof global._toast === 'function') {
        global._toast('Shell64 Console is admin-only (' +
          ADMIN_USERNAME + ').');
      }
      return false;
    }
    if (!panel) buildPanel();
    panel.hidden = false;
    try {
      var pos = JSON.parse(
        localStorage.getItem('autumn.adminConsole.pos') || 'null');
      if (pos && isFinite(pos.x) && isFinite(pos.y)) {
        panel.style.left = pos.x + 'px';
        panel.style.top = pos.y + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        panel.style.transform = 'none';
      }
    } catch (e) { /* ignore */ }
    renderStatus();
    renderLog();
    if (!logLines.length) {
      log('out', 'Shell64 Console — journal + shell64, double-redundant.\n' +
        formatStatus(collectStatus()) + '\nType "help" for commands.');
    }
    requestAnimationFrame(clampPanel);
    var input = panel.querySelector('.aut-admcon-input');
    if (input) input.focus();
    return true;
  }

  function closeConsole() {
    if (panel) panel.hidden = true;
  }

  /* Data & Account menu buttons, beside CONNECTORS. Admin-only:
   * hidden until signed in as admin; auth state polled because
   * login/logout happen without a reload. ⚙ ADMIN CONSOLE opens
   * the existing console; ◈ SHELL64 CONSOLE is the secondary panel. */
  function mountButton() {
    if (typeof document === 'undefined' || !document.body) return false;
    var anchor = document.getElementById('autumn-connectors-btn') ||
      document.getElementById('hdr-key-btn');
    if (!anchor || !anchor.parentNode) return false;
    var btn = document.getElementById('autumn-admin-console-btn');
    if (!btn) {
      btn = el('button', '', '⚙ ADMIN CONSOLE');
      btn.type = 'button';
      btn.id = 'autumn-admin-console-btn';
      btn.title = 'Admin Console — DATA / ASH / MESSAGES inbox / LIVE FEED / AGENTS';
      if (anchor.className) btn.className = anchor.className;
      btn.addEventListener('click', function () { toggleAdminConsole(); });
      anchor.parentNode.insertBefore(btn, anchor.nextSibling);
    }
    var sbtn = document.getElementById('autumn-shell64-console-btn');
    if (!sbtn) {
      sbtn = el('button', '', '◈ SHELL64 CONSOLE');
      sbtn.type = 'button';
      sbtn.id = 'autumn-shell64-console-btn';
      sbtn.title = 'Shell64 Console — journal, shell64, connectors, commands';
      if (anchor.className) sbtn.className = anchor.className;
      sbtn.addEventListener('click', openShell64Console);
      btn.parentNode.insertBefore(sbtn, btn.nextSibling);
    }
    var show = isAdmin() ? '' : 'none';
    btn.style.display = show;
    sbtn.style.display = show;
    return true;
  }

  function install() {
    if (typeof document === 'undefined') return false;
    if (global && global.AUTUMN_ADMIN_CONSOLE === false) return false;
    global._autToggleAdminConsole = toggleAdminConsole;
    global._autOpenAdminConsole = toggleAdminConsole;
    global._autOpenShell64Console = openShell64Console;
    global._autCloseShell64Console = closeConsole;
    var tries = 0;
    var timer = setInterval(function () {
      mountButton();
      if (++tries > 120) {
        clearInterval(timer);
        /* Keep watching auth at a slow cadence after mount. */
        setInterval(mountButton, 4000);
      }
    }, 500);
    mountButton();
    return true;
  }

  var api = {
    isAdmin: isAdmin,
    collectStatus: collectStatus,
    formatStatus: formatStatus,
    runCommand: runCommand,
    open: toggleAdminConsole,
    toggleAdminConsole: toggleAdminConsole,
    adminConsoleOpen: adminConsoleOpen,
    openShell64Console: openShell64Console,
    close: closeConsole,
    openDrawer: openDrawer,
    mountButton: mountButton,
    install: install,
    logLines: function () { return logLines.slice(); },
    HELP: HELP
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.AutumnAdminConsole = api;
    if (typeof document !== 'undefined') install();
  }
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
