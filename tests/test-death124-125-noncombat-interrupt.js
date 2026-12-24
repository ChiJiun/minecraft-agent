// DEATH124_125: collectFood trekked food3/no-weapon into closing zombie;
// gatherWood kept working while zombie closed 11.2->1.6 and hp fell.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH124_125_NONCOMBAT_INTERRUPT_V1'), 'marker')
assert.ok(src.includes("requestReflex('hostile_closing')"), 'watchdog reflex wiring')
assert.ok(src.includes('reflexBusy || digInBusy || globalThis.__combatReflex'), 'goto yields')
// helpers nonCombatInterruptDecision calls behind typeof guards (missing = old pricing path)
require('./harness/extract').defineGlobals(['death236UnstuckYieldDecision', 'rangedNoFireEvidenceDecision', 'endermanNeutralDecision', 'spiderNeutralDecision', 'hostileObservationInfo'])
const seg = src.slice(src.indexOf('function nonCombatInterruptDecision'), src.indexOf('const _hostilePrevDist'))
const { nonCombatInterruptDecision } = new Function(seg + ';return {nonCombatInterruptDecision}')()
// Death125 replay: gatherWood, zombie 11.2 closing fast, empty hands.
assert.strictEqual(nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'zombie', hostileDist: 11.2, closingSpeed: 3.5, hp: 20, canSprint: true, weapon: false }).interrupt, true)
// Death124 replay: collectFood food3 (no sprint), zombie 11 closing.
assert.strictEqual(nonCombatInterruptDecision({ skill: 'collectFood', hostileName: 'zombie', hostileDist: 11, closingSpeed: 2.5, hp: 20, canSprint: false, weapon: false }).interrupt, true)
// Damage during any non-combat skill interrupts even if mob not closing.
assert.strictEqual(nonCombatInterruptDecision({ skill: 'mineStone', hostileName: 'zombie', hostileDist: 3, closingSpeed: 0, recentDamageMs: 500, hp: 16, weapon: true }).interrupt, true)
// Distant stationary / enclosed-safe work does not thrash.
assert.strictEqual(nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'zombie', hostileDist: 18, closingSpeed: 0, hp: 20, weapon: true }).interrupt, false)
assert.strictEqual(nonCombatInterruptDecision({ skill: 'craftChain', hostileName: 'zombie', hostileDist: 6, closingSpeed: 0, hp: 20, weapon: true, enclosed: true, los: false }).interrupt, false)
// Reflex/shelter exempt.
assert.strictEqual(nonCombatInterruptDecision({ skill: 'fleeOrFight', hostileName: 'zombie', hostileDist: 2, closingSpeed: 3 }).interrupt, false)
// DEATH152_UNSEALED_SHELTER_INTERRUPT_V1: shelter work is exempt only once enclosed
assert.strictEqual(nonCombatInterruptDecision({ skill: 'nightShelter', hostileName: 'zombie', hostileDist: 2, closingSpeed: 3, enclosed: true }).interrupt, false)
// Home-food trek pricing: clear starving returns; closing pack + no sprint defers.
const seg2 = src.slice(src.indexOf('function homeFoodReturnDecision'), src.indexOf('function knownCookedChestNow'))
const { homeFoodReturnDecision } = new Function(seg2 + ';return {homeFoodReturnDecision}')()
assert.strictEqual(homeFoodReturnDecision({ urgency: 10, carryCooked: 0, chestCooked: 4, chestDist: 50, hp: 20, hostileDist: 999, canSprint: false, weapon: false }).action, 'return')
assert.strictEqual(homeFoodReturnDecision({ urgency: 10, carryCooked: 0, chestCooked: 4, chestDist: 50, hp: 20, hostileDist: 11, hostileCount: 2, closingSpeed: 2.5, canSprint: false, weapon: false }).action, 'defer')
console.log('test-death124-125-noncombat-interrupt PASS')
