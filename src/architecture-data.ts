import type {Graph, ArchitecturePlan} from './types.ts';

/** View projection only: keep the original graph and all parsed edges intact. */
export function applyArchitecture(graph: Graph, plan: ArchitecturePlan): Graph {
  const layers = [...plan.payload.layers].sort((a,b)=>a.order-b.order);
  const orders = new Map(layers.map(layer=>[layer.id,layer.order]));
  const assignments = new Map(plan.payload.assignments.map(a=>[a.module_id,a.layer_id]));
  const nodes = graph.nodes.map(node=>{
    const layer = orders.get(assignments.get(node.module) ?? '');
    if (layer === undefined) throw new Error(`模块 ${node.module} 没有有效的架构层归属。`);
    return {...node,dependencyLayer:node.dependencyLayer??node.layer,layer};
  });
  return {...graph,nodes,stats:{...graph.stats,layers:layers.length},architectureId:plan.id,architectureLayers:layers};
}
