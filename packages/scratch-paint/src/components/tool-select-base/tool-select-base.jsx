import classNames from 'classnames';
import React from 'react';
import PropTypes from 'prop-types';
import {injectIntl, intlShape} from 'react-intl';

import Button from '../button/button.jsx';

import styles from './tool-select-base.css';

const formatWithKeyBinding = (description, keybinding) => {
    if (!keybinding) {
        return description;
    }
    return `${description} (${keybinding})`;
};

// ASTO: 按住 Ctrl 划过工具按钮即可快速切换工具（无需点击）
const handleCtrlEnter = props => e => {
    if ((e.ctrlKey || e.metaKey) && !props.disabled) {
        props.onMouseDown();
    }
};

const ToolSelectComponent = props => (
    <Button
        className={
            classNames(props.className, styles.modToolSelect, {
                [styles.isSelected]: props.isSelected
            })
        }
        disabled={props.disabled}
        title={formatWithKeyBinding(props.intl.formatMessage(props.imgDescriptor), props.keybinding)}
        onClick={props.onMouseDown}
        onMouseEnter={handleCtrlEnter(props)}
    >
        <img
            alt={props.intl.formatMessage(props.imgDescriptor)}
            className={styles.toolSelectIcon}
            draggable={false}
            src={props.imgSrc}
        />
    </Button>
);

ToolSelectComponent.propTypes = {
    className: PropTypes.string,
    disabled: PropTypes.bool,
    imgDescriptor: PropTypes.shape({
        defaultMessage: PropTypes.string,
        description: PropTypes.string,
        id: PropTypes.string
    }).isRequired,
    keybinding: PropTypes.string,
    imgSrc: PropTypes.string.isRequired,
    intl: intlShape.isRequired,
    isSelected: PropTypes.bool.isRequired,
    onMouseDown: PropTypes.func.isRequired
};

export default injectIntl(ToolSelectComponent);
