/* High-quality audio + barge-in: voice ranking, HF TTS fallback,
 * interruption decisions, fold-in, resume remainder.
 * Run: node tests/test-audio-bargein.js */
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

// Fake speech engine: utterances complete only when test says so.
const spokenChunks = [];
let pendingUtter = null;
global.SpeechSynthesisUtterance = function (text) { this.text = text; };
const voices = [
  { name: 'eSpeak English', lang: 'en', localService: true,
    voiceURI: 'espeak' },
  { name: 'Microsoft David - English (United States)', lang: 'en-US',
    localService: true, voiceURI: 'david' },
  { name: 'Google US English', lang: 'en-US', localService: false,
    voiceURI: 'google-us' },
  { name: 'Microsoft Aria Online (Natural) - English (United States)',
    lang: 'en-US', localService: false, voiceURI: 'aria-natural' },
  { name: 'Samantha (Premium)', lang: 'en-US', localService: true,
    voiceURI: 'samantha-premium' },
  { name: 'Voix Francaise Online (Natural)', lang: 'fr-FR',
    localService: false, voiceURI: 'fr-natural' }
];
global.speechSynthesis = {
  speaking: false, pending: false,
  getVoices: () => voices,
  speak: u => { spokenChunks.push(u); pendingUtter = u;
                global.speechSynthesis.speaking = true; },
  cancel: () => { pendingUtter = null;
                  global.speechSynthesis.speaking = false; }
};
function finishChunk() {
  const u = pendingUtter; pendingUtter = null;
  global.speechSynthesis.speaking = false;
  if (u && u.onend) u.onend();
}
// HF fetch stub: manifest ok; TTS endpoint 402 (no credits).
let hfTtsCalls = 0;
global.fetch = function (url, opts) {
  const u = String(url);
  const json = (obj, status) => Promise.resolve({
    ok: !status || status < 300, status: status || 200,
    json: () => Promise.resolve(obj),
    blob: () => Promise.resolve({}),
    headers: { get: () => null } });
  if (u.includes('router.huggingface.co/v1/audio/speech')) {
    hfTtsCalls++;
    assert.strictEqual(opts.headers.Authorization, 'Bearer hf-test');
    return json({ error: 'no credits' }, 402);
  }
  if (u.includes('shell64/index.json')) {
    return json({ complete: true, shards_done: 65, shards_total: 65,
      manifest: { a: { output: 'shell64/model-00001-of-00065.s64c' } } });
  }
  if (u.includes('whoami')) return json({ name: 'dartsolarpunk' });
  return json({ error: 'unexpected ' + u }, 404);
};
global.Shell64Decoder = {
  createErgoClient: () => ({
    converse: (allocation, o) => Promise.resolve({
      ok: true, shardPath: o.shardPath, bytesFetched: 10,
      entries: [{ tensor: 't', tool: 'm', shell: 'GEO',
        totalStates: 100, statesDecoded: 10, illegalCount: 0,
        sample: [{ text: 'md-0.1' }] }] })
  })
};
const input = { value: '' };
const micBtn = { classList: { contains: () => false } };
global.document = { getElementById: id =>
  id === 'chat-input' ? input :
  id === 'mic-btn' ? micBtn :
  id === 'img-thumb-row' ? { children: [] } : null };
const messages = [];
global.msgs = () => messages;
global.saveState = () => {};
global.renderMessages = () => {};
let originalSends = 0;
global.handleSend = function () { originalSends++; };
global.localStorage.setItem('autumn_voice',
  JSON.stringify({ autoRead: true }));
global.AUTUMN_CONNECTORS = false;
const conn = require(path.join(JS, 'autumn-connectors.js'));
global.AutumnConnectors = conn;
const tick = () => new Promise(r => setTimeout(r, 20));

(async function main() {
  // 1. Voice ranking: Edge Natural > Apple Premium > Google > legacy.
  const ranked = conn.rankVoices(voices, { lang: 'en-US' });
  assert.strictEqual(ranked[0].voice.voiceURI, 'aria-natural');
  assert.strictEqual(ranked[1].voice.voiceURI, 'samantha-premium');
  assert.strictEqual(ranked[2].voice.voiceURI, 'google-us');
  assert(ranked[ranked.length - 1].voice.voiceURI === 'espeak' ||
         ranked[ranked.length - 1].voice.voiceURI === 'fr-natural');
  assert.strictEqual(conn.pickVoice({ voices }).voiceURI, 'aria-natural');
  assert.strictEqual(
    conn.pickVoice({ voices, localOnly: true }).voiceURI,
    'samantha-premium');
  ok('voice ranking picks best free neural voice, local-only honored');

  // 2. Sentence chunking <=180 chars.
  const long = ('Plants convert sunlight into energy. ').repeat(12);
  const chunks = conn.splitSpeechChunks(long);
  assert(chunks.length > 1 && chunks.every(c => c.length <= 180));
  ok('speech chunked by sentence for long replies');

  // 3. HF TTS opt-in falls back to system voice on 402.
  await conn.connectHuggingFaceToken('hf-test');
  conn.setAudioSettings({ engine: 'hf' });
  let done = false;
  const engine = conn.speakHighQuality('Hello from Autumn.',
    { onDone: () => { done = true; } });
  assert.strictEqual(engine, 'hf');
  await tick(); await tick();
  assert.strictEqual(hfTtsCalls, 1);
  assert(spokenChunks.length >= 1, 'fell back to system voice');
  assert.strictEqual(spokenChunks[spokenChunks.length - 1].voice.voiceURI,
    'aria-natural');
  finishChunk();
  await tick();
  assert.strictEqual(done, true);
  conn.setAudioSettings({ engine: 'system' });
  ok('HF Kokoro TTS stub 402 falls back to ranked system voice');

  // 4. Interruption decisions.
  const cases = [
    ['stop', 'immediate', 'explicit-stop'],
    ['Stop talking please', 'immediate', 'explicit-stop'],
    ['Wait, that is wrong', 'immediate', 'correction'],
    ['Actually the answer is different', 'immediate', 'correction'],
    ['What about coral reefs?', 'immediate', 'question'],
    ['Urgent, right now tell me', 'immediate', 'urgency'],
    ['Also mention the roots', 'fold', 'addition'],
    ['By the way the sky is blue', 'fold', 'addition'],
    ['The roots grow downward', 'fold', 'statement-context']
  ];
  cases.forEach(([text, action, reason]) => {
    const d = conn.decideInterruption(text, {});
    assert.strictEqual(d.action, action, text + ' -> ' + JSON.stringify(d));
    assert.strictEqual(d.reason, reason, text);
  });
  assert.strictEqual(conn.decideInterruption('stop', {}).resume, false);
  ok('interruption decisions: stop/correction/question vs fold-in');

  // 5. Barge-in while speaking: question answered, remainder resumes.
  await conn.connectErgo();
  conn.installHandleSendWrap();
  const learnedBefore = global.Shell64Learn.status().learnedStates;
  input.value = 'What is photosynthesis?';
  global.handleSend();
  await tick(); await tick(); await tick();
  // Reply is speaking (chunk pending). Interrupt with a question.
  assert.strictEqual(conn.deliveryState().phase, 'speaking');
  const remainderBefore = conn.speechRemainder();
  assert(remainderBefore.length > 0);
  input.value = 'What about coral?';
  global.handleSend(); // barge-in
  await tick(); await tick(); await tick();
  const texts = messages.map(m => m.text);
  assert(texts.some(t => t.includes('What about coral?')),
    'interruption prompt in chat');
  // Finish interruption reply chunks until resume bridge appears.
  for (let i = 0; i < 30; i++) {
    finishChunk(); await tick();
    if (messages.some(m => m.text.startsWith('As I was saying'))) break;
  }
  const bridge = messages.find(m => m.text.startsWith('As I was saying'));
  assert(bridge, 'resumed with bridge: ' + texts.join(' | '));
  assert(bridge.text.includes(remainderBefore.slice(0, 40)),
    'bridge carries unsaid remainder');
  for (let i = 0; i < 30 && conn.deliveryState().phase !== 'idle'; i++) {
    finishChunk(); await tick();
  }
  assert.strictEqual(conn.deliveryState().phase, 'idle');
  assert(global.Shell64Learn.status().learnedStates >= learnedBefore);
  ok('barge-in question: answered immediately, remainder resumed');

  // 6. Fold-in: addition queued, processed after delivery.
  input.value = 'What is photosynthesis?';
  global.handleSend();
  await tick(); await tick(); await tick();
  assert.strictEqual(conn.deliveryState().phase, 'speaking');
  input.value = 'Also mention the roots';
  global.handleSend();
  await tick();
  assert(messages.some(m => m.text.includes('fold that into this')),
    'fold acknowledgement');
  for (let i = 0; i < 40; i++) {
    finishChunk(); await tick();
    if (messages.filter(m => m.role === 'user' &&
        m.text.includes('Also mention')).length >= 2) break;
  }
  assert(messages.filter(m => m.role === 'user' &&
    m.text.includes('Also mention')).length >= 2,
    'folded prompt processed after delivery');
  for (let i = 0; i < 40 && conn.deliveryState().phase !== 'idle'; i++) {
    finishChunk(); await tick();
  }
  ok('fold-in addition queued then processed after delivery');

  // 7. Explicit stop: speech cancelled, no resume.
  input.value = 'What is photosynthesis?';
  global.handleSend();
  await tick(); await tick(); await tick();
  assert.strictEqual(conn.deliveryState().phase, 'speaking');
  const bridgeCount = messages.filter(m =>
    m.text.startsWith('As I was saying')).length;
  input.value = 'stop';
  global.handleSend();
  await tick(); await tick(); await tick();
  for (let i = 0; i < 20 && conn.deliveryState().phase !== 'idle'; i++) {
    finishChunk(); await tick();
  }
  assert.strictEqual(messages.filter(m =>
    m.text.startsWith('As I was saying')).length, bridgeCount,
    'stop does not resume');
  ok('explicit stop cancels and does not resume');

  // 8. STT config.
  assert.deepStrictEqual(conn.recognitionConfig(),
    { lang: 'en-US', interimResults: true, continuous: false,
      maxAlternatives: 1 });
  ok('speech recognition quality config');

  console.log('\n' + passed + ' passed');
})().catch(err => { console.error(err); process.exit(1); });
