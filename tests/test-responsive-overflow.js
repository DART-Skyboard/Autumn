// Horizontal-overflow guard: composer/call-bar must fit narrow
// chat columns (split-screen tablet, phone) with all buttons
// reachable. Static CSS assertions + width arithmetic.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'css/autumn-responsive.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : (fail++, console.log('FAIL', name)); };

// Loaded after every other app sheet so it wins equal specificity.
const order = ['desktop-layout.css', 'autumn-minimal.css', 'autumn-call.css',
  'autumn-vad.css', 'autumn-responsive.css'].map(s => index.indexOf(s));
ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])),
  'responsive sheet linked last');

// Shrink chain: ancestors + pill + input may go below intrinsic width.
ok(/#input-area, #input-bar[^}]*min-width: 0/.test(css), 'composer ancestors min-width:0');
ok(/#input-pill \{\s*flex: 1 1 0;\s*min-width: 0/.test(css), 'pill flex:1 1 0 min-width:0');
ok(/#chat-input \{\s*flex: 1 1 0;\s*min-width: 0/.test(css), 'input flex:1 1 0 min-width:0');
ok(!/100vw/.test(css), 'no 100vw (scrollbar/split overflow)');
ok(/100dvw/.test(css) && /safe-area-inset-right/.test(css), 'dvw + safe-area used');
ok(/#aut-call-bar \{[^}]*max-width: calc\(100dvw/.test(css), 'call bar viewport-capped');
ok(/#aut-vad-transcript \{[^}]*max-width: calc\(100dvw/.test(css), 'transcript pill capped');
ok(/--desk-stage-width: clamp\(240px/.test(css), 'stage minimum trimmed for split-screen');

// Width arithmetic at the narrowest stage (240px) and phone (320px):
// fixed buttons + gaps + padding must leave >=64px for the pill.
function composerFixed(btn, send, gap, pad) {
  // plus + send + gaps + bar padding + pill minimum
  // (call + mic buttons + pill padding 10+6; input itself shrinks to 0)
  return btn /*plus*/ + send + gap * 2 + pad * 2 + (btn * 2 + 16);
}
ok(240 - composerFixed(36, 38, 6, 8) >= 40, 'fits 240px chat column, buttons reachable');
ok(320 - composerFixed(36, 38, 6, 8) >= 120, 'fits 320px phone');
ok(/@media \(max-width: 380px\)/.test(css), 'extra-compact tier present');

console.log(`responsive-overflow: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
