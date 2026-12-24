'use strict'
const path = require('node:path')

const MOST = 256 * 1024 // read per poll

/**
 * Follows the JSONL files of one folder and hands over each new line as an object. What was there before start() is
 * the past and stays untold. A file with a later name (they are named by day) takes over once the old one is read to
 * its end. Files are opened for the moment of reading only: another program is writing them.
 */
class JsonlTail {
  constructor({ dir, match, onLine, pollMs = 250, fs = require('node:fs') }) {
    Object.assign(this, { dir, match, onLine, pollMs, fs })
    this.running = false
  }

  start() {
    if (this.running) return
    this.running = true
    this.looked = false // whether we know which files belong to the past
    this.file = null // { name, id, pos, rest }
    this.poll()
    this.timer = setInterval(() => this.poll(), this.pollMs)
  }

  stop() {
    this.running = false
    clearInterval(this.timer)
  }

  poll() {
    if (!this.running) return
    // The names first, then the contents: once a later file is on the list, nobody adds to the earlier one.
    const names = this.names()
    if (!names) return
    if (!this.looked) {
      this.looked = true
      if (names.length) this.file = { name: names.at(-1), id: null, pos: null, rest: Buffer.alloc(0) } // pos null = from its end
    }
    if (!this.file && names.length) this.file = fresh(names.at(-1))
    let left = MOST
    while (this.file && left > 0) {
      const bytes = this.read(left)
      if (!bytes) return
      left -= bytes.length
      if (bytes.length) {
        this.tell(bytes)
        if (!this.running) return
        continue
      }
      const next = names.find((name) => name > this.file.name)
      if (!next) return
      this.file = fresh(next)
    }
  }

  /** The files we follow, oldest first; null when we can't tell right now. */
  names() {
    try {
      return this.fs.readdirSync(this.dir).filter((name) => this.match.test(name)).sort()
    } catch (e) {
      return e.code === 'ENOENT' ? [] : null
    }
  }

  /** The next bytes of the file, none at its end; null when it is locked, to be tried again at the next poll. */
  read(most) {
    const { fs, file } = this
    const full = path.join(this.dir, file.name)
    let fd
    try {
      const { ino, size } = fs.statSync(full, { bigint: true })
      if (file.pos === null) file.pos = Number(size)
      else if (size < file.pos || (file.id !== null && file.id !== ino)) Object.assign(file, fresh(file.name))
      file.id = ino
      const want = Math.min(most, Number(size) - file.pos)
      if (!want) return Buffer.alloc(0)
      fd = fs.openSync(full, 'r')
      const bytes = Buffer.alloc(want)
      const got = fs.readSync(fd, bytes, 0, want, file.pos)
      file.pos += got
      return bytes.subarray(0, got)
    } catch (e) {
      if (e.code !== 'ENOENT') return null
      Object.assign(file, fresh(file.name)) // deleted: whatever comes under this name is new
      return Buffer.alloc(0)
    } finally {
      if (fd !== undefined) fs.closeSync(fd)
    }
  }

  /** Cuts at the line break before decoding, so a character that came in two halves is whole again. */
  tell(bytes) {
    const all = Buffer.concat([this.file.rest, bytes])
    const end = all.lastIndexOf(10) + 1
    this.file.rest = all.subarray(end)
    for (const line of all.toString('utf8', 0, end).split('\n')) {
      let obj = null
      try { obj = JSON.parse(line) } catch {}
      if (obj && typeof obj === 'object') this.onLine(obj)
      if (!this.running) return
    }
  }
}

const fresh = (name) => ({ name, id: null, pos: 0, rest: Buffer.alloc(0) })

module.exports = { JsonlTail }
