import assert from 'node:assert/strict';
import * as M from './testbuild/areas/data/areaModel.js';
import * as T from './testbuild/areas/data/typeModel.js';
import * as L from './testbuild/areas/engine/typeLayout.js';
const note=(i,t=[])=>({path:`f/${i}.md`,title:'n'+i,raw:t,areas:t,links:[]});
import * as B from './testbuild/areas/engine/branchLayout.js';
import * as X from './testbuild/areas/data/archiveTag.js';
let n=0;const ok=(name,f)=>{f();n++;console.log('  ok  -',name)};
ok('a note has one type: setting replaces, removing clears only a match',()=>{
  assert.equal(M.editSingleValue('Book',['Person'],[]),'Person');assert.equal(M.editSingleValue(['Book'],[],['Book']),null);
  assert.equal(M.editSingleValue('Book',[],['Person']),'Book');assert.equal(M.editSingleValue(undefined,[],['Person']),null);});
ok('type notes use their own properties and are not read as domains',()=>{
  const fm={'Defines note type':'Book',Color:'#fff',Icon:'book',Order:2};
  assert.equal(M.readDomainDoc(fm),null);assert.deepEqual(M.readDomainDoc(fm,T.TYPE_KEYS),{name:'Book',color:'#fff',icon:'book',order:2,subs:[]});
  assert.equal(M.readDomainDoc({Domain:'X'},T.TYPE_KEYS),null);assert.equal(M.readDomainDoc({'Note type':'Book'},T.TYPE_KEYS),null);});
ok('starting types round-trip',()=>{
  const d=T.makeDefaultTypeMap();T.seedTypes(d);const docs=[...M.domainDocs(d,T.typeIcon).values()];
  assert.deepEqual(docs.map(x=>x.name),['Method','Person','Workshop','Project','Topic','Book']);
  const e=T.makeDefaultTypeMap();M.applyDomainDocs(e,docs);assert.deepEqual([...M.domainDocs(e,T.typeIcon).values()],docs);});
ok('groups by main domain, in map order, no domain last',()=>{
  const areas={B:{order:0},A:{order:1},S:{order:0,parent:'A'}},of={'f/1.md':['S'],'f/2.md':['A','B'],'f/3.md':[]};
  assert.deepEqual(T.byDomain([note(1),note(2),note(3)],p=>of[p],areas).map(g=>[g.name,g.notes.length]),[['B',1],['A',2],[null,1]]);});
const fan=sizes=>{let k=0;return L.layoutFan(sizes.map((s,i)=>({item:i,notes:Array.from({length:s},()=>note(k++))})),340)};
const many=[[],[0],[90],[30,70],[40,5,60],[9,80,1,30],[0,0,0,0,0,0],[26,5,5,5,101,5],[400,0,1,7,3],Array.from({length:13},(_,i)=>i*9),Array.from({length:22},(_,i)=>(i*37)%160),Array.from({length:30},()=>12)];
ok('names never overlap each other or a circle, with 0 to 30 types',()=>{for(const sizes of many){
  const f=fan(sizes),b=f.groups.flatMap(g=>g.dots.map(d=>({l:d.side>0?d.x-7:d.x-f.width+9,r:d.side>0?d.x+f.width-9:d.x+7,y:d.y})));
  assert.equal(b.length,sizes.reduce((a,c)=>a+c,0));
  for(let i=0;i<b.length;i++)for(let j=i+1;j<b.length;j++)assert.ok(Math.abs(b[i].y-b[j].y)>=17||b[i].r<=b[j].l||b[j].r<=b[i].l,`overlap with ${sizes.length} types`);
  for(const g of f.groups)for(const o of b)assert.ok(Math.hypot(Math.max(o.l-g.x,0,g.x-o.r),o.y-g.y)>=g.r,'name on a circle');}});
ok('every note stays in the slice of its type',()=>{for(const sizes of many){const f=fan(sizes),h=Math.PI/Math.max(1,sizes.length);
  for(const g of f.groups)for(const d of g.dots){const t=Math.atan2(d.y,d.x)-g.angle;assert.ok(Math.abs(Math.atan2(Math.sin(t),Math.cos(t)))<=h+1e-6);}}});
ok('a clear gap where two types meet at the sides',()=>{for(const n of [5,6,8,13,22]){
  const f=fan(Array(n).fill(150));for(const g of f.groups)for(const h of f.groups)if(g!==h)for(const a of g.dots)for(const b of h.dots)
    if(a.arc&&a.arc===b.arc&&a.side===b.side)assert.ok(Math.abs(a.y-b.y)>=L.ROW*1.85,`${n} types: ${Math.abs(a.y-b.y)}`);}});
ok('a growing type moves no other type or note',()=>{
  const a=L.layoutFan([5,30,8,20,3,9].map((s,i)=>({item:i,notes:Array.from({length:s},(_,k)=>note(i+'-'+k))})),340);
  const b=L.layoutFan([5,230,8,20,3,9].map((s,i)=>({item:i,notes:Array.from({length:s},(_,k)=>note(i+'-'+k))})),340);
  [0,2,3,4,5].forEach(i=>assert.deepEqual(a.groups[i],b.groups[i]));assert.equal(a.groups[1].x,b.groups[1].x);});
ok('dropping a circle back where it was keeps the order',()=>{for(const n of [2,6,13]){
  const f=fan(Array(n).fill(0));f.groups.forEach((g,i)=>assert.equal(L.seatAt(g,f.groups.filter(x=>x!==g)),i));}});
ok('archive tag: added once, removed in any spelling, other tags as typed',()=>{
  assert.deepEqual(X.editTags(['writing','Useful'],['archive'],[]),['writing','Useful','archive']);assert.deepEqual(X.editTags(null,['archive'],[]),['archive']);
  assert.deepEqual(X.editTags('a, b',['archive'],[]),['a','b','archive']);assert.deepEqual(X.editTags(['#Archive'],['archive'],[]),['#Archive']);
  assert.deepEqual(X.editTags(['area/job','Archived','archive'],[],['archive','archived']),['area/job']);assert.equal(X.editTags(['archive'],[],['archive','archived']),null);
  assert.ok(X.hasArchiveTag(['#archive'],['archive','archived']));assert.ok(X.hasArchiveTag(['Archived'],['archive','archived']));assert.ok(!X.hasArchiveTag(['archives','area/archive'],['archive','archived']));});
ok('hide, all and only',()=>{assert.deepEqual(['hide','all','only'].map(v=>[X.inView(v,true),X.inView(v,false)]),[[false,true],[true,true],[true,false]]);});
const H=(x,room)=>({lines:[x.name],width:Math.min(room,x.name.length*9+30)+0});
const dm=spec=>{const d=M.makeDefaultAreaMap(),ns=[];spec.forEach(([k,...subs],i)=>{M.addArea(d,'D'+i);for(let z=0;z<k;z++)ns.push({path:`${i}/${z}`,title:'t',raw:[],areas:['D'+i],links:[]});
  subs.forEach((m,j)=>{const q=`D${i}s${j}`;M.addArea(d,q,'D'+i);for(let z=0;z<m;z++)ns.push({path:`${i}/${j}/${z}`,title:'t',raw:[],areas:[q],links:[]})})});return M.buildAreaModel(d,ns).top};
const real=[[6],[33],[17],[10],[13,3,141],[31,3],[14,59],[15],[2,10,57],[8],[5,50,53,29],[4],[26],[39],[10],[5],[26],[69],[129],[6,152],[7],[125]];
const maps=[[],[[9]],[[9,4]],[[40],[30,9]],[[5,9],[9,80,3],[7]],[[90],[4,4,4],[0,30],[50,1]],real,real.slice().reverse(),real.map(()=>[12,30,8]),real.slice(3).concat(real.slice(0,3))];
ok('blocks: each sub-domain with its notes, at any depth, own notes last',()=>{
  const d=M.makeDefaultAreaMap();['A','B','C','D'].forEach((x,i)=>M.addArea(d,x,[undefined,'A','B','A'][i]));
  const m=M.buildAreaModel(d,[{path:'1',title:'1',raw:['A'],areas:['A'],links:[]}]);assert.deepEqual(B.domainBlocks(m.top[0]).map(x=>x.name),['B','C','D','A']);});
ok('all notes shown: nothing overlaps, every note is there, domains sit evenly',()=>{maps.forEach((spec,no)=>{
  const top=dm(spec),f=B.layoutBranches(top,H),t=[];
  f.branches.forEach((b,i)=>{assert.ok(Math.abs(Math.hypot(b.x,b.y)-f.R)<1e-6);assert.ok(Math.abs(b.angle-(-Math.PI/2+i*2*Math.PI/f.branches.length))<1e-9);
    b.blocks.forEach(k=>{k.dots.forEach(d=>t.push({l:d.side>0?d.x-7:d.x-b.width+14,r:d.side>0?d.x+b.width-14:d.x+7,y:d.y,h:8}));if(k.mark){const m=k.mark;t.push({l:m.side>0?m.x-10:m.x-m.width,r:m.side>0?m.x+m.width:m.x+10,y:m.y,h:9})}})});
  assert.equal(f.branches.reduce((a,b)=>a+b.blocks.reduce((c,k)=>c+k.dots.length,0),0),spec.flat().reduce((a,c)=>a+c,0));
  for(let i=0;i<t.length;i++)for(let j=i+1;j<t.length;j++)assert.ok(Math.abs(t[i].y-t[j].y)>=t[i].h+t[j].h||t[i].r<=t[j].l||t[j].r<=t[i].l,`map ${no}: ${JSON.stringify([t[i],t[j]])}`);
  f.branches.forEach(b=>t.forEach(o=>assert.ok(Math.hypot(Math.max(o.l-b.x,0,b.x-o.r),o.y-b.y)>=b.r,'on a domain circle')));});});
console.log(n+' passing');
