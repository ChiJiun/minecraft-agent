// DEATH240_DIGIN_OWNERSHIP_V1 (death #240, 2026-12-24 17:55 Taipei):
// hp19/food5, no armor, enderman 4.3 under canopy (watch), field work
// walked out, gatherWood travelled 24 blocks with the enderman following.
// 09:55:17Z digIn won, hand-dig started; enderman closed 8.3->4.1,
// DEATH172 cancelled the seal dig, fleeOrFight re-priced digIn=1.459,
// digInNow saw stale digInBusy and returned true, flee exited 0s
// policy_deferred, nobody owned the body, teleport to 0.3, hp19->14.5.
// Second flee chose digIn at 0.3 and stood placing seal blocks ~0.9s
// each, hp14.5->0. Fix: cancelled-seal ownership takeover (never
// "handled"), and contact seal exposure priced into digIn so movement
// wins the argmax at contact under fresh hits; cover-first at range /
// no fresh hit is preserved.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH240_DIGIN_OWNERSHIP_V1'), 'marker present')
assert.ok(src.includes('stale cancelled seal, taking over'), 'takeover wired in digInNow')
assert.ok(src.includes('returning false so caller re-prices'), 'never-unwound returns false, not handled')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const death240DigInOwnershipDecision = extract('death240DigInOwnershipDecision')
const death240SealExposureDecision = extract('death240SealExposureDecision')
const endermanNeutralDecision = extract('endermanNeutralDecision')
const spiderNeutralDecision = extract('spiderNeutralDecision')
const watchClosingDecision = extract('watchClosingDecision')
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 }, enderman: { hp: 40, dmg: 7, interval: 1 }, spider: { hp: 16, dmg: 2, interval: 1 } }
const combatWinChance = extract('combatWinChance')
const hostileObservationInfo = extract('hostileObservationInfo')
const threatScoreDecision = extract('threatScoreDecision')
const death238RangedApproachDecision = extract('death238RangedApproachDecision')
const combatDecision = extract('combatDecision')

// Ownership replay: seal started 09:55:17.077, cancelled 09:55:18.341.
assert.strictEqual(death240DigInOwnershipDecision({ digInBusy: true, startedAt: 1000, cancelAt: 2264 }).action, 'takeover', 'cancelled seal is stale, caller takes over')
assert.strictEqual(death240DigInOwnershipDecision({ digInBusy: true, startedAt: 1000, cancelAt: 0 }).action, 'yield', 'genuinely sealing yields')
assert.strictEqual(death240DigInOwnershipDecision({ digInBusy: true, startedAt: 3000, cancelAt: 2264 }).action, 'yield', 'new attempt after cancel yields')
assert.strictEqual(death240DigInOwnershipDecision({ digInBusy: false, startedAt: 1000, cancelAt: 2264 }).action, 'run', 'idle runs')

// Seal exposure: contact + fresh hit is expensive; range / calm is cheap.
const contact = death240SealExposureDecision({ hp: 14.5, food: 5, armor: 0, shield: false }, { d: 0.3, recentDamageMs: 200 })
assert.ok(contact.cost > 0.5, 'contact fresh-hit seal exposure high ' + JSON.stringify(contact))
const range = death240SealExposureDecision({ hp: 19, food: 5, armor: 0, shield: false }, { d: 4.1, recentDamageMs: null })
assert.ok(range.cost < 0.2, 'sealing at 4.1 no fresh hit stays cheap ' + JSON.stringify(range))
const geared = death240SealExposureDecision({ hp: 20, food: 20, armor: 4, shield: true }, { d: 0.3, recentDamageMs: 200 })
assert.ok(geared.cost < contact.cost, 'armor/shield/fed discounts seal exposure')

// Combat replay 09:55:19.952: enderman 0.3, hp14.5/food5, no armor,
// fresh hit, wooden sword, scaffold 14. Movement must beat digIn now
// (was digIn 5.143 vs flee 5.106, stood still placing blocks, died).
const snap = { hp: 14.5, food: 5, armor: 0, shield: false, weapon: true, weaponName: 'wooden_sword', weaponDps: 4, cooked: 0, nightExposed: false, enclosed: false, scaffold: 14, lowCover: false }
const atContact = combatDecision({ ...snap, hostiles: [{ name: 'enderman', d: 0.3, dy: 0, dx: 0.3, dz: 0, los: true, closingSpeed: 0, hostileClosingSpeed: 0, stillSecs: 0, approachMemory: 2, gazeAlignment: 0, recentDamageMs: 200 }] })
assert.notStrictEqual(atContact.action, 'digIn', 'contact fresh-hit must move, not seal in place ' + JSON.stringify(atContact.utilities))
assert.ok(atContact.sealExposure.cost > 0.5, 'seal exposure exposed for cover-first gate')

// Preserved 09:55:18.347: enderman 4.1 closing, hp19, no fresh hit yet:
// digIn (cover-first) still wins -- the failure was ownership, not choice.
const atRange = combatDecision({ ...snap, hp: 19, hostiles: [{ name: 'enderman', d: 4.1, dy: 0, dx: 4, dz: 1, los: true, closingSpeed: 5.2, hostileClosingSpeed: 5.2, stillSecs: 0, approachMemory: 2, gazeAlignment: 0, recentDamageMs: null }] })
assert.strictEqual(atRange.action, 'digIn', 'cover-first sealing at 4.1 preserved ' + JSON.stringify(atRange.utilities))

// Preserved DEATH144: starving spider at 3.3, no fresh hit, still digIn.
const d144 = combatDecision({ hp: 7, food: 0, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 0, nightExposed: true, enclosed: false, scaffold: 30, hostiles: [{ name: 'spider', d: 3.3, dy: 0, dx: 3.3, dz: 0, los: true, closingSpeed: 1.5, stillSecs: 0, tod: 13000, lightLevel: 0 }] })
assert.strictEqual(d144.action, 'digIn', 'death144 seal preserved ' + JSON.stringify(d144.utilities))

console.log('test-death240-digin-ownership PASS', JSON.stringify({ contact: atContact.action, contactUtils: atContact.utilities, range: atRange.action, sealCost: contact.cost }))
