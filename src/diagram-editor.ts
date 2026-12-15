import {CARD_DEPTH, CARD_WIDTH, directCrossLayer} from './layout.ts';
import type {Point, ModuleGroup} from './layout.ts';
import {edgeKey} from './elk-layout.ts';
import type {PlaneLayout} from './elk-layout.ts';
import type {ClassNode, Edge} from './types.ts';

export type Placement = Pick<Point,'x'|'z'>;
export type MemberText = {text:string; source:number|null};
export type CardText = {name:string; attributes:MemberText[]; methods:MemberText[]};

export function draftKey(path:string, scope:string, language:string, commit:string) {
  return 'dimscope:editor:1:'+JSON.stringify([path,scope,language,commit]);
}

export function originalText(node:ClassNode):CardText {
  return {name:node.name, attributes:node.attributes.map((a,source)=>({source,text:a.name+(a.type?': '+a.type:'')})),
    methods:node.methods.map((m,source)=>({source,text:m.signature}))};
}

export function displayNode(node:ClassNode, draft:CardText|undefined):ClassNode {
  if (!draft) return node;
  return {...node, name:draft.name, qualname:node.qualname.slice(0,-node.name.length)+draft.name,
    attributes:draft.attributes.map(({text,source})=>{
      const index=text.indexOf(':');
      const original=source===null?undefined:node.attributes[source];
      return {...original,line:original?.line??0,name:(index<0?text:text.slice(0,index)).trim(),type:index<0?'':text.slice(index+1).trim()};
    }),
    methods:draft.methods.map(({text,source})=>{
      const original=source===null?undefined:node.methods[source];
      return {...original,decorators:original?.decorators??[],async:original?.async??false,line:original?.line??0,name:text.split('(')[0].trim(),signature:text};
    })};
}

export function readEntries<T>(key:string, valid:(value:unknown)=>value is T):Map<string,T> {
  const data:unknown=JSON.parse(localStorage.getItem(key)??'[]');
  if(!Array.isArray(data))throw new Error('草稿格式无效');
  return new Map(data.filter((entry):entry is [string,T]=>Array.isArray(entry)&&typeof entry[0]==='string'&&valid(entry[1])));
}
export function writeEntry<T>(key:string,id:string,value:T|null,valid:(value:unknown)=>value is T) {
  const entries=readEntries(key,valid);
  if(value===null)entries.delete(id);else entries.set(id,value);
  if(entries.size)localStorage.setItem(key,JSON.stringify([...entries]));else localStorage.removeItem(key);
  return entries;
}
export function isPlacement(value:unknown):value is Placement {
  const p=value as Placement;
  return !!p&&Number.isFinite(p.x)&&Number.isFinite(p.z);
}
export function isCardText(value:unknown):value is CardText {
  const card=value as CardText;
  const rows=(v:unknown)=>Array.isArray(v)&&v.every(row=>row&&typeof row.text==='string'&&(row.source===null||Number.isSafeInteger(row.source)));
  return !!card&&typeof card.name==='string'&&rows(card.attributes)&&rows(card.methods);
}

// For manual moves, connect the facing borders. Same-plane segments stay
// orthogonal; endpoints in different height bands keep their direct 3D path.
export function manualRoute(a:Point,b:Point):Point[] {
  if(a.y!==b.y)return directCrossLayer(a,b);
  const y=a.y+.04, dx=b.x-a.x, dz=b.z-a.z;
  const alongX=Math.abs(dx)/CARD_WIDTH>=Math.abs(dz)/CARD_DEPTH;
  const sx=alongX?(Math.sign(dx)||1)*CARD_WIDTH/2:0, sz=alongX?0:(Math.sign(dz)||1)*CARD_DEPTH/2;
  const start={x:a.x+sx,y,z:a.z+sz},end={x:b.x-sx,y,z:b.z-sz};
  const x=(start.x+end.x)/2,z=(start.z+end.z)/2;
  const points=alongX?[start,{...start,x},{...end,x},end]:[start,{...start,z},{...end,z},end];
  const distinct=points.filter((p,i)=>!i||p.x!==points[i-1].x||p.z!==points[i-1].z);
  // Touching cards still need a well-defined arrow direction.
  return distinct.length>1?distinct:[{x:start.x-(Math.sign(sx)*.01),y,z:start.z-(Math.sign(sz)*.01)},end];
}

type Rect=Pick<ModuleGroup,'x'|'z'|'width'|'depth'>;
export type PackageEdit=Rect; // x/z are offsets from the card-edited layout.
export const packageKey=(layer:number,module:string)=>JSON.stringify([layer,module]);
export function isPackageEdit(value:unknown):value is PackageEdit{
  const box=value as Rect;
  return isPlacement(value)&&Number.isFinite(box.width)&&box.width>0&&Number.isFinite(box.depth)&&box.depth>0;
}
export function packageLayout(base:PlaneLayout,edges:Edge[],edits:Map<string,PackageEdit>):PlaneLayout{
  if(!edits.size)return base;
  const positions=new Map(base.positions),routes=new Map(base.routes),moves=new Map<string,PackageEdit>();
  const boards=base.boards.map(board=>{
    if(!board.modules.some(g=>edits.has(packageKey(board.layer,g.module))))return board;
    const modules=board.modules.map(group=>{
      const edit=edits.get(packageKey(board.layer,group.module));
      if(!edit)return group;
      const x=group.x+edit.x,z=group.z+edit.z;
      let width=edit.width,depth=edit.depth;
      for(const id of group.ids){
        const p=positions.get(id)!;
        const card={...p,x:p.x+edit.x,z:p.z+edit.z};
        positions.set(id,card);moves.set(id,edit);
        width=Math.max(width,2*Math.abs(card.x-x)+CARD_WIDTH+.6);
        depth=Math.max(depth,2*(z-card.z+CARD_DEPTH/2+1.2),2*(card.z-z+CARD_DEPTH/2+.3));
      }
      return {...group,x,z,width,depth};
    });
    return {...enclose(board,modules,.6,2.1),modules};
  });
  for(const e of edges){
    const a=moves.get(e.source),b=moves.get(e.target);
    if(!a?.x&&!a?.z&&!b?.x&&!b?.z)continue;
    const key=edgeKey(e);
    routes.set(key,a&&b&&a.x===b.x&&a.z===b.z
      ?base.routes.get(key)!.map(p=>({...p,x:p.x+a.x,z:p.z+a.z}))
      :manualRoute(positions.get(e.source)!,positions.get(e.target)!));
  }
  return {boards,positions,routes};
}
function enclose<T extends Rect>(box:T, items:Rect[], padding:number, header:number):T {
  let left=box.x-box.width/2,right=box.x+box.width/2,top=box.z-box.depth/2,bottom=box.z+box.depth/2;
  for(const p of items){
    left=Math.min(left,p.x-p.width/2-padding);right=Math.max(right,p.x+p.width/2+padding);
    top=Math.min(top,p.z-p.depth/2-header);bottom=Math.max(bottom,p.z+p.depth/2+padding);
  }
  return {...box,x:(left+right)/2,z:(top+bottom)/2,width:right-left,depth:bottom-top};
}
export function editedLayout(base:PlaneLayout,edges:Edge[],placements:Map<string,Placement>):PlaneLayout {
  if(!placements.size)return base;
  const positions=new Map(base.positions),routes=new Map(base.routes);
  for(const [id,p] of placements){
    const home=positions.get(id);
    if(home)positions.set(id,{...home,x:p.x,z:p.z});
  }
  for(const e of edges)if(placements.has(e.source)||placements.has(e.target)){
    routes.set(edgeKey(e),manualRoute(positions.get(e.source)!,positions.get(e.target)!));
  }
  const boards=base.boards.map(board=>{
    if(!board.ids.some(id=>placements.has(id)))return board;
    const modules=board.modules.map(group=>{
      const cards=group.ids.filter(id=>placements.has(id)).map(id=>({...placements.get(id)!,width:CARD_WIDTH,depth:CARD_DEPTH}));
      return cards.length?enclose(group,cards,.45,1.3):group;
    });
    return {...enclose(board,modules,.6,2.1),modules};
  });
  return {positions,routes,boards};
}
