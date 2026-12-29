import assert from 'node:assert/strict';
import * as M from './testbuild/areas/data/areaModel.js';
import * as L from './testbuild/areas/engine/areaLayout.js';
const note=(path,areas=[],links=[])=>({path,title:path.split('/').pop().replace('.md',''),raw:areas,areas:M.readAreas(areas),links});
let n=0;const ok=(name,f)=>{f();n++;console.log('  ok  -',name)};
ok('reads text, lists, wikilinks and empties',()=>{
  assert.deepEqual(M.readAreas(['Notes','[[Work|w]]',null,'Notes']),['Notes','Work']);assert.deepEqual(M.readAreas('life'),['life']);assert.deepEqual(M.readAreas(null),[]);});
ok('editing keeps other values as typed',()=>{
  assert.deepEqual(M.editAreaValue(['[[A]]','B'],['C'],['B']),['[[A]]','C']);assert.deepEqual(M.editAreaValue('A',['A'],[]),['A']);assert.deepEqual(M.editAreaValue(undefined,['A'],[]),['A']);});
ok('deep nesting counts each note once',()=>{
  const d=M.makeDefaultAreaMap();['W','M','A','X'].forEach((x,i)=>M.addArea(d,x,[undefined,'W','M','A'][i]));
  const m=M.buildAreaModel(d,[note('1.md',['X','W']),note('2.md',['A']),note('3.md')]);
  assert.equal(m.top.length,1);assert.equal(m.top[0].total,2);assert.equal(m.byName.get('X').depth,3);assert.equal(m.unplaced.length,1);assert.deepEqual(M.trail('X',d.areas),['W','M','A','X']);});
ok('circular parents never hide a domain',()=>{
  const d=M.makeDefaultAreaMap();M.addArea(d,'A');M.addArea(d,'B','A');d.areas.A.parent='B';
  const seen=new Set();const walk=x=>{seen.add(x.name);x.children.forEach(walk)};M.buildAreaModel(d,[]).top.forEach(walk);assert.equal(seen.size,2);});
ok('merge moves children, also into its own descendant',()=>{
  const d=M.makeDefaultAreaMap();M.addArea(d,'A');M.addArea(d,'B','A');M.addArea(d,'C','A');M.mergeAreaConfig(d,'A','B');
  assert.deepEqual(Object.keys(d.areas).sort(),['B','C']);assert.equal(d.areas.B.parent,undefined);assert.equal(d.areas.C.parent,'B');});
ok('placing a note moves no other loose note',()=>{
  const ns=Array.from({length:900},(_,i)=>note(`V/f${i%7}/n${i}.md`));
  const all=new Set(ns.map(x=>x.path)),a=L.layoutHalo(ns,all,600);all.delete(ns[5].path);const b=L.layoutHalo(ns,all,600);
  const at=new Map(b.dots.map(d=>[d.note.path,d.x+','+d.y]));assert.equal(b.dots.length,899);
  a.dots.forEach(d=>{if(d.note!==ns[5])assert.equal(at.get(d.note.path),d.x+','+d.y)});});
ok('a path in a note sets the domain and rebuilds nesting',()=>{
  const d=M.makeDefaultAreaMap(),ns=[note('1.md',['life/Planning']),note('2.md',['Planning']),note('3.md',['Work/Management/Agile'])];
  assert.ok(M.ensureAreas(d,ns));assert.deepEqual(Object.keys(d.areas).sort(),['Agile','Management','Planning','Work','life']);
  assert.equal(M.fullPath('Agile',d.areas),'Work/Management/Agile');assert.equal(M.buildAreaModel(d,ns).byName.get('Planning').total,2);assert.equal(M.ensureAreas(d,ns),false);});
ok('edits path values by name, drops old path-named domains',()=>{
  const d=M.makeDefaultAreaMap();M.addArea(d,'life');M.addArea(d,'Planning','life');M.addArea(d,'life/Planning');
  M.ensureAreas(d,[]);assert.equal(d.areas['life/Planning'],undefined);
  assert.deepEqual(M.editAreaValue(['life/Planning','A'],[],['Planning']),['A']);assert.deepEqual(M.editAreaValue(['life/Planning'],['Planning'],[]),['life/Planning']);
  assert.deepEqual(M.readAreas(['[[Folder/Note]]']),['Note']);});
ok('once a domain is known, a path in a note no longer moves it',()=>{
  const d=M.makeDefaultAreaMap();M.addArea(d,'A');M.addArea(d,'B');M.addArea(d,'X','A');
  M.ensureAreas(d,[note('1',['B/X'])]);assert.equal(d.areas.X.parent,'A');});
ok('domain notes round-trip the whole structure',()=>{
  const d=M.makeDefaultAreaMap();['W','M','A','L','P'].forEach((x,i)=>M.addArea(d,x,[undefined,'W','M',undefined,'L'][i]));d.areas.L.order=-1;
  const docs=[...M.domainDocs(d,()=>'folder').values()];
  assert.deepEqual(docs.map(x=>[x.name,x.order,x.subs]),[['L',1,['P']],['P',null,[]],['W',2,['M']],['M',null,['A']],['A',null,[]]]);
  const e=M.makeDefaultAreaMap();M.applyDomainDocs(e,docs);
  assert.deepEqual([...M.domainDocs(e,()=>'?').values()],docs);
  docs[0].subs=[];docs[2].subs=['M','P'];M.applyDomainDocs(e,docs);assert.equal(M.fullPath('P',e.areas),'W/P');});
ok('reads domain notes however they are typed, and survives loops',()=>{
  assert.deepEqual(M.readDomainDoc({domain:'Planning',Subdomains:[[['Health']],'[[Vault/Domains/x 2|x]]','y'],Order:'3'}),{name:'Planning',color:'',icon:'',order:3,subs:['Health','x','y']});
  assert.equal(M.readDomainDoc({title:'a'}),null);
  const d=M.makeDefaultAreaMap();const D=(name,subs)=>({name,color:'',icon:'',order:null,subs});
  M.applyDomainDocs(d,[D('A',['B']),D('B',['A','A']),D('C',['C'])]);assert.equal(M.buildAreaModel(d,[]).byName.size,3);assert.ok(M.domainDocs(d,()=>'').size===3);});
ok('a line knows its shared notes and links, each counted once',()=>{
  const d=M.makeDefaultAreaMap();['A','B','C'].forEach(x=>M.addArea(d,x));M.addArea(d,'S','A');
  const ns=[note('1',['S','B'],['2','2','3','1']),note('2',['A','B'],['1']),note('3',['C'],['gone']),note('4',[],['1'])];
  const t=M.areaTies(M.buildAreaModel(d,ns),d.areas),ab=t.find(x=>x.a==='A'&&x.b==='B');
  assert.deepEqual(ab.shared.map(x=>x.path),['1','2']);assert.deepEqual(ab.links.map(l=>l.from.path+l.to.path),['12','21']);
  assert.deepEqual(t.map(x=>x.a+x.b).sort(),['AB','AC','BC']);});
console.log(n+' passing');
