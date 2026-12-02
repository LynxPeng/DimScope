import {test} from 'node:test';
import assert from 'node:assert/strict';
import ELK from 'elkjs/lib/elk.bundled.js';
import {layoutWithElk,edgeKey} from '../src/elk-layout.ts';
import {CARD_WIDTH,CARD_DEPTH} from '../src/layout.ts';
const node=(id,layer=0)=>({id,name:id.split('.').at(-1),module:id.split('.')[0],layer});
const edge=(source,target,kind='inherits')=>({source,target,kind,evidence:[]});
const graph={nodes:['a.Base','a.Left','a.Right','a.Diamond','b.Other','b.Child'].map(id=>node(id)),edges:[
  edge('a.Left','a.Base'),edge('a.Right','a.Base'),edge('a.Diamond','a.Left'),edge('a.Diamond','a.Right'),
  edge('b.Child','a.Base'),edge('a.Left','a.Base','references'),edge('b.Other','a.Right','references'),edge('a.Right','b.Other','references')]};

test('a wide inheritance family fits a readable plane instead of one extremely long row',async()=>{
 const nodes=[node('errors.Base'),...Array.from({length:24},(_,i)=>node(`errors.Child${i}`))];
 const edges=nodes.slice(1).map(n=>edge(n.id,'errors.Base'));
 const layout=await layoutWithElk({nodes,edges},new ELK()),board=layout.boards[0];
 assert.ok(board.width/board.depth<2.5,`aspect ratio ${board.width/board.depth}`);
 assert.equal(layout.routes.size,24);
});

test('ELK keeps every class/edge, module containment and obstacle-free orthogonal routes',async()=>{
 const input=structuredClone(graph), layout=await layoutWithElk(graph,new ELK());
 assert.deepEqual(graph,input);assert.equal(layout.positions.size,graph.nodes.length);
 assert.equal(layout.routes.size,graph.edges.length);
 for(const board of layout.boards){
  for(const module of board.modules){
   for(const id of module.ids){const p=layout.positions.get(id);
    assert.ok(Math.abs(p.x-module.x)+CARD_WIDTH/2<module.width/2);
    assert.ok(Math.abs(p.z-module.z)+CARD_DEPTH/2<module.depth/2);
    assert.equal(p.y,board.y+.08);
   }
   for(const other of board.modules)if(other!==module)assert.ok(Math.abs(other.x-module.x)>=(other.width+module.width)/2 || Math.abs(other.z-module.z)>=(other.depth+module.depth)/2);
  }
 }
 for(const e of graph.edges){const route=layout.routes.get(edgeKey(e));assert.ok(route.length>=2);
  for(let i=1;i<route.length;i++){const a=route[i-1],b=route[i];assert.ok(Math.abs(a.x-b.x)<1e-7||Math.abs(a.z-b.z)<1e-7);
   for(const p of layout.positions.values()){
    const left=p.x-CARD_WIDTH/2+.001,right=p.x+CARD_WIDTH/2-.001,top=p.z-CARD_DEPTH/2+.001,bottom=p.z+CARD_DEPTH/2-.001;
    const hit=Math.abs(a.x-b.x)<1e-7?a.x>left&&a.x<right&&Math.max(Math.min(a.z,b.z),top)<Math.min(Math.max(a.z,b.z),bottom):a.z>top&&a.z<bottom&&Math.max(Math.min(a.x,b.x),left)<Math.min(Math.max(a.x,b.x),right);
    assert.ok(!hit,`${e.source} -> ${e.target} crosses a card`);
   }
  }
 }
});
test('inheritance flows from child top to base bottom, preserves multi-parent edges and distinct ports',async()=>{
 const layout=await layoutWithElk(graph,new ELK());
 for(const e of graph.edges.filter(e=>e.kind==='inherits')){
  const source=layout.positions.get(e.source),target=layout.positions.get(e.target),route=layout.routes.get(edgeKey(e));
  assert.ok(route,'edge has routed geometry');assert.ok(target.z<source.z);
  assert.ok(Math.abs(route[0].z-(source.z-CARD_DEPTH/2))<1e-7);
  assert.ok(Math.abs(route.at(-1).z-(target.z+CARD_DEPTH/2))<1e-7);
 }
 const targets=graph.edges.filter(e=>e.kind==='inherits'&&e.target==='a.Base').map(e=>JSON.stringify(layout.routes.get(edgeKey(e)).at(-1)));
 assert.equal(new Set(targets).size,targets.length);
 assert.notDeepEqual(layout.routes.get(edgeKey(graph.edges[0])),layout.routes.get(edgeKey(graph.edges[5])));
});
test('stable input ordering, disconnected groups, empty graph and direct cross-plane edges',async()=>{
 const g={nodes:[...graph.nodes,node('c.Upper',3),node('isolated.Alone')],edges:[...graph.edges,edge('c.Upper','a.Base')]};
 const a=await layoutWithElk(g,new ELK()),b=await layoutWithElk({nodes:[...g.nodes].reverse(),edges:[...g.edges].reverse()},new ELK());
 assert.deepEqual([...a.positions].sort(),[...b.positions].sort());
 assert.deepEqual([...a.routes].sort(),[...b.routes].sort());
 const cross=a.routes.get(edgeKey(g.edges.at(-1)));assert.equal(cross?.length,2);assert.ok(cross[0].y>cross[1].y);
 const empty=await layoutWithElk({nodes:[],edges:[]},new ELK());assert.equal(empty.boards.length,0);
});
