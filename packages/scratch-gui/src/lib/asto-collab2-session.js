/**
 * ASTO 协作内核 v2 —— 会话层（Host / Client 服务）
 *
 * 移植自 Bilup/MistWarp 的 collaboration service 核心逻辑：
 *  - 全局递增 seq + OP 日志（最近 512 条）+ 断点续传（opsSince）
 *  - 成员提议(propose) → 房主 apply + 分配 seq → 广播(op)
 *  - 客户端严格按序应用（gap recovery / 缓冲 / 缺帧请求 / resync）
 *  - 隐私(public/private) + 踢人封禁 + 成员列表同步
 *
 * 传输走 AstoTransport（我们的服务器）；审批沿用 ASTO 引擎已有的审批机制，
 * 避免两套审批流程冲突。
 */
import {Emitter, KIND, CTRL, REJECT_TYPE, OP, PROTOCOL_VERSION, ctrl, op, envelope, validateEnvelope} from './asto-collab2-protocol';

const OP_LOG_LIMIT = 512;
const GAP_REQUEST_DELAY = 400;
const GAP_RESYNC_DELAY = 3000;
const OP_BUFFER_LIMIT = 5000;

/* ============================================================
 * HostSession —— 房主端
 * ============================================================ */
export class HostSession extends Emitter {
    constructor (transport, applier, opts) {
        super();
        opts = opts || {};
        this.transport = transport;
        this.applier = applier;
        this.roomId = opts.roomId;
        this.username = opts.username || '房主';
        this.privacy = opts.privacy === 'private' ? 'private' : 'public';
        this.seq = 0;
        this.opLog = [];
        this.users = new Map();
        this.pendingJoinRequests = new Map();
        this.pendingSyncs = new Set();
        this._clientOpCounter = 0;
        this._started = false;
        this._bannedPeers = new Map();
        this._onMessage = this._onMessage.bind(this);
        this._onPeerDisconnected = this._onPeerDisconnected.bind(this);
    }

    get id () {
        return this.transport.id;
    }

    async start () {
        const myId = await this.transport.host(this.roomId);
        this._started = true;
        this.transport.on('message', this._onMessage);
        this.transport.on('peer-disconnected', this._onPeerDisconnected);
        const me = {id: myId, username: this.username, isHost: true};
        this.users.set(myId, me);
        this.emit('user-joined', me);
        this._emitUsersUpdated();
        return myId;
    }

    destroy () {
        if (this._started) {
            try { this.transport.broadcast(ctrl(CTRL.USER_LEFT, {id: this.id})); } catch (e) { /* ignore */ }
        }
        this._started = false;
        this.transport.off('message', this._onMessage);
        this.transport.off('peer-disconnected', this._onPeerDisconnected);
        this.users.clear();
        this.pendingJoinRequests.clear();
        this.pendingSyncs.clear();
        this._bannedPeers.clear();
        this.removeAllListeners();
    }

    getUsers () {
        return Array.from(this.users.values());
    }

    getPendingJoinRequests () {
        return Array.from(this.pendingJoinRequests.values()).map(r => ({id: r.id, username: r.username}));
    }

    isClientApproved (id) {
        return this.users.has(id) && id !== this.id;
    }

    /** 房主本地操作：分配 seq、记日志、广播 */
    submitLocal (type, payload, meta) {
        meta = meta || {};
        const env = op(type, payload, {
            seq: ++this.seq,
            clientId: this.id,
            clientOpId: meta.clientOpId || ++this._clientOpCounter
        });
        if (payload && payload.assetRefs) env.payload = payload;
        this._appendToLog(env);
        this.transport.broadcast(env);
        return env;
    }

    approveJoinRequest (id) {
        const req = this.pendingJoinRequests.get(id);
        if (req) {
            this.pendingJoinRequests.delete(id);
            this._admitClient(id, req.username, req.lastAppliedSeq);
        }
    }

    denyJoinRequest (id, reason) {
        this.pendingJoinRequests.delete(id);
        this.transport.send(id, ctrl(CTRL.JOIN_DENIED, {reason: reason || 'Host denied your request'}));
        this.emit('join-request-cancelled', {requesterId: id});
    }

    kickUser (id, reason) {
        if (id === this.id) return;
        this._bannedPeers.set(id, Date.now() + 60000);
        this.transport.send(id, ctrl(CTRL.KICK, {reason: reason || 'You were removed from the room'}));
        const req = this.pendingJoinRequests.get(id);
        if (req) { this.pendingJoinRequests.delete(id); this.emit('join-request-cancelled', {requesterId: id}); }
        this._removeClient(id);
    }

    changeRoomPrivacy (privacy) {
        if (privacy !== 'public' && privacy !== 'private') throw new Error('Privacy must be public or private');
        this.privacy = privacy;
        this.transport.broadcast(ctrl(CTRL.PRIVACY_CHANGED, {privacy}));
        this.emit('room-privacy-changed', privacy);
        if (privacy === 'public') {
            Array.from(this.pendingJoinRequests.keys()).forEach(id => this.approveJoinRequest(id));
        }
    }

    changeUsername (name) {
        this.username = name;
        const me = this.users.get(this.id);
        if (me) me.username = name;
        this._broadcastUsersList();
        this._emitUsersUpdated();
    }

    markClientSynced (id) {
        if (this.pendingSyncs.has(id)) {
            this.pendingSyncs.delete(id);
            if (this.pendingSyncs.size === 0) {
                this.transport.broadcast(ctrl(CTRL.SESSION_READY, {}));
                this.emit('session-ready');
            }
        }
    }

    /** 断点续传：返回 fromSeq 之后的所有 OP；若日志已滚动掉则返回 null（需全量快照） */
    opsSince (fromSeq) {
        if (fromSeq > this.seq) return [];
        const oldest = this.opLog.length > 0 ? this.opLog[0].seq : this.seq + 1;
        if (fromSeq < oldest) return null;
        return this.opLog.filter(env => env.seq >= fromSeq);
    }

    _appendToLog (env) {
        this.opLog.push(env);
        if (this.opLog.length > OP_LOG_LIMIT) this.opLog.shift();
    }

    _emitUsersUpdated () {
        this.emit('users-updated', {users: this.getUsers()});
    }

    _broadcastUsersList () {
        this.transport.broadcast(ctrl(CTRL.USERS_LIST, {users: this.getUsers()}));
    }

    _onMessage (from, env) {
        switch (env.kind) {
            case KIND.CTRL:
                this._onCtrl(from, env);
                break;
            case KIND.PROPOSE:
                this._onPropose(from, env);
                break;
            case KIND.PRESENCE:
                if (this.isClientApproved(from)) {
                    env.payload.userId = from;
                    this.transport.broadcast(env, from);
                    this.emit('presence', from, env);
                }
                break;
            case KIND.SNAPSHOT:
                if (this.isClientApproved(from)) {
                    if (env.type === 'complete') this.markClientSynced(from);
                    this.emit('snapshot-message', from, env);
                }
                break;
            case KIND.ASSET:
                if (this.isClientApproved(from)) this.emit('asset-message', from, env);
                break;
        }
    }

    _onCtrl (from, env) {
        switch (env.type) {
            case CTRL.HELLO:
                this._onHello(from, env.payload);
                break;
            case CTRL.JOIN_CANCELLED: {
                const req = this.pendingJoinRequests.get(from);
                if (req) { this.pendingJoinRequests.delete(from); this.emit('join-request-cancelled', {requesterId: from}); }
                break;
            }
            case CTRL.USERNAME_CHANGE:
                if (this.isClientApproved(from)) {
                    const u = this.users.get(from);
                    if (u) u.username = env.payload.username;
                    this._broadcastUsersList();
                    this._emitUsersUpdated();
                }
                break;
            case CTRL.OPS_REQUEST:
                if (this.isClientApproved(from)) {
                    const ops = this.opsSince(env.payload.fromSeq);
                    if (ops === null) this.transport.send(from, ctrl(CTRL.RESYNC_REQUIRED, {}));
                    else ops.forEach(o => this.transport.send(from, o));
                }
                break;
        }
    }

    _onHello (from, payload) {
        if (payload.protocolVersion !== PROTOCOL_VERSION) {
            this.transport.send(from, ctrl(CTRL.JOIN_DENIED, {reason: '协议版本不匹配，请更新编辑器'}));
            return;
        }
        if (this._isBanned(from)) {
            this.transport.send(from, ctrl(CTRL.JOIN_DENIED, {reason: '你已被移出房间'}));
            return;
        }
        if (this.users.has(from) || this.privacy === 'public') {
            this._admitClient(from, payload.username, payload.lastAppliedSeq);
        } else {
            this.pendingJoinRequests.set(from, {id: from, username: payload.username, lastAppliedSeq: payload.lastAppliedSeq});
            this.emit('join-request-received', {requesterId: from, requesterUsername: payload.username});
        }
    }

    _admitClient (id, username, lastAppliedSeq) {
        const user = {id, username, isHost: false};
        this.users.set(id, user);
        this.transport.send(id, ctrl(CTRL.JOIN_APPROVED, {hostUsername: this.username}));
        this.transport.send(id, ctrl(CTRL.USERS_LIST, {users: this.getUsers()}));
        this.transport.broadcast(ctrl(CTRL.USER_JOINED, {user}));
        this.emit('user-joined', user);
        this._emitUsersUpdated();
        this.pendingSyncs.add(id);
        if (typeof lastAppliedSeq === 'number') {
            const ops = this.opsSince(lastAppliedSeq + 1);
            if (ops !== null) {
                ops.forEach(o => this.transport.send(id, o));
                this.markClientSynced(id);
                this.emit('snapshot-skipped', {peerId: id});
                return;
            }
        }
        this.emit('snapshot-needed', {peerId: id});
    }

    _onPropose (from, env) {
        if (!this.isClientApproved(from)) return;
        try {
            if (typeof this.applier.validate === 'function') this.applier.validate(env.type, env.payload);
            this.applier.apply(env.type, env.payload, {clientId: from});
        } catch (e) {
            this.transport.send(from, envelope(KIND.REJECT, REJECT_TYPE.OP_REJECT, {}, {
                clientOpId: env.clientOpId,
                reason: (e && e.message ? e.message : String(e)).slice(0, 200)
            }));
            return;
        }
        const applied = op(env.type, env.payload, {
            seq: ++this.seq,
            clientId: from,
            clientOpId: env.clientOpId
        });
        this._appendToLog(applied);
        this.transport.broadcast(applied);
        this.emit('op-applied', applied);
    }

    _isBanned (id) {
        const until = this._bannedPeers.get(id);
        if (until === undefined) return false;
        if (until < Date.now()) { this._bannedPeers.delete(id); return false; }
        return true;
    }

    _onPeerDisconnected (id) {
        const req = this.pendingJoinRequests.get(id);
        if (req) { this.pendingJoinRequests.delete(id); this.emit('join-request-cancelled', {requesterId: id}); return; }
        this._removeClient(id);
    }

    _removeClient (id) {
        const user = this.users.get(id);
        if (!user) return;
        this.users.delete(id);
        this.markClientSynced(id);
        this.transport.broadcast(ctrl(CTRL.USER_LEFT, {id}));
        this.emit('user-left', user);
        this._emitUsersUpdated();
    }
}

/* ============================================================
 * ClientSession —— 成员端
 * ============================================================ */
export class ClientSession extends Emitter {
    constructor (transport, applier, opts) {
        super();
        opts = opts || {};
        this.transport = transport;
        this.applier = applier;
        this.roomId = opts.roomId;
        this.username = opts.username || '玩家';
        this.isApproved = false;
        this.denied = false;
        this.stopped = false;
        this.lastAppliedSeq = null;
        this.users = new Map();
        this.pendingOps = [];
        this._clientOpCounter = 0;
        this._opBuffer = new Map();
        this._blockedOp = null;
        this._gapRequestTimer = null;
        this._gapResyncTimer = null;
        this._onMessage = this._onMessage.bind(this);
        this._onPeerDisconnected = this._onPeerDisconnected.bind(this);
    }

    get id () {
        return this.transport.id;
    }

    async connect () {
        await this.transport.join(this.roomId, {username: this.username});
        this.transport.on('message', this._onMessage);
        this.transport.on('peer-disconnected', this._onPeerDisconnected);
        this._sendHello();
    }

    destroy () {
        this.stopped = true;
        this.transport.off('message', this._onMessage);
        this.transport.off('peer-disconnected', this._onPeerDisconnected);
        this._clearGapTimers();
        this.users.clear();
        this.pendingOps = [];
        this._opBuffer.clear();
        this.removeAllListeners();
    }

    getUsers () {
        return Array.from(this.users.values());
    }

    cancelJoinRequest () {
        this.transport.sendToHost(ctrl(CTRL.JOIN_CANCELLED, {}));
    }

    changeUsername (name) {
        this.username = name;
        this.transport.sendToHost(ctrl(CTRL.USERNAME_CHANGE, {username: name}));
    }

    /** 成员本地操作：先发 propose，房主确认并分配 seq 后才会以 op 广播回来 */
    submitLocal (type, payload, meta) {
        meta = meta || {};
        const clientOpId = meta.clientOpId || ++this._clientOpCounter;
        const env = envelope(KIND.PROPOSE, type, payload, {clientOpId});
        // 记录待确认 OP（收到同名 clientOpId 的 op 时移除）
        this.pendingOps.push({clientOpId, type, payload});
        this.transport.sendToHost(env);
        return env;
    }

    /** 收到全量快照后设置基线 seq，并排空缓冲 */
    setBaseSeq (seq) {
        this.lastAppliedSeq = seq;
        this._blockedOp = null;
        this._drainBuffer();
    }

    /** 请求从 lastAppliedSeq+1 开始的缺失 OP */
    requestOps () {
        const fromSeq = (this.lastAppliedSeq === null ? 0 : this.lastAppliedSeq) + 1;
        this.transport.sendToHost(ctrl(CTRL.OPS_REQUEST, {fromSeq}));
    }

    _sendHello () {
        this.transport.sendToHost(ctrl(CTRL.HELLO, {
            protocolVersion: PROTOCOL_VERSION,
            username: this.username,
            lastAppliedSeq: this.lastAppliedSeq
        }));
    }

    _onMessage (from, env) {
        if (from !== this.transport.hostPeerId && from !== this.id) {
            // 成员之间不直接收 OP（统一由房主广播），只处理 presence
            if (env.kind === KIND.PRESENCE) this.emit('presence', from, env);
            return;
        }
        switch (env.kind) {
            case KIND.CTRL:
                this._onCtrl(from, env);
                break;
            case KIND.OP:
                this._onOp(env);
                break;
            case KIND.REJECT:
                this._onReject(env);
                break;
            case KIND.SNAPSHOT:
                this.emit('snapshot-message', from, env);
                break;
            case KIND.ASSET:
                this.emit('asset-message', from, env);
                break;
        }
    }

    _onCtrl (from, env) {
        switch (env.type) {
            case CTRL.JOIN_APPROVED:
                if (!this.isApproved) {
                    this.isApproved = true;
                    this.emit('join-approved', env.payload);
                    this.requestOps();
                }
                break;
            case CTRL.JOIN_DENIED:
                this.denied = true;
                this.emit('join-denied', env.payload);
                break;
            case CTRL.KICK:
                this.emit('kicked', env.payload);
                break;
            case CTRL.USERS_LIST:
                this.users = new Map((env.payload.users || []).map(u => [u.id, u]));
                this.emit('users-updated', {users: this.getUsers()});
                break;
            case CTRL.USER_JOINED: {
                const u = env.payload.user;
                this.users.set(u.id, u);
                this.emit('user-joined', u);
                break;
            }
            case CTRL.USER_LEFT: {
                const u = this.users.get(env.payload.id);
                this.users.delete(env.payload.id);
                if (u) this.emit('user-left', u);
                break;
            }
            case CTRL.USERNAME_CHANGE:
                break;
            case CTRL.PRIVACY_CHANGED:
                this.emit('room-privacy-changed', env.payload.privacy);
                break;
            case CTRL.RESYNC_REQUIRED:
                this.emit('resync-needed', {reason: 'host requires full resync'});
                break;
            case CTRL.SESSION_READY:
                this.emit('session-ready');
                break;
            case CTRL.PING:
                this.transport.send(from, {v: 1, kind: 'ctrl', type: 'pong', payload: {}});
                break;
        }
    }

    _onOp (env) {
        if (this._blockedOp) { this._bufferOp(env); return; }
        if (this.lastAppliedSeq === null) { this._bufferOp(env); return; }
        if (env.seq <= this.lastAppliedSeq) {
            // 自己发的 OP 回环：从 pending 移除
            this._resolvePending(env.clientOpId);
            return;
        }
        if (env.seq === this.lastAppliedSeq + 1) {
            this._applyOp(env);
            this._drainBuffer();
        } else {
            this._bufferOp(env);
            this._scheduleGapRecovery();
        }
    }

    _onReject (env) {
        const idx = this.pendingOps.findIndex(o => o.clientOpId === env.clientOpId);
        if (idx >= 0) this.pendingOps.splice(idx, 1);
        this.emit('op-rejected', env.payload);
    }

    _resolvePending (clientOpId) {
        const idx = this.pendingOps.findIndex(o => o.clientOpId === clientOpId);
        if (idx >= 0) this.pendingOps.splice(idx, 1);
    }

    _bufferOp (env) {
        if (this._opBuffer.size >= OP_BUFFER_LIMIT) {
            this._opBuffer.clear();
            this.emit('resync-needed', {reason: 'op buffer overflow'});
            return;
        }
        this._opBuffer.set(env.seq, env);
    }

    _drainBuffer () {
        while (this._blockedOp === null && this.lastAppliedSeq !== null) {
            const next = this._opBuffer.get(this.lastAppliedSeq + 1);
            if (!next) break;
            this._opBuffer.delete(this.lastAppliedSeq + 1);
            this._applyOp(next);
        }
    }

    _applyOp (env) {
        try {
            this.applier.apply(env.type, env.payload, {clientId: env.clientId, seq: env.seq});
        } catch (e) {
            this.emit('apply-error', {op: env, error: e});
        }
        this.lastAppliedSeq = env.seq;
        this._resolvePending(env.clientOpId);
        this.emit('op-applied', env);
    }

    _scheduleGapRecovery () {
        if (this._gapRequestTimer) return;
        this._gapRequestTimer = setTimeout(() => {
            this._gapRequestTimer = null;
            this.requestOps();
            if (!this._gapResyncTimer) {
                this._gapResyncTimer = setTimeout(() => {
                    this._gapResyncTimer = null;
                    this.emit('resync-needed', {reason: 'op gap not recovered'});
                }, GAP_RESYNC_DELAY);
            }
        }, GAP_REQUEST_DELAY);
    }

    _clearGapTimers () {
        if (this._gapRequestTimer) { clearTimeout(this._gapRequestTimer); this._gapRequestTimer = null; }
        if (this._gapResyncTimer) { clearTimeout(this._gapResyncTimer); this._gapResyncTimer = null; }
    }

    _onPeerDisconnected (id) {
        if (id === this.transport.hostPeerId) this.emit('host-left');
    }
}
