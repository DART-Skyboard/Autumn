// Chat message action buttons (COPY/EDIT/RESEND + edit CANCEL/SUBMIT):
// bold/bright labels, strong outlines, legible over Coral glass, states, touch size.
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL', n)); };
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const css = html.slice(html.indexOf('.msg-actions{'), html.indexOf('.msg-lbl{'));

// all three buttons present in every action-bar builder
for (const label of ['⬡ COPY', '✎ EDIT', '↺ RESEND'])
  ok(html.split(label).length - 1 >= 3, label + ' in all bars');
ok(html.includes('✕ CANCEL') && html.includes('↺ SUBMIT'), 'edit cancel/submit present');
ok(!/msg-act-btn" style=/.test(html), 'no faint inline styles on action buttons');
ok(html.includes('msg-act-btn cancel'), 'cancel uses danger class styling');

// visibility: not hover-only (touch users must see them)
ok(/\.msg-actions\{[^}]*opacity:\.95/.test(css), 'actions visible without hover');
ok(css.includes('.msg-actions:focus-within'), 'focus-within full opacity');

// bold + bright + size
ok(/\.msg-act-btn\{[^}]*font-weight:800/.test(css), 'bold label');
ok(/\.msg-act-btn\{[^}]*font-size:10px/.test(css), 'legible 10px label (was .32rem)');
ok(/\.msg-act-btn\{[^}]*min-height:36px/.test(css), 'min touch height 36px');
ok(/\.msg-act-btn\{[^}]*min-width:44px/.test(css), 'min touch width 44px');
ok(/@media \(pointer:coarse\)\{\.msg-act-btn\{min-height:40px/.test(css), 'coarse pointer 40px');
ok(/\.msg-act-btn\{[^}]*border:1\.5px solid/.test(css), 'strong 1.5px outline');
ok(/\.msg-act-btn\{[^}]*text-shadow:/.test(css), 'label shadow for glass legibility');
ok(/\.msg-act-btn\{[^}]*rgba\(2,10,20/.test(css), 'dark glass backing over Coral');

// theme-aware via --cyan/--red, not hardcoded blue
ok((css.match(/var\(--cyan/g) || []).length >= 6, 'theme accent var used');
ok(css.includes('var(--red'), 'danger uses theme red');
ok(!css.includes('rgba(0,200,255,.5)'), 'old faint label colour gone');

// states
ok(css.includes('.msg-act-btn:hover'), 'hover state');
ok(/\.msg-act-btn:focus-visible\{outline:2px solid #fff/.test(css), 'focus-visible ring');
ok(/\.msg-act-btn:active\{transform:scale\(\.96\)/.test(css), 'tap/active state');
ok(css.includes('.msg-act-btn.copied'), 'copied state');
ok(css.includes('prefers-reduced-motion'), 'reduced motion respected');
ok(css.includes('-webkit-tap-highlight-color:transparent'), 'tap highlight handled');

// edit-mode send/cancel share treatment
ok(/\.msg-edit-send,\.msg-edit-cancel\{[^}]*font-weight:800/.test(css), 'edit buttons bold');
ok(/\.msg-edit-send,\.msg-edit-cancel\{[^}]*min-height:36px/.test(css), 'edit buttons touch size');

console.log(`msg-actions: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
