import assert from 'node:assert/strict';
import * as K from './testbuild/areas/data/linkModel.js';
import * as M from './testbuild/areas/data/areaModel.js';
import * as W from './testbuild/areas/engine/webLayout.js';
let n=0;const ok=async(name,f)=>{await f();n++;console.log('  ok  -',name)};
const D=()=>{const d=K.makeDefaultLinkMap();K.seedLinkTypes(d);return d},A=D().areas;
const N=(...l)=>l.map(([path,...links])=>({path,title:path,areas:[],raw:[],links}));
const T=o=>new Map(Object.entries(o).map(([p,l])=>[p,l.map(([name,...to])=>({key:'Link '+name,name,to}))]));
await ok('link types survive being written to notes and read back',()=>{
  const d=D(),docs=[...M.domainDocs(d,()=>'').values()];assert.equal(docs.length,5);
  const read=docs.map(x=>M.readDomainDoc({'Defines link type':x.name,...(x.extra['Reverse name']?{'Reverse name':x.extra['Reverse name']}:{}),Line:x.extra.Line,Color:x.color,Order:x.order},K.LINK_KEYS));
  assert.deepEqual(read,docs);const e=K.makeDefaultLinkMap();M.applyDomainDocs(e,read);assert.deepEqual([...M.domainDocs(e,()=>'').values()],docs);
  assert.equal(M.readDomainDoc({Domain:'X'},K.LINK_KEYS),null);});
await ok('reads every way a link can be typed, and skips what is not a link',()=>{
  const p=K.linkProps({'Link Built on':[['A']],'link informs':['[[B|b]]','[[f/C#x]]'],'Link to video':'https://x.y',Links:['[[Z]]'],Link:'[[Q]]','Link Relates to':[[['D']]],'Link Example of':null});
  assert.deepEqual(p.map(x=>[x.name,x.values.map(K.linkTarget)]),[['Built on',['A']],['informs',['B','f/C']],['Relates to',['D']]]);});
await ok('reverse name reads the link the other way; both spellings are one link',()=>{
  const e=K.buildEdges(N(['a'],['b']),T({a:[['Authored by','b']],b:[['authored','a']]}),A);
  assert.equal(e.length,1);assert.deepEqual([e[0].a,e[0].b,e[0].type,e[0].at.length],['a','b','Authored by',2]);
  assert.equal(K.readsAs(e[0],'a',A),'Authored by');assert.equal(K.readsAs(e[0],'b',A),'Authored');});
await ok('a plain link gives way to a typed one, and counts once in both directions',()=>{
  const e=K.buildEdges(N(['a','b','c'],['b','a'],['c','a']),T({b:[['Relates to','a']]}),A);
  assert.deepEqual(e.map(x=>[x.a,x.b,x.type]),[['b','a','Relates to'],['a','c','']]);});
await ok('no links to itself, to hidden notes or with unknown types',()=>assert.equal(K.buildEdges(N(['a','a','gone']),T({a:[['Informs','a','gone'],['Nope','a']]}),A).length,0));
await ok('new links: skips existing ones, also reversed when both ways mean the same',()=>{
  const e=K.buildEdges(N(['a'],['b'],['c']),T({a:[['Relates to','b'],['Built on','b']]}),A);
  assert.deepEqual(K.newLinks(['b','c'],'Relates to',['a'],e,A),[['c','a']]);assert.deepEqual(K.newLinks(['b'],'Built on',['a'],e,A),[['b','a']]);
  assert.deepEqual(K.newLinks(['a','b'],'Relates to',['a','b'],[],A),[['a','b']]);});
await ok('edits to one note are written together',()=>assert.equal(K.groupEdits([{path:'a',add:[{type:'x',to:'b'}]},{path:'a',remove:[{key:'k',to:'c'}]},{path:'b'}]).length,2));
const clash=(spots,W0)=>{const b=[...spots.values()].map(s=>({x0:s.side>0?s.x-7:s.x-W0,x1:s.side>0?s.x+W0:s.x+7,y:s.y,h:s.gap===44?34:18}));let c=0;for(let i=0;i<b.length;i++)for(let j=0;j<i;j++)if(Math.abs(b[i].y-b[j].y)<(b[i].h+b[j].h)/2&&b[i].x0<b[j].x1&&b[j].x0<b[i].x1)c++;return c};
await ok('outside notes: never over each other or over the domain\'s own notes, up to 2 steps',()=>{
  for(const k of[1,2,5,23,60,137,200])for(const depth of[0,1,2]){
    const inner=new Map(),links=[];let z=7;const r=m=>(z=z*48271%2147483647)%m;
    for(let i=0;i<k;i++)inner.set('i'+i,{x:(i%2?-1:1)*(i%3?535:400),y:(i-k/2)*13,side:i%2?-1:1,step:0,gap:26});
    for(let i=0;i<k*2;i++)links.push(['i'+r(k),'o'+r(k)],['o'+r(k),'p'+r(k*2)],['i'+r(k),'i'+r(k)]);
    const w=W.layoutOutside(inner,links,depth,835);
    assert.ok([...w.spots.keys()].every(p=>!inner.has(p)));assert.ok([...w.spots.values()].every(s=>s.step>0&&s.step<=depth&&Math.abs(s.x)>=835));assert.equal(clash(w.spots,W.NAME+6),0,`${k}/${depth}`);
    if(depth&&k>2)assert.ok(w.spots.size>0);}});
await ok('note view: no names over each other, 1 to 150 links',()=>{for(const k of[1,2,3,9,40,150])assert.equal(clash(W.layoutAround(Array.from({length:k},(_,i)=>'n'+i)).spots,W.NAME+16),0,String(k))});
await ok('grouped views: notes that must stay visible are never behind "n more"',async()=>{
  const A2=await import('./testbuild/areas/engine/areaLayout.js');const own=Array.from({length:40},(_,i)=>({path:`f/${i}.md`,title:'n'+i,areas:[],raw:[],links:[]})),node={name:'x',cfg:{color:'#fff',order:0},children:[],depth:0,own,total:40};
  const shown=k=>A2.layoutFocus(node,new Set(),k).hubs[0].items;assert.equal(shown().length,13);assert.equal(shown(n=>Number(n.path.slice(2,-3))<20).length,21);assert.equal(shown(()=>true).length,40);});
console.log(`\n${n} passing`);
