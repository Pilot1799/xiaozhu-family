#!/bin/sh
set -eu
cd "$(dirname "$0")"
help() {
  cat <<'EOF'
用法  sh install.sh [--lan NAS的局域网IPv4] [--port 8680]
默认绑定 127.0.0.1，由同机反向代理或 SSH 隧道接入。
已有实例会沿用 .env。调整地址或端口时先编辑 .env 再运行。
EOF
}
die() { printf '%s\n' "$*" >&2; exit 1; }
bind=''
port=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    --help|-h) help; exit 0 ;;
    --lan) [ "$#" -ge 2 ] || die '请提供 NAS 的局域网 IPv4 地址'
      bind=$2
      printf '%s\n' "$bind" | awk -F. 'NF != 4 {exit 1} {for (i=1;i<=4;i++) if ($i !~ /^(0|[1-9][0-9]*)$/ || $i+0>255) exit 1; if (!($1==10 || ($1==172 && $2>=16 && $2<=31) || ($1==192 && $2==168))) exit 1}' || die '请输入 10.x、172.16–31.x 或 192.168.x 网段的本机地址'
      shift 2 ;;
    --port) [ "$#" -ge 2 ] || die '请提供入口端口'
      port=$2
      case "$port" in ''|*[!0-9]*|0*) die '端口应为 1 至 65535 的整数' ;; esac
      [ "$port" -le 65535 ] || die '端口超过 65535'
      shift 2 ;;
    *) help >&2; exit 1 ;;
  esac
done
if [ -s .env ]; then
  [ -z "$bind" ] || grep -qxF "PIG_BIND=$bind" .env || die '已有实例，修改监听地址请编辑 .env 中的 PIG_BIND'
  [ -z "$port" ] || grep -qxF "PIG_PORT=$port" .env || die '已有实例，修改端口请编辑 .env 中的 PIG_PORT'
fi
command -v docker >/dev/null || die '请先安装 Docker 和 Compose 插件'
docker compose version >/dev/null || die '需要 docker compose 插件'
docker info >/dev/null || die '请启动 Docker，并使用能连接 Docker 的账号'
FAMILY_INSTALL_BIND=$bind FAMILY_INSTALL_PORT=$port sh setup.sh
export COMPOSE_PARALLEL_LIMIT=1
docker compose config --quiet
# 按服务构建，避免低内存机器同时安装多套依赖。
for service in accounts music reader jobs music-native reader-engine tv; do
  docker compose build "$service"
done
docker compose up -d --no-build
attempt=0
until docker compose exec -T accounts node --input-type=module -e '
  const urls = ["http://gateway/api/state", process.env.TV_HEALTH_URL,
    process.env.MUSIC_HEALTH_URL, process.env.READER_HEALTH_URL, process.env.READER_ENGINE_HEALTH_URL];
  await Promise.all(urls.map(async url => {
    const result = await fetch(url, {signal: AbortSignal.timeout(3500)});
    if (!result.ok) throw Error(String(result.status));
  }));' >/dev/null 2>&1
do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    docker compose ps -a
    die '服务就绪检查超时。可运行 docker compose logs --tail=60；排查后重跑此脚本。'
  fi
  sleep 2
done
docker compose ps -a
address=$(docker compose port gateway 80 | head -n 1)
printf '入口已通过检查。请用浏览器打开 http://%s/start 创建机主或登录。\n' "$address"
