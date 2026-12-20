// ==TurboWarp Extension==
// name: ST 文字官
// description: 在舞台上创建可自由命名的文字标签：支持渐变色文字、八种背景材质、阴影描边、旋转对齐与 Scratch 坐标定位。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 文字官 v2.0.0 —— 优化版
// 更新内容：
//   1. 修复「渐变文字 + 背景」互相覆盖的核心 Bug（渐变与背景现在由内外两层分别承担）
//   2. 舞台缩放 / 进入全屏 / 切换项目时自动重新定位（原版只在显示时算一次）
//   3. 新增：字重、斜体、阴影、描边、透明度、旋转、对齐、最大宽度、行高、层级、清空全部、获取内容
//   4. 颜色参数改为真彩选择器，同时保留常用色与五种渐变
//   5. 所有文字安全写入，含 < > & 也不会破坏页面

(function (Scratch) {
  'use strict';

  const GRADIENTS = {
    'gradient-rainbow': 'linear-gradient(90deg, red, orange, yellow, green, #2196f3, indigo, violet)',
    'gradient-fire': 'linear-gradient(45deg, #ff4e50, #f9d423)',
    'gradient-ocean': 'linear-gradient(135deg, #00b4db, #0083b0)',
    'gradient-sunset': 'linear-gradient(135deg, #f6d365 0%, #fda085 100%)',
    'gradient-forest': 'linear-gradient(135deg, #134e5e, #71b280)',
    'gradient-aurora': 'linear-gradient(135deg, #7F7FD5, #86A8E7, #91EAE4)'
  };

  const MATERIALS = {
    '纯色': '',
    '液态玻璃': 'st-mat-liquid',
    '毛玻璃': 'st-mat-frosted',
    '亚克力': 'st-mat-acrylic',
    '磨砂黑': 'st-mat-matte-black',
    '极光玻璃': 'st-mat-aurora',
    '半透蓝': 'st-mat-semi-blue',
    '深色玻璃': 'st-mat-dark-glass'
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const numOf = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };

  const FONT_FAMILY = '"PingFang SC","Microsoft YaHei","Hiragino Sans GB",system-ui,-apple-system,sans-serif';

  class TextManager {
    constructor() {
      this.runtime = null;
      this.root = null;
      this.tags = {};       // name -> tag
      this._resizeBound = false;
    }

    getInfo() {
      return {
        id: 'stTextManager_textmgr20',
        name: 'ST文字官',
        color1: '#FF9800',
        color2: '#F57C00',
        blocks: [
          { opcode: 'showText', blockType: 'command', text: '显示文字 [NAME] 内容 [TEXT] 在 x:[X] y:[Y]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, TEXT: { type: 'string', defaultValue: '你好' }, X: { type: 'number', defaultValue: 0 }, Y: { type: 'number', defaultValue: 0 } } },
          { opcode: 'updateText', blockType: 'command', text: '更新文字 [NAME] 内容为 [TEXT]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, TEXT: { type: 'string', defaultValue: '新内容' } } },
          { opcode: 'hideText', blockType: 'command', text: '隐藏文字 [NAME]', arguments: { NAME: { type: 'string', defaultValue: '标签1' } } },
          { opcode: 'showTextAgain', blockType: 'command', text: '重新显示文字 [NAME]', arguments: { NAME: { type: 'string', defaultValue: '标签1' } } },
          { opcode: 'deleteText', blockType: 'command', text: '删除文字 [NAME]', arguments: { NAME: { type: 'string', defaultValue: '标签1' } } },
          { opcode: 'clearAllText', blockType: 'command', text: '清空所有文字' },

          '---',

          { opcode: 'setPosition', blockType: 'command', text: '设置文字 [NAME] 位置为 x:[X] y:[Y]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, X: { type: 'number', defaultValue: 0 }, Y: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setTextColor', blockType: 'command', text: '设置文字 [NAME] 颜色为 [COLOR]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, COLOR: { type: 'color', defaultValue: '#ffffff' } } },
          { opcode: 'setGradient', blockType: 'command', text: '设置文字 [NAME] 渐变 [GRAD]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, GRAD: { type: 'string', menu: 'gradientMenu', defaultValue: 'gradient-rainbow' } } },
          { opcode: 'setBgColor', blockType: 'command', text: '设置文字 [NAME] 背景颜色为 [COLOR]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, COLOR: { type: 'color', defaultValue: '#000000' } } },
          { opcode: 'setBgMaterial', blockType: 'command', text: '设置文字 [NAME] 背景材质为 [MATERIAL]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, MATERIAL: { type: 'string', menu: 'materialMenu', defaultValue: '纯色' } } },
          { opcode: 'setBgVisible', blockType: 'command', text: '设置文字 [NAME] 显示背景 [VISIBLE]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, VISIBLE: { type: 'string', menu: 'bgVisibleMenu', defaultValue: '有' } } },
          { opcode: 'setSize', blockType: 'command', text: '设置文字 [NAME] 大小为 [SIZE] 像素', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, SIZE: { type: 'number', defaultValue: 24 } } },
          { opcode: 'setFontWeight', blockType: 'command', text: '设置文字 [NAME] 粗细为 [WEIGHT]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, WEIGHT: { type: 'string', menu: 'weightMenu', defaultValue: '常规' } } },
          { opcode: 'setItalic', blockType: 'command', text: '设置文字 [NAME] 斜体 [MODE]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, MODE: { type: 'string', menu: 'onOffMenu', defaultValue: '开' } } },
          { opcode: 'setAlign', blockType: 'command', text: '设置文字 [NAME] 对齐为 [ALIGN]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, ALIGN: { type: 'string', menu: 'alignMenu', defaultValue: '居中' } } },
          { opcode: 'setMaxWidth', blockType: 'command', text: '设置文字 [NAME] 最大宽度 [W] 像素（0=不限制）', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, W: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setLineHeight', blockType: 'command', text: '设置文字 [NAME] 行高为 [H] 倍', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, H: { type: 'number', defaultValue: 1.4 } } },
          { opcode: 'setOpacity', blockType: 'command', text: '设置文字 [NAME] 透明度为 [N] %', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, N: { type: 'number', defaultValue: 100 } } },
          { opcode: 'setRotation', blockType: 'command', text: '设置文字 [NAME] 旋转 [D] 度', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, D: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setShadow', blockType: 'command', text: '设置文字 [NAME] 阴影 [MODE]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, MODE: { type: 'string', menu: 'onOffMenu', defaultValue: '开' } } },
          { opcode: 'setOutline', blockType: 'command', text: '设置文字 [NAME] 描边颜色 [COLOR] 宽度 [W]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, COLOR: { type: 'color', defaultValue: '#000000' }, W: { type: 'number', defaultValue: 0 } } },
          { opcode: 'setLayer', blockType: 'command', text: '设置文字 [NAME] 层级为 [Z]', arguments: { NAME: { type: 'string', defaultValue: '标签1' }, Z: { type: 'number', defaultValue: 10 } } },

          '---',

          { opcode: 'getText', blockType: 'reporter', text: '获取文字 [NAME] 的内容', arguments: { NAME: { type: 'string', defaultValue: '标签1' } } },
          { opcode: 'textExists', blockType: 'Boolean', text: '文字 [NAME] 已显示？', arguments: { NAME: { type: 'string', defaultValue: '标签1' } } },
          { opcode: 'getTextCount', blockType: 'reporter', text: '当前文字数量' }
        ],
        menus: {
          materialMenu: { acceptReporters: true, items: Object.keys(MATERIALS) },
          bgVisibleMenu: { acceptReporters: true, items: ['有', '否'] },
          onOffMenu: { acceptReporters: true, items: ['开', '关'] },
          weightMenu: { acceptReporters: true, items: ['细', '常规', '中等', '粗', '特粗'] },
          alignMenu: { acceptReporters: true, items: ['左对齐', '居中', '右对齐'] },
          gradientMenu: {
            acceptReporters: true,
            items: [
              { text: '🌈 彩虹渐变', value: 'gradient-rainbow' },
              { text: '🔥 火焰渐变', value: 'gradient-fire' },
              { text: '🌊 海洋渐变', value: 'gradient-ocean' },
              { text: '🌅 夕阳渐变', value: 'gradient-sunset' },
              { text: '🌿 森林渐变', value: 'gradient-forest' },
              { text: '🌌 极光渐变', value: 'gradient-aurora' }
            ]
          }
        }
      };
    }

    /* ------------------ 基础设施 ------------------ */

    _ensureRuntime(util) {
      if (!this.runtime && util && util.runtime) this.runtime = util.runtime;
      if (!this.runtime && Scratch.vm && Scratch.vm.runtime) this.runtime = Scratch.vm.runtime;
    }

    _injectStyles() {
      if (document.getElementById('st-text-master-styles')) return;
      const style = document.createElement('style');
      style.id = 'st-text-master-styles';
      style.textContent = `
        .st-mat-liquid {
          background: rgba(255,255,255,0.15) !important;
          backdrop-filter: blur(35px) saturate(180%) contrast(105%) brightness(1.05);
          -webkit-backdrop-filter: blur(35px) saturate(180%) contrast(105%) brightness(1.05);
          border: 1px solid rgba(255,255,255,0.5);
          box-shadow: 0 8px 32px rgba(0,0,0,0.15), inset 0 1px 0 rgba(255,255,255,0.6), inset 0 -1px 0 rgba(0,0,0,0.1);
        }
        .st-mat-frosted {
          background: rgba(255,255,255,0.1) !important;
          backdrop-filter: blur(15px); -webkit-backdrop-filter: blur(15px);
          border: 1px solid rgba(255,255,255,0.25);
        }
        .st-mat-acrylic {
          background: rgba(240,240,240,0.25) !important;
          backdrop-filter: blur(25px) saturate(120%) contrast(90%);
          -webkit-backdrop-filter: blur(25px) saturate(120%) contrast(90%);
          border: 1px solid rgba(255,255,255,0.3);
        }
        .st-mat-matte-black { background: rgba(20,20,20,0.9) !important; border: 1px solid rgba(255,255,255,0.1); }
        .st-mat-aurora {
          background: linear-gradient(135deg, rgba(255,255,255,0.2) 0%, rgba(173,216,230,0.3) 50%, rgba(144,238,144,0.2) 100%) !important;
          backdrop-filter: blur(30px) saturate(200%) hue-rotate(20deg);
          -webkit-backdrop-filter: blur(30px) saturate(200%) hue-rotate(20deg);
          border: 1px solid rgba(255,255,255,0.6);
          box-shadow: 0 8px 32px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.7), inset 0 -1px 0 rgba(0,0,0,0.1);
        }
        .st-mat-semi-blue {
          background: rgba(30,144,255,0.3) !important;
          backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
          border: 1px solid rgba(255,255,255,0.4);
        }
        .st-mat-dark-glass {
          background: rgba(0,0,0,0.35) !important;
          backdrop-filter: blur(30px) saturate(150%); -webkit-backdrop-filter: blur(30px) saturate(150%);
          border: 1px solid rgba(255,255,255,0.2);
        }
        .st-text-tag {
          font-family: ${FONT_FAMILY};
          pointer-events: none;
          will-change: transform;
        }
        .st-text-inner { display: inline-block; }
        .st-text-inner.st-text-gradient {
          -webkit-background-clip: text !important;
          -webkit-text-fill-color: transparent !important;
          background-clip: text !important;
          color: transparent !important;
        }
      `;
      document.head.appendChild(style);
    }

    _ensureRoot() {
      if (!this.root || !this.root.isConnected) {
        this.root = document.createElement('div');
        this.root.id = 'st-text-manager-root';
        const s = this.root.style;
        s.zIndex = '10000';
        s.pointerEvents = 'none';
        s.overflow = 'visible';     // 不裁剪，避免舞台尺寸异常时文字整层消失
        document.body.appendChild(this.root);   // _updateRootBounds 会挪进舞台容器
        this._injectStyles();

        if (!this._resizeBound) {
          const relayout = () => { this._updateRootBounds(); this._relayoutAll(); };
          window.addEventListener('resize', relayout);
          ['fullscreenchange', 'webkitfullscreenchange'].forEach(ev =>
            document.addEventListener(ev, relayout));
          this._resizeBound = true;
          // 舞台被拉伸 / 画布被替换时 resize 未必触发，定时自愈
          this._selfHeal = setInterval(relayout, 2000);
        }
      }
      return this.root;
    }

    _getCanvas() {
      let canvas = document.querySelector('.stage-wrapper canvas');
      if (!canvas || !canvas.isConnected) {
        const sels = ['[class*="stage-wrapper"] canvas', '.stage canvas', '#stage canvas'];
        for (let i = 0; i < sels.length && !canvas; i++) {
          const c = document.querySelector(sels[i]);
          if (c && c.isConnected) canvas = c;
        }
      }
      if (canvas && canvas.isConnected) return canvas;
      return document.querySelector('canvas') || null;
    }

    _updateRootBounds() {
      if (!this.root) return;
      const canvas = this._getCanvas();
      const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: 480, height: 360 };
      const s = this.root.style;

      // 与灵动岛同因：全屏时浏览器只渲染舞台容器及其后代，
      // 所以文字层要挂进舞台容器内部，而不是 body。
      let host = null;
      if (canvas) {
        let p = canvas.parentElement;
        if (p && p !== document.body && p !== document.documentElement) host = p;
      }
      if (host) {
        if (this.root.parentElement !== host) host.appendChild(this.root);
        try { if (getComputedStyle(host).position === 'static') host.style.position = 'relative'; } catch (e) { /* ignore */ }
        const hb = host.getBoundingClientRect();
        s.position = 'absolute';
        s.left = (rect.left - hb.left) + 'px';
        s.top = (rect.top - hb.top) + 'px';
      } else {
        if (this.root.parentElement !== document.body) document.body.appendChild(this.root);
        s.position = 'fixed';
        s.left = rect.left + 'px';
        s.top = rect.top + 'px';
      }
      s.width = rect.width + 'px';
      s.height = rect.height + 'px';
      this.stageWidth = rect.width;
      this.stageHeight = rect.height;

      this.logicWidth = 480;
      this.logicHeight = 360;
      try {
        const runtime = this.runtime || (Scratch.vm && Scratch.vm.runtime);
        const stage = runtime && runtime.getTargetForStage && runtime.getTargetForStage();
        const costume = stage && stage.getCostume && stage.getCostume();
        if (costume) { this.logicWidth = costume.sizeX || 480; this.logicHeight = costume.sizeY || 360; }
      } catch (e) { /* ignore */ }
    }

    _scratchToPixel(x, y) {
      return {
        x: (x + this.logicWidth / 2) * (this.stageWidth / this.logicWidth),
        y: (this.logicHeight / 2 - y) * (this.stageHeight / this.logicHeight)
      };
    }

    _getOrCreateTag(name) {
      if (this.tags[name] && this.tags[name].el && this.tags[name].el.isConnected) return this.tags[name];
      const root = this._ensureRoot();

      const el = document.createElement('div');
      el.className = 'st-text-tag';
      el.style.position = 'absolute';
      el.style.whiteSpace = 'pre-wrap';
      el.style.wordBreak = 'break-word';
      el.style.pointerEvents = 'none';
      el.style.boxSizing = 'border-box';

      const inner = document.createElement('span');
      inner.className = 'st-text-inner';
      el.appendChild(inner);

      root.appendChild(el);
      const tag = {
        el, inner,
        x: 0, y: 0,
        color: '#ffffff',
        bgColor: '#000000',
        hasBg: true,
        size: 24,
        text: '',
        material: '纯色',
        weight: '常规',
        italic: false,
        align: '居中',
        maxWidth: 0,
        lineHeight: 1.4,
        opacity: 100,
        rotation: 0,
        shadow: false,
        outlineColor: '#000000',
        outlineWidth: 0,
        z: 10,
        visible: true
      };
      this.tags[name] = tag;
      return tag;
    }

    _applyStyle(tag) {
      const el = tag.el;
      const inner = tag.inner;

      // ---- 文字颜色 / 渐变：只作用于内层，避免和背景打架 ----
      inner.classList.remove('st-text-gradient');
      inner.style.backgroundImage = '';
      inner.style.webkitTextFillColor = '';
      if (GRADIENTS[tag.color]) {
        inner.style.backgroundImage = GRADIENT_SAFE(GRADIENTS[tag.color]);
        inner.classList.add('st-text-gradient');
      } else {
        inner.style.color = tag.color;
      }

      inner.style.fontSize = tag.size + 'px';
      inner.style.lineHeight = String(tag.lineHeight);
      inner.style.fontStyle = tag.italic ? 'italic' : 'normal';
      inner.style.fontWeight = { '细': '300', '常规': '400', '中等': '500', '粗': '700', '特粗': '900' }[tag.weight] || '400';
      inner.textContent = tag.text || '';

      if (tag.shadow) {
        inner.style.textShadow = '0 2px 6px rgba(0,0,0,0.45)';
      } else {
        inner.style.textShadow = '';
      }
      if (tag.outlineWidth > 0) {
        const w = tag.outlineWidth;
        inner.style.webkitTextStroke = w + 'px ' + tag.outlineColor;
        inner.style.paintOrder = 'stroke fill';
      } else {
        inner.style.webkitTextStroke = '';
      }

      // ---- 外层：位置 / 背景 / 材质 ----
      el.style.textAlign = { '左对齐': 'left', '居中': 'center', '右对齐': 'right' }[tag.align] || 'center';
      el.style.maxWidth = tag.maxWidth > 0 ? tag.maxWidth + 'px' : '';
      el.style.opacity = (clamp(tag.opacity, 0, 100) / 100).toString();
      el.style.zIndex = String(Math.round(tag.z));

      Object.values(MATERIALS).forEach(cls => { if (cls) el.classList.remove(cls); });
      if (tag.hasBg) {
        el.style.padding = '4px 10px';
        el.style.borderRadius = '8px';
        if (tag.material === '纯色') {
          el.style.backgroundColor = tag.bgColor;
        } else {
          const cls = MATERIALS[tag.material];
          if (cls) el.classList.add(cls);
          el.style.backgroundColor = '';
        }
      } else {
        el.style.padding = '0';
        el.style.borderRadius = '0';
        el.style.backgroundColor = 'transparent';
      }

      this._applyPosition(tag);
    }

    _applyPosition(tag) {
      const pos = this._scratchToPixel(tag.x, tag.y);
      tag.el.style.left = pos.x + 'px';
      tag.el.style.top = pos.y + 'px';
      tag.el.style.transform = 'translate(-50%, -50%) rotate(' + tag.rotation + 'deg)';
    }

    _relayoutAll() {
      Object.values(this.tags).forEach(tag => {
        if (tag.el && tag.el.isConnected) this._applyPosition(tag);
      });
    }

    /* ------------------ 积木 ------------------ */

    showText(args, util) {
      this._ensureRuntime(util);
      const tag = this._getOrCreateTag(String(args.NAME));
      tag.text = String(args.TEXT);
      tag.x = numOf(args.X, 0);
      tag.y = numOf(args.Y, 0);
      tag.visible = true;
      this._updateRootBounds();
      this._applyStyle(tag);
      tag.el.style.display = '';
    }

    updateText(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.text = String(args.TEXT);
      this._applyStyle(tag);
    }

    hideText(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (tag && tag.el) { tag.el.style.display = 'none'; tag.visible = false; }
    }

    showTextAgain(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (tag && tag.el) { tag.el.style.display = ''; tag.visible = true; this._applyPosition(tag); }
    }

    deleteText(args, util) {
      this._ensureRuntime(util);
      const name = String(args.NAME);
      const tag = this.tags[name];
      if (tag && tag.el && tag.el.parentNode) tag.el.parentNode.removeChild(tag.el);
      delete this.tags[name];
    }

    clearAllText(args, util) {
      this._ensureRuntime(util);
      Object.values(this.tags).forEach(tag => { if (tag.el && tag.el.parentNode) tag.el.parentNode.removeChild(tag.el); });
      this.tags = {};
    }

    setPosition(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.x = numOf(args.X, 0);
      tag.y = numOf(args.Y, 0);
      this._updateRootBounds();
      this._applyStyle(tag);
    }

    setTextColor(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.color = String(args.COLOR);
      this._applyStyle(tag);
    }

    setGradient(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      const v = String(args.GRAD);
      if (GRADIENTS[v]) { tag.color = v; this._applyStyle(tag); }
    }

    setBgColor(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.bgColor = String(args.COLOR);
      this._applyStyle(tag);
    }

    setBgMaterial(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.material = String(args.MATERIAL);
      this._applyStyle(tag);
    }

    setBgVisible(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.hasBg = String(args.VISIBLE) !== '否';
      this._applyStyle(tag);
    }

    setSize(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.size = clamp(numOf(args.SIZE, 24), 1, 400);
      this._applyStyle(tag);
    }

    setFontWeight(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.weight = String(args.WEIGHT);
      this._applyStyle(tag);
    }

    setItalic(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.italic = String(args.MODE) === '开';
      this._applyStyle(tag);
    }

    setAlign(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.align = String(args.ALIGN);
      this._applyStyle(tag);
    }

    setMaxWidth(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.maxWidth = Math.max(0, numOf(args.W, 0));
      this._applyStyle(tag);
    }

    setLineHeight(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.lineHeight = clamp(numOf(args.H, 1.4), 0.5, 5);
      this._applyStyle(tag);
    }

    setOpacity(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.opacity = clamp(numOf(args.N, 100), 0, 100);
      this._applyStyle(tag);
    }

    setRotation(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.rotation = numOf(args.D, 0);
      this._applyStyle(tag);
    }

    setShadow(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.shadow = String(args.MODE) === '开';
      this._applyStyle(tag);
    }

    setOutline(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.outlineColor = String(args.COLOR);
      tag.outlineWidth = clamp(numOf(args.W, 0), 0, 20);
      this._applyStyle(tag);
    }

    setLayer(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      if (!tag) return;
      tag.z = Math.round(numOf(args.Z, 10));
      this._applyStyle(tag);
    }

    getText(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      return tag ? tag.text : '';
    }

    textExists(args, util) {
      this._ensureRuntime(util);
      const tag = this.tags[String(args.NAME)];
      return !!(tag && tag.el && tag.el.isConnected && tag.visible);
    }

    getTextCount(args, util) {
      this._ensureRuntime(util);
      return Object.values(this.tags).filter(t => t.el && t.el.isConnected && t.visible).length;
    }
  }

  // background-image 使用直写值，这里做一次安全兜底（只允许渐变/颜色表达式）
  function GRADIENT_SAFE(v) {
    return /^(linear|radial|conic)-gradient\(/i.test(v) ? v : GRADIENTS['gradient-rainbow'];
  }

  Scratch.extensions.register(new TextManager());
})(Scratch);
