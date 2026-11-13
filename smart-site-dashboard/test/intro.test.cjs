/* ============================================================
   页面开场动画（飞跃大坝）回归
   每次加载都播放 H.264 视频；首帧海报兜底防止黑屏；
   播完 / 跳过 / 报错 / 超时都必须放行，绝不把页面卡在遮罩里。
   ============================================================ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readBuf = (rel) => fs.readFileSync(path.join(ROOT, rel));
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function loadIntro() {
  const file = path.join(ROOT, 'js', 'intro.js');
  assert.ok(fs.existsSync(file), 'js/intro.js 未创建');
  return require(file); // UMD：Node 里必须能安全加载，不得触碰 document
}

// 取某个选择器所在规则块的声明内容（精确以 "{" 结尾，避免命中后代选择器）
function declOf(css, selector) {
  const at = css.indexOf(selector + '{');
  if (at < 0) return '';
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

/* ---------------- 1. 纯状态机 ---------------- */
test('Intro 导出 PHASE / 时长常量 / reduce / start', () => {
  const I = loadIntro();
  assert.deepEqual(I.PHASE, {
    BOOT: 'boot', BOOTFX: 'bootfx',
    LOADING: 'loading', PLAYING: 'playing', LEAVING: 'leaving', DONE: 'done',
  });
  assert.equal(I.FADE_MS, 400, '淡出必须 400ms，与 CSS .4s 一致');
  assert.equal(I.LOAD_TIMEOUT_MS, 3000, '加载超时必须 3000ms');
  assert.equal(typeof I.reduce, 'function');
  assert.equal(typeof I.start, 'function');
});

test('reduce(playing)：仅 loading → playing', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'loading' }, 'playing'), { phase: 'playing' });
  assert.deepEqual(I.reduce({ phase: 'playing' }, 'playing'), { phase: 'playing' });
  assert.deepEqual(I.reduce({ phase: 'leaving' }, 'playing'), { phase: 'leaving' });
});

test('reduce：空 state 视为 loading', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce(undefined, 'playing'), { phase: 'playing' });
  assert.deepEqual(I.reduce(null, 'timeout'), { phase: 'leaving' });
});

test('reduce(ended / skip)：loading 或 playing 都进入 leaving', () => {
  const I = loadIntro();
  for (const ev of ['ended', 'skip']) {
    assert.deepEqual(I.reduce({ phase: 'loading' }, ev), { phase: 'leaving' }, ev);
    assert.deepEqual(I.reduce({ phase: 'playing' }, ev), { phase: 'leaving' }, ev);
    assert.deepEqual(I.reduce({ phase: 'leaving' }, ev), { phase: 'leaving' }, ev + ' 幂等');
  }
});

test('reduce(error)：loading / playing 都进入 leaving，绝不卡住', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'loading' }, 'error'), { phase: 'leaving' });
  assert.deepEqual(I.reduce({ phase: 'playing' }, 'error'), { phase: 'leaving' });
  assert.deepEqual(I.reduce({ phase: 'leaving' }, 'error'), { phase: 'leaving' });
});

test('reduce(timeout)：仅 loading 生效，不能误伤已经开播的视频', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'loading' }, 'timeout'), { phase: 'leaving' });
  assert.deepEqual(I.reduce({ phase: 'playing' }, 'timeout'), { phase: 'playing' });
  assert.deepEqual(I.reduce({ phase: 'leaving' }, 'timeout'), { phase: 'leaving' });
});

test('reduce(finish)：仅 leaving → done', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'leaving' }, 'finish'), { phase: 'done' });
  assert.deepEqual(I.reduce({ phase: 'loading' }, 'finish'), { phase: 'loading' });
  assert.deepEqual(I.reduce({ phase: 'playing' }, 'finish'), { phase: 'playing' });
});

test('reduce：done 对所有事件幂等，未知事件不改变状态', () => {
  const I = loadIntro();
  for (const ev of ['playing', 'ended', 'skip', 'error', 'timeout', 'finish', 'nope', undefined]) {
    assert.deepEqual(I.reduce({ phase: 'done' }, ev), { phase: 'done' }, String(ev));
  }
  assert.deepEqual(I.reduce({ phase: 'playing' }, 'nope'), { phase: 'playing' });
  assert.deepEqual(I.reduce({ phase: 'playing' }, undefined), { phase: 'playing' });
});

test('reduce：纯函数，不修改入参、返回新对象', () => {
  const I = loadIntro();
  const before = Object.freeze({ phase: 'loading' });
  const after = I.reduce(before, 'ended');
  assert.deepEqual(before, { phase: 'loading' });
  assert.notEqual(after, before);
  assert.deepEqual(after, { phase: 'leaving' });
});

/* ---------------- 2. 素材 ---------------- */
test('assets/intro-flyover.mp4 存在且是 H.264 + faststart（无 HEVC 标记）', () => {
  assert.ok(exists('assets/intro-flyover.mp4'), '缺少 H.264 视频');
  const head = readBuf('assets/intro-flyover.mp4').subarray(0, 200 * 1024);
  assert.ok(head.includes(Buffer.from('moov')), 'moov 未前置，无法渐进起播');
  assert.ok(head.includes(Buffer.from('avc1')), '不是 H.264');
  assert.ok(!head.includes(Buffer.from('hev1')) && !head.includes(Buffer.from('hvc1')),
    '仍是 HEVC，浏览器会黑屏');
  assert.ok(readBuf('assets/intro-flyover.mp4').length > 1024 * 1024, '视频疑似截断');
});

test('assets/intro-poster.jpg 是第一帧 JPEG 且体积可控', () => {
  assert.ok(exists('assets/intro-poster.jpg'), '缺少首帧海报');
  const buf = readBuf('assets/intro-poster.jpg');
  assert.equal(buf.subarray(0, 2).toString('hex'), 'ffd8', '不是 JPEG');
  assert.ok(buf.length < 200 * 1024, '海报过大，会拖慢首屏');
});

/* ---------------- 3. index.html 结构 ---------------- */
test('遮罩是 body 直接子元素，位于 #stage 结束之后、脚本之前', () => {
  const html = read('index.html');
  const at = html.indexOf('id="introOverlay"');
  assert.ok(at > 0, '#introOverlay 未创建');
  const afterFooter = html.slice(html.indexOf('</footer>'));
  assert.match(afterFooter, /<\/div>\s*<div class="intro-overlay"/,
    '遮罩必须紧跟 #stage 的闭合 div，不能放进会被缩放的 #stage 内');
  assert.ok(at < html.indexOf('<script src="js/sim.js">'), '遮罩必须在脚本之前就存在于 HTML 里');
});

test('video 具备静音自动播放属性与首帧海报', () => {
  const html = read('index.html');
  const m = html.match(/<video\b[^>]*>/i);
  assert.ok(m, '缺少 <video>');
  const tag = m[0];
  assert.match(tag, /id="introVideo"/);
  assert.match(tag, /\bmuted\b/, '非静音会被浏览器自动播放策略拦截');
  assert.match(tag, /\bplaysinline\b/);
  assert.match(tag, /preload="auto"/);
  assert.match(tag, /poster="assets\/intro-poster\.jpg"/, '必须用首帧海报兜底，不能黑屏');
});

test('video 内是 H.264 source，并有跳过按钮', () => {
  const html = read('index.html');
  assert.match(html, /<source\s+src="assets\/intro-flyover\.mp4"\s+type="video\/mp4"/);
  assert.match(html, /id="btnIntroSkip"/, '缺少跳过按钮');
});

test('js/intro.js 在 immersive.js 之后、app.js 之前加载', () => {
  const html = read('index.html');
  const immersive = html.indexOf('src="js/immersive.js"');
  const intro = html.indexOf('src="js/intro.js"');
  const app = html.indexOf('src="js/app.js"');
  assert.ok(intro > 0, 'js/intro.js 未引入');
  assert.ok(immersive > 0 && intro > immersive, 'intro 必须在 immersive 之后');
  assert.ok(intro < app, 'intro 必须在 app.js 之前，才能先锁住交互');
});

/* ---------------- 4. CSS ---------------- */
test('.intro-overlay 全屏置顶、海报背景、0.4s 淡出过渡', () => {
  const d = declOf(read('css/style.css'), '.intro-overlay');
  assert.ok(d, '缺少 .intro-overlay 规则');
  assert.match(d, /position:\s*fixed/);
  assert.match(d, /inset:\s*0/);
  assert.match(d, /z-index:\s*9999/);
  assert.match(d, /intro-poster\.jpg/, '遮罩背景必须用首帧海报兜底');
  assert.match(d, /transition:\s*opacity\s*\.4s/);
});

test('CSS 海报用 ../assets 相对路径，build.py 才能给它加 ?v=', () => {
  const d = declOf(read('css/style.css'), '.intro-overlay');
  assert.match(d, /\.\.\/assets\/intro-poster\.jpg/,
    'css/style.css 内必须写 ../assets/，否则 dist 里海报没有版本戳');
});

test('.intro-video 铺满视口不露黑边', () => {
  const d = declOf(read('css/style.css'), '.intro-video');
  assert.ok(d, '缺少 .intro-video 规则');
  assert.match(d, /object-fit:\s*cover/);
});

test('.intro-overlay.is-leaving 淡出且不再拦截指针', () => {
  const d = declOf(read('css/style.css'), '.intro-overlay.is-leaving');
  assert.ok(d, '缺少 is-leaving 规则');
  assert.match(d, /opacity:\s*0/);
  assert.match(d, /pointer-events:\s*none/);
});

test('.intro-skip 固定在右上角且可点击', () => {
  const d = declOf(read('css/style.css'), '.intro-skip');
  assert.ok(d, '缺少 .intro-skip 规则');
  assert.match(d, /position:\s*absolute/);
  assert.match(d, /top:/);
  assert.match(d, /right:/);
  assert.match(d, /cursor:\s*pointer/);
});

/* ---------------- 5. js/intro.js 行为契约 ---------------- */
test('intro.js 绑定 playing / ended / error 与 source 的 error', () => {
  const js = read('js/intro.js');
  assert.match(js, /addEventListener\(\s*['"]playing['"]/);
  assert.match(js, /addEventListener\(\s*['"]ended['"]/);
  assert.match(js, /addEventListener\(\s*['"]error['"]/,
    '缺少 error 监听，视频 404 会卡死首屏');
  assert.match(js, /source[\s\S]{0,120}addEventListener\(\s*['"]error['"]/,
    'source 的 error 不会冒泡到 video，必须单独监听');
});

test('intro.js 绑定跳过按钮与 ESC', () => {
  const js = read('js/intro.js');
  assert.match(js, /btnIntroSkip/);
  assert.match(js, /addEventListener\(\s*['"]click['"]/);
  assert.match(js, /addEventListener\(\s*['"]keydown['"]/);
  assert.match(js, /['"]Escape['"]/);
});

test('intro.js 主动 play() 并有 3s 超时兜底', () => {
  const js = read('js/intro.js');
  assert.match(js, /\.play\(\)/);
  assert.match(js, /3000/);
  assert.match(js, /LOAD_TIMEOUT_MS|setTimeout/);
});

test('intro.js 开场锁 inert、放行时恢复，且淡出后移除遮罩', () => {
  const js = read('js/intro.js');
  assert.match(js, /inert\s*=\s*true/, '开场期间必须挡住指针与键盘');
  assert.match(js, /inert\s*=\s*false/, '放行时必须恢复交互');
  assert.match(js, /is-leaving/);
  assert.match(js, /\.remove\(\)/, '淡出结束必须移除遮罩节点');
  assert.match(js, /FADE_MS|400/);
});

test('intro.js 只在浏览器自动 start，Node require 不报错', () => {
  const I = loadIntro();
  assert.equal(typeof I.start, 'function');
  assert.match(read('js/intro.js'), /typeof document/,
    '必须有环境判断，否则 Node 测试/服务端渲染会崩');
});

/* ---------------- 6. 构建与部署 ---------------- */
test('build.py 把 .mp4 纳入资源与 ZIP_STORED 判定，并收录 js/intro.js', () => {
  const py = read('build.py');
  assert.match(py, /ASSET_EXTS\s*=\s*\([^)]*'\.mp4'/, '必须定义含 .mp4 的资源扩展名集合');
  assert.match(py, /ZIP_STORED[^)]*ASSET_EXTS/, 'mp4 已压缩，ZIP 里应原样存储');
  assert.match(py, /TEXT_FILES[\s\S]*'js\/intro\.js'/, 'dist 缺少 js/intro.js');
});

test('package.json 的 check 链包含 js/intro.js', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.check, /js\/intro\.js/);
});

/* ---------------- 9. 开场期间让出算力：后台不做过别人看不见的工作 ---------------- */
test('app.js：开场遮罩存在期间跳过图表重绘与自动巡航（算力让给视频解码）', () => {
  const js = read('js/app.js');
  // 遮罩探测助手
  assert.match(js, /introPlaying\s*=\s*\(\)\s*=>\s*!!document\.getElementById\('introOverlay'\)/,
    '缺少遮罩探测助手');
  // render()：首轮 init 渲染必须完整执行（后台初始化照常），其后遮罩期间跳过
  assert.match(js, /firstRenderDone\s*&&\s*introPlaying\(\)/,
    'render 必须在首轮渲染完成后才对遮罩期间跳过');
  assert.match(js, /if \(hidden\) return/,
    '遮罩期间应整体跳过 render，图表/列表/滚动都不该重绘');
  assert.match(js, /firstRenderDone\s*=\s*true/,
    '首轮渲染完成后必须记账');
  // animationLoop()：遮罩期间暂停巡航
  assert.match(js, /if \(!introPlaying\(\) && cruise/,
    '巡航在遮罩期间必须暂停');
});

test('运行时冒烟：app.js 存在 introPlaying 探测且不影响模块加载', () => {
  // app.js 是 IIFE，无导出；此处只确认源码结构完整可被 node --check（check 门禁覆盖）
  const js = read('js/app.js');
  assert.ok(js.indexOf('function render(') > 0);
  assert.ok(js.indexOf('function animationLoop(') > 0);
});

/* ---------------- 10. 加载等待阶段：缓冲就绪再开播，慢网不卡死 ---------------- */
test('遮罩里有加载等待 UI（spinner + 缓冲百分比）', () => {
  const html = read('index.html');
  const at = html.indexOf('introOverlay');
  const end = html.indexOf('</div>', html.indexOf('btnIntroSkip'));
  const overlayPart = html.slice(at, end);
  assert.match(overlayPart, /id="introLoading"/, '缺少加载容器');
  assert.match(overlayPart, /id="introPct"/, '缺少缓冲百分比元素');
  assert.ok(overlayPart.indexOf('introLoading') < overlayPart.indexOf('btnIntroSound'),
    '加载 UI 应在按钮之前');
});

test('CSS 有加载 UI 样式与 spinner 动画', () => {
  const css = read('css/style.css');
  const loading = declOf(css, '.intro-loading');
  assert.ok(loading, '缺少 .intro-loading 规则');
  assert.match(loading, /display:\s*flex/);
  const spinner = declOf(css, '.intro-spinner');
  assert.ok(spinner, '缺少 .intro-spinner 规则');
  assert.match(spinner, /animation:\s*introSpin/);
  assert.match(css, /@keyframes introSpin/);
});

test('Intro 导出 MAX_WAIT_MS（缓冲等待封顶 10 秒）', () => {
  const I = loadIntro();
  assert.equal(I.MAX_WAIT_MS, 10000, '10s：够快网缓冲完，又不会让慢网用户干等');
});

test('intro.js：监听 canplaythrough、按缓冲进度刷新百分比', () => {
  const js = read('js/intro.js');
  assert.match(js, /addEventListener\(\s*['"]canplaythrough['"]/,
    '浏览器确认能流畅播完才开播');
  assert.match(js, /addEventListener\(\s*['"]progress['"]/,
    '缺少 progress 监听，百分比不会更新');
  assert.match(js, /introPct/);
  assert.match(js, /MAX_WAIT_MS\s*=\s*10000/);
});

test('nginx.conf.example 静态资源正则含 mp4，并说明 MIME 与 Range', () => {
  const conf = read('nginx.conf.example');
  const loc = conf.split('\n').find((l) => l.includes('location ~*'));
  assert.ok(loc && loc.includes('mp4'), 'mp4 未纳入协商缓存规则');
  assert.match(conf, /video\/mp4/, '缺少 MIME 说明，易被部署成 application/octet-stream');
  assert.match(conf, /Range/, '缺少 Range 说明，视频无法拖动/渐进起播');
});

/* ---------------- 7. 运行时行为（fake DOM） ----------------
   文本契约挡不住「卡死首屏」：这里真正加载 intro.js、触发事件、推进假时钟，
   断言每条退出路径都移除遮罩、恢复 #stage.inert、摘掉全局键盘监听。
   ----------------------------------------------------------- */
function fakeEmitter() {
  const bag = {};
  return {
    addEventListener(type, fn) { (bag[type] || (bag[type] = [])).push(fn); },
    removeEventListener(type, fn) {
      bag[type] = (bag[type] || []).filter((f) => f !== fn);
    },
    fire(type, event) {
      (bag[type] || []).slice().forEach((fn) => fn(event || { key: 'Escape' }));
    },
    count(type) { return (bag[type] || []).length; },
  };
}

function fakeDom(opts) {
  const source = fakeEmitter();
  const skip = fakeEmitter();
  const win = fakeEmitter();
  const soundBtn = Object.assign(fakeEmitter(), {
    textContent: '🔇 声音开',
    setAttribute() {},
  });
  const loading = Object.assign(fakeEmitter(), {
    removed: 0,
    remove() { loading.removed += 1; },
  });
  const pct = { textContent: '0%' };
  const bootPower = fakeEmitter();
  const bootSkip = fakeEmitter();
  const bootStars = { appendChild() {} };
  const boot = Object.assign(fakeEmitter(), {
    classes: new Set(),
    removed: 0,
    classList: {
      add(c) { boot.classes.add(c); },
      contains(c) { return boot.classes.has(c); },
    },
    remove() { boot.removed += 1; },
    querySelector(sel) {
      return sel === '#btnBootPower' ? bootPower
        : sel === '#btnBootSkip' ? bootSkip
        : sel === '#bootStars' ? bootStars : null;
    },
  });
  const video = Object.assign(fakeEmitter(), {
    paused: false,
    muted: true,                   // 模拟 HTML 的 muted 属性初始值
    playCalls: 0,
    readyState: 0,
    duration: NaN,
    buffered: { length: 0, end: () => 0 },
    querySelector(sel) { return sel === 'source' ? source : null; },
    play() {
      video.playCalls += 1;
      if (opts && opts.playThrows) throw new Error('NotSupportedError');
      if (opts && opts.playUnmutedRejects && !video.muted) {
        return Promise.reject(new Error('NotAllowedError'));
      }
      return Promise.resolve();
    },
    pause() { video.paused = true; },
  });
  const overlay = Object.assign(fakeEmitter(), {
    classes: new Set(),
    removed: 0,
    classList: {
      add(c) { overlay.classes.add(c); },
      contains(c) { return overlay.classes.has(c); },
    },
    remove() { overlay.removed += 1; },
  });
  const stage = { inert: null };
  const withBoot = !(opts && opts.noBoot);
  const document = {
    getElementById(id) {
      return ({ introOverlay: overlay, introVideo: video,
                btnIntroSkip: skip, btnIntroSound: soundBtn,
                introLoading: loading, introPct: pct, stage: stage,
                bootOverlay: withBoot ? boot : null })[id] || null;
    },
  };
  return { document, window: win, overlay, video, source, skip, soundBtn,
           loading, pct, stage, boot, bootPower, bootSkip, bootStars };
}

// 同步假时钟：全部用例不 await 真定时器，避免污染 node:test 自身的定时器
async function runIntro(opts, actions) {
  const fake = fakeDom(opts);
  const file = require.resolve(path.join(ROOT, 'js', 'intro.js'));
  const saved = {
    doc: global.document, win: global.window,
    st: global.setTimeout, ct: global.clearTimeout,
  };
  const timers = [];
  let clock = 0;   // 累计时钟：定时器记录到期时刻，advance 按时间顺序推进
  global.document = fake.document;
  global.window = fake.window;
  global.setTimeout = (fn, ms) => {
    timers.push({ fn, ms, at: clock + (ms || 0), cleared: false, done: false });
    return timers.length;
  };
  global.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; };
  delete require.cache[file];
  try {
    const api = require(file); // UMD 在 document 存在时自动 start()
    const advance = (step) => {
      const target = clock + step;
      for (let guard = 0; guard < 50; guard += 1) {
        // 按到期时刻升序处理；回调里新装的定时器只要 <= target 也会级联执行
        const due = timers.filter((t) => !t.cleared && !t.done && t.at <= target)
          .sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        clock = due.at;
        due.done = true;
        due.fn();
      }
      clock = target;
    };
    // 全程 await：异步用例在 finally 恢复全局之前跑完，假时钟始终生效
    await actions({ api, fake, timers, advance });
  } finally {
    global.document = saved.doc;
    global.window = saved.win;
    global.setTimeout = saved.st;
    global.clearTimeout = saved.ct;
    delete require.cache[file];
  }
}

test('Intro 导出 MAX_TOTAL_MS 回退上限与 WATCHDOG_MARGIN_MS 余量', () => {
  const I = loadIntro();
  assert.equal(typeof I.MAX_TOTAL_MS, 'number');
  assert.ok(I.MAX_TOTAL_MS > 7400 && I.MAX_TOTAL_MS < 30000,
    '回退上限必须长于 7.4s 片长，又不能让用户等太久');
  assert.equal(I.WATCHDOG_MARGIN_MS, 3000, '片长对齐余量必须与实现一致');
});

test('reduce：非法相位 fail-open，不会卡在未知相位', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'garbage' }, 'ended'), { phase: 'leaving' });
  assert.deepEqual(I.reduce({ phase: 'garbage' }, 'timeout'), { phase: 'leaving' });
});

test('运行时：正常播完 → 淡出 400ms 后移除遮罩、恢复 inert、暂停视频', () =>
  runIntro({ noBoot: true }, ({ fake, advance }) => {
    assert.equal(fake.stage.inert, true, '开场必须锁住交互');
    assert.equal(fake.window.count('keydown'), 1);
    fake.video.fire('playing');
    fake.video.fire('ended');
    assert.equal(fake.overlay.classes.has('is-leaving'), true, '未进入淡出');
    assert.equal(fake.overlay.removed, 0, '淡出期间节点应仍在');
    advance(399);
    assert.equal(fake.overlay.removed, 0, '淡出未满 400ms 不应移除');
    advance(400);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.stage.inert, false, '放行必须恢复交互');
    assert.equal(fake.video.paused, true, '放行后视频应停止解码');
    assert.equal(fake.window.count('keydown'), 0, 'ESC 监听必须摘除');
  }));

test('运行时：source 报错（mp4 404）→ 自动放行，不用等人点跳过', () =>
  runIntro({ noBoot: true }, ({ fake, advance }) => {
    fake.source.fire('error');
    advance(400);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.stage.inert, false);
  }));

test('运行时：video.play() 同步抛异常 → 仍自动放行（兜底定时器已先装）', () =>
  runIntro({ playThrows: true, noBoot: true }, ({ api, fake, timers, advance }) => {
    fake.video.fire('canplaythrough');
    assert.ok(timers.some((t) => t.ms === api.LOAD_TIMEOUT_MS),
      '3s 兜底必须在 play() 之前安装，否则抛异常时彻底失效');
    assert.equal(fake.overlay.classes.has('is-leaving'), true, '同步异常未转成放行事件');
    advance(400);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.stage.inert, false);
  }));

test('运行时：已开播不被 3s 超时误伤，但绝对上限会放行卡缓冲', () =>
  runIntro({ noBoot: true }, ({ api, fake, advance }) => {
    fake.video.fire('playing');
    advance(api.LOAD_TIMEOUT_MS);
    assert.equal(fake.overlay.removed, 0, '3s 超时不能误伤已开播的视频');
    assert.equal(fake.stage.inert, true);
    advance(api.MAX_TOTAL_MS + 500); // 模拟既不 ended 也不 error 的卡缓冲
    assert.equal(fake.overlay.removed, 1, '绝对上限必须放行卡死的播放');
    assert.equal(fake.stage.inert, false);
  }));

test('运行时：watchdog 按真实片长动态对齐（16.4s 长片不被 15s 掐断）', () =>
  runIntro({ noBoot: true }, ({ api, fake, advance }) => {
    fake.video.duration = 16.44;
    fake.video.fire('loadedmetadata');   // metadata 到达：绝对上限对齐到片长 + 3s
    fake.video.fire('playing');
    advance(api.MAX_TOTAL_MS + 1000);   // 16s：已过旧的固定 15s 上限，但片长未到
    assert.equal(fake.overlay.removed, 0, '不能按固定 15s 掐断 16.4s 的长片');
    assert.equal(fake.stage.inert, true, '正常播放期间交互保持锁定');
    advance(16440 + api.WATCHDOG_MARGIN_MS + api.FADE_MS + 1);
    assert.equal(fake.overlay.removed, 1, '对齐后的 watchdog 应在片长+余量时放行');
    assert.equal(fake.stage.inert, false);
  }));

test('运行时：跳过按钮 / ESC 均放行，重复事件只移除一次', async () => {
  await runIntro({ noBoot: true }, ({ fake, advance }) => {
    fake.skip.fire('click');
    fake.video.fire('ended');
    fake.source.fire('error');
    advance(400);
    assert.equal(fake.overlay.removed, 1, '重复退出事件不能重复 remove');
    assert.equal(fake.stage.inert, false);
  });
  await runIntro({ noBoot: true }, ({ fake, advance }) => {
    fake.window.fire('keydown', { key: 'Escape' });
    advance(400);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.stage.inert, false);
  });
});

/* ---------------- 8. 声音：带声优先，兜底静音，切换按钮 ---------------- */
test('遮罩里有声音切换按钮', () => {
  const html = read('index.html');
  const at = html.indexOf('introOverlay');
  const end = html.indexOf('</div>', html.indexOf('btnIntroSkip'));
  const overlayPart = html.slice(at, end);
  assert.match(overlayPart, /id="btnIntroSound"/, '声音按钮必须在开场遮罩内');
});

test('intro.js：带声优先尝试，被拒则静音重试，并有切换逻辑', () => {
  const js = read('js/intro.js');
  assert.match(js, /btnIntroSound/);
  assert.match(js, /muted\s*=\s*false/, '必须先尝试带声播放');
  assert.match(js, /muted\s*=\s*true/, '被策略拒绝必须退回静音重试');
  assert.match(js, /!\s*video\.muted/, '切换按钮必须翻转 muted');
});

test('运行时：等缓冲就绪才起播（canplaythrough 之前不调 play）', () =>
  runIntro({ noBoot: true }, ({ fake }) => {
    assert.equal(fake.video.playCalls, 0, '缓冲未就绪，不能提前调 play');
    assert.equal(fake.loading.removed, 0, '加载 UI 应保持显示');
    fake.video.fire('canplaythrough');
    assert.equal(fake.video.playCalls, 1, '就绪后应立即起播');
    assert.equal(fake.video.muted, false, '起播必须先尝试带声');
    assert.equal(fake.loading.removed, 1, '起播后加载 UI 必须移除');
  }));

test('运行时：加载期间按缓冲进度更新百分比，缓冲覆盖全片时自动开播', () =>
  runIntro({ noBoot: true }, ({ fake }) => {
    fake.video.duration = 20.712;
    fake.video.buffered = { length: 1, end: () => 10.356 };
    fake.video.fire('progress');
    assert.ok(fake.pct.textContent.indexOf('50%') >= 0, '百分比应随缓冲更新');
    assert.equal(fake.video.playCalls, 0, '半程缓冲不该提前开播');
    fake.video.buffered = { length: 1, end: () => 20.712 };
    fake.video.fire('progress');
    assert.ok(fake.pct.textContent.indexOf('100%') >= 0);
    assert.equal(fake.video.playCalls, 1, '全片缓冲完成应自动开播');
    assert.equal(fake.loading.removed, 1);
  }));

test('运行时：缓冲等待封顶 10s —— 一点数据没有则放行，有数据则尽力开播', async () => {
  await runIntro({ noBoot: true }, ({ api, fake, advance }) => {
    advance(api.LOAD_TIMEOUT_MS);
    assert.equal(fake.overlay.removed, 0, '缓冲等待阶段 3s 老超时不应再误伤');
    advance(api.MAX_WAIT_MS);
    assert.equal(fake.overlay.removed, 1, '10s 封顶后必须放行');
    assert.equal(fake.stage.inert, false);
  });
  await runIntro({ noBoot: true }, ({ api, fake, advance }) => {
    fake.video.readyState = 3;          // HAVE_FUTURE_DATA：已有部分数据
    advance(api.MAX_WAIT_MS);
    assert.equal(fake.video.playCalls, 1, '有数据就应尽力开播而非放行');
    fake.video.fire('playing');        // 阻断起播后 3s 兜底，避免级联离开
    assert.equal(fake.overlay.removed, 0);
    assert.equal(fake.stage.inert, true, '开播成功不放行');
  });
});

test('运行时：带声被自动播放策略拒绝 → 静音重试一次，不放行不报错', () =>
  runIntro({ playUnmutedRejects: true, noBoot: true }, async ({ fake, advance }) => {
    fake.video.fire('canplaythrough');
    assert.equal(fake.video.muted, false);
    assert.equal(fake.video.playCalls, 1);
    await new Promise((r) => setImmediate(r));   // 等 rejected promise 的 catch 微任务
    assert.equal(fake.video.muted, true, '应退回静音');
    assert.equal(fake.video.playCalls, 2, '应重试一次播放');
    assert.equal(fake.overlay.classes.has('is-leaving'), false, '策略拒绝不是故障，不能放行');
    fake.video.fire('playing');
    fake.video.fire('ended');
    advance(400);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.stage.inert, false);
  }));

test('运行时：声音按钮点击翻转 muted 并同步文案', () =>
  runIntro({ noBoot: true }, ({ fake }) => {
    fake.video.fire('canplaythrough');
    assert.equal(fake.video.muted, false);
    fake.soundBtn.fire('click');
    assert.equal(fake.video.muted, true, '点一次静音');
    assert.ok(fake.soundBtn.textContent.indexOf('声音开') >= 0, '静音时按钮应提示开声音');
    fake.soundBtn.fire('click');
    assert.equal(fake.video.muted, false, '再点一次开声音');
    assert.ok(fake.soundBtn.textContent.indexOf('静音') >= 0, '有声时按钮应提示静音');
  }));

test('运行时：被强制静音后，点击画面任意处开声；按钮点击不触发；有声时点画面不关声', () =>
  runIntro({ playUnmutedRejects: true, noBoot: true }, async ({ fake }) => {
    fake.video.fire('canplaythrough');
    await new Promise((r) => setImmediate(r));   // 带声被拒 → 退回静音
    assert.equal(fake.video.muted, true);
    // 点在按钮上：不触发画面开声（按钮有自己的语义）
    fake.overlay.fire('click', { target: { closest: () => fake.soundBtn } });
    assert.equal(fake.video.muted, true, '按钮冒泡不应被画面开声拦截处理');
    // 点在画面任意处：开声
    fake.overlay.fire('click', { target: { closest: () => null } });
    assert.equal(fake.video.muted, false, '点击画面应立即开声');
    assert.ok(fake.soundBtn.textContent.indexOf('静音') >= 0, '按钮文案同步为静音');
    // 已有声时再点画面：不能把声音关掉
    fake.overlay.fire('click', { target: { closest: () => null } });
    assert.equal(fake.video.muted, false, '点画面只开不关');
  }));


/* ---------------- 11. 启动页（boot）：点击电源按钮 → 光波 → loading → 视频 ---------------- */
test('reduce(activate)：仅 boot → bootfx，其余相位不动', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'boot' }, 'activate'), { phase: 'bootfx' });
  assert.deepEqual(I.reduce({ phase: 'bootfx' }, 'activate'), { phase: 'bootfx' });
  assert.deepEqual(I.reduce({ phase: 'loading' }, 'activate'), { phase: 'loading' });
  assert.deepEqual(I.reduce({ phase: 'playing' }, 'activate'), { phase: 'playing' });
});

test('reduce(bootfx-done)：仅 bootfx → loading；watchdog 不得借道提前放行', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'bootfx' }, 'bootfx-done'), { phase: 'loading' });
  assert.deepEqual(I.reduce({ phase: 'boot' }, 'bootfx-done'), { phase: 'boot' });
  assert.deepEqual(I.reduce({ phase: 'loading' }, 'bootfx-done'), { phase: 'loading' });
  // 启动页误触发 video 事件（preload 自起播等）不得推进状态
  assert.deepEqual(I.reduce({ phase: 'boot' }, 'playing'), { phase: 'boot' });
  assert.deepEqual(I.reduce({ phase: 'bootfx' }, 'playing'), { phase: 'bootfx' });
});

test('reduce：skip 从 boot / bootfx 都能直达 leaving；空 state 仍归 loading', () => {
  const I = loadIntro();
  assert.deepEqual(I.reduce({ phase: 'boot' }, 'skip'), { phase: 'leaving' });
  assert.deepEqual(I.reduce({ phase: 'bootfx' }, 'skip'), { phase: 'leaving' });
  assert.deepEqual(I.reduce(null, 'activate'), { phase: 'loading' },
    '无 boot DOM 的旧环境语义必须保持 loading');
});

test('Intro 导出 BOOTFX_MS（光波特效封顶 2 秒）', () => {
  const I = loadIntro();
  assert.equal(I.BOOTFX_MS, 2000, '2s：光波够看清，又不拖沓；同时是动画失效的兜底');
});

test('index.html：#bootOverlay 含电源按钮 / 粒子容器 / 启动页跳过，且在 introOverlay 之后', () => {
  const html = read('index.html');
  assert.match(html, /id="bootOverlay"/, '缺少启动页遮罩');
  assert.match(html, /id="btnBootPower"/, '缺少电源按钮');
  assert.match(html, /id="bootStars"/, '缺少粒子容器');
  assert.match(html, /id="btnBootSkip"/, '缺少启动页跳过按钮');
  assert.ok(html.indexOf('id="bootOverlay"') > html.indexOf('id="introOverlay"'),
    'boot 遮罩应在 intro 遮罩之后（DOM 顺序上覆盖住）');
});

test('CSS：hover 光圈流动 + is-firing 能量爆发光波 + reduced-motion 降级', () => {
  const css = read('css/style.css');
  const overlay = declOf(css, '.boot-overlay');
  assert.ok(overlay, '缺少 .boot-overlay 规则');
  assert.match(overlay, /z-index:\s*10001/, '必须压在 intro 遮罩(9999)之上');
  const flow = declOf(css, '.bp-flow');
  assert.ok(flow, '缺少流动光圈规则');
  assert.match(flow, /opacity:\s*0/, '默认不流动，hover 才出现');
  assert.match(css, /\.boot-power:hover[^{]*\{[^}]*\}/, 'hover 态必须改变流动光圈');
  assert.match(css, /is-firing/, '缺少点击特效态');
  assert.match(css, /@keyframes bpBurst|@keyframes bootBurst/, '缺少光波扩散动画');
  assert.match(css, /prefers-reduced-motion/,
    '必须尊重减弱动效偏好：动画全停但功能不受影响');
});

test('intro.js：BOOT 相位下只记缓冲就绪，绝不提前 play', () => {
  const js = read('js/intro.js');
  assert.match(js, /bootOverlay/, '必须接入启动页节点');
  assert.match(js, /bufferedReady/, '必须有「已缓冲就绪」记账，点击后才能无缝开播');
  assert.match(js, /BOOTFX_MS/);
  assert.match(js, /is-firing/, '点击后必须触发 CSS 光波');
  assert.match(js, /btnBootPower/, '必须绑定电源按钮');
});

test('运行时（boot）：初始为 BOOT，锁交互且任何定时器都不放行', () =>
  runIntro(null, ({ api, fake, advance }) => {
    assert.equal(fake.stage.inert, true, '启动页期间同样锁住交互');
    assert.equal(fake.overlay.removed, 0);
    assert.equal(fake.boot.removed, 0);
    // 用户在启动页停留再久也不许被任何兜底踢进大屏
    advance(api.MAX_TOTAL_MS * 2 + api.MAX_WAIT_MS * 2);
    assert.equal(fake.overlay.removed, 0, 'watchdog 在 BOOT 期间不得武装');
    assert.equal(fake.boot.removed, 0);
    assert.equal(fake.stage.inert, true);
  }));

test('运行时（boot）：BOOT 期间缓冲完成不播放；点击 → is-firing → 2s 后淡出进入 loading，已缓冲则无缝开播', () =>
  runIntro(null, ({ api, fake, advance }) => {
    fake.video.readyState = 4;
    fake.video.fire('canplaythrough');
    assert.equal(fake.video.playCalls, 0, 'BOOT 期间缓冲就绪只记账，不能播');
    fake.bootPower.fire('click');
    assert.equal(fake.boot.classes.has('is-firing'), true, '点击必须触发光波特效');
    assert.equal(fake.video.playCalls, 0, '特效播放期间不抢播');
    advance(api.BOOTFX_MS);
    assert.equal(fake.boot.classes.has('is-leaving'), true, '特效封顶后启动页应开始淡出');
    assert.equal(fake.boot.removed, 0, '淡出 400ms 内节点还在');
    assert.equal(fake.video.playCalls, 1, '已缓冲：进入 loading 立即开播（无缝衔接）');
    assert.equal(fake.overlay.removed, 0, 'intro 遮罩不受启动页淡出影响');
    advance(api.FADE_MS);
    assert.equal(fake.boot.removed, 1, '启动页节点淡出后必须移除');
    assert.equal(fake.overlay.removed, 0, '视频仍在播放，intro 遮罩不能被带走');
    assert.equal(fake.stage.inert, true, '视频期间交互继续锁定');
  }));

test('运行时（boot）：未缓冲时点击 → 进入 loading 等待百分比，canplaythrough 后开播', () =>
  runIntro(null, ({ api, fake, advance }) => {
    fake.bootPower.fire('click');
    advance(api.BOOTFX_MS);
    assert.equal(fake.video.playCalls, 0, '未就绪不许硬播');
    assert.equal(fake.stage.inert, true);
    fake.video.readyState = 4;
    fake.video.fire('canplaythrough');
    assert.equal(fake.video.playCalls, 1, '等待到就绪立即开播');
    assert.equal(fake.video.muted, false, '点击是用户手势，带声起播');
    fake.video.fire('playing');
    fake.video.fire('ended');
    advance(api.FADE_MS);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.stage.inert, false);
  }));

test('运行时（boot）：BOOT / BOOTFX 期间 ESC → 双遮罩移除、恢复交互、摘监听', () =>
  runIntro(null, ({ api, fake, advance }) => {
    // BOOT 下 ESC
    fake.window.fire('keydown');
    assert.equal(fake.overlay.classes.has('is-leaving'), true);
    assert.equal(fake.boot.classes.has('is-leaving'), true, '启动页遮罩也要一起淡出');
    advance(api.FADE_MS);
    assert.equal(fake.overlay.removed, 1, 'intro 遮罩必须移除');
    assert.equal(fake.boot.removed, 1, 'boot 遮罩必须移除');
    assert.equal(fake.stage.inert, false);
    assert.equal(fake.window.count('keydown'), 0, '全局监听必须摘除');
  }));

test('运行时（boot）：光波特效中 ESC 同样直达大屏，特效定时器不得复活遮罩', () =>
  runIntro(null, ({ api, fake, advance }) => {
    fake.bootPower.fire('click');
    advance(api.BOOTFX_MS / 2);          // 光波进行中
    fake.window.fire('keydown');
    advance(api.BOOTFX_MS + api.FADE_MS);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.boot.removed, 1);
    assert.equal(fake.stage.inert, false);
  }));

test('运行时（boot）：启动页跳过按钮 → 直达大屏（与 ESC 等价）', () =>
  runIntro(null, ({ api, fake, advance }) => {
    fake.bootSkip.fire('click');
    advance(api.FADE_MS);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.boot.removed, 1);
    assert.equal(fake.stage.inert, false);
  }));

test('运行时（回归）：无 #bootOverlay 的环境 → 直接 LOADING，老链路原样可用', () =>
  runIntro({ noBoot: true }, ({ fake, advance }) => {
    fake.video.readyState = 4;
    fake.video.fire('canplaythrough');
    assert.equal(fake.video.playCalls, 1, '缺 boot 节点必须退回旧行为立即开播');
    assert.equal(fake.stage.inert, true);
    fake.video.fire('ended');
    advance(400);
    assert.equal(fake.overlay.removed, 1);
    assert.equal(fake.stage.inert, false);
  }));
