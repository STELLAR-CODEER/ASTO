/**
 * ============================================================
 *  ST工作室：临时变量 v1.1.0
 *  TurboWarp 自定义扩展（无沙盒 / unsandboxed）
 * ------------------------------------------------------------
 *  功能概览：
 *    0. 显式创建变量/列表/对象/常量，支持类型化初始化与批量创建
 *    1. 运行时动态创建/销毁的变量，无需在变量面板预先新建
 *    2. 作用域栈：进入/退出作用域，退出时自动销毁其中全部变量
 *    3. TTL 自动过期：变量可设置存活秒数，到期自动失效
 *    4. 内置列表与 JSON 对象两种复合结构
 *    5. 快照保存/恢复、导入导出、变化事件监听
 *  更新 v1.1.0：新增「创建与初始化」分组（13 个积木），新增常量锁定机制
 *  加载方式：TurboWarp → 扩展 → 自定义扩展 → 通过文件加载（Shift+点击）
 * ============================================================
 */
(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('「ST工作室：临时变量」需要在无沙盒模式下加载');
  }

  const ArgumentType = Scratch.ArgumentType;
  const BlockType = Scratch.BlockType;

  const GLOBAL_SCOPE = '全局';
  const EXT_ID = 'stTempVars';

  /* ---------------- 工具函数 ---------------- */

  const s = (v) => (v === null || v === undefined) ? '' : String(v);
  const n = (v) => { const x = Number(v); return Number.isNaN(x) ? 0 : x; };
  const b = (v) => {
    if (typeof v === 'boolean') return v;
    const t = s(v).toLowerCase();
    return !(t === '' || t === 'false' || t === '0' || t === 'null' || t === 'undefined');
  };

  // 1-based 索引转换（与 Scratch 列表一致）
  function toIndex(raw, len) {
    let i = Math.floor(n(raw));
    if (i === -1 || s(raw).toLowerCase() === 'last') i = len;
    if (i < 1 || i > len) return -1;
    return i - 1;
  }

  function typeOf(v) {
    if (v === null) return 'null';
    if (v === undefined) return '未定义';
    if (Array.isArray(v)) return '列表';
    if (typeof v === 'object') return '对象';
    if (typeof v === 'number') return '数字';
    if (typeof v === 'boolean') return '布尔';
    if (typeof v === 'string') return '字符串';
    return typeof v;
  }

  /* ---------------- 扩展主体 ---------------- */

  class STTempVars {
    constructor() {
      // 作用域名 -> Map(变量名 -> {value, expireAt})
      this.scopes = new Map();
      this.scopes.set(GLOBAL_SCOPE, new Map());
      this.stack = [GLOBAL_SCOPE];   // 作用域栈，栈顶为当前作用域
      this.snapshots = new Map();    // 快照 id -> 序列化数据
      this.autoClear = false;        // 绿旗时是否自动清空
      this._bindProjectEvents();
    }

    getInfo() {
      return {
        id: EXT_ID,
        name: 'ST工作室：临时变量 v1.1.0',
        color1: '#4C8BF5',
        color2: '#3A6FD8',
        color3: '#2E5AA8',
        blockIconURI: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj4KICA8cmVjdCB4PSIyIiB5PSIxMyIgd2lkdGg9IjMwIiBoZWlnaHQ9IjE2IiByeD0iOCIgZmlsbD0iIzNBNkZEOCIvPgogIDx0ZXh0IHg9IjE3IiB5PSIyNSIgZm9udC1mYW1pbHk9Im1vbm9zcGFjZSIgZm9udC1zaXplPSIxMyIgZm9udC13ZWlnaHQ9ImJvbGQiIGZpbGw9IiNGRkZGRkYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPlQ8L3RleHQ+CiAgPGNpcmNsZSBjeD0iMzEiIGN5PSI5IiByPSI4LjUiIGZpbGw9IiNGRkZGRkYiLz4KICA8Y2lyY2xlIGN4PSIzMSIgY3k9IjkiIHI9IjciIGZpbGw9IiNGRjhDMUEiLz4KICA8cGF0aCBkPSJNMzEgNS4yIEwzMSA5LjIgTDMzLjggMTEuNiIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuNyIgZmlsbD0ibm9uZSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+Cjwvc3ZnPgo=',
        docsURI: 'https://extensions.turbowarp.org/',
        blocks: [
                    /* ===== 一、创建与初始化 ===== */
          {
            opcode: 'createVar',
            blockType: BlockType.COMMAND,
            text: '创建变量 [NAME] 初始值为 [VALUE]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '血量' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
            }
          },
          {
            opcode: 'createVarIfAbsent',
            blockType: BlockType.COMMAND,
            text: '创建变量 [NAME] 初始值为 [VALUE] 仅当不存在时',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '最高分', menu: 'varMenu' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
            }
          },
          {
            opcode: 'createVarIn',
            blockType: BlockType.COMMAND,
            text: '在作用域 [SCOPE] 创建变量 [NAME] 初始值为 [VALUE]',
            arguments: {
              SCOPE: { type: ArgumentType.STRING, defaultValue: '全局', menu: 'scopeMenu' },
              NAME: { type: ArgumentType.STRING, defaultValue: '金币' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
            }
          },
          {
            opcode: 'createTyped',
            blockType: BlockType.COMMAND,
            text: '创建 [TYPE] 类型的变量 [NAME] 初始值为 [VALUE]',
            arguments: {
              TYPE: { type: ArgumentType.STRING, menu: 'typeMenu', defaultValue: '自动' },
              NAME: { type: ArgumentType.STRING, defaultValue: '分数' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
            }
          },
          {
            opcode: 'createTTL',
            blockType: BlockType.COMMAND,
            text: '创建变量 [NAME] 初始值为 [VALUE] 存活 [SEC] 秒',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '双倍攻击' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '开' },
              SEC: { type: ArgumentType.NUMBER, defaultValue: 5 }
            }
          },
          {
            opcode: 'createList',
            blockType: BlockType.COMMAND,
            text: '创建列表 [NAME]（空的）',
            arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '背包' } }
          },
          {
            opcode: 'createListFrom',
            blockType: BlockType.COMMAND,
            text: '创建列表 [NAME] 内容为 [ITEMS]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '背包' },
              ITEMS: { type: ArgumentType.STRING, defaultValue: '剑,盾,药水' }
            }
          },
          {
            opcode: 'createObject',
            blockType: BlockType.COMMAND,
            text: '创建对象 [NAME] 内容为 JSON [JSON]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '玩家' },
              JSON: { type: ArgumentType.STRING, defaultValue: '{"血量":100,"职业":"法师"}' }
            }
          },
          {
            opcode: 'createMany',
            blockType: BlockType.COMMAND,
            text: '批量创建变量 [NAMES] 初始值为 [VALUE]',
            arguments: {
              NAMES: { type: ArgumentType.STRING, defaultValue: '血量,蓝量,防御' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
            }
          },
          {
            opcode: 'createConst',
            blockType: BlockType.COMMAND,
            text: '创建常量 [NAME] 为 [VALUE]（只读，不可修改）',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '重力' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '9.8' }
            }
          },
          {
            opcode: 'lock',
            blockType: BlockType.COMMAND,
            text: '锁定变量 [NAME]（设为只读）',
            arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '血量', menu: 'varMenu' } }
          },
          {
            opcode: 'unlock',
            blockType: BlockType.COMMAND,
            text: '解锁变量 [NAME]（允许修改）',
            arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '血量', menu: 'varMenu' } }
          },
          {
            opcode: 'isLocked',
            blockType: BlockType.BOOLEAN,
            text: '变量 [NAME] 已锁定？',
            arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '血量', menu: 'varMenu' } }
          },

          /* ===== 二、基础存取 ===== */
          {
            opcode: 'set',
            blockType: BlockType.COMMAND,
            text: '设置临时变量 [NAME] 为 [VALUE]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '计数', menu: 'varMenu' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
            }
          },
          {
            opcode: 'get',
            blockType: BlockType.REPORTER,
            text: '读取临时变量 [NAME] 不存在时返回 [DEFAULT]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '计数', menu: 'varMenu' },
              DEFAULT: { type: ArgumentType.STRING, defaultValue: '' }
            }
          },
          {
            opcode: 'exists',
            blockType: BlockType.BOOLEAN,
            text: '临时变量 [NAME] 存在？',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '计数', menu: 'varMenu' }
            }
          },
          {
            opcode: 'remove',
            blockType: BlockType.COMMAND,
            text: '删除临时变量 [NAME]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '计数', menu: 'varMenu' }
            }
          },
          {
            opcode: 'change',
            blockType: BlockType.COMMAND,
            text: '将临时变量 [NAME] 增加 [DELTA]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '计数', menu: 'varMenu' },
              DELTA: { type: ArgumentType.NUMBER, defaultValue: 1 }
            }
          },
          {
            opcode: 'swap',
            blockType: BlockType.COMMAND,
            text: '交换临时变量 [A] 与 [B] 的值',
            arguments: {
              A: { type: ArgumentType.STRING, defaultValue: 'x', menu: 'varMenu' },
              B: { type: ArgumentType.STRING, defaultValue: 'y', menu: 'varMenu' }
            }
          },
          {
            opcode: 'rename',
            blockType: BlockType.COMMAND,
            text: '把临时变量 [OLD] 重命名为 [NEW]',
            arguments: {
              OLD: { type: ArgumentType.STRING, defaultValue: '旧名', menu: 'varMenu' },
              NEW: { type: ArgumentType.STRING, defaultValue: '新名' }
            }
          },
          {
            opcode: 'type',
            blockType: BlockType.REPORTER,
            text: '临时变量 [NAME] 的类型',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '计数', menu: 'varMenu' }
            }
          },
          {
            opcode: 'clearAll',
            blockType: BlockType.COMMAND,
            text: '清空全部临时变量'
          },
          {
            opcode: 'clearPrefix',
            blockType: BlockType.COMMAND,
            text: '清空名字以 [PREFIX] 开头的临时变量',
            arguments: { PREFIX: { type: ArgumentType.STRING, defaultValue: 'tmp_' } }
          },
          {
            opcode: 'count',
            blockType: BlockType.REPORTER,
            text: '当前可见的临时变量数量'
          },
          {
            opcode: 'names',
            blockType: BlockType.REPORTER,
            text: '全部临时变量名 用 [SEP] 连接',
            arguments: { SEP: { type: ArgumentType.STRING, defaultValue: ',' } }
          },
          {
            opcode: 'dump',
            blockType: BlockType.REPORTER,
            text: '调试清单：所有临时变量'
          },
          {
            opcode: 'printDebug',
            blockType: BlockType.BUTTON,
            text: '🖨 打印全部变量到控制台',
            func: 'printDebugFunc',
            hideFromPalette: true
          },

          /* ===== 三、作用域 ===== */
          '---',
          {
            opcode: 'pushScope',
            blockType: BlockType.COMMAND,
            text: '进入作用域 [SCOPE]',
            arguments: {
              SCOPE: { type: ArgumentType.STRING, defaultValue: '关卡1', menu: 'scopeMenu' }
            }
          },
          {
            opcode: 'popScope',
            blockType: BlockType.COMMAND,
            text: '退出当前作用域（销毁其中全部变量）'
          },
          {
            opcode: 'currentScope',
            blockType: BlockType.REPORTER,
            text: '当前作用域名'
          },
          {
            opcode: 'scopePath',
            blockType: BlockType.REPORTER,
            text: '作用域栈路径 用 [SEP] 连接',
            arguments: { SEP: { type: ArgumentType.STRING, defaultValue: ' > ' } }
          },
          {
            opcode: 'setInScope',
            blockType: BlockType.COMMAND,
            text: '在作用域 [SCOPE] 中设置 [NAME] 为 [VALUE]',
            arguments: {
              SCOPE: { type: ArgumentType.STRING, defaultValue: '全局', menu: 'scopeMenu' },
              NAME: { type: ArgumentType.STRING, defaultValue: '金币', menu: 'varMenu' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
            }
          },
          {
            opcode: 'getInScope',
            blockType: BlockType.REPORTER,
            text: '读取作用域 [SCOPE] 的 [NAME] 不存在时返回 [DEFAULT]',
            arguments: {
              SCOPE: { type: ArgumentType.STRING, defaultValue: '全局', menu: 'scopeMenu' },
              NAME: { type: ArgumentType.STRING, defaultValue: '金币', menu: 'varMenu' },
              DEFAULT: { type: ArgumentType.STRING, defaultValue: '' }
            }
          },
          {
            opcode: 'clearScope',
            blockType: BlockType.COMMAND,
            text: '清空作用域 [SCOPE] 的全部变量',
            arguments: {
              SCOPE: { type: ArgumentType.STRING, defaultValue: '关卡1', menu: 'scopeMenu' }
            }
          },
          {
            opcode: 'scopeCount',
            blockType: BlockType.REPORTER,
            text: '当前作用域内的变量数量'
          },

          /* ===== 四、自动过期（TTL）===== */
          '---',
          {
            opcode: 'setTTL',
            blockType: BlockType.COMMAND,
            text: '设置临时变量 [NAME] 为 [VALUE] 并在 [SEC] 秒后自动失效',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '双倍攻击', menu: 'varMenu' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '开' },
              SEC: { type: ArgumentType.NUMBER, defaultValue: 5 }
            }
          },
          {
            opcode: 'extendTTL',
            blockType: BlockType.COMMAND,
            text: '延长临时变量 [NAME] 的存活时间 [SEC] 秒',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '双倍攻击', menu: 'varMenu' },
              SEC: { type: ArgumentType.NUMBER, defaultValue: 5 }
            }
          },
          {
            opcode: 'ttlLeft',
            blockType: BlockType.REPORTER,
            text: '临时变量 [NAME] 剩余存活秒数（-1永久 -2不存在）',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '双倍攻击', menu: 'varMenu' }
            }
          },
          {
            opcode: 'purgeExpired',
            blockType: BlockType.REPORTER,
            text: '清理已过期变量 返回清理个数'
          },

          /* ===== 五、列表与对象 ===== */
          '---',
          {
            opcode: 'listPush',
            blockType: BlockType.COMMAND,
            text: '把 [VALUE] 追加到临时列表 [NAME]',
            arguments: {
              VALUE: { type: ArgumentType.STRING, defaultValue: '苹果' },
              NAME: { type: ArgumentType.STRING, defaultValue: '背包', menu: 'varMenu' }
            }
          },
          {
            opcode: 'listLength',
            blockType: BlockType.REPORTER,
            text: '临时列表 [NAME] 的长度',
            arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '背包', menu: 'varMenu' } }
          },
          {
            opcode: 'listGet',
            blockType: BlockType.REPORTER,
            text: '临时列表 [NAME] 的第 [INDEX] 项',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '背包', menu: 'varMenu' },
              INDEX: { type: ArgumentType.NUMBER, defaultValue: 1 }
            }
          },
          {
            opcode: 'listDelete',
            blockType: BlockType.COMMAND,
            text: '删除临时列表 [NAME] 的第 [INDEX] 项',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '背包', menu: 'varMenu' },
              INDEX: { type: ArgumentType.NUMBER, defaultValue: 1 }
            }
          },
          {
            opcode: 'jsonSet',
            blockType: BlockType.COMMAND,
            text: '设置对象 [NAME] 的键 [KEY] 为 [VALUE]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '玩家', menu: 'varMenu' },
              KEY: { type: ArgumentType.STRING, defaultValue: '血量' },
              VALUE: { type: ArgumentType.STRING, defaultValue: '100' }
            }
          },
          {
            opcode: 'jsonGet',
            blockType: BlockType.REPORTER,
            text: '读取对象 [NAME] 的键 [KEY] 不存在时返回 [DEFAULT]',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '玩家', menu: 'varMenu' },
              KEY: { type: ArgumentType.STRING, defaultValue: '血量' },
              DEFAULT: { type: ArgumentType.STRING, defaultValue: '' }
            }
          },

          /* ===== 六、快照 / 导入导出 / 事件 ===== */
          '---',
          {
            opcode: 'snapshotSave',
            blockType: BlockType.COMMAND,
            text: '保存快照 [ID]',
            arguments: { ID: { type: ArgumentType.STRING, defaultValue: '存档1' } }
          },
          {
            opcode: 'snapshotRestore',
            blockType: BlockType.COMMAND,
            text: '恢复快照 [ID]',
            arguments: { ID: { type: ArgumentType.STRING, defaultValue: '存档1' } }
          },
          {
            opcode: 'exportJSON',
            blockType: BlockType.REPORTER,
            text: '导出全部临时变量为 JSON'
          },
          {
            opcode: 'exportCurrent',
            blockType: BlockType.REPORTER,
            text: '导出当前作用域变量为 JSON'
          },
          {
            opcode: 'importJSON',
            blockType: BlockType.COMMAND,
            text: '从 JSON 导入临时变量 [JSON]',
            arguments: { JSON: { type: ArgumentType.STRING, defaultValue: '{"计数":10}' } }
          },
          {
            opcode: 'autoClearFlag',
            blockType: BlockType.COMMAND,
            text: '绿旗时自动清空全部变量 [ON]',
            arguments: {
              ON: {
                type: ArgumentType.STRING,
                menu: 'onOffMenu',
                defaultValue: '是'
              }
            }
          },
          {
            opcode: 'whenVarChanges',
            blockType: BlockType.HAT,
            restartExistingThreads: true,
            text: '当临时变量 [NAME] 变化时',
            arguments: {
              NAME: { type: ArgumentType.STRING, defaultValue: '计数', menu: 'varMenu' }
            }
          },
          {
            opcode: 'whenAnyVarChanges',
            blockType: BlockType.HAT,
            restartExistingThreads: true,
            text: '当任意临时变量变化时'
          }
        ],
        menus: {
          varMenu: { acceptReporters: true, items: 'menuVarNames' },
          scopeMenu: { acceptReporters: true, items: 'menuScopeNames' },
          onOffMenu: { acceptReporters: true, items: ['是', '否'] },
          typeMenu: { acceptReporters: true, items: ['自动', '数字', '文本', '布尔', '列表', '对象'] }
        }
      };
    }

    /* ---------------- 动态菜单 ---------------- */

    menuVarNames() {
      const names = this._visibleNames();
      return names.length ? names : ['（暂无）'];
    }

    menuScopeNames() {
      const names = Array.from(this.scopes.keys());
      return names.length ? names : [GLOBAL_SCOPE];
    }

    /* ---------------- 内部存储操作 ---------------- */

    _scopeMap(name, create) {
      const key = s(name);
      let m = this.scopes.get(key);
      if (!m && create) {
        m = new Map();
        this.scopes.set(key, m);
      }
      return m;
    }

    // 沿作用域栈自顶向下查找，返回 {value, scope} 或 null
    _lookup(name) {
      const key = s(name);
      const now = Date.now();
      for (let i = this.stack.length - 1; i >= 0; i--) {
        const m = this.scopes.get(this.stack[i]);
        if (!m) continue;
        const rec = m.get(key);
        if (!rec) continue;
        if (rec.expireAt !== 0 && rec.expireAt <= now) {
          m.delete(key);           // 惰性清理过期项
          continue;
        }
        return { value: rec.value, scope: this.stack[i], rec: rec };
      }
      return null;
    }

    /**
     * @param {boolean} force  true 时无视锁定（创建/重命名等"重新定义"语义）
     * @param {boolean} locked 是否设为只读常量
     * @returns {boolean} 是否真的写入
     */
    _write(scopeName, name, value, ttlSec, force, locked) {
      const m = this._scopeMap(scopeName, true);
      const key = s(name);
      const old = m.get(key);
      if (old && old.locked && !force) return false;   // 只读常量：拒绝修改
      m.set(key, {
        value: value,
        expireAt: (ttlSec > 0) ? Date.now() + ttlSec * 1000 : 0,  // 0 = 永不过期
        locked: locked === undefined ? false : !!locked
      });
      this._fireHats(key);
      return true;
    }

    // 「自动」类型推断：数字 / 布尔 / JSON / 文本
    autoCast(v) {
      if (typeof v === 'number' || typeof v === 'boolean') return v;
      if (Array.isArray(v) || (v && typeof v === 'object')) return v;
      const t = s(v);
      if (t === '') return '';
      const tr = t.trim();
      if (/^-?\d+(\.\d+)?$/.test(tr)) return Number(tr);
      if (tr === 'true') return true;
      if (tr === 'false') return false;
      const head = tr.charAt(0);
      if (head === '{' || head === '[') {
        try { return JSON.parse(tr); } catch (e) { return t; }
      }
      return t;
    }

    // 按指定类型强制转换
    _cast(v, type) {
      switch (s(type)) {
        case '数字': { const x = Number(s(v).trim()); return Number.isNaN(x) ? 0 : x; }
        case '文本': return s(v);
        case '布尔': return b(v);
        case '列表': {
          if (Array.isArray(v)) return v;
          try { const a = JSON.parse(s(v)); if (Array.isArray(a)) return a; } catch (e) { }
          return s(v).trim() === '' ? [] : s(v).split(',').map((x) => this.autoCast(x.trim()));
        }
        case '对象': {
          if (v && typeof v === 'object' && !Array.isArray(v)) return v;
          try { const o = JSON.parse(s(v)); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch (e) { }
          return {};
        }
        default: return this.autoCast(v);
      }
    }

    // 逗号分隔（兼容中文逗号、分号、空格）拆成名字数组
    _splitNames(raw) {
      return s(raw).split(/[,，;；\s]+/).filter((x) => x !== '');
    }

    _visibleNames() {
      const now = Date.now();
      const out = [];
      for (let i = this.stack.length - 1; i >= 0; i--) {
        const m = this.scopes.get(this.stack[i]);
        if (!m) continue;
        for (const [k, rec] of m) {
          if (out.indexOf(k) === -1) {
            if (rec.expireAt !== 0 && rec.expireAt <= now) { m.delete(k); continue; }
            out.push(k);
          }
        }
      }
      return out;
    }

    _current() {
      return this.stack[this.stack.length - 1];
    }

    _fireHats(name) {
      try {
        const rt = Scratch.vm && Scratch.vm.runtime;
        if (rt && rt.startHats) {
          rt.startHats(EXT_ID + '_whenVarChanges', { NAME: name });
          rt.startHats(EXT_ID + '_whenAnyVarChanges');
        }
      } catch (e) { /* 忽略：事件触发失败不影响变量功能 */ }
    }

    _bindProjectEvents() {
      try {
        const rt = Scratch.vm && Scratch.vm.runtime;
        if (rt && rt.on) {
          rt.on('PROJECT_RUN_START', () => {
            if (this.autoClear) this.clearAll();
          });
        }
      } catch (e) { /* 忽略 */ }
    }

    /* ---------------- 一、创建与初始化 ---------------- */

    createVar(args) {
      this._write(this._current(), args.NAME, this.autoCast(args.VALUE), 0, true, false);
    }

    createVarIfAbsent(args) {
      if (this._lookup(args.NAME) !== null) return;      // 已存在则保持原值
      this._write(this._current(), args.NAME, this.autoCast(args.VALUE), 0, true, false);
    }

    createVarIn(args) {
      this._write(s(args.SCOPE) || GLOBAL_SCOPE, args.NAME, this.autoCast(args.VALUE), 0, true, false);
    }

    createTyped(args) {
      this._write(this._current(), args.NAME, this._cast(args.VALUE, args.TYPE), 0, true, false);
    }

    createTTL(args) {
      this._write(this._current(), args.NAME, this.autoCast(args.VALUE), n(args.SEC), true, false);
    }

    createList(args) {
      this._write(this._current(), args.NAME, [], 0, true, false);
    }

    createListFrom(args) {
      this._write(this._current(), args.NAME, this._cast(args.ITEMS, '列表'), 0, true, false);
    }

    createObject(args) {
      this._write(this._current(), args.NAME, this._cast(args.JSON, '对象'), 0, true, false);
    }

    createMany(args) {
      const val = this.autoCast(args.VALUE);
      for (const nm of this._splitNames(args.NAMES)) {
        this._write(this._current(), nm, val, 0, true, false);
      }
    }

    createConst(args) {
      this._write(this._current(), args.NAME, this.autoCast(args.VALUE), 0, true, true);
    }

    lock(args) {
      const r = this._lookup(args.NAME);
      if (r === null) return;
      this._write(r.scope, args.NAME, r.value, 0, true, true);
    }

    unlock(args) {
      const r = this._lookup(args.NAME);
      if (r === null) return;
      this._write(r.scope, args.NAME, r.value, 0, true, false);
    }

    isLocked(args) {
      const r = this._lookup(args.NAME);
      return !!(r && r.rec && r.rec.locked);
    }

    /* ---------------- 二、基础存取 ---------------- */

    set(args) { this._write(this._current(), args.NAME, this.autoCast(args.VALUE), 0, false); }

    get(args) {
      const r = this._lookup(args.NAME);
      return (r === null) ? args.DEFAULT : r.value;
    }

    exists(args) { return this._lookup(args.NAME) !== null; }

    remove(args) {
      const key = s(args.NAME);
      for (let i = this.stack.length - 1; i >= 0; i--) {
        const m = this.scopes.get(this.stack[i]);
        if (m && m.has(key)) { m.delete(key); return; }
      }
    }

    change(args) {
      const r = this._lookup(args.NAME);
      const cur = (r === null) ? 0 : n(r.value);
      const scope = (r === null) ? this._current() : r.scope;
      const ttl = (r && r.rec && r.rec.expireAt) ? (r.rec.expireAt - Date.now()) / 1000 : 0;
      this._write(scope, args.NAME, cur + n(args.DELTA), ttl);
    }

    swap(args) {
      const a = this._lookup(args.A);
      const c = this._lookup(args.B);
      if (a === null && c === null) return;
      if ((a && a.rec && a.rec.locked) || (c && c.rec && c.rec.locked)) return;  // 只读变量不参与交换
      const av = (a === null) ? '' : a.value;
      const cv = (c === null) ? '' : c.value;
      const sa = (a === null) ? this._current() : a.scope;
      const sb = (c === null) ? this._current() : c.scope;
      this._write(sa, args.A, cv, 0, true);
      this._write(sb, args.B, av, 0, true);
    }

    rename(args) {
      const r = this._lookup(args.OLD);
      if (r === null) return;
      const scope = r.scope;
      const ttl = (r.rec.expireAt) ? (r.rec.expireAt - Date.now()) / 1000 : 0;
      this.scopes.get(scope).delete(s(args.OLD));
      this._write(scope, args.NEW, r.value, ttl, true);
    }

    type(args) {
      const r = this._lookup(args.NAME);
      return typeOf(r === null ? undefined : r.value);
    }

    clearAll() {
      this.scopes.clear();
      this.scopes.set(GLOBAL_SCOPE, new Map());
      this.stack = [GLOBAL_SCOPE];
    }

    clearPrefix(args) {
      const p = s(args.PREFIX);
      for (const m of this.scopes.values()) {
        for (const k of Array.from(m.keys())) {
          if (k.indexOf(p) === 0) m.delete(k);
        }
      }
    }

    count() { return this._visibleNames().length; }

    names(args) { return this._visibleNames().join(s(args.SEP)); }

    dump() {
      const lines = [];
      for (const sn of this.scopes.keys()) {
        const m = this.scopes.get(sn);
        const items = [];
        for (const [k, rec] of m) {
          const left = rec.expireAt ? ((rec.expireAt - Date.now()) / 1000).toFixed(1) + 's' : '永久';
          items.push(k + ' = ' + s(rec.value) + ' (' + left + ')');
        }
        lines.push('[' + sn + ']' + (items.length ? ' ' + items.join(' | ') : ' 空'));
      }
      return lines.join('\n');
    }

    printDebugFunc() {
      console.log('%c【ST工作室：临时变量 v1.1.0】', 'color:#4C8BF5;font-weight:bold');
      console.log(this.dump());
    }

    /* ---------------- 三、作用域 ---------------- */

    pushScope(args) {
      const key = s(args.SCOPE) || GLOBAL_SCOPE;
      if (key !== GLOBAL_SCOPE) this._scopeMap(key, true);
      this.stack.push(key);
    }

    popScope() {
      if (this.stack.length <= 1) return;      // 全局作用域不可弹出
      const key = this.stack.pop();
      this.scopes.delete(key);                 // 退出即销毁其中全部变量
    }

    currentScope() { return this._current(); }

    scopePath(args) { return this.stack.join(s(args.SEP)); }

    setInScope(args) { this._write(s(args.SCOPE) || GLOBAL_SCOPE, args.NAME, this.autoCast(args.VALUE), 0, false); }

    getInScope(args) {
      const m = this.scopes.get(s(args.SCOPE));
      if (!m) return args.DEFAULT;
      const rec = m.get(s(args.NAME));
      if (!rec) return args.DEFAULT;
      if (rec.expireAt !== 0 && rec.expireAt <= Date.now()) {
        m.delete(s(args.NAME));
        return args.DEFAULT;
      }
      return rec.value;
    }

    clearScope(args) {
      const m = this.scopes.get(s(args.SCOPE));
      if (m) m.clear();
    }

    scopeCount() {
      const m = this.scopes.get(this._current());
      return m ? m.size : 0;
    }

    /* ---------------- 三、TTL ---------------- */

    setTTL(args) { this._write(this._current(), args.NAME, args.VALUE, n(args.SEC)); }

    extendTTL(args) {
      const r = this._lookup(args.NAME);
      if (r === null) return;
      const add = n(args.SEC) * 1000;
      const base = (r.rec.expireAt === 0 || r.rec.expireAt < Date.now()) ? Date.now() : r.rec.expireAt;
      r.rec.expireAt = base + add;
    }

    ttlLeft(args) {
      const r = this._lookup(args.NAME);
      if (r === null) return -2;
      if (r.rec.expireAt === 0) return -1;
      const left = (r.rec.expireAt - Date.now()) / 1000;
      return left < 0 ? -2 : Math.round(left * 10) / 10;
    }

    purgeExpired() {
      const now = Date.now();
      let c = 0;
      for (const m of this.scopes.values()) {
        for (const [k, rec] of Array.from(m)) {
          if (rec.expireAt !== 0 && rec.expireAt <= now) { m.delete(k); c++; }
        }
      }
      return c;
    }

    /* ---------------- 五、列表与对象 ---------------- */

    listPush(args) {
      const r = this._lookup(args.NAME);
      const scope = (r === null) ? this._current() : r.scope;
      const arr = (r !== null && Array.isArray(r.value)) ? r.value : [];
      arr.push(args.VALUE);
      this._write(scope, args.NAME, arr, 0, false);
    }

    listLength(args) {
      const r = this._lookup(args.NAME);
      return (r !== null && Array.isArray(r.value)) ? r.value.length : 0;
    }

    listGet(args) {
      const r = this._lookup(args.NAME);
      if (r === null || !Array.isArray(r.value)) return '';
      const i = toIndex(args.INDEX, r.value.length);
      return i < 0 ? '' : r.value[i];
    }

    listDelete(args) {
      const r = this._lookup(args.NAME);
      if (r === null || !Array.isArray(r.value)) return;
      const i = toIndex(args.INDEX, r.value.length);
      if (i < 0) return;
      r.value.splice(i, 1);
    }

    jsonSet(args) {
      const r = this._lookup(args.NAME);
      const scope = (r === null) ? this._current() : r.scope;
      const obj = (r !== null && r.value && typeof r.value === 'object' && !Array.isArray(r.value)) ? r.value : {};
      obj[s(args.KEY)] = args.VALUE;
      this._write(scope, args.NAME, obj, 0, false);
    }

    jsonGet(args) {
      const r = this._lookup(args.NAME);
      if (r === null || !r.value || typeof r.value !== 'object') return args.DEFAULT;
      const v = r.value[s(args.KEY)];
      return (v === undefined) ? args.DEFAULT : v;
    }

    /* ---------------- 六、快照 / 导入导出 ---------------- */

    _serialize() {
      const out = { scopes: {}, stack: this.stack.slice() };
      for (const [sn, m] of this.scopes) {
        const o = {};
        for (const [k, rec] of m) o[k] = { v: rec.value, e: rec.expireAt, l: !!rec.locked };
        out.scopes[sn] = o;
      }
      return JSON.stringify(out);
    }

    _deserialize(text) {
      const data = JSON.parse(text);
      this.scopes.clear();
      for (const sn of Object.keys(data.scopes || {})) {
        const m = new Map();
        for (const k of Object.keys(data.scopes[sn])) {
          const rec = data.scopes[sn][k];
          m.set(k, { value: rec.v, expireAt: rec.e || 0, locked: !!rec.l });
        }
        this.scopes.set(sn, m);
      }
      this.stack = (data.stack && data.stack.length) ? data.stack.slice() : [GLOBAL_SCOPE];
      if (!this.scopes.has(GLOBAL_SCOPE)) this.scopes.set(GLOBAL_SCOPE, new Map());
      if (this.stack.length === 0) this.stack = [GLOBAL_SCOPE];
    }

    snapshotSave(args) { this.snapshots.set(s(args.ID), this._serialize()); }

    snapshotRestore(args) {
      const t = this.snapshots.get(s(args.ID));
      if (t) { try { this._deserialize(t); } catch (e) { } }
    }

    exportJSON() { return this._serialize(); }

    exportCurrent() {
      const m = this.scopes.get(this._current()) || new Map();
      const o = {};
      for (const [k, rec] of m) o[k] = rec.value;
      return JSON.stringify(o);
    }

    importJSON(args) {
      try {
        const data = JSON.parse(s(args.JSON));
        const m = this._scopeMap(this._current(), true);
        for (const k of Object.keys(data)) {
          m.set(k, { value: data[k], expireAt: 0, locked: false });
        }
      } catch (e) { /* JSON 非法则静默忽略 */ }
    }

    autoClearFlag(args) { this.autoClear = (s(args.ON) === '是'); }

    /* ---------------- 事件积木（占位，由 startHats 触发） ---------------- */

    whenVarChanges() { return false; }

    whenAnyVarChanges() { return false; }
  }

  Scratch.extensions.register(new STTempVars());
})(Scratch);
