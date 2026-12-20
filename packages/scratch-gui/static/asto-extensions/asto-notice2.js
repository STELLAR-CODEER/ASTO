/* =============================================================================
 *  TurboWarp 扩展：公告栏 (Bulletin Board)
 *  ---------------------------------------------------------------------------
 *  功能：在舞台上创建可高度自定义的公告栏弹窗
 *    · 每行字数自动换行（中英混排按字宽计算）
 *    · 强制观看 N 秒后才能关闭（倒计时解锁按钮）
 *    · 入场动画（淡入 / 上下左右滑入 / 缩放 / 弹跳 / 翻转 …）
 *    · 字体颜色、标题颜色、背景颜色、背景透明度、背景模糊度、遮罩
 *    · 弹窗样式：仅关闭 / 确定·拒绝 / 输入框 / 输入框+确定·拒绝 / 纯提示
 *    · 全部交互结果都能读取（结果、输入内容、是否显示中、停留秒数…）
 *
 *  使用方法：
 *    TurboWarp 编辑器 → 左下角「扩展」→ 页面底部「自定义扩展」
 *    → 选择本文件 → 弹出提示时务必选「以非沙盒模式运行 (Run unsandboxed)」
 *
 *  注意：「显示公告栏」是阻塞积木，脚本会一直等到用户点击按钮后才继续往下走。
 * ========================================================================== */

(function (Scratch) {
    'use strict';

    if (!Scratch.extensions.unsandboxed) {
        throw new Error('「公告栏」扩展需要以「非沙盒模式 (Run unsandboxed)」运行');
    }

    const Cast = Scratch.Cast;
    const BlockType = Scratch.BlockType;
    const ArgumentType = Scratch.ArgumentType;

    /* ============================== 工具函数 ============================== */

    const num = (v, def) => {
        const n = Cast.toNumber(v);
        return isNaN(n) ? def : n;
    };
    const str = (v, def) => {
        const s = Cast.toString(v);
        return (s === '' && typeof def === 'string') ? def : s;
    };
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

    /** 把 #rgb / #rrggbb / #rrggbbaa / rgb() / rgba() 转成 rgba()，alpha 为不透明度 0~1 */
    function toRgba(color, alpha) {
        let c = String(color === undefined || color === null ? '#000000' : color).trim();
        let r = 0, g = 0, b = 0;
        if (c.charAt(0) === '#') {
            let hex = c.slice(1);
            if (hex.length === 3 || hex.length === 4) {
                hex = hex.split('').map(x => x + x).join('');
            }
            if (hex.length === 8) {
                alpha = alpha * (parseInt(hex.slice(6, 8), 16) / 255);
                hex = hex.slice(0, 6);
            }
            const n = parseInt(hex, 16);
            if (!isNaN(n)) { r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255; }
        } else {
            const m = c.match(/rgba?\(([^)]+)\)/i);
            if (m) {
                const p = m[1].split(',').map(x => parseFloat(x));
                r = p[0] || 0; g = p[1] || 0; b = p[2] || 0;
                if (p.length > 3) alpha = alpha * p[3];
            }
        }
        return 'rgba(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ',' + clamp(alpha, 0, 1).toFixed(3) + ')';
    }

    /** 是否宽字符（中日韩、全角标点、emoji 等按 1 个字宽算） */
    function isWide(ch) {
        return /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ||
            (ch.codePointAt(0) > 0x1F000);
    }

    /** 按「每行字数」自动换行：宽字符计 1，窄字符计 0.5，保留原有的 \n */
    function wrapText(text, perLine) {
        const src = String(text === undefined ? '' : text);
        if (!perLine || perLine <= 0) return src;
        const out = [];
        src.split('\n').forEach(line => {
            let cur = '', w = 0;
            // 用 Array.from 处理 emoji / 代理对
            Array.from(line).forEach(ch => {
                const cw = isWide(ch) ? 1 : 0.5;
                if (w + cw > perLine + 1e-9) {
                    out.push(cur);
                    cur = ch; w = cw;
                } else {
                    cur += ch; w += cw;
                }
            });
            out.push(cur);
        });
        return out.join('\n');
    }

    const ANIM_LIST = ['none', 'fade', 'slideDown', 'slideUp', 'slideLeft', 'slideRight', 'scale', 'pop', 'flip', 'zoomOut'];
    const STYLE_LIST = ['close', 'confirm', 'input', 'inputConfirm', 'toast'];
    const ALIGN_MAP = { top: 'flex-start', center: 'center', bottom: 'flex-end' };

    /** 默认样式（「重置公告栏样式」用） */
    const DEFAULTS = {
        charsPerLine: 18,
        animation: 'scale',
        animDuration: 400,
        fontColor: '#ffffff',
        titleColor: '#ffd75e',
        bgColor: '#2b2b45',
        bgOpacity: 88,
        blur: 8,
        maskColor: '#000000',
        maskOpacity: 35,
        fontSize: 16,
        titleFontSize: 20,
        radius: 14,
        width: 80,
        fontFamily: '',
        holdSeconds: 0,
        okText: '确定',
        noText: '拒绝',
        closeText: '关闭',
        submitText: '提交',
        primaryColor: '#4c97ff',
        secondaryColor: '#8b8ba7',
        placeholder: '请输入内容…',
        defaultInput: '',
        align: 'center',
        showClose: true,
        maskClick: false
    };

    const CSS = [
        '.tw-bb-layer{position:absolute;left:0;top:0;width:100%;height:100%;display:flex;justify-content:center;',
        'z-index:2147483000;overflow:hidden;}',
        '.tw-bb-mask{position:absolute;left:0;top:0;width:100%;height:100%;}',
        '.tw-bb-panel{position:relative;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;',
        'padding:14px 16px;max-height:94%;overflow:auto;box-shadow:0 12px 34px rgba(0,0,0,.38);',
        'transition-property:opacity,transform;transition-timing-function:cubic-bezier(.2,.8,.25,1);}',
        '.tw-bb-title{margin:0;font-weight:700;line-height:1.35;white-space:pre-wrap;word-break:break-word;}',
        '.tw-bb-body{margin:0;line-height:1.65;white-space:pre-wrap;word-break:break-word;}',
        '.tw-bb-input{box-sizing:border-box;width:100%;padding:7px 10px;border-radius:8px;',
        'border:1px solid rgba(255,255,255,.35);outline:none;background:rgba(0,0,0,.28);',
        'color:inherit;font:inherit;}',
        '.tw-bb-input:focus{border-color:rgba(255,255,255,.75);}',
        '.tw-bb-row{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;}',
        '.tw-bb-btn{cursor:pointer;padding:6px 15px;border:none;border-radius:999px;font:inherit;',
        'line-height:1.4;transition:transform .12s ease,opacity .12s ease;color:#fff;',
        'box-shadow:0 2px 6px rgba(0,0,0,.25);}',
        '.tw-bb-btn:disabled{cursor:not-allowed;opacity:.5;box-shadow:none;}',
        '.tw-bb-btn:not(:disabled):hover{transform:translateY(-1px);}',
        '.tw-bb-btn:not(:disabled):active{transform:translateY(1px) scale(.98);}',
        '.tw-bb-x{position:absolute;top:4px;right:8px;cursor:pointer;background:none;border:none;',
        'font-size:19px;line-height:1;opacity:.65;color:inherit;padding:2px 4px;}',
        '.tw-bb-x:hover{opacity:1;}',
        '.tw-bb-x:disabled{opacity:.35;cursor:not-allowed;}',
        /* 入场初态（移除 class 即触发过渡动画） */
        '.tw-bb-in-none{opacity:0;}',
        '.tw-bb-in-fade{opacity:0;}',
        '.tw-bb-in-slideDown{opacity:0;transform:translateY(-48px);}',
        '.tw-bb-in-slideUp{opacity:0;transform:translateY(48px);}',
        '.tw-bb-in-slideLeft{opacity:0;transform:translateX(-64px);}',
        '.tw-bb-in-slideRight{opacity:0;transform:translateX(64px);}',
        '.tw-bb-in-scale{opacity:0;transform:scale(.78);}',
        '.tw-bb-in-pop{opacity:0;transform:scale(.25);}',
        '.tw-bb-in-flip{opacity:0;transform:perspective(700px) rotateX(85deg);}',
        '.tw-bb-in-zoomOut{opacity:0;transform:scale(1.7);}',
        /* 出场 */
        '.tw-bb-out{opacity:0 !important;transform:scale(.9) !important;}'
    ].join('');

    function injectCSS() {
        if (document.getElementById('tw-bb-style')) return;
        const s = document.createElement('style');
        s.id = 'tw-bb-style';
        s.textContent = CSS;
        document.head.appendChild(s);
    }

    /* ============================== 扩展主体 ============================== */

    class BulletinBoard {
        constructor() {
            this.s = Object.assign({}, DEFAULTS);

            // 状态
            this.el = null;
            this.isShowing = false;
            this.result = '';          // 上次结果：确定/拒绝/关闭/提交/自动关闭
            this.inputValue = '';      // 上次输入框内容
            this.shownAt = 0;
            this.lastDuration = 0;     // 上次公告存在秒数
            this.holdLeft = 0;         // 剩余强制观看秒数

            this._resolve = null;
            this._timer = null;
            this._toastTimer = null;
            this._keyHandler = null;
            this._boundStop = false;
        }

        getInfo() {
            return {
                id: 'bulletinBoard',
                name: '公告栏',
                color1: '#4C97FF',
                color2: '#3373CC',
                color3: '#2E5FA3',
                menuIconURI: 'data:image/svg+xml;base64,' + btoa(
                    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
                    '<rect x="5" y="9" width="30" height="22" rx="4" fill="#4C97FF"/>' +
                    '<rect x="9" y="14" width="22" height="2.6" rx="1.3" fill="#fff"/>' +
                    '<rect x="9" y="19" width="22" height="2.6" rx="1.3" fill="#fff"/>' +
                    '<rect x="9" y="24" width="12" height="2.6" rx="1.3" fill="#fff"/>' +
                    '<rect x="17" y="31" width="6" height="4" fill="#3373CC"/>' +
                    '</svg>'
                ),
                blocks: [
                    {
                        opcode: 'showBulletin',
                        blockType: BlockType.COMMAND,
                        text: '显示公告栏 标题 [TITLE] 内容 [CONTENT] 样式 [STYLE]',
                        arguments: {
                            TITLE: { type: ArgumentType.STRING, defaultValue: '公告' },
                            CONTENT: { type: ArgumentType.STRING, defaultValue: '欢迎体验公告栏扩展！' },
                            STYLE: { type: ArgumentType.STRING, menu: 'styles', defaultValue: 'close' }
                        }
                    },
                    {
                        opcode: 'popupBulletin',
                        blockType: BlockType.COMMAND,
                        text: '弹出公告栏（不等待）标题 [TITLE] 内容 [CONTENT] 样式 [STYLE]',
                        arguments: {
                            TITLE: { type: ArgumentType.STRING, defaultValue: '提示' },
                            CONTENT: { type: ArgumentType.STRING, defaultValue: '这条公告不会阻塞脚本。' },
                            STYLE: { type: ArgumentType.STRING, menu: 'styles', defaultValue: 'close' }
                        }
                    },
                    {
                        opcode: 'quickToast',
                        blockType: BlockType.COMMAND,
                        text: '快速公告 [TEXT] 显示 [SEC] 秒',
                        arguments: {
                            TEXT: { type: ArgumentType.STRING, defaultValue: '操作成功！' },
                            SEC: { type: ArgumentType.NUMBER, defaultValue: 2 }
                        }
                    },
                    { opcode: 'closeBulletin', blockType: BlockType.COMMAND, text: '关闭公告栏' },
                    { opcode: 'resetStyle', blockType: BlockType.COMMAND, text: '重置公告栏样式为默认' },

                    '---',

                    {
                        opcode: 'setCharsPerLine',
                        blockType: BlockType.COMMAND,
                        text: '设置每行字数 [N] （0=不自动换行）',
                        arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 18 } }
                    },
                    {
                        opcode: 'setAnimation',
                        blockType: BlockType.COMMAND,
                        text: '设置入场动画 [ANIM]',
                        arguments: { ANIM: { type: ArgumentType.STRING, menu: 'animations', defaultValue: 'scale' } }
                    },
                    {
                        opcode: 'setAnimDuration',
                        blockType: BlockType.COMMAND,
                        text: '设置动画时长 [SEC] 秒',
                        arguments: { SEC: { type: ArgumentType.NUMBER, defaultValue: 0.4 } }
                    },
                    {
                        opcode: 'setHoldSeconds',
                        blockType: BlockType.COMMAND,
                        text: '设置强制观看 [SEC] 秒（0=可立即关闭）',
                        arguments: { SEC: { type: ArgumentType.NUMBER, defaultValue: 3 } }
                    },
                    {
                        opcode: 'setAlign',
                        blockType: BlockType.COMMAND,
                        text: '设置公告栏位置 [ALIGN]',
                        arguments: { ALIGN: { type: ArgumentType.STRING, menu: 'aligns', defaultValue: 'center' } }
                    },
                    {
                        opcode: 'setCloseButton',
                        blockType: BlockType.COMMAND,
                        text: '[MODE] 关闭按钮',
                        arguments: { MODE: { type: ArgumentType.STRING, menu: 'showModes', defaultValue: 'show' } }
                    },
                    {
                        opcode: 'setMaskClick',
                        blockType: BlockType.COMMAND,
                        text: '[MODE] 点击空白处关闭公告栏',
                        arguments: { MODE: { type: ArgumentType.STRING, menu: 'allowModes', defaultValue: 'deny' } }
                    },

                    '---',

                    {
                        opcode: 'setFontColor',
                        blockType: BlockType.COMMAND,
                        text: '设置字体颜色 [COLOR]',
                        arguments: { COLOR: { type: ArgumentType.COLOR, defaultValue: '#ffffff' } }
                    },
                    {
                        opcode: 'setTitleColor',
                        blockType: BlockType.COMMAND,
                        text: '设置标题颜色 [COLOR]',
                        arguments: { COLOR: { type: ArgumentType.COLOR, defaultValue: '#ffd75e' } }
                    },
                    {
                        opcode: 'setBgColor',
                        blockType: BlockType.COMMAND,
                        text: '设置背景颜色 [COLOR]',
                        arguments: { COLOR: { type: ArgumentType.COLOR, defaultValue: '#2b2b45' } }
                    },
                    {
                        opcode: 'setBgOpacity',
                        blockType: BlockType.COMMAND,
                        text: '设置背景透明度 [N] %',
                        arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 88 } }
                    },
                    {
                        opcode: 'setBlur',
                        blockType: BlockType.COMMAND,
                        text: '设置背景模糊度 [N]',
                        arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 8 } }
                    },
                    {
                        opcode: 'setMaskColor',
                        blockType: BlockType.COMMAND,
                        text: '设置遮罩颜色 [COLOR]',
                        arguments: { COLOR: { type: ArgumentType.COLOR, defaultValue: '#000000' } }
                    },
                    {
                        opcode: 'setMaskOpacity',
                        blockType: BlockType.COMMAND,
                        text: '设置遮罩透明度 [N] %',
                        arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 35 } }
                    },
                    {
                        opcode: 'setFontSize',
                        blockType: BlockType.COMMAND,
                        text: '设置字号 正文 [N] 标题 [M]',
                        arguments: {
                            N: { type: ArgumentType.NUMBER, defaultValue: 16 },
                            M: { type: ArgumentType.NUMBER, defaultValue: 20 }
                        }
                    },
                    {
                        opcode: 'setRadius',
                        blockType: BlockType.COMMAND,
                        text: '设置圆角 [N] 像素',
                        arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 14 } }
                    },
                    {
                        opcode: 'setWidth',
                        blockType: BlockType.COMMAND,
                        text: '设置公告栏最大宽度 [N] %（舞台宽度）',
                        arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 80 } }
                    },
                    {
                        opcode: 'setFontFamily',
                        blockType: BlockType.COMMAND,
                        text: '设置字体 [FONT]（留空=系统默认）',
                        arguments: { FONT: { type: ArgumentType.STRING, defaultValue: '' } }
                    },
                    {
                        opcode: 'setButtonText',
                        blockType: BlockType.COMMAND,
                        text: '设置按钮文字 确定 [OK] 拒绝 [NO] 关闭 [CLOSE]',
                        arguments: {
                            OK: { type: ArgumentType.STRING, defaultValue: '确定' },
                            NO: { type: ArgumentType.STRING, defaultValue: '拒绝' },
                            CLOSE: { type: ArgumentType.STRING, defaultValue: '关闭' }
                        }
                    },
                    {
                        opcode: 'setButtonColor',
                        blockType: BlockType.COMMAND,
                        text: '设置按钮颜色 主按钮 [C1] 次按钮 [C2]',
                        arguments: {
                            C1: { type: ArgumentType.COLOR, defaultValue: '#4c97ff' },
                            C2: { type: ArgumentType.COLOR, defaultValue: '#8b8ba7' }
                        }
                    },
                    {
                        opcode: 'setInputHint',
                        blockType: BlockType.COMMAND,
                        text: '设置输入框 提示 [PH] 默认内容 [DEF]',
                        arguments: {
                            PH: { type: ArgumentType.STRING, defaultValue: '请输入内容…' },
                            DEF: { type: ArgumentType.STRING, defaultValue: '' }
                        }
                    },

                    '---',

                    { opcode: 'getResult', blockType: BlockType.REPORTER, text: '上次公告结果' },
                    { opcode: 'getInput', blockType: BlockType.REPORTER, text: '上次输入框内容' },
                    { opcode: 'isShowing', blockType: BlockType.BOOLEAN, text: '公告栏显示中？' },
                    { opcode: 'getElapsed', blockType: BlockType.REPORTER, text: '公告栏已显示秒数' },
                    { opcode: 'getLastDuration', blockType: BlockType.REPORTER, text: '上次公告存在秒数' },
                    { opcode: 'getHoldLeft', blockType: BlockType.REPORTER, text: '剩余强制观看秒数' },
                    { opcode: 'isInputEmpty', blockType: BlockType.BOOLEAN, text: '上次输入为空？' }
                ],
                menus: {
                    styles: {
                        acceptReporters: true,
                        items: [
                            { text: '仅关闭按钮', value: 'close' },
                            { text: '确定 / 拒绝', value: 'confirm' },
                            { text: '输入框（返回输入内容）', value: 'input' },
                            { text: '输入框 + 确定 / 拒绝', value: 'inputConfirm' },
                            { text: '纯提示（自动关闭）', value: 'toast' }
                        ]
                    },
                    animations: {
                        acceptReporters: true,
                        items: [
                            { text: '无', value: 'none' },
                            { text: '淡入', value: 'fade' },
                            { text: '从上滑入', value: 'slideDown' },
                            { text: '从下滑入', value: 'slideUp' },
                            { text: '从左滑入', value: 'slideLeft' },
                            { text: '从右滑入', value: 'slideRight' },
                            { text: '缩放弹出', value: 'scale' },
                            { text: '弹跳放大', value: 'pop' },
                            { text: '翻转', value: 'flip' },
                            { text: '由大缩小', value: 'zoomOut' }
                        ]
                    },
                    aligns: {
                        acceptReporters: true,
                        items: [
                            { text: '靠上', value: 'top' },
                            { text: '居中', value: 'center' },
                            { text: '靠下', value: 'bottom' }
                        ]
                    },
                    showModes: {
                        acceptReporters: true,
                        items: [
                            { text: '显示', value: 'show' },
                            { text: '隐藏', value: 'hide' }
                        ]
                    },
                    allowModes: {
                        acceptReporters: true,
                        items: [
                            { text: '允许', value: 'allow' },
                            { text: '禁止', value: 'deny' }
                        ]
                    }
                }
            };
        }

        /* ============================ 显示 / 关闭 ============================ */

        showBulletin(args) {
            return this._open({
                title: str(args.TITLE),
                content: str(args.CONTENT),
                style: str(args.STYLE, 'close')
            });
        }

        popupBulletin(args) {
            this._open({
                title: str(args.TITLE),
                content: str(args.CONTENT),
                style: str(args.STYLE, 'close')
            });
            // 不等待
        }

        quickToast(args) {
            return this._open({
                title: '',
                content: str(args.TEXT),
                style: 'toast',
                hold: num(args.SEC, 2)
            });
        }

        closeBulletin() {
            if (this.el) {
                this.result = '关闭';
                this.lastDuration = (performance.now() - this.shownAt) / 1000;
            }
            this._destroy();
        }

        resetStyle() {
            this.s = Object.assign({}, DEFAULTS);
        }

        /* ============================== 设置类 ============================== */

        setCharsPerLine(a) { this.s.charsPerLine = Math.max(0, Math.round(num(a.N, 18))); }
        setAnimation(a) {
            const v = str(a.ANIM, 'scale');
            this.s.animation = ANIM_LIST.indexOf(v) >= 0 ? v : 'none';
        }
        setAnimDuration(a) { this.s.animDuration = clamp(num(a.SEC, 0.4), 0, 5) * 1000; }
        setHoldSeconds(a) { this.s.holdSeconds = clamp(num(a.SEC, 0), 0, 3600); }
        setAlign(a) { this.s.align = ALIGN_MAP[str(a.ALIGN, 'center')] ? str(a.ALIGN, 'center') : 'center'; }
        setCloseButton(a) { this.s.showClose = str(a.MODE, 'show') === 'show'; }
        setMaskClick(a) { this.s.maskClick = str(a.MODE, 'deny') === 'allow'; }
        setFontColor(a) { this.s.fontColor = str(a.COLOR, '#ffffff'); }
        setTitleColor(a) { this.s.titleColor = str(a.COLOR, '#ffd75e'); }
        setBgColor(a) { this.s.bgColor = str(a.COLOR, '#2b2b45'); }
        setBgOpacity(a) { this.s.bgOpacity = clamp(num(a.N, 88), 0, 100); }
        setBlur(a) { this.s.blur = clamp(num(a.N, 8), 0, 100); }
        setMaskColor(a) { this.s.maskColor = str(a.COLOR, '#000000'); }
        setMaskOpacity(a) { this.s.maskOpacity = clamp(num(a.N, 35), 0, 100); }
        setFontSize(a) {
            this.s.fontSize = clamp(num(a.N, 16), 6, 200);
            this.s.titleFontSize = clamp(num(a.M, 20), 6, 240);
        }
        setRadius(a) { this.s.radius = clamp(num(a.N, 14), 0, 200); }
        setWidth(a) { this.s.width = clamp(num(a.N, 80), 10, 100); }
        setFontFamily(a) { this.s.fontFamily = str(a.FONT, ''); }
        setButtonText(a) {
            this.s.okText = str(a.OK, '确定');
            this.s.noText = str(a.NO, '拒绝');
            this.s.closeText = str(a.CLOSE, '关闭');
        }
        setButtonColor(a) {
            this.s.primaryColor = str(a.C1, '#4c97ff');
            this.s.secondaryColor = str(a.C2, '#8b8ba7');
        }
        setInputHint(a) {
            this.s.placeholder = str(a.PH, '');
            this.s.defaultInput = str(a.DEF, '');
        }

        /* ============================== 读取类 ============================== */

        getResult() { return this.result || ''; }
        getInput() { return this.inputValue || ''; }
        isShowing() { return !!this.isShowing; }
        getElapsed() {
            if (!this.isShowing) return 0;
            return Math.round((performance.now() - this.shownAt) / 10) / 100;
        }
        getLastDuration() { return Math.round(this.lastDuration * 100) / 100; }
        getHoldLeft() { return Math.max(0, Math.round(this.holdLeft * 10) / 10); }
        isInputEmpty() { return !this.inputValue; }

        /* ============================== 内部实现 ============================== */

        /** 找到舞台画布的父容器，把公告栏插入其中 */
        _host() {
            try {
                const vm = Scratch.vm;
                const canvas = vm && vm.runtime && vm.runtime.renderer && vm.runtime.renderer.canvas;
                if (canvas && canvas.parentElement) return canvas.parentElement;
            } catch (e) { /* ignore */ }
            return document.body;
        }

        _bindStopEvent() {
            if (this._boundStop) return;
            try {
                const runtime = Scratch.vm && Scratch.vm.runtime;
                if (runtime && typeof runtime.on === 'function') {
                    const handler = () => {
                        if (this.el) {
                            this.result = '关闭';
                            this.lastDuration = (performance.now() - this.shownAt) / 1000;
                            this._destroy();
                        }
                    };
                    runtime.on('PROJECT_STOP_ALL', handler);
                    runtime.on('PROJECT_RUN_STOP', handler);
                    this._boundStop = true;
                }
            } catch (e) { /* ignore */ }
        }

        _open(opts) {
            this._bindStopEvent();
            // 已有公告先关掉
            if (this.el) {
                this.result = '关闭';
                this.lastDuration = (performance.now() - this.shownAt) / 1000;
                this._destroy();
            }

            injectCSS();

            const s = this.s;
            let style = STYLE_LIST.indexOf(opts.style) >= 0 ? opts.style : 'close';
            let hold = typeof opts.hold === 'number' ? Math.max(0, opts.hold) : Math.max(0, s.holdSeconds);
            // 纯提示样式必须有一个显示时长，否则默认 2 秒
            if (style === 'toast' && hold <= 0) hold = 2;

            const host = this._host();
            if (!host) return Promise.resolve();
            try {
                if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
            } catch (e) { /* ignore */ }

            /* ---------- 结构 ---------- */
            const layer = document.createElement('div');
            layer.className = 'tw-bb-layer';
            layer.style.alignItems = ALIGN_MAP[s.align] || 'center';

            const mask = document.createElement('div');
            mask.className = 'tw-bb-mask';
            mask.style.background = toRgba(s.maskColor, s.maskOpacity / 100);
            layer.appendChild(mask);

            const panel = document.createElement('div');
            panel.className = 'tw-bb-panel tw-bb-in-' + s.animation;
            panel.style.background = toRgba(s.bgColor, s.bgOpacity / 100);
            panel.style.color = s.fontColor;
            panel.style.fontSize = s.fontSize + 'px';
            panel.style.fontFamily = s.fontFamily ||
                '"PingFang SC","Microsoft YaHei","Hiragino Sans GB",system-ui,-apple-system,sans-serif';
            panel.style.borderRadius = s.radius + 'px';
            panel.style.maxWidth = s.width + '%';
            panel.style.transitionDuration = s.animDuration + 'ms';
            if (s.animation === 'pop') {
                panel.style.transitionTimingFunction = 'cubic-bezier(.2,1.5,.4,1)';
            }
            const blur = s.blur > 0 ? 'blur(' + s.blur + 'px)' : 'none';
            panel.style.backdropFilter = blur;
            panel.style.webkitBackdropFilter = blur;
            layer.appendChild(panel);

            /* ---------- 标题 ---------- */
            const title = String(opts.title || '');
            if (title !== '') {
                const t = document.createElement('div');
                t.className = 'tw-bb-title';
                t.textContent = title;
                t.style.color = s.titleColor;
                t.style.fontSize = s.titleFontSize + 'px';
                panel.appendChild(t);
            }

            /* ---------- 正文（自动换行） ---------- */
            const body = document.createElement('div');
            body.className = 'tw-bb-body';
            body.textContent = wrapText(opts.content, s.charsPerLine);
            panel.appendChild(body);

            /* ---------- 输入框 ---------- */
            let input = null;
            if (style === 'input' || style === 'inputConfirm') {
                input = document.createElement('input');
                input.className = 'tw-bb-input';
                input.type = 'text';
                input.placeholder = s.placeholder;
                input.value = s.defaultInput;
                input.style.color = s.fontColor;
                panel.appendChild(input);
            }
            /* 纯提示样式：正文即提示，不加按钮 */
            if (style === 'toast' && title === '') {
                style = 'toast';
            }

            /* ---------- 按钮 ---------- */
            const row = document.createElement('div');
            row.className = 'tw-bb-row';
            const buttons = [];
            const needButtons = style !== 'toast';
            if (needButtons) {
                const mk = (text, primary, reason) => {
                    const b = document.createElement('button');
                    b.className = 'tw-bb-btn';
                    b.textContent = text;
                    b.dataset.text = text;
                    b.style.background = primary ? s.primaryColor : s.secondaryColor;
                    b.addEventListener('click', () => this._finish(reason));
                    row.appendChild(b);
                    buttons.push(b);
                    return b;
                };
                if (style === 'close') {
                    if (s.showClose) mk(s.closeText, false, '关闭');
                } else if (style === 'confirm') {
                    mk(s.okText, true, '确定');
                    mk(s.noText, false, '拒绝');
                    if (s.showClose) mk(s.closeText, false, '关闭');
                } else if (style === 'input') {
                    mk(s.submitText, true, '提交');
                    if (s.showClose) mk(s.closeText, false, '关闭');
                } else if (style === 'inputConfirm') {
                    mk(s.okText, true, '确定');
                    mk(s.noText, false, '拒绝');
                    if (s.showClose) mk(s.closeText, false, '关闭');
                }
                if (row.children.length > 0) panel.appendChild(row);
            }

            /* ---------- 右上角 X ---------- */
            let xBtn = null;
            if (s.showClose && style !== 'toast' && style !== 'close' && style !== 'confirm') {
                xBtn = document.createElement('button');
                xBtn.className = 'tw-bb-x';
                xBtn.textContent = '×';
                xBtn.title = s.closeText;
                xBtn.style.color = s.fontColor;
                xBtn.addEventListener('click', () => this._finish('关闭'));
                panel.appendChild(xBtn);
            }

            /* ---------- 遮罩点击 ---------- */
            mask.addEventListener('click', () => {
                if (s.maskClick && this.holdLeft <= 0) this._finish('关闭');
            });

            host.appendChild(layer);

            // 记录状态
            this.el = layer;
            this.panel = panel;
            this.input = input;
            this.isShowing = true;
            this.shownAt = performance.now();
            this.result = '';
            this.inputValue = '';

            /* ---------- 触发入场动画 ---------- */
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    panel.classList.remove('tw-bb-in-' + s.animation);
                });
            });
            if (input) {
                setTimeout(() => { try { input.focus(); } catch (e) { /* ignore */ } }, s.animDuration);
            }

            /* ---------- 强制观看倒计时 ---------- */
            this.holdLeft = hold;
            if (hold > 0) {
                const lockTargets = buttons.concat(xBtn ? [xBtn] : []);
                const paint = () => {
                    const n = Math.max(0, Math.ceil(this.holdLeft - 0.0001));
                    lockTargets.forEach(b => {
                        b.disabled = true;
                        if (b !== xBtn) b.textContent = b.dataset.text + '（' + n + '）';
                    });
                };
                paint();
                this._timer = setInterval(() => {
                    this.holdLeft -= 0.1;
                    if (this.holdLeft <= 0) {
                        this.holdLeft = 0;
                        clearInterval(this._timer);
                        this._timer = null;
                        lockTargets.forEach(b => {
                            b.disabled = false;
                            if (b !== xBtn) b.textContent = b.dataset.text;
                        });
                        if (style === 'toast') this._finish('自动关闭');
                    } else {
                        paint();
                    }
                }, 100);
            } else if (style === 'toast') {
                this._toastTimer = setTimeout(() => this._finish('自动关闭'), 1200);
            }

            /* ---------- 键盘：回车提交 / Esc 关闭 ---------- */
            this._keyHandler = (e) => {
                if (!this.el) return;
                if (e.key === 'Enter' && this.holdLeft <= 0) {
                    const primary = row.querySelector('.tw-bb-btn');
                    if (primary && !primary.disabled) { e.preventDefault(); this._finish(this._primaryReason(style)); }
                } else if (e.key === 'Escape') {
                    if (style !== 'toast' && (s.maskClick || s.showClose)) {
                        if (this.holdLeft <= 0) { e.preventDefault(); this._finish('关闭'); }
                    }
                }
            };
            document.addEventListener('keydown', this._keyHandler);

            /* ---------- 阻塞等待用户操作 ---------- */
            return new Promise(resolve => {
                this._resolve = resolve;
            });
        }

        _primaryReason(style) {
            if (style === 'input') return '提交';
            if (style === 'inputConfirm') return '确定';
            if (style === 'confirm') return '确定';
            return '关闭';
        }

        _finish(reason) {
            if (!this.el) return;
            this.result = reason;
            if (this.input) this.inputValue = this.input.value;
            this.lastDuration = (performance.now() - this.shownAt) / 1000;
            this._destroy();
        }

        _destroy() {
            const el = this.el;
            this.el = null;
            this.panel = null;
            this.input = null;
            this.isShowing = false;
            this.holdLeft = 0;

            if (this._timer) { clearInterval(this._timer); this._timer = null; }
            if (this._toastTimer) { clearTimeout(this._toastTimer); this._toastTimer = null; }
            if (this._keyHandler) {
                document.removeEventListener('keydown', this._keyHandler);
                this._keyHandler = null;
            }
            if (el) {
                const p = el.querySelector('.tw-bb-panel');
                if (p) p.classList.add('tw-bb-out');
                setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
            }
            const r = this._resolve;
            this._resolve = null;
            if (r) r();
        }
    }

    Scratch.extensions.register(new BulletinBoard());
})(Scratch);
