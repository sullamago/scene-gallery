import * as THREE from 'three';

/**
 * 环境系统：渐变云层天空、星点、指数雾、PMREM 环境反射贴图。
 * 灵感来自 wuli-3D 项目的 lighting.js，参数按本项目的 72m 单栋建筑尺度调整。
 */

export const ENV_PRESETS = {
  night: {
    id: 'night',
    name: '蓝调夜景',
    skyTop: 0x07122a,
    skyMid: 0x132852,
    skyHorizon: 0x274375,
    cloudColor: 0x3b5b96,
    cloudAlpha: 0.20,
    fogColor: 0x142547,
    fogDensity: 0.0016,
    hemiSky: 0x5a80c9,
    hemiGround: 0x12192b,
    hemiIntensity: 0.85,
    ambientColor: 0x4a6288,
    ambientIntensity: 1.1,
    sunColor: 0xa4c1ff,
    sunIntensity: 1.35,
    sunPos: [70, 130, 60],
    envIntensity: 0.9,
    envSphereColor: 0x274375,
    bloomStrength: 0.55,
    bloomThreshold: 0.85,
    bloomRadius: 0.6,
    exposure: 1.02,
    starsOpacity: 0.8,
    stripGlow: 1.6,
    roadGlow: 1.3,
    bgEdgeGlow: 1.1,
    treeGlow: 0.5,
  },
  sunset: {
    id: 'sunset',
    name: '黄金黄昏',
    skyTop: 0x242758,
    skyMid: 0x7a455d,
    skyHorizon: 0xf49552,
    cloudColor: 0xffb578,
    cloudAlpha: 0.30,
    fogColor: 0x6a4a5e,
    fogDensity: 0.0022,
    hemiSky: 0x9e7fd6,
    hemiGround: 0x2c2238,
    hemiIntensity: 1.1,
    ambientColor: 0x8a6a72,
    ambientIntensity: 1.2,
    sunColor: 0xff9d52,
    sunIntensity: 2.6,
    sunPos: [-90, 55, 70],
    envIntensity: 1.05,
    envSphereColor: 0xf49552,
    bloomStrength: 0.40,
    bloomThreshold: 0.88,
    bloomRadius: 0.55,
    exposure: 1.05,
    starsOpacity: 0.12,
    stripGlow: 0.9,
    roadGlow: 0.7,
    bgEdgeGlow: 0.6,
    treeGlow: 0.3,
  },
  day: {
    id: 'day',
    name: '晴朗白天',
    skyTop: 0x2f72c4,
    skyMid: 0x76b2ef,
    skyHorizon: 0xd2e7fa,
    cloudColor: 0xffffff,
    cloudAlpha: 0.38,
    fogColor: 0xa6caec,
    fogDensity: 0.0010,
    hemiSky: 0xcae2ff,
    hemiGround: 0x4a5c4b,
    hemiIntensity: 1.3,
    ambientColor: 0x9db8d8,
    ambientIntensity: 1.4,
    sunColor: 0xfff4df,
    sunIntensity: 3.0,
    sunPos: [80, 150, 70],
    envIntensity: 1.2,
    envSphereColor: 0xd2e7fa,
    bloomStrength: 0.15,
    bloomThreshold: 0.94,
    bloomRadius: 0.35,
    exposure: 1.0,
    starsOpacity: 0.0,
    stripGlow: 0.15,
    roadGlow: 0.12,
    bgEdgeGlow: 0.15,
    treeGlow: 0.15,
  },
};

const SKY_VERT = `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = `
  uniform float uTime;
  uniform vec3 uTopColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uCloudColor;
  uniform float uCloudAlpha;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float noise2(vec2 p) {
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
    for (int i = 0; i < 4; i++) {
      v += amp * noise2(p);
      p *= 2.03;
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldPos);
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
    col = mix(col, uTopColor, smoothstep(0.28, 0.95, h));

    if (dir.y > 0.02) {
      vec2 uv = dir.xz / (dir.y + 0.18) * 1.4 + vec2(uTime * 0.008, uTime * 0.003);
      float c = fbm(uv);
      float cloudMask = smoothstep(0.48, 0.78, c) * smoothstep(0.02, 0.25, dir.y) * uCloudAlpha;
      col = mix(col, uCloudColor, cloudMask);
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createEnvironment(scene, renderer, camera) {
  const first = ENV_PRESETS.night;

  // --- gradient sky dome with drifting clouds ---
  const skyUniforms = {
    uTime: { value: 0 },
    uTopColor: { value: new THREE.Color(first.skyTop) },
    uMidColor: { value: new THREE.Color(first.skyMid) },
    uHorizonColor: { value: new THREE.Color(first.skyHorizon) },
    uCloudColor: { value: new THREE.Color(first.cloudColor) },
    uCloudAlpha: { value: first.cloudAlpha },
  };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
  });
  // radius stays well inside camera.far (500). The dome follows the camera
  // every frame so its far side is never clipped into a black void.
  const SKY_RADIUS = 300;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 36, 22), skyMat);
  sky.name = 'SkyDome';
  sky.frustumCulled = false;
  scene.add(sky);

  // --- stars ---
  const starCount = 700;
  const starPos = new Float32Array(starCount * 3);
  let s = 12345;
  const rng = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < starCount; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(0.15 + rng() * 0.85);
    const r = 290;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xdbeafe, size: 1.2, transparent: true,
    opacity: first.starsOpacity, depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'NightStars';
  scene.add(stars);

  // --- exponential fog ---
  const fog = new THREE.FogExp2(first.fogColor, first.fogDensity);
  scene.fog = fog;

  // --- PMREM environment map (gives glass & metal real reflections) ---
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSphere = new THREE.Mesh(
    new THREE.SphereGeometry(50, 16, 10),
    new THREE.MeshBasicMaterial({ color: first.envSphereColor, side: THREE.BackSide })
  );
  envScene.add(envSphere);
  let envTarget = null;
  function rebuildEnvMap(preset) {
    if (envTarget) envTarget.dispose();
    envScene.background = new THREE.Color(preset.skyMid).lerp(new THREE.Color(preset.skyHorizon), 0.35);
    envSphere.material.color.setHex(preset.envSphereColor);
    envTarget = pmrem.fromScene(envScene, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = preset.envIntensity;
  }

  // --- lights ---
  const ambient = new THREE.AmbientLight(first.ambientColor, first.ambientIntensity);
  scene.add(ambient);
  const hemi = new THREE.HemisphereLight(first.hemiSky, first.hemiGround, first.hemiIntensity);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(first.sunColor, first.sunIntensity);
  sun.position.set(...first.sunPos);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -80;
  sun.shadow.camera.right = 80;
  sun.shadow.camera.top = 100;
  sun.shadow.camera.bottom = -30;
  sun.shadow.camera.far = 340;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;
  scene.add(sun);

  // materials whose emissive intensity follows the preset
  const glowRegistry = { strip: [], road: [], bgEdge: [], tree: [] };

  function registerMaterials({ stripMat, roadMat, edgeLineMat, bgEdgeMat, treeMat }) {
    if (stripMat) glowRegistry.strip.push(stripMat);
    if (roadMat) glowRegistry.road.push(roadMat);
    if (edgeLineMat) glowRegistry.bgEdge.push(edgeLineMat);
    if (bgEdgeMat) glowRegistry.bgEdge.push(bgEdgeMat);
    if (treeMat) glowRegistry.tree.push(treeMat);
  }

  function applyPreset(key, rendererRef, bloomPass) {
    const p = ENV_PRESETS[key] || ENV_PRESETS.night;

    skyUniforms.uTopColor.value.setHex(p.skyTop);
    skyUniforms.uMidColor.value.setHex(p.skyMid);
    skyUniforms.uHorizonColor.value.setHex(p.skyHorizon);
    skyUniforms.uCloudColor.value.setHex(p.cloudColor);
    skyUniforms.uCloudAlpha.value = p.cloudAlpha;

    fog.color.setHex(p.fogColor);
    fog.density = p.fogDensity;

    ambient.color.setHex(p.ambientColor);
    ambient.intensity = p.ambientIntensity;
    hemi.color.setHex(p.hemiSky);
    hemi.groundColor.setHex(p.hemiGround);
    hemi.intensity = p.hemiIntensity;
    sun.color.setHex(p.sunColor);
    sun.intensity = p.sunIntensity;
    sun.position.set(...p.sunPos);

    rebuildEnvMap(p);

    starMat.opacity = p.starsOpacity;
    stars.visible = p.starsOpacity > 0.01;

    for (const m of glowRegistry.strip) m.emissiveIntensity = p.stripGlow;
    for (const m of glowRegistry.road) m.emissiveIntensity = p.roadGlow;
    for (const m of glowRegistry.bgEdge) {
      if ('emissiveIntensity' in m) m.emissiveIntensity = p.bgEdgeGlow;
      else m.opacity = Math.min(0.8, p.bgEdgeGlow * 0.5);
    }
    for (const m of glowRegistry.tree) m.emissiveIntensity = p.treeGlow;

    if (rendererRef) {
      rendererRef.toneMappingExposure = p.exposure;
      rendererRef.shadowMap.needsUpdate = true;
    }
    if (bloomPass) {
      bloomPass.strength = p.bloomStrength;
      bloomPass.threshold = p.bloomThreshold;
      bloomPass.radius = p.bloomRadius;
    }
  }

  rebuildEnvMap(first);

  return {
    sun,
    ambient,
    hemi,
    registerMaterials,
    applyPreset,
    update(elapsed, activeCamera) {
      skyUniforms.uTime.value = elapsed;
      // sky & stars ride with the camera -> constant distance, never clipped
      if (activeCamera) {
        sky.position.copy(activeCamera.position);
        stars.position.copy(activeCamera.position);
      }
      if (stars.visible) stars.rotation.y = elapsed * 0.003;
    },
  };
}
