// 实例化草片样板（Poly Haven weed_plant_02 CC0 alpha 贴图）
// 交叉面片 + InstancedMesh：几千株只占 1 个 draw call，是照片级植被的标准做法。
import * as THREE from 'three';

// 3 个交叉竖直面片，底部在 y=0、顶部在 y=1（实例再缩放）
function makeCrossGeometry() {
  const geos = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.PlaneGeometry(1, 1);
    g.translate(0, 0.5, 0);          // 底边贴地
    g.rotateY((i * Math.PI) / 3);    // 三片交叉 60°
    geos.push(g);
  }
  // 合并成一个 geometry（避免多 draw call）
  const positions = [], uvs = [], indices = [];
  let vOff = 0;
  for (const g of geos) {
    const p = g.attributes.position, u = g.attributes.uv, idx = g.index;
    for (let j = 0; j < p.count; j++) {
      positions.push(p.getX(j), p.getY(j), p.getZ(j));
      uvs.push(u.getX(j), u.getY(j));
    }
    for (let j = 0; j < idx.count; j++) indices.push(idx.getX(j) + vOff);
    vOff += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(indices);
  out.computeVertexNormals();
  return out;
}

/**
 * 在指定区域撒实例化草片。
 * @param {object} opts { count, bounds:{x0,x1,z0,z1}, heightAt, minH, maxH, minSlope, tex, scale }
 */
export function buildFoliagePatch({ count, bounds, heightAt, minH, maxH, tex, scale = 1 }) {
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.45,                 // 硬边裁剪，避免透明排序问题
    side: THREE.DoubleSide,
    roughness: 0.95,
    metalness: 0.0,
    depthWrite: true
  });
  const mesh = new THREE.InstancedMesh(makeCrossGeometry(), mat, count);
  mesh.name = 'FoliagePatch';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  let placed = 0, tries = 0;
  while (placed < count && tries < count * 20) {
    tries++;
    const x = bounds.x0 + Math.random() * (bounds.x1 - bounds.x0);
    const z = bounds.z0 + Math.random() * (bounds.z1 - bounds.z0);
    const h = heightAt(x, z);
    if (h < minH || h > maxH) continue;             // 避开水面/极高陡崖
    const s = scale * (0.7 + Math.random() * 0.9);
    dummy.position.set(x, h - 2, z);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.set(s * (0.8 + Math.random() * 0.4), s * (0.9 + Math.random() * 0.8), s);
    dummy.updateMatrix();
    mesh.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  console.log(`[foliage] placed ${placed}/${count} grass instances`);
  return mesh;
}
