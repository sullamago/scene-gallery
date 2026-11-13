/* ============================================================
   运行时：模拟数据驱动 + 大屏交互（无第三方依赖）
   依赖：js/sim.js (Sim)、js/charts.js (Charts)、js/pano.js (Pano)
   ============================================================ */
(function () {
  'use strict';

  const Sim = window.Sim;
  const Charts = window.Charts;
  const Pano = window.Pano;
  const Immersive = window.Immersive;
  const fmt = Sim.formatNum;
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  const STAGE_W = 1920;
  const STAGE_H = 1080;
  // 开场动画遮罩存在期间画面被完全遮住：跳过重复渲染与自动巡航，
  // 把算力让给视频解码，避免开场卡顿。首轮 init 渲染不受影响；
  // 遮罩节点被 intro.js 移除后，下一个 tick 自然恢复刷新。
  const introPlaying = () => !!document.getElementById('introOverlay');
  let firstRenderDone = false;
  // 4320×1080 基准循环带（源图 8640×2160，2× 分辨率）
  const BASE_W = 4320;
  const BASE_H = 1080;
  const PAN_LIMIT = 1080;                 // 基准 ±1080px = ±90°（合计 180°）
  const ZOOM_MIN = 1.0;
  const ZOOM_MAX = 1.8;
  const ZOOM_DEFAULT = 1.2;               // 默认轻微推进，天然留出上下俯仰余量
  const ZOOM_STEP = 1.12;
  const DRAG_GAIN = 1.5;                  // 拖拽增益
  const PITCH_GAIN = 1.2;                 // 纵向拖拽增益
  const PITCH_FOV = 12;                   // 俯仰视场 ±12°，仅用于 HUD 角度换算
  const REF_CENTER = (STAGE_W / 2) / ZOOM_DEFAULT;  // 默认视角屏幕中心的基准经度 800
  const CENTER_LEFT = 24 + 372 + 16;      // 412
  const CENTER_TOP = 100;
  const RISK_COLORS = ['#22d39a', '#ffb648', '#ff5f6d'];

  // 镜头点预设：每个机位绑定实景/孪生两张循环带、缩略图与视角参数。
  // 切换只换底图，工程点位仍走同一套「经度 -> 屏幕坐标 + 镜像循环」。
  const CAM_POINTS = [
    { id: 'hub', code: 'CAM-01', name: '库区全景', thumb: 'assets/thumb-hub.jpg',
      real: 'assets/pano-real-wide.jpg', twin: 'assets/pano-twin-wide.jpg', yaw: 0, zoom: 1.2, py: 0 },
    { id: 'dam', code: 'CAM-02', name: '坝前枢纽', thumb: 'assets/thumb-dam.jpg',
      real: 'assets/pano-dam-wide.jpg', twin: 'assets/pano-dam-twin-wide.jpg', yaw: 0, zoom: 1.2, py: 0 },
    { id: 'crest', code: 'CAM-03', name: '坝顶缆机', thumb: 'assets/thumb-crest.jpg',
      real: 'assets/pano-dam-wide.jpg', twin: 'assets/pano-dam-twin-wide.jpg', yaw: -20, zoom: 1.45, py: -40 },
    // CAM-04 用独立的新生态库区视角。yaw -30° 让坝体/厂房正对中心列（点位 x 517~1420），
    // py -100（俯 6°）把 6 个点位抬到视频监控面板上方，避免被下层 UI 遮住；经度定义不变。
    { id: 'resv', code: 'CAM-04', name: '生态库区', thumb: 'assets/thumb-resv.jpg',
      real: 'assets/pano-resv-wide.jpg', twin: 'assets/pano-resv-twin-wide.jpg', yaw: -30, zoom: 1.35, py: -100 },
  ];

  const engine = Sim.createEngine({ seed: 20261110, startTime: new Date() });
  let snapshot = engine.snapshot();
  let scale = 1;
  let paused = false;
  let cruise = true;
  let twin = false;
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartBgx = 0;
  let dragStartPy = 0;
  let zoom = ZOOM_DEFAULT;
  let bgx = 0;                            // background-position-x（CSS px，缩放后坐标）
  let py = 0;                             // 相对垂直居中的俯仰偏移（CSS px）
  let cruiseDir = 1;
  let lastFrameAt = 0;
  let lastDragAt = -Infinity;
  let activeHotspot = null;
  let activeCam = 'hub';
  let lastAlertSig = '';
  let immersive = { active: false };

  /* ---------------- 舞台缩放 ---------------- */
  function fitStage() {
    scale = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);
    $('stage').style.transform = 'translate(-50%,-50%) scale(' + scale + ')';
  }

  /* ---------------- 数据绑定 ---------------- */
  const textBindings = {
    'v-weatherText': (s) => s.weather.text,
    'v-weatherTemp': (s) => s.weather.temp.toFixed(1) + '℃ · ' + s.weather.wind,
    'v-date': (s) => s.dateLabel + ' ' + s.weekday,
    'v-clock': (s) => s.clockTime,
    'v-waterQuality': (s) => s.env.waterQuality,
    'v-windDir': (s) => s.env.windDir,
    'hcTime': (s) => s.clockTime,
  };
  const numBindings = {
    'v-contract': [(s) => s.kpi.contract, 2],
    'v-investment': [(s) => s.kpi.investment, 2],
    'v-safeDays': [(s) => s.kpi.safeDays, 0],
    'v-pourTotal': [(s) => s.kpi.pourTotal, 1],
    'v-elapsed': [(s) => s.kpi.elapsedDays, 0],
    'v-duration': [(s) => s.kpi.durationDays, 0],
    'v-pourToday': [(s) => s.kpi.pourToday, 2],
    'v-onSite': [(s) => s.personnel.onSite, 0],
    'v-registered': [(s) => s.personnel.registered, 0],
    'v-attendance': [(s) => s.personnel.attendanceRate, 1],
    'v-teams': [(s) => s.personnel.teams, 0],
    'v-eqTotal': [(s) => s.equipment.total, 0],
    'v-eqOnline': [(s) => s.equipment.online, 0],
    'v-eqOnline2': [(s) => s.equipment.online, 0],
    'v-eqIdle': [(s) => s.equipment.idle, 0],
    'v-eqAlarm': [(s) => s.equipment.alarm, 0],
    'v-util': [(s) => s.equipment.utilization, 1],
    'v-todayChecks': [(s) => s.safety.todayChecks, 0],
    'v-hiddenDangers': [(s) => s.safety.hiddenDangers, 0],
    'v-rectRate': [(s) => s.safety.rectificationRate, 1],
    'v-windSpeed': [(s) => s.env.windSpeed, 1],
    'v-strength': [(s) => s.quality.concreteStrength, 1],
    'v-concTemp': [(s) => s.quality.temp, 1],
    'v-batches': [(s) => s.quality.batches, 0],
    'v-level': [(s) => s.hydro.level, 2],
    'v-inflow': [(s) => s.hydro.inflow, 0],
    'v-outflow': [(s) => s.hydro.outflow, 0],
    'v-storage': [(s) => s.hydro.storage, 2],
    'v-damElevation': [(s) => s.hydro.damElevation, 1],
  };

  // 数值缓动：让刷新不只是"跳数字"，而是平滑滚动
  function setNum(id, value, digits) {
    const el = $(id);
    if (!el) return;
    const to = Number(value);
    const from = el._v === undefined ? to : el._v;
    el._v = to;
    cancelAnimationFrame(el._raf);
    if (Math.abs(to - from) < 0.0001) { el.textContent = fmt(to, digits); return; }
    const t0 = performance.now();
    function step(t) {
      // 双面夹逼：某些环境（无头浏览器虚拟时钟）下 rAF 时间戳可能早于 t0，
      // 若不夹下界会外推出离谱数值。
      const p = Math.max(0, Math.min(1, (t - t0) / 620));
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(from + (to - from) * e, digits);
      if (p < 1) el._raf = requestAnimationFrame(step);
    }
    el._raf = requestAnimationFrame(step);
  }

  function flash(id) {
    const el = $(id);
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  /* ---------------- 图表 ---------------- */
  function sizeOf(id) {
    const el = $(id);
    return { w: Math.max(80, Math.round(el.clientWidth)), h: Math.max(24, Math.round(el.clientHeight)) };
  }
  function line(id, values, color) {
    const s = sizeOf(id);
    $(id).innerHTML = Charts.lineChart({ values: values, width: s.w, height: s.h, color: color, grid: 3 });
  }
  function bars(id, opts) {
    const s = sizeOf(id);
    $(id).innerHTML = Charts.barChart(Object.assign({ width: s.w, height: s.h, color: '#00d4ff' }, opts));
  }

  function renderCharts(s) {
    $('c-progressRing').innerHTML = Charts.ring({
      value: s.kpi.progress, max: 100, size: 106, thickness: 9,
      color: '#00d4ff', label: '形象进度', unit: '%'
    });
    $('c-rectRing').innerHTML = Charts.ring({
      value: s.safety.rectificationRate, max: 100, size: 76, thickness: 8,
      color: '#22d39a', label: '整改率', unit: '%'
    });
    const riskSegs = s.safety.levelCounts.map((it, i) => ({ name: it.name, value: it.value, color: RISK_COLORS[i] }));
    const riskTotal = riskSegs.reduce((a, b) => a + b.value, 0);
    $('c-riskDonut').innerHTML = Charts.donut({
      segments: riskSegs, size: 56, thickness: 8, centerLabel: '隐患', centerValue: String(riskTotal)
    });
    $('c-passRing').innerHTML = Charts.ring({
      value: s.quality.passRate, max: 100, size: 76, thickness: 8,
      color: '#00d4ff', label: '合格率', unit: '%'
    });

    line('c-hourly', s.personnel.hourly, '#00d4ff');
    line('c-pm25', s.env.pm25Trend, '#22d39a');
    bars('c-weekly', {
      values: s.safety.weekly, labels: ['6日', '7日', '8日', '9日', '10日', '11日', '12日'],
      color: '#ffb648', max: 25
    });
    bars('c-pourTrend', { values: s.quality.pourTrend, labels: [], color: '#00d4ff', max: 20 });
    bars('c-monthly', {
      values: s.progress.monthly.map((m) => m.actual),
      secondaryValues: s.progress.monthly.map((m) => m.plan),
      labels: s.progress.monthly.map((m) => m.label),
      color: '#ffb648', secondaryColor: '#2f7bff', max: 20
    });
    const us = sizeOf('c-utilSpark');
    $('c-utilSpark').innerHTML = Charts.sparkline({
      values: s.equipment.list.map((e) => e.load), width: us.w, height: us.h, color: '#00d4ff'
    });
  }

  /* ---------------- 列表型面板 ---------------- */
  const ENV_CELLS = [
    { label: 'PM2.5', key: 'pm25', unit: 'μg/m³', color: '#22d39a', trend: 'pm25Trend' },
    { label: 'PM10', key: 'pm10', unit: 'μg/m³', color: '#00d4ff', trend: 'pm25Trend' },
    { label: '环境噪声', key: 'noise', unit: 'dB', color: '#ffb648', trend: 'noiseTrend' },
    { label: '环境温度', key: 'temperature', unit: '℃', color: '#7ee8ff', trend: 'noiseTrend' },
    { label: '相对湿度', key: 'humidity', unit: '%', color: '#00d4ff', trend: 'pm25Trend' },
    { label: '瞬时风速', key: 'windSpeed', unit: 'm/s', color: '#22d39a', trend: 'pm25Trend' },
  ];

  function renderLists(s) {
    const maxTrade = Math.max.apply(null, s.personnel.byTrade.map((t) => t.value));
    $('tradeBars').innerHTML = s.personnel.byTrade.map((t) =>
      '<div class="trade-row"><span class="trade-name">' + Charts.escapeXml(t.name) + '</span>' +
      '<span class="trade-track"><i class="trade-fill" style="width:' + (t.value / maxTrade * 100).toFixed(1) + '%"></i></span>' +
      '<span class="trade-val">' + fmt(t.value, 0) + '</span></div>'
    ).join('');

    const statusClass = { '运行': 'is-run', '待机': 'is-idle', '告警': 'is-alarm' };
    $('equipList').innerHTML = s.equipment.list.map((e) =>
      '<div class="equip-row"><span class="eq-name">' + Charts.escapeXml(e.name) + '</span>' +
      '<span class="eq-track"><i class="eq-fill" style="width:' + e.load.toFixed(0) + '%"></i></span>' +
      '<span class="eq-load">' + e.load.toFixed(0) + '%</span>' +
      '<span class="eq-status ' + (statusClass[e.status] || 'is-run') + '">' + Charts.escapeXml(e.status) + '</span></div>'
    ).join('');

    $('riskLegend').innerHTML = s.safety.levelCounts.map((it, i) =>
      '<div class="risk-item"><i class="risk-dot" style="background:' + RISK_COLORS[i] + '"></i>' +
      '<span>' + Charts.escapeXml(it.name) + '</span><b>' + it.value + '</b></div>'
    ).join('');

    $('envGrid').innerHTML = ENV_CELLS.map((c) => {
      const spark = Charts.sparkline({ values: s.env[c.trend], width: 96, height: 12, color: c.color });
      return '<div class="env-cell"><span class="ec-label">' + c.label + '</span>' +
        '<div><b class="ec-value">' + fmt(s.env[c.key], 1) + '</b><em class="ec-unit">' + c.unit + '</em></div>' +
        '<div class="ec-spark">' + spark + '</div></div>';
    }).join('');

    const ms = s.progress.milestones;
    const nextIdx = ms.findIndex((m) => !m.done);
    $('milestones').innerHTML = ms.map((m, i) =>
      '<div class="milestone ' + (m.done ? 'is-done' : (i === nextIdx ? 'is-next' : '')) + '">' +
      '<div class="ms-dot"></div><div class="ms-name">' + Charts.escapeXml(m.name) + '</div>' +
      '<div class="ms-date">' + Charts.escapeXml(m.date.slice(0, 7)) + '</div></div>'
    ).join('');

    $('alertList').innerHTML = s.alerts.slice(0, 5).map((a) =>
      '<div class="alert-item lv-' + a.level + '"><i class="ai-level"></i>' +
      '<span class="ai-time">' + a.time + '</span>' +
      '<span class="ai-tag">' + Charts.escapeXml(a.tag) + '</span>' +
      '<span class="ai-text">' + Charts.escapeXml(a.text) + '</span>' +
      '<span class="ai-area">' + Charts.escapeXml(a.area) + '</span></div>'
    ).join('');
  }

  /* ---------------- 底部事件流 ---------------- */
  function renderTicker(s) {
    const sig = s.alerts.map((a) => a.time + a.text).join('|');
    if (sig === lastAlertSig) return;
    lastAlertSig = sig;
    const one = s.alerts.map((a) =>
      '<div class="ticker-item lv-' + a.level + '"><span class="ti-time">' + a.time + '</span>' +
      '<span class="ti-tag">' + Charts.escapeXml(a.tag) + '</span>' +
      '<span class="ti-text">[' + Charts.escapeXml(a.area) + '] ' + Charts.escapeXml(a.text) + '</span></div>'
    ).join('');
    $('tickerTrack').innerHTML = one + one;
  }

  /* ---------------- 视频监控 ---------------- */
  const CAMS = [
    { id: 'CH-01', name: '坝体全景', pos: '46% 58%' },
    { id: 'CH-02', name: '坝顶缆机', pos: '38% 46%' },
    { id: 'CH-03', name: '发电厂房', pos: '55% 62%' },
    { id: 'CH-04', name: '进场门禁', pos: '72% 74%' },
  ];
  function buildVideos() {
    $('videoGrid').innerHTML = CAMS.map((c) =>
      '<div class="cam-tile"><div class="cam-view" style="background-position:' + c.pos + '"></div>' +
      '<div class="cam-mask"></div><div class="cam-top"><span>' + c.id + '</span>' +
      '<span class="cam-rec"><i></i>REC</span></div>' +
      '<div class="cam-bottom"><span class="cam-name">' + c.name + '</span>' +
      '<span class="cam-time">--:--:--</span></div></div>'
    ).join('');
  }

  /* ---------------- 镜头点微缩图列表 ---------------- */
  function buildCamRail() {
    $('camRailList').innerHTML = CAM_POINTS.map((c) =>
      '<button class="cam-preset' + (c.id === activeCam ? ' is-active' : '') + '" data-cam="' + c.id +
      '" title="' + c.code + ' ' + c.name + '">' +
      '<span class="cp-thumb"><img src="' + c.thumb + '" alt="' + c.name + '镜头点缩略图"></span>' +
      '<span class="cp-meta"><span>' + c.code + '</span><b>180°</b></span>' +
      '<span class="cp-name">' + c.name + '</span></button>'
    ).join('');
    $('v-camCount').textContent = String(CAM_POINTS.length).padStart(2, '0');
  }

  function currentCam() {
    return CAM_POINTS.find((c) => c.id === activeCam) || CAM_POINTS[0];
  }

  function updateViewTag() {
    $('viewTag').textContent = (twin ? '数字孪生 · ' : '视角 · ') + currentCam().name + ' · 180° 漫游';
  }

  // 切换镜头点：只换两张底图 + 应用预设视角，热点 DOM 不重建。
  // applyCamera() 会用同一套经度换算与 wrap 循环重新投影，6 个点位不丢失。
  function setCameraPoint(id) {
    const cam = CAM_POINTS.find((c) => c.id === id);
    if (!cam) return;
    const changed = activeCam !== cam.id;
    activeCam = cam.id;
    $('panoReal').style.backgroundImage = 'url("' + cam.real + '")';
    $('panoTwin').style.backgroundImage = 'url("' + cam.twin + '")';
    zoom = Pano.clampZoom(cam.zoom, ZOOM_MIN, ZOOM_MAX);
    const pan = Pano.clampPan(cam.yaw / 90 * PAN_LIMIT, PAN_LIMIT);
    bgx = Pano.clampPan(Pano.bgxForPan(pan, zoom, REF_CENTER), PAN_LIMIT * zoom);
    py = Pano.clampPitch(cam.py, zoom);
    cruiseDir = 1;
    lastDragAt = performance.now();

    $$('.cam-preset').forEach((el) => el.classList.toggle('is-active', el.dataset.cam === cam.id));
    $('v-camHud').textContent = cam.code + ' ' + cam.name;
    updateViewTag();
    applyCamera();

    if (changed) {
      const view = $('panoView');
      view.classList.remove('cam-swap');
      void view.offsetWidth;   // 强制重排，保证切换动画可重复触发
      view.classList.add('cam-swap');
    }
  }

  /* ---------------- 工程热点 ----------------
     lon：在 4320px 循环带上的经度（原图 A 为 0~2160，镜像半幅为 2160~4320）。
     y：舞台纵向像素。镜像半幅里的同一地物经度 = 4320 - lon。 */
  const HOTSPOTS = [
    { id: 'dam', lon: 950, y: 659, code: 'A-01', name: '大坝主体浇筑区' },
    { id: 'spillway', lon: 1048, y: 745, code: 'A-02', name: '溢洪道闸室' },
    { id: 'powerhouse', lon: 1177, y: 691, code: 'A-03', name: '发电厂房' },
    { id: 'substation', lon: 1274, y: 594, code: 'A-04', name: '升压变电站' },
    { id: 'bridge', lon: 1501, y: 788, code: 'A-05', name: '进场交通桥' },
    { id: 'intake', lon: 832, y: 724, code: 'A-06', name: '取水口' },
  ];

  function buildHotspots() {
    // 原像 6 + 镜像 6：镜像半幅随 repeat-x 循环带一起平移，保证 180° 漫游点位不丢失
    const all = Pano.mirrorDefs(HOTSPOTS);
    $('hotspotLayer').innerHTML = all.map((h) =>
      '<div class="hotspot" data-id="' + h.id + '" data-lon="' + h.lon + '" data-y="' + h.y +
      '" data-mirror="' + (h.mirror ? 1 : 0) + '">' +
      '<span class="hs-dot"></span><span class="hs-label"><b>' + h.code + '</b>' + h.name + '</span></div>'
    ).join('');
    $$('.hotspot').forEach((el) => el.addEventListener('click', () => openHotspot(el)));
  }

  // 镜头点切换后仍走同一套「经度 -> 屏幕坐标 + wrap 循环」，投影与底图无关。
  // 纯函数放在 pano.js，DOM 只负责按同一顺序把坐标写回 12 个标记。
  function placeHotspots(bgy) {
    const projected = Pano.projectHotspots(HOTSPOTS, bgx, bgy, zoom, STAGE_W, STAGE_H);
    // 自愈：切换镜头点只换底图、不重建热点 DOM。若节点数意外与 12 条投影不符，
    // 立即按同一套 mirrorDefs 定义补齐，保证 6 个点位的经度换算与循环恒在。
    if ($$('.hotspot').length !== projected.length) buildHotspots();
    const nodes = $$('.hotspot');
    projected.forEach((p, i) => {
      const el = nodes[i];
      if (!el) return;
      el.style.display = p.visible ? '' : 'none';
      if (p.visible) {
        el.style.left = p.x + 'px';
        el.style.top = p.y + 'px';
      }
    });
    $('v-spotsLoop').textContent = projected.length;
    $('v-spotsOn').textContent = new Set(projected.filter((p) => p.visible).map((p) => p.id)).size;
  }

  function hotspotData(id) {
    return snapshot.hotspots.find((h) => h.id === id) || null;
  }

  function fillHotspotCard(id) {
    const h = hotspotData(id);
    if (!h) return;
    $('hcCode').textContent = h.code;
    $('hcName').textContent = h.name;
    const warn = h.status === '关注';
    $('hcStatus').textContent = h.status + (warn ? ' · 需复核' : ' · 数据正常');
    $('hcStatus').classList.toggle('is-warn', warn);
    // 热点指标与全局水文/门禁口径保持同源，避免同一物理量出现两个数值
    const sourceValue = (idx, fallback) => {
      if (h.id === 'dam' && idx === 0) return snapshot.hydro.damElevation;
      if (h.id === 'spillway' && idx === 1) return snapshot.hydro.outflow;
      if (h.id === 'bridge' && idx === 0) return snapshot.access.vehiclesIn;
      if (h.id === 'powerhouse' && idx === 1) return snapshot.env.temperature;
      return fallback;
    };
    $('hcMetrics').innerHTML = h.metrics.map((m, idx) => {
      const v = sourceValue(idx, m.value);
      const digits = /^(人|车次|盘|台|处)$/.test(m.unit) ? 0 : 1;
      return '<div class="hc-metric"><span class="hm-label">' + Charts.escapeXml(m.label) + '</span>' +
        '<b class="hm-value">' + fmt(v, digits) + '</b>' +
        '<em class="hm-unit">' + Charts.escapeXml(m.unit) + '</em></div>';
    }).join('');
  }

  function openHotspot(el) {
    const id = el.dataset.id;
    activeHotspot = id;
    $$('.hotspot').forEach((n) => n.classList.toggle('is-active', n === el));
    fillHotspotCard(id);
    $('hotspotCard').hidden = false;

    const sx = el.offsetLeft;
    const sy = el.offsetTop;
    const centerW = $('center').clientWidth;
    const centerH = $('center').clientHeight;
    let left = sx - CENTER_LEFT + 24;
    let top = sy - CENTER_TOP - 196;
    left = Math.max(8, Math.min(centerW - 274 - 80, left));  // 右侧留出镜头点列表的宽度
    top = Math.max(52, Math.min(centerH - 250, top));
    $('hotspotCard').style.left = left + 'px';
    $('hotspotCard').style.top = top + 'px';
  }

  function closeHotspot() {
    activeHotspot = null;
    $('hotspotCard').hidden = true;
    $$('.hotspot').forEach((n) => n.classList.remove('is-active'));
  }

  /* ---------------- 镜头：180° 平移 + 上下俯仰 + 推进/拉远 ---------------- */
  function applyCamera() {
    const bgy = Pano.centerY(zoom) + py;
    const view = $('panoView');
    view.style.setProperty('--bgw', (BASE_W * zoom).toFixed(1) + 'px');
    view.style.setProperty('--bgh', (BASE_H * zoom).toFixed(1) + 'px');
    view.style.setProperty('--bgx', bgx.toFixed(1) + 'px');
    view.style.setProperty('--bgy', bgy.toFixed(1) + 'px');
    placeHotspots(bgy);

    // 方位角按屏幕中心对应的基准经度计算，与倍率无关（推进/拉远不漂移）
    const panBase = Pano.clampPan(Pano.centerPan(bgx, zoom, REF_CENTER), PAN_LIMIT);
    const deg = Pano.azimuthOf(panBase, PAN_LIMIT);
    const yaw = (deg >= 0 ? '+' : '') + deg.toFixed(1) + '°';
    $('v-yaw').textContent = yaw;
    $('v-yawHud').textContent = yaw;
    $('yawNeedle').style.left = Pano.needlePercent(panBase, PAN_LIMIT) + '%';

    const zoomText = Math.round(zoom * 100) + '%';
    $('v-zoom').textContent = zoomText;
    $('v-zoomHud').textContent = zoomText;
    // py>0 背景下移、露出天空=仰视；py<0 露出地面=俯视（刻度针 0% 在左=俯、100% 在右=仰）
    const lim = Pano.pitchLimit(zoom);
    const pitchDeg = lim > 0 ? Math.round(py / lim * PITCH_FOV) : 0;
    const pitchDir = pitchDeg > 0 ? '仰 ' : pitchDeg < 0 ? '俯 ' : '水平 ';
    $('v-pitchHud').textContent = pitchDir + Math.abs(pitchDeg) + '°';
    $('pitchNeedle').style.left = (lim > 0 ? Pano.needlePercent(py, lim) : 50) + '%';
  }

  // 以屏幕中心为锚点缩放，推进/拉远时画面中心不跑偏
  function setZoom(next) {
    const z2 = Pano.clampZoom(next, ZOOM_MIN, ZOOM_MAX);
    if (Math.abs(z2 - zoom) < 0.001) return;
    const bgy = Pano.centerY(zoom) + py;
    const nx = Pano.anchorX(bgx, zoom, z2);
    const ny = Pano.anchorY(bgy, zoom, z2);
    zoom = z2;
    bgx = Pano.clampPan(nx / zoom, PAN_LIMIT) * zoom;
    py = Pano.clampPitch(ny - Pano.centerY(zoom), zoom);
    lastDragAt = performance.now();
    applyCamera();
  }

  // 自动巡航：在 ±90° 之间往复，真正走完 180°
  function animationLoop(t) {
    const dt = Math.min(64, Math.max(0, t - (lastFrameAt || t)));
    lastFrameAt = t;
    if (!introPlaying() && cruise && !dragging && !activeHotspot && !paused && (t - lastDragAt > 6000)) {
      const limit = PAN_LIMIT * zoom;
      bgx += cruiseDir * 0.05 * dt * zoom;
      if (bgx >= limit) { bgx = limit; cruiseDir = -1; }
      else if (bgx <= -limit) { bgx = -limit; cruiseDir = 1; }
      applyCamera();
    }
    requestAnimationFrame(animationLoop);
  }

  function initDrag() {
    const ignored = 'button,.panel,.hotspot,.hotspot-card,.video-dock,.hydro-strip,.hud-left,.center-summary,.ticker,.topbar,.center-top,.cam-rail';
    $('stage').addEventListener('pointerdown', (e) => {
      if (e.target.closest(ignored)) return;
      dragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartBgx = bgx;
      dragStartPy = py;
      $('dragHint').classList.add('is-hidden');
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rawBgx = dragStartBgx + (e.clientX - dragStartX) / scale * DRAG_GAIN;
      bgx = Pano.clampPan(rawBgx / zoom, PAN_LIMIT) * zoom;
      py = Pano.clampPitch(dragStartPy + (e.clientY - dragStartY) / scale * PITCH_GAIN, zoom);
      applyCamera();
    });
    window.addEventListener('pointerup', () => {
      if (!dragging) return;
      dragging = false;
      lastDragAt = performance.now();
    });
    // 滚轮推拉镜头
    $('stage').addEventListener('wheel', (e) => {
      e.preventDefault();
      setZoom(zoom * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP));
    }, { passive: false });
  }

  function setImmersive(action) {
    immersive = Immersive.reduce(immersive, action);
    Immersive.apply(document.body, immersive);
  }

  /* ---------------- 交互控件 ---------------- */
  const FOCUS_MAP = {
    all: null,
    personnel: ['personnel'],
    equipment: ['equipment'],
    env: ['env'],
    safety: ['safety'],
    progress: ['progress', 'quality'],
  };
  const FOCUS_LABEL = {
    all: '综合总览', personnel: '人员管理', equipment: '设备监测',
    env: '环境监测', safety: '安全管控', progress: '进度质量'
  };

  function initControls() {
    $('modeSwitch').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      twin = btn.dataset.mode === 'twin';
      $$('#modeSwitch button').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.body.classList.toggle('is-twin', twin);
      $('panoReal').classList.toggle('is-active', !twin);
      $('panoTwin').classList.toggle('is-active', twin);
      updateViewTag();
    });

    $('btnResetView').addEventListener('click', () => setCameraPoint(activeCam));

    $('camRailList').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-cam]');
      if (btn) setCameraPoint(btn.dataset.cam);
    });

    $('btnZoomIn').addEventListener('click', () => setZoom(zoom * ZOOM_STEP));
    $('btnZoomOut').addEventListener('click', () => setZoom(zoom / ZOOM_STEP));

    $('navTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-focus]');
      if (!btn) return;
      $$('#navTabs button').forEach((b) => b.classList.toggle('is-active', b === btn));
      const groups = FOCUS_MAP[btn.dataset.focus];
      $$('.panel').forEach((p) => {
        const on = groups && groups.indexOf(p.dataset.group) !== -1;
        p.classList.toggle('is-focus', !!on);
        p.classList.toggle('is-dim', !!groups && !on);
      });
      $('tickerStatus').textContent = btn.dataset.focus === 'all'
        ? '数据每 2 秒刷新' : '已聚焦 · ' + FOCUS_LABEL[btn.dataset.focus] + '视图';
    });

    $('btnCruise').addEventListener('click', () => {
      cruise = !cruise;
      $('btnCruise').textContent = '自动巡航 · ' + (cruise ? '开' : '关');
      $('btnCruise').classList.toggle('is-off', !cruise);
    });

    $('btnPause').addEventListener('click', () => {
      paused = !paused;
      $('btnPause').textContent = paused ? '▶' : '❚❚';
      $('btnPause').classList.toggle('is-off', paused);
      document.body.classList.toggle('is-paused', paused);
      $('tickerStatus').textContent = paused ? '数据刷新已暂停' : '数据每 2 秒刷新';
    });

    $('btnFull').addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    });

    $('btnVideo').addEventListener('click', () => {
      const collapsed = $('videoDock').classList.toggle('is-collapsed');
      $('btnVideo').textContent = collapsed ? '＋' : '—';
    });

    $('hcClose').addEventListener('click', closeHotspot);

    $('btnImmersive').addEventListener('click', () => setImmersive(Immersive.ACTIONS.ENTER));
    $('btnExitImmersive').addEventListener('click', () => setImmersive(Immersive.ACTIONS.EXIT));
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && immersive.active) setImmersive(Immersive.ACTIONS.ESC); });
  }

  /* ---------------- 单次渲染 ---------------- */
  function render(s) {
    snapshot = s;
    const hidden = firstRenderDone && introPlaying();
    if (hidden) return;   // 遮罩不透明且首轮渲染已完成：一切不可见，先记账不重绘
    firstRenderDone = true;
    Object.keys(textBindings).forEach((id) => {
      const el = $(id);
      if (el) el.textContent = textBindings[id](s);
    });
    Object.keys(numBindings).forEach((id) => {
      const b = numBindings[id];
      setNum(id, b[0](s), b[1]);
    });

    $('weatherIcon').textContent = s.weather.text;
    const d = s.hydro.levelDelta;
    $('v-levelDelta').textContent = (d >= 0 ? '▲ +' : '▼ ') + d.toFixed(3) + ' m';
    $('v-levelDelta').classList.toggle('is-down', d < 0);
    $('v-flood').textContent = s.hydro.floodControl + ' · 设计 ' + s.hydro.designElevation + 'm';

    // 沉浸态 UI 正退场且不可见，跳过图表重绘（性能兜底）；退出后下一个 tick 恢复刷新。
    if (!immersive.active) renderCharts(s);
    renderLists(s);
    renderTicker(s);
    $$('.hotspot').forEach((el) => {
      const h = s.hotspots.find((x) => x.id === el.dataset.id);
      el.classList.toggle('status-warn', !!h && h.status === '关注');
    });
    $$('.cam-time').forEach((el) => { el.textContent = s.clockTime; });
    if (activeHotspot) fillHotspotCard(activeHotspot);
    ['v-onSite', 'v-level', 'v-inflow'].forEach(flash);
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    fitStage();
    window.addEventListener('resize', fitStage);
    buildVideos();
    buildCamRail();
    buildHotspots();
    initDrag();
    initControls();
    setCameraPoint('hub');   // 初始化底图、预设视角与 12 个热点投影
    render(snapshot);
    requestAnimationFrame(animationLoop);

    setInterval(() => {
      if (paused) return;
      render(engine.tick());
    }, 2000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
