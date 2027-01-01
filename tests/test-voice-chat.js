/* Voice/chat parity: mic transcript -> handleSend wrap -> operate()
 * (grammar allocate/decipher -> Ergo + native + web research ->
 * grammatical talk-back -> learn). Run: node tests/test-voice-chat.js */
'use strict';
const assert = require('assert');
const path = require('path');
const JS = path.join(__dirname, '..', 'js');

let passed = 0;
function ok(name) { passed++; console.log('ok - ' + name); }
function storageStub() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null),
           setItem: (k, v) => m.set(k, String(v)),
           removeItem: k => m.delete(k), _map: m };
}

global.localStorage = storageStub();
global.sessionStorage = storageStub();
global._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
global.Shell64Native = require(path.join(JS, 'shell64-native.js'));
global.AutumnGrammarReference =
  require(path.join(JS, 'autumn-grammar-reference.js'));
global.Shell64Learn = require(path.join(JS, 'shell64-learn.js'));
global.fetch = function (url) {
  const u = String(url);
  const json = obj => Promise.resolve({ ok: true, status: 200,
    json: () => Promise.resolve(obj), headers: { get: () => null } });
  if (u.includes('shell64/index.json')) {
    return json({ complete: true, shards_done: 65, shards_total: 65,
      manifest: { a: { output: 'shell64/model-00001-of-00065.s64c' } } });
  }
  return json({ error: 'unexpected ' + u });
};
global.Shell64Decoder = {
  createErgoClient: () => ({
    converse: (allocation, o) => Promise.resolve({
      ok: true, shardPath: o.shardPath, bytesFetched: 999,
      entries: [{ tensor: 'model.layers.0.mlp.experts.0', tool: 'm',
        shell: 'GEO', frp: 'foundation', totalStates: 16777216,
        statesDecoded: 256, illegalCount: 0,
        sample: [{ text: 'md-0.1' }] }]
    })
  })
};
global.fetchWiki = q => Promise.resolve({
  title: 'Photosynthesis',
  extract: 'Photosynthesis is how plants convert sunlight into energy.',
  url: 'https://en.wikipedia.org/wiki/Photosynthesis' });
global.fetchDDG = () => Promise.resolve(null);

// Minimal DOM: chat input, mic button (recording = voice mode), tray.
const input = { value: '' };
const micBtn = { classList: { contains: c => c === 'recording' } };
const tray = { children: [] };
global.document = { getElementById: id =>
  id === 'chat-input' ? input :
  id === 'mic-btn' ? micBtn :
  id === 'img-thumb-row' ? tray : null };
const messages = [];
global.msgs = () => messages;
global.saveState = () => {};
global.renderMessages = () => {};
const spoken = [];
global.speak = t => spoken.push(t);
let originalSends = 0;
global.handleSend = function () { originalSends++; };

global.AUTUMN_CONNECTORS = false; // no autoMount against the DOM stub
const conn = require(path.join(JS, 'autumn-connectors.js'));
global.AutumnConnectors = conn;
const tick = () => new Promise(r => setTimeout(r, 30));

(async function main() {
  const c = await conn.connectErgo();
  assert.strictEqual(c.ok, true);
  // Pre-teach native index so queryNative has learned hits.
  global.Shell64Learn.learnAllocation(
    global.AutumnGrammarReference.allocate(
      'What is photosynthesis and how do plants use sunlight?'));
  const learnedBefore = global.Shell64Learn.status().learnedStates;
  assert(learnedBefore > 0);

  // 1. Voice transcript (run-on, no punctuation) via handleSend wrap.
  assert.strictEqual(conn.installHandleSendWrap(), true);
  input.value =
    'what is photosynthesis and how do plants use sunlight';
  global.handleSend(); // exactly what mic STT / dictation watcher call
  await tick(); await tick();
  assert.strictEqual(originalSends, 0, 'voice path must not bypass socket');
  const reply = messages.filter(m => m.role === 'autumn').pop();
  assert(reply, 'reply pushed to chat');
  assert(reply.text.includes('Sources used:'), reply.text);
  assert(reply.text.includes('Ergo Shell64'), reply.text);
  assert(reply.text.includes('Native Shell64 index'), reply.text);
  assert(reply.text.includes('Web research'), reply.text);
  assert(reply.text.includes('Photosynthesis is how plants'), reply.text);
  assert(global.Shell64Learn.status().learnedStates >= learnedBefore);
  ok('voice transcript routes allocate->research(Ergo+native+web)->reply->learn');

  // 2. Talk-back: mic active speaks the same composed text.
  assert.strictEqual(spoken.length, 1);
  assert.strictEqual(spoken[0], reply.text);
  ok('talk-back speaks same composed text in voice mode');

  // 3. Typed parity: same sources via handleChatPrompt.
  const r = await conn.handleChatPrompt(
    'What is photosynthesis?', { source: 'typed' });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.sources.sort(), ['ergo', 'native', 'web']);
  assert(r.text.includes('Sources used:'));
  ok('typed prompt parity (ergo+native+web, labelled)');

  // 4. TTS toggle fallback: speaker autoRead setting, no app speak path.
  micBtn.classList.contains = () => false;
  let autoRead = 0;
  global.autoReadLastResponse = () => { autoRead++; };
  assert.strictEqual(conn.speakReply('hello'), 'auto-read');
  assert.strictEqual(autoRead, 1);
  delete global.autoReadLastResponse;
  global.localStorage.setItem('autumn_voice',
    JSON.stringify({ autoRead: true }));
  const uttered = [];
  global.SpeechSynthesisUtterance = function (t) { this.text = t; };
  global.speechSynthesis = { speak: u => uttered.push(u.text) };
  assert.strictEqual(conn.speakReply('hello again'), 'speech-synthesis');
  assert.deepStrictEqual(uttered, ['hello again']);
  global.localStorage.setItem('autumn_voice',
    JSON.stringify({ autoRead: false }));
  assert.strictEqual(conn.speakReply('silent'), 'none');
  ok('TTS respects speaker toggle / saved voice setting');

  // 5. Attachments + non-admin degrade to original handleSend.
  tray.children = [{}];
  input.value = 'what is this image';
  global.handleSend();
  assert.strictEqual(originalSends, 1, 'attachment uses normal path');
  tray.children = [];
  global._ghAuth = { username: 'someoneelse', loggedIn: true };
  input.value = 'what is photosynthesis';
  global.handleSend();
  assert.strictEqual(originalSends, 2, 'non-admin uses normal path');
  ok('attachments and non-admin fall through untouched');

  // 6. operate() default research breadth + sources (no chat layer).
  global._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
  const op = await global.Shell64Learn.operate(
    'What is photosynthesis?', { web: true,
      respond: ctx => 'sources:' +
        ctx.research.map(x => x.type).join(',') });
  assert.strictEqual(op.ok, true);
  assert(op.result.sources.includes('native'), op.result.response);
  assert(op.result.sources.includes('web'), op.result.response);
  ok('operate() consults native + web and reports sources');

  console.log(passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
