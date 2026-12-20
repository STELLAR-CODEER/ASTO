// ==TurboWarp Extension==
// name: ST 信息提取
// description: 读取设备与运行环境信息：系统、CPU、GPU、分辨率、刷新率、内存、网络、电池、时区语言等。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 信息提取 v2.0.0 —— 优化版
// 更新内容：
//   1. 刷新率改为「按需测量」，不再让 requestAnimationFrame 常驻空转（原版一直跑，白白耗电）
//   2. 新增浏览器、内核、语言、时区、内存、网络状态、电池、屏幕方向、触控、可见性等十余项
//   3. GPU 检测增加 webgl2 回退，并缓存失败结果避免反复创建上下文
//   4. 新增「一键汇总」积木，直接拿到 JSON 形式的全量信息

(function (Scratch) {
  'use strict';

  class DeviceInfo {
    constructor() {
      this.refreshRate = null;        // null = 还没测过
      this._measuring = false;
      this._gpuInfo = null;
      this._gpuTried = false;
      this._batteryLevel = null;
      this._batteryPromise = null;
      this._batteryUnsupported = false;
      // 提前异步取电池，首次读取积木时通常已有值
      if (typeof navigator.getBattery === 'function') {
        this._batteryPromise = navigator.getBattery().then(b => {
          const update = () => { this._batteryLevel = b.level; };
          update();
          b.addEventListener('levelchange', update);
        }).catch(() => { this._batteryUnsupported = true; });
      }
    }

    getInfo() {
      return {
        id: 'stDeviceInfo_info2',
        name: 'ST信息提取',
        color1: '#2196F3',
        color2: '#0D47A1',
        blocks: [
          { opcode: 'getOS', blockType: 'reporter', text: '获取操作系统' },
          { opcode: 'getOSVersion', blockType: 'reporter', text: '获取系统版本' },
          { opcode: 'getBrowser', blockType: 'reporter', text: '获取浏览器' },
          { opcode: 'getCPU', blockType: 'reporter', text: '获取CPU核心数' },
          { opcode: 'getPlatform', blockType: 'reporter', text: '获取CPU平台' },
          { opcode: 'getGPU', blockType: 'reporter', text: '获取GPU型号' },
          { opcode: 'getScreenResolution', blockType: 'reporter', text: '获取屏幕分辨率' },
          { opcode: 'getViewportSize', blockType: 'reporter', text: '获取页面可视尺寸' },
          { opcode: 'getDPR', blockType: 'reporter', text: '获取设备像素比' },
          { opcode: 'getRefreshRate', blockType: 'reporter', text: '获取屏幕刷新率' },
          { opcode: 'measureRefreshRate', blockType: 'command', text: '重新测量刷新率（耗时约 0.6 秒）' },
          { opcode: 'getMemory', blockType: 'reporter', text: '获取可用内存 GB' },
          { opcode: 'getLanguage', blockType: 'reporter', text: '获取系统语言' },
          { opcode: 'getTimezone', blockType: 'reporter', text: '获取时区' },
          { opcode: 'getNetwork', blockType: 'reporter', text: '获取网络状态' },
          { opcode: 'getBattery', blockType: 'reporter', text: '获取电量百分比' },
          { opcode: 'getOrientation', blockType: 'reporter', text: '获取屏幕方向' },
          { opcode: 'isTouchDevice', blockType: 'Boolean', text: '支持触控？' },
          { opcode: 'isOnline', blockType: 'Boolean', text: '已联网？' },
          { opcode: 'isPageVisible', blockType: 'Boolean', text: '页面在前台？' },
          { opcode: 'isFullscreen', blockType: 'Boolean', text: '处于全屏？' },
          { opcode: 'getUserAgent', blockType: 'reporter', text: '获取浏览器标识 UA' },
          { opcode: 'getAllInfo', blockType: 'reporter', text: '获取全部信息（JSON）' }
        ]
      };
    }

    /* ---------------- 刷新率 ---------------- */

    measureRefreshRate() {
      // 采样 ~600ms 的 rAF 间隔，取中位数，抗抖动
      const samples = [];
      let last = performance.now();
      const start = last;
      const step = (now) => {
        samples.push(now - last);
        last = now;
        if (now - start < 600) requestAnimationFrame(step);
        else {
          samples.shift();                       // 丢掉第一帧（含启动开销）
          const sorted = samples.slice().sort((a, b) => a - b);
          const med = sorted[Math.floor(sorted.length / 2)] || 16.67;
          this.refreshRate = Math.min(240, Math.round(1000 / med));
          this._measuring = false;
        }
      };
      this._measuring = true;
      requestAnimationFrame(step);
    }

    getRefreshRate() {
      if (this.refreshRate === null && !this._measuring) this.measureRefreshRate();
      return (this.refreshRate || 60) + ' Hz';
    }

    /* ---------------- GPU ---------------- */

    _getGPUInfo() {
      if (this._gpuTried) return this._gpuInfo;
      this._gpuTried = true;
      try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
        if (!gl) { this._gpuInfo = '不支持 WebGL'; return this._gpuInfo; }
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const raw = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        this._gpuInfo = String(raw || '未知').replace(/\s+/g, ' ').trim();
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();           // 及时释放上下文
      } catch (e) {
        this._gpuInfo = '未知';
      }
      return this._gpuInfo;
    }

    /* ---------------- 积木 ---------------- */

    getOS() {
      const ua = navigator.userAgent;
      const p = navigator.userAgentData && navigator.userAgentData.platform;
      if (p) {
        if (/windows/i.test(p)) return 'Windows';
        if (/mac/i.test(p)) return 'macOS';
        if (/android/i.test(p)) return 'Android';
        if (/ios|iphone|ipad/i.test(p)) return 'iOS';
        if (/linux/i.test(p)) return 'Linux';
      }
      if (/Windows NT/i.test(ua)) return 'Windows';
      if (/Android/i.test(ua)) return 'Android';
      if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
      if (/Mac OS X/i.test(ua)) return 'macOS';
      if (/CrOS/i.test(ua)) return 'ChromeOS';
      if (/Linux/i.test(ua)) return 'Linux';
      if (/Harmony/i.test(ua)) return 'HarmonyOS';
      return '未知';
    }

    getOSVersion() {
      const ua = navigator.userAgent;
      let m = ua.match(/Windows NT ([\d.]+)/);
      if (m) {
        return { '10.0': '10/11', '6.3': '8.1', '6.2': '8', '6.1': '7' }[m[1]] || m[1];
      }
      m = ua.match(/Android ([\d.]+)/); if (m) return 'Android ' + m[1];
      m = ua.match(/OS ([\d_]+) like Mac/); if (m) return 'iOS ' + m[1].replace(/_/g, '.');
      m = ua.match(/Mac OS X ([\d_.]+)/); if (m) return 'macOS ' + m[1].replace(/_/g, '.');
      return '未知';
    }

    getBrowser() {
      const ua = navigator.userAgent;
      if (/Edg\//.test(ua)) return 'Edge';
      if (/OPR\//.test(ua) || /Opera/.test(ua)) return 'Opera';
      if (/Firefox|FxiOS/.test(ua)) return 'Firefox';
      if (/Chrome|CriOS/.test(ua)) return 'Chrome';
      if (/Safari/.test(ua)) return 'Safari';
      return '未知';
    }

    getCPU() { return navigator.hardwareConcurrency || 0; }
    getPlatform() { return (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '未知'; }
    getGPU() { return this._getGPUInfo() || '未知'; }

    getScreenResolution() {
      const s = window.screen;
      return s.width + ' x ' + s.height;
    }

    getViewportSize() {
      return window.innerWidth + ' x ' + window.innerHeight;
    }

    getDPR() { return window.devicePixelRatio || 1; }

    getMemory() {
      const mem = navigator.deviceMemory;
      if (typeof mem === 'number') return mem + ' GB';
      const perf = performance.memory;
      if (perf && perf.jsHeapSizeLimit) return (perf.jsHeapSizeLimit / 1073741824).toFixed(1) + ' GB（堆上限）';
      return '未知';
    }

    getLanguage() { return navigator.language || navigator.userLanguage || '未知'; }

    getTimezone() {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || '未知';
      } catch (e) { return '未知'; }
    }

    getNetwork() {
      const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (!c) return navigator.onLine ? '在线' : '离线';
      const type = c.effectiveType || c.type || '未知';
      const down = c.downlink ? ' / ' + c.downlink + 'Mbps' : '';
      return type + down;
    }

    getBattery() {
      if (this._batteryLevel != null) return Math.round(this._batteryLevel * 100);
      if (this._batteryUnsupported) return 0;
      if (this._batteryPromise) return 0;
      if (typeof navigator.getBattery !== 'function') { this._batteryUnsupported = true; return 0; }
      this._batteryPromise = navigator.getBattery().then(b => {
        const update = () => { this._batteryLevel = b.level; };
        update();
        b.addEventListener('levelchange', update);
      }).catch(() => { this._batteryUnsupported = true; });
      return 0;
    }

    getOrientation() {
      if (window.screen.orientation && window.screen.orientation.type) {
        return window.screen.orientation.type.indexOf('portrait') === 0 ? '竖屏' : '横屏';
      }
      return window.innerHeight >= window.innerWidth ? '竖屏' : '横屏';
    }

    isTouchDevice() {
      return ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
    }

    isOnline() { return !!navigator.onLine; }
    isPageVisible() { return document.visibilityState !== 'hidden'; }

    isFullscreen() {
      return !!(document.fullscreenElement || document.webkitFullscreenElement);
    }

    getUserAgent() { return navigator.userAgent; }

    getAllInfo() {
      const info = {
        系统: this.getOS(),
        版本: this.getOSVersion(),
        浏览器: this.getBrowser(),
        CPU核心: this.getCPU(),
        平台: this.getPlatform(),
        GPU: this.getGPU(),
        屏幕分辨率: this.getScreenResolution(),
        页面尺寸: this.getViewportSize(),
        像素比: this.getDPR(),
        刷新率: this.getRefreshRate(),
        内存: this.getMemory(),
        语言: this.getLanguage(),
        时区: this.getTimezone(),
        网络: this.getNetwork(),
        方向: this.getOrientation(),
        触控: this.isTouchDevice(),
        联网: this.isOnline(),
        前台: this.isPageVisible(),
        全屏: this.isFullscreen()
      };
      try { return JSON.stringify(info); } catch (e) { return String(info); }
    }
  }

  Scratch.extensions.register(new DeviceInfo());
})(Scratch);
