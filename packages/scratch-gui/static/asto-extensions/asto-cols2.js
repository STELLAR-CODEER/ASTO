// ==TurboWarp Extension==
// name: ST 分类列排列
// description: 把积木分类面板改成 N 列网格排布，可自定义列数、图标大小与显示隐藏，修复图标挤压变形。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 分类 N 列排列 v2.0.0 —— 优化版
// 更新内容：
//   1. 列数不再写死为 4，新增积木可随时改成 2~8 列
//   2. 新增图标大小、菜单显示/隐藏、菜单宽度等设置积木
//   3. MutationObserver 改为防抖触发，样式注入成功后自动停止观察（原版常驻遍历整棵 DOM 树，卡编辑器）
//   4. 全部包进 IIFE，不再污染全局作用域；支持重复加载去重

(function (Scratch) {
  'use strict';

  const STYLE_ID = 'st-category-columns-style';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  class STCategoryColumns {
    constructor() {
      this.columns = 4;
      this.iconSize = 32;
      this.cellSize = 60;
      this.menuVisible = true;
      this.observer = null;
      this.debounceTimer = null;
      this._observe();
      this.applyStyle();
    }

    getInfo() {
      return {
        id: 'stCategoryColumns',
        name: 'ST 分类列排列',
        color1: '#4C97FF',
        color2: '#3373CC',
        blocks: [
          {
            opcode: 'setColumns',
            blockType: 'command',
            text: '设置分类列数为 [N] 列',
            arguments: { N: { type: 'number', defaultValue: 4 } }
          },
          {
            opcode: 'setIconSize',
            blockType: 'command',
            text: '设置分类图标大小 [N] 像素',
            arguments: { N: { type: 'number', defaultValue: 32 } }
          },
          {
            opcode: 'setCellSize',
            blockType: 'command',
            text: '设置分类格子大小 [N] 像素',
            arguments: { N: { type: 'number', defaultValue: 60 } }
          },
          {
            opcode: 'setMenuVisible',
            blockType: 'command',
            text: '[VISIBLE] 分类菜单',
            arguments: { VISIBLE: { type: 'string', menu: 'visibleMenu', defaultValue: '显示' } }
          },
          { opcode: 'resetStyle', blockType: 'command', text: '恢复默认分类布局' },
          { opcode: 'getColumns', blockType: 'reporter', text: '当前分类列数' }
        ],
        menus: {
          visibleMenu: { acceptReporters: true, items: ['显示', '隐藏'] }
        }
      };
    }

    /* ---------------- 积木 ---------------- */

    setColumns(args) {
      this.columns = clamp(Math.round(Number(args.N) || 4), 1, 12);
      this._patch();
    }
    setIconSize(args) {
      this.iconSize = clamp(Math.round(Number(args.N) || 32), 12, 96);
      this._patch();
    }
    setCellSize(args) {
      this.cellSize = clamp(Math.round(Number(args.N) || 60), 32, 160);
      this._patch();
    }
    setMenuVisible(args) {
      this.menuVisible = String(args.VISIBLE) !== '隐藏';
      this._patch();
    }
    resetStyle() {
      this.columns = 4;
      this.iconSize = 32;
      this.cellSize = 60;
      this.menuVisible = true;
      this._patch();
    }
    getColumns() { return this.columns; }

    /* ---------------- 样式注入 ---------------- */

    _css() {
      const c = this.columns, icon = this.iconSize, cell = this.cellSize;
      const width = cell * c + 4 * (c + 1);
      return `
        .scratchCategoryMenu {
          display: grid !important;
          grid-template-columns: repeat(${c}, ${cell}px) !important;
          gap: 4px !important;
          width: ${width}px !important;
          max-width: 100% !important;
          padding: 4px !important;
          box-sizing: border-box !important;
          background: transparent !important;
          align-content: start !important;
          visibility: ${this.menuVisible ? 'visible' : 'hidden'} !important;
          pointer-events: ${this.menuVisible ? 'auto' : 'none'} !important;
        }
        .scratchCategoryMenu .scratchCategoryMenuItem {
          width: ${cell}px !important;
          height: ${cell}px !important;
          margin: 0 !important;
          padding: 4px !important;
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          justify-content: center !important;
          box-sizing: border-box !important;
          overflow: hidden !important;
          background: none !important;
        }
        .scratchCategoryMenu .scratchCategoryMenuItem img,
        .scratchCategoryMenu .scratchCategoryMenuItem svg {
          max-width: ${icon}px !important;
          max-height: ${icon}px !important;
          width: auto !important;
          height: auto !important;
          object-fit: contain !important;
          display: block !important;
          flex-shrink: 0 !important;
        }
        .scratchCategoryMenu .scratchCategoryMenuItem .scratchCategoryItemIcon,
        .scratchCategoryMenu .scratchCategoryMenuItem [class*="icon"] {
          width: ${icon}px !important;
          height: ${icon}px !important;
          background-size: contain !important;
          background-repeat: no-repeat !important;
          background-position: center !important;
          flex-shrink: 0 !important;
          display: block !important;
        }
        .scratchCategoryMenu .scratchCategoryMenuItem span,
        .scratchCategoryMenu .scratchCategoryMenuItem .scratchCategoryItemLabel {
          font-size: 10px !important;
          line-height: 1.2 !important;
          text-align: center !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          max-width: 100% !important;
          display: block !important;
          width: 100% !important;
          flex-shrink: 0 !important;
        }
      `;
    }

    /** 直接改写已注入的 <style> 内容，避免反复增删节点 */
    _patch() {
      let style = document.getElementById(STYLE_ID);
      if (!style) { this.applyStyle(); return; }
      style.textContent = this._css();
    }

    applyStyle() {
      const menu = document.querySelector('.scratchCategoryMenu');
      if (!menu) return false;
      let style = document.getElementById(STYLE_ID);
      if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        document.head.appendChild(style);
      }
      style.textContent = this._css();
      return true;
    }

    /** 防抖观察：编辑器 DOM 变动很频繁，合并处理；注入成功后停止观察 */
    _observe() {
      if (typeof MutationObserver === 'undefined') {
        const t = setInterval(() => { if (this.applyStyle()) clearInterval(t); }, 300);
        setTimeout(() => clearInterval(t), 30000);
        return;
      }
      this.observer = new MutationObserver(() => {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => {
          if (this.applyStyle() && this.observer) {
            this.observer.disconnect();       // 已生效，不再消耗性能
            this.observer = null;
          }
        }, 120);
      });
      this.observer.observe(document.body, { childList: true, subtree: true });
      // 兜底：30 秒后无论如何停止观察
      setTimeout(() => {
        if (this.observer) { this.observer.disconnect(); this.observer = null; }
      }, 30000);
    }
  }

  Scratch.extensions.register(new STCategoryColumns());
})(Scratch);
