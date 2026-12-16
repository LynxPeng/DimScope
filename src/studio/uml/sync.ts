import { makeShape, parseDiagram, uid, type Diagram, type Link, type Shape, type Vec } from '../diagram.ts';
import { modeOf, symbols } from './schema.ts';
import { names, readPlantUml, type Declaration } from './text.ts';

function newNode(node: Declaration) {
  const def = symbols.get(node.kind)!;
  const size: Vec = [...def.size];
  if (node.kind === 'uml') size[1] = 0.24;
  const lines = Object.values(node.fields).flatMap((s) => s.split('\n'));
  if (def.glyph === 'class' || def.glyph === 'object') {
    size[2] = Math.max(size[2], 1.45 + 0.38 * lines.length);
    size[0] = Math.min(
      24,
      Math.max(
        size[0],
        node.name.length * 0.4 + 0.8,
        lines.reduce((max, line) => Math.max(max, line.length * 0.23 + 0.6), 0),
      ),
    );
  }
  return makeShape(node.kind, node.name, [0, 0, 0], size, '#3175ee');
}

// Keep the XZ footprints clear even for users working in the overhead view.
export function place(node: Shape, placed: Shape[], column: boolean, anchor?: Shape, sign = 1) {
  const [x, y, z] = anchor?.position ?? [0, 0, 0];
  const dx = (node.size[0] + (anchor?.size[0] ?? node.size[0])) / 2 + 3.4;
  const dz = (node.size[2] + (anchor?.size[2] ?? node.size[2])) / 2 + 1.6;
  const test = (u: number, v: number) => {
    const px = x + dx * (column ? v : u * sign);
    const pz = z + dz * (column ? u * sign : v);
    if (
      Math.abs(px) > 100000 ||
      Math.abs(pz) > 100000 ||
      placed.some(
        (other) =>
          Math.abs(px - other.position[0]) < (node.size[0] + other.size[0]) / 2 + 0.7 &&
          Math.abs(pz - other.position[2]) < (node.size[2] + other.size[2]) / 2 + 0.7,
      )
    )
      return false;
    node.position = [px, y, pz];
    return true;
  };
  if (!anchor && test(0, 0)) return;
  for (let r = 1; r <= placed.length + 10; r++) {
    if (test(r, 0) || test(-r, 0)) return;
    for (let offset = 1; offset <= r; offset++) {
      if (test(r, offset) || test(r, -offset) || test(-r, offset) || test(-r, -offset)) return;
    }
    for (let u = 1 - r; u < r; u++) if (test(u, r) || test(u, -r)) return;
  }
  throw Error('节点超出画布范围，请先移动已有节点。');
}

function arrange(doc: Diagram, added: Set<string>) {
  const mode = modeOf(doc)!;
  const placed = doc.shapes.filter((n) => !added.has(n.id));
  const pending = new Map(doc.shapes.filter((n) => added.has(n.id)).map((n) => [n.id, n]));
  const neighbors = new Map<string, [string, number][]>();
  for (const node of doc.shapes) neighbors.set(node.id, []);
  for (const e of doc.links) {
    neighbors.get(e.from)!.push([e.to, 1]);
    neighbors.get(e.to)!.push([e.from, -1]);
  }
  const ordered = doc.mode === 'sequence' || doc.mode === 'timing';
  function put(node: Shape, anchor?: Shape, sign = 1) {
    place(node, placed, mode.direction === 'column', anchor, sign);
    placed.push(node);
    pending.delete(node.id);
  }
  let cursor = 0;
  while (pending.size) {
    if (ordered || cursor === placed.length) {
      const first = pending.values().next().value!;
      put(first, ordered ? placed.at(-1) : placed[0]);
      if (ordered) continue;
    }
    const anchor = placed[cursor++];
    for (const [id, sign] of neighbors.get(anchor.id)!) {
      const node = pending.get(id);
      if (node) put(node, anchor, sign);
    }
  }
}

export function applyPlantUml(original: Diagram, source: string) {
  const { nodes, edges, title } = readPlantUml(original, source);
  const doc = structuredClone(original);
  const old = names(doc);
  const added = new Set<string>();
  const byAlias = new Map<string, Shape>();
  const remaining = new Set(doc.shapes);
  const unmatched = new Map<string, Shape[]>();
  for (const [alias, n] of old) {
    if (nodes.has(alias)) continue;
    if (!unmatched.has(n.name)) unmatched.set(n.name, []);
    unmatched.get(n.name)!.push(n);
  }
  doc.title = title;
  for (const entry of nodes.values()) {
    const { alias, name, kind, fields } = entry;
    const existing = old.get(alias) ?? unmatched.get(name)?.shift();
    const node = existing ?? newNode(entry);
    if (!existing) added.add(node.id);
    remaining.delete(node);
    node.name = name;
    node.kind = kind;
    for (const key of ['attributes', 'methods', 'body', 'changes', 'module']) {
      if (!(key in fields) && node.data[key] !== undefined) node.data[key] = '';
    }
    Object.assign(node.data, fields, { umlAlias: alias });
    byAlias.set(alias, node);
  }
  doc.shapes = [...byAlias.values()];
  const oldLinks = new Set(doc.links);
  const pairs = new Map<string, Link[]>();
  for (const link of oldLinks) {
    const key = JSON.stringify([link.from, link.to]);
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key)!.push(link);
  }
  const pending = edges.map((e) => {
    const from = byAlias.get(e.from)!.id,
      to = byAlias.get(e.to)!.id;
    const candidates = pairs.get(JSON.stringify([from, to])) ?? [];
    // Match unchanged messages first, including when another is inserted before them.
    const exact = candidates.find((l) => oldLinks.has(l) && l.kind === e.kind && l.name === e.name);
    if (exact) oldLinks.delete(exact);
    return { e, from, to, candidates, exact };
  });
  doc.links = pending.map(({ e, from, to, candidates, exact }) => {
    const prior =
      exact ??
      candidates.find((l) => oldLinks.has(l) && l.kind === e.kind) ??
      candidates.find((l) => oldLinks.has(l));
    const link: Link = prior ?? { id: uid(), from, to, name: '', kind: e.kind, color: '#4876c5', data: {} };
    oldLinks.delete(link);
    link.name = e.name;
    link.kind = e.kind;
    if (e.sent !== undefined) {
      link.data.sent = e.sent;
      link.data.received = e.received;
    } else {
      delete link.data.sent;
      delete link.data.received;
    }
    if (e.source) link.data.sourceMultiplicity = e.source;
    else delete link.data.sourceMultiplicity;
    if (e.target) link.data.targetMultiplicity = e.target;
    else delete link.data.targetMultiplicity;
    return link;
  });
  const deleted = new Set([...remaining, ...oldLinks].map((v) => v.id));
  doc.events = doc.events.filter((event) => !deleted.has(event.target));
  arrange(doc, added);
  return { doc: parseDiagram(JSON.stringify(doc)), added, removed: remaining.size, removedLinks: oldLinks.size };
}
