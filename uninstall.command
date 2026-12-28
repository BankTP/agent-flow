#!/bin/zsh -il
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "ต้องติดตั้ง Node.js รุ่น 20 ขึ้นไปก่อน: https://nodejs.org"; exit 1 }
node install.mjs --remove
