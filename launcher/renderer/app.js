'use strict';

const desktopBtn = document.getElementById('desktop');
const webBtn = document.getElementById('web');
const statusEl = document.getElementById('status');
const dotEl = document.getElementById('dot');
const badgeEl = document.getElementById('badge');
const pathEl = document.getElementById('path');
const urlEl = document.getElementById('url');

let busy = false;
let ready = false;

function setState(phase, text, meta) {
    dotEl.className = 'dot' + (phase === 'ready' ? ' ok' : phase === 'error' ? ' err' : phase === 'checking' || phase === 'compiling' ? ' busy' : '');
    statusEl.className = 'stateText' + (phase === 'error' ? ' err' : '');
    statusEl.textContent = text || '';
    statusEl.title = text || '';

    if (meta && meta.badge) {
        badgeEl.className = 'badge show' + (meta.fast ? ' fast' : '');
        badgeEl.textContent = meta.badge;
    } else {
        badgeEl.className = 'badge';
        badgeEl.textContent = '';
    }
}

function setBlocked(message) {
    desktopBtn.disabled = true;
    webBtn.disabled = true;
    setState('error', message);
}

function setUrl(url) {
    urlEl.textContent = url;
    urlEl.title = url;
}

async function run(mode) {
    if (busy) return;
    busy = true;
    desktopBtn.disabled = true;
    webBtn.disabled = true;

    const label = mode === 'desktop' ? '桌面端' : '网页端';
    if (!ready) setState('compiling', '正在准备预览（' + label + '）…');

    try {
        const res = await window.seLauncher.open(mode);
        if (!res || !res.ok) {
            setState('error', (res && res.error) || '启动失败');
            return;
        }
        setUrl(res.url);
        ready = true;
        const where = mode === 'desktop' ? '桌面端' : (res.browser || '浏览器');
        const tail = mode === 'web' ? '（关闭启动器后网页端会失效）' : '';
        setState('ready', mode === 'web'
            ? '已在 ' + where + ' 中打开 ' + tail
            : '已在' + where + '打开', badgeEl.className.indexOf('show') >= 0
            ? { badge: badgeEl.textContent, fast: badgeEl.className.indexOf('fast') >= 0 }
            : null);
    } catch (err) {
        setState('error', '启动失败：' + (err && err.message ? err.message : String(err)));
    } finally {
        busy = false;
        desktopBtn.disabled = false;
        webBtn.disabled = false;
    }
}

async function boot() {
    let info;
    try {
        info = await window.seLauncher.info();
    } catch (err) {
        setBlocked('读取环境失败：' + (err && err.message ? err.message : String(err)));
        return;
    }

    if (!info.guiDir) {
        pathEl.textContent = '未找到';
        setBlocked('没有找到源码目录：源码/packages/scratch-gui');
        return;
    }

    pathEl.textContent = info.guiDir;
    pathEl.title = info.guiDir;

    if (!info.node) {
        setBlocked('没有找到可用的 Node 运行时，无法从源码编译。');
        return;
    }

    // 预热可能在页面加载前就完成了，先用 info 里带回的状态兜底
    applyState(info.state);
}

function applyState(payload) {
    if (!payload) return;
    const phase = payload.phase || 'checking';

    if (payload.url) setUrl(payload.url);

    if (phase === 'ready') {
        ready = true;
        const sec = typeof payload.seconds === 'number' ? (payload.seconds / 1000).toFixed(1) + 's' : null;
        if (payload.cached) {
            setState('ready', '已就绪 · 源码未改动，直接命中编译缓存。', { badge: sec || '', fast: true });
        } else {
            setState('ready', '已就绪 · 本次已从源码重新编译。', { badge: sec || '', fast: false });
        }
        return;
    }

    if (phase === 'error') {
        ready = false;
        setState('error', payload.text || '准备失败');
        return;
    }

    if (phase === 'opened') {
        setState('ready', payload.text || '已打开');
        return;
    }

    setState(phase, payload.text || '…');
}

window.seLauncher.onState(applyState);

document.getElementById('close').addEventListener('click', () => window.seLauncher.close());

desktopBtn.addEventListener('click', () => run('desktop'));
webBtn.addEventListener('click', () => run('web'));

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.seLauncher.close();
});

document.addEventListener('contextmenu', (event) => event.preventDefault());

boot();
