'use strict'
// Plays a recorded evening again and shows what she would have said, for tuning LIMITS (events.js) and TALK (companion.js):
//   node tools/replay.js decisions-20261224.jsonl [--who she|you] [--talk quiet|normal|lively] [--as ojousama|dragon|whale]
const fs = require('node:fs')
const { parse } = require('../src/sts2')
const { GameCompanion, THINK } = require('../src/companion')
const { Lines } = require('../src/lines')

const BREAK = 10 * 60 * 1000 // longer than this and nobody was playing
const CHARACTERS = { ojousama: '本小姐', dragon: '我', whale: '本鱼' }

/** → { rows: [{ sec, type, mood, anim, text, ask }], minutes, perMinute, twice: how often two of a kind came in a row, chatter aside } */
function replay(lines, { who = 'you', talk = 'normal', as = 'ojousama', random = Math.random } = {}) {
  const ticks = lines.map(parse).filter(Boolean)
  let now = 0
  const her = new GameCompanion({ now: () => now, random, settings: () => ({ talk, ai: true }) })
  her.setPlayer(who)
  const book = new Lines({ now: () => now, random })
  const rows = []
  let played = 0
  const tell = (reactions) => {
    for (const { type, anim, line, vars, mood, ask } of reactions) {
      const text = line ? book.pick({ character: { id: as, me: CHARACTERS[as] }, lang: 'zh', key: line, who, mood, vars }) : ''
      if (text || anim) rows.push({ sec: (now - ticks[0].at) / 1000, type, mood, anim, text, ask })
    }
  }
  for (const tick of ticks) {
    const gap = now ? tick.at - now : 0
    if (gap < BREAK) played += gap
    if (gap > THINK && gap < BREAK) {
      now += THINK
      tell(her.ponder())
    }
    now = tick.at
    tell(her.push(tick))
  }
  const said = rows.filter((r) => r.text)
  const minutes = played / 60000
  return { rows, minutes, perMinute: minutes ? said.length / minutes : 0, twice: said.filter((r, i) => i && r.type !== 'fight' && r.type === said[i - 1].type).length }
}

module.exports = { replay }

if (require.main === module) {
  const [file, ...rest] = process.argv.slice(2)
  const options = Object.fromEntries(rest.flatMap((a, i) => (a.startsWith('--') ? [[a.slice(2), rest[i + 1]]] : [])))
  const lines = fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
  const { rows, minutes } = replay(lines, options)
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
  for (const { sec, type, mood, anim, text, ask } of rows) console.log(clock(sec).padStart(7), { up: '↑', down: '↓' }[mood] || ' ', type.padEnd(9), (anim || '').padEnd(9), text, ask ? '（+ AI）' : '')
  // Luck decides about cards: the numbers are the average of many evenings.
  const runs = Array.from({ length: 50 }, () => replay(lines, options))
  const mean = (key) => (runs.reduce((sum, r) => sum + r[key], 0) / runs.length).toFixed(2)
  console.log(`\n${lines.length} 个决定，${minutes.toFixed(1)} 分钟；平均每分钟 ${mean('perMinute')} 句，连着两句同类 ${mean('twice')} 次`)
}
