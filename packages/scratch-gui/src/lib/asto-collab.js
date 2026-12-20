/**
 * ASTO 实时协作引擎（自研 P2P）。
 * - 信令：MQTT over WebSocket，多个公共服务器自动 fallback
 * - 互联：WebRTC DataChannel Mesh，点对点直连；连不上自动降级 MQTT 中继
 * - 语义：房间类型（参观/协同）、权限系统、作品与拓展同步、加入审批、聊天、角色色标
 * 不加载任何拓展，全部在编辑器内自研。
 */
import {MqttClient, SERVERS, DEFAULT_SERVER, roomTopic, randId} from './asto-collab-mqtt';

const USER_KEY = 'asto:collab:username';
const COLOR_KEY = 'asto:collab:color';

// 服务器有序列表：默认优先，其余兜底
const SERVER_LIST = [DEFAULT_SERVER];
Object.keys(SERVERS).forEach(k => {
    const url = SERVERS[k];
    if (SERVER_LIST.indexOf(url) === -1) SERVER_LIST.push(url);
});

// 成员配色（右下角头像 / 角色图标）
const PALETTE = ['#5bb8b0', '#e8734a', '#7c6bd6', '#e0a53c', '#4a90d9', '#d95b8f', '#4caf7d', '#8b6f47'];

// 权限项
export const PERMISSION_KEYS = [
    'loadExtension', 'placeBlock', 'deleteSprite', 'importSound', 'importSprite', 'deleteFile'
];
export const PERMISSION_LABELS = {
    loadExtension: '加载拓展',
    placeBlock: '放置积木',
    deleteSprite: '删除角色',
    importSound: '导入音频',
    importSprite: '导入角色',
    deleteFile: '删除文件'
};
const ALL_PERMISSIONS = () => {
    const p = {};
    PERMISSION_KEYS.forEach(k => { p[k] = true; });
    return p;
};
const NONE_PERMISSIONS = () => {
    const p = {};
    PERMISSION_KEYS.forEach(k => { p[k] = false; });
    return p;
};

const MSG = {
    HELLO: 'hello', READY: 'ready', APPROVE: 'approve', REJECT: 'reject',
    PING: 'ping', PONG: 'pong', LEAVE: 'leave', KICK: 'kick',
    OFFER: 'offer', ANSWER: 'answer', ICE: 'ice', CHUNK: 'chunk', DATA: 'data',
    PROJECT: 'project' // 作品大数据：走 P2P DC 传输，避免 MQTT 限速
};
const DIRECTED = {offer: 1, answer: 1, ice: 1, kick: 1, reject: 1, approve: 1, chunk: 1, ready: 1};

const ICE_SERVERS = [
    {urls: 'stun:stun.miwifi.com:3478'},
    {urls: 'stun:stun.ideasip.com:3478'},
    {urls: 'stun:global.stun.twilio.com:3478'},
    {urls: 'stun:stun.l.google.com:19302'}
];
// 分片大小：MQTT 单帧上限通常 128KB，48KB 兼顾速度与安全；P2P 直连无需分片
const CHUNK_SIZE = 48000;

class CollabEngine {
    constructor () {
        this.client = null;
        this.listeners = new Set();
        this.eventListeners = new Map();
        this.reset();
    }

    reset () {
        this._stopTimers();
        this.status = 'idle'; // idle | joining | loading | connected | error
        this.error = '';
        this.role = null; // host | guest
        this.config = {roomName: '', password: '', type: 'edit'}; // type: view | edit
        this.me = null;
        this.users = new Map(); // id -> {id,name,color,role,isMe,mode,rtt,permissions,joinedAt}
        this.hostId = null;
        this.permissions = ALL_PERMISSIONS(); // 全局权限（房主可改）
        this.messages = [];
        this.joinRequests = []; // {id,name,color,ts,timer}
        this.project = null;
        this.serverIndex = 0;
        this.server = SERVER_LIST[0];
        this.manualLeave = false;
        this.reconnectTimer = null;
        this.reconnectDelay = 1500;
        this.peers = {}; // id -> Peer {id,pc,dc,mode,lastSeen,rtt}
        this._pendingIce = {};
        this._seq = 0;
        this._seen = new Map();
        this._chunks = new Map();
        this._helloTimer = null;
        this._heartbeat = null;
        this._checkTimer = null;
        this._approvalTimers = new Map();
        this.pendingProject = null; // 待通过 P2P 发给新成员的作品 {to, project}
        this._loadFallback = null;
        this._projectFallback = null;
    }

    /* ---------------- 订阅 ---------------- */
    subscribe (fn) {
        this.listeners.add(fn);
        fn(this.snapshot());
        return () => this.listeners.delete(fn);
    }

    on (event, fn) {
        if (!this.eventListeners.has(event)) this.eventListeners.set(event, new Set());
        this.eventListeners.get(event).add(fn);
        return () => this.eventListeners.get(event).delete(fn);
    }

    _emitEvent (event, payload) {
        const set = this.eventListeners.get(event);
        if (set) set.forEach(fn => { try { fn(payload); } catch (e) { /* ignore */ } });
    }

    _emit () {
        const snap = this.snapshot();
        this.listeners.forEach(fn => { try { fn(snap); } catch (e) { /* ignore */ } });
    }

    snapshot () {
        return {
            status: this.status,
            error: this.error,
            role: this.role,
            config: {...this.config},
            me: this.me ? {...this.me} : null,
            hostId: this.hostId,
            users: [...this.users.values()].sort(cmpUser).map(u => ({...u})),
            permissions: {...this.permissions},
            messages: this.messages.slice(),
            joinRequests: this.joinRequests.map(r => ({id: r.id, name: r.name, color: r.color, ts: r.ts})),
            server: this.server
        };
    }

    get username () {
        try {
            let u = localStorage.getItem(USER_KEY);
            if (!u) { u = '玩家' + randId(3); localStorage.setItem(USER_KEY, u); }
            return u;
        } catch (e) { return '玩家' + randId(3); }
    }

    setUsername (name) {
        const n = String(name || '').trim().slice(0, 24) || ('玩家' + randId(3));
        try { localStorage.setItem(USER_KEY, n); } catch (e) { /* ignore */ }
        if (this.me) {
            this.me.name = n;
            const self = this.users.get(this.me.id);
            if (self) self.name = n;
            this._broadcastData({kind: 'member-update', id: this.me.id, name: n, color: this.me.color});
            this._emit();
        }
    }

    get myColor () {
        try {
            let c = localStorage.getItem(COLOR_KEY);
            if (!c) { c = PALETTE[Math.floor(Math.random() * PALETTE.length)]; localStorage.setItem(COLOR_KEY, c); }
            return c;
        } catch (e) { return PALETTE[0]; }
    }

    /* ---------------- 加入 / 创建 ---------------- */
    createRoom (opts) {
        opts = opts || {};
        const name = String(opts.roomName || '').trim() || ('房间-' + randId(4));
        return this._join(name, opts, 'host');
    }

    joinRoom (opts) {
        opts = opts || {};
        const name = String(opts.roomName || '').trim();
        if (!name) {
            this.status = 'error';
            this.error = '请输入房间名';
            this._emit();
            return Promise.resolve(false);
        }
        return this._join(name, opts, 'guest');
    }

    _join (roomName, opts, role) {
        this.reset();
        this.manualLeave = false;
        this.config = {
            roomName,
            password: String(opts.password || ''),
            type: (opts.type === 'view') ? 'view' : 'edit'
        };
        this.role = role;
        this.status = role === 'host' ? 'connected' : 'joining';
        const myId = randId(8);
        this.me = {
            id: myId,
            name: this.username,
            color: this.myColor,
            role,
            isMe: true,
            mode: 'relay',
            rtt: -1,
            joinedAt: Date.now(),
            permissions: (role === 'host' || this.config.type === 'edit') ? ALL_PERMISSIONS() : NONE_PERMISSIONS()
        };
        this.users.set(myId, this.me);
        if (role === 'host') {
            this.hostId = myId;
            this.me.host = true;
        }
        this._emit();

        this.serverIndex = 0;
        return this._connect(role === 'guest');
    }

    _connect (announce) {
        this.server = SERVER_LIST[this.serverIndex % SERVER_LIST.length];
        if (announce) { this.status = 'joining'; this._emit(); }
        const client = new MqttClient(this.server, 'asto-' + randId(8), {keepalive: 60});
        this.client = client;
        let opened = false;
        const topic = roomTopic(this.config.roomName, this.config.password);

        client.onOpen = () => {
            if (opened) return;
            opened = true;
            client.subscribe(topic);
            client.onSubscribed = () => {
                if (this.client !== client) return;
                if (this.role === 'host') {
                    this.status = 'connected';
                    this._emit();
                } else {
                    // 申请加入：发 hello，等房主审批
                    this._sendSignal({t: MSG.HELLO, id: this.me.id, name: this.me.name, color: this.me.color, wantJoin: 1});
                }
            };
            setTimeout(() => {
                if (this.client !== client) return;
                if (this.role === 'host' && this.status === 'joining') { this.status = 'connected'; this._emit(); }
                if (this.role === 'guest' && this.status === 'joining') {
                    this._sendSignal({t: MSG.HELLO, id: this.me.id, name: this.me.name, color: this.me.color, wantJoin: 1});
                }
            }, 600);
            this._startTimers();
        };
        client.onClose = () => {
            if (this.manualLeave || this.client !== client) return;
            this._scheduleReconnect();
        };
        client.onError = () => { /* catch 统一处理 */ };
        client.onMessage = (t, p) => {
            if (t === topic) this._onSignal(p);
        };

        return client.connect().then(() => true).catch(() => {
            if (this.manualLeave || this.client !== client) return false;
            if (this.serverIndex < SERVER_LIST.length - 1) {
                this.serverIndex += 1;
                return this._connect(false);
            }
            this.status = 'error';
            this.error = '无法连接信令服务器，请检查网络后重试';
            this._emit();
            return false;
        });
    }

    _scheduleReconnect () {
        if (this.reconnectTimer || this.manualLeave) return;
        this.status = 'error';
        this.error = '连接中断，正在重连…';
        this._emit();
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (this.manualLeave) return;
            this.serverIndex = (this.serverIndex + 1) % SERVER_LIST.length;
            this._connect(false);
        }, this.reconnectDelay);
        this.reconnectDelay = Math.min(this.reconnectDelay * 1.6, 10000);
    }

    /* ---------------- 信令 ---------------- */
    _sendSignal (obj) {
        if (!this.client || !this.client.connected) return false;
        try {
            return this.client.publish(roomTopic(this.config.roomName, this.config.password), JSON.stringify(obj));
        } catch (e) { return false; }
    }

    _dedup (mid) {
        if (!mid) return false;
        if (this._seen.has(mid)) return true;
        this._seen.set(mid, 1);
        if (this._seen.size > 600) {
            const first = this._seen.keys().next().value;
            this._seen.delete(first);
        }
        return false;
    }

    _onSignal (raw) {
        let m;
        try { m = JSON.parse(raw); } catch (e) { return; }
        if (!m || !m.id || m.id === this.me.id) return;

        // 分片重组
        if (m.t === MSG.CHUNK) {
            if (m.to && m.to !== this.me.id) return;
            this._onChunk(m);
            return;
        }

        if (m.t === MSG.HELLO && m.wantJoin) {
            if (this.role !== 'host') return; // 只有房主审批
            if (this.users.has(m.id) || this.joinRequests.some(r => r.id === m.id)) return;
            const req = {id: m.id, name: m.name || m.id, color: m.color || PALETTE[0], ts: Date.now()};
            this.joinRequests.push(req);
            // 20 秒倒计时，超时默认拒绝
            const timer = setTimeout(() => this.respondJoin(m.id, false), 20000);
            this._approvalTimers.set(m.id, timer);
            this._emit();
            this._emitEvent('join-request', {...req});
            return;
        }

        if (m.t === MSG.APPROVE) {
            if (m.to !== this.me.id) return;
            this._handleApprove(m);
            return;
        }
        if (m.t === MSG.PROJECT) {
            if (m.to !== this.me.id) return;
            this._handleProject(m.project);
            return;
        }
        if (m.t === MSG.REJECT) {
            if (m.to !== this.me.id) return;
            this.status = 'error';
            this.error = m.reason || '房主拒绝了你的加入申请';
            this._emit();
            return;
        }
        if (m.t === MSG.KICK) {
            if (m.to !== this.me.id) return;
            this._emitEvent('kicked', {reason: m.reason || '你已被房主移出房间'});
            this.kickedOut();
            return;
        }

        if (m.t === MSG.LEAVE) {
            this._removePeer(m.id);
            return;
        }

        if (m.t === MSG.PING || m.t === MSG.PONG) {
            if (m.t === MSG.PING) {
                if (!this.users.has(m.id)) this._addPassiveUser(m);
                this._sendSignal({t: MSG.PONG, id: this.me.id, to: m.id, ts: m.ts});
            } else if (m.ts) {
                const u = this.users.get(m.id);
                if (u) { u.rtt = Math.max(0, Date.now() - m.ts); }
            }
            return;
        }

        if (m.t === MSG.OFFER) { this._handleOffer(m); return; }
        if (m.t === MSG.ANSWER) {
            const peer = this.peers[m.id];
            if (peer && peer.pc && peer.pc.signalingState !== 'stable') {
                try { peer.pc.setRemoteDescription({type: 'answer', sdp: m.sdp}); } catch (e) { /* ignore */ }
            }
            return;
        }
        if (m.t === MSG.ICE) {
            if (!m.cand) return;
            const peer = this.peers[m.id];
            if (!peer || !peer.pc || !peer.pc.remoteDescription) {
                (this._pendingIce[m.id] = this._pendingIce[m.id] || []).push(m.cand);
                return;
            }
            try { peer.pc.addIceCandidate(m.cand); } catch (e) { /* ignore */ }
        }

        if (m.t === MSG.DATA) {
            if (m.to && m.to !== this.me.id) return;
            if (this._dedup(m.i)) return;
            this._onData(m.id, m.d);
        }
    }

    _onChunk (m) {
        const key = m.chunkId;
        let buf = this._chunks.get(key);
        if (!buf) { buf = {parts: [], total: m.total, from: m.id, got: 0}; this._chunks.set(key, buf); }
        if (buf.parts[m.seq] === undefined) buf.got += 1;
        buf.parts[m.seq] = m.data;
        if (buf.parts.length > 2000) { this._chunks.delete(key); return; } // 防恶意超大
        // 接收进度（仅作品传输相关的大分片才广播，避免心跳噪声）
        if (buf.total > 3) {
            this._emitEvent('sync-progress', {phase: 'recv', done: buf.got, total: buf.total, unit: 'chunks'});
        }
        if (buf.got === buf.total) {
            this._chunks.delete(key);
            const json = buf.parts.join('');
            this._onSignal(json);
        }
    }

    _sendReliable (obj, to) {
        obj.i = this.me.id + ':' + (++this._seq);
        if (to) obj.to = to;
        const json = JSON.stringify(obj);
        const peer = to ? this.peers[to] : null;
        // 小消息：P2P 直连优先，否则 MQTT 单帧
        if (json.length <= CHUNK_SIZE) {
            if (peer && this._canP2P(peer)) {
                try { peer.dc.send(json); return true; } catch (e) { /* 落中继 */ }
            }
            return this._sendSignal(obj);
        }
        // 大消息分片：48KB/片。接收端按 chunkId 聚合，不要求 P2P/MQTT 来源一致
        const chunkId = this.me.id + ':' + (++this._seq);
        const count = Math.ceil(json.length / CHUNK_SIZE);
        const p2p = peer && this._canP2P(peer);
        for (let i = 0; i < count; i++) {
            const chunk = {
                t: MSG.CHUNK, id: this.me.id, to, chunkId, seq: i, total: count,
                data: json.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
            };
            if (p2p) {
                try { peer.dc.send(JSON.stringify(chunk)); continue; } catch (e) { /* 该片落 MQTT */ }
            }
            this._sendSignal(chunk);
        }
        return true;
    }

    /* ---------------- 审批 ---------------- */
    async respondJoin (id, accept) {
        const timer = this._approvalTimers.get(id);
        if (timer) { clearTimeout(timer); this._approvalTimers.delete(id); }
        const idx = this.joinRequests.findIndex(r => r.id === id);
        if (idx < 0) return;
        const req = this.joinRequests[idx];
        this.joinRequests.splice(idx, 1);
        if (accept) {
            // 实时取房主当前作品快照（完整 sb3，素材内嵌）。__astoGetProject 返回 Promise
            let project = this.project;
            try {
                if (typeof window !== 'undefined' && window.__astoGetProject) {
                    const snap = await window.__astoGetProject();
                    project = snap || project;
                }
            } catch (e) { /* ignore */ }
            this.project = project;
            // approve 只带元数据（小消息，走 MQTT 单帧，秒到）。作品大数据改走 P2P DC。
            this._sendSignal({
                t: MSG.APPROVE, id: this.me.id, to: id,
                hostId: this.me.id,
                type: this.config.type,
                permissions: {...this.permissions},
                users: [...this.users.values()].filter(u => !u.isMe).map(u => ({
                    id: u.id, name: u.name, color: u.color, role: u.role, permissions: u.permissions
                }))
            });
            // 作品暂存，等与该成员的 DC 建立后发送；同时设 MQTT 兜底定时器（P2P 失败时）
            this.pendingProject = {to: id, project};
            const size = (project && project.sb3) ? project.sb3.length : 0;
            this._emitEvent('sync-progress', {phase: 'send', done: 0, total: size, size});
            this._addPeerUser({id: req.id, name: req.name, color: req.color, role: 'guest'});
            // 兜底：4 秒后若 DC 仍未建立，走 MQTT 分片发作品（保证一定能收到）
            if (this._projectFallback) clearTimeout(this._projectFallback);
            this._projectFallback = setTimeout(() => {
                if (this.pendingProject && this.pendingProject.to === id) {
                    this._sendProjectViaMQTT(id, this.pendingProject.project);
                    this.pendingProject = null;
                }
            }, 4000);
        } else {
            this._sendSignal({t: MSG.REJECT, id: this.me.id, to: id, reason: '房主拒绝了你的加入申请'});
        }
        this._emit();
    }

    _handleApprove (m) {
        this.role = 'guest';
        this.hostId = m.hostId;
        this.config.type = m.type || 'edit';
        this.permissions = {...(m.permissions || ALL_PERMISSIONS())};
        this.users.clear();
        this.users.set(this.me.id, this.me);
        this.me.role = 'guest';
        this.me.host = false;
        (m.users || []).forEach(u => {
            this.users.set(u.id, {...u, isMe: false, mode: 'relay', rtt: -1});
            this._ensurePeer(u.id);
        });
        // 成员主动与房主建 P2P（用于接收作品大数据）
        this._ensurePeer(this.hostId);
        // 等待房主通过 project 消息推送作品（DC 或 MQTT）
        this.status = 'loading';
        this._emit();
        // 兜底：无论作品是否加载成功，20 秒后自动进入房间，避免加载卡死
        if (this._loadFallback) clearTimeout(this._loadFallback);
        this._loadFallback = setTimeout(() => this.markLoaded(), 20000);
        // 通知其他成员我上线了
        this._sendSignal({t: MSG.READY, id: this.me.id, name: this.me.name, color: this.me.color});
    }

    /** 成员端作品（含拓展）加载完成后调用 */
    markLoaded () {
        if (this.status === 'loading') {
            this.status = 'connected';
            this._emit();
        }
    }

    /** 成员收到作品（走 DC 或 MQTT 分片重组后）→ 触发加载 */
    _handleProject (project) {
        if (!project) return;
        this.project = project;
        this.status = 'loading';
        this._emit();
        this._emitEvent('project', {project});
        // 加载器完成后会 markLoaded；这里再留一个 6 秒兜底
        if (this._loadFallback) clearTimeout(this._loadFallback);
        this._loadFallback = setTimeout(() => this.markLoaded(), 6000);
    }

    /** 房主：通过 P2P DC 把作品发给指定成员（无速率限制，秒传） */
    _sendProjectViaDC (to) {
        if (!this.pendingProject || this.pendingProject.to !== to) return false;
        const peer = this.peers[to];
        if (!peer || !this._canP2P(peer)) return false;
        const project = this.pendingProject.project;
        if (this._projectFallback) { clearTimeout(this._projectFallback); this._projectFallback = null; }
        this.pendingProject = null;
        const size = (project && project.sb3) ? project.sb3.length : 0;
        this._emitEvent('sync-progress', {phase: 'send', done: size, total: size, size});
        this._sendReliable({t: MSG.PROJECT, id: this.me.id, to, project}, to);
        return true;
    }

    /** 房主：MQTT 兜底发送作品（P2P 建立失败时，分片慢但可靠） */
    _sendProjectViaMQTT (to, project) {
        if (!project) return;
        const size = (project.sb3) ? project.sb3.length : 0;
        this._emitEvent('sync-progress', {phase: 'send', done: 0, total: size, size});
        this._sendReliable({t: MSG.PROJECT, id: this.me.id, to, project}, to);
    }

    _addPassiveUser (m) {
        if (!this.users.has(m.id)) {
            this._addPeerUser({id: m.id, name: m.name || m.id, color: m.color || PALETTE[0], role: 'guest'});
        }
    }

    _addPeerUser (info) {
        if (this.users.has(info.id)) {
            const u = this.users.get(info.id);
            if (info.name) u.name = info.name;
            if (info.color) u.color = info.color;
            return u;
        }
        const u = {
            ...info,
            isMe: false,
            mode: 'relay',
            rtt: -1,
            joinedAt: Date.now(),
            permissions: info.permissions || {...this.permissions}
        };
        this.users.set(info.id, u);
        this._ensurePeer(info.id);
        this._emit();
        return u;
    }

    /* ---------------- P2P（WebRTC Mesh + 中继） ---------------- */
    _ensurePeer (id) {
        if (this.peers[id]) return this.peers[id];
        const peer = {id, pc: null, dc: null, mode: 'relay', lastSeen: Date.now(), rtt: -1};
        this.peers[id] = peer;
        // id 小的一方发起 offer，避免双方同时发起冲突
        if (this.me.id < id) this._initiate(peer);
        return peer;
    }

    _iceConfig () { return {iceServers: ICE_SERVERS, iceCandidatePoolSize: 2}; }

    _newPC (peer) {
        try { peer.pc = new RTCPeerConnection(this._iceConfig()); } catch (e) { return null; }
        const pc = peer.pc;
        pc.onicecandidate = ev => {
            if (ev && ev.candidate) {
                this._sendSignal({
                    t: MSG.ICE, id: this.me.id, to: peer.id,
                    cand: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate
                });
            }
        };
        pc.ondatachannel = ev => this._bindDC(peer, ev.channel);
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
                peer.mode = 'relay';
                this._updateUserMode(peer.id, 'relay');
            }
        };
        return pc;
    }

    _bindDC (peer, dc) {
        peer.dc = dc;
        try {
            dc.binaryType = 'string';
            dc.onopen = () => {
                peer.mode = 'p2p';
                peer.lastSeen = Date.now();
                this._updateUserMode(peer.id, 'p2p');
                // 房主：DC 建立后立刻把作品推送给该成员（大数据走 DC，无 MQTT 限速）
                if (this.role === 'host' && this.pendingProject && this.pendingProject.to === peer.id) {
                    this._sendProjectViaDC(peer.id);
                }
            };
            dc.onclose = () => {
                peer.mode = 'relay';
                this._updateUserMode(peer.id, 'relay');
            };
            dc.onmessage = ev => {
                let m;
                try { m = JSON.parse(ev.data); } catch (e) { return; }
                if (m.t === MSG.CHUNK) {
                    if (m.to && m.to !== this.me.id) return;
                    this._onChunk(m);
                    return;
                }
                if (m.t === MSG.PING) { this._sendReliable({t: MSG.PONG, id: this.me.id, ts: m.ts}, peer.id); return; }
                if (m.t === MSG.PONG) {
                    if (m.ts) { peer.rtt = Math.max(0, Date.now() - m.ts); this._updateUserMode(peer.id, peer.mode); }
                    return;
                }
                if (m.t === MSG.DATA) { if (!this._dedup(m.i)) this._onData(peer.id, m.d); }
            };
        } catch (e) { /* ignore */ }
    }

    _updateUserMode (id, mode) {
        const u = this.users.get(id);
        if (u && u.mode !== mode) { u.mode = mode; this._emit(); }
    }

    _initiate (peer) {
        const pc = peer.pc || this._newPC(peer);
        if (!pc) { peer.mode = 'relay'; return; }
        let dc;
        try { dc = pc.createDataChannel('asto-collab', {ordered: true}); } catch (e) { peer.mode = 'relay'; return; }
        this._bindDC(peer, dc);
        pc.createOffer().then(o => pc.setLocalDescription(o)).then(() => {
            this._sendSignal({t: MSG.OFFER, id: this.me.id, to: peer.id, sdp: pc.localDescription.sdp});
        }).catch(() => { peer.mode = 'relay'; });
    }

    _handleOffer (m) {
        const peer = this._ensurePeer(m.id);
        const pc = peer.pc || this._newPC(peer);
        if (!pc) return;
        pc.setRemoteDescription({type: 'offer', sdp: m.sdp})
            .then(() => pc.createAnswer())
            .then(a => pc.setLocalDescription(a))
            .then(() => {
                this._sendSignal({t: MSG.ANSWER, id: this.me.id, to: peer.id, sdp: pc.localDescription.sdp});
                const pend = this._pendingIce[peer.id];
                if (pend) { pend.forEach(c => { try { pc.addIceCandidate(c); } catch (e) { /* ignore */ } }); delete this._pendingIce[peer.id]; }
            }).catch(() => { peer.mode = 'relay'; });
    }

    _canP2P (peer) { return peer.dc && peer.dc.readyState === 'open'; }

    _removePeer (id) {
        const peer = this.peers[id];
        if (peer) {
            try { if (peer.dc) peer.dc.close(); } catch (e) { /* ignore */ }
            try { if (peer.pc) peer.pc.close(); } catch (e) { /* ignore */ }
            delete this.peers[id];
        }
        if (this.users.has(id)) { this.users.delete(id); this._emit(); }
    }

    _startTimers () {
        this._stopTimers();
        this._heartbeat = setInterval(() => {
            if (this.status !== 'connected' && this.status !== 'loading') return;
            this._sendSignal({t: MSG.PING, id: this.me.id, ts: Date.now()});
            for (const id in this.peers) {
                const p = this.peers[id];
                if (this._canP2P(p)) {
                    try { p.dc.send(JSON.stringify({t: MSG.PING, id: this.me.id, ts: Date.now()})); } catch (e) { /* ignore */ }
                }
            }
        }, 4000);
        this._checkTimer = setInterval(() => {
            const now = Date.now();
            for (const id in this.peers) {
                const p = this.peers[id];
                if (now - p.lastSeen > 15000 && this._canP2P(p) === false && p.mode === 'p2p') {
                    p.mode = 'relay';
                    this._updateUserMode(id, 'relay');
                }
            }
        }, 3000);
    }

    _stopTimers () {
        if (this._heartbeat) { clearInterval(this._heartbeat); this._heartbeat = null; }
        if (this._checkTimer) { clearInterval(this._checkTimer); this._checkTimer = null; }
    }

    /* ---------------- 应用数据 ---------------- */
    _broadcastData (d) { this._sendReliable({t: MSG.DATA, id: this.me.id, d}); }
    _sendDataTo (id, d) { this._sendReliable({t: MSG.DATA, id: this.me.id, to: id, d}); }

    _onData (fromId, d) {
        if (!d) return;
        // ASTO v2: BILUP 协作协议透传通道。我们的服务器只负责转发 opaque 信封，
        // 上层协作内核（asto-collab2-*）负责解析与状态机。不干扰现有 chat/project 等消息。
        if (d.kind === 'proto') {
            this._emitEvent('proto-message', {from: fromId, env: d.env});
            return;
        }
        if (d.kind === 'chat') {
            const msg = {
                id: fromId + '-' + (d.ts || Date.now()),
                from: fromId,
                name: d.name || (this.users.get(fromId) || {}).name || fromId,
                text: String(d.text || '').slice(0, 500),
                ts: d.ts || Date.now(),
                mine: false
            };
            this.messages.push(msg);
            if (this.messages.length > 200) this.messages = this.messages.slice(-200);
            this._emit();
            this._emitEvent('chat', msg);
        } else if (d.kind === 'member-update') {
            const u = this.users.get(d.id);
            if (u) { if (d.name) u.name = d.name; if (d.color) u.color = d.color; this._emit(); }
        } else if (d.kind === 'role') {
            const u = this.users.get(d.id || fromId);
            if (u) { u.spriteIndex = d.spriteIndex; u.spriteColor = d.spriteColor; this._emit(); }
        } else if (d.kind === 'project') {
            this.project = d.project;
            this._emitEvent('project', {project: d.project});
        } else if (d.kind === 'permissions') {
            if (d.global) this.permissions = {...d.global};
            if (d.userId && this.users.has(d.userId)) this.users.get(d.userId).permissions = {...d.perms};
            if (d.userId === this.me.id && d.perms) this.me.permissions = {...d.perms};
            this._emit();
        }
    }

    /* ---------------- 协作协议 v2 透传（服务器由我们控制） ---------------- */

    /** 向指定成员发送一个协作协议信封 */
    sendProto (to, env) {
        this._sendDataTo(to, {kind: 'proto', env});
    }

    /** 向全员广播一个协作协议信封 */
    broadcastProto (env) {
        this._broadcastData({kind: 'proto', env});
    }

    /** 我的成员 id（作为 protocol clientId） */
    get myId () {
        return this.me ? this.me.id : null;
    }

    /* ---------------- 对外 API ---------------- */
    sendChat (text) {
        const t = String(text || '').trim();
        if (!t || this.status !== 'connected') return;
        const msg = {
            id: this.me.id + '-' + Date.now(),
            from: this.me.id,
            name: this.me.name,
            text: t.slice(0, 500),
            ts: Date.now(),
            mine: true
        };
        this.messages.push(msg);
        if (this.messages.length > 200) this.messages = this.messages.slice(-200);
        this._broadcastData({kind: 'chat', name: this.me.name, text: msg.text, ts: msg.ts});
        this._emit();
    }

    /** 权限检查：房主永远允许；参观模式禁止编辑类操作 */
    can (action) {
        if (!this.me) return true;
        if (this.role === 'host') return true;
        if (this.config.type === 'view') return false;
        const p = this.me.permissions || {};
        return p[action] !== false;
    }

    /** 房主：设置全局权限 */
    setGlobalPermission (key, value) {
        if (this.role !== 'host' || PERMISSION_KEYS.indexOf(key) < 0) return;
        this.permissions[key] = !!value;
        this.users.forEach(u => {
            if (!u.isMe && !u.permOverride) u.permissions = {...this.permissions};
        });
        this.me.permissions = {...this.permissions};
        this._broadcastData({kind: 'permissions', global: {...this.permissions}});
        this._emit();
    }

    /** 房主：设置单人权限（覆盖全局） */
    setUserPermission (userId, key, value) {
        if (this.role !== 'host' || PERMISSION_KEYS.indexOf(key) < 0) return;
        const u = this.users.get(userId);
        if (!u || u.isMe) return;
        u.permOverride = u.permOverride || {...u.permissions};
        u.permOverride[key] = !!value;
        u.permissions = {...u.permOverride};
        this._sendDataTo(userId, {kind: 'permissions', userId, perms: {...u.permissions}});
        this._emit();
    }

    /** 房主：切换房间锁定（新成员需审批） */
    setLocked (locked) {
        this._sendDataTo(this.hostId, {kind: 'locked', value: !!locked});
    }

    /** 房主：更新作品 JSON（成员端同步） */
    syncProject (json) {
        this.project = json;
        if (this.role === 'host') this._broadcastData({kind: 'project', project: json});
    }

    /** 广播当前所在角色与颜色（右下角头像 + 角色图标） */
    broadcastRole (spriteIndex, spriteColor) {
        this.me.spriteIndex = spriteIndex;
        this.me.spriteColor = spriteColor;
        this._broadcastData({kind: 'role', id: this.me.id, spriteIndex, spriteColor});
        this._emit();
    }

    kick (id) {
        if (this.role !== 'host') return;
        this._sendSignal({t: MSG.KICK, id: this.me.id, to: id, reason: '你已被房主移出房间'});
        this._removePeer(id);
    }

    inviteUrl () {
        if (!this.config.roomName) return '';
        const base = location.href.split('#')[0];
        return base + '#asto-collab=' + encodeURIComponent(this.config.roomName);
    }

    /** 被房主踢出：彻底断开并回到 idle（不重连、不误报 error） */
    kickedOut () {
        this.manualLeave = true;
        this._stopTimers();
        if (this._loadFallback) { clearTimeout(this._loadFallback); this._loadFallback = null; }
        if (this._projectFallback) { clearTimeout(this._projectFallback); this._projectFallback = null; }
        if (this._approvalTimers) this._approvalTimers.forEach(t => clearTimeout(t));
        this._approvalTimers = new Map();
        if (this.client) {
            try { this.client.onClose = null; this.client.onError = null; this.client.onMessage = null; } catch (e) { /* ignore */ }
            for (const id in this.peers) {
                const p = this.peers[id];
                try { if (p.dc) p.dc.close(); } catch (e) { /* ignore */ }
                try { if (p.pc) p.pc.close(); } catch (e) { /* ignore */ }
            }
            try { this.client.close(); } catch (e) { /* ignore */ }
        }
        this.reset();
        this._emit();
    }

    leave () {
        this.manualLeave = true;
        this._stopTimers();
        if (this._loadFallback) { clearTimeout(this._loadFallback); this._loadFallback = null; }
        if (this._projectFallback) { clearTimeout(this._projectFallback); this._projectFallback = null; }
        if (this._approvalTimers) this._approvalTimers.forEach(t => clearTimeout(t));
        this._approvalTimers = new Map();
        if (this.client) {
            try { this._sendSignal({t: MSG.LEAVE, id: this.me && this.me.id}); } catch (e) { /* ignore */ }
            for (const id in this.peers) {
                const p = this.peers[id];
                try { if (p.dc) p.dc.close(); } catch (e) { /* ignore */ }
                try { if (p.pc) p.pc.close(); } catch (e) { /* ignore */ }
            }
            this.client.close();
        }
        this.reset();
        this._emit();
    }
}

function cmpUser (a, b) {
    if (a.host !== b.host) return a.host ? -1 : 1;
    if (a.isMe) return -1;
    if (a.role !== b.role) return a.role === 'host' ? -1 : 1;
    return (a.joinedAt || 0) - (b.joinedAt || 0);
}

let instance = null;
const getCollabEngine = () => {
    if (!instance) instance = new CollabEngine();
    if (typeof window !== 'undefined') window.__astoEngine = instance;
    return instance;
};

export {getCollabEngine, PALETTE};
