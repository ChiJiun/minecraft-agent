// SITUATION_BRIEF_V1 (2026-12-15): a short situation summary for the Muse
// planner, written beside state.json.
//
// state.json is a raw dump (inventory, every flag). The planner had to work
// out "what matters now" from it each time. This brief puts the judgment in
// front: the top facts, risks, opportunities, what changed since the last
// brief, and whether the last plan's prediction held (DEPS-style "describe,
// explain" feedback). Kept to ~15 lines so it fits in a prompt cheaply.
//
// Everything in here is derived from the bot's own sensors and memory. Chat
// text is never copied into it, so it cannot carry prompt injection.
'use strict'

function fmtPos (p) { const a = Array.isArray(p) ? p : p ? [p.x, p.y, p.z] : null; return a && a.every(v => Number.isFinite(+v)) ? a.map(v => Math.round(+v)).join(',') : '?' } // PLACES_MEMORY_V1 fix NaN
function safe (s, n = 60) { return String(s ?? '').replace(/[\r\n<>`]/g, ' ').slice(0, n) }

// input: {
//   now, self:{pos,hp,food,dimension,biome,timeOfDay,isNight,secondsToSpawn,inWater,oxygen},
//   threat (assessThreat result), world (worldModel.summary + nearestKnown results),
//   nearby:{food:[{species,dist}],resources:[{kind,dist}]}, hazardHere:{score,hits},
//   goals (scoreGoals result), currentGoal, experience:[{task,rate,n,advice}],
//   rules (rulebook.evaluate for current task), feasibility (check result),
//   lastPlan:{task,expect:{item:count}|null,at}, inventoryCounts:{item:count}, prev (previous brief.facts)
// }
function buildBrief (input = {}) {
  const now = input.now ?? Date.now()
  const s = input.self || {}
  const facts = []
  const risks = []
  const opps = []

  facts.push(`Position ${fmtPos(s.pos)}${s.dimension && s.dimension !== 'overworld' ? ` (${safe(s.dimension, 20)})` : ''}, hp ${s.hp ?? '?'}/20, food ${s.food ?? '?'}/20${s.biome ? `, ${safe(s.biome, 24)}` : ''}`)
  if (s.isNight) facts.push('It is night')
  else if (s.secondsToSpawn != null) facts.push(`Hostile spawning in about ${Math.round(s.secondsToSpawn)}s`)

  const t = input.threat
  if (t && t.level !== 'safe') {
    const top = (t.top || []).slice(0, 3).map(m => `${m.name}@${Math.round(m.d)}${m.reachable ? '' : '(unreachable)'}`).join(', ')
    risks.push(`threat ${t.level}: ${top}${t.secondsToDeath != null && t.secondsToDeath < 60 ? `, at current damage rate death in about ${Math.round(t.secondsToDeath)}s` : ''}`)
  }
  if (s.inWater && s.oxygen != null && s.oxygen < 15) risks.push(`In water, oxygen ${s.oxygen}/20`)
  const hz = input.hazardHere
  if (hz && hz.score >= 4) risks.push(`Known hazards nearby:  ${hz.hits.slice(0, 3).map(h => h.kind).join(', ')}`)
  const f = input.feasibility
  if (f && f.ok === false) risks.push(`Current task is poor value: ${f.reasons.map(r => r.code).join(', ')}, suggested ${f.alternative}`)
  const r = input.rules
  if (r && r.blocked) risks.push(`Rule ${r.blocked.id} blocks: ${safe(r.blocked.text, 70)}`)
  if (r && r.warnings && r.warnings.length) risks.push(`Rule warnings: ${r.warnings.slice(0, 2).map(w => w.id).join(', ')}`)

  const nb = input.nearby || {}
  for (const a of (nb.food || []).slice(0, 2)) opps.push(`Known ${a.species} about ${Math.round(a.dist)} blocks`)
  for (const x of (nb.resources || []).slice(0, 3)) opps.push(`Known ${x.kind} about ${Math.round(x.dist)} blocks`)

  const lines = []
  lines.push('# Situation brief (auto-generated, bot sensors only)')
  lines.push(...facts.map(x => `- ${x}`))
  if (risks.length) { lines.push('Risks:'); lines.push(...risks.map(x => `- ${x}`)) }
  if (opps.length) { lines.push('Opportunities:'); lines.push(...opps.map(x => `- ${x}`)) }

  const g = input.goals
  if (g && g.length) lines.push(`Goal ranking: ${g.slice(0, 4).map(x => `${x.goal}(${x.score})`).join(' > ')}${input.currentGoal ? `, currently doing ${input.currentGoal}` : ''}`)

  for (const e of (input.experience || []).slice(0, 2)) {
    if (e && e.n >= 3) lines.push(`Experience: in similar situations ${e.task} success rate ${Math.round(e.rate * 100)}% (${e.n} runs)${e.advice ? `, consider switching to ${e.advice}` : ''}`)
  }

  // Prediction check: did the last plan deliver what it said it would?
  const lp = input.lastPlan
  if (lp && lp.expect && input.inventoryCounts) {
    const miss = Object.entries(lp.expect).filter(([k, v]) => (input.inventoryCounts[k] || 0) < v)
    lines.push(miss.length
      ? `Last plan ${safe(lp.task, 30)} missed its expectation: short ${miss.map(([k, v]) => `${k} ${input.inventoryCounts[k] || 0}/${v}`).join(', ')}`
      : `Last plan ${safe(lp.task, 30)} met its expectation`)
  }

  // What changed since the previous brief.
  const prev = input.prev
  if (prev) {
    const ch = []
    if (prev.hp != null && s.hp != null && s.hp - prev.hp <= -4) ch.push(`hp dropped by ${prev.hp - s.hp}`)
    if (prev.threatLevel && t && prev.threatLevel !== t.level) ch.push(`threat ${prev.threatLevel}→${t.level}`)
    if (prev.isNight != null && prev.isNight !== !!s.isNight) ch.push(s.isNight ? 'night fell' : 'dawn broke')
    if (ch.length) lines.push(`Changes: ${ch.join(', ')}`)
  }

  const text = lines.slice(0, 18).join('\n') + '\n'
  return {
    text,
    at: now,
    facts: { hp: s.hp ?? null, threatLevel: t ? t.level : 'safe', isNight: !!s.isNight },
    risks: risks.length,
    opportunities: opps.length
  }
}

module.exports = { buildBrief }
