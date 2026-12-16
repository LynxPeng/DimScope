import { duration, timeX } from './time';
import * as T from 'three';
import type { Diagram, Shape } from '../diagram.ts';

export type Lane = { message?: number; bend?: number; timing?: [number, number, number] };
export function lanes(doc: Diagram, span = duration(doc)) {
  const result = new Map<string, Lane>();
  const pairs = new Map<string, string[]>();
  for (const edge of doc.links) {
    if (edge.route) continue;
    if (span && typeof edge.data.sent === 'number' && typeof edge.data.received === 'number') {
      result.set(edge.id, { timing: [edge.data.sent, edge.data.received, span] });
      continue;
    }
    if (doc.mode === 'sequence' && edge.kind !== 'attach') {
      result.set(edge.id, { message: result.size });
      continue;
    }
    const pair = JSON.stringify([edge.from, edge.to].sort());
    if (!pairs.has(pair)) pairs.set(pair, []);
    pairs.get(pair)!.push(edge.id);
  }
  for (const ids of pairs.values())
    if (ids.length > 1) ids.forEach((id, i) => result.set(id, { bend: (i - (ids.length - 1) / 2) * 1.65 }));
  return result;
}
export function lifeline(node: Shape, count: number) {
  const z = node.size[2] / 2;
  const line = new T.Line(
    new T.BufferGeometry().setFromPoints([new T.Vector3(0, 0, z), new T.Vector3(0, 0, z + 1.5 + count * 1.45)]),
    new T.LineDashedMaterial({ color: '#657ca0', dashSize: 0.23, gapSize: 0.14 }),
  );
  line.computeLineDistances();
  return line;
}
export function pathFor(a: Shape, b: Shape, start: T.Vector3, end: T.Vector3, lane?: Lane) {
  if (lane?.timing && a !== b) {
    const [sent, received, span] = lane.timing;
    const x = (n: Shape, t: number) => n.position[0] - n.size[0] / 2 + timeX(n.size[0], t, span);
    start.x = x(a, sent);
    end.x = x(b, received);
  }
  if (lane?.message !== undefined) {
    const offset =
      Math.max(a.position[2] + a.size[2] / 2, b.position[2] + b.size[2] / 2) + 1.25 + lane.message * 1.45;
    start.set(a.position[0], a.position[1], offset);
    end.set(b.position[0], b.position[1], offset);
  }
  if (a === b) {
    if (lane?.message === undefined)
      start.fromArray(a.position).add(new T.Vector3(a.size[0] / 2, 0, -a.size[2] * 0.2));
    const w = 1.5 + Math.abs(lane?.bend ?? 0),
      h = lane?.message === undefined ? a.size[2] * 0.4 : 0.65;
    return [
      start,
      start.clone().add(new T.Vector3(w, 0, 0)),
      start.clone().add(new T.Vector3(w, 0, h)),
      start.clone().add(new T.Vector3(0, 0, h)),
    ];
  }
  if (!lane?.bend) return [start, end];
  const delta = end.clone().sub(start);
  const shift = new T.Vector3(-delta.z, 0, delta.x).normalize().multiplyScalar(lane.bend * (a.id < b.id ? 1 : -1));
  return [start, start.clone().lerp(end, 0.25).add(shift), start.clone().lerp(end, 0.75).add(shift), end];
}

export function marker(points: T.Vector3[], kind: string, color: string) {
  const diamond = kind === 'aggregation' || kind === 'composition';
  const base = diamond ? points[0] : points.at(-1)!;
  const next = diamond ? points[1] : points.at(-2)!;
  const length = Math.min(0.54, base.distanceTo(next) * 0.45);
  const dir = next.clone().sub(base).normalize();
  const side = dir.clone().cross(new T.Vector3(0, 1, 0));
  if (side.lengthSq() < 0.0001) side.set(1, 0, 0);
  side.normalize().multiplyScalar(length * 0.44);
  const back = base.clone().addScaledVector(dir, length);
  const shoulder = base.clone().lerp(back, diamond ? 0.5 : 1);
  const left = shoulder.clone().add(side),
    right = shoulder.clone().sub(side);
  const vertices = diamond ? [base, left, back, base, back, right] : [base, left, right];
  const fill = kind === 'composition' || kind === 'extension';
  const face = new T.Mesh(
    new T.BufferGeometry().setFromPoints(vertices),
    new T.MeshBasicMaterial({ color: fill ? color : '#ffffff', side: T.DoubleSide }),
  );
  face.add(
    new T.LineLoop(
      new T.BufferGeometry().setFromPoints(diamond ? [base, left, back, right] : [base, left, right]),
      new T.LineBasicMaterial({ color }),
    ),
  );
  if (diamond) points[0] = back;
  else points[points.length - 1] = back;
  return face;
}
