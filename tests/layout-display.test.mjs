import {test} from 'node:test';
import assert from 'node:assert/strict';
import ELK from 'elkjs/lib/elk.bundled.js';
import {layoutWithElk,edgeKey} from '../src/elk-layout.ts';
import {displayRoute,inheritanceExceptions} from '../src/layout-display.ts';
test('upright rendering keeps the stored orthogonal bends and never mutates geometry',()=>{
 const route=[{x:0,y:1,z:0},{x:0,y:1,z:5},{x:8,y:1,z:5},{x:8,y:1,z:9}],copy=structuredClone(route);
 const upright=displayRoute(route,false),horizontal=displayRoute(route,true);
 assert.deepEqual(route,copy);assert.equal(upright.length,route.length);
 assert.deepEqual(upright.map(p=>[p.x,p.z]),horizontal.map(p=>[p.x,p.z]));
 assert.ok(upright.every((p,i)=>Math.abs(p.y-horizontal[i].y-2)<1e-6));
});
test('interleaved module inheritance reports direction exceptions instead of claiming a strict hierarchy',async()=>{
 const g={nodes:['a.A','b.B','a.C'].map(id=>({id,module:id[0],layer:0})),edges:[{source:'b.B',target:'a.A',kind:'inherits'},{source:'a.C',target:'b.B',kind:'inherits'}]};
 const layout=await layoutWithElk(g,new ELK());
 assert.deepEqual(inheritanceExceptions(g,layout).map(edgeKey),[edgeKey(g.edges[0])]);
 assert.equal(layout.positions.size,3);assert.equal(layout.routes.size,2);
 for(const e of g.edges){const route=layout.routes.get(edgeKey(e)),source=layout.positions.get(e.source),target=layout.positions.get(e.target);
  assert.ok(Math.abs(route[0].z-(source.z-2))<1e-7);assert.ok(Math.abs(route.at(-1).z-(target.z+2))<1e-7);
 }
});
