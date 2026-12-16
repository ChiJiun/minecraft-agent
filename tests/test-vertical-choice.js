// VERTICAL_CHOICE_V1: staircase / straight up-down digging / pillaring is
// chosen by continuous scoring (rock hardness, scaffold vs sealing
// reserve, headroom/ceiling, fluid, fall damage vs hp, exposure, oxygen,
// reversibility), not fixed order. Only impossibility/lethal vetoes.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('VERTICAL_CHOICE_V1'))
const a = src.indexOf('function verticalMoveDecision')
const b = src.indexOf('async function runSkillInner', a)
assert(a > 0 && b > a)
eval(src.slice(a, b))

const up = (over = {}) => verticalMoveDecision({ dy: 4, horizontal: 0, hp: 20, scaffold: 64, frontDigMs: 1500, ceilingDigMs: 1500, headroom: 4, hasPick: true, hostileDist: 999, enclosed: true, skyVisible: false, ...over })
const down = (over = {}) => verticalMoveDecision({ dy: -4, horizontal: 0, hp: 20, scaffold: 64, frontDigMs: 1500, belowDigMs: 800, belowVerifiedSolid: true, belowDrop: 4, hasPick: true, ...over })

// soft rock + return route: staircase dig wins (reversible, no scaffold)
assert.strictEqual(up({ returnNeeded: true, horizontal: 4 }).choice, 'stairDig')
// hard front rock + plenty scaffold + urgent: pillar wins
assert.strictEqual(up({ frontDigMs: 20000, urgency: 0.9 }).choice, 'pillar')
// no scaffold: pillar/placed vetoed, dig still chosen
{
  const d = up({ scaffold: 0 })
  assert.strictEqual(d.ranked.find(x => x.method === 'pillar').veto, 'not enough scaffold')
  assert.strictEqual(d.choice, 'stairDig')
}
// scaffold only at sealing reserve: digging preferred over spending reserve
assert.strictEqual(up({ scaffold: 8, reserveScaffold: 8, frontDigMs: 4000 }).choice, 'stairDig')
// ceiling blocks pillaring; enclosed pocket digs the shaft instead
{
  const d = up({ headroom: 1, frontDigMs: 20000 })
  assert.ok(d.ranked.find(x => x.method === 'pillar').veto)
  assert.strictEqual(d.choice, 'digShaftUp')
}
// fluid above ceiling vetoes shaft; fluid ahead vetoes stair dig
assert.ok(up({ ceilingFluidAbove: true }).ranked.find(x => x.method === 'digShaftUp').veto)
assert.ok(up({ frontFluid: true }).ranked.find(x => x.method === 'stairDig').veto)
// exposed pillaring near hostile at low hp scores below digging
{
  const safe = up({ frontDigMs: 9000 }).ranked.find(x => x.method === 'pillar').score
  const exposed = up({ frontDigMs: 9000, enclosed: false, skyVisible: true, hostileDist: 6, hp: 6 }).ranked.find(x => x.method === 'pillar').score
  assert.ok(exposed < safe, 'exposure lowers pillar score')
}
// in water, a dig longer than the oxygen budget is vetoed, pillar remains
{
  const d = up({ inWater: true, oxygen: 8, frontDigMs: 9000, ceilingDigMs: 9000 })
  assert.ok(d.ranked.find(x => x.method === 'stairDig').veto)
  assert.strictEqual(d.choice, 'pillar')
}
// scores are continuous: harder rock monotonically lowers stair score
{
  const s = ms => up({ frontDigMs: ms }).ranked.find(x => x.method === 'stairDig').score
  assert.ok(s(1000) > s(5000) && s(5000) > s(15000))
}
// down: return route -> staircase; own pillar -> dig straight down viable
assert.strictEqual(down({ returnNeeded: true, horizontal: 4 }).choice, 'stairDigDown')
assert.ok(down({ ownPillar: true }).ranked.find(x => x.method === 'digStraightDown').score >
          down({}).ranked.find(x => x.method === 'digStraightDown').score)
// never dig straight down blind
assert.ok(down({ belowVerifiedSolid: false }).ranked.find(x => x.method === 'digStraightDown').veto)
// lethal drop vetoed at low hp, fine at full hp; water landing boosts drop
assert.ok(down({ belowDrop: 12, hp: 6 }).ranked.find(x => x.method === 'dropDown').veto)
assert.strictEqual(down({ belowDrop: 3, dy: -3 }).choice, 'dropDown')
assert.ok(down({ belowDrop: 8, belowFluid: 'water' }).ranked.find(x => x.method === 'dropDown').score >
          down({ belowDrop: 8 }).ranked.find(x => x.method === 'dropDown').score)
// low hp prefers spending blocks over fall damage
{
  const d = down({ belowDrop: 7, hp: 5, frontDigMs: 20000 })
  assert.notStrictEqual(d.choice, 'dropDown')
}

// staircase direction: continuity, hardness, fluid/guard veto, hostile
{
  const dirs = [
    { dx: 1, dz: 0, digMs: 3000 }, { dx: -1, dz: 0, digMs: 500 },
    { dx: 0, dz: 1, digMs: 500, fluid: true }, { dx: 0, dz: -1, digMs: 9000 }
  ]
  assert.deepStrictEqual(stairDirDecision(dirs, { pref: [1, 0] }).choice, [1, 0], 'keep heading over slightly softer reverse')
  const turned = stairDirDecision(dirs.map(d => d.dx === 1 ? { ...d, fluid: true } : d), { pref: [1, 0] })
  assert.notDeepStrictEqual(turned.choice, [1, 0], 'fluid ahead turns instead of giving up')
  assert.strictEqual(stairDirDecision(dirs.map(d => ({ ...d, guarded: 'lava nearby' })), {}).choice, null)
  const away = stairDirDecision([{ dx: 1, dz: 0, digMs: 2000 }, { dx: -1, dz: 0, digMs: 2000 }], { hostileVec: [1, 0] })
  assert.deepStrictEqual(away.choice, [-1, 0], 'dig away from hostile')
}

// wiring: escape + unstuck use ranked executor, digPath orders by score,
// staircase mine scores direction each step
assert(src.includes('runVerticalUp(6, { abortAtDusk: true'))
assert(src.includes("log('[manual unstuck] VERTICAL_CHOICE_V1 ranked vertical escape'"))
assert(src.includes('verticalChoiceNow(Math.round((goal.y ?? p.y) - p.y)'))
assert(src.includes('stairDirDecision(_dirs, { pref: [dir.x, dir.z], run: stairRun })'))
assert(src.includes('async function digShaftUp'))
assert(src.includes("log('[vertical choice] dy='"))

console.log('test-vertical-choice PASS')
