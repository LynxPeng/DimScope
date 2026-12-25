import * as T from 'three';
import type { Shape } from './diagram';
import { catalog } from './catalog';

// Like nodes, the arrows and their grab radius use diagram units.
const LENGTH = 1.08, HEAD_RADIUS = 0.12, GAP = 0.15;
function arrow() {
  const profile = [[0, 0], [0.0375, 0], [0.0375, 0.78], [HEAD_RADIUS, 0.78], [HEAD_RADIUS, 0.7875], [0, LENGTH]];
  const geometry = new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), 48);
  const material = new T.MeshPhongMaterial({
    color: 0x0dc788, specular: 0x8afad5, shininess: 28,
    transparent: true, opacity: 0.82, depthTest: false, depthWrite: false,
  });
  return new T.Mesh(geometry, material);
}

export class SelectionOverlay {
  readonly group = new T.Group();
  private bounds = new T.Box3();
  private helpers = new Map<string, T.Box3Helper>();
  private marquee = document.createElement('div');
  private readout = document.createElement('output');
  private up = arrow();
  private down = this.up.clone();
  private showAxis = false;
  private label = false;
  private point = new T.Vector3();

  constructor(private host: HTMLElement, private camera: T.OrthographicCamera) {
    this.marquee.className = 'marquee';
    this.readout.className = 'height-readout';
    this.marquee.hidden = this.readout.hidden = true;
    host.append(this.readout, this.marquee);
    this.group.renderOrder = 1000;
    this.down.rotation.x = Math.PI;
    this.group.add(this.up, this.down);
    this.up.visible = this.down.visible = false;
  }

  show(nodes: Shape[], showAxis: boolean, labels: boolean) {
    const ids = new Set(nodes.map(n => n.id));
    for (const [id, helper] of this.helpers) {
      if (ids.has(id)) continue;
      this.group.remove(helper);
      helper.dispose();
      this.helpers.delete(id);
    }
    for (const node of nodes) {
      if (!this.helpers.has(node.id)) {
        const helper = new T.Box3Helper(new T.Box3(), 0x256aff);
        this.group.add(helper);
        this.helpers.set(node.id, helper);
      }
      this.setBox(node);
    }
    this.showAxis = showAxis && !!nodes.length;
    this.label = labels && nodes.length === 1 && !!nodes[0].name && catalog.get(nodes[0].kind)?.label !== false;
    this.readout.hidden = true;
    this.update();
  }

  setBox(node: Shape) {
    this.helpers.get(node.id)?.box
      .setFromCenterAndSize(new T.Vector3(...node.position), new T.Vector3(...node.size))
      .expandByScalar(catalog.get(node.kind)?.resizePlane ? 0.012 : 0.13);
  }

  get arrowsVisible() {
    return this.up.visible;
  }

  // OrbitControls keeps a tiny tilt at the top preset. Suppress the arrows
  // there and cap the drag sensitivity as the Y axis foreshortens.
  get liftScale() {
    const direction = this.camera.getWorldDirection(new T.Vector3());
    const projection = Math.hypot(direction.x, direction.z);
    return projection > 0.02 ? Math.max(0.45, projection) : 0;
  }

  update() {
    this.up.visible = this.down.visible = this.showAxis && !!this.liftScale;
    if (!this.up.visible) return;
    this.bounds.makeEmpty();
    for (const helper of this.helpers.values()) this.bounds.union(helper.box);
    const { x, z } = this.bounds.getCenter(this.point);
    this.up.position.set(x, this.bounds.max.y + GAP + (this.label ? 1.1 : 0), z);
    this.down.position.set(x, this.bounds.min.y - GAP, z);
  }

  hit({ray}: T.Raycaster) {
    if (!this.up.visible) return false;
    // Extend the cone's grab width along the thin shaft.
    const up = this.up.position, down = this.down.position;
    return ray.distanceSqToSegment(up, this.point.copy(up).setY(up.y + LENGTH)) <= HEAD_RADIUS ** 2 ||
      ray.distanceSqToSegment(down, this.point.copy(down).setY(down.y - LENGTH)) <= HEAD_RADIUS ** 2;
  }

  showHeight(y: number, group: boolean, pointer: PointerEvent, label=group?'ΔY ':'Y ', suffix='') {
    this.readout.hidden = false;
    this.readout.textContent = label + Number(y.toFixed(2)) + suffix;
    const rect = this.host.getBoundingClientRect();
    this.readout.style.left = Math.min(rect.width - 95, pointer.clientX - rect.left + 30) + 'px';
    this.readout.style.top = pointer.clientY - rect.top + 'px';
  }

  rectangle(start: T.Vector2, end: T.Vector2) {
    const rect = this.host.getBoundingClientRect();
    const x = Math.min(start.x, end.x) - rect.left, y = Math.min(start.y, end.y) - rect.top;
    const width = Math.abs(start.x - end.x), height = Math.abs(start.y - end.y);
    this.marquee.hidden = false;
    Object.assign(this.marquee.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' });
  }

  enclosed(nodes: Shape[], start: T.Vector2, end: T.Vector2) {
    const rect = this.host.getBoundingClientRect();
    const area = new T.Box2().expandByPoint(start).expandByPoint(end);
    const p = new T.Vector3(), screen = new T.Vector2();
    const ids = new Set<string>();
    for (const node of nodes) {
      p.fromArray(node.position).project(this.camera);
      screen.set(rect.left + (p.x + 1) * rect.width / 2, rect.top + (1 - p.y) * rect.height / 2);
      if (Math.abs(p.z) <= 1 && area.containsPoint(screen)) ids.add(node.id);
    }
    return ids;
  }

  finish() {
    this.marquee.hidden = this.readout.hidden = true;
  }

  dispose() {
    this.readout.remove();
    this.marquee.remove();
  }
}
