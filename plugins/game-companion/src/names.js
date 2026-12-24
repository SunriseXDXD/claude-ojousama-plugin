'use strict'
const path = require('node:path')
const { nameOf, foeOf } = require('./labels')

const FILE = 'names.json'
const NAMED = { play: true, take: true, select: true, choose: true } // what is done with a card whose name the label has

/**
 * The names of cards and enemies. The mod's tables only have numbers, and its vocabulary only English names: the ones on
 * the user's screen are learned from the labels in the log. What hasn't been learned has no name, '' here.
 */
class Names {
  /** dataDir: where to remember them; vocabDir: the mod's, null when it isn't known. */
  constructor({ dataDir, vocabDir, lang, fs = require('node:fs') }) {
    Object.assign(this, { dataDir, vocabDir, fs, english: lang === 'en' })
    this.files = {}
    const kept = this.read(path.join(dataDir, FILE)) || {}
    this.known = { cards: strings(kept.cards), foes: strings(kept.foes) }
  }

  /** Where the mod has its words, when that is found out later. */
  lookIn(vocabDir) {
    if (vocabDir !== this.vocabDir) Object.assign(this, { vocabDir, files: {} })
  }

  /** tick: a line of the log; frame: the table it belongs to. */
  learn(tick, frame) {
    if (!frame || this.english) return
    let news = false
    const note = (group, category, id, name) => {
      const key = this.key(category, id)
      if (!key || !name || this.known[group][key] === name) return
      this.known[group][key] = name
      news = true
    }
    for (const { row, label } of tick.options) {
      const option = frame.options[row]
      if (!option || !NAMED[option.verb]) continue
      const name = option.card && nameOf(label)
      if (name && name !== label) note('cards', 'card', option.card.id, name.replace(/\+\d*$/, '')) // as it is without an upgrade
      if (option.foe) note('foes', 'monster', option.foe.id, foeOf(label))
    }
    if (news) this.save()
  }

  card(id) {
    return this.english ? this.title('cards', this.key('card', id), '.title') : this.known.cards[this.key('card', id)] || ''
  }

  foe(id) {
    if (!this.english) return this.known.foes[this.key('monster', id)] || ''
    const key = this.key('monster', id)
    return this.title('monsters', key, '.name') || this.title('monsters', key && key.replace(/_[A-Z]+$/, ''), '.name') // one of several parts
  }

  /** What the mod's catalogue says about a card, unupgraded: { type, cost, block, keywords, text }, or null. */
  facts(id) {
    const all = this.vocab('catalog.json')?.categories?.card
    const card = all && Object.hasOwn(all, id) && Array.isArray(all[id]) && all[id][0]
    if (!card) return null
    return { type: card.type, cost: card.energy_cost, block: card.gains_block === true, keywords: card.keywords || [], text: card.text || '' }
  }

  /** The number the mod has for something, like ('power', 'VULNERABLE_POWER'); null when there is no such thing. */
  number(category, key) {
    const at = (this.entries(category) || []).indexOf(key)
    return at < 0 ? null : at
  }

  /** The mod's own word for a number: it stays the same when an update counts anew. The first two are fillers. */
  key(category, id) {
    const key = id > 1 && this.entries(category)?.[id]
    return typeof key === 'string' ? key : null
  }

  entries(category) {
    const list = this.vocab('vocab.json')?.categories?.[category]?.entries
    return Array.isArray(list) ? list : null
  }

  title(table, key, end) {
    const name = key && this.vocab('fair-localization-eng.json')?.tables?.[table]?.[key + end]
    return typeof name === 'string' ? name : ''
  }

  /** One of the mod's files; big, so only when something in it is asked for. */
  vocab(name) {
    if (!this.vocabDir) return null
    if (!(name in this.files)) this.files[name] = this.read(path.join(this.vocabDir, name))
    return this.files[name]
  }

  read(file) {
    try { return JSON.parse(this.fs.readFileSync(file, 'utf8')) } catch { return null }
  }

  save() {
    const file = path.join(this.dataDir, FILE)
    try {
      this.fs.mkdirSync(this.dataDir, { recursive: true })
      this.fs.writeFileSync(file + '.part', JSON.stringify(this.known))
      this.fs.renameSync(file + '.part', file)
    } catch {} // she knows them until she is closed, and learns them again
  }
}

const strings = (names) => Object.fromEntries(Object.entries(names || {}).filter(([, name]) => typeof name === 'string'))

module.exports = { Names }
