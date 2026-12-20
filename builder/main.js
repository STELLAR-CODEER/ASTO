'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn } = require('child_process');
const { ZipArchive } = require('archiver');

const VERSION = '1.0.0';
const IS_WIN = process.platform === 'win32';

// 云桌面 / 虚拟机上 GPU 进程常不可用，禁用硬件加速保证界面稳定
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-gpu-sandbox');
app.commandLine.appendSwitch('no-sandbox');

const PRODUCTS = [
  { key: 'desktop', name: '桌面端安装程序 (EXE)', weight: 5 },
  { key: 'html', name: '单文件 HTML', weight: 2 },
  { key: 'source', name: 'GitHub 源码仓库 ZIP', weight: 1 },
  { key: 'web', name: '网页部署 ZIP', weight: 2 }
];

const EXCLUDE_DIRS = new Set([
  '.git', 'node_modules', 'dist', '__pycache__', '.cache',
  '.parcel-cache', 'coverage', '.idea', '.vscode', 'release', 'out'
]);
const EXCLUDE_EXT = new Set(['.pyc', '.log', '.tmp', '.map']);

// ------------------------------------------------------------------ 路径

function rootDir() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  if (app.isPackaged) return path.dirname(app.getPath('exe'));
  return path.resolve(__dirname, '..');
}

function iconPath() {
  const candidates = [
    path.join(rootDir(), 'SE图标.ico'),
    path.join(process.resourcesPath || '', 'icon.ico'),
    path.join(__dirname, 'build', 'icon.ico')
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || candidates[0];
}

function srcRoot() {
  return path.join(rootDir(), 'TurboWarp');
}

function webSrc() {
  return path.join(srcRoot(), 'scratch-gui');
}

// ------------------------------------------------------------------ 环境

function buildEnv() {
  const env = { ...process.env };
  env.npm_config_registry = env.npm_config_registry || 'https://registry.npmmirror.com';
  env.ELECTRON_MIRROR = env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';
  env.ELECTRON_BUILDER_BINARIES_MIRROR =
    env.ELECTRON_BUILDER_BINARIES_MIRROR ||
    'https://npmmirror.com/mirrors/electron-builder-binaries/';
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  return env;
}

const NPM = IS_WIN ? 'npm.cmd' : 'npm';
const NPX = IS_WIN ? 'npx.cmd' : 'npx';
const COREPACK = IS_WIN ? 'corepack.cmd' : 'corepack';

// ------------------------------------------------------------------ 运行时状态

let state = {
  running: false,
  cancelled: false,
  child: null,
  sender: null,
  results: {}
};

function send(channel, payload) {
  if (state.sender && !state.sender.isDestroyed()) {
    state.sender.send(channel, payload);
  } else if (channel === 'builder:log') {
    console.log(payload);
  }
}

function log(line) {
  const text = String(line);
  if (state.logFile) {
    try {
      fs.appendFileSync(state.logFile, text + '\r\n');
    } catch (_) {
      /* ignore */
    }
  }
  send('builder:log', text);
}

function status(text) {
  send('builder:status', String(text));
}

let reporter = null;

function emitProgress(pct) {
  send('builder:progress', Math.max(0, Math.min(100, Math.round(pct))));
}

function progress(pct) {
  if (reporter) reporter(Math.max(0, Math.min(100, pct)));
  else emitProgress(pct);
}

class BuildError extends Error {}

// ------------------------------------------------------------------ 子进程

const GIT_MIRROR_ENV = {
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'url.https://gh-proxy.com/https://github.com/.insteadOf',
  GIT_CONFIG_VALUE_0: 'https://github.com/'
};

function run(cmd, args, cwd, label, extraEnv) {
  return new Promise((resolve, reject) => {
    if (state.cancelled) return reject(new BuildError('用户已取消构建'));
    log(`$ ${label}: ${cmd} ${args.join(' ')}`);
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        env: { ...buildEnv(), ...(extraEnv || {}) },
        windowsHide: true,
        // Windows 上 npm.cmd / npx.cmd 必须经由 shell 启动，否则报 EINVAL
        shell: IS_WIN
      });
    } catch (err) {
      return reject(err);
    }
    state.child = child;
    const pump = (buf) => {
      String(buf)
        .split(/\r?\n/)
        .forEach((line) => {
          const t = line.trimEnd();
          if (t) log(t);
        });
    };
    child.stdout.on('data', pump);
    child.stderr.on('data', pump);
    child.on('error', (err) => {
      state.child = null;
      reject(new BuildError(`${label} 无法启动：${err.message}`));
    });
    child.on('close', (code) => {
      state.child = null;
      if (state.cancelled) return reject(new BuildError('用户已取消构建'));
      if (code === 0) return resolve();
      reject(new BuildError(`${label} 执行失败（退出码 ${code}）`));
    });
  });
}

function killTree(pid) {
  if (!pid) return;
  try {
    if (IS_WIN) spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    else process.kill(pid, 'SIGKILL');
  } catch (_) {
    /* ignore */
  }
}

// ------------------------------------------------------------------ 文件工具

function walkFiles(dir, base = dir, out = [], skipDirs = EXCLUDE_DIRS) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return out;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      // 跳过历史缓存目录（dist-old-xxx / app.old-xxx 等）
      if (/^(dist-old|app\.old|build-old)/.test(entry.name) || /\.old-\d+$/.test(entry.name)) continue;
      walkFiles(abs, base, out, skipDirs);
    } else if (entry.isFile()) {
      if (EXCLUDE_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      out.push({ abs, rel: path.relative(base, abs).split(path.sep).join('/') });
    }
  }
  return out;
}

function mimeOf(file) {
  const ext = path.extname(file).toLowerCase();
  return (
    {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.webp': 'image/webp',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
      '.otf': 'font/otf',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.cur': 'image/x-icon',
      '.webmanifest': 'application/manifest+json',
      '.json': 'application/json'
    }[ext] || 'application/octet-stream'
  );
}

function dataUri(file) {
  return `data:${mimeOf(file)};base64,${fs.readFileSync(file).toString('base64')}`;
}

function resolveLocal(baseDir, ref) {
  if (!ref) return null;
  const clean = ref.split('?')[0].split('#')[0].trim();
  if (!clean || /^(https?:|data:|about:|\/\/)/i.test(clean)) return null;
  const target = path.resolve(baseDir, clean.replace(/^\//, ''));
  if (!target.startsWith(path.resolve(baseDir))) return null;
  try {
    return fs.statSync(target).isFile() ? target : null;
  } catch (_) {
    return null;
  }
}

function inlineCssUrls(css, cssDir) {
  return css.replace(/url\(\s*([^)]+?)\s*\)/gi, (whole, raw) => {
    const ref = raw.trim().replace(/^['"]|['"]$/g, '');
    if (!ref || /^(data:|https?:|\/\/|about:|#)/i.test(ref)) return whole;
    const file = resolveLocal(cssDir, ref);
    if (!file) return whole;
    try {
      if (fs.statSync(file).size > 4 * 1024 * 1024) return whole;
      return `url("${dataUri(file)}")`;
    } catch (_) {
      return whole;
    }
  });
}

// webpack 把图标、音效、字体放在 static/assets 里，由 JS 运行时按相对路径去取。
// 单文件模式下没有这个目录，于是全部变成裂图——这里把它们直接熔进 HTML。
function inlineStaticRefs(html, baseDir) {
  const cache = new Map();
  let count = 0;

  const toData = (rel) => {
    if (cache.has(rel)) return cache.get(rel);
    let uri = null;
    const file = resolveLocal(baseDir, rel);
    if (file) {
      try {
        if (fs.statSync(file).size <= 8 * 1024 * 1024) uri = dataUri(file);
      } catch (_) {
        uri = null;
      }
    }
    cache.set(rel, uri);
    return uri;
  };

  // 一、webpack 的 publicPath 拼接形式：a.p + "static/assets/x.svg"
  html = html.replace(
    /[A-Za-z_$][\w$]*\.p\s*\+\s*(["'])(\/?static\/[^"']+)\1/g,
    (whole, _q, rel) => {
      const uri = toData(rel.replace(/^\//, ''));
      if (!uri) return whole;
      count += 1;
      return JSON.stringify(uri);
    }
  );

  // 二、剩下的裸路径（CSS url()、模板字符串、运行时拼装等）
  html = html.replace(/(?<![\w:/.\-])\/?static\/[A-Za-z0-9_\-/]+\.[A-Za-z0-9]+/g, (ref) => {
    const uri = toData(ref.replace(/^\//, ''));
    if (!uri) return ref;
    count += 1;
    return uri;
  });

  if (count) log(`已内联静态资源 ${count} 处`);
  return html;
}

// Blockly 的缩放按钮、下拉箭头、绿旗等图标，是运行时用 media 路径拼出来的，
// 字符串层面替换不到。这里把整包媒体做成对照表，再用 MutationObserver 现场替换。
function buildStaticShim(baseDir) {
  const root = path.join(baseDir, 'static', 'blocks-media');
  if (!fs.existsSync(root)) return '';
  const map = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        try {
          if (fs.statSync(abs).size > 2 * 1024 * 1024) continue;
          const rel = `static/blocks-media/${path.relative(root, abs).split(path.sep).join('/')}`;
          map[rel] = dataUri(abs);
        } catch (_) {
          /* 跳过读不到的文件 */
        }
      }
    }
  };
  walk(root);
  return `<script>
(function () {
  var MAP = ${JSON.stringify(map)};
  function norm(v) { return String(v || '').replace(/^\\.?\\//, '').split('?')[0]; }
  function fix(el) {
    var h = el.getAttribute('xlink:href') || el.getAttribute('href');
    if (!h || h.indexOf('data:') === 0) return;
    var uri = MAP[norm(h)];
    if (!uri) return;
    el.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', uri);
    if (el.getAttribute('href') !== null) el.setAttribute('href', uri);
  }
  function scan(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'image' || node.tagName === 'use') fix(node);
    var kids = node.querySelectorAll ? node.querySelectorAll('image, use') : null;
    if (kids) for (var i = 0; i < kids.length; i++) fix(kids[i]);
  }
  function start() {
    scan(document.documentElement);
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === 'attributes') { fix(r.target); continue; }
        for (var j = 0; j < r.addedNodes.length; j++) scan(r.addedNodes[j]);
      }
    }).observe(document.documentElement, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['xlink:href', 'href']
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
</script>`;
}

function inlineHtml(html, baseDir) {
  // 样式表
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/rel\s*=\s*["']stylesheet["']/i.test(tag)) return tag;
    const m = /href\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!m) return tag;
    const file = resolveLocal(baseDir, m[1]);
    if (!file) return tag;
    let css = fs.readFileSync(file, 'utf8');
    css = inlineCssUrls(css, path.dirname(file));
    return `<style>\n${css}\n</style>`;
  });

  // 脚本
  html = html.replace(
    /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (tag, src) => {
      const file = resolveLocal(baseDir, src);
      if (!file) return tag;
      const code = fs.readFileSync(file, 'utf8').replace(/<\/script>/gi, '<\\/script>');
      return `<script>\n${code}\n</script>`;
    }
  );

  // 图片
  html = html.replace(
    /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi,
    (tag, src) => {
      const file = resolveLocal(baseDir, src);
      if (!file) return tag;
      try {
        if (fs.statSync(file).size > 2 * 1024 * 1024) return tag;
      } catch (_) {
        return tag;
      }
      return tag.replace(src, dataUri(file));
    }
  );

  // 编辑器界面图标 / 音效 / 字体
  html = inlineStaticRefs(html, baseDir);

  // 图标
  const ico = iconPath();
  if (ico && fs.existsSync(ico)) {
    const favicon = `<link rel="icon" type="image/x-icon" href="${dataUri(ico)}">`;
    if (/<link\b[^>]*\brel\s*=\s*["'](?:shortcut )?icon["']/i.test(html)) {
      html = html.replace(/<link\b[^>]*\brel\s*=\s*["'](?:shortcut )?icon["'][^>]*>/i, favicon);
    } else if (/<head>/i.test(html)) {
      html = html.replace(/<head>/i, `<head>\n${favicon}`);
    }
  }

  // Blockly 媒体兜底（必须放在静态资源替换之后，否则对照表里的键会被误吞）
  const shim = buildStaticShim(baseDir);
  if (shim) {
    if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (tag) => `${tag}\n${shim}`);
    else html = shim + html;
  }
  return html;
}

function zipEntries(entries, outFile, label) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outFile);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    output.on('close', () => resolve());
    output.on('error', reject);
    archive.on('error', reject);
    archive.on('warning', (err) => {
      if (err.code !== 'ENOENT') reject(err);
    });
    archive.pipe(output);

    let processed = 0;
    archive.on('entry', () => {
      processed += 1;
      if (processed % 4 === 0) progress((processed / entries.length) * 100);
    });

    for (const entry of entries) {
      if (state.cancelled) {
        archive.abort();
        output.close();
        return reject(new BuildError('用户已取消构建'));
      }
      if (entry.content != null) archive.append(entry.content, { name: entry.name });
      else archive.file(entry.abs, { name: entry.name });
    }
    status(`压缩中：${label}`);
    archive.finalize();
  });
}

function copyDir(src, dest, skipExt) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d, skipExt);
    } else if (entry.isFile()) {
      if (skipExt && skipExt.has(path.extname(entry.name).toLowerCase())) continue;
      fs.copyFileSync(s, d);
    }
  }
}

function findFirst(dir, predicate) {
  try {
    return fs.readdirSync(dir).find((name) => predicate(name, path.join(dir, name)));
  } catch (_) {
    return null;
  }
}

// ------------------------------------------------------------------ 网页构建

async function ensureDeps(ctx) {
  const src = webSrc();
  if (!fs.existsSync(path.join(src, 'package.json'))) {
    throw new BuildError(`找不到网页源码：${src}`);
  }
  if (fs.existsSync(path.join(src, 'node_modules'))) return src;

  const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  const useYarn = fs.existsSync(path.join(src, 'yarn.lock'));
  status('安装网页依赖（首次较慢）');
  progress(6);
  const installWith = (extraEnv) =>
    useYarn
      ? run(COREPACK, ['yarn', 'install', '--network-timeout', '600000'], src, '安装依赖', extraEnv)
      : run(NPM, ['install', '--no-audit', '--no-fund'], src, '安装依赖', extraEnv);
  try {
    await installWith(null);
  } catch (err) {
    log(`依赖安装失败（${err.message}），切换 GitHub 镜像重试…`);
    if (useYarn) {
      await run(NPX, ['--yes', 'yarn@1.22.22', 'install', '--network-timeout', '600000'],
        src, '安装依赖（镜像）', GIT_MIRROR_ENV);
    } else {
      await run(NPM, ['install', '--no-audit', '--no-fund'], src, '安装依赖（镜像）', GIT_MIRROR_ENV);
    }
  }
  return src;
}

async function ensureWebBuild(ctx) {
  if (ctx.webDir && fs.existsSync(path.join(ctx.webDir, 'index.html'))) return ctx.webDir;

  const src = await ensureDeps(ctx);

  const candidates = ['build', 'dist'].map((d) => path.join(src, d));
  const existing = candidates.find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (existing && ctx.reuseBuild) {
    log(`复用已有网页构建：${existing}`);
    ctx.webDir = existing;
    progress(20);
    return existing;
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  const script = ['build', 'build:prod', 'dist'].find((s) => pkg.scripts && pkg.scripts[s]);
  if (!script) throw new BuildError('package.json 中没有 build 脚本');

  const useYarn = fs.existsSync(path.join(src, 'yarn.lock'));
  progress(25);

  status('编译 TurboWarp 网页版');
  if (useYarn) {
    try {
      await run(COREPACK, ['yarn', 'run', script], src, '编译网页');
    } catch (err) {
      log(`corepack 运行失败，改用 npx yarn：${err.message}`);
      await run(NPX, ['--yes', 'yarn@1.22.22', 'run', script], src, '编译网页');
    }
  } else {
    await run(NPM, ['run', script], src, '编译网页');
  }

  const built = candidates.find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (!built) throw new BuildError('编译结束但未找到 build/index.html 或 dist/index.html');
  ctx.webDir = built;
  progress(80);
  return built;
}

function entryHtml(dir) {
  const editor = path.join(dir, 'editor.html');
  return fs.existsSync(editor) ? editor : path.join(dir, 'index.html');
}

function decorateWebDir(ctx, dir) {
  const ico = iconPath();
  if (ico && fs.existsSync(ico)) {
    try {
      fs.copyFileSync(ico, path.join(dir, 'favicon.ico'));
    } catch (err) {
      log(`复制 favicon 失败：${err.message}`);
    }
  }
  for (const name of ['editor.html', 'index.html']) {
    const page = path.join(dir, name);
    if (!fs.existsSync(page)) continue;
    try {
      let html = fs.readFileSync(page, 'utf8');
      if (/<link\b[^>]*\brel\s*=\s*["'](?:shortcut )?icon["']/i.test(html)) {
        html = html.replace(
          /<link\b[^>]*\brel\s*=\s*["'](?:shortcut )?icon["'][^>]*>/i,
          '<link rel="icon" href="favicon.ico">'
        );
      } else if (/<head>/i.test(html)) {
        html = html.replace(/<head>/i, '<head>\n<link rel="icon" href="favicon.ico">');
      }
      fs.writeFileSync(page, html, 'utf8');
    } catch (err) {
      log(`修改 ${name} 图标失败：${err.message}`);
    }
  }
}

// ------------------------------------------------------------------ 四种产物

async function buildSource(ctx, outDir) {
  status('收集源码文件');
  const root = srcRoot();
  if (!fs.existsSync(root)) throw new BuildError(`找不到源码目录：${root}`);

  const entries = [];
  const repos = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== '.build-cache')
    .map((d) => d.name);

  for (const repo of repos) {
    const skipDirs = new Set(EXCLUDE_DIRS);
    // scratch-gui 的 build/ build-single/ 是编译产物；desktop 的 build/ 是图标等源文件，需要保留
    if (repo === 'scratch-gui') {
      skipDirs.add('build');
      skipDirs.add('build-single');
    }
    const files = walkFiles(path.join(root, repo), undefined, [], skipDirs);
    for (const f of files) entries.push({ abs: f.abs, name: `turbowarp/${repo}/${f.rel}` });
  }

  // 构建器源码（不含依赖）
  const builderDir = path.join(rootDir(), 'builder-app');
  if (fs.existsSync(builderDir)) {
    for (const f of walkFiles(builderDir)) {
      if (f.rel.startsWith('dist/')) continue;
      entries.push({ abs: f.abs, name: `turbowarp/builder/${f.rel}` });
    }
  }

  const ico = iconPath();
  if (ico && fs.existsSync(ico)) {
    entries.push({ abs: ico, name: 'turbowarp/builder/build/icon.ico' });
    entries.push({ abs: ico, name: 'turbowarp/builder/SE图标.ico' });
  }

  const readme = [
    '# StartEditor / TurboWarp 源码集合',
    '',
    '本压缩包为 GitHub 仓库标准规范结构，包含 TurboWarp 官方开源组件：',
    '',
    '- `scratch-gui/` 网页编辑器（含子模块）',
    '- `desktop/` 桌面端 Electron 应用（含子模块）',
    '- `packager/` Scratch 项目打包器',
    '- `builder/` 本构建器源码',
    '',
    '## 构建',
    '',
    '运行 `StartEditor构建器.exe`，勾选需要的产物类型即可。',
    '',
    '## 许可',
    '',
    '各仓库遵循各自的开源许可证，详见对应目录下的 LICENSE 文件。',
    ''
  ].join('\n');
  entries.unshift({ name: 'turbowarp/README.md', content: readme });

  const target = path.join(outDir, 'StartEditor-源码仓库.zip');
  const tmp = `${target}.tmp`;
  log(`共 ${entries.length} 个文件`);
  await zipEntries(entries, tmp, '源码仓库');
  fs.renameSync(tmp, target);
  return target;
}

async function buildWeb(ctx, outDir) {
  status('准备网页部署包');
  const dir = await ensureWebBuild(ctx);
  decorateWebDir(ctx, dir);
  status('压缩静态站点');
  const files = [];
  for (const f of walkFiles(dir)) {
    files.push({ abs: f.abs, name: f.rel });
  }
  const target = path.join(outDir, 'StartEditor-网页部署.zip');
  const tmp = `${target}.tmp`;
  await zipEntries(files, tmp, '网页部署包');
  fs.renameSync(tmp, target);
  return target;
}

const SINGLEFILE_CONFIG = `/*
 * StartEditor 单文件构建配置（由构建器自动生成）
 * 只编译编辑器入口，并强制把所有异步分块合并成一个 JS，便于完整内联。
 */
const path = require('path');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');

const configs = require('./webpack.config.js');
const list = Array.isArray(configs) ? configs : [configs];
const editorConfig = list.find((c) => c.entry && c.entry.editor);
if (!editorConfig) {
  throw new Error('未找到 editor 入口的 webpack 配置');
}

const config = { ...editorConfig };
config.entry = { editor: editorConfig.entry.editor };
config.output = {
  ...editorConfig.output,
  path: path.resolve(__dirname, 'build-single'),
  filename: 'js/[name].js',
  chunkFilename: 'js/[name].js',
  publicPath: ''
};
config.optimization = {
  ...(editorConfig.optimization || {}),
  splitChunks: false,
  runtimeChunk: false
};
config.plugins = (editorConfig.plugins || []).filter(
  (plugin) => !(plugin instanceof HtmlWebpackPlugin) || plugin.options.filename === 'editor.html'
);
config.plugins.push(new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }));

module.exports = config;
`;

async function ensureSingleBuild(ctx) {
  const src = await ensureDeps(ctx);
  const dir = path.join(src, 'build-single');
  const cfg = path.join(src, 'webpack.singlefile.config.js');
  try {
    fs.writeFileSync(cfg, SINGLEFILE_CONFIG, 'utf8');
  } catch (err) {
    log(`写入单文件配置失败：${err.message}`);
  }
  if (fs.existsSync(path.join(dir, 'editor.html')) && ctx.reuseBuild) {
    log('复用已有单文件构建');
    return dir;
  }
  status('编译单文件版编辑器（首次较慢）');
  progress(25);
  await run(NPX, ['--no-install', 'webpack', '--config', 'webpack.singlefile.config.js'],
    src, '编译单文件版', { NODE_ENV: 'production' });
  if (!fs.existsSync(path.join(dir, 'editor.html'))) {
    throw new BuildError('单文件版编译失败：缺少 build-single/editor.html');
  }
  progress(70);
  return dir;
}

async function buildSingleHtml(ctx, outDir) {
  status('生成单文件 HTML');
  const dir = await ensureSingleBuild(ctx);
  decorateWebDir(ctx, dir);
  const page = entryHtml(dir);
  if (!fs.existsSync(page)) throw new BuildError('缺少 editor.html / index.html');
  progress(60);
  const html = inlineHtml(fs.readFileSync(page, 'utf8'), dir);
  progress(90);
  const target = path.join(outDir, 'StartEditor-单文件.html');
  fs.writeFileSync(target, html, 'utf8');
  log('提示：编辑器主体已内联；素材库、在线扩展等运行时资源仍可能需要联网。');
  progress(100);
  return target;
}

const DESKTOP_MAIN = `const { app, BrowserWindow, protocol, shell, ipcMain, net } = require('electron');
const path = require('path');
const fs = require('fs');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu-sandbox');
app.commandLine.appendSwitch('no-sandbox');

const SCHEME = 'starteditor';
const HOST = 'app';
const APP_DIR = path.join(__dirname, '__APP_DIR__');
const FALLBACK = path.join(APP_DIR, 'editor.html');
const NC_API = 'https://music-api.gdstudio.xyz/api.php';

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

/* ASTO 音乐盒：网易云请求全部由主进程发出，渲染进程零跨域。
   只接受白名单查询串，避免渲染页借这条通道访问任意地址。 */
ipcMain.handle('asto:netease', (event, query) => {
  return new Promise((resolve, reject) => {
    if (typeof query !== 'string' || query.length > 512 || query.indexOf('#') >= 0) {
      reject(new Error('无效的音源请求'));
      return;
    }
    const req = net.request({ url: NC_API + '?' + query, method: 'GET' });
    let body = '';
    req.on('response', res => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        reject(new Error('音源接口返回 ' + res.statusCode));
        res.resume();
        return;
      }
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch (e) { reject(new Error('音源接口返回格式异常')); }
      });
    });
    req.on('error', err => reject(err));
    req.end();
  });
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1366, height: 820, minWidth: 800, minHeight: 600,
    backgroundColor: '#111111',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      devTools: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  win.loadURL(SCHEME + '://' + HOST + '/editor.html');

  const shotArg = process.argv.find((a) => a.startsWith('--screenshot='));
  if (shotArg) {
    setTimeout(async () => {
      try {
        const image = await win.webContents.capturePage();
        fs.writeFileSync(shotArg.split('=')[1], image.toPNG());
      } catch (err) {
        console.error(err);
      }
      app.quit();
    }, 7000);
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  protocol.registerFileProtocol(SCHEME, (request, callback) => {
    let raw = request.url.slice((SCHEME + '://').length).split('?')[0].split('#')[0];
    if (raw.startsWith(HOST + '/')) raw = raw.slice(HOST.length + 1);
    else if (raw === HOST || raw === HOST + '/') raw = 'editor.html';
    raw = decodeURIComponent(raw || 'editor.html');
    let file = path.join(APP_DIR, raw);
    if (!file.startsWith(APP_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = FALLBACK;
    }
    callback({ path: file });
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
`;

/* 编辑器窗口的薄桥：只暴露一个网易云查询函数，不开放任何文件系统能力。 */
const DESKTOP_PRELOAD = `const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('astoMusic', {
  netease: query => ipcRenderer.invoke('asto:netease', query)
});
`;

async function buildDesktop(ctx, outDir) {
  status('构建桌面端安装程序');
  const webDir = await ensureWebBuild(ctx);
  decorateWebDir(ctx, webDir);

  const work = path.join(rootDir(), '.build-cache', 'electron-desktop');
  fs.mkdirSync(work, { recursive: true });

  // 每次用全新目录，避免 Windows 上旧目录被占用导致 EPERM
  const stamp = Date.now();
  const appDirName = `app-${stamp}`;
  const distName = `dist-${stamp}`;
  const appDir = path.join(work, appDirName);
  // 安装包不需要 source map，跳过可显著减小体积
  copyDir(webDir, appDir, new Set(['.map']));

  fs.writeFileSync(
    path.join(work, 'main.js'),
    DESKTOP_MAIN.replace('__APP_DIR__', appDirName),
    'utf8'
  );
  fs.writeFileSync(path.join(work, 'preload.js'), DESKTOP_PRELOAD, 'utf8');
  const buildRes = path.join(work, 'build');
  fs.mkdirSync(buildRes, { recursive: true });
  const ico = iconPath();
  if (ico && fs.existsSync(ico)) fs.copyFileSync(ico, path.join(buildRes, 'icon.ico'));

  const pkg = {
    name: 'starteditor-desktop',
    productName: 'StartEditor',
    version: VERSION,
    description: 'StartEditor - based on TurboWarp',
    main: 'main.js',
    author: 'StartEditor',
    devDependencies: {
      electron: '^35.0.0',
      'electron-builder': '^26.0.0'
    },
    build: {
      appId: 'com.starteditor.desktop',
      productName: 'StartEditor',
      directories: { output: distName },
      files: ['main.js', 'preload.js', `${appDirName}/**/*`, 'build/**/*', 'package.json'],
      win: {
        icon: 'build/icon.ico',
        target: [{ target: 'nsis', arch: ['x64'] }]
      },
      nsis: {
        oneClick: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        artifactName: 'StartEditor-Setup-${version}.${ext}'
      }
    }
  };
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');

  if (!fs.existsSync(path.join(work, 'node_modules', 'electron-builder'))) {
    status('安装 Electron 构建依赖（首次较慢）');
    progress(30);
    await run(NPM, ['install', '--no-audit', '--no-fund'], work, '安装 Electron 依赖');
  }
  progress(55);

  status('生成 NSIS 安装包');
  const dist = path.join(work, distName);
  await run(NPX, ['--no-install', 'electron-builder', '--win', '--x64'], work, '打包桌面安装包');
  progress(90);

  // 尽力清理历史目录；失败（被占用）也不影响本次结果
  try {
    for (const name of fs.readdirSync(work)) {
      if ((/^(app|dist)(-\d+)?$/.test(name)) && name !== appDirName && name !== distName) {
        try {
          fs.rmSync(path.join(work, name), { recursive: true, force: true });
        } catch (_) {
          /* 留着即可 */
        }
      }
    }
  } catch (_) {
    /* ignore */
  }

  const exes = fs.existsSync(dist)
    ? fs
        .readdirSync(dist)
        .filter((f) => f.toLowerCase().endsWith('.exe'))
        .map((f) => path.join(dist, f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    : [];
  if (!exes.length) throw new BuildError('electron-builder 未生成 EXE 安装包');
  const target = path.join(outDir, 'StartEditor-安装程序.exe');
  fs.copyFileSync(exes[0], target);
  progress(100);
  return target;
}

const BUILDERS = {
  desktop: buildDesktop,
  html: buildSingleHtml,
  source: buildSource,
  web: buildWeb
};

// ------------------------------------------------------------------ 构建调度

async function runBuild(options) {
  const selected = PRODUCTS.filter((p) => options.selected[p.key]);
  const totalWeight = selected.reduce((sum, p) => sum + p.weight, 0) || 1;
  let doneWeight = 0;
  const ctx = { webDir: null, reuseBuild: options.reuseBuild !== false };

  fs.mkdirSync(options.outputDir, { recursive: true });
  log(`输出目录：${options.outputDir}`);
  log(`产物数量：${selected.length}`);

  for (const product of selected) {
    if (state.cancelled) break;
    const start = (doneWeight / totalWeight) * 100;
    const span = (product.weight / totalWeight) * 100;
    reporter = (pct) => emitProgress(start + (span * pct) / 100);
    status(`正在构建：${product.name}`);
    try {
      const result = await BUILDERS[product.key](ctx, options.outputDir);
      state.results[product.key] = { ok: true, path: result };
      log(`[完成] ${product.name} -> ${result}`);
      emitProgress(start + span);
    } catch (err) {
      state.results[product.key] = { ok: false, error: err.message || String(err) };
      log(`[失败] ${product.name}：${err.message || err}`);
    }
    doneWeight += product.weight;
    reporter = null;
    emitProgress((doneWeight / totalWeight) * 100);
  }
}

// ------------------------------------------------------------------ 界面

let mainWindow = null;

function createWindow() {
  const icon = iconPath();
  mainWindow = new BrowserWindow({
    width: 900,
    height: 780,
    minWidth: 820,
    minHeight: 700,
    backgroundColor: '#0F0F0F',
    title: 'StartEditor 构建器',
    icon: icon && fs.existsSync(icon) ? icon : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const shotArg = process.argv.find((a) => a.startsWith('--screenshot='));
  if (shotArg) {
    const file = shotArg.split('=')[1];
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          let image = await mainWindow.webContents.capturePage();
          if (image.isEmpty()) {
            await new Promise((r) => setTimeout(r, 1200));
            image = await mainWindow.webContents.capturePage();
          }
          fs.writeFileSync(file, image.toPNG());
        } catch (err) {
          console.error(err);
        }
        app.quit();
      }, 2600);
    });
  }
}

function cliArg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

app.whenReady().then(() => {
  // 无界面批量构建：
  //   StartEditor构建器.exe --headless-out=目录 --products=source,web,html,desktop
  // 也支持环境变量 SE_HEADLESS_OUT / SE_PRODUCTS（打包后更可靠）
  const headlessOut = process.env.SE_HEADLESS_OUT || cliArg('headless-out');
  if (headlessOut) {
    try {
      fs.mkdirSync(headlessOut, { recursive: true });
      state.logFile = path.join(headlessOut, '构建日志.txt');
      fs.writeFileSync(state.logFile, `argv: ${process.argv.join(' ')}\r\n`, 'utf8');
    } catch (_) {
      /* ignore */
    }
    const keys = (process.env.SE_PRODUCTS || cliArg('products') || 'source,web,html,desktop')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const selected = Object.fromEntries(PRODUCTS.map((p) => [p.key, keys.includes(p.key)]));
    state = { ...state, running: true, cancelled: false, results: {}, sender: null };
    console.log(`[headless] 输出目录：${headlessOut}`);
    runBuild({ selected, outputDir: headlessOut, reuseBuild: cliArg('reuse') !== '0' })
      .then(() => {
        console.log('[headless] 完成');
        app.exit(0);
      })
      .catch((err) => {
        console.error(err);
        app.exit(1);
      });
    return;
  }

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ------------------------------------------------------------------ IPC

ipcMain.handle('app:info', () => {
  const ico = iconPath();
  let iconData = null;
  try {
    if (ico && fs.existsSync(ico)) {
      iconData = `data:image/x-icon;base64,${fs.readFileSync(ico).toString('base64')}`;
    }
  } catch (_) {
    /* ignore */
  }
  return {
    version: VERSION,
    root: rootDir(),
    sep: path.sep,
    sourceExists: fs.existsSync(srcRoot()),
    icon: ico,
    iconData
  };
});

ipcMain.handle('dialog:chooseDir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择产物输出目录',
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('shell:openPath', async (_e, target) => {
  if (target && fs.existsSync(target)) {
    await shell.openPath(target);
    return true;
  }
  return false;
});

ipcMain.handle('builder:start', async (event, options) => {
  if (state.running) return { ok: false, error: '正在构建中' };
  state = { ...state, running: true, cancelled: false, results: {}, sender: event.sender };
  runBuild(options)
    .catch((err) => log(`[致命错误] ${err.stack || err}`))
    .finally(() => {
      state.running = false;
      send('builder:done', state.results);
    });
  return { ok: true };
});

ipcMain.handle('builder:cancel', () => {
  state.cancelled = true;
  if (state.child) killTree(state.child.pid);
  log('已请求取消构建…');
  return true;
});
