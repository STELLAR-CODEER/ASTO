/**
 * ASTO 协作内核 v2 —— 协议层
 *
 * 移植自 Bilup/MistWarp 的工业级多人协作协议（collaboration service）。
 * 保留其消息信封、kind/type 常量、OP 类型、校验规则，传输层走 ASTO 自己的
 * MQTT + WebRTC 引擎（服务器由我们控制），不依赖 PeerJS 的第三方信令服务。
 */

/* ---------------- 轻量 EventEmitter（与 BILUP 行为一致） ---------------- */
export class Emitter {
    constructor () {
        this._listeners = new Map();
    }

    on (event, fn) {
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(fn);
        return this;
    }

    off (event, fn) {
        const set = this._listeners.get(event);
        if (set) {
            set.delete(fn);
            if (set.size === 0) this._listeners.delete(event);
        }
        return this;
    }

    once (event, fn) {
        const self = this;
        const wrap = function (...args) {
            self.off(event, wrap);
            return fn(...args);
        };
        return this.on(event, wrap);
    }

    emit (event, ...args) {
        const set = this._listeners.get(event);
        if (!set) return false;
        set.slice ? set.slice().forEach(fn => safeCall(fn, args)) : Array.from(set).forEach(fn => safeCall(fn, args));
        return true;
    }

    removeAllListeners (event) {
        if (event === undefined) this._listeners.clear();
        else this._listeners.delete(event);
        return this;
    }

    listenerCount (event) {
        const set = this._listeners.get(event);
        return set ? set.size : 0;
    }
}

function safeCall (fn, args) {
    try {
        fn(...args);
    } catch (e) {
        // 单个订阅者异常不影响其它订阅者（与 BILUP 一致）
        // eslint-disable-next-line no-console
        console.error('[Collab] listener threw:', e);
    }
}

/* ---------------- 消息 kind（信封大类） ---------------- */
export const KIND = {
    OP: 'op',
    PROPOSE: 'propose',
    REJECT: 'reject',
    CTRL: 'ctrl',
    SNAPSHOT: 'snapshot',
    ASSET: 'asset',
    PRESENCE: 'presence'
};

/* ---------------- 控制消息 type ---------------- */
export const CTRL = {
    HELLO: 'hello',
    JOIN_REQUEST: 'join-request',
    JOIN_APPROVED: 'join-approved',
    JOIN_DENIED: 'join-denied',
    JOIN_CANCELLED: 'join-cancelled',
    USERS_LIST: 'users-list',
    USER_JOINED: 'user-joined',
    USER_LEFT: 'user-left',
    USERNAME_CHANGE: 'username-change',
    KICK: 'kick',
    PRIVACY_CHANGED: 'privacy-changed',
    OPS_REQUEST: 'ops-request',
    RESYNC_REQUIRED: 'resync-required',
    SESSION_READY: 'session-ready',
    HOST_LOADING_START: 'host-loading-start',
    HOST_LOADING_PROGRESS: 'host-loading-progress',
    HOST_LOADING_COMPLETE: 'host-loading-complete',
    PING: 'ping',
    PONG: 'pong'
};

export const REJECT_TYPE = {OP_REJECT: 'op-reject'};

/* ---------------- 快照消息 type ---------------- */
export const SNAPSHOT_TYPE = {
    REQUEST: 'snapshot-request',
    BEGIN: 'snapshot-begin',
    CHUNK: 'snapshot-chunk',
    ACK: 'snapshot-ack',
    COMPLETE: 'snapshot-complete'
};

/* ---------------- OP 类型（对 VM 的操作） ---------------- */
export const OP = {
    BLOCK_EVENT: 'block-event',
    BLOCKS_SHARE: 'blocks-share',
    TARGET_UPDATE: 'target-update',
    SPRITE_ADD: 'sprite-add',
    SPRITE_DELETE: 'sprite-delete',
    SPRITE_RENAME: 'sprite-rename',
    SPRITE_REORDER: 'sprite-reorder',
    COSTUME_ADD: 'costume-add',
    COSTUME_DELETE: 'costume-delete',
    COSTUME_RENAME: 'costume-rename',
    COSTUME_SELECT: 'costume-select',
    COSTUME_REORDER: 'costume-reorder',
    COSTUME_DUPLICATE: 'costume-duplicate',
    COSTUME_UPDATE: 'costume-update',
    SOUND_ADD: 'sound-add',
    SOUND_DELETE: 'sound-delete',
    SOUND_RENAME: 'sound-rename',
    SOUND_REORDER: 'sound-reorder',
    SOUND_DUPLICATE: 'sound-duplicate',
    SOUND_UPDATE: 'sound-update',
    EXTENSION_LOAD: 'extension-load',
    EXTENSION_REMOVE: 'extension-remove',
    EXTENSION_REORDER: 'extension-reorder'
};

/* ---------------- 协议版本 ---------------- */
export const PROTOCOL_VERSION = 1;
export const ENVELOPE_VERSION = 1;

/* ---------------- 信封编解码 ---------------- */

/** 构造一个协议信封 */
export function envelope (kind, type, payload, extra) {
    const env = {
        v: ENVELOPE_VERSION,
        kind,
        type,
        payload: payload || {}
    };
    if (extra) Object.assign(env, extra);
    return env;
}

/** 控制消息快捷构造 */
export function ctrl (type, payload) {
    return envelope(KIND.CTRL, type, payload);
}

/** OP 消息快捷构造：seq/clientId/clientOpId 由 session 层填充 */
export function op (type, payload, meta) {
    return envelope(KIND.OP, type, payload, {
        seq: meta.seq,
        clientId: meta.clientId,
        clientOpId: meta.clientOpId
    });
}

/** 成员提议 OP（无 seq，由房主分配） */
export function propose (type, payload, clientOpId) {
    return envelope(KIND.PROPOSE, type, payload, {clientOpId});
}

/** 校验信封合法性——丢弃畸形消息，避免脏数据污染同步 */
export function validateEnvelope (env) {
    if (!env || typeof env !== 'object') return 'envelope is not an object';
    if (env.v !== ENVELOPE_VERSION) return 'unsupported protocol version: ' + env.v;
    if (!Object.values(KIND).includes(env.kind)) return 'unknown kind: ' + env.kind;
    if (!env.type) return 'missing type';
    if (!env.payload || typeof env.payload !== 'object') return 'payload is not an object';
    if (env.kind === KIND.OP) {
        if (!Number.isInteger(env.seq)) return 'op requires seq';
        if (typeof env.clientId !== 'string' || !env.clientId) return 'op requires clientId';
        if (!Number.isInteger(env.clientOpId)) return 'op requires clientOpId';
    }
    if (env.kind === KIND.PROPOSE && !Number.isInteger(env.clientOpId)) return 'propose requires clientOpId';
    return null;
}

/** 房间 ID 规范化（与 BILUP 一致：小写、去空格、限长） */
export function normalizeRoomId (raw) {
    return String(raw || '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 64);
}

/** 校验房间 ID 合法 */
export function validateRoomId (raw) {
    if (typeof raw !== 'string' || !raw.trim()) return new Error('Room ID is required');
    if (raw.trim().length > 64) return new Error('Room ID is too long');
    if (/[^\w\u4e00-\u9fa5-]/.test(raw.trim())) return new Error('Room ID contains invalid characters');
    return null;
}

/** 生成房主 peer id：房间名 + -host（与 BILUP 一致的确定性命名） */
const APP_PREFIX = 'asto';
export function hostPeerId (roomId) {
    return APP_PREFIX + '-collab-' + roomId + '-host';
}
export function guestPeerId (roomId) {
    return APP_PREFIX + '-collab-' + roomId + '-user-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 11);
}
