import React from 'react';

import host from '../../lib/asto-music-host';
import styles from './asto-music-spectrum.css';
import AstoMusicWaveform from './asto-music-waveform.jsx';

/** 工作区背景音谱：默认关闭，只在工作区底部画一层小节线，不遮积木。 */
const AstoMusicSpectrum = () => {
    const [on, setOn] = React.useState(host.getSpectrum());
    const [playing, setPlaying] = React.useState(false);

    React.useEffect(() => {
        const offSpectrum = host.subscribeSpectrum(setOn);
        const offState = host.subscribe(snap => setPlaying(!!(snap && snap.playing)));
        return () => {
            offSpectrum();
            offState();
        };
    }, []);

    if (!on || !playing) return null;
    return (
        <div className={styles.root} aria-hidden="true">
            <AstoMusicWaveform
                className={styles.wave}
                bars={56}
                ink="#1f2024"
                alpha={0.13}
                notes={false}
            />
        </div>
    );
};

export default AstoMusicSpectrum;
