import assert from 'node:assert/strict';
import * as R from './testbuild/areas/data/renameText.js';
import * as T from './testbuild/areas/data/typeModel.js';
import * as M from './testbuild/areas/data/areaModel.js';
import * as L from './testbuild/areas/engine/areaLayout.js';
let n=0;const ok=(name,f)=>{f();n++;console.log('  ok  -',name)};
const key=(t)=>R.renameKey(t,'Area','Domain');
ok('a note: only the name of the property changes, whatever its form',()=>{
  for(const [a,b] of [
    ['---\ntags:\n  - x\nArea:\n  - Work\n---\nArea: text','---\ntags:\n  - x\nDomain:\n  - Work\n---\nArea: text'],
    ['---\r\nArea: [Work, "Life"]\r\nz: 1\r\n---\r\nA','---\r\nDomain: [Work, "Life"]\r\nz: 1\r\n---\r\nA'],
    ['---\nArea:\n---\n','---\nDomain:\n---\n'],['---\narea: a\n---','---\nDomain: a\n---'],['---\n"Area": a\n---\n','---\n"Domain": a\n---\n'],
    ['---\nArea: Поэзия\nАрея: x\n---\n---\nArea: b\n---','---\nDomain: Поэзия\nАрея: x\n---\n---\nArea: b\n---'],
  ]){assert.equal(key(a),b);}
  assert.equal(R.renameKey(key('---\nArea: a\n---\n'),'Domain','Area'),'---\nArea: a\n---\n');});
ok('a note: left alone without the property, and when it has both',()=>{
  for(const t of ['Area: x','---\nAreas: x\n---\n','---\nMy Area: x\n---\n','---\nlist:\n  Area: x\n---\n','---\nnote: Area\n---\n','text\n---\nArea: a\n---\n','---\n---\nArea: a\n---\n'])assert.equal(key(t),'none',t);
  assert.equal(key('---\nArea: a\nDomain: b\n---\n'),'both');assert.equal(key('---\nArea: a\nDomains: b\n---\n'),'---\nDomain: a\nDomains: b\n---\n');});
ok('a base: columns, filters, sorting and widths, but no folder or tag',()=>{
  const b='filters:\n  and:\n    - file.inFolder("Vault/50 Areas")\n    - file.hasTag("area/job")\n    - Area.contains("Area 51")\n    - note["Area"] == "Work"\nproperties:\n  note.Area:\n    displayName: Area\nviews:\n  - type: table\n    groupBy:\n      property: Area\n    order:\n      - Area\n      - SubArea\n      - note.Area\n    sort:\n      - property: Area\n        direction: ASC\n    columnSize:\n      note.Area: 167\n';
  const r=R.renameInQuery(b,'Area','Domain',false);
  assert.ok(r.includes('"Vault/50 Areas"')&&r.includes('"area/job"')&&r.includes('Domain.contains("Area 51")')&&r.includes('note["Domain"]')&&r.includes('- SubArea')&&r.includes('note.Domain: 167')&&r.includes('- Domain\n')&&r.includes('property: Domain'));
  assert.equal(r.match(/Area/g).length,3);assert.equal(R.renameInQuery(r,'Domain','Area',false),b);});
ok('a query in a note: changed, also in a callout; text and scripts around it are not',()=>{
  const t='Area here\n```dataview\nTABLE Area as "Area", length(rows) FROM "Vault/50 Areas" and #area/job\nFLATTEN area\nWHERE contains(Area,"Notes")\n```\n> [!note]\n> ```dataview\n> LIST FROM "x" WHERE Area\n> ```\n```js\nArea\n```\n```dataviewjs\ndv.pages().Area\n```\n`= this.Area`';
  const r=R.renameInBlocks(t,'Area','Domain');
  assert.equal(r,'Area here\n```dataview\nTABLE Domain as "Domain", length(rows) FROM "Vault/50 Areas" and #area/job\nFLATTEN Domain\nWHERE contains(Domain,"Notes")\n```\n> [!note]\n> ```dataview\n> LIST FROM "x" WHERE Domain\n> ```\n```js\nArea\n```\n```dataviewjs\ndv.pages().Area\n```\n`= this.Area`');});
const note=(t,i,links=[])=>({path:`${t}/${i}.md`,title:`${t} ${i}`,areas:[t],raw:[t],links});
ok('compact map: 6 notes and "n more", never "1 more", the most linked first',()=>{
  const d=M.makeDefaultAreaMap(),k=[0,1,6,7,8,300];k.forEach((_,i)=>M.addArea(d,'T'+i));
  const ns=k.flatMap((c,i)=>Array.from({length:c},(_,j)=>note('T'+i,j))),m=M.buildAreaModel(d,ns);
  const o=L.layoutOverview(m,new Map([['T5/250.md',9]]),6,true),by=n=>o.circles.find(c=>c.node.name===n).items;
  assert.deepEqual(k.map((_,i)=>by('T'+i).filter(x=>x.kind==='note').length),[0,1,6,7,6,6]);assert.equal(by('T4').at(-1).label,'2 more');assert.equal(by('T5').at(-1).label,'294 more');assert.ok(by('T5').some(x=>x.note?.path==='T5/250.md'));});
ok('compact map: names never overlap, with 1 to 40 types',()=>{for(const c of[1,2,3,6,7,9,14,22,40]){
  const d=M.makeDefaultAreaMap();for(let i=0;i<c;i++)M.addArea(d,'T'+i);
  const m=M.buildAreaModel(d,Array.from({length:c*12},(_,j)=>note('T'+j%c,j))),o=L.layoutOverview(m,new Map(),6,true),b=[];
  o.circles.forEach(q=>q.items.forEach(x=>b.push({y:x.y,x0:x.side>0?x.x-8:x.x-170,x1:x.side>0?x.x+170:x.x+8,q})));
  let bad=0;for(let i=0;i<b.length;i++){for(let j=0;j<i;j++)if(Math.abs(b[i].y-b[j].y)<15&&b[i].x0<b[j].x1&&b[j].x0<b[i].x1)bad++;
    o.circles.forEach(q=>{const dx=Math.max(b[i].x0-q.x,0,q.x-b[i].x1),dy=Math.max(Math.abs(b[i].y-q.y)-8,0);if(Math.hypot(dx,dy)<q.r)bad++})}
  assert.equal(bad,0,`${c} types`);}});
ok('starting notes are read back as types',()=>assert.equal(T.starterTypes().length,6));
console.log(`\n${n} passing`);
