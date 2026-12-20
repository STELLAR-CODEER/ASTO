/**
 * ============================================================
 *  ST工作室：文字官 v2.0.0
 *  TurboWarp 自定义扩展（需无沙盒模式：Shift + 通过文件加载）
 * ------------------------------------------------------------
 *  在 Scratch 舞台之上叠加一层「富文本图层」：
 *    · 渐变文字、描边、阴影、发光
 *    · 18 种背景材质（毛玻璃 / 液态玻璃 / 霓虹 / 金属 …）
 *    · 完整排版控制（字体 / 行高 / 字距 / 对齐 / 换行 / 锚点）
 *    · 变换（旋转 / 缩放 / 透明度 / 层级）与角色跟随
 *    · 动画（淡入淡出 / 滑入 / 打字机 / 弹出 / 抖动 / 脉动 / 浮动 / 闪烁）
 *    · 查询积木与配置导入导出
 *  兼容 v1：原有 9 个积木的 opcode 与参数名完全保留，旧工程不会失效。
 * =============================================================
 */
(function (Scratch) {
  'use strict';

  var BlockType = Scratch.BlockType || {
    COMMAND: 'command', REPORTER: 'reporter', BOOLEAN: 'boolean',
    HAT: 'hat', BUTTON: 'button', CONDITIONAL: 'conditional'
  };
  var ArgumentType = Scratch.ArgumentType || {
    STRING: 'string', NUMBER: 'number', BOOLEAN: 'boolean', COLOR: 'color',
    MATRIX: 'matrix', NOTE: 'note', ANGLE: 'angle', IMAGE: 'image'
  };

  /* ================= 渐变色（v1 原有，保持不变） ================= */
  var GRADIENT_STYLES = {
    'gradient-rainbow': 'linear-gradient(90deg, red, orange, yellow, green, blue, indigo, violet)',
    'gradient-fire': 'linear-gradient(45deg, #ff4e50, #f9d423)',
    'gradient-ocean': 'linear-gradient(135deg, #00b4db, #0083b0)',
    'gradient-sunset': 'linear-gradient(135deg, #f6d365 0%, #fda085 100%)',
    'gradient-forest': 'linear-gradient(135deg, #134e5e, #71b280)'
  };

  /* ================= 背景材质 ================= */
  var MATERIALS = {
    '纯色': null,
    '液态玻璃': { bg: 'rgba(255,255,255,0.15)', blur: 'blur(35px) saturate(180%)', border: '1px solid rgba(255,255,255,0.5)', shadow: '0 8px 32px rgba(0,0,0,0.15)' },
    '毛玻璃': { bg: 'rgba(255,255,255,0.10)', blur: 'blur(15px)', border: '1px solid rgba(255,255,255,0.25)', shadow: '' },
    '亚克力': { bg: 'rgba(240,240,240,0.25)', blur: 'blur(25px) saturate(120%)', border: '1px solid rgba(255,255,255,0.3)', shadow: '' },
    '磨砂黑': { bg: 'rgba(20,20,20,0.90)', blur: 'blur(6px)', border: '1px solid rgba(255,255,255,0.10)', shadow: '' },
    '极光玻璃': { bg: 'linear-gradient(135deg, rgba(255,255,255,0.2), rgba(173,216,230,0.3), rgba(144,238,144,0.2))', blur: 'blur(30px) saturate(200%) hue-rotate(20deg)', border: '1px solid rgba(255,255,255,0.6)', shadow: '0 8px 32px rgba(0,0,0,0.2)' },
    '半透蓝': { bg: 'rgba(30,144,255,0.30)', blur: 'blur(20px)', border: '1px solid rgba(255,255,255,0.4)', shadow: '' },
    '深色玻璃': { bg: 'rgba(0,0,0,0.35)', blur: 'blur(30px) saturate(150%)', border: '1px solid rgba(255,255,255,0.2)', shadow: '' },
    '磨砂白': { bg: 'rgba(255,255,255,0.55)', blur: 'blur(18px) saturate(110%)', border: '1px solid rgba(255,255,255,0.7)', shadow: '0 4px 16px rgba(0,0,0,0.08)' },
    '霓虹边框': { bg: 'rgba(10,10,20,0.60)', blur: 'blur(10px)', border: '2px solid #00e5ff', shadow: '0 0 12px #00e5ff, inset 0 0 12px rgba(0,229,255,0.35)' },
    '纸张': { bg: '#fdfcf5', blur: '', border: '1px solid #d8d2bd', shadow: '2px 3px 6px rgba(0,0,0,0.12)' },
    '金属拉丝': { bg: 'linear-gradient(180deg,#e6e9ef,#b9bfc9 45%,#eef1f6)', blur: '', border: '1px solid #9aa0ab', shadow: 'inset 0 1px 0 rgba(255,255,255,0.8)' },
    '彩虹玻璃': { bg: 'linear-gradient(90deg, rgba(255,0,0,0.25), rgba(255,165,0,0.25), rgba(255,255,0,0.25), rgba(0,255,0,0.25), rgba(0,255,255,0.25), rgba(0,0,255,0.25), rgba(128,0,255,0.25))', blur: 'blur(22px) saturate(180%)', border: '1px solid rgba(255,255,255,0.6)', shadow: '0 6px 24px rgba(0,0,0,0.18)' },
    '深海玻璃': { bg: 'rgba(4,30,66,0.55)', blur: 'blur(26px) saturate(140%)', border: '1px solid rgba(120,200,255,0.35)', shadow: '0 8px 28px rgba(0,20,50,0.35)' },
    '薄荷玻璃': { bg: 'rgba(180,255,225,0.28)', blur: 'blur(20px) saturate(130%)', border: '1px solid rgba(255,255,255,0.55)', shadow: '0 6px 20px rgba(0,80,60,0.15)' },
    '玫瑰玻璃': { bg: 'rgba(255,190,205,0.30)', blur: 'blur(20px) saturate(140%)', border: '1px solid rgba(255,255,255,0.55)', shadow: '0 6px 20px rgba(120,0,40,0.15)' },
    '暗夜玻璃': { bg: 'rgba(8,8,12,0.72)', blur: 'blur(24px) saturate(120%)', border: '1px solid rgba(255,255,255,0.14)', shadow: '0 10px 30px rgba(0,0,0,0.45)' }
  };

  /* ================= 字体 ================= */
  var FONTS = [
    { text: '默认', value: '' },
    { text: '微软雅黑', value: 'Microsoft YaHei, 微软雅黑' },
    { text: '黑体', value: 'SimHei, 黑体' },
    { text: '宋体', value: 'SimSun, 宋体' },
    { text: '楷体', value: 'KaiTi, 楷体' },
    { text: '仿宋', value: 'FangSong, 仿宋' },
    { text: '等线', value: 'DengXian, 等线' },
    { text: 'Arial', value: 'Arial' },
    { text: 'Verdana', value: 'Verdana' },
    { text: 'Times New Roman', value: 'Times New Roman' },
    { text: 'Courier New', value: 'Courier New' },
    { text: 'Georgia', value: 'Georgia' },
    { text: 'Impact', value: 'Impact' },
    { text: 'Comic Sans MS', value: 'Comic Sans MS' },
    { text: 'Trebuchet MS', value: 'Trebuchet MS' },
    { text: '等宽字体', value: 'monospace' }
  ];

  var ANCHORS = ['中心', '左上', '上中', '右上', '左中', '右中', '左下', '下中', '右下'];
  var DIRS = ['上', '下', '左', '右'];

  /* ================= 构造 ================= */
  var TextManager = function (runtime) {
    this.runtime = runtime || null;
    this.root = null;
    this.tags = {};          // name -> tag
    this.order = [];         // 名字创建顺序
    this.globalFont = '';
    this.globalScale = 1;
    this.animPaused = false;
    this._loopId = null;
    this._frame = 0;
    this._typing = {};       // name -> timer
  };

  TextManager.prototype.getInfo = function () {
    return {
      id: 'stTextManager_textmgr2',
      name: 'ST工作室：文字官 v2.0.0',
      color1: '#FFB04A',
      color2: '#F57C00',
      color3: '#C25E00',
      blockIconURI: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj4KICA8cmVjdCB4PSIzIiB5PSI3IiB3aWR0aD0iMzQiIGhlaWdodD0iMjYiIHJ4PSI1IiBmaWxsPSIjRjU3QzAwIi8+CiAgPHJlY3QgeD0iNiIgeT0iMTAiIHdpZHRoPSIyOCIgaGVpZ2h0PSIyMCIgcng9IjMiIGZpbGw9IiNGRkYzRTAiLz4KICA8dGV4dCB4PSIyMCIgeT0iMjUiIGZvbnQtZmFtaWx5PSJzZXJpZiIgZm9udC1zaXplPSIxNSIgZm9udC13ZWlnaHQ9ImJvbGQiIGZpbGw9IiNGNTdDMDAiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkE8L3RleHQ+CiAgPHBhdGggZD0iTTExIDI5IEwyMCAyNSBMMjkgMjkiIHN0cm9rZT0iI0MyNUUwMCIgc3Ryb2tlLXdpZHRoPSIxLjYiIGZpbGw9Im5vbmUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgo8L3N2Zz4K',
      docsURI: 'https://extensions.turbowarp.org/',
      blocks: [
        /* ===== 一、创建与销毁 ===== */
        {
          opcode: 'showText',
          blockType: BlockType.COMMAND,
          text: '显示文字 [NAME] 内容 [TEXT] 在 x:[X] y:[Y]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            TEXT: { type: ArgumentType.STRING, defaultValue: '你好' },
            X: { type: ArgumentType.NUMBER, defaultValue: 0 },
            Y: { type: ArgumentType.NUMBER, defaultValue: 0 }
          }
        },
        {
          opcode: 'createText',
          blockType: BlockType.COMMAND,
          text: '创建文字 [NAME] 内容 [TEXT] 在 x:[X] y:[Y] 大小 [SIZE] 颜色 [COLOR]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标题' },
            TEXT: { type: ArgumentType.STRING, defaultValue: '欢迎光临' },
            X: { type: ArgumentType.NUMBER, defaultValue: 0 },
            Y: { type: ArgumentType.NUMBER, defaultValue: 0 },
            SIZE: { type: ArgumentType.NUMBER, defaultValue: 36 },
            COLOR: { type: ArgumentType.COLOR, defaultValue: '#ffffff' }
          }
        },
        {
          opcode: 'updateText',
          blockType: BlockType.COMMAND,
          text: '更新文字 [NAME] 内容为 [TEXT]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            TEXT: { type: ArgumentType.STRING, defaultValue: '新内容' }
          }
        },
        {
          opcode: 'appendText',
          blockType: BlockType.COMMAND,
          text: '在文字 [NAME] 末尾追加 [TEXT]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            TEXT: { type: ArgumentType.STRING, defaultValue: '！' }
          }
        },
        {
          opcode: 'appendLine',
          blockType: BlockType.COMMAND,
          text: '在文字 [NAME] 末尾换行并追加 [TEXT]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            TEXT: { type: ArgumentType.STRING, defaultValue: '第二行' }
          }
        },
        {
          opcode: 'replaceText',
          blockType: BlockType.COMMAND,
          text: '把文字 [NAME] 中的 [OLD] 全部替换为 [NEW]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            OLD: { type: ArgumentType.STRING, defaultValue: '旧' },
            NEW: { type: ArgumentType.STRING, defaultValue: '新' }
          }
        },
        {
          opcode: 'clearContent',
          blockType: BlockType.COMMAND,
          text: '清空文字 [NAME] 的内容（保留样式）',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'hideText',
          blockType: BlockType.COMMAND,
          text: '隐藏文字 [NAME]',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'showAgain',
          blockType: BlockType.COMMAND,
          text: '显示已隐藏的文字 [NAME]',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'toggleVisible',
          blockType: BlockType.COMMAND,
          text: '切换文字 [NAME] 的显示状态',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'cloneText',
          blockType: BlockType.COMMAND,
          text: '复制文字 [SRC] 为新文字 [NEW]',
          arguments: {
            SRC: { type: ArgumentType.STRING, defaultValue: '标签1' },
            NEW: { type: ArgumentType.STRING, defaultValue: '标签1副本' }
          }
        },
        {
          opcode: 'renameText',
          blockType: BlockType.COMMAND,
          text: '把文字 [OLD] 改名为 [NEW]',
          arguments: {
            OLD: { type: ArgumentType.STRING, defaultValue: '标签1' },
            NEW: { type: ArgumentType.STRING, defaultValue: '新名字' }
          }
        },
        {
          opcode: 'deleteText',
          blockType: BlockType.COMMAND,
          text: '删除文字 [NAME]',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'clearAll',
          blockType: BlockType.COMMAND,
          text: '删除全部文字'
        },

        /* ===== 二、位置与变换 ===== */
        '---',
        {
          opcode: 'setPosition',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 位置为 x:[X] y:[Y]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            X: { type: ArgumentType.NUMBER, defaultValue: 0 },
            Y: { type: ArgumentType.NUMBER, defaultValue: 0 }
          }
        },
        {
          opcode: 'changePos',
          blockType: BlockType.COMMAND,
          text: '把文字 [NAME] 移动 x:[DX] y:[DY]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            DX: { type: ArgumentType.NUMBER, defaultValue: 10 },
            DY: { type: ArgumentType.NUMBER, defaultValue: 0 }
          }
        },
        {
          opcode: 'setAnchor',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 的锚点为 [ANCHOR]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ANCHOR: { type: ArgumentType.STRING, menu: 'anchorMenu', defaultValue: '中心' }
          }
        },
        {
          opcode: 'setRotation',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 旋转 [DEG] 度',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            DEG: { type: ArgumentType.NUMBER, defaultValue: 15 }
          }
        },
        {
          opcode: 'setScale',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 缩放为 [S] 倍',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            S: { type: ArgumentType.NUMBER, defaultValue: 1 }
          }
        },
        {
          opcode: 'setScaleXY',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 横向缩放 [SX] 纵向缩放 [SY]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            SX: { type: ArgumentType.NUMBER, defaultValue: 1 },
            SY: { type: ArgumentType.NUMBER, defaultValue: 1 }
          }
        },
        {
          opcode: 'setOpacity',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 不透明度为 [O] %',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            O: { type: ArgumentType.NUMBER, defaultValue: 100 }
          }
        },
        {
          opcode: 'setLayer',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 的层级为 [Z]（越大越靠前）',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            Z: { type: ArgumentType.NUMBER, defaultValue: 10 }
          }
        },
        {
          opcode: 'followSprite',
          blockType: BlockType.COMMAND,
          text: '让文字 [NAME] 跟随角色 [SPRITE] 偏移 x:[DX] y:[DY]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            SPRITE: { type: ArgumentType.STRING, defaultValue: '角色1' },
            DX: { type: ArgumentType.NUMBER, defaultValue: 0 },
            DY: { type: ArgumentType.NUMBER, defaultValue: 40 }
          }
        },
        {
          opcode: 'stopFollow',
          blockType: BlockType.COMMAND,
          text: '取消文字 [NAME] 的跟随',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },

        /* ===== 三、排版 ===== */
        '---',
        {
          opcode: 'setSize',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 大小为 [SIZE] 像素',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            SIZE: { type: ArgumentType.NUMBER, defaultValue: 24 }
          }
        },
        {
          opcode: 'setFont',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 字体为 [FONT]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            FONT: { type: ArgumentType.STRING, menu: 'fontMenu', defaultValue: '默认' }
          }
        },
        {
          opcode: 'setBold',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 加粗 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' }
          }
        },
        {
          opcode: 'setItalic',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 斜体 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '否' }
          }
        },
        {
          opcode: 'setUnderline',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 下划线 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '否' }
          }
        },
        {
          opcode: 'setStrike',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 删除线 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '否' }
          }
        },
        {
          opcode: 'setAlign',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 对齐方式为 [ALIGN]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ALIGN: { type: ArgumentType.STRING, menu: 'alignMenu', defaultValue: '居中' }
          }
        },
        {
          opcode: 'setLineHeight',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 行高为 [L] 倍',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            L: { type: ArgumentType.NUMBER, defaultValue: 1.5 }
          }
        },
        {
          opcode: 'setLetterSpacing',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 字间距为 [S] 像素',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            S: { type: ArgumentType.NUMBER, defaultValue: 0 }
          }
        },
        {
          opcode: 'setMaxWidth',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 最大宽度为 [W] 像素（0=不限）',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            W: { type: ArgumentType.NUMBER, defaultValue: 0 }
          }
        },
        {
          opcode: 'setWrap',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 自动换行 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' }
          }
        },

        /* ===== 四、颜色与特效 ===== */
        '---',
        {
          opcode: 'setTextColor',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 颜色为 [COLOR]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            COLOR: { type: ArgumentType.STRING, menu: 'colorMenu', defaultValue: '#ffffff' }
          }
        },
        {
          opcode: 'setGradient',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 渐变 从 [C1] 到 [C2] 角度 [DEG]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            C1: { type: ArgumentType.COLOR, defaultValue: '#ff0080' },
            C2: { type: ArgumentType.COLOR, defaultValue: '#7928ca' },
            DEG: { type: ArgumentType.NUMBER, defaultValue: 90 }
          }
        },
        {
          opcode: 'setStroke',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 描边 颜色 [COLOR] 粗细 [W] 像素',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            COLOR: { type: ArgumentType.COLOR, defaultValue: '#000000' },
            W: { type: ArgumentType.NUMBER, defaultValue: 2 }
          }
        },
        {
          opcode: 'setShadow',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 阴影 颜色 [COLOR] 模糊 [B] 偏移 x:[SX] y:[SY]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            COLOR: { type: ArgumentType.COLOR, defaultValue: '#000000' },
            B: { type: ArgumentType.NUMBER, defaultValue: 6 },
            SX: { type: ArgumentType.NUMBER, defaultValue: 2 },
            SY: { type: ArgumentType.NUMBER, defaultValue: 2 }
          }
        },
        {
          opcode: 'setGlow',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 发光 颜色 [COLOR] 强度 [G]（0=关闭）',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            COLOR: { type: ArgumentType.COLOR, defaultValue: '#ffdd00' },
            G: { type: ArgumentType.NUMBER, defaultValue: 12 }
          }
        },
        {
          opcode: 'clearEffects',
          blockType: BlockType.COMMAND,
          text: '清除文字 [NAME] 的描边/阴影/发光',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },

        /* ===== 五、背景 ===== */
        '---',
        {
          opcode: 'setBgColor',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景颜色为 [COLOR]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            COLOR: { type: ArgumentType.STRING, menu: 'colorMenu', defaultValue: '#000000' }
          }
        },
        {
          opcode: 'setBgVisible',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 显示背景 [VISIBLE]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            VISIBLE: { type: ArgumentType.STRING, menu: 'bgVisibleMenu', defaultValue: '有' }
          }
        },
        {
          opcode: 'setBgMaterial',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景材质为 [MATERIAL]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            MATERIAL: { type: ArgumentType.STRING, menu: 'materialMenu', defaultValue: '纯色' }
          }
        },
        {
          opcode: 'setBgGradient',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景渐变 从 [C1] 到 [C2] 角度 [DEG]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            C1: { type: ArgumentType.COLOR, defaultValue: '#ff9a9e' },
            C2: { type: ArgumentType.COLOR, defaultValue: '#a1c4fd' },
            DEG: { type: ArgumentType.NUMBER, defaultValue: 135 }
          }
        },
        {
          opcode: 'setBgPadding',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景内边距 左右 [PX] 上下 [PY]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            PX: { type: ArgumentType.NUMBER, defaultValue: 10 },
            PY: { type: ArgumentType.NUMBER, defaultValue: 6 }
          }
        },
        {
          opcode: 'setBgRadius',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景圆角 [R] 像素',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            R: { type: ArgumentType.NUMBER, defaultValue: 8 }
          }
        },
        {
          opcode: 'setBgBorder',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景边框 颜色 [COLOR] 粗细 [W]（0=无）',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            COLOR: { type: ArgumentType.COLOR, defaultValue: '#ffffff' },
            W: { type: ArgumentType.NUMBER, defaultValue: 0 }
          }
        },
        {
          opcode: 'setBgBlur',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景模糊 [B] 像素（0=不模糊）',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            B: { type: ArgumentType.NUMBER, defaultValue: 0 }
          }
        },
        {
          opcode: 'setBgOpacity',
          blockType: BlockType.COMMAND,
          text: '设置文字 [NAME] 背景不透明度 [O] %',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            O: { type: ArgumentType.NUMBER, defaultValue: 100 }
          }
        },

        /* ===== 六、动画 ===== */
        '---',
        {
          opcode: 'animFadeIn',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 淡入 时长 [MS] 毫秒',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            MS: { type: ArgumentType.NUMBER, defaultValue: 500 }
          }
        },
        {
          opcode: 'animFadeOut',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 淡出 时长 [MS] 毫秒',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            MS: { type: ArgumentType.NUMBER, defaultValue: 500 }
          }
        },
        {
          opcode: 'animSlideIn',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 从 [DIR] 滑入 时长 [MS] 毫秒',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            DIR: { type: ArgumentType.STRING, menu: 'dirMenu', defaultValue: '左' },
            MS: { type: ArgumentType.NUMBER, defaultValue: 400 }
          }
        },
        {
          opcode: 'animTypewriter',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 打字机效果 每字 [MS] 毫秒',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            MS: { type: ArgumentType.NUMBER, defaultValue: 60 }
          }
        },
        {
          opcode: 'animPop',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 弹出效果 时长 [MS] 毫秒',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            MS: { type: ArgumentType.NUMBER, defaultValue: 400 }
          }
        },
        {
          opcode: 'animShake',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 抖动 时长 [MS] 毫秒 强度 [A]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            MS: { type: ArgumentType.NUMBER, defaultValue: 500 },
            A: { type: ArgumentType.NUMBER, defaultValue: 6 }
          }
        },
        {
          opcode: 'animPulse',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 呼吸脉动 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' }
          }
        },
        {
          opcode: 'animFloat',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 上下浮动 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' }
          }
        },
        {
          opcode: 'animBlink',
          blockType: BlockType.COMMAND,
          text: '文字 [NAME] 闪烁 [ON]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '标签1' },
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' }
          }
        },
        {
          opcode: 'stopAnim',
          blockType: BlockType.COMMAND,
          text: '停止文字 [NAME] 的所有动画',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },

        /* ===== 七、查询 ===== */
        '---',
        {
          opcode: 'getContent',
          blockType: BlockType.REPORTER,
          text: '文字 [NAME] 的内容',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'textExists',
          blockType: BlockType.BOOLEAN,
          text: '文字 [NAME] 存在？',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'isVisible',
          blockType: BlockType.BOOLEAN,
          text: '文字 [NAME] 可见？',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'getX',
          blockType: BlockType.REPORTER,
          text: '文字 [NAME] 的 x 坐标',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'getY',
          blockType: BlockType.REPORTER,
          text: '文字 [NAME] 的 y 坐标',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'getWidth',
          blockType: BlockType.REPORTER,
          text: '文字 [NAME] 的宽度（像素）',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'getHeight',
          blockType: BlockType.REPORTER,
          text: '文字 [NAME] 的高度（像素）',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },
        {
          opcode: 'textCount',
          blockType: BlockType.REPORTER,
          text: '文字总数'
        },
        {
          opcode: 'allNames',
          blockType: BlockType.REPORTER,
          text: '全部文字名字 用 [SEP] 连接',
          arguments: { SEP: { type: ArgumentType.STRING, defaultValue: ',' } }
        },
        {
          opcode: 'getStyle',
          blockType: BlockType.REPORTER,
          text: '文字 [NAME] 的样式（JSON）',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '标签1' } }
        },

        /* ===== 八、全局与工具 ===== */
        '---',
        {
          opcode: 'setGlobalFont',
          blockType: BlockType.COMMAND,
          text: '设置全局默认字体 [FONT]',
          arguments: {
            FONT: { type: ArgumentType.STRING, menu: 'fontMenu', defaultValue: '默认' }
          }
        },
        {
          opcode: 'setGlobalScale',
          blockType: BlockType.COMMAND,
          text: '设置全局缩放 [S]（所有文字统一放大）',
          arguments: { S: { type: ArgumentType.NUMBER, defaultValue: 1 } }
        },
        {
          opcode: 'pauseAllAnim',
          blockType: BlockType.COMMAND,
          text: '暂停全部动画 [ON]',
          arguments: {
            ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' }
          }
        },
        {
          opcode: 'exportConfig',
          blockType: BlockType.REPORTER,
          text: '导出全部文字配置为 JSON'
        },
        {
          opcode: 'importConfig',
          blockType: BlockType.COMMAND,
          text: '从 JSON 导入文字配置 [JSON]',
          arguments: { JSON: { type: ArgumentType.STRING, defaultValue: '{}' } }
        },
        {
          opcode: 'printDebug',
          blockType: BlockType.BUTTON,
          text: '🖨 打印文字信息到控制台',
          func: 'printDebugFunc',
          hideFromPalette: true
        }
      ],
      menus: {
        colorMenu: {
          acceptReporters: false,
          items: [
            { text: '白色', value: '#ffffff' },
            { text: '黑色', value: '#000000' },
            { text: '红色', value: '#ff0000' },
            { text: '绿色', value: '#00ff00' },
            { text: '蓝色', value: '#0000ff' },
            { text: '黄色', value: '#ffff00' },
            { text: '青色', value: '#00ffff' },
            { text: '品红', value: '#ff00ff' },
            { text: '橙色', value: '#ffa500' },
            { text: '紫色', value: '#800080' },
            { text: '灰色', value: '#808080' },
            { text: '粉色', value: '#ffc0cb' },
            { text: '棕色', value: '#a52a2a' },
            { text: '金色', value: '#ffd700' },
            { text: '深红', value: '#8b0000' },
            { text: '深绿', value: '#006400' },
            { text: '深蓝', value: '#00008b' },
            { text: '深紫', value: '#4b0082' },
            { text: '浅蓝', value: '#add8e6' },
            { text: '浅绿', value: '#90ee90' },
            { text: '浅粉', value: '#ffb6c1' },
            { text: '浅黄', value: '#ffffe0' },
            { text: '雪白', value: '#fffafa' },
            { text: '象牙', value: '#fffff0' },
            { text: '银白', value: '#c0c0c0' },
            { text: '暗灰', value: '#696969' },
            { text: '海军蓝', value: '#000080' },
            { text: '森林绿', value: '#228b22' },
            { text: '橄榄', value: '#808000' },
            { text: '珊瑚', value: '#ff7f50' },
            { text: '🌈 彩虹渐变', value: 'gradient-rainbow' },
            { text: '🔥 火焰渐变', value: 'gradient-fire' },
            { text: '🌊 海洋渐变', value: 'gradient-ocean' },
            { text: '🌅 夕阳渐变', value: 'gradient-sunset' },
            { text: '🌿 森林渐变', value: 'gradient-forest' }
          ]
        },
        materialMenu: {
          acceptReporters: false,
          items: [
            '纯色', '液态玻璃', '毛玻璃', '亚克力', '磨砂黑', '极光玻璃',
            '半透蓝', '深色玻璃', '磨砂白', '霓虹边框', '纸张', '金属拉丝',
            '彩虹玻璃', '深海玻璃', '薄荷玻璃', '玫瑰玻璃', '暗夜玻璃'
          ]
        },
        fontMenu: { acceptReporters: false, items: FONTS },
        anchorMenu: { acceptReporters: false, items: ANCHORS },
        alignMenu: { acceptReporters: false, items: ['左对齐', '居中', '右对齐', '两端对齐'] },
        dirMenu: { acceptReporters: false, items: DIRS },
        yesNoMenu: { acceptReporters: false, items: ['是', '否'] },
        bgVisibleMenu: { acceptReporters: false, items: ['有', '否'] }
      }
    };
  };

  /* ================= 内部：环境 ================= */

  TextManager.prototype._runtime = function () {
    if (this.runtime) return this.runtime;
    try {
      if (Scratch.vm && Scratch.vm.runtime) return Scratch.vm.runtime;
    } catch (e) { /* ignore */ }
    return null;
  };

  TextManager.prototype._ensureRoot = function () {
    if (!this.root || !this.root.isConnected) {
      this.root = document.createElement('div');
      this.root.id = 'st-text-manager-root';
      this.root.style.position = 'fixed';
      this.root.style.zIndex = '10000';
      this.root.style.pointerEvents = 'none';
      this.root.style.overflow = 'hidden';
      try { document.body.appendChild(this.root); } catch (e) { /* ignore */ }
      this._injectStyles();
      this._updateRootBounds();
      this._startLoop();
    }
    return this.root;
  };

  TextManager.prototype._injectStyles = function () {
    if (document.getElementById('st-text-master-styles')) return;
    var style = document.createElement('style');
    style.id = 'st-text-master-styles';
    style.textContent = [
      '.st-text-grad { -webkit-background-clip: text !important;',
      '  -webkit-text-fill-color: transparent !important;',
      '  background-clip: text !important; color: transparent !important; }',
      '@keyframes st-pop { 0% { transform: scale(0.3); opacity: 0; }',
      '  60% { transform: scale(1.12); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }',
      '@keyframes st-shake { 0%,100% { transform: translateX(0); }',
      '  20% { transform: translateX(calc(-1 * var(--st-amp, 6px))); }',
      '  40% { transform: translateX(var(--st-amp, 6px)); }',
      '  60% { transform: translateX(calc(-0.6 * var(--st-amp, 6px))); }',
      '  80% { transform: translateX(calc(0.6 * var(--st-amp, 6px))); } }',
      '@keyframes st-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.08); } }',
      '@keyframes st-float { 0%,100% { transform: translateY(0); }',
      '  50% { transform: translateY(calc(-1 * var(--st-amp, 8px))); } }',
      '@keyframes st-blink { 0%,100% { opacity: 1; } 50% { opacity: 0.15; } }'
    ].join('\n');
    try { document.head.appendChild(style); } catch (e) { /* ignore */ }
  };

  TextManager.prototype._updateRootBounds = function () {
    if (!this.root) return;
    var rect = { left: 0, top: 0, width: 480, height: 360 };
    try {
      var canvas = document.querySelector('.stage-wrapper canvas') || document.querySelector('canvas');
      if (canvas && canvas.getBoundingClientRect) {
        var r = canvas.getBoundingClientRect();
        if (r && r.width) rect = { left: r.left, top: r.top, width: r.width, height: r.height };
      }
    } catch (e) { /* ignore */ }
    this.stageRect = rect;
    this.stageWidth = rect.width;
    this.stageHeight = rect.height;
    this.logicWidth = 480;
    this.logicHeight = 360;
    var rt = this._runtime();
    if (rt) {
      try {
        var stage = rt.getTargetForStage ? rt.getTargetForStage() : null;
        if (stage && stage.getCostume) {
          var c = stage.getCostume();
          if (c) { this.logicWidth = c.sizeX || 480; this.logicHeight = c.sizeY || 360; }
        }
      } catch (e) { /* ignore */ }
    }
    this.root.style.left = rect.left + 'px';
    this.root.style.top = rect.top + 'px';
    this.root.style.width = rect.width + 'px';
    this.root.style.height = rect.height + 'px';
  };

  TextManager.prototype._scratchToPixel = function (x, y) {
    var lw = this.logicWidth || 480, lh = this.logicHeight || 360;
    var sw = this.stageWidth || 480, sh = this.stageHeight || 360;
    return {
      x: (Number(x) + lw / 2) * (sw / lw),
      y: (lh / 2 - Number(y)) * (sh / lh)
    };
  };

  /* ================= 内部：标签 ================= */

  function num(v, d) { var x = Number(v); return isFinite(x) ? x : d; }
  function str(v) { return (v === null || v === undefined) ? '' : String(v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function yesNo(v) { return str(v) === '是'; }

  function withAlpha(color, pct) {
    var a = clamp(pct / 100, 0, 1);
    if (a >= 1) return color;
    var c = str(color).trim();
    if (/^#[0-9a-fA-F]{6}$/.test(c)) {
      var r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
      return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
    }
    if (/^#[0-9a-fA-F]{3}$/.test(c)) {
      var r2 = parseInt(c[1] + c[1], 16), g2 = parseInt(c[2] + c[2], 16), b2 = parseInt(c[3] + c[3], 16);
      return 'rgba(' + r2 + ',' + g2 + ',' + b2 + ',' + a + ')';
    }
    return c;
  }

  TextManager.prototype._defaults = function (name) {
    return {
      name: name, outer: null, inner: null, span: null,
      x: 0, y: 0, text: '',
      color: '#ffffff', gradient: null,
      size: 24, font: '', bold: false, italic: false, underline: false, strike: false,
      align: '居中', lineHeight: 1.5, letterSpacing: 0, maxWidth: 0, wrap: true,
      bgColor: '#000000', bgGradient: null, material: '纯色', hasBg: true,
      bgPaddingX: 8, bgPaddingY: 4, bgRadius: 8,
      bgBorderColor: '#ffffff', bgBorderWidth: 0, bgBlur: 0, bgOpacity: 100,
      opacity: 100, rotation: 0, scaleX: 1, scaleY: 1, zIndex: 10, anchor: '中心',
      strokeColor: '#000000', strokeWidth: 0,
      shadowColor: '#000000', shadowBlur: 0, shadowX: 0, shadowY: 0,
      glowColor: '#ffdd00', glow: 0,
      visible: true, follow: null
    };
  };

  TextManager.prototype._getOrCreateTag = function (name) {
    name = str(name);
    var t = this.tags[name];
    if (t && t.outer && t.outer.isConnected) return t;
    var root = this._ensureRoot();
    var outer = document.createElement('div');
    outer.className = 'st-text-outer';
    outer.style.position = 'absolute';
    outer.style.pointerEvents = 'none';
    outer.style.display = 'block';

    var inner = document.createElement('div');
    inner.className = 'st-text-inner';
    inner.style.display = 'inline-block';
    inner.style.boxSizing = 'border-box';

    var span = document.createElement('span');
    span.className = 'st-text-span';
    span.style.whiteSpace = 'pre-wrap';
    span.style.wordBreak = 'break-word';
    span.style.display = 'block';

    inner.appendChild(span);
    outer.appendChild(inner);
    root.appendChild(outer);

    var tag = this._defaults(name);
    tag.outer = outer; tag.inner = inner; tag.span = span;
    this.tags[name] = tag;
    if (this.order.indexOf(name) === -1) this.order.push(name);
    return tag;
  };

  TextManager.prototype._tag = function (name) {
    var t = this.tags[str(name)];
    return (t && t.outer) ? t : null;
  };

  var ANCHOR_TRANSLATE = {
    '中心': 'translate(-50%, -50%)',
    '左上': 'translate(0, 0)',
    '上中': 'translate(-50%, 0)',
    '右上': 'translate(-100%, 0)',
    '左中': 'translate(0, -50%)',
    '右中': 'translate(-100%, -50%)',
    '左下': 'translate(0, -100%)',
    '下中': 'translate(-50%, -100%)',
    '右下': 'translate(-100%, -100%)'
  };

  TextManager.prototype._applyTransform = function (tag) {
    if (!tag || !tag.outer) return;
    var pos = this._scratchToPixel(tag.x, tag.y);
    var gs = this.globalScale || 1;
    tag.outer.style.left = pos.x + 'px';
    tag.outer.style.top = pos.y + 'px';
    tag.outer.style.transform = (ANCHOR_TRANSLATE[tag.anchor] || ANCHOR_TRANSLATE['中心']);
    tag.outer.style.zIndex = String(tag.zIndex | 0);
    tag.outer.style.opacity = String(clamp(tag.opacity, 0, 100) / 100);
    tag.outer.style.display = tag.visible ? 'block' : 'none';
    var rot = num(tag.rotation, 0);
    var sx = num(tag.scaleX, 1) * gs, sy = num(tag.scaleY, 1) * gs;
    tag.inner.style.transform = (rot !== 0 || sx !== 1 || sy !== 1)
      ? ('rotate(' + rot + 'deg) scale(' + sx + ',' + sy + ')') : '';
  };

  // 文字层（span）
  TextManager.prototype._applyText = function (tag) {
    if (!tag || !tag.span) return;
    var sp = tag.span;
    var gs = this.globalScale || 1;
    sp.textContent = str(tag.text);

    // 颜色 / 渐变
    if (tag.gradient) {
      sp.style.background = 'linear-gradient(' + num(tag.gradient.deg, 90) + 'deg, ' +
        tag.gradient.c1 + ', ' + tag.gradient.c2 + ')';
      sp.style.webkitBackgroundClip = 'text';
      sp.style.webkitTextFillColor = 'transparent';
      sp.style.backgroundClip = 'text';
      sp.style.color = 'transparent';
      if (sp.classList && sp.classList.add) sp.classList.add('st-text-grad');
    } else if (GRADIENT_STYLES[tag.color]) {
      sp.style.background = GRADIENT_STYLES[tag.color];
      sp.style.webkitBackgroundClip = 'text';
      sp.style.webkitTextFillColor = 'transparent';
      sp.style.backgroundClip = 'text';
      sp.style.color = 'transparent';
      if (sp.classList && sp.classList.add) sp.classList.add('st-text-grad');
    } else {
      sp.style.background = '';
      sp.style.webkitBackgroundClip = '';
      sp.style.webkitTextFillColor = '';
      sp.style.backgroundClip = '';
      sp.style.color = tag.color;
      if (sp.classList && sp.classList.remove) sp.classList.remove('st-text-grad');
    }

    sp.style.fontSize = (num(tag.size, 24) * gs) + 'px';
    sp.style.fontFamily = tag.font || this.globalFont || '';
    sp.style.fontWeight = tag.bold ? 'bold' : 'normal';
    sp.style.fontStyle = tag.italic ? 'italic' : 'normal';
    var deco = [];
    if (tag.underline) deco.push('underline');
    if (tag.strike) deco.push('line-through');
    sp.style.textDecoration = deco.length ? deco.join(' ') : 'none';
    sp.style.textAlign = ({ '左对齐': 'left', '居中': 'center', '右对齐': 'right', '两端对齐': 'justify' })[tag.align] || 'center';
    sp.style.lineHeight = String(num(tag.lineHeight, 1.5));
    sp.style.letterSpacing = (num(tag.letterSpacing, 0) * gs) + 'px';
    sp.style.whiteSpace = tag.wrap ? 'pre-wrap' : 'pre';
    sp.style.wordBreak = tag.wrap ? 'break-word' : 'normal';
    if (num(tag.maxWidth, 0) > 0) sp.style.maxWidth = (num(tag.maxWidth, 0) * gs) + 'px';
    else sp.style.maxWidth = '';

    // 描边
    if (num(tag.strokeWidth, 0) > 0) {
      sp.style.webkitTextStrokeWidth = num(tag.strokeWidth, 0) + 'px';
      sp.style.webkitTextStrokeColor = tag.strokeColor;
    } else {
      sp.style.webkitTextStrokeWidth = '0';
      sp.style.webkitTextStrokeColor = '';
    }

    // 阴影 + 发光
    var shadows = [];
    if (num(tag.shadowBlur, 0) > 0 || num(tag.shadowX, 0) !== 0 || num(tag.shadowY, 0) !== 0) {
      shadows.push(num(tag.shadowX, 0) + 'px ' + num(tag.shadowY, 0) + 'px ' +
        num(tag.shadowBlur, 0) + 'px ' + tag.shadowColor);
    }
    if (num(tag.glow, 0) > 0) {
      var g = num(tag.glow, 0);
      shadows.push('0 0 ' + g + 'px ' + tag.glowColor);
      shadows.push('0 0 ' + (g * 2) + 'px ' + tag.glowColor);
    }
    sp.style.textShadow = shadows.length ? shadows.join(', ') : '';
  };

  // 背景层（inner）
  TextManager.prototype._applyBg = function (tag) {
    if (!tag || !tag.inner) return;
    var box = tag.inner;
    var mat = MATERIALS[tag.material] || null;

    if (!tag.hasBg) {
      box.style.padding = '0';
      box.style.borderRadius = '0';
      box.style.background = '';
      box.style.backgroundColor = 'transparent';
      box.style.backdropFilter = '';
      box.style.webkitBackdropFilter = '';
      box.style.border = '';
      box.style.boxShadow = '';
      return;
    }

    box.style.padding = (num(tag.bgPaddingY, 4)) + 'px ' + (num(tag.bgPaddingX, 8)) + 'px';
    box.style.borderRadius = num(tag.bgRadius, 8) + 'px';

    // 背景填充优先级：自定义渐变 > 材质 > 纯色
    if (tag.bgGradient) {
      box.style.background = 'linear-gradient(' + num(tag.bgGradient.deg, 135) + 'deg, ' +
        tag.bgGradient.c1 + ', ' + tag.bgGradient.c2 + ')';
      box.style.backgroundColor = '';
    } else if (mat) {
      box.style.background = mat.bg;
      box.style.backgroundColor = '';
    } else {
      box.style.background = withAlpha(tag.bgColor, num(tag.bgOpacity, 100));
      box.style.backgroundColor = withAlpha(tag.bgColor, num(tag.bgOpacity, 100));
    }

    // 模糊：显式设置优先，其次材质自带
    var blur = num(tag.bgBlur, 0) > 0 ? ('blur(' + num(tag.bgBlur, 0) + 'px)') : (mat ? mat.blur : '');
    box.style.backdropFilter = blur;
    box.style.webkitBackdropFilter = blur;

    // 边框：自定义优先
    if (num(tag.bgBorderWidth, 0) > 0) {
      box.style.border = num(tag.bgBorderWidth, 0) + 'px solid ' + tag.bgBorderColor;
    } else {
      box.style.border = (mat && mat.border) ? mat.border : '';
    }
    box.style.boxShadow = (mat && mat.shadow) ? mat.shadow : '';
  };

  TextManager.prototype._applyAll = function (tag) {
    if (!tag) return;
    this._applyText(tag);
    this._applyBg(tag);
    this._applyTransform(tag);
  };

  /* ================= 内部：渲染循环（跟随 / 自适应） ================= */

  TextManager.prototype._startLoop = function () {
    if (this._loopId !== null) return;
    var self = this;
    var step = function () {
      self._frame++;
      try {
        if (self._frame % 30 === 0) self._updateRootBounds();
        self._updateFollow();
      } catch (e) { /* ignore */ }
      if (typeof requestAnimationFrame === 'function') {
        self._loopId = requestAnimationFrame(step);
      } else {
        self._loopId = setTimeout(step, 32);
      }
    };
    if (typeof requestAnimationFrame === 'function') this._loopId = requestAnimationFrame(step);
    else this._loopId = setTimeout(step, 32);
  };

  TextManager.prototype._findSprite = function (name) {
    var rt = this._runtime();
    if (!rt || !rt.targets) return null;
    name = str(name);
    for (var i = 0; i < rt.targets.length; i++) {
      var t = rt.targets[i];
      if (!t || t.isStage) continue;
      var nm = (t.getName && t.getName()) || (t.sprite && t.sprite.name) || '';
      if (nm === name) return t;
    }
    return null;
  };

  TextManager.prototype._updateFollow = function () {
    for (var name in this.tags) {
      var tag = this.tags[name];
      if (!tag || !tag.follow) continue;
      var sp = this._findSprite(tag.follow.sprite);
      if (!sp) continue;
      tag.x = num(sp.x, 0) + num(tag.follow.dx, 0);
      tag.y = num(sp.y, 0) + num(tag.follow.dy, 0);
      this._applyTransform(tag);
    }
  };

  /* ================= 内部：动画 ================= */

  TextManager.prototype._clearAnim = function (tag) {
    if (!tag || !tag.inner) return;
    tag.inner.style.animation = '';
    tag.inner.style.animationName = '';
    tag.inner.style.animationDuration = '';
    tag.inner.style.animationIterationCount = '';
    if (this._typing[tag.name]) {
      clearInterval(this._typing[tag.name]);
      delete this._typing[tag.name];
    }
  };

  TextManager.prototype._playKeyframe = function (tag, name, ms, loop, amp) {
    if (!tag || !tag.inner) return;
    this._clearAnim(tag);
    if (this.animPaused) return;
    var el = tag.inner;
    if (amp !== undefined && el.style.setProperty) el.style.setProperty('--st-amp', amp + 'px');
    el.style.animationName = name;
    el.style.animationDuration = Math.max(16, num(ms, 300)) + 'ms';
    el.style.animationIterationCount = loop ? 'infinite' : '1';
    el.style.animationTimingFunction = 'ease-out';
    el.style.animationFillMode = 'both';
  };

  TextManager.prototype._fade = function (tag, toOpacity, ms, hideAfter) {
    if (!tag || !tag.outer) return;
    var self = this;
    var el = tag.outer;
    this._clearAnim(tag);
    el.style.transition = 'opacity ' + Math.max(16, num(ms, 500)) + 'ms linear';
    el.style.opacity = String(clamp(toOpacity, 0, 100) / 100);
    setTimeout(function () {
      el.style.transition = '';
      if (hideAfter) { tag.visible = false; el.style.display = 'none'; }
      else { self._applyTransform(tag); }
    }, Math.max(16, num(ms, 500)) + 20);
  };

  /* ================= 一、创建与销毁 ================= */

  TextManager.prototype.showText = function (args) {
    var tag = this._getOrCreateTag(args.NAME);
    tag.text = str(args.TEXT);
    tag.x = num(args.X, 0);
    tag.y = num(args.Y, 0);
    tag.visible = true;
    this._applyAll(tag);
    this._updateRootBounds();
  };

  TextManager.prototype.createText = function (args) {
    var tag = this._getOrCreateTag(args.NAME);
    tag.text = str(args.TEXT);
    tag.x = num(args.X, 0);
    tag.y = num(args.Y, 0);
    tag.size = Math.max(1, num(args.SIZE, 24));
    tag.color = str(args.COLOR) || '#ffffff';
    tag.gradient = null;
    tag.visible = true;
    this._applyAll(tag);
    this._updateRootBounds();
  };

  TextManager.prototype.updateText = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.text = str(args.TEXT);
    this._applyText(tag);
  };

  TextManager.prototype.appendText = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.text = str(tag.text) + str(args.TEXT);
    this._applyText(tag);
  };

  TextManager.prototype.appendLine = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.text = str(tag.text) + '\n' + str(args.TEXT);
    this._applyText(tag);
  };

  TextManager.prototype.replaceText = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    var from = str(args.OLD);
    if (!from) return;
    tag.text = str(tag.text).split(from).join(str(args.NEW));
    this._applyText(tag);
  };

  TextManager.prototype.clearContent = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.text = '';
    this._applyText(tag);
  };

  TextManager.prototype.hideText = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.visible = false;
    tag.outer.style.display = 'none';
  };

  TextManager.prototype.showAgain = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.visible = true;
    tag.outer.style.display = 'block';
    this._applyTransform(tag);
  };

  TextManager.prototype.toggleVisible = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.visible = !tag.visible;
    tag.outer.style.display = tag.visible ? 'block' : 'none';
    if (tag.visible) this._applyTransform(tag);
  };

  TextManager.prototype.cloneText = function (args) {
    var src = this._tag(args.SRC);
    if (!src) return;
    var dst = this._getOrCreateTag(args.NEW);
    for (var k in src) {
      if (k === 'outer' || k === 'inner' || k === 'span' || k === 'name' || k === 'follow') continue;
      dst[k] = (src[k] && typeof src[k] === 'object') ? JSON.parse(JSON.stringify(src[k])) : src[k];
    }
    dst.name = str(args.NEW);
    this._applyAll(dst);
  };

  TextManager.prototype.renameText = function (args) {
    var oldName = str(args.OLD), newName = str(args.NEW);
    var tag = this._tag(oldName);
    if (!tag || !newName || oldName === newName) return;
    delete this.tags[oldName];
    tag.name = newName;
    this.tags[newName] = tag;
    var i = this.order.indexOf(oldName);
    if (i >= 0) this.order[i] = newName;
  };

  TextManager.prototype.deleteText = function (args) {
    var name = str(args.NAME);
    var tag = this._tag(name);
    if (!tag) return;
    this._clearAnim(tag);
    if (tag.outer && tag.outer.parentNode) {
      try { tag.outer.parentNode.removeChild(tag.outer); } catch (e) { /* ignore */ }
    }
    delete this.tags[name];
    var i = this.order.indexOf(name);
    if (i >= 0) this.order.splice(i, 1);
  };

  TextManager.prototype.clearAll = function () {
    for (var name in this.tags) this.deleteText({ NAME: name });
    this.tags = {};
    this.order = [];
  };

  /* ================= 二、位置与变换 ================= */

  TextManager.prototype.setPosition = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.x = num(args.X, 0);
    tag.y = num(args.Y, 0);
    this._applyTransform(tag);
  };

  TextManager.prototype.changePos = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.x += num(args.DX, 0);
    tag.y += num(args.DY, 0);
    this._applyTransform(tag);
  };

  TextManager.prototype.setAnchor = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.anchor = str(args.ANCHOR) || '中心';
    this._applyTransform(tag);
  };

  TextManager.prototype.setRotation = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.rotation = num(args.DEG, 0);
    this._applyTransform(tag);
  };

  TextManager.prototype.setScale = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    var s = num(args.S, 1);
    tag.scaleX = s; tag.scaleY = s;
    this._applyTransform(tag);
  };

  TextManager.prototype.setScaleXY = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.scaleX = num(args.SX, 1);
    tag.scaleY = num(args.SY, 1);
    this._applyTransform(tag);
  };

  TextManager.prototype.setOpacity = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.opacity = clamp(num(args.O, 100), 0, 100);
    this._applyTransform(tag);
  };

  TextManager.prototype.setLayer = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.zIndex = num(args.Z, 10) | 0;
    this._applyTransform(tag);
  };

  TextManager.prototype.followSprite = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.follow = { sprite: str(args.SPRITE), dx: num(args.DX, 0), dy: num(args.DY, 0) };
    this._updateFollow();
  };

  TextManager.prototype.stopFollow = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.follow = null;
  };

  /* ================= 三、排版 ================= */

  TextManager.prototype.setSize = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.size = Math.max(1, num(args.SIZE, 24));
    this._applyText(tag);
  };

  TextManager.prototype.setFont = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    var v = str(args.FONT);
    for (var i = 0; i < FONTS.length; i++) {
      if (FONTS[i].text === v) { tag.font = FONTS[i].value; break; }
      if (FONTS[i].value === v) { tag.font = v; break; }
    }
    this._applyText(tag);
  };

  TextManager.prototype.setBold = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bold = yesNo(args.ON);
    this._applyText(tag);
  };

  TextManager.prototype.setItalic = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.italic = yesNo(args.ON);
    this._applyText(tag);
  };

  TextManager.prototype.setUnderline = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.underline = yesNo(args.ON);
    this._applyText(tag);
  };

  TextManager.prototype.setStrike = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.strike = yesNo(args.ON);
    this._applyText(tag);
  };

  TextManager.prototype.setAlign = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.align = str(args.ALIGN) || '居中';
    this._applyText(tag);
  };

  TextManager.prototype.setLineHeight = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.lineHeight = Math.max(0.5, num(args.L, 1.5));
    this._applyText(tag);
  };

  TextManager.prototype.setLetterSpacing = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.letterSpacing = num(args.S, 0);
    this._applyText(tag);
  };

  TextManager.prototype.setMaxWidth = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.maxWidth = Math.max(0, num(args.W, 0));
    this._applyText(tag);
  };

  TextManager.prototype.setWrap = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.wrap = yesNo(args.ON);
    this._applyText(tag);
  };

  /* ================= 四、颜色与特效 ================= */

  TextManager.prototype.setTextColor = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.color = str(args.COLOR) || '#ffffff';
    tag.gradient = null;
    this._applyText(tag);
  };

  TextManager.prototype.setGradient = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.gradient = { c1: str(args.C1) || '#ff0080', c2: str(args.C2) || '#7928ca', deg: num(args.DEG, 90) };
    this._applyText(tag);
  };

  TextManager.prototype.setStroke = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.strokeColor = str(args.COLOR) || '#000000';
    tag.strokeWidth = Math.max(0, num(args.W, 0));
    this._applyText(tag);
  };

  TextManager.prototype.setShadow = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.shadowColor = str(args.COLOR) || '#000000';
    tag.shadowBlur = Math.max(0, num(args.B, 0));
    tag.shadowX = num(args.SX, 0);
    tag.shadowY = num(args.SY, 0);
    this._applyText(tag);
  };

  TextManager.prototype.setGlow = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.glowColor = str(args.COLOR) || '#ffdd00';
    tag.glow = Math.max(0, num(args.G, 0));
    this._applyText(tag);
  };

  TextManager.prototype.clearEffects = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.strokeWidth = 0;
    tag.shadowBlur = 0; tag.shadowX = 0; tag.shadowY = 0;
    tag.glow = 0;
    this._applyText(tag);
  };

  /* ================= 五、背景 ================= */

  TextManager.prototype.setBgColor = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bgColor = str(args.COLOR) || '#000000';
    if (tag.material === '纯色' && !tag.bgGradient) this._applyBg(tag);
  };

  TextManager.prototype.setBgVisible = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.hasBg = (str(args.VISIBLE) === '有');
    this._applyBg(tag);
  };

  TextManager.prototype.setBgMaterial = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.material = str(args.MATERIAL) || '纯色';
    tag.bgGradient = null;
    this._applyBg(tag);
  };

  TextManager.prototype.setBgGradient = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bgGradient = { c1: str(args.C1) || '#ff9a9e', c2: str(args.C2) || '#a1c4fd', deg: num(args.DEG, 135) };
    this._applyBg(tag);
  };

  TextManager.prototype.setBgPadding = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bgPaddingX = Math.max(0, num(args.PX, 8));
    tag.bgPaddingY = Math.max(0, num(args.PY, 4));
    this._applyBg(tag);
  };

  TextManager.prototype.setBgRadius = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bgRadius = Math.max(0, num(args.R, 8));
    this._applyBg(tag);
  };

  TextManager.prototype.setBgBorder = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bgBorderColor = str(args.COLOR) || '#ffffff';
    tag.bgBorderWidth = Math.max(0, num(args.W, 0));
    this._applyBg(tag);
  };

  TextManager.prototype.setBgBlur = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bgBlur = Math.max(0, num(args.B, 0));
    this._applyBg(tag);
  };

  TextManager.prototype.setBgOpacity = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.bgOpacity = clamp(num(args.O, 100), 0, 100);
    this._applyBg(tag);
  };

  /* ================= 六、动画 ================= */

  TextManager.prototype.animFadeIn = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.visible = true;
    tag.outer.style.display = 'block';
    this._fade(tag, tag.opacity, args.MS, false);
  };

  TextManager.prototype.animFadeOut = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    this._fade(tag, 0, args.MS, true);
  };

  TextManager.prototype.animSlideIn = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag || !tag.inner) return;
    var self = this;
    var el = tag.inner;
    var ms = Math.max(16, num(args.MS, 400));
    var dir = str(args.DIR) || '左';
    var from = ({ '左': 'translate(-120%, 0)', '右': 'translate(120%, 0)', '上': 'translate(0, -160%)', '下': 'translate(0, 160%)' })[dir] || 'translate(-120%, 0)';
    this._clearAnim(tag);
    tag.visible = true;
    tag.outer.style.display = 'block';
    el.style.transition = 'none';
    el.style.transform = from;
    setTimeout(function () {
      el.style.transition = 'transform ' + ms + 'ms cubic-bezier(.22,.68,.35,1)';
      el.style.transform = 'translate(0, 0)';
      setTimeout(function () {
        el.style.transition = '';
        el.style.transform = '';
        self._applyTransform(tag);
      }, ms + 30);
    }, 20);
  };

  TextManager.prototype.animTypewriter = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag || !tag.span) return;
    var self = this;
    var full = str(tag.text);
    var per = Math.max(5, num(args.MS, 60));
    this._clearAnim(tag);
    tag.visible = true;
    tag.outer.style.display = 'block';
    if (this.animPaused) { tag.span.textContent = full; return; }
    var i = 0;
    tag.span.textContent = '';
    this._typing[tag.name] = setInterval(function () {
      i++;
      tag.span.textContent = full.slice(0, i);
      if (i >= full.length) {
        clearInterval(self._typing[tag.name]);
        delete self._typing[tag.name];
      }
    }, per);
  };

  TextManager.prototype.animPop = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    tag.visible = true;
    tag.outer.style.display = 'block';
    this._playKeyframe(tag, 'st-pop', args.MS, false);
  };

  TextManager.prototype.animShake = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    this._playKeyframe(tag, 'st-shake', args.MS, true, Math.max(1, num(args.A, 6)));
  };

  TextManager.prototype.animPulse = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    if (yesNo(args.ON)) this._playKeyframe(tag, 'st-pulse', 1200, true);
    else this._clearAnim(tag);
  };

  TextManager.prototype.animFloat = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    if (yesNo(args.ON)) this._playKeyframe(tag, 'st-float', 2000, true, 8);
    else this._clearAnim(tag);
  };

  TextManager.prototype.animBlink = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    if (yesNo(args.ON)) this._playKeyframe(tag, 'st-blink', 900, true);
    else this._clearAnim(tag);
  };

  TextManager.prototype.stopAnim = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return;
    this._clearAnim(tag);
    tag.inner.style.transform = '';
    tag.inner.style.transition = '';
    tag.outer.style.transition = '';
    this._applyTransform(tag);
    this._applyText(tag);
  };

  /* ================= 七、查询 ================= */

  TextManager.prototype.getContent = function (args) {
    var tag = this._tag(args.NAME);
    return tag ? str(tag.text) : '';
  };

  TextManager.prototype.textExists = function (args) {
    return !!this._tag(args.NAME);
  };

  TextManager.prototype.isVisible = function (args) {
    var tag = this._tag(args.NAME);
    return tag ? !!tag.visible : false;
  };

  TextManager.prototype.getX = function (args) {
    var tag = this._tag(args.NAME);
    return tag ? Math.round(num(tag.x, 0) * 1000) / 1000 : 0;
  };

  TextManager.prototype.getY = function (args) {
    var tag = this._tag(args.NAME);
    return tag ? Math.round(num(tag.y, 0) * 1000) / 1000 : 0;
  };

  TextManager.prototype.getWidth = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag || !tag.inner) return 0;
    return Math.round(num(tag.inner.offsetWidth, 0));
  };

  TextManager.prototype.getHeight = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag || !tag.inner) return 0;
    return Math.round(num(tag.inner.offsetHeight, 0));
  };

  TextManager.prototype.textCount = function () {
    return this.order.length;
  };

  TextManager.prototype.allNames = function (args) {
    return this.order.join(str(args.SEP === undefined ? ',' : args.SEP));
  };

  TextManager.prototype.getStyle = function (args) {
    var tag = this._tag(args.NAME);
    if (!tag) return '{}';
    var out = {};
    for (var k in tag) {
      if (k === 'outer' || k === 'inner' || k === 'span') continue;
      out[k] = tag[k];
    }
    try { return JSON.stringify(out); } catch (e) { return '{}'; }
  };

  /* ================= 八、全局与工具 ================= */

  TextManager.prototype.setGlobalFont = function (args) {
    var v = str(args.FONT);
    for (var i = 0; i < FONTS.length; i++) {
      if (FONTS[i].text === v) { this.globalFont = FONTS[i].value; break; }
      if (FONTS[i].value === v) { this.globalFont = v; break; }
    }
    for (var name in this.tags) {
      if (this.tags[name] && !this.tags[name].font) this._applyText(this.tags[name]);
    }
  };

  TextManager.prototype.setGlobalScale = function (args) {
    this.globalScale = clamp(num(args.S, 1), 0.1, 10);
    for (var name in this.tags) this._applyAll(this.tags[name]);
  };

  TextManager.prototype.pauseAllAnim = function (args) {
    this.animPaused = yesNo(args.ON);
    for (var name in this.tags) {
      var tag = this.tags[name];
      if (tag && tag.inner) tag.inner.style.animationPlayState = this.animPaused ? 'paused' : 'running';
    }
  };

  var SKIP_KEYS = { outer: 1, inner: 1, span: 1, name: 1, follow: 1 };

  TextManager.prototype.exportConfig = function () {
    var out = { globalFont: this.globalFont, globalScale: this.globalScale, tags: {} };
    for (var name in this.tags) {
      var tag = this.tags[name];
      if (!tag) continue;
      var o = {};
      for (var k in tag) {
        if (SKIP_KEYS[k]) continue;
        o[k] = tag[k];
      }
      out.tags[name] = o;
    }
    try { return JSON.stringify(out); } catch (e) { return '{}'; }
  };

  TextManager.prototype.importConfig = function (args) {
    var data;
    try { data = JSON.parse(str(args.JSON)); } catch (e) { return; }
    if (!data || !data.tags) return;
    if (data.globalFont !== undefined) this.globalFont = data.globalFont;
    if (data.globalScale !== undefined) this.globalScale = clamp(num(data.globalScale, 1), 0.1, 10);
    for (var name in data.tags) {
      var tag = this._getOrCreateTag(name);
      var src = data.tags[name];
      for (var k in src) {
        if (SKIP_KEYS[k]) continue;
        tag[k] = src[k];
      }
      tag.name = name;
      this._applyAll(tag);
    }
  };

  TextManager.prototype.printDebug = function () { this.printDebugFunc(); };

  TextManager.prototype.printDebugFunc = function () {
    var lines = ['[ST工作室：文字官 v2.0.0] 文字数 ' + this.order.length];
    for (var name in this.tags) {
      var t = this.tags[name];
      if (!t) continue;
      lines.push('  ' + name + ' | 内容="' + str(t.text).replace(/\n/g, '\\n') + '"' +
        ' | 位置(' + t.x + ',' + t.y + ')' +
        ' | 字号' + t.size + ' | 颜色' + t.color +
        (t.gradient ? '(渐变)' : '') +
        ' | 材质' + t.material +
        ' | 背景' + (t.hasBg ? '有' : '无') +
        ' | 可见' + (t.visible ? '是' : '否') +
        ' | 层级' + t.zIndex +
        (t.follow ? ' | 跟随' + t.follow.sprite : ''));
    }
    console.log('%c【ST工作室：文字官 v2.0.0】', 'color:#F57C00;font-weight:bold');
    console.log(lines.join('\n'));
  };

  Scratch.extensions.register(new TextManager());
})(Scratch);
