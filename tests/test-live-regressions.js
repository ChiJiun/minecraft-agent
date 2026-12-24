// LIVE_REGRESSIONS_V1: guard two live P0 fixes merged back from production.
// 1) audit0025 death #52: `await findLandCandidates(32).filter(...)` calls
//    .filter on the Promise (await binds looser than member access) and
//    throws, aborting water-hostile escape. Must parenthesize the await.
// 2) audit0055: craft() must claim handUseBusy='craftWindow' BEFORE moving
//    the offhand item back to inventory, otherwise ensureOffhand races and
//    moves crafting material back to the offhand, breaking the recipe.
const fs = require('fs')
const path = require('path')
const assert = require('assert')

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')

assert.ok(
  src.includes('(await findLandCandidates(32)).filter('),
  'waterHostileEscape must parenthesize await before .filter'
)
assert.ok(
  !src.includes('await findLandCandidates(32).filter('),
  'unparenthesized await .filter regression (Promise.filter throws)'
)

const craftStart = src.indexOf('async function craft (name, times = 1, table = null) {')
assert.ok(craftStart >= 0, 'craft() not found')
const craftBody = src.slice(craftStart, src.indexOf('async function craftInner', craftStart))
const claimIdx = craftBody.indexOf("handUseBusy = 'craftWindow'")
const moveIdx = craftBody.indexOf('bot.moveSlotItem(45, empty)')
assert.ok(claimIdx >= 0, 'craft() must claim handUseBusy')
assert.ok(moveIdx >= 0, 'craft() must move offhand item back')
assert.ok(claimIdx < moveIdx, 'craft() must claim handUseBusy before moving offhand item')
assert.ok(
  /ensureOffhand\('(合成後重判定|Re-judge after crafting)'\)/.test(craftBody), // label English since EN_I18N_V1
  'craft() must re-evaluate offhand after crafting'
)

console.log('test-live-regressions: OK (water escape await parens, craft handUseBusy order)')
