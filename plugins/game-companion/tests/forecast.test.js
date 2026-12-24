'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { parse, change } = require('../src/frame')
const { Names } = require('../src/names')
const { settle } = require('../src/forecast')

const FIXTURES = path.join(__dirname, 'fixtures')
const RUN = path.join(FIXTURES, 'real-run', 'frames', '955b6852-1')
const names = new Names({ dataDir: path.join(require('node:os').tmpdir(), 'never written'), vocabDir: path.join(FIXTURES, 'vocab'), lang: 'zh' })
const relic = (key) => names.number('relic', key)
const frames = fs.readdirSync(RUN).sort().map((name) => parse(fs.readFileSync(path.join(RUN, name))))
const real = (step) => frames.find((f) => f.step === step)
const settled = (frame) => settle(frame, relic).turn

const RELICS = 6 // the table
const melt = (frame, key, flags = 6) => {
  const { cols, rows, cells } = frame.tables.relics
  const row = Array.from({ length: rows }, (_, i) => i).find((i) => cells[i * cols + 3] === relic(key))
  return change(frame, (put) => put('relics', row, RELICS, flags))
}

test('what it says is what it costs: every end of a turn in the real run', () => {
  // The mod still counted on two relics that had melted: it said 6 here.
  assert.equal(real(224).turn.lossNow, 6)
  assert.equal(settled(real(224)).lossNow, 12)
  assert.equal(real(224).me.hp - real(225).me.hp, 12)
})

test('nothing melted that matters: as the mod has it', () => {
  for (const step of [169, 170, 177, 180]) {
    const frame = real(step)
    assert.equal(settle(frame, relic), frame, String(step))
  }
})

test('a relic that gives block to who has none: not once it has melted, and only then', () => {
  const frame = real(414)
  const turn = settled(frame)
  assert.deepEqual([frame.turn.incoming, frame.turn.block, frame.turn.lossNow, turn.lossNow, turn.lossMin], [17, 0, 11, 17, frame.turn.lossMin])
  assert.ok(turn.diesNow && turn.diesAnyway)
  assert.equal(settled(melt(frame, 'ORICHALCUM', 2)).lossNow, 11, 'still whole')
})

test('dying is worked out anew, too', () => {
  const frame = change(real(414), (put) => { put('me', 0, 5, 14); put('turn', 0, 1, 14); put('turn', 0, 10, 8) })
  assert.equal(frame.turn.diesNow, false)
  assert.equal(settled(frame).diesNow, true)
  assert.equal(settled(frame).diesAnyway, false)
})

test('no more than 20 a turn: not once that has melted', () => {
  const hit = change(real(414), (put) => { put('turn', 0, 3, 45); put('turn', 0, 7, 20); put('turn', 0, 9, 20); put('me', 0, 5, 60); put('turn', 0, 1, 60); put('turn', 0, 10, 8) })
  assert.equal(settled(hit).lossNow, 45)
  assert.equal(settled(hit).lossMin, 45 - hit.turn.blockReachable)
  const whole = melt(melt(hit, 'BEATING_REMNANT', 2), 'ORICHALCUM', 2)
  assert.equal(settle(whole, relic), whole)
})

test('when the numbers can\'t be brought together, nothing is known', () => {
  const odd = change(real(414), (put) => put('turn', 0, 7, 9))
  assert.deepEqual([settled(odd).unknown, settled(odd).diesNow, settled(odd).diesAnyway], [true, false, false])
  // Without the mod's words nobody knows what has melted.
  assert.equal(settle(real(414), () => null).turn.unknown, true)
  assert.equal(settle(real(169), () => null).turn.unknown, true, 'one has melted by then')
  assert.equal(settle(real(30), () => null), real(30), 'not in a fight')
})

test('a relic nobody can work out by hand', () => {
  const { cols } = real(414).tables.relics
  assert.ok(cols > RELICS)
  const clasp = change(real(414), (put) => put('relics', 0, 3, relic('CLOAK_CLASP')))
  assert.equal(settled(clasp).unknown, false, 'whole: the mod knows best')
  assert.equal(settled(change(clasp, (put) => put('relics', 0, RELICS, 6))).unknown, true)
})
