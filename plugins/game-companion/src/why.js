'use strict'

// Why a choice may have been a good one, as far as it can be counted from the table. This doesn't say what the model
// thought: only what is true about the moment.

// The most telling first; with the same worth, the first one wins.
const WORTH = {
  mustBlock: 3, doomed: 3, kill: 3, trade: 3, focus: 2, block: 2, setup: 2, draw: 1, scale: 1, free: 1, leftover: 1,
  nearRest: 2, nearShop: 2, moreElites: 2, fewerElites: 2, need: 2, thick: 2, twinCard: 1,
}
const ORDER = Object.keys(WORTH)

const LIMITS = {
  hurt: 8, // so much health lost in a turn is worth blocking …
  share: 0.2, // … or this part of what is left
  harder: 2, // focus: so many times as hard as the next one
  drawn: 2, // cards
  early: 3, // turns
  nearer: 2, // steps on the map
  gold: 150, // worth a visit to the shop
  few: 0.2, // need: so small a part of the deck
  deck: 25, // cards: thick
}

const sum = (list) => list.reduce((all, n) => all + n, 0)
const hurts = ({ lossNow, hp }) => lossNow > 0 && (lossNow >= LIMITS.hurt || lossNow >= hp * LIMITS.share)

/**
 * Which enemy is which a step later: they are counted anew when one is gone, but keep their order.
 * → a function: enemy → what it is now, null when it is gone, undefined when that can't be told.
 */
function follow(foes, later) {
  const ways = []
  const go = (i, j, way) => {
    if (i === foes.length) return void (j === later.length && ways.push(way))
    const [foe, now] = [foes[i], later[j]]
    if (now && now.id === foe.id && now.maxHp === foe.maxHp && now.hp <= foe.hp) go(i + 1, j + 1, [...way, now])
    go(i + 1, j, [...way, null])
  }
  if (foes.length <= 8) go(0, 0, [])
  return (foe) => {
    const [first, ...others] = ways.map((way) => way[foes.indexOf(foe)])
    return others.every((now) => now === first) ? first : undefined
  }
}

/**
 * before: the table when the choice was made; after: the one of the next step, null when there is none; row: what was chosen;
 * skipped: it was "no card"; facts(id): what a card is (names.js); vulnerable: the number of that power, null when unknown.
 * → [{ id, sure: 'counted', worth, n: { n, m }, card, foe, what? }]. n and m are the numbers for a line, null when there is nothing to tell.
 */
function reasons({ before, after, row, skipped = false, facts, vulnerable = null }) {
  const option = before && before.options[row]
  if (!option) return []
  const next = after && after.step === before.step + 1 ? after : null
  const found = new Map()
  const add = (id, n = null, m = null, more = {}) => found.set(id, {
    id, sure: 'counted', worth: WORTH[id], n: { n: n || null, m: m || null }, card: option.card ? option.card.id : null, foe: option.foe ? option.foe.id : null, ...more,
  })
  if (before.fighting && before.turn) fight({ before, next, option, facts, vulnerable, add })
  else if (option.verb === 'go') way(before, option, add)
  else if (before.kind === 'card' || before.kind === 'shop') deck({ before, option, skipped, facts, add })
  return [...found.values()].sort((a, b) => b.worth - a.worth || ORDER.indexOf(a.id) - ORDER.indexOf(b.id))
}

function fight({ before, next, option, facts, vulnerable, add }) {
  const { turn, me, hand, foes } = before
  const { verb, card, foe } = option
  const fact = (verb === 'play' && card && facts(card.id)) || {}
  const attack = fact.type === 'Attack'
  const acted = verb === 'play' || verb === 'drink'
  const isBlock = (c) => (facts(c.id) || {}).block

  if (fact.block && turn.diesNow) add('mustBlock', turn.incoming, turn.hp)
  if (turn.diesAnyway) add('doomed', turn.lossMin, turn.hp)

  const now = next && follow(foes, next.fighting ? next.foes : [])
  const gone = acted && next ? foes.filter((f) => f.incoming >= 1 && now(f) === null) : []
  const [worst] = gone.sort((a, b) => b.incoming - a.incoming)
  if (worst) add('kill', worst.incoming, null, { foe: worst.id })

  if (attack && !fact.block && !worst && !turn.unknown && !turn.diesNow) {
    // Only when it really costs the block: often she hits first and blocks with what is left.
    const left = card.cost < 0 ? 0 : me.energy - card.cost
    const could = hand.some((c) => c.row !== card.row && c.playable && isBlock(c))
    const can = next ? next.hand.some((c) => c.playable && isBlock(c)) : hand.some((c) => c.row !== card.row && c.playable && isBlock(c) && c.cost <= left)
    const then = !next ? turn : next.fighting && next.turn && !next.turn.unknown && !next.turn.diesNow ? next.turn : null
    if (could && !can && then && hurts(then)) add('trade', then.lossNow, turn.hp)
  }
  if (attack && foe && foes.length > 1 && !turn.unknown && turn.lossNow > 0 && foe.incoming >= 1) {
    const second = Math.max(...foes.filter((f) => f !== foe).map((f) => f.incoming))
    if (foe.incoming >= LIMITS.harder * second) add('focus', foe.incoming, second)
  }
  if (fact.block && !turn.diesNow && !turn.unknown && hurts(turn)) add('block', turn.lossNow, turn.hp)

  if (acted && foe && vulnerable !== null && next && next.fighting) {
    const amount = (f) => sum(f.powers.filter((p) => p.id === vulnerable).map((p) => p.amount))
    const then = now(foe)
    if (then && amount(then) > amount(foe) && next.hand.some((c) => c.playable && (facts(c.id) || {}).type === 'Attack')) add('setup')
  }
  if (acted && next && next.fighting && next.round === before.round && next.me.energy > 0 && next.me.drawn - me.drawn >= LIMITS.drawn) add('draw', next.me.drawn - me.drawn)
  if (fact.type === 'Power' && before.round <= LIMITS.early) add('scale')
  if ((attack || fact.type === 'Power') && foes.length && !turn.unknown && foes.every((f) => f.incoming === 0)) add('free')
  if (verb === 'end' && me.energy > 0 && !hand.some((c) => c.playable)) add('leftover', me.energy)
}

/** Which way on the map: against every other one that is open. */
function way(before, option, add) {
  const routeOf = (o) => o.node && before.routes.find((r) => r.node === o.node.row)
  const mine = routeOf(option)
  const others = before.options.filter((o) => o.verb === 'go' && o !== option).map(routeOf)
  if (!mine || !others.length || !others.every(Boolean)) return
  const near = (id, key) => {
    const steps = others.map((r) => r[key]).filter((n) => n >= 0) // -1: that way has none
    if (mine[key] >= 0 && steps.every((n) => n - mine[key] >= LIMITS.nearer)) add(id, mine[key], steps.length ? Math.min(...steps) : null)
  }
  near('nearRest', 'rest')
  if (before.me.gold >= LIMITS.gold) near('nearShop', 'shop')
  const elites = others.map((r) => r.elitesToBoss)
  if (mine.elitesToBoss < 0 || elites.some((n) => n < 0)) return
  if (mine.elitesToBoss > Math.max(...elites)) add('moreElites', mine.elitesToBoss, Math.max(...elites))
  if (mine.elitesToBoss < Math.min(...elites)) add('fewerElites', mine.elitesToBoss, Math.min(...elites))
}

/** A card for the deck, or none. */
function deck({ before, option, skipped, facts, add }) {
  const size = sum(before.deck.map((c) => c.count))
  if (skipped) {
    if (size >= LIMITS.deck) add('thick', size)
    return
  }
  const { card } = option
  if (!card || !size) return
  const isA = { attack: (f) => f.type === 'Attack', block: (f) => f.block, power: (f) => f.type === 'Power' }
  const count = (fits) => sum(before.deck.filter((c) => fits(facts(c.id) || {})).map((c) => c.count))
  const what = Object.keys(isA).find((kind) => isA[kind](facts(card.id) || {}) && count(isA[kind]) <= size * LIMITS.few)
  if (what) add('need', count(isA[what]), size, { what })
  const twins = sum(before.deck.filter((c) => c.id === card.id).map((c) => c.count))
  if (twins) add('twinCard', twins)
}

module.exports = { reasons, LIMITS, WORTH }
