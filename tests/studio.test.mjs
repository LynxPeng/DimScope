import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, makeShape, connect, remove, parseDiagram, Editor } from '../src/studio/diagram.ts';

function example() {
  const d = blank('并行计算');
  d.shapes.push(...['a', 'b'].map((name) => makeShape('future.gpu', name, [0, 0, 0], [1, 1, 1], '#2364ff')));
  d.shapes[0].ports = [{ id: 'out', position: [1, 0, 0] }];
  d.camera = { direction: [0, 0, 1], target: [0, 2, 0], zoom: 1.25 };
  const edge = connect(d, d.shapes[0].id, d.shapes[1].id);
  edge.fromPort = 'out';
  d.events.push({ track: 'gpu0', start: 1, end: 2, target: edge.id, kind: 'sync', data: { bytes: 8192 } });
  return d;
}

test('custom shapes, endpoints and timing metadata survive a file round trip', () => {
  const doc = example();
  assert.deepEqual(parseDiagram(JSON.stringify(doc)), doc);
});

test('delete tracks connected links and events, undo restores them, presentation cannot mutate', () => {
  const state = new Editor(example());
  const id = state.doc.shapes[0].id;
  state.edit((d) => remove(d, id));
  assert.equal(state.doc.links.length + state.doc.events.length, 0);
  state.step(-1);
  assert.equal(state.doc.events.length, 1);
  state.presenting = true;
  state.edit((d) => remove(d, id));
  state.step(1);
  assert.equal(state.doc.shapes.length, 2);
  state.presenting = false;
  state.step(1);
  assert.equal(state.doc.shapes.length, 1);
});

test('reject malformed positions, stale endpoints, duplicate IDs and unsupported versions', () => {
  for (const change of [
    (d) => (d.shapes[0].position = [0]),
    (d) => (d.links[0].to = 'gone'),
    (d) => (d.shapes[1].id = d.shapes[0].id),
    (d) => (d.version = 42),
    (d) => (d.camera.zoom = -1),
    (d) => (d.events[0].start = 3),
    (d) => (d.links[0].fromPort = 'missing'),
  ]) {
    const doc = example();
    change(doc);
    assert.throws(() => parseDiagram(JSON.stringify(doc)));
  }
});
