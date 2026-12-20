/**
 * ============================================================
 *  ST工作室：STP2P服务器 v1.1.0
 *  TurboWarp 自定义扩展（需无沙盒模式：Shift + 通过文件加载）
 * ------------------------------------------------------------
 *  用公共 P2P 信令服务器实现 Scratch 联机游戏。
 *
 *  架构：
 *    · 信令层：MQTT over WebSocket（内置 MQTT 3.1.1 协议栈，零依赖）
 *             默认走 EMQX 公共 broker（国内公司，国内访问快）
 *    · 数据层：WebRTC DataChannel（真正的点对点直连，数据不经服务器）
 *    · 降级层：打洞失败自动切换 MQTT 中继，保证对称 NAT 下也能联机
 *
 *  房间模型：同一个房间号的人自动组网（mesh），房主 = 最小 ID。
 *
 *  隐私提示：公共服务器是第三方免费服务，房间号请设得足够长且随机，
 *            不要传输密码、手机号等敏感信息。重要项目请自建信令服务器。
 * =============================================================
 */
(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('「ST工作室：STP2P服务器」需要在无沙盒模式下加载');
  }

  var BlockType = Scratch.BlockType || {
    COMMAND: 'command', REPORTER: 'reporter', BOOLEAN: 'boolean',
    HAT: 'hat', BUTTON: 'button', CONDITIONAL: 'conditional'
  };
  var ArgumentType = Scratch.ArgumentType || {
    STRING: 'string', NUMBER: 'number', BOOLEAN: 'boolean', COLOR: 'color'
  };

  var EXT_ID = 'stP2P';
  var PROTO = 'stp2p/v1';          // topic 前缀，避免与他人共用 broker 时冲突

  /* ================= 内置信令服务器（公共免费） ================= */
  var SERVERS = {
    'EMQX 公共（国内快·推荐）': 'wss://broker.emqx.io:8084/mqtt',
    'EMQX 中国节点': 'wss://broker-cn.emqx.io:8084/mqtt',
    'EMQX 非加密 ws': 'ws://broker.emqx.io:8083/mqtt',
    'HiveMQ 公共': 'wss://broker.hivemq.com:8884/mqtt',
    'Mosquitto 测试': 'wss://test.mosquitto.org:8081/mqtt'
  };
  var DEFAULT_SERVER = 'EMQX 公共（国内快·推荐）';

  var ICE_PRESETS = {
    '自动（推荐）': [
      { urls: 'stun:stun.miwifi.com:3478' },
      { urls: 'stun:stun.ideasip.com:3478' },
      { urls: 'stun:global.stun.twilio.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' }
    ],
    '国内优先': [
      { urls: 'stun:stun.miwifi.com:3478' },
      { urls: 'stun:stun.ideasip.com:3478' }
    ],
    '谷歌公共': [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ],
    '仅局域网（不用STUN）': []
  };

  /* ================= 通用工具 ================= */
  function utf8(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str));
    var s = String(str), out = [], i = 0;
    for (i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var c2 = s.charCodeAt(i + 1); i++;
        var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return new Uint8Array(out);
  }
  function utf8dec(buf, off, len) {
    if (typeof TextDecoder !== 'undefined') {
      try { return new TextDecoder('utf-8').decode(buf.subarray(off, off + len)); } catch (e) { /* ignore */ }
    }
    var s = '', i = off, end = off + len;
    while (i < end) {
      var b = buf[i++];
      if (b < 0x80) s += String.fromCharCode(b);
      else if (b < 0xe0) { s += String.fromCharCode(((b & 0x1f) << 6) | (buf[i++] & 0x3f)); }
      else if (b < 0xf0) { s += String.fromCharCode(((b & 0x0f) << 12) | ((buf[i++] & 0x3f) << 6) | (buf[i++] & 0x3f)); }
      else {
        var cp = ((b & 0x07) << 18) | ((buf[i++] & 0x3f) << 12) | ((buf[i++] & 0x3f) << 6) | (buf[i++] & 0x3f);
        s += String.fromCharCode(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff));
      }
    }
    return s;
  }
  function u16(v) { return [(v >> 8) & 0xff, v & 0xff]; }
  function strBytes(s) { var b = utf8(s); return u16(b.length).concat(Array.prototype.slice.call(b)); }
  function encVarLen(n) {
    var out = [];
    do { var b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 0x80; out.push(b); } while (n > 0);
    return out;
  }
  function concatBytes(arrs) {
    var total = 0, i;
    for (i = 0; i < arrs.length; i++) total += arrs[i].length;
    var out = new Uint8Array(total), p = 0;
    for (i = 0; i < arrs.length; i++) { out.set(arrs[i], p); p += arrs[i].length; }
    return out;
  }
  function randId(n) {
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789', s = '';
    for (var i = 0; i < (n || 8); i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    return s;
  }
  function num(v, d) { var x = Number(v); return isFinite(x) ? x : d; }
  function str(v) { return (v === null || v === undefined) ? '' : String(v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ================= MQTT 3.1.1 over WebSocket 客户端 ================= */
  function MqttClient(url, clientId, opts) {
    opts = opts || {};
    this.url = url;
    this.clientId = clientId;
    this.keepalive = opts.keepalive || 60;
    this.ws = null;
    this.connected = false;
    this.onMessage = null;      // (topic, payloadString) => void
    this.onOpen = null;
    this.onClose = null;
    this.onError = null;
    this._buf = new Uint8Array(0);
    this._pingTimer = null;
    this._pktId = 1;
    this.state = 'closed';
  }

  MqttClient.prototype._send = function (bytes) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try { this.ws.send(bytes); return true; } catch (e) { return false; }
  };

  MqttClient.prototype.connect = function () {
    var self = this;
    return new Promise(function (resolve, reject) {
      var ws;
      try { ws = new WebSocket(self.url, 'mqtt'); } catch (e) { reject(e); return; }
      ws.binaryType = 'arraybuffer';
      self.ws = ws;
      self.state = 'connecting';
      var timer = setTimeout(function () {
        if (!self.connected) { try { ws.close(); } catch (e) { /* ignore */ } reject(new Error('连接超时')); }
      }, 12000);

      ws.onopen = function () {
        var body = concatBytes([
          new Uint8Array([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02]),
          new Uint8Array(u16(self.keepalive)),
          new Uint8Array(strBytes(self.clientId))
        ]);
        var fixed = new Uint8Array([0x10].concat(encVarLen(body.length)));
        if (!self._send(concatBytes([fixed, body]))) { clearTimeout(timer); reject(new Error('发送失败')); }
      };
      ws.onclose = function () {
        self.connected = false; self.state = 'closed';
        if (self._pingTimer) { clearInterval(self._pingTimer); self._pingTimer = null; }
        if (self.onClose) self.onClose();
        clearTimeout(timer);
      };
      ws.onerror = function (e) {
        self.state = 'error';
        if (self.onError) self.onError(e);
        clearTimeout(timer);
        reject(new Error('WebSocket 错误（服务器可能不可用）'));
      };
      ws.onmessage = function (ev) {
        var data = ev.data;
        var arr;
        if (data instanceof ArrayBuffer) arr = new Uint8Array(data);
        else if (data && data.buffer) arr = new Uint8Array(data.buffer);
        else if (typeof data === 'string') arr = utf8(data);
        else return;
        self._feed(arr, resolve, timer);
      };
    });
  };

  // MQTT 包可能分片/粘连，必须缓冲后循环解析
  MqttClient.prototype._feed = function (chunk, resolve, timer) {
    var merged = new Uint8Array(this._buf.length + chunk.length);
    merged.set(this._buf, 0); merged.set(chunk, this._buf.length);
    this._buf = merged;
    var off = 0;
    for (var guard = 0; guard < 200; guard++) {
      if (this._buf.length - off < 2) break;
      var type = this._buf[off] >> 4;
      // 解码变长长度
      var mult = 1, len = 0, i = off + 1, b, ok = false;
      for (var k = 0; k < 4 && i < this._buf.length; k++) {
        b = this._buf[i++];
        len += (b & 127) * mult;
        if ((b & 128) === 0) { ok = true; break; }
        mult *= 128;
      }
      if (!ok) break;
      var total = (i - off) + len;
      if (this._buf.length - off < total) break;   // 还没收全
      var pkt = this._buf.subarray(off, off + total);
      this._handle(type, pkt, i - off, len, resolve, timer);
      off += total;
    }
    this._buf = this._buf.subarray(off);
  };

  MqttClient.prototype._handle = function (type, pkt, hdrLen, bodyLen, resolve, timer) {
    var body = pkt.subarray(hdrLen);
    if (type === 2) {           // CONNACK
      var rc = body.length > 1 ? body[1] : 0;
      if (rc === 0) {
        this.connected = true; this.state = 'connected';
        clearTimeout(timer);
        var self = this;
        this._pingTimer = setInterval(function () { self._send(new Uint8Array([0xc0, 0x00])); }, 25000);
        if (this.onOpen) this.onOpen();
        if (resolve) { resolve(); resolve = null; }
      } else {
        clearTimeout(timer);
        if (this.onError) this.onError(new Error('CONNACK 返回码 ' + rc));
      }
    } else if (type === 3) {    // PUBLISH
      if (body.length < 2) return;
      var tlen = (body[0] << 8) | body[1];
      var topic = utf8dec(body, 2, tlen);
      var payload = utf8dec(body, 2 + tlen, body.length - 2 - tlen);
      if (this.onMessage) {
        try { this.onMessage(topic, payload); } catch (e) { /* ignore */ }
      }
    } else if (type === 9) {    // SUBACK
      this.subscribed = true;
    }
    // 13 = PINGRESP，忽略
  };

  MqttClient.prototype.subscribe = function (topic) {
    if (!this.connected) return false;
    var pid = this._pktId++ & 0xffff;
    var body = concatBytes([
      new Uint8Array(u16(pid)),
      new Uint8Array(strBytes(topic)),
      new Uint8Array([0])
    ]);
    return this._send(concatBytes([new Uint8Array([0x82].concat(encVarLen(body.length))), body]));
  };

  MqttClient.prototype.publish = function (topic, payload) {
    if (!this.connected) return false;
    var p = utf8(payload);
    var body = concatBytes([new Uint8Array(strBytes(topic)), p]);
    return this._send(concatBytes([new Uint8Array([0x30].concat(encVarLen(body.length))), body]));
  };

  MqttClient.prototype.close = function () {
    if (this._pingTimer) { clearInterval(this._pingTimer); this._pingTimer = null; }
    if (this.ws) { try { this.ws.close(); } catch (e) { /* ignore */ } }
    this.connected = false; this.state = 'closed'; this.ws = null;
  };




  /* ================= P2P 网络核心 v1.1 ================= */
  var MSG = {
    HELLO: 'hello', PING: 'ping', PONG: 'pong', LEAVE: 'leave',
    OFFER: 'offer', ANSWER: 'answer', ICE: 'ice',
    DATA: 'data', SNAP: 'snap', KICK: 'kick', REJECT: 'reject'
  };
  // 需要定向投递的消息（不检查会把房间里第三个人搅乱）
  var DIRECTED = { offer: 1, answer: 1, ice: 1, kick: 1, reject: 1 };

  function Peer(id, nick) {
    this.id = id;
    this.nick = nick || id;
    this.pc = null;
    this.dc = null;
    this.mode = 'connecting';   // connecting | p2p | relay
    this.lastSeen = Date.now();
    this.rtt = -1;
    this.state = null;
    this.joinedAt = Date.now();
  }

  // 房间号 -> topic：做 hash，避免 / + # 等特殊字符破坏 MQTT topic，
  // 同时把密码混进 hash，密码不对 = 进了另一个房间 = 天然隔离
  function roomTopic(room, pwd) {
    var key = String(room) + (pwd ? '#' + pwd : '');
    var h = 2166136261;
    for (var i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return PROTO + '/' + h.toString(36) + '/' + String(room).replace(/[^\w\u4e00-\u9fa5-]/g, '').slice(0, 12);
  }

  function P2PNet(ext) {
    this.ext = ext;
    this.mqtt = null;
    this.room = '';
    this.pwd = '';
    this.nick = '';
    this.myId = '';
    this.peers = {};
    this.status = '未连接';
    this.serverName = '';
    this.errorText = '';
    this.channels = [];
    this.shared = {};
    this.zones = {};          // 分区 -> { 变量名: 值 }
    this.zoneMode = {};       // 分区 -> 'local' | 'sync'
    this.autoSync = true;
    this.netMode = 'auto';
    this.lastEvent = { join: '', leave: '', varName: '', zone: '', evt: '', evtData: '' };
    this.stats = { sent: 0, recv: 0, msgs: 0 };
    this.lastSend = { ok: false, count: 0 };
    this.pendingOut = [];     // 未连接时排队的待发消息
    this.autoReconnect = false;
    this.locked = false;
    this.maxPeers = 0;
    this._heartbeat = null;
    this._checkTimer = null;
    this._pendingIce = {};
    this._helloTimer = null;
    this._reconnectTimer = null;
    this._seq = 0;
    this._seen = {};          // 消息去重
    this._seenOrder = [];
    this._readyWaiters = [];
  }

  P2PNet.prototype._rt = function () {
    try { return (Scratch.vm && Scratch.vm.runtime) ? Scratch.vm.runtime : null; } catch (e) { return null; }
  };

  P2PNet.prototype._hat = function (opcode) {
    var rt = this._rt();
    if (!rt) return;
    var full = EXT_ID + '_' + opcode;
    try {
      if (rt.startHats) { rt.startHats(full); return; }
    } catch (e) { /* ignore */ }
    try {
      if (rt._hats && rt._hats[full]) rt._hats[full]();
    } catch (e) { /* ignore */ }
  };

  /* ---------- 加入 / 离开 ---------- */
  P2PNet.prototype.join = function (room, nick, serverName, pwd) {
    var self = this;
    this.leave();
    this.room = String(room || '').trim();
    this.pwd = String(pwd || '');
    this.nick = String(nick || '玩家');
    this.serverName = serverName || DEFAULT_SERVER;
    var url = SERVERS[this.serverName] || this.serverName;
    if (!this.room) {
      this.status = '失败'; this.errorText = '房间号不能为空';
      return Promise.reject(new Error(this.errorText));
    }
    this.myId = randId(6);
    this.status = '连接中';
    this.errorText = '';
    this._seq = 0;
    this._seen = {};
    this._seenOrder = [];

    var cid = 'stp2p-' + this.myId + '-' + randId(4);
    this.mqtt = new MqttClient(url, cid);
    this.mqtt.onMessage = function (t, p) { self._onSignal(p); };
    this.mqtt.onClose = function () {
      if (self.status === '已连接' || self.status === '连接中') {
        self.status = '未连接';
        self._hat('onDisconnected');
        self._tryReconnect();
      }
    };
    this.mqtt.onError = function (e) {
      self.status = '失败';
      self.errorText = String(e && e.message ? e.message : e);
    };

    return this.mqtt.connect().then(function () {
      self.mqtt.subscribe(self.topic());
      self.status = '已连接';
      self._announce();          // 立即广播 HELLO
      self._startHelloRepeat();  // 前 8 秒每秒补发，确保被已有成员发现
      self._startTimers();
      self._flushOut();          // 补发排队期间攒下的消息
      self._fireReady();
      self._hat('onConnected');
      return self.myId;
    }).catch(function (e) {
      self.status = '失败';
      self.errorText = String(e && e.message ? e.message : e);
      if (self.mqtt) { self.mqtt.close(); self.mqtt = null; }
      self._fireReady();
      throw e;
    });
  };

  P2PNet.prototype.topic = function () { return roomTopic(this.room, this.pwd); };

  P2PNet.prototype._announce = function () {
    this._sendSignal({ t: MSG.HELLO, id: this.myId, nick: this.nick });
  };

  // 新人进房时，已有成员可能正忙或消息丢失；前 8 秒重复打招呼可显著提高组网成功率
  P2PNet.prototype._startHelloRepeat = function () {
    var self = this;
    this._stopHelloRepeat();
    var n = 0;
    this._helloTimer = setInterval(function () {
      if (self.status !== '已连接') { self._stopHelloRepeat(); return; }
      n++;
      self._announce();
      if (n >= 8) self._stopHelloRepeat();
    }, 1000);
  };
  P2PNet.prototype._stopHelloRepeat = function () {
    if (this._helloTimer) { clearInterval(this._helloTimer); this._helloTimer = null; }
  };

  P2PNet.prototype._tryReconnect = function () {
    var self = this;
    if (!this.autoReconnect || !this.room) return;
    if (this._reconnectTimer) return;
    this._reconnectTimer = setTimeout(function () {
      self._reconnectTimer = null;
      if (!self.autoReconnect || !self.room) return;
      if (self.status === '已连接') return;
      self.join(self.room, self.nick, self.serverName, self.pwd).catch(function () { });
    }, 3000);
  };

  P2PNet.prototype.leave = function () {
    this._stopHelloRepeat();
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
    if (this.mqtt && this.mqtt.connected && this.room) {
      try { this._sendSignal({ t: MSG.LEAVE, id: this.myId }); } catch (e) { /* ignore */ }
    }
    this._stopTimers();
    for (var id in this.peers) this._closePeer(this.peers[id]);
    this.peers = {};
    if (this.mqtt) { this.mqtt.close(); this.mqtt = null; }
    this.status = '未连接';
    this.room = '';
    this._fireReady();
  };

  /* ---------- 等待就绪 ---------- */
  P2PNet.prototype.fireReady = function () { this._fireReady(); };
  P2PNet.prototype._fireReady = function () {
    var w = this._readyWaiters;
    this._readyWaiters = [];
    for (var i = 0; i < w.length; i++) {
      try { w[i](this.status === '已连接'); } catch (e) { /* ignore */ }
    }
  };
  // 供「等待直到已连接」积木使用：超时返回 false，不阻塞脚本
  P2PNet.prototype.waitReady = function (timeoutMs) {
    var self = this;
    if (this.status === '已连接') return Promise.resolve(true);
    if (this.status === '失败') return Promise.resolve(false);
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (v) {
        if (done) return; done = true;
        clearTimeout(timer);
        var i = self._readyWaiters.indexOf(waiter);
        if (i >= 0) self._readyWaiters.splice(i, 1);
        resolve(v);
      };
      var waiter = finish;
      self._readyWaiters.push(waiter);
      var timer = setTimeout(function () { finish(self.status === '已连接'); }, Math.max(0, num(timeoutMs, 10000)));
    });
  };

  /* ---------- 定时器 ---------- */
  P2PNet.prototype._startTimers = function () {
    var self = this;
    this._stopTimers();
    this._heartbeat = setInterval(function () {
      if (self.status !== '已连接') return;
      self._sendSignal({ t: MSG.PING, id: self.myId, nick: self.nick, ts: Date.now() });
      for (var id in self.peers) {
        var p = self.peers[id];
        if (p.dc && p.dc.readyState === 'open') {
          try { p.dc.send(JSON.stringify({ t: MSG.PING, id: self.myId, ts: Date.now() })); } catch (e) { /* ignore */ }
        }
      }
    }, 3000);
    this._checkTimer = setInterval(function () {
      var now = Date.now();
      for (var id in self.peers) {
        var p = self.peers[id];
        if (now - p.lastSeen > 12000) {
          self._closePeer(p);
          delete self.peers[id];
          self.lastEvent.leave = id;
          self._hat('onPeerLeave');
        } else if (p.mode === 'connecting' && now - p.lastSeen > 6000 && self.netMode !== 'p2p') {
          p.mode = 'relay';
        }
      }
      // 房主定期给全员发共享变量快照，修复中途掉线者的数据偏差
      if (self.isHost() && Object.keys(self.shared).length) {
        for (var id2 in self.peers) {
          var q = self.peers[id2];
          if (now - (q._lastSnap || 0) > 8000) {
            q._lastSnap = now;
            self._sendTo(q, { t: MSG.SNAP, id: self.myId, vars: self.shared });
          }
        }
      }
    }, 2000);
  };
  P2PNet.prototype._stopTimers = function () {
    if (this._heartbeat) { clearInterval(this._heartbeat); this._heartbeat = null; }
    if (this._checkTimer) { clearInterval(this._checkTimer); this._checkTimer = null; }
  };

  /* ---------- 信令 ---------- */
  P2PNet.prototype._sendSignal = function (obj) {
    if (!this.mqtt || !this.mqtt.connected) return false;
    try {
      var ok = this.mqtt.publish(this.topic(), JSON.stringify(obj));
      if (ok) this.stats.sent += JSON.stringify(obj).length;
      return ok;
    } catch (e) { return false; }
  };

  P2PNet.prototype._dedup = function (mid) {
    if (!mid) return false;             // 没有序号就不去重
    if (this._seen[mid]) return true;   // 已处理过
    this._seen[mid] = 1;
    this._seenOrder.push(mid);
    if (this._seenOrder.length > 400) {
      var old = this._seenOrder.shift();
      delete this._seen[old];
    }
    return false;
  };

  P2PNet.prototype._onSignal = function (raw) {
    var m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || !m.id || m.id === this.myId) return;
    var peer = this.peers[m.id];
    var now = Date.now();

    /* --- 打招呼 / 心跳 --- */
    if (m.t === MSG.HELLO || m.t === MSG.PING) {
      var isNew = false;
      if (!peer) {
        // 房间锁定或已满：直接拒绝，不登记
        if (this.locked || (this.maxPeers > 0 && this.peerCount() >= this.maxPeers)) {
          this._sendSignal({
            t: MSG.REJECT, id: this.myId, to: m.id,
            reason: this.locked ? '房间已锁定' : '房间已满（上限' + this.maxPeers + '人）'
          });
          return;
        }
        isNew = true;
        peer = new Peer(m.id, m.nick || m.id);
        this.peers[m.id] = peer;
        this.lastEvent.join = m.id;
        if (m.t === MSG.HELLO) this._hat('onPeerJoin');
      }
      peer.lastSeen = now;
      if (m.nick) peer.nick = m.nick;
      if (m.t === MSG.HELLO) {
        this._sendSignal({ t: MSG.PING, id: this.myId, nick: this.nick, ts: now });
        if (this.isHost()) {
          this._sendSnapshot(m.id);
          this._sendZones(m.id);
        }
      }
      if (isNew && this.myId < m.id) this._initiate(peer);
      if (m.t === MSG.PING && m.ts && (now - (peer._lastPong || 0)) > 1000) {
        peer._lastPong = now;
        this._sendTo(peer, { t: MSG.PONG, id: this.myId, ts: m.ts });
      }
      return;
    }

    if (m.t === MSG.LEAVE) {
      if (peer) {
        this._closePeer(peer);
        delete this.peers[m.id];
        this.lastEvent.leave = m.id;
        this._hat('onPeerLeave');
      }
      return;
    }

    /* --- 踢人 / 拒绝：必须定向 --- */
    if (m.t === MSG.KICK || m.t === MSG.REJECT) {
      if (m.to !== this.myId) return;
      this.errorText = m.reason || (m.t === MSG.KICK ? '你已被房主踢出房间' : '无法加入房间');
      var roomKeep = this.room;
      this._stopHelloRepeat();
      this._stopTimers();
      for (var id in this.peers) this._closePeer(this.peers[id]);
      this.peers = {};
      if (this.mqtt) { this.mqtt.close(); this.mqtt = null; }
      this.status = m.t === MSG.KICK ? '被移出' : '失败';
      this.room = '';
      this._hat('onKicked');
      return;
    }

    /* --- 应用数据（不要求成员已登记） --- */
    if (m.t === MSG.DATA || m.t === MSG.SNAP) {
      if (m.to && m.to !== this.myId) return;
      if (this._dedup(m.i)) return;
      this.stats.recv += String(raw).length;
      if (m.t === MSG.SNAP) {
        for (var k in m.vars) this.shared[k] = m.vars[k];
        this._hat('onVarChange');
        return;
      }
      this._onData(m.id, m.d);
      return;
    }

    /* --- 握手定向消息 --- */
    if (DIRECTED[m.t]) {
      if (m.to !== this.myId) return;
      if (!peer) { peer = new Peer(m.id, m.nick || m.id); this.peers[m.id] = peer; }
    }
    if (!peer) return;
    peer.lastSeen = now;

    if (m.t === MSG.PONG) {
      if (m.ts) peer.rtt = Math.max(0, now - m.ts);
      return;
    }
    if (m.t === MSG.OFFER) { this._handleOffer(peer, m); return; }
    if (m.t === MSG.ANSWER) {
      if (peer.pc && peer.pc.signalingState !== 'stable') {
        try { peer.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); } catch (e) { /* ignore */ }
      }
      return;
    }
    if (m.t === MSG.ICE) {
      if (!m.cand) return;
      if (!peer.pc || !peer.pc.remoteDescription) {
        (this._pendingIce[m.id] = this._pendingIce[m.id] || []).push(m.cand);
        return;
      }
      try { peer.pc.addIceCandidate(m.cand); } catch (e) { /* ignore */ }
    }
  };

  /* ---------- WebRTC ---------- */
  P2PNet.prototype._iceConfig = function () {
    var preset = ICE_PRESETS[this.ext.icePreset] || ICE_PRESETS['自动（推荐）'];
    return { iceServers: preset, iceCandidatePoolSize: 2 };
  };

  P2PNet.prototype._newPC = function (peer) {
    var self = this;
    var pc;
    try { pc = new RTCPeerConnection(this._iceConfig()); } catch (e) { return null; }
    peer.pc = pc;
    pc.onicecandidate = function (ev) {
      if (ev && ev.candidate) {
        self._sendSignal({
          t: MSG.ICE, id: self.myId, to: peer.id,
          cand: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate
        });
      }
    };
    pc.ondatachannel = function (ev) { self._bindDC(peer, ev.channel); };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') peer.mode = 'relay';
    };
    return pc;
  };

  P2PNet.prototype._bindDC = function (peer, dc) {
    var self = this;
    peer.dc = dc;
    try {
      dc.binaryType = 'string';
      dc.onopen = function () { peer.mode = 'p2p'; peer.lastSeen = Date.now(); };
      dc.onclose = function () { peer.mode = 'relay'; };
      dc.onmessage = function (ev) {
        var m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        self.stats.recv += String(ev.data).length;
        if (m.t === MSG.PING) { self._sendTo(peer, { t: MSG.PONG, id: self.myId, ts: m.ts }); return; }
        if (m.t === MSG.PONG) { if (m.ts) peer.rtt = Math.max(0, Date.now() - m.ts); return; }
        if (m.t === MSG.SNAP) {
          for (var k in m.vars) self.shared[k] = m.vars[k];
          self._hat('onVarChange');
          return;
        }
        if (m.t === MSG.DATA) {
          if (self._dedup(m.i)) return;
          self._onData(peer.id, m.d);
        }
      };
    } catch (e) { /* ignore */ }
  };

  P2PNet.prototype._initiate = function (peer) {
    if (this.netMode === 'relay') { peer.mode = 'relay'; return; }
    var self = this;
    var pc = peer.pc || this._newPC(peer);
    if (!pc) { peer.mode = 'relay'; return; }
    var dc;
    try { dc = pc.createDataChannel('stp2p', { ordered: true }); } catch (e) { peer.mode = 'relay'; return; }
    this._bindDC(peer, dc);
    pc.createOffer().then(function (offer) { return pc.setLocalDescription(offer); })
      .then(function () {
        self._sendSignal({ t: MSG.OFFER, id: self.myId, to: peer.id, sdp: pc.localDescription.sdp });
      }).catch(function () { peer.mode = 'relay'; });
  };

  P2PNet.prototype._handleOffer = function (peer, m) {
    var self = this;
    if (this.netMode === 'relay') { peer.mode = 'relay'; return; }
    var pc = peer.pc || this._newPC(peer);
    if (!pc) { peer.mode = 'relay'; return; }
    pc.setRemoteDescription({ type: 'offer', sdp: m.sdp })
      .then(function () { return pc.createAnswer(); })
      .then(function (ans) { return pc.setLocalDescription(ans); })
      .then(function () {
        self._sendSignal({ t: MSG.ANSWER, id: self.myId, to: peer.id, sdp: pc.localDescription.sdp });
        var pend = self._pendingIce[peer.id];
        if (pend) {
          for (var i = 0; i < pend.length; i++) { try { pc.addIceCandidate(pend[i]); } catch (e) { /* ignore */ } }
          delete self._pendingIce[peer.id];
        }
      }).catch(function () { peer.mode = 'relay'; });
  };

  P2PNet.prototype._closePeer = function (peer) {
    try { if (peer.dc) peer.dc.close(); } catch (e) { /* ignore */ }
    try { if (peer.pc) peer.pc.close(); } catch (e) { /* ignore */ }
    peer.dc = null; peer.pc = null;
  };

  P2PNet.prototype._canP2P = function (peer) {
    return this.netMode !== 'relay' && peer.dc && peer.dc.readyState === 'open';
  };

  /* ---------- 发送 ---------- */
  P2PNet.prototype._sendTo = function (peer, obj) {
    obj.i = this.myId + ':' + (++this._seq);
    if (this._canP2P(peer)) {
      try {
        var s = JSON.stringify(obj);
        peer.dc.send(s);
        this.stats.sent += s.length;
        return true;
      } catch (e) { /* 落到中继 */ }
    }
    var relay = { t: obj.t, id: this.myId, to: peer.id, i: obj.i };
    if (obj.t === MSG.DATA) relay.d = obj.d;
    if (obj.t === MSG.SNAP) relay.vars = obj.vars;
    if (obj.t === MSG.PONG) relay.ts = obj.ts;
    return this._sendSignal(relay);
  };

  // 关键修复：直接广播到房间 topic，不再依赖 peers 列表是否已有成员；
  // 未连接时排队，连上后自动补发，绝不静默丢消息
  P2PNet.prototype._sendRoom = function (payload) {
    if (!payload.id) payload.id = this.myId;
    if (!payload.i) payload.i = this.myId + ':' + (++this._seq);
    if (this.status !== '已连接') {
      if (this.pendingOut.length < 200) {
        // 入队时清空 id/i，让补发阶段按真实身份重新生成
        var q = { t: payload.t, id: payload.id, d: payload.d, to: payload.to };
        q.i = payload.i;
        this.pendingOut.push(q);
      }
      return false;
    }
    return this._sendSignal(payload);
  };

  P2PNet.prototype._flushOut = function () {
    if (this.status !== '已连接') return;
    var q = this.pendingOut;
    this.pendingOut = [];
    for (var i = 0; i < q.length; i++) {
      var p = q[i];
      // 入队时还没拿到 myId，补发前必须补全发送者 ID 与序号，
      // 否则接收方会因 id 为空而把消息丢弃
      if (!p.id) p.id = this.myId;
      if (!p.i || p.i.charAt(0) === ':') p.i = this.myId + ':' + (++this._seq);
      this._sendSignal(p);
    }
  };

  P2PNet.prototype.broadcast = function (text) {
    var ok = this._sendRoom({
      t: MSG.DATA, id: this.myId, i: this.myId + ':' + (++this._seq),
      d: { k: 'msg', v: text }
    });
    this.lastSend = { ok: ok, count: ok ? Math.max(1, this.peerCount() - 1) : 0 };
    return this.lastSend.count;
  };

  P2PNet.prototype.sendTo = function (id, text) {
    var payload = {
      t: MSG.DATA, id: this.myId, i: this.myId + ':' + (++this._seq),
      to: id, d: { k: 'msg', v: text }
    };
    var p = this.peers[id];
    if (p && this._canP2P(p)) {
      this.lastSend = { ok: this._sendTo(p, payload), count: 1 };
      return this.lastSend.ok;
    }
    var ok = this._sendRoom(payload);
    this.lastSend = { ok: ok, count: ok ? 1 : 0 };
    return ok;
  };

  P2PNet.prototype.emitEvent = function (name, data) {
    return this._sendRoom({
      t: MSG.DATA, id: this.myId, i: this.myId + ':' + (++this._seq),
      d: { k: 'evt', n: name, v: str(data) }
    });
  };

  P2PNet.prototype._onData = function (fromId, d) {
    if (!d) return;
    this.stats.msgs++;
    if (d.k === 'msg') {
      this.channels.push({ from: fromId, text: str(d.v), time: Date.now() });
      if (this.channels.length > 200) this.channels.shift();
      this._hat('onMessage');
      return;
    }
    if (d.k === 'evt') {
      this.lastEvent.evt = str(d.n);
      this.lastEvent.evtData = str(d.v);
      this._hat('onEvent');
      return;
    }
    if (d.k === 'var') {
      this.shared[d.n] = d.v;
      this.lastEvent.varName = d.n;
      this._hat('onVarChange');
      return;
    }
    if (d.k === 'del') {
      delete this.shared[d.n];
      this.lastEvent.varName = d.n;
      this._hat('onVarChange');
      return;
    }
    if (d.k === 'zone') { this._onZoneData(d); return; }
    if (d.k === 'state') {
      var p = this.peers[fromId];
      if (!p) { p = new Peer(fromId, fromId); this.peers[fromId] = p; }
      p.lastSeen = Date.now();
      p.state = { x: num(d.x, 0), y: num(d.y, 0), data: str(d.d) };
      return;
    }
  };

  /* ---------- 区域变量 ---------- */
  P2PNet.prototype._zone = function (z) {
    var key = str(z);
    if (!this.zones[key]) this.zones[key] = {};
    return this.zones[key];
  };

  P2PNet.prototype._zonePayload = function (op, z, n, v, vars) {
    var d = { k: 'zone', op: op, z: z };
    if (n !== undefined) d.n = n;
    if (v !== undefined) d.v = v;
    if (vars !== undefined) d.vars = vars;
    return {
      t: MSG.DATA, id: this.myId, i: this.myId + ':' + (++this._seq), d: d
    };
  };

  P2PNet.prototype.zoneSet = function (z, n, v, sync) {
    this._zone(z)[n] = v;
    this.lastEvent.zone = str(z);
    this.lastEvent.varName = str(n);
    this._hat('onZoneChange');
    if (sync) {
      var ok = this._sendRoom(this._zonePayload('set', z, n, v));
      return ok ? Math.max(1, this.peerCount() - 1) : 0;
    }
    return 0;
  };

  P2PNet.prototype.zoneDel = function (z, n, sync) {
    delete this._zone(z)[n];
    this.lastEvent.zone = str(z);
    this.lastEvent.varName = str(n);
    this._hat('onZoneChange');
    if (sync) {
      var ok = this._sendRoom(this._zonePayload('del', z, n));
      return ok ? 1 : 0;
    }
    return 0;
  };

  P2PNet.prototype.zoneClear = function (z, sync) {
    this.zones[str(z)] = {};
    this.lastEvent.zone = str(z);
    this._hat('onZoneChange');
    if (sync) { this._sendRoom(this._zonePayload('clear', z)); return 1; }
    return 0;
  };

  P2PNet.prototype.zoneDrop = function (z, sync) {
    delete this.zones[str(z)];
    delete this.zoneMode[str(z)];
    this.lastEvent.zone = str(z);
    this._hat('onZoneChange');
    if (sync) { this._sendRoom(this._zonePayload('drop', z)); return 1; }
    return 0;
  };

  P2PNet.prototype._onZoneData = function (d) {
    var z = str(d.z);
    var changed = false;
    if (d.op === 'set') { this._zone(z)[d.n] = d.v; changed = true; }
    else if (d.op === 'del') { delete this._zone(z)[d.n]; changed = true; }
    else if (d.op === 'clear') { this.zones[z] = {}; changed = true; }
    else if (d.op === 'drop') { delete this.zones[z]; changed = true; }
    else if (d.op === 'sync') { this.zones[z] = d.vars || {}; changed = true; }
    if (changed) {
      this.lastEvent.zone = z;
      this.lastEvent.varName = str(d.n || '');
      this._hat('onZoneChange');
    }
  };

  // 把整个分区打包推送给全员（新成员加入或手动同步时调用）
  P2PNet.prototype.syncZone = function (z) {
    var vars = this.zones[str(z)] || {};
    var ok = this._sendRoom(this._zonePayload('sync', z, undefined, undefined, vars));
    return ok ? Math.max(1, this.peerCount() - 1) : 0;
  };

  P2PNet.prototype._sendZones = function (toId) {
    var p = this.peers[toId];
    if (!p) return;
    for (var z in this.zones) {
      if (this.zoneMode[z] !== 'sync') continue;
      this._sendTo(p, this._zonePayload('sync', z, undefined, undefined, this.zones[z]));
    }
  };

  /* ---------- 共享变量 ---------- */
  P2PNet.prototype.setShared = function (name, value) {
    this.shared[name] = value;
    this.lastEvent.varName = name;
    this._hat('onVarChange');
    if (!this.autoSync) return 0;
    var ok = this._sendRoom({
      t: MSG.DATA, id: this.myId, i: this.myId + ':' + (++this._seq),
      d: { k: 'var', n: name, v: value }
    });
    return ok ? Math.max(1, this.peerCount() - 1) : 0;
  };

  P2PNet.prototype.delShared = function (name) {
    delete this.shared[name];
    this.lastEvent.varName = name;
    this._hat('onVarChange');
    var ok = this._sendRoom({
      t: MSG.DATA, id: this.myId, i: this.myId + ':' + (++this._seq),
      d: { k: 'del', n: name }
    });
    return ok ? 1 : 0;
  };

  P2PNet.prototype._sendSnapshot = function (toId) {
    var p = this.peers[toId];
    if (!p) return;
    this._sendTo(p, { t: MSG.SNAP, id: this.myId, vars: this.shared });
  };

  P2PNet.prototype.broadcastState = function (x, y, data) {
    var ok = this._sendRoom({
      t: MSG.DATA, id: this.myId, i: this.myId + ':' + (++this._seq),
      d: { k: 'state', x: num(x, 0), y: num(y, 0), d: str(data) }
    });
    return ok ? Math.max(1, this.peerCount() - 1) : 0;
  };

  /* ---------- 房间管理 ---------- */
  P2PNet.prototype.isHost = function () {
    var host = this.myId;
    for (var id in this.peers) { if (id < host) host = id; }
    return host === this.myId;
  };
  P2PNet.prototype.hostId = function () {
    var host = this.myId;
    for (var id in this.peers) { if (id < host) host = id; }
    return host;
  };
  P2PNet.prototype.peerCount = function () {
    var n = 1;
    for (var id in this.peers) n++;
    return n;
  };
  P2PNet.prototype.peerIds = function () {
    var out = [this.myId];
    for (var id in this.peers) out.push(id);
    out.sort();
    return out;
  };
  // 我的序号：按 ID 排序后的位次（1 开始），可用于分配角色/出生点
  P2PNet.prototype.myIndex = function () {
    var ids = this.peerIds();
    for (var i = 0; i < ids.length; i++) if (ids[i] === this.myId) return i + 1;
    return 1;
  };
  P2PNet.prototype.peerNicks = function () {
    var ids = this.peerIds(), out = [];
    for (var i = 0; i < ids.length; i++) {
      out.push(ids[i] === this.myId ? this.nick : (this.peers[ids[i]] ? this.peers[ids[i]].nick : ids[i]));
    }
    return out;
  };
  P2PNet.prototype.idByNick = function (nick) {
    for (var id in this.peers) if (this.peers[id].nick === nick) return id;
    return '';
  };
  P2PNet.prototype.kick = function (id) {
    if (!this.isHost()) return false;
    var ok = this._sendSignal({ t: MSG.KICK, id: this.myId, to: id, reason: '你已被房主踢出房间' });
    if (ok && this.peers[id]) {
      this._closePeer(this.peers[id]);
      delete this.peers[id];
    }
    return ok;
  };


  /* ================= 扩展主体 ================= */
  var P2PExtension = function () {
    this.net = new P2PNet(this);
    this.icePreset = '自动（推荐）';
    this._lastError = '';
    this.lastNick = '玩家';
  };

  P2PExtension.prototype.getInfo = function () {
    return {
      id: EXT_ID,
      name: 'ST工作室：STP2P服务器 v1.1.0',
      color1: '#4FC3F7',
      color2: '#0288D1',
      color3: '#01579B',
      blockIconURI: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj4KICA8Y2lyY2xlIGN4PSIxMSIgY3k9IjEyIiByPSI1IiBmaWxsPSIjNEZDM0Y3Ii8+CiAgPGNpcmNsZSBjeD0iMjkiIGN5PSIxMiIgcj0iNSIgZmlsbD0iIzAyODhEMSIvPgogIDxjaXJjbGUgY3g9IjIwIiBjeT0iMjgiIHI9IjUiIGZpbGw9IiMwMTU3OUIiLz4KICA8cGF0aCBkPSJNMTEgMTIgTDI5IDEyIEwyMCAyOCBaIiBmaWxsPSJub25lIiBzdHJva2U9IiNCM0U1RkMiIHN0cm9rZS13aWR0aD0iMS43IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHJlY3QgeD0iNCIgeT0iMzMiIHdpZHRoPSI4IiBoZWlnaHQ9IjUiIHJ4PSIxIiBmaWxsPSIjNEZDM0Y3IiBvcGFjaXR5PSIwLjgiLz4KICA8cmVjdCB4PSIxNCIgeT0iMzMiIHdpZHRoPSI4IiBoZWlnaHQ9IjUiIHJ4PSIxIiBmaWxsPSIjMDI4OEQxIiBvcGFjaXR5PSIwLjgiLz4KICA8cmVjdCB4PSIyNCIgeT0iMzMiIHdpZHRoPSI4IiBoZWlnaHQ9IjUiIHJ4PSIxIiBmaWxsPSIjMDE1NzlCIiBvcGFjaXR5PSIwLjgiLz4KPC9zdmc+Cg==',
      docsURI: 'https://extensions.turbowarp.org/',
      blocks: [
        /* ===== 一、连接与房间 ===== */
        {
          opcode: 'joinRoom', blockType: BlockType.COMMAND,
          text: '加入房间 [ROOM] 昵称 [NICK]',
          arguments: {
            ROOM: { type: ArgumentType.STRING, defaultValue: 'st-room-8848' },
            NICK: { type: ArgumentType.STRING, defaultValue: '玩家1' }
          }
        },
        {
          opcode: 'joinRoomPwd', blockType: BlockType.COMMAND,
          text: '加入房间 [ROOM] 昵称 [NICK] 密码 [PWD]',
          arguments: {
            ROOM: { type: ArgumentType.STRING, defaultValue: 'st-room-8848' },
            NICK: { type: ArgumentType.STRING, defaultValue: '玩家1' },
            PWD: { type: ArgumentType.STRING, defaultValue: '' }
          }
        },
        {
          opcode: 'joinRoomServer', blockType: BlockType.COMMAND,
          text: '加入房间 [ROOM] 昵称 [NICK] 服务器 [SERVER]',
          arguments: {
            ROOM: { type: ArgumentType.STRING, defaultValue: 'st-room-8848' },
            NICK: { type: ArgumentType.STRING, defaultValue: '玩家1' },
            SERVER: { type: ArgumentType.STRING, menu: 'serverMenu', defaultValue: DEFAULT_SERVER }
          }
        },
        {
          opcode: 'joinRoomUrl', blockType: BlockType.COMMAND,
          text: '加入房间 [ROOM] 昵称 [NICK] 用自定义服务器地址 [URL]',
          arguments: {
            ROOM: { type: ArgumentType.STRING, defaultValue: 'st-room-8848' },
            NICK: { type: ArgumentType.STRING, defaultValue: '玩家1' },
            URL: { type: ArgumentType.STRING, defaultValue: 'wss://broker.emqx.io:8084/mqtt' }
          }
        },
        {
          opcode: 'waitReady', blockType: BlockType.COMMAND,
          text: '等待直到联机就绪 最多等 [SEC] 秒',
          arguments: { SEC: { type: ArgumentType.NUMBER, defaultValue: 10 } }
        },
        {
          opcode: 'leaveRoom', blockType: BlockType.COMMAND, text: '离开房间'
        },
        {
          opcode: 'setAutoReconnect', blockType: BlockType.COMMAND,
          text: '断线自动重连 [ON]',
          arguments: { ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' } }
        },
        { opcode: 'onConnected', blockType: BlockType.HAT, text: '当成功加入房间时' },
        { opcode: 'onDisconnected', blockType: BlockType.HAT, text: '当连接断开时' },
        { opcode: 'onKicked', blockType: BlockType.HAT, text: '当被踢出或无法加入时' },
        { opcode: 'isConnected', blockType: BlockType.BOOLEAN, text: '已连接到房间？' },
        { opcode: 'connStatus', blockType: BlockType.REPORTER, text: '连接状态' },
        { opcode: 'lastError', blockType: BlockType.REPORTER, text: '最近的错误信息' },
        { opcode: 'myId', blockType: BlockType.REPORTER, text: '我的联机 ID' },
        { opcode: 'myNick', blockType: BlockType.REPORTER, text: '我的昵称' },
        { opcode: 'myIndex', blockType: BlockType.REPORTER, text: '我的序号（第几个）' },
        { opcode: 'currentRoom', blockType: BlockType.REPORTER, text: '当前房间号' },
        { opcode: 'peerCount', blockType: BlockType.REPORTER, text: '房间内人数' },
        {
          opcode: 'peerIds', blockType: BlockType.REPORTER,
          text: '全部成员 ID 用 [SEP] 连接',
          arguments: { SEP: { type: ArgumentType.STRING, defaultValue: ',' } }
        },
        {
          opcode: 'peerNicks', blockType: BlockType.REPORTER,
          text: '全部成员昵称 用 [SEP] 连接',
          arguments: { SEP: { type: ArgumentType.STRING, defaultValue: ',' } }
        },
        {
          opcode: 'nickOf', blockType: BlockType.REPORTER,
          text: '成员 [ID] 的昵称',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        {
          opcode: 'idOfNick', blockType: BlockType.REPORTER,
          text: '昵称 [NICK] 对应的 ID',
          arguments: { NICK: { type: ArgumentType.STRING, defaultValue: '玩家1' } }
        },
        { opcode: 'isHost', blockType: BlockType.BOOLEAN, text: '我是房主？' },
        { opcode: 'hostId', blockType: BlockType.REPORTER, text: '房主 ID' },
        {
          opcode: 'setLocked', blockType: BlockType.COMMAND,
          text: '锁定房间 [ON]（锁定后新人无法加入）',
          arguments: { ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' } }
        },
        {
          opcode: 'setMaxPeers', blockType: BlockType.COMMAND,
          text: '设置房间人数上限 [N]（0=不限）',
          arguments: { N: { type: ArgumentType.NUMBER, defaultValue: 0 } }
        },
        {
          opcode: 'kickPeer', blockType: BlockType.COMMAND,
          text: '踢出成员 [ID]',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        { opcode: 'genRoomId', blockType: BlockType.REPORTER, text: '生成随机房间号' },

        /* ===== 二、消息收发 ===== */
        '---',
        {
          opcode: 'broadcast', blockType: BlockType.COMMAND,
          text: '广播消息 [TEXT]',
          arguments: { TEXT: { type: ArgumentType.STRING, defaultValue: '大家好' } }
        },
        {
          opcode: 'sendToId', blockType: BlockType.COMMAND,
          text: '给成员 [ID] 发消息 [TEXT]',
          arguments: {
            ID: { type: ArgumentType.STRING, defaultValue: '' },
            TEXT: { type: ArgumentType.STRING, defaultValue: '你好' }
          }
        },
        {
          opcode: 'sendToNick', blockType: BlockType.COMMAND,
          text: '给昵称 [NICK] 发消息 [TEXT]',
          arguments: {
            NICK: { type: ArgumentType.STRING, defaultValue: '玩家2' },
            TEXT: { type: ArgumentType.STRING, defaultValue: '你好' }
          }
        },
        { opcode: 'onMessage', blockType: BlockType.HAT, text: '当收到消息时' },
        { opcode: 'lastMsg', blockType: BlockType.REPORTER, text: '最新消息内容' },
        { opcode: 'lastMsgFrom', blockType: BlockType.REPORTER, text: '最新消息发送者 ID' },
        { opcode: 'lastMsgNick', blockType: BlockType.REPORTER, text: '最新消息发送者昵称' },
        { opcode: 'lastSendOk', blockType: BlockType.BOOLEAN, text: '上次消息发送成功？' },
        { opcode: 'lastSendCount', blockType: BlockType.REPORTER, text: '上次消息送达人数' },
        { opcode: 'msgQueueLen', blockType: BlockType.REPORTER, text: '待处理消息数量' },
        { opcode: 'popMsg', blockType: BlockType.REPORTER, text: '取出最早一条消息（JSON）' },
        { opcode: 'clearMsg', blockType: BlockType.COMMAND, text: '清空消息队列' },

        /* ===== 三、自定义事件（联机最实用） ===== */
        '---',
        {
          opcode: 'emitEvent', blockType: BlockType.COMMAND,
          text: '广播事件 [NAME] 数据 [DATA]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '开始游戏' },
            DATA: { type: ArgumentType.STRING, defaultValue: '' }
          }
        },
        { opcode: 'onEvent', blockType: BlockType.HAT, text: '当收到事件时' },
        { opcode: 'lastEventName', blockType: BlockType.REPORTER, text: '最新事件名' },
        { opcode: 'lastEventData', blockType: BlockType.REPORTER, text: '最新事件数据' },

        /* ===== 四、共享变量 ===== */
        '---',
        {
          opcode: 'setVar', blockType: BlockType.COMMAND,
          text: '设置共享变量 [NAME] 为 [VALUE]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '分数' },
            VALUE: { type: ArgumentType.STRING, defaultValue: '0' }
          }
        },
        {
          opcode: 'getVar', blockType: BlockType.REPORTER,
          text: '共享变量 [NAME]',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '分数' } }
        },
        {
          opcode: 'changeVar', blockType: BlockType.COMMAND,
          text: '把共享变量 [NAME] 增加 [VALUE]',
          arguments: {
            NAME: { type: ArgumentType.STRING, defaultValue: '分数' },
            VALUE: { type: ArgumentType.NUMBER, defaultValue: 1 }
          }
        },
        {
          opcode: 'delVar', blockType: BlockType.COMMAND,
          text: '删除共享变量 [NAME]',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '分数' } }
        },
        {
          opcode: 'varExists', blockType: BlockType.BOOLEAN,
          text: '共享变量 [NAME] 存在？',
          arguments: { NAME: { type: ArgumentType.STRING, defaultValue: '分数' } }
        },
        {
          opcode: 'varNames', blockType: BlockType.REPORTER,
          text: '全部共享变量名 用 [SEP] 连接',
          arguments: { SEP: { type: ArgumentType.STRING, defaultValue: ',' } }
        },
        { opcode: 'onVarChange', blockType: BlockType.HAT, text: '当共享变量变化时' },
        { opcode: 'changedVar', blockType: BlockType.REPORTER, text: '最近变化的变量名' },
        { opcode: 'clearVars', blockType: BlockType.COMMAND, text: '清空所有共享变量' },
        { opcode: 'pushSnapshot', blockType: BlockType.COMMAND, text: '把我的共享变量同步给全员' },

        /* ===== 五、区域变量（分区存储） ===== */
        '---',
        {
          opcode: 'zoneSet', blockType: BlockType.COMMAND,
          text: '设置区域变量 [VAR] 为 [VAL] 在分区 [ZONE]',
          arguments: {
            VAR: { type: ArgumentType.STRING, defaultValue: '生命' },
            VAL: { type: ArgumentType.STRING, defaultValue: '100' },
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' }
          }
        },
        {
          opcode: 'zoneGet', blockType: BlockType.REPORTER,
          text: '获取 [ZONE] 分区的 [VAR] 变量 没有则返回 [DEF]',
          arguments: {
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' },
            VAR: { type: ArgumentType.STRING, defaultValue: '生命' },
            DEF: { type: ArgumentType.STRING, defaultValue: '' }
          }
        },
        {
          opcode: 'zoneChange', blockType: BlockType.COMMAND,
          text: '把 [ZONE] 分区的 [VAR] 增加 [VAL]',
          arguments: {
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' },
            VAR: { type: ArgumentType.STRING, defaultValue: '生命' },
            VAL: { type: ArgumentType.NUMBER, defaultValue: 10 }
          }
        },
        {
          opcode: 'zoneHas', blockType: BlockType.BOOLEAN,
          text: '[ZONE] 分区有 [VAR] 变量？',
          arguments: {
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' },
            VAR: { type: ArgumentType.STRING, defaultValue: '生命' }
          }
        },
        {
          opcode: 'zoneDel', blockType: BlockType.COMMAND,
          text: '删除 [ZONE] 分区的 [VAR] 变量',
          arguments: {
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' },
            VAR: { type: ArgumentType.STRING, defaultValue: '生命' }
          }
        },
        {
          opcode: 'zoneNames', blockType: BlockType.REPORTER,
          text: '[ZONE] 分区的全部变量名 用 [SEP] 连接',
          arguments: {
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' },
            SEP: { type: ArgumentType.STRING, defaultValue: ',' }
          }
        },
        {
          opcode: 'zoneCount', blockType: BlockType.REPORTER,
          text: '[ZONE] 分区的变量数量',
          arguments: { ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' } }
        },
        {
          opcode: 'zoneClear', blockType: BlockType.COMMAND,
          text: '清空分区 [ZONE] 的全部变量',
          arguments: { ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' } }
        },
        {
          opcode: 'zoneDrop', blockType: BlockType.COMMAND,
          text: '删除整个分区 [ZONE]',
          arguments: { ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' } }
        },
        {
          opcode: 'zoneList', blockType: BlockType.REPORTER,
          text: '全部分区名 用 [SEP] 连接',
          arguments: { SEP: { type: ArgumentType.STRING, defaultValue: ',' } }
        },
        {
          opcode: 'zoneExport', blockType: BlockType.REPORTER,
          text: '导出分区 [ZONE] 为 JSON',
          arguments: { ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' } }
        },
        {
          opcode: 'zoneImport', blockType: BlockType.COMMAND,
          text: '导入分区 [ZONE] 从 JSON [JSON]',
          arguments: {
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' },
            JSON: { type: ArgumentType.STRING, defaultValue: '{"生命":100}' }
          }
        },
        {
          opcode: 'zoneMode', blockType: BlockType.COMMAND,
          text: '设置分区 [ZONE] 为 [MODE]',
          arguments: {
            ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' },
            MODE: { type: ArgumentType.STRING, menu: 'zoneModeMenu', defaultValue: '本地' }
          }
        },
        {
          opcode: 'zoneModeOf', blockType: BlockType.REPORTER,
          text: '分区 [ZONE] 的同步模式',
          arguments: { ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' } }
        },
        {
          opcode: 'zoneSync', blockType: BlockType.COMMAND,
          text: '把分区 [ZONE] 同步给全员',
          arguments: { ZONE: { type: ArgumentType.STRING, defaultValue: '玩家属性' } }
        },
        {
          opcode: 'zoneSyncAll', blockType: BlockType.COMMAND,
          text: '同步全部分区给全员'
        },
        { opcode: 'onZoneChange', blockType: BlockType.HAT, text: '当区域变量变化时' },
        { opcode: 'changedZone', blockType: BlockType.REPORTER, text: '最近变化的分区名' },

        /* ===== 六、玩家状态同步 ===== */
        '---',
        {
          opcode: 'broadcastState', blockType: BlockType.COMMAND,
          text: '广播我的状态 x:[X] y:[Y] 附加数据 [DATA]',
          arguments: {
            X: { type: ArgumentType.NUMBER, defaultValue: 0 },
            Y: { type: ArgumentType.NUMBER, defaultValue: 0 },
            DATA: { type: ArgumentType.STRING, defaultValue: '' }
          }
        },
        {
          opcode: 'peerX', blockType: BlockType.REPORTER,
          text: '玩家 [ID] 的 x 坐标',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        {
          opcode: 'peerY', blockType: BlockType.REPORTER,
          text: '玩家 [ID] 的 y 坐标',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        {
          opcode: 'peerData', blockType: BlockType.REPORTER,
          text: '玩家 [ID] 的附加数据',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        {
          opcode: 'peerOnline', blockType: BlockType.BOOLEAN,
          text: '玩家 [ID] 在线？',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        { opcode: 'allStates', blockType: BlockType.REPORTER, text: '全部玩家状态（JSON）' },
        { opcode: 'onPeerJoin', blockType: BlockType.HAT, text: '当有人加入房间时' },
        { opcode: 'onPeerLeave', blockType: BlockType.HAT, text: '当有人离开房间时' },
        { opcode: 'lastJoinId', blockType: BlockType.REPORTER, text: '最近加入的玩家 ID' },
        { opcode: 'lastLeaveId', blockType: BlockType.REPORTER, text: '最近离开的玩家 ID' },

        /* ===== 七、网络设置与诊断 ===== */
        '---',
        {
          opcode: 'setIce', blockType: BlockType.COMMAND,
          text: '设置 NAT 穿透服务器 [PRESET]',
          arguments: { PRESET: { type: ArgumentType.STRING, menu: 'iceMenu', defaultValue: '自动（推荐）' } }
        },
        {
          opcode: 'setNetMode', blockType: BlockType.COMMAND,
          text: '设置网络模式 [MODE]',
          arguments: { MODE: { type: ArgumentType.STRING, menu: 'netModeMenu', defaultValue: '自动优先P2P' } }
        },
        {
          opcode: 'setAutoSync', blockType: BlockType.COMMAND,
          text: '自动同步共享变量 [ON]',
          arguments: { ON: { type: ArgumentType.STRING, menu: 'yesNoMenu', defaultValue: '是' } }
        },
        {
          opcode: 'linkMode', blockType: BlockType.REPORTER,
          text: '与成员 [ID] 的连接方式',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        {
          opcode: 'latency', blockType: BlockType.REPORTER,
          text: '与成员 [ID] 的延迟 ms（-1=未知）',
          arguments: { ID: { type: ArgumentType.STRING, defaultValue: '' } }
        },
        { opcode: 'netQuality', blockType: BlockType.REPORTER, text: '网络质量评价' },
        { opcode: 'bytesSent', blockType: BlockType.REPORTER, text: '已发送字节数' },
        { opcode: 'bytesRecv', blockType: BlockType.REPORTER, text: '已接收字节数' },
        { opcode: 'msgTotal', blockType: BlockType.REPORTER, text: '累计收到消息数' },
        {
          opcode: 'printStatus', blockType: BlockType.BUTTON,
          text: '🖨 打印联机状态到控制台',
          func: 'printStatusFunc',
          hideFromPalette: true
        }
      ],
      menus: {
        serverMenu: { acceptReporters: true, items: Object.keys(SERVERS) },
        iceMenu: { acceptReporters: true, items: Object.keys(ICE_PRESETS) },
        netModeMenu: { acceptReporters: true, items: ['自动优先P2P', '强制P2P直连', '强制服务器中继'] },
        zoneModeMenu: { acceptReporters: true, items: ['本地', '联机同步'] },
        yesNoMenu: { acceptReporters: true, items: ['是', '否'] }
      }
    };
  };


  /* ================= 一、连接与房间 ================= */

  function joinWith(self, args, server) {
    var p = self.net.join(args.ROOM, args.NICK, server, args.PWD);
    return p.catch(function (e) { self._lastError = String(e && e.message ? e.message : e); });
  }

  P2PExtension.prototype.joinRoom = function (args) {
    this.lastNick = str(args.NICK) || '玩家';
    return joinWith(this, args, DEFAULT_SERVER);
  };
  P2PExtension.prototype.joinRoomPwd = function (args) {
    this.lastNick = str(args.NICK) || '玩家';
    return joinWith(this, args, DEFAULT_SERVER);
  };
  P2PExtension.prototype.joinRoomServer = function (args) {
    this.lastNick = str(args.NICK) || '玩家';
    return joinWith(this, args, str(args.SERVER));
  };
  P2PExtension.prototype.joinRoomUrl = function (args) {
    this.lastNick = str(args.NICK) || '玩家';
    return joinWith(this, args, str(args.URL));
  };

  // 关键修复：提供显式等待，避免"绿旗后立刻发消息"导致的静默丢失
  P2PExtension.prototype.waitReady = function (args) {
    return this.net.waitReady(num(args.SEC, 10) * 1000).then(function () { });
  };

  P2PExtension.prototype.leaveRoom = function () { this.net.leave(); };
  P2PExtension.prototype.setAutoReconnect = function (args) {
    this.net.autoReconnect = (str(args.ON) !== '否');
  };
  P2PExtension.prototype.onConnected = function () { return false; };
  P2PExtension.prototype.onDisconnected = function () { return false; };
  P2PExtension.prototype.onKicked = function () { return false; };
  P2PExtension.prototype.isConnected = function () { return this.net.status === '已连接'; };
  P2PExtension.prototype.connStatus = function () { return this.net.status; };
  P2PExtension.prototype.lastError = function () { return this.net.errorText || this._lastError || ''; };
  P2PExtension.prototype.myId = function () { return this.net.myId || ''; };
  P2PExtension.prototype.myNick = function () { return this.net.nick || this.lastNick; };
  P2PExtension.prototype.myIndex = function () {
    return this.net.status === '已连接' ? this.net.myIndex() : 0;
  };
  P2PExtension.prototype.currentRoom = function () { return this.net.room || ''; };
  P2PExtension.prototype.peerCount = function () {
    return this.net.status === '已连接' ? this.net.peerCount() : 0;
  };
  P2PExtension.prototype.peerIds = function (args) {
    if (this.net.status !== '已连接') return '';
    return this.net.peerIds().join(str(args.SEP === undefined ? ',' : args.SEP));
  };
  P2PExtension.prototype.peerNicks = function (args) {
    if (this.net.status !== '已连接') return '';
    return this.net.peerNicks().join(str(args.SEP === undefined ? ',' : args.SEP));
  };
  P2PExtension.prototype.nickOf = function (args) {
    var id = str(args.ID);
    if (id === this.net.myId) return this.net.nick || this.lastNick;
    var p = this.net.peers[id];
    return p ? p.nick : '';
  };
  P2PExtension.prototype.idOfNick = function (args) {
    var n = str(args.NICK);
    if (n === (this.net.nick || this.lastNick)) return this.net.myId;
    return this.net.idByNick(n);
  };
  P2PExtension.prototype.isHost = function () { return this.net.isHost(); };
  P2PExtension.prototype.hostId = function () {
    return this.net.status === '已连接' ? this.net.hostId() : '';
  };
  P2PExtension.prototype.setLocked = function (args) { this.net.locked = (str(args.ON) !== '否'); };
  P2PExtension.prototype.setMaxPeers = function (args) {
    this.net.maxPeers = Math.max(0, Math.floor(num(args.N, 0)));
  };
  P2PExtension.prototype.kickPeer = function (args) { this.net.kick(str(args.ID)); };
  P2PExtension.prototype.genRoomId = function () {
    return 'st-' + randId(4) + '-' + randId(4);
  };

  /* ================= 二、消息收发 ================= */

  P2PExtension.prototype.broadcast = function (args) { this.net.broadcast(str(args.TEXT)); };
  P2PExtension.prototype.sendToId = function (args) { this.net.sendTo(str(args.ID), str(args.TEXT)); };
  P2PExtension.prototype.sendToNick = function (args) {
    var id = this.net.idByNick(str(args.NICK));
    if (!id) {
      if (str(args.NICK) === (this.net.nick || this.lastNick)) id = this.net.myId;
      else { this.net.lastSend = { ok: false, count: 0 }; return; }
    }
    this.net.sendTo(id, str(args.TEXT));
  };
  P2PExtension.prototype.onMessage = function () { return false; };
  P2PExtension.prototype.lastMsg = function () {
    var q = this.net.channels;
    return q.length ? q[q.length - 1].text : '';
  };
  P2PExtension.prototype.lastMsgFrom = function () {
    var q = this.net.channels;
    return q.length ? q[q.length - 1].from : '';
  };
  P2PExtension.prototype.lastMsgNick = function () {
    var q = this.net.channels;
    if (!q.length) return '';
    var id = q[q.length - 1].from;
    var p = this.net.peers[id];
    return p ? p.nick : id;
  };
  P2PExtension.prototype.lastSendOk = function () { return this.net.lastSend.ok; };
  P2PExtension.prototype.lastSendCount = function () { return this.net.lastSend.count; };
  P2PExtension.prototype.msgQueueLen = function () { return this.net.channels.length; };
  P2PExtension.prototype.popMsg = function () {
    var m = this.net.channels.shift();
    if (!m) return '{}';
    return JSON.stringify({ from: m.from, text: m.text, time: m.time });
  };
  P2PExtension.prototype.clearMsg = function () { this.net.channels.length = 0; };

  /* ================= 三、自定义事件 ================= */

  P2PExtension.prototype.emitEvent = function (args) { this.net.emitEvent(args.NAME, args.DATA); };
  P2PExtension.prototype.onEvent = function () { return false; };
  P2PExtension.prototype.lastEventName = function () { return this.net.lastEvent.evt || ''; };
  P2PExtension.prototype.lastEventData = function () { return this.net.lastEvent.evtData || ''; };

  /* ================= 四、共享变量 ================= */

  P2PExtension.prototype.setVar = function (args) { this.net.setShared(str(args.NAME), str(args.VALUE)); };
  P2PExtension.prototype.getVar = function (args) {
    var v = this.net.shared[str(args.NAME)];
    return (v === undefined || v === null) ? '' : String(v);
  };
  P2PExtension.prototype.changeVar = function (args) {
    var n = str(args.NAME);
    var val = num(this.net.shared[n], 0) + num(args.VALUE, 0);
    val = Math.round(val * 1e6) / 1e6;
    this.net.setShared(n, String(val));
  };
  P2PExtension.prototype.delVar = function (args) { this.net.delShared(str(args.NAME)); };
  P2PExtension.prototype.varExists = function (args) {
    return this.net.shared[str(args.NAME)] !== undefined;
  };
  P2PExtension.prototype.varNames = function (args) {
    return Object.keys(this.net.shared).join(str(args.SEP === undefined ? ',' : args.SEP));
  };
  P2PExtension.prototype.onVarChange = function () { return false; };
  P2PExtension.prototype.changedVar = function () { return this.net.lastEvent.varName || ''; };
  P2PExtension.prototype.clearVars = function () {
    for (var k in this.net.shared) this.net.delShared(k);
  };
  P2PExtension.prototype.pushSnapshot = function () {
    for (var id in this.net.peers) this.net._sendSnapshot(id);
  };

  /* ================= 五、区域变量 ================= */

  function isSyncZone(net, z) { return net.zoneMode[str(z)] === 'sync'; }

  P2PExtension.prototype.zoneSet = function (args) {
    var z = str(args.ZONE), n = str(args.VAR);
    this.net.zoneSet(z, n, str(args.VAL), isSyncZone(this.net, z));
  };
  P2PExtension.prototype.zoneGet = function (args) {
    var z = str(args.ZONE), n = str(args.VAR);
    var box = this.net.zones[z];
    if (!box || box[n] === undefined || box[n] === null) return str(args.DEF);
    return String(box[n]);
  };
  P2PExtension.prototype.zoneChange = function (args) {
    var z = str(args.ZONE), n = str(args.VAR);
    var cur = num((this.net.zones[z] || {})[n], 0);
    var val = Math.round((cur + num(args.VAL, 0)) * 1e6) / 1e6;
    this.net.zoneSet(z, n, String(val), isSyncZone(this.net, z));
  };
  P2PExtension.prototype.zoneHas = function (args) {
    var box = this.net.zones[str(args.ZONE)];
    return !!(box && box[str(args.VAR)] !== undefined);
  };
  P2PExtension.prototype.zoneDel = function (args) {
    var z = str(args.ZONE);
    this.net.zoneDel(z, str(args.VAR), isSyncZone(this.net, z));
  };
  P2PExtension.prototype.zoneNames = function (args) {
    var box = this.net.zones[str(args.ZONE)] || {};
    return Object.keys(box).join(str(args.SEP === undefined ? ',' : args.SEP));
  };
  P2PExtension.prototype.zoneCount = function (args) {
    var box = this.net.zones[str(args.ZONE)];
    return box ? Object.keys(box).length : 0;
  };
  P2PExtension.prototype.zoneClear = function (args) {
    var z = str(args.ZONE);
    this.net.zoneClear(z, isSyncZone(this.net, z));
  };
  P2PExtension.prototype.zoneDrop = function (args) {
    var z = str(args.ZONE);
    this.net.zoneDrop(z, isSyncZone(this.net, z));
  };
  P2PExtension.prototype.zoneList = function (args) {
    return Object.keys(this.net.zones).join(str(args.SEP === undefined ? ',' : args.SEP));
  };
  P2PExtension.prototype.zoneExport = function (args) {
    var box = this.net.zones[str(args.ZONE)] || {};
    try { return JSON.stringify(box); } catch (e) { return '{}'; }
  };
  P2PExtension.prototype.zoneImport = function (args) {
    var data;
    try { data = JSON.parse(str(args.JSON)); } catch (e) { return; }
    if (!data || typeof data !== 'object') return;
    var z = str(args.ZONE);
    for (var k in data) this.net._zone(z)[k] = data[k];
    this.net.lastEvent.zone = z;
    this.net._hat('onZoneChange');
  };
  P2PExtension.prototype.zoneMode = function (args) {
    this.net.zoneMode[str(args.ZONE)] = (str(args.MODE) === '联机同步') ? 'sync' : 'local';
  };
  P2PExtension.prototype.zoneModeOf = function (args) {
    return isSyncZone(this.net, str(args.ZONE)) ? '联机同步' : '本地';
  };
  P2PExtension.prototype.zoneSync = function (args) {
    var z = str(args.ZONE);
    // 同步前先确保该分区处于同步模式，避免"同步了但后续修改不同步"的困惑
    this.net.zoneMode[z] = 'sync';
    this.net.syncZone(z);
  };
  P2PExtension.prototype.zoneSyncAll = function () {
    for (var z in this.net.zones) {
      this.net.zoneMode[z] = 'sync';
      this.net.syncZone(z);
    }
  };
  P2PExtension.prototype.onZoneChange = function () { return false; };
  P2PExtension.prototype.changedZone = function () { return this.net.lastEvent.zone || ''; };

  /* ================= 六、玩家状态同步 ================= */

  P2PExtension.prototype.broadcastState = function (args) {
    this.net.broadcastState(args.X, args.Y, args.DATA);
  };
  P2PExtension.prototype.peerX = function (args) {
    var p = this.net.peers[str(args.ID)];
    return (p && p.state) ? p.state.x : 0;
  };
  P2PExtension.prototype.peerY = function (args) {
    var p = this.net.peers[str(args.ID)];
    return (p && p.state) ? p.state.y : 0;
  };
  P2PExtension.prototype.peerData = function (args) {
    var p = this.net.peers[str(args.ID)];
    return (p && p.state) ? p.state.data : '';
  };
  P2PExtension.prototype.peerOnline = function (args) { return !!this.net.peers[str(args.ID)]; };
  P2PExtension.prototype.allStates = function () {
    var out = { me: { id: this.net.myId, nick: this.net.nick }, peers: {} };
    for (var id in this.net.peers) {
      var p = this.net.peers[id];
      out.peers[id] = {
        nick: p.nick, x: p.state ? p.state.x : 0,
        y: p.state ? p.state.y : 0, data: p.state ? p.state.data : '',
        mode: p.mode, rtt: p.rtt
      };
    }
    try { return JSON.stringify(out); } catch (e) { return '{}'; }
  };
  P2PExtension.prototype.onPeerJoin = function () { return false; };
  P2PExtension.prototype.onPeerLeave = function () { return false; };
  P2PExtension.prototype.lastJoinId = function () { return this.net.lastEvent.join || ''; };
  P2PExtension.prototype.lastLeaveId = function () { return this.net.lastEvent.leave || ''; };

  /* ================= 七、网络设置与诊断 ================= */

  P2PExtension.prototype.setIce = function (args) {
    var p = str(args.PRESET);
    this.icePreset = ICE_PRESETS[p] ? p : '自动（推荐）';
  };
  P2PExtension.prototype.setNetMode = function (args) {
    var m = str(args.MODE);
    this.net.netMode = (m === '强制P2P直连') ? 'p2p' : (m === '强制服务器中继') ? 'relay' : 'auto';
  };
  P2PExtension.prototype.setAutoSync = function (args) { this.net.autoSync = (str(args.ON) !== '否'); };
  P2PExtension.prototype.linkMode = function (args) {
    var p = this.net.peers[str(args.ID)];
    if (!p) return '未连接';
    if (p.mode === 'p2p') return 'P2P直连';
    if (p.mode === 'relay') return '服务器中继';
    return '连接中';
  };
  P2PExtension.prototype.latency = function (args) {
    var p = this.net.peers[str(args.ID)];
    return (p && p.rtt >= 0) ? p.rtt : -1;
  };
  P2PExtension.prototype.netQuality = function () {
    var ids = Object.keys(this.net.peers);
    if (!ids.length) return (this.net.status === '已连接') ? '已连接·房间内暂无他人' : '未连接';
    var sum = 0, n = 0, p2p = 0;
    for (var i = 0; i < ids.length; i++) {
      var p = this.net.peers[ids[i]];
      if (p.rtt >= 0) { sum += p.rtt; n++; }
      if (p.mode === 'p2p') p2p++;
    }
    var avg = n ? Math.round(sum / n) : -1;
    var link = (p2p === ids.length) ? '全部P2P直连' : (p2p === 0 ? '全部走中继' : p2p + '/' + ids.length + '直连');
    if (avg < 0) return link + '·延迟测量中';
    var q = avg < 60 ? '优秀' : avg < 150 ? '良好' : avg < 300 ? '一般' : '较差';
    return link + '·平均延迟' + avg + 'ms·' + q;
  };
  P2PExtension.prototype.bytesSent = function () { return this.net.stats.sent; };
  P2PExtension.prototype.bytesRecv = function () { return this.net.stats.recv; };
  P2PExtension.prototype.msgTotal = function () { return this.net.stats.msgs; };

  P2PExtension.prototype.printStatus = function () { this.printStatusFunc(); };

  P2PExtension.prototype.printStatusFunc = function () {
    var n = this.net;
    var lines = [];
    lines.push('[ST工作室：STP2P服务器 v1.1.0]');
    lines.push('  状态: ' + n.status + (n.errorText ? '（' + n.errorText + '）' : '') +
      (n.locked ? '  [已锁定]' : '') + (n.maxPeers ? '  [上限' + n.maxPeers + '人]' : ''));
    lines.push('  房间: ' + (n.room || '(无)') + '   服务器: ' + (n.serverName || '(无)'));
    lines.push('  我的ID: ' + (n.myId || '(无)') + '   昵称: ' + (n.nick || '(无)') +
      (n.isHost() ? '   [房主]' : '') + '   序号: ' + n.myIndex());
    lines.push('  成员数: ' + n.peerCount() + '   房主ID: ' + n.hostId());
    for (var id in n.peers) {
      var p = n.peers[id];
      lines.push('    · ' + id + ' 昵称=' + p.nick +
        ' 连接=' + (p.mode === 'p2p' ? 'P2P直连' : p.mode === 'relay' ? '服务器中继' : '连接中') +
        ' 延迟=' + (p.rtt >= 0 ? p.rtt + 'ms' : '未知') +
        (p.state ? ' 位置=(' + p.state.x + ',' + p.state.y + ')' : ''));
    }
    lines.push('  共享变量: ' + (Object.keys(n.shared).length ? JSON.stringify(n.shared) : '(空)'));
    var zs = Object.keys(n.zones);
    if (zs.length) {
      for (var i = 0; i < zs.length; i++) {
        var z = zs[i];
        lines.push('  📦 分区[' + z + '](' + (n.zoneMode[z] === 'sync' ? '联机同步' : '本地') + '): ' +
          JSON.stringify(n.zones[z]));
      }
    } else lines.push('  区域分区: (空)');
    lines.push('  统计: 发送' + n.stats.sent + 'B 接收' + n.stats.recv + 'B 消息' + n.stats.msgs + '条');
    lines.push('  消息队列: ' + n.channels.length + ' 条待处理');
    console.log('%c【ST工作室：STP2P服务器 v1.1.0】', 'color:#0288D1;font-weight:bold');
    console.log(lines.join('\n'));
  };

  Scratch.extensions.register(new P2PExtension());
})(Scratch);
