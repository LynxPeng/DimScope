import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makeShape } from './diagram.ts';
import type { Shape, Vec } from './diagram.ts';

export const palette = ['#3175ee', '#00a8b4', '#7755de', '#e99531', '#e75880', '#299f72', '#647792', '#233750'];
export interface ShapeType {
  title: string;
  category: string;
  size: Vec;
  color: string;
  fields?: Record<string, string>;
  defaults?: Record<string, string>;
  draw: (shape: Shape) => T.Object3D;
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
export function texture(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return { ctx: canvas.getContext('2d')!, map };
}

export function caption(text: string, color = '#233950', background = true) {
  const width = Math.min(
    1280,
    Math.max(
      140,
      Array.from(text).reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 44 : 26), 50),
    ),
  );
  const { ctx, map } = texture(width, 74);
  if (background) {
    ctx.fillStyle = '#ffffffef';
    ctx.beginPath();
    ctx.roundRect(1, 1, width - 2, 72, 16);
    ctx.fill();
    ctx.strokeStyle = '#ced9e7';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 40px "Segoe UI","Microsoft YaHei",sans-serif';
  ctx.fillText(text, width / 2, 37, width - 28);
  const sprite = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthWrite: false }));
  sprite.scale.set(width / 110, 74 / 110, 1);
  sprite.renderOrder = 5;
  return sprite;
}
function card(n: Shape) {
  const [w, h, d] = n.size,
    body = block(w, h, d, n.color);
  const { ctx, map } = texture(768, 480);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 768, 480);
  ctx.fillStyle = n.color;
  ctx.fillRect(0, 0, 768, 100);
  ctx.font = 'bold 50px "Segoe UI","Microsoft YaHei"';
  ctx.fillStyle = '#fff';
  ctx.fillText(n.name, 26, 67, 712);
  ctx.fillStyle = '#273951';
  ctx.font = '36px Consolas,"Microsoft YaHei"';
  const contents = ['attributes', 'methods'].map((key) =>
    String(n.data[key] || '')
      .split('\n')
      .filter(Boolean),
  );
  let y = 116;
  for (const lines of contents) {
    ctx.fillStyle = '#d1dce9';
    ctx.fillRect(0, y - 16, 768, 3);
    ctx.fillStyle = '#273951';
    for (const line of lines) {
      if (y >= 410) {
        ctx.fillText('…', 24, 453);
        break;
      }
      ctx.fillText(line, 24, y + 30, 716);
      y += 46;
    }
    y += 20;
  }
  const face = new T.Mesh(new T.PlaneGeometry(w * 0.99, d * 0.99), new T.MeshBasicMaterial({ map }));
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
  draw: (n) => solid(new T.CylinderGeometry(0.5, 0.5, 1, 48).scale(...n.size), n.color),
});
registerShape('sphere', {
  title: '球体',
  category: basic,
  size: [2, 2, 2],
  color: palette[2],
  draw: (n) => solid(new T.SphereGeometry(0.5, 36, 24).scale(...n.size), n.color),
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
    const text = caption(n.name, n.color, false);
    text.scale.set(n.size[0], n.size[1], 1);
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

export const linkTypes = new Map([
  ['arrow', { title: '有向连接', arrow: true, dashed: false }],
  ['line', { title: '无向连接', arrow: false, dashed: false }],
  ['references', { title: '依赖', arrow: true, dashed: true }],
  ['inherits', { title: '继承', arrow: true, dashed: false }],
  ['implements', { title: '实现', arrow: true, dashed: true }],
]);
