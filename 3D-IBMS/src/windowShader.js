import * as THREE from 'three';

/**
 * 分格窗户亮灯 shader。
 *
 * 当前建筑的玻璃是一整块面，没有 UV，所以不能像 wuli-3D 那样直接贴 Canvas 贴图。
 * 这里用 onBeforeCompile 注入 world-space 分格：按世界坐标切成一格格窗户，
 * 每格用 hash 决定：
 *   - 是否亮灯（不同房间不同状态）
 *   - 暖白 / 冷白 / 不亮
 *   - 窗框暗色分隔
 *
 * 效果：从"整片发光玻璃板"变成"有房间在亮灯的真实建筑"。
 */

const WINDOW_VERT_HEAD = `
  varying vec3 vWinWorldPos;
  varying vec3 vWinWorldNormal;
`;

const WINDOW_VERT_BODY = `
  vWinWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWinWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
`;

const WINDOW_FRAG_HEAD = `
  uniform vec3 uWinWarm;
  uniform vec3 uWinCool;
  uniform float uLitRatio;
  uniform float uFloorHeight;
  uniform float uBayWidth;
  uniform float uGlow;
  varying vec3 vWinWorldPos;
  varying vec3 vWinWorldNormal;

  float winHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
`;

// 注入到 map_fragment 之后：用世界坐标计算窗户格子，
// 修改 diffuseColor 和 totalEmissiveRadiance。
const WINDOW_FRAG_BODY = `
  {
    vec3 n = normalize(vWinWorldNormal);
    vec3 an = abs(n);
    // choose horizontal axis: for facades facing +/-Z use x, for +/-X use z
    float u = an.z > an.x ? vWinWorldPos.x : vWinWorldPos.z;
    float v = vWinWorldPos.y;

    vec2 cell = vec2(u / uBayWidth, v / uFloorHeight);
    vec2 id = floor(cell);
    vec2 f = fract(cell);

    // window opening: margins create mullion / spandrel frame
    vec2 margin = vec2(0.14, 0.20);
    vec2 q = smoothstep(margin, margin + 0.04, f) *
             (1.0 - smoothstep(1.0 - margin - 0.04, 1.0 - margin, f));
    float opening = q.x * q.y;

    // which room: slot into a grid, hash decides lit state and warm/cool
    float h = winHash(id + 0.31);
    float lit = step(1.0 - uLitRatio, h);
    float warmOrCool = step(0.42, winHash(id + 7.77));
    vec3 roomCol = mix(uWinCool, uWinWarm, warmOrCool);

    // slight per-room brightness variation
    float bright = 0.55 + 0.45 * winHash(id + 19.13);

    vec3 glassBase = diffuseColor.rgb;
    vec3 litCol = glassBase * 0.35 + roomCol * bright * uGlow * opening * lit;
    diffuseColor.rgb = mix(glassBase, litCol, 0.85);

    #ifdef USE_EMISSIVEMAP
      // keep existing emissive path; totalEmissiveRadiance already computed
    #endif
    totalEmissiveRadiance += roomCol * bright * uGlow * opening * lit * 0.8;

    // darken the mullion frame between windows
    diffuseColor.rgb *= mix(0.45, 1.0, opening);
  }
`;

/**
 * 给一个材质挂上窗户 shader。
 * @param {THREE.Material} mat
 * @param {object} opts
 * @param {number} opts.floorHeight 层高（米）
 * @param {number} opts.bayWidth 开间宽度（米）
 * @param {number} opts.litRatio 亮灯比例 0..1
 * @param {THREE.Color} opts.warm 暖色
 * @param {THREE.Color} opts.cool 冷色
 * @param {number} opts.glow 发光强度
 */
export function applyWindowShader(mat, opts = {}) {
  if (!mat || mat.userData.windowShaderApplied) return mat;
  mat.userData.windowShaderApplied = true;

  // accept either THREE.Color or a hex number
  const toColor = (v, fallback) => {
    if (v instanceof THREE.Color) return v.clone();
    if (typeof v === 'number') return new THREE.Color(v);
    return new THREE.Color(fallback);
  };
  const uniforms = {
    uWinWarm: { value: toColor(opts.warm, 0xffd9a0) },
    uWinCool: { value: toColor(opts.cool, 0xbfe0ff) },
    uLitRatio: { value: opts.litRatio ?? 0.38 },
    uFloorHeight: { value: opts.floorHeight ?? 3.6 },
    uBayWidth: { value: opts.bayWidth ?? 3.0 },
    uGlow: { value: opts.glow ?? 1.2 },
  };

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WINDOW_VERT_HEAD)
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n' + WINDOW_VERT_BODY
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + WINDOW_FRAG_HEAD)
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + WINDOW_FRAG_BODY);
  };

  mat.customProgramCacheKey = () => 'window_shader_v1';

  // expose uniforms so presets can tweak at runtime
  mat.userData.windowUniforms = uniforms;
  return mat;
}

export function setWindowShaderPreset(mesh, { warm, cool, litRatio, glow }) {
  const mat = mesh?.material;
  const u = mat?.userData?.windowUniforms;
  if (!u) return;
  if (warm !== undefined) u.uWinWarm.value.set(warm);
  if (cool !== undefined) u.uWinCool.value.set(cool);
  if (litRatio !== undefined) u.uLitRatio.value = litRatio;
  if (glow !== undefined) u.uGlow.value = glow;
}
