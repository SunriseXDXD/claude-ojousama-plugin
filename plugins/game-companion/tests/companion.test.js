'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { GameCompanion, moodOf, THINK } = require('../src/companion')
const { Lines, spinOf, BANKS, ORDINARY } = require('../src/lines')
const { IDS } = require('../src/explain')

const SEC = 1000
const MIN = 60 * SEC

/** A companion with its clock in the test's hands. random 0 = always willing to talk. */
function setup({ who = 'you', talk = 'normal', ai = true, random = () => 0, lang } = {}) {
  const clock = { now: 1e9 }
  const settings = { talk, ai }
  const her = new GameCompanion({ now: () => clock.now, random, settings: () => settings, lang })
  her.setPlayer(who)
  let step = 0
  const push = (over = {}, wait = 0) => {
    clock.now += wait
    const left = `路线 左 · ${over.run ? '宝箱' : '商店'}（第2行）` // no two runs begin with the same choice
    return her.push({ game: 'sts2', run: 'a-1', step: ++step, at: clock.now, kind: 'map', pwin: 0.5, options: [{ label: left, prob: 0.8 }, { label: '路线 右 · 未知（第2行）', prob: 0.2 }], chosen: left, agrees: true, ...over })
  }
  /** Something offered and what was done about it: she tells it at the decision after, and that is what comes back. */
  const offered = (over, wait) => { const before = push(over, wait); return [...before, ...push({}, 0)] }
  return { her, push, offered, clock, settings }
}
const torn = { kind: 'event', options: [{ label: '选项 1: 祈祷', prob: 0.4 }, { label: '选项 2: 离开', prob: 0.39 }], chosen: '选项 1: 祈祷' }
const inFight = (over = {}) => ({ kind: 'combat', options: [{ label: '打出 打击 -> 小啃兽 #2', prob: 0.9 }], chosen: '打出 打击 -> 小啃兽 #2', ...over })
const picked = { kind: 'card', options: [{ label: '选牌 愤怒', prob: 0.5 }, { label: '跳过卡牌奖励', prob: 0.3 }, { label: '选牌 剑柄打击', prob: 0.2 }], chosen: '选牌 愤怒' }
const skipped = { ...picked, chosen: '跳过卡牌奖励', agrees: false }

test('a new run: a cheer and a line that says nothing about who plays', () => {
  const [r, ...more] = setup({ who: null }).push()
  assert.deepEqual([r.type, r.anim, r.line, r.ask, more.length], ['start', 'cheer', 'start', null, 0])
})

test('a minute of wild win rates in a fight: 5 lines at most, 8 s apart, and faces 3 s apart', () => {
  const { push } = setup()
  const said = []
  const faces = []
  for (let at = 0; at < MIN; at += 700) for (const r of push({ kind: 'combat', pwin: (at / 700) % 2 ? 0.7 : 0.1 }, 700)) {
    if (r.line) said.push(r.at)
    if (r.anim) faces.push(r.at)
  }
  assert.ok(said.length >= 2 && said.length <= 5, `${said.length} lines`)
  assert.ok(faces.length > said.length)
  for (const [times, gap] of [[said, 8 * SEC], [faces, 3 * SEC]]) times.slice(1).forEach((t, i) => assert.ok(t - times[i] >= gap))
})

test('who played decides the words; unknown means a face only', () => {
  for (const who of ['you', 'she', null]) {
    const { push, offered } = setup({ who })
    push()
    const [r] = offered(picked, MIN)
    assert.deepEqual([r.type, r.line, r.who, r.anim], ['pick', who && 'pick', who, 'thumbsup'])
    assert.equal(r.vars.card, '愤怒', 'the card of the decision before')
  }
})

test('she never disagrees with herself', () => {
  const other = { agrees: false, chosen: '路线 右 · 未知（第2行）' }
  for (const [who, line, anim] of [['you', 'disagree', 'giggle'], [null, null, 'giggle']]) {
    const { push } = setup({ who })
    push()
    const [r] = push(other, MIN)
    assert.deepEqual([r.line, r.anim], [line, anim])
  }
  const { push } = setup({ who: 'she' })
  push()
  assert.deepEqual(push(other, MIN), [])
})

test('several things at once: only the weightiest, and the rest is not said later', () => {
  const { push } = setup()
  push({ pwin: 0.25 })
  const now = push({ ...torn, pwin: 0.19 }, MIN)
  assert.deepEqual(now.map((r) => r.type), ['danger'])
  assert.deepEqual(push({ pwin: 0.19 }, MIN), [])
})

test('gaps: between any two lines, and longer between two of a kind; by how chatty she is', () => {
  for (const [talk, any, same] of [['quiet', 45 * SEC, 5 * MIN], ['normal', 18 * SEC, 90 * SEC], ['lively', 8 * SEC, 45 * SEC]]) {
    const { push } = setup({ talk })
    push()
    assert.equal(push(torn, any - 1)[0].line, null, talk)
    assert.equal(push(torn, 1)[0].line, 'torn', talk)
    assert.equal(push(torn, same - 1)[0].line, null, talk)
    assert.equal(push(torn, 1)[0].line, 'torn', talk)
  }
})

const sleep = { kind: 'rest', chosen: '休息' }

test('a big moment breaks into her pause, but never closer than the app lets her', () => {
  for (const [talk, hot] of [['quiet', 45 * SEC], ['normal', 8 * SEC], ['lively', 6.5 * SEC]]) {
    const { push } = setup({ talk })
    push()
    assert.equal(push(sleep, hot - 1)[0].line, null, talk)
    assert.ok(hot > 6 * SEC)
    const { push: again } = setup({ talk })
    again()
    assert.equal(again(sleep, hot)[0].line, 'sleep', talk)
  }
})

test('a big moment that comes too soon is told once her pause is over, unless it is old news by then', () => {
  for (const [wait, line] of [[6 * SEC, 'sleep'], [7 * SEC, undefined]]) {
    const { push } = setup()
    push()
    assert.equal(push(sleep, 3 * SEC)[0].line, null)
    assert.deepEqual(push({}, SEC), [])
    const [r] = push({}, wait - SEC)
    assert.equal(r?.line, line)
    if (line) assert.deepEqual(push({}, 10 * SEC), [], 'once')
  }
})

test('in a long fight she says something now and then; less when she only watches, nothing when quiet', () => {
  const saidIn = (options, minutes = 5) => {
    const { push } = setup({ ...options, random: () => 0.5 })
    push()
    let n = 0
    for (let at = 0; at < minutes * MIN; at += SEC) for (const r of push(inFight({ chosen: '结束回合' }), SEC)) {
      assert.deepEqual([r.type, r.line, r.anim, r.ask], ['fight', 'fight', null, null])
      n++
    }
    return n
  }
  assert.deepEqual([{ who: 'she' }, { who: 'you' }, { who: null }, { who: 'she', talk: 'lively' }, { who: 'she', talk: 'quiet' }].map((o) => saidIn(o)), [10, 5, 5, 23, 0])
  const { push } = setup()
  push()
  assert.deepEqual(push({}, 5 * MIN), [], 'only in a fight')
})

test('the mood: how the run goes next to how it began', () => {
  const at = (begun) => [0.95, 0.76, 0.7, 0.55, 0.45, 0.35, 0.2, 0.05].map((p) => ({ up: '+', down: '-', null: '.' })[moodOf(p, begun, null)]).join('')
  assert.equal(at(0.75), '++.-----', 'The Fool begins here: 0.6 is bad news already')
  assert.equal(at(0.5), '+++..---')
  assert.equal(at(0.2), '++++...-', 'a hard start: 0.35 is nothing to complain about')
  assert.equal(moodOf(0.73, 0.75, 'up'), 'up', 'not back and forth at every point')
  assert.equal(moodOf(0.73, 0.75, null), null)
  assert.equal(moodOf(0.62, 0.75, 'down'), 'down')
  const { push } = setup()
  assert.equal(push({ pwin: 0.76 })[0].mood, 'up')
  assert.equal(push({ pwin: 0.5 }, MIN)[0].mood, 'down')
  assert.equal(push({ pwin: 0.5, run: 'a-2' }, 2 * MIN)[0].mood, null, 'a new run, a new mood')
})

test('a new run knows how the last one looked', () => {
  for (const [pwin, line] of [[0.05, 'startLost'], [0.95, 'startWon'], [0.5, 'start']]) {
    const { push } = setup()
    push({ pwin })
    assert.equal(push({ run: 'a-2' }, 2 * MIN)[0].line, line)
  }
})

test('a run loaded again keeps its mood and what she knows about it', () => {
  const { her, push } = setup()
  push({ pwin: 0.76 })
  push({ pwin: 0.55 }, MIN)
  const [r] = push({ ...inFight(), pwin: 0.55, run: 'a-2' }, MIN)
  assert.deepEqual([r.line, r.mood], ['reload', 'down'])
  assert.match(her.contextLine(), /路线 左/)
})

test('she remarks on long thinking: only the user\'s, not every time, and never when quiet', () => {
  const after = (options) => {
    const { her, push, clock } = setup(options)
    push()
    clock.now += THINK
    const said = her.ponder().map((r) => r.line)
    clock.now += 3 * MIN
    return [...said, ...her.ponder().map((r) => r.line)]
  }
  assert.deepEqual(after({ who: 'you' }), ['ponder', null], 'the second time a face has to do')
  assert.deepEqual(after({ who: 'she' }), [])
  assert.deepEqual(after({ who: 'you', talk: 'quiet' }), [])
  const { her, push, clock } = setup()
  assert.deepEqual(her.ponder(), [])
  push()
  clock.now += 11 * MIN
  assert.deepEqual(her.ponder(), [], 'nobody is there any more')
})

test('how chatty she is can change in the middle', () => {
  const { push, settings } = setup({ talk: 'quiet' })
  push()
  assert.equal(push(torn, 20 * SEC)[0].line, null)
  settings.talk = 'normal'
  const [r] = push(torn, SEC)
  assert.deepEqual([r.line, r.anim], ['torn', null], 'a line, though the last face was made just now')
})

test('not every card is worth a word: four in ten', () => {
  for (const [luck, line] of [[0.39, 'pick'], [0.4, null]]) {
    const { push, offered } = setup({ random: () => luck })
    push()
    assert.equal(offered(picked, MIN)[0].line, line)
  }
  const { push } = setup({ random: () => 0.99 })
  push({ pwin: 0.6 })
  assert.equal(push({ pwin: 0.4 }, MIN)[0].line, 'drop', 'but this is')
})

test('the AI is asked rarely, only along with a line, and only about what matters', () => {
  const { push } = setup()
  assert.equal(push({ pwin: 0.9 })[0].ask, 'start')
  assert.equal(push({ pwin: 0.7 }, 2 * MIN)[0].ask, null, 'too soon')
  assert.equal(push({ pwin: 0.5 }, 2 * MIN)[0].ask, 'drop')
  assert.equal(push({ pwin: 0.7 }, 5 * SEC)[0].ask, null, 'no line, no question')
  const { push: more, offered } = setup()
  more()
  assert.equal(offered(picked, 10 * MIN)[0].ask, null, 'any card is not worth it')
  more({ ...picked, pwin: 0.5 }, 10 * MIN)
  const [gem] = more({ pwin: 0.51 })
  assert.deepEqual([gem.type, gem.ask], ['gem', 'gem'], 'a great one is')
})

test('the AI: 10 times an hour at most', () => {
  const { push } = setup({ talk: 'lively' })
  let asked = 0
  for (let i = 0; i < 29; i++) for (const r of push({ pwin: i % 2 ? 0.8 : 0.5 }, 2 * MIN)) if (r.ask) asked++
  assert.equal(asked, 10)
})

test('the AI: never when switched off or quiet', () => {
  for (const options of [{ ai: false }, { talk: 'quiet' }]) {
    const { push } = setup(options)
    for (let i = 0; i < 30; i++) for (const r of push({ pwin: i % 2 ? 0.8 : 0.1 }, 10 * MIN)) assert.equal(r.ask, null)
  }
})

test('what the AI said counts as a line', () => {
  const { her, push } = setup()
  push()
  push({}, 17 * SEC)
  her.spoke()
  assert.equal(push(torn, 17 * SEC)[0].line, null)
  assert.equal(push(torn, 4 * SEC)[0].line, 'torn')
})

test('the names in a line: without what the mod writes around them', () => {
  const vars = (over) => { const { push, offered } = setup(); push(); const { card, other, p } = offered(over, MIN)[0].vars; return { card, other, p } }
  assert.deepEqual(vars({ ...picked, pwin: null }), { card: '愤怒', other: null, p: '五成' }, 'skipping was second best: no other card was nearly taken')
  assert.deepEqual(vars(skipped), { card: null, other: '愤怒', p: '五成' })
  const option = (chosen, second, kind = 'event') => { const v = vars({ kind, options: [{ label: chosen, prob: 0.4 }, { label: second, prob: 0.39 }], chosen }); return [v.card, v.other] }
  assert.deepEqual(option('购买 剑柄打击+ (75金)', '离开商店'), ['剑柄打击+', '离开商店'])
  assert.deepEqual(option('Buy Pommel Strike (75g)', 'Leave shop'), ['Pommel Strike', 'Leave shop'])
  assert.deepEqual(option('选项 1: 祈祷', 'Option 2: Leave'), ['祈祷', 'Leave'])
  assert.deepEqual(option('打出 打击 -> 小啃兽 #1', 'Play Strike -> self'), ['打击', 'Strike'])
  assert.deepEqual(option('选择 打击（余2张）', 'Pick Strike (2 left)'), ['打击', 'Strike'])
  assert.deepEqual(option('领取 遗物 锚', 'Take potion Fire Potion'), ['锚', 'Fire Potion'])
  assert.deepEqual(option('路线 左 · 商店（第2行）', '路线 右 · 未知（第2行）', 'map'), ['商店', '未知'])
  assert.deepEqual(option('Go left · Shop (row 2)', 'Go right · Shop (row 2)', 'map'), [null, null], 'nothing to tell them apart by')
})

test('the one who is down, the card at the door: from the event, not from the choice of the moment', () => {
  const { push } = setup({ random: () => 0 })
  push({ chosen: '路线 左 · 精英（第7行）' })
  push(inFight({ chosen: '打出 打击 -> 多尼斯异鸟' }), MIN)
  const [felled] = push({ kind: 'reward', chosen: '领取 35 金币' }, MIN)
  assert.deepEqual([felled.type, felled.vars.foe], ['felled', '多尼斯异鸟'])
  const offer = { kind: 'card', chosen: '选牌 铁斩波', options: [{ label: '选牌 铁斩波', prob: 0.7 }, { label: '选牌 愤怒', prob: 0.3 }] }
  push(offer, MIN)
  push(offer, MIN)
  const [knock] = push(offer, MIN)
  assert.deepEqual([knock.type, knock.vars.card], ['knock', '愤怒'])
})

test('in a fight: the card that was played and whom it hit; ending the turn has no name', () => {
  const vars = (chosen) => { const { push } = setup(); push(); const { card, foe } = push(inFight({ chosen, options: [{ label: chosen, prob: 0.9 }] }), 5 * MIN)[0].vars; return [card, foe] }
  assert.deepEqual(vars('打出 哇 触碰+ -> 树叶史莱姆（中） #2'), ['哇 触碰+', '树叶史莱姆'])
  assert.deepEqual(vars('Play Strike -> Leaf Slime (M)'), ['Strike', 'Leaf Slime'])
  assert.deepEqual(vars('打出 防御 -> 自己'), ['防御', null])
  assert.deepEqual(vars('Play Defend'), ['Defend', null])
  assert.deepEqual(vars('结束回合'), [null, null])
})

test('a win rate in words', () => {
  const p = (pwin, lang) => { const { push } = setup({ lang }); return push({ pwin })[0].vars.p }
  assert.deepEqual([0, 0.09, 0.1, 0.62, 0.67, 0.7, 0.99, 1].map((v) => p(v)), ['一成不到', '一成不到', '一成', '六成', '六成多', '七成', '九成多', '九成多'])
  assert.deepEqual([0.05, 0.62, 0.99].map((v) => p(v, 'en')), ['under 10%', 'about 60%', 'over 90%'])
})

test('for the chat: the win rate, who plays and the last 3 decisions; nothing when nobody plays', () => {
  const { her, push, clock } = setup()
  assert.equal(her.contextLine(), '')
  push({ chosen: '路线 很久以前' })
  push(picked)
  push(skipped)
  push({ pwin: 0.62 })
  const text = her.contextLine()
  for (const part of ['杀戮尖塔 2', '62%', '用户', '选牌 愤怒 50%', '跳过卡牌奖励 30%', '选牌 剑柄打击 20%', '路线 左']) assert.ok(text.includes(part), `${part} in ${text}`)
  assert.ok(!text.includes('很久以前'))
  assert.ok(text.length <= 400)
  her.setPlayer('she')
  assert.notEqual(her.contextLine(), text)
  clock.now += 10 * MIN
  assert.equal(her.active(clock.now), false)
  assert.equal(her.contextLine(), '')
})

test('for the chat: 400 characters at most, however long the names; and nothing of the last run', () => {
  for (const lang of ['zh', 'en']) {
    const { her, push } = setup({ lang })
    const long = (n) => `${n}${'长'.repeat(39)}`
    for (let i = 0; i < 4; i++) push({ options: [1, 2, 3].map((n) => ({ label: long(n), prob: 0.3 })), chosen: long(1), pwin: null })
    assert.ok(her.contextLine().length <= 400)
    assert.ok(her.contextLine().includes('3长长'))
    push({ run: 'a-2' })
    assert.ok(!her.contextLine().includes('长'))
  }
})

test('for the chat, in less room: older decisions go before the names get too short', () => {
  for (const lang of ['zh', 'en']) {
    const { her, push } = setup({ lang })
    const long = (n) => `${n}${'长'.repeat(39)}`
    for (let i = 0; i < 4; i++) push({ options: [1, 2, 3].map((n) => ({ label: long(n), prob: 0.3 })), chosen: i === 3 ? '最后' : long(1), pwin: null })
    const line = her.contextLine(250)
    assert.ok(line.length <= 250, String(line.length))
    assert.match(line, /最后/)
    assert.match(line, /3长{9}/)
  }
})

test('for the card', () => {
  const { her, push, clock } = setup()
  assert.equal(her.view().active, false)
  push({ pwin: 0.62 })
  assert.deepEqual(her.view(), { active: true, game: 'sts2', who: 'you', pwin: 0.62, last: '路线 左 · 商店（第2行）' })
  push({ pwin: null }, 10 * MIN - 1)
  assert.equal(her.view().pwin, 0.62, 'the last one known')
  clock.now += 10 * MIN
  assert.equal(her.view().active, false)
})

// ── Why ──

const because = (id = 'block', over = {}) => ({ id, worth: 2, sure: 'counted', turn: 'a:1', vars: { card: '防御', foe: null, other: null, n: '十六', m: '十四', what: null }, ...over })
/** A companion past the first words of a run, and long enough. */
function later(options) {
  const all = setup({ who: 'she', ...options })
  all.push()
  all.clock.now += MIN
  /** One decision with reasons known for it. */
  const told = (why, over = inFight(), wait = 0) => {
    all.clock.now += wait
    const tick = { game: 'sts2', run: 'a-1', step: Math.floor(all.clock.now / 1000), at: all.clock.now, kind: 'map', pwin: 0.5, options: [{ label: '路线 左 · 商店（第2行）', prob: 0.8 }], chosen: '路线 左 · 商店（第2行）', agrees: true, ...over }
    return all.her.push(tick, [why].flat())
  }
  return { ...all, told }
}

test('a reason comes before chatter and small talk, with its own names and numbers', () => {
  const { told } = later()
  const [r] = told(because())
  assert.deepEqual([r.type, r.line, r.who, r.ask, r.vars.n, r.vars.card, r.vars.other], ['why', 'block', 'she', null, '十六', '防御', null])
  assert.ok(r.anim)
})

test('without reasons nothing is different', () => {
  const [a, b] = [later(), later()]
  for (let i = 0; i < 200; i++) assert.deepEqual(a.told([], inFight(), 3 * SEC).map((r) => ({ ...r, at: 0 })), b.push(inFight(), 3 * SEC).map((r) => ({ ...r, at: 0 })))
})

test('a big moment wins, but for sleeping: there the reason says more', () => {
  const boss = { chosen: '路线 左 · Boss（第16行）', options: [{ label: '路线 左 · Boss（第16行）', prob: 1 }] }
  assert.equal(later().told(because('moreElites', { turn: null }), boss)[0].line, 'boss')
  const rest = { kind: 'rest', chosen: '休息', options: [{ label: '休息', prob: 0.9 }] }
  assert.equal(later().told(because('nearRest', { turn: null }), rest)[0].line, 'sleep')
  const [r] = later().told(because('tipping', { turn: null, sure: 'asked' }), rest)
  assert.deepEqual([r.line, r.anim], ['tipping', 'sleep'])
})

test('one reason per turn, the same one not within two minutes, then the next best', () => {
  const { told } = later()
  const line = (why, wait) => told(why, inFight(), wait)[0]?.line
  assert.equal(line(because()), 'block')
  assert.notEqual(line(because('kill', { worth: 3 }), 20 * SEC), 'kill', 'the same turn')
  assert.equal(line([because('block', { turn: 'a:2' }), because('draw', { turn: 'a:2', worth: 1 })], 20 * SEC), 'draw')
  assert.notEqual(line(because('block', { turn: 'a:3' }), 60 * SEC), 'block')
  assert.equal(line(because('block', { turn: 'a:4' }), 45 * SEC), 'block')
})

test('the weighty ones may come sooner; quiet, only they come at all', () => {
  const { told } = later()
  told(because())
  assert.equal(told(because('draw', { turn: 'b', worth: 1 }), inFight(), 9 * SEC).length, 0)
  assert.equal(told(because('kill', { turn: 'b', worth: 3 }), inFight(), 0)[0].line, 'kill')
  const quiet = later({ talk: 'quiet' })
  assert.deepEqual(quiet.told(because()), [])
  assert.equal(quiet.told(because('kill', { worth: 3 }))[0].line, 'kill')
})

test('whether it is worth asking the model: only when she would tell', () => {
  const { her, told } = later()
  assert.equal(her.mayExplain({ id: null, worth: 3, turn: 'a:1' }), true)
  told(because())
  assert.equal(her.mayExplain({ id: null, worth: 3, turn: 'a:1' }), false)
  assert.equal(her.mayExplain({ id: null, worth: 3, turn: 'a:2' }), false, 'too soon')
})

// ── The lines ──

const RARE = Object.keys(ORDINARY) // for these the ordinary words will do
const ONLY = ['rival', 'again', 'fat', 'knock', 'ponderYou'] // … and for these a face will
const EVENTS = ['start', 'startLost', 'startWon', 'drop', 'rise', 'danger', 'sure', 'gem', 'sleep', 'smith', 'remove', 'buy', 'relic', 'potion', 'elite', 'boss', 'badHand', 'goodHand', 'combo', 'won', 'rough', 'fight']
const KNOWN = ['pickShe', 'pickYou', 'skipShe', 'skipYou', 'tornShe', 'tornYou', 'disagreeYou'] // only said when we know who plays
const WHYS = [...IDS.counted, ...IDS.asked]
const NEVER_YOU = [...IDS.asked, ...IDS.notYours] // she only says these about her own choices
const every = (fn) => { for (const [who, bank] of Object.entries(BANKS)) for (const lang of ['zh', 'en']) for (const [key, lines] of Object.entries(bank[lang])) fn({ who, lang, key, lines, at: `${who} ${lang} ${key}` }) }
const FULL = { zh: { card: '完美打击+', other: '剑柄打击+', foe: '地精突击兵', p: '一成不到', me: '本小姐', n: '一百二十八', m: '两百零三', what: '攻击' }, en: { card: 'Perfected Strike+', other: 'Pommel Strike+', foe: 'Leaf Slime', p: 'about 60%', me: 'I', n: '128', m: '203', what: 'attack' } }

test('every character has something to say about everything, even without names, and not always the same', () => {
  assert.deepEqual(Object.keys(BANKS).sort(), ['dragon', 'ojousama', 'plain', 'whale'])
  for (const [who, bank] of Object.entries(BANKS)) for (const lang of ['zh', 'en']) {
    const needed = [...EVENTS, ...KNOWN]
    assert.deepEqual(needed.filter((key) => !bank[lang][key]), [], `${who} ${lang}`)
    assert.deepEqual(Object.keys(bank[lang]).filter((key) => ![...needed, ...RARE, ...ONLY, ...WHYS].some((k) => k === key || k === key.replace(/(She|You)$/, ''))), [], 'a key nobody asks for')
    for (const key of needed) {
      const always = bank[lang][key].filter((l) => !/^[↑↓]/.test(l))
      const fits = EVENTS.includes(key) && who === 'ojousama' ? 3 : 4
      assert.ok(new Set(always).size >= fits, `${who} ${lang} ${key}: ${always.length}`)
      assert.ok(always.filter((l) => !/\{(card|other|foe|p)\}/.test(l)).length >= 2, `${who} ${lang} ${key}`)
    }
  }
  assert.ok(RARE.every((key) => [...EVENTS, ...KNOWN].some((k) => k.startsWith(ORDINARY[key]))))
  for (const [who, bank] of Object.entries(BANKS)) for (const lang of ['zh', 'en']) if (who !== 'plain') for (const key of [...RARE, ...ONLY]) assert.ok(bank[lang][key]?.length >= 3, `${who} ${lang} ${key}`)
  every(({ lines, at }) => {
    assert.equal(new Set(lines).size, lines.length, at)
    for (const l of lines) assert.doesNotMatch(l.replace(/\{(card|other|foe|p|me|n|m|what)\}/g, ''), /[{}]/, l)
  })
})

test('she calls herself by the name the app gives; nobody borrows another one\'s', () => {
  every(({ who, lang, lines }) => {
    for (const l of lines) {
      assert.doesNotMatch(l, /本小姐|本鱼/, l)
      if (lang === 'zh' && who !== 'dragon') assert.doesNotMatch(l, /我(?!们)/, l)
      if (lang === 'en') assert.doesNotMatch(l, /[一-鿿]|\{me\}/, l)
      if (who !== 'whale') assert.doesNotMatch(l, /鱼片|米饭|fillet/i, l)
    }
  })
})

test('lines fit into her bubble; the first one with a question after it', () => {
  every(({ key, lang, lines }) => {
    for (const l of lines) {
      const full = l.replace(/^[↑↓]/, '').replace(/\{(\w+)\}/g, (_, k) => FULL[lang][k])
      assert.ok(full.length <= (/^(start|resume|reload)/.test(key) ? 55 : 80), `${full.length}: ${full}`)
    }
  })
})

test('as long as nobody knows who plays, the words don\'t say so', () => {
  every(({ key, lang, lines }) => {
    if (![...EVENTS, ...RARE, 'rival', 'again', 'fat', 'knock'].includes(key)) return
    for (const l of lines) assert.doesNotMatch(l, lang === 'zh' ? /你(打|选|拿|出|来打)|\{me\}(打|选|拿|出|来打)/ : /\b(you|I) (play|pick|took|take|chose)/i, l)
  })
})

test('why: every character has words for every reason, enough of them when names or numbers are missing', () => {
  for (const [who, bank] of Object.entries(BANKS)) for (const lang of ['zh', 'en']) for (const id of WHYS) {
    const at = `${who} ${lang} ${id}`
    const all = (person) => [...(bank[lang][id] || []), ...(bank[lang][id + person] || [])]
    const least = who === 'plain' ? 2 : 3
    assert.ok(all('She').length >= least, at)
    if (!NEVER_YOU.includes(id)) assert.ok(all('You').length >= least, at)
    assert.ok((bank[lang][id] || []).some((l) => !/\{(?!me|what)/.test(l) && !/^[↑↓]/.test(l)), at + ': one that always fits')
    if (NEVER_YOU.includes(id)) assert.ok(!bank[lang][id + 'She'] && !bank[lang][id + 'You'], at)
  }
})

test('why: numbers only from the blanks, two at most, in Chinese before a measure word', () => {
  every(({ key, lang, lines }) => {
    const id = key.replace(/(She|You)$/, '')
    if (!WHYS.includes(id)) return
    for (const l of lines) {
      assert.doesNotMatch(l, lang === 'zh' ? /[0-9二三四五六七八九十百千]/ : /[0-9]|\b(two|three|four|five|six|seven|eight|nine|ten|twice|both|half)\b/i, l)
      for (const blank of ['n', 'm']) assert.ok(l.split(`{${blank}}`).length <= 2, l)
      if (lang === 'zh') assert.doesNotMatch(l, /\{[nm]\}(?![点步个张])/, l)
      assert.doesNotMatch(l, /\{p\}/, l)
      if (/\{m\}/.test(l)) assert.ok(['mustBlock', 'doomed', 'trade', 'focus', 'nearRest', 'moreElites', 'fewerElites', 'need', 'tipping'].includes(id), l)
      if (/\{what\}/.test(l)) assert.equal(id, 'need', l)
      if (/\{other\}/.test(l)) assert.ok(IDS.asked.includes(id), l)
    }
  })
})

test('why: "if it weren\'t for" only where the model was asked; the user\'s choice is the user\'s', () => {
  every(({ key, lang, lines, at }) => {
    const id = key.replace(/(She|You)$/, '')
    if (!WHYS.includes(id)) return
    const what = lang === 'zh' ? /要不是|要是.*就|不然/ : /\b(if|were it not|otherwise)\b/i
    if (IDS.asked.includes(id)) assert.ok(lines.some((l) => what.test(l)), at)
    else for (const l of lines) assert.doesNotMatch(l, what, l)
    if (key === id && !NEVER_YOU.includes(id)) for (const l of lines) assert.doesNotMatch(l, lang === 'zh' ? /\{me\}|你|我/ : /\b(I|me|my|you|your)\b/i, l)
    if (key.endsWith('You')) for (const l of lines) assert.doesNotMatch(l, lang === 'zh' ? /\{me\}(会选|会出|要选)/ : /\bI('d| would) (play|choose|take)\b/, l)
  })
})

test('the lady: proud when it goes well, never beaten when it doesn\'t, and slang only now and then', () => {
  const { zh } = BANKS.ojousama
  const all = Object.values(zh).flat()
  assert.ok(all.filter((l) => l[0] === '↑').length >= 15)
  assert.ok(all.filter((l) => l[0] === '↓').length >= 15)
  const say = (key) => [zh[key], zh[key + 'She'], zh[key + 'You']].flat().join('\n')
  assert.match(say('gem'), /基米！/)
  assert.match(say('badHand'), /谁来都一样/)
  assert.ok(zh.sleep.every((l) => l.startsWith('好好睡')))
  const slang = all.filter((l) => /基米|谁来都一样|好好睡|启动|鬼抽|神抽|战损|白嫖|卡手|过牌|斩杀|三选零|过渡|卖血流|牌黑/.test(l)).length / all.length
  assert.ok(slang > 0.1 && slang < 0.35, `${Math.round(slang * 100)}% with slang`)
})

/** Her lines, with the clock in the test's hands. */
function book({ random = () => 0, character = { id: 'ojousama', me: '本小姐' } } = {}) {
  const clock = { now: 1e9 }
  const lines = new Lines({ now: () => clock.now, random })
  const say = (key, over = {}, wait = 0) => {
    clock.now += wait
    return lines.pick({ character, lang: 'zh', key, who: 'she', mood: null, vars: { card: null, other: null, foe: null, p: null }, ...over })
  }
  return { say }
}
const dice = () => { let n = 0; return () => (n = (n * 7 + 3) % 101) / 101 }

test('picking a line: none with a blank, and `plain` for a character it does not know', () => {
  const { say } = book({ random: dice() })
  for (let i = 0; i < 40; i++) assert.doesNotMatch(say('pick', {}, MIN), /[{}↑↓]|null|undefined/)
  assert.match(book({ character: { id: 'fox', me: '小狐' } }).say('start'), /./)
  const { say: whale } = book({ random: dice(), character: { id: 'whale', me: '本鱼' } })
  const all = Array.from({ length: 40 }, () => whale('pick', { who: 'you', vars: { card: '愤怒', other: '$&', p: '六成' } }, 10 * MIN))
  assert.ok(all.some((l) => l.includes('愤怒')))
  assert.ok(all.every((l) => !l.includes('{')))
})

test('no line again within six minutes; chatter not within twelve', () => {
  for (const [key, gap] of [['sleep', 6], ['won', 6], ['fight', 12]]) {
    const { say } = book({ random: dice() })
    const when = new Map()
    for (let i = 0; i < 200; i++) {
      const line = say(key, {}, 20 * SEC)
      if (!line) continue
      if (when.has(line)) assert.ok((i - when.get(line)) * 20 >= gap * 60, `${line} after ${(i - when.get(line)) * 20} s`)
      when.set(line, i)
    }
    assert.ok(when.size >= 4, key)
  }
})

test('proud lines only when it goes well, stubborn ones only when it does not', () => {
  const { zh } = BANKS.ojousama
  const heard = (mood) => { const { say } = book({ random: dice() }); return new Set(Array.from({ length: 300 }, () => say('badHand', { mood }, 13 * MIN))) }
  const tagged = (mark) => zh.badHandShe.filter((l) => l[0] === mark).map((l) => l.slice(1).replaceAll('{me}', '本小姐'))
  for (const [mood, yes, no] of [['up', '↑', '↓'], ['down', '↓', '↑']]) {
    const lines = heard(mood)
    assert.ok(tagged(yes).every((l) => lines.has(l)), mood)
    assert.ok(tagged(no).every((l) => !lines.has(l)), mood)
  }
  assert.ok([...tagged('↑'), ...tagged('↓')].every((l) => !heard(null).has(l)))
})

test('a rare moment without words of its own gets the ordinary ones; a face where there are none', () => {
  const { say } = book({ random: dice(), character: { id: 'fox', me: '小狐' } })
  assert.ok(BANKS.plain.zh.won.includes(say('otk')))
  assert.equal(say('knock'), '')
})

test('a catchphrase wears off when it comes too often', () => {
  const { say } = book({ random: dice() })
  const vars = { card: '愤怒', other: null, foe: null, p: null }
  let last = -Infinity
  let times = 0
  for (let i = 0; i < 60; i++) if (/基米/.test(say('gem', { vars }, 90 * SEC))) {
    assert.ok((i - last) * 90 >= 5 * 60)
    last = i
    times++
  }
  assert.ok(times >= 3)
})

test('how to take it, for the AI: by mood', () => {
  const spin = (id, lang, mood) => spinOf({ character: { id }, lang, mood })
  assert.match(spin('ojousama', 'zh', 'down'), /嘴硬/)
  assert.match(spin('ojousama', 'zh', 'up'), /得意/)
  assert.match(spin('ojousama', 'zh', null), /^尖塔黑话最多用一个/)
  assert.equal(spin('dragon', 'en', null), '')
  assert.equal(spin('fox', 'zh', 'up'), spin('plain', 'zh', 'up'))
})
