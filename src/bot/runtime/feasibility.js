// FEASIBILITY_V1 (2026-12-15): "can I finish this before X?" check.
//
// Before this, tasks started without comparing their length to the time
// left before dark, the oxygen left, or how long hp lasts: low-hp hill climb
// (#6), slow digging under water (#67), dusk trips that ended outside,
// long-distance food walks that timed out.
//
// Idea borrowed (clean-room): DEPS "horizon-predictive selector" ranks
// candidate goals by predicted steps to finish from the current state, so the
// agent takes the nearest reachable goal first. Here the prediction is the
// learned median duration plus travel time from spatial memory.
'use strict'

// Prior durations (seconds) and hunger cost (food points) when no samples.
const PRIOR = {
  gatherWood: { s: 60, hunger: 1 }, mineStone: { s: 50, hunger: 1 }, craftChain: { s: 20, hunger: 0 },
  huntFood: { s: 70, hunger: 1.5 }, collectFood: { s: 120, hunger: 2 }, cookFood: { s: 45, hunger: 0.3 },
  explore: { s: 60, hunger: 1.5 }, staircaseMine: { s: 240, hunger: 3, underground: true }, mineIron: { s: 200, hunger: 3, underground: true },
  mineCoal: { s: 120, hunger: 2, underground: true }, smeltIron: { s: 90, hunger: 0.3 }, craftIronGear: { s: 20, hunger: 0 },
  starterBase: { s: 180, hunger: 2 }, farmStart: { s: 150, hunger: 2 }, animalPen: { s: 180, hunger: 2 }, treehouse: { s: 240, hunger: 3 },
  chestStore: { s: 30, hunger: 0.2 }, getWoolBed: { s: 90, hunger: 1.5 }, sealShelter: { s: 8, hunger: 0 }, digIn: { s: 6, hunger: 0 },
  escapeWater: { s: 15, hunger: 0.2 }, sleep: { s: 10, hunger: 0 }, fishFood: { s: 150, hunger: 1 }, organizeInventory: { s: 15, hunger: 0 }
}
const WALK_SPEED = 3.5 // blocks/s including path overhead
const SURVIVAL_TASKS = new Set(['eat', 'escapeWater', 'sealShelter', 'digIn', 'nightShelter', 'sleep', 'fleeOrFight', 'retreat', 'returnBed'])

function createFeasibility (saved = null) {
  const m = { version: 'FEASIBILITY_V1', samples: {} } // task -> [seconds...]
  if (saved && saved.version === 'FEASIBILITY_V1') m.samples = saved.samples || {}

  function recordDuration (task, seconds, ok = true) {
    if (!ok || !(seconds > 0) || seconds > 3600) return
    const arr = m.samples[task] = m.samples[task] || []
    arr.push(Math.round(seconds)); if (arr.length > 25) arr.shift()
  }
  function median (task) {
    const a = (m.samples[task] || []).slice().sort((x, y) => x - y)
    if (a.length < 3) return null
    return a[Math.floor(a.length / 2)]
  }
  // ctx.distance: blocks to target (one way) if known
  function estimate (task, ctx = {}) {
    const prior = PRIOR[task] || { s: 60, hunger: 1 }
    const work = median(task) ?? prior.s
    const travel = ctx.distance ? (ctx.distance / WALK_SPEED) * (ctx.roundTrip ? 2 : 1) : 0
    const seconds = Math.round(work + travel)
    return { seconds, workS: work, travelS: Math.round(travel), hunger: prior.hunger + travel / 120, learned: median(task) != null, underground: !!prior.underground }
  }

  // ctx: { secondsToSpawn, isNight, sheltered, hp, food, oxygen (0..20), inWater, secondsToDeath, distance, needsSurface, nightCapable }
  function check (task, ctx = {}) {
    if (SURVIVAL_TASKS.has(task)) return { ok: true, task, reasons: [], estimate: estimate(task, ctx) }
    const est = estimate(task, ctx)
    const reasons = []
    const outdoor = !est.underground || ctx.distance > 0
    if (ctx.secondsToSpawn != null && outdoor && !ctx.nightCapable && !ctx.isNight) {
      const need = est.seconds + (ctx.distance ? ctx.distance / WALK_SPEED : 0) + 20 // return + seal margin
      if (need > ctx.secondsToSpawn) reasons.push({ code: 'dusk', detail: `needs ${Math.round(need)}s, dark in ${Math.round(ctx.secondsToSpawn)}s` })
    }
    if (ctx.inWater && (ctx.oxygen ?? 20) < 20 && est.seconds > ((ctx.oxygen ?? 20) / 20) * 15) reasons.push({ code: 'oxygen', detail: `oxygen ${ctx.oxygen}` })
    if (ctx.secondsToDeath != null && ctx.secondsToDeath < est.seconds) reasons.push({ code: 'hp_budget', detail: `hp lasts ${ctx.secondsToDeath}s` })
    if ((ctx.hp ?? 20) <= 8 && (ctx.distance || 0) > 24) reasons.push({ code: 'low_hp_far', detail: `hp ${ctx.hp} target ${ctx.distance} blocks` })
    if ((ctx.food ?? 20) - est.hunger <= 3 && !['huntFood', 'collectFood', 'cookFood', 'fishFood', 'eat'].includes(task)) reasons.push({ code: 'hunger', detail: `food ${ctx.food} cost ${est.hunger.toFixed(1)}` })
    const ok = reasons.length === 0
    const alternative = ok ? null : reasons.some(r => r.code === 'hp_budget' || r.code === 'oxygen') ? 'survive_first'
      : reasons.some(r => r.code === 'hunger') ? 'food_first'
        : reasons.some(r => r.code === 'dusk' || r.code === 'low_hp_far') ? 'nearer_target_or_shelter' : 'defer'
    return { ok, task, reasons, alternative, estimate: est }
  }

  // DEPS-style horizon selection among candidate {task, distance, value}.
  // Lower predicted seconds per value wins; infeasible candidates go last.
  function rankCandidates (cands = [], ctx = {}) {
    return cands.map(c => {
      const f = check(c.task, { ...ctx, distance: c.distance })
      const value = Math.max(0.1, c.value ?? 1)
      return { ...c, feasible: f.ok, reasons: f.reasons.map(r => r.code), seconds: f.estimate.seconds, cost: +(f.estimate.seconds / value).toFixed(1) }
    }).sort((a, b) => (a.feasible === b.feasible ? a.cost - b.cost : a.feasible ? -1 : 1))
  }

  return { recordDuration, estimate, check, rankCandidates, median, toJSON: () => m }
}

module.exports = { createFeasibility, PRIOR, WALK_SPEED, SURVIVAL_TASKS }
