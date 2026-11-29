#!/usr/bin/env bash
# 小猪家庭版 · 无 Docker 进程级冒烟
# 按 compose.yaml 的同一拓扑用本机进程拉起全部服务（端口/环境/数据目录与 compose 对齐），
# 经 dev-gateway.mjs（与 gateway/nginx.conf 同一张路由表）跑一遍 HTTP 检查。
# 正式部署请用 docker compose；本脚本只用于没有 Docker 的环境里验证行为。
#
# 用法：
#   ./dev-run.sh            启动全部服务并跑冒烟（数据在 ./data-dev，已存在则复用）
#   ./dev-run.sh --fresh    先清掉 ./data-dev 再启动（模拟首次安装）
#   ./dev-run.sh --stop     停掉本脚本拉起的全部服务
set -euo pipefail
cd "$(dirname "$0")"
FAMILY="$PWD"
DATA="${PIG_DATA_DIR:-$FAMILY/data-dev}"
GW_PORT="${PIG_PORT:-8680}"
mkdir -p "$DATA/pids" "$DATA/logs" "$DATA/catalog"

stop_all() {
  for pidfile in "$DATA"/pids/*.pid; do
    [ -e "$pidfile" ] || continue
    local pid
    pid=$(cat "$pidfile")
    kill "$pid" 2>/dev/null || true
    rm -f "$pidfile"
  done
  # 兜底按端口清扫：pid 记录偶尔会错位（包装 shell 与 node 进程不是同一个），端口才是准的。
  for port in 8787 9527 18790 18791 8080 3000 "$GW_PORT"; do
    local pids
    pids=$(ss -tlnp 2>/dev/null | grep ":$port " | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u || true)
    for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  done
  echo "已停止全部 dev 服务"
}

if [ "${1:-}" = "--stop" ]; then
  stop_all
  exit 0
fi
if [ "${1:-}" = "--fresh" ]; then
  stop_all
  rm -rf "$DATA"
  mkdir -p "$DATA/pids" "$DATA/logs" "$DATA/catalog"
fi

# 服务间令牌：首次生成后固定保存在数据目录，重启不换（与 compose 的 .env 同义）。
if [ ! -f "$DATA/.tokens" ]; then
  gen() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
  cat > "$DATA/.tokens" <<EOF
TING_ACCESS_TOKEN=$(gen)
KAN_ACCESS_TOKEN=$(gen)
READ_ACCESS_TOKEN=$(gen)
HAPPY_SECRET=$(gen)$(gen)
EOF
  chmod 600 "$DATA/.tokens"
fi
# shellcheck disable=SC1091
. "$DATA/.tokens"
export TING_ACCESS_TOKEN KAN_ACCESS_TOKEN READ_ACCESS_TOKEN HAPPY_SECRET
export PIG_SSO_ENABLED=1 PIG_COOKIE_SECURE=0
export HAPPY_ORIGIN="http://127.0.0.1:$GW_PORT" KAN_URL="http://127.0.0.1:$GW_PORT" TING_URL="http://127.0.0.1:$GW_PORT"

start() {
  local name="$1" dir="$2"
  shift 2
  if [ -f "$DATA/pids/$name.pid" ] && kill -0 "$(cat "$DATA/pids/$name.pid")" 2>/dev/null; then
    echo "$name 已在运行"
    return
  fi
  # exec 让子 shell 直接变成服务进程本身，$! 就是服务进程 pid，--stop 才杀得准。
  (cd "$dir" && exec env "$@" > "$DATA/logs/$name.log" 2>&1) & echo $! > "$DATA/pids/$name.pid"
  echo "$name 已启动 (pid $(cat "$DATA/pids/$name.pid"))"
}

wait_http() {
  local name="$1" url="$2" tries="${3:-60}"
  for _ in $(seq 1 "$tries"); do
    if curl -s -o /dev/null --max-time 2 "$url"; then
      echo "$name 就绪"
      return 0
    fi
    sleep 1
  done
  echo "$name 未能就绪，日志末尾：" >&2
  tail -5 "$DATA/logs/$name.log" >&2 || true
  return 1
}

start accounts accounts \
  HAPPY_MODE=live HAPPY_PORT=8787 HAPPY_DATABASE="$DATA/accounts.sqlite" \
  MUSIC_HEALTH_URL=http://127.0.0.1:18790/health TV_HEALTH_URL=http://127.0.0.1:3000/api/server-config \
  READER_HEALTH_URL=http://127.0.0.1:18791/health READER_ENGINE_HEALTH_URL=http://127.0.0.1:8080/api/stats \
  node server.mjs
start music-native music-native PORT=9527 BIND_IP=127.0.0.1 DATA_PATH="$DATA/music-native" node index.js
start music music \
  MUSIC_PREVIEW_PORT=18790 MUSIC_LIBRARY_DB="$DATA/music.sqlite" MUSIC_SOURCE_CONFIG="$DATA/music-sources.json" \
  LEGACY_MUSIC_ORIGIN=http://127.0.0.1:9527 HAPPY_INTERNAL_URL=http://127.0.0.1:8787 \
  node server.mjs
start reader-engine reader-engine SHUHAI_HOST=127.0.0.1 SHUHAI_PORT=8080 SHUHAI_DB="$DATA/shuhai.db" node src/server.mjs
start reader reader \
  READ_PORT=18791 READ_DB="$DATA/reader.sqlite" READ_COOKIE_SECURE=0 READ_ENGINE=http://127.0.0.1:8080 \
  HAPPY_INTERNAL_URL=http://127.0.0.1:8787 \
  node server.mjs
start tv tv \
  HOSTNAME=127.0.0.1 PORT=3000 NODE_ENV=production NEXT_PUBLIC_STORAGE_TYPE=d1 SQLITE_DB_PATH="$DATA/tv.sqlite" \
  HOME_CACHE_FILE="$DATA/catalog/home-cache.json" OFFLINE_DOWNLOAD_DIR="$DATA/downloads" MEDIA_STATE="$DATA/catalog" \
  HAPPY_INTERNAL_URL=http://127.0.0.1:8787 MUSIC_INTERNAL_URL=http://127.0.0.1:18790 \
  USERNAME="${TV_LOCAL_AUTH_USER:-owner}" PASSWORD="${TV_LOCAL_AUTH_SECRET:-}" \
  node start.js
start gateway . DEV_GATEWAY_PORT="$GW_PORT" node dev-gateway.mjs

wait_http accounts http://127.0.0.1:8787/health
wait_http music http://127.0.0.1:18790/health
wait_http reader-engine http://127.0.0.1:8080/api/health
wait_http reader http://127.0.0.1:18791/health
wait_http tv http://127.0.0.1:3000/api/server-config 90
wait_http gateway "http://127.0.0.1:$GW_PORT/api/state"

echo "全部服务已就绪，开始冒烟（网关 http://127.0.0.1:$GW_PORT）"
PIG_GATEWAY="http://127.0.0.1:$GW_PORT" bash "$(dirname "$0")/dev-smoke.sh"
echo "冒烟完成。服务仍在运行：./dev-run.sh --stop 停止；日志在 $DATA/logs/"
