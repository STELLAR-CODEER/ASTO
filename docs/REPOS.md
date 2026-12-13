# 仓库布局与上游来源

StartEditor **只有一个仓库**。9 个 TurboWarp 组件全部以快照形式并入 `packages/`，克隆一次就拿到全部源码，不用 `--recurse-submodules`，也不用跨 10 个仓库提交。

```
StartEditor/                  ~129 MB / 4969 文件
├── package.json              # npm workspaces 根配置
├── builder/                  # StartEditor 构建器（Electron，本项目自有）
├── packages/                 # 上游源码快照
│   ├── scratch-gui           # 编辑器 UI
│   ├── scratch-vm            # 虚拟机（积木语义、运行时、扩展）
│   ├── scratch-blocks        # 积木渲染
│   ├── scratch-render        # 舞台 WebGL 渲染
│   ├── scratch-paint         # 造型编辑器
│   ├── scratch-audio         # 音频引擎
│   ├── scratch-parser        # 项目文件解析
│   ├── desktop               # 桌面外壳（Electron）
│   └── packager              # 项目打包器
├── docs/
├── assets/
└── scripts/                  # 构建 / 发布脚本（含 se-push.py）
```

## 一、各组件来源

| 目录 | 上游 | 分支 | 许可证 | 并入时的快照 |
| --- | --- | --- | --- | --- |
| `packages/scratch-gui` | https://github.com/TurboWarp/scratch-gui | `develop` | GPL-3.0 | `88288156` |
| `packages/scratch-vm` | https://github.com/TurboWarp/scratch-vm | `develop` | MPL-2.0 | `7f9ae940` |
| `packages/scratch-blocks` | https://github.com/TurboWarp/scratch-blocks | `develop` | GPL-3.0 | `4a31cfc7` |
| `packages/scratch-render` | https://github.com/TurboWarp/scratch-render | `develop` | MPL-2.0 | `3dc7ff92` |
| `packages/scratch-paint` | https://github.com/TurboWarp/scratch-paint | `develop` | GPL-3.0 | `c63382fd` |
| `packages/scratch-audio` | https://github.com/TurboWarp/scratch-audio | `develop` | BSD-3-Clause | `eda7a30d` |
| `packages/scratch-parser` | https://github.com/TurboWarp/scratch-parser | `master` | MPL-2.0 | `529d9af5` |
| `packages/desktop` | https://github.com/TurboWarp/desktop | `master` | GPL-3.0 | `07ee1f1f` |
| `packages/packager` | https://github.com/TurboWarp/packager | `master` | MPL-2.0 | `c5d3336d` |

每个目录下保留上游的 `LICENSE` 与 `README.md`，README 顶部加了一段 StartEditor 说明，正文是上游原文。

快照来自同一账号下的 9 个 fork（`stellar-3976500662/scratch-*`），fork 里保留了完整上游历史；本仓库只存代码快照，历史留在上游，避免一个仓库吃掉几百 MB 历史对象。

## 二、依赖接线

上游 `scratch-gui` / `packager` / `desktop` 用 `github:TurboWarp/xxx#develop` 这种写法拉兄弟仓库。并入单仓库后改成工作区依赖，装一次就能互相 link：

| 包 | 原来 | 现在 |
| --- | --- | --- |
| `scratch-gui` | `scratch-vm: github:TurboWarp/scratch-vm#develop` 等 5 个 | `*`（走 workspace） |
| `scratch-vm` | `scratch-parser: github:...` | `*` |
| `packager` | `scratch-vm` / `render` / `audio` 三个 github 依赖 | `*` |
| `desktop` | `scratch-gui: github:...` | `file:../scratch-gui` |

根目录 `package.json` 的 `workspaces` 列了 8 个包（`desktop` 是 Electron 应用，自己一套工具链，没有并进 workspace）：

```bash
npm install            # 根目录执行，link 6 个内核包
npm run build:blocks   # 先编译积木
npm run build:gui
npm start              # 起编辑器 playground
```

网络不通时的镜像设置：

```bash
npm config set registry https://registry.npmmirror.com
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
```

## 三、同步上游新版本

本机直连 github.com 通常被墙，用镜像拉 tarball 再覆盖是最省事的做法：

```bash
# 例：更新 scratch-vm
curl -L https://gh-proxy.com/https://github.com/TurboWarp/scratch-vm/archive/refs/heads/develop.tar.gz -o vm.tgz
tar -xzf vm.tgz
rsync -a --delete --exclude .git scratch-vm-develop/ packages/scratch-vm/
git add packages/scratch-vm && git commit -m "vendor(scratch-vm): 同步上游 develop $(date +%F)"
```

有能直连的环境时也可以直接：

```bash
git clone --depth 1 -b develop https://github.com/TurboWarp/scratch-vm.git /tmp/vm
rsync -a --delete --exclude .git /tmp/vm/ packages/scratch-vm/
```

覆盖后要检查 `packages/scratch-gui/package.json` 等文件里的 `github:TurboWarp/*` 依赖有没有被上游改回来——如果改回来了，重新替换成本地依赖。

## 四、发布（本机需要）

`github.com` 的 https 与 git 协议在本机被阻断，`api.github.com` 和 `ssh.github.com:443` 是通的。仓库内 `scripts/se-push.py` 用 GitHub API 完成推送/改名/About；也可以用 SSH over 443 正常 `git push`：

```bash
git remote set-url origin ssh://git@ssh.github.com:443/stellar-3976500662/StartEditor.git
git config core.sshCommand "ssh -p 443 -i ~/.ssh/se_deploy -o IdentitiesOnly=yes"
git push origin main
```

## 五、GPL 合规清单

分发任何构建产物前确认：

- [ ] `LICENSE` 保留完整 GPL-3.0 文本
- [ ] `NOTICE.md` 列明上游项目与版权归属
- [ ] 发布页标注构建所对应的源码 commit
- [ ] 附上本次构建的完整源码（可直接给本仓库对应 tag 的归档链接）
- [ ] README 中说明相对 TurboWarp 的改动范围
