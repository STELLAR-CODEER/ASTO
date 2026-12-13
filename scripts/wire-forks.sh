#!/usr/bin/env bash
# 把 scratch-gui 的内核依赖指向自己的 fork（remote）或本地子模块目录（file）。
#
#   ./scripts/wire-forks.sh remote   # 依赖指向 github:<owner>/<repo>#<ref>，用于发布
#   ./scripts/wire-forks.sh file     # 依赖指向 file:../<repo>，用于开发
#   DRY_RUN=1 ./scripts/wire-forks.sh remote   # 只打印，不写入
#
# 环境变量：
#   SE_OWNER   你的 GitHub 用户名（默认 stellar-3976500662）
set -euo pipefail

MODE="${1:-remote}"
OWNER="${SE_OWNER:-stellar-3976500662}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/turbowarp/scratch-gui"

case "$MODE" in
  remote|file) ;;
  *) echo "用法：$0 {remote|file}" >&2; exit 1 ;;
esac

[ -f "$SRC/package.json" ] || { echo "找不到 $SRC/package.json" >&2; exit 1; }

if [ "$MODE" = "file" ]; then
  for r in scratch-vm scratch-render scratch-blocks scratch-paint scratch-audio scratch-parser; do
    [ -d "$ROOT/turbowarp/$r" ] || echo "⚠ 缺少 turbowarp/$r，file 模式下会装不上" >&2
  done
fi

MODE="$MODE" OWNER="$OWNER" SRC="$SRC" ROOT="$ROOT" DRY_RUN="${DRY_RUN:-0}" python - <<'PY'
import json, os, sys, pathlib

REPOS = ['scratch-vm', 'scratch-render', 'scratch-blocks',
         'scratch-paint', 'scratch-audio', 'scratch-parser']

mode = os.environ['MODE']
owner = os.environ['OWNER']
src = pathlib.Path(os.environ['SRC'])
root = pathlib.Path(os.environ['ROOT'])
dry = os.environ.get('DRY_RUN') == '1'

targets = [src / 'package.json']
vm_pkg = root / 'turbowarp' / 'scratch-vm' / 'package.json'
if vm_pkg.exists():
    targets.append(vm_pkg)

changed_total = 0

def ref_of(value: str) -> str:
    """从 github:TurboWarp/scratch-vm#develop 里取出 #develop"""
    return value[value.index('#'):] if '#' in value else ''

for pkg_path in targets:
    data = json.loads(pkg_path.read_text(encoding='utf-8'))
    changed = []
    for section in ('dependencies', 'devDependencies'):
        deps = data.get(section) or {}
        for name in REPOS:
            if name not in deps:
                continue
            old = str(deps[name])
            if mode == 'remote':
                new = f'github:{owner}/{name}{ref_of(old) or "#develop"}'
            else:
                new = f'file:../{name}'
            if new != old:
                deps[name] = new
                changed.append((section, name, old, new))
    if changed:
        print(f'\n{pkg_path.relative_to(root)}')
        for section, name, old, new in changed:
            print(f'  [{section}] {name}\n      - {old}\n      + {new}')
        if not dry:
            pkg_path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
        changed_total += len(changed)
    else:
        print(f'\n{pkg_path.relative_to(root)}: 无需改动')

print()
if dry:
    print(f'[dry-run] 共 {changed_total} 处待改，未写入')
else:
    print(f'共修改 {changed_total} 处依赖（模式：{mode}）')
    print('下一步：cd turbowarp/scratch-gui && rm -rf node_modules/.package-lock.json && npm install')
PY
