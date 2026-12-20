/**
 * ASTO 协作内核 v2 —— VM 事件捕获器（Adapter）
 *
 * 移植自 Bilup/MistWarp 的 BlockEventAdapter。监听 Blockly workspace 的 change
 * 事件，把本地积木操作转成 BLOCK_EVENT OP 发给协作会话。
 *
 * 关键防回环机制：
 *  - applier.isApplyingRemote：远端 OP 应用期间抑制捕获
 *  - _syncOriginated：applier 标记的远端事件直接忽略
 *  - _suppressUntil：workspaceUpdate 后短暂抑制（避免加载作品时的批量事件）
 *  - create/move 合并：新建积木后立即移动只发一条 create，避免中间态
 *  - 文本字段防抖：TextInput 输入 300ms 防抖，避免每敲一个字都发 OP
 */
import {OP} from './asto-collab2-protocol';

const CAPTURED_EVENTS = ['create', 'delete', 'change', 'move', 'var_create', 'var_delete', 'var_rename', 'comment_create', 'comment_move', 'comment_change', 'comment_delete'];
const TEXT_FIELDS = ['FieldTextInput', 'FieldTextInputRepeatable', 'FieldNumber'];

export class BlockEventAdapter {
    constructor (vm, applier, onLocalOp) {
        this.vm = vm;
        this.applier = applier;
        this.onLocalOp = onLocalOp;
        this.workspace = null;
        this._suppressed = false;
        this._suppressUntil = 0;
        this._pendingCreates = new Map();
        this._pendingMoves = new Map();
        this._textDebounces = new Map();
        this._syncedProcedureBlocks = new Set();
        this._blockListener = this._blockListener.bind(this);
        this._onWorkspaceUpdate = () => { this._suppressUntil = Date.now() + 500; };
        if (this.vm && this.vm.on) this.vm.on('workspaceUpdate', this._onWorkspaceUpdate);
    }

    setSuppressed (on) {
        this._suppressed = !!on;
    }

    isVmCaptureSuppressed () {
        return this._suppressed || (this.applier && this.applier.isApplyingRemote);
    }

    _isSuppressed () {
        return this._suppressed || (this.applier && this.applier.isApplyingRemote) || Date.now() < this._suppressUntil;
    }

    attach (ws) {
        if (!ws || this.workspace === ws) return;
        this.detach();
        this.workspace = ws;
        this._suppressUntil = Date.now() + 500;
        ws.addChangeListener(this._blockListener);
        if (ws.getAllBlocks) {
            ws.getAllBlocks(true).forEach(b => {
                if (b.type === 'procedures_definition') this._syncedProcedureBlocks.add(b.id);
            });
        }
    }

    detach () {
        if (this.workspace) {
            try { this.workspace.removeChangeListener(this._blockListener); } catch (e) { /* ignore */ }
        }
        this.workspace = null;
        this._clearTimers();
    }

    destroy () {
        this.detach();
        if (this.vm && this.vm.removeListener) this.vm.removeListener('workspaceUpdate', this._onWorkspaceUpdate);
        this._syncedProcedureBlocks.clear();
    }

    flush () {
        this._pendingCreates.forEach((v, id) => {
            clearTimeout(v.timer);
            this._flushCreate(id);
        });
        this._pendingMoves.forEach((v, id) => {
            clearTimeout(v.timer);
            this._pendingMoves.delete(id);
            this._emit(v.payload);
        });
    }

    syncProcedureBlocks () {
        if (!this.workspace || this._isSuppressed()) return;
        const SB = window.ScratchBlocks;
        if (!SB || !SB.Xml || !this.workspace.getAllBlocks) return;
        this.workspace.getAllBlocks(true).forEach(b => {
            if (b.type === 'procedures_definition' && !this._syncedProcedureBlocks.has(b.id)) {
                this._syncedProcedureBlocks.add(b.id);
                try {
                    const dom = SB.Xml.blockToDom(b);
                    const xml = SB.Xml.domToText(dom);
                    this._emit({
                        event: {type: 'create', blockId: b.id, xml, recordUndo: false},
                        targetId: this._editingTargetId()
                    });
                } catch (e) { /* ignore */ }
            }
        });
    }

    _editingTargetId () {
        return this.vm && this.vm.editingTarget ? this.vm.editingTarget.id : null;
    }

    _emit (payload) {
        if (this.onLocalOp) this.onLocalOp(OP.BLOCK_EVENT, payload);
    }

    _blockListener (event) {
        if (this._isSuppressed() || event._syncOriginated) return;
        if (!event || !event.type) return;
        if (CAPTURED_EVENTS.indexOf(event.type) === -1) return;
        if (event.type === 'change' && (event.element === 'select' || event.element === 'click')) return;
        if (event.type === 'create' && event.xml && typeof event.xml === 'object' && event.xml.nodeName === 'shadow') return;

        const blockId = event.blockId || event.id;
        if (this.applier && this.applier.isCurrentlyCreatingBlock(blockId)) return;
        if (this.applier && this.applier.isInProcedureCreationWindow() && this._isProcedureBlockEvent(event, blockId)) return;

        // 文本字段防抖
        if (event.type === 'change' && event.element === 'field' && event.name && blockId) {
            const block = this.workspace && this.workspace.getBlockById ? this.workspace.getBlockById(blockId) : null;
            const field = block && block.getField(event.name);
            if (field && field.constructor && TEXT_FIELDS.indexOf(field.constructor.name) !== -1) {
                const key = blockId + '-' + event.name;
                const old = this._textDebounces.get(key);
                if (old) clearTimeout(old);
                this._textDebounces.set(key, setTimeout(() => {
                    this._textDebounces.delete(key);
                    if (!this.workspace) return;
                    const b = this.workspace.getBlockById(blockId);
                    const f = b && b.getField(event.name);
                    if (f) {
                        event.newValue = f.getValue();
                        this._capture(event, blockId);
                    }
                }, 300));
                return;
            }
        }
        this._capture(event, blockId);
    }

    _isProcedureBlockEvent (event, blockId) {
        if (blockId && this.workspace) {
            const b = this.workspace.getBlockById(blockId);
            if (b && (b.type === 'procedures_definition' || b.type === 'procedures_prototype')) return true;
        }
        if (event.xml && typeof event.xml === 'string') {
            return event.xml.includes('procedures_definition') || event.xml.includes('procedures_prototype');
        }
        return false;
    }

    _capture (event, blockId) {
        const json = this._serializeEvent(event);
        const payload = {
            event: json,
            targetId: this._editingTargetId()
        };
        if (event.type === 'create') {
            const old = this._pendingCreates.get(blockId);
            if (old) clearTimeout(old.timer);
            this._pendingCreates.set(blockId, {
                payload,
                timer: setTimeout(() => this._flushCreate(blockId), 150)
            });
            if (blockId) this._syncedProcedureBlocks.add(blockId);
            return;
        }
        if (event.type === 'move') {
            if (this._pendingCreates.has(blockId)) {
                const old = this._pendingMoves.get(blockId);
                if (old && old.timer) clearTimeout(old.timer);
                this._pendingMoves.set(blockId, {payload, timer: null});
                return;
            }
            const old = this._pendingMoves.get(blockId);
            if (old && old.timer) clearTimeout(old.timer);
            this._pendingMoves.set(blockId, {
                payload,
                timer: setTimeout(() => {
                    const p = this._pendingMoves.get(blockId);
                    if (p) { this._pendingMoves.delete(blockId); this._emit(p.payload); }
                }, 50)
            });
            return;
        }
        if (event.type === 'delete') {
            const c = this._pendingCreates.get(blockId);
            if (c) {
                clearTimeout(c.timer);
                this._pendingCreates.delete(blockId);
                const m = this._pendingMoves.get(blockId);
                if (m && m.timer) clearTimeout(m.timer);
                this._pendingMoves.delete(blockId);
                return;
            }
        }
        if (this._pendingCreates.has(blockId)) {
            const c = this._pendingCreates.get(blockId);
            clearTimeout(c.timer);
            this._flushCreate(blockId);
        }
        this._emit(payload);
    }

    _flushCreate (blockId) {
        const pending = this._pendingCreates.get(blockId);
        if (!pending) return;
        this._pendingCreates.delete(blockId);
        if (this.workspace && !this.workspace.getBlockById(blockId)) {
            const m = this._pendingMoves.get(blockId);
            if (m && m.timer) clearTimeout(m.timer);
            this._pendingMoves.delete(blockId);
            return;
        }
        this._emit(pending.payload);
        const m = this._pendingMoves.get(blockId);
        if (m) {
            if (m.timer) clearTimeout(m.timer);
            this._pendingMoves.delete(blockId);
            this._emit(m.payload);
        }
    }

    _serializeEvent (event) {
        const json = (typeof event.toJson === 'function') ? event.toJson() : {...event};
        // 补充 toJson 不包含的字段（与 BILUP 一致）
        if (event.type === 'move') {
            if (event.oldParentId) json.oldParentId = event.oldParentId;
            if (event.oldInputName) json.oldInputName = event.oldInputName;
            if (event.oldCoordinate) json.oldCoordinate = Math.round(event.oldCoordinate.x) + ',' + Math.round(event.oldCoordinate.y);
        }
        if (event.type === 'change') {
            if (event.newValue !== undefined) json.newValue = event.newValue;
            if (event.oldValue !== undefined) json.oldValue = event.oldValue;
            if (event.name) json.name = event.name;
            if (event.element) json.element = event.element;
        }
        if (event.type === 'var_create' || event.type === 'var_delete') {
            if (event.varType !== undefined) json.varType = event.varType;
            if (event.varName !== undefined) json.varName = event.varName;
            if (event.varId !== undefined) json.varId = event.varId;
        }
        if (event.type === 'var_rename') {
            if (event.oldName !== undefined) json.oldName = event.oldName;
            if (event.newName !== undefined) json.newName = event.newName;
            if (event.varId !== undefined) json.varId = event.varId;
        }
        if (this.vm && this.vm.editingTarget) json.targetName = this.vm.editingTarget.getName();
        return json;
    }

    _clearTimers () {
        this._pendingCreates.forEach(v => clearTimeout(v.timer));
        this._pendingCreates.clear();
        this._pendingMoves.forEach(v => { if (v.timer) clearTimeout(v.timer); });
        this._pendingMoves.clear();
        this._textDebounces.forEach(t => clearTimeout(t));
        this._textDebounces.clear();
    }
}

export default BlockEventAdapter;
