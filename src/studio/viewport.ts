import { dispose } from '../shared/dispose';
import * as T from 'three';
import { installPanelText } from '../vector-text';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { angles, fit, populate, scene, linkObject, resizeObject } from './scene.ts';
import type { CameraPose, Diagram, Shape, Vec } from './diagram.ts';
import { catalog } from './catalog.ts';
import { ResizeHandles } from './resize.ts';
import { translate } from './diagram';
import { SelectionOverlay } from './selection';

export type Tool = 'select' | 'link' | 'pan' | 'orbit';
type Actions = {
  choose: (id: string) => void;
  select: (ids: Set<string>) => void;
  move: (ids: Set<string>, delta: Vec) => void;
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
  private pendingPreview?: () => void;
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
  private overlay: SelectionOverlay;
  private handles: ResizeHandles;
  private selected = new Set<string>();
  private clicked = '';
  private doc!: Diagram;
  private actions: Actions;
  private tool: Tool = 'select';
  private presenting = false;
  private drag?: {
    pointer: number; start: T.Vector2; id: string; node?: Shape; ids: Set<string>;
    axis: boolean; delta?: Vec; marquee?: boolean;
  };
  private initialZoom = 1;
  constructor(host: HTMLElement, actions: Actions) {
    this.actions = actions;
    this.overlay = new SelectionOverlay(host, this.camera);
    this.world.add(this.content, this.grid, this.overlay.group);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.52;
    this.grid.material.depthWrite = false;
    this.camera.position
      .set(...angles.iso)
      .normalize()
      .multiplyScalar(120);
    this.canvas.tabIndex = 0;
    host.prepend(this.canvas);
    this.handles = new ResizeHandles(
      host,
      this.camera,
      (n) => {
        const original = this.doc.shapes.find((s) => s.id === n.id);
        if (!original || original === n) this.draw(this.doc, this.selected);
        else this.preview(new Set([n.id]), undefined, n);
      },
      actions.transform,
    );
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.maxPolarAngle = Math.PI * 0.98;
    this.controls.minZoom = 0.005;
    this.controls.maxZoom = 90;
    this.controls.mouseButtons.MIDDLE = T.MOUSE.ROTATE;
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
    this.canvas.addEventListener('pointercancel', this.cancelPointer);
    this.canvas.addEventListener('lostpointercapture', this.cancelPointer);
    this.canvas.addEventListener('auxclick', e => e.preventDefault());
    window.addEventListener('blur', this.cancelGesture);
    this.canvas.addEventListener('dblclick', (event) => {
      if (
        event.button === 0 &&
        !this.presenting &&
        this.tool === 'select' &&
        this.selected.has(this.clicked) &&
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
    preview?.();
    this.overlay.update();
    this.renderer.render(this.world, this.camera);
    this.handles.update();
    this.actions.zoom(Math.round((this.camera.zoom / this.initialZoom) * 100));
  };
  private setRay(e: MouseEvent, content = true) {
    if (this.frame) {
      this.camera.updateMatrixWorld();
      if (content) this.content.updateMatrixWorld();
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
  private begin(e: PointerEvent, id: string, axis = false) {
    e.preventDefault();
    e.stopImmediatePropagation();
    this.clicked = '';
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = {
      pointer: e.pointerId, start: new T.Vector2(e.clientX, e.clientY), id, axis,
      node: this.doc.shapes.find(n => n.id === id),
      ids: this.selected.has(id) ? this.selected : new Set([id]),
    };
    if (axis) this.canvas.style.cursor = 'ns-resize';
  }
  private down = (e: PointerEvent) => {
    this.clicked = '';
    if (this.presenting || e.button !== 0 || !e.isPrimary || this.tool === 'orbit' || this.tool === 'pan') return;
    this.setRay(e);
    if (this.tool === 'select' && this.overlay.hit(this.ray)) {
      const [id] = this.selected;
      return this.begin(e, id, true);
    }
    let root = this.ray.intersectObjects(this.content.children, true)[0]?.object;
    while (root?.parent && root.parent !== this.content) root = root.parent;
    this.begin(e, root?.userData.id ?? '');
  };
  private move = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag) {
      if (!e.buttons && this.tool === 'select') {
        if (this.overlay.arrowsVisible) this.setRay(e, false);
        this.canvas.style.cursor = this.overlay.hit(this.ray) ? 'ns-resize' : 'default';
      }
      if (e.buttons === 4 || (e.buttons === 1 && this.tool === 'orbit')) this.actions.rotate();
      return;
    }
    if (drag.pointer !== e.pointerId || this.tool !== 'select' || this.presenting) return;
    const dx = e.clientX - drag.start.x, dy = e.clientY - drag.start.y;
    if ((drag.axis ? Math.abs(dy) : Math.hypot(dx, dy)) < 3 && !drag.delta && !drag.marquee) return;
    if (!drag.id) {
      drag.marquee = true;
      this.overlay.rectangle(drag.start, new T.Vector2(e.clientX, e.clientY));
      return;
    }
    const node = drag.node;
    if (!node) return;
    const unit = 20 / this.canvas.clientHeight / this.camera.zoom;
    const normal = this.camera.getWorldDirection(new T.Vector3());
    const origin = new T.Vector3(...node.position);
    const lift = drag.axis || e.shiftKey ? this.overlay.liftScale : 0;
    const delta = new T.Vector3();
    if (lift) {
      delta.y = -dy * unit / lift;
    } else {
      delta.setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(dx * unit);
      delta.addScaledVector(new T.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1), -dy * unit);
      if (Math.abs(normal.y) > 0.15) delta.addScaledVector(normal, -delta.y / normal.y);
    }
    const position = this.snap(origin.clone().add(delta));
    if (lift) {
      position[0] = origin.x;
      position[2] = origin.z;
    } else if (Math.abs(normal.y) > 0.15) position[1] = origin.y;
    drag.delta = new T.Vector3(...position).sub(origin).toArray();
    this.handles.show();
    this.preview(drag.ids, drag.delta);
    if (lift) this.overlay.showHeight(drag.ids.size > 1 ? drag.delta[1] : position[1], drag.ids.size > 1, e);
    else this.overlay.finish();
  };

  private indexDrag(ids: Set<string>) {
    return {
      objects: new Map(this.content.children.map(o => [o.userData.id, o])),
      nodes: new Map(this.doc.shapes.map(n => [n.id, n])),
      moving: this.doc.shapes.filter(n => ids.has(n.id)),
      links: this.doc.links.filter(link => ids.has(link.from) || ids.has(link.to)),
    };
  }
  private preview(ids: Set<string>, delta?: Vec, resized?: Shape) {
    if (!this.dragIndex) {
      this.dragIndex = this.indexDrag(ids);
      if (!resized) this.overlay.show(this.dragIndex.moving, true, this.doc.view.labels);
    }
    const { objects, nodes, moving, links } = this.dragIndex;
    const replace = (id: string, object: T.Object3D) => {
      const old = objects.get(id)!;
      this.content.remove(old);
      dispose(old);
      this.content.add(object);
      objects.set(id, object);
    };
    this.pendingPreview = () => {
      for (const node of moving) {
        const next = resized ?? { ...node, position: translate(node.position, delta!) };
        if (resized) replace(node.id, resizeObject(next, this.doc.view.labels));
        else {
          const root = objects.get(node.id)!;
          delete root.userData.signature;
          root.position.fromArray(next.position);
        }
        nodes.set(node.id, next);
        this.overlay.setBox(next);
      }
      for (const link of links) {
        if (delta && ids.has(link.from) && ids.has(link.to)) {
          const root = objects.get(link.id)!;
          delete root.userData.signature;
          root.position.fromArray(delta);
        } else replace(link.id, linkObject({ ...link, route: undefined }, nodes, false));
      }
    };
    this.render();
  }
  private up = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointer || e.button !== 0) return;
    this.finishDrag();
    if (drag.marquee) {
      this.actions.select(this.overlay.enclosed(this.doc.shapes, drag.start, new T.Vector2(e.clientX, e.clientY)));
    } else if (drag.delta) {
      if (drag.delta.some(Boolean)) this.actions.move(drag.ids, drag.delta);
      else this.draw(this.doc, this.selected);
    } else if (!drag.axis) {
      if (drag.node && this.tool === 'select') this.clicked = drag.id;
      this.actions.choose(drag.id);
    }
  };
  private finishDrag() {
    const pointer = this.drag?.pointer;
    this.drag = undefined;
    if (pointer !== undefined && this.canvas.hasPointerCapture(pointer)) this.canvas.releasePointerCapture(pointer);
    this.canvas.style.cursor = this.tool === 'link' ? 'crosshair' : this.tool === 'select' ? 'default' : 'grab';
    this.overlay.finish();
  }
  private cancelPointer = (e: PointerEvent) => {
    if (e.pointerId === this.drag?.pointer) this.cancelGesture();
  };
  cancelGesture = () => {
    if (!this.drag) return this.handles.cancel();
    this.finishDrag();
    this.draw(this.doc, this.selected);
    return true;
  };
  mode(tool: Tool, presenting: boolean) {
    this.cancelGesture();
    this.tool = tool;
    this.presenting = presenting;
    this.controls.mouseButtons.LEFT = tool === 'pan' ? T.MOUSE.PAN : tool === 'orbit' ? T.MOUSE.ROTATE : null;
    this.finishDrag();
  }
  draw(doc: Diagram, selection: Set<string>) {
    if (this.drag) this.finishDrag();
    this.pendingPreview = this.dragIndex = undefined;
    this.handles.cancel();
    this.selected = selection;
    this.doc = doc;
    this.world.background = new T.Color(doc.view.background);
    this.grid.visible = !this.presenting && doc.view.grid;
    this.grid.position.y = Math.min(-0.12, ...doc.shapes.map((n) => n.position[1] - n.size[1] / 2)) - 0.02;
    const [id] = selection;
    populate(this.content, doc, selection.size === 1 ? id : '');
    const nodes = doc.shapes.filter(n => selection.has(n.id));
    const selecting = !this.presenting && this.tool === 'select';
    const node = nodes.length === 1 ? nodes[0] : undefined;
    this.handles.show(selecting && node && catalog.get(node.kind)?.resizePlane === 'xz' ? node : undefined);
    this.overlay.show(nodes, selecting, doc.view.labels);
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
    this.overlay.update();
    this.render();
  }
  png() {
    this.overlay.group.visible = false;
    this.withOutlines(() => this.renderer.render(this.world, this.camera));
    const url = this.canvas.toDataURL();
    this.overlay.group.visible = true;
    this.render();
    return url;
  }
  dispose() {
    this.canvas.removeEventListener('webglcontextrestored', this.render);
    window.removeEventListener('blur', this.cancelGesture);
    this.overlay.dispose();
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
