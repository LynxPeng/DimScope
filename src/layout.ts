export const CARD_WIDTH = 6.4;
export const CARD_DEPTH = 4.0;
export type Point = {x: number; y: number; z: number};
export type ModuleGroup = {module: string; ids: string[]; x: number; y?: number; z: number; width: number; depth: number};
export type Board = {layer: number; ids: string[]; x: number; y: number; z: number; width: number; depth: number; modules: ModuleGroup[]};
export type RoutingObstacle = {left: number; right: number; top: number; bottom: number};

/** Direct 3D relationship between ports on the two class borders. No side rail. */
export function directCrossLayer(source: Point, target: Point): Point[] {
  const dx = target.x - source.x, dz = target.z - source.z;
  const scale = Math.min(CARD_WIDTH / 2 / Math.abs(dx || 1e-8), CARD_DEPTH / 2 / Math.abs(dz || 1e-8));
  const x = dx || dz ? dx * scale : CARD_WIDTH / 2;
  const z = dx || dz ? dz * scale : 0;
  return [{x: source.x + x, y: source.y + .08, z: source.z + z}, {x: target.x - x, y: target.y + .08, z: target.z - z}];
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
