'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { fakePet } = require('../../../tools/fake-pet')
const { setup, enableRecord } = require('../src/sts2')
const { WEIGHTS, install } = require('../src/weights')
const manifest = require('../plugin.json')

const SEC = 1000
const tmp = (t, name = 'spire-') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}
const init = (dir, config, version = '1.9.0', mod = 'D:\\Steam\\workshop\\3845124339') => `08:00:00.123 INFO SpireAdvisor ${version} init: mod dir ${mod}, data dir ${dir}, config ${config}, server 127.0.0.1:47800, autoManage=True\n08:00:01.000 INFO something else\n`
const CONFIG = '{\r\n  "server_port": 47800,\r\n  "hud_scale": 1.0,\r\n  "from_the_future": 12345678901234567890,\r\n  "log_decisions": false,\r\n  "dump_frames": false,\r\n  "custom_speed_presets": []\r\n}'
const RECORDING = CONFIG.replaceAll('false', 'true')

/** The mod's folder in one of the five states a user goes through. */
function state(dir, step, { config = path.join(dir, 'SpireAdvisor.config.json') } = {}) {
  if (step === 'mod') return
  fs.writeFileSync(path.join(dir, 'advisor.log'), init(dir, config))
  if (step === 'run-once') return
  fs.writeFileSync(config, step === 'ready' ? RECORDING : CONFIG)
  if (step === 'weights') return
  fs.mkdirSync(path.join(dir, 'models'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'models', WEIGHTS[0].file), 'x')
}

// ── What is there already ──

test('each of the five states is recognised', async (t) => {
  for (const step of ['mod', 'run-once', 'weights', 'log', 'ready']) {
    const dir = tmp(t)
    state(dir, step)
    const found = await setup({ dir, character: 'IRONCLAD' })
    assert.equal(found.step, step)
    assert.equal(found.version, step === 'mod' ? null : '1.9.0')
    assert.equal(found.recording, step === 'ready')
    assert.deepEqual(found.characters, ['log', 'ready'].includes(step) ? ['IRONCLAD'] : [])
  }
})

test('the last start of the game counts, and a path may have spaces, commas and Chinese in it', async (t) => {
  const dir = path.join(tmp(t), '我的 文档, config 旧')
  fs.mkdirSync(dir)
  const config = path.join(dir, 'SpireAdvisor.config.json')
  state(dir, 'ready')
  fs.writeFileSync(path.join(dir, 'advisor.log'), init(dir, path.join(dir, 'old.json'), '1.2.0') + init(dir, config).replaceAll('\n', '\r\n'))
  const found = await setup({ dir, character: 'IRONCLAD' })
  assert.deepEqual([found.step, found.version, found.configPath], ['ready', '1.9.0', config])
  assert.deepEqual([found.vocabDir, found.port], [path.join('D:\\Steam\\workshop\\3845124339', 'vocab'), 47800])
})

// As version 1.2.0 really writes it: no "data dir", and it can't start its own server yet.
const OLD = (dir) => `14:40:44.293 INFO SpireAdvisor 1.2.0 init: mod dir D:\\Program Files (x86)\\Steam\\3845124339, config ${path.join(dir, 'SpireAdvisor.config.json')}, server 127.0.0.1:47800\n`

test('a mod too old to work with is its own step, until a newer one has run', async (t) => {
  const dir = tmp(t)
  state(dir, 'ready')
  const log = path.join(dir, 'advisor.log')
  const now = fs.readFileSync(log, 'utf8')
  fs.writeFileSync(log, now + OLD(dir))
  const found = await setup({ dir, character: 'IRONCLAD' })
  assert.deepEqual([found.step, found.version], ['old', '1.2.0'])
  fs.writeFileSync(log, OLD(dir) + now)
  assert.equal((await setup({ dir, character: 'IRONCLAD' })).step, 'ready')
})

test('the model has to be the chosen character\'s; older ones and ones next to the mod count too', async (t) => {
  const dir = tmp(t)
  const mod = tmp(t)
  state(dir, 'log')
  assert.equal((await setup({ dir, character: 'SILENT' })).step, 'weights')
  fs.writeFileSync(path.join(dir, 'models', 'silent-19m-ema.pt.part'), 'x')
  fs.writeFileSync(path.join(dir, 'models', 'silent-0.pt'), '')
  assert.equal((await setup({ dir, character: 'SILENT' })).step, 'weights', 'half a file or an empty one is none')
  fs.writeFileSync(path.join(dir, 'models', 'silent-19m-ema.pt'), 'x')
  assert.equal((await setup({ dir, character: 'SILENT' })).step, 'log')
  fs.mkdirSync(path.join(mod, 'models'))
  fs.writeFileSync(path.join(mod, 'models', 'FOOL-S44.pt'), 'x')
  fs.writeFileSync(path.join(dir, 'advisor.log'), init(dir, path.join(dir, 'SpireAdvisor.config.json'), '1.9.0', mod))
  const found = await setup({ dir, character: 'FOOL' })
  assert.deepEqual([found.step, found.characters, found.models], ['log', ['IRONCLAD', 'SILENT', 'FOOL'], path.join(dir, 'models')])
})

test('a folder of models chosen in the mod is respected', async (t) => {
  const dir = tmp(t)
  const models = path.join(tmp(t), '模型')
  state(dir, 'log')
  fs.writeFileSync(path.join(dir, 'SpireAdvisor.config.json'), JSON.stringify({ models_dir: models, log_decisions: true, dump_frames: true }))
  const found = await setup({ dir, character: 'IRONCLAD' })
  assert.deepEqual([found.step, found.models], ['weights', models])
})

test('a damaged config is no reason to fail', async (t) => {
  const dir = tmp(t)
  state(dir, 'log')
  fs.writeFileSync(path.join(dir, 'SpireAdvisor.config.json'), '{ "log_dec')
  assert.equal((await setup({ dir, character: 'IRONCLAD' })).step, 'log')
})

// ── Switching the record on ──

/** The config with the two settings on (true), off (false) or not there yet (undefined). */
const config = (log, frames) => [['log_decisions', log], ['dump_frames', frames]].reduce((text, [key, on]) =>
  on === undefined ? text.replace(`  "${key}": false,\r\n`, '') : text.replace(`"${key}": false`, `"${key}": ${on}`), CONFIG)
const COMBINATIONS = [true, false, undefined].flatMap((log) => [true, false, undefined].map((frames) => [log, frames]))

test('it is ready only when the mod records both the choices and what the table looked like', async (t) => {
  for (const [log, frames] of COMBINATIONS) await t.test(`${log}, ${frames}`, async (t) => {
    const dir = tmp(t)
    state(dir, 'log')
    fs.writeFileSync(path.join(dir, 'SpireAdvisor.config.json'), config(log, frames))
    assert.equal((await setup({ dir, character: 'IRONCLAD' })).step, log && frames ? 'ready' : 'log')
  })
})

test('only those two settings change, to the letter; there is a backup and no scrap', async (t) => {
  for (const [log, frames] of COMBINATIONS) await t.test(`${log}, ${frames}`, (t) => {
    const dir = tmp(t)
    const file = path.join(dir, 'SpireAdvisor.config.json')
    const before = config(log, frames)
    fs.writeFileSync(file, before)
    assert.deepEqual(enableRecord(file), { ok: true })
    const after = fs.readFileSync(file, 'utf8')
    const { log_decisions, dump_frames } = JSON.parse(after)
    assert.deepEqual([log_decisions, dump_frames], [true, true])
    const rest = (text) => text.replace(/^\{ ("\w+": true,? ?)+/, '{').replace(/("(log_decisions|dump_frames)": )(true|false)/g, '$1')
    assert.equal(rest(after), rest(before))
    assert.equal(fs.readFileSync(file + '.ojousama-bak', 'utf8'), before)
    assert.equal(fs.readdirSync(dir).length, 2)
  })
})

test('a config from before those settings existed gets them', (t) => {
  const file = path.join(tmp(t), 'c.json')
  for (const before of ['{}', '{ "server_port": 1 }']) {
    fs.writeFileSync(file, before)
    assert.deepEqual(enableRecord(file), { ok: true })
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...JSON.parse(before), log_decisions: true, dump_frames: true })
  }
})

test('a setting of the same name deeper in the file is not ours: nothing is written', (t) => {
  const file = path.join(tmp(t), 'c.json')
  const before = '{ "custom_speed_presets": [{ "dump_frames": false }], "log_decisions": false, "dump_frames": false }'
  fs.writeFileSync(file, before)
  assert.equal(enableRecord(file).ok, false)
  assert.equal(fs.readFileSync(file, 'utf8'), before)
})

test('whether it was us who had the mod save the table is read from the backup', async (t) => {
  const dir = tmp(t)
  state(dir, 'log')
  const file = path.join(dir, 'SpireAdvisor.config.json')
  const ours = async () => (await setup({ dir, character: 'IRONCLAD' })).ours
  assert.equal(await ours(), false, 'nothing was changed yet')
  enableRecord(file)
  assert.equal(await ours(), true)
  fs.writeFileSync(file + '.ojousama-bak', config(false, true))
  assert.equal(await ours(), false, 'the user had switched it on before')
  fs.writeFileSync(file + '.ojousama-bak', '{ "dump')
  assert.equal(await ours(), false, 'in doubt it is theirs')
})

test('the new config is written beside the old one, then takes its place', (t) => {
  const file = path.join(tmp(t), 'c.json')
  fs.writeFileSync(file, CONFIG)
  const did = []
  const spy = { ...fs, writeFileSync: (f, ...a) => { did.push('write ' + path.basename(f)); fs.writeFileSync(f, ...a) }, renameSync: (a, b) => { did.push('rename to ' + path.basename(b)); fs.renameSync(a, b) } }
  enableRecord(file, { fs: spy })
  assert.deepEqual([did.includes('write c.json'), did.at(-1)], [false, 'rename to c.json'])
  const stuck = { ...fs, renameSync: () => { throw Object.assign(new Error('no'), { code: 'EPERM' }) } }
  fs.writeFileSync(file, CONFIG)
  assert.equal(enableRecord(file, { fs: stuck }).ok, false)
  assert.equal(fs.readFileSync(file, 'utf8'), CONFIG)
  assert.equal(fs.readdirSync(path.dirname(file)).length, 2, 'nothing left lying about')
})

test('a config that is damaged or missing is left as it is', (t) => {
  const dir = tmp(t)
  const file = path.join(dir, 'c.json')
  for (const bad of ['{ "log_decisions": false', '[]', 'null']) {
    fs.writeFileSync(file, bad)
    const { ok, error } = enableRecord(file)
    assert.equal(ok, false)
    assert.ok(error)
    assert.equal(fs.readFileSync(file, 'utf8'), bad)
    assert.deepEqual(fs.readdirSync(dir), ['c.json'])
  }
  assert.equal(enableRecord(path.join(dir, 'none.json')).ok, false)
})

// ── The model ──

const BODY = Buffer.from('weights '.repeat(5000))
const SMALL = [{ ...WEIGHTS[0], bytes: BODY.length, sha256: createHash('sha256').update(BODY).digest('hex') }]
/** Answers like GitHub, a piece at a time. */
const server = (body = BODY, { status = 200, onPiece = () => {}, breaks } = {}) => async (url, { signal } = {}) => {
  let at = 0
  return new Response(new ReadableStream({
    pull(c) {
      if (signal?.aborted) return c.error(signal.reason)
      if (breaks && at >= breaks) return c.error(new TypeError('network error'))
      if (at >= body.length) return c.close()
      c.enqueue(body.subarray(at, at + 4000))
      at += 4000
      onPiece(at)
    },
  }), { status })
}

test('the list: six characters, those of the setting, each a file of the release', () => {
  assert.deepEqual(WEIGHTS.map((w) => w.id), manifest.settings.find((s) => s.key === 'character').options.map((o) => o.value))
  for (const w of WEIGHTS) {
    assert.match(w.file, new RegExp(`^${w.id}-[\\w-]+\\.pt$`))
    assert.match(w.sha256, /^[0-9a-f]{64}$/)
    assert.ok(w.bytes > 80e6 && w.bytes < 120e6 && w.zh && w.en)
  }
})

test('a download: from the release, with progress, under its name only when it is right', async (t) => {
  const dir = path.join(tmp(t), 'models')
  const seen = []
  const urls = []
  const names = new Set()
  const get = server(BODY, { onPiece: () => fs.readdirSync(dir).forEach((n) => names.add(n)) })
  const done = await install('IRONCLAD', { dir, weights: SMALL, fetch: (url, init) => { urls.push(url); return get(url, init) }, onProgress: (n) => seen.push(n) })
  assert.deepEqual(done, { ok: true, file: path.join(dir, SMALL[0].file) })
  assert.deepEqual(urls, ['https://github.com/YuuLuo/spirenet/releases/download/v2.2/IRONCLAD-s49r4-h18-v97070-ema.pt'])
  assert.ok(fs.readFileSync(done.file).equals(BODY))
  assert.deepEqual([...names], [SMALL[0].file + '.part'])
  assert.deepEqual(fs.readdirSync(dir), [SMALL[0].file])
  assert.equal(seen.at(-1), BODY.length)
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b))
})

test('what is wrong, short, long, refused or cut off leaves nothing behind', async (t) => {
  const dir = tmp(t)
  const wrong = Buffer.from(BODY)
  wrong[7] ^= 1
  const cases = [[server(wrong), 'mismatch'], [server(BODY.subarray(1)), 'mismatch'], [server(Buffer.concat([BODY, BODY])), 'mismatch'],
    [server(Buffer.from('nope'), { status: 404 }), 'network'], [server(BODY, { breaks: 8000 }), 'network'], [async () => { throw new TypeError('fetch failed') }, 'network']]
  for (const [fetch, error] of cases) {
    assert.deepEqual(await install('IRONCLAD', { dir, weights: SMALL, fetch }), { ok: false, error })
    assert.deepEqual(fs.readdirSync(dir), [])
  }
})

test('a folder that cannot be written to is said to be that', async (t) => {
  const file = path.join(tmp(t), 'models')
  fs.writeFileSync(file, 'a file where the folder should be')
  assert.deepEqual(await install('IRONCLAD', { dir: file, weights: SMALL, fetch: server() }), { ok: false, error: 'disk' })
})

test('cancelled half way: nothing is left', async (t) => {
  const dir = tmp(t)
  const stop = new AbortController()
  const result = await install('IRONCLAD', { dir, weights: SMALL, fetch: server(BODY, { onPiece: (n) => { if (n > 12000) stop.abort() } }), signal: stop.signal })
  assert.deepEqual(result, { ok: false, error: 'cancelled' })
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('a right file that is there already is kept; a wrong one replaced', async (t) => {
  const dir = tmp(t)
  const file = path.join(dir, SMALL[0].file)
  fs.writeFileSync(file, BODY)
  assert.equal((await install('IRONCLAD', { dir, weights: SMALL, fetch: () => assert.fail('no need to go online') })).ok, true)
  fs.writeFileSync(file, 'half')
  assert.equal((await install('IRONCLAD', { dir, weights: SMALL, fetch: server() })).ok, true)
  assert.ok(fs.readFileSync(file).equals(BODY))
})

// ── The card ──

/** The plugin on a folder in that state. */
async function card(t, step, options = {}) {
  const dir = tmp(t)
  state(dir, step)
  const before = process.env.SPIRE_ADVISOR_LOG_DIR
  process.env.SPIRE_ADVISOR_LOG_DIR = dir
  const pet = fakePet(t, { manifest, ...options })
  delete require.cache[require.resolve('../main')]
  const plugin = require('../main')
  t.after(async () => {
    await plugin.stop()
    if (before === undefined) delete process.env.SPIRE_ADVISOR_LOG_DIR
    else process.env.SPIRE_ADVISOR_LOG_DIR = before
  })
  await plugin.start(pet)
  await pet.advance(SEC)
  return { pet, dir, plugin }
}

/** Lets real files and streams get on until it is so. */
async function until(pet, so) {
  for (let i = 0; i < 2000 && !so(); i++) await pet.advance(1)
  assert.ok(so(), 'waited in vain for ' + so)
}

const CARDS = {
  mod: [/SpireAdvisor/, 'workshop', '去创意工坊', 'Open the Workshop'],
  'run-once': [/设置 → 模组|Settings → Mods/, 'launch', '启动游戏', 'Start the game'],
  weights: [/铁甲战士|Ironclad/, 'download', '下载（82 MB）', 'Download (82 MB)'],
  log: [/看得懂|follow/, 'log', '打开', 'Turn on'],
  ready: [/准备好了|Ready/, 'launch', '启动游戏', 'Start the game'],
}
for (const [step, [status, id, zh, en]] of Object.entries(CARDS)) {
  for (const lang of ['zh', 'en']) {
    test(`the card, ${step}, ${lang}: what is missing, and one button for it`, async (t) => {
      const { pet } = await card(t, step, { lang })
      assert.match(pet.card.status, status)
      assert.deepEqual(pet.card.button, { id, label: lang === 'zh' ? zh : en })
      assert.equal(pet.did('panel').length, 1, 'said once')
      if (lang === 'en') assert.doesNotMatch(JSON.stringify(pet.calls), /[一-鿿]/)
      await pet.advance(30 * SEC)
      assert.equal(pet.did('panel').length, 1, 'and not again while nothing changes')
    })
  }
}

for (const lang of ['zh', 'en']) {
  test(`the card, a mod too old, ${lang}`, async (t) => {
    const { pet, dir } = await card(t, 'mod', { lang })
    fs.writeFileSync(path.join(dir, 'advisor.log'), OLD(dir))
    await pet.advance(6 * SEC)
    assert.match(pet.card.status, lang === 'zh' ? /1\.2\.0.*太旧/ : /1\.2\.0.*too old/)
    assert.equal(pet.card.button.id, 'workshop')
  })
}

test('the buttons that open something open what is allowed in plugin.json', async (t) => {
  for (const [step, url] of [['mod', 'https://steamcommunity.com/sharedfiles/filedetails/?id=3845124339'], ['run-once', 'steam://rungameid/2868840'], ['ready', 'steam://rungameid/2868840']]) {
    await t.test(step, async (t) => {
      const { pet } = await card(t, step)
      await pet.tell('panel', pet.card.button.id)
      assert.deepEqual(pet.did('open'), [url])
      assert.ok(manifest.links.some((l) => url.startsWith(l)))
    })
  }
})

test('the card goes on by itself when the user has done a step', async (t) => {
  const { pet, dir } = await card(t, 'mod')
  state(dir, 'weights')
  await pet.advance(6 * SEC)
  assert.equal(pet.card.button.id, 'download')
  await pet.tell('settings', { ...pet.settings, character: 'DEFECT' })
  assert.match(pet.card.status, /故障机器人/)
  assert.equal(pet.card.button.label, '下载（112 MB）')
})

test('switching the record on: only while the game is closed', async (t) => {
  let open = true
  const { pet, dir } = await card(t, 'log', { answers: { running: () => open } })
  const config = () => fs.readFileSync(path.join(dir, 'SpireAdvisor.config.json'), 'utf8')
  assert.deepEqual(pet.card.button, { id: 'log', label: '先退出游戏', disabled: true })
  await pet.tell('panel', 'log')
  assert.equal(config(), CONFIG)
  open = false
  await pet.advance(6 * SEC)
  assert.deepEqual(pet.card.button, { id: 'log', label: '打开' })
  open = true // started just before the click
  await pet.tell('panel', 'log')
  assert.equal(config(), CONFIG)
  open = false
  await pet.tell('panel', 'log')
  assert.equal(config(), RECORDING)
  assert.match(pet.card.status, /准备好了/)
})

test('a damaged config: she says so', async (t) => {
  const { pet, dir } = await card(t, 'log')
  fs.writeFileSync(path.join(dir, 'SpireAdvisor.config.json'), '{ "log_dec')
  await pet.tell('panel', 'log')
  assert.match(pet.card.status, /设置文件/)
})

test('downloading: progress and a way to stop', async (t) => {
  let more
  const { pet, dir } = await card(t, 'weights', { fetch: async (url, { signal }) => new Response(new ReadableStream({ start(c) { more = (n) => c.enqueue(new Uint8Array(n)); signal.addEventListener('abort', () => c.error(signal.reason)) } })) })
  await pet.tell('panel', 'download')
  await until(pet, () => more)
  more(20e6)
  await until(pet, () => /20 /.test(pet.card.status))
  assert.match(pet.card.status, /铁甲战士.*20 \/ 82 MB/)
  assert.deepEqual(pet.card.button, { id: 'cancel', label: '取消' })
  assert.ok(Math.abs(pet.card.progress - 0.24) < 0.01)
  await pet.tell('panel', 'download')
  assert.equal(pet.did('fetch').length, 1, 'not twice')
  await pet.tell('panel', 'cancel')
  await until(pet, () => pet.card.button.id === 'download')
  assert.equal(pet.card.progress, undefined)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'models')), [])
})

test('a download that fails: why, and how to do it oneself', async (t) => {
  const { pet, dir } = await card(t, 'weights', { fetch: async () => { throw new TypeError('fetch failed') } })
  await pet.tell('panel', 'download')
  await until(pet, () => pet.card.button.id === 'manual')
  await pet.advance(6 * SEC)
  assert.match(pet.card.status, /GitHub/)
  assert.ok(pet.card.status.includes(WEIGHTS[0].file) && pet.card.status.includes(path.join(dir, 'models')))
  assert.deepEqual(pet.card.button, { id: 'manual', label: '自己下载' })
  await pet.tell('panel', 'manual')
  assert.deepEqual(pet.did('open'), ['https://github.com/YuuLuo/spirenet/releases/tag/v2.2'])
  assert.equal(pet.card.button.id, 'download', 'and it can be tried again')
})

test('stopped in the middle of a download: it ends, and `pet` hears nothing', async (t) => {
  let signal
  const { pet, dir, plugin } = await card(t, 'weights', { fetch: async (url, init) => { signal = init.signal; return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1e6)); signal.addEventListener('abort', () => c.error(signal.reason)) } })) } })
  await pet.tell('panel', 'download')
  await until(pet, () => signal && /：1 /.test(pet.card.status))
  await plugin.stop()
  const count = pet.calls.length
  assert.equal(signal.aborted, true)
  await until(pet, () => !fs.readdirSync(path.join(dir, 'models')).length)
  await pet.advance(300 * SEC)
  assert.equal(pet.calls.length, count)
})

test('a link that nothing on this computer opens is no crash: the card says so', async (t) => {
  const { pet } = await card(t, 'ready', { answers: { open: () => { throw new Error('no application for steam:') } } })
  await pet.tell('panel', 'launch')
  assert.match(pet.card.status, /打不开/)
  assert.equal(pet.logs.length, 1)
})

test('not knowing whether the game is open is no crash either', async (t) => {
  const { pet } = await card(t, 'log', { answers: { running: () => { throw new Error('no window list') } } })
  assert.deepEqual(pet.card.button, { id: 'log', label: '打开' })
})

test('where the mod has its words and its model; a model on another computer is none of ours', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spire-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const look = (server) => {
    const line = `08:00:00.123 INFO SpireAdvisor 1.9.0 init: mod dir ${dir}, data dir ${dir}, config ${path.join(dir, 'c.json')}, server ${server}, autoManage=True\n`
    fs.writeFileSync(path.join(dir, 'advisor.log'), line)
    const { vocabDir, port } = setup({ dir, character: 'IRONCLAD' })
    return [vocabDir, port]
  }
  const vocab = path.join(dir, 'vocab')
  assert.deepEqual(look('127.0.0.1:47801'), [vocab, 47801])
  assert.deepEqual(look('localhost:47802'), [vocab, 47802])
  assert.deepEqual(look('192.168.1.7:47800'), [vocab, null])
  assert.deepEqual(look('nonsense'), [vocab, null])
  fs.rmSync(path.join(dir, 'advisor.log'))
  const { vocabDir, port } = setup({ dir, character: 'IRONCLAD' })
  assert.deepEqual([vocabDir, port], [null, null])
})
