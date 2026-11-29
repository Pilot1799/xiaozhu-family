#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
if [ -f .env ]; then
  echo '继续使用已有的 .env。'
  exit 0
fi
tmp=$(mktemp ./.family-env.XXXXXXXX)
trap 'rm -f "$tmp"' EXIT HUP INT TERM
while IFS= read -r line; do
  case "$line" in
    PIG_BIND=*) printf 'PIG_BIND=%s\n' "${FAMILY_INSTALL_BIND:-127.0.0.1}" ;;
    PIG_PORT=*) printf 'PIG_PORT=%s\n' "${FAMILY_INSTALL_PORT:-8680}" ;;
    *=CHANGE_ME_*)
      secret=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
      [ "${#secret}" -eq 64 ]
      printf '%s=%s\n' "${line%%=*}" "$secret" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < .env.example > "$tmp"
ln "$tmp" .env || { [ -s .env ] || exit 1; }
echo '配置已就绪。运行 docker compose up -d --build，或在飞牛 Docker 中导入本目录的 compose.yaml。'
