// SURVIVED_CURRENT_LIFE_V1: Survived = current life only, death resets to 0;
// Days played = cumulative real days since 2026-12-13 (Asia/Taipei).
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('SURVIVED_CURRENT_LIFE_V1'))
const a = src.indexOf('function lifeAgeNow'); const b = src.indexOf('{ const _floor', a)
assert(a > 0 && b > a)
let memory = { metrics: { deaths: 91 }, lastRespawnAtMs: Date.now() - 3 * 60000 }
let bot = { time: { age: 169 * 24000 } }
const saveMemory = () => {}; const log = () => {}
eval(src.slice(a, b))
// current life ~3 real minutes old -> 0 survived days, world day cumulative
let info = survivalInfo()
assert.strictEqual(info.survivalDays, 0); assert.strictEqual(info.worldDay, 170); assert(info.playDays >= 3)
// survive 2.5 in-game days on same life
bot.time.age += 2.5 * 24000
assert.strictEqual(survivalInfo().survivalDays, 2)
// death resets to 0 even though world day keeps counting
memory.metrics.deaths++; resetLife('death')
info = survivalInfo()
assert.strictEqual(info.survivalDays, 0); assert(info.worldDay > 170)
// bot restart (life persisted in memory) does not reset
bot.time.age += 24000
assert.strictEqual(survivalInfo().survivalDays, 1)
// playDays cumulative, Taipei calendar
assert.strictEqual(playDaysNow(Date.parse('2026-12-13T01:00:00+08:00')), 1)
assert.strictEqual(playDaysNow(Date.parse('2026-12-15T23:00:00+08:00')), 3)
assert.strictEqual(playDaysNow(Date.parse('2026-12-16T00:30:00+08:00')), 4)
// frontend + status wiring
const hud = fs.readFileSync(path.join(__dirname, '..', 'src/frontend/js/30-hud.js.html'), 'utf8')
assert(hud.includes('SURVIVED_CURRENT_LIFE_V1') && hud.includes('resets on death') && hud.includes('Days played'))
assert(!hud.includes('across deaths'))
const viewer = fs.readFileSync(path.join(__dirname, '..', 'src/viewer/viewer-patch/mineflayer.js'), 'utf8')
assert(viewer.includes('survivalDays: bot.museSurvival'))
console.log('test-survived-days PASS')
