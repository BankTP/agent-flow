import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
const root = path.resolve(import.meta.dirname, '..')
export const wait = ms => new Promise(r => setTimeout(r, ms))
export async function setup(agents = ['claude', 'codex', 'codearts'], extra = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aft-')), bin = path.join(tmp, 'bin'), log = path.join(tmp, 'log')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'package.json'), '{"type":"module"}')
  for (const n of agents) { fs.copyFileSync(path.join(root, 'test/fake/cli.mjs'), path.join(bin, n)); fs.chmodSync(path.join(bin, n), 0o755) }
  // Never the real Keychain: this one keeps keys in files next to the log.
  fs.writeFileSync(path.join(bin, 'security'), `#!/bin/sh
echo "$*" >> "$FAKE_LOG.sec"
case "$1" in
-i) read -r l; w=\${l##*-w }; w=\${w#?}; set -- $(echo "$l" | tr -d '"'); printf %s "\${w%?}" > "$FAKE_LOG.kc.$4.$6" ;;
find-generic-password) if [ -f "$FAKE_LOG.kc.$3.$5" ]; then cat "$FAKE_LOG.kc.$3.$5"; elif [ -f "$FAKE_LOG.key" ]; then echo "key-$5"; else exit 44; fi ;;
delete-generic-password) rm "$FAKE_LOG.kc.$3.$5" ;;
esac
`, { mode: 0o755 })
  const h = { tmp, log, dir: n => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d } }
  h.up = async () => {
    h.app = spawn(process.execPath, [path.join(root, 'server.mjs')], { env: { ...process.env, PORT: '0', AGENT_FLOW_DATA: path.join(tmp, 'data'), FAKE_LOG: log, CODEARTS_CLI_AK: '', CODEARTS_CLI_SK: '', ...extra, PATH: agents.length === 3 ? `${bin}:${process.env.PATH}` : `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` } })
    h.app.stderr.pipe(process.stderr)
    h.base = await new Promise(r => h.app.stdout.on('data', d => { const m = String(d).match(/http:\S+/); if (m) r(m[0]) }))
    h.token = (await (await fetch(h.base)).text()).match(/name="token" content="(\w+)"/)[1]
  }
  h.down = s => new Promise(r => { h.app.on('exit', r); h.app.kill(s) })
  h.call = async (p, b) => { const r = await fetch(`${h.base}/api/${p}`, { method: b ? 'POST' : 'GET', headers: { 'x-token': h.token }, body: b && JSON.stringify(b) }); const j = await r.json(); return Array.isArray(j) ? j : { ...j, code: r.status } }
  h.calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []
  h.project = async (name, n, e = [], x = {}) => {
    const ws = (await h.call('state')).workspaces[0].id, { id } = await h.call('project', { ws, name, dir: h.dir(name), ...x })
    await h.call('flow', { pid: id, flow: { n, e } })
    return id
  }
  h.run = async (pid, task = 'T') => (await h.call('run', { pid, task })).id
  h.until = async (pid, id, states) => { for (let i = 0; i < 150; i++) { const r = await h.call(`run?pid=${pid}&id=${id}`); if (states.includes(r.state)) return r; await wait(60) } throw Error('timeout waiting for ' + states) }
  h.end = (pid, id) => h.until(pid, id, ['done', 'fail', 'stopped'])
  h.close = async () => { await h.down('SIGTERM'); fs.rmSync(tmp, { recursive: true, force: true }) }
  await h.up()
  return h
}
export const N = (id, a, t, w = 0, m = a === 'codearts' ? 'default' : 'x') => ({ id, a, m, t, p: 'do it', w, x: 0, y: 0 })
