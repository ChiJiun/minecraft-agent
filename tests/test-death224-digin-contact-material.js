// DEATH224_DIGIN_CONTACT_MATERIAL_V1: death #224 (2026-12-23) --
// respawned full hp/food empty-handed, skeleton 2.9 blocks away,
// respawn-danger digIn dug adjacent dirt for sealing material exposed
// for 25s (blocks=0, openCells=8) while the skeleton closed to 0.7 and
// shot hp20->0, never sealed. DEATH172 preempt needs fleeOrFight
// re-entry, but fleeOrFight was blocked inside digInNow itself.
const fs = require('fs')
const assert = require('assert')
const bot = fs.readFileSync(require('path').join(__dirname, '../src/bot/bot.js'), 'utf8')
function extract (name) {
  const m = bot.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const decide = extract('digInContactDecision')
// Death224 start of material dig: skeleton 2.9, hp20, unarmed, unsealed.
assert.strictEqual(decide({ dist: 2.9, closingSpeed: 0.9, recentDamageMs: 9000, hp: 20, weapon: false, enclosed: false }).preempt, true, 'contact skeleton aborts exposed material dig')
// Mid-dig contact 0.7 with fresh damage.
assert.strictEqual(decide({ dist: 0.7, closingSpeed: 0, recentDamageMs: 1000, hp: 11.8, weapon: false, enclosed: false }).preempt, true)
// Distant still hostile, no damage: material dig still proceeds.
assert.strictEqual(decide({ dist: 14, closingSpeed: 0, recentDamageMs: null, hp: 20, weapon: false, enclosed: false }).preempt, false)
// Enclosed sealing discounted: dig/seal keeps the body.
assert.strictEqual(decide({ dist: 6.7, closingSpeed: 0, recentDamageMs: null, hp: 20, weapon: false, enclosed: true }).preempt, false)
// Wiring: priced before the material-dig loop and before each dig,
// abort returns to caller flee route; neutral enderman exempt.
assert.ok(bot.includes('DEATH224_DIGIN_CONTACT_MATERIAL_V1'), 'marker')
assert.ok(bot.includes('if (_death224ContactAbort()) return false'), 'abort wiring')
assert.ok((bot.match(/_death224ContactAbort\(\)/g) || []).length === 2, 'checked at loop start and per dig')
assert.ok(bot.includes("aborting exposed material dig, caller flee route owns the body"), 'abort log')
console.log('test-death224-digin-contact-material PASS')
