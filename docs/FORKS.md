# 需要修改的仓库清单

StartEditor 的代码分成三层。想「全部仓库都改」，就得把三层都握在自己手里。

## 三层结构

```
scratch-gui        ← 界面层：编辑器 UI、菜单、布局、主题
  ├── scratch-blocks   积木外观与渲染（SVG 绘制、积木形状）
  ├── scratch-vm       虚拟机：积木语义、运行时、扩展系统
  ├── scratch-render   WebGL 舞台渲染（角色、特效、画笔）
  ├── scratch-paint    造型编辑器（矢量/位图）
  └── scratch-audio    音频引擎
        └── scratch-parser   sb2/sb3 项目文件解析（VM 的依赖）
```

前五个由 `scratch-gui/package.json` 直接声明；`scratch-parser` 藏在 `scratch-vm` 的依赖里，很容易漏。

## 六个仓库

| 仓库 | 许可证 | 负责什么 | 改它的典型场景 |
|---|---|---|---|
| [scratch-gui](https://github.com/TurboWarp/scratch-gui) | GPL-3.0 | 界面、菜单、菜单项、整体布局 | 改品牌、加菜单、改默认舞台尺寸 |
| [scratch-vm](https://github.com/TurboWarp/scratch-vm) | MPL-2.0 | 积木语义、运行时、扩展 | 加新积木、改执行逻辑、加扩展 |
| [scratch-blocks](https://github.com/TurboWarp/scratch-blocks) | GPL-3.0 | 积木的绘制与形状 | 改积木颜色、加自定义积木外形 |
| [scratch-render](https://github.com/TurboWarp/scratch-render) | MPL-2.0 | 舞台 WebGL 渲染 | 加渲染特效、改图形管线的效果 |
| [scratch-paint](https://github.com/TurboWarp/scratch-paint) | GPL-3.0 | 造型编辑器 | 改造型编辑工具、加笔刷 |
| [scratch-audio](https://github.com/TurboWarp/scratch-audio) | BSD-3-Clause | 音频播放与音效 | 加音效节点、改混响 |
| [scratch-parser](https://github.com/TurboWarp/scratch-parser) | MPL-2.0 | 项目文件解析 | 自定义项目格式、兼容旧文件 |

**fork 入口**（点开确认即可，一次性做完）：

- https://github.com/TurboWarp/scratch-gui/fork
- https://github.com/TurboWarp/scratch-vm/fork
- https://github.com/TurboWarp/scratch-blocks/fork
- https://github.com/TurboWarp/scratch-render/fork
- https://github.com/TurboWarp/scratch-paint/fork
- https://github.com/TurboWarp/scratch-audio/fork
- https://github.com/TurboWarp/scratch-parser/fork

（`scratch-gui` 你已经 fork 过了，剩下六个。）

## 只 fork 不改，等于没 fork

这是最容易踩的坑。`scratch-gui/package.json` 里写的是：

```json
"scratch-vm": "github:TurboWarp/scratch-vm#develop"
```

它**指向 TurboWarp 官方**，不是你的 fork。你在自己 fork 里改了 `scratch-vm`，构建时根本不会被用到 —— npm 照样去官方仓库拉代码。

必须把这行改成你的地址：

```json
"scratch-vm": "github:stellar-3976500662/scratch-vm#develop"
```

七个依赖都要改。`scripts/wire-forks.sh` 可以一次性完成。

## 两种接线方式

### A · 远端接线（用于发布）

依赖指向 GitHub 上你的 fork，`npm install` 时拉取。

- 优点：干净，别人克隆下来就能构建，CI 友好
- 缺点：改一行就要 `commit + push + npm install`，迭代很慢

```bash
./scripts/wire-forks.sh remote
cd turbowarp/scratch-gui && npm install
```

### B · 本地接线（用于开发）

依赖指向本地目录，`file:../scratch-vm` 这种形式，npm 会建软链接。

- 优点：改完存盘即生效，webpack 热更新能直接看到
- 缺点：别人克隆后必须先把六个仓库都放到位

```bash
./scripts/wire-forks.sh file
cd turbowarp/scratch-gui && npm install
```

一个好消息：`scratch-vm` 的 `main` 是 `./src/index.js`，`scratch-render` 同理，**都是直接吃源码**，webpack 编译时现编，所以本地改完立刻生效，不需要先跑 `npm run build`。

例外是 `scratch-blocks` —— 它的产物需要先构建：

```bash
cd turbowarp/scratch-blocks && npm install && npm run build
```

## 推荐工作流

日常开发走 B（本地接线），发版前切 A（远端接线）验证一次，确保别人克隆也能构建。

```bash
./scripts/wire-forks.sh file     # 开发
# ...改代码...
./scripts/wire-forks.sh remote   # 发版前切回
cd turbowarp/scratch-gui && rm -rf node_modules/.package-lock.json && npm install
```

## 分支标识（README 与 About）

九份 fork 默认带着 TurboWarp 的原版 README 和描述，看起来像是"随手 fork 了一下没动过"。`scripts/brand-forks.sh` 负责改写：

- 在每个 README 顶部插入一段说明：这是 StartEditor 的分支、上游地址、许可证、改动范围。**上游原文完整保留在下方**，不做删改 —— 这样既表明身份，又不掩盖血缘。
- 批量提交并推送。
- 调 GitHub API 设置仓库 About（描述、主页指向 `StartEditor`、topics）。

```bash
DRY_RUN=1 ./scripts/brand-forks.sh                 # 先看会改什么
GH_TOKEN=ghp_xxx ./scripts/brand-forks.sh          # 真跑：改 README + 提交推送 + 设 About
./scripts/brand-forks.sh                           # 没有 token 时只改 README 并提交
```

没有 `GH_TOKEN` 时脚本只做本地部分，About 那步会跳过并提示。

## 关于改仓库名

不建议把 `scratch-vm` 改成 `starteditor-vm` 之类的名字，理由有三：

1. **依赖地址全部要跟着改**。`github:owner/scratch-vm#develop` 这类引用在 npm、子模块、CI 里散落多处，改名就得多维护一套映射。
2. **GitHub 的重定向不是契约**。旧地址会 301 到新名，但只要有人重新占用了旧名字，重定向立即失效，届时克隆会静默失败。
3. **对照上游成本变高**。保留原名，`git fetch upstream` 之后一眼就能比对；改名后每次读日志都要在脑子里翻译。

品牌识别交给 About 的 description、homepage 和 topics 就够了 —— 那三处才是在搜索和页面上真正被看到的地方，仓库名主要服务于工具链。

## 修改后的合规提醒

许可证不统一，得分开对待：

- **GPL-3.0**（`scratch-gui`、`scratch-blocks`、`scratch-paint`）—— 传染性最强。改了就必须以 GPL 公开完整源码。整个 StartEditor 因此按 GPL-3.0 分发。
- **MPL-2.0**（`scratch-vm`、`scratch-render`、`scratch-parser`）—— 文件级传染。你改过的那几个文件必须以 MPL 公开，但可以和 GPL 代码混在一个更大的作品里。
- **BSD-3-Clause**（`scratch-audio`）—— 宽松，保留版权声明即可。

实践上不用记这些条款，把 fork 挂成子模块就够了：改动天然在你的 GitHub 上，任何构建产物都能顺着子模块指针找回对应源码，义务自动履行。
