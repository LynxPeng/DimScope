import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ClassNode, Graph } from './types';
import {CARD_WIDTH, CARD_DEPTH} from './layout';
import type {Board} from './layout';
import {edgeKey} from './elk-layout';
import type {PlaneLayout} from './elk-layout';
import {displayRoute} from './layout-display';

const COLORS = ['#177f91', '#7359ac', '#bd7a2b', '#3e7cbb', '#b05f79', '#54865c'];

export class ClassScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1500);
  readonly scene = new THREE.Scene();
  readonly controls: OrbitControls;
  private content = new THREE.Group();
  private sprites = new Map<string, THREE.Sprite | THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>();
  private edgeObjects: {object: THREE.Group; source: string; target: string; kind: string}[] = [];
  private positions = new Map<string, THREE.Vector3>();
  private graph?: Graph;
  private layout?: PlaneLayout;
  private frame = 0;
  private observer: ResizeObserver;
  private selected = '';
  private query = '';
  private onlyNeighbors = false;
  private showInheritance = true;
  private showReferences = true;
  private changes = new Map<string, string>();
  private horizontal = true;
  private activeLayer: number | null = null;
  private boards: Board[] = [];
  private boardObjects = new Map<number, THREE.Group>();
  private down = {x: 0, y: 0};
  private fpsStart = performance.now();
  private frames = 0;

  constructor(private host: HTMLElement, private onSelect: (id: string) => void, private onMetrics: (fps: number, calls: number) => void) {
    this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: false});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor('#eaf0f6');
    this.renderer.domElement.setAttribute('aria-label', '三维 UML 类图，拖动旋转，滚轮缩放，右键平移');
    this.renderer.domElement.tabIndex = 0;
    this.host.append(this.renderer.domElement);
    this.host.dataset.orientation = 'horizontal';
    this.host.dataset.layer = 'all';
    this.camera.position.set(18, 18, 30);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 180;
    this.controls.maxPolarAngle = Math.PI * .9;
    this.scene.add(this.content);
    this.observer = new ResizeObserver(() => {
      const {width, height} = this.host.getBoundingClientRect();
      this.renderer.setSize(width, height);
      this.camera.aspect = width / Math.max(height, 1);
      this.camera.updateProjectionMatrix();
    });
    this.observer.observe(this.host);
    this.renderer.domElement.addEventListener('pointerdown', e => {this.down = {x: e.clientX, y: e.clientY};});
    this.renderer.domElement.addEventListener('pointerup', e => {
      if (e.button !== 0 || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 5) return;
      const box = this.renderer.domElement.getBoundingClientRect();
      const pointer = new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, -(e.clientY - box.top) / box.height * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(pointer, this.camera);
      const hit = ray.intersectObjects([...this.sprites.values()].filter(s => s.visible))[0];
      if (hit) this.onSelect(hit.object.userData.id);
    });
    this.animate();
  }

  private animate = () => {
    this.frame = requestAnimationFrame(this.animate);
    if (document.hidden) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    const now = performance.now();
    if (now - this.fpsStart > 1000) {
      this.onMetrics(Math.round(this.frames * 1000 / (now - this.fpsStart)), this.renderer.info.render.calls);
      this.frames = 0; this.fpsStart = now;
    }
  };

  private clear() {
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    this.content.traverse(object => {
      if (object instanceof THREE.Sprite) materials.add(object.material);
      else if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
        geometries.add(object.geometry);
        (Array.isArray(object.material) ? object.material : [object.material]).forEach(m => materials.add(m));
      }
    });
    materials.forEach(m => {const map = (m as THREE.SpriteMaterial).map; map?.dispose(); m.dispose();});
    geometries.forEach(g => g.dispose());
    this.content.clear(); this.sprites.clear(); this.edgeObjects = []; this.boardObjects.clear();
  }

  setGraph(graph: Graph, changes: Map<string, string>, reset: boolean, layout: PlaneLayout) {
    this.clear();
    this.graph = graph; this.changes = changes;
    if (reset) {this.selected = ''; this.activeLayer = null;}
    this.layout = layout;
    this.boards = layout.boards;
    this.positions.clear();
    for (const [id, p] of layout.positions) this.positions.set(id, new THREE.Vector3(p.x, p.y + (this.horizontal ? 0 : CARD_DEPTH / 2), p.z));
    if (!this.boards.some(b => b.layer === this.activeLayer)) this.activeLayer = null;
    this.host.dataset.layer = this.activeLayer === null ? 'all' : String(this.activeLayer);
    const modules = [...new Set(graph.nodes.map(n => n.module))].sort();
    for (const node of graph.nodes) {
      const sprite = this.card(node, COLORS[modules.indexOf(node.module) % COLORS.length]);
      sprite.position.copy(this.positions.get(node.id)!);
      sprite.scale.set(CARD_WIDTH, CARD_DEPTH, 1);
      sprite.userData = {id: node.id};
      this.content.add(sprite); this.sprites.set(node.id, sprite);
    }
    for (const board of this.boards) {
      const group = this.drawBoard(board); this.content.add(group); this.boardObjects.set(board.layer, group);
    }
    for (let index = 0; index < graph.edges.length; index++) {
      const edge = graph.edges[index];
      const points = displayRoute(layout.routes.get(edgeKey(edge))!,this.horizontal).map(p=>new THREE.Vector3(p.x,p.y,p.z));
      const end = points.at(-1)!, before = points.at(-2)!;
      const dir = end.clone().sub(before).normalize();
      const group = new THREE.Group();
      const color = edge.kind === 'inherits' ? '#7359ac' : '#177f91';
      const geometry = new THREE.BufferGeometry().setFromPoints([...points.slice(0, -1), end.clone().addScaledVector(dir, -.45)]);
      const material = edge.kind === 'inherits'
        ? new THREE.LineBasicMaterial({color, transparent: true, opacity: .85})
        : new THREE.LineDashedMaterial({color, dashSize: .18, gapSize: .12, transparent: true, opacity: .7});
      const line = new THREE.Line(geometry, material); line.computeLineDistances(); group.add(line);
      let side = new THREE.Vector3().crossVectors(dir, this.horizontal ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)).normalize();
      if (side.lengthSq() < .1) side = new THREE.Vector3(1, 0, 0);
      const tail = end.clone().addScaledVector(dir, -.55);
      const head = [tail.clone().addScaledVector(side, .24), end, tail.clone().addScaledVector(side, -.24)];
      if (edge.kind === 'inherits') head.push(head[0]);
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(head), new THREE.LineBasicMaterial({color, transparent: true, opacity: .9})));
      this.content.add(group); this.edgeObjects.push({object: group, ...edge});
    }
    this.applyFilter();
    if (reset || this.activeLayer !== null) this.fit(this.activeLayer !== null);
  }

  private drawBoard(board: Board) {
    const {width, depth, x, y, z, layer} = board;
    const group = new THREE.Group();
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.MeshBasicMaterial({color: '#f8fbfe', transparent: true, opacity: .96, side: THREE.DoubleSide}));
    paper.userData.paper = true;
    paper.rotation.x = -Math.PI / 2; paper.position.set(x, y, z); group.add(paper);
    const border = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x-width/2,y+.015,z-depth/2),new THREE.Vector3(x+width/2,y+.015,z-depth/2),
      new THREE.Vector3(x+width/2,y+.015,z+depth/2),new THREE.Vector3(x-width/2,y+.015,z+depth/2)
    ]),new THREE.LineBasicMaterial({color:'#afc4d7'})); group.add(border);
    const canvas = document.createElement('canvas'); canvas.width=2048; canvas.height=Math.ceil(2048*1.35/(width-1));
    const h=canvas.height;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#e7f0f7';ctx.fillRect(0,0,2048,h);
    ctx.fillStyle=COLORS[layer%COLORS.length];ctx.fillRect(0,0,14,h);
    const layerName = this.graph?.architectureLayers?.find(item=>item.order===layer)?.name || '模块依赖层';
    ctx.fillStyle='#2c506e';ctx.font=`bold ${h*.5}px "Segoe UI", "Microsoft YaHei"`;ctx.fillText(`L${layer}  /  ${layerName}`,48,h*.68,1200);
    ctx.font=`${h*.38}px "Segoe UI", "Microsoft YaHei"`;ctx.textAlign='right';ctx.fillStyle='#6b8399';
    const internal = this.graph!.edges.filter(e=>board.ids.includes(e.source)&&board.ids.includes(e.target)).length;
    ctx.fillText(`${board.modules.length} 模块    ${board.ids.length} 类    ${internal} 层内关系`,1990,h*.68);
    const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
    const header=new THREE.Mesh(new THREE.PlaneGeometry(width-1,1.35),new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide}));
    header.rotation.x=-Math.PI/2;header.position.set(x,y+.025,z-depth/2+1.05);group.add(header);
    const modules = [...new Set(this.graph!.nodes.map(n=>n.module))].sort();
    for (const block of board.modules) {
      const color=COLORS[modules.indexOf(block.module)%COLORS.length];
      const left=block.x-block.width/2, right=block.x+block.width/2;
      const top=block.z-block.depth/2, bottom=block.z+block.depth/2;
      group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(left,y+.02,top),new THREE.Vector3(right,y+.02,top),
        new THREE.Vector3(right,y+.02,bottom),new THREE.Vector3(left,y+.02,bottom)
      ]),new THREE.LineBasicMaterial({color,transparent:true,opacity:.5})));
      const labelCanvas=document.createElement('canvas');labelCanvas.width=1536;labelCanvas.height=Math.ceil(1536*.8/(block.width-.6));
      const labelCtx=labelCanvas.getContext('2d')!;
      labelCtx.fillStyle=color;labelCtx.font=`bold ${labelCanvas.height*.6}px "Cascadia Code", Consolas, monospace`;
      const text=`${block.module || '(root)'}  ·  ${block.ids.length}`;
      labelCtx.fillText(text,12,labelCanvas.height*.72,1508);
      const texture=new THREE.CanvasTexture(labelCanvas);texture.colorSpace=THREE.SRGBColorSpace;
      const title=new THREE.Mesh(new THREE.PlaneGeometry(block.width-.6,.8),new THREE.MeshBasicMaterial({map:texture,transparent:true,side:THREE.DoubleSide,depthWrite:false}));
      title.rotation.x=-Math.PI/2;title.position.set(block.x,y+.03,top+.65);group.add(title);
    }
    const label=this.label(`L${layer}`, '#3e6988');label.position.set(x-width/2-.8,y+.1,z+depth/2);label.scale.set(1.4,.7,1);group.add(label);
    return group;
  }

  setLayer(layer: number | null) {
    this.activeLayer = layer;
    this.host.dataset.layer = layer === null ? 'all' : String(layer);
    this.applyFilter(); this.fit(layer !== null && this.horizontal);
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
    ctx.fillStyle = '#63768c'; ctx.font = '26px "Cascadia Code", Consolas, monospace'; ctx.fillText(node.module.slice(-48), 35, 43);
    ctx.fillStyle = '#1d3047'; ctx.font = 'bold 68px "Segoe UI", sans-serif';
    let name = node.name; while (ctx.measureText(name).width > 820 && name.length > 4) name = name.slice(0, -2) + '…';
    ctx.fillText(name, 35, 108);
    ctx.strokeStyle = '#d9e2ec'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, 124); ctx.lineTo(880, 124); ctx.stroke();
    ctx.font = '32px "Cascadia Code", Consolas, monospace'; ctx.fillStyle = '#415a72';
    const attrs = node.attributes.slice(0, 3).map(a => `${a.name.startsWith('_') ? '−' : '+'} ${a.name}${a.type ? ': ' + a.type : ''}`);
    if (!attrs.length) attrs.push('（无显式属性）');
    attrs.forEach((text, i) => ctx.fillText(text.length > 48 ? text.slice(0, 47) + '…' : text, 35, 166 + i * 38));
    ctx.beginPath(); ctx.moveTo(20, 275); ctx.lineTo(880, 275); ctx.stroke();
    const methods = node.methods.slice(0, 4).map(m => `${m.name.startsWith('_') ? '−' : '+'} ${m.name}(${m.signature.split('(')[1]?.split(')')[0] || ''})`);
    if (!methods.length) methods.push('（无显式方法）');
    methods.forEach((text, i) => ctx.fillText(text.length > 48 ? text.slice(0, 47) + '…' : text, 35, 317 + i * 38));
    ctx.fillStyle = color; ctx.font = '28px "Segoe UI", sans-serif';
    ctx.fillText(`L${node.layer}  ·  ${node.attributes.length} 属性 / ${node.methods.length} 方法${node.cycle.length ? '  ·  模块循环' : ''}`, 35, 493);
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

  select(id: string) {this.selected = id; this.applyFilter();}
  filter(query: string, neighbors: boolean, inheritance: boolean, references: boolean) {
    this.query = query.toLowerCase(); this.onlyNeighbors = neighbors; this.showInheritance = inheritance; this.showReferences = references;
    this.applyFilter();
  }
  private applyFilter() {
    if (!this.graph) return;
    const related = new Set([this.selected]);
    for (const edge of this.graph.edges) if (edge.source === this.selected || edge.target === this.selected) {related.add(edge.source); related.add(edge.target);}
    for (const node of this.graph.nodes) {
      const sprite = this.sprites.get(node.id)!;
      sprite.visible = (this.activeLayer === null || node.layer === this.activeLayer) && (!this.onlyNeighbors || !this.selected || related.has(node.id));
      const matched = !this.query || node.id.toLowerCase().includes(this.query);
      sprite.material.opacity = matched && (!this.selected || related.has(node.id)) ? 1 : .25;
      sprite.material.color.set(node.id === this.selected ? '#d8f4ff' : '#ffffff');
    }
    for (const [layer, group] of this.boardObjects) {
      group.visible = this.activeLayer === null || layer === this.activeLayer;
      group.traverse(object => {
        if (object instanceof THREE.Mesh && object.userData.paper) {
          const material = object.material as THREE.MeshBasicMaterial;
          material.opacity = this.activeLayer === null ? .28 : 1;
          material.depthWrite = this.activeLayer !== null;
        }
      });
    }
    for (const edge of this.edgeObjects) {
      edge.object.visible = (edge.kind === 'inherits' ? this.showInheritance : this.showReferences) && !!this.sprites.get(edge.source)?.visible && !!this.sprites.get(edge.target)?.visible;
      const relevant = !this.selected || edge.source === this.selected || edge.target === this.selected;
      edge.object.traverse(object => {if (object instanceof THREE.Line) (object.material as THREE.LineBasicMaterial).opacity = relevant ? (this.selected ? .95 : .75) : .08;});
    }
    this.host.dataset.planarEdges=String(this.edgeObjects.filter(e=>e.object.visible && this.positions.get(e.source)!.y===this.positions.get(e.target)!.y).length);
  }
  focus(id: string) {
    const pos = this.positions.get(id); if (!pos) return;
    const direction = this.horizontal ? new THREE.Vector3(0, 1, .32).normalize() : this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(pos); this.camera.position.copy(pos).addScaledVector(direction, 11);
    this.controls.update();
  }
  fit(front = false) {
    if (!this.graph?.nodes.length) return;
    const boards = this.boards.filter(b => this.activeLayer === null || b.layer === this.activeLayer);
    const points = boards.flatMap(b => [-1,1].flatMap(x=>[-1,1].map(z=>new THREE.Vector3(b.x+x*(b.width/2+1.6),b.y+(this.horizontal?0:CARD_DEPTH),b.z+z*b.depth/2))));
    const bounds = new THREE.Box3().setFromPoints(points);
    const center = bounds.getCenter(new THREE.Vector3());
    const direction = this.horizontal
      ? (front ? new THREE.Vector3(0, 1, .001) : new THREE.Vector3(.22, 1.05, 1).normalize())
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
    cancelAnimationFrame(this.frame); this.observer.disconnect(); this.controls.dispose(); this.clear(); this.renderer.dispose(); this.renderer.domElement.remove();
  }
}
