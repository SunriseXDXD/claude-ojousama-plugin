'use strict'

// What the mod writes around the name of a card, a place or a choice.
const BEFORE = /^(选牌|打出|喝下|丢弃|购买|领取( 遗物| 药水)?|拿取|升级|变化|附魔|移除|弃掉|选择|路线|(卡包|选项|Bundle|Option) \d+:|Take( relic| potion)?|Play|Use|Discard|Buy|Upgrade|Transform|Enchant|Remove|Pick|Go) /
const AFTER = /( -> .*|（第\d+行）| \(row \d+\)| \(\d+(金|g)\)|（余\d+张）| \(\d+ left\))$/
const SKIP = /^(跳过|Skip)/

/** The bare name in a label; null for "nothing", which has none. */
const nameOf = (label) => (!label || SKIP.test(label) ? null : label.replace(BEFORE, '').replace(AFTER, ''))

/** The kind of place on the map: "商店" in "路线 左 · 商店（第2行）". */
const placeOf = (label) => (label ? nameOf(label).replace(/^.* · /, '') : null)

/** How high on the map; null when the label doesn't say. */
const rowOf = (label) => Number((/（第(\d+)行）$| \(row (\d+)\)$/.exec(label || '') || []).slice(1).find(Boolean)) || null

/** Whom a card was played on: "树叶史莱姆" in "打出 打击 -> 树叶史莱姆（中） #2". Null for oneself, or nobody. */
function foeOf(label) {
  const [, name = ''] = / -> (.+)$/.exec(label || '') || []
  const bare = name.replace(/ #\d+$/, '').replace(/（.+?）$| \([^)]*\)$/, '')
  return !bare || /^(自己|self)$/.test(bare) ? null : bare
}

/** What it cost in the shop; 0 when the label doesn't say. */
const priceOf = (label) => Number((/ \((\d+)(金|g)\)$/.exec(label || '') || [])[1]) || 0

module.exports = { SKIP, nameOf, placeOf, rowOf, foeOf, priceOf }
