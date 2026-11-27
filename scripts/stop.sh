#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
target_port="${PORT:-3000}"
stopped=0

if [[ ! -d /proc/self ]]; then
  echo "此停止脚本需要 Linux /proc 文件系统。" >&2
  exit 1
fi

for proc_dir in /proc/[0-9]*; do
  pid="${proc_dir##*/}"
  [[ -r "$proc_dir/cmdline" && -r "$proc_dir/environ" ]] || continue
  process_dir="$(readlink "$proc_dir/cwd" 2>/dev/null)" || continue
  [[ "$process_dir" == "$project_dir" ]] || continue

  args=()
  mapfile -d '' -t args < "$proc_dir/cmdline" 2>/dev/null || continue
  [[ ${#args[@]} -eq 2 && "${args[0]##*/}" == node ]] || continue
  [[ "${args[1]}" == server.js || "${args[1]}" == "$project_dir/server.js" ]] || continue

  process_port=3000
  environment=()
  mapfile -d '' -t environment < "$proc_dir/environ" 2>/dev/null || continue
  for entry in "${environment[@]}"; do
    if [[ "$entry" == PORT=* ]]; then
      process_port="${entry#PORT=}"
      process_port="${process_port:-3000}"
      break
    fi
  done
  [[ "$process_port" == "$target_port" ]] || continue

  if kill -TERM "$pid" 2>/dev/null; then
    echo "已发送停止信号：PID $pid，端口 $target_port。"
    stopped=1
  fi
done

if [[ "$stopped" -eq 0 ]]; then
  echo "未找到端口 $target_port 上运行的 Calltree Notes 服务。"
fi
