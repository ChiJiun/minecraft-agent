// AUDIT1625_NIGHT_ORGANIZE_SPIN_V1 (2026-12-16 audit 16:25 Taipei):
// nightRoutine shelter fallback dispatched organizeInventory every ~2s
// with an empty backpack (fragmentation 0, 0s success, no increment),
// flipping the goal Shelter<->Organize instead of shelter-waiting.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('AUDIT1625_NIGHT_ORGANIZE_SPIN_V1'), 'marker present')
assert.strictEqual((src.match(/if \(nightOrganizeWorthwhile\(\)\) return await runSkill\('organizeInventory'/g) || []).length, 2, 'both nightRoutine branches wired')

const seg = src.slice(src.indexOf('function nightOrganizeDecision'), src.indexOf('function nightOrganizeWorthwhile'))
const { nightOrganizeDecision } = new Function(seg + ';return {nightOrganizeDecision}')()

// Audit replay: empty/tidy backpack, no upgrade -> shelter wait, no spin.
assert.strictEqual(nightOrganizeDecision({ fragmentationScore: 0, armorUpgrade: false, cooling: false }).run, false)
// Any measured disorder still organizes (no quota/threshold beyond >0).
assert.strictEqual(nightOrganizeDecision({ fragmentationScore: 1 }).run, true)
assert.strictEqual(nightOrganizeDecision({ fragmentationScore: 87 }).run, true)
// Armor/offhand upgrade equips even when fragmentation is 0.
assert.strictEqual(nightOrganizeDecision({ fragmentationScore: 0, armorUpgrade: true }).run, true)
// Cooling still defers.
assert.strictEqual(nightOrganizeDecision({ fragmentationScore: 87, armorUpgrade: true, cooling: true }).run, false)
console.log('test-audit1625-night-organize-spin PASS')
