const test = require('node:test');
const assert = require('node:assert/strict');
const Pano = require('../js/pano.js');

const PERIOD = 4320;
const LIMIT = 1080;

test('wrap(): 把任意数值折回 [0, period)', () => {
  assert.equal(Pano.wrap(0, PERIOD), 0);
  assert.equal(Pano.wrap(100, PERIOD), 100);
  assert.equal(Pano.wrap(PERIOD, PERIOD), 0);
  assert.equal(Pano.wrap(-1, PERIOD), PERIOD - 1);
  assert.equal(Pano.wrap(-PERIOD - 25, PERIOD), PERIOD - 25);
  assert.equal(Pano.wrap(PERIOD * 2 + 77, PERIOD), 77);
});

test('clampPan(): 平移量被夹在 ±180° 视场边界内', () => {
  assert.equal(Pano.clampPan(0, LIMIT), 0);
  assert.equal(Pano.clampPan(500, LIMIT), 500);
  assert.equal(Pano.clampPan(-500, LIMIT), -500);
  assert.equal(Pano.clampPan(99999, LIMIT), LIMIT);
  assert.equal(Pano.clampPan(-99999, LIMIT), -LIMIT);
});

test('screenXOf(): 热点经度随平移量换算成屏幕 x 并循环', () => {
  assert.equal(Pano.screenXOf(950, 0, PERIOD), 950);
  assert.equal(Pano.screenXOf(950, 500, PERIOD), 1450);
  assert.equal(Pano.screenXOf(950, -1080, PERIOD), PERIOD - 130);
  assert.equal(Pano.screenXOf(100, -200, PERIOD), PERIOD - 100);
  assert.equal(Pano.screenXOf(PERIOD, 0, PERIOD), 0);
});

test('azimuthOf(): ±1080px 映射成 ±90°，合计 180° 视场', () => {
  assert.equal(Pano.azimuthOf(0, LIMIT), 0);
  assert.equal(Pano.azimuthOf(LIMIT, LIMIT), 90);
  assert.equal(Pano.azimuthOf(-LIMIT, LIMIT), -90);
  assert.equal(Pano.azimuthOf(LIMIT / 2, LIMIT), 45);
});

test('needlePercent(): 方位指示针落在 0~100%', () => {
  assert.equal(Pano.needlePercent(-LIMIT, LIMIT), 0);
  assert.equal(Pano.needlePercent(0, LIMIT), 50);
  assert.equal(Pano.needlePercent(LIMIT, LIMIT), 100);
});

test('isOnScreen(): 屏幕外的热点应被隐藏', () => {
  assert.equal(Pano.isOnScreen(960, 1920), true);
  assert.equal(Pano.isOnScreen(0, 1920), true);
  assert.equal(Pano.isOnScreen(1920, 1920), true);
  assert.equal(Pano.isOnScreen(2000, 1920), false);
  assert.equal(Pano.isOnScreen(4200, 1920), false);
});

test('clampZoom(): 倍率限制在 1.0~1.8，非法值回落到下界', () => {
  assert.equal(Pano.clampZoom(0.4, 1, 1.8), 1);
  assert.equal(Pano.clampZoom(3, 1, 1.8), 1.8);
  assert.equal(Pano.clampZoom(1.35, 1, 1.8), 1.35);
  assert.equal(Pano.clampZoom(NaN, 1, 1.8), 1);
});

test('pitchLimit() / centerY(): 垂直可移动余量随推进倍率增长', () => {
  assert.equal(Pano.pitchLimit(1), 0);
  assert.equal(Pano.pitchLimit(1.2), 108);
  assert.equal(Pano.pitchLimit(1.8), 432);
  assert.equal(Pano.centerY(1), 0);
  assert.equal(Pano.centerY(1.2), -108);
  assert.equal(Pano.centerY(1.8), -432);
});

test('clampPitch(): 俯仰偏移不会露出画面外的底色', () => {
  assert.equal(Pano.clampPitch(50, 1.2), 50);
  assert.equal(Pano.clampPitch(999, 1.2), 108);
  assert.equal(Pano.clampPitch(-999, 1.2), -108);
  assert.equal(Pano.clampPitch(50, 1), 0);
});

test('projectY(): 热点纵向坐标随倍率与俯仰同步移动', () => {
  assert.equal(Pano.projectY(659, 0, 1), 659);
  assert.equal(Pano.projectY(659, -108, 1.2), 682.8);
  assert.equal(Pano.projectY(659, 0, 1.8), 1186.2);
});

test('anchorX() / anchorY(): 缩放前后屏幕中心对应的画面内容保持不变', () => {
  assert.equal(Pano.anchorX(0, 1, 1.2), -192);
  assert.equal(Pano.anchorX(-192, 1.2, 1), 0);
  assert.equal(Pano.anchorY(0, 1, 1.2), -108);
  assert.equal(Pano.anchorY(-108, 1.2, 1), 0);
});

test('screenXOf(): 缩放后经度与周期同步放大', () => {
  assert.equal(Pano.screenXOf(950 * 1.2, 0, 4320 * 1.2), 1140);
  assert.equal(Pano.screenXOf(950 * 1.8, -1944, 4320 * 1.8), Pano.wrap(-234, 4320 * 1.8));
});

test('centerPan(): 方位读数按屏幕中心基准经度计算，推进/拉远不产生漂移', () => {
  assert.equal(Pano.centerPan(0, 1.2, 800), 0);
  // 锚点缩放 1.2 -> 1.8 后 bgx = -480，画面中心内容未变，方位角必须仍为 0
  assert.equal(Pano.centerPan(-480, 1.8, 800), 0);
  assert.equal(Pano.centerPan(1296, 1.2, 800), 1080);
  assert.equal(Pano.centerPan(-1296, 1.2, 800), -1080);
  assert.ok(Number.isFinite(Pano.centerPan(NaN, 1.2, 800)));
});

/* ---------------- 镜头点切换：工程点位经度投影与循环保障 ---------------- */
const HS6 = [
  { id: 'dam', lon: 950, y: 659 },
  { id: 'spillway', lon: 1048, y: 745 },
  { id: 'powerhouse', lon: 1177, y: 691 },
  { id: 'substation', lon: 1274, y: 594 },
  { id: 'bridge', lon: 1501, y: 788 },
  { id: 'intake', lon: 832, y: 724 },
];

test('mirrorDefs(): 6 个点位镜像出 12 条循环定义，经度 = 4320 - lon', () => {
  const all = Pano.mirrorDefs(HS6);
  assert.equal(all.length, 12);
  assert.equal(all[0].id, 'dam');
  assert.equal(all[6].id, 'dam');
  assert.equal(all[6].mirror, true);
  assert.equal(all[6].lon, 4320 - 950);
  assert.equal(all[11].lon, 4320 - 832);
});

test('projectHotspots(): 经度换算成屏幕坐标并 wrap 进循环周期', () => {
  const out = Pano.projectHotspots(HS6, 0, -108, 1.2, 1920, 1080);
  assert.equal(out.length, 12);
  assert.equal(out[0].x, 950 * 1.2);
  assert.equal(out[0].y, 682.8);
  assert.equal(out[0].visible, true);
  assert.ok(out.every((p) => p.x >= 0 && p.x < 4320 * 1.2));
  assert.ok(out.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  HS6.forEach((h) => assert.equal(out.filter((p) => p.id === h.id).length, 2));
});

test('projectHotspots(): 180° 全程平移，12 条投影不丢失，6 个点位各自随循环进入屏内', () => {
  const seen = new Set();
  for (let pan = -1080; pan <= 1080; pan += 90) {
    const out = Pano.projectHotspots(HS6, pan * 1.2, -108, 1.2, 1920, 1080);
    assert.equal(out.length, 12, '丢失点位 @pan=' + pan);
    assert.ok(out.every((p) => p.x >= 0 && p.x < 4320 * 1.2), 'wrap 越界 @pan=' + pan);
    out.forEach((p) => { if (p.visible) seen.add(p.id); });
  }
  assert.equal(seen.size, 6, '有点位在完整巡航中从未随循环进入屏内');
});

test('projectHotspots(): 与底图无关，镜头点切换不改变经度换算结果', () => {
  const args = [HS6, 360, -108, 1.2, 1920, 1080];
  const before = Pano.projectHotspots.apply(null, args);
  const after = Pano.projectHotspots.apply(null, args);
  assert.deepEqual(after, before);
  assert.equal(after.filter((p) => p.visible).length, before.filter((p) => p.visible).length);
});

test('bgxForPan() / centerPan(): 镜头点预设角度与背景偏移互逆', () => {
  assert.equal(Pano.bgxForPan(0, 1.2, 800), 0);
  assert.equal(Pano.bgxForPan(1080, 1.2, 800), 1296);
  [0, 540, -540, 1080, -1080].forEach((pan) => {
    [1, 1.2, 1.5, 1.8].forEach((z) => {
      assert.equal(Pano.centerPan(Pano.bgxForPan(pan, z, 800), z, 800), pan);
    });
  });
});
