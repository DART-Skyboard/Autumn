// Side-tab layout: stacking, margins, no overlap, exclusions.
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL', n)); };

global.innerHeight = 800; global.innerWidth = 1200;
const styles = new Map();
function el(id, rect, pos = 'fixed') {
  const e = { id, nodeType: 1, className: '', style: {}, children: [],
    classList: { add(c) { e._cls = c; } },
    contains(o) { return e.children.includes(o); },
    getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }) };
  styles.set(e, { position: pos, display: 'flex', visibility: 'visible', writingMode: 'vertical-rl' });
  return e;
}
global.getComputedStyle = e => styles.get(e);
global.document = { body: null, addEventListener() {}, getElementById: () => null };
global.window = { addEventListener() {} };
global.requestAnimationFrame = f => f();
const m = require('../js/autumn-side-tabs.js');

// right stack: three tabs that originally overlapped
const a = el('aac-tab', { left: 1168, top: 500, width: 32, height: 130 });
const b = el('sysbrd-trigger', { left: 1168, top: 520, width: 32, height: 90 });
const c = el('mist-trigger', { left: 1168, top: 540, width: 32, height: 60 });
m.layoutSide([a, b, c], 'right');
const tops = [a, b, c].map(e => parseInt(e.style.top));
ok(tops[1] >= tops[0] + 130 + 4, 'gap a-b');
ok(tops[2] >= tops[1] + 90 + 4, 'gap b-c');
ok(tops[0] >= 76, 'below top HUD reserve');
ok(tops[2] + 60 <= 800 - 96 + 1, 'above composer reserve');
ok([a, b, c].every(e => e.style.right === '6px' && e.style.margin === '0'), 'edge margin');
ok([a, b, c].every(e => e._cls === 'aut-side-tab'), 'class applied');

// left stack centred, order preserved
const d = el('adm-trigger', { left: 0, top: 180, width: 30, height: 80 });
const e2 = el('as-trigger', { left: 0, top: 700, width: 30, height: 80 });
m.layoutSide([d, e2], 'left');
ok(parseInt(d.style.top) < parseInt(e2.style.top), 'left order');
ok(d.style.left === '6px', 'left margin');

// candidate detection + exclusions
ok(m.isCandidate(el('adm-trigger', { left: 0, top: 100, width: 30, height: 90 })) === 'left', 'left candidate');
ok(m.isCandidate(el('aac-tab', { left: 1168, top: 100, width: 32, height: 120 })) === 'right', 'right candidate');
ok(!m.isCandidate(el('adm-overlay', { left: 0, top: 100, width: 30, height: 90 })), 'overlay excluded');
ok(!m.isCandidate(el('scroll-to-top', { left: 1160, top: 600, width: 36, height: 36 })), 'scroll btn excluded');
ok(!m.isCandidate(el('wide', { left: 0, top: 100, width: 300, height: 90 })), 'wide excluded');
ok(!m.isCandidate(el('mid', { left: 500, top: 100, width: 30, height: 90 })), 'mid-screen excluded');

// wiring
const idx = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
ok(idx.includes('css/autumn-side-tabs.css'), 'css linked');
ok(idx.includes('js/autumn-side-tabs.js'), 'js linked');
const css = fs.readFileSync(path.join(__dirname, '..', 'css/autumn-side-tabs.css'), 'utf8');
ok(css.includes('.aut-side-tab') && css.includes('border-radius'), 'css styles tabs');

console.log(`side-tabs: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
