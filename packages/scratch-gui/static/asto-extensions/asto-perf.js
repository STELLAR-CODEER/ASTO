/**
 * ============================================================
 *  ST工作室：舞台性能 v1.0.0
 *  TurboWarp 自定义扩展（无沙盒 / unsandboxed）
 * ------------------------------------------------------------
 *  核心定位：只控制【舞台渲染层】，不改变脚本运行速度（TPS）
 *     · 刷新率（FPS） = 每秒画面重绘次数  → 本扩展可调
 *     · 运行速度（TPS） = 每秒脚本执行步数 → 本扩展不动
 *  功能分组：
 *    一、刷新率控制：限帧 / 暂停刷新 / 强制单帧 / 等待 N 帧 / 实测帧率
 *    二、分辨率控制：任意像素尺寸 / 预设（720P·1080P·2K·4K）/ 渲染倍率 / 锁定
 *    三、性能监测：FPS·TPS·线程数·精灵数·内存·渲染耗时·屏幕 HUD
 *    四、配置持久化：保存到本地、读取、绿旗自动应用
 *  加载方式：TurboWarp → 扩展 → 自定义扩展 → 通过文件加载（Shift+点击）
 * ============================================================
 */
(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('「ST工作室：舞台性能」需要在无沙盒模式下加载');
  }

  const ArgumentType = Scratch.ArgumentType;
  const BlockType = Scratch.BlockType;

  const EXT_ID = 'stStagePerf';
  const VERSION = 'v1.0.0';
  const BASE_W = 480;          // Scratch 舞台逻辑宽度
  const BASE_H = 360;          // Scratch 舞台逻辑高度
  const STORE_KEY = 'st_stage_perf_v1';

  const now = () => (typeof performance !== 'undefined' && performance.now)
    ? performance.now() : Date.now();

  const n = (v) => { const x = Number(v); return Number.isNaN(x) ? 0 : x; };
  const s = (v) => (v === null || v === undefined) ? '' : String(v);

  class STStagePerf {
    constructor() {
      /* ---- 刷新率 ---- */
      this.fpsLimit = 60;        // 0 = 不限制（跟随运行环境）
      this.paused = false;       // 暂停舞台刷新（逻辑照跑）
      this._lastDrawAt = 0;
      this._lastDrawCost = 0;

      /* ---- 统计 ---- */
      this._frameCount = 0;       // 已真实渲染的帧数
      this.tickCount = 0;        // 脚本执行步数（尽力统计）
      this._drawStamps = [];     // 真实绘制时间戳（1 秒滑动窗口）
      this._tickStamps = [];     // 脚本步时间戳
      this._fps = 0;
      this._tps = 0;

      /* ---- 分辨率 ---- */
      this.lockRes = false;      // 是否锁定分辨率（防被窗口缩放重置）
      this._targetW = 0;
      this._targetH = 0;         // 0 表示未设置

      /* ---- HUD ---- */
      this._hudOn = false;
      this._hudEl = null;
      this._hudTimer = null;

      /* ---- 持久化 ---- */
      this.autoApply = false;

      /* ---- 内部 ---- */
      this._origDraw = null;
      this._hookedRenderer = null;
      this._lockTimer = null;

      this._installHook();
      this._bindEvents();
    }

    getInfo() {
      return {
        id: EXT_ID,
        name: 'ST工作室：舞台性能 v1.0.0',
        color1: '#FFA040',
        color2: '#FF8C1A',
        color3: '#C96A00',
        blockIconURI: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj4KICA8cmVjdCB4PSIzIiB5PSI2IiB3aWR0aD0iMzQiIGhlaWdodD0iMjQiIHJ4PSI0IiBmaWxsPSIjMUIyNDMwIi8+CiAgPHJlY3QgeD0iNiIgeT0iOSIgd2lkdGg9IjI4IiBoZWlnaHQ9IjE3IiByeD0iMiIgZmlsbD0iIzBFMTQyMCIvPgogIDxwYXRoIGQ9Ik04IDIzIEExMiAxMiAwIDAgMSAzMiAyMyIgc3Ryb2tlPSIjRkY4QzFBIiBzdHJva2Utd2lkdGg9IjMiIGZpbGw9Im5vbmUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0yMCAyMyBMMjcgMTQiIHN0cm9rZT0iI0ZGRDI0QSIgc3Ryb2tlLXdpZHRoPSIyLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxjaXJjbGUgY3g9IjIwIiBjeT0iMjMiIHI9IjIiIGZpbGw9IiNGRkQyNEEiLz4KICA8dGV4dCB4PSIyMCIgeT0iMzUiIGZvbnQtZmFtaWx5PSJtb25vc3BhY2UiIGZvbnQtc2l6ZT0iNyIgZm9udC13ZWlnaHQ9ImJvbGQiIGZpbGw9IiNGRjhDMUEiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkZQUzwvdGV4dD4KPC9zdmc+Cg==',
        docsURI: 'https://extensions.turbowarp.org/',
        blocks: [
          /* ===== 一、刷新率控制 ===== */
          {
            opcode: 'setFPS',
            blockType: BlockType.COMMAND,
            text: '设置舞台刷新率为 [FPS] 帧/秒（0=不限制，不影响脚本速度）',
            arguments: { FPS: { type: ArgumentType.NUMBER, defaultValue: 60 } }
          },
          {
            opcode: 'setFPSPreset',
            blockType: BlockType.COMMAND,
            text: '刷新率设为预设 [PRESET]',
            arguments: {
              PRESET: {
                type: ArgumentType.STRING,
                menu: 'fpsMenu',
                defaultValue: '60帧'
              }
            }
          },
          {
            opcode: 'getFPSLimit',
            blockType: BlockType.REPORTER,
            text: '刷新率上限（0=不限制）'
          },
          {
            opcode: 'getFPS',
            blockType: BlockType.REPORTER,
            text: '实测舞台刷新率 FPS'
          },
          {
            opcode: 'pauseRender',
            blockType: BlockType.COMMAND,
            text: '暂停舞台刷新（脚本继续运行）'
          },
          {
            opcode: 'resumeRender',
            blockType: BlockType.COMMAND,
            text: '恢复舞台刷新'
          },
          {
            opcode: 'isPaused',
            blockType: BlockType.BOOLEAN,
            text: '舞台刷新已暂停？'
          },
          {
            opcode: 'renderOnce',
            blockType: BlockType.COMMAND,
            text: '强制刷新一帧'
          },
          {
            opcode: 'waitFrames',
            blockType: BlockType.COMMAND,
            text: '等待 [N] 帧',
            arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 1 } }
          },
          {
            opcode: 'frameCount',
            blockType: BlockType.REPORTER,
            text: '已渲染总帧数'
          },
          {
            opcode: 'drawCost',
            blockType: BlockType.REPORTER,
            text: '上一帧渲染耗时（毫秒）'
          },

          /* ===== 二、分辨率控制 ===== */
          '---',
          {
            opcode: 'setResolution',
            blockType: BlockType.COMMAND,
            text: '设置舞台分辨率为 [W] × [H] 像素',
            arguments: {
              W: { type: ArgumentType.NUMBER, defaultValue: 1920 },
              H: { type: ArgumentType.NUMBER, defaultValue: 1080 }
            }
          },
          {
            opcode: 'setResolutionPreset',
            blockType: BlockType.COMMAND,
            text: '分辨率设为预设 [PRESET]',
            arguments: {
              PRESET: {
                type: ArgumentType.STRING,
                menu: 'resMenu',
                defaultValue: '1080P'
              }
            }
          },
          {
            opcode: 'setScale',
            blockType: BlockType.COMMAND,
            text: '设置渲染倍率 [SCALE] （相对 480×360）',
            arguments: { SCALE: { type: ArgumentType.NUMBER, defaultValue: 2 } }
          },
          {
            opcode: 'resetResolution',
            blockType: BlockType.COMMAND,
            text: '恢复默认分辨率（480×360）'
          },
          {
            opcode: 'getResW',
            blockType: BlockType.REPORTER,
            text: '舞台画面宽度（像素）'
          },
          {
            opcode: 'getResH',
            blockType: BlockType.REPORTER,
            text: '舞台画面高度（像素）'
          },
          {
            opcode: 'getResText',
            blockType: BlockType.REPORTER,
            text: '舞台分辨率文本'
          },
          {
            opcode: 'lockResolution',
            blockType: BlockType.COMMAND,
            text: '锁定舞台分辨率 [ON]（防止被窗口缩放重置）',
            arguments: {
              ON: { type: ArgumentType.STRING, menu: 'onOffMenu', defaultValue: '是' }
            }
          },
          {
            opcode: 'isResLocked',
            blockType: BlockType.BOOLEAN,
            text: '分辨率已锁定？'
          },
          {
            opcode: 'getScale',
            blockType: BlockType.REPORTER,
            text: '当前渲染倍率'
          },

          /* ===== 三、性能监测 ===== */
          '---',
          {
            opcode: 'getTPS',
            blockType: BlockType.REPORTER,
            text: '实测脚本执行频率 TPS（仅供参考）'
          },
          {
            opcode: 'threadCount',
            blockType: BlockType.REPORTER,
            text: '当前运行线程数'
          },
          {
            opcode: 'spriteCount',
            blockType: BlockType.REPORTER,
            text: '舞台精灵数量（不含舞台）'
          },
          {
            opcode: 'memoryMB',
            blockType: BlockType.REPORTER,
            text: '内存占用 MB（-1=不支持）'
          },
          {
            opcode: 'report',
            blockType: BlockType.REPORTER,
            text: '性能报告'
          },
          {
            opcode: 'resetStats',
            blockType: BlockType.COMMAND,
            text: '重置性能统计'
          },
          {
            opcode: 'showHUD',
            blockType: BlockType.COMMAND,
            text: '显示性能浮层 [ON]',
            arguments: {
              ON: { type: ArgumentType.STRING, menu: 'onOffMenu', defaultValue: '是' }
            }
          },
          {
            opcode: 'isHUDOn',
            blockType: BlockType.BOOLEAN,
            text: '性能浮层已显示？'
          },
          {
            opcode: 'printReport',
            blockType: BlockType.BUTTON,
            text: '🖨 打印性能报告到控制台',
            func: 'printReportFunc',
            hideFromPalette: true
          },

          /* ===== 四、配置持久化 ===== */
          '---',
          {
            opcode: 'saveConfig',
            blockType: BlockType.COMMAND,
            text: '保存当前性能配置到本地'
          },
          {
            opcode: 'loadConfig',
            blockType: BlockType.COMMAND,
            text: '读取并应用已保存的性能配置'
          },
          {
            opcode: 'deleteConfig',
            blockType: BlockType.COMMAND,
            text: '删除已保存的性能配置'
          },
          {
            opcode: 'hasConfig',
            blockType: BlockType.BOOLEAN,
            text: '已保存过性能配置？'
          },
          {
            opcode: 'autoApplyFlag',
            blockType: BlockType.COMMAND,
            text: '绿旗时自动应用已保存配置 [ON]',
            arguments: {
              ON: { type: ArgumentType.STRING, menu: 'onOffMenu', defaultValue: '是' }
            }
          }
        ],
        menus: {
          fpsMenu: {
            acceptReporters: true,
            items: ['不限制', '15帧', '30帧', '60帧', '75帧', '120帧', '144帧', '1帧']
          },
          resMenu: {
            acceptReporters: true,
            items: [
              '480×360', '960×720', '720P', '1080P', '2K', '4K', '8K', '竖屏1080×1920'
            ]
          },
          onOffMenu: { acceptReporters: true, items: ['是', '否'] }
        }
      };
    }

    /* ================= 内部：环境探测 ================= */

    _runtime() {
      try {
        if (Scratch.vm && Scratch.vm.runtime) return Scratch.vm.runtime;
        if (Scratch.runtime) return Scratch.runtime;
      } catch (e) { /* ignore */ }
      return null;
    }

    _renderer() {
      try {
        if (Scratch.vm && Scratch.vm.renderer) return Scratch.vm.renderer;
        const rt = this._runtime();
        if (rt && rt.renderer) return rt.renderer;
        if (Scratch.renderer) return Scratch.renderer;
      } catch (e) { /* ignore */ }
      return null;
    }

    _canvas() {
      const r = this._renderer();
      if (!r) return null;
      return r.canvas || r._canvas || null;
    }

    /* ================= 内部：绘制钩子（限帧核心） ================= */

    _installHook() {
      const r = this._renderer();
      if (!r || !r.draw || this._hookedRenderer === r) return false;
      const self = this;
      const orig = r.draw.bind(r);
      this._origDraw = orig;
      this._hookedRenderer = r;
      r.draw = function () {
        const args = arguments;
        return self._onDraw(function () { return orig.apply(r, args); });
      };
      // 统计脚本步数（尽力而为，私有 API，失败不影响其他功能）
      const rt = this._runtime();
      if (rt && rt._step && !rt.__stPerfHooked) {
        const origStep = rt._step.bind(rt);
        rt._step = function () {
          self._onTick();
          return origStep.apply(rt, arguments);
        };
        rt.__stPerfHooked = true;
      }
      return true;
    }

    _ensureHook() {
      const r = this._renderer();
      if (r && this._hookedRenderer !== r) this._installHook();
    }

    // 每次运行环境请求重绘时触发：决定是否真的绘制
    _onDraw(realDraw) {
      const r = this._renderer();
      if (this.paused) return;                 // 暂停刷新：跳过绘制
      const t = now();
      if (this.fpsLimit > 0) {
        const interval = 1000 / this.fpsLimit;
        if (t - this._lastDrawAt < interval - 0.5) return;   // 未到间隔：跳过
      }
      const t0 = now();
      let result;
      try {
        result = realDraw();
      } catch (e) {
        return;
      }
      const t1 = now();
      this._lastDrawCost = Math.round((t1 - t0) * 100) / 100;
      this._lastDrawAt = t1;
      this._frameCount++;
      this._drawStamps.push(t1);
      this._trim(this._drawStamps, t1);
      this._fps = this._drawStamps.length;
      return result;
    }

    _onTick() {
      const t = now();
      this.tickCount++;
      this._tickStamps.push(t);
      this._trim(this._tickStamps, t);
      this._tps = this._tickStamps.length;
    }

    _trim(arr, t) {
      while (arr.length && t - arr[0] > 1000) arr.shift();
      if (arr.length > 1000) arr.splice(0, arr.length - 1000);
    }

    _requestRedraw() {
      const rt = this._runtime();
      try {
        if (rt && typeof rt.requestRedraw === 'function') rt.requestRedraw();
      } catch (e) { /* ignore */ }
    }

    /* ================= 内部：分辨率 ================= */

    _applyResolution(w, h) {
      const canvas = this._canvas();
      if (!canvas) return false;
      w = Math.max(1, Math.min(16384, Math.round(n(w))));
      h = Math.max(1, Math.min(16384, Math.round(n(h))));
      // 保留 CSS 显示尺寸，只改像素缓冲
      const cssW = canvas.style && canvas.style.width ? canvas.style.width
        : (canvas.clientWidth ? canvas.clientWidth + 'px' : '');
      const cssH = canvas.style && canvas.style.height ? canvas.style.height
        : (canvas.clientHeight ? canvas.clientHeight + 'px' : '');
      try {
        canvas.width = w;
        canvas.height = h;
      } catch (e) {
        return false;
      }
      if (canvas.style) {
        if (cssW) canvas.style.width = cssW;
        if (cssH) canvas.style.height = cssH;
      }
      this._targetW = w;
      this._targetH = h;
      const r = this._renderer();
      if (r) {
        try {
          // 保持舞台逻辑坐标恒为 480×360（精灵坐标系统不受影响）
          if (typeof r.resize === 'function') {
            if (r.resize.length >= 4) r.resize(-BASE_W / 2, BASE_W / 2, -BASE_H / 2, BASE_H / 2);
            else r.resize(w, h);
          } else if (typeof r.setSize === 'function') {
            r.setSize(w, h);
          }
        } catch (e) { /* ignore */ }
        try {
          if (typeof r.setViewport === 'function') r.setViewport(0, 0, w, h);
        } catch (e) { /* ignore */ }
      }
      this._requestRedraw();
      return true;
    }

    // 锁定模式下定期检查，被外部重置则重新应用
    _enforceResolution() {
      if (!this.lockRes || !this._targetW || !this._targetH) return;
      const canvas = this._canvas();
      if (!canvas) return;
      if (canvas.width !== this._targetW || canvas.height !== this._targetH) {
        this._applyResolution(this._targetW, this._targetH);
      }
    }

    _startLockTimer() {
      if (this._lockTimer) return;
      const self = this;
      this._lockTimer = setInterval(() => self._enforceResolution(), 300);
    }

    _stopLockTimer() {
      if (this._lockTimer) { clearInterval(this._lockTimer); this._lockTimer = null; }
    }

    /* ================= 内部：HUD ================= */

    _hudText() {
      const c = this._canvas();
      const w = c ? c.width : 0;
      const h = c ? c.height : 0;
      const fpsTxt = (this.fpsLimit > 0) ? (this._fps + ' / ' + this.fpsLimit) : (this._fps + ' / 不限');
      return [
        'FPS  ' + fpsTxt + (this.paused ? '  [已暂停]' : ''),
        '分辨率 ' + w + '×' + h + '  (' + this.getScale() + 'x)',
        'TPS  ' + this._tps + '   线程 ' + this.threadCount() + '   精灵 ' + this.spriteCount(),
        '帧耗时 ' + this._lastDrawCost + ' ms   总帧 ' + this._frameCount
      ].join('\n');
    }

    _updateHUD() {
      if (!this._hudOn || !this._hudEl) return;
      this._hudEl.textContent = this._hudText();
    }

    _buildHUD() {
      if (typeof document === 'undefined') return false;
      let el = document.getElementById('st-stage-perf-hud');
      if (!el) {
        el = document.createElement('div');
        el.id = 'st-stage-perf-hud';
        el.style.cssText = 'position:fixed;right:12px;top:12px;z-index:99999;' +
          'padding:8px 10px;border-radius:8px;pointer-events:none;' +
          'background:rgba(12,16,24,0.78);color:#FFD24A;' +
          'font:12px/1.5 monospace;white-space:pre;border:1px solid rgba(255,140,26,0.5);' +
          'text-shadow:0 0 4px rgba(0,0,0,0.8);';
        document.body.appendChild(el);
      }
      this._hudEl = el;
      this._hudOn = true;
      this._updateHUD();
      this._stopHudTimer();
      const self = this;
      this._hudTimer = setInterval(() => self._updateHUD(), 250);
      return true;
    }

    _stopHudTimer() {
      if (this._hudTimer) { clearInterval(this._hudTimer); this._hudTimer = null; }
    }

    _destroyHUD() {
      this._stopHudTimer();
      if (this._hudEl && this._hudEl.parentNode) {
        this._hudEl.parentNode.removeChild(this._hudEl);
      }
      this._hudEl = null;
    }

    /* ================= 内部：事件与持久化 ================= */

    _bindEvents() {
      const rt = this._runtime();
      try {
        if (rt && typeof rt.on === 'function') {
          rt.on('PROJECT_RUN_START', () => {
            if (this.autoApply) this.loadConfig();
          });
        }
      } catch (e) { /* ignore */ }
    }

    _readStore() {
      try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(STORE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    }

    _writeStore(obj) {
      try {
        if (typeof localStorage === 'undefined') return false;
        localStorage.setItem(STORE_KEY, JSON.stringify(obj));
        return true;
      } catch (e) { return false; }
    }

    /* ================= 一、刷新率控制 ================= */

    setFPS(args) {
      this._ensureHook();
      const v = n(args.FPS);
      this.fpsLimit = (v <= 0) ? 0 : v;
    }

    setFPSPreset(args) {
      this._ensureHook();
      const map = {
        '不限制': 0, '15帧': 15, '30帧': 30, '60帧': 60,
        '75帧': 75, '120帧': 120, '144帧': 144, '1帧': 1
      };
      const key = s(args.PRESET);
      this.fpsLimit = (key in map) ? map[key] : 60;
    }

    getFPSLimit() { return this.fpsLimit; }

    getFPS() { return this._fps; }

    pauseRender() { this._ensureHook(); this.paused = true; }

    resumeRender() { this.paused = false; }

    isPaused() { return this.paused; }

    renderOnce() {
      this._ensureHook();
      const r = this._renderer();
      if (!r) return;
      if (this._origDraw) {
        const t0 = now();
        try { this._origDraw(); } catch (e) { return; }
        this._lastDrawCost = Math.round((now() - t0) * 100) / 100;
        this._frameCount++;
      } else if (typeof r.draw === 'function') {
        r.draw();
      }
      this._requestRedraw();
    }

    waitFrames(args) {
      const count = Math.max(0, Math.floor(n(args.N)));
      const self = this;
      return new Promise(function (resolve) {
        let i = 0;
        function step() {
          if (i >= count) { resolve(); return; }
          i++;
          self._nextFrame().then(step);
        }
        step();
      });
    }

    _nextFrame() {
      return new Promise(function (resolve) {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => resolve());
        } else {
          setTimeout(resolve, 16);
        }
      });
    }

    frameCount() { return this._frameCount; }

    drawCost() { return this._lastDrawCost; }

    /* ================= 二、分辨率控制 ================= */

    setResolution(args) {
      this._applyResolution(args.W, args.H);
    }

    setResolutionPreset(args) {
      const map = {
        '480×360': [480, 360],
        '960×720': [960, 720],
        '720P': [1280, 720],
        '1080P': [1920, 1080],
        '2K': [2560, 1440],
        '4K': [3840, 2160],
        '8K': [7680, 4320],
        '竖屏1080×1920': [1080, 1920]
      };
      const key = s(args.PRESET);
      const v = map[key] || [BASE_W, BASE_H];
      this._applyResolution(v[0], v[1]);
    }

    setScale(args) {
      const sc = n(args.SCALE);
      if (sc <= 0) return;
      this._applyResolution(BASE_W * sc, BASE_H * sc);
    }

    resetResolution() {
      this._applyResolution(BASE_W, BASE_H);
    }

    getResW() { const c = this._canvas(); return c ? c.width : 0; }

    getResH() { const c = this._canvas(); return c ? c.height : 0; }

    getResText() { return this.getResW() + '×' + this.getResH(); }

    getScale() {
      const c = this._canvas();
      if (!c || !c.width) return 0;
      return Math.round((c.width / BASE_W) * 100) / 100;
    }

    lockResolution(args) {
      const on = (s(args.ON) === '是');
      this.lockRes = on;
      if (on) {
        if (!this._targetW) { this._targetW = this.getResW(); this._targetH = this.getResH(); }
        this._startLockTimer();
      } else {
        this._stopLockTimer();
      }
    }

    isResLocked() { return this.lockRes; }

    /* ================= 三、性能监测 ================= */

    getTPS() { return this._tps; }

    threadCount() {
      const rt = this._runtime();
      try {
        if (rt && Array.isArray(rt.threads)) return rt.threads.length;
      } catch (e) { /* ignore */ }
      return 0;
    }

    spriteCount() {
      const rt = this._runtime();
      try {
        if (rt && Array.isArray(rt.targets)) return Math.max(0, rt.targets.length - 1);
      } catch (e) { /* ignore */ }
      return 0;
    }

    memoryMB() {
      try {
        if (typeof performance !== 'undefined' && performance.memory && performance.memory.usedJSHeapSize) {
          return Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10;
        }
      } catch (e) { /* ignore */ }
      return -1;
    }

    report() {
      const c = this._canvas();
      const mem = this.memoryMB();
      return [
        'ST工作室：舞台性能 ' + VERSION,
        '刷新率上限: ' + (this.fpsLimit > 0 ? this.fpsLimit + ' FPS' : '不限制') +
          (this.paused ? '  【刷新已暂停】' : ''),
        '实测刷新率: ' + this._fps + ' FPS',
        '脚本执行频率: ' + this._tps + ' TPS（仅供参考）',
        '已渲染帧数: ' + this._frameCount + '   脚本步数: ' + this.tickCount,
        '上一帧渲染耗时: ' + this._lastDrawCost + ' ms',
        '分辨率: ' + (c ? (c.width + '×' + c.height) : '未知') + '   渲染倍率: ' + this.getScale() + 'x',
        '线程数: ' + this.threadCount() + '   精灵数: ' + this.spriteCount(),
        '内存: ' + (mem >= 0 ? mem + ' MB' : '不支持'),
        '分辨率锁定: ' + (this.lockRes ? '是' : '否') + '   浮层: ' + (this._hudOn ? '开' : '关')
      ].join('\n');
    }

    resetStats() {
      this._frameCount = 0;
      this.tickCount = 0;
      this._drawStamps = [];
      this._tickStamps = [];
      this._fps = 0;
      this._tps = 0;
      this._lastDrawCost = 0;
    }

    showHUD(args) {
      const on = (s(args.ON) === '是');
      if (on === this._hudOn) { this._updateHUD(); return; }
      if (on) {
        this._hudOn = this._buildHUD();
      } else {
        this._hudOn = false;
        this._destroyHUD();
      }
    }

    isHUDOn() { return this._hudOn; }

    printReport() { this.printReportFunc(); }

    printReportFunc() {
      console.log('%c【ST工作室：舞台性能 ' + VERSION + '】', 'color:#FF8C1A;font-weight:bold');
      console.log(this.report());
    }

    /* ================= 四、配置持久化 ================= */

    saveConfig() {
      return this._writeStore({
        fpsLimit: this.fpsLimit,
        paused: this.paused,
        w: this._targetW || this.getResW(),
        h: this._targetH || this.getResH(),
        lockRes: this.lockRes,
        hud: this._hudOn,
        autoApply: this.autoApply
      });
    }

    loadConfig() {
      const cfg = this._readStore();
      if (!cfg) return;
      this._ensureHook();
      if (typeof cfg.fpsLimit === 'number') this.fpsLimit = cfg.fpsLimit;
      if (typeof cfg.paused === 'boolean') this.paused = cfg.paused;
      if (cfg.w && cfg.h) this._applyResolution(cfg.w, cfg.h);
      this.lockRes = !!cfg.lockRes;
      if (this.lockRes) {
        this._startLockTimer();
      } else {
        this._stopLockTimer();
      }
      if (typeof cfg.hud === 'boolean') {
        this._hudOn = false;   // 强制走一次 showHUD 以创建/销毁 DOM
        this.showHUD({ ON: cfg.hud ? '是' : '否' });
      }
      if (typeof cfg.autoApply === 'boolean') this.autoApply = cfg.autoApply;
    }

    deleteConfig() {
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(STORE_KEY);
      } catch (e) { /* ignore */ }
    }

    hasConfig() { return this._readStore() !== null; }

    autoApplyFlag(args) { this.autoApply = (s(args.ON) === '是'); }
  }

  Scratch.extensions.register(new STStagePerf());
})(Scratch);
