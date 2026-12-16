// COMBAT_DAMAGE_REFLEX_V1: 2026-12-16 user saw bot hit without fighting
// or fleeing; death was silverfish. HOSTILES missed silverfish, damage
// event needed >2hp single-tick drop, requestReflex refused to preempt
// with "no hostiles within 16", watch goto instant-failed into breaker.
const fs = require('fs')
const assert = require('assert')
const bot = fs.readFileSync(require('path').join(__dirname, '../src/bot/bot.js'), 'utf8')
for (const name of ['silverfish', 'cave_spider', 'phantom', 'vindicator', 'evoker', 'ravager', 'guardian', 'blaze', 'wither_skeleton', 'warden', 'bogged', 'breeze']) {
  assert.ok(new RegExp("HOSTILES = \\[[^\\]]*'" + name + "'").test(bot), 'HOSTILES includes ' + name)
}
assert.ok(bot.includes('function isHostileEntity'), 'isHostileEntity present')
assert.ok(!bot.includes('isHostileEntity(e) || /hostile/'), 'isHostileEntity not recursive')
assert.ok((bot.match(/isHostileEntity\(e\)/g) || []).length >= 10, 'hostile checks use isHostileEntity')
assert.ok(bot.includes('suspected attacker from recent damage'), 'unknown attacker fallback')
assert.ok(bot.includes('bot.health < lastHpSeen - 0.4'), 'small damage triggers event')
assert.ok(bot.includes('watch goto made no progress, falling through to sprint flee'), 'watch fallthrough')
assert.ok(bot.includes("['fleeOrFight', 'escapeWater'].includes(name) ? 0"), 'reflex breaker exempt')
console.log('test-combat-damage-reflex PASS')
