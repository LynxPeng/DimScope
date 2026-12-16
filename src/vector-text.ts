import { Text, BatchedText } from 'troika-three-text';
import * as T from 'three';
import { type Face, type TextRun, fitLine, glyph, urls } from './fonts/layout';

// All labels and cards use a unit rectangle as their hit area. Avoid testing
// thousands of glyph triangles on each mouse move or dropping hits in spaces.
const hitPlane = new T.Mesh(new T.PlaneGeometry(), new T.MeshBasicMaterial({ side: T.DoubleSide }));
type PanelRun = Omit<TextRun, 'offset'> & { x: number; baseline: number; size: number; fill: string };

function sdfRun(run: PanelRun, width: number, height: number) {
  const label = new Text();
  label.font = urls[run.face];
  label.text = run.text;
  label.whiteSpace = 'nowrap';
  label.fontSize = run.size;
  label.color = run.fill;
  label.anchorX = 'left';
  label.anchorY = 'top-baseline';
  label.position.set(run.x / width - 0.5, 0.5 - run.baseline / height, 0.003);
  label.scale.set(1 / width, 1 / height, 1);
  label.gpuAccelerateSDF = true;
  return label;
}

// Troika batches all runs on one card into a single instanced draw.
class PanelText {
  readonly label: Text;
  readonly base: T.MeshBasicMaterial;
  readonly rows: Text[];
  state: 'pending' | 'ready' | 'failed' | 'disposed' = 'pending';
  constructor(
    runs: PanelRun[],
    width: number,
    height: number,
    material: T.MeshBasicMaterial,
    redraw?: () => void,
  ) {
    this.rows = runs.map((run) => sdfRun(run, width, height));
    const label = (this.label = this.rows.length === 1 ? this.rows[0] : new BatchedText());
    if (label instanceof BatchedText) for (const row of this.rows) label.addText(row);
    this.base = new T.MeshBasicMaterial({
      side: material.side,
      fog: material.fog,
      transparent: true,
      depthWrite: false,
    });
    label.material = this.base;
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
    if (!this.panel.runs.length) return;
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
      this.sdf = new PanelText(this.panel.runs, this.panel.width, this.panel.height, this.material, redraw);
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
  readonly runs: PanelRun[] = [];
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
    const { value, width, runs } = fitLine(text, face, size, maxWidth);
    if (!value.trim()) return;
    const left = x - (align === 'center' ? width / 2 : align === 'right' ? width : 0);
    for (const run of runs) {
      this.runs.push({ text: run.text, face: run.face, x: left + run.offset, baseline, size, fill });
    }
    this.maxSize = Math.max(this.maxSize, size);
  }
  private drawOutline({ text, x, baseline, size, fill, face }: PanelRun) {
    let pen = x;
    const color = new T.Color(fill);
    for (const char of text) {
      const g = glyph(char, face);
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
    for (const run of this.runs) this.drawOutline(run);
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
