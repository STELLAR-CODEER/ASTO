#!/usr/bin/env bash
# 给 turbowarp/ 下的全部 fork 统一加上 StartEditor 标识：
#   1. 在 README 顶部插入一段"这是 StartEditor 的分支"说明（保留上游原文不动）
#   2. 提交并推送
#   3. 设置仓库 About（描述、主页、topics）
#
# 用法（需要 GitHub 写权限，token 从 https://github.com/settings/tokens 生成，
# 勾选 repo 权限即可）：
#
#   GH_TOKEN=ghp_xxx ./scripts/brand-forks.sh
#
# 只想看会改什么、不实际提交推送：
#   DRY_RUN=1 ./scripts/brand-forks.sh
#
# 只加 README 不碰 About（没 token 时）：
#   ./scripts/brand-forks.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OWNER="${SE_OWNER:-stellar-3976500662}"
DRY="${DRY_RUN:-0}"

REPOS=(scratch-gui scratch-vm scratch-blocks scratch-render scratch-paint scratch-audio scratch-parser desktop packager)

declare -A LICENSE=(
  [scratch-gui]=GPL-3.0
  [scratch-vm]=MPL-2.0
  [scratch-blocks]=GPL-3.0
  [scratch-render]=MPL-2.0
  [scratch-paint]=GPL-3.0
  [scratch-audio]=BSD-3-Clause
  [scratch-parser]=MPL-2.0
  [desktop]=GPL-3.0
  [packager]=MPL-2.0
)

declare -A ROLE=(
  [scratch-gui]="the editor UI — menus, layout, theme"
  [scratch-vm]="the virtual machine — block semantics, runtime, extensions"
  [scratch-blocks]="the block renderer — block shapes and drawing"
  [scratch-render]="the stage renderer — WebGL sprites and effects"
  [scratch-paint]="the costume editor"
  [scratch-audio]="the audio engine"
  [scratch-parser]="the project file parser"
  [desktop]="the desktop shell"
  [packager]="the project packager"
)

declare -A ABOUT=(
  [scratch-gui]="StartEditor fork of TurboWarp scratch-gui — Scratch 3 editor UI"
  [scratch-vm]="StartEditor fork of TurboWarp scratch-vm — Scratch VM with JIT compiler"
  [scratch-blocks]="StartEditor fork of TurboWarp scratch-blocks — block renderer"
  [scratch-render]="StartEditor fork of TurboWarp scratch-render — WebGL stage renderer"
  [scratch-paint]="StartEditor fork of TurboWarp scratch-paint — costume editor"
  [scratch-audio]="StartEditor fork of TurboWarp scratch-audio — audio engine"
  [scratch-parser]="StartEditor fork of TurboWarp scratch-parser — sb2/sb3 parser"
  [desktop]="StartEditor fork of TurboWarp desktop — Electron desktop shell"
  [packager]="StartEditor fork of TurboWarp packager — project exporter"
)

HOMEPAGE="https://github.com/$OWNER/StartEditor"

banner() {
  local repo="$1"
  cat <<EOF
> **This repository is the StartEditor fork of TurboWarp's \`$repo\`.**
>
> StartEditor is a Scratch mod built on TurboWarp. This fork carries StartEditor's
> changes to ${ROLE[$repo]}.
>
> It is consumed by [\`StartEditor\`]($HOMEPAGE) as a git submodule.
>
> | | |
> | --- | --- |
> | Upstream | https://github.com/TurboWarp/$repo |
> | License | ${LICENSE[$repo]} (unchanged from upstream) |
> | Changes | on top of upstream, kept minimal and reviewable |
>
> Everything below is the upstream README, kept as-is.

---

EOF
}

echo "== StartEditor 分支标识 =="
echo "仓库根目录：$ROOT"
echo

for repo in "${REPOS[@]}"; do
  dir="$ROOT/turbowarp/$repo"
  if [ ! -d "$dir" ]; then
    echo "[跳过] $repo：目录不存在"
    continue
  fi
  readme="$dir/README.md"
  [ -f "$readme" ] || readme="$dir/readme.md"

  if [ ! -f "$readme" ]; then
    echo "[跳过] $repo：没有 README"
    continue
  fi

  if grep -q "is the StartEditor fork of TurboWarp" "$readme" 2>/dev/null; then
    echo "[已标记] $repo"
  else
    if [ "$DRY" = "1" ]; then
      echo "[将标记] $repo"
    else
      tmp="$(mktemp)"
      banner "$repo" > "$tmp"
      cat "$readme" >> "$tmp"
      mv "$tmp" "$readme"
      echo "[已标记] $repo"
    fi
  fi

  # 提交
  if [ "$DRY" != "1" ] && [ -n "$(git -C "$dir" status --porcelain 2>/dev/null)" ]; then
    git -C "$dir" add README.md >/dev/null 2>&1
    git -C "$dir" -c user.name="StartEditor Dev" -c user.email="starteditor@users.noreply.github.com" \
      commit -q -m "docs: 标注为 StartEditor 分支

本仓库是 StartEditor 对 TurboWarp/${repo} 的分支，改动集中在 StartEditor 所需的部分。
上游 README 原文保留在下方。" 2>&1 | tail -2
    echo "        已提交"
  fi
done

echo

# ---------------------------------------------------------------- About
if [ -z "${GH_TOKEN:-}" ]; then
  echo "未提供 GH_TOKEN，跳过 About 设置（描述 / 主页 / topics）。"
  echo "要设置的话：GH_TOKEN=<你的 token> ./scripts/brand-forks.sh"
else
  echo "== 设置仓库 About =="
  for repo in "${REPOS[@]}"; do
    [ -d "$ROOT/turbowarp/$repo" ] || continue
    body=$(python - "$repo" "${ABOUT[$repo]}" "$HOMEPAGE" <<'PY'
import json, sys
repo, desc, home = sys.argv[1], sys.argv[2], sys.argv[3]
topics = ['starteditor', 'scratch', 'scratch-mod', 'turbowarp', repo]
print(json.dumps({'description': desc, 'homepage': home, 'topics': topics}))
PY
)
    code=$(curl -s -o /tmp/se_about.json -w "%{http_code}" -X PATCH \
      -H "Authorization: Bearer $GH_TOKEN" \
      -H "Accept: application/vnd.github+json" \
      -H "X-GitHub-Api-Version: 2022-11-28" \
      -d "$body" \
      "https://api.github.com/repos/$OWNER/$repo")
    if [ "$code" = "200" ]; then
      echo "[About 已更新] $repo"
    else
      echo "[About 失败 $code] $repo: $(head -c 160 /tmp/se_about.json)"
    fi
  done
fi

echo

# ---------------------------------------------------------------- 推送
if [ "$DRY" = "1" ]; then
  echo "[dry-run] 未推送"
  exit 0
fi

if [ "${SE_NO_PUSH:-0}" = "1" ]; then
  echo "SE_NO_PUSH=1，跳过推送。本地改动已提交，之后可手动 git -C turbowarp/<repo> push origin HEAD"
  exit 0
fi

echo "== 推送分支 =="
for repo in "${REPOS[@]}"; do
  dir="$ROOT/turbowarp/$repo"
  [ -d "$dir" ] || continue
  branch=$(git -C "$dir" rev-parse --abbrev-ref HEAD 2>/dev/null)
  if git -C "$dir" log origin/"$branch"..HEAD --oneline 2>/dev/null | grep -q .; then
    echo -n "[推送] $repo ($branch) ... "
    # 有 token 时用 token 直推，免得再弹一次凭据窗口
    if [ -n "${GH_TOKEN:-}" ]; then
      if git -C "$dir" push -q "https://x-access-token:$GH_TOKEN@github.com/$OWNER/$repo.git" "HEAD:$branch" >/dev/null 2>&1; then
        echo "OK"
      else
        echo "失败（token 权限不足？）"
      fi
    else
      if git -C "$dir" push -q origin "$branch" >/dev/null 2>&1; then echo "OK"; else echo "失败（检查凭据）"; fi
    fi
  else
    echo "[无需推送] $repo"
  fi
done

echo
echo "完成。回到仓库根目录提交子模块指针："
echo "  git add turbowarp && git commit -m 'chore: 同步各 fork 的品牌标注'"
