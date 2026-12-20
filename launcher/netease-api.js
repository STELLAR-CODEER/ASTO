'use strict';

// ASTO 网易云音乐 API —— 运行在主进程（Node），因此不受浏览器 CORS 限制。
// 渲染进程通过 ipcRenderer.invoke('asto:netease', {action, ...}) 调用，零跨域。
//
// 支持：搜索 / 歌曲详情 / 播放链接 / 歌单详情 / 热门歌单 / 歌词。
// 播放链接走 weapi 加密（AES-128-CBC + RSA），与官方网页一致。

const crypto = require('crypto');
const https = require('https');
const querystring = require('querystring');

const NONCE = '0CoJUm6Qyw8W8jud';
const MODULUS = '00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7';
const EXPONENT = '010001';
const IV = Buffer.from('0102030405060708');

function aesEncrypt (text, key) {
    const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(key), IV);
    let out = cipher.update(text, 'utf8', 'base64');
    out += cipher.final('base64');
    return out;
}

function modPow (base, exp, mod) {
    let result = 1n;
    base = base % mod;
    while (exp > 0n) {
        if (exp % 2n === 1n) result = (result * base) % mod;
        exp = exp / 2n;
        base = (base * base) % mod;
    }
    return result;
}

function rsaEncrypt (text) {
    const reversed = text.split('').reverse().join('');
    const n = BigInt('0x' + MODULUS);
    const e = BigInt('0x' + EXPONENT);
    const m = BigInt('0x' + Buffer.from(reversed).toString('hex'));
    return modPow(m, e, n).toString(16).padStart(256, '0');
}

function weapi (object, cookie) {
    const secretKey = crypto.randomBytes(16).toString('hex').slice(0, 16);
    const params = aesEncrypt(aesEncrypt(JSON.stringify(object), NONCE), secretKey);
    const encSecKey = rsaEncrypt(secretKey);
    return {params, encSecKey, cookie};
}

// 统一的 HTTPS 请求封装。
function request (options, body) {
    return new Promise((resolve, reject) => {
        const req = https.request(options, res => {
            let data = '';
            res.on('data', d => { data += d; });
            res.on('end', () => {
                try { resolve(JSON.parse(data)); }
                catch (e) { reject(new Error('响应解析失败: ' + data.slice(0, 120))); }
            });
        });
        req.setTimeout(15000, () => req.destroy(new Error('请求超时')));
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

function postWeapi (path, object, cookie) {
    const form = weapi(object, cookie || '');
    const postData = querystring.stringify({params: form.params, encSecKey: form.encSecKey});
    return request({
        hostname: 'music.163.com',
        path: path,
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(postData),
            'Referer': 'https://music.163.com',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
            'Cookie': cookie || 'NMTID=ASTO'
        }
    }, postData);
}

function getApi (path) {
    return request({
        hostname: 'music.163.com',
        path: path,
        method: 'GET',
        headers: {
            'Referer': 'https://music.163.com',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
            'Cookie': 'NMTID=ASTO'
        }
    });
}

// 把搜索/歌单里的歌曲项规整成统一结构，供渲染进程直接使用。
function normalizeSong (s) {
    if (!s) return null;
    return {
        id: s.id,
        name: s.name,
        artists: (s.artists || s.ar || []).map(a => a.name).join(' / '),
        album: (s.album || s.al || {}).name || '',
        pic: (s.album || s.al || {}).picUrl || (s.album || s.al || {}).picId || '',
        duration: s.duration || s.dt || 0,
        fee: s.fee != null ? s.fee : (s.privilege && s.privilege.fee) || 0
    };
}

async function handle (args) {
    const {action} = args || {};
    switch (action) {
    case 'search': {
        const q = encodeURIComponent(String(args.keyword || '').trim());
        let type = Number(args.type || 1); // 1=单曲 1000=歌单
        if (type === 9) type = 1000; // 兼容旧值
        const limit = Number(args.limit || 30);
        const offset = Number(args.offset || 0);
        const json = await getApi(`/api/search/get/web?s=${q}&type=${type}&offset=${offset}&limit=${limit}`);
        const result = json.result || {};
        if (type === 1) {
            return {ok: true, songs: (result.songs || []).map(normalizeSong), count: result.songCount || 0};
        }
        if (type === 1000) {
            return {
                ok: true,
                playlists: (result.playlists || []).map(p => ({
                    id: p.id, name: p.name, cover: p.coverImgUrl,
                    creator: p.creator && p.creator.nickname, count: p.trackCount
                })),
                count: result.playlistCount || 0
            };
        }
        return {ok: true, raw: result};
    }
    case 'url': {
        const id = Number(args.id);
        const level = args.level || 'standard';
        const json = await postWeapi('/weapi/song/enhance/player/url/v1', {
            ids: JSON.stringify([id]),
            level: level,
            encodeType: 'aac',
            csrf_token: ''
        }, args.cookie);
        const item = json.data && json.data[0];
        if (!item) return {ok: false, error: '未找到歌曲'};
        return {
            ok: true,
            url: item.url || null,
            fee: item.fee,
            level: item.level,
            reason: item.freeTrialPrivilege && item.freeTrialPrivilege.cannotListenReason
        };
    }
    case 'detail': {
        const ids = args.ids || [];
        const json = await postWeapi('/weapi/song/detail', {
            ids: JSON.stringify(ids),
            csrf_token: ''
        }, args.cookie);
        return {ok: true, songs: (json.songs || []).map(normalizeSong)};
    }
    case 'playlist': {
        const id = Number(args.id);
        const json = await getApi(`/api/playlist/detail?id=${id}`);
        const pl = json.result || json.playlist || {};
        const tracks = (pl.tracks || []).map(normalizeSong);
        return {
            ok: true,
            playlist: {id: pl.id, name: pl.name, cover: pl.coverImgUrl, creator: pl.creator && pl.creator.nickname},
            songs: tracks
        };
    }
    case 'top': {
        // 推荐歌单（weapi 加密，老 GET 接口已失效）
        const json = await postWeapi('/weapi/personalized/playlist', {
            limit: 12, offset: 0, total: true, n: 12, csrf_token: ''
        }, args.cookie);
        const list = (json.result || []).map(p => ({
            id: p.id, name: p.name, cover: p.picUrl || p.coverImgUrl, count: p.playCount
        }));
        return {ok: true, playlists: list};
    }
    case 'lyric': {
        const id = Number(args.id);
        const json = await getApi(`/api/song/lyric?os=pc&id=${id}&lv=1&kv=1&tv=-1`);
        return {ok: true, lyric: (json.lrc && json.lrc.lyric) || '', translated: (json.tlyric && json.tlyric.lyric) || ''};
    }
    default:
        return {ok: false, error: '未知操作: ' + action};
    }
}

module.exports = {handle};
