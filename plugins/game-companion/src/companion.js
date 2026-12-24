'use strict'
const { Reader, PLAY, DRINK } = require('./events')
const { nameOf, placeOf, foeOf } = require('./labels')

const SEC = 1000
const MIN = 60 * SEC
const OVER = 10 * MIN // so long without a decision and nobody plays any more
const THINK = 25 * SEC // so long over one decision, and she remarks on it

const TALK = {
  // any: between two lines; hot: the same for what can't wait; same: between two of a kind; chat: so long without a word
  // in a fight and she says something anyway, null = never; ai: between two questions to the AI, null = never.
  quiet: { any: 45 * SEC, hot: 45 * SEC, same: 5 * MIN, chat: null, ai: null },
  normal: { any: 18 * SEC, hot: 8 * SEC, same: 90 * SEC, chat: 30 * SEC, ai: 4 * MIN },
  lively: { any: 8 * SEC, hot: 6.5 * SEC, same: 45 * SEC, chat: 13 * SEC, ai: 2 * MIN }, // the app wants 6 s
}
const WHY = { same: 2 * MIN, weighty: 3 } // a reason: so long before the same one again; from this worth on it can't wait
const HOLD = 7 * SEC // so long a moment that came too soon after a line is still worth telling
const FACE_GAP = 3 * SEC
const AI_PER_HOUR = 10

// The weightiest first; only the first of a decision gets a reaction. hot: worth breaking into her pause;
// luck: how often it is worth a word; whose: only said when we know who plays, and it is one of these; same: at least so long between two.
const EVENTS = {
  start: { anim: 'cheer', ask: true },
  resume: { anim: 'wave' },
  reload: { anim: 'peek', hot: true },
  danger: { anim: 'surprise', ask: true, hot: true },
  drop: { anim: 'confused', ask: true, hot: true },
  rise: { anim: 'happy', ask: true, hot: true },
  sure: { anim: 'laugh', ask: true, hot: true },
  gem: { anim: 'cheer', ask: true, hot: true },
  sleep: { anim: 'sleep', hot: true },
  boss: { anim: 'surprise', ask: true, hot: true },
  felled: { anim: 'cheer', ask: true, hot: true },
  bled: { anim: 'dizzy', ask: true, hot: true },
  rough: { anim: 'dizzy', ask: true, hot: true },
  badHand: { anim: 'sulk', hot: true },
  goodHand: { anim: 'happy', luck: 0.7 },
  streak: { anim: 'dance', luck: 0.7 },
  otk: { anim: 'laugh', luck: 0.7 },
  combo: { anim: 'dance' },
  rival: { anim: 'surprise', luck: 0.8 },
  hunter: { anim: 'look' },
  elite: { anim: 'look', luck: 0.7 },
  diligent: { anim: 'thumbsup' },
  smith: { anim: 'thumbsup', luck: 0.7 },
  remove: { anim: 'clean', luck: 0.7 },
  thirsty: { anim: 'water' },
  relic: { anim: 'gift', luck: 0.6 },
  potion: { anim: 'water', luck: 0.6 },
  splurge: { anim: 'gift', luck: 0.8 },
  buy: { anim: 'gift', luck: 0.4 },
  fat: { anim: 'eat' },
  knock: { anim: 'shy' },
  disagree: { anim: 'giggle', whose: ['you'] },
  torn: { anim: 'thinking', whose: ['you', 'she'], ask: true },
  twin: { anim: 'giggle', luck: 0.6 },
  pick: { anim: 'thumbsup', whose: ['you', 'she'], luck: 0.4 },
  skip: { anim: 'sulk', whose: ['you', 'she'], luck: 0.4 },
  again: { anim: 'peek', luck: 0.4 },
  won: { anim: 'giggle', luck: 0.35 },
  ponder: { anim: 'thinking', whose: ['you'], luck: 0.6, same: 4 * MIN },
}
const ORDER = Object.keys(EVENTS)
const FACES = { mustBlock: 'surprise', doomed: 'dizzy', kill: 'happy', trade: 'angry', leftover: 'sulk', free: 'giggle', tipping: 'point', quiet: 'point', healthy: 'point', sturdy: 'point' } // else she thinks

// How the run goes, next to how it began: characters begin at very different odds.
const MOOD = { up: 0.08, down: 0.15, high: 0.75, half: 0.5, low: 0.4, stay: 0.03 }

/** 'up' | 'down' | null. It takes a little more to leave a mood than to get into it. */
function moodOf(pwin, begun, before) {
  const up = Math.min(MOOD.high, Math.max(MOOD.half, begun + MOOD.up)) - (before === 'up' ? MOOD.stay : 0)
  const down = Math.max(begun - MOOD.down, Math.min(MOOD.low, begun - MOOD.down / 3)) + (before === 'down' ? MOOD.stay : 0)
  return pwin >= up ? 'up' : pwin < down ? 'down' : null
}

function rateInWords(p, lang) {
  if (p === null) return null
  const tenths = Math.floor(p * 10 + 1e-9)
  if (lang === 'en') return p < 0.1 ? 'under 10%' : p >= 0.95 ? 'over 90%' : `about ${Math.round(p * 10)}0%`
  if (p < 0.1) return '一成不到'
  if (tenths > 9) return '九成多'
  return '一二三四五六七八九'[tenths - 1] + '成' + (p * 10 - tenths >= 0.5 ? '多' : '')
}

/** One evening of playing together: whether, what and how often she reacts to the decisions she sees. */
class GameCompanion {
  constructor({ now, random, settings, lang = 'zh' }) {
    Object.assign(this, { now, random, settings, lang })
    this.reader = new Reader()
    this.who = null
    this.run = null
    this.game = null
    this.pwin = null
    this.begun = null // the first win rate of this run
    this.mood = null // 'up' | 'down' | null: neither
    this.recent = [] // the last 3 ticks
    this.seenAt = -Infinity
    this.saidAt = -Infinity
    this.facedAt = -Infinity
    this.saidOf = {} // type -> when
    this.told = null // the turn she has explained last
    this.asked = []
    this.held = null // { event, at }: what she couldn't tell yet
  }

  /** 'she' | 'you' | null: not known. */
  setPlayer(who) {
    this.who = who
  }

  /** A line of hers from elsewhere (the AI core): the next one waits its turn. */
  spoke() {
    this.saidAt = this.now()
  }

  /**
   * reasons: why this was chosen, the best first (explain.js).
   * → [] or one { type, anim, line, who, mood, vars, ask, from?, to?, at }; line: a key for lines/, ask: a type worth the AI's word.
   */
  push(tick, reasons = []) {
    const at = this.now()
    const events = this.reader.push(tick)
    if (tick.run !== this.run) {
      Object.assign(this, { run: tick.run, held: null })
      if (!events.some(({ type }) => type === 'reload')) Object.assign(this, { pwin: null, begun: null, mood: null, recent: [] })
    }
    this.game = tick.game
    this.seenAt = at
    if (tick.pwin !== null) {
      this.pwin = tick.pwin
      this.begun ??= tick.pwin
      this.mood = moodOf(this.pwin, this.begun, this.mood)
    }
    this.recent = [...this.recent, tick].slice(-3)

    const [event] = events
      .filter(({ type }) => type !== 'disagree' || this.who !== 'she') // the model's choice is hers
      .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))
    const reason = reasons.find((r) => this.mayExplain(r))
    const reaction = (reason && !this.bigger(event, reason, at) && this.explain(reason, event, tick, at)) || (event && this.react(event, at)) || this.catchUp(at) || this.chat(tick, at)
    return reaction ? [reaction] : []
  }

  /** Whether she would tell this reason now: { id, worth, turn }. One per turn, and the light ones only when she talks at all. */
  mayExplain({ id, worth, turn }) {
    const at = this.now()
    const pace = this.pace()
    const weighty = worth >= WHY.weighty
    if ((pace.chat === null && !weighty) || (turn !== null && turn === this.told)) return false
    return at - this.saidAt >= (weighty ? pace.hot : pace.any) && at - (this.saidOf['why ' + id] ?? -Infinity) >= WHY.same
  }

  /** Whether something else is more worth telling: a big moment, now or held back, or the first words of a run. */
  bigger(event, reason, at) {
    const { held } = this
    if (held && at - held.at < HOLD && !this.pausedOn(held.event.type, at)) return true
    if (!event || (event.type === 'sleep' && reason.id === 'tipping')) return false // why she sleeps says more than "sleep well"
    return (EVENTS[event.type].hot || ['start', 'resume'].includes(event.type)) && this.mayTalk(event.type, at)
  }

  explain({ id, turn, vars }, event, tick, at) {
    const anim = at - this.facedAt >= FACE_GAP ? (event && EVENTS[event.type].anim) || FACES[id] || 'thinking' : null
    if (anim) this.facedAt = at
    this.saidAt = this.saidOf['why ' + id] = at
    this.told = turn
    return { type: 'why', anim, line: id, who: this.who, mood: this.mood, vars: { ...this.vars(tick), ...vars }, ask: null, at }
  }

  /** Nothing decided for a while (THINK): the user is thinking. → like push. */
  ponder() {
    const [tick] = this.recent.slice(-1)
    const reaction = tick && this.who === 'you' && this.active() && this.pace().chat !== null && this.react({ type: 'ponder', tick }, this.now())
    return reaction ? [reaction] : []
  }

  /** The moment she had to hold back, once her pause is over. */
  catchUp(at) {
    const { held } = this
    if (!held || at - this.saidAt < this.pace().hot) return null
    this.held = null
    return at - held.at < HOLD ? this.react(held.event, at) : null
  }

  react(event, at) {
    const { type, tick, from, to, after } = event
    const anim = at - this.facedAt >= FACE_GAP ? EVENTS[type].anim : null
    const said = this.mayTalk(type, at)
    if (said) this.held = null
    else if (EVENTS[type].hot && !this.pausedOn(type, at)) this.held = { event, at }
    if (!anim && !said) return null
    if (anim) this.facedAt = at
    if (said) this.saidAt = this.saidOf[type] = at
    const ask = said && this.mayAsk(type, at) ? type : null
    if (ask) this.asked.push(at)
    const line = !said ? null : after ? { lost: 'startLost', won: 'startWon' }[after] : type
    return { type, anim, line, who: this.who, mood: this.mood, vars: this.vars(tick, event), ask, from, to, at }
  }

  /** Something to say in a fight that goes on and on. Only watching, she talks half as much. */
  chat(tick, at) {
    const { chat } = this.pace()
    if (chat === null || tick.kind !== 'combat' || at - this.saidAt < chat * (this.who === 'she' ? 1 : 2)) return null
    this.saidAt = at
    return { type: 'fight', anim: null, line: 'fight', who: this.who, mood: this.mood, vars: this.vars(tick), ask: null, at }
  }

  mayTalk(type, at) {
    const pace = this.pace()
    const { whose, hot, luck = 1 } = EVENTS[type]
    if (whose && !whose.includes(this.who)) return false
    return at - this.saidAt >= (hot ? pace.hot : pace.any) && !this.pausedOn(type, at) && this.random() < luck
  }

  /** She has talked about something of this kind lately. */
  pausedOn(type, at) {
    return at - (this.saidOf[type] ?? -Infinity) < Math.max(this.pace().same, EVENTS[type].same || 0)
  }

  mayAsk(type, at) {
    if (!EVENTS[type].ask || !this.settings().ai || this.pace().ai === null || (type === 'start' && !this.who)) return false
    this.asked = this.asked.filter((t) => at - t < 60 * MIN)
    return this.asked.length < AI_PER_HOUR && at - (this.asked.at(-1) ?? -Infinity) >= this.pace().ai
  }

  pace() {
    return TALK[this.settings().talk] || TALK.normal
  }

  /** What may fill the blanks of a line; the event may know better. In a fight only cards have a name worth saying, not "end turn". */
  vars({ kind, options, chosen }, event = {}) {
    const other = options.find((o) => o.label !== chosen && (chosen || o !== options[0]))
    const best = chosen || (options[0] && options[0].label)
    const name = kind === 'map' ? placeOf : nameOf
    let [card, second] = [name(best), name(other && other.label)]
    if (kind === 'combat' && !PLAY.test(best || '') && !DRINK.test(best || '')) card = null
    if (card === second) card = second = null // two of the same: nothing to tell them apart by
    return { card: event.card || card, other: second, foe: event.foe || foeOf(chosen), p: rateInWords(this.pwin, this.lang) }
  }

  active(now = this.now()) {
    return now - this.seenAt < OVER
  }

  /** What she knows about the game while the user chats; '' when nobody plays. At most `limit` characters. */
  contextLine(limit = 400) {
    if (!this.active()) return ''
    const T = (zh, en) => (this.lang === 'en' ? en : zh)
    const percent = (p) => Math.round(p * 100) + '%'
    const who = { she: T('打的是你（牌由小模型替你出）', 'you are playing (a small model plays the cards for you)'), you: T('打的是用户', 'the user is playing') }[this.who] || T('不知道是谁在打', 'it is not known who is playing')
    const rate = this.pwin === null ? '' : T(`，胜率约 ${percent(this.pwin)}`, `, win rate about ${percent(this.pwin)}`)
    const write = (max, count) => {
      const cut = (label) => (label.length > max ? [...label].slice(0, max - 1).join('') + '…' : label)
      const decisions = this.recent.slice(-count).map(({ chosen, options }) =>
        T('选了「', 'chose "') + (chosen ? cut(chosen) : T('没看清', 'unknown')) + T('」', '"') + T('（模型：', ' (model: ') + (options.map((o) => `${cut(o.label)} ${percent(o.prob)}`).join(T('、', ', ')) || T('没有建议', 'no advice')) + T('）', ')'))
      return T('《杀戮尖塔 2》，', 'Slay the Spire 2: ') + who + rate + T('。最近的决定：', '. Latest decisions: ') + decisions.join(T('；', '; '))
    }
    let [max, count] = [40, this.recent.length]
    while (write(max, count).length > limit && max > 1) {
      if (max > 12 || count === 1) max--
      else [max, count] = [40, count - 1]
    }
    return write(max, count)
  }

  view() {
    const last = this.recent.at(-1)
    return { active: this.active(), game: this.game, who: this.who, pwin: this.pwin, last: last ? last.chosen : null }
  }
}

module.exports = { GameCompanion, rateInWords, moodOf, THINK }
