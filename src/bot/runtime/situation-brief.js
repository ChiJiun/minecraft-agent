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

  facts.push(`位置 ${fmtPos(s.pos)}${s.dimension && s.dimension !== 'overworld' ? ` (${safe(s.dimension, 20)})` : ''}，血 ${s.hp ?? '?'}/20，飽食 ${s.food ?? '?'}/20${s.biome ? `，${safe(s.biome, 24)}` : ''}`)
  if (s.isNight) facts.push('現在是夜晚')
  else if (s.secondsToSpawn != null) facts.push(`離怪物生成約 ${Math.round(s.secondsToSpawn)} 秒`)

  const t = input.threat
  if (t && t.level !== 'safe') {
    const top = (t.top || []).slice(0, 3).map(m => `${m.name}@${Math.round(m.d)}${m.reachable ? '' : '(到不了)'}`).join(', ')
    risks.push(`威脅 ${t.level}：${top}${t.secondsToDeath != null && t.secondsToDeath < 60 ? `，照目前掉血約 ${Math.round(t.secondsToDeath)} 秒會死` : ''}`)
  }
  if (s.inWater && s.oxygen != null && s.oxygen < 15) risks.push(`在水裡，氧氣 ${s.oxygen}/20`)
  const hz = input.hazardHere
  if (hz && hz.score >= 4) risks.push(`附近有已知危險：${hz.hits.slice(0, 3).map(h => h.kind).join(', ')}`)
  const f = input.feasibility
  if (f && f.ok === false) risks.push(`目前任務不划算：${f.reasons.map(r => r.code).join(', ')}，建議 ${f.alternative}`)
  const r = input.rules
  if (r && r.blocked) risks.push(`規則 ${r.blocked.id} 擋下：${safe(r.blocked.text, 70)}`)
  if (r && r.warnings && r.warnings.length) risks.push(`規則提醒：${r.warnings.slice(0, 2).map(w => w.id).join(', ')}`)

  const nb = input.nearby || {}
  for (const a of (nb.food || []).slice(0, 2)) opps.push(`已知 ${a.species} 約 ${Math.round(a.dist)} 格`)
  for (const x of (nb.resources || []).slice(0, 3)) opps.push(`已知 ${x.kind} 約 ${Math.round(x.dist)} 格`)

  const lines = []
  lines.push('# 局勢簡報 (自動產生，只含 bot 自己的感測)')
  lines.push(...facts.map(x => `- ${x}`))
  if (risks.length) { lines.push('風險:'); lines.push(...risks.map(x => `- ${x}`)) }
  if (opps.length) { lines.push('機會:'); lines.push(...opps.map(x => `- ${x}`)) }

  const g = input.goals
  if (g && g.length) lines.push(`目標排序: ${g.slice(0, 4).map(x => `${x.goal}(${x.score})`).join(' > ')}${input.currentGoal ? `，正在做 ${input.currentGoal}` : ''}`)

  for (const e of (input.experience || []).slice(0, 2)) {
    if (e && e.n >= 3) lines.push(`經驗: 類似情況下 ${e.task} 成功率 ${Math.round(e.rate * 100)}% (${e.n} 次)${e.advice ? `，建議改用 ${e.advice}` : ''}`)
  }

  // Prediction check: did the last plan deliver what it said it would?
  const lp = input.lastPlan
  if (lp && lp.expect && input.inventoryCounts) {
    const miss = Object.entries(lp.expect).filter(([k, v]) => (input.inventoryCounts[k] || 0) < v)
    lines.push(miss.length
      ? `上個計畫 ${safe(lp.task, 30)} 沒達到預期：缺 ${miss.map(([k, v]) => `${k} ${input.inventoryCounts[k] || 0}/${v}`).join(', ')}`
      : `上個計畫 ${safe(lp.task, 30)} 達成預期`)
  }

  // What changed since the previous brief.
  const prev = input.prev
  if (prev) {
    const ch = []
    if (prev.hp != null && s.hp != null && s.hp - prev.hp <= -4) ch.push(`血少了 ${prev.hp - s.hp}`)
    if (prev.threatLevel && t && prev.threatLevel !== t.level) ch.push(`威脅 ${prev.threatLevel}→${t.level}`)
    if (prev.isNight != null && prev.isNight !== !!s.isNight) ch.push(s.isNight ? '入夜了' : '天亮了')
    if (ch.length) lines.push(`變化: ${ch.join('，')}`)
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
