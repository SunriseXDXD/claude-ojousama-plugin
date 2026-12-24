'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildIndex, checkPlugins } = require('../tools/build-index')

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ojousama-index-'))
test.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))

const MANIFEST = { id: 'demo', version: '1.0.0', api: 1, main: 'main.js', name: { zh: '演示', en: 'Demo' }, description: { zh: '说明', en: 'About' }, does: { zh: ['看'], en: ['Looks'] }, platforms: ['win32'], settings: [{ key: 'a', type: 'toggle', default: true, label: { zh: '甲', en: 'A' } }] }
let n = 0
/** A small plugin repository with one committed plugin. */
function repo(files = {}) {
  const root = path.join(temp, 'r' + n++)
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=true', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const write = (name, text) => {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  const manifest = (more) => write('plugins/demo/plugin.json', JSON.stringify({ ...MANIFEST, ...more }))
  fs.mkdirSync(root)
  git('init', '-q')
  write('.gitattributes', '* text=auto\n')
  manifest()
  write('plugins/demo/main.js', 'module.exports = {}\r\n')
  for (const [name, text] of Object.entries(files)) write('plugins/demo/' + name, text)
  const commit = () => (git('add', '-A'), git('commit', '-q', '--allow-empty', '-m', 'x'), git('rev-parse', 'HEAD'))
  return { root, git, write, manifest, commit, head: commit() }
}

test('every file with the size and hash GitHub will serve, at the commit it is in', () => {
  const r = repo({ 'src/a.js': '1\n', 'readme.md': 'x' })
  const index = buildIndex(r.root)
  assert.equal(index.v, 1)
  const [p] = index.plugins
  assert.deepEqual([p.id, p.version, p.api, p.path, p.ref, p.name, p.does, p.platforms], ['demo', '1.0.0', 1, 'plugins/demo', r.head, MANIFEST.name, MANIFEST.does, ['win32']])
  assert.deepEqual(p.files.map((f) => f.path), ['main.js', 'plugin.json', 'readme.md', 'src/a.js'])
  const lf = Buffer.from('module.exports = {}\n') // committed with LF although the file here has CRLF
  assert.deepEqual(p.files[0], { path: 'main.js', bytes: lf.length, sha256: createHash('sha256').update(lf).digest('hex') })
})

test('the same content gives the same index, also after the index itself was committed', () => {
  const r = repo()
  const first = JSON.stringify(buildIndex(r.root))
  assert.equal(JSON.stringify(buildIndex(r.root)), first)
  r.write('index.json', first)
  r.commit()
  assert.equal(JSON.stringify(buildIndex(r.root)), first)
})

test('uncommitted changes in the plugins stop it, others do not', () => {
  const r = repo()
  r.write('README.md', 'x')
  buildIndex(r.root)
  r.write('plugins/demo/main.js', 'changed')
  assert.throws(() => buildIndex(r.root), /main\.js/)
  r.commit()
  buildIndex(r.root)
  r.write('plugins/demo/new.js', 'untracked')
  assert.throws(() => buildIndex(r.root), /new\.js/)
  const cli = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'build-index.js'), '--root', r.root], { encoding: 'utf8' })
  assert.notEqual(cli.status, 0)
  assert.match(cli.stderr, /new\.js/)
  assert.ok(!fs.existsSync(path.join(r.root, 'index.json')))
})

test('tests, node_modules and the sources of mods are left out', () => {
  const r = repo({ 'tests/x.test.js': '', 'src/tests/y.js': '', 'node_modules/z/index.js': '', 'mods/game/Mod.cs': '', 'mods/game/sub/More.cs': '', 'mods/game/Mod.dll': 'x', 'src/keep.cs': '' })
  assert.deepEqual(buildIndex(r.root).plugins[0].files.map((f) => f.path), ['main.js', 'mods/game/Mod.dll', 'plugin.json', 'src/keep.cs'])
})

test('changed files need a new version, or nobody would get them', () => {
  const r = repo()
  r.write('index.json', JSON.stringify(buildIndex(r.root)))
  r.write('plugins/demo/main.js', '// better')
  r.commit()
  assert.throws(() => buildIndex(r.root), /1\.0\.0/)
  r.manifest({ version: '1.0.1' })
  r.commit()
  assert.equal(buildIndex(r.root).plugins[0].version, '1.0.1')
})

test('mistakes in a plugin are found before it is published', () => {
  const r = repo()
  for (const [field, value] of Object.entries({ id: 'other', version: '1.0', api: '1', main: '../x.js', name: { zh: '甲' }, description: 'x', does: ['x'], links: ['https://a.example'], settings: [{ key: 'a', type: 'number', default: 1, label: { zh: '甲', en: 'A' } }], commands: [{ id: 'x', zh: '甲' }] })) {
    r.manifest({ [field]: value })
    assert.throws(() => checkPlugins(r.root), new RegExp(`demo.*${field}`), field)
  }
  r.manifest()
  checkPlugins(r.root)
  r.write('plugins/demo/main.js', 'not js (')
  assert.throws(() => checkPlugins(r.root), /main\.js/)
})

test('this repository itself is fine', () => {
  checkPlugins(path.join(__dirname, '..'))
})
