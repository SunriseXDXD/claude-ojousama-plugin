'use strict'

// What ending the turn now would cost. The mod works that out, but it goes on counting on wax relics that have melted (1.9.0).
// So it is done again here, and where the two can't be brought together, nothing is known: better no number than a wrong one.

const CAP = 20 // what BEATING_REMNANT lets through in a turn
const BARE = ['ORICHALCUM', 'FAKE_ORICHALCUM'] // block at the end of the turn for who has none
const BY_HAND = ['CLOAK_CLASP', 'TUNGSTEN_ROD'] // it hangs on the cards in hand, or on every single hit

/** The table with the right numbers in `turn`; relic(key): the number of a relic (names.js), null when nobody knows. */
function settle(frame, relic) {
  const { turn, relics } = frame
  const melted = relics.filter((r) => r.melted)
  if (!turn || turn.unknown || !melted.length) return frame
  const nothing = { ...frame, turn: { ...turn, unknown: true, diesNow: false, diesAnyway: false } }

  const is = (key) => (r) => r.id === relic(key)
  if ([...BARE, ...BY_HAND, 'BEATING_REMNANT'].some((key) => relic(key) === null) || BY_HAND.some((key) => melted.some(is(key)))) return nothing
  const bareOf = (list) => list.filter((r) => BARE.some((key) => is(key)(r))).reduce((all, r) => all + r.amount, 0)
  const capOf = (list) => (list.some(is('BEATING_REMNANT')) ? CAP : Infinity)
  const gone = { bare: bareOf(melted), cap: melted.some(is('BEATING_REMNANT')) }
  if (!gone.bare && !gone.cap) return frame

  // The mod has `bare` in the block at the end only as long as there is no other.
  const all = bareOf(relics)
  const solid = turn.endBlock - (turn.block ? 0 : all)
  const cost = (bare, cap) => {
    const loss = (block) => Math.min(cap, Math.max(0, turn.incoming + turn.endDamage - turn.block - solid - block) + turn.endLoss)
    const now = loss(turn.block ? 0 : bare)
    return { lossNow: now, lossMin: Math.min(now, loss(turn.blockReachable)) }
  }
  const said = cost(all, capOf(relics))
  if (solid < 0 || said.lossNow !== turn.lossNow || said.lossMin !== turn.lossMin) return nothing
  const right = cost(all - gone.bare, capOf(relics.filter((r) => !r.melted)))
  return { ...frame, turn: { ...turn, ...right, diesNow: right.lossNow >= turn.hp, diesAnyway: right.lossMin >= turn.hp } }
}

module.exports = { settle }
