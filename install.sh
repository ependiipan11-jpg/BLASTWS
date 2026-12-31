#!/usr/bin/env bash
set -e

APP_DIR="/var/www/blastws-lite"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=================================================="
echo "  INSTALLER BLASTWS LITE (VERSI SIMPEL & RINGAN)"
echo "  Admin Telegram : @Vanzgood (https://t.me/Vanzgood)"
echo "  Channel        : https://t.me/blastws7"
echo "=================================================="

mkdir -p "$APP_DIR/public"
cp "$SCRIPT_DIR/package.json" "$APP_DIR/"
cp "$SCRIPT_DIR/server.js" "$APP_DIR/"
cp "$SCRIPT_DIR/public/index.html" "$APP_DIR/public/"
cp "$SCRIPT_DIR/public/login.html" "$APP_DIR/public/"
cp "$SCRIPT_DIR/public/logo.svg" "$APP_DIR/public/"

# Salin logo.jpeg dari instalasi lama jika tersedia
if [ -f "/var/www/wablast/frontend/public/logo.jpeg" ]; then
  cp "/var/www/wablast/frontend/public/logo.jpeg" "$APP_DIR/public/logo.jpeg"
  echo "[OK] Logo BLASTWS (logo.jpeg) otomatis disalin."
fi

cd "$APP_DIR"
npm install --production

echo ""
echo "Pilih cara menjalankan BLASTWS Lite:"
echo "1) Gantikan sistem lama di Port 3000 (Langsung aktif di domain Anda sekarang)"
echo "2) Jalankan berdampingan di Port 4000 (http://143.198.112.45:4000)"
read -rp "Pilih [1/2]: " MODE_PORT

if [ "$MODE_PORT" = "1" ]; then
  pm2 delete wablast-frontend wablast-backend wablast-worker 2>/dev/null || true
  pm2 delete blastws-lite 2>/dev/null || true
  PORT=3000 pm2 start server.js --name blastws-lite
  pm2 save
  echo "SELESAI! Akses website Anda di domain seperti biasa."
else
  pm2 delete blastws-lite 2>/dev/null || true
  PORT=4000 pm2 start server.js --name blastws-lite
  pm2 save
  echo "SELESAI! Akses di http://143.198.112.45:4000"
fi

echo "Login Default -> Username: admin | Password: blastws123"
pm2 status
