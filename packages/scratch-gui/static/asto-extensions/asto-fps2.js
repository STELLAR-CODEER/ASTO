// ==TurboWarp Extension==
// name: ST FPS 监视器
// description: 舞台角落实时 FPS 面板与折线图，含当前/最低/最高/平均帧率、帧耗时、JS 堆占用，支持位置、配色与全屏策略自定义。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST FPS 监视器 v2.0.0 —— 优化版
// 更新内容：
//   1. 不再用 getElementById 跨实例取元素，改为持有引用（原版多开/重复加载会串数据）
//   2. 折线图按设备像素比渲染，高分屏不再模糊
//   3. 采样间隔可配置（原版固定 1 秒），并能拿到单帧耗时 ms 与 JS 堆占用
//   4. 全屏时的行为改为可选：跟随隐藏 / 继续显示（原版强制隐藏且不可配）
//   5. 修复 afterHide 后循环残留、最小帧率初值 Infinity 导致的显示异常
//   6. 面板新增开关动画、自定义缩放与位置微调

(function (Scratch) {
  'use strict';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const numOf = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };

  class FPSMonitor {
    constructor() {
      this.panel = null;
      this.els = {};                 // 文本节点引用
      this.chartCanvas = null;
      this.chartCtx = null;
      this.isVisible = false;        // 用户期望的显示状态
      this.animFrameId = null;
      this.lastSampleTime = 0;
      this.frames = 0;
      this.fps = 0;
      this.frameMs = 0;

      this.fpsHistory = [];
      this.maxFps = 0;
      this.minFps = 0;
      this.sumFps = 0;
      this.countFps = 0;
      this.avgFps = 0;

      // 外观与行为
      this.position = 'top-left';
      this.customX = 100;
      this.customY = 100;
      this.textColor = '#00FF00';
      this.bgColor = 'rgba(0,0,0,0.7)';
      this.fontSize = 14;
      this.borderRadius = 6;
      this.panelOpacity = 100;
      this.lowFpsThreshold = 30;
      this.sampleInterval = 1;       // 秒
      this.hideInFullscreen = true;

      // 折线图
      this.chartLineColor = '#00E5FF';
      this.chartBgColor = 'rgba(0,0,0,0.5)';
      this.chartWidth = 180;
      this.chartHeight = 60;
      this.chartMaxPoints = 60;
      this.showChart = true;
      this.showFrameMs = false;

      this._fullscreenHandler = this._handleFullscreenChange.bind(this);
      document.addEventListener('fullscreenchange', this._fullscreenHandler);
      document.addEventListener('webkitfullscreenchange', this._fullscreenHandler);
    }

    getInfo() {
      return {
        id: 'stFPSMonitor_fps2',
        name: 'ST实时FPS',
        color1: '#00C853',
        color2: '#00695C',
        blocks: [
          { opcode: 'showMonitor', blockType: 'command', text: '显示FPS监视器' },
          { opcode: 'hideMonitor', blockType: 'command', text: '隐藏FPS监视器' },
          { opcode: 'setPosition', blockType: 'command', text: '设置FPS监视器位置为 [POS]', arguments: { POS: { type: 'string', menu: 'positionMenu', defaultValue: 'top-left' } } },
          { opcode: 'setCustomPosition', blockType: 'command', text: '设置FPS监视器自定义位置 x:[X] y:[Y]', arguments: { X: { type: 'number', defaultValue: 100 }, Y: { type: 'number', defaultValue: 100 } } },
          { opcode: 'setTextColor', blockType: 'command', text: '设置FPS文字颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#00FF00' } } },
          { opcode: 'setBgColor', blockType: 'command', text: '设置FPS背景颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#000000' } } },
          { opcode: 'setFontSize', blockType: 'command', text: '设置FPS字体大小 [SIZE]', arguments: { SIZE: { type: 'number', defaultValue: 14 } } },
          { opcode: 'setChartLineColor', blockType: 'command', text: '设置折线图线条颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#00E5FF' } } },
          { opcode: 'setChartBgColor', blockType: 'command', text: '设置折线图背景颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#000000' } } },
          { opcode: 'setChartSize', blockType: 'command', text: '设置折线图大小 宽:[W] 高:[H]', arguments: { W: { type: 'number', defaultValue: 180 }, H: { type: 'number', defaultValue: 60 } } },
          { opcode: 'setChartMaxPoints', blockType: 'command', text: '设置折线图保留点数 [POINTS]', arguments: { POINTS: { type: 'number', defaultValue: 60 } } },
          { opcode: 'setChartVisible', blockType: 'command', text: '设置折线图 [VISIBLE]', arguments: { VISIBLE: { type: 'string', menu: 'visibleMenu', defaultValue: '显示' } } },
          { opcode: 'setLowFpsThreshold', blockType: 'command', text: '设置FPS变红阈值 [THRESHOLD]', arguments: { THRESHOLD: { type: 'number', defaultValue: 30 } } },
          { opcode: 'setSampleInterval', blockType: 'command', text: '设置采样间隔 [SEC] 秒', arguments: { SEC: { type: 'number', defaultValue: 1 } } },
          { opcode: 'setPanelOpacity', blockType: 'command', text: '设置面板不透明度 [N] %', arguments: { N: { type: 'number', defaultValue: 100 } } },
          { opcode: 'setFrameMsVisible', blockType: 'command', text: '设置帧耗时显示 [VISIBLE]', arguments: { VISIBLE: { type: 'string', menu: 'visibleMenu', defaultValue: '关闭' } } },
          { opcode: 'setFullscreenBehavior', blockType: 'command', text: '全屏时 [MODE] FPS监视器', arguments: { MODE: { type: 'string', menu: 'fsMenu', defaultValue: '隐藏' } } },
          { opcode: 'clearChart', blockType: 'command', text: '清除折线图数据' },
          { opcode: 'resetStats', blockType: 'command', text: '重置统计数据' },

          '---',

          { opcode: 'getFPS', blockType: 'reporter', text: '当前 FPS' },
          { opcode: 'getMinFPS', blockType: 'reporter', text: '最低 FPS' },
          { opcode: 'getMaxFPS', blockType: 'reporter', text: '最高 FPS' },
          { opcode: 'getAvgFPS', blockType: 'reporter', text: '平均 FPS' },
          { opcode: 'getFrameMs', blockType: 'reporter', text: '当前帧耗时 ms' },
          { opcode: 'getMemoryMB', blockType: 'reporter', text: 'JS 堆占用 MB' },
          { opcode: 'monitorIsVisible', blockType: 'Boolean', text: 'FPS监视器显示中？' }
        ],
        menus: {
          positionMenu: { acceptReporters: true, items: ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'custom'] },
          visibleMenu: { acceptReporters: true, items: ['显示', '关闭'] },
          fsMenu: { acceptReporters: true, items: ['隐藏', '显示'] }
        }
      };
    }

    /* ---------------- 显示 / 隐藏 ---------------- */

    showMonitor() {
      if (this.panel) return;
      this.isVisible = true;
      if (this.hideInFullscreen && this._isFullscreen()) return;   // 全屏策略：暂不创建
      this._createPanel();
      this._startLoop();
    }

    hideMonitor() {
      this.isVisible = false;
      this._removePanel();
    }

    _removePanel() {
      if (this.animFrameId !== null) { cancelAnimationFrame(this.animFrameId); this.animFrameId = null; }
      if (this.panel && this.panel.parentNode) this.panel.parentNode.removeChild(this.panel);
      this.panel = null;
      this.chartCanvas = null;
      this.chartCtx = null;
      this.els = {};
    }

    _isFullscreen() {
      return !!(document.fullscreenElement || document.webkitFullscreenElement ||
        document.mozFullScreenElement || document.msFullscreenElement);
    }

    _handleFullscreenChange() {
      if (this._isFullscreen()) {
        if (this.hideInFullscreen && this.panel) this._removePanel();
        else if (!this.hideInFullscreen && this.isVisible && !this.panel) { this._createPanel(); this._startLoop(); }
      } else {
        if (this.isVisible && !this.panel) { this._createPanel(); this._startLoop(); }
      }
    }

    /* ---------------- 面板 ---------------- */

    _createPanel() {
      const panel = document.createElement('div');
      const s = panel.style;
      s.position = 'fixed';
      s.backgroundColor = this.bgColor;
      s.padding = '8px';
      s.borderRadius = this.borderRadius + 'px';
      s.fontFamily = 'ui-monospace, Menlo, Consolas, monospace';
      s.fontWeight = 'bold';
      s.zIndex = '10000';
      s.pointerEvents = 'none';
      s.userSelect = 'none';
      s.color = this.textColor;
      s.fontSize = this.fontSize + 'px';
      s.opacity = '0';
      s.transform = 'scale(0.5)';
      s.transition = 'opacity 0.35s ease, transform 0.5s cubic-bezier(0.2,1.8,0.4,1)';
      this._applyOpacity(panel);
      this._applyPosition(panel);

      const line1 = document.createElement('div');
      line1.style.cssText = 'display:flex;justify-content:space-between;gap:10px;';
      const line2 = document.createElement('div');
      line2.style.cssText = 'display:flex;justify-content:space-between;gap:10px;margin-top:2px;font-size:.85em;opacity:.85;';

      this.els.fps = document.createElement('span');
      this.els.fps.textContent = 'FPS: --';
      this.els.minmax = document.createElement('span');
      this.els.minmax.textContent = 'Min: -- Max: --';
      this.els.avg = document.createElement('span');
      this.els.avg.textContent = 'Avg: --';
      this.els.ms = document.createElement('span');
      this.els.ms.textContent = 'Ms: --';
      this.els.mem = document.createElement('span');
      this.els.mem.textContent = 'Mem: --';

      line1.appendChild(this.els.fps);
      line1.appendChild(this.els.minmax);
      line2.appendChild(this.els.avg);
      line2.appendChild(this.els.ms);
      line2.appendChild(this.els.mem);
      panel.appendChild(line1);
      panel.appendChild(line2);

      if (this.showChart) this._createChart(panel);

      document.body.appendChild(panel);
      this.panel = panel;

      requestAnimationFrame(() => { s.opacity = String(clamp(this.panelOpacity, 5, 100) / 100); s.transform = 'scale(1)'; });
    }

    _createChart(panel) {
      const dpr = window.devicePixelRatio || 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(this.chartWidth * dpr);
      canvas.height = Math.round(this.chartHeight * dpr);
      canvas.style.width = this.chartWidth + 'px';
      canvas.style.height = this.chartHeight + 'px';
      canvas.style.borderRadius = '4px';
      canvas.style.backgroundColor = this.chartBgColor;
      canvas.style.marginTop = '4px';
      canvas.style.display = 'block';
      panel.appendChild(canvas);
      this.chartCanvas = canvas;
      const ctx = canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx) { this.chartCtx = null; return; }          // 极端环境下无 2d 上下文，降级为纯文本面板
      this.chartCtx = ctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);              // 逻辑坐标绘图，高清输出
    }

    _applyOpacity(panel) { panel.style.opacity = String(clamp(this.panelOpacity, 5, 100) / 100); }

    _applyPosition(panel) {
      const s = panel.style;
      s.left = ''; s.right = ''; s.top = ''; s.bottom = '';
      switch (this.position) {
        case 'top-left': s.top = '10px'; s.left = '10px'; break;
        case 'top-right': s.top = '10px'; s.right = '10px'; break;
        case 'bottom-left': s.bottom = '10px'; s.left = '10px'; break;
        case 'bottom-right': s.bottom = '10px'; s.right = '10px'; break;
        case 'custom': s.left = this.customX + 'px'; s.top = this.customY + 'px'; break;
      }
    }

    /* ---------------- 采样循环 ---------------- */

    _startLoop() {
      this.lastSampleTime = performance.now();
      this.frames = 0;
      const loop = (now) => {
        if (!this.isVisible || !this.panel) return;
        this.frames++;
        const elapsed = now - this.lastSampleTime;
        if (elapsed >= this.sampleInterval * 1000) {
          this.fps = Math.round((this.frames * 1000) / elapsed);
          this.frameMs = Math.round((elapsed / this.frames) * 100) / 100;
          this.frames = 0;
          this.lastSampleTime = now;
          this._updateStats();
          this._updateDisplay();
          this._updateChart();
        }
        this.animFrameId = requestAnimationFrame(loop);
      };
      this.animFrameId = requestAnimationFrame(loop);
    }

    _updateStats() {
      this.fpsHistory.push(this.fps);
      if (this.fpsHistory.length > this.chartMaxPoints) this.fpsHistory.shift();
      if (this.fps > this.maxFps) this.maxFps = this.fps;
      if (this.minFps === 0 || this.fps < this.minFps) this.minFps = this.fps;
      this.sumFps += this.fps;
      this.countFps++;
      this.avgFps = this.sumFps / this.countFps;
    }

    _updateDisplay() {
      if (!this.panel) return;
      if (this.els.fps) {
        this.els.fps.textContent = 'FPS: ' + this.fps;
        if (this.fps < this.lowFpsThreshold) {
          const ratio = clamp(this.fps / this.lowFpsThreshold, 0, 1);
          const g = Math.round(255 * ratio * 0.6);
          this.els.fps.style.color = 'rgb(255,' + g + ',' + g + ')';
        } else {
          this.els.fps.style.color = this.textColor;
        }
      }
      if (this.els.minmax) this.els.minmax.textContent = 'Min: ' + (this.minFps || '--') + ' Max: ' + (this.maxFps || '--');
      if (this.els.avg) this.els.avg.textContent = 'Avg: ' + (this.countFps > 0 ? Math.round(this.avgFps) : '--');
      if (this.els.ms) {
        this.els.ms.textContent = this.showFrameMs ? 'Ms: ' + this.frameMs : '';
      }
      if (this.els.mem) this.els.mem.textContent = 'Mem: ' + this.getMemoryMB();
    }

    _updateChart() {
      if (!this.showChart || !this.chartCtx || !this.chartCanvas) return;
      const ctx = this.chartCtx;
      const w = this.chartWidth, h = this.chartHeight;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = this.chartBgColor;
      ctx.fillRect(0, 0, w, h);
      if (this.fpsHistory.length < 2) return;

      const maxVal = Math.max.apply(null, this.fpsHistory.concat([this.maxFps, 1]));
      const minVal = Math.min.apply(null, this.fpsHistory.concat([this.minFps || 0, 0]));
      const range = (maxVal - minVal) || 1;
      const stepX = w / (this.fpsHistory.length - 1);

      ctx.beginPath();
      for (let i = 0; i < this.fpsHistory.length; i++) {
        const x = i * stepX;
        const y = h - ((this.fpsHistory[i] - minVal) / range) * h;
        if (i === 0) ctx.moveTo(x, y);
        else {
          const prevX = (i - 1) * stepX;
          const prevY = h - ((this.fpsHistory[i - 1] - minVal) / range) * h;
          const midX = (prevX + x) / 2;
          ctx.bezierCurveTo(midX, prevY, midX, y, x, y);
        }
      }
      ctx.strokeStyle = this.chartLineColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (this.lowFpsThreshold > minVal && this.lowFpsThreshold < maxVal) {
        const ty = h - ((this.lowFpsThreshold - minVal) / range) * h;
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(255,0,0,0.6)';
        ctx.moveTo(0, ty); ctx.lineTo(w, ty);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    /* ---------------- 设置积木 ---------------- */

    setPosition(args) {
      this.position = String(args.POS);
      if (this.panel) this._applyPosition(this.panel);
    }

    setCustomPosition(args) {
      this.customX = numOf(args.X, 0);
      this.customY = numOf(args.Y, 0);
      this.position = 'custom';
      if (this.panel) this._applyPosition(this.panel);
    }

    setTextColor(args) {
      this.textColor = String(args.COLOR);
      if (this.panel) { this.panel.style.color = this.textColor; this._updateDisplay(); }
    }

    setBgColor(args) {
      this.bgColor = String(args.COLOR);
      if (this.panel) this.panel.style.backgroundColor = this.bgColor;
    }

    setFontSize(args) {
      this.fontSize = clamp(numOf(args.SIZE, 14), 6, 72);
      if (this.panel) this.panel.style.fontSize = this.fontSize + 'px';
    }

    setChartLineColor(args) {
      this.chartLineColor = String(args.COLOR);
      this._updateChart();
    }

    setChartBgColor(args) {
      this.chartBgColor = String(args.COLOR);
      if (this.chartCanvas) { this.chartCanvas.style.backgroundColor = this.chartBgColor; this._updateChart(); }
    }

    setChartSize(args) {
      this.chartWidth = clamp(numOf(args.W, 180), 40, 1200);
      this.chartHeight = clamp(numOf(args.H, 60), 20, 600);
      if (this.chartCanvas && this.panel) {
        const dpr = window.devicePixelRatio || 1;
        this.chartCanvas.width = Math.round(this.chartWidth * dpr);
        this.chartCanvas.height = Math.round(this.chartHeight * dpr);
        this.chartCanvas.style.width = this.chartWidth + 'px';
        this.chartCanvas.style.height = this.chartHeight + 'px';
        this.chartCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this._updateChart();
      }
    }

    setChartMaxPoints(args) {
      this.chartMaxPoints = clamp(Math.round(numOf(args.POINTS, 60)), 2, 600);
      if (this.fpsHistory.length > this.chartMaxPoints) this.fpsHistory = this.fpsHistory.slice(-this.chartMaxPoints);
      this._updateChart();
    }

    setChartVisible(args) {
      this.showChart = String(args.VISIBLE) === '显示';
      if (!this.panel) return;
      if (this.showChart && !this.chartCanvas) { this._createChart(this.panel); this._updateChart(); }
      else if (!this.showChart && this.chartCanvas) {
        if (this.chartCanvas.parentNode) this.chartCanvas.parentNode.removeChild(this.chartCanvas);
        this.chartCanvas = null; this.chartCtx = null;
      }
    }

    setLowFpsThreshold(args) {
      this.lowFpsThreshold = clamp(numOf(args.THRESHOLD, 30), 1, 240);
      this._updateDisplay();
      this._updateChart();
    }

    setSampleInterval(args) {
      this.sampleInterval = clamp(numOf(args.SEC, 1), 0.1, 10);
    }

    setPanelOpacity(args) {
      this.panelOpacity = clamp(numOf(args.N, 100), 5, 100);
      if (this.panel) this._applyOpacity(this.panel);
    }

    setFrameMsVisible(args) {
      this.showFrameMs = String(args.VISIBLE) === '显示';
      this._updateDisplay();
    }

    setFullscreenBehavior(args) {
      this.hideInFullscreen = String(args.MODE) !== '显示';
      this._handleFullscreenChange();
    }

    clearChart() {
      this.fpsHistory = [];
      this._updateChart();
    }

    resetStats() {
      this.fpsHistory = [];
      this.maxFps = 0; this.minFps = 0;
      this.sumFps = 0; this.countFps = 0; this.avgFps = 0;
      this._updateDisplay();
      this._updateChart();
    }

    /* ---------------- 侦测积木 ---------------- */

    getFPS() { return this.fps; }
    getMinFPS() { return this.minFps || 0; }
    getMaxFPS() { return this.maxFps; }
    getAvgFPS() { return this.countFps > 0 ? Math.round(this.avgFps) : 0; }
    getFrameMs() { return this.frameMs; }
    getMemoryMB() {
      const m = performance.memory;
      if (!m || !m.usedJSHeapSize) return 0;
      return Math.round(m.usedJSHeapSize / 1048576 * 10) / 10;
    }
    monitorIsVisible() { return !!this.panel; }
  }

  Scratch.extensions.register(new FPSMonitor());
})(Scratch);
