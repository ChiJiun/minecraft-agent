// DEATH218_222 (2026-12-23): dawn thunderstorm zombie chain + enderman digIn.
// #219 flee was gaining separation (1.3 -> 5.7) yet cannot-outrun ordered
// exposed digIn with zero scaffold; respawn hp=0 queued low-hp retreat;
// enderman 13.9 relative closing 3.5 (bot's own gatherWood walk) priced
// pressure 1.516 and sealed in daylight; sealed-exit contact holder at
// 1.8 outside the wall was filtered out and dug into.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH218_222_FLEE_SEPARATION_GAIN_V1'), 'marker')
assert.ok(src.includes('bot.health > 0 && bot.health <= 6'), 'respawn hp=0 not low-hp retreat')
assert.ok(src.includes('sealedExitHoldingList'), 'contact holder wiring')
function extract (name, endMarker) {
  const seg = src.slice(src.indexOf('function ' + name), endMarker ? src.indexOf(endMarker) : undefined)
  return seg
}
const fleeSeg = extract('fleeCannotOutrunDecision', 'function digInContactDecision')
const { fleeCannotOutrunDecision } = new Function(fleeSeg + ';return {fleeCannotOutrunDecision}')()
// #219 replay: dist 5.7, mob closing 1.46, hp12.3 food15, separation gain +2.2/s -> keep sprinting
assert.strictEqual(fleeCannotOutrunDecision({ dist: 5.7, closingSpeed: 1.46, separationGainRate: 2.2, hp: 12.3, food: 15, mobName: 'zombie' }).action, 'continue', 'gaining separation continues sprint')
// True cannot-outrun: separation shrinking -> digIn while distance remains (DEATH214 preserved)
assert.strictEqual(fleeCannotOutrunDecision({ dist: 5.7, closingSpeed: 1.46, separationGainRate: -1.4, hp: 12.3, food: 15, mobName: 'zombie' }).action, 'digIn', 'shrinking separation digs in')
assert.strictEqual(fleeCannotOutrunDecision({ dist: 10.6, closingSpeed: 4, hp: 4, food: 3, mobName: 'creeper' }).action, 'digIn', 'legacy no-gain-data creeper digIn')
assert.strictEqual(fleeCannotOutrunDecision({ dist: 18.6, closingSpeed: 1, hp: 20, food: 20, shield: true, mobName: 'zombie' }).action, 'continue', 'geared continue')
// Cooling urgency: eta 5.1s zombie approach is urgent; stationary holder is not
const coolSeg = extract('coolingExemptEvidenceDecision', 'function coolingExemptEvidenceNow')
const { coolingExemptEvidenceDecision } = new Function(coolSeg + ';return {coolingExemptEvidenceDecision}')()
assert.strictEqual(coolingExemptEvidenceDecision('fleeOrFight', { nearestDist: 11, closingSpeed: 2.17, recentDamageMs: 3600000 }).urgent, true, 'eta5.1 zombie urgent')
assert.strictEqual(coolingExemptEvidenceDecision('fleeOrFight', { nearestDist: 6.8, closingSpeed: 0, recentDamageMs: 3600000 }).urgent, false, 'stationary pillager holder not urgent')
// Enderman pressure: relative closing from bot's own walk must not interrupt;
// own closing (aggro chase) / fresh damage restore interrupt
const nseg = extract('endermanNeutralDecision', 'function gazeAlignmentNow')
const iseg = extract('nonCombatInterruptDecision', 'const _hostilePrevDist')
const { nonCombatInterruptDecision } = new Function(nseg + 'function rangedNoFireEvidenceDecision(){return{evidence:0,factor:1}}\n' + iseg + ';return {nonCombatInterruptDecision}')()
const replay = nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'enderman', hostileDist: 13.9, hostileCount: 4, closingSpeed: 3.5, hostileClosingSpeed: 0.2, hp: 20, canSprint: true, weapon: false, shield: false, enclosed: false, lowCover: false, los: true, stillSecs: 20, gazeAlignment: 0.2 })
assert.strictEqual(replay.interrupt, false, 'own-motion closing enderman no interrupt ' + JSON.stringify(replay))
const aggro = nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'enderman', hostileDist: 13.9, hostileCount: 4, closingSpeed: 3.5, hostileClosingSpeed: 3.5, hp: 20, canSprint: true, weapon: false, shield: false, enclosed: false, lowCover: false, los: true, stillSecs: 20, gazeAlignment: 0.2 })
assert.strictEqual(aggro.interrupt, true, 'aggro own-closing enderman interrupts ' + JSON.stringify(aggro))
const dmg = nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'enderman', hostileDist: 13.9, hostileCount: 4, closingSpeed: 3.5, hostileClosingSpeed: 0.2, recentDamageMs: 1000, hp: 20, canSprint: true, weapon: false, shield: false, enclosed: false, lowCover: false, los: true, stillSecs: 20, gazeAlignment: 0.2 })
assert.strictEqual(dmg.interrupt, true, 'fresh damage restores interrupt ' + JSON.stringify(dmg))
// Sealed-exit contact holder
const hseg = extract('death262ContactHoldDecision', '// AUDIT0425_SEALED_EXIT_ALT_DIG_V1') // DEATH262 holding list prices LOS contact via death262ContactHoldDecision
const { sealedExitHoldingList } = new Function(hseg + ';return {sealedExitHoldingList}')()
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 1.8, los: false, recentDamageMs: null }]).length, 1, 'wall-separated contact holds')
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 1.8, los: true, recentDamageMs: null }]).length, 0, 'LOS contact = breached, not hold')
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 1.8, los: false, recentDamageMs: 1000 }]).length, 0, 'fresh damage = breached')
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 7, los: true }]).length, 1, 'far holder unchanged')
console.log('test-death218-222-dawn-flee-enderman PASS', JSON.stringify({ replayPressure: replay.pressure, aggroPressure: aggro.pressure }))
