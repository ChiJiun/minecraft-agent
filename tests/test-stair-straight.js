// STAIR_STRAIGHT_V1 (danmaku arch 2026-12-16): staircase kept turning back
// because already-dug side/reverse cells dig in 0ms and outscored hard
// rock ahead. Heading inertia must grow with the straight run and open
// cells must be penalised; only fluid/guard vetoes force a turn.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('STAIR_STRAIGHT_V1'))
const a = src.indexOf('function stairDirDecision'); const b = src.indexOf('async function runSkillInner', a)
eval(src.slice(a, b))
// Replay: hard rock straight ahead, soft/open reverse and side tunnels.
const dirs = [
  { dx: 1, dz: 0, digMs: 15000, openCells: 0 },
  { dx: -1, dz: 0, digMs: 0, openCells: 2 },
  { dx: 0, dz: 1, digMs: 0, openCells: 2 },
  { dx: 0, dz: -1, digMs: 500, openCells: 0 }
]
assert.deepStrictEqual(stairDirDecision(dirs, { pref: [1, 0], run: 8 }).choice, [1, 0], 'long straight run keeps heading over open side/reverse')
// Even a fresh run prefers straight over turning into the dug tunnel.
assert.deepStrictEqual(stairDirDecision(dirs, { pref: [1, 0], run: 1 }).choice, [1, 0])
// Fluid ahead still turns (veto beats inertia).
const turned = stairDirDecision(dirs.map(d => d.dx === 1 ? { ...d, fluid: true } : d), { pref: [1, 0], run: 8 })
assert.notDeepStrictEqual(turned.choice, [1, 0], 'fluid veto still turns')
// Inertia is continuous in run length.
const keep = run => stairDirDecision(dirs, { pref: [1, 0], run }).ranked.find(x => x.dx === 1).score
assert.ok(keep(10) > keep(2) && keep(2) > keep(0))
// Wiring: caller passes run + openCells and tracks the straight run.
assert(src.includes('stairDirDecision(_dirs, { pref: [dir.x, dir.z], run: stairRun })'))
assert(src.includes('openCells'))
console.log('test-stair-straight PASS')
