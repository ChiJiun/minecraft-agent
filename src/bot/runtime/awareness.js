// AWARENESS_V1 (2026-12-15): one facade that owns the game-awareness modules
// so the wiring in bot.js stays small.
//
//   world-model     spatial memory (herds, resources, hazards, deaths, unreachable)
//   threat-model    whole-scene threat and time budget
//   feasibility     "can I finish this before dark / out of air / out of hp"
//   rulebook        executable rules from rules.json + knowledge.json
//   experience      situation-keyed outcomes and strategy rotation
//   goal-scorer     ordering of the productive mid-game goals
//   situation-brief short summary for the Muse planner
//
// Persistence: its own file (awareness.json beside memory.json, runtime only,
// git-ignored), written at most every 30 s, so memory.json does not grow.
// Kill switch: MUSE_AWARENESS=0 makes every call a no-op that allows all.
'use strict'

const fs = require('fs')
const { createWorldModel, probeTerrain } = require('./world-model')
const { assessThreat, canAfford } = require('./threat-model')
const { createFeasibility } = require('./feasibility')
const { createRulebook } = require('./rulebook')
const { createExperience, contextOf } = require('./experience')
const { scoreGoals, chooseGoal } = require('./goal-scorer')
const { buildBrief } = require('./situation-brief')

const FOOD_ANIMALS = ['cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom', 'goat']

function createAwareness ({ file = null, writeAtomic = null, log = () => {}, env = process.env, now = () => Date.now() } = {}) {
  const enabled = env.MUSE_AWARENESS !== '0'
  const blockMode = env.MUSE_AWARENESS_BLOCK === '0' ? 'warn' : 'block'
  const goalMode = ['on', 'off', 'shadow'].includes(env.MUSE_GOAL_SCORER) ? env.MUSE_GOAL_SCORER : 'on' // SITUATION_V1 目標評分shadow轉正式
  let saved = {}
  if (file) { try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { saved = {} } }
  const world = createWorldModel(saved.world)
  const feas = createFeasibility(saved.feasibility)
  const rules = createRulebook(saved.rules)
  const exp = createExperience(saved.experience)
  const hpSamples = []
  let lastThreat = null
  let lastProbeAt = 0; let lastProbePos = null
  let lastSaveAt = 0; let dirty = false
  let lastBrief = null; let lastPlan = null
  let goalCur = null; let lastGoalPick = null
  const blockLogAt = {}

  function persist (force = false) {
    if (!file || !writeAtomic || !dirty) return
    if (!force && now() - lastSaveAt < 30000) return
    lastSaveAt = now(); dirty = false
    try { writeAtomic(file, () => JSON.stringify({ version: 'AWARENESS_V1', savedAt: new Date(now()).toISOString(), world: world.toJSON(), feasibility: feas.toJSON(), rules: rules.toJSON(), experience: exp.toJSON() })) } catch (e) { log('[意識] 存檔失敗', e.message) }
  }

  // HP samples for the damage trend (health event).
  function onHealth (hp) {
    if (!enabled) return
    const t = now(); hpSamples.push({ t, hp })
    while (hpSamples.length && t - hpSamples[0].t > 20000) hpSamples.shift()
  }

  // Called from the state snapshot (every >= 4 s).
  // s: { pos:[x,y,z], self:{hp,armor,shield,weapon,inWater,enclosed,oxygen},
  //      entities:[{name,pos:[x,y,z],hostile,los,pathable}], blocks:{name:[[x,y,z]]}, blockAt:(x,y,z)=>block|null }
  function tick (s) {
    if (!enabled || !s || !s.pos) return null
    const t = now()
    const hazards = []
    const moved = !lastProbePos || Math.hypot(s.pos[0] - lastProbePos[0], s.pos[2] - lastProbePos[2]) > 6
    if (s.blockAt && (moved || t - lastProbeAt > 30000)) {
      lastProbeAt = t; lastProbePos = s.pos
      try { hazards.push(...probeTerrain(s.blockAt, s.pos)) } catch {}
    }
    world.observe({ now: t, pos: s.pos, entities: s.entities || [], blocks: s.blocks || {}, hazards })
    const hostiles = (s.entities || []).filter(e => e.hostile && e.pos && Math.hypot(e.pos[0] - s.pos[0], e.pos[1] - s.pos[1], e.pos[2] - s.pos[2]) <= 24)
    lastThreat = assessThreat({ self: { pos: s.pos, ...(s.self || {}) }, hostiles, hpSamples, now: t })
    dirty = true; persist()
    return lastThreat
  }

  function threat () { return lastThreat }
  function hazardAt (pos, radius = 12) { return enabled ? world.hazardAt(pos, now(), radius) : { score: 0, hits: [] } }
  function knownFood (pos, maxDist = 96) { return enabled ? world.nearestKnown(FOOD_ANIMALS, pos, now(), { maxDist, limit: 3, maxHazard: 12 }) : [] }
  function nearestKnown (what, pos, opts = {}) { return enabled ? world.nearestKnown(what, pos, now(), opts) : [] }
  function directionScores (pos, opts = {}) { return enabled ? world.directionScores(pos, now(), { threatVec: lastThreat ? lastThreat.threatVec : null, ...opts }) : [] }
  function exploreTarget (pos, opts = {}) { return enabled ? world.exploreTarget(pos, now(), opts) : null }
  function recordDeath (pos, cause) { if (!enabled || !pos) return; world.recordDeath(pos, cause, now()); dirty = true; persist(true) }
  function recordUnreachable (pos, what) { if (!enabled || !pos) return; world.recordUnreachable(pos, what, now()); dirty = true }
  function isUnreachable (pos) { return enabled && world.isUnreachable(pos, now()) }
  function addHazard (kind, pos, note) { if (!enabled || !pos) return; world.addHazard(kind, pos, now(), note); dirty = true }
  function affords (seconds) { return enabled ? canAfford(lastThreat, seconds) : { ok: true, why: 'disabled' } }

  // Before a skill starts. ctx: rule facts (see rulebook.js) + feasibility
  // facts + {pos, state for contextOf}. Returns {allow, rule, feasibility, advice}.
  function preCheck (task, ctx = {}) {
    if (!enabled) return { allow: true }
    const t = now()
    const hz = ctx.pos ? world.hazardAt(ctx.pos, t, 12) : { score: 0, hits: [] }
    const food = ctx.pos ? knownFood(ctx.pos) : []
    const f = feas.check(task, { ...ctx, secondsToDeath: lastThreat ? lastThreat.secondsToDeath : null })
    const full = {
      ...ctx, now: t,
      threatLevel: lastThreat ? lastThreat.level : 'safe', rangedWithLos: lastThreat ? lastThreat.rangedWithLos : 0,
      hazardHere: hz.score, waterColumnNear: hz.hits.some(h => h.kind === 'water_column'), nearLava: ctx.nearLava || hz.hits.some(h => h.kind === 'lava'),
      knownFoodDist: food.length ? food[0].dist : null,
      feasible: f.ok, feasibleAlt: f.alternative, feasibleReasons: f.reasons.map(r => r.code)
    }
    const r = rules.evaluate(task, full)
    const sctx = contextOf(ctx.state || {})
    const advice = exp.advise(task, sctx, null, t)
    const allow = !(r.blocked && blockMode === 'block')
    if (r.blocked && t - (blockLogAt[task + r.blocked.id] || 0) > 30000) {
      blockLogAt[task + r.blocked.id] = t
      log('[意識規則]', blockMode === 'block' ? '擋下' : '提醒', task, r.blocked.id, r.blocked.text, '改做:', r.blocked.instead || '保命/延後')
    }
    if (r.warnings.length && t - (blockLogAt[task + 'warn'] || 0) > 60000) { blockLogAt[task + 'warn'] = t; log('[意識規則] 提醒', task, r.warnings.map(w => w.id).join(',')) }
    if (advice.mustChange) log('[情境經驗]', task, advice.why, '建議:', advice.strategy)
    return { allow, rule: r.blocked, warnings: r.warnings.map(w => w.id), feasibility: f, advice, context: sctx, knownFood: food.slice(0, 2), hazard: hz }
  }

  // After a skill ends.
  function postRecord (task, pre, { ok, failureClass = null, seconds = null, strategy = null } = {}) {
    if (!enabled) return
    const sctx = (pre && pre.context) || contextOf({})
    exp.record(task, sctx, { ok, failureClass, strategy: strategy || (pre && pre.advice && pre.advice.strategy) || 'default', seconds, at: now() })
    if (seconds != null) feas.recordDuration(task, seconds, ok)
    if (pre && pre.warnings && pre.warnings.length && failureClass !== 'policy_deferred') rules.feedback(pre.warnings, ok)
    dirty = true; persist()
  }

  // Mid-game goal ordering. Returns the pick; in 'shadow' mode the caller
  // only logs it, in 'on' mode the caller lets that branch go first.
  function pickGoal (ctx = {}) {
    if (!enabled || goalMode === 'off') return null
    const ranked = scoreGoals({ now: now(), ...ctx })
    const pick = chooseGoal(ranked, goalCur, { now: now() })
    if (pick.goal && (!goalCur || goalCur.goal !== pick.goal)) { goalCur = { goal: pick.goal, since: now() }; log('[目標評分]', goalMode, '首選', pick.goal, ranked.slice(0, 4).map(g => g.goal + ':' + g.score).join(' ')) }
    lastGoalPick = { mode: goalMode, goal: pick.goal, reason: pick.reason, ranked: ranked.slice(0, 6) }
    return lastGoalPick
  }

  function setPlan (task, expect) { lastPlan = { task, expect: expect || null, at: now() } }

  // Snapshot field + brief text for the planner.
  function snapshot (self = {}, extra = {}) {
    if (!enabled) return { version: 'AWARENESS_V1', enabled: false }
    const pos = self.pos
    const sum = pos ? world.summary(pos, now()) : null
    const brief = buildBrief({
      now: now(), self, threat: lastThreat,
      nearby: { food: (sum ? sum.knownFood : []).map(f => ({ species: f.what, dist: f.dist })), resources: Object.entries(sum ? sum.nearby : {}).filter(([k]) => !FOOD_ANIMALS.some(a => k.startsWith(a))).slice(0, 4).map(([k, d]) => ({ kind: k.replace('_nearby', ''), dist: d })) },
      hazardHere: sum ? sum.hazardHere : null, goals: lastGoalPick ? lastGoalPick.ranked : null, currentGoal: extra.currentGoal || null,
      experience: extra.experience || [], rules: extra.rules || null, feasibility: extra.feasibility || null,
      lastPlan, inventoryCounts: extra.inventoryCounts || null, prev: lastBrief ? lastBrief.facts : null
    })
    lastBrief = brief
    return {
      version: 'AWARENESS_V1', enabled: true, blockMode, goalMode,
      threat: lastThreat ? { level: lastThreat.level, total: lastThreat.total, secondsToDeath: lastThreat.secondsToDeath, dps: lastThreat.dps, threatVec: lastThreat.threatVec, top: lastThreat.top.slice(0, 3), rangedWithLos: lastThreat.rangedWithLos } : null,
      world: sum, goal: lastGoalPick, rules: rules.report().slice(0, 8), brief: brief.text
    }
  }

  return { enabled, blockMode, goalMode, onHealth, tick, threat, hazardAt, knownFood, nearestKnown, directionScores, exploreTarget, recordDeath, recordUnreachable, isUnreachable, addHazard, affords, preCheck, postRecord, pickGoal, setPlan, snapshot, persist, _parts: { world, feas, rules, exp } }
}

module.exports = { createAwareness, FOOD_ANIMALS }
