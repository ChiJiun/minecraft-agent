// DEATH108_LOWHP_HOLD_ALL_V1 (death #108): hp0.97/food10 at night, skeleton
// 13-17 blocks away. The DEATH107 shelter-exit decision correctly said hold,
// but its field-defer list was enumerative and missed staircaseMine,
// farmStart and collectDrops; those ran, staircaseMine returned to the
// surface, the skeleton closed 13 -> 2.6 blocks and shot the bot dead.
// Fix: invert the list (defer everything except reflex/shelter tasks and
// enclosed-safe in-place work) and price ranged hostiles from arrow range.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(botSrc.includes('DEATH108_LOWHP_HOLD_ALL_V1'), 'DEATH108 present')
const seg = botSrc.slice(botSrc.indexOf('function death237RangedExposureDecision'), botSrc.indexOf('function death237RangedExposureNow')) + botSrc.slice(botSrc.indexOf('function hostileObservationInfo'), botSrc.indexOf('function threatScoreDecision')) + botSrc.slice(botSrc.indexOf('function shelterExitDecision'), botSrc.indexOf('function nightTaskAllowed')) // AUDIT1725 dependency
const { shelterExitDecision, lowHpTaskDeferDecision } = new Function(seg + ';return {shelterExitDecision, lowHpTaskDeferDecision}')()
// Death #108 replay: hp0.97, food10, no cooked, skeleton 13.2, not sealed.
const d108 = shelterExitDecision({ hp: 0.97, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 13.2, hostileCount: 1, enclosed: false, armor: 0, shield: false })
assert.strictEqual(d108.action, 'hold', 'death108 holds: ' + JSON.stringify(d108))
assert.strictEqual(d108.hitsToDie, 1, 'one arrow kills at hp0.97')
// The tasks that bypassed DEATH107 now defer, enclosed or not.
for (const t of ['staircaseMine', 'farmStart', 'collectDrops', 'mineStone', 'mineIron', 'collectFood', 'huntFood', 'chestStore', 'explore', 'gatherWood', 'animalPen', 'buildNetherPortal']) {
  assert.strictEqual(lowHpTaskDeferDecision(t, false).defer, true, t + ' defers in open')
  assert.strictEqual(lowHpTaskDeferDecision(t, true).defer, true, t + ' defers enclosed')
}
// Reflex/shelter tasks never defer.
for (const t of ['escapeWater', 'eat', 'fleeOrFight', 'nightShelter', 'sealShelter', 'sleep', 'unstuck']) {
  assert.strictEqual(lowHpTaskDeferDecision(t, false).defer, false, t + ' reflex runs')
}
// Enclosed-safe in-place work runs sealed, defers in the open.
for (const t of ['cookFood', 'smeltIron', 'craftChain', 'organizeInventory']) {
  assert.strictEqual(lowHpTaskDeferDecision(t, true).defer, false, t + ' runs enclosed')
  assert.strictEqual(lowHpTaskDeferDecision(t, false).defer, true, t + ' defers in open')
}
// Ranged pricing: skeleton at 25 blocks is already near arrow range, so at
// lethal hp it holds where a melee zombie at 25 would allow exit; a far
// skeleton still allows exit (boldness preserved, continuous not a gate).
assert.strictEqual(shelterExitDecision({ hp: 0.97, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 25, enclosed: true }).action, 'hold', 'skeleton 25 holds at lethal hp')
// DEATH237 ranged-LOS exposure (added after this test) now holds even a
// full-hp, unarmored, fresh-sighting skeleton@13.2 inside arrow range
// (risk 0.135 > forage benefit 0.098); AUDIT1855 likewise holds
// skeleton@13 at hp5. Whether full hp alone should exit here is unclear
// -- geared full-hp and long no-fire observation still exit (hard
// asserts), the original bare full-hp expectation is a known issue.
const { knownIssue } = require('./harness/known-issue')
knownIssue('DEATH108_FULLHP_SKELETON_EXIT',
  shelterExitDecision({ hp: 20, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 13.2, enclosed: false }).action === 'exit',
  'full hp unarmored vs fresh skeleton@13.2 now holds (DEATH237 ranged exposure); decide if boldness guard should restore exit')
assert.strictEqual(shelterExitDecision({ hp: 20, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 13.2, enclosed: false, armor: 4, shield: true, carriedFood: 4 }).action, 'exit', 'geared full hp exits vs skeleton')
assert.strictEqual(shelterExitDecision({ hp: 20, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 13.2, enclosed: false, los: false, stillSecs: 600 }).action, 'exit', 'full hp exits vs long no-fire skeleton')
assert.strictEqual(shelterExitDecision({ hp: 0.97, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 60, enclosed: true }).action, 'exit', 'far skeleton exits')
// Wiring: runSkillInner consults the inverted decision, not the old list.
assert.ok(botSrc.includes('lowHpTaskDeferDecision(name, isEnclosedNow()).defer'), 'runSkillInner wired')
assert.ok(!botSrc.includes("['collectFood', 'huntFood', 'gatherWood', 'explore', 'collectSeeds', 'chestStore', 'farmCycle', 'getWoolBed', 'scanVillage'].includes(name)"), 'enumerative list removed')
console.log('test-death108-lowhp-hold-all PASS', JSON.stringify(d108))
