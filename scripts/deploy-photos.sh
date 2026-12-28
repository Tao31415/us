#!/bin/sh
# 照片/音频产物专用快速部署：
# - 只允许产物相关路径有变更：public/media/**、public/audio/**、src/media/covers/**、
#   src/data/site.json、src/data/albums.json、src/data/media-manifest.json、src/data/audio-manifest.json
# - 发现其它变更（代码/样式/脚本等）立即中止，需要先单独提交
# - 必须在 main 分支，提交后 push 触发 GitHub Actions 构建部署
set -eu

MSG="${1:-photos: update photos $(date +%Y-%m-%d)}"

branch="$(git rev-parse --abbrev-ref HEAD)"
if [ "$branch" != "main" ]; then
  echo "deploy: 当前分支是 $branch，请在 main 分支执行" >&2
  exit 1
fi

# core.quotePath=false：中文/日文等非 ASCII 文件名原样输出，不转成 "\350\250\200" 转义
changed="$(git -c core.quotePath=false status --porcelain -uall | cut -c4- | sed 's/^.* -> //')"
if [ -z "$changed" ]; then
  echo "deploy: 没有需要提交的照片变更"
  exit 0
fi

outside="$(printf '%s\n' "$changed" | grep -Ev '^(public/media/|public/audio/|src/media/covers/|src/data/(site|albums|media-manifest|audio-manifest)\.json$)' || true)"
if [ -n "$outside" ]; then
  echo "deploy: 检测到照片/音频产物以外的变更，快速部署已中止：" >&2
  printf '%s\n' "$outside" | sed 's/^/  - /' >&2
  echo "请先单独提交这些变更，再执行 make deploy。" >&2
  exit 1
fi

for path in public/media public/audio src/media/covers src/data/site.json src/data/albums.json src/data/media-manifest.json src/data/audio-manifest.json; do
  # 只 add 存在或已被跟踪的路径：不存在的路径会让 git add 报错中止整个部署
  if [ -e "$path" ] || [ -n "$(git ls-files -- "$path")" ]; then
    git add -A -- "$path"
  fi
done

if git diff --cached --quiet; then
  echo "deploy: 没有已暂存的照片变更"
  exit 0
fi

git commit -m "$MSG"
git push origin main
