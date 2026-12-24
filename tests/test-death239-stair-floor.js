// DEATH239_STAIR_FLOOR_V1 replay: 2026-12-24 17:14 Taipei, hp20/food20
// staircaseMine at (-32,43,904) dug front +1/0/-1 and stepped down with
// no support check; front column opened into a cave, fell to y=8.8, died.
// Direction choice must price the landing-column drop (turn to a floored
// direction, veto deep drop without scaffold) and the descent loop must
// re-price + bridge/abort before stepping down (DEATH235 decision reuse).
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH239_STAIR_FLOOR_V1'), 'marker')
assert.ok(src.includes("log('[mine tunnel] DEATH239_STAIR_FLOOR_V1 landing floor priced'"), 'loop wiring log')
assert.ok(src.includes("log('[mine tunnel] DEATH239_STAIR_FLOOR_V1 bridge support'"), 'bridge wiring log')
const a = src.indexOf('function stairDirDecision'); const b = src.indexOf('async function runSkillInner', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, b))
const c = src.indexOf('function death235DigPathFloorDecision'); const d = src.indexOf('let __digPathBusy', c)
assert.ok(c > 0 && d > c); eval(src.slice(c, d))
// Death replay: straight ahead drop 33 (y43 step over cave floor y8) with
// cobble carried; side direction has floor. Stair must turn, not step.
const dirs = [
  { dx: 1, dz: 0, digMs: 1500, openCells: 1, landing: 'solid', drop: 33, scaffold: 347 },
  { dx: -1, dz: 0, digMs: 1500, openCells: 0, landing: 'solid', drop: 0, scaffold: 347 },
  { dx: 0, dz: 1, digMs: 1500, openCells: 0, landing: 'solid', drop: 0, scaffold: 347 },
  { dx: 0, dz: -1, digMs: 1500, openCells: 0, landing: 'solid', drop: 0, scaffold: 347 }
]
const turned = stairDirDecision(dirs, { pref: [1, 0], run: 8 })
assert.notDeepStrictEqual(turned.choice, [1, 0], 'deep-drop straight loses to floored turn: ' + JSON.stringify(turned.ranked))
// Same drop, no scaffold anywhere else floored: straight is vetoed.
const noScaffold = stairDirDecision(dirs.map(x => ({ ...x, scaffold: 0 })), { pref: [1, 0], run: 8 })
assert.ok(noScaffold.ranked.find(x => x.dx === 1).veto, 'deep drop without scaffold vetoed')
// All directions deep drop but scaffold carried: a direction is still
// chosen so the loop can bridge the support cell instead of stalling.
const allDrop = stairDirDecision(dirs.map(x => ({ ...x, drop: 33 })), { pref: [1, 0], run: 8 })
assert.deepStrictEqual(allDrop.choice, [1, 0], 'scaffold carried keeps straight for bridging')
// Lava landing always vetoes, even with scaffold.
const lava = stairDirDecision(dirs.map(x => x.dx === 1 ? { ...x, landing: 'lava', drop: null } : x), { pref: [1, 0], run: 8 })
assert.ok(lava.ranked.find(x => x.dx === 1).veto, 'lava landing vetoed')
// Normal floored stair unchanged: straight wins, no veto.
const normal = stairDirDecision(dirs.map(x => ({ ...x, drop: 0 })), { pref: [1, 0], run: 8 })
assert.deepStrictEqual(normal.choice, [1, 0]); assert.ok(!normal.ranked.find(x => x.dx === 1).veto)
// Loop decision replay: hp20 drop33 scaffold347 -> bridge; no scaffold -> abort.
assert.strictEqual(death235DigPathFloorDecision({ hp: 20, drop: 33, landing: 'solid', scaffold: 347 }).action, 'bridge')
assert.strictEqual(death235DigPathFloorDecision({ hp: 20, drop: 33, landing: 'solid', scaffold: 0 }).action, 'abort')
assert.strictEqual(death235DigPathFloorDecision({ hp: 20, drop: 0, landing: 'solid', scaffold: 0 }).action, 'advance')
console.log('test-death239-stair-floor PASS', JSON.stringify({ turned: turned.choice, straightScore: turned.ranked.find(x => x.dx === 1).score }))
