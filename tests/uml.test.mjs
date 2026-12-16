import { duration, timeX } from '../src/studio/uml/time.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { blank, Editor, parseDiagram, makeShape, connect } from '../src/studio/diagram.ts';
import { modes, symbols } from '../src/studio/uml/schema.ts';
import { applyPlantUml } from '../src/studio/uml/sync.ts';
import { readPlantUml, toPlantUml } from '../src/studio/uml/text.ts';
import { examples } from '../src/studio/uml/panel.ts';

function diagram(mode, code) {
  return applyPlantUml({ ...blank(), mode }, code).doc;
}
function clear(nodes) {
  for (const [i, a] of nodes.entries())
    for (const b of nodes.slice(i + 1)) {
      assert.ok(
        [0, 2].some((k) => Math.abs(a.position[k] - b.position[k]) > (a.size[k] + b.size[k]) / 2),
        a.name + ' overlaps ' + b.name,
      );
    }
}
function roundtrip(doc) {
  const code = toPlantUml(doc);
  const result = applyPlantUml(doc, code);
  assert.equal(result.added.size + result.removed + result.removedLinks, 0);
  assert.equal(toPlantUml(result.doc), code);
  assert.deepEqual(
    result.doc.shapes.map((n) => n.id),
    doc.shapes.map((n) => n.id),
  );
  assert.deepEqual(
    result.doc.links.map((n) => [n.id, n.kind, n.name]),
    doc.links.map((n) => [n.id, n.kind, n.name]),
  );
}
test('every UML mode has a sample and valid declarations and relations', () => {
  assert.equal(modes.size, 14);
  for (const [mode, spec] of modes) {
    const doc = diagram(mode, examples[mode]);
    assert.ok(doc.shapes.length >= 2);
    clear(doc.shapes);
    roundtrip(doc);
    const all = { ...blank(), mode };
    for (const kind of spec.kinds) {
      const def = symbols.get(kind);
      all.shapes.push(makeShape(kind, '名称 "重复"', [0, 0, 0], def.size, '#4466cc'));
    }
    for (const kind of spec.links) {
      const link = connect(all, all.shapes[0].id, all.shapes[1].id, kind);
      link.name = '多行\n关系 "quoted"';
    }
    roundtrip(all);
  }
});

test('retains manual geometry, styles, ports, evidence and routes on code edits, sizes new nodes to fit', () => {
  const base = diagram('class', 'class A\nclass B\nA --> B : call');
  const a = base.shapes[0];
  a.color = '#aa3399';
  a.position = [1.5, 7, 2];
  a.size = [8, 0.35, 6];
  a.data.source = { path: 'a.java' };
  a.ports = [{ id: 'output', position: [4, 0, 0] }];
  const link = base.links[0];
  link.fromPort = 'output';
  link.data.evidence = ['original'];
  link.route = [
    [5.5, 7, 2],
    [7, 0, 2],
  ];
  const code = toPlantUml(base)
    .replace('"A"', '"重命名"')
    .replace('@enduml', 'class Added {\n' + '+ member : int\n'.repeat(16) + '}\nA *-- Added\n@enduml');
  const { doc, added } = applyPlantUml(base, code);
  assert.equal(added.size, 1);
  assert.deepEqual(doc.shapes[0], { ...a, name: '重命名' });
  assert.deepEqual(doc.links[0], link);
  assert.equal(doc.shapes[2].position[1], 7);
  assert.ok(doc.shapes[2].size[2] > 6);
  clear(doc.shapes);
  roundtrip(doc);
});
test('mode constraints, atomic edits, malformed syntax, stale endpoints and old free documents', () => {
  const editor = new Editor(diagram('class', 'class A'));
  const before = editor.doc;
  for (const code of [
    'class A\nactor B',
    'class A\nA -- Missing',
    'class A\nclass A',
    'class A {',
    '@startuml\nclass A',
    '!include bad',
    'A ??? B',
  ])
    assert.throws(() => applyPlantUml(before, code), /第 \d+ 行/);
  assert.throws(() =>
    editor.edit((d) => {
      d.mode = 'sequence';
    }),
  );
  assert.strictEqual(editor.doc, before);
  assert.equal(editor.canUndo, false);
  const free = blank();
  free.shapes.push(makeShape('box', 'cube', [0, 0, 0], [2, 2, 2], '#abcdef'));
  assert.deepEqual(parseDiagram(JSON.stringify(free)), free);
  assert.throws(() => parseDiagram(JSON.stringify({ ...free, mode: 'class' })));
  assert.throws(() => parseDiagram(JSON.stringify({ ...free, mode: 'invalid' })));
});
test('preserves identities across reversed syntax, multiplicities and code removal with undo', () => {
  const doc = diagram('class', 'class Parent\nclass Child\nParent <|-- Child\nParent "1" o-- "0..*" Child');
  assert.equal(doc.links[0].kind, 'inherits');
  assert.equal(doc.links[0].from, doc.shapes[1].id);
  assert.equal(doc.links[1].data.targetMultiplicity, '0..*');
  doc.events.push({ track: 't', start: 1, end: 2, kind: 'event', target: doc.links[0].id, data: {} });
  const editor = new Editor(doc);
  editor.edit((d) => Object.assign(d, applyPlantUml(d, 'class Child').doc));
  assert.equal(editor.doc.links.length + editor.doc.events.length, 0);
  editor.step(-1);
  assert.deepEqual(editor.doc, doc);
  roundtrip(doc);
});
test('implicit lifelines, self messages and inserted calls keep existing message identities', () => {
  const doc = diagram('sequence', 'Alice -> Bob : one\nAlice -> Bob : two\nBob -> Bob : self');
  const next = applyPlantUml(
    doc,
    'Alice -> Bob : zero\nAlice -> Bob : one\nAlice -> Bob : two\nBob -> Bob : self',
  ).doc;
  assert.deepEqual(next.links.slice(1), doc.links);
  roundtrip(next);
});
test('branches, nested packages, states and duplicate display names remain editable', () => {
  const activity = diagram('activity', 'start\nif (OK?) then (yes)\n:pay;\nelse (no)\n:cancel;\nendif\nstop');
  assert.equal(activity.links.length, 6);
  clear(activity.shapes);
  roundtrip(activity);
  const nested = diagram('class', 'package Sales {\nclass "Line" as First\nclass "Line" as Second\n}');
  assert.equal(nested.links.filter((e) => e.kind === 'containment').length, 2);
  roundtrip(nested);
  const state = readPlantUml({ ...blank(), mode: 'state' }, '[*] --> Ready\nReady --> [*]');
  assert.equal(state.nodes.size, 3);
});

test('a timing diagram uses one domain for events and timestamped signals', () => {
  const doc = diagram('timing', examples.timing);
  const span = duration(doc);
  assert.equal(span, 24);
  assert.equal(doc.links[0].data.sent, 10);
  assert.equal(doc.links[0].data.received, 10);
  assert.equal(timeX(doc.shapes[0].size[0], 10, span), timeX(doc.shapes[1].size[0], 10, span));
  assert.throws(() => applyPlantUml(doc, 'binary A\nbinary B\nA@12 -> B@8'), /消息时间/);
});
