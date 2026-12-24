'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Names } = require('../src/names')
const { parse: parseFrame } = require('../src/frame')
const { parse: parseLine } = require('../src/sts2')

const FIXTURES = path.join(__dirname, 'fixtures')
const VOCAB = path.join(FIXTURES, 'vocab')
const REAL = path.join(FIXTURES, 'real-run')
const made = (name) => parseFrame(fs.readFileSync(path.join(FIXTURES, 'frames', name + '.bin')))
const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}
const names = (dataDir, over = {}) => new Names({ dataDir, vocabDir: VOCAB, lang: 'zh', ...over })
const tick = (...options) => ({ options: options.map(([row, label]) => ({ row, label, prob: 0.5 })) })

/** Every step of the real run as { tick, frame }. */
function real() {
  const files = new Map()
  const folder = path.join(REAL, 'frames', '955b6852-1')
  for (const name of fs.readdirSync(folder)) if (!/-auto/.test(name)) { const bytes = fs.readFileSync(path.join(folder, name)); files.set(bytes.readInt32LE(24) + /-(\w+)/.exec(name)[1], bytes) }
  return fs.readFileSync(path.join(REAL, 'decisions-20261224.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
    .map((line) => ({ tick: parseLine(line), frame: parseFrame(files.get(line.step + line.kind)) }))
}

test('the log says which row of the table an option is, and which one was chosen', () => {
  const line = JSON.parse(fs.readFileSync(path.join(REAL, 'decisions-20261224.jsonl'), 'utf8').split('\n')[0])
  const tick = parseLine(line)
  assert.deepEqual(tick.options.map((o) => o.row), [3, 2, 1])
  assert.equal(tick.row, 3)
  assert.equal(tick.raw, 'Rest')
  assert.equal(parseLine({ ...line, chosen: -1, chosen_label: null }).row, null)
  assert.equal(parseLine({ ...line, top3: [{ label: 'x', prob: 1 }] }).options[0].row, null)
})

test('learns names from the labels: without the plus of an upgrade, whoever has the same name', (t) => {
  const her = names(tmp(t))
  const frame = made('two')
  const [strike, defend] = [frame.options[1].card.id, frame.options[3].card.id]
  const foe = frame.foes[0].id
  assert.deepEqual([her.card(strike), her.card(defend), her.foe(foe)], ['', '', ''])
  her.learn(tick([1, '打出 打击+ -> 多尼斯异鸟 #1'], [2, '打出 打击 -> 多尼斯异鸟 #2'], [0, '结束回合']), frame)
  assert.deepEqual([her.card(strike), her.card(defend), her.foe(foe)], ['打击', '', '多尼斯异鸟'])
})

test('what it learned is there the next time, and a damaged file is no trouble', (t) => {
  const dir = path.join(tmp(t), 'not there yet')
  const frame = made('low-0')
  const id = frame.options[2].card.id
  names(dir).learn(tick([2, '打出 防御']), frame)
  assert.equal(names(dir).card(id), '防御')
  assert.deepEqual(fs.readdirSync(dir), ['names.json'])
  fs.writeFileSync(path.join(dir, 'names.json'), '{"cards":{"DEFEND_FOOL":')
  assert.equal(names(dir).card(id), '')
  fs.writeFileSync(path.join(dir, 'names.json'), '{"cards":{"DEFEND_FOOL":7},"foes":null}')
  assert.equal(names(dir).card(id), '')
})

test('a label that doesn\'t fit the row teaches nothing', (t) => {
  const her = names(tmp(t))
  const frame = made('low-0')
  her.learn(tick([0, '打出 防御'], [99, '打出 防御'], [null, '打出 防御'], [2, '结束回合']), frame)
  assert.equal(her.card(frame.options[2].card.id), '')
  her.learn(tick([2, '打出 防御']), null)
})

test('a whole run: every card and enemy gets one name, the same every time', (t) => {
  const her = names(tmp(t))
  const heard = new Map()
  for (const { tick, frame } of real()) {
    her.learn(tick, frame)
    for (const { row, label } of tick.options) {
      const { card, foe } = frame.options[row]
      if (card) {
        assert.ok(label.includes(her.card(card.id)) && her.card(card.id), label)
        heard.set(card.id, (heard.get(card.id) || new Set()).add(her.card(card.id)))
      }
      if (foe) assert.ok(label.includes(her.foe(foe.id)) && her.foe(foe.id), label)
    }
  }
  assert.ok(heard.size > 15)
  for (const [id, all] of heard) assert.equal(all.size, 1, `${id}: ${[...all]}`)
  assert.equal(new Set([...heard.values()].map((all) => [...all][0])).size, heard.size, 'two cards with one name')
  assert.ok([...heard.values()].flatMap((all) => [...all]).every((name) => !/[+\d（）()]/.test(name)))
})

test('in English the names come from the mod, not from the labels', (t) => {
  const her = names(tmp(t), { lang: 'en' })
  const frame = made('low-0')
  her.learn(tick([2, '打出 防御']), frame)
  assert.equal(her.card(frame.options[2].card.id), 'Defend')
  assert.equal(her.foe(frame.foes[0].id), 'Byrdonis')
  assert.equal(her.card(9999), '')
})

test('what a card is, from the mod\'s catalogue', (t) => {
  const her = names(tmp(t))
  const { options } = made('low-0')
  assert.deepEqual(her.facts(options[2].card.id), { type: 'Skill', cost: 1, block: true, keywords: [], text: 'Gain {Block:diff()} [gold]Block[/gold].' })
  assert.equal(her.facts(options[1].card.id).type, 'Attack')
  assert.equal(her.facts(options[1].card.id).block, false)
  assert.equal(her.facts(9999), null)
  assert.equal(her.facts(-1), null)
})

test('without the mod\'s vocabulary nothing is known, and nothing breaks', (t) => {
  for (const vocabDir of [null, path.join(tmp(t), 'gone')]) {
    for (const lang of ['zh', 'en']) {
      const her = names(tmp(t), { vocabDir, lang })
      const frame = made('low-0')
      her.learn(tick([2, '打出 防御']), frame)
      assert.deepEqual([her.card(frame.options[2].card.id), her.foe(frame.foes[0].id), her.facts(frame.options[2].card.id)], ['', '', null])
    }
  }
})

test('the numbers the mod has for things', (t) => {
  assert.ok(names(tmp(t)).number('power', 'VULNERABLE_POWER') > 1)
  assert.equal(names(tmp(t)).number('enum:IntentType', 'Buff'), 3)
  assert.equal(names(tmp(t)).number('power', 'NO_SUCH_POWER'), null)
  assert.equal(names(tmp(t), { vocabDir: null }).number('power', 'VULNERABLE_POWER'), null)
})

test('told later where the mod has its words', (t) => {
  const them = names(tmp(t), { vocabDir: null })
  assert.equal(them.number('enum:IntentType', 'Buff'), null)
  them.lookIn(path.join(__dirname, 'fixtures', 'vocab'))
  assert.equal(them.number('enum:IntentType', 'Buff'), 3)
  them.lookIn(null)
  assert.equal(them.number('enum:IntentType', 'Buff'), null)
})
