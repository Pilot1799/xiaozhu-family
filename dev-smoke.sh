#!/usr/bin/env bash
# 小猪家庭版 · HTTP 冒烟（由 dev-run.sh 调用，也可对已启动的服务单独跑）
# 环境变量：PIG_GATEWAY（默认 http://127.0.0.1:8680）
set -uo pipefail
GW="${PIG_GATEWAY:-http://127.0.0.1:8680}"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  ✗ $1"; }
check() { # check <名称> <期望状态码> <curl 参数...>
  local name="$1" want="$2"
  shift 2
  local got
  got=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@")
  if [ "$got" = "$want" ]; then ok "$name ($got)"; else bad "$name 期望 $want 实际 $got"; fi
}

echo "[1] 网关与门户"
check "根路径跳门户" 302 "$GW/"
check "门户页 /start" 200 "$GW/start"
check "机主后台页未登录先挡回" 404 "$GW/admin"
STATE=$(curl -s --max-time 10 "$GW/api/state")
echo "$STATE" | grep -q '"registrationEnabled":false' && ok "公开注册关闭" || bad "公开注册关闭"

echo "[2] 首启向导与账号"
if echo "$STATE" | grep -q '"needsSetup":true'; then
  check "创建机主" 200 -X POST "$GW/api/setup" -H 'Content-Type: application/json' -c "$JAR" \
    -d '{"username":"owner","password":"owner-pass-123","isAdmin":true}'
  check "向导只出现一次" 409 -X POST "$GW/api/setup" -H 'Content-Type: application/json' \
    -d '{"username":"second","password":"second-pass-123","isAdmin":true}'
else
  echo "  · 已初始化过，跳过向导检查（用 --fresh 可重验）"
  curl -s --max-time 10 -X POST "$GW/api/auth/login" -H 'Content-Type: application/json' -c "$JAR" \
    -d '{"username":"owner","password":"owner-pass-123"}' -o /dev/null
fi
check "管理员建家人账号一" 200 -X POST "$GW/api/admin/users/create" -H 'Content-Type: application/json' -b "$JAR" \
  -d '{"username":"family1","password":"family-pass-123"}'
check "管理员建家人账号二" 200 -X POST "$GW/api/admin/users/create" -H 'Content-Type: application/json' -b "$JAR" \
  -d '{"username":"family2","password":"family-pass-456"}'
check "无会话进不了后台" 404 "$GW/api/admin/users"
check "家人账号登录" 200 -X POST "$GW/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"username":"family1","password":"family-pass-123"}'

check "机主后台页登录后可达" 200 -b "$JAR" "$GW/admin"

echo "[3] 三条线首页"
check "影视页 /login（跳 SSO）" 307 "$GW/login"
# 影视的 SSO 登录页会把人送回统一门户 /start 登录，这是单点登录的既定流程。
check "影视 SSO 登录页跳统一门户" 302 "$GW/sso/login?service=kan&next=%2F"
check "音乐页（经影视内嵌）" 200 -L "$GW/listen/"
check "阅读页 /read/" 200 "$GW/read/"
# Subsonic 凭据是音乐原生服务里关联的账号凭据，与网页密码不是一套：
# 没在音乐网页登录关联过之前，用网页密码 ping 必须被拒；关联后的正向验证在容器验收里走真实流程。
PING=$(curl -s --max-time 15 "$GW/rest/ping.view?u=family1&p=wrong-pass&v=1.16.1&c=smoke&f=json")
echo "$PING" | grep -q '"status":"failed"' && ok "Subsonic 错密码被拒" || bad "Subsonic 错密码被拒：$PING"

echo "[4] 机主后台内容源聚合"
SOURCES=$(curl -s --max-time 30 -b "$JAR" "$GW/api/admin/sources")
echo "$SOURCES" | grep -q '"music"' && echo "$SOURCES" | grep -q '"tv"' && echo "$SOURCES" | grep -q '"reader"' \
  && ok "内容源三段齐全" || bad "内容源三段齐全：$(echo "$SOURCES" | head -c 200)"
echo "$SOURCES" | grep -q '"code":"wy"' && echo "$SOURCES" | grep -q '"code":"mg"' \
  && ok "音乐源列表含五源" || bad "音乐源列表含五源"
check "关掉一个音乐源" 200 -X POST "$GW/api/admin/sources/music" -H 'Content-Type: application/json' -b "$JAR" \
  -d '{"sources":["wy","tx","kw","kg"]}'
SOURCES2=$(curl -s --max-time 30 -b "$JAR" "$GW/api/admin/sources")
echo "$SOURCES2" | grep -q '"code":"mg","label":"咪咕音乐","enabled":false' \
  && ok "音乐源开关已生效" || bad "音乐源开关已生效"
check "恢复五个音乐源" 200 -X POST "$GW/api/admin/sources/music" -H 'Content-Type: application/json' -b "$JAR" \
  -d '{"sources":["wy","tx","kw","kg","mg"]}'

echo "冒烟结果：通过 $PASS，失败 $FAIL"
[ "$FAIL" = 0 ]
