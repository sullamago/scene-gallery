/* ============================================================
   页面开场动画（飞跃大坝）：状态机 + 遮罩生命周期
   - reduce() 为纯函数（可单测），start() 在浏览器里立即执行。
   - 播完 / 跳过(ESC/按钮) / 报错 / 3s 未开播 / 播放中途卡死
     都必须淡出放行，所有出口恢复 #stage.inert，绝不把用户卡在遮罩里。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Intro = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PHASE = {
    LOADING: 'loading', PLAYING: 'playing', LEAVING: 'leaving', DONE: 'done',
  };
  const FADE_MS = 400;            // 与 CSS .4s 淡出保持一致
  const LOAD_TIMEOUT_MS = 3000;  // 起播后 3s 未收到 playing 即放行（起播失败的兜底）
  const MAX_WAIT_MS = 10000;     // 缓冲等待封顶：10s 内没缓冲好就尽力开播或放行
  const MAX_TOTAL_MS = 15000;    // 绝对上限的回退值（元数据缺失时）；
                                 // 拿到真实片长后会对齐到 duration + 3s，长片不会被掐断
  const WATCHDOG_MARGIN_MS = 3000;
  const VALID_PHASES = [PHASE.LOADING, PHASE.PLAYING, PHASE.LEAVING, PHASE.DONE];

  /* 纯状态机：只返回 { phase } 新对象，不改入参；非法/缺省状态一律归 loading。 */
  function reduce(state, event) {
    let phase = (state && state.phase) || PHASE.LOADING;
    if (VALID_PHASES.indexOf(phase) < 0) phase = PHASE.LOADING; // fail-open，避免卡在非法相位
    if (phase === PHASE.DONE) return { phase: PHASE.DONE };      // done 对所有事件幂等
    switch (event) {
      case 'playing':  // 仅 loading → playing
        return { phase: phase === PHASE.LOADING ? PHASE.PLAYING : phase };
      case 'ended':
      case 'skip':     // loading | playing | leaving 一律 leaving
        return { phase: PHASE.LEAVING };
      case 'error':    // loading | playing → leaving；leaving 保持
        return { phase: (phase === PHASE.LOADING || phase === PHASE.PLAYING)
                         ? PHASE.LEAVING : phase };
      case 'timeout':  // 仅 loading → leaving（不能误伤已开播）
        return { phase: phase === PHASE.LOADING ? PHASE.LEAVING : phase };
      case 'finish':   // 仅 leaving → done
        return { phase: phase === PHASE.LEAVING ? PHASE.DONE : phase };
      default:
        return { phase: phase }; // 未知事件保持
    }
  }

  function start() {
    const overlay = document.getElementById('introOverlay');
    const video = document.getElementById('introVideo');
    const skip = document.getElementById('btnIntroSkip');
    const soundBtn = document.getElementById('btnIntroSound');
    const loading = document.getElementById('introLoading');
    const pct = document.getElementById('introPct');
    const stage = document.getElementById('stage');
    if (!overlay || !video || !stage) return;

    const source = video.querySelector('source');
    let state = { phase: PHASE.LOADING };
    let loadTimer = null;
    let waitTimer = null;
    let watchdogTimer = null;
    let released = false;
    let played = false;          // beginPlay 只允许一次

    function release() {
      if (released) return;
      released = true;
      stage.inert = false;                             // 放行：恢复指针与键盘
      window.removeEventListener('keydown', onKeydown); // 不与沉浸模式 ESC 长期共存
    }

    function onKeydown(e) {
      if (e.key === 'Escape') dispatch('skip');
    }

    // 声音按钮文案与 aria 跟随 muted 状态
    function syncSoundBtn() {
      if (!soundBtn) return;
      const muted = video.muted;
      soundBtn.textContent = muted ? '🔇 声音开' : '🔊 静音';
      try { soundBtn.setAttribute('aria-label', muted ? '声音开' : '静音'); } catch (e) { /* ignore */ }
    }

    /* 相位不变即跳过，避免重复 leave / release / remove */
    function dispatch(event) {
      const next = reduce(state, event);
      if (next.phase === state.phase) return;
      state = next;
      if (state.phase === PHASE.LEAVING) leave();
    }

    function leave() {
      overlay.classList.add('is-leaving');
      clearTimeout(loadTimer);
      clearTimeout(waitTimer);
      clearTimeout(watchdogTimer);
      setTimeout(function () {
        try { video.pause(); } catch (e) { /* 节点即将移除，忽略 */ }
        overlay.remove();
        release();
        dispatch('finish');
      }, FADE_MS);
    }

    function armWatchdog(ms) {
      if (watchdogTimer) clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(function () { dispatch('skip'); }, ms);
    }

    // 片长已知后，把绝对上限对齐到 duration + 余量。
    // 固定 15s 会把 16.4s 的长片掐掉最后一段；元数据加载不出来则保持回退值。
    function alignWatchdog() {
      if (typeof video.duration === 'number' && isFinite(video.duration) && video.duration > 0) {
        armWatchdog(video.duration * 1000 + WATCHDOG_MARGIN_MS);
      }
    }

    // 开场锁交互：inert 同时挡住指针与键盘 Tab
    stage.inert = true;

    video.addEventListener('playing', function () {
      clearTimeout(loadTimer);  // 已开播，3s 加载兜底不再需要；watchdog 继续守着
      syncSoundBtn();           // 起播后按实际 muted 状态刷新声音按钮文案
      dispatch('playing');
    });
    video.addEventListener('ended', function () { dispatch('ended'); });
    video.addEventListener('error', function () { dispatch('error'); });
    // <source> 的 error 不冒泡到 <video>，必须单独监听，否则 404 会卡死首屏
    if (source) source.addEventListener('error', function () { dispatch('error'); });
    if (skip) skip.addEventListener('click', function () { dispatch('skip'); });
    // 声音切换：用户点击是手势，静音/开声永远合法
    if (soundBtn) soundBtn.addEventListener('click', function () {
      video.muted = !video.muted;
      syncSoundBtn();
    });
    // 被浏览器强制静音时，点开场画面任意处即开声（按钮除外）。
    // 只开不关：误触画面不该把声音关掉，关声音走按钮。
    overlay.addEventListener('click', function (e) {
      const t = e && e.target;
      if (t && t.closest && t.closest('button')) return;
      if (video.muted) { video.muted = false; syncSoundBtn(); }
    });
    window.addEventListener('keydown', onKeydown);

    // watchdog 不复用 'timeout'（那会误伤 playing），改用 'skip' 走绝对上限。
    armWatchdog(MAX_TOTAL_MS);
    // metadata 通常随 faststart 很快就绪；两种到达方式都接住
    video.addEventListener('loadedmetadata', alignWatchdog);
    if (video.readyState >= 1) alignWatchdog();

    /* ---------- 加载等待阶段：缓冲就绪才开播，避免边下边播卡住 ---------- */
    // 缓冲进度：能流畅播完全片（canplaythrough）、或已缓冲整片，才是「就绪」。
    // 视频越大越值得等：8MB 级别在慢网下提前开播必然中途卡缓冲。
    function updateProgress() {
      if (pct) {
        const d = video.duration;
        if (typeof d === 'number' && isFinite(d) && d > 0) {
          try {
            const b = video.buffered;
            if (b && b.length) {
              const end = b.end(b.length - 1);
              pct.textContent = Math.max(0, Math.min(100, Math.round(end / d * 100))) + '%';
              if (end >= d - 0.05) beginPlay();  // 已缓冲整片：立即开播
            }
          } catch (e) { /* TimeRanges 异常时保持当前文案 */ }
        }
      }
    }

    // 主动起播：先带声尝试（允许的浏览器直接有声播放）；
    // 被自动播放策略拒绝则退回静音重试一次；两次都失败才放行。
    // play() 同步抛异常同样走「带声 → 静音 → 放行」的降级链。
    function retryMuted() {
      try {
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => dispatch('error'));
      } catch (e) { dispatch('error'); }
    }
    function tryPlay() {
      try {
        const p = video.play();
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            if (!video.muted) { video.muted = true; syncSoundBtn(); retryMuted(); }
            else dispatch('error');
          });
        }
      } catch (e) {
        if (!video.muted) { video.muted = true; syncSoundBtn(); retryMuted(); }
        else dispatch('error');
      }
    }

    function beginPlay() {
      if (played) return;
      played = true;
      if (loading) { try { loading.remove(); } catch (e) { /* ignore */ } }
      clearTimeout(waitTimer);
      // 3s 起播兜底必须先装：play() 同步抛异常时自动放行依然有效
      loadTimer = setTimeout(function () { dispatch('timeout'); }, LOAD_TIMEOUT_MS);
      video.muted = false;   // 覆盖 HTML 的 muted 属性，先争取带声播放
      syncSoundBtn();
      tryPlay();
    }

    video.addEventListener('canplaythrough', beginPlay);  // 浏览器确认能流畅播完
    video.addEventListener('progress', updateProgress);
    if (video.readyState >= 4) beginPlay();               // 缓冲早已完成
    // 封顶：10s 还没就绪——有部分数据就尽力开播，一点数据没有就放行
    waitTimer = setTimeout(function () {
      if (video.readyState >= 3) beginPlay();
      else dispatch('timeout');
    }, MAX_WAIT_MS);
  }

  const api = { PHASE, FADE_MS, LOAD_TIMEOUT_MS, MAX_WAIT_MS, MAX_TOTAL_MS,
                WATCHDOG_MARGIN_MS, reduce, start };
  // 仅在浏览器自动执行；Node require / 服务端渲染下不得触碰 DOM
  if (typeof document !== 'undefined') start();
  return api;
});
