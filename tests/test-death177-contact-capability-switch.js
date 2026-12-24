// DEATH177_CONTACT_CAPABILITY_PRICING_V1 / DEATH177_SHORE_NO_PROGRESS_SWITCH_V1
// (2026-12-19 deaths #175-177): shore lip (2.7,61-63,921), empty backpack,
// weapon=false shield=false, >=2 drowned in contact, hp11 -> 8.5 -> 6 ->
// 3.5 -> 1 -> 0. contact=1.57 -> 2.17 beat continue=0.56 as trappedSecs
// rose 25 -> 32 (low hp multiplied fight, trapped time discounted
// escape, attacker count unpriced), and zero-horizontal-progress swims
// alternated knockbackClimb (hasBlocks=false, pillarFails ~2.6) with
// bare-hand fightCover instead of switching along-shore / next shore /
// digLip. Capability + count + cumulative zero-progress switch evidence
// are now priced continuously; trapped time raises leaving, never fight.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH177_CONTACT_CAPABILITY_PRICING_V1'), 'contact marker')
assert.ok(src.includes('DEATH177_SHORE_NO_PROGRESS_SWITCH_V1'), 'switch marker')
assert.ok(src.includes('hostileCount: hostileCountNear177()'), 'count wiring')
assert.ok(src.includes('zeroProgress: zeroSwimEvidence177()'), 'zero-progress wiring')
assert.ok(src.includes('recordZeroSwim177()'), 'zero-progress recording')
assert.ok(src.includes("action === 'digLip'") && src.includes('digShoreStep(_land)'), 'digLip execution')
assert.ok(src.includes('DEATH177 swim next shore point'), 'next-shore execution')
assert.ok(src.includes('DEATH177 swim along-shore clearance'), 'along-shore execution')
function extract (name, next) {
  const a = src.indexOf('function ' + name); const b = src.indexOf(next, a)
  assert.ok(a > 0 && b > a, name + ' extract')
  return eval('(' + src.slice(a, b).trim().replace('function ' + name, 'function') + ')')
}
const contact = extract('waterContactReflexDecision', '// DEATH241_SHORE_YIELD_V1')
const hostile = extract('waterHostileDecision', '// DEATH177 along-shore')
const heading = extract('death177SwimAwayHeading', '// DEATH135')
// Death177 replay: bare, shieldless, fresh damage, 2 drowned -> escape at
// every hp step of the death, not fightCover.
for (const [hp, trappedSecs] of [[11, 25], [8.5, 28], [6, 30], [3.5, 32], [1, 32]]) {
  const r = contact({ hostileName: 'drowned', hostileDist: 1.5, recentDamageMs: 0, closingSpeed: 0.5, hp, oxygen: 20, eyeWater: false, weapon: false, shield: false, trappedSecs, hostileCount: 2 })
  assert.strictEqual(r.action, 'escape', 'death177 hp' + hp + ' escapes: ' + JSON.stringify(r))
}
// Trapped time no longer pushes fight: continue value rises with it.
const t0 = contact({ hostileDist: 1.5, recentDamageMs: 0, hp: 8, oxygen: 20, weapon: false, shield: false, trappedSecs: 0, hostileCount: 2 })
const t60 = contact({ hostileDist: 1.5, recentDamageMs: 0, hp: 8, oxygen: 20, weapon: false, shield: false, trappedSecs: 60, hostileCount: 2 })
assert.ok(t60.continueValue > t0.continueValue, 'trappedSecs raises leaving value')
assert.strictEqual(t60.contactPressure, t0.contactPressure, 'trappedSecs does not raise fight pressure')
// Low hp lowers fight value (was: multiplied it).
const hp20 = contact({ hostileDist: 1.5, recentDamageMs: 0, hp: 20, oxygen: 20, weapon: false, shield: false, hostileCount: 1 })
const hp4 = contact({ hostileDist: 1.5, recentDamageMs: 0, hp: 4, oxygen: 20, weapon: false, shield: false, hostileCount: 1 })
assert.ok(hp4.contactPressure < hp20.contactPressure, 'low hp lowers fight value')
// Armed single-attacker contact still fights (DEATH143 behaviour kept);
// shield-only cover prices between bare and armed.
assert.strictEqual(contact({ hostileName: 'phantom', hostileDist: 2, recentDamageMs: 0, closingSpeed: 2, hp: 5, oxygen: 20, weapon: true, trappedSecs: 70, hostileCount: 1 }).action, 'fightCover')
const bare = contact({ hostileDist: 1.8, recentDamageMs: 0, hp: 10, oxygen: 20, weapon: false, shield: false, hostileCount: 1 })
const shielded = contact({ hostileDist: 1.8, recentDamageMs: 0, hp: 10, oxygen: 20, weapon: false, shield: true, hostileCount: 1 })
assert.ok(shielded.contactPressure > bare.contactPressure, 'shield cover priced above bare')
// Death177 hostile decision: zero-progress evidence accumulated, bare,
// 2 drowned -> swimAway (along-shore clearance), not knockbackClimb.
const replay = hostile({ hp: 8, oxygen: 20, hostileDist: 1.5, lastProgress: 0, grounded: true, hasBlocks: false, pillarFails: 2.6, weapon: false, shield: false, hostileCount: 2, zeroProgress: 2, trappedSecs: 30, damageFresh: 1 })
assert.strictEqual(replay.action, 'swimAway', 'death177 switches away: ' + JSON.stringify(replay.scores))
// Even the first zero swim at hp11 with 2 bare-contact drowned switches.
assert.strictEqual(hostile({ hp: 11, oxygen: 20, hostileDist: 1.5, lastProgress: 0, grounded: true, hasBlocks: false, weapon: false, shield: false, hostileCount: 2, zeroProgress: 1, trappedSecs: 25, damageFresh: 1 }).action, 'swimAway')
// First stall, full hp, single attacker, bare: knockbackClimb still wins
// (DEATH116 behaviour; switch evidence must accumulate first).
assert.strictEqual(hostile({ hp: 20, oxygen: 20, hostileDist: 2.4, lastProgress: -0.2, grounded: true, hasBlocks: false, weapon: false, shield: false, hostileCount: 1, zeroProgress: 1 }).action, 'knockbackClimb')
// Armed bot may still knockback-climb the lip despite zero-progress.
assert.strictEqual(hostile({ hp: 11, oxygen: 20, hostileDist: 1.5, lastProgress: 0, grounded: true, hasBlocks: false, weapon: true, shield: false, hostileCount: 2, zeroProgress: 3, trappedSecs: 60, damageFresh: 1 }).action, 'knockbackClimb')
// Switch evidence monotonically reprices the same lip down / away up.
const z0 = hostile({ hp: 14, oxygen: 20, hostileDist: 3, lastProgress: 0, grounded: true, hasBlocks: false, weapon: false, shield: false, hostileCount: 1, zeroProgress: 0 })
const z3 = hostile({ hp: 14, oxygen: 20, hostileDist: 3, lastProgress: 0, grounded: true, hasBlocks: false, weapon: false, shield: false, hostileCount: 1, zeroProgress: 3 })
assert.ok(z3.scores.knockbackClimb < z0.scores.knockbackClimb && z3.scores.swimAway > z0.scores.swimAway && z3.scores.digLip > z0.scores.digLip, 'zero-progress switch pricing monotonic')
// digLip is reachable: armed, distant hostile, proven no-progress lip.
assert.strictEqual(hostile({ hp: 20, oxygen: 20, hostileDist: 8, lastProgress: 0, grounded: true, hasBlocks: false, weapon: true, shield: false, hostileCount: 1, zeroProgress: 6, trappedSecs: 120 }).action, 'digLip')
// Along-shore heading: shore to the north, hostile to the east (away =
// west); tangent weight bends the heading along the shore, unit length.
const h = heading({ awayX: -1, awayZ: 0, shoreX: 0, shoreZ: -2, tangentWeight: 0.8 })
assert.ok(Math.abs(Math.hypot(h.x, h.z) - 1) < 1e-9, 'unit heading')
const h2 = heading({ awayX: 0, awayZ: 1, shoreX: 2, shoreZ: 0, tangentWeight: 1 })
assert.ok(Math.abs(h2.x) < 1e-9 && Math.abs(h2.z - 1) < 1e-9, 'tangent signed away from hostile: ' + JSON.stringify(h2))
console.log('test-death177-contact-capability-switch PASS replay=' + replay.action, JSON.stringify(replay.scores))
