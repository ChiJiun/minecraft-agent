// CONTEXT_EXPERIENCE_V1 (2026-12-15): situation-aware experience memory.
//
// Before this, retrieveExperience(task) gave one success rate per task name,
// and experienceAdvice said "low success -> change strategy" without saying
// to what. collectFood sat near 0% for days because the bot retried the same
// approach in the same kind of situation.
//
// Ideas borrowed (clean-room, no code copied):
// - JARVIS-1: memory entries store the situation with the plan and outcome;
//   retrieval prefers entries from similar situations.
// - DEPS: Describe -> Explain: a failure is explained by its class, and the
//   next plan is chosen to address that explanation, not repeated.
// - Voyager curriculum: keep completed and failed task lists and avoid
//   proposing what just failed in the same context.
'use strict'

const FIELDS = ['phase', 'depth', 'hp', 'biome', 'dist', 'gear']
// Strategy alternatives per failure class (what to try next).
const NEXT = {
  missing_precondition: ['prerequisite', 'other_source'],
  transient_path_or_target_moved: ['other_target', 'other_region', 'waypoint_goto'],
  no_progress_timeout: ['other_region', 'smaller_step', 'other_source'],
  repeated_same_failure: ['other_source', 'other_region', 'defer'],
  capability_gap: ['decompose', 'defer'],
  unsafe_context: ['resume_after_safe'],
  policy_deferred: ['resume_after_safe']
}
// Concrete strategies for the food chain (others fall back to generic names).
const FOOD_SOURCES = ['hunt_known_herd', 'hunt_visible', 'fish', 'forage_crops', 'bread_chain', 'breed_pen', 'other_region']

function contextOf (s = {}) {
  const tod = s.timeOfDay ?? 6000
  const phase = s.isNight ? 'night' : tod >= 11000 ? 'dusk' : tod < 1000 ? 'dawn' : 'day'
  const depth = s.y == null ? 'surface' : s.y < 0 ? 'deep' : s.y < 55 || s.underground ? 'underground' : s.y > 90 ? 'high' : 'surface'
  const hp = s.hp == null ? 'mid' : s.hp <= 6 ? 'low' : s.hp <= 13 ? 'mid' : 'high'
  const b = String(s.biome || '')
  const biome = /ocean|river|beach|swamp/.test(b) ? 'water' : /desert|badlands/.test(b) ? 'dry' : /forest|taiga|jungle|grove/.test(b) ? 'forest' : /mountain|peak|slope|hill/.test(b) ? 'mountain' : /plain|meadow|savanna/.test(b) ? 'plains' : b ? 'other' : 'unknown'
  const dist = s.distance == null ? 'na' : s.distance <= 16 ? 'near' : s.distance <= 48 ? 'mid' : 'far'
  const gear = s.ironGear ? 'iron' : s.stoneGear ? 'stone' : 'none'
  return { phase, depth, hp, biome, dist, gear }
}
// Depth and hp decide most outcomes (a hunt at y=-20 with 5 hp is not the
// same task as one on the surface at full hp), so they count double.
const WEIGHT = { phase: 1, depth: 2, hp: 2, biome: 1, dist: 1, gear: 1 }
const WSUM = FIELDS.reduce((a, f) => a + WEIGHT[f], 0)
function similarity (a, b) { let n = 0; for (const f of FIELDS) if (a[f] === b[f]) n += WEIGHT[f]; return n / WSUM }

function createExperience (saved = null) {
  const m = { version: 'CONTEXT_EXPERIENCE_V1', entries: [] } // {task, ctx, strategy, ok, failureClass, at, seconds}
  if (saved && saved.version === 'CONTEXT_EXPERIENCE_V1') m.entries = saved.entries || []

  function record (task, ctx, { ok, failureClass = null, strategy = 'default', seconds = null, at = Date.now() } = {}) {
    m.entries.push({ task, ctx, strategy, ok: !!ok, failureClass: ok ? null : failureClass, at, seconds })
    if (m.entries.length > 400) m.entries.splice(0, m.entries.length - 400)
  }

  // Similar-situation stats for a task. weight = similarity^2 * recency.
  function stats (task, ctx, now = Date.now()) {
    const rel = m.entries.filter(e => e.task === task)
    let w = 0; let okW = 0; const byStrategy = {}; const byClass = {}
    for (const e of rel) {
      const sim = similarity(ctx, e.ctx || {}); if (sim < 0.5) continue
      const rec = Math.pow(0.5, (now - e.at) / (6 * 3600 * 1000))
      const wt = sim * sim * (0.3 + 0.7 * rec)
      w += wt; if (e.ok) okW += wt
      const st = byStrategy[e.strategy] = byStrategy[e.strategy] || { w: 0, ok: 0, n: 0 }
      st.w += wt; st.n++; if (e.ok) st.ok += wt
      if (!e.ok && e.failureClass) byClass[e.failureClass] = (byClass[e.failureClass] || 0) + wt
    }
    const strategies = Object.entries(byStrategy).map(([s, v]) => ({ strategy: s, rate: v.w ? +(v.ok / v.w).toFixed(2) : null, n: v.n })).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1))
    const topClass = Object.entries(byClass).sort((a, b) => b[1] - a[1])[0]?.[0] || null
    return { samples: rel.length, weight: +w.toFixed(2), successRate: w ? +(okW / w).toFixed(2) : null, strategies, topFailureClass: topClass }
  }

  // Pick a strategy: best observed in similar situations if it works,
  // else the next untried option for the dominant failure class.
  function advise (task, ctx, options = null, now = Date.now()) {
    const s = stats(task, ctx, now)
    const opts = options || (task === 'collectFood' || task === 'huntFood' ? FOOD_SOURCES : null)
    // last two attempts in similar context with same strategy and both failed -> must change
    const recent = m.entries.filter(e => e.task === task && similarity(ctx, e.ctx || {}) >= 0.67).slice(-2)
    const stuck = recent.length === 2 && recent.every(e => !e.ok) && recent[0].strategy === recent[1].strategy ? recent[1].strategy : null
    let pick = null; let why = ''
    const good = s.strategies.find(x => x.rate != null && x.rate >= 0.5 && x.n >= 2 && x.strategy !== stuck && (!opts || opts.includes(x.strategy)))
    if (good) { pick = good.strategy; why = `相似情境成功率 ${good.rate}` }
    if (!pick && opts) {
      const tried = new Set(s.strategies.filter(x => x.rate === 0 && x.n >= 2).map(x => x.strategy))
      if (stuck) tried.add(stuck)
      pick = opts.find(o => !tried.has(o)) || opts[0]
      why = stuck ? `同情境「${stuck}」連敗兩次，換下一個` : tried.size ? '避開相似情境已失敗的做法' : '沒有相似經驗，照預設順序'
    }
    const next = s.topFailureClass ? (NEXT[s.topFailureClass] || []) : []
    return { task, context: ctx, successRate: s.successRate, samples: s.samples, strategy: pick, why, mustChange: !!stuck, stuckStrategy: stuck, dominantFailure: s.topFailureClass, nextKinds: next }
  }

  return { record, stats, advise, toJSON: () => m }
}

module.exports = { createExperience, contextOf, similarity, NEXT, FOOD_SOURCES }
