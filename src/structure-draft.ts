import {edgeKey} from './elk-layout.ts';
import type {ClassNode,Edge,Graph} from './types.ts';

export type Link=Pick<Edge,'source'|'target'|'kind'>;
export type AddedClass={id:string;name:string;module:string;declaration:'class'|'interface'};
export type StructureDraft={added:AddedClass[];deleted:string[];links:Link[];unlinked:string[]};
export type StructureEdit=
  | {type:'add';node:AddedClass}
  | {type:'delete';id:string}
  | {type:'link'|'unlink';edge:Link}
  | {type:'reset'};

export function emptyStructure():StructureDraft{return {added:[],deleted:[],links:[],unlinked:[]};}
export function hasStructure(d:StructureDraft){return Boolean(d.added.length||d.deleted.length||d.links.length||d.unlinked.length);}
const kinds=['inherits','implements','references'];
export function decodeStructure(raw:string|null):StructureDraft{
  if(raw===null)return emptyStructure();
  const d=JSON.parse(raw);
  if(!d||!Array.isArray(d.added)||!d.added.every((n:AddedClass)=>n&&typeof n.id==='string'&&n.id.startsWith('draft:')&&typeof n.name==='string'&&typeof n.module==='string'&&['class','interface'].includes(n.declaration))
    ||!Array.isArray(d.links)||!d.links.every((e:Link)=>e&&typeof e.source==='string'&&typeof e.target==='string'&&kinds.includes(e.kind))
    ||![d.deleted,d.unlinked].every(items=>Array.isArray(items)&&items.every(id=>typeof id==='string')))throw new Error('结构草稿格式无效');
  return d;
}
export function projectStructure(source:Graph,draft:StructureDraft):Graph{
  if(!hasStructure(draft))return source;
  const excluded=new Set(draft.deleted),nodes=source.nodes.filter(n=>!excluded.has(n.id));
  const layers=new Map(source.nodes.map(n=>[n.module,n.layer]));
  for(const n of draft.added){
    const layer=layers.get(n.module)??0;
    nodes.push({...n,qualname:n.name,layer,position:[0,0,0],path:'',line:0,endLine:0,docstring:'',
      fingerprint:'',attributes:[],methods:[],cycle:[]});
  }
  const ids=new Set(nodes.map(n=>n.id)),removed=new Set(draft.unlinked);
  const edges=source.edges.filter(e=>ids.has(e.source)&&ids.has(e.target)&&!removed.has(edgeKey(e)));
  for(const e of draft.links)if(ids.has(e.source)&&ids.has(e.target))edges.push({...e,evidence:[]});
  return {...source,nodes,edges,stats:{...source.stats,classes:nodes.length,edges:edges.length,layers:new Set(nodes.map(n=>n.layer)).size}};
}
export function changeStructure(d:StructureDraft,source:Graph,view:Graph,edit:StructureEdit):StructureDraft{
  if(edit.type==='reset')return emptyStructure();
  if(edit.type==='add'){
    const node=edit.node;
    if(!node.name.trim()||view.nodes.some(n=>n.module===node.module&&n.qualname===node.name))throw new Error('该模块已有同名类，请换一个名称。');
    return {...d,added:[...d.added,node]};
  }
  if(edit.type==='delete'){
    const id=edit.id;
    return {...d,added:d.added.filter(n=>n.id!==id),deleted:source.nodes.some(n=>n.id===id)?[...d.deleted,id]:d.deleted,
      links:d.links.filter(e=>e.source!==id&&e.target!==id)};
  }
  const e=edit.edge,key=edgeKey(e),parsed=source.edges.some(other=>edgeKey(other)===key);
  if(edit.type==='unlink')return {...d,links:d.links.filter(other=>edgeKey(other)!==key),unlinked:parsed?[...d.unlinked,key]:d.unlinked};
  const from=view.nodes.find(n=>n.id===e.source),to=view.nodes.find(n=>n.id===e.target);
  if(!from||!to||from.id===to.id)throw new Error('请选择两个不同的类。');
  if(view.edges.some(other=>edgeKey(other)===key))throw new Error('这条关系已存在。');
  if(e.kind==='implements'&&(view.language!=='java'||to.declaration!=='interface'))throw new Error('接口实现的目标必须是 Java 接口。');
  return {...d,unlinked:d.unlinked.filter(k=>k!==key),links:parsed?d.links:[...d.links,e]};
}
export function qualifiedName(node:ClassNode){return [node.module,node.qualname].filter(Boolean).join('.');}
