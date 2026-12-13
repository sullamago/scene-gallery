(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Charts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';

  // 任何进入 SVG 的数字都先经过 finite/r，杜绝 NaN / Infinity / undefined 泄漏。
  function finite(v, fb) {
    const x = Number(v);
    return Number.isFinite(x) ? x : (fb === undefined ? 0 : fb);
  }
  function r(v) {
    const x = finite(v, 0);
    return String(Math.round(x * 100) / 100);
  }
  function escapeXml(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
  // 属性值（颜色等）同样转义，避免注入与 undefined 泄漏。
  function attr(v) {
    return escapeXml(v);
  }
  // SVG 外壳：所有图表共用，保证 xmlns / viewBox 恒存在。
  function shell(inner, w, h, extra) {
    const W = r(w), H = r(h);
    const ex = extra ? ' ' + extra : '';
    return `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"${ex}>${inner}</svg>`;
  }
  // 比例尺：自适应数据并留 10% 余量，恒保证 hi > lo（分母不为 0）。
  function domain(vals, min, max) {
    const lo0 = vals.length ? Math.min.apply(null, vals) : 0;
    const hi0 = vals.length ? Math.max.apply(null, vals) : 1;
    const span = hi0 - lo0;
    const pad = (span || Math.abs(hi0) || 1) * 0.1;
    let lo = (min !== undefined && min !== null) ? finite(min) : lo0 - pad;
    let hi = (max !== undefined && max !== null) ? finite(max) : hi0 + pad;
    if (hi <= lo) hi = lo + 1;
    return { lo: lo, hi: hi };
  }
  // 把数值序列映射为绘图坐标点（折线 / 迷你图共用）。
  function pointsOf(vals, lo, hi, w, h, padX, padY) {
    const W = finite(w, 300), H = finite(h, 100);
    const plotW = Math.max(0, W - padX * 2);
    const plotH = Math.max(0, H - padY * 2);
    const span = hi - lo; // domain 保证 > 0
    const n = vals.length;
    return vals.map(function (v, i) {
      const x = n <= 1 ? padX + plotW / 2 : padX + (i / (n - 1)) * plotW;
      const y = padY + plotH - ((finite(v, 0) - lo) / span) * plotH;
      return { x: x, y: y };
    });
  }
  function linePath(pts) {
    if (!pts.length) return '';
    return 'M ' + pts.map(function (p) { return r(p.x) + ' ' + r(p.y); }).join(' L ');
  }
  function areaPath(pts, baseY) {
    if (!pts.length) return '';
    const first = pts[0], last = pts[pts.length - 1];
    return linePath(pts) +
      ' L ' + r(last.x) + ' ' + r(baseY) +
      ' L ' + r(first.x) + ' ' + r(baseY) + ' Z';
  }
  function gridLines(grid, w, h, padX, padY, stroke) {
    let g = Math.floor(finite(grid, 3));
    if (g < 0) g = 0;
    const W = finite(w, 300), H = finite(h, 100);
    const plotH = Math.max(0, H - padY * 2);
    const out = [];
    for (let i = 0; i < g; i++) {
      const gy = padY + ((i + 1) / (g + 1)) * plotH;
      out.push(`<line class="lc-grid" x1="${r(padX)}" y1="${r(gy)}" x2="${r(W - padX)}" y2="${r(gy)}" stroke="${stroke}" stroke-opacity="0.18" />`);
    }
    return out.join('');
  }
  function rect(x, y, w, h, fill) {
    return `<rect class="bc-bar" x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" fill="${fill}" />`;
  }

  function lineChart(opts) {
    opts = opts || {};
    const width = finite(opts.width, 300);
    const height = finite(opts.height, 100);
    const color = attr(opts.color === undefined ? '#00d4ff' : opts.color);
    const fill = opts.fill === undefined ? true : !!opts.fill;
    const grid = opts.grid === undefined ? 3 : opts.grid;
    const vals = (opts.values || []).map(function (v) { return finite(v, 0); });
    const d = domain(vals, opts.min, opts.max);
    const padX = 2, padY = 4;
    const pts = pointsOf(vals, d.lo, d.hi, width, height, padX, padY);
    const baseY = height - padY;
    let inner = '';
    inner += gridLines(grid, width, height, padX, padY, color);
    if (fill) {
      inner += `<path class="lc-area" d="${areaPath(pts, baseY)}" fill="${color}" fill-opacity="0.15" stroke="none" />`;
    }
    inner += `<path class="lc-line" d="${linePath(pts)}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />`;
    const tip = pts.length ? pts[pts.length - 1] : { x: width / 2, y: height / 2 };
    inner += `<circle class="lc-tip" cx="${r(tip.x)}" cy="${r(tip.y)}" r="3" fill="${color}" />`;
    return shell(inner, width, height);
  }

  function barChart(opts) {
    opts = opts || {};
    const width = finite(opts.width, 300);
    const height = finite(opts.height, 120);
    const color = attr(opts.color === undefined ? '#00d4ff' : opts.color);
    const secColor = attr(opts.secondaryColor === undefined ? '#ffb648' : opts.secondaryColor);
    const vals = (opts.values || []).map(function (v) { return finite(v, 0); });
    const labels = (opts.labels || []).map(function (l) { return escapeXml(l); });
    const sec = opts.secondaryValues
      ? opts.secondaryValues.map(function (v) { return finite(v, 0); })
      : null;
    const pairs = sec ? 2 : 1;
    const dataMax = Math.max.apply(null, vals.concat(sec || []).concat([0]));
    const hi = (opts.max !== undefined && opts.max !== null) ? finite(opts.max) : dataMax;
    const top = hi > 0 ? hi : 1;
    const padTop = 6, padBottom = 14, padX = 4, gap = 2;
    const plotH = Math.max(0, height - padTop - padBottom);
    const groups = vals.length;
    const groupW = groups ? width / groups : width;
    const barW = Math.max(0, (groupW - padX * 2 - gap * (pairs - 1)) / pairs);
    let inner = '';
    for (let i = 0; i < groups; i++) {
      const gx = i * groupW + padX;
      const h1 = (Math.max(0, vals[i]) / top) * plotH;
      inner += rect(gx, padTop + plotH - h1, barW, h1, color);
      if (sec) {
        const sv = sec[i] === undefined ? 0 : sec[i];
        const h2 = (Math.max(0, sv) / top) * plotH;
        inner += rect(gx + barW + gap, padTop + plotH - h2, barW, h2, secColor);
      }
    }
    const lGroups = labels.length;
    const labelW = lGroups ? width / lGroups : width;
    for (let j = 0; j < lGroups; j++) {
      const lx = j * labelW + labelW / 2;
      inner += `<text class="bc-label" x="${r(lx)}" y="${r(height - 4)}" text-anchor="middle" font-size="10" fill="${color}">${labels[j]}</text>`;
    }
    return shell(inner, width, height);
  }

  function donut(opts) {
    opts = opts || {};
    const size = finite(opts.size, 120);
    const thickness = finite(opts.thickness, 14);
    const segs = opts.segments || [];
    const radius = Math.max(0, (size - thickness) / 2);
    const c = 2 * Math.PI * radius; // 有限值
    const cx = size / 2, cy = size / 2;
    const total = segs.reduce(function (s, g) {
      return s + Math.max(0, finite(g && g.value, 0));
    }, 0);
    const firstColor = attr(
      segs.length && segs[0] && segs[0].color !== undefined
        ? segs[0].color : '#00d4ff'
    );
    let acc = 0;
    let inner = '';
    for (let i = 0; i < segs.length; i++) {
      const g = segs[i] || {};
      const v = Math.max(0, finite(g.value, 0));
      const frac = total > 0 ? v / total : 0;
      const len = frac * c;
      const col = attr(g.color === undefined ? '#00d4ff' : g.color);
      inner += `<circle class="dn-seg" cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}" fill="none" stroke="${col}" stroke-width="${r(thickness)}" stroke-dasharray="${r(len)} ${r(c - len)}" stroke-dashoffset="${r(-acc)}" transform="rotate(-90 ${r(cx)} ${r(cy)})" />`;
      acc += len;
    }
    inner += `<text class="dn-label" x="${r(cx)}" y="${r(cy - 4)}" text-anchor="middle" font-size="10" fill="${firstColor}">${escapeXml(opts.centerLabel)}</text>`;
    inner += `<text class="dn-value" x="${r(cx)}" y="${r(cy + 12)}" text-anchor="middle" font-size="14" fill="${firstColor}">${escapeXml(opts.centerValue)}</text>`;
    return shell(inner, size, size);
  }

  function ring(opts) {
    opts = opts || {};
    const value = finite(opts.value, 0);
    const max = finite(opts.max, 100);
    const size = finite(opts.size, 110);
    const thickness = finite(opts.thickness, 9);
    const color = attr(opts.color === undefined ? '#00d4ff' : opts.color);
    const label = escapeXml(opts.label === undefined ? '' : opts.label);
    const rawUnit = opts.unit === undefined ? '%' : opts.unit;
    const radius = Math.max(0, (size - thickness) / 2);
    const c = 2 * Math.PI * radius;
    const cx = size / 2, cy = size / 2;
    const frac = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
    const len = frac * c;
    let inner = '';
    inner += `<circle class="rg-track" cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}" fill="none" stroke="${color}" stroke-opacity="0.22" stroke-width="${r(thickness)}" />`;
    inner += `<circle class="rg-value" cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}" fill="none" stroke="${color}" stroke-width="${r(thickness)}" stroke-linecap="round" stroke-dasharray="${r(len)} ${r(c - len)}" transform="rotate(-90 ${r(cx)} ${r(cy)})" />`;
    // 字号随圆环尺寸缩放，避免小圆环里的数字挤出内圈
    const numSize = Math.max(11, Math.min(18, Math.round(size * 0.19)));
    inner += `<text class="rg-number" x="${r(cx)}" y="${r(cy + 6)}" text-anchor="middle" font-size="${r(numSize)}" fill="${color}">${escapeXml(r(value) + String(rawUnit))}</text>`;
    if (label) {
      inner += `<text class="rg-label" x="${r(cx)}" y="${r(cy - 13)}" text-anchor="middle" font-size="9" fill="${color}">${label}</text>`;
    }
    return shell(inner, size, size);
  }

  function sparkline(opts) {
    opts = opts || {};
    const width = finite(opts.width, 100);
    const height = finite(opts.height, 28);
    const color = attr(opts.color === undefined ? '#00d4ff' : opts.color);
    const vals = (opts.values || []).map(function (v) { return finite(v, 0); });
    const d = domain(vals, undefined, undefined);
    const pts = pointsOf(vals, d.lo, d.hi, width, height, 1, 2);
    const ptsStr = pts.map(function (p) { return r(p.x) + ',' + r(p.y); }).join(' ');
    const inner = `<polyline class="sp-line" points="${ptsStr}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />`;
    // 迷你图宽度会随容器拉伸，禁用保持宽高比以免出现视觉断口/留白
    return shell(inner, width, height, 'preserveAspectRatio="none"');
  }

  return {
    escapeXml: escapeXml,
    lineChart: lineChart,
    barChart: barChart,
    donut: donut,
    ring: ring,
    sparkline: sparkline
  };
});
