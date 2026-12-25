import { checkMode, modeOf } from './uml/schema.ts';
import { checkChart } from './spatial/model.ts';
export type Vec = [number, number, number];
export type CameraPose = { direction: Vec; target: Vec; zoom: number };
export type Data = Record<string, unknown>;
type Entity = { id: string; kind: string; name: string; color: string; data: Data };
export type Shape = Entity & {
  spaceId?: string;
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
  doc.shapes = doc.shapes.filter((n) => !selected.has(n.id));
  for (const n of doc.shapes) if (n.spaceId && selected.has(n.spaceId)) delete n.spaceId;
  doc.links = doc.links.filter((e) => !selected.has(e.id) && !selected.has(e.from) && !selected.has(e.to));
  const ids = new Set([...doc.shapes, ...doc.links].map((n) => n.id));
  doc.events = doc.events.filter((e) => ids.has(e.target));
}
export function translate([x, y, z]: Vec, [dx, dy, dz]: Vec): Vec {
  return [x + dx, y + dy, z + dz];
}

export function descendants(doc: Diagram, selection: ReadonlySet<string>) {
  const ids = new Set(selection);
  const children = new Map<string, string[]>();
  for (const n of doc.shapes)
    if (n.spaceId) {
      if (!children.has(n.spaceId)) children.set(n.spaceId, []);
      children.get(n.spaceId)!.push(n.id);
    }
  for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child);
  return ids;
}
export function wrapSpace(doc: Diagram, selection: ReadonlySet<string>) {
  const nodes = doc.shapes.filter((n) => selection.has(n.id));
  if (!nodes.length || nodes.some((n) => n.spaceId !== nodes[0].spaceId))
    throw Error('请选择同一层中的图形，再创建空间。');
  const axes = [0, 1, 2];
  const min = axes.map((i) => Math.min(...nodes.map((n) => n.position[i] - n.size[i] / 2)));
  const max = axes.map((i) => Math.max(...nodes.map((n) => n.position[i] + n.size[i] / 2)));
  const space = makeShape(
    'space',
    '空间 ' + (1 + doc.shapes.filter((n) => n.kind === 'space').length),
    axes.map((i) => (min[i] + max[i]) / 2) as Vec,
    axes.map((i) => max[i] - min[i] + 2) as Vec,
    '#3a78c7',
  );
  if (space.size.some((x) => x > 100000)) throw Error('空间尺寸超出范围。');
  if (nodes[0].spaceId) space.spaceId = nodes[0].spaceId;
  for (const n of nodes) n.spaceId = space.id;
  doc.shapes.push(space);
  return space;
}
export function unwrapSpace(doc: Diagram, space: Shape) {
  if (space.kind !== 'space') return;
  for (const n of doc.shapes)
    if (n.spaceId === space.id) {
      if (space.spaceId) n.spaceId = space.spaceId;
      else delete n.spaceId;
    }
  remove(doc, space.id);
}
// A folded container proxies its children's external connections only in the
// display projection. Exported ports, routes and event targets stay intact.
export function visibleSpaces(doc: Diagram): Diagram {
  if (!doc.shapes.some((n) => n.kind === 'space' && n.data.folded === true)) return doc;
  const byId = new Map(doc.shapes.map((n) => [n.id, n]));
  const proxy = new Map<string, string>();
  for (const n of doc.shapes) {
    let parent = n.spaceId;
    while (parent) {
      const p = byId.get(parent);
      if (p?.data.folded === true) proxy.set(n.id, parent);
      parent = p?.spaceId;
    }
  }
  const shapes = doc.shapes
    .filter((n) => !proxy.has(n.id))
    .map((n) => (n.kind === 'space' && n.data.folded === true ? { ...n, size: [4, 2, 3] as Vec } : n));
  const links = doc.links.flatMap((e) => {
    const from = proxy.get(e.from) ?? e.from,
      to = proxy.get(e.to) ?? e.to;
    if (from === e.from && to === e.to) return [e];
    return from === to ? [] : [{ ...e, from, to, fromPort: undefined, toPort: undefined, route: undefined }];
  });
  return { ...doc, shapes, links };
}
export function duplicateSpace(doc: Diagram, space: Shape) {
  const group = descendants(doc, new Set([space.id]));
  const ids = new Map<string, string>(Array.from(group, (id) => [id, uid()]));
  const nodes = structuredClone(doc.shapes.filter((n) => group.has(n.id)));
  for (const n of nodes) {
    if (n.id === space.id) n.name += ' 副本';
    n.id = ids.get(n.id)!;
    if (n.spaceId) n.spaceId = ids.get(n.spaceId) ?? n.spaceId;
    delete n.data.umlAlias;
    doc.shapes.push(n);
  }
  for (const e of doc.links.slice())
    if (group.has(e.from) && group.has(e.to)) {
      const copy = structuredClone(e);
      copy.id = uid();
      ids.set(e.id, copy.id);
      copy.from = ids.get(e.from)!;
      copy.to = ids.get(e.to)!;
      doc.links.push(copy);
    }
  for (const e of doc.events.slice())
    if (ids.has(e.target)) doc.events.push({ ...structuredClone(e), target: ids.get(e.target)! });
  const id = ids.get(space.id)!;
  moveShapes(doc, new Set([id]), [space.size[0] + 1, 0, 0]);
  return id;
}
export function moveShapes(doc: Diagram, selection: ReadonlySet<string>, delta: Vec) {
  const ids = descendants(doc, selection);
  for (const node of doc.shapes) if (ids.has(node.id)) node.position = translate(node.position, delta);
  for (const link of doc.links) {
    const from = ids.has(link.from),
      to = ids.has(link.to);
    if (from && to && link.route) link.route = link.route.map((p) => translate(p, delta));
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
    checkChart(n);
    ids.add(n.id);
    const local = new Set<string>();
    for (const p of n.ports) {
      if (!p || !key(p.id) || local.has(p.id) || !vec(p.position)) fail();
      local.add(p.id);
    }
    ports.set(n.id, local);
  }
  const spaces = new Map(d.shapes.filter((n) => n.kind === 'space').map((n) => [n.id, n]));
  const checked = new Set<string>();
  for (const n of d.shapes) {
    let parent = n.spaceId;
    const path = new Set<string>();
    while (parent !== undefined && !checked.has(parent)) {
      if (!spaces.has(parent) || path.has(parent)) fail();
      path.add(parent);
      parent = spaces.get(parent)!.spaceId;
    }
    for (const id of path) checked.add(id);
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
