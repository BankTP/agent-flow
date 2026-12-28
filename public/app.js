import { esc, time, md, csv, turns, paint, askBox, fold, brief, handedOn } from '/render.js'
const $ = i => document.getElementById(i), W = 176, H = 60
const TOKEN = document.querySelector('meta[name=token]').content
const AG = {
  claude: { n: 'Claude', m: [['opus', 'Opus: hard work'], ['sonnet', 'Sonnet: everyday work'], ['haiku', 'Haiku: fast and cheap'], ['fable', 'Fable: most capable']] },
  codex: { n: 'Codex', m: [['gpt-6.2-sol', 'GPT-6.2 Sol: everyday work'], ['gpt-6.3-astra', 'GPT-6.3 Astra: hard work'], ['gpt-6.1-terra', 'GPT-6.1 Terra: fast'], ['gpt-6-luna', 'GPT-6 Luna: repetitive work']] },
  codearts: { n: 'CodeArts', m: [['default', 'CodeArts default']] },
  openai: { n: 'OpenAI API', api: true, m: [['gpt-6.2-sol', 'GPT-6.2 Sol: everyday work'], ['gpt-6.3-astra', 'GPT-6.3 Astra: hard work'], ['gpt-6.1-terra', 'GPT-6.1 Terra: fast'], ['gpt-6-luna', 'GPT-6 Luna: cheapest']] },
  compat: { n: 'Compatible API', api: true, m: [] },
}
const NODE = { wait: 'Queued', run: 'Working', ask: 'Needs answer', done: 'Done', fail: 'Failed', skip: 'Skipped', stopped: 'Stopped' }
const RUN = { queue: 'Queued', run: 'Working', ask: 'Needs answer', done: 'Done', fail: 'Failed', stopped: 'Stopped' }
const cp = o => JSON.parse(JSON.stringify(o))
let quiet = 0
const say = t => { $('msg').textContent = t; clearTimeout(quiet); if (t) quiet = setTimeout(() => say(''), 6000) }
const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + time(t)
// Agents and pools from the Agents page, as a box refers to them.
const libs = () => [...DB.agents.map(x => ({ g: 'a:' + x.id, name: x.name, pool: [x] })), ...DB.pools.map(x => ({ g: 'p:' + x.id, name: x.name, pool: x.members.map(i => DB.agents.find(a => a.id === i)).filter(Boolean), many: true }))]
const lib = n => n.g && !n.pool ? libs().find(x => x.g === n.g) : null
const agentName = n => lib(n)?.name || n.who || n.gn || AG[n.a].n
const libOptions = now => [['Agents', 'a:'], ['Pools', 'p:']].map(([t, k]) => { const l = libs().filter(x => x.g.startsWith(k)); return l.length ? `<optgroup label="${t}">${l.map(x => `<option value="${x.g}" ${x.g === now ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>` : '' }).join('')
const boxModel = n => { const x = lib(n), pool = x?.pool || (!n.who && n.pool); return pool?.length > 1 ? `${pool.length} agents` : pool ? model(pool[0]) : model(n) }
// Every box has a colour, its own or the next of the palette. The chat and the graph use the colour the box has now, also for older work.
const PAL = ['#548af7', '#5fad65', '#c77dbb', '#d6ae58', '#2aacb8', '#e8785a', '#9876d9', '#db5c7b'], LEAD = '#ced0d6'
const color = n => {
  if (n.b) return LEAD
  const id = n.k ?? n.id, box = (editing() ? S : P()?.flow || S).n.find(x => x.id === id && x.t === n.t)
  return (box || n).col || PAL[(id - 1) % PAL.length]
}
const model = n => AG[n.a].m.find(m => m[0] === n.m)?.[1].split(': ')[0] || n.m
async function api(path, b) {
  const r = await fetch('/api/' + path, { method: b ? 'POST' : 'GET', headers: { 'x-token': TOKEN }, body: b && JSON.stringify(b) }).catch(() => { throw Error('The background service is not answering') })
  const j = await r.json()
  if (!r.ok) throw Error(j.error)
  return j
}
const act = p => p.catch(e => say(e.message))

let DB = { workspaces: [], projects: [], runs: [], agents: [], pools: [] }, starters = []
let pid = null, tab = 'chat', rid = null, R = null, past = []
let S = { n: [], e: [] }, v = { x: 0, y: 0, k: 1 }, sel = null, edge = null, link = null, tmp = null
const P = () => DB.projects.find(p => p.id === pid)
const editing = () => tab === 'flow'
const F = () => editing() ? S : R?.flow || { n: [], e: [] }
const by = id => F().n.find(n => n.id === id)
const states = () => editing() ? {} : Object.fromEntries(Object.entries(R?.nodes || {}).map(([k, s]) => [k, s.state]))

// ---------- sidebar and pages ----------
function tree() {
  $('tree').innerHTML = DB.workspaces.map(w => `<div class="ws"><span>${esc(w.name)}</span><button data-ws="${w.id}" aria-label="Edit ${esc(w.name)}">Edit</button><button data-add="${w.id}" aria-label="New project in ${esc(w.name)}">+</button></div>` +
    DB.projects.filter(p => p.ws === w.id).map(p => {
      const mine = DB.runs.filter(r => r.pid === p.id), s = ['ask', 'run', 'queue'].find(k => mine.some(r => r.state === k))
      return `<button class="proj" data-p="${p.id}" aria-current="${p.id === pid && tab !== 'agents'}"><span>${esc(p.name)}</span>${s ? `<span class="tag ${s}">${RUN[s]}</span>` : ''}</button>`
    }).join('')).join('')
  const asks = DB.runs.flatMap(r => r.state === 'done' || r.state === 'stopped' || r.state === 'fail' ? [] : r.asks.map(a => ({ ...a, r })))
  $('asks').hidden = !asks.length
  $('asks').innerHTML = '<b>Waiting for you</b>' + asks.map(a => `<button data-r="${a.r.id}" data-p="${a.r.pid}" data-n="${a.node}">${esc(DB.projects.find(p => p.id === a.r.pid)?.name)}: ${esc(a.q.slice(0, 90))}</button>`).join('')
}
function runsList() {
  const mine = DB.runs.filter(r => r.pid === pid)
  $('runs').innerHTML = mine.map(r => `<button data-r="${r.id}" aria-current="${r.id === rid}"><small><span>#${r.no} · ${day(r.created)}</span><span class="tag ${r.state}">${RUN[r.state]}</span></small>${esc(r.task.slice(0, 90))}</button>`).join('') || '<p>No runs yet. Ask the lead for something in Chat.</p>'
}
function show() {
  $('addp').disabled = $('addws').disabled = false // nothing to add to until the first load is done
  const p = P(), all = tab === 'agents'
  $('empty').hidden = !!p || all; $('head').hidden = !p || all; $('body').hidden = !p && !all
  $('agents').setAttribute('aria-current', all)
  tree()
  if (!p && !all) return
  $('pname').textContent = p?.name; $('badge').textContent = [...(p?.name || '')].filter(c => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join('').toUpperCase(); $('pdir').textContent = p?.dir
  $('addlib').innerHTML = '<option value="">+ Add role</option>' + sources()
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab))
  const canvas = ['chat', 'flow', 'runs'].includes(tab)
  $('center').hidden = !canvas; $('page').hidden = canvas
  $('runs').hidden = tab !== 'runs'; $('rbar').hidden = tab !== 'runs' || !R
  $('new').hidden = $('bar').hidden = !editing()
  showDirty()
  $('stage').classList.toggle('ro', !editing())
  $('stage').hidden = chatting(); $('chat').hidden = !chatting()
  bars()
  if (tab === 'runs') runsList()
  panel()
  if (chatting()) openChat(); else draw()
}
async function go(t, run = null, node = null) {
  tab = t; sel = node; edge = null; link = null
  if (t === 'runs') {
    rid = run || (DB.runs.some(r => r.id === rid && r.pid === pid) ? rid : DB.runs.find(r => r.pid === pid)?.id) || null
    R = rid ? await api(`run?pid=${pid}&id=${rid}`) : null
  }
  if (t === 'memory') await memoryPage()
  if (t === 'settings') settingsPage()
  if (t === 'agents') agentsPage()
  show()
  if (t === 'flow' || t === 'runs') fit()
}
async function choose(id, t = 'chat', run, node) {
  pid = id; more = 12; past = []; R = null; rid = null
  const p = P()
  if (p) { S = working(p); try { localStorage.setItem('af-p', id); $('task').value = localStorage.getItem('af-t-' + id) || '' } catch {} ; flowList() }
  await go(t, run, node)
}
let mfile = 'memory.md'
const make = (tag, props) => Object.assign(document.createElement(tag), props)
const size = b => b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1) + ' MB'
const fileUrl = name => `/api/memory/file?pid=${pid}&name=${encodeURIComponent(name)}&t=${TOKEN}`
async function memoryPage() {
  const { dir, files } = await api('memory/files?pid=' + pid), now = files.find(f => f.name === mfile)
  if (!now) mfile = 'memory.md'
  $('page').innerHTML = `<div class="mem"><div class="mfiles"><h3>Memory</h3><p class="note">Every agent reads memory.md first and can open the other files when they matter.</p>${(files.some(f => f.name === 'memory.md') ? files : [{ name: 'memory.md', size: 0 }, ...files]).map(f => `<button data-f="${esc(f.name)}" aria-current="${f.name === mfile}"><span>${esc(f.name)}</span><small>${size(f.size)}</small></button>`).join('')}
<div class="row"><button id="mnew">New file</button><button id="madd">Add file</button><button id="mdir" title="${esc(dir)}">Open in Finder</button></div></div><div id="mview"></div></div>`
  $('page').append(make('input', { type: 'file', id: 'mpick', multiple: true, hidden: true, onchange: e => act(addFiles([...e.target.files])) }))
  $('madd').onclick = () => $('mpick').click()
  $('mdir').onclick = () => act(api('memory/reveal', { pid }))
  $('mnew').onclick = () => { dialog('<h3>New memory file</h3><label id="mlabel">File name</label>', async () => { const n = $('mname').value.trim(), r = await api('memory', { pid, name: /\.\w+$/.test(n) ? n : n && n + '.md', text: '', fresh: true }); mfile = r.name; await memoryPage(); $('medit')?.click() }); $('mlabel').append(make('input', { id: 'mname', maxLength: 120, placeholder: 'e.g. design.md or prices.csv' })); $('mname').focus() }
  document.querySelectorAll('[data-f]').forEach(b => { b.onclick = () => { mfile = b.dataset.f; act(memoryPage()) } })
  await showFile(files.find(f => f.name === mfile) || { name: 'memory.md', kind: 'text', size: 0, none: true })
}
async function addFiles(list) {
  for (const f of list) {
    if (f.size > 10_000_000) throw Error(`${f.name} is larger than 10 MB`)
    const b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1] || ''); r.onerror = no; r.readAsDataURL(f) })
    mfile = (await api('memory', { pid, name: f.name, b64, fresh: true })).name
  }
  await memoryPage(); say('File added')
}
async function showFile(f) {
  const at = pid, text = f.kind !== 'text' || f.none ? '' : await (await fetch(fileUrl(f.name))).text()
  if (at !== pid || tab !== 'memory' && $('mview') === null) return
  const x = f.name.split('.').pop().toLowerCase()
  const bar = `<div class="mbar"><h3>${esc(f.name)}</h3>${f.kind === 'text' ? '<button id="medit">Edit</button>' : ''}${f.none ? '' : '<button id="mshow">Show in Finder</button><button id="mdel">Delete</button>'}</div>`
  const pretty = () => { try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text } }
  $('mview').innerHTML = bar + (f.kind === 'image' || f.kind === 'pdf' ? ''
    : f.kind !== 'text' ? '<p class="note">This kind of file cannot be shown here. Use "Show in Finder" to open it in another app.</p>' : !text ? '<p class="note">Empty. Press Edit to write what every agent should know.</p>'
      : x === 'md' ? `<div class="doc">${md(text)}</div>` : x === 'csv' || x === 'tsv' ? csv(text, x === 'csv' ? ',' : '\t') : `<pre>${esc(x === 'json' ? pretty() : text)}</pre>`)
  if (f.kind === 'image') $('mview').append(make('img', { src: fileUrl(f.name), alt: f.name }))
  if (f.kind === 'pdf') $('mview').append(make('iframe', { src: fileUrl(f.name), title: f.name }))
  if ($('mshow')) $('mshow').onclick = () => act(api('memory/reveal', { pid, name: f.name }))
  if ($('mdel')) $('mdel').onclick = () => { if (confirm(`Delete ${f.name}? It moves to data/trash.`)) act(api('memory/delete', { pid, name: f.name }).then(() => { mfile = 'memory.md'; return memoryPage() })) }
  if ($('medit')) $('medit').onclick = () => {
    $('mview').innerHTML = `<div class="mbar"><h3>${esc(f.name)}</h3><button id="mno">Cancel</button><button class="pri" id="memsave">Save</button></div><textarea id="mem" aria-label="${esc(f.name)}" spellcheck="false">${esc(text)}</textarea>`
    $('mno').onclick = () => act(memoryPage())
    $('memsave').onclick = () => act(api('memory', { pid, name: f.name, text: $('mem').value, was: text }).then(memoryPage).then(() => say('Saved')))
    $('mem').focus()
  }
}
$('page').addEventListener('dragover', e => { if (tab === 'memory') e.preventDefault() })
$('page').addEventListener('drop', e => { if (tab === 'memory') { e.preventDefault(); act(addFiles([...e.dataTransfer.files])) } })
const wsOptions = id => DB.workspaces.map(w => `<option value="${w.id}" ${w.id === id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')
const folderRow = dir => `<div><label for="xd">Folder</label><div class="cr"><input id="xd" list="dirs" spellcheck="false" autocomplete="off" placeholder="~/projects/my-app" value="${esc(dir)}"><button type="button" id="xpick" hidden>Choose…</button></div><datalist id="dirs"></datalist><small id="xhint" class="note"></small></div>`
const moreFields = p => `<label>Workspace<select id="xw">${wsOptions(p.ws)}</select></label><label>Project rules<textarea id="xr" rows="3" placeholder="e.g. Ask before adding a library">${esc(p.rules)}</textarea></label>`
const projectValues = () => ({ name: $('xn').value, ws: $('xw').value, dir: $('xd').value, rules: $('xr').value })
// The Mac window lends the page its folder picker. In a browser the path is typed.
const picker = window.webkit?.messageHandlers?.pickFolder
function folderField(creating, changed = () => {}) {
  let n = 0
  const look = async () => {
    const me = ++n, path = $('xd').value
    const [d, list] = await Promise.all([path.trim() ? api('dir?path=' + encodeURIComponent(path)) : {}, api('dirs?path=' + encodeURIComponent(path))]).catch(() => [{}, []])
    if (me !== n || !$('xd')) return
    $('dirs').innerHTML = list.map(x => `<option value="${esc(x)}">`).join('')
    $('xhint').textContent = d.why || (d.fresh ? creating ? 'New folder, created with the project' : 'Folder not found' : creating && d.used ? `Also used by ${d.used}. Their jobs take turns.` : '')
  }
  $('xd').oninput = () => { changed(true); look() }
  $('xpick').hidden = !picker
  $('xpick').onclick = () => act(picker.postMessage($('xd').value).then(dir => { if (dir) { $('xd').value = dir; changed(true); look() } }))
  return look
}
function settingsPage() {
  const p = P()
  $('page').innerHTML = `<div class="form"><label>Name<input id="xn" maxlength="60" value="${esc(p.name)}"></label>${folderRow(p.dir)}${moreFields(p)}<div class="row"><button id="xdel">Remove project</button><button class="pri" id="xsave">Save</button></div></div>`
  folderField(false)
  $('xsave').onclick = () => act(api('project', { id: pid, ...projectValues() }).then(reload).then(() => { show(); say('Saved') }))
  $('xdel').onclick = () => { if (confirm('Remove this project from Agent Flow? Files in its folder stay as they are.')) act(api('project/delete', { id: pid }).then(reload).then(() => choose(DB.projects[0]?.id ?? null))) }
}
function dialog(html, onSave, ok = 'Save') {
  $('dform').innerHTML = html + `<p id="derr" role="alert"></p><div class="row"><button type="button" id="dno">Cancel</button><button class="pri" id="dok">${ok}</button></div>`
  $('dno').onclick = () => $('dlg').close()
  $('dform').onsubmit = e => { e.preventDefault(); $('dok').disabled = true; onSave().then(() => $('dlg').close()).catch(x => { $('derr').textContent = x.message; $('dok').disabled = false }) }
  $('dlg').showModal()
}
// Folder, name and team in one step, then straight to the chat with the lead.
async function addProject(ws) {
  if (!starters.length) { say('Checking which agents are ready'); await loadStarters() }
  const near = (P() || DB.projects.at(-1))?.dir.replace(/\/[^/]+$/, '') || '~/projects'
  const teams = [...starters, ...Object.entries(P()?.flows || {}).map(([name, flow]) => ({ name, flow })), { name: 'Empty', flow: { n: [], e: [] } }]
  const line = f => f.n.length ? f.n.map(n => `${n.t} (${model(n)})`).join(', ') : 'Build your own team first'
  dialog(`<h3>New project</h3>${folderRow('')}<label>Name<input id="xn" maxlength="60"></label><fieldset><legend>Team</legend>${teams.map((t, i) => `<label class="team"><input type="radio" name="team" value="${i}" ${i ? '' : 'checked'}><span><b>${esc(t.name)}</b><small>${esc(line(t.flow))}</small></span></label>`).join('')}</fieldset><details><summary>More options</summary>${moreFields({ ws, rules: '' })}</details>`, async () => {
    const { flow } = teams[+document.querySelector('[name=team]:checked').value], { id } = await api('project', { ...projectValues(), flow })
    await reload(); await choose(id, flow.n.length ? 'chat' : 'flow')
    if (flow.n.length) $('say').focus()
  }, 'Create project')
  // Folder and name fill each other in until the person has typed both.
  let named = false, placed = false
  const look = folderField(true, () => { placed = !!$('xd').value; if (!named) $('xn').value = $('xd').value.replace(/\/+$/, '').split('/').pop().replace(/^~$/, '').slice(0, 60) })
  $('xn').oninput = () => { named = !!$('xn').value; if (!placed) { const n = $('xn').value.trim().replace(/[/:\\]/g, '-').replace(/^\.+/, ''); $('xd').value = n && `${near}/${n}`; look() } }
}
function editWs(w) {
  dialog(`<h3>${w ? 'Edit workspace' : 'New workspace'}</h3><label>Name<input id="wn" maxlength="60" value="${esc(w?.name)}"></label>${w ? '<button type="button" id="wdel">Delete workspace</button>' : ''}`, async () => { await api('workspace', { id: w?.id, name: $('wn').value }); await reload(); show() })
  if (w) $('wdel').onclick = () => api('workspace/delete', { id: w.id }).then(reload).then(() => { $('dlg').close(); show() }).catch(x => { $('derr').textContent = x.message })
}
$('addws').onclick = () => editWs()
$('addp').onclick = () => act(addProject(P()?.ws || DB.workspaces[0].id))
$('first').onclick = () => act(addProject(DB.workspaces[0].id))
$('agents').onclick = () => act(go('agents'))

// ---------- connections and what is left ----------
let LG = []
const OWN = { claude: '', codex: 'codex', codearts: 'codearts' } // what is set up on the computer itself
const connOf = n => LG.find(x => x.id === (n.l || OWN[n.a]))
const source = n => { const x = connOf(n); return x && (n.l || x.renamed) ? x.name : AG[n.a].n }
// Connections, and agents and pools of your own, as one list. A value is "c:type:id", "a:id" or "p:id".
const models = (a, l) => { const x = connOf({ a, l }), known = [...AG[a].m], add = (m, t = m) => { if (m && !known.some(y => y[0] === m)) known.push([m, t]) }; add(x?.m); (AG[a].api && x?.models || []).forEach(m => add(m)); return known }
const firstModel = (a, l) => connOf({ a, l })?.m || models(a, l)[0]?.[0] || ''
const sources = (n, own = true) => {
  const now = n && !lib(n) ? `c:${n.a}:${n.l || ''}` : '', val = x => `c:${x.a}:${x.own ? '' : x.id}`
  const list = (LG.length ? LG : [{ id: '', a: 'claude', own: true, name: 'Claude on this computer' }]).filter(x => !(x.own && x.gone) || val(x) === now)
  if (now && !list.some(x => val(x) === now)) list.push({ id: n.l, a: n.a, own: !n.l, name: LG.length ? 'Removed connection' : AG[n.a].n })
  return `<optgroup label="Connections">${list.map(x => { const v = val(x), none = !firstModel(x.a, x.own ? '' : x.id); return `<option value="${v}" ${v === now ? 'selected' : ''} ${none && v !== now ? 'disabled' : ''}>${esc(x.name)}${none ? ' (choose its model first)' : x.ok === false ? x.own || !AG[x.a].api ? ' (not signed in)' : ' (last test failed)' : ''}</option>` }).join('')}</optgroup>${own ? libOptions(n?.g) : ''}`
}
const modelOptions = n => { const l = models(n.a, n.l), known = l.some(m => m[0] === n.m); return l.map(m => `<option value="${esc(m[0])}" ${m[0] === n.m ? 'selected' : ''}>${esc(m[1])}</option>`).join('') + `<option value="" ${known ? '' : 'selected'}>Type a model name</option>` }
const pickSource = (n, v) => { const [, a, l] = v.split(':'); n.a = a; if (l) n.l = l; else delete n.l; n.m = firstModel(a, l) }
const caution = (n, edits) => {
  const x = connOf(n), t = tools?.[n.a]
  if (LG.length && !x) return 'This connection was removed. Choose another one.'
  if (x?.can?.[n.m] === false) return edits ? 'This model cannot use tools, so it cannot edit files. Choose another model.' : 'This model cannot use tools. It cannot open files and works only from the text it is given.'
  if (AG[n.a].api) return `Files it opens are sent to ${n.a === 'openai' ? 'OpenAI' : host(x?.url)}. It cannot run commands.`
  return x?.ok === false ? `${x.name} is not ready: ${x.why || 'not signed in'}` : !x && t && !t.ok ? `${AG[n.a].n} is not ready on this computer: ${t.why || n.a + ' not found'}` : ''
}
const host = u => { try { return new URL(u).host } catch { return 'the provider' } }
// Source and model in a dialog. The answer is read with picked().
const pickHtml = o => `<div class="two"><label>Source<select id="ps">${sources(o, false)}</select></label><label>Model<select id="pm">${modelOptions(o)}</select></label></div><label id="pcl">Model name<input id="pc" spellcheck="false"></label><small id="pw" class="note"></small>`
function pickWire(o) {
  const n = { a: o.a, l: o.l, m: o.m }, draw = () => { const known = models(n.a, n.l).some(m => m[0] === n.m); $('pm').innerHTML = modelOptions(n); $('pcl').hidden = known; $('pc').value = known ? '' : n.m; $('pw').textContent = caution(n) }
  $('ps').onchange = () => { pickSource(n, $('ps').value); draw() }
  $('pm').onchange = () => { n.m = $('pm').value; draw(); if (!n.m) $('pc').focus() }
  $('pc').oninput = () => { n.m = $('pc').value.trim() }
  draw()
  return () => n
}
const NAMES = { five_hour: '5 hours', seven_day: 'Week', cap: 'Cap' }
const left = x => x.at && x.at < Date.now() ? 100 : Math.max(0, 100 - x.used)
const until = t => { const m = Math.round((t - Date.now()) / 60000); return m < 1 ? 'now' : m < 60 ? `in ${m} min` : m < 1440 ? `in ${Math.floor(m / 60)} h ${m % 60} min` : day(t) }
const meter = (x, long) => { const n = left(x), name = NAMES[x.k] || x.k.replace(/^week/, 'Week,'); return `<span class="meter ${n <= 10 ? 'low' : n <= 25 ? 'mid' : ''}" ${long ? '' : `title="${esc(name)}: ${n}% left${x.at ? `, resets ${until(x.at)}` : ''}"`}><span>${esc(long ? name : { five_hour: '5h', seven_day: 'Wk', cap: 'Cap' }[x.k])}</span><i style="--v:${n}%"></i><b>${n}%${long ? ' left' : ''}</b>${long && x.at ? `<span>resets ${until(x.at)}</span>` : ''}</span>` }
const loginState = x => x.ok === undefined ? 'Checking' : x.ok ? '' : x.why || 'Not signed in'
const usd = n => '$' + (n && n < .01 ? n.toFixed(4) : (n || 0).toFixed(2))
const cost = x => x.spent.free && !x.spent.usd ? 'cost unknown' : usd(x.spent.usd) + (x.spent.free ? '+' : '')
const money = x => `${cost(x)}${x.cap === undefined ? '' : ` of $${x.cap}`} this month`
const kindIcon = x => `<i class="ic-${x.a}"></i>`
function quota() {
  const list = LG.filter(x => x.a === 'claude' || (AG[x.a].api && x.spent.in))
  $('quota').innerHTML = !LG.length ? '<span class="wait">Checking limits</span>' : list.map(x => `<span class="lg">${kindIcon(x)}${list.length > 1 ? `<span>${esc(x.name)}</span>` : ''}${AG[x.a].api ? `<b>${cost(x)}</b>${x.limits.map(y => meter(y)).join('')}` : loginState(x) || x.limits.filter(y => y.k === 'five_hour' || y.k === 'seven_day').map(y => meter(y)).join('') || 'no limits reported'}</span>`).join('')
  if (tab === 'agents' && $('logins')) $('logins').innerHTML = loginRows()
}
const about = x => AG[x.a].api ? [x.ok === false && `Last test failed: ${x.why}`, AG[x.a].n, x.a === 'compat' && host(x.url), x.m, money(x)] : [loginState(x) || (x.a === 'claude' ? '' : 'Ready'), x.plan && 'Claude ' + x.plan[0].toUpperCase() + x.plan.slice(1), x.email]
const shownConns = () => LG.filter(x => !(x.own && x.gone))
// A row opens for editing. The two buttons on it say so.
const withTools = (row, kind, x) => `<div class="libw">${row}<span class="libx"><button data-edit="${kind}" data-id="${x.id}" aria-label="Edit ${esc(x.name)}">Edit</button><button data-drop="${kind}" data-id="${x.id}" aria-label="Delete ${esc(x.name)}">Delete</button></span></div>`
const loginRows = () => (shownConns().map(x => withTools(`<button class="lib" data-lg="${x.id}"><b>${kindIcon(x)}${esc(x.name)}</b><span>${esc(about(x).filter(Boolean).join(' · '))}</span>${x.same ? `<span class="warn">Same account as ${esc(x.same)}, so the limits are shared</span>` : ''}${x.ok || AG[x.a].api ? x.limits.map(y => meter(y, true)).join('') : ''}</button>`, 'lg', x)).join('') || '<p>No connections. Add one, so agents have something to work with.</p>') +
  Object.keys(OWN).filter(a => DB.own?.[a]?.off).map(a => `<p class="back">${esc(DB.own[a].name || `${AG[a].n} on this computer`)} is off the list. <button data-back="${a}">Put back</button></p>`).join('')
const getLogins = force => api('logins' + (force ? '?force=1' : '')).then(l => { LG = l; quota(); $('addlib').innerHTML = '<option value="">+ Add role</option>' + sources() })
const KINDS = { claude: ['Claude account', 'Uses the limits of a Claude plan. Signing in opens Terminal and then the browser. If the browser is already signed in to another account, switch there first. Agent Flow never sees your password.'],
  codex: ['Codex account', 'Needs a ChatGPT plan that includes Codex, and the codex command on this Mac. Signing in opens Terminal and then the browser.'],
  openai: ['OpenAI API', 'Billed by use on your OpenAI API account, which is separate from a ChatGPT plan. Files that agents open are sent to OpenAI.'],
  compat: ['Compatible API', 'Any service or local server that speaks the OpenAI Chat Completions format. Files that agents open are sent to this address.'],
  codearts: ['CodeArts key', 'Needs an access key (AK and SK) of a Huawei Cloud user with programmatic access.'] }
function editLogin(x) {
  const a0 = x?.a || 'claude', kept = x?.key ? 'Saved. Type here only to replace it' : ''
  const secretField = (id, label, hint) => `<label>${label}<input id="${id}" type="password" autocomplete="off" spellcheck="false" placeholder="${kept || hint}"></label>`
  const fields = a => (`<label>Name<input id="ln" maxlength="60" placeholder="${{ claude: 'e.g. Work account', codex: 'e.g. Codex', openai: 'e.g. OpenAI', compat: 'e.g. OpenRouter', codearts: 'e.g. CodeArts work' }[a]}" value="${esc(x?.name)}"></label>`) +
    (a === 'compat' ? `<label>Address<input id="lu" list="lul" spellcheck="false" placeholder="https://…/v1" value="${esc(x?.url)}"><datalist id="lul"><option value="https://openrouter.ai/api/v1">OpenRouter</option><option value="http://localhost:11434/v1">Ollama on this Mac</option></datalist></label>` : '') +
    (AG[a].api ? secretField('lk', 'API key', a === 'compat' ? 'Leave empty if the server needs none' : 'Kept in the macOS Keychain') + `<label>Usual model<input id="lm" list="lml" spellcheck="false" value="${esc(x ? x.m : a === 'openai' ? AG.openai.m[0][0] : '')}" placeholder="Press Test to see the list"><datalist id="lml">${models(a, x?.id).map(m => `<option value="${esc(m[0])}">`).join('')}</datalist></label>
<label>Stop at this much per month, US$<input id="lc" inputmode="decimal" placeholder="No cap" value="${x?.cap ?? ''}"></label><div class="two"><label>Input price, US$ per 1M tokens<input id="li" inputmode="decimal" placeholder="${a === 'openai' ? 'Known for listed models' : 'Needed for a cap'}" value="${x?.pin ?? ''}"></label><label>Output price<input id="lo" inputmode="decimal" value="${x?.pout ?? ''}"></label></div><p class="note">The amount is counted by Agent Flow, and the request that reaches the cap is still paid. Set a limit at the provider too.</p>` : '') +
    (a === 'codearts' ? secretField('lk', 'Access key (AK)', 'Kept in the macOS Keychain') + secretField('lk2', 'Secret key (SK)', 'Kept in the macOS Keychain') : '')
  const values = () => ({ id: x?.id, a: $('lt')?.value || a0, name: $('ln')?.value, url: $('lu')?.value, m: $('lm')?.value, cap: $('lc')?.value.trim(), pin: $('li')?.value.trim(), pout: $('lo')?.value.trim(), key: $('lk')?.value, key2: $('lk2')?.value })
  const again = async () => { await reload(); await getLogins(); if (tab === 'agents') agentsPage() }
  const signs = a => a === 'claude' || a === 'codex'
  dialog(`<h3>${x ? esc(x.name) : 'New connection'}</h3>${x ? '' : `<label>Type<select id="lt">${Object.entries(KINDS).map(([k, t]) => `<option value="${k}">${t[0]}</option>`).join('')}</select></label>`}<div id="lf"></div>${x && !AG[a0].api ? `<p class="note">${esc([loginState(x) || (signs(a0) ? 'Signed in' : 'Ready'), x.email].filter(Boolean).join(' · '))}</p>` : ''}<p class="note" id="lnote"></p><p id="lres" role="status"></p>`, async () => {
    const v = values()
    const { id } = await api('login', v), sign = signs(v.a) && !x?.ok
    if (sign) await api('login/signin', { id })
    await again(); say(sign ? 'Finish signing in, in Terminal' : 'Saved')
  })
  const mini = (t, f) => { const b = make('button', { type: 'button', textContent: t, onclick: f }); $('dno').after(b); return b }
  const failed = e => { $('derr').textContent = e.message }
  const tryIt = mini('Test', async () => { // saves first, so the key goes to the Keychain and the test uses exactly what the agents will
    const v = values()
    $('derr').textContent = ''; tryIt.disabled = $('dok').disabled = true; $('lres').textContent = 'Testing'
    try {
      const { id } = await api('login', v), t = await api('login/test', { id, m: v.m })
      await again(); editLogin(LG.find(y => y.id === id))
      $('lres').className = t.ok ? 'good' : 'warn'
      $('lres').textContent = !t.ok ? t.why : !v.m?.trim() ? `Connected. ${t.models.length} models found. Choose the usual model, then test again.` : t.tools ? `Works. ${v.m} can use tools, so it can read and edit files.` : `Connected, but ${v.m} did not use the test tool. Use it only for text, or choose another model.`
    } catch (e) { failed(e); $('lres').textContent = ''; tryIt.disabled = $('dok').disabled = false }
  })
  const draw = () => {
    const a = $('lt')?.value || a0
    $('lf').innerHTML = fields(a); $('lnote').textContent = KINDS[a][1]; tryIt.hidden = !AG[a].api
    $('dok').textContent = signs(a) && !x?.ok ? 'Save and sign in' : 'Save'
  }
  if ($('lt')) $('lt').onchange = draw
  draw()
  if (!x) return
  if (x.ok && signs(x.a)) mini('Sign in again', () => act(api('login/signin', { id: x.id }).then(() => { $('dlg').close(); say('Finish signing in, in Terminal') })))
  mini('Delete', () => dropConn(x).catch(failed))
}
// Deleting asks who takes over, so no role is left without a connection.
async function dropConn(x) {
  const who = await api('login/users?id=' + x.id), others = shownConns().filter(y => y.id !== x.id && firstModel(y.a, y.own ? '' : y.id))
  const what = x.own ? 'It only leaves the list. The sign-in or key on this Mac stays, and you can put it back.' : x.a === 'claude' || x.a === 'codex' ? 'Agent Flow signs it out on this Mac. The account itself stays.' : 'Its key is removed from the Keychain. The key itself stays valid at the provider.'
  const blocked = who.length && !others.length
  dialog(`<h3>Delete ${esc(x.name)}?</h3><p class="note">${what}</p>${who.length ? `<p class="note">Used by ${esc(who.slice(0, 5).join(', '))}${who.length > 5 ? ` and ${who.length - 5} more` : ''}.</p>${blocked ? '<p class="note warn">Add another connection first, so these have something to work with.</p>' : `<label>Give them to<select id="dto">${others.map(y => `<option value="${y.id}">${esc(y.name)}${y.ok === false ? ' (not ready)' : ''}</option>`).join('')}</select></label><p class="note">Another type means another model, and each starts a new session.</p>`}` : ''}`,
    async () => { const to = $('dto')?.value; await api('login/delete', { id: x.id, to }); past = []; await reload(); moveDrafts(x, to); S = P() ? working(P()) : S; await getLogins(); if (tab === 'agents') agentsPage(); act(loadStarters()); say('Deleted') }, 'Delete')
  $('dok').disabled = !!blocked
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-edit],[data-drop],[data-back]')
  if (!b) return
  if (b.dataset.back) return act(api('login/restore', { a: b.dataset.back }).then(async () => { await reload(); await getLogins(); agentsPage(); act(loadStarters()); say('Put back') }))
  const kind = b.dataset.edit || b.dataset.drop, x = { lg: LG, ag: DB.agents, po: DB.pools }[kind].find(y => y.id === b.dataset.id)
  if (b.dataset.edit) return { lg: editLogin, ag: editAgent, po: editPool }[kind](x)
  if (kind === 'lg') act(dropConn(x)); else dropLib(kind === 'ag' ? 'agent' : 'pool', x, say)
})
$('quota').onclick = () => act(go('agents'))
document.addEventListener('click', e => { const b = e.target.closest('[data-lg]'); if (b) editLogin(LG.find(x => x.id === b.dataset.lg)); if (e.target.id === 'ladd') editLogin(); if (e.target.id === 'lref') act(getLogins(true).then(() => say('Checking'))) })
setInterval(() => { if (!document.hidden) getLogins().catch(() => {}) }, 60_000)
document.addEventListener('visibilitychange', () => { if (!document.hidden) getLogins().catch(() => {}) })

// ---------- agents and pools ----------
function agentsPage() {
  const row = (kind, x, about) => withTools(`<button class="lib" data-${kind}="${x.id}"><b>${esc(x.name)}</b><span>${about}</span></button>`, kind, x), name = id => DB.agents.find(a => a.id === id)?.name
  $('page').innerHTML = `<div class="form"><div class="mbar"><h3>Connections</h3><button id="lref">Refresh</button><button class="pri" id="ladd">+ Connection</button></div><p class="note">Where the work runs: an account you are signed in to, or a service with a key. A role can use one directly, so this is all you need.</p><div id="logins">${loginRows()}</div><div class="mbar"><h3>Agents</h3><button id="aadd">+ Agent</button></div><p class="note">Optional. A worker with a name of its own: one of the connections above, plus a model, standing instructions and how many jobs it takes at once. Several agents can share a connection.</p>
${DB.agents.map(x => row('ag', x, `<i class="ic-${x.a}"></i>${esc(source(x))} · ${esc(model(x))} · ${x.max} at once${x.p ? ' · ' + esc(x.p.slice(0, 80)) : ''}`)).join('') || '<p>No agents yet.</p>'}
<div class="mbar"><h3>Pools</h3><button id="padd" ${DB.agents.length ? '' : 'disabled'}>+ Pool</button></div><p class="note">Give a role to a pool and the least busy agent in it takes each job. Answers and continued sessions go back to the same agent, so it keeps its context and cache.</p>
${DB.pools.map(x => row('po', x, esc(x.members.map(name).join(', ')))).join('') || `<p>${DB.agents.length ? 'No pools yet.' : 'Add an agent first.'}</p>`}</div>`
  $('aadd').onclick = () => editAgent(); $('padd').onclick = () => editPool()
  document.querySelectorAll('.lib[data-ag],.lib[data-po]').forEach(b => { b.onclick = () => b.dataset.ag ? editAgent(DB.agents.find(x => x.id === b.dataset.ag)) : editPool(DB.pools.find(x => x.id === b.dataset.po)) })
}
const saved = async text => { await reload(); agentsPage(); show(); say(text) }
function dropLib(kind, x, tell) { if (confirm(`Delete ${x.name}? Roles that use it keep its connection and model.`)) api(kind + '/delete', { id: x.id }).then(() => { $('dlg').close(); return saved('Deleted') }).catch(e => tell(e.message)) }
function remover(kind, x) {
  if (!x) return
  const b = make('button', { type: 'button', textContent: 'Delete', onclick: () => dropLib(kind, x, t => { $('derr').textContent = t }) })
  $('dno').after(b); b.style.marginRight = 'auto'
}
function editAgent(x) {
  const o = x || { name: '', a: 'claude', m: 'sonnet', p: '', max: 2 }, one = shownConns().find(y => firstModel(y.a, y.own ? '' : y.id))
  if (!x && DB.own?.claude?.off && one) pickSource(o, `c:${one.a}:${one.own ? '' : one.id}`)
  dialog(`<h3>${x ? 'Edit agent' : 'New agent'}</h3><label>Name<input id="an" maxlength="60" placeholder="e.g. Careful reviewer" value="${esc(o.name)}"></label>${pickHtml(o)}<label>Jobs at once<select id="ax">${[1, 2, 3, 4, 5].map(i => `<option ${i === o.max ? 'selected' : ''}>${i}</option>`).join('')}</select></label><label>Standing instructions<textarea id="ap" rows="5" placeholder="Added to every job this agent gets">${esc(o.p)}</textarea></label>`,
    async () => { await api('agent', { id: x?.id, name: $('an').value, ...picked(), p: $('ap').value, max: +$('ax').value }); await saved('Saved') })
  const picked = pickWire(o)
  remover('agent', x)
}
function editPool(x) {
  dialog(`<h3>${x ? 'Edit pool' : 'New pool'}</h3><label>Name<input id="pn" maxlength="60" placeholder="e.g. Reviewers" value="${esc(x?.name)}"></label><fieldset><legend>Agents in this pool</legend>${DB.agents.map(a => `<label class="team"><input type="checkbox" name="member" value="${a.id}" ${x?.members.includes(a.id) ? 'checked' : ''}><span><b>${esc(a.name)}</b><small>${esc(source(a))} · ${esc(model(a))}</small></span></label>`).join('')}</fieldset>`,
    async () => { await api('pool', { id: x?.id, name: $('pn').value, members: [...document.querySelectorAll('[name=member]:checked')].map(e => e.value) }); await saved('Saved') })
  remover('pool', x)
}
$('tree').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.p) act(choose(b.dataset.p)); if (b.dataset.add) act(addProject(b.dataset.add)); if (b.dataset.ws) editWs(DB.workspaces.find(w => w.id === b.dataset.ws)) }
$('asks').onclick = e => { const b = e.target.closest('button'); if (b) act(choose(b.dataset.p, DB.runs.find(r => r.id === b.dataset.r)?.boss ? 'chat' : 'runs', b.dataset.r, +b.dataset.n)) }
$('runs').onclick = e => { const b = e.target.closest('button'); if (b) act(go('runs', b.dataset.r)) }
document.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => act(go(b.dataset.tab)) })
$('bossset').onclick = () => {
  const b = { a: 'claude', m: 'sonnet', p: '', ...P().boss }
  dialog(`<h3>Lead</h3><p class="note">Takes your request, assigns the team, checks results, orders fixes and reports. Can read files but not edit them.</p>${pickHtml(b)}<label>Standing instructions<textarea id="bp" rows="5" placeholder="e.g. Ask me before adding a library">${esc(b.p)}</textarea></label>`, async () => { P().boss = await api('boss', { pid, ...picked(), p: $('bp').value }); say('Saved') })
  const picked = pickWire(b)
}

// ---------- flow editing ----------
// Changes to the team stay a draft, kept on this computer, until Save. Chat and runs use the saved team.
let drafts = {}
try { drafts = JSON.parse(localStorage.getItem('af-d')) || {} } catch {}
const same = f => JSON.stringify([f.n.map(n => [n.id, n.a, n.m, n.l || '', n.t, n.p, n.w || 0, n.c || 0, n.g || '', n.col || '', n.x, n.y]), f.e])
const dirty = () => !!drafts[pid]
const working = p => cp(drafts[p.id] || p.flow)
const storeDrafts = () => { try { localStorage.setItem('af-d', JSON.stringify(drafts)) } catch {} }
function showDirty() {
  const d = dirty()
  $('dirty').hidden = !d
  document.querySelector('[data-tab=flow]').classList.toggle('unsaved', d)
}
function save() {
  if (same(S) === same(P().flow)) delete drafts[pid]; else drafts[pid] = cp(S)
  storeDrafts(); showDirty()
}
async function saveTeam() {
  if (!dirty()) return
  const id = pid
  await api('flow', { pid: id, flow: S })
  delete drafts[id]; storeDrafts(); await reload()
  if (id === pid) { S = cp(P().flow); show() }
  say('Saved. The lead and new runs use this team now.')
}
function moveDrafts(x, to) {
  const t = shownConns().find(y => y.id === to)
  if (to === undefined || !t) return
  for (const f of Object.values(drafts)) for (const n of f.n) if (!n.g && (x.own ? n.a === x.a && !n.l : n.l === x.id)) {
    const m = n.a === t.a && !AG[t.a].api && n.m
    pickSource(n, `c:${t.a}:${t.own ? '' : t.id}`); if (m) n.m = m
  }
  storeDrafts()
}
const keep = () => { past.push(JSON.stringify(S)); if (past.length > 60) past.shift() }
const flowList = () => { $('flows').innerHTML = '<option value="">Open flow</option>' + starters.map((f, i) => `<option value="s${i}">${esc(f.name)}</option>`).join('') + Object.keys(P().flows || {}).map(k => `<option value="f${esc(k)}">${esc(k)}</option>`).join('') }
$('flows').onchange = e => { const k = e.target.value; e.target.value = ''; const f = k[0] === 's' ? starters[+k.slice(1)].flow : P().flows[k.slice(1)]; if (!f) return; keep(); S = cp(f); sel = null; save(); show(); fit(); say('Flow opened. Press Save to use it.') }
$('savef').onclick = () => act(api('flow', { pid, flow: S, name: $('fname').value }).then(r => { P().flows = r.flows; flowList(); $('fname').value = ''; say('Flow saved') }))
$('dsave').onclick = () => act(saveTeam())
$('ddrop').onclick = () => { keep(); delete drafts[pid]; storeDrafts(); S = cp(P().flow); sel = null; show(); fit(); say('Changes discarded. Undo brings them back.') }
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 's' && editing()) { e.preventDefault(); act(saveTeam()) } })
$('undo').onclick = () => { if (!past.length) return; S = JSON.parse(past.pop()); sel = null; save(); show(); say('Undone') }
const addBox = x => {
  keep()
  const id = Math.max(0, ...S.n.map(n => n.id)) + 1, y = S.n.length ? Math.max(...S.n.map(n => n.y)) + 140 : 0
  S.n.push({ id, a: 'claude', m: 'sonnet', t: 'New role', p: '', w: 0, x: 90, y })
  assign(S.n.at(-1), x)
  save(); sel = id; show(); fit()
}
// Who does a box: a connection directly, or an agent or pool of your own.
function assign(n, x) {
  const l = libs().find(y => y.g === x)
  if (l) Object.assign(n, { g: x, a: l.pool[0].a, m: l.pool[0].m, l: l.pool[0].l })
  else { delete n.g; pickSource(n, x) }
  n.c = 0
}
$('addlib').onchange = e => { const g = e.target.value; e.target.value = ''; if (g) addBox(g) }
$('task').oninput = () => { try { localStorage.setItem('af-t-' + pid, $('task').value) } catch {} }
$('new').onsubmit = e => { e.preventDefault(); if (dirty()) return say('Save or discard your changes first. Run flow uses the saved team.'); act((async () => { const { id } = await api('run', { pid, task: $('task').value }); await reload(); await go('runs', id); say('Started. You can close this window, the work goes on.') })()) }

// ---------- chat ----------
// The chat tab is one long talk with the supervisor; a run in the history shows that run alone.
let rview = 'chat', to = null, more = 12
const opened = new Set(), V = new Map()
try { rview = localStorage.getItem('af-rv') || rview } catch {}
const chatting = () => tab === 'chat' || (tab === 'runs' && rview === 'chat')
const label = s => s === 'done' ? '' : `<span class="tag ${s}">${NODE[s]}</span>`
const who = n => `${n.who ? n.who + ' · ' : ''}${source(n)} ${model(n)}`
const run = id => V.get(id) || V.set(id, { r: null, old: true, steps: {}, ended: new Set() }).get(id)
const talk = () => DB.runs.filter(r => r.pid === pid && r.boss && r.created > (P()?.boss?.since || 0)).sort((a, b) => a.created - b.created)
const shown = () => tab === 'chat' ? talk().slice(-more).map(r => r.id) : tab === 'runs' && rid ? [rid] : []
document.addEventListener('toggle', e => { const k = e.target.dataset?.d; if (k) e.target.open ? opened.add(k) : opened.delete(k) }, true)
function chat() {
  if (!chatting()) { if (tab === 'runs' && R && by(sel) && $('tinfo')) story(R, by(sel), true); return }
  const box = $('chat'), ids = shown(), end = stick, at = tab + pid + (tab === 'runs' ? rid : ''), first = box.dataset.at !== at
  const list = ids.flatMap(id => { const v = run(id); return v.r ? turns(v.r, v.steps, { brief: true, open: opened, who, label, color }) : [] })
  if (tab === 'chat' && talk().length > more) list.unshift({ key: 'more', html: '<button id="cmore">Show earlier</button>' })
  if (!list.length && !ids.length) list.push({ key: 'hello', html: `<div class="hello"><h2>${P().flow.n.length ? 'What should we work on?' : 'This project has no team yet'}</h2><p>The lead answers questions, hands jobs to the team, checks the results and reports back here.</p>${P().flow.n.length ? `<p>Team: ${esc(P().flow.n.map(n => n.t).join(', '))}</p>` : ''}<button data-go="flow">${P().flow.n.length ? 'Edit team' : 'Set up team'}</button></div>` })
  if (ids.length) list.unshift({ key: 'graph', html: '' })
  paint(box, list)
  graph()
  if (end || first) box.scrollTop = box.scrollHeight
  if (list.length) box.dataset.at = at
  side()
}
// The graph beside the chat, like a git graph: the lead on the first line, one line for each teammate, a branch where a job is given and a merge where the result comes back.
// It is part of the chat, so both scroll together, and each point sits next to its message.
function graph() {
  const C = $('chat'), box = C.parentElement, G = [...C.children].find(e => e.dataset.k === 'graph')
  if (!G) { box.style.removeProperty('--gw'); return }
  const art = new Map([...C.children].map(e => [e.dataset.k, e])), rs = shown().map(id => V.get(id)?.r).filter(Boolean), lanes = new Map()
  for (const r of rs) for (const n of r.flow.n) if (!n.b && art.has(`${r.id}-n${n.id}`)) { const k = `${n.k ?? n.id} ${n.t}`; if (!lanes.has(k)) lanes.set(k, lanes.size + 1) }
  const step = Math.max(7, Math.min(18, (C.clientWidth * .2 - 24) / (lanes.size || 1))), wide = 24 + step * lanes.size, off = C.clientWidth < 330
  box.style.setProperty('--gw', off ? '0px' : wide + 'px')
  if (off) { G.innerHTML = G.was2 = ''; return }
  const top = G.getBoundingClientRect(), x0 = art.get(rs[0] && rs[0].id + '-task')?.getBoundingClientRect().left - top.left - wide + 8
  const X = n => x0 + (n.b ? 0 : lanes.get(`${n.k ?? n.id} ${n.t}`) * step), mid = e => { const b = e.getBoundingClientRect(); return Math.round(b.top - top.top + Math.min(b.height / 2, 16)) }
  const paths = [], points = [], trunk = []
  const wire = (x, y, a, b, c, thin) => {
    if (b <= y + 2) return
    const h = Math.min(18, (b - y) / 2)
    const d = x === a ? `M${x} ${y}V${b}` : a > x ? `M${x} ${y}C${x} ${y + h} ${a} ${y} ${a} ${y + h}V${b}` : `M${x} ${y}V${b - h}C${x} ${b} ${a} ${b - h} ${a} ${b}`
    paths.push(`<path d="${d}" stroke="${c}"${thin ? ' stroke-dasharray="2 4"' : ''}/>`)
  }
  for (const r of rs) {
    const at = {}, boss = r.flow.n.filter(n => n.b)
    for (const k of [r.id + '-task', ...(r.notes || []).map((_, i) => `${r.id}-say${i}`)]) if (art.has(k)) { const y = mid(art.get(k).firstElementChild); trunk.push(y); points.push(`<span class="pt own" style="left:${x0}px;top:${y}px"></span>`) }
    for (const n of r.flow.n) {
      const s = r.nodes[n.id], x = X(n)
      const rows = n.b ? [...Array(s.qa.length + 2).keys()].map(i => art.get(`${r.id}-n${n.id}-${i}`)).filter(Boolean).map(e => e.querySelector('header')) : [art.get(`${r.id}-n${n.id}`)?.querySelector('[data-task]')].filter(Boolean)
      if (!rows.length) continue
      const ys = rows.map(mid)
      at[n.id] = { x, y: ys[0], end: ys.at(-1) }
      if (n.b) trunk.push(...ys)
      const tip = `${n.t}: ${NODE[s.state]}${n.j ? '. ' + n.j.replace(/\s+/g, ' ').slice(0, 100) : ''}`
      ys.forEach((y, i) => points.push(`<button class="pt ${i === ys.length - 1 ? s.state : ''}${n.b ? ' lead' : ''}" data-task="${r.id}:${n.id}" style="--c:${color(n)};left:${x}px;top:${y}px" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`))
      s.qa.forEach((_, i) => { const e = art.get(`${r.id}-a${n.id}-${i}`); if (e) points.push(`<span class="pt own" style="left:${x}px;top:${mid(e.firstElementChild)}px"></span>`) })
    }
    const start = art.get(r.id + '-task') && mid(art.get(r.id + '-task').firstElementChild)
    for (const n of r.flow.n) {
      const p = at[n.id]
      if (!p || n.b) continue
      const giver = boss.findLast(b => b.id < n.id), into = r.flow.e.filter(e => e[1] === n.id && at[e[0]])
      const row = giver && [...art.values()].map(e => e.querySelector(`.job[data-task="${r.id}:${n.id}"]`)).find(Boolean)
      if (row) trunk.push(mid(row))
      if (giver) wire(x0, row ? mid(row) : at[giver.id]?.end ?? start, p.x, p.y, color(n))
      else if (!into.length) wire(x0, start, p.x, p.y, color(n))
      for (const [a] of into) if (!r.flow.n.find(q => q.id === a).b) wire(at[a].x, at[a].end, p.x, p.y, color(r.flow.n.find(q => q.id === a)), !!giver)
      for (const [a, b] of r.flow.e) if (a === n.id && at[b] && r.flow.n.find(q => q.id === b).b) wire(p.x, p.end, x0, at[b].y, color(n))
    }
  }
  if (trunk.length > 1) paths.unshift(`<path d="M${x0} ${Math.min(...trunk)}V${Math.max(...trunk)}" stroke="#6f737a"/>`)
  const html = `<svg aria-hidden="true">${paths.join('')}</svg>${points.join('')}`
  if (G.was2 !== html) { G.innerHTML = html; G.was2 = html; if (task) mark() }
}
let drawing = 0
const regraph = () => { cancelAnimationFrame(drawing); drawing = requestAnimationFrame(() => { if (chatting()) graph() }) }
new ResizeObserver(regraph).observe($('chat'))
$('chat').addEventListener('toggle', regraph, true)
const mark = () => document.querySelectorAll('#chat [data-task]').forEach(b => b.classList.toggle('on', !!task && b.dataset.task === `${task.id}:${task.node}`))
// The task opened from the chat: where it came from, what it was given, how it worked and where the result went.
let task = null
function side() {
  const B = $('panel'), r = task && shown().includes(task.id) && V.get(task.id)?.r, n = r && r.flow.n.find(x => x.id === task.node)
  B.hidden = !n
  mark()
  if (!n) return
  const key = `${r.id}:${n.id}`
  if (B.dataset.t !== key || !$('tinfo')) { B.dataset.t = key; B.innerHTML = STORY; B.scrollTop = 0 }
  B.classList.add('wide', 'task')
  story(r, n)
}
// One task from top to bottom in three steps: what came in and from whom, the work, and what went on to whom.
const STORY = '<div id="tinfo"></div><ol id="story"><li id="tin"></li><li id="twork"><div class="sh"></div><div id="work" class="chat"></div></li><li id="tout"></li></ol>'
const put = (e, html) => { if (e.was !== html) { e.innerHTML = html; e.was = html } }
function story(r, n, map) {
  const s = r.nodes[n.id], node = id => r.flow.n.find(x => x.id === id), started = x => r.nodes[x.id].start, all = run(r.id).steps[n.id] || []
  const go = (x, text) => `<button class="chip" style="--c:${color(x)}" ${map ? `data-n="${x.id}"` : x.b ? `data-see="${x.id < n.id ? 'job' : `${r.id}-n${x.id}-0`}"` : `data-task="${r.id}:${x.id}"`}><i class="ic-${x.a}"></i>${esc(text || x.t)}</button>`
  const you = back => back && !map ? `<button class="chip" data-see="${r.id}-task">You</button>` : '<span class="chip">You</span>'
  const boss = !n.b && r.flow.n.findLast(x => x.b && x.id < n.id), next = r.flow.n.find(x => x.b && x.id > n.id)
  const from = r.flow.e.filter(e => e[1] === n.id).map(e => node(e[0])).filter(x => !x.b)
  const to = n.b ? r.flow.n.filter(x => next && !x.b && x.id > n.id && x.id < next.id || !next && x.j && x.id > n.id) : r.flow.e.filter(e => e[0] === n.id).map(e => node(e[1])).filter(x => !x.b)
  const head = (title, word, people, when) => `<div class="sh"><h4>${title}</h4>${people ? `<span>${word}</span>${people}` : ''}${when ? `<small>${time(when)}</small>` : ''}</div>`
  put($('tinfo'), `<div class="mbar" style="--c:${color(n)}"><i class="ic-${n.a}"></i><h3>${esc(n.t)}</h3><span class="tag ${s.state}">${NODE[s.state]}</span>${map ? '' : '<button id="tclose" aria-label="Close">✕</button>'}</div>`)
  // 1. What came in
  const first = !from.length && !(n.b > 1), job = n.j || (first ? r.task : ''), long = job.length > 420, k = `${r.id}-g${n.id}`
  const prompt = all.find(x => x.k === 'prompt')?.text || s.prompt
  put($('tin'), head('Received', 'from', (boss ? go(boss) : first ? you(true) : '') + from.map(x => go(x)).join(''), first ? (boss ? r.nodes[boss.id].end : r.created) : Math.max(0, ...[boss, ...from].map(x => x && r.nodes[x.id].end || 0)) || started(n)) +
    (job ? `<div class="given chat ${long && !opened.has(k) ? 'long' : ''}">${md(job)}</div>${long ? `<button class="link" data-more="${k}">${opened.has(k) ? 'Show less' : 'Show all'}</button>` : ''}` : '') +
    from.map(x => { const o = r.nodes[x.id]; return fold(opened, `${k}-${x.id}`, 'job chat', `Result of <b>${esc(x.t)}</b>`, brief(o.text || o.error || 'Not ready yet'), md(o.text || o.error || 'Not ready yet')) }).join('') +
    (prompt ? fold(opened, k + '-p', 'pr', `Everything sent to ${source(n)}`, '', `<pre>${esc(prompt)}</pre>`) : ''))
  // 2. The work
  $('twork').className = s.state
  put($('twork').firstChild, `<h4>Work</h4><span>${esc(who(n))}</span>${s.start ? `<small>${time(s.start)}${s.end ? '–' + time(s.end) : ''}</small>` : ''}`)
  const list = turns(r, run(r.id).steps, { only: n.id, open: opened, who, label, color })
  paint($('work'), list.length ? list : [{ key: 'none', html: `<p class="note">${started(n) ? 'Loading' : s.state === 'stopped' || s.state === 'skip' ? 'It did not start.' : 'Not started yet. It waits for the steps before it.'}</p>` }])
  // 3. What went on
  const done = s.state === 'done', people = to.length ? to.map(x => go(x)).join('') : next && !n.b ? (started(next) && !map ? go(next) : `<span class="chip">Lead</span>`) : boss ? '<span class="chip">Lead</span>' : you()
  $('tout').className = done ? 'done' : ''
  put($('tout'), head(n.b && to.length ? 'Assigned' : 'Handed on', 'to', done || !n.b ? people : '', done && s.end) +
    (done ? `<div class="say gave chat" style="--c:${color(n)}">${handedOn(r, n, opened, all)}</div>` : `<p class="note">${{ ask: 'Waiting for your answer first.', fail: 'Nothing was handed on, because the work failed.', stopped: 'Nothing was handed on, because the work was stopped.', skip: 'Nothing was handed on, because this step was skipped.' }[s.state] || 'Nothing yet. The result appears here when the work is done.'}</p>`))
}
document.addEventListener('click', e => { const k = e.target.dataset?.more; if (k) { opened.has(k) ? opened.delete(k) : opened.add(k); chat() } })
// Clicking a choice answers the question. "Something else" goes on in the message box.
async function pickAnswer(box, text) {
  const [id, node] = box.dataset.ask.split(':'), off = v => box.querySelectorAll('button,input').forEach(x => { x.disabled = v })
  off(true)
  try { await api('answer', { id, node: +node, text }); show() } catch (e) { off(false); throw e }
}
const ticked = box => [...box.querySelectorAll('input:checked')].map(x => x.value)
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ask] button'), box = b?.closest('[data-ask]')
  if (!box) return
  if (b.dataset.opt) act(pickAnswer(box, b.dataset.opt))
  if ('many' in b.dataset) act(pickAnswer(box, ticked(box).join(', ')))
  if ('other' in b.dataset) {
    to = box.dataset.ask.replace(':', '')
    if (innerWidth <= 900 && task) { task = null; side() }
    bars()
    if (!$('say').value && ticked(box).length) $('say').value = ticked(box).join(', ') + ', '
    $('say').focus()
  }
})
document.addEventListener('change', e => { const box = e.target.closest('[data-ask]'); if (box) box.querySelector('[data-many]').disabled = !ticked(box).length })
function see(where) { // back to the place in the chat
  const e = where === 'job' ? document.querySelector(`#chat .job[data-task="${task.id}:${task.node}"]`) || $('chat').querySelector(`.tm [data-task="${task.id}:${task.node}"]`) : [...$('chat').children].find(x => x.dataset.k === where)
  if (!e) return
  stick = false
  e.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' })
  e.classList.remove('flash'); void e.offsetWidth; e.classList.add('flash')
  if (innerWidth <= 900) { task = null; side() }
}
document.addEventListener('click', e => {
  const b = e.target.closest('button')
  if (b?.dataset.task) { const [id, node] = b.dataset.task.split(':'); task = task?.id === id && task.node === +node && b.closest('#chat') ? null : { id, node: +node }; side() }
  if (b?.dataset.see) see(b.dataset.see)
  if (b?.id === 'tclose') { task = null; side() }
})
addEventListener('keydown', e => { if (e.key === 'Escape' && task && !$('dlg').open) { task = null; side() } })
async function pull(id) { // fetches only what is new for each box
  const v = run(id)
  if (v.busy) { v.again = true; return }
  v.busy = true
  try {
    do {
      v.again = false
      if (v.old || !v.r) { v.old = false; v.r = await api(`run?pid=${DB.runs.find(r => r.id === id).pid}&id=${id}`) }
      const r = v.r
      for (const n of r.flow.n) {
        const s = r.nodes[n.id]
        if (!s.start || v.ended.has(n.id + ':' + s.end)) continue
        const got = await api(`steps?pid=${r.pid}&id=${r.id}&node=${n.id}&from=${v.steps[n.id]?.length || 0}`)
        ;(v.steps[n.id] ||= []).push(...got)
        if (s.end && s.state !== 'run') v.ended.add(n.id + ':' + s.end)
      }
    } while (v.again || v.old)
  } finally { v.busy = false }
  if (shown().includes(id)) chat()
}
// Stay at the newest message unless the reader scrolled up, also when the bars around the chat grow.
let stick = true
$('chat').addEventListener('scroll', e => { const c = e.target; stick = c.scrollHeight - c.scrollTop - c.clientHeight < 90 })
new ResizeObserver(() => { if (stick) $('chat').scrollTop = $('chat').scrollHeight }).observe($('chat'))
function openChat() { chat(); for (const id of shown()) act(pull(id)) }
const asking = () => DB.runs.filter(r => shown().includes(r.id) && r.state !== 'done' && r.state !== 'stopped' && r.state !== 'fail').flatMap(r => r.asks.map(a => ({ ...a, id: r.id, k: r.id + a.node })))
function bars() {
  const asks = asking(), last = talk().at(-1), busy = last && ['queue', 'run', 'ask'].includes(last.state)
  $('cbar').hidden = tab !== 'chat'
  $('cstate').innerHTML = last ? `<span class="tag ${last.state}">${last.state === 'done' ? 'Ready' : RUN[last.state]}</span>` : '<span class="tag">Ready</span>'
  $('cstop').hidden = !busy; $('cresume').hidden = !last || !['fail', 'stopped'].includes(last.state); $('cnew').hidden = !last || busy
  $('composer').hidden = !chatting() || (tab === 'runs' && !asks.length)
  if (to !== 'boss' || !asks.length) to = asks.find(a => a.k === to)?.k ?? asks[0]?.k ?? null
  $('towho').innerHTML = asks.map(a => `<button type="button" data-to="${a.k}" aria-pressed="${a.k === to}">Answer ${esc(a.title)}</button>`).join('') + (asks.length && tab === 'chat' && !asks.some(a => a.lead) ? `<button type="button" data-to="boss" aria-pressed="${to === 'boss'}">Message the lead</button>` : '')
  $('say').placeholder = asks.length ? 'Type your answer' : busy ? 'Add something. The lead reads it when the team finishes this batch.' : 'Tell the lead what you want'
}
$('towho').onclick = e => { const b = e.target.closest('button'); if (!b) return; to = b.dataset.to; for (const x of $('towho').children) x.setAttribute('aria-pressed', x === b); $('say').focus() }
$('chat').addEventListener('click', e => { if (e.target.id === 'cmore') { more += 12; openChat() }; if (e.target.dataset.go) act(go(e.target.dataset.go)) })
$('cstop').onclick = () => act(api('stop', { id: talk().at(-1).id }).then(() => say('Stopping')))
$('cresume').onclick = () => act(api('resume', { pid, id: talk().at(-1).id }).then(() => say('Resumed')))
$('cnew').onclick = () => { if (confirm('Start a new chat? The lead forgets this conversation. It stays in the Runs tab.')) act(api('chat/new', { pid }).then(b => { P().boss = b; show(); $('say').focus() })) }
$('say').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit() } }
$('composer').onsubmit = e => {
  e.preventDefault()
  const text = $('say').value
  if (!text.trim() || $('saygo').disabled) return
  $('saygo').disabled = true
  act((async () => {
    const a = asking().find(a => a.k === to)
    if (a) await api('answer', { id: a.id, node: a.node, text })
    else { const { id } = await api('chat', { pid, text }); run(id).old = true; await reload(); $('chat').scrollTop = $('chat').scrollHeight }
    $('say').value = ''
    show()
  })()).finally(() => { $('saygo').disabled = false })
}

// ---------- side panel ----------
function runBar() {
  bars()
  $('rbar').hidden = !R
  if (!R) return
  const open = R.state === 'queue' || R.state === 'run' || R.state === 'ask'
  $('rbar').innerHTML = `<button data-rv="chat" aria-pressed="${rview === 'chat'}">Chat</button><button data-rv="map" aria-pressed="${rview !== 'chat'}">Flow</button><span class="tag ${R.state}" style="align-self:center">${RUN[R.state]}</span>${open ? '<button id="stop">Stop</button>' : ''}${R.state === 'fail' || R.state === 'stopped' ? '<button id="resume" class="pri">Resume</button>' : ''}${!chatting() && (sel !== null || edge) ? '<button id="steps">Show steps</button>' : ''}`
}
function panel() {
  const B = $('panel'), n = by(sel), top = B.scrollTop
  B.classList.remove('wide', 'task')
  if (tab !== 'flow' && tab !== 'runs') { bars(); B.hidden = true; if (tab === 'chat') side(); return }
  if (!editing()) runBar()
  if (chatting()) return side()
  B.hidden = editing() ? !n : !R
  if (B.hidden) return
  if (editing()) {
    const known = models(n.a, n.l).some(m => m[0] === n.m), warn = lib(n) ? '' : caution(n, n.w)
    B.innerHTML = `<label>Role<input id="ft" maxlength="40" value="${esc(n.t)}"></label><div class="cols" role="group" aria-label="Colour">${PAL.map(c => `<button type="button" data-col="${c}" style="--c:${c}" aria-label="Colour ${c}" aria-pressed="${c === color(n)}"></button>`).join('')}<label title="Another colour" class="${PAL.includes(color(n)) ? '' : 'on'}"><input type="color" id="fcol" aria-label="Another colour" value="${color(n)}"></label></div><div class="two"><label>Source<select id="fa">${sources(n)}</select></label><label>Access<select id="fw"><option value="0">Read only</option><option value="1" ${n.w ? 'selected' : ''}>Can edit files</option></select></label></div>
${lib(n) ? `<p class="note">${esc(lib(n).pool.map(x => `${x.name} (${source(x)} ${model(x)})`).join(', '))}. Change it under Connections.</p>` : ''}<label ${lib(n) ? 'hidden' : ''}>Model<select id="fm">${modelOptions(n)}</select></label><label id="fcl" ${known || lib(n) ? 'hidden' : ''}>Model name<input id="fc" spellcheck="false" value="${known ? '' : esc(n.m)}"></label>${warn ? `<p class="note ${/^Files/.test(warn) ? '' : 'warn'}">${esc(warn)}</p>` : ''}
${n.a === 'claude' || AG[n.a].api ? `<label>Session<select id="fs"><option value="0">New every run</option><option value="1" ${n.c ? 'selected' : ''}>Continue the last run</option></select></label>` : ''}<label>Instructions<textarea id="fp" rows="6">${esc(n.p)}</textarea></label><div class="row"><button id="del">Delete box</button><button id="ok" class="pri">Done</button></div>`
    return
  }
  if (edge) {
    const [a, b] = edge, s = R.nodes[a]
    B.innerHTML = `<h3>${esc(by(a).t)} to ${esc(by(b).t)}</h3>${s.text ? `<div class="out" tabindex="0">${esc(by(a).b ? by(b).j : s.text)}</div>` : '<p>Nothing has been handed on here yet</p>'}`
    return
  }
  if (!n) { B.innerHTML = steps(); return }
  const s = R.nodes[n.id], q = s.qa.at(-1), draft = $('ans')?.dataset.k === R.id + n.id ? $('ans').value : ''
  const typing = document.activeElement?.id === 'ans', was = B.querySelector(`[data-ask="${R.id}:${n.id}"]`), ticks = was ? ticked(was) : []
  B.innerHTML =
    (s.state === 'ask' ? `${askBox(R, n, q, 'Question', { other: false })}<div class="q"><label>${q.o ? 'Something else' : 'Your answer'}<textarea id="ans" rows="3" data-k="${R.id + n.id}">${esc(draft)}</textarea></label><button id="send" class="pri" style="margin-top:8px">Send answer</button></div>` : '') +
    STORY
  B.classList.add('wide'); story(R, n, true); act(pull(R.id)); B.scrollTop = top
  if (typing) { $('ans')?.focus(); $('ans')?.setSelectionRange(draft.length, draft.length) }
  if (ticks.length) { const now = B.querySelector('[data-ask]'); now?.querySelectorAll('input').forEach(x => { x.checked = ticks.includes(x.value) }); if (now) now.querySelector('[data-many]').disabled = false }
}
function steps() {
  const ev = R.flow.n.filter(n => R.nodes[n.id].start).sort((a, b) => R.nodes[a.id].start - R.nodes[b.id].start)
  const rest = R.flow.n.filter(n => !R.nodes[n.id].start)
  return `<h3>#${R.no}: ${esc(R.task)}</h3><p>Started ${day(R.created)}${R.end ? ', ended ' + time(R.end) : ''}</p>${R.note ? `<div class="q"><p>${esc(R.note)}</p></div>` : ''}${R.state === 'queue' ? '<p>Waiting for another run in the same folder</p>' : ''}` +
    [...ev, ...rest].map(n => {
      const s = R.nodes[n.id], from = R.flow.e.filter(e => e[1] === n.id).map(e => by(e[0]).t), to = R.flow.e.filter(e => e[0] === n.id).map(e => by(e[1]).t)
      return `<div class="step" style="--c:${color(n)}"><button data-n="${n.id}">${esc(n.t)}</button><br><small>${esc(source(n))} ${esc(model(n))} · ${NODE[s.state]} ${time(s.start)}</small>${from.length ? `<p>From ${esc(from.join(', '))}</p>` : ''}${s.qa.map(x => `<p>Asked: ${esc(x.q)}${x.a ? `<br>You answered: ${esc(x.a)}` : ''}</p>`).join('')}${s.text ? `<p>${esc(s.text.slice(0, 160))}${s.text.length > 160 ? '…' : ''}</p>` : ''}${s.error ? `<p>${esc(s.error.slice(0, 160))}</p>` : ''}${s.state === 'done' && to.length ? `<p>Hands on to ${esc(to.join(', '))}</p>` : ''}</div>`
    }).join('')
}
$('panel').addEventListener('change', e => {
  if (!editing()) return
  const n = by(sel), x = e.target.value, i = e.target.id
  if (!n) return
  if (i === 'fm' && !x) { $('fcl').hidden = false; return $('fc').focus() }
  if (i === 'fc' && !x.trim()) return
  keep()
  if (i === 'ft') n.t = x.trim() || 'New role'
  if (i === 'fp') n.p = x
  if (i === 'fw') { n.w = +x; panel() }
  if (i === 'fs') n.c = +x
  if (i === 'fc') n.m = x.trim()
  if (i === 'fm') { n.m = x; panel() }
  if (i === 'fcol') { n.col = x; panel() }
  if (i === 'fa') { assign(n, x); panel() }
  save(); draw()
})
$('panel').addEventListener('click', e => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.id === 'del') { keep(); S.n = S.n.filter(n => n.id !== sel); S.e = S.e.filter(x => !x.includes(sel)); save(); say('Box removed. Undo brings it back.') }
  if (b.id === 'del' || b.id === 'ok') { sel = null; show() }
  if (b.dataset.n) { sel = +b.dataset.n; show() }
  if (b.dataset.col) { keep(); by(sel).col = b.dataset.col; save(); panel(); draw() }
  if (b.id === 'send') { b.disabled = true; api('answer', { id: R.id, node: sel, text: $('ans').value }).then(() => say('Answer sent. The agent is going on.')).catch(x => { b.disabled = false; say(x.message) }) }
})
$('rbar').onclick = e => {
  if (e.target.id === 'stop') act(api('stop', { id: R.id }).then(() => say('Stopping')))
  if (e.target.id === 'resume') act(api('resume', { pid, id: R.id }).then(() => say('Resumed')))
  if (e.target.dataset.rv) { rview = e.target.dataset.rv; try { localStorage.setItem('af-rv', rview) } catch {} ; sel = null; edge = null; show(); if (!chatting()) fit() }
  if (e.target.id === 'steps') { sel = null; edge = null; show() }
}

// ---------- canvas ----------
const line = (x, y, X, Y) => {
  const dx = X - x, dy = Y - y, a = Math.abs(dx)
  if (dy > a + 16) { const m = (dy - a) / 2; return `M${x} ${y}V${y + m}L${X} ${Y - m}V${Y}` }
  const o = Math.max(50, a / 2)
  return `M${x} ${y}C${x} ${y + o} ${X} ${Y - o} ${X} ${Y}`
}
function lines() {
  const st = states()
  $('lines').innerHTML = F().e.map(([a, b], i) => {
    const p = by(a), q = by(b), d = line(p.x + W / 2, p.y + H, q.x + W / 2, q.y), on = edge && edge[0] === a && edge[1] === b
    return `${on ? `<path class="pick" d="${d}"/>` : ''}<path d="${d}" stroke="${color(p)}"/><path class="tip" d="M${q.x + W / 2 - 4} ${q.y - 9}l4 5 4-5" stroke="${color(p)}"/>${st[a] === 'done' && st[b] === 'run' ? `<path class="flow" d="${d}"/>` : ''}<path class="hit" data-e="${i}" d="${d}"/>`
  }).join('') + (tmp ? `<path d="${line(tmp.x, tmp.y, tmp.X, tmp.Y)}" stroke="${tmp.c}" stroke-dasharray="2 6"/>` : '')
}
const place = () => { $('world').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.k})` }
function draw() {
  const st = states()
  place()
  $('stage').classList.toggle('linking', link !== null)
  $('nodes').innerHTML = F().n.map(n => `<div class="node ${n.id === sel ? 'sel' : ''} ${st[n.id] || ''}" data-id="${n.id}" style="--c:${color(n)};left:${n.x}px;top:${n.y}px"><button class="open" title="${esc(agentName(n))}"><i class="ic-${n.a}" role="img" aria-label="${esc(agentName(n))}"></i><b>${esc(n.t)}</b><span>${esc((lib(n) || n.who || n.gn ? agentName(n) + ' · ' : n.l ? source(n) + ' · ' : '') + boxModel(n))}${n.w ? ' · edits' : ''}${n.c ? ' · keeps session' : ''}</span></button>${st[n.id] ? `<small class="tag ${st[n.id]}">${NODE[st[n.id]]}</small>` : ''}<button class="port" ${editing() ? '' : 'tabindex="-1"'} aria-label="Hand on from ${esc(n.t)}"></button></div>`).join('')
  lines()
  $('undo').disabled = !past.length
}
function fit() {
  const s = $('stage'), w = s.clientWidth, h = s.clientHeight, n = F().n
  if (!n.length || !w) { v = { x: 40, y: 40, k: 1 }; return draw() }
  const xs = n.map(a => a.x), ys = n.map(a => a.y), x0 = Math.min(...xs), y0 = Math.min(...ys), bw = Math.max(...xs) + W - x0, bh = Math.max(...ys) + H + 22 - y0
  const k = Math.max(.35, Math.min(1.25, (w - 32) / bw, (h - 36) / bh))
  v = { k, x: (w - bw * k) / 2 - x0 * k, y: (h - bh * k) / 2 - y0 * k + 4 }
  draw()
}
const reach = (a, b, seen = new Set()) => a === b || S.e.some(([p, q]) => p === a && !seen.has(q) && (seen.add(q), reach(q, b, seen)))
function connect(a, b) {
  link = null
  if (a === b) say('Drag to another box to hand work on')
  else if (S.e.some(e => e[0] === a && e[1] === b)) say('These two are already connected')
  else if (reach(b, a)) say('That would make a loop. Connect to a later box instead.')
  else { keep(); S.e.push([a, b]); save(); say(`${by(a).t} now hands on to ${by(b).t}`) }
  draw()
}
const pt = e => { const r = $('stage').getBoundingClientRect(); return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k } }
const zoom = (f, cx = $('stage').clientWidth / 2, cy = $('stage').clientHeight / 2) => { const k = Math.max(.35, Math.min(2, v.k * f)), r = k / v.k; v = { k, x: cx - (cx - v.x) * r, y: cy - (cy - v.y) * r }; place() }
let g = null, eat = 0
$('stage').addEventListener('pointerdown', e => {
  if (e.target.closest('#zoom') || e.button || g) return
  const el = e.target.closest('.node'), id = el ? +el.dataset.id : null, port = editing() && e.target.closest('.port')
  g = { pid: e.pointerId, k: port ? 'port' : el ? 'node' : 'pan', id, hit: e.target.dataset?.e, sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y, mv: false }
  if (el) { const n = by(id); g.ox = n.x; g.oy = n.y }
})
addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.pid) return
  const dx = e.clientX - g.sx, dy = e.clientY - g.sy
  if (!g.mv && Math.hypot(dx, dy) < 7) return
  if (!g.mv) { g.mv = true; if (g.k === 'node' && editing()) keep() }
  if (g.k === 'pan' || !editing()) { v.x = g.vx + dx; v.y = g.vy + dy; return place() }
  const n = by(g.id)
  if (!n) return
  if (g.k === 'node') { n.x = Math.round(g.ox + dx / v.k); n.y = Math.round(g.oy + dy / v.k); draw() }
  if (g.k === 'port') { const p = pt(e); tmp = { c: color(n), x: n.x + W / 2, y: n.y + H, X: p.x, Y: p.y }; lines() }
})
function end(e) {
  if (!g || e.pointerId !== g.pid) return
  const q = g
  g = null; tmp = null
  if (e.type === 'pointercancel') return draw()
  eat = Date.now()
  if (q.k === 'port') {
    if (!q.mv) return pick(q.id)
    const p = pt(e), t = [...S.n].reverse().find(n => p.x > n.x - 14 && p.x < n.x + W + 14 && p.y > n.y - 24 && p.y < n.y + H + 10)
    return t ? connect(q.id, t.id) : (say('Drop the line on a box to connect it'), draw())
  }
  if (q.mv) { if (q.k === 'node' && editing()) save(); return }
  if (q.k === 'node') return tap(q.id)
  sel = null; edge = null; link = null
  if (q.hit !== undefined) { if (editing()) { keep(); S.e.splice(+q.hit, 1); save(); say('Line removed. Undo brings it back.') } else edge = R.flow.e[+q.hit] }
  show()
}
addEventListener('pointerup', end); addEventListener('pointercancel', end)
const pick = id => { link = id; say(`Tap the box that takes over from ${by(id).t}`); draw() }
const tap = id => { if (link !== null) return connect(link, id); sel = id; edge = null; show() }
$('nodes').addEventListener('click', e => { // keyboard only; pointers are handled above
  if (Date.now() - eat < 600) return
  const el = e.target.closest('.node')
  if (el) e.target.closest('.port') && editing() ? pick(+el.dataset.id) : tap(+el.dataset.id)
})
$('stage').addEventListener('wheel', e => { e.preventDefault(); const r = $('stage').getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.1 : .9, e.clientX - r.left, e.clientY - r.top) }, { passive: false })
$('zin').onclick = () => zoom(1.2); $('zout').onclick = () => zoom(1 / 1.2); $('fit').onclick = fit
let lw = 0, lh = 0
new ResizeObserver(() => { const w = $('stage').clientWidth, h = $('stage').clientHeight; if (w && (w !== lw || Math.abs(h - lh) > 30)) { lw = w; lh = h; fit() } }).observe($('stage'))

// ---------- live updates ----------
async function reload() { DB = await api('state') }
let fetching = false, stale = false
async function refresh() { // one request at a time, always ending on the newest state
  if (fetching) { stale = true; return }
  fetching = true
  try {
    do { stale = false; const id = rid, r = await api(`run?pid=${pid}&id=${id}`); if (id === rid && tab === 'runs') { const grown = R?.flow.n.length !== r.flow.n.length; R = r; run(r.id).r = r; panel(); act(pull(r.id)); if (chatting()) return; if (grown) fit(); else draw() } } while (stale)
  } catch (e) { say(e.message) } finally { fetching = false }
}
const es = new EventSource('/api/events?t=' + TOKEN)
let lost = false
es.onerror = () => { lost = true; say('The background service is not answering. Reconnecting…') }
es.addEventListener('hello', () => { if (!lost) return; lost = false; act(reload().then(() => { show(); if (tab === 'runs' && rid) refresh(); for (const v of V.values()) v.old = true; say('Reconnected') })) })
const soon = new Set()
es.addEventListener('step', e => { const { id } = JSON.parse(e.data); if (shown().includes(id) && !soon.has(id)) { soon.add(id); setTimeout(() => { soon.delete(id); act(pull(id)) }, 150) } })
es.addEventListener('logins', e => { LG = JSON.parse(e.data); quota() })
es.addEventListener('run', e => {
  const r = JSON.parse(e.data), i = DB.runs.findIndex(x => x.id === r.id)
  if (i < 0) DB.runs.unshift(r); else DB.runs[i] = r
  tree()
  if (r.pid === pid && tab === 'runs') { runsList(); if (r.id === rid) refresh() }
  if (tab === 'chat' && shown().includes(r.id)) { bars(); run(r.id).old = true; act(pull(r.id)) }
})
// The starter teams depend on a slow check of the CLIs, so the projects open without waiting for them.
const loadStarters = async () => { starters = await api('starters'); if (P()) flowList() }
const boot = $('boot')
;(async () => {
  await reload()
  let last
  try { last = localStorage.getItem('af-p') } catch {}
  await choose(DB.projects.some(p => p.id === last) ? last : DB.projects[0]?.id ?? null)
  boot.classList.add('off')
  setTimeout(() => boot.remove(), 250)
  act(loadStarters())
})().catch(e => {
  boot.classList.add('bad')
  boot.querySelector('p').textContent = `Could not open your projects. ${e.message}`
  boot.firstChild.append(make('button', { textContent: 'Try again', onclick: () => location.reload() }))
})
let tools = null
act(api('health').then(h => {
  tools = h.tools
  $('tools').innerHTML = Object.entries(h.tools).filter(([k, t]) => k !== 'claude' || !t.ok).map(([k, t]) => `<div><b>${AG[k].n}</b> ${t.ok ? 'ready' : esc(t.why || k + ' not found')}</div>`).join('') + (h.apiKey ? '<p>ANTHROPIC_API_KEY is set, so Claude may bill the API instead of your plan</p>' : '')
  AG.codearts.m.push(...h.codeartsModels.map(m => [m, m]))
}))

// ---------- sidebars that resize ----------
// Drag the gap beside a sidebar, or focus it and use the arrow keys. Double-click puts the width back. The details panel keeps one width for forms and one for work.
let widths = {}
try { widths = JSON.parse(localStorage.getItem('af-w')) || {} } catch {}
const setWidth = (k, w) => { if (w) document.documentElement.style.setProperty('--w-' + k, w + 'px'); else document.documentElement.style.removeProperty('--w-' + k) }
for (const k in widths) setWidth(k, widths[k])
document.querySelectorAll('.grip').forEach(g => {
  const box = $(g.dataset.w), left = g.dataset.w !== 'panel', key = () => box.classList.contains('wide') ? 'work' : g.dataset.w
  const now = () => Math.round(box.getBoundingClientRect().width)
  const set = w => { const k = key(), n = w && Math.round(Math.max(+g.dataset.min, Math.min(w, innerWidth * (left ? .4 : .65)))); if (n) widths[k] = n; else delete widths[k]; setWidth(k, n); g.setAttribute('aria-valuenow', now()) }
  const keep = () => { try { localStorage.setItem('af-w', JSON.stringify(widths)) } catch {} }
  for (const [a, v] of Object.entries({ role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': { nav: 'Resize projects', runs: 'Resize runs', panel: 'Resize details' }[g.dataset.w], 'aria-valuemin': g.dataset.min })) g.setAttribute(a, v)
  g.onpointerdown = e => {
    if (e.button) return
    e.preventDefault()
    const x = e.clientX, w = now()
    g.setPointerCapture(e.pointerId); g.classList.add('on')
    g.onpointermove = m => set(w + (left ? m.clientX - x : x - m.clientX))
    g.onpointerup = g.onpointercancel = () => { g.onpointermove = g.onpointerup = g.onpointercancel = null; g.classList.remove('on'); keep() }
  }
  g.ondblclick = () => { set(0); keep() }
  g.onkeydown = e => { const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (d) { e.preventDefault(); set(now() + (left ? d : -d)); keep() } }
})
quota()
getLogins().catch(() => {})
