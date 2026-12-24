'use strict'

const BANKS = { ojousama: require('./ojousama'), dragon: require('./dragon'), whale: require('./whale'), plain: require('./plain') }

const MIN = 60 * 1000
const FRESH = 12 * MIN // no line twice within this, if there is another one …
const AGAIN = 6 * MIN // … and never within this: then a face has to do
const CATCHPHRASE = 5 * MIN // and no catchphrase twice within this, whatever the line around it
const CATCHPHRASES = [/基米|Jackpot/, /谁来都一样|nobody could/i, /启动|got going/, /鬼抽/, /神抽/, /战损/, /死战不退/, /抉择/, /发牌员/, /右上角/, /好牌多/, /格挡条/, /美容觉/, /颗秒/]
// Whoever has no words for the rare ones says what fits the ordinary one.
const ORDINARY = { resume: 'start', reload: 'start', felled: 'won', otk: 'won', streak: 'won', bled: 'rough', hunter: 'elite', thirsty: 'potion', splurge: 'buy', diligent: 'smith', twin: 'pick' }
const MOODS = { '↑': 'up', '↓': 'down' }
const WEIGHT = { plain: 1, person: 2, mood: 2, catchphrase: 3 }

const bankOf = (character) => (Object.hasOwn(BANKS, character.id) ? BANKS[character.id] : BANKS.plain)
const languageOf = (lang) => (lang === 'en' ? 'en' : 'zh')
const catchphrasesIn = (text) => CATCHPHRASES.filter((phrase) => phrase.test(text))

/** Finds her words for what happened, and remembers them so that she doesn't repeat herself. */
class Lines {
  constructor({ now, random }) {
    Object.assign(this, { now, random })
    this.saidAt = new Map() // a line or a catchphrase -> when
    this.last = null // the line before
  }

  /**
   * One line, or '' when there is nothing fitting that she hasn't said just now. key: what happened; who: 'she' | 'you' | null;
   * mood: 'up' | 'down' | null; vars: what may fill the blanks. Lines with a blank we can't fill are left out.
   */
  pick({ character, lang, key: what, who, mood, vars }) {
    const bank = bankOf(character)[languageOf(lang)]
    const key = bank[what] || bank[what + 'You'] || bank[what + 'She'] ? what : ORDINARY[what]
    const person = who && bank[key + (who === 'she' ? 'She' : 'You')]
    const known = { ...vars, me: character.me }
    const lines = [...(bank[key] || []).map((raw) => ({ raw, weight: WEIGHT.plain })), ...(person || []).map((raw) => ({ raw, weight: WEIGHT.person }))]
      .filter(({ raw }) => raw !== this.last && (!MOODS[raw[0]] || MOODS[raw[0]] === mood))
      .filter(({ raw }) => [...raw.matchAll(/\{(\w+)\}/g)].every(([, name]) => known[name]))
      .filter(({ raw }) => catchphrasesIn(raw).every((phrase) => this.since(phrase) >= CATCHPHRASE))
    const fresh = lines.filter(({ raw }) => this.since(raw) >= FRESH)
    const chosen = fresh.length ? this.draw(fresh) : key === 'fight' ? null : this.oldest(lines) // mere chatter can wait
    if (!chosen) return ''
    const { raw } = chosen
    this.last = raw
    for (const said of [raw, ...catchphrasesIn(raw)]) this.saidAt.set(said, this.now())
    return raw.replace(/^[↑↓]/, '').replace(/\{(\w+)\}/g, (_, name) => known[name])
  }

  since(said) {
    return this.now() - (this.saidAt.get(said) ?? -Infinity)
  }

  oldest(lines) {
    const [first] = lines.sort((a, b) => this.since(b.raw) - this.since(a.raw))
    return first && this.since(first.raw) >= AGAIN ? first : null
  }

  draw(lines) {
    const weights = lines.map(({ raw, weight }) => weight * (MOODS[raw[0]] ? WEIGHT.mood : 1) * (catchphrasesIn(raw).length ? WEIGHT.catchphrase : 1))
    let at = this.random() * weights.reduce((sum, w) => sum + w, 0)
    return lines[weights.findIndex((w) => (at -= w) < 0)] || lines.at(-1)
  }
}

/** How she is to take what happened, for the AI: '' when it goes neither well nor badly. */
function spinOf({ character, lang, mood }) {
  const { up, down, slang } = bankOf(character).spin[languageOf(lang)]
  return [{ up, down }[mood], slang].filter(Boolean).join(lang === 'en' ? ' ' : '')
}

module.exports = { BANKS, ORDINARY, Lines, spinOf }
