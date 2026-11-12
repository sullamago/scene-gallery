'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const Sim = require('../js/sim.js');
const { clamp, mulberry32, randomWalk, formatNum, makeSeries, createEngine } = Sim;

// ---------------------------------------------------------------- 1. clamp
test('clamp: 低于下界夹到 min、高于上界夹到 max、界内保持原值', () => {
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(99, 0, 10), 10);
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(0, 0, 10), 0, '恰好等于下界');
  assert.equal(clamp(10, 0, 10), 10, '恰好等于上界');
});

// ---------------------------------------------------------------- 2. mulberry32
test('mulberry32: 同 seed 序列相同、异 seed 不同、值落在 [0,1)', () => {
  const a = mulberry32(20261110);
  const b = mulberry32(20261110);
  const c = mulberry32(20261111);
  const seqA = Array.from({ length: 30 }, () => a());
  const seqB = Array.from({ length: 30 }, () => b());
  const seqC = Array.from({ length: 30 }, () => c());
  assert.equal(typeof mulberry32(1), 'function', 'mulberry32 应返回一个函数');
  assert.deepEqual(seqA, seqB, '相同 seed 的前 30 个值必须完全一致');
  assert.notDeepEqual(seqA, seqC, '不同 seed 的序列必须不同');
  for (const v of seqA) {
    assert.ok(typeof v === 'number' && v >= 0 && v < 1, `PRNG 值 ${v} 必须落在 [0,1)`);
  }
});

// ---------------------------------------------------------------- 3. randomWalk
test('randomWalk: 连续 200 次扰动始终留在 [min,max] 内', () => {
  const rnd = mulberry32(7);
  let cur = 50;
  for (let i = 0; i < 200; i++) {
    cur = randomWalk(cur, 8, 10, 90, rnd);
    assert.ok(Number.isFinite(cur) && cur >= 10 && cur <= 90,
      `第 ${i} 次 randomWalk 越界或非法: ${cur}`);
  }
  const d = randomWalk(50, 3, 0, 100, mulberry32(3));
  assert.ok(Math.abs(d - 50) <= 3 + 1e-9, '单次位移不应超过 step');
});

// ---------------------------------------------------------------- 4. formatNum
test('formatNum: 千分位与小数位', () => {
  assert.equal(formatNum(12345.678, 1), '12,345.7');
  assert.equal(formatNum(1000), '1,000');
  assert.equal(formatNum(-1234.56, 1), '-1,234.6');
});

// ---------------------------------------------------------------- 5. makeSeries
test('makeSeries: 长度 n、值在 [min,max]、同 rnd 确定性、缓慢起伏', () => {
  const n = 24, min = 10, max = 80;
  const s1 = makeSeries(n, 40, 8, min, max, mulberry32(99));
  const s2 = makeSeries(n, 40, 8, min, max, mulberry32(99));
  const s3 = makeSeries(n, 40, 8, min, max, mulberry32(100));
  assert.ok(Array.isArray(s1) && s1.length === n, '长度应为 n');
  assert.deepEqual(s1, s2, '相同 rnd 应得到相同序列');
  assert.notDeepEqual(s1, s3, '不同 rnd 序列应不同');
  for (const v of s1) {
    assert.ok(typeof v === 'number' && v >= min && v <= max, `序列值 ${v} 越界`);
  }
  let sum = 0;
  for (let i = 1; i < s1.length; i++) sum += Math.abs(s1[i] - s1[i - 1]);
  const avgStep = sum / (s1.length - 1);
  assert.ok(avgStep < (max - min) / 4,
    `序列应缓慢起伏而非白噪声，平均相邻步长 ${avgStep.toFixed(2)} 过大`);
});

// ---------------------------------------------------------------- 引擎辅助
function ticks(engine, n) {
  let snap = engine.snapshot();
  for (let i = 0; i < n; i++) snap = engine.tick();
  return snap;
}

const TOP_KEYS = [
  'clock', 'clockTime', 'dateLabel', 'weekday', 'weather', 'kpi', 'personnel',
  'equipment', 'safety', 'env', 'hydro', 'quality', 'progress', 'access',
  'hotspots', 'alerts',
].sort();

test('createEngine: 初始快照顶层字段完整且初始时钟精确', () => {
  const s = createEngine({ seed: 20261110 }).snapshot();
  assert.deepEqual(Object.keys(s).sort(), TOP_KEYS, '顶层字段名必须完全一致');
  assert.equal(s.clock, '2026-11-10 20:34:36');
  assert.equal(s.clockTime, '20:34:36');
  assert.equal(s.dateLabel, '2026年11月10日');
  assert.equal(s.weekday, '星期二');
  assert.match(s.clock, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.match(s.clockTime, /^\d{2}:\d{2}:\d{2}$/);
});

test('weather: icon 枚举、temp/humidity 数值区间、text/wind 字符串', () => {
  const w = ticks(createEngine({ seed: 20261110 }), 200).weather;
  assert.deepEqual(Object.keys(w).sort(), ['text', 'temp', 'wind', 'humidity', 'icon'].sort());
  assert.ok(['sun', 'cloud', 'rain'].includes(w.icon), `icon ${w.icon}`);
  assert.ok(typeof w.text === 'string' && w.text.length > 0);
  assert.ok(typeof w.wind === 'string' && w.wind.length > 0);
  assert.ok(typeof w.temp === 'number' && w.temp >= 18 && w.temp <= 32, `temp ${w.temp}`);
  assert.ok(typeof w.humidity === 'number' && w.humidity >= 40 && w.humidity <= 85, `humidity ${w.humidity}`);
});

test('kpi: 200 次 tick 后所有数值落在工程区间且 investment ≤ contract', () => {
  const k = ticks(createEngine({ seed: 20261110 }), 200).kpi;
  assert.deepEqual(Object.keys(k).sort(),
    ['progress', 'investment', 'contract', 'safeDays', 'durationDays', 'elapsedDays', 'pourTotal', 'pourToday'].sort());
  for (const key of Object.keys(k)) assert.equal(typeof k[key], 'number', `kpi.${key} 应为数值`);
  assert.ok(k.progress >= 60 && k.progress <= 80, `progress ${k.progress}`);
  assert.ok(k.contract >= 60 && k.contract <= 65, `contract ${k.contract}`);
  assert.ok(k.investment >= 40 && k.investment <= 46, `investment ${k.investment}`);
  assert.ok(k.investment <= k.contract, 'investment 不应超过 contract');
  assert.ok(k.safeDays >= 480 && k.safeDays <= 500, `safeDays ${k.safeDays}`);
  assert.equal(k.durationDays, 1460);
  assert.ok(k.elapsedDays >= 990 && k.elapsedDays <= 1010, `elapsedDays ${k.elapsedDays}`);
  assert.ok(k.pourTotal >= 180 && k.pourTotal <= 195, `pourTotal ${k.pourTotal}`);
  assert.ok(k.pourToday >= 0.3 && k.pourToday <= 0.6, `pourToday ${k.pourToday}`);
});

test('personnel: 区间、onSite 整数、byTrade 求和 = onSite、hourly 24 项', () => {
  const p = ticks(createEngine({ seed: 20261110 }), 200).personnel;
  assert.deepEqual(Object.keys(p).sort(),
    ['onSite', 'registered', 'teams', 'attendanceRate', 'byTrade', 'hourly'].sort());
  assert.ok(Number.isInteger(p.onSite) && p.onSite >= 900 && p.onSite <= 1600, `onSite ${p.onSite}`);
  assert.ok(p.registered >= 1400 && p.registered <= 1450, `registered ${p.registered}`);
  assert.ok(p.teams >= 24 && p.teams <= 28, `teams ${p.teams}`);
  assert.ok(p.attendanceRate >= 95 && p.attendanceRate <= 99, `attendanceRate ${p.attendanceRate}`);
  assert.ok(Array.isArray(p.byTrade) && p.byTrade.length === 5);
  for (const t of p.byTrade) {
    assert.ok(typeof t.name === 'string' && t.name.length > 0);
    assert.ok(typeof t.value === 'number' && t.value >= 0);
  }
  const sum = p.byTrade.reduce((a, x) => a + x.value, 0);
  assert.equal(sum, p.onSite, 'byTrade.value 之和应等于 onSite');
  assert.ok(Array.isArray(p.hourly) && p.hourly.length === 24, 'hourly 应有 24 项');
  for (const v of p.hourly) {
    assert.ok(typeof v === 'number' && v >= 0 && v <= 1600, `hourly 值 ${v} 越界`);
  }
});

test('equipment: 区间、online ≤ total、online+alarm+idle ≤ total+2、list 5 项', () => {
  const e = ticks(createEngine({ seed: 20261110 }), 200).equipment;
  assert.deepEqual(Object.keys(e).sort(),
    ['total', 'online', 'alarm', 'idle', 'utilization', 'list'].sort());
  assert.ok(e.total >= 160 && e.total <= 175, `total ${e.total}`);
  assert.ok(e.online >= 0 && e.online <= e.total, 'online 应落在 [0,total]');
  assert.ok(e.alarm >= 0 && e.alarm <= 4, `alarm ${e.alarm}`);
  assert.ok(e.idle >= 0, `idle ${e.idle}`);
  assert.ok(e.online + e.alarm + e.idle <= e.total + 2, '三类设备数之和不应超过 total+2');
  assert.ok(e.utilization >= 75 && e.utilization <= 92, `utilization ${e.utilization}`);
  assert.ok(Array.isArray(e.list) && e.list.length === 5);
  for (const it of e.list) {
    assert.equal(typeof it.name, 'string');
    assert.ok(['运行', '待机', '告警'].includes(it.status), `status ${it.status}`);
    assert.ok(typeof it.load === 'number' && it.load >= 0 && it.load <= 100, `load ${it.load}`);
  }
});

test('safety: 区间、levelCounts 3 项、weekly 7 项 0~25', () => {
  const s = ticks(createEngine({ seed: 20261110 }), 200).safety;
  assert.deepEqual(Object.keys(s).sort(),
    ['rectificationRate', 'hiddenDangers', 'todayChecks', 'levelCounts', 'weekly'].sort());
  assert.ok(s.rectificationRate >= 90 && s.rectificationRate <= 100);
  assert.ok(s.hiddenDangers >= 5 && s.hiddenDangers <= 20);
  assert.ok(s.todayChecks >= 70 && s.todayChecks <= 100);
  assert.ok(Array.isArray(s.levelCounts) && s.levelCounts.length === 3);
  for (const lc of s.levelCounts) {
    assert.ok(typeof lc.name === 'string' && typeof lc.value === 'number' && lc.value >= 0);
  }
  assert.ok(Array.isArray(s.weekly) && s.weekly.length === 7);
  for (const v of s.weekly) assert.ok(typeof v === 'number' && v >= 0 && v <= 25, `weekly 值 ${v}`);
});

test('env: 区间、枚举取值、pm25Trend/noiseTrend 各 24 项且在对应区间', () => {
  const e = ticks(createEngine({ seed: 20261110 }), 200).env;
  assert.deepEqual(Object.keys(e).sort(),
    ['pm25', 'pm10', 'noise', 'temperature', 'humidity', 'windSpeed', 'windDir', 'waterQuality', 'pm25Trend', 'noiseTrend'].sort());
  assert.ok(e.pm25 >= 10 && e.pm25 <= 80, `pm25 ${e.pm25}`);
  assert.ok(e.pm10 >= 20 && e.pm10 <= 120, `pm10 ${e.pm10}`);
  assert.ok(e.noise >= 45 && e.noise <= 80, `noise ${e.noise}`);
  assert.ok(e.temperature >= 18 && e.temperature <= 32, `temperature ${e.temperature}`);
  assert.ok(e.humidity >= 40 && e.humidity <= 85, `humidity ${e.humidity}`);
  assert.ok(e.windSpeed >= 0.5 && e.windSpeed <= 6, `windSpeed ${e.windSpeed}`);
  assert.ok(['东南风', '东北风', '西南风', '西北风'].includes(e.windDir), `windDir ${e.windDir}`);
  assert.ok(['Ⅱ类', 'Ⅲ类'].includes(e.waterQuality), `waterQuality ${e.waterQuality}`);
  assert.ok(Array.isArray(e.pm25Trend) && e.pm25Trend.length === 24);
  assert.ok(Array.isArray(e.noiseTrend) && e.noiseTrend.length === 24);
  for (const v of e.pm25Trend) assert.ok(v >= 10 && v <= 80, `pm25Trend 值 ${v}`);
  for (const v of e.noiseTrend) assert.ok(v >= 45 && v <= 80, `noiseTrend 值 ${v}`);
});

test('hydro: 区间、level 两位小数、floodControl 正常', () => {
  const h = ticks(createEngine({ seed: 20261110 }), 200).hydro;
  assert.deepEqual(Object.keys(h).sort(),
    ['level', 'levelDelta', 'inflow', 'outflow', 'storage', 'damElevation', 'designElevation', 'floodControl'].sort());
  assert.ok(h.level >= 730 && h.level <= 745, `level ${h.level}`);
  assert.ok(Math.abs(h.level * 100 - Math.round(h.level * 100)) < 1e-6, 'level 应保留两位小数');
  assert.ok(h.levelDelta >= -0.15 && h.levelDelta <= 0.15, `levelDelta ${h.levelDelta}`);
  assert.ok(h.inflow >= 800 && h.inflow <= 2200, `inflow ${h.inflow}`);
  assert.ok(h.outflow >= 700 && h.outflow <= 2000, `outflow ${h.outflow}`);
  assert.ok(h.storage >= 10 && h.storage <= 15, `storage ${h.storage}`);
  assert.ok(h.damElevation >= 775 && h.damElevation <= 790, `damElevation ${h.damElevation}`);
  assert.equal(h.designElevation, 825);
  assert.equal(h.floodControl, '正常');
});

test('quality: 区间、pourTrend 12 项', () => {
  const q = ticks(createEngine({ seed: 20261110 }), 200).quality;
  assert.deepEqual(Object.keys(q).sort(),
    ['concreteStrength', 'passRate', 'temp', 'batches', 'pourTrend'].sort());
  assert.ok(q.concreteStrength >= 38 && q.concreteStrength <= 48);
  assert.ok(q.passRate >= 97 && q.passRate <= 100);
  assert.ok(q.temp >= 18 && q.temp <= 28);
  assert.ok(q.batches >= 100 && q.batches <= 160);
  assert.ok(Array.isArray(q.pourTrend) && q.pourTrend.length === 12);
  for (const v of q.pourTrend) assert.ok(typeof v === 'number' && v >= 8 && v <= 20, `pourTrend 值 ${v}`);
});

test('progress: milestones 5 项(done 布尔/2021~2027)、monthly 6 项(6~11月/8~20)', () => {
  const p = ticks(createEngine({ seed: 20261110 }), 200).progress;
  assert.deepEqual(Object.keys(p).sort(), ['milestones', 'monthly'].sort());
  assert.ok(Array.isArray(p.milestones) && p.milestones.length === 5);
  const years = [];
  for (const m of p.milestones) {
    assert.equal(typeof m.name, 'string');
    assert.match(m.date, /^20\d{2}-\d{2}-\d{2}$/);
    assert.equal(typeof m.done, 'boolean');
    years.push(Number(m.date.slice(0, 4)));
  }
  assert.ok(years.every((y) => y >= 2021 && y <= 2027), '里程碑日期应在 2021~2027');
  assert.ok(p.milestones.some((m) => m.done === true) && p.milestones.some((m) => m.done === false),
    '里程碑应同时含已完成与未完成');
  assert.ok(Array.isArray(p.monthly) && p.monthly.length === 6);
  const labels = ['6月', '7月', '8月', '9月', '10月', '11月'];
  p.monthly.forEach((m, i) => {
    assert.equal(m.label, labels[i]);
    assert.ok(m.plan >= 8 && m.plan <= 20, `plan ${m.plan}`);
    assert.ok(m.actual >= 8 && m.actual <= 20, `actual ${m.actual}`);
  });
});

test('access: 区间、todayGate ≈ vehiclesIn+Out、gateTrend 12 项', () => {
  const a = ticks(createEngine({ seed: 20261110 }), 200).access;
  assert.deepEqual(Object.keys(a).sort(),
    ['vehiclesIn', 'vehiclesOut', 'todayGate', 'gateTrend'].sort());
  assert.ok(a.vehiclesIn >= 200 && a.vehiclesIn <= 320, `vehiclesIn ${a.vehiclesIn}`);
  assert.ok(a.vehiclesOut >= 200 && a.vehiclesOut <= 320, `vehiclesOut ${a.vehiclesOut}`);
  assert.ok(Math.abs(a.todayGate - (a.vehiclesIn + a.vehiclesOut)) <= 2, 'todayGate 应约等于二者之和');
  assert.ok(Array.isArray(a.gateTrend) && a.gateTrend.length === 12);
  for (const v of a.gateTrend) assert.ok(typeof v === 'number' && v >= 20 && v <= 60, `gateTrend 值 ${v}`);
});

test('hotspots: 6 项、id/name/code 固定、status 枚举、每项 3 个 metrics', () => {
  const hs = ticks(createEngine({ seed: 20261110 }), 200).hotspots;
  assert.ok(Array.isArray(hs) && hs.length === 6);
  const ids = ['dam', 'spillway', 'powerhouse', 'substation', 'bridge', 'intake'];
  const names = ['大坝主体浇筑区', '溢洪道闸室', '发电厂房', '升压变电站', '进场交通桥', '取水口'];
  hs.forEach((h, i) => {
    assert.equal(h.id, ids[i]);
    assert.equal(h.name, names[i]);
    assert.match(h.code, /^[A-Z]-\d{2}$/, `code ${h.code}`);
    assert.ok(['正常施工', '运行中', '关注'].includes(h.status), `status ${h.status}`);
    assert.ok(Array.isArray(h.metrics) && h.metrics.length === 3);
    for (const m of h.metrics) {
      assert.equal(typeof m.label, 'string');
      assert.equal(typeof m.unit, 'string');
      assert.ok(typeof m.value === 'number' && Number.isFinite(m.value), `metrics.value ${m.value}`);
    }
  });
});

test('alerts: 初始 5 条 / 200 tick 后 ≤8 且倒序 / time 与 level 格式合法', () => {
  const initial = createEngine({ seed: 20261110 }).snapshot().alerts;
  assert.ok(Array.isArray(initial) && initial.length === 5, '初始应有 5 条告警');

  const alerts = ticks(createEngine({ seed: 20261110 }), 200).alerts;
  assert.ok(Array.isArray(alerts));
  assert.ok(alerts.length >= 1 && alerts.length <= 8, `告警数 ${alerts.length} 应在 1~8`);
  for (let i = 0; i < alerts.length; i++) {
    const a = alerts[i];
    assert.deepEqual(Object.keys(a).sort(), ['time', 'level', 'area', 'text', 'tag'].sort());
    assert.match(a.time, /^\d{2}:\d{2}:\d{2}$/, `第 ${i} 条 time 格式非法: ${a.time}`);
    assert.ok(['info', 'warning', 'danger'].includes(a.level), `第 ${i} 条 level 非法: ${a.level}`);
    assert.ok(typeof a.area === 'string' && a.area.length > 0);
    assert.ok(typeof a.text === 'string' && a.text.length > 0, '告警文案应为真实工地事件文本');
    assert.ok(typeof a.tag === 'string' && a.tag.length > 0);
  }
  for (let i = 1; i < alerts.length; i++) {
    assert.ok(alerts[i - 1].time >= alerts[i].time,
      `告警应倒序(最新在前): ${alerts[i - 1].time} 应 >= ${alerts[i].time}`);
  }
});

test('createEngine: 200 次 tick 内 progress 单调不减且始终 ≤80', () => {
  const eng = createEngine({ seed: 20261110 });
  let prev = eng.snapshot().kpi.progress;
  assert.ok(prev >= 60 && prev <= 80, '初始 progress 应在 60~80');
  for (let i = 0; i < 200; i++) {
    const s = eng.tick();
    assert.ok(typeof s.kpi.progress === 'number');
    assert.ok(s.kpi.progress >= prev,
      `第 ${i} 次 tick progress 下降: ${prev} -> ${s.kpi.progress}`);
    assert.ok(s.kpi.progress <= 80, `progress 超过 80: ${s.kpi.progress}`);
    prev = s.kpi.progress;
  }
});

test('趋势数组随 tick 左移并追加新值', () => {
  const eng = createEngine({ seed: 20261110 });
  const a = eng.snapshot();
  const b = eng.tick();
  const pairs = [
    ['env', 'pm25Trend', 24],
    ['env', 'noiseTrend', 24],
    ['quality', 'pourTrend', 12],
    ['access', 'gateTrend', 12],
  ];
  for (const [grp, key, n] of pairs) {
    assert.equal(b[grp][key].length, n);
    assert.deepEqual(b[grp][key].slice(0, n - 1), a[grp][key].slice(1, n),
      `${grp}.${key} 应整体左移一格`);
    const nv = b[grp][key][n - 1];
    assert.ok(typeof nv === 'number' && Number.isFinite(nv), `${grp}.${key} 末位应为新值`);
  }
});

test('snapshot(): 返回深拷贝，修改返回对象不影响引擎内部状态', () => {
  const eng = createEngine({ seed: 20261110 });
  const s = eng.snapshot();
  s.kpi.progress = -999;
  s.env.pm25Trend[0] = -1;
  s.hotspots[0].metrics[0].value = -1;
  const again = eng.snapshot();
  assert.notEqual(again.kpi.progress, -999);
  assert.notEqual(again.env.pm25Trend[0], -1);
  assert.notEqual(again.hotspots[0].metrics[0].value, -1);
  assert.ok(again.kpi.progress >= 60 && again.kpi.progress <= 80);
});

test('tick(): 返回最新快照，与紧随的 snapshot() 一致', () => {
  const eng = createEngine({ seed: 1 });
  const t = eng.tick();
  assert.deepEqual(t, eng.snapshot());
});

test('相同 seed 的两引擎各 tick 20 次后 snapshot deepEqual 相等', () => {
  const a = createEngine({ seed: 20261110 });
  const b = createEngine({ seed: 20261110 });
  let sa, sb;
  for (let i = 0; i < 20; i++) { sa = a.tick(); sb = b.tick(); }
  assert.deepEqual(sa, sb, '相同 seed 相同 tick 次数应产生完全相同的快照');
  assert.deepEqual(a.snapshot(), b.snapshot());
});

test('hotspots: 状态语义正确，只在本区域基准态与「关注」之间切换', () => {
  const eng = createEngine({ seed: 20261110 });
  for (let i = 0; i < 300; i++) {
    const s = eng.tick();
    for (const h of s.hotspots) {
      assert.ok(h.status === h.baseStatus || h.status === '关注',
        `${h.name} 不应出现与区域属性不符的状态：${h.status}`);
    }
  }
});

test('reset(): 回到初始快照且 PRNG 状态一并重置', () => {
  const eng = createEngine({ seed: 20261110 });
  const initial = eng.snapshot();
  for (let i = 0; i < 30; i++) eng.tick();
  const reset = eng.reset();
  assert.deepEqual(reset, initial, 'reset 返回值应等于初始快照');
  assert.deepEqual(eng.snapshot(), initial, 'reset 后 snapshot 应等于初始快照');
  const fresh = createEngine({ seed: 20261110 });
  assert.deepEqual(reset, fresh.snapshot(), 'reset 后应与全新引擎初始状态一致');
  for (let i = 0; i < 6; i++) {
    assert.deepEqual(eng.tick(), fresh.tick(), `reset 后第 ${i} 次 tick 应与全新引擎一致`);
  }
});
