'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Frames } = require('../src/frames')

const RUN = '3868e978-1'
const SAMPLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'frames', 'low-0.bin'))

/** A data folder as the mod leaves it. put(run, name, step) writes one file and returns what is in it. */
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frames-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  let mark = 0
  const put = (run, name, step = 1, at) => {
    const bytes = Buffer.from(SAMPLE)
    bytes.writeInt32LE(step, 6 * 4)
    bytes.writeInt32LE(++mark, 14 * 4) // no two alike
    const file = path.join(dir, 'frames', run, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes)
    if (at) fs.utimesSync(file, at, at)
    return bytes
  }
  const has = (run) => fs.existsSync(path.join(dir, 'frames', run)) && fs.readdirSync(path.join(dir, 'frames', run)).sort()
  return { dir, put, has }
}
/** node:fs that remembers which files were read. */
function watched(over = {}) {
  const read = []
  return { ...fs, readFileSync: (file, ...a) => { read.push(path.basename(file)); return fs.readFileSync(file, ...a) }, ...over, read }
}

// ── Finding the table of a decision ──

test('what came of a decision: the first table of the step after it, whatever kind that is', (t) => {
  const { dir, put } = folder(t)
  put(RUN, '00011-Combat.bin', 7)
  const first = put(RUN, '00012-Reward-auto.bin', 8)
  put(RUN, '00013-Map.bin', 8)
  put(RUN, '00014-Reward.bin', 8)
  const frames = new Frames({ dir })
  assert.ok(frames.next(RUN, 7).equals(first))
  assert.equal(frames.next(RUN, 8), null)
  assert.equal(frames.next('../elsewhere', 7), null)
  for (let i = 15; i < 60; i++) put(RUN, `000${i}-Combat.bin`, i)
  assert.equal(frames.next(RUN, 7), null, 'long ago')
})

test('of a glance at the map, a step the mod did by itself and the decision, it is the decision', (t) => {
  const { dir, put } = folder(t)
  put(RUN, '00011-Combat.bin', 7)
  const right = put(RUN, '00012-Combat.bin', 8)
  put(RUN, '00013-Map.bin', 8)
  put(RUN, '00014-Combat-auto.bin', 8)
  put(RUN, '00015-Combat.bin', 9)
  const frames = new Frames({ dir })
  assert.ok(frames.find(RUN, 8, 'Combat').equals(right))
  assert.equal(frames.find(RUN, 8, 'Rest'), null)
  assert.equal(frames.find(RUN, 10, 'Combat'), null)
  assert.equal(frames.find('3868e978-2', 8, 'Combat'), null)
})

test('two of the same kind for one step: the later one, by number and not by letter', (t) => {
  const { dir, put } = folder(t)
  put(RUN, '99999-Map.bin', 5)
  const later = put(RUN, '100000-Map.bin', 5)
  assert.ok(new Frames({ dir }).find(RUN, 5, 'Map').equals(later))
})

test('it looks at the newest 20 and no further', (t) => {
  const { dir, put } = folder(t)
  for (let i = 1; i <= 30; i++) put(RUN, `${String(i).padStart(5, '0')}-Combat.bin`, i)
  const eyes = watched()
  const frames = new Frames({ dir, fs: eyes })
  assert.ok(frames.find(RUN, 11, 'Combat'))
  assert.equal(eyes.read.length, 20)
  eyes.read.length = 0
  assert.equal(frames.find(RUN, 10, 'Combat'), null)
  assert.equal(eyes.read.length, 20)
})

test('an empty file, a scrap or a locked one is passed over', (t) => {
  const { dir, put } = folder(t)
  const right = put(RUN, '00001-Combat.bin', 4)
  for (const [name, body] of [['00002-Combat.bin', ''], ['00003-Combat.bin', 'SPOB']]) fs.writeFileSync(path.join(dir, 'frames', RUN, name), body)
  put(RUN, '00004-Combat.bin', 4)
  const eyes = watched({ readFileSync: (file, ...a) => { if (/00004/.test(file)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fs.readFileSync(file, ...a) } })
  assert.ok(new Frames({ dir, fs: eyes }).find(RUN, 4, 'Combat').equals(right))
})

test('the name of the run comes from a file: it leads nowhere else', (t) => {
  const { dir, put } = folder(t)
  put('.', '00001-Combat.bin', 1)
  put('../elsewhere', '00001-Combat.bin', 1)
  const frames = new Frames({ dir })
  for (const run of ['.', '..', '../elsewhere', '', 'aa-1', null, undefined]) assert.equal(frames.find(run, 1, 'Combat'), null)
})

test('nothing saved, everything as before', (t) => {
  const { dir } = folder(t)
  const frames = new Frames({ dir })
  assert.equal(frames.find(RUN, 1, 'Combat'), null)
  assert.doesNotThrow(() => frames.tidy(RUN))
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('a real run: every decision leads to its table, seen from the moment the log tells of it', () => {
  const dir = path.join(__dirname, 'fixtures', 'real-run')
  const rows = fs.readFileSync(path.join(dir, 'decisions-20261224.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const run = path.join(dir, 'frames', rows[0].game)
  const stepOf = new Map(fs.readdirSync(run).map((name) => [name, fs.readFileSync(path.join(run, name)).readInt32LE(6 * 4)]))
  assert.equal(rows.length, 62)
  for (const { game, step, kind } of rows) {
    // The mod writes a decision down when the next one is on the screen.
    const frames = new Frames({ dir, fs: { ...fs, readdirSync: () => [...stepOf.keys()].filter((name) => stepOf.get(name) <= step + 1) } })
    const [right, ...more] = [...stepOf.keys()].filter((name) => stepOf.get(name) === step && name.endsWith(`-${kind}.bin`))
    assert.equal(more.length, 0)
    assert.ok(frames.find(game, step, kind)?.equals(fs.readFileSync(path.join(run, right))), `${step} ${kind}`)
  }
})

// ── Keeping the last three runs ──

const day = (n) => new Date(Date.UTC(2026, 0, n))

test('the last three runs stay, by when they were played and not by name', (t) => {
  const { dir, put, has } = folder(t)
  put('ffffffff-1', '00001-Map.bin', 1, day(1))
  put('eeeeeeee-1', '00001-Map.bin', 1, day(1)) // begun long ago, played until yesterday
  put('eeeeeeee-1', '00002-Map.bin', 2, day(4))
  put('00000000-1', '00001-Map.bin', 1, day(2))
  put('00000000-2', '00001-Map.bin', 1, day(3))
  put(RUN, '00001-Map.bin', 1, day(5))
  new Frames({ dir }).tidy(RUN)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'frames')).sort(), ['00000000-2', RUN, 'eeeeeeee-1'])
  assert.deepEqual(has('eeeeeeee-1'), ['00001-Map.bin', '00002-Map.bin'])
})

test('the run that is on stays, even when its files look the oldest or are still to come', (t) => {
  const { dir, put, has } = folder(t)
  put(RUN, '00001-Map.bin', 1, day(1))
  for (const n of [2, 3, 4]) put(`aaaaaaaa-${n}`, '00001-Map.bin', 1, day(n))
  const frames = new Frames({ dir })
  frames.tidy(RUN)
  assert.deepEqual([RUN, 'aaaaaaaa-4', 'aaaaaaaa-3', 'aaaaaaaa-2'].map((run) => !!has(run)), [true, true, true, false])
  frames.tidy('bbbbbbbb-1')
  assert.deepEqual([RUN, 'aaaaaaaa-4', 'aaaaaaaa-3'].map((run) => !!has(run)), [false, true, true])
})

test('what the mod did not save stays: other folders, other files, links', (t) => {
  const { dir, put, has } = folder(t)
  for (const n of [2, 3, 4]) put(`aaaaaaaa-${n}`, '00001-Map.bin', 1, day(n))
  for (const name of ['my best run', 'aaaaaaaa', 'aaaaaaaa-1-copy', 'AAAAAAAA-x', 'baaaaaaaa-1']) put(name, '00001-Map.bin', 1, day(1))
  put('cccccccc-1', '00001-Map.bin', 1, day(1))
  put('cccccccc-1', 'notes.txt', 1, day(1))
  put('cccccccc-1', 'kept/00001-Map.bin', 1, day(1))
  put('../elsewhere', '00001-Map.bin', 1, day(1))
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(dir, 'frames', 'dddddddd-1'), 'junction')
  fs.writeFileSync(path.join(dir, 'frames', 'eeeeeeee-1'), 'a file by such a name')
  new Frames({ dir }).tidy('aaaaaaaa-4')
  for (const name of ['my best run', 'aaaaaaaa', 'aaaaaaaa-1-copy', 'AAAAAAAA-x', 'baaaaaaaa-1', 'aaaaaaaa-2', 'aaaaaaaa-3', 'aaaaaaaa-4', 'dddddddd-1']) assert.deepEqual(has(name), ['00001-Map.bin'], name)
  assert.deepEqual(has('cccccccc-1'), ['kept', 'notes.txt'])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'frames', 'cccccccc-1', 'kept')), ['00001-Map.bin'])
  assert.ok(fs.existsSync(path.join(dir, 'frames', 'eeeeeeee-1')))
})

test('a file that is in use stops nothing: the rest goes, and it goes the next time', (t) => {
  const { dir, put, has } = folder(t)
  for (const n of [1, 2, 3, 4, 5]) put(`aaaaaaaa-${n}`, '00001-Map.bin', 1, day(n))
  put('aaaaaaaa-1', '00002-Map.bin', 2, day(1))
  let busy = true
  const frames = new Frames({ dir, fs: { ...fs, unlinkSync: (file) => { if (busy && /aaaaaaaa-1.00001/.test(file)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); fs.unlinkSync(file) } } })
  frames.tidy('aaaaaaaa-5')
  assert.deepEqual([has('aaaaaaaa-1'), has('aaaaaaaa-2')], [['00001-Map.bin'], false])
  busy = false
  frames.tidy('aaaaaaaa-5')
  assert.equal(has('aaaaaaaa-1'), false)
})
