// Per-message COPY/EDIT/RESEND bar removed entirely (user: too huge).
// No standing action bar on chat messages; edit stays programmatic with
// ephemeral CANCEL/SUBMIT only while editing.
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL', n)); };
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

ok(!html.includes('msg-actions'), 'no msg-actions bar markup/CSS');
ok(!html.includes('msg-act-btn'), 'no msg-act-btn buttons/CSS');
ok(!html.includes('userActionBar') && !html.includes('userBar'), 'no action-bar builders');
ok(!/onclick="copyUserMsg/.test(html), 'no COPY button');
ok(!/onclick="editUserMsg/.test(html), 'no EDIT button');
ok(!/onclick="resubmitUserMsg/.test(html), 'no RESEND button');
ok(!html.includes('✎ EDIT') && !html.includes('↺ RESEND'), 'no EDIT/RESEND labels');
ok(html.includes('forgeCopyBlock'), 'forge code copy untouched');
ok(html.includes('window.editUserMsg'), 'editUserMsg retained');
ok(html.includes("editBtns.className = 'msg-edit-btns'"), 'ephemeral edit controls created on edit');
ok(html.includes('✕ CANCEL') && html.includes('↺ SUBMIT'), 'edit cancel/submit present');
ok(html.includes("querySelector('.msg-edit-btns'); if(eb) eb.remove()"), 'edit controls removed on cancel');
ok(html.includes('.msg-edit-send') && html.includes('.msg-edit-cancel'), 'edit button CSS retained');

ok(html.includes("addEventListener('contextmenu'"), 'right-click opens menu');
ok(html.includes('pressTimer=setTimeout') && html.includes('},500)'), 'long-press 500ms opens menu');
for (const label of ['Reply','Resend','Edit','Copy','Select text','Delete'])
  ok(html.includes("'"+label+"'") || html.includes('>'+label+'<'), 'menu item '+label);
ok(html.includes("'> '+l"), 'reply quotes into composer');
ok(html.includes("act==='delete'"), 'delete removes message');
ok(html.includes('selectNodeContents'), 'select text selects range');
console.log(`msg-actions: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
