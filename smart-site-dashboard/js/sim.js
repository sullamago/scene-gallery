(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Sim = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ------------------------------------------------------------ 基础工具
  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomWalk(current, step, min, max, rnd = Math.random) {
    return clamp(current + (rnd() * 2 - 1) * step, min, max);
  }

  function formatNum(v, digits = 0) {
    const fixed = Number(v).toFixed(digits);
    const neg = fixed.charAt(0) === '-';
    const raw = neg ? fixed.slice(1) : fixed;
    const dot = raw.indexOf('.');
    const intPart = dot === -1 ? raw : raw.slice(0, dot);
    const frac = dot === -1 ? '' : raw.slice(dot + 1);
    const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + grouped + (frac ? '.' + frac : '');
  }

  function round(v, dp = 2) {
    const f = Math.pow(10, dp);
    return Math.round(v * f) / f;
  }

  function makeSeries(n, base, amplitude, min, max, rnd = Math.random) {
    const out = new Array(n);
    let cur = clamp(base, min, max);
    const phase = rnd() * Math.PI * 2;
    const wander = Math.max(amplitude * 0.35, 0.5);
    for (let i = 0; i < n; i++) {
      cur = clamp(cur + (rnd() * 2 - 1) * wander, min, max);
      const wave = Math.sin(phase + i * 0.28) * amplitude * 0.25;
      out[i] = round(clamp(cur + wave, min, max), 2);
    }
    return out;
  }

  // ------------------------------------------------------------ 静态配置
  const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const TRADES = ['土建', '钢筋', '模板', '机电', '灌浆'];
  const TRADE_W = [0.34, 0.22, 0.18, 0.14, 0.12];
  const EQUIP_NAMES = ['缆机1#', '缆机2#', '塔机3#', '拌合站', '自卸车队'];
  const EQUIP_INIT_STATUS = ['运行', '运行', '待机', '运行', '告警'];
  const EQUIP_INIT_LOAD = [78, 65, 82, 71, 58];
  const SAFETY_LEVELS = ['低风险', '一般风险', '较大风险'];
  const WIND_DIRS = ['东南风', '东北风', '西南风', '西北风'];
  const WATER_QUALITY = ['Ⅱ类', 'Ⅲ类'];
  const WEATHER_ICONS = ['sun', 'cloud', 'rain'];
  const WEATHER_TEXT = { sun: '晴', cloud: '多云', rain: '小雨' };
  const MILESTONE_NAMES = ['大江截流', '围堰闭气', '坝基开挖', '首仓混凝土', '下闸蓄水'];
  const MILESTONE_DATES = ['2021-11-20', '2022-06-30', '2023-04-12', '2024-08-06', '2027-05-30'];
  const MILESTONE_DONE = [true, true, true, true, false];
  const MONTH_LABELS = ['6月', '7月', '8月', '9月', '10月', '11月'];
  const HOTSPOT_DEFS = [
    {
      id: 'dam', name: '大坝主体浇筑区', code: 'A-01', status: '正常施工',
      m: [['浇筑高程', 'm'], ['入仓温度', '℃'], ['作业人数', '人']], v: [742.5, 22.4, 186],
    },
    {
      id: 'spillway', name: '溢洪道闸室', code: 'A-02', status: '正常施工',
      m: [['闸门开度', 'm'], ['过流流量', 'm³/s'], ['巡检人数', '人']], v: [3.2, 860, 42],
    },
    {
      id: 'powerhouse', name: '发电厂房', code: 'A-03', status: '运行中',
      m: [['机组负荷', 'MW'], ['厂房温度', '℃'], ['值守人数', '人']], v: [320, 24.6, 28],
    },
    {
      id: 'substation', name: '升压变电站', code: 'A-04', status: '运行中',
      m: [['主变油温', '℃'], ['输出功率', 'MW'], ['巡检人数', '人']], v: [58, 410, 12],
    },
    {
      id: 'bridge', name: '进场交通桥', code: 'A-05', status: '关注',
      m: [['日通车次', '车次'], ['桥面应力', 'MPa'], ['值守人数', '人']], v: [268, 12.4, 8],
    },
    {
      id: 'intake', name: '取水口', code: 'A-06', status: '运行中',
      m: [['取水流量', 'm³/s'], ['拦污栅压差', 'kPa'], ['巡检人数', '人']], v: [95, 3.1, 6],
    },
  ];
  const ALERT_TEMPLATES = [
    { level: 'info', area: '大坝主体', tag: '温控', text: '大坝 12# 坝段混凝土入仓温度 22.4℃，处于受控区间' },
    { level: 'warning', area: '缆机1#', tag: '设备', text: '3# 缆机载荷达到额定值 82%，已提示司机规范操作' },
    { level: 'info', area: '拌合站', tag: '质检', text: '拌合站完成第 128 批次混凝土生产，坍落度检测合格' },
    { level: 'danger', area: '溢洪道', tag: '监测', text: '溢洪道闸室边坡位移监测点 YH-03 触发黄色预警' },
    { level: 'info', area: '进场交通桥', tag: '门禁', text: '进场交通桥今日车牌识别通行 268 车次，通行正常' },
    { level: 'warning', area: '发电厂房', tag: '安全', text: '发电厂房 3# 机组段临时用电巡检发现 1 处隐患，已下发整改' },
    { level: 'info', area: '取水口', tag: '水文', text: '库水位 738.42m，入库流量 1420m³/s，调度运行正常' },
    { level: 'danger', area: '升压变电站', tag: '设备', text: '升压变电站 2# 主变油温 61℃，接近告警阈值' },
    { level: 'info', area: '大坝主体', tag: '浇筑', text: '大坝 15# 坝段完成本仓混凝土浇筑，方量 486m³' },
    { level: 'warning', area: '大坝基础', tag: '监测', text: '大坝基础廊道渗压计 P-07 读数突增，已通知复核' },
  ];

  // ------------------------------------------------------------ 时间（固定 +08:00 墙上时间）
  const TZ_SHIFT = 8 * 3600 * 1000;
  function clockParts(ms) {
    const d = new Date(ms + TZ_SHIFT);
    const p = (x) => String(x).padStart(2, '0');
    const Y = d.getUTCFullYear();
    const M = p(d.getUTCMonth() + 1);
    const D = p(d.getUTCDate());
    const h = p(d.getUTCHours());
    const m = p(d.getUTCMinutes());
    const s = p(d.getUTCSeconds());
    return {
      clock: `${Y}-${M}-${D} ${h}:${m}:${s}`,
      clockTime: `${h}:${m}:${s}`,
      dateLabel: `${Y}年${Number(M)}月${Number(D)}日`,
      weekday: WEEKDAYS[d.getUTCDay()],
    };
  }

  // ------------------------------------------------------------ 更新辅助
  function walk(o, k, lo, hi, step, rnd, dp) {
    const nv = randomWalk(o[k], step, lo, hi, rnd);
    o[k] = dp === undefined ? nv : round(nv, dp);
  }
  function walkInt(o, k, lo, hi, step, rnd) {
    o[k] = Math.round(randomWalk(o[k], step, lo, hi, rnd));
  }
  function roll(arr, lo, hi, step, rnd, dp = 2) {
    arr.shift();
    const last = arr[arr.length - 1];
    arr.push(round(randomWalk(last, step, lo, hi, rnd), dp));
  }
  function pick(list, rnd) {
    return list[Math.floor(rnd() * list.length)];
  }

  // ------------------------------------------------------------ 初始状态
  function buildState(rnd, baseMs) {
    const t = clockParts(baseMs);
    const icon = pick(WEATHER_ICONS, rnd);
    const onSite = 1200;
    const byTrade = [];
    let acc = 0;
    for (let i = 0; i < TRADES.length; i++) {
      const v = i === TRADES.length - 1 ? onSite - acc : Math.round(onSite * TRADE_W[i]);
      byTrade.push({ name: TRADES[i], value: v });
      acc += v;
    }
    const total = 168, alarm = 2, idle = 6;
    const st = {
      simMs: baseMs,
      clock: t.clock,
      clockTime: t.clockTime,
      dateLabel: t.dateLabel,
      weekday: t.weekday,
      weather: {
        text: WEATHER_TEXT[icon], temp: 24.6, wind: '东南风 2级', humidity: 62, icon,
      },
      kpi: {
        progress: 68.5, investment: 43.2, contract: 62.4, safeDays: 492,
        durationDays: 1460, elapsedDays: 998, pourTotal: 187.6, pourToday: 0.45,
      },
      personnel: {
        onSite, registered: 1420, teams: 26, attendanceRate: 97.2,
        byTrade,
        hourly: makeSeries(24, 1000, 500, 0, 1600, rnd),
      },
      equipment: {
        total, online: total - alarm - idle, alarm, idle, utilization: 84.6,
        list: EQUIP_NAMES.map((name, i) => ({
          name, status: EQUIP_INIT_STATUS[i], load: EQUIP_INIT_LOAD[i],
        })),
      },
      safety: {
        rectificationRate: 96.5, hiddenDangers: 12, todayChecks: 86,
        levelCounts: SAFETY_LEVELS.map((name, i) => ({ name, value: [14, 6, 2][i] })),
        weekly: makeSeries(7, 12, 6, 0, 25, rnd).map((v) => Math.round(v)),
      },
      env: {
        pm25: 34.2, pm10: 62.5, noise: 63.4, temperature: 24.1, humidity: 61.5,
        windSpeed: 2.3, windDir: '东南风', waterQuality: 'Ⅱ类',
        pm25Trend: makeSeries(24, 34, 14, 10, 80, rnd),
        noiseTrend: makeSeries(24, 62, 9, 45, 80, rnd),
      },
      hydro: {
        level: 738.42, levelDelta: 0.02, inflow: 1420, outflow: 1280,
        storage: 12.6, damElevation: 782.5, designElevation: 825, floodControl: '正常',
      },
      quality: {
        concreteStrength: 42.6, passRate: 99.2, temp: 22.4, batches: 128,
        pourTrend: makeSeries(12, 14, 5, 8, 20, rnd),
      },
      progress: {
        milestones: MILESTONE_NAMES.map((name, i) => ({
          name, date: MILESTONE_DATES[i], done: MILESTONE_DONE[i],
        })),
        monthly: MONTH_LABELS.map((label, i) => ({ label, plan: 12 + i, actual: 11 + i })),
      },
      access: {
        vehiclesIn: 268, vehiclesOut: 254, todayGate: 522,
        gateTrend: makeSeries(12, 38, 10, 20, 60, rnd),
      },
      hotspots: HOTSPOT_DEFS.map((h) => ({
        id: h.id, name: h.name, code: h.code, status: h.status, baseStatus: h.status,
        metrics: h.m.map(([label, unit], i) => ({ label, value: h.v[i], unit })),
      })),
      alerts: [],
    };
    const offsets = [0, 146, 351, 873, 1146];
    for (let i = 0; i < 5; i++) {
      const tp = ALERT_TEMPLATES[i];
      st.alerts.push({
        time: clockParts(baseMs - offsets[i] * 1000).clockTime,
        level: tp.level, area: tp.area, text: tp.text, tag: tp.tag,
      });
    }
    return st;
  }

  // ------------------------------------------------------------ 单次推进
  function advance(s, rnd) {
    s.simMs += 2000;
    const t = clockParts(s.simMs);
    s.clock = t.clock;
    s.clockTime = t.clockTime;
    s.dateLabel = t.dateLabel;
    s.weekday = t.weekday;

    // 天气
    if (rnd() < 0.05) {
      const icon = pick(WEATHER_ICONS, rnd);
      s.weather.icon = icon;
      s.weather.text = WEATHER_TEXT[icon];
    }
    walk(s.weather, 'temp', 18, 32, 0.4, rnd, 2);
    walk(s.weather, 'humidity', 40, 85, 1.2, rnd, 2);
    s.weather.wind = pick(WIND_DIRS, rnd) + ' ' + (1 + Math.floor(rnd() * 4)) + '级';

    // KPI
    s.kpi.progress = round(Math.min(80, s.kpi.progress + rnd() * 0.01), 2);
    walk(s.kpi, 'investment', 40, 46, 0.06, rnd, 2);
    walk(s.kpi, 'contract', 60, 65, 0.05, rnd, 2);
    walkInt(s.kpi, 'safeDays', 480, 500, 1, rnd);
    walk(s.kpi, 'elapsedDays', 990, 1010, 0.5, rnd, 2);
    walk(s.kpi, 'pourTotal', 180, 195, 0.08, rnd, 2);
    walk(s.kpi, 'pourToday', 0.3, 0.6, 0.02, rnd, 3);

    // 人员
    walkInt(s.personnel, 'onSite', 900, 1600, 18, rnd);
    walkInt(s.personnel, 'registered', 1400, 1450, 2, rnd);
    walkInt(s.personnel, 'teams', 24, 28, 1, rnd);
    walk(s.personnel, 'attendanceRate', 95, 99, 0.15, rnd, 2);
    let acc = 0;
    for (let i = 0; i < TRADES.length; i++) {
      const v = i === TRADES.length - 1
        ? s.personnel.onSite - acc
        : Math.round(s.personnel.onSite * TRADE_W[i]);
      s.personnel.byTrade[i].value = v;
      acc += v;
    }
    for (let i = 0; i < s.personnel.hourly.length; i++) {
      s.personnel.hourly[i] = round(randomWalk(s.personnel.hourly[i], 25, 0, 1600, rnd), 2);
    }

    // 设备
    walkInt(s.equipment, 'total', 160, 175, 1, rnd);
    walkInt(s.equipment, 'alarm', 0, 4, 1, rnd);
    walkInt(s.equipment, 'idle', 0, 18, 2, rnd);
    s.equipment.online = s.equipment.total - s.equipment.alarm - s.equipment.idle;
    walk(s.equipment, 'utilization', 75, 92, 0.6, rnd, 2);
    for (const it of s.equipment.list) {
      it.load = round(randomWalk(it.load, 4, 0, 100, rnd), 1);
      if (it.load >= 92) it.status = '告警';
      else if (it.load <= 15) it.status = '待机';
      else it.status = '运行';
    }

    // 安全
    walk(s.safety, 'rectificationRate', 90, 100, 0.3, rnd, 2);
    walkInt(s.safety, 'hiddenDangers', 5, 20, 1, rnd);
    walkInt(s.safety, 'todayChecks', 70, 100, 2, rnd);
    for (const lc of s.safety.levelCounts) {
      lc.value = Math.round(randomWalk(lc.value, 2, 0, 25, rnd));
    }
    for (let i = 0; i < s.safety.weekly.length; i++) {
      s.safety.weekly[i] = Math.round(randomWalk(s.safety.weekly[i], 2, 0, 25, rnd));
    }

    // 环境
    walk(s.env, 'pm25', 10, 80, 2.5, rnd, 2);
    walk(s.env, 'pm10', 20, 120, 3.5, rnd, 2);
    walk(s.env, 'noise', 45, 80, 1.2, rnd, 2);
    walk(s.env, 'temperature', 18, 32, 0.3, rnd, 2);
    walk(s.env, 'humidity', 40, 85, 1.0, rnd, 2);
    walk(s.env, 'windSpeed', 0.5, 6, 0.25, rnd, 2);
    if (rnd() < 0.08) s.env.windDir = pick(WIND_DIRS, rnd);
    if (rnd() < 0.05) s.env.waterQuality = pick(WATER_QUALITY, rnd);
    roll(s.env.pm25Trend, 10, 80, 3, rnd);
    roll(s.env.noiseTrend, 45, 80, 1.5, rnd);

    // 水文
    const oldLevel = s.hydro.level;
    walk(s.hydro, 'level', 730, 745, 0.08, rnd, 2);
    s.hydro.levelDelta = round(clamp(s.hydro.level - oldLevel, -0.15, 0.15), 3);
    walk(s.hydro, 'inflow', 800, 2200, 40, rnd, 1);
    walk(s.hydro, 'outflow', 700, 2000, 40, rnd, 1);
    walk(s.hydro, 'storage', 10, 15, 0.08, rnd, 2);
    walk(s.hydro, 'damElevation', 775, 790, 0.2, rnd, 2);

    // 质量
    walk(s.quality, 'concreteStrength', 38, 48, 0.25, rnd, 2);
    walk(s.quality, 'passRate', 97, 100, 0.1, rnd, 2);
    walk(s.quality, 'temp', 18, 28, 0.3, rnd, 2);
    walkInt(s.quality, 'batches', 100, 160, 2, rnd);
    roll(s.quality.pourTrend, 8, 20, 1.2, rnd);

    // 进度
    for (const m of s.progress.monthly) {
      m.actual = round(randomWalk(m.actual, 0.4, 8, 20, rnd), 2);
    }

    // 门禁
    walkInt(s.access, 'vehiclesIn', 200, 320, 6, rnd);
    walkInt(s.access, 'vehiclesOut', 200, 320, 6, rnd);
    s.access.todayGate = s.access.vehiclesIn + s.access.vehiclesOut;
    roll(s.access.gateTrend, 20, 60, 3, rnd);

    // 热点区域
    for (const h of s.hotspots) {
      for (const m of h.metrics) {
        m.value = round(randomWalk(m.value, Math.max(Math.abs(m.value) * 0.02, 0.5), 0, 100000, rnd), 2);
      }
      // 状态只在「本区域正常态」与「关注」之间切换，避免大坝被标成"运行中"这类语义错误
      if (rnd() < 0.02) h.status = h.status === '关注' ? h.baseStatus : '关注';
    }

    // 告警：约 30% 概率追加一条，最多 8 条，最新在前
    if (rnd() < 0.3) {
      const tp = pick(ALERT_TEMPLATES, rnd);
      s.alerts.unshift({
        time: s.clockTime, level: tp.level, area: tp.area, text: tp.text, tag: tp.tag,
      });
      if (s.alerts.length > 8) s.alerts.pop();
    }
  }

  // ------------------------------------------------------------ 引擎
  function createEngine(options = {}) {
    const seed = options.seed === undefined ? 20261110 : options.seed;
    const startTime = options.startTime === undefined
      ? new Date('2026-11-10T20:34:36+08:00')
      : options.startTime;
    const baseMs = new Date(startTime).getTime();

    function newRun() {
      const rnd = mulberry32(seed);
      return { rnd, state: buildState(rnd, baseMs) };
    }

    let run = newRun();

    function snapshot() {
      const copy = JSON.parse(JSON.stringify(run.state));
      delete copy.simMs;
      return copy;
    }

    function tick() {
      advance(run.state, run.rnd);
      return snapshot();
    }

    function reset() {
      run = newRun();
      return snapshot();
    }

    return { tick, snapshot, reset };
  }

  return { clamp, mulberry32, randomWalk, formatNum, makeSeries, createEngine };
});
