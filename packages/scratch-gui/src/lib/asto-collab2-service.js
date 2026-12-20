/**
 * ASTO 协作内核 v2 —— 顶层服务（编排器）
 *
 * 移植自 Bilup/MistWarp 的 CollabService，把各子系统编排起来：
 *   transport（我们的服务器） + session（Host/Client 序列号同步）
 *   + applier（OP 应用到 VM） + adapter（VM 事件捕获为 OP）
 *   + snapshot（全量作品快照，走我们已验证的 sb3 通道）
 *
 * 对外暴露与旧引擎协作组件兼容的事件，UI 层通过订阅这些事件驱动界面。
 */
import {Emitter, KIND, SNAPSHOT_TYPE, CTRL, ctrl, envelope} from './asto-collab2-protocol';
import {AstoTransport} from './asto-collab2-transport';
import {HostSession, ClientSession} from './asto-collab2-session';
import {OpApplier} from './asto-collab2-applier';
import {BlockEventAdapter} from './asto-collab2-adapter';
import {getCollabEngine} from './asto-collab';

export class CollabServiceV2 extends Emitter {
    constructor () {
        super();
        this.vm = null;
        this.workspace = null;
        this.isConnected = false;
        this.isHost = false;
        this.roomId = null;
        this.username = null;
        this._transport = null;
        this._session = null;
        this._applier = null;
        this._adapter = null;
        this._engine = getCollabEngine();
        this._sendChain = Promise.resolve();
        this._localOpHandler = this._localOpHandler.bind(this);
        this._bridgeUnsubs = [];
    }

    init (vm) {
        this.vm = vm;
    }

    /**
     * 附着模式：底层房间连接由旧引擎/UI 驱动（服务器、审批、成员、聊天都走它），
     * v2 只负责在其 proto 通道上跑 BILUP 的 OP 增量同步。
     * 这样 UI 完全不用改，v2 作为隐形同步层工作。
     */
    async attach (roomId, username, isHost, privacy) {
        if (!this.vm) throw new Error('CollabServiceV2.init(vm) must be called first');
        if (this.isConnected) this._teardown();

        this.roomId = roomId;
        this.username = username || '玩家';
        this.isHost = !!isHost;

        this._transport = new AstoTransport(this._engine);
        // 附着模式下不调用 transport.host/join（房间已由 UI 通过引擎建立），
        // 直接标记就绪，让 session 的 hello/op 走 proto 通道。
        this._transport._ready = true;
        this._transport._connected = true;
        this._transport._isHost = !!isHost;
        this._transport._hostId = this._engine.hostId || null;
        this._transport._attachEngine();

        this._applier = new OpApplier(this.vm, () => this.workspace);
        this._adapter = new BlockEventAdapter(this.vm, this._applier, this._localOpHandler);

        if (isHost) {
            this._session = new HostSession(this._transport, this._applier, {
                roomId, username: this.username, privacy: privacy || 'public'
            });
            this._wireHostSession();
            // 附着模式：跳过 transport.host()，直接初始化本地状态
            this._session._started = true;
            this._session._transport.on('message', this._session._onMessage);
            this._session._transport.on('peer-disconnected', this._session._onPeerDisconnected);
            const me = {id: this._transport.id, username: this.username, isHost: true};
            this._session.users.set(me.id, me);
            this._session._emitUsersUpdated();
            // 成员加入时由引擎审批推进，这里监听引擎成员变化补发 hello 流程
        } else {
            this._session = new ClientSession(this._transport, this._applier, {
                roomId, username: this.username
            });
            this._wireClientSession();
            this._session._transport.on('message', this._session._onMessage);
            this._session._transport.on('peer-disconnected', this._session._onPeerDisconnected);
            // 向房主发 hello，进入审批/同步流程
            this._session._sendHello();
        }

        this.isConnected = true;
        if (this.workspace) this._adapter.attach(this.workspace);
        this._bridgeSnapshot();
        this.emit('connected', {isHost, roomId});
        return true;
    }

    attachToWorkspace (ws) {
        this.workspace = ws;
        if (this._adapter && this.isConnected) this._adapter.attach(ws);
    }

    detachFromWorkspace () {
        if (this._adapter) this._adapter.detach();
        this.workspace = null;
    }

    flushLocalOps () {
        if (this._adapter && this.isConnected) {
            this._adapter.syncProcedureBlocks();
            this._adapter.flush();
        }
    }

    /* ---------------- 连接 ---------------- */

    async connectToRoom (roomId, username, isHost, privacy, password) {
        if (!roomId) throw new Error('roomId is required');
        if (!this.vm) throw new Error('CollabServiceV2.init(vm) must be called first');
        if (this.isConnected) this.disconnect();

        this.roomId = roomId;
        this.username = username || '玩家';
        this.isHost = !!isHost;

        this._transport = new AstoTransport(this._engine);
        this._applier = new OpApplier(this.vm, () => this.workspace);
        this._adapter = new BlockEventAdapter(this.vm, this._applier, this._localOpHandler);

        // 借用现有引擎的房间能力（我们的服务器 + 已有审批）
        const opts = {roomName: roomId, type: privacy === 'view' ? 'view' : 'edit'};
        if (password) opts.password = password;

        try {
            const connectPromise = isHost ? this._engine.createRoom(opts) : this._engine.joinRoom(opts);
            // 等待引擎进入 connected/loading（成员需房主批准）
            await this._waitForEngineRoom();

            if (isHost) {
                this._session = new HostSession(this._transport, this._applier, {
                    roomId, username: this.username, privacy: privacy || 'public'
                });
                this._wireHostSession();
                await this._session.start();
            } else {
                this._session = new ClientSession(this._transport, this._applier, {
                    roomId, username: this.username
                });
                this._wireClientSession();
                await this._session.connect();
            }

            this.isConnected = true;
            if (this.workspace) this._adapter.attach(this.workspace);
            this._bridgeSnapshot();
            this.emit('connected', {isHost, roomId});
            return true;
        } catch (e) {
            this._teardown();
            throw e;
        }
    }

    _waitForEngineRoom () {
        return new Promise((resolve, reject) => {
            const unsub = this._engine.subscribe(snap => {
                if (snap.status === 'connected' || snap.status === 'loading') {
                    unsub();
                    resolve();
                } else if (snap.status === 'error') {
                    unsub();
                    reject(new Error(snap.error || '连接失败'));
                }
            });
            setTimeout(() => { unsub(); reject(new Error('连接超时')); }, 20000);
        });
    }

    /* ---------------- 会话事件接线 ---------------- */

    _wireHostSession () {
        const s = this._session;
        ['user-joined', 'user-left', 'users-updated', 'join-request-received',
            'join-request-cancelled', 'room-privacy-changed', 'session-ready'].forEach(evt => {
            s.on(evt, payload => this.emit(evt, payload));
        });
        s.on('snapshot-needed', ({peerId}) => this._pushSnapshotTo(peerId));
        s.on('op-applied', () => this._projectChanged());
    }

    _wireClientSession () {
        const s = this._session;
        ['join-approved', 'join-denied', 'kicked', 'host-left', 'user-joined',
            'user-left', 'users-updated', 'room-privacy-changed', 'session-ready',
            'reconnecting', 'reconnected'].forEach(evt => {
            s.on(evt, payload => this.emit(evt, payload));
        });
        s.on('op-applied', () => this._projectChanged());
        s.on('resync-needed', () => this._requestSnapshot());
        s.on('snapshot-message', (from, env) => this._onSnapshotMessage(from, env));
        s.on('join-denied', () => this._teardown());
        s.on('kicked', () => this._teardown());
    }

    /* ---------------- 本地 OP 提交 ---------------- */

    _localOpHandler (type, payload) {
        if (!this.isConnected || !this._session) return;
        this._sendChain = this._sendChain.then(() => {
            if (!this.isConnected || !this._session) return;
            this._session.submitLocal(type, payload);
        }).catch(e => {
            // eslint-disable-next-line no-console
            console.warn('[Collab] submit op failed:', e);
        });
    }

    /* ---------------- 快照同步（走我们的 sb3 通道） ---------------- */

    _bridgeSnapshot () {
        // 撤销旧 bridge 的同步订阅，避免与 v2 的 OP 同步重复广播
        // 作品快照仍由引擎的 project 消息承载（房主 push，成员 load）
        this._bridgeUnsubs.push(this._engine.on('project', ({project}) => {
            this.emit('snapshot-received', {project});
        }));
    }

    async _pushSnapshotTo (peerId) {
        if (!this.isHost || !this.vm) return;
        try {
            const ab = await this.vm.saveProjectSb3('arraybuffer');
            this.emit('snapshot-push', {peerId, data: ab});
            // 上层 bridge 负责把 ab 通过引擎 sendProjectTo 发给指定成员
        } catch (e) {
            this.emit('snapshot-push-error', {peerId, error: e});
        }
    }

    _requestSnapshot () {
        this.emit('snapshot-request');
    }

    _onSnapshotMessage (from, env) {
        this.emit('snapshot-message', {from, env});
    }

    _projectChanged () {
        if (this.vm && this.vm.runtime && this.vm.runtime.emitProjectChanged) {
            this.vm.runtime.emitProjectChanged();
        }
    }

    /* ---------------- 成员/权限操作 ---------------- */

    getUsers () {
        return this._session ? this._session.getUsers() : [];
    }

    getPendingJoinRequests () {
        return this._session && this.isHost ? this._session.getPendingJoinRequests() : [];
    }

    approveJoinRequest (id) {
        if (this._session && this.isHost) this._session.approveJoinRequest(id);
    }

    denyJoinRequest (id, reason) {
        if (this._session && this.isHost) this._session.denyJoinRequest(id, reason);
    }

    kickUser (id, reason) {
        if (this._session && this.isHost) this._session.kickUser(id, reason);
    }

    changeRoomPrivacy (privacy) {
        if (this._session && this.isHost) this._session.changeRoomPrivacy(privacy);
    }

    changeUsername (name) {
        this.username = name;
        if (this._session) this._session.changeUsername(name);
    }

    getCurrentUserId () {
        return this._transport ? this._transport.id : null;
    }

    isCurrentUserHost () {
        return this.isHost;
    }

    /* ---------------- 断开 ---------------- */

    disconnect () {
        if (this.isConnected) {
            if (this._session && this.isHost) {
                try { this._session.transport.broadcast(ctrl(CTRL.USER_LEFT, {id: this.getCurrentUserId()})); } catch (e) { /* ignore */ }
            }
            this.emit('disconnected');
        }
        this._teardown();
        this._engine.leave();
    }

    _teardown () {
        this.isConnected = false;
        this.isHost = false;
        if (this._adapter) { this._adapter.destroy(); this._adapter = null; }
        if (this._session) { this._session.destroy(); this._session = null; }
        if (this._transport) { this._transport.destroy(); this._transport = null; }
        if (this._applier) { this._applier.destroy(); this._applier = null; }
        this._bridgeUnsubs.forEach(u => { try { u(); } catch (e) { /* ignore */ } });
        this._bridgeUnsubs = [];
        this.roomId = null;
    }
}

let instance = null;
export function getCollabServiceV2 () {
    if (!instance) instance = new CollabServiceV2();
    return instance;
}

export default CollabServiceV2;
