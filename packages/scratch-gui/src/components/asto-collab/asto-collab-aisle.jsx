import React from 'react';
import classNames from 'classnames';

import styles from './asto-collab-aisle.css';
import {getCollabEngine} from '../../lib/asto-collab';
import {on as busOn} from '../../lib/asto-tools-bus';

const CheckIcon = () => (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
);
const CloseIcon = () => (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
);
const UserPlusIcon = () => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" />
        <line x1="20" y1="8" x2="20" y2="14" /><line x1="17" y1="11" x2="23" y2="11" />
    </svg>
);

/**
 * 协作灵动岛 + 头像：
 * - 右上角：成员申请加入时弹出，20 秒倒计时进度条，同意 / 拒绝
 * - 右下角：在线玩家头像（用户名前 2 字，颜色标记），点击可查看角色
 */
class AstoCollabAisle extends React.Component {
    constructor (props) {
        super(props);
        this.engine = getCollabEngine();
        this.state = {
            snap: this.engine.snapshot(),
            now: Date.now()
        };
        ['onEngine', 'onToast'].forEach(k => { this[k] = this[k].bind(this); });
        this.toasts = [];
    }

    componentDidMount () {
        this.unsub = this.engine.subscribe(this.onEngine);
        this.unsubToast = busOn('collab:toast', this.onToast);
        this.tick = setInterval(() => this.setState({now: Date.now()}), 200);
    }

    componentWillUnmount () {
        if (this.unsub) this.unsub();
        if (this.unsubToast) this.unsubToast();
        if (this.tick) clearInterval(this.tick);
    }

    onEngine (snap) {
        this.setState({snap});
    }

    onToast ({text, type}) {
        const id = 'toast-' + Date.now() + Math.random();
        this.toasts.push({id, text, type});
        this.forceUpdate();
        setTimeout(() => {
            this.toasts = this.toasts.filter(t => t.id !== id);
            this.forceUpdate();
        }, 3200);
    }

    renderJoinRequests () {
        const {snap, now} = this.state;
        if (!snap.joinRequests.length) return null;
        return (
            <div className={styles.aisleLayer}>
                {snap.joinRequests.map(req => {
                    const elapsed = now - req.ts;
                    const pct = Math.max(0, 100 - (elapsed / 20000) * 100);
                    return (
                        <div className={styles.aisle} key={req.id}>
                            <div className={styles.aisleIcon}><UserPlusIcon /></div>
                            <div className={styles.aisleBody}>
                                <div className={styles.aisleTitle}>成员申请加入</div>
                                <div className={styles.aisleName}>
                                    <span className={styles.dot} style={{background: req.color}} />
                                    {req.name}
                                </div>
                                <div className={styles.aisleActions}>
                                    <button className={styles.accept} onClick={() => this.engine.respondJoin(req.id, true)}><CheckIcon /> 同意</button>
                                    <button className={styles.reject} onClick={() => this.engine.respondJoin(req.id, false)}><CloseIcon /> 拒绝</button>
                                </div>
                                <div className={styles.progressTrack}><div className={styles.progressFill} style={{width: pct + '%'}} /></div>
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    }

    renderAvatars () {
        const {snap} = this.state;
        if (snap.status !== 'connected') return null;
        const others = snap.users.filter(u => !u.isMe);
        if (!others.length) return null;
        return (
            <div className={styles.avatarLayer}>
                {others.map(u => (
                    <div className={styles.avatarWrap} key={u.id} title={`${u.name} · ${u.mode === 'p2p' ? 'P2P 直连' : '中继'}`}>
                        <div className={styles.avatar} style={{background: u.color}}>{String(u.name || '?').slice(0, 2)}</div>
                        <span className={classNames(styles.modeDot, {[styles.p2p]: u.mode === 'p2p'})} />
                    </div>
                ))}
            </div>
        );
    }

    renderToasts () {
        if (!this.toasts.length) return null;
        return (
            <div className={styles.toastLayer}>
                {this.toasts.map(t => (
                    <div className={classNames(styles.toast, {[styles.toastError]: t.type === 'error'})} key={t.id}>{t.text}</div>
                ))}
            </div>
        );
    }

    render () {
        return (
            <React.Fragment>
                {this.renderJoinRequests()}
                {this.renderAvatars()}
                {this.renderToasts()}
            </React.Fragment>
        );
    }
}

export default AstoCollabAisle;
