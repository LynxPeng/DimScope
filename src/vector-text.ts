import { Text, BatchedText, configureTextBuilder } from 'troika-three-text';
import * as T from 'three';
import { type Font } from 'three/examples/jsm/libs/opentype.module.js';
import normal from './fonts/DimScopeSansSC-Regular.woff?url';
import bold from './fonts/DimScopeSansSC-Bold.woff?url';
import mono from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff?url';
import math from '@fontsource/noto-sans-math/files/noto-sans-math-latin-400-normal.woff?url';

type Face = 'normal' | 'bold' | 'mono';
let fonts: Record<Face | 'math', Font>;

export async function loadFonts() {
  const { default: opentype } = await import('three/examples/jsm/libs/opentype.module.js');
  const [regular, title, code, symbols] = await Promise.all(
    [normal, bold, mono, math].map(async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw Error('缺少内置字体');
      return opentype.parse(await res.arrayBuffer());
    }),
  );
  configureTextBuilder({ defaultFontURL: normal, unicodeFontsURL: new URL('/fonts/', location.href).href });
  fonts = { normal: regular, bold: title, mono: code, math: symbols };
}

type Glyph = { advance: number; positions: Float32Array; indices: Uint16Array };
const cache = new Map<string, Glyph>();
function glyph(char: string, face: Face): Glyph {
  const key = face + char;
  const hit = cache.get(key);
  if (hit) return hit;
  const found = faceFor(char, face);
  const font = fonts[found ?? 'math'];
  const g = font.charToGlyph(found ? char : '□');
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
type Line = {
  text: string;
  x: number;
  baseline: number;
  size: number;
  fill: string;
  face: Face;
  align: 'left' | 'center' | 'right';
};
const urls = { normal, bold, mono, math };
function faceFor(ch: string, preferred: Face) {
  if (fonts[preferred].charToGlyphIndex(ch)) return preferred;
  if (fonts.normal.charToGlyphIndex(ch)) return 'normal';
  if (fonts.math.charToGlyphIndex(ch)) return 'math';
}

// Use advances, not glyph meshes, to lay out a line. Both renderers get the
// same string and the same font size, even when the frame is too narrow.
function advance(ch: string, face: Face) {
  const found = faceFor(ch, face);
  const font = fonts[found ?? 'math'];
  return font.charToGlyph(found ? ch : '□').advanceWidth / font.unitsPerEm;
}

export function fitLine(text: string, face: Face, size: number, maxWidth: number) {
  const letters: string[] = [];
  let width = 0;
  for (const raw of text) {
    const ch = /\s/.test(raw) ? ' ' : raw;
    const step = advance(ch, face) * size;
    if (width + step > maxWidth || letters.length === 256) {
      const dots = advance('…', face) * size;
      if (dots > maxWidth) return { value: '', width: 0 };
      while (letters.length && width + dots > maxWidth) width -= advance(letters.pop()!, face) * size;
      letters.push('…');
      width += dots;
      break;
    }
    letters.push(ch);
    width += step;
  }
  return { value: letters.join(''), width };
}

// Keep fallback runs local, including in a packaged app without a network.
function sdfLine(line: Line, width: number, height: number) {
  const label = new Text();
  let previous: string | undefined;
  const styles: Record<number, { font: string }> = {};
  let value = '';
  for (const ch of line.text) {
    const face = faceFor(ch, line.face);
    const url = urls[face ?? 'math'];
    if (url !== previous) styles[value.length] = { font: url };
    previous = url;
    value += face ? ch : '□';
  }
  label.font = urls[line.face];
  label.text = value;
  label.styleRanges = styles;
  label.whiteSpace = 'nowrap';
  label.fontSize = line.size;
  label.color = line.fill;
  label.anchorX = line.align;
  label.anchorY = 'top-baseline';
  label.position.set(line.x / width - 0.5, 0.5 - line.baseline / height, 0.003);
  label.scale.set(1 / width, 1 / height, 1);
  label.gpuAccelerateSDF = true;
  return label;
}

// Troika batches all lines on one card into a single instanced draw.
class PanelText {
  readonly label: Text;
  readonly base: T.MeshBasicMaterial;
  readonly rows: Text[];
  state: 'pending' | 'ready' | 'failed' | 'disposed' = 'pending';
  constructor(
    lines: Line[],
    width: number,
    height: number,
    material: T.MeshBasicMaterial,
    redraw?: () => void,
  ) {
    this.rows = lines.map((line) => sdfLine(line, width, height));
    const label = (this.label = this.rows.length === 1 ? this.rows[0] : new BatchedText());
    if (label instanceof BatchedText) for (const row of this.rows) label.addText(row);
    this.base = new T.MeshBasicMaterial({
      side: material.side,
      fog: material.fog,
      transparent: true,
      depthWrite: false,
    });
    label.material = this.base;
    // Font runs also enable per-glyph colors in Troika 0.54. BatchedText
    // supplies one color per member instead, with no glyph color attribute.
    const prepare = label.onBeforeRender.bind(label);
    label.onBeforeRender = (...args) => {
      prepare(...args);
      const mat = args[4] as T.Material & { uniforms?: { uTroikaUseGlyphColors?: { value: boolean } } };
      if (mat.uniforms?.uTroikaUseGlyphColors) mat.uniforms.uTroikaUseGlyphColors.value = false;
    };
    label.raycast = () => {};
    label.sync((error) => {
      if (this.state === 'disposed') return;
      if (error) {
        console.warn('文字排版失败，改用字形轮廓', error);
        this.state = 'failed';
      } else {
        this.state = 'ready';
      }
      redraw?.();
    });
  }
  dispose() {
    this.state = 'disposed';
    this.label.removeFromParent();
    if (this.label instanceof BatchedText)
      for (const row of this.rows) {
        this.label.removeText(row);
        row.dispose();
      }
    this.label.dispose();
    this.base.dispose();
  }
}

const cameraRotation = new T.Quaternion();
const point = new T.Vector3();
export class VectorMesh extends T.Mesh<T.BufferGeometry, T.MeshBasicMaterial> {
  private sdf?: PanelText;
  private outline?: T.BufferGeometry;
  private readonly background: T.BufferGeometry;
  private close = false;
  // The synchronous preview never queues Troika worker jobs for transient sizes.
  resizing = false;

  constructor(
    geometry: T.BufferGeometry,
    material: T.MeshBasicMaterial,
    private panel: VectorPanel,
    private billboard: boolean,
  ) {
    super(geometry, material);
    this.background = geometry;
  }
  prepare(camera: T.Camera, pixels: number, exact: boolean, redraw?: () => void) {
    if (this.billboard) {
      this.parent!.getWorldQuaternion(cameraRotation).invert();
      this.quaternion.copy(cameraRotation).multiply(camera.quaternion);
      this.updateMatrixWorld();
    }
    if (!this.panel.lines.length) return;
    const depth =
      camera instanceof T.PerspectiveCamera
        ? Math.max(
            0.001,
            -point.setFromMatrixPosition(this.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z,
          )
        : 1;
    const scale = point.setFromMatrixScale(this.matrixWorld);
    const em =
      (pixels * this.panel.maxSize * Math.max(scale.x / this.panel.width, scale.y / this.panel.height)) / depth;
    // Hysteresis prevents repeated mode changes at the zoom boundary.
    this.close = em > (this.close ? 80 : 104);
    exact ||= this.resizing;
    if (!exact && !this.close && !this.sdf) {
      this.sdf = new PanelText(this.panel.lines, this.panel.width, this.panel.height, this.material, redraw);
    }
    const outline =
      exact || this.close || this.sdf?.state === 'failed' || (this.sdf?.state === 'pending' && !!this.outline);
    this.geometry = outline ? (this.outline ??= this.panel.outlines()) : this.background;
    if (!outline && this.outline) {
      this.outline.dispose();
      this.outline = undefined;
    }
    if (this.sdf?.state === 'ready') {
      const label = this.sdf.label;
      if (!label.parent) {
        this.add(label);
        label.updateMatrixWorld();
      }
      label.visible = !outline;
      label.renderOrder = this.renderOrder + 0.01;
      label.material.opacity = this.material.opacity;
    }
  }
  disposeText() {
    this.sdf?.dispose();
    this.outline?.dispose();
    this.geometry = this.background;
  }
  raycast(ray: T.Raycaster, hits: T.Intersection[]) {
    hitPlane.matrixWorld.copy(this.matrixWorld);
    const offset = hits.length;
    hitPlane.raycast(ray, hits);
    for (let i = offset; i < hits.length; i++) hits[i].object = this;
  }
}

// Run after Three updates the world matrices, before it collects the draw list.
export function installPanelText(scene: T.Scene, redraw?: () => void) {
  const view = new T.Matrix4(),
    frustum = new T.Frustum();
  let exact = false;
  scene.onBeforeRender = (renderer, _scene, camera) => {
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const pixels = (renderer.domElement.height * camera.projectionMatrix.elements[5]) / 2;
    scene.traverseVisible((obj) => {
      if (obj instanceof VectorMesh && frustum.intersectsObject(obj))
        obj.prepare(camera, pixels, exact, redraw);
    });
  };
  // Images must also contain labels that haven't finished worker layout yet.
  return (render: () => void) => {
    exact = true;
    try {
      render();
    } finally {
      exact = false;
    }
  };
}

export class VectorPanel {
  readonly lines: Line[] = [];
  maxSize = 0;
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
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
    const { value } = fitLine(text, face, size, maxWidth);
    if (!value.trim()) return;
    this.lines.push({ text: value, x, baseline, size, fill, face, align });
    this.maxSize = Math.max(this.maxSize, size);
  }
  private drawOutline({ text, x, baseline, size, fill, face, align }: Line) {
    const glyphs = Array.from(text, (ch) => glyph(ch, face));
    const width = glyphs.reduce((sum, g) => sum + g.advance, 0);
    if (!width) return;
    let pen = x - (align === 'center' ? 0.5 : align === 'right' ? 1 : 0) * size * width;
    const color = new T.Color(fill);
    for (const g of glyphs) {
      const start = this.positions.length / 3;
      for (let i = 0; i < g.positions.length; i += 2)
        this.point(pen + g.positions[i] * size, baseline - g.positions[i + 1] * size, color, 0.003);
      for (const i of g.indices) this.indices.push(start + i);
      pen += g.advance * size;
    }
  }
  outlines() {
    const start = this.positions.length,
      index = this.indices.length;
    for (const line of this.lines) this.drawOutline(line);
    const geometry = this.geometry();
    this.positions.length = this.colors.length = start;
    this.indices.length = index;
    return geometry;
  }
  private geometry() {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.boundingBox = new T.Box3(new T.Vector3(-0.5, -0.5, 0), new T.Vector3(0.5, 0.5, 0.003));
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new T.Sphere());
    return geometry;
  }
  // In a resizable frame, one unit of type stays one world unit on both axes.
  worldMesh(options: T.MeshBasicMaterialParameters = {}, billboard = false) {
    const mesh = this.mesh(options, billboard);
    mesh.scale.set(this.width, this.height, 1);
    return mesh;
  }
  mesh(options: T.MeshBasicMaterialParameters = {}, billboard = false) {
    return new VectorMesh(
      this.geometry(),
      new T.MeshBasicMaterial({ ...options, vertexColors: true }),
      this,
      billboard,
    );
  }
}
