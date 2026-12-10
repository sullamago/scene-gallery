import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { createEnvironment, ENV_PRESETS } from './environment.js';
import { applyWindowShader, setWindowShaderPreset } from './windowShader.js';

const container = document.getElementById('app');
const statusEl = document.getElementById('status');
const loadingEl = document.getElementById('loading');

const params = new URLSearchParams(location.search);
const initPreset = params.get('preset');
const isStatic = params.has('static');

const HIDE = new Set((params.get('hide') || '').split(',').filter(Boolean));

// deterministic RNG so screenshots are reproducible
let _seed = 987654321;
function rnd() {
  _seed = (_seed * 1103515245 + 12345) & 0x7fffffff;
  return _seed / 0x7fffffff;
}

// ===== Scene =====
const scene = new THREE.Scene();

// tight near/far -> much better depth precision across the 72m tower
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 1, 500);
camera.position.set(86, 58, 86);

// ?cam=x,y,z  lets screenshots be taken from a fixed viewpoint
const camParam = params.get('cam');
if (camParam) {
  const p = camParam.split(',').map(Number);
  if (p.length === 3 && p.every((v) => Number.isFinite(v))) camera.position.set(p[0], p[1], p[2]);
}

// logarithmic depth buffer keeps precision uniform from near to far,
// which is what stops grazing-angle flicker on the facade grid.
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  logarithmicDepthBuffer: params.has('logdepth'),
  powerPreference: 'high-performance',
});
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.target.set(0, 32, 0);
controls.minDistance = 35;
controls.maxDistance = 320;
controls.maxPolarAngle = Math.PI / 2 + 0.06;

// ===== Bloom post-processing =====
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(innerWidth, innerHeight),
  0.55,   // strength
  0.6,    // radius
  0.85    // threshold (higher = only bright cores bloom, avoids white wash)
);
if (!params.has('nobloom')) {
  composer.addPass(bloomPass);
}
composer.addPass(new OutputPass());

// ===== Environment: sky, fog, PMREM reflections, three-time-of-day lights =====
const envCtrl = createEnvironment(scene, renderer, camera);
const moon = envCtrl.sun;

// ===== Ground: dark plate with glowing green edge =====
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600),
  new THREE.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.88, metalness: 0.15 })
);
ground.name = 'SceneProp';
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.06;
ground.receiveShadow = true;
scene.add(ground);

// inner ground slab under the building
const plot = new THREE.Mesh(
  new THREE.BoxGeometry(74, 0.5, 62),
  new THREE.MeshStandardMaterial({ color: 0x24313f, roughness: 0.8, metalness: 0.2 })
);
plot.name = 'SceneProp';
plot.position.set(0, -0.25, 0);
plot.receiveShadow = true;
scene.add(plot);

// glowing green strips around the plot
const stripMat = new THREE.MeshStandardMaterial({
  color: 0x0b1a12,
  emissive: 0x2effa0,
  emissiveIntensity: 1.6,
  roughness: 0.4,
  metalness: 0,
});
function addStrip(x, z, w, d) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), stripMat);
  m.name = 'SceneProp';
  m.position.set(x, 0.03, z);
  scene.add(m);
}
// thin outer frame strips
addStrip(0, 31, 74, 0.28);
addStrip(0, -31, 74, 0.28);
addStrip(37, 0, 0.28, 62);
addStrip(-37, 0, 0.28, 62);
// inner accent strips
addStrip(0, 13, 56, 0.2);
addStrip(0, -13, 56, 0.2);

// roadway glow lines
const roadMat = new THREE.MeshStandardMaterial({
  color: 0x0a0f16,
  emissive: 0x1a5cff,
  emissiveIntensity: 1.3,
  roughness: 0.5,
});
for (const z of [58, -58]) {
  const road = new THREE.Mesh(new THREE.BoxGeometry(300, 0.1, 0.4), roadMat);
  road.name = 'SceneProp';
  road.position.set(0, 0.02, z);
  scene.add(road);
}

// ===== Surrounding dark buildings =====
const bgMat = new THREE.MeshStandardMaterial({
  color: 0x1a2634, roughness: 0.72, metalness: 0.35,
});
const bgEdgeMat = new THREE.MeshStandardMaterial({
  color: 0x0d1a26, emissive: 0x2ad4ff, emissiveIntensity: 1.1, roughness: 0.5,
});
const edgeLineMat = new THREE.LineBasicMaterial({ color: 0x2ad4ff, transparent: true, opacity: 0.55 });
function addBgBuilding(x, z, w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const b = new THREE.Mesh(geo, bgMat);
  b.name = 'SceneProp';
  b.position.set(x, h / 2, z);
  b.castShadow = true;
  b.receiveShadow = true;
  scene.add(b);

  // thin glowing wireframe edges (not solid top plane)
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeLineMat);
  edges.name = 'SceneProp';
  edges.position.copy(b.position);
  scene.add(edges);

  // scattered window lights on the facing side
  const winMat = new THREE.MeshBasicMaterial({ color: 0x5fd0ff, transparent: true, opacity: 0.7 });
  const cols = Math.max(2, Math.floor(w / 6));
  const rows = Math.max(2, Math.floor(h / 7));
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      if (rnd() > 0.45) continue;
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9), winMat);
      win.name = 'SceneProp';
      win.position.set(
        x - w / 2 + 3 + c * (w - 6) / Math.max(1, cols - 1),
        h / 2 + 3 + r * (h - 6) / Math.max(1, rows - 1) - h / 2,
        z + d / 2 + 0.05
      );
      scene.add(win);
    }
  }
}
addBgBuilding(-78, -54, 34, 30, 26);
addBgBuilding(-40, -62, 22, 20, 20);
addBgBuilding(70, -56, 32, 34, 28);
addBgBuilding(82, 8, 22, 24, 40);
addBgBuilding(-84, 14, 20, 26, 34);
addBgBuilding(18, -70, 26, 16, 18);

// ===== Trees (simple cones) =====
const treeMat = new THREE.MeshStandardMaterial({ color: 0x2e6b4a, roughness: 0.88, metalness: 0, emissive: 0x0a2018, emissiveIntensity: 0.5 });
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.95 });
const treeGeo = new THREE.ConeGeometry(2.1, 7, 7);
const trunkGeo = new THREE.CylinderGeometry(0.35, 0.45, 2.4, 6);

function addTree(x, z, s = 1) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.position.y = 1.2;
  trunk.castShadow = true;
  g.add(trunk);
  const cone = new THREE.Mesh(treeGeo, treeMat);
  cone.position.y = 5.2;
  cone.castShadow = true;
  g.add(cone);
  g.position.set(x, 0, z);
  g.scale.setScalar(s);
  g.name = 'SceneProp';
  scene.add(g);
}
// rows of trees along the plot
for (let i = 0; i < 7; i++) {
  addTree(-33 + i * 11, 24, 0.9 + (i % 3) * 0.12);
  addTree(-33 + i * 11, -24, 0.85 + (i % 4) * 0.1);
}
for (let i = 0; i < 3; i++) {
  addTree(-31, -12 + i * 12, 0.8);
  addTree(31, -12 + i * 12, 0.85);
}

// register scene emissive materials so the time-of-day preset can drive them
envCtrl.registerMaterials({
  stripMat,
  roadMat,
  edgeLineMat,
  bgEdgeMat,
  treeMat,
});

// ===== Glass presets (night, emissive) =====
const GLASS_PRESETS = [
  { id: 'tech_blue', name: '科技蓝', tint: 0x123a72, emissive: 0x3a9bf5, glow: 0.55, opacity: 0.86 },
  { id: 'deep_blue', name: '深蓝',   tint: 0x0a2350, emissive: 0x1e6ad4, glow: 0.42, opacity: 0.90 },
  { id: 'cyan',      name: '青蓝',   tint: 0x083845, emissive: 0x28d8e8, glow: 0.60, opacity: 0.85 },
  { id: 'violet',    name: '紫蓝',   tint: 0x1a1448, emissive: 0x7e60ff, glow: 0.55, opacity: 0.86 },
  { id: 'warm_white', name: '暖白',  tint: 0x2a2b33, emissive: 0xffd9a0, glow: 0.38, opacity: 0.84 },
];

// ===== Floor system: assembly and clipping work in whole storeys =====
const FLOORS = 20;
const FLOOR_H = 3.6;
// the building tips out at 75.4 m (rooftop plant rooms), so the default
// clipping plane must sit ABOVE that or it slices the roof away
const TOP_Y = 78;

// Clipping height when showing "up to floor N".
// Slab for floor n sits at [n*3.6 - 0.10, n*3.6 + 0.02] (SLAB_T=0.12, lift=0.02).
// Cut just BELOW that slab so the current floor's ceiling is removed and you
// can look into the room; the previous floor's slab remains as its own floor.
function heightForFloor(n) {
  if (n <= 0) return 0;
  if (n >= FLOORS) return TOP_Y;       // full tower incl. roof plant
  return n * FLOOR_H - 0.15;           // below this floor's slab bottom
}

const state = {
  assemble: !isStatic,
  rotating: !isStatic,
  rotatingSpeed: 1.2,
  highlight: false,
  clipHeight: TOP_Y,
  clipFloor: FLOORS,
  assembleProgress: 0,
  glassPreset: GLASS_PRESETS.some((p) => p.id === initPreset) ? initPreset : 'tech_blue',
  wallMode: params.get('wall') === 'white' ? 'white' : 'glass',
  envPreset: ENV_PRESETS[params.get('env')] ? params.get('env') : 'night',
};

const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), TOP_Y);

// ?clip=12  -> reveal exactly 12 storeys (1..20)
const clipParam = params.get('clip');
if (clipParam !== null && Number.isFinite(Number(clipParam))) {
  state.clipFloor = Math.max(0, Math.min(FLOORS, Math.round(Number(clipParam))));
  state.clipHeight = heightForFloor(state.clipFloor);
  clipPlane.constant = state.clipHeight;
  state.assemble = false;
  syncClipUI();
}
const meshes = {};

// stable draw order + depth-bias layers for overlapping transparent surfaces.
// Inspired by wuli-3D's GROUND_POLYGON_OFFSET table: each group gets its own
// offset so coplanar/near-coplanar faces never fight, instead of one global value.
const RENDER_ORDER = {
  slabs: 10,
  core: 20,
  lift: 20,
  stair: 20,
  treads: 20,
  riser: 20,
  lobby: 30,
  zoneA: 30,
  zoneB: 30,
  walls: 40,
  columns: 50,
  beams: 50,
  toplight: 60,
};

const POLY_OFFSET = {
  slabs:   [4.0, 8.0],   // 20 stacked slabs, biggest bias
  core:    [3.0, 6.0],
  lift:    [3.0, 6.0],
  stair:   [3.0, 6.0],
  treads:  [3.0, 6.0],
  riser:   [3.0, 6.0],
  lobby:   [3.0, 6.0],
  zoneA:   [2.5, 5.0],
  zoneB:   [2.5, 5.0],
  walls:   [2.0, 4.0],   // curtain wall against columns
  columns: [0, 0],       // opaque: no bias needed
  beams:   [0, 0],
};

// ===== Structural layers =====
// Each layer groups mesh keys. To add stairs / elevators / pipes later,
// split them into new objects in Blender and list their keys here.
const LAYERS = [
  { id: 'all',      name: '完整建筑', keys: null },       // null = everything
  { id: 'frame',    name: '框架结构', keys: ['columns', 'beams', 'slabs'] },
  { id: 'envelope', name: '幕墙隔墙', keys: ['walls', 'zoneA', 'zoneB', 'lobby'] },
  { id: 'core',     name: '核心筒',   keys: ['core'] },
  { id: 'elevator', name: '电梯井',   keys: ['lift'] },
  { id: 'stair',    name: '楼梯',     keys: ['stair', 'treads'] },
  { id: 'riser',    name: '管道井',   keys: ['riser'] },
  { id: 'roof',     name: '屋顶设备', keys: ['roof', 'roofbuild', 'toplight'] },
];
state.activeLayer = 'all';

// ===== Load building =====
const loader = new GLTFLoader();
// cache-buster: the model file name never changes, so browsers would keep
// serving the old GLB after a rebuild
const MODEL_URL = '/models/building_20f_v9.glb';
loader.load(MODEL_URL, (gltf) => {
  const model = gltf.scene;
  model.position.set(-15, 0, 9);
  model.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    // keep the material baked in Blender/GLB, only add clipping support
    const n = child.name || '';
    let key = 'other';
    // ROOF must be tested BEFORE SLAB: the object used to be named ROOF_SLAB
    // and "SLAB" matched first, so the roof was treated as a glass floor.
    if (n.includes('ROOF_BUILD')) key = 'roofbuild';
    else if (n.includes('ROOF')) key = 'roof';
    else if (n.includes('COLUMN')) key = 'columns';
    else if (n.includes('BEAM')) key = 'beams';
    else if (n.includes('SLAB')) key = 'slabs';
    else if (n.includes('EXT_WALL')) key = 'walls';
    else if (n.includes('CORE_STAIR_TREADS')) key = 'treads';
    else if (n.includes('CORE_LIFT')) key = 'lift';
    else if (n.includes('CORE_STAIR')) key = 'stair';
    else if (n.includes('CORE_RISER')) key = 'riser';
    else if (n.includes('CORE_SHELL')) key = 'core';
    else if (n.includes('CORE')) key = 'core';
    else if (n.includes('LOBBY')) key = 'lobby';
    else if (n.includes('WALLS_A')) key = 'zoneA';
    else if (n.includes('WALLS_B')) key = 'zoneB';
    else if (n.includes('TOP_LIGHT')) key = 'toplight';

    // the roof is a huge flat plate right under the sun: receiving its own
    // shadow produces acne speckles, and it has nothing above it to shade
    if (key === 'roof') child.receiveShadow = false;

    // ?hide=slabs,walls  -> temporary isolation for debugging
    if (HIDE.has(key)) {
      child.visible = false;
      meshes[key] = child;
      return;
    }

    child.material = child.material.clone();
    child.material.clippingPlanes = [clipPlane];
    // FrontSide only: transparent DoubleSide draws every face twice and the
    // blend order jitters as the camera orbits -> visible flicker.
    child.material.side = THREE.FrontSide;
    child.material.depthWrite = !child.material.transparent;
    // fixed draw order for transparent groups: sorting then stays stable
    child.renderOrder = RENDER_ORDER[key] ?? 0;

    // 20 stacked slabs live in ONE merged mesh, so alpha blending has no
    // per-face sorting and looking straight down makes the order jitter.
    // Keeping depthWrite ON lets the z-buffer decide occlusion deterministically
    // (no flicker); opacity is raised so the glass still reads as glass.
    if (child.material.transparent) {
      child.material.transparent = true;
      child.material.depthWrite = true;
      child.material.opacity = Math.max(child.material.opacity, 0.82);
      const off = POLY_OFFSET[key] || [2.0, 4.0];
      if (off[0] || off[1]) {
        child.material.polygonOffset = true;
        child.material.polygonOffsetFactor = off[0];
        child.material.polygonOffsetUnits = off[1];
      }
    }

    // glass walls get the window-light shader: individual lit rooms instead
    // of one flat glowing sheet. Offsets are baked into the model position.
    if (key === 'walls' && state.wallMode === 'glass') {
      applyWindowShader(child.material, {
        floorHeight: 3.6,
        bayWidth: 2.0,
        litRatio: 0.34,
        warm: 0xffd9a0,
        cool: 0xbfe0ff,
        glow: 1.15,
      });
    }

    child.material.needsUpdate = true;

    meshes[key] = child;
  });

  applyScheme();
  applyEnvironment(state.envPreset);
  scene.add(model);
  collectSceneProps(model);
  loadingEl.classList.add('hidden');
  buildPresetButtons();

  // ?layer=frame  -> start with a single structural layer isolated
  const layerParam = params.get('layer');
  if (layerParam && LAYERS.some((l) => l.id === layerParam)) {
    applyLayer(layerParam);
  } else {
    setStatus(ENV_PRESETS[state.envPreset].name + ' · 科技蓝幕墙');
  }
}, undefined, (err) => {
  loadingEl.textContent = '模型加载失败: ' + err.message;
  console.error(err);
});

// scheme switch only adjusts the emissive tint on top of the GLB baked materials
function applyScheme() {
  const p = GLASS_PRESETS.find((x) => x.id === state.glassPreset) || GLASS_PRESETS[0];

  for (const key of ['core', 'slabs', 'zoneA', 'zoneB', 'lobby']) {
    const m = meshes[key];
    if (!m) continue;
    m.material.emissive.setHex(p.emissive);
    m.material.emissiveIntensity = key === 'slabs' ? p.glow * 1.6 : p.glow;
    m.material.needsUpdate = true;
  }

  // exterior wall: glass curtain wall with lit windows, or solid white
  const w = meshes.walls;
  if (w) {
    if (state.wallMode === 'glass') {
      w.material.color.setHex(0x123a72);
      w.material.emissive.setHex(0x000000);
      w.material.emissiveIntensity = 0;
      w.material.transparent = true;
      w.material.opacity = p.opacity;
      w.material.roughness = 0.15;
      w.material.metalness = 0.10;
      w.material.envMapIntensity = 1.2;
      w.material.depthWrite = true;
      setWindowShaderPreset(w, {
        warm: p.emissive === 0xffd9a0 ? 0xffd9a0 : 0xffd9a0,
        cool: 0xbfe0ff,
        litRatio: 0.32,
        glow: 0.6 + p.glow,
      });
    } else {
      w.material.color.setHex(0xdde6f2);
      w.material.emissive.setHex(0x223044);
      w.material.emissiveIntensity = 0.2;
      w.material.transparent = false;
      w.material.opacity = 1;
      w.material.roughness = 0.6;
      w.material.metalness = 0.05;
      w.material.depthWrite = true;
    }
    w.material.needsUpdate = true;
  }

  // roof light band follows the chosen glow colour
  const tl = meshes.toplight;
  if (tl) {
    tl.material.emissive.setHex(p.emissive);
    // a soft rim light, not a neon strip: keep it just under the bloom
    // threshold so it reads as an edge highlight instead of a white halo
    tl.material.emissiveIntensity = 0.55;
    tl.material.needsUpdate = true;
  }
}

// apply a time-of-day preset across sky, fog, lights, bloom and emissives
function applyEnvironment(key) {
  state.envPreset = key;
  const p = ENV_PRESETS[key] || ENV_PRESETS.night;
  envCtrl.applyPreset(key, renderer, bloomPass);

  // interior glass glow scales with time of day (bright at night, dim by day)
  const interiorScale = key === 'night' ? 1.0 : key === 'sunset' ? 0.6 : 0.15;
  for (const k of ['core', 'slabs', 'zoneA', 'zoneB', 'lobby']) {
    const m = meshes[k];
    if (!m) continue;
    const base = GLASS_PRESETS.find((x) => x.id === state.glassPreset) || GLASS_PRESETS[0];
    m.material.emissiveIntensity = (k === 'slabs' ? base.glow * 1.6 : base.glow) * interiorScale;
    m.material.needsUpdate = true;
  }
  if (meshes.walls?.material.userData.windowUniforms) {
    const base = GLASS_PRESETS.find((x) => x.id === state.glassPreset) || GLASS_PRESETS[0];
    const u = meshes.walls.material.userData.windowUniforms;
    u.uGlow.value = (0.6 + base.glow) * (key === 'day' ? 0.25 : key === 'sunset' ? 0.7 : 1.0);
  }
}

// ===== Layer isolation =====
// Hide/show whole structural groups. Scene props (ground, trees, background
// buildings, sky, lights) stay visible unless 'all' is not selected.

// scene props that should disappear when a structure layer is isolated
let buildingModel = null;
function collectSceneProps(model) { buildingModel = model; }

function applyLayer(layerId) {
  state.activeLayer = layerId;
  const layer = LAYERS.find((l) => l.id === layerId) || LAYERS[0];
  const visibleKeys = layer.keys ? new Set(layer.keys) : null;
  const isolate = layerId !== 'all';

  // building meshes
  for (const [key, mesh] of Object.entries(meshes)) {
    if (!mesh) continue;
    if (HIDE.has(key)) { mesh.visible = false; continue; }
    mesh.visible = visibleKeys ? visibleKeys.has(key) : true;
  }

  // hide any scene child that is not the model / sky / stars / light
  for (const o of scene.children) {
    if (o === buildingModel || o.name === 'SkyDome' || o.name === 'NightStars' || o.isLight) continue;
    o.visible = !isolate;
  }
  // shadow map from hidden props can linger; force a refresh
  renderer.shadowMap.needsUpdate = true;

  syncLayerUI();
  setStatus(layer.name + (layerId === 'all' ? '' : ' · 单独查看'));
}

// ===== Loop =====
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();

  if (state.assemble) {
    // 20 discrete steps: each floor snaps into place with a short ease-out,
    // then holds while the next one arrives. Total ~7.2s, 0.36s per floor.
    const total = 7.2;
    state.assembleProgress = Math.min(1, state.assembleProgress + dt / total);
    const p = state.assembleProgress;

    // which floor we're currently placing (1..FLOORS)
    const floorNow = Math.max(1, Math.ceil(p * FLOORS));
    const withinFloor = (p * FLOORS) - (floorNow - 1); // 0..1 inside this floor
    const snap = Math.min(1, withinFloor / 0.42);       // first 42% = animate
    const eased = 1 - Math.pow(1 - snap, 3);

    const hPrev = heightForFloor(floorNow - 1);
    const hNext = heightForFloor(floorNow);
    state.clipHeight = hPrev + (hNext - hPrev) * eased;
    state.clipFloor = floorNow;
    clipPlane.constant = state.clipHeight;
    syncClipUI();
    if (state.assembleProgress >= 1) {
      state.assemble = false;
      $('btnAssemble').classList.remove('active');
      setStatus('组装完成 · 20 层已就位');
    }
  }

  controls.autoRotate = state.rotating;
  controls.autoRotateSpeed = state.rotatingSpeed;
  controls.update();
  envCtrl.update(clock.elapsedTime, camera);
  composer.render();
}
animate();

// ===== UI =====
function $(id) { return document.getElementById(id); }
function setStatus(text) { statusEl.textContent = text; }
function syncClipUI() {
  $('clipSlider').value = state.clipFloor;
  $('clipValue').textContent = state.clipFloor + '层';
}

function syncLayerUI() {
  const wrap = $('structureLayers');
  if (!wrap) return;
  [...wrap.children].forEach((c) => {
    c.classList.toggle('active', c.dataset.layer === state.activeLayer);
  });
}

function buildPresetButtons() {
  // structural layers
  const layerWrap = $('structureLayers');
  if (layerWrap) {
    layerWrap.innerHTML = '';
    LAYERS.forEach((layer) => {
      const btn = document.createElement('button');
      btn.className = 'chip' + (layer.id === state.activeLayer ? ' active' : '');
      btn.dataset.layer = layer.id;
      btn.textContent = layer.name;
      btn.onclick = () => applyLayer(layer.id);
      layerWrap.appendChild(btn);
    });
  }

  // time-of-day presets
  const envWrap = $('envPresets');
  if (envWrap) {
    envWrap.innerHTML = '';
    Object.values(ENV_PRESETS).forEach((env) => {
      const btn = document.createElement('button');
      btn.className = 'chip' + (env.id === state.envPreset ? ' active' : '');
      btn.textContent = env.name;
      btn.onclick = () => {
        applyEnvironment(env.id);
        [...envWrap.children].forEach((c) => c.classList.remove('active'));
        btn.classList.add('active');
        setStatus(env.name + ' · ' + (GLASS_PRESETS.find((x) => x.id === state.glassPreset)?.name || ''));
      };
      envWrap.appendChild(btn);
    });
  }

  const wrap = $('glassPresets');
  if (!wrap) return;
  wrap.innerHTML = '';
  GLASS_PRESETS.forEach((preset) => {
    const btn = document.createElement('button');
    btn.className = 'chip' + (preset.id === state.glassPreset ? ' active' : '');
    btn.textContent = preset.name;
    btn.onclick = () => {
      state.glassPreset = preset.id;
      applyScheme();
      [...wrap.children].forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      setStatus('幕墙方案：' + preset.name);
    };
    wrap.appendChild(btn);
  });

  const wallWrap = $('wallModes');
  if (!wallWrap) return;
  const modes = [{ id: 'glass', name: '玻璃幕墙' }, { id: 'white', name: '白色实墙' }];
  wallWrap.innerHTML = '';
  modes.forEach((mode) => {
    const btn = document.createElement('button');
    btn.className = 'chip' + (mode.id === state.wallMode ? ' active' : '');
    btn.textContent = mode.name;
    btn.onclick = () => {
      state.wallMode = mode.id;
      applyScheme();
      [...wallWrap.children].forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      setStatus('外墙：' + mode.name);
    };
    wallWrap.appendChild(btn);
  });
}

$('btnAssemble').onclick = () => {
  state.assemble = true;
  state.assembleProgress = 0;
  state.clipFloor = 0;
  state.clipHeight = 0;
  clipPlane.constant = 0;
  syncClipUI();
  $('btnAssemble').classList.add('active');
  setStatus('楼层组装 · 逐层落位');
};

$('btnRotate').onclick = () => {
  state.rotating = !state.rotating;
  $('btnRotate').classList.toggle('active', state.rotating);
  setStatus(state.rotating ? '自动旋转中' : '自动旋转已停止');
};

$('btnReset').onclick = () => {
  camera.position.set(86, 58, 86);
  controls.target.set(0, 32, 0);
  state.clipFloor = FLOORS;
  state.clipHeight = heightForFloor(FLOORS);
  clipPlane.constant = state.clipHeight;
  syncClipUI();
  setStatus('视图已重置');
};

$('btnHighlight').onclick = () => {
  state.highlight = !state.highlight;
  const bright = { lobby: 0xff5f5f, zoneA: 0x5fa8ff, zoneB: 0x5fe0a0 };
  for (const key of ['lobby', 'zoneA', 'zoneB']) {
    const m = meshes[key];
    if (!m) continue;
    if (state.highlight) {
      m.material.emissive.setHex(bright[key]);
      m.material.emissiveIntensity = 2.0;
    }
    m.material.needsUpdate = true;
  }
  if (!state.highlight) applyScheme();
  $('btnHighlight').classList.toggle('active', state.highlight);
  setStatus(state.highlight ? '三分区高亮中' : '分区颜色已恢复');
};

$('clipSlider').oninput = (e) => {
  state.assemble = false;
  $('btnAssemble').classList.remove('active');
  state.clipFloor = Number(e.target.value);
  state.clipHeight = heightForFloor(state.clipFloor);
  clipPlane.constant = state.clipHeight;
  $('clipValue').textContent = state.clipFloor + '层';
  setStatus('显示至第 ' + state.clipFloor + ' 层');
};

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});
