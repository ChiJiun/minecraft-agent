// AUDIT0125 (2026-12-17 audit-0125): bot sealed in tunnel at (-30,69,882),
// hp8 food0, cooked chest 15 blocks away. roofedUndergroundNow only counts
// y<=68, so escape skyClear was instantly true at y69: unstuck complete
// skyClear=true escaped=true 11x in 9 min with zero movement, while
// ensureSurfaceAccess saw enclosed=true and deferred every surface task,
// and chestStore dig-path failed against the sealed wall. Enclosure is
// geometry at any y; clear = not enclosed AND not roofed-underground.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(botSrc.includes('AUDIT0125_SEALED_ABOVE_ROOF_CUTOFF_V1'), 'marker')
const seg = botSrc.slice(botSrc.indexOf('function surfaceClearDecision'), botSrc.indexOf('// Mindcraft modes.unstuck'))
const { surfaceClearDecision } = new Function(seg + ';return {surfaceClearDecision}')()
// Replay audit-0125: sealed y69 tunnel, roofedUnderground false by cutoff.
assert.strictEqual(surfaceClearDecision({ enclosed: true, roofedUnderground: false }).clear, false)
// Roofed underground tunnel (audit-2125) still not clear.
assert.strictEqual(surfaceClearDecision({ enclosed: false, roofedUnderground: true }).clear, false)
// Daylight overhang (audit-2155): neither enclosed nor roofed-underground.
assert.strictEqual(surfaceClearDecision({ enclosed: false, roofedUnderground: false }).clear, true)
assert.strictEqual(surfaceClearDecision({ enclosed: true, roofedUnderground: true }).clear, false)
// Wiring: escape loop and both skill verifies use the same definition;
// the y>=62-only unstuck verify is gone.
assert.ok(botSrc.includes('const skyClear = () => surfaceClearDecision({ enclosed: isEnclosedNow(), roofedUnderground: roofedUndergroundNow() }).clear'), 'skyClear wiring')
assert.ok(!botSrc.includes("runSkill('unstuck', () => unstuckMove(), () => bot.entity.position.y >= 62)"), 'no y-only unstuck verify')
assert.strictEqual((botSrc.match(/surfaceClearDecision\(\{ enclosed: isEnclosedNow\(\), roofedUnderground: roofedUndergroundNow\(\) \}\)\.clear/g) || []).length, 5, 'skyClear + unstuck + escapeEnclosed + sealedAltDigOut + stairReturn wiring (AUDIT0425/DEATH236 added the same definition)')
console.log('test-audit0125-sealed-above-roof-cutoff PASS')
