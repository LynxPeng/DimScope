import {routeOrthogonal,simplifyOrthogonal} from './layout.ts';
import type {Board,ModuleGroup,Point,RoutingObstacle} from './layout.ts';

type Connection = {source:string;target:string;route:Point[]};
type PackagePair = {a:number;b:number;halfWidth:number;halfDepth:number;weight:number;gap:number;strength:number};
export const MIN_PACKAGE_GAP=4;
const EXIT_CLEARANCE=.6;

export function packageBounds(group:ModuleGroup,margin=0):RoutingObstacle{
  return {left:group.x-group.width/2-margin,right:group.x+group.width/2+margin,
    top:group.z-group.depth/2-margin,bottom:group.z+group.depth/2+margin};
}

export function packageExtents(groups:ModuleGroup[]){
  const boxes=groups.map(group=>packageBounds(group));
  const left=Math.min(...boxes.map(r=>r.left))-2,right=Math.max(...boxes.map(r=>r.right))+2;
  const top=Math.min(...boxes.map(r=>r.top))-3,bottom=Math.max(...boxes.map(r=>r.bottom))+2;
  return {x:(left+right)/2,z:(top+bottom)/2,width:right-left,depth:bottom-top};
}

function placePackages(groups:ModuleGroup[], connections:Connection[], membership:Map<string,number>){
  const counts=new Map<number,number>(),size=groups.length;
  for(const edge of connections){
    const a=membership.get(edge.source)!,b=membership.get(edge.target)!;
    if(a===b)continue;
    const key=Math.min(a,b)*size+Math.max(a,b);
    counts.set(key,(counts.get(key)??0)+1);
  }
  const pairs:PackagePair[]=[];
  for(let a=0;a<size;a++)for(let b=a+1;b<size;b++){
    const weight=counts.get(a*size+b)??0;
    pairs.push({a,b,weight,halfWidth:(groups[a].width+groups[b].width)/2,halfDepth:(groups[a].depth+groups[b].depth)/2,
      gap:MIN_PACKAGE_GAP+(weight?10/Math.sqrt(weight):14),strength:weight?Math.min(.21,.08+.035*Math.log2(1+weight)):.13});
  }
  // Start from the deterministic compound layout. Related pairs have springs
  // with shorter rest gaps as their relationship counts grow.
  const centers=groups.map(({x,z})=>({x,z}));
  for(let iteration=0;iteration<90;iteration++){
    const moves=centers.map(()=>({x:0,z:0,count:0}));
    for(const {a,b,halfWidth,halfDepth,weight,gap,strength} of pairs){
      const dx=centers[b].x-centers[a].x,dz=centers[b].z-centers[a].z;
      const distance=Math.hypot(dx,dz);
      const ux=distance?dx/distance:1,uz=distance?dz/distance:0;
      // Minimum center separation in this direction for both rectangles.
      const rest=Math.min((halfWidth+gap)/Math.abs(ux),(halfDepth+gap)/Math.abs(uz));
      const difference=distance-rest;
      if(!weight&&difference>=0)continue;
      const force=Math.max(-6,Math.min(6,difference*strength));
      moves[a].x+=force*ux;moves[a].z+=force*uz;moves[a].count++;
      moves[b].x-=force*ux;moves[b].z-=force*uz;moves[b].count++;
    }
    for(const [index,center] of centers.entries()){
      const {x,z,count}=moves[index],scale=.65/Math.sqrt(Math.max(1,count));
      center.x+=x*scale;center.z+=z*scale;
    }
  }
  const placed=groups.map((group,index)=>({...group,...centers[index]}));
  separatePackages(placed);
  return placed;
}

export function separatePackages(groups:ModuleGroup[]){
  // Remove remaining collisions with a left-to-right sweep along X.
  const ordered=[...groups].sort((a,b)=>a.x-b.x);
  for(const [index,group] of ordered.entries()){
    for(let i=0;i<index;i++){
      const other=ordered[i];
      if(Math.abs(group.z-other.z)<(group.depth+other.depth)/2+MIN_PACKAGE_GAP){
        group.x=Math.max(group.x,other.x+(group.width+other.width)/2+MIN_PACKAGE_GAP);
      }
    }
  }
}

function exitPackage(route:Point[], box:RoutingObstacle){
  // The original ELK path starts at the class port inside its container.
  const epsilon=1e-7;
  const outsideIndex=route.findIndex(p=>p.x<box.left-epsilon||p.x>box.right+epsilon||p.z<box.top-epsilon||p.z>box.bottom+epsilon);
  if(outsideIndex<1)throw new Error('跨包关系未找到包边界出口。');
  const from=route[outsideIndex-1],to=route[outsideIndex];
  const gate={...from},outside={...from};
  if(Math.abs(to.x-from.x)>epsilon){
    gate.x=to.x>from.x?box.right:box.left;
    outside.x=gate.x+Math.sign(to.x-from.x)*EXIT_CLEARANCE;
  }else{
    gate.z=to.z>from.z?box.bottom:box.top;
    outside.z=gate.z+Math.sign(to.z-from.z)*EXIT_CLEARANCE;
  }
  return {inside:[...route.slice(0,outsideIndex),gate],outside};
}

type Endpoint = {box:RoutingObstacle;move:(point:Point)=>Point};
export function rerouteBetweenPackages(route:Point[],source:Endpoint,target:Endpoint,obstacles:RoutingObstacle[]){
  const start=exitPackage(route,source.box),end=exitPackage([...route].reverse(),target.box);
  const a=source.move(start.outside),b=target.move(end.outside);
  // Height changes are outside the package boundaries, leaving the class ports intact.
  const y=(a.y+b.y)/2;
  const channel=routeOrthogonal({...a,y},{...b,y},obstacles,.12);
  return simplifyOrthogonal([...start.inside.map(source.move),a,...channel,b,...end.inside.reverse().map(target.move)]);
}

/** Place packages inside one plane, retaining the original card/port geometry. */
export function arrangePackages(board:Board, positions:Map<string,Point>, connections:Connection[]){
  if(board.modules.length<2)return;
  const groups=board.modules;
  const membership=new Map(groups.flatMap((group,index)=>group.ids.map(id=>[id,index] as const)));
  const placed=placePackages(groups,connections,membership);
  const {x:centerX,z:centerZ,width,depth}=packageExtents(placed);
  const shift=(index:number,p:Point):Point=>({x:p.x+(placed[index].x-groups[index].x)-centerX,y:p.y,z:p.z+(placed[index].z-groups[index].z)-centerZ});
  board.width=width;board.depth=depth;
  board.modules=placed.map(group=>({...group,x:group.x-centerX,z:group.z-centerZ}));
  const endpoints=groups.map((group,index)=>({box:packageBounds(group),move:(p:Point)=>shift(index,p)}));
  const obstacles=board.modules.map(group=>packageBounds(group,.25));
  for(const {source,target,route} of connections){
    const a=membership.get(source)!,b=membership.get(target)!;
    if(a===b){
      route.splice(0,route.length,...route.map(p=>shift(a,p)));
      continue;
    }
    route.splice(0,route.length,...rerouteBetweenPackages(route,endpoints[a],endpoints[b],obstacles));
  }
  for(const [id,index] of membership)positions.set(id,shift(index,positions.get(id)!));
}
