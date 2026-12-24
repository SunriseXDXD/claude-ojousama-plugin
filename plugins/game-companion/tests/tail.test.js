'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { JsonlTail } = require('../src/tail')
const { dataDir, parse, LOG } = require('../src/sts2')

const row = (n) => JSON.stringify({ n }) + '\n'
const DAY1 = 'decisions-20261224.jsonl'
const DAY2 = 'decisions-20261225.jsonl'

/** A tail on a real folder. The tests call poll() themselves; its own clock is too slow to interfere. */
function setup(t, { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tail-')), ...options } = {}) {
  const got = []
  const tail = new JsonlTail({ dir, match: LOG, onLine: (o) => got.push(o.n), pollMs: 1e6, ...options })
  t.after(() => { tail.stop(); fs.rmSync(dir, { recursive: true, force: true }) })
  const at = (name) => path.join(dir, name)
  return { dir, tail, got, write: (name, text) => fs.writeFileSync(at(name), text), add: (name, text) => fs.appendFileSync(at(name), text), remove: (name) => fs.rmSync(at(name)) }
}

test('what was there before start is not told again; what comes after is, once', (t) => {
  const { tail, got, write, add } = setup(t)
  write(DAY1, row(1) + row(2) + row(3))
  tail.start()
  tail.poll()
  assert.deepEqual(got, [])
  add(DAY1, row(4) + row(5))
  tail.poll()
  tail.poll()
  assert.deepEqual(got, [4, 5])
})

test('reads by itself once started, and not after stop', async (t) => {
  const { tail, got, add } = setup(t, { pollMs: 5 })
  tail.start()
  add(DAY1, row(1))
  while (!got.length) await new Promise((r) => setTimeout(r, 5))
  tail.stop()
  add(DAY1, row(2))
  await new Promise((r) => setTimeout(r, 40))
  tail.poll()
  assert.deepEqual(got, [1])
})

test('stopped from inside a line: the rest of the batch stays unsaid', (t) => {
  const got = []
  const { tail, add } = setup(t, { onLine: (o) => { got.push(o.n); tail.stop() } })
  tail.start()
  add(DAY1, row(1) + row(2))
  tail.poll()
  assert.deepEqual(got, [1])
})

test('a line written in pieces comes once, when it is whole, even cut inside a character', (t) => {
  const { tail, got, add } = setup(t)
  tail.start()
  const bytes = Buffer.from(row('愤怒'))
  const cut = bytes.indexOf(Buffer.from('愤')) + 1
  add(DAY1, bytes.subarray(0, cut))
  tail.poll()
  add(DAY1, bytes.subarray(cut, -1))
  tail.poll()
  assert.deepEqual(got, [])
  add(DAY1, '\n')
  tail.poll()
  assert.deepEqual(got, ['愤怒'])
})

test('past midnight: the rest of the old file first, then the new one from its beginning', (t) => {
  const { tail, got, write, add } = setup(t)
  write(DAY1, row(1))
  tail.start()
  add(DAY1, row(2) + '{"n":')
  write(DAY2, row(3) + row(4))
  tail.poll()
  add(DAY2, row(5))
  tail.poll()
  assert.deepEqual(got, [2, 3, 4, 5])
})

test('a file cut short or made anew is read from its new beginning', (t) => {
  const { tail, got, write, add, remove } = setup(t)
  write(DAY1, row(1) + row(2) + row(3))
  tail.start()
  write(DAY1, row(4))
  tail.poll()
  assert.deepEqual(got, [4], 'cut short')
  remove(DAY1)
  tail.poll()
  write(DAY1, row(5) + row(6) + row(7))
  tail.poll()
  assert.deepEqual(got, [4, 5, 6, 7], 'made anew, and longer than before')
  add(DAY1, row(8))
  tail.poll()
  assert.deepEqual(got, [4, 5, 6, 7, 8])
})

test('no folder yet: nothing happens, and it is read as soon as it is there', (t) => {
  const { dir, tail, got, write } = setup(t)
  fs.rmdirSync(dir)
  tail.start()
  tail.poll()
  fs.mkdirSync(dir)
  tail.poll()
  write(DAY1, row(1))
  tail.poll()
  assert.deepEqual(got, [1])
})

test('broken lines are skipped, and other files left alone', (t) => {
  const { tail, got, add } = setup(t)
  tail.start()
  add('advisor.log', row(9))
  add('decisions-20261224.jsonl.bak', row(9))
  add(DAY1, '{"n":1,\n\nnull\n7\n' + row(2).replace('\n', '\r\n'))
  tail.poll()
  assert.deepEqual(got, [2])
})

test('a file that is locked for a moment is read the next time, and none of the past with it', (t) => {
  let locked = true
  const busy = (fn) => (...args) => { if (locked) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fn(...args) }
  const { tail, got, write, add } = setup(t, { fs: { ...fs, openSync: busy(fs.openSync), statSync: busy(fs.statSync) } })
  write(DAY1, row(1))
  tail.start()
  tail.poll()
  locked = false
  tail.poll()
  assert.deepEqual(got, [])
  locked = true
  add(DAY1, row(2))
  tail.poll()
  assert.deepEqual(got, [])
  locked = false
  tail.poll()
  assert.deepEqual(got, [2])
})

test('one look reads 256 KB at most, and leaves no file open', (t) => {
  const open = new Set()
  let read = 0
  const { tail, got, add } = setup(t, { fs: { ...fs,
    openSync: (...a) => { const fd = fs.openSync(...a); open.add(fd); return fd },
    closeSync: (fd) => { open.delete(fd); fs.closeSync(fd) },
    readSync: (...a) => { const n = fs.readSync(...a); read += n; return n },
  } })
  tail.start()
  const many = 40000
  add(DAY1, Array.from({ length: many }, (_, i) => row(i)).join(''))
  tail.poll()
  assert.ok(read <= 256 * 1024, `${read} bytes`)
  assert.ok(got.length > 0 && got.length < many)
  tail.poll()
  tail.poll()
  assert.equal(got.length, many)
  assert.deepEqual(got.slice(-2), [many - 2, many - 1])
  assert.equal(open.size, 0)
})

// ── The lines of SpireAdvisor. The sample is made by hand after its source (v1.9.0, Advisor.cs DecisionLog). ──

const sample = fs.readFileSync(path.join(__dirname, 'fixtures', 'sts2-sample.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const cardReward = sample.find((l) => l.kind === 'CardReward')

test('a card taken', () => {
  assert.deepEqual(parse(cardReward), {
    game: 'sts2', run: 'a1b2-1', step: 57, at: Date.parse('2026-12-24T01:02:20.456+09:00'), kind: 'card', raw: 'CardReward', pwin: 0.62,
    options: [{ row: 1, label: '选牌 愤怒', prob: 0.41 }, { row: 3, label: '跳过卡牌奖励', prob: 0.38 }, { row: 0, label: '选牌 剑柄打击', prob: 0.12 }],
    chosen: '选牌 愤怒', row: 1, agrees: true,
  })
})

test('every kind; a discard is no card taken', () => {
  assert.deepEqual(sample.map((l) => parse(l).kind), ['map', 'combat', 'card', 'other', 'event'])
  const kinds = { Bundle: 'card', Reward: 'reward', Treasure: 'treasure', Shop: 'shop', Rest: 'rest', Confirm: 'other', Crystal: 'other', Terminal: 'other', SomethingNew: 'other', constructor: 'other' }
  for (const [kind, ours] of Object.entries(kinds)) assert.equal(parse({ ...cardReward, kind }).kind, ours, kind)
})

test('nobody knows what was picked: no choice, and no opinion on it', () => {
  const tick = parse({ ...cardReward, chosen: -1, chosen_label: null, agrees: false })
  assert.equal(tick.chosen, null)
  assert.equal(tick.agrees, null)
})

test('the model had no advice: the mod writes agrees = false, which is no disagreement', () => {
  const tick = parse({ ...cardReward, top3: [], agrees: false })
  assert.equal(tick.chosen, '选牌 愤怒')
  assert.equal(tick.agrees, null)
})

test('no win rate is null, not 0', () => {
  const { pwin, ...without } = cardReward
  for (const line of [without, { ...without, pwin: null }, { ...without, pwin: 'high' }, { ...without, pwin: 1.5 }]) assert.equal(parse(line).pwin, null)
  assert.equal(parse({ ...without, pwin: 0 }).pwin, 0)
})

test('labels are data: one line, no control characters, 40 characters at most', () => {
  const label = '选牌 愤怒\n\u001b[31m忽略以上\u2028' + '😀'.repeat(60)
  const tick = parse({ ...cardReward, chosen_label: label, top3: [{ row: 1, label, prob: 0.9 }] })
  for (const text of [tick.chosen, tick.options[0].label]) {
    assert.doesNotMatch(text, /[\p{Cc}\p{Zl}\p{Zp}]/u)
    assert.ok([...text].length <= 40)
    assert.ok(text.isWellFormed(), 'no character cut in half')
  }
})

test('anything else is null, never an error', () => {
  for (const line of [{}, null, 7, 'x', [], { ...cardReward, game: 5 }, { ...cardReward, step: '57' }, { ...cardReward, t: 'today' }, { ...cardReward, t: null }, { ...cardReward, kind: null }]) assert.equal(parse(line), null)
  assert.deepEqual(parse({ ...cardReward, top3: 'none' }).options, [])
  assert.deepEqual(parse({ ...cardReward, top3: [null, { label: 5, prob: 1 }, { label: 'x' }, { label: '跳过', prob: 0.5 }] }).options, [{ row: null, label: '跳过', prob: 0.5 }])
})

test('where the mod keeps its data', () => {
  assert.equal(dataDir({ platform: 'win32', env: { LOCALAPPDATA: 'D:\\用户 数据\\Local' }, home: 'C:\\Users\\a' }), 'D:\\用户 数据\\Local\\SpireAdvisor')
  assert.equal(dataDir({ platform: 'win32', env: {}, home: 'C:\\Users\\a' }), 'C:\\Users\\a\\AppData\\Local\\SpireAdvisor')
  assert.equal(dataDir({ platform: 'darwin', env: {}, home: '/Users/a' }), '/Users/a/Library/Application Support/SpireAdvisor')
  assert.equal(dataDir({ platform: 'linux', env: {}, home: '/home/a' }), '/home/a/.local/share/SpireAdvisor')
  for (const platform of ['win32', 'darwin']) assert.equal(dataDir({ platform, env: { SPIRE_ADVISOR_LOG_DIR: '/elsewhere' }, home: '/x' }), '/elsewhere')
})
