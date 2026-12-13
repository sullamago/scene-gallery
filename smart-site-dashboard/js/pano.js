/* ============================================================
   全景坐标换算（纯函数，无 DOM / 无第三方依赖）
   等距柱状全景循环带按 background-position-x 平移，
   热点用同一套坐标随画面移动，保证"贴在工程上"。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Pano = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 把任意平移量折回一个循环周期内，保证 repeat-x 时坐标连续
  function wrap(v, period) {
    const p = Number(period) > 0 ? Number(period) : 1;
    const x = Number(v);
    if (!Number.isFinite(x)) return 0;
    return ((x % p) + p) % p;
  }

  // 180° 视场：平移量限制在 ±limit（合计 2*limit = 180° 画幅）
  function clampPan(v, limit) {
    const raw = Math.abs(Number(limit));
    const bound = Number.isFinite(raw) ? raw : 1;
    const x = Number(v);
    if (!Number.isFinite(x)) return 0;
    return Math.max(-bound, Math.min(bound, x));
  }

  // 热点经度 + 当前平移量 => 该热点在屏幕上的 x 坐标（周期内循环）
  function screenXOf(lon, pan, period) {
    return wrap(Number(lon) + Number(pan), period);
  }

  // 平移量 => 方位角（度），±limit 对应 ±90°
  function azimuthOf(pan, limit) {
    const l = Math.abs(Number(limit)) || 1;
    const deg = clampPan(pan, l) / l * 90;
    return Math.round(deg * 10) / 10;
  }

  // 方位指示针在 180° 刻度条上的位置（0~100%）
  function needlePercent(pan, limit) {
    const l = Math.abs(Number(limit)) || 1;
    const pct = (clampPan(pan, l) + l) / (2 * l) * 100;
    return Math.round(pct * 100) / 100;
  }

  function isOnScreen(x, screenW) {
    const n = Number(x);
    return Number.isFinite(n) && n >= 0 && n <= Number(screenW);
  }

  /* ---------------- 镜头：推进 / 拉远 / 俯仰 ----------------
     基准周期 4320×1080（CSS px），zoom 后显示尺寸 = 基准 × zoom。
     源图按 2× 分辨率生成，zoom 上限 1.8 时浏览器仍在做缩小采样，不会糊。 */
  const BASE_W = 4320;
  const BASE_H = 1080;
  const SCREEN_H = 1080;
  const SCREEN_W = 1920;

  function clampZoom(z, min, max) {
    const lo = Number(min) || 1;
    const hi = Number(max) || lo;
    const v = Number(z);
    if (!Number.isFinite(v)) return lo;
    return Math.round(Math.max(lo, Math.min(hi, v)) * 1000) / 1000;
  }

  // 缩放后图片比屏幕高出的部分，一半就是上下各能移动的余量
  function pitchLimit(z) {
    return Math.max(0, (BASE_H * clampZoom(z, 1, 1.8) - SCREEN_H) / 2);
  }

  function centerY(z) {
    return (SCREEN_H - BASE_H * clampZoom(z, 1, 1.8)) / 2;
  }

  function clampPitch(py, z) {
    return clampPan(py, pitchLimit(z));
  }

  function projectY(y, bgy, z) {
    const v = Number(y) * clampZoom(z, 1, 1.8) + Number(bgy);
    return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
  }

  // 保持屏幕中心(960, 540)对应的画面内容不变，求新倍率下的背景偏移
  function anchorX(bgx, z, z2) {
    const ratio = clampZoom(z2, 1, 1.8) / clampZoom(z, 1, 1.8);
    return Math.round((SCREEN_W / 2 - (SCREEN_W / 2 - Number(bgx)) * ratio) * 100) / 100;
  }

  function anchorY(bgy, z, z2) {
    const ratio = clampZoom(z2, 1, 1.8) / clampZoom(z, 1, 1.8);
    return Math.round((SCREEN_H / 2 - (SCREEN_H / 2 - Number(bgy)) * ratio) * 100) / 100;
  }

  // 屏幕中心对应的基准经度平移量。锚点缩放会补偿 bgx 以保持中心内容不变，
  // 所以方位角必须按「中心经度」计算，否则推进/拉远时读数会凭空漂移。
  function centerPan(bgx, z, refCenter) {
    const zoom = clampZoom(z, 1, 1.8);
    const x = Number(bgx);
    const ref = Number(refCenter);
    if (!Number.isFinite(x) || !Number.isFinite(ref)) return 0;
    const centerLon = (SCREEN_W / 2 - x) / zoom;
    return Math.round((ref - centerLon) * 100) / 100;
  }

  // 镜头点预设方位角（基准 px）反算 background-position-x，与 centerPan 互逆
  function bgxForPan(pan, z, refCenter) {
    const zoom = clampZoom(z, 1, 1.8);
    const v = SCREEN_W / 2 - (Number(refCenter) - Number(pan)) * zoom;
    return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
  }

  /* ---------------- 工程点位：经度 -> 屏幕坐标 + 镜像循环 ----------------
     6 个点位各生成一个镜像副本（经度 4320 - lon），随 repeat-x 循环带一起平移，
     保证 ±90° 漫游时点位始终出现。本函数是纯计算，不含任何底图信息：
     切换镜头点只需换背景图，再重新调用即可，经度换算与循环不会丢失。 */
  function mirrorDefs(defs) {
    const src = Array.isArray(defs) ? defs : [];
    return src.concat(src.map((d) => Object.assign({}, d, {
      lon: BASE_W - Number(d.lon),
      mirror: true
    })));
  }

  function projectHotspots(defs, bgx, bgy, zoom, screenW, screenH) {
    const z = clampZoom(zoom, 1, 1.8);
    const period = BASE_W * z;
    return mirrorDefs(defs).map((d) => {
      const x = screenXOf(Number(d.lon) * z, bgx, period);
      const y = projectY(d.y, bgy, z);
      return {
        id: d.id,
        lon: Number(d.lon),
        mirror: !!d.mirror,
        x: x,
        y: y,
        visible: isOnScreen(x, screenW) && isOnScreen(y, screenH)
      };
    });
  }

  return {
    wrap, clampPan, screenXOf, azimuthOf, needlePercent, isOnScreen,
    clampZoom, pitchLimit, centerY, clampPitch, projectY, anchorX, anchorY,
    centerPan, bgxForPan, mirrorDefs, projectHotspots
  };
});
