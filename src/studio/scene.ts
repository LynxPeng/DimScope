import { duration } from './uml/time';
import { lanes, lifeline, marker, pathFor, type Lane } from './uml/paths';
import { relations } from './uml/schema';
import { dispose } from '../shared/dispose';
import * as T from 'three';
import { VectorMesh, installPanelText } from '../vector-text';
import { catalog, caption, linkTypes } from './catalog.ts';
import type { Diagram, Link, Shape, Vec } from './diagram.ts';

export function shapeObject(n: Shape, labels: boolean, span?: number) {
  const type = catalog.get(n.kind) ?? catalog.get('box')!;
  const root = new T.Group();
  root.userData.id = n.id;
  root.position.fromArray(n.position);
  root.add(type.draw(n,span,labels));
  if (labels && type.label !== false && n.name) {
    const label = caption(n.name);
    label.position.y = n.size[1] / 2 + 0.7;
    root.add(label);
  }
  return root;
}

function shapeSignature(n: Shape, labels: boolean): unknown[] {
  return [n, labels];
}

// A live resize uses the same layout as opening a saved node. Keep the last
// preview on commit so the outlines remain visible until Troika finishes.
export function resizeObject(n: Shape, labels: boolean, span?: number) {
  const root = shapeObject(n, labels, span);
  root.userData.signature = JSON.stringify(shapeSignature(n, labels));
  root.traverse((child) => {
    if (child instanceof VectorMesh) child.resizing = true;
  });
  root.userData.resizing = true;
  return root;
}
function endpoint(a: Shape, b: Shape, port?: string) {
  const origin = new T.Vector3(...a.position);
  const p = a.ports.find((p) => p.id === port);
  if (p) return origin.add(new T.Vector3(...p.position));
  const delta = new T.Vector3(...b.position).sub(origin);
  // A class connects at its outline, even when the other class is on a different floor.
  if (catalog.get(a.kind)?.resizePlane === 'xz') {
    const scale = Math.max(Math.abs(delta.x) / a.size[0], Math.abs(delta.z) / a.size[2]);
    if (scale >= 0.5) return origin.addScaledVector(delta.setY(0), 0.5 / scale);
  }
  const ratio = Math.max(...delta.toArray().map((v, i) => (2 * Math.abs(v)) / a.size[i]));
  return origin.addScaledVector(delta, 1 / Math.max(ratio, 2));
}

export function linkObject(e: Link, nodes: Map<string, Shape>, selected: boolean, lane?: Lane) {
  const a = nodes.get(e.from)!,
    b = nodes.get(e.to)!;
  const points = e.route?.map((p) => new T.Vector3(...p)) ?? pathFor(a,b,endpoint(a,b,e.fromPort),endpoint(b,a,e.toPort),lane);
  const style = linkTypes.get(e.kind) ?? linkTypes.get('arrow')!;
  const color = selected ? '#fa7623' : e.color;
  const group = new T.Group();
  group.userData.id = e.id;
  const custom = ['aggregation','composition','inherits','implements','extension'].includes(e.kind);
  if (custom && points[0].distanceTo(points.at(-1)!) > 0.01) group.add(marker(points,e.kind,color));
  const length = points.slice(1).reduce((sum, p, i) => sum + p.distanceTo(points[i]), 0);
  if (length < 0.001) return group;
  const path = new T.CurvePath<T.Vector3>();
  for (let i = 1; i < points.length; i++)
    if (!points[i].equals(points[i - 1])) path.add(new T.LineCurve3(points[i - 1], points[i]));
  if (style.dashed) {
    const line = new T.Line(
      new T.BufferGeometry().setFromPoints(points),
      new T.LineDashedMaterial({ color, dashSize: 0.32, gapSize: 0.16 }),
    );
    line.computeLineDistances();
    group.add(line);
  } else {
    group.add(
      new T.Mesh(
        new T.TubeGeometry(path, Math.max(12, points.length * 6), selected ? 0.082 : 0.052, 7, false),
        new T.MeshBasicMaterial({ color }),
      ),
    );
  }
  if (style.arrow && !custom) {
    const end = points.at(-1)!,
      dir = end.clone().sub(path.getPoint(0.999)).normalize();
    const h = Math.min(length * 0.38, 0.48);
    const arrow = new T.Mesh(new T.ConeGeometry(h * 0.45, h, 16), new T.MeshBasicMaterial({ color }));
    arrow.position.copy(end).addScaledVector(dir, -h / 2);
    arrow.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir);
    group.add(arrow);
  }
  const tag = relations.get(e.kind)?.[1].split(' ')[1]?.replace('<<','«').replace('>>','»');
  const label = [tag,e.name].filter(Boolean).join(' ');
  const delta = points.at(-1)!.clone().sub(points[0]);
  const normal = new T.Vector3(delta.z,0,-delta.x).normalize();
  function annotate(value: unknown, at: number, offset: number, scale: number) {
    if (!value) return;
    const text = caption(String(value),color);
    text.scale.multiplyScalar(scale);
    text.position.copy(path.getPoint(at)).addScaledVector(normal,offset);
    text.position.y += 0.42;
    group.add(text);
  }
  annotate(label,0.5,0.44,0.88);
  annotate(e.data.sourceMultiplicity,0.12,-0.4,0.68);
  annotate(e.data.targetMultiplicity,0.88,-0.4,0.68);
  return group;
}
export const angles: Record<string, Vec> = {
  spatial: [5, 7, 19],
  iso: [8, 10, 15],
  front: [0, 0, 1],
  side: [1, 0, 0],
  top: [0, 1, 0.0001],
};

export function fit(camera: T.OrthographicCamera, target: T.Vector3, content: T.Object3D, angle?: Vec, focus?: Set<string>) {
  const direction = angle ? new T.Vector3(...angle) : camera.position.clone().sub(target);
  const items = focus ? content.children.filter(item => focus.has(item.userData.id)) : content.children;
  const bounds = new T.Box3();
  for (const item of items) bounds.expandByObject(item);
  bounds.getCenter(target);
  camera.position
    .copy(target)
    .addScaledVector(direction.normalize(), Math.max(120, bounds.getSize(new T.Vector3()).length() * 2));
  camera.far = camera.position.distanceTo(target) * 3;
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const projected = new T.Box3();
  for (const item of items) {
    const box = new T.Box3().setFromObject(item);
    if (!box.isEmpty()) projected.union(box.applyMatrix4(camera.matrixWorldInverse));
  }
  const size = projected.getSize(new T.Vector3());
  camera.zoom = items.length
    ? Math.min(
        15,
        ((camera.right - camera.left) / Math.max(size.x, 1)) * 0.8,
        ((camera.top - camera.bottom) / Math.max(size.y, 1)) * 0.78,
      )
    : 1;
  camera.updateProjectionMatrix();
}
export function scene() {
  const world = new T.Scene();
  const sun = new T.DirectionalLight(0xffffff, 2.15);
  sun.position.set(3, 8, 4);
  world.add(new T.HemisphereLight(0xffffff, 0xc7d8fa, 1.85), sun);
  return world;
}
export function populate(group: T.Group, doc: Diagram, selected = '') {
  const nodes = new Map(doc.shapes.map((n) => [n.id, n]));
  // Preserve geometry, including text outlines, when editing unrelated objects.
  const old = new Map(group.children.map((child) => [child.userData.id, child]));
  function update(id: string, signature: unknown[], build: () => T.Object3D) {
    const previous = old.get(id);
    const key = JSON.stringify(signature);
    if (previous?.userData.signature === key) {
      if (previous.userData.resizing) {
        previous.traverse((child) => {
          if (child instanceof VectorMesh) child.resizing = false;
        });
        delete previous.userData.resizing;
      }
      old.delete(id);
      return;
    }
    const object = build();
    object.userData.signature = key;
    group.add(object);
  }
  const span = duration(doc);
  const routes = lanes(doc,span);
  for (const n of doc.shapes) {
    const sequence = doc.mode === 'sequence' && n.kind !== 'note' && n.kind !== 'constraint';
    const signature = shapeSignature(n,doc.view.labels);
    if (sequence) signature.push(doc.links.length);
    if (span) signature.push(span);
    update(n.id,signature,() => {
      const object = shapeObject(n,doc.view.labels,span);
      if (sequence) object.add(lifeline(n,doc.links.length));
      return object;
    });
  }
  for (const link of doc.links) {
    const a = nodes.get(link.from)!,
      b = nodes.get(link.to)!;
    update(
      link.id,
      [link, selected === link.id, a.position, a.size, a.ports, b.position, b.size, b.ports, routes.get(link.id)],
      () => linkObject(link, nodes, selected === link.id, routes.get(link.id)),
    );
  }
  for (const child of old.values()) {
    group.remove(child);
    dispose(child);
  }
}
export function previews(items: Map<string, Diagram>) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  const result = new Map<string, string>();
  try {
    for (const [key, doc] of items) {
      const single = doc.shapes.length === 1 && !key.startsWith('template:');
      const aspect = single ? 1.5 : 2.1;
      const camera = new T.OrthographicCamera(-10 * aspect, 10 * aspect, 10, -10, 0.01, 1e6);
      renderer.setSize(single ? 180 : 630, single ? 120 : 300);
      const world = scene(),
        content = new T.Group();
      world.add(content);
      doc.view.labels = false;
      populate(content, doc);
      fit(camera, new T.Vector3(), content, catalog.get(key)?.resizePlane ? [3, 14, 9] :
        doc.shapes[0]?.kind.startsWith('spatial.') ? angles.spatial : angles.iso);
      installPanelText(world)(() => renderer.render(world, camera));
      result.set(key, renderer.domElement.toDataURL());
      dispose(world);
    }
    return result;
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
