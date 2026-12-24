'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Reader, LIMITS } = require('../src/events')

let step = 0
/** A quiet decision: nothing to say about it unless a test changes something. */
const tick = ({ run = 'a-1', ...over } = {}) => {
  const left = run === 'a-1' ? '路线 左' : `路线 左 ${run}` // no two runs begin with the same choice
  return { game: 'sts2', run, step: ++step, at: step * 1000, kind: 'map', pwin: 0.5, options: [{ label: left, prob: 0.8 }, { label: '路线 右', prob: 0.2 }], chosen: left, agrees: true, ...over }
}
const card = (over) => tick({ kind: 'card', options: [{ label: '选牌 愤怒', prob: 0.7 }, { label: '跳过卡牌奖励', prob: 0.2 }], chosen: '选牌 愤怒', ...over })

/** What a run of win rates (or whole ticks) tells, one list of types per tick, the beginning left out. */
function read(ticks, reader = new Reader()) {
  return ticks.map((t) => reader.push(typeof t === 'object' && t ? t : tick({ pwin: t })).filter((e) => !['start', 'resume'].includes(e.type)))
}
const types = (ticks, reader) => read(ticks, reader).map((events) => events.map((e) => e.type).join())

test('start: the first time, and when the run changes', () => {
  const reader = new Reader()
  const starts = ['a-1', 'a-1', 'a-2', 'a-2'].map((run) => reader.push(tick({ run })).some((e) => e.type === 'start'))
  assert.deepEqual(starts, [true, false, true, false])
})

test('an ordinary decision is no event', () => assert.deepEqual(types([0.5, 0.5, 0.52]), ['', '', '']))

test('drop: once, from the best of late to now, and counted anew from there', () => {
  const [, , [drop], later] = read([0.62, 0.6, 0.51, 0.5])
  assert.deepEqual([drop.type, drop.from, drop.to], ['drop', 0.62, 0.51])
  assert.equal(drop.tick.pwin, 0.51)
  assert.deepEqual(later, [])
})

test('rise: the same upwards', () => {
  const [, , [rise], later] = read([0.42, 0.45, 0.52, 0.55])
  assert.deepEqual([rise.type, rise.from, rise.to], ['rise', 0.42, 0.52])
  assert.deepEqual(later, [])
})

test('exactly the limit counts, whatever the floating point makes of it', () => {
  assert.deepEqual(types([0.62, 0.52]), ['', 'drop'])
  assert.deepEqual(types([0.3, 0.4]), ['', 'rise'])
  assert.deepEqual(types([0.62, 0.53]), ['', ''])
})

test('a slow slide over more than the last 8 decisions is no drop', () => {
  assert.deepEqual(types([0.6, ...Array(8).fill(0.55), 0.49]).at(-1), '')
  assert.deepEqual(types([0.6, ...Array(7).fill(0.55), 0.49]).at(-1), 'drop')
})

test('danger: once under 0.20, and again only after 0.35', () => {
  const jumping = Array.from({ length: 10 }, (_, i) => (i % 2 ? 0.21 : 0.19))
  const count = (ticks) => types(ticks).filter((t) => t.includes('danger')).length
  assert.equal(count([0.25, ...jumping]), 1)
  assert.equal(count([0.25, 0.19, 0.34, 0.19]), 1)
  assert.equal(count([0.25, 0.19, 0.35, 0.19]), 2)
  assert.equal(count([0.25, 0.2]), 0)
})

test('sure: once a run over 0.90', () => {
  assert.deepEqual(types([0.88, 0.9, 0.91, 0.89, 0.92]), ['', '', 'sure', '', ''])
  const reader = new Reader()
  assert.deepEqual(types([tick({ pwin: 0.95 }), tick({ pwin: 0.95, run: 'a-2' })], reader), ['sure', 'sure'])
})

test('torn: two choices nearly as good, but not in a fight', () => {
  const near = [{ label: 'A', prob: 0.41 }, { label: 'B', prob: 0.38 }]
  assert.deepEqual(types([tick({ options: near })]), ['torn'])
  assert.deepEqual(types([tick({ options: near, kind: 'combat' })]), [''])
  assert.deepEqual(types([tick({ options: [{ label: 'A', prob: 0.46 }, { label: 'B', prob: 0.38 }] })]), [''])
  assert.deepEqual(types([tick({ options: near.slice(0, 1) }), tick({ options: [] })]), ['', ''])
})

test('pick: a card taken, told at the next decision; not a card in the shop, a reroll, or nobody knows what', () => {
  for (const chosen of ['选牌 愤怒', 'Take Anger', '卡包 1: 愤怒, 打击', 'Bundle 2: Anger, Strike']) {
    const [now, [pick]] = read([card({ chosen }), tick()])
    assert.deepEqual([now, pick.type, pick.tick.chosen], [[], 'pick', chosen])
  }
  for (const chosen of ['重新抽取', 'Reroll', null]) assert.deepEqual(types([card({ chosen }), tick()]), ['', ''], String(chosen))
  assert.deepEqual(types([tick({ kind: 'shop', chosen: '购买 愤怒 (75金)' })]), ['buy'])
})

test('skip: no card taken; skipping something else is not that', () => {
  for (const chosen of ['跳过卡牌奖励', '跳过', '跳过卡包', 'Skip card reward', 'Skip']) assert.deepEqual(types([card({ chosen })]), ['skip'], chosen)
  assert.deepEqual(types([tick({ kind: 'reward', chosen: '跳过遗物' })]), [''])
})

test('disagree: something else than what the model was fairly sure of', () => {
  const options = (prob) => [{ label: '路线 左', prob }, { label: '路线 右', prob: 0.1 }]
  assert.deepEqual(types([tick({ agrees: false, chosen: '路线 右', options: options(0.6) })]), ['disagree'])
  assert.deepEqual(types([tick({ agrees: false, chosen: '路线 右', options: options(0.59) })]), [''])
  assert.deepEqual(types([tick({ agrees: null, chosen: null, options: options(0.9) })]), [''])
  assert.deepEqual(types([tick({ agrees: false, options: [] })]), [''])
})

test('without win rates there are no events about them, and gaps between them do no harm', () => {
  assert.deepEqual(types(Array(20).fill(null)), Array(20).fill(''))
  assert.deepEqual(types([0.62, null, null, 0.5]), ['', '', '', 'drop'])
})

test('a new run is not compared with the last one', () => {
  const reader = new Reader()
  assert.deepEqual(types([0.8, 0.8], reader), ['', ''])
  assert.deepEqual(types([tick({ run: 'a-2', pwin: 0.5 }), tick({ run: 'a-2', pwin: 0.5 })], reader), ['', ''])
  const danger = new Reader()
  assert.deepEqual(types([tick({ pwin: 0.1 }), tick({ run: 'a-2', pwin: 0.15 })], danger), ['danger', 'danger'])
})

test('the limits can be given', () => {
  assert.deepEqual(types([0.62, 0.59], new Reader({ ...LIMITS, swing: 0.03 })), ['', 'drop'])
})

// ── What a commentator lives on ──

test('gem: a card the win rate goes up with', () => {
  assert.deepEqual(types([card({ pwin: 0.75 }), tick({ pwin: 0.756 })]), ['', 'gem'])
  assert.deepEqual(types([card({ pwin: 0.75 }), tick({ pwin: 0.755 })]), ['', 'pick'])
  assert.deepEqual(types([card({ pwin: null }), tick({ pwin: 0.9 })]), ['', 'pick'])
  assert.deepEqual(types([card(), tick({ run: 'a-2', pwin: 0.6 }), tick({ run: 'a-2', pwin: 0.6 })]), ['', '', ''], 'the run ended with it')
})

const fight = (chosen, pwin = 0.5) => tick({ kind: 'combat', chosen, pwin, options: [{ label: chosen, prob: 0.9 }] })

test('badHand, goodHand: only what a turn of the enemies and new cards changed', () => {
  assert.deepEqual(types([fight('结束回合', 0.5), fight('打出 防御', 0.47)]), ['', 'badHand'])
  assert.deepEqual(types([fight('End turn', 0.5), fight('Play Defend', 0.53)]), ['', 'goodHand'])
  assert.deepEqual(types([fight('结束回合', 0.5), fight('打出 防御', 0.475)]), ['', ''])
  assert.deepEqual(types([fight('打出 打击', 0.5), fight('打出 防御', 0.46)]), ['', ''])
})

test('combo: many cards in one turn, once a fight', () => {
  const turn = (n) => [...Array(n).fill('打出 打击 -> 小啃兽'), '结束回合']
  const told = (...cards) => types(cards.flat().map((c) => fight(c))).filter(Boolean)
  assert.deepEqual(told(turn(7), turn(7)), [])
  assert.deepEqual(told(turn(8), turn(12)), ['combo'])
})

test('won, rough: when a fight is over, by what it cost', () => {
  const reward = (pwin) => tick({ kind: 'reward', chosen: '领取 35 金币', pwin })
  assert.deepEqual(types([tick(), fight('打出 打击', 0.49), reward(0.5), reward(0.5)]), ['', '', 'won', ''])
  assert.deepEqual(types([tick(), fight('打出 打击', 0.49), reward(0.47)]), ['', '', 'rough'])
  assert.deepEqual(types([tick(), fight('打出 生存者'), tick({ kind: 'other', chosen: '弃掉 打击' }), fight('结束回合')]), ['', '', '', ''], 'choosing cards in the middle of it is not the end')
})

test('a campfire: sleep, or smith once it is known what', () => {
  const rest = (chosen) => tick({ kind: 'rest', chosen })
  const other = (chosen) => tick({ kind: 'other', chosen })
  assert.deepEqual(types([rest('休息'), rest('离开火堆'), rest('Rest')]), ['sleep', '', 'sleep'])
  assert.deepEqual(types([rest('锻造 (升级)'), other('升级 哇 触碰'), other('确认选择')]), ['', 'smith', ''])
  assert.deepEqual(types([rest('Smith'), other('Upgrade Strike')]), ['', 'smith'])
  assert.deepEqual(types([other('升级 打击')]), [''], 'an event may do that too')
})

test('the way and the shop: elite, boss, relic, potion, buy, remove', () => {
  for (const [kind, chosen, type] of [
    ['map', '路线 唯一 · 精英（第7行）', 'elite'], ['map', 'Go left · Elite (row 7)', 'elite'], ['map', '路线 唯一 · Boss（第16行）', 'boss'], ['map', '路线 左 · 普通怪（第5行）', ''],
    ['treasure', '拿取 开心小花', 'relic'], ['treasure', 'Take Happy Flower', 'relic'], ['treasure', '打开宝箱', ''], ['reward', '领取 遗物 锚', 'relic'], ['reward', 'Take relic Anchor', 'relic'], ['reward', '领取 35 金币', ''], ['reward', 'Take 35 gold', ''],
    ['combat', '喝下 异蛇之油 -> 自己', 'potion'], ['combat', 'Use Fire Potion -> Nibbit', 'potion'], ['combat', '丢弃 异蛇之油', ''],
    ['shop', '购买 愤怒 (75金)', 'buy'], ['shop', '购买 愤怒 (149金)', 'buy'], ['shop', '购买 锚 (150金)', 'splurge'], ['shop', 'Buy Anchor (222g)', 'splurge'], ['shop', '购买 移除卡牌服务 (175金)', ''], ['shop', 'Buy card removal (75g)', ''], ['shop', '离开商店', ''],
    ['other', '移除 打击', 'remove'], ['other', 'Remove Strike', 'remove'],
  ]) assert.deepEqual(types([tick({ kind, chosen })]), [type], chosen)
})

test('start: how the run before looked in the end', () => {
  const after = (pwin) => { const reader = new Reader(); reader.push(tick({ pwin })); return reader.push(tick({ run: 'a-2' }))[0].after }
  assert.deepEqual([0.05, 0.5, 0.95, null].map(after), ['lost', null, 'won', null])
  assert.equal(new Reader().push(tick())[0].after, null)
})

test('a real minute of The Fool, 49 decisions', () => {
  const { parse } = require('../src/sts2')
  const lines = require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures', 'sts2-real.jsonl'), 'utf8').trim().split('\n')
  const reader = new Reader()
  const told = lines.flatMap((l) => reader.push(parse(JSON.parse(l)))).map((e) => [e.type, e.tick.chosen])
  assert.equal(lines.length, 49)
  assert.deepEqual(told.map(([type]) => type), ['resume', 'won', 'pick', 'won', 'gem', 'smith', 'elite', 'rival'])
  assert.deepEqual([told[2][1], told[4][1], told[5][1]], ['选牌 叽 长鞭', '选牌 哇 触碰', '升级 哇 触碰'])
})

// ── What the audience shouts about ──

test('a run loaded again is no new run: neither in the middle of a fight, nor at the choice just made', () => {
  const reader = new Reader()
  const begin = (over) => reader.push(tick(over)).map((e) => e.type)
  assert.deepEqual(begin({ kind: 'event', chosen: '选项 1: 祝福', options: [{ label: '选项 1: 祝福', prob: 0.9 }] }), ['start'])
  assert.deepEqual(begin({ run: 'a-2', kind: 'combat', chosen: '结束回合' }), ['reload'])
  begin({ run: 'a-2', kind: 'event', chosen: '选项 1: 祈祷', options: [{ label: '选项 1: 祈祷', prob: 0.5 }, { label: '选项 2: 离开', prob: 0.4 }] })
  assert.deepEqual(begin({ run: 'a-3', kind: 'event', chosen: '选项 2: 离开', options: [{ label: '选项 2: 离开', prob: 0.5 }, { label: '选项 1: 祈祷', prob: 0.4 }] }), ['reload'], 'the same choice, thought over')
  assert.deepEqual(begin({ run: 'a-4', kind: 'event', chosen: '选项 1: 新的祝福', options: [{ label: '选项 1: 新的祝福', prob: 0.9 }] }), ['start'])
  assert.deepEqual(begin({ run: 'b-1', kind: 'combat', chosen: '结束回合' }), ['resume'], 'saved yesterday')
  assert.deepEqual(begin({ run: 'c-1', kind: 'map', chosen: '路线 左 · 商店（第9行）' }), ['resume'])
  assert.deepEqual(begin({ run: 'd-1', kind: 'map', chosen: '路线 左 · 普通怪（第2行）' }), ['start'])
})

test('after loading again the run goes on: the win rates, the cards, the big fight ahead', () => {
  const reader = new Reader()
  const told = types([
    tick({ pwin: 0.6 }), tick({ chosen: '路线 左 · 精英（第7行）' , pwin: 0.6 }), fight('打出 打击 -> 地精首领', 0.6),
    tick({ run: 'a-2', kind: 'combat', chosen: '打出 打击 -> 地精首领', pwin: 0.6 }), tick({ run: 'a-2', kind: 'reward', chosen: '领取 35 金币', pwin: 0.49 }),
  ], reader)
  assert.deepEqual(told, ['', 'elite', 'rival', 'reload,rival', 'drop,rough'])
})

/** A whole fight: against whom, in how many turns, and what the win rate is afterwards. */
const against = (foe, { turns = 2, pwin = 0.5 } = {}) => [...Array(turns).fill([fight(`打出 打击 -> ${foe}`), fight('结束回合')]).flat(), fight(`打出 打击 -> ${foe}`), tick({ kind: 'reward', chosen: '领取 35 金币', pwin })]
const told = (...ticks) => types(ticks.flat(), new Reader()).filter(Boolean)

test('again: an enemy beaten before in this run; not the same one hit twice', () => {
  assert.deepEqual(told(tick(), against('小啃兽'), against('树叶史莱姆（中） #1'), against('树叶史莱姆（小） #2')), ['won', 'won', 'again', 'won'])
})

test('elites and bosses: who it is, and that it is down; the third elite of an act', () => {
  const way = (what, row) => tick({ chosen: `路线 左 · ${what}（第${row}行）` })
  assert.deepEqual(told(way('精英', 6), against('异鸟')), ['elite', 'rival', 'felled'])
  assert.deepEqual(told(way('Boss', 16), against('女王', { pwin: 0.4 })), ['boss', 'rival', 'drop,rough'], 'dearly bought is dearly bought')
  assert.deepEqual(told(way('精英', 6), way('精英', 8), way('精英', 11), way('精英', 13)), ['elite', 'elite', 'hunter', 'elite'])
  assert.deepEqual(told(way('精英', 11), way('精英', 13), way('精英', 6)), ['elite', 'elite', 'elite'], 'a new act')
})

test('otk: over in the first turn; not when we came in the middle of it', () => {
  assert.deepEqual(told(tick(), against('小啃兽', { turns: 0 })), ['otk'])
  assert.deepEqual(told(against('小啃兽', { turns: 0 })), ['won'])
})

test('streak: five fights in a row that cost nothing, then every second; bled: the first that does', () => {
  const easy = (n) => Array(n).fill(0).flatMap((_, i) => against(`怪${step}${i}`))
  assert.deepEqual(told(tick(), easy(8)), ['won', 'won', 'won', 'won', 'streak', 'won', 'streak', 'won'])
  assert.deepEqual(told(tick(), easy(3), against('甲', { pwin: 0.46 }), against('乙', { pwin: 0.42 })), ['won', 'won', 'won', 'bled', 'rough'])
})

test('thirsty: the second potion in a fight, once', () => {
  const drink = fight('喝下 火焰药水 -> 小啃兽')
  assert.deepEqual(told(drink, drink, drink), ['potion', 'thirsty', 'potion'])
})

test('diligent: the third campfire in a row for smithing; sleep breaks the row', () => {
  const smith = () => [tick({ kind: 'rest', chosen: '锻造 (升级)' }), tick({ kind: 'other', chosen: '升级 打击' })]
  assert.deepEqual(told(smith(), smith(), smith(), smith()), ['smith', 'smith', 'diligent', 'smith'])
  assert.deepEqual(told(smith(), smith(), tick({ kind: 'rest', chosen: '休息' }), smith()), ['smith', 'smith', 'sleep', 'smith'])
})

const offer = (chosen, ...cards) => tick({ kind: 'card', chosen, options: [...cards.map((c) => `选牌 ${c}`), '跳过卡牌奖励'].map((label, i) => ({ label, prob: [0.6, 0.2, 0.1, 0.1][i] })) })

test('twin: a card that is in the deck already, upgraded or not', () => {
  assert.deepEqual(told(offer('选牌 愤怒', '愤怒'), offer('选牌 愤怒+', '愤怒+'), tick()), ['pick', 'twin'])
})

test('knock: a card offered three times and never taken', () => {
  const reader = new Reader()
  const [, , [skip, knock]] = read([offer('跳过卡牌奖励', '愤怒'), offer('选牌 铁斩波', '铁斩波', '愤怒+'), offer('跳过卡牌奖励', '愤怒')], reader).map((events) => events.filter((e) => e.type !== 'pick'))
  assert.deepEqual([skip.type, knock.type, knock.card], ['skip', 'knock', '愤怒'])
  assert.deepEqual(types([offer('跳过卡牌奖励', '愤怒')], reader), ['skip'], 'once is enough')
  assert.deepEqual(told(offer('跳过卡牌奖励', '愤怒'), offer('跳过卡牌奖励', '愤怒'), offer('选牌 愤怒', '愤怒'), offer('跳过卡牌奖励', '愤怒')), ['skip', 'skip', 'pick,skip'], 'taken: no longer at the door')
})

test('fat: eighteen cards more in the deck, and again after six', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => offer(`选牌 牌${i}`, `牌${i}`))
  const at = (list) => types([...list, tick()]).flatMap((t, i) => (t.includes('fat') ? [i] : []))
  assert.deepEqual(at(many(26)), [18, 24])
  const [first, ...rest] = many(19)
  assert.deepEqual(at([first, tick({ kind: 'other', chosen: '移除 打击' }), ...rest]), [20], 'one less')
})
