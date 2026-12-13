import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { enhanceMaterials } from './materials.js';

const MODEL_URL = './models/hubei_campus_base.glb';

// ------------------------------------------------------------ 渲染器 / 场景

const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearAlpha(0);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
app.appendChild(renderer.domElement);

// 建筑名称标注层（CSS2D，不受深度遮挡，但靠距离过滤控制数量）
const labelRenderer = new CSS2DRenderer({ element: document.getElementById('labels') });
labelRenderer.setSize(window.innerWidth, window.innerHeight);
labelRenderer.domElement.style.position = 'fixed';
labelRenderer.domElement.style.top = '0';
labelRenderer.domElement.style.pointerEvents = 'none';

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xdfe6ec, 1800, 5200);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 2, 12000);
camera.position.set(760, 820, 900);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 120;
controls.maxDistance = 3600;
controls.maxPolarAngle = Math.PI * 0.495; // 不许钻到地面以下
controls.autoRotate = true;
controls.autoRotateSpeed = 0.32;
controls.target.set(0, 0, 0);

// 用户一动就停自转
renderer.domElement.addEventListener('pointerdown', () => { controls.autoRotate = false; });

// ------------------------------------------------------------ 光照

const sun = new THREE.DirectionalLight(0xfff2df, 2.6);
sun.position.set(420, 760, 320);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -780;
sun.shadow.camera.right = 780;
sun.shadow.camera.top = 780;
sun.shadow.camera.bottom = -780;
sun.shadow.camera.near = 100;
sun.shadow.camera.far = 2600;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 1.2;
scene.add(sun);
scene.add(sun.target);

const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x6f7a63, 1.15);
scene.add(hemi);

const fill = new THREE.DirectionalLight(0xbcd4ff, 0.35);
fill.position.set(-500, 320, -420);
scene.add(fill);

// ------------------------------------------------------------ 光照预设

const PRESETS = {
  day: {
    sky: ['#cfe3f5', '#eef3f5'],
    fog: 0xdfe6ec,
    fogNear: 2000, fogFar: 5600,
    sunColor: 0xfff2df, sunIntensity: 2.6, sunPos: [420, 760, 320],
    hemiSky: 0xcfe3ff, hemiGround: 0x6f7a63, hemiIntensity: 1.15,
    fillIntensity: 0.35,
    exposure: 1.05, night: 0.0,
  },
  dusk: {
    sky: ['#f3c79a', '#8f9fb8'],
    fog: 0xe6cdb8,
    fogNear: 1500, fogFar: 4800,
    sunColor: 0xffb070, sunIntensity: 2.2, sunPos: [-620, 260, 520],
    hemiSky: 0xffd9b8, hemiGround: 0x5d6270, hemiIntensity: 0.85,
    fillIntensity: 0.22,
    exposure: 1.0, night: 0.35,
  },
  night: {
    sky: ['#101a2b', '#26364f'],
    fog: 0x1b2636,
    fogNear: 900, fogFar: 3800,
    sunColor: 0x9fb6e0, sunIntensity: 0.55, sunPos: [-420, 620, -300],
    hemiSky: 0x2c3f5e, hemiGround: 0x141a22, hemiIntensity: 0.5,
    fillIntensity: 0.12,
    exposure: 1.15, night: 1.0,
  },
};

let materialCtl = null;

function applyPreset(key) {
  const p = PRESETS[key];
  if (!p) return;
  document.body.style.background = `linear-gradient(180deg, ${p.sky[0]}, ${p.sky[1]})`;
  scene.fog.color.setHex(p.fog);
  scene.fog.near = p.fogNear;
  scene.fog.far = p.fogFar;

  sun.color.setHex(p.sunColor);
  sun.intensity = p.sunIntensity;
  sun.position.set(...p.sunPos);

  hemi.color.setHex(p.hemiSky);
  hemi.groundColor.setHex(p.hemiGround);
  hemi.intensity = p.hemiIntensity;

  fill.intensity = p.fillIntensity;
  renderer.toneMappingExposure = p.exposure;

  if (materialCtl) materialCtl.setNight(p.night);
}

// 主校门锚点与朝向（来自 campus_data/gate_spec.json，Blender Y-up 转 three 后 z 取负）
const GATE = { x: -278.9, z: -182.0, fx: -0.755, fz: -0.655 };
const ADMIN = { x: -232.1, z: -135.1, fx: -0.755, fz: -0.655 };
const TEACH2 = { x: -326.1, z: -107.7, fx: -0.68, fz: -0.733 };
const TEACH1 = { x: -206.1, z: -228.4, fx: -0.699, fz: -0.715 };

// ------------------------------------------------------------ 图例

const LEGEND = [
  ['学业 / 学院楼', 'MapMat_Academic', '#8f75d9'],
  ['教学 / 实验楼', 'MapMat_Teaching', '#5b8ed0'],
  ['图书馆', 'MapMat_Library', '#d97a34'],
  ['体育馆', 'MapMat_SportsBld', '#40a49e'],
  ['学生宿舍', 'MapMat_Dormitory', '#9aa1a9'],
  ['家属区', 'MapMat_Residential', '#bcb09c'],
  ['食堂 / 商业', 'MapMat_Dining', '#dda04c'],
  ['待补轮廓（仅名字）', 'MapMat_MissingMarker', '#a338d6'],
];

function buildLegend() {
  const el = document.getElementById('legend');
  el.innerHTML = LEGEND.map(
    ([label, , color]) =>
      `<div class="row"><span class="dot" style="background:${color}"></span>${label}</div>`
  ).join('');
}

// ------------------------------------------------------------ 加载模型

const progress = document.getElementById('progress');
const loading = document.getElementById('loading');

new GLTFLoader().load(
  MODEL_URL,
  (gltf) => {
    const root = gltf.scene;
    root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = true;
      }
    });
    scene.add(root);

    materialCtl = enhanceMaterials(root);
    const hash = (location.hash || '').replace('#', '');
    applyPreset(PRESETS[hash] ? hash : 'day');
    fitCamera(root);

    document.getElementById('btn-detail').dataset.count = String(materialCtl.count);
    if (hash === 'gate') focusGate();
    if (hash === 'gateplan') { focusGate(); planView(); }
    if (hash === 'admin') focusAdmin();
    if (hash === 'teach2') focusTeach2();
    if (hash === 'teach1') focusTeach1();
    buildLabels();
    buildMarkerLabels();
    loadFloorIndex();
    loading.classList.add('done');
    setTimeout(() => loading.remove(), 650);
  },
  (evt) => {
    if (evt.total) progress.style.width = `${Math.round((evt.loaded / evt.total) * 100)}%`;
  },
  (err) => {
    console.error(err);
    loading.querySelector('p').textContent = '模型加载失败：' + (err?.message || err);
  }
);



// 行政楼机位：#admin
function focusAdmin() {
  controls.autoRotate = false;
  controls.minDistance = 30;
  controls.target.set(ADMIN.x, 20, ADMIN.z);
  camera.position.set(ADMIN.x + ADMIN.fx * 120, 34, ADMIN.z + ADMIN.fz * 120);
  camera.near = 0.5;
  camera.updateProjectionMatrix();
  controls.update();
}

// 二号教学楼机位：#teach2
function focusTeach2() {
  controls.autoRotate = false;
  controls.minDistance = 20;
  controls.target.set(TEACH2.x, 9, TEACH2.z);
  camera.position.set(TEACH2.x + TEACH2.fx * 62, 16, TEACH2.z + TEACH2.fz * 62);
  camera.near = 0.5;
  camera.updateProjectionMatrix();
  controls.update();
}

// 一号教学楼机位：#teach1
function focusTeach1() {
  controls.autoRotate = false;
  controls.minDistance = 20;
  controls.target.set(TEACH1.x, 9, TEACH1.z);
  camera.position.set(TEACH1.x + TEACH1.fx * 62, 16, TEACH1.z + TEACH1.fz * 62);
  camera.near = 0.5;
  camera.updateProjectionMatrix();
  controls.update();
}

// 主校门机位：#gate 直达。锚点与朝向取自 campus_data/gate_spec.json
function focusGate() {
  const gx = GATE.x, gz = GATE.z;
  const fx = GATE.fx, fz = GATE.fz;
  controls.autoRotate = false;
  controls.minDistance = 8;   // 近景视角要放开最小距离，否则被顶到 120m 外
  controls.maxPolarAngle = Math.PI * 0.52;
  controls.target.set(gx, 7.0, gz);
  camera.position.set(gx + fx * 88, 7.5, gz + fz * 88);
  camera.near = 0.5;
  camera.updateProjectionMatrix();
  controls.update();
}

// ---- 建筑名称标注
let labelsOn = true;
const labelObjs = [];

function buildLabels() {
  fetch('./models/campus_labels.json')
    .then((r) => r.json())
    .then((rows) => {
      const layer = new THREE.Group();
      layer.name = 'labels';
      for (const row of rows) {
        const el = document.createElement('div');
        el.className = 'lbl' + (row.unnamed ? ' ghost' : '');
        el.innerHTML = `<b>${row.name}</b><i>${row.floors}F</i>`;
        const obj = new CSS2DObject(el);
        // Blender(x,y) -> three(x, -y)；贴到楼顶上方一点
        obj.position.set(row.xy[0], row.height + 2.5, -row.xy[1]);
        obj.userData.height = row.height;
        layer.add(obj);
        labelObjs.push(obj);
      }
      scene.add(layer);
      updateLabels();
    })
    .catch((e) => console.warn('labels 加载失败', e));
}

// ---- 点击楼栋报名字
const pickEl = document.getElementById('pick');
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let floorIndex = {};

function loadFloorIndex() {
  fetch('./models/campus_labels.json')
    .then((r) => r.json())
    .then((rows) => {
      for (const r of rows) floorIndex[r.name] = r;
    })
    .catch(() => {});
}

function buildingNameOf(obj) {
  let o = obj;
  while (o && o.name && !o.name.startsWith('osm')) o = o.parent;
  if (!o || !o.name) return null;
  const m = o.name.match(/^osm\d+_(.+)$/);
  return m ? m[1] : null;
}

renderer.domElement.addEventListener('pointerdown', (ev) => {
  pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(scene.children, true);
  const hit = hits.find((h) => h.object.isMesh && buildingNameOf(h.object));
  if (!hit) {
    pickEl.style.opacity = 0;
    return;
  }
  const name = buildingNameOf(hit.object);
  const meta = floorIndex[name];
  pickEl.innerHTML = `<b>${name}</b>` + (meta ? `<i>${meta.floors}F · ${meta.height}m</i>` : '');
  pickEl.style.left = ev.clientX + 'px';
  pickEl.style.top = ev.clientY + 'px';
  pickEl.style.opacity = 1;
  clearTimeout(pickEl._t);
  pickEl._t = setTimeout(() => { pickEl.style.opacity = 0; }, 2600);
});

// 只显示相机注视点附近的一批，避免 94 个标签糊满屏
function updateLabels() {
  if (!labelsOn) return;
  const t = controls.target;
  const picked = labelObjs
    .map((o) => ({ o, d: Math.hypot(o.position.x - t.x, o.position.z - t.z) }))
    .filter((x) => x.d < 260)
    .sort((a, b) => a.d - b.d)
    .slice(0, 42);
  const keep = new Set(picked.map((p) => p.o));
  for (const o of labelObjs) o.visible = keep.has(o);
  // 近处的楼把标签压到楼身高度，否则楼顶会跑出画面导致"没标"
  for (const { o, d } of picked) {
    const h = o.userData.height;
    o.position.y = d < 160 ? h * 0.45 : h + 2.5;
  }
}

function fitCamera(root) {
  // 底盘平面比校区大 2.2 倍，直接按整包算会把镜头推太远，这里只取建筑与地块
  const IGNORE = new Set(['MapMat_GroundBase']);
  const box = new THREE.Box3();
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const n = o.material?.name || '';
    if (IGNORE.has(n)) return;
    box.expandByObject(o);
  });
  if (box.isEmpty()) box.setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const span = Math.max(size.x, size.z);

  controls.target.set(center.x, 0, center.z);
  camera.position.set(center.x + span * 0.55, span * 0.73, center.z + span * 0.62);
  controls.maxDistance = span * 3.2;
  camera.far = span * 8;
  camera.updateProjectionMatrix();
  controls.update();

  scene.fog.near = span * 1.1;
  scene.fog.far = span * 3.4;
}

// ------------------------------------------------------------ 交互

let detailOn = true;
let markersOn = true;

document.querySelectorAll('[data-light]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-light]').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    applyPreset(btn.dataset.light);
  });
});

document.getElementById('btn-detail').addEventListener('click', (e) => {
  detailOn = !detailOn;
  if (materialCtl) materialCtl.setDetail(detailOn);
  e.currentTarget.classList.toggle('on', detailOn);
});

document.getElementById('btn-labels').addEventListener('click', (e) => {
  labelsOn = !labelsOn;
  e.currentTarget.classList.toggle('on', labelsOn);
  for (const o of labelObjs) o.visible = labelsOn;
  if (labelsOn) updateLabels();
});

document.getElementById('btn-markers').addEventListener('click', (e) => {
  markersOn = !markersOn;
  for (const l of markerLabels) l.visible = markersOn;
  e.currentTarget.classList.toggle('on', markersOn);
});

// 准正交俯视：把相机拉到高空并把 fov 收到 9°，透视收敛几乎消失，
// 用来看「门和楼到底平不平行」比透视视角可靠。
const baseFog = scene.fog;
function planView() {
  controls.autoRotate = false;
  const t = controls.target;
  camera.fov = 9;
  camera.updateProjectionMatrix();
  scene.fog = null;              // 俯视机位在数百米高空，雾会把画面糊成一片
  camera.position.set(t.x, 1500, t.z + 0.5);
  controls.target.set(t.x, 0, t.z);
  controls.update();
}

document.getElementById('btn-plan').addEventListener('click', planView);

document.getElementById('btn-reset').addEventListener('click', () => {
  const root = scene.children.find((c) => c.type === 'Group' || c.type === 'Scene');
  camera.fov = 42;
  camera.updateProjectionMatrix();
  scene.fog = baseFog;
  if (root) fitCamera(root);
});

// 「待补轮廓 / 校门」标记：模型里已经没有方块了（Blender 端导出前删掉），
// 位置与名字从 campus_markers.json 读，只渲染成纯文字标签，由「标记」按钮开关。
let markerLabels = [];

function buildMarkerLabels() {
  fetch('./models/campus_markers.json')
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((rows) => {
      const layer = new THREE.Group();
      layer.name = 'markerLabels';
      for (const row of rows) {
        const el = document.createElement('div');
        el.className = 'lbl miss';
        el.innerHTML = `<b>${row.name}</b>`;
        const obj = new CSS2DObject(el);
        // Blender(x,y) -> three(x, -y)，高度取占位方块原来的顶面
        obj.position.set(row.xy[0], (row.top || 10) + 0.6, -row.xy[1]);
        obj.visible = markersOn;
        layer.add(obj);
        markerLabels.push(obj);
      }
      scene.add(layer);
    })
    .catch((e) => console.warn('campus_markers.json 加载失败', e));
}

// ------------------------------------------------------------ 循环

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onResize);

let labelTick = 0;
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  if (++labelTick % 12 === 0) updateLabels();
});

buildLegend();
applyPreset('day');
