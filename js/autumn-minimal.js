/* autumn-minimal.js — minimal UI layout pass (presentation layer only).
 *
 * What it does, and only this:
 *  - Groups the existing left-menu controls (.hdr-btns children) under
 *    collapsible category headers by MOVING the existing nodes into
 *    wrapper sections inside the same parent. No control is created
 *    (except the Minimal/Classic toggle), removed, cloned, or rewired:
 *    ids, inline onclick handlers, and addEventListener handlers all
 *    travel with the node.
 *  - Late arrivals are grouped too: CONNECTORS (autumn-connectors.js
 *    inserts after #hdr-key-btn) and ART/PALETTE (autumn-theme-art.js
 *    inserts after #theme-toggle) land inside their category section
 *    because their anchor is already grouped; a MutationObserver on
 *    .hdr-btns catches anything appended directly.
 *  - Classic layout is one click back: unwrapping restores every
 *    control to .hdr-btns in its original order and drops the
 *    body.aut-minimal class (all minimal CSS is scoped to it).
 *  - Preference persists in localStorage 'autumn_minimal_ui'
 *    ('on'/'off', default 'on'); ?classic=1 / ?minimal=0 forces
 *    classic for that load without changing the saved preference.
 *  - Ash Canvas, chat window, BRPN scene, composer and every panel
 *    keep their DOM position; css/autumn-minimal.css only restyles.
 *
 * Failure mode: any error while grouping unwraps to classic and
 * removes the class, so the page is never left half-grouped.
 */
(function (global) {
  'use strict';

  var PREF_KEY = 'autumn_minimal_ui';
  var SECTIONS_KEY = 'autumn_minimal_sections';

  var SECTIONS = [
    { id: 'chat',    label: 'Chat' },
    { id: 'theming', label: 'Theming' },
    { id: 'scene',   label: 'Scene & View' },
    { id: 'tools',   label: 'Tools' },
    { id: 'data',    label: 'Data & Account' },
    { id: 'help',    label: 'Help' },
    { id: 'more',    label: 'More' }
  ];

  /* Control -> category. Ids first (stable), then exact label text,
     then href. Anything unrecognised goes to 'more' — never dropped. */
  var BY_ID = {
    'scrim-toggle': 'theming',        /* FROST backdrop opacity */
    'theme-toggle': 'theming',        /* DAY/NIGHT/SYSTEM */
    'aut-art-btn': 'theming',         /* ART background (theme-art) */
    'aut-palette-btn': 'theming',     /* PALETTE (theme-art) */
    'live-feed-toggle': 'scene',      /* LIVE FEED presence */
    'view-toggle-btn': 'scene',       /* mobile/desktop view */
    'aut-minimal-toggle': 'scene',    /* this layout toggle */
    'hdr-key-btn': 'data',            /* KEYS */
    'autumn-connectors-btn': 'data',  /* CONNECTORS */
    'autumn-admin-console-btn': 'data', /* ADMIN CONSOLE — existing DATA/ASH/MESSAGES console (admin only) */
    'autumn-shell64-console-btn': 'data', /* SHELL64 CONSOLE (admin only) */
    'hdr-gh-login': 'data',           /* LOGIN */
    'hdr-gh-user': 'data'             /* GitHub account */
  };
  var BY_TEXT = {
    'NEW CHAT': 'chat', 'CLEAR': 'chat', 'LIVE': 'chat', 'VOICE': 'chat',
    'FROST': 'theming',
    'TOOLS': 'tools', 'IDE': 'tools', 'NATE': 'tools',
    'DRAFT & DRIP': 'tools', 'WORLD STUDIO': 'tools',
    'KEYS': 'data', 'CONNECTORS': 'data', 'ADMIN CONSOLE': 'data', 'SHELL64 CONSOLE': 'data',
    'EXPORT': 'data',
    'IMPORT': 'data', 'LOGIN': 'data',
    'POLICY': 'help', 'HELP': 'help'
  };

  function normText(s) {
    return String(s || '')
      .replace(/[^A-Za-z0-9& ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  }

  /* Pure: {id, text, href} -> section id. Exported for tests. */
  function categorize(info) {
    info = info || {};
    if (info.id && BY_ID[info.id]) return BY_ID[info.id];
    var text = normText(info.text);
    if (BY_TEXT[text]) return BY_TEXT[text];
    /* FROST pill text is "80% FROST"; theme pill is e.g. "DAY". */
    if (/\bFROST\b/.test(text)) return 'theming';
    var href = String(info.href || '');
    if (/amp\.html|worldstudio\.html/.test(href)) return 'tools';
    if (/autumn-help\.html|autumn-privacy\.html/.test(href)) return 'help';
    return 'more';
  }

  function infoOf(node) {
    return {
      id: node.id || '',
      text: node.textContent || '',
      href: (node.getAttribute && node.getAttribute('href')) || ''
    };
  }

  /* ── browser side ─────────────────────────────────────────────── */
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = { categorize: categorize, SECTIONS: SECTIONS, BY_ID: BY_ID, BY_TEXT: BY_TEXT };
    }
    return;
  }

  var state = {
    on: false,
    bar: null,            /* .hdr-btns */
    wrappers: {},         /* section id -> {root, body, head} */
    originalOrder: null,  /* controls as first seen, for exact restore */
    observer: null,
    moving: false,        /* re-entrancy guard for our own moves */
    toggleBtn: null
  };

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function forcedClassic() {
    try {
      var q = new URLSearchParams(global.location.search);
      return q.get('classic') === '1' || q.get('minimal') === '0';
    } catch (e) { return false; }
  }

  function collapsedSections() {
    try { return JSON.parse(lsGet(SECTIONS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function isControl(node) {
    return node && node.nodeType === 1 &&
      node.tagName !== 'SCRIPT' && node.tagName !== 'STYLE' &&
      !(node.classList && node.classList.contains('aut-min-section'));
  }

  function ensureToggle() {
    if (state.toggleBtn && document.contains(state.toggleBtn)) return state.toggleBtn;
    var b = document.createElement('button');
    b.type = 'button';
    b.id = 'aut-minimal-toggle';
    b.className = 'hdr-btn aut-min-toggle';
    b.title = 'Switch between the minimal and classic layout';
    b.addEventListener('click', function () { setMinimal(!state.on, true); });
    state.toggleBtn = b;
    return b;
  }

  function paintToggle() {
    if (!state.toggleBtn) return;
    state.toggleBtn.textContent = state.on ? '◈ CLASSIC' : '◈ MINIMAL';
    state.toggleBtn.setAttribute('aria-pressed', state.on ? 'true' : 'false');
  }

  function buildWrapper(section) {
    var root = document.createElement('div');
    root.className = 'aut-min-section';
    root.setAttribute('data-aut-min-section', section.id);
    var head = document.createElement('button');
    head.type = 'button';
    head.className = 'aut-min-head';
    head.innerHTML = '<span class="aut-min-head-label"></span><span class="aut-min-chev" aria-hidden="true">▾</span>';
    head.querySelector('.aut-min-head-label').textContent = section.label;
    var body = document.createElement('div');
    body.className = 'aut-min-body';
    var collapsed = !!collapsedSections()[section.id];
    root.classList.toggle('aut-min-collapsed', collapsed);
    head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    head.addEventListener('click', function () {
      var now = root.classList.toggle('aut-min-collapsed');
      head.setAttribute('aria-expanded', now ? 'false' : 'true');
      var saved = collapsedSections();
      if (now) saved[section.id] = 1; else delete saved[section.id];
      lsSet(SECTIONS_KEY, JSON.stringify(saved));
    });
    root.appendChild(head);
    root.appendChild(body);
    return { root: root, head: head, body: body };
  }

  function refreshEmpty() {
    SECTIONS.forEach(function (s) {
      var w = state.wrappers[s.id];
      if (w) w.root.hidden = w.body.children.length === 0;
    });
  }

  function groupNode(node) {
    var w = state.wrappers[categorize(infoOf(node))];
    if (w && node.parentNode !== w.body) w.body.appendChild(node);
  }

  function group() {
    var bar = state.bar;
    if (!state.originalOrder) {
      state.originalOrder = Array.prototype.filter.call(bar.children, isControl);
    }
    state.moving = true;
    try {
      SECTIONS.forEach(function (s) {
        if (!state.wrappers[s.id]) state.wrappers[s.id] = buildWrapper(s);
        bar.appendChild(state.wrappers[s.id].root);
      });
      /* Move every current direct-child control into its section.
         Snapshot first: appendChild mutates bar.children. */
      Array.prototype.filter.call(bar.children, isControl).forEach(groupNode);
      if (!document.contains(state.toggleBtn)) groupNode(ensureToggle());
      refreshEmpty();
    } finally {
      state.moving = false;
    }
  }

  function ungroup() {
    var bar = state.bar;
    state.moving = true;
    try {
      var ordered = [];
      function pushOnce(n) { if (n && ordered.indexOf(n) === -1) ordered.push(n); }
      (state.originalOrder || []).forEach(pushOnce);
      /* Late arrivals (CONNECTORS/ART/PALETTE/toggle) keep section order. */
      SECTIONS.forEach(function (s) {
        var w = state.wrappers[s.id];
        if (!w) return;
        Array.prototype.forEach.call(w.body.children, pushOnce);
      });
      ordered.forEach(function (n) { if (n !== state.toggleBtn) bar.appendChild(n); });
      SECTIONS.forEach(function (s) {
        var w = state.wrappers[s.id];
        if (w && w.root.parentNode) w.root.parentNode.removeChild(w.root);
      });
      state.wrappers = {};
      /* Toggle stays reachable in classic so minimal is one click back. */
      bar.appendChild(ensureToggle());
    } finally {
      state.moving = false;
    }
  }

  function watch() {
    if (state.observer || typeof MutationObserver === 'undefined') return;
    state.observer = new MutationObserver(function (records) {
      if (state.moving || !state.on) return;
      var added = [];
      records.forEach(function (r) {
        Array.prototype.forEach.call(r.addedNodes, function (n) {
          if (isControl(n) && n.parentNode === state.bar) added.push(n);
        });
      });
      if (!added.length) return;
      state.moving = true;
      try { added.forEach(groupNode); refreshEmpty(); }
      finally { state.moving = false; }
    });
    state.observer.observe(state.bar, { childList: true });
  }

  function setMinimal(on, persist) {
    if (!state.bar) return;
    try {
      if (on) {
        group();
        document.body.classList.add('aut-minimal');
        watch();
      } else {
        ungroup();
        document.body.classList.remove('aut-minimal');
      }
      state.on = !!on;
    } catch (e) {
      /* Never leave the menu half-grouped. */
      try { ungroup(); } catch (e2) {}
      document.body.classList.remove('aut-minimal');
      state.on = false;
    }
    paintToggle();
    if (persist) lsSet(PREF_KEY, state.on ? 'on' : 'off');
    try { global.dispatchEvent(new Event('resize')); } catch (e) {}
  }

  function init() {
    var bar = document.querySelector('.hdr-btns');
    if (!bar) return; /* no menu bar: leave the page exactly as-is */
    state.bar = bar;
    ensureToggle();
    var pref = lsGet(PREF_KEY);
    setMinimal(!forcedClassic() && pref !== 'off', false);
    /* Dynamic buttons may mount after us and anchor on grouped nodes
       (already correct) or append to the bar (observer groups them).
       One delayed sweep covers pollers that beat the observer. */
    setTimeout(function () { if (state.on) { try { group(); } catch (e) {} } }, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.AutumnMinimal = {
    setMinimal: function (on) { setMinimal(!!on, true); },
    isOn: function () { return state.on; },
    categorize: categorize,
    SECTIONS: SECTIONS
  };
})(typeof window !== 'undefined' ? window : this);
