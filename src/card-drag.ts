import * as THREE from 'three';
import type {Placement} from './diagram-editor';

type Hit={id:string;center:THREE.Vector3};
type Gesture=Hit & {pointer:number;x:number;y:number;plane:THREE.Plane;start:THREE.Vector3|null;
  right:THREE.Vector3;scale:number;value?:Placement};
export class CardDrag {
  enabled=false;
  private gesture?:Gesture;
  get active(){return !!this.gesture;}
  constructor(private canvas:HTMLCanvasElement,private camera:THREE.PerspectiveCamera,
    private ray:(e:PointerEvent)=>THREE.Raycaster,private pick:(ray:THREE.Raycaster)=>Hit|undefined,
    private lock:(locked:boolean)=>void,private preview:(id:string,pos:Placement)=>void,
    private finish:(id:string,pos:Placement|undefined,cancelled:boolean)=>void) {
    canvas.addEventListener('pointerdown',this.down,true);
    canvas.addEventListener('pointermove',this.move,true);
    canvas.addEventListener('pointerup',this.up,true);
    canvas.addEventListener('pointercancel',this.abort,true);
    canvas.addEventListener('lostpointercapture',this.abort,true);
    window.addEventListener('blur',this.cancel);
  }
  private down=(e:PointerEvent)=>{
    if(!this.enabled||this.active||!e.isPrimary||e.button!==0)return;
    const ray=this.ray(e),hit=this.pick(ray);
    if(!hit)return;
    const center=hit.center.clone(),plane=new THREE.Plane(new THREE.Vector3(0,1,0),-center.y);
    const start=Math.abs(ray.ray.direction.y)>.15?ray.ray.intersectPlane(plane,new THREE.Vector3()):null;
    const right=new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld,0).setY(0).normalize();
    const scale=2*center.distanceTo(this.camera.position)*Math.tan(THREE.MathUtils.degToRad(this.camera.fov/2))/this.canvas.clientHeight;
    this.gesture={id:hit.id,center,x:e.clientX,y:e.clientY,pointer:e.pointerId,plane,start,right,scale};
    e.stopImmediatePropagation();this.lock(true);this.canvas.setPointerCapture(e.pointerId);
  };
  private move=(e:PointerEvent)=>{
    const g=this.gesture;if(!g||g.pointer!==e.pointerId)return;
    e.stopImmediatePropagation();
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.value&&Math.hypot(dx,dy)<4)return;
    const pos=g.center.clone();
    if(g.start){
      const ray=this.ray(e).ray;if(Math.abs(ray.direction.y)<.05)return;
      const hit=ray.intersectPlane(g.plane,new THREE.Vector3());if(!hit)return;
      pos.add(hit.sub(g.start));
    }else{
      // The ray is nearly parallel to the diagram when viewed from the side.
      pos.addScaledVector(g.right,dx*g.scale);
      pos.addScaledVector(new THREE.Vector3(-g.right.z,0,g.right.x),dy*g.scale);
    }
    g.value={x:pos.x,z:pos.z};this.preview(g.id,g.value);
  };
  private up=(e:PointerEvent)=>{
    if(this.gesture?.pointer!==e.pointerId)return;
    this.move(e);e.stopImmediatePropagation();this.release(false);
  };
  private abort=(e:PointerEvent)=>{if(this.gesture?.pointer===e.pointerId)this.cancel();};
  cancel=()=>this.release(true);
  private release(cancelled:boolean){
    const g=this.gesture;if(!g)return;
    this.gesture=undefined;this.lock(false);
    if(this.canvas.hasPointerCapture(g.pointer))this.canvas.releasePointerCapture(g.pointer);
    this.finish(g.id,g.value,cancelled);
  }
  dispose(){
    this.cancel();window.removeEventListener('blur',this.cancel);
    this.canvas.removeEventListener('pointerdown',this.down,true);
    this.canvas.removeEventListener('pointermove',this.move,true);
    this.canvas.removeEventListener('pointerup',this.up,true);
    this.canvas.removeEventListener('pointercancel',this.abort,true);
    this.canvas.removeEventListener('lostpointercapture',this.abort,true);
  }
}
