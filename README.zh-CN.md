# ASTO

> ASTO——心之所向.皆为星辰

基于 [TurboWarp](https://turbowarp.org) 的 Scratch 改版编辑器。ASTO 把 TurboWarp 编辑器封装成一条完整的交付流水线：桌面安装包、离线可用的单文件 HTML、可直接上传的网页部署包、符合 GitHub 规范的源码归档 —— 全部由一个黑色界面的构建器一键产出。

[English](README.md) | 简体中文

---

## 为什么不直接用 TurboWarp

TurboWarp 是个很好的编辑器，但想把它变成一个**能交付的产品**，中间全是手工活：fork、编译、打包、压缩，最后还忘了图标。ASTO 补的就是这最后一公里。

| 产物 | 做法 |
| --- | --- |
| **桌面安装包** | 完整编辑器 + Electron 外壳，自定义 `starteditor://` 协议、NSIS 安装程序、独立图标 |
| **单文件 HTML** | 一个 `.html` 文件，双击即开，完全离线 —— 所有图标、音效、Blockly 资源内联为 data URI |
| **网页部署包** | 解压即用的静态站点，扔到任何主机都能跑 |
| **源码归档包** | 标准仓库结构，`node_modules` 与编译产物全部剔除 |

四种产物都由 **ASTO 构建器**驱动 —— 单文件便携 `.exe`，黑底界面、四张产物卡、实时进度条与日志窗口。

![ASTO 构建器](assets/builder.png)

## 特点

- **是真的编辑器，不是换皮** —— 上游 `scratch-gui` 的 fork 保留了全部扩展、自定义积木与 TurboWarp 运行时特性。
- **单文件是真的单** —— 上游构建会懒加载分块，并在运行时按相对路径取 `static/assets/*`，文件一旦离开原目录就裂图。ASTO 把 149 处资源引用改写成 data URI，并为 Blockly 的 138 个 `blocks-media` 资源注入运行时补丁。
- **桌面壳做得扎实** —— 固定 host 的自定义协议、为虚拟机和云桌面准备的显卡降级开关，图标从 `.exe` 一路覆盖到 favicon。
- **构建可复现** —— npm 走镜像、GitHub 依赖走代理、首次运行自动补依赖。

## 仓库结构

```
ASTO/
├── builder/              # ASTO 构建器（Electron 应用）
│   ├── main.js           # 构建编排 + 四条产物流水线
│   ├── preload.js        # contextBridge 接口
│   └── renderer/         # 黑色界面
├── launcher/             # ASTO 启动器（预览当前源码编译出的编辑器）
│   ├── main.js           # 启动器主进程
│   ├── preview.js        # 指纹缓存 + 增量编译 + 本地静态服务
│   ├── netease-api.js    # 网易云音源代理
│   └── renderer/         # 启动器界面
├── docs/
│   ├── BUILD.md          # 如何构建构建器与各产物
│   └── REPOS.md          # 各组件来源与上游同步
├── assets/               # 图标、截图
└── scripts/              # 辅助构建脚本
```

全部源码都在**同一个仓库**里：9 个 TurboWarp 组件以快照形式放在 `packages/` 下，没有子模块，一次 `git clone` 就够。

```
packages/
├── scratch-gui      # 编辑器 UI（GPL-3.0）
├── scratch-vm       # 虚拟机（MPL-2.0）
├── scratch-blocks   # 积木渲染（GPL-3.0）
├── scratch-render   # 舞台渲染（MPL-2.0）
├── scratch-paint    # 造型编辑器（GPL-3.0）
├── scratch-audio    # 音频引擎（BSD-3-Clause）
├── scratch-parser   # 项目解析（MPL-2.0）
├── desktop          # 桌面外壳（GPL-3.0）
└── packager         # 项目打包器（MPL-2.0）
```

具体命令见 [docs/REPOS.md](docs/REPOS.md)。

## 快速开始

```bash
git clone https://github.com/stellar-3976500662/ASTO.git
cd ASTO/builder
npm install
npm start            # 开发模式启动构建器
```

打包成便携 exe：

```bash
npm run dist          # -> dist/ASTOBuilder.exe
```

无界面批量构建：

```bash
SE_HEADLESS_OUT="./out" SE_PRODUCTS="source,web,html,desktop" ./ASTOBuilder.exe
```

更多细节见 [docs/BUILD.md](docs/BUILD.md)。

## 环境要求

- Node.js 18+（推荐 22）
- 桌面产物需要 Windows 10/11 x64
- 完整构建约需 4 GB 空闲磁盘（`node_modules`、Electron、安装包暂存）

## 许可证

ASTO 采用 **GNU General Public License v3.0**，见 [LICENSE](LICENSE)。它派生自 TurboWarp 与 Scratch，因此整个项目适用 GPL。对外分发构建产物时，必须同时提供对应源码。

第三方组件及其许可证见 [NOTICE.md](NOTICE.md)。

## 致谢

- [TurboWarp](https://github.com/TurboWarp) —— 本项目所依赖的编辑器、桌面外壳与打包器
- [Scratch](https://github.com/scratchfoundation/scratch-gui)（Scratch Foundation）—— 原始编辑器
- [Blockly](https://github.com/google/blockly) —— 积木引擎

ASTO 是独立的社区项目，与 Scratch Foundation 及 TurboWarp 维护者无隶属关系，也未获其背书。
