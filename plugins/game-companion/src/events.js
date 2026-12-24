'use strict'
const { SKIP, nameOf, placeOf, rowOf, foeOf, priceOf } = require('./labels')

// Tuned with the first real run (2026-12-24, The Fool): between two decisions the win rate moves by a percent or two.
const LIMITS = {
  swing: 0.1, // drop, rise: so far from the best (worst) of the last `span` win rates
  span: 8,
  danger: 0.2, // under this …
  safe: 0.35, // … and only from here on may there be danger again
  sure: 0.9,
  torn: 0.08, // the two best options closer together than this
  clear: 0.6, // disagree: the model was at least this sure of its own choice
  gem: 0.006, // the win rate gained by taking a card, seen at the next decision
  hand: 0.03, // badHand, goodHand: what the enemies' turn and the new hand did to the win rate
  rough: 0.03, // a fight that cost this much
  combo: 8, // cards played in one turn
  streak: 5, // fights in a row that cost nothing; then every second one
  spoilt: 3, // so many of them, and the first one that costs something hurts
  elites: 3, // in one act
  forged: 3, // campfires in a row used for smithing
  knocks: 3, // the same card offered so often and never taken
  taken: 18, // cards added to the deck …
  more: 6, // … and again after so many more
  price: 150, // gold, for one thing in the shop
}

const TAKE = /^(选牌|Take|卡包 \d+:|Bundle \d+:) /
const OFFER = /^(选牌|Take) /
const PLAY = /^(打出|Play) /
const END = /^(结束回合|End turn)$/
const DRINK = /^(喝下|Use) /
const SLEEP = /^(休息|Rest)$/
const SMITH = /^(锻造|Smith)/
const UPGRADE = /^(升级|Upgrade) /
const REMOVE = /^(移除|Remove) /
const BUY = /^(购买|Buy) (?!移除卡牌服务|card removal)/
const RELIC = { treasure: /^(拿取|Take) /, reward: /^(领取 遗物|Take relic) / }
const BIG = { 精英: 'elite', Elite: 'elite', Boss: 'boss' }
const EPS = 1e-9 // 0.62 - 0.52 is a little less than 0.1

/** The game was started once per launch; a run attached in it is named <launch>-<number>. */
const launchOf = (run) => run.slice(0, run.lastIndexOf('-'))
const plain = (card) => card.replace(/\+\d*$/, '') // upgraded or not
const optionsOf = (tick) => tick.options.map((o) => o.label).sort().join('\n')

/**
 * Turns ticks into what happened:
 * start, resume (a run saved earlier), reload (the same run loaded again); drop, rise, danger, sure (the win rate);
 * torn, disagree (a choice); gem, twin, pick, skip, knock, fat (cards offered); badHand, goodHand, combo, potion, thirsty,
 * rival, again (in a fight); won, otk, streak, felled, rough, bled (after it); sleep, smith, diligent (a campfire);
 * elite, hunter, boss (the way); relic, buy, splurge, remove.
 */
class Reader {
  constructor(limits = LIMITS) {
    this.limits = limits
    this.run = null
    this.rate = null // the last win rate known in this run
    this.past = [] // the last decisions
  }

  /** → [{ type, tick, from?, to?, after?, card?, foe? }]; tick: the decision it is about, for a card taken the one before. */
  push(tick) {
    const { limits } = this
    const events = []
    const add = (type, more) => events.push({ type, tick, ...more })
    if (tick.run !== this.run) this.begin(tick, add)
    const before = this.rate
    if (tick.pwin !== null) this.follow(tick.pwin, add)

    if (this.taken) {
      this.took(this.taken, this.moved(tick, this.taken.pwin), add)
      this.taken = null
    }
    this.battle(tick, before, add)

    const [first, second] = tick.options
    if (tick.kind !== 'combat' && second && first.prob - second.prob < limits.torn - EPS) add('torn')
    if (tick.agrees === false && first && first.prob >= limits.clear) add('disagree')
    if (tick.chosen) this.choice(tick, add)
    if (tick.pwin !== null) this.rate = tick.pwin
    this.last = tick
    this.past = [...this.past, optionsOf(tick)].slice(-12)
    return events
  }

  /** The mod gives a new name to every run it attaches to, also to one that was only saved and loaded again. */
  begin(tick, add) {
    const { limits } = this
    const row = tick.kind === 'map' ? rowOf(tick.chosen || (tick.options[0] && tick.options[0].label)) : null
    const known = this.run !== null && launchOf(tick.run) === launchOf(this.run)
    const reloaded = known && this.past.includes(optionsOf(tick))
    const midway = reloaded || !(tick.kind === 'event' || tick.kind === 'other' || (tick.kind === 'map' && (row || 0) <= 2)) // a new run begins with an event, or on the map
    const after = this.rate === null ? null : this.rate < limits.danger ? 'lost' : this.rate > limits.sure ? 'won' : null // how the run before looked when it was last seen
    this.run = tick.run
    if (this.fight) this.ahead = this.fight.big // if it is the same run, it begins again
    Object.assign(this, { last: null, taken: null, fight: null, smithing: false })
    if (midway && known) return add('reload')
    Object.assign(this, { rate: null, rates: [], warned: false, sure: false, past: [] })
    Object.assign(this, { ahead: null, row: 0, elites: 0, forged: 0, clean: 0, beaten: new Set(), deck: new Map(), added: 0, offered: new Map() })
    if (midway) add('resume')
    else add('start', { after })
  }

  /** How far the win rate has come from `then`; 0 when one of them isn't known. */
  moved(tick, then) {
    return tick.pwin === null || then === null ? 0 : tick.pwin - then
  }

  /** How good a card is shows at the next decision. */
  took(tick, gained, add) {
    const { limits, deck } = this
    const card = plain(nameOf(tick.chosen))
    const twin = deck.has(card)
    deck.set(card, (deck.get(card) || 0) + 1)
    this.added++
    if (this.added >= limits.taken && (this.added - limits.taken) % limits.more === 0) add('fat', { tick })
    add(gained >= limits.gem - EPS ? 'gem' : twin ? 'twin' : 'pick', { tick })
  }

  choice(tick, add) {
    const { kind, chosen } = tick
    const { limits } = this
    if (kind === 'card') {
      if (SKIP.test(chosen)) add('skip')
      else if (TAKE.test(chosen)) this.taken = tick
      this.leftOut(tick, add)
    }
    if (kind === 'rest') {
      this.smithing = SMITH.test(chosen)
      if (this.smithing) this.forged++
      if (SLEEP.test(chosen)) {
        this.forged = 0
        add('sleep')
      }
    } else if (kind === 'other' && UPGRADE.test(chosen) && this.smithing) {
      this.smithing = false
      add(this.forged % limits.forged === 0 ? 'diligent' : 'smith')
    }
    if (kind === 'other' && REMOVE.test(chosen)) {
      this.added--
      add('remove')
    }
    if (kind === 'shop' && BUY.test(chosen)) add(priceOf(chosen) >= limits.price ? 'splurge' : 'buy')
    if (RELIC[kind] && RELIC[kind].test(chosen)) add('relic')
    if (kind === 'map') this.go(tick, add)
  }

  /** The cards that were offered and stay behind; some come back again and again. */
  leftOut({ options, chosen }, add) {
    if (!SKIP.test(chosen) && !OFFER.test(chosen)) return
    for (const { label } of options) {
      if (!OFFER.test(label)) continue
      const card = plain(nameOf(label))
      const times = label === chosen ? 0 : (this.offered.get(card) || 0) + 1
      this.offered.set(card, times)
      if (times === this.limits.knocks) add('knock', { card })
    }
  }

  go({ chosen }, add) {
    const row = rowOf(chosen) || 0
    if (row < this.row) this.elites = 0 // the next act
    this.row = row
    this.ahead = BIG[placeOf(chosen)] || null
    if (this.ahead === 'boss') add('boss')
    if (this.ahead === 'elite') add(++this.elites === this.limits.elites ? 'hunter' : 'elite')
  }

  battle(tick, before, add) {
    const { limits, last } = this
    if (tick.kind === 'combat') {
      if (!this.fight) {
        this.fight = { from: before, whole: !!last, big: this.ahead, turns: 0, cards: 0, combo: false, potions: 0, foes: new Set() }
        this.ahead = null
      }
      const { fight } = this
      if (last && last.kind === 'combat' && last.chosen && END.test(last.chosen)) {
        const by = this.moved(tick, last.pwin)
        if (by <= -limits.hand + EPS) add('badHand')
        else if (by >= limits.hand - EPS) add('goodHand')
      }
      if (tick.chosen) this.act(tick, fight, add)
    } else if (this.fight && tick.kind !== 'other') { // 'other': choosing cards goes on in the middle of a fight
      this.settle(tick, this.fight, add)
      this.fight = null
    }
  }

  act(tick, fight, add) {
    const { chosen } = tick
    const foe = foeOf(chosen)
    if (foe && !fight.foes.size) {
      if (fight.big) add('rival')
      else if (this.beaten.has(foe)) add('again')
    }
    if (foe) fight.foes.add(foe)
    if (END.test(chosen)) {
      fight.turns++
      fight.cards = 0
    } else if (PLAY.test(chosen) && ++fight.cards === this.limits.combo && !fight.combo) {
      fight.combo = true
      add('combo')
    } else if (DRINK.test(chosen)) add(++fight.potions === 2 ? 'thirsty' : 'potion')
  }

  settle(tick, fight, add) {
    const { limits } = this
    const [foe = null] = fight.foes
    for (const name of fight.foes) this.beaten.add(name)
    if (this.moved(tick, fight.from) <= -limits.rough + EPS) {
      add(this.clean >= limits.spoilt ? 'bled' : 'rough', { foe })
      this.clean = 0
      return
    }
    this.clean++
    const row = this.clean >= limits.streak && (this.clean - limits.streak) % 2 === 0
    add(fight.big ? 'felled' : row ? 'streak' : fight.whole && !fight.turns && foe ? 'otk' : 'won', { foe })
  }

  follow(now, add) {
    const { limits, rates } = this
    const best = Math.max(...rates)
    const worst = Math.min(...rates)
    const drop = best - now >= limits.swing - EPS
    const rise = now - worst >= limits.swing - EPS
    if (rates.length && (drop || rise)) {
      add(drop ? 'drop' : 'rise', { from: drop ? best : worst, to: now })
      rates.length = 0
    }
    rates.push(now)
    if (rates.length > limits.span) rates.shift()

    if (now < limits.danger && !this.warned) {
      this.warned = true
      add('danger')
    } else if (now >= limits.safe) this.warned = false
    if (now > limits.sure && !this.sure) {
      this.sure = true
      add('sure')
    }
  }
}

module.exports = { LIMITS, Reader, launchOf, PLAY, DRINK, END }
