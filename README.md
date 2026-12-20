# ASTO

> ASTO——心之所向.皆为星辰

A Scratch mod built on top of [TurboWarp](https://turbowarp.org). ASTO wraps the TurboWarp editor into a complete delivery pipeline: a desktop app, a single-file offline HTML build, a web-deployable package, and a GitHub-ready source archive — all produced by one dark-themed build tool.

English | [简体中文](README.zh-CN.md)

---

## Why another mod

TurboWarp is a great editor, but shipping it as a *product* is still a manual chore: you fork, you build, you zip, you forget the icons. ASTO adds the missing last mile.

| What you get | How |
| --- | --- |
| **Desktop installer** | Full editor packaged as an Electron app with a custom `starteditor://` protocol, NSIS installer, own icon |
| **Single-file HTML** | One `.html` file, double-click and the whole editor runs offline — every icon, sound and Blockly asset inlined as data URI |
| **Web deploy ZIP** | Drop-in static site, ready for any hosting |
| **Source archive ZIP** | Standard repository layout, `node_modules` and build output stripped |

All four are driven by **ASTO Builder** — a portable single-file `.exe` with a black UI, four product cards, a live progress bar and a log console.

![ASTO Builder](assets/builder.png)

## Features

- **Real editor, not a skin** — the upstream `scratch-gui` fork keeps every extension, custom block and TurboWarp runtime feature intact.
- **Genuinely offline single file** — the upstream build lazy-loads chunks and references `static/assets/*` at runtime, which breaks the moment the file leaves its folder. ASTO rewrites all 149 asset references into data URIs and injects a runtime patch for Blockly's 138 `blocks-media` assets.
- **Desktop shell done right** — a fixed-host custom protocol, GPU-fallback switches for virtual machines and cloud desktops, and an icon applied everywhere from `.exe` to favicon.
- **Reproducible builds** — npm through a mirror, GitHub dependencies through a proxy, automatic dependency install on first run.

## Repository layout

Everything ships in **one repository**: the TurboWarp components are vendored under `packages/`, no submodules, one `git clone`.

```
ASTO/                  ~129 MB / 4969 files
├── package.json              # npm workspaces root
├── builder/                  # ASTO Builder (Electron app)
│   ├── main.js               # build orchestration + the four product pipelines
│   ├── preload.js            # contextBridge API
│   └── renderer/             # black-theme UI
├── launcher/                 # ASTO Launcher (preview editor from current source)
│   ├── main.js               # launcher main process
│   ├── preview.js            # fingerprint cache + incremental build + local server
│   ├── netease-api.js        # NetEase Cloud Music proxy
│   └── renderer/             # launcher UI
├── packages/                 # upstream source snapshots
│   ├── scratch-gui           # editor UI            (GPL-3.0)
│   ├── scratch-vm            # VM / runtime        (MPL-2.0)
│   ├── scratch-blocks        # block renderer      (GPL-3.0)
│   ├── scratch-render        # WebGL stage         (MPL-2.0)
│   ├── scratch-paint         # costume editor      (GPL-3.0)
│   ├── scratch-audio         # audio engine        (BSD-3-Clause)
│   ├── scratch-parser        # project parser      (MPL-2.0)
│   ├── desktop               # desktop shell       (GPL-3.0)
│   └── packager              # project packager    (MPL-2.0)
├── docs/
│   ├── BUILD.md              # how to build the builder and the products
│   └── REPOS.md              # where the vendored code comes from
├── assets/                   # icon, screenshots
└── scripts/                  # helper build / publish scripts
```

The cross-package dependencies that upstream declares as `github:TurboWarp/scratch-vm#develop` are wired to the workspace here, so the six kernel packages link to each other locally instead of being fetched from GitHub.

See [docs/REPOS.md](docs/REPOS.md) for the per-package provenance table and upstream sync steps.

## Quick start

```bash
git clone https://github.com/stellar-3976500662/ASTO.git
cd ASTO
npm install          # links the 6 kernel packages via workspaces

cd builder
npm install
npm start            # launch the builder in dev mode
```

To produce a portable builder executable:

```bash
npm run dist          # -> dist/ASTOBuilder.exe
```

Headless / scripted bulk build:

```bash
SE_HEADLESS_OUT="./out" SE_PRODUCTS="source,web,html,desktop" ./ASTOBuilder.exe
```

More in [docs/BUILD.md](docs/BUILD.md).

## Requirements

- Node.js 18+ (22 recommended)
- Windows 10/11 x64 for the desktop product
- ~4 GB free disk for a full build (`node_modules`, Electron, installer staging)

## License

ASTO is licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE). It is a derivative work of TurboWarp and Scratch, so the GPL applies to the whole. If you distribute a build, you must also make the corresponding source available.

Third-party components and their licenses are listed in [NOTICE.md](NOTICE.md).

## Credits

- [TurboWarp](https://github.com/TurboWarp) — the editor, desktop shell and packager this project is built on
- [Scratch](https://github.com/scratchfoundation/scratch-gui) by the Scratch Foundation — the original editor
- [Blockly](https://github.com/google/blockly) — the block engine

ASTO is an independent community project. It is not affiliated with, endorsed by, or supported by the Scratch Foundation or the TurboWarp maintainers.
