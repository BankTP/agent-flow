// The file tools that OpenAI and compatible models get. They reach the project folder and, for reading, the project's memory. Nothing else.
import fs from 'node:fs'
import path from 'node:path'

const MAX_FILE = 2_000_000, MAX_OUT = 60_000, MAX_LIST = 500, MAX_HITS = 100, MAX_WALK = 20_000
const SKIP = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.DS_Store'])
const secret = p => /^(\.env(\..+)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|credentials|.*\.(pem|key|p12|pfx|keystore))$/i.test(path.basename(p)) && !/\.(example|sample|template)$/i.test(p)
const inside = (root, p) => p === root || p.startsWith(root + path.sep)

export function fileTools({ dir, memory, write }) {
  const root = fs.realpathSync.native(dir), roots = [root, ...(memory ? [fs.realpathSync.native(memory)] : [])]
  // Links are followed first, so a link that leads out of the folder is refused like any other path outside it.
  const out = (raw, forWrite) => Error(`${raw} is outside the project folder, so it cannot be ${forWrite ? 'changed' : 'opened'}`)
  function at(raw, forWrite) {
    try { return look(raw, forWrite) } catch (e) { throw e.code === 'ERR_ACCESS_DENIED' ? out(raw, forWrite) : e } // the process itself has no access out there either
  }
  function look(raw, forWrite) {
    if (typeof raw !== 'string' || raw.includes('\0')) throw Error('Give a path as text')
    const full = path.resolve(root, raw.trim() || '.')
    let have = full
    const rest = []
    while (!fs.lstatSync(have, { throwIfNoEntry: false })) { rest.unshift(path.basename(have)); have = path.dirname(have) }
    let real
    try { real = path.join(fs.realpathSync.native(have), ...rest) } catch (e) { throw e.code === 'ENOENT' ? Error(`${raw} is a broken link`) : e }
    if (!(forWrite ? [root] : roots).some(r => inside(r, real))) throw out(raw, forWrite)
    if (secret(real) || secret(full)) throw Error(`${raw} may hold passwords or keys, so it is not ${forWrite ? 'changed' : 'sent'}`)
    if (path.relative(root, real).split(path.sep).some(x => x.toLowerCase() === '.git')) throw Error('The .git folder is off limits')
    return real
  }
  const text = f => {
    const st = fs.statSync(f)
    if (st.isDirectory()) throw Error('That is a folder. Use list_files')
    if (!st.isFile()) throw Error('Only regular files can be opened')
    if (st.size > MAX_FILE) throw Error('The file is larger than 2 MB')
    const s = fs.readFileSync(f)
    if (s.subarray(0, 8000).includes(0)) throw Error('This is not a text file')
    return s.toString('utf8')
  }
  const name = f => inside(root, f) ? path.relative(root, f) || '.' : f
  function* walk(start) {
    const todo = [start]
    let n = 0
    while (todo.length) {
      const d = todo.shift()
      for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
        if (SKIP.has(e.name)) continue
        if (++n > MAX_WALK) return
        const f = path.join(d, e.name)
        if (e.isDirectory()) todo.push(f)
        else if (e.isFile()) yield f
      }
    }
  }
  const like = g => { // * stays within one name, ** crosses folders
    const x = String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?|\*|\?/g, m => m === '?' ? '[^/]' : m === '*' ? '[^/]*' : m.endsWith('/') ? '(?:.*/)?' : '.*')
    return new RegExp(`^${x}$`, 'i')
  }
  const match = g => { const re = g && like(g); return f => !re || re.test(path.relative(root, f)) || (!g.includes('/') && re.test(path.basename(f))) }
  const save = (f, s) => {
    if (Buffer.byteLength(s) > MAX_FILE) throw Error('The file would be larger than 2 MB')
    fs.mkdirSync(path.dirname(f), { recursive: true })
    const st = fs.lstatSync(f, { throwIfNoEntry: false }), tmp = `${f}.agent-flow-tmp`
    if (st && !st.isFile()) throw Error('Only regular files can be changed')
    fs.writeFileSync(tmp, s, { mode: st ? st.mode & 0o777 : 0o644, flag: 'wx' })
    try { fs.renameSync(tmp, f) } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
  }
  const str = { type: 'string' }, tool = (about, need, more, run) => ({ about, params: { type: 'object', properties: { ...need, ...more }, required: Object.keys(need), additionalProperties: false }, run })
  const tools = {
    list_files: tool('List the files of the project folder or of a folder in it. A pattern such as **/*.js narrows the list.', {}, { path: str, pattern: str }, x => {
      const out = [], ok = match(x.pattern)
      for (const f of walk(at(x.path || '.'))) { if (ok(f)) out.push(name(f)); if (out.length >= MAX_LIST) { out.push(`[only the first ${MAX_LIST} are shown]`); break } }
      return out.join('\n') || 'No files'
    }),
    read_file: tool('Read a text file. Lines come with their numbers. Give from and lines to read part of a long file.', { path: str }, { from: { type: 'integer' }, lines: { type: 'integer' } }, x => {
      const all = text(at(x.path)).split('\n'), from = Math.max(1, x.from || 1)
      let out = '', i = from - 1
      for (; i < all.length && i < from - 1 + (x.lines > 0 ? x.lines : Infinity) && out.length < MAX_OUT; i++) out += `${i + 1}\t${all[i].slice(0, 4000)}\n`
      return out + (i < all.length ? `[the file has ${all.length} lines. Go on with from: ${i + 1}]` : '')
    }),
    search_files: tool('Find a piece of text in the files, ignoring upper and lower case.', { text: str }, { path: str, pattern: str }, x => {
      const want = String(x.text).toLowerCase(), out = [], ok = match(x.pattern)
      if (!want) throw Error('Give the text to look for')
      for (const f of walk(at(x.path || '.'))) {
        if (!ok(f) || secret(f)) continue
        let s
        try { s = text(f) } catch { continue }
        if (!s.toLowerCase().includes(want)) continue
        for (const [i, l] of s.split('\n').entries()) if (l.toLowerCase().includes(want)) { out.push(`${name(f)}:${i + 1}: ${l.trim().slice(0, 300)}`); if (out.length >= MAX_HITS) return out.join('\n') + `\n[only the first ${MAX_HITS} are shown]` }
      }
      return out.join('\n') || 'Not found'
    }),
  }
  if (write) {
    tools.write_file = tool('Create a file or replace all of its content. Folders are made when needed. Use edit_file for a change in an existing file.', { path: str, content: str }, {}, x => {
      const f = at(x.path, true), was = fs.existsSync(f)
      if (typeof x.content !== 'string') throw Error('Give the content as text')
      if (was) text(f)
      save(f, x.content)
      return `${was ? 'Replaced' : 'Created'} ${name(f)}`
    })
    tools.edit_file = tool('Replace one piece of text in a file. old must match exactly, without line numbers, and occur once.', { path: str, old: str, new: str }, {}, x => {
      const f = at(x.path, true), s = text(f)
      if (!x.old || typeof x.new !== 'string') throw Error('Give old and new as text')
      const n = s.split(x.old).length - 1
      if (n !== 1) throw Error(n ? `old occurs ${n} times. Include more of the text around it` : 'old was not found. Read the file again and copy the text exactly')
      save(f, s.replace(x.old, () => x.new))
      return `Changed ${name(f)}`
    })
  }
  return tools
}
