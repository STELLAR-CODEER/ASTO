/**
 * ASTO 实时协作 · MQTT 3.1.1 over WebSocket 客户端。
 * 提取自 ST工作室 STP2P 拓展（服务器与协议保持一致），在编辑器内自研使用。
 */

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
    this.onSubscribed = null;   // SUBACK 收到后触发，用于保证订阅先于广播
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
      if (this.onSubscribed) {
        try { this.onSubscribed(); } catch (e) { /* ignore */ }
      }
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

const SERVERS = {
    'EMQX 公共（国内快·推荐）': 'wss://broker.emqx.io:8084/mqtt',
    'EMQX 中国节点': 'wss://broker-cn.emqx.io:8084/mqtt',
    'EMQX 非加密 ws': 'ws://broker.emqx.io:8083/mqtt',
    'HiveMQ 公共': 'wss://broker.hivemq.com:8884/mqtt',
    'Mosquitto 测试': 'wss://test.mosquitto.org:8081/mqtt'
};
const DEFAULT_SERVER = SERVERS['EMQX 公共（国内快·推荐）'];

/** 房间号 -> 安全的 MQTT topic（与拓展一致） */
function roomTopic (room, pwd) {
    var key = String(room) + (pwd ? '#' + pwd : '');
    var h = 2166136261;
    for (var i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return 'stp2p/v1/' + (h >>> 0).toString(36);
}

export {MqttClient, SERVERS, DEFAULT_SERVER, roomTopic, randId, utf8, utf8dec};
