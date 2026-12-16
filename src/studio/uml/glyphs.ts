import { changes, timeX } from './time';
import * as T from 'three';
import type { Shape } from '../diagram.ts';
import { VectorPanel } from '../../vector-text';
import { symbols } from './schema';

function waveform(panel: VectorPanel, node: Shape, span?: number) {
  const { width: w, height: h } = panel;
  const events = changes(node);
  const states = node.kind === 'binary' ? ['0', '1'] : [...new Set(events.map((e) => e.state))];
  const duration = span ?? Math.max(1, events.at(-1)?.time ?? 0) * 1.2;
  const x = (time: number) => timeX(w, time, duration);
  let previous = 0;
  for (const [i, e] of events.entries()) {
    const start = x(e.time),
      end = x(events[i + 1]?.time ?? duration);
    const y = h * (0.77 - (0.34 * Math.max(0, states.indexOf(e.state))) / Math.max(1, states.length - 1));
    if (i) panel.rect(start, Math.min(previous, y), 0.04, Math.abs(previous - y), node.color, 0.002);
    panel.rect(start, y, end - start, 0.04, node.color, 0.002);
    if (end - start > 0.1) panel.text(e.state, start + 0.05, y - 0.08, 0.2, '#153865', end - start - 0.1);
    panel.text(String(e.time), start, h - 0.1, 0.18, '#557395', end - start);
    previous = y;
  }
}

export function glyph(node: Shape, span?: number) {
  const type = symbols.get(node.kind)!.glyph;
  const [w, h, d] = node.size;
  const group = new T.Group();
  group.rotation.x = -Math.PI / 2;
  const ink = node.color,
    white = '#ffffff';
  function mesh(g: T.BufferGeometry, color = ink, x = 0, y = 0, z = 0) {
    const part = new T.Mesh(g, new T.MeshBasicMaterial({ color }));
    part.position.set(x, y, z);
    group.add(part);
    return part;
  }
  const box = (x: number, y: number, a: number, b: number) => mesh(new T.BoxGeometry(a, b, h), ink, x, y);
  const circle = (x: number, y: number, a: number, b: number, fill = ink, z = 0) =>
    mesh(new T.CylinderGeometry(1, 1, h, 48).rotateX(Math.PI / 2).scale(a, b, 1), fill, x, y, z);
  const line = (x: number, y: number, x2: number, y2: number) => {
    box((x + x2) / 2, (y + y2) / 2, Math.hypot(x2 - x, y2 - y), 0.055).rotation.z = Math.atan2(y2 - y, x2 - x);
  };
  if (type === 'start' || type === 'end') {
    circle(0, 0, w / 2, d / 2);
    if (type === 'end') {
      circle(0, 0, w * 0.43, d * 0.43, white, 0.006);
      circle(0, 0, w * 0.31, d * 0.31, ink, 0.012);
    }
    return group;
  }
  if (type === 'bar') {
    box(0, 0, w, d);
    return group;
  }
  const panel = new VectorPanel(w, d);
  const label = (s: string, y = d / 2 + 0.12, size = 0.34, width = w * 0.88) => {
    if (width > 0 && y < d) panel.text(s, w / 2, y, size, '#203957', width, 'bold', 'center');
  };
  if (type === 'actor') {
    const r = Math.min(w, d) * 0.13;
    circle(0, d * 0.36, r, r);
    circle(0, d * 0.36, r * 0.82, r * 0.82, white, 0.006);
    line(0, d * 0.36 - r, 0, -d * 0.09);
    line(-w * 0.31, d * 0.11, w * 0.31, d * 0.11);
    for (const s of [-1, 1]) line(0, -d * 0.09, s * w * 0.22, -d * 0.32);
    label(node.name, d * 0.96, 0.3);
  } else if (type === 'ellipse') {
    circle(0, 0, w / 2, d / 2);
    circle(0, 0, w * 0.485, d * 0.475, white, 0.006);
    label(node.name);
  } else if (type === 'diamond') {
    for (const inset of [false, true]) {
      const g = new T.BoxGeometry(1, 1, h).rotateZ(Math.PI / 4);
      const s = inset ? 0.92 : 1;
      mesh(g.scale((w * s) / Math.SQRT2, (d * s) / Math.SQRT2, 1), inset ? white : ink, 0, 0, inset ? 0.006 : 0);
    }
    label(node.name, d / 2 + 0.1, 0.28, w * 0.6);
  } else {
    const tab = type === 'package' || type === 'device' ? d * 0.18 : 0;
    const radius = type === 'rounded' ? Math.min(0.48, d * 0.25) : 0;
    if (type === 'package') box(-w * 0.28, d / 2 - tab / 2, w * 0.44, tab);
    if (type === 'device') {
      box(w * 0.04, tab / 2, w * 0.92, d - tab);
      line(-w / 2, d / 2 - tab, -w * 0.42, d / 2);
    }
    panel.rect(0, tab, w, d - tab, ink, 0, radius);
    const border = Math.min(0.05, w / 8, d / 8);
    panel.rect(
      border,
      tab + border,
      w - 2 * border,
      d - tab - 2 * border,
      type === 'note' ? '#fff6cf' : white,
      0.001,
      radius,
    );
    if (type === 'clock') {
      label(node.name, 0.4, 0.29);
      if (w > 1 && d > 1) waveform(panel, node, span);
    } else if (type === 'object' || node.data.body) {
      label(node.name, 0.48);
      panel.rect(w * 0.08, 0.58, w * 0.84, 0.026, ink, 0.002);
      String(node.data.attributes || node.data.body || '')
        .split('\n')
        .forEach((s, i) => {
          if (0.97 + i * 0.35 < d && w > 0.4) panel.text(s, 0.2, 0.97 + i * 0.35, 0.26, '#334765', w - 0.4);
        });
    } else {
      const tag = !['action', 'state', 'participant', 'note', 'port', 'package'].includes(node.kind);
      if (tag) label('«' + node.kind + '»', tab + (d - tab) * 0.35, 0.22);
      label(node.name, (d + tab) / 2 + (tag ? 0.29 : 0.12), type === 'port' ? 0.2 : 0.34);
    }
    if (type === 'component') {
      panel.rect(w * 0.8, d * 0.1, w * 0.14, d * 0.26, ink, 0.002);
      for (const y of [0.14, 0.25]) panel.rect(w * 0.76, d * y, w * 0.09, d * 0.07, ink, 0.003);
    }
  }
  const face = panel.worldMesh();
  face.position.z = h / 2 + 0.014;
  group.add(face);
  return group;
}
