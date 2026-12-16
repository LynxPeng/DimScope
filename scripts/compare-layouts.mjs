import {readFile,writeFile} from 'node:fs/promises';
import ELK from 'elkjs/lib/elk.bundled.js';
import {layoutWithElk,edgeKey} from '../src/elk-layout.ts';
import {layoutLayers, routeOnBoard} from './reference-layout.ts';
import {CARD_WIDTH,CARD_DEPTH} from '../src/layout.ts';
const graph=JSON.parse(await readFile('artifacts/requests-layout-input.json','utf8'));
function measure(layout,layer){
 const board=layout.boards.find(b=>b.layer===layer),ids=new Set(board.ids);
 const edges=graph.edges.filter(e=>ids.has(e.source)&&ids.has(e.target));
 let bends=0,length=0,cardIntersections=0,crossings=0,overlaps=0;
 const segments=[];
 for(const e of edges){
  const route=layout.routes?.get(edgeKey(e))??routeOnBoard(layout.positions.get(e.source),layout.positions.get(e.target),board,layout.positions,e.kind==='references'&&graph.edges.some(x=>x.kind==='inherits'&&x.source===e.source&&x.target===e.target));
  bends+=route.length-2;
  for(let i=1;i<route.length;i++){
   const a=route[i-1],b=route[i],vertical=Math.abs(a.x-b.x)<1e-7;
   length+=Math.hypot(a.x-b.x,a.z-b.z);segments.push({a,b,vertical,key:edgeKey(e)});
   for(const id of ids){const p=layout.positions.get(id),l=p.x-CARD_WIDTH/2+.001,r=p.x+CARD_WIDTH/2-.001,t=p.z-CARD_DEPTH/2+.001,d=p.z+CARD_DEPTH/2-.001;
    if(vertical?a.x>l&&a.x<r&&Math.max(Math.min(a.z,b.z),t)<Math.min(Math.max(a.z,b.z),d):a.z>t&&a.z<d&&Math.max(Math.min(a.x,b.x),l)<Math.min(Math.max(a.x,b.x),r))cardIntersections++;
   }
  }
 }
 for(let i=0;i<segments.length;i++)for(let j=i+1;j<segments.length;j++){
  const a=segments[i],b=segments[j];if(a.key===b.key)continue;
  if(a.vertical!==b.vertical){const v=a.vertical?a:b,h=a.vertical?b:a;
   if(v.a.x>Math.min(h.a.x,h.b.x)+.001&&v.a.x<Math.max(h.a.x,h.b.x)-.001&&h.a.z>Math.min(v.a.z,v.b.z)+.001&&h.a.z<Math.max(v.a.z,v.b.z)-.001)crossings++;
  }else if(a.vertical?Math.abs(a.a.x-b.a.x)<1e-7:Math.abs(a.a.z-b.a.z)<1e-7){
   const coord=a.vertical?'z':'x';if(Math.min(Math.max(a.a[coord],a.b[coord]),Math.max(b.a[coord],b.b[coord]))-Math.max(Math.min(a.a[coord],a.b[coord]),Math.min(b.a[coord],b.b[coord]))>.001)overlaps++;
  }
 }
 return {classes:ids.size,edges:edges.length,width:+board.width.toFixed(2),depth:+board.depth.toFixed(2),area:Math.round(board.width*board.depth),bends,length:Math.round(length),cardIntersections,crossings,overlappingSegmentPairs:overlaps};
}
const start=performance.now(),old=layoutLayers(graph),oldMs=performance.now()-start;
const begin=performance.now(),next=await layoutWithElk(graph,new ELK()),elkMs=performance.now()-begin;
const report={commit:graph.commit,oldPlacementOnlyMs:Math.round(oldMs),elkPlacementAndRoutingMs:Math.round(elkMs),layers:next.boards.map(b=>({layer:b.layer,before:measure(old,b.layer),after:measure(next,b.layer)}))};
await writeFile('artifacts/elk-layout-comparison.json',JSON.stringify(report,null,2));
await writeFile('artifacts/elk-layout-result.json',JSON.stringify({boards:next.boards,positions:[...next.positions],routes:[...next.routes]},null,2));
console.log(JSON.stringify(report,null,2));
if(report.layers.some(l=>l.after.cardIntersections))process.exitCode=1;
