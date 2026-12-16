// FLEE_JUMP_V1: flee loop used to jump unconditionally every other step,
// bunny-hopping in sealed shelters / on flat ground (live 2026-12-16:
// creeper 22.2 blocks away, sprint escape moved 0.0 blocks).
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('FLEE_JUMP_V1'))
const a = src.indexOf('function fleeJumpDecision')
const b = src.indexOf('async function fleeOrFight', a)
assert(a > 0 && b > a)
eval(src.slice(a, b))

// flat ground, moving fine: no jump (the reported random jumping)
assert.deepStrictEqual(fleeJumpDecision({ onGround: true, stuck: false, stepAhead: false, headClear: true }), { jump: false, reason: 'flat-or-blocked' })
// wall-stuck displacement: jump to get unstuck
assert.deepStrictEqual(fleeJumpDecision({ onGround: true, stuck: true, stepAhead: false, headClear: true }), { jump: true, reason: 'wall-stuck' })
// 1-block step ahead with clearance: jump up it
assert.deepStrictEqual(fleeJumpDecision({ onGround: true, stuck: false, stepAhead: true, headClear: true }), { jump: true, reason: 'step-ahead' })
// step ahead but head blocked (sealed shelter ceiling): do not hop into it
assert.deepStrictEqual(fleeJumpDecision({ onGround: true, stuck: false, stepAhead: true, headClear: false }), { jump: false, reason: 'flat-or-blocked' })
// airborne: never re-trigger
assert.deepStrictEqual(fleeJumpDecision({ onGround: false, stuck: true, stepAhead: true, headClear: true }), { jump: false, reason: 'airborne' })
// missing input is safe
assert.strictEqual(fleeJumpDecision().jump, false)
assert.strictEqual(fleeJumpDecision(null).jump, false)

// wiring: periodic unconditional jump gone, decision used in flee loop
assert(!src.includes("if (bot.entity.onGround && i % 2 === 0) { bot.setControlState('jump', true)"))
const flee = src.slice(b, src.indexOf('async function', b + 30))
assert(flee.includes('fleeJumpDecision({ onGround:'))

console.log('test-flee-jump PASS')
