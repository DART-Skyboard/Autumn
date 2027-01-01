// Open conversation / instruction / attachment regression tests.
global.window = global;
global.localStorage = { _: {}, getItem(k){return this._[k]||null;},
  setItem(k,v){this._[k]=v;} };
require('../js/autumn-assimilate.js');
require('../js/autumn-connectors.js');
const C = global.AutumnConnectors;
let pass = 0, fail = 0;
function check(name, cond) { cond ? pass++ : (fail++, console.log('FAIL', name)); }
const ergo = [{type:'ergo',payload:{result:{entries:[{sample:[{text:'(mdb:12.5)'}]}]}}}];
for (const p of ['Tell me something about today','How do you feel about mornings?',
  'What are your plans?','What is your opinion on patience?','I had a long day']) {
  const r = C.composeErgoReply({prompt:p, research:ergo});
  check(p+' substantive', r.length > 80 && !/I am listening|What part of that|I hear you|settled answer/.test(r));
}
const ins = 'when you respond use your grammar research and reference data to have grammatical conversation with the hugging face connection using the ego model OK';
check('instruction intent', C.classifyIntent(ins).kind === 'instruction');
const ack = C.composeErgoReply({prompt:ins, research:ergo});
check('instruction ack no greeting reset', /Understood/.test(ack) && !/^Hello/.test(ack));
check('preference saved lean ergo', C.sourcePreference().lean === 'ergo');
check('plan ergo first', C.sourcePlan(C.classifyIntent('Tell me something about today'),
  'Tell me something about today')[0] === 'ergo');
const a1 = C.composeAttachmentReply({items:[{kind:'image',width:1170,height:2532,
  colors:['deep red','teal'],brightness:0.28,edgeDensity:0.21,concepts:['screenshot']}]},'',ergo);
const a2 = C.composeAttachmentReply({items:[{kind:'image',width:4000,height:3000,
  colors:['sky blue','leaf green'],brightness:0.7,edgeDensity:0.04,concepts:['landscape']}]},'',[]);
check('attachment utilized', /deep red/.test(a1) && /portrait/.test(a1));
check('attachments varied', a1 !== a2 && /sky blue/.test(a2));

// --- personal/open routing before factual; composeOpen wins ---
const A = global.AutumnAssimilate;
for (const [q, theme] of [['Tell me something about today','today'],
  ['What are your plans tonight?','plans'],
  ['How do you feel about mornings?','feelings'],
  ['What is your opinion on patience?','opinion'],
  ['How was your day?','today']]) {
  const i = C.classifyIntent(q);
  check(q+' open/'+theme, i.kind==='conversation' && i.open && i.theme===theme);
  check(q+' no web in plan', !C.sourcePlan(i, q).includes('web'));
}
check('story about today stays creative',
  C.classifyIntent('Tell me a story about today').kind==='creative');
check('definition stays definition',
  C.classifyIntent('What does today mean?').kind==='definition');
check('factual stays factual',
  C.classifyIntent('Who wrote Dune?').kind==='factual');
// Relevance gate: title/cast/EP/album recital never answers open.
const titleLookup = [{type:'web',payload:{title:'Today',extract:
  'Today is an EP by the band Example, released in 2020. '+
  'Today is a 2021 film directed by Someone. It stars A and B, '+
  'and the cast includes C. The album track listing has nine songs.'}}];
for (const q of ['Tell me something about today','What are your plans tonight?']) {
  const r = C.composeErgoReply({prompt:q, research:titleLookup});
  check(q+' rejects title lookup', !/EP by|directed by|cast includes|track listing/.test(r) && r.length>60);
}
check('relevantForOpen gate', !C.relevantForOpen('Today is an album by X.') &&
  !A.relevantForOpen('It stars A and B.') &&
  C.relevantForOpen('Today feels like a page still being written.'));
check('filterResearchForOpen drops title extract',
  C.filterResearchForOpen(titleLookup).length===0);
// Turn-aware seed variation for repeats.
const r1 = C.composeErgoReply({prompt:'Tell me something about tonight',research:[]});
const r2 = C.composeErgoReply({prompt:'Tell me something about tonight',research:[]});
check('repeat varies', r1 !== r2);
const t1 = C.composeErgoReply({prompt:'How do you feel about rain?',research:[],turn:1});
const t2 = C.composeErgoReply({prompt:'How do you feel about rain?',research:[],turn:2});
check('turn varies', t1 !== t2);
// Streaming decoded samples: chunked, bounded, incremental.
const many = [{type:'ergo',payload:{result:{entries:[{sample:
  Array.from({length:100},(_,i)=>({text:'(mdb:'+(i%10)+')',angleDegrees:i%10}))}]}}}];
const chunkSizes = [];
const steer = A.ergoSteering(many,{onChunk:c=>chunkSizes.push(c.length)});
check('stream chunks of 8', chunkSizes.length===8 && chunkSizes.every(n=>n===8));
check('stream bounded at 64', steer.streaming.bounded &&
  steer.streaming.totalSamples===100 && steer.samples===64);
check('stream honesty debug-only label',
  /not inference/.test(steer.streaming.honesty));
const openMeta = A.composeOpen('Tell me something about today',
  C.classifyIntent('Tell me something about today'), many, 3);
check('composeOpen streaming meta', openMeta.meta.streaming.chunks===8 &&
  !/mdb|decoded|inference/.test(openMeta.text));
const dbg = C.composeDebugDetails({prompt:'Tell me something about today',
  research:many});
check('debug honesty line', /streamed into compose steering/.test(dbg) &&
  /not inference or generation/.test(dbg) && /debug-only/.test(dbg));
// Intuition concept record persisted + adapter params, no fake gen.
let hook = null;
global.AutumnIntuition = { onConceptRecord:(rec,params)=>{ hook={rec,params}; } };
C.composeAttachmentReply({items:[{kind:'image',width:800,height:600,
  colors:['teal','amber'],brightness:0.5,saturation:0.4,edgeDensity:0.1,
  concepts:['landscape','vivid colour'],ocrText:'hello'}]},'',ergo);
const records = C.intuitionConceptRecords();
check('concept record persisted', records.length>=1 &&
  records[records.length-1].palette.includes('teal') &&
  Math.abs(records[records.length-1].aspect-800/600)<1e-9 &&
  records[records.length-1].concepts.includes('landscape'));
check('adapter hook fired', !!hook && hook.params.recordId===hook.rec.id &&
  hook.params.conditioning.palette.includes('amber') &&
  hook.params.conditioning.promptPlanning.ocrText==='hello');
check('no faked generation', hook.params.generation.available===false &&
  /no generation faked/.test(hook.params.generation.reason));
delete global.AutumnIntuition;
// C1-C10 admin list.
const conflicts = C.docConflicts();
check('C1-C10 listed pending', conflicts.length===10 &&
  conflicts[0].id==='C1' && conflicts[9].id==='C10' &&
  conflicts.every(c=>c.ruling==='pending' && c.operative));

// Point-blank generation: no meta narration, no prescriptive banks.
const fs2=require('fs');
const assimSrc=fs2.readFileSync(__dirname+'/../js/autumn-assimilate.js','utf8');
check('no opener/closer banks', !/openers:\s*\[/.test(assimSrc) && !/closers:\s*\[/.test(assimSrc));
['Tell me something about today','What are your plans?','I feel sad today','Thank you'].forEach(q=>{
  const t=A.composeOpen(q,{intent:'conversation'},[]).text;
  check('no meta narration: '+q, !/i have been thinking|as an ai|let me think|i am listening/i.test(t) && t.length>20);
});
// --- prescriptive formula killed: today/plans/news substantive ---

const FORMULA = /answers with|become next|life is never decoration|pairing is where the new shape/i;
for (const q of ['Tell me something about today','Give me some news about today',
  'What are your plans?','How do you feel about mornings?',
  'What is your opinion on patience?','Tell me about autumn leaves']) {
  const r = C.composeErgoReply({prompt:q, research:[]});
  check('no formula: '+q, !FORMULA.test(r));
}
const todayR = C.composeErgoReply({prompt:'Tell me something about today',research:[]});
const nowD = new Date();
const monthName = nowD.toLocaleString('en-US',{month:'long'});
check('today real date', todayR.includes(monthName) &&
  todayR.includes(String(nowD.getFullYear())));
const plansR = C.composeErgoReply({prompt:'What are your plans?',research:[]});
check('plans actual', /learn|journal|conversation/i.test(plansR) && plansR.length>80);
const newsWeb = [{type:'web',payload:{news:true,headlines:[
  'The city council approved the new transit plan on Thursday after a long debate.',
  'Scientists reported a breakthrough in battery storage at a conference today.',
  'The national team won its opening match in front of a home crowd.']}}];
const newsR = C.composeErgoReply({prompt:'Give me some news about today',research:newsWeb});
check('news headlines', /transit plan/.test(newsR) && /battery storage/.test(newsR) &&
  !FORMULA.test(newsR));
const rep1 = C.composeErgoReply({prompt:'Tell me something about today',research:[]});
const rep2 = C.composeErgoReply({prompt:'Tell me something about today',research:[]});
check('today repeat varies', rep1 !== rep2);
console.log(pass + '/' + (pass+fail) + ' pass');
process.exit(fail ? 1 : 0);
