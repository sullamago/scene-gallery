/* ============================================================
   沉浸模式状态机（纯函数，无 DOM / 无第三方依赖）
   状态载体只有 body.is-immersive 一个 class，进入/退出不触碰相机。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Immersive = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ACTIONS = { ENTER: 'enter', EXIT: 'exit', TOGGLE: 'toggle', ESC: 'esc' };

  function reduce(state, action) {
    const active = !!(state && state.active);
    switch (action) {
      case ACTIONS.ENTER: return { active: true };
      case ACTIONS.EXIT: return { active: false };
      case ACTIONS.TOGGLE: return { active: !active };
      case ACTIONS.ESC: return { active: false };
      default: return { active: active };
    }
  }

  function apply(el, state) {
    el.classList.toggle('is-immersive', !!(state && state.active));
  }

  return { ACTIONS, reduce, apply };
});
