'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { fakePet } = require('../../../tools/fake-pet')
const manifest = require('../plugin.json')
const { server } = require('./model-server')

const SEC = 1000
const MIN = 60 * SEC

/** The plugin, started, with a log of its own that the test writes like the mod does. */
async function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spire-'))
  const before = process.env.SPIRE_ADVISOR_LOG_DIR
  process.env.SPIRE_ADVISOR_LOG_DIR = dir
  t.mock.method(Math, 'random', () => 0)
  const pet = fakePet(t, { manifest, ...options })
  delete require.cache[require.resolve('../main')]
  const plugin = require('../main')
  t.after(async () => {
    await plugin.stop()
    if (before === undefined) delete process.env.SPIRE_ADVISOR_LOG_DIR
    else process.env.SPIRE_ADVISOR_LOG_DIR = before
    fs.rmSync(dir, { recursive: true, force: true })
  })
  await plugin.start(pet)
  let step = 0
  /** One decision, and time for her to see it. */
  const play = async (over = {}, ms = 300) => {
    const place = over.game && over.game !== 'aa-1' ? '宝箱' : '商店' // no two runs begin with the same choice
    const top3 = [{ row: 0, label: `路线 左 · ${place}（第2行）`, prob: 0.8 }, { row: 1, label: '路线 右 · 未知（第2行）', prob: 0.2 }]
    fs.appendFileSync(path.join(dir, 'decisions-20260105.jsonl'), JSON.stringify({ t: new Date().toISOString(), game: 'aa-1', step: ++step, kind: 'Map', pwin: 0.5, top3, chosen: 0, chosen_label: top3[0].label, agrees: true, ...over }) + '\n')
    await pet.advance(ms)
  }
  return { pet, plugin, play, dir }
}
const she = { choose: 'she' }
const you = { choose: 'you' }
const lines = (pet) => pet.did('react').filter((r) => r.text)

test('a new run: she asks who plays, with a word about the run, and shows a face', async (t) => {
  const { pet, play } = await setup(t)
  assert.equal(pet.did('choose').length, 0)
  await play()
  const [question] = pet.did('choose')
  assert.match(question.text, /^.+ 这局谁打？$/)
  assert.deepEqual(question.buttons, [{ id: 'she', label: '你来（F10）' }, { id: 'you', label: '我来' }])
  assert.equal(question.ttl, 20 * SEC)
  assert.deepEqual(pet.did('react'), [{ anim: 'cheer' }], 'her words are in the question, or the app would drop one of the two')
})

test('the answer holds for the later runs of this launch of the game, and only for those', async (t) => {
  const { pet, play } = await setup(t, { answers: you })
  await play({}, 3 * MIN)
  await play({ game: 'aa-2' })
  assert.equal(pet.did('choose').length, 1)
  assert.equal(lines(pet).length, 1, 'then the line comes on its own')
  await play({ game: 'bb-1' })
  assert.equal(pet.did('choose').length, 2)
})

test('the question counts as something said, even without a line about the run', async (t) => {
  const { pet, play } = await setup(t, { answers: you })
  await play({}, 80 * SEC) // the next start line isn't due until 90 s after this one
  await play({ game: 'bb-1', pwin: 0.62 }, 5 * SEC)
  assert.equal(pet.did('choose')[1].text, '这局谁打？')
  await play({ game: 'bb-1', pwin: 0.4 })
  assert.equal(lines(pet).length, 0)
})

test('no answer: asked again at the next run', async (t) => {
  const { pet, play } = await setup(t)
  await play()
  await play({ step: 2 }, MIN)
  assert.equal(pet.did('choose').length, 1)
  await play({ game: 'aa-2' })
  assert.equal(pet.did('choose').length, 2)
})

test('an answer that comes after the game was started anew is not for this one', async (t) => {
  const answers = []
  const { pet, play } = await setup(t, { answers: { choose: () => new Promise((r) => answers.push(r)) } })
  await play()
  await play({ game: 'bb-1' })
  answers[0]('she')
  await pet.advance(SEC)
  assert.doesNotMatch(pet.did('context').at(-1), /打的是你/)
})

test('a reaction: face and line together, for 4.5 s; what is not said is not tried again', async (t) => {
  const { pet, play } = await setup(t, { answers: { ...you, react: 'quiet' }, settings: { ai: false } })
  await play({ pwin: 0.62 }, MIN)
  await play({ pwin: 0.4 })
  const said = pet.did('react').at(-1)
  assert.equal(said.anim, 'confused')
  assert.equal(said.ttl, 4500)
  assert.match(said.text, /./)
  const count = pet.did('react').length
  await pet.advance(MIN)
  assert.equal(pet.did('react').length, count)
  await play({ pwin: 0.6 }, 5 * SEC)
  await play({ pwin: 0.4 })
  assert.deepEqual(pet.did('react').at(-1), { anim: 'confused' }, 'too soon after the last line: a face, no words')
})

test('in her own words: the character of now, by the name the app gives', async (t) => {
  const { pet, play } = await setup(t, { answers: she })
  await play({}, MIN)
  await pet.tell('character', { id: 'whale', name: 'DeepSeek 鲸鱼娘', me: '本鱼' })
  await play({ kind: 'CardReward', top3: [{ row: 0, label: '选牌 愤怒', prob: 0.9 }], chosen_label: '选牌 愤怒' })
  await play()
  assert.equal(lines(pet).at(-1).text, '愤怒，本鱼叼走了！')
})

const COMPANY = { processes: ['SlayTheSpire2', 'Slay the Spire 2'], overlay: true }

test('stays from the moment the game is open, long before the first decision, until it is closed', async (t) => {
  let open = false
  const { pet } = await setup(t, { answers: { running: () => open } })
  await pet.advance(10 * SEC)
  assert.deepEqual(pet.did('accompany'), [])
  open = true
  await pet.advance(6 * SEC)
  assert.deepEqual(pet.did('accompany'), [COMPANY])
  await pet.advance(MIN)
  assert.equal(pet.did('accompany').length, 1)
  open = false
  await pet.advance(6 * SEC)
  assert.deepEqual(pet.did('accompany').slice(1), [null])
})

test('ten minutes of thinking and she is still there, as long as the game is open', async (t) => {
  let open = true
  const { pet, play } = await setup(t, { answers: { ...you, running: () => open } })
  await play({}, 15 * MIN)
  assert.deepEqual(pet.did('accompany'), [COMPANY])
  open = false
  await pet.advance(6 * SEC)
  assert.deepEqual(pet.did('accompany').slice(1), [null])
})

test('the choice about full screen works before the first decision too', async (t) => {
  const { pet } = await setup(t, { answers: { running: true } })
  await pet.advance(6 * SEC)
  await pet.tell('settings', { ...pet.settings, overlay: false })
  assert.equal(pet.did('accompany').at(-1).overlay, false)
})

test('no window list for a moment: nothing changes', async (t) => {
  let broken = false
  const { pet } = await setup(t, { answers: { running: () => { if (broken) throw new Error('no window list'); return true } } })
  await pet.advance(6 * SEC)
  broken = true
  await pet.advance(20 * SEC)
  assert.deepEqual(pet.did('accompany'), [COMPANY])
})

test('keeps company while they play, and lets go once after 10 quiet minutes', async (t) => {
  const { pet, play } = await setup(t, { answers: you })
  await pet.advance(MIN)
  assert.equal(pet.did('accompany').length, 0)
  await play()
  await play({}, 9 * MIN)
  await play()
  assert.deepEqual(pet.did('accompany'), [{ processes: ['SlayTheSpire2', 'Slay the Spire 2'], overlay: true }])
  await pet.advance(30 * MIN)
  assert.deepEqual(pet.did('accompany').slice(1), [null])
  assert.deepEqual(pet.did('context').filter((c) => c === ''), [''])
  assert.equal(pet.did('context').at(-1), '')
  await play()
  assert.equal(pet.did('accompany').length, 3, 'and is back with the next decision')
})

test('staying on screen can be switched while they play', async (t) => {
  const { pet, play } = await setup(t, { answers: you })
  await pet.tell('settings', { ...pet.settings, overlay: false })
  assert.equal(pet.did('accompany').length, 0)
  await play()
  assert.equal(pet.did('accompany').at(-1).overlay, false)
  await pet.tell('settings', { ...pet.settings, overlay: true })
  assert.equal(pet.did('accompany').at(-1).overlay, true)
  await pet.tell('settings', { ...pet.settings, talk: 'quiet' })
  assert.equal(pet.did('accompany').length, 2, 'other settings change nothing here')
})

test('the AI gets the moment as a topic and the names from the game only as facts', async (t) => {
  const { pet, play } = await setup(t, { answers: { ...you, comment: '哼。' } })
  await play({ pwin: 0.62 }, MIN)
  await play({ pwin: 0.4 })
  const [asked, ...more] = pet.did('comment')
  assert.equal(more.length, 0)
  assert.equal(asked.maxAgeMs, 20 * SEC)
  assert.match(asked.topic, /胜率/)
  assert.doesNotMatch(asked.topic, /路线/)
  assert.match(JSON.stringify(asked.facts), /路线 左/)
  assert.deepEqual([asked.facts.event, asked.facts.from, asked.facts.to], ['drop', 0.62, 0.4])
})

test('a run loaded again: nobody asks who plays, and it is not called a new one', async (t) => {
  const { pet, play } = await setup(t, { answers: you })
  await play({}, MIN)
  await play({ game: 'aa-2', kind: 'Combat', chosen_label: '结束回合', top3: [{ row: 0, label: '结束回合', prob: 0.9 }] }, MIN)
  assert.equal(pet.did('choose').length, 1)
  const [said] = lines(pet)
  assert.equal(said.text, '时光倒流？……本小姐什么都没看见。')
})

test('25 seconds over one decision: she notices, once, while the game is open', async (t) => {
  for (const [open, count] of [[true, 1], [false, 0]]) await t.test(`${open}`, async (t) => {
    const { pet, play } = await setup(t, { answers: { ...you, running: open }, settings: { ai: false } })
    await pet.advance(6 * SEC)
    await play({}, 5 * SEC)
    await play({}, 24 * SEC)
    assert.equal(lines(pet).length, 0)
    await pet.advance(2 * SEC)
    assert.equal(lines(pet).length, count)
    await pet.advance(MIN)
    assert.equal(lines(pet).length, count)
  })
})

test('a great card: 「基米！」, and a night at the campfire: 「好好睡」', async (t) => {
  const { pet, play } = await setup(t, { answers: she, settings: { ai: false } })
  await play({}, MIN)
  await play({ kind: 'CardReward', top3: [{ row: 0, label: '选牌 哇 触碰', prob: 0.9 }], chosen_label: '选牌 哇 触碰' })
  await play({ kind: 'Reward', chosen_label: '继续 (放弃剩余奖励)', pwin: 0.51 }, MIN)
  assert.deepEqual(pet.did('react').at(-1), { anim: 'cheer', text: '基米！……本小姐刚才什么都没喊。', ttl: 4500 })
  await play({ kind: 'Rest', chosen_label: '休息' })
  assert.deepEqual([pet.did('react').at(-1).anim, pet.did('react').at(-1).text.slice(0, 3)], ['sleep', '好好睡'])
})

test('the AI is told how she takes it: proud or stubborn, by how the run goes; in 100 characters', async (t) => {
  for (const [id, lang] of ['ojousama', 'dragon', 'whale', 'fox'].flatMap((id) => [[id, 'zh'], [id, 'en']])) await t.test(`${id} ${lang}`, async (t) => {
    const { pet, play } = await setup(t, { lang, character: { id, name: id, me: '某某' }, answers: { ...you, comment: '哼。' } })
    await play({ pwin: 0.6 }, MIN)
    await play({ pwin: 0.4 }, 5 * MIN)
    await play({ pwin: 0.8 }, 5 * MIN)
    const topics = pet.did('comment').map((c) => c.topic)
    assert.equal(topics.length, 2)
    for (const topic of topics) assert.ok(topic.length <= 100, topic)
    if (id !== 'ojousama' || lang !== 'zh') return
    assert.match(topics[0], /嘴硬/)
    assert.match(topics[1], /得意/)
  })
})

test('the AI is not asked about a run that is over by then', async (t) => {
  let answer
  const { pet, play } = await setup(t, { answers: { ...you, react: () => new Promise((r) => { answer = r }) } })
  await play({ pwin: 0.62 }, MIN)
  await play({ pwin: 0.4 })
  const late = answer
  await play({ game: 'aa-2' })
  late('said')
  await pet.advance(SEC)
  assert.equal(pet.did('comment').length, 0)
})

test('the chat knows about the run, renewed every 2 seconds at most, the latest always', async (t) => {
  const { pet, play } = await setup(t, { answers: you })
  await play({ pwin: 0.3 })
  for (let i = 0; i < 10; i++) await play({ pwin: 0.31 + i / 100 }, 300)
  await pet.advance(2 * SEC)
  const times = pet.calls.filter((c) => c.name === 'context').map((c) => c.at)
  times.slice(1).forEach((at, i) => assert.ok(at - times[i] >= 2 * SEC))
  const text = pet.did('context').at(-1)
  assert.match(text, /40%/)
  assert.match(text, /打的是用户/)
  assert.match(text, /选择和胜率来自打牌的小模型，它自己不说理由。.*没写理由的，说你自己的理解，说清是你猜的，不编数字。$/)
  assert.ok(text.length <= 600)
})

test('who plays can be put right on the card', async (t) => {
  const { pet, play } = await setup(t)
  await play({ pwin: 0.62 }, 3 * SEC)
  assert.match(pet.card.status, /六成/)
  assert.deepEqual(pet.card.button, { id: 'who', label: '是她在打' })
  await pet.tell('panel', 'who')
  assert.equal(pet.card.button.label, '改成我在打')
  await pet.tell('panel', 'who')
  assert.equal(pet.card.button.label, '改成她在打')
  await pet.advance(3 * SEC)
  assert.match(pet.did('context').at(-1), /打的是用户/)
})

test('after stop: no clock left, and not a word to `pet`', async (t) => {
  let answer
  const { pet, plugin, play } = await setup(t, { answers: { choose: () => new Promise((r) => { answer = r }) } })
  await play({ pwin: 0.62 })
  await play({ pwin: 0.61 })
  await plugin.stop()
  const count = pet.calls.length
  answer('she')
  await play({ pwin: 0.1 }, 30 * MIN)
  assert.equal(pet.calls.length, count)
})

// ── Why ──

const REAL = path.join(__dirname, 'fixtures', 'real-run')
const RUN = '955b6852-1'
/** The real run, step by step: the tables up to the next decision are there when the line is written, as the mod does it. */
async function real(t, { port = 1, movedFrom = null, ...options } = {}) {
  const all = await setup(t, options)
  const { dir, pet } = all
  const started = (mod) => fs.writeFileSync(path.join(dir, 'advisor.log'), `08:00:00.123 INFO SpireAdvisor 1.9.0 init: mod dir ${mod}, data dir ${dir}, config ${path.join(dir, 'none.json')}, server 127.0.0.1:${port}, autoManage=True\n`)
  started(movedFrom || path.join(__dirname, 'fixtures'))
  await pet.advance(6 * SEC)
  if (movedFrom) started(path.join(__dirname, 'fixtures'))
  const rows = fs.readFileSync(path.join(REAL, 'decisions-20261224.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const saved = fs.readdirSync(path.join(REAL, 'frames', RUN)).sort().map((name) => ({ name, bytes: fs.readFileSync(path.join(REAL, 'frames', RUN, name)) }))
  fs.mkdirSync(path.join(dir, 'frames', RUN), { recursive: true })
  /** The decisions of these steps, ms apart. */
  const steps = async (from, to, ms = 300) => {
    for (const { t: _, ...row } of rows.filter((r) => r.step >= from && r.step <= to)) {
      for (const { name, bytes } of saved) if (bytes.readInt32LE(24) <= row.step + 1) fs.writeFileSync(path.join(dir, 'frames', RUN, name), bytes)
      await all.play(row, ms)
    }
  }
  return { ...all, steps }
}
/** What a line may have been made from: its key in the banks, null for none. */
const keyOf = (text) => {
  for (const [key, all] of Object.entries(require('../src/lines').BANKS.ojousama.zh)) {
    for (const l of all) if (new RegExp('^' + l.replace(/^[↑↓]/, '').split(/\{\w+\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$').test(text)) return key.replace(/(She|You)$/, '')
  }
  return null
}
const WHYS = Object.values(require('../src/explain').IDS).flat()
const whys = (pet) => lines(pet).map((r) => ({ ...r, key: keyOf(r.text) })).filter((r) => WHYS.includes(r.key))

test('why: she says what the choice was good for, with the numbers of the moment', async (t) => {
  const { pet, steps } = await real(t, { answers: she })
  await steps(30, 33, 20 * SEC)
  await steps(168, 188, 6 * SEC)
  const said = whys(pet)
  const block = said.find((r) => r.key === 'block')
  assert.match(block?.text || '', /十二点/, lines(pet).map((r) => r.text).join('\n'))
  assert.ok(said.every((r) => r.ttl === 6000))
  assert.ok(said.every((r) => !/null|undefined|[{}]/.test(r.text)))
})

test('why: the chat hears the latest reasons, which are counted, which are asked; 600 characters at most', async (t) => {
  for (const lang of ['zh', 'en']) {
    await t.test(lang, async (t) => {
      const { pet, steps } = await real(t, { answers: she, lang })
      await steps(414, 420, 3 * SEC)
      const text = pet.did('context').at(-1)
      assert.match(text, lang === 'zh' ? /第 \d+ 回合「/ : /turn \d+, "/)
      assert.match(text, lang === 'zh' ? /没写理由的.*说清是你猜的，不编数字。$/ : /say it is your guess, no made-up numbers\.$/)
      for (const said of pet.did('context')) assert.ok(said.length <= 600, String(said.length))
    })
  }
})

test('why: not when the user plays, unless asked for; and off is off', async (t) => {
  for (const [settings, answers, expected] of [[{}, you, false], [{ why: 'both' }, you, true], [{ why: 'off' }, she, false]]) {
    await t.test(JSON.stringify([settings, answers]), async (t) => {
      const { pet, steps } = await real(t, { answers, settings: { ai: false, ...settings } })
      await steps(30, 33, 20 * SEC)
      await steps(168, 188, 6 * SEC)
      assert.equal(whys(pet).length > 0, expected)
    })
  }
})

test('why: asks the model at a fork, and the decisions behind it wait their turn', async (t) => {
  const it = await server(t, '', (h, frame) => (h.op === 'infer' ? { ok: true, id: h.id, actions: frame.options.map((_, row) => ({ row, prob: 0 })).map((a) => ({ ...a, prob: a.row === (frame.me.hp < 50 ? 2 : 3) ? 1 : 0 })) } : undefined))
  const { pet, steps } = await real(t, { answers: she, port: it.port })
  await steps(155, 159, 20 * SEC)
  const before = pet.did('react').length
  await steps(160, 160)
  for (let i = 0; i < 2000 && !pet.did('react').slice(before).some((r) => r.text); i++) await new Promise((done) => setImmediate(done))
  await pet.advance(0)
  const text = pet.did('react').slice(before).find((r) => r.text)?.text
  assert.equal(keyOf(text || ''), 'tipping', text)
  assert.ok(it.heard.every((h) => h.op === 'hello' || h.peek === true))
  assert.ok(it.heard.length > 3)
})

test('why: a model that doesn\'t answer keeps nothing back', async (t) => {
  const it = await server(t, '', () => null)
  const { pet, steps } = await real(t, { answers: she, port: it.port })
  await steps(155, 159, 20 * SEC)
  await steps(160, 163, 0)
  await pet.advance(4 * SEC)
  assert.match(pet.did('context').at(-1), /163|离开|路线/)
  const count = pet.did('react').length
  await steps(168, 188, 6 * SEC)
  assert.ok(pet.did('react').length > count)
})

test('why: the mod was updated and is somewhere else: seen with the next run', async (t) => {
  const { pet, steps } = await real(t, { answers: she, movedFrom: path.join(__dirname, 'no such version') })
  await steps(168, 188, 6 * SEC)
  assert.ok(whys(pet).some((r) => r.key === 'block'), lines(pet).map((r) => r.text).join('\n'))
})

test('why: whatever breaks in there, the rest goes on as before', async (t) => {
  t.mock.method(require('../src/explain').Explainer.prototype, 'see', () => { throw new Error('broken') })
  const { pet, steps } = await real(t, { answers: she })
  await steps(168, 188, 6 * SEC)
  assert.ok(lines(pet).length > 0)
  assert.ok(pet.logs.some((l) => /broken/.test(l)))
})

test('for an English user everything is in English', async (t) => {
  const { pet, play } = await setup(t, { lang: 'en', character: { id: 'dragon', name: 'ChatGPT Dragon', me: 'I' }, answers: { comment: 'Hm.' } })
  const top3 = [{ row: 0, label: 'Go left', prob: 0.8 }]
  await play({ top3, chosen_label: 'Go left', pwin: 0.62 }, MIN)
  await play({ top3, chosen_label: 'Go left', pwin: 0.1 }, MIN)
  assert.equal(pet.did('comment').length, 1)
  assert.doesNotMatch(JSON.stringify(pet.calls), /[一-鿿]/)
  assert.ok(pet.did('context').at(-1).length <= 600)
})

test('a new run: of what the mod saved for her only the last three runs stay', async (t) => {
  for (const [before, left] of [[false, ['3868e978-1', 'aaaaaaaa-3', 'aaaaaaaa-4']], [true, ['3868e978-1', 'aaaaaaaa-1', 'aaaaaaaa-2', 'aaaaaaaa-3', 'aaaaaaaa-4']]]) {
    await t.test(before ? 'not when the user had it save them before we came' : 'when it was us who switched it on', async (t) => {
      const { dir, pet, play } = await setup(t, { answers: you })
      const config = path.join(dir, 'SpireAdvisor.config.json')
      fs.writeFileSync(config, JSON.stringify({ log_decisions: true, dump_frames: true }))
      fs.writeFileSync(config + '.ojousama-bak', JSON.stringify({ log_decisions: false, dump_frames: before }))
      fs.writeFileSync(path.join(dir, 'advisor.log'), `08:00:00.123 INFO SpireAdvisor 1.9.0 init: mod dir ${dir}, data dir ${dir}, config ${config}, server 127.0.0.1:47800, autoManage=True\n`)
      const save = (run, at) => {
        const saved = path.join(dir, 'frames', run, '00001-Map.bin')
        fs.mkdirSync(path.dirname(saved), { recursive: true })
        fs.writeFileSync(saved, 'x')
        fs.utimesSync(saved, at, at)
      }
      const runs = () => fs.readdirSync(path.join(dir, 'frames')).sort()
      for (const n of [1, 2, 3, 4]) save(`aaaaaaaa-${n}`, n)
      await pet.advance(6 * SEC)
      assert.equal(runs().length, 4, 'nothing happens before a run begins')
      save('3868e978-1', 5)
      await play({ game: '3868e978-1' })
      assert.deepEqual(runs(), left)
      save('aaaaaaaa-0', 6)
      await play({ game: '3868e978-1' })
      assert.equal(runs().length, left.length + 1, 'once per run')
    })
  }
})
