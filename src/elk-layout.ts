import {directCrossLayer,CARD_WIDTH,CARD_DEPTH} from './layout.ts';
import type {Graph, Edge} from './types.ts';
import type {Point, Board, ModuleGroup} from './layout.ts';
import type {ElkNode, ElkExtendedEdge, ElkPoint, LayoutOptions} from 'elkjs/lib/elk-api';
import {arrangePackages} from './package-layout.ts';

export const edgeKey = (edge: Pick<Edge,'source'|'target'|'kind'>) => JSON.stringify([edge.source,edge.target,edge.kind]);
export type PlaneLayout = {boards:Board[];positions:Map<string,Point>;routes:Map<string,Point[]>};
export type LayoutEngine = {layout(graph:ElkNode):Promise<ElkNode>};
const SCALE=40;
const options:LayoutOptions={
  'elk.algorithm':'layered','elk.direction':'DOWN','elk.edgeRouting':'ORTHOGONAL',
  'elk.hierarchyHandling':'INCLUDE_CHILDREN','elk.randomSeed':'1',
  'elk.spacing.nodeNode':'60','elk.spacing.edgeNode':'36','elk.spacing.edgeEdge':'14',
  'elk.layered.spacing.nodeNodeBetweenLayers':'90','elk.layered.spacing.edgeNodeBetweenLayers':'36',
  'elk.layered.spacing.edgeEdgeBetweenLayers':'14','elk.layered.mergeEdges':'false',
  'elk.layered.mergeHierarchyEdges':'false','elk.aspectRatio':'1.55',
  'elk.layered.layering.strategy':'COFFMAN_GRAHAM','elk.layered.layering.coffmanGraham.layerBound':'4',
  'elk.layered.nodePlacement.strategy':'NETWORK_SIMPLEX',
};
export const LAYOUT_SIGNATURE=JSON.stringify({adapter:2,elk:'0.12.2',options,scale:SCALE,card:[CARD_WIDTH,CARD_DEPTH]});

/** ELK coordinates are local to their owning container. UML inheritance is
 * reversed only for placement (base above child), then restored for drawing. */
export async function layoutWithElk(graph: Pick<Graph,'nodes'|'edges'>, engine: LayoutEngine, planarForce=true):Promise<PlaneLayout> {
  const boards:Board[]=[],positions=new Map<string,Point>(),routes=new Map<string,Point[]>();
  const sortedNodes=[...graph.nodes].sort((a,b)=>a.id.localeCompare(b.id));
  const sortedEdges=[...graph.edges].sort((a,b)=>edgeKey(a).localeCompare(edgeKey(b)));
  const nodeIds=new Map(sortedNodes.map((n,i)=>[n.id,`n${i}`]));
  const layers=new Map(sortedNodes.map(n=>[n.id,n.layer]));
  for(const layer of [...new Set(sortedNodes.map(n=>n.layer))].sort((a,b)=>a-b)) {
    const nodes=sortedNodes.filter(n=>n.layer===layer);
    const modules=[...new Set(nodes.map(n=>n.module))].sort();
    const elkNodes=new Map<string,ElkNode>(nodes.map(n=>[n.id,{id:nodeIds.get(n.id)!,width:CARD_WIDTH*SCALE,height:CARD_DEPTH*SCALE,
      layoutOptions:{'elk.portConstraints':'FIXED_SIDE'},ports:[]}]));
    const edges=sortedEdges.filter(e=>layers.get(e.source)===layer&&layers.get(e.target)===layer);
    const elkEdges:ElkExtendedEdge[]=edges.map((edge,i)=>{
      const inheritance=edge.kind!=='references';
      const from=elkNodes.get(inheritance?edge.target:edge.source)!,to=elkNodes.get(inheritance?edge.source:edge.target)!;
      const source=`e${i}s`,target=`e${i}t`;
      from.ports!.push({id:source,width:0,height:0,layoutOptions:{'elk.port.side':inheritance?'SOUTH':'EAST'}});
      to.ports!.push({id:target,width:0,height:0,layoutOptions:{'elk.port.side':inheritance?'NORTH':'WEST'}});
      return {id:`e${i}`,sources:[source],targets:[target],layoutOptions:{'elk.layered.priority.direction':inheritance?'1000':'0'}};
    });
    const input:ElkNode={id:'root',layoutOptions:{...options,'elk.padding':'[top=110,left=50,bottom=50,right=50]'},
      children:modules.map((module,i)=>({id:`m${i}`,layoutOptions:{...options,'elk.padding':'[top=80,left=40,bottom=40,right=40]'},
        children:nodes.filter(n=>n.module===module).map(n=>elkNodes.get(n.id)!)})),edges:elkEdges};
    const output=await engine.layout(input);
    const width=(output.width??0)/SCALE,depth=(output.height??0)/SCALE;
    if(!Number.isFinite(width)||!Number.isFinite(depth)||width<=0||depth<=0)throw new Error('自动布局未返回有效的平面尺寸。');
    const offsets=new Map<string,ElkPoint>(),sizes=new Map<string,ElkNode>();
    const visit=(node:ElkNode,parent:ElkPoint)=>{
      const point={x:parent.x+(node.x??0),y:parent.y+(node.y??0)};
      offsets.set(node.id,point);sizes.set(node.id,node);for(const child of node.children??[])visit(child,point);
    };visit(output,{x:0,y:0});
    const point=(p:ElkPoint):Point=>({x:p.x/SCALE-width/2,y:.08,z:p.y/SCALE-depth/2});
    for(const n of nodes){const p=offsets.get(nodeIds.get(n.id)!)!;
      if(!p)throw new Error('自动布局遗漏了类节点。');
      positions.set(n.id,point({x:p.x+CARD_WIDTH*SCALE/2,y:p.y+CARD_DEPTH*SCALE/2}));
    }
    const groups:ModuleGroup[]=modules.map((module,i)=>{const p=offsets.get(`m${i}`)!,size=sizes.get(`m${i}`)!;
      const w=size.width!/SCALE,d=size.height!/SCALE;
      return {module,ids:nodes.filter(n=>n.module===module).map(n=>n.id),x:p.x/SCALE-width/2+w/2,z:p.y/SCALE-depth/2+d/2,width:w,depth:d};
    });
    const readEdges=(owner:ElkNode)=>{
      for(const edge of owner.edges??[]){
        const index=Number(edge.id.slice(1)),original=edges[index];
        const offset=offsets.get(edge.container??owner.id)!;
        if(!offset||!original||!edge.sections?.length)throw new Error('自动布局遗漏了关系路径。');
        // Ordinary binary edges have one section. Traverse any section chain
        // explicitly instead of silently losing a compound-edge segment.
        const pending=new Map(edge.sections.map(s=>[s.id,s]));
        let section=edge.sections.find(s=>!s.incomingSections?.length);
        const path:ElkPoint[]=[];
        while(section&&pending.delete(section.id)){
          path.push(...(path.length?[]:[section.startPoint]),...section.bendPoints??[],section.endPoint);
          section=section.outgoingSections?.length?pending.get(section.outgoingSections[0]):undefined;
        }
        if(pending.size||path.length<2)throw new Error('自动布局返回了无法连接的关系路径。');
        const route=path.map(p=>point({x:p.x+offset.x,y:p.y+offset.y}));
        if(original.kind!=='references')route.reverse();
        routes.set(edgeKey(original),route);
      }
      for(const child of owner.children??[])readEdges(child);
    };readEdges(output);
    const board={layer,ids:nodes.map(n=>n.id),x:0,y:0,z:0,width,depth,modules:groups};
    if(planarForce)arrangePackages(board,positions,edges.map(edge=>({source:edge.source,target:edge.target,route:routes.get(edgeKey(edge))!})));
    boards.push(board);
  }
  const maxDepth=Math.max(0,...boards.map(b=>b.depth));
  const gap=Math.min(24,Math.max(8.5,maxDepth*.28));
  for(const board of boards){
    board.x=board.layer*1.5;board.y=board.layer*gap;board.z=-board.layer*Math.min(10,maxDepth*.15);
    for(const group of board.modules){group.x+=board.x;group.z+=board.z;}
    for(const id of board.ids){const p=positions.get(id)!;p.x+=board.x;p.y+=board.y;p.z+=board.z;}
    for(const edge of sortedEdges.filter(e=>layers.get(e.source)===board.layer&&layers.get(e.target)===board.layer)){
      const route=routes.get(edgeKey(edge));if(!route)throw new Error('自动布局遗漏了关系。');
      for(const p of route){p.x+=board.x;p.y+=board.y;p.z+=board.z;}
    }
  }
  for(const edge of sortedEdges)if(layers.get(edge.source)!==layers.get(edge.target)){
    routes.set(edgeKey(edge),directCrossLayer(positions.get(edge.source)!,positions.get(edge.target)!));
  }
  return {boards,positions,routes};
}
