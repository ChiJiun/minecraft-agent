// INPLACE_JUMP_V1: user saw the bot jumping in place. Sources were
// fixed-duration jump holds (stairUp 1.4s, manual escape 2.2s blind
// forward+jump+sprint, dig-in seal flat-ground bunny-hop, pillar landing
// sleep with jump held), manual-walk jumping against 2+ walls with the
// vertical hop resetting its stuck timer, combat boxed-jump every loop
// iteration, and pathfinder retry-hopping with no displacement.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('INPLACE_JUMP_V1'))
const a = src.indexOf('function inplaceJumpDecision')
const b = src.indexOf('const _jumpStarts', a)
assert(a > 0 && b > a)
eval(src.slice(a, b))

// repeated jumps, no displacement on dry land: stop and re-plan
assert.strictEqual(inplaceJumpDecision({ jumps: 4, spanMs: 3000, netHoriz: 0.2, netY: 0.1 }).stop, true)
assert.strictEqual(inplaceJumpDecision({ jumps: 6, spanMs: 6000, netHoriz: 0.6, netY: -0.6 }).stop, true)
// travelling sprint-jumps / parkour: horizontal progress, never stop
assert.strictEqual(inplaceJumpDecision({ jumps: 6, spanMs: 6000, netHoriz: 12, netY: 0 }).stop, false)
// successful pillaring / stair climbing: height gained, never stop
assert.strictEqual(inplaceJumpDecision({ jumps: 4, spanMs: 5000, netHoriz: 0.1, netY: 3 }).stop, false)
// few jumps is normal step-ups
assert.strictEqual(inplaceJumpDecision({ jumps: 2, spanMs: 3000, netHoriz: 0, netY: 0 }).stop, false)
// water bobbing / eating float / combat / vehicle exempt
assert.strictEqual(inplaceJumpDecision({ jumps: 9, spanMs: 6000, netHoriz: 0, netY: 0, inWater: true }).stop, false)
assert.strictEqual(inplaceJumpDecision({ jumps: 9, spanMs: 6000, netHoriz: 0, netY: 0, exempt: true }).stop, false)
assert.strictEqual(inplaceJumpDecision().stop, false)
assert.strictEqual(inplaceJumpDecision(null).stop, false)

// wiring: fixed-duration holds gone / progress-gated
assert(!src.includes("bot.setControlState('forward', true); bot.setControlState('jump', true); bot.setControlState('sprint', true)\n        await sleep(1400)"), 'stairUp fixed hold')
assert(src.includes('[inplace jump guard] INPLACE_JUMP_V1'))
assert(src.includes("bot.setControlState('jump', c.y > bot.entity.position.y + 0.5)"), 'dig-in seal flat hop')
assert(src.includes('_lastBoxedJumpAt'), 'combat boxed jump cooldown')
assert(src.includes('__inplaceJumpStopAt'), 'manual walk guard abort')

console.log('test-inplace-jump PASS')
