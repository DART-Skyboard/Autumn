// Intent routing: creative composes, definition only when asked,
// factual researches, no disambiguation, no unchanged correction note.
const assert=require('assert');
const store=new Map();
global.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const c=require('../js/autumn-connectors.js');
let n=0; const ok=m=>{n++;console.log('ok -',m)};
const dis={type:'web',payload:{extract:'Tell may refer to: Tell (archaeology), a type of site'}};
for(const q of ['Tell me a bedtime story','Use the hugging face connector and tell me a story','Tell me a story']){
  assert.strictEqual(c.classifyIntent(q).kind,'creative');
  const r=c.composeErgoReply({prompt:q,research:[dis],
    correction:{changed:true,corrected:q+'.',corrections:[{rule:'terminal-punctuation'}]}});
  assert(/Once upon a time/.test(r)&&!/may refer to|I read that as/.test(r),r);
}
ok('story requests compose, no disambiguation/correction note');
const topic=c.composeErgoReply({prompt:'Tell me a story about a blue panther'});
assert(/blue panther/.test(topic)); ok('topic woven into story');
assert(/lantern|maze|moon/.test(c.composeErgoReply({prompt:'Tell me a joke'})));
ok('joke composes');
assert.strictEqual(c.classifyIntent('What does maze mean?').kind,'definition');
assert.strictEqual(c.classifyIntent('What is the sky?').kind,'factual');
ok('definition vs factual classified');
const fact=c.composeErgoReply({prompt:'What is the sky?',research:[
 {type:'web',payload:{extract:'The sky is the atmosphere above us.'}}]});
assert(/atmosphere/.test(fact)); ok('factual uses research');
const greet=c.composeErgoReply({prompt:'Hello Autumn, how are you?',research:[dis]});
assert(/doing well/.test(greet)&&!/may refer/.test(greet)); ok('greeting conversational');
// researchAll must not call web for creative
let webCalls=0;
global.fetchWiki=()=>{webCalls++;return Promise.resolve({extract:'x'})};
global.Shell64Learn={queryNative:()=>({totalHits:0,hits:[]}),
  webResearch:()=>{webCalls++;return Promise.resolve({type:'web',payload:{extract:'x'}})}};
c.researchAll({tokens:[],sentences:[],characters:[]},{},
  {prompt:'Tell me a story',intent:c.classifyIntent('Tell me a story')})
 .then(()=>{assert.strictEqual(webCalls,0);ok('no web research for creative');
   console.log('\n'+n+' intent-routing tests passed');});
// context + definition (appended checks run after async above)
setTimeout(()=>{
  const story=c.composeErgoReply({prompt:'Tell me a bedtime story'});
  assert(story.split(/\s+/).length<120,'short conversational story');
  const about=c.composeErgoReply({prompt:'What was the story about?'});
  assert(/Coral|starlight/.test(about)&&!/Once upon/.test(about),about);
  const def=c.composeErgoReply({prompt:'What does tell mean?',
    research:[{type:'web',payload:{extract:'Tell may refer to: a book'}}]});
  assert(/means to say/.test(def),def);
  console.log('ok - context follow-up + definition + short story');
},50);
