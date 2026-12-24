'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { fakePet } = require('../../../tools/fake-pet')
const manifest = require('../plugin.json')

/** Every test gets its own copy of the plugin, as every start in the app does. */
function load() {
  delete require.cache[require.resolve('../main')]
  return require('../main')
}

test('says hello with a face, and shows it on its card', async (t) => {
  const pet = fakePet(t, { manifest })
  await load().start(pet)
  await pet.advance(5000)
  const [hello] = pet.did('react')
  assert.equal(hello.anim, 'wave')
  assert.match(hello.text, /插件/)
  assert.match(pet.card.status, /打过招呼/)
})

test('in English for an English user', async (t) => {
  const pet = fakePet(t, { manifest, lang: 'en' })
  await load().start(pet)
  await pet.advance(5000)
  assert.doesNotMatch(JSON.stringify(pet.calls), /[一-鿿]/)
})

test('without the greeting when that is switched off; the button still works', async (t) => {
  const pet = fakePet(t, { manifest, settings: { greet: false } })
  await load().start(pet)
  await pet.advance(5000)
  assert.equal(pet.did('react').length, 0)
  await pet.tell('panel', pet.card.button.id)
  assert.equal(pet.did('react').length, 1)
  await pet.tell('settings', { greet: true })
  assert.equal(pet.did('react').length, 1, 'changing the setting is no reason to speak')
})

test('takes a no for an answer', async (t) => {
  const pet = fakePet(t, { manifest, answers: { react: 'quiet' } })
  await load().start(pet)
  await pet.advance(60000)
  assert.equal(pet.did('react').length, 1, 'not said again later')
  assert.match(pet.card.status, /正忙/)
})

test('stops before it has spoken', async (t) => {
  const pet = fakePet(t, { manifest })
  const plugin = load()
  await plugin.start(pet)
  await plugin.stop()
  await pet.advance(60000)
  assert.equal(pet.did('react').length, 0)
})
