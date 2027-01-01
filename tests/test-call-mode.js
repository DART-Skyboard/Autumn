/* Call mode: unified voice+typed+attachment queue, barge-in
 * dispatch vs fold hold, status derivation, persistent call
 * state (typed send doesn't end call, hang-up does), no-mic
 * fallback, live-orb collapse-not-hangup, index wiring.
 * Run: node tests/test-call-mode.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let passed = 0;
function ok(name) { passed++; console.log('ok - ' + name); }

/* ---- pure queue ---- */
const core = require(path.join(ROOT, 'js', 'autumn-call.js'));

(function queueOrderAndSources() {
  const sent = [];
  let busy = false;
  const q = core.createQueue({
    dispatch: i => { sent.push(i.source + ':' + i.text); busy = true; },
    isBusy: () => busy,
    canBarge: () => false,
    decide: () => ({ action: 'fold' })
  });
  q.enqueue('voice', 'hello');
  q.enqueue('typed', 'look at this');
  q.enqueue('attachment', '', { attachments: true });
  assert.deepStrictEqual(sent, ['voice:hello']);
  assert.strictEqual(q.pending().length, 2);
  busy = false; q.tick();
  assert.deepStrictEqual(sent, ['voice:hello', 'typed:look at this']);
  busy = false; q.tick();
  assert.deepStrictEqual(sent[2], 'attachment:');
  assert.deepStrictEqual(q.log().map(i => i.seq), [1, 2, 3]);
  ok('queue: voice/typed/attachment merge in order, held while busy');
})();

(function queueBargeVsFold() {
  const sent = [];
  const q = core.createQueue({
    dispatch: i => sent.push(i.text + ':' + i.state),
    isBusy: () => true,               // Autumn speaking
    canBarge: () => true,             // connectors delivery path
    decide: t => ({ action: /stop|wait|\?/.test(t) ? 'immediate' : 'fold' })
  });
  q.enqueue('typed', 'and also this');       // fold: held
  assert.deepStrictEqual(sent, []);
  assert.strictEqual(q.pending().length, 1);
  // Head-of-line ordering: immediate behind a fold still waits.
  q.enqueue('voice', 'wait, stop?');
  assert.deepStrictEqual(sent, []);
  ok('queue: fold held while speaking, ordering preserved');
})();

(function queueImmediateBarges() {
  const sent = [];
  const q = core.createQueue({
    dispatch: i => sent.push(i.text + ':' + i.state),
    isBusy: () => true,
    canBarge: () => true,
    decide: t => ({ action: /stop/.test(t) ? 'immediate' : 'fold' })
  });
  q.enqueue('voice', 'stop, different question');
  assert.deepStrictEqual(sent, ['stop, different question:barged']);
  ok('queue: immediate intent barges in while speaking');
})();

(function queueNoBargePathHolds() {
  const sent = [];
  const q = core.createQueue({
    dispatch: i => sent.push(i.text),
    isBusy: () => true,        // plain isProcessing, no barge path
    canBarge: () => false,
    decide: () => ({ action: 'immediate' })
  });
  q.enqueue('typed', 'stop?');
  assert.deepStrictEqual(sent, []); // held, not lost to early-return
  ok('queue: no barge path -> held instead of lost');
})();

(function statusPrecedence() {
  const s = core.createCallState();
  assert.strictEqual(core.deriveStatus(s, {}), 'idle');
  s.active = true;
  assert.strictEqual(core.deriveStatus(s, {}), 'listening');
  s.muted = true;
  assert.strictEqual(core.deriveStatus(s, {}), 'muted');
  assert.strictEqual(
    core.deriveStatus(s, { thinking: true }), 'thinking');
  assert.strictEqual(
    core.deriveStatus(s, { speaking: true, thinking: true }),
    'speaking');
  s.micAvailable = false; s.muted = false;
  assert.strictEqual(core.deriveStatus(s, {}), 'no-mic');
  ok('status: speaking > thinking > no-mic/muted > listening');
})();

/* ---- browser layer with fake DOM ---- */
function makeEl(id) {
  const el = {
    id: id || '', children: [], dataset: {}, hidden: false,
    textContent: '', title: '', value: '', parentNode: null,
    _cls: new Set(), _listeners: {},
    classList: {
      add: c => el._cls.add(c),
      remove: c => el._cls.delete(c),
      contains: c => el._cls.has(c),
      toggle: (c, on) => { if (on) el._cls.add(c); else el._cls.delete(c); }
    },
    setAttribute() {}, getAttribute() { return null; },
    addEventListener(t, fn) {
      (el._listeners[t] = el._listeners[t] || []).push(fn);
    },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    insertBefore(c) { c.parentNode = el; el.children.push(c); return c; },
    contains() { return false; }
  };
  return el;
}

const els = {};
['chat-input', 'send-btn', 'mic-btn', 'speaker-btn', 'voice-indicator',
 'live-mode', 'live-orb', 'live-status', 'live-transcript',
 'live-response'].forEach(id => { els[id] = makeEl(id); });
els['mic-btn'].parentNode = makeEl('pill');
const body = makeEl('body');
const sentPrompts = [];
global.document = {
  body,
  getElementById: id => els[id] || null,
  createElement: () => makeEl(''),
  addEventListener() {}
};
global.window = global;
global.Voice = {
  autoRead: false, enabled: false, active: false, speaking: false,
  isListening: false, liveMode: false, recognition: null
};
global.S = { isProcessing: false, pendingImages: [] };
global.handleSend = function () {
  sentPrompts.push(els['chat-input'].value);
  els['chat-input'].value = '';
};
let liveClosed = 0;
global.openLiveMode = function () {};
global.closeLiveMode = function () { liveClosed++; };
global.handleLiveInput = function () { throw new Error('old path'); };
global.liveTalk = function () {};
global.stopSpeaking = function () {};
global.msgs = () => [];
// No SpeechRecognition on global: no-mic fallback path.
delete global.SpeechRecognition;
delete global.webkitSpeechRecognition;

delete require.cache[require.resolve(
  path.join(ROOT, 'js', 'autumn-call.js'))];
const call = require(path.join(ROOT, 'js', 'autumn-call.js'));

(function noMicCallStillWorks() {
  call.mount();
  call.startCall({});
  const s = call.state();
  assert.strictEqual(s.active, true);
  assert.strictEqual(s.micAvailable, false);
  assert.strictEqual(s.status, 'no-mic');
  assert.strictEqual(global.Voice.autoRead, true); // spoken replies
  ok('call: no-STT browser -> text call with spoken replies');
})();

(function micReasonRetryKeepsCall() {
  assert.strictEqual(call.state().micState, 'unsupported');
  assert.ok(/Chrome/.test(call.state().micError.hint));
  // Busy mic (concurrent call): honest state, call stays up.
  call.setMicState('busy', { kind: 'busy',
    label: 'Mic busy — in use elsewhere',
    hint: 'Another app or call is using the mic.' });
  assert.strictEqual(call.state().status, 'no-mic');
  assert.strictEqual(call.state().active, true);
  // Retry in a no-STT browser fails honestly, never hangs up.
  call.retryMic();
  assert.strictEqual(call.state().active, true);
  assert.strictEqual(call.state().micState, 'unsupported');
  const css = fs.readFileSync(
    path.join(ROOT, 'css', 'autumn-call.css'), 'utf8');
  assert.ok(css.includes('.aut-call-retry'));
  assert.ok(css.includes('.aut-call-hint'));
  assert.ok(css.includes('flex-wrap: wrap'));
  ok('call: mic reason shown, Retry mic keeps call + typing');
})();

(function typedSendDoesNotEndCall() {
  els['chat-input'].value = 'typed while on call';
  global.handleSend(); // wrapped: enqueues + dispatches
  assert.deepStrictEqual(sentPrompts, ['typed while on call']);
  assert.strictEqual(call.state().active, true);
  // Attachment-only send joins the same queue.
  global.S.pendingImages = [{ previewUrl: 'x' }];
  els['chat-input'].value = '';
  global.handleSend();
  assert.strictEqual(sentPrompts.length, 2);
  assert.strictEqual(call.state().active, true);
  global.S.pendingImages = [];
  ok('call: typed + attachment sends dispatch, call stays up');
})();

(function liveOrbCollapseNotHangup() {
  call.setExpanded(true);
  assert.strictEqual(call.state().expanded, true);
  assert.ok(els['live-mode']._cls.has('open'));
  global.closeLiveMode(); // orb Exit during call
  assert.strictEqual(call.state().expanded, false);
  assert.strictEqual(call.state().active, true);
  assert.strictEqual(liveClosed, 0);
  // Orb transcript joins unified queue, not old reply path.
  global.handleLiveInput('orb says hi');
  assert.strictEqual(sentPrompts[sentPrompts.length - 1], 'orb says hi');
  ok('call: orb expands/collapses, transcript uses unified queue');
})();

(function muteAndHangUp() {
  call.setMuted(true);
  assert.strictEqual(call.state().muted, true);
  call.setMuted(false);
  call.hangUp();
  const s = call.state();
  assert.strictEqual(s.active, false);
  assert.strictEqual(s.status, 'idle');
  assert.strictEqual(global.Voice.autoRead, false); // restored
  assert.ok(!body._cls.has('aut-call-active'));
  ok('call: mute toggles, hang-up ends + restores prior autoRead');
})();

/* ---- static wiring ---- */
(function indexWiring() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('css/autumn-call.css'));
  assert.ok(html.includes('js/autumn-call.js'));
  assert.ok(html.indexOf('autumn-call.js') >
    html.indexOf('autumn-minimal.js'));
  const css = fs.readFileSync(
    path.join(ROOT, 'css', 'autumn-call.css'), 'utf8');
  assert.ok(css.includes('#aut-call-bar'));
  assert.ok(css.includes('body.aut-call-expanded #live-mode.open'));
  assert.ok(!/grid-template/.test(css)); // splits untouched
  ok('wiring: css+js loaded after minimal, no grid/split rules');
})();

console.log('\n' + passed + ' passed, 0 failed');
