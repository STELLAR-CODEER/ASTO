/**
 * ASTO 协作内核 v2 —— Transport 适配层
 *
 * 实现 BILUP 协作服务要求的 transport 接口：
 *   host(roomId) / join(roomId, metadata) / send(peerId, env) / sendToHost(env)
 *   broadcast(env, exceptId) / on(event, fn) / off(event, fn)
 *   id / hostPeerId / bufferedAmount / closeConnection / abortReconnect
 *
 * 底层通过 ASTO 现有引擎（asto-collab.js）收发消息——信令走我们控制的
 * MQTT 服务器节点，数据走 WebRTC DataChannel / MQTT 中继。完全不依赖
 * BILUP 的第三方 PeerJS 信令服务（collab_warp.mistium.com）。
 */
import {getCollabEngine} from './asto-collab';
import {validateEnvelope, normalizeRoomId} from './asto-collab2-protocol';

export class AstoTransport {
    constructor (engine) {
        this.engine = engine || getCollabEngine();
        this._listeners = new Map();
        this._isHost = false;
        this._roomId = null;
        this._hostId = null;
        this._ready = false;
        this._connected = false;

        this._onProto = this._onProto.bind(this);
        this._onStatus = this._onStatus.bind(this);
    }

    /* ---------- EventEmitter（BILUP transport 契约） ---------- */
    on (event, fn) {
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(fn);
        return this;
    }

    off (event, fn) {
        const set = this._listeners.get(event);
        if (set) { set.delete(fn); if (!set.size) this._listeners.delete(event); }
        return this;
    }

    emit (event, ...args) {
        const set = this._listeners.get(event);
        if (!set) return false;
        Array.from(set).forEach(fn => { try { fn(...args); } catch (e) { /* ignore */ } });
        return true;
    }

    removeAllListeners () {
        this._listeners.clear();
    }

    /* ---------- 底层引擎事件桥接 ---------- */
    _attachEngine () {
        if (this._unsubProto) return;
        this._unsubProto = this.engine.on('proto-message', this._onProto);
        this._unsubState = this.engine.subscribe(this._onStatus);
    }

    _detachEngine () {
        if (this._unsubProto) { this._unsubProto(); this._unsubProto = null; }
        if (this._unsubState) { this._unsubState(); this._unsubState = null; }
    }

    _onProto ({from, env}) {
        const err = validateEnvelope(env);
        if (err) {
            this.emit('invalid-message', {peerId: from, error: err});
            return;
        }
        // PING/PONG 由 transport 层消化，不上抛
        if (env.kind === 'ctrl' && env.type === 'ping') {
            this.send(from, {v: env.v, kind: 'ctrl', type: 'pong', payload: {}});
            return;
        }
        if (env.kind === 'ctrl' && env.type === 'pong') return;
        this.emit('message', from, env);
    }

    _onStatus (snap) {
        this._hostId = snap.hostId || this._hostId;
        if (snap.status === 'connected' && !this._connected) {
            this._connected = true;
            this._ready = true;
            this.emit('connected');
        } else if (snap.status === 'idle' || snap.status === 'error') {
            if (this._connected) {
                this._connected = false;
                this.emit('fatal', {error: new Error(snap.error || 'Disconnected')});
            }
        }
    }

    /* ---------- BILUP transport 契约 ---------- */
    get id () {
        return this.engine.myId;
    }

    get hostPeerId () {
        return this._hostId;
    }

    get isHost () {
        return this._isHost;
    }

    async host (roomId) {
        this._attachEngine();
        this._isHost = true;
        this._roomId = normalizeRoomId(roomId);
        await this.engine.createRoom({roomName: this._roomId});
        // 房主 createRoom 后 status 立即 connected，hostId 就是自己的 id
        this._hostId = this.id;
        this._ready = true;
        return this._hostId;
    }

    async join (roomId, metadata) {
        this._attachEngine();
        this._isHost = false;
        this._roomId = normalizeRoomId(roomId);
        this._joinMetadata = metadata || {};
        await this.engine.joinRoom({roomName: this._roomId});
        // 成员需等待 connected（房主批准）。此处只发起加入，协议层用 HELLO 握手。
        return this.id;
    }

    send (peerId, env) {
        if (!this._ready) return false;
        this.engine.sendProto(peerId, env);
        return true;
    }

    sendToHost (env) {
        if (this._isHost || !this._hostId) return false;
        return this.send(this._hostId, env);
    }

    broadcast (env, exceptId) {
        if (!this._ready) return;
        // ASTO 引擎的 broadcastProto 是全员广播；排除自己由接收端 seq 去重天然处理。
        // 若需排除特定成员，协议层用 exceptId 过滤（session 层已做成员校验）。
        this.engine.broadcastProto(env);
    }

    bufferedAmount (peerId) {
        // WebRTC DataChannel 的 bufferedAmount 由引擎内部管理；此处返回 0 表示无背压感知。
        // 大体积快照走分片协议，已有分片节流，不依赖此值。
        return 0;
    }

    closeConnection (peerId) {
        // ASTO 引擎无逐连接关闭语义；踢人由 session 层发 KICK + 房主权限控制。
        // 这里发一个 ctrl 让对端主动退出，避免硬断连破坏 MQTT 会话。
        this.send(peerId, {v: 1, kind: 'ctrl', type: 'join-cancelled', payload: {}});
    }

    abortReconnect () {
        // 引擎自带 _scheduleReconnect，此处无需额外处理（保留接口兼容性）
    }

    destroy () {
        this._detachEngine();
        this._ready = false;
        this._connected = false;
        this.removeAllListeners();
    }
}

export default AstoTransport;
