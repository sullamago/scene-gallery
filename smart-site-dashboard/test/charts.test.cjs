'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/charts.js');

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const BAD = /NaN|undefined|Infinity/;

function assertShell(str, w, h) {
  assert.equal(typeof str, 'string', '返回值是字符串');
  assert.ok(str.startsWith('<svg'), '以 <svg 开头');
  assert.ok(str.includes(NS), '包含 xmlns');
  assert.ok(str.includes('viewBox='), '包含 viewBox');
  assert.ok(
    str.includes('viewBox="0 0 ' + w + ' ' + h + '"'),
    'viewBox 含 0 0 ' + w + ' ' + h
  );
  assert.ok(str.includes('</svg>'), '含闭合 </svg>');
  assert.ok(!BAD.test(str), '不含 NaN/undefined/Infinity');
}

function count(str, cls) {
  return (str.match(new RegExp('class="' + cls + '"', 'g')) || []).length;
}

// ---------- escapeXml ----------

test('escapeXml 转义 & < > " \' 五种 XML 字符', () => {
  assert.equal(C.escapeXml('&<>"\''), '&amp;&lt;&gt;&quot;&apos;');
});

test('escapeXml 普通文本保持不变，null/undefined 返回空串', () => {
  assert.equal(C.escapeXml('hello 123'), 'hello 123');
  assert.equal(C.escapeXml(null), '');
  assert.equal(C.escapeXml(undefined), '');
});

test('escapeXml 拼接文本后不残留裸 & 与 <', () => {
  const out = C.escapeXml('a & b < c > "d" \'e\'');
  assert.ok(out.includes('&amp;'));
  assert.ok(out.includes('&lt;'));
  assert.ok(out.includes('&gt;'));
  assert.ok(out.includes('&quot;'));
  assert.ok(out.includes('&apos;'));
  assert.ok(!out.includes('< c'));
});

// ---------- lineChart ----------

test('lineChart 默认输出合法 SVG 外壳并含 lc-line/lc-area/lc-grid/lc-tip', () => {
  const s = C.lineChart({ values: [1, 3, 2, 5, 4] });
  assertShell(s, 300, 100);
  assert.ok(s.includes('class="lc-line"'), '含 lc-line path');
  assert.ok(s.includes('class="lc-area"'), 'fill 默认 true 含 lc-area');
  assert.ok(s.includes('class="lc-grid"'), '含 lc-grid line');
  assert.ok(s.includes('class="lc-tip"'), '含 lc-tip circle');
});

test('lineChart grid 参数决定 lc-grid 数量', () => {
  const s = C.lineChart({ values: [1, 2, 3], grid: 5 });
  assertShell(s, 300, 100);
  assert.equal(count(s, 'lc-grid'), 5);
});

test('lineChart fill=false 时不输出 lc-area', () => {
  const s = C.lineChart({ values: [1, 2, 3], fill: false });
  assertShell(s, 300, 100);
  assert.ok(!s.includes('class="lc-area"'));
  assert.ok(s.includes('class="lc-line"'));
});

test('lineChart width/height/color 参数覆盖进 viewBox 与 stroke', () => {
  const s = C.lineChart({ values: [1, 2, 3], width: 420, height: 150, color: '#abcdef' });
  assertShell(s, 420, 150);
  assert.ok(s.includes('viewBox="0 0 420 150"'), 'viewBox 含 420');
  assert.ok(s.includes('#abcdef'), '自定义颜色出现在 stroke/fill');
});

test('lineChart 空数组与单点合法且无 NaN/undefined', () => {
  for (const vals of [[], [7]]) {
    const s = C.lineChart({ values: vals });
    assertShell(s, 300, 100);
    assert.ok(!BAD.test(s));
    assert.ok(s.includes('class="lc-line"'));
    assert.ok(s.includes('class="lc-tip"'));
  }
});

test('lineChart 指定 min/max 与 grid=2 生效', () => {
  const s = C.lineChart({ values: [1, 2, 3], min: 0, max: 10, grid: 2 });
  assertShell(s, 300, 100);
  assert.equal(count(s, 'lc-grid'), 2);
});

// ---------- barChart ----------

test('barChart 无 secondaryValues 时 bc-bar 数量 = values.length，label 各一个 text', () => {
  const s = C.barChart({ labels: ['A', 'B', 'C'], values: [3, 5, 2] });
  assertShell(s, 300, 120);
  assert.equal(count(s, 'bc-bar'), 3);
  assert.equal((s.match(/<text/g) || []).length, 3);
  assert.ok(s.includes('>A<'));
});

test('barChart 有 secondaryValues 时 bc-bar 数量 = values.length*2', () => {
  const s = C.barChart({ labels: ['A', 'B'], values: [3, 4], secondaryValues: [2, 1] });
  assertShell(s, 300, 120);
  assert.equal(count(s, 'bc-bar'), 4);
});

test('barChart label 中的 XML 特殊字符经 escapeXml 转义', () => {
  const s = C.barChart({ labels: ['a&b', '<x>'], values: [1, 2] });
  assertShell(s, 300, 120);
  assert.ok(s.includes('a&amp;b'));
  assert.ok(s.includes('&lt;x&gt;'));
  assert.ok(!s.includes('<x>'));
});

test('barChart max/颜色/尺寸参数覆盖生效', () => {
  const s = C.barChart({
    labels: ['A'], values: [5], max: 10,
    width: 420, height: 200, color: '#112233', secondaryColor: '#445566',
    secondaryValues: [2]
  });
  assertShell(s, 420, 200);
  assert.ok(s.includes('#112233'));
  assert.ok(s.includes('#445566'));
});

test('barChart 空输入合法且无 NaN/undefined', () => {
  const s = C.barChart({ labels: [], values: [] });
  assertShell(s, 300, 120);
  assert.equal(count(s, 'bc-bar'), 0);
});

// ---------- donut ----------

test('donut 每段一个 dn-seg 且含 stroke-dasharray，中心文本与 size/颜色覆盖', () => {
  const s = C.donut({
    segments: [
      { name: 'a', value: 3, color: '#f00' },
      { name: 'b', value: 1, color: '#0f0' }
    ],
    size: 160, thickness: 20, centerLabel: '合计', centerValue: '4'
  });
  assertShell(s, 160, 160);
  assert.equal(count(s, 'dn-seg'), 2);
  assert.ok(s.includes('stroke-dasharray'));
  assert.ok(s.includes('合计'));
  assert.ok(s.includes('4'));
  assert.ok(s.includes('#f00'));
});

test('donut 空 segments 合法且无 NaN/undefined', () => {
  const s = C.donut({ segments: [] });
  assertShell(s, 120, 120);
  assert.equal(count(s, 'dn-seg'), 0);
  assert.ok(!BAD.test(s));
});

test('donut value=0 的段不产生 NaN 且仍输出该段', () => {
  const s = C.donut({ segments: [{ name: 'z', value: 0, color: '#abc' }] });
  assertShell(s, 120, 120);
  assert.equal(count(s, 'dn-seg'), 1);
  assert.ok(!BAD.test(s));
});

test('donut 中心文本经 escapeXml 转义', () => {
  const s = C.donut({ segments: [], centerLabel: 'a&b', centerValue: '<v>' });
  assert.ok(s.includes('a&amp;b'));
  assert.ok(s.includes('&lt;v&gt;'));
  assert.ok(!s.includes('<v>'));
});

// ---------- ring ----------

test('ring 含 rg-track / rg-value(stroke-dasharray) 与中心数值、label、unit 文本', () => {
  const s = C.ring({ value: 42, max: 100, label: 'CPU', unit: '%' });
  assertShell(s, 110, 110);
  assert.ok(s.includes('class="rg-track"'));
  assert.ok(s.includes('class="rg-value"'));
  assert.ok(s.includes('stroke-dasharray'));
  assert.ok(s.includes('CPU'));
  assert.ok(s.includes('%'));
  assert.ok(s.includes('42'));
});

test('ring value=0 且 max=0 时合法无 NaN', () => {
  const s = C.ring({ value: 0, max: 0 });
  assertShell(s, 110, 110);
  assert.ok(s.includes('class="rg-value"'));
});

test('ring color/size/thickness 参数覆盖进 viewBox 与 stroke', () => {
  const s = C.ring({ value: 5, max: 10, size: 200, thickness: 12, color: '#ff0000' });
  assertShell(s, 200, 200);
  assert.ok(s.includes('#ff0000'));
});

test('ring 数值文本经 escapeXml（unit 中的 & 被转义）', () => {
  const s = C.ring({ value: 3, unit: 'a&b' });
  assert.ok(s.includes('a&amp;b'));
  assert.ok(!BAD.test(s));
});

// ---------- sparkline ----------

test('sparkline 含 sp-line polyline(points)，width/height/color 覆盖进 viewBox 与 stroke', () => {
  const s = C.sparkline({ values: [1, 3, 2, 4], width: 420, height: 40, color: '#123456' });
  assertShell(s, 420, 40);
  assert.ok(s.includes('class="sp-line"'));
  assert.ok(s.includes('points='));
  assert.ok(s.includes('#123456'));
});

test('sparkline 空数组合法且 points 无 NaN/undefined', () => {
  const s = C.sparkline({ values: [] });
  assertShell(s, 100, 28);
  assert.ok(s.includes('class="sp-line"'));
  assert.ok(s.includes('points=""'));
});
