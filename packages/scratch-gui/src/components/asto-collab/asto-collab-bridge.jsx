import React from 'react';
import {getCollabEngine} from '../../lib/asto-collab';
import {registerProjectLoader, decodeProject} from '../../lib/asto-collab-bridge';
import {emit as busEmit} from '../../lib/asto-tools-bus';

/**
 * 协作桥接组件：挂载在 GUI 内，负责
 * - 注册成员端作品加载器（用 window.vm.loadProject）
 * - 监听 VM 作品变更事件，房主自动广播同步
 */
class AstoCollabBridge extends React.Component {
    constructor (props) {
        super(props);
        this.engine = getCollabEngine();
    }

    componentDidMount () {
        // 成员端作品加载器：优先用完整 sb3（素材内嵌），避免 /asto-asset 404；旧 JSON 兜底
        registerProjectLoader(project => {
            const vm = window.vm;
            if (!vm || !project) return Promise.resolve();
            try {
                vm.quit();
                const buffer = decodeProject(project);
                // buffer 为 ArrayBuffer 时走 sb3 解析，素材从 zip 内解出并缓存
                const input = buffer || project;
                return vm.loadProject(input).then(() => {
                    try { vm.renderer.draw(); } catch (e) { /* ignore */ }
                });
            } catch (e) {
                return Promise.resolve();
            }
        });

        // 监听 VM 作品变更，房主防抖广播（仅编辑类操作会触发 PROJECT_CHANGED）
        this.attachVM(window.vm);
        this.vmTimer = setInterval(() => {
            if (window.vm && window.vm !== this.boundVM) this.attachVM(window.vm);
            // ASTO v2: workspace 就绪后重新附着 OP 捕获器（blocks 组件挂载晚于本组件）
            try {
                const {syncV2Workspace} = require('../../lib/asto-collab-bridge');
                syncV2Workspace();
            } catch (e) { /* ignore */ }
        }, 1500);
    }

    attachVM (vm) {
        if (!vm || this.boundVM === vm) return;
        if (this.boundVM && this.onProjectChanged) {
            try { this.boundVM.removeListener('PROJECT_CHANGED', this.onProjectChanged); } catch (e) { /* ignore */ }
        }
        this.boundVM = vm;
        this.onProjectChanged = () => busEmit('collab:project-changed');
        try { vm.addListener('PROJECT_CHANGED', this.onProjectChanged); } catch (e) { /* ignore */ }
    }

    componentWillUnmount () {
        if (this.vmTimer) clearInterval(this.vmTimer);
        if (this.boundVM && this.onProjectChanged) {
            try { this.boundVM.removeListener('PROJECT_CHANGED', this.onProjectChanged); } catch (e) { /* ignore */ }
        }
    }

    render () {
        return null;
    }
}

export default AstoCollabBridge;
