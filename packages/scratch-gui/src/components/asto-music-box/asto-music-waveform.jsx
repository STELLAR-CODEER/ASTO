import React from 'react';
import PropTypes from 'prop-types';

import host from '../../lib/asto-music-host';

/**
 * ASTO 音谱波形：像记谱稿上的小节线，而不是霓虹频谱。
 * 直接订阅引擎的频谱帧，收到即画，不额外跑 rAF；DPR 限 1，避免拖慢编辑器。
 */
class AstoMusicWaveform extends React.Component {
    constructor (props) {
        super(props);
        this.canvasRef = React.createRef();
        this.levels = null;
        this.draw = this.draw.bind(this);
    }

    componentDidMount () {
        this.unsub = host.subscribeLevels(levels => {
            this.levels = levels;
            this.draw();
        });
        this.unsubState = host.subscribe(snap => {
            this.playing = snap && snap.playing;
            this.draw();
        });
        window.addEventListener('resize', this.draw);
        this.draw();
    }

    componentWillUnmount () {
        if (this.unsub) this.unsub();
        if (this.unsubState) this.unsubState();
        window.removeEventListener('resize', this.draw);
    }

    draw () {
        const canvas = this.canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const w = Math.max(1, Math.round(rect.width));
        const h = Math.max(1, Math.round(rect.height));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, w, h);

        let ink = this.props.ink || '#1f2024';
        // canvas 不认识 CSS 的 currentColor，从元素计算样式里取真实颜色
        if (ink === 'currentColor') {
            try { ink = window.getComputedStyle(canvas).color || '#1f2024'; }
            catch (e) { ink = '#1f2024'; }
        }
        const count = this.props.bars || 24;
        const levels = this.levels || [];
        const step = w / count;
        const base = h - 1;
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        ctx.strokeStyle = ink;
        ctx.fillStyle = ink;
        ctx.lineWidth = 1;
        ctx.globalAlpha = this.props.alpha || 0.7;

        // 谱线：一条极淡的基线
        ctx.globalAlpha = (this.props.alpha || 0.7) * 0.28;
        ctx.beginPath();
        ctx.moveTo(0, base + 0.5);
        ctx.lineTo(w, base + 0.5);
        ctx.stroke();

        ctx.globalAlpha = this.props.alpha || 0.7;
        for (let i = 0; i < count; i++) {
            const v = reduce ? (0.18 + 0.12 * Math.abs(Math.sin(i * 0.7))) : ((levels[i] || 0) / 100);
            const barH = Math.max(2, Math.round(v * (h - 4)));
            const x = Math.round(i * step + step / 2) + 0.5;
            ctx.beginPath();
            ctx.moveTo(x, base);
            ctx.lineTo(x, base - barH);
            ctx.stroke();
            if (barH > 5 && this.props.notes) {
                ctx.beginPath();
                ctx.ellipse(x - 1.5, base - barH, 1.7, 1.1, -0.3, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.globalAlpha = 1;
    }

    render () {
        return <canvas ref={this.canvasRef} className={this.props.className} aria-hidden="true" />;
    }
}

AstoMusicWaveform.propTypes = {
    bars: PropTypes.number,
    ink: PropTypes.string,
    alpha: PropTypes.number,
    notes: PropTypes.bool,
    className: PropTypes.string
};

export default AstoMusicWaveform;
