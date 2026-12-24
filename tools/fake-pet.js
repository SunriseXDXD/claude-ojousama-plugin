'use strict'
// A stand-in for the `pet` a plugin gets (docs/api.md), for tests with node:test. It remembers every call and has the
// clock in its hands: setTimeout, setInterval and Date only move with advance().
//
//   test('…', async (t) => {
//     const pet = fakePet(t, { manifest: require('../plugin.json'), settings: { loud: true }, answers: { react: 'face', running: () => true } })
//     await plugin.start(pet)
//     await pet.advance(6000)
//     pet.did('react')            // the first argument of every pet.react(…)
//     await pet.tell('panel', 'go')   // what onPanel, onSettings, onCharacter and onCommand hear
//     pet.card                    // the last pet.panel(…)
//   })
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ANSWERS = { react: 'said', choose: null, comment: null, context: undefined, accompany: undefined, running: false, open: undefined }

/** t: the test's context. manifest: the plugin.json, for the defaults of the settings not given. answers: per call a value, or a function of its arguments (may throw or return a promise). */
function fakePet(t, { lang = 'zh', character = { id: 'ojousama', name: 'Claude 大小姐', me: '本小姐' }, manifest = {}, settings: chosen = {}, answers = {}, fetch, now = Date.UTC(2026, 0, 5, 12) } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now })
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-pet-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }))
  const settings = { ...Object.fromEntries((manifest.settings || []).map((s) => [s.key, s.default])), ...chosen }
  const listeners = { character: [], settings: [], panel: [], command: [] }
  // Lets everything that is only waiting for promises (or for small files) get on.
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
  }

  const pet = { lang, character, dataDir, settings, calls: [], logs: [], card: null }
  for (const name of Object.keys(ANSWERS)) {
    pet[name] = async (...args) => {
      pet.calls.push({ name, args, at: Date.now() })
      const answer = name in answers ? answers[name] : ANSWERS[name]
      return typeof answer === 'function' ? answer(...args) : answer
    }
  }
  pet.panel = (state) => {
    pet.calls.push({ name: 'panel', args: [state], at: Date.now() })
    pet.card = structuredClone(state) // it goes to another process
  }
  pet.log = (...args) => void pet.logs.push(args.map(String).join(' '))
  pet.fetch = async (...args) => {
    pet.calls.push({ name: 'fetch', args, at: Date.now() })
    if (!fetch) throw new Error('fakePet: give it a fetch to use pet.fetch')
    return fetch(...args)
  }
  pet.onCharacter = (fn) => void listeners.character.push(fn)
  pet.onSettings = (fn) => void listeners.settings.push(fn)
  pet.onPanel = (fn) => void listeners.panel.push(fn)
  pet.onCommand = (fn) => void listeners.command.push(fn)

  // For the test:
  pet.did = (name) => pet.calls.filter((c) => c.name === name).map((c) => c.args[0])
  pet.tell = async (event, value) => {
    if (event === 'character' || event === 'settings') pet[event] = value
    for (const fn of listeners[event]) fn(value)
    await settle()
  }
  pet.advance = async (ms) => {
    await settle()
    for (const end = Date.now() + ms; Date.now() < end; await settle()) t.mock.timers.tick(Math.min(250, end - Date.now()))
  }
  return pet
}

module.exports = { fakePet }
