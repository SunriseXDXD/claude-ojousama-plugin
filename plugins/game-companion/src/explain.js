'use strict'
const { parse } = require('./frame')
const { settle } = require('./forecast')
const { reasons, WORTH } = require('./why')
const { SKIP, nameOf, placeOf } = require('./labels')

// Puts together what the table says (why.js) and what the model answers (ask.js) into something she can tell: a key for
// lines/ with what fills its blanks, and a note for the chat. When and whether she says it is up to companion.js.

const NOTES = 5
const NAME = 24 // characters of a name in a note
const NOT_YOURS = new Set(['trade', 'doomed', 'leftover']) // nothing one likes to hear about one's own choice
const DIGITS = '零一二三四五六七八九'
const WHAT = { attack: ['攻击', 'attack'], block: ['防御', 'block'], power: ['能力', 'power'] }

/** 16 → 十六; 2 → 两, as it stands before a measure word. In English as it is; null stays null. */
function numeral(n, lang) {
  if (n === null || n === undefined) return null
  if (lang === 'en' || !Number.isInteger(n) || n < 0 || n > 9999) return String(n)
  if (n === 2) return '两'
  let text = ''
  for (const [size, unit] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']]) {
    const digit = Math.floor(n / size) % 10
    if (digit) text += (digit === 2 && size >= 100 && !text ? '两' : DIGITS[digit]) + unit
    else if (text && !text.endsWith('零') && n % size) text += '零'
  }
  return (n >= 10 && n < 20 ? text.slice(1) : text) || '零'
}

// What is written down for the chat. n, m: as in why.js, null for none.
const NOTE = {
  zh: {
    mustBlock: ({ n, m }) => `敌人要打 ${n}，血只有 ${m}，不防就倒`,
    doomed: ({ n, m }) => `手里的牌全拿来防也要掉 ${n}，血只有 ${m}`,
    kill: ({ n, foe }) => `打倒了${foe || '一个敌人'}，它本来要打 ${n}`,
    trade: ({ n, m }) => `没有防，拿血换伤害：这回合要掉 ${n}，血有 ${m}`,
    focus: ({ n, m, foe }) => `${foe || '挨打的这个'}要打 ${n}，别的最多打 ${m || 0}`,
    block: ({ n, m }) => `不防的话这回合要掉 ${n}，血有 ${m}`,
    setup: () => '先上了易伤，手里还有攻击牌',
    draw: ({ n }) => `抽了 ${n} 张牌，还有能量`,
    scale: () => '能力牌，早打早生效',
    free: () => '敌人这回合都不攻击',
    leftover: ({ n }) => `剩 ${n} 点能量，手里没有能打的牌`,
    nearRest: ({ n, m }) => `再走 ${n || 0} 步有火堆，别的路${m ? `最近也要 ${m} 步` : '没有'}`,
    nearShop: ({ n, m }) => `再走 ${n || 0} 步有商店，别的路${m ? `最近也要 ${m} 步` : '没有'}`,
    moreElites: ({ n, m }) => `到 Boss 前至少有 ${n || 0} 个精英，别的路最多 ${m || 0} 个`,
    fewerElites: ({ n, m }) => `到 Boss 前至少有 ${n || 0} 个精英，别的路至少 ${m || 0} 个`,
    need: ({ n, m, what }) => `牌组 ${m} 张里，${what}牌只有 ${n || 0} 张`,
    thick: ({ n }) => `牌组已经有 ${n} 张`,
    twinCard: ({ n }) => `牌组里已经有 ${n} 张同名的`,
    quiet: ({ other }) => `问过：敌人这回合不打的话，会改选${other || '别的'}`,
    healthy: ({ other }) => `问过：血是满的话，会改选${other || '别的'}`,
    sturdy: ({ other }) => `问过：敌人血还满的话，会改选${other || '别的'}`,
    tipping: ({ n, m, other }) => `现在 ${m} 血。问过：血到 ${n} 上下，会改选${other || '别的'}`,
  },
  en: {
    mustBlock: ({ n, m }) => `the enemies hit for ${n}, only ${m} HP left, no block means death`,
    doomed: ({ n, m }) => `even with every card in hand used to block it costs ${n}, only ${m} HP left`,
    kill: ({ n, foe }) => `beat ${foe || 'an enemy'} that was about to hit for ${n}`,
    trade: ({ n, m }) => `no block, HP for damage: this turn costs ${n} of ${m} HP`,
    focus: ({ n, m, foe }) => `${foe || 'the one that was hit'} hits for ${n}, the others for ${m || 0} at most`,
    block: ({ n, m }) => `without block this turn costs ${n} of ${m} HP`,
    setup: () => 'Vulnerable first, with attacks still in hand',
    draw: ({ n }) => `cards drawn: ${n}, with energy left`,
    scale: () => 'a power works longer the sooner it is played',
    free: () => 'no enemy attacks this turn',
    leftover: ({ n }) => `energy left: ${n}, and nothing in hand to play`,
    nearRest: ({ n, m }) => `steps to a campfire: ${n || 0}, on the other ways ${m || 'none at all'}`,
    nearShop: ({ n, m }) => `steps to a shop: ${n || 0}, on the other ways ${m || 'none at all'}`,
    moreElites: ({ n, m }) => `elites before the boss: at least ${n || 0}, on the other ways up to ${m || 0}`,
    fewerElites: ({ n, m }) => `elites before the boss: at least ${n || 0}, on the other ways ${m || 0} or more`,
    need: ({ n, m, what }) => `${what} cards in the deck: ${n || 0} of ${m}`,
    thick: ({ n }) => `cards in the deck already: ${n}`,
    twinCard: ({ n }) => `the same card in the deck already: ${n}`,
    quiet: ({ other }) => `asked: if no enemy attacked this turn, the choice would be ${other || 'another one'}`,
    healthy: ({ other }) => `asked: at full HP the choice would be ${other || 'another one'}`,
    sturdy: ({ other }) => `asked: with the enemies at full HP the choice would be ${other || 'another one'}`,
    tipping: ({ n, m, other }) => `at ${m} HP now. Asked: from about ${n} HP the choice would be ${other || 'another one'}`,
  },
}

class Explainer {
  /** frames: { find(run, step, kind), next(run, step) } → bytes or null; model: ask.js; settings() → { why: 'off' | 'she' | 'both' }. */
  constructor({ frames, names, model, settings, lang = 'zh' }) {
    Object.assign(this, { frames, names, model, settings, lang: lang === 'en' ? 'en' : 'zh' })
    this.notes = []
  }

  /**
   * What can be told about a decision, the most telling first; null when there is nothing to tell, or she isn't to.
   * → { reasons: [{ id, sure, worth, turn, vars, counted }], question }. question: what may be asked of the model (→ ask)
   * and what that would be worth, null when there is no use in asking.
   */
  see(tick, { who }) {
    const { why } = this.settings()
    if (why === 'off' || tick.row === null) return null
    const before = this.table(() => this.frames.find(tick.run, tick.step, tick.raw))
    if (!before || !before.options[tick.row]) return null
    this.names.learn(tick, before)
    const after = this.table(() => this.frames.next(tick.run, tick.step))
    const turn = before.fighting ? [tick.run, before.floor, before.round].join(':') : null
    const seen = { tick, before, turn }
    const honest = (frame) => frame && settle(frame, (key) => this.names.number('relic', key))
    const all = reasons({ before: honest(before), after: honest(after), row: tick.row, skipped: SKIP.test(tick.chosen || ''), facts: (id) => this.names.facts(id), vulnerable: this.names.number('power', 'VULNERABLE_POWER') })
      .map((counted) => ({ id: counted.id, sure: counted.sure, worth: counted.worth, turn, counted, vars: this.vars(seen, counted) }))
    if (all.length) this.remember(seen, all[0])

    if (who !== 'she' && !(who === 'you' && why === 'both')) return null
    if (who === 'you') return { ...seen, reasons: all.filter(({ id }) => !NOT_YOURS.has(id)), question: null } // asking would tell what the model does
    const [best] = all
    const how = before.turn ? best && best.worth >= 2 && 'because' : (before.kind === 'rest' || before.options[tick.row].verb === 'go') && 'tipping'
    const question = how ? { id: null, how, turn, worth: Math.max(2, best ? best.worth : 0) } : null
    return all.length || question ? { ...seen, reasons: all, question } : null
  }

  /** Asks the model about what see() found. → a reason like those, or null. */
  async ask({ tick, before, turn, reasons: [best], question }) {
    const about = { frame: before, row: tick.row, game: tick.run, known: tick.options.filter((o) => o.row !== null) }
    const found = await this.model[question.how](about)
    if (!found) return null
    const { me, foes, options, turn: now } = before
    const target = options[tick.row].foe || foes.filter((f) => f.canKill).find((f, i, all) => all.length === 1)
    const id = question.how === 'tipping' ? 'tipping' : found.id
    const [n, m] = { quiet: () => [now.incoming, me.hp], healthy: () => [me.hp, me.maxHp], sturdy: () => [target ? target.hp : null, null], tipping: () => [found.hp, me.hp] }[id]()
    const counted = { id, sure: 'asked', worth: question.worth, n: { n: n || null, m: m || null }, foe: id === 'sturdy' && target ? target.id : null }
    const reason = { id, sure: 'asked', worth: question.worth, turn, counted, vars: { ...this.vars({ tick, before }, counted), other: this.otherOf(tick, before, found.instead) } }
    this.remember({ tick, before }, question.how === 'because' ? best : null, reason)
    return reason
  }

  /** The last few steps with something to tell, for the chat; the latest last. */
  recent() {
    return this.notes.map(({ text }) => text)
  }

  table(read) {
    const bytes = read()
    return bytes && parse(bytes)
  }

  /** What fills the blanks of a line. Names and numbers there are none of are null, and the lines with them stay unsaid. */
  vars({ tick, before }, { id, n, foe, what }) {
    const option = before.options[tick.row]
    const attackers = before.foes.filter((f) => f.incoming >= 1)
    const attacker = ['mustBlock', 'doomed', 'block', 'quiet'].includes(id) && attackers.length === 1 ? attackers[0].id : null
    const whom = foe ?? attacker
    return {
      card: option.card && ['play', 'take', 'choose', 'select'].includes(option.verb) ? nameOf(tick.chosen) || this.names.card(option.card.id) || null : null,
      foe: (whom !== null && this.names.foe(whom)) || null,
      other: null,
      what: what ? WHAT[what][this.lang === 'en' ? 1 : 0] : null,
      n: numeral(n.n, this.lang),
      m: numeral(n.m, this.lang),
    }
  }

  /** What it would have chosen instead, if that has a name of its own. */
  otherOf(tick, before, row) {
    const option = before.options[row]
    const { label } = tick.options.find((o) => o.row === row) || {}
    if (!option) return null
    const bare = (text) => (text ? text.replace(/ ?[（(].*[)）]$/, '') : null)
    if (option.verb === 'go') return placeOf(label || '') || null
    if (before.kind === 'rest') return bare(nameOf(label)) || null
    if (option.verb !== 'play' || !option.card || option.card.id === before.options[tick.row].card?.id) return null
    return nameOf(label) || this.names.card(option.card.id) || null
  }

  /** One note per step; an answer from the model is added to what was counted. */
  remember({ tick, before }, counted, asked = null) {
    const cut = (name) => (name && [...name].length > NAME ? [...name].slice(0, NAME - 1).join('') + '…' : name)
    const say = ({ id, vars, counted: { n } }) => NOTE[this.lang][id]({ ...n, foe: cut(vars.foe), other: cut(vars.other), what: vars.what })
    const facts = [counted, asked].filter(Boolean).map(say)
    const chosen = cut(tick.chosen)
    const text = this.lang === 'en'
      ? `${before.turn ? `turn ${before.round}, ` : ''}"${chosen}": ${facts.join('; ')}`
      : `${before.turn ? `第 ${before.round} 回合` : ''}「${chosen}」：${facts.join('。')}`
    const key = tick.run + ':' + tick.step
    this.notes = [...this.notes.filter((note) => note.key !== key), { key, text }].slice(-NOTES)
  }
}

module.exports = { Explainer, numeral, IDS: { counted: Object.keys(WORTH), asked: ['quiet', 'healthy', 'sturdy', 'tipping'], notYours: [...NOT_YOURS] } }
