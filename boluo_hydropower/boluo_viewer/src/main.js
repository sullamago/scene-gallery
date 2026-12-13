import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// 只保留 models/ 一份 GLB，viewer 直接引用，避免每次重建提交两份 25MB
const MODEL_URL = '../models/boluo_terrain.glb';

// 与 Blender 侧一致的世界参数（米；glTF 为 Y-up，高度在 Y）
const WATER_Z = 129;
const CREST_Z = 134;
const HALF = 6000;
const GRID_N = 401;
const GRID_STEP = 30;
const MAX_H = 1942;

// 外圈 ±24km @120m（低精度远景，只补山势）
const OUTER_HALF = 24000;
const OUTER_N = 401;
const OUTER_STEP = 120;
const MAX_H_OUTER = 2400;

// 0 = 裸模，1 = 植被着色，2 = 植被着色 + 树木实例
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
scene.fog = new THREE.Fog(0xb6cfe4, 25000, 88000);

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 5, 120000);
camera.position.set(15000, 11000, 16000);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.minDistance = 260;
controls.maxDistance = 42000;
controls.maxPolarAngle = Math.PI * 0.468;   // 略收，减少贴地
controls.target.set(0, 240, 0);
controls.autoRotate = true;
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
  sun: new THREE.Color(0xfff3e2), sunI: 3.0,
  hemiSky: new THREE.Color(0xc6dcf0), hemiGnd: new THREE.Color(0x7a7260), hemiI: 1.28,
  rimI: 0.58,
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

const skyUniforms = {
  zenith: { value: new THREE.Color(0x2c6ba8) },
  horizon: { value: new THREE.Color(0xdcebf5) },
  sunDir: { value: new THREE.Vector3(-2400, 3200, 1900).normalize() },
  moonDir: { value: new THREE.Vector3(-0.62, 0.05, -0.78).normalize() },
  camMat: { value: new THREE.Matrix4() },
  tanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(26)) },
  aspect: { value: window.innerWidth / window.innerHeight },
  time: { value: 0 },
  uNight: { value: 0 }   // 键名必须与 shader 里的 uniform 完全一致
};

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

      vec3 col = mix(dayCol, nightCol, clamp(uNight, 0.0, 1.0));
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
let outerMesh = null;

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

  function normalYAt(x, z, d = 40) {
    const hL = heightAt(x - d, z), hR = heightAt(x + d, z);
    const hD = heightAt(x, z - d), hU = heightAt(x, z + d);
    const nx = (hL - hR) / (2 * d);
    const nz = (hD - hU) / (2 * d);
    return 1 / Math.sqrt(nx * nx + nz * nz + 1);
  }

  return { heightAt, normalYAt };
}

// 外圈网格只保留了实际用到的顶点（中心 12km 被挖空），
// 所以按坐标反算索引填进整张 401² 数组，空缺处留 NaN。
function buildOuterSampler(geometry) {
  const pos = geometry.attributes.position;
  const grid = new Float32Array(OUTER_N * OUTER_N).fill(NaN);
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), z = pos.getZ(k);
    const i = Math.round((x + OUTER_HALF) / OUTER_STEP);
    const j = Math.round((OUTER_HALF - z) / OUTER_STEP);
    if (i >= 0 && i < OUTER_N && j >= 0 && j < OUTER_N) {
      grid[j * OUTER_N + i] = pos.getY(k);
    }
  }

  function heightAt(x, z) {
    const fi = (x + OUTER_HALF) / OUTER_STEP;
    const fj = (OUTER_HALF - z) / OUTER_STEP;
    const i0 = Math.min(Math.max(Math.floor(fi), 0), OUTER_N - 2);
    const j0 = Math.min(Math.max(Math.floor(fj), 0), OUTER_N - 2);
    const tx = Math.min(Math.max(fi - i0, 0), 1);
    const tz = Math.min(Math.max(fj - j0, 0), 1);
    const h00 = grid[j0 * OUTER_N + i0];
    const h10 = grid[j0 * OUTER_N + i0 + 1];
    const h01 = grid[(j0 + 1) * OUTER_N + i0];
    const h11 = grid[(j0 + 1) * OUTER_N + i0 + 1];
    if (Number.isNaN(h00) || Number.isNaN(h10) || Number.isNaN(h01) || Number.isNaN(h11)) {
      return null;   // 落在中心挖空区，交给中心采样器
    }
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  }

  return { heightAt };
}

// 相机钳制用：中心区走中心采样器，外圈走外圈采样器
function terrainHeightAt(x, z) {
  if (Math.abs(x) <= HALF - 1 && Math.abs(z) <= HALF - 1) {
    return groundSampler ? groundSampler.heightAt(x, z) : null;
  }
  return outerSampler ? outerSampler.heightAt(x, z) : null;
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
        if (uVeg > 0.001) {
          float h = vWPos.y;
          float ny = clamp(vWNrm.y, 0.0, 1.0);
          float n1 = fbm(vWPos.xz * 0.0016);
          float n2 = fbm(vWPos.xz * 0.0063 + 17.0);

          float hMask = smoothstep(1300.0, 980.0, h);
          float sMask = smoothstep(0.38, 0.66, ny);
          float nMask = smoothstep(0.30, 0.62, n1 * 0.7 + n2 * 0.3);

          float veg = hMask * sMask * (0.42 + 0.58 * nMask) * uVeg;

          vec3 deep = vec3(0.105, 0.190, 0.112);
          vec3 mid  = vec3(0.190, 0.310, 0.152);
          vec3 dry  = vec3(0.268, 0.282, 0.190);

          vec3 vc = mix(deep, mid, smoothstep(0.0, 320.0, h));
          vc = mix(vc, dry, smoothstep(780.0, 1320.0, h) * 0.85);
          vc *= (0.85 + 0.35 * n2);

          diffuseColor.rgb = mix(diffuseColor.rgb, vc, clamp(veg, 0.0, 0.94));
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

// ---------------------------------------------------------------- 树木实例

let treeMesh = null;
let groundSampler = null;
let outerSampler = null;
let riverMesh = null;
let reservoirMesh = null;
let techMode = false;
const techUniform = { value: 0 };     // 大坝全息效果开关
const techTime = { value: 0 };        // 扫描线/流动
let riverVisible = true;
let reservoirVisible = true;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function vnoise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function buildTrees(geometry) {
  const { heightAt, normalYAt } = buildHeightSampler(geometry);
  groundSampler = { heightAt, normalYAt };

  // 交叉面片，底边在原点
  const p1 = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const p2 = p1.clone().rotateY(Math.PI / 2);
  const treeGeo = mergeGeometries([p1, p2], false);

  const count = 30000;
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0,
    side: THREE.DoubleSide,
    flatShading: true
  });
  const mesh = new THREE.InstancedMesh(treeGeo, mat, count);
  mesh.visible = mode === 2;
  mesh.frustumCulled = false;

  const rnd = mulberry32(20261212);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const col = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);

  // 成簇生长：先撒簇心，再在簇内布点
  const centers = [];
  for (let i = 0; i < 12000 && centers.length < 820; i++) {
    const x = (rnd() * 2 - 1) * (HALF - 200);
    const z = (rnd() * 2 - 1) * (HALF - 200);
    const h = heightAt(x, z);
    if (h < 150 || h > 1200) continue;
    if (normalYAt(x, z) < 0.45) continue;
    centers.push([x, z]);
  }

  let n = 0;
  let guard = 0;
  while (n < count && centers.length && guard < 700000) {
    guard++;
    const c = centers[(rnd() * centers.length) | 0];
    const ang = rnd() * Math.PI * 2;
    const rad = 60 + rnd() * 210;
    const x = c[0] + Math.cos(ang) * rad;
    const z = c[1] + Math.sin(ang) * rad;

    if (Math.abs(x) > HALF - 80 || Math.abs(z) > HALF - 80) continue;
    const h = heightAt(x, z);
    if (h < 135 || h > 1260) continue;                // 不出水、不上雪线
    if (normalYAt(x, z) < 0.42) continue;             // 陡崖不长树
    if (Math.hypot(x, z) < 420) continue;             // 坝区留空
    if (vnoise2(x * 0.0022, z * 0.0022) < 0.34) continue;

    const hgt = 30 + rnd() * 26;
    const wid = hgt * (0.42 + rnd() * 0.22);

    pos.set(x, h - 2, z);
    q.setFromAxisAngle(up, rnd() * Math.PI * 2);
    scl.set(wid, hgt, wid);
    m4.compose(pos, q, scl);
    mesh.setMatrixAt(n, m4);

    const g = 0.16 + rnd() * 0.12;
    col.setRGB(g * 0.62, g + 0.06, g * 0.55);
    mesh.setColorAt(n, col);
    n++;
  }

  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  treeMesh = mesh;
  console.log('[boluo] trees:', n, '/ centers:', centers.length);
}

// ---------------------------------------------------------------- 加载

const loader = new GLTFLoader();
const pctEl = document.getElementById('pct');
const loaderEl = document.getElementById('loader');
const waterMats = [];

function applyWaterMaterial(mesh, isRiver) {
  mesh.material = new THREE.MeshPhysicalMaterial({
    color: isRiver ? 0x4a8398 : 0x3a7186,
    roughness: isRiver ? 0.34 : 0.22,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: isRiver ? 0.25 : 0.06,
    transparent: true,
    opacity: isRiver ? 0.84 : 0.88,
    envMapIntensity: 1.1
  });
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.userData.baseOpacity = mesh.material.opacity;
  waterMats.push(mesh.material);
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
        paintVertexColors(mode !== 0);
      } else if (n === 'TerrainOuter') {
        outerMesh = o;
        // 与中心同一套植被着色，否则外圈灰白、中心发绿，一眼看出是两块拼的
        o.material = makeTerrainMaterial();
        o.castShadow = false;
        o.receiveShadow = false;
        paintOuterColors(mode !== 0);
        outerSampler = buildOuterSampler(o.geometry);
        console.log('[boluo] outer verts', o.geometry.attributes.position.count);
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
      } else if (n === 'Dam_Body' || n === 'Dam_Crest') {
        o.material = makeDamMaterial(n === 'Dam_Crest');
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });

    scene.add(root);
    buildTrees(terrainMesh.geometry);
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

function paintOuterColors(useRamp) {
  if (!outerMesh) return;
  const pos = outerMesh.geometry.attributes.position;
  let colors = outerMesh.geometry.attributes.color;
  if (!colors) {
    colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
    outerMesh.geometry.setAttribute('color', colors);
  }
  const temp = new THREE.Color();
  const clay = new THREE.Color(0xb9b4ac);
  const haze = new THREE.Color(0xc2d8e8);   // 与雾同色，模拟大气透视
  const far = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    if (useRamp) {
      temp.copy(rampColor(pos.getY(i) / MAX_H));
      // 距中心越远越暗越冷：接缝处与中心同色，避免出现亮度台阶
      const d = Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i)));
      const k = THREE.MathUtils.smoothstep(d, HALF, 17000);
      far.copy(temp).multiplyScalar(0.72).lerp(haze, 0.26);
      temp.lerp(far, k);
    } else {
      temp.copy(clay);
    }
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
  camera.position.set(26000, 18000, 28000);
  controls.target.set(0, 300, 0);
  flyTo(new THREE.Vector3(12000, 8200, 12800), new THREE.Vector3(0, 260, 0), 2400);
  if (onDone) setTimeout(onDone, 2600);
}

// ---------------------------------------------------------------- 标注

function buildLabels() {
  const items = [
    { pos: [0, 150, 0], name: '波罗水电站坝址', sub: '坝高 134 m', hi: true },
    { pos: [-1500, 160, -3000], name: '库区', sub: '2989 m' },
    { pos: [400, 50, 4200], name: '金沙江下游', sub: '' }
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
  hero: { pos: [12000, 8200, 12800], target: [0, 260, 0], fov: 50 },
  dam: { pos: [0, 470, 700], target: [0, 128, -60], fov: 44 },
  pool: { pos: [-2200, 1100, -5600], target: [-1500, 200, -2600], fov: 48 },
  top: { pos: [0, 30000, 1], target: [0, 0, 0], fov: 46 }
};

let flying = null;

function flyTo(pos, target, dur = 1200) {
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

  // 全息时关掉植被，否则山体上的绿色会盖住网格
  vegUniform.value = techMode ? 0 : (mode === 0 ? 0 : 1);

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

const MODE_HINT = [
  '<b>裸模</b> 素色，只看地形形体',
  '<b>植被着色</b> 高程 + 坡度 + 噪声遮罩',
  '<b>植被 + 树木</b> 3 万株交叉面片实例'
];

document.querySelectorAll('[data-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    mode = Number(btn.dataset.mode);
    document.querySelectorAll('[data-mode]').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');

    vegUniform.value = mode === 0 ? 0 : 1;
    paintVertexColors(mode !== 0);
    paintOuterColors(mode !== 0);
    if (treeMesh) treeMesh.visible = mode === 2;
    hintEl.innerHTML = MODE_HINT[mode] || '';
  });
});

// ---------------------------------------------------------------- 循环

const clock = new THREE.Clock();
let frames = 0;
let fpsTime = 0;
const fpsEl = document.getElementById('fps');


// 相机碰撞：沿「目标 -> 相机」方向步进采样地形，
// 一旦被山体挡住就把相机拉到遮挡点内侧；再兜底保证不钻到地面以下。
function preventCameraClipping() {
  if (!groundSampler) return;

  const tgt = controls.target;
  const dx = camera.position.x - tgt.x;
  const dy = camera.position.y - tgt.y;
  const dz = camera.position.z - tgt.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1) return;

  // 只在“贴近地面”时才做视线碰撞：远景俯瞰时视线穿过山脊是正常的，
  // 误判会把全景机位拽到山沟里。
  const insideBox =
    Math.abs(camera.position.x) < HALF - 120 &&
    Math.abs(camera.position.z) < HALF - 120;
  const hUnder = terrainHeightAt(camera.position.x, camera.position.z);
  const groundUnderCam = Math.max(hUnder === null ? WATER_Z : hUnder, WATER_Z);
  const nearGround = camera.position.y - groundUnderCam < 420;

  if (!insideBox || !nearGround) {
    // 只保留兜底抬升
    const floor = groundUnderCam + 40;
    if (camera.position.y < floor) camera.position.y = floor;
    return;
  }

  const ux = dx / dist, uy = dy / dist, uz = dz / dist;
  const STEPS = 40;
  let blockAt = -1;

  for (let i = 3; i <= STEPS; i++) {
    const t = (i / STEPS) * dist;
    const px = tgt.x + ux * t;
    const pz = tgt.z + uz * t;
    // 采样点出了地形范围就停止判定（否则边缘值会误判）
    if (Math.abs(px) > HALF - 120 || Math.abs(pz) > HALF - 120) break;

    const py = tgt.y + uy * t;
    const hs = terrainHeightAt(px, pz);
    const ground = Math.max(hs === null ? WATER_Z : hs, WATER_Z) + 18;
    if (py < ground) {
      blockAt = t;
      break;
    }
  }

  if (blockAt > 0) {
    const safe = Math.max(controls.minDistance * 1.05, blockAt - 32);
    camera.position.set(tgt.x + ux * safe, tgt.y + uy * safe, tgt.z + uz * safe);
  }

  // 兜底：相机不得低于其正下方地面
  const h2 = terrainHeightAt(camera.position.x, camera.position.z);
  const floor2 = Math.max(h2 === null ? WATER_Z : h2, WATER_Z) + 40;
  if (camera.position.y < floor2) camera.position.y = floor2;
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
  scene.background.copy(DAY.bg).lerp(NIGHT.bg, nk);
  renderer.toneMappingExposure = DAY.exposure + (NIGHT.exposure - DAY.exposure) * nk;
  skyUniforms.uNight.value = nk;

  // 水体显隐：透明度过渡，避免“啪”一下消失
  fadeWater(reservoirMesh, reservoirVisible, dt);
  fadeWater(riverMesh, riverVisible, dt);

  controls.update();
  preventCameraClipping();
  camera.updateMatrixWorld();
  skyUniforms.camMat.value.copy(camera.matrixWorld);
  skyUniforms.tanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  skyUniforms.aspect.value = camera.aspect;
  skyUniforms.time.value = t;
  techTime.value = t;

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

window.__boluo = { camera, controls, scene, VIEWS, get ground() { return groundSampler; } };

animate();
