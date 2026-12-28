// Turns text and recorded steps into HTML. Everything is escaped first, so agent output can never run here.
import { parseAsk } from '/ask.js'
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')
export const time = t => t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''

const inline = s => s.split(/(`[^`\n]+`)/).map(p => /^`[^`]+`$/.test(p) ? `<code>${esc(p.slice(1, -1))}</code>` : esc(p)
  .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')).join('')
const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
const table = rows => `<div class="tb"><table>${rows.map((r, i) => `<tr>${r.map(c => i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('')}</tr>`).join('')}</table></div>`
export function md(text) {
  const L = String(text ?? '').split('\n'), out = []
  const list = /^(\s*)([-*]|\d+[.)])\s+(.*)$/, special = /^(#{1,6}\s|```|>\s?|\s*([-*]|\d+[.)])\s+|\s*\|.*\|\s*$|\s*([-*_])\3{2,}\s*$)/
  for (let i = 0; i < L.length;) {
    const l = L[i], h = l.match(/^(#{1,6})\s+(.*)$/), fence = l.match(/^\s*(`{3,})/)
    if (fence) { const b = []; for (i++; i < L.length && !L[i].trim().startsWith(fence[1]); i++) b.push(L[i]); i++; out.push(`<pre>${esc(b.join('\n'))}</pre>`) }
    else if (!l.trim()) i++
    else if (h) { out.push(`<h4>${inline(h[2])}</h4>`); i++ }
    else if (/^\s*([-*_])\1{2,}\s*$/.test(l)) { out.push('<hr>'); i++ }
    else if (/^\s*\|.*\|\s*$/.test(l)) { const r = []; for (; i < L.length && /^\s*\|.*\|\s*$/.test(L[i]); i++) if (!/^[\s|:-]+$/.test(L[i])) r.push(cells(L[i])); out.push(table(r)) }
    else if (list.test(l)) {
      const items = []
      for (; i < L.length && (list.test(L[i]) || (/^\s{2,}\S/.test(L[i]) && items.length)); i++) { const m = L[i].match(list); if (m) items.push([m[1].length, m[2], m[3]]); else items.at(-1)[2] += '\n' + L[i].trim() }
      out.push(`<div class="ls">${items.map(([d, k, t]) => `<p style="--d:${Math.min(4, d >> 1)}"><i>${/\d/.test(k) ? esc(k) : '•'}</i><span>${inline(t.replace(/^\[ \] /, '☐ ').replace(/^\[x\] /i, '☑ '))}</span></p>`).join('')}</div>`)
    }
    else if (/^>/.test(l)) { const b = []; for (; i < L.length && /^>/.test(L[i]); i++) b.push(L[i].replace(/^>\s?/, '')); out.push(`<blockquote>${inline(b.join('\n'))}</blockquote>`) }
    else { const b = [l]; for (i++; i < L.length && L[i].trim() && !special.test(L[i]); i++) b.push(L[i]); out.push(`<p>${inline(b.join('\n'))}</p>`) }
  }
  return out.join('')
}
export function csv(text, sep) {
  const rows = [[]]
  let q = false, c = ''
  for (let i = 0; i < text.length && rows.length < 1001; i++) {
    const x = text[i]
    if (q) { if (x === '"' && text[i + 1] === '"') { c += x; i++ } else if (x === '"') q = false; else c += x }
    else if (x === '"') q = true
    else if (x === sep) { rows.at(-1).push(c); c = '' }
    else if (x === '\n') { rows.at(-1).push(c.replace(/\r$/, '')); c = ''; rows.push([]) }
    else c += x
  }
  if (c || rows.at(-1).length) rows.at(-1).push(c); else rows.pop()
  return `<div class="tb"><table>${rows.slice(0, 1000).map((r, i) => `<tr>${r.map(v => i ? `<td>${esc(v)}</td>` : `<th>${esc(v)}</th>`).join('')}</tr>`).join('')}</table></div>${rows.length > 1000 ? '<p class="note">Showing the first 1,000 rows</p>' : ''}`
}

// ---------- chat ----------
const NAME = { think: 'Thinking', tool: 'Used', result: 'Result', prompt: 'Prompt sent' }
// One line of preview, without the marks of headings and bold text.
const short = s => { const t = String(s).replace(/^\s*#{1,6}\s+/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(); return esc(t.length > 120 ? t.slice(0, 119) + '…' : t) }
const target = s => { try { const o = JSON.parse(s.text); return o.file_path || o.path || o.pattern || o.command || '' } catch { return s.text } }
// A question. With choices it is a box to click while it waits, and one line with what was picked afterwards.
export function askBox(r, n, x, title, { open, other = true } = {}) {
  const past = x.a || r.nodes[n.id].state !== 'ask', cls = past ? 'q past' : 'q' // only a question that still waits stands out
  const head = `<b>${esc(past ? 'Asked you' : title)}</b>${md(x.q)}`, text = o => `<b>${esc(o.t)}</b>${o.r ? ' <em>Recommended</em>' : ''}${o.d ? `<small>${esc(o.d)}</small>` : ''}`, key = `${r.id}-q${n.id}-${x.at}`
  if (!x.o) return `<div class="${cls}">${head}</div>`
  const list = `<ul>${x.o.map(o => `<li>${text(o)}</li>`).join('')}</ul>`
  if (x.a) return `<details class="got" data-d="${key}" ${open?.has(key) ? 'open' : ''}><summary><b>✓ ${esc(x.a)}</b> <span>${short(x.q)}</span></summary>${md(x.q)}${list}</details>`
  if (!x.at || r.nodes[n.id].state !== 'ask') return `<div class="${cls}">${head}${list}</div>`
  return `<div class="q" data-ask="${r.id}:${n.id}" role="group" aria-label="${esc(title)}">${head}<div class="opts">${x.o.map(o => x.many ? `<label><input type="checkbox" value="${esc(o.t)}"><span>${text(o)}</span></label>` : `<button type="button" data-opt="${esc(o.t)}">${text(o)}</button>`).join('')}</div>${x.many ? '<button type="button" class="pri" data-many disabled>Submit</button> ' : ''}${other ? '<button type="button" data-other>Something else</button>' : ''}</div>`
}
function reply(r, n, text, fold, open, from, color) {
  let html = '', at = 0
  const tag = /<(ask|remember|assign)\b([^>]*)>([\s\S]*?)<\/\1>/g
  for (const m of text.matchAll(tag)) {
    html += md(text.slice(at, m.index)); at = m.index + m[0].length
    const to = m[2].match(/\bto\s*=\s*"([^"]*)"/)?.[1], file = m[2].match(/\bfile\s*=\s*"([^"]*)"/)?.[1]
    if (m[1] === 'ask') { const x = parseAsk(m[2], m[3]); html += askBox(r, n, { ...x, ...r.nodes[n.id].qa.findLast(y => y.q === x.q) }, 'Question for you', { open }) }
    if (m[1] === 'remember') html += `<p class="note">Remembered${file ? ' in ' + esc(file) : ''}: ${esc(m[3].trim())}</p>`
    const job = from && r.flow.n.find(x => x.j && x.id > from.id && x.j === m[3].trim())
    if (job) html += `<button class="job" data-task="${r.id}:${job.id}" style="--c:${color(job)}"><b>Assigned to ${esc(job.t)}</b> <span>${short(m[3])}</span></button>`
    else if (m[1] === 'assign') html += fold('job', `<b>Assigned to ${esc(r.team?.find(x => String(x.id) === to)?.t || to)}</b>`, short(m[3]), md(m[3]))
  }
  return html + md(text.slice(at))
}
export const fold = (open, key, cls, title, preview, body) => `<details class="${cls}" data-d="${key}" ${open.has(key) ? 'open' : ''}><summary>${title}${preview ? ` <span>${preview}</span>` : ''}</summary>${body}</details>`
export const brief = short
// The reply that ends the work of a box, which is what it hands on.
export function handedOn(r, n, open, steps) {
  let d = 0
  const say = steps.findLast(x => x.k === 'say') // as it was written, with its notes and jobs, unless only a part was recorded
  return reply(r, n, say && !say.cut ? say.text : r.nodes[n.id].text || '', (...x) => fold(open, `${r.id}-o${n.id}-${d++}`, ...x), open)
}
// One turn per prompt, in the order things happened, with the owner's own messages in between.
export function turns(r, steps, { only, brief, open, who, label, color }) {
  const out = []
  for (const [i, x] of (only ? [] : r.notes || []).entries()) out.push({ key: `${r.id}-say${i}`, at: x.at, html: `<div class="me">${md(x.text)}</div>` })
  if (!only) out.push({ key: r.id + '-task', at: r.created, html: `<div class="me">${md(r.task)}</div>` })
  for (const n of r.flow.n) {
    const s = r.nodes[n.id]
    if (only && n.id !== only) continue
    for (const [i, x] of s.qa.entries()) if (x.a && !(x.o && (only || n.b) && steps[n.id]?.some(y => y.k === 'say' && y.text.includes('<option')))) out.push({ key: `${r.id}-a${n.id}-${i}`, at: x.answered || s.start, html: x.o ? askBox(r, n, { ...x, q: `${n.t}: ${x.q}` }, '', { open }) : `<div class="me">${(only || n.b) && steps[n.id]?.some(y => y.k === 'say' && y.text.includes('<ask')) ? '' : `<small>To ${esc(n.t)}: ${short(x.q)}</small>`}${md(x.a)}</div>` })
    if (!s.start && !steps[n.id]?.length) continue
    const list = steps[n.id]?.length ? steps[n.id] : [{ k: 'prompt', text: s.prompt || '', at: s.start }, ...(s.text ? [{ k: 'say', text: s.text, at: s.end }] : [])]
    const parts = []
    let intro = []
    for (const x of list) {
      if (x.k === 'prompt') { parts.push({ at: x.at, items: [...intro, x] }); intro = [] }
      else if (x.k === 'info' && !/^Model /.test(x.text)) intro.push(x)
      else parts.at(-1)?.items.push(x)
    }
    parts.forEach((p, i) => {
      const key = `${r.id}-n${n.id}-${i}`, now = i === parts.length - 1, live = now && s.state === 'run'
      let html = '', work = [], d = 0
      const part = (...x) => fold(open, `${key}-${d++}`, ...x), last = only && now && s.state === 'done' ? p.items.findLast(x => x.k === 'say') : null
      const flush = () => {
        if (!work.length) return
        const tools = work.filter(x => x.k === 'tool').length, thought = work.findLast(x => x.k === 'think' && x.text)?.text
        const title = [work.some(x => x.k === 'think') && 'Thinking', tools && `${tools} tool ${tools > 1 ? 'uses' : 'use'}`].filter(Boolean).join(' · ') || 'Tool result'
        html += part('wk', title, short(thought || target(work.findLast(x => x.k === 'tool') || { text: '' })), work.map(x => x.k === 'think' ? `<div class="th">${x.text ? md(x.text) : 'It was thinking, but the CLI did not share the content'}</div>`
          : part('tl' + (x.bad ? ' bad' : ''), `${NAME[x.k]} ${esc(x.name || '')}${x.bad ? 'Failed' : ''}`, short(x.k === 'tool' ? target(x) : x.text), `<pre>${esc(x.text || 'empty')}${x.cut ? '\n[too long, only part is shown]' : ''}</pre>`)).join(''))
        work = []
      }
      let tokens = ''
      for (const x of p.items) {
        if (x === last || (only && !i && x.k === 'prompt')) continue // the task panel shows these two under Received and Handed on
        if (x.k === 'think' || x.k === 'tool' || x.k === 'result') { work.push(x); continue }
        if (x.k === 'usage') { tokens = `${x.in.toLocaleString()} tokens in, ${x.out.toLocaleString()} out`; continue }
        flush()
        if (x.k === 'prompt' && !(brief && n.b)) html += part('pr', only ? 'Follow-up sent' : NAME.prompt, '', `<pre>${esc(x.text)}</pre>`)
        if (x.k === 'info') { if (!/^Model /.test(x.text)) html += `<p class="note">${esc(x.text)}</p>` }
        if (x.k === 'say') html += `<div class="say">${reply(r, n, x.text, part, open, brief && n.b && n, color)}</div>`
        if (x.k === 'error') html += `<div class="err">${esc(x.text)}</div>`
      }
      flush()
      // Beside the owner and the lead, a task is one line. It opens in the side panel.
      if (brief && !n.b) {
        if (!now) return
        const state = { run: 'Working', done: 'Done', fail: 'Failed', ask: 'has a question', stopped: 'Stopped' }[s.state] || ''
        const asked = s.state === 'ask' ? askBox(r, n, s.qa.at(-1), `${n.t} asks`) : '', end = !r.boss && s.state === 'done' && !r.flow.e.some(e => e[0] === n.id)
        return out.push({ key: `${r.id}-n${n.id}`, at: p.at, html: `<div class="tm" style="--c:${color(n)}"><button data-task="${r.id}:${n.id}"><i class="ic-${n.a}"></i><b>${esc(n.t)}</b> ${state}${live ? '<span class="dots"><i></i><i></i><i></i></span>' : ''} <span>${short(s.error || (end ? '' : s.text) || '')}</span></button>${asked}${end ? `<div class="say">${reply(r, n, s.text, part, open)}</div>` : ''}</div>` })
      }
      if (only) {
        if (now && s.error && !p.items.some(x => x.k === 'error' && x.text === s.error)) html += `<div class="err">${esc(s.error)}</div>`
        if (live) html += '<p class="dots">Working<i></i><i></i><i></i></p>'
        if (now && s.state === 'ask' && !p.items.some(x => x.k === 'say')) html += askBox(r, n, s.qa.at(-1), `${n.t} asks`, { open })
        if (!html && now && !i && s.state === 'done') html = '<p class="note">It answered straight away, without using any tools.</p>'
        if (html || tokens) out.push({ key, at: p.at, html: `<div class="ag">${html}${tokens ? `<p class="note">${tokens}</p>` : ''}</div>` })
        return
      }
      out.push({ key, at: p.at, html: `<div class="ag" style="--c:${color(n)}"><header><i class="ic-${n.a}" aria-hidden="true"></i><b>${esc(n.t)}</b><small>${esc(who(n))} · ${time(p.at)}</small>${now ? label(s.state) : ''}</header>${html}${live ? '<p class="dots">Working<i></i><i></i><i></i></p>' : ''}${tokens ? `<p class="note">${tokens}</p>` : ''}</div>` })
    })
  }
  if (!only && r.end && r.note) out.push({ key: r.id + '-note', at: r.end, html: `<p class="note">${esc(r.note)}</p>` })
  return out.sort((a, b) => a.at - b.at)
}
// Only turns that changed are redrawn, so open sections, selection and scroll stay put.
export function paint(box, list) {
  const old = new Map([...box.children].map(e => [e.dataset.k, e]))
  list.forEach((t, i) => {
    let e = old.get(t.key)
    old.delete(t.key)
    if (!e) { e = document.createElement('article'); e.dataset.k = t.key }
    if (e.was !== t.html) { e.innerHTML = t.html; e.was = t.html }
    if (box.children[i] !== e) box.insertBefore(e, box.children[i] || null)
  })
  for (const e of old.values()) e.remove()
}
