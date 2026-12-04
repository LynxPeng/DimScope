import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export interface CityCommit { sha: string; date: string; author: string; subject: string }
export interface CityRegistryEntry {
  name: string; pkg: string; kind: string; file: string;
  first: number; last: number; touches: number; maxM: number; maxA: number; maxLoc: number;
}
export interface CitySnapshot {
  classes: Record<string, [number, number, number]>;
  edges: [string, string, string][];
  added: string[]; removed: string[]; modified: string[]; churn: number;
}
export interface CityData {
  meta: { repo: string; language: string; commitCount: number; sampled: boolean; totalCommits: number; pkgPrefix: string; classCount: number };
  commits: CityCommit[]; timeline: CitySnapshot[]; registry: Record<string, CityRegistryEntry>;
}
export type ColorMode = 'recency' | 'churn' | 'delta' | 'kind' | 'district';
export type HeightMetric = 'm' | 'a' | 'loc' | 'touches';
export interface CityParams {
  colorMode: ColorMode; window: number; ghostOpacity: number; refIdx: number | null;
  heightMetric: HeightMetric; footprintMetric: 'a' | 'm'; heightScale: number; spacing: number;
  bloom: number; fog: number; edgeMode: 'none' | 'struct' | 'all';
  labels: boolean; orbit: boolean; particles: boolean;
}

interface Building {
  id: string; mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; district: District; reg: CityRegistryEntry;
  fp: number; h: number; x: number; z: number;
  tFp: number; tH: number; tX: number; tZ: number;
  tColor: THREE.Color; color: THREE.Color;
  tOpacity: number; tEmissive: number; tWire: boolean; tVisible: boolean;
}
interface District {
  pkg: string; short: string; ids: string[]; hue: number; color: THREE.Color;
  plate: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>; edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>; label: THREE.Sprite;
  cx: number; cz: number; w: number; d: number;
}
interface Beacon { beam: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>; ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>; life: number; ttl: number; active: boolean; baseScale: number }

const KIND_COLORS: Record<string, number> = { class: 0x2dd4bf, interface: 0x60a5fa, enum: 0xfbbf24, record: 0xa3e635, annotation: 0xfb4d6d };
const EDGE_COLORS: Record<string, number> = { inherits: 0xfbbf24, implements: 0x22d3ee, references: 0x54688f };
const HEIGHT_FACTOR: Record<HeightMetric, number> = { m: 0.52, a: 0.75, loc: 0.05, touches: 0.85 };
const GHOST_FUTURE = new THREE.Color(0x8b5cf6);
const GHOST_REMOVED = new THREE.Color(0xf43f5e);
const GHOST_NEVER = new THREE.Color(0x475569);
const STOPS_RECENCY = [new THREE.Color(0xff7a29), new THREE.Color(0x2dd4bf), new THREE.Color(0x46688c)];
const STOPS_CHURN = [new THREE.Color(0x38bdf8), new THREE.Color(0xa3e635), new THREE.Color(0xfbbf24), new THREE.Color(0xfb4d6d)];

function sampleStops(stops: THREE.Color[], t: number): THREE.Color {
  const u = Math.min(1, Math.max(0, t));
  const seg = u * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(seg));
  return stops[i].clone().lerp(stops[i + 1], seg - i);
}

function facadeTexture(seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#a9b2c4'; g.fillRect(0, 0, 128, 256);
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let f = 0; f < 12; f++) {
    const y = 8 + f * 20;
    g.fillStyle = 'rgba(25,31,46,0.5)'; g.fillRect(0, y + 14, 128, 3);
    for (let w = 0; w < 5; w++) {
      const lit = rnd();
      g.fillStyle = lit > 0.55 ? '#ffffff' : lit > 0.35 ? '#dfe5f0' : '#2a3245';
      g.fillRect(8 + w * 24, y, 16, 12);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 8, 128, 128, 128);
  grad.addColorStop(0, 'rgba(45,212,191,0.5)');
  grad.addColorStop(0.45, 'rgba(34,120,238,0.16)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function labelSprite(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d')!;
  g.font = '600 52px Rajdhani, "Microsoft YaHei", sans-serif';
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.shadowColor = color; g.shadowBlur = 18;
  g.fillStyle = color; g.fillText(text, 16, 64);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(238,242,255,0.92)'; g.fillText(text, 16, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
  sprite.scale.set(8.4, 2.1, 1);
  sprite.userData.ownTexture = tex;
  return sprite;
}

export class CityScene {
  readonly params: CityParams = {
    colorMode: 'recency', window: 5, ghostOpacity: 0.22, refIdx: null,
    heightMetric: 'm', footprintMetric: 'a', heightScale: 1, spacing: 1,
    bloom: 0.55, fog: 1, edgeMode: 'struct', labels: true, orbit: true, particles: true,
  };
  data: CityData | null = null;
  frame = 0;
  readonly buildings = new Map<string, Building>();
  readonly districts = new Map<string, District>();
  readonly cumTouches = new Map<string, Uint16Array>();
  hoverId: string | null = null;
  selectedId: string | null = null;
  autoBoost = 1;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private cityGroup = new THREE.Group();
  private edgeGroup = new THREE.Group();
  private boxGeo: THREE.BoxGeometry;
  private facades: THREE.CanvasTexture[];
  private stars: THREE.Points;
  private dust: THREE.Points;
  private dustVel: Float32Array;
  private beacons: Beacon[] = [];
  private selRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private clock = new THREE.Clock();
  private touchFrames = new Map<string, number[]>();
  private maxTouches = 1;
  private edgeSig = '';
  private camAnim: { t: number; dur: number; fp: THREE.Vector3; tp: THREE.Vector3; ft: THREE.Vector3; tt: THREE.Vector3 } | null = null;
  private homePos = new THREE.Vector3(46, 38, 52);
  private homeTarget = new THREE.Vector3(0, 4, 0);
  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, container: HTMLElement) {
    this.container = container;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b1a);
    scene.fog = new THREE.FogExp2(0x070b1a, 0.0068);
    this.scene = scene;

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 900);
    this.camera.position.copy(this.homePos);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = 1.45;
    this.controls.minDistance = 9;
    this.controls.maxDistance = 280;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.45;
    this.controls.target.copy(this.homeTarget);
    canvas.addEventListener('pointerdown', () => { this.camAnim = null; });

    scene.add(new THREE.HemisphereLight(0x3b4a7a, 0x0a0c18, 0.6));
    scene.add(new THREE.AmbientLight(0x1a2340, 0.5));
    const key = new THREE.DirectionalLight(0xffe2b8, 0.85);
    key.position.set(60, 95, 45);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -95;
    key.shadow.camera.right = key.shadow.camera.top = 95;
    key.shadow.camera.far = 260;
    key.shadow.bias = -0.0006;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x4cc9f0, 0.55);
    rim.position.set(-75, 45, -65);
    scene.add(rim);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(320, 72),
      new THREE.MeshStandardMaterial({ color: 0x0d1330, roughness: 0.95, metalness: 0.05 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const grid = new THREE.GridHelper(380, 76, 0x27406b, 0x141e3c);
    grid.position.y = 0.02;
    grid.material.transparent = true;
    grid.material.opacity = 0.5;
    scene.add(grid);
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 320),
      new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.05;
    scene.add(glow);

    scene.add(this.cityGroup, this.edgeGroup);
    this.boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.boxGeo.translate(0, 0.5, 0);
    this.facades = [facadeTexture(7), facadeTexture(131), facadeTexture(977)];

    const starPos = new Float32Array(900 * 3);
    for (let i = 0; i < 900; i++) {
      const r = 250 + Math.random() * 190;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 0.92);
      starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      starPos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) + 8;
      starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 1.5, color: 0xaac4ff, transparent: true, opacity: 0.85, fog: false, depthWrite: false }));
    scene.add(this.stars);

    const dustPos = new Float32Array(340 * 3);
    this.dustVel = new Float32Array(340);
    for (let i = 0; i < 340; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * 150;
      dustPos[i * 3 + 1] = 1 + Math.random() * 34;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 150;
      this.dustVel[i] = 0.35 + Math.random() * 0.9;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    this.dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.34, color: 0x67e8f9, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    scene.add(this.dust);

    const beamGeo = new THREE.CylinderGeometry(0.13, 0.22, 1, 8, 1, true);
    beamGeo.translate(0, 0.5, 0);
    const ringGeo = new THREE.RingGeometry(0.52, 0.66, 36);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 48; i++) {
      const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      beam.visible = ring.visible = false;
      scene.add(beam, ring);
      this.beacons.push({ beam, ring, life: 0, ttl: 1.3, active: false, baseScale: 1 });
    }
    const selGeo = new THREE.RingGeometry(0.8, 0.95, 48);
    selGeo.rotateX(-Math.PI / 2);
    this.selRing = new THREE.Mesh(selGeo, new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.selRing.visible = false;
    scene.add(this.selRing);

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.55, 0.8);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    renderer.setAnimationLoop(() => this.tick());
  }

  setRunning(on: boolean): void {
    if (this.disposed) return;
    this.renderer.setAnimationLoop(on ? () => this.tick() : null);
    if (on) this.clock.getDelta();
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setData(data: CityData): void {
    this.clearCity();
    this.data = data;
    this.frame = 0;
    this.selectedId = null;
    this.hoverId = null;
    this.selRing.visible = false;
    const n = data.timeline.length;
    this.touchFrames = new Map();
    this.cumTouches.clear();
    for (const id of Object.keys(data.registry)) {
      this.touchFrames.set(id, []);
      this.cumTouches.set(id, new Uint16Array(n));
    }
    for (let i = 0; i < n; i++) {
      const ev = data.timeline[i];
      for (const id of [...ev.added, ...ev.modified]) this.touchFrames.get(id)?.push(i);
      for (const id of Object.keys(data.registry)) {
        const arr = this.cumTouches.get(id)!;
        arr[i] = (i ? arr[i - 1] : 0) + (ev.added.includes(id) || ev.modified.includes(id) ? 1 : 0);
      }
    }
    this.maxTouches = 1;
    for (const arr of this.cumTouches.values()) this.maxTouches = Math.max(this.maxTouches, arr[n - 1]);

    const prefix = data.meta.pkgPrefix ? data.meta.pkgPrefix + '.' : '';
    const byPkg = new Map<string, string[]>();
    for (const [id, r] of Object.entries(data.registry)) {
      if (!byPkg.has(r.pkg)) byPkg.set(r.pkg, []);
      byPkg.get(r.pkg)!.push(id);
    }
    [...byPkg.keys()].sort().forEach((pkg, i) => {
      const hue = (i * 137.508 + 168) % 360;
      const color = new THREE.Color().setHSL(hue / 360, 0.7, 0.6);
      const ids = byPkg.get(pkg)!.sort((a, b) => data.registry[a].name.localeCompare(data.registry[b].name));
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(1, 0.18, 1),
        new THREE.MeshStandardMaterial({ color: 0x111a36, roughness: 0.85, metalness: 0.2, emissive: color.clone().multiplyScalar(0.03) })
      );
      plate.receiveShadow = true;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(plate.geometry), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 }));
      plate.add(edges);
      const short = pkg.startsWith(prefix) ? pkg.slice(prefix.length) : pkg;
      const label = labelSprite(`${short || '(default)'}  ·  ${ids.length}`, '#' + color.getHexString());
      this.cityGroup.add(plate, label);
      this.districts.set(pkg, { pkg, short, ids, hue, color, plate, edges, label, cx: 0, cz: 0, w: 1, d: 1 });
    });

    let fi = 0;
    for (const [id, r] of Object.entries(data.registry)) {
      const facade = this.facades[fi++ % 3];
      const mat = new THREE.MeshStandardMaterial({
        color: 0x2dd4bf, map: facade, emissive: 0xffffff, emissiveMap: facade, emissiveIntensity: 0.5,
        roughness: 0.55, metalness: 0.3, transparent: true, opacity: 1,
      });
      const mesh = new THREE.Mesh(this.boxGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.id = id;
      this.cityGroup.add(mesh);
      this.buildings.set(id, {
        id, mesh, mat, district: this.districts.get(r.pkg)!, reg: r,
        fp: 2, h: 0.01, x: 0, z: 0, tFp: 2, tH: 0.01, tX: 0, tZ: 0,
        tColor: new THREE.Color(0x2dd4bf), color: new THREE.Color(0x2dd4bf),
        tOpacity: 1, tEmissive: 0.5, tWire: false, tVisible: true,
      });
    }
    this.layout();
    this.updateAutoBoost();
    this.setFrame(0, { instant: true });
    const radius = this.cityRadius();
    this.homeTarget.set(0, Math.min(8, radius * 0.12), 0);
    this.homePos.set(radius * 1.17, radius * 0.94, radius * 1.4);
    this.camera.position.copy(this.homePos);
    this.controls.target.copy(this.homeTarget);
    this.controls.update();
  }

  private cityRadius(): number {
    let r = 18;
    for (const d of this.districts.values()) r = Math.max(r, Math.hypot(d.cx + d.w / 2, d.cz + d.d / 2));
    return r;
  }

  private layout(): void {
    const p = this.params;
    const fpOf = (r: CityRegistryEntry) => Math.min(4.4, 1.35 + 0.5 * Math.sqrt(Math.max(1, p.footprintMetric === 'a' ? r.maxA : r.maxM)));
    const cells: { d: District; cell: number; cols: number; w: number; dep: number }[] = [];
    let totalArea = 0;
    for (const d of this.districts.values()) {
      const maxFp = Math.max(...d.ids.map(id => fpOf(this.data!.registry[id])));
      const cell = maxFp + 1.2 * p.spacing;
      const cols = Math.max(1, Math.ceil(Math.sqrt(d.ids.length * 1.6)));
      const rows = Math.ceil(d.ids.length / cols);
      const w = cols * cell + 3.2, dep = rows * cell + 3.2;
      cells.push({ d, cell, cols, w, dep });
      totalArea += w * dep;
    }
    cells.sort((a, b) => b.w * b.dep - a.w * a.dep);
    const rowLimit = Math.sqrt(totalArea) * 1.45;
    let x = 0, z = 0, rowH = 0;
    for (const c of cells) {
      if (x > 0 && x + c.w > rowLimit) { x = 0; z += rowH + 2.6 * p.spacing; rowH = 0; }
      c.d.cx = x + c.w / 2;
      c.d.cz = z + c.dep / 2;
      c.d.w = c.w; c.d.d = c.dep;
      c.d.plate.scale.set(c.w, 1, c.dep);
      c.d.plate.position.set(c.d.cx, 0.09, c.d.cz);
      c.d.label.position.set(c.d.cx - c.w / 2 + 4.4, 1.15, c.d.cz + c.dep / 2 + 0.4);
      c.d.label.visible = p.labels;
      c.d.ids.forEach((id, i) => {
        const b = this.buildings.get(id)!;
        b.tFp = fpOf(b.reg);
        b.tX = x + 1.6 + (i % c.cols) * c.cell + c.cell / 2;
        b.tZ = z + 1.6 + Math.floor(i / c.cols) * c.cell + c.cell / 2;
      });
      x += c.w + 2.6 * p.spacing;
      rowH = Math.max(rowH, c.dep);
    }
    const bounds = new THREE.Box2();
    for (const c of cells) {
      bounds.expandByPoint(new THREE.Vector2(c.d.cx - c.w / 2, c.d.cz - c.dep / 2));
      bounds.expandByPoint(new THREE.Vector2(c.d.cx + c.w / 2, c.d.cz + c.dep / 2));
    }
    const center = bounds.getCenter(new THREE.Vector2());
    for (const c of cells) {
      c.d.cx -= center.x; c.d.cz -= center.y;
      c.d.plate.position.set(c.d.cx, 0.09, c.d.cz);
      c.d.label.position.set(c.d.cx - c.w / 2 + 4.4, 1.15, c.d.cz + c.dep / 2 + 0.4);
      for (const id of c.d.ids) {
        const b = this.buildings.get(id)!;
        b.tX -= center.x; b.tZ -= center.y;
      }
    }
    this.edgeSig = '';
  }

  private updateAutoBoost(): void {
    const n = this.data!.timeline.length;
    const last = this.data!.timeline[n - 1];
    const vals = Object.keys(last.classes).map(id => this.metricValue(id, n - 1)).sort((a, b) => a - b);
    const median = vals.length ? vals[Math.floor(vals.length / 2)] : 1;
    const raw = 0.55 + median * HEIGHT_FACTOR[this.params.heightMetric];
    this.autoBoost = Math.min(3.5, Math.max(0.7, (this.cityRadius() * 0.18) / Math.max(0.5, raw)));
  }

  metricValue(id: string, idx: number): number {
    const p = this.params;
    if (p.heightMetric === 'touches') return this.cumTouches.get(id)![idx];
    const mi = { m: 0, a: 1, loc: 2 }[p.heightMetric];
    const cur = this.data!.timeline[idx].classes[id];
    if (cur) return cur[mi];
    const last = this.data!.timeline[this.data!.registry[id].last].classes[id];
    return last ? last[mi] : 1;
  }

  private appearance(b: Building, idx: number): { color: THREE.Color; opacity: number; wire: boolean; emissive: number; visible: boolean } {
    const p = this.params;
    const r = b.reg;
    const snap = this.data!.timeline[idx];
    const alive = !!snap.classes[b.id];
    const out = { color: new THREE.Color(), opacity: 1, wire: false, emissive: 0.5, visible: true };
    if (r.first > idx) {
      out.color.copy(GHOST_FUTURE); out.wire = true; out.opacity = p.ghostOpacity; out.emissive = 0.55;
      out.visible = p.ghostOpacity > 0.005;
      return out;
    }
    if (!alive) {
      const aliveAtRef = p.refIdx != null && !!this.data!.timeline[p.refIdx].classes[b.id];
      out.color.copy(p.colorMode === 'delta' && p.refIdx != null && !aliveAtRef ? GHOST_NEVER : GHOST_REMOVED);
      out.opacity = p.ghostOpacity * 0.9; out.emissive = 0.4;
      out.visible = p.ghostOpacity > 0.005;
      return out;
    }
    switch (p.colorMode) {
      case 'recency': {
        const touches = this.touchFrames.get(b.id)!;
        let last = -1;
        for (let i = touches.length - 1; i >= 0; i--) if (touches[i] <= idx) { last = touches[i]; break; }
        const t = Math.min(1, (last < 0 ? idx : idx - last) / Math.max(1, p.window));
        out.color.copy(sampleStops(STOPS_RECENCY, t));
        out.emissive = 1.15 - t * 0.6;
        break;
      }
      case 'churn': {
        const t = this.cumTouches.get(b.id)![idx] / this.maxTouches;
        out.color.copy(sampleStops(STOPS_CHURN, t));
        out.emissive = 0.5 + t;
        break;
      }
      case 'kind':
        out.color.setHex(KIND_COLORS[r.kind] ?? 0x2dd4bf);
        out.emissive = 0.7;
        break;
      case 'district':
        out.color.copy(b.district.color);
        out.emissive = 0.65;
        break;
      case 'delta': {
        if (p.refIdx == null) { out.color.setHex(0x5b7089); out.emissive = 0.35; break; }
        const atRef = this.data!.timeline[p.refIdx].classes[b.id];
        if (!atRef) { out.color.setHex(0xa3e635); out.emissive = 1.3; break; }
        const cur = snap.classes[b.id];
        const touched = this.touchFrames.get(b.id)!.some(i => i > p.refIdx! && i <= idx);
        if (touched || cur[0] !== atRef[0] || cur[1] !== atRef[1] || cur[2] !== atRef[2]) { out.color.setHex(0xfbbf24); out.emissive = 1.1; }
        else { out.color.setHex(0x5b7089); out.emissive = 0.4; }
        break;
      }
    }
    return out;
  }

  setFrame(idx: number, opts: { instant?: boolean; pulse?: boolean } = {}): void {
    if (!this.data) return;
    idx = Math.min(this.data.timeline.length - 1, Math.max(0, idx));
    this.frame = idx;
    const snap = this.data.timeline[idx];
    const p = this.params;
    for (const b of this.buildings.values()) {
      const app = this.appearance(b, idx);
      const alive = !!snap.classes[b.id];
      let h = (0.55 + this.metricValue(b.id, idx) * HEIGHT_FACTOR[p.heightMetric] * p.heightScale) * this.autoBoost;
      if (!alive && b.reg.first <= idx) h = Math.max(0.3, h * 0.1);
      b.tH = Math.min(60, h);
      b.tColor.copy(app.color);
      b.tOpacity = app.opacity;
      b.tEmissive = app.emissive;
      b.tWire = app.wire;
      b.tVisible = app.visible;
      if (opts.instant) {
        b.h = b.tH; b.fp = b.tFp; b.x = b.tX; b.z = b.tZ;
        b.color.copy(b.tColor);
        b.mat.opacity = b.tOpacity;
        b.mat.emissiveIntensity = b.tEmissive;
        b.mat.wireframe = b.tWire;
        b.mesh.visible = b.tVisible;
        b.mesh.position.set(b.x, 0.18, b.z);
        b.mesh.scale.set(b.fp, Math.max(0.01, b.h), b.fp);
        b.mat.color.copy(b.color);
        b.mat.emissive.copy(b.color);
      }
    }
    this.rebuildEdges();
    if (opts.pulse) {
      this.pulse(snap.added, 0xa3e635);
      this.pulse(snap.modified, 0xfbbf24);
      this.pulse(snap.removed, 0xfb4d6d);
    }
  }

  pulse(ids: string[], hex: number): void {
    const color = new THREE.Color(hex);
    for (const id of ids) {
      const b = this.buildings.get(id);
      if (!b) continue;
      const slot = this.beacons.find(s => !s.active);
      if (!slot) return;
      slot.active = true;
      slot.life = 0;
      slot.beam.visible = slot.ring.visible = true;
      slot.beam.material.color.copy(color);
      slot.ring.material.color.copy(color);
      slot.beam.position.set(b.tX, 0.2, b.tZ);
      slot.beam.scale.set(1, Math.max(4, b.tH + 5), 1);
      slot.ring.position.set(b.tX, 0.24, b.tZ);
      slot.baseScale = Math.max(1, b.tFp * 0.8);
      slot.ring.scale.setScalar(slot.baseScale);
    }
  }

  private rebuildEdges(): void {
    const p = this.params;
    if (!this.data || p.edgeMode === 'none') {
      this.disposeEdges();
      this.edgeSig = 'none';
      return;
    }
    const sig = `${p.edgeMode}|${this.frame}|${p.spacing}|${p.heightScale}|${p.footprintMetric}|${p.heightMetric}`;
    if (sig === this.edgeSig) return;
    this.edgeSig = sig;
    this.disposeEdges();
    const kinds = p.edgeMode === 'all' ? ['inherits', 'implements', 'references'] : ['inherits', 'implements'];
    for (const [s, t, kind] of this.data.timeline[this.frame].edges) {
      if (!kinds.includes(kind)) continue;
      const bs = this.buildings.get(s), bt = this.buildings.get(t);
      if (!bs || !bt || !bs.tVisible || !bt.tVisible) continue;
      if (bs.reg.first > this.frame || bt.reg.first > this.frame) continue;
      const a = new THREE.Vector3(bs.tX, bs.tH + 0.4, bs.tZ);
      const b = new THREE.Vector3(bt.tX, bt.tH + 0.4, bt.tZ);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      mid.y += a.distanceTo(b) * 0.22 + 2;
      const geo = new THREE.BufferGeometry().setFromPoints(new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(22));
      const mat = new THREE.LineBasicMaterial({ color: EDGE_COLORS[kind] ?? 0x54688f, transparent: true, opacity: kind === 'references' ? 0.16 : 0.4, depthWrite: false });
      this.edgeGroup.add(new THREE.Line(geo, mat));
    }
  }

  private disposeEdges(): void {
    for (const child of [...this.edgeGroup.children]) {
      const line = child as THREE.Line;
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
      this.edgeGroup.remove(child);
    }
  }

  setParams(patch: Partial<CityParams>): void {
    const prev = { ...this.params };
    Object.assign(this.params, patch);
    const p = this.params;
    if (p.fog !== prev.fog) (this.scene.fog as THREE.FogExp2).density = 0.0068 * p.fog;
    if (p.bloom !== prev.bloom) this.bloomPass.strength = p.bloom;
    if (p.orbit !== prev.orbit) this.controls.autoRotate = p.orbit;
    if (p.particles !== prev.particles) this.dust.visible = p.particles;
    if (p.labels !== prev.labels) for (const d of this.districts.values()) d.label.visible = p.labels;
    if (!this.data) return;
    if (p.spacing !== prev.spacing || p.footprintMetric !== prev.footprintMetric) this.layout();
    if (p.heightMetric !== prev.heightMetric) this.updateAutoBoost();
    this.setFrame(this.frame);
  }

  setHover(id: string | null): void { this.hoverId = id; }
  setSelected(id: string | null): void {
    this.selectedId = id;
    this.selRing.visible = !!id;
  }

  pickAt(clientX: number, clientY: number): string | null {
    if (!this.data) return null;
    const rect = this.container.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const meshes = [...this.buildings.values()].filter(b => b.mesh.visible).map(b => b.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit ? (hit.object.userData.id as string) : null;
  }

  focus(id: string): void {
    const b = this.buildings.get(id);
    if (!b) return;
    const target = new THREE.Vector3(b.tX, Math.min(10, b.tH * 0.5), b.tZ);
    this.animateCam(target.clone().add(new THREE.Vector3(13, 11, 15)), target, 0.8);
  }

  resetView(): void { this.animateCam(this.homePos.clone(), this.homeTarget.clone(), 0.9); }

  private animateCam(pos: THREE.Vector3, target: THREE.Vector3, dur: number): void {
    this.camAnim = { t: 0, dur, fp: this.camera.position.clone(), tp: pos, ft: this.controls.target.clone(), tt: target };
  }

  screenshot(): string {
    this.composer.render();
    return this.renderer.domElement.toDataURL('image/png');
  }

  private clearCity(): void {
    for (const b of this.buildings.values()) {
      b.mat.dispose();
      this.cityGroup.remove(b.mesh);
    }
    this.buildings.clear();
    for (const d of this.districts.values()) {
      d.plate.geometry.dispose();
      d.plate.material.dispose();
      d.edges.geometry.dispose();
      d.edges.material.dispose();
      (d.label.userData.ownTexture as THREE.Texture).dispose();
      d.label.material.dispose();
      this.cityGroup.remove(d.plate, d.label);
    }
    this.districts.clear();
    this.disposeEdges();
    this.edgeSig = '';
    for (const s of this.beacons) { s.active = false; s.beam.visible = s.ring.visible = false; }
  }

  private tick(): void {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const k = 1 - Math.exp(-dt * 7);
    if (this.camAnim) {
      const a = this.camAnim;
      a.t += dt;
      const u = Math.min(1, a.t / a.dur);
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      this.camera.position.lerpVectors(a.fp, a.tp, e);
      this.controls.target.lerpVectors(a.ft, a.tt, e);
      if (u >= 1) this.camAnim = null;
    }
    this.controls.update();
    for (const b of this.buildings.values()) {
      b.h += (b.tH - b.h) * k;
      b.fp += (b.tFp - b.fp) * k;
      b.x += (b.tX - b.x) * k;
      b.z += (b.tZ - b.z) * k;
      b.color.lerp(b.tColor, k);
      const m = b.mat;
      m.opacity += (b.tOpacity - m.opacity) * k;
      let em = b.tEmissive;
      if (b.id === this.hoverId) em += 0.55;
      if (b.id === this.selectedId) em += 0.4 + 0.18 * Math.sin(t * 4.2);
      m.emissiveIntensity += (em - m.emissiveIntensity) * Math.min(1, k * 2);
      m.wireframe = b.tWire;
      m.color.copy(b.color);
      m.emissive.copy(b.color);
      m.depthWrite = m.opacity > 0.55;
      b.mesh.visible = b.tVisible || m.opacity > 0.01;
      b.mesh.position.set(b.x, 0.18, b.z);
      b.mesh.scale.set(b.fp, Math.max(0.01, b.h), b.fp);
    }
    if (this.selectedId) {
      const b = this.buildings.get(this.selectedId);
      if (b) {
        this.selRing.visible = true;
        this.selRing.position.set(b.x, 0.26, b.z);
        this.selRing.scale.setScalar(b.fp * (1.15 + 0.08 * Math.sin(t * 3)));
        this.selRing.material.opacity = 0.65 + 0.25 * Math.sin(t * 3);
      }
    }
    for (const s of this.beacons) {
      if (!s.active) continue;
      s.life += dt;
      const u = s.life / s.ttl;
      if (u >= 1) { s.active = false; s.beam.visible = s.ring.visible = false; continue; }
      s.beam.material.opacity = (1 - u) * 0.7;
      s.ring.material.opacity = (1 - u) * 0.85;
      s.ring.scale.setScalar(s.baseScale * (1 + u * 2.6));
    }
    if (this.dust.visible) {
      const pos = this.dust.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + this.dustVel[i] * dt;
        if (y > 36) y = 1;
        pos.setY(i, y);
        pos.setX(i, pos.getX(i) + Math.sin(t * 0.4 + i) * dt * 0.25);
      }
      pos.needsUpdate = true;
    }
    this.stars.rotation.y += dt * 0.004;
    this.composer.render();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.clearCity();
    this.controls.dispose();
    this.renderer.dispose();
  }
}