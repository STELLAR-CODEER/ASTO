'use strict';

const ICONS = {
  desktop:
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#9fb0c6" stroke-width="1.6"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/></svg>',
  html:
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#9fb0c6" stroke-width="1.6"><path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5z"/><path d="M14 3v4.5h4.5"/><path d="m10 12-2 2 2 2M14 12l2 2-2 2"/></svg>',
  source:
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#9fb0c6" stroke-width="1.6"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="12" r="2.2"/><path d="M6 7.2v9.6M8.2 5H13a2 2 0 0 1 2 2v3"/></svg>',
  web:
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#9fb0c6" stroke-width="1.6"><path d="M7 18a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18.3 10 3.8 3.8 0 0 1 18 18z"/><path d="M12 16V9m0 0-2.6 2.6M12 9l2.6 2.6"/></svg>'
};

const PRODUCTS = [
  { key: 'desktop', title: '桌面端安装程序 (EXE)', desc: 'Electron 封装 + NSIS 安装包，自带 SE 图标' },
  { key: 'html', title: '单文件 HTML', desc: '样式 / 脚本 / 小素材全部内联，双击即可打开' },
  { key: 'source', title: 'GitHub 源码仓库 ZIP', desc: '标准仓库结构，排除 .git / node_modules' },
  { key: 'web', title: '网页部署 ZIP', desc: '编译后的静态站点，可直接上传服务器' }
];

const els = {
  logo: document.getElementById('logo'),
  ver: document.getElementById('ver'),
  sourceBadge: document.getElementById('sourceBadge'),
  products: document.getElementById('products'),
  outDir: document.getElementById('outDir'),
  browse: document.getElementById('browse'),
  reuse: document.getElementById('reuse'),
  openAfter: document.getElementById('openAfter'),
  status: document.getElementById('status'),
  bar: document.getElementById('bar'),
  pct: document.getElementById('pct'),
  log: document.getElementById('log'),
  dot: document.getElementById('dot'),
  footStatus: document.getElementById('footStatus'),
  openOut: document.getElementById('openOut'),
  clear: document.getElementById('clear'),
  start: document.getElementById('start')
};

const state = {
  selected: new Set(PRODUCTS.map((p) => p.key)),
  building: false,
  info: null
};

function log(text, kind) {
  const div = document.createElement('div');
  if (kind) div.className = kind;
  div.textContent = text;
  const nearBottom = els.log.scrollTop + els.log.clientHeight >= els.log.scrollHeight - 40;
  els.log.appendChild(div);
  while (els.log.childElementCount > 600) els.log.removeChild(els.log.firstChild);
  if (nearBottom) els.log.scrollTop = els.log.scrollHeight;
}

function classify(line) {
  if (line.startsWith('$ ')) return 'cmd';
  if (line.startsWith('[完成]')) return 'ok';
  if (line.startsWith('[失败]') || line.startsWith('[致命')) return 'err';
  return '';
}

function renderProducts() {
  els.products.innerHTML = '';
  for (const product of PRODUCTS) {
    const card = document.createElement('div');
    card.className = 'prod on';
    card.dataset.key = product.key;
    card.innerHTML = [
      '<div class="mark"></div>',
      '<div class="prod-body">',
      `<div class="prod-title">${ICONS[product.key] || ''}<span>${product.title}</span></div>`,
      `<div class="prod-desc">${product.desc}</div>`,
      '</div>'
    ].join('');
    card.addEventListener('click', () => {
      if (state.building) return;
      if (state.selected.has(product.key)) state.selected.delete(product.key);
      else state.selected.add(product.key);
      card.classList.toggle('on', state.selected.has(product.key));
    });
    els.products.appendChild(card);
  }
}

function setBuilding(building) {
  state.building = building;
  document.querySelectorAll('.prod').forEach((el) => {
    el.style.pointerEvents = building ? 'none' : '';
    el.style.opacity = building ? '.62' : '';
  });
  els.browse.disabled = building;
  els.outDir.disabled = building;
  els.reuse.disabled = building;
  els.openAfter.disabled = building;
  els.openOut.disabled = building;
  els.clear.disabled = building;
  els.start.textContent = building ? '取消构建' : '开始构建';
  els.start.classList.toggle('danger', building);
  els.dot.className = 'dot' + (building ? ' busy' : '');
  els.footStatus.textContent = building ? '构建中' : '空闲';
}

function setProgress(pct) {
  const value = Math.max(0, Math.min(100, Math.round(pct)));
  els.bar.style.width = value + '%';
  els.pct.textContent = value + '%';
}

async function startBuild() {
  if (state.building) {
    await window.builder.cancel();
    return;
  }
  if (!state.selected.size) {
    log('请至少选择一种产物。', 'err');
    return;
  }
  if (!els.outDir.value.trim()) {
    log('请填写输出目录。', 'err');
    return;
  }
  els.log.innerHTML = '';
  setProgress(0);
  setBuilding(true);
  els.status.textContent = '准备中…';
  const options = {
    selected: Object.fromEntries(PRODUCTS.map((p) => [p.key, state.selected.has(p.key)])),
    outputDir: els.outDir.value.trim(),
    reuseBuild: els.reuse.checked
  };
  const res = await window.builder.start(options);
  if (!res || !res.ok) {
    setBuilding(false);
    log('启动失败：' + ((res && res.error) || '未知错误'), 'err');
  }
}

function summarize(results) {
  const names = Object.fromEntries(PRODUCTS.map((p) => [p.key, p.title]));
  const entries = Object.entries(results || {});
  const ok = entries.filter(([, v]) => v.ok);
  const bad = entries.filter(([, v]) => !v.ok);
  for (const [key, value] of ok) log(`[完成] ${names[key] || key}：${value.path}`, 'ok');
  for (const [key, value] of bad) log(`[失败] ${names[key] || key}：${value.error}`, 'err');
  els.dot.className = 'dot ' + (bad.length ? 'err' : 'ok');
  els.footStatus.textContent = bad.length ? `完成 ${ok.length} 项 · 失败 ${bad.length} 项` : `全部完成（${ok.length} 项）`;
  els.status.textContent = bad.length ? '部分产物失败，见日志' : '构建完成';
  setProgress(100);
  return { okCount: ok.length, badCount: bad.length };
}

async function init() {
  state.info = await window.builder.info();
  els.ver.textContent = 'v' + state.info.version;
  if (state.info.iconData) els.logo.src = state.info.iconData;
  const sep = state.info.sep || '/';
  els.outDir.value = state.info.root + sep + '构建输出';
  els.sourceBadge.textContent = state.info.sourceExists ? '源码就绪' : '未找到 TurboWarp 源码';
  els.sourceBadge.classList.toggle('warn', !state.info.sourceExists);
  renderProducts();
  log('StartEditor 构建器已就绪。勾选产物后点击「开始构建」。');

  els.browse.addEventListener('click', async () => {
    const dir = await window.builder.chooseDir();
    if (dir) els.outDir.value = dir;
  });
  els.start.addEventListener('click', startBuild);
  els.openOut.addEventListener('click', () => window.builder.openPath(els.outDir.value.trim()));
  els.clear.addEventListener('click', () => {
    els.log.innerHTML = '';
  });

  window.builder.onLog((line) => log(line, classify(line)));
  window.builder.onStatus((text) => {
    els.status.textContent = text;
  });
  window.builder.onProgress((pct) => setProgress(pct));
  window.builder.onDone(async (results) => {
    setBuilding(false);
    const { okCount, badCount } = summarize(results);
    if (!badCount && okCount && els.openAfter.checked) {
      await window.builder.openPath(els.outDir.value.trim());
    }
  });
}

init();
