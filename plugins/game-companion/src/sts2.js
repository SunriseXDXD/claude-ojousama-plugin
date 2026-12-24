'use strict'
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { WEIGHTS } = require('./weights')

// Slay the Spire 2, seen through what the SpireAdvisor mod (v1.9.0) writes down.

const LOG = /^decisions-\d{8}\.jsonl$/
const LABEL = 40 // characters
const RECORD = ['log_decisions', 'dump_frames'] // the mod's settings: every choice, and what the table looked like
const BACKUP = '.ojousama-bak'

const KINDS = new Map(Object.entries({
  Combat: 'combat', CardReward: 'card', Bundle: 'card', Reward: 'reward', Treasure: 'treasure', Map: 'map', Event: 'event', Shop: 'shop', Rest: 'rest',
})) // the rest is 'other', CardSelect too: it also means discarding, upgrading and removing

/** Where the mod writes its logs. */
function dataDir({ platform, env, home }) {
  if (env.SPIRE_ADVISOR_LOG_DIR) return env.SPIRE_ADVISOR_LOG_DIR
  if (platform === 'win32') return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local'), 'SpireAdvisor')
  return path.posix.join(home, ...(platform === 'darwin' ? ['Library', 'Application Support'] : ['.local', 'share']), 'SpireAdvisor')
}

/** Names from the game are data: one short line. */
const clean = (text) => [...text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()].slice(0, LABEL).join('')

const rowOf = (n) => (Number.isInteger(n) && n >= 0 ? n : null)

/** One line of the log as a tick; null when it isn't one. row: which of the things that could be done, as the saved table counts them. raw: the kind in the mod's words. */
function parse(line) {
  const { t, game, step, kind, pwin, top3, chosen, chosen_label: label, agrees } = line || {}
  const at = typeof t === 'string' ? Date.parse(t) : NaN
  if (typeof game !== 'string' || !game || typeof kind !== 'string' || !Number.isInteger(step) || Number.isNaN(at)) return null
  const options = (Array.isArray(top3) ? top3 : [])
    .filter((o) => typeof o?.label === 'string' && Number.isFinite(o.prob))
    .map((o) => ({ row: rowOf(o.row), label: clean(o.label), prob: o.prob }))
  const known = chosen >= 0 && typeof label === 'string'
  return {
    game: 'sts2',
    run: game,
    step,
    at,
    kind: KINDS.get(kind) || 'other',
    raw: kind,
    pwin: Number.isFinite(pwin) && pwin >= 0 && pwin <= 1 ? pwin : null,
    options,
    chosen: known ? clean(label) : null,
    row: known ? rowOf(chosen) : null,
    // Without advice the mod writes false: that is nobody's disagreement.
    agrees: known && options.length && typeof agrees === 'boolean' ? agrees : null,
  }
}

/** Every start of the mod writes one such line; the last one counts. */
function lastStart(log) {
  const line = log.split('\n').findLast((l) => / SpireAdvisor \S+ init: mod dir /.test(l))
  const found = line && line.match(/ SpireAdvisor (\S+) init: mod dir (.*?), (data dir .*, )?config (?=[A-Za-z]:|\/|\\)(.*), server (\S*)/)
  // The versions that don't name a data folder can't run the models by themselves.
  if (!found) return null
  const [, port] = /^(?:127\.0\.0\.1|localhost):(\d+),?$/.exec(found[5]) || []
  return { version: found[1], modDir: found[2], old: !found[3], configPath: found[4], port: Number(port) || null }
}

/**
 * How far the user has come, and so what is next:
 * 'mod' (never seen it run) or 'old' (needs a newer one) → 'run-once' (no settings yet) → 'weights' (no model for this character) → 'log' (it keeps no record, or only half of it) → 'ready'.
 * vocabDir: the mod's words; port: where its model answers, on this computer. Null when we don't know.
 * ours: it was us who had the mod save the tables, so clearing them away is up to us too.
 */
function setup({ dir, character, fs = require('node:fs') }) {
  const attempt = (fn, otherwise) => { try { return fn() } catch { return otherwise } }
  const read = (file) => attempt(() => fs.readFileSync(file, 'utf8'), null)
  const log = read(path.join(dir, 'advisor.log'))
  const start = log === null ? null : lastStart(log)
  const text = start ? read(start.configPath) : null
  const config = attempt(() => JSON.parse(text), null) || {} // damaged: the mod uses its defaults then
  const models = (typeof config.models_dir === 'string' && config.models_dir.trim()) || path.join(dir, 'models')

  const files = []
  for (const folder of start ? [models, path.join(start.modDir, 'models')] : []) {
    for (const name of attempt(() => fs.readdirSync(folder), [])) {
      if (!/\.pt$/i.test(name)) continue
      if (attempt(() => fs.statSync(path.join(folder, name)).size, 0)) files.push(name.toUpperCase())
    }
  }
  const characters = WEIGHTS.map((w) => w.id).filter((id) => files.some((name) => name.startsWith(id + '-')))
  const recording = RECORD.every((key) => config[key] === true)
  const ours = attempt(() => JSON.parse(read(start.configPath + BACKUP)).dump_frames !== true, false)
  const step = log === null ? 'mod' : start && start.old ? 'old' : text === null ? 'run-once' : !characters.includes(character) ? 'weights' : !recording ? 'log' : 'ready'
  return { step, version: start ? start.version : null, configPath: start ? start.configPath : null, vocabDir: start ? path.join(start.modDir, 'vocab') : null, port: start ? start.port : null, recording, ours, characters, models }
}

/** Has the mod keep its record. The game must be closed: it reads this file when it starts and writes all of it back. */
function enableRecord(configPath, { fs = require('node:fs') } = {}) {
  const part = configPath + '.ojousama-part'
  try {
    const text = fs.readFileSync(configPath, 'utf8')
    const config = JSON.parse(text)
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('not an object')
    // In the text, not by writing the whole thing anew: everything else stays as it is, to the letter.
    let next = text
    for (const key of RECORD) {
      if (key in config && config[key] !== true) next = next.replace(new RegExp(`("${key}"\\s*:\\s*)[^,}\\s]+`), '$1true')
    }
    const missing = RECORD.filter((key) => !(key in config)).map((key) => `"${key}": true`)
    if (missing.length) next = next.replace('{', '{ ' + missing.join(', ') + (Object.keys(config).length ? ',' : ''))
    const wanted = { ...config, ...Object.fromEntries(RECORD.map((key) => [key, true])) }
    if (!isDeepStrictEqual(JSON.parse(next), wanted)) throw new Error("can't change " + RECORD.join(' and '))
    fs.copyFileSync(configPath, configPath + BACKUP)
    fs.writeFileSync(part, next)
    fs.renameSync(part, configPath)
    return { ok: true }
  } catch (e) {
    fs.rmSync(part, { force: true })
    return { ok: false, error: e.message }
  }
}

module.exports = { LOG, dataDir, parse, setup, enableRecord }
