'use strict'
const os = require('node:os')
const { JsonlTail } = require('./src/tail')
const sts2 = require('./src/sts2')
const { Frames } = require('./src/frames')
const { Names } = require('./src/names')
const { Model } = require('./src/ask')
const { Explainer } = require('./src/explain')
const { launchOf, END } = require('./src/events')
const { GameCompanion, rateInWords, THINK } = require('./src/companion')
const { Lines, spinOf } = require('./src/lines')
const { WEIGHTS, RELEASE, install } = require('./src/weights')

const SEC = 1000
const OVER = 10 * 60 * SEC // so long without a decision and the game is over
const WORKSHOP = 'https://steamcommunity.com/sharedfiles/filedetails/?id=3845124339' // SpireAdvisor, by its author
const GAME = 'steam://rungameid/2868840'
const CONTEXT = 600 // characters the app takes for the chat
const PROCESSES = ['SlayTheSpire2', 'Slay the Spire 2'] // Windows, macOS

/** Wires the pieces in src/ to `pet`; returns what undoes it. */
function play(pet) {
  const T = (zh, en) => (pet.lang === 'en' ? en : zh)
  const her = new GameCompanion({ now: Date.now, random: Math.random, settings: () => pet.settings, lang: pet.lang })
  const lines = new Lines({ now: Date.now, random: Math.random })
  let stopped = false
  let run = null
  let launch = null // the game has been started once per launch; runs are named <launch>-<number>
  let playing = false
  let here = false // the game has a window open
  let company = 'null' // what the app was last told about it
  let asking = false
  let overTimer, thinkTimer, contextTimer
  let contextAt = -Infinity
  let found = null // how far the setup has come (sts2.setup)
  let gameOpen = false
  let looking = Promise.resolve()
  let download = null // { model, got, stop }
  let trouble = '' // what went wrong with the last click
  let byHand = false

  const dir = sts2.dataDir({ platform: process.platform, env: process.env, home: os.homedir() })
  const tail = new JsonlTail({ dir, match: sts2.LOG, onLine: (line) => { const tick = sts2.parse(line); if (tick) see(tick) } })

  const frames = new Frames({ dir })
  const names = new Names({ dataDir: pet.dataDir, vocabDir: null, lang: pet.lang })
  const model = new Model({ now: Date.now, names })
  const explainer = new Explainer({ frames, names, model, settings: () => pet.settings, lang: pet.lang })
  let behind = null // the decisions that came while the model was asked about one, null when it isn't

  function see(tick) {
    if (behind) return void behind.push(tick)
    const newRun = tick.run !== run
    const nowLaunch = launchOf(tick.run)
    if (nowLaunch !== launch) her.setPlayer(null)
    run = tick.run
    launch = nowLaunch
    if (newRun) look() // the mod may have been updated, and is somewhere else then
    if (newRun && found && found.ours) frames.tidy(run)
    if (!playing) {
      playing = true
      accompany()
    }
    clearTimeout(overTimer)
    overTimer = setTimeout(over, OVER)
    clearTimeout(thinkTimer)
    thinkTimer = setTimeout(ponder, THINK)
    const why = explain(tick)
    if (why && why.question && her.mayExplain(why.question)) askWhy(tick, why, newRun)
    else tell(tick, why ? why.reasons : [], newRun)
  }

  /** Why this was chosen. Without it she is as she was before she could tell, so nothing in there may stop her. */
  function explain(tick) {
    try {
      return explainer.see(tick, { who: her.who })
    } catch (e) {
      pet.log('why:', e.message)
      return null
    }
  }

  /** The model takes a moment. What is decided meanwhile waits, so that all of it keeps its order. */
  async function askWhy(tick, why, newRun) {
    behind = []
    const answer = await explainer.ask(why).catch((e) => void pet.log('why:', e.message))
    if (stopped) return
    const late = behind
    behind = null
    const passed = late.some((t) => t.run !== tick.run || !why.turn || t.kind !== 'combat' || END.test(t.chosen || ''))
    tell(tick, passed ? [] : [answer, ...why.reasons].filter(Boolean), newRun)
    late.forEach(see)
  }

  function tell(tick, reasons, newRun) {
    const [reaction] = her.push(tick, reasons)
    tellChat()
    if (newRun && !her.who && !asking) askWho(reaction)
    else if (reaction) react(reaction)
  }

  /** The mod writes a decision down when the next one is on the screen: silence is the user thinking. */
  function ponder() {
    const [reaction] = here && !asking ? her.ponder() : []
    if (reaction) react(reaction)
  }

  function over() {
    playing = false
    clearTimeout(contextTimer)
    contextTimer = null
    accompany()
    pet.context('')
    look()
  }

  /** With the user for as long as the game is open: the first decision comes minutes after the title screen. */
  function accompany() {
    const now = playing || here ? { processes: PROCESSES, overlay: pet.settings.overlay } : null
    if (JSON.stringify(now) === company) return
    company = JSON.stringify(now)
    pet.accompany(now)
  }

  async function watchGame() {
    const open = await pet.running(PROCESSES).catch(() => here)
    if (stopped) return
    here = open
    accompany()
  }

  const words = ({ line, who, mood, vars }) => (line ? lines.pick({ character: pet.character, lang: pet.lang, key: line, who, mood, vars }) : '')

  async function react(reaction) {
    const { anim, ask, type, from, to, mood } = reaction
    const text = words(reaction)
    const during = run
    if (anim || text) await pet.react({ ...(anim && { anim }), ...(text && { text, ttl: type === 'why' ? 6000 : 4500 }) })
    if (!ask || stopped || run !== during) return
    const said = await pet.comment({ topic: topic(type, mood), facts: { game: her.contextLine(), event: type, from, to }, maxAgeMs: 20 * SEC })
    if (said) her.spoke()
  }

  /** What happened and how she takes it, for the AI. Names from the game are data and stay in the facts. At most 100 characters. */
  function topic(type, mood) {
    const what = {
      start: T('尖塔新的一局开始了。', 'A new run of Slay the Spire 2.'),
      drop: T('胜率一下掉了一截。', 'The win rate just dropped.'),
      rise: T('胜率一下涨了一截。', 'The win rate just jumped.'),
      danger: T('胜率跌到两成以下。', 'Win rate under 20%.'),
      sure: T('胜率过九成，快赢了。', 'Win rate over 90%.'),
      gem: T('刚拿到一张好牌。', 'Just took a great card.'),
      boss: T('要进 Boss 房了。', 'The boss is next.'),
      rough: T('这场打赢了，但打得很亏。', 'Won the fight, at a high cost.'),
      bled: T('连胜之后，这场打得很亏。', 'After a clean streak, a costly win.'),
      felled: T('刚打倒一个强敌。', 'Just beat a big enemy.'),
      torn: T('刚才两个选项几乎一样好。', 'A close choice just now.'),
    }[type]
    return [what, spinOf({ character: pet.character, lang: pet.lang, mood })].filter(Boolean).join(T('', ' '))
  }

  /** Her first words go into the question: the app lets her say only one thing at a time. */
  async function askWho(reaction) {
    asking = true
    her.spoke()
    if (reaction && reaction.anim) pet.react({ anim: reaction.anim })
    const during = launch
    const text = [reaction && words(reaction), T('这局谁打？', "Who's playing this one?")].filter(Boolean).join(' ')
    const who = await pet.choose({ text, buttons: [{ id: 'she', label: T('你来（F10）', 'You (F10)') }, { id: 'you', label: T('我来', 'Me') }], ttl: 20 * SEC })
    asking = false
    if (who && !stopped && launch === during && !her.who) setPlayer(who)
  }

  function setPlayer(who) {
    her.setPlayer(who)
    tellChat()
    showCard()
  }

  /** Every 2 seconds at most, and the latest always gets there. */
  function tellChat() {
    if (contextTimer) return
    contextTimer = setTimeout(() => {
      contextTimer = null
      contextAt = Date.now()
      pet.context(contextText())
      showCard()
    }, Math.max(0, contextAt + 2 * SEC - Date.now()))
  }

  /** The run, the latest reasons as far as there is room, and what to make of them. */
  function contextText() {
    const notes = explainer.recent().reverse()
    const line = her.contextLine(notes.length ? T(330, 250) : 400)
    const rule = T(
      '选择和胜率来自打牌的小模型，它自己不说理由。「问过」是换个局面再问它得来的，其余理由是照局面算的，都可以照说。没写理由的，说你自己的理解，说清是你猜的，不编数字。',
      'A small model makes the choices and gives odds, not reasons. "asked" is what it answered about a changed table, other reasons are counted. Where none is given, say it is your guess, no made-up numbers.')
    let why = ''
    for (const note of line ? notes : []) {
      const more = note + (why ? T('；', '; ') + why : '')
      if ([line, T('理由：', 'Reasons: ') + more + T('。', '.'), rule].join(' ').length > CONTEXT) break
      why = more
    }
    return [line, why && T('理由：', 'Reasons: ') + why + T('。', '.'), rule].filter(Boolean).join(' ')
  }

  let shown = ''
  function showCard() {
    if (stopped || (!playing && !found)) return
    const state = card()
    if (JSON.stringify(state) === shown) return
    shown = JSON.stringify(state)
    pet.panel(state)
  }

  function card() {
    if (playing) {
      const { pwin, who } = her.view()
      const rate = rateInWords(pwin, pet.lang)
      return {
        status: T('《杀戮尖塔 2》打着呢', 'A run of Slay the Spire 2 is on') + (rate ? T(`，胜率${rate}`, `, win rate ${rate}`) : ''),
        button: { id: 'who', label: who === 'she' ? T('改成我在打', "No, I'm playing") : who === 'you' ? T('改成她在打', "No, she's playing") : T('是她在打', "She's playing") },
      }
    }
    const mb = (n) => Math.round(n / 1e6)
    if (download) {
      const { model, got } = download
      return {
        status: T(`正在下载${model.zh}的模型：${mb(got)} / ${mb(model.bytes)} MB`, `Downloading the model for ${model.en}: ${mb(got)} / ${mb(model.bytes)} MB`),
        button: { id: 'cancel', label: T('取消', 'Cancel') },
        progress: Math.round((got / model.bytes) * 100) / 100,
      }
    }
    const launch = { id: 'launch', label: T('启动游戏', 'Start the game') }
    const model = chosenModel()
    const [status, button] = {
      mod: () => [
        T('还没见 SpireAdvisor 模组运行过。先在创意工坊订阅它，再开一次游戏，在设置 → 模组里启用。', "The SpireAdvisor mod hasn't run yet. Subscribe to it in the Workshop, then start the game once and enable it in Settings → Mods."),
        { id: 'workshop', label: T('去创意工坊', 'Open the Workshop') },
      ],
      old: () => [
        T(`你装的 SpireAdvisor ${found.version} 太旧了。更新到 1.9.0 以上，再开一次游戏。`, `Your SpireAdvisor ${found.version} is too old. Update it to 1.9.0 or later, then start the game once.`),
        { id: 'workshop', label: T('去创意工坊', 'Open the Workshop') },
      ],
      'run-once': () => [T('先开一次游戏，在设置 → 模组里启用 SpireAdvisor', 'Start the game once and enable SpireAdvisor in Settings → Mods'), launch],
      weights: () => [
        T(`还缺打牌的模型：${model.zh}`, `The model that plays is missing: ${model.en}`),
        byHand ? { id: 'manual', label: T('自己下载', 'Download it myself') } : { id: 'download', label: T(`下载（${mb(model.bytes)} MB）`, `Download (${mb(model.bytes)} MB)`) },
      ],
      log: () => [
        T('还差一步：让她看得懂牌局', 'One more step: let her follow the run'),
        gameOpen ? { id: 'log', label: T('先退出游戏', 'Close the game first'), disabled: true } : { id: 'log', label: T('打开', 'Turn on') },
      ],
      ready: () => [T('准备好了，开一局吧', 'Ready. Start a run!'), launch],
    }[found.step]()
    return { status: trouble || status, button }
  }

  const chosenModel = () => WEIGHTS.find((w) => w.id === pet.settings.character)

  /** Looks how far the setup has come. One look after the other: each sees what is true when its turn comes. */
  function look() {
    looking = looking.then(async () => {
      if (stopped) return
      const now = sts2.setup({ dir, character: pet.settings.character })
      const open = now.step === 'log' && await pet.running(PROCESSES).catch(() => false)
      if (found && found.step !== now.step) forget()
      found = now
      names.lookIn(now.vocabDir)
      model.port = now.port
      gameOpen = open
      showCard()
    })
    return looking
  }
  function forget() {
    trouble = ''
    byHand = false
  }

  async function getModel() {
    const model = chosenModel()
    const stop = new AbortController()
    forget()
    download = { model, got: 0, stop }
    showCard()
    const { ok, error } = await install(model.id, { dir: found.models, fetch: pet.fetch, signal: stop.signal, onProgress: (got) => { download.got = got; showCard() } })
    download = null
    if (stopped) return
    if (!ok && error !== 'cancelled') {
      byHand = true
      const why = {
        network: T('没下成：连不上 GitHub，或者中途断了。', "The download failed: GitHub can't be reached, or the connection broke."),
        mismatch: T('下载到的文件不对，已经删掉了。', 'The file that came was not the right one and has been deleted.'),
        disk: T('没法把文件写进模组的文件夹。', "The file can't be written into the mod's folder."),
      }[error]
      trouble = why + T(`也可以自己下载 ${model.file}，放进 ${found.models}`, ` You can also download ${model.file} yourself and put it into ${found.models}`)
    }
    await look()
  }

  async function turnOnRecord() {
    await look() // the game may have been started since
    if (stopped || found.step !== 'log' || gameOpen) return
    const { ok, error } = sts2.enableRecord(found.configPath)
    if (!ok) {
      pet.log('settings of the mod:', error)
      trouble = T('改不了模组的设置文件：它可能坏了，或者正被占用。开一次游戏再关掉，然后重试。', "The mod's settings file can't be changed: it may be damaged or in use. Start the game, close it and try again.")
      return showCard()
    }
    await look()
  }

  async function open(url) {
    try {
      await pet.open(url)
    } catch (e) {
      pet.log('open:', url, e.message)
      trouble = T('打不开：', "Can't open ") + url
      showCard()
    }
  }

  const clicks = {
    who: () => playing && setPlayer(her.who === 'she' ? 'you' : 'she'),
    workshop: () => open(WORKSHOP),
    launch: () => open(GAME),
    download: () => !download && getModel(),
    cancel: () => download && download.stop.abort(),
    manual: () => {
      byHand = false // what to do with the file stays on the card
      showCard()
      return open(RELEASE + '/tag/v2.2')
    },
    log: turnOnRecord,
  }
  pet.onPanel((id) => clicks[id] && clicks[id]())
  pet.onSettings(() => {
    accompany()
    if (found && !download) {
      forget()
      look()
    }
  })
  tail.start()
  look()
  watchGame()
  const gameTimer = setInterval(watchGame, 5 * SEC)
  // While something is missing the user is busy with it somewhere else: the card keeps up.
  const lookTimer = setInterval(() => { if (!playing && !download && !(found && found.step === 'ready')) look() }, 5 * SEC)

  return () => {
    stopped = true
    tail.stop()
    clearTimeout(overTimer)
    clearTimeout(thinkTimer)
    clearTimeout(contextTimer)
    clearInterval(lookTimer)
    clearInterval(gameTimer)
    if (download) download.stop.abort()
    model.stop()
  }
}

let undo = () => {}
module.exports = {
  start(pet) {
    undo = play(pet)
  },
  stop() {
    undo()
  },
}
