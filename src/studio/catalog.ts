import { relations, symbols } from './uml/schema';
import { glyph } from './uml/glyphs';
import { fitLine } from '../fonts/layout';
import { VectorPanel } from '../vector-text';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makeShape } from './diagram.ts';
import { chartKinds, chartSize, defaults, titles } from './spatial/model';
import { drawChart } from './spatial/draw';
import type { Shape, Vec } from './diagram.ts';

export const palette = ['#3175ee', '#00a8b4', '#7755de', '#e99531', '#e75880', '#299f72', '#647792', '#233750'];
export interface ShapeType {
  title: string;
  category: string;
  size: Vec;
  color: string;
  fields?: Record<string, string>;
  defaults?: Record<string, string>;
  draw: (shape: Shape, span?: number, labels?: boolean) => T.Object3D;
  label?: boolean;
  resizePlane?: 'xz';
}
export const catalog = new Map<string, ShapeType>();
export function registerShape(key: string, type: ShapeType) {
  if (catalog.has(key)) throw Error('重复的图元类型 ' + key);
  catalog.set(key, type);
}
export function createShape(key: string, at: Vec, name?: string) {
  const def = catalog.get(key)!;
  const chart = chartKinds.find(k=>key==='spatial.'+k);
  if (chart) return makeShape(key, name ?? def.title, at, def.size, def.color, {chart:defaults(chart)});
  return makeShape(key, name ?? def.title, at, def.size, def.color, { ...def.defaults });
}
function solid(geometry: T.BufferGeometry, color: string) {
  return new T.Mesh(geometry, new T.MeshStandardMaterial({ color, roughness: 0.63 }));
}
function block(w: number, h: number, d: number, c: string) {
  return solid(new RoundedBoxGeometry(w, h, d, 2, Math.min(0.1, w * 0.045, h * 0.12, d * 0.05)), c);
}
function array(shape: Shape, count: number, isRack = false) {
  const [w, h, d] = shape.size,
    group = new T.Group();
  for (let i = 0; i < count; i++) {
    const y = ((i + 0.5) * h) / count - h / 2;
    const color = new T.Color(shape.color).lerp(new T.Color('#ffffff'), (i / count) * 0.26);
    const layer = block(w, (h / count) * 0.78, d, '#' + color.getHexString());
    layer.position.y = y;
    group.add(layer);
    if (isRack) {
      const panel = block(0.8 * w, (h / count) * 0.44, d * 0.04, '#192d50');
      panel.position.set(0, y, d * 0.5);
      group.add(panel);
      for (let j = 0; j < 3; j++) {
        const light = block(0.046 * w, (h / count) * 0.12, d * 0.02, j ? '#63baff' : '#57ffca');
        light.position.set((j * 0.083 - 0.31) * w, y, d * 0.528);
        group.add(light);
      }
    }
  }
  return group;
}
export function caption(text: string, color = '#233950') {
  const { width: ink, value } = fitLine(text, 'bold', 40, 1252);
  const width = Math.max(140, Math.ceil(ink) + 28);
  const panel = new VectorPanel(width, 74);
  panel.rect(0, 0, width, 74, '#ced9e7', 0, 16);
  panel.rect(2, 2, width - 4, 70, '#ffffff', 0.001, 14);
  panel.text(value, width / 2, 51, 40, color, 1252, 'bold', 'center');
  const label = panel.mesh({ transparent: true, depthWrite: false }, true);
  label.scale.set(width / 110, 74 / 110, 1);
  label.renderOrder = 5;
  return label;
}

// Dimensions are in diagram units. The frame controls the available width
// and number of visible rows, never the size of a glyph or a divider.
const umlStyle = {
  border: 0.025,
  inset: 0.2,
  header: 0.825,
  title: 0.4125,
  member: 0.297,
  row: 0.38,
  gap: 0.08,
  rule: 0.025,
};
function classFace(n: Shape) {
  const { border, inset, header, title, member, row, gap, rule } = umlStyle;
  const [w, , d] = n.size;
  const rim = Math.min(border, w / 4, d / 4);
  const width = w - 2 * rim,
    height = d - 2 * rim;
  const panel = new VectorPanel(width, height);
  const head = Math.min(header, height);
  const room = width - 2 * inset;
  panel.rect(0, 0, width, head, n.color);
  if (height > head) panel.rect(0, head, width, height - head, '#ffffff');
  if (head >= title * 1.12) panel.text(n.kind === 'uml' ? n.name : '«'+n.kind+'» '+n.name, inset, head / 2 + title * 0.36, title, '#ffffff', room, 'bold');
  const sections = ['attributes', 'methods'].map((key) =>
    String(n.data[key] || '')
      .split(/\r?\n/)
      .filter((line) => line.trim()),
  );
  let y = head;
  for (const [index, lines] of sections.entries()) {
    if (y + rule > height) break;
    panel.rect(0, y, width, rule, '#d1dce9', 0.001);
    y += gap;
    for (const [i, line] of lines.entries()) {
      if (y + row > height) return panel;
      const sameSection = i + 1 < lines.length;
      const hasMore = sameSection || !!sections[index + 1]?.length;
      const truncated = hasMore && y + 2 * row + (sameSection ? 0 : 2 * gap) > height;
      panel.text(truncated ? '…' : line, inset, y + member, member, '#273951', room, 'mono');
      if (truncated) return panel;
      y += row;
    }
    y += gap;
  }
  return panel;
}
function card(n: Shape) {
  const [w, h, d] = n.size;
  const body = block(w, h, d, n.color);
  const face = classFace(n).worldMesh();
  face.rotation.x = -Math.PI / 2;
  face.position.y = h / 2 + 0.012;
  body.add(face);
  return body;
}
const basic = '基本图形',
  tech = '架构组件';
registerShape('box', {
  title: '立方体',
  category: basic,
  size: [2.2, 2.2, 2.2],
  color: palette[0],
  draw: (n) => block(...n.size, n.color),
});
registerShape('cylinder', {
  title: '圆柱体',
  category: basic,
  size: [2.1, 2.6, 2.1],
  color: palette[1],
  draw: (n) => solid(new T.CylinderGeometry(0.5, 0.5, 1, 128).scale(...n.size), n.color),
});
registerShape('sphere', {
  title: '球体',
  category: basic,
  size: [2, 2, 2],
  color: palette[2],
  draw: (n) => solid(new T.SphereGeometry(0.5, 96, 64).scale(...n.size), n.color),
});
registerShape('plane', {
  title: '平面',
  category: basic,
  size: [4, 0.14, 3],
  color: '#94b6ea',
  draw: (n) => block(...n.size, n.color),
});
registerShape('text', {
  title: '文本',
  category: basic,
  size: [3, 0.9, 0.1],
  color: palette[7],
  label: false,
  draw: (n) => {
    const [width, height] = n.size;
    const panel = new VectorPanel(width, height);
    const size = 0.42;
    if (height >= size * 1.12)
      panel.text(n.name, width / 2, height / 2 + size * 0.36, size, n.color, width, 'bold', 'center');
    const text = panel.worldMesh({ transparent: true, depthWrite: false }, true);
    text.renderOrder = 5;
    return text;
  },
});
registerShape('uml', {
  title: 'UML 类',
  resizePlane: 'xz',
  category: tech,
  size: [6.4, 0.24, 4],
  color: palette[0],
  label: false,
  fields: { module: '所属模块', attributes: '属性（每行一个）', methods: '方法（每行一个）' },
  defaults: { attributes: '+ id: int', methods: '+ run()' },
  draw: card,
});
registerShape('tensor', {
  title: '张量',
  category: tech,
  size: [1.8, 3.5, 3.4],
  color: palette[1],
  fields: { dimensions: '张量维度' },
  defaults: { dimensions: '64 × 64 × 3' },
  draw: (n) => {
    const [w, h, d] = n.size,
      stack = array({ ...n, size: [h, w, d] }, 5);
    stack.rotation.z = -Math.PI / 2;
    return stack;
  },
});
registerShape('server', {
  title: '计算节点',
  category: tech,
  size: [3, 2.4, 2.2],
  color: palette[0],
  fields: { device: '设备型号', rank: '节点编号' },
  draw: (n) => array(n, 3, true),
});
registerShape('switch', {
  title: '交换机',
  category: tech,
  size: [3.4, 0.75, 1.8],
  color: palette[2],
  draw: (n) => array(n, 1, true),
});

for (const type of chartKinds) {
  registerShape('spatial.'+type, {
    title: titles[type], category:'多维计算', size:chartSize(defaults(type)), color:'#226bd4',
    label:false, draw:(n,_span,labels)=>drawChart(n,labels),
  });
}
registerShape('space', {
  title:'空间容器', category:'多维计算', size:[10,6,8], color:'#3a78c7',
  draw(n) {
    if(n.data.folded===true) return array(n,3);
    const group = new T.Group();
    const box = new T.BoxGeometry(...n.size);
    group.add(new T.LineSegments(new T.EdgesGeometry(box),new T.LineBasicMaterial({color:n.color})));
    box.dispose();
    const base = new T.Mesh(new T.BoxGeometry(n.size[0],.055,n.size[2]),
      new T.MeshBasicMaterial({color:n.color,transparent:true,opacity:.11,depthWrite:false}));
    base.position.y = -n.size[1]/2;
    base.raycast=()=>{};
    group.add(base);
    return group;
  },
});

for (const [key,def] of symbols) {
  if (key === 'uml') continue;
  registerShape(key, {
    title:def.title, category:'UML 图元', size:def.size, fields:def.fields,
    color: palette[0], label:false, resizePlane:'xz', draw:def.glyph === 'class' ? card : glyph,
  });
}

export const linkTypes = new Map([...relations].map(([key,[title,token]]) => [key,{
  title, arrow: token.includes('>'), dashed: token.startsWith('.') || key === 'reply',
}]));
