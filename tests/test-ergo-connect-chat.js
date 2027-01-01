/* Ergo connector flow: HF connect (public/token/OAuth), chat routing.
 * Run: node tests/test-ergo-connect-chat.js  (no dependencies) */
'use strict';
const assert = require('assert');
const path = require('path');
const JS = path.join(__dirname, '..', 'js');

let passed = 0;
function ok(name) { passed++; console.log('ok - ' + name); }

function storageStub() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    _map: m
  };
}

const MANIFEST = {
  complete: true, shards_done: 65, shards_total: 65,
  manifest: { a: { output: 'shell64/model-00001-of-00065.s64c' } }
};

function freshConnectors(opts) {
  opts = opts || {};
  const calls = [];
  global.localStorage = storageStub();
  global.sessionStorage = storageStub();
  global._ghAuth = opts.auth || null;
  global.fetch = function (url, init) {
    calls.push({ url: String(url), init: init || {} });
    const u = String(url);
    const json = (obj, status) => Promise.resolve({
      ok: !status || status < 300, status: status || 200,
      json: () => Promise.resolve(obj),
      headers: { get: () => null }
    });
    if (u.includes('shell64/index.json')) return json(MANIFEST);
    if (u.includes('/api/whoami-v2')) {
      const auth = (init && init.headers && init.headers.Authorization) || '';
      if (auth === 'Bearer hf_good' || auth === 'Bearer oauth_tok') {
        return json({ name: 'dartspacepunk' });
      }
      return json({ error: 'bad token' }, 401);
    }
    if (u.includes('/oauth/token')) {
      return json({ access_token: 'oauth_tok', expires_in: 3600 });
    }
    return json({ error: 'unexpected ' + u }, 404);
  };
  global.Shell64Decoder = {
    createErgoClient: () => ({
      converse: (allocation, o) => Promise.resolve({
        ok: true, shardPath: o.shardPath, bytesFetched: 12345,
        entries: [{
          tensor: 'model.layers.0.mlp.experts.0', tool: 'm', shell: 'GEO',
          frp: 'foundation', totalStates: 16777216, statesDecoded: 256,
          illegalCount: 0,
          sample: [{ text: 'md-0.1' }, { text: 'mdb0.1' }]
        }]
      })
    })
  };
  global.AutumnGrammarReference = require(path.join(JS, 'autumn-grammar-reference.js'));
  const learnCalls = [];
  global.Shell64Learn = {
    operate: async (prompt, o) => {
      const allocation = global.AutumnGrammarReference.allocate(prompt);
      const research = await o.research(allocation);
      const response = o.respond({ prompt, allocation, research });
      learnCalls.push({ prompt, research, response });
      return { ok: true, result: { allocation, research, response,
        learned: { added: 1 }, status: { learnedStates: 1 } } };
    },
    status: () => ({ learnedStates: learnCalls.length, learnedChunks: 1 })
  };
  delete require.cache[require.resolve(path.join(JS, 'autumn-connectors.js'))];
  const conn = require(path.join(JS, 'autumn-connectors.js'));
  global.AutumnConnectors = conn;
  return { conn, calls, learnCalls };
}

(async function main() {
  // 1. Guest public connect: no login, no Authorization header.
  {
    const { conn, calls } = freshConnectors();
    assert.strictEqual(conn.hfStatus().connected, false);
    const r = await conn.connectErgo();
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.result.shards_total, 65);
    const idx = calls.find(c => c.url.includes('index.json'));
    assert.ok(!idx.init.headers.Authorization, 'public connect sends no token');
    const hf = conn.hfStatus();
    assert.strictEqual(hf.connected, true);
    assert.strictEqual(hf.method, 'public');
    assert.strictEqual(hf.loginRequired, false);
    assert.strictEqual(hf.hasToken, false);
    ok('guest public Connect works with no HF login');
  }

  // 2. Token connect: whoami validated, Bearer on bucket fetch, disconnect.
  {
    const { conn, calls } = freshConnectors();
    const r = await conn.connectHuggingFaceToken('hf_good');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.huggingFace.username, 'dartspacepunk');
    assert.strictEqual(r.huggingFace.method, 'token');
    const idx = calls.find(c => c.url.includes('index.json'));
    assert.strictEqual(idx.init.headers.Authorization, 'Bearer hf_good');
    const d = conn.disconnectHuggingFace();
    assert.strictEqual(d.ok, true);
    assert.strictEqual(conn.hfStatus().connected, false);
    assert.strictEqual(conn.hfStatus().hasToken, false);
    assert.strictEqual(global.localStorage.getItem('autumn.hf.token.v1'), null);
    ok('token connect validates via whoami, disconnect clears token');
  }

  // 3. Bad token rejected and never stored.
  {
    const { conn } = freshConnectors();
    const r = await conn.connectHuggingFaceToken('hf_bad');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(conn.hfStatus().hasToken, false);
    ok('bad HF token rejected, not stored');
  }

  // 4. OAuth PKCE URL + redirect exchange + state mismatch.
  {
    const { conn } = freshConnectors();
    const url = conn.buildHfOAuthUrl({ state: 'st1', codeChallenge: 'ch1' });
    assert.ok(url.startsWith('https://huggingface.co/oauth/authorize?'));
    assert.ok(url.includes('code_challenge_method=S256'));
    assert.ok(url.includes('scope=openid%20profile%20read-repos'));
    assert.ok(url.includes('client_id=' + encodeURIComponent(conn.hfClientId())));
    global.sessionStorage.setItem('autumn.hf.oauth.v1',
      JSON.stringify({ verifier: 'v1', state: 'st1' }));
    const bad = await conn.handleHfOAuthRedirect('?code=abc&state=WRONG');
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.error, 'state-mismatch');
    global.sessionStorage.setItem('autumn.hf.oauth.v1',
      JSON.stringify({ verifier: 'v1', state: 'st1' }));
    const r = await conn.handleHfOAuthRedirect('?code=abc&state=st1');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.huggingFace.method, 'oauth');
    assert.strictEqual(r.huggingFace.username, 'dartspacepunk');
    ok('OAuth PKCE url, state check, code exchange connects Ergo');
  }

  // 5. Chat routing gates: disconnected / non-admin / toggle off.
  {
    const { conn } = freshConnectors();
    let r = await conn.handleChatPrompt('Hello Autumn, how are you?');
    assert.strictEqual(r.routed, true); // guest conversation, no Ergo needed
    await conn.connectErgo();
    r = await conn.handleChatPrompt('Tell me a bedtime story'); // guest
    assert.strictEqual(r.routed, true);
    assert(/Once upon a time/.test(r.text));
    global._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
    assert.strictEqual(conn.shouldRouteChat('hello'), true);
    conn.setErgoChatEnabled(false);
    assert.strictEqual(conn.shouldRouteChat('hello'), false);
    conn.setErgoChatEnabled(true);
    assert.strictEqual(conn.shouldRouteChat('hello'), true);
    ok('chat routing: guest + signed-in + toggle');
  }

  // 6. Chat prompt end-to-end (stubbed Ergo): operate + learn + label.
  {
    const { conn, learnCalls } = freshConnectors({
      auth: { username: 'dartsolarpunk', loggedIn: true }
    });
    await conn.connectErgo();
    const r = await conn.handleChatPrompt('What is the sky?');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.routed, true);
    // Conversation only: no behind-the-scenes log logic in the reply.
    assert.ok(!r.text.includes('decoded index lookup'));
    assert.ok(!r.text.includes('Sources used'));
    assert.ok(!r.text.includes('model.layers.0'));
    assert.ok(!r.text.includes('cannot generate text yet'));
    // Detail is logged for admin console / journal instead.
    const dbg = conn.debugLog();
    assert.ok(dbg.length && dbg[dbg.length-1].details
      .includes('decoded index lookup — not inference'));
    assert.strictEqual(conn.debugDetailsEnabled(), false);
    assert.strictEqual(learnCalls.length, 1, 'operate learned the interaction');
    ok('chat prompt routes allocate -> Ergo lookup -> compose -> learn');
  }

  // 7. Requests routes: hf status/disconnect guest, ergo chat admin.
  {
    const { conn } = freshConnectors();
    await conn.connectErgo();
    delete require.cache[require.resolve(path.join(JS, 'autumn-requests.js'))];
    const req = require(path.join(JS, 'autumn-requests.js'));
    let r = await req.request('connector hf status');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.result.method, 'public');
    r = await req.request('connector ergo chat off'); // guest: admin-only
    assert.strictEqual(r.ok, false);
    global._ghAuth = { username: 'dartsolarpunk', loggedIn: true };
    r = await req.request('connector ergo chat off');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.result.chatEnabled, false);
    r = await req.request('connector hf disconnect');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(conn.hfStatus().connected, false);
    ok('request routes: hf status/disconnect, ergo chat toggle admin');
  }

  console.log('\n' + passed + ' tests passed');
})().catch(err => { console.error(err); process.exit(1); });
