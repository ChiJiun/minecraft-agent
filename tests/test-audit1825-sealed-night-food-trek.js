// AUDIT1825_SEALED_NIGHT_FOOD_TREK_V1 (2026-12-16 audit-1825): sealed in
// an emergency hole at spawn-dark (mustShelter=false because shelter was
// achieved), hunger15, no armor -> homeFoodReturnDecision priced staying
// at 0.08 vs return 0.174 and dug out of the seal to trek 147 blocks to
// the food chest at night; escape guard refused, yet goto/dig-path ran
// anyway and left the bot exposed (sealShelter then failed No reference
// face). Fix prices sealed-shelter value + night-travel exposure
// continuously (discounted by starvation need) and aborts the trek when
// the escape guard refuses.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(botSrc.includes('AUDIT1825_SEALED_NIGHT_FOOD_TREK_V1'), 'marker present')
const seg = botSrc.slice(botSrc.indexOf('function homeFoodReturnDecision'), botSrc.indexOf('function knownCookedChestNow'))
const { homeFoodReturnDecision } = new Function(seg + ';return {homeFoodReturnDecision}')()
// Replay audit-1825: urgency~3.7 (hunger15), chest cooked3 at 147, sealed,
// spawn-dark, no armor, hp16, hostile ~25.
const replay = homeFoodReturnDecision({ urgency: 3.7, carryCooked: 0, chestCooked: 3, chestDist: 147, mustShelter: false, hp: 16, hostileDist: 25, nightSpawn: 1, sealed: 1, armorPoints: 0 })
assert.strictEqual(replay.action, 'defer', 'sealed night hunger15 does not trek 147 blocks: ' + JSON.stringify(replay))
assert.ok(replay.stayScore > replay.returnScore)
// Same facts in daylight, unsealed: moderate need may still return.
const day = homeFoodReturnDecision({ urgency: 3.7, carryCooked: 0, chestCooked: 3, chestDist: 147, mustShelter: false, hp: 16, hostileDist: 999, nightSpawn: 0, sealed: 0, armorPoints: 0 })
assert.ok(day.returnScore > replay.returnScore, 'night exposure discounts return continuously')
// Starving sealed at night: desperation still outweighs the seal.
const starving = homeFoodReturnDecision({ urgency: 12.49, carryCooked: 0, chestCooked: 4, chestDist: 113, mustShelter: true, hp: 20, hostileDist: 28, nightSpawn: 1, sealed: 1, armorPoints: 0 })
assert.strictEqual(starving.action, 'return', 'starvation still returns: ' + JSON.stringify(starving)) // STARVING_TREK_NEED_V1
assert.ok(starving.returnScore - starving.stayScore > 0.05, 'not a knife-edge margin: ' + JSON.stringify(starving))
// ...but a starving bot still holds the seal with a hostile close by
assert.strictEqual(homeFoodReturnDecision({ urgency: 12.49, carryCooked: 0, chestCooked: 4, chestDist: 113, mustShelter: true, hp: 20, hostileDist: 8, nightSpawn: 1, sealed: 1, armorPoints: 0 }).action, 'defer')
// Armor continuously lowers exposure cost.
const armored = homeFoodReturnDecision({ urgency: 3.7, carryCooked: 0, chestCooked: 3, chestDist: 147, mustShelter: false, hp: 16, hostileDist: 25, nightSpawn: 1, sealed: 1, armorPoints: 20 })
assert.ok(armored.exposure < replay.exposure, 'armor lowers exposure')
// Wiring: facts passed in, escape-refusal aborts trek.
assert.ok(botSrc.includes('nightSpawn, sealed, armorPoints'), 'facts wired into decision')
assert.ok(botSrc.includes('AUDIT1825 escape refused, keeping sealed shelter'), 'escape refusal aborts')
console.log('test-audit1825-sealed-night-food-trek PASS')
