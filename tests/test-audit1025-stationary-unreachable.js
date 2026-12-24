// AUDIT1025 (2026-12-19 audit-1025): dawn escape from sealed pocket
// (-21,67,830) hand-dug stone 7s/block in every direction; a zombie
// visible at 7.0-7.5 blocks, closing ~0, zero damage, hp17.3 all day
// aborted every dig (DEATH127 chase prior 2.2, contactMs 2559 < dig
// 7000) and combat-interrupted escape/leaveShelter/gatherWood
// (pressure 0.63-0.86). Whole day sealed, zero logs, food 10->9.
// Fix: long observation + no approach + no damage = unreachable
// evidence decaying the chase prior / interrupt pressure; fresh,
// closing, or damage restores full pricing.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
globalThis.death236UnstuckYieldDecision = require('./harness/extract').globalDecl('death236UnstuckYieldDecision') // test harness: bot.js helper the extracted code calls
assert.ok(src.includes('AUDIT1025_STATIONARY_UNREACHABLE_DIG_V1'), 'marker')
assert.ok(src.includes('stillSecs: h && typeof hostileStillSecsNow'), 'dig caller passes observation clock')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return m[0] }
// nonCombatInterruptDecision references neutral decisions; stub them.
const endermanNeutralDecision = () => ({ factor: 1, neutralEvidence: 0 })
const spiderNeutralDecision = () => ({ factor: 1, neutralEvidence: 0 })
const enclosedDigHostileDecision = eval('(' + extract('enclosedDigHostileDecision').replace('function enclosedDigHostileDecision', 'function') + ')')
const rangedNoFireEvidenceDecision = eval('(' + extract('rangedNoFireEvidenceDecision').replace('function rangedNoFireEvidenceDecision', 'function') + ')') // AUDIT1725 shared evidence helper
const nonCombatInterruptDecision = eval('(' + extract('nonCombatInterruptDecision').replace('function nonCombatInterruptDecision', 'function') + ')')
// Live replay: stationary zombie, long observation -> dig continues.
const live = enclosedDigHostileDecision({ hostileName: 'zombie', hostileDist: 7.43, visible: true, hp: 17.3, digRemainingMs: 6999, hostileClosingSpeed: 0, stillSecs: 600, recentDamageMs: null, enclosed: true })
assert.strictEqual(live.action, 'continue', 'live stationary zombie dig continues: ' + live.reason)
assert.ok(live.unreachableEvidence > 0.8, 'evidence high ' + live.unreachableEvidence)
// Fresh sighting keeps DEATH127 abort.
assert.strictEqual(enclosedDigHostileDecision({ hostileName: 'zombie', hostileDist: 7.43, visible: true, hp: 17.3, digRemainingMs: 6999, hostileClosingSpeed: 0, stillSecs: 0, recentDamageMs: null, enclosed: true }).action, 'abort', 'fresh sighting aborts')
// Measured approach collapses evidence even after long observation.
assert.strictEqual(enclosedDigHostileDecision({ hostileName: 'zombie', hostileDist: 7.43, visible: true, hp: 17.3, digRemainingMs: 6999, hostileClosingSpeed: 2.0, stillSecs: 600, recentDamageMs: null, enclosed: true }).action, 'abort', 'closing zombie aborts')
// Fresh damage collapses evidence.
assert.strictEqual(enclosedDigHostileDecision({ hostileName: 'zombie', hostileDist: 7.43, visible: true, hp: 17.3, digRemainingMs: 6999, hostileClosingSpeed: 0, stillSecs: 600, recentDamageMs: 300, enclosed: true }).action, 'abort', 'fresh damage aborts')
// AUDIT2125 supersedes 'ranged stationary keeps pricing': 14+ hours
// trapped in a breathable pocket proved a long-observed enclosed
// skeleton with zero landed arrows is no-fire evidence, not a chase
// prior; fresh/closing/damage cases above keep full abort pricing.
assert.strictEqual(enclosedDigHostileDecision({ hostileName: 'skeleton', hostileDist: 7.43, visible: true, hp: 17.3, digRemainingMs: 6999, hostileClosingSpeed: 0, stillSecs: 600, recentDamageMs: null, enclosed: true }).action, 'continue', 'long-observed enclosed skeleton no-fire evidence releases dig')
// Point-blank always aborts.
assert.strictEqual(enclosedDigHostileDecision({ hostileName: 'zombie', hostileDist: 2.4, visible: true, hp: 20, digRemainingMs: 500, stillSecs: 600 }).action, 'abort', 'point-blank aborts')
// Watchdog replay: pressure 0.72 stationary zombie no longer interrupts.
const base = { skill: 'escapeEnclosed', hostileName: 'zombie', hostileDist: 7.3, hostileCount: 3, closingSpeed: 0, hostileClosingSpeed: 0, hp: 17.3, canSprint: true, weapon: false, shield: false, armorPoints: 0, enclosed: false, los: true, recentDamageMs: null }
const wLive = nonCombatInterruptDecision({ ...base, stillSecs: 600 })
assert.strictEqual(wLive.interrupt, false, 'stationary zombie no interrupt, pressure ' + wLive.pressure)
// AUDIT0425 supersedes escapeEnclosed watchdog interrupts: it is a
// safety-reflex skill exempt like unstuck (sealed stationary creeper
// aborted its stair digs all day); DEATH127 dig vigilance above still
// aborts its digs on fresh/closing/damage. Field tasks keep the
// watchdog interrupt pricing asserted here.
assert.strictEqual(nonCombatInterruptDecision({ ...base, skill: 'gatherWood', stillSecs: 0 }).interrupt, true, 'fresh zombie interrupts field task')
assert.strictEqual(nonCombatInterruptDecision({ ...base, skill: 'gatherWood', stillSecs: 600, hostileClosingSpeed: 2.0, closingSpeed: 2.0 }).interrupt, true, 'closing zombie interrupts field task')
assert.strictEqual(nonCombatInterruptDecision({ ...base, skill: 'gatherWood', stillSecs: 600, recentDamageMs: 300 }).interrupt, true, 'fresh damage interrupts field task')
assert.strictEqual(nonCombatInterruptDecision({ ...base, stillSecs: 0 }).interrupt, false, 'escapeEnclosed exempt, dig vigilance owns abort')

// Sealed-exit envelope: stationary zombie priced exit but envelope-held.
const sealedExitHostileDecision = eval('(' + extract('sealedExitHostileDecision').replace('function sealedExitHostileDecision', 'function') + ')')
const sealedExitWaitDecision = eval('(' + extract('sealedExitWaitDecision').replace('function sealedExitWaitDecision', 'function') + ')')
const exitBase = { hp: 17.3, armor: 0, shield: false, enclosed: true, envelopeDist: 9, exitWaterEvidence: 0 }
const z = o => ({ name: 'zombie', d: 7.5, dy: -2, stillSecs: 600, hostileClosingSpeed: 0, recentDamageMs: null, ...o })
assert.strictEqual(sealedExitWaitDecision({ ...exitBase, hostiles: [z({})] }).wait, false, 'stationary zombie releases sealed exit')
assert.strictEqual(sealedExitWaitDecision({ ...exitBase, hostiles: [z({ stillSecs: 0 })] }).wait, true, 'fresh zombie envelope holds')
assert.strictEqual(sealedExitWaitDecision({ ...exitBase, hostiles: [z({ hostileClosingSpeed: 2 })] }).wait, true, 'closing zombie envelope holds')
assert.strictEqual(sealedExitWaitDecision({ ...exitBase, hostiles: [z({ recentDamageMs: 300 })] }).wait, true, 'fresh damage envelope holds')
assert.strictEqual(sealedExitWaitDecision({ ...exitBase, hostiles: [{ name: 'skeleton', d: 7.5, dy: 0, stillSecs: 600, hostileClosingSpeed: 0, recentDamageMs: null }] }).wait, true, 'ranged envelope holds')
assert.ok(src.includes('_encDec.unreachableEvidence > 0.65'), 'dig vigilance release wiring')

console.log('test-audit1025-stationary-unreachable PASS')
