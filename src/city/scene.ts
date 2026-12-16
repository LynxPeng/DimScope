import { dispose } from '../shared/dispose';
import { VectorPanel, type VectorMesh, installPanelText } from '../vector-text';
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
  id: string;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  district: District;
  registry: CityRegistryEntry;
  target: { x: number; z: number; height: number; footprint: number };
  appearance: { color: THREE.Color; opacity: number; wire: boolean; emissive: number; visible: boolean };
}
interface District {
  short: string; ids: string[]; color: THREE.Color;
  plate: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>; label: VectorMesh;
}
interface Beacon { beam: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>; ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>; life: number; ttl: number; active: boolean; baseScale: number }

export const KIND_COLORS: Record<string, string> = { class: '#2dd4bf', interface: '#60a5fa', enum: '#fbbf24', record: '#a3e635', annotation: '#fb4d6d' };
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

function districtLabel(text: string, color: string) {
  const panel = new VectorPanel(512, 128);
  panel.rect(0, 35, 6, 56, color);
  panel.text(text, 16, 82, 52, '#eef2ff', 480, 'bold');
  const label = panel.mesh({ transparent: true, depthWrite: false, fog: false }, true);
  label.scale.set(8.4, 2.1, 1);
  return label;
}

export class CityScene {
  readonly params: CityParams = {
    colorMode: 'recency', window: 5, ghostOpacity: 0.22, refIdx: null,
    heightMetric: 'm', footprintMetric: 'a', heightScale: 1, spacing: 1,
    bloom: 0.55, fog: 1, edgeMode: 'struct', labels: true, orbit: true, particles: true,
  };
  data: CityData | null = null;
  frame = 0;
  private readonly buildings = new Map<string, Building>();
  readonly districts = new Map<string, District>();
  readonly cumTouches = new Map<string, Uint16Array>();
  hoverId: string | null = null;
  selectedId: string | null = null;
  autoBoost = 1;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private withOutlines: ReturnType<typeof installPanelText>;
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
  private transitions = new Set<Building>();
  private edgeSig = '';
  private camAnim: { t: number; dur: number; fromPosition: THREE.Vector3; toPosition: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3 } | null = null;
  private homePos = new THREE.Vector3(46, 38, 52);
  private homeTarget = new THREE.Vector3(0, 4, 0);
  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, container: HTMLElement) {
    this.container = container;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    // The light is fixed. Camera motion, particles and bloom don't move casters.
    renderer.shadowMap.autoUpdate = false;
    renderer.domElement.addEventListener('webglcontextrestored', this.invalidateShadows);
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b1a);
    scene.fog = new THREE.FogExp2(0x070b1a, 0.0068);
    this.scene = scene;
    this.withOutlines=installPanelText(scene);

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
  }

  private invalidateShadows = () => {
    this.renderer.shadowMap.needsUpdate = true;
  };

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
      const label = districtLabel(`${short || '(default)'}  ·  ${ids.length}`, '#' + color.getHexString());
      this.cityGroup.add(plate, label);
      this.districts.set(pkg, { short, ids, color, plate, label });
    });

    let fi = 0;
    for (const [id, r] of Object.entries(data.registry)) {
      const facade = this.facades[fi++ % 3];
      const mat = new THREE.MeshStandardMaterial({
        color: 0x2dd4bf, map: facade, emissive: 0xffffff, emissiveMap: facade, emissiveIntensity: 0.5,
        roughness: 0.55, metalness: 0.3, transparent: true, opacity: 1,
      });
      const mesh = new THREE.Mesh(this.boxGeo, mat);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.id = id;
      this.cityGroup.add(mesh);
      this.buildings.set(id, {
        id, mesh, district: this.districts.get(r.pkg)!, registry: r,
        target: { x: 0, z: 0, height: 0.01, footprint: 2 },
        appearance: { color: mat.color.clone(), opacity: 1, wire: false, emissive: 0.5, visible: true },
      });
    }
    this.layout();
    this.updateAutoBoost();
    this.setFrame(0, { instant: true });
    const radius = this.cityRadius;
    this.homeTarget.set(0, Math.min(8, radius * 0.12), 0);
    this.homePos.set(radius * 1.17, radius * 0.94, radius * 1.4);
    this.camera.position.copy(this.homePos);
    this.controls.target.copy(this.homeTarget);
    this.controls.update();
  }

  private cityRadius = 18;

  private layout(): void {
    const { spacing, footprintMetric, labels } = this.params;
    const gap = 2.6 * spacing;
    const parcels = Array.from(this.districts.values(), district => {
      let maxSize = 0;
      for (const id of district.ids) {
        const { target, registry } = this.buildings.get(id)!;
        const count = footprintMetric === 'a' ? registry.maxA : registry.maxM;
        target.footprint = Math.min(4.4, 1.35 + 0.5 * Math.sqrt(Math.max(1, count)));
        maxSize = Math.max(maxSize, target.footprint);
      }
      const cell = maxSize + 1.2 * spacing;
      const columns = Math.max(1, Math.ceil(Math.sqrt(district.ids.length * 1.6)));
      const width = columns * cell + 3.2;
      const depth = Math.ceil(district.ids.length / columns) * cell + 3.2;
      return { district, cell, columns, width, depth, area: width * depth, left: 0, top: 0 };
    }).sort((a, b) => b.area - a.area);

    const rowLimit = Math.sqrt(parcels.reduce((sum, parcel) => sum + parcel.area, 0)) * 1.45;
    let left = 0, top = 0, rowDepth = 0, right = 0;
    for (const parcel of parcels) {
      if (left > 0 && left + parcel.width > rowLimit) {
        top += rowDepth + gap;
        left = rowDepth = 0;
      }
      parcel.left = left;
      parcel.top = top;
      right = Math.max(right, left + parcel.width);
      left += parcel.width + gap;
      rowDepth = Math.max(rowDepth, parcel.depth);
    }

    this.cityRadius = 18;
    for (const { district, cell, columns, width, depth, left, top: start } of parcels) {
      const x = left - right / 2, z = start - (top + rowDepth) / 2;
      this.cityRadius = Math.max(this.cityRadius, Math.hypot(x + width, z + depth));
      district.plate.scale.set(width, 1, depth);
      district.plate.position.set(x + width / 2, 0.09, z + depth / 2);
      district.label.position.set(x + 4.4, 1.15, z + depth + 0.4);
      district.label.visible = labels;
      district.ids.forEach((id, i) => {
        const { target } = this.buildings.get(id)!;
        target.x = x + 1.6 + (i % columns + 0.5) * cell;
        target.z = z + 1.6 + (Math.floor(i / columns) + 0.5) * cell;
      });
    }
    this.edgeSig = '';
  }

  private updateAutoBoost(): void {
    const n = this.data!.timeline.length;
    const last = this.data!.timeline[n - 1];
    const vals = Object.keys(last.classes).map(id => this.metricValue(id, n - 1)).sort((a, b) => a - b);
    const median = vals.length ? vals[Math.floor(vals.length / 2)] : 1;
    const raw = 0.55 + median * HEIGHT_FACTOR[this.params.heightMetric];
    this.autoBoost = Math.min(3.5, Math.max(0.7, (this.cityRadius * 0.18) / Math.max(0.5, raw)));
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

  private appearance(b: Building, idx: number): Building['appearance'] {
    const p = this.params;
    const r = b.registry;
    const snap = this.data!.timeline[idx];
    const alive = !!snap.classes[b.id];
    const out = { color: b.appearance.color, opacity: 1, wire: false, emissive: 0.5, visible: true };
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
        out.color.set(KIND_COLORS[r.kind] ?? KIND_COLORS.class);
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
      if (!alive && b.registry.first <= idx) h = Math.max(0.3, h * 0.1);
      b.target.height = Math.min(60, h);
      b.appearance = app;
      if (opts.instant) this.updateBuilding(b, 1);
      else this.transitions.add(b);
    }
    if (opts.instant) this.invalidateShadows();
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
      slot.beam.position.set(b.target.x, 0.2, b.target.z);
      slot.beam.scale.set(1, Math.max(4, b.target.height + 5), 1);
      slot.ring.position.set(b.target.x, 0.24, b.target.z);
      slot.baseScale = Math.max(1, b.target.footprint * 0.8);
      slot.ring.scale.setScalar(slot.baseScale);
    }
  }

  private rebuildEdges(): void {
    const p = this.params;
    if (!this.data || p.edgeMode === 'none') {
      dispose(this.edgeGroup);
      this.edgeSig = 'none';
      return;
    }
    const sig = `${p.edgeMode}|${this.frame}|${p.spacing}|${p.heightScale}|${p.footprintMetric}|${p.heightMetric}`;
    if (sig === this.edgeSig) return;
    this.edgeSig = sig;
    dispose(this.edgeGroup);
    type Endpoint = Building['target'];
    const batches = new Map<string, [Endpoint, Endpoint][]>();
    for (const [source, target, kind] of this.data.timeline[this.frame].edges) {
      if (kind !== 'inherits' && kind !== 'implements' && !(kind === 'references' && p.edgeMode === 'all')) continue;
      const a = this.buildings.get(source), b = this.buildings.get(target);
      if (!a?.appearance.visible || !b?.appearance.visible) continue;
      if (a.registry.first > this.frame || b.registry.first > this.frame) continue;
      let batch = batches.get(kind);
      if (!batch) batches.set(kind, batch = []);
      batch.push([a.target, b.target]);
    }
    // Share curve vertices between adjacent segments, never between edges.
    const steps = 22;
    const curve = new THREE.QuadraticBezierCurve3();
    const point = new THREE.Vector3();
    for (const [kind, edges] of batches) {
      const count = edges.length * (steps + 1);
      const positions = new Float32Array(count * 3);
      const Index = count > 65535 ? Uint32Array : Uint16Array;
      const indices = new Index(edges.length * steps * 2);
      let vertex = 0, index = 0;
      for (const [source, target] of edges) {
        const a = curve.v0.set(source.x, source.height + 0.4, source.z);
        const b = curve.v2.set(target.x, target.height + 0.4, target.z);
        curve.v1.addVectors(a, b).multiplyScalar(0.5);
        curve.v1.y += a.distanceTo(b) * 0.22 + 2;
        for (let i = 0; i <= steps; i++, vertex++) {
          curve.getPoint(i / steps, point).toArray(positions, vertex * 3);
          if (i === 0) continue;
          indices[index++] = vertex - 1;
          indices[index++] = vertex;
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      const material = new THREE.LineBasicMaterial({
        color: EDGE_COLORS[kind], transparent: true, opacity: kind === 'references' ? 0.16 : 0.4, depthWrite: false,
      });
      this.edgeGroup.add(new THREE.LineSegments(geometry, material));
    }
  }

  setParams(patch: Partial<CityParams>): void {
    const prev = { ...this.params };
    Object.assign(this.params, patch);
    const p = this.params;
    if (p.fog !== prev.fog) (this.scene.fog as THREE.FogExp2).density = 0.0068 * p.fog;
    if (p.bloom !== prev.bloom) {
      this.bloomPass.strength = p.bloom;
      this.bloomPass.enabled = p.bloom > 0;
    }
    if (p.orbit !== prev.orbit) this.controls.autoRotate = p.orbit;
    if (p.particles !== prev.particles) this.dust.visible = p.particles;
    if (p.labels !== prev.labels) for (const d of this.districts.values()) d.label.visible = p.labels;
    if (!this.data) return;
    const relayout = p.spacing !== prev.spacing || p.footprintMetric !== prev.footprintMetric;
    if (relayout) this.layout();
    if (p.heightMetric !== prev.heightMetric) this.updateAutoBoost();
    if (relayout || p.heightMetric !== prev.heightMetric || p.heightScale !== prev.heightScale ||
        p.colorMode !== prev.colorMode || p.ghostOpacity !== prev.ghostOpacity || p.refIdx !== prev.refIdx ||
        p.window !== prev.window) this.setFrame(this.frame);
    else if (p.edgeMode !== prev.edgeMode) this.rebuildEdges();
  }

  private wake(id: string | null) {
    const building = id && this.buildings.get(id);
    if (building) this.transitions.add(building);
  }

  setHover(id: string | null): void {
    if (id === this.hoverId) return;
    this.wake(this.hoverId);
    this.wake(id);
    this.hoverId = id;
  }
  setSelected(id: string | null): void {
    this.wake(this.selectedId);
    this.wake(id);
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
    const target = new THREE.Vector3(b.target.x, Math.min(10, b.target.height * 0.5), b.target.z);
    this.animateCam(target.clone().add(new THREE.Vector3(13, 11, 15)), target, 0.8);
  }

  resetView(): void { this.animateCam(this.homePos.clone(), this.homeTarget.clone(), 0.9); }

  private animateCam(pos: THREE.Vector3, target: THREE.Vector3, dur: number): void {
    this.camAnim = { t: 0, dur, fromPosition: this.camera.position.clone(), toPosition: pos, fromTarget: this.controls.target.clone(), toTarget: target };
  }

  screenshot(): string {
    this.withOutlines(()=>this.composer.render());
    return this.renderer.domElement.toDataURL('image/png');
  }

  private updateBuilding({ id, mesh, target, appearance }: Building, progress: number, time?: number) {
    const { material, position, scale } = mesh;
    const lerp = THREE.MathUtils.lerp;
    const moving = position.x !== target.x || position.z !== target.z || position.y !== 0.18 ||
      scale.x !== target.footprint || scale.y !== target.height;
    if (moving) {
      const step = Math.max(Math.abs(position.x - target.x), Math.abs(position.z - target.z),
        Math.abs(scale.x - target.footprint), Math.abs(scale.y - target.height)) < 0.0001 ? 1 : progress;
      position.set(lerp(position.x, target.x, step), 0.18, lerp(position.z, target.z, step));
      scale.x = scale.z = lerp(scale.x, target.footprint, step);
      scale.y = lerp(scale.y, target.height, step);
      mesh.updateMatrix();
      this.invalidateShadows();
    }
    material.color.lerp(appearance.color, progress);
    material.emissive.copy(material.color);
    material.opacity = lerp(material.opacity, appearance.opacity, progress);
    let glow = appearance.emissive;
    if (time !== undefined) {
      if (id === this.hoverId) glow += 0.55;
      if (id === this.selectedId) glow += 0.4 + 0.18 * Math.sin(time * 4.2);
    }
    material.emissiveIntensity = lerp(material.emissiveIntensity, glow, Math.min(1, progress * 2));
    const visible = appearance.visible || (time !== undefined && material.opacity > 0.01);
    if (mesh.visible !== visible || material.wireframe !== appearance.wire) this.invalidateShadows();
    material.wireframe = appearance.wire;
    material.depthWrite = material.opacity > 0.55;
    mesh.visible = visible;
    if (moving || id === this.selectedId || Math.abs(material.emissiveIntensity - glow) > 0.0001 ||
        Math.abs(material.opacity - appearance.opacity) > 0.0001 ||
        Math.abs(material.color.r - appearance.color.r) > 0.0001 ||
        Math.abs(material.color.g - appearance.color.g) > 0.0001 ||
        Math.abs(material.color.b - appearance.color.b) > 0.0001) return true;
    material.color.copy(appearance.color);
    material.emissive.copy(appearance.color);
    material.opacity = appearance.opacity;
    material.emissiveIntensity = glow;
    return false;
  }

  private clearCity(): void {
    for (const b of this.buildings.values()) {
      b.mesh.material.dispose();
      this.cityGroup.remove(b.mesh);
    }
    this.buildings.clear();
    this.transitions.clear();
    for (const d of this.districts.values()) {
      dispose(d.plate);
      dispose(d.label);
      this.cityGroup.remove(d.plate, d.label);
    }
    this.districts.clear();
    dispose(this.edgeGroup);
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
      this.camera.position.lerpVectors(a.fromPosition, a.toPosition, e);
      this.controls.target.lerpVectors(a.fromTarget, a.toTarget, e);
      if (u >= 1) this.camAnim = null;
    }
    this.controls.update();
    for (const building of this.transitions) {
      if (!this.updateBuilding(building, k, t)) this.transitions.delete(building);
    }
    if (this.selectedId) {
      const b = this.buildings.get(this.selectedId);
      if (b) {
        this.selRing.visible = true;
        this.selRing.position.set(b.mesh.position.x, 0.26, b.mesh.position.z);
        this.selRing.scale.setScalar(b.mesh.scale.x * (1.15 + 0.08 * Math.sin(t * 3)));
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
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.invalidateShadows);
    this.boxGeo.dispose();
    this.facades.forEach(texture => texture.dispose());
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    dispose(this.scene);
    this.renderer.dispose();
  }
}
