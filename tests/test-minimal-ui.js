/* Minimal UI layout pass — static DOM inventory + category map test.
 * Reads index.html / css / js as text (no page execution) and asserts:
 *  1. every left-menu (.hdr-btns) control maps to exactly one category,
 *     none falls through to 'more', and all theming controls are together;
 *  2. dynamic controls (CONNECTORS, ART, PALETTE) map correctly;
 *  3. index.html gained exactly the two minimal-layer tags and kept
 *     every inventoried control (Ash Canvas / BRPN / chat / composer);
 *  4. every CSS rule is scoped under body.aut-minimal (classic = exact
 *     restore) and the JS persists preference + supports ?classic=1.
 * Run: node tests/test-minimal-ui.js   (from repo root or tests/) */
'use strict';
const fs = require('fs');
const path = require('path');
const root = fs.existsSync(path.join(__dirname, '..', 'index.html'))
  ? path.join(__dirname, '..') : __dirname;
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const { categorize, SECTIONS } = require(path.join(root, 'js', 'autumn-minimal.js'));

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; } else { fail++; console.log('FAIL:', name); } };

const html = read('index.html');
const css = read('css/autumn-minimal.css');
const js = read('js/autumn-minimal.js');

/* ── inventory: controls inside .hdr-btns ─────────────────────────── */
const barStart = html.indexOf('class="hdr-btns"');
const barEnd = html.indexOf('</header>', barStart);
ok(barStart > 0 && barEnd > barStart, 'hdr-btns menu bar found');
const bar = html.slice(barStart, barEnd)
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
const controls = [];
for (const m of bar.matchAll(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
  const attrs = m[2];
  const get = n => (attrs.match(new RegExp(n + '="([^"]*)"')) || [])[1] || '';
  controls.push({
    id: get('id'), href: get('href'),
    text: m[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  });
}
ok(controls.length >= 18, `menu inventory >=18 controls (got ${controls.length})`);

const EXPECTED = {
  'scrim-toggle': 'theming', 'theme-toggle': 'theming',
  'live-feed-toggle': 'scene', 'view-toggle-btn': 'scene',
  'hdr-key-btn': 'data', 'hdr-gh-login': 'data', 'hdr-gh-user': 'data'
};
const bySection = {};
for (const c of controls) {
  const sec = categorize(c);
  (bySection[sec] = bySection[sec] || []).push(c.id || c.text);
  ok(sec !== 'more', `control mapped (not More): ${c.id || c.text} -> ${sec}`);
  if (EXPECTED[c.id]) ok(sec === EXPECTED[c.id], `${c.id} in ${EXPECTED[c.id]}`);
}
for (const label of ['NEW CHAT', 'CLEAR', 'LIVE', 'VOICE'])
  ok((bySection.chat || []).some(t => t.includes(label)), `Chat contains ${label}`);
for (const label of ['TOOLS', 'IDE', 'NATE', 'DRAFT', 'WORLD'])
  ok((bySection.tools || []).some(t => t.includes(label)), `Tools contains ${label}`);
for (const label of ['EXPORT', 'IMPORT'])
  ok((bySection.data || []).some(t => t.includes(label)), `Data contains ${label}`);
for (const label of ['POLICY', 'HELP'])
  ok((bySection.help || []).some(t => t.includes(label)), `Help contains ${label}`);

/* ── dynamic controls injected by other modules ───────────────────── */
ok(categorize({ id: 'autumn-connectors-btn', text: 'CONNECTORS' }) === 'data',
  'CONNECTORS -> Data & Account');
ok(categorize({ id: 'aut-art-btn', text: 'ART' }) === 'theming', 'ART -> Theming');
ok(categorize({ id: 'aut-palette-btn', text: 'PALETTE' }) === 'theming',
  'PALETTE -> Theming');
ok(categorize({ id: 'aut-minimal-toggle', text: 'CLASSIC' }) === 'scene',
  'layout toggle -> Scene & View');
ok(categorize({ id: 'unknown-thing', text: '???' }) === 'more',
  'unknown control -> More (never dropped)');
ok(SECTIONS.map(s => s.id).join(',') === 'chat,theming,scene,tools,data,help,more',
  'section order stable');

/* ── structure preserved: regions + composer controls still present ── */
for (const id of ['brpn-region', 'brpn-canvas', 'ash-canvas-trigger',
  'ash-canvas-drawer', 'chat-region', 'chat-scroll', 'input-area',
  'chat-input', 'send-btn', 'mic-btn', 'plus-btn', 'speaker-btn',
  'listen-btn', 'footer-bar', 'tools-overlay', 'keys-modal',
  'voice-modal', 'forge-overlay', 'ide-overlay'])
  ok(html.includes(`id="${id}"`), `region/control preserved: #${id}`);

/* ── wiring: exactly the two tags, defer order after theme-art ─────── */
ok((html.match(/autumn-minimal\.css/g) || []).length === 1, 'minimal css linked once');
ok((html.match(/autumn-minimal\.js/g) || []).length === 1, 'minimal js loaded once');
ok(html.indexOf('autumn-theme-art.js') < html.indexOf('autumn-minimal.js'),
  'minimal js after theme-art (ART/PALETTE anchors exist)');
ok(html.indexOf('desktop-layout.css') < html.indexOf('autumn-minimal.css'),
  'minimal css after desktop-layout (splits preserved, restyle wins)');

/* ── CSS: every selector scoped to body.aut-minimal ────────────────── */
const cssBody = css.replace(/\/\*[\s\S]*?\*\//g, '');
const selectors = [...cssBody.matchAll(/([^{}]+)\{/g)].map(m => m[1].trim());
ok(selectors.length >= 20, `css rules present (${selectors.length})`);
for (const sel of selectors)
  for (const part of sel.split(','))
    ok(part.trim().startsWith('body.aut-minimal'),
      `selector scoped: ${part.trim().slice(0, 60)}`);
ok(!/grid-template|grid-area|grid-column|grid-row/.test(cssBody),
  'css does not move layout splits');
ok(cssBody.includes('display: contents'), 'mobile wrappers display:contents');

/* ── JS: presentation-only guarantees ──────────────────────────────── */
ok(js.includes("localStorage") && js.includes('autumn_minimal_ui'),
  'preference persisted');
ok(js.includes("q.get('classic')"), '?classic=1 escape hatch');
ok(!/\.remove\(\)|removeChild\(n\)|innerHTML\s*=\s*['"]/.test(js.replace(/head\.innerHTML[^\n]*/, '')),
  'no control removal / markup rewrite');
ok(js.includes('MutationObserver'), 'late arrivals grouped via observer');
ok(js.includes('originalOrder'), 'classic restore uses original order');

console.log(`\ncategory map: ${JSON.stringify(bySection)}`);
console.log(`minimal-ui: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
