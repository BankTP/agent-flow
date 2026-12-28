// Connections: the accounts and services agents work with. Several of each kind can live side by side.
// Claude and Codex: an extra one has a configuration folder of its own (CLAUDE_CONFIG_DIR, CODEX_HOME), and signing in happens in their own program. No password or token passes through here.
// CodeArts, OpenAI and compatible services: the key goes from the form straight into the macOS Keychain, and from there only to the process that does the work.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { AGENTS, codeartsModels, env, exec, refused, worker } from './agents.mjs'
import * as store from './store.mjs'
const { Bad } = store

export const events = new EventEmitter()
const FRESH = 4 * 60_000, seen = new Map() // connection id -> what is known about it
const OPENAI = process.env.AGENT_FLOW_OPENAI_URL || 'https://api.openai.com/v1'
// What is set up on this computer itself, without a connection of its own.
const OWN = Object.entries(store.OWN).map(([id, a]) => ({ id, a, own: true }))
const own = () => OWN.filter(x => !store.isOff(x.a)).map(x => ({ ...x, name: store.ownName(x.a), renamed: !!store.all().own[x.a]?.name }))
const every = () => [...own(), ...store.all().logins], find = id => every().find(x => x.id === id)
const dirOf = id => path.join(store.DATA, 'logins', id)
const idOf = n => n.l || OWN.find(x => x.a === n.a)?.id
export const nameOf = n => find(idOf(n))?.name || 'a removed connection'
const put = (id, v) => { seen.set(id, { ...seen.get(id), ...v }); events.emit('change', list()) }

// ---------- keys, in the Keychain ----------
const place = (x, part) => x.id === 'codearts' ? ['agent-flow-codearts', `CODEARTS_CLI_${part}`] : ['agent-flow-connection', part ? `${x.id}-${part}` : x.id]
const parts = x => x.a === 'codearts' ? ['AK', 'SK'] : AGENTS[x.a].api ? [''] : []
async function secret(x, part = '') {
  const [s, a] = place(x, part), r = await exec('security', ['find-generic-password', '-s', s, '-a', a, '-w'], { timeout: 20_000 })
  return r.code === 0 ? r.out.trim() : ''
}
async function keepSecret(x, part, value) {
  const [s, a] = place(x, part)
  // Through stdin, so the key never shows in the list of running programs.
  await exec('security', ['-i'], { timeout: 20_000, input: `add-generic-password -U -s "${s}" -a "${a}" -w "${value}"\n` })
  if (await secret(x, part) !== value) throw new Bad('The Keychain did not keep the key. Unlock it and try again')
}
const cleanKey = v => { const k = String(v || '').trim(); if (k && !/^[\x21\x23-\x26\x28-\x5b\x5d-\x7e]{1,1000}$/.test(k)) throw new Bad('That does not look like a key. Copy it again, without spaces or quotes'); return k }

// ---------- what a job needs to run ----------
// A key or token from the environment would win over the login that was chosen, so those are left out.
const envOf = x => x.own ? undefined
  : x.a === 'claude' ? { CLAUDE_CONFIG_DIR: dirOf(x.id), ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined, CLAUDE_CODE_OAUTH_TOKEN: undefined }
    : { CODEX_HOME: dirOf(x.id), OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined, CODEX_ACCESS_TOKEN: undefined }
export async function connect(n) {
  const x = find(idOf(n))
  if (!x || x.a !== n.a) throw Error('The connection of this agent was removed. Choose another one.')
  if (x.a === 'codearts') return x.own ? {} : { env: { CODEARTS_CLI_AK: await secret(x, 'AK'), CODEARTS_CLI_SK: await secret(x, 'SK') } }
  if (!AGENTS[x.a].api) return { env: envOf(x) }
  const full = over(x, n.m)
  if (full) throw Error(full)
  const key = x.key ? await secret(x) : ''
  if (x.key && !key) throw Error(`The key of "${x.name}" is not in the Keychain. Open Connections and enter it again`)
  return { url: x.a === 'openai' ? OPENAI : x.url, key }
}

// ---------- money, for services that bill by use ----------
// US dollars per million tokens: input, input read from cache, input written to cache, output. From https://developers.openai.com/api/docs/pricing, December 2026.
const PRICES = { 'gpt-6.3-astra': [8, .4, 10, 40], 'gpt-6.2-sol': [2, .1, 2.5, 10], 'gpt-6.1-terra': [1, .05, 1.25, 5], 'gpt-6-luna': [.1, .01, .125, .5] }
const LONG = 272_000
const month = () => new Date().toLocaleDateString('sv-SE').slice(0, 7)
const usage = store.usage(), spent = id => usage[id]?.[month()] || { usd: 0, in: 0, out: 0 }
const priceOf = (x, m) => x.pin !== undefined ? [x.pin, x.pin, x.pin, x.pout] : x.a === 'openai' && PRICES[m]
function over(x, m) {
  if (x.cap === undefined) return ''
  if (!priceOf(x, m)) return `"${x.name}" has a monthly cap, but the price of ${m} is not known. Enter the prices in the connection, or remove the cap`
  return spent(x.id).usd >= x.cap ? `The monthly cap of $${x.cap} for "${x.name}" is reached, so the work stopped. Raise the cap under Connections to go on` : ''
}
// Counts what one request used. Answers with the reason to stop once the cap is reached.
export function spend(n, u) {
  const x = store.all().logins.find(x => x.id === n.l)
  if (!x) return ''
  const p = priceOf(x, n.m), s = spent(x.id), long = x.a === 'openai' && x.pin === undefined && u.in > LONG
  const usd = p ? ((u.in - u.cached - u.made) * p[0] + u.cached * p[1] + u.made * p[2]) * (long ? 2 : 1) / 1e6 + u.out * p[3] * (long ? 1.5 : 1) / 1e6 : 0
  ;(usage[x.id] ||= {})[month()] = { usd: s.usd + usd, in: s.in + u.in, out: s.out + u.out, ...((s.free || !p) && { free: true }) }
  store.saveUsage(usage)
  events.emit('change', list())
  return over(x, n.m)
}

// ---------- state ----------
// "Current session: 48% used · ... · resets Dec 28 at 7:10pm (Asia/Bangkok)"
export function readUsage(text, now = Date.now()) {
  return [...String(text).matchAll(/^Current (session|week)(?: \(([^)\n]+)\))?: (\d+(?:\.\d+)?)% used([^\n]*)/gm)].map(([, kind, what, used, rest]) => {
    const t = rest.match(/resets (?:([A-Z][a-z]{2} \d{1,2})(?:, (\d{4}))? at )?(\d{1,2})(?::(\d{2}))?(am|pm)/)
    let at = null
    if (t) {
      const [, day, year, h, m = '00', half] = t, d = new Date(now)
      const text = y => `${day ? `${day}, ${y}` : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${y}`} ${h}:${m} ${half}`
      at = new Date(text(year || d.getFullYear())).getTime()
      if (at < now - 60_000 && !year) at = day ? new Date(text(d.getFullYear() + 1)).getTime() : at + 86_400_000
    }
    return { k: kind === 'session' ? 'five_hour' : !what || /^all/i.test(what) ? 'seven_day' : `week ${what}`, used: Number(used), at: at || null }
  })
}
// Claude Code reports the limits with every reply, so the numbers follow the work without asking again.
export function note(id = '', info) {
  const w = info?.unifiedWindows
  if (!w) return
  const limits = new Map((seen.get(id)?.limits || []).map(x => [x.k, x]))
  for (const k of ['five_hour', 'seven_day']) if (typeof w[k]?.utilization === 'number') limits.set(k, { k, used: Math.round(w[k].utilization * 100), at: w[k].resetsAt ? w[k].resetsAt * 1000 : null })
  put(id, { ok: true, limits: [...limits.values()], at: Date.now() })
}
async function status(x) {
  if (x.a === 'codex') {
    const r = await exec('codex', ['login', 'status'], { cwd: store.DATA, timeout: 30_000, env: envOf(x) })
    return { ok: r.code === 0, gone: !!r.missing, why: r.missing ? 'codex not found' : undefined }
  }
  if (x.a === 'codearts') {
    const r = await exec('codearts', ['models'], { timeout: 30_000, env: (await connect({ a: x.a, l: x.own ? '' : x.id })).env }), why = refused(r.out) || refused(r.err), ok = r.code === 0 && !why && codeartsModels(r.out).length > 0 // it ends with 0 even when it refuses, so only a list of models counts
    return { ok, gone: !!r.missing, why: r.missing ? 'codearts not found' : why ? /^key/.test(why) ? 'Needs an access key' : why : ok ? undefined : 'Did not answer with its models' }
  }
  const r = await exec('claude', ['auth', 'status', '--json'], { cwd: store.DATA, timeout: 30_000, env: envOf(x) })
  try { const j = JSON.parse(r.out); return { ok: !!j.loggedIn, email: j.email || '', plan: j.subscriptionType || (j.loggedIn ? j.authMethod : '') || '' } } catch { return { ok: false, why: r.missing ? 'claude not found' : 'No answer from claude' } }
}
const busy = new Set()
async function look(id) {
  const x = find(id)
  if (!x || AGENTS[x.a].api || busy.has(id)) return
  busy.add(id)
  try {
    const s = await status(x)
    let limits = []
    if (s.ok && x.a === 'claude') { // "/usage" is answered by Claude Code itself. It uses no model and no quota.
      const r = await exec('claude', ['-p', '/usage', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config'], { cwd: store.DATA, timeout: 60_000, input: '', env: envOf(x) })
      try { limits = readUsage(JSON.parse(r.out).result) } catch {}
    }
    if (find(id)) put(id, { why: undefined, ...s, limits, at: Date.now() })
  } catch (e) { console.error(e) } finally { busy.delete(id) }
}
export function list() {
  return every().map(x => {
    const { email, plan, ok, why, gone, limits = [], at } = seen.get(x.id) || {}
    if (AGENTS[x.a].api) {
      const s = spent(x.id), d = new Date()
      return { ...x, ok: seen.get(x.id)?.ok ?? true, why, spent: s, limits: x.cap === undefined ? [] : [{ k: 'cap', used: x.cap ? Math.min(100, Math.round(s.usd / x.cap * 100)) : 100, at: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() }] }
    }
    const twin = !x.own && email && every().find(y => y.id !== x.id && seen.get(y.id)?.email === email)
    return { ...x, email, plan, ok, why, gone, limits, at, ...(twin && { same: twin.name }) }
  })
}
export function refresh(force) {
  for (const x of list()) if (force || !x.at || Date.now() - x.at > FRESH) look(x.id)
  return list()
}

// ---------- adding, testing, removing ----------
export async function save(b) {
  const old = find(b.id), a = old?.a || b.a || 'claude', key = cleanKey(b.key), key2 = cleanKey(b.key2)
  if (b.id && !old) throw new Bad('This connection no longer exists')
  if (a === 'codearts' && !!key !== !!key2) throw new Bad('Enter both parts of the key, AK and SK')
  if (['codearts', 'openai'].includes(a) && !old && !key) throw new Bad('Enter the key first')
  if (old?.own) {
    if (b.name !== undefined) store.saveOwn(a, { name: b.name })
    if (a !== 'codearts') { events.emit('change', list()); return { id: old.id } }
    if (key) { await keepSecret(old, 'AK', key); await keepSecret(old, 'SK', key2) }
    look(old.id)
    return { id: old.id }
  }
  // Another address must not get the key that was meant for the first one.
  if (old?.key && a === 'compat' && !key && new URL(store.checkUrl(b.url)).origin !== new URL(old.url).origin) throw new Bad('The address leads to another server, so enter its key again')
  const r = store.saveLogin({ ...b, a }), x = find(r.id)
  if (['claude', 'codex'].includes(a)) fs.mkdirSync(dirOf(r.id), { recursive: true, mode: 0o700 })
  if (key) try {
    if (a === 'codearts') { await keepSecret(x, 'AK', key); await keepSecret(x, 'SK', key2) } else await keepSecret(x, '', key)
    store.noteLogin(r.id, { key: true })
    seen.delete(r.id)
  } catch (e) { if (!old) store.removeLogin(r.id); throw e }
  if (a === 'codearts') look(r.id)
  events.emit('change', list())
  return r
}
export function restore({ a }) {
  if (!Object.values(store.OWN).includes(a)) throw new Bad('This is not on this computer')
  store.saveOwn(a, { off: false })
  events.emit('change', refresh(true))
}
// Asks for the list of models and tries the chosen one, tools included. That is one or two very small paid requests.
export async function test({ id = '', m }) {
  const x = find(id)
  if (!x) throw new Bad('This connection no longer exists')
  if (!AGENTS[x.a].api) { await look(id); const s = list().find(y => y.id === id); return { ok: s.ok, why: s.ok ? undefined : s.why || 'Not signed in' } }
  const model = m || x.m || '', n = { a: x.a, l: id, m: model }
  let conn
  try { conn = await connect(n) } catch (e) { return { ok: false, why: e.message } }
  const c = worker({ test: true, kind: x.a, ...conn, model, dir: path.dirname(store.DATA) })
  let models, why = '', end
  await exec(c.bin, c.args, { cwd: store.DATA, input: c.input, timeout: 120_000, onEvent: e => { if (e.type === 'models') { models = e.models; why = e.why } if (e.type === 'use') spend(n, e); if (e.type === 'result') end = e } })
  const out = { ok: !!end && !end.error, why: end ? end.error : 'No answer within two minutes', models: models || [], listed: !why, tools: end?.tools ?? null }
  if (models?.length) store.noteLogin(id, { models })
  if (out.ok && model) store.noteLogin(id, { can: { ...x.can, [model]: out.tools } })
  put(id, { ok: out.ok, why: out.why })
  return out
}
// Opens Terminal with the program's own sign-in for this connection, then watches until it is signed in.
const quote = s => `'${String(s).replace(/'/g, `'\\''`)}'`
const watching = new Set()
export function signIn({ id = '' }) {
  const x = find(id)
  if (!x || !['claude', 'codex'].includes(x.a)) throw new Bad('This connection has no sign-in')
  const file = path.join(store.DATA, 'logins', `sign-in${id && '-' + id}.command`), vars = envOf(x) || {}
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, `#!/bin/bash
export PATH=${quote(env.PATH)}
${Object.entries(vars).map(([k, v]) => v === undefined ? `unset ${k}\n` : `export ${k}=${quote(v)}\n`).join('')}clear
echo ${quote(`Sign in to ${AGENTS[x.a].name} for "${x.name}" in Agent Flow.`)}
echo "The browser opens next. Check there that it shows the account you want before you approve."
echo
${x.a === 'claude' ? 'claude auth login' : 'codex login'} && echo && echo "Done. You can close this window."
`, { mode: 0o700 })
  if (process.platform === 'darwin') spawn('open', [file], { stdio: 'ignore' }).on('error', () => {})
  if (!watching.has(id)) {
    watching.add(id)
    let left = 100
    const t = setInterval(async () => {
      const before = seen.get(id), s = find(id) ? await status(x).catch(() => null) : null
      if ((s?.ok && (!before?.ok || before.email !== s.email)) || !find(id) || --left < 0) { clearInterval(t); watching.delete(id); if (s?.ok) look(id) }
    }, 4000)
    t.unref()
  }
  return { file }
}
// With "to", everything that uses this connection moves to that one first.
export async function remove({ id, to }) {
  const mine = find(id)
  if (!mine) throw new Bad('This connection no longer exists')
  if (to !== undefined) store.moveUsers(id, to)
  if (mine.own) { // only off the list: the sign-in and the key on this computer stay as they are
    store.checkLoginFree(id)
    store.saveOwn(mine.a, { off: true })
    return events.emit('change', list())
  }
  const x = store.all().logins.find(x => x.id === id)
  if (!x) throw new Bad('This connection no longer exists')
  store.checkLoginFree(id)
  // Signing out removes what the program itself keeps for this folder in the Keychain.
  if (x.a === 'claude') await exec('claude', ['auth', 'logout'], { cwd: store.DATA, timeout: 30_000, env: envOf(x) })
  if (x.a === 'codex') await exec('codex', ['logout'], { cwd: store.DATA, timeout: 30_000, env: envOf(x) })
  for (const p of x.key ? parts(x) : []) { const [s, a] = place(x, p); await exec('security', ['delete-generic-password', '-s', s, '-a', a], { timeout: 20_000 }) }
  store.checkLoginFree(id)
  store.removeLogin(id)
  fs.rmSync(dirOf(id), { recursive: true, force: true })
  fs.rmSync(path.join(store.DATA, 'logins', `sign-in-${id}.command`), { force: true })
  seen.delete(id)
  events.emit('change', list())
}
