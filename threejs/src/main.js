import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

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
scene.background = new THREE.Color(0x1b2531);
scene.fog = new THREE.Fog(0x1b2531, 200, 440);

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
  0.62,   // strength
  0.7,    // radius
  0.72    // threshold (higher = only bright cores bloom)
);
if (!params.has('nobloom')) {
  composer.addPass(bloomPass);
}
composer.addPass(new OutputPass());

// ===== Lights (dim, night) =====
scene.add(new THREE.AmbientLight(0x4a6288, 1.5));
const hemi = new THREE.HemisphereLight(0x53759e, 0x0e1520, 1.3);
scene.add(hemi);
const moon = new THREE.DirectionalLight(0xbcd8ff, 2.0);
moon.position.set(70, 120, 60);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
moon.shadow.camera.left = -80;
moon.shadow.camera.right = 80;
moon.shadow.camera.top = 100;
moon.shadow.camera.bottom = -30;
moon.shadow.camera.far = 340;
// big flat roof surfaces otherwise show shadow acne (speckled bands)
moon.shadow.bias = -0.0004;
moon.shadow.normalBias = 0.06;
scene.add(moon);

// ===== Ground: dark plate with glowing green edge =====
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600),
  new THREE.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.88, metalness: 0.15 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.06;
ground.receiveShadow = true;
scene.add(ground);

// inner ground slab under the building
const plot = new THREE.Mesh(
  new THREE.BoxGeometry(74, 0.5, 62),
  new THREE.MeshStandardMaterial({ color: 0x24313f, roughness: 0.8, metalness: 0.2 })
);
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
  b.position.set(x, h / 2, z);
  b.castShadow = true;
  b.receiveShadow = true;
  scene.add(b);

  // thin glowing wireframe edges (not solid top plane)
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeLineMat);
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

// ===== Glass presets (night, emissive) =====
const GLASS_PRESETS = [
  { id: 'tech_blue', name: '科技蓝', tint: 0x123a72, emissive: 0x3a9bf5, glow: 0.55, opacity: 0.86 },
  { id: 'deep_blue', name: '深蓝',   tint: 0x0a2350, emissive: 0x1e6ad4, glow: 0.42, opacity: 0.90 },
  { id: 'cyan',      name: '青蓝',   tint: 0x083845, emissive: 0x28d8e8, glow: 0.60, opacity: 0.85 },
  { id: 'violet',    name: '紫蓝',   tint: 0x1a1448, emissive: 0x7e60ff, glow: 0.55, opacity: 0.86 },
  { id: 'warm_white', name: '暖白',  tint: 0x2a2b33, emissive: 0xffd9a0, glow: 0.38, opacity: 0.84 },
];

// the building tips out at 75.4 m (rooftop plant rooms), so the default
// clipping plane must sit ABOVE that or it slices the roof away
const TOP_Y = 78;

const state = {
  assemble: !isStatic,
  rotating: !isStatic,
  rotatingSpeed: 1.2,
  highlight: false,
  clipHeight: TOP_Y,
  assembleProgress: 0,
  glassPreset: GLASS_PRESETS.some((p) => p.id === initPreset) ? initPreset : 'tech_blue',
  wallMode: params.get('wall') === 'white' ? 'white' : 'glass',
};

const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), TOP_Y);

// ?clip=40  -> cut the model at 40 m (useful for inspecting slab/column joints)
const clipParam = params.get('clip');
if (clipParam !== null && Number.isFinite(Number(clipParam))) {
  state.clipHeight = Number(clipParam);
  clipPlane.constant = state.clipHeight;
  state.assemble = false;
}
const meshes = {};

// stable draw order for overlapping transparent surfaces
const RENDER_ORDER = {
  slabs: 10,
  core: 20,
  lobby: 30,
  zoneA: 30,
  zoneB: 30,
  walls: 40,
  columns: 50,
  beams: 50,
  toplight: 60,
};

// ===== Load building =====
const loader = new GLTFLoader();
// cache-buster: the model file name never changes, so browsers would keep
// serving the old GLB after a rebuild
const MODEL_URL = '/models/building_20f_v8.glb';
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
      child.material.polygonOffset = true;
      child.material.polygonOffsetFactor = 4.0;
      child.material.polygonOffsetUnits = 8.0;
    }
    child.material.needsUpdate = true;

    meshes[key] = child;
  });

  applyScheme();
  scene.add(model);
  loadingEl.classList.add('hidden');
  buildPresetButtons();
  setStatus('夜景模式 · 科技蓝幕墙');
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

  // exterior wall: glass curtain wall or solid white
  const w = meshes.walls;
  if (w) {
    if (state.wallMode === 'glass') {
      w.material.color.setHex(0x123a72);
      w.material.emissive.setHex(p.emissive);
      w.material.emissiveIntensity = p.glow;
      w.material.transparent = true;
      w.material.opacity = p.opacity;
      w.material.roughness = 0.15;
      w.material.metalness = 0.10;
      w.material.depthWrite = true;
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

// ===== Loop =====
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();

  if (state.assemble) {
    state.assembleProgress = Math.min(1, state.assembleProgress + dt / 6);
    const eased = 1 - Math.pow(1 - state.assembleProgress, 3);
    state.clipHeight = eased * TOP_Y;
    clipPlane.constant = state.clipHeight;
    syncClipUI();
    if (state.assembleProgress >= 1) {
      state.assemble = false;
      $('btnAssemble').classList.remove('active');
      setStatus('组装完成 · 可自由查看');
    }
  }

  controls.autoRotate = state.rotating;
  controls.autoRotateSpeed = state.rotatingSpeed;
  controls.update();
  composer.render();
}
animate();

// ===== UI =====
function $(id) { return document.getElementById(id); }
function setStatus(text) { statusEl.textContent = text; }
function syncClipUI() {
  $('clipSlider').value = Math.round(state.clipHeight * 10);
  $('clipValue').textContent = state.clipHeight.toFixed(1) + 'm';
}

function buildPresetButtons() {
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
  $('btnAssemble').classList.add('active');
  setStatus('楼层组装动画播放中');
};

$('btnRotate').onclick = () => {
  state.rotating = !state.rotating;
  $('btnRotate').classList.toggle('active', state.rotating);
  setStatus(state.rotating ? '自动旋转中' : '自动旋转已停止');
};

$('btnReset').onclick = () => {
  camera.position.set(86, 58, 86);
  controls.target.set(0, 32, 0);
  state.clipHeight = TOP_Y;
  clipPlane.constant = TOP_Y;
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
  state.clipHeight = e.target.value / 10;
  clipPlane.constant = state.clipHeight;
  $('clipValue').textContent = state.clipHeight.toFixed(1) + 'm';
  setStatus('剖切至 ' + state.clipHeight.toFixed(1) + 'm');
};

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});
