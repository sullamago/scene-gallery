import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const container = document.getElementById('app');
const statusEl = document.getElementById('status');
const loadingEl = document.getElementById('loading');

// ===== Scene / Camera / Renderer =====
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1117);
scene.fog = new THREE.Fog(0x0e1117, 150, 320);

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 1000);
camera.position.set(78, 52, 78);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.target.set(0, 36, 0);
controls.minDistance = 30;
controls.maxDistance = 300;
controls.maxPolarAngle = Math.PI / 2 + 0.1;

// ===== Lights =====
scene.add(new THREE.AmbientLight(0xffffff, 1.5));
const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x404050, 1.2);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(60, 100, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -60;
sun.shadow.camera.right = 60;
sun.shadow.camera.top = 90;
sun.shadow.camera.bottom = -20;
sun.shadow.camera.far = 300;
scene.add(sun);

// ground grid
const grid = new THREE.GridHelper(200, 40, 0x2a3550, 0x1a2233);
scene.add(grid);

// ===== State =====
const state = {
  assemble: true,
  rotating: true,          // 默认自动旋转，打开即有动效
  wallsHidden: false,
  highlight: false,
  clipHeight: 72,
  assembleProgress: 0,
  assembleHold: 0,         // 组装完成后停留计时
  assembleLoop: true,      // 循环播放组装动画
};

// clipping plane: keep points with y < clipHeight
const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 72);
const meshes = {};
const originalColors = {};

// ===== Load GLB =====
const loader = new GLTFLoader();
loader.load('/models/building_20f.glb', (gltf) => {
  const model = gltf.scene;
  // center building horizontally: original X 0-30, Z -18-0
  model.position.set(-15, 0, 9);

  model.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    child.material = child.material.clone();
    child.material.clippingPlanes = [clipPlane];
    child.material.side = THREE.DoubleSide;
    // Poly Haven weathered concrete is dark; brighten the map tint for readability
    if (child.material.map) child.material.color.setRGB(1.45, 1.45, 1.45);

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
    originalColors[key] = child.material.color.clone();
  });

  scene.add(model);
  loadingEl.classList.add('hidden');
}, undefined, (err) => {
  loadingEl.textContent = '模型加载失败: ' + err.message;
  console.error(err);
});

// ===== Animation loop =====
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();

  if (state.assemble) {
    state.assembleProgress = Math.min(1, state.assembleProgress + dt / 6);
    const eased = easeOutCubic(state.assembleProgress);
    state.clipHeight = eased * 72;
    clipPlane.constant = state.clipHeight;
    syncClipUI();
    if (state.assembleProgress >= 1) {
      state.assemble = false;
      setActive('btnAssemble', false);
      setStatus('组装完成 · 可自由查看');
    }
  }

  controls.autoRotate = state.rotating;
  controls.autoRotateSpeed = 1.2;
  controls.update();
  renderer.render(scene, camera);
}
animate();

function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

// ===== UI helpers =====
function $(id) { return document.getElementById(id); }
function setStatus(text) { statusEl.textContent = '当前：' + text; }
function setActive(id, on) { $(id).classList.toggle('active', on); }
function syncClipUI() {
  $('clipSlider').value = Math.round(state.clipHeight * 10);
  $('clipValue').textContent = state.clipHeight.toFixed(1) + 'm';
}

// ===== Controls =====
$('btnAssemble').onclick = () => {
  state.assemble = true;
  state.assembleProgress = 0;
  setActive('btnAssemble', true);
  setStatus('楼层组装动画播放中');
};

$('btnRotate').onclick = (e) => {
  state.rotating = !state.rotating;
  setActive('btnRotate', state.rotating);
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

$('btnWalls').onclick = (e) => {
  state.wallsHidden = !state.wallsHidden;
  const w = meshes.walls;
  if (w) {
    w.material.transparent = state.wallsHidden;
    w.material.opacity = state.wallsHidden ? 0.12 : 1;
    w.material.depthWrite = !state.wallsHidden;
  }
  setActive('btnWalls', state.wallsHidden);
  setStatus(state.wallsHidden ? '外墙半透明 · 内部结构可见' : '外墙已恢复');
};

$('btnHighlight').onclick = (e) => {
  state.highlight = !state.highlight;
  const colors = { lobby: 0xd94a4a, zoneA: 0x4a87f0, zoneB: 0x4ac97a };
  const bright = { lobby: 0xff6b6b, zoneA: 0x6ba3ff, zoneB: 0x6fe09b };
  for (const key of ['lobby', 'zoneA', 'zoneB']) {
    const m = meshes[key];
    if (!m) continue;
    if (state.highlight) {
      m.material.color.setHex(bright[key]);
      m.material.emissive = new THREE.Color(bright[key]);
      m.material.emissiveIntensity = 0.35;
    } else {
      m.material.color.copy(originalColors[key]);
      m.material.emissive = new THREE.Color(0x000000);
      m.material.emissiveIntensity = 0;
    }
  }
  setActive('btnHighlight', state.highlight);
  setStatus(state.highlight ? '三分区高亮中' : '分区颜色已恢复');
};

$('clipSlider').oninput = (e) => {
  state.assemble = false;
  setActive('btnAssemble', false);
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
