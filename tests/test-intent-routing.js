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
  // Recap derives from the actual story hero/gift, never canonical.
  const hero=(story.match(/there lived (.+?)\./)||[])[1];
  assert(hero&&about.includes(hero)&&!/Once upon|bedtime bedtime/.test(about),about);
  assert(!/key/.test(story)||!/leaving a little of it/.test(story),story);
  const def=c.composeErgoReply({prompt:'What does tell mean?',
    research:[{type:'web',payload:{extract:'Tell may refer to: a book'}}]});
  assert(/means to say/.test(def),def);
  console.log('ok - context follow-up + definition + short story');
},50);

// --- recap mismatch / slot semantics / factual / source routing ---
setTimeout(()=>{
  // Old stored story (no metadata): lantern keeper + key.
  store.set('autumn.lastCreative.v1',JSON.stringify({form:'bedtime story',
    bedtime:true,text:'Once upon a time, in a hillside, there lived a '+
    'small lantern keeper. Every evening, she carried a key that '+
    'opened only kind doors from door to door.'}));
  delete require.cache[require.resolve('../js/autumn-connectors.js')];
  const c2=require('../js/autumn-connectors.js');
  const recap=c2.composeErgoReply({prompt:'What was the story about?'});
  assert(/lantern keeper/.test(recap)&&/key that opened only kind doors/.test(recap)
    &&!/Coral|starlight/.test(recap),recap);
  const cont=c2.composeErgoReply({prompt:'Continue'});
  assert(/kind door/.test(cont)&&/lantern keeper/.test(cont),cont);
  ok('recap/continue derive from actual story text');
  // Factual creator: film extract rejected, direct answer first.
  const film={type:'web',payload:{extract:"William Shakespeare's Romeo & "+
    'Juliet is a 1996 romantic crime film directed by Baz Luhrmann. '+
    'It stars Leonardo DiCaprio and Claire Danes.'}};
  const who=c2.composeErgoReply({prompt:'Who wrote Romeo and Juliet?',
    research:[film]});
  assert.strictEqual(who,'William Shakespeare wrote Romeo and Juliet.');
  const dune=c2.composeFactual({prompt:'Who wrote Dune?'},
    c2.classifyIntent('Who wrote Dune?'),
    {extract:'Dune is a 2021 epic science fiction film directed by '+
     'Denis Villeneuve.'});
  assert.strictEqual(dune,null);
  const lhod=c2.composeFactual({prompt:'Who wrote The Left Hand of Darkness?'},
    c2.classifyIntent('Who wrote The Left Hand of Darkness?'),
    {extract:'The Left Hand of Darkness is a science fiction novel by '+
     'Ursula K. Le Guin, published in 1969.'});
  assert(/Ursula K\. Le Guin wrote/.test(lhod),lhod);
  ok('factual creator direct answer, film/disambiguation rejected');
  // Optimal-source routing plans.
  assert.deepStrictEqual(
    c2.sourcePlan(c2.classifyIntent('Use the Hugging Face connector and tell me a story')),
    ['ergo','static','journal','native']);
  assert(!c2.sourcePlan(c2.classifyIntent('Tell me a story')).includes('web'));
  assert.strictEqual(c2.sourcePlan(c2.classifyIntent('Who wrote Romeo and Juliet?'))[1],'web');
  assert.strictEqual(c2.researchQuery('Who wrote Romeo and Juliet?',
    c2.classifyIntent('Who wrote Romeo and Juliet?')),
    'Romeo and Juliet author written by');
  ok('optimal-source routing + research query shaping');
  console.log('ok - recap/factual/source-routing regressions');
},120);
// Explicit connector request actually consults Ergo (guest public
// manifest fetch), not just names it.
setTimeout(()=>{
  const fetched=[];
  global.fetch=url=>{fetched.push(url);return Promise.resolve({ok:true,
    json:()=>Promise.resolve({shards:[{path:'shell64/model-00001.s64c'}]})})};
  const q='Use the Hugging Face connector and tell me a story';
  c.researchAll({tokens:[],sentences:[],characters:[]},{},
    {prompt:q,intent:c.classifyIntent(q)}).then(r=>{
      assert(fetched.some(u=>/huggingface\.co/.test(u)),fetched.join());
      assert(r.some(x=>x.type==='ergo'),JSON.stringify(r.map(x=>x.type)));
      console.log('ok - explicit HF connector consulted internally');
    });
},220);
// Live-path regressions (v=20270101f retest): stale localStorage
// story must not override the story actually displayed in chat;
// factual must answer direct even with a film extract as the only
// web candidate; any-topic factual answers with no web at all.
setTimeout(()=>{
  store.set('autumn.lastCreative.v1', JSON.stringify({form:'bedtime story',bedtime:true,
    text:'Once upon a time, there lived a little blue panther named Coral. She carried a pocketful of warm starlight from door to door.',
    hero:'a little blue panther named Coral',gift:'a pocketful of warm starlight'}));
  global.msgs=()=>[{role:'user',text:'Tell me a bedtime story'},
    {role:'autumn',text:'Once upon a time, in a quiet valley, there lived a young gardener of the ash tree. Every evening, she carried a pouch of silver seeds from door to door, planting one wherever the ground felt bare. So everyone drifted off to sleep. The end.'}];
  const recap=c.composeErgoReply({prompt:'What was the story about?'});
  assert(/gardener/.test(recap)&&!/Coral/.test(recap),recap);
  assert(/seed/.test(recap),recap);
  delete global.msgs;
  const film={extract:"William Shakespeare's Romeo & Juliet (stylized as Romeo + Juliet) is a 1996 romantic crime film directed by Baz Luhrmann."};
  const ans=c.composeFactual({prompt:'Who wrote Romeo and Juliet?'},
    c.classifyIntent('Who wrote Romeo and Juliet?'),film);
  assert.strictEqual(ans,'William Shakespeare wrote Romeo and Juliet.');
  const bh=c.composeErgoReply({prompt:'What is a black hole?',research:[]});
  assert(/event horizon/.test(bh)&&!/settled answer/.test(bh),bh);
  console.log('ok - live-path stale-recap/film/black-hole regressions');
},320);
// Any-topic parity (v=20270101i): "tell me what X are/is" topic
// intent on both toggle paths (composeErgoReply = toggle ON socket;
// classifyIntent+composeFactual/Definition = toggle OFF main chat),
// agreement normalization, no deflection, no cards when routed.
setTimeout(()=>{
  const cases=[
    ['Tell me what microphones are',/Microphones are devices that convert sound/],
    ['What are microphones?',/Microphones are devices/],
    ['Tell me about photosynthesis',/Photosynthesis is how green plants/],
    ['What is gravity?',/Gravity is the attraction between masses/],
    ['Who painted the Mona Lisa?',/Leonardo da Vinci painted the Mona Lisa/],
    ['Tell me who painted the Mona Lisa',/Leonardo da Vinci painted/],
    ['Why is the sky blue?',/Rayleigh scattering/],
    ['Tell me a joke',/\?/],
    ['Write a poem about rain',/rain/],
    ['Tell me about black holes',/black hole is a region of space/i]];
  for(const [q,re] of cases){
    const i=c.classifyIntent(q);
    assert(i.kind!=='conversation',q+' -> '+i.kind);
    const on=c.composeErgoReply({prompt:q,research:[]});
    assert(re.test(on),q+' ON: '+on);
    assert(!/I hear you|settled answer|may refer to/.test(on),q+' deflects: '+on);
    // toggle OFF path composes from same intent
    const off=i.kind==='definition'
      ? c.composeDefinition({prompt:q},i,'')
      : i.kind==='creative' ? c.composeCreative({prompt:q},i)
      : c.composeFactual({prompt:q},i,{extract:''});
    assert(off&&re.test(off),q+' OFF: '+off);
  }
  assert.strictEqual(
    c.normalizeAgreement('Microphones is a device that converts sound.','microphones'),
    'Microphones are devices that convert sound.');
  const webDef=c.composeDefinition({prompt:'Tell me what microphones are'},
    c.classifyIntent('Tell me what microphones are'),
    'Microphones is a device that converts sound into a signal.');
  assert(/Microphones are devices/.test(webDef),webDef);
  // index.html: intent-routed replies never carry media cards,
  // and detectIntent researches tell-me-what topics (toggle OFF).
  const idx=require('fs').readFileSync(__dirname+'/../index.html','utf8');
  assert(/media: \(_explicitMediaRequest && !_intentRouted\)/.test(idx),
    'cards suppressed for intent-routed replies');
  assert(/tell me\\s\+\(what\|who\|why/.test(idx),'detectIntent tell-me-what');
  assert(/20270101m/.test(idx)&&!/20270101l/.test(idx),'cache-bust m');
  console.log('ok - any-topic parity, agreement, no-cards (v=h)');
},420);
