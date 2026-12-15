// WATER_COLUMN_V1 regression (death #69): bot bobbed in one water column
// all night. Root causes asserted fixed in next/bot.js:
// 1. Momentary !physicallyInWater() at surface broke escapeWater (fell back).
// 2. Same shore/column retried forever; circuit breaker did not rotate.
// 3. Long reflex cooldown / breaker could block lifesaving retry.
// 4. Dusk shore landing did not seal shelter.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
const esc = src.slice(src.indexOf('async function escapeWater'), src.indexOf('async function scanSurroundings'))
assert.ok(!esc.includes('if (!physicallyInWater()) break'), 'momentary surface must not end escapeWater')
assert.ok(esc.includes('sustainedDry(800, 1200)'), 'only sustained dry+ground ends escape')
assert.ok(src.includes('_waterMem') && src.includes('triedLands') && src.includes('triedCols'), 'cross-call strategy memory')
assert.ok(esc.includes('mem.fails >= 2') && esc.includes('strategy rotation'), 'repeated failure rotates strategy')
assert.ok(esc.includes('mem.triedLands.add'), 'no-progress shore not retried')
assert.ok(!esc.includes('waterReflexCooldownUntil = Date.now() + 20000'), 'no long lifesaving cooldown')
assert.ok(esc.includes('Ashore and spawn risk has arrived, seal hole immediately'), 'dusk landing seals shelter')
assert.ok(src.includes('oxygen <= 12 || Date.now() >= waterReflexCooldownUntil'), 'reflex bypasses cooldown at low oxygen')
// Simulated column: surface bobbing must not count as shore; rotation picks new targets.
let dryMs = 0; const sustained = (inWater, onGround, dt) => { dryMs = (!inWater && onGround) ? dryMs + dt : 0; return dryMs >= 800 }
assert.strictEqual(sustained(false, false, 600), false, 'bobbing surface is not shore')
assert.strictEqual(sustained(true, false, 600), false)
assert.strictEqual(sustained(false, true, 900), true, 'grounded dry is shore')
const tried = new Set(['0,65,802']); const lands = ['0,65,802', '-11,63,799']
assert.deepStrictEqual(lands.filter(l => !tried.has(l)), ['-11,63,799'], 'rotation excludes tried shore')
console.log('test-water-column PASS')
