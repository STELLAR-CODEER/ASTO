// ==TurboWarp Extension==
// name: ST 灵动视窗 2.0
// description: 舞台弹窗工具箱：文本 / 选择 / 强制观看 / 输入 / 网页弹窗，支持阻塞等待用户操作、材质、配色与动画。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 灵动视窗 2.5.0 —— 优化版
// 更新内容：
//   1. 新增「等待用户操作」阻塞版弹窗（返回 Promise），脚本可真正等待选择 / 输入结果
//   2. 强制观看改为精确倒计时（不再受 setInterval 漂移影响，显示到 0.1 秒）
//   3. 点击遮罩关闭时不再污染上一次的选择结果；新增「取消」语义
//   4. 输入弹窗补齐确定按钮（原来只能回车），并实时校验 + 字数统计
//   5. 颜色参数改为真彩选择器，材质样式抽成 CSS 类
//   6. 支持 Esc 关闭、按钮配色自定义、动画时长自定义、弹窗状态查询

(function (Scratch) {
  'use strict';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const numOf = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };

  class DynamicWindow2 {
    constructor() {
      this.activeOverlay = null;
      this.lastChoice = '';
      this.lastInput = '';
      this.lastResult = '';        // 确定 / 取消 / 关闭 / 超时
      this.isModalOpen = false;

      this.forceTimer = null;
      this.forceRAF = null;

      // 样式
      this.windowBackgroundColor = '#FFFFFF';
      this.windowTextColor = '#333333';
      this.windowMaterial = '纯色';
      this.animDuration = 0.45;    // 秒
      this.btnPrimaryColor = '#2196F3';
      this.btnSecondaryColor = '#9e9e9e';
      this.overlayColor = 'rgba(0,0,0,0.5)';
      this.closeOnMask = true;     // 点击遮罩是否关闭（阻塞弹窗下无效）

      this._styleInjected = false;
      this._injectStyles();
    }

    getInfo() {
      return {
        id: 'stDynamicWindow2_window2',
        name: 'ST灵动视窗2.0',
        color1: '#5B4CAF',
        color2: '#3B2C8F',
        blocks: [
          {
            opcode: 'showTextModal', blockType: 'command',
            text: '显示纯文本弹窗 标题 [TITLE] 内容 [CONTENT]',
            arguments: {
              TITLE: { type: 'string', defaultValue: '提示' },
              CONTENT: { type: 'string', defaultValue: '这是一条消息' }
            }
          },
          {
            opcode: 'showChoiceModal', blockType: 'command',
            text: '显示选择弹窗 标题 [TITLE] 内容 [CONTENT] 选项1 [OPT1] 选项2 [OPT2] 选项3 [OPT3]',
            arguments: {
              TITLE: { type: 'string', defaultValue: '请选择' },
              CONTENT: { type: 'string', defaultValue: '请选择一个选项' },
              OPT1: { type: 'string', defaultValue: '确定' },
              OPT2: { type: 'string', defaultValue: '取消' },
              OPT3: { type: 'string', defaultValue: '' }
            }
          },
          {
            opcode: 'showNoticeModal', blockType: 'command',
            text: '显示强制观看弹窗 标题 [TITLE] 内容 [CONTENT] 强制观看 [SECONDS] 秒',
            arguments: {
              TITLE: { type: 'string', defaultValue: '重要提醒' },
              CONTENT: { type: 'string', defaultValue: '请仔细阅读此内容' },
              SECONDS: { type: 'number', defaultValue: 5 }
            }
          },
          {
            opcode: 'showInputModal', blockType: 'command',
            text: '显示输入弹窗 标题 [TITLE] 内容 [CONTENT] 最少 [MIN] 最多 [MAX] 中文 [CH] 英文 [EN] 数字 [NUM]',
            arguments: {
              TITLE: { type: 'string', defaultValue: '输入' },
              CONTENT: { type: 'string', defaultValue: '请输入内容' },
              MIN: { type: 'number', defaultValue: 1 },
              MAX: { type: 'number', defaultValue: 20 },
              CH: { type: 'string', menu: 'allowMenu', defaultValue: '允许' },
              EN: { type: 'string', menu: 'allowMenu', defaultValue: '允许' },
              NUM: { type: 'string', menu: 'allowMenu', defaultValue: '允许' }
            }
          },
          {
            opcode: 'showWebModal', blockType: 'command',
            text: '显示网页弹窗 标题 [TITLE] 网址 [URL]',
            arguments: {
              TITLE: { type: 'string', defaultValue: '网页' },
              URL: { type: 'string', defaultValue: 'https://example.com' }
            }
          },

          '---',

          {
            opcode: 'waitChoiceModal', blockType: 'command',
            text: '等待选择弹窗 标题 [TITLE] 内容 [CONTENT] 选项1 [OPT1] 选项2 [OPT2] 选项3 [OPT3]',
            arguments: {
              TITLE: { type: 'string', defaultValue: '请选择' },
              CONTENT: { type: 'string', defaultValue: '请选择一个选项' },
              OPT1: { type: 'string', defaultValue: '确定' },
              OPT2: { type: 'string', defaultValue: '取消' },
              OPT3: { type: 'string', defaultValue: '' }
            }
          },
          {
            opcode: 'waitInputModal', blockType: 'command',
            text: '等待输入弹窗 标题 [TITLE] 内容 [CONTENT] 最少 [MIN] 最多 [MAX] 中文 [CH] 英文 [EN] 数字 [NUM]',
            arguments: {
              TITLE: { type: 'string', defaultValue: '输入' },
              CONTENT: { type: 'string', defaultValue: '请输入内容' },
              MIN: { type: 'number', defaultValue: 1 },
              MAX: { type: 'number', defaultValue: 20 },
              CH: { type: 'string', menu: 'allowMenu', defaultValue: '允许' },
              EN: { type: 'string', menu: 'allowMenu', defaultValue: '允许' },
              NUM: { type: 'string', menu: 'allowMenu', defaultValue: '允许' }
            }
          },
          {
            opcode: 'waitTextModal', blockType: 'command',
            text: '等待确认弹窗 标题 [TITLE] 内容 [CONTENT]',
            arguments: {
              TITLE: { type: 'string', defaultValue: '提示' },
              CONTENT: { type: 'string', defaultValue: '点击下方按钮继续' }
            }
          },

          '---',

          {
            opcode: 'setBackgroundColor', blockType: 'command',
            text: '设置弹窗背景颜色 [COLOR]',
            arguments: { COLOR: { type: 'color', defaultValue: '#FFFFFF' } }
          },
          {
            opcode: 'setTextColor', blockType: 'command',
            text: '设置弹窗字体颜色 [COLOR]',
            arguments: { COLOR: { type: 'color', defaultValue: '#333333' } }
          },
          {
            opcode: 'setMaterial', blockType: 'command',
            text: '设置弹窗材质 [MATERIAL]',
            arguments: { MATERIAL: { type: 'string', menu: 'materialMenu', defaultValue: '纯色' } }
          },
          {
            opcode: 'setButtonColor', blockType: 'command',
            text: '设置弹窗按钮颜色 主 [C1] 次 [C2]',
            arguments: {
              C1: { type: 'color', defaultValue: '#2196F3' },
              C2: { type: 'color', defaultValue: '#9e9e9e' }
            }
          },
          {
            opcode: 'setOverlayColor', blockType: 'command',
            text: '设置遮罩颜色 [COLOR]',
            arguments: { COLOR: { type: 'color', defaultValue: '#000000' } }
          },
          {
            opcode: 'setAnimDuration', blockType: 'command',
            text: '设置弹窗动画时长 [SEC] 秒',
            arguments: { SEC: { type: 'number', defaultValue: 0.45 } }
          },
          {
            opcode: 'setMaskClose', blockType: 'command',
            text: '[MODE] 点击空白处关闭弹窗',
            arguments: { MODE: { type: 'string', menu: 'allowMenu', defaultValue: '允许' } }
          },
          {
            opcode: 'setWindowVisible', blockType: 'command',
            text: '设置弹窗显示 [VISIBLE]',
            arguments: { VISIBLE: { type: 'string', menu: 'visibleMenu', defaultValue: '显示' } }
          },
          { opcode: 'closeModal', blockType: 'command', text: '关闭当前弹窗' },

          '---',

          { opcode: 'getLastInput', blockType: 'reporter', text: '获取上一次输入文本' },
          { opcode: 'getLastChoice', blockType: 'reporter', text: '获取上一次选择选项' },
          { opcode: 'getLastResult', blockType: 'reporter', text: '获取上一次弹窗结果' },
          { opcode: 'modalIsOpen', blockType: 'Boolean', text: '弹窗打开中？' }
        ],
        menus: {
          allowMenu: { acceptReporters: true, items: ['允许', '禁止'] },
          materialMenu: { acceptReporters: true, items: ['纯色', '毛玻璃', '液态玻璃', '亚克力'] },
          visibleMenu: { acceptReporters: true, items: ['显示', '隐藏'] }
        }
      };
    }

    /* ---------------------- 样式与 DOM 基础 ---------------------- */

    _injectStyles() {
      if (document.getElementById('st-dynamic-window-styles')) return;
      const style = document.createElement('style');
      style.id = 'st-dynamic-window-styles';
      style.textContent = `
        .st-modal-glass { backdrop-filter: blur(15px); -webkit-backdrop-filter: blur(15px); }
        .st-modal-liquid { backdrop-filter: blur(35px) saturate(180%); -webkit-backdrop-filter: blur(35px) saturate(180%); border:1px solid rgba(255,255,255,0.5); }
        .st-modal-acrylic { backdrop-filter: blur(25px) saturate(120%) contrast(90%); -webkit-backdrop-filter: blur(25px) saturate(120%) contrast(90%); border:1px solid rgba(255,255,255,0.3); }
        .st-win-btn { border:none; cursor:pointer; font:inherit; transition: transform .12s ease, filter .12s ease; }
        .st-win-btn:hover { filter: brightness(1.1); }
        .st-win-btn:active { transform: scale(.96); }
        .st-win-btn:disabled { cursor:not-allowed; opacity:.55; filter:none; }
      `;
      document.head.appendChild(style);
    }

    _applyDialogStyle(dialog) {
      dialog.style.color = this.windowTextColor;
      dialog.classList.remove('st-modal-glass', 'st-modal-liquid', 'st-modal-acrylic');
      switch (this.windowMaterial) {
        case '毛玻璃':
          dialog.classList.add('st-modal-glass');
          dialog.style.backgroundColor = this.windowBackgroundColor;
          break;
        case '液态玻璃':
          dialog.classList.add('st-modal-liquid');
          dialog.style.backgroundColor = 'rgba(255,255,255,0.15)';
          break;
        case '亚克力':
          dialog.classList.add('st-modal-acrylic');
          dialog.style.backgroundColor = 'rgba(240,240,240,0.25)';
          break;
        default:
          dialog.style.backgroundColor = this.windowBackgroundColor;
      }
    }

    _createOverlay(blocking) {
      const overlay = document.createElement('div');
      overlay.className = 'st-win-overlay';
      const s = overlay.style;
      s.position = 'fixed'; s.top = '0'; s.left = '0';
      s.width = '100%'; s.height = '100%';
      s.display = 'flex'; s.alignItems = 'center'; s.justifyContent = 'center';
      s.zIndex = '10000'; s.cursor = 'pointer'; s.pointerEvents = 'auto';
      s.opacity = '0';
      s.transition = 'opacity 0.25s ease';
      // 从 rgba 颜色派生遮罩：这里直接用可配置颜色 + 固定 0.5 透明度
      s.backgroundColor = blocking ? 'rgba(0,0,0,0.55)' : this.overlayColor;
      overlay.setAttribute('data-st-modal', 'true');
      return overlay;
    }

    _createDialog() {
      const dialog = document.createElement('div');
      const s = dialog.style;
      s.padding = '20px 24px';
      s.borderRadius = '16px';
      s.boxShadow = '0 10px 30px rgba(0,0,0,0.2)';
      s.minWidth = '280px';
      s.maxWidth = 'min(80vw, 720px)';
      s.maxHeight = '85vh';
      s.overflow = 'auto';
      s.fontFamily = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
      s.transform = 'scale(0.7)';
      s.opacity = '0';
      s.transition = 'transform ' + this.animDuration + 's cubic-bezier(0.2,1.8,0.4,1), opacity ' +
        Math.max(0.15, this.animDuration * 0.6).toFixed(2) + 's ease';
      this._applyDialogStyle(dialog);
      return dialog;
    }

    _titleEl(text) {
      const el = document.createElement('div');
      el.textContent = text;
      el.style.fontSize = '18px';
      el.style.fontWeight = 'bold';
      el.style.marginBottom = '8px';
      el.style.wordBreak = 'break-word';
      return el;
    }

    _contentEl(text) {
      const el = document.createElement('div');
      el.textContent = text;
      el.style.fontSize = '15px';
      el.style.lineHeight = '1.6';
      el.style.whiteSpace = 'pre-wrap';
      el.style.wordBreak = 'break-word';
      return el;
    }

    _button(text, primary) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'st-win-btn';
      btn.textContent = text;
      btn.style.padding = '8px 20px';
      btn.style.borderRadius = '20px';
      btn.style.fontSize = '14px';
      btn.style.color = '#fff';
      btn.style.background = primary ? this.btnPrimaryColor : this.btnSecondaryColor;
      return btn;
    }

    _animateIn(overlay, dialog) {
      requestAnimationFrame(() => {
        overlay.style.opacity = '1';
        dialog.style.opacity = '1';
        dialog.style.transform = 'scale(1)';
      });
    }

    _animateClose(overlay) {
      if (!overlay) return;
      overlay.style.opacity = '0';
      const dialog = overlay.querySelector('div');
      if (dialog) { dialog.style.opacity = '0'; dialog.style.transform = 'scale(0.7)'; }
      setTimeout(() => {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        if (this.activeOverlay === overlay) { this.activeOverlay = null; this.isModalOpen = false; }
      }, Math.max(260, this.animDuration * 1000));
    }

    _closeCurrent(result) {
      if (this.forceTimer) { clearInterval(this.forceTimer); this.forceTimer = null; }
      if (this.forceRAF) { cancelAnimationFrame(this.forceRAF); this.forceRAF = null; }
      this._removeEsc();
      if (result) this.lastResult = result;
      if (this.activeOverlay) {
        const ov = this.activeOverlay;
        this.activeOverlay = null;
        this._animateClose(ov);
      }
      const r = this._resolve;
      this._resolve = null;
      if (r) r();
    }

    _bindEsc(handler) {
      this._removeEsc();
      this._escHandler = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); handler(); }
      };
      document.addEventListener('keydown', this._escHandler);
    }

    _removeEsc() {
      if (this._escHandler) {
        document.removeEventListener('keydown', this._escHandler);
        this._escHandler = null;
      }
    }

    /** 挂载弹窗并返回 Promise（阻塞积木用） */
    _mount(overlay, dialog, resolve) {
      this._closeCurrent();
      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      this._animateIn(overlay, dialog);
      this.activeOverlay = overlay;
      this.isModalOpen = true;
      this._resolve = resolve || null;
      return overlay;
    }

    /* ---------------------- 弹窗类型 ---------------------- */

    showTextModal(args) { this._text(String(args.TITLE), String(args.CONTENT), false); }

    waitTextModal(args) {
      return new Promise(resolve => { this._text(String(args.TITLE), String(args.CONTENT), true, resolve); });
    }

    _text(title, content, blocking, resolve) {
      const overlay = this._createOverlay(blocking);
      const dialog = this._createDialog();
      dialog.appendChild(this._titleEl(title));
      dialog.appendChild(this._contentEl(content));

      const row = document.createElement('div');
      row.style.display = 'flex'; row.style.gap = '10px'; row.style.justifyContent = 'flex-end'; row.style.marginTop = '16px';
      const ok = this._button('确定', true);
      row.appendChild(ok);
      dialog.appendChild(row);

      const done = (res) => { this.lastResult = res; this._closeCurrent(res); };
      ok.addEventListener('click', e => { e.stopPropagation(); done('确定'); });
      this._bindEsc(() => done('关闭'));
      overlay.addEventListener('click', e => {
        if (e.target === overlay && !blocking && this.closeOnMask) done('关闭');
      });

      this._mount(overlay, dialog, resolve);
    }

    showChoiceModal(args) { this._choice(args, false); }

    waitChoiceModal(args) {
      return new Promise(resolve => { this._choice(args, true, resolve); });
    }

    _choice(args, blocking, resolve) {
      const title = String(args.TITLE);
      const content = String(args.CONTENT);
      const options = [String(args.OPT1), String(args.OPT2), String(args.OPT3)]
        .map(o => o.trim()).filter(o => o !== '');

      if (options.length < 1) return;

      const overlay = this._createOverlay(blocking);
      const dialog = this._createDialog();
      dialog.appendChild(this._titleEl(title));
      const c = this._contentEl(content);
      c.style.marginBottom = '16px';
      dialog.appendChild(c);

      const row = document.createElement('div');
      row.style.display = 'flex'; row.style.gap = '10px'; row.style.justifyContent = 'center'; row.style.flexWrap = 'wrap';
      options.forEach((opt, i) => {
        const btn = this._button(opt, i === 0);
        btn.addEventListener('click', e => {
          e.stopPropagation();
          this.lastChoice = opt;
          this.lastResult = opt;
          this._closeCurrent(opt);
        });
        row.appendChild(btn);
      });
      dialog.appendChild(row);

      // 阻塞弹窗不允许点遮罩逃逸，避免脚本永久卡住后拿不到结果
      this._bindEsc(() => { if (!blocking) this._closeCurrent('关闭'); });
      overlay.addEventListener('click', e => {
        if (e.target === overlay && !blocking && this.closeOnMask) this._closeCurrent('关闭');
      });

      this._mount(overlay, dialog, resolve);
    }

    showNoticeModal(args) {
      const title = String(args.TITLE);
      const content = String(args.CONTENT);
      const seconds = clamp(numOf(args.SECONDS, 5), 0.5, 600);

      const overlay = this._createOverlay(true);
      const dialog = this._createDialog();
      dialog.appendChild(this._titleEl(title));
      const c = this._contentEl(content);
      c.style.marginBottom = '12px';
      dialog.appendChild(c);

      const countdownEl = document.createElement('div');
      countdownEl.style.fontSize = '14px';
      countdownEl.style.color = '#888';
      countdownEl.style.textAlign = 'center';
      dialog.appendChild(countdownEl);

      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      this._animateIn(overlay, dialog);

      const endAt = performance.now() + seconds * 1000;
      const paint = () => {
        const left = Math.max(0, (endAt - performance.now()) / 1000);
        countdownEl.textContent = left > 0
          ? `请在 ${left.toFixed(1)} 秒后关闭`
          : '已可关闭';
        return left;
      };
      paint();

      this._closeCurrent();
      this.activeOverlay = overlay;
      this.isModalOpen = true;

      const tick = () => {
        const left = paint();
        if (left <= 0) {
          cancelAnimationFrame(this.forceRAF);
          this.forceRAF = null;
          countdownEl.style.color = '#4caf50';
          countdownEl.textContent = '可以关闭了';
          const btn = this._button('关闭', true);
          btn.style.display = 'block';
          btn.style.margin = '12px auto 0';
          btn.addEventListener('click', e => { e.stopPropagation(); this._closeCurrent('确定'); });
          if (!countdownEl.nextSibling) dialog.appendChild(btn);
          return;
        }
        this.forceRAF = requestAnimationFrame(tick);
      };
      this.forceRAF = requestAnimationFrame(tick);

      overlay.addEventListener('click', () => {
        const left = Math.max(0, (endAt - performance.now()) / 1000);
        if (left > 0) {
          countdownEl.style.color = '#e53935';
          countdownEl.textContent = `还需等待 ${left.toFixed(1)} 秒`;
        }
      });
    }

    showInputModal(args) { this._input(args, false); }

    waitInputModal(args) {
      return new Promise(resolve => { this._input(args, true, resolve); });
    }

    _input(args, blocking, resolve) {
      const title = String(args.TITLE);
      const content = String(args.CONTENT);
      const minLen = Math.max(0, Math.floor(numOf(args.MIN, 1)));
      const maxLen = Math.max(minLen, Math.floor(numOf(args.MAX, 20)));
      const allowCN = String(args.CH) !== '禁止';
      const allowEN = String(args.EN) !== '禁止';
      const allowNUM = String(args.NUM) !== '禁止';

      const overlay = this._createOverlay(blocking);
      const dialog = this._createDialog();
      dialog.appendChild(this._titleEl(title));
      const c = this._contentEl(content);
      c.style.marginBottom = '12px';
      dialog.appendChild(c);

      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = `请输入 ${minLen}~${maxLen} 个字符`;
      input.maxLength = maxLen > 0 ? maxLen : 524288;
      Object.assign(input.style, {
        width: '100%', padding: '9px 10px', fontSize: '14px',
        border: '1px solid #ccc', borderRadius: '6px', boxSizing: 'border-box',
        marginBottom: '6px', background: '#fff', color: '#333'
      });
      dialog.appendChild(input);

      const meta = document.createElement('div');
      meta.style.fontSize = '11px';
      meta.style.color = '#999';
      meta.style.marginBottom = '2px';
      dialog.appendChild(meta);

      const errorEl = document.createElement('div');
      errorEl.style.fontSize = '12px';
      errorEl.style.color = '#e53935';
      errorEl.style.minHeight = '16px';
      dialog.appendChild(errorEl);

      const row = document.createElement('div');
      row.style.display = 'flex'; row.style.gap = '10px'; row.style.justifyContent = 'flex-end'; row.style.marginTop = '10px';
      const okBtn = this._button('确定', true);
      const cancelBtn = this._button('取消', false);
      row.appendChild(cancelBtn);
      row.appendChild(okBtn);
      dialog.appendChild(row);

      const validate = (text) => {
        if (text.length < minLen) return `至少输入 ${minLen} 个字符（当前 ${text.length}）`;
        if (text.length > maxLen) return `最多输入 ${maxLen} 个字符（当前 ${text.length}）`;
        if (!allowCN && /[\u4e00-\u9fa5]/.test(text)) return '不允许输入中文';
        if (!allowEN && /[a-zA-Z]/.test(text)) return '不允许输入英文';
        if (!allowNUM && /[0-9]/.test(text)) return '不允许输入数字';
        return '';
      };

      const updateMeta = () => { meta.textContent = `${input.value.length} / ${maxLen} 字`; };

      const submit = () => {
        const val = input.value;
        const err = validate(val);
        if (err) { errorEl.textContent = err; input.focus(); return; }
        this.lastInput = val;
        this.lastResult = '确定';
        this._closeCurrent('确定');
      };

      okBtn.addEventListener('click', e => { e.stopPropagation(); submit(); });
      cancelBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (blocking) { this.lastInput = ''; this.lastResult = '取消'; this._closeCurrent('取消'); }
        else this._closeCurrent('取消');
      });
      input.addEventListener('input', () => { updateMeta(); errorEl.textContent = ''; });
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });

      this._bindEsc(() => { if (!blocking) this._closeCurrent('关闭'); });
      overlay.addEventListener('click', e => {
        if (e.target === overlay && !blocking && this.closeOnMask) this._closeCurrent('关闭');
      });

      this._mount(overlay, dialog, resolve);
      updateMeta();
      setTimeout(() => { try { input.focus(); } catch (e) { /* ignore */ } }, Math.max(80, this.animDuration * 1000));
    }

    showWebModal(args) {
      const title = String(args.TITLE);
      const url = String(args.URL);

      const overlay = this._createOverlay(false);
      overlay.style.cursor = 'default';
      const dialog = this._createDialog();
      dialog.style.width = '80%';
      dialog.style.height = '80%';
      dialog.style.maxWidth = '1200px';
      dialog.style.maxHeight = '800px';
      dialog.style.display = 'flex';
      dialog.style.flexDirection = 'column';
      dialog.style.padding = '0';
      dialog.style.overflow = 'hidden';

      const bar = document.createElement('div');
      Object.assign(bar.style, {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 16px', background: 'rgba(128,128,128,0.12)', borderBottom: '1px solid rgba(128,128,128,0.25)'
      });
      const t = document.createElement('span');
      t.textContent = title;
      t.style.fontSize = '16px'; t.style.fontWeight = 'bold';
      bar.appendChild(t);

      const btns = document.createElement('div');
      btns.style.display = 'flex'; btns.style.gap = '10px';
      const mk = (label, title_, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.title = title_;
        Object.assign(b.style, { border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '17px', color: 'inherit' });
        b.addEventListener('click', e => { e.stopPropagation(); fn(); });
        btns.appendChild(b);
        return b;
      };
      const iframeBox = document.createElement('div');
      mk('⛶', '全屏', () => this._requestFullscreen(iframeBox));
      mk('✕', '关闭', () => this._closeCurrent('关闭'));
      bar.appendChild(btns);
      dialog.appendChild(bar);

      iframeBox.style.flex = '1';
      iframeBox.style.width = '100%';
      iframeBox.style.position = 'relative';
      iframeBox.style.background = '#fff';

      const iframe = document.createElement('iframe');
      iframe.src = url;
      Object.assign(iframe.style, { width: '100%', height: '100%', border: 'none', display: 'block' });
      iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts allow-popups allow-forms');
      iframe.setAttribute('referrerpolicy', 'no-referrer');
      iframeBox.appendChild(iframe);
      dialog.appendChild(iframeBox);

      this._bindEsc(() => this._closeCurrent('关闭'));
      this._mount(overlay, dialog, null);
    }

    _requestFullscreen(element) {
      const fn = element.requestFullscreen || element.webkitRequestFullscreen || element.msRequestFullscreen;
      if (fn) { try { fn.call(element); } catch (e) { /* ignore */ } }
    }

    /* ---------------------- 设置 / 查询 ---------------------- */

    setBackgroundColor(args) {
      this.windowBackgroundColor = String(args.COLOR);
      this._restyleActive();
    }
    setTextColor(args) {
      this.windowTextColor = String(args.COLOR);
      this._restyleActive();
    }
    setMaterial(args) {
      this.windowMaterial = String(args.MATERIAL);
      this._restyleActive();
    }
    setButtonColor(args) {
      this.btnPrimaryColor = String(args.C1);
      this.btnSecondaryColor = String(args.C2);
    }
    setOverlayColor(args) { this.overlayColor = String(args.COLOR); }
    setAnimDuration(args) { this.animDuration = clamp(numOf(args.SEC, 0.45), 0.05, 3); }
    setMaskClose(args) { this.closeOnMask = String(args.MODE) !== '禁止'; }

    setWindowVisible(args) {
      const visible = String(args.VISIBLE) !== '隐藏';
      if (this.activeOverlay) this.activeOverlay.style.display = visible ? 'flex' : 'none';
    }

    closeModal() { this._closeCurrent('关闭'); }

    getLastInput() { return this.lastInput; }
    getLastChoice() { return this.lastChoice; }
    getLastResult() { return this.lastResult; }
    modalIsOpen() { return !!this.isModalOpen; }

    _restyleActive() {
      if (!this.activeOverlay) return;
      const dialog = this.activeOverlay.querySelector('div');
      if (dialog) this._applyDialogStyle(dialog);
    }
  }

  Scratch.extensions.register(new DynamicWindow2());
})(Scratch);
