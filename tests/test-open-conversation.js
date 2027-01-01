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
console.log(pass + '/' + (pass+fail) + ' pass');
process.exit(fail ? 1 : 0);
