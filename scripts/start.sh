#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_dir"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "需要安装 Node.js 18 或以上以及 npm。" >&2
  exit 1
fi

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
  echo "需要 Node.js 18 或以上，当前版本：$(node --version)" >&2
  exit 1
fi

if [[ ! -f node_modules/lucide/dist/umd/lucide.min.js ]]; then
  echo "项目依赖尚未安装，请先在 $project_dir 执行 npm install。" >&2
  exit 1
fi

exec npm start
