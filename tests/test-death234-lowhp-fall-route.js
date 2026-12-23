// DEATH234_LOWHP_FALL_ROUTE_V1 replay: 2026-12-24 02:38 Taipei.
// Strategy-reset jumps hp10->2->1, no carried food; flee fallback
// endpoint (-45,843) scored without climb/drop, goto climbed y76->94,
// gatherWood resumed on cliff edge hp1, short fall killed at y93.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg1 = src.slice(src.indexOf('function death234FallRouteDecision'), src.indexOf('// DEATH172_DIGIN_CONTACT_PREEMPT_V1'))
const { death234FallRouteDecision, fleeRouteScoreDecision } = new Function(seg1 + ';return {death234FallRouteDecision, fleeRouteScoreDecision}')()
// death234 replay: hp1, food6, no food carried, climb 18, endpoint drop 9, enderman (teleports: high ground no help)
const cliff = death234FallRouteDecision({ hp: 1, food: 6, hasFood: false, climb: 18, maxDrop: 5, endpointDrop: 9, hostileName: 'enderman' })
assert.strictEqual(cliff.lethalFall, true, cliff.reason)
assert.ok(cliff.fallPenalty > 10 && cliff.climbPenalty > 5, cliff.reason)
// same terrain at full hp with food: priced, not banned
const healthy = death234FallRouteDecision({ hp: 20, food: 18, hasFood: true, climb: 18, maxDrop: 5, endpointDrop: 9, hostileName: 'enderman' })
assert.ok(healthy.fallPenalty + healthy.climbPenalty < (cliff.fallPenalty + cliff.climbPenalty) / 4, healthy.reason + ' vs ' + cliff.reason)
// low-ground alternative beats cliff endpoint at hp1 (flee score scale)
const base = { openness: 0.83, exits: 1, minEndDist: 14, awayScore: 0.8, hazardPenalty: 0, wallPenalty: 0, deathPenalty: 0, waterAdjacency: 0, drownedExposure: 0, hostileExposure: 0.1, inlandDepth: 6, armor: 0, shield: false, weapon: false, hp: 1, food: 6, hasFood: false, hostileName: 'enderman' }
const cliffRoute = fleeRouteScoreDecision({ ...base, climb: 18, maxDrop: 5, endpointDrop: 9 })
const lowRoute = fleeRouteScoreDecision({ ...base, climb: 1, maxDrop: 2, endpointDrop: 2 })
assert.ok(lowRoute.score > cliffRoute.score + 8, `low ${lowRoute.score} vs cliff ${cliffRoute.score}`)
// melee high ground discount exists but does not erase hp1 fall price
const vsZombie = death234FallRouteDecision({ hp: 1, food: 6, hasFood: false, climb: 6, maxDrop: 2, endpointDrop: 2, hostileName: 'zombie' })
const vsEnder = death234FallRouteDecision({ hp: 1, food: 6, hasFood: false, climb: 6, maxDrop: 2, endpointDrop: 2, hostileName: 'enderman' })
assert.ok(vsZombie.climbPenalty < vsEnder.climbPenalty, vsZombie.reason)
// gather: cliff-edge tree at hp1 loses to low tree; choice defers lethal dry tree
const seg2 = src.slice(src.indexOf('function audit1855Vulnerability'), src.indexOf('async function gatherLogs'))
const { gatherLogTargetScore, audit1855GatherWoodChoiceDecision } = new Function('death234FallRouteDecision', seg2 + ';return {gatherLogTargetScore, audit1855GatherWoodChoiceDecision}')(death234FallRouteDecision)
const cliffTree = gatherLogTargetScore({ dist: 3, dy: 0, hp: 1, food: 5, hasFood: false, adjacentDrop: 10 })
const lowTree = gatherLogTargetScore({ dist: 12, dy: 0, hp: 1, food: 5, hasFood: false, adjacentDrop: 1 })
assert.ok(lowTree.score < cliffTree.score, `lowTree ${lowTree.score} vs cliffTree ${cliffTree.score}`)
assert.strictEqual(cliffTree.lethalFall, true)
const choice = audit1855GatherWoodChoiceDecision({ candidates: [cliffTree], vulnerability: 2 })
assert.notStrictEqual(choice.action, 'chop', choice.reason)
const safeChoice = audit1855GatherWoodChoiceDecision({ candidates: [gatherLogTargetScore({ dist: 5, dy: 0, hp: 20, food: 18, hasFood: true, adjacentDrop: 1 })], vulnerability: 0.2 })
assert.strictEqual(safeChoice.action, 'chop', safeChoice.reason)
// wiring
assert.ok(src.includes('climb: _climb234, maxDrop: _maxDrop234, endpointDrop: _endpointDrop234'))
assert.ok(src.includes('DEATH234 fallback flee endpoint') || src.includes("'DEATH234', _bestFall234"))
assert.ok(src.includes('adjacentDrop, ...gatherLogTargetScore'))
console.log('test-death234-lowhp-fall-route PASS', cliff.reason)
