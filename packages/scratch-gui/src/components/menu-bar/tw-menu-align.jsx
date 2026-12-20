import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';

import check from './check.svg';
import dropdownCaret from './dropdown-caret.svg';
import {MenuItem, Submenu} from '../menu/menu.jsx';
import {openMenuAlignMenu, menuAlignMenuOpen, closeSettingsMenu} from '../../reducers/menus.js';
import {setMenuAlign, ALIGN_LEFT, ALIGN_CENTER} from '../../reducers/menu-align.js';
import styles from './settings-menu.css';

const OPTIONS = [
    {id: ALIGN_LEFT, name: '左对齐', lines: ['left', 'mid', 'mid']},
    {id: ALIGN_CENTER, name: '居中对齐', lines: ['right', 'mid', 'left']}
];

// 对齐图标：一个圆角小方块里三条长度不同的横线
const AlignIcon = ({lines, color}) => (
    <span
        className={styles.alignIcon}
        style={{backgroundColor: color}}
    >
        {lines.map((line, i) => {
            const lineClass = `alignLine${line.charAt(0).toUpperCase()}${line.slice(1)}`;
            return (
                <span
                    key={i}
                    className={classNames(styles.alignLine, styles[lineClass])}
                />
            );
        })}
    </span>
);

AlignIcon.propTypes = {
    lines: PropTypes.arrayOf(PropTypes.string),
    color: PropTypes.string
};

const AlignMenuItem = ({option, isSelected, onClick}) => (
    <MenuItem onClick={onClick}>
        <div className={styles.option}>
            <img
                className={classNames(styles.check, {[styles.selected]: isSelected})}
                width={15}
                height={12}
                src={check}
                draggable={false}
            />
            <AlignIcon
                lines={option.lines}
                color={isSelected ? '#26c6da' : '#e8e8e8'}
            />
            <span>{option.name}</span>
        </div>
    </MenuItem>
);

AlignMenuItem.propTypes = {
    option: PropTypes.object,
    isSelected: PropTypes.bool,
    onClick: PropTypes.func
};

const MenuAlignMenu = ({isOpen, isRtl, align, onChangeAlign, onOpen}) => (
    <MenuItem expanded={isOpen}>
        <div
            className={styles.option}
            onClick={onOpen}
            onMouseEnter={onOpen}
        >
            <AlignIcon
                lines={['left', 'mid', 'mid']}
                color="#ff5c5c"
            />
            <span className={styles.submenuLabel}>菜单栏对齐方式</span>
            <img
                className={styles.expandCaret}
                src={dropdownCaret}
                draggable={false}
            />
        </div>
        <Submenu place={isRtl ? 'left' : 'right'}>
            {OPTIONS.map(option => (
                <AlignMenuItem
                    key={option.id}
                    option={option}
                    isSelected={align === option.id}
                    // eslint-disable-next-line react/jsx-no-bind
                    onClick={() => onChangeAlign(option.id)}
                />
            ))}
        </Submenu>
    </MenuItem>
);

MenuAlignMenu.propTypes = {
    isOpen: PropTypes.bool,
    isRtl: PropTypes.bool,
    align: PropTypes.string,
    onChangeAlign: PropTypes.func,
    onOpen: PropTypes.func
};

const mapStateToProps = state => ({
    isOpen: menuAlignMenuOpen(state),
    isRtl: state.locales.isRtl,
    align: state.scratchGui.menuAlign.align
});

const mapDispatchToProps = dispatch => ({
    onChangeAlign: align => {
        dispatch(setMenuAlign(align));
        dispatch(closeSettingsMenu());
    },
    onOpen: () => dispatch(openMenuAlignMenu())
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(MenuAlignMenu);
