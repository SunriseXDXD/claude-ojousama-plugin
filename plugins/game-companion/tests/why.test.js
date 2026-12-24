'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parse, change } = require('../src/frame')
const { Names } = require('../src/names')
const { reasons } = require('../src/why')

const FIXTURES = path.join(__dirname, 'fixtures')
const names = new Names({ dataDir: path.join(os.tmpdir(), 'never written'), vocabDir: path.join(FIXTURES, 'vocab'), lang: 'zh' })
const VULNERABLE = names.number('power', 'VULNERABLE_POWER')
const made = (name) => parse(fs.readFileSync(path.join(FIXTURES, 'frames', name + '.bin')))
const RUN = path.join(FIXTURES, 'real-run', 'frames', '955b6852-1')
const real = (() => {
  const all = new Map()
  for (const name of fs.readdirSync(RUN).sort().reverse()) { const frame = parse(fs.readFileSync(path.join(RUN, name))); if (!/-Map/.test(name) || frame.step !== 93) all.set(frame.step, frame) } // the first of a step
  return (step) => all.get(step)
})()

const CARD = { strike: 599, defend: 170, arrow: 25, symphony: 699, barbs: 108, songPath: 566, touch: 700, burn: 86 }
const why = (before, row, over = {}) => reasons({ before, after: null, row, skipped: false, facts: (id) => names.facts(id), vulnerable: VULNERABLE, ...over })
const ids = (...args) => why(...args).map((r) => r.id)
const rowOf = (frame, card, pos) => frame.options.findIndex((o) => o.card && o.card.id === card && (pos === undefined || o.foe.pos === pos))
/** What comes after: the next step, with something changed. */
const next = (frame, fn = () => {}) => { const after = change(frame, fn); after.step = frame.step + 1; return after }
/** The next step, and the fight is over. */
const over = (frame) => ({ ...made('map'), step: frame.step + 1 })

// ── In a fight ──

test('mustBlock: a block card, when ending the turn now would be the end', () => {
  const low = made('low-0')
  const [first] = why(low, rowOf(low, CARD.defend))
  assert.deepEqual(first, { id: 'mustBlock', sure: 'counted', worth: 3, n: { n: 16, m: 14 }, card: CARD.defend, foe: null })
  assert.ok(!ids(made('healthy'), rowOf(made('healthy'), CARD.defend)).includes('mustBlock'), 'plenty of health')
  assert.ok(!ids(low, rowOf(low, CARD.strike)).some((id) => id === 'mustBlock' || id === 'block'), 'an attack is no way to block')
  assert.equal(why(real(416), 5)[0].id, 'mustBlock')
})

test('doomed: nothing in her hand is enough', () => {
  const [first] = why(real(414), 3)
  assert.equal(first.id, 'doomed')
  assert.deepEqual(first.n, { n: real(414).turn.lossMin, m: 4 })
  assert.ok(!ids(real(416), 5).includes('doomed'))
})

test('kill: the one that was about to hit is gone', () => {
  const frame = made('kill-1')
  const row = rowOf(frame, CARD.strike)
  const [first] = why(frame, row, { after: over(frame) })
  assert.deepEqual(first, { id: 'kill', sure: 'counted', worth: 3, n: { n: 16, m: null }, card: CARD.strike, foe: frame.foes[0].id })
  assert.ok(!ids(frame, row, { after: next(frame) }).includes('kill'), 'it is still there')
  assert.ok(!ids(frame, 0, { after: over(frame) }).includes('kill'), 'ending the turn kills nobody')
  // Really happened: the middle one of three, about to hit for 16.
  const middle = why(real(227), 4, { after: real(228) })[0]
  assert.deepEqual([middle.id, middle.n.n], ['kill', 16])
})

test('kill: they are counted anew when one is gone, and it is still the right one', () => {
  // The first one falls, and the one behind it, which is going to hit harder, takes its number.
  const pair = change(real(226), (put) => { put('foes', 0, 3, 7); put('foes', 1, 3, 16) })
  const [a, b] = pair.foes
  const row = pair.options.findIndex((o) => o.verb === 'play')
  const after = next(pair, (put) => { put('creatures', a.row, 8, 0); put('creatures', b.row, 2, a.pos) })
  assert.deepEqual([a.incoming, b.incoming], [7, 16])
  assert.deepEqual(why(pair, row, { after }).filter((r) => r.id === 'kill').map((r) => r.n.n), [7])
  // Somebody else in its place: a second life, or a friend that was called. Nobody can say who is gone.
  const frame = made('kill-1')
  const again = next(frame, (put) => { put('creatures', frame.foes[0].row, 5, 212); put('creatures', frame.foes[0].row, 4, 188) })
  assert.ok(!ids(frame, rowOf(frame, CARD.strike), { after: again }).includes('kill'))
})

test('kill: of two alike it is not said which', () => {
  const two = change(real(226), (put) => { for (const f of real(226).foes) { put('creatures', f.row, 3, real(226).foes[0].id); put('creatures', f.row, 4, 12); put('creatures', f.row, 5, 48) } })
  const one = change(two, (put) => { put('creatures', two.foes[0].row, 8, 0); put('creatures', two.foes[1].row, 2, two.foes[0].pos) })
  one.step = two.step + 1
  assert.ok(!ids(two, two.options.findIndex((o) => o.verb === 'play'), { after: one }).includes('kill'))
})

test('kill: only one that was going to hit counts, and only when that is known', () => {
  const free = made('free')
  assert.ok(!ids(free, rowOf(free, CARD.strike), { after: over(free) }).includes('kill'))
  const hidden = change(made('kill-1'), (put) => { put('turn', 0, 10, 4); put('foes', 0, 3, 0) })
  assert.ok(!ids(hidden, rowOf(hidden, CARD.strike), { after: over(hidden) }).includes('kill'))
})

test('trade: hitting, although it means that nothing can be blocked any more', () => {
  const frame = made('low-1')
  const healthy = change(frame, (put) => { put('me', 0, 5, 60); put('turn', 0, 1, 60); put('turn', 0, 10, 0) })
  const [trade] = why(healthy, rowOf(healthy, CARD.arrow)) // it takes all the energy there is
  assert.deepEqual([trade.id, trade.worth, trade.n], ['trade', 3, { n: 11, m: 60 }])
  assert.ok(!ids(healthy, rowOf(healthy, CARD.strike)).includes('trade'), 'there is energy left for blocking')
  assert.ok(!ids(healthy, rowOf(healthy, CARD.defend)).includes('trade'))
  const dying = change(frame, (put) => put('turn', 0, 10, 1))
  assert.ok(!ids(dying, rowOf(dying, CARD.arrow)).includes('trade'), 'dying is no trade')
  assert.ok(!ids(healthy, rowOf(healthy, CARD.arrow), { after: next(healthy, (put) => { put('turn', 0, 10, 1); healthy.hand.forEach((c) => put('cards', c.row, 18, 0)) }) }).includes('trade'), 'nor is it when that comes after it')
  const still = next(healthy) // the card gave energy back: she can block after all
  assert.ok(!ids(healthy, rowOf(healthy, CARD.arrow), { after: still }).includes('trade'))
  assert.ok(!ids(healthy, rowOf(healthy, CARD.arrow), { after: over(healthy) }).includes('trade'), 'killing is better than a trade')
  const free = made('free')
  assert.ok(!ids(free, rowOf(free, CARD.arrow)).includes('trade'))
})

test('trade: a scratch is no blood', () => {
  const frame = made('low-1')
  const scratch = change(frame, (put) => { put('me', 0, 5, 60); put('turn', 0, 1, 60); put('turn', 0, 7, 2); put('turn', 0, 10, 0) })
  assert.ok(!scratch.options.some((_, row) => ids(scratch, row).includes('trade')))
})

test('focus: not when the block is enough already', () => {
  const frame = real(227)
  const row = frame.options.findIndex((o) => o.verb === 'play' && o.foe && o.foe.incoming === 16 && names.facts(o.card.id)?.type === 'Attack')
  assert.ok(ids(frame, row).includes('focus'))
  assert.ok(!ids(change(frame, (put) => put('turn', 0, 7, 0)), row).includes('focus'))
})

test('focus: the one that hits hardest, twice as hard as the next', () => {
  const two = made('two')
  const focus = why(two, rowOf(two, CARD.strike, two.foes[0].pos)).find((r) => r.id === 'focus')
  assert.deepEqual([focus.worth, focus.n, focus.foe], [2, { n: 14, m: 4 }, two.foes[0].id])
  assert.ok(!ids(two, rowOf(two, CARD.strike, two.foes[1].pos)).includes('focus'), 'the weaker one')
  const even = change(two, (put) => put('foes', 1, 3, 8))
  assert.ok(!ids(even, rowOf(even, CARD.strike, 0)).includes('focus'), 'not twice as hard')
  const alone = change(two, (put) => put('foes', 1, 3, 0))
  assert.deepEqual(why(alone, rowOf(alone, CARD.strike, two.foes[0].pos)).find((r) => r.id === 'focus').n, { n: 14, m: null })
  assert.ok(!ids(made('low-0'), 1).includes('focus'), 'there is only one')
})

test('block: a block card, when it would hurt', () => {
  const healthy = made('healthy')
  const [block] = why(healthy, rowOf(healthy, CARD.defend))
  assert.deepEqual([block.id, block.worth, block.n], ['block', 2, { n: 16, m: 70 }])
  const little = (hp, loss) => change(healthy, (put) => { put('me', 0, 5, hp); put('turn', 0, 1, hp); put('turn', 0, 7, loss) })
  assert.ok(!ids(little(70, 7), rowOf(healthy, CARD.defend)).includes('block'), 'a scratch')
  assert.ok(ids(little(30, 6), rowOf(healthy, CARD.defend)).includes('block'), 'a fifth of what is left')
  const free = made('free')
  assert.ok(!ids(free, rowOf(free, CARD.defend)).includes('block'))
})

test('setup: vulnerable first, and then there is something to hit it with', () => {
  const before = real(169)
  const after = real(170)
  const had = (f) => f.foes[0].powers.find((p) => p.id === VULNERABLE)?.amount || 0
  assert.ok(had(after) > had(before), 'the recording has it')
  const reason = why(before, 4, { after }).find((r) => r.id === 'setup')
  const canHit = after.hand.some((c) => c.playable && names.facts(c.id).type === 'Attack')
  assert.equal(!!reason, canHit)
  const armed = why(real(222), 4, { after: real(223) }).find((r) => r.id === 'setup')
  assert.deepEqual([armed.worth, armed.foe], [2, real(222).options[4].foe.id])
  assert.ok(!ids(real(222), 4, { after: next(real(222)) }).includes('setup'), 'nothing got vulnerable')
  assert.ok(!ids(real(222), 4, { after: real(223), vulnerable: null }).includes('setup'), 'nobody knows what vulnerable is')
})

test('draw: two cards or more, and energy left to play them', () => {
  const frame = made('healthy')
  const row = rowOf(frame, CARD.defend)
  const drew = (n, energy) => ids(frame, row, { after: next(frame, (put) => { put('me', 0, 28, frame.me.drawn + n); put('me', 0, 10, energy) }) })
  assert.ok(drew(2, 1).includes('draw'))
  assert.ok(!drew(1, 1).includes('draw'))
  assert.ok(!drew(2, 0).includes('draw'))
  assert.ok(!ids(frame, 0, { after: next(frame, (put) => put('me', 0, 28, frame.me.drawn + 5)) }).includes('draw'), 'the cards of a new turn')
})

test('scale: a power, early in the fight', () => {
  const early = change(made('healthy'), (put) => put('cards', made('healthy').options[2].card.row, 4, CARD.songPath))
  assert.ok(ids(early, 2).includes('scale'))
  assert.ok(!ids({ ...early, round: 4 }, 2).includes('scale'))
  assert.ok(!ids(made('healthy'), 2).includes('scale'))
})

test('free: nobody is going to hit, so she does', () => {
  const free = made('free')
  assert.ok(ids(free, rowOf(free, CARD.strike)).includes('free'))
  assert.ok(!ids(free, rowOf(free, CARD.defend)).includes('free'))
  assert.ok(!ids(made('healthy'), rowOf(made('healthy'), CARD.strike)).includes('free'))
})

test('leftover: the turn is over with energy left, because no card can be played', () => {
  const end = made('end')
  assert.ok(!ids(end, 0).includes('leftover'), 'there are cards')
  const stuck = change(end, (put) => end.hand.forEach((c) => put('cards', c.row, 18, 0)))
  assert.deepEqual(why(stuck, 0).find((r) => r.id === 'leftover').n, { n: end.me.energy, m: null })
  const spent = change(stuck, (put) => put('me', 0, 10, 0))
  assert.ok(!ids(spent, 0).includes('leftover'))
})

test('an enemy nobody can read: nothing that needs to know what it does', () => {
  for (const [name, card] of [['two', CARD.strike], ['healthy', CARD.defend], ['healthy', CARD.arrow], ['free', CARD.strike], ['low-1', CARD.arrow]]) {
    const hidden = change(made(name), (put) => put('turn', 0, 10, 4))
    const found = ids(hidden, rowOf(hidden, card))
    for (const id of ['free', 'trade', 'block', 'focus']) assert.ok(!found.includes(id), `${name}: ${id}`)
  }
})

test('without the step after, or with one missing in between, nothing that needs it', () => {
  const frame = real(227)
  const late = { ...real(228), step: 229 }
  for (const after of [null, late]) assert.ok(!ids(frame, 4, { after }).some((id) => ['kill', 'setup', 'draw'].includes(id)))
  assert.ok(ids(real(416), 5, { after: null }).includes('mustBlock'))
})

// ── Outside ──

/** The handmade map with other numbers: [rest, shop, elitesToBoss] of the left and the right way. */
const fork = (left, right, gold = 100) => change(made('map'), (put) => {
  const frame = made('map')
  put('me', 0, 8, gold)
  ;[left, right].forEach(([rest, shop, elites], i) => {
    const at = frame.routes.findIndex((r) => r.node === frame.options[i].node.row)
    put('routes', at, 2, rest)
    put('routes', at, 3, shop)
    put('routes', at, 6, elites)
  })
})

test('nearRest, nearShop: at least two steps nearer than any other way', () => {
  assert.deepEqual(why(fork([1, -1, 0], [3, -1, 0]), 0).map((r) => [r.id, r.worth, r.n]), [['nearRest', 2, { n: 1, m: 3 }]])
  assert.deepEqual(ids(fork([1, -1, 0], [2, -1, 0]), 0), [])
  assert.deepEqual(ids(fork([1, -1, 0], [3, -1, 0]), 1), [])
  assert.deepEqual(why(fork([0, -1, 0], [-1, -1, 0]), 0)[0].n, { n: null, m: null }, 'it is one; the other way has none')
  assert.deepEqual(ids(fork([-1, -1, 0], [-1, -1, 0]), 0), [])
  assert.deepEqual(ids(fork([2, 1, 0], [2, 4, 0], 150), 0), ['nearShop'])
  assert.deepEqual(ids(fork([2, 1, 0], [2, 4, 0], 149), 0), [], 'nothing to spend')
})

test('moreElites, fewerElites: how many there are at least, up to the boss', () => {
  assert.deepEqual(why(fork([2, -1, 2], [2, -1, 1]), 0).map((r) => [r.id, r.n]), [['moreElites', { n: 2, m: 1 }]])
  assert.deepEqual(why(fork([2, -1, 2], [2, -1, 1]), 1).map((r) => [r.id, r.n]), [['fewerElites', { n: 1, m: 2 }]])
  assert.deepEqual(why(fork([2, -1, 1], [2, -1, 0]), 1).map((r) => r.n), [{ n: null, m: 1 }])
  assert.deepEqual(ids(fork([2, -1, 1], [2, -1, 1]), 1), [])
})

test('the real forks: to the fire at 33 health, to the elite at 44', () => {
  assert.deepEqual(ids(real(160), 2), ['nearRest', 'fewerElites'])
  assert.deepEqual(ids(real(221), 3), ['moreElites'])
  assert.deepEqual(ids(real(163), 2), [], 'one way only')
  assert.deepEqual(ids(real(160), 1), [], 'throwing a potion away is not going anywhere')
})

/** The cards that were offered at step 185, with another deck: [[card, how many], …]. */
const offer = (...deck) => change(real(185), (put) => {
  real(185).deck.forEach((c, i) => {
    put('cards', c.row, 4, deck[i] ? deck[i][0] : CARD.burn)
    put('cards', c.row, 3, deck[i] ? deck[i][1] : 0)
  })
  put('me', 0, 18, deck.reduce((sum, [, n]) => sum + n, 0))
})

test('need: the deck has few of this kind', () => {
  const row = 1 // a card that gives block
  assert.deepEqual(why(offer([CARD.strike, 9], [CARD.defend, 1]), row).map((r) => [r.id, r.n]), [['need', { n: 1, m: 10 }]])
  assert.deepEqual(ids(offer([CARD.strike, 7], [CARD.defend, 3]), row), [])
  assert.deepEqual(why(offer([CARD.strike, 10]), row)[0].n, { n: null, m: 10 })
})

test('thick: no card, the deck is big enough', () => {
  const deck = [[CARD.strike, 15], [CARD.defend, 10]]
  assert.deepEqual(why(offer(...deck), 0, { skipped: true }).map((r) => [r.id, r.worth, r.n]), [['thick', 2, { n: 25, m: null }]])
  assert.deepEqual(ids(offer([CARD.strike, 24]), 0, { skipped: true }), [])
  assert.deepEqual(ids(offer(...deck), 0), [], 'another button')
})

test('twinCard: the deck has one already', () => {
  const card = real(185).options[1].card.id
  assert.deepEqual(why(offer([CARD.defend, 9], [card, 1]), 1).map((r) => [r.id, r.n]), [['twinCard', { n: 1, m: null }]])
})

// ── All of it ──

test('nothing chosen, nothing known: no reasons, no errors', () => {
  const frame = made('low-0')
  for (const row of [null, -1, 99]) assert.deepEqual(why(frame, row), [])
  assert.deepEqual(why(null, 0), [])
  assert.deepEqual(why(frame, 0, { facts: () => null }), [])
  assert.ok(!ids(frame, 2, { facts: () => null }).includes('mustBlock'))
})

test('the most telling one first', () => {
  const two = change(made('two'), (put) => put('turn', 0, 10, 2))
  const found = why(two, rowOf(two, CARD.strike, two.foes[0].pos), { after: next(two, (put) => put('creatures', two.foes[0].row, 8, 0)) })
  assert.deepEqual(found.map((r) => r.id).slice(0, 3), ['doomed', 'kill', 'focus'])
  assert.ok(found.every((r, i) => !i || found[i - 1].worth >= r.worth))
  assert.ok(!found.some((r) => r.id === 'trade'))
})
