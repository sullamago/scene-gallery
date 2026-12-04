import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const container = document.getElementById('app');
const statusEl = document.getElementById('status');
const loadingEl = document.getElementById('loading');

// ===== Scene / Camera / Renderer =====
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fb3c8);
scene.fog = new THREE.Fog(0x9fb3c8, 240, 480);

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 1000);
camera.position.set(78, 52, 78);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.target.set(0, 36, 0);
controls.minDistance = 30;
controls.maxDistance = 300;
controls.maxPolarAngle = Math.PI / 2 + 0.08;

// ===== Environment (critical for glass reflections) =====
const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
scene.environment = envRT.texture;

// ===== Lights =====
scene.add(new THREE.AmbientLight(0xffffff, 0.45));
const hemi = new THREE.HemisphereLight(0xdce9ff, 0x6b7a8d, 0.8);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff6e8, 2.0);
sun.position.set(60, 110, 50);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -70;
sun.shadow.camera.right = 70;
sun.shadow.camera.top = 95;
sun.shadow.camera.bottom = -25;
sun.shadow.camera.far = 320;
scene.add(sun);

// ground grid (light theme)
const grid = new THREE.GridHelper(220, 44, 0xaebdcf, 0xc8d3e0);
scene.add(grid);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(400, 400),
  new THREE.MeshStandardMaterial({ color: 0xb8c6d6, roughness: 0.95, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.05;
ground.receiveShadow = true;
scene.add(ground);

// ===== Glass material presets =====
const GLASS_PRESETS = [
  { id: 'ultra_clear', name: '超白玻', tint: 0xa8cfdf, opacity: 0.34, transmission: 0.0, roughness: 0.06 },
  { id: 'light_blue',  name: '淡蓝玻', tint: 0x6fb4e8, opacity: 0.48, transmission: 0.0, roughness: 0.08 },
  { id: 'blue_grey',   name: '蓝灰玻', tint: 0x4a6b8a, opacity: 0.58, transmission: 0.0, roughness: 0.10 },
  { id: 'light_green', name: '浅绿玻', tint: 0x7ec49e, opacity: 0.48, transmission: 0.0, roughness: 0.08 },
  { id: 'frosted',     name: '白磨砂', tint: 0xe4ebf0, opacity: 0.72, transmission: 0.0, roughness: 0.6 },
];

const WALL_MODES = [
  { id: 'white',  name: '白色实墙' },
  { id: 'glass',  name: '玻璃幕墙' },
];

// allow ?preset=xxx&wall=glass|white for batch screenshots
const params = new URLSearchParams(location.search);
const initPreset = params.get('preset');
const initWall = params.get('wall');

const state = {
  assemble: !params.has('static'),
  rotating: !params.has('static'),
  rotatingSpeed: 1.2,
  highlight: false,
  clipHeight: 72,
  assembleProgress: 0,
  glassPreset: GLASS_PRESETS.some((p) => p.id === initPreset) ? initPreset : 'light_blue',
  wallMode: initWall === 'white' ? 'white' : 'glass',
};

// clipping plane
const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 72);
const meshes = {};

// ===== Load GLB =====
const loader = new GLTFLoader();
loader.load('/models/building_20f.glb', (gltf) => {
  const model = gltf.scene;
  model.position.set(-15, 0, 9);

  model.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    child.material = child.material.clone();
    child.material.clippingPlanes = [clipPlane];
    child.material.side = THREE.DoubleSide;

    const name = child.name || '';
    let key = 'other';
    if (name.includes('COLUMN')) key = 'columns';
    else if (name.includes('BEAM')) key = 'beams';
    else if (name.includes('SLAB')) key = 'slabs';
    else if (name.includes('EXT_WALL')) key = 'walls';
    else if (name.includes('CORE')) key = 'core';
    else if (name.includes('LOBBY')) key = 'lobby';
    else if (name.includes('WALLS_A')) key = 'zoneA';
    else if (name.includes('WALLS_B')) key = 'zoneB';

    meshes[key] = child;
  });

  // upgrade material types
  for (const key of Object.keys(meshes)) {
    const m = meshes[key];
    m.material = toPhysical(m.material);
    m.material.needsUpdate = true;
  }

  applyScheme();

  scene.add(model);
  loadingEl.classList.add('hidden');
  buildPresetButtons();
  setStatus('已加载 · 白色框架 + 玻璃');
}, undefined, (err) => {
  loadingEl.textContent = '模型加载失败: ' + err.message;
  console.error(err);
});

// convert to MeshPhysicalMaterial so transmission / refraction works
function toPhysical(mat) {
  const p = new THREE.MeshPhysicalMaterial({
    color: mat.color ? mat.color.clone() : new THREE.Color(0xffffff),
    metalness: mat.metalness ?? 0,
    roughness: mat.roughness ?? 0.5,
    transparent: mat.transparent ?? false,
    opacity: mat.opacity ?? 1,
    transmission: mat.transmission ?? 0,
    ior: mat.ior ?? 1.45,
    thickness: 0.4,
    side: THREE.DoubleSide,
    clippingPlanes: [clipPlane],
    envMapIntensity: 1.0,
  });
  p.name = mat.name;
  return p;
}

// apply current glass preset + wall mode
function applyScheme() {
  const preset = GLASS_PRESETS.find((p) => p.id === state.glassPreset) || GLASS_PRESETS[0];

  // interior glass: very faint so 20 stacked layers don't turn into white haze
  for (const key of ['core', 'slabs', 'zoneA', 'zoneB', 'lobby']) {
    const m = meshes[key];
    if (!m) continue;
    m.material.color.setHex(preset.tint);
    m.material.transmission = 0;
    m.material.opacity = key === 'slabs' ? 0.16 : 0.10;
    m.material.roughness = 0.12;
    m.material.transparent = true;
    m.material.depthWrite = false;
    m.material.metalness = 0.0;
    m.material.envMapIntensity = 0.8;
    m.material.side = THREE.FrontSide;
    m.material.needsUpdate = true;
  }

  // exterior wall: white solid or glass curtain wall
  const w = meshes.walls;
  if (w) {
    if (state.wallMode === 'glass') {
      w.material.color.setHex(preset.tint);
      w.material.transmission = 0;
      w.material.opacity = preset.opacity;
      w.material.roughness = preset.roughness;
      w.material.transparent = true;
      w.material.depthWrite = false;
      w.material.metalness = 0.25;
      w.material.envMapIntensity = 2.0;
      w.material.side = THREE.FrontSide;
    } else {
      w.material.color.setHex(0xfafbfc);
      w.material.transmission = 0;
      w.material.opacity = 1;
      w.material.roughness = 0.5;
      w.material.transparent = false;
      w.material.depthWrite = true;
      w.material.metalness = 0.02;
      w.material.envMapIntensity = 0.75;
      w.material.side = THREE.DoubleSide;
    }
    w.material.needsUpdate = true;
  }

  // white frame stays opaque and bright
  for (const key of ['columns', 'beams']) {
    const m = meshes[key];
    if (!m) continue;
    m.material.color.setHex(0xf2f4f6);
    m.material.transmission = 0;
    m.material.opacity = 1;
    m.material.roughness = 0.42;
    m.material.transparent = false;
    m.material.depthWrite = true;
    m.material.metalness = 0.15;
    m.material.envMapIntensity = 0.9;
    m.material.needsUpdate = true;
  }
}

// ===== Animation loop =====
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();

  if (state.assemble) {
    state.assembleProgress = Math.min(1, state.assembleProgress + dt / 6);
    const eased = 1 - Math.pow(1 - state.assembleProgress, 3);
    state.clipHeight = eased * 72;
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
  renderer.render(scene, camera);
}
animate();

// ===== UI helpers =====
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
      setStatus('玻璃方案：' + preset.name);
    };
    wrap.appendChild(btn);
  });

  const wallWrap = $('wallModes');
  if (!wallWrap) return;
  wallWrap.innerHTML = '';
  WALL_MODES.forEach((mode) => {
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

// ===== Controls =====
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
  camera.position.set(78, 52, 78);
  controls.target.set(0, 36, 0);
  state.clipHeight = 72;
  clipPlane.constant = 72;
  syncClipUI();
  setStatus('视图已重置');
};

$('btnHighlight').onclick = () => {
  state.highlight = !state.highlight;
  const bright = { lobby: 0xff7b7b, zoneA: 0x7bb0ff, zoneB: 0x7be0a5 };
  for (const key of ['lobby', 'zoneA', 'zoneB']) {
    const m = meshes[key];
    if (!m) continue;
    if (state.highlight) {
      m.material.color.setHex(bright[key]);
      m.material.emissive = new THREE.Color(bright[key]);
      m.material.emissiveIntensity = 0.45;
    } else {
      m.material.emissive = new THREE.Color(0x000000);
      m.material.emissiveIntensity = 0;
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
});
