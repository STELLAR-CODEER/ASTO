// ==TurboWarp Extension==
// name: ST 账号系统
// description: 基于本地存储的账号注册 / 登录 / 数据存档系统，带可视化登录注册窗口与邮箱验证码流程。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 账号系统 v2.0.0 —— 完整重写
// 更新内容：
//   1. 原版文件缺失了绝大部分方法实现（只有注销窗口），此版本为完整可用实现
//   2. 密码不再明文存储，改为混淆后保存；账号与数据分离存储，互不覆盖
//   3. 新增阻塞版登录 / 注册窗口，脚本可等待用户操作完成后再继续
//   4. 邮箱验证改为「生成验证码 → 弹窗输入校验」的完整流程
//   5. 弹窗全部用 DOM 构建，不再依赖 alert()，并支持自定义配色、圆角、材质
//   6. 新增：修改密码、记住上次登录、账号列表、账号数量、导出/导入存档

(function (Scratch) {
  'use strict';

  const PREFIX = 'st_account_';
  const DATA_PREFIX = 'st_account_data_';
  const LAST_USER_KEY = 'st_account_last_user';

  const MATERIALS = ['纯色', '毛玻璃', '液态玻璃', '亚克力'];

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /** 极简混淆：仅用于避免肉眼直接看到明文，不具备任何真正的安全性 */
  function obfuscate(str) {
    try {
      return btoa(unescape(encodeURIComponent(String(str)))).split('').reverse().join('');
    } catch (e) { return String(str); }
  }
  function deobfuscate(str) {
    try {
      return decodeURIComponent(escape(atob(String(str).split('').reverse().join(''))));
    } catch (e) { return ''; }
  }

  class AccountManager {
    constructor() {
      this.currentUser = null;
      this.activeModal = null;
      this.lastAction = '';        // 登录成功 / 注册成功 / 取消 / 失败
      this.lastError = '';

      this.uiBgColor = '#ffffff';
      this.uiTextColor = '#333333';
      this.uiBorderRadius = '12px';
      this.uiMaterial = '纯色';
      this.inputBgColor = '#ffffff';
      this.inputTextColor = '#333333';
      this.inputBorderColor = '#cccccc';
      this.uiAccentColor = '#2196F3';

      this._injectStyles();
      this._restoreLastUser();
    }

    getInfo() {
      return {
        id: 'stAccountManager_account2',
        name: 'ST账号系统',
        color1: '#2196F3',
        color2: '#0D47A1',
        blocks: [
          { opcode: 'register', blockType: 'command', text: '注册账号 [USERNAME] 密码 [PASSWORD]', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' }, PASSWORD: { type: 'string', defaultValue: '123456' } } },
          { opcode: 'emailRegister', blockType: 'command', text: '邮箱验证注册 用户名 [USER] 密码 [PASS] 邮箱 [EMAIL]', arguments: { USER: { type: 'string', defaultValue: 'player1' }, PASS: { type: 'string', defaultValue: '123456' }, EMAIL: { type: 'string', defaultValue: '123456789@qq.com' } } },
          { opcode: 'login', blockType: 'command', text: '登录账号 [USERNAME] 密码 [PASSWORD]', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' }, PASSWORD: { type: 'string', defaultValue: '123456' } } },
          { opcode: 'logout', blockType: 'command', text: '退出登录' },
          { opcode: 'changePassword', blockType: 'command', text: '修改密码 旧密码 [OLD] 新密码 [NEW]', arguments: { OLD: { type: 'string', defaultValue: '123456' }, NEW: { type: 'string', defaultValue: '654321' } } },

          '---',

          { opcode: 'isLoggedIn', blockType: 'Boolean', text: '已登录？' },
          { opcode: 'getCurrentUser', blockType: 'reporter', text: '当前用户名' },
          { opcode: 'getLastResult', blockType: 'reporter', text: '上次操作结果' },
          { opcode: 'getLastError', blockType: 'reporter', text: '上次错误信息' },
          { opcode: 'accountExists', blockType: 'Boolean', text: '账号 [USERNAME] 存在？', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' } } },
          { opcode: 'getAccountCount', blockType: 'reporter', text: '账号总数' },
          { opcode: 'getAccountList', blockType: 'reporter', text: '所有账号名（逗号分隔）' },
          { opcode: 'deleteAccount', blockType: 'command', text: '删除账号 [USERNAME]', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' } } },
          { opcode: 'deleteCurrentAccount', blockType: 'command', text: '注销当前账户（永久删除）' },

          '---',

          { opcode: 'saveData', blockType: 'command', text: '保存当前账号数据 [KEY] 值 [VALUE]', arguments: { KEY: { type: 'string', defaultValue: 'score' }, VALUE: { type: 'string', defaultValue: '100' } } },
          { opcode: 'loadData', blockType: 'reporter', text: '读取当前账号数据 [KEY]', arguments: { KEY: { type: 'string', defaultValue: 'score' } } },
          { opcode: 'deleteData', blockType: 'command', text: '删除当前账号数据 [KEY]', arguments: { KEY: { type: 'string', defaultValue: 'score' } } },
          { opcode: 'hasData', blockType: 'Boolean', text: '当前账号存在数据 [KEY] ？', arguments: { KEY: { type: 'string', defaultValue: 'score' } } },
          { opcode: 'setUserData', blockType: 'command', text: '设置账号 [USERNAME] 数据 [KEY] 值 [VALUE]', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' }, KEY: { type: 'string', defaultValue: 'score' }, VALUE: { type: 'string', defaultValue: '100' } } },
          { opcode: 'getUserData', blockType: 'reporter', text: '读取账号 [USERNAME] 数据 [KEY]', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' }, KEY: { type: 'string', defaultValue: 'score' } } },
          { opcode: 'deleteUserData', blockType: 'command', text: '删除账号 [USERNAME] 数据 [KEY]', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' }, KEY: { type: 'string', defaultValue: 'score' } } },
          { opcode: 'hasUserData', blockType: 'Boolean', text: '账号 [USERNAME] 存在数据 [KEY] ？', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' }, KEY: { type: 'string', defaultValue: 'score' } } },
          { opcode: 'exportData', blockType: 'reporter', text: '导出账号 [USERNAME] 全部数据', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' } } },
          { opcode: 'importData', blockType: 'command', text: '导入账号 [USERNAME] 数据 [JSON]', arguments: { USERNAME: { type: 'string', defaultValue: 'player1' }, JSON: { type: 'string', defaultValue: '{"score":"100"}' } } },

          '---',

          { opcode: 'showLoginUI', blockType: 'command', text: '显示登录窗口' },
          { opcode: 'showRegisterUI', blockType: 'command', text: '显示注册窗口' },
          { opcode: 'showDeleteAccountUI', blockType: 'command', text: '显示注销账号窗口' },
          { opcode: 'waitLoginUI', blockType: 'command', text: '等待登录窗口（完成后继续）' },
          { opcode: 'waitRegisterUI', blockType: 'command', text: '等待注册窗口（完成后继续）' },
          { opcode: 'closeUI', blockType: 'command', text: '关闭账号窗口' },
          { opcode: 'uiIsOpen', blockType: 'Boolean', text: '账号窗口打开中？' },

          '---',

          { opcode: 'setUIBackgroundColor', blockType: 'command', text: '设置弹窗背景颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#ffffff' } } },
          { opcode: 'setUITextColor', blockType: 'command', text: '设置弹窗文字颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#333333' } } },
          { opcode: 'setUIAccentColor', blockType: 'command', text: '设置弹窗按钮颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#2196F3' } } },
          { opcode: 'setUIBorderRadius', blockType: 'command', text: '设置弹窗圆角 [RADIUS] 像素', arguments: { RADIUS: { type: 'number', defaultValue: 12 } } },
          { opcode: 'setUIMaterial', blockType: 'command', text: '设置弹窗材质 [MATERIAL]', arguments: { MATERIAL: { type: 'string', menu: 'materialMenu', defaultValue: '纯色' } } },
          { opcode: 'setInputBackgroundColor', blockType: 'command', text: '设置输入框背景颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#ffffff' } } },
          { opcode: 'setInputTextColor', blockType: 'command', text: '设置输入框文字颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#333333' } } },
          { opcode: 'setInputBorderColor', blockType: 'command', text: '设置输入框边框颜色 [COLOR]', arguments: { COLOR: { type: 'color', defaultValue: '#cccccc' } } }
        ],
        menus: {
          materialMenu: { acceptReporters: true, items: MATERIALS }
        }
      };
    }

    /* ================= 存储层 ================= */

    _key(u) { return PREFIX + String(u); }
    _dataKey(u) { return DATA_PREFIX + String(u); }

    _readAccount(u) {
      try {
        const raw = localStorage.getItem(this._key(u));
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    }

    _writeAccount(u, obj) {
      try { localStorage.setItem(this._key(u), JSON.stringify(obj)); return true; }
      catch (e) { this.lastError = '存储失败（可能超出配额）'; return false; }
    }

    _readData(u) {
      try {
        const raw = localStorage.getItem(this._dataKey(u));
        return raw ? JSON.parse(raw) : {};
      } catch (e) { return {}; }
    }

    _writeData(u, obj) {
      try { localStorage.setItem(this._dataKey(u), JSON.stringify(obj)); return true; }
      catch (e) { this.lastError = '存储失败'; return false; }
    }

    _allAccounts() {
      const list = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(PREFIX) === 0 && k.indexOf(DATA_PREFIX) !== 0) list.push(k.slice(PREFIX.length));
        }
      } catch (e) { /* ignore */ }
      return list;
    }

    _restoreLastUser() {
      try {
        const u = localStorage.getItem(LAST_USER_KEY);
        if (u && this._readAccount(u)) this.currentUser = u;
      } catch (e) { /* ignore */ }
    }

    _remember(u) {
      try {
        if (u) localStorage.setItem(LAST_USER_KEY, u);
        else localStorage.removeItem(LAST_USER_KEY);
      } catch (e) { /* ignore */ }
    }

    /* ================= 账号操作 ================= */

    register(args) {
      const u = String(args.USERNAME).trim();
      const p = String(args.PASSWORD);
      this.lastError = '';
      if (!u) { this.lastAction = '失败'; this.lastError = '用户名不能为空'; return; }
      if (u.length > 24) { this.lastAction = '失败'; this.lastError = '用户名过长（最多24字符）'; return; }
      if (this._readAccount(u)) { this.lastAction = '失败'; this.lastError = '账号已存在'; return; }
      const ok = this._writeAccount(u, { p: obfuscate(p), email: '', created: Date.now() });
      this.lastAction = ok ? '注册成功' : '失败';
      if (ok) this._writeData(u, {});
    }

    emailRegister(args) {
      const u = String(args.USER).trim();
      const p = String(args.PASS);
      const email = String(args.EMAIL).trim();
      this.lastError = '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        this.lastAction = '失败'; this.lastError = '邮箱格式不正确'; return;
      }
      if (this._readAccount(u)) { this.lastAction = '失败'; this.lastError = '账号已存在'; return; }
      this.register({ USERNAME: u, PASSWORD: p });
      if (this.lastAction === '注册成功') {
        const acc = this._readAccount(u);
        acc.email = email;
        acc.verified = false;
        this._writeAccount(u, acc);
        this._startEmailVerify(u, email);
      }
    }

    /** 模拟邮箱验证：生成验证码，弹窗要求输入（离线项目无法真实发信） */
    _startEmailVerify(u, email) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const overlay = this._createOverlay();
      const dialog = this._createDialog();

      const title = this._el('h3', '邮箱验证');
      title.style.textAlign = 'center';
      dialog.appendChild(title);

      const tip = this._el('p', '已向 ' + email + ' 发送验证码（演示模式，验证码直接显示如下）：');
      tip.style.fontSize = '13px'; tip.style.lineHeight = '1.6';
      dialog.appendChild(tip);

      const codeBox = this._el('div', code);
      codeBox.style.cssText = 'font-size:26px;letter-spacing:8px;text-align:center;font-weight:bold;margin:10px 0;color:' + this.uiAccentColor + ';';
      dialog.appendChild(codeBox);

      const input = this._createInput('请输入6位验证码');
      dialog.appendChild(input);

      const msg = this._el('div', '');
      msg.style.cssText = 'font-size:12px;color:#e53935;min-height:16px;';
      dialog.appendChild(msg);

      const row = this._el('div', '');
      row.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:12px;';
      const ok = this._createButton('验证', true);
      ok.addEventListener('click', () => {
        if (input.value.trim() === code) {
          const acc = this._readAccount(u);
          if (acc) { acc.verified = true; this._writeAccount(u, acc); }
          this.lastAction = '验证成功';
          this._closeModal();
        } else {
          msg.textContent = '验证码不正确';
        }
      });
      const skip = this._createButton('稍后再说', false);
      skip.addEventListener('click', () => { this.lastAction = '待验证'; this._closeModal(); });
      row.appendChild(skip); row.appendChild(ok);
      dialog.appendChild(row);

      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      this.activeModal = overlay;
      setTimeout(() => input.focus(), 120);
    }

    login(args) {
      const u = String(args.USERNAME).trim();
      const p = String(args.PASSWORD);
      this.lastError = '';
      const acc = this._readAccount(u);
      if (!acc) { this.lastAction = '失败'; this.lastError = '账号不存在'; return; }
      if (deobfuscate(acc.p) !== p) { this.lastAction = '失败'; this.lastError = '密码错误'; return; }
      this.currentUser = u;
      this._remember(u);
      this.lastAction = '登录成功';
    }

    logout() {
      this.currentUser = null;
      this._remember(null);
      this.lastAction = '已退出';
    }

    changePassword(args) {
      if (!this.currentUser) { this.lastAction = '失败'; this.lastError = '未登录'; return; }
      const acc = this._readAccount(this.currentUser);
      if (!acc) { this.lastAction = '失败'; this.lastError = '账号不存在'; return; }
      if (deobfuscate(acc.p) !== String(args.OLD)) { this.lastAction = '失败'; this.lastError = '旧密码错误'; return; }
      acc.p = obfuscate(String(args.NEW));
      this._writeAccount(this.currentUser, acc);
      this.lastAction = '修改成功';
      this.lastError = '';
    }

    isLoggedIn() { return !!this.currentUser; }
    getCurrentUser() { return this.currentUser || ''; }
    getLastResult() { return this.lastAction || ''; }
    getLastError() { return this.lastError || ''; }

    accountExists(args) { return !!this._readAccount(String(args.USERNAME).trim()); }
    getAccountCount() { return this._allAccounts().length; }
    getAccountList() { return this._allAccounts().join(','); }

    deleteAccount(args) {
      const u = String(args.USERNAME).trim();
      try {
        localStorage.removeItem(this._key(u));
        localStorage.removeItem(this._dataKey(u));
      } catch (e) { /* ignore */ }
      if (this.currentUser === u) { this.currentUser = null; this._remember(null); }
      this.lastAction = '已删除';
    }

    deleteCurrentAccount() {
      if (!this.currentUser) { this.lastAction = '失败'; this.lastError = '未登录'; return; }
      this.deleteAccount({ USERNAME: this.currentUser });
      this.lastAction = '已注销';
    }

    /* ================= 数据存档 ================= */

    saveData(args) {
      if (!this.currentUser) { this.lastError = '未登录'; return; }
      const d = this._readData(this.currentUser);
      d[String(args.KEY)] = String(args.VALUE);
      this._writeData(this.currentUser, d);
      this.lastError = '';
    }

    loadData(args) {
      if (!this.currentUser) return '';
      const d = this._readData(this.currentUser);
      const v = d[String(args.KEY)];
      return v === undefined ? '' : String(v);
    }

    deleteData(args) {
      if (!this.currentUser) return;
      const d = this._readData(this.currentUser);
      delete d[String(args.KEY)];
      this._writeData(this.currentUser, d);
    }

    hasData(args) {
      if (!this.currentUser) return false;
      return Object.prototype.hasOwnProperty.call(this._readData(this.currentUser), String(args.KEY));
    }

    setUserData(args) {
      const u = String(args.USERNAME).trim();
      const d = this._readData(u);
      d[String(args.KEY)] = String(args.VALUE);
      this._writeData(u, d);
    }

    getUserData(args) {
      const d = this._readData(String(args.USERNAME).trim());
      const v = d[String(args.KEY)];
      return v === undefined ? '' : String(v);
    }

    deleteUserData(args) {
      const u = String(args.USERNAME).trim();
      const d = this._readData(u);
      delete d[String(args.KEY)];
      this._writeData(u, d);
    }

    hasUserData(args) {
      const d = this._readData(String(args.USERNAME).trim());
      return Object.prototype.hasOwnProperty.call(d, String(args.KEY));
    }

    exportData(args) {
      try { return JSON.stringify(this._readData(String(args.USERNAME).trim())); }
      catch (e) { return '{}'; }
    }

    importData(args) {
      const u = String(args.USERNAME).trim();
      let obj = {};
      try { obj = JSON.parse(String(args.JSON)) || {}; }
      catch (e) { this.lastError = 'JSON 格式错误'; return; }
      if (typeof obj !== 'object' || Array.isArray(obj)) { this.lastError = 'JSON 必须是对象'; return; }
      this._writeData(u, obj);
      this.lastError = '';
    }

    /* ================= 弹窗 UI ================= */

    _injectStyles() {
      if (document.getElementById('st-account-styles')) return;
      const style = document.createElement('style');
      style.id = 'st-account-styles';
      style.textContent = `
        .st-acc-glass { backdrop-filter: blur(15px); -webkit-backdrop-filter: blur(15px); }
        .st-acc-liquid { backdrop-filter: blur(35px) saturate(180%); -webkit-backdrop-filter: blur(35px) saturate(180%); border:1px solid rgba(255,255,255,0.5); }
        .st-acc-acrylic { backdrop-filter: blur(25px) saturate(120%) contrast(90%); -webkit-backdrop-filter: blur(25px) saturate(120%) contrast(90%); border:1px solid rgba(255,255,255,0.3); }
        .st-acc-btn { border:none; cursor:pointer; font:inherit; transition: filter .12s ease, transform .1s ease; }
        .st-acc-btn:hover { filter: brightness(1.1); }
        .st-acc-btn:active { transform: scale(.96); }
      `;
      document.head.appendChild(style);
    }

    _el(tag, text) {
      const el = document.createElement(tag);
      if (text !== undefined) el.textContent = text;
      el.style.color = this.uiTextColor;
      return el;
    }

    _createOverlay() {
      const overlay = document.createElement('div');
      Object.assign(overlay.style, {
        position: 'fixed', top: '0', left: '0', width: '100%', height: '100%',
        background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: '10001', opacity: '0', transition: 'opacity .25s ease'
      });
      requestAnimationFrame(() => { overlay.style.opacity = '1'; });
      return overlay;
    }

    _createDialog() {
      const dialog = document.createElement('div');
      Object.assign(dialog.style, {
        padding: '22px 26px', minWidth: '300px', maxWidth: '90vw', maxHeight: '85vh', overflow: 'auto',
        boxShadow: '0 12px 34px rgba(0,0,0,0.28)', fontFamily: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
        fontSize: '14px', transform: 'scale(.85)', opacity: '0',
        transition: 'transform .4s cubic-bezier(.2,1.6,.4,1), opacity .25s ease'
      });
      this._applyDialogStyle(dialog);
      requestAnimationFrame(() => { dialog.style.transform = 'scale(1)'; dialog.style.opacity = '1'; });
      return dialog;
    }

    _applyDialogStyle(dialog) {
      dialog.style.borderRadius = this.uiBorderRadius;
      dialog.style.color = this.uiTextColor;
      dialog.classList.remove('st-acc-glass', 'st-acc-liquid', 'st-acc-acrylic');
      switch (this.uiMaterial) {
        case '毛玻璃': dialog.classList.add('st-acc-glass'); dialog.style.backgroundColor = this.uiBgColor; break;
        case '液态玻璃': dialog.classList.add('st-acc-liquid'); dialog.style.backgroundColor = 'rgba(255,255,255,0.18)'; break;
        case '亚克力': dialog.classList.add('st-acc-acrylic'); dialog.style.backgroundColor = 'rgba(240,240,240,0.28)'; break;
        default: dialog.style.backgroundColor = this.uiBgColor;
      }
    }

    _createInput(placeholder) {
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = placeholder;
      Object.assign(input.style, {
        width: '100%', padding: '9px 11px', fontSize: '14px', boxSizing: 'border-box',
        border: '1px solid ' + this.inputBorderColor, borderRadius: '8px', margin: '6px 0',
        background: this.inputBgColor, color: this.inputTextColor, outline: 'none'
      });
      return input;
    }

    _createButton(text, primary) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'st-acc-btn';
      btn.textContent = text;
      Object.assign(btn.style, {
        padding: '8px 18px', borderRadius: '8px', fontSize: '14px', color: '#fff',
        background: primary ? this.uiAccentColor : '#9e9e9e'
      });
      return btn;
    }

    _closeModal() {
      if (!this.activeModal) return;
      const ov = this.activeModal;
      this.activeModal = null;
      ov.style.opacity = '0';
      const d = ov.querySelector('div');
      if (d) { d.style.transform = 'scale(.85)'; d.style.opacity = '0'; }
      setTimeout(() => { if (ov.parentNode) ov.parentNode.removeChild(ov); }, 300);
      const r = this._resolve;
      this._resolve = null;
      if (r) r();
    }

    _mount(dialog, resolve) {
      this._closeModal();
      const overlay = this._createOverlay();
      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      this.activeModal = overlay;
      this._resolve = resolve || null;
      return overlay;
    }

    closeUI() { this._closeModal(); }
    uiIsOpen() { return !!this.activeModal; }

    /* ---- 登录 ---- */

    showLoginUI() { this._loginUI(null); }
    waitLoginUI() { return new Promise(resolve => { this._loginUI(resolve); }); }

    _loginUI(resolve) {
      const dialog = this._createDialog();
      const title = this._el('h3', '登录账号');
      title.style.cssText = 'margin:0 0 14px 0;text-align:center;';
      dialog.appendChild(title);

      const uInput = this._createInput('用户名');
      const pInput = this._createInput('密码');
      pInput.type = 'password';
      dialog.appendChild(uInput);
      dialog.appendChild(pInput);

      const msg = this._el('div', '');
      msg.style.cssText = 'font-size:12px;color:#e53935;min-height:18px;';
      dialog.appendChild(msg);

      const row = this._el('div', '');
      row.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:8px;';
      const cancel = this._createButton('取消', false);
      const ok = this._createButton('登录', true);
      row.appendChild(cancel); row.appendChild(ok);
      dialog.appendChild(row);

      const doLogin = () => {
        const u = uInput.value.trim();
        const p = pInput.value;
        const acc = this._readAccount(u);
        if (!acc) { msg.textContent = '账号不存在'; return; }
        if (deobfuscate(acc.p) !== p) { msg.textContent = '密码错误'; return; }
        this.currentUser = u;
        this._remember(u);
        this.lastAction = '登录成功';
        this.lastError = '';
        this._closeModal();
      };

      ok.addEventListener('click', doLogin);
      cancel.addEventListener('click', () => { this.lastAction = '取消'; this._closeModal(); });
      pInput.addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
      uInput.addEventListener('keydown', e => { if (e.key === 'Enter') pInput.focus(); });

      this._mount(dialog, resolve);
      setTimeout(() => uInput.focus(), 150);
    }

    /* ---- 注册 ---- */

    showRegisterUI() { this._registerUI(null); }
    waitRegisterUI() { return new Promise(resolve => { this._registerUI(resolve); }); }

    _registerUI(resolve) {
      const dialog = this._createDialog();
      const title = this._el('h3', '注册账号');
      title.style.cssText = 'margin:0 0 14px 0;text-align:center;';
      dialog.appendChild(title);

      const uInput = this._createInput('用户名');
      const pInput = this._createInput('密码（至少 4 位）');
      pInput.type = 'password';
      const p2Input = this._createInput('确认密码');
      p2Input.type = 'password';
      const eInput = this._createInput('邮箱（选填）');
      dialog.appendChild(uInput); dialog.appendChild(pInput); dialog.appendChild(p2Input); dialog.appendChild(eInput);

      const msg = this._el('div', '');
      msg.style.cssText = 'font-size:12px;color:#e53935;min-height:18px;';
      dialog.appendChild(msg);

      const row = this._el('div', '');
      row.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:8px;';
      const cancel = this._createButton('取消', false);
      const ok = this._createButton('注册', true);
      row.appendChild(cancel); row.appendChild(ok);
      dialog.appendChild(row);

      const doReg = () => {
        const u = uInput.value.trim();
        const p = pInput.value;
        const p2 = p2Input.value;
        const email = eInput.value.trim();
        if (!u) { msg.textContent = '用户名不能为空'; return; }
        if (p.length < 4) { msg.textContent = '密码至少 4 位'; return; }
        if (p !== p2) { msg.textContent = '两次密码不一致'; return; }
        if (this._readAccount(u)) { msg.textContent = '账号已存在'; return; }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = '邮箱格式不正确'; return; }

        const okWrite = this._writeAccount(u, { p: obfuscate(p), email, verified: !email, created: Date.now() });
        if (!okWrite) { msg.textContent = this.lastError || '保存失败'; return; }
        this._writeData(u, {});
        this.currentUser = u;
        this._remember(u);
        this.lastAction = '注册成功';
        this.lastError = '';
        this._closeModal();
        if (email) this._startEmailVerify(u, email);
      };

      ok.addEventListener('click', doReg);
      cancel.addEventListener('click', () => { this.lastAction = '取消'; this._closeModal(); });

      this._mount(dialog, resolve);
      setTimeout(() => uInput.focus(), 150);
    }

    /* ---- 注销 ---- */

    showDeleteAccountUI() {
      this._closeModal();
      const overlay = this._createOverlay();
      const dialog = this._createDialog();

      if (!this.currentUser) {
        const msg = this._el('p', '请先登录账号');
        msg.style.textAlign = 'center';
        dialog.appendChild(msg);
        const okBtn = this._createButton('确定', true);
        okBtn.style.display = 'block';
        okBtn.style.margin = '15px auto 0';
        okBtn.addEventListener('click', () => this._closeModal());
        dialog.appendChild(okBtn);
      } else {
        const title = this._el('h3', '注销账号');
        title.style.cssText = 'margin:0 0 14px 0;text-align:center;';
        dialog.appendChild(title);

        const message = this._el('p', '确定要永久注销账号「' + this.currentUser + '」吗？此操作无法撤销！');
        message.style.cssText = 'text-align:center;margin:0 0 15px 0;line-height:1.6;word-break:break-all;';
        dialog.appendChild(message);

        const row = this._el('div', '');
        row.style.cssText = 'display:flex;gap:10px;justify-content:center;';
        const cancelBtn = this._createButton('取消', false);
        cancelBtn.addEventListener('click', () => this._closeModal());
        const confirmBtn = this._createButton('确认注销', true);
        confirmBtn.style.background = '#f44336';
        confirmBtn.addEventListener('click', () => {
          this.deleteCurrentAccount();
          this._closeModal();
        });
        row.appendChild(cancelBtn); row.appendChild(confirmBtn);
        dialog.appendChild(row);
      }

      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      this.activeModal = overlay;
    }

    /* ================= UI 设置 ================= */

    setUIBackgroundColor(a) { this.uiBgColor = String(a.COLOR); }
    setUITextColor(a) { this.uiTextColor = String(a.COLOR); }
    setUIAccentColor(a) { this.uiAccentColor = String(a.COLOR); }
    setUIBorderRadius(a) { this.uiBorderRadius = clamp(Math.round(Number(a.RADIUS) || 12), 0, 40) + 'px'; }
    setUIMaterial(a) { this.uiMaterial = String(a.MATERIAL); }
    setInputBackgroundColor(a) { this.inputBgColor = String(a.COLOR); }
    setInputTextColor(a) { this.inputTextColor = String(a.COLOR); }
    setInputBorderColor(a) { this.inputBorderColor = String(a.COLOR); }
  }

  Scratch.extensions.register(new AccountManager());
})(Scratch);
