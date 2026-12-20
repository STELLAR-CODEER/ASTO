(function(Scratch) {
    'use strict';

    class InputDetector {
        constructor() {
            this.scrollDirection = 0;
            this.keyStates = new Map();
            this.anyKeyDown = false;
            this.mouseStates = {
                left: false,
                right: false,
                middle: false
            };

            this.handleWheel = (e) => {
                if(e.deltaY > 0) this.scrollDirection = 1;
                else if(e.deltaY < 0) this.scrollDirection = -1;
            };
            window.addEventListener('wheel', this.handleWheel);

            this.handleKeyDown = (e) => {
                if(!this.keyStates.get(e.code)){
                    this.keyStates.set(e.code, true);
                    this.anyKeyDown = true;
                }
            };
            this.handleKeyUp = (e) => {
                this.keyStates.set(e.code, false);
                this.anyKeyDown = false;
                for(const pressed of this.keyStates.values()){
                    if(pressed){
                        this.anyKeyDown = true;
                        break;
                    }
                }
            };
            window.addEventListener('keydown', this.handleKeyDown);
            window.addEventListener('keyup', this.handleKeyUp);

            this.handleMouseDown = (e) => {
                if(e.button === 0) this.mouseStates.left = true;
                if(e.button === 1) this.mouseStates.middle = true;
                if(e.button === 2) this.mouseStates.right = true;
            };
            this.handleMouseUp = (e) => {
                if(e.button === 0) this.mouseStates.left = false;
                if(e.button === 1) this.mouseStates.middle = false;
                if(e.button === 2) this.mouseStates.right = false;
            };
            this.handleContext = (e) => {
                e.preventDefault();
            };
            window.addEventListener('mousedown', this.handleMouseDown);
            window.addEventListener('mouseup', this.handleMouseUp);
            window.addEventListener('contextmenu', this.handleContext);
        }

        getInfo() {
            return {
                id: "inputdetector",
                name: "ST输入侦测器",
                color1: "#795548",
                color2: "#5D4037",
                color3: "#4E342E",
                blocks: [
                    {
                        opcode: "getScrollDir",
                        blockType: Scratch.BlockType.REPORTER,
                        text: "滚轮滚动方向"
                    },
                    {
                        opcode: "isKeyPressed",
                        blockType: Scratch.BlockType.BOOLEAN,
                        text: "按键[KEY]是否按下",
                        arguments: {
                            KEY: {
                                type: Scratch.ArgumentType.STRING,
                                menu: "keyMenu"
                            }
                        }
                    },
                    {
                        opcode: "isAnyKeyDown",
                        blockType: Scratch.BlockType.BOOLEAN,
                        text: "是否有任意按键按下"
                    },
                    {
                        opcode: "resetScroll",
                        blockType: Scratch.BlockType.COMMAND,
                        text: "重置滚轮方向"
                    },
                    {
                        opcode: "isMouseLeft",
                        blockType: Scratch.BlockType.BOOLEAN,
                        text: "鼠标左键是否按下"
                    },
                    {
                        opcode: "isMouseRight",
                        blockType: Scratch.BlockType.BOOLEAN,
                        text: "鼠标右键是否按下"
                    },
                    {
                        opcode: "isWheelDown",
                        blockType: Scratch.BlockType.BOOLEAN,
                        text: "滚轮是否按下"
                    }
                ],
                menus: {
                    keyMenu: {
                        acceptReporters: true,
                        items: [
                            {text:"空格", value:"Space"},
                            {text:"回车", value:"Enter"},
                            {text:"退格", value:"Backspace"},
                            {text:"Tab", value:"Tab"},
                            {text:"Shift左", value:"ShiftLeft"},
                            {text:"Shift右", value:"ShiftRight"},
                            {text:"Ctrl左", value:"ControlLeft"},
                            {text:"Ctrl右", value:"ControlRight"},
                            {text:"Alt左", value:"AltLeft"},
                            {text:"Alt右", value:"AltRight"},
                            {text:"↑上箭头", value:"ArrowUp"},
                            {text:"↓下箭头", value:"ArrowDown"},
                            {text:"←左箭头", value:"ArrowLeft"},
                            {text:"→右箭头", value:"ArrowRight"},
                            {text:"A", value:"KeyA"},
                            {text:"B", value:"KeyB"},
                            {text:"C", value:"KeyC"},
                            {text:"D", value:"KeyD"},
                            {text:"E", value:"KeyE"},
                            {text:"F", value:"KeyF"},
                            {text:"G", value:"KeyG"},
                            {text:"H", value:"KeyH"},
                            {text:"I", value:"KeyI"},
                            {text:"J", value:"KeyJ"},
                            {text:"K", value:"KeyK"},
                            {text:"L", value:"KeyL"},
                            {text:"M", value:"KeyM"},
                            {text:"N", value:"KeyN"},
                            {text:"O", value:"KeyO"},
                            {text:"P", value:"KeyP"},
                            {text:"Q", value:"KeyQ"},
                            {text:"R", value:"KeyR"},
                            {text:"S", value:"KeyS"},
                            {text:"T", value:"KeyT"},
                            {text:"U", value:"KeyU"},
                            {text:"V", value:"KeyV"},
                            {text:"W", value:"KeyW"},
                            {text:"X", value:"KeyX"},
                            {text:"Y", value:"KeyY"},
                            {text:"Z", value:"KeyZ"},
                            {text:"0", value:"Digit0"},
                            {text:"1", value:"Digit1"},
                            {text:"2", value:"Digit2"},
                            {text:"3", value:"Digit3"},
                            {text:"4", value:"Digit4"},
                            {text:"5", value:"Digit5"},
                            {text:"6", value:"Digit6"},
                            {text:"7", value:"Digit7"},
                            {text:"8", value:"Digit8"},
                            {text:"9", value:"Digit9"},
                            {text:"F1", value:"F1"},
                            {text:"F2", value:"F2"},
                            {text:"F3", value:"F3"},
                            {text:"F4", value:"F4"},
                            {text:"F5", value:"F5"},
                            {text:"F6", value:"F6"},
                            {text:"F7", value:"F7"},
                            {text:"F8", value:"F8"},
                            {text:"F9", value:"F9"},
                            {text:"F10", value:"F10"},
                            {text:"F11", value:"F11"},
                            {text:"F12", value:"F12"}
                        ]
                    }
                }
            };
        }

        getScrollDir() {
            return this.scrollDirection;
        }

        resetScroll() {
            this.scrollDirection = 0;
        }

        isKeyPressed(args) {
            const keyCode = args.KEY;
            return !!this.keyStates.get(keyCode);
        }

        isAnyKeyDown() {
            return this.anyKeyDown;
        }

        isMouseLeft() {
            return this.mouseStates.left;
        }
        isMouseRight() {
            return this.mouseStates.right;
        }
        isWheelDown() {
            return this.mouseStates.middle;
        }
    }

    Scratch.extensions.register(new InputDetector());
})(Scratch);
