/* LaTeX Canvas + Math Solver web port (iOS parity): parser/eval,
 * LaTeX/MathML emission, sanitized offline chat rendering,
 * identities/glossary contexts, BRPN batch + equation solving,
 * exports, chat commands, index wiring, no-overflow CSS.
 * Run: node tests/test-latex.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let passed = 0;
function ok(name) { passed++; console.log('ok - ' + name); }
const L = require(path.join(ROOT, 'js', 'autumn-latex.js'));

/* parser + evaluator */
(function parserEval() {
  const ev = (s, env) => L.evaluate(L.parseNode(s), env || {});
  assert.strictEqual(ev('2+3*4'), 14);
  assert.strictEqual(ev('(2+3)*4'), 20);
  assert.strictEqual(ev('2^3^2'), 512);
  assert.strictEqual(ev('2ab', { a: 3, b: 4 }), 24, 'implicit mult glued vars');
  assert.strictEqual(ev('m*a', { m: 2, a: 3 }), 6);
  assert.strictEqual(ev('sqrt(16)+fact(5)'), 124);
  assert.strictEqual(ev('5!'), 120);
  assert.ok(Math.abs(ev('gamma(5)') - 24) < 1e-9);
  assert.ok(Math.abs(ev('zeta(2)') - Math.PI ** 2 / 6) < 1e-12);
  assert.ok(Math.abs(ev('sin(pi/2)') - 1) < 1e-12);
  assert.strictEqual(ev('\\frac{1}{2}+\\sqrt{9}'), 3.5, 'latex input normalized');
  assert.strictEqual(ev('c'), 299792458, 'physical constant');
  assert.strictEqual(L.parseNode('2+'), null);
  assert.strictEqual(L.parse('F = m*a').kind, 'assign');
  assert.strictEqual(L.parse('x^2 = 9').kind, 'equation');
  ok('parser/eval: precedence, implicit ×, functions, constants, LaTeX input');
})();

/* emission */
(function emission() {
  const stmt = L.parse('x = (-b + sqrt(b^2-4*a*c))/(2*a)');
  assert.ok(L.stmtLatex(stmt).includes('\\frac'), 'latex frac');
  assert.ok(L.stmtLatex(stmt).includes('\\sqrt'), 'latex sqrt');
  const mml = L.toMathML(stmt, true);
  assert.ok(mml.includes('<mfrac>') && mml.includes('<msqrt>'), 'mathml frac/sqrt');
  assert.ok(mml.includes('display="block"'));
  assert.strictEqual(L.pretty('(a+b)^{2} = a^{2}'), '(a+b)² = a²');
  ok('emission: LaTeX, MathML, glyph pretty');
})();

/* sanitized offline chat rendering */
(function rendering() {
  const html = L.renderTextToHtml(
    'Energy $$E = m*c^2$$ and inline $x^2$ <script>alert(1)</script>');
  assert.ok(html.includes('<math'), 'mathml rendered');
  assert.ok(html.includes('aut-math-display'), 'display class');
  assert.ok(!html.includes('<script>'), 'raw HTML escaped');
  assert.ok(html.includes('&lt;script&gt;'));
  const evil = L.renderTextToHtml('$$<img src=x onerror=alert(1)>$$');
  assert.ok(!evil.includes('<img'), 'math fragment cannot inject markup');
  assert.strictEqual(L.hasMath('plain text, $5 and $10'), true);
  assert.strictEqual(L.hasMath('no math here'), false);
  ok('rendering: inline/display MathML, sanitization');
})();

/* identities + glossary contexts */
(function catalogs() {
  assert.strictEqual(L.matchIdentity('show (a+b)^2').id, 'sq_sum');
  assert.strictEqual(L.matchIdentity('newton force').id, 'force');
  assert.strictEqual(L.applySpecial('speed_of_light'), 299792458);
  const ws = L.createWorkspace();
  L.assignContext({ name: 'c', specialOperator: 'speed_of_light',
    physicsField: 'velocity' }, ws);
  assert.strictEqual(ws.env.c, 299792458);
  assert.ok(L.contextSummary(ws.contexts.c).includes('velocity'));
  ok('catalogs: identities, special operators, contexts');
})();

/* batch solving: dependency order, circular, equations */
(function batch() {
  const ws = L.createWorkspace();
  const r = L.solveBatch(['F = m*a', 'm = 2', 'a = 3', 'F'], ws);
  assert.strictEqual(ws.env.F, 6, 'deps resolved out of order');
  assert.ok(r.report.includes('F = 6'));
  const ws2 = L.createWorkspace();
  const circ = L.solveBatch(['x = y+1', 'y = x+1'], ws2);
  assert.ok(circ.circular.length >= 1, 'circular detected');
  const sol = L.solveEquation(L.parse('x^2 - 5*x + 6 = 0'), {});
  assert.deepStrictEqual(sol.roots.sort(), [2, 3]);
  const lin = L.solveBatch(['2*x + 4 = 10'], L.createWorkspace());
  assert.ok(lin.report.includes('x = 3'));
  ok('batch: dependency order, circular, linear/quadratic solving');
})();

/* exports */
(function exportsTest() {
  assert.ok(L.exportTex('T', 'x^2').includes('\\documentclass'));
  assert.ok(L.exportMathML('x^2').includes('<msup>'));
  assert.ok(L.exportSvg('(a+b)^{2}').includes('<svg'));
  assert.ok(L.exportCsv('T', 'x^2', 'n', L.createWorkspace())
    .includes('identity'));
  ok('exports: tex/mml/svg/csv');
})();

/* chat commands */
(function commands() {
  assert.strictEqual(L.handleCommand('open fx').open, 'solver');
  assert.strictEqual(L.handleCommand('math solver').open, 'solver');
  const ex = L.handleCommand('show latex example');
  assert.strictEqual(ex.open, 'canvas');
  assert.ok(ex.reply.includes('$$'));
  const adv = L.handleCommand('show advanced latex');
  assert.ok(adv.seed.includes('\\Gamma'));
  const raw = L.handleCommand('latex \\frac{1}{2}');
  assert.ok(raw.reply.includes('$$\\frac{1}{2}$$'));
  const solved = L.handleCommand('solve m = 2; a = 3; F = m*a');
  assert.ok(solved.reply.includes('F = 6'));
  assert.strictEqual(L.handleCommand('hello autumn'), null);
  ok('commands: fx/solver/canvas/latex/solve, non-math untouched');
})();

/* wiring + overflow guards */
(function wiring() {
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(index.includes('css/autumn-latex.css'), 'css linked');
  assert.ok(index.includes('js/autumn-latex.js'), 'js linked');
  const css = fs.readFileSync(path.join(ROOT, 'css', 'autumn-latex.css'), 'utf8');
  assert.ok(css.includes('width:min(620px,94vw)'), 'card viewport-clamped');
  assert.ok(css.includes('max-height:min(640px,88dvh)'), 'height clamped');
  assert.ok(css.includes('overflow-x:hidden'), 'no horizontal overflow');
  assert.ok(css.includes('box-sizing:border-box'));
  const js = fs.readFileSync(path.join(ROOT, 'js', 'autumn-latex.js'), 'utf8');
  assert.ok(!/https?:\/\//.test(js
    .replace('http://www.w3.org/1998/Math/MathML', '')
    .replace('http://www.w3.org/2000/svg', '')),
    'no CDN/network dependence');
  for (const frag of ['#chat-scroll .aut-math-display',
    '#chat-scroll .katex-display','overflow-x:auto',
    'vertical-align:middle','max-width:94%','line-height:normal'])
    assert.ok(css.includes(frag), 'chat math css: '+frag);
  ok('wiring: index links, offline, overflow-safe CSS');
})();

console.log('\n' + passed + ' passed');
