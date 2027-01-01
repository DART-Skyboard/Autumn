// Chat/voice replies: grammatical conversation only, no log logic.
const assert = require('assert');
const store = new Map();
global.localStorage = { getItem:k=>store.has(k)?store.get(k):null,
  setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
const c = require('../js/autumn-connectors.js');
let n=0; const ok=m=>{n++;console.log('ok -',m)};
const banned=/Sources used|decoded index|not inference|states learned|condensed into|allocates as|Tool\/shell/;
assert.strictEqual(c.debugDetailsEnabled(), false); ok('debug off by default');
const g=c.composeErgoReply({prompt:'Hello Autumn, how are you?'});
assert(!banned.test(g) && /Hello/.test(g)); ok('greeting is conversation');
const q=c.composeErgoReply({prompt:'What is the sky?',research:[
 {type:'web',payload:{extract:'The sky is the atmosphere above us.'}}]});
assert(q.includes('atmosphere') && !banned.test(q)); ok('web answer, no sources line');
assert(c.debugLog().length>=2 &&
  c.debugLog()[0].details.includes('Sources used')); ok('detail logged for admin/journal');
c.setDebugDetailsEnabled(true);
assert(banned.test(c.composeErgoReply({prompt:'What is the sky?'})));
ok('debug toggle on shows detail');
c.setDebugDetailsEnabled(false);
assert(!banned.test(c.composeErgoReply({prompt:'What is the sky?'})));
ok('debug toggle off hides detail');
const j=require('../js/autumn-journal.js');
const att=j.interpretContent('',{attachment:{kind:'image'}});
assert(!/journal|condensed|index/.test(att.reply)); ok('attachment reply conversational');
console.log('\n'+n+' conversation-only tests passed');
