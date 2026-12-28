// Agent Flow service. No dependencies. Listens on 127.0.0.1 only, and every API call needs the token.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as store from './lib/store.mjs'
import * as engine from './lib/engine.mjs'
import * as logins from './lib/logins.mjs'
import { health } from './lib/agents.mjs'
const { Bad } = store

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const PORT = Number(process.env.PORT || 4317), TOKEN = store.token()
const listeners = new Set()
const send = (type, data) => { const s = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of listeners) r.write(s) }
engine.events.on('run', s => send('run', s))
engine.events.on('step', s => send('step', s))
logins.events.on('change', s => send('logins', s))
setInterval(() => { for (const r of listeners) r.write(': hi\n\n') }, 25_000).unref()

const STARTER = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'starter.json'), 'utf8'))
// Ready-made flows only use agents found on this Mac; Claude takes the boxes of the others.
async function starters() {
  const { tools } = await health()
  return STARTER.map(s => ({ ...s, flow: { ...s.flow, n: s.flow.n.map(n => tools[n.a].ok && !store.isOff(n.a) ? n : { ...n, ...store.spare() }) } }))
}
const files = { '/app.js': 'text/javascript', '/render.js': 'text/javascript', '/ask.js': 'text/javascript', '/style.css': 'text/css' }
const state = () => ({ ...store.all(), runs: engine.list() })
const idle = pid => { if (engine.busy(pid)) throw new Bad('Stop the work in this project first') }
const routes = {
  'GET /api/state': () => state(),
  'GET /api/health': () => health(),
  'GET /api/starters': () => starters(),
  'GET /api/run': q => { const r = engine.get(q.pid, q.id); return { ...r, inputs: Object.fromEntries(r.flow.n.map(n => [n.id, engine.inputsOf(r, n.id)])) } },
  'GET /api/steps': q => store.steps(q.pid, q.id, q.node, q.from),
  'GET /api/memory': q => ({ text: store.memory(q.pid) }),
  'GET /api/dirs': q => {
    const raw = q.path || '~/', at = store.expand(raw), base = raw.endsWith('/') ? at : path.dirname(at)
    try { return fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => path.join(base, d.name)).filter(d => d.startsWith(at)).slice(0, 50) } catch { return [] }
  },
  'GET /api/dir': q => store.lookDir(q.path),
  'POST /api/workspace': b => store.saveWorkspace(b),
  'POST /api/workspace/delete': b => store.removeWorkspace(b),
  'POST /api/project': async b => { if (b.id) idle(b.id); return store.saveProject(b, b.id ? undefined : (await starters())[0].flow) },
  'POST /api/project/delete': b => { idle(b.id); store.removeProject(b); engine.forget(b.id) },
  'GET /api/logins': q => logins.refresh(q.force),
  'POST /api/login': b => logins.save(b),
  'POST /api/login/test': b => logins.test(b),
  'GET /api/login/users': q => store.usersOf(q.id || ''),
  'POST /api/login/restore': b => logins.restore(b),
  'POST /api/login/signin': b => logins.signIn(b),
  'POST /api/login/delete': b => { if (engine.list().some(r => ['queue', 'run', 'ask'].includes(r.state))) throw new Bad('Let the running work finish first'); return logins.remove(b) },
  'POST /api/agent': b => store.saveAgent(b),
  'POST /api/agent/delete': b => store.removeAgent(b),
  'POST /api/pool': b => store.savePool(b),
  'POST /api/pool/delete': b => store.removePool(b),
  'POST /api/flow': b => store.saveFlow(b),
  'POST /api/boss': b => store.saveBoss(b),
  'POST /api/chat': b => engine.tell(b),
  'POST /api/chat/new': b => { if (engine.busy(b.pid, true)) throw new Bad('Let this job finish or stop it first'); return store.newChat(b) },
  'GET /api/memory/files': q => ({ dir: store.memoryDir(q.pid), files: store.memoryFiles(q.pid) }),
  'POST /api/memory': b => store.saveMemory(b),
  'POST /api/memory/delete': b => store.removeMemory(b),
  // Shows the file or folder in Finder. It never launches a file.
  'POST /api/memory/reveal': b => { const at = b.name ? store.memoryFile(b.pid, b.name).f : store.memoryDir(b.pid); if (process.platform === 'darwin') spawn('open', b.name ? ['-R', at] : [at], { stdio: 'ignore' }).on('error', () => {}); return { at } },
  'POST /api/run': b => engine.start(b),
  'POST /api/stop': b => engine.stop(b),
  'POST /api/resume': b => engine.resume(b),
  'POST /api/answer': b => engine.answer(b),
}
async function body(req, max) {
  let s = ''
  for await (const c of req.setEncoding('utf8')) { s += c; if (s.length > max) throw new Bad('Too much data') }
  try { const b = JSON.parse(s); if (b && typeof b === 'object') return b } catch {}
  throw new Bad('Invalid data')
}
const server = http.createServer(async (req, res) => {
  const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o ?? { ok: true })) }
  try {
    const port = server.address().port
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return json({ error: 'forbidden' }, 403)
    const url = new URL(req.url, 'http://x'), q = Object.fromEntries(url.searchParams)
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' })
      return res.end(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('__TOKEN__', TOKEN))
    }
    if (req.method === 'GET' && Object.hasOwn(files, url.pathname)) {
      res.writeHead(200, { 'content-type': `${files[url.pathname]}; charset=utf-8`, 'cache-control': 'no-cache' })
      return res.end(fs.readFileSync(path.join(PUBLIC, url.pathname)))
    }
    if ((req.headers['x-token'] || q.t) !== TOKEN) return json({ error: 'Reload this page' }, 403)
    const route = `${req.method} ${url.pathname}`
    if (route === 'GET /api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      res.write('event: hello\ndata: {}\n\n')
      listeners.add(res)
      return req.on('close', () => listeners.delete(res))
    }
    if (route === 'GET /api/memory/file') {
      const { f, st, name } = store.memoryFile(q.pid, q.name)
      if (!st) throw new Bad('File not found')
      // Only pictures and PDF keep their type, so nothing in a memory file can run in this window.
      const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' }[path.extname(name).slice(1).toLowerCase()] || 'text/plain; charset=utf-8'
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      return res.end(fs.readFileSync(f))
    }
    if (!Object.hasOwn(routes, route)) return json({ error: 'not found' }, 404)
    json(await routes[route](req.method === 'POST' ? await body(req, route === 'POST /api/memory' ? 15_000_000 : 2_000_000) : q))
  } catch (e) {
    if (!(e instanceof Bad)) console.error(e)
    json({ error: e instanceof Bad ? e.message : 'Something went wrong. See data/service.log' }, e instanceof Bad ? 400 : 500)
  }
})
const open = url => spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' }).on('error', () => {})
server.on('error', e => {
  const url = `http://127.0.0.1:${PORT}`
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Agent Flow may already be running at ${url}` : e.message)
  if (process.argv.includes('--open')) open(url)
  process.exitCode = 1
  setTimeout(() => process.exit(), 300)
})
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`
  console.log(`${new Date().toISOString()} Agent Flow is ready at ${url}`)
  engine.recover() // only once this process owns the port, so two copies never run the same work
  if (process.argv.includes('--open')) open(url)
})
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { engine.shutdown(); process.exit(0) })
