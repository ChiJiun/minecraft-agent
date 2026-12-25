// AUDIT0655: (1) watchdog priced relative closing (bot's own walk toward
// a chest, 2.6 blocks/s) as enderman provocation and killed
// chestStore/craftChain/smeltIron every ~6s, while requestReflex
// hardcoded closingSpeed 0, held neutral evidence 0.908, and did
// nothing -- interrupt/reflex disagreement, food 3 never retrieved.
// (2) dawn roofed pocket: chestStore/gatherWood/smeltIron policy-
// deferred for the same unchanged root in a ~51s rotation for 5min;
// per-task 30s cooling expired before each next turn.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT0655_NEUTRAL_CLOSING_SOURCE_V1'), 'neutral marker')
assert.ok(src.includes('AUDIT0655_DEFER_ROTATION_COOLING_V1'), 'defer marker')
assert.ok(src.includes('hostileClosingSpeed: hostileClosingSpeedNow(near)'), 'reflex shares closing source')
assert.ok(!src.includes('closingSpeed: 0, recentDamageMs'), 'no hardcoded zero closing in reflex')
const nseg = src.slice(src.indexOf('function endermanNeutralDecision'), src.indexOf('function gazeAlignmentNow'))
const { endermanNeutralDecision } = new Function(nseg + ';return {endermanNeutralDecision}')()
const iseg = src.slice(src.indexOf('function nonCombatInterruptDecision'), src.indexOf('const _hostilePrevDist'))
const { nonCombatInterruptDecision } = new Function(nseg + iseg + ';return {nonCombatInterruptDecision}')()
// Replay live 22:55:41Z: chestStore, enderman 16.0, relative closing 2.6
// (bot walking), enderman itself stationary, long-observed, hp 8.8.
const replay = nonCombatInterruptDecision({ skill: 'chestStore', hostileName: 'enderman', hostileDist: 16.0, hostileCount: 2, closingSpeed: 2.6, hostileClosingSpeed: 0.05, hp: 8.8, canSprint: false, weapon: true, shield: true, armorPoints: 8, enclosed: false, lowCover: false, los: true, stillSecs: 300, gazeAlignment: 0.2 })
assert.strictEqual(replay.interrupt, false, 'bot-own approach is not provocation ' + JSON.stringify(replay))
assert.ok(replay.neutralEvidence > 0.65, 'evidence strong ' + replay.neutralEvidence)
// Same geometry but enderman itself charging (aggro): interrupt returns.
const aggro = nonCombatInterruptDecision({ skill: 'chestStore', hostileName: 'enderman', hostileDist: 14.0, hostileCount: 2, closingSpeed: 3.4, hostileClosingSpeed: 3.2, hp: 8.8, canSprint: false, weapon: true, shield: true, armorPoints: 8, enclosed: false, lowCover: false, los: true, stillSecs: 300, gazeAlignment: 0.2 })
assert.strictEqual(aggro.interrupt, true, 'hostile-own fast closing restores interrupt ' + JSON.stringify(aggro))
// Gaze / fresh damage / fresh sighting / contact still full pricing.
// DEATH218_222: teleport pressure prices the enderman's own displacement,
// not the bot's walk, so gaze at 16 blocks (weapon+shield) is full-priced
// watch (neutralEvidence 0, factor 1, pressure >> calm replay), and the
// interrupt itself returns at closer geometry -- bot-own closing alone no
// longer manufactures it.
const gaze16 = nonCombatInterruptDecision({ skill: 'chestStore', hostileName: 'enderman', hostileDist: 16, closingSpeed: 2.6, hostileClosingSpeed: 0, hp: 8.8, canSprint: false, weapon: true, shield: true, los: true, stillSecs: 300, gazeAlignment: 0.99 })
assert.strictEqual(gaze16.neutralEvidence, 0, 'gaze collapses neutral evidence ' + JSON.stringify(gaze16))
assert.strictEqual(gaze16.neutralFactor, 1, 'gaze restores full pricing factor')
assert.ok(gaze16.pressure > replay.pressure * 5, 'gaze pressure far above calm replay: ' + gaze16.pressure + ' vs ' + replay.pressure)
assert.strictEqual(nonCombatInterruptDecision({ skill: 'chestStore', hostileName: 'enderman', hostileDist: 10, closingSpeed: 2.6, hostileClosingSpeed: 0, hp: 8.8, canSprint: false, weapon: true, shield: true, los: true, stillSecs: 300, gazeAlignment: 0.99 }).interrupt, true, 'gaze at 10 blocks interrupts')
assert.strictEqual(nonCombatInterruptDecision({ skill: 'chestStore', hostileName: 'enderman', hostileDist: 16, closingSpeed: 2.6, hostileClosingSpeed: 0, hp: 8.8, canSprint: false, weapon: true, shield: true, los: true, stillSecs: 300, recentDamageMs: 800 }).interrupt, true)
assert.strictEqual(nonCombatInterruptDecision({ skill: 'organizeInventory', hostileName: 'enderman', hostileDist: 11, closingSpeed: 0, hostileClosingSpeed: 0, hp: 20, weapon: false, los: true, stillSecs: 5 }).interrupt, true, 'DEATH129 fresh sighting')
assert.ok(endermanNeutralDecision({ hostileDist: 3, stillSecs: 1, hostileClosingSpeed: 0 }).factor > 0.9, 'AUDIT1955 fresh contact full pricing; long no-hit contact decays')
// Legacy caller passing only closingSpeed keeps old meaning (aggro chase).
assert.strictEqual(nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'enderman', hostileDist: 12, hostileCount: 3, closingSpeed: 3.2, hp: 20, canSprint: false, weapon: false, los: true, stillSecs: 240 }).interrupt, true)
// Defer rotation cooling: signature ignores coords/numbers, bucket and
// reason changes reset identity; cooling escalates and caps.
const dseg = src.slice(src.indexOf('function policyDeferSignature'), src.indexOf('// AUDIT0955: nightRoutine'))
const { policyDeferSignature, policyDeferCoolingMs } = new Function(dseg + ';return {policyDeferSignature, policyDeferCoolingMs}')()
const s1 = policyDeferSignature('chestStore', '[gather wood underground] ascent refused (52.3, 65.0, 857.3)', '3,4,53')
const s2 = policyDeferSignature('chestStore', '[gather wood underground] ascent refused (51.9, 65.0, 857.1)', '3,4,53')
assert.strictEqual(s1, s2, 'same root same signature despite coords')
assert.notStrictEqual(s1, policyDeferSignature('chestStore', '[gather wood underground] ascent refused (52.3, 65.0, 857.3)', '4,4,53'), 'new bucket resets')
assert.notStrictEqual(s1, policyDeferSignature('gatherWood', '[surface task] Escape failed', '3,4,53'), 'different task/reason distinct')
assert.deepStrictEqual([1, 2, 3, 4, 9].map(policyDeferCoolingMs), [30000, 60000, 120000, 240000, 240000])
console.log('test-audit0655-neutral-closing-defer-rotation PASS', JSON.stringify(replay))
