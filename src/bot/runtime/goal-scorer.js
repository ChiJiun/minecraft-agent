// GOAL_SCORE_V1 (2026-12-15): utility scoring for the non-survival middle of
// mainLoop (food / storage / iron / coal / starter base / bed).
//
// Before this the order was fixed by the if-chain: food core, then storage,
// then iron, then coal, then base, then bed, with ~70 globalThis cooldowns
// deciding when a branch was skipped. A branch on cooldown dropped the bot
// into the next one whether or not that made sense, and every death added
// another clause.
//
// Survival (water, combat, night shelter, low hp) is NOT scored here: the
// survival state machine and arbiter keep that. This only orders the
// productive goals, with hysteresis so the bot does not flip between them.
//
// Score = urgency * value / (1 + seconds/180) * feasibility factor.
'use strict'

const GOALS = ['food', 'bed', 'storage', 'coal', 'iron', 'base']

function clamp (x, lo = 0, hi = 1) { return Math.max(lo, Math.min(hi, x)) }

// ctx: {
//   now, hp, food, edible, foodReserve:{carryCooked, chestCooked, secure, deficitScore},
//   openingComplete, hasBed, wool, hasChest, starterBaseDone, baseBuildOk,
//   ironGearDone, ironReady, ironIngots, rawIron, hasFurnace, torches, hasStonePick, hasStoneSword,
//   needsStorage, chestFeasible, freeSlots, secondsToSpawn,
//   knownFoodDist, knownSheepDist, cooldowns:{goal:untilMs}, feasible:{goal:{ok,seconds}},
//   expRate:{goal:0..1|null}
// }
function scoreGoals (ctx = {}) {
  const now = ctx.now ?? Date.now()
  const r = ctx.foodReserve || { carryCooked: 0, chestCooked: 0, secure: false }
  const cd = ctx.cooldowns || {}
  const out = []
  const add = (goal, urgency, value, seconds, why) => {
    const f = (ctx.feasible || {})[goal]
    let factor = 1
    if (f && f.ok === false) factor = 0.15
    if ((cd[goal] || 0) > now) factor *= 0.05
    const exp = (ctx.expRate || {})[goal]
    if (exp != null) factor *= 0.6 + 0.6 * exp // 0.6..1.2 by similar-situation success
    const sec = (f && f.seconds) || seconds
    const score = clamp(urgency) * value / (1 + sec / 180) * factor
    out.push({ goal, score: +score.toFixed(3), urgency: +clamp(urgency).toFixed(2), value, seconds: sec, factor: +factor.toFixed(2), why })
  }

  // Food: carried cooked target 4 during opening, then 8 + chest 16.
  const carryTarget = ctx.openingComplete ? 8 : 4
  const foodGap = clamp((carryTarget - r.carryCooked) / carryTarget)
  const hungerU = clamp((18 - (ctx.food ?? 20)) / 12)
  let foodU = Math.max(foodGap * 0.8, hungerU, (ctx.edible || 0) === 0 ? 0.9 : 0)
  if (r.secure) foodU = Math.min(foodU, 0.15)
  const foodSec = ctx.knownFoodDist != null ? 60 + ctx.knownFoodDist / 3.5 : 150
  add('food', foodU, 10, foodSec, `熟食 ${r.carryCooked}/${carryTarget}${ctx.knownFoodDist != null ? `，已知動物 ${Math.round(ctx.knownFoodDist)} 格` : ''}`)

  // Bed: big value once nights are coming and none yet.
  if (!ctx.hasBed) {
    const nightSoon = ctx.secondsToSpawn != null ? clamp(1 - ctx.secondsToSpawn / 600) : 0.3
    const woolReady = (ctx.wool || 0) >= 3
    add('bed', Math.max(0.45, nightSoon) * (woolReady ? 1.2 : 1), 8, woolReady ? 15 : (ctx.knownSheepDist != null ? 60 + ctx.knownSheepDist / 3.5 : 160), woolReady ? '羊毛夠，直接做床' : '還沒有床')
  }

  // Storage: only when actually needed and doable.
  if (ctx.needsStorage && ctx.chestFeasible) add('storage', clamp((6 - (ctx.freeSlots ?? 10)) / 6 + 0.3), 4, 30, `背包剩 ${ctx.freeSlots} 格`)

  // Coal/torches before iron.
  if (!ctx.ironGearDone && ctx.hasStonePick && ctx.hasStoneSword && (ctx.torches ?? 0) < 4) add('coal', 0.6, 5, 120, `火把 ${ctx.torches ?? 0}`)

  // Iron: shield first; ingots in hand are nearly free progress.
  if (!ctx.ironGearDone) {
    let u = ctx.ironReady ? 0.7 : 0.25
    let sec = 220
    if ((ctx.ironIngots || 0) >= 1) { u = 0.9; sec = 20 } else if ((ctx.rawIron || 0) >= 1 && ctx.hasFurnace) { u = 0.8; sec = 90 }
    if (!r.secure && !(ctx.ironIngots || ctx.rawIron)) u *= 0.6 // expedition without food is risky
    add('iron', u, 9, sec, `鐵錠 ${ctx.ironIngots || 0}，生鐵 ${ctx.rawIron || 0}`)
  }

  // Starter base: high once stone tools exist, but needs a safe build window.
  if (!ctx.starterBaseDone && ctx.baseBuildOk) add('base', ctx.hasBed ? 0.55 : 0.45, 7, 180, '開局小基地未完成')

  out.sort((a, b) => b.score - a.score)
  return out
}

// Hysteresis: keep the current goal unless the best is clearly better, the
// current one is on cooldown/infeasible, or it has run its minimum dwell.
function chooseGoal (ranked, current = null, opts = {}) {
  const now = opts.now ?? Date.now()
  const best = ranked[0] || null
  if (!best || best.score <= 0.01) return { goal: null, reason: 'nothing_scored', ranked }
  if (current && current.goal) {
    const cur = ranked.find(g => g.goal === current.goal)
    const dwellOk = now - (current.since || 0) < (opts.minDwellMs ?? 45000)
    if (cur && cur.factor >= 0.5 && cur.score > 0 && (cur.score >= best.score * (opts.keepRatio ?? 0.8) || dwellOk) && cur.goal !== best.goal) {
      return { goal: cur.goal, reason: dwellOk ? 'min_dwell' : 'hysteresis', kept: true, best: best.goal, ranked }
    }
  }
  return { goal: best.goal, reason: 'best_score', kept: false, ranked }
}

module.exports = { scoreGoals, chooseGoal, GOALS }
