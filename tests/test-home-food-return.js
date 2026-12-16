// HOME_FOOD_RETURN_V1 (2026-12-16 user: go home for food before starving):
// hunger 1, zero carried food, cooked beef x4 in known chest 113 blocks
// away underground, yet chestStore chopped trees/explored underground
// because chestFeasible only counted chests <64 and findBaseChest only
// travelled when switching chests. Known cooked-food chest = home.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(botSrc.includes('HOME_FOOD_RETURN_V1'), 'marker present')
const seg = botSrc.slice(botSrc.indexOf('function homeFoodReturnDecision'), botSrc.indexOf('function knownCookedChestNow'))
const { homeFoodReturnDecision } = new Function(seg + ';return {homeFoodReturnDecision}')()
// Replay: hunger1 urgency12.49, carry0, chest beef4 at 113, dawn, hp20.
const replay = homeFoodReturnDecision({ urgency: 12.49, carryCooked: 0, chestCooked: 4, chestDist: 113, mustShelter: false, hp: 20, hostileDist: 28 })
assert.strictEqual(replay.action, 'return', 'starving returns home to food chest')
assert.ok(replay.returnScore > replay.stayScore)
// Even at night, starving with no carried food outweighs staying.
assert.strictEqual(homeFoodReturnDecision({ urgency: 12.49, carryCooked: 0, chestCooked: 4, chestDist: 113, mustShelter: true, hp: 20, hostileDist: 28 }).action, 'return', 'night starvation still returns')
// Hostile close + night: defer, do not walk into it.
assert.strictEqual(homeFoodReturnDecision({ urgency: 6, carryCooked: 0, chestCooked: 4, chestDist: 113, mustShelter: true, hp: 20, hostileDist: 6 }).action, 'defer', 'close hostile defers')
// FOOD_INFO_V1: carried stock prices in continuously (no carry quota):
// fed with food carried -> return score loses to staying (defer, not none).
assert.strictEqual(homeFoodReturnDecision({ urgency: 1, carryCooked: 4, chestCooked: 4, chestDist: 20 }).action, 'defer')
assert.ok(homeFoodReturnDecision({ urgency: 12, carryCooked: 8, chestCooked: 4, chestDist: 20 }).returnScore <
  homeFoodReturnDecision({ urgency: 12, carryCooked: 0, chestCooked: 4, chestDist: 20 }).returnScore,
  'more carried food continuously lowers return value')
assert.strictEqual(homeFoodReturnDecision({ urgency: 12, carryCooked: 0, chestCooked: 0, chestDist: 20 }).action, 'none')
// Continuous: nearer chest and higher urgency both raise return score.
const near = homeFoodReturnDecision({ urgency: 9, carryCooked: 0, chestCooked: 4, chestDist: 20 }).returnScore
const far = homeFoodReturnDecision({ urgency: 9, carryCooked: 0, chestCooked: 4, chestDist: 160 }).returnScore
assert.ok(near > far, 'distance decays return score')
// Wiring: feasibility, travel, anti-loop exemption, eat after restock.
assert.ok(botSrc.includes("const _hf = knownCookedChestNow(); if (_hf && _hf.action === 'return') return true"), 'chestFeasible wired')
assert.ok(botSrc.includes("log('[home food return] HOME_FOOD_RETURN_V1"), 'travel wired')
assert.ok(botSrc.includes('globalThis.__homeFoodReturn'), 'anti-loop exemption wired')
assert.ok(botSrc.includes("log('[home food return] ate after restock"), 'eat after restock wired')
console.log('test-home-food-return PASS')
