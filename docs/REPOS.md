# 上游仓库与子模块布局

StartEditor 不复制上游源码。三个 TurboWarp 仓库各自 fork 一份，再以 **git submodule** 的形式挂进本仓库的 `turbowarp/` 目录。

```
StartEditor/
├── builder/            # 本仓库自有代码
├── turbowarp/          # 三个子模块
│   ├── scratch-gui     # -> stellar-3976500662/scratch-gui
│   ├── desktop         # -> stellar-3976500662/desktop
│   └── packager        # -> stellar-3976500662/packager
└── .gitmodules
```

## 一、先 fork

在浏览器打开，各点一次 Fork：

| 上游 | Fork 页面 |
| --- | --- |
| 编辑器 | https://github.com/TurboWarp/scratch-gui/fork |
| 桌面外壳 | https://github.com/TurboWarp/desktop/fork |
| 打包器 | https://github.com/TurboWarp/packager/fork |

下面的命令已按账号 `stellar-3976500662` 填好，换账号时全局替换即可。

## 二、挂子模块

在 `StartEditor/` 根目录执行：

```bash
git submodule add https://github.com/stellar-3976500662/scratch-gui.git turbowarp/scratch-gui
git submodule add https://github.com/stellar-3976500662/desktop.git    turbowarp/desktop
git submodule add https://github.com/stellar-3976500662/packager.git   turbowarp/packager

git add .gitmodules turbowarp
git commit -m "chore: 挂载上游 TurboWarp fork 作为子模块"
```

生成的 `.gitmodules` 大致如下：

```ini
[submodule "turbowarp/scratch-gui"]
	path = turbowarp/scratch-gui
	url = https://github.com/stellar-3976500662/scratch-gui.git
[submodule "turbowarp/desktop"]
	path = turbowarp/desktop
	url = https://github.com/stellar-3976500662/desktop.git
[submodule "turbowarp/packager"]
	path = turbowarp/packager
	url = https://github.com/stellar-3976500662/packager.git
```

## 三、日常同步上游

只跟主线、不带本地改动：

```bash
cd turbowarp/scratch-gui
git fetch upstream          # 需先配置 upstream remote
git checkout develop        # TurboWarp 的主开发分支
git merge --ff-only upstream/develop
```

首次需要补 upstream 远端：

```bash
git remote add upstream https://github.com/TurboWarp/scratch-gui.git
```

同步完成后回到仓库根目录，提交子模块指针更新：

```bash
cd ../..
git add turbowarp
git commit -m "chore: 同步上游 scratch-gui"
```

## 四、为什么用子模块而不是直接把源码塞进来

- **血缘清晰**：每个 fork 保留完整上游历史，谁是原始作者一目了然，审计与合规成本低。
- **体积可控**：三个仓库合计数万文件，塞进一个仓库会让每次提交都变成几十万行 diff。
- **构建器只关心产物**：构建逻辑全在 `builder/`，不依赖上游内部结构，上游更新不会污染自有代码。

代价是克隆时需要 `--recurse-submodules`，以及每次同步上游要手动提交指针 —— 值得。

## 五、GPL 合规清单

分发任何构建产物前确认：

- [ ] `LICENSE` 保留完整 GPL-3.0 文本
- [ ] `NOTICE.md` 列明上游项目与版权归属
- [ ] 发布页标注构建所对应的源码 commit
- [ ] 附上本次构建的完整源码（可直接给本仓库对应 tag 的归档链接）
- [ ] README 中说明相对 TurboWarp 的改动范围
