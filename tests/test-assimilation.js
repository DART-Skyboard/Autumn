// Assimilation: replies composed FROM retrieved material across
// training trees, packs, journal, native, Ergo, web.
const assert=require('assert');const fs=require('fs');const path=require('path');
const store=new Map();
global.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const asm=require('../js/autumn-assimilate.js');
const idx=JSON.parse(fs.readFileSync(path.join(__dirname,'../data/library-index.json'),'utf8'));
asm.setLibraryIndex(idx);
const c=require('../js/autumn-connectors.js');
let n=0;const ok=m=>{n++;console.log('ok -',m)};
// inventory both trees
assert(idx.trees['grammar-categories'].catalogs>=50&&idx.trees['grammar-categories'].refs>1000);
assert(idx.trees['script-reference-types'].catalogs>=75&&idx.trees['script-reference-types'].refs>1800);
assert(idx.refs.length>3000&&idx.samples.length>=10&&idx.coderef['coderef/tldr.json'].count>1900);
ok('both training trees inventoried: books '+idx.trees['grammar-categories'].refs+' refs, code '+idx.trees['script-reference-types'].refs+' refs');
// Egypt story uses Egypt material, not seed template
const eg=c.composeErgoReply({prompt:'Tell me a story about Egypt'});
assert(/Nile|scribe|hieroglyph|pyramid|papyrus/i.test(eg)&&!/silver seeds|starlight/.test(eg),eg);ok('Egypt story from Egypt material');
// microphones / black holes from sources
assert(/diaphragm|condenser|dynamic/i.test(c.composeErgoReply({prompt:'Tell me what microphones are'})));ok('microphones grounded');
assert(/event horizon/i.test(c.composeErgoReply({prompt:'Tell me what black holes are'})));ok('black holes grounded');
// gravity not recital, sky Rayleigh, joke pun, rain poem images
const g=c.composeErgoReply({prompt:'Tell me about gravity'});
assert(/attraction between masses|curvature of spacetime/.test(g)&&g.length<400,g);ok('gravity direct, no recital');
assert(/Rayleigh|scatter/.test(c.composeErgoReply({prompt:'Why is the sky blue?'})));ok('sky blue Rayleigh');
const joke=c.composeErgoReply({prompt:'Tell me a joke about rain'});
assert(/under the weather/.test(joke),joke);ok('joke pun intact');
const poem=c.composeErgoReply({prompt:'Write a poem about rain'});
assert(/puddles|petrichor|silver thread|tin|roof drumming/i.test(poem)&&!/breathe slow/.test(poem),poem);ok('rain poem from rain images');
// novel topic woven from web research
const novel=c.composeErgoReply({prompt:'Tell me a story about axolotls',research:[{type:'web',payload:{extract:'Axolotls are salamanders that keep their larval gills for life. They can regrow limbs, parts of the heart, and even sections of the brain.'}}]});
assert(/axolotl/i.test(novel)&&/gills|regrow/.test(novel),novel);ok('novel topic assimilates web material');
// retrieval across sources + ranking/dedupe
const got=asm.retrieve('Tell me about audio microphones',{kind:'definition',term:'microphones'},[
 {type:'journal',payload:{texts:['Microphones in the studio captured the rain on the roof beautifully.']}},
 {type:'native',payload:{hits:[{why:'word "microphones"',value:{role:'audio transducer device for sound'}}]}},
 {type:'ergo',payload:{result:{entries:[{sample:[{text:'Microphones convert acoustic pressure into signals.'}]}]}}}]);
const sources=new Set(got.items.map(i=>i.source));
assert(sources.has('static-pack')&&got.libRefs.length>0,JSON.stringify(got.libRefs));ok('retrieval spans pack + library refs: '+[...sources].join(','));
// recap reliability incl. lantern + phrasing variants
const story=c.composeErgoReply({prompt:'Tell me a bedtime story'});
for(const q of ['What was the story about?','What was that about?','Recap']){
  const r=c.composeErgoReply({prompt:q});
  assert(!/do not know|look it up|not started/i.test(r),q+' => '+r);
} ok('recap reliable: '+c.composeErgoReply({prompt:'What was that about?'}));

// axolotls: conversational synthesis, no truncated Wikipedia recital
const axo=c.composeErgoReply({prompt:'Tell me about axolotls',research:[{type:'web',payload:{extract:'The axolotl (/ˈæksəlɒtəl/; Ambystoma mexicanum) is a paedomorphic salamander closely related to the tiger salamander. The species was originally found in several lakes underlying what is now Mexico City, such as Lake Xochimilco and Lake Chalco, and'}}]});
assert(/axolotl is a paedomorphic salamander/i.test(axo)&&!/Ambystoma|æks|and\s*$|\.\.\./.test(axo.trim()),axo);ok('axolotls synthesized, no truncation: '+axo);
// Python for loop: grammar must not corrupt code terms; coderef answer
const gram=require('../js/autumn-grammar-reference.js');
assert.strictEqual(gram.correct('How do I write a for loop in Python?').corrected,'How do I write a for loop in Python?');
ok('grammar preserves loop/python');
const py=c.composeErgoReply({prompt:'How do I write a for loop in Python?'});
assert(/for letter in "cat":/.test(py)&&/print\(letter\)/.test(py)&&/iterable/.test(py)&&!/look/.test(py),py);
ok('python for loop from coderef sample with example');
const fn=c.composeErgoReply({prompt:'How do I write a function in Python?'});
assert(/def square\(n\):/.test(fn),fn);ok('python function example');
// Egypt splice smoothing
assert(/old truth of the place\. (Egypt|The pyramids|Egyptian)/.test(eg),eg);ok('egypt fact splice smoothed');

// Live retest 2027-01-01 fixes: band namesake, duplicate definition,
// axolotl traits over habitat-history, recap not "recipe", poem meta.
const mic=c.composeErgoReply({prompt:'Tell me about microphones',research:[{type:'web',payload:{extract:'A microphone is a device that converts sound into an electrical signal. The band Microphones is an American indie band from Chicago, Illinois, formed in 1996. It was the primary musical project of Phil Elverum until 2003, when he began recording as Mount Eerie.'}}]});
assert(!/band|Elverum|Mount Eerie/i.test(mic),mic);ok('microphones: no band namesake drift: '+mic);
const nov=c.composeErgoReply({prompt:'Tell me about novels',research:[{type:'web',payload:{extract:'A novel is a relatively long work of narrative fiction, typically written in prose and published as a book. The novel is a relatively long work of narrative fiction, typically written in prose and published as a book. The current English word derives from the Italian novella for new.'}}]});
assert((nov.match(/relatively long work/g)||[]).length===1,nov);ok('novels: definition not duplicated');
const axo2=c.composeErgoReply({prompt:'Tell me about axolotls',research:[{type:'web',payload:{extract:'The axolotl is a species of mole salamander. Axolotls originally inhabited a system of interconnected lakes and wetlands in the Valley of Mexico, including Lake Xochimilco and Lake Chalco. These lakes were drained by Spanish settlers after the conquest of the Aztec Empire. The axolotl keeps its feathery external gills for life and can regenerate limbs and parts of its heart.'}}]});
assert(/gills|regenerate/i.test(axo2)&&!/drained/i.test(axo2),axo2);ok('axolotls definition-habitat-traits: '+axo2);
assert.strictEqual(gram.correct('Recap that story for me.').corrected,'Recap that story for me.');
ok('grammar preserves recap');
const poem2=c.composeErgoReply({prompt:"Write me a poem",research:[{type:'native',payload:{hits:[{why:'word "poem"',value:{}}]}}]});
assert(!/native index/i.test(poem2),poem2);ok('poem: no native-index meta leak');


// Singular research query + band variant + pronoun trait sentence.
assert.strictEqual(c.researchQuery('Tell me about novels'),'novel');
assert.strictEqual(c.researchQuery('Tell me about microphones'),'microphone');
assert.strictEqual(c.researchQuery('Tell me about axolotls'),'axolotl');
ok('research query singularizes topic');
const mic2=c.composeErgoReply({prompt:'Tell me about microphones',research:[{type:'web',payload:{extract:'The Microphones were an American indie folk, indie rock, and experimental project from Olympia, Washington.'}}]});
assert(!/indie|Olympia/i.test(mic2),mic2);ok('microphones: band variant rejected');
const axo3=c.composeErgoReply({prompt:'Tell me about axolotls',research:[{type:'web',payload:{extract:'The axolotl is a species of mole salamander. Axolotls originally inhabited lakes and wetlands in the Valley of Mexico, including Lake Xochimilco. These lakes were drained by Spanish settlers. They are unusual among amphibians in that they reach adulthood without undergoing metamorphosis, keeping their external gills.'}}]});
assert(/metamorphosis|gills/i.test(axo3),axo3);ok('axolotls pronoun trait included: '+axo3);

// dynamic sync: shipped index + condense new refs
let condensed=0;global.Shell64Learn={learnSource:()=>{condensed++;return{added:1}}};
global.AutumnJournal={observe:()=>{}};
asm.syncLibrary({fetchImpl:()=>Promise.resolve({ok:true,json:()=>Promise.resolve(idx)}),adminSync:false})
 .then(r=>{assert(r.ok&&r.refs>3000);ok('sync shipped index refs='+r.refs);
   console.log('\n'+n+' assimilation tests passed');});
