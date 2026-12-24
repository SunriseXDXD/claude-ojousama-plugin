'use strict'
// The smallest plugin that does something: she waves and says hello when it starts, and again when the button on its
// card is pressed. Everything a plugin can use is in docs/api.md.

let pet
let timer

const T = (zh, en) => (pet.lang === 'zh' ? zh : en)

function card(status) {
  pet.panel({ status, button: { id: 'hello', label: T('再打一次招呼', 'Say hello again') } })
}

async function sayHello() {
  // She decides whether this is a good moment: 'said', 'face' (only the wave) or 'quiet'. Take the answer as it is.
  const how = await pet.react({ anim: 'wave', text: T('喂，插件装好了，听得见吗？', 'Hey, the plugin works. Can you hear me?') })
  card(how === 'said' ? T('打过招呼了', 'Said hello') : T('她正忙，这次没打招呼', 'She was busy, so no hello this time'))
}

module.exports = {
  async start(p) {
    pet = p
    pet.log('hello from', pet.character.name)
    card(T('准备好了', 'Ready'))
    pet.onPanel((button) => button === 'hello' && sayHello())
    if (pet.settings.greet) timer = setTimeout(sayHello, 1500) // start() should be done quickly: the rest comes later
  },

  async stop() {
    clearTimeout(timer)
  },
}
