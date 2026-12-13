#!/usr/bin/env python3
"""StartEditor 发布助手。

本机无法直连 github.com（https 与 git 协议都被阻断），但 api.github.com 可用。
本脚本用 GitHub Git Data API 代替 `git push`，并顺带处理仓库改名、About、建仓。

子命令
  push   <owner/repo> <本地目录> [--branch B]     把本地提交原样推到远端（保留历史）
  rename <owner/repo> <新名字>
  meta   <owner/repo> --description D --homepage H --topics a,b,c
  create <owner/repo> --description D --homepage H [--private]

token 从环境变量 GH_TOKEN / GITHUB_TOKEN 读取，也可用 `--token-from-git-credential`
从 Windows 凭据管理器里已保存的 github.com 凭据读出。
"""

import argparse
import base64
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

API = "https://api.github.com"
TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""


# ---------------------------------------------------------------- HTTP
def api(method, path, payload=None, ok=(200, 201, 204)):
    url = path if path.startswith("http") else API + path
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "StartEditor-publish")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            body = resp.read()
            return resp.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(raw)
        except ValueError:
            parsed = {"raw": raw}
        parsed.setdefault("status", exc.code)
        return exc.code, parsed
    except urllib.error.URLError as exc:
        return 0, {"raw": "network error: %s" % exc.reason}


# ---------------------------------------------------------------- git
def git(repo_dir, *args, binary=False):
    proc = subprocess.run(["git", "-C", repo_dir, *args], capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError("git %s 失败: %s" % (" ".join(args), proc.stderr.decode("utf-8", "replace").strip()))
    return proc.stdout if binary else proc.stdout.decode("utf-8", "replace").strip()


def ls_tree(repo_dir, rev):
    """返回 [(mode, type, sha, path)]，递归。"""
    raw = git(repo_dir, "ls-tree", "-r", "-z", rev, binary=True)
    out = []
    for chunk in raw.split(b"\0"):
        if not chunk:
            continue
        meta, path = chunk.split(b"\t", 1)
        mode, otype, sha = meta.decode().split()
        out.append((mode, otype, sha, path.decode("utf-8", "replace")))
    return out


def commit_meta(repo_dir, rev):
    fmt = "%an%n%ae%n%s%n%b"
    parts = git(repo_dir, "log", "-1", "--format=" + fmt, rev).split("\n")
    name, email, subject = parts[0], parts[1], parts[2]
    body = "\n".join(parts[3:]).strip()
    message = subject + ("\n\n" + body if body else "")
    ident = {"name": name, "email": email}
    return message, ident


# ---------------------------------------------------------------- push
def make_blob(repo_dir, sha, owner, repo, blob_cache):
    if sha in blob_cache:
        return blob_cache[sha]
    content = git(repo_dir, "cat-file", "blob", sha, binary=True)
    code, res = api(
        "POST",
        "/repos/%s/%s/git/blobs" % (owner, repo),
        {"content": base64.b64encode(content).decode("ascii"), "encoding": "base64"},
    )
    if code not in (200, 201):
        raise RuntimeError("建 blob 失败 %s: %s" % (sha[:8], res))
    blob_cache[sha] = res["sha"]
    return res["sha"]


def build_tree(repo_dir, rev, parent, owner, repo, base_tree, blob_cache):
    """base_tree 为空时构建完整树（根提交）；否则只提交 rev 相对 parent 的差异。"""
    changed = []
    if base_tree is None:
        for mode, otype, sha, path in ls_tree(repo_dir, rev):
            if otype == "blob":
                changed.append({"path": path, "mode": "100755" if mode == "100755" else "100644",
                                "type": "blob", "sha": make_blob(repo_dir, sha, owner, repo, blob_cache)})
            elif otype == "commit":
                changed.append({"path": path, "mode": "160000", "type": "commit", "sha": sha})
        payload = {"tree": changed}
    else:
        index = {e[3]: e for e in ls_tree(repo_dir, rev)}
        raw = git(repo_dir, "diff-tree", "-r", "-z", "--no-commit-id", "--name-status", parent, rev, binary=True)
        parts = [p for p in raw.split(b"\0") if p]
        i = 0
        while i < len(parts):
            status = parts[i].decode()
            if status[:1] in ("R", "C"):
                old, new = parts[i + 1].decode(), parts[i + 2].decode()
                i += 3
                changed.append({"path": old, "mode": "100644", "type": "blob", "sha": None})
                target = new
            else:
                target = parts[i + 1].decode()
                i += 2
            if status[:1] == "D":
                changed.append({"path": target, "mode": "100644", "type": "blob", "sha": None})
                continue
            mode, otype, sha, _ = index[target]
            if otype == "commit":
                changed.append({"path": target, "mode": "160000", "type": "commit", "sha": sha})
            else:
                changed.append({"path": target, "mode": "100755" if mode == "100755" else "100644",
                                "type": "blob", "sha": make_blob(repo_dir, sha, owner, repo, blob_cache)})
        payload = {"base_tree": base_tree, "tree": changed}
    code, res = api("POST", "/repos/%s/%s/git/trees" % (owner, repo), payload)
    if code not in (200, 201):
        raise RuntimeError("建 tree 失败: %s" % res)
    return res["sha"]


def cmd_push(args):
    owner, repo = args.spec.split("/")
    repo_dir = os.path.abspath(args.dir)
    branch = args.branch or git(repo_dir, "rev-parse", "--abbrev-ref", "HEAD")
    local_head = git(repo_dir, "rev-parse", "HEAD")

    code, res = api("GET", "/repos/%s/%s/git/ref/heads/%s" % (owner, repo, branch))
    if code == 200:
        remote_head = res["object"]["sha"]
    elif code == 404:
        remote_head = None
    else:
        raise RuntimeError("读取远端分支失败: %s" % res)

    if remote_head == local_head:
        print("  已是最新，无需推送")
        return 0
    if remote_head:
        anc = subprocess.run(["git", "-C", repo_dir, "merge-base", "--is-ancestor", remote_head, local_head])
        if anc.returncode != 0:
            raise RuntimeError("远端有本地没有的提交，先同步再推（远端 %s）" % remote_head[:8])
        revs = git(repo_dir, "rev-list", "--reverse", "--topo-order", "%s..%s" % (remote_head, local_head)).split()
    else:
        revs = git(repo_dir, "rev-list", "--reverse", "--topo-order", local_head).split()

    print("  待推送 %d 个提交（%s）" % (len(revs), branch))
    blob_cache = {}
    parent = remote_head
    head_sha = remote_head
    base_tree = None
    if remote_head:
        code, res = api("GET", "/repos/%s/%s/git/commits/%s" % (owner, repo, remote_head))
        if code != 200:
            raise RuntimeError("读取远端提交失败: %s" % res)
        base_tree = res["tree"]["sha"]
    for rev in revs:
        message, ident = commit_meta(repo_dir, rev)
        prev = git(repo_dir, "rev-parse", "%s^" % rev) if parent else None
        tree_sha = build_tree(repo_dir, rev, prev, owner, repo, base_tree, blob_cache)
        payload = {"message": message, "tree": tree_sha, "author": ident, "committer": ident}
        if parent:
            payload["parents"] = [parent]
        code, res = api("POST", "/repos/%s/%s/git/commits" % (owner, repo), payload)
        if code not in (200, 201):
            raise RuntimeError("建提交失败 %s: %s" % (rev[:8], res))
        head_sha = res["sha"]
        base_tree = tree_sha
        print("    %s -> %s  %s" % (rev[:8], head_sha[:8], message.splitlines()[0][:60]))
        parent = head_sha

    if remote_head:
        code, res = api("PATCH", "/repos/%s/%s/git/refs/heads/%s" % (owner, repo, branch),
                        {"sha": head_sha, "force": False})
        if code not in (200, 201):
            raise RuntimeError("更新分支失败: %s" % res)
    else:
        code, res = api("POST", "/repos/%s/%s/git/refs" % (owner, repo),
                        {"ref": "refs/heads/%s" % branch, "sha": head_sha})
        if code not in (200, 201):
            raise RuntimeError("创建分支失败: %s" % res)
    print("  %s 分支 %s 现在指向 %s" % (repo, branch, head_sha[:8]))
    return 0


# ---------------------------------------------------------------- 改名 / About / 建仓
def cmd_rename(args):
    owner, repo = args.spec.split("/")
    code, res = api("PATCH", "/repos/%s/%s" % (owner, repo), {"name": args.new_name})
    if code != 200:
        print("  改名失败 %s: %s" % (code, res))
        return 1
    print("  %s -> %s" % (repo, res["name"]))
    return 0


def cmd_meta(args):
    owner, repo = args.spec.split("/")
    payload = {}
    if args.description:
        payload["description"] = args.description
    if args.homepage:
        payload["homepage"] = args.homepage
    if args.topics:
        payload["topics"] = [t.strip() for t in args.topics.split(",") if t.strip()]
    code, res = api("PATCH", "/repos/%s/%s" % (owner, repo), payload)
    if code != 200:
        print("  About 设置失败 %s: %s" % (code, res))
        return 1
    print("  About: %s | topics=%s" % ((res.get("description") or "")[:60], ",".join(res.get("topics") or [])))
    return 0


def cmd_create(args):
    owner, repo = args.spec.split("/")
    payload = {
        "name": repo,
        "description": args.description or "",
        "homepage": args.homepage or "",
        "private": bool(args.private),
        "has_issues": True,
        "has_wiki": False,
        "has_projects": False,
        "auto_init": False,
    }
    code, res = api("POST", "/user/repos", payload)
    if code == 422:  # already exists
        code2, res2 = api("GET", "/repos/%s/%s" % (owner, repo))
        if code2 == 200:
            print("  仓库已存在，跳过创建")
            return 0
    if code not in (200, 201):
        print("  建仓失败 %s: %s" % (code, res))
        return 1
    print("  已创建 https://github.com/%s" % res["full_name"])
    return 0


# ---------------------------------------------------------------- main
def token_from_git_credential():
    proc = subprocess.run(
        ["git", "credential", "fill"],
        input=b"protocol=https\nhost=github.com\n\n",
        capture_output=True,
        env=dict(os.environ, GIT_TERMINAL_PROMPT="0"),
    )
    for line in proc.stdout.decode("utf-8", "replace").splitlines():
        if line.startswith("password="):
            return line[len("password="):].strip()
    return ""


def main(argv):
    global TOKEN
    parser = argparse.ArgumentParser(description="通过 api.github.com 发布 StartEditor 仓库")
    parser.add_argument("--token-from-git-credential", action="store_true")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("push")
    p.add_argument("spec")
    p.add_argument("dir")
    p.add_argument("--branch")
    p.set_defaults(func=cmd_push)

    p = sub.add_parser("rename")
    p.add_argument("spec")
    p.add_argument("new_name")
    p.set_defaults(func=cmd_rename)

    p = sub.add_parser("meta")
    p.add_argument("spec")
    p.add_argument("--description")
    p.add_argument("--homepage")
    p.add_argument("--topics")
    p.set_defaults(func=cmd_meta)

    p = sub.add_parser("create")
    p.add_argument("spec")
    p.add_argument("--description")
    p.add_argument("--homepage")
    p.add_argument("--private", action="store_true")
    p.set_defaults(func=cmd_create)

    args = parser.parse_args(argv)
    if args.token_from_git_credential or not TOKEN:
        TOKEN = token_from_git_credential()
    if not TOKEN:
        print("没有可用 token（GH_TOKEN 或 git credential）")
        return 2
    try:
        return args.func(args)
    except RuntimeError as exc:
        print("  [错误] %s" % exc)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
