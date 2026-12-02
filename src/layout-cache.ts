import {edgeKey,LAYOUT_SIGNATURE} from './elk-layout.ts';
import type {PlaneLayout} from './elk-layout.ts';
import type {Graph} from './types.ts';
import type {Point,Board} from './layout.ts';
type Structure=Pick<Graph,'nodes'|'edges'>;
export type LayoutStore={get(key:string):Promise<unknown>;set(key:string,value:unknown):Promise<void>};
type Stored={boards:Board[];positions:[string,Point][];routes:[string,Point[]][]};
export async function layoutFingerprint(project:string,graph:Structure,version=LAYOUT_SIGNATURE){
  const payload=JSON.stringify([project,version,
    graph.nodes.map(n=>[n.id,n.module,n.layer]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),
    graph.edges.map(edgeKey).sort()]);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
function restore(value:unknown,graph:Structure):PlaneLayout|undefined{
  try{
    const data=value as Stored;
    const positions=new Map(data.positions),routes=new Map(data.routes);
    const finite=(p:Point)=>p&&[p.x,p.y,p.z].every(Number.isFinite);
    const rect=(b:{width:number;depth:number;x:number;z:number})=>b&&[b.width,b.depth,b.x,b.z].every(Number.isFinite)&&b.width>0&&b.depth>0;
    if(positions.size!==graph.nodes.length||routes.size!==graph.edges.length||data.positions.length!==positions.size||data.routes.length!==routes.size)return;
    if(graph.nodes.some(n=>!finite(positions.get(n.id)!)))return;
    if(graph.edges.some(e=>{const r=routes.get(edgeKey(e));return !Array.isArray(r)||r.length<2||!r.every(finite)}))return;
    const expected=new Map(graph.nodes.map(n=>[n.id,n]));
    const seen=new Set<string>(),layers=new Set<number>();
    for(const b of data.boards){
      if(!rect(b)||!Number.isFinite(b.y)||!Number.isInteger(b.layer)||layers.has(b.layer))return;
      layers.add(b.layer);
      const ids=new Set(b.ids),grouped=new Set<string>(),modules=new Set<string>();
      if(ids.size!==b.ids.length||!ids.size)return;
      for(const m of b.modules){
        if(!rect(m)||(m.y!==undefined&&!Number.isFinite(m.y))||modules.has(m.module)||!m.ids.length)return;
        modules.add(m.module);
        for(const id of m.ids){if(grouped.has(id)||!ids.has(id)||expected.get(id)?.module!==m.module)return;grouped.add(id);}
      }
      if(grouped.size!==ids.size)return;
      for(const id of b.ids){if(seen.has(id)||expected.get(id)?.layer!==b.layer)return;seen.add(id);}
    }
    if(seen.size!==expected.size)return;
    return {boards:data.boards,positions,routes};
  }catch{return;}
}
export async function cachedLayout(project:string,graph:Structure,store:LayoutStore,compute:(g:Structure)=>Promise<PlaneLayout>,version=LAYOUT_SIGNATURE){
  const key=await layoutFingerprint(project,graph,version);
  let warning='';
  try{const layout=restore(await store.get(key),graph);if(layout)return {layout,key,source:'cache' as const,warning};}
  catch{warning='本地布局缓存不可用';}
  const layout=await compute(graph);
  try{await store.set(key,{boards:layout.boards,positions:[...layout.positions],routes:[...layout.routes]});}
  catch{warning='布局已生成，但无法保存本地缓存';}
  return {layout,key,source:'computed' as const,warning};
}
