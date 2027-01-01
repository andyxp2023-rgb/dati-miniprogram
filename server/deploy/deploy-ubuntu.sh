#!/usr/bin/env bash
# Ubuntu 24.04 一键初始化与上线脚本（在阿里云北京 ECS 8.152.213.123 上以 root 运行）
set -euo pipefail

echo "=== 1. 检查/安装 Node.js 22 LTS ==="
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "=== 2. 检查/安装 Caddy（HTTP/自动 HTTPS 网关）==="
if ! command -v caddy >/dev/null 2>&1; then
  apt-get update
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

echo "=== 3. 安装后端依赖并初始化/更新 304 题库数据库 ==="
cd /opt/sxhw-mif/server
npm install --omit=dev --no-audit --no-fund
if [ ! -f .env ]; then
  RAND_SECRET=$(openssl rand -hex 24)
  cat > .env <<EOF
PORT=3000
HOST=127.0.0.1
PUBLIC_BASE_URL=http://8.152.213.123
WX_APP_ID=wxb9182b89edc7f234
WX_APP_SECRET=
JWT_SECRET=${RAND_SECRET}
ALLOW_DEV_LOGIN=true
EOF
  echo "已自动生成 /opt/sxhw-mif/server/.env（默认 IP 联调模式，域名备案后改 PUBLIC_BASE_URL 为 https://api.andyxp.cn）"
fi
npm run seed

echo "=== 4. 注册并启动 systemd 后端服务 ==="
cp /opt/sxhw-mif/server/deploy/sxhw-api.service /etc/systemd/system/sxhw-api.service
systemctl daemon-reload
systemctl enable sxhw-api
systemctl restart sxhw-api

echo "=== 5. 启用 Caddy 网关（当前为 IP:80 模式，备案通过后一键切换 https://api.andyxp.cn）==="
if [ ! -f /etc/caddy/Caddyfile.custom ]; then
  cp /opt/sxhw-mif/server/deploy/Caddyfile.ip /etc/caddy/Caddyfile
fi
systemctl enable caddy
systemctl restart caddy

echo "=== 6. 本机自检 ==="
sleep 2
curl -fsS http://127.0.0.1/api/health
echo ""
echo "✅ 北京服务器部署并启动成功！公网访问地址：http://8.152.213.123/api/health"
