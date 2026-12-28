// Installs Agent Flow for this Mac user: a background service (launchd) and an app to open it.
// Run through install.command, so the service gets the same PATH as Terminal. `--remove` undoes it and keeps data/.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url)), HOME = os.homedir(), PORT = 4317
const LABEL = 'local.agent-flow', domain = `gui/${process.getuid()}`, URL_ = `http://127.0.0.1:${PORT}`
const plist = path.join(HOME, 'Library/LaunchAgents', `${LABEL}.plist`), app = path.join(HOME, 'Applications/Agent Flow.app')
const die = t => { console.error(t); process.exit(1) }
const x = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const answers = () => fetch(URL_).then(r => r.text()).then(t => t.includes('<title>Agent Flow</title>') ? 'ours' : 'other').catch(() => null)

const filesOf = node => ({
  [plist]: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array><string>${x(node)}</string><string>${x(path.join(ROOT, 'server.mjs'))}</string></array>
<key>WorkingDirectory</key><string>${x(ROOT)}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${x(process.env.PATH)}</string><key>LANG</key><string>en_US.UTF-8</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
<key>ProcessType</key><string>Interactive</string>
<key>StandardOutPath</key><string>${x(path.join(ROOT, 'data/service.log'))}</string>
<key>StandardErrorPath</key><string>${x(path.join(ROOT, 'data/service.log'))}</string>
</dict></plist>
`,
})
// The window is a small native app, built here from mac/*.swift with Apple's Command Line Tools.
// Without those tools it falls back to a script that opens the page in a browser.
function buildApp() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-flow-')), made = path.join(tmp, 'Agent Flow.app'), exe = path.join(made, 'Contents/MacOS/Agent Flow')
  fs.mkdirSync(path.dirname(exe), { recursive: true })
  fs.mkdirSync(path.join(made, 'Contents/Resources'))
  const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] })
  const native = spawnSync('xcode-select', ['-p'], { stdio: 'ignore' }).status === 0
  try {
    if (native) {
      const icons = path.join(tmp, 'AppIcon.iconset')
      fs.mkdirSync(icons)
      run('xcrun', 'swiftc', '-O', '-swift-version', '5', path.join(ROOT, 'mac/window.swift'), '-o', exe)
      run('xcrun', 'swiftc', '-swift-version', '5', path.join(ROOT, 'mac/icon.swift'), '-o', path.join(tmp, 'icon'))
      run(path.join(tmp, 'icon'), icons)
      run('iconutil', '-c', 'icns', icons, '-o', path.join(made, 'Contents/Resources/AppIcon.icns'))
    } else fs.writeFileSync(exe, `#!/bin/sh\nlaunchctl kickstart ${domain}/${LABEL} 2>/dev/null\nexec open ${URL_}\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(made, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Agent Flow</string><key>CFBundleIdentifier</key><string>${LABEL}.window</string>
<key>CFBundleExecutable</key><string>Agent Flow</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>2.1</string><key>CFBundleVersion</key><string>${Math.floor(Date.now() / 1000)}</string>
<key>CFBundleIconFile</key><string>AppIcon</string><key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/><key>NSAllowsArbitraryLoadsInWebContent</key><true/></dict>
</dict></plist>
`)
    if (native) run('codesign', '--force', '-s', '-', made)
    fs.rmSync(app, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(app), { recursive: true })
    fs.cpSync(made, app, { recursive: true })
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  console.log(native ? `สร้างแอปแล้วที่ ${app}` : 'ยังไม่มี Command Line Tools ของ Apple แอปจึงเปิดในเบราว์เซอร์ ติดตั้งด้วย xcode-select --install แล้วเปิด install.command อีกครั้ง')
}
if (process.argv.includes('--print')) { console.log(JSON.stringify(filesOf(process.execPath))); process.exit() }
if (process.platform !== 'darwin') die('ตัวติดตั้งนี้ใช้กับ Mac เท่านั้น')
if (process.argv.includes('--app')) { buildApp(); process.exit() } // the window only, the service keeps running

spawnSync('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' })
if (process.argv.includes('--remove')) {
  fs.rmSync(plist, { force: true })
  fs.rmSync(app, { recursive: true, force: true })
  console.log(`เอาโปรแกรมเบื้องหลังออกแล้ว ข้อมูลยังอยู่ที่ ${path.join(ROOT, 'data')}`)
  process.exit()
}
if (Number(process.versions.node.split('.')[0]) < 20) die('ต้องใช้ Node.js รุ่น 20 ขึ้นไป')
for (let i = 0; i < 12 && await answers(); i++) await sleep(500)
if (await answers()) die(`มีโปรแกรมอื่นใช้พอร์ต ${PORT} อยู่ ถ้าเปิด Agent Flow รุ่นเก่าไว้ใน Terminal ให้ปิดหน้าต่างนั้นแล้วติดตั้งใหม่`)
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true, mode: 0o700 })
for (const [f, text] of Object.entries(filesOf(process.execPath))) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) }
buildApp()
execFileSync('launchctl', ['bootstrap', domain, plist], { stdio: 'inherit' })
for (let i = 0; i < 30 && await answers() !== 'ours'; i++) await sleep(500)
if (await answers() !== 'ours') die(`โปรแกรมเบื้องหลังยังไม่เริ่ม ดูสาเหตุใน ${path.join(ROOT, 'data/service.log')}`)
console.log(`ติดตั้งแล้ว เปิดได้จากแอป "Agent Flow" ใน ~/Applications หรือ ${URL_}`)
if (!process.argv.includes('--no-open')) spawnSync('open', [app])
