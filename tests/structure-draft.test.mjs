import test from 'node:test';
import assert from 'node:assert/strict';
import {changeStructure,emptyStructure,projectStructure,hasStructure,decodeStructure} from '../src/structure-draft.ts';

const nodes=[{id:'app.Service',name:'Service',qualname:'Service',module:'app',layer:3,declaration:'class'},
  {id:'spi.Port',name:'Port',qualname:'Port',module:'spi',layer:1,declaration:'interface'}];
const edge={source:nodes[0].id,target:nodes[1].id,kind:'implements',evidence:[{path:'Service.java',line:4}]};
const source={language:'java',nodes,edges:[edge],stats:{classes:2,edges:1,layers:2,files:2}};
const mutate=(d,edit)=>changeStructure(d,source,projectStructure(source,d),edit);

test('restoring a removed Java relationship recovers its original source evidence',()=>{
  const removed=mutate(emptyStructure(),{type:'unlink',edge});
  assert.deepEqual(projectStructure(source,removed).edges,[]);
  const restored=mutate(decodeStructure(JSON.stringify(removed)),{type:'link',edge});
  assert.equal(hasStructure(restored),false);
  assert.equal(projectStructure(source,restored).edges[0],edge);
  assert.throws(()=>mutate(restored,{type:'link',edge}),/已存在/);
});

test('draft Java classes inherit the package layer and cascading deletes preserve other source relations',()=>{
  const node={id:'draft:new',module:'app',name:'AnotherService',declaration:'class'};
  let d=mutate(emptyStructure(),{type:'add',node});
  const link={source:node.id,target:nodes[1].id,kind:'implements'};
  d=mutate(d,{type:'link',edge:link});
  const view=projectStructure(source,d);
  assert.equal(view.nodes.at(-1).layer,3);
  assert.deepEqual(view.edges.at(-1),{...link,evidence:[]});
  assert.throws(()=>mutate(d,{type:'link',edge:{...link,target:nodes[0].id}}),/接口/);
  d=mutate(d,{type:'delete',id:node.id});
  assert.equal(projectStructure(source,d),source);
  assert.equal(source.nodes.length,2);
});
test('the last parsed class can be removed and a new class added to its original module',()=>{
  let d=emptyStructure();
  for(const n of nodes)d=mutate(d,{type:'delete',id:n.id});
  assert.deepEqual(projectStructure(source,d).stats,{classes:0,edges:0,files:2,layers:0});
  d=mutate(d,{type:'add',node:{id:'draft:first',module:'spi',name:'Fresh',declaration:'interface'}});
  assert.equal(projectStructure(source,d).nodes[0].layer,1);
  assert.equal(projectStructure(source,mutate(d,{type:'reset'})),source);
});
