'use strict'
// Plays a recorded run again and writes down why each choice was made and what she would have said, for tuning LIMITS
// (why.js, ask.js), TALK (companion.js) and the lines:
//   node tools/why-report.js <data folder of the mod> [--run id] [--who she|you] [--talk quiet|normal|lively] [--as ojousama|dragon|whale]
//     [--vocab folder] [--port n] [--model off] [--all] > report.md
// It asks the mod's model only when that is running, and only peeks. --all: also the reasons she had no time for.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sts2 = require('../src/sts2')
const { parse } = require('../src/frame')
const { Names } = require('../src/names')
const { Model, LIMITS } = require('../src/ask')
const { Explainer, IDS } = require('../src/explain')
const { GameCompanion } = require('../src/companion')
const { Lines } = require('../src/lines')

const BREAK = 10 * 60 * 1000 // longer than this and nobody was playing
const CHARACTERS = { ojousama: '本小姐', dragon: '我', whale: '本鱼' }
const EVENINGS = 50 // luck decides about words: the numbers are the average of so many

/** All tables of a run at once. The plugin's own finder (frames.js) only looks at the newest ones. */
class Recording {
  constructor(folder) {
    this.byKind = new Map()
    this.byStep = new Map()
    const names = fs.readdirSync(folder).filter((name) => /^\d+-.+\.bin$/.test(name)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
    for (const name of names) {
      const bytes = fs.readFileSync(path.join(folder, name))
      const step = bytes.readInt32LE(24)
      this.byKind.set(step + ' ' + name.replace(/^\d+-|\.bin$/g, ''), bytes)
      if (!this.byStep.has(step)) this.byStep.set(step, bytes)
    }
  }
  find(run, step, kind) { return this.byKind.get(step + ' ' + kind) || null }
  next(run, step) { return this.byStep.get(step + 1) || null }
}

/** → [{ tick, found, answer, note, state }], one per decision: found and answer are what explain.js gives. */
async function study({ dir, run, vocabDir = null, port = null, who = 'she', lang = 'zh' }) {
  const lines = fs.readdirSync(dir).filter((name) => sts2.LOG.test(name)).sort()
    .flatMap((name) => fs.readFileSync(path.join(dir, name), 'utf8').split('\n'))
    .flatMap((line) => { try { return [sts2.parse(JSON.parse(line))].filter(Boolean) } catch { return [] } })
  const saved = (id) => fs.existsSync(path.join(dir, 'frames', id))
  run ||= lines.map((t) => t.run).filter(saved).at(-1)
  if (!run || !saved(run)) throw new Error('没有存下局面的局')
  const frames = new Recording(path.join(dir, 'frames', run))
  const names = new Names({ dataDir: os.tmpdir(), vocabDir, lang, fs: { readFileSync: (file) => { if (vocabDir && file.startsWith(vocabDir)) return fs.readFileSync(file, 'utf8'); throw new Error('nothing remembered') } } })
  let clock = 0
  const explainer = new Explainer({ frames, names, lang, model: new Model({ port, now: () => clock, names }), settings: () => ({ why: 'both' }) })
  const steps = []
  for (const tick of lines.filter((t) => t.run === run)) {
    clock += LIMITS.apart
    const found = explainer.see(tick, { who })
    const answer = found && found.question && port ? await explainer.ask(found) : null
    const table = frames.find(run, tick.step, tick.raw)
    steps.push({ tick, found, answer, note: found && (found.reasons.length || answer) ? explainer.recent().at(-1) : null, state: stateOf(table && parse(table), names) })
  }
  return steps
}

function stateOf(frame, names) {
  if (!frame) return '（没有局面）'
  const { me, foes, turn } = frame
  const mine = `血 ${me.hp}/${me.maxHp}`
  if (!turn) return `${mine}，金币 ${me.gold}，牌组 ${frame.deck.reduce((n, c) => n + c.count, 0)} 张`
  const them = foes.map((f) => `${names.foe(f.id) || '？'} ${f.hp}/${f.maxHp} 打 ${f.incoming ?? '？'}`).join('、')
  return `${mine}，挡 ${me.block}，能量 ${me.energy}，结束会掉 ${turn.lossNow}；${them}`
}

/** The evening as the plugin would have it, on the clock of the record: → { rows: [{ step, type, text, why, reason }], minutes }. */
function tell(steps, { who = 'she', talk = 'normal', as = 'ojousama', lang = 'zh', why = 'both', random = Math.random } = {}) {
  let now = 0
  const her = new GameCompanion({ now: () => now, random, settings: () => ({ talk, ai: false }), lang })
  her.setPlayer(who)
  const book = new Lines({ now: () => now, random })
  const rows = []
  let played = 0
  let askedAt = -Infinity
  for (const { tick, found, answer } of steps) {
    if (now && tick.at - now < BREAK) played += tick.at - now
    now = tick.at
    let reasons = found && why !== 'off' ? found.reasons : []
    if (why !== 'off' && found && found.question && her.mayExplain(found.question) && now - askedAt >= LIMITS.apart) {
      askedAt = now
      reasons = [answer, ...reasons].filter(Boolean)
    }
    for (const { type, line, vars, mood } of her.push(tick, reasons)) {
      const text = line ? book.pick({ character: { id: as, me: CHARACTERS[as] }, lang, key: line, who, mood, vars }) : ''
      if (text) rows.push({ step: tick.step, type, text, why: type === 'why', reason: type === 'why' ? reasons.find((r) => r.id === line) : null })
    }
  }
  return { rows, minutes: played / 60000 }
}

const count = (list) => list.reduce((all, key) => all.set(key, (all.get(key) || 0) + 1), new Map())
const share = (n, of) => (of ? Math.round((n / of) * 100) : 0) + '%'
const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\s+/g, ' ')

function report(steps, { all = false, ...options } = {}) {
  const { rows } = tell(steps, options)
  const said = new Map(rows.filter((r) => r.why).map((r) => [r.step, r]))
  const known = steps.filter((s) => s.tick.row !== null)
  const reasoned = known.filter((s) => s.note)
  const GRADE = { asked: '问出来的', counted: '算出来的' }
  const out = [`# 讲解报告：${steps[0].tick.run}`, '', '| 步 | 局面 | 选了 | 理由 | 等级 | 她说 |', '|---|---|---|---|---|---|']
  for (const { tick, note, state, found, answer } of reasoned) {
    const told = said.get(tick.step)
    if (!told && !all) continue
    const reason = told ? told.reason : answer || found.reasons[0]
    out.push(`| ${tick.step} | ${cell(state)} | ${cell(tick.chosen)} | \`${reason.id}\` ${cell(note.replace(/^.*?」：|^.*?": /, ''))} | ${GRADE[reason.sure]} | ${told ? cell(told.text) : ''} |`)
  }

  const evenings = Array.from({ length: EVENINGS }, () => tell(steps, options))
  const whys = evenings.flatMap((e) => e.rows.filter((r) => r.why).map((r) => r.reason.id))
  const minutes = evenings[0].minutes
  const perMinute = (n) => (minutes ? n / EVENINGS / minutes : 0).toFixed(2)
  const questions = steps.filter((s) => s.found && s.found.question)
  const answers = count(questions.filter((s) => s.answer).map((s) => s.answer.id))
  const list = (map, of) => [...map].sort((a, b) => b[1] - a[1]).map(([key, n]) => `${key} ${of ? share(n, of) : n}`).join('，') || '没有'
  out.push('', '## 统计', '',
    `- ${steps.length} 步，${minutes.toFixed(1)} 分钟；看清选了什么的 ${known.length} 步`,
    `- 有理由的步数：${reasoned.length}（${share(reasoned.length, known.length)}）`,
    `- 问小模型：${questions.length} 步值得问；${answers.size ? `换了选择的：${list(answers)}` : steps.some((s) => s.answer) ? '一次也没换' : '没问小模型，或者问了没换'}`,
    `- 每种理由出现几次（一步可以有几种）：${list(count(reasoned.flatMap((s) => [...s.found.reasons, s.answer].filter(Boolean).map((r) => r.id))))}`,
    `- 每分钟讲 ${perMinute(whys.length)} 条，连同别的话 ${perMinute(evenings.reduce((n, e) => n + e.rows.length, 0))} 句（${EVENINGS} 次重放的平均）`,
    `- 讲了的里面：${list(count(whys), whys.length)}`,
    `- 其中问出来的 ${share(whys.filter((id) => IDS.asked.includes(id)).length, whys.length)}`)
  return out.join('\n') + '\n'
}

module.exports = { study, tell, report }

if (require.main === module) {
  const [dir, ...rest] = process.argv.slice(2)
  const options = Object.fromEntries(rest.flatMap((a, i) => (a.startsWith('--') ? [[a.slice(2), (rest[i + 1] || '--').startsWith('--') ? true : rest[i + 1]]] : [])))
  const mod = sts2.setup({ dir, character: 'FOOL' })
  const port = options.model === 'off' ? null : Number(options.port) || mod.port
  study({ dir, port, run: options.run, who: options.who, vocabDir: options.vocab || mod.vocabDir })
    .then((steps) => process.stdout.write(report(steps, { who: options.who, talk: options.talk, as: options.as, all: !!options.all })))
    .catch((e) => { console.error(e.message); process.exitCode = 1 })
}
