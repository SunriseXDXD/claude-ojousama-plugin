'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { parse, pack, change } = require('../src/frame')

const MADE = path.join(__dirname, 'fixtures', 'frames')
const REAL = path.join(__dirname, 'fixtures', 'real-run')
const RUN = path.join(REAL, 'frames', '955b6852-1')
const EXPECTED = JSON.parse(fs.readFileSync(path.join(MADE, 'expected.json'), 'utf8'))
const made = (name) => fs.readFileSync(path.join(MADE, name + '.bin'))
const files = [...Object.keys(EXPECTED).map((name) => path.join(MADE, name + '.bin')), ...fs.readdirSync(RUN).map((name) => path.join(RUN, name))]

const VERB = { 结束回合: 'end', 打出: 'play', 喝下: 'drink', 丢弃: 'discard', 路线: 'go', 选牌: 'take', 升级: 'select', 确认选择: 'confirm', 取消: 'cancel', 跳过遗物: 'skip', 打开宝箱: 'open', 离开火堆: 'proceed', 继续: 'proceed' } // the rest is 'choose'

test('what is on the table, read out of the handmade ones', () => {
  for (const [name, wanted] of Object.entries(EXPECTED)) {
    const frame = parse(made(name))
    assert.equal(frame.options.length, wanted.rows.length, name)
    if (!wanted.toKill) continue
    assert.deepEqual([frame.turn.incoming, frame.turn.lossNow, frame.turn.blockReachable, frame.turn.lossMin], [wanted.incoming, wanted.hpLossNow, wanted.blockReachable, wanted.hpLossMin], name)
    assert.deepEqual(frame.foes.map((f) => f.toKill), wanted.toKill, name)
    assert.deepEqual(frame.foes.map((f) => f.reach), wanted.reach, name)
  }
})

test('her own side, the enemies, and what can be done', () => {
  const { me, foes, hand, options, turn, kind, round } = parse(made('two'))
  assert.equal(kind, 'combat')
  assert.ok(round >= 1)
  assert.equal(me.maxHp, 77)
  assert.equal(turn.hp, me.hp)
  assert.equal(hand.length, 5)
  assert.ok(hand.every((c) => c.id > 1 && c.playable))
  assert.deepEqual(foes.map((f) => [f.hp, f.incoming]), [[12, 14], [50, 4]])
  assert.equal(foes[0].id, foes[1].id)
  assert.notEqual(foes[0].pos, foes[1].pos)
  assert.deepEqual(options.map((o) => o.verb), ['end', 'play', 'play', 'play', 'play', 'play', 'play', 'play'])
  assert.deepEqual([options[0].card, options[0].foe], [null, null])
  assert.deepEqual([options[1].foe.pos, options[2].foe.pos], [foes[0].pos, foes[1].pos])
  assert.equal(options[1].card.id, options[2].card.id)
  assert.equal(options[3].foe, null)
})

test('a map: which places can be reached, and what the ways are like', () => {
  const { options, routes, kind, me } = parse(made('map'))
  assert.equal(kind, 'map')
  assert.equal(me.hp, 40)
  assert.deepEqual(options.map((o) => o.verb), ['go', 'go'])
  assert.ok(options.every((o) => o.node.open))
  assert.notEqual(options[0].node.type, options[1].node.type)
  assert.ok(options.every((o) => routes.some((r) => r.node === o.node.row)))
})

test('put together again it is the same file, to the byte', () => {
  for (const file of files) {
    const bytes = fs.readFileSync(file)
    assert.ok(pack(parse(bytes)).equals(bytes), path.basename(file))
  }
})

test('half a file, a changed byte, another version: nothing, and no error', () => {
  const bytes = made('two')
  const other = (fn) => { const copy = Buffer.from(bytes); fn(copy); return copy }
  for (const length of [0, 3, 40, 639, 640, bytes.length >> 1, bytes.length - 4, bytes.length - 1]) assert.equal(parse(bytes.subarray(0, length)), null, `${length} bytes`)
  assert.equal(parse(Buffer.concat([bytes, Buffer.alloc(4)])), null, 'something behind it')
  assert.equal(parse(other((b) => b.writeInt32LE(2, 4))), null, 'version 2')
  assert.equal(parse(other((b) => b.writeInt32LE(1, 0))), null, 'not a frame at all')
  assert.equal(parse(other((b) => { b[700] ^= 1 })), null, 'a changed byte in a table')
  for (let at = 320; at < 640; at += 4) { // the directory: nonsense in it must not lead anywhere
    for (const value of [-1, 0x7fffffff, 3]) {
      const damaged = other((b) => b.writeInt32LE(value, at))
      const empty = bytes.readInt32LE(at - (at % 20) + 4) === 0 && at % 20 === 8 // how wide a table without rows is changes nothing
      if (!damaged.equals(bytes) && !(empty && value === 3)) assert.equal(parse(damaged), null, `${value} at ${at}`)
    }
  }
  assert.equal(parse(null), null)
  assert.equal(parse('text'), null)
})

test('without the tables we need it is nothing', () => {
  assert.equal(parse(made('low-0').fill(0, 32, 36)), null) // it says there are none
})

test('an enemy nobody can read is not one that does nothing', () => {
  const frame = parse(made('two'))
  const hidden = change(frame, (put) => {
    put('turn', 0, 10, 4)
    put('foes', 0, 3, 0)
  })
  assert.equal(hidden.turn.unknown, true)
  assert.deepEqual(hidden.foes.map((f) => f.incoming), [null, 4])
  assert.equal(frame.turn.unknown, false)
})

test('every real step: the labels in the log say the same as the rows in the file', () => {
  const byStep = new Map()
  for (const name of fs.readdirSync(RUN)) {
    if (/-auto/.test(name)) continue
    const bytes = fs.readFileSync(path.join(RUN, name))
    byStep.set(bytes.readInt32LE(24) + /-(\w+)/.exec(name)[1], bytes)
  }
  let checked = 0
  for (const line of fs.readFileSync(path.join(REAL, 'decisions-20261224.jsonl'), 'utf8').trim().split('\n')) {
    const { step, kind, top3 } = JSON.parse(line)
    const frame = parse(byStep.get(step + kind))
    assert.equal(frame.step, step)
    assert.equal(frame.kind, { Combat: 'combat', Map: 'map', CardReward: 'card', CardSelect: 'select', Reward: 'reward', Shop: 'shop', Rest: 'rest', Treasure: 'treasure' }[kind])
    for (const { row, label } of top3) {
      const option = frame.options[row]
      const verb = VERB[/^跳过遗物|^[^ ]+/.exec(label)[0]] || 'choose'
      assert.equal(option.verb, verb, `${step} ${label}`)
      assert.equal(!!option.card, /^(打出|选牌|升级) /.test(label) || (kind === 'Shop' && /叽/.test(label)), `${step} ${label}`)
      assert.equal(!!option.foe, / -> (?!自己)/.test(label), `${step} ${label}`)
      const [, number] = / #(\d+)$/.exec(label) || []
      if (number) assert.equal(option.foe.pos + 1, Number(number), `${step} ${label}`) // the dead ones keep their place
      const [, floor] = /第(\d+)行/.exec(label) || []
      if (floor) assert.equal(option.node.y + 1, Number(floor), `${step} ${label}`)
      checked++
    }
  }
  assert.equal(checked, 62 * 3 - 1) // one of them had only two
})

test('changing something gives a new table, whole again; the old one stays as it was', () => {
  const frame = parse(made('low-0'))
  const other = change(frame, (put) => put('me', 0, 5, 70))
  assert.equal(other.me.hp, 70)
  assert.equal(frame.me.hp, 14)
  assert.ok(pack(frame).equals(made('low-0')))
  assert.equal(parse(pack(other)).me.hp, 70)
  assert.throws(() => change(frame, (put) => put('me', 5, 5, 70)), /no such cell/)
  assert.throws(() => change(frame, (put) => put(99, 0, 0, 1)), /no such cell/)
})

test('in the middle of a fight it says so, whatever is on the screen', () => {
  assert.equal(parse(made('low-0')).fighting, true)
  assert.equal(parse(made('map')).fighting, false)
  assert.equal(parse(fs.readFileSync(path.join(RUN, '00172-Reward.bin'))).fighting, false)
})
