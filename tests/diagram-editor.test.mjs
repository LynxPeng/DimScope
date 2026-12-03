import test from 'node:test';
import assert from 'node:assert/strict';
import { editedLayout, draftKey } from '../src/diagram-editor.ts';
import { edgeKey } from '../src/elk-layout.ts';

test('manual positions expand the module, reconnect only incident edges, and preserve the cached layout',()=>{
  const a={x:0,y:1,z:0}, b={x:16,y:1,z:0}, c={x:16,y:10,z:8};
  const ab={source:'a',target:'b',kind:'inherits'},bc={source:'b',target:'c',kind:'references'};
  const box={x:5,z:0,width:32,depth:12,ids:['a','b'],module:'sample'};
  const board={...box,layer:0,y:1,modules:[box]};
  const layout={positions:new Map([['a',a],['b',b],['c',c]]),boards:[board],
    routes:new Map([[edgeKey(ab),[a,b]],[edgeKey(bc),[b,c]]])};
  const moved=editedLayout(layout,[ab,bc],new Map([['a',{x:-21,z:7}]]));
  assert.deepEqual(moved.positions.get('a'),{x:-21,y:1,z:7});
  assert.equal(layout.positions.get('a'),a);
  const route=moved.routes.get(edgeKey(ab));
  assert.equal(route[0].x,-21+3.2);
  assert.equal(route[0].z,7);
  assert.ok(route.slice(1).every((p,i)=>p.x===route[i].x||p.z===route[i].z));
  assert.equal(moved.routes.get(edgeKey(bc)),layout.routes.get(edgeKey(bc)));
  assert.ok(moved.boards[0].modules[0].width>box.width);
});
test('draft identity distinguishes commits, source scopes and languages',()=>{
 const key=draftKey('repo','src','java','head');
 for(const args of [['repo','src','java','old'],['repo','src','python','head'],['repo','lib','java','head'],['other','src','java','head']])
   assert.notEqual(key,draftKey(...args));
});
