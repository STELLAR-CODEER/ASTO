/**
 * ASTO 协作桥：把协作引擎与编辑器 VM / 权限系统连接起来。
 * - 房主监听作品变更，防抖导出完整 sb3（素材内嵌）后广播
 * - 成员收到作品后用 vm.loadProject(arrayBuffer) 加载，素材从 zip 解出，避免 /asto-asset 404
 * - 统一的权限判断 can(action)，供各操作入口调用
 *
 * 作品传输格式（project 字段）：
 *   v2: {v: 2, sb3: '<base64 of sb3 ArrayBuffer>', name: '作品.sb3'}  —— 完整包，素材内嵌
 *   v1: 裸 JSON 对象（旧格式，兼容兜底）
 */
import {getCollabEngine} from './asto-collab';
import {on as busOn, emit as busEmit} from './asto-tools-bus';
// ASTO v2: BILUP 式 OP 增量同步内核（作为隐形同步层附着在现有引擎上）
import {getCollabServiceV2} from './asto-collab2-service';

let v2Service = null;
let v2Active = false;

const engine = getCollabEngine();
let installed = false;
let syncTimer = null;
let applyingRemote = false;
let syncing = false;
let syncDirty = false; // 同步进行中又有新变更：完成后补发，避免漏同步积木/作品

// 成员端作品加载器（由 AstoCollabBridge 组件注册）
let projectLoader = null;
export function registerProjectLoader (fn) {
    projectLoader = fn;
}

function getVM () {
    return (typeof window !== 'undefined' && window.vm) ? window.vm : null;
}

/* ---------- ArrayBuffer <-> Base64（分块，避免栈溢出） ---------- */
function bufferToBase64 (buffer) {
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000; // 32KB 一块
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}

function base64ToBuffer (b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

/**
 * 获取当前作品快照（房主同步用）：完整 sb3 二进制（素材内嵌）。
 * 返回 Promise，解析为 {v: 2, sb3, size} 或旧 JSON 兜底。
 */
export function getProjectSnapshot () {
    const vm = getVM();
    if (!vm) return Promise.resolve(null);
    // 优先：完整 sb3（含造型/声音/拓展脚本）
    if (typeof vm.saveProjectSb3 === 'function') {
        return Promise.resolve()
            .then(() => vm.saveProjectSb3('arraybuffer'))
            .then(buffer => {
                if (!buffer) return legacySnapshot(vm);
                // ASTO v2: 快照带上 BILUP 序列号基线，成员加载后从 seq+1 续传 OP
                let seq = 0;
                try {
                    const svc = getCollabServiceV2();
                    if (svc._session && typeof svc._session.seq === 'number') seq = svc._session.seq;
                } catch (e) { /* ignore */ }
                return {v: 2, sb3: bufferToBase64(buffer), size: buffer.byteLength || buffer.length || 0, seq};
            })
            .catch(() => legacySnapshot(vm));
    }
    return Promise.resolve(legacySnapshot(vm));
}

/** 旧格式兜底：纯 JSON（无内嵌素材，仅在 sb3 导出不可用时用） */
function legacySnapshot (vm) {
    if (!vm || typeof vm.toJSON !== 'function') return null;
    try { return vm.toJSON(); } catch (e) { return null; }
}

/** 权限判断：全局函数，供任意入口调用 */
export function can (action) {
    return engine.can(action);
}

/** 是否处于协作（已连接） */
export function isCollabActive () {
    return engine.status === 'connected';
}

/** 是否参观模式（成员端只读） */
export function isViewOnly () {
    return engine.role === 'guest' && engine.config.type === 'view';
}

export function installBridge () {
    if (installed) return;
    installed = true;

    // 暴露给引擎：房主同意加入时实时取作品快照（返回 Promise，引擎会 await）
    if (typeof window !== 'undefined') {
        window.__astoGetProject = getProjectSnapshot;
    }

    // 成员收到作品 → 进入加载 → 加载作品与拓展 → markLoaded
    engine.on('project', ({project}) => {
        if (!project) {
            engine.markLoaded();
            return;
        }
        const vm = getVM();
        if (!vm || !projectLoader) {
            // 组件还没就绪：直接标记完成，避免卡在加载界面
            engine.markLoaded();
            return;
        }
        applyingRemote = true;
        busEmit('collab:loading', {on: true});
        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            applyingRemote = false;
            // ASTO v2: 快照加载完成后设置 BILUP 序列号基线，之后的 OP 从 seq+1 严格续传
            try {
                if (v2Service && v2Service._session && typeof project.seq === 'number' && v2Service._session.setBaseSeq) {
                    v2Service._session.setBaseSeq(project.seq);
                }
            } catch (e) { /* ignore */ }
            engine.markLoaded();
            busEmit('collab:loading', {on: false});
        };
        try {
            Promise.resolve(projectLoader(project)).catch(e => { /* ignore */ }).then(finish);
        } catch (e) {
            finish();
        }
        // 强制兜底：loadProject 可能因拓展加载卡住，3 秒后无条件进入房间
        setTimeout(finish, 3000);
    });

    // 房主作品变更 → 防抖广播。用 VM 事件而非 React 状态，覆盖积木/造型/声音/角色全部编辑。
    busOn('collab:project-changed', () => scheduleProjectSync());

    // 离开/被踢：清掉同步中的脏标记，避免把上一房间的变更补发到新会话
    const resetSyncState = () => {
        if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
        syncDirty = false;
        syncing = false;
        applyingRemote = false;
    };
    engine.on('kicked', resetSyncState);
    engine.subscribe(snap => { if (snap.status === 'idle') resetSyncState(); });

    // 被踢出 → 提示
    engine.on('kicked', ({reason}) => {
        busEmit('collab:toast', {text: reason || '你已被移出房间', type: 'error'});
    });

    // ASTO v2: 房间建立后附着 BILUP 式 OP 增量同步层。
    // 底层房间/审批/成员/聊天/服务器仍走现有引擎；v2 只在其 proto 通道跑增量 OP。
    engine.subscribe(snap => {
        const roomName = snap.config && snap.config.roomName;
        const inRoom = (snap.status === 'connected' && snap.me && roomName);
        if (inRoom && !v2Active) {
            v2Active = true;
            startV2(snap);
        } else if (!inRoom && v2Active) {
            v2Active = false;
            stopV2();
        }
    });
}

function getWorkspace () {
    try {
        // eslint-disable-next-line global-require
        const hooks = require('../addons/hooks.js').default;
        return hooks && hooks.blocklyWorkspace ? hooks.blocklyWorkspace : null;
    } catch (e) { return null; }
}

function startV2 (snap) {
    const vm = getVM();
    if (!vm) return;
    v2Service = getCollabServiceV2();
    v2Service.init(vm);
    v2Service.attachToWorkspace(getWorkspace());
    const isHost = snap.role === 'host';
    const privacy = snap.config && snap.config.type === 'view' ? 'view' : 'public';
    v2Service.attach(snap.config.roomName, snap.me.name, isHost, privacy)
        .catch(e => { /* v2 附着失败不影响基础同步 */ });
}

function stopV2 () {
    if (v2Service) {
        try { v2Service.disconnect(); } catch (e) { /* ignore */ }
        v2Service = null;
    }
}

/** 供桥接组件定时调用：workspace 就绪后重新附着 OP 捕获器 */
export function syncV2Workspace () {
    if (!v2Active || !v2Service) return;
    const ws = getWorkspace();
    if (ws && ws !== v2Service.workspace) {
        v2Service.attachToWorkspace(ws);
    }
}

/** 房主在作品变更后调用（防抖，避免高频序列化） */
export function scheduleProjectSync () {
    if (engine.role !== 'host' || applyingRemote) return;
    // ASTO v2: BILUP 式 OP 增量同步已接管日常编辑同步；全量广播只在成员加入时
    // 由引擎推送一次（快照基线）。此处跳过，避免全量与增量互相覆盖造成回退/闪烁。
    if (v2Active) return;
    // 同步进行中：打脏标记，等这一轮完成后补发，避免编辑中的积木/作品变更被丢弃
    if (syncing) {
        syncDirty = true;
        return;
    }
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
        syncTimer = null;
        syncing = true;
        Promise.resolve(getProjectSnapshot())
            .then(snap => { if (snap) engine.syncProject(snap); })
            .catch(() => {})
            .then(() => {
                syncing = false;
                if (syncDirty) {
                    syncDirty = false;
                    scheduleProjectSync(); // 补发同步期间的新变更
                }
            });
    }, 600);
}

/** 参观模式下载：返回乱码 sb3（Zip 头 + 随机噪声），让绕过限制的下载也不可用 */
export function guardDownload (originalBlob) {
    if (!isViewOnly()) return originalBlob;
    // 造一个看似 sb3 实则损坏的 Blob
    const noise = new Uint8Array(512);
    for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 256) | 0;
    // PK zip 魔数打头，让扩展名/监听都像 sb3
    noise[0] = 0x50; noise[1] = 0x4b; noise[2] = 0x03; noise[3] = 0x04;
    return new Blob([noise], {type: 'application/zip'});
}

/** 成员端是否允许加载本地作品：协作中一律禁止 */
export function canLoadLocalProject () {
    return !(engine.status === 'connected' || engine.status === 'loading' || engine.status === 'joining');
}

/** 供加载器使用：把 v2 快照解成 ArrayBuffer；旧格式返回 null */
export function decodeProject (project) {
    if (project && project.v === 2 && typeof project.sb3 === 'string') {
        try { return base64ToBuffer(project.sb3); } catch (e) { return null; }
    }
    return null;
}

installBridge();
