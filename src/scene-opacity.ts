import type * as THREE from 'three';

type Visual = THREE.Object3D & {material: THREE.Material};
type Target = {opacity:number;depthWrite:boolean};
type Transition = Target & {from:number;start:number};
const DURATION=120;

export class OpacityTransitions {
  private targets=new WeakMap<Visual,Target>();
  private active=new Map<Visual,Transition>();

  set(object: Visual, opacity: number, depthWrite: boolean, now: number) {
    const previous=this.targets.get(object);
    if(previous?.opacity===opacity&&previous.depthWrite===depthWrite)return;
    this.targets.set(object,{opacity,depthWrite});
    // New geometry starts in its correct state; interaction changes interpolate.
    if(!previous){
      object.material.opacity=opacity;object.material.depthWrite=depthWrite;object.visible=opacity>0;return;
    }
    if(object.material.opacity===opacity){
      this.active.delete(object);object.material.depthWrite=depthWrite;object.visible=opacity>0;return;
    }
    this.active.set(object,{from:object.material.opacity,opacity,depthWrite,start:now});
    object.visible=true;
    // Transparent geometry must not occlude other layers while it fades.
    object.material.depthWrite=false;
  }
  update(now:number) {
    for(const [object,target] of this.active){
      const t=Math.max(0,Math.min(1,(now-target.start)/DURATION));
      const eased=t*t*(3-2*t);
      object.material.opacity=target.from+(target.opacity-target.from)*eased;
      if(t===1){
        object.material.opacity=target.opacity;object.material.depthWrite=target.depthWrite;
        object.visible=target.opacity>0;this.active.delete(object);
      }
    }
    return this.active.size > 0;
  }
  clear() {
    this.active.clear();this.targets=new WeakMap();
  }
}

export function edgeHoverFactor(hovered: number|null, from: number, to: number) {
  return hovered===null||(from===hovered&&to===hovered)?1:.08;
}
