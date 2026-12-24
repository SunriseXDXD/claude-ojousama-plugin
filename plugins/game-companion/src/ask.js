'use strict'
const net = require('node:net')
const { change, pack } = require('./frame')

// The small model gives no reasons. But it can be asked again about the same table with one thing changed: when it then
// does something else, that thing is why. Only ever with `peek`, which leaves the run that is on alone.

const SEC = 1000
const LIMITS = {
  apart: 8 * SEC, // between two moments asked about
  patience: 1.5 * SEC, // for all questions about one moment
  failures: 3, // in a row, and it isn't asked again in this run
  fell: 0.2, // so much less likely, and the change mattered
  off: 0.1, // so far from what it answered in the game, and it isn't the same question
  steps: 7, // when looking for the health that tips it
  low: 0.6, // of the full health: more than this and health is not the reason
  answer: 4 * 1024 * 1024, // bytes
}
const BLOWS = [[27, 14], [29, 8], [30, 10], [30, 11], [31, 11], [31, 13], [31, 14], [31, 16], [31, 17], [31, 18]] // where else a table says how much the enemies' hits will hurt

const flags = (hp, lossNow, lossMin, before) => (before & ~3) | (lossNow >= hp ? 1 : 0) | (lossMin >= hp ? 2 : 0)
const cell = ({ cols, cells }, row, col) => cells[row * cols + col]

/** Each gives the same table with one thing changed, null where that makes no sense. */
const QUESTIONS = {
  /** Nobody hits this turn. buff: the number of that plan of an enemy. */
  quiet(frame, { buff }) {
    const { turn, foes, tables } = frame
    if (!turn || turn.unknown || buff === null || turn.incoming < 1 || foes.some((f) => f.incoming === null)) return null
    return change(frame, (put) => {
      for (let i = 0; i < tables.intents.rows; i++) {
        if (cell(tables.intents, i, 5) <= 0) continue
        put('intents', i, 2, buff)
        put('intents', i, 3, 0)
        for (let col = 5; col <= 8; col++) put('intents', i, col, -1) // as the game has it when somebody doesn't hit
      }
      put('turn', 0, 3, 0)
      put('turn', 0, 7, turn.endLoss)
      put('turn', 0, 9, turn.endLoss)
      put('turn', 0, 10, flags(turn.hp, turn.endLoss, turn.endLoss, cell(tables.turn, 0, 10)))
      for (let i = 0; i < tables.foes.rows; i++) put('foes', i, 3, 0)
      for (const [id, col] of BLOWS) for (let i = 0; tables[id] && col < tables[id].cols && i < tables[id].rows; i++) put(id, i, col, 0)
    })
  },

  /** She has all her health. */
  healthy(frame) {
    const { me } = frame
    return frame.turn && me.hp <= me.maxHp * LIMITS.low ? withHealth(frame, me.maxHp) : null
  },

  /** The enemies have all of theirs. */
  sturdy(frame) {
    const { foes, tables, turn } = frame
    if (!turn || !foes.some((f) => f.canKill)) return null
    return change(frame, (put) => {
      for (const f of foes) put('creatures', f.row, 4, f.maxHp)
      for (let i = 0; i < tables.foes.rows; i++) {
        const foe = foes.find((f) => f.row === cell(tables.foes, i, 0))
        if (!foe) continue
        put('foes', i, 1, foe.maxHp + foe.block)
        put('foes', i, 4, cell(tables.foes, i, 4) & ~1)
      }
    })
  },
}

function withHealth(frame, hp) {
  const { me, turn, tables } = frame
  return change(frame, (put) => {
    put('me', 0, 5, hp)
    if (me.row >= 0 && me.row < tables.creatures.rows) put('creatures', me.row, 4, hp)
    if (!turn) return
    put('turn', 0, 1, hp)
    put('turn', 0, 10, flags(hp, turn.lossNow, turn.lossMin, cell(tables.turn, 0, 10)))
  })
}

/** What sort of thing an option is: hitting this enemy, blocking, going that way. The same card twice is one thing, and so are two ways to hit. */
function sortOf(option, frame, facts) {
  const { verb, card, foe, node, key } = option
  if (verb === 'play') {
    const { type, block } = facts(card.id) || {}
    if (type === 'Attack') return foe && frame.foes.length > 1 ? 'hit:' + foe.pos : 'hit'
    return block ? 'block' : type === 'Power' ? 'power' : type ? 'skill' : 'card:' + card.id
  }
  return [verb, node ? node.row : key ?? (card ? card.id : '')].join(':')
}

/** One conversation with the mod's server: a question, an answer, the next question. */
class Line {
  constructor(port) {
    this.waiting = null
    this.bytes = []
    this.length = 0
    this.closed = null
    this.socket = net.connect({ port, host: '127.0.0.1', noDelay: true })
    this.socket.on('data', (more) => this.hear(more))
    this.socket.on('error', (e) => this.close(e))
    this.socket.on('close', () => this.close(new Error('closed')))
  }

  /** header and a table → its answer. Little-endian: how long all of it is, how long the header is, the header, the table. */
  call(header, bytes = Buffer.alloc(0)) {
    if (this.closed) return Promise.reject(this.closed)
    const json = Buffer.from(JSON.stringify(header))
    const head = Buffer.alloc(8)
    head.writeUInt32LE(4 + json.length + bytes.length, 0)
    head.writeUInt32LE(json.length, 4)
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject }
      this.socket.write(Buffer.concat([head, json, bytes]))
    })
  }

  hear(more) {
    this.bytes.push(more)
    this.length += more.length
    if (this.length < 4) return
    const all = Buffer.concat(this.bytes)
    const size = all.readUInt32LE(0)
    if (size > LIMITS.answer) return this.close(new Error('too long'))
    if (all.length < 4 + size) return
    this.bytes = [all.subarray(4 + size)]
    this.length = all.length - 4 - size
    const { waiting } = this
    this.waiting = null
    try {
      const answer = JSON.parse(all.subarray(4, 4 + size).toString('utf8'))
      if (waiting) waiting.resolve(answer)
    } catch (e) {
      if (waiting) waiting.reject(e)
    }
  }

  close(why) {
    this.closed ||= why
    if (this.waiting) this.waiting.reject(why)
    this.waiting = null
    this.socket.destroy()
  }
}

/** Asks the model that plays why it chose what it chose. It works for the game first: seldom, briefly, and never two things at once. */
class Model {
  /** port: where it answers on this computer, null when that isn't known. */
  constructor({ port = null, now = Date.now, names }) {
    Object.assign(this, { port, now, names, game: null, failures: 0, askedAt: -Infinity, line: null, id: 0 })
  }

  /**
   * What a choice in a fight hung on. known: the best options in the log, [{ row, prob }].
   * → { id: 'quiet' | 'healthy' | 'sturdy', from, to, instead }: with that changed, this sort of thing goes from `from` to
   * `to`, and it would do `instead` (a row). Null when it hung on none of these, or nobody could say.
   */
  because({ frame, row, game, known }) {
    const mine = this.wasBest({ frame, row, known })
    const buff = this.names.number('enum:IntentType', 'Buff')
    const { verb, foe } = frame.options[row] || {}
    const falling = verb === 'play' && /^hit/.test(mine) && (!foe || foe.canKill) // to hit one because it is about to fall makes sense; to block because of that doesn't
    const others = !mine || !frame.turn || verb === 'end' ? [] : Object.entries(QUESTIONS)
      .filter(([id]) => id !== 'sturdy' || falling)
      .map(([id, question]) => ({ id, frame: question(frame, { buff }) })).filter((q) => q.frame)
    if (!others.length) return Promise.resolve(null)
    return this.talk(game, async (ask) => {
      const now = await ask(frame)
      if (!this.asBefore({ frame, row, known, now })) return null
      const from = this.shareOf(mine, frame, now)
      const found = []
      for (const { id, frame: other } of others) {
        const then = await ask(other)
        const to = this.shareOf(mine, frame, then)
        const instead = this.best(frame, then)
        if (this.sort(frame, instead) !== mine && from - to >= LIMITS.fell) found.push({ id, from, to, instead })
      }
      return found.sort((a, b) => a.to - b.to)[0] || null
    })
  }

  /** At a fork or a campfire: from how much health on it would choose something else. → { hp, instead }, hp to the nearest 5; null when no health would do. */
  tipping({ frame, row, game, known }) {
    const mine = this.wasBest({ frame, row, known })
    const { hp, maxHp } = frame.me
    if (!mine || frame.fighting || hp >= maxHp) return Promise.resolve(null)
    return this.talk(game, async (ask) => {
      if (!this.asBefore({ frame, row, known, now: await ask(frame) })) return null
      const at = async (health) => { const best = this.best(frame, await ask(withHealth(frame, health))); return this.sort(frame, best) === mine ? null : best }
      let instead = await at(maxHp)
      if (instead === null) return null
      let [low, high] = [hp, maxHp]
      for (let i = 1; i < LIMITS.steps && high - low > 1; i++) {
        const middle = (low + high) >> 1
        const other = await at(middle)
        if (other === null) low = middle
        else [high, instead] = [middle, other]
      }
      const round = Math.round(high / 5) * 5
      return round > hp && round <= maxHp ? { hp: round, instead } : null
    })
  }

  /** The sort of thing that was chosen; null when the model itself would have chosen another one: then there is nothing to explain. */
  wasBest({ frame, row, known }) {
    if (!frame.options[row] || !known.length || !known.every((o) => frame.options[o.row])) return null
    const probs = []
    for (const { row: at, prob } of known) probs[at] = prob
    const mine = this.sort(frame, row)
    return this.sort(frame, this.best(frame, probs)) === mine ? mine : null
  }

  /** Whether it answers now as it did in the game. Otherwise something is missing here that it knew there. */
  asBefore({ frame, known, row, now }) {
    return this.sort(frame, this.best(frame, now)) === this.sort(frame, row) && known.every((o) => Math.abs(now[o.row] - o.prob) < LIMITS.off)
  }

  sort(frame, row) {
    return sortOf(frame.options[row], frame, (id) => this.names.facts(id))
  }

  shareOf(sort, frame, probs) {
    return probs.reduce((sum, p, row) => (this.sort(frame, row) === sort ? sum + p : sum), 0)
  }

  /** The row of the likeliest thing; the same card twice counts together. */
  best(frame, probs) {
    const things = new Map()
    probs.forEach((p, row) => {
      const { verb, card, foe, node, key } = frame.options[row]
      const thing = [verb, card && card.id, card && card.upgrade, foe && foe.pos, node && node.row, key].join()
      const { sum = 0, row: first = row } = things.get(thing) || {}
      things.set(thing, { sum: sum + p, row: first })
    })
    return [...things.values()].sort((a, b) => b.sum - a.sum)[0].row
  }

  /** talk(game, async (ask) => …): the questions about one moment, ask(frame) → what is how likely, by row. Null when it can't or needn't be. */
  async talk(game, questions) {
    if (game !== this.game) Object.assign(this, { game, failures: 0 })
    const at = this.now()
    if (!this.port || this.line || this.failures >= LIMITS.failures || at - this.askedAt < LIMITS.apart) return null
    this.askedAt = at
    const line = (this.line = new Line(this.port))
    const timer = setTimeout(() => line.close(new Error('too slow')), LIMITS.patience)
    try {
      const hello = await line.call({ op: 'hello' })
      // With the weights for another way to play loaded, a question might make it load these: not in the middle of a run.
      if (!hello || !Number.isInteger(hello.reset_flags) || hello.model_is_dread) throw new Error('not the server we know')
      const found = await questions(async (frame) => {
        const id = ++this.id
        const answer = await line.call({ op: 'infer', id, game, reset_flags: hello.reset_flags, peek: true }, pack(frame))
        return probabilities(answer, id, frame.options.length)
      })
      this.failures = 0
      return found
    } catch {
      this.failures++
      return null
    } finally {
      clearTimeout(timer)
      line.close(new Error('done'))
      this.line = null
    }
  }

  stop() {
    if (this.line) this.line.close(new Error('stopped'))
  }
}

function probabilities(answer, id, count) {
  if (!answer || answer.ok !== true || answer.id !== id || !Array.isArray(answer.actions)) throw new Error((answer && answer.error) || 'no answer')
  const probs = new Array(count).fill(NaN)
  for (const { row, prob } of answer.actions) if (Number.isInteger(row) && row >= 0 && row < count) probs[row] = prob
  if (!probs.every(Number.isFinite)) throw new Error('not an answer to this')
  return probs
}

module.exports = { QUESTIONS, Model, sortOf, LIMITS }
