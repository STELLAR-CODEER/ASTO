// ==TurboWarp Extension==
// name: ST 更多事件
// description: 补充 Scratch 没有的帽子事件：定时器阈值与周期、响度、按键按下/松开、变量变化与阈值、鼠标、页面前后台、帧率过低。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 更多事件 v2.0.0 —— 重写
// 更新内容：
//   1. 修复帽子积木「完全不触发」的致命问题：原版错误地依赖 runtime._hats 私有结构并调用
//      startHats 传参过滤——带参数的帽子在 scratch-vm 里属于 edge-activated，官方做法是
//      由扩展提供同名谓词函数、每帧返回布尔值，此版本已改为标准实现
//   2. 不再在扩展加载时访问 Scratch.vm.runtime（原版此时 runtime 可能尚未就绪），改为延迟获取
//   3. 键盘 / 鼠标 / 页面事件改为「脉冲 + 帧计数」判定，杜绝漏触发与重复触发
//   4. 新增：定时器周期触发、变量阈值、鼠标按下松开、页面前后台、帧率过低等帽子
//   5. 新增：获取定时器、按键状态查询、鼠标坐标、响度等侦测积木

(function (Scratch) {
  'use strict';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const numOf = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };

  class MoreEvents {
    constructor() {
      this.runtime = null;
      this.timer = 0;
      this.lastTime = 0;
      this.running = false;
      this.rafId = null;

      // 脉冲：值 > 0 表示本帧该事件有效，每帧衰减
      this.pulses = {
        keyPress: {},
        keyRelease: {},
        mouseDown: 0,
        mouseUp: 0,
        visible: 0,
        hidden: 0,
        varChanged: {}
      };
      this.keyDown = {};
      this.lastKeyPressed = '';
      this.lastKeyReleased = '';
      this.mouseX = 0;
      this.mouseY = 0;
      this.mouseDownNow = false;
      this.pageVisible = true;
      this.varValues = {};
      this.trackedSteps = {};      // 周期事件的周期值 -> { prev, pulse }
      this.loudness = 0;
      this.fps = 60;
      this._fpsFrames = 0;
      this._fpsTime = 0;

      this._onKeyDown = this._onKeyDown.bind(this);
      this._onKeyUp = this._onKeyUp.bind(this);
      this._onMouseDown = this._onMouseDown.bind(this);
      this._onMouseUp = this._onMouseUp.bind(this);
      this._onMouseMove = this._onMouseMove.bind(this);

      document.addEventListener('keydown', this._onKeyDown, true);
      document.addEventListener('keyup', this._onKeyUp, true);
      document.addEventListener('mousedown', this._onMouseDown, true);
      document.addEventListener('mouseup', this._onMouseUp, true);
      document.addEventListener('mousemove', this._onMouseMove, true);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') { this.pageVisible = false; this.pulses.hidden = 2; }
        else { this.pageVisible = true; this.pulses.visible = 2; }
      });
    }

    getInfo() {
      return {
        id: 'stMoreEvents_events2',
        name: 'ST更多事件',
        color1: '#FF9800',
        color2: '#E65100',
        blocks: [
          { opcode: 'whenTimerGreaterThan', blockType: 'hat', text: '当定时器 > [SECONDS] 秒', arguments: { SECONDS: { type: 'number', defaultValue: 10 } } },
          { opcode: 'whenTimerEvery', blockType: 'hat', text: '每当定时器经过 [SEC] 秒', arguments: { SEC: { type: 'number', defaultValue: 5 } } },
          { opcode: 'whenLoudnessGreaterThan', blockType: 'hat', text: '当响度 > [VALUE]', arguments: { VALUE: { type: 'number', defaultValue: 30 } } },
          { opcode: 'whenKeyPressed', blockType: 'hat', text: '当按下 [KEY] 键', arguments: { KEY: { type: 'string', menu: 'keyMenu', defaultValue: 'space' } } },
          { opcode: 'whenKeyReleased', blockType: 'hat', text: '当松开 [KEY] 键', arguments: { KEY: { type: 'string', menu: 'keyMenu', defaultValue: 'space' } } },
          { opcode: 'whenVariableChanged', blockType: 'hat', text: '当变量 [VAR] 改变时', arguments: { VAR: { type: 'string', defaultValue: 'my variable' } } },
          { opcode: 'whenVariableGreater', blockType: 'hat', text: '当变量 [VAR] > [VALUE]', arguments: { VAR: { type: 'string', defaultValue: 'my variable' }, VALUE: { type: 'number', defaultValue: 10 } } },
          { opcode: 'whenMouseButton', blockType: 'hat', text: '当鼠标 [ACTION]', arguments: { ACTION: { type: 'string', menu: 'mouseMenu', defaultValue: '按下' } } },
          { opcode: 'whenPageState', blockType: 'hat', text: '当页面 [STATE]', arguments: { STATE: { type: 'string', menu: 'pageMenu', defaultValue: '隐藏' } } },
          { opcode: 'whenFPSBelow', blockType: 'hat', text: '当帧率低于 [VALUE]', arguments: { VALUE: { type: 'number', defaultValue: 30 } } },

          '---',

          { opcode: 'resetTimer', blockType: 'command', text: '重置定时器' },
          { opcode: 'getTimer', blockType: 'reporter', text: '定时器' },
          { opcode: 'getLastKeyPressed', blockType: 'reporter', text: '最后按下的键' },
          { opcode: 'getLastKeyReleased', blockType: 'reporter', text: '最后松开的键' },
          { opcode: 'keyIsDown', blockType: 'Boolean', text: '键 [KEY] 正被按住？', arguments: { KEY: { type: 'string', menu: 'keyMenu', defaultValue: 'space' } } },
          { opcode: 'mouseIsDown', blockType: 'Boolean', text: '鼠标正被按住？' },
          { opcode: 'getMouseX', blockType: 'reporter', text: '鼠标 x' },
          { opcode: 'getMouseY', blockType: 'reporter', text: '鼠标 y' },
          { opcode: 'getLoudness', blockType: 'reporter', text: '当前响度' },
          { opcode: 'getFPS', blockType: 'reporter', text: '当前帧率' }
        ],
        menus: {
          keyMenu: {
            acceptReporters: false,
            items: ['space', 'enter', 'up', 'down', 'left', 'right', 'backspace', 'tab', 'escape',
              'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm',
              'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
              '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']
          },
          mouseMenu: { acceptReporters: false, items: ['按下', '松开'] },
          pageMenu: { acceptReporters: false, items: ['隐藏', '显示'] }
        }
      };
    }

    /* ==================== 生命周期 ==================== */

    _ensure(util) {
      if (!this.runtime && util && util.runtime) this.runtime = util.runtime;
      if (!this.runtime && Scratch.vm && Scratch.vm.runtime) this.runtime = Scratch.vm.runtime;
      if (!this.running) this._start();
    }

    _start() {
      if (this.running) return;
      this.running = true;
      this.lastTime = performance.now();
      this._fpsTime = this.lastTime;
      this._loop = this._loop.bind(this);
      this.rafId = requestAnimationFrame(this._loop);
    }

    _loop(now) {
      this.rafId = requestAnimationFrame(this._loop);
      const delta = (now - this.lastTime) / 1000;
      this.lastTime = now;
      if (delta >= 0 && delta < 1) this.timer += delta;   // 忽略切后台造成的巨大跳变

      // 帧率
      this._fpsFrames++;
      if (now - this._fpsTime >= 500) {
        this.fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsTime));
        this._fpsFrames = 0;
        this._fpsTime = now;
      }

      // 响度
      try {
        const mic = this.runtime && this.runtime.ioDevices && this.runtime.ioDevices.microphone;
        if (mic) this.loudness = mic.getLoudness() || 0;
      } catch (e) { /* ignore */ }

      this._scanVariables();
      this._scanTimerSteps();
      this._decayPulses();
    }

    /** 定时器周期事件：跨过整数倍时打脉冲，多个帽子可共享同一周期 */
    _scanTimerSteps() {
      for (const key in this.trackedSteps) {
        if (!Object.prototype.hasOwnProperty.call(this.trackedSteps, key)) continue;
        const item = this.trackedSteps[key];
        const step = Number(key);
        if (!isFinite(step) || step <= 0) continue;
        const n = Math.floor(this.timer / step);
        if (n > item.prev) { item.pulse = 2; item.prev = n; }
        else if (n < item.prev) { item.prev = n; }   // 定时器被重置
      }
    }

    /** 每帧比对变量值，变化时打一个持续 2 帧的脉冲 */
    _scanVariables() {
      if (!this.runtime || !this.runtime.targets) return;
      for (let i = 0; i < this.runtime.targets.length; i++) {
        const target = this.runtime.targets[i];
        if (!target.variables) continue;
        const ids = Object.keys(target.variables);
        for (let j = 0; j < ids.length; j++) {
          const v = target.variables[ids[j]];
          if (!v || typeof v.name !== 'string') continue;
          const val = v.value;
          if (Object.prototype.hasOwnProperty.call(this.varValues, v.name)) {
            if (this.varValues[v.name] !== val) this.pulses.varChanged[v.name] = 2;
          }
          this.varValues[v.name] = val;
        }
      }
    }

    _decayPulses() {
      const decay = (obj) => {
        for (const k in obj) {
          if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
          if (typeof obj[k] === 'number' && obj[k] > 0) obj[k]--;
        }
      };
      decay(this.pulses.keyPress);
      decay(this.pulses.keyRelease);
      decay(this.pulses.varChanged);
      if (this.pulses.mouseDown > 0) this.pulses.mouseDown--;
      if (this.pulses.mouseUp > 0) this.pulses.mouseUp--;
      if (this.pulses.visible > 0) this.pulses.visible--;
      if (this.pulses.hidden > 0) this.pulses.hidden--;
    }

    /* ==================== 输入事件 ==================== */

    _onKeyDown(e) {
      const key = (e.key || '').toLowerCase();
      if (!key) return;
      if (!this.keyDown[key]) {
        this.keyDown[key] = true;
        this.lastKeyPressed = key;
        this.pulses.keyPress[key] = 2;
      }
    }

    _onKeyUp(e) {
      const key = (e.key || '').toLowerCase();
      if (!key) return;
      if (this.keyDown[key]) {
        this.keyDown[key] = false;
        this.lastKeyReleased = key;
        this.pulses.keyRelease[key] = 2;
      }
    }

    _onMouseDown() {
      this.mouseDownNow = true;
      this.pulses.mouseDown = 2;
    }

    _onMouseUp() {
      this.mouseDownNow = false;
      this.pulses.mouseUp = 2;
    }

    _onMouseMove(e) {
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
    }

    /* ==================== 帽子谓词 ==================== */
    // 带参数的帽子在 scratch-vm 中属于 edge-activated，
    // runtime 会每帧调用同名函数，返回 true 时脚本被启动一次。

    whenTimerGreaterThan(args, util) {
      this._ensure(util);
      return this.timer > numOf(args.SECONDS, 10);
    }

    whenTimerEvery(args, util) {
      this._ensure(util);
      const step = Math.max(0.1, numOf(args.SEC, 5));
      const key = String(step);
      if (!this.trackedSteps[key]) {
        // 首次注册：以当前时刻为基准，避免刚放下积木就立刻触发
        this.trackedSteps[key] = { prev: Math.floor(this.timer / step), pulse: 0 };
      }
      return this.trackedSteps[key].pulse > 0;
    }

    whenLoudnessGreaterThan(args, util) {
      this._ensure(util);
      return this.loudness > numOf(args.VALUE, 30);
    }

    whenKeyPressed(args, util) {
      this._ensure(util);
      const key = String(args.KEY || 'space').toLowerCase();
      return (this.pulses.keyPress[key] || 0) > 0;
    }

    whenKeyReleased(args, util) {
      this._ensure(util);
      const key = String(args.KEY || 'space').toLowerCase();
      return (this.pulses.keyRelease[key] || 0) > 0;
    }

    whenVariableChanged(args, util) {
      this._ensure(util);
      const name = String(args.VAR || '').trim();
      if (!name) return false;
      return (this.pulses.varChanged[name] || 0) > 0;
    }

    whenVariableGreater(args, util) {
      this._ensure(util);
      const name = String(args.VAR || '').trim();
      if (!name) return false;
      const v = Number(this.varValues[name]);
      return isFinite(v) && v > numOf(args.VALUE, 10);
    }

    whenMouseButton(args, util) {
      this._ensure(util);
      return String(args.ACTION) === '松开' ? this.pulses.mouseUp > 0 : this.pulses.mouseDown > 0;
    }

    whenPageState(args, util) {
      this._ensure(util);
      return String(args.STATE) === '显示' ? this.pulses.visible > 0 : this.pulses.hidden > 0;
    }

    whenFPSBelow(args, util) {
      this._ensure(util);
      const t = numOf(args.VALUE, 30);
      return this.fps > 0 && this.fps < t;
    }

    /* ==================== 普通积木 ==================== */

    resetTimer(args, util) {
      this._ensure(util);
      this.timer = 0;
      for (const key in this.trackedSteps) {
        if (Object.prototype.hasOwnProperty.call(this.trackedSteps, key)) {
          this.trackedSteps[key].prev = 0;
          this.trackedSteps[key].pulse = 0;
        }
      }
    }

    getTimer(args, util) {
      this._ensure(util);
      return Math.round(this.timer * 1000) / 1000;
    }

    getLastKeyPressed(args, util) { this._ensure(util); return this.lastKeyPressed; }
    getLastKeyReleased(args, util) { this._ensure(util); return this.lastKeyReleased; }

    keyIsDown(args, util) {
      this._ensure(util);
      return !!this.keyDown[String(args.KEY || 'space').toLowerCase()];
    }

    mouseIsDown(args, util) { this._ensure(util); return this.mouseDownNow; }
    getMouseX(args, util) { this._ensure(util); return this.mouseX; }
    getMouseY(args, util) { this._ensure(util); return this.mouseY; }
    getLoudness(args, util) { this._ensure(util); return Math.round(this.loudness); }
    getFPS(args, util) { this._ensure(util); return this.fps; }
  }

  Scratch.extensions.register(new MoreEvents());
})(Scratch);
