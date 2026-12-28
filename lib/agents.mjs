// How each CLI is started, resumed and read.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HOME = os.homedir()
export const env = {
  ...process.env,
  NO_COLOR: '1',
  PATH: [process.env.PATH, path.dirname(process.execPath), path.join(HOME, '.local/bin'), path.join(HOME, '.codeartsdoer/installers'), '/opt/homebrew/bin', '/usr/local/bin'].join(':'),
}
// CodeArts runs unattended only with an access key. codearts-key.command keeps it in the macOS Keychain,
// and it is handed to the codearts process alone.
function codeartsKey() {
  const get = name => env[name] || spawnSync('security', ['find-generic-password', '-s', 'agent-flow-codearts', '-a', name, '-w'], { env, encoding: 'utf8', timeout: 10_000 }).stdout?.trim()
  const names = ['CODEARTS_CLI_AK', 'CODEARTS_CLI_SK'], found = names.map(n => [n, get(n)])
  return found.every(([, v]) => v) ? Object.fromEntries(found) : {}
}
// codearts exits with 0 even when it refuses to work.
export const refused = out => {
  if (/^[\s│●]*(Error:[^\n]*\s+)?Authentication failed/i.test(out)) return 'key missing or not valid. Open codearts-key.command to enter it'
  if (/^[\s│●]*(Error:[^\n]*\s+)?Folder not trusted/i.test(out)) return 'CodeArts does not trust this folder yet. Open Terminal in it and run codearts once'
}
export const codeartsModels = out => [...new Set(plain(out).split('\n').map(l => l.trim().split(/\s+/)[0]).filter(l => /^[A-Za-z0-9][\w.-]*\/[\w.\-/:]+$/.test(l)))]
const jsonLines = out => out.split('\n').flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } })

// Each CLI line becomes steps the window can show: k is info, think, say, tool, result, usage or error.
const flat = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x.text ?? `[${x.type}]`).join('\n') : c == null ? '' : JSON.stringify(c)
function claudeSteps(e) {
  const blocks = Array.isArray(e.message?.content) ? e.message.content : []
  if (e.type === 'system' && e.subtype === 'init') return [{ k: 'info', text: `Model ${e.model}` }]
  if (e.type === 'assistant') return blocks.flatMap(b =>
    b.type === 'thinking' ? [{ k: 'think', text: b.thinking || '' }] : b.type === 'redacted_thinking' ? [{ k: 'think', text: '' }]
      : b.type === 'text' ? [{ k: 'say', text: b.text }] : b.type === 'tool_use' ? [{ k: 'tool', name: b.name, text: JSON.stringify(b.input, null, 1) }] : [])
  if (e.type === 'user') return blocks.filter(b => b.type === 'tool_result').map(b => ({ k: 'result', bad: !!b.is_error, text: flat(b.content) }))
  if (e.type === 'result') {
    const u = e.usage || {}
    if (!u.output_tokens) return []
    return [{ k: 'usage', in: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), out: u.output_tokens || 0 }]
  }
  return []
}
function codexSteps(e) {
  const i = e.item || {}
  if (e.type === 'turn.completed') return [{ k: 'usage', in: e.usage?.input_tokens || 0, out: e.usage?.output_tokens || 0 }]
  if (e.type !== 'item.completed') return []
  if (i.type === 'reasoning') return [{ k: 'think', text: i.text || '' }]
  if (i.type === 'agent_message') return [{ k: 'say', text: i.text || '' }]
  if (i.type === 'command_execution') return [{ k: 'tool', name: 'command', text: i.command || '' }, { k: 'result', bad: !!i.exit_code, text: i.aggregated_output || '' }]
  const { id, type, ...rest } = i
  return [{ k: 'tool', name: type || '', text: JSON.stringify(rest, null, 1) }]
}

// OpenAI and compatible services are plain APIs, so our own worker gives them hands: tools to read, search and edit files.
// It runs in a process that Node itself keeps away from every file outside the project folder.
const LIB = path.dirname(fileURLToPath(import.meta.url)), can = f => process.allowedNodeEnvironmentFlags.has(f)
export function worker(job) {
  const read = [LIB, job.dir, job.memory].filter(Boolean)
  return { bin: process.execPath, input: JSON.stringify(job),
    args: [...(can('--permission') ? ['--permission', ...read.map(d => `--allow-fs-read=${d}`), ...(job.write ? [`--allow-fs-write=${job.dir}`] : []), ...(can('--allow-net') ? ['--allow-net'] : [])] : []), path.join(LIB, 'worker.mjs')] }
}
function workerSteps(e) {
  if (e.type === 'tool') return [{ k: 'tool', name: e.name, text: e.text }]
  if (e.type === 'tool_result') return [{ k: 'result', bad: e.bad, text: e.text }]
  if (e.type === 'sum') return [{ k: 'usage', in: e.in, out: e.out }]
  return ['think', 'say', 'info'].includes(e.type) ? [{ k: e.type, text: e.text }] : []
}
const api = name => ({
  name, api: true, resumes: true,
  command: (n, { dir, prompt, memory, conn, history }) => worker({ kind: n.a, url: conn.url, key: conn.key, model: n.m, prompt, dir, memory, write: !!n.w, history }),
  read: out => { const j = jsonLines(out).findLast(e => e.type === 'result'); return j ? { text: j.text || '', error: j.error, lost: j.lost, history: j.history } : { text: '' } },
  steps: workerSteps,
})

export const AGENTS = {
  claude: {
    name: 'Claude',
    resumes: true,
    command: (n, { session, memory }) => ({
      args: ['-p', '--output-format', 'stream-json', '--verbose', `--add-dir=${memory}`,
        // Memory files are for reading; new facts come back in the reply and are filed by the app.
        '--settings', JSON.stringify({ showThinkingSummaries: true, permissions: { deny: [`Edit(/${memory}/**)`] } }), '--model', n.m, '--permission-prompts', 'none', '--strict-mcp-config',
        ...(n.w ? ['--permission-mode', 'acceptEdits'] : ['--tools=Read,Glob,Grep']),
        ...(session ? ['--resume', session] : [])],
      stdin: true,
    }),
    read: out => {
      const j = jsonLines(out).findLast(e => e.type === 'result')
      if (!j) return { text: '' }
      const session = j.session_id
      return j.is_error ? { error: String(j.result || j.errors?.join('\n') || 'Claude reported an error'), lost: j.startup_failure_reason === 'resume_target_not_found' || /No conversation found/.test(j.errors), session } : { text: String(j.result ?? '').trim(), session }
    },
    steps: claudeSteps,
  },
  codex: {
    name: 'Codex',
    resumes: true,
    command: (n, { dir, file, session }) => ({
      args: ['exec', '--model', n.m, '--sandbox', n.w ? 'workspace-write' : 'read-only', '--skip-git-repo-check',
        '-C', dir, '--json', '-o', file, ...(session ? ['resume', session] : []), '-'],
      stdin: true,
    }),
    read: (out, file) => {
      const ev = jsonLines(out), session = ev.find(e => e.type === 'thread.started')?.thread_id
      const failed = ev.findLast(e => e.type === 'turn.failed')
      if (failed) return { error: String(failed.error?.message || 'Codex failed'), session }
      let text = ''
      try { text = fs.readFileSync(file, 'utf8').trim() } catch {}
      return { text, session }
    },
    steps: codexSteps,
  },
  codearts: {
    name: 'CodeArts',
    // The manual does not say how to read the session id back, so answers go in with a fresh prompt.
    resumes: false,
    command: (n, { prompt }) => ({
      args: ['run', ...(n.w ? ['--agent', 'build', '--auto'] : ['--agent', 'plan']),
        ...(n.m === 'default' ? [] : ['--model', n.m]), prompt],
    }),
    read: (out, file, err) => { const error = refused(out) || (!out.trim() && refused(err)); return error ? { error } : { text: out.trim() } },
  },
  openai: api('OpenAI'),
  compat: api('Compatible API'),
}

const plain = s => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
export function exec(bin, args, { cwd = HOME, input, timeout = 30 * 60_000, onChild, onEvent, env: more } = {}) {
  return new Promise(resolve => {
    let out = '', err = '', rest = '', timedOut = false
    const child = spawn(bin, args, { cwd, env: bin === 'codearts' ? { ...env, ...(more || codeartsKey()) } : { ...env, ...more }, detached: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
    onChild?.(child)
    const timer = setTimeout(() => { timedOut = true; kill(child) }, timeout)
    child.stdout.setEncoding('utf8').on('data', d => {
      out += d
      if (!onEvent) return
      const lines = (rest + d).split('\n')
      rest = lines.pop()
      jsonLines(lines.join('\n')).forEach(onEvent)
    })
    child.stderr.setEncoding('utf8').on('data', d => { err = (err + d).slice(-20_000) })
    const finish = r => { clearTimeout(timer); resolve({ out: plain(out), err: plain(err), timedOut, ...r }) }
    child.on('error', e => finish({ code: -1, missing: e.code === 'ENOENT', err: e.message }))
    child.on('close', code => { if (onEvent) jsonLines(rest).forEach(onEvent); finish({ code }) })
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input) }
  })
}
export function kill(child) {
  const signal = s => { try { process.kill(-child.pid, s) } catch {} }
  signal('SIGTERM')
  setTimeout(() => { if (child.exitCode === null && child.signalCode === null) signal('SIGKILL') }, 4000).unref()
}

// Asking every CLI takes seconds, so callers at the same moment share one check.
let checking = null
export const health = () => checking ||= check().finally(() => { checking = null })
async function check() {
  const tools = Object.fromEntries(await Promise.all(Object.keys(AGENTS).filter(a => !AGENTS[a].api).map(async a => {
    const r = await exec(a, ['--version'], { timeout: 20_000 })
    return [a, r.code === 0 ? { ok: true, version: (r.out || r.err).trim().split('\n').pop().slice(0, 60) } : { ok: false }]
  })))
  let models = []
  if (tools.codearts.ok) {
    const r = await exec('codearts', ['models'], { timeout: 30_000 })
    const why = refused(r.out) || refused(r.err)
    if (why) tools.codearts = { ok: false, why }
    else if (r.code === 0) models = codeartsModels(r.out)
  }
  return { tools, codeartsModels: models, apiKey: !!process.env.ANTHROPIC_API_KEY }
}
