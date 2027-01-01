/* VAD + endpointing + full voice loop: noise-floor calibration,
 * click rejection, hysteresis, silence hangover, interim visible
 * live, final sent once through call queue, echo suppressed,
 * barge-in dispatched, errors surfaced, index wiring.
 * Run: node tests/test-vad.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let passed = 0;
function ok(name) { passed++; console.log('ok - ' + name); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

const core = require(path.join(ROOT, 'js', 'autumn-vad.js'));

/* ---- pure VAD ---- */
(function vadCalibrationAndClicks() {
  const vad = core.createVad({ sensitivity: 'normal' });
  let t = 0;
  // Calibrate on room tone RMS 0.01 for 800ms.
  for (; t < 800; t += 50) vad.push(0.01, t);
  let st = vad.push(0.01, t);
  assert.ok(Math.abs(st.floor - 0.01) < 0.002, 'floor calibrated');
  assert.ok(st.thresholds.on > st.thresholds.off, 'hysteresis');
  // Click: 50ms loud burst must not start speech.
  vad.push(0.2, t += 50);
  st = vad.push(0.01, t += 50);
  assert.strictEqual(st.speaking, false, 'click rejected');
  ok('vad: noise-floor calibration, hysteresis, click rejected');
})();

(function vadSpeechHangover() {
  const vad = core.createVad({ sensitivity: 'normal' });
  let t = 0;
  for (; t < 800; t += 50) vad.push(0.01, t);
  let ev = null;
  for (; t < 1400; t += 50) ev = vad.push(0.12, t).event;
  assert.strictEqual(vad.state(t).speaking, true, 'speech started');
  assert.ok(vad.state(t).preRoll.length > 0, 'pre-roll ring kept');
  // Brief pause (400ms) must NOT end the utterance.
  for (let end = t + 400; t < end; t += 50) vad.push(0.01, t);
  assert.strictEqual(vad.state(t).speaking, true,
    'pause inside hangover keeps utterance open');
  vad.push(0.12, t += 50);
  // Real silence: ends only after ~1050ms hangover.
  let endedAt = null;
  for (let end = t + 2000; t < end; t += 50) {
    if (vad.push(0.01, t).event === 'speech-end') { endedAt = t; break; }
  }
  assert.ok(endedAt, 'speech-end after hangover');
  ok('vad: sustained speech starts, hangover ends, pauses held');
})();

(function vadSensitivity() {
  const lo = core.sensitivityConfig('low');
  const hi = core.sensitivityConfig('high');
  assert.ok(lo.on > hi.on && lo.hangoverMs > hi.hangoverMs);
  assert.ok(lo.hangoverMs <= 1200 && hi.hangoverMs >= 900,
    'hangover within 900-1200ms');
  ok('vad: sensitivity presets ordered, hangover 900-1200ms');
})();

/* ---- pure endpointing ---- */
(function endpointHangover() {
  const ep = core.createEndpoint({ hangoverMs: 1050 });
  ep.push('how are', false, 0);
  ep.push('how are you', true, 300);
  assert.strictEqual(ep.tick(1000, false, true), null, 'too soon');
  assert.strictEqual(ep.tick(1400, true, true), null,
    'VAD speech holds endpoint');
  assert.strictEqual(ep.tick(1400, false, true), 'how are you');
  assert.strictEqual(ep.tick(3000, false, true), null, 'sent once');
  ok('endpoint: finalizes once after silence hangover');
})();

(function endpointNoiseAndInterimOnly() {
  const ep = core.createEndpoint({ hangoverMs: 900 });
  ep.push('um', true, 0);
  assert.strictEqual(ep.tick(1000, false, false), '',
    'filler without sustained speech dropped');
  const ep2 = core.createEndpoint({ hangoverMs: 900 });
  ep2.push('safari withheld final', false, 0);
  assert.strictEqual(ep2.tick(1000, false, true), null,
    'interim-only waits extra hangover');
  assert.strictEqual(ep2.tick(1900, false, true),
    'safari withheld final');
  ok('endpoint: noise dropped, interim-only eventually sent');
})();

/* ---- echo / barge decision ---- */
(function echoGuard() {
  const spoken = 'Kristy are you doing okay is a song by the ' +
    'Offspring released in two thousand eight';
  assert.ok(core.isEcho('kristy are you doing okay is a song',
    spoken));
  assert.ok(!core.isEcho('stop what about coral', spoken));
  const decide = t => ({ action: /stop|\?/.test(t)
    ? 'immediate' : 'fold', reason: 'x' });
  assert.strictEqual(core.decideWhileSpeaking(
    'kristy are you doing okay', spoken, decide).action, 'suppress');
  assert.strictEqual(core.decideWhileSpeaking(
    'stop, different question?', spoken, decide).action, 'barge');
  assert.strictEqual(core.decideWhileSpeaking(
    'and also another thing', spoken, decide).action, 'queue');
  ok('echo: own TTS suppressed, barge intent passes, fold queued, mic stays live');
})();

/* ---- mic error classification + sharing ladder ---- */
(function micClassification() {
  const c = core.classifyMicError;
  assert.strictEqual(c('not-allowed').kind, 'denied');
  assert.strictEqual(c({ name: 'NotAllowedError' }).kind, 'denied');
  assert.strictEqual(c('audio-capture').kind, 'busy');
  assert.strictEqual(c({ name: 'NotReadableError' }).kind, 'busy');
  assert.strictEqual(c({ name: 'NotFoundError' }).kind, 'no-device');
  assert.strictEqual(c('network').kind, 'network');
  assert.strictEqual(c('unsupported').retryable, false);
  assert.ok(/another app or call/i.test(c('audio-capture').hint),
    'busy hint is honest about concurrent capture');
  assert.ok(/Retry mic/.test(c('not-allowed').hint));
  const src = fs.readFileSync(
    path.join(ROOT, 'js', 'autumn-vad.js'), 'utf8');
  assert.ok(src.includes('echoCancellation: false'),
    'analyser ladder: processing off first (sharing-friendly)');
  assert.ok(src.includes('{ audio: true }'),
    'analyser ladder: plain audio fallback');
  const startBody = src.slice(src.indexOf('function startListening()'),
    src.indexOf('function retryMic()'));
  assert.ok(startBody.includes('return startSession();') &&
    !startBody.includes('startAnalyser'),
    'recognition-first, no getUserMedia grab up front');
  ['devicechange', 'visibilitychange', "'focus'",
   'permissions.query', 'retryMic'].forEach(s =>
    assert.ok(src.includes(s), 'auto-retry wiring: ' + s));
  ok('mic: denied/busy/no-device classified, sharing ladder wired');
})();

/* ---- browser layer end-to-end (fake DOM) ---- */
function makeEl(id) {
  const el = {
    id: id || '', children: [], dataset: {}, hidden: false,
    textContent: '', value: '', _cls: new Set(),
    classList: {
      add: c => el._cls.add(c), remove: c => el._cls.delete(c),
      contains: c => el._cls.has(c),
      toggle: (c, on) => { if (on) el._cls.add(c);
        else el._cls.delete(c); }
    },
    setAttribute() {},
    appendChild(c) { el.children.push(c); return c; }
  };
  return el;
}

(async function e2e() {
  const els = {};
  ['chat-input', 'mic-btn', 'voice-indicator', 'live-transcript']
    .forEach(id => { els[id] = makeEl(id); });
  const body = makeEl('body');
  global.document = {
    body, activeElement: null,
    getElementById: id => els[id] || null,
    createElement: () => makeEl('')
  };
  // Node navigator has no mediaDevices -> transcript-only fallback
  const store = {};
  global.localStorage = {
    getItem: k => store[k] || null,
    setItem: (k, v) => { store[k] = v; }
  };
  let starts = 0, stops = 0;
  class FakeRec {
    start() { starts++; if (this.onstart) this.onstart(); }
    stop() { stops++; if (this.onend) this.onend(); }
    emit(text, isFinal) {
      const r = [{ transcript: text }];
      r.isFinal = isFinal;
      this.onresult({ resultIndex: 0, results: [r] });
    }
  }
  global.SpeechRecognition = FakeRec;
  global.Voice = { active: false, speaking: false,
    sttLang: 'en-US', recognition: null, autoRead: true };
  const enqueued = [];
  global.AutumnCall = {
    state: () => ({ active: true }),
    enqueue: (src, text) => enqueued.push(src + ':' + text)
  };
  let spoken = '';
  global.AutumnConnectors = {
    deliveryState: () => ({ phase: 'idle', replyText: spoken }),
    spokenText: () => spoken,
    decideInterruption: t => ({ action: /stop|\?/.test(t)
      ? 'immediate' : 'fold', reason: 'test' })
  };
  let stopSpeakingCalls = 0;
  global.stopSpeaking = () => { stopSpeakingCalls++; };

  delete require.cache[require.resolve(
    path.join(ROOT, 'js', 'autumn-vad.js'))];
  const vad = require(path.join(ROOT, 'js', 'autumn-vad.js'));
  await sleep(300); // install poll
  assert.strictEqual(typeof global.toggleMicMode, 'function');

  global.Voice.active = true;
  vad.startListening();
  const rec = global.Voice.recognition;
  assert.ok(rec, 'recognition created');
  assert.strictEqual(rec.continuous, true, 'continuous session');
  assert.strictEqual(starts, 1);

  // Interim visible live in composer + pill, nothing sent yet,
  // and interim results never restart recognition.
  rec.emit('how are', false);
  rec.emit('how are you', false);
  assert.strictEqual(els['chat-input'].value, 'how are you',
    'interim in composer');
  assert.strictEqual(starts, 1, 'no restart on interim');
  assert.deepStrictEqual(enqueued, []);
  ok('loop: interim transcript visible live, no restart churn');

  // Final -> sent once after hangover through the call queue.
  rec.emit('how are you doing', true);
  assert.deepStrictEqual(enqueued, [], 'not sent instantly');
  await sleep(1400);
  assert.deepStrictEqual(enqueued, ['voice:how are you doing']);
  assert.strictEqual(starts, 1, 'still one continuous session');
  ok('loop: final sent once as user message after hangover');

  // Echo of Autumn's own TTS while speaking: suppressed.
  global.Voice.speaking = true;
  spoken = 'I am doing well thanks for asking about the weather';
  rec.emit('i am doing well thanks for asking', true);
  await sleep(1400);
  assert.strictEqual(enqueued.length, 1, 'echo not sent');
  ok('loop: TTS echo suppressed while speaking');

  // Genuine barge-in while speaking: dispatched, TTS stopped.
  rec.emit('stop, what about Coral?', true);
  await sleep(1400);
  assert.strictEqual(enqueued[1], 'voice:stop, what about Coral?');
  assert.ok(stopSpeakingCalls >= 1, 'legacy TTS stopped on barge');
  global.Voice.speaking = false;
  ok('loop: barge-in intent dispatched while speaking');

  // Mic denied: honest reason, call/intent stay alive for retry.
  rec.onerror({ error: 'not-allowed' });
  assert.ok(/Mic permission denied/.test(vad.session.lastError));
  assert.strictEqual(vad.session.micState, 'denied');
  assert.strictEqual(global.Voice.active, true,
    'denied does not kill call intent');
  // Retry mic recovers once permission/capture is available.
  rec.onend(); // browser ends session after error
  const startsBefore = starts;
  vad.retryMic();
  assert.ok(starts > startsBefore, 'retry re-attempts capture');
  assert.strictEqual(vad.session.micState, 'ok');
  ok('loop: mic-denied surfaced, Retry mic recovers, call alive');

  // Mic busy (concurrent call): classified busy, auto-retry armed.
  rec.onerror({ error: 'audio-capture' });
  assert.strictEqual(vad.session.micState, 'busy');
  assert.ok(/another app or call/i.test(vad.session.lastError));
  rec.onend();
  vad.maybeAutoRetry(); // throttled/manual path must not throw
  vad.retryMic();
  assert.strictEqual(vad.session.micState, 'ok');
  ok('loop: mic-busy classified honestly, retry recovers');

  // Sensitivity persists.
  vad.setSensitivity('high');
  assert.strictEqual(vad.settings().sensitivity, 'high');
  vad.stopListening();
  ok('loop: sensitivity setting persists');

  /* ---- index wiring ---- */
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('js/autumn-vad.js'), 'vad script wired');
  assert.ok(html.includes('css/autumn-vad.css'), 'vad css wired');
  assert.ok(html.indexOf('js/autumn-call.js') <
    html.indexOf('js/autumn-vad.js'), 'vad loads after call');
  ok('index: vad script+css wired after call mode');

  console.log('\n' + passed + ' passed');
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
