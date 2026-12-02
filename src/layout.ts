import type { Graph } from './types.ts';

export const CARD_WIDTH = 6.4;
export const CARD_DEPTH = 4.0;
export type Point = {x: number; y: number; z: number};
export type ModuleGroup = {module: string; ids: string[]; x: number; y?: number; z: number; width: number; depth: number};
export type Board = {layer: number; ids: string[]; x: number; y: number; z: number; width: number; depth: number; modules: ModuleGroup[]};
export type RoutingObstacle = {left: number; right: number; top: number; bottom: number};

/** A separate, deterministic 2D class diagram for each dependency layer. */
export function layoutLayers(graph: Pick<Graph, 'nodes' | 'edges'>) {
  const boards: Board[] = [];
  const positions = new Map<string, Point>();
  const neighbors = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (!neighbors.has(edge.source)) neighbors.set(edge.source, new Set());
    if (!neighbors.has(edge.target)) neighbors.set(edge.target, new Set());
    neighbors.get(edge.source)!.add(edge.target); neighbors.get(edge.target)!.add(edge.source);
  }
  const layers = [...new Set(graph.nodes.map(n => n.layer))].sort((a, b) => a - b);
  for (const layer of layers) {
    const nodes = graph.nodes.filter(n => n.layer === layer).sort((a, b) => a.module.localeCompare(b.module) || a.id.localeCompare(b.id));
    const ids: string[] = [], groups: ModuleGroup[] = [];
    // Keep modules adjacent; visit connected classes together within a module.
    for (const module of [...new Set(nodes.map(n => n.module))]) {
      const moduleIds: string[] = [];
      const remaining = new Set(nodes.filter(n => n.module === module).map(n => n.id));
      while (remaining.size) {
        const queue = [[...remaining].sort((a, b) => (neighbors.get(b)?.size || 0) - (neighbors.get(a)?.size || 0) || a.localeCompare(b))[0]];
        while (queue.length) {
          const id = queue.shift()!; if (!remaining.delete(id)) continue;
          ids.push(id); moduleIds.push(id);
          queue.push(...[...(neighbors.get(id) || [])].filter(n => remaining.has(n)).sort());
        }
      }
      // Inheritance is arranged top-to-bottom inside a module, independent of
      // the module's world-space height. Cyclic leftovers keep a finite row.
      const ranks = new Map<string, number>();
      const pending = new Set(moduleIds);
      while (pending.size) {
        let progress = false;
        for (const id of pending) {
          const bases = graph.edges.filter(e => e.kind !== 'references' && e.source === id && moduleIds.includes(e.target)).map(e => e.target);
          if (bases.some(base => !ranks.has(base))) continue;
          ranks.set(id, Math.max(0, ...bases.map(base => ranks.get(base)! + 1)));
          pending.delete(id); progress = true;
        }
        if (!progress) {for (const id of pending) ranks.set(id, 0); break;}
      }
      const rows: string[][] = [];
      const columns = Math.min(7, Math.max(3, Math.ceil(Math.sqrt(moduleIds.length * .8))));
      for (const rank of [...new Set(ranks.values())].sort((a,b)=>a-b)) {
        const atRank = moduleIds.filter(id => ranks.get(id) === rank);
        for (let i=0; i<atRank.length; i+=columns) rows.push(atRank.slice(i,i+columns));
      }
      const width = Math.max(...rows.map(row=>row.length)) * 8.5 + 1.5;
      const depth = rows.length * 6.5 + 2;
      groups.push({module, ids: moduleIds, x: 0, z: 0, width, depth});
      rows.forEach((row,r) => row.forEach((id,c) => positions.set(id, {x:(c-(row.length-1)/2)*8.5,y:.08,z:(r-(rows.length-1)/2)*6.5+.5})));
    }
    const area = groups.reduce((sum,g)=>sum+(g.width+1.5)*(g.depth+1.5),0);
    // Place tall inheritance trees first, then fill the space beside them.
    // Try several widths; score the viewport fit as well as occupied area.
    let best: {placed: ModuleGroup[]; width:number; depth:number; score:number}|undefined;
    for(const ratio of [1,1.4,1.8,2.4,3.2]) {
      const limit=Math.max(28,Math.sqrt(area*ratio),...groups.map(g=>g.width));
      const placed:ModuleGroup[]=[];
      for(const group of [...groups].sort((a,b)=>b.depth-a.depth||b.width-a.width||a.module.localeCompare(b.module))) {
        const xs=[0,...placed.map(p=>p.x+p.width+1.5)];
        let choice={x:0,z:Infinity};
        for(const x of xs) {
          if(x+group.width>limit)continue;
          let z=0;
          for(const p of [...placed].sort((a,b)=>a.z-b.z)) {
            if(x<p.x+p.width+1.5 && x+group.width+1.5>p.x && z<p.z+p.depth+1.5 && z+group.depth+1.5>p.z)z=p.z+p.depth+1.5;
          }
          if(z<choice.z || z===choice.z&&x<choice.x)choice={x,z};
        }
        placed.push({...group,...choice});
      }
      const width=Math.max(...placed.map(p=>p.x+p.width)),depth=Math.max(...placed.map(p=>p.z+p.depth));
      const score=Math.max(width/1.55,depth)**2+width*depth*.12;
      if(!best||score<best.score)best={placed,width,depth,score};
    }
    const usedWidth=best!.width,usedDepth=best!.depth;
    for(const group of groups){const p=best!.placed.find(p=>p.module===group.module)!;group.x=p.x+group.width/2;group.z=p.z+group.depth/2;}
    const width=usedWidth+2, depth=usedDepth+4;
    const board = {layer, ids, x: layer * 1.5, y: 0, z: 0, width, depth, modules:groups};
    boards.push(board);
    for (const group of groups) {
      group.x+=board.x-usedWidth/2;group.z+=1-usedDepth/2;
      for (const id of group.ids) {const p=positions.get(id)!;p.x+=group.x;p.z+=group.z;}
    }
  }
  const maxDepth = Math.max(0, ...boards.map(b => b.depth));
  const gap = Math.min(24, Math.max(8.5, maxDepth * .28));
  for (const board of boards) {
    board.y = board.layer * gap;
    board.z = -board.layer * Math.min(10, maxDepth * .15);
    for (const group of board.modules) group.z+=board.z;
    for (const id of board.ids) {const p = positions.get(id)!; p.y += board.y; p.z += board.z;}
  }
  return {boards, positions};
}

/** Direct 3D relationship between ports on the two class borders. No side rail. */
export function directCrossLayer(source: Point, target: Point): Point[] {
  const dx = target.x - source.x, dz = target.z - source.z;
  const scale = Math.min(CARD_WIDTH / 2 / Math.abs(dx || 1e-8), CARD_DEPTH / 2 / Math.abs(dz || 1e-8));
  const x = dx || dz ? dx * scale : CARD_WIDTH / 2;
  const z = dx || dz ? dz * scale : 0;
  return [{x: source.x + x, y: source.y + .08, z: source.z + z}, {x: target.x - x, y: target.y + .08, z: target.z - z}];
}

/** Orthogonal visibility-grid routing. Card interiors are obstacles, including
 * source/target: the first/last segments run from ports outside their borders. */
export function routeOnBoard(source: Point, target: Point, board: Board, positions: Map<string, Point>, alternate = false): Point[] {
  const obstacles = board.ids.map(id => positions.get(id)!);
  const isCard = (p: Point) => obstacles.some(o => o.x === p.x && o.z === p.z);
  const port = (p: Point, other: Point, padding: number): Point => {
    if (!isCard(p)) return {...p};
    const dx = other.x - p.x, dz = other.z - p.z;
    return (Math.abs(dx) >= Math.abs(dz)) !== alternate
      ? {...p, x: p.x + (dx >= 0 ? 1 : -1) * (CARD_WIDTH / 2 + padding)}
      : {...p, z: p.z + (dz >= 0 ? 1 : -1) * (CARD_DEPTH / 2 + padding)};
  };
  const a = port(source, target, .35), b = port(target, source, .35);
  const boxes = obstacles.map(p => ({
    left:p.x-CARD_WIDTH/2-.1,right:p.x+CARD_WIDTH/2+.1,
    top:p.z-CARD_DEPTH/2-.1,bottom:p.z+CARD_DEPTH/2+.1,
  }));
  const y=source.y+.04;
  const channel=routeOrthogonal({...a,y},{...b,y},boxes,.25,
    [board.x-board.width/2+.3,board.x+board.width/2-.3],
    [board.z-board.depth/2+1.8,board.z+board.depth/2-.3]);
  return simplifyOrthogonal([port(source,target,0),...channel,port(target,source,0)]);
}

/** Route on a rectangular visibility grid, measured in the X/Z plane. */
export function routeOrthogonal(a: Point, b: Point, obstacles: RoutingObstacle[], clearance: number, guidesX: number[] = [], guidesZ: number[] = []): Point[] {
  const blocked = (x1: number, z1: number, x2: number, z2: number) => obstacles.some(({left,right,top,bottom}) =>
    x1 === x2 ? x1 > left && x1 < right && Math.max(Math.min(z1, z2), top) < Math.min(Math.max(z1, z2), bottom)
      : z1 > top && z1 < bottom && Math.max(Math.min(x1, x2), left) < Math.min(Math.max(x1, x2), right));
  // Simple unobstructed paths need no graph search.
  if (a.x===b.x||a.z===b.z) {
    if (!blocked(a.x,a.z,b.x,b.z)) return [a,b];
  } else {
    for (const bend of [{x:a.x,y:a.y,z:b.z},{x:b.x,y:a.y,z:a.z}]) {
      if (!blocked(a.x,a.z,bend.x,bend.z)&&!blocked(bend.x,bend.z,b.x,b.z)) return [a,bend,b];
    }
  }
  const xs = [...new Set([a.x,b.x,...guidesX,...obstacles.flatMap(p=>[p.left-clearance,p.right+clearance])])].sort((a,b)=>a-b);
  const zs = [...new Set([a.z,b.z,...guidesZ,...obstacles.flatMap(p=>[p.top-clearance,p.bottom+clearance])])].sort((a,b)=>a-b);
  const key = (x: number, z: number) => z * xs.length + x;
  const unpack = (key: number) => ({x: key % xs.length, z: Math.floor(key / xs.length)});
  const start = key(xs.indexOf(a.x), zs.indexOf(a.z)), goal = key(xs.indexOf(b.x), zs.indexOf(b.z));
  const costs = new Map([[start, 0]]), previous = new Map<number, number>();
  const open = new Set([start]);
  const heuristic = (id: number) => {const p = unpack(id); return Math.abs(xs[p.x] - b.x) + Math.abs(zs[p.z] - b.z);};
  while (open.size) {
    let current = -1, best = Infinity;
    for (const id of open) {const score = costs.get(id)! + heuristic(id); if (score < best) {best = score; current = id;}}
    if (current === goal) break;
    open.delete(current);
    const p = unpack(current);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = p.x + dx, z = p.z + dz;
      if (x < 0 || z < 0 || x >= xs.length || z >= zs.length || blocked(xs[p.x], zs[p.z], xs[x], zs[z])) continue;
      const next = key(x, z);
      const parent = previous.get(current);
      const pp = parent === undefined ? p : unpack(parent);
      const turn = (pp.x === p.x) !== (p.x === x) ? .18 : 0;
      const cost = costs.get(current)! + Math.abs(xs[x] - xs[p.x]) + Math.abs(zs[z] - zs[p.z]) + turn;
      if (cost < (costs.get(next) ?? Infinity)) {costs.set(next, cost); previous.set(next, current); open.add(next);}
    }
  }
  if (!costs.has(goal)) throw new Error('无法找到避开类框和包框的连线路径。');
  const route = [goal];
  while (route[0] !== start) route.unshift(previous.get(route[0])!);
  return route.map(id=>{const p=unpack(id);return {x:xs[p.x],y:a.y,z:zs[p.z]};});
}

export function simplifyOrthogonal(points: Point[]): Point[] {
  const route: Point[]=[];
  for (const point of points) {
    const last=route.at(-1);
    if (last&&last.x===point.x&&last.y===point.y&&last.z===point.z) continue;
    const before=route.at(-2);
    if (before&&last&&before.y===last.y&&last.y===point.y&&
      ((before.x===last.x&&last.x===point.x&&(last.z-before.z)*(point.z-last.z)>=0)||
       (before.z===last.z&&last.z===point.z&&(last.x-before.x)*(point.x-last.x)>=0))) route.pop();
    route.push(point);
  }
  return route;
}
