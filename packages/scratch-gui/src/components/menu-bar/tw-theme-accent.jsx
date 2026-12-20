import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {FormattedMessage} from 'react-intl';
import {connect} from 'react-redux';

import dropdownCaret from './dropdown-caret.svg';
import {MenuItem, Submenu} from '../menu/menu.jsx';
import {ACCENT_MAP, Theme} from '../../lib/themes/index.js';
import {ASTO_GROUPS} from '../../lib/themes/accent/astoColors.js';
import {openAccentMenu, accentMenuOpen} from '../../reducers/menus.js';
import {setTheme} from '../../reducers/theme.js';
import {persistTheme} from '../../lib/themes/themePersistance.js';
import styles from './settings-menu.css';

/**
 * ASTO: 单个主题色的圆形色块。
 * 纯色用 looks-secondary，渐变/徽章用 menu-bar-background-image（与 ColorIcon 一致）。
 */
const ColorSwatch = ({entry, isSelected, onClick, onCtrlEnter}) => {
    const accent = ACCENT_MAP[entry.id];
    return (
        <button
            className={classNames(styles.swatch, {[styles.swatchSelected]: isSelected})}
            title={entry.name}
            onClick={onClick}
            onMouseEnter={onCtrlEnter}
        >
            <span
                className={styles.swatchDot}
                style={{
                    backgroundColor: accent.guiColors['looks-secondary'],
                    backgroundImage: accent.guiColors['menu-bar-background-image']
                }}
            />
            <span className={styles.swatchName}>{entry.name}</span>
        </button>
    );
};

ColorSwatch.propTypes = {
    entry: PropTypes.shape({
        id: PropTypes.string,
        name: PropTypes.string
    }).isRequired,
    isSelected: PropTypes.bool,
    onClick: PropTypes.func,
    onCtrlEnter: PropTypes.func
};

const ColorIcon = props => (
    <div
        className={styles.accentIconOuter}
        style={{
            backgroundColor: ACCENT_MAP[props.id].guiColors['looks-secondary'],
            backgroundImage: ACCENT_MAP[props.id].guiColors['menu-bar-background-image']
        }}
    />
);

ColorIcon.propTypes = {
    id: PropTypes.string
};

const AccentThemeMenu = ({
    isOpen,
    isRtl,
    onChangeTheme,
    onOpen,
    theme
}) => {
    // ASTO: 按住 Ctrl 划过色块即可快速应用主题色（面板保持打开，不关闭）
    const handleCtrlEnter = entry => e => {
        if (e.ctrlKey || e.metaKey) {
            onChangeTheme(theme.set('accent', entry.id), true);
        }
    };
    return (
    <MenuItem expanded={isOpen}>
        <div
            className={styles.option}
            onClick={onOpen}
            onMouseEnter={onOpen}
        >
            <ColorIcon id={theme.accent} />
            <span className={styles.submenuLabel}>
                <FormattedMessage
                    defaultMessage="Accent"
                    description="Label for menu to choose accent color"
                    id="tw.menuBar.accent"
                />
            </span>
            <img
                className={styles.expandCaret}
                src={dropdownCaret}
                draggable={false}
            />
        </div>
        <Submenu
            className={styles.colorSubmenu}
            place={isRtl ? 'left' : 'right'}
        >
            <div className={styles.colorPanel}>
                {ASTO_GROUPS.map(group => (
                    <div
                        className={styles.colorGroup}
                        key={group.name}
                    >
                        <div className={styles.groupTitle}>{group.name}</div>
                        <div className={styles.swatchGrid}>
                            {group.colors.map(entry => (
                                <ColorSwatch
                                    key={entry.id}
                                    entry={entry}
                                    isSelected={theme.accent === entry.id}
                                    // eslint-disable-next-line react/jsx-no-bind
                                    onClick={() => onChangeTheme(theme.set('accent', entry.id))}
                                    // eslint-disable-next-line react/jsx-no-bind
                                    onCtrlEnter={handleCtrlEnter(entry)}
                                />
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </Submenu>
    </MenuItem>
    );
};

AccentThemeMenu.propTypes = {
    isOpen: PropTypes.bool,
    isRtl: PropTypes.bool,
    onChangeTheme: PropTypes.func,
    onOpen: PropTypes.func,
    theme: PropTypes.instanceOf(Theme)
};

const mapStateToProps = state => ({
    isOpen: accentMenuOpen(state),
    isRtl: state.locales.isRtl,
    theme: state.scratchGui.theme.theme
});

const mapDispatchToProps = dispatch => ({
    // ASTO: 选色后不关闭面板，方便连续对比/切换主题色。
    onChangeTheme: theme => {
        dispatch(setTheme(theme));
        persistTheme(theme);
    },
    onOpen: () => dispatch(openAccentMenu())
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(AccentThemeMenu);
