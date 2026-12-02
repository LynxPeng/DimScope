import {CARD_DEPTH} from './layout.ts';
import type {Point} from './layout.ts';
import type {Graph} from './types.ts';
import type {PlaneLayout} from './elk-layout.ts';
/** View orientation lifts the same routed polyline; it never runs a router. */
export function displayRoute(route:Point[],horizontal:boolean):Point[]{
  return route.map(p=>({...p,y:p.y+.035+(horizontal?0:CARD_DEPTH/2)}));
}
/** Compound-module constraints can conflict with global base-above-child order. */
export function inheritanceExceptions(graph:Pick<Graph,'nodes'|'edges'>,layout:PlaneLayout){
  const layers=new Map(graph.nodes.map(n=>[n.id,n.layer]));
  return graph.edges.filter(e=>e.kind!=='references'&&layers.get(e.source)===layers.get(e.target)&&
    layout.positions.get(e.target)!.z>=layout.positions.get(e.source)!.z);
}
