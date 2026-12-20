import React from 'react';
import {ContextMenu, MenuItem} from 'react-contextmenu';
import classNames from 'classnames';

import styles from './context-menu.css';

/* ASTO: 菜单优先贴在鼠标下方；空间不足时只上移必要距离，不再整张
   翻到鼠标上方（角色/监控面板右键时原来会偏移很高）。 */
const fitBelowCursor = (x, y, menu) => {
    const {innerWidth, innerHeight} = window;
    let top = y;
    let left = x;
    if (menu) {
        const width = menu.offsetWidth;
        const height = menu.offsetHeight;
        top = Math.min(y, Math.max(0, innerHeight - height));
        if (x + width > innerWidth) left = Math.max(0, innerWidth - width);
    }
    return {top, left};
};

const StyledContextMenu = props => (
    <ContextMenu
        {...props}
        ref={instance => {
            if (instance && !instance.astoPositionReady) {
                instance.astoPositionReady = true;
                instance.getMenuPosition = function (x, y) {
                    return fitBelowCursor(x, y, this.menu);
                };
            }
        }}
        className={styles.contextMenu}
    />
);

const StyledMenuItem = props => (
    <MenuItem
        {...props}
        attributes={{className: styles.menuItem}}
    />
);

const BorderedMenuItem = props => (
    <MenuItem
        {...props}
        attributes={{className: classNames(styles.menuItem, styles.menuItemBordered)}}
    />
);

const DangerousMenuItem = props => (
    <MenuItem
        {...props}
        attributes={{className: classNames(styles.menuItem, styles.menuItemBordered, styles.menuItemDanger)}}
    />
);


export {
    BorderedMenuItem,
    DangerousMenuItem,
    StyledContextMenu as ContextMenu,
    StyledMenuItem as MenuItem
};
