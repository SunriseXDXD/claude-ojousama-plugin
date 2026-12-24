'use strict'

// What the table looked like at one decision, as the mod saves it: 32-bit integers, little-endian. A header, some values
// for everything, a directory of 16 tables with their data, then further tables, each with its own line of the directory
// in front. The names of the columns are in the mod's server/spire/schema.py.

const MAGIC = 0x424f5053
const VERSION = 1
const HEAD = { MAGIC: 0, VERSION: 1, STEP: 6, BYTES: 7, TABLES: 8 }
const ALL = { KIND: 16, ACT: 24, FLOOR: 27, FIGHTING: 35, ROUND: 36 }
const DIRECTORY = 80 // where it starts
const FIXED = 16 // tables in it
const ENTRY = 5 // id, rows, columns, where (in bytes), checksum
const MAX_TABLES = 64

const KINDS = [null, 'map', 'combat', 'select', 'reward', 'card', 'event', 'shop', 'rest', 'treasure', 'confirm', 'bundle', 'crystal']
const VERBS = [null, 'end', 'undo', 'play', 'drink', 'discard', 'go', 'select', 'confirm', 'cancel', 'skip', 'choose', 'take', 'proceed', 'open']
// The tables that are looked into: which one it is, and how many columns it needs to have.
const NEEDED = {
  me: [0, 29], cards: [1, 22], vars: [2, 6], creatures: [3, 9], powers: [4, 3], intents: [5, 9], relics: [6, 9], potions: [7, 4], nodes: [10, 4],
  options: [12, 9], actions: [15, 5], turn: [17, 11], foes: [18, 5], routes: [19, 8],
}
const NAMES = new Map(Object.entries(NEEDED).map(([name, [id]]) => [id, name]))

const ENEMY = 3
const HAND = 1
const OWNED = 1
const MELTED = 4
const DECK = 6
const TURN = { DIES_NOW: 1, DIES_ANYWAY: 2, UNKNOWN: 4 }
const FOE = { KILL: 1, HP_HIDDEN: 4 }

/** FNV-1a over the bytes, as the mod does it. */
function checksum(cells) {
  let hash = 0x811c9dc5
  for (const byte of new Uint8Array(cells.buffer, cells.byteOffset, cells.byteLength)) hash = Math.imul(hash ^ byte, 0x01000193)
  return hash | 0
}

/** The file as a header and its tables; null when anything about it isn't as it should be. */
function read(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length % 4 || bytes.length < (DIRECTORY + FIXED * ENTRY) * 4) return null
  const words = new Int32Array(new Uint8Array(bytes).buffer) // a copy: a piece of a pool may start anywhere
  const count = words[HEAD.TABLES]
  if (words[HEAD.MAGIC] !== MAGIC || words[HEAD.VERSION] !== VERSION || words[HEAD.BYTES] !== bytes.length || count < FIXED || count > MAX_TABLES) return null

  const start = DIRECTORY + FIXED * ENTRY
  const tables = {}
  let at = start
  let before = -1
  for (let i = 0; i < count; i++) {
    const entry = i < FIXED ? DIRECTORY + i * ENTRY : at
    if (i >= FIXED) at += ENTRY
    if (at > words.length) return null
    const [id, rows, cols, where, sum] = words.subarray(entry, entry + ENTRY)
    if (id <= before || rows < 0 || cols < 1 || cols > 256 || where !== at * 4 || at + rows * cols > words.length) return null
    const cells = words.slice(at, at + rows * cols)
    if (checksum(cells) !== sum) return null
    tables[NAMES.get(id) || id] = { entry, at, rows, cols, cells }
    before = id
    at += rows * cols
  }
  if (at !== words.length) return null
  for (const [name, [, cols]] of Object.entries(NEEDED)) if (!tables[name] || tables[name].cols < cols) return null
  return { words, tables }
}

const rowsOf = ({ rows, cols, cells }) => Array.from({ length: rows }, (_, i) => cells.subarray(i * cols, (i + 1) * cols))

/**
 * → { step, kind, fighting, act, floor, round, me, turn, hand, deck, foes, options, map, routes, tables }, or null: not whole, or
 * of a version we don't know. turn is null outside of a fight. What can't be seen is null, never 0.
 */
function parse(bytes) {
  const file = read(bytes)
  if (!file) return null
  const { words, tables } = file
  const [seat] = rowsOf(tables.me)
  const kind = KINDS[words[ALL.KIND]] || 'other'
  if (!seat) return null

  const cards = rowsOf(tables.cards).map((c, row) => ({ row, zone: c[0], count: c[3], id: c[4], upgrade: c[5], cost: c[6], playable: c[0] === HAND && !!(c[18] & 1) }))
  const summary = rowsOf(tables.turn)[0]
  const turn = summary && {
    hp: summary[1], block: summary[2], incoming: summary[3], endBlock: summary[4], endDamage: summary[5], endLoss: summary[6], lossNow: summary[7], blockReachable: summary[8], lossMin: summary[9],
    diesNow: !!(summary[10] & TURN.DIES_NOW), diesAnyway: !!(summary[10] & TURN.DIES_ANYWAY), unknown: !!(summary[10] & TURN.UNKNOWN),
  }
  const powers = rowsOf(tables.powers)
  const outlook = new Map(rowsOf(tables.foes).map((f) => [f[0], f]))
  const foes = rowsOf(tables.creatures).flatMap((c, row) => {
    if (c[0] !== ENEMY || !c[8]) return []
    const [, toKill, reach, incoming, flags] = outlook.get(row) || [row, -1, 0, -1, 0]
    return [{
      row, pos: c[2], id: c[3], hp: c[4], maxHp: c[5], block: c[7],
      toKill: flags & FOE.HP_HIDDEN || toKill < 0 ? null : toKill,
      reach,
      canKill: !!(flags & FOE.KILL),
      // Somebody can't be read, and it doesn't say who: it may be anyone who doesn't seem to do anything.
      incoming: incoming < 0 || (turn && turn.unknown && incoming === 0) ? null : incoming,
      powers: powers.filter((p) => p[0] === row).map((p) => ({ id: p[1], amount: p[2] })),
    }]
  })
  const vars = rowsOf(tables.vars)
  const relics = rowsOf(tables.relics).filter((r) => r[1] === OWNED).map((r) => ({ id: r[3], melted: !!(r[6] & MELTED), amount: r[8] > 0 && vars[r[7]] ? vars[r[7]][4] : 0 }))
  const map = rowsOf(tables.nodes).map((n, row) => ({ row, y: n[0], x: n[1], type: n[2], open: n[3] === 1 }))
  const choices = rowsOf(tables.options).map((o) => ({ key: o[3], price: o[5], card: o[7] === NEEDED.cards[0] ? cards[o[8]] || null : null }))
  const options = rowsOf(tables.actions).map(([verb, , table, row, target]) => {
    const from = (name, list) => (table === NEEDED[name][0] && list[row]) || null
    const choice = from('options', choices)
    return {
      verb: VERBS[verb] || 'other',
      card: from('cards', cards) || (choice && choice.card),
      foe: foes.find((f) => f.row === target) || null,
      node: from('nodes', map),
      key: choice && choice.key,
      price: choice && choice.price,
    }
  })

  return {
    step: words[HEAD.STEP], kind, fighting: words[ALL.FIGHTING] === 1, act: words[ALL.ACT], floor: words[ALL.FLOOR], round: words[ALL.ROUND],
    me: { row: seat[2], hp: seat[5], maxHp: seat[6], block: seat[7], gold: seat[8], energy: seat[10], maxEnergy: seat[11], deck: seat[18], played: seat[24], drawn: seat[28] },
    turn: turn || null,
    hand: cards.filter((c) => c.zone === HAND),
    deck: cards.filter((c) => c.zone === DECK),
    foes, relics, options, map,
    routes: rowsOf(tables.routes).map((r) => ({ node: r[0], rest: r[2], shop: r[3], elitesToRest: r[4], elitesToBoss: r[6] })),
    tables,
    words,
  }
}

/** The file again, with what is in the tables now. */
function pack({ words, tables }) {
  const file = words.slice()
  for (const { entry, at, cells } of Object.values(tables)) {
    file.set(cells, at)
    file[entry + ENTRY - 1] = checksum(cells)
  }
  return Buffer.from(file.buffer)
}

/** Another table: this one with what `edit(put)` changes in it, by put(table, row, column, value). The old one stays as it is. */
function change(frame, edit) {
  const tables = Object.fromEntries(Object.entries(frame.tables).map(([name, table]) => [name, { ...table, cells: table.cells.slice() }]))
  edit((name, row, col, value) => {
    const table = tables[name]
    if (!table || !(row >= 0 && row < table.rows && col >= 0 && col < table.cols)) throw new Error(`no such cell: ${name} ${row} ${col}`)
    table.cells[row * table.cols + col] = value
  })
  return parse(pack({ words: frame.words, tables }))
}

module.exports = { parse, pack, change }
