/**
 * ASTO 网易云音源客户端。
 *
 * 连接策略（按优先级）：
 *  1. Electron 主进程代理 —— 渲染进程只发 IPC，不产生任何跨域请求；
 *  2. 同源代理 /api/netease —— 网页部署时把同源反代配好即可；
 *  3. 公共 API 直连 —— 仅前两者都不可用时的兜底（该服务本身带 CORS 头）。
 *
 * 这里只做「取数据 + 归一化」，不碰播放器状态。
 */

const PUBLIC_API = 'https://music-api.gdstudio.xyz/api.php';
const URL_TTL = 18 * 60 * 1000;
const urlCache = new Map();

function bridge () {
    try {
        if (window.astoMusic && typeof window.astoMusic.netease === 'function') {
            return window.astoMusic.netease;
        }
    } catch (e) { /* 非浏览器环境 */ }
    return null;
}

function parseBody (text) {
    try {
        return JSON.parse(text);
    } catch (e) {
        throw new Error('音源接口返回的不是有效数据');
    }
}

async function request (query) {
    const ipc = bridge();
    if (ipc) {
        const data = await ipc(query);
        if (typeof data === 'string') return parseBody(data);
        return data;
    }

    // 网页端：优先同源代理，避免跨域
    try {
        const local = await fetch('/api/netease?' + query, {credentials: 'omit'});
        if (local.ok) return parseBody(await local.text());
    } catch (e) { /* 没配同源代理，继续兜底 */ }

    const res = await fetch(PUBLIC_API + '?' + query);
    if (!res.ok) throw new Error('音源接口不可用（' + res.status + '）');
    return parseBody(await res.text());
}

function pickArtists (value) {
    if (Array.isArray(value)) {
        return value.map(a => {
            if (!a) return '';
            return typeof a === 'string' ? a : (a.name || '');
        }).filter(Boolean).join(' / ');
    }
    if (value && typeof value === 'object') return value.name || '';
    return value ? String(value) : '';
}

function normalize (o) {
    if (!o) return null;
    const nid = String(o.id || o.url_id || '');
    if (!nid) return null;
    const album = o.al || o.album;
    const albumName = album && typeof album === 'object' ? (album.name || '') : (album || '');
    let cover = o.pic || o.cover || '';
    if (!cover && album && typeof album === 'object') cover = album.picUrl || album.pic_str || '';
    if (cover) cover = String(cover).replace(/^http:\/\//i, 'https://');
    let duration = Number(o.dt || o.duration || 0);
    // 新版字段是毫秒，旧版个别接口给秒；超过 10 小时的秒值必然是毫秒
    if (duration > 36000) duration = Math.round(duration / 1000);
    return {
        id: 'nc' + nid,
        nid: nid,
        source: 'netease',
        title: o.name || o.title || o.song || '未知曲目',
        artist: pickArtists(o.ar || o.artists || o.artist || o.singer) || '未知演绎',
        album: albumName || '网易云音乐',
        cover: cover,
        duration: Math.round(duration),
        src: /^https?:/i.test(o.url || '') ? String(o.url).replace(/^http:\/\//i, 'https://') : ''
    };
}

function extractList (json) {
    if (Array.isArray(json)) return json;
    if (!json || typeof json !== 'object') return [];
    if (Array.isArray(json.result && json.result.songs)) return json.result.songs;
    if (Array.isArray(json.songs)) return json.songs;
    if (Array.isArray(json.data)) return json.data;
    if (Array.isArray(json.result)) return json.result;
    return [];
}

/** 搜索网易云歌曲，返回归一化后的歌曲数组。 */
async function search (keyword, limit) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const count = Math.min(Number(limit) || 30, 50);
    const query = 'types=search&source=netease&name=' + encodeURIComponent(kw) +
        '&count=' + count + '&pages=1';
    const json = await request(query);
    const list = extractList(json).map(normalize).filter(Boolean);
    if (!list.length) throw new Error('没有搜索到相关歌曲');
    return list;
}

/** 取可播放直链；带 18 分钟缓存，避免频繁请求导致失效。 */
async function songUrl (song, bitrate) {
    if (!song) throw new Error('歌曲不存在');
    if (song.src && /^https?:/i.test(song.src)) return song.src;
    const br = Number(bitrate) || 320;
    const key = song.nid + '@' + br;
    const hit = urlCache.get(key);
    if (hit && Date.now() - hit.at < URL_TTL) return hit.url;

    const query = 'server=netease&type=url&id=' + encodeURIComponent(song.nid) + '&br=' + br;
    const json = await request(query);
    const url = json && json.url;
    if (!url) throw new Error('这首歌曲没有可用音源');
    const resolved = String(url).replace(/^http:\/\//i, 'https://');
    urlCache.set(key, {url: resolved, at: Date.now()});
    return resolved;
}

/** 线路自检：让「网易云」页能显示当前音源状态。 */
async function ping () {
    try {
        const list = await search('晴天', 1);
        return {ok: true, via: bridge() ? '本地代理' : '网页接口', count: list.length};
    } catch (e) {
        return {ok: false, via: bridge() ? '本地代理' : '网页接口', error: e && e.message ? e.message : String(e)};
    }
}

export {search, songUrl, ping, request};
export default {search, songUrl, ping, request};
