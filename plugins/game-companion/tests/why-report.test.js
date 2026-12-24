'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { study, tell, report } = require('../tools/why-report')
const { server } = require('./model-server')

const DIR = path.join(__dirname, 'fixtures', 'real-run')
const VOCAB = path.join(__dirname, 'fixtures', 'vocab')

test('a recorded run, step by step: what was chosen, and the reasons there are', async () => {
  const steps = await study({ dir: DIR, vocabDir: VOCAB })
  assert.equal(steps.length, 62)
  const at = (step) => steps.find((s) => s.tick.step === step)
  assert.equal(at(168).found, null, 'nobody knows what was chosen')
  assert.ok(at(415).found.reasons.length)
  assert.match(at(415).state, /血 4\/77.*打 17/)
  assert.match(at(415).note, /第 5 回合/)
  assert.ok(steps.every((s) => s.answer === null), 'nobody was asked')
})

test('played again with her pace: the same evening for the same luck', async () => {
  const steps = await study({ dir: DIR, vocabDir: VOCAB })
  const evening = tell(steps, { random: () => 0 })
  const said = evening.rows.filter((r) => r.why)
  assert.ok(said.length)
  assert.ok(said.every((r) => r.text && r.reason.sure === 'counted' && !/[{}]|undefined|null/.test(r.text)))
  assert.deepEqual(tell(steps, { random: () => 0 }), evening)
  assert.ok(evening.minutes > 1)
  assert.equal(tell(steps, { random: () => 0, why: 'off' }).rows.filter((r) => r.why).length, 0)
})

test('with the model at hand it says what hung on what, and how often', async (t) => {
  const it = await server(t, '', (h, frame) => (h.op === 'infer' ? { ok: true, id: h.id, actions: frame.options.map((_, row) => ({ row, prob: row === (frame.me.hp < 50 ? 2 : 3) ? 1 : 0 })) } : undefined))
  const steps = await study({ dir: DIR, vocabDir: VOCAB, port: it.port })
  assert.equal(steps.find((s) => s.tick.step === 160).answer.id, 'tipping')
  assert.ok(it.heard.every((h) => h.op === 'hello' || h.peek === true))
  assert.match(report(steps, { random: () => 0 }), /tipping \d+/)
})

test('from the command line: a report in Markdown, also without the model', () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'why-report.js'), DIR, '--vocab', VOCAB, '--model', 'off'], { encoding: 'utf8' })
  for (const part of [/^# /, /\| 局面 \|/, /算出来的/, /每分钟讲/, /有理由的步数/, /没问小模型/]) assert.match(out, part)
})
