// DEATH263_PILLAR_HEIGHT_FALL_V1 (death #263, 2026-12-26 17:40
// Taipei): hp1.5/food0, creeper 7-9 closing~0, pillarOrFlee won
// three rounds rising y63->66->69->72 (fixed +3 each, threat-only
// utility), scaffold ran out, barrierFlee walked off the pillar,
// 7-block fall damage 4 >= hp1.5 killed. Pillar separation now
// decays with drop already below the body and planned fall damage
// is priced vs hp/food; lethal-fall routes hold instead of walking.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH263_PILLAR_HEIGHT_FALL_V1'), 'marker')
assert.ok(src.includes('adjacentDrop:'), 'snapshot carries adjacent drop')
assert.ok(src.includes('pillar263.separationScale'), 'combatDecision consumes pricing')
assert.ok(src.includes('death263LethalRouteHoldDecision({ fallPenalty: _route.fallPenalty'), 'lethal route hold wired')
const seg = src.slice(src.indexOf('function death263PillarHeightDecision'), src.indexOf('function combatDecision'))
const { death263PillarHeightDecision, death263LethalRouteHoldDecision } = new Function(seg + ';return {death263PillarHeightDecision, death263LethalRouteHoldDecision}')()
// Replay rounds: y63 drop0 pillar cheap; y66 drop1 priced; y69 drop4 lethal planned fall.
const r1 = death263PillarHeightDecision({ hp: 1.5, food: 0, cooked: 0, adjacentDrop: 0 }, { name: 'creeper', dy: 0 })
assert.ok(r1.fallDamage === 0 && r1.fallPenalty === 0 && r1.separationScale === 1, 'ground pillar unpenalized ' + JSON.stringify(r1))
const r2 = death263PillarHeightDecision({ hp: 1.5, food: 0, cooked: 0, adjacentDrop: 1 }, { name: 'creeper', dy: -1 })
assert.ok(r2.fallPenalty > 0.4 && r2.separationScale < 0.7, 'second rise priced ' + JSON.stringify(r2))
const r3 = death263PillarHeightDecision({ hp: 1.5, food: 0, cooked: 0, adjacentDrop: 4 }, { name: 'creeper', dy: -4 })
assert.ok(r3.fallDamage === 4 && r3.lethal > 0.8 && r3.fallPenalty > 1.2 && r3.separationScale < 0.35, 'third rise priced out ' + JSON.stringify(r3))
// Full hp same height: fall survivable, penalty small.
const full = death263PillarHeightDecision({ hp: 20, food: 20, cooked: 2, adjacentDrop: 4 }, { name: 'zombie', dy: -4 })
assert.ok(full.fallPenalty < 0.3, 'full hp pillar still viable ' + JSON.stringify(full))
// Fed with cooked food can wait on pillar: lower exit exposure than starving.
const fed = death263PillarHeightDecision({ hp: 1.5, food: 20, cooked: 2, adjacentDrop: 4 }, { name: 'creeper', dy: -4 })
assert.ok(fed.fallPenalty < r3.fallPenalty, 'fed waits cheaper')
// Lethal route replay: score -51.958 fallPenalty 40 hp1.5 creeper@6 closing0 -> hold.
assert.ok(death263LethalRouteHoldDecision({ fallPenalty: 40, routeScore: -51.958, hp: 1.5, hostileDist: 6, closingSpeed: 0 }).hold, 'lethal route holds')
// Contact ignite pressure can still force leaving; safe route never holds.
assert.ok(!death263LethalRouteHoldDecision({ fallPenalty: 40, routeScore: -51.958, hp: 1.5, hostileDist: 1.5, closingSpeed: 2.5 }).hold, 'contact pressure releases')
assert.ok(!death263LethalRouteHoldDecision({ fallPenalty: 0, routeScore: -20.79, hp: 1.5, hostileDist: 7.3, closingSpeed: 0 }).hold, 'safe-fall route walks')
assert.ok(!death263LethalRouteHoldDecision({ fallPenalty: 40, routeScore: -10, hp: 20, hostileDist: 6, closingSpeed: 0 }).hold, 'full hp fall not lethal-priced')
console.log('test-death263-pillar-height-fall PASS')
