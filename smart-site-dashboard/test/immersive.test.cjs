/* ============================================================
   全景视角（沉浸模式）回归
   进入后只保留全景底图 + 一个返回按钮；相机状态与漫游能力不变。
   ============================================================ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadImmersive() {
  const file = path.join(ROOT, 'js', 'immersive.js');
  assert.ok(fs.existsSync(file), 'js/immersive.js 未创建');
  return require(file);
}

// 取某个选择器所在规则块的声明内容
function declOf(css, selector) {
  const at = css.indexOf(selector);
  if (at < 0) return '';
  // 开括号在「选择器之后」；用 lastIndexOf('{', at) 会拿到上一条规则的声明
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

function fakeEl(initial) {
  const set = new Set(initial || []);
  return {
    set,
    classList: {
      toggle(cls, on) { if (on) set.add(cls); else set.delete(cls); },
      contains(cls) { return set.has(cls); },
    },
  };
}

/* ---------------- 1. 纯状态机 ---------------- */
test('reduce(enter)：未激活时进入沉浸态', () => {
  const I = loadImmersive();
  assert.deepEqual(I.reduce({ active: false }, 'enter'), { active: true });
});

test('reduce(exit)：激活时退出沉浸态', () => {
  const I = loadImmersive();
  assert.deepEqual(I.reduce({ active: true }, 'exit'), { active: false });
});

test('reduce(toggle)：两个方向都能翻转', () => {
  const I = loadImmersive();
  assert.deepEqual(I.reduce({ active: false }, 'toggle'), { active: true });
  assert.deepEqual(I.reduce({ active: true }, 'toggle'), { active: false });
});

test('reduce(esc)：仅激活时退出，未激活时保持不动', () => {
  const I = loadImmersive();
  assert.deepEqual(I.reduce({ active: true }, 'esc'), { active: false });
  assert.deepEqual(I.reduce({ active: false }, 'esc'), { active: false });
});

test('reduce：重复 enter / exit 幂等，未知 action 不改变状态', () => {
  const I = loadImmersive();
  assert.deepEqual(I.reduce({ active: true }, 'enter'), { active: true });
  assert.deepEqual(I.reduce({ active: false }, 'exit'), { active: false });
  assert.deepEqual(I.reduce({ active: true }, 'nope'), { active: true });
  assert.deepEqual(I.reduce({ active: false }, undefined), { active: false });
});

test('reduce：纯函数，不修改入参', () => {
  const I = loadImmersive();
  const before = { active: false };
  const after = I.reduce(before, 'enter');
  assert.deepEqual(before, { active: false });
  assert.notEqual(after, before);
});

test('apply：把状态同步成 body 的 is-immersive class', () => {
  const I = loadImmersive();
  const el = fakeEl();
  I.apply(el, { active: true });
  assert.ok(el.classList.contains('is-immersive'));
  I.apply(el, { active: false });
  assert.ok(!el.classList.contains('is-immersive'));
  I.apply(el, { active: true });
  I.apply(el, { active: true });
  assert.ok(el.classList.contains('is-immersive'), '重复进入不应清掉 class');
});

/* ---------------- 2. HTML 契约 ---------------- */
test('入口按钮：全景视角紧跟在视角复位之后，同在 center-tools 内', () => {
  const html = read('index.html');
  const toolsAt = html.indexOf('class="center-tools"');
  assert.ok(toolsAt > 0, '缺少 center-tools');
  const tools = html.slice(toolsAt, html.indexOf('</div>', toolsAt));
  const resetAt = tools.indexOf('id="btnResetView"');
  const immersiveAt = tools.indexOf('id="btnImmersive"');
  assert.ok(resetAt > 0, '缺少视角复位按钮');
  assert.ok(immersiveAt > resetAt, '全景视角按钮必须在视角复位按钮之后');
  // 按 <button> 顺序判断「紧邻」，避免切片把新按钮自身的开标签算进去
  const ids = Array.from(tools.matchAll(/<button\b[^>]*\bid="([^"]+)"/gi), (m) => m[1]);
  assert.equal(ids[ids.indexOf('btnResetView') + 1], 'btnImmersive',
    '两个按钮之间不应插入别的按钮');
  assert.ok(/<button[^>]*id="btnImmersive"/.test(html),
    '入口按钮应与全站一致使用小写 button 标签');
  assert.ok(tools.slice(immersiveAt).includes('全景视角'), '入口按钮文案不符');
});

test('返回按钮：位于 .bg-layer 内，白名单规则不会误伤', () => {
  const html = read('index.html');
  const layer = html.slice(html.indexOf('<div class="bg-layer">'),
    html.indexOf('<div class="bg-vignette">'));
  assert.ok(layer.includes('id="btnExitImmersive"'), '返回按钮不在全景图层内');
  assert.ok(layer.includes('class="pano-exit"'), '返回按钮缺少 pano-exit 样式类');
  assert.ok(layer.includes('退出全景'), '返回按钮缺少返回文案');
  assert.ok(layer.includes('ESC'), '返回按钮未提示 ESC 快捷键');
});

test('脚本顺序：immersive.js 在 app.js 之前引入', () => {
  const html = read('index.html');
  const i = html.indexOf('js/immersive.js');
  const a = html.indexOf('js/app.js');
  assert.ok(i > 0, '未引入 js/immersive.js');
  assert.ok(a > 0, '未引入 js/app.js');
  assert.ok(i < a, 'app.js 会先执行，拿不到 window.Immersive');
});

test('分组登记：所有需隐藏的界面元素都带 data-exit，左右分组正确', () => {
  const html = read('index.html');
  const groups = {
    left: ['class="col col-left"', 'class="hud-left"', 'class="video-dock"', 'class="mode-switch"'],
    right: ['class="col col-right"', 'class="cam-rail"', 'class="center-tools"'],
    fade: ['class="topbar"', 'class="ticker"', 'class="center-summary"', 'class="hotspot-card"',
      'class="drag-hint"', 'class="hydro-strip"', 'class="hotspot-layer"', 'class="pano-mesh"',
      'class="bg-vignette"', 'class="bg-grid"', 'class="bg-scanline"',
      'class="corner corner-tl"', 'class="corner corner-tr"',
      'class="corner corner-bl"', 'class="corner corner-br"'],
    keep: ['class="main-grid"', 'class="center"', 'class="center-top"'],
  };
  Object.keys(groups).forEach((g) => groups[g].forEach((token) => {
    const at = html.indexOf(token);
    assert.ok(at > 0, '找不到元素 ' + token);
    const tag = html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1);
    assert.ok(tag.includes('data-exit="' + g + '"'),
      token + ' 应属于 ' + g + ' 组，实际标签: ' + tag.slice(0, 140));
  }));

  // 白名单保留的元素绝不能被登记成退出元素，否则全景底图会跟着滑走
  ['class="bg-layer"', 'class="pano-view"', 'class="pano-img is-active"',
    'class="pano-img"', 'class="pano-exit"'].forEach((token) => {
    const at = html.indexOf(token);
    assert.ok(at > 0, '找不到保留元素 ' + token);
    const tag = html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1);
    assert.ok(!tag.includes('data-exit='), token + ' 不应参与退场动画');
  });
});

/* ---------------- 3. CSS 契约（v2：动画退场） ---------------- */
test('退场动画：0.6s 过渡，左右两组同距反向，中间组原地淡出', () => {
  const css = read('css/style.css');
  assert.ok(css.includes('--exit-x:2000px'),
    '缺少舞台级滑出距离（按元素自身宽度百分比位移会让窄元素留在屏幕内）');
  assert.match(css, /\[data-exit\]\{[^}]*transition:transform \.6s[^}]*opacity \.6s[^}]*width \.3s/,
    '统一过渡必须是 0.6s transform/opacity，且保留 width .3s 不破坏 video-dock 折叠');

  const left = declOf(css, 'body.is-immersive [data-exit="left"]');
  assert.ok(left.includes('translateX(calc(-1*var(--exit-x)))'), '左组未向左滑出');
  assert.ok(left.includes('opacity:0'), '左组未淡出');

  const right = declOf(css, 'body.is-immersive [data-exit="right"]');
  assert.ok(right.includes('translateX(var(--exit-x))'), '右组未向右滑出');
  assert.ok(right.includes('opacity:0'), '右组未淡出');

  const fade = declOf(css, 'body.is-immersive [data-exit="fade"]');
  assert.ok(fade.includes('opacity:0'), '中间组未淡出');
  assert.ok(!fade.includes('transform'), '中间组应原地淡出，不做位移');
});

test('隐藏必须彻底：visibility 延迟隐藏（挡住 Tab 聚焦），退出时立即恢复', () => {
  const css = read('css/style.css');
  const base = declOf(css, '[data-exit]{');
  assert.ok(base.includes('visibility:visible'), '基础态必须 visibility:visible');
  assert.ok(base.includes('visibility 0s linear 0s'),
    '退出时 visibility 必须零延迟恢复，否则反向滑入期间元素仍不可见');
  const hidden = declOf(css, 'body.is-immersive [data-exit]:not([data-exit="keep"])');
  assert.ok(hidden.includes('visibility:hidden'),
    '只靠 opacity:0 + pointer-events:none 挡不住键盘，隐形按钮仍可被 Tab 聚焦并改状态');
  assert.ok(hidden.includes('visibility 0s linear .6s'),
    '进入时 visibility 必须延迟 .6s，否则滑出动画会被瞬间切掉');
});

test('keep 容器在沉浸态关闭 pointer-events：顶部条不能挡住全景拖拽', () => {
  const css = read('css/style.css');
  assert.ok(css.includes('body.is-immersive [data-exit="keep"]{pointer-events:none}'),
    '.center-top 由 .center>* 拿到 pointer-events:auto，会命中 initDrag 的 ignored 列表');
});

test('淡出与滑出同为 0.6s ease-out 曲线', () => {
  const css = read('css/style.css');
  assert.ok(declOf(css, '[data-exit]{').includes('opacity .6s cubic-bezier(.22,.61,.36,1)'),
    'opacity 不能用默认 ease，应与 transform 同曲线');
});

test('不再直接隐藏：沉浸态规则里不得出现 display:none', () => {
  const css = read('css/style.css');
  const block = css.slice(css.indexOf('/* ---------------- 沉浸模式'));
  const rules = block.match(/body\.is-immersive[^{]*\{[^}]*\}/g) || [];
  assert.ok(rules.length >= 5, '沉浸态规则数量异常');
  rules.forEach((r) => assert.ok(!r.includes('display:none'),
    '发现瞬间隐藏规则（display 不能过渡）: ' + r.slice(0, 100)));
});

test('兜底网与 pointer-events：未登记的新 UI 也会淡出，隐藏期间不可点击', () => {
  const css = read('css/style.css');
  [
    'body.is-immersive #stage > :not(.bg-layer):not([data-exit])',
    'body.is-immersive .main-grid > :not([data-exit])',
    'body.is-immersive .center > :not([data-exit])',
    'body.is-immersive .center-top > :not([data-exit])',
  ].forEach((sel) => assert.ok(css.includes(sel), '缺少兜底选择器 ' + sel));
  assert.ok(css.includes('body.is-immersive [data-exit]:not([data-exit="keep"]) *{pointer-events:none}'),
    '未禁用退出元素后代的 pointer-events（.center>* / .main-grid>* 会重新变成 auto）');
});

test('返回按钮：默认隐藏，沉浸态 0.6s 淡入下滑', () => {
  const css = read('css/style.css');
  assert.ok(declOf(css, '.pano-exit{').includes('display:none'),
    '默认样式必须隐藏返回按钮');
  const decl = declOf(css, 'body.is-immersive .pano-exit');
  assert.ok(decl.includes('display:flex'), '沉浸态必须显示返回按钮');
  assert.ok(decl.includes('animation:panoExitIn .6s'), '返回按钮缺少 0.6s 淡入动画');
  assert.match(css, /@keyframes panoExitIn\{/, '缺少 panoExitIn 关键帧');
});

/* ---------------- 4. JS / 构建契约 ---------------- */
test('app.js：setImmersive 走纯状态机，三个入口都被绑定', () => {
  const src = read('js/app.js');
  assert.ok(src.includes('const Immersive = window.Immersive;'), '未引入 Immersive 模块');
  assert.ok(src.includes('function setImmersive('), '缺少 setImmersive');
  ['btnImmersive', 'btnExitImmersive'].forEach((id) =>
    assert.ok(src.includes("$('" + id + "').addEventListener('click'"), '未绑定 ' + id));
  assert.ok(src.includes("addEventListener('keydown'"), '未绑定键盘事件');
  assert.ok(src.includes("e.key === 'Escape'"), '未处理 ESC');
  assert.ok(src.includes('Immersive.reduce('), '未使用纯状态机');
  assert.ok(src.includes('Immersive.apply(document.body'), '未把状态同步到 body');
});

test('app.js：进入/退出不复位镜头、不改漫游与图层状态', () => {
  const src = read('js/app.js');
  const at = src.indexOf('function setImmersive(');
  assert.ok(at > 0, '缺少 setImmersive');
  const block = src.slice(at, at + 400);
  ['setCameraPoint', 'zoom =', 'bgx =', 'py =', 'cruise =', 'twin =', 'paused =']
    .forEach((frag) => assert.ok(!block.includes(frag),
      'setImmersive 不该改动 ' + frag + '（会破坏当前视角）'));
});

test('沉浸态跳过图表重绘：UI 不展示数据，避免隐藏期间无效重绘', () => {
  const src = read('js/app.js');
  const at = src.indexOf('function render(s)');
  assert.ok(at > 0, '找不到 render()');
  const block = src.slice(at, src.indexOf('/* ---------------- 启动', at));
  assert.match(block, /if\s*\(!immersive\.active\)\s*renderCharts\(s\)/,
    'render() 必须跳过沉浸态图表重绘（v2 起为性能兜底）');
});

test('build.py / package.json：新模块进入产物与语法门禁', () => {
  const build = read('build.py');
  const pkg = read('package.json');
  assert.ok(build.includes("'js/immersive.js'"), 'build.py 的 TEXT_FILES 未包含新模块');
  assert.ok(pkg.includes('js/immersive.js'), 'npm run check 未覆盖新模块');
});
