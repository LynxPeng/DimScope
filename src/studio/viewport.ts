import { duration } from './uml/time';
import { dispose } from '../shared/dispose';
import * as T from 'three';
import { installPanelText } from '../vector-text';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { angles, fit, populate, scene, linkObject, resizeObject } from './scene.ts';
import type { CameraPose, Diagram, Shape, Vec } from './diagram.ts';
import { catalog } from './catalog.ts';
import { ResizeHandles } from './resize.ts';
import { descendants, translate } from './diagram';
import { lanes } from './uml/paths';
import { navigation, primary } from './mouse';
import { SelectionOverlay } from './selection';
import { chartOf, chartSize, changeChart } from './spatial/model';

const CLICK_THRESHOLD = 4;
export type Tool = 'select' | 'link' | 'pan' | 'orbit';
type Actions = {
  choose: (id: string, part?:number) => void;
  chart: (id:string, field:string, value:string)=>void;
  select: (ids: Set<string>) => void;
  move: (ids: Set<string>, delta: Vec) => void;
  transform: (shape: Shape) => void;
  editContent: (id: string) => void;
  zoom: (value: number) => void;
  insert: (key: string, point: Vec) => void;
  rotate: () => void;
  menu: (id: string, x: number, y: number) => void;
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
  private clickTime = 0;
  private cameraDrag?: {
    pointer: number; x: number; y: number; menu: boolean; orbit: boolean; moved: boolean; cancelled?: boolean;
  };
  private doc!: Diagram;
  private actions: Actions;
  private tool: Tool = 'select';
  private presenting = false;
  private drag?: {
    pointer: number; start: T.Vector2; id: string; node?: Shape; ids: Set<string>;
    axis: boolean; toggle: boolean; delta?: Vec; marquee?: boolean; part?:number;
    interval?: {key:'start'|'duration'; value:number};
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
  private begin(e: PointerEvent, id: string, axis = false, part?:number) {
    e.preventDefault();
    e.stopImmediatePropagation();
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = {
      pointer: e.pointerId, start: new T.Vector2(e.clientX, e.clientY), id, axis,
      toggle: this.tool === 'select' && (e.ctrlKey || e.metaKey),
      node: this.doc.shapes.find(n => n.id === id), part,
      ids: this.selected.has(id) ? this.selected : new Set([id]),
    };
    if (axis) this.canvas.style.cursor = 'ns-resize';
  }
  private pick() {
    let root = this.ray.intersectObjects(this.content.children, true)[0]?.object;
    const part = root?.userData.part;
    while (root?.parent && root.parent !== this.content) root = root.parent;
    return {id:root?.userData.id ?? '',part};
  }
  private down = (e: PointerEvent) => {
    if (!e.isPrimary || this.drag) return;
    this.cameraDrag = undefined;
    const editing = primary(e);
    if (!editing || this.tool === 'orbit' || this.tool === 'pan') {
      this.clicked = '';
      if (e.pointerType === 'touch') return;
      const { action, menu } = editing ? { action: this.tool, menu: false } : navigation(e);
      if (!action && !menu) return e.stopImmediatePropagation();
      e.preventDefault();
      this.canvas.focus({ preventScroll: true });
      const orbit = action === 'orbit';
      this.cameraDrag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, menu, orbit, moved: false };
      // OrbitControls swaps PAN and ROTATE internally when Shift or Ctrl is down.
      const swap = e.shiftKey || e.ctrlKey || e.metaKey;
      const button = (['LEFT', 'MIDDLE', 'RIGHT'] as const)[e.button];
      this.controls.mouseButtons[button] = action ? (orbit !== swap ? T.MOUSE.ROTATE : T.MOUSE.PAN) : null;
      return;
    }
    if (this.presenting) return;
    this.setRay(e);
    if (this.tool === 'select' && this.overlay.hit(this.ray)) {
      const node = this.doc.shapes.find(n => this.selected.has(n.id));
      if (node) return this.begin(e, node.id, true);
    }
    const hit=this.pick();
    this.begin(e, hit.id, false, hit.part);
  };
  private move = (e: PointerEvent) => {
    const camera = this.cameraDrag;
    if (camera && e.pointerId === camera.pointer) {
      if (camera.cancelled) return e.stopPropagation();
      if (!camera.moved) {
        // Keep sub-threshold jitter out of OrbitControls' document listener.
        if (camera.menu && Math.hypot(e.clientX - camera.x, e.clientY - camera.y) < CLICK_THRESHOLD) return e.stopPropagation();
        camera.moved = true;
        if (camera.orbit) this.actions.rotate();
      }
      return;
    }
    const drag = this.drag;
    if (!drag) {
      if (!e.buttons && this.tool === 'select') {
        if (this.overlay.arrowsVisible) this.setRay(e, false);
        this.canvas.style.cursor = this.overlay.hit(this.ray) ? 'ns-resize' : 'default';
      }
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
    const chart = chartOf(node);
    if (chart?.type==='streams' && !drag.axis && !drag.toggle && drag.part===chart.task &&
        this.selected.size===1 && this.selected.has(node.id) && (drag.interval || (!e.shiftKey && !drag.delta))) {
      // Project the time axis into screen space so orbiting does not reverse the edit.
      const m=this.camera.matrixWorldInverse.elements;
      const scale=m[0]**2+m[1]**2;
      if (scale<.01) return;
      const offset=(m[0]*dx-m[1]*dy)*unit/scale*chartSize(chart)[0]/node.size[0]/1.4;
      const key=drag.interval?.key ?? (e.altKey?'duration':'start');
      const value=T.MathUtils.clamp(Math.round((chart.tasks[chart.task][key]+offset)*10)/10,key==='duration'?.1:0,100);
      drag.interval={key,value};
      const next=structuredClone(node);
      changeChart(next,key,String(value));
      this.preview(drag.ids,undefined,next);
      this.overlay.showHeight(value,false,e,key==='duration'?'时长 ':'开始 ',' ms');
      return;
    }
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

  private indexDrag(selection: Set<string>) {
    const ids = descendants(this.doc,selection);
    return {
      ids,
      routes: lanes(this.doc),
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
    const { objects, nodes, moving, links, routes, ids: translated } = this.dragIndex;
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
        if (resized) replace(node.id, resizeObject(next, this.doc.view.labels, duration(this.doc)));
        else {
          const root = objects.get(node.id)!;
          delete root.userData.signature;
          root.position.fromArray(next.position);
        }
        nodes.set(node.id, next);
        this.overlay.setBox(next);
      }
      for (const link of links) {
        if (delta && translated.has(link.from) && translated.has(link.to)) {
          const root = objects.get(link.id)!;
          delete root.userData.signature;
          root.position.fromArray(delta);
        } else replace(link.id, linkObject({ ...link, route: undefined }, nodes, false, routes.get(link.id)));
      }
    };
    this.render();
  }
  private up = (e: PointerEvent) => {
    const camera = this.cameraDrag;
    if (camera && e.pointerId === camera.pointer) {
      this.cameraDrag = undefined;
      if (camera.menu && !camera.moved && Math.hypot(e.clientX - camera.x, e.clientY - camera.y) < CLICK_THRESHOLD) {
        this.setRay(e);
        this.actions.menu(this.pick().id, e.clientX, e.clientY);
      }
      return;
    }
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointer) return;
    this.finishDrag();
    const previous = this.clicked;
    this.clicked = '';
    if (drag.interval) {
      this.actions.chart(drag.id,drag.interval.key,String(drag.interval.value));
    } else if (drag.marquee) {
      const ids = this.overlay.enclosed(this.doc.shapes, drag.start, new T.Vector2(e.clientX, e.clientY));
      if (drag.toggle) for (const id of this.selected) ids.add(id);
      this.actions.select(ids);
    } else if (drag.delta) {
      if (drag.delta.some(Boolean)) this.actions.move(drag.ids, drag.delta);
      else this.draw(this.doc, this.selected);
    } else if (!drag.axis && drag.toggle) {
      const ids = new Set(this.selected);
      if (drag.id && !ids.delete(drag.id)) ids.add(drag.id);
      this.actions.select(ids);
    } else if (!drag.axis) {
      this.actions.choose(drag.id,drag.part);
      if (drag.node && this.tool === 'select') {
        // Browsers only dispatch dblclick for the physical left button.
        if (e.button !== 0 && previous === drag.id && e.timeStamp - this.clickTime < 450)
          this.actions.editContent(drag.id);
        else this.clicked = drag.id;
        this.clickTime = e.timeStamp;
      }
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
    if (e.pointerId === this.cameraDrag?.pointer) this.cameraDrag = undefined;
    if (e.pointerId === this.drag?.pointer) this.cancelGesture();
  };
  cancelGesture = () => {
    if (this.cameraDrag) {
      // OrbitControls owns pointer capture until release. Ignore the remaining motion.
      this.cameraDrag.menu = false;
      this.cameraDrag.cancelled = true;
      return true;
    }
    if (!this.drag) return this.handles.cancel();
    this.finishDrag();
    this.draw(this.doc, this.selected);
    return true;
  };
  mode(tool: Tool, presenting: boolean) {
    this.cancelGesture();
    this.tool = tool;
    this.presenting = presenting;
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
    const focus = key === 'focus' && this.selected.size ? this.selected : undefined;
    fit(this.camera, this.controls.target, this.content, key ? angles[key] : undefined, focus);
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
