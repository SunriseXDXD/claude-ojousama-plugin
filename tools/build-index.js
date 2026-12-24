'use strict'
// Writes index.json: which plugins there are, and every file of each with its size and SHA-256. The app downloads the
// files of exactly that commit from raw.githubusercontent.com and refuses anything that doesn't match, so everything
// is read from git (what GitHub serves), not from the working folder (on Windows its line endings differ).
//   node tools/build-index.js           write index.json (commit the plugins first, then the index)
//   node tools/build-index.js --check   only look for mistakes in plugins/, committed or not
const { createHash } = require('node:crypto')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const API = 1 // see docs/api.md
const MAX_FILES = 200 // the app's own limits
const MAX_BYTES = 20 * 1024 * 1024
const LEFT_OUT = [/(^|\/)tests\//, /(^|\/)node_modules\//, /^mods\/.*\.cs$/]

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const isText = (v) => isObject(v) && typeof v.zh === 'string' && typeof v.en === 'string'
const listOf = (v, ok) => Array.isArray(v) && v.every(ok)
const unique = (list) => new Set(list).size === list.length
const insidePath = (p) => typeof p === 'string' && !/[\\:*?"<>|\0-\x1f]/.test(p) && p.split('/').every((part) => part && !/[. ]$/.test(part))
const isSetting = (s) =>
  isObject(s) && /^[a-zA-Z][\w-]{0,40}$/.test(s.key) && isText(s.label) &&
  (s.type === 'toggle' ? typeof s.default === 'boolean' : s.type === 'select' && listOf(s.options, (o) => isObject(o) && typeof o.value === 'string' && isText(o.label)) && s.options.some((o) => o.value === s.default))

/** The same rules as in the app (src/main/plugins/manifest.js there), so that a mistake shows up here first. */
const RULES = {
  id: (v, m, folder) => v === folder && /^[a-z][a-z0-9-]{1,40}$/.test(v),
  version: (v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v),
  api: (v) => Number.isInteger(v) && v >= 1 && v <= API,
  main: insidePath,
  name: isText,
  description: isText,
  does: (v) => isObject(v) && ['zh', 'en'].every((l) => listOf(v[l], (s) => typeof s === 'string') && v[l].length),
  platforms: (v) => v === undefined || listOf(v, (p) => typeof p === 'string'),
  links: (v) => v === undefined || listOf(v, (l) => typeof l === 'string' && /^(?!file:)[a-z][a-z0-9+.-]*:\/\/[^/\s]+\/\S*$/i.test(l)),
  settings: (v) => v === undefined || (listOf(v, isSetting) && unique(v.map((s) => s.key))),
  commands: (v) => v === undefined || (listOf(v, (c) => isObject(c) && /^[a-zA-Z][\w-]{0,40}$/.test(c.id) && isText(c)) && unique(v.map((c) => c.id))),
}

function parseManifest(folder, text) {
  let manifest
  try {
    manifest = JSON.parse(text)
  } catch (e) {
    throw new Error(`plugins/${folder}/plugin.json: ${e.message}`)
  }
  for (const [field, ok] of Object.entries(RULES)) if (!ok(manifest[field], manifest, folder)) throw new Error(`plugins/${folder}/plugin.json: "${field}" is missing or wrong (docs/api.md)`)
  return manifest
}

/** Looks at the working folder: every plugin.json, and whether every .js can be read. */
function checkPlugins(root) {
  const dir = path.join(root, 'plugins')
  for (const folder of fs.readdirSync(dir)) {
    const manifest = parseManifest(folder, fs.readFileSync(path.join(dir, folder, 'plugin.json'), 'utf8'))
    if (!fs.existsSync(path.join(dir, folder, manifest.main))) throw new Error(`plugins/${folder}: ${manifest.main} is missing`)
    for (const file of fs.readdirSync(path.join(dir, folder), { recursive: true })) {
      if (!/\.js$/.test(file) || /(^|[\\/])node_modules[\\/]/.test(file)) continue
      const { status, stderr } = spawnSync(process.execPath, ['--check', path.join(dir, folder, file)], { encoding: 'utf8' })
      if (status) throw new Error(`plugins/${folder}/${file}\n${stderr}`)
    }
  }
}

function buildIndex(root) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024 })
  const list = (...args) => git(...args).toString('utf8').split('\0').filter(Boolean)
  const changed = list('status', '--porcelain', '-z', '--untracked-files=all', '--', 'plugins')
  if (changed.length) throw new Error('Commit the changes in plugins/ first; the index points to a commit:\n' + changed.join('\n'))

  const plugins = new Map() // folder -> [{ path, blob }]
  for (const line of list('ls-tree', '-r', '-z', 'HEAD', '--', 'plugins/')) {
    const [, mode, blob, folder, file] = line.match(/^(\d+) \w+ ([0-9a-f]+)\tplugins\/([^/]+)\/(.+)$/s) || []
    if (!folder) throw new Error('only folders belong in plugins/: ' + line)
    if (!mode.startsWith('100')) throw new Error(`plugins/${folder}/${file}: links and submodules can't be downloaded`)
    if (!plugins.has(folder)) plugins.set(folder, [])
    if (!LEFT_OUT.some((r) => r.test(file))) plugins.get(folder).push({ path: file, blob })
  }

  const before = fs.existsSync(path.join(root, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8')).plugins : []
  return {
    v: 1,
    plugins: [...plugins].map(([folder, found]) => {
      const bodies = new Map(found.map((f) => [f.path, git('cat-file', 'blob', f.blob)]))
      const { id, version, api, main, name, description, does, platforms } = parseManifest(folder, String(bodies.get('plugin.json') || ''))
      if (!bodies.has(main)) throw new Error(`plugins/${folder}: ${main} is missing`)
      const files = [...bodies].map(([file, body]) => ({ path: file, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }))
      const odd = files.find((f) => !insidePath(f.path))
      if (odd) throw new Error(`plugins/${folder}/${odd.path}: this name doesn't work on every system`)
      if (!unique(files.map((f) => f.path.toLowerCase()))) throw new Error(`plugins/${folder}: two files differ only in upper and lower case`)
      if (files.length > MAX_FILES || files.reduce((sum, f) => sum + f.bytes, 0) > MAX_BYTES) throw new Error(`plugins/${folder}: more than ${MAX_FILES} files or 20 MB; the app won't install it`)
      const old = before.find((p) => p.id === id)
      if (old && old.version === version && JSON.stringify(old.files) !== JSON.stringify(files)) throw new Error(`plugins/${folder} has changed but is still ${version}: give it a new version in plugin.json, or nobody gets the change`)
      // The last commit that touched it, not HEAD: committing the index doesn't change the index.
      const ref = String(git('log', '-1', '--format=%H', '--', 'plugins/' + folder)).trim()
      return { id, version, api, name, description, does, ...(platforms ? { platforms } : {}), ref, path: 'plugins/' + folder, files }
    }),
  }
}

module.exports = { buildIndex, checkPlugins }

if (require.main === module) {
  const args = process.argv.slice(2)
  const root = args.includes('--root') ? path.resolve(args[args.indexOf('--root') + 1]) : path.join(__dirname, '..')
  try {
    checkPlugins(root)
    if (args.includes('--check')) console.log('plugins/ is fine')
    else {
      const index = buildIndex(root)
      fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify(index, null, 2) + '\n')
      for (const p of index.plugins) console.log(`${p.id} ${p.version}: ${p.files.length} files at ${p.ref.slice(0, 7)}`)
      console.log('index.json written. Commit it and push.')
    }
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
