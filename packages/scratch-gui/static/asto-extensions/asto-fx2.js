// ==TurboWarp Extension==
// name: ST 舞台特效
// description: 给舞台实时叠加 CSS 滤镜：亮度、对比度、饱和度、模糊、色相、灰度、复古、反色、不透明度，支持预设与自定义滤镜串。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 舞台特效 v2.0.0 —— 优化版
// 更新内容：
//   1. 修复「设置特效启用」的致命 Bug：Scratch 布尔输入传的是字符串，"false" 会被判成 true
//   2. 滤镜切换改为可配置过渡时长，不再瞬间跳变
//   3. 新增自定义滤镜字符串、单参数复位、整体开关、目标切换（画布 / 整个舞台区）
//   4. 预设扩充到 16 种，新增赛博朋克、电影感、夜间、老照片等
//   5. 页面切换项目 / 全屏时自动重新绑定目标元素

(function (Scratch) {
  'use strict';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const numOf = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };
  // Scratch 的布尔输入实为字符串
  const boolOf = (v) => String(v) !== 'false' && String(v) !== '0' && String(v) !== '';

  const DEFAULTS = {
    brightness: 100, contrast: 100, saturation: 100, blur: 0,
    hueRotate: 0, grayscale: 0, sepia: 0, invert: 0, opacity: 100
  };

  const PRESETS = {
    '无': {},
    '模糊': { blur: 8 },
    '灰度': { grayscale: 100 },
    '黑白高对比': { grayscale: 100, contrast: 145 },
    '复古': { sepia: 60, contrast: 110, brightness: 90 },
    '老照片': { sepia: 45, saturate_: 80, contrast: 115, brightness: 95 },
    '反色': { invert: 100 },
    '高对比度': { contrast: 150 },
    '低对比度': { contrast: 70 },
    '暖色': { sepia: 30, saturation: 120, brightness: 105 },
    '冷色': { hueRotate: 180, saturation: 90 },
    '清晰锐化': { contrast: 120, brightness: 105 },
    '暗角': { brightness: 80, contrast: 110 },
    '梦幻': { blur: 1, saturation: 150, brightness: 110 },
    '夜间模式': { brightness: 65, saturation: 80, hueRotate: 200 },
    '电影感': { contrast: 118, saturation: 88, brightness: 96 },
    '赛博朋克': { saturate_: 170, hueRotate: 285, contrast: 125 },
    '过曝': { brightness: 135, contrast: 85 }
  };

  class StageEffects {
    constructor() {
      this.filters = Object.assign({}, DEFAULTS);
      this.enabled = true;
      this.transition = 0.3;        // 秒
      this.targetMode = '画布';      // 画布 / 舞台区
      this.customFilter = '';       // 附加的自定义滤镜串
      this.targetElement = null;
      this._bound = false;
      this._bindLifecycle();
    }

    getInfo() {
      return {
        id: 'stStageEffects_fx2',
        name: 'ST舞台特效',
        color1: '#9C27B0',
        color2: '#6A1B9A',
        blocks: [
          { opcode: 'applyPreset', blockType: 'command', text: '应用预设 [PRESET]', arguments: { PRESET: { type: 'string', menu: 'presetMenu', defaultValue: '无' } } },
          { opcode: 'setBrightness', blockType: 'command', text: '设置亮度 [VALUE] %', arguments: { VALUE: { type: 'number', defaultValue: 100 } } },
          { opcode: 'setContrast', blockType: 'command', text: '设置对比度 [VALUE] %', arguments: { VALUE: { type: 'number', defaultValue: 100 } } },
          { opcode: 'setSaturation', blockType: 'command', text: '设置饱和度 [VALUE] %', arguments: { VALUE: { type: 'number', defaultValue: 100 } } },
          { opcode: 'setBlur', blockType: 'command', text: '设置模糊 [VALUE] 像素', arguments: { VALUE: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setHueRotate', blockType: 'command', text: '设置色相旋转 [VALUE] 度', arguments: { VALUE: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setGrayscale', blockType: 'command', text: '设置灰度 [VALUE] %', arguments: { VALUE: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setSepia', blockType: 'command', text: '设置复古 [VALUE] %', arguments: { VALUE: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setInvert', blockType: 'command', text: '设置反色 [VALUE] %', arguments: { VALUE: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setOpacity', blockType: 'command', text: '设置不透明度 [VALUE] %', arguments: { VALUE: { type: 'number', defaultValue: 100 } } },

          '---',

          { opcode: 'setCustomFilter', blockType: 'command', text: '设置自定义滤镜 [TEXT]', arguments: { TEXT: { type: 'string', defaultValue: 'drop-shadow(0 0 12px #f0f)' } } },
          { opcode: 'setTransition', blockType: 'command', text: '设置滤镜过渡时长 [SEC] 秒', arguments: { SEC: { type: 'number', defaultValue: 0.3 } } },
          { opcode: 'setTarget', blockType: 'command', text: '设置滤镜作用对象 [TARGET]', arguments: { TARGET: { type: 'string', menu: 'targetMenu', defaultValue: '画布' } } },
          { opcode: 'setEnabled', blockType: 'command', text: '设置特效启用 [ENABLED]', arguments: { ENABLED: { type: 'Boolean', defaultValue: true } } },
          { opcode: 'clearEffects', blockType: 'command', text: '清除所有特效' },
          { opcode: 'resetFilter', blockType: 'command', text: '复位 [FILTER] 为默认值', arguments: { FILTER: { type: 'string', menu: 'filterMenu', defaultValue: 'brightness' } } },

          '---',

          { opcode: 'getFilterString', blockType: 'reporter', text: '获取当前滤镜字符串' },
          { opcode: 'getFilterValue', blockType: 'reporter', text: '获取 [FILTER] 的数值', arguments: { FILTER: { type: 'string', menu: 'filterMenu', defaultValue: 'brightness' } } },
          { opcode: 'effectsEnabled', blockType: 'Boolean', text: '特效已启用？' }
        ],
        menus: {
          presetMenu: { acceptReporters: true, items: Object.keys(PRESETS) },
          targetMenu: { acceptReporters: true, items: ['画布', '舞台区'] },
          filterMenu: {
            acceptReporters: true,
            items: [
              { text: '亮度', value: 'brightness' },
              { text: '对比度', value: 'contrast' },
              { text: '饱和度', value: 'saturation' },
              { text: '模糊', value: 'blur' },
              { text: '色相旋转', value: 'hueRotate' },
              { text: '灰度', value: 'grayscale' },
              { text: '复古', value: 'sepia' },
              { text: '反色', value: 'invert' },
              { text: '不透明度', value: 'opacity' }
            ]
          }
        }
      };
    }

    /* ---------------- 内部 ---------------- */

    _bindLifecycle() {
      if (this._bound) return;
      window.addEventListener('resize', () => { this.targetElement = null; this._applyFilter(); });
      ['fullscreenchange', 'webkitfullscreenchange'].forEach(ev =>
        document.addEventListener(ev, () => { this.targetElement = null; this._applyFilter(); }));
      this._bound = true;
    }

    _getTargetElement() {
      if (this.targetMode === '舞台区') {
        const wrapper = document.querySelector('.stage-wrapper') || document.querySelector('[class*="stage"]');
        if (wrapper) return wrapper;
      }
      if (this.targetElement && this.targetElement.isConnected) return this.targetElement;
      let canvas = document.querySelector('.stage-wrapper canvas');
      if (!canvas) {
        const list = document.querySelectorAll('canvas');
        let maxArea = 0;
        list.forEach(c => { const a = c.width * c.height; if (a > maxArea) { maxArea = a; canvas = c; } });
      }
      this.targetElement = canvas;
      return canvas;
    }

    _buildFilterString() {
      if (!this.enabled) return 'none';
      const f = this.filters;
      const parts = [];
      if (f.brightness !== 100) parts.push('brightness(' + f.brightness + '%)');
      if (f.contrast !== 100) parts.push('contrast(' + f.contrast + '%)');
      if (f.saturation !== 100) parts.push('saturate(' + f.saturation + '%)');
      if (f.blur > 0) parts.push('blur(' + f.blur + 'px)');
      if (f.hueRotate !== 0) parts.push('hue-rotate(' + f.hueRotate + 'deg)');
      if (f.grayscale > 0) parts.push('grayscale(' + f.grayscale + '%)');
      if (f.sepia > 0) parts.push('sepia(' + f.sepia + '%)');
      if (f.invert > 0) parts.push('invert(' + f.invert + '%)');
      if (f.opacity !== 100) parts.push('opacity(' + f.opacity + '%)');
      if (this.customFilter) parts.push(this.customFilter);
      return parts.length ? parts.join(' ') : 'none';
    }

    _applyFilter() {
      const target = this._getTargetElement();
      if (!target) return;
      const str = this._buildFilterString();
      target.style.filter = str;
      target.style.webkitFilter = str;
      target.style.transition = this.transition > 0
        ? 'filter ' + this.transition + 's ease, -webkit-filter ' + this.transition + 's ease'
        : '';
    }

    _resetFilters() { this.filters = Object.assign({}, DEFAULTS); }

    /* ---------------- 积木 ---------------- */

    applyPreset(args) {
      const preset = PRESETS[String(args.PRESET)];
      this._resetFilters();
      this.customFilter = '';
      if (preset) {
        Object.keys(preset).forEach(k => {
          if (k === 'saturate_') this.filters.saturation = preset[k];
          else if (k in this.filters) this.filters[k] = preset[k];
        });
      }
      this._applyFilter();
    }

    setBrightness(a) { this.filters.brightness = clamp(numOf(a.VALUE, 100), 0, 1000); this._applyFilter(); }
    setContrast(a) { this.filters.contrast = clamp(numOf(a.VALUE, 100), 0, 1000); this._applyFilter(); }
    setSaturation(a) { this.filters.saturation = clamp(numOf(a.VALUE, 100), 0, 1000); this._applyFilter(); }
    setBlur(a) { this.filters.blur = clamp(numOf(a.VALUE, 0), 0, 200); this._applyFilter(); }
    setHueRotate(a) { this.filters.hueRotate = numOf(a.VALUE, 0) % 360; this._applyFilter(); }
    setGrayscale(a) { this.filters.grayscale = clamp(numOf(a.VALUE, 0), 0, 100); this._applyFilter(); }
    setSepia(a) { this.filters.sepia = clamp(numOf(a.VALUE, 0), 0, 100); this._applyFilter(); }
    setInvert(a) { this.filters.invert = clamp(numOf(a.VALUE, 0), 0, 100); this._applyFilter(); }
    setOpacity(a) { this.filters.opacity = clamp(numOf(a.VALUE, 100), 0, 100); this._applyFilter(); }

    setCustomFilter(a) {
      const v = String(a.TEXT || '').trim();
      // 只允许 CSS 滤镜函数，避免注入其它属性
      this.customFilter = /^[a-zA-Z0-9\s().,%#+-]+$/.test(v) ? v : '';
      this._applyFilter();
    }

    setTransition(a) { this.transition = clamp(numOf(a.SEC, 0.3), 0, 10); this._applyFilter(); }

    setTarget(a) {
      this.targetMode = String(a.TARGET) === '舞台区' ? '舞台区' : '画布';
      this.targetElement = null;
      this._applyFilter();
    }

    setEnabled(a) {
      this.enabled = boolOf(a.ENABLED);   // 修复：字符串 "false" 不再被当成 true
      this._applyFilter();
    }

    clearEffects() {
      this._resetFilters();
      this.customFilter = '';
      this._applyFilter();
    }

    resetFilter(a) {
      const key = String(a.FILTER);
      if (key in DEFAULTS) this.filters[key] = DEFAULTS[key];
      this._applyFilter();
    }

    getFilterString() { return this._buildFilterString(); }

    getFilterValue(a) {
      const key = String(a.FILTER);
      return key in this.filters ? this.filters[key] : 0;
    }

    effectsEnabled() { return !!this.enabled; }
  }

  Scratch.extensions.register(new StageEffects());
})(Scratch);
