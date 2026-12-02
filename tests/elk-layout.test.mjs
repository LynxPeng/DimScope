import {test} from 'node:test';
import assert from 'node:assert/strict';
import ELK from 'elkjs/lib/elk.bundled.js';
import {layoutWithElk,edgeKey} from '../src/elk-layout.ts';
import {spatialLayout} from '../src/spatial-layout.ts';
import {CARD_WIDTH,CARD_DEPTH} from '../src/layout.ts';
const node=(id,layer=0)=>({id,name:id.split('.').at(-1),module:id.split('.')[0],layer});
const edge=(source,target,kind='inherits')=>({source,target,kind,evidence:[]});
const graph={nodes:['a.Base','a.Left','a.Right','a.Diamond','b.Other','b.Child'].map(id=>node(id)),edges:[
  edge('a.Left','a.Base'),edge('a.Right','a.Base'),edge('a.Diamond','a.Left'),edge('a.Diamond','a.Right'),
  edge('b.Child','a.Base'),edge('a.Left','a.Base','references'),edge('b.Other','a.Right','references'),edge('a.Right','b.Other','references')]};

test('Java interface realization points to the interface and keeps it above its implementation', async () => {
  const realization = edge('pkg.Store', 'pkg.Api', 'implements');
  const layout = await layoutWithElk({
    nodes: [node('pkg.Store'), node('pkg.Api')],
    edges: [realization],
  }, new ELK());
  const implementation = layout.positions.get('pkg.Store');
  const api = layout.positions.get('pkg.Api');
  const route = layout.routes.get(edgeKey(realization));
  assert.ok(api.z < implementation.z);
  assert.ok(Math.abs(route[0].z - (implementation.z - CARD_DEPTH / 2)) < 1e-7);
  assert.ok(Math.abs(route.at(-1).z - (api.z + CARD_DEPTH / 2)) < 1e-7);
});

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

test('package placement gives strongly connected packages a shorter gap and leaves room between every pair',async()=>{
 const nodes=['hub','strong','weak','unconnected'].flatMap(name=>[1,2,3].map(i=>node(`${name}.C${i}`)));
 const edges=[
  ...[1,2,3].flatMap(i=>[1,2].map(j=>edge(`hub.C${i}`,`strong.C${j}`,'references'))),
  edge('hub.C1','weak.C1','references'),
 ];
 const layout=await layoutWithElk({nodes,edges},new ELK());
 const packages=layout.boards[0].modules;
 const byName=new Map(packages.map(p=>[p.module,p]));
 const gap=(a,b)=>Math.hypot(
  Math.max(0,Math.abs(a.x-b.x)-(a.width+b.width)/2),
  Math.max(0,Math.abs(a.z-b.z)-(a.depth+b.depth)/2),
 );
 for(const [i,a] of packages.entries())for(const b of packages.slice(i+1)){
  assert.ok(gap(a,b)>=3.99,`${a.module} and ${b.module} need a clear routing corridor`);
 }
 const hub=byName.get('hub');
 assert.ok(gap(hub,byName.get('strong'))+2<gap(hub,byName.get('weak')),'six relationships pull the packages closer than one');
 const elk=await layoutWithElk({nodes,edges},new ELK(),false);
 const original=new Map(elk.boards[0].modules.map(p=>[p.module,p]));
 assert.ok(gap(original.get('hub'),original.get('strong'))<3.99,'plain ELK uses its original package spacing');
 assert.equal(elk.routes.size,layout.routes.size);
 for(const relation of edges){
  const endpoints=[relation.source,relation.target].map(id=>id.split('.')[0]);
  const route=layout.routes.get(edgeKey(relation));
  for(let i=1;i<route.length;i++){
   const a=route[i-1],b=route[i],vertical=Math.abs(a.x-b.x)<1e-7;
   assert.ok(vertical||Math.abs(a.z-b.z)<1e-7);
   for(const p of packages.filter(p=>!endpoints.includes(p.module))){
    const left=p.x-p.width/2,right=p.x+p.width/2,top=p.z-p.depth/2,bottom=p.z+p.depth/2;
    const crosses=vertical?a.x>left&&a.x<right&&Math.min(a.z,b.z)<bottom&&Math.max(a.z,b.z)>top
     :a.z>top&&a.z<bottom&&Math.min(a.x,b.x)<right&&Math.max(a.x,b.x)>left;
    assert.ok(!crosses,`${relation.source} → ${relation.target} must avoid ${p.module}`);
   }
  }
 }
});

test('spatial springs pull across layer bands and preserve the class ports',async()=>{
 const nodes=[
  ...Array.from({length:12},(_,i)=>node(`lower.C${i}`)),
  ...Array.from({length:8},(_,i)=>node(`upper.C${i}`,1)),
  node('neighbor.Other'),
 ];
 const local=edge('neighbor.Other','lower.C0','references');
 const edges=[local,...Array.from({length:8},(_,i)=>edge(`upper.C${i}`,`lower.C${i}`,'references'))];
 const planar=await layoutWithElk({nodes,edges},new ELK()),original=structuredClone(planar);
 const spatial=spatialLayout(planar,{edges});
 const centerDistance=layout=>{
  const lower=layout.boards[0].modules.find(p=>p.module==='lower'),upper=layout.boards[1].modules[0];
  return Math.hypot(lower.x-upper.x,lower.z-upper.z,(upper.y??layout.boards[1].y)-(lower.y??layout.boards[0].y));
 };
 assert.ok(centerDistance(spatial)<centerDistance(planar));
 const [low,high]=spatial.boards;
 const lower=low.modules.find(p=>p.module==='lower'),upper=high.modules[0];
 assert.ok(lower.y>low.y&&upper.y<high.y,'connected packages move towards each other vertically');
 assert.ok(Math.max(...low.modules.map(p=>p.y))+CARD_DEPTH<Math.min(...high.modules.map(p=>p.y)));
 assert.deepEqual(planar,original);
 assert.equal(spatial.routes.size,edges.length);
 for(const e of edges){
  const route=spatial.routes.get(edgeKey(e));
  const a=spatial.positions.get(e.source),b=spatial.positions.get(e.target);
  assert.ok(Math.abs(route[0].y-a.y)<.1&&Math.abs(route.at(-1).y-b.y)<.1);
  for(const [port,p] of [[route[0],a],[route.at(-1),b]]){
   const dx=Math.abs(port.x-p.x),dz=Math.abs(port.z-p.z);
   assert.ok(Math.abs(dx-CARD_WIDTH/2)<1e-7||Math.abs(dz-CARD_DEPTH/2)<1e-7);
  }
 }
 const path=spatial.routes.get(edgeKey(local));
 assert.notEqual(path[0].y,path.at(-1).y);
 for(let i=1;i<path.length;i++){
  const a=path[i-1],b=path[i];
  assert.ok([a.x-b.x,a.y-b.y,a.z-b.z].filter(d=>Math.abs(d)>1e-7).length<=1);
 }
});
