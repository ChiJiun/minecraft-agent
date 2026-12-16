// DEATH126_WATER_POCKET_DIG_BUDGET_V1 (2026-12-16 death #126): enclosed
// water pocket at (-0.7,61.2,805.5) under stone ceiling, oxygen=2, hp=20.
// A reachable clear column 2.15 blocks away (~1s swim) lost to
// airPocketDig: low oxygen added +12 urgency to digging and digMs
// defaulted to 3000, while the real barehanded underwater stone dig was
// 187500ms (flat estimate said stone+dirt=3100ms). enclosedEscape digs
// also had no oxygen-budget guard in digBlock. Bot drowned mid-dig.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('DEATH126_WATER_POCKET_DIG_BUDGET_V1'), 'marker present')
assert.ok(src.includes('digMs: _pocketDigMs'), 'caller passes real pocket dig estimate')
assert.ok(src.includes('bot.digTime(b)'), 'pocket estimate uses real digTime')
assert.ok(src.includes('DEATH126 pocket dig estimate'), 'over-budget pocket dig refused at any oxygen')
assert.ok(!src.includes('d.estMs > budget && (bot.oxygenLevel ?? 20) > 6'), 'no low-oxygen override for impossible dig')
assert.ok(src.includes('(opts.keepJump || opts.enclosedEscape) && eyeInWater() && digMs >'), 'digBlock oxygen guard covers enclosedEscape')

const seg = src.slice(src.indexOf('function oxygenBudgetMs'), src.indexOf('function ceilingSolidAbove'))
const { waterCaveDecision } = new Function(seg + ';return {waterCaveDecision}')()

// Death #126 replay: reachable 2.15-block clear column, oxygen 2,
// real dig 187.5s -> swim to breathe wins over impossible dig.
const death = waterCaveDecision({ capped: true, ceilingDist: 1, oxygen: 2, hp: 20, digMs: 187500, clearColumnDist: 2.154, clearColumnReachable: true, hasDoor: true, hasBlocks: true })
assert.strictEqual(death.action, 'clearColumn', 'death126: reachable breathing column beats 187s dig')
assert.ok(death.scores.clearColumn > death.scores.airPocketDig, 'clear column outscores dig')
assert.ok(death.digFit < 0.1, 'impossible dig has near-zero budget fit')

// Same pocket, fast soft dig that fits the budget, no clear column:
// pocket dig still wins (no overcorrection against death #120 path).
const soft = waterCaveDecision({ capped: true, ceilingDist: 1, oxygen: 8, hp: 20, digMs: 1800, clearColumnDist: null, clearColumnReachable: false, hasDoor: true, hasBlocks: true })
assert.strictEqual(soft.action, 'airPocketDig', 'feasible pocket dig still chosen')

// Continuous pricing: longer dig time monotonically lowers dig score,
// and lower oxygen no longer raises an infeasible dig above a swim.
const mk = digMs => waterCaveDecision({ capped: true, oxygen: 6, hp: 20, digMs, clearColumnDist: 3, clearColumnReachable: true, hasDoor: true, hasBlocks: true })
assert.ok(mk(2000).scores.airPocketDig > mk(20000).scores.airPocketDig, 'dig score falls with dig time')
assert.ok(mk(20000).scores.airPocketDig > mk(187500).scores.airPocketDig, 'dig score keeps falling')
const lowO2 = waterCaveDecision({ capped: true, oxygen: 2, hp: 20, digMs: 60000, clearColumnDist: 2, clearColumnReachable: true, hasDoor: true, hasBlocks: true })
assert.strictEqual(lowO2.action, 'clearColumn', 'low oxygen urgency cannot resurrect infeasible dig')

// Death #120 replay still digs: through-wall column, feasible dig.
const cave = waterCaveDecision({ capped: true, ceilingDist: 4, oxygen: 15, hp: 20, digMs: 3000, clearColumnDist: 15.6, clearColumnReachable: false, hasDoor: true, hasBlocks: true })
assert.strictEqual(cave.action, 'airPocketDig', 'death120 path preserved')
console.log('test-death126-water-pocket-dig-budget PASS')
