import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ClassNode, Graph, Edge } from './types';
import {CARD_WIDTH, CARD_DEPTH} from './layout';
import {manualRoute} from './diagram-editor';
import {CardDrag} from './card-drag';
import type {Placement} from './diagram-editor';
import type {Board,Point,ModuleGroup} from './layout';
import {edgeKey} from './elk-layout';
import type {PlaneLayout} from './elk-layout';
import {displayRoute} from './layout-display';
import type {LayerSelection} from './layer-range';
import {OpacityTransitions,edgeHoverFactor} from './scene-opacity';

const COLORS = ['#177f91', '#7359ac', '#bd7a2b', '#3e7cbb', '#b05f79', '#54865c'];
const HOVER_MIN_POLAR_ANGLE = THREE.MathUtils.degToRad(30);

type VisualEdge=Pick<Edge,'source'|'target'|'kind'>&{object:THREE.Group};

export class ClassScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1500);
  readonly scene = new THREE.Scene();
  readonly controls: OrbitControls;
  private content = new THREE.Group();
  private sprites = new Map<string, THREE.Sprite | THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>();
  private edgeObjects:VisualEdge[]=[];
  private movingPackage?:ModuleGroup;
  private members=new Set<string>();
  private incident:VisualEdge[]=[];
  private drag:CardDrag;
  private positions = new Map<string, THREE.Vector3>();
  private graph?: Graph;
  private layout?: PlaneLayout;
  private frame = 0;
  private observer: ResizeObserver;
  private viewportVisible = false;
  private pendingFit?: { front: boolean };
  private selected = '';
  private query = '';
  private onlyNeighbors = false;
  private showInheritance = true;
  private showReferences = true;
  private changes = new Map<string, string>();
  private horizontal = true;
  private spatial = false;
  private activeRange: LayerSelection = null;
  private boards: Board[] = [];
  private boardObjects = new Map<number, THREE.Group>();
  private hoveredLayer: number | null = null;
  private hoverPointer: THREE.Vector2 | null = null;
  private hoverDirty = false;
  private navigating = false;
  private pickRay = new THREE.Raycaster();
  private opacityTransitions = new OpacityTransitions();
  private hoverLabel: HTMLDivElement;
  private leaveHover = () => {this.hoverPointer=null;this.hoverDirty=false;this.setHoveredLayer(null);};
  private down: {x: number; y: number; pointer: number} | null = null;
  private primaryClicks = 0;
  private fpsStart = performance.now();
  private frames = 0;

  constructor(private host: HTMLElement, private onSelect: (id: string) => void, private onLayerDoubleClick: (layer: number | null) => void, private onMetrics: (fps: number, calls: number) => void, onMove:(id:string,p:Placement)=>void,private onPackage:(id:string,delta?:Placement)=>void) {
    this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: false});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor('#eaf0f6');
    this.renderer.domElement.setAttribute('aria-label', '三维 UML 类图。拖动旋转，滚轮缩放，右键平移。双击平面聚焦，双击空白恢复全图。');
    this.renderer.domElement.tabIndex = 0;
    this.host.append(this.renderer.domElement);
    this.hoverLabel=document.createElement('div');this.hoverLabel.className='plane-hover-label';this.hoverLabel.hidden=true;
    this.hoverLabel.setAttribute('role','status');this.host.append(this.hoverLabel);
    this.host.dataset.hoverLayer='none';
    this.host.dataset.orientation = 'horizontal';
    this.host.dataset.layer = 'all';
    this.camera.position.set(18, 18, 30);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 180;
    this.controls.maxPolarAngle = Math.PI * .9;
    this.controls.addEventListener('start',()=>{this.navigating=true;this.setHoveredLayer(null);});
    this.controls.addEventListener('end',()=>{this.navigating=false;this.hoverDirty=true;});
    this.controls.addEventListener('change',()=>{this.hoverDirty=true;});
    this.scene.add(this.content);
    this.observer = new ResizeObserver(() => {
      this.leaveHover();
      const {width, height} = this.host.getBoundingClientRect();
      this.viewportVisible = width > 0 && height > 0;
      if (!this.viewportVisible) return;
      this.renderer.setSize(width, height);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      if (this.pendingFit) this.fit(this.pendingFit.front);
    });
    this.observer.observe(this.host);
    this.renderer.domElement.addEventListener('pointermove',e=>{
      if(this.down?.pointer===e.pointerId&&Math.hypot(e.clientX-this.down.x,e.clientY-this.down.y)>5)this.down=null;
      if(e.pointerType==='touch'){this.leaveHover();return;}
      this.hoverPointer=this.canvasPointer(e);
      this.hoverDirty=true;
    });
    this.renderer.domElement.addEventListener('pointerleave',this.leaveHover);
    this.renderer.domElement.addEventListener('pointercancel',()=>{
      this.down=null;this.primaryClicks=0;this.leaveHover();
    });
    window.addEventListener('blur',this.leaveHover);
    this.renderer.domElement.addEventListener('pointerdown', e => {
      if(e.button===0&&e.isPrimary)this.down={x:e.clientX,y:e.clientY,pointer:e.pointerId};
    });
    this.renderer.domElement.addEventListener('pointerup', e => {
      if(e.button!==0||!e.isPrimary)return;
      const down=this.down;this.down=null;
      if(down?.pointer!==e.pointerId||Math.hypot(e.clientX-down.x,e.clientY-down.y)>5){this.primaryClicks=0;return;}
      this.primaryClicks=Math.min(2,this.primaryClicks+1);
      const ray=this.rayAt(this.canvasPointer(e));
      const hit=ray.intersectObjects([...this.sprites.values()].filter(s=>s.userData.filteredVisible),false)[0];
      const box=this.hitPackage(ray,hit?.distance);
      if(box)this.onPackage(box.block.ids[0]);else if(hit)this.onSelect(hit.object.userData.id);
    });
    this.renderer.domElement.addEventListener('dblclick', e => {
      // OrbitControls captures the pointer, so a native double-click may include a drag.
      const valid=this.primaryClicks===2;this.primaryClicks=0;
      if(e.button!==0||!valid||!this.graph?.nodes.length)return;
      const layer=this.pickLayer(this.canvasPointer(e));
      this.leaveHover();
      this.onLayerDoubleClick(layer);
    });
    this.drag=new CardDrag(this.renderer.domElement,this.camera,e=>this.rayAt(this.canvasPointer(e)),ray=>{
      const hit=ray.intersectObjects([...this.sprites.values()].filter(s=>s.userData.filteredVisible),false)[0];
      const box=this.hitPackage(ray,hit?.distance);
      if(box){
        const {block,center}=box;
        this.movingPackage=block;this.members=new Set(block.ids);
        this.incident=this.edgeObjects.filter(e=>this.members.has(e.source)||this.members.has(e.target));
        this.onPackage(block.ids[0]);
        return {id:block.ids[0],center};
      }
      if(!hit)return;
      const id=String(hit.object.userData.id);
      this.incident=this.edgeObjects.filter(edge=>edge.source===id||edge.target===id);
      return {id,center:this.positions.get(id)!};
    },locked=>{
      this.primaryClicks=0;this.down=null;this.leaveHover();this.controls.enabled=!locked;
      this.host.dataset.dragging=String(locked);
    },(id,p)=>{
      if(this.movingPackage){this.previewPackage(this.movingPackage,p);return;}
      const point={...this.layout!.positions.get(id)!,...p},sprite=this.sprites.get(id)!;
      sprite.position.set(p.x,sprite.position.y,p.z);
      const at=(key:string)=>key===id?point:this.layout!.positions.get(key)!;
      for(const edge of this.incident)this.edgeGeometry(edge,manualRoute(at(edge.source),at(edge.target)));
    },(id,p,cancelled)=>{
      const block=this.movingPackage;
      if(block){
        if(p)this.previewPackage(block,block);
        this.movingPackage=undefined;this.members.clear();this.incident=[];
        if(!cancelled&&p)this.onPackage(id,{x:p.x-block.x,z:p.z-block.z});
        return;
      }
      this.incident=[];
      if(cancelled){if(p)this.applyPlacement(this.layout!,id);return;}
      if(p)onMove(id,p);
      this.onSelect(id);
    });
    this.animate();
  }

  private hitPackage(ray:THREE.Raycaster,cardDistance=Infinity){
    let nearest=cardDistance,best:{block:ModuleGroup;center:THREE.Vector3}|undefined;
    const point=new THREE.Vector3();
    for(const board of this.boards)if(this.includesLayer(board.layer)){
      for(const block of board.modules){
        const y=block.y??board.y;
        if(!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-y),point))continue;
        if(Math.abs(point.x-block.x)>block.width/2||Math.abs(point.z-block.z)>block.depth/2)continue;
        const d=ray.ray.origin.distanceTo(point);
        if(d+.12<nearest){nearest=d;best={block,center:new THREE.Vector3(block.x,y,block.z)};}
      }
    }
    return best;
  }
  private previewPackage(block:ModuleGroup,p:Placement){
    const dx=p.x-block.x,dz=p.z-block.z;
    const layer=this.sprites.get(block.ids[0])!.userData.layer;
    for(const obj of this.boardObjects.get(layer)!.children)if(obj.userData.packageId===block.ids[0]){
      obj.position.x=obj.userData.homeX+dx;obj.position.z=obj.userData.homeZ+dz;
    }
    for(const id of block.ids){
      const home=this.positions.get(id)!,sprite=this.sprites.get(id)!;
      sprite.position.set(home.x+dx,home.y,home.z+dz);
    }
    const at=(id:string)=>{const home=this.layout!.positions.get(id)!;
      return this.members.has(id)?{...home,x:home.x+dx,z:home.z+dz}:home;};
    for(const e of this.incident){
      if(this.members.has(e.source)&&this.members.has(e.target))e.object.position.set(dx,0,dz);
      else this.edgeGeometry(e,dx||dz?manualRoute(at(e.source),at(e.target)):this.layout!.routes.get(edgeKey(e))!);
    }
  }
  highlightPackage(id:string){
    for(const board of this.boardObjects.values())for(const obj of board.children){
      if(obj instanceof THREE.LineLoop&&obj.userData.packageId!==undefined)
        obj.material.color.set(obj.userData.packageId===id?'#fa790d':obj.userData.normalColor);
    }
  }

  private animate = () => {
    this.frame = requestAnimationFrame(this.animate);
    if (document.hidden || !this.viewportVisible) return;
    this.controls.update();
    if(this.hoverDirty&&!this.navigating){this.hoverDirty=false;this.updateHover();}
    this.opacityTransitions.update(performance.now());
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    const now = performance.now();
    if (now - this.fpsStart > 1000) {
      this.onMetrics(Math.round(this.frames * 1000 / (now - this.fpsStart)), this.renderer.info.render.calls);
      this.frames = 0; this.fpsStart = now;
    }
  };

  private clear() {
    this.opacityTransitions.clear();
    this.hoveredLayer=null;this.host.dataset.hoverLayer='none';this.hoverLabel.hidden=true;this.hoverDirty=true;
    this.disposeObjects(this.content);
    this.content.clear(); this.sprites.clear(); this.edgeObjects = []; this.boardObjects.clear();
  }

  private disposeObjects(root:THREE.Object3D){
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    root.traverse(object => {
      if (object instanceof THREE.Sprite) materials.add(object.material);
      else if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
        geometries.add(object.geometry);
        (Array.isArray(object.material) ? object.material : [object.material]).forEach(m => materials.add(m));
      }
    });
    materials.forEach(m => {const map = (m as THREE.SpriteMaterial).map; map?.dispose(); m.dispose();});
    geometries.forEach(g => g.dispose());
  }

  setGraph(graph: Graph, changes: Map<string, string>, reset: boolean, layout: PlaneLayout,fitView=true) {
    this.drag.cancel();this.clear();
    this.graph = graph; this.changes = changes;
    if (reset) {this.selected = ''; this.activeRange = null;}
    this.layout = layout;
    this.boards = layout.boards;
    this.spatial = this.boards.some(board=>board.modules.some(module=>module.y!==undefined));
    this.positions.clear();
    for (const [id, p] of layout.positions) this.positions.set(id, new THREE.Vector3(p.x, p.y + (this.horizontal ? 0 : CARD_DEPTH / 2), p.z));
    if (!this.boards.some(b => this.includesLayer(b.layer))) this.activeRange = null;
    this.updateRangeAttribute();
    const modules = [...new Set(graph.nodes.map(n => n.module))].sort();
    for (const node of graph.nodes) {
      const sprite = this.card(node, COLORS[modules.indexOf(node.module) % COLORS.length]);
      sprite.position.copy(this.positions.get(node.id)!);
      sprite.scale.set(CARD_WIDTH, CARD_DEPTH, 1);
      sprite.userData = {id: node.id,layer:node.layer};
      this.content.add(sprite); this.sprites.set(node.id, sprite);
    }
    for (const board of this.boards) {
      const group = this.drawBoard(board); this.content.add(group); this.boardObjects.set(board.layer, group);
    }
    for(const edge of graph.edges){
      const group=new THREE.Group(), color=edge.kind==='references'?'#177f91':'#7359ac';
      const material=edge.kind==='inherits'?new THREE.LineBasicMaterial({color,transparent:true}):
        new THREE.LineDashedMaterial({color,dashSize:.18,gapSize:.12,transparent:true});
      group.add(new THREE.Line(new THREE.BufferGeometry(),material));
      group.add(new THREE.Line(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color,transparent:true})));
      const visual={object:group,...edge};
      this.edgeGeometry(visual,layout.routes.get(edgeKey(edge))!);
      this.content.add(group);this.edgeObjects.push(visual);
    }
    this.applyFilter();
    if (fitView&&(reset || this.activeRange !== null)) this.fit(this.isSinglePlane()&&!this.spatial);
  }

  private edgeGeometry(edge:VisualEdge,route:Point[]){
    const points=displayRoute(route,this.horizontal).map(p=>new THREE.Vector3(p.x,p.y,p.z));
    const end=points.at(-1)!,dir=end.clone().sub(points.at(-2)!).normalize();
    let side=new THREE.Vector3().crossVectors(dir,this.horizontal?new THREE.Vector3(0,1,0):new THREE.Vector3(0,0,1)).normalize();
    if(side.lengthSq()<.1)side=new THREE.Vector3(1,0,0);
    const tail=end.clone().addScaledVector(dir,-.55);
    const head=[tail.clone().addScaledVector(side,.24),end,tail.clone().addScaledVector(side,-.24)];
    if(edge.kind!=='references')head.push(head[0]);
    const [line,arrow]=edge.object.children as THREE.Line[];
    line.geometry.dispose();arrow.geometry.dispose();
    line.geometry=new THREE.BufferGeometry().setFromPoints([...points.slice(0,-1),end.clone().addScaledVector(dir,-.45)]);
    arrow.geometry=new THREE.BufferGeometry().setFromPoints(head);
    line.computeLineDistances();
  }
  setEditing(value:boolean){
    this.drag.cancel();this.drag.enabled=value;
    this.host.dataset.editing=String(value);
  }
  applyPlacement(layout:PlaneLayout,id:string){
    const node=this.graph?.nodes.find(n=>n.id===id);
    if(!node)return;
    const point=layout.positions.get(id)!,position=this.positions.get(id)!;
    position.set(point.x,point.y+(this.horizontal?0:CARD_DEPTH/2),point.z);
    this.sprites.get(id)!.position.copy(position);
    for(const edge of this.edgeObjects)if(edge.source===id||edge.target===id)
      this.edgeGeometry(edge,layout.routes.get(edgeKey(edge))!);
    const board=layout.boards.find(b=>b.layer===node.layer)!;
    if(board!==this.boards.find(b=>b.layer===node.layer)){
      const old=this.boardObjects.get(board.layer)!;this.content.remove(old);this.disposeObjects(old);
      const group=this.drawBoard(board);this.content.add(group);this.boardObjects.set(board.layer,group);
    }
    this.layout=layout;this.boards=layout.boards;
    this.applyFilter();
  }
  updateCard(graph:Graph,node:ClassNode){
    this.graph=graph;
    const old=this.sprites.get(node.id)!;
    const modules=[...new Set(graph.nodes.map(n=>n.module))].sort();
    const next=this.card(node,COLORS[modules.indexOf(node.module)%COLORS.length]);
    next.position.copy(old.position);next.scale.copy(old.scale);next.userData={...old.userData};
    this.content.remove(old);this.disposeObjects(old);this.content.add(next);this.sprites.set(node.id,next);this.applyFilter();
  }

  private drawBoard(board: Board) {
    const {width, depth, x, y, z, layer} = board;
    const group = new THREE.Group();
    if(!this.spatial)group.add(this.boardSurface(width,depth,x,y,z,layer,true));
    const border = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x-width/2,y+.015,z-depth/2),new THREE.Vector3(x+width/2,y+.015,z-depth/2),
      new THREE.Vector3(x+width/2,y+.015,z+depth/2),new THREE.Vector3(x-width/2,y+.015,z+depth/2)
    ]),new THREE.LineBasicMaterial({color:'#afc4d7',opacity:this.spatial ? .4 : 1})); group.add(border);
    const canvas = document.createElement('canvas'); canvas.width=2048; canvas.height=Math.ceil(2048*1.35/(width-1));
    const h=canvas.height;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#e7f0f7';ctx.fillRect(0,0,2048,h);
    ctx.fillStyle=COLORS[layer%COLORS.length];ctx.fillRect(0,0,14,h);
    const layerName = this.graph?.architectureLayers?.find(item=>item.order===layer)?.name || '模块依赖层';
    const titleText = this.graph?.pendingLayer === layer ? '待分层区' : `L${layer}  /  ${layerName}`;
    ctx.fillStyle='#2c506e';ctx.font=`bold ${h*.5}px "Segoe UI", "Microsoft YaHei"`;ctx.fillText(titleText,48,h*.68,1200);
    ctx.font=`${h*.38}px "Segoe UI", "Microsoft YaHei"`;ctx.textAlign='right';ctx.fillStyle='#6b8399';
    const internal = this.graph!.edges.filter(e=>board.ids.includes(e.source)&&board.ids.includes(e.target)).length;
    ctx.fillText(`${board.modules.length} ${this.graph?.language === 'java' ? '包' : '模块'}    ${board.ids.length} 类    ${internal} 层内关系`,1990,h*.68);
    const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
    const header=new THREE.Mesh(new THREE.PlaneGeometry(width-1,1.35),new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide}));
    header.rotation.x=-Math.PI/2;header.position.set(x,y+.025,z-depth/2+1.05);group.add(header);
    const modules = [...new Set(this.graph!.nodes.map(n=>n.module))].sort();
    for (const block of board.modules) {
      const start=group.children.length;
      const color=COLORS[modules.indexOf(block.module)%COLORS.length];
      const blockY=block.y??y;
      const left=block.x-block.width/2, right=block.x+block.width/2;
      const top=block.z-block.depth/2, bottom=block.z+block.depth/2;
      if(this.spatial)group.add(this.boardSurface(block.width,block.depth,block.x,blockY,block.z,layer,false));
      group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(left,blockY+.02,top),new THREE.Vector3(right,blockY+.02,top),
        new THREE.Vector3(right,blockY+.02,bottom),new THREE.Vector3(left,blockY+.02,bottom)
      ]),new THREE.LineBasicMaterial({color,transparent:true,opacity:.5})));
      const labelCanvas=document.createElement('canvas');labelCanvas.width=1536;labelCanvas.height=Math.ceil(1536*.8/(block.width-.6));
      const labelCtx=labelCanvas.getContext('2d')!;
      labelCtx.fillStyle=color;labelCtx.font=`bold ${labelCanvas.height*.6}px "Cascadia Code", Consolas, monospace`;
      const moduleName = block.module || (this.graph?.language === 'java' ? '默认包' : '(root)');
      const text=`${moduleName}  ·  ${block.ids.length}`;
      labelCtx.fillText(text,12,labelCanvas.height*.72,1508);
      const texture=new THREE.CanvasTexture(labelCanvas);texture.colorSpace=THREE.SRGBColorSpace;
      const title=new THREE.Mesh(new THREE.PlaneGeometry(block.width-.6,.8),new THREE.MeshBasicMaterial({map:texture,transparent:true,side:THREE.DoubleSide,depthWrite:false}));
      title.rotation.x=-Math.PI/2;title.position.set(block.x,blockY+.03,top+.65);group.add(title);
      for(const obj of group.children.slice(start)){
        Object.assign(obj.userData,{packageId:block.ids[0],homeX:obj.position.x,homeZ:obj.position.z,normalColor:color});
      }
    }
    const label=this.label(this.graph?.pendingLayer === layer ? '?' : `L${layer}`, '#3e6988');label.position.set(x-width/2-.8,y+.1,z+depth/2);label.scale.set(1.4,.7,1);group.add(label);
    group.traverse(object=>{
      if(object instanceof THREE.Mesh||object instanceof THREE.Line||object instanceof THREE.Sprite){
        const material=object.material as THREE.Material;
        object.userData.baseOpacity=material.opacity;object.userData.baseDepthWrite=material.depthWrite;
        material.transparent=true;
      }
    });
    return group;
  }

  private boardSurface(width:number,depth:number,x:number,y:number,z:number,layer:number,wholeLayer:boolean){
    const paper=new THREE.Mesh(new THREE.PlaneGeometry(width,depth),new THREE.MeshBasicMaterial({
      color:'#f8fbfe',transparent:true,opacity:wholeLayer ? .96 : .68,side:THREE.DoubleSide,depthWrite:wholeLayer,
    }));
    paper.userData={paper:wholeLayer,layer};
    paper.rotation.x=-Math.PI/2;paper.position.set(x,y,z);
    return paper;
  }

  private setHoveredLayer(layer:number|null){
    if(layer===this.hoveredLayer)return;
    this.hoveredLayer=layer;this.host.dataset.hoverLayer=layer===null?'none':String(layer);
    this.hoverLabel.hidden=layer===null;
    if(layer!==null){
      const name=this.graph?.architectureLayers?.find(item=>item.order===layer)?.name;
      const label = this.graph?.pendingLayer === layer ? '待分层区' : `L${layer}${name?` · ${name}`:''}`;
      this.hoverLabel.textContent=`${label} · 双击聚焦 · 移开鼠标恢复明暗`;
    }
    this.applyFilter();
  }
  private updateHover(){
    if(this.drag.active||!this.hoverPointer||!this.graph||this.controls.getPolarAngle()<=HOVER_MIN_POLAR_ANGLE){
      this.setHoveredLayer(null);
      return;
    }
    this.setHoveredLayer(this.pickLayer(this.hoverPointer));
  }
  private canvasPointer(event:MouseEvent){
    const box=this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2((event.clientX-box.left)/box.width*2-1,-(event.clientY-box.top)/box.height*2+1);
  }
  private rayAt(pointer:THREE.Vector2){
    if(!this.drag?.active)this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    this.pickRay.setFromCamera(pointer,this.camera);
    return this.pickRay;
  }
  private pickLayer(pointer:THREE.Vector2):number|null{
    // Use logical visibility: fading-out layers immediately stop intercepting input.
    // Hover opacity does not affect picking, keeping the hit target stable.
    const ray=this.rayAt(pointer);
    const targets:THREE.Object3D[]=[...this.sprites.values()].filter(s=>s.userData.filteredVisible);
    for(const [layer,group] of this.boardObjects)if(this.includesLayer(layer)){
      targets.push(...group.children.filter(object=>object.userData.layer===layer));
    }
    return ray.intersectObjects(targets,false)[0]?.object.userData.layer??null;
  }

  private includesLayer(layer:number){return this.activeRange===null||(layer>=this.activeRange[0]&&layer<=this.activeRange[1]);}
  private isSinglePlane(){return this.boards.filter(b=>this.includesLayer(b.layer)).length===1;}
  private updateRangeAttribute(){
    this.host.dataset.layer=this.activeRange===null?'all':this.activeRange[0]===this.activeRange[1]?String(this.activeRange[0]):this.activeRange.join(':');
  }
  setLayerRange(range: LayerSelection, fit=true) {
    this.drag.cancel();this.setHoveredLayer(null);this.hoverDirty=true;
    this.activeRange = range;
    this.updateRangeAttribute();
    this.applyFilter(); if(fit)this.fit(this.isSinglePlane() && this.horizontal && !this.spatial);
  }

  private label(text: string, color: string) {
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 120;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = color; ctx.font = 'bold 60px "Segoe UI"'; ctx.fillText(text, 12, 80);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Sprite(new THREE.SpriteMaterial({map: texture, depthWrite: false}));
  }

  private card(node: ClassNode, color: string) {
    const canvas = document.createElement('canvas'); canvas.width = 900; canvas.height = 526;
    const ctx = canvas.getContext('2d')!;
    const changed = this.changes.get(node.id);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(3, 3, 894, 520, 14); ctx.fill();
    ctx.strokeStyle = changed ? '#bc7d2f' : '#bdccdb'; ctx.lineWidth = changed ? 7 : 3; ctx.stroke();
    ctx.fillStyle = color; ctx.fillRect(5, 17, 9, 490);
    ctx.fillStyle = '#63768c'; ctx.font = '26px "Cascadia Code", Consolas, monospace';
    const stereotype = node.declaration && node.declaration !== 'class' ? `«${node.declaration}» ` : '';
    const module = node.module || (this.graph?.language === 'java' ? '默认包' : '');
    ctx.fillText(stereotype + module.slice(-42), 35, 43, 840);
    ctx.fillStyle = '#1d3047'; ctx.font = 'bold 68px "Segoe UI", sans-serif';
    let name = node.name; while (ctx.measureText(name).width > 820 && name.length > 4) name = name.slice(0, -2) + '…';
    ctx.fillText(name, 35, 108);
    ctx.strokeStyle = '#d9e2ec'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, 124); ctx.lineTo(880, 124); ctx.stroke();
    ctx.font = '32px "Cascadia Code", Consolas, monospace'; ctx.fillStyle = '#415a72';
    const attrs = node.attributes.slice(0, 3).map(a => `${a.visibility ?? (a.name.startsWith('_') ? '−' : '+')} ${a.name}${a.type ? ': ' + a.type : ''}`);
    if (!attrs.length) attrs.push('（无显式属性）');
    attrs.forEach((text, i) => ctx.fillText(text.length > 48 ? text.slice(0, 47) + '…' : text, 35, 166 + i * 38));
    ctx.beginPath(); ctx.moveTo(20, 275); ctx.lineTo(880, 275); ctx.stroke();
    const methods = node.methods.slice(0, 4).map(m => m.visibility ? `${m.visibility} ${m.signature}`
      : `${m.name.startsWith('_') ? '−' : '+'} ${m.name}(${m.signature.split('(')[1]?.split(')')[0] || ''})`);
    if (!methods.length) methods.push('（无显式方法）');
    methods.forEach((text, i) => ctx.fillText(text.length > 48 ? text.slice(0, 47) + '…' : text, 35, 317 + i * 38));
    ctx.fillStyle = color; ctx.font = '28px "Segoe UI", sans-serif';
    const layerLabel = this.graph?.pendingLayer === node.layer ? '待分层' : `L${node.layer}`;
    ctx.fillText(`${layerLabel}  ·  ${node.attributes.length} 属性 / ${node.methods.length} 方法${node.cycle.length ? '  ·  模块循环' : ''}`, 35, 493);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    if (this.horizontal) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({map: texture, transparent: true, side: THREE.DoubleSide, depthWrite: true}));
      plane.rotation.x = -Math.PI / 2;
      return plane;
    }
    return new THREE.Sprite(new THREE.SpriteMaterial({map: texture, transparent: true, depthWrite: true}));
  }

  setOrientation(horizontal: boolean) {
    if (horizontal === this.horizontal) return;
    this.horizontal = horizontal;
    if (this.graph && this.layout) {this.setGraph(this.graph, this.changes, false, this.layout); this.fit();}
    this.host.dataset.orientation = horizontal ? 'horizontal' : 'upright';
  }

  select(id: string) {this.highlightPackage('');this.selected = id; this.applyFilter();}
  filter(query: string, neighbors: boolean, inheritance: boolean, references: boolean) {
    this.query = query.toLowerCase(); this.onlyNeighbors = neighbors; this.showInheritance = inheritance; this.showReferences = references;
    this.applyFilter();
  }
  private applyFilter() {
    if (!this.graph) return;
    const now=performance.now();
    const related = new Set([this.selected]);
    for (const edge of this.graph.edges) if (edge.source === this.selected || edge.target === this.selected) {related.add(edge.source); related.add(edge.target);}
    for (const node of this.graph.nodes) {
      const sprite = this.sprites.get(node.id)!;
      const visible = this.includesLayer(node.layer) && (!this.onlyNeighbors || !this.selected || related.has(node.id));
      sprite.userData.filteredVisible=visible;
      const matched = !this.query || node.id.toLowerCase().includes(this.query)||node.name.toLowerCase().includes(this.query)||node.module.toLowerCase().includes(this.query);
      const dimmed=this.hoveredLayer!==null&&node.layer!==this.hoveredLayer;
      const opacity=(matched && (!this.selected || related.has(node.id)) ? 1 : .25)*(dimmed ? .1 : 1);
      this.opacityTransitions.set(sprite,visible?opacity:0,visible&&!dimmed,now);
      sprite.material.color.set(node.id === this.selected ? '#d8f4ff' : '#ffffff');
    }
    const singlePlane=this.isSinglePlane();
    for (const [layer, group] of this.boardObjects) {
      const visible = this.includesLayer(layer);
      const dimmed=this.hoveredLayer!==null&&layer!==this.hoveredLayer;
      group.traverse(object => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Sprite) {
          const paper=object.userData.paper;
          const opacity=(paper ? (singlePlane ? 1 : this.hoveredLayer===layer ? .55 : .28) : object.userData.baseOpacity)*(dimmed ? .1 : 1);
          this.opacityTransitions.set(object as THREE.Object3D & {material:THREE.Material},visible?opacity:0,visible&&!dimmed&&(paper?singlePlane:object.userData.baseDepthWrite),now);
        }
      });
    }
    for (const edge of this.edgeObjects) {
      const visible = (edge.kind === 'references' ? this.showReferences : this.showInheritance) && !!this.sprites.get(edge.source)?.userData.filteredVisible && !!this.sprites.get(edge.target)?.userData.filteredVisible;
      edge.object.userData.filteredVisible=visible;
      const relevant = !this.selected || edge.source === this.selected || edge.target === this.selected;
      const from=this.sprites.get(edge.source)!.userData.layer,to=this.sprites.get(edge.target)!.userData.layer;
      const hoverFactor=edgeHoverFactor(this.hoveredLayer,from,to);
      edge.object.traverse(object => {if (object instanceof THREE.Line){
        const opacity=(relevant ? (this.selected ? .95 : .75) : .08)*hoverFactor;
        this.opacityTransitions.set(object as THREE.Line<THREE.BufferGeometry,THREE.LineBasicMaterial>,visible?opacity:0,visible&&hoverFactor===1,now);
      }});
    }
    this.host.dataset.planarEdges=String(this.edgeObjects.filter(e=>e.object.userData.filteredVisible && this.positions.get(e.source)!.y===this.positions.get(e.target)!.y).length);
    this.host.dataset.visibleLayers=this.boards.filter(b=>this.includesLayer(b.layer)).map(b=>b.layer).join(',');
    this.host.dataset.visibleNodes=String([...this.sprites.values()].filter(s=>s.userData.filteredVisible).length);
    this.host.dataset.visibleEdges=String(this.edgeObjects.filter(e=>e.object.userData.filteredVisible).length);
    this.hoverDirty=true;
  }
  focus(id: string) {
    const pos = this.positions.get(id); if (!pos) return;
    const direction = this.horizontal ? new THREE.Vector3(0, 1, .32).normalize() : this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(pos); this.camera.position.copy(pos).addScaledVector(direction, 11);
    this.controls.update();
  }
  fit(front = false) {
    // A revision can load while the city hides the UML viewport.
    if (!this.viewportVisible) {
      this.pendingFit = { front };
      return;
    }
    this.pendingFit = undefined;
    if (!this.graph?.nodes.length) return;
    const boards = this.boards.filter(b => this.includesLayer(b.layer));
    if(!boards.length)return;
    const points = boards.flatMap(b => [-1,1].flatMap(x=>[-1,1].map(z=>new THREE.Vector3(b.x+x*(b.width/2+1.6),b.y+(this.horizontal?0:CARD_DEPTH),b.z+z*b.depth/2))));
    if(this.spatial)for(const board of boards)for(const block of board.modules){
      const y=block.y??board.y;
      for(const x of [-1,1])for(const z of [-1,1]){
        points.push(new THREE.Vector3(block.x+x*block.width/2,y,block.z+z*block.depth/2));
        if(!this.horizontal)points.push(new THREE.Vector3(block.x+x*block.width/2,y+CARD_DEPTH,block.z+z*block.depth/2));
      }
    }
    const bounds = new THREE.Box3().setFromPoints(points);
    const center = bounds.getCenter(new THREE.Vector3());
    const direction = this.horizontal
      ? (front ? new THREE.Vector3(0, 1, .001) : this.spatial ? new THREE.Vector3(.56, .66, 1).normalize() : new THREE.Vector3(.22, 1.05, 1).normalize())
      : (front ? new THREE.Vector3(0, .02, 1) : new THREE.Vector3(.32, .26, 1).normalize());
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),direction).normalize();
    const up = new THREE.Vector3().crossVectors(direction,right).normalize();
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov/2));
    const distance = Math.max(...points.map(p=>{const v=p.clone().sub(center);return Math.max(Math.abs(v.dot(up))/tan,Math.abs(v.dot(right))/(tan*this.camera.aspect))+v.dot(direction);}))*1.08;
    this.camera.far = Math.max(1500, distance * 4);
    this.controls.maxDistance = Math.max(180, distance * 3);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center); this.camera.position.copy(center).addScaledVector(direction, distance); this.controls.update();
  }
  dispose() {
    this.drag.dispose();window.removeEventListener('blur',this.leaveHover);this.hoverLabel.remove();
    cancelAnimationFrame(this.frame); this.observer.disconnect(); this.controls.dispose(); this.clear(); this.renderer.dispose(); this.renderer.domElement.remove();
  }
}
