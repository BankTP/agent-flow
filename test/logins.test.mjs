import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { setup, N, wait } from './helper.mjs'
let h
before(async () => { h = await setup(undefined, { FAKE_LIMIT: '1', ANTHROPIC_AUTH_TOKEN: 'from-the-environment' }) }); after(() => h.close())
const logins = async test => { for (let i = 0; i < 100; i++) { const l = await h.call('logins?force=1'); if (test(l)) return l; await wait(60) } throw Error('timeout waiting for logins') }
const of = (l, id) => l.find(x => x.id === id)

test('each agent works under its own login, and each login shows what is left', async () => {
  assert.equal((await logins(l => l[0].limits.length === 2))[0].email, 'me@example.com')
  const { id } = await h.call('login', { name: 'Work' }), dir = path.join(h.tmp, 'data/logins', id)
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
  assert.equal((await logins(l => of(l, id)?.ok === false)).find(x => x.id === id).limits.length, 0)
  const { file } = await h.call('login/signin', { id }), text = fs.readFileSync(file, 'utf8')
  assert.match(text, /unset .*ANTHROPIC_AUTH_TOKEN/); assert.equal(fs.statSync(file).mode & 0o777, 0o700)
  assert.equal(spawnSync('bash', [file], { env: { ...process.env, TERM: 'dumb', FAKE_LOG: h.log } }).status, 0)
  assert.deepEqual((await logins(l => of(l, id).limits.length === 2)).find(x => x.id === id).limits.map(x => [x.k, x.used]), [['five_hour', 5], ['seven_day', 92]])
  const a = await h.call('agent', { name: 'Work agent', a: 'claude', m: 'x', l: id }), p = await h.project('two', [N(1, 'claude', 'A'), { ...N(2, 'claude', 'B'), g: 'a:' + a.id }])
  assert.equal((await h.end(p, await h.run(p))).state, 'done')
  const at = d => h.calls().find(x => x.e === 'start' && x.duty === d).home
  assert.equal(at('B'), dir); assert.equal(at('A'), undefined)
  assert.equal((await h.call('login/delete', { id })).code, 400)
  assert.equal((await h.call('agent', { name: 'Z', a: 'claude', m: 'x', l: 'nope' })).code, 400)
  await h.call('agent', { id: a.id, name: 'Work agent', a: 'claude', m: 'x' })
  assert.equal((await h.call('login/delete', { id })).code, 200)
  assert.equal(fs.existsSync(dir), false); assert.equal(fs.readFileSync(h.log + '.out', 'utf8'), dir + '\n')
  assert.equal((await h.call('login/delete', { id: '' })).code, 400)
})
test('the numbers follow the work', async () => {
  const p = await h.project('live', [N(1, 'claude', 'A')]); await h.end(p, await h.run(p))
  assert.equal((await h.call('logins'))[0].limits.find(x => x.k === 'five_hour').used, 60)
})
test('a session is not carried over to another login', async () => {
  const { id } = await h.call('login', { name: 'Second' }), dir = path.join(h.tmp, 'data/logins', id), p = await h.project('lead', [N(1, 'claude', 'T1'), N(2, 'claude', 'T2')])
  const talk = async () => h.end(p, (await h.call('chat', { pid: p, text: 'คุยเล่น' })).id)
  await talk(); await talk()
  await h.call('boss', { pid: p, m: 'sonnet', l: id })
  const r = await talk(); assert.match(r.nodes[1].error, /"Second" is not signed in/)
  fs.writeFileSync(path.join(dir, 'signed'), 'x'); await talk()
  assert.deepEqual(h.calls().filter(x => x.e === 'start' && x.duty === 'BOSS').map(x => [!!x.old, !!x.home]), [[false, false], [true, false], [false, true]])
})
test('reads the text of /usage', async () => {
  process.env.AGENT_FLOW_DATA = path.join(h.tmp, 'other')
  const { readUsage } = await import('../lib/logins.mjs'), now = new Date(2026, 11, 28, 15).getTime()
  const l = readUsage('Current session: 48% used · resets Dec 28 at 7:10pm (X)\nCurrent week (all models): 51% used · resets Jan 2 at 6pm (X)\nCurrent week (Opus): 7% used\nCurrent session: 0% used · resets 12:30am (X)', now)
  assert.deepEqual(l.map(x => [x.k, x.used, x.at]), [['five_hour', 48, +new Date(2026, 11, 28, 19, 10)], ['seven_day', 51, +new Date(2027, 0, 2, 18)], ['week Opus', 7, null], ['five_hour', 0, +new Date(2026, 11, 29, 0, 30)]])
})
test('any connection can be renamed and deleted, and its work goes to another one', async () => {
  const names = async () => (await h.call('logins')).map(x => x.name), own = async a => (await h.call('logins')).find(x => x.own && x.a === a)
  assert.equal((await h.call('login', { id: '', name: 'My Mac' })).code, 200); assert.ok((await names()).includes('My Mac'))
  assert.equal((await h.call('login', { name: 'my mac' })).code, 400)
  const second = (await h.call('logins')).find(x => x.name === 'Second').id // from the test above
  const { id } = await h.call('login', { name: 'Third' }); fs.writeFileSync(path.join(h.tmp, 'data/logins', id, 'signed'), 'x')
  const p = await h.project('moving', [N(1, 'claude', 'M1', 0, 'haiku'), N(2, 'codearts', 'M2')]); await h.call('flow', { pid: p, flow: { n: [N(1, 'claude', 'M1', 0, 'haiku'), N(2, 'codearts', 'M2')], e: [] }, name: 'kept' })
  assert.match((await h.call('login/delete', { id: '' })).error, /Still used by/)
  assert.ok((await h.call('login/users?id=')).some(x => x === 'M1 in moving'))
  assert.equal((await h.call('login/delete', { id: '', to: 'nope' })).code, 400)
  assert.equal((await h.call('login/delete', { id: '', to: id })).code, 200); assert.equal(await own('claude'), undefined)
  const s = (await h.call('state')).projects.find(x => x.id === p)
  assert.deepEqual([s.flow.n[0], s.flows.kept.n[0]].map(n => [n.a, n.m, n.l]), [['claude', 'haiku', id], ['claude', 'haiku', id]]); assert.equal(s.boss.l, id); assert.equal(s.flow.n[1].a, 'codearts')
  assert.equal((await h.call('flow', { pid: p, flow: { n: [N(1, 'claude', 'M1')], e: [] } })).code, 400)
  const ws = (await h.call('state')).workspaces[0].id, q = (await h.call('project', { ws, name: 'fresh', dir: h.dir('fresh') })).id
  assert.equal((await h.call('state')).projects.find(x => x.id === q).boss.l, second); assert.ok((await h.call('starters'))[0].flow.n.every(n => n.a !== 'claude' || n.l === second))
  assert.equal((await h.end(p, await h.run(p))).state, 'done')
  await h.call('login/restore', { a: 'claude' }); assert.equal((await own('claude')).name, 'My Mac')
  assert.equal((await h.call('login/delete', { id, to: '' })).code, 200); assert.equal((await h.call('state')).projects.find(x => x.id === p).flow.n[0].l, undefined)
})
