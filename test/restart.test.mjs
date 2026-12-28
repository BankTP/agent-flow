import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { setup, N, wait } from './helper.mjs'
let h
before(async () => { h = await setup() }); after(() => h.close())

test('after a restart: reading resumes, editing waits for a person, questions stay open', async () => {
  const read = await h.project('r', [N(1, 'claude', 'A'), N(2, 'claude', 'SLOWR')], [[1, 2]]), edit = await h.project('w', [N(1, 'codex', 'SLOWW', 1), N(2, 'claude', 'B')], [[1, 2]]), ask = await h.project('q', [N(1, 'claude', 'ASK')])
  const [a, b, c] = [await h.run(read), await h.run(edit), await h.run(ask)]
  await h.until(ask, c, ['ask']); await wait(500)
  const token = h.token
  await h.down('SIGTERM'); fs.writeFileSync(h.log + '.fast', ''); await h.up()
  assert.equal(h.token, token, 'open windows keep working')
  const r = await h.end(read, a); assert.equal(r.state, 'done'); assert.equal(h.calls().filter(x => x.e === 'start' && x.duty === 'A').length, 1)
  let w = await h.end(edit, b); assert.equal(w.state, 'stopped'); assert.match(w.note, /Check the files/)
  await h.call('resume', { pid: edit, id: b }); w = await h.end(edit, b); assert.equal(w.state, 'done')
  await h.call('answer', { id: c, node: 1, text: 'ฟ้า' }); assert.equal((await h.end(ask, c)).nodes[1].text, 'out:ASK:ฟ้า')
})
test('stopping with an open question keeps it for later', async () => {
  const p = await h.project('s', [N(1, 'codex', 'ASK')]), id = await h.run(p)
  await h.until(p, id, ['ask']); await h.call('stop', { id }); assert.equal((await h.end(p, id)).state, 'stopped')
  await h.call('resume', { pid: p, id }); await h.until(p, id, ['ask']); await h.call('answer', { id, node: 1, text: 'ok' })
  assert.equal((await h.end(p, id)).state, 'done')
})
