import {test} from 'node:test';
import assert from 'node:assert/strict';
import ELK from 'elkjs/lib/elk.bundled.js';
import {layoutWithElk} from '../src/elk-layout.ts';
import {cachedLayout,layoutFingerprint} from '../src/layout-cache.ts';
const graph={nodes:[{id:'m.A',module:'m',layer:0},{id:'m.B',module:'m',layer:0}],edges:[{source:'m.B',target:'m.A',kind:'inherits'}]};
const storage=()=>{const data=new Map();return {data,async get(k){return structuredClone(data.get(k))},async set(k,v){data.set(k,structuredClone(v))}}};
test('stored geometry survives a new loader without another layout, ordering and code-only changes reuse it',async()=>{
 const store=storage();let calls=0;
 const compute=async g=>{calls++;return layoutWithElk(g,new ELK())};
 const first=await cachedLayout('repo/scope',graph,store,compute);
 const second=await cachedLayout('repo/scope',{...graph,nodes:[...graph.nodes].reverse().map(n=>({...n,docstring:'changed'}))},store,()=>{throw Error('must not recompute')});
 assert.equal(first.source,'computed');assert.equal(second.source,'cache');assert.equal(calls,1);
 assert.deepEqual(first.layout,second.layout);
});
test('structural inputs, project and settings version invalidate the fingerprint',async()=>{
 const key=await layoutFingerprint('repo',graph);
 for(const g of [{...graph,nodes:[...graph.nodes,{id:'m.C',module:'m',layer:0}]},{...graph,edges:[]},{...graph,nodes:graph.nodes.map(n=>({...n,layer:1}))},{...graph,nodes:graph.nodes.map(n=>({...n,module:'other'}))}])assert.notEqual(await layoutFingerprint('repo',g),key);
 assert.notEqual(await layoutFingerprint('other',graph),key);
 assert.notEqual(await layoutFingerprint('repo',graph,'changed-settings'),key);
});
test('corrupt or unavailable storage recomputes and does not prevent rendering',async()=>{
 const store=storage(),compute=g=>layoutWithElk(g,new ELK());
 await cachedLayout('repo',graph,store,compute);
 for(const value of store.data.values())value.positions=[];
 assert.equal((await cachedLayout('repo',graph,store,compute)).source,'computed');
 const unavailable={async get(){throw Error('disabled')},async set(){throw Error('quota')}};
 const result=await cachedLayout('repo',graph,unavailable,compute);
 assert.equal(result.layout.positions.size,2);assert.ok(result.warning);
});
