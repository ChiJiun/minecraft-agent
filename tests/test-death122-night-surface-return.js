// DEATH122_NIGHT_SURFACE_RETURN_V1: night climb to surface with no iron/no
// armor got the bot killed by a zombie; surfacing must be priced.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH122_NIGHT_SURFACE_RETURN_V1'), 'marker')
assert.ok(src.includes('[mine surface return] DEATH122'), 'wiring log')
const seg = src.slice(src.indexOf('function mineSurfaceReturnDecision'), src.indexOf('// 階梯礦道'))
const { mineSurfaceReturnDecision } = new Function(seg + ';return {mineSurfaceReturnDecision}')()
// Death #122 replay: night, no raw iron, hp17.5, no armor, hostile ~15 away, underground roof.
assert.strictEqual(mineSurfaceReturnDecision({ night: 1, rawIron: 0, hp: 17.5, armorPoints: 0, hostileDist: 15, roof: true }).action, 'stay')
// Daytime, no iron: return to surface for other work (no overcorrection).
assert.strictEqual(mineSurfaceReturnDecision({ night: 0, rawIron: 0, hp: 20, armorPoints: 0, hostileDist: 999, roof: true }).action, 'return')
// Daytime with iron: return to smelt.
assert.strictEqual(mineSurfaceReturnDecision({ night: 0, rawIron: 8, hp: 20, armorPoints: 0, hostileDist: 999, roof: true }).action, 'return')
// Night but full iron armor, full hp, lots of iron, no hostile: return can win.
assert.strictEqual(mineSurfaceReturnDecision({ night: 1, rawIron: 24, hp: 20, armorPoints: 15, hostileDist: 999, roof: true }).action, 'return')
// Continuous: closer hostile / lower hp monotonically lower return score.
const a = mineSurfaceReturnDecision({ night: 1, rawIron: 4, hp: 20, armorPoints: 0, hostileDist: 40, roof: true })
const b = mineSurfaceReturnDecision({ night: 1, rawIron: 4, hp: 20, armorPoints: 0, hostileDist: 6, roof: true })
const c = mineSurfaceReturnDecision({ night: 1, rawIron: 4, hp: 6, armorPoints: 0, hostileDist: 6, roof: true })
assert.ok(b.returnScore < a.returnScore && c.returnScore < b.returnScore, 'continuous repricing')
console.log('test-death122-night-surface-return PASS')
