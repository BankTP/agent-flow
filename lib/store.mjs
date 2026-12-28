// Everything lives in plain files under data/: db.json, and per project memory/ and runs/.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { AGENTS } from './agents.mjs'

export class Bad extends Error {}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DATA = process.env.AGENT_FLOW_DATA || path.join(ROOT, 'data')
const HOME = os.homedir(), DB = path.join(DATA, 'db.json')
const MEMORY_MAX = 200_000
export const newId = () => randomBytes(6).toString('hex')
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 })

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { if (e.code === 'ENOENT') return fallback; throw new Error(`Could not read ${f}: ${e.message}`) } }
export function writeFile(f, text) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 })
  fs.writeFileSync(f + '.tmp', text, { mode: 0o600 })
  fs.renameSync(f + '.tmp', f)
}
export function token() {
  const f = path.join(DATA, 'token')
  try { const t = fs.readFileSync(f, 'utf8').trim(); if (/^\w{48}$/.test(t)) return t } catch {}
  const t = randomBytes(24).toString('hex')
  writeFile(f, t)
  return t
}

const db = readJson(DB, { workspaces: [{ id: newId(), name: 'My work' }], projects: [] })
db.agents ||= []; db.pools ||= []; db.logins ||= []
db.own ||= {} // names given to what is set up on this computer, and which of those are taken off the list
for (const x of db.logins) x.a ||= 'claude' // from when only Claude could have several
const save = () => writeFile(DB, JSON.stringify(db, null, 1))
if (!fs.existsSync(DB)) save()
export const all = () => db
export const project = id => { const p = db.projects.find(x => x.id === id); if (!p) throw new Bad('Project not found'); return p }
const folder = id => path.join(DATA, 'projects', project(id).id)
const title = (s, what) => { const t = String(s || '').trim().slice(0, 60); if (!t) throw new Bad(`Enter a ${what} name first`); return t }

export function saveWorkspace({ id, name }) {
  const t = title(name, 'workspace')
  if (id) { const w = db.workspaces.find(x => x.id === id); if (!w) throw new Bad('Workspace not found'); w.name = t } else db.workspaces.push({ id: id = newId(), name: t })
  save()
  return { id }
}
export function removeWorkspace({ id }) {
  if (db.projects.some(p => p.ws === id)) throw new Bad('Move or remove the projects in this workspace first')
  if (db.workspaces.length < 2) throw new Bad('Keep at least one workspace')
  db.workspaces = db.workspaces.filter(w => w.id !== id)
  save()
}
export const expand = raw => path.resolve(String(raw || '').trim().replace(/^~(?=$|\/)/, HOME))
export function checkDir(raw) {
  const text = String(raw || '').trim()
  if (!text) throw new Bad('Choose a folder first')
  if (!/^[~/]/.test(text)) throw new Bad('Start the folder path with / or ~')
  const dir = expand(text)
  let real
  try { real = fs.realpathSync(dir) } catch (e) { throw Object.assign(new Bad(`Folder not found: ${dir}`), { missing: e.code === 'ENOENT' && dir }) }
  if (!fs.statSync(real).isDirectory()) throw new Bad(`Not a folder: ${dir}`)
  if (real === '/' || real === fs.realpathSync(HOME)) throw new Bad('Choose a project folder, not your whole home folder')
  return real
}
// What the New project dialog says about a folder before anything is created.
export function lookDir(raw) {
  try { const dir = checkDir(raw); return { dir, used: db.projects.find(p => p.dir === dir)?.name } } catch (e) { return e.missing ? { dir: e.missing, fresh: true } : { why: e.message } }
}
function makeDir(raw) {
  const { dir, fresh } = lookDir(raw)
  if (fresh) try { fs.mkdirSync(dir, { recursive: true }) } catch (e) { throw new Bad(`Could not create ${dir} (${e.code})`) }
  return checkDir(raw)
}
export function saveProject({ id, ws, name, dir, rules, flow }, starter) {
  const v = { ws, name: title(name, 'project'), rules: String(rules || '').slice(0, 20_000) }
  if (!db.workspaces.some(w => w.id === ws)) throw new Bad('Choose a workspace first')
  if (id) Object.assign(project(id), v, { dir: checkDir(dir) })
  else {
    const team = flow ? checkFlow(flow, false) : starter
    v.dir = makeDir(dir)
    // Flows saved by the first version of the app come along into new projects.
    const old = readJson(path.join(DATA, 'flows.json'), {})
    db.projects.push({ id: id = newId(), ...v, flow: team, flows: old, ...(isOff('claude') && { boss: { ...spare(), p: '' } }) })
  }
  save()
  return { id }
}
export function removeProject({ id }) {
  const from = folder(id)
  if (fs.existsSync(from)) { fs.mkdirSync(path.join(DATA, 'trash'), { recursive: true }); fs.renameSync(from, path.join(DATA, 'trash', `${id}-${Date.now()}`)) }
  db.projects = db.projects.filter(p => p.id !== id)
  save()
}

const MODEL = /^[A-Za-z0-9@][\w.\-/:[\]@+]{0,119}$/
export function checkFlow(f, needBoxes = true) {
  if (!f || !Array.isArray(f.n) || !Array.isArray(f.e) || (needBoxes && !f.n.length)) throw new Bad('The team has no boxes yet. Add one in Team & flow')
  if (f.n.length > 40) throw new Bad('A flow can have at most 40 boxes')
  const n = f.n.map(x => {
    if (!x || !Object.hasOwn(AGENTS, x.a)) throw new Bad('A box has an unknown agent')
    if (typeof x.m !== 'string' || !MODEL.test(x.m)) throw new Bad(`The model name of "${x.t}" is not valid`)
    if (!Number.isInteger(x.id)) throw new Bad('Invalid box id')
    const lib = staff(x.g)
    if (lib) x = { ...x, a: lib.pool[0].a, m: lib.pool[0].m, l: lib.pool[0].l }
    const l = login(x.a, x.l, `"${x.t}"`)
    return { id: x.id, a: x.a, m: x.m, ...(l && { l }), t: String(x.t || 'Role').slice(0, 80), p: String(x.p || '').slice(0, 20_000), w: x.w ? 1 : 0, c: x.c && ['claude', 'openai', 'compat'].includes(x.a) ? 1 : 0, ...(lib && { g: x.g }), ...(/^#[0-9a-f]{6}$/i.test(x.col) && { col: x.col }), x: Number(x.x) || 0, y: Number(x.y) || 0 }
  })
  const ids = new Set(n.map(x => x.id))
  if (ids.size !== n.length) throw new Bad('Two boxes have the same id')
  const e = f.e.map(x => [x?.[0], x?.[1]])
  if (e.some(([a, b]) => !ids.has(a) || !ids.has(b))) throw new Bad('A line is not connected to a box')
  const left = new Set(ids)
  for (;;) {
    const free = [...left].filter(id => !e.some(([a, b]) => b === id && left.has(a)))
    if (!free.length) break
    free.forEach(id => left.delete(id))
  }
  if (left.size) throw new Bad('The lines form a loop, so the work would never end')
  return { n, e }
}
// ---------- agents and pools, shared by all projects ----------
// A box points at one with g: 'a:<agent id>' or 'p:<pool id>'. It also keeps an agent and model of its own, used once the other is deleted.
export function staff(g) {
  const [k, id] = String(g || '').split(':'), one = i => db.agents.find(x => x.id === i)
  const found = (k === 'a' ? db.agents : k === 'p' ? db.pools : []).find(x => x.id === id), pool = (k === 'a' ? [one(id)] : found?.members.map(one) || []).filter(Boolean)
  return found && pool.length ? { gn: found.name, pool } : null
}
const put = (list, id, v, what) => {
  if (list.some(x => x.id !== id && x.name.toLowerCase() === v.name.toLowerCase())) throw new Bad(`There is already ${what} called ${v.name}`)
  const old = list.find(x => x.id === id)
  if (id && !old) throw new Bad('It no longer exists')
  if (old) Object.assign(old, v); else list.push({ id: id = newId(), ...v })
  save()
  return { id }
}
// ---------- connections: a type, a name and how to reach it. Keys are not kept here, see logins.mjs ----------
// Without one, Claude, Codex and CodeArts use what is set up on this computer. The APIs always need one.
function login(a, l, who = 'this agent') {
  if (!l && db.own[a]?.off) throw new Bad(`The connection of ${who} was removed. Choose another one.`)
  if (!l && !AGENTS[a]?.api) return undefined
  if (!db.logins.some(x => x.id === l && x.a === a)) throw new Bad(l ? `The connection of ${who} no longer exists. Choose another one.` : `Choose a connection for ${who}`)
  return l
}
const price = v => { const n = Number(v); if (v === '' || v == null) return undefined; if (!(n >= 0 && n < 1e6)) throw new Bad('Prices and caps are numbers in US dollars'); return n }
// Files and the key go to this address, so it must be encrypted unless it is on this computer or the local network.
export function checkUrl(raw) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch { throw new Bad('Enter the full address, such as https://openrouter.ai/api/v1') }
  const h = u.hostname.replace(/^\[|\]$/g, ''), near = /^(localhost|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|::1)$/.test(h) || h.endsWith('.local')
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && near)) throw new Bad('The address must start with https://. Only a server on this computer or your own network may use http://')
  if (u.username || u.password || u.search || u.hash) throw new Bad('Enter the address without a key, a password or a question mark in it')
  return (u.origin + u.pathname).replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '')
}
export function saveLogin({ id, name, a = 'claude', url, m, cap, pin, pout }) {
  const old = db.logins.find(x => x.id === id)
  if (old) a = old.a
  if (!Object.hasOwn(AGENTS, a)) throw new Bad('Choose what to connect to')
  const v = { name: title(name, 'connection'), a }
  if (Object.values(OWN).some(x => !isOff(x) && ownName(x).toLowerCase() === v.name.toLowerCase())) throw new Bad(`There is already a connection called ${v.name}`)
  if (AGENTS[a].api) {
    Object.assign(v, { url: a === 'compat' ? checkUrl(url) : undefined, m: String(m || '').trim(), cap: price(cap), pin: price(pin), pout: price(pout) })
    if (v.m && !MODEL.test(v.m)) throw new Bad('The model name is not valid')
    if ((v.pin === undefined) !== (v.pout === undefined)) throw new Bad('Enter both prices, for input and for output')
    if (v.cap !== undefined && v.pin === undefined && a === 'compat') throw new Bad('A cap needs the prices, so Agent Flow can count what is spent')
  }
  return put(db.logins, id, v, 'a connection')
}
// What is on this computer itself: Claude has the empty id, the others their type.
export const OWN = { '': 'claude', codex: 'codex', codearts: 'codearts' }
export const ownName = a => db.own[a]?.name || `${AGENTS[a].name} on this computer`
export const isOff = a => !!db.own[a]?.off
export function saveOwn(a, v) {
  if (v.name !== undefined) v = { ...v, name: title(v.name, 'connection') }
  if (v.name && [...db.logins.map(x => x.name), ...Object.values(OWN).filter(x => x !== a && !isOff(x)).map(ownName)].some(x => x.toLowerCase() === v.name.toLowerCase())) throw new Bad(`There is already a connection called ${v.name}`)
  db.own[a] = { ...db.own[a], ...v }
  save()
}
export function noteLogin(id, v) { const x = db.logins.find(x => x.id === id); if (x) { Object.assign(x, v); save() } }
export function checkLoginFree(id) {
  const who = usersOf(id)
  if (who.length) throw new Bad(`Still used by ${who.slice(0, 6).join(', ')}. Choose another connection there first.`)
}
// Everything that works through a connection: agents, leads and boxes, also those in saved flows.
function users(id) {
  const a = Object.hasOwn(OWN, id) && OWN[id], hit = x => a ? (x.a || 'claude') === a && !x.l : x.l === id
  return [...db.agents.filter(hit).map(x => ({ x, name: `the agent ${x.name}` })), ...db.projects.flatMap(p => [...(hit(p.boss || {}) ? [{ x: p.boss ||= {}, lead: true, name: `the lead of ${p.name}` }] : []),
    ...Object.entries({ '': p.flow, ...p.flows }).flatMap(([k, f]) => f.n.filter(n => !staff(n.g) && hit(n)).map(n => ({ x: n, name: `${n.t} in ${k ? `the saved flow ${k}` : p.name}` })))])]
}
export const usersOf = id => [...new Set(users(id).map(u => u.name))]
const USUAL = { claude: 'sonnet', codex: 'gpt-6.2-sol', codearts: 'default', openai: 'gpt-6.2-sol' }
const usual = x => x.m || USUAL[x.a] || x.models?.[0]
// Gives everything that uses one connection to another. The model stays when both are of the same type and not an API.
export function moveUsers(id, to) {
  const own = Object.hasOwn(OWN, to) && !isOff(OWN[to]), x = own ? { a: OWN[to] } : db.logins.find(x => x.id === to)
  if (!x || to === id) throw new Bad('Choose the connection that takes over')
  const m = usual(x)
  if (!m) throw new Bad(`Choose a usual model for ${x.name} first`)
  for (const u of users(id)) {
    const same = (u.x.a || 'claude') === x.a && !AGENTS[x.a].api
    Object.assign(u.x, { a: x.a, m: same && u.x.m || m, l: own ? undefined : x.id })
  }
  save()
}
// Who does the work of a new project once Claude on this computer is off the list.
export function spare() {
  const x = [...db.logins.filter(x => x.a === 'claude'), ...db.logins.filter(x => x.a !== 'claude' && usual(x)), ...(isOff('codearts') ? [] : [{ a: 'codearts' }])][0]
  return isOff('claude') && x ? { a: x.a, m: usual(x), l: x.id } : { a: 'claude', m: 'sonnet' }
}
export function removeLogin(id) { db.logins = db.logins.filter(x => x.id !== id); save() }
export function saveAgent({ id, name, a, m, p, max, l }) {
  const v = { name: title(name, 'agent'), a, m, p: String(p || '').slice(0, 20_000), max: Math.min(5, Math.max(1, Math.round(Number(max)) || 2)) }
  if (!Object.hasOwn(AGENTS, a)) throw new Bad('Choose what the agent runs on')
  v.l = login(a, l)
  if (typeof m !== 'string' || !MODEL.test(m)) throw new Bad('The model name is not valid')
  return put(db.agents, id, v, 'an agent')
}
export function savePool({ id, name, members }) {
  const v = { name: title(name, 'pool'), members: [...new Set(Array.isArray(members) ? members : [])].filter(m => db.agents.some(x => x.id === m)) }
  if (!v.members.length) throw new Bad('Choose at least one agent for the pool')
  return put(db.pools, id, v, 'a pool')
}
function detach(g, { a, m, l }) {
  for (const p of db.projects) for (const f of [p.flow, ...Object.values(p.flows || {})]) for (const n of f.n) if (n.g === g) { Object.assign(n, { a, m, l }); delete n.g }
}
export function removePool({ id }) {
  const s = staff('p:' + id)
  if (s) detach('p:' + id, s.pool[0])
  db.pools = db.pools.filter(x => x.id !== id)
  save()
}
export function removeAgent({ id }) {
  const x = db.agents.find(x => x.id === id)
  if (!x) return
  detach('a:' + id, x)
  for (const p of [...db.pools]) if (p.members.length === 1 && p.members[0] === id) removePool(p); else p.members = p.members.filter(m => m !== id)
  db.agents = db.agents.filter(x => x.id !== id)
  save()
}
export function saveBoss({ pid, a = 'claude', m, p, l }) {
  if (!Object.hasOwn(AGENTS, a)) throw new Bad('Choose what the lead runs on')
  if (typeof m !== 'string' || !MODEL.test(m)) throw new Bad('The model name for the lead is not valid')
  const boss = project(pid).boss = { ...project(pid).boss, a, m, l: login(a, l, 'the lead'), p: String(p || '').slice(0, 20_000) }
  save()
  return boss
}
// A new conversation: the supervisor stops continuing its old session. Earlier rounds stay in the history.
export function newChat({ pid }) {
  const boss = project(pid).boss = { m: 'sonnet', p: '', ...project(pid).boss, since: Date.now() }
  save()
  return boss
}
export function saveFlow({ pid, flow, name }) {
  const p = project(pid)
  // With a name it is only kept as a flow to open later. The team of the project stays as it is.
  if (name === undefined) p.flow = checkFlow(flow, false)
  else p.flows = { ...p.flows, [title(name, 'flow')]: checkFlow(flow, false) }
  save()
  return { flows: p.flows }
}

// ---------- memory: a folder of ordinary files per project ----------
export const MAIN = 'memory.md'
const FILE_MAX = 10_000_000, FILES_MAX = 200
const KINDS = { text: 'md txt json jsonl csv tsv yaml yml toml ini log html xml css js mjs ts tsx jsx py rb go rs java sql sh', image: 'png jpg jpeg gif webp', pdf: 'pdf' }
const ext = name => path.extname(name).slice(1).toLowerCase()
export const kind = name => Object.keys(KINDS).find(k => KINDS[k].split(' ').includes(ext(name))) || 'other'
export function memoryDir(pid) {
  const dir = path.join(folder(pid), 'memory'), old = path.join(folder(pid), MAIN)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    if (fs.existsSync(old)) fs.renameSync(old, path.join(dir, MAIN)) // from when memory was one file
  }
  return dir
}
export function memoryFile(pid, raw) {
  const name = String(raw || '').normalize('NFC').trim()
  if (!name || name.length > 120 || /^\.|[/\\\0-\x1f:]/.test(name)) throw new Bad('That file name cannot be used')
  const f = path.join(memoryDir(pid), name), st = fs.lstatSync(f, { throwIfNoEntry: false })
  if (st && !st.isFile()) throw new Bad('Only regular files can be opened')
  return { name, f, st }
}
export const memoryFiles = pid => {
  const dir = memoryDir(pid)
  return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isFile() && !d.name.startsWith('.') && !d.name.endsWith('.tmp')).map(d => {
    const st = fs.statSync(path.join(dir, d.name))
    return { name: d.name, kind: kind(d.name), size: st.size, at: st.mtimeMs }
  }).sort((a, b) => (b.name === MAIN) - (a.name === MAIN) || a.name.localeCompare(b.name, 'th'))
}
const readText = (pid, name) => { const { f, st } = memoryFile(pid, name); return st ? fs.readFileSync(f, 'utf8') : '' }
export const memory = pid => readText(pid, MAIN)
export function saveMemory({ pid, name = MAIN, text, b64, was, fresh }) {
  const { name: n, f, st } = memoryFile(pid, name), data = b64 === undefined ? String(text ?? '') : Buffer.from(String(b64), 'base64')
  if (fresh && st) throw new Bad(`${n} already exists`)
  if (!st && memoryFiles(pid).length >= FILES_MAX) throw new Bad(`Memory holds at most ${FILES_MAX} files`)
  if (was !== undefined && was !== readText(pid, n)) throw new Bad('An agent or another program just changed this file. Open it again before editing')
  if (Buffer.byteLength(data) > FILE_MAX) throw new Bad('The file is larger than 10 MB')
  writeFile(f, data)
  return { name: n }
}
export function removeMemory({ pid, name }) {
  const { name: n, f, st } = memoryFile(pid, name)
  if (!st) throw new Bad('File not found')
  fs.mkdirSync(path.join(DATA, 'trash'), { recursive: true, mode: 0o700 })
  fs.renameSync(f, path.join(DATA, 'trash', `${Date.now()}-${n}`))
}
export function remember(pid, facts, by) {
  const day = new Date().toLocaleDateString('sv-SE'), kept = []
  for (const x of facts) {
    const fact = x.text.replace(/\s+/g, ' ').trim().slice(0, 500), file = /^[^.][^/\\:]{0,80}\.md$/.test(x.file) ? x.file : MAIN
    const m = readText(pid, file)
    if (!fact || memoryFiles(pid).some(o => o.kind === 'text' && o.size < MEMORY_MAX && readText(pid, o.name).includes(fact)) || m.length > MEMORY_MAX - 5000) continue
    writeFile(memoryFile(pid, file).f, `${m}${m && !m.endsWith('\n') ? '\n' : ''}- ${fact} (${by}, ${day})\n`)
    kept.push(file === MAIN ? fact : `${fact} (${file})`)
  }
  return kept
}
// What agents are told about the files next to the main one: enough to know which to open.
export const memoryIndex = pid => memoryFiles(pid).filter(x => x.name !== MAIN).slice(0, 80).map(x => {
  const first = x.kind === 'text' && x.size < MEMORY_MAX ? readText(pid, x.name).split('\n').find(l => l.trim())?.trim().slice(0, 100) : ''
  return `- ${x.name}${first ? `: ${first}` : ''}`
}).join('\n')

// ---------- conversations with the APIs, which keep none themselves ----------
const talkFile = id => { if (!/^\w+$/.test(id)) throw new Bad('Invalid conversation'); return path.join(DATA, 'talks', `${id}.json`) }
const MAX_TALK = 600_000
export function saveTalk(v) { const id = newId() + newId(); writeFile(talkFile(id), JSON.stringify(v)); return id }
// A long one starts afresh from the results so far, before it no longer fits the model or costs too much to send again.
export function loadTalk(id, m) {
  const f = talkFile(id)
  if (!fs.existsSync(f) || fs.statSync(f).size > MAX_TALK) return null
  const v = readJson(f, null)
  return v?.m === m ? v.history : null
}
export function cleanTalks() {
  const dir = path.join(DATA, 'talks')
  if (fs.existsSync(dir)) for (const x of fs.readdirSync(dir)) if (Date.now() - fs.statSync(path.join(dir, x)).mtimeMs > 30 * 86_400_000) fs.rmSync(path.join(dir, x))
}
export const usage = () => readJson(path.join(DATA, 'usage.json'), {})
export const saveUsage = u => writeFile(path.join(DATA, 'usage.json'), JSON.stringify(u, null, 1))

// ---------- runs ----------
const runFile = (pid, id) => { if (!/^[\w-]+$/.test(id)) throw new Bad('Invalid run id'); return path.join(folder(pid), 'runs', `${id}.json`) }
export const saveRun = r => writeFile(runFile(r.pid, r.id), JSON.stringify(r, null, 1))
export const loadRun = (pid, id) => { const r = readJson(runFile(pid, id), null); if (!r) throw new Bad('Run not found'); return r }
// What a box sent and got back, one step per line, next to the run it belongs to.
const MAX_STEP = 30_000, MAX_TRACE = 5_000_000
const traceFile = (pid, id, node) => { if (!/^\d+$/.test(node)) throw new Bad('Box not found'); return runFile(pid, id).replace(/\.json$/, `.${node}.jsonl`) }
export function addStep(pid, id, node, step) {
  const f = traceFile(pid, id, node), text = String(step.text ?? '')
  if (fs.existsSync(f) && fs.statSync(f).size > MAX_TRACE) return
  fs.appendFileSync(f, JSON.stringify({ at: Date.now(), ...step, text: text.slice(0, MAX_STEP), cut: text.length > MAX_STEP || undefined }) + '\n', { mode: 0o600 })
}
export function steps(pid, id, node, from) {
  let s = ''
  try { s = fs.readFileSync(traceFile(pid, id, node), 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
  return s.split('\n').slice(0, -1).slice(Number(from) || 0).map(l => { try { return JSON.parse(l) } catch { return { k: 'info', text: '' } } })
}
export function loadRuns(pid) {
  let names = []
  try { names = fs.readdirSync(path.join(folder(pid), 'runs')).filter(f => f.endsWith('.json')) } catch (e) { if (e.code !== 'ENOENT') throw e }
  return names.flatMap(f => { try { return [loadRun(pid, f.slice(0, -5))] } catch (e) { console.error(e.message); return [] } })
}
