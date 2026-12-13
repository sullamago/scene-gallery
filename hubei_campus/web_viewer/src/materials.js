/**
 * 为白膜 GLB 的 `MapMat_*` 材质挂载程序化着色器。
 *
 * 为什么不走 canvas 贴图：白膜是 bpy 沿 2D 曲线 extrude 出来的，UV 不可靠，
 * 贴图会乱。改成在 fragment shader 里用**世界坐标 + 法线**生成图案——
 * 立面按 3.6m 层高切楼板线、按 3m 开间切窗格、按格随机亮灯；地面按 XZ 做噪点。
 * 完全不依赖 UV，也不增加任何贴图内存。
 */
import * as THREE from 'three';

// 材质名 -> 立面参数。层高来自 ② 的估高（3.6m 例外：住宿/住宅 3.1~3.3m）
const FACADE = {
  MapMat_Library: { floorH: 4.2, winW: 3.2, glass: '#3d5c7a', lit: 0.55, seed: 3.1 },
  MapMat_Teaching: { floorH: 4.2, winW: 3.0, glass: '#39536b', lit: 0.5, seed: 7.7 },
  MapMat_Academic: { floorH: 4.0, winW: 3.0, glass: '#3c5876', lit: 0.52, seed: 11.3 },
  MapMat_SportsBld: { floorH: 6.5, winW: 4.4, glass: '#3f5f6b', lit: 0.42, seed: 5.9 },
  MapMat_Dormitory: { floorH: 3.3, winW: 2.6, glass: '#3a5064', lit: 0.62, seed: 13.7 },
  MapMat_Residential: { floorH: 3.1, winW: 2.8, glass: '#445565', lit: 0.6, seed: 17.2 },
  MapMat_Dining: { floorH: 4.5, winW: 3.4, glass: '#44596b', lit: 0.58, seed: 19.4 },
  MapMat_AdminService: { floorH: 3.9, winW: 3.0, glass: '#3b5069', lit: 0.48, seed: 23.8 },
  MapMat_Other: { floorH: 3.9, winW: 3.2, glass: '#3f5568', lit: 0.4, seed: 29.1 },
  MapMat_TeachTile: { floorH: 4.2, winW: 3.4, glass: '#22303d', lit: 0.42, seed: 37.5 },
};

// 地面类材质：noise=1 打噪点，court=1 画场地线
const GROUND = {
  MapMat_GroundBase: { noise: 0.10, scale: 0.09, tint: '#7e8a72' },
  MapMat_CampusPad: { noise: 0.07, scale: 0.16, tint: '#b9bcb4' },
  MapMat_Green: { noise: 0.16, scale: 0.22, tint: '#4f8c53' },
  MapMat_RoadMajor: { noise: 0.05, scale: 0.5, tint: '#3c4249' },
  MapMat_RoadMinor: { noise: 0.05, scale: 0.8, tint: '#6a7078' },
  MapMat_SportsGround: { noise: 0.04, scale: 0.3, tint: '#4fae9c' },
  MapMat_Basketball: { noise: 0.03, scale: 0.4, tint: '#3f7cc2', court: 1 },
  MapMat_Tennis: { noise: 0.03, scale: 0.4, tint: '#69a86b', court: 1 },
  MapMat_Volleyball: { noise: 0.03, scale: 0.4, tint: '#c9a86a', court: 1 },
  MapMat_Track: { noise: 0.04, scale: 0.35, tint: '#c25a3c' },
};

// 叠层平面（Z 0.02~0.07）在 1km 深度范围内的 z-fighting 靠 polygonOffset 拉开
const OFFSET = {
  MapMat_GroundBase: [0, 0],
  MapMat_CampusPad: [-1, -1],
  MapMat_Green: [-2, -2],
  MapMat_SportsGround: [-3, -3],
  MapMat_Basketball: [-3, -3],
  MapMat_Tennis: [-3, -3],
  MapMat_Volleyball: [-3, -3],
  MapMat_Track: [-3, -3],
  MapMat_RoadMajor: [-4, -4],
  MapMat_RoadMinor: [-4, -4],
};

const COMMON_DECL = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
uniform float uEnable;
uniform float uFloorH;
uniform float uWinW;
uniform vec3  uGlass;
uniform float uLitRatio;
uniform float uSeed;
uniform float uNight;
uniform float uNoise;
uniform float uScale;
uniform vec3  uTint;
uniform float uCourt;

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
`;

const FRAGMENT_BODY = /* glsl */ `
if (uEnable > 0.5) {
  vec3 N = normalize(vWorldNormal);
  float upness = smoothstep(0.55, 0.85, abs(N.y));

  if (uFloorH > 0.001 && upness < 0.5) {
    // ---- 立面：竖向是层高，横向是开间
    float u = abs(N.x) > abs(N.z) ? vWorldPos.z : vWorldPos.x;
    float v = vWorldPos.y;

    float fu = fract(u / uWinW);
    float fv = fract(v / uFloorH);
    float win = step(0.24, fu) * step(fu, 0.76) * step(0.30, fv) * step(fv, 0.72);

    // 窗框 / 楼板线压暗
    float frame = (1.0 - win);
    diffuseColor.rgb *= mix(1.0, 0.72, frame * 0.85);

    // 玻璃
    vec3 glass = uGlass * (0.85 + 0.35 * hash21(floor(vec2(u, v))));
    diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * 0.7);

    // 随机亮灯（按窗格哈希，种子固定 => 每次一样）
    vec2 cell = floor(vec2(u / uWinW, v / uFloorH));
    float lit = step(1.0 - uLitRatio, hash21(cell + uSeed));
    float warm = 0.75 + 0.25 * hash21(cell * 1.7 + uSeed);
    vec3 lamp = vec3(1.0, 0.83 + 0.1 * warm, 0.58) * (0.9 + 0.6 * warm);
    totalEmissiveRadiance += lamp * lit * win * uNight;

  } else if (uFloorH > 0.001 && upness >= 0.5) {
    // ---- 屋顶：比墙面略灰，加一点屋面颗粒
    float g = vnoise(vWorldPos.xz * 0.9);
    diffuseColor.rgb *= mix(0.82, 1.0, g);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.63, 0.62), 0.18);

  } else {
    // ---- 地面：噪点 + 场地线
    float n = vnoise(vWorldPos.xz * uScale);
    diffuseColor.rgb *= (1.0 - uNoise * 0.5) + uNoise * n;

    if (uCourt > 0.5) {
      vec2 p = vWorldPos.xz;
      float lineW = 0.16;
      float lx = smoothstep(lineW, 0.0, abs(fract(p.x / 14.0) - 0.5) * 14.0 - 7.0);
      float lz = smoothstep(lineW, 0.0, abs(fract(p.y / 14.0) - 0.5) * 14.0 - 7.0);
      float border = max(lx, lz);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.94, 0.92), border * 0.55);
    }
  }
}
`;

// 同一材质下互相重叠的地表（道路/绿地）z 完全相同，polygonOffset 也相同，
// 仍会 z-fighting。这里改成画家算法：地表覆盖层不写深度，按固定顺序绘制。
const GROUND_RANK = {
  MapMat_CampusPad: 1,
  MapMat_Green: 2,
  MapMat_SportsGround: 3,
  MapMat_Basketball: 3,
  MapMat_Tennis: 3,
  MapMat_Volleyball: 3,
  MapMat_Track: 3,
  MapMat_RoadMajor: 4,
  MapMat_RoadMinor: 4,
};

export function enhanceMaterials(root) {
  const facadeUniforms = [];
  const seen = new Set();
  let groundObjIndex = 0;

  function enhance(mat, name, isFacade, isGround, cfg) {
    const off = OFFSET[name];
    if (off) {
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = off[0];
      mat.polygonOffsetUnits = off[1];
    }
    // GLB 导出把所有材质设成 doubleSided；地表挤出体的底面会穿过顶面参与深度竞争，
    // 这是网纹的主因。地表只保留正面（顶面/朝上的面）。
    if (isGround) mat.side = THREE.FrontSide;

    if (name === 'MapMat_GroundBase') mat.color.set('#6d7a68');
    if (name === 'MapMat_CampusPad') mat.color.set('#9ba49b');
    mat.metalness = 0.0;
    mat.roughness = isFacade ? 0.78 : 0.92;

    const u = {
      uEnable: { value: 1 },
      uFloorH: { value: isFacade ? cfg.floorH : 0 },
      uWinW: { value: isFacade ? cfg.winW : 1 },
      uGlass: { value: new THREE.Color(isFacade ? cfg.glass : '#000000') },
      uLitRatio: { value: isFacade ? cfg.lit : 0 },
      uSeed: { value: isFacade ? cfg.seed : 0 },
      uNight: { value: 0.0 },
      uNoise: { value: isGround ? cfg.noise : 0 },
      uScale: { value: isGround ? cfg.scale : 1 },
      uTint: { value: new THREE.Color(isGround ? cfg.tint : '#ffffff') },
      uCourt: { value: isGround && cfg.court ? 1 : 0 },
    };
    facadeUniforms.push(u);

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;'
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + COMMON_DECL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FRAGMENT_BODY);
    };
    mat.customProgramCacheKey = () => `campus_shader_${name}`;
    mat.needsUpdate = true;
  }

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const src = obj.material;
    const srcList = Array.isArray(src) ? src : [src];
    const out = [];
    let touchedGround = false;

    for (const srcMat of srcList) {
      if (!srcMat) { out.push(srcMat); continue; }
      const name = srcMat.name || '';
      const isFacade = !!FACADE[name];
      const isGround = !!GROUND[name];
      if (!isFacade && !isGround) { out.push(srcMat); continue; }

      let mat = srcMat;
      if (isGround) {
        // 每个地表对象一份材质，才能单独设置 renderOrder / depthWrite
        mat = srcMat.clone();
        mat.name = name;
        touchedGround = true;
        if (name === 'MapMat_GroundBase') {
          obj.renderOrder = 0;
        } else {
          mat.depthWrite = false;
          obj.renderOrder = (GROUND_RANK[name] ?? 1) * 1000 + groundObjIndex;
        }
      } else {
        if (seen.has(mat.uuid)) { out.push(mat); continue; }
        seen.add(mat.uuid);
      }

      enhance(mat, name, isFacade, isGround, isFacade ? FACADE[name] : GROUND[name]);
      out.push(mat);
    }

    if (touchedGround) groundObjIndex++;
    obj.material = Array.isArray(src) ? out : out[0];
  });

  return {
    setDetail(on) {
      for (const u of facadeUniforms) u.uEnable.value = on ? 1 : 0;
    },
    setNight(v) {
      for (const u of facadeUniforms) u.uNight.value = v;
    },
    count: facadeUniforms.length,
  };
}
