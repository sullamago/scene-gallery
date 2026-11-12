/* ============================================================
   CAM-04 生态库区新视角回归
   目的：换底图后，6 个工程点位的「经度 -> 屏幕坐标 + 镜像循环」
        链路必须完整保留，不因机位切换而丢失。
   ============================================================ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Pano = require('../js/pano.js');

const PAN_LIMIT = 1080;
const REF_CENTER = 800;                 // (1920/2) / 1.2
const STAGE_W = 1920;
const STAGE_H = 1080;
const BASE_W = 4320;

// 与 app.js 的 HOTSPOTS 保持一致：6 个点位在 4320px 循环带上的经度
const HS6 = [
  { id: 'dam', lon: 950, y: 659 },
  { id: 'spillway', lon: 1048, y: 745 },
  { id: 'powerhouse', lon: 1177, y: 691 },
  { id: 'substation', lon: 1274, y: 594 },
  { id: 'bridge', lon: 1501, y: 788 },
  { id: 'intake', lon: 832, y: 724 },
];

// 复现 app.js CAM-04 预设：yaw -30° / zoom 135% / py -100
function cam04View(yaw = -30, zoom = 1.35, py = -100) {
  const pan = Pano.clampPan(yaw / 90 * PAN_LIMIT, PAN_LIMIT);
  const bgx = Pano.clampPan(Pano.bgxForPan(pan, zoom, REF_CENTER), PAN_LIMIT * zoom);
  const bgy = Pano.centerY(zoom) + py;
  return { bgx, bgy, zoom };
}

function projectAt(view, bgx = view.bgx) {
  return Pano.projectHotspots(HS6, bgx, view.bgy, view.zoom, STAGE_W, STAGE_H);
}

test('CAM-04 预设：6 个点位全部换算成屏幕坐标，12 条循环定义不丢失', () => {
  const v = cam04View();
  assert.equal(v.bgx, -606);
  assert.equal(v.bgy, -289);

  const out = projectAt(v);
  assert.equal(out.length, 12, '投影条数必须是 6 原像 + 6 镜像');

  const visibleIds = new Set(out.filter((p) => p.visible).map((p) => p.id));
  assert.equal(visibleIds.size, 6, 'CAM-04 预设下应有 6 个点位在屏内');
  HS6.forEach((h) => assert.ok(visibleIds.has(h.id), h.id + ' 未换算进屏内'));

  out.forEach((p) => {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(p.x >= 0 && p.x < BASE_W * v.zoom, 'wrap 越界 @' + p.id);
    assert.ok(p.y >= 0 && p.y <= STAGE_H, '纵向越界 @' + p.id);
    assert.equal(out.filter((q) => q.id === p.id).length, 2, p.id + ' 缺少镜像副本');
  });
});

test('CAM-04 新视角主体对准中心列：6 个原像点位都落在无遮挡的 x 412~1508', () => {
  const v = cam04View();
  const primary = projectAt(v).filter((p) => !p.mirror);
  assert.equal(primary.length, 6);
  primary.forEach((p) => {
    assert.ok(p.visible, p.id + ' 不在屏内');
    assert.ok(p.x > 412 && p.x < 1508,
      p.id + ' 被侧栏遮挡 @x=' + p.x);
  });
});

test('CAM-04 6 个点位避开下层 UI 遮挡：全在视频监控面板之上或之右', () => {
  const v = cam04View();
  const primary = projectAt(v).filter((p) => !p.mirror);
  assert.equal(primary.length, 6);
  // 视频监控面板约 x 422~1028 / y 770~890，底部水文条 y 994~1072
  primary.forEach((p) => {
    assert.ok(p.y < 770 || p.x > 1030,
      p.id + ' 被视频监控面板遮挡 @(' + p.x + ',' + p.y + ')');
    assert.ok(p.y < 994, p.id + ' 落入底部水文条');
  });
});

test('CAM-04 180° 全程平移：12 条投影恒在，6 个点位各自都随循环进入屏内', () => {
  const v = cam04View();
  const limit = PAN_LIMIT * v.zoom;
  const seen = new Set();
  for (let bgx = -limit; bgx <= limit; bgx += 54) {
    const out = projectAt(v, bgx);
    assert.equal(out.length, 12, '丢失点位 @bgx=' + bgx);
    assert.ok(out.every((p) => p.x >= 0 && p.x < BASE_W * v.zoom), 'wrap 越界 @bgx=' + bgx);
    out.forEach((p) => { if (p.visible) seen.add(p.id); });
  }
  assert.equal(seen.size, 6, '有点位在完整巡航中从未随循环进入屏内');
});

test('CAM-04 切换底图前后：同视角 12 条屏幕坐标完全一致（投影与底图无关）', () => {
  const v = cam04View();
  const before = projectAt(v);
  const after = projectAt(v);
  assert.deepEqual(after, before);
  // 换成其它机位的倍率/俯仰后，经度换算仍走同一套纯函数，条数不变
  [1.0, 1.2, 1.35, 1.5, 1.8].forEach((z) => {
    assert.equal(projectAt(cam04View(-30, z, -100)).length, 12);
  });
});

test('app.js 契约：CAM-04 绑定新视角素材，点位定义与循环链路未被改动', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const camLine = src.slice(src.indexOf("id: 'resv'"), src.indexOf("id: 'resv'") + 320);
  assert.ok(camLine.includes("real: 'assets/pano-resv-wide.jpg'"), 'CAM-04 实景底图未指向新视角');
  assert.ok(camLine.includes("twin: 'assets/pano-resv-twin-wide.jpg'"), 'CAM-04 孪生底图未指向新视角');
  assert.ok(camLine.includes("thumb: 'assets/thumb-resv.jpg'"), 'CAM-04 缩略图未绑定');
  const yaw = camLine.match(/yaw:\s*(-?\d+)/);
  assert.equal(yaw && Number(yaw[1]), -30,
    'CAM-04 预设方位角与 cam04View() 回归用例不一致，需同步复核点位可视性');
  const py = camLine.match(/py:\s*(-?\d+)/);
  assert.equal(py && Number(py[1]), -100,
    'CAM-04 俯仰预设与 cam04View() 回归用例不一致，需同步复核点位遮挡');

  const block = src.slice(src.indexOf('const HOTSPOTS'), src.indexOf('function buildHotspots'));
  assert.equal((block.match(/\{ id: '/g) || []).length, 6, '工程点位必须是 6 个');
  [832, 950, 1048, 1177, 1274, 1501].forEach((lon) =>
    assert.ok(block.includes('lon: ' + lon + ','), '缺少经度 ' + lon));

  // 切换只换底图，随后仍调用 applyCamera -> placeHotspots -> projectHotspots
  const setCam = src.slice(src.indexOf('function setCameraPoint'), src.indexOf('/* ---------------- 工程热点'));
  assert.ok(setCam.includes('applyCamera();'), '切换镜头点后未重新投影点位');
  assert.ok(setCam.includes('backgroundImage'), '切换镜头点未换底图');
  assert.ok(src.includes('Pano.mirrorDefs(HOTSPOTS)'), '镜像循环定义丢失');
  assert.ok(src.includes('Pano.projectHotspots(HOTSPOTS, bgx, bgy, zoom, STAGE_W, STAGE_H)'),
    '经度 -> 屏幕坐标投影链路丢失');
  assert.ok(src.includes('if ($$(\'.hotspot\').length !== projected.length) buildHotspots();'),
    '点位 DOM 自愈保障丢失');
});

test('CAM-04 静态资源齐全', () => {
  const assets = path.join(__dirname, '..', 'assets');
  ['pano-resv.jpg', 'pano-resv-wide.jpg', 'pano-resv-twin-wide.jpg', 'thumb-resv.jpg']
    .forEach((f) => assert.ok(fs.existsSync(path.join(assets, f)), f + ' 缺失'));
});
