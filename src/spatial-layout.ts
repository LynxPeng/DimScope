import {edgeKey} from './elk-layout.ts';
import type {PlaneLayout} from './elk-layout.ts';
import {CARD_DEPTH,directCrossLayer} from './layout.ts';
import type {ModuleGroup,Point} from './layout.ts';
import {MIN_PACKAGE_GAP,packageBounds,packageExtents,rerouteBetweenPackages,separatePackages} from './package-layout.ts';
import type {Graph} from './types.ts';

type Body={index:number;band:number;home:Point;center:Point;lift:number;group:ModuleGroup};
type Spring={a:Body;b:Body;withinBand:boolean;weight:number;gap:number;strength:number};

function settlePackages(bodies:Body[], springs:Spring[]){
  for(let step=0;step<80;step++){
    const shifts=bodies.map(()=>({x:0,y:0,z:0}));
    for(const {a,b,withinBand,weight,gap,strength} of springs){
      const dx=b.center.x-a.center.x,dz=b.center.z-a.center.z,dy=b.center.y-a.center.y;
      const flatDistance=Math.hypot(dx,dz),distance=Math.hypot(flatDistance,dy);
      const ux=flatDistance?dx/flatDistance:1,uz=flatDistance?dz/flatDistance:0;
      // Same-band rectangles repel in X/Z, keeping the channels between them usable.
      const clearance=withinBand?Math.min(
        ((a.group.width+b.group.width)/2+gap)/Math.abs(ux),
        ((a.group.depth+b.group.depth)/2+gap)/Math.abs(uz),
      ):0;
      const repel=Math.min(6,Math.max(0,clearance-flatDistance)*.21);
      const rest=withinBand?clearance:Math.hypot((b.home.y-a.home.y)*.58,gap);
      const pull=weight&&distance?Math.min(6,Math.max(0,distance-rest)*strength)/distance:0;
      const x=dx*pull-ux*repel,z=dz*pull-uz*repel,y=dy*pull;
      shifts[a.index].x+=x;shifts[b.index].x-=x;
      shifts[a.index].y+=y;shifts[b.index].y-=y;
      shifts[a.index].z+=z;shifts[b.index].z-=z;
    }
    for(const {index,center,home,lift} of bodies){
      const {x,y,z}=shifts[index];
      center.x+=Math.max(-4,Math.min(4,x*.34+(home.x-center.x)*.025));
      center.z+=Math.max(-4,Math.min(4,z*.34+(home.z-center.z)*.025));
      center.y=Math.max(home.y-lift,Math.min(home.y+lift,center.y+y*.34+(home.y-center.y)*.09));
    }
  }
}

/** Derive a spatial package layout while retaining ELK's package-local geometry. */
export function spatialLayout(planar:PlaneLayout, graph:Pick<Graph,'edges'>):PlaneLayout{
  const bodies:Body[]=[],membership=new Map<string,Body>();
  const bands=planar.boards.map((board,band)=>{
    const next=planar.boards[band+1],previous=planar.boards[band-1];
    const gap=Math.min(next?next.y-board.y:Infinity,previous?board.y-previous.y:Infinity);
    const lift=Math.min(8,Math.max(0,(gap-CARD_DEPTH-1)/2));
    return board.modules.map(group=>{
      const home={x:group.x,y:board.y,z:group.z};
      const body={index:bodies.length,band,home,center:{...home},lift,group};
      bodies.push(body);
      for(const id of group.ids)membership.set(id,body);
      return body;
    });
  });
  const size=bodies.length,weights=new Map<number,number>();
  for(const edge of graph.edges){
    const a=membership.get(edge.source)!.index,b=membership.get(edge.target)!.index;
    if(a===b)continue;
    const key=Math.min(a,b)*size+Math.max(a,b);
    weights.set(key,(weights.get(key)??0)+1);
  }
  const springs:Spring[]=[];
  for(const [i,a] of bodies.entries())for(let j=i+1;j<size;j++){
    const b=bodies[j],withinBand=a.band===b.band,weight=weights.get(i*size+j)??0;
    if(!withinBand&&!weight)continue;
    const gap=withinBand?MIN_PACKAGE_GAP+(weight?4/Math.sqrt(weight):7):12+12/Math.sqrt(weight);
    springs.push({a,b,withinBand,weight,gap,strength:Math.min(.29,.07+.045*Math.log2(1+weight))});
  }
  settlePackages(bodies,springs);
  const placed=bodies.map(({group,center})=>({...group,...center}));
  const boards=planar.boards.map((board,index)=>{
    const modules=bands[index].map(body=>placed[body.index]);
    separatePackages(modules);
    return {...board,...packageExtents(modules),modules};
  });
  const shift=(body:Body,p:Point):Point=>{
    const moved=placed[body.index],{home}=body;
    return {x:p.x+(moved.x-home.x),y:p.y+(moved.y-home.y),z:p.z+(moved.z-home.z)};
  };
  const positions=new Map([...planar.positions].map(([id,p])=>[id,shift(membership.get(id)!,p)]));
  const obstacles=boards.map(board=>board.modules.map(group=>packageBounds(group,.25)));
  const endpoints=bodies.map(body=>({box:packageBounds(body.group),move:(point:Point)=>shift(body,point)}));
  const routes=new Map<string,Point[]>();
  for(const edge of graph.edges){
    const key=edgeKey(edge),a=membership.get(edge.source)!,b=membership.get(edge.target)!;
    const original=planar.routes.get(key)!;
    const route=a===b?original.map(p=>shift(a,p))
      :a.band===b.band?rerouteBetweenPackages(original,endpoints[a.index],endpoints[b.index],obstacles[a.band])
      :directCrossLayer(positions.get(edge.source)!,positions.get(edge.target)!);
    routes.set(key,route);
  }
  return {positions,boards,routes};
}
