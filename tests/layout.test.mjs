import {test} from 'node:test';
import assert from 'node:assert/strict';
import {layoutLayers, routeOnBoard} from '../scripts/reference-layout.ts';
import {directCrossLayer, CARD_WIDTH, CARD_DEPTH} from '../src/layout.ts';

const node = (id, layer = 0) => ({id, name: id.split('.').at(-1), module: id.split('.')[0], layer});
const graph = {nodes: [node('a.A'), node('b.B'), node('a.C'), node('a.D'), node('c.E'), node('c.F'), node('a.Top', 1)], edges: [{source: 'a.A', target: 'a.C', kind: 'references'}, {source: 'a.C', target: 'a.A', kind: 'references'}]};
test('larger module groups do not collapse into a narrow strip or huge layer gap', () => {
  const nodes = [25,8,5,4,4,2].flatMap((n,m)=>Array.from({length:n},(_,i)=>node(`m${m}.C${i}`)));
  nodes.push(node('top.Entry',1));
  const {boards} = layoutLayers({nodes,edges:[]});
  assert.ok(boards[0].depth / boards[0].width < 1.8);
  assert.ok(boards[1].y-boards[0].y <= 24);
});
test('cross-layer connections run directly through the 3D space', () => {
  const source = {x: -8, y: 12, z: -4}, target = {x: 8, y: 0, z: 4};
  const route = directCrossLayer(source, target);
  assert.equal(route.length, 2, 'no side routing or external spine');
  assert.ok(route[0].y > route[1].y);
  assert.ok(route.every(p=>p.x>=source.x && p.x<=target.x && p.z>=source.z && p.z<=target.z));
  assert.equal(route[0].x, source.x + CARD_WIDTH / 2);
  assert.equal(route[1].x, target.x - CARD_WIDTH / 2);
});
test('every layer is a bounded diagram with nonoverlapping class cards', () => {
  const layout = layoutLayers(graph);
  assert.equal(layout.boards.length, 2);
  for (const board of layout.boards) {
    assert.equal(board.ids.length, graph.nodes.filter(n => n.layer === board.layer).length);
    const items = board.ids.map(id => layout.positions.get(id));
    for (const p of items) {
      assert.ok(Math.abs(p.x - board.x) + CARD_WIDTH / 2 < board.width / 2);
      assert.ok(Math.abs(p.z - board.z) + CARD_DEPTH / 2 < board.depth / 2);
      assert.equal(p.y, board.y + .08);
    }
    for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
      assert.ok(Math.abs(items[a].x - items[b].x) > CARD_WIDTH || Math.abs(items[a].z - items[b].z) > CARD_DEPTH);
    }
    for (const group of board.modules) {
      for (const id of group.ids) {
        const p=layout.positions.get(id);
        assert.ok(Math.abs(p.x-group.x)+CARD_WIDTH/2 < group.width/2);
        assert.ok(Math.abs(p.z-group.z)+CARD_DEPTH/2 < group.depth/2);
      }
      for (const other of board.modules) if (other!==group) {
        assert.ok(Math.abs(other.x-group.x)>=(other.width+group.width)/2 || Math.abs(other.z-group.z)>=(other.depth+group.depth)/2);
      }
    }
  }
  assert.deepEqual(layout, layoutLayers({...graph, nodes: [...graph.nodes].reverse()}));
});
test('module diagram puts base above children and keeps both relationship types legible', () => {
  const graph={nodes:['s.Storage','s.JSONStorage','s.MemoryStorage'].map(id=>node(id)),edges:[
    {source:'s.JSONStorage',target:'s.Storage',kind:'inherits'},
    {source:'s.MemoryStorage',target:'s.Storage',kind:'inherits'},
    {source:'s.JSONStorage',target:'s.Storage',kind:'references'}
  ]};
  const {boards,positions}=layoutLayers(graph);
  const base=positions.get('s.Storage'), child=positions.get('s.JSONStorage');
  assert.ok(base.z<child.z);
  assert.equal(base.y,child.y);
  const inheritance=routeOnBoard(child,base,boards[0],positions);
  const reference=routeOnBoard(child,base,boards[0],positions,true);
  assert.notDeepEqual(inheritance,reference);
});
test('planar relation bends avoid intermediate class interiors', () => {
  const layout = layoutLayers(graph), board = layout.boards[0];
  const start = layout.positions.get('a.A'), end = layout.positions.get('c.F');
  const path = routeOnBoard(start, end, board, layout.positions);
  assert.ok(path.length >= 2);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    assert.ok(a.x === b.x || a.z === b.z, 'orthogonal path');
    for (const id of board.ids) {
      const p = layout.positions.get(id);
      if (a.x === b.x) assert.ok(!(Math.abs(a.x-p.x) < CARD_WIDTH/2-.001 && Math.max(Math.min(a.z,b.z),p.z-CARD_DEPTH/2) < Math.min(Math.max(a.z,b.z),p.z+CARD_DEPTH/2)));
      else assert.ok(!(Math.abs(a.z-p.z) < CARD_DEPTH/2-.001 && Math.max(Math.min(a.x,b.x),p.x-CARD_WIDTH/2) < Math.min(Math.max(a.x,b.x),p.x+CARD_WIDTH/2)));
    }
  }
});
