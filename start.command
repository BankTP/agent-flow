#!/bin/zsh -il
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  echo "ต้องติดตั้ง Node.js รุ่น 20 ขึ้นไปก่อน: https://nodejs.org"
  read -k1; exit 1
fi
exec node server.mjs --open
