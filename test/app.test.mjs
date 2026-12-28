import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { setup, N, wait } from './helper.mjs'
let h
before(async () => { h = await setup() }); after(() => h.close())

test('hands results along the lines, in parallel where possible', async () => {
  const p = await h.project('p1', [N(1, 'claude', 'A'), N(2, 'codex', 'B'), N(3, 'codearts', 'C'), N(4, 'claude', 'D')], [[1, 2], [1, 3], [2, 4], [3, 4]])
  const r = await h.end(p, await h.run(p)), at = (e, d) => h.calls().find(x => x.e === e && x.duty === d)
  assert.equal(r.state, 'done'); assert.equal(r.nodes[3].text, 'out:C')
  assert.deepEqual(r.inputs[4].map(i => i.text), ['out:B', 'out:C']); assert.match(at('start', 'D').prompt, /out:B[\s\S]*out:C/)
  assert.ok(at('start', 'C').t < at('end', 'B').t)
  assert.ok(at('start', 'B').args.includes('read-only')); assert.ok(at('start', 'A').args.includes('--tools=Read,Glob,Grep')); assert.ok(at('start', 'C').args.includes('plan'))
})
test('boxes that edit files run alone', async () => {
  const p = await h.project('p2', [N(1, 'claude', 'W1', 1), N(2, 'codex', 'W2', 1), N(3, 'codearts', 'W3')])
  assert.equal((await h.end(p, await h.run(p))).state, 'done')
  let open = 0; for (const x of h.calls().filter(x => /^W/.test(x.duty)).sort((a, b) => a.t - b.t)) { open += x.e === 'start' ? 1 : -1; assert.ok(open <= 1) }
})
test('all three agents can ask, and carry on with the answer', async () => {
  const p = await h.project('p3', [N(1, 'claude', 'ASK1'), N(2, 'codex', 'ASK2'), N(3, 'codearts', 'ASK3'), N(4, 'claude', 'Z')], [[1, 4], [2, 4], [3, 4]]), id = await h.run(p)
  let r = await h.until(p, id, ['ask'])
  for (let i = 0; i < 50 && !Object.values(r.nodes).slice(0, 3).every(s => s.state === 'ask'); i++) { await wait(60); r = await h.call(`run?pid=${p}&id=${id}`) }
  assert.equal(r.nodes[1].qa[0].q, 'สีอะไร'); assert.equal((await h.call('state')).runs.find(x => x.id === id).asks.length, 3)
  assert.equal((await h.call('answer', { id, node: 1, text: ' ' })).code, 400)
  for (const n of [1, 2, 3]) assert.equal((await h.call('answer', { id, node: n, text: 'แดง' })).code, 200)
  assert.equal((await h.call('answer', { id, node: 1, text: 'ซ้ำ' })).code, 400)
  r = await h.end(p, id); assert.equal(r.state, 'done')
  assert.deepEqual([1, 2, 3].map(n => r.nodes[n].text), ['out:ASK1:แดง', 'out:ASK2:แดง', 'out:ASK3:แดง'])
  assert.deepEqual(h.calls().filter(x => x.e === 'start' && /ASK/.test(x.duty) && x.old).map(x => x.me).sort(), ['claude', 'codex'])
})
test('memory is kept per project and read by the next run', async () => {
  const a = await h.project('p4', [N(1, 'claude', 'LEARN')]), b = await h.project('p5', [N(1, 'claude', 'OTHER')])
  const r = await h.end(a, await h.run(a, 'first job')); assert.equal(r.nodes[1].text, 'out:LEARN'); assert.deepEqual(r.nodes[1].learned, ['ใช้ pnpm'])
  await h.end(a, await h.run(a)); await h.end(b, await h.run(b))
  const c = h.calls().filter(x => x.e === 'start'), second = c.filter(x => x.duty === 'LEARN')[1].prompt
  assert.match(second, /ใช้ pnpm/); assert.match(second, /first job/); assert.doesNotMatch(c.find(x => x.duty === 'OTHER').prompt, /pnpm/)
  assert.equal((await h.call('memory?pid=' + a)).text.match(/pnpm/g).length, 1); assert.equal((await h.call('memory?pid=' + b)).text, '')
  assert.equal((await h.call('memory', { pid: a, text: 'x', was: 'old' })).code, 400)
})
test('same folder queues, different folders run together', async () => {
  const f = [N(1, 'claude', 'SLOW')], a = await h.project('p6', f), b = await h.project('p7', f), c = await h.project('p6b', f, [], { dir: h.dir('p6/sub') })
  const [x, y, z] = [await h.run(a), await h.run(b), await h.run(c)]; await wait(300)
  const st = async (p, i) => (await h.call(`run?pid=${p}&id=${i}`)).state
  assert.deepEqual([await st(a, x), await st(b, y), await st(c, z)], ['run', 'run', 'queue'])
  assert.equal((await h.call('project/delete', { id: a })).code, 400)
  await h.call('stop', { id: x }); assert.equal((await h.end(a, x)).state, 'stopped'); await h.until(c, z, ['run'])
  await h.call('stop', { id: y }); await h.call('stop', { id: z }); await h.end(c, z)
})
test('failure skips what follows, and resume keeps finished boxes', async () => {
  const p = await h.project('p8', [N(1, 'claude', 'K'), N(2, 'codex', 'FAIL'), N(3, 'claude', 'L')], [[1, 2], [2, 3]]), id = await h.run(p)
  let r = await h.end(p, id); assert.deepEqual([1, 2, 3].map(n => r.nodes[n].state), ['done', 'fail', 'skip']); assert.match(r.nodes[2].error, /boom/)
  fs.writeFileSync(h.log + '.fixed', ''); await h.call('resume', { pid: p, id }); r = await h.end(p, id)
  assert.equal(r.state, 'done'); assert.equal(h.calls().filter(x => x.e === 'start' && x.duty === 'K').length, 1)
})
test('rejects bad input and strangers', async () => {
  const p = await h.project('p9', [N(1, 'claude', 'A')]), ws = (await h.call('state')).workspaces[0].id
  for (const f of [{ n: [N(1, 'claude', 'A'), N(2, 'codex', 'B')], e: [[1, 2], [2, 1]] }, { n: [N(1, 'claude', 'A', 0, '--evil')], e: [] }, { n: [N(1, 'toString', 'A')], e: [] }]) assert.equal((await h.call('flow', { pid: p, flow: f })).code, 400)
  for (const dir of ['~', '/', 'sub/dir', '']) assert.equal((await h.call('project', { ws, name: 'x', dir })).code, 400)
  assert.equal((await h.call('run', { pid: p, task: '' })).code, 400); assert.equal((await h.call(`run?pid=${p}&id=../../db`)).code, 400)
  assert.equal((await fetch(`${h.base}/api/run`, { method: 'POST', body: '{}' })).status, 403)
  assert.equal(await new Promise(r => http.get(h.base, { headers: { host: 'evil.test' } }, x => { x.resume(); r(x.statusCode) })), 403)
})
test('ready-made flows give boxes of missing agents to Claude', async t => {
  const g = await setup(['claude']); t.after(() => g.close())
  const { tools } = await g.call('health'), here = Object.keys(tools).filter(a => tools[a].ok)
  const ws = (await g.call('state')).workspaces[0].id
  await g.call('project', { ws, name: 'solo', dir: g.dir('solo') })
  const flow = (await g.call('state')).projects[0].flow
  assert.equal(flow.n.length, 5); assert.ok(flow.n.every(n => here.includes(n.a)))
  if (!tools.codex.ok) assert.equal(flow.n[2].a, 'claude')
  assert.ok((await h.call('starters'))[0].flow.n.some(n => n.a === 'codex'))
})
test('CodeArts without a key fails clearly, and works once the key is there', async t => {
  const g = await setup(undefined, { FAKE_AUTH: '1' }); t.after(() => g.close())
  let c = (await g.call('health')).tools.codearts; assert.equal(c.ok, false); assert.match(c.why, /key missing/)
  assert.ok((await g.call('starters'))[0].flow.n.every(n => n.a !== 'codearts'))
  const p = await g.project('key', [N(1, 'codearts', 'C'), N(2, 'claude', 'D')], [[1, 2]]), id = await g.run(p)
  let r = await g.end(p, id); assert.deepEqual([r.state, r.nodes[1].state, r.nodes[2].state], ['fail', 'fail', 'skip']); assert.match(r.nodes[1].error, /key missing/)
  fs.writeFileSync(g.log + '.key', ''); await g.call('resume', { pid: p, id }); r = await g.end(p, id)
  assert.equal(r.state, 'done'); assert.ok((await g.call('health')).tools.codearts.ok)
})
test('every box keeps its prompt, thinking, tool use and response', async () => {
  const p = await h.project('p10', [N(1, 'claude', 'ASKT'), N(2, 'codearts', 'CT')], [[1, 2]]), id = await h.run(p), steps = (node, from = 0) => h.call(`steps?pid=${p}&id=${id}&node=${node}&from=${from}`)
  await h.until(p, id, ['ask']); const first = ['prompt', 'info', 'think', 'think', 'tool', 'result', 'say', 'usage']
  let s = await steps(1); assert.deepEqual(s.map(x => x.k), first); assert.match(s[0].text, /in this step \(ASKT\)/); assert.equal(s[2].text, 'คิด:ASKT'); assert.equal(s[7].in, 1205)
  await h.call('answer', { id, node: 1, text: 'แดง' }); await h.end(p, id)
  s = await steps(1, 8); assert.deepEqual(s.map(x => x.k), first); assert.match(s[0].text, /Answer from the owner: แดง/)
  assert.deepEqual((await steps(2)).map(x => x.k), ['prompt', 'say'])
  assert.equal((await h.call(`steps?pid=${p}&id=${id}&node=../1`)).code, 400)
})
test('a box can carry on its session from the round before', async () => {
  const flow = (c, t = 'CARRY') => ({ n: [{ ...N(1, 'claude', t), c }], e: [] }), p = await h.project('p11', [N(1, 'claude', 'CARRY')]), calls = () => h.calls().filter(x => x.e === 'start' && /CARRY/.test(x.duty))
  const go = async () => { const id = await h.run(p, 'job'), r = await h.end(p, id); assert.equal(r.state, 'done'); return id }
  await go(); await go(); assert.deepEqual(calls().map(x => x.old), [null, null])
  await h.call('flow', { pid: p, flow: flow(1) }); const id = await go(); assert.equal(calls()[2].old, 's-CARRY'); assert.match(calls()[2].prompt, /new round[\s\S]*job/)
  assert.match((await h.call(`steps?pid=${p}&id=${id}&node=1`))[0].text, /from run 2/)
  fs.writeFileSync(h.log + '.lost', ''); await go(); fs.rmSync(h.log + '.lost'); assert.equal(calls()[3].old, null); assert.equal(calls().length, 4)
  await h.call('flow', { pid: p, flow: flow(1, 'CARRY2') }); await go(); assert.equal(calls()[4].old, null)
})
test('the supervisor hands out work, hears of failures, orders a fix and reports', async () => {
  const p = await h.project('b1', [N(1, 'claude', 'MAKE', 1), N(2, 'codex', 'BFAIL'), N(3, 'claude', 'FIX', 1)]), calls = () => h.calls().filter(x => x.e === 'start' && ['BOSS', 'MAKE', 'BFAIL', 'FIX'].includes(x.duty))
  fs.rmSync(h.log + '.fixed', { force: true }); fs.writeFileSync(h.log + '.bad', '')
  assert.equal((await h.call('boss', { pid: p, m: '--x' })).code, 400); await h.call('boss', { pid: p, m: 'sonnet', p: 'ถามก่อน' })
  const { id } = await h.call('chat', { pid: p, text: 'งานใหญ่' }), r = await h.end(p, id)
  assert.equal(r.state, 'done'); assert.deepEqual(r.flow.n.map(n => [n.t, r.nodes[n.id].state]), [['Lead', 'done'], ['MAKE', 'done'], ['BFAIL', 'fail'], ['Lead', 'done'], ['FIX', 'done'], ['Lead', 'done']])
  assert.equal(r.nodes[r.flow.n.at(-1).id].text, 'รายงาน: เสร็จ')
  const c = calls(); assert.deepEqual(c.map(x => x.duty), ['BOSS', 'BOSS', 'MAKE', 'BFAIL', 'BOSS', 'FIX', 'BOSS']); assert.deepEqual(c.filter(x => x.duty === 'BOSS').map(x => x.old), [null, 's-BOSS', 's-BOSS', 's-BOSS'])
  assert.match(c[0].prompt, /2\. BFAIL[\s\S]*ถามก่อน/); assert.match(c[1].prompt, /no team number "99"/); assert.match(c[2].prompt, /assigned you this job[\s\S]*ทำ ก/); assert.match(c[3].prompt, /out:MAKE/); assert.match(c[4].prompt, /Failed: boom/)
  assert.equal(r.inputs[2][0].text, 'ทำ ก'); assert.ok(c[0].args.includes('--tools=Read,Glob,Grep'))
  assert.equal((await h.call('resume', { pid: p, id })).code, 400)
  fs.rmSync(h.log + '.bad'); assert.equal((await h.call(`run?pid=${p}&id=${await h.run(p)}`)).flow.n.length, 3)
})
test('memory is a folder of files', async () => {
  const p = await h.project('m1', [N(1, 'claude', 'MEM')]), get = n => fetch(`${h.base}/api/memory/file?pid=${p}&name=${encodeURIComponent(n)}&t=${h.token}`)
  const png = Buffer.from('89504e47', 'hex')
  for (const f of [{ name: 'ราคา.csv', text: 'a,b\n1,2' }, { name: 'x.png', b64: png.toString('base64') }, { name: 'p.html', text: '<script>1</script>' }]) assert.equal((await h.call('memory', { pid: p, fresh: true, ...f })).code, 200)
  assert.equal((await h.call('memory', { pid: p, name: 'x.png', text: '', fresh: true })).code, 400)
  for (const name of ['../db.json', '.x', 'a/b', '']) assert.equal((await h.call('memory', { pid: p, name, text: 'x' })).code, 400)
  assert.deepEqual((await h.call('memory/files?pid=' + p)).files.map(f => [f.name, f.kind]).sort(), [['p.html', 'text'], ['x.png', 'image'], ['ราคา.csv', 'text']])
  assert.deepEqual(Buffer.from(await (await get('x.png')).arrayBuffer()), png); assert.match((await get('p.html')).headers.get('content-type'), /text\/plain/); assert.equal((await get('../../db.json')).status, 400)
  await h.end(p, await h.run(p)); const c = h.calls().find(x => x.e === 'start' && x.duty === 'MEM'); assert.match(c.prompt, /- ราคา\.csv: a,b/); assert.ok(c.args.some(a => /^--add-dir=.*memory$/.test(a)))
  await h.call('memory/delete', { pid: p, name: 'x.png' }); assert.equal((await get('x.png')).status, 400)
})
test('the talk with the supervisor goes on across rounds and takes messages while the team works', async () => {
  const p = await h.project('t1', [N(1, 'claude', 'TALK1'), N(2, 'claude', 'TALK2'), N(3, 'claude', 'FIX')]), boss = () => h.calls().filter(x => x.e === 'start' && x.duty === 'BOSS').slice(from), from = h.calls().filter(x => x.e === 'start' && x.duty === 'BOSS').length
  const tell = async text => (await h.call('chat', { pid: p, text })).id, a = await tell('คุยเล่น')
  let r = await h.end(p, a); assert.equal(r.flow.n.length, 1); assert.equal(r.nodes[1].text, 'สวัสดี')
  const b = await tell('ทำงานจริง'); for (let i = 0; i < 60 && !h.calls().some(x => x.duty === 'TALK1'); i++) await wait(50)
  assert.equal(await tell('เพิ่มสีแดง'), b); assert.equal((await h.call('chat/new', { pid: p })).code, 400)
  r = await h.end(p, b); assert.equal(r.state, 'done'); assert.equal(boss()[1].old, 's-BOSS'); assert.match(boss()[1].prompt, /^New message from the owner:\nทำงานจริง/); assert.match(boss()[2].prompt, /added this while the team worked:\nเพิ่มสีแดง/); assert.doesNotMatch(boss()[3].prompt, /สีแดง/)
  const c = await tell('คุยเล่น'); await wait(80); assert.equal(await tell('คุยเล่น อีก'), c); await h.end(p, c); await wait(100)
  const next = (await h.call('state')).runs.filter(x => x.pid === p); assert.equal(next.length, 4); assert.equal(next[0].task, 'คุยเล่น อีก'); await h.end(p, next[0].id)
  await h.call('chat/new', { pid: p }); await h.end(p, await tell('คุยเล่น')); assert.equal(boss().at(-1).old, null); assert.doesNotMatch(boss().at(-1).prompt, /Latest finished|ทำงานจริง/)
})
test('a new project can create its folder and bring its team', async () => {
  const ws = (await h.call('state')).workspaces[0].id, at = `${h.tmp}/new/deep/shop`, look = p => h.call('dir?path=' + encodeURIComponent(p)), add = x => h.call('project', { ws, name: 'shop', dir: at, ...x })
  assert.equal((await look(at)).fresh, true); assert.equal((await add({ name: '' })).code, 400); assert.equal((await add({ ws: 'x' })).code, 400); assert.equal((await add({ flow: { n: [{ id: 1, a: 'x' }], e: [] } })).code, 400); assert.equal(fs.existsSync(at), false, 'nothing is made when the rest is wrong')
  const { id } = await add({ flow: { n: [N(1, 'claude', 'ONE')], e: [] } }), p = (await h.call('state')).projects.find(x => x.id === id)
  assert.ok(fs.statSync(at).isDirectory()); assert.equal(p.flow.n[0].t, 'ONE'); assert.equal((await look(at)).used, 'shop')
  assert.equal((await h.call('project', { id, ws, name: 'shop', dir: at + '/typo' })).code, 400); assert.equal(fs.existsSync(at + '/typo'), false)
  fs.writeFileSync(at + '/file', ''); for (const d of [at + '/file', at + '/file/x', 'rel/path', '~']) assert.ok((await look(d)).why || (await add({ dir: d })).code === 400, d)
})
test('the lead sees what the owner answered to the team', async () => {
  const p = await h.project('qa1', [N(1, 'claude', 'ASKQ'), N(2, 'claude', 'QB'), N(3, 'claude', 'FIX')]), { id } = await h.call('chat', { pid: p, text: 'job' })
  await h.until(p, id, ['ask']); await h.call('answer', { id, node: 2, text: 'teal' }); await h.end(p, id)
  const c = h.calls().filter(x => x.e === 'start' && /out:ASKQ:teal/.test(x.prompt)); assert.deepEqual(c.map(x => x.duty), ['QB', 'BOSS']); for (const x of c) assert.match(x.prompt, /Question: สีอะไร\nAnswer: teal/)
})
test('a question can carry choices, from the lead and from the team', async () => {
  const p = await h.project('pick1', [N(1, 'claude', 'QA'), N(2, 'claude', 'QB'), N(3, 'claude', 'FIX')]), { id } = await h.call('chat', { pid: p, text: 'ถามหัวหน้า' })
  let r = await h.until(p, id, ['ask'])
  const lead = r.flow.n.find(n => n.b), q = r.nodes[lead.id].qa[0]
  assert.equal(q.q, 'ขยายแบบไหน'); assert.deepEqual(q.o, [{ t: 'ใบรับรอง', d: 'แสดงทุกใบ', r: 1 }, { t: 'รหัส', d: 'แสดง TLS' }, { t: 'ทั้งสองอย่าง' }]); assert.equal(q.many, undefined)
  await h.call('answer', { id, node: lead.id, text: 'รหัส' }); r = await h.end(p, id); assert.equal(r.state, 'done'); assert.equal(r.nodes[lead.id].qa[0].a, 'รหัส')
  const f = await h.project('pick2', [N(1, 'claude', 'PICK2')]), i = await h.run(f); r = await h.until(f, i, ['ask'])
  assert.equal(r.nodes[1].qa[0].many, 1); assert.equal(r.nodes[1].qa[0].o.length, 3)
  await h.call('answer', { id: i, node: 1, text: 'แดง, ฟ้า' }); assert.equal((await h.end(f, i)).nodes[1].text, 'out:PICK2:แดง, ฟ้า')
})
test('agents and pools: least busy first, room respected, sessions stay with their agent', async t => {
  const g = await setup(); t.after(() => g.close())
  const add = async (name, x = {}) => (await g.call('agent', { name, a: 'claude', m: 'x', max: 1, ...x })).id, st = async () => g.call('state')
  for (const bad of [{ name: '' }, { a: 'nope' }, { m: '--x' }]) assert.equal((await g.call('agent', { name: 'n', a: 'claude', m: 'x', ...bad })).code, 400)
  const a = await add('Ann', { p: 'be kind' }), b = await add('Bo', { m: 'y' }); assert.equal((await g.call('agent', { name: 'ann', a: 'claude', m: 'x' })).code, 400); assert.equal((await g.call('pool', { name: 'P', members: ['zz'] })).code, 400)
  const { id: pool } = await g.call('pool', { name: 'P', members: [a, b, a] }), box = (id, t, x = {}) => ({ ...N(id, 'claude', t), g: 'p:' + pool, ...x })
  // three boxes, room for two: one waits, and both agents are used
  const p = await g.project('pool', [box(1, 'P1'), box(2, 'P2'), box(3, 'P3')]), r = await g.end(p, await g.run(p)), c = g.calls()
  assert.equal(r.state, 'done'); assert.deepEqual(new Set([r.nodes[1].by, r.nodes[2].by]), new Set([a, b]))
  let open = 0, top = 0; for (const x of c.sort((x, y) => x.t - y.t)) top = Math.max(top, open += x.e === 'start' ? 1 : -1); assert.equal(top, 2)
  const ann = r.flow.n.find(n => r.nodes[n.id].by === a); assert.equal(ann.who, 'Ann'); assert.match(r.nodes[ann.id].prompt, /as Ann:\nbe kind/); assert.ok(c.find(x => x.e === 'start' && x.duty === 'P2').args.includes('y'))
  // two runs share the room, and the waiting one goes on by itself
  const [q1, q2] = [await g.project('q1', [{ ...N(1, 'claude', 'Q1'), g: 'a:' + a }]), await g.project('q2', [{ ...N(1, 'claude', 'Q2'), g: 'a:' + a }])], [i1, i2] = [await g.run(q1), await g.run(q2)]
  await wait(120); assert.equal((await g.call(`run?pid=${q2}&id=${i2}`)).nodes[1].state, 'wait'); assert.equal((await g.end(q1, i1)).state, 'done'); assert.equal((await g.end(q2, i2)).state, 'done')
  // an answer goes back to whoever asked, and a kept session to whoever had it
  const k = await g.project('k', [box(1, 'ASKP', { c: 1 }), box(2, 'OTHER')]), ki = await g.run(k); let s = await g.until(k, ki, ['ask']); const by = s.nodes[1].by
  await g.call('answer', { id: ki, node: 1, text: 'red' }); s = await g.end(k, ki); assert.equal(s.nodes[1].by, by); assert.equal(s.nodes[1].text, 'out:ASKP:red')
  // the lead sees the pool and its jobs use it
  const l = await g.project('l', [box(1, 'L1'), box(2, 'L2'), box(3, 'FIX')]), { id: li } = await g.call('chat', { pid: l, text: 'job' }); s = await g.end(l, li); assert.equal(s.state, 'done'); assert.match(s.nodes[1].prompt, /1\. L1 \(P: Claude x or Claude y, Read only\)/); assert.ok(s.nodes[2].by)
  // deleting leaves boxes that still work
  await g.call('agent/delete', { id: a }); let d = await st(); assert.deepEqual(d.pools[0].members, [b]); assert.equal(d.projects.find(x => x.id === q1).flow.n[0].g, undefined)
  await g.call('agent/delete', { id: b }); d = await st(); assert.equal(d.pools.length, 0); assert.equal(d.projects.find(x => x.id === p).flow.n[0].m, 'y'); assert.equal((await g.end(p, await g.run(p))).state, 'done')
})
test('choices survive a missing closing tag', async () => {
  const { parseAsk } = await import('../public/ask.js')
  assert.deepEqual(parseAsk(' many', 'Which?\n<option recommended>A | one\n<option>B</option>\n<option>C | three'), { q: 'Which?', o: [{ t: 'A', d: 'one', r: 1 }, { t: 'B' }, { t: 'C', d: 'three' }], many: 1 })
  assert.deepEqual(parseAsk('', 'Which?'), { q: 'Which?' })
})
test('a box keeps its own colour, and only a real one', async () => {
  const p = await h.project('col', [{ ...N(1, 'claude', 'A'), col: '#ff00aa' }, { ...N(2, 'claude', 'B'), col: 'red;}' }])
  assert.deepEqual((await h.call('state')).projects.find(x => x.id === p).flow.n.map(n => n.col), ['#ff00aa', undefined])
})
