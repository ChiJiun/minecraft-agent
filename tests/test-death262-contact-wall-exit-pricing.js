// DEATH262_CONTACT_WALL_EXIT_PRICING_V1 (death #262, 2026-12-26
// 07:13 Taipei): sealed y49 hp8.5/food6/no armor, dawn wait held
// (zombie@2.3 + creeper@2.3 envelope) but a parallel escapeEnclosed
// dispatch dug out 1s later: its guard filtered contact holders
// (d<=2.5) out whenever LOS was true, reading LOS as already
// breached, while seal geometry was intact (faces=4, roof=true).
// Opening the wall toward a creeper inside ignite range blew
// hp8.5 -> 6 -> death. Fix: contact holders priced continuously
// (lethality x proximity, fresh-damage breach evidence discounts).
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH262_CONTACT_WALL_EXIT_PRICING_V1'), 'marker')
assert.ok(src.includes('death262ContactHoldDecision({ ...h'), 'holding list prices contact')
assert.ok(!src.includes('_breachLos ||'), 'wait loop no longer breaks on LOS alone')
const seg = src.slice(src.indexOf('function death262ContactHoldDecision'), src.indexOf('// AUDIT0425_SEALED_EXIT_ALT_DIG_V1'))
const { death262ContactHoldDecision, sealedExitHoldingList } = new Function(seg + ';return {death262ContactHoldDecision, sealedExitHoldingList}')()
// Death262 replay: creeper@2.3 LOS, hp8.5, no armor, shield held.
const replay = death262ContactHoldDecision({ name: 'creeper', d: 2.3, los: true, hp: 8.5, armor: 0, shield: true, recentDamageMs: null })
assert.ok(replay.hold && replay.hitsToDie === 1, 'creeper contact holds ' + JSON.stringify(replay))
assert.strictEqual(sealedExitHoldingList([{ name: 'creeper', d: 2.3, los: true, recentDamageMs: null }, { name: 'zombie', d: 2.3, los: true, recentDamageMs: null }], { hp: 8.5, armor: 0, shield: true }).length, 2, 'both dawn holders kept')
// Creeper holds even at full hp (blast hitsToDie=1 mechanism).
assert.ok(death262ContactHoldDecision({ name: 'creeper', d: 1.9, los: true, hp: 20, recentDamageMs: null }).hold, 'full-hp creeper contact holds')
// DEATH218 replay unchanged: full-hp zombie LOS contact releases.
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 1.8, los: true, recentDamageMs: null }]).length, 0, 'LOS zombie full hp releases')
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 1.8, los: false, recentDamageMs: null }]).length, 1, 'wall-separated contact holds')
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 1.8, los: false, recentDamageMs: 1000 }]).length, 0, 'fresh damage = breached')
// Lethal-hp zombie LOS contact holds; fresh damage releases it.
assert.ok(death262ContactHoldDecision({ name: 'zombie', d: 1.8, los: true, hp: 3, recentDamageMs: null }).hold, 'lethal zombie contact holds')
assert.ok(death262ContactHoldDecision({ name: 'zombie', d: 1.8, los: true, hp: 8, recentDamageMs: null }).hold, 'mid-hp zombie contact holds')
assert.ok(!death262ContactHoldDecision({ name: 'zombie', d: 1.8, los: true, hp: 8, recentDamageMs: 500 }).hold, 'fresh damage discounts seal value to release')
// Far holder unchanged; geared bot vs zombie releases.
assert.strictEqual(sealedExitHoldingList([{ name: 'zombie', d: 7, los: true }]).length, 1, 'far holder unchanged')
assert.ok(!death262ContactHoldDecision({ name: 'zombie', d: 1.8, los: true, hp: 20, armor: 4, shield: true, recentDamageMs: null }).hold, 'geared zombie contact releases')
console.log('test-death262-contact-wall-exit-pricing PASS')
