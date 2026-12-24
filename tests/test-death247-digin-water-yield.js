// DEATH247_DIGIN_WATER_YIELD_V1 (2026-12-25 death #247): dig-in seal
// material dig undermined an unstable shore lip, bot fell into the
// capped pocket 18:02:11Z, escapeWater owned the body, but the dig-in
// loop kept digging ((-17,63,794), (-17,64,794)) in parallel, stole
// the dig slot (escape stair dig reentry-rejected 18:02:28Z) and aim,
// oxygen 20->-1, drowned. Sealed-commit then read eyeOut=12/12 with
// oxygen=-1 as a breathable pocket and committed a dig on assumed air.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH247_DIGIN_WATER_YIELD_V1'), 'marker')
assert.ok(src.includes('_death247WaterAbort()) return false'), 'material loop yields')
assert.ok(src.includes('aborting parallel non-escape dig'), 'dig vigilance yields in-flight dig')
assert.ok(src.includes('eyeAirSamples247'), 'eye air-cell sampling wired')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const yieldDec = extract('death247DigInWaterYieldDecision')
// Replay 18:02:18Z: escapeWater running, eye submerged, oxygen falling.
assert.strictEqual(yieldDec({ waterReflex: true, escapeOwner: true, eyeWater: true, inWater: true, oxygen: 15 }).yield, true, 'water reflex owns body')
assert.strictEqual(yieldDec({ waterReflex: false, escapeOwner: false, eyeWater: true, inWater: true, oxygen: 20 }).yield, true, 'submerged eye yields even before reflex flag')
assert.strictEqual(yieldDec({ inWater: true, oxygen: 9 }).yield, true, 'in water with draining oxygen yields')
// DEATH118 preserved: grounded shore sealing, wet feet, full oxygen.
assert.strictEqual(yieldDec({ inWater: true, eyeWater: false, oxygen: 20 }).yield, false, 'shallow shore seal continues')
assert.strictEqual(yieldDec({ inWater: false, oxygen: 20 }).yield, false, 'dry dig-in continues')

const segStart = src.indexOf('function sealedPocketCommitDecision')
const segEnd = src.indexOf('async function sealedPocketCommitDig')
const { sealedPocketCommitDecision } = new Function(src.slice(segStart, segEnd) + ';return {sealedPocketCommitDecision}')()
const cands = [{ name: 'grass_block', key: '-20,62,794', baseDigMs: 1000, soft: true, dy: 1 }]
// Replay 18:02:37Z: eye sample not water, oxygen -1, no refill evidence.
let d = sealedPocketCommitDecision({ candidates: cands, oxygen: -1, eyeWater: false, onGround: false, breathablePocket: false, oxygenRefilling: false })
assert.strictEqual(d.action, 'breathe_first', 'no assumed-air commit at oxygen -1: ' + d.reason)
// Genuine pocket air: full oxygen commits (danmaku case preserved).
d = sealedPocketCommitDecision({ candidates: cands, oxygen: 20, eyeWater: false, onGround: false })
assert.strictEqual(d.action, 'commit', 'full-oxygen pocket air commits')
// Air cell + measured refill commits below full.
d = sealedPocketCommitDecision({ candidates: cands, oxygen: 14, eyeWater: false, onGround: false, breathablePocket: true, oxygenRefilling: true })
assert.strictEqual(d.action, 'commit', 'measured refill commits')
// Breathable claim without refill at low oxygen does not commit.
d = sealedPocketCommitDecision({ candidates: cands, oxygen: 5, eyeWater: true, onGround: false, breathablePocket: true, oxygenRefilling: false })
assert.notStrictEqual(d.action, 'commit', 'unmeasured breathable claim repriced: ' + d.reason)
console.log('test-death247-digin-water-yield PASS')
