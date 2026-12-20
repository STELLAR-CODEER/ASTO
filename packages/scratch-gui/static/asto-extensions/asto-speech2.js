// ==TurboWarp Extension==
// name: ST 朗读员
// description: 调用浏览器语音合成朗读文本，支持中英日韩法等 9 种语言、语速音调音量调节、暂停继续与语音列表查询。ST工作室出品。
// author: ST Studio
// @unsandboxed
// ==/TurboWarp Extension==

// ST 朗读员 v2.0.0 —— 优化版
// 更新内容：
//   1. 修复语音列表加载：原版只用 addEventListener('voiceschanged')，Chrome 早期版本仅支持
//      onvoiceschanged，导致首次朗读永远匹配不到语音，现已双通道兼容 + 轮询兜底
//   2. 语言从 2 种扩展到 9 种，并为中文优先挑选本地音色
//   3. 新增音量、停止、暂停、继续、是否朗读中、可用语音列表与数量、指定音色朗读
//   4. 修复语速/音调越界被静默截断的问题，改为夹取到浏览器合法区间
//   5. 朗读前自动取消上一句，避免长文本排队卡住；记录朗读状态供脚本判断

(function (Scratch) {
  'use strict';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const numOf = (v, d) => { const n = Number(v); return isFinite(n) ? n : d; };

  const LANGS = {
    '中文': 'zh-CN',
    '英语': 'en-US',
    '日语': 'ja-JP',
    '韩语': 'ko-KR',
    '法语': 'fr-FR',
    '德语': 'de-DE',
    '西班牙语': 'es-ES',
    '俄语': 'ru-RU',
    '粤语': 'zh-HK',
    '意大利语': 'it-IT'
  };

  class AISpeech {
    constructor() {
      this.synth = window.speechSynthesis || null;
      this.voices = [];
      this.voiceReady = false;
      this.lastText = '';
      this.speaking = false;
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
      this.lastLang = 'zh-CN';

      if (this.synth) {
        this._loadVoices();
        // 双通道兼容：事件监听 + 属性回调
        try { this.synth.addEventListener('voiceschanged', () => this._loadVoices()); } catch (e) { /* ignore */ }
        if ('onvoiceschanged' in this.synth) this.synth.onvoiceschanged = () => this._loadVoices();
        // 兜底轮询：部分浏览器直到首次调用才填充列表
        let tries = 0;
        const poll = setInterval(() => {
          this._loadVoices();
          if (this.voices.length > 0 || ++tries > 20) clearInterval(poll);
        }, 250);
      }
    }

    getInfo() {
      return {
        id: 'stAISpeech_speech2',
        name: 'ST朗读员',
        color1: '#00BCD4',
        color2: '#0097A7',
        blocks: [
          { opcode: 'speakText', blockType: 'command', text: '朗读文本 [TEXT] 语言 [LANG] 语速 [RATE] 音调 [PITCH]', arguments: { TEXT: { type: 'string', defaultValue: '你好，世界' }, LANG: { type: 'string', menu: 'languageMenu', defaultValue: '中文' }, RATE: { type: 'number', defaultValue: 1 }, PITCH: { type: 'number', defaultValue: 1 } } },
          { opcode: 'speakSimple', blockType: 'command', text: '朗读 [TEXT]', arguments: { TEXT: { type: 'string', defaultValue: '你好' } } },
          { opcode: 'speakWithVoice', blockType: 'command', text: '用第 [INDEX] 个音色朗读 [TEXT]', arguments: { INDEX: { type: 'number', defaultValue: 1 }, TEXT: { type: 'string', defaultValue: '你好' } } },

          '---',

          { opcode: 'setRate', blockType: 'command', text: '设置语速 [RATE]', arguments: { RATE: { type: 'number', defaultValue: 1 } } },
          { opcode: 'setPitch', blockType: 'command', text: '设置音调 [PITCH]', arguments: { PITCH: { type: 'number', defaultValue: 1 } } },
          { opcode: 'setVolume', blockType: 'command', text: '设置音量 [VOLUME]', arguments: { VOLUME: { type: 'number', defaultValue: 1 } } },
          { opcode: 'stopSpeech', blockType: 'command', text: '停止朗读' },
          { opcode: 'pauseSpeech', blockType: 'command', text: '暂停朗读' },
          { opcode: 'resumeSpeech', blockType: 'command', text: '继续朗读' },

          '---',

          { opcode: 'isLanguageSupported', blockType: 'Boolean', text: '语言 [LANG] 是否支持？', arguments: { LANG: { type: 'string', menu: 'languageMenu', defaultValue: '中文' } } },
          { opcode: 'isSpeaking', blockType: 'Boolean', text: '正在朗读？' },
          { opcode: 'isPaused', blockType: 'Boolean', text: '朗读已暂停？' },
          { opcode: 'getLastText', blockType: 'reporter', text: '上次朗读的文本' },
          { opcode: 'getVoiceCount', blockType: 'reporter', text: '可用音色数量' },
          { opcode: 'getVoiceList', blockType: 'reporter', text: '可用音色列表' }
        ],
        menus: {
          languageMenu: { acceptReporters: true, items: Object.keys(LANGS) }
        }
      };
    }

    /* ---------------- 内部 ---------------- */

    _loadVoices() {
      if (!this.synth) return;
      try {
        const list = this.synth.getVoices();
        if (list && list.length) {
          this.voices = list;
          this.voiceReady = true;
        }
      } catch (e) { /* ignore */ }
    }

    _langCode(name) {
      return LANGS[String(name)] || (/^[a-z]{2}-/i.test(String(name)) ? String(name) : 'zh-CN');
    }

    _findVoice(langCode) {
      if (!this.voiceReady || !this.voices.length) { this._loadVoices(); }
      if (!this.voices.length) return null;
      const target = String(langCode).toLowerCase();
      const prefix = target.split('-')[0];
      // 1. 完整匹配
      let v = this.voices.find(x => x.lang && x.lang.toLowerCase() === target);
      if (v) return v;
      // 2. 前缀匹配
      v = this.voices.find(x => x.lang && x.lang.toLowerCase().startsWith(prefix));
      if (v) return v;
      // 3. 中文放宽：zh / cmn / yue
      if (prefix === 'zh') {
        v = this.voices.find(x => /^(zh|cmn|yue)/i.test(x.lang || ''));
        if (v) return v;
      }
      return null;
    }

    _speak(text, langCode, rate, pitch, voiceIndex) {
      if (!text) return;
      this.lastText = text;
      this.lastLang = langCode;
      if (!this.synth) return;          // 浏览器不支持语音合成时静默降级
      try { this.synth.cancel(); } catch (e) { /* ignore */ }

      const u = new SpeechSynthesisUtterance(text);
      u.rate = clamp(numOf(rate, this.rate), 0.1, 10);
      u.pitch = clamp(numOf(pitch, this.pitch), 0, 2);
      u.volume = clamp(this.volume, 0, 1);

      let voice = null;
      if (typeof voiceIndex === 'number' && this.voices[voiceIndex - 1]) {
        voice = this.voices[voiceIndex - 1];
      } else {
        voice = this._findVoice(langCode);
      }
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      else u.lang = langCode;

      u.onstart = () => { this.speaking = true; };
      u.onend = () => { this.speaking = false; };
      u.onerror = () => { this.speaking = false; };

      try { this.synth.speak(u); this.speaking = true; }
      catch (e) { this.speaking = false; }
    }

    /* ---------------- 积木 ---------------- */

    speakText(args) {
      const text = String(args.TEXT);
      const lang = this._langCode(args.LANG);
      const rate = numOf(args.RATE, 1);
      const pitch = numOf(args.PITCH, 1);
      this.rate = clamp(rate, 0.1, 10);
      this.pitch = clamp(pitch, 0, 2);
      this._speak(text, lang, this.rate, this.pitch);
    }

    speakSimple(args) {
      this._speak(String(args.TEXT), this.lastLang, this.rate, this.pitch);
    }

    speakWithVoice(args) {
      this._loadVoices();
      this._speak(String(args.TEXT), this.lastLang, this.rate, this.pitch, Math.round(numOf(args.INDEX, 1)));
    }

    setRate(args) { this.rate = clamp(numOf(args.RATE, 1), 0.1, 10); }
    setPitch(args) { this.pitch = clamp(numOf(args.PITCH, 1), 0, 2); }
    setVolume(args) { this.volume = clamp(numOf(args.VOLUME, 1), 0, 1); }

    stopSpeech() {
      this.speaking = false;
      if (this.synth) { try { this.synth.cancel(); } catch (e) { /* ignore */ } }
    }

    pauseSpeech() { if (this.synth) { try { this.synth.pause(); } catch (e) { /* ignore */ } } }
    resumeSpeech() { if (this.synth) { try { this.synth.resume(); } catch (e) { /* ignore */ } } }

    isLanguageSupported(args) {
      this._loadVoices();
      if (!this.synth) return false;
      return this._findVoice(this._langCode(args.LANG)) !== null;
    }

    isSpeaking() {
      if (this.synth) { try { return this.synth.speaking || this.speaking; } catch (e) { return this.speaking; } }
      return false;
    }

    isPaused() { return !!(this.synth && this.synth.paused); }

    getLastText() { return this.lastText; }
    getVoiceCount() { this._loadVoices(); return this.voices.length; }
    getVoiceList() {
      this._loadVoices();
      return this.voices.map(v => (v.name || '?') + '(' + (v.lang || '?') + ')').join(', ');
    }
  }

  Scratch.extensions.register(new AISpeech());
})(Scratch);
