'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parse } = require('../src/sts2')
const { Frames } = require('../src/frames')
const { Names } = require('../src/names')
const { Explainer, numeral } = require('../src/explain')

const FIXTURES = path.join(__dirname, 'fixtures')
const REAL = path.join(FIXTURES, 'real-run')
const TICKS = fs.readFileSync(path.join(REAL, 'decisions-20261224.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => parse(JSON.parse(l)))
const tickOf = (step) => TICKS.find((t) => t.step === step)

/** One who has seen the real run up to a step. All of its tables lie in one folder, so the finder must not mind how old they are. */
function explainer({ why = 'she', lang = 'zh', model = { because: async () => null, tipping: async () => null }, frames, vocabDir = path.join(FIXTURES, 'vocab') } = {}) {
  const settings = { why }
  const names = new Names({ dataDir: path.join(os.tmpdir(), 'never written', String(Math.random())), vocabDir, lang, fs: { ...fs, mkdirSync() { throw new Error('not in a test') } } })
  const everything = new Map()
  const folder = path.join(REAL, 'frames', '955b6852-1')
  for (const name of fs.readdirSync(folder).sort()) {
    const bytes = fs.readFileSync(path.join(folder, name))
    everything.set(bytes.readInt32LE(24) + /-([A-Za-z]+)/.exec(name)[1], bytes)
  }
  const all = { find: (run, step, kind) => everything.get(step + kind) || null, next: (run, step) => [...everything].find(([key]) => parseInt(key, 10) === step + 1)?.[1] || null }
  const it = new Explainer({ frames: frames || all, names, model, settings: () => settings, lang })
  for (const tick of TICKS) if (tick.step < 155) it.see(tick, { who: 'she' })
  return { it, settings, names, see: (step, who = 'she') => it.see(tickOf(step), { who }) }
}
const idsOf = (found) => (found ? found.reasons.map((r) => r.id) : [])

test('numbers in Chinese, the way they stand before a measure word', () => {
  assert.deepEqual([0, 1, 2, 9, 10, 12, 20, 22, 57, 100, 102, 110, 200, 212, 1000, 2005].map((n) => numeral(n, 'zh')),
    ['零', '一', '两', '九', '十', '十二', '二十', '二十二', '五十七', '一百', '一百零二', '一百一十', '两百', '两百一十二', '一千', '两千零五'])
  assert.equal(numeral(16, 'en'), '16')
  assert.equal(numeral(null, 'zh'), null)
})

test('a step of the real run: what it is about, with names and numbers for a line', () => {
  const { it, see } = explainer()
  for (let step = 414; step < 415; step++) see(step)
  const found = see(415)
  assert.ok(idsOf(found).includes('doomed') || idsOf(found).includes('mustBlock'), String(idsOf(found)))
  const { vars, sure, worth } = found.reasons[0]
  assert.equal(sure, 'counted')
  assert.equal(worth, 3)
  assert.equal(vars.m, '四')
  assert.match(vars.n, /^[一两三四五六七八九十]+$/)
  assert.equal(vars.other, null, 'what else could have been chosen is not told')
  assert.equal(found.question.worth, 3)
  assert.match(it.recent().at(-1), /第 \d+ 回合/)
  assert.match(it.recent().at(-1), /4/)
})

test('no numbers but those of the step, in any line of the whole run', () => {
  const { see, it } = explainer()
  let seen = 0
  for (const tick of TICKS) {
    const found = it.see(tick, { who: 'she' })
    if (!found) continue
    for (const { vars, counted } of found.reasons) {
      seen++
      assert.deepEqual([vars.n, vars.m], [numeral(counted.n.n, 'zh'), numeral(counted.n.m, 'zh')])
      for (const name of [vars.card, vars.foe]) assert.ok(name === null || (typeof name === 'string' && name && !/undefined|null/.test(name)), String(name))
    }
  }
  assert.ok(seen > 20)
  assert.equal(see(168)?.reasons ?? null, null, 'nobody knows what was chosen there')
})

test('nothing to see: no tables, a format we don\'t know, no words of the mod', () => {
  const none = { find: () => null, next: () => null }
  assert.equal(explainer({ frames: none }).see(415), null)
  const odd = { find: () => Buffer.from('something else entirely, and long enough'), next: () => null }
  assert.equal(explainer({ frames: odd }).see(415), null)
  assert.doesNotThrow(() => explainer({ vocabDir: null }).see(415))
  assert.deepEqual(explainer({ frames: none }).it.recent(), [])
})

test('when she explains: her own choices, the user\'s only when asked to, and never with what looks bad', () => {
  const { see, settings, it } = explainer()
  assert.equal(see(415, 'you'), null)
  assert.ok(it.recent().length, 'but asked about it, she knows')
  assert.equal(see(415, null), null)
  settings.why = 'both'
  for (const { step } of TICKS) {
    const found = see(step, 'you')
    if (!found) continue
    assert.equal(found.question, null, 'asking tells what the model would do')
    for (const { id, vars } of found.reasons) {
      assert.ok(!['trade', 'doomed', 'leftover'].includes(id), id)
      assert.equal(vars.other, null)
    }
  }
  settings.why = 'off'
  const before = it.recent().length
  assert.equal(see(415), null)
  assert.equal(it.recent().length, before)
})

test('one turn is one turn: the same key for its steps, another for the next', () => {
  const { see } = explainer()
  const turns = [414, 415, 416, 417, 418, 419, 420, 421].map((step) => see(step)).filter((f) => f && f.question).map((f) => f.question.turn)
  assert.ok(new Set(turns).size >= 1 && turns.every(Boolean))
  const [a, b] = [see(415), see(421)]
  if (a && b) assert.notEqual(a.reasons[0].turn, b.reasons[0].turn)
  const fork = see(160)
  assert.equal(fork.question.turn, null, 'nothing goes by turns on the map')
})

test('asked why at a fork: how much health it would take, and for what', async () => {
  const asked = []
  const model = { because: async () => null, tipping: async (about) => { asked.push(about); return { hp: 50, instead: 3 } } }
  const { it, see } = explainer({ model })
  const found = see(160)
  const reason = await it.ask(found)
  assert.deepEqual([reason.id, reason.sure, reason.vars.n, reason.vars.other], ['tipping', 'asked', '五十', '精英'])
  assert.deepEqual([asked[0].row, asked[0].game, asked[0].frame.me.hp, asked[0].known.length], [tickOf(160).row, '955b6852-1', 33, 3])
  assert.match(it.recent().at(-1), /问过/)
  assert.match(it.recent().at(-1), /50/)
  assert.equal((await it.ask(see(161))).vars.other, '锻造')
})

test('asked why in a fight: what it hung on, and what it would have done', async () => {
  let answer = null
  const model = { tipping: async () => null, because: async ({ frame }) => answer && { ...answer, instead: frame.options.findIndex((o) => o.verb === 'play' && o.card.id !== frame.options[tickOf(415).row].card?.id) } }
  const { it, see } = explainer({ model })
  assert.equal(await it.ask(see(415)), null)
  answer = { id: 'quiet', from: 0.8, to: 0.1 }
  const reason = await it.ask(see(415))
  assert.deepEqual([reason.id, reason.sure, reason.worth, reason.vars.n], ['quiet', 'asked', 3, '十七'])
  assert.ok(reason.vars.other === null || reason.vars.other.length > 0)
  assert.match(it.recent().at(-1), /问过：敌人这回合不打/)
  for (const id of ['healthy', 'sturdy']) {
    answer = { id, from: 0.8, to: 0.1 }
    assert.equal((await it.ask(see(415))).id, id)
  }
})

test('for the chat: the last five, each of them short', () => {
  for (const lang of ['zh', 'en']) {
    const { it } = explainer({ lang })
    for (const tick of TICKS) it.see(tick, { who: 'she' })
    assert.equal(it.recent().length, 5)
    for (const note of it.recent()) {
      assert.ok(note.length <= (lang === 'zh' ? 100 : 200), note)
      assert.doesNotMatch(note, /null|undefined|NaN|\n/, note)
      if (lang === 'en') assert.doesNotMatch(note.replace(/"[^"]*"/g, ''), /[一-鿿]/, note)
    }
  }
})

test('a real folder: the finder and the explainer together', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  const from = path.join(REAL, 'frames', '955b6852-1')
  const to = path.join(dir, 'frames', '955b6852-1')
  fs.mkdirSync(to, { recursive: true })
  for (const name of fs.readdirSync(from)) if (parseInt(name, 10) <= 444) fs.copyFileSync(path.join(from, name), path.join(to, name))
  const found = explainer({ frames: new Frames({ dir }) }).see(415)
  assert.ok(idsOf(found).length)
})
