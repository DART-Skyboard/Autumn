/* Autumn side-tab layout — vertical edge tabs (ADMIN, AGENTS,
 * AGENTS CHAT, system broadcast, Ash Shard, Mist, A-Star, icon
 * tabs…) were each pinned independently at fixed tops, so they
 * overlapped each other, the chat, and the composer (2027-01-01
 * screenshot). This module discovers every small fixed element
 * hugging the left/right edge, stacks each side in its existing
 * order with a proper margin + gap, keeps the stack between the
 * top HUD and the composer, and re-runs on resize / DOM changes.
 * Panels, modals, composer, and scroll buttons are untouched. */
(function () {
  'use strict';
  var GAP = 10, EDGE = 6, TOP_RESERVE = 76;
  var EXCLUDE = /overlay|modal|panel|toast|input|composer|call-bar|transcript|scroll-to|live-mode|orb/i;

  function isCandidate(el) {
    if (!el || el.nodeType !== 1 || !el.id && !el.className) return false;
    if (EXCLUDE.test(el.id || '')) return false;
    var cs = getComputedStyle(el);
    if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') return false;
    var r = el.getBoundingClientRect();
    if (r.width < 20 || r.width > 64 || r.height < 26 || r.height > innerHeight * 0.6) return false;
    var side = r.left <= 10 ? 'left' : (innerWidth - r.right <= 10 ? 'right' : null);
    if (!side) return false;
    /* a tab, not a bar: taller than wide, or explicitly vertical */
    if (r.height < r.width * 0.9 && cs.writingMode.indexOf('vertical') !== 0) return false;
    return side;
  }

  function collect() {
    var sides = { left: [], right: [] }, seen = [];
    var nodes = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i], side = isCandidate(el);
      if (!side) continue;
      /* skip descendants of an already-claimed tab (icon/label) */
      if (seen.some(function (p) { return p.contains(el); })) continue;
      seen.push(el); sides[side].push(el);
    }
    ['left', 'right'].forEach(function (s) {
      sides[s].sort(function (a, b) {
        return a.getBoundingClientRect().top - b.getBoundingClientRect().top;
      });
    });
    return sides;
  }

  function bottomReserve() {
    var input = document.getElementById('input-area');
    var h = input ? input.getBoundingClientRect().height : 0;
    return Math.max(96, h + 56); /* composer + footer + margin */
  }

  function layoutSide(els, side) {
    if (!els.length) return;
    var avail = innerHeight - TOP_RESERVE - bottomReserve();
    var total = els.reduce(function (a, el) { return a + el.getBoundingClientRect().height; }, 0);
    var gap = els.length > 1
      ? Math.max(4, Math.min(GAP, (avail - total) / (els.length - 1))) : GAP;
    /* centre the stack in the free band when it fits */
    var stackH = total + gap * (els.length - 1);
    var y = TOP_RESERVE + Math.max(0, (avail - stackH) / 2);
    els.forEach(function (el, i) {
      var h = el.getBoundingClientRect().height;
      el.style.top = Math.round(Math.min(y, innerHeight - bottomReserve() - h)) + 'px';
      el.style.bottom = 'auto';
      if (side === 'left') { el.style.left = EDGE + 'px'; el.style.right = 'auto'; }
      else { el.style.right = EDGE + 'px'; el.style.left = 'auto'; }
      el.style.margin = '0';
      el.style.zIndex = String(9450 - i);
      el.classList.add('aut-side-tab');
      y += h + gap;
    });
  }

  var scheduled = false;
  function layout() {
    scheduled = false;
    try {
      var sides = collect();
      layoutSide(sides.left, 'left');
      layoutSide(sides.right, 'right');
    } catch (e) { /* never break the app for tab chrome */ }
  }
  function schedule() {
    if (scheduled) return; scheduled = true;
    requestAnimationFrame(function () { setTimeout(layout, 30); });
  }

  window._autumnSideTabLayout = schedule;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { isCandidate: isCandidate, collect: collect, layoutSide: layoutSide };
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    if (typeof MutationObserver !== 'undefined') {
      var obs = new MutationObserver(schedule);
      var start = function () { if (document.body) obs.observe(document.body, { childList: true }); };
      if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    }
    schedule();
    setTimeout(schedule, 800); setTimeout(schedule, 2500);
  }
})();
