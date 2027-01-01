/* Profile menu — theme glass, size, anchoring, per-role items.
 * Extracts window._ghShowUserMenu from index.html and runs it against
 * a fake DOM for guest / signed-in / admin states.
 * Run: node tests/test-profile-menu.js */
'use strict';
const fs = require('fs');
const path = require('path');
const root = fs.existsSync(path.join(__dirname, '..', 'index.html'))
  ? path.join(__dirname, '..') : __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log('FAIL:', n); } };

const start = html.indexOf('window._ghShowUserMenu = function(e) {');
const end = html.indexOf('// COLFURMINE', start);
ok(start > 0 && end > start, 'profile menu builder found');
const src = html.slice(start, end);

/* static: styling / size / anchoring */
ok(!src.includes('rgba(4,12,22'), 'dark navy background gone');
ok(src.includes('var(--aut-ui-surface-fill'), 'theme glass surface var');
ok(src.includes('rgba(0,255,204,.18)') && src.includes('rgba(255,140,60,.20)'),
   'teal→coral guest fallback gradient');
ok(src.includes('backdrop-filter:blur(var(--aut-ui-blur,18px))'), 'glass blur');
ok(src.includes('width:min(320px,calc(100vw - 24px))'), 'bigger, mobile-clamped width');
ok(src.includes("font-size:13px") && src.includes('min-height:44px'),
   'readable 13px items, 44px touch targets');
ok(!/font-size:\.4[0-9]rem/.test(src), 'tiny .42-.45rem text gone');
ok(src.includes("getElementById('hdr-gh-user')") &&
   src.includes('getBoundingClientRect'), 'anchored to profile control');
ok(!src.includes('right:60px'), 'far top-right fixed position gone');
ok(src.includes("'Escape'"), 'Esc closes');
ok(html.includes('aria-haspopup="menu"'), 'profile button aria-haspopup');

/* handlers all still wired */
for (const h of ['_ghAutosaveNow', '_ghShowDataSharing', '_autToggleAdminConsole', '_autOpenShell64Console',
                 '_sysBrdOpenAdmin', '_openFeedback', '_openColfurmine',
                 '_ghVaultLogin', '_ghShowVaultPicker', '_ghLogout'])
  ok(src.includes('window.' + h), 'handler wired: ' + h);
ok(html.includes('autumn-privacy.html'), 'privacy policy link kept');

/* ── fake DOM run per role ───────────────────────────────────────── */
function run(username, btnRect) {
  const listeners = {};
  const btn = {
    attrs: {}, style: {},
    getBoundingClientRect: () => btnRect,
    contains: () => false,
    setAttribute(k, v) { this.attrs[k] = v; },
  };
  let menu = null;
  const document = {
    body: {
      appendChild(el) { menu = el; },
      contains: el => el === menu,
    },
    createElement: () => ({
      style: {}, attrs: {}, innerHTML: '', offsetWidth: 320, offsetHeight: 520,
      setAttribute(k, v) { this.attrs[k] = v; },
      contains: () => false,
      remove() { if (menu === this) menu = null; },
    }),
    getElementById: id => id === 'gh-user-menu' ? menu
      : id === 'hdr-gh-user' ? btn : null,
    addEventListener: (t, f) => { listeners[t] = f; },
    removeEventListener: () => {},
  };
  const window = {
    _ghAuth: { username },
    innerWidth: 1280, innerHeight: 800,
    addEventListener: () => {}, removeEventListener: () => {},
    _ghShowLogin() { window._loginShown = true; },
  };
  const localStorage = { getItem: () => JSON.stringify({
    other: { username: 'someoneelse', saved: 2 },
    self: { username, saved: 3 },
  }) };
  const fn = new Function('window', 'document', 'localStorage', 'setTimeout',
    src + '\nreturn window._ghShowUserMenu;');
  const show = fn(window, document, localStorage, f => f());
  show({ preventDefault() {} });
  return { menu, window, btn, listeners };
}

const bottomLeft = { left: 16, right: 210, top: 700, bottom: 744, width: 194, height: 44 };

let r = run('', bottomLeft);
ok(r.menu === null && r.window._loginShown, 'guest: no menu, login offered');

r = run('regularuser', bottomLeft);
ok(r.menu && r.menu.innerHTML.includes('regularuser'), 'user: menu shows username');
ok(r.menu.innerHTML.includes('SAVE MEMORY NOW') &&
   r.menu.innerHTML.includes('USER DATA SHARING') &&
   r.menu.innerHTML.includes('SUBMIT FEEDBACK') &&
   r.menu.innerHTML.includes('SWITCH ACCOUNT') &&
   r.menu.innerHTML.includes('LOGOUT'), 'user: standard items present');
ok(!r.menu.innerHTML.includes('ADMIN CONSOLE') &&
   !r.menu.innerHTML.includes('ENABLE ADMIN') &&
   !r.menu.innerHTML.includes('DISABLE ADMIN') &&
   !r.menu.innerHTML.includes('SYSTEM MESSAGE') &&
   !r.menu.innerHTML.includes('COLFURMINE') &&
   !r.menu.innerHTML.includes('Author: L.E.A.T.R.'),
   'user: admin-only items hidden');
ok(r.menu.innerHTML.includes('someoneelse'), 'user: saved accounts listed');
ok(parseInt(r.menu.style.left) === 16, 'anchored at profile button left edge');
ok(parseInt(r.menu.style.top) === 700 - 520 - 8,
   'opens above bottom-anchored profile button');
ok(r.btn.attrs['aria-expanded'] === 'true', 'aria-expanded set');

r = run('dartsolarpunk', bottomLeft);
ok(r.menu.innerHTML.includes('⚙ ADMIN CONSOLE') &&
   r.menu.innerHTML.includes('◈ SHELL64 CONSOLE') &&
   !r.menu.innerHTML.includes('ENABLE ADMIN') &&
   !r.menu.innerHTML.includes('DISABLE ADMIN') &&
   r.menu.innerHTML.includes('SYSTEM MESSAGE') &&
   r.menu.innerHTML.includes('COLFURMINE') &&
   r.menu.innerHTML.includes('Admin · Author: L.E.A.T.R.'),
   'admin: admin items present');

/* header button (mobile/top): opens below, clamped right */
r = run('regularuser', { left: 1100, right: 1260, top: 10, bottom: 54, width: 160, height: 44 });
ok(parseInt(r.menu.style.top) === 62, 'top button: opens below it');
ok(parseInt(r.menu.style.left) + 320 <= 1280 - 12, 'clamped inside viewport right');

/* escaping */
r = run('<img src=x>', bottomLeft);
ok(!r.menu.innerHTML.includes('<img src=x>'), 'username escaped');

console.log(`profile-menu: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
