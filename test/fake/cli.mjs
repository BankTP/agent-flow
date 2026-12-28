#!/usr/bin/env node
// Stand-in for claude, codex and codearts in tests. Behaviour is chosen by words in the box title.
import fs from 'node:fs'
import path from 'node:path'
const me = path.basename(process.argv[1]), args = process.argv.slice(2)
if (args[0] === '--version') { console.log(`${me} 1.0`); process.exit() }
if (me === 'codearts' && process.env.FAKE_AUTH && process.env.CODEARTS_CLI_SK !== 'key-CODEARTS_CLI_SK') { console.log('│\n●  Authentication failed. Environment variables CODEARTS_CLI_AK and CODEARTS_CLI_SK are not set.'); process.exit() }
if (me !== 'codearts' && process.env.CODEARTS_CLI_SK) { console.error('key leaked'); process.exit(9) }
const home = process.env.CLAUDE_CONFIG_DIR, sign = home && path.join(home, 'signed'), mail = home ? fs.existsSync(sign) && fs.readFileSync(sign, 'utf8') : 'me@example.com'
if (args[0] === 'auth') {
  if (args[1] === 'login') fs.writeFileSync(sign, 'work@example.com')
  if (args[1] === 'logout') fs.appendFileSync(process.env.FAKE_LOG + '.out', home + '\n')
  if (args[1] === 'status') console.log(JSON.stringify({ loggedIn: !!mail, email: mail || undefined, subscriptionType: mail ? 'pro' : undefined }))
  process.exit()
}
if (home && !mail) { console.log(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' })); process.exit(1) }
if (args[1] === '/usage') { console.log(JSON.stringify({ type: 'result', result: `You are using your subscription\n\nCurrent session: ${home ? 5 : 48}% used · 1h 12m of 5h · resets Dec 28 at 7:10pm (Asia/Bangkok)\nCurrent week (all models): ${home ? 92 : 51}% used · day 2 of 7 · resets Jan 2, 2027 at 6pm (Asia/Bangkok)\n\nWhat's contributing` })); process.exit() }
if (args[0] === 'models') { console.log('MaaS/glm-5.2     GLM-5.2'); process.exit() }
const prompt = me === 'codearts' ? args.at(-1) : fs.readFileSync(0, 'utf8'), at = args.indexOf(me === 'claude' ? '--resume' : 'resume')
const old = me !== 'codearts' && at >= 0 ? args[at + 1] : null, L = process.env.FAKE_LOG
if (old && fs.existsSync(L + '.lost')) { console.log(JSON.stringify({ type: 'result', is_error: true, errors: ['No conversation found with session ID: ' + old], startup_failure_reason: 'resume_target_not_found', session_id: old })); process.exit(1) }
const boss = old === 's-BOSS' || prompt.startsWith('You are the lead')
const duty = boss ? 'BOSS' : old ? old.slice(2) : prompt.match(/in this step \((.*?)\)/)[1], session = `s-${duty}`
const log = e => fs.appendFileSync(L, JSON.stringify({ e, me, home, duty, args, prompt, old, t: Date.now() }) + '\n')
log('start')
const slow = duty.includes('SLOW') && !fs.existsSync(L + '.fast')
await new Promise(r => setTimeout(r, slow ? 20000 : Number(process.env.FAKE_MS || 250)))
if (duty.includes('FAIL') && !fs.existsSync(L + '.fixed')) { console.error('boom'); process.exit(3) }
log('end')
const answer = prompt.match(/(?:Answer from the owner|Answer): (.*)/)?.[1]
const orders = () => {
  if (/ถามหัวหน้า/.test(prompt) && !answer) return 'ขอถามก่อน\n<ask>ขยายแบบไหน<option recommended>**ใบรับรอง** | แสดงทุกใบ</option>\n<option>รหัส | แสดง TLS</option><option>ทั้งสองอย่าง</option></ask>'
  if (/orders were not accepted|^Answer from the owner/.test(prompt) || ((!old || /^New message from the owner/.test(prompt)) && !/คุยเล่น/.test(prompt) && !fs.existsSync(L + '.bad'))) return 'แผน\n<assign id="A" to="1">ทำ ก</assign>\n<assign id="B" to="2" after="A">ตรวจ ก</assign>'
  if (/คุยเล่น/.test(prompt)) return 'สวัสดี'
  if (!old) return '<assign id="A" to="99">x</assign>'
  return /แก้ ก/.test(prompt) || /out:FIX/.test(prompt) ? 'รายงาน: เสร็จ' : '<assign id="C" to="3">แก้ ก</assign>'
}
const text = boss ? orders() : duty.includes('PICK') && !answer ? '<ask many>เลือกสี<option>แดง | สีร้อน</option><option recommended>ฟ้า</option><option><b>x</b></option></ask>' : duty.includes('ASK') && !answer ? 'ขอถามก่อน\n<ask>สีอะไร</ask>' : `out:${duty}${answer ? ':' + answer : ''}${duty.includes('LEARN') ? '\n<remember>ใช้ pnpm</remember>' : ''}`
if (me === 'claude') for (const e of [{ type: 'system', subtype: 'init', model: 'fake-1' }, ...(process.env.FAKE_LIMIT ? [{ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.6, resetsAt: 4000000000 } } } }] : []),
  ...[{ type: 'thinking', thinking: `คิด:${duty}` }, { type: 'thinking', thinking: '' }, { type: 'tool_use', name: 'Read', input: { file_path: 'a.txt' } }].map(b => ({ type: 'assistant', message: { content: [b] } })),
  { type: 'user', message: { content: [{ type: 'tool_result', content: '<b>เนื้อไฟล์</b>' }] } }, { type: 'assistant', message: { content: [{ type: 'text', text }] } },
  { type: 'result', is_error: false, result: text, session_id: session, usage: { input_tokens: 5, cache_read_input_tokens: 1200, output_tokens: 7 } }]) console.log(JSON.stringify(e))
else if (me === 'codex') { console.log(JSON.stringify({ type: 'thread.started', thread_id: session })); fs.writeFileSync(args[args.indexOf('-o') + 1], text) }
else console.log(`\x1b[1m${text}\x1b[0m`)
