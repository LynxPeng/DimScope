import * as T from 'three';
import { VectorMesh, installPanelText } from '../vector-text';
import { catalog, caption, linkTypes } from './catalog.ts';
import type { Diagram, Link, Shape, Vec } from './diagram.ts';

export function dispose(root: T.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof VectorMesh) obj.disposeText();
    if (obj instanceof T.Mesh || obj instanceof T.Line || obj instanceof T.Sprite) {
      if (!(obj instanceof T.Sprite)) obj.geometry.dispose();
      for (const m of [obj.material].flat()) {
        m.map?.dispose();
        m.dispose();
      }
    }
  });
  root.clear();
}

export function shapeObject(n: Shape, labels: boolean) {
  const type = catalog.get(n.kind) ?? catalog.get('box')!;
  const root = new T.Group();
  root.userData.id = n.id;
  root.position.fromArray(n.position);
  root.add(type.draw(n));
  if (labels && type.label !== false && n.name) {
    const label = caption(n.name);
    label.position.y = n.size[1] / 2 + 0.7;
    root.add(label);
  }
  return root;
}

function shapeSignature(n: Shape, labels: boolean) {
  return [n, labels];
}

// A live resize uses the same layout as opening a saved node. Keep the last
// preview on commit so the outlines remain visible until Troika finishes.
export function resizeObject(n: Shape, labels: boolean) {
  const root = shapeObject(n, labels);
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

export function linkObject(e: Link, nodes: Map<string, Shape>, selected: boolean) {
  const a = nodes.get(e.from)!,
    b = nodes.get(e.to)!;
  const points = e.route?.map((p) => new T.Vector3(...p)) ?? [
    endpoint(a, b, e.fromPort),
    endpoint(b, a, e.toPort),
  ];
  const style = linkTypes.get(e.kind) ?? linkTypes.get('arrow')!;
  const color = selected ? '#fa7623' : e.color;
  const group = new T.Group();
  group.userData.id = e.id;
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
  if (style.arrow) {
    const end = points.at(-1)!,
      dir = end.clone().sub(path.getPoint(0.999)).normalize();
    const h = Math.min(length * 0.38, 0.48);
    const arrow = new T.Mesh(new T.ConeGeometry(h * 0.45, h, 16), new T.MeshBasicMaterial({ color }));
    arrow.position.copy(end).addScaledVector(dir, -h / 2);
    arrow.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir);
    group.add(arrow);
  }
  if (e.name) {
    const text = caption(e.name, color);
    text.position.copy(path.getPoint(0.5));
    text.position.y += 0.42;
    group.add(text);
  }
  return group;
}
export const angles: Record<string, Vec> = {
  iso: [8, 10, 15],
  front: [0, 0, 1],
  side: [1, 0, 0],
  top: [0, 1, 0.0001],
};

export function fit(camera: T.OrthographicCamera, target: T.Vector3, content: T.Object3D, angle?: Vec) {
  const direction = angle ? new T.Vector3(...angle) : camera.position.clone().sub(target);
  const bounds = new T.Box3().setFromObject(content);
  bounds.getCenter(target);
  camera.position
    .copy(target)
    .addScaledVector(direction.normalize(), Math.max(120, bounds.getSize(new T.Vector3()).length() * 2));
  camera.far = camera.position.distanceTo(target) * 3;
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const projected = new T.Box3();
  for (const item of content.children) {
    const box = new T.Box3().setFromObject(item);
    if (!box.isEmpty()) projected.union(box.applyMatrix4(camera.matrixWorldInverse));
  }
  const size = projected.getSize(new T.Vector3());
  camera.zoom = content.children.length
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
  for (const n of doc.shapes)
    update(n.id, shapeSignature(n, doc.view.labels), () => shapeObject(n, doc.view.labels));
  for (const link of doc.links) {
    const a = nodes.get(link.from)!,
      b = nodes.get(link.to)!;
    update(
      link.id,
      [link, selected === link.id, a.position, a.size, a.ports, b.position, b.size, b.ports],
      () => linkObject(link, nodes, selected === link.id),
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
      const single = doc.shapes.length === 1;
      const aspect = single ? 1.5 : 2.1;
      const camera = new T.OrthographicCamera(-10 * aspect, 10 * aspect, 10, -10, 0.01, 1e6);
      renderer.setSize(single ? 180 : 630, single ? 120 : 300);
      const world = scene(),
        content = new T.Group();
      world.add(content);
      doc.view.labels = false;
      populate(content, doc);
      fit(camera, new T.Vector3(), content, key === 'uml' ? [3, 14, 9] : angles.iso);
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
