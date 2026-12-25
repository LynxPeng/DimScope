import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  blank,
  makeShape,
  connect,
  moveShapes,
  parseDiagram,
  wrapSpace,
  unwrapSpace,
  visibleSpaces,
  duplicateSpace,
  Editor,
} from '../src/studio/diagram.ts';
import {
  dims,
  lateInputs,
  removeTask,
  validPredecessors,
  count,
  coordinates,
  meshPoint,
  defaults,
  chartSize,
  chartKinds,
  members,
  swap,
  schedule,
  transfers,
  conflicts,
  exampleTasks,
  span,
} from '../src/studio/spatial/model.ts';

test('saved comparison uses two aligned spaces with a common cut and different GPU 1 activity', () => {
  const file = new URL('../docs/examples/serial-overlap.dimscope', import.meta.url);
  const d = parseDiagram(readFileSync(file, 'utf8'));
  const [upper, lower] = d.shapes
    .filter((n) => n.kind === 'spatial.streams')
    .sort((a, b) => b.position[1] - a.position[1]);
  assert.notEqual(upper.spaceId, lower.spaceId);
  assert.equal(upper.position[0], lower.position[0]);
  assert.equal(upper.size[0], lower.size[0]);
  for (const [node, duration, lanes] of [
    [upper, 13, [1]],
    [lower, 10, [1, 0]],
  ]) {
    const c = node.data.chart;
    assert.equal(c.slice, 7.5);
    assert.equal(span(c), duration);
    assert.deepEqual(lateInputs(c), []);
    assert.deepEqual(conflicts(c), []);
    const active = c.tasks.filter((t) => t.gpu === 1 && t.start <= c.slice && c.slice < t.start + t.duration);
    assert.deepEqual(
      active.map((t) => t.stream),
      lanes,
    );
  }
});

test('swapping any two display axes does not renumber ranks or change group membership', () => {
  for (const three of [false, true]) {
    const c = defaults('mesh', three);
    assert.equal(count(c), three ? 32 : 16);
    for (const axis of dims) {
      c.group = axis;
      for (let rank = 0; rank < count(c); rank++) {
        c.rank = rank;
        const expected = Array.from({ length: count(c) }, (_, i) => i).filter((i) =>
          dims.every((d) => d === axis || coordinates(c, i)[d] === coordinates(c, rank)[d]),
        );
        assert.deepEqual(members(c), expected);
        swap(c, 3, axis);
        assert.deepEqual(members(c), expected);
        assert.equal(new Set(expected.map((i) => meshPoint(c, i).join())).size, expected.length);
      }
    }
  }
});
test('pipeline orders obey stage dependencies and each stage executes at most one job at a time', () => {
  for (let stages = 2; stages <= 6; stages++)
    for (let batches = 2; batches <= 8; batches++)
      for (const plan of ['gpipe', '1f1b']) {
        const jobs = schedule(stages, batches, plan);
        assert.equal(jobs.length, 2 * stages * batches);
        assert.equal(Math.max(...jobs.map((j) => j.end)), 2 * (stages + batches - 1));
        assert.equal(new Set(jobs.map((j) => j.stage + '-' + j.start)).size, jobs.length);
        for (let i = 0; i < batches; i++) {
          const path = jobs.filter((j) => j.batch === i).sort((a, b) => a.start - b.start);
          assert.equal(path.length, stages * 2);
          for (const [k, j] of path.entries()) {
            assert.equal(j.kind, k < stages ? 'F' : 'B');
            assert.equal(j.stage, k < stages ? k : 2 * stages - k - 1);
            if (k) assert.ok(j.start >= path[k - 1].end);
          }
        }
      }
  assert.deepEqual(
    schedule(3, 4, '1f1b')
      .filter((j) => j.stage === 0)
      .map((j) => j.kind),
    ['F', 'F', 'F', 'B', 'F', 'B', 'B', 'B'],
  );
});
test('all-reduce sends each partial result to the next device and broadcasts the final owner’s result', () => {
  for (let n = 3; n <= 8; n++) {
    const edges = transfers(n);
    assert.equal(edges.length, 2 * n * (n - 1));
    for (let i = 0; i < n; i++) {
      const path = edges.filter((e) => e.shard === i);
      assert.equal(path[0].from, i);
      for (const [j, e] of path.entries()) {
        if (j) assert.equal(e.from, path[j - 1].to);
        assert.equal(e.reduce, j < n - 1);
        assert.equal(e.step, j);
      }
      assert.equal(new Set(path.slice(n - 2).map((t) => t.to)).size, n);
    }
  }
});
test('overlap across streams is allowed, simultaneous tasks on one stream are flagged', () => {
  const c = defaults('streams');
  assert.equal(span(c), 10);
  assert.deepEqual(conflicts(c), []);
  c.tasks = exampleTasks(false);
  assert.equal(span(c), 13);
  c.tasks[4].start = 11;
  assert.deepEqual(conflicts(c), [3, 4]);
});
test('task dependencies detect early launches, reject cycles and follow renumbering', () => {
  const c = defaults('streams');
  assert.ok(validPredecessors(c.tasks));
  assert.deepEqual(lateInputs(c), []);
  c.tasks[6].duration = 6;
  assert.deepEqual(lateInputs(c), [2, 7, 8]);
  c.tasks[1].after = [2];
  assert.equal(validPredecessors(c.tasks), false);
  removeTask(c);
  assert.ok(validPredecessors(c.tasks));
  assert.deepEqual(c.tasks[3].after, [2]);
  assert.deepEqual(c.tasks[6].after, [1, 5]);
});
test('spatial parameters round-trip, malformed values and cycles are refused before rendering', () => {
  const d = blank();
  for (const type of chartKinds) {
    const chart = defaults(type);
    d.shapes.push(makeShape('spatial.' + type, type, [0, 0, 0], chartSize(chart), '#2175e4', { chart }));
  }
  assert.deepEqual(parseDiagram(JSON.stringify(d)), d);
  for (const [type, change] of [
    ['mesh', { axes: ['PP', 'TP', 'PP', 'CP'] }],
    ['mesh', { counts: { TP: 8, PP: 8, DP: 8, CP: 8 } }],
    ['pipeline', { stages: 0 }],
    ['streams', { tasks: [] }],
    ['ring', { count: 1e7 }],
    ['sync', { rank: 16 }],
  ]) {
    const copy = structuredClone(d);
    Object.assign(copy.shapes.find((n) => n.data.chart.type === type).data.chart, change);
    assert.throws(() => parseDiagram(JSON.stringify(copy)));
  }
  const space = wrapSpace(d, new Set([d.shapes[0].id]));
  space.spaceId = space.id;
  assert.throws(() => parseDiagram(JSON.stringify(d)));
});
test('nested spaces move once, fold without losing routes, duplicate internal links, and undo', () => {
  const d = blank();
  const [a, b, c] = [0, 2, 6].map((x) => makeShape('box', 'node', [x, 0, 0], [1, 1, 1], '#2175e4'));
  d.shapes.push(a, b, c);
  const ab = connect(d, a.id, b.id);
  ab.route = [
    [0, 0, 0],
    [2, 0, 0],
  ];
  const bc = connect(d, b.id, c.id);
  const inner = wrapSpace(d, new Set([a.id, b.id]));
  const outer = wrapSpace(d, new Set([inner.id]));
  moveShapes(d, new Set([outer.id, inner.id, a.id]), [1, 1, 1]);
  assert.deepEqual(a.position, [1, 1, 1]);
  assert.deepEqual(ab.route, [
    [1, 1, 1],
    [3, 1, 1],
  ]);
  outer.data.folded = true;
  const view = visibleSpaces(d);
  assert.equal(view.shapes.length, 2);
  assert.equal(view.links.length, 1);
  assert.equal(view.links[0].from, outer.id);
  assert.equal(bc.from, b.id);
  const copy = duplicateSpace(d, outer);
  assert.equal(d.links.length, 3);
  assert.ok(d.shapes.some((n) => n.spaceId === copy));
  assert.deepEqual(parseDiagram(JSON.stringify(d)), d);
  const e = new Editor(d);
  e.edit((doc) => unwrapSpace(doc, inner));
  assert.equal(e.doc.shapes[0].spaceId, outer.id);
  e.step(-1);
  assert.equal(e.doc.shapes[0].spaceId, inner.id);
});
