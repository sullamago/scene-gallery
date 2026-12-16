import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildFoliagePatch } from './foliage.js';
import { ROAD3, ROAD2 } from './roads23.js';

// 只保留 models/ 一份 GLB，避免每次重建提交两份几十 MB
// 用绿化版 GLB：含 180 株地被(GC_*) + 161 株岩石(Rock_*)，地形材质仍由网页 shader 覆盖
const MODEL_URL = '../models/boluo_terrain_green.glb?v=20261215a';

// 与 Blender 侧一致的世界参数（米；glTF 为 Y-up，高度在 Y）
const WATER_Z = 129;
const CREST_Z = 134;
const HALF = 6000;
const GRID_N = 401;
const GRID_STEP = 30;
const MAX_H = 1942;

// 三种渲染效果：0=裸模(白膜) 1=青绿山水(无草片) 2=卫星影像(照片级)
// ?sat=1 兼容旧链接：初始进影像款
// 默认影像地图（第3款）；?mode=0/1 可强制进裸模/青绿
const _modeParam = new URLSearchParams(location.search).get('mode');
let renderMode = _modeParam !== null ? Number(_modeParam) : 2;
// 兼容旧代码里 mode 的语义（mode=1 表示非裸模）；由 renderMode 派生
let mode = 1;

// ---------------------------------------------------------------- 渲染器

const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer({ element: document.getElementById('labels') });
labelRenderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbcd6e8);
scene.fog = new THREE.Fog(0xc2d8e8, 18000, 52000);   // 推远雾起点：中景不再被洗白，层次更清楚

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 5, 70000);
// 初始高俯视机位：接近正俯视，俯瞰整个河谷（用户指定视角）
camera.position.set(0, 6000, 1);
// 坝址河床 Z=0、水面 129、坝顶 134：轨道中心必须放在地表之上，
// 否则左键下压时 OrbitControls 会绕着"地下"的 target 把相机拽进坝体。
const PIVOT_CLEARANCE = 60;    // target 高于地表（含水面）的余量，m
const CAM_CLEARANCE = 90;      // 相机离地最小净空，m
const BASE_MAX_POLAR = Math.PI * 0.468;
let _maxPolar = BASE_MAX_POLAR;
let _maxDist = 8000;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.minDistance = 260;
// 距离上限来自 tools/camera_limit.py 的高程场视线投射实测。
// 改为连续插值而非阶梯：原来俯仰角一越过 35°/50° 阈值就瞬间缩距，
// 拖鼠标时表现为一卡一卡；连续限距让镜头平滑下落。
const DIST_LIMITS = [
  { polar: 0,                            d: 8000 },
  { polar: THREE.MathUtils.degToRad(10), d: 8000 },
  { polar: THREE.MathUtils.degToRad(35), d: 6000 },
  { polar: THREE.MathUtils.degToRad(50), d: 4200 },
  { polar: BASE_MAX_POLAR,               d: 3300 }
];
function maxDistanceFor(polar) {
  if (polar <= DIST_LIMITS[0].polar) return DIST_LIMITS[0].d;
  for (let i = 1; i < DIST_LIMITS.length; i++) {
    const a = DIST_LIMITS[i - 1], b = DIST_LIMITS[i];
    if (polar <= b.polar) {
      const k = (polar - a.polar) / (b.polar - a.polar);
      return a.d + (b.d - a.d) * k;
    }
  }
  return DIST_LIMITS[DIST_LIMITS.length - 1].d;
}
controls.maxDistance = 8000;
controls.maxPolarAngle = BASE_MAX_POLAR;
controls.target.set(0, 180, 0);
controls.autoRotate = false;   // 默认锁定低机位，避免自动旋转露出 HDRI 地平线
controls.autoRotateSpeed = 0.26;
renderer.domElement.addEventListener('pointerdown', () => {
  controls.autoRotate = false;
  document.getElementById('btnRotate').classList.remove('on');
});

// ---------------------------------------------------------------- 光照

const sun = new THREE.DirectionalLight(0xfff3e2, 3.0);
sun.position.set(-2400, 3200, 1900);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -3600;
sun.shadow.camera.right = 3600;
sun.shadow.camera.top = 3600;
sun.shadow.camera.bottom = -3600;
sun.shadow.camera.near = 200;
sun.shadow.camera.far = 9000;
sun.shadow.bias = -0.0009;
sun.shadow.normalBias = 2.0;
scene.add(sun);

const hemi = new THREE.HemisphereLight(0xc6dcf0, 0x6d6553, 1.05);
scene.add(hemi);

const rim = new THREE.DirectionalLight(0xa8c8e2, 0.38);
rim.position.set(2800, 1400, -2200);
scene.add(rim);

// 昼夜两端的目标值
const DAY = {
  sun: new THREE.Color(0xfff0d8), sunI: 3.2,
  // 环境光压低：阴影不再被填平，山体沟壑立体感出来
  hemiSky: new THREE.Color(0xa8c4dc), hemiGnd: new THREE.Color(0x4a4335), hemiI: 0.72,
  rimI: 0.30,
  fog: new THREE.Color(0xc2d8e8), bg: new THREE.Color(0xbcd6e8),
  exposure: 1.08
};
const NIGHT = {
  sun: new THREE.Color(0x9db8ea), sunI: 0.55,
  hemiSky: new THREE.Color(0x2b3d5c), hemiGnd: new THREE.Color(0x12161d), hemiI: 0.28,
  rimI: 0.22,
  fog: new THREE.Color(0x0b1420), bg: new THREE.Color(0x070d16),
  exposure: 1.22
};
let nightTarget = 0;
let nightLevel = 0;

// ---------------------------------------------------------------- 天空穹顶

// 黄昏天空全景（Poly Haven kloppenheim_06, CC0）——白天作背景，夜晚保留程序化星空
const skyUniforms = {
  zenith: { value: new THREE.Color(0x2c6ba8) },
  horizon: { value: new THREE.Color(0xdcebf5) },
  sunDir: { value: new THREE.Vector3(-2400, 3200, 1900).normalize() },
  moonDir: { value: new THREE.Vector3(-0.62, 0.05, -0.78).normalize() },
  camMat: { value: new THREE.Matrix4() },
  tanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(26)) },
  aspect: { value: window.innerWidth / window.innerHeight },
  time: { value: 0 },
  uNight: { value: 0 },   // 键名必须与 shader 里的 uniform 完全一致
  skyTex: { value: null },
  skyTexOn: { value: 0 }  // 贴图加载成功后置 1
};
let skyPanorama = null;   // 黄昏全景贴图，白天直接作 scene.background
const nightBg = new THREE.Color(0x070d16);
new THREE.TextureLoader().load('./assets/kloppenheim_06_sky_only.jpg', (tex) => {
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  skyPanorama = tex;
  skyUniforms.skyTex.value = tex;
  skyUniforms.skyTexOn.value = 1;
  scene.background = tex;              // 原生 equirect 背景，稳定可靠
  scene.backgroundIntensity = 0.85;
  // 旋转全景把 kloppenheim_06 的暖色夕阳对准默认机位朝向
  if ('backgroundRotation' in scene) scene.backgroundRotation.y = 2.2;
});

const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  depthTest: false,
  uniforms: skyUniforms,
  // 全屏四边形：position.xy 就是 NDC，直接按相机矩阵反算视线方向。
  // 不依赖大球/相机是否在其内部，任何屏幕比例和 GPU 都能铺满。
  vertexShader: `
    uniform mat4 camMat;
    uniform float tanHalfFov;
    uniform float aspect;
    varying vec3 vDir;
    void main() {
      vec2 ndc = position.xy;
      vec3 viewDir = normalize(vec3(ndc.x * tanHalfFov * aspect,
                                    ndc.y * tanHalfFov,
                                    -1.0));
      vDir = (camMat * vec4(viewDir, 0.0)).xyz;
      gl_Position = vec4(ndc, 1.0, 1.0);
    }`,
  fragmentShader: `
    uniform vec3 zenith, horizon, sunDir, moonDir;
    uniform float time;
    uniform float uNight;
    uniform sampler2D skyTex;
    uniform float skyTexOn;
    varying vec3 vDir;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.0;
      float amp = 0.5;
      for (int k = 0; k < 5; k++) {
        v += amp * vnoise(p);
        p *= 2.07;
        amp *= 0.5;
      }
      return v;
    }

    void main() {
      vec3 dir = normalize(vDir);
      float h = dir.y;
      float sd = max(dot(dir, normalize(sunDir)), 0.0);

      // ---- 云层（白天黑夜共用同一套噪声）
      float up = max(h, 0.16);
      vec2 p = dir.xz / up * 0.50;
      p += vec2(time * 0.004, time * 0.0016);
      float n = fbm(p * 1.15);
      n = n * 0.75 + fbm(p * 3.3 + 11.0) * 0.25;

      float band = smoothstep(0.015, 0.20, h);
      float cover = smoothstep(0.50, 0.70, n) * band;
      float dens = smoothstep(0.55, 0.86, n);

      // ---- 白天
      vec3 dayCol = mix(horizon, zenith, pow(smoothstep(0.0, 0.62, h), 0.85));
      dayCol += vec3(1.0, 0.92, 0.78) * pow(sd, 220.0) * 1.6;
      dayCol += vec3(1.0, 0.90, 0.74) * pow(sd, 8.0) * 0.10;

      vec3 cloudDay = mix(vec3(0.80, 0.85, 0.90), vec3(1.0, 0.995, 0.98), dens);
      cloudDay += vec3(1.0, 0.86, 0.68) * pow(sd, 3.0) * 0.25;
      dayCol = mix(dayCol, cloudDay, clamp(cover * 0.92, 0.0, 1.0));

      // ---- 夜晚
      vec3 nightCol = mix(vec3(0.022, 0.034, 0.062), vec3(0.006, 0.011, 0.026),
                          smoothstep(0.0, 0.62, h));

      // ---- 星空：每格一个随机位置的点，大小/亮度/色温都有差异，并轻微闪烁
      vec2 sp = vec2(atan(dir.z, dir.x), asin(clamp(dir.y, -1.0, 1.0)));
      vec2 gp = sp * 70.0;
      vec2 id = floor(gp);
      vec2 f = fract(gp) - 0.5;

      float r1 = hash21(id);
      float r2 = hash21(id + 17.13);
      float r3 = hash21(id + 71.70);

      vec2 center = (vec2(r1, r2) - 0.5) * 0.72;
      float d = length(f - center);

      float mag = pow(r3, 7.0);                  // 亮星稀少
      float radius = 0.045 + mag * 0.15;
      float star = smoothstep(radius, radius * 0.22, d);
      star *= step(0.885, r3);                   // 只有部分格子有星
      star *= smoothstep(0.02, 0.30, h);         // 近地平线消光
      star *= (1.0 - cover);                     // 云遮星

      float twinkle = 0.82 + 0.18 * sin(time * 2.4 + r1 * 43.0);
      vec3 starCol = mix(vec3(0.72, 0.82, 1.00), vec3(1.00, 0.88, 0.72), r2);
      nightCol += starCol * star * (0.30 + mag * 1.6) * twinkle;

      vec3 cloudNight = mix(vec3(0.045, 0.058, 0.085), vec3(0.10, 0.125, 0.175), dens);
      nightCol = mix(nightCol, cloudNight, clamp(cover * 0.88, 0.0, 1.0));

      // ---- 月亮画在云之后：云太厚时才挡（否则月亮会被云糊掉）
      vec3 mdir = normalize(moonDir);
      float cosA = clamp(dot(dir, mdir), -1.0, 1.0);
      float ang = acos(cosA);

      float R = 0.026;                           // 约 1.5°，略大于真实便于观看
      float disc = smoothstep(R, R * 0.90, ang);
      disc *= (1.0 - max(0.0, cover - 0.45) * 1.2);

      float mare = 0.80 + 0.20 * fbm(dir.xz * 90.0 + dir.y * 40.0);
      vec3 moonCol = vec3(1.0, 0.98, 0.93) * mare * 2.0;
      nightCol = mix(nightCol, moonCol, clamp(disc, 0.0, 1.0));

      nightCol += vec3(0.50, 0.62, 0.92) * pow(cosA, 700.0) * 1.4;
      nightCol += vec3(0.14, 0.20, 0.36) * pow(cosA, 10.0) * 0.26;

      // 白天：优先用 Poly Haven 黄昏全景贴图（真实云+丁达尔光），无贴图时回退程序化天空
      vec3 dayFinal = dayCol;
      if (skyTexOn > 0.5) {
        // Three.js equirect 惯例：u = atan(z, -x)/2π + 0.5（x 取负）；旋转量用于对准太阳
        float pan = 0.37;   // 旋转全景，把 kloppenheim_06 的暖色夕阳对准默认机位朝向
        // 垂直压缩：把全景图地平线附近的暖色云带(v≈0.45~0.55)拉伸到更大的仰角范围
        vec2 euv = vec2(atan(dir.z, -dir.x) / 6.2831853 + 0.5 + pan,
                        0.5 - asin(clamp(dir.y, -1.0, 1.0)) / 3.14159265 * 0.32);
        euv.x = fract(euv.x);
        vec3 pano = texture2D(skyTex, euv).rgb;
        // 略压暗避免背景喧宾夺主，保留贴图暖色
        dayFinal = mix(dayCol, pano * 0.92, 0.94);
      }
      vec3 col = mix(dayFinal, nightCol, clamp(uNight, 0.0, 1.0));
      gl_FragColor = vec4(col, 1.0);
    }`
});
const skyMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), skyMat);
skyMesh.renderOrder = -1000;       // 永远先画天空，地形再盖上去
skyMesh.frustumCulled = false;
scene.add(skyMesh);

// ---------------------------------------------------------------- 后处理（全息泛光）

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.60,   // strength
  0.35,   // radius
  0.95    // threshold：只让最亮的线溢出一点
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- 高程色带

const RAMP = [
  [0.00, new THREE.Color(0x2b4a54)],
  [0.10, new THREE.Color(0x3a5f64)],
  [0.24, new THREE.Color(0x4a6b63)],
  [0.40, new THREE.Color(0x7d8a6d)],
  [0.56, new THREE.Color(0x8b8878)],
  [0.72, new THREE.Color(0x9d9d95)],
  [0.86, new THREE.Color(0xb6b8b4)],
  [1.00, new THREE.Color(0xf2f5f7)]
];

function rampColor(t) {
  t = Math.min(1, Math.max(0, t));
  for (let i = 0; i < RAMP.length - 1; i++) {
    const [a, ca] = RAMP[i];
    const [b, cb] = RAMP[i + 1];
    if (t <= b) return ca.clone().lerp(cb, (t - a) / (b - a));
  }
  return RAMP[RAMP.length - 1][1].clone();
}

// ---------------------------------------------------------------- 地形材质（可注入植被）

const vegUniform = { value: 0.0 };
let terrainMaterial = null;
let terrainMesh = null;

// ===== 卫星正射影像（第3款）=====
// Esri World Imagery + 项目 DEM，同一地点天然对齐。影像 UV 由世界坐标反算经纬度得到。
// 贴图总是预加载（三款随时切换）；是否显示由 renderMode=2 统一控制 satOn。
const satUniforms = {
  satTex: { value: whiteTexPlaceholder() },  // 下面会重新赋值；先占位
  satOn: { value: 0 },
  // 影像的 Web Mercator 归一化范围（从 meta.json 读）
  su0: { value: 0.77374267578125 }, su1: { value: 0.774169921875 },
  sv0: { value: 0.408447265625 }, sv1: { value: 0.40887451171875 },
  originLat: { value: 31.215427 }, originLon: { value: 98.621605 },
  kx: { value: 95203.1836145108 }, ky: { value: 111319.49079327358 },
  // z17 高清 LOD（坝址附近）
  hiTex: { value: whiteTexPlaceholder() }, hiNormal: { value: whiteTexPlaceholder() },
  hiOn: { value: 0 }, bumpStrength: { value: 0.9 },
  hiX0: { value: -1576.9 }, hiX1: { value: 1560.9 },
  hiZ0: { value: -1538.0 }, hiZ1: { value: 1599.8 },
  hiSU0: { value: 0.7739028930664062 }, hiSU1: { value: 0.7739944458007812 },
  hiSV0: { value: 0.40860748291015625 }, hiSV1: { value: 0.40869903564453125 }
};
function whiteTexPlaceholder() {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}
{
  fetch('./assets/sat/boluo_sat_meta.json').then(r => r.json()).then(m => {
    satUniforms.su0.value = m.u_left; satUniforms.su1.value = m.u_right;
    satUniforms.sv0.value = m.v_top; satUniforms.sv1.value = m.v_bottom;
    satUniforms.originLat.value = m.origin_wgs84[0];
    satUniforms.originLon.value = m.origin_wgs84[1];
    satUniforms.kx.value = m.kx; satUniforms.ky.value = m.ky;
  });
  new THREE.TextureLoader().load('./assets/sat/boluo_sat.jpg', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    satUniforms.satTex.value = t;
  });
  // 坝址附近 z17 高清影像：近景 LOD
  fetch('./assets/sat/hires_meta.json').then(r => r.json()).then(m => {
    satUniforms.hiX0.value = m.x0; satUniforms.hiX1.value = m.x1;
    satUniforms.hiZ0.value = m.z0; satUniforms.hiZ1.value = m.z1;
    satUniforms.hiSU0.value = m.su0; satUniforms.hiSU1.value = m.su1;
    satUniforms.hiSV0.value = m.sv0; satUniforms.hiSV1.value = m.sv1;
  });
  new THREE.TextureLoader().load('./assets/sat/hires.jpg', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    satUniforms.hiTex.value = t;
  });
  // 由高清影像生成的法线贴图（微观起伏），Non-Color 空间
  new THREE.TextureLoader().load('./assets/sat/hires_normal.jpg', (t) => {
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    satUniforms.hiNormal.value = t;
  });
}

// Poly Haven 真实地表贴图（CC0）——只取亮度细节叠到青绿配色上，不直接染色，避免土黄
const TEX_TERRAIN = {};
const texLoader = new THREE.TextureLoader();
// 1x1 白色占位：贴图异步加载期间 shader 也有合法纹理，避免编译期 null uniform 警告
const whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
whiteTex.needsUpdate = true;
['leafy_grass', 'rocky_terrain'].forEach((tid) => {
  ['diffuse', 'nor_gl', 'rough'].forEach((ch) => {
    const key = `${tid}_${ch}`;
    TEX_TERRAIN[key] = { value: whiteTex };
    texLoader.load(`./assets/terrain/${key}.jpg`, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = (ch === 'diffuse') ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      TEX_TERRAIN[key].value = t;
    });
  });
});

function buildHeightSampler(geometry) {
  const pos = geometry.attributes.position;
  const y = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) y[i] = pos.getY(i);

  // glTF：x 东西，y 高程，z = -北
  function heightAt(x, z) {
    const fi = (x + HALF) / GRID_STEP;
    const fj = (HALF - z) / GRID_STEP;
    const i0 = Math.min(Math.max(Math.floor(fi), 0), GRID_N - 1);
    const j0 = Math.min(Math.max(Math.floor(fj), 0), GRID_N - 1);
    const i1 = Math.min(i0 + 1, GRID_N - 1);
    const j1 = Math.min(j0 + 1, GRID_N - 1);
    const tx = Math.min(Math.max(fi - i0, 0), 1);
    const tz = Math.min(Math.max(fj - j0, 0), 1);
    const h00 = y[j0 * GRID_N + i0];
    const h10 = y[j0 * GRID_N + i1];
    const h01 = y[j1 * GRID_N + i0];
    const h11 = y[j1 * GRID_N + i1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  }

  return { heightAt };
}

function makeTerrainMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.0,
    side: THREE.DoubleSide   // 贴到面片内侧时不至于看穿山体
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uVeg = vegUniform;
    shader.uniforms.uTech = techUniform;
    shader.uniforms.uNight = skyUniforms.uNight;
    // 真实贴图 uniform
    Object.keys(TEX_TERRAIN).forEach((k) => { shader.uniforms[k] = TEX_TERRAIN[k]; });
    // 卫星影像 uniform
    Object.assign(shader.uniforms, satUniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;
        uniform float uVeg;
        uniform float uTech;
        uniform float uNight;
        uniform sampler2D leafy_grass_diffuse;
        uniform sampler2D leafy_grass_nor_gl;
        uniform sampler2D leafy_grass_rough;
        uniform sampler2D rocky_terrain_diffuse;
        uniform sampler2D rocky_terrain_nor_gl;
        uniform sampler2D rocky_terrain_rough;
        // 卫星影像
        uniform sampler2D satTex;
        uniform float satOn;
        uniform float su0, su1, sv0, sv1;
        uniform float originLat, originLon, kx, ky;
        uniform sampler2D hiTex;
        uniform sampler2D hiNormal;
        uniform float bumpStrength;
        uniform float hiOn;
        uniform float hiX0, hiX1, hiZ0, hiZ1;
        uniform float hiSU0, hiSU1, hiSV0, hiSV1;

        // 世界坐标 → 卫星影像 UV：局部米制 → 经纬度 → Web Mercator 归一化 → 影像 UV
        vec2 satUV(vec3 wp) {
          float east = wp.x;          // GLB: x=东
          float north = -wp.z;        // GLB: z=-北
          float lon = originLon + east / kx;
          float lat = originLat + north / ky;
          lat = clamp(lat, -85.0, 85.0);
          float n = 3.141592653589793;
          float u = (lon + 180.0) / 360.0;
          float v = (1.0 - log(tan(radians(lat)) + 1.0 / cos(radians(lat))) / n) / 2.0;
          vec2 imgUv = vec2((u - su0) / (su1 - su0), (sv1 - v) / (sv1 - sv0));
          return imgUv;
        }

        // 世界坐标三平面采样：避免陡坡拉伸，按 ~110m 平铺
        vec4 triSample(sampler2D tex, vec3 p, vec3 n) {
          vec3 an = abs(n); an /= (an.x + an.y + an.z);
          vec4 cx = texture2D(tex, p.zy / 55.0);
          vec4 cy = texture2D(tex, p.xz / 55.0);
          vec4 cz = texture2D(tex, p.xy / 55.0);
          return cx * an.x + cy * an.y + cz * an.z;
        }

        float gridLine(vec2 p, float scale) {
          vec2 q = p * scale;
          vec2 d = abs(fract(q - 0.5) - 0.5) / max(fwidth(q), vec2(1e-5));
          return 1.0 - clamp(min(d.x, d.y), 0.0, 1.0);
        }

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float amp = 0.5;
          for (int k = 0; k < 4; k++) {
            v += amp * vnoise(p);
            p *= 2.03;
            amp *= 0.5;
          }
          return v;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (satOn > 0.5) {
          // 卫星正射影像模式：真实地表纹理，照片级
          // 低清全域影像
          vec2 uvS = satUV(vWPos);
          vec3 lowCol = (uvS.x >= 0.0 && uvS.x <= 1.0 && uvS.y >= 0.0 && uvS.y <= 1.0)
                        ? texture2D(satTex, uvS).rgb : vec3(0.35, 0.40, 0.38);
          // 近景 LOD：坝址附近用 z17 高清（1.2m/px），边缘 250m 羽化过渡避免接缝
          vec3 satCol = lowCol;
          if (hiOn > 0.5) {
            float fx = min(vWPos.x - hiX0, hiX1 - vWPos.x);
            float fz = min(vWPos.z - hiZ0, hiZ1 - vWPos.z);
            float fade = smoothstep(0.0, 250.0, min(fx, fz));
            if (fade > 0.0) {
              vec2 uvHi = vec2((vWPos.x - hiX0) / (hiX1 - hiX0),
                               (vWPos.z - hiZ0) / (hiZ1 - hiZ0));
              vec3 hiCol = texture2D(hiTex, uvHi).rgb;
              satCol = mix(lowCol, hiCol, fade);
            }
          }
          // 卫星影像偏暗，适度提亮增强可读性（保留原始的植被/岩石色）
          diffuseColor.rgb = satCol * 1.28;
        } else if (uVeg > 0.001) {
          float h = vWPos.y;
          float ny = clamp(vWNrm.y, 0.0, 1.0);
          float n1 = fbm(vWPos.xz * 0.0016);
          float n2 = fbm(vWPos.xz * 0.0063 + 17.0);

          // 青绿山水风格：植被覆盖全高程（高海拔改由颜色渐变处理，不再露灰底）
          float sMask = smoothstep(0.34, 0.62, ny);
          float nMask = smoothstep(0.28, 0.60, n1 * 0.7 + n2 * 0.3);
          float veg = sMask * (0.55 + 0.45 * nMask) * uVeg;

          // 高程渐变 ColorRamp（复刻 Blender 青绿山水）：
          // 谷底深翠 → 低山翠绿 → 中山青绿 → 山腰苍青 → 高山黛青 → 山脊淡墨 → 极高泛白
          vec3 vc = vec3(0.055, 0.230, 0.125);
          vc = mix(vc, vec3(0.075, 0.300, 0.165), smoothstep(0.0, 320.0, h));
          vc = mix(vc, vec3(0.110, 0.370, 0.270), smoothstep(320.0, 680.0, h));
          vc = mix(vc, vec3(0.150, 0.350, 0.350), smoothstep(680.0, 1040.0, h));
          vc = mix(vc, vec3(0.205, 0.320, 0.405), smoothstep(1040.0, 1400.0, h));
          vc = mix(vc, vec3(0.285, 0.370, 0.445), smoothstep(1400.0, 1720.0, h));
          vc = mix(vc, vec3(0.420, 0.480, 0.520), smoothstep(1720.0, 2000.0, h));

          // 真实贴图细节：取 grass/rock diffuse 的亮度(去掉土黄色相)，按坡度混合，
          // 归一化为 0.78~1.22 的明暗乘数叠到青绿 vc 上——保留绿水青山调性 + 真实纹理
          vec3 Nw = normalize(vWNrm);
          float rockW = smoothstep(0.72, 0.42, ny);   // 陡坡偏岩石纹理
          float gd = dot(triSample(leafy_grass_diffuse, vWPos, Nw).rgb, vec3(0.299, 0.587, 0.114));
          float rd = dot(triSample(rocky_terrain_diffuse, vWPos, Nw).rgb, vec3(0.299, 0.587, 0.114));
          float texLum = mix(gd, rd, rockW);
          float detail = clamp(0.72 + texLum * 0.70, 0.70, 1.28);
          vc *= detail * (0.90 + 0.20 * n2);

          diffuseColor.rgb = mix(diffuseColor.rgb, vc, clamp(veg, 0.0, 0.97));

          // 谷底晨雾：低海拔(+噪声)叠淡青雾，山脊不受影响——出层次，不让远景一片糊
          float valleyHaze = (1.0 - smoothstep(60.0, 520.0, h)) * (0.35 + 0.65 * n1) * uVeg;
          vec3 hazeCol = vec3(0.72, 0.84, 0.88);
          diffuseColor.rgb = mix(diffuseColor.rgb, hazeCol, clamp(valleyHaze * 0.45, 0.0, 0.5));
        }
        if (uTech > 0.5) {
          diffuseColor.rgb = vec3(0.018, 0.030, 0.044);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // 地形底面（背面）不能被光照到，补一点自发光，避免低角度旋转时变成纯黑带
        if (!gl_FrontFacing) {
          totalEmissiveRadiance += vec3(0.15, 0.14, 0.12) * (1.0 - uNight * 0.85);
        }
        if (uTech > 0.5) {
          vec3 N = normalize(vWNrm);
          vec3 an = abs(N);
          float gx = gridLine(vWPos.zy, 0.020) * an.x;
          float gy = gridLine(vWPos.xz, 0.020) * an.y;
          float gz = gridLine(vWPos.xy, 0.020) * an.z;
          float grid = gx + gy + gz;

          vec3 V = normalize(cameraPosition - vWPos);
          float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);

          float glow = grid * 0.50 + fres * 0.30 + 0.008;
          totalEmissiveRadiance += vec3(0.10, 0.60, 0.95) * glow;
        }`);
    // 法线贴图：三平面采样真法线扰动光照，山体沟壑在光照下立体（不再靠几何法线显得平）
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (satOn > 0.5 && uTech < 0.5) {
          // 卫星模式：用高清影像生成的法线贴图加微观凹凸（冲沟/碎石/植被团）
          if (hiOn > 0.5) {
            float bx = min(vWPos.x - hiX0, hiX1 - vWPos.x);
            float bz = min(vWPos.z - hiZ0, hiZ1 - vWPos.z);
            float bumpFade = smoothstep(0.0, 250.0, min(bx, bz));
            if (bumpFade > 0.0) {
              vec2 uvHi = vec2((vWPos.x - hiX0) / (hiX1 - hiX0),
                               (vWPos.z - hiZ0) / (hiZ1 - hiZ0));
              vec3 mapN = texture2D(hiNormal, uvHi).rgb * 2.0 - 1.0;
              // 切线空间→世界：地形大体朝上，XY 直接作水平扰动；转到视图空间叠加
              vec3 worldN = normalize(vWNrm);
              vec3 pert = vec3(mapN.x, mapN.z * 0.35, mapN.y);  // 贴图Y(z)向上权重压低
              vec3 pertView = normalize((viewMatrix * vec4(pert, 0.0)).xyz);
              normal = normalize(normal + pertView * bumpStrength * bumpFade);
            }
          }
        } else if (uVeg > 0.001 && uTech < 0.5) {
          vec3 Nw = normalize(vWNrm);
          float rockW2 = smoothstep(0.72, 0.42, clamp(Nw.y, 0.0, 1.0));
          vec3 ng = triSample(leafy_grass_nor_gl, vWPos, Nw).rgb * 2.0 - 1.0;
          vec3 nr = triSample(rocky_terrain_nor_gl, vWPos, Nw).rgb * 2.0 - 1.0;
          vec3 mapN = mix(ng, nr, rockW2);
          vec3 mapView = normalize((viewMatrix * vec4(mapN, 0.0)).xyz);
          normal = normalize(normal + mapView * 0.7);
        }
      `);

    if (!shader.fragmentShader.includes('uVeg')) {
      console.warn('[boluo] 植被着色注入失败：锚点未匹配');
    }
  };
  mat.customProgramCacheKey = () => 'boluo-terrain-veg';
  return mat;
}

// ---------------------------------------------------------------- 大坝全息材质
// 全息线框风 = 深色本体 + 世界空间三平面网格自发光 + 菲涅尔边缘光 + 顶面撞色
const damMats = [];

function makeDamMaterial(isCrest) {
  const mat = new THREE.MeshStandardMaterial({
    color: isCrest ? 0x5c574e : 0xbcb6ab,
    roughness: isCrest ? 0.82 : 0.72,
    metalness: 0.04
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTech = techUniform;
    shader.uniforms.uTechTime = techTime;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;
        uniform float uTech;
        uniform float uTechTime;

        // 网格线：用屏幕导数保证任意距离都是 1px 宽，不糊也不闪
        float gridLine(vec2 p, float scale) {
          vec2 q = p * scale;
          vec2 d = abs(fract(q - 0.5) - 0.5) / max(fwidth(q), vec2(1e-5));
          return 1.0 - clamp(min(d.x, d.y), 0.0, 1.0);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (uTech > 0.5) {
          diffuseColor.rgb = vec3(0.010, 0.016, 0.024);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uTech > 0.5) {
          vec3 N = normalize(vWNrm);
          vec3 an = abs(N);

          float gx = gridLine(vWPos.zy, 0.085) * an.x;
          float gy = gridLine(vWPos.xz, 0.085) * an.y;
          float gz = gridLine(vWPos.xy, 0.085) * an.z;
          float grid = gx + gy + gz;

          vec3 V = normalize(cameraPosition - vWPos);
          float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.2);

          // 顶面偏紫、立面偏青
          vec3 cyan = vec3(0.12, 0.72, 1.00);
          vec3 magenta = vec3(1.00, 0.22, 0.86);
          vec3 neon = mix(cyan, magenta, smoothstep(0.55, 0.95, N.y));

          // 沿高度缓慢上行的扫掠带
          float sweep = 0.5 + 0.5 * sin(vWPos.y * 0.09 - uTechTime * 1.6);
          sweep = pow(sweep, 6.0) * 0.55;

          float glow = grid * (0.42 + sweep * 0.28) + fres * 0.42 + 0.012;
          totalEmissiveRadiance += neon * glow * 1.45;  // 半透明后补偿，但别过曝
        }`);
  };
  mat.customProgramCacheKey = () => 'boluo-dam-tech';
  damMats.push(mat);
  return mat;
}

// ---------------------------------------------------------------- 场景状态

let groundSampler = null;
let riverMesh = null;
let reservoirMesh = null;
let tributaryMesh = null;
let techMode = false;
const techUniform = { value: 0 };     // 大坝全息效果开关
const techTime = { value: 0 };        // 扫描线/流动
const waterTime = { value: 0 };       // 水面波纹动画
let riverVisible = false;   // 下游默认关闭（用户要求）
let reservoirVisible = true;  // 上游保持打开

// ---------------------------------------------------------------- 加载

const loader = new GLTFLoader();
const pctEl = document.getElementById('pct');
const loaderEl = document.getElementById('loader');
const waterMats = [];

function applyWaterMaterial(mesh, isRiver) {
  // 河道是 40m 宽的细带，掠射下 clearcoat 会把天光反射到接近纯白，
  // 看起来像一条白线 —— 所以河道用更低清漆、更高粗糙、更暗的基色。
  const mat = new THREE.MeshPhysicalMaterial({
    color: isRiver ? 0x2e6d84 : 0x3a7186,
    roughness: isRiver ? 0.46 : 0.22,
    metalness: 0.0,
    clearcoat: isRiver ? 0.35 : 1.0,
    clearcoatRoughness: isRiver ? 0.4 : 0.06,
    transparent: true,
    opacity: isRiver ? 0.92 : 0.88,
    envMapIntensity: isRiver ? 0.45 : 1.1
  });
  // 波纹：世界坐标多层正弦扰动法线，让水面反光流动起来（不再是一块死色）
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n varying vec3 vWP;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n varying vec3 vWP;\n uniform float uWaterTime;\n uniform float uNight;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // 两层斜向波纹，法线在水面切线方向扰动
        vec2 wp = vWP.xz;
        float w1 = sin(wp.x * 0.020 + wp.y * 0.013 + uWaterTime * 1.1);
        float w2 = sin(wp.x * -0.011 + wp.y * 0.026 + uWaterTime * 0.7);
        vec3 ripple = vec3(w1 * 0.10 + w2 * 0.06, 0.0, w2 * 0.09 - w1 * 0.05);
        normal = normalize(normal + ripple * (1.0 - uNight));
      `);
    shader.uniforms.uNight = skyUniforms.uNight;
  };
  mesh.material = mat;
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.userData.baseOpacity = mat.opacity;
  waterMats.push(mat);
}

loader.load(
  MODEL_URL,
  (gltf) => {
    const root = gltf.scene;
    root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name || '';
      if (n === 'Terrain') {
        terrainMesh = o;
        terrainMaterial = makeTerrainMaterial();
        o.material = terrainMaterial;
        o.castShadow = true;
        o.receiveShadow = true;
        // 初始三款状态同步（影像款可从 ?sat=1 进入）
        setRenderMode(renderMode);
      } else if (n === 'TerrainSkirt') {
        o.material = new THREE.MeshStandardMaterial({
          color: 0x837b6e, roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide,
          emissive: 0x141612, emissiveIntensity: 0.35
        });
      } else if (n === 'Reservoir') {
        reservoirMesh = o;
        applyWaterMaterial(o, false);
      } else if (n === 'RiverWater') {
        riverMesh = o;
        applyWaterMaterial(o, true);
      } else if (n === 'TributaryWater') {
        tributaryMesh = o;
        applyWaterMaterial(o, true);
      } else if (n === 'Dam_Body' || n === 'Dam_Crest') {
        o.material = makeDamMaterial(n === 'Dam_Crest');
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });

    scene.add(root);
    groundSampler = buildHeightSampler(terrainMesh.geometry);
    // 预编译 shader：把首次渲染的编译卡顿提前到 loading 遮罩期间，用户看不到
    try { renderer.compile(scene, camera); } catch (e) { /* 编译失败不影响后续 */ }

    // 三款由按钮切换（renderMode），不再生成实例化草片（用户要求青绿版不种树）
    buildLabels();
    finishLoading(applyHashView);
  },
  (ev) => {
    if (ev.total) {
      pctEl.textContent = `地形载入 ${Math.min(100, Math.round((ev.loaded / ev.total) * 100))}%`;
    } else {
      pctEl.textContent = `地形载入 ${(ev.loaded / 1048576).toFixed(1)} MB`;
    }
  },
  (err) => {
    pctEl.textContent = '模型加载失败：' + err.message;
    console.error(err);
  }
);

// ---------------------------------------------------------------- 2#/3#公路图层（穿山隧道，虚线穿透显示）

let roadGroup = null;
// 每条公路独立开关：3 = 3#公路（左岸），2 = 2#公路（右岸）
const roadState = { 3: { on: true, parts: [] }, 2: { on: true, parts: [] } };
const ROADS_URL = '../models/roads_2_3.glb?v=20261216a';
const ROAD_COLOR = { Road3_Surface: 0xff2bd6, Road2_Surface: 0x2b9bff };
const ROAD_IDX = { Road3_Surface: 3, Road2_Surface: 2 };
function addRoadPart(idx, obj) { scene.add(obj); roadState[idx].parts.push(obj); obj.visible = roadState[idx].on; }

// 高空 6000m 俯视时 7m 路宽不足 1px —— 另叠加一层「高亮虚线带」：亮芯 13m + 加宽光晕 40m
function roadRibbonGeometry(pts, width, dash = 36, gap = 20) {
  const n = pts.length;
  const s = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]));
  const total = s[n - 1];
  function at(sv) {
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid] <= sv) lo = mid; else hi = mid; }
    const t = (sv - s[lo]) / ((s[hi] - s[lo]) || 1);
    const dx = pts[hi][0] - pts[lo][0], dz = pts[hi][2] - pts[lo][2];
    const l = Math.hypot(dx, dz) || 1;
    return [pts[lo][0] + dx * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t, pts[lo][2] + dz * t, -dz / l, dx / l];
  }
  const pos = [], idx = [];
  for (let a = 0; a < total; a += dash + gap) {
    const b = Math.min(a + dash, total);
    if (b - a < 4) continue;
    const m = Math.max(2, Math.ceil((b - a) / 6) + 1);
    const base = pos.length / 3;
    for (let k = 0; k < m; k++) {
      const sv = a + (b - a) * k / (m - 1);
      const [x, y, z, nx, nz] = at(sv);
      const hw = width / 2;
      pos.push(x + nx * hw, y, z + nz * hw, x - nx * hw, y, z - nz * hw);
    }
    for (let k = 0; k < m - 1; k++) {
      const q = base + k * 2;
      idx.push(q, q + 2, q + 3, q, q + 3, q + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

[ [3, ROAD3, 0xff2bd6], [2, ROAD2, 0x2b9bff] ].forEach(([idx, pts, col]) => {
  const halo = new THREE.Mesh(roadRibbonGeometry(pts, 40), new THREE.MeshBasicMaterial({
    color: col, transparent: true, opacity: 0.30, depthTest: false, depthWrite: false,
    side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending
  }));
  halo.renderOrder = 998; halo.frustumCulled = false; addRoadPart(idx, halo);
  const core = new THREE.Mesh(roadRibbonGeometry(pts, 13), new THREE.MeshBasicMaterial({
    color: col, transparent: true, opacity: 1.0, depthTest: false, depthWrite: false,
    side: THREE.DoubleSide, toneMapped: false
  }));
  core.renderOrder = 999; core.frustumCulled = false; addRoadPart(idx, core);
});

loader.load(ROADS_URL, (gltf) => {
  roadGroup = gltf.scene;
  roadGroup.name = 'RoadsLayer';
  roadGroup.traverse((o) => {
    if (!o.isMesh) return;
    const key = Object.keys(ROAD_COLOR).find((k) => (o.name || '').includes(k));
    // depthTest=false：隧道段埋在山体里，强制画在最上层（穿透可见），虚线由几何分段体现
    o.material = new THREE.MeshBasicMaterial({
      color: key ? ROAD_COLOR[key] : 0xffffff,
      depthTest: false, depthWrite: false,
      transparent: true, opacity: 1.0,
      side: THREE.DoubleSide, toneMapped: false
    });
    o.renderOrder = 999;
    o.frustumCulled = false;
  });
  scene.add(roadGroup);
  roadGroup.visible = true;   // 各 mesh 单独受 if (key) roadState[idx] 控制
  roadGroup.traverse((o) => {
    if (!o.isMesh) return;
    const key = Object.keys(ROAD_COLOR).find((k) => (o.name || '').includes(k));
    const idx = key ? ROAD_IDX[key] : 3;
    roadState[idx].parts.push(o);
    o.visible = roadState[idx].on;
  });

  const defs = [
    { idx: 3, pos: [489, 118, 625], name: '3#公路', sub: '穿山段 1850 m', col: '#d81fb8' },
    { idx: 2, pos: [-541, 118, 486], name: '2#公路', sub: '穿山段 1657 m', col: '#1f7fd0' }
  ];
  defs.forEach((d) => {
    const el = document.createElement('div');
    el.className = 'lbl';
    el.style.borderColor = d.col;
    el.innerHTML = `<b style="color:${d.col}">${d.name}</b><i>${d.sub}</i>`;
    const obj = new CSS2DObject(el);
    obj.position.set(d.pos[0], d.pos[1], d.pos[2]);
    addRoadPart(d.idx, obj);
  });
}, undefined, (e) => console.warn('[roads] load fail', e));

// ---------------------------------------------------------------- 顶点色

function paintVertexColors(useRamp) {
  if (!terrainMesh) return;
  const pos = terrainMesh.geometry.attributes.position;
  let colors = terrainMesh.geometry.attributes.color;
  if (!colors) {
    colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
    terrainMesh.geometry.setAttribute('color', colors);
  }
  const temp = new THREE.Color();
  const clay = new THREE.Color(0xb9b4ac);
  for (let i = 0; i < pos.count; i++) {
    temp.copy(useRamp ? rampColor(pos.getY(i) / MAX_H) : clay);
    colors.setXYZ(i, temp.r, temp.g, temp.b);
  }
  colors.needsUpdate = true;
}

function applyHashView() {
  const sp = new URLSearchParams(location.search);
  // 支持 ?night=1&tech=1 直接进夜间 + 全息，便于分享与截图
  if (sp.get('night') === '1') {
    nightTarget = 1; nightLevel = 1;
    document.getElementById('btnNight').classList.add('on');
  }
  if (sp.get('tech') === '1') {
    techMode = true;
    techUniform.value = 1;
    document.getElementById('btnTech').classList.add('on');
    damMats.forEach((m) => {
      m.transparent = true; m.opacity = 0.5;
      m.depthWrite = false; m.side = THREE.DoubleSide;
      m.needsUpdate = true;
    });
    vegUniform.value = 0;
  }

  const key = (sp.get('view') || (location.hash || '').replace('#', '')).trim();
  if (VIEWS[key]) {
    camera.position.set(...VIEWS[key].pos);
    controls.target.set(...VIEWS[key].target);
    camera.fov = VIEWS[key].fov;
    camera.updateProjectionMatrix();
    _maxPolar = BASE_MAX_POLAR;
    _maxDist = 8000;
    controls.autoRotate = false;
    document.getElementById('btnRotate').classList.remove('on');
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.classList.toggle('on', b.dataset.view === key);
    });
    flying = null;
  }
}

function finishLoading(onDone) {
  loaderEl.classList.add('hide');
  document.getElementById('ramp').style.background =
    'linear-gradient(90deg,' + RAMP.map(([t, c]) => `${c.getStyle()} ${(t * 100).toFixed(0)}%`).join(',') + ')';
  // 相机已在顶部设为最终 hero 机位，这里直接设定 target，不再跳升/飞行，消除初始化卡顿。
  // URL 带 ?view=xxx 时，applyHashView 会立即覆盖为指定机位。
  controls.target.set(0, 180, 0);
  if (onDone) setTimeout(onDone, 60);
}

// ---------------------------------------------------------------- 标注

function buildLabels() {
  const items = [
    // 标签位置按"镜头限距后的可视范围"重新算过（用相机投影验算 NDC）：
    // 库区取坝上游约 1.0 km 的河道点，下游取坝下游约 1.1 km，都落在画框内。
    { pos: [0, 150, 0], name: '波罗水电站坝址', sub: '坝高 134 m', hi: true },
    // glTF 里上游 = -Z：库区标在坝上游约 1.0 km 的水面上，下游标在坝下游约 1.0 km 的河道上
    { pos: [83, 165, -988], name: '库区', sub: '2989 m' },
    { pos: [-146, 32, 1017], name: '金沙江下游', sub: '' }
  ];
  items.forEach((it) => {
    const el = document.createElement('div');
    el.className = 'lbl' + (it.hi ? ' hi' : '');
    el.innerHTML = `<b>${it.name}</b>${it.sub ? `<i>${it.sub}</i>` : ''}`;
    const obj = new CSS2DObject(el);
    obj.position.set(it.pos[0], it.pos[1], it.pos[2]);
    scene.add(obj);
  });
}

// ---------------------------------------------------------------- 机位

const VIEWS = {
  // 青绿山水低机位（贴地平视，看远山+黄昏天空）——默认机位
  green: { pos: [-2400, 540, -1800], target: [-2400, 700, -4000], fov: 45 },
  hero: { pos: [0, 6000, 1], target: [0, 180, 0], fov: 50 },  // 用户指定的近正俯视全景
  dam: { pos: [0, 1460, 1200], target: [0, 190, -60], fov: 45 },
  pool: { pos: [-1500, 1230, -4080], target: [-1500, 200, -2600], fov: 48 },
  top: { pos: [250, 5250, 250], target: [0, 180, 0], fov: 46 }
};

let flying = null;

function flyTo(pos, target, dur = 1200) {
  _maxPolar = BASE_MAX_POLAR;
  _maxDist = 8000;
  flying = {
    t0: performance.now(), dur,
    p0: camera.position.clone(), t0v: controls.target.clone(),
    p1: pos.clone(), t1v: target.clone()
  };
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const v = VIEWS[btn.dataset.view];
    if (!v) return;
    document.querySelectorAll('[data-view]').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    controls.autoRotate = false;
    document.getElementById('btnRotate').classList.remove('on');
    camera.fov = v.fov;
    camera.updateProjectionMatrix();
    flyTo(new THREE.Vector3(...v.pos), new THREE.Vector3(...v.target), 1300);
  });
});

const btnRotate = document.getElementById('btnRotate');
btnRotate.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  btnRotate.classList.toggle('on', controls.autoRotate);
});

const hintEl = document.getElementById('hint');

function fadeWater(mesh, visible, dt) {
  if (!mesh) return;
  const m = mesh.material;
  const base = mesh.userData.baseOpacity !== undefined ? mesh.userData.baseOpacity : 0.9;
  const target = visible ? base : 0.0;
  m.opacity += (target - m.opacity) * Math.min(1, dt * 9);
  mesh.visible = m.opacity > 0.012;
}

const btnRiver = document.getElementById('btnRiver');
btnRiver.addEventListener('click', () => {
  riverVisible = !riverVisible;
  btnRiver.classList.toggle('on', riverVisible);
  hintEl.innerHTML = riverVisible ? '河流：<b>显示</b>' : '河流：<b>隐藏</b>';
});

const btnPool = document.getElementById('btnPool');
btnPool.addEventListener('click', () => {
  reservoirVisible = !reservoirVisible;
  btnPool.classList.toggle('on', reservoirVisible);
  hintEl.innerHTML = reservoirVisible ? '水库：<b>显示</b>' : '水库：<b>隐藏</b>';
});

function bindRoadToggle(btnId, idx) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.addEventListener('click', () => {
    const st = roadState[idx];
    st.on = !st.on;
    btn.classList.toggle('on', st.on);
    st.parts.forEach((o) => { o.visible = st.on; });
    hintEl.innerHTML = `${idx}#公路：<b>${st.on ? '显示' : '隐藏'}</b>（虚线 = 穿山隧道段）`;
  });
}
bindRoadToggle('btnRoad3', 3);
bindRoadToggle('btnRoad2', 2);

const btnTech = document.getElementById('btnTech');
btnTech.addEventListener('click', () => {
  techMode = !techMode;
  btnTech.classList.toggle('on', techMode);
  techUniform.value = techMode ? 1 : 0;

  damMats.forEach((m) => {
    m.transparent = techMode;
    m.opacity = techMode ? 0.5 : 1.0;
    m.depthWrite = !techMode;                    // 全息时不写深度，能透视看穿
    m.side = techMode ? THREE.DoubleSide : THREE.FrontSide;
    m.needsUpdate = true;
  });

  // 全息时关掉青绿着色；卫星影像模式不受影响
  vegUniform.value = (techMode || renderMode !== 1) ? 0 : 1;

  hintEl.innerHTML = techMode
    ? '大坝 + 山体：<b>全息线框</b>（网格 + 边缘光 + 泛光）'
    : '大坝 + 山体：<b>实体</b>';
});

const btnNight = document.getElementById('btnNight');
btnNight.addEventListener('click', () => {
  nightTarget = nightTarget > 0.5 ? 0 : 1;
  btnNight.classList.toggle('on', nightTarget > 0.5);
  hintEl.innerHTML = nightTarget > 0.5 ? '场景：<b>夜间</b>' : '场景：<b>白天</b>';
});

const RENDER_HINT = [
  '<b>裸模</b> 素色白膜，只看地形形体',
  '<b>青绿</b> 青绿山水艺术配色（无植被模型）',
  '<b>影像</b> 真实卫星影像 + 高清 LOD + 地形凹凸'
];

// 统一切换三款：0裸模 1青绿 2影像
function setRenderMode(r) {
  renderMode = r;
  mode = (r === 0) ? 0 : 1;   // mode 兼容旧逻辑（0=裸模）
  document.querySelectorAll('[data-render]').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.render) === r);
  });
  satUniforms.satOn.value = (r === 2) ? 1 : 0;
  satUniforms.hiOn.value = (r === 2) ? 1 : 0;
  vegUniform.value = (!techMode && r === 1) ? 1 : 0;
  // 影像模式不用顶点色（shader 走卫星分支），跳过 16 万顶点的重刷，消除切换卡顿
  if (r !== 2) paintVertexColors(r !== 0);
  hintEl.innerHTML = RENDER_HINT[r] || '';
}

document.querySelectorAll('[data-render]').forEach((btn) => {
  btn.addEventListener('click', () => setRenderMode(Number(btn.dataset.render)));
});

// ---------------------------------------------------------------- 循环

const clock = new THREE.Clock();
let frames = 0;
let fpsTime = 0;
const fpsEl = document.getElementById('fps');
const camInfoEl = document.getElementById('camInfo');
const scaleBarEl = document.getElementById('scaleBar');
const scaleLabelEl = document.getElementById('scaleLabel');


// 地表高度（含水面）：坝址河床 Z=0，水面 129，坝顶 134
function surfaceAt(x, z) {
  return groundSampler ? Math.max(groundSampler.heightAt(x, z), WATER_Z) : WATER_Z;
}

// 轨道中心不能待在地表以下。抬 target 时同步抬相机，保持视线方向不变。
function keepPivotAboveGround() {
  const t = controls.target;
  const floor = surfaceAt(t.x, t.z) + PIVOT_CLEARANCE;
  if (t.y >= floor) return;
  const dy = floor - t.y;
  t.y += dy;
  camera.position.y += dy;
}

// 关键修复：约束前移到 controls.update() 之前，写进 controls 的 maxDistance /
// maxPolarAngle，由 OrbitControls 自己执行。旧版在 update() 之后每帧直接改
// camera.position，与阻尼状态互相拉扯 —— 这就是"下压卡顿 + 卡进坝体"的根因。
function applyCameraConstraints() {
  const t = controls.target;
  const dx = camera.position.x - t.x;
  const dy = camera.position.y - t.y;
  const dz = camera.position.z - t.z;
  const dist = Math.hypot(dx, dy, dz);
  // getPolarAngle() 是上一帧缓存值，这里按当前相机直接算，避免延迟一帧抖动
  const polar = dist > 1 ? Math.acos(THREE.MathUtils.clamp(dy / dist, -1, 1)) : 0;
  let wantedDist = maxDistanceFor(polar);

  if (dist > 1) {
    // 俯仰上限：按相机脚下高程反推，低机位时也不会低于「地表 + 净空」。
    // 坝顶 134 被水面 129 兜住，净空 90 m 足以让相机始终在坝体之上。
    // 额外 30 m 作为一帧预测余量：陡崖处地形高度跳变时不至于下一帧才收紧
    const needY = surfaceAt(camera.position.x, camera.position.z) + CAM_CLEARANCE + 30;
    let wantedPolar = BASE_MAX_POLAR;
    if (needY > t.y) {
      wantedPolar = Math.min(
        wantedPolar,
        Math.acos(THREE.MathUtils.clamp((needY - t.y) / dist, 0, 1))
      );
    }
    // 收紧立即生效、放松缓慢回落，避免地形起伏导致俯仰角来回抖
    _maxPolar = wantedPolar < _maxPolar
      ? wantedPolar
      : _maxPolar + (wantedPolar - _maxPolar) * 0.06;
    controls.maxPolarAngle = _maxPolar;

    // 视线遮挡：只在贴近地表时限制，远景俯瞰允许视线越过山脊
    const insideBox =
      Math.abs(camera.position.x) < HALF - 120 &&
      Math.abs(camera.position.z) < HALF - 120;
    if (insideBox && camera.position.y - surfaceAt(camera.position.x, camera.position.z) < 300) {
      const ux = dx / dist, uy = dy / dist, uz = dz / dist;
      const STEPS = 40;
      for (let i = 3; i <= STEPS; i++) {
        const s = (i / STEPS) * dist;
        const px = t.x + ux * s, pz = t.z + uz * s;
        if (Math.abs(px) > HALF - 120 || Math.abs(pz) > HALF - 120) break;
        const py = t.y + uy * s;
        if (py < surfaceAt(px, pz) + 18) {
          wantedDist = Math.min(wantedDist, Math.max(controls.minDistance * 1.05, s - 32));
          break;
        }
      }
    }
  }

  // 限距双向平滑：旧版遮挡一触发就瞬间把相机拉近上千毫秒，是"卡顿"的直接来源。
  // 收紧稍快、放宽稍慢；防穿地由上面的 maxPolarAngle 硬限制兜底，
  // 所以这里的渐进不会让相机钻进地形。
  _maxDist += (wantedDist - _maxDist) * (wantedDist < _maxDist ? 0.12 : 0.06);
  controls.maxDistance = _maxDist;
}

function updateCamInfo() {
  const t = controls.target;
  const d = camera.position.distanceTo(t);
  const polar = (controls.getPolarAngle() * 180) / Math.PI;   // 0=正俯视
  const alt = camera.position.y;
  camInfoEl.innerHTML =
    `距离 <b>${(d / 1000).toFixed(2)}</b> km · 俯仰 <b>${polar.toFixed(0)}°</b><br>` +
    `高度 <b>${alt.toFixed(0)}</b> m · 上限 <b>${(maxDistanceFor(controls.getPolarAngle()) / 1000).toFixed(2)}</b> km`;
}

// 比例尺：按"到目标的距离 + 垂直 fov + 视口高度"换算地面米/像素，
// 再挑一档好读的整数长度（100m/200m/500m/1km...），宽度控制在 70~220 px。
const NICE_LENGTHS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

function updateScaleBar() {
  const d = camera.position.distanceTo(controls.target);
  const vh = renderer.domElement.clientHeight || window.innerHeight || 1;
  const mpp = (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / vh;

  let pick = NICE_LENGTHS[0];
  let bestScore = Infinity;
  for (const len of NICE_LENGTHS) {
    const px = len / mpp;
    if (px < 60 || px > 240) continue;
    const score = Math.abs(px - 150);
    if (score < bestScore) { bestScore = score; pick = len; }
  }
  if (bestScore === Infinity) {
    // 没有落在区间的档位，取最接近 150px 的一档
    let bestD = Infinity;
    for (const len of NICE_LENGTHS) {
      const dd = Math.abs(len / mpp - 150);
      if (dd < bestD) { bestD = dd; pick = len; }
    }
  }

  const px = Math.max(40, Math.min(300, pick / mpp));
  scaleBarEl.style.width = px.toFixed(0) + 'px';
  scaleLabelEl.textContent = pick >= 1000
    ? (pick / 1000).toFixed(pick % 1000 === 0 ? 0 : 1) + ' km'
    : pick + ' m';
}

function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();
  const t = clock.elapsedTime;

  if (flying) {
    const k = Math.min(1, (performance.now() - flying.t0) / flying.dur);
    const e = easeInOutCubic(k);
    camera.position.lerpVectors(flying.p0, flying.p1, e);
    controls.target.lerpVectors(flying.t0v, flying.t1v, e);
    if (k >= 1) flying = null;
  }

  waterMats.forEach((m, i) => {
    m.roughness = 0.12 + Math.sin(t * 0.6 + i) * 0.02;
  });

  // 昼夜过渡：统一按 nightLevel 插值，避免突兀跳变
  nightLevel += (nightTarget - nightLevel) * Math.min(1, dt * 3.2);
  const nk = nightLevel;
  sun.intensity = DAY.sunI + (NIGHT.sunI - DAY.sunI) * nk;
  sun.color.copy(DAY.sun).lerp(NIGHT.sun, nk);
  hemi.intensity = DAY.hemiI + (NIGHT.hemiI - DAY.hemiI) * nk;
  hemi.color.copy(DAY.hemiSky).lerp(NIGHT.hemiSky, nk);
  hemi.groundColor.copy(DAY.hemiGnd).lerp(NIGHT.hemiGnd, nk);
  rim.intensity = DAY.rimI + (NIGHT.rimI - DAY.rimI) * nk;
  scene.fog.color.copy(DAY.fog).lerp(NIGHT.fog, nk);
  // 白天用黄昏全景贴图；夜晚切回纯色夜空（贴图 intensity 随夜色降低）
  if (skyPanorama) {
    scene.backgroundIntensity = 0.85 * (1 - nk);
    if (nk > 0.92) {
      if (scene.background !== nightBg) scene.background = nightBg;
      nightBg.copy(DAY.bg).lerp(NIGHT.bg, nk);
    } else {
      if (scene.background !== skyPanorama) scene.background = skyPanorama;
    }
  } else {
    scene.background.copy(DAY.bg).lerp(NIGHT.bg, nk);
  }
  renderer.toneMappingExposure = DAY.exposure + (NIGHT.exposure - DAY.exposure) * nk;
  skyUniforms.uNight.value = nk;

  // 水体显隐：透明度过渡，避免“啪”一下消失
  fadeWater(reservoirMesh, reservoirVisible, dt);
  fadeWater(riverMesh, riverVisible, dt);
  fadeWater(tributaryMesh, riverVisible, dt);

  keepPivotAboveGround();     // target 始终在地表之上（含水面/坝顶）
  applyCameraConstraints();   // 距离 / 俯仰 / 地形遮挡写成 controls 的硬限制
  controls.update();          // 约束由 OrbitControls 平滑执行
  // 陡崖处地面在一帧内可能跳升上百米，预测会慢半拍；这里只做最小幅度兜底
  // （旧版是每帧重写位置，才会和阻尼互相拉扯）。常态下不触发。
  const hardFloor = surfaceAt(camera.position.x, camera.position.z) + 20;
  if (camera.position.y < hardFloor) camera.position.y = hardFloor;
  updateCamInfo();
  updateScaleBar();
  camera.updateMatrixWorld();
  skyUniforms.camMat.value.copy(camera.matrixWorld);
  skyUniforms.tanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  skyUniforms.aspect.value = camera.aspect;
  skyUniforms.time.value = t;
  techTime.value = t;
  waterTime.value = t;

  if (techMode) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
  labelRenderer.render(scene, camera);

  frames++;
  fpsTime += dt;
  if (fpsTime > 0.5) {
    fpsEl.textContent = Math.round(frames / fpsTime) + ' fps';
    frames = 0;
    fpsTime = 0;
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  bloomPass.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
});

window.__boluo = { camera, controls, scene, renderer, VIEWS, get ground() { return groundSampler; } };

animate();
