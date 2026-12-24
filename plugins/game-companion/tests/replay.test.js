'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { replay } = require('../tools/replay')

const at = (sec) => new Date(Date.UTC(2026, 11, 24, 12) + sec * 1000).toISOString()
const row = (sec, pwin, over = {}) => ({ t: at(sec), game: 'a-1', step: sec, kind: 'Map', pwin, top3: [{ row: 0, label: '路线 左', prob: 0.9 }], chosen: 0, chosen_label: '路线 左', agrees: true, ...over })
const LOG = [row(0, 0.6), row(60, 0.6), row(120, 0.4), {}, row(240, 0.6)]

test('a recorded evening played again, on its own clock', () => {
  const { rows, minutes, perMinute, twice } = replay(LOG, { who: 'she', random: () => 0 })
  assert.deepEqual(rows.map((r) => [r.sec, r.type, !!r.text]), [[0, 'start', true], [120, 'drop', true], [240, 'rise', true]])
  assert.equal(minutes, 4)
  assert.equal(perMinute, 0.75)
  assert.equal(twice, 0)
})

test('long thinking is played again too, when the user played', () => {
  const { rows } = replay([row(0, 0.6), row(60, 0.6)], { random: () => 0 })
  assert.deepEqual(rows.map((r) => [r.sec, r.type]), [[0, 'start'], [25, 'ponder']])
})

test('two of a kind in a row are counted, a long break is not', () => {
  const { twice, minutes } = replay([row(0, 0.9), row(100, 0.7), row(200, 0.5), row(200 + 3600, 0.5)], { random: () => 0 })
  assert.equal(twice, 1)
  assert.equal(minutes, 200 / 60)
})

test('faces without words are kept apart from what she says', () => {
  const { rows, perMinute } = replay([row(0, 0.6), row(6, 0.4)], { random: () => 0 })
  assert.deepEqual(rows.map((r) => [r.type, r.text]).at(-1), ['drop', ''])
  assert.equal(perMinute, 10)
})

test('from the command line', () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'replay.js'), path.join(__dirname, 'fixtures', 'sts2-sample.jsonl'), '--who', 'she', '--talk', 'lively'], { encoding: 'utf8' })
  assert.match(out, /start/)
  assert.match(out, /每分钟/)
})
