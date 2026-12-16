import { OrthographicCamera, Vector2, Vector3 } from 'three';
import { primary } from './mouse';
import type { Shape, Vec } from './diagram.ts';

// Signs in the local X/Z plane. The top view places +X right and +Z down.
const directions = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
} as const;
type Grip = keyof typeof directions;
type Gesture = {
  pointer: number;
  node: Shape;
  grip: Grip;
  start: Vector2;
  diagonal: Vector2;
  preview?: Shape;
};

function scale(g: Gesture, delta: Vector2): Shape {
  // Project the drag onto the visible diagonal (or edge normal). This also
  // works after orbiting the camera, without dividing by a near-zero ray angle.
  const [sx, sz] = directions[g.grip];
  const [w, h, d] = g.node.size;
  const [x, y, z] = g.node.position;
  const factor = 1 + delta.dot(g.diagonal) / g.diagonal.lengthSq();
  const min = Math.min(1, Math.max(sx ? 0.5 / w : 0, sz ? 0.5 / d : 0));
  const max = Math.min(sx ? 100000 / w : Infinity, sz ? 100000 / d : Infinity);
  const ratio = Math.max(min, Math.min(max, factor));
  const size: Vec = [sx ? w * ratio : w, h, sz ? d * ratio : d];
  const position: Vec = [x + (sx * (size[0] - w)) / 2, y, z + (sz * (size[2] - d)) / 2];
  return { ...g.node, position, size };
}

export class ResizeHandles {
  private layer = document.createElement('div');
  private handles = new Map<Grip, HTMLButtonElement>();
  private node?: Shape;
  private gesture?: Gesture;
  private preview: (shape: Shape) => void;
  private commit: (shape: Shape) => void;
  private camera: OrthographicCamera;
  constructor(
    host: HTMLElement,
    camera: OrthographicCamera,
    preview: (shape: Shape) => void,
    commit: (shape: Shape) => void,
  ) {
    this.camera = camera;
    this.preview = preview;
    this.commit = commit;
    this.layer.className = 'resize-layer';
    host.append(this.layer);
    for (const grip of Object.keys(directions) as Grip[]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.dataset.grip = grip;
      button.title =
        grip.length === 2
          ? '等比调整框大小，保持字号'
          : grip === 'e' || grip === 'w'
            ? '拖动调整宽度'
            : '拖动调整纵深';
      button.oncontextmenu = e => e.preventDefault();
      button.onpointerdown = (e) => this.begin(e, grip, button);
      button.onpointermove = (e) => this.move(e);
      button.onpointerup = (e) => this.end(e);
      button.onlostpointercapture = button.onpointercancel = (e) => {
        if (e.pointerId === this.gesture?.pointer) this.cancel();
      };
      this.handles.set(grip, button);
      this.layer.append(button);
    }
    window.addEventListener('blur', this.cancel);
  }
  private project(node: Shape, sx: number, sz: number) {
    const [x, y, z] = node.position,
      [w, h, d] = node.size;
    const point = new Vector3(x + (sx * w) / 2, y + h / 2 + 0.012, z + (sz * d) / 2).project(this.camera);
    return new Vector2(
      ((point.x + 1) * this.layer.clientWidth) / 2,
      ((1 - point.y) * this.layer.clientHeight) / 2,
    );
  }
  show(node?: Shape) {
    this.node = node;
    this.layer.hidden = !node;
    this.update();
  }
  update() {
    const node = this.gesture?.preview ?? this.node;
    if (!node) return;
    const origin = this.project(node, 0, 0);
    const x = this.project(node, 1, 0).sub(origin),
      z = this.project(node, 0, 1).sub(origin);
    // In front/side views the corners project onto each other. Keep just
    // the two handles whose axis can still be manipulated on screen.
    const flat =
      Math.abs(x.cross(z)) <= Math.max(0.05 * x.length() * z.length(), 5 * Math.max(x.length(), z.length()));
    for (const [key, button] of this.handles) {
      const [sx, sz] = directions[key];
      const offset = x.clone().multiplyScalar(sx).addScaledVector(z, sz);
      const edgeOn = flat && (x.length() > z.length() ? !!sz : !!sx);
      button.hidden =
        this.gesture?.grip !== key &&
        (edgeOn ||
          offset.length() < 9 ||
          (!sx && x.length() < 17 && !flat) ||
          (!sz && z.length() < 17 && !flat));
      const point = offset.clone().add(origin);
      button.style.left = point.x + 'px';
      button.style.top = point.y + 'px';
      button.style.cursor = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][
        Math.round((offset.angle() * 4) / Math.PI) % 4
      ];
    }
  }
  private begin(e: PointerEvent, grip: Grip, button: HTMLButtonElement) {
    if (!this.node || this.gesture || !e.isPrimary || !primary(e)) return;
    const [sx, sz] = directions[grip];
    const diagonal = this.project(this.node, sx, sz).sub(this.project(this.node, -sx, -sz));
    if (diagonal.lengthSq() < 1) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    this.gesture = {
      pointer: e.pointerId,
      node: this.node,
      start: new Vector2(e.clientX, e.clientY),
      grip,
      diagonal,
    };
  }
  private move(e: PointerEvent) {
    const g = this.gesture;
    if (!g || e.pointerId !== g.pointer) return;
    const delta = new Vector2(e.clientX, e.clientY).sub(g.start);
    if (!g.preview && delta.length() < 2) return;
    g.preview = scale(g, delta);
    this.preview(g.preview);
  }
  private end(e: PointerEvent) {
    const g = this.gesture;
    if (!g || g.pointer !== e.pointerId) return;
    this.gesture = undefined;
    if (g.preview) this.commit(g.preview);
  }
  cancel = () => {
    const g = this.gesture;
    if (!g) return false;
    this.gesture = undefined;
    const button = this.handles.get(g.grip)!;
    if (button.hasPointerCapture(g.pointer)) button.releasePointerCapture(g.pointer);
    this.preview(g.node);
    return true;
  };
  dispose() {
    window.removeEventListener('blur', this.cancel);
    this.layer.remove();
  }
}
