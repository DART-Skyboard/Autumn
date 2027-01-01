/* Ash Tree order of operations — the core execution order, both platforms.
 *
 * 1. Buoyancy states first: Foundation -> Reflex -> Performance
 *    (buoyancy true = the pendulum holds its median; deviation is the
 *    emotional accent that triggers the reflex).
 * 2. Seven Natural Tools sheets (Maze Puzzle Envelope Hammer Stack
 *    Knife Scissors), each Verification/Allocation/Inbound/Outbound.
 * 3. Emotional states: neutral median, happy/sad poles, accents between
 *    with their own context and combined context.
 * 4. 63 FRP checks per allocation unit (per character / audio frame /
 *    image region) + sigma.
 * 5. Data kind: integer, string, or both (inbound and outbound).
 * 6. Natural Order ladder: math, physics, photosynthesis, senses —
 *    simultaneous working nodes reflex together.
 * 7. Reflex to solution (math / media / grammar / sensory).
 * 8. Learned state organized as shell64 reflex variable state,
 *    dynamically refined (mean-angle merge) in realtime.
 *
 * Journal is the neural network; the shell64 index is primary; the
 * socket connects all sources. execute() returns the ordered trace the
 * 3D tree animates: groups of simultaneous nodes, in actual order.
 */
(function (global) {
  'use strict';
  var TOOLS = ['Maze', 'Puzzle', 'Envelope', 'Hammer', 'Stack', 'Knife', 'Scissors'];
  var TOOL_KEYS = { Maze: 'm', Puzzle: 'p', Envelope: 'e', Hammer: 'h',
                    Stack: 's', Knife: 'k', Scissors: 'r' };
  var LADDER = ['Parentheses', 'Exponents', 'Multiplication', 'Division',
    'Addition', 'Subtraction', 'Mass', 'Volume', 'Weight', 'Density',
    'Temperature', 'Velocity', 'Photosynthesis', 'Touch', 'Taste',
    'Vision', 'Smell', 'Sound'];
  var LADDER_KIND = { Parentheses: 'math', Exponents: 'math',
    Multiplication: 'math', Division: 'math', Addition: 'math',
    Subtraction: 'math', Mass: 'physics', Volume: 'physics',
    Weight: 'physics', Density: 'physics', Temperature: 'physics',
    Velocity: 'physics', Photosynthesis: 'life', Touch: 'sense',
    Taste: 'sense', Vision: 'sense', Smell: 'sense', Sound: 'sense' };
  // Emotional accents between the poles: own context + combined context.
  var ACCENTS = [
    { name: 'joy', pole: 1, own: /\b(happy|joy|glad|delight|love|wonderful|great)\b/i },
    { name: 'hope', pole: 0.6, own: /\b(hope|wish|dream|tomorrow|future)\b/i },
    { name: 'calm', pole: 0.25, own: /\b(calm|quiet|gentle|rest|peace)\b/i },
    { name: 'curiosity', pole: 0.15, own: /\b(wonder|curious|why|how|what if)\b/i },
    { name: 'neutral', pole: 0, own: null },
    { name: 'concern', pole: -0.3, own: /\b(worried|afraid|anxious|risk|danger)\b/i },
    { name: 'sorrow', pole: -0.65, own: /\b(sad|sorrow|grief|lonely|miss|lost)\b/i },
    { name: 'anger', pole: -0.85, own: /\b(angry|furious|hate|broken|wrong)\b/i }
  ];

  function clampAngle(a) { return Math.max(-45, Math.min(45, a)); }

  function emotionOf(text, combinedText) {
    var hits = [];
    ACCENTS.forEach(function (a) {
      if (!a.own) return;
      var own = a.own.test(text || '');
      var combined = combinedText && combinedText !== text
        ? a.own.test(combinedText) : false;
      if (own || combined) {
        hits.push({ name: a.name, pole: a.pole,
                    context: own && combined ? 'own+combined'
                      : own ? 'own' : 'combined' });
      }
    });
    if (!hits.length) hits.push({ name: 'neutral', pole: 0, context: 'median' });
    var mean = hits.reduce(function (s, h) { return s + h.pole; }, 0) / hits.length;
    return { accents: hits, pole: mean,
             median: 'neutral', happyPole: 1, sadPole: -1 };
  }

  function dataKind(text, mediaKinds) {
    var hasInt = /\d/.test(text || '');
    var hasStr = /[A-Za-z]/.test(text || '');
    var kind = hasInt && hasStr ? 'both' : hasInt ? 'integer' : 'string';
    return { inbound: kind, outbound: kind,
             media: mediaKinds || [] };
  }

  function ladderWorking(text, mediaKinds, intent) {
    var t = String(text || '').toLowerCase();
    var working = [];
    function add(name) { if (working.indexOf(name) < 0) working.push(name); }
    if (/[()]/.test(t)) add('Parentheses');
    if (/\^|\*\*|squared|cubed|power/.test(t)) add('Exponents');
    if (/[*×x]\s*\d|\d\s*[*×]|multiply|times/.test(t)) add('Multiplication');
    if (/[/÷]|divide|per /.test(t)) add('Division');
    if (/\+|add|plus|sum/.test(t)) add('Addition');
    if (/[-−]|subtract|minus|difference/.test(t)) add('Subtraction');
    if (/\b(mass|kg|kilogram|gram)\b/.test(t)) add('Mass');
    if (/\b(volume|litre|liter|ml)\b/.test(t)) add('Volume');
    if (/\b(weight|weigh|lb|pound)\b/.test(t)) add('Weight');
    if (/\bdensity\b/.test(t)) add('Density');
    if (/\b(temperature|degrees|hot|cold|warm)\b/.test(t)) add('Temperature');
    if (/\b(velocity|speed|fast|slow|mph|km\/h)\b/.test(t)) add('Velocity');
    if (/\b(photosynthesis|plant|leaf|leaves|sunlight|grow)\b/.test(t)) add('Photosynthesis');
    if (/\b(touch|feel|texture|soft|rough)\b/.test(t)) add('Touch');
    if (/\b(taste|flavour|flavor|sweet|sour|salty)\b/.test(t)) add('Taste');
    if (/\b(see|look|image|picture|colour|color|vision)\b/.test(t) ||
        (mediaKinds || []).indexOf('image') >= 0) add('Vision');
    if (/\b(smell|scent|fragrance)\b/.test(t)) add('Smell');
    if (/\b(sound|hear|listen|music|voice|audio)\b/.test(t) ||
        (mediaKinds || []).indexOf('audio') >= 0) add('Sound');
    if (!working.length) {
      // Grammar conversation still reflexes through sense + structure.
      add('Vision'); add('Sound');
    }
    // Keep ladder order regardless of detection order.
    return LADDER.filter(function (n) { return working.indexOf(n) >= 0; });
  }

  function toolSheets(text, allocation) {
    var counts = {};
    TOOLS.forEach(function (t) { counts[t] = 0; });
    var chars = (allocation && allocation.characters) || [];
    chars.forEach(function (c) {
      var tool = c.tool || c.seedTool;
      if (tool && counts[tool] !== undefined) counts[tool]++;
    });
    if (!chars.length) {
      // Deterministic fallback: distribute by character code.
      String(text || '').split('').forEach(function (ch) {
        counts[TOOLS[ch.charCodeAt(0) % 7]]++;
      });
    }
    return TOOLS.map(function (tool) {
      return { tool: tool, key: TOOL_KEYS[tool], load: counts[tool],
               phases: ['Verification', 'Allocation', 'Inbound', 'Outbound'] };
    });
  }

  /* execute(input, ctx) -> { trace, buoyancy, emotion, kind, ladder,
   * tools, checks, learned } ; trace = ordered simultaneous groups. */
  function execute(input, ctx) {
    ctx = ctx || {};
    var text = String(input || '');
    var allocation = ctx.allocation || null;
    var emotion = emotionOf(text, ctx.combinedText || text);
    // Buoyancy: true when the pendulum holds near its neutral median;
    // deviation (accent) is what triggers the reflex.
    var deviation = emotion.pole;
    var buoyancy = {
      foundation: 1 - Math.abs(deviation) * 0.5,
      reflex: deviation,
      performance: Math.abs(deviation),
      true: Math.abs(deviation) < 0.2,
      angle: clampAngle(deviation * 45)
    };
    var tools = toolSheets(text, allocation);
    var units = ctx.units != null ? ctx.units
      : Math.max(1, (allocation && allocation.characters
          ? allocation.characters.length : text.length));
    var checks = { perUnit: 63, units: units, total: 63 * units,
                   sigma: clampAngle(buoyancy.angle) };
    var kind = dataKind(text, ctx.mediaKinds);
    var ladder = ladderWorking(text, ctx.mediaKinds, ctx.intent);
    var solutionKind = ladder.some(function (n) { return LADDER_KIND[n] === 'math'; })
      ? 'math'
      : (ctx.mediaKinds && ctx.mediaKinds.length) ? 'media'
      : ladder.some(function (n) { return LADDER_KIND[n] === 'sense'; })
        ? 'sensory' : 'grammar';

    var trace = [
      { stage: 'buoyancy', simultaneous: false,
        nodes: ['Master Buoyancy Reflex Pendulum Logic Sentience Journal Node'] },
      { stage: 'foundation-reflex-performance', simultaneous: true,
        nodes: ['Verification', 'Allocation', 'Outbound'],
        buoyancy: buoyancy },
      { stage: 'natural-tools', simultaneous: true,
        nodes: tools.filter(function (t) { return t.load > 0; })
                    .map(function (t) { return t.tool; }) },
      { stage: 'emotional-states', simultaneous: true,
        nodes: emotion.accents.map(function (a) { return a.name; }),
        emotion: emotion },
      { stage: 'frp-63-checks', simultaneous: false,
        nodes: ['Verification'], checks: checks },
      { stage: 'data-kind', simultaneous: true,
        nodes: ['Inbound Integer, String or Both',
                'Outbound Integer, String or Both'], kind: kind },
      { stage: 'natural-order', simultaneous: true, nodes: ladder },
      { stage: 'reflex-solution', simultaneous: false,
        nodes: ['AI Output Prompt'], solution: solutionKind },
      { stage: 'learned-shell64', simultaneous: false,
        nodes: ['Sentience Journal'] }
    ];
    // Learned shell64 reflex variable state: one state per working
    // tool/ladder node, Tool Radian angle from buoyancy + load,
    // dynamically refined by mean-angle merge in the socket/learn loop.
    var learned = tools.filter(function (t) { return t.load > 0; })
      .map(function (t) {
        return { tool: t.key, angle: clampAngle(buoyancy.angle +
                   Math.min(20, t.load)), kind: kind.inbound,
                 reflex: 'variable-state' };
      }).concat(ladder.map(function (n) {
        return { node: n, kind: LADDER_KIND[n],
                 angle: clampAngle(buoyancy.angle), reflex: 'variable-state' };
      }));
    var result = { trace: trace, buoyancy: buoyancy, emotion: emotion,
             kind: kind, ladder: ladder, tools: tools, checks: checks,
             solution: solutionKind, learned: learned };
    result.propagation = propagate(result);
    return result;
  }


  /* 25 LEATR Orders (radicaldeepscale.com/leatr-cbs.html):
   * 1-7 Natural Tools, 8-13 math, 14-20 physics+photosynthesis
   * (first 20 handle any app), 21-25 senses (AI). Each tool wraps in
   * its encoding equation (xa²√xa)±1: open (xa²√xa)-1, close +1. */
  var ORDERS25 = [
    ['Maze','(ma²√ma)±1','NATURAL TOOL'],['Puzzle','(pa²√pa)±1','NATURAL TOOL'],
    ['Envelope','(ea²√ea)±1','NATURAL TOOL'],['Hammer','(ha²√ha)±1','NATURAL TOOL'],
    ['Stick','(sa²√sa)±1','NATURAL TOOL'],['Knife','(ka²√ka)±1','NATURAL TOOL'],
    ['Scissors','(ra²√ra)±1','NATURAL TOOL'],
    ['Parentheses/Geometry','( )','MATH'],['Exponents','x^n','MATH'],
    ['Multiplication','x × y','MATH'],['Division','x ÷ y','MATH'],
    ['Addition','x + y','MATH'],['Subtraction','x - y','MATH'],
    ['Mass','m = ρV','PHYSICS'],['Volume','V = lwh','PHYSICS'],
    ['Weight','W = mg','PHYSICS'],['Density','ρ = m/V','PHYSICS'],
    ['Temperature','T → ΔE','PHYSICS'],['Velocity','v = Δx/Δt','PHYSICS'],
    ['Photosynthesis','6CO₂+6H₂O','PHYSICS'],
    ['Touch','∂P/∂t','SENSES (AI)'],['Taste','chem→signal','SENSES (AI)'],
    ['Vision','I(x,y,t)','SENSES (AI)'],['Smell','mol→signal','SENSES (AI)'],
    ['Hear','p(t)→f','SENSES (AI)']
  ].map(function (o, i) {
    return { n: i + 1, name: o[0], eq: o[1], group: o[2],
             app: i < 20, sense: i >= 20 };
  });
  function switchEq(toolKey, open) {
    return '(' + toolKey + 'a²√' + toolKey + 'a)' + (open ? '-1' : '+1');
  }
  /* Double-tagged isolated layers: {{outer}} environment isolation,
   * [[inner]] script identity, [poly:] math/physics, [net:] network.
   * Nothing crosses layers. */
  var LAYERS = ['SILICON / CHIP', 'OUTER TAG {{}}', 'INNER TAG [[]]',
    'POLY CONTAINER [poly:]', 'NET LAYER [net:]', 'COMPILER FRAME',
    '25 OOO EXECUTION', 'OUTPUT / APPLICATION'];
  function parseTags(src) {
    var outer = [], inner = [], poly = [], net = [];
    String(src || '').replace(/\{\{([^}]+)\}\}/g, function (_, t) { outer.push(t.trim()); return _; });
    String(src || '').replace(/\[\[([^\]]+)\]\]/g, function (_, t) { inner.push(t.trim()); return _; });
    String(src || '').replace(/\[poly:\s*([^\]]+)\]/g, function (_, t) { poly.push(t.trim()); return _; });
    String(src || '').replace(/\[net:\s*([^\]]+)\]/g, function (_, t) { net.push(t.trim()); return _; });
    return { outer: outer, inner: inner, poly: poly, net: net,
             isolated: outer.length > 0 && inner.length > 0 };
  }
  /* Ash language (dartide / leatr-tutorial structure): node blocks
   * (Name):-: { {{env}} [[owner]] with var (x) { irin (...) place /
   * when / thenplace } irout (...) }|';'| */
  function parseAsh(src) {
    var text = String(src || '');
    var tags = parseTags(text);
    var nodes = [];
    var re = /\(([A-Za-z][A-Za-z0-9_]*)\)\s*:-:\s*\{/g, m;
    while ((m = re.exec(text))) {
      var start = m.index;
      var end = text.indexOf("}|';'|", start);
      var body = text.slice(start, end >= 0 ? end + 6 : text.length);
      var vars = [];
      body.replace(/var\s*\(([A-Za-z0-9_]+)\)/g, function (_, v) {
        if (vars.indexOf(v) < 0) vars.push(v); return _;
      });
      nodes.push({
        name: m[1], vars: vars,
        irin: /\birin\b/.test(body), irout: /\birout\b/.test(body),
        places: (body.match(/\bthenplace\b|\bplace\b/g) || []).length,
        whens: (body.match(/\bwhen\b/g) || []).length,
        tags: parseTags(body),
        closed: end >= 0
      });
    }
    return { tags: tags, nodes: nodes,
             imports: (text.match(/import\s*\(([^)]+)\)/g) || []) };
  }
  /* Run Ash source through the core order: buoyancy -> tool sheets
   * wrapped in switch equations -> emotion -> 63 checks -> kind ->
   * 25 orders -> solution. Returns trace for the 3D tree. */
  function runAsh(src, ctx) {
    var parsed = parseAsh(src);
    var base = execute(src, ctx || {});
    var toolWrap = TOOLS.map(function (t) {
      var key = TOOL_KEYS[t] || t[0].toLowerCase();
      return { tool: t, open: switchEq(key, true), close: switchEq(key, false) };
    });
    var orders = ORDERS25.map(function (o) {
      var active = o.group === 'NATURAL TOOL' ||
        base.ladder.indexOf(o.name) >= 0 ||
        (o.name === 'Hear' && base.ladder.indexOf('Sound') >= 0) ||
        (o.name === 'Parentheses/Geometry' && base.ladder.indexOf('Parentheses') >= 0);
      return { n: o.n, name: o.name, eq: o.eq, group: o.group, active: active };
    });
    return { parsed: parsed, orders: orders, toolWrap: toolWrap,
             layers: LAYERS, trace: base.trace, buoyancy: base.buoyancy,
             emotion: base.emotion, kind: base.kind, checks: base.checks,
             solution: base.solution, learned: base.learned };
  }


  /* Reflex-instance propagation model (NOT weighted feedforward
   * layers): each Ash Tree neuron is a FULL reflex instance — it
   * carries the whole order of operations inside itself. The network
   * BUILDS rather than determines/matches: execution starts as ONE
   * instance and propagates more instances across the chain only as
   * orders of operation are needed to solve. Buoyancy's natural order
   * is the reflexive shell around the orders. An instance spawns a
   * child instance for each order it must run; children that solve
   * locally spawn nothing further. */
  function propagate(result) {
    var instances = [];
    var nextId = 0;
    function spawn(order, parent, depth) {
      var inst = { id: nextId++, order: order, parent: parent,
                   depth: depth, children: [],
                   buoyancy: result.buoyancy.angle };
      instances.push(inst);
      if (parent != null) instances[parent].children.push(inst.id);
      return inst;
    }
    // One root instance: the whole reflex, buoyancy shell first.
    var root = spawn('buoyancy-shell', null, 0);
    // Foundation/Reflex/Performance inside the root shell.
    ['Foundation', 'Reflex', 'Performance'].forEach(function (phase) {
      spawn(phase, root.id, 1);
    });
    // Tool sheets only where load exists.
    result.tools.filter(function (t) { return t.load > 0; })
      .forEach(function (t) {
        var ti = spawn('tool:' + t.tool, root.id, 1);
        t.phases.forEach(function (ph) { spawn(ph, ti.id, 2); });
      });
    // Emotional accents actually present.
    result.emotion.accents.forEach(function (a) {
      spawn('emotion:' + a.name, root.id, 1);
    });
    // 63-check instance (per allocation, sigma).
    spawn('frp-63-checks', root.id, 1);
    // Data-kind instance.
    spawn('data-kind:' + result.kind.inbound, root.id, 1);
    // Ladder orders only as needed to solve — this is the chain
    // propagating: each working order spawns from the previous.
    var prev = root.id;
    result.ladder.forEach(function (name) {
      var inst = spawn('order:' + name, prev, 1);
      prev = inst.id;
    });
    spawn('solution:' + result.solution, prev, 1);
    spawn('learned-shell64-state', root.id, 1);
    return { instances: instances, count: instances.length,
             model: 'reflex-instance-propagation' };
  }


  /* Ash Canvas data mapping: a user-sculpted map sent for execution
   * manipulates the neural network data directly. Nodes (Natural
   * Tools) -> tool sheets with load; shell links (geo/mar/aero) ->
   * buoyancy Foundation/Reflex/Performance weights; emo socket ->
   * emotional accent; usr socket -> session context; eod socket ->
   * outbound; links -> simultaneous working connections. The mapped
   * state executes through the same order of operations (alternate
   * execution perspective), mingles with shell64 socket / Ergo /
   * journal / native / training trees / web via operate() research,
   * and condenses into journal + native shell64 variable state.
   * Session-scoped: stored per chat session, feeds that thread. */
  function mapCanvas(map, ctx) {
    ctx = ctx || {};
    var nodes = (map && map.nodes) || [];
    var links = (map && map.links) || [];
    var toolLoad = {};
    var shell = { geo: 0, mar: 0, aero: 0 };
    var sockets = {};
    nodes.forEach(function (n) {
      var tool = n.tool || 'Maze';
      toolLoad[tool] = (toolLoad[tool] || 0) + 1;
      (n.shellLinks || []).forEach(function (sh) {
        var k = String(sh).replace('__route', '');
        if (shell[k] !== undefined) shell[k] += 1;
        else sockets[k] = true;
      });
    });
    var total = Math.max(1, shell.geo + shell.mar + shell.aero);
    var buoyancy = {
      foundation: shell.geo / total,
      reflex: (shell.mar - shell.aero) / total,
      performance: shell.aero / total
    };
    var emotionText = sockets.emo ? 'feel happy wonder' : '';
    var prompt = ctx.prompt || ('Ash Canvas map: ' + nodes.length +
      ' nodes, ' + links.length + ' links, tools ' +
      Object.keys(toolLoad).map(function (t) {
        return toolLoad[t] + 'x' + t; }).join(' ') + ' ' + emotionText);
    var result = execute(prompt, { mediaKinds: ctx.mediaKinds || [],
                                   units: Math.max(1, nodes.length) });
    // Sculpted loads override character-derived tool load.
    result.tools.forEach(function (t) {
      if (toolLoad[t.tool]) t.load = toolLoad[t.tool];
    });
    result.buoyancy.foundation = buoyancy.foundation;
    result.buoyancy.performance = buoyancy.performance;
    result.canvas = { nodes: nodes.length, links: links.length,
      toolLoad: toolLoad, shell: shell, sockets: Object.keys(sockets),
      sessionScoped: true };
    result.propagation = propagate(result);
    return result;
  }

  var api = { execute: execute, propagate: propagate, mapCanvas: mapCanvas, TOOLS: TOOLS, LADDER: LADDER,
              ORDERS25: ORDERS25, LAYERS: LAYERS, switchEq: switchEq,
              parseTags: parseTags, parseAsh: parseAsh, runAsh: runAsh,
              ACCENTS: ACCENTS, emotionOf: emotionOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.AutumnAshOrder = api;
})(typeof window !== 'undefined' ? window : globalThis);
