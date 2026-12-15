// RULEBOOK_V1 (2026-12-15): executable subset of the rule/knowledge base.
//
// data/rules.json (WALL-E style) and data/knowledge.json humanTechniques
// (51 categories / 494 rules) are prose for the Muse planner. At runtime the
// bot never consulted them (techniqueFor had no caller), so the same mistakes
// repeated between planner turns. This module turns the rules that can be
// checked from live state into predicates that run at the runSkill boundary.
//
// Each rule: id, source (rules.json id or knowledge category), tasks it
// applies to ('*' = any non-survival task), when(ctx) -> bool, verdict
// ('block' = do not start, 'warn' = start but log), instead (suggested task),
// text. Survival tasks are never blocked here. A rule blocks only when the
// main loop already does something sensible instead (reflexes, night shelter,
// earlier chain steps); rules whose replacement nothing would run only warn,
// so a block never leaves the bot standing still.
//
// WALL-E (rule learning, clean-room): each rule keeps hit counts and the
// outcome when it only warned, so rules that predict failure well can be
// promoted from warn to block by the planner, and rules that never fire can
// be pruned.
'use strict'

const SURVIVAL = new Set(['eat', 'escapeWater', 'sealShelter', 'digIn', 'nightShelter', 'sleep', 'fleeOrFight', 'retreat', 'returnBed', 'leaveShelter', 'escapeEnclosed', 'unstuck', 'nightRoutine'])
const MINING = ['mineStone', 'mineCoal', 'mineIron', 'staircaseMine', 'collectVein']
const OUTDOOR_LONG = ['explore', 'huntFood', 'collectFood', 'getWoolBed', 'starterBase', 'farmStart', 'animalPen', 'treehouse', 'gatherWood', 'fishFood']
const UNDERGROUND = ['staircaseMine', 'mineIron', 'mineCoal']

const RULES = [
  { id: 'R1-no-pickaxe-no-mine', source: 'rules.json', tasks: [...MINING, 'smeltIron'], verdict: 'block', instead: 'craftChain',
    when: c => c.hasPickaxe === false && c.task !== 'smeltIron', text: '沒有鎬不挖礦，先補合成鏈' },
  { id: 'R4-low-hp-no-food-no-mine', source: 'rules.json', tasks: UNDERGROUND, verdict: 'block', instead: 'collectFood',
    when: c => c.hp < 12 && c.food < 15 && c.edible === 0, text: '低血又沒吃的，先找食物再挖' },
  { id: 'R6-hunt-surface-animals', source: 'rules.json', tasks: ['huntFood', 'getWoolBed'], verdict: 'block', instead: 'explore',
    when: c => c.y < 55 && c.underground && !c.animalsNearby && c.knownFoodDist == null, text: '在地底且附近沒動物，先上地表' },
  { id: 'R10-cook-needs-furnace', source: 'rules.json', tasks: ['cookFood', 'smeltIron'], verdict: 'block', instead: 'craftChain',
    when: c => c.furnaceAvailable === false, text: '沒有熔爐不烹飪冶煉' },
  { id: 'R10b-cook-needs-input', source: 'rules.json', tasks: ['cookFood'], verdict: 'block', instead: 'huntFood',
    when: c => c.rawFood === 0, text: '沒有生食就不烹飪' },
  { id: 'R11-staircase-cave-exposure', source: 'rules.json', tasks: UNDERGROUND, verdict: 'block', instead: 'collectFood',
    when: c => c.y <= 40 && !(c.hasShield || c.armorPieces >= 2) && c.cooked < 3, text: '深處沒盾甲又熟食<3，不下礦' },
  { id: 'R13-lowhp-no-mountain-explore', source: 'rules.json', tasks: ['explore', 'huntFood', 'collectFood', 'gatherWood'], verdict: 'warn',
    when: c => c.hp < 6 && c.y > 90, text: '低血在高地，不往陡坡走（死亡#6）' },
  { id: 'R16-lowhp-deadlock', source: 'rules.json', tasks: ['explore'], verdict: 'warn', instead: 'returnBase',
    when: c => c.hp < 6 && c.food < 18 && c.edible === 0 && c.hasBase && c.baseDist > 24 && c.baseDist < 160, text: '低血沒吃的，回基地不原地亂走' },
  { id: 'R18-water-no-exposed-stone', source: 'rules.json', tasks: ['mineStone'], verdict: 'block', instead: 'escapeWater',
    when: c => c.inWater, text: '在水中不挖石，先上岸' },
  { id: 'R22-dusk-no-shield-loop', source: 'rules.json', tasks: ['huntFood', 'explore', 'collectFood'], verdict: 'block', instead: 'nightShelter',
    when: c => c.secondsToSpawn != null && c.secondsToSpawn < 180 && c.hasShield === false && c.armorPieces === 0 && !c.sheltered && !c.isNight, text: '快天黑又沒盾甲，先找庇護' },
  { id: 'R29-night-tunnel-hostile', source: 'rules.json', tasks: MINING, verdict: 'block', instead: 'sealShelter',
    when: c => c.isNight && c.hostileWithin8 > 0, text: '夜裡 8 格內有怪，停止挖礦先封' },
  { id: 'R33-cheststore-distance', source: 'rules.json', tasks: ['chestStore'], verdict: 'block', instead: 'gatherWood',
    when: c => c.chestDist != null && c.chestDist > 64 && c.planks < 8, text: '箱子太遠又做不出新箱子' },
  { id: 'R34-water-damage', source: 'rules.json', tasks: '*', verdict: 'block', instead: 'escapeWater',
    when: c => c.inWater && c.hp <= 10, text: '在水裡掉血，先逃生' },
  { id: 'K-miningSafety-no-dig-down', source: 'knowledge.miningSafety', tasks: UNDERGROUND, verdict: 'warn',
    when: c => c.nearLava, text: '附近有熔岩，側挖確認，不挖正下方' },
  { id: 'K-nightRhythm-phantom', source: 'knowledge.nightRhythm', tasks: ['staircaseMine', 'explore', 'starterBase'], verdict: 'warn', instead: 'sleep',
    when: c => (c.nightsNoSleep || 0) >= 3 && c.hasBed, text: '三晚沒睡，防幻翼先睡' },
  { id: 'K-animalHusbandry-keep-two', source: 'knowledge.animalHusbandry', tasks: ['huntFood'], verdict: 'warn',
    when: c => c.adultsOfTarget != null && c.adultsOfTarget <= 2 && c.cooked >= 2, text: '每種留兩隻成年動物繁殖' },
  { id: 'K-criticalHpTriage-no-fight', source: 'knowledge.criticalHpTriage', tasks: '*', verdict: 'block', instead: 'retreat',
    when: c => c.threatLevel === 'critical', text: '威脅已到保命等級，任何任務都先撤' },
  { id: 'K-combat-ranged-los', source: 'knowledge.combatMovement', tasks: [...OUTDOOR_LONG, ...MINING], verdict: 'block', instead: 'retreat',
    when: c => c.rangedWithLos > 0 && c.hp <= 12, text: '低血被遠程怪看到，先找掩體' },
  { id: 'K-exploration-known-hazard', source: 'knowledge.exploration', tasks: ['explore', 'huntFood', 'collectFood'], verdict: 'warn',
    when: c => (c.hazardHere || 0) >= 8, text: '這一帶記錄過危險（死亡/水柱/懸崖），換方向' },
  { id: 'K-emergencyForaging-known-food', source: 'knowledge.emergencyForaging', tasks: ['explore'], verdict: 'warn', instead: 'huntFood',
    when: c => c.goalIsFood && c.knownFoodDist != null && c.knownFoodDist <= 64, text: '記憶中 64 格內有動物，直接去獵不要亂探索' },
  { id: 'K-smeltingFuel-fuel', source: 'knowledge.smeltingFuel', tasks: ['smeltIron', 'cookFood'], verdict: 'block', instead: 'gatherWood',
    when: c => c.hasFuel === false, text: '沒有燃料不冶煉' },
  { id: 'K-beginnerCommonSense-no-blocks-night', source: 'knowledge.beginnerCommonSense', tasks: ['explore', 'staircaseMine'], verdict: 'warn',
    when: c => c.placeableBlocks < 8 && c.secondsToSpawn != null && c.secondsToSpawn < 300, text: '方塊不夠封庇護，天黑前先撿方塊' },
  { id: 'K-surplusInventory-full', source: 'knowledge.surplusInventoryBudget', tasks: MINING, verdict: 'warn', instead: 'chestStore',
    when: c => c.freeSlots <= 2, text: '背包快滿，挖礦前先整理' },
  { id: 'K-deathRecovery-spiral', source: 'knowledge.deathRecoveryDrowned', tasks: UNDERGROUND, verdict: 'block', instead: 'gatherWood',
    when: c => (c.deathsLastHour || 0) >= 2 && c.hasStonePickaxe === false, text: '一小時內死兩次又掉裝，先重建石器不冒險' },
  { id: 'K-waterEscape-water-column', source: 'knowledge.waterEscapeShipwreck', tasks: ['explore', 'huntFood', 'collectFood'], verdict: 'warn',
    when: c => c.waterColumnNear, text: '附近有深水柱，走陸路' },
  { id: 'F-feasibility', source: 'FEASIBILITY_V1', tasks: '*', verdict: 'block', instead: null,
    when: c => c.feasible === false && c.feasibleAlt === 'survive_first', text: '時間/血量/氧氣預算不夠，先保命' },
  { id: 'F-dusk-budget', source: 'FEASIBILITY_V1', tasks: OUTDOOR_LONG.filter(t => t !== 'getWoolBed' && t !== 'starterBase'), // a bed / starter base is the answer to night, never blocked for dusk verdict: 'block', instead: 'nightShelter',
    when: c => c.feasible === false && c.feasibleReasons && c.feasibleReasons.includes('dusk'), text: '做完會天黑，改做近的或先回庇護' }
]

function createRulebook (saved = null) {
  const stats = (saved && saved.version === 'RULEBOOK_V1' && saved.stats) || {}
  function applies (rule, task) { return rule.tasks === '*' ? true : rule.tasks.includes(task) }
  // returns { blocked: rule|null, warnings: [rule], hits: [ids] }
  function evaluate (task, ctx = {}) {
    const c = { ...ctx, task }
    const out = { task, blocked: null, warnings: [], hits: [] }
    if (SURVIVAL.has(task)) return out
    for (const r of RULES) {
      if (!applies(r, task)) continue
      let hit = false
      try { hit = !!r.when(c) } catch { hit = false }
      if (!hit) continue
      const s = stats[r.id] = stats[r.id] || { hits: 0, blocks: 0, warnFail: 0, warnOk: 0, lastAt: 0 }
      s.hits++; s.lastAt = ctx.now || Date.now()
      out.hits.push(r.id)
      if (r.verdict === 'block' && !out.blocked && !(r.instead && r.instead === task)) { out.blocked = { id: r.id, instead: r.instead, text: r.text, source: r.source }; s.blocks++ } else out.warnings.push({ id: r.id, text: r.text, instead: r.instead })
    }
    return out
  }
  // Outcome feedback for warned rules (WALL-E: predicted failure vs actual).
  function feedback (warnIds = [], success) {
    for (const id of warnIds) { const s = stats[id]; if (!s) continue; if (success) s.warnOk++; else s.warnFail++ }
  }
  function report () {
    return Object.entries(stats).map(([id, s]) => ({ id, ...s, precision: s.warnOk + s.warnFail ? +(s.warnFail / (s.warnOk + s.warnFail)).toFixed(2) : null })).sort((a, b) => b.hits - a.hits)
  }
  return { evaluate, feedback, report, rules: RULES, toJSON: () => ({ version: 'RULEBOOK_V1', stats }) }
}

module.exports = { createRulebook, RULES, SURVIVAL }
