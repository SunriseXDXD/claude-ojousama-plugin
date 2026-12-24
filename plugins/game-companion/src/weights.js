'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

// The models that play, from the SpireNet release (MIT). Sizes and sums as of 2026-12-24.
const RELEASE = 'https://github.com/YuuLuo/spirenet/releases'
const WEIGHTS = [
  { id: 'IRONCLAD', zh: '铁甲战士', en: 'Ironclad', file: 'IRONCLAD-s49r4-h18-v97070-ema.pt', bytes: 81839619, sha256: 'c79ee4cafc1fa5939378eabb4855670184c4fb885fea640bbd6e367475a60222' },
  { id: 'SILENT', zh: '静默猎手', en: 'Silent', file: 'SILENT-s59r4-h18-v244774-ema.pt', bytes: 81661535, sha256: 'a9637cc156e593df3516bb838cb0419f587d638efc31b201f68efeeb9175c96c' },
  { id: 'DEFECT', zh: '故障机器人', en: 'Defect', file: 'DEFECT-s48d12-h15-v104813-ema.pt', bytes: 111560593, sha256: '7ccd0b179b1835032d69410c169a5781e6501cc06481e1cb747172b28cf1225f' },
  { id: 'REGENT', zh: '储君', en: 'Regent', file: 'REGENT-s58r4-h15-v64618-ema.pt', bytes: 81504409, sha256: 'd8a02d6ed8370731739ac248924414367459fa8af1c27417aafcd4839eafd2b7' },
  { id: 'NECROBINDER', zh: '亡灵契约师', en: 'Necrobinder', file: 'NECROBINDER-s50r4-h12-v107696-ema.pt', bytes: 81693321, sha256: 'db5b4ef330d0ef63f8ec53ec2eb7ad482ee8f5698b85a9b84c4bf5827fd02b6b' },
  { id: 'FOOL', zh: '愚者', en: 'Fool', file: 'FOOL-s44fr4-h15-v255133-ema.pt', bytes: 81809003, sha256: '579f2cad5bc2076ba39a35d7050fe924ad33d67e2e74370f56037322ac9d52c0' },
]

const fault = (error, cause) => Object.assign(new Error(error, { cause }), { error })
/** Waits for it; what goes wrong is given that name. */
const as = (error, promise) => promise.catch((e) => { throw fault(error, e) })

async function isRight(file, { bytes, sha256 }) {
  try {
    if ((await fs.promises.stat(file)).size !== bytes) return false
    const sum = createHash('sha256')
    for await (const piece of fs.createReadStream(file)) sum.update(piece)
    return sum.digest('hex') === sha256
  } catch {
    return false
  }
}

/**
 * Puts one character's model into `dir`, under its name only once size and sum are right.
 * → { ok, file } | { ok: false, error: 'network' | 'mismatch' | 'disk' | 'cancelled' }
 */
async function install(id, { dir, fetch, onProgress = () => {}, signal, weights = WEIGHTS }) {
  const model = weights.find((w) => w.id === id)
  const file = path.join(dir, model.file)
  const part = file + '.part'
  if (await isRight(file, model)) return { ok: true, file }
  let out
  try {
    await as('disk', fs.promises.mkdir(dir, { recursive: true }))
    const res = await as('network', fetch(`${RELEASE}/download/v2.2/${model.file}`, { signal }))
    if (!res.ok || !res.body) throw fault('network')
    out = await as('disk', fs.promises.open(part, 'w'))
    const sum = createHash('sha256')
    const reader = res.body.getReader()
    let got = 0
    for (;;) {
      const { done, value } = await as('network', reader.read())
      if (signal?.aborted) throw fault('cancelled')
      if (done) break
      got += value.length
      if (got > model.bytes) {
        reader.cancel().catch(() => {})
        throw fault('mismatch')
      }
      sum.update(value)
      await as('disk', out.writeFile(value)) // goes on where the last piece ended
      onProgress(got)
    }
    await as('disk', out.close())
    out = null
    if (got !== model.bytes || sum.digest('hex') !== model.sha256) throw fault('mismatch')
    await as('disk', fs.promises.rename(part, file))
    return { ok: true, file }
  } catch (e) {
    if (!e.error) throw e
    if (out) await out.close().catch(() => {})
    await fs.promises.rm(part, { force: true }).catch(() => {})
    return { ok: false, error: signal?.aborted ? 'cancelled' : e.error }
  }
}

module.exports = { WEIGHTS, RELEASE, install }
