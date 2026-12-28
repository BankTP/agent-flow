#!/bin/zsh -il
# Stores the CodeArts access key in the macOS Keychain. macOS asks for each value twice and hides it.
cd "$(dirname "$0")" || exit 1
for name in CODEARTS_CLI_AK CODEARTS_CLI_SK; do
  [ $name = CODEARTS_CLI_AK ] && echo "วาง Access Key ID (AK) แล้วกด Return สองรอบ" || echo "วาง Secret Access Key (SK) แล้วกด Return สองรอบ"
  security add-generic-password -U -s agent-flow-codearts -a $name -w || { echo "ไม่ได้บันทึก ลองเปิดไฟล์นี้ใหม่"; exit 1 }
done
echo "กำลังเช็กกับ CodeArts"
node --input-type=module -e "import { health } from './lib/agents.mjs'; const h = await health(), c = h.tools.codearts; console.log(c.ok ? 'พร้อมใช้ พบ model: ' + (h.codeartsModels.join(', ') || 'ไม่มีรายชื่อ') : c.why || 'ไม่พบคำสั่ง codearts')"
