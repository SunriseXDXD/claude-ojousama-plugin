'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parse, pack } = require('../src/frame')
const { Names } = require('../src/names')
const { QUESTIONS, Model } = require('../src/ask')
const { server, answer, made, EXPECTED, FLAGS } = require('./model-server')

const FIXTURES = path.join(__dirname, 'fixtures')
const names = new Names({ dataDir: path.join(os.tmpdir(), 'never written'), vocabDir: path.join(FIXTURES, 'vocab'), lang: 'zh' })
const BUFF = names.number('enum:IntentType', 'Buff')
const RUN = path.join(FIXTURES, 'real-run', 'frames', '955b6852-1')
const real = (name) => parse(fs.readFileSync(path.join(RUN, name + '.bin')))

/** Asks about a handmade table; each time eight seconds later, unless told otherwise. */
function asker(it, clock = { now: 0 }) {
  const model = new Model({ port: it.port, now: () => clock.now, names })
  const about = (name, chosen) => {
    it.playing = name
    const frame = made(name)
    const probs = answer(name, frame)
    const row = chosen === undefined ? probs.indexOf(Math.max(...probs)) : EXPECTED[name].rows.indexOf(chosen)
    const known = probs.map((prob, i) => ({ row: i, label: EXPECTED[name].rows[i], prob })).sort((a, b) => b.prob - a.prob).slice(0, 3)
    clock.now += 8000
    return { frame, row, game: 'abcdef01-1', known }
  }
  return { model, clock, because: (...args) => model.because(about(...args)), tipping: (...args) => model.tipping(about(...args)), about }
}

/** The cells in which two tables differ, as "table:column". */
function differences(a, b) {
  const all = new Set()
  for (const [name, table] of Object.entries(a.tables)) table.cells.forEach((value, i) => { if (value !== b.tables[name].cells[i]) all.add(`${name}:${i % table.cols}`) })
  return [...all].sort()
}

// ── The questions ──

test('quiet: the enemies don\'t hit this turn, and nothing else is different', () => {
  const frame = made('two')
  const quiet = QUESTIONS.quiet(frame, { buff: BUFF })
  assert.deepEqual([quiet.turn.incoming, quiet.turn.lossNow, quiet.turn.lossMin, quiet.turn.diesNow, quiet.turn.diesAnyway], [0, 0, 0, false, false])
  assert.deepEqual(quiet.foes.map((f) => f.incoming), [0, 0])
  assert.deepEqual(differences(frame, quiet), ['foes:3', 'intents:2', 'intents:3', 'intents:5', 'turn:3', 'turn:7', 'turn:9'])
  assert.equal(frame.turn.incoming, 18)
  assert.ok(parse(pack(quiet)))
})

test('quiet, as the game writes it: other plans stay, and poison still hurts', () => {
  const frame = real('00241-Combat')
  const quiet = QUESTIONS.quiet(frame, { buff: BUFF })
  const intents = Array.from({ length: 5 }, (_, i) => [...quiet.tables.intents.cells.subarray(i * 10, i * 10 + 9)])
  assert.deepEqual(intents[0], [1, 0, BUFF, 0, 0, -1, -1, -1, -1])
  assert.deepEqual(intents[4], [3, 1, 4, 0, 0, -1, -1, -1, -1], 'it was no attack')
  assert.ok(differences(frame, quiet).every((at) => /^(foes:3|intents:[2-8]|turn:(3|7|9|10)|27:14|29:8|30:1[01]|31:(11|13|14|16|17|18))$/.test(at)), String(differences(frame, quiet)))
  const [ending] = [real('00442-Combat')].map((f) => QUESTIONS.quiet(f, { buff: BUFF }).turn)
  assert.equal(ending.lossNow, ending.endLoss)
  assert.equal(ending.diesNow, false)
})

test('quiet makes no sense when nobody hits, or nobody knows', () => {
  assert.equal(QUESTIONS.quiet(made('free'), { buff: BUFF }), null)
  const { change } = require('../src/frame')
  assert.equal(QUESTIONS.quiet(change(made('two'), (put) => put('turn', 0, 10, 4)), { buff: BUFF }), null)
  assert.equal(QUESTIONS.quiet(made('two'), { buff: null }), null)
  assert.equal(QUESTIONS.quiet(made('map'), { buff: BUFF }), null)
})

test('healthy: full health, and whether she dies is counted anew', () => {
  const frame = made('low-0')
  const healthy = QUESTIONS.healthy(frame)
  assert.deepEqual([healthy.me.hp, healthy.turn.hp, healthy.turn.diesNow], [77, 77, false])
  assert.equal(frame.turn.diesNow, true)
  assert.deepEqual(differences(frame, healthy), ['creatures:4', 'me:5', 'turn:1', 'turn:10'])
  assert.equal(QUESTIONS.healthy(made('healthy')), null, 'she is')
  assert.equal(QUESTIONS.healthy(real('00442-Combat')).me.hp, 77)
})

test('sturdy: the enemies have all their health', () => {
  const frame = made('two')
  const sturdy = QUESTIONS.sturdy(frame)
  assert.ok(sturdy.foes.every((f) => f.hp === f.maxHp && f.toKill === f.hp + f.block && !f.canKill))
  assert.deepEqual(differences(frame, sturdy), ['creatures:4', 'foes:1', 'foes:4'])
  assert.equal(QUESTIONS.sturdy(made('low-0')), null, 'nobody is about to fall')
})

test('all questions about all real fights: whole tables', () => {
  let asked = 0
  for (const name of fs.readdirSync(RUN).filter((n) => /Combat/.test(n))) {
    for (const question of Object.values(QUESTIONS)) {
      const frame = parse(fs.readFileSync(path.join(RUN, name)))
      const other = question(frame, { buff: BUFF })
      if (!other) continue
      asked++
      assert.ok(pack(frame).equals(fs.readFileSync(path.join(RUN, name))), 'the original has changed')
      assert.ok(parse(pack(other)), name)
    }
  }
  assert.ok(asked > 30)
})

// ── What it answers ──

test('what the choice hung on: the hit that was coming, or an enemy about to fall', async (t) => {
  const it = await server(t)
  const her = asker(it)
  const wanted = { 'low-0': 'quiet', healthy: 'quiet', 'kill-0': 'sturdy', 'kill-1': 'sturdy', two: 'sturdy', 'low-2': null, free: null, end: null }
  for (const [name, id] of Object.entries(wanted)) {
    const found = await her.because(name)
    assert.equal(found && found.id, id, name)
    if (found) assert.ok(found.from - found.to >= 0.2 && found.instead !== null, name)
  }
  const { instead } = await her.because('low-0')
  assert.match(EXPECTED['low-0'].rows[instead], /Arrow Stab/)
})

test('how much health it would take to choose the other thing', async (t) => {
  const it = await server(t)
  const her = asker(it)
  assert.deepEqual(await her.tipping('map'), { hp: 60, instead: 0 })
  assert.deepEqual(await her.tipping('rest'), { hp: 60, instead: 1 })
  assert.ok(it.heard.filter((h) => h.op === 'infer').length <= 2 * 8)
  assert.equal(await her.tipping('low-0'), null, 'a fight is something else')
})

test('no amount of health changes it: nothing to tell', async (t) => {
  const it = await server(t, 'map', (h) => (h.op === 'infer' ? { ok: true, id: h.id, actions: [{ row: 0, prob: 0.01 }, { row: 1, prob: 0.99 }] } : undefined))
  assert.equal(await asker(it).tipping('map'), null)
})

test('it only ever peeks, with the flags it was told, about this very run', async (t) => {
  const it = await server(t)
  const her = asker(it)
  await her.because('low-0')
  await her.tipping('map')
  const asked = it.heard.filter((h) => h.op !== 'hello')
  assert.ok(asked.length > 3)
  for (const h of asked) assert.deepEqual([h.op, h.peek, h.reset_flags, h.game], ['infer', true, FLAGS, 'abcdef01-1'])
  for (const h of asked) assert.deepEqual(Object.keys(h).sort(), ['frame', 'game', 'id', 'op', 'peek', 'reset_flags'])
  assert.equal(new Set(asked.map((h) => h.id)).size, asked.length)
})

test('only what can be a reason is asked: full health of an enemy when she hits one about to fall, nothing about ending the turn', async (t) => {
  const always = (best) => (h, frame) => (h.op === 'infer' ? { ok: true, id: h.id, actions: frame.options.map((_, row) => ({ row, prob: row === best ? 1 : 0 })) } : undefined)
  const asked = async (name, best) => {
    const it = await server(t, '', always(best))
    const her = asker(it)
    const about = her.about(name)
    assert.equal(await her.model.because({ ...about, row: best, known: [{ row: best, prob: 1 }] }), null)
    return it.heard.filter((h) => h.frame).slice(1).map((h) => (h.frame.foes.every((f) => f.hp === f.maxHp) ? 'sturdy' : h.frame.turn.incoming === 0 ? 'quiet' : 'healthy'))
  }
  assert.ok((await asked('kill-1', 3)).includes('sturdy'), 'a strike')
  const block = await asked('kill-1', 1)
  assert.ok(block.includes('quiet') && !block.includes('sturdy'), String(block))
  assert.ok(!(await asked('two', 2)).includes('sturdy'), 'the other one is far from falling')
  assert.deepEqual(await asked('kill-1', 0), [])
})

test('when it answers something else than it did in the game, it isn\'t asked any further', async (t) => {
  const it = await server(t)
  const her = asker(it)
  assert.equal(await her.because('low-0', '打出 打击 -> 多尼斯异鸟'), null, 'not what it would have done')
  assert.equal(it.heard.filter((h) => h.op === 'infer').length, 0, 'no need to ask')
  const about = her.about('low-0')
  about.known[0] = { ...about.known[0], prob: about.known[0].prob + 0.11 }
  assert.equal(await her.model.because(about), null)
  assert.equal(it.heard.filter((h) => h.op === 'infer').length, 1)
})

// ── What can go wrong ──

test('refused, cut off, nonsense, silence: nothing, and no error', async (t) => {
  const mismatch = (h) => (h.op === 'infer' ? { ok: false, id: h.id, error: 'reset_flags_mismatch', reset_flags: 1 } : undefined)
  const cut = (h, f, socket) => { if (h.op === 'infer') { socket.destroy(); return null } }
  const wrong = [
    mismatch, cut, () => ({}), () => 7, (h) => (h.op === 'infer' ? { ok: true, id: h.id, actions: 'none' } : undefined),
    (h) => (h.op === 'infer' ? { ok: true, id: h.id, actions: [{ row: 0, prob: 'x' }] } : undefined),
    (h) => (h.op === 'infer' ? { ok: true, id: h.id + 100, actions: [{ row: 2, prob: 1 }] } : undefined),
    (h) => (h.op === 'hello' ? { ok: true, reset_flags: FLAGS, model_is_dread: true } : undefined), // asking could make it change its weights
  ]
  for (const reply of wrong) assert.equal(await asker(await server(t, '', reply)).because('low-0'), null, String(reply))
  const gone = await server(t)
  const { port } = gone
  await new Promise((done) => gone.close(done))
  assert.equal(await asker({ port }).because('low-0'), null)
})

test('too slow: it gives up after a second and a half', async (t) => {
  const it = await server(t, '', (h) => (h.op === 'infer' ? null : undefined))
  const from = Date.now()
  assert.equal(await asker(it).because('low-0'), null)
  const took = Date.now() - from
  assert.ok(took >= 1400 && took < 2500, `${took} ms`)
})

test('three failures in a row: no more questions in this run', async (t) => {
  let broken = true
  const it = await server(t, '', (h) => (broken && h.op === 'infer' ? { ok: false, error: 'no' } : undefined))
  const her = asker(it)
  for (let i = 0; i < 3; i++) assert.equal(await her.because('low-0'), null)
  broken = false
  const before = it.heard.length
  assert.equal(await her.because('low-0'), null)
  assert.equal(it.heard.length, before)
  assert.equal((await her.model.because({ ...her.about('low-0'), game: 'abcdef01-2' })).id, 'quiet', 'the next run')
})

test('a minute with 40 steps: one question at a time, and eight seconds between them', async (t) => {
  const it = await server(t)
  const clock = { now: 0 }
  const her = asker(it, clock)
  const all = []
  for (let i = 0; i < 40; i++) {
    const about = her.about('low-0')
    clock.now = i * 1500
    all.push(her.model.because(about))
    if (i % 2) await Promise.all(all)
  }
  const answers = (await Promise.all(all)).filter(Boolean)
  assert.ok(answers.length >= 4 && answers.length <= 8, `${answers.length}`)
  assert.ok(it.heard.filter((h) => h.op === 'infer').length <= 8 * 4)
})

test('closing her closes the line', async (t) => {
  const it = await server(t, '', (h) => (h.op === 'infer' ? null : undefined))
  const her = asker(it)
  const answer = her.because('low-0')
  while (!it.heard.some((h) => h.op === 'infer')) await new Promise((done) => setTimeout(done, 5))
  her.model.stop()
  assert.equal(await answer, null)
  await new Promise((done) => setTimeout(done, 20))
  assert.equal(it.sockets.size, 0)
})

test('nobody knows where it answers: not asked', async () => {
  assert.equal(await asker({ port: null }).because('low-0'), null)
})
