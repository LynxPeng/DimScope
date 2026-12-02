import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {OpacityTransitions,edgeHoverFactor} from '../src/scene-opacity.ts';

test('hidden objects fade out before leaving rendering, then fade back in',()=>{
  const fades=new OpacityTransitions(),card=new THREE.Mesh(undefined,new THREE.MeshBasicMaterial({transparent:true}));
  fades.set(card,1,true,0);
  fades.set(card,0,false,10);
  assert.equal(card.visible,true);assert.equal(card.material.opacity,1);assert.equal(card.material.depthWrite,false);
  fades.update(70);
  assert.ok(card.material.opacity>0&&card.material.opacity<1);assert.equal(card.visible,true);
  fades.update(130);assert.equal(card.material.opacity,0);assert.equal(card.visible,false);
  fades.set(card,1,true,310);assert.equal(card.visible,true);assert.equal(card.material.opacity,0);
  fades.update(370);assert.ok(card.material.opacity>0&&card.material.opacity<1);
  fades.update(430);assert.equal(card.material.opacity,1);assert.equal(card.material.depthWrite,true);
});

test('rapid reversal starts at the current opacity and duplicate targets do not restart animation',()=>{
  const fades=new OpacityTransitions(),line=new THREE.Line(undefined,new THREE.LineBasicMaterial({transparent:true}));
  fades.set(line,.75,true,0);fades.set(line,0,false,10);fades.update(90);
  const partial=line.material.opacity;
  fades.set(line,.75,true,90);assert.equal(line.material.opacity,partial);
  fades.update(170);assert.ok(line.material.opacity>partial&&line.material.opacity<.75);
  fades.set(line,.75,true,170);fades.update(340);
  assert.equal(line.material.opacity,.75);assert.equal(line.visible,true);
  fades.clear();fades.update(1000);assert.equal(line.material.opacity,.75);
});

test('hover keeps only edges entirely inside the focused plane clear',()=>{
  assert.equal(edgeHoverFactor(null,1,2),1);
  assert.equal(edgeHoverFactor(1,1,1),1);
  assert.ok(edgeHoverFactor(1,1,2)<.1);
  assert.equal(edgeHoverFactor(1,1,2),edgeHoverFactor(1,2,3));
  assert.equal(edgeHoverFactor(1,2,1),edgeHoverFactor(1,2,3));
});
