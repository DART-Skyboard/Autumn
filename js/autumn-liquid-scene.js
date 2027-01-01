/* Full-liquid scene: EVERYTHING subsurface-illuminated liquid metal.
 * Buoyancy shell orb layers, cube-maze transparent walls + flowing
 * liquid solve path, Ash Tree stems/neurons, audio waveform ring,
 * signal curves, session cube, module signals travelling the neuron
 * network, shell-to-shell interaction pulses. Logic unchanged —
 * this is a material/light layer over the existing scene graph.
 * Perf adaptive: fps-measured pulse/curve visibility + pixel ratio. */
(function (global) {
  'use strict';
  var state = { scene: null, group: null, shells: [], pulses: [],
    curves: [], wave: null, waveHist: new Array(96).fill(0.4),
    cube: null, fps: 60, frames: 0, last: 0, quality: 2,
    converted: new WeakSet(), shellPulse: [0, 0, 0], t: 0 };
  var SHELL_COLORS = [0x00ffcc, 0x0088ff, 0xff4466];
  var SHELL_RADII = [1.9, 1.4, 0.9];

  var FRAG = [
    'precision highp float;',
    'uniform float uTime; uniform float uEnergy; uniform vec3 uColor;',
    'uniform vec3 uNeighbor; uniform float uOpacity; uniform float uFlow;',
    'varying vec3 vN; varying vec3 vWp; varying vec2 vUv;',
    'vec3 irid(float x){ return 0.5+0.5*cos(6.2831*(x+vec3(0.0,0.33,0.67))); }',
    'void main(){',
    ' vec3 N=normalize(vN); vec3 V=normalize(cameraPosition-vWp);',
    ' float fres=pow(1.0-abs(dot(N,V)),2.2);',
    ' vec3 L=normalize(vec3(0.6,0.8,0.7));',
    // Subsurface wrap: light bleeds through the liquid body.
    ' float wrap=pow(clamp((dot(N,L)+0.65)/1.65,0.0,1.0),2.0);',
    ' float back=pow(clamp(dot(V,-L)*0.5+0.5,0.0,1.0),3.0);',
    ' float flow=0.5+0.5*sin((vWp.y*7.0+vWp.x*4.0)-uTime*(1.5+uFlow*3.0));',
    ' float band=pow(flow,6.0);',
    ' vec3 iri=irid(fres*0.7+vWp.y*0.12+uTime*0.02);',
    ' vec3 col=uColor*(0.25+wrap*0.9) + uNeighbor*back*0.55',
    '   + iri*fres*0.85 + uColor*band*(0.35+uEnergy*0.6);',
    ' float a=uOpacity*(0.35+fres*0.85+wrap*0.25);',
    ' gl_FragColor=vec4(col,clamp(a,0.0,0.96)); }'
  ].join('\n');
  var VERT = [
    'varying vec3 vN; varying vec3 vWp; varying vec2 vUv;',
    'uniform float uTime; uniform float uEnergy;',
    'void main(){ vUv=uv;',
    ' vec3 p=position + normal*sin(uTime*2.0+position.y*6.0)*0.012*(0.5+uEnergy);',
    ' vec4 wp=modelMatrix*vec4(p,1.0); vWp=wp.xyz;',
    ' vN=normalize(mat3(modelMatrix)*normal);',
    ' gl_Position=projectionMatrix*viewMatrix*wp; }'
  ].join('\n');

  function liquidMat(color, opacity, neighbor, flow) {
    return new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true,
      depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 }, uEnergy: { value: 0.4 },
        uColor: { value: new THREE.Color(color) },
        uNeighbor: { value: new THREE.Color(neighbor || color) },
        uOpacity: { value: opacity }, uFlow: { value: flow || 0 }
      }
    });
  }
  var matCache = {};
  function liquidFor(colorHex, opacity) {
    var key = colorHex + '|' + opacity;
    if (!matCache[key]) {
      var idx = SHELL_COLORS.indexOf(colorHex);
      matCache[key] = liquidMat(colorHex, opacity,
        idx >= 0 ? SHELL_COLORS[(idx + 1) % 3] : colorHex, 0.4);
    }
    return matCache[key];
  }

  // Convert existing scene materials to liquid, preserving colour.
  // Lines become additive flowing energy; meshes liquid metal.
  function liquefy(root) {
    if (!root || !root.traverse) return;
    root.traverse(function (obj) {
      if (!obj.material || state.converted.has(obj)) return;
      if (obj.name === 'sdf-fluid-orb') return;
      var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      var out = mats.map(function (m) {
        if (!m || !m.color) return m;
        var hex = m.color.getHex();
        if (obj.isLine || obj.isLineSegments || obj.isPoints) {
          var lm = new THREE.LineBasicMaterial({ color: hex,
            transparent: true, opacity: Math.min(0.95,
              (m.opacity != null ? m.opacity : 0.6) + 0.3),
            blending: THREE.AdditiveBlending, depthWrite: false });
          return lm;
        }
        var op = m.wireframe ? 0.55
          : Math.min(0.85, (m.opacity != null ? m.opacity : 0.7) + 0.15);
        return liquidFor(hex, op);
      });
      obj.material = Array.isArray(obj.material) ? out : out[0];
      state.converted.add(obj);
    });
  }

  function build(scene) {
    var group = new THREE.Group();
    group.name = 'liquid-scene';
    // Each buoyancy shell = its own liquid orb layer.
    SHELL_RADII.forEach(function (r, i) {
      var mesh = new THREE.Mesh(
        new THREE.SphereGeometry(r, 40, 28),
        liquidMat(SHELL_COLORS[i], 0.16 + i * 0.07,
          SHELL_COLORS[(i + 1) % 3], 0.3 + i * 0.25));
      mesh.name = 'liquid-shell-' + i;
      mesh.renderOrder = 1;
      group.add(mesh);
      state.shells.push(mesh);
    });
    // Session cube: transparent liquid cube around the maze core.
    state.cube = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 1.15),
      liquidMat(0x66e0ff, 0.20, 0xffd959, 0.8));
    state.cube.name = 'liquid-session-cube';
    group.add(state.cube);
    // Signal curves between shell layers + travelling pulses:
    // shells exchange energy, modules signal along the network.
    for (var c = 0; c < 12; c++) {
      var a = (c / 12) * Math.PI * 2;
      var pts = [];
      for (var s = 0; s <= 4; s++) {
        var rr = 0.9 + s * 0.25;
        var ang = a + s * 0.45;
        pts.push(new THREE.Vector3(Math.cos(ang) * rr,
          Math.sin(s * 1.4 + c) * 0.55, Math.sin(ang) * rr));
      }
      var curve = new THREE.CatmullRomCurve3(pts);
      var tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 32, 0.008, 5, false),
        liquidFor(SHELL_COLORS[c % 3], 0.8));
      group.add(tube);
      state.curves.push(curve);
      var pulse = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8),
        liquidFor(SHELL_COLORS[(c + 1) % 3], 0.95));
      group.add(pulse);
      state.pulses.push({ mesh: pulse, curve: curve,
        speed: 0.10 + (c % 5) * 0.03, off: c / 12, shell: c % 3 });
    }
    // Audio waveform ring: energy history around the equator.
    var waveGeo = new THREE.BufferGeometry();
    waveGeo.setAttribute('position',
      new THREE.Float32BufferAttribute(new Float32Array(96 * 3), 3));
    state.wave = new THREE.LineLoop(waveGeo,
      new THREE.LineBasicMaterial({ color: 0xffd959, transparent: true,
        opacity: 0.9, blending: THREE.AdditiveBlending,
        depthWrite: false }));
    state.wave.name = 'liquid-waveform';
    group.add(state.wave);
    scene.add(group);
    state.group = group;
    state.scene = scene;
  }

  function tick(now) {
    var scene = global._brpnScene;
    if (!scene || typeof THREE === 'undefined') return;
    if (state.scene !== scene) { state.shells = []; state.pulses = [];
      state.curves = []; build(scene); }
    // Tree reflex visible: keep retrying until the group shows.
    var tree = global._brpnMindMapGroup;
    if (!tree || !tree.visible) {
      if (typeof global.reflexMapToggle === 'function') {
        try { global.reflexMapToggle(); } catch (e) {}
      }
    }
    state.frames++;
    if (now - state.last > 1000) {
      state.fps = state.frames * 1000 / Math.max(1, now - state.last);
      state.frames = 0; state.last = now;
      var renderer = global._brpnRenderer;
      if (state.fps < 24 && state.quality > 0) {
        state.quality--;
        if (renderer) renderer.setPixelRatio(
          Math.min(global.devicePixelRatio || 1, 0.75 + state.quality * 0.35));
      } else if (state.fps > 52 && state.quality < 2) {
        state.quality++;
        if (renderer) renderer.setPixelRatio(
          Math.min(global.devicePixelRatio || 1, 0.75 + state.quality * 0.35));
      }
      state.pulses.forEach(function (p, i) {
        p.mesh.visible = i < [4, 8, 12][state.quality];
      });
    }
    state.t = now / 1000;
    var energy = global.__ashEnergy || 0.4;
    // Shell interaction: pulse injected at inner shell travels out,
    // each layer answering the previous with delay + colour bleed.
    state.shellPulse[2] = Math.max(state.shellPulse[2] * 0.96,
      energy * 0.5);
    state.shellPulse[1] += (state.shellPulse[2] - state.shellPulse[1]) * 0.04;
    state.shellPulse[0] += (state.shellPulse[1] - state.shellPulse[0]) * 0.03;
    state.shells.forEach(function (mesh, i) {
      var u = mesh.material.uniforms;
      u.uTime.value = state.t + i * 2.1;
      u.uEnergy.value = energy + state.shellPulse[i];
      mesh.rotation.y = state.t * (0.05 + i * 0.035) * (i % 2 ? -1 : 1);
      mesh.rotation.x = Math.sin(state.t * 0.3 + i) * 0.12;
      var breathe = 1 + Math.sin(state.t * 1.4 - i * 1.1) * 0.015 +
        state.shellPulse[i] * 0.05;
      mesh.scale.setScalar(breathe);
    });
    if (state.cube) {
      state.cube.rotation.y = state.t * 0.22;
      state.cube.rotation.x = Math.sin(state.t * 0.4) * 0.35;
      state.cube.material.uniforms.uTime.value = state.t;
      state.cube.material.uniforms.uEnergy.value = energy;
    }
    state.pulses.forEach(function (p) {
      if (!p.mesh.visible) return;
      var tt = (state.t * p.speed + p.off) % 1;
      p.mesh.position.copy(p.curve.getPoint(tt));
      var s = 1 + Math.sin(tt * Math.PI) * (0.6 + energy);
      p.mesh.scale.setScalar(s);
      if (tt > 0.97) state.shellPulse[p.shell] =
        Math.min(1.2, state.shellPulse[p.shell] + 0.25);
    });
    // Waveform history ring.
    state.waveHist.push(energy);
    state.waveHist.shift();
    if (state.wave) {
      var pos = state.wave.geometry.attributes.position;
      for (var i = 0; i < 96; i++) {
        var ang = (i / 96) * Math.PI * 2;
        var r = 2.08 + state.waveHist[i] * 0.22 *
          Math.sin(i * 0.7 + state.t * 3);
        pos.setXYZ(i, Math.cos(ang) * r,
          Math.sin(i * 0.9 + state.t * 2) * state.waveHist[i] * 0.16,
          Math.sin(ang) * r);
      }
      pos.needsUpdate = true;
    }
    // Liquefy everything else (tree stems/neurons, cube maze walls
    // + solve path, session orbs, module geometry) — throttled.
    if ((state.frames & 31) === 0) liquefy(scene);
    Object.keys(matCache).forEach(function (k) {
      matCache[k].uniforms.uTime.value = state.t;
      matCache[k].uniforms.uEnergy.value = energy;
    });
  }

  function loop(now) {
    tick(now || performance.now());
    requestAnimationFrame(loop);
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(loop);
  }
  global.AutumnLiquidScene = { tick: tick, liquefy: liquefy,
    state: state };
})(typeof window !== 'undefined' ? window : globalThis);
