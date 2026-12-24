'use strict'
// A stand-in for the server the mod starts for its model. It answers about the handmade tables in fixtures/frames what the weights said.
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { parse } = require('../src/frame')

const FRAMES = path.join(__dirname, 'fixtures', 'frames')
const EXPECTED = JSON.parse(fs.readFileSync(path.join(FRAMES, 'expected.json'), 'utf8'))
const made = (name) => parse(fs.readFileSync(path.join(FRAMES, name + '.bin')))
const FLAGS = 134216475

/** What the weights answered: several rows with one label share what it got. */
function answer(name, asked) {
  const { rows, answers, byHp } = EXPECTED[name]
  const frame = made(name)
  const about = byHp ? byHp[asked.me.hp]
    : asked.turn.incoming === 0 && frame.turn.incoming > 0 ? answers.quiet
      : asked.me.hp !== frame.me.hp ? answers.healthy
        : asked.foes.some((f, i) => f.hp !== frame.foes[i].hp) ? answers.sturdy : answers.now
  return rows.map((label) => (about[label] || 0) / rows.filter((l) => l === label).length)
}

/** A stand-in for the mod's server. reply(header, frame) → what to send, undefined for the usual, null for silence. */
async function server(t, name, reply = () => undefined) {
  const heard = []
  const sockets = new Set()
  const it = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {}).on('close', () => sockets.delete(socket))
    let bytes = Buffer.alloc(0)
    socket.on('data', (more) => {
      bytes = Buffer.concat([bytes, more])
      while (bytes.length >= 4 && bytes.length >= 4 + bytes.readUInt32LE(0)) {
        const message = bytes.subarray(4, 4 + bytes.readUInt32LE(0))
        bytes = bytes.subarray(4 + message.length)
        const header = JSON.parse(message.subarray(4, 4 + message.readUInt32LE(0)).toString('utf8'))
        const body = message.subarray(4 + message.readUInt32LE(0))
        const frame = body.length ? parse(body) : null
        heard.push({ ...header, frame })
        const usual = () => header.op === 'hello' ? { ok: true, reset_flags: FLAGS, model_is_dread: false }
          : { ok: true, id: header.id, actions: answer(it.playing, frame).map((prob, row) => ({ row, prob })).sort((a, b) => b.prob - a.prob) }
        const said = reply(header, frame, socket)
        if (said === null) continue
        const json = Buffer.from(JSON.stringify(said === undefined ? usual() : said))
        const head = Buffer.alloc(4)
        head.writeUInt32LE(json.length)
        // In pieces, as it may come over the wire.
        const all = Buffer.concat([head, json])
        socket.write(all.subarray(0, 3))
        setImmediate(() => socket.destroyed || socket.write(all.subarray(3)))
      }
    })
  })
  it.playing = name
  await new Promise((done) => it.listen(0, '127.0.0.1', done))
  t.after(() => { for (const s of sockets) s.destroy(); it.close() })
  return Object.assign(it, { heard, port: it.address().port, sockets })
}

module.exports = { server, answer, made, EXPECTED, FLAGS }
