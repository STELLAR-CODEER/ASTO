# 构建说明

## 1. 准备环境

| 依赖 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | 18+（推荐 22） | 构建器与网页编辑器 |
| npm | 随 Node 附带 | 依赖安装 |
| Git | 任意较新版本 | 克隆仓库 |
| Windows 10/11 x64 | — | 仅桌面产物需要 |

首次全量构建约需 4 GB 磁盘空间。

### 网络

大陆网络环境下，两处需要镜像兜底（构建器内部已内置，手动构建时建议显式指定）：

```bash
# npm 包
npm config set registry https://registry.npmmirror.com

# Electron 二进制
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
export ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/

# GitHub 直连依赖（scratch-vm 等）
export GIT_CONFIG_COUNT=1
export GIT_CONFIG_KEY_0="url.https://gh-proxy.com/https://github.com/.insteadOf"
export GIT_CONFIG_VALUE_0="https://github.com/"
```

## 2. 拉取源码

```bash
git clone https://github.com/stellar-3976500662/StartEditor.git
cd StartEditor
```

源码已随仓库一起下来，不需要子模块。若目录为空，检查是不是用了 `--depth 1` 并且被 filter 掉：

```bash
git fetch --unshallow 2>/dev/null; git checkout main
```

## 3. 装依赖、跑编辑器（改代码用这一步）

根目录装一次，8 个 workspace 一起装好，`scratch-vm` / `scratch-blocks` 等会被软链到 `packages/` 下的本地目录 —— 改本地源码立刻生效，不用 `npm link`：

```bash
npm install --registry=https://registry.npmmirror.com
```

首次还要补两个编译产物（`dist/` 不入库，缺了编辑器起不来）：

```bash
npm run build --workspace=scratch-render    # -> packages/scratch-render/dist/web
npm run build --workspace=scratch-vm        # -> packages/scratch-vm/dist/web
npm run prepublish --workspace=scratch-gui  # 下载 microbit 固件，生成 src/generated/
```

然后启动开发服务器：

```bash
npm start --workspace=scratch-gui   # http://localhost:8601 ，改代码自动热更新
```

出静态生产包（`packages/scratch-gui/build/`，入口 `index.html` / `editor.html`）：

```bash
npm run build --workspace=scratch-gui
```

> 注：本仓库把 `scratch-gui` / `scratch-vm` 的 `webpack.config.js` 里写死的 `node_modules/scratch-xxx`
> 改成了按包解析（`require.resolve`）。workspaces 会把依赖提升到根 `node_modules`，写死相对路径会
> `Can't resolve` / `unable to locate`。同步上游时注意保留这两处改动。

## 4. 构建构建器本身

```bash
cd builder
npm install
npm start          # 开发模式，直接看到界面
```

打包成便携单文件 exe：

```bash
npm run dist       # 产物：builder/dist/StartEditorBuilder.exe
```

## 5. 用构建器产出四种产物

界面方式：勾选需要的产物卡、选择输出目录、点「开始构建」。

命令行方式（无界面，适合脚本与 CI）：

```bash
SE_HEADLESS_OUT="./out" \
SE_PRODUCTS="source,web,html,desktop" \
./StartEditorBuilder.exe
```

- `SE_PRODUCTS`：逗号分隔，可选 `source` / `web` / `html` / `desktop`，省略即全部。
- `SE_HEADLESS_OUT`：输出目录，不存在会自动创建。
- 构建日志同时写入 `<输出目录>/构建日志.txt`。

传统命令行参数 `--headless-out` / `--products` 同样受支持，但在部分打包环境下会被 Electron 吞掉，因此推荐环境变量。

## 5. 四条产物流水线

### `source` — 源码归档 ZIP

把 `packages/` 下的 9 个组件连同 `builder/` 一起打包，剔除 `node_modules`、编译产物、source map、`.git`。产物可直接作为 GitHub Release 附件。

### `web` — 网页部署包

运行上游 `scratch-gui` 的 `npm run build`，产出 `build/`，替换 favicon 后整体压缩。解压即是一个静态站点，入口 `editor.html`（`index.html` 是播放器首页，不是编辑器）。

### `html` — 单文件 HTML

关键的一步在此：

1. 用专用 webpack 配置 `webpack.singlefile.config.js` 重新编译，**禁用代码分割**，把编辑器合并成单个 bundle。否则运行时会去拉懒加载分块，`file://` 下必然 `ChunkLoadError`。
2. 把 HTML 里引用的 CSS、JS 内联进 `<style>` / `<script>`。
3. 扫描 JS 中 149 处 `static/assets/*` 引用，逐条替换为 data URI。注意源码里是 `a.p + "static/assets/x.svg"` 这种 publicPath 拼接形式 —— 必须整段替换，只换文件名会把 data URI 粘在前缀后面。
4. Blockly 的 138 个 `static/blocks-media/*` 资源路径是运行时拼出来的，字符串替换够不到，改为注入一份「路径 → data URI」对照表 + `MutationObserver` 兜底。

完成后单文件约 19 MB，双击即开，完全离线。

### `desktop` — 桌面安装包

1. 把 `build/` 复制进一个临时 Electron 工程（跳过 `.map`）。
2. 写入桌面壳 `main.js`：自定义 `starteditor://` 协议（固定 host，避免 `editor.html` 被当成主机名导致相对路径解析错乱）、VM/云桌面显卡降级开关。
3. `electron-builder --win --x64` 出 NSIS 安装包，图标取自 `build/icon.ico`。

每次构建使用带时间戳的工作目录，避免 Windows 文件锁导致旧 `dist` 删不掉而整个构建失败。

## 6. 常见问题

**单文件打开后图标全是裂图**
资源内联那一步没生效。检查 `builder/main.js` 里的 `inlineHtml`，确认 `static/assets` 与 `blocks-media` 两段都在。

**桌面版白屏**
多半是协议 host 写错。调试时可加 `--remote-debugging-port=9222`，用 `curl http://127.0.0.1:9222/json` 看实际加载的 URL。

**Electron 在虚拟机里启动即崩**
构建器已内置 `disableHardwareAcceleration` 与 `disable-gpu-compositing`；手动调试时同样需要这两个开关。

**构建卡在 `npm install`**
GitHub 直连依赖超时。设置上文 `GIT_CONFIG_*` 三个环境变量走代理镜像。
