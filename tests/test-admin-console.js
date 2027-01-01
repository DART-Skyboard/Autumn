/* Admin Console — access buttons, admin gating, status, commands.
 * Run: node tests/test-admin-console.js */
'use strict';
const fs = require('fs');
const path = require('path');
const root = fs.existsSync(path.join(__dirname, '..', 'index.html'))
  ? path.join(__dirname, '..') : __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(
  path.join(root, 'css/autumn-admin-console.css'), 'utf8');
const minimal = fs.readFileSync(
  path.join(root, 'js/autumn-minimal.js'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log('FAIL:', n); } };

/* wiring in index + minimal grouping */
ok(html.includes('css/autumn-admin-console.css'), 'console css linked');
ok(html.includes('js/autumn-admin-console.js'), 'console js loaded');
ok(html.includes('⚙ ADMIN CONSOLE') &&
   html.includes('window._autToggleAdminConsole'),
   'profile menu ADMIN CONSOLE toggles existing console');
ok(html.includes('◈ SHELL64 CONSOLE') &&
   html.includes('window._autOpenShell64Console'),
   'profile menu has secondary SHELL64 CONSOLE item');
ok(!html.includes('ENABLE ADMIN') && !html.includes('DISABLE ADMIN') &&
   !html.includes('_autToggleAdminFlag') && !html.includes('_autSetAdminEnabled') &&
   !html.includes('_aut_admin_enabled'),
   'no Enable/Disable Admin toggle or stored flag anywhere');
ok(html.includes('window._autAdminEnabled = function(){ return window._autAdminAllowed(); };'),
   'admin enabled = identity (dartsolarpunk), always on');
ok(html.includes('_autSyncAdminChrome'),
   'admin chrome syncs from identity on session apply');
ok(html.includes("'_mkTab('adm-t6','SHELL64'") ||
   html.includes("_mkTab('adm-t6','SHELL64'"),
   'SHELL64 tab inside existing console');
ok(html.includes('_admRenderShell64') && html.includes('adm-shell64-panel'),
   'shell64 tab renderer present');
['DATA','ASH','MESSAGES','LIVE FEED','AGENTS'].forEach(function(t){
  ok(html.includes("'"+t+"'"), 'existing console tab preserved: '+t);
});
const menuSrc = html.slice(html.indexOf('window._ghShowUserMenu'),
  html.indexOf('// COLFURMINE'));
ok(menuSrc.includes('⚙ ADMIN CONSOLE') &&
   !menuSrc.includes('ENABLE ADMIN') && !menuSrc.includes('DISABLE ADMIN'),
   'single Admin Console button, no enable/disable item');
ok(minimal.includes("'autumn-admin-console-btn': 'data'"),
   'menu button grouped under Data & Account');
ok(minimal.includes("'autumn-shell64-console-btn': 'data'"),
   'shell64 button grouped under Data & Account');
ok(css.includes('var(--aut-ui-surface-fill') &&
   css.includes('backdrop-filter:blur(var(--aut-ui-blur,18px))'),
   'themed glass panel');
ok(css.includes('100dvw') && css.includes('100dvh'),
   'viewport-safe sizing');
ok(css.includes('.aut-admcon-hdr') && css.includes('cursor:grab'),
   'draggable header');

/* module behaviour with stubbed globals */
global._ghAuth = { loggedIn: true, username: 'dartsolarpunk' };
global.Shell64Learn = { status: () => ({
  enabled: true, learnedStates: 117, learnedChunks: 4,
  seedStates: 56, adapters: ['prompt', 'ergo'] }) };
global.AutumnJournal = {
  status: () => ({ entries: 9, unsynced: 2, states: 31,
                   promoted: 3, divergence: { journalOnly: 1 } }),
  optimize: () => ({ ok: true, message: 'compacted' }),
  reflect: () => ({ reflected: true }),
  divergence: () => ({ journalOnly: 1, indexOnly: 0 }),
  syncToGitHub: () => Promise.resolve({ ok: true, message: 'synced' })
};
global.AutumnConnectors = {
  isAdmin: () => true,
  ergoStatus: () => ({ connected: true, state: 'connected',
    shards_done: 65, shards_total: 65,
    status: 'manifest loaded: complete=true, shards 65/65' }),
  nativeStatus: () => ({ seeded: true, learnedStates: 117,
    status: '3 seeded chunks, 56 states' }),
  list: () => [{ id: 'ergo-shell64' }],
  docConflicts: () => Array.from({length:10},(_,i)=>({id:'C'+(i+1),
    title:'conflict '+(i+1), operative:'current', ruling:'pending'}))
};
const seen = [];
global.AutumnRequests = { request: (cmd) => {
  seen.push(cmd);
  return { ok: true, message: 'ran ' + cmd };
} };

const con = require(path.join(root, 'js/autumn-admin-console.js'));

ok(con.isAdmin() === true, 'admin recognised');
const s = con.collectStatus(global);
ok(s.journal.entries === 9 && s.journal.unsynced === 2, 'journal status');
ok(s.shell64.learnedStates === 117 && s.shell64.seedStates === 56,
   'shell64 learned status');
ok(s.ergo.shards === '65/65', 'ergo shards status');
const text = con.formatStatus(s);
ok(/journal \(leatr-ash\): 9 entries/.test(text), 'status text journal');
ok(/117 learned states/.test(text), 'status text learned');
ok(/65\/65 shards/.test(text), 'status text ergo');

(async () => {
  ok((await con.runCommand('help', global)).includes('shell64 learn'),
     'help lists commands');
  ok((await con.runCommand('status', global)).includes('learned states'),
     'status command');
  await con.runCommand('shell64 learn status', global);
  await con.runCommand('shell64 learn sync', global);
  await con.runCommand('shell64 learn assemble', global);
  await con.runCommand('grammar correct i has a apple', global);
  ok(seen.join('|') ===
     'shell64 learn status|shell64 learn sync|' +
     'shell64 learn assemble|grammar correct i has a apple',
     'shell64/grammar delegated to AutumnRequests');
  ok((await con.runCommand('journal optimize', global))
       .includes('compacted'), 'journal optimize');
  ok((await con.runCommand('journal sync', global)).includes('synced'),
     'journal sync');
  ok((await con.runCommand('journal status', global)).includes('entries'),
     'journal status command');
  ok((await con.runCommand('ergo status', global)).includes('65'),
     'ergo status command');
  ok((await con.runCommand('native status', global)).includes('seeded'),
     'native status command');
  const conf = await con.runCommand('conflicts', global);
  ok(conf.includes('C1 [pending]') && conf.includes('C10 [pending]'),
     'conflicts command lists C1-C10 pending');

  /* ⚙ ADMIN CONSOLE toggles EXISTING console; administration is
   * identity-based, always enabled — nothing to enable/disable */
  let drawerOpen = false;
  global._autOpenAdminDrawer = () => { drawerOpen = true; return true; };
  global._autCloseAdminDrawer = () => { drawerOpen = false; };
  global._autAdminConsoleOpen = () => drawerOpen;
  ok(con.toggleAdminConsole(global) === true && drawerOpen === true,
     'admin console opens for dartsolarpunk');
  ok(con.toggleAdminConsole(global) === false && drawerOpen === false,
     'admin console toggles closed');
  ok(con.toggleAdminConsole(global) === true && drawerOpen === true,
     'admin console reopens directly');
  ok(con.collectStatus(global).adminEnabled === true,
     'status: administration always enabled for admin identity');

  /* non-admin is refused */
  global._ghAuth = { loggedIn: true, username: 'someoneelse' };
  global.AutumnConnectors.isAdmin = () => false;
  ok(con.isAdmin() === false, 'non-admin not admin');
  ok((await con.runCommand('status', global)).includes('Admin-only'),
     'commands refused for non-admin');
  ok(con.open(global) === false, 'admin console does not open for non-admin');
  ok(con.openShell64Console() === false, 'shell64 console does not open for non-admin');

  /* guest refused too */
  global._ghAuth = { loggedIn: false };
  ok(con.isAdmin() === false, 'guest not admin');

  console.log(`admin-console: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
