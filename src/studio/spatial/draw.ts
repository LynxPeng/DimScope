import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { VectorPanel } from '../../vector-text';
import type { Shape, Vec } from '../diagram';
import {
  chartOf,
  chartSize,
  count,
  members,
  meshPoint,
  meshSpace,
  schedule,
  transfers,
  conflicts,
  span,
  lateInputs,
  type Mesh,
  type Pipeline,
  type Streams,
  type Ring,
  type Sync,
} from './model';

const ink = '#244267',
  muted = '#91aacb',
  teal = '#008e91',
  amber = '#ed8526',
  violet = '#7651ce';
const white = '#ffffff';
const v = (p: Vec) => new T.Vector3(...p);

class Drawing {
  root = new T.Group();
  constructor(
    public accent: string,
    public labels: boolean,
  ) {}
  add(obj: T.Object3D, p: Vec, part?: number) {
    obj.position.fromArray(p);
    if (part !== undefined) obj.userData.part = part;
    this.root.add(obj);
    return obj;
  }
  box(p: Vec, size: Vec, color: string, part?: number, opacity = 1) {
    const geo =
      opacity < 1
        ? new T.BoxGeometry(...size)
        : new RoundedBoxGeometry(...size, 1, Math.min(0.13, Math.min(...size) * 0.2));
    const material =
      opacity < 1
        ? new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })
        : new T.MeshStandardMaterial({ color, roughness: 0.7 });
    const obj = this.add(new T.Mesh(geo, material), p, part);
    if (opacity < 1 && part === undefined) obj.raycast = () => {};
    return obj;
  }
  frame(p: Vec, size: Vec, color = muted, opacity = 0.58) {
    const box = new T.BoxGeometry(...size);
    const wire = new T.LineSegments(
      new T.EdgesGeometry(box),
      new T.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    box.dispose();
    wire.raycast = () => {};
    this.add(wire, p);
  }
  line(a: Vec, b: Vec, color = muted, opacity = 0.65) {
    const obj = new T.Line(
      new T.BufferGeometry().setFromPoints([v(a), v(b)]),
      new T.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    obj.raycast = () => {};
    this.root.add(obj);
  }
  path(points: Vec[], color: string, r = 0.055, part?: number, arrow = true) {
    const curve = new T.CatmullRomCurve3(points.map(v));
    const tube = new T.Mesh(
      new T.TubeGeometry(curve, points.length * 5, r, 7, false),
      new T.MeshBasicMaterial({ color }),
    );
    this.add(tube, [0, 0, 0], part);
    if (!arrow) return;
    const head = new T.Mesh(new T.ConeGeometry(r * 2.7, r * 6.5, 12), tube.material);
    const dir = curve.getTangent(1);
    head.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir);
    this.add(
      head,
      curve
        .getPoint(1)
        .addScaledVector(dir, -r * 3)
        .toArray(),
      part,
    );
  }
  tag(text: string, p: Vec, color = ink, sz = 0.45, bg = white, part?: number) {
    if (!this.labels) return;
    const width = (Array.from(text).reduce((s, ch) => s + (ch.charCodeAt(0) > 255 ? 1 : 0.66), 0) + 0.82) * sz,
      h = sz * 1.54;
    const panel = new VectorPanel(width, h);
    panel.rect(0, 0, width, h, bg, 0, sz * 0.32);
    panel.text(text, width / 2, h * 0.5 + sz * 0.35, sz, color, width - 0.28 * sz, 'bold', 'center');
    const obj = panel.worldMesh({ transparent: true, depthWrite: false, depthTest: false }, true);
    obj.renderOrder = 5;
    if (part === undefined) obj.raycast = () => {};
    this.add(obj, p, part);
  }
}

function mesh(d: Drawing, c: Mesh) {
  const { width: w, height: h, depth: z, outer } = meshSpace(c);
  const group = members(c);
  for (let k = 0; k < outer; k++) {
    const x = (k - (outer - 1) / 2) * (w + 2.4);
    const tint = k % 2 ? teal : d.accent;
    d.frame([x, 0, 0], [w, h, z], tint, 0.48);
    d.tag(outer === 1 ? '3D' : c.axes[3] + ' ' + k, [x, h / 2 + 0.82, 0], white, 0.6, tint);
    for (let layer = 0; layer < c.counts[c.axes[1]]; layer++) {
      const y = (layer - (c.counts[c.axes[1]] - 1) / 2) * c.gap - 0.61;
      d.box([x, y, 0], [w, 0.06, z], tint, undefined, 0.085);
      d.frame([x, y, 0], [w, 0.035, z], tint, 0.34);
    }
    const base = -h / 2;
    d.tag(c.axes[0], [x, base, z / 2 + 0.15], ink, 0.46);
    d.tag(c.axes[1], [x - w / 2, 0, z / 2 + 0.15], ink, 0.46);
    d.tag(c.axes[2], [x + w / 2, base, 0], ink, 0.46);
  }
  for (let i = 0; i < count(c); i++) {
    const [x, y, z0] = meshPoint(c, i);
    const active = group.includes(i);
    if (!active && c.isolate) continue;
    const tint = active ? (i === c.rank ? amber : d.accent) : '#9bb7d5';
    d.box([x, y, z0], [2.1, 0.74, 1.85], tint, i);
    d.box([x, y + 0.4, z0], [1.7, 0.09, 1.46], active ? tint : '#c7d9ed', i);
    for (let j = 0; j < 3; j++) d.box([x - 0.68 + 0.19 * j, y, z0 + 0.93], [0.1, 0.13, 0.025], white, i);
    if (active || count(c) <= 48)
      d.tag('R' + i, [x, y + 0.86, z0], active ? white : ink, 0.48, active ? tint : white, i);
  }
  for (let j = 1; j < group.length; j++) {
    const a = meshPoint(c, group[j - 1]),
      b = meshPoint(c, group[j]);
    if (c.group === c.axes[3]) {
      const y = a[1] + 1.52;
      d.path([a, [a[0] + 1.65, y, a[2]], [b[0] - 1.65, y, b[2]], b], violet, 0.075, undefined, false);
    } else d.path([a, b], violet, 0.085, undefined, false);
  }
}

function ruler(d: Drawing, ticks: number, scale: number, y: number, z: number, unit: string) {
  const start = (-ticks * scale) / 2;
  d.line([start, y, z], [-start, y, z], ink);
  const step = Math.ceil(ticks / 8);
  for (let t = 0; t <= ticks; t++) {
    const x = start + t * scale;
    d.line([x, y, z], [x, y + 0.14, z], ink);
    if (t === ticks || (t % step === 0 && t + step * 0.6 < ticks)) d.tag(String(t), [x, y - 0.4, z], ink, 0.4);
  }
  d.tag(unit, [-start + 1, y, z], ink, 0.42);
}
function slice(d: Drawing, x: number, h: number, z: number) {
  const size: Vec = [0.025, h, z];
  d.box([x, 0, 0], size, violet, undefined, 0.16);
  d.frame([x, 0, 0], size, violet, 1);
}
function pipeline(d: Drawing, c: Pipeline) {
  const [w, h, z] = chartSize(c),
    ticks = 2 * (c.stages + c.batches - 1);
  const plans = c.plan === 'both' ? (['gpipe', '1f1b'] as const) : [c.plan];
  for (const [row, plan] of plans.entries()) {
    const top = h / 2 - 1.7 - (row * h) / plans.length;
    d.tag(plan === 'gpipe' ? 'GPipe' : '1F1B', [-w / 2 + 0.72, top + 0.76, 0], white, 0.57, ink);
    for (let i = 0; i < c.stages; i++) {
      const y = top - i * 2.2;
      d.box([0, y - 0.45, 0], [w - 4, 0.045, z - 0.3], d.accent, undefined, 0.07);
      d.tag('S' + i, [-w / 2 + 1.35, y, z / 2 - 0.75], ink, 0.47);
      for (let b = 0; b < c.batches; b++) {
        const depth = ((c.batches - 1) / 2 - b) * c.gap;
        d.line([-(w - 5) / 2, y - 0.39, depth], [(w - 5) / 2, y - 0.39, depth]);
      }
    }
    const trace: Vec[] = [];
    for (const j of schedule(c.stages, c.batches, plan).sort((a, b) => a.start - b.start)) {
      const x = (j.start + 0.5 - ticks / 2) * 1.5,
        y = top - j.stage * 2.2,
        depth = ((c.batches - 1) / 2 - j.batch) * c.gap;
      const active = c.batch === j.batch;
      d.box(
        [x, y, depth],
        [1.39, 0.68, Math.min(1.23, c.gap * 0.78)],
        j.kind === 'F' ? (active ? d.accent : '#92b8ed') : active ? teal : '#7fcac1',
        j.batch,
      );
      if (active) {
        trace.push([x, y + 0.42, depth]);
        d.tag(j.kind + (j.batch + 1), [x, y + 0.8, depth], ink, 0.4, white, j.batch);
      }
    }
    if (c.paths) for (let i = 1; i < trace.length; i++) d.path([trace[i - 1], trace[i]], amber, 0.055, c.batch);
    ruler(d, ticks, 1.5, top - (c.stages - 1) * 2.2 - 0.7, z / 2, '步');
  }
  if (c.slice >= 0) slice(d, (c.slice - ticks / 2) * 1.5, h, z);
}

function execution(d: Drawing, c: Streams) {
  const [w, h, z] = chartSize(c),
    ticks = Math.max(13, Math.ceil(span(c))),
    left = -ticks * 0.7;
  const colors = [d.accent, amber, teal],
    bad = [...conflicts(c), ...lateInputs(c)];
  for (let i = 0; i < h / 4; i++) {
    const y = h / 2 - 1.9 - i * 4;
    d.tag('GPU ' + i, [-w / 2 + 1.25, y + 0.3, 0], white, 0.48, ink);
    for (let k = 0; k < 3; k++) {
      const depth = (1 - k) * c.gap;
      d.box([0, y - 0.5, depth], [w - 4.7, 0.06, 1.6], colors[k], undefined, 0.13);
      d.frame([0, y - 0.5, depth], [w - 4.7, 0.05, 1.6], colors[k], 0.52);
    }
  }
  const anchor = (i: number, end: boolean): Vec => {
    const t = c.tasks[i];
    return [
      left + (t.start + (end ? t.duration : 0)) * 1.4,
      h / 2 - 1.9 - t.gpu * 4 + 0.42,
      (1 - t.stream) * c.gap,
    ];
  };
  for (const j of c.tasks[c.task].after ?? []) {
    const a = anchor(j, true),
      b = anchor(c.task, false);
    const mid: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.9, (a[2] + b[2]) / 2];
    if (v(a).distanceTo(v(b)) > 0.1) d.path([a, mid, b], a[0] > b[0] + 0.00001 ? '#cb355b' : ink, 0.048);
  }
  c.tasks.forEach((t, i) => {
    const x = left + (t.start + t.duration / 2) * 1.4,
      y = h / 2 - 1.9 - t.gpu * 4,
      depth = (1 - t.stream) * c.gap;
    const size: Vec = [Math.max(0.1, t.duration * 1.4 - 0.055), 0.84, 1.36];
    const color = bad.includes(i) ? '#cb355b' : colors[t.stream];
    d.box([x, y, depth], size, color, i);
    if (i === c.task) d.frame([x, y, depth], [size[0] + 0.12, 1, 1.52], ink, 1);
    if (i === c.task || size[0] > 1.15)
      d.tag(
        t.name.slice(0, 8),
        [x, y + 0.83, depth],
        i === c.task ? white : ink,
        0.46,
        i === c.task ? ink : white,
        i,
      );
  });
  ruler(d, ticks, 1.4, -h / 2 + 0.85, z / 2, 'ms');
  if (c.slice >= 0) slice(d, left + c.slice * 1.4, h, z);
}

function ring(d: Drawing, c: Ring) {
  const n = c.count,
    radius = 4.5,
    base = -(n - 1) * c.gap;
  function point(device: number, round: number): Vec {
    const a = (device * 2 * Math.PI) / n;
    return [radius * Math.cos(a), base + round * c.gap, radius * Math.sin(a)];
  }
  for (let r = 0; r <= c.round; r++) {
    const y = base + r * c.gap,
      color = r === 0 ? ink : r < n ? d.accent : teal;
    d.tag(r === 0 ? '初始' : (r < n ? 'RS ' : 'AG ') + (r < n ? r : r - n + 1), [-6.3, y, 0], white, 0.48, color);
    const circle = new T.Mesh(
      new T.TorusGeometry(radius, 0.028, 6, 72),
      new T.MeshBasicMaterial({ color: muted }),
    );
    circle.rotation.x = Math.PI / 2;
    d.add(circle, [0, y, 0]);
    for (let i = 0; i < n; i++) {
      const p = point(i, r);
      const hasShard = (i - r + 2 * n) % n === c.shard || (r >= n && (i - c.shard + 1 + n) % n <= r - n + 1);
      d.box(p, [1.45, 0.46, 1.23], hasShard ? amber : color);
      if (r === c.round || r === 0) d.tag('R' + i, [p[0], p[1] + 0.62, p[2]], ink, 0.45);
    }
  }
  for (const { step, from, to, shard } of transfers(n)) {
    if (step >= c.round) continue;
    const active = shard === c.shard;
    const margin = 0.67 / Math.hypot((2 * Math.PI * radius) / n, c.gap);
    const path = Array.from({ length: 7 }, (_, i) => {
      const fraction = margin + ((1 - 2 * margin) * i) / 6;
      return point(from + fraction, step + fraction);
    });
    d.path(path, active ? amber : '#a1b8d4', active ? 0.092 : 0.036, shard);
    if (active) {
      const p = point(to, step + 1);
      d.box([p[0], p[1] + 0.25, p[2]], [0.86, 0.09, 0.76], '#ffd086', shard);
    }
  }
}

function sync(d: Drawing, c: Sync) {
  const end = Math.max(...c.arrivals),
    y0 = -end / 2,
    side = 3 * c.gap + 2.5;
  d.box([0, y0, 0], [side, 0.08, side], ink, undefined, 0.1);
  d.box([0, end / 2, 0], [side, 0.045, side], teal, undefined, 0.1);
  d.frame([0, end / 2, 0], [side, 0.045, side], teal, 0.8);
  d.tag(end + ' ms', [0, end / 2 + 0.85, -side / 2], white, 0.55, teal);
  c.arrivals.forEach((t, i) => {
    const x = ((i % 4) - 1.5) * c.gap,
      z = (Math.floor(i / 4) - 1.5) * c.gap,
      w = Math.min(1.75, c.gap * 0.66);
    const color = t === end ? amber : d.accent;
    d.box([x, y0 + t / 2, z], [w, t, w], color, i);
    if (t < end) {
      const p: Vec = [x, t / 2, z],
        size: Vec = [w, end - t, w];
      d.box(p, size, amber, i, 0.18);
      d.frame(p, size, amber, 0.45);
    }
    if (i === c.rank) d.frame([x, 0, z], [w + 0.18, end + 0.12, w + 0.18], ink, 1);
    d.tag('R' + i, [x, end / 2 + 0.14, z], i === c.rank ? white : ink, 0.45, i === c.rank ? ink : white, i);
  });
}

export function drawChart(n: Shape, labels = true) {
  const c = chartOf(n)!,
    d = new Drawing(n.color, labels);
  switch (c.type) {
    case 'mesh':
      mesh(d, c);
      break;
    case 'pipeline':
      pipeline(d, c);
      break;
    case 'streams':
      execution(d, c);
      break;
    case 'ring':
      ring(d, c);
      break;
    case 'sync':
      sync(d, c);
      break;
  }
  const size = chartSize(c);
  d.root.scale.set(...(n.size.map((v, i) => v / size[i]) as Vec));
  return d.root;
}
