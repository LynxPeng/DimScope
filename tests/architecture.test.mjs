import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyArchitecture} from '../src/architecture-data.ts';

test('architecture view maps modules without changing parsed relations or dependency depth', () => {
  const graph = {commit:'abc', nodes:[{id:'a.A',module:'a',layer:2},{id:'a.B',module:'a',layer:2},{id:'b.C',module:'b',layer:0}], edges:[{source:'a.A',target:'b.C',kind:'references'}], stats:{layers:3}};
  const plan = {id:'plan', payload:{layers:[{id:'low',name:'基础',order:0},{id:'high',name:'应用',order:1}], assignments:[{module_id:'a',layer_id:'low'},{module_id:'b',layer_id:'high'}]}};
  const result = applyArchitecture(graph, plan);
  assert.deepEqual(result.nodes.map(n=>n.layer), [0,0,1]);
  assert.deepEqual(graph.nodes.map(n=>n.layer), [2,2,0]);
  assert.deepEqual(result.edges,graph.edges);
  assert.equal(result.nodes[0].dependencyLayer,2);
  assert.equal(result.architectureId,'plan');
  assert.throws(()=>applyArchitecture(graph,{...plan,payload:{...plan.payload,assignments:[]}}));
});
