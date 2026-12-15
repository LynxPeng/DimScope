import * as T from 'three';
import opentype, { type Font } from 'three/examples/jsm/libs/opentype.module.js';
import normal from '@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff?url';
import bold from '@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-700-normal.woff?url';
import mono from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff?url';
import math from '@fontsource/noto-sans-math/files/noto-sans-math-latin-400-normal.woff?url';

type Face = 'normal' | 'bold' | 'mono';
let fonts: Record<Face | 'math', Font>;

export async function loadFonts() {
  const [regular, title, code, symbols] = await Promise.all(
    [normal, bold, mono, math].map(async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw Error('缺少内置字体');
      return opentype.parse(await res.arrayBuffer());
    }),
  );
  fonts = { normal: regular, bold: title, mono: code, math: symbols };
}

type Glyph = { advance: number; positions: Float32Array; indices: Uint16Array };
const cache = new Map<string, Glyph>();
function glyph(char: string, face: Face): Glyph {
  const key = face + char;
  const hit = cache.get(key);
  if (hit) return hit;
  const font = [fonts[face], fonts.normal, fonts.math].find((f) => f.charToGlyphIndex(char)) ?? fonts.normal;
  const g = font.charToGlyph(char);
  const path = new T.ShapePath();
  // Use the original Y-up TrueType contours. The winding of counters (O, 田)
  // is opposite to that of the surrounding strokes.
  for (const cmd of g.path.commands) {
    switch (cmd.type) {
      case 'M':
        path.moveTo(cmd.x, cmd.y);
        break;
      case 'L':
        path.lineTo(cmd.x, cmd.y);
        break;
      case 'Q':
        path.quadraticCurveTo(cmd.x1, cmd.y1, cmd.x, cmd.y);
        break;
      case 'Z':
        path.currentPath?.closePath();
        break;
    }
  }
  const geometry = new T.ShapeGeometry(path.toShapes(false), 8);
  const pos = geometry.getAttribute('position');
  const positions = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    positions[2 * i] = pos.getX(i) / font.unitsPerEm;
    positions[2 * i + 1] = pos.getY(i) / font.unitsPerEm;
  }
  const outline = {
    advance: g.advanceWidth / font.unitsPerEm,
    positions,
    indices: new Uint16Array(geometry.index!.array),
  };
  geometry.dispose();
  if (cache.size >= 4096) cache.delete(cache.keys().next().value!);
  cache.set(key, outline);
  return outline;
}

// All labels and cards use a unit rectangle as their hit area. Avoid testing
// thousands of glyph triangles on each mouse move or dropping hits in spaces.
const hitPlane = new T.Mesh(new T.PlaneGeometry(), new T.MeshBasicMaterial({ side: T.DoubleSide }));
export class VectorMesh extends T.Mesh<T.BufferGeometry, T.MeshBasicMaterial> {
  raycast(ray: T.Raycaster, hits: T.Intersection[]) {
    hitPlane.matrixWorld.copy(this.matrixWorld);
    const offset = hits.length;
    hitPlane.raycast(ray, hits);
    for (let i = offset; i < hits.length; i++) hits[i].object = this;
  }
}

// The layout dimensions are logical units, independent of screen resolution.
// Emit one indexed mesh per panel. No canvas, texture atlas or per-letter draw calls.
export class VectorPanel {
  private width: number;
  private height: number;
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  private point(x: number, y: number, color: T.Color, z: number) {
    this.positions.push(x / this.width - 0.5, 0.5 - y / this.height, z);
    this.colors.push(color.r, color.g, color.b);
  }
  rect(x: number, y: number, w: number, h: number, fill: string, z = 0, radius = 0) {
    const c = new T.Color(fill),
      base = this.positions.length / 3;
    const r = Math.min(radius, w / 2, h / 2);
    if (!r) {
      this.point(x, y, c, z);
      this.point(x, y + h, c, z);
      this.point(x + w, y + h, c, z);
      this.point(x + w, y, c, z);
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      return;
    }
    this.point(x + w / 2, y + h / 2, c, z);
    const centers = [
      [x + w - r, y + r],
      [x + r, y + r],
      [x + r, y + h - r],
      [x + w - r, y + h - r],
    ];
    centers.forEach(([cx, cy], k) => {
      for (let i = 0; i <= 8; i++) {
        const angle = ((k + i / 8) * Math.PI) / 2;
        this.point(cx + r * Math.cos(angle), cy - r * Math.sin(angle), c, z);
        const end = this.positions.length / 3 - 1;
        if (end > base + 1) this.indices.push(base, end - 1, end);
      }
    });
    this.indices.push(base, this.positions.length / 3 - 1, base + 1);
  }
  text(
    text: string,
    x: number,
    baseline: number,
    size: number,
    fill: string,
    maxWidth: number,
    face: Face = 'normal',
    align: 'left' | 'center' | 'right' = 'left',
  ) {
    // Bound geometry for one visible line. The original document stays intact.
    const glyphs: Glyph[] = [];
    for (const ch of text) {
      if (glyphs.length === 256) {
        glyphs.push(glyph('…', face));
        break;
      }
      glyphs.push(glyph(/\s/.test(ch) ? ' ' : ch, face));
    }
    const width = glyphs.reduce((sum, g) => sum + g.advance, 0);
    if (!width) return;
    const scale = Math.min(size, maxWidth / width);
    let pen = x - (align === 'center' ? 0.5 : align === 'right' ? 1 : 0) * scale * width;
    const color = new T.Color(fill);
    for (const g of glyphs) {
      const start = this.positions.length / 3;
      for (let i = 0; i < g.positions.length; i += 2)
        this.point(pen + g.positions[i] * scale, baseline - g.positions[i + 1] * size, color, 0.003);
      for (const i of g.indices) this.indices.push(start + i);
      pen += g.advance * scale;
    }
  }
  mesh(options: T.MeshBasicMaterialParameters = {}, billboard = false) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.boundingBox = new T.Box3(new T.Vector3(-0.5, -0.5, 0), new T.Vector3(0.5, 0.5, 0.003));
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new T.Sphere());
    const mesh = new VectorMesh(geometry, new T.MeshBasicMaterial({ ...options, vertexColors: true }));
    if (billboard) {
      const q = new T.Quaternion();
      mesh.onBeforeRender = (_renderer, _scene, camera) => {
        mesh.parent!.getWorldQuaternion(q).invert();
        mesh.quaternion.copy(q).multiply(camera.quaternion);
        mesh.updateMatrixWorld();
      };
    }
    return mesh;
  }
}
