// DEATH120_WATER_CAVE_AIR_POCKET_V1 (2026-12-16 death #120): enclosed
// water cave (-36,48,921), ceiling above the +2.2 probe so not "enclosed";
// boat/shore-steps/sideways swims to clear columns 12-15 blocks away
// through cave walls burned oxygen 18 -> 2, door pocket then failed with
// no floor reference, overhead dig vetoed over budget, drowned.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('DEATH120_WATER_CAVE_AIR_POCKET_V1'), 'marker present')
assert.ok(src.includes('cappedWaterColumnInfo'), 'capped column scan at any ceiling height')
assert.ok(src.includes('clearColumnLineReachable'), 'clear column line reachability check')
assert.ok(src.includes('digAirPocketSealWater'), 'dig air pocket / seal water primitive')
assert.ok(src.includes('scaffold floor for door pocket'), 'door pocket gets floor support first')
assert.ok(src.includes('sealed pocket entrance'), 'pocket entrance sealed against inflow')
assert.ok(src.includes('no reachable clear column within oxygen budget'), 'sideways swim priced out log')
assert.ok(src.includes('dig air pocket / seal water instead of sideways swim'), 'fallback is pocket dig, not swim')

const seg = src.slice(src.indexOf('function oxygenBudgetMs'), src.indexOf('function ceilingSolidAbove'))
const { waterCaveDecision } = new Function(seg + ';return {waterCaveDecision}')()

// Death #120 replay: capped cave, nearest clear column 15.6 away through
// wall, oxygen 15 -> air pocket dig wins, sideways/shore/boat priced out.
const death = waterCaveDecision({ capped: true, ceilingDist: 4, oxygen: 15, clearColumnDist: 15.6, clearColumnReachable: false, hasDoor: true, hasBlocks: true })
assert.strictEqual(death.action, 'airPocketDig', 'death120: dig air pocket, not sideways swim')
assert.strictEqual(death.clearReachable, false, 'through-wall column is not reachable')
assert.ok(death.scores.shoreSwim < 0 && death.scores.boat < 0, 'shore/boat priced out in cave')

// Reachable near column within budget: swim to it is still allowed.
const near = waterCaveDecision({ capped: true, ceilingDist: 3, oxygen: 18, clearColumnDist: 3, clearColumnReachable: true, hasDoor: true, hasBlocks: true })
assert.strictEqual(near.action, 'clearColumn', 'reachable near column wins')
assert.strictEqual(near.clearReachable, true)

// Reachable but over oxygen budget: do not burn the last oxygen swimming.
const far = waterCaveDecision({ capped: true, ceilingDist: 3, oxygen: 6, hp: 4, clearColumnDist: 12, clearColumnReachable: true, hasDoor: false, hasBlocks: true }) // DEATH126: effective budget is oxygen+hp credit; low hp keeps far swim priced out
assert.strictEqual(far.action, 'airPocketDig', 'over-budget column swim rejected')
assert.ok(far.swimMs > far.budgetMs, 'swim time exceeds oxygen budget')

// Open water: no overcorrection, shore swim still wins.
const open = waterCaveDecision({ capped: false, oxygen: 20, clearColumnDist: 5, clearColumnReachable: true })
assert.strictEqual(open.action, 'shoreSwim', 'open water: shore swim wins')

// Lower oxygen continuously raises air-pocket urgency in a cave.
const o18 = waterCaveDecision({ capped: true, oxygen: 18, clearColumnDist: null, hasDoor: true, hasBlocks: true })
const o6 = waterCaveDecision({ capped: true, oxygen: 6, clearColumnDist: null, hasDoor: true, hasBlocks: true })
assert.ok(o6.scores.airPocketDig > o18.scores.airPocketDig, 'oxygen decline reprices pocket dig up')
console.log('test-death120-water-cave PASS')
