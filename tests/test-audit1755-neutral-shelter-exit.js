// AUDIT1755_NEUTRAL_SHELTER_EXIT_V1 (2026-12-17 audit-1755): dawn after a
// legitimate night seal (27.7,66,885.5), hp7/food15/cooked0, inventory
// crafting_tablex1 only, a long-observed neutral enderman stationary
// 13 blocks away (neutralEvidence 0.704; requestReflex held it as watch
// info) yet shelter-exit priced it as a provoked attacker: risk
// 0.114-0.163 > benefit 0.07, gatherWood/craftChain/farmCycle
// low-hp-deferred every ~15s, fleeOrFight watch policy-deferred
// (repeat 17), strategic-death reset ceiling-infeasible, zero daylight
// progress with no regen path (food15 < 18, no food carried). Also raw
// hostileCount within 32 (incl. far underground mobs) multiplied risk.
// Fix: endermanNeutralDecision factor scales shelter-exit risk (gaze /
// own closing / fresh damage / contact restore full pricing via that
// decision), and pack count is proximity-weighted.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1755_NEUTRAL_SHELTER_EXIT_V1'), 'marker')
assert.ok(src.includes('neutralFactor: _neuX.factor'), 'shelterExitDecisionNow wires per-hostile neutral factor (DEATH260 pack pricing)')
assert.ok(src.includes('_effCount'), 'proximity-weighted pack count wired')
const seg = src.slice(src.indexOf('function death237RangedExposureDecision'), src.indexOf('function death237RangedExposureNow')) + src.slice(src.indexOf('function endermanNeutralDecision'), src.indexOf('function gazeAlignmentNow')) +
  src.slice(src.indexOf('function hostileObservationInfo'), src.indexOf('function threatScoreDecision')) +
  src.slice(src.indexOf('function shelterExitDecision'), src.indexOf('function nightTaskAllowed'))
const { endermanNeutralDecision, shelterExitDecision } = new Function(seg + ';return {endermanNeutralDecision, shelterExitDecision}')()
// Live replay inputs: neutral evidence as logged (0.704).
const neu = endermanNeutralDecision({ hostileDist: 13, stillSecs: 600, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(neu.neutralEvidence > 0.65, 'long-observed still enderman is neutral evidence ' + JSON.stringify(neu))
const base = { hp: 7, food: 15, cooked: 0, hostileName: 'enderman', hostileDist: 13, enclosed: false, armor: 0, shield: false, stillSecs: 600, los: true, closingSpeed: 0 }
const provoked = shelterExitDecision({ ...base, hostileCount: 3 })
assert.strictEqual(provoked.action, 'hold', 'unknown/provoked enderman at hp7 still holds ' + JSON.stringify(provoked))
const replay = shelterExitDecision({ ...base, hostileCount: 3, neutralFactor: neu.factor })
assert.strictEqual(replay.action, 'exit', 'neutral enderman releases daylight field work ' + JSON.stringify(replay))
assert.ok(replay.risk < replay.benefit, 'risk below benefit ' + JSON.stringify(replay))
// Provocation restores full pricing: gaze on head / fresh damage / closing.
for (const [label, inp] of [['gaze', { gazeAlignment: 0.99 }], ['damage', { recentDamageMs: 500 }], ['closing', { hostileClosingSpeed: 3 }], ['contact-fresh', { hostileDist: 3, stillSecs: 0 }]]) { // AUDIT1955 long no-hit contact decays, fresh holds
  const n = endermanNeutralDecision({ hostileDist: 13, stillSecs: 600, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0, ...inp })
  assert.ok(n.factor > 0.5, label + ' restores attacker pricing factor=' + n.factor)
  assert.strictEqual(shelterExitDecision({ ...base, hostileCount: 3, neutralFactor: n.factor }).action, 'hold', label + ' holds')
}
// Fresh sighting (no stillness evidence) keeps DEATH129 pricing.
const fresh = endermanNeutralDecision({ hostileDist: 13, stillSecs: 0, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0 })
assert.strictEqual(shelterExitDecision({ ...base, stillSecs: 0, hostileCount: 1, neutralFactor: fresh.factor }).action, 'hold', 'fresh enderman holds')
// Death107/108 replays unchanged (non-enderman, neutralFactor defaults 1).
assert.strictEqual(shelterExitDecision({ hp: 1.08, food: 0, cooked: 0, hostileName: 'zombie', hostileDist: 12.6, enclosed: true, stillSecs: 0, los: true, closingSpeed: 2 }).action, 'hold', 'death107 hold')
assert.strictEqual(shelterExitDecision({ hp: 0.97, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 13.2, hostileCount: 1, enclosed: false }).action, 'hold', 'death108 hold')
// Night-spawn exposure is not discounted by a neutral nearest hostile.
const night = shelterExitDecision({ hp: 1, food: 15, cooked: 0, hostileName: 'enderman', hostileDist: 25, enclosed: true, nightSpawn: true, neutralFactor: neu.factor })
assert.strictEqual(night.action, 'hold', 'sealed night exit still holds at hp1 ' + JSON.stringify(night))
console.log('test-audit1755-neutral-shelter-exit PASS', JSON.stringify({ neu, provokedRisk: provoked.risk, replayRisk: replay.risk, benefit: replay.benefit }))
