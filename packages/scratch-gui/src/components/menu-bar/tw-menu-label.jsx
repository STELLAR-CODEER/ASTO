import React from 'react';
import PropTypes from 'prop-types';
import bindAll from 'lodash.bindall';
import classNames from 'classnames';

import styles from './menu-bar.css';
import {isThemeRevealing} from '../../lib/themes/guiHelpers';

class MenuLabel extends React.Component {
    constructor (props) {
        super(props);
        this.hoverCloseTimer = null;
        this.leftDuringReveal = false;
        bindAll(this, [
            'handleClick',
            'handleMouseUp',
            'handleMouseEnter',
            'handleMouseLeave',
            'menuRef'
        ]);
    }
    componentDidMount () {
        if (this.props.open) this.addListeners();
        this.syncMenuLayer();
    }
    componentDidUpdate (prevProps) {
        if (this.props.open && !prevProps.open) this.addListeners();
        if (!this.props.open && prevProps.open) this.removeListeners();
        if (this.props.open !== prevProps.open) this.syncMenuLayer();
    }
    componentWillUnmount () {
        this.removeListeners();
        if (this.hoverCloseTimer) clearTimeout(this.hoverCloseTimer);
    }

    /**
     * ASTO: 任意菜单展开时，把整个菜单栏提升到弹窗之上。
     * 弹窗用 Portal 挂到 body 且 z-index 600+，菜单栏常规 z-index 491，
     * 下拉菜单会被弹窗盖住。用 body 上的 class 统一提升菜单栏层。
     */
    syncMenuLayer () {
        // 微任务里统计所有已展开菜单，避免多个 MenuLabel 互相覆盖标记
        Promise.resolve().then(() => {
            const anyOpen = document.querySelector('[data-asto-menu-label="open"]') !== null;
            document.body.classList.toggle('asto-menu-open', anyOpen);
        });
    }
    handleMouseEnter () {
        // ASTO: 鼠标移到菜单标签上自动展开（延迟清掉待关闭计时器）
        if (this.hoverCloseTimer) {
            clearTimeout(this.hoverCloseTimer);
            this.hoverCloseTimer = null;
        }
        if (!this.props.open) this.props.onOpen();
    }
    handleMouseLeave () {
        // ASTO: 鼠标移开自动关闭；延迟 + 二次确认，避免标签/菜单/子菜单之间的缝隙误判。
        if (this.hoverCloseTimer) clearTimeout(this.hoverCloseTimer);
        // 记录这次「离开」是否发生在主题揭幕期间——快照覆盖 DOM 会让 :hover 短暂丢失，
        // 这是一次假离开，选色后鼠标其实还停在面板上，绝不能据此关闭。
        this.leftDuringReveal = isThemeRevealing();
        const check = () => {
            if (this.leftDuringReveal) {
                // 揭幕还没结束：继续等，不关闭
                if (isThemeRevealing()) {
                    this.hoverCloseTimer = setTimeout(check, 120);
                    return;
                }
                // 揭幕已结束：这次是快照造成的假离开，直接放弃关闭。
                // 之后用户若真的移开鼠标，会触发新的 mouseleave（leftDuringReveal=false），正常关闭。
                this.leftDuringReveal = false;
                this.hoverCloseTimer = null;
                return;
            }
            // 鼠标若仍在菜单树内（下拉菜单、色板子菜单都是 menuEl 的后代），
            // :hover 依然命中，此时绝不关闭——修复「移到主题色面板被判定隐藏菜单栏」。
            const stillInside = this.menuEl && this.menuEl.matches(':hover');
            if (stillInside) {
                this.hoverCloseTimer = null;
                return;
            }
            if (this.props.open) this.props.onClose();
            this.hoverCloseTimer = null;
        };
        this.hoverCloseTimer = setTimeout(check, 240);
    }
    addListeners () {
        document.addEventListener('mouseup', this.handleMouseUp);
    }
    removeListeners () {
        document.removeEventListener('mouseup', this.handleMouseUp);
    }
    handleClick (e) {
        // this is a bit sketchy, but we want to allow clicking on the menu itself and the images
        // and text directly inside it, but not the items inside the menu, which are under the button
        // in the DOM.
        if (e.target.closest('div') === this.menuEl) {
            if (this.props.open) {
                this.props.onClose();
            } else {
                this.props.onOpen();
            }
        }
    }
    handleMouseUp (e) {
        // 主题揭幕期间快照覆盖 DOM，事件目标可能落在菜单树外，跳过关闭避免误关面板
        if (isThemeRevealing()) return;
        if (this.props.open && !this.menuEl.contains(e.target)) {
            this.props.onClose();
        }
    }
    menuRef (c) {
        this.menuEl = c;
    }
    render () {
        return (
            <div
                className={classNames(styles.menuBarItem, styles.hoverable, {
                    [styles.active]: this.props.open
                })}
                data-asto-menu-label={this.props.open ? 'open' : 'closed'}
                onClick={this.handleClick}
                onMouseEnter={this.handleMouseEnter}
                onMouseLeave={this.handleMouseLeave}
                ref={this.menuRef}
            >
                {this.props.children}
            </div>
        );
    }
}

MenuLabel.propTypes = {
    children: PropTypes.node,
    open: PropTypes.bool,
    onOpen: PropTypes.func,
    onClose: PropTypes.func
};

export default MenuLabel;
