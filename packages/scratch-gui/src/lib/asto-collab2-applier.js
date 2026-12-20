/**
 * ASTO 协作内核 v2 —— OpApplier（OP 应用到 VM）
 *
 * 移植自 Bilup/MistWarp 的 OpApplier。把协作 OP 还原成对 scratch-vm 的操作：
 *  - BLOCK_EVENT：ScratchBlocks.Events.fromJson → workspace 应用（带 _syncOriginated 防回环）
 *  - TARGET_UPDATE / SPRITE_* / COSTUME_* / SOUND_* / EXTENSION_*
 *  - BLOCKS_SHARE
 *
 * 所有 OP 走串行链（_chain）应用，避免并发 apply 打乱 workspace 状态。
 * 远端应用期间置 isApplyingRemote，adapter 据此抑制本地捕获，防止 OP 回环风暴。
 */
import {OP} from './asto-collab2-protocol';

const PROCEDURE_WINDOW_MS = 5000;
const CREATING_BLOCK_TTL = 1000;

export class OpApplier {
    constructor (vm, getWorkspace) {
        this.vm = vm;
        this.getWorkspace = getWorkspace;
        this.isApplyingRemote = false;
        this._recentlyCreatedProcedureBlocks = new Map();
        this._currentlyCreatingBlocks = new Set();
        this._procedureWindowStart = 0;
        this._timers = new Set();
        this._chain = Promise.resolve();
    }

    /** 校验 OP 合法性（房主在 apply 前调用，失败则 reject） */
    validate (type, payload) {
        const targetOps = [
            OP.TARGET_UPDATE, OP.SPRITE_DELETE, OP.SPRITE_RENAME,
            OP.COSTUME_DELETE, OP.COSTUME_RENAME, OP.COSTUME_SELECT,
            OP.COSTUME_REORDER, OP.COSTUME_DUPLICATE, OP.COSTUME_UPDATE,
            OP.SOUND_DELETE, OP.SOUND_RENAME, OP.SOUND_REORDER,
            OP.SOUND_DUPLICATE, OP.SOUND_UPDATE
        ];
        if (targetOps.indexOf(type) !== -1) {
            const rt = this.vm && this.vm.runtime;
            if (!rt || !rt.getTargetById(payload.targetId)) {
                throw new Error('no such target: ' + payload.targetId);
            }
        }
    }

    isInProcedureCreationWindow () {
        if (!this._procedureWindowStart) return false;
        if (Date.now() - this._procedureWindowStart < PROCEDURE_WINDOW_MS) return true;
        this._procedureWindowStart = 0;
        return false;
    }

    isRecentlyCreatedProcedureBlock (id) {
        if (!id) return false;
        const t = this._recentlyCreatedProcedureBlocks.get(id);
        if (!t) return false;
        if (Date.now() - t < PROCEDURE_WINDOW_MS) return true;
        this._recentlyCreatedProcedureBlocks.delete(id);
        return false;
    }

    isCurrentlyCreatingBlock (id) {
        return Boolean(id) && this._currentlyCreatingBlocks.has(id);
    }

    /** 串行应用 OP */
    apply (type, payload, meta) {
        meta = meta || {};
        this._chain = this._chain.then(async () => {
            this.isApplyingRemote = true;
            try {
                await this._apply(type, payload, meta);
            } catch (e) {
                // eslint-disable-next-line no-console
                console.warn('[Collab] Failed to apply ' + type + ':', e);
            } finally {
                this.isApplyingRemote = false;
            }
        });
        return this._chain;
    }

    destroy () {
        this._timers.forEach(t => clearTimeout(t));
        this._timers.clear();
        this._recentlyCreatedProcedureBlocks.clear();
        this._currentlyCreatingBlocks.clear();
        this._procedureWindowStart = 0;
    }

    async _apply (type, payload, meta) {
        switch (type) {
            case OP.BLOCK_EVENT:
                return this._applyBlockEvent(payload, meta);
            case OP.TARGET_UPDATE:
                return this._applyTargetUpdate(payload);
            case OP.SPRITE_ADD:
            case OP.SPRITE_DELETE:
            case OP.SPRITE_RENAME:
            case OP.SPRITE_REORDER:
            case OP.COSTUME_ADD:
            case OP.COSTUME_DELETE:
            case OP.COSTUME_RENAME:
            case OP.COSTUME_SELECT:
            case OP.COSTUME_REORDER:
            case OP.COSTUME_DUPLICATE:
            case OP.COSTUME_UPDATE:
            case OP.SOUND_ADD:
            case OP.SOUND_DELETE:
            case OP.SOUND_RENAME:
            case OP.SOUND_REORDER:
            case OP.SOUND_DUPLICATE:
            case OP.SOUND_UPDATE:
            case OP.BLOCKS_SHARE:
            case OP.EXTENSION_LOAD:
            case OP.EXTENSION_REMOVE:
            case OP.EXTENSION_REORDER:
                return this._applyAssetOp(type, payload);
            default:
                return;
        }
    }

    _findTarget (payload) {
        const rt = this.vm.runtime;
        if (payload.targetId) {
            const t = rt.getTargetById(payload.targetId);
            if (t) return t;
        }
        const name = payload.targetName || (payload.event && payload.event.targetName);
        return (name && rt.targets.find(t => t.getName() === name)) || null;
    }

    /* ---------------- BLOCK_EVENT ---------------- */

    _applyBlockEvent (payload, meta) {
        const target = this._findTarget(payload);
        if (!target) return;
        // 先让 scratch-vm 的 blocklyListen 更新数据模型（含 procedure cache）
        const event = this._deserializeBlockEvent(payload.event);
        if (!event) return;
        event._syncOriginated = true;
        try {
            if (target.blocks && target.blocks.blocklyListen) target.blocks.blocklyListen(event);
        } catch (e) { /* ignore */ }

        // 只有正在编辑的目标才需要同步 UI（workspace 只属于当前 editingTarget）
        if (target !== this.vm.editingTarget) return;
        const blocks = window.ScratchBlocks;
        const ws = this.getWorkspace && this.getWorkspace();
        if (!blocks || !ws) return;
        try {
            switch (event.type) {
                case 'create': this._applyCreateUI(event, ws, blocks); break;
                case 'delete': this._applyDeleteUI(event, ws, blocks); break;
                case 'move': this._applyMoveUI(event, ws, blocks); break;
                case 'change':
                    if (event.element === 'mutation') this._applyMutationChangeUI(event, ws, blocks);
                    else this._applyChangeUI(event, ws, blocks);
                    break;
                case 'comment_create': this._applyCommentCreateUI(event, ws, blocks); break;
                case 'comment_delete': this._applyCommentDeleteUI(event, ws, blocks); break;
                case 'comment_move': this._applyCommentMoveUI(event, ws, blocks); break;
                case 'comment_change': this._applyCommentChangeUI(event, ws, blocks); break;
                case 'var_create':
                case 'var_delete':
                case 'var_rename':
                    this._applyVariableUI(event, ws, blocks);
                    break;
            }
        } catch (e) { /* ignore UI 异常，数据模型已更新 */ }
    }

    _deserializeBlockEvent (json) {
        const blocks = window.ScratchBlocks;
        if (!json || !blocks || !blocks.Events || !blocks.Events.fromJson) return null;
        try {
            // 与 BILUP 一致：fromJson(json) 还原 blockly 事件。
            // json 就是 adapter 里 blockly event.toJson() 的结果（含 type/blockId/newValue 等）。
            const out = blocks.Events.fromJson(json);
            if (!out) return null;
            if (out.type === 'move') {
                if (json.oldCoordinate) {
                    const [x, y] = String(json.oldCoordinate).split(',').map(Number);
                    out.oldCoordinate = {x, y};
                }
                if (json.oldParentId) out.oldParentId = json.oldParentId;
                if (json.oldInputName) out.oldInputName = json.oldInputName;
            }
            if (out.type === 'change') {
                if (json.newValue !== undefined) out.newValue = json.newValue;
                if (json.oldValue !== undefined) out.oldValue = json.oldValue;
                if (json.name) out.name = json.name;
                if (json.element) out.element = json.element;
            }
            if (out.type === 'comment_create' && json.xy) out.xy = json.xy;
            if (out.type === 'comment_move' && json.newCoordinate) {
                const [x, y] = String(json.newCoordinate).split(',').map(Number);
                out.newCoordinate_ = {x, y};
                out.newCoordinate = out.newCoordinate_;
            }
            if (out.type === 'comment_change') {
                if (json.oldContents !== undefined) out.oldContents_ = json.oldContents;
                if (json.newContents !== undefined) out.newContents_ = json.newContents;
            }
            if ((out.type === 'var_create' || out.type === 'var_delete')) {
                if (json.varType !== undefined) out.varType = json.varType;
                if (json.varName !== undefined) out.varName = json.varName;
                if (json.varId !== undefined) out.varId = json.varId;
            }
            if (out.type === 'var_rename') {
                if (json.oldName !== undefined) out.oldName = json.oldName;
                if (json.newName !== undefined) out.newName = json.newName;
                if (json.varId !== undefined) out.varId = json.varId;
            }
            return out;
        } catch (e) {
            return null;
        }
    }

    _withEventsDisabled (blocks, fn) {
        const wasEnabled = blocks.Events.isEnabled();
        blocks.Events.disable();
        try { fn(); } finally { if (wasEnabled) blocks.Events.enable(); }
    }

    _applyCreateUI (event, ws, blocks) {
        if (!event.xml || !blocks.Xml) return;
        let dom;
        if (typeof event.xml === 'string') {
            const doc = blocks.Xml.textToDom('<xml>' + event.xml + '</xml>');
            dom = doc ? doc.firstChild : null;
        } else dom = event.xml;
        if (!dom) return;
        const id = dom.getAttribute && dom.getAttribute('id');
        if (id && ws.getBlockById(id)) return;
        this._withEventsDisabled(blocks, () => {
            if (id) this._currentlyCreatingBlocks.add(id);
            const block = blocks.Xml.domToBlock(dom, ws);
            const blockId = block ? block.id : id;
            if (block) this._currentlyCreatingBlocks.add(block.id);
            if (block && (block.type === 'procedures_definition' || block.type === 'procedures_prototype')) {
                this._recentlyCreatedProcedureBlocks.set(block.id, Date.now());
                if (!this._procedureWindowStart) this._procedureWindowStart = Date.now();
                if (this.vm.emitWorkspaceUpdate) this.vm.emitWorkspaceUpdate();
                if (ws.toolbox_ && ws.toolbox_.refreshSelection) ws.toolbox_.refreshSelection();
            }
            if (blockId) {
                const timer = setTimeout(() => {
                    this._currentlyCreatingBlocks.delete(blockId);
                    this._timers.delete(timer);
                }, CREATING_BLOCK_TTL);
                this._timers.add(timer);
            }
        });
    }

    _applyDeleteUI (event, ws, blocks) {
        const id = event.blockId || event.id;
        const block = ws.getBlockById(id);
        if (!block) return;
        if ((block.type === 'procedures_definition' || block.type === 'procedures_prototype') && this.isRecentlyCreatedProcedureBlock(id)) return;
        this._withEventsDisabled(blocks, () => { block.dispose(false, true); });
    }

    _applyMoveUI (event, ws, blocks) {
        const id = event.blockId || event.id;
        const block = ws.getBlockById(id);
        if (!block) return;
        this._withEventsDisabled(blocks, () => {
            if (block.getParent()) block.unplug(false);
            if (event.newCoordinate) {
                const pos = block.getRelativeToSurfaceXY();
                block.moveBy(event.newCoordinate.x - pos.x, event.newCoordinate.y - pos.y);
            } else if (event.newParentId) {
                const parent = ws.getBlockById(event.newParentId);
                if (!parent) return;
                const conn = block.outputConnection || block.previousConnection;
                let target = null;
                if (event.newInputName) {
                    const input = parent.getInput(event.newInputName);
                    if (input) target = input.connection;
                } else if (conn && parent.nextConnection) target = parent.nextConnection;
                if (target && conn) target.connect(conn);
            }
        });
    }

    _applyChangeUI (event, ws, blocks) {
        if (!event.blockId || !event.name || event.element !== 'field') return;
        const block = ws.getBlockById(event.blockId);
        if (!block) return;
        const field = block.getField(event.name);
        if (field && 'newValue' in event) {
            this._withEventsDisabled(blocks, () => { field.setValue(event.newValue); });
        }
    }

    _applyMutationChangeUI (event, ws, blocks) {
        if (!event.blockId || event.element !== 'mutation') return;
        const block = ws.getBlockById(event.blockId);
        if (!block || typeof block.domToMutation !== 'function' || event.newValue === undefined) return;
        this._withEventsDisabled(blocks, () => {
            const doc = blocks.Xml.textToDom('<xml>' + event.newValue + '</xml>');
            if (doc && doc.firstChild) {
                block.domToMutation(doc.firstChild);
                if (block.rendered && block.initSvg && !block.isInsertionMarker()) { block.initSvg(); block.render(); }
                if (this.vm.editingTarget && this.vm.editingTarget.blocks && this.vm.editingTarget.blocks.populateProcedureCache) {
                    this.vm.editingTarget.blocks.populateProcedureCache();
                }
                if (ws.toolbox_ && ws.toolbox_.refreshSelection) ws.toolbox_.refreshSelection();
            }
        });
    }

    _applyCommentCreateUI (event, ws, blocks) { /* ScratchBlocks 事件已含 comment 数据，blocklyListen 处理 */ }
    _applyCommentDeleteUI (event, ws, blocks) { /* 同上 */ }
    _applyCommentMoveUI (event, ws, blocks) { /* 同上 */ }
    _applyCommentChangeUI (event, ws, blocks) { /* 同上 */ }
    _applyVariableUI (event, ws, blocks) { /* 变量由 blocklyListen 通过 vm 事件处理 */ }

    /* ---------------- TARGET / ASSET OP ---------------- */

    _applyTargetUpdate (payload) {
        const t = this.vm.runtime.getTargetById(payload.targetId);
        if (!t) return;
        const p = payload.props || {};
        if (typeof p.x === 'number' || typeof p.y === 'number') {
            t.setXY(typeof p.x === 'number' ? p.x : t.x, typeof p.y === 'number' ? p.y : t.y);
        }
        if (typeof p.direction === 'number') t.setDirection(p.direction);
        if (typeof p.size === 'number') t.setSize(p.size);
        if (typeof p.visible === 'boolean') t.setVisible(p.visible);
        if (typeof p.rotationStyle === 'string') t.setRotationStyle(p.rotationStyle);
        if (typeof p.draggable === 'boolean') t.setDraggable(p.draggable);
        this.vm.runtime.requestTargetsUpdate(t);
    }

    async _applyAssetOp (type, payload) {
        const vm = this.vm;
        const rt = vm.runtime;
        switch (type) {
            case OP.SPRITE_ADD: {
                if (rt.getTargetById(payload.targetId)) return;
                let spriteJson;
                try { spriteJson = JSON.parse(JSON.stringify(payload.spriteJson)); } catch (e) { return; }
                if (!spriteJson || typeof spriteJson !== 'object') return;
                if ('costumes' in spriteJson && !Array.isArray(spriteJson.costumes)) return;
                if ('sounds' in spriteJson && !Array.isArray(spriteJson.sounds)) return;
                this._attachAssets(spriteJson.costumes || []);
                this._attachAssets(spriteJson.sounds || []);
                const prevEditing = vm.editingTarget ? vm.editingTarget.id : null;
                const prevIds = new Set(rt.targets.map(t => t.id));
                await vm.addSprite(spriteJson);
                const added = rt.targets.find(t => !prevIds.has(t.id));
                if (added) added.id = payload.targetId;
                if (prevEditing && rt.getTargetById(prevEditing)) vm.setEditingTarget(prevEditing);
                vm.emitTargetsUpdate(false);
                return;
            }
            case OP.SPRITE_DELETE:
                if (rt.getTargetById(payload.targetId)) vm.deleteSprite(payload.targetId);
                return;
            case OP.SPRITE_RENAME:
                if (rt.getTargetById(payload.targetId)) vm.renameSprite(payload.targetId, payload.name);
                return;
            case OP.SPRITE_REORDER: {
                const idx = rt.targets.findIndex(t => t.id === payload.targetId);
                if (idx !== -1) vm.reorderTarget(idx, payload.newIndex);
                return;
            }
            case OP.EXTENSION_LOAD: {
                const em = vm.extensionManager;
                if (!em) return;
                const id = payload.extensionId;
                if (em.isExtensionLoaded(id)) return;
                try { await em.loadExtensionURL(id); } catch (e) { /* ignore */ }
                return;
            }
            case OP.EXTENSION_REMOVE:
                if (vm.extensionManager && typeof vm.extensionManager.removeExtension === 'function') {
                    vm.extensionManager.removeExtension(payload.extensionId);
                }
                return;
            case OP.EXTENSION_REORDER:
                if (vm.extensionManager && typeof vm.extensionManager.reorderExtension === 'function') {
                    const idx = Array.from(vm.extensionManager._loadedExtensions.keys()).indexOf(payload.extensionId);
                    if (idx !== -1) vm.extensionManager.reorderExtension(idx, payload.newIndex);
                }
                return;
        }
        const target = rt.getTargetById(payload.targetId);
        if (!target) return;
        const prevEditing = vm.editingTarget ? vm.editingTarget.id : null;
        const needSwitch = prevEditing !== payload.targetId;
        if (needSwitch) vm.setEditingTarget(payload.targetId);
        try {
            await this._applyEditingTargetOp(type, payload, target);
        } finally {
            if (needSwitch && prevEditing && rt.getTargetById(prevEditing)) vm.setEditingTarget(prevEditing);
        }
    }

    async _applyEditingTargetOp (type, payload, target) {
        const vm = this.vm;
        switch (type) {
            case OP.COSTUME_ADD: {
                const c = payload.costume;
                if (target.getCostumes().some(x => x.md5 === c.md5)) return;
                const info = {
                    name: c.name, md5: c.md5, dataFormat: c.dataFormat,
                    rotationCenterX: c.rotationCenterX, rotationCenterY: c.rotationCenterY,
                    bitmapResolution: c.bitmapResolution, assetId: c.assetId
                };
                await vm.addCostume(c.md5, info, payload.targetId);
                return;
            }
            case OP.COSTUME_DELETE:
                if (target.getCostumes()[payload.index]) vm.deleteCostume(payload.index);
                return;
            case OP.COSTUME_RENAME:
                if (target.getCostumes()[payload.index]) vm.renameCostume(payload.index, payload.name);
                return;
            case OP.COSTUME_REORDER:
                if (target.getCostumes()[payload.oldIndex]) vm.reorderCostume(payload.targetId, payload.oldIndex, payload.newIndex);
                return;
            case OP.COSTUME_DUPLICATE:
                if (target.getCostumes()[payload.index]) await vm.duplicateCostume(payload.index);
                return;
            case OP.COSTUME_SELECT:
                if (target.getCostumes()[payload.index]) { target.setCostume(payload.index); vm.runtime.requestTargetsUpdate(target); }
                return;
            case OP.COSTUME_UPDATE:
                if (!target.getCostumes()[payload.index]) return;
                if (payload.isVector) vm.updateSvg(payload.index, payload.svg, payload.rotationCenterX, payload.rotationCenterY);
                else await this._applyBitmapUpdate(payload);
                return;
            case OP.SOUND_ADD: {
                const s = payload.sound;
                if (target.getSounds().some(x => x.md5 === s.md5)) return;
                const info = {
                    name: s.name, md5: s.md5, dataFormat: s.dataFormat, assetId: s.assetId,
                    rate: s.rate, sampleCount: s.sampleCount
                };
                await vm.addSound(info, payload.targetId);
                return;
            }
            case OP.SOUND_DELETE:
                if (target.getSounds()[payload.index]) vm.deleteSound(payload.index);
                return;
            case OP.SOUND_RENAME:
                if (target.getSounds()[payload.index]) vm.renameSound(payload.index, payload.name);
                return;
            case OP.SOUND_REORDER:
                if (target.getSounds()[payload.oldIndex]) vm.reorderSound(payload.targetId, payload.oldIndex, payload.newIndex);
                return;
            case OP.SOUND_DUPLICATE:
                if (target.getSounds()[payload.index]) await vm.duplicateSound(payload.index);
                return;
            case OP.SOUND_UPDATE: {
                if (!target.getSounds()[payload.index]) return;
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC || !payload.audioData) return;
                const d = payload.audioData;
                const buf = new AC().createBuffer(d.numberOfChannels, d.length, d.sampleRate);
                for (let ch = 0; ch < d.numberOfChannels; ch++) {
                    const data = buf.getChannelData(ch);
                    const src = d.channels[ch] || [];
                    for (let i = 0; i < src.length; i++) data[i] = src[i];
                }
                vm.updateSoundBuffer(payload.index, buf);
                return;
            }
            case OP.BLOCKS_SHARE:
                if (vm.shareBlocksToTarget) await vm.shareBlocksToTarget(payload.blocks, payload.targetId);
                return;
        }
    }

    _applyBitmapUpdate (payload) {
        return new Promise(resolve => {
            const img = new Image();
            img.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    this.vm.updateBitmap(payload.index, data, payload.rotationCenterX, payload.rotationCenterY, payload.bitmapResolution || 2);
                } finally { resolve(); }
            };
            img.onerror = () => resolve();
            img.src = payload.bitmapData;
        });
    }

    _attachAssets (assets) {
        // 资源走我们的服务器 asset 通道；此处若无本地资源则跳过（快照同步会带上）
        assets.forEach(a => {
            if (!a.md5ext) return;
        });
    }
}

export default OpApplier;
