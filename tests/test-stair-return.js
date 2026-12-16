// STAIR_RETURN_V1: interrupted staircaseMine descent left a walkable
// stair, but unstuckMove dug a brand-new staircase up instead of walking
// the existing one back to memory.mineEntrance. Fix: try walk-back
// (canDig=false) before any new digging, with a per-entrance fail cooldown.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('STAIR_RETURN_V1'))
const a = src.indexOf('function stairReturnDecision')
const b = src.indexOf('// VERTICAL_CHOICE_V1', a)
assert(a > 0 && b > a)
eval(src.slice(a, b))

const pos = { x: -30, y: 44, z: 876 }
const ent = { x: -37, y: 58, z: 879 }
// live case: entrance 14 above, ~7.6 horizontal -> walk existing stair
const d = stairReturnDecision({ pos, entrance: ent, now: 1000000 })
assert.strictEqual(d.tryWalk, true); assert.strictEqual(d.reason, 'walk-existing-stair')
// no / malformed entrance
assert.strictEqual(stairReturnDecision({ pos, entrance: null, now: 0 }).tryWalk, false)
assert.strictEqual(stairReturnDecision({ pos, entrance: { x: 'a', y: 58, z: 879 }, now: 0 }).tryWalk, false)
assert.strictEqual(stairReturnDecision(null).tryWalk, false)
// entrance not above (already at/above it): digging logic decides
assert.strictEqual(stairReturnDecision({ pos, entrance: { x: -37, y: 45, z: 879 }, now: 0 }).reason, 'entrance-not-above')
// stale far entrance is not this tunnel
assert.strictEqual(stairReturnDecision({ pos, entrance: { x: 60, y: 58, z: 879 }, now: 0 }).reason, 'entrance-too-far')
assert.strictEqual(stairReturnDecision({ pos, entrance: { x: -37, y: 120, z: 879 }, now: 0 }).reason, 'entrance-too-far')
// recent failed walk to same entrance cools down, then retries
const key = '-37,58,879'
assert.strictEqual(stairReturnDecision({ pos, entrance: ent, now: 1000000, lastFailKey: key, lastFailAt: 900000 }).reason, 'recent-fail-cooldown')
assert.strictEqual(stairReturnDecision({ pos, entrance: ent, now: 1000000, lastFailKey: key, lastFailAt: 700000 }).tryWalk, true)
assert.strictEqual(stairReturnDecision({ pos, entrance: ent, now: 1000000, lastFailKey: '0,60,0', lastFailAt: 999000 }).tryWalk, true)

// false-success guard: live gotoNear ok=true with gainedY=0 is not success
assert.strictEqual(stairReturnWalkSucceeded({ ok: true, gainedY: 0, distToEntrance: 7.6 }), false)
assert.strictEqual(stairReturnWalkSucceeded({ ok: true, gainedY: 0, distToEntrance: 2.5 }), true)
assert.strictEqual(stairReturnWalkSucceeded({ ok: false, gainedY: 5, distToEntrance: 9 }), true)
assert.strictEqual(stairReturnWalkSucceeded({ ok: false, gainedY: 1, distToEntrance: 9 }), false)
assert.strictEqual(stairReturnWalkSucceeded(null), false)

// wiring: walk-back runs before pathfinder dig-path and vertical digging,
// with canDig disabled so it cannot dig a new route
const unstuck = src.slice(src.indexOf('async function unstuckMove'))
const walkAt = unstuck.indexOf('STAIR_RETURN_V1 walk existing staircase')
assert(walkAt > 0)
assert(walkAt < unstuck.indexOf("pathfinder dig path back to surface"), 'walk-back before dig-path')
assert(walkAt < unstuck.indexOf('VERTICAL_CHOICE_V1 ranked vertical escape'), 'walk-back before vertical digging')
assert(unstuck.includes('bot.pathfinder.movements.canDig = false'))
assert(unstuck.includes('__stairReturnFailKey'))

console.log('test-stair-return PASS')
