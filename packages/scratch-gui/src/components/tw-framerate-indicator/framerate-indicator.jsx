import React from 'react';
import PropTypes from 'prop-types';
import {FormattedMessage} from 'react-intl';

import styles from './framerate-indicator.css';

const MAX_SAMPLES = 60;

// ASTO: 根据实时帧率返回颜色（绿→黄→红）
const fpsColor = fps => {
    if (fps >= 50) return '#2ecc71';
    if (fps >= 30) return '#f1c40f';
    return '#e74c3c';
};

/**
 * ASTO: 实时帧率指示器。
 * 用 requestAnimationFrame 采样真实渲染帧率（每 500ms 汇总一次），
 * 鼠标移上弹出统计面板：折线图 + 最高/最低/平均。
 */
class FramerateIndicator extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            fps: 60,
            samples: [],
            showPanel: false
        };
        this.frameCount = 0;
        this.lastTime = 0;
        this.rafId = null;
        this.handleFrame = this.handleFrame.bind(this);
        this.handleEnter = this.handleEnter.bind(this);
        this.handleLeave = this.handleLeave.bind(this);
    }

    componentDidMount () {
        this.lastTime = performance.now();
        this.rafId = requestAnimationFrame(this.handleFrame);
    }

    componentWillUnmount () {
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    }

    handleFrame (time) {
        this.frameCount++;
        const elapsed = time - this.lastTime;
        // 每 500ms 汇总一次，降低更新频率省资源
        if (elapsed >= 500) {
            const fps = Math.round(this.frameCount * 1000 / elapsed);
            this.setState(oldState => ({
                fps,
                samples: [...oldState.samples, fps].slice(-MAX_SAMPLES)
            }));
            this.frameCount = 0;
            this.lastTime = time;
        }
        this.rafId = requestAnimationFrame(this.handleFrame);
    }

    handleEnter () {
        this.setState({showPanel: true});
    }

    handleLeave () {
        this.setState({showPanel: false});
    }

    renderChart () {
        const {samples} = this.state;
        if (samples.length < 2) return null;
        const w = 220;
        const h = 60;
        const max = 75;
        const points = samples.map((s, i) => {
            const x = (i / (MAX_SAMPLES - 1)) * w;
            const y = h - Math.min(s, max) / max * h;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
        }).join(' ');
        return (
            <svg
                className={styles.chart}
                viewBox={`0 0 ${w} ${h}`}
                preserveAspectRatio="none"
            >
                <polyline
                    fill="none"
                    stroke={fpsColor(this.state.fps)}
                    strokeWidth="2"
                    points={points}
                />
            </svg>
        );
    }

    render () {
        const {fps, samples, showPanel} = this.state;
        const color = fpsColor(fps);
        const max = samples.length ? Math.max(...samples) : fps;
        const min = samples.length ? Math.min(...samples) : fps;
        const avg = samples.length ? Math.round(samples.reduce((a, c) => a + c, 0) / samples.length) : fps;
        return (
            <div
                className={styles.fpsWrapper}
                onMouseEnter={this.handleEnter}
                onMouseLeave={this.handleLeave}
            >
                <div
                    className={styles.fpsBadge}
                    style={{color}}
                    title="FPS"
                >
                    {fps}
                </div>
                {showPanel && (
                    <div className={styles.panel}>
                        <div className={styles.panelTitle}>
                            <FormattedMessage
                                defaultMessage="Frame rate"
                                description="FPS panel title"
                                id="asto.fps.title"
                            />
                        </div>
                        {this.renderChart()}
                        <div className={styles.stats}>
                            <span>
                                <FormattedMessage
                                    defaultMessage="Max"
                                    description="Max FPS"
                                    id="asto.fps.max"
                                />
                                : {max}
                            </span>
                            <span>
                                <FormattedMessage
                                    defaultMessage="Min"
                                    description="Min FPS"
                                    id="asto.fps.min"
                                />
                                : {min}
                            </span>
                            <span>
                                <FormattedMessage
                                    defaultMessage="Avg"
                                    description="Average FPS"
                                    id="asto.fps.avg"
                                />
                                : {avg}
                            </span>
                        </div>
                    </div>
                )}
                {this.props.interpolation && (
                    <div className={styles.interpLabel}>
                        <FormattedMessage
                            defaultMessage="Interpolation"
                            description="Label to indicate interpolation is enabled"
                            id="tw.interpolationEnabled"
                        />
                    </div>
                )}
            </div>
        );
    }
}

FramerateIndicator.propTypes = {
    framerate: PropTypes.number,
    interpolation: PropTypes.bool
};

export default FramerateIndicator;
