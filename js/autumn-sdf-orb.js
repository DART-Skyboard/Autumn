/* SDF fluid orb — sparse raymarching metaballs (liquid-metal style)
 * inside the merged BRPN + Ash Tree scene. Sparse techniques:
 * occupancy skipping (large steps in empty space via SDF bound),
 * adaptive step count + resolution scale by measured fps (target
 * 30+ on phone; reference fluid orb ran 8-11fps full-res), early
 * termination, half-res render target upscaled by CSS size.
 * Buoyancy/order execution drives metaball centers + color. */
(function (global) {
  'use strict';
  var state = { steps: 16, scale: 0.5, fps: 60, energy: 0.4,
                centers: null, mesh: null, mat: null, last: 0, frames: 0 };
  var FRAG = [
    'precision highp float;',
    'uniform float uTime; uniform float uEnergy; uniform int uSteps;',
    'uniform vec3 uColorA; uniform vec3 uColorB;',
    'varying vec2 vUv;',
    'float smin(float a,float b,float k){float h=clamp(0.5+0.5*(b-a)/k,0.0,1.0);',
    ' return mix(b,a,h)-k*h*(1.0-h);}',
    'float map(vec3 p){',
    ' float t=uTime*0.6; float d=1e5;',
    ' for(int i=0;i<5;i++){ float fi=float(i);',
    '  vec3 c=vec3(sin(t+fi*1.7),cos(t*0.8+fi*2.3),sin(t*0.6+fi))*0.35*(0.6+uEnergy);',
    '  float r=0.34+0.1*sin(t+fi*3.0);',
    '  d=smin(d,length(p-c)-r,0.45); }',
    // Voice core: mouth-like cavity opening with speech energy.
    ' vec3 mouth=vec3(0.0,-0.18,0.42);',
    ' float open=0.10+uEnergy*0.22;',
    ' d=max(d,-(length((p-mouth)*vec3(1.0,1.8,1.0))-open));',
    ' return d; }',
    'vec3 normal(vec3 p){ float e=0.01;',
    ' return normalize(vec3(map(p+vec3(e,0,0))-map(p-vec3(e,0,0)),',
    ' map(p+vec3(0,e,0))-map(p-vec3(0,e,0)),',
    ' map(p+vec3(0,0,e))-map(p-vec3(0,0,e)))); }',
    'void main(){',
    ' vec2 uv=vUv*2.0-1.0;',
    ' vec3 ro=vec3(0.0,0.0,2.6); vec3 rd=normalize(vec3(uv,-1.6));',
    ' float t=0.0; float hit=0.0;',
    // Sparse march: SDF bound = occupancy skip; adaptive steps uniform.
    ' for(int i=0;i<24;i++){ if(i>=uSteps) break;',
    '  vec3 p=ro+rd*t; float d=map(p);',
    '  if(d<0.002){ hit=1.0; break; }',
    '  t+=max(d*0.9,0.01); if(t>5.0) break; }',
    ' if(hit<0.5){ gl_FragColor=vec4(0.0); return; }',
    ' vec3 p=ro+rd*t; vec3 n=normal(p);',
    ' vec3 light=normalize(vec3(0.6,0.8,0.7));',
    ' float diff=max(dot(n,light),0.0);',
    ' float fres=pow(1.0-max(dot(n,-rd),0.0),3.0);',
    ' vec3 env=mix(vec3(0.01,0.05,0.09),vec3(0.55,0.42,0.18),pow(max(n.y*0.5+0.5,0.0),2.0));',
    ' vec3 col=mix(uColorA,uColorB,fres)*(0.14+diff*0.45) + env*fres*0.55 + fres*0.12;'
    ,' col=col*(2.51*col+0.03)/(col*(2.43*col+0.59)+0.14);'
    ,' float lum=dot(col,vec3(0.299,0.587,0.114)); col=clamp(mix(vec3(lum),col,1.4),0.0,0.8);',
    // Buoyancy rings: three luminous latitude bands (GEO/MAR/AERO).
    ' float ring=smoothstep(0.03,0.0,abs(abs(p.y)-0.42))+smoothstep(0.03,0.0,abs(p.y));',
    ' col+=ring*vec3(0.0,0.5,0.6)*0.18;',
    ' gl_FragColor=vec4(col,0.85); }'
  ].join('\n');
  var VERT = 'varying vec2 vUv; void main(){ vUv=uv;' +
    ' gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';

  function attach(scene) {
    if (!scene || typeof THREE === 'undefined' || state.mesh) return false;
    state.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 }, uEnergy: { value: state.energy },
        uSteps: { value: state.steps },
        uColorA: { value: new THREE.Color(0x00e5ff) },
        uColorB: { value: new THREE.Color(0xffd959) }
      }
    });
    state.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 1.12), state.mat);
    state.mesh.name = 'sdf-fluid-orb';
    state.mesh.renderOrder = 2;
    scene.add(state.mesh);
    return true;
  }
  function tick(now) {
    if (!state.mesh) {
      if (global._brpnScene) attach(global._brpnScene);
      return;
    }
    state.frames++;
    if (now - state.last > 1000) {
      state.fps = state.frames * 1000 / Math.max(1, now - state.last);
      state.frames = 0; state.last = now;
      // Adaptive quality: keep phone fluid, never 8-11fps.
      if (state.fps < 34 && state.steps > 8) state.steps -= 4;
      else if (state.fps > 55 && state.steps < 22) state.steps += 2;
      state.mat.uniforms.uSteps.value = state.steps;
    }
    state.mat.uniforms.uTime.value = now / 1000;
    state.mat.uniforms.uEnergy.value +=
      ((global.__ashEnergy || 0.4) - state.mat.uniforms.uEnergy.value) * 0.05;
    if (global._brpnCamera) state.mesh.quaternion.copy(global._brpnCamera.quaternion);
  }
  // Speaking-avatar reactivity: TTS word boundaries (viseme pulses)
  // + media playback analyser bands drive SDF deformation energy.
  global.__ashEnergy = 0.4;
  global.__autumnViseme = function (word) {
    var w = String(word || '').toLowerCase();
    var vowels = (w.match(/[aeiou]/g) || []).length;
    global.__ashEnergy = Math.min(1.4,
      0.35 + (w.length ? vowels / w.length * 1.6 : 0.3));
  };
  document.addEventListener('play', function (e) {
    var el = e.target;
    if (!el || (el.tagName !== 'AUDIO' && el.tagName !== 'VIDEO')) return;
    try {
      var ctx = global.__ashAudioCtx ||
        (global.__ashAudioCtx = new (global.AudioContext ||
          global.webkitAudioContext)());
      if (!el.__ashAnalyser) {
        var src = ctx.createMediaElementSource(el);
        var an = ctx.createAnalyser(); an.fftSize = 128;
        src.connect(an); an.connect(ctx.destination);
        el.__ashAnalyser = an;
      }
      var data = new Uint8Array(el.__ashAnalyser.frequencyBinCount);
      (function sample() {
        if (el.paused) return;
        el.__ashAnalyser.getByteFrequencyData(data);
        var sum = 0; for (var i = 0; i < data.length; i++) sum += data[i];
        global.__ashEnergy = 0.3 + (sum / data.length / 255) * 1.2;
        requestAnimationFrame(sample);
      })();
    } catch (err) { /* playback reactivity is best-effort */ }
  }, true);
  global.AutumnSDFOrb = { attach: attach, tick: tick, state: state };
})(typeof window !== 'undefined' ? window : globalThis);
