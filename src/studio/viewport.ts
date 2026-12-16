import { dispose } from '../shared/dispose';
import * as T from 'three';
import { installPanelText } from '../vector-text';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { angles, fit, populate, scene, linkObject, resizeObject } from './scene.ts';
import type { CameraPose, Diagram, Shape, Vec } from './diagram.ts';
import { catalog } from './catalog.ts';
import { ResizeHandles } from './resize.ts';

export type Tool = 'select' | 'link' | 'pan' | 'orbit';
type Actions = {
  choose: (id: string) => void;
  transform: (shape: Shape) => void;
  editContent: (id: string) => void;
  zoom: (value: number) => void;
  insert: (key: string, point: Vec) => void;
  rotate: () => void;
};
export class Viewport {
  private renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  private world = scene();
  private frame = 0;
  private pendingPreview?: { node: Shape; next: Shape; action: 'move' | 'resize' };
  private dragIndex?: ReturnType<Viewport['indexDrag']>;
  private render = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.paint);
  };
  private withOutlines = installPanelText(this.world, this.render);
  private camera = new T.OrthographicCamera(-10, 10, 10, -10, 0.01, 1e6);
  private controls: OrbitControls;
  private canvas = this.renderer.domElement;
  private content = new T.Group();
  private grid = new T.GridHelper(400, 400, 0xa8bed8, 0xcbd8e9);
  private ray = new T.Raycaster();
  private observer: ResizeObserver;
  private selection?: T.Box3Helper;
  private handles: ResizeHandles;
  private selected = '';
  private clicked = '';
  private doc!: Diagram;
  private actions: Actions;
  private tool: Tool = 'select';
  private presenting = false;
  private drag?: { id: string; start: T.Vector2; origin: T.Vector3; value?: Vec };
  private start?: T.Vector2;
  private initialZoom = 1;
  constructor(host: HTMLElement, actions: Actions) {
    this.actions = actions;
    this.world.add(this.content, this.grid);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.52;
    this.grid.material.depthWrite = false;
    this.camera.position
      .set(...angles.iso)
      .normalize()
      .multiplyScalar(120);
    host.prepend(this.canvas);
    this.handles = new ResizeHandles(
      host,
      this.camera,
      (n) => {
        const original = this.doc.shapes.find((s) => s.id === n.id);
        if (!original || original === n) this.draw(this.doc, this.selected);
        else this.preview(original, n, 'resize');
      },
      actions.transform,
    );
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.maxPolarAngle = Math.PI * 0.98;
    this.controls.minZoom = 0.005;
    this.controls.maxZoom = 90;
    this.controls.mouseButtons.RIGHT = T.MOUSE.PAN;
    this.controls.addEventListener('change', this.render);
    this.canvas.addEventListener('webglcontextrestored', this.render);
    const resize = () => {
      const w = host.clientWidth,
        h = host.clientHeight;
      if (!w || !h) return;
      this.renderer.setDrawingBufferSize(w, h, devicePixelRatio);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.camera.right = (10 * w) / h;
      this.camera.left = -this.camera.right;
      this.camera.updateProjectionMatrix();
      this.syncCamera();
    };
    this.observer = new ResizeObserver(resize);
    this.observer.observe(host);
    resize();
    this.canvas.addEventListener('pointerdown', this.down, true);
    this.canvas.addEventListener('pointermove', this.move, true);
    this.canvas.addEventListener('pointerup', this.up, true);
    this.canvas.addEventListener('pointercancel', () => this.cancelDrag(), true);
    this.canvas.addEventListener('dblclick', (event) => {
      if (
        event.button === 0 &&
        !this.presenting &&
        this.tool === 'select' &&
        this.clicked === this.selected &&
        this.clicked
      )
        this.actions.editContent(this.clicked);
    });
    this.canvas.addEventListener('dragover', (e) => {
      if (!this.presenting) e.preventDefault();
    });
    this.canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      const key = e.dataTransfer?.getData('application/x-dimscope');
      if (!this.presenting && key) {
        this.setRay(e);
        const point =
          this.intersection(0) ??
          this.ray.ray.intersectPlane(
            new T.Plane().setFromNormalAndCoplanarPoint(
              this.camera.getWorldDirection(new T.Vector3()),
              this.controls.target,
            ),
            new T.Vector3(),
          );
        if (point) this.actions.insert(key, this.snap(point));
      }
    });
  }
  private paint = () => {
    this.frame = 0;
    const preview = this.pendingPreview;
    this.pendingPreview = undefined;
    if (preview) this.applyPreview(preview.node, preview.next, preview.action);
    this.renderer.render(this.world, this.camera);
    this.handles.update();
    this.actions.zoom(Math.round((this.camera.zoom / this.initialZoom) * 100));
  };
  private setRay(e: MouseEvent) {
    if (this.frame) {
      this.camera.updateMatrixWorld();
      this.content.updateMatrixWorld();
    }
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(
      new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2),
      this.camera,
    );
    this.ray.params.Line.threshold = 0.16 / this.camera.zoom;
  }
  private intersection(y: number) {
    if (Math.abs(this.ray.ray.direction.y) < 0.025) return null;
    return this.ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -y), new T.Vector3());
  }
  private snap(pt: T.Vector3): Vec {
    const scale = this.doc.view.snap ? 2 : 100;
    return pt.toArray().map((x) => Math.round(x * scale) / scale) as Vec;
  }
  private down = (e: PointerEvent) => {
    this.clicked = '';
    if (this.presenting || e.button !== 0 || !e.isPrimary || ['orbit', 'pan'].includes(this.tool)) return;
    this.setRay(e);
    const hit = this.ray.intersectObjects(this.content.children, true)[0];
    this.start = new T.Vector2(e.clientX, e.clientY);
    if (!hit) return;
    let root = hit.object;
    while (root.parent && root.parent !== this.content) root = root.parent;
    const id = root.userData.id;
    const n = this.doc.shapes.find((s) => s.id === id);
    if (this.tool === 'link' && !n) return;
    e.stopImmediatePropagation();
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { id, start: this.start, origin: new T.Vector3(...(n?.position ?? [0, 0, 0])) };
    this.start = undefined;
  };
  private move = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag && e.buttons === 1 && this.tool !== 'pan') this.actions.rotate();
    if (!drag || this.tool !== 'select' || this.presenting) return;
    e.stopImmediatePropagation();
    const dx = e.clientX - drag.start.x,
      dy = e.clientY - drag.start.y;
    if (Math.hypot(dx, dy) < 3 && !drag.value) return;
    const node = this.doc.shapes.find((s) => s.id === drag.id);
    if (!node) return;
    const v = 20 / this.canvas.clientHeight / this.camera.zoom;
    const right = new T.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new T.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const delta = right.multiplyScalar(dx * v).addScaledVector(up, -dy * v);
    const normal = this.camera.getWorldDirection(new T.Vector3());
    if (e.shiftKey) delta.set(0, -dy * v, 0);
    else if (Math.abs(normal.y) > 0.15) delta.addScaledVector(normal, -delta.y / normal.y);
    drag.value = this.snap(drag.origin.clone().add(delta));
    if (!e.shiftKey && Math.abs(normal.y) > 0.15) drag.value[1] = node.position[1];
    this.handles.show();
    this.preview(node, { ...node, position: drag.value }, 'move');
  };
  private preview(node: Shape, next: Shape, action: 'move' | 'resize') {
    this.pendingPreview = { node, next, action };
    this.render();
  }
  private indexDrag(id: string) {
    return {
      id,
      objects: new Map(this.content.children.map(o => [o.userData.id, o])),
      nodes: new Map(this.doc.shapes.map(n => [n.id, n])),
      links: this.doc.links.filter(link => link.from === id || link.to === id),
    };
  }
  private applyPreview(node: Shape, next: Shape, action: 'move' | 'resize') {
    if (this.dragIndex?.id !== node.id) this.dragIndex = this.indexDrag(node.id);
    const { objects, nodes, links } = this.dragIndex;
    const replace = (id: string, object: T.Object3D) => {
      const old = objects.get(id)!;
      this.content.remove(old);
      dispose(old);
      this.content.add(object);
      objects.set(id, object);
    };
    if (action === 'resize') {
      replace(node.id, resizeObject(next, this.doc.view.labels));
    } else {
      const moving = objects.get(node.id)!;
      delete moving.userData.signature;
      moving.position.fromArray(next.position);
    }
    nodes.set(node.id, next);
    for (const link of links)
      replace(link.id, linkObject({ ...link, route: undefined }, nodes, false));
    if (this.selection) {
      this.selection.visible = this.selected === node.id;
      this.selection.box
        .setFromCenterAndSize(new T.Vector3(...next.position), new T.Vector3(...next.size))
        .expandByScalar(catalog.get(node.kind)?.resizePlane ? 0.012 : 0.13);
    }
  }
  private up = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const drag = this.drag;
    this.drag = undefined;
    if (drag) {
      e.stopImmediatePropagation();
      const node = this.doc.shapes.find((n) => n.id === drag.id);
      if (drag.value && node) this.actions.transform({ ...node, position: drag.value });
      else {
        if (node && this.tool === 'select') this.clicked = node.id;
        this.actions.choose(drag.id);
      }
    } else if (this.start && this.start.distanceTo(new T.Vector2(e.clientX, e.clientY)) < 4)
      this.actions.choose('');
    this.start = undefined;
  };
  private cancelDrag() {
    this.start = undefined;
    if (this.drag) {
      this.drag = undefined;
      this.draw(this.doc, this.selected);
    }
  }
  mode(tool: Tool, presenting: boolean) {
    this.cancelDrag();
    this.tool = tool;
    this.presenting = presenting;
    this.controls.mouseButtons.LEFT = tool === 'pan' ? T.MOUSE.PAN : T.MOUSE.ROTATE;
    this.canvas.style.cursor = tool === 'link' ? 'crosshair' : tool === 'select' ? 'default' : 'grab';
  }
  cancelResize() {
    return this.handles.cancel();
  }
  draw(doc: Diagram, selection = '') {
    this.pendingPreview = this.dragIndex = undefined;
    this.handles.cancel();
    this.selected = selection;
    this.doc = doc;
    this.world.background = new T.Color(doc.view.background);
    this.grid.visible = !this.presenting && doc.view.grid;
    this.grid.position.y = Math.min(-0.12, ...doc.shapes.map((n) => n.position[1] - n.size[1] / 2)) - 0.02;
    populate(this.content, doc, selection);
    if (this.selection) {
      this.world.remove(this.selection);
      this.selection.dispose();
      this.selection = undefined;
    }
    const node = doc.shapes.find((n) => n.id === selection);
    this.handles.show(
      !this.presenting && this.tool === 'select' && node && catalog.get(node.kind)?.resizePlane === 'xz'
        ? node
        : undefined,
    );
    if (node) {
      const box = new T.Box3()
        .setFromCenterAndSize(new T.Vector3(...node.position), new T.Vector3(...node.size))
        .expandByScalar(catalog.get(node.kind)?.resizePlane ? 0.012 : 0.13);
      this.selection = new T.Box3Helper(box, 0x256aff);
      this.world.add(this.selection);
    }
    this.render();
  }
  fit(key?: string) {
    fit(this.camera, this.controls.target, this.content, key ? angles[key] : undefined);
    this.initialZoom = this.camera.zoom;
    this.controls.update();
    this.syncCamera();
  }
  center() {
    return this.snap(this.controls.target);
  }
  pose(): CameraPose {
    return {
      direction: this.camera.position.clone().sub(this.controls.target).normalize().toArray(),
      target: this.controls.target.toArray(),
      zoom: this.camera.zoom,
    };
  }
  recall(pose: CameraPose) {
    const distance = this.camera.position.distanceTo(this.controls.target);
    this.controls.target.fromArray(pose.target);
    this.camera.position
      .copy(this.controls.target)
      .addScaledVector(new T.Vector3(...pose.direction).normalize(), distance);
    this.camera.zoom = T.MathUtils.clamp(pose.zoom, this.controls.minZoom, this.controls.maxZoom);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.syncCamera();
  }
  zoom(factor: number) {
    this.camera.zoom = T.MathUtils.clamp(this.camera.zoom * factor, 0.005, 90);
    this.camera.updateProjectionMatrix();
    this.syncCamera();
  }
  // A drag can start immediately after a view change, before the next paint.
  private syncCamera() {
    this.camera.updateMatrixWorld();
    this.handles.update();
    this.render();
  }
  png() {
    if (this.selection) this.selection.visible = false;
    this.withOutlines(() => this.renderer.render(this.world, this.camera));
    const url = this.canvas.toDataURL();
    if (this.selection) this.selection.visible = true;
    this.render();
    return url;
  }
  dispose() {
    this.canvas.removeEventListener('webglcontextrestored', this.render);
    this.handles.dispose();
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    dispose(this.world);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
