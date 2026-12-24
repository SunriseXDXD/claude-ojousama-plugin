'use strict'
const path = require('node:path')

// With `dump_frames` on, the mod saves what the table looked like at every decision, as it comes up:
// frames/<run>/<number>-<kind>.bin; "-auto" behind the kind when the step needed no decision.

const RUN = /^[0-9a-f]{8}-\d+$/
const FILE = /^(\d+)-(.+)\.bin$/
const STEP = 6 * 4 // where a file says which step it belongs to
const BACK = 20 // files to look into
const KEEP = 3 // runs

/** The files with the tables, whatever is in them: finds the one of a decision, and clears away old runs. */
class Frames {
  constructor({ dir, fs = require('node:fs') }) {
    this.dir = path.join(dir, 'frames')
    this.fs = fs
  }

  /** What the mod saved at this step, null when there is nothing. kind: as the log has it, like 'CardReward'. A glance at the map has the same step but another kind. */
  find(run, step, kind) {
    for (const { bytes, at } of this.latest(run, (m) => m[2] === kind)) if (at === step) return bytes
    return null
  }

  /** What came of this step: the first table of the one after it, whatever kind that is. */
  next(run, step) {
    let first = null
    for (const { bytes, at } of this.latest(run)) {
      if (at === step + 1) first = bytes
      else if (at <= step) break
    }
    return first
  }

  /** The last tables of a run, the newest first, each read only when it is asked for: { bytes, at: its step }. */
  *latest(run, fits = () => true) {
    if (!RUN.test(run)) return
    const files = this.names(run).map((name) => FILE.exec(name)).filter((m) => m && fits(m)).sort((a, b) => b[1] - a[1])
    for (const [name] of files.slice(0, BACK)) {
      const bytes = quietly(() => this.fs.readFileSync(path.join(this.dir, run, name))) // null: in use or just deleted, as if it weren't there
      if (bytes && bytes.length >= STEP + 4) yield { bytes, at: bytes.readInt32LE(STEP) }
    }
  }

  /** Deletes the files of all runs but the last three; `run`, the one that is on, is one of them. */
  tidy(run) {
    const others = this.runs().filter((name) => name !== run)
      .map((name) => ({ name, at: this.playedAt(name) }))
      .sort((a, b) => b.at - a.at)
    for (const { name } of others.slice(KEEP - 1)) {
      const folder = path.join(this.dir, name)
      for (const file of this.names(name)) {
        if (/\.bin$/.test(file)) quietly(() => this.fs.unlinkSync(path.join(folder, file)))
      }
      quietly(() => this.fs.rmdirSync(folder)) // only when nothing else is in it
    }
  }

  /** The folders the mod made. A link by such a name is none. */
  runs() {
    return quietly(() => this.fs.readdirSync(this.dir, { withFileTypes: true }).filter((e) => e.isDirectory() && RUN.test(e.name)).map((e) => e.name)) || []
  }

  names(run) {
    return quietly(() => this.fs.readdirSync(path.join(this.dir, run))) || []
  }

  /** When its last file was written. */
  playedAt(run) {
    const last = this.names(run).filter((name) => FILE.test(name)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0]
    return (last && quietly(() => this.fs.statSync(path.join(this.dir, run, last)).mtimeMs)) || 0
  }
}

function quietly(fn) {
  try { return fn() } catch { return null }
}

module.exports = { Frames }
