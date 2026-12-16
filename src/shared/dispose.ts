import * as T from 'three';
import { VectorMesh } from '../vector-text';

// Use only for subtrees that own their resources. City buildings share
// geometry and facade textures, so their materials are released separately.
export function dispose(root: T.Object3D) {
  const materials = new Set<T.Material>();
  const geometries = new Set<T.BufferGeometry>();
  root.traverse(object => {
    if (object instanceof VectorMesh) object.disposeText();
    if (object instanceof T.Light) object.shadow?.dispose();
    if (object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points || object instanceof T.Sprite) {
      if (!(object instanceof T.Sprite)) geometries.add(object.geometry);
      for (const material of [object.material].flat()) materials.add(material);
    }
  });
  for (const material of materials) {
    if ('map' in material && material.map instanceof T.Texture) material.map.dispose();
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  root.clear();
}
