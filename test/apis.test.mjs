import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { setup, N } from './helper.mjs'
const KEY = 'sk-test-Very$Secret/123'
let h, server, url, got = [], reply
// A stand-in for the provider. Each test says what it answers.
before(async () => {
  server = http.createServer((q, s) => {
    let b = ''
    q.on('data', d => b += d).on('end', () => {
      const x = { path: q.url, auth: q.headers.authorization, body: b && JSON.parse(b) }
      if (q.method === 'POST') got.push(x)
      const [code, json, head] = q.url.endsWith('/models') ? [200, { data: [{ id: 'm1' }, { id: 'vendor/m2:free' }] }] : reply(x, got.length)
      s.writeHead(code, { 'content-type': 'application/json', ...head }); s.end(JSON.stringify(json))
    })
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${server.address().port}/v1`
  h = await setup(['claude'], { AGENT_FLOW_OPENAI_URL: url, AGENT_FLOW_FAST: '1' })
})
after(async () => { await h.close(); server.closeAllConnections(); server.close() })
beforeEach(() => { got = [] })
const chat = (content, calls, u = { prompt_tokens: 100, completion_tokens: 10 }) => [200, { choices: [{ finish_reason: calls ? 'tool_calls' : 'stop', message: { role: 'assistant', content, ...(calls && { tool_calls: calls.map(([name, a], i) => ({ id: `c${i}`, type: 'function', function: { name, arguments: JSON.stringify(a) } })) }) } }], usage: u }]
let count = 0
const add = async x => { const r = await h.call('login', { name: `Server ${++count}`, a: 'compat', url, key: KEY, ...x }); assert.equal(r.code, 200, r.error); return r.id }
const box = (l, w = 0, x = {}) => ({ ...N(1, 'compat', 'Worker', w, 'm1'), l, ...x })
const go = async (p, task) => h.end(p, await h.run(p, task))
const results = () => got.at(-1).body.messages.filter(m => m.role === 'tool').map(m => m.content)

test('a compatible model reads and edits files, and never leaves the folder', async () => {
  const l = await add(), p = await h.project('edits', [box(l, 1)]), dir = path.join(h.tmp, 'edits')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n'); fs.writeFileSync(path.join(dir, '.env'), 'PW=hidden'); fs.mkdirSync(path.join(dir, '.git'))
  fs.writeFileSync(path.join(h.tmp, 'outside.txt'), 'outside'); fs.symlinkSync(h.tmp, path.join(dir, 'link')); fs.symlinkSync(path.join(h.tmp, 'outside.txt'), path.join(dir, 'l.txt'))
  reply = (_, n) => n === 1 ? chat('Looking', [['read_file', { path: 'a.txt' }], ['edit_file', { path: 'a.txt', old: 'two', new: '$& three' }], ['write_file', { path: 'new/b.txt', content: 'B' }], ['list_files', {}], ['search_files', { text: 'THREE' }]])
    : n === 2 ? chat('', [['read_file', { path: '../outside.txt' }], ['read_file', { path: 'link/outside.txt' }], ['write_file', { path: 'l.txt', content: 'x' }], ['write_file', { path: path.join(h.tmp, 'evil.txt'), content: 'x' }], ['read_file', { path: '.env' }], ['write_file', { path: '.git/config', content: 'x' }], ['write_file', { path: 'link/evil.txt', content: 'x' }], ['nope', {}]]) : chat('All done')
  const r = await go(p)
  assert.equal(r.state, 'done', JSON.stringify(r)); assert.equal(r.nodes[1].text, 'All done')
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\n$& three\n'); assert.equal(fs.readFileSync(path.join(dir, 'new/b.txt'), 'utf8'), 'B')
  const t = results(); assert.equal(t[0], '1\tone\n2\ttwo\n3\t\n'); assert.match(t[4], /a\.txt:2/)
  assert.equal(t.slice(5).length, 8); for (const x of t.slice(5)) assert.match(x, /^Error: /, x)
  assert.ok(!JSON.stringify(got).includes('hidden')); assert.ok(!t.some(x => /^1\toutside/.test(x)))
  assert.equal(fs.readFileSync(path.join(h.tmp, 'outside.txt'), 'utf8'), 'outside'); assert.equal(fs.existsSync(path.join(h.tmp, 'evil.txt')), false); assert.equal(fs.existsSync(path.join(dir, '.git/config')), false)
  assert.equal(got[0].auth, `Bearer ${KEY}`)
})
test('a box that only reads gets no tools that write', async () => {
  const l = await add(), p = await h.project('reads', [box(l)])
  reply = (_, n) => n === 1 ? chat('', [['write_file', { path: 'x.txt', content: 'x' }]]) : chat('ok')
  assert.equal((await go(p)).state, 'done')
  assert.deepEqual(got[0].body.tools.map(t => t.function.name), ['list_files', 'read_file', 'search_files'])
  assert.match(results()[0], /no tool called write_file/); assert.equal(fs.existsSync(path.join(h.tmp, 'reads/x.txt')), false)
})
test('the key stays in the Keychain', async () => {
  const l = await add(), p = await h.project('quiet', [box(l)])
  reply = () => [401, { error: { message: `Incorrect API key ${KEY}` } }]
  const r = await go(p); assert.equal(r.state, 'fail'); assert.match(r.nodes[1].error, /key was not accepted.*\[key\]/)
  assert.ok(!JSON.stringify(await h.call('state')).includes(KEY)); assert.ok(!JSON.stringify(await h.call('logins')).includes(KEY))
  const scan = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => e.isDirectory() ? scan(path.join(d, e.name)) : assert.ok(!fs.readFileSync(path.join(d, e.name), 'utf8').includes(KEY), e.name))
  scan(path.join(h.tmp, 'data')); assert.ok(!fs.readFileSync(h.log + '.sec', 'utf8').includes(KEY)) // not on a command line either
  assert.match((await h.call('login', { id: l, name: 'x', url: 'https://other.example/v1' })).error, /another server/)
  assert.equal((await h.call('login', { name: 'x', a: 'compat', url, key: 'a"b' })).code, 400)
  for (const u of ['http://example.com/v1', 'ftp://x', 'https://a:b@x.com', 'nope']) assert.equal((await h.call('login', { name: 'x', a: 'compat', url: u })).code, 400, u)
  assert.equal((await h.call('login/delete', { id: l })).code, 400)
  const l2 = await add(); assert.equal((await h.call('login/delete', { id: l2 })).code, 200); assert.equal(fs.existsSync(`${h.log}.kc.agent-flow-connection.${l2}`), false)
})
test('OpenAI uses the Responses API, counts the cost and stops at the cap', async () => {
  const { id: l } = await h.call('login', { name: 'OpenAI', a: 'openai', key: KEY, cap: 1 })
  const p = await h.project('cap', [{ ...N(1, 'openai', 'W', 0, 'gpt-6.2-sol'), l }])
  const say = (output, input_tokens, cached = 0) => [200, { status: 'completed', output, usage: { input_tokens, input_tokens_details: { cached_tokens: cached }, output_tokens: 1000 } }]
  const call = { type: 'function_call', call_id: 'f1', name: 'list_files', arguments: '{}' }, text = t => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: t }] })
  reply = (_, n) => n === 1 ? say([{ type: 'reasoning', encrypted_content: 'zz' }, call], 100_000, 50_000) : say([text('fine')], 100_000)
  let r = await go(p); assert.equal(r.state, 'done', JSON.stringify(r)); assert.equal(got[0].path, '/v1/responses'); assert.equal(got[0].body.store, false)
  assert.deepEqual(got[1].body.input.slice(1).map(x => x.type), ['reasoning', 'function_call', 'function_call_output'])
  const usd = async () => (await h.call('logins')).find(x => x.id === l).spent.usd
  assert.ok(Math.abs(await usd() - (.05 * 2 + .05 * .1 + .1 * 2 + .02)) < 1e-9)
  got = []; reply = () => say([call], 272_000)
  r = await go(p); assert.equal(r.state, 'fail'); assert.match(r.nodes[1].error, /monthly cap of \$1/i); assert.ok(got.length <= 3) // one request can be on its way when the cap is reached
  got = []; r = await go(p); assert.equal(r.state, 'fail'); assert.equal(got.length, 0)
  await h.call('login', { id: l, name: 'OpenAI', cap: 5 }); reply = () => say([text('again')], 10); assert.equal((await go(p)).state, 'done')
  assert.equal((await h.call('login', { name: 'x', a: 'compat', url, cap: 5 })).code, 400)
})
test('a busy server is asked again, and a model without tools works from text', async () => {
  const l = await add(), p = await h.project('text', [box(l)]), w = await h.project('textw', [box(l, 1)])
  reply = (x, n) => n === 1 ? [429, { error: { message: 'slow down' } }, { 'retry-after': '1' }] : x.body.tools ? [400, { error: { message: 'm1 does not support tools' } }] : chat('<think>hm</think>plain')
  const r = await go(p); assert.equal(r.state, 'done'); assert.equal(r.nodes[1].text, 'plain'); assert.equal(got.length, 3)
  got = []; const r2 = await go(w); assert.equal(r2.state, 'fail'); assert.match(r2.nodes[1].error, /cannot use tools/)
})
test('a conversation goes on when asked to, and starts afresh with another model', async () => {
  const l = await add(), p = await h.project('talk', [box(l, 0, { c: 1 })])
  reply = () => chat('first'); assert.equal((await go(p, 'T1')).state, 'done')
  got = []; assert.equal((await go(p, 'T2')).state, 'done'); assert.ok(got[0].body.messages.some(m => m.content === 'first'))
  await h.call('flow', { pid: p, flow: { n: [box(l, 0, { c: 1, m: 'vendor/m2:free' })], e: [] } })
  got = []; assert.equal((await go(p, 'T3')).state, 'done'); assert.equal(got[0].body.messages.length, 2)
})
test('the lead can run on a compatible model', async () => {
  const l = await add(), p = await h.project('boss', [box(l)])
  assert.equal((await h.call('boss', { pid: p, a: 'compat', l, m: 'm1' })).code, 200)
  reply = () => chat('Hello there')
  const r = await h.end(p, (await h.call('chat', { pid: p, text: 'hi' })).id); assert.equal(r.state, 'done', JSON.stringify(r)); assert.equal(got.length, 1)
  assert.equal((await h.call('boss', { pid: p, a: 'compat', m: 'm1' })).code, 400)
})
test('the Test button', async () => {
  const l = await add()
  reply = (x, n) => n === 1 ? chat('', [['ping', {}]]) : chat(results()[0])
  let r = await h.call('login/test', { id: l, m: 'm1' }); assert.deepEqual([r.ok, r.tools, r.models], [true, true, ['m1', 'vendor/m2:free']])
  reply = x => x.body.tools ? [404, { error: { message: 'No endpoints found that support tool use' } }] : chat('hi')
  r = await h.call('login/test', { id: l, m: 'm1' }); assert.deepEqual([r.ok, r.tools], [true, false])
  reply = () => [404, { error: { message: 'no such model' } }]
  r = await h.call('login/test', { id: l, m: 'zz' }); assert.equal(r.ok, false); assert.match(r.why, /not found/)
  const off = await add({ url: 'http://127.0.0.1:1/v1', key: '' }); r = await h.call('login/test', { id: off, m: 'm1' }); assert.match(r.why, /Nothing answers/)
})
