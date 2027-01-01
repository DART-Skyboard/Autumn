/* Autumn LaTeX Canvas + Math Solver — web port of the iOS module
 * (DART-Skyboard/Autumn-iOS: LatexCanvasView, MathSolverView,
 * LEATRCore MathExpr / BRPNMathBatch / AlgebraIdentities /
 * MathGlossary).
 *
 * Parity: expression parser/evaluator (implicit multiplication,
 * functions, physical constants, gamma/zeta/factorial), LaTeX +
 * MathML emission, glyph "pretty" rendering, algebra identities,
 * variable contexts (special operator / math operation / physics
 * field), BRPN batch solving with dependency order + circular
 * detection, LaTeX canvas overlay with exports (.tex/.mml/.svg/
 * .csv), math solver overlay, send-to-chat.
 *
 * Rendering is local/offline: chat math ($$..$$, \[..\], $..$,
 * \(..\)) renders to native MathML — no CDN dependence (the page's
 * KaTeX CDN tags remain as a fallback only if this module is
 * disabled). All user text is HTML-escaped before math substitution;
 * MathML is built from the parsed tree, never from raw markup.
 *
 * Chat commands: "latex <source>", "solve <expr|equation|batch>",
 * "open fx" / "math solver", "show latex example|advanced".
 * Solves condense into the shell64 native index via Shell64Learn
 * when present (structural allocation, same socket as chat).
 */
(function (global) {
  'use strict';

  /* ---------------- runtime: functions + constants (iOS MathRuntime) */
  var FUNCTIONS = ['sqrt','cbrt','nthroot','sin','cos','tan','asin',
    'acos','atan','log','ln','log10','abs','exp','gamma','delta',
    'zeta','fact'];
  var CONSTS = { pi: Math.PI, 'π': Math.PI, e: Math.E,
    c: 299792458, g_earth: 9.80665, G: 6.67430e-11,
    h: 6.62607015e-34, kB: 1.380649e-23, qe: 1.602176634e-19 };
  function isFunction(n) { return FUNCTIONS.indexOf(String(n).toLowerCase()) >= 0; }
  function isConst(n) {
    return Object.prototype.hasOwnProperty.call(CONSTS, n) ||
      Object.prototype.hasOwnProperty.call(CONSTS, String(n).toLowerCase());
  }
  function constValue(n) {
    if (Object.prototype.hasOwnProperty.call(CONSTS, n)) return CONSTS[n];
    var l = String(n).toLowerCase();
    return Object.prototype.hasOwnProperty.call(CONSTS, l) ? CONSTS[l] : null;
  }
  function lanczosGamma(x) {
    if (x <= 0) return null;
    if (Math.abs(x - Math.round(x)) < 1e-12 && x <= 170) {
      var a = 1; for (var i = 2; i < Math.round(x); i++) a *= i; return a;
    }
    var p = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
      771.32342877765313, -176.61502916214059, 12.507343278686905,
      -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (x < 0.5) {
      var g = lanczosGamma(1 - x);
      return g === null ? null : Math.PI / (Math.sin(Math.PI * x) * g);
    }
    var z = x - 1, acc = p[0];
    for (var j = 1; j < p.length; j++) acc += p[j] / (z + j);
    var t = z + 7.5;
    return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * acc;
  }
  function zetaApprox(s) {
    if (Math.abs(s - 2) < 1e-12) return Math.PI * Math.PI / 6;
    if (Math.abs(s) < 1e-12) return -0.5;
    if (s <= 1) return null;
    var sum = 0; for (var n = 1; n <= 400; n++) sum += Math.pow(n, -s);
    return sum;
  }
  function callFunction(name, args) {
    var n = String(name).toLowerCase(), x = args[0];
    if (x === undefined || x === null) return null;
    switch (n) {
      case 'sqrt': return x < 0 ? null : Math.sqrt(x);
      case 'cbrt': return Math.cbrt(x);
      case 'nthroot': return args.length >= 2 ? Math.pow(args[1], 1 / x) : null;
      case 'sin': return Math.sin(x); case 'cos': return Math.cos(x);
      case 'tan': return Math.tan(x); case 'asin': return Math.asin(x);
      case 'acos': return Math.acos(x); case 'atan': return Math.atan(x);
      case 'log': case 'log10': return x <= 0 ? null : Math.log10(x);
      case 'ln': return x <= 0 ? null : Math.log(x);
      case 'abs': return Math.abs(x); case 'exp': return Math.exp(x);
      case 'gamma': return lanczosGamma(x);
      case 'delta': return Math.abs(x) < 1e-12 ? 1 : 0;
      case 'zeta': return zetaApprox(x);
      case 'fact': {
        if (x < 0 || Math.abs(x - Math.round(x)) > 1e-9 || x > 170) return null;
        var a = 1; for (var i = 2; i <= Math.round(x); i++) a *= i; return a;
      }
      default: return null;
    }
  }

  /* ---------------- parser (iOS MathParser) ----------------
   * Node: {t:'num',v} {t:'var',name} {t:'un',op,x}
   *       {t:'bin',op,l,r} {t:'call',name,args}
   * Stmt: {kind:'expr',node} {kind:'assign',name,node}
   *       {kind:'equation',l,r} {kind:'text',text}            */
  function normalize(raw) {
    return String(raw)
      .replace(/\\cdot/g, '*').replace(/\\times/g, '*')
      .replace(/\\div/g, '/').replace(/\\pm/g, '±')
      .replace(/\\pi/g, 'pi').replace(/π/g, 'pi')
      .replace(/\\sqrt\s*\{([^}]*)\}/g, 'sqrt($1)')
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1)/($2))')
      .replace(/\\(sin|cos|tan|log|ln|exp|sqrt|abs|gamma|zeta)\b/g, '$1')
      .replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
      .replace(/²/g, '^2').replace(/³/g, '^3').replace(/⁴/g, '^4')
      .replace(/\{/g, '(').replace(/\}/g, ')');
  }
  function Parser(s) { this.s = s; this.i = 0; }
  Parser.prototype.skip = function () {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  };
  Parser.prototype.peek = function () {
    this.skip(); return this.i < this.s.length ? this.s[this.i] : null;
  };
  Parser.prototype.eat = function (c) {
    if (this.peek() === c) { this.i++; return true; } return false;
  };
  Parser.prototype.parseExpr = function () {
    var left = this.parseTerm(); if (!left) return null;
    for (;;) {
      var c = this.peek();
      if (c === '+' || c === '-') {
        this.i++; var r = this.parseTerm(); if (!r) return null;
        left = { t: 'bin', op: c, l: left, r: r };
      } else return left;
    }
  };
  Parser.prototype.parseTerm = function () {
    var left = this.parsePower(); if (!left) return null;
    for (;;) {
      var c = this.peek();
      if (c === '*' || c === '/' || c === '%') {
        this.i++; var r = this.parsePower(); if (!r) return null;
        left = { t: 'bin', op: c, l: left, r: r };
      } else if (c !== null && /[0-9.(A-Za-z_π]/.test(c)) {
        var r2 = this.parsePower(); if (!r2) return null; // implicit ×
        left = { t: 'bin', op: '*', l: left, r: r2 };
      } else return left;
    }
  };
  Parser.prototype.parsePower = function () {
    var base = this.parseUnary(); if (!base) return null;
    if (this.eat('^')) {
      var ex = this.parsePower(); if (!ex) return null;
      return { t: 'bin', op: '^', l: base, r: ex };
    }
    if (this.eat('!')) return { t: 'call', name: 'fact', args: [base] };
    return base;
  };
  Parser.prototype.parseUnary = function () {
    if (this.eat('-')) { var x = this.parseUnary(); return x && { t: 'un', op: '-', x: x }; }
    if (this.eat('+')) return this.parseUnary();
    return this.parsePrimary();
  };
  Parser.prototype.readIdent = function () {
    var start = this.i;
    while (this.i < this.s.length && /[A-Za-z0-9_]/.test(this.s[this.i])) this.i++;
    return this.s.slice(start, this.i);
  };
  Parser.prototype.parsePrimary = function () {
    var c = this.peek(); if (c === null) return null;
    if (c === '(') {
      this.i++; var inner = this.parseExpr();
      if (!inner || !this.eat(')')) return null;
      return inner;
    }
    if (/[0-9.]/.test(c)) {
      var start = this.i;
      while (this.i < this.s.length && /[0-9.]/.test(this.s[this.i])) this.i++;
      if (this.s[this.i] === 'e' && /[0-9+-]/.test(this.s[this.i + 1] || '')) {
        this.i++; if (this.s[this.i] === '+' || this.s[this.i] === '-') this.i++;
        while (this.i < this.s.length && /[0-9]/.test(this.s[this.i])) this.i++;
      }
      var v = parseFloat(this.s.slice(start, this.i));
      return isNaN(v) ? null : { t: 'num', v: v };
    }
    if (/[A-Za-z_π]/.test(c)) {
      var name = c === 'π' ? (this.i++, 'pi') : this.readIdent();
      if (this.peek() === '(' && isFunction(name)) {
        this.i++; var args = [];
        if (this.peek() !== ')') {
          for (;;) {
            var a = this.parseExpr(); if (!a) return null;
            args.push(a); if (!this.eat(',')) break;
          }
        }
        if (!this.eat(')')) return null;
        return { t: 'call', name: name.toLowerCase(), args: args };
      }
      // Split glued variables (2ab, ma) into implicit product, but
      // keep known constants / multi-char names with _ or digits.
      if (name.length > 1 && !isConst(name) && !isFunction(name) &&
          !/[0-9_]/.test(name)) {
        var node = { t: 'var', name: name[0] };
        for (var k = 1; k < name.length; k++) {
          node = { t: 'bin', op: '*', l: node, r: { t: 'var', name: name[k] } };
        }
        return node;
      }
      return { t: 'var', name: name };
    }
    return null;
  };
  function parseNode(raw) {
    var p = new Parser(normalize(raw));
    var node = p.parseExpr();
    if (!node || p.peek() !== null) return null;
    return node;
  }
  function splitEquals(s) {
    var depth = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === '=' && depth === 0) {
        if (s[i + 1] === '>' || s[i - 1] === '<' || s[i - 1] === '>') continue;
        return [s.slice(0, i), s.slice(i + 1)];
      }
    }
    return null;
  }
  function parse(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    var parts = splitEquals(s);
    if (parts) {
      var lhs = parts[0].trim(), rhs = parts[1].trim();
      var rNode = parseNode(rhs);
      if (/^[A-Za-z][A-Za-z0-9_]*$/.test(lhs) && rNode &&
          variables(rNode).indexOf(lhs) < 0) {
        return { kind: 'assign', name: lhs, node: rNode };
      }
      var lNode = parseNode(lhs);
      if (lNode && rNode) return { kind: 'equation', l: lNode, r: rNode };
      return { kind: 'text', text: s };
    }
    var node = parseNode(s);
    return node ? { kind: 'expr', node: node } : { kind: 'text', text: s };
  }
  function variables(node, acc) {
    acc = acc || [];
    if (!node) return acc;
    if (node.t === 'var') {
      if (!isConst(node.name) && acc.indexOf(node.name) < 0) acc.push(node.name);
    } else if (node.t === 'un') variables(node.x, acc);
    else if (node.t === 'bin') { variables(node.l, acc); variables(node.r, acc); }
    else if (node.t === 'call') node.args.forEach(function (a) { variables(a, acc); });
    return acc;
  }
  function evaluate(node, env) {
    env = env || {};
    if (!node) return null;
    switch (node.t) {
      case 'num': return node.v;
      case 'var': {
        if (Object.prototype.hasOwnProperty.call(env, node.name)) return env[node.name];
        return constValue(node.name);
      }
      case 'un': { var x = evaluate(node.x, env); return x === null ? null : -x; }
      case 'bin': {
        var l = evaluate(node.l, env), r = evaluate(node.r, env);
        if (l === null || r === null) return null;
        switch (node.op) {
          case '+': return l + r; case '-': return l - r;
          case '*': return l * r;
          case '/': return r === 0 ? null : l / r;
          case '%': return r === 0 ? null : l % r;
          case '^': return Math.pow(l, r);
        }
        return null;
      }
      case 'call': {
        var args = node.args.map(function (a) { return evaluate(a, env); });
        if (args.indexOf(null) >= 0) return null;
        return callFunction(node.name, args);
      }
    }
    return null;
  }
  function format(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (Math.abs(v - Math.round(v)) < 1e-10 && Math.abs(v) < 1e15) {
      return String(Math.round(v));
    }
    if (Math.abs(v) !== 0 && (Math.abs(v) < 1e-4 || Math.abs(v) >= 1e10)) {
      return v.toExponential(6).replace(/\.?0+e/, 'e');
    }
    return String(parseFloat(v.toPrecision(10)));
  }

  /* ---------------- LaTeX / MathML emission (iOS MathLatex/MathML) */
  var GREEK = { pi: '\\pi', alpha: '\\alpha', beta: '\\beta',
    gamma: '\\gamma', delta: '\\Delta', theta: '\\theta',
    lambda: '\\lambda', sigma: '\\sigma', omega: '\\omega',
    phi: '\\phi', zeta: '\\zeta' };
  function latexIdent(n) {
    if (GREEK[n]) return GREEK[n];
    var m = /^([A-Za-z]+)_([A-Za-z0-9]+)$/.exec(n);
    return m ? m[1] + '_{' + m[2] + '}' : n;
  }
  function prec(node) {
    if (node.t !== 'bin') return 4;
    return (node.op === '+' || node.op === '-') ? 1 :
      node.op === '^' ? 3 : 2;
  }
  function toLatex(node) {
    if (!node) return '';
    switch (node.t) {
      case 'num': return format(node.v);
      case 'var': return latexIdent(node.name);
      case 'un': return '-' + groupedLatex(node.x, 3);
      case 'call': {
        if (node.name === 'sqrt') return '\\sqrt{' + toLatex(node.args[0]) + '}';
        if (node.name === 'fact') return groupedLatex(node.args[0], 4) + '!';
        if (node.name === 'gamma') return '\\Gamma\\left(' + toLatex(node.args[0]) + '\\right)';
        if (node.name === 'zeta') return '\\zeta\\left(' + toLatex(node.args[0]) + '\\right)';
        return '\\' + node.name + '\\left(' +
          node.args.map(toLatex).join(', ') + '\\right)';
      }
      case 'bin': {
        if (node.op === '/') {
          return '\\frac{' + toLatex(node.l) + '}{' + toLatex(node.r) + '}';
        }
        if (node.op === '^') {
          return groupedLatex(node.l, 4) + '^{' + toLatex(node.r) + '}';
        }
        var op = node.op === '*' ? ' \\cdot ' : ' ' + node.op + ' ';
        var p = prec(node);
        return groupedLatex(node.l, p) + op + groupedLatex(node.r, p + (node.op === '-' ? 1 : 0));
      }
    }
    return '';
  }
  function groupedLatex(node, minPrec) {
    var s = toLatex(node);
    return prec(node) < minPrec ? '\\left(' + s + '\\right)' : s;
  }
  function stmtLatex(stmt) {
    if (!stmt) return '';
    if (stmt.kind === 'expr') return toLatex(stmt.node);
    if (stmt.kind === 'assign') return latexIdent(stmt.name) + ' = ' + toLatex(stmt.node);
    if (stmt.kind === 'equation') return toLatex(stmt.l) + ' = ' + toLatex(stmt.r);
    return stmt.text;
  }
  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var GREEK_GLYPH = { pi: 'π', alpha: 'α', beta: 'β', gamma: 'γ',
    delta: 'Δ', theta: 'θ', lambda: 'λ', sigma: 'σ', omega: 'ω',
    phi: 'φ', zeta: 'ζ' };
  function mathmlInner(node) {
    if (!node) return '';
    switch (node.t) {
      case 'num': return '<mn>' + escHtml(format(node.v)) + '</mn>';
      case 'var': {
        var m = /^([A-Za-z]+)_([A-Za-z0-9]+)$/.exec(node.name);
        if (m) return '<msub><mi>' + escHtml(m[1]) + '</mi><mn>' +
          escHtml(m[2]) + '</mn></msub>';
        return '<mi>' + escHtml(GREEK_GLYPH[node.name] || node.name) + '</mi>';
      }
      case 'un': return '<mo>−</mo>' + mathmlGrouped(node.x, 3);
      case 'call': {
        if (node.name === 'sqrt') {
          return '<msqrt>' + mathmlInner(node.args[0]) + '</msqrt>';
        }
        if (node.name === 'fact') return mathmlGrouped(node.args[0], 4) + '<mo>!</mo>';
        var fn = node.name === 'gamma' ? 'Γ' :
          node.name === 'zeta' ? 'ζ' : node.name;
        return '<mi>' + escHtml(fn) + '</mi><mo>(</mo>' +
          node.args.map(mathmlInner).join('<mo>,</mo>') + '<mo>)</mo>';
      }
      case 'bin': {
        if (node.op === '/') {
          return '<mfrac><mrow>' + mathmlInner(node.l) + '</mrow><mrow>' +
            mathmlInner(node.r) + '</mrow></mfrac>';
        }
        if (node.op === '^') {
          return '<msup><mrow>' + mathmlGrouped(node.l, 4) +
            '</mrow><mrow>' + mathmlInner(node.r) + '</mrow></msup>';
        }
        var op = node.op === '*' ? '·' : node.op === '-' ? '−' : node.op;
        var p = prec(node);
        return mathmlGrouped(node.l, p) + '<mo>' + op + '</mo>' +
          mathmlGrouped(node.r, p + (node.op === '-' ? 1 : 0));
      }
    }
    return '';
  }
  function mathmlGrouped(node, minPrec) {
    var s = mathmlInner(node);
    return prec(node) < minPrec ? '<mo>(</mo>' + s + '<mo>)</mo>' : s;
  }
  function toMathML(stmtOrNode, display) {
    var inner;
    if (stmtOrNode && stmtOrNode.kind) {
      var st = stmtOrNode;
      if (st.kind === 'expr') inner = mathmlInner(st.node);
      else if (st.kind === 'assign') {
        inner = '<mi>' + escHtml(st.name) + '</mi><mo>=</mo>' + mathmlInner(st.node);
      } else if (st.kind === 'equation') {
        inner = mathmlInner(st.l) + '<mo>=</mo>' + mathmlInner(st.r);
      } else inner = '<mtext>' + escHtml(st.text) + '</mtext>';
    } else inner = mathmlInner(stmtOrNode);
    return '<math xmlns="http://www.w3.org/1998/Math/MathML"' +
      (display ? ' display="block"' : '') + '><mrow>' + inner +
      '</mrow></math>';
  }
  /* Glyph pretty-print, same replacements as iOS LatexGlyphCanvas. */
  function pretty(source) {
    var s = String(source);
    var reps = [['\\cdot','·'],['\\times','×'],['\\pm','±'],
      ['\\Delta','Δ'],['\\Gamma','Γ'],['\\zeta','ζ'],['\\pi','π'],
      ['\\theta','θ'],['\\lambda','λ'],['\\alpha','α'],['\\beta','β'],
      ['\\sigma','σ'],['\\omega','ω'],['\\phi','φ'],['\\sqrt','√'],
      ['\\frac','/'],['\\left',''],['\\right',''],['\\operatorname',''],
      ['\\quad','   '],['\\[',''],['\\]',''],['\\(',''],['\\)',''],
      ['^{2}','²'],['^{3}','³'],['^{4}','⁴'],['^2','²'],['^3','³'],
      ['^4','⁴'],['{',''],['}',''],['\\\\',' ']];
    reps.forEach(function (r) { s = s.split(r[0]).join(r[1]); });
    return s.trim();
  }
  /* Render one LaTeX fragment to MathML. Parses the fragment with
   * the expression parser (after normalize); unparseable fragments
   * fall back to escaped pretty glyphs — never raw markup. */
  function renderLatexFragment(src, display) {
    var stmt = parse(String(src).replace(/\\,/g, ' ').replace(/\\!/g, ''));
    if (stmt && stmt.kind !== 'text') {
      return '<span class="aut-math' + (display ? ' aut-math-display' : '') +
        '" title="' + escHtml(src) + '">' + toMathML(stmt, display) + '</span>';
    }
    return '<span class="aut-math aut-math-pretty' +
      (display ? ' aut-math-display' : '') + '">' +
      escHtml(pretty(src)) + '</span>';
  }
  /* Escape text, then substitute math delimiters. Order matters:
   * display forms first so $$ is not eaten as two inline $. */
  function renderTextToHtml(text) {
    var html = escHtml(String(text == null ? '' : text));
    var stash = [];
    function keep(src, display) {
      stash.push(renderLatexFragment(
        src.replace(/&amp;/g, '&').replace(/&lt;/g, '<')
           .replace(/&gt;/g, '>').replace(/&quot;/g, '"'), display));
      return '\u0001' + (stash.length - 1) + '\u0002';
    }
    html = html.replace(/\$\$([\s\S]+?)\$\$/g, function (_, s) { return keep(s, true); });
    html = html.replace(/\\\[([\s\S]+?)\\\]/g, function (_, s) { return keep(s, true); });
    html = html.replace(/\\\(([\s\S]+?)\\\)/g, function (_, s) { return keep(s, false); });
    html = html.replace(/\$([^$\n]+?)\$/g, function (_, s) { return keep(s, false); });
    html = html.replace(/\u0001(\d+)\u0002/g, function (_, i) { return stash[+i]; });
    return html;
  }
  function hasMath(text) {
    return /\$\$|\\\[|\\\(|\$[^$\n]+\$/.test(String(text || ''));
  }

  /* ---------------- identities + glossary (iOS catalogs) -------- */
  var IDENTITIES = [
    { id:'sq_sum', name:'(a+b)^2', expansion:'a^2 + 2ab + b^2',
      latex:'(a+b)^{2} = a^{2} + 2ab + b^{2}', note:'Square of a sum.' },
    { id:'sq_diff', name:'(a-b)^2', expansion:'a^2 - 2ab + b^2',
      latex:'(a-b)^{2} = a^{2} - 2ab + b^{2}', note:'Square of a difference.' },
    { id:'diff_sq', name:'a^2-b^2', expansion:'(a+b)(a-b)',
      latex:'a^{2}-b^{2} = (a+b)(a-b)', note:'Difference of squares.' },
    { id:'cu_sum', name:'(a+b)^3', expansion:'a^3 + 3a^2b + 3ab^2 + b^3',
      latex:'(a+b)^{3} = a^{3} + 3a^{2}b + 3ab^{2} + b^{3}', note:'Cube of a sum.' },
    { id:'cu_diff', name:'(a-b)^3', expansion:'a^3 - 3a^2b + 3ab^2 - b^3',
      latex:'(a-b)^{3} = a^{3} - 3a^{2}b + 3ab^{2} - b^{3}', note:'Cube of a difference.' },
    { id:'sum_cu', name:'a^3+b^3', expansion:'(a+b)(a^2-ab+b^2)',
      latex:'a^{3}+b^{3} = (a+b)(a^{2}-ab+b^{2})', note:'Sum of cubes.' },
    { id:'diff_cu', name:'a^3-b^3', expansion:'(a-b)(a^2+ab+b^2)',
      latex:'a^{3}-b^{3} = (a-b)(a^{2}+ab+b^{2})', note:'Difference of cubes.' },
    { id:'force', name:'F=ma', expansion:'F = m*a',
      latex:'F = m a', note:'Newton second law.' },
    { id:'quad', name:'quadratic formula',
      expansion:'x = (-b ± sqrt(b^2-4ac))/(2a)',
      latex:'x = \\frac{-b \\pm \\sqrt{b^{2}-4ac}}{2a}',
      note:'Roots of ax^2+bx+c=0.' },
    { id:'gamma', name:'Gamma', expansion:'Gamma(n) = (n-1)!',
      latex:'\\Gamma(n)=(n-1)!', note:'Gamma function.' }
  ];
  function matchIdentity(text) {
    var s = String(text || '').toLowerCase().replace(/\s+/g, '');
    for (var i = 0; i < IDENTITIES.length; i++) {
      var id = IDENTITIES[i];
      if (s.indexOf(id.name.replace(/\s+/g, '').toLowerCase()) >= 0 ||
          s.indexOf(id.id) >= 0) return id;
    }
    if (/square/.test(s)) return IDENTITIES[0];
    if (/force|newton/.test(s)) return IDENTITIES[7];
    if (/quadratic/.test(s)) return IDENTITIES[8];
    return null;
  }
  var SPECIAL_OPERATORS = [
    ['delta_function','Delta Function (Δ)'],['gamma_function','Gamma Function (Γ)'],
    ['zeta_function','Zeta Function (ζ)'],['gravitational_constant','Gravitational Constant (G)'],
    ['planck_constant',"Planck's Constant (h)"],['speed_of_light','Speed of Light (c)'],
    ['boltzmann_constant','Boltzmann Constant (kB)'],['elementary_charge','Elementary Charge (e)']];
  var MATH_OPERATIONS = [
    ['add','Addition (+)'],['subtract','Subtraction (-)'],['multiply','Multiplication (*)'],
    ['divide','Division (/)'],['power','Exponent (^)'],['sqrt','Square Root (√)'],
    ['log','Logarithm (log)'],['sin','Sine (sin)'],['cos','Cosine (cos)'],['tan','Tangent (tan)']];
  var PHYSICS_FIELDS = [
    ['mass','Mass'],['volume','Volume'],['weight','Weight'],['density','Density'],
    ['temperature','Temperature'],['velocity','Velocity'],['acceleration','Acceleration'],
    ['force','Force'],['energy','Energy'],['power','Power'],['pressure','Pressure'],
    ['frequency','Frequency']];
  function applySpecial(id) {
    switch (id) {
      case 'gravitational_constant': return CONSTS.G;
      case 'planck_constant': return CONSTS.h;
      case 'speed_of_light': return CONSTS.c;
      case 'boltzmann_constant': return CONSTS.kB;
      case 'elementary_charge': return CONSTS.qe;
      default: return null;
    }
  }

  /* ---------------- workspace + BRPN batch (iOS BRPNMathBatch) -- */
  function createWorkspace() {
    return { env: {}, contexts: {}, notes: [], identitiesUsed: [] };
  }
  var workspace = createWorkspace();
  try {
    var saved = global.localStorage &&
      global.localStorage.getItem('autumn.math.workspace.v1');
    if (saved) workspace = Object.assign(createWorkspace(), JSON.parse(saved));
  } catch (e) { /* fresh workspace */ }
  function persistWorkspace() {
    try {
      if (global.localStorage) {
        global.localStorage.setItem('autumn.math.workspace.v1',
          JSON.stringify(workspace));
      }
    } catch (e) { /* storage unavailable */ }
  }
  function assignContext(ctx, ws) {
    ws = ws || workspace;
    ws.contexts[ctx.name] = ctx;
    var spec = ctx.specialOperator && applySpecial(ctx.specialOperator);
    if (spec !== null && spec !== undefined) ws.env[ctx.name] = spec;
    if (ctx.valueExpr) {
      var node = parseNode(ctx.valueExpr);
      var v = node && evaluate(node, ws.env);
      if (v !== null && v !== undefined) ws.env[ctx.name] = v;
    }
    if (ws === workspace) persistWorkspace();
    return ws;
  }
  function contextSummary(ctx) {
    var bits = [ctx.specialOperator, ctx.physicsField, ctx.mathOperation]
      .filter(Boolean);
    return ctx.name + (ctx.valueExpr ? ' = ' + ctx.valueExpr : '') +
      '  [' + (bits.length ? bits.join(' · ') : '—') + ']';
  }
  /* Solve equation l = r for its single unknown (linear/quadratic
   * via sampling coefficients), given env for the rest. */
  function solveEquation(stmt, env) {
    var vars = variables(stmt.l).concat(variables(stmt.r))
      .filter(function (v, i, a) { return a.indexOf(v) === i; })
      .filter(function (v) {
        return !Object.prototype.hasOwnProperty.call(env, v);
      });
    if (vars.length !== 1) return null;
    var x = vars[0];
    function f(val) {
      var e = Object.assign({}, env); e[x] = val;
      var l = evaluate(stmt.l, e), r = evaluate(stmt.r, e);
      return (l === null || r === null) ? null : l - r;
    }
    var f0 = f(0), f1 = f(1), f2 = f(2);
    if (f0 === null || f1 === null || f2 === null) return null;
    var a = (f2 - 2 * f1 + f0) / 2, b = f1 - f0 - a, c = f0;
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) < 1e-12) return null;
      return { variable: x, roots: [-c / b] };
    }
    var disc = b * b - 4 * a * c;
    if (disc < 0) return { variable: x, roots: [], discriminant: disc };
    var sq = Math.sqrt(disc);
    var roots = disc < 1e-12 ? [-b / (2 * a)] :
      [(-b + sq) / (2 * a), (-b - sq) / (2 * a)];
    return { variable: x, roots: roots, discriminant: disc };
  }
  /* 3-pass batch: foundation assigns (dependency order), reflex
   * sort, performance execute; report in original order. */
  function solveBatch(lines, ws) {
    ws = ws || workspace;
    var stmts = lines.map(function (line) {
      return { line: String(line).trim(), stmt: parse(line) };
    }).filter(function (x) { return x.line; });
    var pending = stmts.filter(function (x) {
      return x.stmt && x.stmt.kind === 'assign';
    });
    var circular = [], guard = 0;
    while (pending.length && guard++ < 100) {
      var progressed = false;
      pending = pending.filter(function (x) {
        var deps = variables(x.stmt.node).filter(function (v) {
          return !Object.prototype.hasOwnProperty.call(ws.env, v) &&
            !isConst(v);
        });
        if (deps.length) return true;
        var v = evaluate(x.stmt.node, ws.env);
        if (v !== null) { ws.env[x.stmt.name] = v; progressed = true; }
        return false;
      });
      if (!progressed) break;
    }
    circular = pending.map(function (x) { return x.stmt.name; });
    var out = [], identities = [];
    stmts.forEach(function (x) {
      var st = x.stmt;
      var id = matchIdentity(x.line);
      if (id && identities.indexOf(id.id) < 0) identities.push(id.id);
      if (!st || st.kind === 'text') {
        out.push(x.line + (id ? '  →  ' + id.latex + '  (' + id.note + ')' : ''));
        return;
      }
      if (st.kind === 'assign') {
        var v = Object.prototype.hasOwnProperty.call(ws.env, st.name) ?
          ws.env[st.name] : evaluate(st.node, ws.env);
        out.push(st.name + ' = ' + format(v) +
          '   [' + stmtLatex(st) + ']');
        return;
      }
      if (st.kind === 'equation') {
        var sol = solveEquation(st, ws.env);
        if (sol && sol.roots.length) {
          sol.roots.forEach(function (r) { ws.env[sol.variable] = r; });
          out.push(sol.variable + ' = ' +
            sol.roots.map(format).join('  or  ') +
            '   [' + stmtLatex(st) + ']');
        } else {
          var lv = evaluate(st.l, ws.env), rv = evaluate(st.r, ws.env);
          out.push(stmtLatex(st) + '   →   ' + format(lv) +
            (rv !== null && lv !== null ?
              (Math.abs(lv - rv) < 1e-9 ? ' ✓ balanced' : ' ≠ ' + format(rv)) : ''));
        }
        return;
      }
      var val = evaluate(st.node, ws.env);
      out.push(x.line + ' = ' + format(val) +
        '   [' + stmtLatex(st) + ']');
    });
    if (circular.length) {
      out.push('Circular/unresolved dependencies: ' + circular.join(', '));
    }
    identities.forEach(function (id) {
      if (ws.identitiesUsed.indexOf(id) < 0) ws.identitiesUsed.push(id);
    });
    ws.notes.push({ ts: new Date().toISOString(),
      prompt: lines.join('; '), report: out.join('\n') });
    if (ws === workspace) persistWorkspace();
    return { report: out.join('\n'), lines: out, env: ws.env,
      circular: circular, identities: identities };
  }

  /* ---------------- exports (iOS canvas export menu) ------------ */
  function exportTex(title, source) {
    return '% Autumn / Sentient Journal LaTeX export\n' +
      '\\documentclass{article}\n\\usepackage{amsmath}\n' +
      '\\begin{document}\n\\section*{' + title + '}\n\\[\n' +
      source + '\n\\]\n\\end{document}\n';
  }
  function exportMathML(source) {
    var stmt = parse(source);
    return stmt && stmt.kind !== 'text' ? toMathML(stmt, true) :
      toMathML({ kind: 'text', text: source }, true);
  }
  function exportSvg(source) {
    var lines = pretty(source).split('\n')
      .map(function (l) { return l.trim(); }).filter(Boolean);
    if (!lines.length) lines = [' '];
    var fontSize = 28, lineHeight = fontSize * 1.35, padding = 16;
    var maxChars = Math.max.apply(null, lines.map(function (l) { return l.length; }));
    var width = Math.max(Math.ceil(maxChars * fontSize * 0.55 + padding * 2), 120);
    var height = Math.max(Math.ceil(lines.length * lineHeight + padding * 2), 64);
    var texts = lines.map(function (line, i) {
      return '<text x="' + (width / 2) + '" y="' +
        (padding + fontSize + i * lineHeight) +
        '" text-anchor="middle" font-family="Georgia, \'Times New Roman\', serif" ' +
        'font-size="' + fontSize + '" fill="#FFFFFF">' +
        escHtml(line) + '</text>';
    }).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + width +
      '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height +
      '">\n<!-- Autumn LaTeX canvas — vector export; transparent bg -->\n' +
      texts + '\n</svg>\n';
  }
  function csvCell(s) { return '"' + String(s).replace(/"/g, '""') + '"'; }
  function exportCsv(title, source, note, ws) {
    ws = ws || workspace;
    var rows = ['kind,name,value',
      'title,' + csvCell(title) + ',',
      'latex,' + csvCell(source) + ',',
      'note,' + csvCell(note || '') + ','];
    Object.keys(ws.env).sort().forEach(function (k) {
      rows.push('variable,' + csvCell(k) + ',' + ws.env[k]);
    });
    IDENTITIES.forEach(function (id) {
      rows.push('identity,' + csvCell(id.name) + ',' + csvCell(id.expansion));
    });
    return rows.join('\n') + '\n';
  }
  function download(filename, text, mime) {
    if (typeof document === 'undefined') return false;
    var blob = new Blob([text], { type: mime || 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    return true;
  }

  /* ---------------- shell64 learning + chat commands ------------ */
  function learnMath(prompt, report) {
    try {
      var learn = global.Shell64Learn;
      if (learn && typeof learn.operate === 'function') {
        // Structural condensation through the same socket as chat;
        // fire-and-forget, never blocks the solve.
        var p = learn.operate('math: ' + prompt, { source: 'math' });
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) { /* learning is best-effort */ }
    workspace.notes.push({ ts: new Date().toISOString(),
      prompt: prompt, report: report });
    persistWorkspace();
  }
  var ADVANCED = '\\Delta = b^{2}-4ac,\\quad ' +
    'x = \\frac{-b \\pm \\sqrt{\\Delta}}{2a},\\quad ' +
    '(a+b)^{3} = a^{3}+3a^{2}b+3ab^{2}+b^{3},\\quad ' +
    'F = m a,\\quad \\Gamma(n)=(n-1)!';
  /* Returns {reply, open:'canvas'|'solver'|null, seed} or null. */
  function handleCommand(text) {
    var raw = String(text || '').trim();
    var low = raw.toLowerCase();
    if (/^(open\s+)?(fx|math solver|context assignment)\b/.test(low)) {
      return { reply: 'Opening the Math Solver — assign variables, ' +
        'contexts, and solve batches. Try: m = 2; a = 3; F = m*a',
        open: 'solver' };
    }
    if (/^(show|render|draw|open)\b.*\blatex\b/.test(low) ||
        /^latex\s+(example|advanced)\b/.test(low)) {
      var adv = /advanced/.test(low);
      var id = matchIdentity(raw);
      var seed = adv ? ADVANCED : (id ? id.latex : IDENTITIES[0].latex);
      return { reply: 'LaTeX Canvas:\n$$' + seed + '$$',
        open: 'canvas', seed: seed };
    }
    var m = /^latex\s*[:=]?\s+([\s\S]+)$/i.exec(raw);
    if (m) {
      return { reply: '$$' + m[1].trim() + '$$',
        open: null, seed: m[1].trim() };
    }
    m = /^(?:solve|calculate|compute)\s+([\s\S]+)$/i.exec(raw);
    if (m) {
      var lines = m[1].split(/[;\n]/).map(function (s) { return s.trim(); })
        .filter(Boolean);
      var result = solveBatch(lines);
      learnMath(raw, result.report);
      var display = lines.map(function (l) {
        var st = parse(l);
        return st && st.kind !== 'text' ? '$$' + stmtLatex(st) + '$$' : '';
      }).filter(Boolean).join('\n');
      return { reply: (display ? display + '\n' : '') + result.report,
        open: null };
    }
    return null;
  }

  /* ---------------- overlays (canvas + solver) ------------------ */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function overlay(id, title) {
    var back = el('div', 'aut-math-backdrop'); back.id = id;
    var card = el('div', 'aut-math-card');
    var head = el('div', 'aut-math-head');
    head.appendChild(el('span', 'aut-math-title', title));
    var close = el('button', 'aut-math-close', '✕');
    close.type = 'button';
    close.addEventListener('click', function () { back.remove(); });
    head.appendChild(close);
    var body = el('div', 'aut-math-body');
    card.appendChild(head); card.appendChild(body);
    back.appendChild(card);
    back.addEventListener('click', function (ev) {
      if (ev.target === back) back.remove();
    });
    document.body.appendChild(back);
    return { back: back, head: head, body: body };
  }
  function sendToChat(text) {
    // Content sent to chat is the user giving Autumn something to
    // utilize: post it as a user message and dispatch autumn:content
    // so the journal/operate loop acknowledges, interprets/solves,
    // and replies. (Previously posted as Autumn herself, so she
    // never responded.)
    try {
      if (typeof global.msgs === 'function') {
        global.msgs().push({ role: 'user', text: text,
          ts: new Date().toISOString(), id: 'math-' + Date.now(),
          grammarMeta: 'Sent to Autumn · LaTeX' });
        if (typeof global.renderMessages === 'function') global.renderMessages();
        if (typeof global.saveState === 'function') global.saveState();
        if (typeof global.dispatchEvent === 'function' &&
            typeof CustomEvent !== 'undefined') {
          global.dispatchEvent(new CustomEvent('autumn:content', {
            detail: { text: text, source: 'latex-send-to-chat' } }));
        }
        return true;
      }
    } catch (e) { /* fall through */ }
    var input = document.getElementById('chat-input');
    if (input) { input.value = text; input.focus(); return true; }
    return false;
  }
  function openCanvas(seed) {
    if (typeof document === 'undefined') return false;
    var old = document.getElementById('aut-latex-canvas');
    if (old) old.remove();
    var ui = overlay('aut-latex-canvas', 'LATEX CANVAS');
    var title = el('input', 'aut-math-input'); title.value = 'Algebra identity';
    title.setAttribute('aria-label', 'Title');
    var preview = el('div', 'aut-math-preview');
    var source = el('textarea', 'aut-math-source');
    source.value = seed || IDENTITIES[0].latex;
    source.setAttribute('aria-label', 'LaTeX source');
    var note = el('div', 'aut-math-note');
    function refresh() {
      preview.innerHTML = renderLatexFragment(source.value, true);
    }
    source.addEventListener('input', refresh);
    var row = el('div', 'aut-math-row');
    [['Example (a+b)²', IDENTITIES[0]], ['F = ma', IDENTITIES[7]],
     ['Quadratic', IDENTITIES[8]]].forEach(function (pair) {
      var b = el('button', 'aut-math-btn', pair[0]); b.type = 'button';
      b.addEventListener('click', function () {
        source.value = pair[1].latex; title.value = pair[1].name;
        note.textContent = pair[1].note; refresh();
      });
      row.appendChild(b);
    });
    var adv = el('button', 'aut-math-btn', 'Advanced'); adv.type = 'button';
    adv.addEventListener('click', function () {
      source.value = ADVANCED; title.value = 'Advanced LaTeX';
      note.textContent = 'Discriminant, quadratic, cube identity, Newton II, Gamma.';
      refresh();
    });
    row.appendChild(adv);
    var exportsRow = el('div', 'aut-math-row');
    [['.tex', function () { download('autumn-math.tex', exportTex(title.value, source.value)); }],
     ['.mml', function () { download('autumn-math.mml', exportMathML(source.value), 'application/mathml+xml'); }],
     ['.svg', function () { download('autumn-math.svg', exportSvg(source.value), 'image/svg+xml'); }],
     ['.csv', function () { download('autumn-math.csv', exportCsv(title.value, source.value, note.textContent), 'text/csv'); }],
     ['Send to Chat', function () {
        sendToChat('$$' + source.value + '$$'); ui.back.remove();
      }]].forEach(function (pair) {
      var b = el('button', 'aut-math-btn', pair[0]); b.type = 'button';
      b.addEventListener('click', pair[1]);
      exportsRow.appendChild(b);
    });
    // Symbol input helpers (iOS keyboard-accessory parity).
    var symbols = el('div', 'aut-math-row aut-math-symbols');
    ['\\frac{}{}', '\\sqrt{}', '^{2}', '_{}', '\\pi', '\\Delta',
     '\\Gamma', '\\pm', '\\cdot', '\\times', '\\alpha', '\\theta']
      .forEach(function (sym) {
        var b = el('button', 'aut-math-btn', pretty(sym) || sym);
        b.type = 'button'; b.title = sym;
        b.addEventListener('click', function () {
          var pos = source.selectionStart || source.value.length;
          source.value = source.value.slice(0, pos) + sym +
            source.value.slice(pos);
          source.focus(); refresh();
        });
        symbols.appendChild(b);
      });
    ui.body.appendChild(title); ui.body.appendChild(preview);
    ui.body.appendChild(el('label', 'aut-math-label', 'LaTeX source'));
    ui.body.appendChild(source); ui.body.appendChild(symbols);
    ui.body.appendChild(note); ui.body.appendChild(row);
    ui.body.appendChild(exportsRow);
    refresh();
    return true;
  }
  function openSolver(seed) {
    if (typeof document === 'undefined') return false;
    var old = document.getElementById('aut-math-solver');
    if (old) old.remove();
    var ui = overlay('aut-math-solver', 'MATH SOLVER & CONTEXT');
    var latexBtn = el('button', 'aut-math-btn', 'LATEX'); latexBtn.type = 'button';
    ui.head.insertBefore(latexBtn, ui.head.lastChild);
    var equation = el('textarea', 'aut-math-source');
    equation.value = seed || 'F = m * a';
    equation.setAttribute('aria-label', 'Equation / formula');
    latexBtn.addEventListener('click', function () {
      var st = parse(equation.value);
      openCanvas(st && st.kind !== 'text' ? stmtLatex(st) : equation.value);
    });
    var varSelect = el('select', 'aut-math-input');
    var valueText = el('input', 'aut-math-input');
    valueText.placeholder = 'numerical value or expression';
    function refreshVars() {
      var stmt = parse(equation.value);
      var vars = [];
      if (stmt) {
        if (stmt.kind === 'expr') vars = variables(stmt.node);
        else if (stmt.kind === 'assign') vars = variables(stmt.node).concat([stmt.name]);
        else if (stmt.kind === 'equation') {
          vars = variables(stmt.l).concat(variables(stmt.r));
        }
      }
      vars = vars.filter(function (v, i, a) { return a.indexOf(v) === i; }).sort();
      varSelect.innerHTML = '';
      varSelect.appendChild(new Option('-- Variable --', ''));
      vars.forEach(function (v) { varSelect.appendChild(new Option(v, v)); });
    }
    equation.addEventListener('input', refreshVars);
    function picker(items, label) {
      var sel = el('select', 'aut-math-input');
      sel.appendChild(new Option('-- ' + label + ' --', ''));
      items.forEach(function (it) { sel.appendChild(new Option(it[1], it[0])); });
      return sel;
    }
    var specialSel = picker(SPECIAL_OPERATORS, 'Special Operator');
    var mathSel = picker(MATH_OPERATIONS, 'Math Operation');
    var physicsSel = picker(PHYSICS_FIELDS, 'Physics Field');
    var report = el('pre', 'aut-math-report', 'No contexts assigned yet.');
    function refreshReport() {
      var ctxs = Object.keys(workspace.contexts).map(function (k) {
        return contextSummary(workspace.contexts[k]);
      });
      report.textContent = ctxs.length ? ctxs.join('\n') :
        'No contexts assigned yet.';
    }
    var row1 = el('div', 'aut-math-row');
    var assignBtn = el('button', 'aut-math-btn', 'Assign ↓'); assignBtn.type = 'button';
    assignBtn.addEventListener('click', function () {
      if (!varSelect.value) return;
      assignContext({ name: varSelect.value,
        specialOperator: specialSel.value || undefined,
        mathOperation: mathSel.value || undefined,
        physicsField: physicsSel.value || undefined,
        valueExpr: valueText.value || undefined });
      refreshReport();
    });
    var clearBtn = el('button', 'aut-math-btn', 'Clear'); clearBtn.type = 'button';
    clearBtn.addEventListener('click', function () {
      if (!varSelect.value) return;
      delete workspace.contexts[varSelect.value];
      delete workspace.env[varSelect.value];
      persistWorkspace(); refreshReport();
    });
    row1.appendChild(varSelect); row1.appendChild(assignBtn);
    row1.appendChild(clearBtn);
    var row2 = el('div', 'aut-math-row');
    row2.appendChild(el('label', 'aut-math-label', 'Value'));
    row2.appendChild(valueText);
    var row3 = el('div', 'aut-math-row');
    var solveBtn = el('button', 'aut-math-btn aut-math-primary', 'Solve Batch');
    solveBtn.type = 'button';
    solveBtn.addEventListener('click', function () {
      var lines = equation.value.split(/[;\n]/)
        .map(function (s) { return s.trim(); }).filter(Boolean);
      var result = solveBatch(lines);
      report.textContent = result.report;
      learnMath(equation.value, result.report);
    });
    var sendBtn = el('button', 'aut-math-btn', 'Send to Chat');
    sendBtn.type = 'button';
    sendBtn.addEventListener('click', function () {
      sendToChat(report.textContent); ui.back.remove();
    });
    row3.appendChild(solveBtn); row3.appendChild(sendBtn);
    ui.body.appendChild(el('label', 'aut-math-label', 'Equation / Formula'));
    ui.body.appendChild(equation); ui.body.appendChild(row1);
    ui.body.appendChild(row2); ui.body.appendChild(specialSel);
    ui.body.appendChild(mathSel); ui.body.appendChild(physicsSel);
    ui.body.appendChild(report); ui.body.appendChild(row3);
    refreshVars(); refreshReport();
    return true;
  }

  /* ---------------- chat wiring --------------------------------- */
  function pushPair(userText, reply) {
    try {
      if (typeof global.msgs !== 'function') return false;
      var list = global.msgs();
      list.push({ role: 'user', text: userText,
        ts: new Date().toISOString(), id: 'math-u-' + Date.now() });
      list.push({ role: 'autumn', text: reply,
        ts: new Date().toISOString(), id: 'math-a-' + Date.now(),
        grammarMeta: 'LaTeX · Math Solver' });
      if (typeof global.renderMessages === 'function') global.renderMessages();
      if (typeof global.saveState === 'function') global.saveState();
      return true;
    } catch (e) { return false; }
  }
  function installChatCommands() {
    if (typeof document === 'undefined') return false;
    var input = document.getElementById('chat-input');
    if (!input || input.__autumnLatex) return !!input;
    input.__autumnLatex = true;
    function maybe(ev) {
      var text = input.value ? input.value.trim() : '';
      if (!text) return;
      var cmd = handleCommand(text);
      if (!cmd) return;
      ev.preventDefault(); ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      input.value = '';
      pushPair(text, cmd.reply);
      if (cmd.open === 'canvas') openCanvas(cmd.seed);
      if (cmd.open === 'solver') openSolver(cmd.seed);
    }
    // Capture phase, registered after connectors' intercept; math
    // commands are explicit (latex/solve/open fx) so they win over
    // Ergo routing only for those exact forms.
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.shiftKey) maybe(ev);
    }, true);
    var sendBtn = document.getElementById('send-btn');
    if (sendBtn) sendBtn.addEventListener('click', maybe, true);
    return true;
  }
  /* Offline chat math: replace the KaTeX-CDN renderer hook with
   * MathML rendering over message text nodes. */
  function installRenderHook() {
    if (typeof document === 'undefined') return false;
    var previous = global._autumnRenderMath;
    global._autumnRenderMath = function (root) {
      if (!root || !root.querySelectorAll) return;
      var nodes = root.querySelectorAll('.msg-text-content');
      var rendered = 0;
      nodes.forEach(function (node) {
        if (node.__autMathDone) return;
        var text = node.textContent || '';
        if (!hasMath(text)) { node.__autMathDone = true; return; }
        // Only rewrite plain-text bubbles; rich HTML bubbles keep
        // the existing renderer to avoid clobbering cards/links.
        if (node.children.length && !node.querySelector('br')) return;
        node.innerHTML = renderTextToHtml(text).replace(/\n/g, '<br>');
        node.__autMathDone = true;
        rendered++;
      });
      if (!rendered && typeof previous === 'function') {
        try { previous(root); } catch (e) { /* CDN absent: fine */ }
      }
    };
    return true;
  }
  function mountButton() {
    if (typeof document === 'undefined') return false;
    if (document.getElementById('aut-latex-btn')) return true;
    var btn = el('button', 'aut-math-fx-btn', 'ƒx LATEX');
    btn.id = 'aut-latex-btn'; btn.type = 'button';
    btn.title = 'LaTeX Canvas & Math Solver';
    btn.addEventListener('click', function () { openCanvas(); });
    btn.addEventListener('contextmenu', function (ev) {
      ev.preventDefault(); openSolver();
    });
    // Anchor beside TOOLS so minimal-UI grouping files it under Tools.
    var tools = Array.prototype.slice.call(
      document.querySelectorAll('button')).filter(function (b) {
        return /^\s*TOOLS\s*$/.test(b.textContent || '');
      })[0];
    if (tools && tools.parentNode) {
      tools.parentNode.insertBefore(btn, tools.nextSibling);
    } else {
      btn.classList.add('aut-math-fx-floating');
      document.body.appendChild(btn);
    }
    return true;
  }
  function install() {
    installRenderHook();
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var okChat = installChatCommands();
      var okBtn = mountButton();
      if ((okChat && okBtn) || tries > 40) clearInterval(timer);
    }, 500);
  }

  var api = {
    parse: parse, parseNode: parseNode, evaluate: evaluate,
    variables: variables, format: format, normalize: normalize,
    toLatex: toLatex, stmtLatex: stmtLatex, toMathML: toMathML,
    pretty: pretty, renderLatexFragment: renderLatexFragment,
    renderTextToHtml: renderTextToHtml, hasMath: hasMath,
    identities: IDENTITIES, matchIdentity: matchIdentity,
    specialOperators: SPECIAL_OPERATORS, mathOperations: MATH_OPERATIONS,
    physicsFields: PHYSICS_FIELDS, applySpecial: applySpecial,
    createWorkspace: createWorkspace, workspace: workspace,
    assignContext: assignContext, contextSummary: contextSummary,
    solveEquation: solveEquation, solveBatch: solveBatch,
    exportTex: exportTex, exportMathML: exportMathML,
    exportSvg: exportSvg, exportCsv: exportCsv,
    handleCommand: handleCommand, sendToChat: sendToChat,
    openCanvas: openCanvas,
    openSolver: openSolver, ADVANCED: ADVANCED
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.AutumnLatex = api;
    if (typeof document !== 'undefined' &&
        global.AUTUMN_LATEX !== false) {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', install);
      } else install();
    }
  }
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
