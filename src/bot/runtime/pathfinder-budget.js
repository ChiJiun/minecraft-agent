// ASTAR_BUDGET_V1: cap synchronous A* time per 50 ms window.
//
// mineflayer-pathfinder computes A* inside physicsTick, bounded per call by
// tickTimeout. When the loop is already late, mineflayer runs up to 4
// catch-up physics ticks back to back, so A* can take 4 x tickTimeout of
// every 50 ms and keep the loop late (lag spiral). This wrapper keeps the
// total per window under budgetMs; once spent, each further call still gets
// a small minimum slice (so a synchronous getPathTo() still makes progress)
// and returns 'partial' like a normal tick timeout. Searches are not
// cancelled; they spread over more ticks.
'use strict'
const { performance } = require('perf_hooks')
const stats = { calls: 0, throttled: 0, maxCallMs: 0, windowMaxMs: 0 }
function installAStarBudget (AStar, { windowMs = 50, budgetMs = 12, minSliceMs = 2 } = {}) {
  if (!AStar || !AStar.prototype || AStar.prototype.__budgeted) return false
  const orig = AStar.prototype.compute
  let winStart = 0; let used = 0
  AStar.prototype.compute = function computeBudgeted () {
    const t = performance.now()
    if (t - winStart >= windowMs) { winStart = t; used = 0 }
    const own = this.tickTimeout
    const allowed = Math.max(minSliceMs, Math.min(own, budgetMs - used))
    if (allowed < own) stats.throttled++
    this.tickTimeout = allowed
    try { return orig.call(this) } finally {
      this.tickTimeout = own
      const d = performance.now() - t; used += d; stats.calls++
      if (d > stats.maxCallMs) stats.maxCallMs = d
      if (used > stats.windowMaxMs) stats.windowMaxMs = used
    }
  }
  AStar.prototype.__budgeted = true
  return true
}
// Search radius / think time scaled to how far the goal is.
function goalDistance (goal, from) {
  let g = goal; for (let i = 0; i < 3 && g && g.goal && g.x === undefined; i++) g = g.goal // GoalInvert etc.
  if (!g || !from) return null
  if (g.entity && g.entity.position) return from.distanceTo(g.entity.position)
  if (typeof g.x === 'number' && typeof g.z === 'number') { const dy = typeof g.y === 'number' ? g.y - from.y : 0; return Math.hypot(g.x - from.x, dy, g.z - from.z) }
  return null
}
function searchLimitsFor (goal, from, { minRadius = 32, maxRadius = 96, slack = 24 } = {}) {
  const d = goalDistance(goal, from)
  if (d == null) return { searchRadius: maxRadius, thinkTimeout: 2000 }
  const searchRadius = Math.max(minRadius, Math.min(maxRadius, Math.ceil(d + slack)))
  const thinkTimeout = d <= 16 ? 800 : d <= 48 ? 1500 : 2000
  return { searchRadius, thinkTimeout }
}
module.exports = { installAStarBudget, searchLimitsFor, goalDistance, astarStats: stats }
