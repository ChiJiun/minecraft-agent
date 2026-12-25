// AUDIT2255 (2026-12-16 audit-2255): two P1s.
// 1) mainLoop calls fleeOrFight/escapeEnclosed every iteration as
//    checks; their false is a decision (sealed/watch/no hostile, not
//    enclosed/dusk hold), but runSurvival returned plain false to
//    ActionManager, recording a circuit failure per iteration:
//    fleeOrFight 477->635 failures in ~10min with only 3 skill runs.
// 2) Cooked food sat in cliff-top chests (-114,120,825 x3, -90,88,822
//    x1) while the bot starved at y71 food3->2. Chest selection priced
//    Euclidean distance only (dy+49 cliff always won, goto No path,
//    no failure memory), and dig-path segment/detour waypoints used
//    the goal's y, putting them ~49 blocks in the air.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')

// 1) No-action deferral at the dispatch boundary, boolean kept inside.
assert.ok(botSrc.includes('AUDIT2255_SURVIVAL_NOACTION_DEFER_V1'), 'marker present')
assert.ok(botSrc.includes("SURVIVAL_NO_ACTION_DEFER = new Set(['fleeOrFight', 'escapeEnclosed', 'nightRoutine'"), 'no-action set (extended AUDIT2325)')
assert.ok(botSrc.includes("(SURVIVAL_NO_ACTION_DEFER.has(name) || takePolicyDefer(name)) ? { status: 'policy_deferred' } : out"), 'false translated to policy_deferred for ActionManager')
assert.ok(botSrc.includes('return ran ? out : false'), 'internal caller still sees boolean')
// mainLoop flee gate on the same facts fleeOrFight acts on.
assert.ok(botSrc.includes("const _fh = nearestHostile(24)") && botSrc.includes("(_fh || Date.now() - (globalThis.__lastDamageAt || 0) < 12000) && !_fleeCool.skip"), 'mainLoop flee gated on hostile/recent damage + AUDIT1525 no-action cooling')

// 2a) Waypoint height interpolates instead of goal height.
assert.ok(botSrc.includes('AUDIT2255_CLIFF_WAYPOINT_Y_V1'), 'waypoint marker')
assert.ok(botSrc.includes('p.y + ((goal.y ?? p.y) - p.y) * f'), 'segment waypoint y interpolated')
assert.ok(!botSrc.includes('goal.y ?? p.y, p.z + (goal.z - p.z) * f'), 'old airborne waypoint gone')

// 2b) Chest selection prices climb + unreachable memory; trek failure
// records unreachable. Replay the pricing shape: y120 chest cooked3
// dist102 dy49 vs y88 chest cooked1 dist76 dy17, both from y71.
assert.ok(botSrc.includes('AUDIT2255_CLIFF_FOOD_CHEST_V1'), 'chest marker')
assert.ok(botSrc.includes('const climbCost = dy > 0 ? dy * 1.5 : -dy * 0.5'), 'climb priced as travel cost')
assert.ok(botSrc.includes('const effDist = dist + climbCost + (unreachable ? 160 : 0)'), 'unreachable discounted')
assert.ok(botSrc.includes("recordPlaceMemory('unreachable', 'chest', pos)"), 'failed trek records unreachable')
const eff = (dist, dy, unreach) => dist + (dy > 0 ? dy * 1.5 : -dy * 0.5) + (unreach ? 160 : 0)
assert.ok(eff(102, 49, false) > eff(76, 17, false) + 40, 'cliff chest effective distance far larger')
assert.ok(eff(76, 17, true) > eff(102, 49, false), 'unreachable mark flips selection to the other chest')
console.log('test-audit2255-survival-noaction-cliff-chest PASS')
