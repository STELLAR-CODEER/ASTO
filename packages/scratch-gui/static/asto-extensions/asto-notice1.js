(function(Scratch) {
    'use strict';

    class StageNoticePopup {
        constructor() {
            this.popupEl = null;
            this.canClose = false;
        }

        getInfo() {
            return {
                id: "stagenoticepopup",
                name: "ST公告弹窗",
                color1: "#4285F4",
                color2: "#2962FF",
                color3: "#1565C0",
                blocks: [
                    {
                        opcode: "showNotice",
                        blockType: Scratch.BlockType.COMMAND,
                        text: "显示公告 内容[TEXT] 等待[WAIT]秒才可关闭 背景色[BGCOLOR] 文字色[TEXTCOLOR] 透明度[OPACITY] 模糊度[BLUR] 每行字数[CHARS]",
                        arguments: {
                            TEXT: { type: Scratch.ArgumentType.STRING, defaultValue: "欢迎来到舞台！长文字会自动换行，内容太多可以滚动查看" },
                            WAIT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 3 },
                            BGCOLOR: { type: Scratch.ArgumentType.COLOR, defaultValue: "#000000" },
                            TEXTCOLOR: { type: Scratch.ArgumentType.COLOR, defaultValue: "#ffffff" },
                            OPACITY: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0.7 },
                            BLUR: { type: Scratch.ArgumentType.NUMBER, defaultValue: 8 },
                            CHARS: { type: Scratch.ArgumentType.NUMBER, defaultValue: 22 }
                        }
                    },
                    {
                        opcode: "hideNotice",
                        blockType: Scratch.BlockType.COMMAND,
                        text: "关闭公告弹窗"
                    },
                    {
                        opcode: "isNoticeOpen",
                        blockType: Scratch.BlockType.BOOLEAN,
                        text: "公告弹窗是否打开"
                    },
                    {
                        opcode: "canCloseNow",
                        blockType: Scratch.BlockType.BOOLEAN,
                        text: "现在可以关闭公告吗"
                    }
                ]
            };
        }

        // 自动按指定字符数换行
        wrapTextByCharCount(text, charPerLine) {
            if (charPerLine <= 0) return text;
            let result = '';
            for(let i = 0; i < text.length; i += charPerLine){
                result += text.slice(i, i + charPerLine) + '\n';
            }
            return result;
        }

        showNotice(args, util) {
            return new Promise(resolve => {
                if(this.popupEl) this.popupEl.remove();
                this.popupEl = null;
                this.canClose = false;

                let txt = args.TEXT;
                const waitSec = args.WAIT;
                const bgColor = args.BGCOLOR;
                const textColor = args.TEXTCOLOR;
                const opacity = args.OPACITY;
                const blur = args.BLUR;
                const charsPerLine = Number(args.CHARS);

                txt = this.wrapTextByCharCount(txt, charsPerLine);

                const wrap = document.createElement('div');
                wrap.style.position = 'fixed';
                wrap.style.top = '0';
                wrap.style.left = '0';
                wrap.style.width = '100vw';
                wrap.style.height = '100vh';
                wrap.style.display = 'flex';
                wrap.style.alignItems = 'center';
                wrap.style.justifyContent = 'center';
                wrap.style.zIndex = '99999';
                wrap.style.pointerEvents = 'auto';

                const box = document.createElement('div');
                box.style.background = bgColor;
                box.style.opacity = String(opacity);
                box.style.backdropFilter = `blur(${blur}px)`;
                box.style.padding = '24px';
                box.style.borderRadius = '12px';
                box.style.maxWidth = '400px';
                box.style.maxHeight = '60vh';
                box.style.display = 'flex';
                box.style.flexDirection = 'column';

                const textDom = document.createElement('div');
                textDom.style.marginBottom = '16px';
                textDom.style.whiteSpace = 'pre-wrap';
                textDom.style.color = textColor;
                textDom.style.fontFamily = 'sans-serif';
                textDom.style.textAlign = 'center';
                textDom.style.overflowY = 'auto';
                textDom.style.flexGrow = '1';
                textDom.innerText = txt;

                const closeBtn = document.createElement('button');
                closeBtn.innerText = '关闭';
                closeBtn.style.padding = '6px 16px';
                closeBtn.style.cursor = 'not-allowed';
                closeBtn.disabled = true;

                setTimeout(()=>{
                    this.canClose = true;
                    closeBtn.disabled = false;
                    closeBtn.style.cursor = 'pointer';
                }, waitSec * 1000);

                closeBtn.onclick = ()=>{
                    if(this.canClose){
                        wrap.remove();
                        this.popupEl = null;
                        resolve();
                    }
                };

                box.appendChild(textDom);
                box.appendChild(closeBtn);
                wrap.appendChild(box);
                document.body.appendChild(wrap);
                this.popupEl = wrap;
            });
        }

        hideNotice() {
            if(this.popupEl){
                this.popupEl.remove();
                this.popupEl = null;
            }
            this.canClose = false;
        }

        isNoticeOpen() {
            return !!this.popupEl;
        }

        canCloseNow() {
            return this.canClose;
        }
    }

    Scratch.extensions.register(new StageNoticePopup());
})(Scratch);
