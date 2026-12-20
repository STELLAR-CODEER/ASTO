// Name: ST 输入框(精简版)
// ID: sttextboxlite
// Description: 在舞台上创建并管理多个输入框，支持类型与基础输入限制，实时获取输入文本。无秘钥，开箱即用。
// By: 金安
// License: MIT

(function (Scratch) {
    'use strict';

    // 本扩展需要在非沙盒模式下运行（要直接操作 DOM 并在舞台上覆盖输入框）
    if (!Scratch.extensions.unsandboxed) {
        throw new Error('「ST 输入框(精简版)」必须在非沙盒模式下运行');
    }

    // ---------- 内部状态 ----------
    var inputs = Object.create(null); // id -> 实例对象
    var orderedIds = [];              // 保持创建顺序
    var layer = null;                 // 覆盖层容器

    function ensureLayer() {
        if (layer && layer.isConnected) return layer;
        layer = document.createElement('div');
        layer.id = 'st-textbox-lite-layer';
        layer.style.position = 'absolute';
        layer.style.left = '0';
        layer.style.top = '0';
        layer.style.width = '100%';
        layer.style.height = '100%';
        layer.style.pointerEvents = 'none';
        layer.style.zIndex = '9999';
        var stage = document.querySelector('.stage_canvas_wrapper') ||
                    document.querySelector('.stage_canvas') ||
                    document.querySelector('.stage');
        if (stage) {
            if (stage.parentNode) stage.parentNode.appendChild(layer);
        } else {
            document.body.appendChild(layer);
        }
        return layer;
    }

    function getStageRect() {
        var stage = document.querySelector('.stage_canvas_wrapper') ||
                    document.querySelector('.stage_canvas') ||
                    document.querySelector('.stage');
        if (stage) return stage.getBoundingClientRect();
        return { left: 0, top: 0, width: 480, height: 360 };
    }

    // 舞台坐标（原点在中心，x 右正、y 上正）转成相对舞台元素的像素坐标
    function scratchToLocal(stage, x, y) {
        return {
            px: stage.width / 2 + x,
            py: stage.height / 2 - y
        };
    }

    var lastEventId = '';

    function fireEvent(opcode, id) {
        lastEventId = String(id);
        var payload = { ID: String(id) };
        try {
            Scratch.vm.runtime.startHats('sttextboxlite_' + opcode, payload);
        } catch (e) {
            // 忽略
        }
    }

    function defaultStyle() {
        return {
            width: 160, height: 32, x: 0, y: 0,
            fontSize: 16, textColor: '#222222', bgColor: '#ffffff',
            borderColor: '#999999', borderWidth: 2, borderRadius: 6,
            placeholder: '请输入...', align: 'left',
            padding: 6, shadow: true
        };
    }

    // ---------- 核心类 ----------
    function createInput(id, type) {
        var st = defaultStyle();
        var wrap = document.createElement('div');
        wrap.className = 'st-textbox-lite-box';
        wrap.style.position = 'absolute';
        wrap.style.pointerEvents = 'auto';
        wrap.style.display = 'none';

        var el;
        var t = String(type || 'text').toLowerCase();
        // 精简版只支持：单行文本 / 密码 / 数字 / 邮箱 / 电话
        el = document.createElement('input');
        if (t === 'password') el.type = 'password';
        else if (t === 'number') el.type = 'number';
        else if (t === 'email') el.type = 'email';
        else if (t === 'tel' || t === 'phone') el.type = 'tel';
        else el.type = 'text';

        el.className = 'st-textbox-lite-el';
        el.style.boxSizing = 'border-box';
        el.style.width = '100%';
        el.style.height = '100%';
        el.style.margin = '0';
        el.style.outline = 'none';
        el.placeholder = st.placeholder;

        wrap.appendChild(el);
        ensureLayer().appendChild(wrap);

        var inst = {
            id: String(id),
            type: el.type,
            el: el, wrap: wrap, style: st,
            visible: false,
            maxLength: Infinity,
            minNumber: null,
            maxNumber: null,
            readonly: false
        };

        applyStyle(inst);
        bindEvents(inst);
        return inst;
    }

    function applyStyle(inst) {
        var el = inst.el, w = inst.wrap, s = inst.style;
        w.style.left = s.x + 'px';
        w.style.top = s.y + 'px';
        w.style.width = s.width + 'px';
        w.style.height = s.height + 'px';
        el.style.fontSize = s.fontSize + 'px';
        el.style.color = s.textColor;
        el.style.backgroundColor = s.bgColor;
        el.style.border = s.borderWidth + 'px solid ' + s.borderColor;
        el.style.borderRadius = s.borderRadius + 'px';
        el.style.textAlign = s.align;
        el.style.padding = s.padding + 'px';
        el.placeholder = s.placeholder;
        el.readOnly = !!inst.readonly;
        el.style.boxShadow = s.shadow ? '0 2px 6px rgba(0,0,0,0.25)' : 'none';
    }

    function bindEvents(inst) {
        var el = inst.el;

        el.addEventListener('input', function () {
            enforceLimits(inst);
            fireEvent('whenInput', inst.id);
        });

        el.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                fireEvent('whenEnter', inst.id);
            }
        });

        el.addEventListener('focus', function () {
            fireEvent('whenFocus', inst.id);
        });

        el.addEventListener('blur', function () {
            fireEvent('whenBlur', inst.id);
        });
    }

    // 输入过滤与限制
    function enforceLimits(inst) {
        var el = inst.el;
        var v = el.value;

        // 最大长度
        var max = inst.maxLength;
        if (typeof max === 'number' && isFinite(max) && v.length > max) {
            v = v.slice(0, max);
            el.value = v;
        }

        // 数字类型：范围限制
        if (inst.type === 'number' && v !== '' && v !== '-') {
            var n = parseFloat(v);
            if (!isNaN(n)) {
                var changed = false;
                if (inst.minNumber !== null && n < inst.minNumber) { n = inst.minNumber; changed = true; }
                if (inst.maxNumber !== null && n > inst.maxNumber) { n = inst.maxNumber; changed = true; }
                if (changed) {
                    el.value = String(n);
                    v = el.value;
                }
            }
        }
    }

    function setVisible(inst, vis) {
        inst.visible = !!vis;
        inst.wrap.style.display = inst.visible ? 'block' : 'none';
    }

    function removeInput(inst) {
        if (!inst) return;
        if (inst.wrap && inst.wrap.parentNode) inst.wrap.parentNode.removeChild(inst.wrap);
        delete inputs[inst.id];
        var i = orderedIds.indexOf(inst.id);
        if (i !== -1) orderedIds.splice(i, 1);
    }

    function getInst(id) {
        if (id === undefined || id === null || id === '') return null;
        return inputs[String(id)] || null;
    }

    function castNum(v) {
        var n = parseFloat(v);
        return isNaN(n) ? 0 : n;
    }

    // ---------- 扩展定义 ----------
    var INPUT_TYPES = ['单行文本', '密码', '数字', '邮箱', '电话'];
    var BOOL_STATES = ['设为只读', '取消只读'];

    var blocks = [
        // ===== 创建与管理 =====
        {
            opcode: 'createInput',
            blockType: Scratch.BlockType.COMMAND,
            text: '新建输入框 编号 [ID] 类型 [TYPE]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                TYPE: { type: Scratch.ArgumentType.STRING, menu: 'inputType' }
            }
        },
        {
            opcode: 'removeInput',
            blockType: Scratch.BlockType.COMMAND,
            text: '删除输入框 编号 [ID]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },
        {
            opcode: 'removeAllInputs',
            blockType: Scratch.BlockType.COMMAND,
            text: '删除全部输入框'
        },
        {
            opcode: 'showInput',
            blockType: Scratch.BlockType.COMMAND,
            text: '显示输入框 编号 [ID]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },
        {
            opcode: 'hideInput',
            blockType: Scratch.BlockType.COMMAND,
            text: '隐藏输入框 编号 [ID]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },
        {
            opcode: 'focusInput',
            blockType: Scratch.BlockType.COMMAND,
            text: '让输入框 编号 [ID] 获得焦点',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },

        // ===== 输入限制 =====
        {
            opcode: 'setMaxLength',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 最大长度设为 [LEN]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                LEN: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 }
            }
        },
        {
            opcode: 'setNumberRange',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 数字范围 [MIN] 到 [MAX]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                MIN: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 },
                MAX: { type: Scratch.ArgumentType.NUMBER, defaultValue: 100 }
            }
        },
        {
            opcode: 'setReadonly',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] [READONLY]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                READONLY: { type: Scratch.ArgumentType.STRING, menu: 'boolState' }
            }
        },

        // ===== 获取文本 =====
        {
            opcode: 'getContent',
            blockType: Scratch.BlockType.REPORTER,
            text: '输入框 编号 [ID] 的内容',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            },
            disableMonitor: false
        },
        {
            opcode: 'appendText',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 末尾添加 [TEXT]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                TEXT: { type: Scratch.ArgumentType.STRING, defaultValue: 'hello' }
            }
        },
        {
            opcode: 'clearInput',
            blockType: Scratch.BlockType.COMMAND,
            text: '清空输入框 编号 [ID]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },
        {
            opcode: 'setPlaceholder',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 提示文字设为 [TEXT]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                TEXT: { type: Scratch.ArgumentType.STRING, defaultValue: '请输入...' }
            }
        },
        {
            opcode: 'isInputEmpty',
            blockType: Scratch.BlockType.BOOLEAN,
            text: '输入框 编号 [ID] 为空？',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },
        {
            opcode: 'getInputLength',
            blockType: Scratch.BlockType.REPORTER,
            text: '输入框 编号 [ID] 字数',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },

        // ===== 位置与外观 =====
        {
            opcode: 'moveInput',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 移到 x:[X] y:[Y]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                X: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 },
                Y: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 }
            }
        },
        {
            opcode: 'setInputSize',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 宽度 [W] 高度 [H]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                W: { type: Scratch.ArgumentType.NUMBER, defaultValue: 160 },
                H: { type: Scratch.ArgumentType.NUMBER, defaultValue: 32 }
            }
        },
        {
            opcode: 'setInputFont',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 字号 [SIZE]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                SIZE: { type: Scratch.ArgumentType.NUMBER, defaultValue: 16 }
            }
        },
        {
            opcode: 'setInputColor',
            blockType: Scratch.BlockType.COMMAND,
            text: '输入框 编号 [ID] 文字颜色 [TEXTCOLOR] 背景颜色 [BGCOLOR]',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' },
                TEXTCOLOR: { type: Scratch.ArgumentType.COLOR, defaultValue: '#222222' },
                BGCOLOR: { type: Scratch.ArgumentType.COLOR, defaultValue: '#ffffff' }
            }
        },

        // ===== 事件帽子 =====
        {
            opcode: 'whenInputChange',
            blockType: Scratch.BlockType.HAT,
            text: '当输入框 编号 [ID] 内容改变',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },
        {
            opcode: 'whenInputEnter',
            blockType: Scratch.BlockType.HAT,
            text: '当输入框 编号 [ID] 按下回车',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        },
        {
            opcode: 'getLastEventId',
            blockType: Scratch.BlockType.REPORTER,
            text: '触发事件的输入框编号',
            disableMonitor: false
        },

        // ===== 遍历 =====
        {
            opcode: 'getInputCount',
            blockType: Scratch.BlockType.REPORTER,
            text: '输入框总数',
            disableMonitor: false
        },
        {
            opcode: 'getAllInputIds',
            blockType: Scratch.BlockType.REPORTER,
            text: '全部输入框编号列表',
            disableMonitor: false
        },
        {
            opcode: 'inputExists',
            blockType: Scratch.BlockType.BOOLEAN,
            text: '输入框 编号 [ID] 是否存在',
            arguments: {
                ID: { type: Scratch.ArgumentType.STRING, defaultValue: '1' }
            }
        }
    ];

    var menus = {
        inputType: {
            acceptReporters: false,
            items: INPUT_TYPES
        },
        boolState: {
            acceptReporters: false,
            items: BOOL_STATES
        }
    };

    // ---------- 扩展实现 ----------
    var STTextboxLite = {
        getInfo: function () {
            return {
                id: 'sttextboxlite_textbox2',
                name: 'ST 输入框(精简版)',
                menuIconURI: '',
                blockIconURI: '',
                color1: '#4C97FF',
                color2: '#3B7DCC',
                color3: '#2A5FA8',
                blocks: blocks,
                menus: menus
            };
        },

        // 创建
        createInput: function (id, type) {
            var sid = String(id);
            if (!sid) return;
            if (inputs[sid]) removeInput(inputs[sid]);
            var inst = createInput(sid, type);
            inputs[sid] = inst;
            if (orderedIds.indexOf(sid) === -1) orderedIds.push(sid);
            setVisible(inst, true);
        },

        removeInput: function (id) { removeInput(getInst(id)); },

        removeAllInputs: function () {
            var ids = orderedIds.slice();
            for (var i = 0; i < ids.length; i++) removeInput(inputs[ids[i]]);
        },

        showInput: function (id) {
            var inst = getInst(id);
            if (inst) setVisible(inst, true);
        },

        hideInput: function (id) {
            var inst = getInst(id);
            if (inst) setVisible(inst, false);
        },

        focusInput: function (id) {
            var inst = getInst(id);
            if (inst) {
                setVisible(inst, true);
                try { inst.el.focus(); } catch (e) {}
            }
        },

        // 输入限制
        setMaxLength: function (id, len) {
            var inst = getInst(id);
            if (!inst) return;
            var n = castNum(len);
            inst.maxLength = isFinite(n) && n > 0 ? Math.floor(n) : Infinity;
            enforceLimits(inst);
        },

        setNumberRange: function (id, min, max) {
            var inst = getInst(id);
            if (!inst) return;
            inst.minNumber = castNum(min);
            inst.maxNumber = castNum(max);
            enforceLimits(inst);
        },

        setReadonly: function (id, state) {
            var inst = getInst(id);
            if (!inst) return;
            var s = String(state);
            inst.readonly = (s === '设为只读' || s === 'true' || s === '是');
            applyStyle(inst);
        },

        // 获取文本
        getContent: function (id) {
            var inst = getInst(id);
            if (!inst) return '';
            return inst.el.value;
        },

        appendText: function (id, text) {
            var inst = getInst(id);
            if (!inst) return;
            inst.el.value = inst.el.value + String(text);
            enforceLimits(inst);
        },

        clearInput: function (id) {
            var inst = getInst(id);
            if (!inst) return;
            inst.el.value = '';
        },

        setPlaceholder: function (id, text) {
            var inst = getInst(id);
            if (!inst) return;
            inst.style.placeholder = String(text);
            applyStyle(inst);
        },

        isInputEmpty: function (id) {
            var inst = getInst(id);
            if (!inst) return true;
            return inst.el.value.length === 0;
        },

        getInputLength: function (id) {
            var inst = getInst(id);
            if (!inst) return 0;
            return inst.el.value.length;
        },

        // 位置与外观
        moveInput: function (id, x, y) {
            var inst = getInst(id);
            if (!inst) return;
            var stage = getStageRect();
            var local = scratchToLocal(stage, castNum(x), castNum(y));
            inst.style.x = local.px;
            inst.style.y = local.py;
            applyStyle(inst);
        },

        setInputSize: function (id, w, h) {
            var inst = getInst(id);
            if (!inst) return;
            inst.style.width = Math.max(10, castNum(w));
            inst.style.height = Math.max(10, castNum(h));
            applyStyle(inst);
        },

        setInputFont: function (id, size) {
            var inst = getInst(id);
            if (!inst) return;
            var s = castNum(size);
            inst.style.fontSize = s > 0 ? s : 16;
            applyStyle(inst);
        },

        setInputColor: function (id, textColor, bgColor) {
            var inst = getInst(id);
            if (!inst) return;
            if (textColor) inst.style.textColor = String(textColor);
            if (bgColor) inst.style.bgColor = String(bgColor);
            applyStyle(inst);
        },

        // 事件帽子
        whenInputChange: function (args) {
            if (!args || !args.ID) return false;
            return String(args.ID) === lastEventId;
        },

        whenInputEnter: function (args) {
            if (!args || !args.ID) return false;
            return String(args.ID) === lastEventId;
        },

        getLastEventId: function () { return lastEventId || ''; },

        // 遍历
        getInputCount: function () { return String(orderedIds.length); },
        getAllInputIds: function () { return orderedIds.join(', '); },
        inputExists: function (id) { return getInst(id) !== null; }
    };

    Scratch.extensions.register(STTextboxLite);
})(Scratch);
