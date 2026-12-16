import { checkMode, modeOf } from './uml/schema.ts';
export type Vec = [number, number, number];
export type CameraPose = { direction: Vec; target: Vec; zoom: number };
export type Data = Record<string, unknown>;
type Entity = { id: string; kind: string; name: string; color: string; data: Data };
export type Shape = Entity & {
  position: Vec;
  size: Vec;
  ports: { id: string; position: Vec }[];
};
export type Link = Entity & {
  from: string;
  to: string;
  fromPort?: string;
  toPort?: string;
  route?: Vec[];
};
export type TrackEvent = {
  track: string;
  start: number;
  end: number;
  target: string;
  kind: string;
  data: Data;
};
export interface Diagram {
  version: 1;
  mode?: string;
  title: string;
  shapes: Shape[];
  links: Link[];
  events: TrackEvent[];
  view: { background: string; grid: boolean; snap: boolean; labels: boolean };
  camera?: CameraPose;
  data: Data;
}
export interface Importer<T> {
  name: string;
  load(options: T, signal: AbortSignal): Promise<Diagram>;
}
export const uid = () => crypto.randomUUID();
export function blank(title = '未命名图表'): Diagram {
  return {
    version: 1,
    title,
    shapes: [],
    links: [],
    events: [],
    data: {},
    view: { background: '#f5f8fc', grid: true, snap: true, labels: true },
  };
}
export function makeShape(
  kind: string,
  name: string,
  position: Vec,
  size: Vec,
  color: string,
  data: Data = {},
): Shape {
  return { id: uid(), kind, name, position, size: [...size], color, data, ports: [] };
}
export function connect(doc: Diagram, from: string, to: string, kind = 'arrow', color = '#4876c5'): Link {
  const mode = modeOf(doc);
  if (mode && !mode.links.includes(kind)) throw Error('当前图种不支持此关系。');
  if ((!mode && from === to) || ![from, to].every((id) => doc.shapes.some((n) => n.id === id)))
    throw Error('请选择两个不同的图形');
  const edge = { id: uid(), from, to, kind, color, name: '', data: {} };
  doc.links.push(edge);
  return edge;
}
export function remove(doc: Diagram, selection: string | ReadonlySet<string>) {
  const selected = typeof selection === 'string' ? new Set([selection]) : selection;
  doc.shapes = doc.shapes.filter(n => !selected.has(n.id));
  doc.links = doc.links.filter(e => !selected.has(e.id) && !selected.has(e.from) && !selected.has(e.to));
  const ids = new Set([...doc.shapes, ...doc.links].map((n) => n.id));
  doc.events = doc.events.filter((e) => ids.has(e.target));
}
export function translate([x, y, z]: Vec, [dx, dy, dz]: Vec): Vec {
  return [x + dx, y + dy, z + dz];
}

export function moveShapes(doc: Diagram, ids: ReadonlySet<string>, delta: Vec) {
  for (const node of doc.shapes) if (ids.has(node.id)) node.position = translate(node.position, delta);
  for (const link of doc.links) {
    const from = ids.has(link.from), to = ids.has(link.to);
    if (from && to && link.route) link.route = link.route.map(p => translate(p, delta));
    else if (from || to) delete link.route;
  }
}

export function resetRoutes(doc: Diagram, id: string) {
  for (const link of doc.links) if (link.from === id || link.to === id) delete link.route;
}

const record = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (x: unknown) => typeof x === 'string';
const color = (x: unknown) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
const vec = (x: unknown) =>
  Array.isArray(x) && x.length === 3 && x.every((v) => Number.isFinite(v) && Math.abs(v) <= 100000);
const key = (x: unknown) => typeof x === 'string' && !!x && x.length <= 1024;
const validEntity = (e: Entity) =>
  record(e) && key(e.id) && key(e.kind) && text(e.name) && color(e.color) && record(e.data);

export function parseDiagram(raw: string): Diagram {
  const fail = () => {
    throw Error('图表格式无效或版本不支持，请选择有效的 .dimscope 文件。');
  };
  let d: Diagram;
  try {
    d = JSON.parse(raw);
  } catch {
    return fail();
  }
  if (
    !d ||
    d.version !== 1 ||
    !text(d.title) ||
    !record(d.data) ||
    !color(d.view?.background) ||
    ![d.view.grid, d.view.labels, d.view.snap].every((v) => typeof v === 'boolean') ||
    ![d.shapes, d.links, d.events].every(Array.isArray)
  )
    fail();
  const ids = new Set<string>(),
    ports = new Map<string, Set<string>>();
  if (d.camera !== undefined) {
    const c = d.camera;
    if (
      !c ||
      !vec(c.direction) ||
      !vec(c.target) ||
      !Math.hypot(...c.direction) ||
      !Number.isFinite(c.zoom) ||
      c.zoom <= 0
    )
      fail();
  }
  for (const n of d.shapes) {
    if (
      !validEntity(n) ||
      ids.has(n.id) ||
      !vec(n.position) ||
      !vec(n.size) ||
      n.size.some((v) => v <= 0) ||
      !Array.isArray(n.ports)
    )
      fail();
    ids.add(n.id);
    const local = new Set<string>();
    for (const p of n.ports) {
      if (!p || !key(p.id) || local.has(p.id) || !vec(p.position)) fail();
      local.add(p.id);
    }
    ports.set(n.id, local);
  }
  const endpoint = (id: string, p?: string) => ports.has(id) && (p === undefined || ports.get(id)!.has(p));
  for (const e of d.links) {
    if (
      !validEntity(e) ||
      ids.has(e.id) ||
      !endpoint(e.from, e.fromPort) ||
      !endpoint(e.to, e.toPort) ||
      (e.route !== undefined && (!Array.isArray(e.route) || e.route.length < 2 || !e.route.every(vec)))
    )
      fail();
    ids.add(e.id);
  }
  for (const e of d.events)
    if (
      !e ||
      !key(e.track) ||
      !key(e.kind) ||
      !Number.isFinite(e.start) ||
      !Number.isFinite(e.end) ||
      e.end < e.start ||
      !ids.has(e.target) ||
      !record(e.data)
    )
      fail();
  if (d.mode !== undefined && !key(d.mode)) fail();
  checkMode(d);
  return d;
}

export class Editor {
  doc: Diagram;
  presenting = false;
  private undo: Diagram[] = [];
  private redo: Diagram[] = [];
  constructor(doc: Diagram) {
    this.doc = doc;
  }
  get canUndo() {
    return this.undo.length > 0;
  }
  get canRedo() {
    return this.redo.length > 0;
  }
  edit(change: (d: Diagram) => void) {
    if (this.presenting) return;
    const draft = structuredClone(this.doc);
    change(draft);
    checkMode(draft);
    this.undo.push(this.doc);
    if (this.undo.length > 50) this.undo.shift();
    this.doc = draft;
    this.redo = [];
  }
  step(direction: -1 | 1) {
    if (this.presenting) return;
    const [from, to] = direction < 0 ? [this.undo, this.redo] : [this.redo, this.undo];
    const next = from.pop();
    if (next) {
      to.push(this.doc);
      this.doc = next;
    }
  }
}
