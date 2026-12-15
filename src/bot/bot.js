// Muse 的 Minecraft 生存機器人：第一人稱直播 + 自主生存行為迴圈
// 連本機/自架 Minecraft 伺服器，viewer port 由 VIEWER_PORT 設定
const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const { mineflayer: viewer } = require('prismarine-viewer')
const Vec3 = require('vec3')

// MINDCRAFT_EMBEDDED_V1: Mindcraft Agent creates the bot; this runtime
// attaches to the same instance as the survival executor (commands/modes
// dispatch into PLAN_TASKS). Standalone mode unchanged.
const EMBEDDED = process.env.MUSE_EMBEDDED === '1' && !!globalThis.__museBot
// INTENT_V1 single-driver: Mindcraft mode sets __museSingleDriver /
// MUSE_SINGLE_DRIVER=1. Then autopilot/reflexes submit intents ONLY via
// __museEnqueue (ActionManager); no direct pathfinder/dig/place/goto and
// no private queue from outside an action. Standalone default OFF.
const SINGLE_DRIVER = EMBEDDED && (!!globalThis.__museSingleDriver || process.env.MUSE_SINGLE_DRIVER === '1')
const inSingleSlot = () => !SINGLE_DRIVER || (globalThis.__museActionDepth > 0)
let _sdBlockLogAt = 0
function singleDriverBlock (what) { if (inSingleSlot()) return false; if (Date.now() - _sdBlockLogAt > 10000) { _sdBlockLogAt = Date.now(); console.log(new Date().toISOString(), '[single-driver] 阻擋槽外直呼', what, '改走__museEnqueue') } return true }
const bot = EMBEDDED ? globalThis.__museBot : mineflayer.createBot({
  host: process.env.MC_HOST || '127.0.0.1', port: Number(process.env.MC_PORT || 25565), username: process.env.MC_USERNAME || process.env.BOT_NAME || 'muse', version: process.env.MC_VERSION || '1.21.4', auth: process.env.MC_AUTH || 'offline'
})
if (!bot.pathfinder) bot.loadPlugin(pathfinder)
// FAST_FIND_V1: bot.findBlocks built a Block per cell (~4096/section); snapshot 11-type scan cost ~300ms sync at shorelines.
// Same octahedron/palette/stop rule on raw state ids; function matchers fall back to the original. See runtime/fast-find-blocks.js.
try { require('./runtime/fast-find-blocks').installFastFindBlocks(bot) } catch (e) { console.log('[fastFindBlocks] 安裝失敗', e.message) }
// ATOMIC_WRITE_V1: async coalesced tmp+rename writes for every periodic state file
const { writeAtomic } = require('./runtime/atomic-write')
// ===== 技能包整合 2026-12-13（pin 版本、授權見 imported-skills.md）=====
// mineflayer-armor-manager@2.0.1 MIT：撿到盔甲自動穿戴升級
// mineflayer-tool@1.2.0 MIT：依方塊/附魔選最佳工具
// mineflayer-collectblock@1.6.0 MIT：礦脈整串採集、背包滿存箱
// mineflayer-pvp@1.3.2 MIT：追擊走位、攻擊冷卻、盾擋 creeper
// minecrafthawkeye@1.3.9 ISC：弓/弩拋物線瞄準
for (const [name, present, load] of [
  ['armor-manager', () => !!bot.armorManager, () => bot.loadPlugin(require('mineflayer-armor-manager'))],
  ['tool', () => !!bot.tool, () => bot.loadPlugin(require('mineflayer-tool').plugin)],
  ['collectblock', () => !!bot.collectBlock, () => bot.loadPlugin(require('mineflayer-collectblock').plugin)],
  ['pvp', () => !!bot.pvp, () => bot.loadPlugin(require('mineflayer-pvp').plugin)],
  ['hawkeye', () => !!bot.hawkEye, () => bot.loadPlugin(require('minecrafthawkeye').default)]
]) { try { if (!present()) load() } catch (e) { console.log('[技能包載入失敗]', name, e.message) } }

// EXEC_SINGLE_V3: bot.lookAt force=true 同步卡死 event loop (audit1723/實測86s watchdog重啟);全域改非force+800ms逾時
if (!bot.__lookAtGuarded && typeof bot.lookAt === 'function') { bot.__lookAtGuarded = true; const _origLookAt = bot.lookAt.bind(bot);
  bot.lookAt = (point, force = false) => Promise.race([_origLookAt(point, false), new Promise(r => setTimeout(r, 800))]); }
// 採納緊急計畫插隊：低優先任務的 sleep 檢查中斷旗標，拋政策取消（不計失敗/熔斷）
let currentSkill = ''
let currentSkillAt = 0
let urgentInterrupt = null
let lastAdoptedAction = null
const LOW_PRIORITY_TASKS = new Set(['explore','scanSurroundings','organizeInventory','collectSeeds','collectDrops','discardJunk','farmStart','farmCycle','animalPen','treehouse','breedAnimals','tradeVillager','enchantGear','scanVillage','farmAutomation'])
const DIRECT_INTERRUPTIBLE_TASKS = new Set([...LOW_PRIORITY_TASKS,'gatherWood','mineStone','mineIron','mineCoal','huntFood','getWoolBed','craftChain','cookFood','equipArmor']) // ADOPTED_DIRECT_V1:直達可中斷一般採集,庇護/逃生/階梯礦/蓋家不中斷
const sleep = async ms => {
  const end = Date.now() + ms
  while (true) {
    if (globalThis.__deathAt && currentSkill && globalThis.__deathAt > currentSkillAt && Date.now() - globalThis.__deathAt < 120000) { globalThis.__policyCancel = true; throw new Error('DEATH_INTERRUPT') } // 審計0225死亡#15:死亡後舊mineCoal繼續跑67s空背包探索挖煤,舊任務必須中止
    if (currentSkill && globalThis.__waterReflex && !globalThis.__inWaterReflex && currentSkill !== 'escapeWater') { globalThis.__policyCancel = true; throw new Error('WATER_REFLEX_INTERRUPT') } // 溺斃修復:氧氣低反射不等任務邊界/規劃
    if (currentSkill && currentSkill !== 'escapeWater' && currentSkill !== 'fleeOrFight' && globalThis.__combatReflex && !globalThis.__inCombatReflex) { globalThis.__policyCancel = true; throw new Error('COMBAT_REFLEX_INTERRUPT') } // audit0355:溺水自救不被戰鬥反射打斷 // COMBAT_SURVIVAL_V4:反射搶控制權,主任務不得覆蓋逃跑移動
    try { if (currentSkill && bot && bot.interrupt_code && !globalThis.__digInBusy && !globalThis.__reflexBusy && !globalThis.__strategyRetrieveBusy && !['fleeOrFight','escapeWater','eat','nightShelter','sealShelter','sleep','unstuck','digIn'].includes(currentSkill)) /* audit1625:空currentSkill主迴圈sleep拋中斷致黃昏死鎖暴露,digIn封洞豁免 */ { globalThis.__policyCancel = true; throw new Error('MINDCRAFT_REFLEX_INTERRUPT') } } catch (e) { if (e.message === 'MINDCRAFT_REFLEX_INTERRUPT') throw e }
    if (globalThis.__circleInterrupt && !globalThis.__strategyRetrieveBusy) { globalThis.__circleInterrupt=false; globalThis.__policyCancel=true; throw new Error('ANTI_CIRCLE_INTERRUPT') } // 防繞圈watchdog中斷無進展任務
    let _rb=false; try { _rb = reflexBusy } catch {} if (urgentInterrupt && (urgentInterrupt.direct ? DIRECT_INTERRUPTIBLE_TASKS : LOW_PRIORITY_TASKS).has(currentSkill) && !_rb) {
      globalThis.__policyCancel = true
      throw new Error('URGENT_PLAN_INTERRUPT:' + urgentInterrupt.planId)
    }
    const remain = end - Date.now()
    if (remain <= 0) return
    await new Promise(r => setTimeout(r, Math.min(remain, 200))) // 分片檢查中斷旗標,長sleep不延遲反射
  }
}
// NO_BLOCK_V1: synchronous scans (land candidates 65x65x7 blockAt, digIn
// soft-column scan, snapshot findBlocks x22) starved the event loop for
// seconds on the shared VM -> heartbeat stale -> watchdog rollback.
// Chunk every scan: work in <=4ms slices, then yield to the event loop.
const yieldLoop = () => new Promise(r => setImmediate(r))
async function chunkedScan (items, fn, budgetMs = 4) {
  let sliceStart = Date.now()
  for (const item of items) {
    fn(item)
    if (Date.now() - sliceStart >= budgetMs) { await yieldLoop(); sliceStart = Date.now() }
  }
}
// Event-loop lag monitor: snapshot/scan work sheds itself when lag is high.
globalThis.__loopLagMs = 0
{ let _lagExpected = Date.now() + 1000
  setInterval(() => { const now = Date.now(); globalThis.__loopLagMs = Math.max(0, now - _lagExpected); _lagExpected = now + 1000
    if (globalThis.__loopLagMs > 1000) console.log(new Date().toISOString(), '[event-loop lag]', globalThis.__loopLagMs, 'ms skill=', currentSkill || 'none') }, 1000).unref?.() }
const LOGS = ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log', 'pale_oak_log']
const PLANKS = LOGS.map(l => l.replace('_log', '_planks'))
const FOODS = ['cooked_beef', 'cooked_porkchop', 'cooked_chicken', 'cooked_mutton', 'cooked_rabbit', 'cooked_cod', 'cooked_salmon', 'bread', 'baked_potato', 'carrot', 'apple', 'sweet_berries', 'melon_slice', 'dried_kelp', 'beef', 'porkchop', 'mutton', 'rabbit', 'chicken', 'cod', 'salmon', 'rotten_flesh']
// FOOD_CORE_V1:收集食物是核心常駐任務。熟食目標身上4+箱子8;生肉/種子不冒充熟食庫存。
const COOKED_FOODS = ['cooked_beef','cooked_porkchop','cooked_chicken','cooked_mutton','cooked_rabbit','cooked_cod','cooked_salmon','bread','baked_potato']
const RAW_FOOD_ITEMS = ['beef','porkchop','chicken','mutton','rabbit','cod','salmon','potato']
// ===== NO_THRESHOLD_V1 (2026-12-15 使用者最終指示:不要設任何門檻,各種技能策略都給 agent 自己決定) =====
// 技能與策略不再有硬門檻:決策函數只回傳資訊(風險/勝算/距離/庫存/缺料),agent 依目標、環境、資源、
// 勝算、留言建議自行決定並記錄理由,失敗學習換策略。唯一保留的是遊戲物理不可能(沒材料合不出、
// 沒鎬挖鐵礦無掉落、基岩挖不動、氧氣耗盡會溺死)與反射保命動作本身(上浮/逃跑/拉距/封牆是動作,不是門檻)。
const NO_THRESHOLD = { version: 'NO_THRESHOLD_V1', policy: 'agent_decides', physicalOnly: ['no_material_no_craft','no_harvest_tool_no_ore_drop','bedrock_unbreakable','oxygen_death','lava_burn','fall_damage'], reflexActions: ['escapeWater','fleeOrFight','barrier','seal','eat'] }
const SEED_RESERVE = { wheat_seeds: 0, carrot: 0, potato: 0, beetroot_seeds: 0 } // NO_THRESHOLD:種子保留量刪除
const FOOD_TARGET = { carry: 4, chest: 8 } // SIMPLIFY_V1 熟食目標8+16->4+8,夠推進即可
const ANIMALS = ['pig', 'cow', 'sheep', 'chicken', 'rabbit']
const HOSTILES = ['zombie', 'skeleton', 'spider', 'creeper', 'enderman', 'witch', 'drowned', 'husk', 'stray', 'pillager']
let currentGoal = '啟動中'
let busyLooking = false
let sheltered = false
let started = false
let wasNight = false
let nightMinHp = 20
let sleepTriedTonight = false
// 任務佇列預規劃：執行當前任務時就排好下一步，任務間不停頓思考
let taskQueue = []
let queuePreview = ''
let lastTaskEndAt = 0
let lastTaskId = ''
const taskFailures = {}
let taskCommit = null // TASK_COMMIT_V1 進行中小目標承諾 {id,label,startedAt,minUntil,attempt,beforeCounts,progressText}
const COMMIT_MIN_MS = { collectFood: 60000, gatherWood: 30000, mineStone: 30000, mineIron: 60000, mineCoal: 45000, staircaseMine: 60000, starterBase: 60000, explore: 30000, huntFood: 30000, getWoolBed: 30000, farmStart: 45000, animalPen: 45000, chestStore: 20000, respawnChest: 30000, craftChain: 20000 }
const COMMIT_MAX_ATTEMPTS = 999 // NO_THRESHOLD
function commitCounts () { const m = {}; try { for (const i of inv()) m[i.name] = (m[i.name] || 0) + i.count; const o = bot.inventory.slots[45]; if (o) m[o.name] = (m[o.name] || 0) + o.count } catch {} return m }
function commitDelta (before, after) { const parts = []; let gained = 0; for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) { const d = (after[k] || 0) - (before[k] || 0); if (d > 0) { gained += d; parts.push(k + '+' + d) } else if (d < 0) parts.push(k + d) } return { text: parts.slice(0, 6).join(' ') || '無增量', gained } }
function commitLabel (id) { const t = taskQueue.find(x => x.id === id); return (t && t.label) || (SKILLS[id] && SKILLS[id].provides) || id }
function pendingCommits () { if (!Array.isArray(memory.taskCommitQueue)) memory.taskCommitQueue = memory.taskCommit && memory.taskCommit.pending ? [memory.taskCommit] : []; return memory.taskCommitQueue } // TASK_COMMIT_V11
function firstPendingCommit () { return pendingCommits()[0] || null }
function pendingReady (x) { // RAW_EAT_V1:缺前置的待恢復不立即重跑(無燃料cookFood每2s迴圈66次),前置補齊才恢復
  try { if (x.id === 'cookFood') return countAny(RAW_FOOD_ITEMS) > 0 && !!chooseFuel(1)[0] } catch {}
  return true
}
function duePendingCommit () { return pendingCommits().find(x => Date.now() >= (x.resumeAfter || 0) && pendingReady(x)) || null } // SURVIVAL_B_V1:head冷卻不得擋住後面已到期任務(collectFood被getWoolBed 90s冷卻擋)
function huntCooling (prefer = null) { const e = (globalThis.__huntNoAnimalMap || {})[prefer || 'any']; return !!(e && e.until > Date.now() && bot.entity && Math.hypot(bot.entity.position.x - e.x, bot.entity.position.z - e.z) < 32) } // SURVIVAL_B_V1
function pushPendingCommit (c) { const q = pendingCommits().filter(x => x.id !== c.id); q.push(c); memory.taskCommitQueue = q.slice(-4); memory.taskCommit = q[0] || null }
function clearPendingCommit (id) { memory.taskCommitQueue = pendingCommits().filter(x => x.id !== id); memory.taskCommit = memory.taskCommitQueue[0] || null }
function taskCommitState () { const pend = firstPendingCommit(); const cur = taskCommit ? { ...taskCommit, elapsedSecs: Math.round((Date.now() - taskCommit.startedAt) / 1000), minRemainSecs: Math.max(0, Math.round((taskCommit.minUntil - Date.now()) / 1000)), subtask: currentGoal } : null; return { current: cur, pendingResume: pend, pendingQueue: pendingCommits(), maxAttempts: COMMIT_MAX_ATTEMPTS } }
function commitGoalSuffix () { const c = taskCommit || firstPendingCommit(); if (!c) return ''; const el = taskCommit ? Math.round((Date.now() - taskCommit.startedAt) / 1000) + 's' : '待恢復'; return '｜小目標:' + c.label + ' ' + el + ' 第' + (c.attempt || 1) + '/' + COMMIT_MAX_ATTEMPTS + '次 ' + (c.progressText || '') }

// ===== SOURCE_PORT_V1 成熟agent源碼模式移植（無外部LLM API）=====
// Voyager有限重試+獨立增量驗證 / Mindcraft單一執行槽+反射checkpoint /
// GITM+JARVIS結構化經驗記憶 / DEPS失敗分類後重規劃 / Plan4MC佇列邊界重驗。
function classifyTaskFailure (name, reason, policyCancelled, interrupted) {
  const r = String(reason || '')
  if (policyCancelled) return 'policy_deferred'
  if (interrupted || /INTERRUPT|死亡中斷|反射|採納插隊/.test(r)) return 'unsafe_context'
  if (/前置|缺料|無鎬|無工具|材料不足|missing ingredient|無生食|無燃料|無動物|附近無|無羊|無樹|無石/.test(r)) return 'missing_precondition'
  if (/No path|不可達|移動不足|目標不可達|距離|黑名單|換區/.test(r)) return 'transient_path_or_target_moved'
  if (/逾時|timeout|無進展|未達完成增量|瞬間完成但無狀態變化/.test(r)) return 'no_progress_timeout'
  if (/能力|不支援|未知任務|unknown_task|沙盒技能失敗/.test(r)) return 'capability_gap'
  return 'repeated_same_failure'
}
function taskFlowState () {
  const tf = (typeof memory !== 'undefined' && memory.taskFlow) || {}
  return {
    version: 'SOURCE_PORT_V1',
    active: typeof taskCommit !== 'undefined' && taskCommit ? { id: taskCommit.id, label: taskCommit.label, attempt: taskCommit.attempt, progressText: taskCommit.progressText } : null,
    pendingResume: (typeof memory !== 'undefined' && memory.taskCommit && memory.taskCommit.pending) ? memory.taskCommit : null,
    unfinishedSwitches: tf.unfinishedSwitches || 0,
    interrupts: tf.interrupts || 0,
    resumes: tf.resumes || 0,
    falseSuccessBlocked: tf.falseSuccessBlocked || 0,
    failureClasses: tf.failureClasses || {},
    lastFailure: tf.lastFailure || null,
    experienceCount: (typeof memory !== 'undefined' && memory.taskExperience) ? memory.taskExperience.length : 0
  }
}
function recordTaskExperience (name, verified, policyCancelled, interrupted, reason, deltaText, elapsedMs) {
  try {
    memory.taskFlow = memory.taskFlow || { unfinishedSwitches: 0, interrupts: 0, resumes: 0, falseSuccessBlocked: 0, failureClasses: {}, lastFailure: null }
    const tf = memory.taskFlow
    const failureClass = verified ? null : classifyTaskFailure(name, reason, policyCancelled, interrupted)
    if (interrupted) tf.interrupts++
    if (/驗證誤判防護|假成功/.test(String(reason || ''))) tf.falseSuccessBlocked++
    if (failureClass) {
      tf.failureClasses[failureClass] = (tf.failureClasses[failureClass] || 0) + 1
      const sig = name + ':' + failureClass
      const sameAsLast = tf.lastFailure && tf.lastFailure.sig === sig
      tf.lastFailure = { sig, task: name, failureClass, reason: String(reason || '').slice(0, 180), at: new Date().toISOString(), sameAsLast: !!sameAsLast,
        nextStrategy: failureClass === 'missing_precondition' ? '補前置任務' : failureClass === 'transient_path_or_target_moved' ? '換目標/座標/路徑' : failureClass === 'policy_deferred' ? '條件解除後恢復' : failureClass === 'unsafe_context' ? '反射結束後checkpoint恢復' : failureClass === 'capability_gap' ? '分解子目標' : '換策略或延後' }
      if (sameAsLast) log('[任務流程] 同失敗簽名重現', sig, '下次必須換策略:', tf.lastFailure.nextStrategy)
    }
    const phase = (() => { try { return nightRisk().level } catch { return 'unknown' } })()
    const entry = { key: name + '|' + phase + '|' + (verified ? 'success' : failureClass), task: name, phase,
      outcome: verified ? 'success' : policyCancelled ? 'deferred' : interrupted ? 'interrupted' : 'failed', failureClass,
      delta: deltaText, elapsedSecs: Math.round(elapsedMs / 1000), posBucket: (() => { try { return posBucket() } catch { return null } })(),
      hp: Math.round(bot.health || 0), food: bot.food || 0, at: new Date().toISOString() }
    memory.taskExperience = [...(memory.taskExperience || []), entry].slice(-100)
    recordSkillLibrary(name, verified, deltaText) // INTEGRATION_V2 Voyager技能庫
    return failureClass
  } catch (e) { try { log('[任務流程] 經驗記錄失敗', e.message) } catch {} return null }
}
function preflightTask (name) {
  // DEPS Selector/JARVIS self-check: 只回報缺前置，不推翻既有技能內安全閘。
  const missing = []
  const anyPick = () => inv().some(i => i.name.endsWith('_pickaxe'))
  const anyWeapon = () => ['iron_sword','stone_sword','iron_axe','stone_axe','wooden_sword','wooden_axe'].some(n => has(n))
  if (['mineStone','mineCoal','staircaseMine'].includes(name) && !anyPick()) missing.push('pickaxe')
  if (name === 'mineIron' && !['iron_pickaxe','stone_pickaxe','diamond_pickaxe','netherite_pickaxe'].some(n => has(n))) missing.push('stone_pickaxe+')
  if (name === 'cookFood' && !countAny(RAW_FOOD_ITEMS)) missing.push('raw_food')
  if (name === 'huntFood' && !anyWeapon()) missing.push('weapon')
  if (name === 'craftTorches' && !(has('coal') || has('charcoal'))) missing.push('coal_or_charcoal')
  if (bot.health <= 0) missing.push('alive')
  return { ok: true, missing, note: 'NO_THRESHOLD:缺料是資訊不是門檻' }
}

// ===== INTEGRATION_V2 mature-module integration (clean-room, no external LLM API) =====
// Mindcraft: modes reflex registry / Voyager: skill library + curriculum + critic predicates /
// GITM: structured subgoals / JARVIS: experience retrieval / Plan4MC: skill-graph frontier.
const MODES = [
  { id: 'self_preservation', priority: 100, trigger: 'hp<=12 or hostile<=12', action: 'fleeOrFight+eat' },
  { id: 'water_escape', priority: 95, trigger: 'oxygen<=16 or head underwater', action: 'escapeWater' },
  { id: 'night_shelter', priority: 90, trigger: 'night tradeoff chooses shelter/sleep', action: 'shelterForNight/sleep' },
  { id: 'unstuck', priority: 70, trigger: 'circling watchdog', action: 'change direction/unstuck' },
  { id: 'item_collecting', priority: 50, trigger: 'drops within 16 blocks', action: 'collectDrops' },
  { id: 'cowardice', priority: 85, trigger: 'creeper<=10 or skeleton<=16 without shield', action: 'keep distance/use cover' },
  { id: 'hunger', priority: 80, trigger: 'food<=12 or hp<18 with cooked food', action: 'eatIfNeeded' }
]
function modesState () {
  const active = []
  try {
    if (bot.health <= 12) active.push('self_preservation')
    if (typeof physicallyInWater === 'function' && physicallyInWater()) active.push('water_escape')
    if (nightRisk().mustShelter) active.push('night_shelter')
    if (bot.food <= 12) active.push('hunger')
  } catch {}
  return { registry: MODES, active }
}
// Plan4MC skill graph: nodes=tasks, edges=prerequisites; frontier=executable now
const SKILL_GRAPH = {
  gatherWood: { requires: [], provides: 'logs' },
  craftChain: { requires: ['gatherWood'], provides: 'stone_tools' },
  mineStone: { requires: ['craftChain'], provides: 'cobblestone' },
  huntFood: { requires: ['craftChain'], provides: 'raw_food' },
  collectFood: { requires: ['craftChain'], provides: 'cooked_food' },
  cookFood: { requires: ['huntFood'], provides: 'cooked_food' },
  getWoolBed: { requires: ['craftChain'], provides: 'bed' },
  starterBase: { requires: ['gatherWood', 'mineStone'], provides: 'base' },
  chestStore: { requires: ['gatherWood'], provides: 'storage' },
  respawnChest: { requires: ['gatherWood'], provides: 'respawn_kit' }, // RESPAWN_CHEST_V1
  mineCoal: { requires: ['craftChain'], provides: 'coal_torches' },
  mineIron: { requires: ['craftChain', 'collectFood'], provides: 'raw_iron' },
  smeltIron: { requires: ['mineIron'], provides: 'iron_ingot' },
  craftIronGear: { requires: ['smeltIron'], provides: 'iron_gear' },
  farmStart: { requires: ['starterBase'], provides: 'farm' },
  staircaseMine: { requires: ['craftIronGear', 'collectFood'], provides: 'deep_ores' }
}
function graphPlan (target, done = new Set(), out = [], seen = new Set()) {
  if (!SKILL_GRAPH[target] || done.has(target) || seen.has(target)) return out
  seen.add(target)
  for (const r of SKILL_GRAPH[target].requires) graphPlan(r, done, out, seen)
  out.push(target); return out
}
function graphFrontier () {
  const done = new Set(Object.keys((typeof memory !== 'undefined' && memory.skills) || {}).filter(k => memory.skills[k] > 0))
  const frontier = Object.keys(SKILL_GRAPH).filter(id => !done.has(id)) // NO_THRESHOLD
  return { done: [...done].filter(id => SKILL_GRAPH[id]), frontier, planToIronGear: graphPlan('craftIronGear', done) }
}
// GITM structured subgoal
const SUBGOAL_SPEC = {
  gatherWood: { object: 'log', count: 8, tool: 'axe' }, mineStone: { object: 'cobblestone', count: 20, tool: 'pickaxe' },
  collectFood: { object: 'cooked_food', count: 4, tool: 'sword' }, mineIron: { object: 'raw_iron', count: 8, tool: 'stone_pickaxe+' },
  getWoolBed: { object: 'wool_same_color', count: 3, tool: 'sword/shears' }, mineCoal: { object: 'coal', count: 8, tool: 'pickaxe' }
}
function structuredSubgoal (name) { return { task: name, ...(SUBGOAL_SPEC[name] || { object: name, count: 1 }), info: (SKILLS[name] && SKILLS[name].provides) || '' } }
// Voyager skill library: success/fail stats + text retrieval (no embeddings, lexical overlap)
function recordSkillLibrary (name, verified, deltaText) {
  try {
    memory.skillLibrary = memory.skillLibrary || {}
    const e = memory.skillLibrary[name] = memory.skillLibrary[name] || { success: 0, fail: 0, description: (SKILLS[name] && SKILLS[name].provides) || name }
    if (verified) e.success++; else e.fail++
    e.lastDelta = deltaText; e.lastAt = new Date().toISOString()
  } catch {}
}
function retrieveSkills (query, k = 3) {
  const lib = (typeof memory !== 'undefined' && memory.skillLibrary) || {}
  const q = String(query || '').toLowerCase()
  return Object.entries(lib).map(([id, e]) => ({ id, ...e, score: (id.toLowerCase().includes(q) ? 2 : 0) + (String(e.description).toLowerCase().includes(q) ? 1 : 0) + e.success * 0.1 }))
    .sort((a, b) => b.score - a.score).slice(0, k)
}
// JARVIS experience retrieval: same-task historical success rate for the planner
function retrieveExperience (task) {
  const all = (typeof memory !== 'undefined' && memory.taskExperience) || []
  const rel = all.filter(e => e.task === task)
  const ok = rel.filter(e => e.outcome === 'success').length
  return { task, samples: rel.length, successRate: rel.length ? +(ok / rel.length).toFixed(2) : null, recent: rel.slice(-3) }
}
// Voyager curriculum: stage + next milestone from gear/inventory (regular completion, not speedrun)
function curriculumState () {
  const hasAny = ns => { try { return ns.some(n => has(n)) } catch { return false } }
  const stages = [
    ['stone_tools', hasAny(['stone_pickaxe'])], ['food_and_bed', hasAny(['bed', 'white_bed']) || !!(typeof memory !== 'undefined' && memory.bed)],
    ['iron_shield', hasAny(['shield'])], ['iron_armor', hasAny(['iron_chestplate'])],
    ['diamond', hasAny(['diamond_pickaxe'])], ['nether', false], ['dragon', false]
  ]
  const next = stages.find(([, done]) => !done)
  return { stages: stages.map(([id, done]) => ({ id, done })), nextGoal: next ? next[0] : 'all_advancements' }
}
// Voyager critic: delta-predicate registry, second check behind always-true verify (blocks clear false successes only)
const CRITIC_PREDICATES = {
  gatherWood: d => (d.log || 0) > 0, mineStone: d => (d.cobblestone || 0) > 0,
  mineIron: d => (d.raw_iron || 0) > 0, mineCoal: d => (d.coal || 0) > 0,
  huntFood: d => Object.keys(d).some(k => /beef|porkchop|chicken|mutton|rabbit/.test(k) && d[k] > 0)
}
function criticCheck (name, before, after) {
  const f = CRITIC_PREDICATES[name]; if (!f) return 'na'
  const d = {}; for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) d[k] = (after[k] || 0) - (before[k] || 0)
  // many log species: aggregate *_log
  d.log = Object.keys(d).filter(k => k.endsWith('_log')).reduce((a, k) => a + d[k], 0)
  try { return f(d) ? 'pass' : 'fail' } catch { return 'na' }
}

// INTEGRATION_V3 full coverage: subgoal tree / curriculum next / experience advice (unique layers kept separate: danmaku FIFO / offhand / night risk / food core / task commit / replay / traffic guard)
function subgoalTree (target) {
  const plan = graphPlan(target)
  return { root: target, nodes: plan.map(id => ({ ...structuredSubgoal(id), requires: SKILL_GRAPH[id].requires, provides: SKILL_GRAPH[id].provides, experience: retrieveExperience(id) })) }
}
function curriculumNextTask () {
  const c = curriculumState(); const f = graphFrontier()
  const map = { stone_tools: 'craftChain', food_and_bed: 'collectFood', iron_shield: 'mineIron', iron_armor: 'craftIronGear', diamond: 'staircaseMine' }
  return { nextGoal: c.nextGoal, suggestedTask: map[c.nextGoal] || f.frontier[0] || 'collectFood', frontier: f.frontier } // EXPLORE_DEPRIORITIZE_V1:預設生活圈,不以探索填充
}
function experienceAdvice (task) {
  const e = retrieveExperience(task)
  return { ...e, advice: e.samples === 0 ? 'no history; follow the skill-graph frontier' : e.successRate >= 0.5 ? 'historical success rate is high; keep the current strategy' : 'historical success rate is low; change strategy/area or fill prerequisites' }
}
function integrationState () {
  return { version: 'INTEGRATION_V2', modes: modesState(), skillGraph: graphFrontier(),
    curriculum: curriculumState(), skillLibraryTop: retrieveSkills('', 5),
    currentSubgoal: typeof currentSkill !== 'undefined' && currentSkill ? structuredSubgoal(currentSkill) : null, subgoalTree: subgoalTree('craftIronGear'), curriculumNext: curriculumNextTask(), uniqueAdvantages: ['danmaku_fifo','offhand','night_risk','food_core','task_commit','replay','traffic_guard'] }
}

let lastFailureReason = ''
let taskGeneration = 0
const gotoFailures = {}
const placeFailures = {}
const fs = require('fs')
const path = require('path')
const eventBus = require('./event-bus')
const coderSandbox = require('./coder-sandbox') // 差距3 Coder沙盒:規劃JS受限子程序即時執行 // 架構優化3:常駐事件匯流排(Unix socket唯讀廣播+即時分發,EVENT_BUS=0停用外部輸出)
const MEMORY_FILE = path.join(__dirname, 'memory.json')
let memory = { base: null, shelter: null, completedTasks: [], failedTasks: [], skills: {},
  projects: ['石工具與床','食物自給農場','樺木森林樹屋基地','燈塔瞭望塔','礦坑與鐵裝','附魔與村民交易','自動化農場','地獄探險','終界龍','博物館'] }
// RENDER_FIX_V1:memory.json 非原子寫入曾在重啟瞬間截斷,整份記憶+死亡數歸零(2026-12-14 15:05)。
// 載入失敗改讀 .bak 最後一份完好記憶,不再靜默歸零。
try { memory = { ...memory, ...JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8')) } } catch (e) {
  try { memory = { ...memory, ...JSON.parse(fs.readFileSync(MEMORY_FILE + '.bak', 'utf8')) }; console.log('[記憶恢復] memory.json 損壞,改用 memory.json.bak', e.message) } catch (e2) { console.log('[記憶恢復] memory.json 與 .bak 皆不可讀,自預設開始', e.message) }
}
// 速成匯入：Voyager/Mindcraft 等公開技能與通用記憶（knowledge.json，來源與授權記錄在檔內）
let KNOWLEDGE = {}
try { KNOWLEDGE = JSON.parse(fs.readFileSync(path.join(__dirname, 'knowledge.json'), 'utf8')) } catch {}
// 攻略匯入 seed：寫入 memory.strategySeed 保留現有經驗不覆蓋，saveMemory 時一併持久化
if (KNOWLEDGE.strategy && (!memory.strategySeed || memory.strategySeed.importedAt !== KNOWLEDGE.strategy.importedAt)) {
  memory.strategySeed = { importedAt: KNOWLEDGE.strategy.importedAt, source: KNOWLEDGE.strategy.source, principle: KNOWLEDGE.strategy.principle,
    stages: (KNOWLEDGE.strategy.stages || []).map(s => ({ id: s.id, name: s.name, gate: s.gate, tasks: s.tasks })),
    ironOrder: KNOWLEDGE.strategy.ironOrder, rules: KNOWLEDGE.strategy.rules, doNotUse: KNOWLEDGE.strategy.doNotUse, skillGaps: KNOWLEDGE.strategy.skillGaps }
}
// 人類技巧匯入 seed：走位/搭橋/挖掘安全/背包/夜晚/村莊/附魔/紅石/打龍，保留經驗不覆蓋
if (KNOWLEDGE.humanTechniques && (!memory.humanTechniquesSeed || memory.humanTechniquesSeed.importedAt !== KNOWLEDGE.humanTechniques.importedAt)) {
  memory.humanTechniquesSeed = { importedAt: KNOWLEDGE.humanTechniques.importedAt, source: KNOWLEDGE.humanTechniques.source,
    categories: Object.fromEntries(Object.entries(KNOWLEDGE.humanTechniques.categories || {}).map(([k, v]) => [k, { name: v.name, rules: v.rules, reflex: v.reflex || null }])),
    reflexIndex: KNOWLEDGE.humanTechniques.reflexIndex }
}
// 反射/規劃查詢人類技巧：techniqueFor('combat') 等，查不到回 null 不影響主迴圈
function techniqueFor (key) { try { const ht = KNOWLEDGE.humanTechniques || {}; const cat = (ht.reflexIndex || {})[key] || key; return (ht.categories || {})[cat] || null } catch { return null } }
// KB_RETRIEVAL_V1 (2026-12-15 user: how to make the knowledge base actually useful)
// Problem: 616 guide rules were only read as a planner summary; bot decisions never
// queried them (techniqueFor was never called).
// Fix: situation tags (skill + live state) -> reflexIndex categories + keyword scoring
// -> keep only the ~8 most relevant, injected into situation-brief (planner reads it
// every round) + state.knowledgeRetrieval + [knowledge] citation log, with
// memory.knowledgeUse counters so effect is measurable (citations/categories/outcomes).
// Threshold-style legacy rules (e.g. hp<12 never fight) are demoted, not deleted,
// matching NO_THRESHOLD: information, not gates.
const KB_SKILL_KEYS = { collectFood: ['food', 'hunt', 'forage'], huntFood: ['hunt', 'animal', 'food'], cookFood: ['cook', 'smelt'], mineCoal: ['mine', 'cave'], mineIron: ['mine', 'cave'], mineStone: ['mine'], staircaseMine: ['mine', 'nightmine', 'staircase'], nightShelter: ['night', 'shelterhole'], sealShelter: ['night', 'shelterhole'], escapeWater: ['water', 'drown'], fleeOrFight: ['combat', 'creeper'], getWoolBed: ['wool', 'animal'], farmCycle: ['farm', 'crop'], farmStart: ['farm', 'crop'], farmAutomation: ['farm'], gatherWood: [], craftChain: [], chestStore: ['inventory'], organizeInventory: ['inventory'], strategyDeathReset: ['death', 'respawn', 'daybudget'], returnBase: ['respawn', 'night'], returnBed: ['night', 'respawn'], explore: ['forage'], dragonFight: ['dragon'], enchantGear: ['enchant'], tradeVillager: ['village', 'trader'], scanVillage: ['village'], breedAnimals: ['animal', 'pen'], animalPen: ['animal', 'pen', 'lure'], smeltIron: ['smelt'], craftIronGear: [], craftTorches: [], pillarUp: ['pillar'], bridgeSneak: ['pillar'], escapeEnclosed: ['shelterhole'], unstuck: [], starterBase: ['night'], respawnChest: ['respawn', 'inventory'], collectSeeds: ['crop', 'farm'], collectDrops: ['death'], placeTorch: [], equipArmor: ['combat'], buildNetherPortal: [], treehouse: [], discardJunk: ['inventory'], scanSurroundings: [] }
// Keywords are bilingual on purpose: English matches a translated KB, the Chinese
// aliases keep matching data/knowledge.json while its rules are still Chinese.
const KB_SKILL_WORDS = { gatherWood: ['chop', 'log', 'tree trunk', '砍樹', '原木', '樹幹'], craftChain: ['craft', 'crafting table', '2x2', '合成', '工作台'], craftIronGear: ['iron', 'shield', 'armor', '鐵', '盾', '盔甲'], craftTorches: ['torch', 'charcoal', 'coal', '火把', '木炭', '煤'], placeTorch: ['torch', 'lighting', '火把', '光照'], unstuck: ['unstuck', 'staircase', '脫困', '階梯'], starterBase: ['base', 'seal', 'wall', '基地', '封洞', '牆'], buildNetherPortal: ['nether', 'portal', '地獄', '傳送門'], treehouse: ['treehouse', 'base', '樹屋', '基地'], scanSurroundings: ['look around', 'resources', '環顧', '資源'] }
const KB_TAG_WORDS = { water: ['water', 'shore', 'swim', '水', '上岸', '游泳'], drown: ['drown', 'oxygen', 'surface', '溺', '氧氣', '上浮'], critical: ['near death', 'low health', 'regen', '瀕死', '低血', '回血'], food: ['food', 'cooked', 'hunger', 'cook', '食物', '熟食', '飽食', '烹飪'], forage: ['forage', 'berries', 'apple', '覓食', '野果', '蘋果'], night: ['night', 'dusk', 'seal', 'spawn', '夜晚', '黃昏', '封洞', '刷怪'], combat: ['combat', 'strafe', 'shield', '戰鬥', '走位', '盾'], creeper: ['creeper', 'explosion', '苦力怕', '爆炸'], skeleton: ['skeleton', 'cover', 'arrow', '骷髏', '掩體', '箭'], zombie: ['zombie', '殭屍'], enderman: ['enderman', 'eye contact', '終界使者', '直視'], cave: ['cave', 'underground', 'torch', '洞窟', '地下', '火把'], mine: ['mine', 'ore', 'pickaxe', '挖掘', '礦', '鎬'], wool: ['wool', 'bed', 'sheep', '羊毛', '床', '羊'], storm: ['thunderstorm', 'rain', '雷雨', '雨'], respawn: ['respawn', 'retrieve', 'gear', '重生', '取回', '裝備'], death: ['death', 'drops', 'recover', '死亡', '掉落', '回收'], inventory: ['inventory', 'chest', 'hotbar', '背包', '箱子', '快捷欄'], farm: ['farm', 'wheat', 'seeds', '農場', '小麥', '種子'], hunt: ['hunt', 'animal', '狩獵', '獵', '動物'], notools: ['wooden pickaxe', 'stone tools', 'crafting table', 'log', '木鎬', '石工具', '工作台', '原木'] }
function kbSituationTags (ctx = {}) {
  const tags = new Set(KB_SKILL_KEYS[ctx.skill] || [])
  if (ctx.inWater) tags.add('water')
  if ((ctx.oxygen ?? 20) < 15) tags.add('drown')
  if ((ctx.hp ?? 20) <= 8) { tags.add('critical'); tags.add('food') }
  if ((ctx.food ?? 20) <= 6 || ctx.cooked === 0) { tags.add('food'); tags.add('forage') }
  if (ctx.isNight || (ctx.secondsToSpawn != null && ctx.secondsToSpawn < 180)) tags.add('night')
  if (ctx.underground) { tags.add('cave'); tags.add('mine') }
  if (ctx.raining) tags.add('storm')
  if (ctx.hasPickaxe === false) tags.add('notools')
  if (ctx.hasBed === false) tags.add('wool')
  for (const n of ctx.hostiles || []) { tags.add('combat'); if (KB_TAG_WORDS[n]) tags.add(n) }
  return [...tags]
}
function kbRetrieve (tags, skill, limit = 8) {
  const ht = KNOWLEDGE.humanTechniques || {}; const cats = ht.categories || {}; const idx = ht.reflexIndex || {}
  const words = [...(KB_SKILL_WORDS[skill] || []), ...tags.flatMap(t => KB_TAG_WORDS[t] || [])]
  const wanted = new Set(tags.map(t => idx[t] || t))
  const scored = []
  for (const [key, cat] of Object.entries(cats)) {
    for (const rule of cat.rules || []) {
      let score = wanted.has(key) ? 10 : 0
      for (const w of words) if (rule.includes(w)) score += 2
      if (/(hp|health|hunger|food|血量|飽食)\s*[<≤>=]/i.test(rule)) score -= 3 // demote threshold-style legacy rules
      if (/tod\s*[=約]|座標\s*\(?-?\d|當前批次|位置約|批次稽核|current batch|batch audit/.test(rule)) score -= 3 // demote stale snapshot-style info
      if (score > 0) scored.push({ category: key, name: cat.name || key, rule, score })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  const out = []; const perCat = {}; const seen = new Set()
  for (const r of scored) { if (seen.has(r.rule) || (perCat[r.category] || 0) >= 2) continue; seen.add(r.rule); perCat[r.category] = (perCat[r.category] || 0) + 1; out.push(r); if (out.length >= limit) break }
  return out
}
function kbLiveCtx (skill) {
  const p = bot.entity.position
  return { skill, hp: bot.health, food: bot.food, cooked: countAny(COOKED_FOODS), inWater: physicallyInWater(), oxygen: bot.oxygenLevel ?? 20,
    isNight: isNight(), secondsToSpawn: nightRisk().secondsToSpawn, underground: p.y < 55, raining: !!bot.isRaining,
    hasPickaxe: inv().some(i => i.name.endsWith('_pickaxe')), hasBed: inv().some(i => i.name.endsWith('_bed')) || !!memory.bed,
    hostiles: Object.values(bot.entities || {}).filter(e => e && e.position && HOSTILES.includes(e.name) && e.position.distanceTo(p) <= 24).map(e => e.name),
    rawFood: countAny(['beef','porkchop','chicken','mutton','rabbit','cod','salmon']), iron: count('iron_ingot') + count('raw_iron'), coal: count('coal') + count('charcoal'),
    torches: count('torch'), wood: inv().filter(i => i.name.endsWith('_log') || i.name.endsWith('_planks')).reduce((a, i) => a + i.count, 0),
    seeds: count('wheat_seeds'), blocks: inv().filter(i => ['dirt','cobblestone','stone'].includes(i.name) || i.name.endsWith('_planks')).reduce((a, i) => a + i.count, 0),
    hasShield: has('shield'), hasWeapon: inv().some(i => /_(sword|axe)$/.test(i.name)), hasStonePickaxe: inv().some(i => ['stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'].includes(i.name)),
    dark: p.y < 55 || isNight(), surplus: Math.max(0, inv().length - 20), emptyInventory: inv().length === 0 }
}

// KB_CHECKS_V1 (2026-12-15 user-approved: ~30 guide rules as executable checks)
// Each is continuous information/scoring, not a gate: the agent weighs score vs
// situation. Emitted together by citeKnowledge.
function kbExecutableChecks (ctx = {}) {
  const c = { hp: 20, food: 20, oxygen: 20, cooked: 0, rawFood: 0, iron: 0, coal: 0, torches: 0, wood: 0, stone: 0, woolSame: 0, seeds: 0, hostiles: [], ...ctx }
  const out = []; const add = (id, score, advice) => { if (score > 0) out.push({ id, score: Math.round(score * 100) / 100, advice }) }
  add('iron-shield-first', c.iron > 0 && !c.hasShield ? 3 + Math.min(c.iron, 7) * 0.2 : 0, 'with iron, craft a shield first; defense pays more than a sword first')
  add('tool-tier', c.nearOre && !c.hasStonePickaxe ? 4 : 0, 'ores only drop with the right pickaxe tier; upgrade first or record coordinates')
  add('torch-place-not-hold', c.dark && c.torches > 0 ? 3.5 : 0, 'a held torch emits no light; place it to light the area and prevent spawns')
  add('charcoal-bootstrap', c.dark && c.torches === 0 && c.wood > 0 ? 3 : 0, 'without coal, smelt logs into charcoal to bootstrap torches')
  add('craft-2x2', c.needSmallCraft ? 2 : 0, 'planks/sticks/torches are 2x2 crafts; no need to run to a crafting table')
  add('table-carry', c.tablesNearby > 1 ? 2.5 : 0, 'reclaim stray crafting tables and carry one; keep only one at base')
  add('regen-saturation', c.hp < 20 && c.food < 18 && (c.cooked > 0 || c.rawFood > 0) ? (18 - c.food) * 0.25 : 0, 'slow regen starts at food 18, fast regen at 20 with saturation; eat enough')
  add('cook-batch-fuel', c.rawFood > 0 && (c.coal > 0 || c.wood > 0) ? 2 + Math.min(c.rawFood, 8) * 0.2 : 0, 'cook raw food in batches; one coal smelts exactly 8 items')
  add('campfire-cook', c.rawFood > 0 && c.coal === 0 && c.wood >= 3 ? 2.2 : 0, 'without coal, a campfire cooks food and provides light')
  add('food-reserve-gap', Math.max(0, 12 - c.cooked) * 0.18, 'the bigger the cooked-food reserve gap, the higher hunting/farming/bread priority')
  add('bread-chain', c.cooked === 0 && c.seeds > 0 ? 2.6 : 0, 'with no animals, run the wheat-to-bread chain; weigh seed reserve vs eating')
  add('seed-reserve', c.seeds > 0 && c.seeds < 8 ? 1.5 : 0, 'with few seeds, keeping seed stock to expand beats eating them all')
  add('bed-same-wool', c.woolSame >= 3 && !c.hasBed ? 3.2 : (c.sheepNear && !c.hasBed ? 1.8 : 0), 'a bed needs 3 same-color wool; grab it opportunistically, then place it at base to set respawn')
  add('zombie-detect', c.hostiles.includes('zombie') ? 3 : 0, 'zombies detect from far and call reinforcements; keep distance or use cover')
  add('skeleton-cover', c.hostiles.includes('skeleton') ? 3.4 : 0, 'against skeletons, raise a 2-block cover first, then approach while strafing arrows')
  add('creeper-distance', c.hostiles.includes('creeper') ? 4 : 0, 'keep distance from creepers; once the fuse starts, back out of blast radius')
  add('enderman-gaze', c.hostiles.includes('enderman') ? 3.6 : 0, 'do not look at an enderman head; if provoked, get under a 2-block-high cover')
  add('combat-winchance', c.hostiles.length && c.hasWeapon ? 2 + Math.max(0, c.hp - 8) * 0.12 : 0, 'estimate win chance from weapon/shield/armor/hp/food before fighting or retreating')
  add('fall-damage', c.dropHeight > 3 ? (c.dropHeight - 3) * 0.5 : 0, 'fall damage is roughly drop height minus 3; use stairs or a water column from heights')
  add('oxygen-budget', c.inWater ? Math.max(0, 15 - c.oxygen) * 0.4 + 1 : 0, 'oxygen budget is about 15s; surface for air before digging blocks to self-rescue')
  add('water-shore-place', c.inWater && c.blocks > 0 ? 2.8 : 0, 'place blocks in water to stair up to shore instead of only swimming for a bank')
  add('dig-reach-eyes', c.digTargetHigh ? 2.4 : 0, 'dig reach is ~4.5 blocks from the eyes; clear leaves before overhead logs')
  add('leaves-decay', c.leavesBlocking ? 1.8 : 0, 'clear connected leaves or wait for decay; if the crosshair is blocked, clear the obstruction first')
  add('night-spawn-light', c.secondsToSpawn != null && c.secondsToSpawn < 300 ? 3 - c.secondsToSpawn / 150 : 0, 'night risk depends on spawn light level and distance back to shelter; safe dusk light can keep working')
  add('night-tradeoff', c.isNight ? 2.2 : 0, 'weigh continuing vs sealing in vs sleeping by death cost and gain; do not always hide')
  add('chest-anchor', c.surplus > 0 ? 2 + Math.min(c.surplus, 32) * 0.05 : 0, 'store surplus in a chest and record contents/coordinates so respawn retrieval avoids re-gathering')
  add('strategy-store-capacity', c.strategyDeath ? 4.5 : 0, 'before a strategic death, store gear by chest capacity and importance; expand to a double chest or craft another if short')
  add('respawn-chest', c.emptyInventory ? 3 : 0, 'with an empty inventory, check info-memory chests and the respawn chest for the backup kit first')
  add('reserve-stock', c.stockGap > 0 ? Math.min(3.5, c.stockGap * 0.1) : 0, 'safety stock for wood/stone/coal/iron/torches/cooked food counts totals; top up gaps opportunistically')
  add('opportunistic-ore', c.nearOre ? 2.6 : 0, 'gather passing ores/animals/crops/drops opportunistically, scored by value minus detour risk')
  add('home-build', c.homeIncomplete && !c.isNight ? 2.3 : 0, 'home = walls/roof/door/bed/chest/farm living circle; by day, weigh building vs food')
  return out.sort((a, b) => b.score - a.score)
}

let _kbSig = ''
function citeKnowledge (skill) { // cite at skill start: log + counters + state, throttled per situation for 60s
  try {
    if (!bot.entity) return null
    const _ctx = kbLiveCtx(skill); const tags = kbSituationTags(_ctx); const cited = kbRetrieve(tags, skill); const checks = kbExecutableChecks(_ctx).slice(0, 5)
    if (!cited.length) return null
    const sig = skill + '|' + tags.sort().join(',')
    globalThis.__knowledgeRetrieval = { skill, tags, cited: cited.map(c => ({ category: c.category, rule: c.rule })), checks, at: new Date().toISOString() }
    memory.knowledgeUse = memory.knowledgeUse || { total: 0, byCategory: {}, lastAt: null }
    if (sig !== _kbSig || Date.now() - (globalThis.__kbLogAt || 0) > 60000) {
      _kbSig = sig; globalThis.__kbLogAt = Date.now()
      memory.knowledgeUse.total++; memory.knowledgeUse.lastAt = globalThis.__knowledgeRetrieval.at
      for (const c of cited) memory.knowledgeUse.byCategory[c.category] = (memory.knowledgeUse.byCategory[c.category] || 0) + 1
      log('[knowledge]', skill, 'tags', tags.join('/'), 'cited', cited.map(c => c.category + ':' + c.rule.slice(0, 40)).join(' | '), 'checks', checks.map(c => c.id + ':' + c.score).join(','))
    }
    return cited
  } catch { return null }
}
function knowledgeBriefLine () { // planner brief: only the most relevant rules for this situation, not all 616
  const k = globalThis.__knowledgeRetrieval
  if (!k || !k.cited.length) return ''
  return `- Relevant guide rules (knowledge base retrieved by situation, skill ${k.skill}, tags ${k.tags.join('/')}): ` + k.cited.map(c => '[' + c.category + '] ' + c.rule).join('; ') + '. Executable checks: ' + (k.checks || []).map(c => c.id + '(' + c.score + ') ' + c.advice).join('; ') + '. This is information and experience for the agent to judge by situation, not a gate.\n'
}

// AWARENESS_V1 (2026-12-15): spatial memory, whole-scene threat + time budget, task feasibility,
// executable rules (rules.json/knowledge.json), situation-keyed experience, goal scoring, planner brief.
// Pure modules in runtime/; awareness.json is runtime-only (git-ignored). Kill switch MUSE_AWARENESS=0,
// rule blocks -> warnings with MUSE_AWARENESS_BLOCK=0, goal scorer MUSE_GOAL_SCORER=off|shadow|on(default正式).
let _awInst = null
function aw () { if (!_awInst) _awInst = require('./runtime/awareness').createAwareness({ file: path.join(__dirname, 'awareness.json'), writeAtomic, log: (...a) => log(...a) }); return _awInst }
function _awPos () { const p = bot.entity.position; return [p.x, p.y, p.z] }
function _awLos (e) { // line of sight from eyes to the mob's eyes; undefined when unknown
  try { const from = bot.entity.position.offset(0, 1.62, 0); const to = e.position.offset(0, (e.height || 1.8) * 0.85, 0); const dir = to.minus(from); const d = dir.norm(); if (d < 1) return true
    const hit = bot.world.raycast(from, dir.normalize(), d, b => b && b.boundingBox === 'block'); return !hit || from.distanceTo(hit.position.offset(0.5, 0.5, 0.5)) >= d - 0.8 } catch { return undefined }
}
function awarenessTick () {
  if (!bot.entity) return null
  const pos = bot.entity.position; const ents = []
  for (const e of Object.values(bot.entities || {})) {
    if (!e || e === bot.entity || !e.position) continue
    const d = e.position.distanceTo(pos); const hostile = HOSTILES.includes(e.name)
    if (hostile ? d > 24 : !(ANIMALS.includes(e.name) && d <= 48)) continue
    ents.push({ name: e.name, pos: [e.position.x, e.position.y, e.position.z], hostile, los: hostile ? _awLos(e) : undefined, vel: e.velocity ? [e.velocity.x, e.velocity.y, e.velocity.z] : undefined, provoked: undefined })
  }
  const armor = [5, 6, 7, 8].filter(i => bot.inventory.slots[i]).length * 4
  return aw().tick({ pos: _awPos(), entities: ents, blocks: nearbyBlocksCached(), blockAt: (x, y, z) => bot.blockAt(new Vec3(x, y, z)),
    self: { hp: bot.health, armor, shield: has('shield'), weapon: ['iron_sword', 'stone_sword', 'iron_axe', 'stone_axe', 'diamond_sword'].some(n => has(n)), inWater: physicallyInWater(), enclosed: isEnclosedNow(), oxygen: bot.oxygenLevel ?? 20 } })
}
function _awOrderSides (p, dirs) { // stable re-order: FSM rank first, remembered hazard 8 blocks out as a penalty (4 hazard = 1 rank)
  try { const k = dirs.map((d, i) => ({ d, k: i + aw().hazardAt([p.x + d[0] * 8, p.y, p.z + d[1] * 8], 8).score / 4 })).sort((a, b) => a.k - b.k); for (let i = 0; i < dirs.length; i++) dirs[i] = k[i].d } catch {}
  return dirs
}
// GOAL_SCORE_V1: score the mid-game branches of mainLoop with their own run conditions as feasibility,
// so the top goal is always one whose branch can run now (no stall). Returns the goal to let first, or null.
function goalScorerTop () {
  let a; try { a = aw() } catch { return null }
  if (!a.enabled || a.goalMode === 'off') return null
  if (a.goalMode === 'shadow' && Date.now() - (globalThis.__gsAt || 0) < 5000) return null
  globalThis.__gsAt = Date.now()
  try {
    const now = Date.now(); const r = foodReserve(); const hasBed = inv().some(i => i.name.endsWith('_bed')) || !!memory.bed
    const baseDone = !!(memory.starterBase && memory.starterBase.done)
    const gate = beginnerOpeningGate(r, hasBed, has('chest') || !!memory.chest, baseDone)
    const run = { food: true, storage: true, iron: true, coal: true, base: true } // NO_THRESHOLD:分支全可行,評分決定
    const known = a.knownFood(_awPos(), 96)
    const ctx = { food: bot.food, edible: countAny(FOODS), foodReserve: r, openingComplete: gate.openingComplete, hasBed, wool: inv().filter(i => i.name.endsWith('_wool')).reduce((x, i) => x + i.count, 0),
      starterBaseDone: baseDone, baseBuildOk: run.base, ironGearDone: ironGearDone(), ironReady: run.iron, ironIngots: count('iron_ingot'), rawIron: count('raw_iron'), hasFurnace: has('furnace'),
      torches: count('torch'), hasStonePick: has('stone_pickaxe'), hasStoneSword: has('stone_sword'), needsStorage: run.storage, chestFeasible: true, freeSlots: freeSlots(),
      secondsToSpawn: nightRisk().secondsToSpawn, knownFoodDist: known.length ? known[0].dist : null, knownSheepDist: (known.find(k => k.what === 'sheep') || {}).dist ?? null,
      feasible: Object.fromEntries(Object.entries(run).map(([g, ok]) => [g, { ok }])) }
    const pick = a.pickGoal(ctx)
    globalThis.__situationDecision = { goal: pick && pick.goal, scores: pick && pick.scores, reason: pick && pick.reason, env: (typeof envTaskScores === 'function' ? envTaskScores().slice(0, 3) : []), nightTradeoff: (typeof nightTradeoff === 'function' ? nightTradeoff() : null), at: new Date().toISOString() } // SITUATION_V1 局勢判斷記錄理由
    if (globalThis.__lastSituationGoal !== globalThis.__situationDecision.goal) { globalThis.__lastSituationGoal = globalThis.__situationDecision.goal; log('[局勢判斷]', JSON.stringify(globalThis.__situationDecision)) }
    if (a.goalMode !== 'on' || !pick || !pick.goal) return null // NO_THRESHOLD
    return pick.goal
  } catch (e) { return null }
}
function awarenessFacts (task) { // live facts for rulebook + feasibility (undefined = unknown, never blocks)
  const r = nightRisk(); const p = bot.entity.position
  const hostile8 = Object.values(bot.entities || {}).filter(e => e && e.position && HOSTILES.includes(e.name) && e.position.distanceTo(p) <= 8).length
  const baseA = memory.base || (memory.starterBase && memory.starterBase.site) || null
  const hourAgo = Date.now() - 3600000
  return {
    pos: _awPos(), hp: bot.health, food: bot.food, oxygen: bot.oxygenLevel ?? 20, y: p.y, underground: p.y < 55 && r.underground,
    edible: countAny(FOODS), cooked: countAny(COOKED_FOODS), rawFood: countAny(RAW_FOOD_ITEMS),
    hasPickaxe: inv().some(i => i.name.endsWith('_pickaxe')), hasStonePickaxe: ['stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'].some(n => has(n)),
    animalsNearby: Object.values(bot.entities || {}).some(e => e && e.position && ANIMALS.includes(e.name) && e.position.distanceTo(p) < 32),
    furnaceAvailable: has('furnace') || !!memory.furnacePlaced || !!(nearbyBlocksCached().furnace), hasFuel: ['coal', 'charcoal', ...LOGS, ...PLANKS].some(n => has(n)) || count('stick') >= 6,
    hasShield: has('shield'), armorPieces: [5, 6, 7, 8].filter(i => bot.inventory.slots[i]).length,
    secondsToSpawn: r.surfaceSpawn ? 0 : r.secondsToSpawn, isNight: isNight(), sheltered: !!(sheltered || isEnclosedNow()), hostileWithin8: hostile8,
    chestDist: memory.chest ? Math.round(p.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z))) : null, planks: countAny(PLANKS),
    inWater: physicallyInWater(), hasBed: inv().some(i => i.name.endsWith('_bed')) || !!memory.bed,
    goalIsFood: ['collectFood', 'huntFood', 'explore'].includes(task) && foodReserve().carryCooked < 4,
    placeableBlocks: countAny(['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS]), freeSlots: freeSlots(),
    deathsLastHour: (memory.lessons || []).filter(l => Date.parse(l.at) > hourAgo).length,
    hasBase: !!baseA, baseDist: baseA ? Math.round(p.distanceTo(new Vec3(baseA.x, baseA.y, baseA.z))) : null,
    nightCapable: (() => { try { return nightCapability().tier >= 3 } catch { return false } })(),
    state: { timeOfDay: bot.time ? bot.time.timeOfDay : 6000, isNight: isNight(), y: p.y, underground: p.y < 55 && r.underground, hp: bot.health,
      biome: (() => { try { const b = bot.blockAt(p); return b && b.biome ? (b.biome.name || '') : '' } catch { return '' } })(),
      stoneGear: has('stone_pickaxe') && has('stone_sword'), ironGear: has('iron_pickaxe') }
  }
}
let _memBakAt = 0
let _saveMemTimer = null
function saveMemory () { // debounce 500ms + async write,不阻塞 event loop;原子 tmp+rename
  if (_saveMemTimer) return
  _saveMemTimer = setTimeout(() => { _saveMemTimer = null; _saveMemoryNow(); try { touchInfoMemory('memory') } catch {} }, 500) // INFO_EVENT_V1:memory.places/錨點/箱子內容一動就更新資訊記憶
}
function _saveMemoryNow () {
  // ATOMIC_WRITE_V1: one write in flight, latest content wins, unique tmp per write (two saves used to share MEMORY_FILE.tmp-pid)
  writeAtomic(MEMORY_FILE, () => JSON.stringify(memory, null, 2), { onDone: err => {
    if (!err && Date.now() - _memBakAt > 60000) { _memBakAt = Date.now(); fs.copyFile(MEMORY_FILE, MEMORY_FILE + '.bak', () => {}) }
  } })
}
// INFO_MEMORY_V1 (2026-12-15 使用者:除了遊戲經驗記憶,多一個資訊記憶檔案專門寫資源/座標,動態更新)
// memory.json=經驗(任務成敗/教訓/技能);info-memory.json=資訊(座標/箱子內容/資源點/動物/村莊/庫存),
// 由 memory.places+錨點欄位動態衍生,saveMemory 時節流同步,原子寫入+.bak,失效標記/過期清理。
// planner 引用:state.infoMemory 摘要 + situation-brief 已知資訊行;agent 引用:infoMemory() 查詢。
const INFO_FILE = path.join(__dirname, 'info-memory.json')
let _infoMem = null; let _infoMemAt = 0; let _infoBakAt = 0
try { _infoMem = JSON.parse(fs.readFileSync(INFO_FILE, 'utf8')) } catch { try { _infoMem = JSON.parse(fs.readFileSync(INFO_FILE + '.bak', 'utf8')) } catch {} }
function _infoAnchor (v) { return v && Number.isFinite(+v.x) ? { x: Math.round(+v.x), y: Math.round(+v.y ?? 0), z: Math.round(+v.z), seenAt: v.seenAt || null, stale: !!v.stale, source: v.source || null } : null }
function buildInfoMemory (now = Date.now()) {
  const pl = memory.places || {}
  const anchors = {}
  for (const [k, v] of Object.entries({ home: pl.home || memory.base, base: memory.base, starterBase: memory.starterBase && memory.starterBase.site, bed: pl.bed || memory.bed, farm: pl.farm || memory.farm, animalPen: pl.animalPen || memory.animalPen, village: pl.village || memory.village, mineEntrance: pl.mineEntrance || memory.mineEntrance, shelter: pl.shelter || memory.shelter, spawn: pl.spawn, respawn: pl.respawn || memory.lastRespawnPos, death: pl.death || memory.lastDeath, respawnChest: pl.respawnChest || memory.respawnChest, tableHome: memory.tableHome, chest: memory.chest })) { const a = _infoAnchor(v); if (a) anchors[k] = a }
  // CHEST_MEMORY_RETRIEVE_V1:合併所有來源箱內容(places/主箱/重生箱/策略存箱),同座標取最新,不因去重丟棄已知內容;附距離
  const _distOf = c => { try { return bot.entity ? Math.round(Math.hypot(c.x - bot.entity.position.x, c.y - bot.entity.position.y, c.z - bot.entity.position.z)) : null } catch { return null } }
  const chests = (typeof chestEntriesMerged === 'function' ? chestEntriesMerged() : []).map(c => ({ x: c.x, y: c.y, z: c.z, contents: c.contents || null, contentsAt: c.contentsAt || null, seenAt: c.seenAt || null, dist: _distOf(c), contentsStale: !c.contents || !(c.contentsAt || c.seenAt) || now - (c.contentsAt || c.seenAt) > 86400000 }))
  // INFO_RESOURCES_V1:recordPlaceMemory 舊格式 {what,pos:[x,y,z],at} 與新格式 {name,x,y,z,seenAt} 都要讀,
  // 否則資源/動物/危險記錄被 list() 濾掉,資訊記憶看不到(使用者問工作台/村莊/神殿是否包含時查出)。
  const list = (arr, ttl) => { const seen = new Map(); for (const e of (Array.isArray(arr) ? arr : [])) { if (!e) continue; const px = e.x ?? (Array.isArray(e.pos) ? e.pos[0] : null); const py = e.y ?? (Array.isArray(e.pos) ? e.pos[1] : 0); const pz = e.z ?? (Array.isArray(e.pos) ? e.pos[2] : null); if (!Number.isFinite(+px) || !Number.isFinite(+pz)) continue; const seenAt = e.seenAt || e.at || null; const item = { kind: e.kind || e.name || e.what || null, name: e.name || e.what || e.kind || null, x: Math.round(+px), y: Math.round(+py || 0), z: Math.round(+pz), count: e.count ?? null, seenAt, stale: !!e.stale || (!!seenAt && now - seenAt > ttl) }; if (seenAt && now - seenAt > ttl * 2) continue; const key = item.name + '@' + item.x + ',' + item.y + ',' + item.z; if (!seen.has(key) || (seenAt || 0) > (seen.get(key).seenAt || 0)) seen.set(key, item) } return [...seen.values()].sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0)).slice(0, 200) }
  const mergeLists = (...arrs) => arrs.flatMap(a => Array.isArray(a) ? a : [])
  // INFO_MEMORY_V2:知道自己有什麼/東西在哪/各種遊戲資訊,隨遊戲動態調整
  let self = null; let inventory = {}; let equipment = {}; let progress = null; let world = null
  try {
    if (typeof bot !== 'undefined' && bot.entity) {
      const pos = bot.entity.position
      self = { pos: [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)], hp: bot.health, food: bot.food, oxygen: bot.oxygenLevel ?? 20, xpLevel: bot.experience ? bot.experience.level : null, heldItem: bot.heldItem ? bot.heldItem.name : null, dimension: bot.game ? bot.game.dimension : null, goal: typeof currentGoal !== 'undefined' ? currentGoal : null }
      for (const i of inv()) inventory[i.name] = (inventory[i.name] || 0) + i.count
      const slot = idx => { const i = bot.inventory.slots[idx]; return i ? { name: i.name, count: i.count, durability: (i.maxDurability && i.durabilityUsed != null) ? i.maxDurability - i.durabilityUsed : null, maxDurability: i.maxDurability || null } : null }
      equipment = { head: slot(5), torso: slot(6), legs: slot(7), feet: slot(8), mainHand: slot(bot.inventory.selectedItem ? 36 + bot.quickBarSlot : 36), offHand: slot(45), tools: inv().filter(i => /_(pickaxe|axe|sword|shovel|hoe)$/.test(i.name) || i.name === 'shield' || i.name === 'bow').map(i => ({ name: i.name, durability: (i.maxDurability && i.durabilityUsed != null) ? i.maxDurability - i.durabilityUsed : null, maxDurability: i.maxDurability || null })) }
      world = { day: bot.time ? Math.floor(bot.time.age / 24000) + 1 : null, timeOfDay: bot.time ? bot.time.timeOfDay : null, isNight: typeof isNight === 'function' ? isNight() : null, raining: !!bot.isRaining, thunder: !!bot.thunderState, biome: (() => { try { const b = bot.blockAt(pos); return b && b.biome ? (b.biome.name || null) : null } catch { return null } })() }
    }
    const adv = typeof readAdvancements === 'function' ? readAdvancements() : null
    progress = { advancements: adv ? { done: adv.doneCount, total: adv.total } : null, deaths: memory.metrics ? memory.metrics.deaths || 0 : 0, strategyDeaths: memory.metrics ? memory.metrics.strategyDeaths || 0 : 0, starterBase: memory.starterBase ? { stage: memory.starterBase.stage || null, done: !!memory.starterBase.done, checklist: memory.starterBase.checklist || null } : null, milestones: { bed: !!memory.bed, farm: !!memory.farm, animalPen: !!memory.animalPen } }
  } catch {}
  // INFO_MEMORY_V3 schema 設計(我自行分類):self自己狀態/inventory背包/equipment裝備耐久/progress進度成就/
  // world時間天氣生物群系/anchors地點錨點/chests箱子內容/resources資源點/animals動物群/villages村莊/
  // dangers危險點/unreachable不可達/stock庫存總量/nearby周邊即時/tasks當前任務/food食物儲備
  let nearby = null; let tasks = null; let food = null
  try {
    if (typeof bot !== 'undefined' && bot.entity) {
      const pos = bot.entity.position
      const ents = Object.values(bot.entities || {}).filter(e => e && e.position && e !== bot.entity).map(e => ({ name: e.name || e.type, dist: +e.position.distanceTo(pos).toFixed(1), pos: [Math.round(e.position.x), Math.round(e.position.y), Math.round(e.position.z)] })).sort((a, b) => a.dist - b.dist)
      nearby = { hostiles: ents.filter(e => typeof HOSTILES !== 'undefined' && HOSTILES.includes(e.name)).slice(0, 10), animals: ents.filter(e => typeof ANIMALS !== 'undefined' && ANIMALS.includes(e.name)).slice(0, 10), blocks: typeof nearbyBlocksCached === 'function' ? nearbyBlocksCached() : null }
      tasks = { goal: typeof currentGoal !== 'undefined' ? currentGoal : null, queue: typeof taskQueue !== 'undefined' ? taskQueue.map(t => t.id || t) : [] }
      food = typeof foodReserve === 'function' ? foodReserve() : null
      for (const a of Object.values(anchors)) a.dist = Math.round(Math.hypot(a.x - pos.x, a.y - pos.y, a.z - pos.z))
    }
  } catch {}
  const _out = { version: 4, kind: 'info-memory', updatedAt: new Date(now).toISOString(),
    _schema: { self: '位置/血量/飽食/氧氣/經驗/手持/維度/目標', inventory: '背包物品總量', equipment: '盔甲主副手工具耐久', progress: '成就/死亡/基地階段/里程碑', world: '天數/時間/晝夜/天氣/生物群系', anchors: '家基地床農場礦洞庇護重生死亡箱子座標+距離', chests: '箱子座標內容新鮮度', resources: '礦物樹木等資源點(7天失效)', workstations: '工作台熔爐附魔台鐵砧釀造台等工作站座標', structures: '村莊神殿遺跡要塞傳送門刷怪籠等結構線索座標', crops: '作物漿果甘蔗西瓜南瓜乾草等食物資源點', water: '水源與熔岩位置(農場/釣魚/危險)', animals: '動物群位置(1小時失效)', villages: '村莊位置(村民/鐘/床/工作站群聚推定)', dangers: '危險點(1天失效)', unreachable: '不可達點(15分鐘失效)', stock: '箱子庫存總量', nearby: '周邊敵對動物方塊即時快照', tasks: '當前目標與佇列', food: '食物儲備' },
    nearby, tasks, food,
    note: '資訊記憶:自己有什麼(背包/裝備耐久)、東西在哪(錨點/箱子內容/資源動物危險)、進度成就、位置、時間天氣,動態更新;經驗記憶在 memory.json。stale=可能失效,引用前 agent 自行判斷。',
    self, inventory, equipment, progress, world,
    anchors, chests,
    resources: list(mergeLists(pl.resources, pl.gathered), 7 * 86400000),
    workstations: list(mergeLists(pl.workstations, (pl.salvage || []).filter(e => /crafting_table|furnace|smoker|enchanting_table|anvil|brewing_stand|grindstone|smithing_table|stonecutter|cartography_table|fletching_table|loom|lectern|composter|cauldron|bell/.test(e.what || e.name || ''))), 30 * 86400000),
    structures: list(pl.structures, 90 * 86400000),
    crops: list(pl.crops, 3 * 86400000),
    water: list(pl.water, 30 * 86400000),
    animals: list(mergeLists(pl.animals, pl.herds), 3600000),
    villages: list(mergeLists(pl.villages, pl.village), 30 * 86400000),
    dangers: list(mergeLists(pl.dangers, pl.danger), 86400000),
    unreachable: list(pl.unreachable, 900000),
    stock: { chestContents: (typeof allChestContents === 'function' ? allChestContents() : memory.chestContents) || null, chestAt: memory.chestAt || null, chestKnownContents: chests.filter(c => c.contents).length, chestTotal: chests.length },
    counts: {} }
  _out.counts = { anchors: Object.keys(anchors).length, chests: chests.length, resources: _out.resources.length, workstations: _out.workstations.length, structures: _out.structures.length, crops: _out.crops.length, water: _out.water.length, animals: _out.animals.length, villages: _out.villages.length, structuresTotal: _out.structures.length }
  return _out
}
function syncInfoMemory (force = false) {
  const now = Date.now(); if (!force && now - _infoMemAt < 5000) return _infoMem
  _infoMemAt = now
  try { _infoMem = buildInfoMemory(now); _infoMem.update = { mode: 'event-driven', reasons: [..._infoDirtyReasons], stats: { ..._infoStats } }; _infoDirtyReasons.clear(); writeAtomic(INFO_FILE, () => JSON.stringify(_infoMem, null, 2), { onDone: err => { if (!err && now - _infoBakAt > 60000) { _infoBakAt = now; fs.copyFile(INFO_FILE, INFO_FILE + '.bak', () => {}) } } }) } catch {}
  return _infoMem
}

// INFO_EVENT_V1 (2026-12-15 使用者:動到就要更新記憶) 事件驅動:一有變化就 touch,250ms 合併、
// 一般事件最短寫入間隔 1s 防寫爆,緊急事件(死亡/重生/開箱/成就/目標)立即 flush。
// 觸發清單:背包變化(updateSlot/playerCollect/簽名)、裝備耐久(簽名含耐久)、手持切換、
// 位置移動(每4格/forcedMove)、血量飽食氧氣經驗(health/experience+簽名)、開箱存取(windowOpen/Close)、
// 死亡/重生/維度、成就(訊息+adv檔mtime)、資源動物危險發現(entitySpawn/Gone、recordPlaceMemory、
// 重要方塊blockUpdate)、目標/佇列變化(setGoal+簽名)、天氣晝夜(rain+簽名)、memory.places(saveMemory)。
const _infoDirtyReasons = new Set()
const _infoStats = { touches: 0, flushes: 0, coalesced: 0, lastFlushAt: null, lastReasons: [] }
let _infoFlushTimer = null; let _infoLastFlushAt = 0
function touchInfoMemory (reason, urgent = false) {
  _infoStats.touches++
  if (_infoDirtyReasons.has(reason)) _infoStats.coalesced++
  _infoDirtyReasons.add(reason)
  if (_infoFlushTimer) { if (!urgent) return; clearTimeout(_infoFlushTimer); _infoFlushTimer = null }
  const wait = urgent ? 10 : Math.max(250, 1000 - (Date.now() - _infoLastFlushAt))
  _infoFlushTimer = setTimeout(() => {
    _infoFlushTimer = null; _infoLastFlushAt = Date.now(); _infoStats.flushes++
    _infoStats.lastFlushAt = new Date().toISOString(); _infoStats.lastReasons = [..._infoDirtyReasons]
    try { syncInfoMemory(true) } catch {}
  }, wait)
  if (_infoFlushTimer.unref) _infoFlushTimer.unref()
}
function _infoSignature () {
  if (!bot.entity) return null
  const pos = bot.entity.position
  const invSig = inv().map(i => i.name + ':' + i.count + ':' + (i.maxDurability && i.durabilityUsed != null ? i.maxDurability - i.durabilityUsed : '')).sort().join(',')
  const armorSig = [5, 6, 7, 8, 45].map(idx => { const i = bot.inventory.slots[idx]; return i ? i.name + ':' + (i.maxDurability && i.durabilityUsed != null ? i.maxDurability - i.durabilityUsed : '') : '-' }).join(',')
  return {
    pos: [Math.floor(pos.x / 4), Math.floor(pos.y / 4), Math.floor(pos.z / 4)].join(','),
    vitals: [Math.round((bot.health || 0) * 2) / 2, bot.food, bot.oxygenLevel ?? 20].join(','),
    xp: bot.experience ? bot.experience.level + ':' + bot.experience.points : '',
    held: bot.heldItem ? bot.heldItem.name : '',
    dim: bot.game ? bot.game.dimension : '',
    goal: currentGoal, queue: taskQueue.map(t => t.id || t).join('>'),
    inv: invSig, armor: armorSig,
    weather: (bot.isRaining ? 'rain' : '') + (bot.thunderState ? 'thunder' : ''),
    phase: bot.time ? Math.floor(bot.time.timeOfDay / 1000) : ''
  }
}
let _infoSig = null; let _advMtime = 0
setInterval(() => { // 簽名比對:事件沒覆蓋到的變化(耐久/氧氣/佇列/晝夜)一變就 touch
  try {
    const sig = _infoSignature(); if (!sig) return
    if (_infoSig) { const changed = Object.keys(sig).filter(k => sig[k] !== _infoSig[k]); if (changed.length) touchInfoMemory('sig:' + changed.join('+')) }
    _infoSig = sig
    const advFile = globalThis.__advFile
    if (advFile) { const mt = fs.statSync(advFile).mtimeMs; if (_advMtime && mt !== _advMtime) { _advAt = 0; touchInfoMemory('advancement', true) } _advMtime = mt }
  } catch {}
}, 500).unref?.()
try {
  if (bot.inventory && bot.inventory.on) bot.inventory.on('updateSlot', () => touchInfoMemory('inventory'))
  bot.on('heldItemChanged', () => touchInfoMemory('held'))
  bot.on('playerCollect', () => touchInfoMemory('collect'))
  bot.on('health', () => touchInfoMemory('vitals'))
  bot.on('experience', () => touchInfoMemory('xp'))
  bot.on('move', () => touchInfoMemory('pos'))
  bot.on('forcedMove', () => touchInfoMemory('pos', true))
  bot.on('rain', () => touchInfoMemory('weather'))
  bot.on('windowOpen', () => touchInfoMemory('container-open', true))
  bot.on('windowClose', () => touchInfoMemory('container-close', true))
  bot.on('death', () => touchInfoMemory('death', true))
  bot.on('respawn', () => touchInfoMemory('respawn', true))
  bot.on('message', m => { try { const t = m.toString(); if (/advancement|進度|成就/.test(t)) { _advAt = 0; touchInfoMemory('advancement', true) } } catch {} })
  const _interestingBlock = /chest|barrel|bed|furnace|smoker|crafting_table|enchanting_table|anvil|brewing_stand|grindstone|smithing_table|stonecutter|cartography_table|fletching_table|loom|lectern|composter|cauldron|bell|_ore|spawner|wheat|carrots|potatoes|beetroots|sugar_cane|melon|pumpkin|hay_block|cocoa|bamboo|bee_nest|beehive|water|lava|mossy_|chiseled_|cracked_|prismarine|sea_lantern|end_portal|nether_portal|respawn_anchor|beacon|conduit|lodestone/
  bot.on('blockUpdate', (oldB, newB) => { try { const n = (newB && newB.name) || (oldB && oldB.name) || ''; if (_interestingBlock.test(n)) touchInfoMemory('block:' + n) } catch {} })
  const _nearEnt = e => { try { return e && e.position && bot.entity && e.position.distanceTo(bot.entity.position) < 48 && (HOSTILES.includes(e.name) || ANIMALS.includes(e.name) || e.name === 'villager') } catch { return false } }
  bot.on('entitySpawn', e => { if (_nearEnt(e)) touchInfoMemory('entity:' + e.name) })
  bot.on('entityGone', e => { if (_nearEnt(e)) touchInfoMemory('entity-gone:' + e.name) })
} catch {}
function infoMemorySummary () { const i = syncInfoMemory(); if (!i) return null; const a = Object.entries(i.anchors).map(([k, v]) => k + ' ' + v.x + ',' + v.y + ',' + v.z + (v.stale ? '(stale?)' : '')).join('; '); const fmt = arr => (arr || []).slice(0, 12).map(e => e.name + ' ' + e.x + ',' + e.y + ',' + e.z + (e.stale ? '(stale?)' : '')); return { updatedAt: i.updatedAt, update: i.update || null, self: i.self || null, inventory: i.inventory || {}, equipment: i.equipment || {}, progress: i.progress || null, world: i.world || null, counts: i.counts, anchors: a, chests: i.chests.map(c => c.x + ',' + c.y + ',' + c.z + (c.contents ? ' ' + JSON.stringify(c.contents) : ' contents unknown') + (c.contentsStale ? '(contents may be stale)' : '')), workstations: fmt(i.workstations), structures: fmt(i.structures), crops: fmt(i.crops), water: fmt(i.water), villages: fmt(i.villages), resources: fmt(i.resources), animals: fmt(i.animals) } }

// RENDER_FIX_V1:死亡數下限獨立持久檔,記憶遺失也不歸零;front 顯示取 max(memory,下限)
const DEATHS_FLOOR_FILE = path.join(__dirname, 'deaths-floor.json')
function readDeathsFloor () { try { const d = JSON.parse(fs.readFileSync(DEATHS_FLOOR_FILE, 'utf8')); return typeof d.deaths === 'number' ? d.deaths : 0 } catch { return 0 } }
function writeDeathsFloor () { writeAtomic(DEATHS_FLOOR_FILE, JSON.stringify({ deaths: memory.metrics.deaths, at: new Date().toISOString() })) } // ATOMIC_WRITE_V1
const SKILLS = {
  gatherWood: { requires: 'trees nearby', provides: 'logs' },
  craftChain: { requires: 'logs/planks/cobblestone', provides: 'tools and crafting table' },
  mineStone: { requires: 'wooden pickaxe or better', provides: 'cobblestone' },
  huntFood: { requires: 'adult animals nearby, keep breeders', provides: 'raw meat/food income' },
  collectFood: { requires: 'safe daytime or cooking/storing inside shelter', provides: 'cooked food carry 4 + chest 8 (hunt/fish/gather/farm/ranch/cook/store)' },
  getWoolBed: { requires: 'sheep, or 3 wool + 3 planks', provides: 'bed and respawn point' },
  cookFood: { requires: 'furnace + raw food + fuel', provides: 'cooked food' },
  // Adapted from Voyager public skill library trial3 (MIT, commit 55e45a8): mineThreeIronOre/smeltRawIron/craftShield/craftIronPickaxe
  mineIron: { requires: 'stone pickaxe + exposed iron ore', provides: 'raw iron' },
  smeltIron: { requires: 'furnace + raw iron + fuel', provides: 'iron ingots' },
  craftIronGear: { requires: 'iron ingots + sticks/planks', provides: 'iron pickaxe/iron sword/shield' },
  // Adapted from Mindcraft modes reflex design: unstuck escape
  escapeEnclosed: { requires: 'daytime', provides: 'exit enclosed space' },
  nightShelter: { requires: 'blocks or natural cover', provides: 'safe night' },
  explore: { requires: 'daytime', provides: 'new terrain info' },
  staircaseMine: { requires: 'stone pickaxe + food + torches', provides: 'underground iron/coal' },
  farmStart: { requires: 'seeds + hoe + dirt near water', provides: 'wheat farm' },
  animalPen: { requires: '8+ fences', provides: 'animal pen' },
  treehouse: { requires: '16+ planks', provides: 'treehouse platform main structure' },
  // Mindcraft skills.equip/discard/putInChest/takeFromChest + Voyager equipIron*/equipShield/openChest, adapted
  organizeInventory: { requires: 'items in inventory', provides: 'armor worn + hotbar layout + stack tidying + chest access' },
  // Skill-pack/Mindcraft gaps adapted (2026-12-13)
  farmCycle: { requires: 'farm + mature crops', provides: 'harvest + replant + food' },
  breedAnimals: { requires: '2 same-species animals + feed', provides: 'bred juveniles' },
  tradeVillager: { requires: 'villager + emeralds or trade goods', provides: 'villager trade supplies' },
  enchantGear: { requires: 'enchanting table + lapis + XP levels', provides: 'enchanted gear' },
  // Mindcraft skills.js building blocks (MIT, adapted to existing functions, 2026-12-13 harness optimization)
  mineCoal: { requires: 'stone pickaxe + exposed coal ore', provides: 'coal fuel/torches' },
  placeTorch: { requires: 'torch, or coal + stick', provides: 'lighting' },
  collectSeeds: { requires: 'grass', provides: 'wheat seeds' },
  buildNetherPortal: { requires: '10 obsidian + flint and steel', provides: 'nether portal frame' },
  unstuck: { requires: 'trapped/underground', provides: 'escape back to surface' },
  returnBase: { requires: 'base/bed coordinates in memory', provides: 'back at base' },
  pillarUp: { requires: 'pillar blocks', provides: 'pillar-up escape/lookout' },
  // Building blocks completed to 43 (2026-12-13 vs Kradle 43 skills): existing functions whitelisted + new blocks
  bridgeSneak: { requires: 'blocks + safe health', provides: 'sneak-bridge forward' },
  scanVillage: { requires: 'near a village', provides: 'villager/workstation/bed coordinate memory' },
  farmAutomation: { requires: 'farm', provides: 'lighting + fence check, then harvest' },
  dragonFight: { requires: 'gear info for judging (bow/arrows/slow falling/hp)', provides: 'ender dragon fight (agent decides)' },
  eat: { requires: 'food in inventory', provides: 'hunger restored' },
  sleep: { requires: 'bed reachable + night', provides: 'skip night + respawn point' },
  collectDrops: { requires: 'drops nearby', provides: 'drops picked into inventory' },
  equipArmor: { requires: 'armor/shield in inventory', provides: 'best armor worn + offhand shield' },
  discardJunk: { requires: 'excess junk in inventory', provides: 'inventory space freed' },
  chestStore: { requires: 'base chest reachable', provides: 'store valuables / retrieve backup' },
  respawnChest: { requires: 'respawn anchor info + chest/planks, or empty inventory retrieving kit', provides: 'respawn supply chest: store backup kit / retrieve on respawn' }, // RESPAWN_CHEST_V1
  escapeWater: { requires: 'in water', provides: 'swim to surface / get ashore' },
  scanSurroundings: { requires: 'none', provides: 'surrounding entity/block scan memory' },
  returnBed: { requires: 'bed coordinates in memory', provides: 'back at bed' },
  sealShelter: { requires: 'pillar blocks', provides: 'sealed shelter' },
  craftTorches: { requires: 'coal/charcoal + sticks', provides: 'torch resupply' },
  starterBase: { requires: 'daytime + hp>=12 + stone tools', provides: 'sealed hut/door/bed/table/furnace/chest/torches/food backup' }
}
const BLOCKS43 = ['gatherWood','craftChain','mineStone','huntFood','getWoolBed','cookFood','mineIron','smeltIron','craftIronGear','escapeEnclosed','nightShelter','explore','staircaseMine','farmStart','animalPen','treehouse','organizeInventory','farmCycle','breedAnimals','tradeVillager','enchantGear','mineCoal','placeTorch','collectSeeds','buildNetherPortal','unstuck','returnBase','pillarUp','bridgeSneak','scanVillage','farmAutomation','dragonFight','eat','sleep','collectDrops','equipArmor','discardJunk','chestStore','escapeWater','scanSurroundings','returnBed','sealShelter','craftTorches','starterBase','collectFood']
// ===== PARALLEL_ACTIONS_V1 parallel/mutex action knowledge (2026-12-14) =====
// Parallel: move+eat (slows, does not stop), move+switch main hand, float (jump)+eat,
// background smelting+side task, dig+vigilance scan, move+pre-plan.
// Mutex: craft/furnace/chest window open, bow draw, shield raise, attack, eat, dig --
// they share the main-hand use state or a window and cancel/misalign each other.
const PARALLEL_ACTIONS = {
  canParallel: [
    ['move', 'eat', 'eating while moving only slows down; does not clear pathfinder/direction keys'],
    ['move', 'equip', 'switch main-hand tool/food while moving; ready to act on arrival'],
    ['float', 'eat', 'hold jump to float while eating, head stays above water; low oxygen/head submerged -> get ashore first'],
    ['smeltWait', 'sideTask', 'smelting/cooking runs in the furnace background; while waiting do eat/tidy/place torches/2x2-craft resupply/look around/pick up, never idle-wait'],
    ['dig', 'vigilance', 'scan for hostiles every 500ms while digging; at <=8 blocks stop digging and hand over to combat reflex'],
    ['move', 'plan', 'pre-plan the next step and pre-select tools while moving']
  ],
  mutex: [
    ['craftWindow', 'move/eat/attack/bowDraw/shieldRaise', 'with a craft/furnace/chest window open, do not move/eat/attack; close the window first'],
    ['bowDraw', 'eat/shieldRaise/attack', 'drawing a bow occupies the main-hand use state'],
    ['shieldRaise', 'eat/bowDraw/attack', 'raised shield occupies the use state; lower it before eating/shooting/swinging'],
    ['attack', 'eat/bowDraw/shieldRaise', 'swinging and item use are mutually exclusive'],
    ['eat', 'equip/dig/craftWindow', 'eating occupies the main hand; finish before switching tools/digging/crafting'],
    ['dig', 'eat/equip', 'do not switch hands or eat while digging; stop digging first']
  ],
  plannerRules: [
    'waiting tasks (smeltIron/cookFood/circuit-breaker cooldown) always fill productiveWait side tasks; never sleep-idle in the schedule',
    'eat may be queued while moving/floating, no need to stop first; oxygen<=16 or head submerged -> escapeWater ashore before eating',
    'crafting/opening chests/furnace handling is mutex with combat actions; do not plan crafting while fighting/eating in one batch',
    'digging tasks carry their own vigilance; the planner need not add scan filler'
  ]
}
const HAND_USE_ACTIONS = ['eat', 'bowDraw', 'shieldRaise', 'attack', 'dig']
function parallelVerdict (a, b) {
  if (a === b) return 'mutex'
  const pair = [a, b].sort().join('+')
  const ok = ['eat+move', 'equip+move', 'eat+float', 'sideTask+smeltWait', 'dig+vigilance', 'move+plan']
  if (ok.includes(pair)) return 'parallel'
  if (a === 'craftWindow' || b === 'craftWindow') return 'mutex'
  if (HAND_USE_ACTIONS.includes(a) && HAND_USE_ACTIONS.includes(b)) return 'mutex'
  if ((a === 'eat' && b === 'equip') || (a === 'equip' && b === 'eat')) return 'mutex'
  return 'sequential'
}
let handUseBusy = '' // eat/bowDraw/shieldRaise/attack/dig/craftWindow:主手使用狀態互斥閘
function windowOpenNow () { try { return !!bot.currentWindow } catch { return false } }
// 審計0555:放置方塊時參考面是工作台/熔爐/箱子,未潛行右鍵會開啟視窗而非放置;
// 視窗無人關閉後 equipBest 互斥永久擋切手(21:55起33次/4分鐘),2x2合成格錯位、cookFood 未手持 furnace、柱高墊 dirt 全失敗,bot 困地下。
// 修復:placeAt 潛行放置防誤開 + 視窗開啟時刻追蹤 + 逾時未關自動回收(合成交易進行中 handUseBusy=craftWindow 不回收)。
let windowOpenedAt = 0; let windowOpenedType = ''
try {
  bot.on('windowOpen', w => { windowOpenedAt = Date.now(); windowOpenedType = (w && w.type) || ''; log('[視窗] 開啟', windowOpenedType) })
  bot.on('windowClose', () => { if (windowOpenedAt) log('[視窗] 關閉', windowOpenedType, '開啟', Math.round((Date.now() - windowOpenedAt) / 1000), 's'); windowOpenedAt = 0; windowOpenedType = '' })
} catch {}
async function closeStaleWindow (reason, maxAgeMs = 20000) {
  if (!windowOpenNow() || handUseBusy === 'craftWindow') return false
  const age = windowOpenedAt ? Date.now() - windowOpenedAt : maxAgeMs + 1
  if (age <= maxAgeMs) return false
  log('[視窗回收] 逾時未關', windowOpenedType || (bot.currentWindow && bot.currentWindow.type) || '?', Math.round(age / 1000), 's 原因=', reason)
  try { await bot.closeWindow(bot.currentWindow) } catch {}
  await sleep(200)
  return !windowOpenNow()
}
setInterval(() => { if (started && bot.entity && bot.health > 0) closeStaleWindow('watchdog', 30000).catch(() => {}) }, 5000)
// IRON_STORAGE_V1:挖鐵/儲物優先級。舊版 starterBase未完成+食物<8 兩道門把鐵器排到永遠到不了
// (starter 49次多因無羊失敗、hunt 13/130食物湊不到8),mineIron只找露天礦6秒失敗,
// chest在舊基地(-65,947)距現址>100格,findBaseChest遠距直接null永不放新箱,cobble103全背身上。
function ironGearDone () { return has('shield') && has('iron_pickaxe') && has('iron_chestplate') }
function ironReady () { return true } // NO_THRESHOLD:挖鐵資格門刪除
// CHEST_MEMORY_RETRIEVE_V1 (2026-12-15 使用者:物資保存位置知道嗎,看它好像沒有去拿)
// 缺口:開箱只寫單一 memory.chestContents,places.chests 內容不更新(5箱3箱未知),
// chestCount 只算單箱(其他箱熟食/煤/火把全當0),findBaseChest 只去最近認領箱不依內容選箱。
// 修:每箱內容逐箱記錄+合併所有來源+庫存跨箱加總+依需求內容/距離/新鮮度評分選取回箱。
function chestEntriesMerged () {
  const map = new Map()
  const add = (pos, contents, at, extra = {}) => {
    if (!pos || !Number.isFinite(pos.x)) return
    const k = pos.x + ',' + pos.y + ',' + pos.z
    const cur = map.get(k) || { x: pos.x, y: pos.y, z: pos.z, contents: null, contentsAt: null, seenAt: null }
    const t = at ? (typeof at === 'number' ? at : Date.parse(at) || 0) : 0
    if (contents && t >= (cur.contentsAt || 0)) { cur.contents = contents; cur.contentsAt = t || cur.contentsAt }
    if (t > (cur.seenAt || 0)) cur.seenAt = t
    Object.assign(cur, extra); map.set(k, cur)
  }
  for (const c of ((memory.places && memory.places.chests) || [])) add(c, c.contents || null, c.contentsAt || c.seenAt, c.strategyDeposit ? { strategyDeposit: true } : {})
  if (memory.chest) add(memory.chest, memory.chestContents || null, memory.chestAt)
  const rc = memory.respawnChest || (memory.places && memory.places.respawnChest)
  if (rc) add(rc, memory.respawnChestContents || null, memory.respawnChestAt, { respawnChest: true })
  const sd = memory.strategyDeath
  if (sd && sd.deposited && !sd.retrievedAt && sd.contents) {
    const targets = (Array.isArray(sd.chests) && sd.chests.length ? sd.chests : (sd.chest ? [sd.chest] : []))
    if (targets.length === 1) add(targets[0], sd.contents, sd.at, { strategyDeposit: true })
    else targets.forEach(t => add(t, null, sd.at, { strategyDeposit: true }))
  }
  return [...map.values()]
}
function allChestContents () {
  const out = {}
  for (const c of chestEntriesMerged()) if (c.contents) for (const [n, v] of Object.entries(c.contents)) out[n] = (out[n] || 0) + v
  return out
}
function recordChestContents (pos, contents) {
  if (!pos || !Number.isFinite(pos.x)) return
  const now = Date.now()
  memory.places = memory.places || {}; memory.places.chests = Array.isArray(memory.places.chests) ? memory.places.chests : []
  // 先保留舊主箱內容進 places,切換主箱不得遺失其他箱已知內容
  if (memory.chest && !(memory.chest.x === pos.x && memory.chest.y === pos.y && memory.chest.z === pos.z) && memory.chestContents) {
    let old = memory.places.chests.find(c => c.x === memory.chest.x && c.y === memory.chest.y && c.z === memory.chest.z)
    if (!old) { old = { x: memory.chest.x, y: memory.chest.y, z: memory.chest.z }; memory.places.chests.push(old) }
    if (!old.contents) { old.contents = memory.chestContents; old.contentsAt = memory.chestAt ? Date.parse(memory.chestAt) : now; old.seenAt = old.contentsAt }
  }
  let e = memory.places.chests.find(c => c.x === pos.x && c.y === pos.y && c.z === pos.z)
  if (!e) { e = { x: pos.x, y: pos.y, z: pos.z }; memory.places.chests.push(e) }
  e.contents = contents || {}; e.contentsAt = now; e.seenAt = now; e.stale = false
  memory.chest = { x: pos.x, y: pos.y, z: pos.z }; memory.chestContents = contents || {}; memory.chestAt = new Date(now).toISOString()
  saveMemory(); try { touchInfoMemory('chest-contents') } catch {}
}
function chestRetrieveDecision (chests, needs, fromPos) {
  const scored = (chests || []).map(c => {
    const dist = fromPos ? Math.hypot(c.x - fromPos.x, c.y - fromPos.y, c.z - fromPos.z) : 999
    let useful = 0; const hits = []
    if (c.contents) for (const [n, need] of Object.entries(needs || {})) {
      const have = c.contents[n] || 0; if (!have || !need.want) continue
      useful += Math.min(have, need.want) * need.weight; hits.push(n + 'x' + Math.min(have, need.want))
    }
    const ageH = c.contentsAt ? (Date.now() - c.contentsAt) / 3600000 : 999
    const staleFactor = c.contents ? Math.max(0.4, 1 - ageH / 72) : 1
    const explore = c.contents ? 0 : Math.max(0, 3 - dist * 0.05)
    return { ...c, dist: +dist.toFixed(1), useful: +(useful * staleFactor).toFixed(1), hits, score: +(useful * staleFactor + explore - dist * 0.3).toFixed(1) }
  }).sort((a, b) => b.score - a.score)
  return { best: scored[0] || null, scored }
}
function chestCount (name) { return allChestContents()[name] || 0 }
function isBabyAnimal (e) { const m = e && e.metadata; const v = m && m[16]; return typeof v === 'number' ? v < 0 : !!(v && typeof v.value === 'number' && v.value < 0) }
function adultAnimalCounts (radius = 48) {
  const out = {}
  try { for (const e of Object.values(bot.entities || {})) if (e && ANIMALS.includes(e.name) && e.position && bot.entity && e.position.distanceTo(bot.entity.position) <= radius && !isBabyAnimal(e)) out[e.name] = (out[e.name] || 0) + 1 } catch {}
  return out
}
function foodReserve () {
  const carryCooked = countAny(COOKED_FOODS)
  const chestCooked = COOKED_FOODS.reduce((a, n) => a + chestCount(n), 0)
  const carryRaw = countAny(RAW_FOOD_ITEMS)
  const chestRaw = RAW_FOOD_ITEMS.reduce((a, n) => a + chestCount(n), 0)
  const seeds = Object.fromEntries(Object.entries(SEED_RESERVE).map(([n, keep]) => [n, { have: count(n), keep, ok: count(n) >= keep }]))
  const deficitCarry = Math.max(0, FOOD_TARGET.carry - carryCooked)
  const deficitChest = Math.max(0, FOOD_TARGET.chest - chestCooked)
  const hunger = typeof bot.food === 'number' ? bot.food : 20
  const localMineOk = true; const deepMineOk = true // NO_THRESHOLD
  let nextAction = '食物達標,主線推進'
  if (carryRaw > 0) nextAction = '先烹飪全部生食,再存箱調節'
  else if (deficitCarry > 0 && chestCooked > 0) nextAction = '先開箱補身上熟食到8'
  else if (deficitCarry > 0) nextAction = '狩獵/釣魚/採集/農耕補身上熟食到8'
  else if (deficitChest > 0) nextAction = '繼續收集烹飪,超額熟食存箱到16'
  return { target: { ...FOOD_TARGET }, carryCooked, chestCooked, carryRaw, chestRaw,
    deficitCarry, deficitChest, deficitScore: deficitCarry * 2 + deficitChest,
    secure: deficitCarry === 0 && deficitChest === 0, seeds,
    seedReserveOk: Object.values(seeds).every(x => x.ok),
    farm: !!memory.farm, animalPen: !!memory.animalPen,
    chestKnown: !!memory.chest, chestAt: memory.chestAt || null,
    expedition: { localMineOk, deepMineOk, carryOk: carryCooked >= FOOD_TARGET.carry },
    nextAction }
}
// STRATEGY_DEATH_V1+BREAD_CHAIN_V1 純決策(可測):死亡不扣分,低血無食硬撐期望值低時存箱後重置換滿血
function strategyDeathDecision (s) {
  const blockers = []; const reasons = []
  const starving = s.cooked === 0 && s.rawEdible === 0 && s.chestCooked === 0
  if (s.hp <= 8 && starving) reasons.push('hp<=8且無任何食物回血')
  else if (s.food <= 4 && starving) reasons.push('food<=4且無任何食物')
  else if (s.hp <= 12 && s.food <= 6 && starving) reasons.push('hp<=12+food<=6且無食物,回血無望')
  const risks = []
  if (s.nearQuickFood) risks.push('附近有快速食物可先吃')
  if (!s.lowValue && (!s.chestKnown || s.chestDist > 48)) risks.push('背包有貴重物且箱遠,重置可能掉裝備')
  if (s.hostileNear) risks.push('附近有敵對')
  if (s.inWater) risks.push('水中')
  // audit1855死亡#76:舊fallback hp<=12或food<=6即eligible,hp12/food20且生牛肉x5仍自殺全裝掉;只准真無任何食物(starving)才重置
  return { eligible: reasons.length > 0, reasons, blockers, risks }
}
// STRATEGY_DEATH_STORE_V2 (2026-12-15 使用者:策略死亡先存放物資;21:30 hp1.8石工具全套+煤29
// 目標只寫策略死亡重置,觀眾看不出先存;且遠箱58格夜行冒險,重生後重置迴圈還繼續)
// 連續效用權衡非01:價值高必存(就近放箱/去最近箱/存不了中止不自殺),低價值不拖時間。
function strategyStoreDecision (s = {}) {
  const value = Math.max(0, s.value || 0)
  const chestDist = s.chestDist == null ? 999 : s.chestDist
  const hp = s.hp == null ? 20 : s.hp
  const hostileDist = s.hostileDist == null ? 999 : s.hostileDist
  const risk = (hp <= 4 ? 14 : hp <= 8 ? 7 : 0) + (hostileDist <= 8 ? 12 : hostileDist <= 16 ? 5 : 0) + (s.night ? 5 : 0)
  const travelCost = chestDist >= 999 ? 999 : chestDist * 0.45 + risk * Math.min(1, chestDist / 40)
  // STRATEGY_STORE_CAPACITY_V3 (2026-12-15 使用者:看箱子大小與重要程度,不只放最重要的;
  // 箱子只要8木材就能做,有需要的物資不用重新收集) 保留價值含重收集時間成本,
  // 就近做箱便宜時連中低價值建材/材料也全存;跳過只限存箱成本高(遠箱+做不了箱+危險)。
  const preserved = value * 1.6 // 重收集時間:原木/煤/石材/種子重採比價值數字貴
  const placeCost = s.canPlaceChest ? 2.5 + Math.max(0, Math.min(30, (s.retrieveDist == null ? 60 : s.retrieveDist) * 0.12)) : 999
  const utilities = {
    store_nearest: +(preserved - travelCost).toFixed(2),
    place_chest: +(preserved - placeCost).toFixed(2),
    skip_low: 0,
    abort_no_store: -3
  }
  let action
  if ((((s.valuableCount || 0) === 0 && value < 12) || value < 3) && chestDist > 10 && !s.canPlaceChest) action = 'skip_low' // 泥土圓石木棍級且存箱成本高:不拖時間冒險;做得了箱就全存
  else {
    const opts = [['store_nearest', utilities.store_nearest], ['place_chest', utilities.place_chest], ['abort_no_store', utilities.abort_no_store]]
    if (value < 8) opts.push(['skip_low', utilities.skip_low]) // 中低價值 agent 可權衡放棄;貴重套裝不准跳過存箱
    action = opts.sort((a, b) => b[1] - a[1])[0][0]
  }
  const reason = '物資價值' + value.toFixed(1) + ' 最近箱' + (chestDist >= 999 ? '無' : Math.round(chestDist) + '格') +
    ' 可就近放箱=' + !!s.canPlaceChest + ' hp=' + hp + ' 敵距=' + (hostileDist >= 999 ? '無' : Math.round(hostileDist)) +
    ' 效用存箱' + utilities.store_nearest + '/放箱' + utilities.place_chest + '/跳過' + utilities.skip_low + '/中止' + utilities.abort_no_store
  return { action, value: +value.toFixed(2), utilities, reason }
}
// STRATEGY_STORE_CAPACITY_V3 純函式:依重要程度排序+箱容量規劃(可測)
// 重要程度=單位價值(deathCostDecision)+重製素材加成;容量足夠全存,
// 不夠先存最重要的,溢出量決定要擴幾箱(雙箱+27格/新箱27格,8木板一箱)。
function strategyItemImportance (name) {
  let v = deathCostDecision([{ name, count: 1 }]).itemValue
  if (/_seeds$/.test(name) || ['wheat', 'sugar_cane', 'bone_meal', 'string', 'flint', 'leather', 'feather'].includes(name)) v += 0.5 // 種源/合成素材重收集貴
  if (name.endsWith('_log') || name.endsWith('_planks') || ['stick', 'torch', 'coal', 'charcoal', 'cobblestone', 'dirt'].includes(name)) v += 0.3 // 建材/燃料/墊高料日常消耗
  if (['crafting_table', 'furnace', 'chest', 'bucket', 'shield'].includes(name)) v += 1 // 工作站/保命件
  return +v.toFixed(2)
}
function strategyStackSize (name, item) {
  if (item && item.stackSize) return item.stackSize
  if (/(sword|axe|pickaxe|shovel|hoe|helmet|chestplate|leggings|boots|bow|crossbow|shield|bucket|bed|boat|fishing_rod|shears|flint_and_steel|elytra|totem)/.test(name)) return 1
  if (['egg', 'snowball', 'ender_pearl', 'sign'].some(k => name.includes(k))) return 16
  return 64
}
function strategyStorePlan (items = [], chestFreeSlots = 27, chestContents = []) {
  // chestContents: 箱內現有 [{name,count}] 可堆疊合併吸收,不佔新格
  const mergeRoom = {}
  for (const c of chestContents || []) mergeRoom[c.name] = (mergeRoom[c.name] || 0) + Math.max(0, strategyStackSize(c.name, c) - c.count)
  const sorted = [...items].map(it => ({ name: it.name, count: it.count, type: it.type,
    importance: strategyItemImportance(it.name), stackSize: strategyStackSize(it.name, it) }))
    .sort((a, b) => b.importance - a.importance || b.count * b.importance - a.count * a.importance)
  let free = Math.max(0, chestFreeSlots); const store = []; const overflow = []
  for (const it of sorted) {
    let remaining = it.count
    const merged = Math.min(remaining, mergeRoom[it.name] || 0); remaining -= merged; mergeRoom[it.name] = (mergeRoom[it.name] || 0) - merged
    const slotsNeeded = Math.ceil(remaining / it.stackSize)
    if (slotsNeeded <= free) { free -= slotsNeeded; store.push({ ...it, slots: slotsNeeded }) }
    else if (free > 0) { // 部分存入:先塞滿這箱,剩的溢出等擴箱
      const canStore = merged + free * it.stackSize
      store.push({ ...it, count: canStore, slots: free, partial: true })
      overflow.push({ ...it, count: it.count - canStore, slots: Math.ceil((it.count - canStore) / it.stackSize) }); free = 0
    } else overflow.push({ ...it, slots: slotsNeeded })
  }
  const overflowSlots = overflow.reduce((a, i) => a + i.slots, 0)
  return { sorted, store, overflow, overflowSlots, freeSlotsLeft: free,
    extraChestsNeeded: Math.ceil(overflowSlots / 27),
    overflowValue: +overflow.reduce((a, i) => a + deathCostDecision([{ name: i.name, count: i.count }]).itemValue, 0).toFixed(2),
    storeAll: overflow.length === 0 }
}
function breadPlan (wheat, cookedTotal) { // 3小麥=1麵包;熟食<4保命不留飼料,達4後留4小麥繁殖;麵包優先補8+16缺口
  const keepWheat = 0 // NO_THRESHOLD
  const loaves = Math.floor(Math.max(0, wheat - keepWheat) / 3)
  const deficit = Math.max(0, 24 - cookedTotal)
  return { keepWheat, loaves: Math.min(loaves, Math.max(deficit, cookedTotal === 0 ? 1 : 0)), wheatUsed: Math.min(loaves, Math.max(deficit, cookedTotal === 0 ? 1 : 0)) * 3 }
}
function seedPlantPlan (seeds) { return { plant: Math.max(0, seeds - SEED_RESERVE.wheat_seeds), reserve: SEED_RESERVE.wheat_seeds } }
function foodExpeditionOk (kind = 'mine') { return true } // NO_THRESHOLD:食物遠征門刪除
function foodGateLog (task, kind = 'mine') {
  const r = foodReserve()
  log('[食物檢查]', task, kind === 'deep' ? '深礦/遠征' : '挖礦', '身上熟食', r.carryCooked + '/' + FOOD_TARGET.carry,
    '箱子熟食', r.chestCooked + '/' + FOOD_TARGET.chest, '生食', r.carryRaw, '飽食', bot.food,
    'NO_THRESHOLD 資訊供 agent 判斷,不擋挖礦')
  return r
}
function storageExcess () { // 身上多餘物資量:超過保留量就該存箱,死亡不全失
  return Math.max(0, count('cobblestone') - 32) + Math.max(0, count('dirt') - 16) +
    Math.max(0, countAny(LOGS) - 8) + Math.max(0, countAny(PLANKS) - 16) +
    Math.max(0, count('coal') - 16) + Math.max(0, count('torch') - 16) +
    countAny(['gravel','granite','andesite','diorite']) + Math.max(0, count('raw_iron') - 6)
}
function needsStorage () { const r = foodReserve(); return storageExcess() >= 16 || r.carryCooked > FOOD_TARGET.carry || (r.deficitCarry > 0 && r.chestCooked > 0) || (typeof freeSlots === 'function' && freeSlots() <= 4 && storageExcess() > 0) || (typeof reserveStock === 'function' && reserveStock().depositScore >= 18) } // FOOD_CORE_V1+RESERVE_STOCK_V1身上超額存箱備料

// RESERVE_STOCK_V1 (2026-12-15 使用者:木材石材礦物等資源多備,避免消耗後重製沒素材)
// 安全庫存是參考水位不是01門檻:總庫存=身上+箱子,缺口比例+近期消耗(burn)連續評分,
// agent 依評分決定多採/順路加權/存箱調節;囤滿降權不擋主線,缺料時順路看到就多拿。
const RESERVE_TARGETS = {
  wood: { label: 'wood (log-equivalent)', target: 24, carry: 12, task: 'gatherWood' },
  stone: { label: 'stone (cobblestone)', target: 64, carry: 32, task: 'mineStone' },
  coal: { label: 'coal/charcoal', target: 32, carry: 16, task: 'mineCoal' },
  iron: { label: 'iron (raw+ingots)', target: 24, carry: 6, task: 'mineIron' },
  torch: { label: 'torches', target: 32, carry: 16, task: 'craftTorches' },
  food: { label: 'cooked food', target: 12, carry: 4, task: 'collectFood' },
  blocks: { label: 'building blocks (cobblestone+dirt)', target: 64, carry: 32, task: 'mineStone' },
  stick: { label: 'sticks', target: 16, carry: 8, task: 'craftChain' }
}
function reserveStockDecision (snap = {}) { // 純函式:缺口/消耗連續評分,無硬門檻
  const items = {}; const need = {}; const deficits = []
  let depositScore = 0
  for (const [key, t] of Object.entries(RESERVE_TARGETS)) {
    const v = snap[key] || {}
    const carry = Math.max(0, v.carry || 0); const chest = Math.max(0, v.chest || 0)
    const burn = Math.max(0, v.burn || 0) // 近期消耗量:消耗越快,有效安全水位越高
    const effTarget = Math.round(t.target * (1 + Math.min(1, burn / Math.max(1, t.target))))
    const total = carry + chest
    const deficit = Math.max(0, effTarget - total)
    const ratio = effTarget ? deficit / effTarget : 0
    const carryDeficit = Math.max(0, t.carry - carry)
    const carryExcess = Math.max(0, carry - t.carry)
    // need 倍率給順路採集:全缺~2.0,半缺~1.1,囤滿0.15(仍可順手拿貴重/零繞路)
    need[key] = +(0.15 + ratio * 1.85).toFixed(2)
    const score = Math.round(ratio * 62 + (carryDeficit / Math.max(1, t.carry)) * 14 + Math.min(12, burn))
    items[key] = { label: t.label, task: t.task, carry: +carry.toFixed(1), chest: +chest.toFixed(1), total: +total.toFixed(1),
      target: t.target, effTarget, carryTarget: t.carry, deficit: +deficit.toFixed(1), ratio: +ratio.toFixed(2),
      burn, need: need[key], score, carryDeficit: +carryDeficit.toFixed(1), carryExcess: +carryExcess.toFixed(1) }
    if (deficit > 0) deficits.push({ key, ...items[key] })
    // 身上超額且箱子未滿:存箱調節價值(死亡不全失,重製有素材)
    if (carryExcess > 0 && chest < effTarget) depositScore += Math.min(18, carryExcess * 0.6)
  }
  deficits.sort((a, b) => b.score - a.score)
  const top = deficits[0] || null
  const summary = deficits.slice(0, 4).map(d => `${d.label} ${d.total}/${d.effTarget} (carry ${d.carry}+chest ${d.chest})`).join(', ') || 'safety stock full'
  return { items, need, deficits, top, depositScore: Math.round(depositScore),
    chestKnown: !!snap.chestKnown, summary,
    reason: top ? `biggest gap: ${top.label} short ${top.deficit}, score ${top.score}, suggested ${top.task}; ${summary}` : summary }
}
function _chestSum (names) { return names.reduce((a, n) => a + chestCount(n), 0) }
function reserveSnapshot () {
  const woodCarry = countAny(LOGS) + countAny(PLANKS) / 4
  const woodChest = _chestSum(LOGS) + _chestSum(PLANKS) / 4
  const burn = (memory && memory.reserveBurn) || {}
  const mk = (carry, chest, key) => ({ carry, chest, burn: burn[key] || 0 })
  return { chestKnown: !!(memory.chest && memory.chestAt),
    wood: mk(woodCarry, woodChest, 'wood'),
    stone: mk(countAny(['cobblestone', 'cobbled_deepslate']), _chestSum(['cobblestone', 'cobbled_deepslate']), 'stone'),
    coal: mk(count('coal') + count('charcoal'), _chestSum(['coal', 'charcoal']), 'coal'),
    iron: mk(count('raw_iron') + count('iron_ingot') + count('iron_block') * 9, _chestSum(['raw_iron', 'iron_ingot']) + chestCount('iron_block') * 9, 'iron'),
    torch: mk(count('torch') + count('soul_torch'), _chestSum(['torch', 'soul_torch']), 'torch'),
    food: mk(countAny(COOKED_FOODS), _chestSum(COOKED_FOODS), 'food'),
    blocks: mk(countAny(['cobblestone', 'cobbled_deepslate', 'dirt']), _chestSum(['cobblestone', 'cobbled_deepslate', 'dirt']), 'blocks'),
    stick: mk(count('stick'), chestCount('stick'), 'stick') }
}
let _reserveSampleAt = 0; let _reserveLastTotals = null
function reserveStock () {
  const snap = reserveSnapshot()
  // 消耗追蹤:每60秒取樣總庫存,減少量累入 burn(衰減),讓常消耗的資源自動提高備料水位
  try {
    const now = Date.now()
    if (now - _reserveSampleAt >= 60000) {
      const totals = {}; for (const k of Object.keys(RESERVE_TARGETS)) totals[k] = (snap[k].carry || 0) + (snap[k].chest || 0)
      if (_reserveLastTotals && memory) {
        memory.reserveBurn = memory.reserveBurn || {}
        for (const k of Object.keys(RESERVE_TARGETS)) {
          const used = Math.max(0, (_reserveLastTotals[k] || 0) - totals[k])
          memory.reserveBurn[k] = +(((memory.reserveBurn[k] || 0) * 0.7) + used).toFixed(1)
          snap[k].burn = memory.reserveBurn[k]
        }
        saveMemory()
      }
      _reserveLastTotals = totals; _reserveSampleAt = now
    }
  } catch {}
  return reserveStockDecision(snap)
}
// audit-1425:無箱且木板<8/原木<2/附近無箱/舊箱>64時 chestStore 0秒必失敗,佇列卻反覆重排熔斷刷規劃觸發;先判可行才排存箱,不可行先砍樹補木板(同時供盾6木板)
function chestFeasible () {
  try {
    if (has('chest') || countAny(PLANKS) >= 8 || countAny(LOGS) >= 2) return true
    if (memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) < 64) return true
    return findBlocks(['chest', 'trapped_chest'], 16, 4).length > 0
  } catch { return true }
}
// BEGINNER_BASICS_V1:新手常識落地。座標錨點/攜帶工作站/存箱節奏/背包保留/材料保留,
// 規劃每輪先看 beginnerChecklist,缺什麼補什麼,不靠記憶猜。
function beginnerChecklist () {
  const dur = n => { const i = inv().find(x => x.name === n); return i && i.durability != null ? i.durability : null }
  const anchors = { base: memory.base || null, bed: memory.bed || null, chest: memory.chest || null,
    shelter: memory.shelter || null, mineEntrance: memory.mineEntrance || null,
    starterBase: (memory.starterBase && memory.starterBase.site) || null }
  const carryKit = { table: has('crafting_table'), furnace: has('furnace') || !!memory.furnacePlaced,
    bed: inv().some(i => i.name.endsWith('_bed')) || !!memory.bed,
    boat: inv().some(i => i.name.endsWith('_boat')), chest: has('chest') || !!memory.chest,
    torch: count('torch'), blocks: countAny(['cobblestone','dirt']), food: countAny(COOKED_FOODS), chestFood: foodReserve().chestCooked }
  const excess = typeof storageExcess === 'function' ? storageExcess() : 0
  let next = '主線推進'
  if (!has('stone_pickaxe')) next = '先木鎬->3圓石->石鎬,不排挖鐵'
  else if (excess >= 32) next = '先存箱多餘物資再出門/下礦'
  else if (typeof freeSlots === 'function' && freeSlots() <= 6) next = '整理背包保留至少6空位'
  else if (!anchors.bed && !carryKit.bed && typeof bedOpportunity === 'function' && bedOpportunity().ok) next = '順手床:' + bedOpportunity().reason
  else if (!anchors.chest && !carryKit.chest) next = '8木板做箱子放床/熔爐旁存物資'
  else if (carryKit.torch < 8) next = '燒木炭補火把到16'
  else if (carryKit.food < 8 || carryKit.chestFood < 16) next = '核心常駐collectFood:身上熟食8+箱子16'
  return { anchors, carryKit, freeSlots: typeof freeSlots === 'function' ? freeSlots() : null,
    storageExcess: excess, pickDurability: dur('stone_pickaxe') ?? dur('iron_pickaxe'),
    swordDurability: dur('stone_sword') ?? dur('iron_sword'), nextBasicAction: next,
    axes: 'X東+ Z南+ Y高,日出東日落西' }
}


// BEGINNER_VIDEO_OPENING_V1:初學者影片/直播常見節奏(常規通關,非speedrun)
// 先小庇護+床+箱子+照明,身上先有4份熟食即可;完整8+16庫存等生活圈成立後再常駐。
// 黃昏停止新遠征回錨點;無床/基地時不離錨點太遠,避免迷路與死亡全失。
function beginnerOpeningGate (reserve, bed, chest, starterDone) {
  const openingComplete = true // NO_THRESHOLD
  const carryCooked = reserve ? reserve.carryCooked : 0
  const phase = !openingComplete ? (carryCooked < 4 ? 'first_food_4' : !chest ? 'storage' : 'starter_base') : 'food_stockpile_8_16' // BED_OPPORTUNISTIC_V1
  return { phase, openingComplete, foodTargetCarry: openingComplete ? 8 : 4,
    foodTargetChest: openingComplete ? 16 : 0, fullStockpile: openingComplete,
    next: phase === 'first_food_4' ? '先湊身上熟食4,不為箱子16拖延床與庇護'
      : phase === 'storage' ? '床旁做箱子存多餘物資與備份'
      : phase === 'starter_base' ? '完成小而安全基地:牆門照明箱子熔爐工作台(床順手才加)'
      : '生活圈成立,維持熟食身上4+箱子8' }
}
function beginnerAnchor () {
  const candidates = [
    ['bed', memory.bed], ['base', memory.base], ['chest', memory.chest],
    ['starterBase', memory.starterBase && (memory.starterBase.center || memory.starterBase.site)],
    ['shelter', memory.shelter]
  ].filter(([, a]) => a && Number.isFinite(a.x) && Number.isFinite(a.z))
  if (!candidates.length || !bot.entity) return { kind: null, pos: null, dist: null }
  const ranked = candidates.map(([kind, a]) => ({ kind, pos: { x: Math.round(a.x), y: Math.round(a.y || bot.entity.position.y), z: Math.round(a.z) },
    dist: Math.round(Math.hypot(a.x - bot.entity.position.x, a.z - bot.entity.position.z)) })).sort((a, b) => a.dist - b.dist)
  const a = ranked[0]
  // 回程時機由 NIGHT_RISK_V1 依刷怪時間+距離預留判斷,黃昏光照安全不提早收工。
  a.tooFarForOpening = a.dist > 64 && !memory.bed && !(memory.starterBase && memory.starterBase.done)
  return a
}

// REGULAR_PLAYTHROUGH_V2:常規玩家通關導向,非speedrun。不趕分鐘、不為省時間冒險;
// 先建立可持續生活圈(安全基地/床/箱子/食物農場/備份),再逐段遠征(鐵甲->鑽石附魔->下界->終界)。
// 失敗先診斷補料/換做法,不輕易放棄基地與沉沒成本;探索與深礦有安全門檻,黃昏回基地結算。
function humanOpeningDecision () {
  const tod = bot.time ? bot.time.timeOfDay : 6000
  const risk = nightRisk()
  const phase = risk.level === 'spawn' || risk.level === 'hostile' ? '刷怪黑暗睡覺/封閉工作' : risk.level === 'return' ? '預留回庇護時間' : risk.level === 'dusk' ? '黃昏光照安全續作' : tod < 1000 ? '黎明整理' : tod < 6000 ? '上午採集建設' : '下午採集農耕儲備'
  const near = {}
  try { for (const e of Object.values(bot.entities || {})) { if (!e || !e.position || !e.name) continue; const d = e.position.distanceTo(bot.entity.position); if (d <= 48 && ['sheep','cow','pig','chicken','villager'].includes(e.name)) near[e.name] = Math.min(near[e.name] || 999, Math.round(d)) } } catch {}
  const bed = inv().some(i => i.name.endsWith('_bed')) || !!memory.bed
  const chest = has('chest') || !!memory.chest
  const reserve = foodReserve()
  const food = reserve.carryCooked
  const starterFails = taskFailures.starterBase || 0
  const baseReady = !!((memory.starterBase && memory.starterBase.done) || chest) // BED_OPPORTUNISTIC_V1:無床基地仍成立
  const foodSecure = reserve.secure
  const armorPieces = [5,6,7,8].map(i => bot.inventory.slots[i]).filter(i => i && /_(helmet|chestplate|leggings|boots)$/.test(i.name)).length // BEGINNER_VIDEO_OPENING_V1:只算已穿戴
  const backupReady = chest && reserve.chestCooked >= FOOD_TARGET.chest
  const buildOk = true // NO_THRESHOLD
  const exploreOk = true // NO_THRESHOLD
  const deepMineOk = true // NO_THRESHOLD
  const openingGate = beginnerOpeningGate(reserve, bed, chest, !!(memory.starterBase && memory.starterBase.done))
  const anchor = beginnerAnchor()
  const returnHome = bot.health < 10 || (bot.food < 10 && food < 2) || (risk.nightTradeoff && risk.nightTradeoff.choice !== 'continue') || (typeof needsStorage === 'function' && needsStorage()) // NIGHT_TRADEOFF_V1
  const stage = !has('stone_pickaxe') ? '建立石工具' : !baseReady ? '安全基地' : !foodSecure ? '食物自給' : !ironGearDone() ? '鐵盾鐵甲' : !has('diamond_pickaxe') ? '鑽石與附魔' : '下界與終界準備'
  let next = '依主線里程碑推進,裝備食物備份達標才遠征'
  if (risk.nightTradeoff && risk.nightTradeoff.choice !== 'continue' && anchor.pos) next = '夜間權衡選擇' + risk.nightTradeoff.choice + '(' + risk.nightTradeoff.reason + '):回' + anchor.kind + '錨點(' + anchor.dist + '格)烹飪存箱睡床或封洞'
  else if (anchor.tooFarForOpening) next = '離錨點' + anchor.dist + '格且無床/基地:先回生活圈,不再外擴'
  else if (!has('stone_pickaxe')) next = '砍足8-12原木做工作台/木鎬,挖圓石升級石鎬石斧石劍與熔爐'
  else if (!bed && bedOpportunity().ok) next = '床機會型:' + bedOpportunity().reason + ',順手做床設重生'
  else if (!bed && !chest) next = '無床不找羊:封閉庇護+火把過夜,先箱子/食物/基地' // BED_OPPORTUNISTIC_V1
  else if (!chest) next = '做箱子放床與熔爐旁,存多餘物資和備份工具食物'
  else if (!baseReady && starterFails >= 3) next = '基地連敗先停工診斷選址/材料/缺羊,補床食儲物後再續建,不放棄換區'
  else if (!baseReady && buildOk) next = '白天建小而安全基地:牆門照明床箱子熔爐工作台齊全'
  else if (!foodSecure) next = '核心常駐collectFood:身上熟食' + reserve.carryCooked + '/8 箱子' + reserve.chestCooked + '/16,' + reserve.nextAction
  else if (!ironGearDone()) next = ironReady() ? '安全挖鐵冶煉:盾->鐵鎬->鐵甲,分批回基地存箱' : '補火把食物血量後再挖鐵,不無甲深洞冒險'
  else if (!backupReady) next = '基地箱備份食物/工具/火把/方塊,死亡可快速復原'
  else if (!memory.farm) next = '擴小農場與動物圈,食物可再生後再探索'
  else if (!has('diamond_pickaxe')) next = '鐵甲盾食物火把齊才階梯深挖鑽石,回基地附魔'
  return { bedOpportunity: bedOpportunity(), bedHome: bedHomeInfo(), homeBuild: (() => { try { return homeBuildInfo() } catch { return null } })(), // HOME_BUILD_V1 exploreGate: exploreGateDecision(exploreGateSnapshot('filler', false)), envTaskScores: envTaskScores(), style: 'regular_playthrough_not_speedrun', // ENV_SCORE_V1 stage, phase, tod, nightRisk: risk, near, bed, chest, food, foodReserve: reserve, openingGate, anchor, starterFails, baseReady, foodSecure, armorPieces, backupReady, buildOk, exploreOk, deepMineOk, returnHome, nextDecision: next,
    routine: '白天採集建設農耕;黃昏光照未刷怪可續作並預留回庇護時間;真正刷怪黑暗睡床或封閉基地工作;每段遠征前檢查血量食物火把裝備備份與回程時間' }
}
// 依當前狀態同步預排未來 4 步（純判斷、零等待）；執行中由定時器持續刷新
function planQueue () { // FOOD_CORE_V1 planQueue
  try {
    const q = []
    const push = (id, label, tool) => { if (!q.some(t => t.id === id)) q.push({ id, label, tool: tool || [] }) } // NO_THRESHOLD
    const reserve = foodReserve()
    const _rQ = nightRisk(); if (_rQ.nightTradeoff && _rQ.nightTradeoff.choice !== 'continue' && (_rQ.surfaceSpawn || _rQ.leadWindow || _rQ.deepDark || isNight())) { // NIGHT_TRADEOFF_V1:佇列跟隨agent夜間選擇,床/物資本身不強制切夜間佇列
      if (_rQ.nightTradeoff.choice === 'sleep') push('sleep', '夜間權衡選擇睡床跳夜設重生點', [])
      else push('nightShelter', '夜間權衡選擇庇護:先封閉/回基地再工作', ['stone_sword'])
      if (reserve.carryRaw > 0 && chooseFuel(1)[0]) push('cookFood', '夜間庇護內烹飪全部生食', []) // RAW_EAT_V1 無燃料不排cookFood迴圈,餓時生食效用判斷直接吃
      if (needsStorage() || reserve.carryCooked > FOOD_TARGET.carry || (reserve.deficitCarry > 0 && reserve.chestCooked > 0)) push('chestStore', '庇護所箱子調節熟食與多餘物資', [])
      if (memory.farm && _rQ.enclosed && bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)) <= 24) push('farmCycle', '已封閉基地夜間農耕', ['stone_hoe']) // audit2225:臨時封洞≠基地,農場174格外夜間排farmCycle挖穿庇護外出致死亡#89;與nightWork baseDist<=24一致
      { const nmQ = nightMine(); if (nmQ.ok) push('staircaseMine', '庇護內地下挖礦:' + nmQ.reason, ['stone_pickaxe','wooden_pickaxe']) }
      push('organizeInventory', '庇護內整理背包', [])
      return q.slice(0, 4)
    }
    const ho0 = humanOpeningDecision(); const gate0 = ho0.openingGate; // BEGINNER_VIDEO_OPENING_V1 planQueue

    if (bot.health <= 6) { push('returnBase', 'hp<=6保命撤退回床', []); push('eat', '進食回血', []); push('chestStore', '基地箱取熟食補到8', []); push('collectFood', '安全後補食物庫存', ['stone_sword']); return q } // BOLD 低血撤退10->6
    if (typeof freeSlots === 'function' && freeSlots() <= 6) push(needsStorage() ? 'chestStore' : 'organizeInventory', needsStorage() ? '存箱保留背包空位' : '整理背包保留6空位', [])
    { const _rc = respawnChestInfo(); if (_rc.score >= 55) push('respawnChest', '重生點物資箱:' + _rc.reason, []) } // RESPAWN_CHEST_V1 機會評分排入,agent/planner可改判,非許可門檻
    { const _rs = reserveStock(); if (_rs.top && _rs.top.score >= 42 && has('stone_pickaxe')) push(_rs.top.task, '備料缺口:' + _rs.reason, ['stone_pickaxe','stone_axe','stone_sword']); if (_rs.depositScore >= 24 && chestFeasible()) push('chestStore', '備料存箱調節:' + _rs.summary, []) } // RESERVE_STOCK_V1缺口評分排入佇列,非01門檻
    if (!memory.bed && (inv().some(i => i.name.endsWith('_bed')) || bedHomeInfo().action === 'craft_then_place')) push('getWoolBed', '有床/羊毛:權衡回starterBase/home安放睡設重生記錄places.bed', []) // BED_HOME_V1
    const hasPick = has('wooden_pickaxe') || has('stone_pickaxe') || has('iron_pickaxe')
    if (!hasPick) { push('gatherWood', '砍樹', ['stone_axe']); push('craftChain', '合成木鎬', []); push('mineStone', '挖石', ['wooden_pickaxe']); push('collectFood', '順路收集食物', ['stone_sword']) }
    else if (!has('stone_pickaxe')) { push('mineStone', '挖石', ['wooden_pickaxe']); push('craftChain', '合成石工具/熔爐', []); push('collectFood', '收集食物(身上4+箱子8)', ['stone_sword']) }
    else if (!has('stone_sword')) { push('craftChain', '合成石劍/熔爐', []); push('collectFood', '收集食物(身上4+箱子8)', ['stone_sword']) }
    else if (!gate0.openingComplete && reserve.carryCooked >= gate0.foodTargetCarry) {
      // 初學者節奏:身上4熟食後先床/小庇護/箱子/基地,不被8+16庫存拖住
      const wool0 = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      if (!ho0.bed && (ho0.near.sheep || wool0 >= 3)) { push('getWoolBed', '順路羊先做床設重生', ['stone_sword']); push('chestStore', '床旁存箱備份', []); push('collectFood', '順路補食物', ['stone_sword']) }
      else if (!(memory.starterBase && memory.starterBase.done) && ho0.buildOk) { push('starterBase', '小而安全基地:牆門照明床箱子', ['stone_sword']); push('getWoolBed', '基地後順手床(有羊才做)', ['stone_sword']); push('chestStore', '存箱備份', []); push('collectFood', '維持身上熟食4+', ['stone_sword']) }
      else if (!ho0.bed) { push('getWoolBed', '順手床(有羊才做)', ['stone_sword']); push('scanVillage', '掃村莊床食', []); push('collectFood', '維持身上熟食4+', ['stone_sword']); push('chestStore', '存箱備份', []) }
      else if (!ho0.chest) { push('chestStore', '床旁做箱子存備份', []); push('collectFood', '維持身上熟食4+', ['stone_sword']) }
      else { push('starterBase', '完成小基地再囤8+16', ['stone_sword']); push('collectFood', '維持身上熟食4+', ['stone_sword']) }
    }
    else if (!reserve.secure) {
      // 核心常駐:先烹飪/開箱調節,再狩獵釣魚採集農耕畜牧;食物未達標不排挖礦遠征
      if (reserve.carryRaw > 0 && chooseFuel(1)[0]) push('cookFood', '烹飪全部生食', []) // RAW_EAT_V1 無燃料先補燃料/直接吃,不迴圈
      if (reserve.deficitCarry > 0 && reserve.chestCooked > 0) push('chestStore', '開箱補身上熟食到8', [])
      push('collectFood', '核心常駐收集食物 身上' + reserve.carryCooked + '/8 箱子' + reserve.chestCooked + '/16', ['stone_sword'])
      { const _hb = (() => { try { return homeBuildInfo() } catch { return null } })(); if (_hb && ['build_home', 'gather_materials'].includes(_hb.action)) push('starterBase', '蓋家權衡' + _hb.score + ':' + _hb.reason, ['stone_sword']) } // HOME_BUILD_V1 熟食未滿也依權衡蓋家,不被食物佇列永久擠掉
      if (!ironGearDone()) push('mineIron', 'NO_THRESHOLD 並行挖鐵推進主線', ['stone_pickaxe'])
      if (memory.farm) push('farmCycle', '農場收割重種留種子', ['stone_hoe'])
      else push('farmStart', '逐步建立農場留種子', ['stone_hoe'])
      if (!memory.animalPen) push('animalPen', '逐步建立動物圈留種畜', PLANKS.map(n => n.replace('_planks', '_fence')))
      else push('breedAnimals', '繁殖種畜(留飼料)', [])
      if (reserve.carryCooked > 4 || storageExcess() > 0) push('chestStore', '超額熟食存箱到8', []) // audit-0225: no surplus -> no-op commit blocked planner plans
    }
    else if (needsStorage() && bot.health >= 6) { push('chestStore', '箱子存多餘圓石木材食物工具', []); if (foodExpeditionOk('mine')) push('mineIron', '食物檢查通過,露天/階梯挖鐵', ['stone_pickaxe']); push('smeltIron', '冶煉生鐵做盾', []) }
    else if (!ironGearDone() && ironReady()) { // BOLD 挖鐵不再被食物庫存門擋
      if (count('iron_ingot') >= 1) push('craftIronGear', '鐵錠先做盾/鐵器', [])
      else if (count('raw_iron') >= 1) push('smeltIron', '冶煉生鐵', [])
      else push('mineIron', '食物檢查通過,露天鐵礦/階梯挖鐵', ['stone_pickaxe'])
      push('smeltIron', '冶煉生鐵', []); push('craftIronGear', '盾優先鐵器', []); push('collectFood', '回程補食物庫存', ['stone_sword'])
    }
    else if (!ironGearDone() && has('stone_pickaxe') && bot.health >= 12 && count('torch') < 4) { push('mineCoal', '挖煤做火把(挖鐵前置)', ['stone_pickaxe']); push('craftTorches', '合成火把', []); push('collectFood', '補食物後再挖鐵', ['stone_sword']) }
    else if (!(memory.starterBase && memory.starterBase.done)) { const ho = humanOpeningDecision(); if (ho.near.sheep && !ho.bed) { push('getWoolBed', '順路羊先做床', ['stone_sword']); push('collectFood', '順路收集食物', ['stone_sword']) } else if (ho.buildOk) { push('starterBase', '白天建安全基地', ['stone_sword']); push('collectFood', '收集食物儲備', ['stone_sword']); push('getWoolBed', '順手床(有羊才做)', ['stone_sword']) } else { push('getWoolBed', '封閉庇護(無床可過夜)', ['stone_sword']); push('collectFood', '食物儲備', ['stone_sword']); push('scanVillage', '掃村莊床食', []); push('chestStore', '存箱備份後再探索', ['stone_sword']) } }
    else if (!memory.bed && bedOpportunity().ok) { push('getWoolBed', '順手床(有羊才做)', ['stone_sword']); push('collectFood', '收集食物', ['stone_sword']); push('starterBase', '小庇護/基地先於探索', ['stone_sword']); push('chestStore', '存箱備份', []) }    else if (!has('iron_pickaxe') || !has('iron_sword') || !has('shield')) {
      if (count('iron_ingot') >= 1) push('craftIronGear', '先合成已有鐵器', [])
      else if (count('raw_iron') >= 3) push('smeltIron', '先冶煉突破鐵器', [])
      else if (!foodExpeditionOk('mine')) push('collectFood', '食物檢查未過先補庫存', ['stone_sword'])
      else if (count('raw_iron') + count('iron_ingot') < 6) push('staircaseMine', '食物檢查通過,階梯礦道挖鐵', ['stone_pickaxe'])
      else if (!has('furnace')) push('craftChain', '合成熔爐', [])
      else if (count('iron_ingot') < 6 && has('raw_iron')) push('smeltIron', '冶煉生鐵', [])
      else push('craftIronGear', '合成鐵鎬/鐵劍/盾', [])
      push('smeltIron', '冶煉生鐵', []); push('craftIronGear', '合成鐵鎬/鐵劍/盾', []); push('collectFood', '維持食物8+16', ['stone_sword'])
    } else {
      if (!memory.farm) push('farmStart', '建立小麥農場留種子', ['stone_hoe'])
      else push('farmCycle', '農場收割重種', ['stone_hoe'])
      if (!memory.animalPen) push('animalPen', '建造動物圈留種畜', PLANKS.map(n => n.replace('_planks', '_fence')))
      else push('breedAnimals', '繁殖種畜', [])
      push('collectFood', '維持食物8+16', ['stone_sword'])
      if (!memory.treehouse) push('treehouse', '樹屋主結構', PLANKS)
      if (exploreGate('filler', 'planQueue').ok) push('explore', '生活圈成立,短距探索填充', ['iron_sword', 'stone_sword']) // EXPLORE_DEPRIORITIZE_V1:最低優先填充
      else { push('chestStore', '存箱整理生活圈', []); push('craftTorches', '補火把照明基地', []) }
    }
    return q.slice(0, 4)
  } catch { return taskQueue }
}
function refreshQueue (reason) {
  taskQueue = planQueue()
  // EXPLORE_DEPRIORITIZE_V1:佇列中探索任務未過閘門即清除,不讓舊計畫把bot帶去漂移
  // NO_THRESHOLD:佇列不因探索/床閘門清除
  const pin = taskCommit || duePendingCommit() // RAW_EAT_V1 缺前置待恢復不 pin 進佇列頭
  if (pin) { taskQueue = [{ id: pin.id, label: (taskCommit ? '進行中:' : '待恢復:') + pin.label, tool: [] }, ...taskQueue.filter(t => t.id !== pin.id)].slice(0, 4) }
  const preview = taskQueue.map(t => t.label).join(' → ')
  if (preview && preview !== queuePreview) {
    queuePreview = preview
    log('[佇列預規劃]', reason, preview)
  }
  return taskQueue
}
// STATE_CHANGE_RESET_V1 (2026-12-15 使用者:死亡重生等特殊狀態變化立即改變當下目標)
// 舊版死亡只清 taskQueue:pending小目標(memory.taskCommitQueue)重生後被mainLoop優先恢復、
// planner舊計畫照跑、goal顯示停在死前任務。統一入口:清佇列/承諾/技能排隊/反射pending/
// planner與採納舊計畫,依新狀態(背包/位置/維度/時間)refreshQueue重排,setGoal+快照同步。
let _lastStateChangeAt = 0
let _lastStateChangeKind = ''
function onStateChange (kind, detail = '', opts = {}) {
  const now = Date.now()
  if (kind === _lastStateChangeKind && now - _lastStateChangeAt < 3000 && !opts.force) return false
  _lastStateChangeAt = now; _lastStateChangeKind = kind
  const oldGoal = currentGoal
  const oldQueue = taskQueue.map(t => t.id).join('>') || '(空)'
  const oldPending = pendingCommits().map(x => x.id).join('>') || '(空)'
  taskGeneration++ // 進行中技能gen失效:結算改判中斷且不推pending(見runSkillInner)
  globalThis.__policyCancel = true; globalThis.__combatReflex = false; globalThis.__waterReflex = false
  globalThis.__stateChangeAt = now; globalThis.__stateChangeKind = kind
  taskQueue = []; queuePreview = ''; taskCommit = null; reflexPending = null; sheltered = false
  memory.taskCommitQueue = []; memory.taskCommit = null
  try { while (_skillQueue.length) { const e = _skillQueue.shift(); if (_skillByName.get(e.name) === e) _skillByName.delete(e.name); try { e.resolve(false) } catch {} } } catch {}
  try { const _plan = JSON.parse(fs.readFileSync(PLAN_FILE, 'utf8')); if (_plan && _plan.id) { lastPlanId = _plan.id; memory.lastCompletedPlanId = _plan.id } } catch {}
  try { const _ad = JSON.parse(fs.readFileSync(ADOPTED_FILE, 'utf8')); if (_ad && _ad.id) { lastAdoptedDirectId = _ad.id; memory.lastAdoptedDirectId = _ad.id } } catch {}
  try { bot.pathfinder.setGoal(null) } catch {}; try { bot.stopDigging() } catch {}; try { bot.clearControlStates() } catch {}
  memory.lastStateChange = { kind, detail, at: new Date().toISOString(), oldGoal, oldQueue, oldPending, pos: bot.entity ? posStr() : null, dimension: bot.game ? bot.game.dimension : null }
  saveMemory()
  if (opts.deferQueue) { // 死亡當下背包/位置未定,先切goal顯示,重生事件再依新狀態重排
    setGoal(opts.goal || '狀態變化,重新規劃中', kind)
    log('[狀態變化]', kind, detail, '舊目標:', oldGoal, '清除佇列:', oldQueue, '清除待恢復:', oldPending, '→ goal:', currentGoal)
  } else {
    refreshQueue('狀態變化:' + kind)
    const next = taskQueue[0]
    setGoal(next ? next.label : '依新狀態重新規劃', kind + (detail ? ' ' + detail : ''))
    log('[狀態變化]', kind, detail, '舊目標:', oldGoal, '清除佇列:', oldQueue, '清除待恢復:', oldPending, '→ 新佇列:', taskQueue.map(t => t.id).join('>') || '(空)', 'goal:', currentGoal, bot.entity ? posStr() : '')
  }
  try { writeStateSnapshot() } catch {}
  recordEvent('state_change', { kind, detail, oldGoal, goal: currentGoal, queue: taskQueue.map(t => t.id) }, true)
  return true
}
function breakerState () {
  memory.failureBreaker = memory.failureBreaker || {}
  return memory.failureBreaker
}
function posBucket () {
  const p = bot.entity.position
  return `${Math.floor(p.x / 16)},${Math.floor(p.y / 16)},${Math.floor(p.z / 16)}`
}
async function runFallback (name) {
  const fb = {
    gatherWood: ['定向換區找樹', () => explore(32, null, 'relocate', true)],
    craftChain: ['補材料/脫困', async () => { if (bot.entity.position.y < 55) return unstuckMove(); if (countAny(PLANKS) >= 3 && count('stick') >= 2) { log('[熔斷備案] 材料已齊全,等待熔斷冷卻期間做副任務'); await productiveWait(15000, '熔斷冷卻'); return false } return gatherLogs(6) }], // 審計2003:材料齊全時gatherLogs瞬間完成造成3秒空轉刷log
    organizeInventory: ['ensureBasics順手整理', () => ensureBasics()],
    mineStone: ['定向換區找石', () => explore(32, null, 'relocate', true)],
    huntFood: ['定向換區找動物', () => explore(32, null, 'relocate')],
    collectFood: ['定向換區找食物源', () => explore(32, null, 'relocate')],
    farmCycle: ['collectSeeds補種子', () => collectSeeds(12)],
    breedAnimals: ['collectSeeds補飼料種子', () => collectSeeds(12)],
    collectSeeds: ['定向換草原找種子', () => explore(32, null, 'relocate', true)],
    chestStore: ['gatherWood補木板合箱', () => gatherLogs(4)],
    getWoolBed: ['無順手羊改收集食物', () => collectFood()], // BED_OPPORTUNISTIC_V1:熔斷備案不遠征找羊    cookFood: ['huntFood改獵食', () => hunt()],
    staircaseMine: ['unstuckMove先回地表', () => unstuckMove()],
    smeltIron: ['craftChain補熔爐/燃料', () => ensureBasics()],
    craftIronGear: ['gatherWood補木板', () => gatherLogs(6)],
    farmStart: ['gatherWood備料', () => gatherLogs(6)],
    animalPen: ['gatherWood備柵欄料', () => gatherLogs(8)],
    treehouse: ['gatherWood備木板料', () => gatherLogs(10)],
    nightShelter: ['emergencyHole封頂', () => emergencyHole()],
    explore: ['unstuckMove脫困', () => unstuckMove()],
    starterBase: ['gatherWood備建材', () => gatherLogs(10)]
  }[name]
  if (!fb) return false
  // 審計2325:黃昏熔斷備案 explore 又被黃昏取消、unstuck 在地表挖路 goto 失敗循環約70秒;
  // 黃昏後備案一律轉庇護,不探索不脫困挖路
  if (nightRisk().mustShelter && name !== 'nightShelter') { log('[熔斷備案]', name, '刷怪風險/回庇護預留已到,改用 nightShelter 庇護'); try { return !!(await shelterForNight(), sheltered) } catch (e) { log('[熔斷備案失敗]', name, e.message); return false } }
  log('[熔斷備案]', name, '改用', fb[0])
  try { return !!(await fb[1]()) } catch (e) { log('[熔斷備案失敗]', name, e.message); return false }
}
// EXEC_SINGLE_V3: one outer-skill mutex for autopilot + Mindcraft modes +
// commands + plan/adopted + reflexes. Nested sub-skills (AsyncLocalStorage
// context present) run inline; reflexes jump the queue and interrupt the
// current skill via flags, but never execute in parallel with it. This was
// the freeze mechanism: autopilot and surv_food_reserve both ran
// collectFood while combat/water reflexes fought over pathfinder/digging.
const { AsyncLocalStorage: _SkillALS } = require('async_hooks')
const _skillContext = new _SkillALS()
const _skillQueue = []
const _skillByName = new Map()
let _skillRunning = null
const _REFLEX_SKILLS = new Set(['fleeOrFight', 'escapeWater', 'eat', 'nightShelter', 'sealShelter', 'sleep', 'unstuck'])
// ARBITER_V1 (2026-12-15): mainLoop survival calls (fleeOrFight/escapeWater/
// digInNow/eat/retreat/nightRoutine/leaveShelter/escapeIfEnclosed/unstuck)
// used to bypass the single execution slot, racing event reflexes and queued
// skills over pathfinder/dig/place (deaths #58-64 pattern). runSurvival holds
// the same slot: queued skills wait (_pumpSkills guard), reflexes interrupt
// via flags + pending instead of running in parallel. Nested calls inline.
let _execOwner = null
async function runSurvival (name, fn) {
  if (SINGLE_DRIVER && !(globalThis.__museActionDepth > 0) && globalThis.__museEnqueue) { // INTENT_V1:槽外生存意圖只進ActionManager
    let ran = false, out = false
    await globalThis.__museEnqueue('survival:' + name, async () => { ran = true; out = await runSurvival(name, fn); return out }, { priority: 'reflex' })
    return ran ? out : false
  }
  if (_skillContext.getStore()?.survival) return fn() // ARBITER_V1 ALS: only true nesting inlines; parallel chain must wait for slot
  if (_skillContext.getStore() && !_execOwner) return fn() // inside a queued skill: already single execution
  const t0 = Date.now()
  while ((_skillRunning || reflexBusy) && Date.now() - t0 < 30000 && bot.health > 0) await sleep(200)
  if (_skillRunning || reflexBusy) { log('[仲裁] 執行槽等待逾時跳過', name, 'running=', _skillRunning ? _skillRunning.name : 'reflex'); return false }
  _execOwner = name; globalThis.__execOwner = name
  try { return await _skillContext.run({ survival: name }, fn) } finally { _execOwner = null; globalThis.__execOwner = null; setImmediate(_pumpSkills) }
}
// SURVIVAL_FSM_V1 (2026-12-15): explicit survival state machine with a
// transition table, strict geometric shelter check and invariants
// (src/bot/runtime/survival-state.js, tests/test-survival-fsm.js). The
// monitor below reconciles flags with geometry every 2s: stale `sheltered`
// is cleared, a shelter gap at night or after damage is resealed through
// the single execution slot (mainLoop), phantom vehicles are cleared.
const _fsm = require('./runtime/survival-state')
let _fsmPrev = null; let _fsmAt = 0; let _fsmViolations = []
function _fsmInput () {
  const pp = bot.entity.position.floored()
  const hs = hostilesWithin(16)
  const enclosure = _fsm.enclosureReport({ blockAt: (x, y, z) => bot.blockAt(new Vec3(x, y, z)), pos: { x: pp.x, y: pp.y, z: pp.z }, hostiles: hs.map(h => ({ name: h.name, x: h.e.position.x, y: h.e.position.y, z: h.e.position.z, d: h.d })) })
  const vehiclePhantom = !!bot.vehicle && _fsm.isPhantomVehicle({ vehicle: bot.vehicle, selfPos: bot.entity.position })
  return { hp: bot.health, lowHp: 10, inWater: physicallyInWater(), eyeInWater: eyeInWater(), oxygen: bot.oxygenLevel ?? 20, hostileDist: hs.length ? hs[0].d : 99, enclosure, risk: nightRisk(), vehicle: bot.vehicle || null, vehiclePhantom }
}
function survivalTick () {
  if (!bot.entity) return null
  const inp = _fsmInput()
  _fsmPrev = _fsm.step(_fsmPrev, inp)
  _fsmAt = Date.now()
  _fsmViolations = _fsm.checkInvariants({ state: _fsmPrev.state, enclosure: inp.enclosure, shelteredFlag: !!sheltered, risk: inp.risk, recentDamage: Date.now() - (globalThis.__lastDamageAt || 0) < 12000 && inp.hostileDist <= 16, vehicle: inp.vehicle, vehiclePhantom: inp.vehiclePhantom, hostileDist: inp.hostileDist })
  return { inp, st: _fsmPrev, violations: _fsmViolations }
}
const _fsmLogAt = new Map()
function _throttledLog (key, ...a) { const t = Date.now(); if (t - (_fsmLogAt.get(key) || 0) < 30000) return; _fsmLogAt.set(key, t); log(...a) }
const _SEAL_MATS = () => ['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS]
const _resealFails = new Map() // cell -> { n, until }
setInterval(() => {
  try {
    if (!started || !bot.entity || bot.health <= 0) return
    const r = survivalTick(); if (!r) return
    const { inp, st, violations } = r
    if (st.reason !== 'same' && !st.held) _throttledLog('fsm:' + st.reason, '[生存狀態機]', st.reason, 'hp=', bot.health.toFixed(1), '敵距=', inp.hostileDist === 99 ? '-' : inp.hostileDist.toFixed(1), '封閉面=', inp.enclosure.sides, '屋頂=', inp.enclosure.roof, posStr())
    for (const v of violations) {
      if (v.repair === 'clear_sheltered') {
        // debounce: walls can read open for a tick while placing/moving
        if (!globalThis.__staleShelterSince) { globalThis.__staleShelterSince = Date.now(); continue }
        if (Date.now() - globalThis.__staleShelterSince < 4000 || _execOwner === 'leaveShelter' || globalThis.__inEscape) continue
        sheltered = false; bot.museSheltered = false; globalThis.__staleShelterSince = 0
        _throttledLog('fsm:stale', '[生存狀態機] sheltered旗標與幾何不符(不封閉),清除旗標', posStr())
      } else if (v.repair === 'clear_vehicle') {
        clearPhantomVehicle('狀態機不變量')
      } else if (v.repair === 'reseal') { if (typeof nightTradeoff === 'function' && nightTradeoff().choice === 'continue') continue // NIGHT_TRADEOFF_V1:agent選擇續推進時不補封耗夜
        if (globalThis.__resealRequest || _execOwner === 'leaveShelter' || _execOwner === 'sealShelter' || globalThis.__inEscape || globalThis.__inSurfaceEscape || digInBusy || inp.inWater) continue
        if (!_SEAL_MATS().some(n => has(n))) { _throttledLog('fsm:nomat', '[生存狀態機] 庇護缺口', v.gaps, '格但無封牆方塊', posStr()); continue }
        const key = bot.entity.position.floored().toString(); const f = _resealFails.get(key)
        if (f && f.until > Date.now()) continue
        globalThis.__resealRequest = { reason: v.id, key, at: Date.now() }
        _throttledLog('fsm:reseal', '[生存狀態機] 庇護缺口', v.gaps, '格', v.id, '請求封牆(經執行槽)', posStr())
      }
    }
    if (!violations.some(v => v.repair === 'clear_sheltered')) globalThis.__staleShelterSince = 0
  } catch (e) { _throttledLog('fsm:err', '[生存狀態機] 監測錯誤', e.message) }
}, 2000)
// Long shelter waits (nightWork 15-20s, low-hp enclosed 10s) used to hold
// the slot past a reseal request; they now hand back early.
async function sleepUnlessReseal (ms) { const end = Date.now() + ms; while (Date.now() < end && !globalThis.__resealRequest && bot.health > 0) await sleep(Math.min(500, end - Date.now())) }
// Consumed by mainLoop inside the single execution slot; never actuates here.
async function consumeResealRequest () {
  const req = globalThis.__resealRequest
  if (!req) return false
  if (nightTradeoff().choice === 'continue') { globalThis.__resealRequest = null; log('[夜間權衡] agent選擇續推進,不補封', nightTradeoff().reason); return false } // NIGHT_TRADEOFF_V1
  globalThis.__resealRequest = null
  if (Date.now() - req.at > 20000 || !bot.entity || bot.entity.position.floored().toString() !== req.key) return false
  const ok = await runSurvival('sealShelter', () => sealShelter())
  const pp = bot.entity.position.floored()
  const strict = _fsm.enclosureReport({ blockAt: (x, y, z) => bot.blockAt(new Vec3(x, y, z)), pos: { x: pp.x, y: pp.y, z: pp.z }, hostiles: [] }).sealed
  if (strict) { _resealFails.delete(req.key); log('[生存狀態機] 補封完成 4面2層+屋頂', req.reason, posStr()); return true }
  const f = _resealFails.get(req.key) || { n: 0, until: 0 }; f.n++
  if (f.n >= 3) { f.until = Date.now() + Math.min(120000, 15000 * 2 ** (f.n - 3)); log('[生存狀態機] 補封連敗', f.n, '次,此格退避', Math.round((f.until - Date.now()) / 1000), 's', posStr()) }
  else f.until = Date.now() + 5000
  _resealFails.set(req.key, f)
  return ok
}
function survivalState () {
  try {
    if (!bot.entity || bot.health <= 0) return 'dead'
    if (!_fsmPrev || Date.now() - _fsmAt > 3000) survivalTick()
    return _fsmPrev.state
  } catch { return 'unknown' }
}
function _pumpSkills () {
  if (_skillRunning || _execOwner || !_skillQueue.length) return
  const entry = _skillQueue.shift(); _skillRunning = entry
  if (entry.name === 'fleeOrFight') { globalThis.__combatReflex = true; globalThis.__inCombatReflex = true }
  if (entry.name === 'escapeWater') { globalThis.__waterReflex = true; globalThis.__inWaterReflex = true }
  _skillContext.run({ name: entry.name }, async () => {
    let _slotTimer = null // audit-0225: timer must be cleared on normal finish, else it fires 12min later and policy-cancels whatever skill is running then
    try { entry.resolve(await Promise.race([runSkillLegacy(entry.name, entry.fn, entry.verify), new Promise(r => { _slotTimer = setTimeout(() => { if (_skillRunning !== entry) return r(false); log('[單一執行槽] 技能逾時放棄', entry.name, '12min,釋放執行槽'); globalThis.__policyCancel = true; try { bot.pathfinder.setGoal(null) } catch {}; r(false) }, 12 * 60 * 1000) })])) } // NO_BLOCK_V2 hung skill cannot hold slot forever
    catch (e) { entry.reject(e) }
    finally {
      if (_slotTimer) clearTimeout(_slotTimer)
      if (entry.name === 'fleeOrFight') { globalThis.__inCombatReflex = false; globalThis.__combatReflex = false }
      if (entry.name === 'escapeWater') { globalThis.__inWaterReflex = false; globalThis.__waterReflex = false }
      _skillByName.delete(entry.name); _skillRunning = null
      setImmediate(_pumpSkills)
    }
  })
}
// FAST_FAIL_BREAKER_V1: a skill that keeps failing within ~3s (e.g. a
// policy_deferred task re-queued at once) used to spin a tight loop that
// flooded logs and starved the slot. Outer calls go through the breaker:
// 3 fast failures in 60s -> cooldown 15s doubling to 2min; reflexes only get
// a 1s minimum gap. Deduped/dropped calls are not counted as failures.
const _skillBreaker = require('./runtime/fast-fail-breaker').createBreaker({ log: (...a) => log(...a) })
async function runSkill (name, fn, verify) {
  if (_skillContext.getStore()?.name || _skillContext.getStore()?.survival === 'nightRoutine') return runSkillLegacy(name, fn, verify) // ARBITER_V1:nightRoutine owner內巢狀技能inline,否則佇列被owner擋死鎖
  const reflex = _REFLEX_SKILLS.has(name)
  // NO_THRESHOLD:失敗熔斷門刪除,只記錄學習,不擋技能執行
  const meta = { skipped: false }
  const t0 = Date.now()
  let ok = false
  try { ok = await _runSkillUnguarded(name, fn, verify, meta); return ok }
  finally { if (!meta.skipped) _skillBreaker.record(name, !!ok, Date.now() - t0, reflex) }
}
async function _runSkillUnguarded (name, fn, verify, meta = {}) {
  // NO_BLOCK_V1 dual-mutex merge: in embedded mode the Mindcraft
  // ActionManager is the ONLY outer queue. Autopilot and reflex intervals
  // used to run on this private queue in parallel with modes/commands.
  // Delegate unless already inside an ActionManager action (dispatchSurvival)
  // or inside a delegated skill (ALS context set by _pumpSkills).
  if (EMBEDDED && globalThis.__museEnqueue && !(globalThis.__museActionDepth > 0)) {
    if (_REFLEX_SKILLS.has(name)) {
      if (name === 'fleeOrFight') globalThis.__combatReflex = true
      if (name === 'escapeWater') globalThis.__waterReflex = true
      globalThis.__policyCancel = true
      if (inSingleSlot()) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.stopDigging() } catch {} } // INTENT_V1
    }
    let innerResult = false, innerRan = false
    const r = await globalThis.__museEnqueue('skill:' + name, async () => {
      innerRan = true
      innerResult = await _runSkillUnguarded(name, fn, verify) // depth>0 now: private queue serializes vs nested dispatch
      return innerResult
    }, { priority: _REFLEX_SKILLS.has(name) ? 'reflex' : 'normal' })
    if (!innerRan) { meta.skipped = true; log('[單一執行槽] ActionManager去重/滿,跳過', name, r?.message || ''); return false }
    return innerResult
  }
  const existing = _skillByName.get(name)
  if (existing) { meta.skipped = true; log('[單一執行槽] 去重', name, '已在執行/排隊,共用結果'); return existing.promise }
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  const entry = { name, fn, verify, promise, resolve, reject, queuedAt: Date.now() }
  _skillByName.set(name, entry)
  if (_REFLEX_SKILLS.has(name) && _skillRunning && _skillRunning.name !== name && !(name === 'fleeOrFight' && _skillRunning.name === 'escapeWater')) { // audit0355:escapeWater執行中fleeOrFight只排隊不打斷挖掘/移動
    if (name === 'fleeOrFight') globalThis.__combatReflex = true
    if (name === 'escapeWater') globalThis.__waterReflex = true
    globalThis.__policyCancel = true
    try { bot.pathfinder.setGoal(null) } catch {}
    try { bot.stopDigging() } catch {}
    _skillQueue.unshift(entry)
    log('[單一執行槽] 反射插隊', name, '中斷', _skillRunning.name)
  } else if (_skillQueue.length >= 8) {
    _skillByName.delete(name); meta.skipped = true; log('[單一執行槽] 佇列滿丟棄', name); return false
  } else _skillQueue.push(entry)
  _pumpSkills()
  return promise
}
async function runSkillLegacy (name, fn, verify) {
  const prevSkill = currentSkill; currentSkill = name; currentSkillAt = Date.now()
  const prevCommit = taskCommit; const prevGen = taskGeneration // STATE_CHANGE_RESET_V1:狀態變化後不復活舊承諾
  try { return await runSkillInner(name, fn, verify) } finally { if (currentSkill === name) currentSkill = prevSkill; if (prevGen === taskGeneration && prevCommit && taskCommit !== prevCommit && prevSkill) taskCommit = prevCommit }
}
async function runSkillInner (name, fn, verify) {
  if (name === 'escapeWater' && !bot.vehicle && (!physicallyInWater() || shallowGrounded()) && (bot.oxygenLevel ?? 20) >= 18) { clearPendingCommit('escapeWater'); saveMemory(); log('[水中自救] 已在陸地/淺岸站穩,殘留待恢復清除不計失敗 audit0625/audit2025'); return true } // audit0625:死亡中斷的escapeWater在陸地恢復3次; audit2025死亡#80:sustainedDry認淺岸站穩ok=true,verify/殘留檢查只認dry翻失敗重排,craftChain拖回水坑溺死
  if (name === 'nightShelter') {
    if (isEnclosedNow()) { sheltered = true; bot.museSheltered = true; clearPendingCommit('nightShelter'); saveMemory(); log('[夜間庇護] 已封閉,承諾已達成清除pending防恢復空轉 E116'); return true }
    if (digInBusy) {
      log('[夜間庇護] digIn進行中,等待完成不計失敗不重排')
      const _t0 = Date.now(); while (digInBusy && Date.now() - _t0 < 45000 && bot.health > 0) await sleep(400)
      if (isEnclosedNow()) { sheltered = true; bot.museSheltered = true; clearPendingCommit('nightShelter'); saveMemory(); log('[夜間庇護] digIn完成已封閉,清除pending E116'); return true }
      log('[夜間庇護] digIn結束仍未封閉,接續正式庇護嘗試')
    }
    // NO_THRESHOLD:夜間庇護冷卻門刪除
    globalThis.__lastNightShelterAttemptAt = Date.now()
  }
  // NO_THRESHOLD:失敗熔斷跳過門刪除,只記錄學習,agent 決定重試或換策略
  let _awPre = null // AWARENESS_V1: rulebook + feasibility before start, situation experience after
  try { _awPre = aw().preCheck(name, awarenessFacts(name)) } catch (e) { _awPre = null }
  if (_awPre && !_awPre.allow) { // NO_THRESHOLD:意識規則改警告資訊,不擋執行
    globalThis.__awarenessSuggest = { task: name, instead: _awPre.rule.instead, rule: _awPre.rule.id, at: Date.now() }
    log('[意識警告] NO_THRESHOLD 不擋', name, '規則:', _awPre.rule.id, '建議改:', _awPre.rule.instead)
  }
  citeKnowledge(name) // KB_RETRIEVAL_V1 技能開始引用相關攻略
  const t0 = Date.now()
  const gen = taskGeneration
  // TASK_COMMIT_V1:小目標承諾開始,最小執行時間內planner/佇列刷新不得覆蓋
  const _prevCommit = pendingCommits().find(x => x.id === name) || null
  taskCommit = { id: name, label: (_prevCommit && _prevCommit.label) || commitLabel(name), startedAt: t0, minUntil: t0 + (COMMIT_MIN_MS[name] || 15000), attempt: (_prevCommit ? (_prevCommit.attempt || 1) : 1), beforeCounts: commitCounts(), progressText: (_prevCommit && _prevCommit.progressText) || '開始' }
  if (_prevCommit && _prevCommit.pending) { memory.taskFlow = memory.taskFlow || { unfinishedSwitches: 0, interrupts: 0, resumes: 0, falseSuccessBlocked: 0, failureClasses: {} }; memory.taskFlow.resumes = (memory.taskFlow.resumes || 0) + 1; log('[任務流程] checkpoint恢復', name, '第' + taskCommit.attempt + '次', '保留進度:', taskCommit.progressText) }
  log('[小目標承諾] 開始', name, taskCommit.label, '第' + taskCommit.attempt + '/' + COMMIT_MAX_ATTEMPTS + '次', '最小執行', Math.round((COMMIT_MIN_MS[name] || 15000) / 1000) + 's')
  { const _pf = preflightTask(name); taskCommit.preflight = _pf; if (!_pf.ok) log('[任務流程] preflight缺前置', name, _pf.missing.join(','), '技能內補前置/政策取消,不盲跑') }
  const beforePos = bot.entity.position.clone()
  const beforeInv = invStr()
  lastFailureReason = ''
  globalThis.__policyCancel = false // 審計2325:黃昏政策取消不是任務失敗
  const gapMs = lastTaskEndAt ? t0 - lastTaskEndAt : 0
  refreshQueue('任務開始')
  const nextUp = taskQueue.find(t => t.id !== name)
  log('[佇列] 開始', name, '距上任務結束停頓=' + gapMs + 'ms', '預排下一步=' + (nextUp ? nextUp.label : '無'))
  // 執行中持續預規劃：狀態變化時下一步已排好，結束即接續
  const planTimer = setInterval(() => refreshQueue('執行中預排'), 1500)
  let ok
  try { ok = await fn() } catch (e) { lastFailureReason = e.message; if (String(e.message).startsWith('URGENT_PLAN_INTERRUPT')) { globalThis.__policyCancel = true; log('[採納插隊] 中斷低優先任務', name, e.message) } ok = false } finally { clearInterval(planTimer) }
  let verified = ok === false ? false : (verify ? !!verify() : !!ok) // 審計2125:函式回傳false不得被絕對值verify(如已有熟食>0)翻成假成功
  // 成功驗證防誤判：死亡中斷、或瞬間完成且背包/位置毫無變化，不算成功
  if (gen !== taskGeneration) { verified = false; lastFailureReason = '任務中死亡中斷' }
  const moved = bot.entity.position.distanceTo(beforePos)
  // audit2225:placeTorch從副手放置,invStr不含副手槽,成功插火把被誤判失敗,故豁免
  if (verified && Date.now() - t0 < 800 && moved < 0.5 && invStr() === beforeInv && !['nightShelter', 'craftChain', 'organizeInventory', 'scanSurroundings', 'equipArmor', 'discardJunk', 'chestStore', 'craftTorches', 'collectDrops', 'sealShelter', 'starterBase', 'placeTorch'].includes(name)) { // 審計2058:背包本來就整齊時瞬間完成是真成功
    verified = false; lastFailureReason = '驗證誤判防護:瞬間完成但無狀態變化'
    log('[驗證誤判防護]', name, '改判失敗')
  }
  const _elapsedMs = Date.now() - t0
  const _delta = commitDelta(taskCommit ? taskCommit.beforeCounts : {}, commitCounts())
  if (taskCommit) taskCommit.progressText = _delta.text
  const _critic = criticCheck(name, taskCommit ? taskCommit.beforeCounts : {}, commitCounts()) // INTEGRATION_V2
  if (verified && _critic === 'fail' && _delta.gained === 0) { verified = false; lastFailureReason = 'critic謂詞未過:無目標增量'; log('[critic]', name, '改判失敗') }
  const _interrupted = /INTERRUPT/.test(lastFailureReason || '') || gen !== taskGeneration
  // TASK_COMMIT_V1:子步驟(如hunt無動物)設的policyCancel旗標殘留到collectFood長跑結束,舊版整段誤標政策取消不計失敗直接換目標;
  // 只有短任務或真刷怪風險延後才算政策取消,長跑未完成=未達增量,保留承諾恢復
  const policyCancelled = !verified && !!globalThis.__policyCancel && (_elapsedMs < 30000 || nightRisk().mustShelter || _interrupted)
  if (!verified && !lastFailureReason) lastFailureReason = '未達完成增量(' + _delta.text + ',耗時' + Math.round(_elapsedMs / 1000) + 's)'
  log('[小目標進度]', name, verified ? '完成' : policyCancelled ? '政策延後' : '未完成', '增量:', _delta.text, '耗時=' + Math.round(_elapsedMs / 1000) + 's', verified ? '' : '原因:' + lastFailureReason)
  { const _fc = recordTaskExperience(name, verified, policyCancelled, _interrupted, lastFailureReason, _delta.text, _elapsedMs); if (_fc) log('[任務流程] 失敗分類', name, _fc, '下一步:', memory.taskFlow.lastFailure.nextStrategy) }
  try { if (!policyCancelled && !_interrupted) aw().postRecord(name, _awPre, { ok: verified, failureClass: verified ? null : classifyTaskFailure(name, lastFailureReason, policyCancelled, _interrupted), seconds: _elapsedMs / 1000 }) } catch {} // AWARENESS_V1
  log(`[技能] ${name} requires=${SKILLS[name]?.requires} provides=${SKILLS[name]?.provides} 結果=${verified ? '成功' : policyCancelled ? '政策取消' : '失敗'} 耗時=${Math.round((Date.now()-t0)/1000)}s`)
  { const m = memory.metrics; if (!policyCancelled) { m.attempts++; if (verified) m.successes++; else m.failures++ }
    if (gapMs > 0 && gapMs < 60000) { m.gapTotal = (m.gapTotal || 0) + gapMs; m.gapSamples++ }
    const ts = m.taskStats[name] = m.taskStats[name] || { attempts: 0, successes: 0, failures: 0, totalMs: 0 }
    if (!policyCancelled) { ts.attempts++; if (verified) ts.successes++; else ts.failures++ } ts.totalMs += Date.now() - t0; ts.lastAt = new Date().toISOString() }
  if (!policyCancelled) recordEvent(verified ? 'task_complete' : 'task_failed', { task: name, ms: Date.now() - t0, goal: currentGoal }, !verified && (taskFailures[name] || 0) >= 1)
  if (verified) { memory.skills[name] = (memory.skills[name] || 0) + 1; memory.completedTasks.push({ name, at: new Date().toISOString(), pos: posStr() }) }
  else if (!policyCancelled) memory.failedTasks.push({ name, at: new Date().toISOString(), pos: posStr() })
  memory.completedTasks = memory.completedTasks.slice(-50); memory.failedTasks = memory.failedTasks.slice(-50)
  saveMemory()
  const breaker = breakerState() // audit1825:breaker未定義致成功/失敗記帳拋錯,跳過承諾清除,舊pending反覆插隊中斷新任務
  if (!verified && globalThis.__policyCancel) { log('[政策取消]', name, '黃昏/夜晚政策主動取消,不計失敗不熔斷'); globalThis.__policyCancel = false }
  else if (verified) { delete taskFailures[name]; delete breaker[name] } else {
    taskFailures[name] = (taskFailures[name] || 0) + 1
    const count = taskFailures[name]
    const cooldownMs = count >= 3 ? 180000 : count >= 2 ? 60000 : 0
    breaker[name] = { count, lastAt: new Date().toISOString(), cooldownUntil: cooldownMs ? Date.now() + cooldownMs : 0,
      reason: lastFailureReason || '驗證未通過', goal: currentGoal, bucket: posBucket(), pos: posStr() }
    memory.failureLog = (memory.failureLog || []).concat([{ name, count, at: breaker[name].lastAt, reason: breaker[name].reason, goal: currentGoal, pos: posStr() }]).slice(-30)
    if (cooldownMs) log('[熔斷啟動]', name, '連續失敗' + count + '次', '冷卻' + (cooldownMs / 1000) + 's換備案', '原因:', breaker[name].reason)
    saveMemory()
  }
  // TASK_COMMIT_V1:完成清承諾;未完成(中斷/政策延後/有部分增量/已達最小執行)保留待恢復,上限3次,達上限明確放棄
  if (taskCommit && taskCommit.id === name) {
    if (gen !== taskGeneration) { clearPendingCommit(name); saveMemory(); log('[狀態變化] 任務', name, '因狀態變化中斷,不保留待恢復,依新狀態重排') } // STATE_CHANGE_RESET_V1
    else if (verified) { clearPendingCommit(name); saveMemory(); log('[小目標承諾] 完成', name, '增量:', _delta.text) }
    else if (taskCommit.attempt < COMMIT_MAX_ATTEMPTS || policyCancelled) { // TASK_COMMIT_V11; audit1625夜間+audit1025白天環境缺料政策取消皆不耗attempt(舊版白天無羊/無動物仍推到3/3+快失敗熔斷)
      // audit1925: policy_deferred resumeAfter 30s (1855 fix)
      const _pend = { id: name, label: taskCommit.label, attempt: policyCancelled ? taskCommit.attempt : taskCommit.attempt + 1, pending: true, reason: lastFailureReason || '未完成', progressText: _delta.text, resumeAfter: Date.now() /* NO_THRESHOLD 重試冷卻刪除 */, at: new Date().toISOString(), failureClass: classifyTaskFailure(name, lastFailureReason, policyCancelled, _interrupted), checkpoint: { pos: [Math.round(bot.entity.position.x), Math.round(bot.entity.position.y), Math.round(bot.entity.position.z)], hp: Math.round(bot.health), food: bot.food, beforeCounts: taskCommit.beforeCounts, delta: _delta.text, goal: currentGoal } }
      pushPendingCommit(_pend); saveMemory(); log('[小目標承諾] 未完成保留待恢復', name, '下次第' + _pend.attempt + '/' + COMMIT_MAX_ATTEMPTS + '次', '原因:', _pend.reason, '待恢復佇列:', pendingCommits().map(x => x.id).join('>'), '緊急/夜間結束後優先恢復,不換目標')
    } else {
      clearPendingCommit(name); saveMemory()
      log('[小目標承諾] 放棄', name, '已達重試上限' + COMMIT_MAX_ATTEMPTS + '次或無進展', '原因:', lastFailureReason || '未完成')
    }
    taskCommit = null
  }
  lastTaskEndAt = Date.now(); lastTaskId = name
  // TABLE_CARRY_V1:技能結束順手回收隨身工作台(封閉/水中/敵近由 reclaim 內部延後,基地台不拆)
  if (memory.tempCraftingTable && !['starterBase', 'nightShelter', 'sealShelter', 'escapeWater', 'fleeOrFight', 'sleep'].includes(name)) { try { await reclaimTempTable('技能結束:' + name) } catch {} }
  refreshQueue('任務結束')
  const nextTask = taskQueue.find(t => t.id !== name) || taskQueue[0]
  log('[佇列] 結束', name, verified ? '成功' : policyCancelled ? '政策取消(不計失敗)' : '失敗(連續' + (taskFailures[name] || 0) + '次)', '立即接續=' + (nextTask ? nextTask.label : '規劃中'))
  if (!verified && !policyCancelled) await sleep(250) // 快速退避換備案，不站著想（原 2000ms）
  if (_elapsedMs < 1500) await sleep(1500 - _elapsedMs) // EXEC_SERIAL_V2 anti-spin: 0s policy-cancel cycle saturated CPU/event-loop (restart storm)
  return verified
}

const _logThrottle = new Map() // ARBITER_V1: identical log lines within 10s suppressed+counted (seal loop 349/2min, shelter reflex 252k lines)
function log (...args) {
  const text = args.map(a => typeof a === 'string' ? a : '').join(' ')
  { const _key = args.map(a => String(a)).join(' ').slice(0, 200); const _now = Date.now(); const _e = _logThrottle.get(_key)
    if (_e && _now - _e.at < 10000) { _e.suppressed++; return }
    if (_e && _e.suppressed > 0) console.log(new Date().toISOString(), '[log節流] 上行重複抑制', _e.suppressed, '次')
    if (_logThrottle.size > 500) _logThrottle.clear()
    _logThrottle.set(_key, { at: _now, suppressed: 0 }) }
  if (/失敗|放棄|找不到|無參考面|逾時|No path|不可達|未持續|移動不足/.test(text) && !text.includes('[佇列]') && !text.includes('[技能]') && !text.includes('[熔斷]') && !text.includes('[小目標') && !text.includes('[政策取消]') && !text.includes('[子步驟]') && !text.includes('[任務流程]')) lastFailureReason = text.slice(0, 160)
  console.log(new Date().toISOString(), ...args)
}
function inv () { return bot.inventory.items() }
function count (name) { const off = bot.inventory && bot.inventory.slots[45]; return inv().filter(i => i.name === name).reduce((s, i) => s + i.count, 0) + (off && off.name === name ? off.count : 0) } // OFFHAND_V1:副手火把/食物/方塊計入攜帶量,門檻不誤判0
function countAny (names) { return names.reduce((s, n) => s + count(n), 0) }
function has (name) { return count(name) > 0 }
function item (name) { return inv().find(i => i.name === name) }
function posStr () { const p = bot.entity.position; return `(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})` }
function invStr () { const m = {}; for (const i of inv()) m[i.name] = (m[i.name] || 0) + i.count; return Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}x${v}`).join(' ') || '(空)' } // 審計2125:排序避免整理背包換槽位順序繞過瞬間完成防護
function stateLog (tag) {
  log(`[state:${tag}] pos=${posStr()} hp=${bot.health} food=${bot.food} time=${bot.time ? bot.time.timeOfDay : '?'} goal=${currentGoal} inv=${invStr()}`)
}

// [全成就主線] advancements 資料接入（伺服器 world/advancements/<muse uuid>.json）
const ADV_IDS = ["story/root", "story/mine_stone", "story/upgrade_tools", "story/smelt_iron", "story/obtain_armor", "story/lava_bucket", "story/iron_tools", "story/deflect_arrow", "story/form_obsidian", "story/enter_the_nether", "story/shiny_gear", "story/enchant_item", "story/cure_zombie_villager", "story/follow_ender_eye", "story/enter_the_end", "nether/root", "nether/return_to_sender", "nether/find_bastion", "nether/obtain_ancient_debris", "nether/fast_travel", "nether/find_fortress", "nether/obtain_crying_obsidian", "nether/distract_piglin", "nether/ride_strider", "nether/uneasy_alliance", "nether/loot_bastion", "nether/use_lodestone", "nether/netherite_armor", "nether/get_wither_skull", "nether/obtain_blaze_rod", "nether/charge_respawn_anchor", "nether/ride_strider_in_overworld", "nether/explore_nether", "nether/summon_wither", "nether/brew_potion", "nether/create_beacon", "nether/all_potions", "nether/create_full_beacon", "nether/all_effects", "end/root", "end/kill_dragon", "end/dragon_egg", "end/enter_end_gateway", "end/respawn_dragon", "end/dragon_breath", "end/find_end_city", "end/elytra", "end/levitate", "adventure/root", "adventure/voluntary_exile", "adventure/kill_a_mob", "adventure/trade", "adventure/honey_block_slide", "adventure/ol_betsy", "adventure/fall_from_world_height", "adventure/sleep_in_bed", "adventure/hero_of_the_village", "adventure/throw_trident", "adventure/shoot_arrow", "adventure/kill_all_mobs", "adventure/totem_of_undying", "adventure/summon_iron_golem", "adventure/two_birds_one_arrow", "adventure/whos_the_pillager_now", "adventure/arbalistic", "adventure/adventuring_time", "adventure/sound_of_music", "adventure/light_as_a_rabbit", "adventure/is_it_a_bird", "adventure/is_it_a_balloon", "adventure/is_it_a_plane", "adventure/crafters_crafting_crafters", "adventure/light_up", "adventure/who_needs_rockets", "adventure/under_lock_and_key", "adventure/revaulting", "adventure/blowback", "adventure/over_overkill", "husbandry/root", "husbandry/plant_seed", "husbandry/breed_an_animal", "husbandry/tame_an_animal", "husbandry/fishy_business", "husbandry/safely_harvest_honey", "husbandry/total_beelocation", "husbandry/two_by_two", "husbandry/complete_catalogue", "husbandry/tactical_fishing", "husbandry/balanced_diet", "husbandry/obtain_netherite_hoe", "husbandry/wax_on", "husbandry/wax_off", "husbandry/axolotl_in_a_bucket", "husbandry/kill_axolotl_target", "husbandry/froglights", "husbandry/leash_all_frog_variants", "husbandry/feed_snifflet", "husbandry/plant_any_sniffer_seed", "husbandry/allay_deliver_item_to_player", "husbandry/allay_deliver_cake_to_note_block", "husbandry/obtain_sniffer_egg", "husbandry/ride_a_boat_with_a_goat", "husbandry/make_a_sign_glow", "husbandry/remove_wolf_armor", "husbandry/repair_wolf_armor"]
let _advCache = null, _advAt = 0
function readAdvancements () {
  if (_advCache && Date.now() - _advAt < 30000) return _advCache
  try {
    const fs = require('fs')
    const _dirs = [process.env.MC_SERVER_DIR, '/srv/minecraft/server', require('path').join(__dirname, '..', 'server'), require('path').join(__dirname, 'server')].filter(Boolean)
    const _dir = _dirs.find(d => { try { return fs.existsSync(d + '/usercache.json') } catch { return false } })
    if (!_dir) throw new Error('usercache.json not found in ' + _dirs.join(','))
    const uc = JSON.parse(fs.readFileSync(_dir + '/usercache.json', 'utf8'))
    const me = uc.find(u => u.name === (process.env.MC_USERNAME || 'muse'))
    if (!me) throw new Error('usercache has no ' + (process.env.MC_USERNAME || 'muse'))
    globalThis.__advFile = _dir + '/world/advancements/' + me.uuid + '.json'; const raw = JSON.parse(fs.readFileSync(globalThis.__advFile, 'utf8')) // INFO_EVENT_V1 成就檔mtime監看
    const done = ADV_IDS.filter(id => raw['minecraft:' + id] && raw['minecraft:' + id].done)
    const byTab = {}
    for (const id of ADV_IDS) { const t = id.split('/')[0]; byTab[t] = byTab[t] || { done: 0, total: 0 }; byTab[t].total++; if (done.includes(id)) byTab[t].done++ }
    const recent = done.map(id => ({ id, at: Math.max(...Object.values(raw['minecraft:' + id].criteria || {}).map(v => Date.parse(v) || 0)) })).sort((a, b) => b.at - a.at).slice(0, 5)
    const next = ADV_IDS.filter(id => !done.includes(id)).slice(0, 8)
    _advCache = { done, doneCount: done.length, total: ADV_IDS.length, byTab, recent, next, recipesDone: Object.keys(raw).filter(k => k.includes(':recipes/') && raw[k].done).length }
  } catch (e) { const _prev = _advCache; _advCache = (_prev && _prev.doneCount > 0) ? { ..._prev, error: String(e.message || e), stale: true } : { done: [], doneCount: 0, total: ADV_IDS.length, byTab: {}, recent: [], next: ADV_IDS.slice(0, 8), error: String(e.message || e) } }
  _advAt = Date.now(); bot.museAdvancements = bot.duetAdvancements = _advCache; return _advCache
}

function setGoal (g, reason = '') { if (g !== currentGoal) { lastGoalChangeAt = Date.now(); log(taskCommit ? '[子步驟]' : '[goal切換]', taskCommit ? taskCommit.id + ':' : '', currentGoal, '→', g, reason ? `原因:${reason}` : '', posStr()); currentGoal = g; try { touchInfoMemory('goal', true) } catch {} const day = bot.time ? Math.floor(bot.time.age / 24000) + 1 : 1; const adv = readAdvancements(); bot.museGoal = bot.duetGoal = `Muse 全成就挑戰 Day ${day}｜成就 ${adv.doneCount}/${adv.total}｜${g}` + commitGoalSuffix() } } // TASK_COMMIT_V1:承諾中小目標固定顯示,子步驟切換不算換目標



// ===== Flagship harness (KradleBench-style): events, metrics, approved skills =====
const EVENTS_FILE = path.join(__dirname, 'events.json')
const TRIGGER_FILE = path.join(__dirname, 'planner-trigger.json')
const METRICS_FILE = path.join(__dirname, 'metrics.json')
memory.metrics = memory.metrics || { deaths: 0, attempts: 0, successes: 0, failures: 0, gapTotal: 0, gapSamples: 0, taskStats: {}, startedAt: new Date().toISOString() }
{ const _floor = readDeathsFloor(); if (_floor > (memory.metrics.deaths || 0)) { log('[死亡數恢復] memory deaths=', memory.metrics.deaths, '下限檔=', _floor, '取下限'); memory.metrics.deaths = _floor } }
const recentEvents = []
let lastTriggerAt = 0
let lastHpSeen = null
let lastGoalChangeAt = Date.now()
let idleEventAt = 0
function recordEvent (type, detail = {}, trigger = false) {
  const ev = eventBus.publish(type, detail) // 即時分發反射/佇列訂閱者+jsonl+socket廣播,量測dispatchMs
  recentEvents.push(ev); while (recentEvents.length > 40) recentEvents.shift()
  writeAtomic(EVENTS_FILE, () => JSON.stringify({ updatedAt: new Date().toISOString(), events: recentEvents }, null, 2)) // ATOMIC_WRITE_V1: was writeFileSync on every event
  if (trigger) { try { writeStateSnapshot() } catch {} } // 事件即時快照，規劃者讀到最新狀態
  const triggerDebounceMs = ['death', 'low_hp', 'damage', 'kicked', 'watchdog_restart'].includes(type) ? 30 * 1000 : 90 * 1000 // 規劃即時喚醒:原5min去抖,hook每10s輪詢
  if (trigger && Date.now() - lastTriggerAt > triggerDebounceMs) {
    lastTriggerAt = Date.now()
    writeAtomic(TRIGGER_FILE, JSON.stringify({ at: ev.at, type, detail, acked: false }, null, 2)) // ATOMIC_WRITE_V1
    log('[事件觸發規劃]', type, JSON.stringify(detail).slice(0, 160))
  }
  return ev
}
// ===== 事件匯流排訂閱者:事件即時觸發反射/佇列(取代任務邊界/30s/1.5s輪詢) =====
let reflexBusy = false
let reflexPending = null
let lastReflexAt = 0
let snapshotTimer = null
function requestReflex (reason, ev) {
  // COMBAT_SURVIVAL_V4:敵對12格/苦力怕10格/無盾骷髏16格/hp<=12 立即反射;先中斷主任務搶回控制權
  const near = typeof nearestHostile === 'function' ? nearestHostile(16) : null
  const nearD = near ? bot.entity.position.distanceTo(near.position) : 99
  const urgent = bot.health <= 12 || nearD <= 12 || (near && near.name === 'creeper' && nearD <= 10) ||
    (near && near.name === 'skeleton' && nearD <= 16 && !(typeof has === 'function' && has('shield'))) ||
    (typeof nightExposed === 'function' && nightExposed() && nearD <= 16)
  // audit0355死亡#58/#59:水中/escapeWater中戰鬥反射插隊後fleeOrFight無敵對回false,溺水自救被打斷氧氣歸零;低血無敵對也不插隊(進食交主迴圈)
  if (currentSkill === 'escapeWater' || (typeof physicallyInWater === 'function' && physicallyInWater()) || (bot.oxygenLevel ?? 20) <= 16) { reflexPending = reason; log('[事件匯流排] 水中/自救中不插隊戰鬥反射', reason, 'oxygen=', bot.oxygenLevel); return }
  if (!near) { reflexPending = reason; log('[事件匯流排] 無16格內敵對,不插隊fleeOrFight', reason, 'hp=', bot.health); return }
  if (!urgent) { reflexPending = reason; return }
  if (reflexBusy || Date.now() - lastReflexAt < 1500) { reflexPending = reason; return }
  if (_execOwner && !['fleeOrFight', 'escapeWater'].includes(_execOwner)) { globalThis.__combatReflex = true; reflexPending = reason; log('[仲裁] 生存動作進行中反射改pending不平行', _execOwner, reason); return } // ARBITER_V1
  reflexBusy = true; lastReflexAt = Date.now(); reflexPending = null
  const t0 = Date.now()
  globalThis.__combatReflex = true
  if (inSingleSlot()) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.stopDigging() } catch {}; try { bot.clearControlStates() } catch {} } // INTENT_V1槽外反射只送意圖
  log('[事件匯流排] 緊急反射啟動', reason, 'hp=', bot.health, '敵對=', near ? near.name + '@' + nearD.toFixed(1) : '無', '事件seq=', ev && ev.seq)
  ;(async () => {
    try {
      const acted = typeof fleeOrFight === 'function' ? await runSkill('fleeOrFight', async () => { globalThis.__inCombatReflex = true; try { return await fleeOrFight() } finally { globalThis.__inCombatReflex = false } }, () => true) : false
      if ((!acted || bot.health < 16) && typeof eatIfNeeded === 'function') await eatIfNeeded()
      log('[事件匯流排] 緊急反射完成', reason, '反應延遲ms=', Date.now() - t0, 'hp=', bot.health)
    } catch (e) { log('[事件匯流排] 反射錯誤', e.message) } finally {
      globalThis.__inCombatReflex = false; globalThis.__combatReflex = false; reflexBusy = false
      if (reflexPending && bot.health > 0) { const r = reflexPending; reflexPending = null; lastReflexAt = 0; requestReflex(r, ev) }
    }
  })()
}
for (const t of ['damage', 'low_hp', 'hostile_near']) eventBus.on(t, ev => { if (started && bot.health > 0) requestReflex(t, ev) })
for (const t of ['task_complete', 'task_failed', 'plan_done', 'dawn', 'nightfall', 'death', 'plan_arrived']) {
  eventBus.on(t, () => { try { refreshQueue('事件:' + t) } catch {} // 佇列即時重排,不等1.5s預排定時器
    if (!snapshotTimer) snapshotTimer = setTimeout(() => { snapshotTimer = null; try { writeStateSnapshot() } catch {} }, 250) }) // 事件後250ms快照(原3s輪詢)
}
function requestUrgentInterrupt (plan) {
  const adoptedMs = plan.adoptedAt ? Date.parse(plan.adoptedAt) : 0
  const latency = adoptedMs ? Math.round((Date.now() - adoptedMs) / 1000) : null
  const hostileClose = typeof nearestHostile === 'function' && nearestHostile(8)
  const exposed = typeof nightExposed === 'function' && nightExposed()
  const direct = plan.source === 'danmaku_direct'
  const _inMinWindow = taskCommit && Date.now() < taskCommit.minUntil // INTEGRATION_V2:最小執行窗內採納不插隊,等邊界
  if (!_inMinWindow && (direct ? DIRECT_INTERRUPTIBLE_TASKS : LOW_PRIORITY_TASKS).has(currentSkill) && bot.health > 10 && !hostileClose && !exposed && !reflexBusy) {
    urgentInterrupt = { planId: plan.id, at: Date.now(), fromTask: currentSkill, direct }
    globalThis.__policyCancel = true
    if (inSingleSlot()) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.stopDigging() } catch {}; try { bot.clearControlStates() } catch {} } // INTENT_V1
    log('[採納插隊] 緊急計畫中斷低優先任務', currentSkill, 'plan=', plan.id, '採納到中斷秒=', latency)
  } else {
    log('[採納插隊] 緊急計畫等任務邊界', plan.id, 'current=', currentSkill || '無', 'hp=', bot.health, 'hostileClose=', !!hostileClose, 'nightExposed=', !!exposed, '採納到到達秒=', latency)
  }
}
// plan-queue.json 即時 watch:規劃計畫一寫入就標記+重排佇列,主迴圈下個邊界優先拾取(安全閘不變)
let planArrivedAt = 0
let announcedPlanId = '' // 審計0225:fs.watch同一計畫觸發3次,plan_arrived事件三連發
try {
  fs.watch(path.join(__dirname, 'plan-queue.json'), () => {
    planArrivedAt = Date.now()
    try { const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'plan-queue.json'), 'utf8'))
      if (plan && plan.id && plan.id !== lastPlanId && plan.id !== announcedPlanId) { announcedPlanId = plan.id; log('[事件匯流排] 新計畫到達', plan.id, 'priority=', plan.priority || 'normal'); recordEvent('plan_arrived', { planId: plan.id, priority: plan.priority || 'normal' })
        if (plan.priority === 'urgent') requestUrgentInterrupt(plan) } } catch {}
  })
} catch (e) { console.log('[事件匯流排] plan watch 失敗,退回主迴圈拾取', e.message) }
// ADOPTED_DIRECT_V1: 採納白名單簡單動作直注佇列,不等 planner;watch 到達即中斷低優先任務
let announcedAdoptedId = ''
try {
  fs.watch(__dirname, (ev, fn) => { if (fn && fn !== 'adopted-queue.json') return;
    try { const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'adopted-queue.json'), 'utf8'))
      if (plan && plan.id && plan.id !== announcedAdoptedId) { announcedAdoptedId = plan.id; log('[採納直達] 到達', plan.id, '任務:', (plan.tasks||[]).map(t=>t.id).join(' → ')); requestUrgentInterrupt(plan) } } catch {}
  })
} catch (e) { console.log('[採納直達] watch 失敗,退回主迴圈拾取', e.message) }
// ===== 事件匯流排訂閱者結束 =====
function metricsSnapshot () {
  const m = memory.metrics
  const perTask = {}
  for (const [k, v] of Object.entries(m.taskStats || {})) perTask[k] = { ...v, successRate: v.attempts ? +(v.successes / v.attempts).toFixed(3) : null }
  return { at: new Date().toISOString(), deaths: m.deaths, attempts: m.attempts, successes: m.successes, failures: m.failures,
    successRate: m.attempts ? +(m.successes / m.attempts).toFixed(3) : null,
    avgGapMs: m.gapSamples ? Math.round(m.gapTotal / m.gapSamples) : null, gapSamples: m.gapSamples,
    nightsHp15: memory.nightsHp15 || 0, pillar: { attempts: m.pillarAttempts || 0, success: m.pillarSuccess || 0, rate: m.pillarAttempts ? +((m.pillarSuccess || 0) / m.pillarAttempts).toFixed(3) : null }, place: { attempts: m.placeAttempts || 0, success: m.placeSuccess || 0 }, watchdogRestarts: m.watchdogRestarts || 0, milestones: { bed: !!memory.bed, farm: !!memory.farm, animalPen: !!memory.animalPen, treehouse: !!memory.treehouse },
    score: (() => { try { const adv = readAdvancements(); const sr = m.attempts ? m.successes / m.attempts : 0; return { total: +(adv.doneCount * 2 + sr * 30 - m.deaths * 5 + (memory.nightsHp15 || 0) * 3).toFixed(1), advancements: adv.doneCount, successRate: +sr.toFixed(3), deaths: m.deaths, formula: '成就*2+成功率*30-死亡*5+安穩夜*3 (Kradle/MineCollab式複合評測)' } } catch { return null } })(),
    perTask, taskFlow: taskFlowState(), startedAt: m.startedAt }
}
function writeMetrics () { try { const snap = metricsSnapshot(); writeAtomic(METRICS_FILE, () => JSON.stringify(snap, null, 2)); saveMemory() } catch {} } // ATOMIC_WRITE_V1 // metrics 持久化不因重啟歸零
// 核准技能格式:首行 // coder-skill {"id":..,"requires":..,"provides":..} + 沙盒程式體
// 只解析 metadata,不再 require 進主程序;每次執行走 coder-sandbox 子程序(白名單API/逾時/無fs-net)
const APPROVED_SKILLS = {}
const _approvedMtimes = {}
function loadApprovedSkills () {
  const dir = path.join(__dirname, 'skills-approved')
  let files = []
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.js')) } catch { return }
  for (const f of files.slice(0, 20)) {
    try {
      const full = path.join(dir, f)
      if (fs.statSync(full).size > 32768) { log('[核准技能拒絕] 過大', f); continue }
      const src = fs.readFileSync(full, 'utf8')
      const m = src.match(/^\/\/ coder-skill (\{.*\})\n/)
      if (!m) { log('[核准技能拒絕] 缺 coder-skill header(舊格式不再主程序執行)', f); continue }
      const meta = JSON.parse(m[1])
      const code = src.slice(m[0].length)
      if (!/^[a-zA-Z][a-zA-Z0-9_]{2,40}$/.test(meta.id || '')) { log('[核准技能拒絕] id格式錯誤', f); continue }
      const problems = coderSandbox.reviewCode(code)
      if (problems.length) { log('[核准技能拒絕] 審查未過', f, problems.join(';')); continue }
      APPROVED_SKILLS[meta.id] = { id: meta.id, requires: meta.requires, provides: meta.provides, code }
      _approvedMtimes[f] = fs.statSync(full).mtimeMs
      SKILLS[meta.id] = { requires: meta.requires || 'planner skill', provides: meta.provides || 'custom skill output' }
      log('[核准技能載入-沙盒]', meta.id, 'from', f)
    } catch (e) { log('[核准技能載入失敗]', f, e.message) }
  }
}
loadApprovedSkills()
// 熱載入（Mindcraft coder / YC harness 寫腳本即執行的方法，保留靜態審查）：
// skills-approved/ 新檔或修改後 5 秒內載入並加入白名單，免重啟、直播不斷線。
setInterval(() => {
  try {
    const dir = path.join(__dirname, 'skills-approved')
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'))
    const changed = files.some(f => _approvedMtimes[f] !== fs.statSync(path.join(dir, f)).mtimeMs)
    if (changed) { log('[核准技能熱載入] 偵測變更，重新載入'); loadApprovedSkills(); registerApprovedTasks() }
  } catch {}
}, 5000)
// ===== Flagship harness end =====

// ===== LLM規劃迴圈（Muse子代理當大腦，無外部API）=====
// 介面檔案（內部，不對外）：state.json 狀態快照、plan-queue.json 規劃者任務佇列、plan-result.json 執行結果
const STATE_FILE = path.join(__dirname, 'state.json')
const BRIEF_FILE = path.join(__dirname, 'situation-brief.txt') // AWARENESS_V1: short planner brief beside state.json (bot's own sensors only, no chat text)
let _stateTmpSeq = 0
const PLAN_FILE = path.join(__dirname, 'plan-queue.json')
const PLAN_RESULT_FILE = path.join(__dirname, 'plan-result.json')
const ADOPTED_FILE = path.join(__dirname, 'adopted-queue.json') // ADOPTED_DIRECT_V1
const ADOPTED_RESULT_FILE = path.join(__dirname, 'adopted-result.json')
let lastAdoptedDirectId = memory.lastAdoptedDirectId || ''
let lastPlanId = memory.lastCompletedPlanId || '' // 審計0225:已完成計畫重啟後不重播;未完成計畫仍可續跑

// ===== 積木補齊 43+27（2026-12-13）：新技能積木 =====
const WATER_BLOCKS = ['water', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column']
// WATER_DEF_V1 (2026-12-15 使用者:為啥常卡水裡/角色判定定義問題):
// 根因:①淺岸只腳濕 physicallyInWater=true,sustainedDry 永遠不成立,站在岸階還游泳輪替;
// ②isInWaterNow 用氧氣<15,上岸後氧氣未滿仍判水中,反射重觸發;③眼高用+1.5格判定與
// 真實眼高1.62/水面高度不符,浮面 bobbing 誤判。改統一分類: dry/shallow/swimming/submerged。
function classifyWaterState (s) { // 純函式供模擬測試
  if (s.eyeWater) return 'submerged'
  if (s.feetWater && s.groundBelow) return 'shallow'
  if (s.feetWater || s.entityInWater) return 'swimming'
  return 'dry'
}
function waterState () { // WATER_COORD_V1座標誤判:中心點取整跨格邊界時身體0.6寬跨2-4欄,中心在空氣邊緣在水/牆;四角取樣
  try {
    const p = bot.entity.position
    let eyeWater = false; let feetWater = false; let groundBelow = false
    for (const [ox, oz] of [[0, 0], [0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]]) {
      if (WATER_BLOCKS.includes(bot.blockAt(p.offset(ox, 1.62, oz))?.name)) eyeWater = true
      if (WATER_BLOCKS.includes(bot.blockAt(p.offset(ox, 0.1, oz))?.name)) feetWater = true
      const b = bot.blockAt(p.offset(ox, -0.6, oz))
      if (b?.boundingBox === 'block' && !WATER_BLOCKS.includes(b.name)) groundBelow = true
    }
    // 眼在水格但已高於水面(水面約格頂-0.125):浮面換氣中不算沉水,避免bobbing抖動誤判
    if (eyeWater && (bot.oxygenLevel ?? 20) >= 20 && bot.entity.velocity?.y > -0.05) eyeWater = false
    return classifyWaterState({ eyeWater, feetWater, groundBelow, entityInWater: !!bot.entity?.isInWater })
  } catch { return 'dry' }
}
function isInWaterNow () { return waterState() !== 'dry' } // 氧氣是結果不是位置,不再單獨判水中
let waterReflexBusy = false
function eyeInWater () { try { const e = bot.blockAt(bot.entity.position.offset(0, 1.62, 0)); return WATER_BLOCKS.includes(e?.name) } catch { return false } }
function physicallyInWater () { return waterState() !== 'dry' }
function shallowGrounded () { // 遲滯:淺水站穩+氧氣滿+鄰格有乾站立面才算上岸,防水中台階誤判上岸又走回深水
  if (waterState() !== 'shallow' || !bot.entity.onGround || (bot.oxygenLevel ?? 20) < 18) return false
  const f = bot.entity.position.floored()
  return [[1,0],[-1,0],[0,1],[0,-1],[0,0]].some(([dx, dz]) => { const g = bot.blockAt(f.offset(dx, -1, dz)); const a = bot.blockAt(f.offset(dx, 0, dz)); return g?.boundingBox === 'block' && !WATER_BLOCKS.includes(g.name) && !WATER_BLOCKS.includes(a?.name) })
}
// 審計0955 P0死亡#32:夜隧只查前方2格實心,側/上/下相鄰水體未查,挖穿(68,53,878)湖水灌隧->自救上地表夜間暴露被溺屍殺,全裝掉光
function fluidAdjacentTo (pos, ignoreKeys = new Set()) {
  for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
    const q = pos.offset(dx, dy, dz)
    if (ignoreKeys.has(`${q.x},${q.y},${q.z}`)) continue
    const b = bot.blockAt(q)
    if (b && (WATER_BLOCKS.includes(b.name) || b.name === 'lava')) return b
  }
  return null
}
// audit1455 P0死亡#43:階梯脫困朝已知水體(16,54,914)挖進水坑。目標欄(low/mid/head)+再前一欄任一格相鄰水/熔岩(自身欄除外)即禁挖該方向
function stairDirFluid (p, dx, dz) {
  const ignore = new Set()
  for (let dy = -1; dy <= 3; dy++) ignore.add(`${p.x},${p.y + dy},${p.z}`)
  for (const step of [1, 2]) for (let dy = 0; dy <= 2; dy++) {
    const t = p.offset(dx * step, dy, dz * step); const b = bot.blockAt(t)
    if (b && (WATER_BLOCKS.includes(b.name) || b.name === 'lava')) return b
    const f = fluidAdjacentTo(t, ignore); if (f) return f
  }
  return null
}
// audit1455 P0死亡#43:水中遇drowned不慢挖/不之字陸地逃跑(移動0.4格);封隔+朝最近乾岸跳躍衝刺游泳,無岸墊高/背敵游,貼身舉盾面敵
async function waterHostileEscape (h) {
  if (!h || bot.health <= 0) return false
  const d0 = bot.entity.position.distanceTo(h.position)
  log('[水中敵對] 中止慢挖/之字逃跑', h.name, '距', d0.toFixed(1), 'hp=', bot.health.toFixed(1), posStr())
  try { bot.stopDigging() } catch {}
  if (d0 >= 2 && !physicallyInWater() && typeof placeBarrierToward === 'function') { try { await placeBarrierToward(h) } catch {} } // audit1555死亡#72:水中掩體無參考面必0/2,白耗秒數被drowned貼身
  if (bot.health <= 0) return false
  // audit0025 P0死亡#52: await優先序使Promise.filter拋錯,水中敵對逃生中斷被drowned打死 (merged from live ada9db26)
  // audit1955死亡#77:creeper守岸4.4格,每輪都選同一lands[0](-13,64,794)衝刺135s triedLands=0,
  // 敵對分支continue繞過全部策略輪替,續跑後下沉氧氣20->0溺死全裝掉。已試岸點入記憶換下一個,
  // 氧氣<=12先浮面換氣,岸點試盡先旁柱墊高脫水再背敵游。
  if ((bot.oxygenLevel ?? 20) <= 12) await swimSurface(2500)
  const _memH = waterMemSync()
  const lands = (await findLandCandidates(32)).filter(l => (l.x - bot.entity.position.x) * (h.position.x - bot.entity.position.x) + (l.z - bot.entity.position.z) * (h.position.z - bot.entity.position.z) <= 4 && !_memH.triedLands.has(`${l.x},${l.y},${l.z}`))
  if (lands.length) { const _land = lands[0]; log('[水中敵對] 朝乾岸衝刺游泳目標', _land.toString(), '距', _land.distanceTo(bot.entity.position).toFixed(1), '已試岸點', _memH.triedLands.size); const _prog = await swimToward(_land, 6000); if (!await sustainedDry(600, 1000)) { _memH.triedLands.add(`${_land.x},${_land.y},${_land.z}`); log('[水中敵對] 岸點無進展標記已試 progress=', _prog.toFixed(1), '換下一個岸點/旁柱') } }
  else if (!await tryPillarEscape()) { // 岸點試盡:旁柱墊高脫水,失敗才背敵游
    const dx = bot.entity.position.x - h.position.x; const dz = bot.entity.position.z - h.position.z; const len = Math.hypot(dx, dz) || 1
    log('[水中敵對] 無乾岸/墊高失敗,背敵游泳拉距')
    await swimToward(bot.entity.position.offset(dx / len * 12, 0, dz / len * 12), 5000)
  }
  if (bot.health > 0 && physicallyInWater() && h.isValid !== false && bot.entity.position.distanceTo(h.position) < 3 && typeof raiseShield === 'function') { try { await bot.lookAt(h.position.offset(0, 1, 0)); await raiseShield(500) } catch {} }
  log('[水中敵對] 處理後距', h.isValid === false ? '敵已消失' : bot.entity.position.distanceTo(h.position).toFixed(1), 'hp=', bot.health.toFixed(1), posStr())
  return bot.health > 0 && await sustainedDry(800, 1500)
}
function waterSafe () { return !!bot.vehicle || !physicallyInWater() }
// 審計0655 P0:上船後 physicsTick 停發,watchdog 誤判假連線每32s重啟x21,船上無法逃跑/挖洞被溺屍打死掉全裝。
// 船只是換氣手段不是上岸:任何移動/逃跑/挖洞前先下船,乘船逾45s強制下船(見watchdog)。
let boatCooldownUntil = 0
// audit0825死亡#62 P0:下船後 bot.vehicle 殘留幽靈狀態(伺服器已下船、bot可在陸地走動爬樹,
// vehicle實體卻在遠處水面),sustainedDry見vehicle永遠不算上岸->escapeWater在陸地無限游泳輪次
// 爬上樹冠y82,watchdog每45s強制下船彈回墜落 hp0.5摔死。騎乘時人船同位(<2格),
// vehicle無效/無座標/距>4格必是幽靈,直接清本地狀態不送下船封包。
function clearPhantomVehicle (why = '') {
  const v = bot.vehicle
  if (!v) return false
  const d = v.position && bot.entity?.position ? v.position.distanceTo(bot.entity.position) : Infinity
  if (!_fsm.isPhantomVehicle({ vehicle: v, selfPos: bot.entity?.position })) return false // SURVIVAL_FSM_V1 (#62)
  log('[下船] 清除幽靈vehicle', v.name || v.type || '', '距=', Number.isFinite(d) ? d.toFixed(1) : '無座標', why, posStr())
  bot.vehicle = null
  boatCooldownUntil = Math.max(boatCooldownUntil, Date.now() + 300000) // 幽靈船後5分鐘不再上附近船
  return true
}
let dismountFailStreak = 0
async function dismountIfRiding (reason = '') {
  if (!bot.vehicle) return false
  if (clearPhantomVehicle(reason)) return true
  log('[下船]', reason, 'vehicle=', bot.vehicle.name || bot.vehicle.type, posStr())
  // 審計0725 P0:mineflayer bot.dismount() 在 1.21.4 player_input 送 jump=true(馬跳躍),船下船要 sneak/shift,
  // 22次下船全失敗 vehicle=true 夜間凍結>12分鐘。改按住 sneak + 原始 player_input shift,失敗再 bot.dismount 備案
  try {
    try { bot.setControlState('sneak', false) } catch {}
    await sleep(120)
    try { bot.setControlState('sneak', true) } catch {}
    try { bot._client.write('player_input', { inputs: { shift: true } }) } catch {}
    try { bot._client.write('entity_action', { entityId: bot.entity.id, actionId: 'start_sneaking', jumpBoost: 0 }) } catch {}
    await sleep(900)
    if (bot.vehicle) { try { bot.dismount() } catch {} await sleep(500) }
  } catch (e) { log('[下船] 失敗', e.message) } finally {
    try { bot.setControlState('sneak', false) } catch {}
    try { bot._client.write('player_input', { inputs: { shift: false } }) } catch {}
  }
  if (bot.vehicle && clearPhantomVehicle(reason + ':下船後')) { dismountFailStreak = 0; log('[下船] 結果 vehicle= false(幽靈已清)', posStr()); return true }
  // audit0825:連續2次下船失敗且已離水落地=伺服器端早已下船、僅本地殘留,清掉防escapeWater/watchdog死迴圈
  if (bot.vehicle && !physicallyInWater() && bot.entity.onGround && ++dismountFailStreak >= 2) {
    log('[下船] 連續失敗且陸地落地,清殘留vehicle', posStr()); bot.vehicle = null; dismountFailStreak = 0
    boatCooldownUntil = Math.max(boatCooldownUntil, Date.now() + 300000)
  } else if (!bot.vehicle) dismountFailStreak = 0
  log('[下船] 結果 vehicle=', !!bot.vehicle, posStr())
  return !bot.vehicle
}
let waterReflexCooldownUntil = 0 // 審計0355:escapeWater失敗(仍在水但有空氣)後冷卻20s,讓主任務脫困挖掘不被反射每3秒打斷;氧氣<=8仍立即觸發
async function sustainedDry (holdMs = 1200, waitMs = 2500) { // 審計0355:浮沉短暫出水面不算上岸,須持續離水且落地/上船
  const t0 = Date.now(); let drySince = 0
  while (Date.now() - t0 < waitMs && bot.health > 0) {
    if (bot.vehicle && physicallyInWater()) { drySince = 0; await sleep(150); continue } // 審計0655:在船上(水中)不算上岸;audit0825陸地落地殘留vehicle不擋上岸判定
    if (!physicallyInWater() || shallowGrounded()) { try { bot.setControlState('jump', false) } catch {}; if (!drySince) drySince = Date.now(); if (Date.now() - drySince >= holdMs && bot.entity.onGround) { if (bot.vehicle) clearPhantomVehicle('sustainedDry陸地落地'); return true } } else drySince = 0 // WATER_DEF_V1淺岸站穩眼離水氧氣滿=上岸,不再游泳輪替
    await sleep(150)
  }
  return false
}
function clearSwimControls () { for (const c of ['forward','back','left','right','sprint']) try { bot.setControlState(c, false) } catch {} }
async function swimSurface (ms = 3000) {
  const t0 = Date.now(); const startO2 = bot.oxygenLevel ?? 20
  bot.setControlState('jump', true); bot.setControlState('sprint', true)
  try { await bot.look(bot.entity.yaw, -0.35) } catch {}
  while (Date.now() - t0 < ms && !waterSafe()) {
    if (!eyeInWater() && (bot.oxygenLevel ?? 20) >= Math.min(20, startO2 + 2)) break
    await sleep(200)
  }
  bot.setControlState('sprint', false)
  log('[水中自救] 浮出水面嘗試 oxygen', startO2, '→', bot.oxygenLevel, 'eyeWater=', eyeInWater(), posStr())
  return !eyeInWater()
}
async function findLandCandidates (maxR = 32) { // NO_BLOCK_V1: was 65x65x7 sync blockAt (~29k) per escapeWater round
  const feet = bot.entity.position.floored(); const out = []
  let surfY = feet.y; while (surfY < feet.y + 24 && WATER_BLOCKS.includes(bot.blockAt(feet.offset(0, surfY - feet.y, 0))?.name)) surfY++ // WATER_SIM_V1 surface-relative shore scan
  const base = new Vec3(feet.x, surfY, feet.z)
  for (let r = 0; r <= maxR; r += (r < 16 ? 1 : 2)) {
    const ring = []
    const step = r < 16 ? 1 : 2
    for (let dx = -r; dx <= r; dx += step) for (let dz = -r; dz <= r; dz += step) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
      ring.push([dx, dz])
    }
    await chunkedScan(ring, ([dx, dz]) => {
      for (let dy = 3; dy >= -4; dy--) {
        const b = bot.blockAt(base.offset(dx, dy, dz)); const a1 = bot.blockAt(base.offset(dx, dy + 1, dz)); const a2 = bot.blockAt(base.offset(dx, dy + 2, dz))
        if (b?.boundingBox === 'block' && !WATER_BLOCKS.includes(b.name) && a1?.name === 'air' && a2?.name === 'air') { out.push(base.offset(dx, dy + 1, dz)); break }
      }
    })
    if (out.length >= 8) break // nearest rings first: enough candidates, stop scanning
  }
  const _feetY = surfY - 1 // audit1255死亡#66/#67:最近岸是y66陡崖頂,朝崖游卡水下遮擋溺死;低岸優先,高岸每格罰4
  return out.sort((a, b) => (a.distanceTo(bot.entity.position) + Math.max(0, a.y - (_feetY + 1)) * 4) - (b.distanceTo(bot.entity.position) + Math.max(0, b.y - (_feetY + 1)) * 4)).slice(0, 8)
}
async function swimToward (target, ms = 4500) {
  const start = bot.entity.position.clone(); const startDist = target ? start.distanceTo(target) : 0
  bot.setControlState('jump', true); bot.setControlState('forward', true); bot.setControlState('sprint', true)
  const t0 = Date.now(); let lastPos = start.clone(); let lastCheck = Date.now(); let drySince = 0
  while (Date.now() - t0 < ms && bot.health > 0) { // audit0555:1格淺水跳躍浮沉feet瞬間高於水面使waterSafe() flicker,舊版游泳段0.5s中止x14輪原地卡水溝;須持續離水+落地600ms才算上岸停游
    if (!physicallyInWater() && bot.entity.onGround) { if (!drySince) drySince = Date.now(); if (Date.now() - drySince >= 600) break } else drySince = 0
    if (target) { try { await bot.lookAt(new Vec3(target.x + 0.5, Math.min(target.y + 0.4, bot.entity.position.y + 1.2), target.z + 0.5)) } catch {} } // audit1255:岸點y高時仰頭撞崖面卡住
    { const _ceil = bot.blockAt(bot.entity.position.offset(0, 2.2, 0)); try { bot.setControlState('jump', !(_ceil && _ceil.boundingBox === 'block')) } catch {} } // WATER_SIM_V1 ceiling: release jump, swim out
    await sleep(250)
    if (Date.now() - lastCheck >= 2000) {
      const moved = Math.hypot(bot.entity.position.x - lastPos.x, bot.entity.position.z - lastPos.z) // audit1955死亡#77:水面bobbing的y位移>0.6使3D無進展判定永不觸發,同XZ卡135s;只算水平位移
      if (moved < 0.6) { log('[水中自救] 位置無進展換策略 movedXZ=', moved.toFixed(2), 'oxygen=', bot.oxygenLevel, posStr()); break }
      lastPos = bot.entity.position.clone(); lastCheck = Date.now()
    }
  }
  clearSwimControls(); bot.setControlState('jump', true)
  const progress = target ? startDist - bot.entity.position.distanceTo(target) : bot.entity.position.distanceTo(start)
  log('[水中自救] 游泳段 progress=', progress.toFixed(1), 'oxygen=', bot.oxygenLevel, posStr())
  return progress
}
// WATER_COLUMN_V1死亡#69:同一水柱浮沉整夜——浮面瞬間離水被當上岸break、落回原柱,
// 反射重跑同一策略82次熔斷仍續跑。跨呼叫記憶同區連敗與已試岸點/水柱,強制輪替策略。
const _waterMem = { x: null, z: null, fails: 0, triedLands: new Set(), triedCols: new Set(), lastAt: 0 }
function waterMemSync () {
  const p = bot.entity.position
  if (_waterMem.x == null || Math.hypot(p.x - _waterMem.x, p.z - _waterMem.z) > 16 || Date.now() - _waterMem.lastAt > 600000) {
    _waterMem.x = p.x; _waterMem.z = p.z; _waterMem.fails = 0; _waterMem.triedLands.clear(); _waterMem.triedCols.clear()
  }
  _waterMem.lastAt = Date.now()
  return _waterMem
}
async function openWaterEscape () { // SURVIVAL_B_V3死亡#66-68:卡崖下遮擋朝岸游moved~0,先找上方淨空水柱橫游換氣,不等氧氣耗盡才挖/墊
  const base = bot.entity.position.floored(); const cols = []
  const cells = []
  for (let dx = -12; dx <= 12; dx++) for (let dz = -12; dz <= 12; dz++) { if (dx || dz) cells.push([dx, dz]) }
  await chunkedScan(cells, ([dx, dz]) => {
    const top = bot.blockAt(base.offset(dx, 2, dz)); const mid = bot.blockAt(base.offset(dx, 1, dz))
    if (top?.name === 'air' && (mid?.name === 'air' || WATER_BLOCKS.includes(mid?.name))) cols.push(base.offset(dx, 0, dz))
  })
  cols.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))
  const mem = waterMemSync()
  let fresh = cols.filter(c => !mem.triedCols.has(`${c.x},${c.z}`))
  if (!fresh.length && cols.length) { log('[水中自救] 淨空水柱全試過,清記憶換一批方向輪替'); mem.triedCols.clear(); fresh = cols }
  for (const c of fresh.slice(0, 3)) {
    mem.triedCols.add(`${c.x},${c.z}`)
    log('[水中自救] 橫游向淨空水柱', c.toString(), '距', c.distanceTo(bot.entity.position).toFixed(1), 'oxygen=', bot.oxygenLevel)
    await swimToward(new Vec3(c.x, bot.entity.position.y, c.z), 3000)
    await swimSurface(2000)
    if (!eyeInWater()) return true
    if (bot.health <= 0) return false
  }
  return !eyeInWater()
}
async function boatToShore () { // 審計0655:上船後朝岸划+下船驗證落地,船上乾等=被溺屍打+watchdog誤殺
  const lands = await findLandCandidates(32)
  if (lands.length) {
    const land = lands[0]
    log('[水中自救] 船上朝岸', land.toString(), '距', land.distanceTo(bot.entity.position).toFixed(1))
    try { await bot.lookAt(land.offset(0.5, 0.4, 0.5)) } catch {}
    bot.setControlState('forward', true); bot.setControlState('sprint', true)
    await sleep(4000); clearSwimControls()
  } else log('[水中自救] 船上32格無岸,下船游泳/挖階梯換策略')
  const _dismounted = await dismountIfRiding('船到岸邊/無岸下船')
  if (await sustainedDry(1000, 2500)) { log('[水中自救] 下船上岸成功', posStr()); return true }
  boatCooldownUntil = Date.now() + (_dismounted ? 60000 : 300000) // audit0825:下船失敗=幽靈vehicle風險,5分鐘不再上船
  log('[水中自救] 下船仍在水,船冷卻60s改游泳/挖階梯', posStr())
  return false
}
async function tryBoatEscape () {
  if (Date.now() < boatCooldownUntil && (bot.oxygenLevel ?? 20) > 8) return false // 審計0655:剛下船未上岸不立刻重上同一艘船空轉
  const nearBoat = Object.values(bot.entities || {}).find(e => e?.position && /(^|_)boat$/.test(e.name || '') && e.position.distanceTo(bot.entity.position) < 4)
  if (nearBoat) { try { bot.mount(nearBoat); await sleep(700); if (bot.vehicle) { log('[水中自救] 已上附近船'); return await boatToShore() } } catch (e) { log('[水中自救] 上附近船失敗', e.message) } }
  const boat = inv().find(i => /(^|_)boat$/.test(i.name))
  if (!boat) return false
  await swimSurface(2500)
  try {
    await bot.equip(boat, 'hand')
    const p = bot.entity.position
    try { await bot.lookAt(p.offset(Math.sin(bot.entity.yaw) * -1.5, -0.4, Math.cos(bot.entity.yaw) * -1.5)) } catch {}
    bot.activateItem(); await sleep(900)
    const placed = Object.values(bot.entities || {}).find(e => e?.position && /(^|_)boat$/.test(e.name || '') && e.position.distanceTo(bot.entity.position) < 4)
    if (placed) { bot.mount(placed); await sleep(800) }
    log('[水中自救] 放船/上船 vehicle=', !!bot.vehicle, 'oxygen=', bot.oxygenLevel)
    return bot.vehicle ? await boatToShore() : false
  } catch (e) { log('[水中自救] 放船失敗', e.message); return false }
}
async function tryPillarEscape () {
  // 審計0525 P0:舊版逐柱從水底疊到水面+1,爬不上就換柱再疊,19顆cobble燒光仍在坑裡。
  // 新版:先浮到水面;只在鄰格頂部放1-2格可站立面(靠牆面參考,不從水底疊);每放一格驗證方塊真的出現;
  // 放後試爬驗證升高,連續2次放置未升高就停,不燒材料。
  const mat = ['dirt','cobblestone','cobbled_deepslate','gravel',...PLANKS].find(n => has(n))
  if (!mat) return false
  await swimSurface(2500)
  const startY = bot.entity.position.y
  let placedTotal = 0; let noRise = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) {
    if (placedTotal >= 4 || noRise >= 2 || count(mat) <= 0) break
    const feet = bot.entity.position.floored()
    // 目標格:鄰柱 feet.y+1(站上=水面+1)優先,其次 feet.y;格內須可替換且上方兩格淨空可站
    let target = null
    for (const ty of [feet.y + 1, feet.y]) {
      const t = new Vec3(feet.x + dx, ty, feet.z + dz)
      const at = bot.blockAt(t); const a1 = bot.blockAt(t.offset(0, 1, 0)); const a2 = bot.blockAt(t.offset(0, 2, 0))
      if (at?.boundingBox === 'block') { if (a1?.boundingBox !== 'block' && a2?.boundingBox !== 'block') target = t; break }
      if (isReplaceable(at) && a1?.boundingBox !== 'block' && a2?.boundingBox !== 'block') { target = t; break }
    }
    if (!target) continue
    if (bot.blockAt(target)?.boundingBox !== 'block') {
      const beforeCount = count(mat)
      const okPlace = await placeAt(target, mat)
      const verified = bot.blockAt(target)?.name === mat
      if (!okPlace || !verified) { log('[水中自救] 旁柱放置未驗證成功,停用此方向', target.toString(), 'mat=', mat); noRise++; continue }
      placedTotal++
      log('[水中自救] 旁柱墊高已驗證', target.toString(), 'mat=', mat, '剩餘', count(mat), '(原', beforeCount, ')')
    }
    // 試爬:朝柱頂游跳,驗證真的升高/離水
    const yBeforeClimb = bot.entity.position.y
    bot.setControlState('jump', true); bot.setControlState('forward', true)
    try { await bot.lookAt(new Vec3(target.x + 0.5, target.y + 1, target.z + 0.5)) } catch {}
    await sleep(2200); clearSwimControls(); bot.setControlState('jump', true)
    if (await sustainedDry()) return true
    if (bot.entity.position.y > yBeforeClimb + 0.5 && bot.entity.onGround) { log('[水中自救] 旁柱已站上', posStr()); if (await sustainedDry(1500, 3000)) return true }
    noRise++
    log('[水中自救] 旁柱未升高 noRise=', noRise, 'placedTotal=', placedTotal, posStr())
  }
  if (noRise >= 2) log('[水中自救] 旁柱連續未升高2次,停止墊高保留材料 mat=', mat, '剩餘', count(mat))
  return bot.entity.position.y > startY + 0.5 && await sustainedDry()
}
async function digAboveIfBlocked () {
  const head = bot.blockAt(bot.entity.position.offset(0, 2, 0))
  if (head?.boundingBox === 'block') {
    if (!inv().some(i => i.name.endsWith('_pickaxe'))) await craftPickaxeForEscape() // audit1155:無鎬先合鎬,不用斧頭挖石187秒卡到入夜
    let _ms = 0; try { _ms = bot.digTime(head) } catch {}
    const _hAbove = typeof nearestHostile === 'function' ? nearestHostile(12) : null
    if (_ms > 60000 || ((_hAbove || bot.health <= 8) && _ms > 4000)) { log('[水中自救] 頭頂', head.name, '預估挖掘', Math.round(_ms / 1000), 's', _hAbove ? '敵近' + _hAbove.name : '', 'hp=', bot.health.toFixed(1), '禁慢挖改橫游/旁柱'); return false } // SURVIVAL_B_V1死亡#64頭頂dirt18.75s被射死
    // audit1525死亡#71:頭沉水挖grass_block預估22.5s>滿氧約15s,氧氣耗盡仍續挖溺死。
    // 頭在水中時挖掘預估必須小於剩餘氧氣預算(每氧點約0.75s,留5點上浮),否則禁挖改橫游找淨空水柱/旁柱。
    const _oxyA = bot.oxygenLevel ?? 20
    if (eyeInWater() && _ms > Math.max(3000, (_oxyA - 5) * 650)) { log('[水中自救] 頭頂', head.name, '預估挖掘', Math.round(_ms / 1000), 's超過氧氣預算 oxygen=', _oxyA, '禁慢挖改橫游/旁柱'); return false }
    const _softAbove = ['dirt','grass_block','coarse_dirt','rooted_dirt','sand','red_sand','gravel','clay','mud','moss_block','snow_block','podzol','mycelium'].includes(head.name)
    log('[水中自救] 頭頂遮擋挖掘', head.name, '預估ms=', Math.round(_ms), 'oxygen=', _oxyA); try { return await digBlock(head, _softAbove ? ['iron_shovel','stone_shovel','wooden_shovel','iron_pickaxe','stone_pickaxe','wooden_pickaxe'] : ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe','wooden_axe'], { keepJump: true }) } catch { return false }
  }
  return false
}
async function craftPickaxeForEscape () {
  // 審計0525 P0:背包無鎬(birch_logx10/cobblestonex6)水中徒手挖石37-50s/格,固定30s逾時永遠歸零。
  // 挖階梯前先就地合成鎬:有cobble>=3直接石鎬,否則木鎬;工作台放鄰格(水格可放,靠牆/底參考面)。
  const picks = ['iron_pickaxe','stone_pickaxe','wooden_pickaxe']
  if (picks.some(n => has(n))) { await equipBest(picks); return true }
  const canStone = countAny(['cobblestone','cobbled_deepslate']) >= 3
  const logItem = inv().find(i => LOGS.includes(i.name))
  if (!canStone && !logItem && countAny(PLANKS) < 3) { log('[水中自救] 無鎬且材料不足合成(需原木/木板或cobble>=3),改軟方塊方向/長逾時徒手挖'); return false }
  log('[水中自救] 無鎬,先就地合成', canStone ? 'stone_pickaxe' : 'wooden_pickaxe', '背包', invStr())
  const jumpHold = setInterval(() => { try { bot.setControlState('jump', true) } catch {} }, 200) // 合成窗開啟會清jump,保持浮面防沉水
  try {
    while (countAny(PLANKS) < 8 && inv().some(i => LOGS.includes(i.name))) {
      const li = inv().find(i => LOGS.includes(i.name))
      if (!await craft(li.name.replace('_log', '_planks'), 1)) break
    }
    while (count('stick') < 2 && countAny(PLANKS) >= 2) { if (!await craft('stick')) break }
    if (count('stick') < 2) { log('[水中自救] 合成鎬缺木棍'); return false }
    if (!has('crafting_table')) {
      if (countAny(PLANKS) < 4) { log('[水中自救] 合成鎬缺木板做工作台 planks=', countAny(PLANKS)); return false }
      if (!await craft('crafting_table')) { log('[水中自救] 工作台合成失敗'); return false }
    }
    let table = null
    const p0 = bot.entity.position.floored()
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[1,1,0],[-1,1,0],[0,1,1],[0,1,-1],[1,-1,0],[-1,-1,0],[0,-1,1],[0,-1,-1]]) {
      const target = p0.offset(dx, dy, dz)
      if (bot.blockAt(target)?.name === 'crafting_table') { table = bot.blockAt(target); break }
      if (!isReplaceable(bot.blockAt(target))) continue
      if (await placeAt(target, 'crafting_table')) { table = bot.blockAt(target); log('[水中自救] 工作台已放', target.toString()); break }
    }
    if (!table) { log('[水中自救] 工作台無處可放'); return false }
    const want = canStone ? 'stone_pickaxe' : 'wooden_pickaxe'
    const ok = await craft(want, 1, table)
    log('[水中自救] 合成鎬結果', want, ok, '背包', invStr())
    if (has(want)) { await equipBest(picks); return true }
    return false
  } catch (e) { log('[水中自救] 合成鎬錯誤', e.message); return false } finally { clearInterval(jumpHold) }
}
const SOFT_DIG_BLOCKS = ['dirt','grass_block','coarse_dirt','rooted_dirt','sand','red_sand','gravel','clay','mud','moss_block','snow_block','podzol','mycelium']
async function digStairUpEscape () { // 審計0355封閉水坑挖階梯;審計0525:軟方塊方向優先+先合成鎬+水中保持浮面挖掘
  await craftPickaxeForEscape()
  const dirs = [[1,0],[-1,0],[0,1],[0,-1]]
  // 依兩格牆體硬度排序:軟方塊(dirt/gravel/sand/grass)方向先挖,石類最後
  const scored = dirs.map(([dx, dz]) => {
    const p = bot.entity.position.floored()
    const head = bot.blockAt(p.offset(dx, 1, dz)); const above = bot.blockAt(p.offset(dx, 2, dz)); const behind = bot.blockAt(p.offset(dx * 2, 1, dz * 2))
    let score = 0
    for (const b of [head, above]) { if (b?.boundingBox === 'block') score += SOFT_DIG_BLOCKS.includes(b.name) ? 0 : 10 }
    return { dx, dz, head, behind, score }
  }).filter(d => { if (!(d.head?.boundingBox === 'block' && !['bedrock','lava','water'].includes(d.head.name) && !(d.behind && ['lava','water'].includes(d.behind.name)))) return false; if (physicallyInWater()) return true; const _f = stairDirFluid(bot.entity.position.floored(), d.dx, d.dz); if (_f) log('[水中自救] 挖階梯方向', d.dx, d.dz, '相鄰', _f.name, _f.position.toString(), '禁挖防挖進水坑'); return !_f }) // audit1455; audit2025死亡#80:已在水坑中四方向皆相鄰水,fluid ban全擋digStair永不啟動,游泳/旁柱/台階耗氧溺死;水中挖岸階梯本就是自救,behind水格仍擋
    .sort((a, b) => a.score - b.score)
  log('[水中自救] 挖階梯方向排序', scored.map(d => `${d.dx},${d.dz}:${d.head.name}/score${d.score}`).join(' '))
  for (const { dx, dz } of scored) {
    log('[水中自救] 封閉水坑挖階梯上逃方向', dx, dz, posStr())
    for (let step = 0; step < 10 && bot.health > 0; step++) {
      { const _h = typeof nearestHostile === 'function' ? nearestHostile(8) : null; if (_h) { log('[水中自救] 敵對', _h.name, bot.entity.position.distanceTo(_h.position).toFixed(1), '格<=8,中止挖階梯改游泳/封隔'); return false } } // audit1455
      { const _f = physicallyInWater() ? null : stairDirFluid(bot.entity.position.floored(), dx, dz); if (_f) { log('[水中自救] 挖階梯方向', dx, dz, '相鄰', _f.name, _f.position.toString(), '禁挖換乾方向'); break } } // audit1455/audit2025水中不ban
      if (await sustainedDry(800, 1200)) return true
      const q = bot.entity.position.floored()
      const head = bot.blockAt(q.offset(dx, 1, dz)); const above = bot.blockAt(q.offset(dx, 2, dz))
      let dug = false
      const tools = ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe','wooden_axe']
      const _slowDig = (b) => { try { return bot.digTime(b) > 6000 } catch { return false } } // audit1255死亡#67:水下慢挖>6s氧氣不夠,禁挖改橫游
      if (above && above.boundingBox === 'block' && !['bedrock','lava','water'].includes(above.name)) { if (_slowDig(above)) { log('[水中自救] 挖階梯頭頂慢挖禁挖', above.name, '氧氣=', bot.oxygenLevel); return false } dug = await digBlock(above, tools, { keepJump: true }) || dug }
      if (head && head.boundingBox === 'block' && !['bedrock','lava','water'].includes(head.name)) { if (_slowDig(head)) { log('[水中自救] 挖階梯前方慢挖禁挖', head.name, '氧氣=', bot.oxygenLevel); return false } dug = await digBlock(head, tools, { keepJump: true }) || dug }
      if (!dug && head && head.boundingBox === 'block') break
      bot.setControlState('jump', true); bot.setControlState('forward', true)
      try { await bot.lookAt(q.offset(dx + 0.5, 1.2, dz + 0.5)) } catch {}
      await sleep(1400); clearSwimControls(); bot.setControlState('jump', true)
      if ((bot.oxygenLevel ?? 20) <= 8) await swimSurface(2500)
    }
    if (await sustainedDry()) return true
  }
  return false
}
async function pillarUpSelf () { // 審計0625:封閉水坑四周皆水,digStair無方向/旁柱墊不高,原地輪替游泳+放船>8分鐘。腳下直柱墊高沿豎井上升
  const mat = ['cobblestone','cobbled_deepslate','dirt','gravel',...PLANKS].find(n => count(n) >= 4)
  if (!mat) return false
  const startY = bot.entity.position.y
  let placed = 0; let fails = 0
  for (let i = 0; i < 24 && bot.health > 0 && count(mat) > 0; i++) {
    if (await sustainedDry(600, 900) && bot.entity.position.y > startY + 2) return true
    const feet = bot.entity.position.floored()
    const above = bot.blockAt(feet.offset(0, 2, 0))
    if (above && above.boundingBox === 'block' && !['bedrock','lava','water','sand','gravel'].includes(above.name)) {
      let _msP = 0; try { _msP = bot.digTime(above) } catch {}
      if (_msP > 6000) { log('[水中自救] 腳下墊高頭頂', above.name, '慢挖預估', Math.round(_msP / 1000), 's氧氣=', bot.oxygenLevel, '禁慢挖改橫游出遮擋'); break } // audit1255死亡#67 dirt18.7s挖到溺死
      if (!await digBlock(above, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe'], { keepJump: true })) break
    } else if (above && ['sand','gravel'].includes(above.name)) break // 落沙頭頂不挖,防窒息
    await equipBest([mat])
    if (!bot.heldItem || bot.heldItem.name !== mat) break
    const y0 = bot.entity.position.y
    bot.setControlState('jump', true)
    // 等跳到腳離開目標格再放方塊到腳下格
    for (let w = 0; w < 10 && bot.entity.position.y < feet.y + 1.05; w++) await sleep(80)
    const target = new Vec3(feet.x, feet.y, feet.z)
    // 審計1355:身體仍佔目標格(水平重疊且腳未高出格頂)放置必被伺服器拒,跳過不耗時間,計失敗換策略
    const bodyInCell = Math.abs(bot.entity.position.x - (target.x + 0.5)) < 0.8 && Math.abs(bot.entity.position.z - (target.z + 0.5)) < 0.8 && bot.entity.position.y < target.y + 1
    const ok = bodyInCell ? (log('[水中自救] 腳下墊高身體佔格,跳過必拒放置', target.toString()), false) : await placeAt(target, mat)
    await sleep(350); bot.setControlState('jump', false)
    await sleep(250)
    log('[水中自救] 腳下墊高', target.toString(), 'ok=', ok, 'y', y0.toFixed(1), '->', bot.entity.position.y.toFixed(1), 'mat剩', count(mat))
    if (ok && bot.blockAt(target)?.name === mat) placed++
    else if (bot.entity.position.y <= y0 + 0.2) { if (++fails >= 3) break }
    if (bot.entity.position.y > startY + 14) break
  }
  log('[水中自救] 腳下墊高結束 placed=', placed, 'y', startY.toFixed(1), '->', bot.entity.position.y.toFixed(1), posStr())
  return bot.entity.position.y > startY + 2 && await sustainedDry(1000, 2000)
}
// audit1555死亡#73:淺岸水道朝岸游progress~0卡牆(2.3,62.4,959.2)氧氣11->-1溺死,空背包無方塊墊高。
// 卡住時朝岸挖軟方塊造台階(頭/腳層),氧氣預算內才挖,挖完立即朝岸游。
// WATER_PLACE_DIG_V1 (2026-12-15 使用者:水裡要學放方塊/挖方塊自救):
// 策略清單:游岸/船/旁柱/腳下墊高/挖階梯/挖岸台階(既有)+ 放台階上岸/挖岸兩格階梯/
// 門梯空氣袋換氣/封水流入口(新增)。agent 依氧氣/材料/地形判斷順序,無硬門檻。
async function digShoreStep (land) { // 挖岸邊台階:最高阻擋格先挖,任何可挖方塊,工具選擇+氧氣預算,最多兩格成階
  try {
    const p = bot.entity.position
    const dx = Math.sign(Math.round(land.x - p.x)); const dz = Math.sign(Math.round(land.z - p.z))
    if (!dx && !dz) return false
    let dug = 0
    for (const dy of [2, 1, 0]) {
      if (dug >= 2) break
      const t = new Vec3(Math.floor(p.x) + dx, Math.floor(p.y) + dy, Math.floor(p.z) + dz)
      const b = bot.blockAt(t)
      if (!b || b.boundingBox !== 'block' || ['bedrock', 'obsidian', 'lava', 'water'].includes(b.name)) continue
      let ms = 0; try { ms = bot.digTime(b) } catch {}
      const oxy = bot.oxygenLevel ?? 20
      if (eyeInWater() && ms > Math.max(2500, (oxy - 4) * 650)) { log('[水中自救] 挖岸', b.name, '預估', Math.round(ms / 1000), 's超氧氣預算', oxy, '改放台階/空氣袋'); continue }
      log('[水中自救] 挖岸台階', b.name, t.toString(), '預估ms=', Math.round(ms), 'oxygen=', oxy)
      if (await digBlock(b, [], { keepJump: true })) dug++
    }
    return dug > 0
  } catch (e) { log('[水中自救] 挖岸失敗', e.message); return false }
}
async function placeShoreStair (land) { // 放方塊造台階上岸:朝岸方向水裡放1-2階,靠岸牆參考面,爬上驗證
  const mat = ['dirt', 'cobblestone', 'cobbled_deepslate', 'gravel', ...PLANKS].find(n => has(n))
  if (!mat) return false
  const p = bot.entity.position; const feet = p.floored()
  const dx = Math.sign(Math.round(land.x - p.x)); const dz = Math.sign(Math.round(land.z - p.z))
  if (!dx && !dz) return false
  let placed = 0
  for (const [step, dy] of [[1, 0], [1, 1], [2, 1]]) {
    if (count(mat) <= 0) break
    const t = new Vec3(feet.x + dx * step, feet.y + dy, feet.z + dz * step)
    const at = bot.blockAt(t)
    if (at?.boundingBox === 'block') continue
    if (!isReplaceable(at)) continue
    if (await placeAt(t, mat) && bot.blockAt(t)?.name === mat) { placed++; log('[水中自救] 放台階上岸', t.toString(), 'mat=', mat, '剩', count(mat)) }
  }
  if (!placed) return false
  bot.setControlState('jump', true); bot.setControlState('forward', true)
  try { await bot.lookAt(new Vec3(land.x + 0.5, Math.min(land.y + 0.4, p.y + 1.4), land.z + 0.5)) } catch {}
  await sleep(2400); clearSwimControls(); bot.setControlState('jump', true)
  const ok = await sustainedDry(800, 1600)
  log('[水中自救] 放台階爬岸結果 ok=', ok, 'placed=', placed, posStr())
  return ok
}
async function airPocketEscape () { // 門/梯子/告示牌空氣袋:頭沉水浮不出時放門造2格空氣換氣,再續逃
  const item = inv().find(i => /_door$/.test(i.name)) || inv().find(i => ['ladder', 'oak_sign', 'birch_sign', 'spruce_sign'].includes(i.name) || /_fence_gate$/.test(i.name))
  if (!item) return false
  const feet = bot.entity.position.floored(); const o2before = bot.oxygenLevel ?? 20
  for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const t = feet.offset(dx, 0, dz)
    if (!isReplaceable(bot.blockAt(t))) continue
    log('[水中自救] 空氣袋嘗試', item.name, 'at', t.toString(), 'oxygen=', o2before)
    if (!await placeAt(t, item.name)) continue
    // 站進空氣袋等氧氣回升
    bot.setControlState('jump', false)
    try { await bot.lookAt(t.offset(0.5, 1.2, 0.5)) } catch {}
    bot.setControlState('forward', true); await sleep(900); clearSwimControls()
    for (let i = 0; i < 16 && bot.health > 0; i++) { await sleep(400); if (!eyeInWater() && (bot.oxygenLevel ?? 20) >= Math.min(20, o2before + 6)) break }
    const ok = !eyeInWater() && (bot.oxygenLevel ?? 20) > o2before
    log('[水中自救] 空氣袋結果 ok=', ok, 'oxygen', o2before, '->', bot.oxygenLevel, posStr())
    if (ok) return true
  }
  return false
}
async function sealWaterInflow () { // 封水流:封閉坑/地下相鄰水源格放方塊堵入口,防灌水推回深處
  const mat = ['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS].find(n => has(n))
  if (!mat) return false
  const feet = bot.entity.position.floored(); let sealed = 0
  for (const [dx, dy, dz] of [[1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
    if (sealed >= 2 || count(mat) <= 0) break
    const t = feet.offset(dx, dy, dz)
    if (!WATER_BLOCKS.includes(bot.blockAt(t)?.name)) continue
    // 只堵有實心背牆的水格(水源入口),開放水域堵了沒用
    const behind = bot.blockAt(t.offset(dx, 0, dz))
    if (behind?.boundingBox !== 'block') continue
    if (await placeAt(t, mat) && bot.blockAt(t)?.name === mat) { sealed++; log('[水中自救] 封水流入口', t.toString(), 'mat=', mat) }
  }
  return sealed > 0
}
async function walkOutShallow () { // 淺水走出:腳濕眼離水有地面,朝最近乾岸走跳,不游泳輪替
  const lands = await findLandCandidates(16)
  if (!lands.length) return false
  const land = lands[0]
  log('[水中自救] 淺水走出朝岸', land.toString(), '距', land.distanceTo(bot.entity.position).toFixed(1), 'state=', waterState())
  bot.setControlState('forward', true); bot.setControlState('jump', true)
  const t0 = Date.now()
  while (Date.now() - t0 < 5000 && bot.health > 0) {
    try { await bot.lookAt(new Vec3(land.x + 0.5, land.y + 0.4, land.z + 0.5)) } catch {}
    if (await sustainedDry(600, 900)) break
    await sleep(300)
  }
  clearSwimControls()
  return await sustainedDry(600, 1200)
}
async function escapeWater () {
  if (bot.vehicle) { if (await boatToShore()) return true } // 審計0655:重啟後仍在船上,先下船不假成功
  if (!physicallyInWater()) return true
  if (waterReflexBusy) { while (waterReflexBusy && bot.health > 0) await sleep(250); return waterSafe() }
  waterReflexBusy = true; globalThis.__inWaterReflex = true
  setGoal('水中自救上岸') // 審計0525:goal曾顯示探索周遭與實際自救不符305s,HUD/state須一致
  const t0 = Date.now()
  try {
    try { bot.pathfinder.setGoal(null) } catch {}
    try { bot.stopDigging() } catch {}
    log('[水中自救] 反射啟動 oxygen=', bot.oxygenLevel, 'hp=', bot.health, posStr(), '背包', invStr())
    if (isNight() && bot.entity.position.y < 62) { memory.nightFlood = { x: Math.round(bot.entity.position.x), z: Math.round(bot.entity.position.z), at: Date.now() }; saveMemory(); log('[水中自救] 記錄夜間地下淹水點', memory.nightFlood.x, memory.nightFlood.z, '本夜禁朝此方向探礦') } // 審計0955:淹水後digIn更深(y53->50)又朝同方向挖回同一水體
    // 策略輪替,每段查進展;氧氣越低越先浮面/船/墊高,不等規劃
    const hostileNear = () => { try { return Object.values(bot.entities || {}).some(e => e && e.position && e !== bot.entity && /drowned|zombie|skeleton|creeper|spider|witch|enderman/.test(e.name || '') && e.position.distanceTo(bot.entity.position) < 16) } catch { return false } }
    const budgetMs = (isNight() || hostileNear()) ? 360000 : 180000 // 審計0255夜間延長;審計0525:挖階梯含合成鎬+長逾時挖掘,150s預算中途放棄重來更耗,氧氣有空氣時給足一輪
    let noProgressRounds = 0; let hostileRounds = 0 // audit1955死亡#77:敵對分支無上限continue繞過輪替
    for (let round = 0; round < 14 && bot.health > 0 && Date.now() - t0 < budgetMs; round++) {
      if (await sustainedDry(1000, 1800)) break // 審計0355:浮沉出水面不結束,持續離水落地才算上岸
      { const _h = typeof nearestHostile === 'function' ? nearestHostile(8) : null; if (_h && hostileRounds < 3) { hostileRounds++; if (await waterHostileEscape(_h)) break; continue } if (_h) log('[水中自救] 敵對分支連續', hostileRounds, '輪未上岸,改走策略輪替(旁柱/挖階梯/換岸)不無限衝同一岸') } // audit1455敵對<=8不慢挖;audit1955上限3輪
      if (waterState() === 'shallow' && await walkOutShallow()) break // WATER_DEF_V1淺水先走出
      if (eyeInWater() && (bot.oxygenLevel ?? 20) <= 12) { if (await airPocketEscape()) log('[水中自救] 空氣袋換氣後續逃'); } // WATER_PLACE_DIG_V1
      if (eyeInWater() || (bot.oxygenLevel ?? 20) <= 16) { await digAboveIfBlocked(); await swimSurface(3000)
        if (eyeInWater() && (bot.oxygenLevel ?? 20) <= 16) { log('[水中自救] 浮不出水面氧氣=', bot.oxygenLevel, '先橫游淨空水柱換氣', posStr()); await openWaterEscape() } } // SURVIVAL_B_V3
      // WATER_COLUMN_V1死亡#69:浮面y63.6腳瞬間離水舊版break結束自救,無地面落回y59同柱整夜浮沉。
      // 只有持續離水+落地(sustainedDry)才算上岸;浮面必須接著橫游到岸/墊高/挖階梯。
      if (await sustainedDry(800, 1200)) break
      const mem = waterMemSync()
      if (mem.fails >= 2 && round === 0) { // 連敗輪替:先橫游淨空+旁柱+挖階梯,不再先朝同一岸游
        log('[水中自救] 同區連敗', mem.fails, '次,策略輪替:橫游淨空→旁柱→挖階梯→船→換岸點')
        await openWaterEscape()
        if (await sustainedDry(800, 1200)) break
        if ((bot.oxygenLevel ?? 20) > 8 && await tryPillarEscape()) break
        if ((bot.oxygenLevel ?? 20) > 10 && await digStairUpEscape()) break
        if (await sustainedDry(800, 1200)) break
      }
      if (await tryBoatEscape()) break
      if (await sustainedDry(800, 1200)) break
      const allLands = await findLandCandidates(32)
      let lands = allLands.filter(l => !mem.triedLands.has(`${l.x},${l.y},${l.z}`))
      if (!lands.length && allLands.length) { log('[水中自救] 岸點全試過無進展,清記憶改錨點/八方向輪替'); mem.triedLands.clear(); lands = [] }
      let progressed = false
      for (const land of lands.slice(0, 3)) {
        log('[水中自救] 朝岸游泳 round=', round, '目標', land.toString(), '距', land.distanceTo(bot.entity.position).toFixed(1), 'oxygen=', bot.oxygenLevel)
        const prog = await swimToward(land, (bot.oxygenLevel ?? 20) <= 8 ? 2500 : 5000)
        if (await sustainedDry(600, 1000)) { progressed = true; break }
        if (prog > 1.2) { progressed = true; break }
        mem.triedLands.add(`${land.x},${land.y},${land.z}`) // 無進展岸點不再重試
        if (prog <= 0.5) { // audit1555死亡#73:卡牆換岸點只會左右振盪耗氧,先挖岸台階/換氣再游
          if ((bot.oxygenLevel ?? 20) > 8 && await tryPillarEscape()) { progressed = true; break } // WATER_SIM_V1 pillar before slow underwater dig
          if (await placeShoreStair(land)) { progressed = true; break } // WATER_PLACE_DIG_V1先放台階再挖岸\n          for (let _k = 0; _k < 4; _k++) { if (!await digShoreStep(land)) break; const p2 = await swimToward(land, 4000); if (p2 > 0.5 || await sustainedDry(600, 1000)) { progressed = true; break } await swimSurface(2000) }
          if (progressed) break
          if ((bot.oxygenLevel ?? 20) <= 10) { await swimSurface(2500); break }
        }
        if (eyeInWater()) { await openWaterEscape(); if (!eyeInWater()) { progressed = true; break } log('[水中自救] 頭仍沉水且朝岸無進展,中止連試岸點改挖階梯/墊高 audit2025'); break } // SURVIVAL_B_V3; audit2025死亡#80連試三岸點耗氧,挖階梯被氧氣門檻跳過
        await swimSurface(2000) // 換岸點前先換氣
      }
      if (await sustainedDry(1000, 1800)) break
      if (!progressed) noProgressRounds++; else noProgressRounds = 0
      if (noProgressRounds >= 1 && bot.entity.position.y < 62) await sealWaterInflow() // WATER_PLACE_DIG_V1地下封水流
      // audit2025死亡#80:三岸點游泳/旁柱/台階耗氧到<=10後,pillarUp/digStair氧氣>10門檻全跳過,剩游泳輪替溺死。
      // 無進展即先挖階梯(軟岸快)再腳下墊高,氧氣>6就做(挖階梯內含慢挖>6s禁挖與氧氣換氣),不等耗盡。
      if (noProgressRounds >= 1 && (bot.oxygenLevel ?? 20) > 6 && await digStairUpEscape()) break
      if (noProgressRounds >= 1 && (bot.oxygenLevel ?? 20) > 6 && await pillarUpSelf()) break
      if ((!progressed || hostileNear()) && (bot.oxygenLevel ?? 20) > 8 && await tryPillarEscape()) break // SURVIVAL_B_V3 // 敵對近時先墊高脫離水面,不在水裡跟溺屍耗
      if (!lands.length) { // 無岸32格內:朝已知陸地錨點定向游(2026-12-13深海隨機探游往南漂離基地根因),無錨點才八方向探游
        const anchors = [memory.starterBase?.site, memory.bed, memory.shelter, memory.base].filter(a => a && a.y >= 60)
        if (anchors.length) {
          const a = anchors.sort((x, y) => Math.hypot(x.x - bot.entity.position.x, x.z - bot.entity.position.z) - Math.hypot(y.x - bot.entity.position.x, y.z - bot.entity.position.z))[0]
          log('[水中自救] 無岸定向游向錨點', a.x, a.y, a.z, '距', Math.hypot(a.x - bot.entity.position.x, a.z - bot.entity.position.z).toFixed(0), 'oxygen=', bot.oxygenLevel)
          await swimToward(new Vec3(a.x, 62, a.z), 6000)
        } else {
          const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]
          const [dx, dz] = dirs[(round + waterMemSync().fails) % dirs.length] // WATER_COLUMN_V1連敗換方向不重游同向
          await swimToward(bot.entity.position.offset(dx * 12, 0, dz * 12), 4000)
        }
      }
    }
    const ok = bot.health > 0 && await sustainedDry() // 審計0255死亡#16+0355:浮面/浮沉短暫出水都不算成功,持續離水落地/上船才算
    const memEnd = waterMemSync()
    if (ok) { memEnd.fails = 0; memEnd.triedLands.clear(); memEnd.triedCols.clear()
      try { memory.shoreBlacklist = { x: Math.round(bot.entity.position.x), z: Math.round(bot.entity.position.z), until: Date.now() + 900000 }; saveMemory(); log('[水中自救] 上岸點列水岸黑名單15分鐘,explore/collectFood不回頭', memory.shoreBlacklist.x, memory.shoreBlacklist.z) } catch {} } // audit1555死亡#72:上岸後explore/collectFood反覆回同一水岸
    else if (bot.health > 0) {
      memEnd.fails++
      // WATER_COLUMN_V1:連敗不設長冷卻擋保命(死亡#69熔斷擋反射沉底),短退避後以輪替策略重跑
      waterReflexCooldownUntil = Date.now() + ((bot.oxygenLevel ?? 20) <= 12 ? 0 : 5000)
      log('[水中自救] 同區連敗累計', memEnd.fails, '下次強制換策略(已試岸點', memEnd.triedLands.size, '水柱', memEnd.triedCols.size, ')')
    }
    try { memory.metrics = memory.metrics || {}; memory.metrics.waterEscapeAttempts = (memory.metrics.waterEscapeAttempts || 0) + 1; if (ok) memory.metrics.waterEscapeSuccess = (memory.metrics.waterEscapeSuccess || 0) + 1; saveMemory() } catch {}
    log('[水中自救] 結束 ok=', ok, '成功率=', memory.metrics?.waterEscapeSuccess || 0, '/', memory.metrics?.waterEscapeAttempts || 0, '耗時s=', Math.round((Date.now() - t0) / 1000), 'oxygen=', bot.oxygenLevel, 'hp=', bot.health, posStr())
    // WATER_COLUMN_V1黃昏上岸即封洞:刷怪風險已到不回地表任務,先挖洞封閉
    if (ok && !physicallyInWater() && typeof nightRisk === 'function' && nightRisk().mustShelter && typeof digInNow === 'function') {
      log('[水中自救] 上岸且刷怪風險已到,立即封洞不回地表任務', posStr())
      try { await digInNow('水中自救上岸黃昏封洞') } catch (e) { log('[水中自救] 上岸封洞失敗', e.message) }
    }
    return ok
  } finally {
    clearSwimControls(); if (!physicallyInWater()) try { bot.setControlState('jump', false) } catch {}
    waterReflexBusy = false; globalThis.__inWaterReflex = false; globalThis.__waterReflex = false
  }
}
async function scanSurroundings () {
  // NO_THRESHOLD:夜間掃描門刪除
  const pos = bot.entity.position
  if (memory.lastScan && memory.lastScan.pos && Math.hypot(pos.x-memory.lastScan.pos[0],pos.z-memory.lastScan.pos[2])<16 && Date.now()-Date.parse(memory.lastScan.at)<300000) { log('[防繞圈] scan同區跳過,先推進主線'); return true }
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) { try { await Promise.race([bot.look(yaw, 0, false), sleep(700)]) } catch {} await sleep(80) } // 審計0025:look 等待造成 scan 13-26s 佇列停頓
  const entities = Object.values(bot.entities || {}).filter(e => e && e.position && e !== bot.entity && e.position.distanceTo(pos) < 32)
    .map(e => ({ name: e.name || e.username || e.type, dist: +e.position.distanceTo(pos).toFixed(1) })).sort((a, b) => a.dist - b.dist).slice(0, 20)
  const blocks = {}
  for (const n of ['oak_log','birch_log','iron_ore','coal_ore','crafting_table','furnace','chest','water','lava','bedrock']) {
    try { const f = bot.findBlocks({ matching: bot.registry.blocksByName[n]?.id, maxDistance: 16, count: 2 }); if (f && f.length) blocks[n] = f.map(v => [v.x, v.y, v.z]) } catch {} await sleep(0)
  }
  memory.lastScan = { at: new Date().toISOString(), pos: [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)], entities, blocks }
  saveMemory(); log('[積木-scanSurroundings] 實體', entities.length, '方塊種類', Object.keys(blocks).length, posStr())
  return true
}
async function sealShelter () {
  if (isInWaterNow()) { log('[積木-sealShelter] 水中不封庇護,先上岸', posStr()); await escapeWater(); return false } // 審計2255死亡#7:水中無參考面連放8次失敗+溺死
  const p = bot.entity.position.floored()
  if (Math.abs(bot.entity.position.x - (p.x + 0.5)) > 0.22 || Math.abs(bot.entity.position.z - (p.z + 0.5)) > 0.22) { try { await gotoNear(new Vec3(p.x + 0.5, p.y, p.z + 0.5), 0.3, 3000) } catch {} } // 審計0025待部署:sealShelter 貼邊放牆被拒同 shelterForNight
  const mats = ['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS]
  let placed = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) for (let level = 0; level < 2; level++) {
    const target = p.offset(dx, level, dz); const at = bot.blockAt(target)
    if (at && at.boundingBox === 'block') continue
    const name = mats.find(n => has(n)); if (!name) break
    if (await placeAt(target, name)) placed++
  }
  const roof = bot.blockAt(p.offset(0, 2, 0))
  if ((!roof || roof.boundingBox !== 'block')) {
    // 審計1355:牆只2格高,屋頂格(p+2)四周/上下皆空無參考面必失敗(06:04封閉面4仍sheltered=false夜間暴露)。
    // 先在一側牆頂墊第3格(參考面=牆第2格)再以它為參考面放屋頂。
    let name = mats.find(n => has(n))
    if (name && !(await placeAt(p.offset(0, 2, 0), name))) {
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const belowSide = bot.blockAt(p.offset(dx, 1, dz)); const sideTop = bot.blockAt(p.offset(dx, 2, dz))
        if (belowSide?.boundingBox === 'block' && sideTop?.boundingBox !== 'block') { name = mats.find(n => has(n)); if (name && await placeAt(p.offset(dx, 2, dz), name)) { placed++; break } }
      }
      name = mats.find(n => has(n)); if (name && await placeAt(p.offset(0, 2, 0), name)) placed++
    } else if (name) placed++
  }
  let solid = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const b = bot.blockAt(p.offset(dx,0,dz)); const b2 = bot.blockAt(p.offset(dx,1,dz)); if (b?.boundingBox === 'block' && b2?.boundingBox === 'block') solid++ }
  const roofNow = bot.blockAt(p.offset(0, 2, 0))
  sheltered = solid >= 3 && roofNow?.boundingBox === 'block'
  log('[積木-sealShelter] 放置', placed, '封閉面', solid, 'sheltered=', sheltered)
  if (sheltered) { memory.shelter = { x: p.x, y: p.y, z: p.z }; saveMemory(); await placeTorchIfDark(true) }
  return sheltered
}
async function craftTorches (target = 16) {
  const before = count('torch')
  while (count('torch') < target && count('coal') + count('charcoal') >= 1 && count('stick') >= 1) { if (!await craft('torch', 1)) break }
  log('[積木-craftTorches] 火把', before, '→', count('torch'))
  return count('torch') > before || count('torch') >= target
}
// ===== World 查詢 27（Kradle world 函式對應）：規劃者讀 state.world 結果，核准技能 ctx.world 可呼叫 =====
// NO_BLOCK_V1: nearby-block scan cache. findBlocks radius32 x11 types is the
// heaviest synchronous work in the snapshot path; cache 12s per 8-block
// position bucket and shed the scan entirely while event-loop lag is high.
let _nearbyBlocksCache = { at: 0, bucket: '', data: {} }
function nearbyBlocksCached () {
  const p = bot.entity.position
  const bucket = `${Math.floor(p.x / 16)},${Math.floor(p.y / 16)},${Math.floor(p.z / 16)}`
  if (_nearbyBlocksCache.bucket === bucket && Date.now() - _nearbyBlocksCache.at < 20000) return _nearbyBlocksCache.data
  if ((globalThis.__loopLagMs || 0) > 500 && _nearbyBlocksCache.at) return _nearbyBlocksCache.data
  const out = {}
  try { for (const n of ['oak_log','birch_log','iron_ore','deepslate_iron_ore','coal_ore','deepslate_coal_ore','crafting_table','furnace','chest','water','lava']) { const f = bot.findBlocks({ matching: bot.registry.blocksByName[n]?.id, maxDistance: 24, count: 3 }); if (f?.length) out[n] = f.map(v => [v.x, v.y, v.z]) } } catch {}
  _nearbyBlocksCache = { at: Date.now(), bucket, data: out }
  return out
}
const WORLD_QUERIES = {
  getPosition: () => { const p = bot.entity.position; return [+p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1)] },
  getHealth: () => bot.health,
  getFood: () => ({ food: bot.food, saturation: bot.foodSaturation ?? null }),
  getHeldItem: () => bot.heldItem ? bot.heldItem.name : null,
  getInventory: () => { const m = {}; for (const i of inv()) m[i.name] = (m[i.name] || 0) + i.count; return m },
  getEquipment: () => ({ head: bot.inventory.slots[5]?.name || null, torso: bot.inventory.slots[6]?.name || null, legs: bot.inventory.slots[7]?.name || null, feet: bot.inventory.slots[8]?.name || null, offHand: bot.inventory.slots[45]?.name || null }),
  getHotbar: () => bot.inventory.slots.slice(36, 45).map(i => i ? `${i.name}x${i.count}` : null),
  getFreeSlots: () => freeSlots(),
  getTime: () => ({ timeOfDay: bot.time?.timeOfDay ?? null, day: bot.time ? Math.floor(bot.time.age / 24000) + 1 : null, isNight: isNight() }),
  getWeather: () => ({ raining: !!bot.isRaining, thunder: !!bot.thunderState }),
  getBiome: () => { try { const b = bot.blockAt(bot.entity.position); return b?.biome ? (b.biome.name || b.biome.id) : null } catch { return null } },
  getDimension: () => bot.game?.dimension || null,
  getNearbyEntities: () => Object.values(bot.entities || {}).filter(e => e?.position && e !== bot.entity && e.position.distanceTo(bot.entity.position) < 24).slice(0, 20).map(e => ({ name: e.name || e.username || e.type, dist: +e.position.distanceTo(bot.entity.position).toFixed(1) })),
  getNearbyHostiles: () => Object.values(bot.entities || {}).filter(e => HOSTILES.includes(e.name) && e?.position && e.position.distanceTo(bot.entity.position) < 24).map(e => ({ name: e.name, dist: +e.position.distanceTo(bot.entity.position).toFixed(1) })).sort((a, b) => a.dist - b.dist),
  getNearestHostile: () => { const h = WORLD_QUERIES.getNearbyHostiles(); return h[0] || null },
  getNearbyBlocks: () => nearbyBlocksCached(), // NO_BLOCK_V1 shared cache
  getBlockAtFeet: () => bot.blockAt(bot.entity.position)?.name || null,
  getBlockBelow: () => bot.blockAt(bot.entity.position.offset(0, -1, 0))?.name || null,
  getBlockAboveHead: () => bot.blockAt(bot.entity.position.offset(0, 2, 0))?.name || null,
  getLightLevel: () => { const b = bot.blockAt(bot.entity.position); return b ? { sky: b.skyLight ?? null, block: b.light ?? null } : null },
  isInWater: () => isInWaterNow(), // 審計2255:含seagrass/kelp/氧氣,與escapeWater一致
  isOnGround: () => !!bot.entity.onGround,
  getVelocity: () => bot.entity.velocity ? [+bot.entity.velocity.x.toFixed(2), +bot.entity.velocity.y.toFixed(2), +bot.entity.velocity.z.toFixed(2)] : null,
  getGoalQueue: () => ({ goal: currentGoal, queue: taskQueue.map(t => t.id) }),
  getAdvancements: () => { const a = readAdvancements(); return { doneCount: a.doneCount, total: a.total, next: a.next } },
  getMemoryAnchors: () => ({ base: memory.base || null, bed: memory.bed || null, chest: memory.chest || null, farm: memory.farm || null, village: memory.village || null, shelter: memory.shelter || null }),
  getThreat: () => { const h = WORLD_QUERIES.getNearbyHostiles(); return { count: h.length, nearest: h[0] || null, creeperClose: h.some(e => e.name === 'creeper' && e.dist < 8), level: h.some(e => e.dist < 6) ? 'high' : h.some(e => e.dist < 14) ? 'medium' : h.length ? 'low' : 'none' } }
}
function runWorldQueries () { const out = {}; for (const [k, fn] of Object.entries(WORLD_QUERIES)) { try { out[k] = fn() } catch (e) { out[k] = { error: String(e.message || e) } } } return out }
let _snapshotBusy = false, _snapshotLastAt = 0
function writeStateSnapshot () { try { syncInfoMemory() } catch {} // INFO_MEMORY_V2 隨狀態快照動態更新
  const _snapT0 = Date.now()
  if (_snapshotBusy || _snapT0 - _snapshotLastAt < 4000) return // NO_BLOCK_V1 throttle: events+interval stacked snapshots
  _snapshotBusy = true; _snapshotLastAt = _snapT0
  try {
    if (!bot.entity) return
    const pos = bot.entity.position
    const nearbyEntities = Object.values(bot.entities || {})
      .filter(e => e && e.position && e !== bot.entity && e.position.distanceTo(pos) < 24)
      .slice(0, 20).map(e => ({ name: e.name || e.username || e.type, dist: +e.position.distanceTo(pos).toFixed(1), pos: [Math.round(e.position.x), Math.round(e.position.y), Math.round(e.position.z)] }))
    const nearbyBlocks = nearbyBlocksCached() // NO_BLOCK_V1: one cached scan shared with world query (was 11+11 findBlocks radius32 every snapshot)
    const invMap = {}; for (const i of inv()) invMap[i.name] = (invMap[i.name] || 0) + i.count
    const slots = bot.inventory.slots.map((i, idx) => i ? { slot: idx, name: i.name, count: i.count, durability: (i.maxDurability && i.durabilityUsed != null) ? i.maxDurability - i.durabilityUsed : null } : null)
    const hostiles = nearbyEntities.filter(e => HOSTILES.includes(e.name)).sort((a, b) => a.dist - b.dist)
    const tod = bot.time ? bot.time.timeOfDay : null
    let biome = null; try { const b = bot.blockAt(pos); biome = b && b.biome ? (b.biome.name || b.biome.id) : null } catch {}
    let _awSnap = null // AWARENESS_V1
    try { awarenessTick(); const _invC = {}; for (const i of inv()) _invC[i.name] = (_invC[i.name] || 0) + i.count
      _awSnap = aw().snapshot({ pos: [pos.x, pos.y, pos.z], hp: Math.round(bot.health), food: bot.food, dimension: bot.game ? bot.game.dimension : null, biome, timeOfDay: tod, isNight: isNight(), secondsToSpawn: nightRisk().secondsToSpawn, inWater: physicallyInWater(), oxygen: bot.oxygenLevel ?? 20 }, { currentGoal, inventoryCounts: _invC })
      if (_awSnap && _awSnap.brief) { const _nt = nightTradeoff(); const _b = _awSnap.brief + `- Night tradeoff: agent chose ${_nt.choice}; death cost ${_nt.deathCost.score} (${_nt.deathCost.valuable.join(',') || 'no valuables'}), continue utility ${_nt.utilities.continue}/pDeath ${_nt.deathProbability.continue}, shelter utility ${_nt.utilities.shelter}/pDeath ${_nt.deathProbability.shelter}, sleep utility ${_nt.utilities.sleep}; progress gain ${_nt.progressGain}, shelter gain ${_nt.shelterGain}; ${_nt.reason}. This is information plus the local choice; the planner may override by main line/opportunity, without empty-vs-stocked binary thinking.\n` + (() => { try { const _rc = respawnChestInfo(); const _rc2 = reserveStock(); return `- Reserve safety stock (carry+chest, gap scored continuously, not a gate): ${_rc2.summary}; chest-deposit score ${_rc2.depositScore}. Top up gaps opportunistically; full stock is deprioritized, never blocks the main line.\n` + `- Respawn supply chest: anchor ${_rc.anchor ? _rc.anchor.x + ',' + _rc.anchor.y + ',' + _rc.anchor.z : 'not learned'}, distance ${_rc.anchorDist}, chest ${_rc.chest ? _rc.chest.x + ',' + _rc.chest.y + ',' + _rc.chest.z : 'none'}, score ${_rc.score}; ${_rc.reason}. The respawnChest skill can place a chest with a backup kit or retrieve it on empty inventory; the agent judges by opportunity.\n` + (() => { try { const _im = infoMemorySummary(); return _im ? `- Info memory (info-memory.json, dynamically updated): self ${_im.self ? JSON.stringify(_im.self) : 'unknown'}, inventory ${JSON.stringify(_im.inventory)}, equipment ${JSON.stringify(_im.equipment)}, progress ${JSON.stringify(_im.progress)}, world ${JSON.stringify(_im.world)}; anchors ${_im.anchors || 'none'}; chests ${_im.chests.join(' | ') || 'none'}; resource points ${_im.counts.resources}, workstations ${_im.counts.workstations || 0} (${(_im.workstations || []).join(';') || 'none'}), structures ${_im.counts.structures || 0} (${(_im.structures || []).join(';') || 'none'}), villages ${_im.counts.villages || 0}, crops ${_im.counts.crops || 0}, water ${_im.counts.water || 0}, animals ${_im.counts.animals}. Coordinates/contents may be stale; the agent judges by distance and freshness.\n` : '' } catch { return '' } })() } catch { return '' } })() + (() => { try { return knowledgeBriefLine() } catch { return '' } })(); writeAtomic(BRIEF_FILE, () => _b) } } catch (e) { if (Date.now() - (globalThis.__awErrAt || 0) > 60000) { globalThis.__awErrAt = Date.now(); log('[awareness] snapshot failed', e.message) } }
    const snap = {
      schemaVersion: 2, harness: 'muse-flagship-v2', awareness: _awSnap, // AWARENESS_V1
      at: new Date().toISOString(), pos: [+pos.x.toFixed(1), +pos.y.toFixed(1), +pos.z.toFixed(1)],
      yaw: bot.entity.yaw, pitch: bot.entity.pitch, velocity: bot.entity.velocity ? [+bot.entity.velocity.x.toFixed(2), +bot.entity.velocity.y.toFixed(2), +bot.entity.velocity.z.toFixed(2)] : null,
      onGround: !!bot.entity.onGround, dimension: bot.game ? bot.game.dimension : null, biome,
      hp: bot.health, food: bot.food, foodSaturation: bot.foodSaturation ?? null, oxygen: bot.oxygenLevel ?? null,
      xp: bot.experience ? { level: bot.experience.level, points: bot.experience.points, progress: bot.experience.progress } : null,
      heldItem: bot.heldItem ? bot.heldItem.name : null,
      weather: { raining: !!bot.isRaining, thunder: !!bot.thunderState },
      timeOfDay: tod, phase: tod == null ? null : tod < 1000 ? 'dawn' : tod < 11000 ? 'day' : nightRisk().level === 'dusk' ? 'dusk_safe' : nightRisk().level === 'return' ? 'return_shelter' : tod < 23000 ? 'spawn_dark' : 'late_night', nightRisk: logNightRisk(),
      minutesToDawn: tod == null ? null : +(((24000 - tod) % 24000) / 1000).toFixed(1),
      minutesToNight: +(nightRisk().secondsToSpawn / 60).toFixed(1), minutesToSpawn: +(nightRisk().secondsToSpawn / 60).toFixed(1),
      day: bot.time ? Math.floor(bot.time.age / 24000) + 1 : null, isNight: typeof isNight === 'function' ? isNight() : null,
      goal: currentGoal, sheltered: !!(sheltered || isEnclosedNow()), enclosed: isEnclosedNow(), arbiter: { owner: _execOwner, skillRunning: _skillRunning ? _skillRunning.name : null, queueLen: _skillQueue.length, loopLagMs: globalThis.__loopLagMs || 0, survivalState: survivalState(), survivalSince: _fsmPrev ? _fsmPrev.since : null, survivalViolations: _fsmViolations.map(v => v.id) }, taskCommit: taskCommitState(), taskFlow: taskFlowState(), integration: integrationState(), taskExperience: (memory.taskExperience || []).slice(-8), currentSkill, currentSkillSecs: currentSkillAt ? Math.round((Date.now() - currentSkillAt) / 1000) : null, lastAdoptedAction, queue: taskQueue.map(t => t.id), queueDetail: taskQueue, inventory: invMap, slots,
      threat: { hostiles, nearest: hostiles[0] || null, creeperClose: hostiles.some(e => e.name === 'creeper' && e.dist < 8),
        score: hostiles.reduce((a, e) => a + Math.max(0, 24 - e.dist), 0), level: hostiles.some(e => e.dist < 6) ? 'high' : hostiles.some(e => e.dist < 14) ? 'medium' : hostiles.length ? 'low' : 'none' },
      recentEvents: recentEvents.slice(-12), metrics: metricsSnapshot(), eventBus: eventBus.stats(),
      equipment: { head: bot.inventory.slots[5]?.name || null, torso: bot.inventory.slots[6]?.name || null, legs: bot.inventory.slots[7]?.name || null, feet: bot.inventory.slots[8]?.name || null, offHand: bot.inventory.slots[45]?.name || null },
      offhand: typeof offhandState === 'function' ? offhandState() : null, // OFFHAND_V1副手用途
      hotbar: bot.inventory.slots.slice(36, 45).map(i => i ? `${i.name}x${i.count}` : null),
      freeSlots: typeof freeSlots === 'function' ? freeSlots() : null, foodReserve: typeof foodReserve === 'function' ? foodReserve() : null, strategyDeath: { count: memory.metrics.strategyDeaths || 0, pending: !!(memory.strategyDeath && memory.strategyDeath.pending), retrievePending: !!(memory.strategyDeath && memory.strategyDeath.retrievePending), last: memory.strategyDeath || null }, beginner: typeof beginnerChecklist === 'function' ? beginnerChecklist() : null, humanOpening: typeof humanOpeningDecision === 'function' ? humanOpeningDecision() : null, nightCapability: typeof nightCapability === 'function' ? nightCapability() : null, nightMine: typeof nightMine === 'function' ? nightMine() : null, deathCost: deathCost(), nightTradeoff: nightTradeoff(), boldProgress: typeof boldProgress === 'function' ? boldProgress() : null, noThreshold: NO_THRESHOLD, situationDecision: globalThis.__situationDecision || null, combatRecord: memory.combatRecord || {}, stateChange: memory.lastStateChange || null, respawnChest: (typeof respawnChestInfo === 'function' ? respawnChestInfo() : null), reserveStock: (typeof reserveStock === 'function' ? reserveStock() : null), places: memory.places || null, infoMemory: (typeof infoMemorySummary === 'function' ? infoMemorySummary() : null), // INFO_MEMORY_V1 BOLD_PROGRESS_V1 STATE_CHANGE_RESET_V1 RESPAWN_CHEST_V1 RESERVE_STOCK_V1
      nearbyEntities, nearbyBlocks,
      recentFailures: (memory.failedTasks || []).slice(-8), recentCompleted: (memory.completedTasks || []).slice(-8),
      advancements: readAdvancements(), taskFailures, failureBreaker: memory.failureBreaker || {}, failureLog: (memory.failureLog || []).slice(-8), milestones: { bed: memory.bed || null, farm: !!memory.farm, animalPen: !!memory.animalPen, treehouse: !!memory.treehouse, starterBase: memory.starterBase || null, nightsHp15: memory.nightsHp15 || 0 },
      skills: memory.skills || {}, blocks43: BLOCKS43, parallelActions: PARALLEL_ACTIONS, handUseBusy, worldQueryCount: Object.keys(WORLD_QUERIES).length, world: runWorldQueries(),
      knowledgeRetrieval: globalThis.__knowledgeRetrieval || null, knowledgeUse: memory.knowledgeUse || null, // KB_RETRIEVAL_V1
      humanTechniques: KNOWLEDGE.humanTechniques ? { categories: Object.keys(KNOWLEDGE.humanTechniques.categories || {}).length, rules: Object.values(KNOWLEDGE.humanTechniques.categories || {}).reduce((a, c) => a + (c.rules || []).length, 0) } : null, // NO_BLOCK_V1: full rules live in knowledge.json; serializing 340 rules every snapshot blocked the loop
      strategy: KNOWLEDGE.strategy ? { principle: KNOWLEDGE.strategy.principle, stages: (KNOWLEDGE.strategy.stages || []).map(s => ({ id: s.id, name: s.name, order: s.order, gate: s.gate, tasks: s.tasks, advancements: s.advancements || [] })), ironOrder: KNOWLEDGE.strategy.ironOrder, rules: KNOWLEDGE.strategy.rules, doNotUse: KNOWLEDGE.strategy.doNotUse, skillGaps: KNOWLEDGE.strategy.skillGaps } : null
    }
    bot.museSheltered = !!(sheltered || isEnclosedNow())
    try { const _day = bot.time ? Math.floor(bot.time.age / 24000) + 1 : 1; const _adv = readAdvancements(); bot.museGoal = bot.duetGoal = `Muse 全成就挑戰 Day ${_day}｜成就 ${_adv.doneCount}/${_adv.total}｜${currentGoal}` + commitGoalSuffix() } catch {} // TASK_COMMIT_V1直播小目標進度每3s刷新
    ++_stateTmpSeq; writeAtomic(STATE_FILE, () => JSON.stringify(snap)) // ATOMIC_WRITE_V1: one write in flight, latest wins (async fs.writeFile + renameSync could land out of order)
    const _snapMs = Date.now() - _snapT0; if (_snapMs > 200) log('[狀態快照慢]', _snapMs, 'ms lag=', globalThis.__loopLagMs || 0, 'skill=', currentSkill || 'none')
  } catch (e) { log('[狀態快照失敗]', e.message) } finally { _snapshotBusy = false }
}
// 安全閘門：只允許白名單任務、參數夾限、計畫新鮮度、失敗熔斷、夜晚限制
const PLAN_TASKS = {
  gatherWood: n => runSkill('gatherWood', async () => { if (!await ensureSurfaceAccess('gatherWood')) return false; return gatherLogs(Math.min(16, Math.max(1, n || 6))) }, () => countAny(LOGS) > 0),
  craftChain: () => { const _b = { table: count('crafting_table'), pick: count('stone_pickaxe'), axe: count('stone_axe'), sword: count('stone_sword'), furnace: count('furnace') }; return runSkill('craftChain', async () => { if (!countAny(LOGS) && countAny(PLANKS) < 3 && countAny(['cobblestone','cobbled_deepslate']) < 3 && !has('crafting_table')) { log('[前置缺料] craftChain 無原木/木板<3/圓石<3/工作台,政策延後先砍樹不計失敗'); globalThis.__policyCancel = true; return false } return ensureBasics() }, () => /*audit1925缺料政策延後*/ { const gained = (count('crafting_table') > _b.table) || (count('stone_pickaxe') > _b.pick) || (count('stone_axe') > _b.axe) || (count('stone_sword') > _b.sword) || (count('furnace') > _b.furnace); const fullSet = has('stone_pickaxe') && has('stone_axe') && has('stone_sword') && has('furnace'); return gained || fullSet }) }, // audit1655:工作台放置失敗table-1/dirt-2仍假成功,改目標增量或石鎬斧劍熔爐齊全
  mineStone: n => { const b0 = countAny(['cobblestone','cobbled_deepslate']); return runSkill('mineStone', () => mineStone(Math.min(32, Math.max(1, n || 11))), () => countAny(['cobblestone','cobbled_deepslate']) > b0) }, // 審計2003:原 verify >0,已有1顆時1秒假成功
  huntFood: () => { const b0 = countAny(FOODS); return runSkill('huntFood', () => hunt(), () => countAny(FOODS) > b0) }, // 食物進帳增量驗證
  collectFood: () => { const r0 = foodReserve(); const farm0 = !!memory.farm; const pen0 = !!memory.animalPen; return runSkill('collectFood', () => collectFood(), () => { const r = foodReserve(); return r.deficitScore < r0.deficitScore || r.carryCooked + r.chestCooked > r0.carryCooked + r0.chestCooked || (!farm0 && !!memory.farm) || (!pen0 && !!memory.animalPen) }) },
  getWoolBed: () => { const _bh = bedHomeInfo(); log('[床安放判斷] planner', _bh.action, _bh.score, _bh.reason); const w0 = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0); const bed0 = inv().filter(i => i.name.endsWith('_bed')).reduce((a, i) => a + i.count, 0); return runSkill('getWoolBed', () => ensureBedHome('planner'), () => !!memory.bed || inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0) > w0 || inv().filter(i => i.name.endsWith('_bed')).reduce((a, i) => a + i.count, 0) > bed0) }, // BED_HOME_V1:有床回基地安放,羊只順路
  cookFood: () => { const b0 = countAny(COOKED_FOODS); return runSkill('cookFood', async () => { if (!countAny(RAW_FOOD_ITEMS) || (!['coal','charcoal',...LOGS,...PLANKS].some(n => has(n)) && count('stick') < 6)) { log('[前置缺料] cookFood 無生食或燃料,不計失敗'); globalThis.__policyCancel = true; return false } return cookFood() }, () => countAny(COOKED_FOODS) > b0) },
  explore: n => runSkill('explore', async () => { const g = exploreGate('filler', 'planner'); log('[探索判斷] NO_THRESHOLD 風險資訊:', g.risks.join(';') || '無'); if (!await ensureSurfaceAccess('explore')) return false; return explore(Math.max(10, n || 24), null, 'filler') }), // NO_THRESHOLD
  staircaseMine: () => { const i0 = count('raw_iron') + count('iron_ingot'); return runSkill('staircaseMine', async () => { foodGateLog('staircaseMine'); return staircaseMine() }, () => count('raw_iron') + count('iron_ingot') > i0) }, // NO_THRESHOLD
  smeltIron: () => { const b0 = count('iron_ingot'); return runSkill('smeltIron', async () => { if (!has('raw_iron') || (!['coal','charcoal',...LOGS,...PLANKS].some(n => has(n)) && count('stick') < 6)) { log('[前置缺料] smeltIron 無生鐵或燃料,不計失敗'); globalThis.__policyCancel = true; return false } return smeltGeneric('raw_iron', 'iron_ingot', 8) }, () => count('iron_ingot') > b0) }, // 審計0325:上游零進展時下游0秒失敗進熔斷
  craftIronGear: () => { const g0 = countAny(['iron_pickaxe','iron_sword','shield','iron_chestplate','iron_leggings','iron_boots','iron_helmet']); return runSkill('craftIronGear', async () => { if (!has('iron_ingot')) { log('[前置缺料] craftIronGear 無鐵錠,不計失敗'); globalThis.__policyCancel = true; return false } return ensureBasics() }, () => countAny(['iron_pickaxe','iron_sword','shield','iron_chestplate','iron_leggings','iron_boots','iron_helmet']) > g0) },
  farmStart: () => runSkill('farmStart', () => farmStart(), () => !!memory.farm),
  animalPen: () => runSkill('animalPen', () => animalPen(), () => !!memory.animalPen),
  treehouse: () => runSkill('treehouse', () => treehouseStart(), () => !!memory.treehouse),
  organizeInventory: () => runSkill('organizeInventory', () => organizeInventory(), () => hotbarOk()),
  farmCycle: () => { const b0 = countAny(['wheat','carrot','potato','beetroot','wheat_seeds','beetroot_seeds',...COOKED_FOODS]); return runSkill('farmCycle', () => farmCycle(), () => countAny(['wheat','carrot','potato','beetroot','wheat_seeds','beetroot_seeds',...COOKED_FOODS]) > b0) },
  breedAnimals: () => { const babies0 = Object.values(bot.entities || {}).filter(e => ANIMALS.includes(e.name) && isBabyAnimal(e)).length; return runSkill('breedAnimals', () => breedAnimals(), () => Object.values(bot.entities || {}).filter(e => ANIMALS.includes(e.name) && isBabyAnimal(e)).length > babies0) },
  tradeVillager: () => runSkill('tradeVillager', () => tradeVillager(), () => true),
  enchantGear: () => runSkill('enchantGear', () => enchantGear(), () => true),
  mineCoal: n => { const b0 = count('coal'); return runSkill('mineCoal', () => mineOre(['coal_ore','deepslate_coal_ore'], 'coal', b0 + Math.min(16, Math.max(1, n || 6))), () => count('coal') > b0) },
  placeTorch: () => runSkill('placeTorch', () => placeTorchIfDark(true), () => true),
  collectSeeds: n => { const b0 = count('wheat_seeds'); return runSkill('collectSeeds', () => collectSeeds(Math.min(16, Math.max(12, n || 12))), () => count('wheat_seeds') > b0) },
  buildNetherPortal: () => runSkill('buildNetherPortal', () => buildNetherPortalFrame(), () => count('obsidian') < 10),
  unstuck: () => runSkill('unstuck', () => unstuckMove(), () => bot.entity.position.y >= 62),
  returnBase: () => runSkill('returnBase', async () => { const t = memory.base || memory.bed; if (!t) return false; return gotoNear(new Vec3(t.x, t.y, t.z), 3, 90000) }, () => { const t = memory.base || memory.bed; return !!t && bot.entity.position.distanceTo(new Vec3(t.x, t.y, t.z)) < 6 }),
  pillarUp: n => runSkill('pillarUp', () => pillarUp(Math.min(12, Math.max(1, n || 6))), () => true),
  bridgeSneak: n => runSkill('bridgeSneak', () => bridgeSneak(Math.min(16, Math.max(1, n || 6))), () => true),
  scanVillage: () => runSkill('scanVillage', async () => scanVillage(), () => !!memory.village),
  farmAutomation: () => runSkill('farmAutomation', () => farmAutomationCheck(), () => true),
  dragonFight: () => runSkill('dragonFight', () => dragonFight(), () => true),
  eat: async () => { const ate = await eatIfNeeded(); return ate || bot.food >= 18 },
  sleep: () => placeBedAndSleep(),
  mineIron: n => { const b0 = count('raw_iron'); return runSkill('mineIron', async () => { foodGateLog('mineIron'); return mineOre(['iron_ore','deepslate_iron_ore'], 'raw_iron', b0 + Math.min(16, Math.max(1, n || 6))) }, () => count('raw_iron') > b0) }, // NO_THRESHOLD
  escapeEnclosed: () => runSkill('escapeEnclosed', () => escapeIfEnclosed(), () => !hasRoofAbove()), // audit2125見天才成功; audit1525舊verify恆true假成功
  nightShelter: () => runSkill('nightShelter', async () => { await shelterForNight({ explicit: true }); sheltered = sheltered || isEnclosedNow(); bot.museSheltered = sheltered; return sheltered }, () => sheltered || isEnclosedNow()), // NIGHT_TRADEOFF_V1 explicit planner/Mindcraft choice
  collectDrops: n => runSkill('collectDrops', async () => collectDrops(Math.min(24, Math.max(4, n || 14))), () => !globalThis.__policyCancel), // audit1925 policy延後不得verify翻成功
  equipArmor: () => runSkill('equipArmor', async () => { await equipBestArmor(); return !armorUpgradeAvailable() }, () => !armorUpgradeAvailable()),
  discardJunk: () => runSkill('discardJunk', async () => { await discardJunk(); return true }, () => true),
  respawnChest: () => runSkill('respawnChest', () => respawnChest(), () => !!(memory.respawnChest || (memory.places && memory.places.respawnChest))), // RESPAWN_CHEST_V1
  chestStore: () => { const r0 = foodReserve(); const e0 = storageExcess(); return runSkill('chestStore', () => chestDepositWithdraw(), () => { const r = foodReserve(); return r.deficitScore < r0.deficitScore || storageExcess() < e0 || !!memory.chestAt }) },
  escapeWater: () => runSkill('escapeWater', () => escapeWater(), () => !physicallyInWater() || shallowGrounded()), // audit2025死亡#80:淺岸站穩=sustainedDry成功,verify須一致
  scanSurroundings: () => runSkill('scanSurroundings', () => scanSurroundings(), () => !!memory.lastScan),
  returnBed: () => runSkill('returnBed', async () => { const t = memory.bed; if (!t) return false; return gotoNear(new Vec3(t.x, t.y, t.z), 3, 90000) }, () => { const t = memory.bed; return !!t && bot.entity.position.distanceTo(new Vec3(t.x, t.y, t.z)) < 6 }),
  sealShelter: () => runSkill('sealShelter', () => sealShelter(), () => sheltered),
  starterBase: () => runSkill('starterBase', () => starterBase(), () => true),
  strategyDeathReset: () => runSkill('strategyDeathReset', () => strategyDeathReset(), () => bot.health >= 18 && bot.food >= 18),
  craftTorches: n => { const b0 = count('torch'); return runSkill('craftTorches', async () => { if (!has('coal') && !has('charcoal')) { log('[前置缺料] craftTorches 無煤/木炭,不計失敗'); globalThis.__policyCancel = true; return false } return craftTorches(Math.min(64, Math.max(4, n || 16))) }, () => count('torch') > b0) }
}

// ===== Coder沙盒(差距3):規劃寫JS即時執行,失敗回饋改程式,成功入庫熱載入 =====
// 介面:coder-queue.json {id,createdAt,code,timeoutMs?} -> coder-result.json {id,ok,value,error,logs,apiCalls,durationMs,library}
// 程式為 async 函式體,可用 api.* 與 return;宣告入庫 return {skill:{id,requires,provides},...}
const CODER_QUEUE_FILE = path.join(__dirname, 'coder-queue.json')
const CODER_RESULT_FILE = path.join(__dirname, 'coder-result.json')
let lastCoderId = ''
const _coderName = v => { if (typeof v !== 'string' || !/^[a-z0-9_]{1,64}$/.test(v)) throw new Error('invalid item name'); return v }
const _coderNum = (v, lo, hi) => { const x = Number(v); if (!Number.isFinite(x)) throw new Error('invalid number'); return Math.min(hi, Math.max(lo, x)) }
const _coderVec = (x, y, z, maxDist) => { const v = new Vec3(_coderNum(x, -30000000, 30000000), _coderNum(y, -64, 320), _coderNum(z, -30000000, 30000000)); if (bot.entity && v.distanceTo(bot.entity.position) > maxDist) throw new Error('target too far >' + maxDist); return v }
function coderApiImpl () {
  return {
    sleep: async ([ms]) => { await sleep(_coderNum(ms, 0, 10000)); return true },
    log: async ([text]) => { log('[Coder]', String(text).slice(0, 200)); return true },
    pos: async () => bot.entity ? [bot.entity.position.x, bot.entity.position.y, bot.entity.position.z].map(v => +v.toFixed(1)) : null,
    hp: async () => bot.health,
    food: async () => bot.food,
    timeOfDay: async () => bot.time ? bot.time.timeOfDay : null,
    isNight: async () => isNight(),
    heldItem: async () => bot.heldItem ? bot.heldItem.name : null,
    count: async ([name]) => count(_coderName(name)),
    has: async ([name]) => has(_coderName(name)),
    countAny: async ([names]) => { if (!Array.isArray(names) || names.length > 20) throw new Error('names array <=20'); return countAny(names.map(_coderName)) },
    invSummary: async () => { const m = {}; for (const i of inv()) m[i.name] = (m[i.name] || 0) + i.count; return m },
    blockAt: async ([x, y, z]) => { const b = bot.blockAt(_coderVec(x, y, z, 64)); return b ? b.name : null },
    lookAt: async ([x, y, z]) => { await lookAtSmooth(_coderVec(x, y, z, 64)); return true },
    gotoNear: async ([x, y, z, range]) => gotoNear(_coderVec(x, y, z, 96), _coderNum(range ?? 2, 0, 8), 60000),
    equip: async ([name]) => { await equipBest([_coderName(name)]); return bot.heldItem ? bot.heldItem.name : null },
    digAt: async ([x, y, z]) => { const v = _coderVec(x, y, z, 6); const b = bot.blockAt(v); if (!b || b.name === 'air') throw new Error('no block at target'); return digBlock(b) },
    placeAt: async ([x, y, z, name]) => placeAt(_coderVec(x, y, z, 6), _coderName(name))
  }
}
async function runCoderCode (code, timeoutMs) {
  const r = await coderSandbox.runSandboxed({ code, apiImpl: coderApiImpl(), timeoutMs: _coderNum(timeoutMs ?? 60000, 1000, 120000), maxApiCalls: 200, log })
  for (const line of r.logs) log('[Coder輸出]', line)
  return r
}
async function runCoderQueue () {
  let job
  try { job = JSON.parse(fs.readFileSync(CODER_QUEUE_FILE, 'utf8')) } catch { return false }
  if (!job || !job.id || job.id === lastCoderId || typeof job.code !== 'string') return false
  const ageMs = Date.now() - Date.parse(job.createdAt || 0)
  if (!(ageMs > -300000 && ageMs < 2 * 3600 * 1000)) { log('[Coder沙盒] 工作過期略過', job.id); lastCoderId = job.id; return false }
  if (nightRisk().mustShelter && !job.nightOk) { log('[Coder沙盒] 夜晚延後', job.id); return false }
  if (bot.health <= 10) { log('[Coder沙盒] 低血延後', job.id, 'hp=' + bot.health); return false }
  lastCoderId = job.id
  setGoal('Coder沙盒技能 ' + job.id)
  log('[Coder沙盒] 執行', job.id, 'codeBytes=' + Buffer.byteLength(job.code))
  const r = await runCoderCode(job.code, job.timeoutMs)
  let library = null
  const skill = r.ok && r.value && r.value.skill
  if (skill && /^[a-zA-Z][a-zA-Z0-9_]{2,40}$/.test(skill.id || '') && skill.requires && skill.provides) {
    try {
      const dir = path.join(__dirname, 'skills-approved'); fs.mkdirSync(dir, { recursive: true })
      const header = '// coder-skill ' + JSON.stringify({ id: skill.id, requires: String(skill.requires).slice(0, 120), provides: String(skill.provides).slice(0, 120) }) + '\n'
      fs.writeFileSync(path.join(dir, skill.id + '.js'), header + job.code)
      library = skill.id
      log('[Coder沙盒] 成功入庫', skill.id, '熱載入後加入白名單')
      loadApprovedSkills(); registerApprovedTasks()
    } catch (e) { log('[Coder沙盒] 入庫失敗', e.message) }
  }
  const result = { id: job.id, at: new Date().toISOString(), ok: r.ok, value: r.value ?? null, error: r.error || null, rejected: !!r.rejected, logs: r.logs, apiCalls: r.apiCalls, durationMs: r.durationMs, library }
  try { fs.writeFileSync(CODER_RESULT_FILE, JSON.stringify(result, null, 2)) } catch {}
  log('[Coder沙盒] 結果', job.id, r.ok ? '成功' : '失敗:' + r.error, 'apiCalls=' + r.apiCalls, '耗時ms=' + r.durationMs)
  recordEvent(r.ok ? 'task_complete' : 'task_failed', { task: 'coder:' + job.id, error: r.error || null }, !r.ok)
  writeStateSnapshot()
  return true
}
// ===== Coder沙盒結束 =====
// Planner-written approved skills join the whitelist after review; hot-reloadable without restart
function registerApprovedTasks () {
  for (const [id, mod] of Object.entries(APPROVED_SKILLS)) {
    PLAN_TASKS[id] = n => runSkill(id, async () => { const r = await runCoderCode(mod.code, 120000); if (!r.ok) { lastFailureReason = '沙盒技能失敗:' + r.error; return false } return r.value !== false }, () => true)
  }
}
registerApprovedTasks()
const DIRECT_TASKS = new Set(['eat','escapeWater','sealShelter','nightShelter','sleep','placeTorch','craftTorches','equipArmor','collectDrops','gatherWood','mineStone','craftChain','huntFood','collectFood','cookFood','farmCycle','breedAnimals','collectSeeds','chestStore','respawnChest','mineCoal','mineIron','explore','unstuck','organizeInventory','discardJunk'])
async function runPlannerQueue (direct = false) {
  let plan
  try { plan = JSON.parse(fs.readFileSync(direct ? ADOPTED_FILE : PLAN_FILE, 'utf8')) } catch { return false }
  if (!plan || !plan.id || plan.id === (direct ? lastAdoptedDirectId : lastPlanId) || !Array.isArray(plan.tasks) || !plan.tasks.length) return false
  // TASK_COMMIT_V1:planner不得覆蓋進行中/待恢復小目標;緊急生存計畫(urgent或直達逃生封洞進食)才可插隊,被插隊者保留待恢復
  { const pend = firstPendingCommit()
    const survivalPlan = plan.priority === 'urgent' || plan.tasks.every(t => ['escapeWater','sealShelter','nightShelter','sleep','eat','unstuck'].includes(t.id))
    if ((taskCommit || pend) && !survivalPlan && !(pend && plan.tasks[0] && plan.tasks[0].id === pend.id)) {
      if (Date.now() - (globalThis.__commitDeferLogAt || 0) > 60000) { globalThis.__commitDeferLogAt = Date.now(); log('[小目標承諾] planner計畫延後不覆蓋', plan.id, '先完成/恢復', (taskCommit || pend).id, (taskCommit || pend).label) }
      return false
    } }
  if (direct) {
    plan.tasks = plan.tasks.filter(t => DIRECT_TASKS.has(t.id)).slice(0, 3)
    if (!plan.tasks.length) { log('[採納直達] 無白名單任務,拒絕', plan.id); lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; saveMemory(); return false }
    const sig = plan.tasks.map(t => t.id).join(',')
    const recent = (memory.adoptedDirectRecent || []).filter(r => Date.now() - r.at < 10 * 60 * 1000)
    if (recent.some(r => r.sig === sig && r.id !== plan.id)) { log('[採納直達] 10分鐘內相同任務去重跳過', sig, plan.id); lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; memory.adoptedDirectRecent = recent; saveMemory(); return false }
    memory.adoptedDirectRecent = [...recent, { sig, at: Date.now(), id: plan.id }].slice(-20)
  }
  const ageMs = Date.now() - Date.parse(plan.createdAt || 0)
  const maxAgeMs = direct ? 10 * 60 * 1000 : 2 * 3600 * 1000
  if (!(ageMs > -300000 && ageMs < maxAgeMs)) { log(direct ? '[採納直達] 過期略過' : '[LLM規劃] 計畫過期或時間異常，略過', plan.id); if (direct) { lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; saveMemory() } else lastPlanId = plan.id; return false }
  if (direct) { lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; saveMemory() } else lastPlanId = plan.id
  log('[事件匯流排] 計畫拾取延遲ms=', planArrivedAt ? Date.now() - planArrivedAt : -1, plan.id); planArrivedAt = 0; // 審計0025:未重置造成延遲累計到1416s誤導
  if (urgentInterrupt && urgentInterrupt.planId === plan.id) urgentInterrupt = null
  const actionStartAt = Date.now()
  lastAdoptedAction = { planId: plan.id, priority: plan.priority || 'normal', source: plan.source || null,
    commentTs: plan.commentTs || null, adoptedAt: plan.adoptedAt || null, actionStartAt: new Date(actionStartAt).toISOString(),
    commentToActionSecs: plan.commentTs ? Math.round((actionStartAt - plan.commentTs) / 1000) : null,
    adoptedToActionSecs: plan.adoptedAt ? Math.round((actionStartAt - Date.parse(plan.adoptedAt)) / 1000) : null }
  log(direct ? '[採納直達] 開始動作' : '[LLM規劃] 收到計畫', plan.id, 'priority=', plan.priority || 'normal', '留言到動作秒=', lastAdoptedAction.commentToActionSecs, '採納到動作秒=', lastAdoptedAction.adoptedToActionSecs, '理由:', plan.reason || '', '任務:', plan.tasks.map(t => t.id).join(' → '))
  const results = []
  for (const t of plan.tasks.slice(0, direct ? 3 : 6)) {
    if (!direct) { try { const _ad = JSON.parse(fs.readFileSync(ADOPTED_FILE, 'utf8')); if (_ad && _ad.id && _ad.id !== lastAdoptedDirectId) { log('[採納直達] planner任務間讓位', _ad.id); break } } catch {} } // ADOPTED_DIRECT_V1:不等整份planner計畫跑完
    const fn = PLAN_TASKS[t.id]
    if (!fn) { log('[LLM規劃] 拒絕未知任務', t.id); results.push({ id: t.id, ok: false, error: 'unknown_task' }); continue }
    // NO_THRESHOLD:規劃任務熔斷門刪除
    // NO_THRESHOLD:規劃任務夜間延後門刪除,agent 決定夜裡執行什麼
    if (bot.health <= 0) break
    { const _pf = preflightTask(t.id); if (_pf.missing.length) log('[前置資訊] NO_THRESHOLD 不延後', t.id, _pf.missing.join(',')) }
    try { const ok = await fn(Number(t.n)); results.push({ id: t.id, ok: !!ok }) }
    catch (e) { log('[LLM規劃] 任務錯誤', t.id, e.message); results.push({ id: t.id, ok: false, error: e.message }) }
    writeStateSnapshot()
  }
  try { fs.writeFileSync(direct ? ADOPTED_RESULT_FILE : PLAN_RESULT_FILE, JSON.stringify({ planId: plan.id, at: new Date().toISOString(), priority: plan.priority || 'normal', adoptedLatency: lastAdoptedAction, results }, null, 2)) } catch {}
  if (!direct) memory.lastCompletedPlanId = plan.id; saveMemory(); log(direct ? '[採納直達] 執行完畢' : '[LLM規劃] 計畫執行完畢', plan.id, JSON.stringify(results)); recordEvent('plan_done', { planId: plan.id, results }, results.some(r => !r.ok))
  return true
}
// ===== LLM規劃迴圈結束 =====

async function withTimeout (promise, ms, label) {
  let t
  const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`逾時:${label}`)), ms) })
  try { return await Promise.race([promise, timeout]) } finally { clearTimeout(t) }
}

let __gotoSeq = 0, __gotoActive = null // EXEC_SERIAL_V2: pathfinder goto single-flight, concurrent goto = sync A* thrash
async function gotoOnce (goal, ms = 45000, label = '移動', toolNames = null) {
  if (singleDriverBlock('goto:' + label)) return false // INTENT_V1
  if (!bot.entity || bot.health <= 0) return false // audit1455:死亡不啟動goto
  if (bot.vehicle) await dismountIfRiding('goto前下船:' + label) // 審計0655:船上pathfinder假成功/原地不動
  const _m=label.match(/\((-?\d+), (-?\d+), (-?\d+)\)/); if(_m) label=label.replace(_m[0],'('+_m.slice(1).map(v=>Math.round(+v/4)*4).join(', ')+')') // 防繞圈:同區4格內目標共用熔斷,不換座標重試
  const gRec = gotoFailures[label]
  // 戰鬥v2:逃跑永不熔斷(死亡#8後實測goto逃跑冷卻60s,骷髏箭下原地橫移hp20->4.7)
  // NO_THRESHOLD:goto 熔斷門刪除,失敗換挖路/搭橋策略
  // SURVIVAL_B_V1:目標點在水/熔岩/樹冠時調整到同欄乾地面+1,避免goto水下/樹冠假成功困住
  try { if (typeof goal.x === 'number' && typeof goal.y === 'number' && label !== '逃跑') { const gb = bot.blockAt(new Vec3(Math.floor(goal.x), Math.floor(goal.y), Math.floor(goal.z))); if (gb && (['water', 'lava'].includes(gb.name) || gb.name.endsWith('_leaves'))) { for (let gy = Math.floor(goal.y) + 6; gy > goal.y - 10; gy--) { const b2 = bot.blockAt(new Vec3(Math.floor(goal.x), gy, Math.floor(goal.z))); if (b2 && b2.boundingBox === 'block' && !b2.name.endsWith('_leaves') && !['water', 'lava'].includes(b2.name)) { log('[goto目標修正]', label, gb.name, 'y', goal.y, '->', gy + 1); goal.y = gy + 1; break } } } } } catch {}
  const __myGoto = ++__gotoSeq
  if (__gotoActive) {
    if (__gotoActive.label === '逃跑' && label !== '逃跑') { log('[goto序列化] 逃跑進行中拒絕新goto', label); return false }
    log('[goto序列化] 新goto搶占舊goto', label, '<-', __gotoActive.label)
    try { bot.pathfinder.setGoal(null) } catch {}
  }
  __gotoActive = { seq: __myGoto, label }
  try {
    bot.pathfinder.tickTimeout = label === '逃跑' ? 12 : 5 // NO_BLOCK_V2 A* sync budget cut // CPU優化:A*預設每tick40ms吃滿主執行緒,日常12ms/逃跑25ms
    const _deathWatch = new Promise((_, rej) => { const _iv = setInterval(() => { if (__gotoSeq !== __myGoto) { clearInterval(_iv); rej(new Error('GOTO_PREEMPTED')) } else if (!bot.entity || bot.health <= 0) { clearInterval(_iv); try { bot.pathfinder.setGoal(null) } catch {}; try { bot.clearControlStates() } catch {}; rej(new Error('DEATH_INTERRUPT_GOTO')) } else if (label !== '逃跑' && !globalThis.__inCombatReflex && !globalThis.__digInRelocate && (reflexBusy || digInBusy)) { clearInterval(_iv); try { bot.pathfinder.setGoal(null) } catch {}; rej(new Error('GOTO_PREEMPTED')) } }, 200); setTimeout(() => clearInterval(_iv), ms + 1000) }) // audit1455死亡#43:死後逃跑goto跑24s逾時; audit2055死亡#48/#49:反射digIn啟動後父任務goto/撤退仍並行搶控制,反射進行中非逃跑goto立即讓位(不計失敗)
    const moving = withTimeout(Promise.race([bot.pathfinder.goto(goal), _deathWatch]), ms, label)
    moving.catch(() => {}) // 先掛 handler，移動中選工具期間不觸發 unhandled rejection
    // 移動中預先選工具：到達即可直接動作，不停下來換手
    const tools = toolNames || (taskQueue[0] && taskQueue[0].tool)
    if (tools && tools.length) { try { await equipBest(tools) } catch {} }
    try { refreshQueue('移動中預規劃下一步') } catch {} // 移動途中規劃下一步，到達不空轉
    const _t0 = Date.now(); const _p0 = bot.entity.position.clone()
    await moving
    // 審計0625 P1:pathfinder goto 瞬間假成功(15ms resolve、移動0格、無goto失敗log),
    // explore/starterBase 在 (11.5,68,912) 原地空轉>10分鐘、遠距放工作台連續5s逾時。
    // 偵測:目標XZ仍遠+幾乎沒動+瞬間結束 -> 手動朝目標步行(看前方落差/水/敵對,安全才走)
    const _gx = goal.x; const _gz = goal.z
    if (typeof _gx === 'number' && typeof _gz === 'number' && label !== '逃跑') {
      const _range = goal.range || 2
      const _distGoal = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
      const _moved = bot.entity.position.distanceTo(_p0)
      if (_distGoal > _range + 2 && _moved < 0.5 && Date.now() - _t0 < 3000) {
        log('[goto假成功]', label, '目標距', _distGoal.toFixed(1), '移動', _moved.toFixed(1), '改手動步行', posStr())
        const _deadline = Date.now() + Math.min(ms, 25000)
        let _lastPos = bot.entity.position.clone(); let _stuckMs = 0; let _bestD = _distGoal; let _bestAt = Date.now() // audit1855:坑內跳牆y69<->70.3位移>0.1反重置卡住計時,每趟乾跳20s連環;改以目標距離進展判定
        try {
          while (Date.now() < _deadline) {
            const _d = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
            if (_d <= _range + 0.5) break
            const _hWalk = nearestHostile(8); let _hWalkVisible = false; try { _hWalkVisible = _hWalk ? bot.canSeeEntity(_hWalk) : false } catch {}
            if (_hWalk && (_hWalkVisible || bot.entity.position.distanceTo(_hWalk.position) < 2.5)) { log('[手動步行] 敵對可見接近中止', _hWalk.name); break } // 審計1255:舊版hp<8一律中止,hp0.7柱頂無敵對也移動0格永遠下不來;落差檢查已防摔傷,低血白天仍須能走去找食物/樹
            const _yaw = Math.atan2(-(_gx - bot.entity.position.x), -(_gz - bot.entity.position.z))
            busyLooking = true; try { await bot.look(_yaw, 0, false) } catch {}; busyLooking = false
            // 前方1格地面落差檢查:>2格深或水/熔岩不走(避崖)
            const _fx = Math.floor(bot.entity.position.x - Math.sin(_yaw) * 1.2)
            const _fz = Math.floor(bot.entity.position.z - Math.cos(_yaw) * 1.2)
            let _ground = null
            for (let gy = Math.floor(bot.entity.position.y) + 2; gy > bot.entity.position.y - 6; gy--) { const gb = bot.blockAt(new Vec3(_fx, gy, _fz)); if (gb && gb.boundingBox === 'block') { _ground = gy; break } if (gb && ['water', 'lava'].includes(gb.name)) { _ground = -999; break } }
            if (_ground === null || _ground < bot.entity.position.y - 3) { log('[手動步行] 前方落差/水域中止 groundY=', _ground); break }
            bot.setControlState('forward', true)
            bot.setControlState('jump', _ground > bot.entity.position.y - 0.5)
            await sleep(300)
            const _dNow = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
            if (_dNow < _bestD - 0.5) { _bestD = _dNow; _bestAt = Date.now() } else if (Date.now() - _bestAt > 3500) { log('[手動步行] 目標距離3.5s無進展中止 best=', _bestD.toFixed(1), posStr()); break }
            if (bot.entity.position.distanceTo(_lastPos) < 0.1) { _stuckMs += 300; if (_stuckMs >= 2400) { log('[手動步行] 卡住中止', posStr()); break } } else { _stuckMs = 0; _lastPos = bot.entity.position.clone() }
          }
        } finally { try { bot.clearControlStates() } catch {} }
        const _d2 = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
        log('[手動步行] 結束 目標距', _d2.toFixed(1), '總移動', bot.entity.position.distanceTo(_p0).toFixed(1), posStr())
        if (_d2 > _range + 2 && bot.entity.position.distanceTo(_p0) < 1) {
          const count = ((gotoFailures[label] || {}).count || 0) + 1
          gotoFailures[label] = { count, cooldownUntil: count >= 2 ? Date.now() + 90000 : 0, reason: 'goto假成功手動步行未果' }
          return false
        }
      }
    }
    { const _gx2 = goal.x; const _gz2 = goal.z // ARBITER_V1: long false-success (resolve but no displacement, still far) counts as failure+blacklist
      if (typeof _gx2 === 'number' && typeof _gz2 === 'number' && label !== '逃跑') {
        const _dEnd = Math.hypot(_gx2 - bot.entity.position.x, _gz2 - bot.entity.position.z)
        if (_dEnd > (goal.range || 2) + 4 && bot.entity.position.distanceTo(_p0) < 1) {
          const count = ((gotoFailures[label] || {}).count || 0) + 1
          gotoFailures[label] = { count, cooldownUntil: count >= 2 ? Date.now() + 90000 : 0, reason: 'goto假成功無位移' }
          log('[goto假成功] 長假成功判失敗', label, '目標距', _dEnd.toFixed(1), '移動', bot.entity.position.distanceTo(_p0).toFixed(1))
          if (__gotoActive && __gotoActive.seq === __myGoto) __gotoActive = null
          return false
        } } }
    delete gotoFailures[label]
    if (__gotoActive && __gotoActive.seq === __myGoto) __gotoActive = null
    return true
  } catch (e) {
    if (__gotoActive && __gotoActive.seq === __myGoto) __gotoActive = null
    if (/GOTO_PREEMPTED/.test(e.message)) { log('[goto序列化] 舊goto被搶占結束', label); return false }
    bot.pathfinder.setGoal(null)
    if (bot.health <= 0 || /DEATH_INTERRUPT/.test(e.message)) { try { bot.clearControlStates() } catch {}; log('[goto死亡中止]', label, '不計失敗不續逃'); return false } // audit1455
    const count = ((gotoFailures[label] || {}).count || 0) + 1
    gotoFailures[label] = { count, cooldownUntil: count >= 2 ? Date.now() + 90000 : 0, reason: e.message }
    if (count >= 2) log('[熔斷啟動] goto', label, '連續失敗2次冷卻90s換區')
    log('[goto失敗]', label, e.message, posStr())
    return false
  }
}

// ===== DIG_PATH_V1 (2026-12-15 使用者:路找不到的話也可以用挖的) =====
// goto No path/無進展不再只失敗冷卻:分段waypoint→搭橋/墊柱→挖隧道/階梯→繞行。
// 安全閘:夜間刷怪/敵對貼近/低血/低氧/水中不慢挖;不挖穿水熔岩相鄰、不挖沙礫天花板、
// 保留8封牆方塊、暗處插火把、挖掘距離/時間/耐久上限,挖不動換策略。
function digPathDecision (i = {}) { // NO_THRESHOLD:挖路門刪除,風險只供判斷
  const risks = []
  if ((i.hp ?? 20) < 10) risks.push('低血' + i.hp)
  if ((i.oxygen ?? 20) < 18 || i.inWater) risks.push('低氧/水中')
  if ((i.hostileDist ?? 999) <= 10) risks.push('敵對貼近')
  if (i.mustShelter) risks.push('夜間刷怪')
  return { eligible: !i.reflexBusy, reason: risks.join(';') || 'ok', risks }
}
function digBlockSafety (name, adjNames = [], aboveName = null, hasPickaxe = false, digMs = 0) {
  if (['bedrock', 'lava', 'water', 'flowing_lava', 'flowing_water'].includes(name)) return '不可挖' + name
  if (name === 'obsidian' && !hasPickaxe) return '黑曜石無鎬'
  if (adjNames.some(n => ['water', 'flowing_water', 'lava', 'flowing_lava'].includes(n))) return '相鄰水/熔岩禁挖穿'
  if (['sand', 'gravel', 'red_sand'].includes(aboveName)) return '上方沙礫防塌方埋人'
  if (['sand', 'gravel', 'red_sand'].includes(name) && ['sand', 'gravel', 'red_sand'].includes(aboveName)) return '沙礫柱禁挖'
  // NO_THRESHOLD:慢挖門刪除,agent 判斷挖或繞
  return null
}
function digPathPlan (dist, dy) {
  const plan = ['waypoint']
  if (dy >= 2 || dist <= 24) plan.push('bridgePillar')
  plan.push('dig', 'detour')
  return plan
}
let __digPathBusy = false
function digPathSafeNow () {
  try {
    const h = nearestHostile(16)
    return digPathDecision({ label: 'digPath', dist: 10, hp: bot.health, oxygen: bot.oxygenLevel ?? 20,
      inWater: physicallyInWater(), hostileDist: h ? bot.entity.position.distanceTo(h.position) : 999,
      mustShelter: nightRisk().mustShelter, reflexBusy: reflexBusy || digInBusy }).eligible
  } catch { return false }
}
async function digPathWaypoint (goal, label) {
  const p = bot.entity.position
  for (const f of [0.4, 0.7]) {
    const wp = new Vec3(p.x + (goal.x - p.x) * f, goal.y ?? p.y, p.z + (goal.z - p.z) * f)
    if (await gotoOnce(new goals.GoalNear(wp.x, wp.y, wp.z, 2), 20000, label + ':分段')) return true
    if (!digPathSafeNow()) return false
  }
  return false
}
async function digPathBridgePillar (goal) {
  const mat = ['cobblestone', 'cobbled_deepslate', 'dirt', ...PLANKS].find(n => count(n) > 12) // 保留8封牆方塊
  if (!mat || bot.health < 10 || nearestHostile(8)) return false
  const dy = (goal.y ?? bot.entity.position.y) - bot.entity.position.y
  let progressed = false
  if (dy >= 2) { // 墊柱上升(上限6格,頭頂沙礫/慢挖不挖)
    for (let i = 0; i < Math.min(6, Math.ceil(dy)) && count(mat) > 8 && digPathSafeNow(); i++) {
      const feet = bot.entity.position.floored()
      const above = bot.blockAt(feet.offset(0, 2, 0))
      if (above && above.boundingBox === 'block') {
        let ms = 0; try { ms = bot.digTime(above) } catch {}
        const adj = [[1,0,0],[-1,0,0],[0,1,0],[0,0,1],[0,0,-1]].map(([x,y,z]) => bot.blockAt(above.position.offset(x,y,z))?.name)
        if (digBlockSafety(above.name, adj, bot.blockAt(above.position.offset(0,1,0))?.name, countAny(['iron_pickaxe','stone_pickaxe','wooden_pickaxe']) > 0, ms)) break
        if (!await digBlock(above, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'])) break
      }
      await equipBest([mat]); if (bot.heldItem?.name !== mat) break
      const y0 = bot.entity.position.y
      bot.setControlState('jump', true)
      for (let w = 0; w < 10 && bot.entity.position.y < feet.y + 1.05; w++) await sleep(80)
      const target = new Vec3(feet.x, feet.y, feet.z)
      const bodyInCell = Math.abs(bot.entity.position.x - (target.x + 0.5)) < 0.8 && Math.abs(bot.entity.position.z - (target.z + 0.5)) < 0.8 && bot.entity.position.y < target.y + 1
      const ok = bodyInCell ? false : await placeAt(target, mat)
      await sleep(300); bot.setControlState('jump', false); await sleep(200)
      if (ok && bot.entity.position.y > y0 + 0.5) progressed = true; else break
    }
    return progressed
  }
  // 搭橋跨缺口(前下方非實心才鋪,潛行防掉落,上限6格)
  const p = bot.entity.position
  const dir = Math.abs(goal.x - p.x) > Math.abs(goal.z - p.z) ? { x: Math.sign(goal.x - p.x) || 1, z: 0 } : { x: 0, z: Math.sign(goal.z - p.z) || 1 }
  bot.setControlState('sneak', true)
  try {
    for (let i = 0; i < 6 && count(mat) > 8 && digPathSafeNow(); i++) {
      const feet = bot.entity.position.floored()
      const front = feet.offset(dir.x, 0, dir.z); const below = feet.offset(dir.x, -1, dir.z)
      const fb = bot.blockAt(front); const bb = bot.blockAt(below)
      if (fb && fb.boundingBox === 'block') break // 前方是牆,交挖掘策略
      if (!bb || bb.boundingBox !== 'block') {
        if (bb && bb.name === 'lava') break
        if (!await placeAt(below, mat)) break
      }
      const before = bot.entity.position.clone()
      await gotoOnce(new goals.GoalNear(front.x + 0.5, front.y, front.z + 0.5, 0), 6000, '搭橋前進')
      if (bot.entity.position.distanceTo(before) < 0.5) break
      progressed = true
    }
  } finally { try { bot.setControlState('sneak', false) } catch {} }
  return progressed
}
async function digPathTunnel (goal) {
  const deadline = Date.now() + 90000
  const startDist = Math.hypot(goal.x - bot.entity.position.x, goal.z - bot.entity.position.z)
  let steps = 0; let noProgress = 0; let lastDist = startDist
  const maxSteps = Math.min(12, Math.max(2, Math.ceil(startDist)))
  while (steps < maxSteps && Date.now() < deadline && bot.health > 0) {
    if (!digPathSafeNow()) { log('[挖路] 安全閘中止(夜間/敵對/低血/低氧)', posStr()); break }
    const p = bot.entity.position
    const dist = Math.hypot(goal.x - p.x, goal.z - p.z)
    if (dist <= (goal.range || 2) + 0.5) break
    const dir = Math.abs(goal.x - p.x) > Math.abs(goal.z - p.z) ? { x: Math.sign(goal.x - p.x) || 1, z: 0 } : { x: 0, z: Math.sign(goal.z - p.z) || 1 }
    const feet = p.floored(); const front = feet.offset(dir.x, 0, dir.z)
    const dyGoal = (goal.y ?? p.y) - p.y
    // 階梯:上行挖前頭+再上,下行/水平挖前腳+前頭
    const cells = dyGoal > 0.5 ? [front.offset(0, 1, 0), front.offset(0, 2, 0)] : [front, front.offset(0, 1, 0)]
    let blocked = false
    for (const cell of cells) {
      const b = bot.blockAt(cell)
      if (!b || b.boundingBox !== 'block') continue
      let ms = 0; try { ms = bot.digTime(b) } catch {}
      const adj = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].map(([x,y,z]) => bot.blockAt(cell.offset(x,y,z))?.name)
      const hasPick = countAny(['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe']) > 0
      const unsafe = digBlockSafety(b.name, adj, bot.blockAt(cell.offset(0, 1, 0))?.name, hasPick, ms)
      if (unsafe) { log('[挖路] 不挖', b.name, cell.toString(), unsafe, '換策略'); blocked = true; break }
      // 工具耐久上限:鎬剩<=4且挖石類就停,保留工具
      const pick = bot.inventory.items().find(it => it.name.endsWith('_pickaxe'))
      if (pick && pick.maxDurability && (pick.maxDurability - (pick.durabilityUsed || 0)) <= 4 && /stone|deepslate|ore/.test(b.name)) { log('[挖路] 鎬耐久不足保留工具'); blocked = true; break }
      if (!await digBlock(b, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe', 'iron_shovel', 'stone_shovel', 'iron_axe', 'stone_axe'])) { blocked = true; break }
    }
    if (blocked) break
    // 前進一格(上行跳上台階,下行落一格;退路=已挖隧道不封)
    const targetY = dyGoal > 0.5 ? front.y + 1 : front.y
    const before = bot.entity.position.clone()
    await gotoOnce(new goals.GoalNear(front.x + 0.5, targetY, front.z + 0.5, 0), 6000, '挖路前進')
    if (bot.entity.position.distanceTo(before) < 0.4) {
      bot.setControlState('forward', true); bot.setControlState('jump', dyGoal > 0.5)
      await sleep(700); bot.clearControlStates()
    }
    steps++
    // 暗處照明:腳下光<=7且火把>4,每4步插一支
    try { const fl = bot.blockAt(bot.entity.position.floored()); if (steps % 4 === 0 && (fl?.light ?? 15) <= 7 && count('torch') > 4) await placeAt(bot.entity.position.floored(), 'torch') } catch {}
    const nd = Math.hypot(goal.x - bot.entity.position.x, goal.z - bot.entity.position.z)
    if (nd < lastDist - 0.5) { lastDist = nd; noProgress = 0 } else if (++noProgress >= 3) { log('[挖路] 3步無進展中止'); break }
    log('[挖路] 步', steps, '/', maxSteps, '目標距', nd.toFixed(1), posStr())
  }
  const endDist = Math.hypot(goal.x - bot.entity.position.x, goal.z - bot.entity.position.z)
  log('[挖路] 結束 步數', steps, '距離', startDist.toFixed(1), '->', endDist.toFixed(1))
  return endDist < startDist - 1
}
async function digPathDetour (goal, label) {
  const p = bot.entity.position
  const dx = goal.x - p.x; const dz = goal.z - p.z; const len = Math.hypot(dx, dz) || 1
  for (const side of [1, -1]) {
    if (!digPathSafeNow()) return false
    const wp = new Vec3(p.x + (-dz / len) * 12 * side + dx / len * 6, goal.y ?? p.y, p.z + (dx / len) * 12 * side + dz / len * 6)
    if (await gotoOnce(new goals.GoalNear(wp.x, wp.y, wp.z, 2), 25000, label + ':繞行')) return true
  }
  return false
}
async function goto (goal, ms = 45000, label = '移動', toolNames = null) {
  if (__digPathBusy || label === '逃跑' || typeof goal?.x !== 'number') return gotoOnce(goal, ms, label, toolNames)
  memory.metrics.gotoAttempts = (memory.metrics.gotoAttempts || 0) + 1
  if (await gotoOnce(goal, ms, label, toolNames)) { memory.metrics.gotoSuccess = (memory.metrics.gotoSuccess || 0) + 1; if (!__oppBusy && !digInnerActive && !/逃跑|順路/.test(label)) await opportunisticCollect('移動後:' + label).catch(() => {}); return true } // OPPORTUNISTIC_COLLECT_V1 移動到達順手採集; audit2055挖掘中goto不順路採集防自等死鎖
  const p = bot.entity?.position; if (!p || bot.health <= 0) return false
  const dist = Math.hypot(goal.x - p.x, goal.z - p.z)
  const h = nearestHostile(16)
  const dec = digPathDecision({ label, dist, hp: bot.health, oxygen: bot.oxygenLevel ?? 20, inWater: physicallyInWater(),
    hostileDist: h ? p.distanceTo(h.position) : 999, mustShelter: (() => { try { return nightRisk().mustShelter } catch { return false } })(),
    reflexBusy: reflexBusy || digInBusy })
  if (!dec.eligible) { log('[挖路] 不啟動', label, dec.reason, '目標距', dist.toFixed(1)); return false }
  log('[挖路] goto失敗啟動穿越策略', label, '目標距', dist.toFixed(1), posStr())
  __digPathBusy = true
  try {
    for (const strat of digPathPlan(dist, (goal.y ?? p.y) - p.y)) {
      if (!digPathSafeNow()) { log('[挖路] 安全閘中止策略', strat); break }
      memory.metrics.digPathAttempts = (memory.metrics.digPathAttempts || 0) + 1
      let progressed = false
      try {
        if (strat === 'waypoint') progressed = await digPathWaypoint(goal, label)
        else if (strat === 'bridgePillar') progressed = await digPathBridgePillar(goal)
        else if (strat === 'dig') progressed = await digPathTunnel(goal)
        else if (strat === 'detour') progressed = await digPathDetour(goal, label)
      } catch (e) { log('[挖路] 策略例外', strat, e.message) }
      log('[挖路] 策略', strat, '進展=', progressed, posStr())
      // STUCK_2053:策略無進展且位置未動時重試原goto必再逾時25-30s,四策略串連凍結2分+;無進展直接換策略不重試
      if (!progressed) { delete gotoFailures[label]; continue }
      delete gotoFailures[label] // 清冷卻才准重試原目標
      if (await gotoOnce(goal, Math.min(ms, 30000), label, toolNames)) {
        memory.metrics.gotoSuccess = (memory.metrics.gotoSuccess || 0) + 1
        memory.metrics.digPathSuccess = (memory.metrics.digPathSuccess || 0) + 1
        log('[挖路] 穿越成功', strat, 'goto成功率', `${memory.metrics.gotoSuccess}/${memory.metrics.gotoAttempts}`)
        return true
      }
      if (bot.health <= 0) return false
    }
  } finally { __digPathBusy = false }
  gotoFailures[label] = { count: 2, cooldownUntil: Date.now() + 90000, reason: 'digPath全策略失敗' }
  try { aw().recordUnreachable([goal.x, goal.y ?? p.y, goal.z], label) } catch {} // AWARENESS_V1: skip this target in memory-driven searches for 15 min
  log('[挖路] 全策略失敗冷卻90s', label, 'goto成功率', `${memory.metrics.gotoSuccess || 0}/${memory.metrics.gotoAttempts}`)
  return false
}

const gotoNear = (p, range = 2, ms, toolNames) => goto(new goals.GoalNear(p.x, p.y, p.z, range), ms, `前往 ${p}`, toolNames)

function wrapAngle (a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a }
function yawPitchTo (target) {
  const eye = bot.entity.position.offset(0, 1.62, 0)
  const dx = target.x - eye.x; const dy = target.y - eye.y; const dz = target.z - eye.z
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) } // 審計2155 P0:mineflayer lookAt 為 atan2(-dx,-dz),舊式 dz 符號反,準星系統性偏離(19分鐘64次未對準、砍樹零進帳)
}
// 分段插值轉頭：每 60ms 最多轉 0.15 rad，避免甩頭
let __lookSeq = 0 // EXEC_SERIAL_V2: look latest-wins, stale look loops exit
async function lookAtSmooth (target) {
  const __myLook = ++__lookSeq
  busyLooking = true
  try {
    for (let i = 0; i < 25; i++) {
      if (__lookSeq !== __myLook) return
      const { yaw, pitch } = yawPitchTo(target)
      const dyaw = wrapAngle(yaw - bot.entity.yaw)
      const dpitch = pitch - bot.entity.pitch
      if (Math.abs(dyaw) < 0.02 && Math.abs(dpitch) < 0.02) break
      const step = 0.28
      await bot.look(bot.entity.yaw + Math.max(-step, Math.min(step, dyaw)),
                     bot.entity.pitch + Math.max(-step, Math.min(step, dpitch)), false)
      await sleep(50)
    }
  } catch {} finally { if (__lookSeq === __myLook) busyLooking = false }
}

// 第一人稱觀感：移動時頭朝移動方向，限速平滑轉頭（每 100ms 最多 0.09 rad）
setInterval(() => {
  if (!inSingleSlot()) return // INTENT_V1槽外不搶朝向
  if (!started || busyLooking || !bot.entity || bot.targetDigBlock) return
  const v = bot.entity.velocity
  const speed = Math.hypot(v.x, v.z)
  if (speed > 0.04) {
    const p = bot.entity.position
    const { yaw, pitch } = yawPitchTo(new Vec3(p.x + v.x * 6, p.y + 1.55, p.z + v.z * 6))
    const dyaw = wrapAngle(yaw - bot.entity.yaw)
    const dpitch = pitch - bot.entity.pitch
    const step = 0.18
    bot.look(bot.entity.yaw + Math.max(-step, Math.min(step, dyaw)),
             bot.entity.pitch + Math.max(-step, Math.min(step, dpitch)), false).catch(() => {})
  }
}, 100)

// 水中自救反射:氧氣<=16或頭沉水立即中斷任務自救,不等規劃/任務邊界
setInterval(() => {
  if (!started || !bot.entity || bot.health <= 0 || bot.vehicle) return
  const oxygen = bot.oxygenLevel ?? 20
  if (physicallyInWater() && (oxygen <= 16 || eyeInWater()) && (oxygen <= 12 || Date.now() >= waterReflexCooldownUntil) && !(oxygen > 12 && typeof isEnclosedNow === 'function' && isEnclosedNow())) { // 審計0355冷卻;審計0425:封閉庇護內水流漫入頭部oxygen=20誤觸反射,挖穿封頂游出暴露+苦力怕;封閉且氧氣>12先留在庇護,氧氣降至12以下才自救脫出
    if (inSingleSlot()) bot.setControlState('jump', true) // INTENT_V1槽外只送意圖不直控
    if (!waterReflexBusy && currentSkill !== 'escapeWater') {
      globalThis.__waterReflex = true
      if (inSingleSlot()) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.stopDigging() } catch {} }
      log('[水中自救] 氧氣低反射觸發 oxygen=', oxygen, 'current=', currentSkill || '無', posStr())
      runSkill('escapeWater', () => escapeWater(), () => !physicallyInWater() || shallowGrounded()).catch(e => log('[水中自救] 反射錯誤', e.message)) // audit2025死亡#80淺岸verify一致
    }
  } else if (bot.controlState.jump && !bot.pathfinder.isMoving() && !waterReflexBusy && !globalThis.__eatingInWater && !physicallyInWater()) bot.setControlState('jump', false) // PARALLEL:上浮進食/水中漂浮不搶 jump
}, 250)

// 防繞圈watchdog:20秒淨位移<2但路徑>6或朝向累計>2圈=原地轉圈,中斷任務換區;夜間封洞/挖掘/合成不干擾
const _circleSamples=[]; let _circleCooldown=0
setInterval(()=>{
  if(!started||!bot.entity||bot.health<=0||Date.now()<_circleCooldown) return
  const skip=['nightShelter','sealShelter','craftChain','organizeInventory','scanSurroundings','escapeWater','sleep','eat','starterBase','staircaseMine','mineStone','mineIron','mineCoal','cookFood','smeltIron']
  if(!currentSkill||skip.includes(currentSkill)||['unstuck','escapeEnclosed'].includes(currentSkill)||globalThis.__inUnstuck||globalThis.__inEscape||digInBusy||globalThis.__inCombatReflex||globalThis.__inWaterReflex){_circleSamples.length=0;return}
  const p=bot.entity.position; _circleSamples.push({t:Date.now(),x:p.x,y:p.y,z:p.z,yaw:bot.entity.yaw,skill:currentSkill})
  while(_circleSamples.length&&Date.now()-_circleSamples[0].t>20000)_circleSamples.shift()
  if(_circleSamples.length<8||Date.now()-_circleSamples[0].t<18000)return
  let path=0,yawTurn=0; for(let i=1;i<_circleSamples.length;i++){path+=Math.hypot(_circleSamples[i].x-_circleSamples[i-1].x,_circleSamples[i].z-_circleSamples[i-1].z);let d=_circleSamples[i].yaw-_circleSamples[i-1].yaw;while(d>Math.PI)d-=Math.PI*2;while(d<-Math.PI)d+=Math.PI*2;yawTurn+=Math.abs(d)}
  const a=_circleSamples[0],net=Math.hypot(p.x-a.x,p.z-a.z)
  if((net<2&&path>6)||(net<2&&yawTurn>Math.PI*4)||(net<1&&bot.pathfinder.isMoving())){
    log('[防繞圈] 中斷',currentSkill,'20s淨位移',net.toFixed(1),'路徑',path.toFixed(1),'朝向累計',(yawTurn/Math.PI).toFixed(1)+'π',posStr())
    _circleCooldown=Date.now()+30000;_circleSamples.length=0;globalThis.__circleInterrupt=true
    if(inSingleSlot()){try{bot.pathfinder.setGoal(null)}catch{}; try{bot.clearControlStates()}catch{}} // INTENT_V1槽外只設中斷旗標
    if(typeof lastExploreAng!=='undefined') lastExploreAng=(lastExploreAng||0)+Math.PI/2 // 換區方向
  }
},2000)
// OFFHAND_V1 副手善用(2026-12-14使用者):戰鬥/夜間盾牌優先,挖礦探索無盾火把,
// 低血食物、圖騰、方塊依情境切換;切副手不動主手工具,放置/進食可直接用副手。
const OFFHAND_BLOCKS = ['cobblestone', 'cobbled_deepslate', 'dirt', 'netherrack', 'stone', 'deepslate']
const OFFHAND_FOODS = [...COOKED_FOODS, 'apple', 'sweet_berries', 'melon_slice', 'carrot']
const OFFHAND_MINING_SKILLS = ['mineStone', 'mineIron', 'mineCoal', 'staircaseMine', 'explore', 'gatherWood', 'collectFood', 'huntFood']
const OFFHAND_BUILD_SKILLS = ['starterBase', 'sealShelter', 'nightShelter', 'pillarUp', 'bridgeSneak', 'escapeWater', 'unstuck', 'escapeEnclosed']
function offhandDecision (input = {}) {
  const counts = input.counts || {}
  const hasI = n => (counts[n] || 0) > 0
  const hp = input.hp ?? 20; const food = input.food ?? 20
  const hostileDist = input.hostileDist ?? null
  const skill = input.skill || ''
  const pick = (names, purpose, reason) => { const name = names.find(hasI); return name ? { name, purpose, reason } : null }
  if (hasI('totem_of_undying') && (hp <= 8 || (hp <= 12 && hostileDist != null && hostileDist <= 10))) return { name: 'totem_of_undying', purpose: '保命', reason: '低血圖騰保命' }
  if (hasI('shield') && hostileDist != null && hostileDist <= 16) return { name: 'shield', purpose: '格擋', reason: '敵對接近戰鬥優先' }
  if (hasI('shield') && input.night) return { name: 'shield', purpose: '格擋', reason: '夜間防禦優先' }
  if (hp <= 12 || food <= 12) { const f = pick(OFFHAND_FOODS, '回血', '低血/低飽食副手食物'); if (f) return f }
  if ((input.dark || OFFHAND_MINING_SKILLS.includes(skill)) && hasI('torch')) return { name: 'torch', purpose: '照明', reason: input.dark ? '黑暗挖礦探索副手火把' : '挖礦探索副手火把' }
  if (OFFHAND_BUILD_SKILLS.includes(skill)) { const b = pick(OFFHAND_BLOCKS, '墊高封洞', '建造/脫困副手方塊'); if (b) return b }
  if (hasI('shield')) return { name: 'shield', purpose: '格擋', reason: '預設盾牌防禦' }
  if (hasI('torch')) return { name: 'torch', purpose: '照明', reason: '副手火把備用' }
  return pick(OFFHAND_FOODS, '回血', '副手食物備用') || pick(OFFHAND_BLOCKS, '墊高封洞', '副手方塊備用')
}
let offhandUse = { name: null, purpose: '空', reason: '尚無可用副手物品' }
let lastOffhandCheckAt = 0
function offhandState () {
  const off = bot.inventory && bot.inventory.slots[45]
  return { item: off ? off.name : null, count: off ? off.count : 0,
    purpose: off ? (offhandUse.name === off.name ? offhandUse.purpose : '備用') : '空',
    reason: off ? (offhandUse.name === off.name ? offhandUse.reason : '副手物品待情境判定') : '尚無可用副手物品',
    mainHand: bot.heldItem ? bot.heldItem.name : null }
}
async function ensureOffhand (reason = '情境檢查', force = false) {
  try {
    if (!started || !bot.entity || bot.health <= 0) return false
    bot.museOffhand = bot.duetOffhand = offhandState()
    const now = Date.now()
    const hostile = typeof nearestHostile === 'function' ? nearestHostile(24) : null
    const hostileDist = hostile ? bot.entity.position.distanceTo(hostile.position) : null
    if (!force && hostileDist > 8 && now - lastOffhandCheckAt < 4000) return false
    lastOffhandCheckAt = now
    if (globalThis.__offhandBusy) return false
    // 互斥安全:進食/舉盾/拉弓/攻擊/合成窗/挖掘中不切副手,避免打斷主手動作;下一輪再切
    if (handUseBusy) return false
    if (windowOpenNow() && !(await closeStaleWindow('ensureOffhand'))) return false
    const counts = {}; for (const i of inv()) counts[i.name] = (counts[i.name] || 0) + i.count; const _off0 = bot.inventory.slots[45]; if (_off0) counts[_off0.name] = (counts[_off0.name] || 0) + _off0.count // inv()不含副手,不加會決策翻覆
    const feet = bot.blockAt(bot.entity.position)
    const dark = sheltered || bot.entity.position.y < 62 || (feet && (feet.light ?? 15) <= 7)
    let night = false; try { night = nightRisk().surfaceSpawn || isNight() } catch {}
    const dec = offhandDecision({ counts, hp: bot.health, food: bot.food, hostileDist, skill: currentSkill, dark, night })
    if (!dec) { offhandUse = { name: null, purpose: '空', reason: '尚無可用副手物品' }; return false }
    const cur = bot.inventory.slots[45]
    if (cur && cur.name === dec.name) { offhandUse = dec; return false }
    const heldSlotIdx = 36 + (bot.quickBarSlot || 0); const it = inv().filter(i => i.name === dec.name).sort((a, b) => (a.slot === heldSlotIdx) - (b.slot === heldSlotIdx) || b.count - a.count)[0]; if (!it) return false // 來源避開主手槽,切副手不換主手
    globalThis.__offhandBusy = true
    try {
      const mainBefore = bot.heldItem ? bot.heldItem.name : null
      await bot.equip(it, 'off-hand')
      const after = bot.inventory.slots[45]
      if (after && after.name === dec.name) {
        offhandUse = dec; bot.museOffhand = bot.duetOffhand = offhandState()
        log('[副手]', dec.name, '用途=', dec.purpose, '原因=', dec.reason, '觸發=', reason, '主手保持=', bot.heldItem ? bot.heldItem.name : '空手', mainBefore === (bot.heldItem ? bot.heldItem.name : null) ? '' : '(主手被換,異常)')
        return true
      }
      log('[副手失敗]', dec.name, '裝備後副手=', after ? after.name : '空')
      return false
    } finally { globalThis.__offhandBusy = false }
  } catch (e) { log('[副手失敗]', e.message); return false }
}
async function consumeOffhandFood (name) {
  const beforeFood = bot.food; const beforeCount = count(name)
  try {
    bot.activateItem(true) // 副手進食,不換主手工具
    for (let i = 0; i < 25; i++) { await sleep(120); if (bot.food > beforeFood || count(name) < beforeCount) break }
  } finally { try { bot.deactivateItem() } catch {} }
  return bot.food > beforeFood || count(name) < beforeCount
}
setInterval(() => { if (reflexBusy || digInBusy || _execOwner) return; if (!inSingleSlot()) { if (!globalThis.__offhandQueued) { globalThis.__offhandQueued = true; globalThis.__museEnqueue('offhand', async () => { globalThis.__offhandQueued = false; return ensureOffhand('定期情境檢查') }).catch(() => { globalThis.__offhandQueued = false }) } return } ensureOffhand('定期情境檢查').catch(() => {}) }, 3000) // INTENT_V1副手走佇列 // ARBITER_V1
const REPLACEABLE = ['air', 'cave_air', 'water', 'short_grass', 'tall_grass', 'grass', 'fern', 'large_fern', 'snow', 'dead_bush', 'dandelion', 'poppy', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley', 'sunflower', 'lilac', 'rose_bush', 'peony', 'vine', 'seagrass']
function isReplaceable (b) { return !b || REPLACEABLE.includes(b.name) }
async function placeAt (target, blockName) {
  if (singleDriverBlock('place:' + blockName)) return false // INTENT_V1
  // 審計0625:遠距放置(58格外工作台)每參考面5s逾時x3連環耗20s;超過6格直接拒絕,呼叫端須先走到附近
  if (bot.entity && target.distanceTo(bot.entity.position) > 6) { log('[放置失敗] 目標太遠', blockName, 'at', target.toString(), '距', target.distanceTo(bot.entity.position).toFixed(1), posStr()); return false }
  const at = bot.blockAt(target)
  if (at && at.name === blockName) return true
  if (at && at.boundingBox === 'block') return false
  if (!isReplaceable(at)) return false
  // 審計2325:short_grass 等植物伺服器拒絕直接放置覆蓋,先清掉再放(庇護所連續放置失敗)
  if (at && !['air','cave_air','water','snow'].includes(at.name)) { try { await digBlock(at, []) } catch {} }
  memory.metrics.placeAttempts = (memory.metrics.placeAttempts || 0) + 1
  // 參考面優先序：下方、上方、側面；失敗換下一個參考面，不原地同招重試
  const refs = [[0,-1,0],[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]]
  // 審計1355:水中墊高目標格與身體重疊時伺服器必拒(still water),換參考面同樣被拒,
  // 05:54:57-05:55:11 同座標連試12次耗15秒 drowned 由17格逼近到2格打掉2.5血。水目標只試1面。
  const maxRefs = at && at.name === 'water' ? 1 : 3
  let tried = 0
  for (const [dx, dy, dz] of refs) {
    const ref = bot.blockAt(target.offset(dx, dy, dz))
    if (!ref || ref.boundingBox !== 'block') continue
    if (++tried > maxRefs) break
    const _offItem = bot.inventory.slots[45]
    const useOffhand = !!(_offItem && _offItem.name === blockName && bot.heldItem?.name !== blockName && (blockName === 'torch' || OFFHAND_BLOCKS.includes(blockName)))
    if (!useOffhand) {
      await equipBest([blockName])
      if (!bot.heldItem || bot.heldItem.name !== blockName) { await sleep(300); await equipBest([blockName]) }
      if (!bot.heldItem || bot.heldItem.name !== blockName) { log('[放置失敗] 未手持', blockName); return false }
    }
    // 看向參考面的面中心（不是目標方塊中心），放置判定更準
    const faceCenter = target.offset(0.5 - dx * 0.5, 0.5 - dy * 0.5, 0.5 - dz * 0.5)
    busyLooking = true
    try { await bot.lookAt(faceCenter) } catch {} finally { busyLooking = false }
    // 審計0555:潛行放置,參考面為工作台/熔爐/箱子/門時不觸發開啟視窗/開門
    const _wasSneak = !!(bot.controlState && bot.controlState.sneak)
    try { bot.setControlState('sneak', true) } catch {}
    try {
      await withTimeout(useOffhand && bot._placeBlockWithOptions ? bot._placeBlockWithOptions(ref, new Vec3(-dx, -dy, -dz), { offhand: true, swingArm: 'left' }) : bot.placeBlock(ref, new Vec3(-dx, -dy, -dz)), 6000, `放置 ${blockName}`)
    } catch (e) { log('[放置失敗]', blockName, 'at', target.toString(), 'ref', dx, dy, dz, e.message); continue } finally { try { bot.setControlState('sneak', _wasSneak) } catch {} }
    // 放置後驗證：輪詢等伺服器確認，不立刻判失敗
    for (let i = 0; i < 6; i++) {
      const placedBlock = bot.blockAt(target)
      // 火把等 boundingBox 非 block，須以名稱驗證（wall_torch 亦算 torch 成功）
      if (placedBlock && (placedBlock.name === blockName || (blockName === 'torch' && placedBlock.name === 'wall_torch') || placedBlock.boundingBox === 'block')) { memory.metrics.placeSuccess = (memory.metrics.placeSuccess || 0) + 1; if (useOffhand) log('[副手放置]', blockName, 'at', target.toString(), '主手保持=', bot.heldItem ? bot.heldItem.name : '空手'); return true }
      await sleep(120)
    }
    log('[放置驗證失敗]', blockName, 'at', target.toString(), '換參考面')
  }
  if (!tried) log('[放置失敗] 無參考面', target.toString())
  return false
}

async function equipBest (names) {
  if (handUseBusy && handUseBusy !== 'dig') { log('[互斥] 切物品延後,主手使用中=', handUseBusy); return null } // 進食/拉弓/舉盾/合成窗不切手
  if (windowOpenNow() && !(await closeStaleWindow('equipBest'))) { log('[互斥] 視窗開啟不切主手'); return null }
  for (const n of names) {
    const it = item(n)
    if (it) {
      const moving = !!(bot.pathfinder && bot.pathfinder.isMoving())
      try { await withTimeout(bot.equip(it, 'hand'), 5000, 'equip ' + n) } catch (e) { log('[裝備逾時/失敗]', n, e.message) } // audit1825:equip無逾時疑似坑壁digBlock卡死12分鐘零log
      if (moving) log('[並行切物品] 移動中切換', n, posStr()) // 不停 pathfinder/方向鍵
      return n
    }
  }
  return null
}

function exposed (p) {
  return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
    .some(([x, y, z]) => { const b = bot.blockAt(p.offset(x, y, z)); return b && (b.name === 'air' || b.name === 'cave_air') })
}

function findBlocks (names, maxDistance = 64, n = 24, needExposed = false) {
  const ids = names.map(name => bot.registry.blocksByName[name]?.id).filter(x => x !== undefined)
  if (!ids.length) return []
  let pts = bot.findBlocks({ matching: ids, maxDistance, count: n })
  if (needExposed) pts = pts.filter(exposed)
  const p = bot.entity.position
  return pts.sort((a, b) => a.distanceTo(p) - b.distanceTo(p))
}


// TOOL_SELECT_V1: 方塊->工具判斷(registry material/harvestTools),最低足夠階級保耐久,無收穫工具不挖礦石白費
// 實證2026-12-15 17:15台北:木鎬挖斷後coal_ore手持dirt挖15s連3次零掉落(coal數不變),舊equipForBlock無requireHarvest
function toolSelectDecision (blockName, material, harvestTools, invItems) {
  const mat = String(material || '')
  let category = null
  if (/leaves|wool|cobweb|vine/.test(mat) || /_leaves$|cobweb|_wool$/.test(blockName)) category = 'shears'
  else if (mat.includes('mineable/pickaxe') || mat.includes('incorrect_for_wooden_tool')) category = 'pickaxe'
  else if (mat.includes('mineable/axe')) category = 'axe'
  else if (mat.includes('mineable/shovel')) category = 'shovel'
  else if (mat.includes('mineable/hoe')) category = 'hoe'
  const tier = n => n.startsWith('wooden_') ? 0 : n.startsWith('stone_') ? 1 : n.startsWith('iron_') ? 2 : n.startsWith('diamond_') ? 3 : n.startsWith('netherite_') ? 4 : n === 'shears' ? 0 : 9 // golden=9最後用,快但耐久低
  const pickLowest = cands => cands.slice().sort((a, b) => (tier(a.name) - tier(b.name)) || (((b.durabilityLeft ?? 99) > 2 ? 1 : 0) - ((a.durabilityLeft ?? 99) > 2 ? 1 : 0)))[0]
  if (harvestTools && harvestTools.length) {
    const cands = invItems.filter(i => harvestTools.includes(i.name))
    if (!cands.length) return { ok: false, tool: null, category: category || 'pickaxe', reason: 'no-harvest-tool' }
    const healthy = cands.filter(i => (i.durabilityLeft ?? 99) > 2)
    return { ok: true, tool: pickLowest(healthy.length ? healthy : cands).name, category: category || 'pickaxe', reason: 'harvest-tool' }
  }
  if (!category) return { ok: true, tool: null, category: null, reason: 'hand-ok' }
  let cands = category === 'shears'
    ? invItems.filter(i => i.name === 'shears' || i.name.endsWith('_sword') || i.name.endsWith('_hoe'))
    : invItems.filter(i => i.name.endsWith('_' + category))
  if (category === 'shears') cands.sort((a, b) => (a.name === 'shears' ? 0 : 1) - (b.name === 'shears' ? 0 : 1))
  if (!cands.length) return { ok: true, tool: null, category, reason: 'hand-ok-no-' + category }
  const healthy = cands.filter(i => (i.durabilityLeft ?? 99) > 2)
  return { ok: true, tool: (category === 'shears' ? (healthy.length ? healthy : cands)[0] : pickLowest(healthy.length ? healthy : cands)).name, category, reason: 'category-tool' }
}
async function equipToolForBlock (block, opts = {}) {
  try {
    const def = bot.registry.blocksByName[block.name]
    const harvestTools = def && def.harvestTools ? Object.keys(def.harvestTools).map(id => bot.registry.items[id]?.name).filter(Boolean) : null
    const invItems = inv().map(i => ({ name: i.name, durabilityLeft: i.maxDurability ? i.maxDurability - (i.durabilityUsed || 0) : 99 }))
    const dec = toolSelectDecision(block.name, def?.material, harvestTools, invItems)
    if (!dec.ok) {
      const valuable = /_ore$|ancient_debris|obsidian|spawner/.test(block.name)
      memory.metrics.wrongToolSkips = (memory.metrics.wrongToolSkips || 0) + 1
      if (valuable && !opts.keepJump) { log('[工具不足跳過]', block.name, '需要', dec.category, '收穫工具,背包無,挖了也無掉落不白費時間'); return dec }
      log('[工具不足徒手挖]', block.name, '無', dec.category, '脫困優先徒手挖(無掉落)')
      return { ...dec, ok: true, tool: null }
    }
    if (dec.tool && bot.heldItem?.name !== dec.tool) {
      await equipBest([dec.tool])
      log('[工具選擇]', block.name, '->', bot.heldItem?.name || '空手', dec.category || '')
    }
    return dec
  } catch (e) { return { ok: true, tool: null, category: null, reason: 'error:' + e.message } }
}

// 挖掘連續性（2026-12-13 使用者反映「沒挖完重複挖」）：
// 根因：mineflayer bot.dig 在本地計時到就把方塊設成 air 並 resolve，伺服器若因距離>4.5/視線被擋/臉朝向不對拒絕，
// 方塊會被伺服器還原，舊 digBlock 卻回報成功，呼叫端立刻重選同一方塊再挖，畫面 crack 反覆重來。
// 修復：同一目標去重、不同目標串行不互相 abort、挖前驗證距離與準星視線、停穩再挖、
// 挖後等伺服器同步確認方塊真的消失才算成功，被打斷/被還原就在原地續挖同一目標（上限3次）。
let digChain = Promise.resolve()
let activeDigKey = null
let activeDigPromise = null
let digInnerActive = false // audit1825:digBlockInner內gotoNear->挖路->digBlock排進digChain等自己=死鎖12分鐘
function digBlock (block, toolNames = [], opts = {}) {
  if (singleDriverBlock('dig')) return false // INTENT_V1
  if (!block || block.name === 'air') return Promise.resolve(false)
  const key = block.position.toString()
  // audit2055 P0死亡#81:digBlockInner內gotoNear成功->goto順路採集挖同一oak_log(17,76,849),
  // 同key去重回傳activeDigPromise等自己=死鎖11分鐘整天乾等,夜間苦力怕炸死;重入檢查必須在去重之前
  if (digInnerActive) { log('[挖掘重入拒絕]', key, '進行中=', activeDigKey, '避免digChain自等死鎖'); return Promise.resolve(false) }
  if (activeDigKey === key && activeDigPromise) { log('[挖掘去重] 同一目標已在挖，不重複下令', key); return activeDigPromise }
  const run = async () => { digInnerActive = true; try { return await digBlockInner(block, toolNames, opts) } finally { digInnerActive = false } }
  const p = digChain.then(run, run)
  digChain = p.catch(() => {})
  activeDigKey = key; activeDigPromise = p
  p.finally(() => { if (activeDigPromise === p) { activeDigKey = null; activeDigPromise = null } }).catch(() => {})
  return p
}

// WATER_DIG_LOCK_V1 (2026-12-15 使用者:水中浮沉變化同時挖掘方塊要注意是否持續在目標上)
// 根因:mineflayer bot.dig 只在開始時 lookAt 一次,之後計時等待;浮沉讓眼高上下變化、
// yaw/pitch 固定,準星漂離目標方塊,伺服器還原/Block not in view,挖掘進度歸零重來。
// 修復:挖掘全程每100ms鎖定目標(準星raycast驗證+漂移重瞄成功瞄準點),浮沉補償
// (眼沉水/下沉按跳上浮,快速上升且眼出水放跳減小浮沉幅度),進度追蹤,中斷同目標續挖。
function waterDigLockDecision (i = {}) { // 純函式供模擬測試
  const onTarget = !!i.cursorOnTarget
  const drift = Math.abs(i.angularDrift ?? 0)
  const reaim = !onTarget || drift > 0.03
  let jump = null
  if (i.inWater) {
    if (i.eyeInWater || (i.vy ?? 0) < -0.02) jump = true // 眼沉水或下沉:上浮
    else if ((i.vy ?? 0) > 0.12) jump = false // 快速上升且眼出水:放跳減浮沉幅度
    else jump = true // 浮面維持
  }
  const progress = i.digMs > 0 ? Math.min(1, Math.max(0, (i.elapsedMs ?? 0) / i.digMs)) : 0
  return { reaim, jump, onTarget, progress }
}

// AIM_CLEAR_V1 (2026-12-15 使用者:準星被擋要瞄準好不然先挖掉)
// 根因:舊版只試4個瞄準點且逐一轉頭驗證,清障判準用腳到擋路格角點距離<=4.4,
// 高處樹葉(y+4)腳距>4.4被排除,birch/oak_log被leaves擋連3次未對準直接失敗;
// 且只看最後一個瞄準點的準星,擋路類型限葉/軟方塊/礦前石。
// 修復:raycast模擬27點瞄準格先找看得到目標的瞄準點(不轉頭試錯),找不到就依
// 眼睛到擋路格中心距離(挖掘reach 4.5)選擋最多瞄準點的擋路格先挖掉,適用所有目標;
// 貴重/功能方塊(箱/床/工作站/TNT/基岩/流體)不挖,改換站位;腳下支撐格不挖。
function aimGridOffsets () {
  const pts = []
  for (const y of [0.85, 0.5, 0.15]) for (const x of [0.5, 0.15, 0.85]) for (const z of [0.5, 0.15, 0.85]) pts.push([x, y, z])
  return pts
}
function aimClearDecision (i = {}) { // 純函式供模擬測試
  const hits = i.hits || []; const maxClears = i.maxClears ?? 6; const clears = i.clears ?? 0
  const targetEyeDist = i.targetEyeDist ?? 99
  const never = /^(bedrock|water|lava|tnt|spawner|chest|trapped_chest|ender_chest|barrel|furnace|blast_furnace|smoker|crafting_table|enchanting_table|anvil|chipped_anvil|damaged_anvil|brewing_stand|beacon|respawn_anchor|.*_shulker_box|.*_bed)$/
  const soft = h => /_leaves$/.test(h.name) || ['grass_block', 'dirt', 'coarse_dirt', 'rooted_dirt', 'sand', 'red_sand', 'gravel', 'clay', 'snow_block', 'moss_block', 'mud', 'cobweb', 'vine'].includes(h.name)
  const cand = hits.filter(h => h && !h.isTarget && !h.underFeet && !h.failed && !never.test(h.name) && h.eyeDist <= 4.5 && h.eyeDist < targetEyeDist)
  if (!cand.length) return { action: hits.some(h => h && !h.isTarget && !h.underFeet && !never.test(h.name) && h.eyeDist > 4.5 && h.eyeDist < targetEyeDist) ? 'moveCloser' : 'reposition' }
  if (clears >= maxClears) return { action: 'reposition', reason: 'clear-cap' }
  cand.sort((a, b) => (soft(b) - soft(a)) || ((b.blocks || 0) - (a.blocks || 0)) || (a.eyeDist - b.eyeDist))
  return { action: 'clear', hit: cand[0] }
}

async function digBlockInner (block, toolNames = [], opts = {}) {
  digBlockInner._clears = 0; digBlockInner._clearFailed = new Set() // AIM_CLEAR_V1
  let targetPos = block.position.clone()
  const maxAttempts = opts.keepJump ? 6 : 3 // WATER_DIG_LOCK_V1:水中浮沉中斷同目標續挖次數放寬(氧氣中止仍保命)
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let fresh = bot.blockAt(targetPos)
    if (!fresh || fresh.name === 'air' || fresh.name === 'cave_air') return true
    const eye = bot.entity.position.offset(0, 1.62, 0)
    if (eye.distanceTo(targetPos.offset(0.5, 0.5, 0.5)) > 4.4) {
      if (!await gotoNear(targetPos, 2, 20000, toolNames)) return false
      if (bot.entity.position.offset(0, 1.62, 0).distanceTo(targetPos.offset(0.5, 0.5, 0.5)) > 4.4) { log('[挖掘太遠] goto後仍距', bot.entity.position.distanceTo(targetPos).toFixed(1), fresh.name, targetPos.toString(), '換目標不空瞄'); return false } // 審計2155:16格外對 oak_log 連瞄15次
      fresh = bot.blockAt(targetPos)
      if (!fresh || fresh.name === 'air' || fresh.name === 'cave_air') return true
    }
    // 審計2255:short_grass等非實心植物raycast穿透到下方dirt,準星永遠不等於目標,collectSeeds同一株連失敗15s/次。非實心直接看著挖,不做準星驗證/清障
    if (fresh.boundingBox !== 'block') {
      try { await equipToolForBlock(fresh, opts); busyLooking = true; await bot.lookAt(targetPos.offset(0.5, 0.4, 0.5)); await withTimeout(bot.dig(fresh), 8000, '挖植物') } catch (e) { log('[挖掘植物失敗]', fresh.name, targetPos.toString(), e.message); return false } finally { busyLooking = false }
      await sleep(300)
      const afterP = bot.blockAt(targetPos)
      if (!afterP || afterP.name === 'air' || afterP.name === 'cave_air') { log('[挖掘]', fresh.name, 'at', targetPos.toString()); return true }
      return false
    }
    const _toolDec = await equipToolForBlock(fresh, opts) // TOOL_SELECT_V1
    if (!_toolDec.ok) return false
    if (!_toolDec.tool && toolNames.length && !(bot.heldItem && toolNames.includes(bot.heldItem.name))) await equipBest(toolNames)
    // 停穩再挖：移動/跳躍中挖掘進度與伺服器不一致，會被還原重挖
    try { bot.pathfinder.setGoal(null) } catch {}
    for (const c of ['forward', 'back', 'left', 'right', 'jump', 'sprint']) { if (opts.keepJump && c === 'jump') continue; try { bot.setControlState(c, false) } catch {} }
    if (opts.keepJump) { try { bot.setControlState('jump', true) } catch {} } // 審計0525:水中挖階梯保持浮面,頭沉水挖掘再慢5倍
    for (let i = 0; i < 16 && bot.entity && !bot.entity.onGround && Math.abs(bot.entity.velocity.y) > 0.08; i++) await sleep(50)
    // 準星視線驗證：自算 raycast（眼睛1.62；bot.blockAtCursor 用身高1.8，狹窄豎井會系統性偏高誤判）
    const cursorBlock = () => {
      try {
        const eyePos = bot.entity.position.offset(0, 1.62, 0)
        const dir = new Vec3(-Math.sin(bot.entity.yaw) * Math.cos(bot.entity.pitch), Math.sin(bot.entity.pitch), -Math.cos(bot.entity.yaw) * Math.cos(bot.entity.pitch))
        return bot.world.raycast(eyePos, dir.normalize(), 5)
      } catch { return null }
    }
    // AIM_CLEAR_V1:raycast模擬27點瞄準格,先找看得到目標的瞄準點再轉頭(瞄準好),
    // 全部被擋就選擋最多瞄準點的擋路格先挖掉(先挖掉),眼距判準修正高處樹葉清不到
    const eyePos = bot.entity.position.offset(0, 1.62, 0)
    const simHit = aim => { try { const dir = aim.clone().subtract(eyePos); return bot.world.raycast(eyePos, dir.normalize(), 5) } catch { return null } }
    let cursor = null
    let lockedAim = targetPos.offset(0.5, 0.5, 0.5) // WATER_DIG_LOCK_V1:鎖定成功瞄準點,浮沉時持續重瞄此點
    let simAim = null
    const occluders = new Map()
    for (const [ox, oy, oz] of aimGridOffsets()) {
      const aim = targetPos.offset(ox, oy, oz)
      const hit = simHit(aim)
      if (hit && hit.position.equals(targetPos)) { simAim = aim; break }
      if (hit) { const k = hit.position.toString(); const e = occluders.get(k) || { block: hit, blocks: 0 }; e.blocks++; occluders.set(k, e) }
    }
    if (simAim) {
      lockedAim = simAim
      await lookAtSmooth(lockedAim)
      cursor = cursorBlock()
      if (!cursor || !cursor.position.equals(targetPos)) { // 平滑轉頭未到位時強制精確 lookAt 再驗一次
        busyLooking = true
        try { await bot.lookAt(lockedAim) } catch {}
        busyLooking = false
        await sleep(80)
        cursor = cursorBlock()
      }
      if (cursor && cursor.position.equals(targetPos) && !(lockedAim.x % 1 === 0.5 && lockedAim.z % 1 === 0.5)) log('[挖掘瞄準]', fresh.name, targetPos.toString(), '換瞄準點避開遮擋 aim=', lockedAim.toString())
    } else {
      const targetEyeDist = eyePos.distanceTo(targetPos.offset(0.5, 0.5, 0.5))
      const hits = [...occluders.values()].map(({ block: b, blocks }) => ({
        name: b.name, pos: b.position, block: b, blocks,
        eyeDist: eyePos.distanceTo(b.position.offset(0.5, 0.5, 0.5)),
        underFeet: b.position.x === Math.floor(bot.entity.position.x) && b.position.z === Math.floor(bot.entity.position.z) && b.position.y === Math.floor(bot.entity.position.y) - 1,
        failed: digBlockInner._clearFailed.has(b.position.toString())
      }))
      const dec = aimClearDecision({ hits, clears: digBlockInner._clears || 0, targetEyeDist })
      if (dec.action === 'clear') {
        const occ = dec.hit.block
        digBlockInner._clears = (digBlockInner._clears || 0) + 1
        log('[挖掘清障]', fresh.name, targetPos.toString(), '先挖擋路', occ.name, occ.position.toString(), `擋${dec.hit.blocks}瞄準點 眼距${dec.hit.eyeDist.toFixed(1)} 第${digBlockInner._clears}次`)
        let occAim = occ.position.offset(0.5, 0.5, 0.5) // 清障本身也先模擬找看得到的瞄準點,不對中心空瞄
        for (const [ox, oy, oz] of aimGridOffsets()) { const a = occ.position.offset(ox, oy, oz); const h = simHit(a); if (h && h.position.equals(occ.position)) { occAim = a; break } }
        let cleared = false
        try {
          const td = await equipToolForBlock(occ, opts)
          if (!td.ok) throw new Error('無收穫工具不挖擋路貴重方塊')
          busyLooking = true; await bot.lookAt(occAim); await withTimeout(bot.dig(occ, true, 'raycast'), 8000, '清障'); cleared = true
        } catch (e) { log('[挖掘清障失敗]', e.message, occ.name, occ.position.toString(), '標記此格,換其他擋路格/站位'); digBlockInner._clearFailed.add(occ.position.toString()) } finally { busyLooking = false }
        await sleep(400)
        const afterOcc = bot.blockAt(occ.position)
        if (cleared && afterOcc && afterOcc.name !== 'air' && afterOcc.name !== 'cave_air' && afterOcc.name !== 'water') { log('[挖掘清障未消失]', occ.name, occ.position.toString(), '伺服器仍為', afterOcc.name, '標記換站位'); digBlockInner._clearFailed.add(occ.position.toString()) }
        attempt--; continue // 清完(或標記失敗格)重新模擬瞄準,不消耗挖掘attempt
      }
      if (dec.action === 'moveCloser' && attempt < maxAttempts) { log('[挖掘清障太遠]', fresh.name, targetPos.toString(), '擋路物超出挖掘距離,先靠近再清'); await gotoNear(targetPos, 1, 10000, toolNames); continue }
      cursor = hits.slice().sort((a, b) => (b.blocks || 0) - (a.blocks || 0))[0]?.block || null
    }
    // 審計2125:準星落在相鄰同類方塊(樹幹/石牆y+1,13:21 birch_log連18次、13:28 stone)就改挖準星那格,不空轉失敗
    if (cursor && !cursor.position.equals(targetPos) && cursor.name === fresh.name && cursor.position.distanceTo(targetPos) <= 1.01) {
      log('[挖掘改目標]', fresh.name, targetPos.toString(), '→準星同類', cursor.position.toString())
      targetPos = cursor.position.clone()
      continue
    }
    if (!cursor || !cursor.position.equals(targetPos)) {
      log('[挖掘視線未對準]', fresh.name, 'at', targetPos.toString(), '準星=', cursor ? `${cursor.name} ${cursor.position}` : '無', `第${attempt}次`)
      if (attempt < maxAttempts) { await gotoNear(targetPos, 1, 10000, toolNames); continue }
      return false
    }
    busyLooking = true
    handUseBusy = 'dig'
    // 直播 crack 貼面：status 暴露挖掘目標與進度（viewer statusData 讀 bot.museDigging）
    let digMs = 1500
    try { digMs = Math.max(200, bot.digTime(fresh)) } catch {}
    bot.museDigging = bot.duetDigging = { x: fresh.position.x, y: fresh.position.y, z: fresh.position.z, name: fresh.name, startedAt: Date.now(), durationMs: digMs }
    let hostileAbort = false // audit1455
    let oxygenAbort = false // audit1525死亡#71:水中挖掘氧氣<=6中止,不續挖到溺死
    if (opts.keepJump && digMs > 6000) { const _h0 = typeof nearestHostile === 'function' ? nearestHostile(8) : null; if (_h0) { log('[挖掘中止] 水中慢挖預估', Math.round(digMs / 1000), 's>6s且敵對', _h0.name, bot.entity.position.distanceTo(_h0.position).toFixed(1), '格<=8,不續挖改游泳/封隔', fresh.name); busyLooking = false; bot.museDigging = bot.duetDigging = null; if (handUseBusy === 'dig') handUseBusy = ''; return false } }
    // WATER_DIG_LOCK_V1:挖掘全程鎖定目標,浮沉不漂移
    const digStartedAt = Date.now()
    let digLockCorrections = 0; let digLockDrifts = 0; let digLockLastLog = 0
    const digLock = (opts.keepJump || physicallyInWater()) ? setInterval(() => {
      try {
        if (!bot.entity || bot.health <= 0) return
        const cur = cursorBlock()
        const onTarget = !!(cur && cur.position.equals(targetPos))
        const want = yawPitchTo(lockedAim)
        const drift = Math.hypot(wrapAngle(want.yaw - bot.entity.yaw), want.pitch - bot.entity.pitch)
        const dec = waterDigLockDecision({ cursorOnTarget: onTarget, angularDrift: drift, inWater: physicallyInWater(), eyeInWater: eyeInWater(), vy: bot.entity.velocity?.y ?? 0, elapsedMs: Date.now() - digStartedAt, digMs })
        if (dec.jump !== null) { try { bot.setControlState('jump', dec.jump) } catch {} } // 浮沉補償
        if (bot.museDigging) bot.museDigging.progress = dec.progress
        if (dec.reaim) {
          if (!onTarget) digLockDrifts++
          digLockCorrections++
          busyLooking = true
          Promise.resolve(bot.look(want.yaw, want.pitch, false)).catch(() => {}).finally(() => { busyLooking = false }) // 精確角度重瞄,不用force lookAt(同步卡死守衛)
          if (Date.now() - digLockLastLog > 2000) { digLockLastLog = Date.now(); log('[水中挖掘鎖定]', fresh.name, '浮沉漂移重瞄 準星=', cur ? `${cur.name} ${cur.position}` : '無', 'drift=', drift.toFixed(3), '進度=', Math.round(dec.progress * 100) + '%', '修正=', digLockCorrections, '漂移=', digLockDrifts) }
        }
      } catch {}
    }, 100) : null
    const clearDigTimers = () => { clearInterval(digVigilance); if (digLock) clearInterval(digLock) }
    const digVigilance = setInterval(() => { // PARALLEL:挖掘+警戒並行,不等挖完才發現怪
      if (opts.keepJump && !digLock) { try { bot.setControlState('jump', true) } catch {} } // 有鎖定迴圈時跳躍由浮沉補償控制,不每500ms強制按跳加大浮沉
      if (opts.keepJump && !oxygenAbort && eyeInWater() && (bot.oxygenLevel ?? 20) <= 6) { oxygenAbort = true; log('[挖掘警戒] 水中挖掘氧氣<=6 oxygen=', bot.oxygenLevel, '中止挖掘改上浮/橫游', fresh.name); try { bot.stopDigging() } catch {} }
      try {
        const h = typeof nearestHostile === 'function' ? nearestHostile(8) : null
        const waterEscapeDig = opts.keepJump && !(h && bot.entity.position.distanceTo(h.position) < 2.5 && Math.abs(h.position.y - bot.entity.position.y) < 1.5) // 審計0525:岸上spider距4格反覆停挖,bot困水坑hp4.5;水中自救挖掘優先,貼身同高才停
        if (opts.keepJump && digMs > 6000 && h && bot.entity.position.distanceTo(h.position) <= 8) { hostileAbort = true; log('[挖掘警戒] 水中慢挖', Math.round(digMs / 1000), 's敵對', h.name, bot.entity.position.distanceTo(h.position).toFixed(1), '格<=8,中止不續挖'); try { bot.stopDigging() } catch {} } // audit1455死亡#43:drowned 2.1格仍續挖同一stone 3次
        // 審計0625:封閉洞內 drowned 隔牆3.1格,警戒每500ms停挖連環中止同一方塊,夜挖近乎停滯。
        // 隔牆看不見且非貼身(>=2.5)不中止挖掘;看得見或貼身才停挖交反射
        const _hDist = h ? bot.entity.position.distanceTo(h.position) : 99
        let _hVisible = true; try { _hVisible = h ? bot.canSeeEntity(h) : false } catch {}
        // 審計0825:封閉洞內骷髏6.4格(canSeeEntity誤判/洞穴下方)每500ms停挖,同一granite連環中止整夜零進度;封閉且非貼身不中止
        const _enclosedDig = _hDist >= 2.5 && ((opts.enclosedEscape) || (!_hVisible && typeof isEnclosedNow === 'function' && isEnclosedNow())) // audit0855封閉內朝遠離敵方挖出不中止;audit0925半開口後isEnclosedNow=false豁免失效,天亮脫困被骷髏7.5格警戒中止21次耗時105s;enclosedEscape呼叫端已遠離敵方排序,半開口仍豁免(貼身<2.5仍停)
        if (h && !globalThis.__inCombatReflex && !waterEscapeDig && !_enclosedDig && (_hVisible || _hDist < 2.5)) { log('[挖掘警戒] 敵對接近', h.name, _hDist.toFixed(1), '停挖交反射'); try { bot.stopDigging() } catch {} }
      } catch {}
    }, 500)
    // 審計0525 P0:舊逾時 min(30000,...) 封頂30s,水中無鎬挖石digTime37-50s每格被中止進度歸零卡死>5分鐘。
    // 逾時依 bot.digTime(硬度/工具/頭沉水/離地倍率)估算,不封短頂;逾時先不中止進行中的dig,續等同一挖掘完成。
    const digTimeoutMs = Math.min(300000, Math.max(8000, digMs * 1.6 + 4000))
    if (digMs > 8000) log('[挖掘估時]', fresh.name, 'digMs=', Math.round(digMs), 'timeoutMs=', Math.round(digTimeoutMs), 'held=', bot.heldItem?.name || '空手', 'eyeWater=', eyeInWater(), 'onGround=', bot.entity.onGround)
    if (opts.keepJump && digMs > 60000) { log('[挖掘中止] 水中自救挖掘預估', Math.round(digMs / 1000), 's>60s,換策略不卡死', fresh.name); clearDigTimers(); busyLooking = false; bot.museDigging = bot.duetDigging = null; if (handUseBusy === 'dig') handUseBusy = ''; return false } // NO_BLOCK_V2: leaked vigilance interval + handUseBusy blocked all later digging/craft/eat // audit1155
    const digPromise = bot.dig(fresh, true, 'raycast')
    try {
      try {
        await withTimeout(digPromise, digTimeoutMs, `挖掘 ${fresh.name}`)
      } catch (e0) {
        if (!/逾時/.test(e0.message)) throw e0
        log('[挖掘逾時續等]', fresh.name, 'at', targetPos.toString(), '不中止進行中挖掘,續等同一目標完成')
        await withTimeout(digPromise, Math.max(30000, digMs), `挖掘續等 ${fresh.name}`)
      }
    } catch (e) {
      if (hostileAbort || oxygenAbort || bot.health <= 0) { log('[挖掘中止] 敵對/低氧/死亡中止不續挖同一目標', fresh.name, 'hp=', bot.health); clearDigTimers(); if (handUseBusy === 'dig') handUseBusy = ''; busyLooking = false; bot.museDigging = bot.duetDigging = null; return false } // audit1455
      log('[挖掘中斷]', fresh.name, 'at', targetPos.toString(), e.message, `第${attempt}次進度約${Math.round(Math.min(1,(Date.now()-digStartedAt)/digMs)*100)}%鎖定修正${digLockCorrections}次，續挖同一目標`)
      try { bot.stopDigging() } catch {}
      clearDigTimers(); if (handUseBusy === 'dig') handUseBusy = ''
      busyLooking = false; bot.museDigging = bot.duetDigging = null
      // 審計0155:Block not in view 原地 250ms 連重試3次同秒全敗(17:56 oak_log);換站位貼近再續挖
      if (/not in view/i.test(e.message) && attempt < maxAttempts) await gotoNear(targetPos, 1, 8000, toolNames)
      await sleep(400)
      continue
    }
    clearDigTimers(); if (handUseBusy === 'dig') handUseBusy = ''
    busyLooking = false; bot.museDigging = bot.duetDigging = null
    // 等伺服器同步：方塊真的消失才算挖完；被還原就原地續挖，不回報假成功
    await sleep(400)
    const after = bot.blockAt(targetPos)
    if (!after || after.name === 'air' || after.name === 'cave_air' || after.name === 'water') {
      log('[挖掘]', fresh.name, 'at', targetPos.toString(), attempt > 1 ? `(續挖第${attempt}次完成)` : '', digLockCorrections ? `水中鎖定修正${digLockCorrections}次漂移${digLockDrifts}次` : '')
      return true
    }
    memory.metrics.digRestored = (memory.metrics.digRestored || 0) + 1
    log('[挖掘被還原]', fresh.name, 'at', targetPos.toString(), '伺服器仍為', after.name, `第${attempt}次，續挖同一目標`)
    await sleep(250)
  }
  log('[挖掘失敗]', block.name, 'at', targetPos.toString(), `續挖${maxAttempts}次仍未消失，換目標`)
  return false
}

async function collectDrops (radius = 14) {
  for (let i = 0; i < 6; i++) {
    const drops = Object.values(bot.entities)
      .filter(e => e.name === 'item' && e.position && bot.entity.position.distanceTo(e.position) < radius)
      .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))
    if (!drops.length) return true
    if (isEnclosedNow() && bot.entity.position.distanceTo(drops[0].position) > 2.5) { log('[撿拾延後] 封閉庇護內掉落物在牆外', bot.entity.position.distanceTo(drops[0].position).toFixed(1), '格,政策延後不對牆goto/挖路'); globalThis.__policyCancel = true; return false } // audit1925:夜間坑內對牆外掉落連環goto 26-61s反射中斷輪轉
    const d = drops[0]
    const dist = bot.entity.position.distanceTo(d.position)
    if (dist > 1.6 && dist < 8 && Math.abs(d.position.y - bot.entity.position.y) < 3) {
      await lookAtSmooth(d.position.offset(0, 0.3, 0))
      bot.setControlState('forward', true)
      bot.setControlState('jump', true)
      await sleep(Math.min(2500, dist * 450))
      bot.setControlState('forward', false)
      bot.setControlState('jump', false)
    } else if (dist >= 8) {
      await goto(new goals.GoalNear(d.position.x, d.position.y, d.position.z, 1), 15000, '撿拾掉落物')
    }
    await sleep(120)
  }
}



// ===== OPPORTUNISTIC_COLLECT_V1 (2026-12-15 使用者:遇到礦物該挖就順便挖,類似道理運用在很多事) =====
// 機會型順路採集:移動到達/等待間隙掃描附近,agent 依價值-繞路成本-風險判斷,順路成本低就順手做,
// 不偏離主目標太遠(單次時間/距離預算),貴重礦脈跟挖相鄰同礦,地點寫入 memory.places 供之後回來。
// 涵蓋:煤/鐵/銅/金/紅石/青金石/鑽石/綠寶石/石英/遠古殘骸、原木、成熟作物、漿果、甘蔗、
// 西瓜/南瓜、乾草捆、掉落物、近身動物(有武器且食物不足)、村莊地標(床/箱/工作站記錄+乾草作物採收)、
// 石頭/沙/黏土(庫存低時)。工具階級由 TOOL_SELECT_V1 判斷,無收穫工具的礦只記錄不白挖。
const OPP_ORES = { coal_ore: 50, deepslate_coal_ore: 50, iron_ore: 70, deepslate_iron_ore: 70, copper_ore: 35, deepslate_copper_ore: 35,
  gold_ore: 85, deepslate_gold_ore: 85, redstone_ore: 80, deepslate_redstone_ore: 80, lapis_ore: 75, deepslate_lapis_ore: 75,
  diamond_ore: 100, deepslate_diamond_ore: 100, emerald_ore: 95, deepslate_emerald_ore: 95,
  nether_gold_ore: 70, nether_quartz_ore: 65, ancient_debris: 100 }
const OPP_CROPS = { wheat: 7, carrots: 7, potatoes: 7, beetroots: 3, cocoa: 2, nether_wart: 3 }
// SALVAGE_V2 (2026-12-15 使用者:路上有什麼都可以物盡其用):工作台/熔爐/箱子/床/火把/工作站/
// 廢棄結構物資不再只記錄,agent 依身上庫存、是否自家基地、內容物、晝夜判斷回收/使用/記錄。
const OPP_BEDS = ['white_bed','orange_bed','magenta_bed','light_blue_bed','yellow_bed','lime_bed','pink_bed','gray_bed','light_gray_bed','cyan_bed','purple_bed','blue_bed','brown_bed','green_bed','red_bed','black_bed']
const OPP_SALVAGE = { crafting_table: 55, furnace: 60, blast_furnace: 85, smoker: 80, chest: 65, barrel: 60,
  torch: 30, wall_torch: 30, soul_torch: 38, soul_wall_torch: 38, lantern: 55, soul_lantern: 62,
  anvil: 90, chipped_anvil: 75, damaged_anvil: 60, enchanting_table: 95, brewing_stand: 80, cauldron: 55,
  hopper: 85, dispenser: 60, dropper: 55, piston: 60, sticky_piston: 70, observer: 75, bookshelf: 65,
  grindstone: 55, smithing_table: 70, stonecutter: 60, cartography_table: 50, fletching_table: 50,
  loom: 50, lectern: 55, composter: 40, bell: 70, iron_block: 90, gold_block: 90, emerald_block: 95,
  diamond_block: 100, copper_block: 55, coal_block: 60, redstone_block: 75, lapis_block: 70,
  glowstone: 55, sea_lantern: 60, shroomlight: 50, bone_block: 45, target: 45, respawn_anchor: 80 }
for (const b of OPP_BEDS) OPP_SALVAGE[b] = 75
function salvageDecision (i = {}) { // 純函式:回收/使用/記錄由 agent 權衡,不是有就拆
  const name = i.name || ''; const carry = i.carry ?? 0
  const base = { value: OPP_SALVAGE[name] ?? 40, need: 1, action: 'recycle', reason: '' }
  if (i.ownAnchor) return { ...base, action: 'record', need: 0.1, reason: '自家基地/床/箱錨點,保留使用不拆' }
  if (name === 'chest' || name === 'barrel') return { ...base, action: 'loot', need: i.freeSlots <= 2 ? 0.7 : 1.2, reason: '先開箱取物資,空箱再判斷回收' }
  if (name.endsWith('_bed')) {
    if (i.hasBed) return { ...base, action: 'record', need: 0.2, reason: '已有床/重生點,記錄位置備用' }
    return { ...base, action: i.isNight ? 'use' : 'recycle', need: 1.3, reason: i.isNight ? '夜間無床,先睡設重生點' : '白天無床,挖起帶身上' }
  }
  if (/torch|lantern/.test(name)) {
    if (i.nearBase) return { ...base, action: 'record', need: 0.1, reason: '基地照明保留' }
    return { ...base, need: carry < 16 ? 1.2 : carry < 32 ? 0.5 : 0.1, reason: `火把庫存${carry}` }
  }
  if (name === 'crafting_table') return { ...base, need: carry === 0 ? 1.3 : 0.35, reason: carry === 0 ? '身上無工作台,回收帶走' : '身上已有工作台,多餘的順手帶走不留路上' }
  if (/furnace|smoker/.test(name)) return { ...base, need: carry === 0 ? 1.25 : 0.3, reason: carry === 0 ? '身上無熔爐類,回收帶走' : '已有熔爐類,備用價值低' }
  return { ...base, need: carry === 0 ? 1.1 : 0.35, reason: carry === 0 ? '身上沒有,回收物盡其用' : '已有同類,備用價值低' }
}
function opportunisticDecision (i = {}) { // 純函式:價值-繞路-風險評分,agent 判斷不設硬門檻
  const value = i.value ?? 0; const dist = i.dist ?? 999
  const detour = Math.max(0, dist - 3) // 3格內幾乎零繞路
  const risk = (i.hostileDist != null && i.hostileDist < 12 ? (12 - i.hostileDist) * 4 : 0) + (i.inWater ? 30 : 0) + (i.hp != null && i.hp <= 6 ? 15 : 0)
  const need = i.need ?? 1 // 庫存越缺倍率越高,已囤滿降權
  const score = value * need - detour * 3 - risk
  return { score: Math.round(score), take: score > 18, reason: `價值${value}x需${need}-繞路${Math.round(detour)}格-風險${Math.round(risk)}` }
}
let __oppBusy = false; let __oppLastAt = 0; const __oppFailed = new Map()
const INFO_PLACE_ALIAS = { danger: 'dangers', village: 'villages', herds: 'animals', gathered: 'resources' } // INFO_RESOURCES_V1
function recordPlaceMemory (kind, what, pos) {
  try {
    kind = INFO_PLACE_ALIAS[kind] || kind
    memory.places = memory.places || {}
    const list = memory.places[kind] = memory.places[kind] || []
    const x = Math.floor(pos.x); const y = Math.floor(pos.y); const z = Math.floor(pos.z)
    const key = `${what}@${x},${y},${z}`
    const ex = list.find(e => e.key === key)
    if (ex) { ex.at = Date.now(); ex.seenAt = ex.at; ex.x = x; ex.y = y; ex.z = z; ex.name = what; ex.what = what; ex.pos = [x, y, z] } else list.push({ key, what, name: what, x, y, z, pos: [x, y, z], at: Date.now(), seenAt: Date.now() })
    if (list.length > 200) list.splice(0, list.length - 200)
    saveMemory(); try { touchInfoMemory('place:' + kind + ':' + what) } catch {} // INFO_EVENT_V1 資源/動物/危險發現即更新
  } catch {}
}
// INFO_RESOURCES_V1 (2026-12-15 使用者:資訊記憶會包含工作台熔爐附魔台村莊神殿遺跡等各種資源?)
// 定期掃描半徑32:工作站/結構線索/礦物/作物/水源/動物/村民,動態寫入 memory.places -> info-memory.json。
// 結構是線索推定(苔石/雕紋磚/海晶石/刷怪籠/傳送門/村民+鐘床工作站群聚),不是伺服器結構清單,agent 依新鮮度判斷。
const INFO_WORKSTATIONS = ['crafting_table','furnace','blast_furnace','smoker','enchanting_table','anvil','chipped_anvil','damaged_anvil','brewing_stand','grindstone','smithing_table','stonecutter','cartography_table','fletching_table','loom','lectern','composter','cauldron','bell']
const INFO_STRUCTURE_HINTS = ['spawner','mossy_cobblestone','mossy_stone_bricks','chiseled_stone_bricks','cracked_stone_bricks','infested_stone_bricks','prismarine','prismarine_bricks','dark_prismarine','sea_lantern','end_portal_frame','nether_portal','respawn_anchor','beacon','conduit','lodestone','dragon_egg','sculk_shrieker','sculk_catalyst','reinforced_deepslate','chiseled_sandstone','cut_sandstone','smooth_sandstone','chiseled_red_sandstone','terracotta','glazed_terracotta','cobweb','rail','powered_rail','detector_rail','activator_rail']
const INFO_CROPS_SCAN = ['wheat','carrots','potatoes','beetroots','sweet_berry_bush','sugar_cane','melon','pumpkin','hay_block','cocoa','bamboo','kelp','nether_wart','glow_berries']
let _infoScanAt = 0
function scanInfoResources () {
  try {
    if (!bot.entity || bot.health <= 0 || Date.now() - _infoScanAt < 20000) return
    _infoScanAt = Date.now()
    const names = [...INFO_WORKSTATIONS, ...INFO_STRUCTURE_HINTS, ...INFO_CROPS_SCAN, ...Object.keys(OPP_ORES), 'water', 'lava', 'bee_nest', 'beehive']
    const ids = names.map(n => bot.registry.blocksByName[n] && bot.registry.blocksByName[n].id).filter(v => v != null)
    const pts = bot.findBlocks({ matching: ids, maxDistance: 32, count: 160 }) || []
    const perName = {}
    let villageSignals = 0; let villagePt = null
    for (const pt of pts) {
      const b = bot.blockAt(pt); if (!b) continue
      perName[b.name] = (perName[b.name] || 0) + 1
      if (perName[b.name] > 4 && !INFO_WORKSTATIONS.includes(b.name)) continue // 同類只記最近幾點,避免水/作物洗版
      if (INFO_WORKSTATIONS.includes(b.name)) { recordPlaceMemory('workstations', b.name, pt); if (['bell','lectern','composter','fletching_table','cartography_table','grindstone'].includes(b.name)) { villageSignals++; villagePt = pt } }
      else if (INFO_STRUCTURE_HINTS.includes(b.name)) recordPlaceMemory('structures', b.name, pt)
      else if (INFO_CROPS_SCAN.includes(b.name)) recordPlaceMemory('crops', b.name, pt)
      else if (b.name === 'water' || b.name === 'lava') { recordPlaceMemory('water', b.name, pt); if (b.name === 'lava') recordPlaceMemory('dangers', 'lava', pt) }
      else if (OPP_ORES[b.name]) recordPlaceMemory('resources', b.name, pt)
      else if (b.name === 'bee_nest' || b.name === 'beehive') recordPlaceMemory('resources', b.name, pt)
    }
    const p = bot.entity.position
    for (const e of Object.values(bot.entities || {})) {
      if (!e || !e.position || e === bot.entity || e.position.distanceTo(p) > 48) continue
      if (ANIMALS.includes(e.name)) recordPlaceMemory('animals', e.name, e.position)
      else if (e.name === 'villager') { recordPlaceMemory('villages', 'villager', e.position); villageSignals += 2; villagePt = e.position }
      else if (e.name === 'iron_golem' || e.name === 'wandering_trader') recordPlaceMemory('structures', e.name, e.position)
    }
    if (villageSignals >= 3 && villagePt) recordPlaceMemory('villages', 'village-signal', villagePt)
  } catch {}
}
setInterval(() => { try { if (typeof started !== 'undefined' && started) scanInfoResources() } catch {} }, 20000).unref?.()
async function salvageLootContainer (pt, name) { // SALVAGE_V2:路邊箱子/木桶先取物資,空了才回收箱體
  const block = bot.blockAt(pt); if (!block || block.name !== name) return false
  if (bot.entity.position.distanceTo(pt) > 4) await gotoNear(pt, 2, 12000)
  if (bot.entity.position.distanceTo(pt) > 5) return false
  let took = 0; let emptyAfter = false
  try {
    await lookAtSmooth(pt.offset(0.5, 0.5, 0.5))
    const chest = await withTimeout(bot.openContainer(bot.blockAt(pt)), 10000, '開路邊箱子')
    const items = chest.containerItems().slice()
    log('[順路回收] 開箱', name, pt.toString(), '內容', items.map(i => i.name + 'x' + i.count).join(',') || '(空)')
    // 食物/工具/貴重優先,其餘有空位也物盡其用;背包滿就留著不硬塞
    const prio = n => /cooked_|bread|baked_|_sword|_pickaxe|_axe|shield|iron_|gold_|diamond|emerald|ender|totem|arrow|torch|coal|bed/.test(n) ? 0 : 1
    items.sort((a, b) => prio(a.name) - prio(b.name))
    for (const ci of items) {
      if (freeSlots() <= 1 && prio(ci.name) > 0) continue
      const before = count(ci.name)
      try { await chest.withdraw(ci.type, null, ci.count) } catch {}
      const got = count(ci.name) - before
      if (got > 0) { took += got; log('[順路回收] 取出', ci.name, 'x' + got) }
      await sleep(80)
    }
    emptyAfter = chest.containerItems().length === 0
    recordPlaceMemory('salvage', name + (emptyAfter ? ':empty' : ':loot'), pt)
    try { chest.close() } catch {}
  } catch (e) { log('[順路回收] 開箱失敗', name, e.message); return false }
  if (emptyAfter && count(name) === 0) { // 空箱回收帶走,之後存物資不用再合
    const ok = await digBlock(bot.blockAt(pt), ['iron_axe','stone_axe','wooden_axe','iron_pickaxe','stone_pickaxe','wooden_pickaxe'])
    if (ok) { await collectDrops(8); log('[順路回收] 空箱回收帶走', name, count(name)) }
    return ok || took > 0
  }
  return took > 0
}
async function opportunisticCollect (context = '') {
  if (__oppBusy || digInnerActive || !bot.entity || bot.health <= 0 || !started) return false // audit2055:挖掘進行中順路採集會挖同一目標自等死鎖
  if (Date.now() - __oppLastAt < 20000) return false
  if (globalThis.__inCombatReflex || globalThis.__inWaterReflex || reflexBusy || digInBusy) return false
  if (['fleeOrFight','escapeWater','nightShelter','sealShelter','sleep','strategyDeath','strategyDeathReset','dragonFight','digIn'].includes(currentSkill)) return false // audit2155:技能註冊名strategyDeathReset不在守衛清單,柱高goto觸發順路採集徒手挖石每50s一圈卡死22分
  if (memory.strategyDeath && memory.strategyDeath.pending) return false // audit2155:策略死亡pending期間不順路採集
  if (physicallyInWater() || bot.vehicle || bot.currentWindow) return false
  __oppBusy = true; __oppLastAt = Date.now()
  const t0 = Date.now(); const budgetMs = 45000; let did = 0
  try {
    const p = bot.entity.position
    const hostile = nearestHostile(16); const hostileDist = hostile ? p.distanceTo(hostile.position) : 999
    // 1) 掉落物:最近最順手
    const drops = Object.values(bot.entities).filter(e => e.name === 'item' && e.position && p.distanceTo(e.position) <= 10 && Math.abs(e.position.y - p.y) <= 4)
    if (drops.length && opportunisticDecision({ value: 45, dist: p.distanceTo(drops[0].position), hostileDist, hp: bot.health }).take) {
      log('[順路採集]', context, '掉落物x' + drops.length, '距', p.distanceTo(drops[0].position).toFixed(1), posStr())
      await collectDrops(10); did++
    }
    // 2) 方塊類:一次掃描全部候選
    const _reserve = reserveStock() // RESERVE_STOCK_V1:順路加權看總庫存(身上+箱子)+消耗,不只看身上
    const needLog = _reserve.need.wood
    const needStone = _reserve.need.stone
    const needFood = _reserve.need.food
    log('[備料]', context, _reserve.reason, '存箱評分', _reserve.depositScore)
    const candNames = [...Object.keys(OPP_ORES), ...LOGS, ...Object.keys(OPP_CROPS), ...Object.keys(OPP_SALVAGE),
      'sweet_berry_bush','sugar_cane','melon','pumpkin','hay_block','stone','sand','clay','bamboo','spawner']
    const pts = findBlocks(candNames, 18, 96)
    const scored = []
    for (const pt of pts) {
      const b = bot.blockAt(pt); if (!b) continue
      const dist = p.distanceTo(pt); const dy = Math.abs(pt.y - p.y)
      if (dy > 6) continue
      if (__oppFailed.get(pt.toString()) > Date.now()) continue
      let value = 0; let need = 1; let kind = ''; var salvageReason = ''
      if (OPP_ORES[b.name]) { value = OPP_ORES[b.name]; kind = 'ore'; need = /coal/.test(b.name) ? _reserve.need.coal : /iron/.test(b.name) ? _reserve.need.iron : /copper/.test(b.name) ? Math.max(0.4, _reserve.need.iron * 0.6) : 1 } // RESERVE_STOCK_V1煤鐵缺口加權
      else if (LOGS.includes(b.name)) { value = 32; need = needLog; kind = 'log' }
      else if (OPP_CROPS[b.name] != null) {
        const age = b.getProperties ? Number(b.getProperties().age) : b.metadata
        if (age < OPP_CROPS[b.name]) continue // 未熟不收,記錄農場位置
        value = 42; need = needFood; kind = 'crop'
      }
      else if (b.name === 'sweet_berry_bush') { const age = b.getProperties ? Number(b.getProperties().age) : b.metadata; if (age < 2) continue; value = 38; need = needFood; kind = 'berry' }
      else if (b.name === 'sugar_cane') { value = 26; need = Math.max(0.4, needFood * 0.6); kind = 'cane' }
      else if (b.name === 'melon' || b.name === 'pumpkin') { value = 40; need = needFood; kind = 'crop' }
      else if (b.name === 'hay_block') { value = 48; need = needFood; kind = 'hay' }
      else if (b.name === 'stone') { value = 22; need = needStone; kind = 'stone' }
      else if (b.name === 'sand' || b.name === 'clay') { value = 20; need = _reserve.need.blocks; kind = 'material' } // RESERVE_STOCK_V1
      else if (b.name === 'bamboo') { value = 24; need = Math.max(0.3, needLog * 0.7); kind = 'cane' }
      else if (b.name === 'spawner') { recordPlaceMemory('danger', 'spawner', pt); continue } // 刷怪籠只記錄不拆(經驗農場/危險)
      else if (OPP_SALVAGE[b.name]) { // SALVAGE_V2:路邊物資物盡其用
        const ownAnchor = [memory.chest, memory.bed, memory.places && memory.places.bed, memory.base].some(a => a && Math.floor(a.x) === pt.x && Math.floor(a.y) === pt.y && Math.floor(a.z) === pt.z) || (b.name === 'crafting_table' && (_tablePosEq(pt, memory.tableHome) || _tablePosEq(pt, memory.tempCraftingTable) || _baseAnchorDist(pt) <= 8)) // TABLE_CARRY_V1:基地台/隨身台不被順路回收拆掉,路邊舊台照回收
        const carry = /torch/.test(b.name) ? count('torch') + count('soul_torch') : b.name.endsWith('_bed') ? inv().filter(i => i.name.endsWith('_bed')).length : count(b.name)
        const sd = salvageDecision({ name: b.name, carry, ownAnchor, nearBase: nearBase(), isNight: isNight(),
          hasBed: inv().some(i => i.name.endsWith('_bed')) || !!memory.bed, freeSlots: freeSlots() })
        value = sd.value; need = sd.need; kind = 'salvage:' + sd.action
        if (sd.action === 'record') { recordPlaceMemory('salvage', b.name, pt); continue }
        var salvageReason = sd.reason
      }
      else { recordPlaceMemory('village', b.name, pt); continue }
      const dec = opportunisticDecision({ value, dist, hostileDist, hp: bot.health, need })
      if (dec.take) scored.push({ pt, name: b.name, kind, dist, score: dec.score, reason: dec.reason + (typeof salvageReason !== 'undefined' && kind.startsWith('salvage') ? ' ' + salvageReason : '') })
      else if (kind === 'ore' && value >= 70) recordPlaceMemory('resources', b.name, pt) // 貴重礦太遠/風險高先記座標之後回來
    }
    scored.sort((a, b) => b.score - a.score)
    log('[順路採集] 掃描', context, '候選', scored.length, scored.slice(0,3).map(c=>c.name+'@'+c.dist.toFixed(0)+'格/'+c.score).join(','), posStr())
    const takenVeins = new Set()
    for (const c of scored) {
      if (did >= 8 || Date.now() - t0 > budgetMs) break
      if (nearestHostile(7)) { log('[順路採集] 敵對貼近中止,回主目標'); break }
      const fresh = bot.blockAt(c.pt); if (!fresh || fresh.name !== c.name) continue
      log('[順路採集]', context, c.kind, c.name, '距', c.dist.toFixed(1), '評分', c.score, c.reason, c.pt.toString())
      let ok = false
      if (c.kind === 'berry') { // 右鍵採漿果不破壞灌木
        try { if (c.dist > 4) await gotoNear(c.pt, 2, 12000); await bot.activateBlock(bot.blockAt(c.pt)); ok = true } catch {}
      } else if (c.kind === 'salvage:loot') {
        ok = await salvageLootContainer(c.pt, c.name)
      } else if (c.kind === 'salvage:use') { // 夜間路邊床:先睡設重生點,不浪費
        try {
          if (c.dist > 3) await gotoNear(c.pt, 2, 12000)
          const bedBlock = bot.blockAt(c.pt)
          if (bedBlock && bedBlock.name.endsWith('_bed')) {
            recordBed(c.pt, 'salvage-village')
            await withTimeout(bot.sleep(bedBlock), 15000, '路邊床睡覺'); ok = true
            log('[順路回收] 路邊床睡覺設重生點', c.pt.toString())
          }
        } catch (e) { log('[順路回收] 路邊床睡覺失敗,改記錄', e.message); recordPlaceMemory('salvage', c.name, c.pt) }
      } else if (c.kind === 'salvage:recycle') {
        ok = await digBlock(fresh, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','iron_axe','stone_axe','wooden_axe','shears'])
        if (ok) log('[順路回收] 回收帶走', c.name, '身上現有', count(c.name))
      } else {
        ok = await digBlock(fresh, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe','wooden_axe','iron_sword','stone_sword'])
      }
      if (ok) {
        did++; await collectDrops(8)
        recordPlaceMemory(c.kind === 'ore' ? 'resources' : 'gathered', c.name, c.pt)
        // 礦脈跟挖:相鄰同礦順手挖完(上限7格,不追太遠)
        if (c.kind === 'ore' && !takenVeins.has(c.name)) {
          takenVeins.add(c.name)
          for (let v = 0; v < 7 && Date.now() - t0 < budgetMs; v++) {
            const vein = findBlocks([c.name], 6, 8).filter(q => Math.abs(q.y - bot.entity.position.y) <= 4)[0]
            if (!vein) break
            log('[順路採集] 礦脈跟挖', c.name, vein.toString())
            if (!await digBlock(bot.blockAt(vein), ['iron_pickaxe','stone_pickaxe','wooden_pickaxe'])) break
            did++; await collectDrops(8)
          }
        }
      } else __oppFailed.set(c.pt.toString(), Date.now() + 180000)
    }
    // 3) 近身動物:有武器+食物不足+順路才打,不遠追
    if (did < 8 && Date.now() - t0 < budgetMs && _reserve.items.food.deficit > 0 && inv().some(i => /_sword$|_axe$/.test(i.name))) { // RESERVE_STOCK_V1熟食總庫存缺口才順路打獵
      const animal = Object.values(bot.entities).filter(e => ANIMALS.includes(e.name) && e.position && !isBabyAnimal(e) && p.distanceTo(e.position) <= 12 && Math.abs(e.position.y - p.y) <= 3)
        .sort((a, b) => p.distanceTo(a.position) - p.distanceTo(b.position))[0]
      if (animal && opportunisticDecision({ value: 55, dist: p.distanceTo(animal.position), hostileDist, hp: bot.health, need: needFood }).take) {
        log('[順路採集]', context, '動物', animal.name, '距', p.distanceTo(animal.position).toFixed(1), posStr())
        recordPlaceMemory('herds', animal.name, animal.position)
        if (await hunt(animal.name, true)) did++
      }
    }
    if (did) { memory.metrics.opportunisticCollects = (memory.metrics.opportunisticCollects || 0) + did; saveMemory(); log('[順路採集] 完成', context, '順手', did, '項 耗時', Math.round((Date.now() - t0) / 1000), 's 回主目標', currentGoal) }
    return did > 0
  } catch (e) { log('[順路採集] 例外', e.message); return false } finally { __oppBusy = false }
}

// 手動慢速合成：mineflayer bot.craft 點擊無間隔，伺服器同步不及會格子錯位
// （實證：合成 stick 產出 birch_button、stone_pickaxe missing ingredient）。
// 逐格放料+延遲+驗證合成格與結果格，結果不對清格重試，絕不拿錯產出。
async function craftManualOnce (name, recipe, table) {
  const w = table ? 3 : 2
  let win
  if (table) {
    if (bot.currentWindow && bot.currentWindow.type && bot.currentWindow.type.startsWith('minecraft:crafting')) {
      win = bot.currentWindow
    } else {
      const opened = new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('工作台視窗開啟逾時')), 6000); bot.once('windowOpen', win2 => { clearTimeout(t); res(win2) }) })
      await bot.activateBlock(table)
      win = await opened
    }
  } else win = bot.inventory
  await sleep(350)
  const gridSlots = Array.from({ length: w * w }, (_, i) => i + 1)
  async function clearGrid () {
    for (const slot of gridSlots) {
      if (win.slots[slot]) { try { await bot.clickWindow(slot, 0, 1) } catch {} await sleep(180) }
    }
    if (win.selectedItem) {
      const empty = win.slots.findIndex((it, idx) => !it && idx >= win.inventoryStart && idx < win.inventoryEnd)
      if (empty !== -1) { try { await bot.clickWindow(empty, 0, 0) } catch {} await sleep(180) }
    }
  }
  await clearGrid()
  // 依配方決定每格材料
  const placements = [] // {slot, itemName}
  if (recipe.inShape) {
    recipe.inShape.forEach((row, y) => row.forEach((ing, x) => {
      if (ing && ing.id !== -1) placements.push({ slot: 1 + x + w * y, itemName: bot.registry.items[ing.id]?.name })
    }))
  } else if (recipe.ingredients) {
    recipe.ingredients.forEach((ing, i) => placements.push({ slot: gridSlots[i], itemName: bot.registry.items[ing.id]?.name }))
  }
  if (!placements.length || placements.some(x => !x.itemName)) throw new Error('配方解析失敗 ' + name)
  // 依材料分組：拿起一疊，逐格右鍵放 1 個，放回剩餘
  const byItem = {}
  for (const pl of placements) (byItem[pl.itemName] = byItem[pl.itemName] || []).push(pl.slot)
  for (const [itemName, slots] of Object.entries(byItem)) {
    // 審計0855 P1:furnace 只放5/8格——只拿第一疊cobble(5顆疊)不夠8格,游標空了還右鍵空放;
    // 改逐疊取料:每疊只放 held 顆,不足換下一疊(空游標右鍵已放格會撿回半疊,必須停)
    let remaining = [...slots]
    while (remaining.length) {
      const srcIdx = win.slots.findIndex((it, idx) => it && it.name === itemName && idx >= win.inventoryStart && idx < win.inventoryEnd)
      if (srcIdx === -1) { await clearGrid(); throw new Error('missing ingredient ' + itemName) }
      const stackCount = win.slots[srcIdx].count
      await bot.clickWindow(srcIdx, 0, 0); await sleep(220)
      const held = win.selectedItem ? win.selectedItem.count : stackCount
      if (!held) { await clearGrid(); throw new Error('missing ingredient ' + itemName) }
      const placeN = Math.min(held, remaining.length)
      for (let i = 0; i < placeN; i++) { await bot.clickWindow(remaining[i], 1, 0); await sleep(220) }
      remaining = remaining.slice(placeN)
      if (win.selectedItem) { await bot.clickWindow(srcIdx, 0, 0); await sleep(220) }
    }
  }
  await sleep(400)
  const gridDesc = gridSlots.map(slot => win.slots[slot]?.name || '-').join(',')
  const result = win.slots[0]
  if (!result || result.name !== name) {
    log('[合成格驗證失敗]', name, '結果格=', result?.name || '空', '合成格=', gridDesc)
    await clearGrid()
    if (table) { try { await bot.closeWindow(win) } catch {} }
    return false
  }
  await bot.clickWindow(0, 0, 1) // shift-click 結果進背包
  await sleep(400)
  await clearGrid()
  if (table) { try { await bot.closeWindow(win) } catch {} await sleep(200) }
  return true
}

async function craft (name, times = 1, table = null) {
  if (handUseBusy && handUseBusy !== 'craftWindow') { log('[互斥] 合成延後,主手使用中=', handUseBusy); return false }
  const _prevHandUse = handUseBusy; handUseBusy = 'craftWindow' // audit0055:先佔手再移副手,防 ensureOffhand 競態把材料移回副手致無配方 (merged from live ada9db26)
  try {
    { const off = bot.inventory.slots[45]; if (off && !['shield', 'totem_of_undying'].includes(off.name)) { const empty = bot.inventory.slots.findIndex((it, idx) => !it && idx >= 9 && idx <= 44); if (empty >= 0) { try { await bot.moveSlotItem(45, empty); log('[副手] 合成前', off.name, '移回背包') } catch {} } } }
    return await craftInner(name, times, table)
  } finally { handUseBusy = _prevHandUse; ensureOffhand('合成後重判定').catch(() => {}) }
}
async function craftInner (name, times = 1, table = null) {
  // 審計0555:殘留工作台視窗下做2x2合成,win=bot.inventory 與實際視窗格位錯位,合成格永遠空
  if (bot.currentWindow && (!table || !(bot.currentWindow.type || '').startsWith('minecraft:crafting'))) {
    log('[視窗回收] 合成前關閉殘留視窗', bot.currentWindow.type || '?', 'table=', !!table)
    try { await bot.closeWindow(bot.currentWindow) } catch {}
    await sleep(200)
  }
  const id = bot.registry.itemsByName[name]?.id
  if (id === undefined) return false
  const before = count(name)
  // 合成前材料檢查：依配方 delta 明確列出缺料，缺料直接回報讓呼叫端補料，不進工作台空轉
  function recipeNeeds (r) {
    return (r.delta || []).filter(d => d.count < 0).map(d => ({ name: bot.registry.items[d.id]?.name, need: -d.count })).filter(x => x.name)
  }
  function affordableRecipes () {
    return bot.recipesFor(id, null, 1, table).filter(r => recipeNeeds(r).every(x => count(x.name) >= x.need))
  }
  try {
    if (table) {
      const freshTable = bot.blockAt(table.position)
      if (!freshTable || freshTable.name !== 'crafting_table') { log('[合成失敗] 工作台已不存在', name); return false }
      table = freshTable
      if (bot.entity.position.distanceTo(table.position) > 4) await gotoNear(table.position, 2, 20000)
      if (bot.entity.position.distanceTo(table.position) > 5) { log('[合成失敗] 工作台太遠', name, bot.entity.position.distanceTo(table.position).toFixed(1)); return false }
      bot.pathfinder.setGoal(null)
      for (const c of ['forward','back','left','right','jump','sprint']) bot.setControlState(c, false)
      await lookAtSmooth(table.position.offset(0.5, 0.5, 0.5))
      await sleep(250) // 等背包/視窗同步，避免首批合成 missing ingredient 競態
    }
    // 一次只合成一批並逐批驗證產出進背包；失敗重開視窗重試（fence x2 連批曾產出未進背包）
    for (let batch = 0; batch < times; batch++) {
      const batchBefore = count(name)
      let batchOk = false
      for (let attempt = 0; attempt < 3 && !batchOk; attempt++) {
        const allRecipes = bot.recipesFor(id, null, 1, table)
        const recipes = affordableRecipes()
        if (!recipes.length) {
          const needs = allRecipes.length ? recipeNeeds(allRecipes[0]).map(x => `${x.name}需${x.need}有${count(x.name)}`).join(' ') : '無配方'
          log('[合成材料不足]', name, needs, '背包:', invStr()); return count(name) > before
        }
        // 優先材料最充裕的配方變體
        recipes.sort((a, b) => Math.min(...recipeNeeds(b).map(x => count(x.name) - x.need)) - Math.min(...recipeNeeds(a).map(x => count(x.name) - x.need)))
        let craftErr = null
        for (const recipe of recipes) {
          try { const okManual = await withTimeout(craftManualOnce(name, recipe, table), 20000, `合成 ${name}`); if (!okManual) throw new Error('合成格/結果格驗證失敗'); craftErr = null; break }
          catch (e) { craftErr = e; log('[合成配方變體失敗]', name, e.message); await sleep(400) }
        }
        if (craftErr) { log('[合成重試]', name, '第' + (attempt + 1) + '次失敗:', craftErr.message); await sleep(700); continue }
        for (let i = 0; i < 12 && count(name) <= batchBefore; i++) await sleep(250)
        if (count(name) <= batchBefore && bot.currentWindow && bot.currentWindow.type && bot.currentWindow.type.startsWith('minecraft:crafting')) {
          const win = bot.currentWindow
          const result = win.slots[0]
          if (result && result.name === name) {
            log('[合成救援] 產出在結果格，手動取出', name)
            try {
              await bot.clickWindow(0, 0, 0)
              const empty = win.slots.findIndex((it, idx) => !it && idx >= win.inventoryStart && idx < win.inventoryEnd)
              if (empty !== -1) await bot.clickWindow(empty, 0, 0)
            } catch (e) { log('[合成救援失敗]', name, e.message) }
            for (let i = 0; i < 8 && count(name) <= batchBefore; i++) await sleep(250)
          }
        }
        if (count(name) <= batchBefore) { await collectDrops(6); await sleep(300) }
        batchOk = count(name) > batchBefore
        if (!batchOk) log('[合成產出未進背包重試]', name, 'attempt', attempt + 1, '背包:', invStr())
      }
      if (!batchOk) break
    }
    const after = count(name)
    log('[合成]', name, 'x', times, `${before}→${after}`, '背包:', invStr())
    if (after <= before) { log('[合成驗證失敗] 產出未進背包', name, '材料檢查背包:', invStr()); return false }
    return true
  } catch (e) { log('[合成失敗]', name, e.message, '背包:', invStr()); return false }
}

// 火把照明：地下/夜晚/庇護所自動插火把（直播地下全黑觀眾看不到）；無火把先用煤+木棍合成
let lastTorchAt = 0; let lastTorchLogAt = 0
async function placeTorchIfDark (force = false) {
  try {
    if (!started || !bot.entity) return false
    if (Date.now() - lastTorchAt < 8000) return false
    const p = bot.entity.position
    const dark = force || sheltered || isNight() || p.y < 62
    if (!dark) return false
    if (count('torch') < 4 && count('coal') + count('charcoal') >= 1 && count('stick') >= 1) {
      // audit1325:craft finally的ensureOffhand把火把移往副手途中count瞬間=0,原版立刻判無火把不插;等移動落定再計
      if (await craft('torch', 1)) { await sleep(500); log('[火把照明] 合成火把，現有', count('torch')) }
    }
    if (!has('torch')) { if (Date.now() - lastTorchLogAt > 60000) { log('[火把照明] 無火把且缺煤/木棍 coal=', count('coal') + count('charcoal'), 'stick=', count('stick')); lastTorchLogAt = Date.now() } lastTorchAt = Date.now(); return false } // 審計2058:原每9秒刷一行
    const nearTorch = findBlocks(['torch', 'wall_torch'], 7, 4)
    if (nearTorch.length) return false
    lastTorchAt = Date.now()
    const feet = p.floored()
    // 優先牆面火把（頭高側格，背後有實心牆），其次地板火把（鄰格有地面）
    const candidates = []
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      candidates.push(feet.offset(dx, 1, dz))
      candidates.push(feet.offset(dx, 0, dz))
    }
    candidates.push(feet) // audit1325:1x1封閉洞鄰格全實心時腳下地板火把是唯一可插位置,原版整夜光照0
    for (const target of candidates) {
      const at = bot.blockAt(target)
      if (!isReplaceable(at)) continue
      const below = bot.blockAt(target.offset(0, -1, 0))
      const wallSide = [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dz]) => bot.blockAt(target.offset(dx, 0, dz))?.boundingBox === 'block')
      if (!(below?.boundingBox === 'block' || wallSide)) continue
      if (await placeAt(target, 'torch')) {
        log('[火把照明] 已插火把 at', target.toString(), '剩餘', count('torch'))
        memory.metrics.torchesPlaced = (memory.metrics.torchesPlaced || 0) + 1
        return true
      }
    }
    if (Date.now() - lastTorchLogAt > 60000) { log('[火把照明] 附近無可插位置', posStr()); lastTorchLogAt = Date.now() } // 審計0155:1x1豎井每9秒刷一行整夜
    return false
  } catch (e) { log('[火把照明失敗]', e.message); return false }
}


// TABLE_CARRY_V1 (2026-12-15 使用者:路上很多工作台,留一個就好其他帶身上)
// 根因:ensureTable 每次在身旁放一台新工作台後從不回收,離開>12格或夜間>4格就再合一台
// 放路邊,且每次放置都把 memory.base 改到台子位置。修復:工作台分兩種身分——
// 基地台(memory.tableHome,基地旁只留一個,不拆)與隨身台(放身旁用完挖回背包帶走);
// 路邊舊台被 ensureTable 用到或順路經過時認領為隨身台,用完回收,不再沿路留台。
function tableCarryDecision (i = {}) { // 純函式供模擬測試
  if (i.isHome) return { action: 'keepHome', reason: '基地台只留一個不拆' }
  if (i.nearBase && !i.hasHome) return { action: 'adoptHome', reason: '基地旁第一台定為基地台' }
  if (i.sheltered || i.inWater) return { action: 'defer', reason: '封閉庇護/水中不挖台,避免開牆或沉水,脫困後回收' }
  if (i.hostileDist != null && i.hostileDist <= 8) return { action: 'defer', reason: '敵對貼近先保命,之後回收' }
  return { action: 'reclaim', reason: '隨身台用完挖回背包帶走' }
}
function _tablePosEq (a, b) { return !!a && !!b && Math.floor(a.x) === Math.floor(b.x) && Math.floor(a.y) === Math.floor(b.y) && Math.floor(a.z) === Math.floor(b.z) }
function _baseAnchorDist (pos) {
  const anchors = [memory.base, memory.bed, memory.chest, memory.starterBase && memory.starterBase.site].filter(Boolean)
  if (!anchors.length || !pos) return 999
  return Math.min(...anchors.map(a => Math.hypot(pos.x - a.x, pos.y - a.y, pos.z - a.z)))
}
function markTablePlaced (target, how) {
  const rec = { x: target.x, y: target.y, z: target.z }
  const dec = tableCarryDecision({ nearBase: _baseAnchorDist(target) <= 8, hasHome: !!memory.tableHome })
  if (dec.action === 'adoptHome') { memory.tableHome = rec; delete memory.tempCraftingTable; log('[工作台] 基地台定錨', target.toString(), how) }
  else { memory.tempCraftingTable = rec; log('[工作台] 隨身台已放', target.toString(), how, '用完回收帶身上') }
  saveMemory()
}
let __reclaimTableBusy = false
async function reclaimTempTable (reason = '') {
  if (__reclaimTableBusy || !bot.entity || bot.health <= 0) return false
  const t = memory.tempCraftingTable
  if (!t) return false
  const pos = new Vec3(t.x, t.y, t.z)
  const block = bot.blockAt(pos)
  if (!block || block.name !== 'crafting_table') { delete memory.tempCraftingTable; saveMemory(); return false }
  const hostile = nearestHostile(16)
  const dec = tableCarryDecision({ isHome: _tablePosEq(t, memory.tableHome), nearBase: _baseAnchorDist(pos) <= 8, hasHome: !!memory.tableHome,
    sheltered: sheltered || isEnclosedNow(), inWater: physicallyInWater(), hostileDist: hostile ? bot.entity.position.distanceTo(hostile.position) : null })
  if (dec.action === 'keepHome') { delete memory.tempCraftingTable; saveMemory(); return false }
  if (dec.action === 'adoptHome') { memory.tableHome = { ...t }; delete memory.tempCraftingTable; saveMemory(); log('[工作台] 基地台定錨', pos.toString(), reason); return false }
  if (dec.action === 'defer') { log('[工作台回收延後]', dec.reason, pos.toString(), reason); return false }
  const dist = bot.entity.position.distanceTo(pos)
  if (dist > 5) { log('[工作台回收延後] 隨身台距', dist.toFixed(1), '格太遠不專程回去,下次路過認領回收', pos.toString()); return false }
  __reclaimTableBusy = true
  try {
    const before = count('crafting_table')
    const ok = await digBlock(block, ['iron_axe', 'stone_axe', 'wooden_axe', 'iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'])
    if (ok) await collectDrops(5)
    const afterBlock = bot.blockAt(pos)
    if (!afterBlock || afterBlock.name !== 'crafting_table') {
      delete memory.tempCraftingTable; saveMemory()
      log('[工作台回收]', pos.toString(), '挖回帶身上 crafting_table', before, '->', count('crafting_table'), reason)
      return count('crafting_table') > before
    }
    log('[工作台回收失敗] 台子仍在', pos.toString(), reason)
    return false
  } finally { __reclaimTableBusy = false }
}
async function ensureTable () {
  const near = findBlocks(['crafting_table'], 24, 4)
  const _tableDist = near.length ? near[0].distanceTo(bot.entity.position) : 999
  // audit2025死亡#80:淺岸上岸後craftChain朝22.9格外工作台goto,挖路/搭橋策略拖回水坑,反射重跑溺死。
  // 遠桌(>12)或腳濕不長途goto,身旁合成/放置新桌;無材料快失敗交gatherWood,不穿越水域找桌。
  if (near.length && _tableDist <= 12 && waterState() === 'dry' && (!(isNight() || sheltered) || _tableDist <= 4)) {
    if (bot.entity.position.distanceTo(near[0]) > 4) await gotoNear(near[0], 2, 20000)
    const b = bot.blockAt(near[0])
    // 審計修復 19:52: goto 失敗(封閉空間)時不可回傳遠處工作台,否則合成必敗「工作台太遠」;改走身旁放置新工作台
    if (b && b.name === 'crafting_table' && bot.entity.position.distanceTo(near[0]) <= 5) {
      // TABLE_CARRY_V1:路邊舊台認領身分,基地台保留、其餘用完回收帶走,不再沿路留台
      if (!_tablePosEq(near[0], memory.tableHome)) markTablePlaced(near[0], '認領路邊舊台')
      return b
    }
    if (b && b.name === 'crafting_table') log('[工作台] 附近工作台不可達 距離', bot.entity.position.distanceTo(near[0]).toFixed(1), '改身旁放置')
  }
  if (!has('crafting_table')) {
    if (Math.max(...PLANKS.map(n => count(n))) < 4) { log('[工作台] 同種木板不足4無法合成工作台', PLANKS.filter(n => count(n)).map(n => n + 'x' + count(n)).join(' ')); return null } // audit-1025
    if (countAny(PLANKS) < 4) return null
    if (!await craft('crafting_table')) return null
  }
  // 放在身旁有地面支撐的空地（坑裡放不了就先移動到平地）
  for (let attempt = 0; attempt < 3; attempt++) {
    const p = bot.entity.position.floored()
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [0, 2]]) {
      const target = p.offset(dx, 0, dz)
      const below = bot.blockAt(target.offset(0, -1, 0))
      if (!below || below.boundingBox !== 'block') continue
      if (await placeAt(target, 'crafting_table')) {
        log('[放置] crafting_table at', target.toString())
        markTablePlaced(target, '身旁放置') // TABLE_CARRY_V1:不再把 memory.base 改到路邊台子
        return bot.blockAt(target)
      }
    }
    // 審計2058 P0:封閉地下空間身旁全是實心牆,explore 移動0格重試3次耗77s craftChain 失敗;改挖一格壁龕放工作台
    let alcove = false
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const target = p.offset(dx, 0, dz)
      const at = bot.blockAt(target); const below = bot.blockAt(target.offset(0, -1, 0))
      if (!at || at.boundingBox !== 'block' || ['bedrock', 'lava', 'water'].includes(at.name)) continue
      if (!below || below.boundingBox !== 'block') continue
      log('[工作台] 封閉空間挖壁龕', target.toString(), at.name)
      if (await digBlock(at, ['stone_pickaxe', 'wooden_pickaxe', 'stone_axe', 'wooden_axe']) && await placeAt(target, 'crafting_table')) {
        log('[放置] crafting_table 壁龕 at', target.toString()); markTablePlaced(target, '壁龕放置'); return bot.blockAt(target)
      }
      alcove = true; break
    }
    log('[工作台] 身旁無平地，移動後重試')
    if (!alcove) await explore(18, null, 'relocate', true)
  }
  return null
}

// ===== 背包管理（Mindcraft equip/discard/putInChest/takeFromChest/viewChest
// + Voyager equipIronHelmet/Chestplate/LeggingsAndBoots/equipShield/openChestAndCheckContents 改寫）=====
// Voyager 55 技能只有穿鐵甲/盾與開箱檢查，沒有通用整理；Mindcraft 有 equip/discard/箱子存取
// 函式但沒有自動整理策略。以下把兩者函式改寫成本 bot 介面並加上自動化政策。
let lastOrganizeAt = 0
const ARMOR_TIER = { leather: 1, golden: 2, chainmail: 3, iron: 4, diamond: 5, netherite: 6 }
const ARMOR_SLOTS = [
  { dest: 'head', slot: 5, suffix: '_helmet' },
  { dest: 'torso', slot: 6, suffix: '_chestplate' },
  { dest: 'legs', slot: 7, suffix: '_leggings' },
  { dest: 'feet', slot: 8, suffix: '_boots' }
]
function freeSlots () { return bot.inventory.slots.slice(9, 45).filter(i => !i).length }
function armorScore (it) {
  if (!it) return -1
  const tier = ARMOR_TIER[it.name.split('_')[0]] || 0
  const dur = it.maxDurability ? (it.maxDurability - (it.durabilityUsed || 0)) / it.maxDurability : 1
  return tier * 10 + dur
}
async function equipBestArmor () {
  let changed = 0
  // SOURCE_PORT_V1: mineflayer-armor-manager@2.0.1 MIT 已載入則先 equipAll,下方自有評分仍驗證升級與副手
  if (bot.armorManager && bot.armorManager.equipAll) { try { await withTimeout(bot.armorManager.equipAll(), 5000, 'armor-manager穿戴') } catch {} }
  for (const { dest, slot, suffix } of ARMOR_SLOTS) {
    const candidates = inv().filter(i => i.name.endsWith(suffix)).sort((a, b) => armorScore(b) - armorScore(a))
    if (!candidates.length) continue
    const worn = bot.inventory.slots[slot]
    if (worn && armorScore(worn) >= armorScore(candidates[0])) continue
    try { await bot.equip(candidates[0], dest); changed++; log('[裝備盔甲]', dest, candidates[0].name) } catch (e) { log('[裝備盔甲失敗]', dest, e.message) }
    await sleep(80)
  }
  // OFFHAND_V1:副手依情境(戰鬥/夜間盾、挖礦火把、低血食物、圖騰、方塊)
  if (await ensureOffhand('整理裝備', true)) changed++
  return changed
}
function armorUpgradeAvailable () {
  return ARMOR_SLOTS.some(({ slot, suffix }) => {
    const worn = bot.inventory.slots[slot]
    return inv().some(i => i.name.endsWith(suffix) && armorScore(i) > armorScore(worn))
  }) || (() => { const counts = {}; for (const i of inv()) counts[i.name] = (counts[i.name] || 0) + i.count; const _o = bot.inventory.slots[45]; if (_o) counts[_o.name] = (counts[_o.name] || 0) + _o.count; const dec = offhandDecision({ counts, hp: bot.health, food: bot.food, skill: currentSkill, dark: bot.entity.position.y < 62, night: (() => { try { return nightRisk().surfaceSpawn || isNight() } catch { return false } })() }); return !!dec && bot.inventory.slots[45]?.name !== dec.name })()
}
// 快捷欄固定配置：1劍 2鎬 3斧 4食物 5火把 6方塊 7床/桶 8工作台/熔爐 9弓/備用食物
const HOTBAR_LAYOUT = [
  ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'golden_sword', 'wooden_sword'],
  ['netherite_pickaxe', 'diamond_pickaxe', 'iron_pickaxe', 'stone_pickaxe', 'golden_pickaxe', 'wooden_pickaxe'],
  ['netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'golden_axe', 'wooden_axe'],
  ['cooked_beef', 'cooked_porkchop', 'cooked_chicken', 'cooked_mutton', 'cooked_cod', 'cooked_salmon', 'bread', 'baked_potato', 'apple'],
  ['torch'],
  ['cobblestone', 'cobbled_deepslate', 'dirt', ...PLANKS],
  ['water_bucket', 'oak_boat', 'birch_boat', 'spruce_boat', 'jungle_boat', 'acacia_boat', 'dark_oak_boat', 'mangrove_boat', 'cherry_boat', 'white_bed', 'red_bed', 'blue_bed'], // 新手攻略:船放快捷欄,落水/溺屍先上船不游泳硬撐
  ['crafting_table', 'furnace'],
  ['bow', 'cooked_beef', 'cooked_porkchop', 'bread', 'apple', 'sweet_berries']
]
function hotbarOk () {
  // 擁有的關鍵工具必須在快捷欄（劍/鎬），否則視為未整理好
  const hot = bot.inventory.slots.slice(36, 45).filter(Boolean).map(i => i.name)
  const swordOk = !inv().some(i => i.name.endsWith('_sword')) || hot.some(n => n.endsWith('_sword'))
  const pickOk = !inv().some(i => i.name.endsWith('_pickaxe')) || hot.some(n => n.endsWith('_pickaxe'))
  return swordOk && pickOk
}
async function organizeHotbar () {
  try {
    for (let i = 0; i < HOTBAR_LAYOUT.length; i++) {
      const dest = 36 + i
      const wanted = HOTBAR_LAYOUT[i]
      const current = bot.inventory.slots[dest]
      if (current && wanted.includes(current.name)) continue
      // 找最佳候選（依配置優先序，同名取數量多者），不動其他已配置好的快捷格
      let src = -1
      for (const name of wanted) {
        const found = bot.inventory.slots
          .map((it, idx) => ({ it, idx }))
          .filter(({ it, idx }) => it && it.name === name && idx >= 9 && idx <= 44 && idx !== dest &&
            !(idx >= 36 && HOTBAR_LAYOUT[idx - 36].includes(it.name)))
          .sort((a, b) => b.it.count - a.it.count)[0]
        if (found) { src = found.idx; break }
      }
      if (src === -1) continue
      await bot.moveSlotItem(src, dest)
      await sleep(60)
    }
  } catch (e) { log('[整理快捷欄失敗]', e.message) }
}
async function mergeStacks () {
  let merged = 0
  try {
    for (let pass = 0; pass < 2; pass++) {
      const byName = {}
      bot.inventory.slots.forEach((it, idx) => {
        if (it && idx >= 9 && idx <= 44 && it.count < 64) (byName[it.name] = byName[it.name] || []).push(idx)
      })
      for (const idxs of Object.values(byName)) {
        if (idxs.length < 2) continue
        idxs.sort((a, b) => bot.inventory.slots[b].count - bot.inventory.slots[a].count)
        for (let k = 1; k < idxs.length; k++) {
          const src = bot.inventory.slots[idxs[k]]; const dst = bot.inventory.slots[idxs[0]]
          if (!src || !dst || src.name !== dst.name) continue
          await bot.moveSlotItem(idxs[k], idxs[0]); merged++; await sleep(60)
        }
      }
    }
  } catch (e) { log('[合併堆疊失敗]', e.message) }
  return merged
}
// 垃圾與過量物資：只在空間不足時丟，貴重/工具/食物永遠不丟（Mindcraft discard 改寫）
const JUNK_KEEP_MAX = { rotten_flesh: 0, poisonous_potato: 0, gravel: 32, dirt: 64, cobblestone: 64, cobbled_deepslate: 64, diorite: 32, andesite: 32, granite: 32, tuff: 32, flint: 16, egg: 8 }
async function discardJunk () {
  if (typeof isEnclosedNow === 'function' && isEnclosedNow()) { log('[丟棄垃圾] 封閉空間不丟,丟了立刻撿回', posStr()); return 0 } // 審計0455:天亮地下organize丟cobble42,30秒內撿回106,0425丟遠在洞內無效
  let tossed = 0
  for (const [name, keep] of Object.entries(JUNK_KEEP_MAX)) {
    const keepEff = (name === 'rotten_flesh' && (countAny(FOODS) < 8 || bot.health < 16)) ? 8 : keep // 戰鬥v3:唯一食物不丟,腐肉是緊急回血
    const excess = count(name) - keepEff
    if (excess <= 0) continue
    const it = item(name)
    if (!it) continue
    try { const bpD = bot.entity.position; await bot.lookAt(new Vec3(bpD.x - Math.sin(bot.entity.yaw) * 8, bpD.y + 2.5, bpD.z - Math.cos(bot.entity.yaw) * 8)); await bot.toss(it.type, null, Math.min(excess, it.count)); tossed += Math.min(excess, it.count); log('[丟棄垃圾]', name, 'x' + Math.min(excess, it.count), '保留', keepEff) } catch (e) { log('[丟棄失敗]', name, e.message) } // 審計0425:原地低頭丟腳邊6秒內撿回,organize連丟兩次cobble64;朝前上方丟遠
    await sleep(120)
  }
  return tossed
}
function nearBase () {
  const p = bot.entity.position
  const anchor = memory.bed || memory.base
  return anchor ? p.distanceTo(new Vec3(anchor.x, anchor.y, anchor.z)) < 20 : false
}
async function findBaseChest () {
  // CHEST_MEMORY_RETRIEVE_V1:先依已知內容選箱——缺的熟食/煤/火把/工具在哪個箱就去哪個,不只去最近認領箱空轉
  try {
    const needs = {}
    const want = (names, w, weight) => { for (const n of names) if (w > 0) needs[n] = { want: w, weight } }
    want(COOKED_FOODS, Math.max(0, 8 - countAny(COOKED_FOODS)), 3)
    want(RAW_FOOD_ITEMS, countAny(COOKED_FOODS) === 0 ? 4 : 0, 1.5)
    want(['coal', 'charcoal'], Math.max(0, 8 - count('coal') - count('charcoal')), 1.2)
    want(['torch'], Math.max(0, 16 - count('torch')), 0.8)
    want(['iron_ingot', 'raw_iron'], Math.max(0, 6 - count('iron_ingot') - count('raw_iron')), 2)
    if (!inv().some(i => i.name.endsWith('_pickaxe'))) want(['stone_pickaxe', 'iron_pickaxe', 'wooden_pickaxe'], 1, 6)
    if (!inv().some(i => i.name.endsWith('_sword') || i.name.endsWith('_axe'))) want(['stone_sword', 'iron_sword', 'wooden_sword', 'stone_axe'], 1, 5)
    if (!has('shield')) want(['shield'], 1, 6)
    want(['stick'], Math.max(0, 8 - count('stick')), 0.5)
    const dec = chestRetrieveDecision(chestEntriesMerged(), needs, bot.entity.position)
    if (dec.best && dec.best.useful >= 6) {
      const memKey = memory.chest ? memory.chest.x + ',' + memory.chest.y + ',' + memory.chest.z : ''
      const bestKey = dec.best.x + ',' + dec.best.y + ',' + dec.best.z
      const memEntry = dec.scored.find(c => c.x + ',' + c.y + ',' + c.z === memKey)
      if (bestKey !== memKey && dec.best.score > (memEntry ? memEntry.score : -999) + 4 && dec.best.dist <= 128) {
        if (!(dec.best.dist > 24 && nightRisk().mustShelter)) {
          log('[箱子取回決策] 依內容選箱', bestKey, '距', dec.best.dist, '命中', dec.best.hits.join(','), '評分', dec.best.score, '候選', dec.scored.slice(0, 3).map(c => '(' + c.x + ',' + c.y + ',' + c.z + ' 距' + c.dist + ' 分' + c.score + ' ' + (c.hits.join('/') || (c.contents ? '無需求物' : '內容未知')) + ')').join(' '))
          const pos = new Vec3(dec.best.x, dec.best.y, dec.best.z)
          if (bot.entity.position.distanceTo(pos) > 4) await gotoNear(pos, 2, 90000)
          const b = bot.blockAt(pos)
          if (b && ['chest', 'trapped_chest', 'barrel'].includes(b.name)) { memory.chest = { x: dec.best.x, y: dec.best.y, z: dec.best.z }; saveMemory(); return b }
          log('[箱子取回決策] 到達後箱子不存在/未載入', bestKey)
        } else log('[箱子取回決策] 已知需求物在', bestKey, dec.best.hits.join(','), '但夜間庇護權衡不遠行,天亮再取')
      }
    }
  } catch (e) { log('[箱子取回決策] 評估失敗', e.message) }
  // 只認基地箱子（memory.chest 或基地附近的箱子），不把礦坑/地牢箱子當倉庫
  if (memory.chest) {
    const pos = new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)
    if (bot.entity.position.distanceTo(pos) < 24) { // 生存硬化:回床後箱子約6-10格也要能取備份
      const b = bot.blockAt(pos)
      if (b && (b.name === 'chest' || b.name === 'trapped_chest')) return b
    }
    if (bot.entity.position.distanceTo(pos) < 64) { // audit-1425:舊版中距直接null,存箱0秒必失敗;白天走過去存,黃昏/夜晚不冒險
      const _r = nightRisk()
      if (_r.mustShelter) { log('[基地箱子] 中距舊箱', Math.round(bot.entity.position.distanceTo(pos)), '格,夜間權衡選擇庇護不前往', _r.level, '距刷怪秒', _r.secondsToSpawn, _r.nightTradeoff.reason); return null } // NIGHT_TRADEOFF_V1
      log('[基地箱子] 中距舊箱', Math.round(bot.entity.position.distanceTo(pos)), '格,走過去存物資')
      await gotoNear(pos, 2, 60000)
      const b2 = bot.blockAt(pos)
      if (b2 && (b2.name === 'chest' || b2.name === 'trapped_chest')) return b2
      log('[基地箱子] 到達後箱子不存在/未載入', pos.toString()); return null
    }
    if (Date.now() - (globalThis.__farChestLogAt || 0) > 60000) { globalThis.__farChestLogAt = Date.now(); log('[基地箱子] 舊箱太遠', Math.round(bot.entity.position.distanceTo(pos)), '格,在現庇護/基地放新箱存物資') } // IRON_STORAGE_V1+audit0455節流60s
  }
  // 現址附近已有箱子直接認領(庇護所/起始屋)
  const nearChest = findBlocks(['chest', 'trapped_chest'], 12, 4)
  if (nearChest.length) { memory.chest = { x: nearChest[0].x, y: nearChest[0].y, z: nearChest[0].z }; saveMemory(); log('[基地箱子] 認領附近箱子', memory.chest); return bot.blockAt(nearChest[0]) }
  if (!has('chest') && countAny(PLANKS) >= 8) { try { const tb = await ensureTable(); if (tb) await craft('chest', 1, tb) } catch {} if (!has('chest')) { try { await ensureBasics() } catch {} } } // 木板夠先合箱子(不需石鎬)
  if (!has('chest') && countAny(LOGS) >= 2) { try { await ensureBasics() } catch {} }
  const pts = findBlocks(['chest', 'trapped_chest'], 16, 4)
  if (pts.length) {
    memory.chest = { x: pts[0].x, y: pts[0].y, z: pts[0].z }; saveMemory()
    log('[基地箱子] 記錄位置', pts[0].toString())
    return bot.blockAt(pts[0])
  }
  // 基地附近沒箱子但背包有箱子：放一個當倉庫
  if (has('chest')) {
    const p = bot.entity.position.floored()
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (await placeAt(p.offset(dx, 0, dz), 'chest')) {
        memory.chest = { x: p.x + dx, y: p.y, z: p.z + dz }; saveMemory()
        log('[基地箱子] 放置新箱子', memory.chest)
        return bot.blockAt(p.offset(dx, 0, dz))
      }
    }
  }
  return null
}
const VALUABLES = ['diamond', 'emerald', 'gold_ingot', 'raw_gold', 'lapis_lazuli', 'redstone', 'ancient_debris', 'netherite_ingot', 'ender_pearl', 'blaze_rod', 'ghast_tear', 'name_tag', 'saddle', 'enchanted_book']

// RESPAWN_CHEST_V1 (2026-12-15 使用者:到底有沒有在重生點放過物資箱)
// 證據:箱子放過多個(基地/庇護),但距世界重生點最近記錄箱 34 格且內容非備份套裝;
// places.spawn 曾記成策略死亡點、lastRespawnPos 記成死亡點(respawn 事件當下 hp=0 位置未傳送)。
// 修:respawn 後延遲取樣學真實重生座標;重生錨點旁放/認領物資箱存備份套裝,空背包重生取回。
// 評分只是機會資訊供 agent/planner 判斷,技能本身不設許可門檻。
function respawnAnchor () {
  const a = memory.bed || (memory.places && memory.places.spawn) || memory.lastRespawnPos || null
  return a && Number.isFinite(a.x) ? { x: a.x, y: a.y, z: a.z } : null
}
function respawnChestDecision (s) {
  const anchorDist = s.anchorDist == null ? 999 : s.anchorDist
  const chestToAnchor = s.chestToAnchor == null ? 999 : s.chestToAnchor
  const hasKitChest = chestToAnchor <= 16
  let score = 0; const why = []
  if (!s.anchorKnown) { why.push('respawn anchor not learned yet; sample it on next respawn') }
  else if (!hasKitChest) { score += 45; why.push('no supply chest near respawn (nearest chest ' + Math.round(chestToAnchor) + ' blocks from anchor)') }
  else { score += 15; why.push('respawn chest already within ' + Math.round(chestToAnchor) + ' blocks of anchor') }
  if (s.emptyInventory && hasKitChest) { score += 50; why.push('empty inventory can retrieve the backup kit') }
  if (s.surplus > 0) { score += Math.min(25, s.surplus); why.push('surplus supplies available to store as backup') }
  if (s.hasChestItem || s.planks >= 8 || s.logs >= 2) { score += 15; why.push('has chest/wood to place a chest') }
  score -= Math.min(45, anchorDist * 0.5)
  if (s.hostileDist <= 12) score -= 35
  if (s.inWater) score -= 40
  return { score: Math.round(score), hasKitChest, reason: why.join('; ') || 'respawn chest info' }
}
function respawnChestInfo () {
  const anchor = respawnAnchor()
  const chests = []
  if (memory.respawnChest) chests.push(memory.respawnChest)
  if (memory.places && Array.isArray(memory.places.chests)) chests.push(...memory.places.chests)
  if (memory.chest) chests.push(memory.chest)
  let chest = null; let chestToAnchor = 999
  if (anchor) for (const c of chests) { if (!c || !Number.isFinite(c.x)) continue; const d = Math.hypot(c.x - anchor.x, c.y - anchor.y, c.z - anchor.z); if (d < chestToAnchor) { chestToAnchor = d; chest = { x: c.x, y: c.y, z: c.z } } }
  const anchorDist = anchor && bot.entity ? Math.round(bot.entity.position.distanceTo(new Vec3(anchor.x, anchor.y, anchor.z))) : 999
  const dec = respawnChestDecision({ anchorKnown: !!anchor, anchorDist, chestToAnchor,
    emptyInventory: inv().length === 0, surplus: (typeof storageExcess === 'function' ? storageExcess() : 0),
    hasChestItem: has('chest'), planks: countAny(PLANKS), logs: countAny(LOGS),
    hostileDist: (() => { const h = nearestHostile(24); return h ? bot.entity.position.distanceTo(h.position) : 999 })(),
    inWater: physicallyInWater() })
  return { anchor, anchorDist, chest, chestToAnchor: chestToAnchor >= 999 ? null : Math.round(chestToAnchor),
    contents: memory.respawnChestContents || null, ...dec }
}
function recordRespawnChest (pos, contents) {
  memory.respawnChest = { x: pos.x, y: pos.y, z: pos.z }
  memory.places = memory.places || {}; memory.places.respawnChest = memory.respawnChest
  if (contents) { memory.respawnChestContents = contents; memory.respawnChestAt = Date.now(); recordChestContents(pos, contents) } // CHEST_MEMORY_RETRIEVE_V1
  else { memory.places.chests = Array.isArray(memory.places.chests) ? memory.places.chests : []
    if (!memory.places.chests.some(c => c.x === pos.x && c.y === pos.y && c.z === pos.z)) memory.places.chests.push({ x: pos.x, y: pos.y, z: pos.z, seenAt: Date.now(), stale: false }) }
  saveMemory()
}
async function respawnChest () {
  const info = respawnChestInfo()
  log('[重生箱]', info.reason, '錨點=', JSON.stringify(info.anchor), '距=', info.anchorDist, '評分=', info.score)
  if (!info.anchor) { log('[重生箱] 錨點未學,先存基地箱並等下次重生學習'); return chestDepositWithdraw() }
  const anchor = new Vec3(info.anchor.x, info.anchor.y, info.anchor.z)
  if (bot.entity.position.distanceTo(anchor) > 6) await gotoNear(anchor, 3, 90000)
  // 錨點附近已有箱子就認領(掃描半徑16),不重複放
  let chestPos = null
  const near = findBlocks(['chest', 'trapped_chest'], 16, 8).filter(p => p.distanceTo(anchor) <= 16)
  if (near.length) chestPos = near.sort((a, b) => a.distanceTo(anchor) - b.distanceTo(anchor))[0]
  if (!chestPos) {
    if (!has('chest') && countAny(PLANKS) >= 8) { try { const tb = await ensureTable(); if (tb) await craft('chest', 1, tb) } catch {} }
    if (!has('chest') && countAny(LOGS) >= 2) { try { await ensureBasics() } catch {} }
    if (!has('chest')) { log('[重生箱] 無箱子且木料不足,先砍樹補料'); await gatherLogs(4); try { await ensureBasics() } catch {} }
    if (has('chest')) {
      const p = bot.entity.position.floored()
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2], [-2, 0], [0, -2]]) {
        const t = p.offset(dx, 0, dz)
        if (t.distanceTo(anchor) > 16) continue
        if (await placeAt(t, 'chest')) { chestPos = t; log('[重生箱] 放置物資箱', JSON.stringify({ x: t.x, y: t.y, z: t.z }), '距錨點', Math.round(t.distanceTo(anchor))); break }
      }
    }
  }
  if (!chestPos) { log('[重生箱] 放箱失敗,改存基地箱'); return chestDepositWithdraw() }
  recordRespawnChest(chestPos)
  memory.chest = { x: chestPos.x, y: chestPos.y, z: chestPos.z }; saveMemory()
  const ok = await chestDepositWithdraw() // 存多餘/備份,空背包時取回工具食物火把方塊
  recordRespawnChest(chestPos, memory.chestContents || null)
  log('[重生箱] 完成', JSON.stringify(memory.respawnChest), '內容=', JSON.stringify(memory.respawnChestContents || {}), '背包=', invStr())
  return ok || !!memory.respawnChest
}
function learnRespawnPosition () {
  // respawn 事件當下位置仍是死亡點(hp=0未傳送),延遲取樣 hp>0 的真實重生座標
  for (const ms of [1500, 3000, 6000]) setTimeout(() => {
    try {
      if (!bot.entity || !(bot.health > 0)) return
      const p = bot.entity.position
      const pos = { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) }
      const prev = memory.lastRespawnPos
      memory.lastRespawnPos = pos; memory.lastRespawnAtMs = Date.now()
      if (!memory.bed) { memory.places = memory.places || {}; memory.places.spawn = { ...pos, seenAt: Date.now(), stale: false } }
      saveMemory()
      if (!prev || Math.hypot(prev.x - pos.x, prev.z - pos.z) > 4) log('[重生點學習] 真實重生座標', JSON.stringify(pos), '舊記錄', JSON.stringify(prev || null))
    } catch {}
  }, ms)
}
let __chestBusy = false
async function chestDepositWithdraw () { // audit0455:findBaseChest->ensureBasics->organizeInventory->chestDepositWithdraw無重入守衛遞迴,chestStore卡425s+洗版4010行,hp2.3被忽略
  if (__chestBusy) return false
  // NO_THRESHOLD:低血存箱門刪除
  __chestBusy = true
  try { return await chestDepositWithdrawInner() } finally { __chestBusy = false }
}
async function chestDepositWithdrawInner () { // FOOD_CORE_V1 chest
  if (!chestFeasible()) { log('[存箱判斷] NO_THRESHOLD 無箱缺木板,先砍樹補料再存'); await gatherLogs(4) }
  const reserve0 = foodReserve(); const excess0 = storageExcess()
  const chestBlock = await findBaseChest()
  if (!chestBlock) return false
  if (bot.entity.position.distanceTo(chestBlock.position) > 4) await gotoNear(chestBlock.position, 2, 20000)
  if (bot.entity.position.distanceTo(chestBlock.position) > 5) return false
  let acted = false; let checked = false
  try {
    await lookAtSmooth(chestBlock.position.offset(0.5, 0.5, 0.5))
    const chest = await withTimeout(bot.openContainer(chestBlock), 10000, '開箱子')
    checked = true
    const depositPlan = []
    for (const name of VALUABLES) if (count(name) > 0) depositPlan.push([name, count(name)])
    if (count('raw_iron') > 6) depositPlan.push(['raw_iron', count('raw_iron') - 6])
    if (count('iron_ingot') > 6) depositPlan.push(['iron_ingot', count('iron_ingot') - 6])
    if (count('cobblestone') > 32) depositPlan.push(['cobblestone', count('cobblestone') - 32])
    for (const name of ['stone_pickaxe','stone_sword','stone_axe','iron_pickaxe','iron_sword']) if (count(name) >= 2) depositPlan.push([name, count(name) - 1])
    // 熟食按總量調節:身上留8,超額全存箱朝16;不再每種各留8造成身上囤積/箱子永遠不足
    let cookedExcess = Math.max(0, countAny(COOKED_FOODS) - FOOD_TARGET.carry)
    for (const name of COOKED_FOODS) { if (!cookedExcess) break; const n = Math.min(cookedExcess, count(name)); if (n > 0) { depositPlan.push([name, n]); cookedExcess -= n } }
    // 種子/飼料保留量以外才存箱;胡蘿蔔馬鈴薯同時是種源不吃光不存光
    for (const [name, keep] of Object.entries(SEED_RESERVE)) if (count(name) > keep + 8) depositPlan.push([name, count(name) - keep - 8])
    if (count('wheat') > 8) depositPlan.push(['wheat', count('wheat') - 8])
    if (count('egg') > 8) depositPlan.push(['egg', count('egg') - 8])
    if (count('dirt') > 16) depositPlan.push(['dirt', count('dirt') - 16])
    for (const name of LOGS) if (count(name) > 12) depositPlan.push([name, count(name) - 12]) // RESERVE_STOCK_V1身上留12原木當量
    for (const name of PLANKS) if (count(name) > 24) depositPlan.push([name, count(name) - 24]) // RESERVE_STOCK_V1
    for (const name of ['gravel','granite','andesite','diorite','flint']) if (count(name) > 0) depositPlan.push([name, count(name)])
    for (const name of PLANKS.map(n => n.replace('_planks','_fence'))) if (count(name) > 4) depositPlan.push([name, count(name) - 4])
    for (const name of PLANKS.map(n => n.replace('_planks','_door'))) if (count(name) > 1) depositPlan.push([name, count(name) - 1])
    if (count('coal') > 16) depositPlan.push(['coal', count('coal') - 16])
    if (count('torch') > 16) depositPlan.push(['torch', count('torch') - 16])
    for (const [name, n] of depositPlan) {
      let remain = n
      while (remain > 0) {
        const it = item(name); if (!it) break
        const move = Math.min(remain, it.count)
        const _beforeDep = count(name)
        try { await chest.deposit(it.type, null, move); acted = true; log('[存入箱子]', name, 'x' + move) } catch (e) { if (count(name) < _beforeDep) { acted = true; log('[存入箱子] 增量判定成功(介面報錯但背包減少)', name, _beforeDep, '->', count(name), e.message) } else { log('[存入箱子失敗]', name, e.message); break } } // SURVIVAL_B_V1 audit1155 dirt已入箱仍Can't find假失敗
        remain -= move; await sleep(100)
      }
    }
    const withdrawPlan = []
    if (count('iron_ingot') < 6 && (!has('iron_pickaxe') || !has('iron_sword') || !has('shield'))) {
      const ci = chest.containerItems().find(i => i.name === 'iron_ingot')
      if (ci) withdrawPlan.push(['iron_ingot', Math.min(6 - count('iron_ingot'), ci.count)])
    }
    // 熟食多種類逐一補到身上8;舊版只取第一種,箱內分散時補不滿
    let cookedNeed = Math.max(0, FOOD_TARGET.carry - countAny(COOKED_FOODS))
    for (const name of COOKED_FOODS) {
      if (!cookedNeed) break
      const ci = chest.containerItems().filter(i => i.name === name).reduce((a, i) => a + i.count, 0)
      const n = Math.min(cookedNeed, ci); if (n > 0) { withdrawPlan.push([name, n]); cookedNeed -= n }
    }
    if (cookedNeed > 0) for (const name of RAW_FOOD_ITEMS) { // 無熟食先取生食回來烹飪
      const ci = chest.containerItems().filter(i => i.name === name).reduce((a, i) => a + i.count, 0)
      const n = Math.min(cookedNeed, ci); if (n > 0) { withdrawPlan.push([name, n]); cookedNeed -= n; if (!cookedNeed) break }
    }
    for (const [name, keep] of Object.entries(SEED_RESERVE)) if (count(name) < keep) {
      const ci = chest.containerItems().filter(i => i.name === name).reduce((a, i) => a + i.count, 0)
      if (ci) withdrawPlan.push([name, Math.min(keep - count(name), ci)])
    }
    if (!inv().some(i => i.name.endsWith('_pickaxe'))) { const ci = chest.containerItems().find(i => i.name.endsWith('_pickaxe')); if (ci) withdrawPlan.push([ci.name, 1]) }
    if (!inv().some(i => i.name.endsWith('_sword'))) { const ci = chest.containerItems().find(i => i.name.endsWith('_sword')); if (ci) withdrawPlan.push([ci.name, 1]) }
    if (!has('shield')) { const ci = chest.containerItems().find(i => i.name === 'shield'); if (ci) withdrawPlan.push(['shield', 1]) }
    if (!inv().some(i => i.name.endsWith('_axe'))) { const ci = chest.containerItems().find(i => i.name.endsWith('_axe')); if (ci) withdrawPlan.push([ci.name, 1]) }
    if (count('torch') < 16) { const ci = chest.containerItems().find(i => i.name === 'torch'); if (ci) withdrawPlan.push(['torch', Math.min(16 - count('torch'), ci.count)]) }
    if (countAny(['cobblestone','dirt']) < 32) { const ci = chest.containerItems().find(i => ['cobblestone','dirt'].includes(i.name)); if (ci) withdrawPlan.push([ci.name, Math.min(32 - countAny(['cobblestone','dirt']), ci.count)]) }
    // RESERVE_STOCK_V1:重製素材身上不足先從箱子補(木棍/原木/煤),不空手重採
    if (count('stick') < 8) { const ci = chest.containerItems().find(i => i.name === 'stick'); if (ci) withdrawPlan.push(['stick', Math.min(8 - count('stick'), ci.count)]) }
    if (countAny(LOGS) + countAny(PLANKS) / 4 < 8) for (const n of LOGS) { const ci = chest.containerItems().find(i => i.name === n); if (ci) { withdrawPlan.push([n, Math.min(8, ci.count)]); break } }
    if (count('coal') + count('charcoal') < 8) { const ci = chest.containerItems().find(i => ['coal','charcoal'].includes(i.name)); if (ci) withdrawPlan.push([ci.name, Math.min(8 - count('coal') - count('charcoal'), ci.count)]) }
    for (const [name, n] of withdrawPlan) {
      let remain = n
      while (remain > 0) {
        const ci = chest.containerItems().find(i => i.name === name); if (!ci) break
        const move = Math.min(remain, ci.count)
        const _beforeWd = count(name)
        try { await chest.withdraw(ci.type, null, move); acted = true; log('[取出箱子]', name, 'x' + move) } catch (e) { if (count(name) > _beforeWd) { acted = true; log('[取出箱子] 增量判定成功', name, _beforeWd, '->', count(name), e.message) } else { log('[取出箱子失敗]', name, e.message); break } } // SURVIVAL_B_V1
        remain -= move; await sleep(100)
      }
    }
    try { const ci2 = chest.containerItems(); const _cc = Object.fromEntries([...new Set(ci2.map(i => i.name))].map(name => [name, ci2.filter(j => j.name === name).reduce((a,j)=>a+j.count,0)])); recordChestContents(chestBlock.position, _cc); log('[箱子庫存]', JSON.stringify(_cc), '位置', JSON.stringify(memory.chest), '已知內容箱', chestEntriesMerged().filter(c => c.contents).length + '/' + chestEntriesMerged().length, '跨箱總庫存', JSON.stringify(allChestContents())) } catch {} // CHEST_MEMORY_RETRIEVE_V1
    try { chest.close() } catch {}
  } catch (e) { log('[箱子存取失敗]', e.message) }
  const r = foodReserve()
  log('[食物存箱]', '身上熟食', reserve0.carryCooked, '->', r.carryCooked, '/', FOOD_TARGET.carry, '箱子熟食', reserve0.chestCooked, '->', r.chestCooked, '/', FOOD_TARGET.chest, '多餘物資', excess0, '->', storageExcess(), 'acted=', acted, 'checked=', checked)
  return acted || (checked && excess0 === 0 && reserve0.deficitCarry === 0)
}
let __organizeBusy = false
async function organizeInventory () { // audit0455:同上重入守衛+低血不整理
  if (__organizeBusy) return false
  // NO_THRESHOLD:低血整理門刪除
  __organizeBusy = true
  try { return await organizeInventoryInner() } finally { __organizeBusy = false }
}
async function organizeInventoryInner () {
  // NO_THRESHOLD:夜間整理門刪除
  setGoal('整理背包（盔甲/快捷欄/堆疊/箱子）')
  const beforeFree = freeSlots()
  const beforeHotbar = bot.inventory.slots.slice(36, 45).map(i => i ? i.name : '-').join(',')
  const armorChanged = await equipBestArmor()
  const merged = await mergeStacks()
  await organizeHotbar()
  let tossed = 0; let chestActed = false
  tossed = await discardJunk() // 審計修復:過量物資(cobble157)不等背包滿才丟
  if ((needsStorage() || nearBase() || (memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) < 24)) && !(nightRisk().mustShelter && memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) > 6)) { // IRON_STORAGE_V1; audit1625:刷怪期不走遠箱離開庇護
    chestActed = await chestDepositWithdraw()
    if (chestActed) { await equipBestArmor(); await organizeHotbar() }
  }
  lastOrganizeAt = Date.now()
  const afterHotbar = bot.inventory.slots.slice(36, 45).map(i => i ? i.name : '-').join(',')
  log('[整理背包] 空位', beforeFree, '→', freeSlots(), '盔甲變更', armorChanged, '合併堆疊', merged, '丟棄', tossed, '箱子存取', chestActed, '快捷欄', beforeHotbar, '→', afterHotbar, '背包:', invStr())
  return true
}

async function ensureBasics () {
  await organizeHotbar()
  const shieldPending = count('iron_ingot') >= 1 && !has('shield') // audit-1425:第一鐵盾優先,木板保留6給盾,不先合鋤/門/火把耗料
  if (shieldPending && countAny(PLANKS) < 6 && countAny(LOGS) === 0 && outdoorWorkOk() && !sheltered && bot.entity.position.y >= 58) {
    log('[盾優先] 木板', countAny(PLANKS), '<6先砍樹補原木做盾')
    await gatherLogs(3)
    while (countAny(LOGS) > 0 && countAny(PLANKS) < 6) { const li = inv().find(i => LOGS.includes(i.name)); if (!li || !await craft(li.name.replace('_log', '_planks'), 1)) break }
  }
  // 木板
  while (countAny(PLANKS) < 16 && (countAny(LOGS) > 2 || countAny(PLANKS) < 4)) { // BEGINNER_BASICS_V1:保留2原木燒木炭/燃料,不全轉木板
    const logItem = inv().find(i => LOGS.includes(i.name))
    if (!logItem || !await craft(logItem.name.replace('_log', '_planks'), 1)) break
  }
  while (count('stick') < 8 && countAny(PLANKS) >= 2 && !(shieldPending && countAny(PLANKS) < 8)) { // audit-1425盾木板保留; audit-1025:無工作台時保留同種木板湊4合工作台,木棍只補到2
    if (!has('crafting_table') && Math.max(...PLANKS.map(n => count(n))) < 6 && count('stick') >= 2) break
    if (!await craft('stick')) break
  }
  // 火把不需工作台（2x2），先補到 16 支供地下/夜晚照明；保留木棍給工具
  // audit-1425:盾未成且火把>=8不耗木棍合火把
  while (count('torch') < 16 && count('coal') + count('charcoal') >= 1 && count('stick') >= 3 && !(shieldPending && count('torch') >= 8)) { if (!await craft('torch', 1)) break }
  const needPick = !has('wooden_pickaxe') && !has('stone_pickaxe') && !has('iron_pickaxe')
  const cobble = countAny(['cobblestone', 'cobbled_deepslate'])
  const woolCount = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
  // 教練修復：舊條件只在缺鎬時進工作台，導致石斧/熔爐/床永遠做不出。任何可合成需求都要進。
  const needTable = needPick || !has('stone_pickaxe') || !has('stone_axe') || !has('stone_sword') || !has('furnace') ||
    (woolCount >= 3 && !inv().some(i => i.name.endsWith('_bed'))) ||
    (count('iron_ingot') >= 1 && (!has('shield') || !has('iron_pickaxe') || !has('iron_chestplate') || !has('iron_leggings') || !has('iron_boots') || !has('iron_helmet') || !has('iron_sword'))) ||
    (has('stone_pickaxe') && has('stone_sword') && !inv().some(i => i.name.endsWith('_boat')) && countAny(PLANKS) >= 16) || (count('leather') >= 5 && !has('iron_chestplate')) || (!inv().some(i => i.name.endsWith('_door')) && !(memory.starterBase && memory.starterBase.checklist && memory.starterBase.checklist.door) && countAny(PLANKS) >= 6) || (!has('stone_hoe') && has('wheat_seeds')) || countAny(PLANKS.map(n=>n.replace('_planks','_fence'))) < 8 // audit-1425:無種子不為石鋤跑工作台
  // audit-1025:混種木板(oak2+birch3)合不出工作台(配方依木板種類),白天先砍原木補同種木板
  if (needTable && !has('crafting_table') && Math.max(...PLANKS.map(n => count(n))) < 4 && countAny(LOGS) === 0 && outdoorWorkOk() && !sheltered && bot.entity.position.y >= 58) {
    log('[工作台] 混種木板不足4同種,先砍樹補原木', PLANKS.filter(n => count(n)).map(n => n + 'x' + count(n)).join(' '))
    await gatherLogs(3)
    while (countAny(LOGS) > 0 && Math.max(...PLANKS.map(n => count(n))) < 4) {
      const li = inv().find(i => LOGS.includes(i.name))
      if (!li || !await craft(li.name.replace('_log', '_planks'), 1)) break
    }
  }
  if (needTable && (countAny(PLANKS) >= 3 || cobble >= 2)) {
    const table = await ensureTable()
    if (table) {
      // 有鵝卵石直接跳石鎬，不浪費木板做木鎬（也避開木鎬合成失敗迴圈）
      if (needPick && countAny(['cobblestone', 'cobbled_deepslate']) < 3) await craft('wooden_pickaxe', 1, table)
      if (countAny(['cobblestone', 'cobbled_deepslate']) >= 3 && !has('stone_pickaxe') && count('stick') >= 2) await craft('stone_pickaxe', 1, table)
      if (count('stone_pickaxe') < 2 && !has('iron_pickaxe') && countAny(['cobblestone', 'cobbled_deepslate']) >= 12 && count('stick') >= 4) await craft('stone_pickaxe', 1, table) // 審計修復:備用石鎬,挖礦中斷鎬不致無鎬
      if (countAny(['cobblestone', 'cobbled_deepslate']) >= 3 && has('stone_pickaxe') && !has('stone_axe') && count('stick') >= 2) await craft('stone_axe', 1, table) // 材料保留：石鎬優先，鎬未成不耗鵝卵石做斧
      if (countAny(['cobblestone', 'cobbled_deepslate']) >= 2 && !has('stone_sword') && count('stick') >= 1) await craft('stone_sword', 1, table)
      if (!['stone_sword','iron_sword','wooden_sword','stone_axe','wooden_axe'].some(n => has(n)) && countAny(PLANKS) >= 2 && count('stick') >= 1) { await craft('wooden_sword', 1, table); if (has('wooden_sword')) log('[戰鬥試打] 木劍已合成,有武器可試打單隻怪') } // COMBAT_TRY_V2
      if (countAny(['cobblestone', 'cobbled_deepslate']) >= 8 && !has('furnace')) await craft('furnace', 1, table)
      const wool = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      const bedName = ['white_bed','orange_bed','magenta_bed','light_blue_bed','yellow_bed','lime_bed','pink_bed','gray_bed','light_gray_bed','cyan_bed','purple_bed','blue_bed','brown_bed','green_bed','red_bed','black_bed'].find(n => bot.recipesFor(bot.registry.itemsByName[n]?.id, null, 1, table).length)
      if (wool >= 3 && countAny(PLANKS) >= 3 && bedName && !inv().some(i => i.name.endsWith('_bed'))) await craft(bedName, 1, table)
      // Voyager craftIronPickaxe/craftShield 改寫：鐵器里程碑
      // 戰鬥v3:盾牌格檔保命優先,第一塊鐵先做盾(1鐵+6木板),再鐵鎬鐵劍
      if (count('iron_ingot') >= 1 && countAny(PLANKS) >= 6 && !has('shield')) { await craft('shield', 1, table); if (has('shield')) { try { await bot.equip(item('shield'), 'off-hand'); log('[戰鬥v3] 盾牌已裝備副手') } catch {} } }
      if (count('iron_ingot') >= 3 && count('stick') >= 2 && !has('iron_pickaxe')) await craft('iron_pickaxe', 1, table)
      // 開局課程鐵甲順序：胸甲8→護腿7→靴4→頭盔5（每鐵防禦效率），最後鐵劍2；合成後立即穿戴
      for (const [piece, cost] of [['iron_chestplate', 8], ['iron_leggings', 7], ['iron_boots', 4], ['iron_helmet', 5]]) {
        if (count('iron_ingot') >= cost && !has(piece) && !inv().some(i => i.name === piece)) { await craft(piece, 1, table); if (has(piece)) { await equipBestArmor(); log('[開局課程] 鐵甲', piece, '已合成穿戴') } }
      }
      if (count('iron_ingot') >= 2 && count('stick') >= 1 && !has('iron_sword')) await craft('iron_sword', 1, table)
      // 新手攻略:船是早期水上保險(5同種木板),石工具齊且木板有盈餘才做,避免擠壓床/門/盾材料
      const boatName = PLANKS.map(n => n.replace('_planks', '_boat')).find(n => bot.recipesFor(bot.registry.itemsByName[n]?.id, null, 1, table).length)
      if (boatName && has('stone_pickaxe') && has('stone_sword') && !inv().some(i => i.name.endsWith('_boat')) && countAny(PLANKS) >= 16) { await craft(boatName, 1, table); if (has(boatName)) log('[新手攻略] 船已合成', boatName) }
      // 新手攻略:皮革不湊全套(24皮只7甲),有現成皮且無甲才做胸甲/帽子過渡,鐵甲優先
      if (count('leather') >= 8 && !has('leather_chestplate') && !has('iron_chestplate')) { await craft('leather_chestplate', 1, table); await equipBestArmor() }
      else if (count('leather') >= 5 && !has('leather_helmet') && !has('iron_helmet') && !bot.inventory.slots[5]) { await craft('leather_helmet', 1, table); await equipBestArmor() }
      // 木門：6木板=3門，開局小屋封閉用
      const doorName = PLANKS.map(n => n.replace('_planks', '_door')).find(n => bot.recipesFor(bot.registry.itemsByName[n]?.id, null, 1, table).length)
      if (doorName && !inv().some(i => i.name.endsWith('_door')) && !(memory.starterBase && memory.starterBase.checklist && memory.starterBase.checklist.door) && countAny(PLANKS) >= (shieldPending ? 12 : 6) && has('stone_pickaxe')) await craft(doorName, 1, table) // audit-1425門不吃盾木板
      if (count('coal') + count('charcoal') >= 1 && count('stick') >= 1 && count('torch') < 16) await craft('torch', 1, table)
      if (!has('stone_hoe') && !shieldPending && has('wheat_seeds') && countAny(['cobblestone','cobbled_deepslate']) >= 2 && count('stick') >= 4) await craft('stone_hoe', 1, table) // audit-1425:盾未成/無種子不合鋤耗木棍
      // Voyager craftChest：基地倉庫用，木板夠且還沒有箱子就做一個帶著
      if (!has('chest') && countAny(PLANKS) >= 8 && (!memory.chest || bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) > 64)) await craft('chest', 1, table) // IRON_STORAGE_V1:舊箱太遠也合新箱
      // 柵欄非必需：石鎬/石斧/熔爐齊全且材料有盈餘才做，一次一批驗證，避免耗料與產出失敗拖垮合成鏈
      const fenceName = PLANKS.map(n => n.replace('_planks', '_fence')).find(n => bot.recipesFor(bot.registry.itemsByName[n]?.id, null, 1, table).length)
      if (fenceName && has('stone_pickaxe') && has('stone_axe') && (has('furnace') || memory.furnacePlaced) && countAny(PLANKS.map(n => n.replace('_planks', '_fence'))) < 16 && countAny(PLANKS) >= 16 && count('stick') >= 6) await craft(fenceName, 1, table)
    }
  }
  await reclaimTempTable('合成鏈結束') // TABLE_CARRY_V1:隨身台用完帶身上,基地台保留
  await organizeInventory()
}

async function gatherLogs (target = 10) {
  setGoal(`砍樹採集木頭 (目標 ${target})`)
  let fails = 0
  const failedPts = new Set() // 審計2225:同一棵不可達樹幹被每輪 gatherLogs 重選,黑名單換樹
  while (countAny(LOGS) + countAny(PLANKS) / 4 < target && fails < 5 && outdoorWorkOk()) {
    if (isInPitNow()) { log('[砍樹坑內] 掉坑先脫困再砍樹', posStr()); if (!await ensureSurfaceAccess('gatherWood')) { fails++; continue } } // audit1855
    const pts = findBlocks(LOGS, 48, 128).filter(p => p.y <= bot.entity.position.y + 5 && p.y >= bot.entity.position.y - 4 && !failedPts.has(p.toString())) // 審計0155:count32 全是樹冠高處 log 被 y 過濾掉,畫面有白樺幹卻報找不到樹去探索;放寬取樣與高差
    if (!pts.length) { log('[找不到樹] 定向換區找樹'); await explore(32, null, 'relocate', true); fails++; continue }
    // 優先低處的樹幹; audit2055:dy+4樹冠oak_log(17,76,849)被樹葉擋Block not in view,
    // 近距高處原木壓過可達樹幹致整天卡同一棵;dy>2先降一級,只剩高處才挖高處
    const _logScore = p => (p.y - bot.entity.position.y > 2 ? 100 : 0) + p.distanceTo(bot.entity.position) + Math.max(0, p.y - bot.entity.position.y) * 3
    pts.sort((a, b) => _logScore(a) - _logScore(b))
    const block = bot.blockAt(pts[0])
    const beforeLogs = countAny(LOGS)
    const ok = await digBlock(block, ['stone_axe', 'wooden_axe'])
    if (ok) { await collectDrops(10); if (countAny(LOGS) > beforeLogs) fails = 0; else { fails++; failedPts.add(pts[0].toString()); log('[砍樹未進帳] 挖掘成功但原木未增加', beforeLogs, '->', countAny(LOGS)) } } else { fails++; failedPts.add(pts[0].toString()) } // 審計2003:掉落未撿到不重置失敗計數
    if (await fleeOrFight()) return
    if ((bot.food < 18 || bot.health < 16) && countAny(FOODS) > 0) await runSurvival('eat', () => eatIfNeeded()) // audit1525:無可食物品不呼叫eat,避免executor_failed熔斷空轉(延續audit1455)
    if (bot.health <= 6) break
  }
  stateLog('gatherLogs完成')
}

async function mineStone (target = 11) {
  if (countAny(['cobblestone', 'cobbled_deepslate']) >= target) { log('[挖石取消] 圓石', countAny(['cobblestone', 'cobbled_deepslate']), '已達標', target, '不計失敗'); globalThis.__policyCancel = true; return false } // audit-1425:圓石62仍排挖石11瞬間失敗
  // NO_THRESHOLD:挖石夜間門刪除
  // 審計2058 P0:無鎬徒手挖石不掉鵝卵石,digBlock 卻回成功重置 fails,無限往下挖陷更深(12:56-13:02 UTC y74->65 cobble 0)
  if (!inv().some(i => i.name.endsWith('_pickaxe'))) { log('[挖石取消] 無鎬,先 craftChain 合成木鎬'); return false }
  setGoal(`挖石頭取得鵝卵石 (目標 ${target})`)
  let fails = 0; let noDrop = 0; const startY = bot.entity.position.y; const digFailedAt = new Map() // 審計0725:同格遮擋失敗黑名單60s,原「換目標」仍重選同一格連20輪
  while (countAny(['cobblestone', 'cobbled_deepslate']) < target && fails < 6 && outdoorWorkOk()) {
    const pts = findBlocks(['stone', 'cobblestone', 'andesite', 'diorite', 'granite', 'deepslate'], 48, 32, true)
      .filter(p => Math.abs(p.y - bot.entity.position.y) < 6 && Date.now() - (digFailedAt.get(p.toString()) || 0) > 60000)
    if (!pts.length) {
      // 無露天石：往下挖找石頭，不再探索亂跑
      log('[挖石] 無露天石，往下挖')
      const below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
      if (below && below.boundingBox === 'block' && await digBlock(below, ['stone_pickaxe','wooden_pickaxe'])) { await collectDrops(8); continue }
      const side = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz]) => bot.blockAt(bot.entity.position.floored().offset(dx,0,dz))).find(b => b && ['stone','andesite','diorite','granite','deepslate','cobblestone'].includes(b.name))
      if (side && await digBlock(side, ['stone_pickaxe','wooden_pickaxe'])) { await collectDrops(8); continue }
      await explore(24, null, 'relocate', true); fails++; continue
    }
    const cobbleBefore = countAny(['cobblestone', 'cobbled_deepslate'])
    const ok = await digBlock(bot.blockAt(pts[0]), ['stone_pickaxe', 'wooden_pickaxe']); if (!ok) digFailedAt.set(pts[0].toString(), Date.now())
    if (ok) { await collectDrops(10); fails = 0; if (countAny(['cobblestone', 'cobbled_deepslate']) <= cobbleBefore) { if (++noDrop >= 3) { log('[挖石中止] 連續3次挖掘鵝卵石未進帳,換任務'); break } } else noDrop = 0 } else fails++
    if (bot.entity.position.y < startY - 4) { log('[挖石中止] 已下降超過4格,避免陷地下', posStr()); break }
    if (await fleeOrFight()) return
    if (bot.food < 18 || bot.health < 16) await eatIfNeeded()
    if (bot.health <= 6) break
  }
  stateLog('mineStone完成')
}

// RAW_EAT_V1 使用者:生食它不願意吃嗎。生安全肉本來就會吃(log實證beef/porkchop),
// 但生雞/腐肉只有hp<8或food<10二元緊急門、且無燃料時cookFood迴圈不吃也不換策略。
// 改連續效用:飢餓/血量需求 x 實際增益+飽和 - 中毒期望成本 - 烹飪機會成本(有爐有燃料留著煮更划算,
// 無燃料/無爐機會成本低該吃就吃)。無硬門檻,agent依局面判斷。
const FOOD_VALUE = { cooked_beef: [8, 12.8, 0], cooked_porkchop: [8, 12.8, 0], cooked_chicken: [6, 7.2, 0], cooked_mutton: [6, 9.6, 0], cooked_rabbit: [5, 6, 0], cooked_cod: [5, 6, 0], cooked_salmon: [6, 9.6, 0], bread: [5, 6, 0], baked_potato: [5, 6, 0], carrot: [3, 3.6, 0], apple: [4, 2.4, 0], sweet_berries: [2, 0.4, 0], melon_slice: [2, 1.2, 0], dried_kelp: [1, 0.6, 0], beef: [3, 1.8, 0], porkchop: [3, 1.8, 0], mutton: [2, 1.2, 0], rabbit: [3, 1.8, 0], chicken: [2, 1.2, 0.3], cod: [2, 0.4, 0], salmon: [2, 0.4, 0], rotten_flesh: [4, 0.8, 0.8] } // [飢餓,飽和,中毒機率] 生雞30%飢餓效果/腐肉80%
const RAW_COOKED_GAIN = { beef: 8, porkchop: 8, chicken: 6, mutton: 6, rabbit: 5, cod: 5, salmon: 6 }
function eatDecisionFor (name, ctx) {
  const v = FOOD_VALUE[name]; if (!v) return null
  const food = ctx.food; const hp = ctx.hp
  const need = Math.max(0, 18 - food) / 18 * 2 + Math.max(0, 16 - hp) / 16 * 2 + (food < 6 ? 1 : 0) + (hp < 8 ? 0.8 : 0)
  const gain = Math.min(v[0], Math.max(0, 20 - food))
  const poisonCost = v[2] * (5.5 + Math.max(0, 12 - hp) * 0.3) * (food > 6 ? 1 : 0.4) // 快餓死時中毒成本相對低,先活下來
  const cookCost = RAW_COOKED_GAIN[name] ? (RAW_COOKED_GAIN[name] - v[0]) * (ctx.cookOpp || 0) * Math.max(0.15, 1 - need * 0.7) : 0
  const score = gain * (0.6 + need) + v[1] * 0.25 * (0.5 + need * 0.5) - poisonCost - cookCost
  return { name, score: Math.round(score * 100) / 100, need: Math.round(need * 100) / 100, gain, poisonCost: Math.round(poisonCost * 100) / 100, cookCost: Math.round(cookCost * 100) / 100, cookOpp: ctx.cookOpp || 0 }
}
function cookOpportunity () { // 有爐有燃料=留生食煮划算;無燃料/無爐=機會成本低
  try {
    const hasFurnace = has('furnace') || findBlocks(['furnace'], 6, 4).length > 0
    const hasFuel = typeof chooseFuel === 'function' && !!chooseFuel(1)[0]
    if (hasFurnace && hasFuel) return 0.9
    if (hasFurnace) return 0.25 // 有爐無燃料:等燃料不確定,餓了就吃
    if (countAny(['cobblestone', 'cobbled_deepslate']) >= 8 && hasFuel) return 0.55
    return 0.1
  } catch { return 0.1 }
}
function chooseFoodToEat () {
  const ctx = { food: bot.food, hp: bot.health, cookOpp: cookOpportunity() }
  const ranked = FOODS.filter(n => item(n)).map(n => eatDecisionFor(n, ctx)).filter(Boolean).sort((a, b) => b.score - a.score)
  if (!ranked.length) return null
  const best = ranked[0]
  if (Date.now() - (globalThis.__rawEatLogAt || 0) > 30000) { globalThis.__rawEatLogAt = Date.now(); log('[生食判斷]', ranked.slice(0, 4).map(r => r.name + ':' + r.score + '(中毒-' + r.poisonCost + ' 烹飪機會-' + r.cookCost + ')').join(' '), 'food=', bot.food, 'hp=', bot.health.toFixed(1), 'cookOpp=', ctx.cookOpp) }
  return best.score > 0 ? item(best.name) : null // 效用為負(不餓+留著煮/中毒不划算)就不吃,等烹飪或更餓再判
}
async function eatIfNeeded () {
  // 教練修復：回血需要飽食>=18。低血量時只要沒吃滿就吃，不要等餓到15以下。
  if (bot.food >= 20) return false
  if (bot.food >= 18 && bot.health >= 16) { if (countAny(RAW_FOOD_ITEMS) && Date.now() - (globalThis.__rawEatLogAt || 0) > 60000) { globalThis.__rawEatLogAt = Date.now(); const _d = eatDecisionFor(RAW_FOOD_ITEMS.find(n => item(n)), { food: bot.food, hp: bot.health, cookOpp: cookOpportunity() }); log('[生食判斷] 飽食', bot.food, 'hp', bot.health.toFixed(1), '生食效用', _d && _d.name, _d && _d.score, '不餓先留著烹飪/備用') } return false }
  if (handUseBusy && handUseBusy !== 'eat') { log('[互斥] 進食延後,主手使用中=', handUseBusy); return false }
  if (windowOpenNow()) { log('[互斥] 視窗開啟不進食,先關窗'); return false }
  if (globalThis.__inWaterReflex) return false // 水中自救擁有控制權,不搶
  const cooked = [...COOKED_FOODS, 'apple', 'sweet_berries', 'melon_slice']
  // PARALLEL:水中氧氣低/頭沉水先上岸再吃;水面則按住 jump 上浮邊吃。陸上移動中進食不清 pathfinder/方向鍵
  if (physicallyInWater() && !bot.vehicle && (eyeInWater() || (bot.oxygenLevel ?? 20) <= 16)) {
    log('[水中進食] 氧氣低/頭沉水,先上岸再吃 oxygen=', bot.oxygenLevel, posStr())
    await escapeWater()
    if (physicallyInWater() && !bot.vehicle) return false
  }
  let ateAny = false
  const prevGoal = currentGoal // EAT_GOAL_RESTORE_V1:進食是子步驟,吃完還原原目標,飽食滿不殘留顯示進食
  const prevJump = !!(bot.controlState && bot.controlState.jump)
  let floatTimer = null
  handUseBusy = 'eat'
  try {
    for (let i = 0; i < 4 && bot.food < 20 && (bot.food < 18 || bot.health < 16); i++) {
      if (physicallyInWater() && !bot.vehicle && (eyeInWater() || (bot.oxygenLevel ?? 20) <= 12)) { log('[水中進食] 氧氣下降,中斷進食先上岸 oxygen=', bot.oxygenLevel); break }
      if (typeof nearestHostile === 'function' && nearestHostile(6) && !globalThis.__inCombatReflex) { log('[進食] 敵對貼近,先處理戰鬥'); break }
      const food = chooseFoodToEat() // RAW_EAT_V1 連續效用選食,生雞/腐肉不再二元緊急門
      if (!food) break
      const inWater = physicallyInWater() && !bot.vehicle
      const moving = !!(bot.pathfinder && bot.pathfinder.isMoving())
      setGoal(`進食 ${food.name}`)
      if (inWater) {
        globalThis.__eatingInWater = true
        try { bot.setControlState('jump', true) } catch {}
        if (!floatTimer) floatTimer = setInterval(() => { // 上浮邊吃:只重申 jump,不碰方向鍵/pathfinder;反射接管即停
          if (globalThis.__inWaterReflex || globalThis.__combatReflex) return
          if (physicallyInWater() && !bot.vehicle) { try { bot.setControlState('jump', true) } catch {} }
        }, 100)
      }
      const useOffhandFood = bot.inventory.slots[45]?.name === food.name && (bot.health <= 12 || bot.food <= 12)
      try {
        if (useOffhandFood) { if (!(await consumeOffhandFood(food.name))) throw new Error('副手進食未成功') }
        else { await bot.equip(food, 'hand'); await withTimeout(bot.consume(), 8000, '進食') }
        ateAny = true
        log('[進食]', food.name, useOffhandFood ? '副手進食主手保持=' + (bot.heldItem ? bot.heldItem.name : '空手') : '主手進食', 'food=', bot.food, 'hp=', bot.health.toFixed(1), inWater ? '上浮邊吃' : moving ? '移動邊吃' : '原地', bot.food >= 18 ? '回血啟動' : '未達回血門檻續吃')
      } catch (e) { log('[進食失敗]', e.message); break }
    }
  } finally {
    if (floatTimer) clearInterval(floatTimer)
    globalThis.__eatingInWater = false
    if (handUseBusy === 'eat') handUseBusy = ''
    if (String(currentGoal).startsWith('進食 ') && prevGoal && !String(prevGoal).startsWith('進食 ')) setGoal(prevGoal, '進食完成還原目標') // EAT_GOAL_RESTORE_V1
    // 控制還原:仍在水中保持 jump 上浮;陸上且 pathfinder 未移動才還原原 jump 狀態,不搶移動控制
    try {
      if (physicallyInWater() && !bot.vehicle) bot.setControlState('jump', true)
      else if (!(bot.pathfinder && bot.pathfinder.isMoving())) bot.setControlState('jump', prevJump)
    } catch {}
  }
  if (physicallyInWater() && !bot.vehicle && (eyeInWater() || (bot.oxygenLevel ?? 20) <= 16)) await escapeWater()
  return ateAny
}

// 生存硬化(死亡5次):低血強制撤退回床+食物門檻8+備份箱取回
let lastRetreatAt = 0
function foodStock () { return countAny(COOKED_FOODS) } // FOOD_CORE_V1:庫存只算熟食
async function retreatToBed () {
  // audit2055死亡#47:hp10 food0封閉庇護等天亮,tod22947已過surfaceSpawn末刷22812但仍isNight且creeper/spider在旁,
  // 低血撤退挖出庇護被苦力怕炸到hp0.1再被蜘蛛殺;夜間/封閉+敵近一律留在庇護等天亮,不挖出回床
  if (nightRisk().surfaceSpawn || isNight() || (isEnclosedNow() && nearestHostile(16)) || bot.health > 10 || bot.health <= 0) {
    if (bot.health <= 10 && bot.health > 0 && Date.now() - (globalThis.__retreatBlockLogAt || 0) > 60000) { globalThis.__retreatBlockLogAt = Date.now(); log('[生存硬化] 夜間/封閉敵近低血不挖出撤退,留在庇護等天亮 hp=', bot.health.toFixed(1), 'tod=', bot.time ? bot.time.timeOfDay : '?', posStr()) }
    return false
  } // NIGHT_RISK_V1 supplemental:黃昏光照安全低血可回床,刷怪黑暗不遠行
  if (Date.now() - lastRetreatAt < 5 * 60 * 1000) return false
  lastRetreatAt = Date.now()
  await eatIfNeeded()
  const anchor = memory.bed || memory.base
  if (!anchor) { log('[生存硬化] 低血hp=', bot.health.toFixed(1), '無床座標,原地庇護'); if (nearestHostile(16)) await emergencyHole(); return false }
  const bedPos = new Vec3(anchor.x, anchor.y, anchor.z)
  const dist = bot.entity.position.distanceTo(bedPos)
  log('[生存硬化] 低血強制撤退回床 hp=', bot.health.toFixed(1), 'food=', bot.food, '食物庫存=', foodStock(), '床距=', dist.toFixed(0))
  if (dist > 64) { log('[生存硬化] 床太遠不遠行,先庇護/就近補給'); if (nearestHostile(16)) await emergencyHole(); return false }
  setGoal('低血撤退回床')
  // 地下庇護所 pathfinder 會假成功(原地回true,14:13 UTC實證):先脫困回地表再走,到達以實際距離驗證
  const pp = bot.entity.position.floored()
  let solid = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const bl = bot.blockAt(pp.offset(dx,0,dz)); const b2 = bot.blockAt(pp.offset(dx,1,dz)); if (bl && bl.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid++ }
  if (solid >= 3) { log('[生存硬化] 地下封閉先脫困'); await unstuckMove() }
  await gotoNear(bedPos, 3, 90000)
  const ok = bot.entity.position.distanceTo(bedPos) < 8
  log('[生存硬化] 撤退結果', ok, posStr(), '床距=', bot.entity.position.distanceTo(bedPos).toFixed(0), 'hp=', bot.health.toFixed(1))
  if (ok || bot.entity.position.distanceTo(bedPos) < 8) {
    await chestDepositWithdraw() // 取備份食物/工具
    await eatIfNeeded()
    await organizeInventory()
    log('[生存硬化] 回床補給後 hp=', bot.health.toFixed(1), 'food=', bot.food, '食物庫存=', foodStock(), '背包:', invStr())
    return true
  }
  return false
}


// HUNT_CRIT_RETRIEVE_V1 (2026-12-15 使用者:殺動物用斧頭或刀跳+攻擊爆擊;死掉復活不去拿物資)
// 武器表:斧單擊傷高(石斧9/木斧7)爆擊x1.5可一擊牛豬(10hp);劍冷卻短(650ms)斧1250ms。
// 狩獵選武器=擊殺所需下數最少,其次總耗時;舊版只裝石劍優先且不分冷卻每650ms揮斧(傷害被冷卻打折),鐵/鑽武器不在清單。
const WEAPON_STATS = { netherite_axe:{dmg:10,cd:1000}, diamond_axe:{dmg:9,cd:1000}, iron_axe:{dmg:9,cd:1100}, stone_axe:{dmg:9,cd:1250}, golden_axe:{dmg:7,cd:1000}, wooden_axe:{dmg:7,cd:1250}, netherite_sword:{dmg:8,cd:625}, diamond_sword:{dmg:7,cd:625}, iron_sword:{dmg:6,cd:625}, stone_sword:{dmg:5,cd:625}, golden_sword:{dmg:4,cd:625}, wooden_sword:{dmg:4,cd:625}, iron_pickaxe:{dmg:4,cd:833}, stone_pickaxe:{dmg:3,cd:833}, wooden_pickaxe:{dmg:2,cd:833} }
const ANIMAL_HP = { cow:10, pig:10, sheep:8, chicken:4, rabbit:3 }
function huntWeaponDecision (invNames, animal) {
  const hp = ANIMAL_HP[animal] || 10
  const cands = [...new Set(invNames || [])].filter(n => WEAPON_STATS[n]).map(n => {
    const w = WEAPON_STATS[n]; const crit = w.dmg * 1.5
    const hits = Math.max(1, Math.ceil(hp / crit))
    return { name:n, dmg:w.dmg, crit, cd:w.cd, hits, killMs:(hits-1)*w.cd, score: crit*2 - hits*3 - w.cd/1000 }
  }).sort((a,b) => (a.hits-b.hits) || (a.killMs-b.killMs) || (a.cd-b.cd) || (b.crit-a.crit))
  const bare = { name:null, dmg:1, crit:1.5, cd:250, hits:Math.ceil(hp/1.5), killMs:99999, score:-20 }
  return { best: cands[0] || null, candidates:cands, bare, animalHp:hp,
    reason: cands[0] ? cands[0].name+' 爆擊'+cands[0].crit+' 約'+cands[0].hits+'下擊殺'+animal+'('+hp+'hp) 冷卻'+cands[0].cd+'ms' : '無武器:徒手爆擊1.5需'+bare.hits+'下,動物恐慌逃跑幾乎必丟,先做武器效用高於裸追' }
}
// 重生取物資連續效用:撿屍(價值x時限內到達機率-旅行-風險) vs 取箱(已知內容價值-旅行) vs 重建。
// 舊版意外死亡只記lastDeath不排取回,佇列直接砍樹重建;策略死亡存箱才有retrievePending。
function respawnRetrieveDecision (s = {}) {
  const opts = []
  if (s.deathPos && (s.deathValue||0) > 0) {
    const dist = s.deathDist ?? 999, minsLeft = s.deathMinsLeft ?? 0
    const etaMin = dist / 220 // 約疾跑+地形折扣 格/分
    const arriveP = minsLeft <= 0 ? 0 : Math.max(0, Math.min(0.95, (minsLeft - etaMin) / Math.max(1, minsLeft) + 0.35))
    const risk = (s.night?6:0) + Math.max(0, 16-(s.hostileDist??999))*0.8 + (s.deathInWater?8:0) + Math.max(0, Math.abs(s.deathDy||0)-8)*0.3
    opts.push({ action:'death_drops', pos:s.deathPos, dist:Math.round(dist), value:+(s.deathValue).toFixed(1), arriveP:+arriveP.toFixed(2), utility:+(s.deathValue*arriveP - dist*0.06 - risk).toFixed(2), reason:'掉落物價值'+(+s.deathValue).toFixed(1)+' 距'+Math.round(dist)+' 剩'+minsLeft.toFixed(1)+'分 到達機率'+arriveP.toFixed(2)+' 風險'+risk.toFixed(1) })
  }
  if (s.chestPos && (s.chestUseful||0) > 0) {
    const dist = s.chestDist ?? 999
    const risk = (s.night && dist>24 ? 5:0) + Math.max(0, 12-(s.hostileDist??999))*0.6
    opts.push({ action:'chest', pos:s.chestPos, dist:Math.round(dist), value:+(s.chestUseful).toFixed(1), utility:+(s.chestUseful*0.9 - dist*0.06 - risk).toFixed(2), reason:'箱內需求物價值'+(+s.chestUseful).toFixed(1)+' 距'+Math.round(dist)+' 風險'+risk.toFixed(1) })
  }
  opts.sort((a,b)=>b.utility-a.utility)
  const best = opts[0] || null
  // 重建基準:砍樹做木鎬約2-3分鐘;效用>2才值得先取回,否則重建順路再拿
  return { action: best && best.utility > 2 ? best.action : 'rebuild', best, options:opts,
    reason: best ? best.reason+' 效用'+best.utility+(best.utility>2?' 先取回再重建':' 不划算先重建') : '無已知掉落/箱子物資,重建' }
}
async function attackWithCrit (target, weapon) {
  // 跳劈爆擊:停疾跑(疾跑攻擊是擊退非爆擊),跳起後下落(vy<0,離地)才揮,爆擊x1.5
  const cd = weapon?.cd || 650
  bot.setControlState('sprint', false); bot.pathfinder.setGoal(null)
  let crit = false
  if (bot.entity.onGround && !eyeInWater()) {
    const head = bot.blockAt(bot.entity.position.floored().offset(0,2,0))
    if (!head || head.boundingBox !== 'block') {
      bot.setControlState('jump', true); await sleep(120); bot.setControlState('jump', false)
      for (let i=0;i<12;i++) { await sleep(50); const vy = bot.entity.velocity?.y ?? 0; if (!bot.entity.onGround && vy < -0.05) { crit = true; break } if (bot.entity.onGround && i>3) break }
    }
  }
  try { await lookAtSmooth(target.position.offset(0,(target.height||1)*0.7,0)) } catch {}
  handUseBusy = 'attack'; try { await bot.attack(target) } catch {} finally { if (handUseBusy==='attack') handUseBusy='' }
  log('[狩獵爆擊]', target.name, weapon?.name || '徒手', crit?'跳劈爆擊x1.5':'普通攻擊', '冷卻', cd+'ms')
  return crit
}
async function retrieveRespawnSupplies (dec) {
  const best = dec.best; if (!best) return false
  const pos = new Vec3(best.pos.x, best.pos.y, best.pos.z)
  setGoal(best.action==='death_drops' ? '重生先撿死亡掉落物資' : '重生先取箱子物資')
  log('[重生取物資]', dec.action, dec.reason, '目標', JSON.stringify(best.pos), posStr())
  const before = invStr()
  for (let seg=0; seg<8 && bot.entity.position.distanceTo(pos)>3; seg++) {
    const cur=bot.entity.position, d=cur.distanceTo(pos), t=Math.min(1,16/d)
    const wp=new Vec3(cur.x+(pos.x-cur.x)*t, cur.y+(pos.y-cur.y)*t, cur.z+(pos.z-cur.z)*t)
    const b=d; await gotoNear(wp,2,45000)
    if (b-bot.entity.position.distanceTo(pos)<2) break
    if (nearestHostile(10)) { log('[重生取物資] 敵對接近中止,交反射'); return false }
  }
  if (best.action==='death_drops') { await collectDrops(18); await sleep(400); await collectDrops(18) }
  else {
    const block=bot.blockAt(pos)
    if (block && ['chest','trapped_chest','barrel'].includes(block.name)) {
      try { const chest=await withTimeout(bot.openContainer(block),10000,'重生取箱')
        const items=[...chest.containerItems()].sort((a,b)=>strategyItemImportance(b.name)-strategyItemImportance(a.name))
        for (const ci of items) { if (['dirt','cobblestone','gravel'].includes(ci.name)) continue; try{ await chest.withdraw(ci.type,null,ci.count); log('[重生取箱]',ci.name,'x'+ci.count)}catch(e){log('[重生取箱失敗]',ci.name,e.message)} await sleep(60) }
        try{ const ci2=chest.containerItems(); recordChestContents(best.pos,Object.fromEntries([...new Set(ci2.map(i=>i.name))].map(n=>[n,ci2.filter(j=>j.name===n).reduce((a,j)=>a+j.count,0)]))) }catch{}
        try{chest.close()}catch{}
      } catch(e){ log('[重生取箱] 開箱失敗',e.message); return false }
    } else { log('[重生取箱] 箱子不存在', block&&block.name); return false }
  }
  const gained = invStr()!==before
  log('[重生取物資完成]', dec.action, '背包', before,'->',invStr())
  return gained
}
function respawnRetrieveInfo () {
  try {
    const ld = memory.lastDeath
    let deathValue=0, deathDist=999, deathMinsLeft=0, deathDy=0
    if (ld?.pos) {
      const items = ld.items || String(ld.inv||'').split(/\s+/).filter(Boolean).map(t=>{const m=t.match(/^(.+)x(\d+)$/);return m?{name:m[1],count:+m[2]}:{name:t,count:1}})
      deathValue = deathCostDecision(items).itemValue
      const dp=new Vec3(ld.pos.x,ld.pos.y,ld.pos.z); deathDist=bot.entity.position.distanceTo(dp); deathDy=ld.pos.y-bot.entity.position.y
      deathMinsLeft = ld.recoverBy ? (Date.parse(ld.recoverBy)-Date.now())/60000 : 0
    }
    // 箱子:已知內容中需求物價值(工具/食物/盾/火把/煤鐵)
    let chestBest=null
    try { const needs={}; const want=(names,w,weight)=>{for(const n of names) if(w>0) needs[n]={want:w,weight}}
      want(COOKED_FOODS,Math.max(0,8-countAny(COOKED_FOODS)),3); want(['coal','charcoal'],8,1.2); want(['torch'],16,0.8)
      if(!inv().some(i=>i.name.endsWith('_pickaxe'))) want(['stone_pickaxe','iron_pickaxe','wooden_pickaxe'],1,6)
      if(!inv().some(i=>i.name.endsWith('_sword')||i.name.endsWith('_axe'))) want(['stone_axe','iron_axe','stone_sword','iron_sword','wooden_axe'],1,5)
      if(!has('shield')) want(['shield'],1,6)
      const d=chestRetrieveDecision(chestEntriesMerged(),needs,bot.entity.position); if(d.best) chestBest=d.best
    } catch {}
    const h=nearestHostile(32)
    return respawnRetrieveDecision({ deathPos:ld?.pos||null, deathValue, deathDist, deathMinsLeft, deathDy,
      chestPos:chestBest?{x:chestBest.x,y:chestBest.y,z:chestBest.z}:null, chestUseful:chestBest?chestBest.useful:0, chestDist:chestBest?chestBest.dist:999,
      night:!!nightRisk().mustShelter, hostileDist:h?bot.entity.position.distanceTo(h.position):999 })
  } catch(e){ return {action:'rebuild',best:null,options:[],reason:'評估失敗'+e.message} }
}

async function hunt (prefer = null, approachedFar = false) {
  // NO_THRESHOLD:狩獵夜間門刪除
  // 審計1355 死亡#40:48格內無動物是環境缺料不是技能失敗,舊版0秒失敗進熔斷→explore低血亂走入水。
  // 無動物改政策取消不計熔斷+90秒冷卻防佇列每3秒重選洗版;冷卻內直接取消。
  // audit1025: prefer=sheep舊版繞過90s冷卻,無羊每10-25s瞬間政策取消耗attempt+快失敗熔斷;改物種別冷卻,移動>32格失效(換區可立即再查)
  // NO_THRESHOLD:狩獵冷卻門刪除
  const foodBeforeHunt = countAny(FOODS)
  const adultCounts = adultAnimalCounts(48)
  const speciesValue = { cow: 30, pig: 28, sheep: 20, chicken: 10, rabbit: 8 }
  let animals = Object.values(bot.entities)
    .filter(e => ANIMALS.includes(e.name) && e.position && !isBabyAnimal(e) && bot.entity.position.distanceTo(e.position) < 48 && !(globalThis.__huntBlacklist?.[e.id] > Date.now())) // BOLD 狩獵半徑32->48
    .sort((a, b) => ((speciesValue[b.name] || 0) * 0.3 - bot.entity.position.distanceTo(b.position) - Math.abs(b.position.y - bot.entity.position.y) * 1.5) - ((speciesValue[a.name] || 0) * 0.3 - bot.entity.position.distanceTo(a.position) - Math.abs(a.position.y - bot.entity.position.y) * 1.5))
  if (prefer) animals = animals.filter(e => e.name === prefer) // 指定物種不 fallback
  // NO_THRESHOLD:留種畜門刪除,成年數是資訊
  if (!animals.length && !approachedFar) { // 審計1325 P1:動物在30-39格(state near pig36/cow39)時32格硬上限瞬間失敗進熔斷,explore隨機9格低血亂走入水food11->9整段白天無食物;改朝已知32-48格動物接近一次再獵
    const far = Object.values(bot.entities).filter(e => ANIMALS.includes(e.name) && e.position && !isBabyAnimal(e) && (!prefer || e.name === prefer) && (prefer || (adultCounts[e.name] || 0) > 2 || countAny(COOKED_FOODS) < 2) && bot.entity.position.distanceTo(e.position) >= 48 && bot.entity.position.distanceTo(e.position) < 64 && Math.abs(e.position.y - bot.entity.position.y) <= 10 && !(globalThis.__huntBlacklist?.[e.id] > Date.now())).sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0] // BOLD 遠獵48-64
    const _rFar = nightRisk()
    if (far) { // NO_THRESHOLD
      const d0 = bot.entity.position.distanceTo(far.position)
      setGoal(`朝已知 ${far.name} 接近獵食 (${Math.round(d0)}格)`)
      log('[狩獵接近]', far.name, '距離', d0.toFixed(1), '超出32格上限,先接近不熔斷', posStr())
      await gotoNear(far.position.clone(), 18, 20000)
      const d1 = far.isValid ? bot.entity.position.distanceTo(far.position) : 999
      log('[狩獵接近] 結果', far.name, '距離', d0.toFixed(1), '->', d1.toFixed(1), posStr())
      if (d1 < 48) return hunt(prefer, true) // BOLD
      ;(globalThis.__huntBlacklist ??= {})[far.id] = Date.now() + 300000
    }
  }
  if (!animals.length && !approachedFar) { // AWARENESS_V1: walk to a herd seen earlier (<=96 blocks, fresh, low hazard) before giving up to random explore (collectFood ~0%)
    const _known = (() => { try { return aw().knownFood(_awPos(), 128).filter(f => (!prefer || f.what === prefer) && f.dist >= 20 && !aw().isUnreachable(f.pos)) } catch { return [] } })()[0]
    const _rK = nightRisk()
    if (_known) { // NO_THRESHOLD
      setGoal(`去記憶中的 ${_known.what} 群 (${Math.round(_known.dist)}格)`)
      log('[空間記憶] 前往已知', _known.what, 'x' + _known.count, '距離', _known.dist, '約', Math.round((Date.now() - _known.at) / 1000) + 's前看到', posStr())
      const _kp = new Vec3(_known.pos[0], _known.pos[1], _known.pos[2])
      const _okK = await gotoNear(_kp, 10, Math.min(60000, 15000 + _known.dist * 400))
      if (!_okK && bot.entity.position.distanceTo(_kp) > 24) { try { aw().recordUnreachable(_known.pos, 'herd') } catch {} }
      else return hunt(prefer, true)
    }
  }
  if (!animals.length) { setGoal(prefer ? `附近無${prefer}，換區找` : '附近無動物，換區找食物'); log('[狩獵取消] 附近48格無', prefer || '動物', '環境缺料不計熔斷,90秒後再查'); globalThis.__policyCancel = true; return false } // NO_THRESHOLD 無動物是物理資訊,無冷卻 // 審計2355 goal誤顯示;審計1355不計熔斷
  const target = animals[0]
  setGoal(`狩獵 ${target.name} 取得食物`)
  const _wd = huntWeaponDecision(inv().map(i=>i.name), target.name) // HUNT_CRIT_RETRIEVE_V1
  log('[狩獵武器]', _wd.reason, '候選', _wd.candidates.map(c=>c.name+'爆'+c.crit+'/'+c.hits+'下').join(' ')||'無')
  if (!_wd.best) { // 空背包裸追證據2026-12-15 15:01追cow20s距離2.4放棄零進帳;先做武器再獵
    if (countAny(PLANKS)>=3 && count('stick')>=2) { log('[狩獵武器] 有材料先合成斧/劍再獵'); await ensureBasics() }
    const _wd2 = huntWeaponDecision(inv().map(i=>i.name), target.name)
    if (!_wd2.best) { log('[狩獵取消] 無武器不裸追', target.name, _wd.reason, '先砍樹合成武器'); globalThis.__policyCancel=true; return false }
    await equipBest([_wd2.best.name]); globalThis.__huntWeapon=_wd2.best
  } else { await equipBest([_wd.best.name]); globalThis.__huntWeapon=_wd.best }
  const start = Date.now(); const startY = bot.entity.position.y
  let bestDist = 999; let lastProgress = Date.now(); let gaveUp = false; let duskAbort = false
  while (Date.now() - start < 45000 && target.isValid && bot.health > 1.5) { // 審計2355:被動動物不反擊,hp3.7舊門檻>6永不攻擊永遠沒食物
    const _rH = nightRisk()
    // NO_THRESHOLD:追獵黃昏門刪除
    // audit1525死亡#71:崖頂追cow落入水下仍續追,escapeWater慢挖溺死。落水或目標在水中立即放棄交escapeWater,不撿掉落拖延。
    if (eyeInWater() || bot.blockAt(bot.entity.position.floored())?.name === 'water' || bot.blockAt(target.position.floored())?.name === 'water') { log('[狩獵放棄] 落水或目標在水中', target.name, posStr(), '交escapeWater不續追'); (globalThis.__huntBlacklist ??= {})[target.id] = Date.now() + 300000; gaveUp = true; duskAbort = true; break }
    if (bot.entity.position.y - startY > 10 || target.position.y - startY > 12) { log('[狩獵放棄] 爬升過高', target.name, '自身y', bot.entity.position.y.toFixed(0), '起始y', startY.toFixed(0)); (globalThis.__huntBlacklist ??= {})[target.id] = Date.now() + 300000; gaveUp = true; break }
    const dd = bot.entity.position.distanceTo(target.position)
    if (dd < bestDist - 1) { bestDist = dd; lastProgress = Date.now() }
    if (Date.now() - lastProgress > 12000) { log('[狩獵放棄] 目標不可達', target.name, '距離', dd.toFixed(1)); (globalThis.__huntBlacklist ??= {})[target.id] = Date.now() + 300000; gaveUp = true; break }
    const d = bot.entity.position.distanceTo(target.position)
    await lookAtSmooth(target.position.offset(0, (target.height || 1) * 0.7, 0))
    if (d > 2.6) { bot.setControlState('sprint', true)
      bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true)
      await sleep(700)
    } else {
      await attackWithCrit(target, globalThis.__huntWeapon) // HUNT_CRIT_RETRIEVE_V1 跳劈爆擊
      await sleep(globalThis.__huntWeapon?.cd || 650) // 依武器冷卻,斧1250不亂揮打折
    }
  }
  bot.pathfinder.setGoal(null); bot.setControlState('sprint', false)
  if (!duskAbort) { await collectDrops(18); await sleep(400); await collectDrops(18) } // 掉落進帳才算成功
  stateLog('hunt完成')
  const gained = countAny(FOODS) - foodBeforeHunt
  log('[狩獵進帳]', target.name, '食物', foodBeforeHunt, '->', countAny(FOODS), '增量', gained, '成年種畜', JSON.stringify(adultAnimalCounts(48)))
  if (gaveUp) return false
  return gained > 0
}

async function centerOnBlock () {
  const p = bot.entity.position
  const cx = Math.floor(p.x) + 0.5; const cz = Math.floor(p.z) + 0.5
  if (Math.abs(p.x - cx) < 0.18 && Math.abs(p.z - cz) < 0.18) return true
  try { await goto(new goals.GoalNear(cx, Math.floor(p.y), cz, 0), 6000, '柱高置中') } catch {}
  const q = bot.entity.position
  return Math.abs(q.x - cx) < 0.3 && Math.abs(q.z - cz) < 0.3
}
async function pillarStep () {
  // 單步柱高：置中 -> 看腳下 -> 跳到最高點附近放 -> 驗證落點升高
  const blockName = ['dirt','cobblestone','cobbled_deepslate','gravel',...PLANKS,...LOGS,'stone','andesite','diorite','granite','sandstone','netherrack'].find(n => has(n)) // audit2125死亡82:身上只有原木墊高材料不含log被拒
  if (!blockName) return false
  memory.metrics.pillarAttempts = (memory.metrics.pillarAttempts || 0) + 1
  await centerOnBlock()
  await equipBest([blockName])
  const startY = bot.entity.position.y
  const feet = bot.entity.position.floored()
  const ref = bot.blockAt(feet.offset(0, -1, 0))
  if (!ref || ref.boundingBox !== 'block') { log('[柱高失敗] 腳下無實心參考面', posStr()); return false }
  busyLooking = true
  try { await bot.lookAt(feet.offset(0.5, -0.5, 0.5)) } catch {} finally { busyLooking = false }
  bot.setControlState('jump', true)
  // 等上升到接近最高點（y > startY+0.9 且垂直速度趨緩）才放，避免身體還占著放置格被伺服器拒絕
  let placed = false
  for (let i = 0; i < 14; i++) {
    await sleep(50)
    const y = bot.entity.position.y
    const vy = bot.entity.velocity ? bot.entity.velocity.y : 0
    if (y > startY + 0.85 && vy < 0.18) {
      try { await bot.placeBlock(ref, new Vec3(0, 1, 0)); placed = true } catch (e) { log('[柱高失敗]', e.message) }
      break
    }
  }
  bot.setControlState('jump', false)
  await sleep(500)
  const ok = placed && bot.blockAt(feet)?.boundingBox === 'block' && bot.entity.position.y > startY + 0.5
  if (ok) memory.metrics.pillarSuccess = (memory.metrics.pillarSuccess || 0) + 1
  log('[柱高]', ok ? '成功' : '失敗', posStr(), '成功率', `${memory.metrics.pillarSuccess || 0}/${memory.metrics.pillarAttempts}`)
  return ok
}
async function stairPlaceUp (steps = 4) {
  // 樓梯式墊高備案：在旁邊放一格再跳上去，不靠跳放腳下
  let gained = 0
  for (let i = 0; i < steps; i++) {
    const p = bot.entity.position.floored()
    const blockName = ['dirt','cobblestone','cobbled_deepslate','gravel',...PLANKS,...LOGS,'stone','andesite','diorite','granite','sandstone','netherrack'].find(n => has(n)) // audit2125死亡82:身上只有原木墊高材料不含log被拒
    if (!blockName) break
    let done = false
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const target = p.offset(dx, 0, dz)
      if (!isReplaceable(bot.blockAt(target))) continue
      if (!await placeAt(target, blockName)) continue
      const beforeY = bot.entity.position.y
      if (await gotoNear(target.offset(0.5, 1, 0.5), 0, 8000) && bot.entity.position.y > beforeY + 0.5) { done = true; gained++; break }
    }
    if (!done) break
  }
  log('[樓梯墊高] 升高', gained, posStr())
  return gained > 0
}
async function pillarUp (levels = 6) {
  { const _pp = bot.entity.position.floored(); const _ceil = bot.blockAt(_pp.offset(0, 2, 0)); if (_ceil && _ceil.boundingBox === 'block') { log('[柱高] 頭頂2格有實心天花板', _ceil.name, '柱高不可能升高,跳過不浪費方塊', posStr()); return false } } // audit1525:y64坑天花板y66柱高失敗32次耗圓石
  const startY = bot.entity.position.y
  let fails = 0
  for (let i = 0; i < levels; i++) {
    if (await pillarStep()) { fails = 0; continue }
    fails++
    if (fails >= 2) {
      log('[柱高] 連續失敗2次，換樓梯式墊高/換位置，不原地重試')
      if (await stairPlaceUp(Math.max(2, levels - i))) break
      // 換位置：水平移一格再試一次柱高
      const p = bot.entity.position
      await gotoNear(p.offset(1.5, 0, 0), 0, 8000).catch(() => {})
      if (await pillarStep()) { fails = 0; continue }
      break
    }
    await sleep(300)
  }
  return bot.entity.position.y > startY + 2
}

async function stairUp (steps = 10, abortAtDusk = false) {
  // 斜上挖階梯脫困，比柱高可靠
  // audit2125 P1:每階固定順序試方向,成功方向不保留,下一步常反向挖回原處
  // (13:01-13:02Z y56->60 花90秒來回振盪,整天困地下food14->8)。保留成功方向
  // 跨階/跨呼叫(10分鐘內)優先續走同向,反向排最後避免抵銷進度。
  let pref = (globalThis.__stairPref && Date.now() - (globalThis.__stairPrefAt || 0) < 600000) ? globalThis.__stairPref : null
  for (let i = 0; i < steps; i++) {
    if (abortAtDusk) { const todS = bot.time ? bot.time.timeOfDay : 6000; if (todS > 10000 && todS < 23500) { log('[階梯脫困中止] 黃昏/入夜 tod=', todS); break } } // 審計0425:脫困跨黃昏即停;escapeWater不傳此旗標,溺水自救照常
    const p = bot.entity.position.floored()
    let done = false
    let _dirs = pref ? [pref, ...[[1,0],[-1,0],[0,1],[0,-1]].filter(d => !(d[0] === pref[0] && d[1] === pref[1]) && !(d[0] === -pref[0] && d[1] === -pref[1])), [-pref[0], -pref[1]]] : [[1,0],[-1,0],[0,1],[0,-1]]
    { const _hS = typeof nearestHostile === 'function' ? nearestHostile(9) : null; if (_hS) { const _hx = _hS.position.x - bot.entity.position.x; const _hz = _hS.position.z - bot.entity.position.z; _dirs = [..._dirs].sort((a, b) => (a[0] * _hx + a[1] * _hz) - (b[0] * _hx + b[1] * _hz)) } } // audit0855封閉脫困朝遠離敵方;audit0925半開口isEnclosedNow=false排序失效,脫困方向不再保證遠離骷髏;有敵9格內一律遠離排序
    for (const [dx,dz] of _dirs) {
      const _fluid = stairDirFluid(p, dx, dz); if (_fluid) { log('[階梯脫困] 方向', dx, dz, '相鄰', _fluid.name, _fluid.position.toString(), '禁挖換乾方向', posStr()); continue } // audit1455死亡#43:朝已知水體東挖進水坑
      const head = bot.blockAt(p.offset(dx,2,dz)); const mid = bot.blockAt(p.offset(dx,1,dz)); const low = bot.blockAt(p.offset(dx,0,dz))
      if (low && low.boundingBox === 'block') {
        await digPos(p.offset(dx,2,dz), ['iron_pickaxe','stone_pickaxe','stone_axe'], { enclosedEscape: true })
        await digPos(p.offset(dx,1,dz), ['iron_pickaxe','stone_pickaxe','stone_axe'], { enclosedEscape: true })
        const beforeY = bot.entity.position.y
        await lookAtSmooth(p.offset(dx + 0.5, 1.5, dz + 0.5))
        bot.setControlState('forward', true); bot.setControlState('jump', true); bot.setControlState('sprint', true)
        await sleep(1400)
        bot.setControlState('forward', false); bot.setControlState('jump', false); bot.setControlState('sprint', false)
        const ok = bot.entity.position.y > beforeY + 0.5
        log('[階梯脫困]', dx, dz, 'ok=', ok, posStr())
        if (ok) { done = true; pref = [dx, dz]; globalThis.__stairPref = pref; globalThis.__stairPrefAt = Date.now(); break }
      }
    }
    if (!done) { log('[階梯脫困] 無乾方向可挖(全方向相鄰水/熔岩或無階梯),不挖進水坑,交柱高/原地封閉等待', posStr()); break } // audit1455
    if (bot.entity.position.y >= 72) break
  }
  return bot.entity.position.y >= 71
}
async function pillarDigDown () {
  // 審計1255 P0:柱高到y73後openSurface分支擋住高處下降,hunt/explore雙熔斷只剩環顧等待,hp0.7柱頂乾等。
  // 沿自己柱子逐格挖腳下方塊下降(每格落差1不摔傷),挖前驗證再下一格實心、鄰格地面落差<=3就 stepping off。
  const startY = bot.entity.position.y
  for (let i = 0; i < 16; i++) {
    const p = bot.entity.position.floored()
    // 鄰格安全地面:落差<=3且上方淨空 -> 直接走過去
    let stepped = false
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[2,0],[-2,0],[0,2],[0,-2]]) {
      const cx = p.x + dx; const cz = p.z + dz
      for (let gy = p.y; gy > p.y - 6; gy--) {
        const gb = bot.blockAt(new Vec3(cx, gy, cz))
        if (gb?.name === 'water' || gb?.name === 'lava') break
        if (gb?.boundingBox === 'block') {
          const drop = p.y - (gy + 1)
          const a1 = bot.blockAt(new Vec3(cx, gy + 1, cz)); const a2 = bot.blockAt(new Vec3(cx, gy + 2, cz))
          if (drop >= 0 && drop <= 3 && a1?.boundingBox !== 'block' && a2?.boundingBox !== 'block' && !(dx === 0 && dz === 0)) {
            if (await gotoNear(new Vec3(cx, gy + 1, cz), 0, 12000) && Math.hypot(bot.entity.position.x - p.x, bot.entity.position.z - p.z) > 0.8) { log('[柱頂下降] 走到鄰格地面 drop=', drop, posStr()); stepped = true }
          }
          break
        }
      }
      if (stepped) break
    }
    if (stepped) return true
    const below = bot.blockAt(p.offset(0, -1, 0)); const below2 = bot.blockAt(p.offset(0, -2, 0))
    if (!below || !['cobblestone','dirt','stone','andesite','granite','diorite','gravel'].includes(below.name)) { log('[柱頂下降] 腳下非柱子方塊', below?.name, posStr()); return startY - bot.entity.position.y >= 2 }
    if (!below2 || below2.boundingBox !== 'block') { log('[柱頂下降] 再下一格非實心不挖', below2?.name, posStr()); return startY - bot.entity.position.y >= 2 }
    const beforeY = bot.entity.position.y
    log('[柱頂下降] 挖腳下', below.name, 'at', p.offset(0, -1, 0).toString(), posStr())
    if (!await digPos(p.offset(0, -1, 0), ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe'])) { log('[柱頂下降] 挖掘失敗', posStr()); return startY - bot.entity.position.y >= 2 }
    await sleep(600)
    if (bot.entity.position.y > beforeY - 0.5) { log('[柱頂下降] 未下降', posStr()); return startY - bot.entity.position.y >= 2 }
  }
  return startY - bot.entity.position.y >= 2
}
async function unstuckMove () {
  // 審計0555 P1:黃昏 tod10001 封洞 sheltered=true 後,isNight 門檻12500 未到,主迴圈 solid>=3 判定被困,
  // unstuckMove 挖穿封牆/樹葉柱高迎夜(22:02-22:04 UTC)。黃昏/夜晚封閉=庇護不是被困,不挖出;黎明 tod>23500 才脫困。
  { const _r = nightRisk()
    if (duskShelterHold() && !physicallyInWater() && isEnclosedNow()) { if (Date.now() - (globalThis.__escGuardLogAt || 0) > 30000) { globalThis.__escGuardLogAt = Date.now(); log('[手動脫困] 黃昏接近刷怪/刷怪黑暗封閉視為庇護,不挖出 tod=', _r.tod, _r.level, '距刷怪秒=', _r.secondsToSpawn, posStr()) } await sleep(4000); return false } } // audit1625死亡#44; audit0155緊迴圈退避
  // audit0155死亡#55:ensureSurfaceAccess脫困失敗備案走unstuckMove,同樣封閉+敵貼近+低血不挖出,防備案繞過等待守衛
  { const _hU = nearestHostile(9); if (_hU && isEnclosedNow() && bot.health <= 14) { const _dU = bot.entity.position.distanceTo(_hU.position); if (_dU > 2.5 && _dU <= 9) { log('[手動脫困] 封閉內敵近不挖出', _hU.name, _dU.toFixed(1), '格 hp=', bot.health.toFixed(1)); await sleep(3000); return false } } } // 審計0835:舊版無條件夜間拒絕,樹冠重生digInNow呼叫下降被擋(樹冠非封閉庇護)瞬間失敗連死#29-31;只有真封閉才不挖出
  // 審計0525 P1:地表開闊(頭頂淨空、四面非封閉、腳下實心)時explore失敗觸發手動脫困柱高到y74再摔落hp8.5->4.5。
  // 開闊地表不是困住:不挖路/不柱高,水平換方向移動即可;低血尤其禁止柱高後跳下。
  { // 審計1255:高處柱頂先沿柱下降,openSurface水平移動落差>3全跳過會永遠回false擋住下降分支
    const _pp = bot.entity.position.floored(); const _below = bot.blockAt(_pp.offset(0, -1, 0))
    if (outdoorWorkOk() && _pp.y >= 68 && _below && ['cobblestone','dirt'].includes(_below.name)) {
      let _maxDrop = 0
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { for (let gy = _pp.y; gy > _pp.y - 16; gy--) { const gb = bot.blockAt(new Vec3(_pp.x + dx, gy, _pp.z + dz)); if (gb?.boundingBox === 'block') { _maxDrop = Math.max(_maxDrop, _pp.y - (gy + 1)); break } } }
      if (_maxDrop > 3) { log('[手動脫困] 柱頂高處先沿柱下降 maxDrop=', _maxDrop, posStr()); if (await pillarDigDown()) { log('[手動脫困成功] 柱頂下降', posStr()); return true } }
    }
  }
  {
    const pp = bot.entity.position.floored()
    const roof = bot.blockAt(pp.offset(0, 2, 0)); const roof3 = bot.blockAt(pp.offset(0, 3, 0))
    const belowB = bot.blockAt(pp.offset(0, -1, 0))
    const sides = [[1,0],[-1,0],[0,1],[0,-1]].filter(([dx, dz]) => bot.blockAt(pp.offset(dx, 0, dz))?.boundingBox === 'block' || bot.blockAt(pp.offset(dx, 1, dz))?.boundingBox === 'block').length
    const openSurface = pp.y >= 60 && belowB?.boundingBox === 'block' && !belowB.name.endsWith('_leaves') && roof?.boundingBox !== 'block' && roof3?.boundingBox !== 'block' && sides <= 2 && !physicallyInWater()
    if (openSurface) {
      log('[手動脫困] 地表開闊不柱高,水平換方向移動 hp=', bot.health.toFixed(1), posStr())
      const startO = bot.entity.position.clone()
      for (const [dx, dz] of [[8,0],[-8,0],[0,8],[0,-8],[6,6],[-6,-6]]) {
        const tx = Math.floor(startO.x) + dx; const tz = Math.floor(startO.z) + dz
        let gy = null
        for (let y = Math.floor(startO.y) + 3; y > startO.y - 6; y--) { const gb = bot.blockAt(new Vec3(tx, y, tz)); if (gb?.boundingBox === 'block') { gy = y; break } }
        if (gy === null || Math.abs(gy + 1 - startO.y) > 3) continue // 落差>3不去,防摔傷
        if (await gotoNear(new Vec3(tx, gy + 1, tz), 2, 20000) && bot.entity.position.distanceTo(startO) > 3) { log('[手動脫困成功] 開闊地表水平移動', posStr()); return true }
      }
      log('[手動脫困] 開闊地表水平移動未果,不柱高交回主任務換目標', posStr())
      return false
    }
  }
  // 審計0025 P0:樹冠上 y74 舊式 y>=71 瞬間假成功被驗證改判失敗,從未嘗試下降;returnBase No path 夜間困樹冠
  const below0 = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
  // 審計0055 P0:鵝卵石平台y79困30分鐘,腳下非樹葉不進下降模式,通用挖路goto瞬間假成功149次;白天高處(y>=68)一律先找地面下降
  if (below0 && (below0.name.endsWith('_leaves') || below0.name.endsWith('_log') || (outdoorWorkOk() && bot.entity.position.y >= 68))) {
    log('[手動脫困] 高處下降模式 腳下', below0.name, posStr())
    const bp = bot.entity.position
    const cands = []
    for (let dx = -12; dx <= 12; dx += 2) for (let dz = -12; dz <= 12; dz += 2) {
      if (!dx && !dz) continue
      const cx = Math.floor(bp.x) + dx; const cz = Math.floor(bp.z) + dz
      for (let gy = Math.floor(bp.y); gy > bp.y - 20; gy--) {
        const gb = bot.blockAt(new Vec3(cx, gy, cz))
        if (gb && gb.boundingBox === 'block' && !gb.name.endsWith('_leaves') && !gb.name.endsWith('_log')) { const a1 = bot.blockAt(new Vec3(cx, gy + 1, cz)); const a2 = bot.blockAt(new Vec3(cx, gy + 2, cz)); if (gy < bp.y - 2 && a1?.boundingBox !== 'block' && a2?.boundingBox !== 'block') cands.push({ x: cx, y: gy + 1, z: cz, d: Math.hypot(dx, dz), drop: bp.y - gy }); break } // 審計0055:落差>=3且上方淨空,避免選到平台邊/樹幹側
        if (gb && gb.name === 'water') break
      }
    }
    cands.sort((a, b) => (a.d + a.drop * 0.5) - (b.d + b.drop * 0.5))
    for (const c of cands.slice(0, 4)) {
      log('[手動脫困] 樹冠下降目標地面', c.x, c.y, c.z, '距離', c.d.toFixed(0), '落差', c.drop.toFixed(0))
      try { bot.pathfinder.movements.canDig = true } catch {}
      const okD = await gotoNear(new Vec3(c.x, c.y, c.z), 2, 30000)
      try { bot.pathfinder.movements.canDig = false } catch {}
      const nb = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
      if (okD && nb && !nb.name.endsWith('_leaves')) { log('[手動脫困成功] 樹冠下降到地面', posStr()); return true }
    }
    log('[手動脫困] 高處下降失敗', posStr(), '候選', cands.length)
    // audit0955 P1:重生樹冠birch_leaves y73,goto地面全No path,空背包砍樹/探索連敗困約5分鐘。
    // goto下不去就挖腳下樹葉/樹幹逐格下降(每格落差1),直到腳下非樹葉/樹幹或挖不動。
    if (below0.name.endsWith('_leaves') || below0.name.endsWith('_log')) {
      for (let _i = 0; _i < 8; _i++) {
        const _ppD = bot.entity.position.floored(); const _belD = bot.blockAt(_ppD.offset(0, -1, 0))
        if (!_belD || !(_belD.name.endsWith('_leaves') || _belD.name.endsWith('_log'))) { log('[手動脫困成功] 挖樹冠下降到非樹冠地面', _belD?.name, posStr()); return true }
        const _yD = bot.entity.position.y
        log('[手動脫困] 挖腳下樹冠下降', _belD.name, posStr())
        if (!await digPos(_ppD.offset(0, -1, 0), ['stone_axe', 'wooden_axe', 'iron_axe'])) break
        await sleep(700)
        if (bot.entity.position.y > _yD - 0.5) { log('[手動脫困] 挖樹冠未下降', posStr()); break }
      }
      const _belF = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
      if (_belF && !_belF.name.endsWith('_leaves') && !_belF.name.endsWith('_log')) return true
      return false // 樹冠仍下不去留在原地等規劃;平台無候選續走通用脫困
    }
  }
  const digStart = bot.entity.position.clone()
  log('[手動脫困] pathfinder 挖路回地表', posStr())
  try {
    const mv = bot.pathfinder.movements
    const prevDig = mv.canDig
    mv.canDig = true; mv.scafoldingBlocks = []
    const _dryDir = [[1,0],[-1,0],[0,1],[0,-1]].find(([dx, dz]) => !stairDirFluid(bot.entity.position.floored(), dx, dz)) // audit1455:挖路方向先避相鄰水/熔岩
    if (!_dryDir) { log('[手動脫困] 全方向相鄰水/熔岩,跳過pathfinder挖路不挖進水坑', posStr()); throw new Error('all-directions-fluid') }
    // STUCK_2053:舊目標盲目+6y常是崖頂/樹冠不可達,goto+挖路凍結數分;掃四向找見天且落差<=4的地表柱,無則跳過goto直接階梯
    let target = null
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) for (const d of [4, 6, 8]) {
      const cx = Math.floor(bot.entity.position.x) + dx * d; const cz = Math.floor(bot.entity.position.z) + dz * d
      for (let gy = Math.floor(bot.entity.position.y) + 4; gy > bot.entity.position.y - 5; gy--) {
        const gb = bot.blockAt(new Vec3(cx, gy, cz))
        if (gb?.boundingBox === 'block' && !gb.name.endsWith('_leaves')) {
          const roofB = bot.blockAt(new Vec3(cx, gy + 3, cz))
          if (roofB?.boundingBox !== 'block' && Math.abs(gy + 1 - bot.entity.position.y) <= 4) target = new Vec3(cx, gy + 1, cz)
          break
        }
      }
      if (target) break
    }
    if (!target) { log('[手動脫困] 四向無見天地表柱,跳過pathfinder goto直接階梯', posStr()); throw new Error('no-surface-column') }
    const ok = await gotoNear(target, 2, 12000)
    mv.canDig = prevDig
    log('[手動脫困] 挖路結果', ok, posStr())
    if (ok && bot.entity.position.distanceTo(digStart) > 3) return true
    if (ok) log('[手動脫困] 挖路假成功(位置未動),續走階梯/柱高', posStr()) // 審計0055:平台上gotoNear 50ms回true位置不變,連環假成功
  } catch (e) { log('[手動脫困挖路失敗]', e.message); try { bot.pathfinder.movements.canDig = false } catch {} }
  log('[手動脫困] 先階梯上挖再柱高', posStr())
  if (await stairUp(10)) { log('[手動脫困成功] 階梯上挖', posStr()); return true }
  if (bot.health < 10) log('[手動脫困] 低血hp=', bot.health.toFixed(1), '柱高後禁止直接跳下,下降須階梯/水面/落差<=3')
  { const _rp = bot.entity.position.floored(); const _roof = bot.blockAt(_rp.offset(0, 2, 0)); const _roof3 = bot.blockAt(_rp.offset(0, 3, 0))
    if (_roof?.boundingBox !== 'block' && _roof3?.boundingBox !== 'block' && bot.entity.position.y >= 62) { log('[手動脫困] 已見天不柱高(防y67柱到y73下不來)', posStr()); return bot.entity.position.distanceTo(digStart) > 3 } } // 審計1255
  if (await pillarUp(6)) {
    const start = bot.entity.position.clone()
    // 審計0525:柱高後下降先找落差<=3或水面的鄰格階梯式下去,不朝空中目標goto摔落
    let descended = false
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[2,0],[-2,0],[0,2],[0,-2]]) {
      const cx = Math.floor(start.x) + dx; const cz = Math.floor(start.z) + dz
      for (let gy = Math.floor(start.y); gy > start.y - 12; gy--) {
        const gb = bot.blockAt(new Vec3(cx, gy, cz))
        if (gb?.name === 'water') { if (await gotoNear(new Vec3(cx, gy + 1, cz), 1, 15000)) descended = true; break }
        if (gb?.boundingBox === 'block') { if (start.y - (gy + 1) <= 3 && await gotoNear(new Vec3(cx, gy + 1, cz), 1, 15000)) descended = true; break }
      }
      if (descended || bot.entity.position.distanceTo(start) > 3) break
    }
    if (!descended && bot.health >= 10) await gotoNear(start.offset(6, 0, 0), 1, 20000)
    if (bot.entity.position.distanceTo(start) > 3) { log('[手動脫困成功] 柱高後安全下降/移動 hp=', bot.health.toFixed(1), posStr()); return true }
    log('[手動脫困] 柱高後無安全下降點,沿柱挖下 hp=', bot.health.toFixed(1), posStr())
    return await pillarDigDown() // 審計1255:舊版留在高處等規劃,hp0.7柱頂乾等到入夜
  }
  const start = bot.entity.position.clone()
  for (let i = 0; i < 4; i++) {
    const yaw = bot.entity.yaw + Math.PI / 2
    busyLooking = true
    try { await bot.look(yaw, 0, false) } catch {}
    busyLooking = false
    // 挖開正前方兩格
    const dir = new Vec3(-Math.sin(bot.entity.yaw), 0, -Math.cos(bot.entity.yaw)) // 審計2155:同 yaw 符號 bug,舊式往後挖
    for (let level = 1; level >= 0; level--) {
      const b = bot.blockAt(bot.entity.position.floored().offset(Math.round(dir.x), level, Math.round(dir.z)))
      if (b && b.boundingBox === 'block' && b.name !== 'bedrock') await digBlock(b, ['stone_pickaxe', 'stone_axe'])
    }
    bot.setControlState('forward', true)
    bot.setControlState('jump', true)
    bot.setControlState('sprint', true)
    await sleep(2200)
    bot.setControlState('forward', false)
    bot.setControlState('jump', false)
    bot.setControlState('sprint', false)
    if (bot.entity.position.distanceTo(start) > 3) { log('[手動脫困成功]', posStr()); return true }
  }
  log('[手動脫困失敗]', posStr())
  return false
}


// EXPLORE_DEPRIORITIZE_V1(2026-12-15使用者:bot很愛探索周遭,改掉):explore降為最低優先填充。
// filler=純探索:熟食>=4、hp/food健康、白天充足、工具齊、已知基地/箱子可回、無主線待辦才允許,限距限時含回程預算。
// relocate=定向換區找食物/羊/樹/石(主線子步驟,非探索目標):仍限距、避水崖、低血夜間禁止,不漂移。
function exploreGateDecision (s) { // NO_THRESHOLD:探索/換區門全刪,回傳風險資訊供評分
  const risks = []
  if (s.inWater) risks.push('水中')
  if (s.mustShelter) risks.push('刷怪黑暗')
  if (s.hostileNear) risks.push('敵對接近')
  if (s.hp < 12) risks.push('hp' + Math.round(s.hp))
  if (s.food < 10) risks.push('飽食' + s.food)
  if (s.cooked < 2) risks.push('熟食' + s.cooked)
  if (!s.anchorKnown) risks.push('無錨點')
  return { ok: true, blockers: [], risks, maxDist: 64, purpose: s.purpose || 'filler' }
}
function exploreGateSnapshot (purpose, toolsExempt) {
  const r = nightRisk(); const reserve = foodReserve(); const anchor = beginnerAnchor()
  const bed = inv().some(i => i.name.endsWith('_bed')) || !!memory.bed
  const chest = has('chest') || !!memory.chest
  const mainlinePending = []
  if (reserve.carryCooked < 4) mainlinePending.push('食物')
  if (!bed) mainlinePending.push('床')
  if (!(memory.starterBase && memory.starterBase.done)) mainlinePending.push('基地')
  if (!chest) mainlinePending.push('箱子')
  if (!ironGearDone()) mainlinePending.push('鐵')
  if (needsStorage()) mainlinePending.push('儲存')
  return { purpose, toolsExempt: !!toolsExempt, cooked: reserve.carryCooked, hp: bot.health, food: bot.food,
    secondsToSpawn: r.secondsToSpawn, mustShelter: !!(r.mustShelter && (r.surfaceSpawn || r.leadWindow || r.deepDark)),
    hasStoneTools: has('stone_pickaxe') && ['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)), // BOLD:石鎬+任一武器
    hasWeapon: ['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)),
    anchorKnown: !!anchor.pos, anchorDist: anchor.dist ?? 999, mainlinePending,
    hostileNear: !!nearestHostile(12), inWater: physicallyInWater() }
}
function exploreGate (purpose = 'filler', reason = '', toolsExempt = false) {
  const dec = exploreGateDecision(exploreGateSnapshot(purpose, toolsExempt))
  if (dec.risks.length && Date.now() - (globalThis.__exploreGateLogAt || 0) > 30000) { globalThis.__exploreGateLogAt = Date.now(); log('[探索判斷] NO_THRESHOLD', purpose, reason, '風險資訊:', dec.risks.join(';')) }
  return dec
}
// BED_OPPORTUNISTIC_V1+ENV_SCORE_V1(2026-12-15使用者:找羊很久浪費時間,應隨環境判斷):
// 床價值=重生點+睡覺跳夜,但封閉庇護+火把可過夜,床不是開局阻塞項。
// 只有羊<=32格順手/同色羊毛>=3/已有床物品/村莊床<=32格才做床;禁止遠征找羊、禁止為床停下食物/基地/鐵。
function bedOpportunityDecision (s) { // NO_THRESHOLD:床門刪除,距離/羊毛只供評分
  if (s.hasBed) return { ok: false, done: true, reason: '已有床/重生點' }
  const via = s.bedItem ? 'bedItem' : s.woolSameColor >= 3 ? 'wool' : s.villageBedDist <= 48 ? 'villageBed' : 'sheep'
  return { ok: true, via, reason: 'NO_THRESHOLD 床機會資訊:羊' + (s.sheepDist >= 999 ? '未見' : Math.round(s.sheepDist) + '格') + ' 羊毛' + s.woolSameColor + ' 村莊床' + (s.villageBedDist >= 999 ? '未見' : Math.round(s.villageBedDist) + '格') }
}
function envTaskScoreDecision (s) {
  const outdoorPenalty = (s.secondsToSpawn < 300 ? 40 : 0) + (s.hp < 12 ? 30 : 0) + (s.hostileDist <= 12 ? 50 : 0) + (s.inWater ? 60 : 0)
  const bed = bedOpportunityDecision(s)
  const rows = [
    { id: 'collectFood', score: (s.cooked < 4 ? 60 : s.cooked < 8 ? 35 : 5) + (s.animalsDist <= 32 ? 20 : 0) + (s.rawFood > 0 ? 25 : 0) + (s.farm ? 15 : 0) - outdoorPenalty, reason: '熟食' + s.cooked + '/8 動物' + (s.animalsDist >= 999 ? '無' : Math.round(s.animalsDist) + '格') },
    { id: 'starterBase', score: s.homeBuild ? s.homeBuild.score : ((s.starterDone ? -20 : 40) + (s.buildOk ? 20 : -30) - outdoorPenalty), reason: s.homeBuild ? ('蓋家權衡:' + s.homeBuild.reason) : (s.starterDone ? '基地已完成' : '小基地未完成') }, // HOME_BUILD_V1
    { id: 'chestStore', score: (s.needsStorage ? 45 : 0) + (s.chestKnown ? 10 : 0) + (s.reserve ? s.reserve.depositScore : 0), reason: s.reserve ? ('備料存箱調節' + s.reserve.depositScore + ' ' + s.reserve.summary) : (s.needsStorage ? '多餘物資存箱' : '無儲物壓力') }, // RESERVE_STOCK_V1
    { id: 'respawnChest', score: s.respawnChest ? s.respawnChest.score : 0, reason: s.respawnChest ? s.respawnChest.reason : '重生錨點未學' }, // RESPAWN_CHEST_V1
    { id: 'mineIron', score: (s.ironDone ? -20 : s.ironReady ? 65 : 15) + (s.ironDist <= 24 ? 25 : 0) + (s.reserve ? s.reserve.items.iron.score * 0.5 : 0) - outdoorPenalty, reason: s.reserve ? ('鐵備料' + s.reserve.items.iron.total + '/' + s.reserve.items.iron.effTarget) : (s.ironDone ? '鐵器齊' : '鐵盾鐵甲主線') }, // RESERVE_STOCK_V1
    { id: 'mineStone', score: (s.reserve ? s.reserve.items.stone.score : 0) - outdoorPenalty, reason: s.reserve ? ('石材備料' + s.reserve.items.stone.total + '/' + s.reserve.items.stone.effTarget) : '石材' }, // RESERVE_STOCK_V1
    { id: 'craftTorches', score: (s.reserve ? s.reserve.items.torch.score * 0.8 : 0) - outdoorPenalty * 0.5, reason: s.reserve ? ('火把備料' + s.reserve.items.torch.total + '/' + s.reserve.items.torch.effTarget) : '火把' }, // RESERVE_STOCK_V1
    { id: 'mineCoal', score: (s.torches < 8 ? 35 : 0) + (s.reserve ? s.reserve.items.coal.score * 0.7 : 0) - outdoorPenalty, reason: s.reserve ? ('煤備料' + s.reserve.items.coal.total + '/' + s.reserve.items.coal.effTarget + ' 火把' + s.torches) : '火把' + s.torches }, // RESERVE_STOCK_V1
    { id: 'gatherWood', score: (s.planks < 8 ? 30 : 5) + (s.reserve ? s.reserve.items.wood.score * 0.8 : 0) - outdoorPenalty, reason: s.reserve ? ('木材備料' + s.reserve.items.wood.total + '/' + s.reserve.items.wood.effTarget + ' 木板' + s.planks) : '木板' + s.planks }, // RESERVE_STOCK_V1
    { id: 'getWoolBed', score: bed.done ? -20 : bedHomeDecision(s).score, reason: bedHomeDecision(s).reason }, // BED_HOME_V1
    { id: 'explore', score: 20 - outdoorPenalty, reason: 'NO_THRESHOLD 探索評分參與' }
  ]
  return rows.sort((a, b) => b.score - a.score)
}
function bedOpportunitySnapshot () {
  let sheepDist = 999; let animalsDist = 999
  try { for (const e of Object.values(bot.entities || {})) { if (!e || !e.position || !e.name) continue; const d = e.position.distanceTo(bot.entity.position); if (ANIMALS.includes(e.name) && !isBabyAnimal(e)) animalsDist = Math.min(animalsDist, d); if (e.name === 'sheep' && !isBabyAnimal(e)) sheepDist = Math.min(sheepDist, d) } } catch {}
  const woolByColor = {}; for (const i of inv()) if (i.name.endsWith('_wool')) woolByColor[i.name] = (woolByColor[i.name] || 0) + i.count
  // 村莊床掃描限頻15秒,避免planQueue高頻findBlocks阻塞
  if (Date.now() - (globalThis.__villageBedScanAt || 0) > 15000) { globalThis.__villageBedScanAt = Date.now(); globalThis.__villageBedDist = 999
    try { const ids = Object.keys(bot.registry.blocksByName).filter(n => n.endsWith('_bed')).map(n => bot.registry.blocksByName[n].id); const found = bot.findBlocks({ matching: ids, maxDistance: 48, count: 1 }); if (found && found[0]) { globalThis.__villageBedDist = bot.entity.position.distanceTo(found[0]); globalThis.__villageBedPos = { x: found[0].x, y: found[0].y, z: found[0].z } } else globalThis.__villageBedPos = null } catch {} }
  const r = nightRisk(); const reserve = foodReserve()
  return { hasBed: inv().some(i => i.name.endsWith('_bed')) && !!memory.bed || !!memory.bed, bedItem: inv().some(i => i.name.endsWith('_bed')),
    woolSameColor: Math.max(0, ...Object.values(woolByColor)), sheepDist, animalsDist, villageBedDist: globalThis.__villageBedDist ?? 999,
    hp: bot.health, food: bot.food, secondsToSpawn: r.secondsToSpawn, hostileDist: (() => { const h = nearestHostile(32); return h ? bot.entity.position.distanceTo(h.position) : 999 })(),
    inWater: physicallyInWater(), cooked: reserve.carryCooked, rawFood: reserve.carryRaw, farm: !!memory.farm,
    starterDone: !!(memory.starterBase && memory.starterBase.done), buildOk: bot.health >= 10 && r.canWork && r.secondsToSpawn > 60, // BOLD 基地施工hp15->10
    needsStorage: typeof needsStorage === 'function' && needsStorage(), chestKnown: has('chest') || !!memory.chest, homeBuild: (() => { try { return homeBuildInfo() } catch { return null } })(), // HOME_BUILD_V1 respawnChest: (typeof respawnChestInfo === 'function' ? respawnChestInfo() : null), // RESPAWN_CHEST_V1
    ironDone: ironGearDone(), ironReady: typeof ironReady === 'function' && ironReady(), ironDist: 999,
    torches: count('torch'), planks: countAny(PLANKS), reserve: (typeof reserveStock === 'function' ? reserveStock() : null), // RESERVE_STOCK_V1
    hasPlacedBed: !!memory.bed, isNight: isNight(), villageBedPos: globalThis.__villageBedPos || null,
    anchors: bedAnchors() }
}
function bedOpportunity () { return bedOpportunityDecision(bedOpportunitySnapshot()) }
// BED_HOME_V1(2026-12-15):有床物品/同色羊毛>=3合成床後,不再只等夜間身旁放床。
// agent 連續權衡:回 starterBase/home/base 安放+睡/設重生+記錄,vs 就地睡,vs 帶著延後,
// vs 路過村莊床,vs 順路羊;距離/晝夜/刷怪預留/hp/敵對/食物都是成本資訊,無硬門檻、不遠征找羊。
function bedAnchors () {
  const out = []
  const add = (kind, pos, value) => { if (pos && Number.isFinite(pos.x)) out.push({ kind, pos: { x: pos.x, y: pos.y, z: pos.z }, value,
    dist: bot.entity ? Math.round(bot.entity.position.distanceTo(new Vec3(pos.x, pos.y, pos.z))) : 999 }) }
  add('starterBase', memory.starterBase && memory.starterBase.site, 92)
  add('home', memory.places && memory.places.home, 78)
  add('base', memory.base, 72)
  return out.sort((a, b) => (b.value - b.dist * 0.55) - (a.value - a.dist * 0.55))
}
function recordBed (pos, source) { // BED_HOME_V1:memory.bed 與 places.bed 永遠同步
  if (!pos || !Number.isFinite(pos.x)) return null
  const bed = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) }
  memory.bed = bed
  memory.places = memory.places || {}
  memory.places.bed = { ...bed, seenAt: Date.now(), stale: false, source: source || 'placed' }
  const site = memory.starterBase && memory.starterBase.site
  if (site && Math.abs(bed.x - site.x) <= 2 && Math.abs(bed.z - site.z) <= 2 && Math.abs(bed.y - site.y) <= 2) {
    memory.starterBase.checklist = memory.starterBase.checklist || {}
    memory.starterBase.checklist.bed = true
  }
  saveMemory()
  log('[床安放] 記錄重生床', JSON.stringify(bed), '來源', source || 'placed', 'places.bed已同步')
  return bed
}
function bedHomeDecision (s) { // 純函式:候選評分取最高,成本連續計入不設門檻
  const risks = []
  if (s.inWater) risks.push('水中')
  if (s.hostileDist <= 12) risks.push('敵對' + Math.round(s.hostileDist) + '格')
  if (s.hp <= 8) risks.push('hp' + Math.round(s.hp))
  if (s.secondsToSpawn < 180) risks.push('距刷怪' + Math.round(s.secondsToSpawn) + 's')
  if (s.hasPlacedBed) return { action: 'done', score: 100, risks, candidates: [], reason: '已有安放床/重生點' }
  const riskPenalty = (s.inWater ? 45 : 0) + (s.hostileDist <= 12 ? (12 - s.hostileDist) * 3 : 0) + (s.hp <= 8 ? 18 : 0)
  const anchors = (s.anchors || []).map(a => {
    const travelSec = a.dist / 4 // 步行/疾跑混合約4格/s,只是成本估計
    const duskPenalty = s.isNight ? Math.min(30, a.dist * 0.25) : Math.max(0, travelSec + 30 - s.secondsToSpawn) * 0.5
    return { ...a, score: Math.round(a.value - a.dist * 0.55 - duskPenalty - riskPenalty * 0.5) }
  }).sort((a, b) => b.score - a.score)
  const best = anchors[0] || null
  const cand = []
  if (s.bedItem && best) cand.push({ action: 'place_at_anchor', anchorKind: best.kind, anchorDist: best.dist, score: best.score, reason: '有床物品,回' + best.kind + '(' + best.dist + '格)安放設重生' })
  if (s.bedItem) cand.push({ action: 'sleep_here', score: Math.round((s.isNight ? 72 : 24) - riskPenalty), reason: s.isNight ? '夜間就地放床睡覺跳夜' : '白天就地放床設重生(基地太遠/風險高時)' })
  if (!s.bedItem && s.woolSameColor >= 3 && best) cand.push({ action: 'craft_then_place', anchorKind: best.kind, anchorDist: best.dist, score: best.score - 4, reason: '同色羊毛' + s.woolSameColor + '合成床後回' + best.kind + '安放' })
  if (!s.bedItem && s.woolSameColor >= 3) cand.push({ action: 'craft_then_place', anchorKind: null, anchorDist: null, score: Math.round((s.isNight ? 66 : 34) - riskPenalty), reason: '同色羊毛合成床就地安放' })
  if (!s.bedItem && s.villageBedDist < 999) cand.push({ action: 'village_bed', mode: s.isNight ? 'sleep' : (best ? 'carry_home' : 'use_in_place'),
    score: Math.round(68 - s.villageBedDist * 0.7 - riskPenalty * 0.5), reason: '路過村莊床' + Math.round(s.villageBedDist) + '格:' + (s.isNight ? '先睡設重生' : best ? '挖起帶回基地安放' : '就地設重生記錄') })
  if (!s.bedItem && s.woolSameColor < 3 && s.sheepDist < 999) cand.push({ action: 'sheep_opportunistic', score: Math.round(52 - s.sheepDist * 0.55 - riskPenalty * 0.5),
    reason: '順路羊' + Math.round(s.sheepDist) + '格(遠則評分輸給食物/基地,不遠征)' })
  cand.push({ action: 'defer', score: Math.round(28 + (s.cooked < 4 ? 14 : 0) + (s.hp <= 8 ? 10 : 0)), reason: '先食物/基地/保命,床機會再做(熟食' + s.cooked + ')' })
  cand.sort((a, b) => b.score - a.score)
  const top = cand[0]
  return { ...top, risks, candidates: cand, anchors, reason: top.reason + (risks.length ? ' 風險:' + risks.join(';') : '') }
}
function bedHomeInfo () { // 2秒快取+背包簽名失效,避免planQueue/state高頻掃描;合成床後立即重判
  const sig = inv().filter(i => i.name.endsWith('_bed') || i.name.endsWith('_wool')).map(i => i.name + 'x' + i.count).join(',') + '|' + JSON.stringify(memory.bed || null)
  const c = globalThis.__bedHomeCache
  if (c && c.sig === sig && Date.now() - c.at < 2000) return c.dec
  const dec = bedHomeDecision(bedOpportunitySnapshot())
  globalThis.__bedHomeCache = { sig, at: Date.now(), dec }
  return dec
}
async function setRespawnByBed (bedBlock, source) { // 夜間睡覺跳夜;白天右鍵床設重生點
  if (!bedBlock) return false
  recordBed(bedBlock.position, source)
  try {
    await gotoNear(bedBlock.position, 2, 15000)
    if (isNight()) {
      await withTimeout(bot.sleep(bedBlock), 15000, '床安放睡覺')
      for (let i = 0; i < 24 && isNight(); i++) await sleep(1000)
      log('[床安放] 睡床完成 time=', bot.time && bot.time.timeOfDay, '重生點=', JSON.stringify(memory.bed))
      return !isNight()
    }
    await lookAtSmooth(bedBlock.position.offset(0.5, 0.4, 0.5))
    await bot.activateBlock(bedBlock) // 白天使用床:設定重生點(不睡覺)
    log('[床安放] 白天右鍵床設重生點', JSON.stringify(memory.bed))
    return true
  } catch (e) { log('[床安放] 睡/設重生失敗(床已記錄,下次夜間再睡)', e.message); return false }
}
async function placeBedAtAnchor (anchor) { // 回 starterBase/home/base 安放;失敗回false交權衡改就地/延後
  const bedItem = inv().find(i => i.name.endsWith('_bed'))
  if (!bedItem || !anchor) return false
  const a = new Vec3(anchor.pos.x, anchor.pos.y, anchor.pos.z)
  setGoal('回' + anchor.kind + '安放床設重生')
  log('[床安放] 前往', anchor.kind, a.toString(), '距', Math.round(bot.entity.position.distanceTo(a)), '床=', bedItem.name)
  await gotoNear(a, 2, Math.max(30000, Math.min(150000, bot.entity.position.distanceTo(a) * 1500)))
  if (bot.entity.position.distanceTo(a) > 10) { log('[床安放] 未抵達', anchor.kind, '剩距', Math.round(bot.entity.position.distanceTo(a))); return false }
  const spots = anchor.kind === 'starterBase'
    ? [[-1, 0], [-1, -1], [0, -1], [1, 0], [-1, 1], [0, 1], [1, 1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, -1]]
  for (const [dx, dz] of spots) {
    const t = a.offset(dx, 0, dz)
    const cur = bot.blockAt(t)
    if (cur && cur.name.endsWith('_bed')) { log('[床安放]', anchor.kind, '已有床', t.toString()); return setRespawnByBed(cur, 'anchor:' + anchor.kind) || !!memory.bed }
    const below = bot.blockAt(t.offset(0, -1, 0))
    if (!isReplaceable(cur) || !below || below.boundingBox !== 'block') continue
    if (bot.entity.position.distanceTo(t) > 4) await gotoNear(t, 2, 20000)
    if (await placeAt(t, bedItem.name)) {
      const placed = bot.blockAt(t)
      const bedBlock = placed && placed.name.endsWith('_bed') ? placed
        : findBlocks([bedItem.name], 4, 4).map(pt => bot.blockAt(pt)).find(b => b && b.name.endsWith('_bed'))
      if (bedBlock) { await setRespawnByBed(bedBlock, 'anchor:' + anchor.kind); return !!memory.bed }
    }
  }
  log('[床安放]', anchor.kind, '附近無可放床格/放置失敗,保留床物品再權衡')
  return false
}
async function placeBedBeside (source) {
  const bedItem = inv().find(i => i.name.endsWith('_bed'))
  if (!bedItem) return false
  const p = bot.entity.position.floored()
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2], [1, 0], [0, 1]]) {
    const t = p.offset(dx, 0, dz)
    const below = bot.blockAt(t.offset(0, -1, 0))
    if (!isReplaceable(bot.blockAt(t)) || !below || below.boundingBox !== 'block') continue
    if (await placeAt(t, bedItem.name)) {
      const bedBlock = findBlocks([bedItem.name], 5, 4).map(pt => bot.blockAt(pt)).find(b => b && b.name.endsWith('_bed'))
      if (bedBlock) { await setRespawnByBed(bedBlock, source || 'beside'); return !!memory.bed }
    }
  }
  return false
}
async function ensureBedHome (context) { // BED_HOME_V1 主入口:getWoolBed/mainLoop 共用
  if (memory.bed) { if (!(memory.places && memory.places.bed)) recordBed(memory.bed, 'sync'); return true }
  if (Date.now() < (globalThis.__bedHomeFailUntil || 0)) { globalThis.__policyCancel = true; return false }
  for (let round = 0; round < 3 && !memory.bed; round++) {
    const snap = bedOpportunitySnapshot()
    const dec = bedHomeDecision(snap)
    log('[床安放判斷]', context || '', dec.action, '評分', dec.score, dec.reason,
      '候選', dec.candidates.map(c => c.action + ':' + c.score).join(','))
    if (dec.action === 'done') return true
    if (dec.action === 'defer') { globalThis.__policyCancel = true; return false }
    if (dec.action === 'craft_then_place' && !snap.bedItem) {
      await ensureBasics() // 同色羊毛3+木板3合成床(ensureBasics既有配方路徑)
      if (!inv().some(i => i.name.endsWith('_bed'))) { log('[床安放] 羊毛合成床未成(缺木板/工作台),先補料'); globalThis.__bedHomeFailUntil = Date.now() + 120000; globalThis.__policyCancel = true; return false }
      continue // 下一輪重新權衡安放位置
    }
    if (dec.action === 'place_at_anchor' || dec.action === 'craft_then_place') {
      const anchor = dec.anchors && dec.anchors.find(a => a.kind === dec.anchorKind)
      if (anchor && await placeBedAtAnchor(anchor)) return true
      if (isNight() && await placeBedBeside('anchor-fallback-night')) return true
      log('[床安放] 回基地安放未成,保留床物品稍後再權衡(不就地亂放白天床)')
      globalThis.__bedHomeFailUntil = Date.now() + 120000; globalThis.__policyCancel = true; return false
    }
    if (dec.action === 'sleep_here') {
      if (await placeBedBeside('beside')) return true
      globalThis.__bedHomeFailUntil = Date.now() + 60000; return false
    }
    if (dec.action === 'village_bed') {
      const vp = snap.villageBedPos
      if (!vp) { globalThis.__policyCancel = true; return false }
      const vt = new Vec3(vp.x, vp.y, vp.z)
      setGoal('路過村莊床機會型取得')
      await gotoNear(vt, 2, 60000)
      const vb = bot.blockAt(vt)
      if (!vb || !vb.name.endsWith('_bed')) { log('[床安放] 村莊床已不在', vt.toString()); globalThis.__policyCancel = true; return false }
      if (dec.mode === 'carry_home') {
        const okDig = await digBlock(vb, ['iron_axe', 'stone_axe', 'wooden_axe', 'iron_pickaxe', 'stone_pickaxe'])
        if (okDig) { await collectDrops(8); log('[床安放] 村莊床挖起帶走,身上床=', inv().filter(i => i.name.endsWith('_bed')).length); continue }
        log('[床安放] 村莊床挖起失敗,改就地設重生記錄')
      }
      await setRespawnByBed(vb, 'village')
      return !!memory.bed
    }
    if (dec.action === 'sheep_opportunistic') {
      const wool0 = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      await hunt('sheep') // 只有評分贏過食物/基地的順路羊才獵,不遠征
      const wool1 = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      if (wool1 > wool0) { await ensureBasics(); continue }
      globalThis.__policyCancel = true; return false
    }
    return false
  }
  return !!memory.bed
}
// NIGHT_MINE_V1 環境判斷夜挖(2026-12-15使用者:晚上為什麼不挖礦):舊門疊三層(tier2 hp16/food16/熟食2/火把8/盾甲+食物門熟食>=4+staircase hp12),hp6.7/food0封閉庇護內也整夜乾等。
// 分級:full=健康有火把階梯挖鐵;cautious=低血/無食但已封閉地下、有鎬、無近敵,只挖庇護內安全階梯/水平隧(限深限距、保留退路、hp再降即停);no=hp<=4/無鎬/近敵/水中低氧/未封閉地表/鎬快斷/近天亮回程。
function nightMineDecision (s) { // NO_THRESHOLD:夜挖門全刪,風險供判斷
  const risks = []
  if (!s.hasPick) risks.push('無鎬挖石慢/礦無掉落')
  if (!s.enclosed) risks.push('未封閉地表')
  if (s.hostileDist <= 6) risks.push('敵對近')
  if (s.inWater || s.oxygen < 18) risks.push('水中/低氧')
  if (s.hp <= 2) risks.push('hp極低')
  const full = s.hp >= 8 && (s.food >= 4 || s.cooked >= 1 || s.hp >= 14)
  return { ok: true, mode: full ? 'full' : 'cautious', blockers: [], risks, maxDepthBelowAnchor: 16, maxTunnelDist: 32, budgetMin: 12, reason: 'NO_THRESHOLD 夜挖由 agent 判斷,風險:' + (risks.join(';') || '無') }
}
function nightMineSnapshot () {
  const pick = inv().find(i => i.name.endsWith('_pickaxe'))
  const tod = bot.time ? bot.time.timeOfDay : 18000
  return { hp: bot.health, food: bot.food, cooked: foodReserve().carryCooked, hasPick: !!pick, pickDurability: pick && pick.durability != null ? pick.durability : null, torches: count('torch'), coal: count('coal') + count('charcoal'), enclosed: (() => { try { return isEnclosedNow() || bot.entity.position.y <= 62 } catch { return false } })(), hostileDist: (() => { const h = nearestHostile(24); return h ? bot.entity.position.distanceTo(h.position) : 99 })(), inWater: physicallyInWater(), oxygen: bot.oxygenLevel ?? 20, minsToDawn: isNight() ? Math.max(0, (23500 - tod) / 1000 * 50 / 60) : 99 }
}
function nightMine () { return nightMineDecision(nightMineSnapshot()) }
// BOLD_PROGRESS_V1(2026-12-15使用者:大膽一點推進,不要什麼都保守):全面放寬保守門檻,保守只留保命底線
// (保命反射/氧氣/水岸/creeper<10/低血hp<=8撤退/存箱備份)。失敗換策略不退回乾等:夜間挖礦/夜行/狩獵換區。
function boldDecision (s) {
  const blockers = [] // NO_THRESHOLD
  const risks = []
  if (s.hp <= 8) risks.push('hp低')
  if (s.inWater && s.oxygen <= 12) risks.push('低氧')
  if (s.creeperDist < 10) risks.push('creeper近')
  const stage = !s.hasStonePick ? 'stone_tools' : s.cooked < 2 ? 'food' : !s.ironDone ? 'iron' : !s.diamondPick ? 'diamond_enchant' : 'nether'
  const nextTask = blockers.length ? 'survive' : stage === 'stone_tools' ? 'craftChain' : stage === 'food' ? 'collectFood' : stage === 'iron' ? 'mineIron' : stage === 'diamond_enchant' ? 'staircaseMine' : 'netherPrep'
  return { mode: 'no_threshold', stage, nextTask, blockers, risks, nightField: true, nightMine: true, gates: {} } // NO_THRESHOLD
}
function boldSnapshot () { const r = foodReserve(); let creeperDist = 999; try { for (const e of Object.values(bot.entities || {})) if (e && e.name === 'creeper' && e.position) creeperDist = Math.min(creeperDist, e.position.distanceTo(bot.entity.position)) } catch {}
  return { hp: bot.health, food: bot.food, cooked: r.carryCooked, hasStonePick: has('stone_pickaxe'), ironDone: ironGearDone(), diamondPick: has('diamond_pickaxe'),
    inWater: physicallyInWater(), oxygen: bot.oxygenLevel ?? 20, creeperDist, nightTier: (() => { try { return nightCapability().tier } catch { return 0 } })(), nightMineOk: (() => { try { return nightMine().ok } catch { return false } })() } }
function boldProgress () { return boldDecision(boldSnapshot()) }

// HOME_BUILD_V1(2026-12-15使用者:是不是應該蓋家存放物資放床):家=存放物資/床/工作台熔爐/農場的生活圈錨點,
// 不是裝飾工程。agent 連續權衡:回選址續建 vs 就地備料 vs 先食物 vs 延後;距離/晝夜/敵對/hp/食物/建材/
// 缺件(牆屋頂門床箱)/農場箱子鄰近價值都是成本收益資訊,無01門檻、不因熟食未滿就永遠不蓋家。
function homeBuildDecision (s) { // 純函式供單測
  if (s.done) return { action: 'done', score: 100, candidates: [], missing: [], reason: '家已完成:牆屋頂門家具齊,維護存箱/農場/床' }
  const missing = []
  if (!s.walls) missing.push('牆' + (s.wallsSolid ?? '?') + '/46')
  if (!s.roof) missing.push('屋頂' + (s.roofSolid ?? '?') + '/25')
  if (!s.door) missing.push('門')
  if (!s.table) missing.push('工作台')
  if (!s.furnace) missing.push('熔爐')
  if (!s.chest) missing.push('箱子')
  if (!s.bed) missing.push('床')
  if (!s.torch) missing.push('火把')
  if (!s.farm) missing.push('農場')
  const risk = (s.inWater ? 40 : 0) + (s.hostileDist <= 12 ? (12 - s.hostileDist) * 4 : 0) +
    (s.hp <= 8 ? 22 : s.hp <= 12 ? 8 : 0) + (s.food <= 4 ? 14 : 0) +
    (s.isNight ? 26 : Math.max(0, 240 - s.secondsToSpawn) * 0.12)
  const travel = Math.min(45, (s.siteDist ?? 999) * 0.45)
  const value = 34 + missing.length * 5 + (!s.bed ? 10 : 0) + (!s.chest ? 8 : 0) +
    (!s.door || !s.roof ? 12 : 0) + (s.farmNear ? 8 : 0) + (s.chestNear ? 6 : 0) +
    Math.min(14, (s.materials || 0) * 0.35) + (s.cooked >= 2 ? 6 : 0)
  const buildScore = Math.round(value - travel - risk)
  const gatherScore = Math.round(30 + Math.max(0, 40 - (s.materials || 0)) * 0.5 - risk * 0.7 - Math.min(20, (s.siteDist ?? 999) * 0.15))
  const foodScore = Math.round((s.cooked < 2 ? 52 : s.cooked < 4 ? 38 : 16) + (s.food <= 6 ? 16 : 0) - risk * 0.4)
  const deferScore = Math.round(24 + risk * 0.8 + (s.isNight ? 18 : 0))
  const cand = [
    { action: 'build_home', score: buildScore, reason: '回選址續建缺件:' + (missing.join('、') || '收尾') + ' 距' + Math.round(s.siteDist ?? 999) + '格 建材' + (s.materials || 0) },
    { action: 'gather_materials', score: gatherScore, reason: '先備建材/門料再回選址,建材' + (s.materials || 0) },
    { action: 'food_first', score: foodScore, reason: '先食物:熟食' + s.cooked + ' 飽食' + s.food },
    { action: 'defer', score: deferScore, reason: '風險/夜間延後施工,先庇護或保命' }
  ].sort((a, b) => b.score - a.score)
  const top = cand[0]
  return { ...top, candidates: cand, missing, stage: s.stage || null,
    reason: top.reason + ' | 家價值' + Math.round(value) + ' 路程成本' + Math.round(travel) + ' 風險' + Math.round(risk) }
}
function homeBuildInfo () {
  const sb = (memory.starterBase && typeof memory.starterBase === 'object') ? memory.starterBase : {}
  const c = sb.checklist || {}
  const site = sb.site || null
  const distTo = pos => (pos && bot.entity) ? bot.entity.position.distanceTo(new Vec3(pos.x, pos.y, pos.z)) : 999
  const r = nightRisk(); const reserve = foodReserve()
  const dec = homeBuildDecision({
    done: !!sb.done, stage: sb.stage, walls: !!c.walls, roof: !!c.roof, door: !!c.door,
    table: !!c.table, furnace: !!c.furnace, chest: !!c.chest, bed: !!c.bed || !!memory.bed,
    torch: !!c.torch, farm: !!memory.farm, wallsSolid: sb.wallsSolid, roofSolid: sb.roofSolid,
    siteDist: site ? distTo(site) : 999, materials: (typeof sbMatCount === 'function' ? sbMatCount() : 0),
    hp: bot.health, food: bot.food, cooked: reserve.carryCooked, isNight: isNight(),
    secondsToSpawn: r.secondsToSpawn, inWater: physicallyInWater(),
    hostileDist: (() => { const h = nearestHostile(32); return h ? bot.entity.position.distanceTo(h.position) : 999 })(),
    farmNear: !!(site && memory.farm && Math.hypot(memory.farm.x - site.x, memory.farm.z - site.z) <= 40),
    chestNear: !!(site && memory.chest && Math.hypot(memory.chest.x - site.x, memory.chest.z - site.z) <= 48)
  })
  return { ...dec, site, checklist: c, wallsSolid: sb.wallsSolid ?? null, roofSolid: sb.roofSolid ?? null }
}
function envTaskScores () { return envTaskScoreDecision(bedOpportunitySnapshot()) }
function exploreGotoMs (dist) { const r = nightRisk(); const base = dist <= 20 ? 20000 : 35000; if (r.secondsToSpawn >= 300) return base; return Math.max(8000, Math.min(base, (r.secondsToSpawn - r.leadSeconds - 10) * 1000)) } // audit1525
let lastExploreAng = null
const recentExplorePts = []
function foodPlainsAngle () { // SURVIVAL_B_V2:森林/丘陵48格零動物,換區朝草地/短草多、樹冠水少方向
  try {
    const p = bot.entity.position; let best = null
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4; let score = 0
      for (const d of [16, 28, 40]) {
        const cx = Math.floor(p.x + Math.cos(a) * d); const cz = Math.floor(p.z + Math.sin(a) * d)
        for (let gy = Math.floor(p.y) + 16; gy > p.y - 16; gy--) { const b = bot.blockAt(new Vec3(cx, gy, cz)); if (!b || b.name === 'air' || b.name === 'cave_air') continue; if (b.name === 'grass_block') score += 3; else if (['short_grass','tall_grass','fern'].includes(b.name)) score += 2; else if (b.name.endsWith('_leaves')) score -= 2; else if (['water','lava'].includes(b.name)) score -= 4; break }
      }
      for (const e of Object.values(bot.entities || {})) if (e && ANIMALS.includes(e.name) && e.position) { const ea = Math.atan2(e.position.z - p.z, e.position.x - p.x); let dd = Math.abs(ea - a); if (dd > Math.PI) dd = Math.PI * 2 - dd; if (dd < Math.PI / 4) score += 10 }
      if (!best || score > best.score) best = { a, score }
    }
    log('[食物換區] 草原方向評分最佳', best ? best.score : '?', '角度', best ? Math.round(best.a * 180 / Math.PI) : '?')
    return best && best.score > 0 ? best.a : null
  } catch { return null }
}
async function explore (dist = 24, preferAng = null, purpose = 'relocate', toolsExempt = false) {
  { const _g = exploreGate(purpose, 'explore()', toolsExempt); log('[探索] NO_THRESHOLD', purpose, '距離', dist, '風險:', _g.risks.join(';') || '無') }
  // NO_THRESHOLD:探索夜間/回程限距門刪除
  // NO_THRESHOLD:低血探索門刪除
  if (bot.health < 8) { // 審計2155 P0死鎖:hp3.4/food17無食物,探索被禁→找不到樹/食物→永遠不回血,原地3秒一輪空轉。白天無敵對時改短距離謹慎探索找樹/食物
    if (nearestHostile(16)) { log('[探索取消] 低血量且敵對接近 hp=' + bot.health.toFixed(1)); return false }
    const cap = bot.health < 4 ? 12 : 20; if (dist > cap) { log('[低血謹慎探索] hp=' + bot.health.toFixed(1), '距離上限' + cap); dist = cap }
  }
  const todE = bot.time ? bot.time.timeOfDay : 6000
  const bedDistE = memory.bed ? bot.entity.position.distanceTo(new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)) : 0
  let towardBedAng = null
  if (nightRisk().level === 'dusk' && bedDistE > 40) { // 黃昏光照安全可續作,但離床遠只朝床方向短距移動,保留回程預留
    towardBedAng = Math.atan2(memory.bed.z - bot.entity.position.z, memory.bed.x - bot.entity.position.x)
    if (dist > 24) dist = 24
    log('[探索] 午後離床', Math.round(bedDistE), '格,改朝床方向移動', dist, '格不遠行')
  }
  if (todE > 7000 && nightRisk().secondsToSpawn < 300 && bedDistE > 56 && dist > 20) { log('[探索] 距刷怪<5分鐘且離床遠,距離上限20'); dist = 20 }
  setGoal(purpose === 'filler' ? '短距探索(生活圈成立)' : '定向換區找資源') // EXPLORE_DEPRIORITIZE_V1:不再以探索周遭為目標
  const p = bot.entity.position
  // 方向遲滯:沿用上次探索方向±60度,避免隨機角度造成來回折返(使用者反映畫面回溯)
  let ang = towardBedAng !== null ? towardBedAng : preferAng !== null ? preferAng : lastExploreAng === null ? Math.random() * Math.PI * 2 : lastExploreAng + (Math.random() - 0.5) * (Math.PI * 2 / 3) // SURVIVAL_B_V2
  // 審計1355 死亡#40:hp0.7 explore 目標欄水下地面 y60 與自身 y63 差3未觸發避崖,
  // 連續3次走入水面 escapeWater 循環後死於水中;天亮 hp20 explore 43格入水被 drowned 打到17.5。
  // 目標欄與中點欄任一有水/熔岩(自身高度+2往下掃)即換方向,不分血量。
  const wetColumn = (cx, cz) => {
    for (let gy = Math.floor(p.y) + 2; gy > p.y - 8; gy--) { const gb = bot.blockAt(new Vec3(Math.floor(cx), gy, Math.floor(cz))); if (gb && (gb.name === 'water' || gb.name === 'lava')) return gb.name; if (gb && gb.boundingBox === 'block') return null }
    return null
  }
  let dirBad = true
  for (let round = 0; round < 2 && dirBad; round++) {
    for (let tries = 0; tries < 6; tries++) {
      const tx = p.x + Math.cos(ang) * dist; const tz = p.z + Math.sin(ang) * dist
      // 審計2155:探索往懸崖/海邊 GoalNearXZ 不看高度,y78→63 摔到 hp0.19。目標欄地面低於自身6格以上換方向(區塊未載入則不擋)
      let groundY = null
      for (let gy = Math.floor(p.y) + 24; gy > p.y - 24; gy--) { const gb = bot.blockAt(new Vec3(Math.floor(tx), gy, Math.floor(tz))); if (gb && gb.boundingBox === 'block') { groundY = gy; break } }
      // 審計2225 死亡#6:hp2.35 低血探索連續爬山 y85->127 摔死;避崖只看下墜不看陡升。低血目標高低差收緊
      const dropLim = bot.health < 8 ? 3 : 6; const climbLim = bot.health < 8 ? 3 : 8
      const cliff = groundY !== null && (groundY < p.y - dropLim || groundY > p.y + climbLim)
      let wet = wetColumn(tx, tz) || wetColumn((p.x + tx) / 2, (p.z + tz) / 2)
      if (!wet) { const _steps = Math.max(2, Math.floor(dist / 6)); for (let _i = 1; _i < _steps && !wet; _i++) wet = wetColumn(p.x + (tx - p.x) * _i / _steps, p.z + (tz - p.z) * _i / _steps) } // audit1255死亡#67:只查目標/中點,路徑中段入水y61溺死;沿線每6格採樣
      const _sb = memory.shoreBlacklist; const shoreBad = !!(_sb && _sb.until > Date.now() && Math.hypot(tx - _sb.x, tz - _sb.z) < 20 && Math.hypot(p.x - _sb.x, p.z - _sb.z) >= 12) // audit1555:已離岸12格後不准探索回黑名單水岸
      if (shoreBad) log('[探索避水岸黑名單] 目標近上岸黑名單', _sb.x, _sb.z, '換方向')
      if (cliff) log('[探索避崖/陡升] 目標地面 y=' + groundY, '自身 y=' + p.y.toFixed(0), 'hp=' + bot.health.toFixed(1), '換方向')
      if (wet) log('[探索避水] 目標/中點欄有', wet, 'hp=' + bot.health.toFixed(1), '換方向不入水')
      dirBad = cliff || !!wet || shoreBad
      if (!dirBad && !recentExplorePts.some(q => Math.hypot(q.x - tx, q.z - tz) < dist * 0.7)) { dirBad = false; break }
      if (!dirBad && tries === 5) { dirBad = false; break } // 只有近期點重疊:用最後已檢查方向,不用未檢查的下一方向
      dirBad = true
      ang += Math.PI / 3
    }
    if (dirBad && dist > 10) { dist = Math.max(8, Math.ceil(dist / 2)); log('[探索避水/崖] 全方向不佳,距離縮短為', dist, '再試') }
  }
  if (dirBad) log('[探索] NO_THRESHOLD 周遭水/崖資訊')
  lastExploreAng = ang
  recentExplorePts.push({ x: p.x, z: p.z }); if (recentExplorePts.length > 6) recentExplorePts.shift()
  const x = Math.floor(p.x + Math.cos(ang) * dist)
  const z = Math.floor(p.z + Math.sin(ang) * dist)
  log('[探索] 前往', x, z)
  const startPos = p.clone()
  // audit1055 P1:45-55格單一GoalNearXZ pathfinder常Took to long決定路徑失敗,explore移動3.8<30零進展且pending四任務輪轉;改16格分段waypoint,每段重查水/敵對/反射,段移動<2格即停換向
  const segmentedExploreGoto = async (angUse, distUse) => {
    const fx = bot.entity.position.x + Math.cos(angUse) * distUse; const fz = bot.entity.position.z + Math.sin(angUse) * distUse
    let guard = 0
    while (guard++ < 6) {
      const dx = fx - bot.entity.position.x; const dz = fz - bot.entity.position.z; const rem = Math.hypot(dx, dz)
      if (rem <= 4) break
      const seg = Math.min(16, rem); const wx = Math.floor(bot.entity.position.x + dx / rem * seg); const wz = Math.floor(bot.entity.position.z + dz / rem * seg)
      { let _wetSeg = wetColumn(wx, wz); if (!_wetSeg) { const _sx = bot.entity.position.x, _sz = bot.entity.position.z; for (let _i = 1; _i < 3 && !_wetSeg; _i++) _wetSeg = wetColumn(_sx + (wx - _sx) * _i / 3, _sz + (wz - _sz) * _i / 3) } if (_wetSeg) { log('[探索分段] waypoint沿線有水停段', wx, wz, _wetSeg); break } } // audit1255死亡#67
      const segStart = bot.entity.position.clone()
      await goto(new goals.GoalNearXZ(wx, wz, 3), exploreGotoMs(seg), `探索移動 (${wx}, ${Math.floor(bot.entity.position.y)}, ${wz})`)
      let segMoved = bot.entity.position.distanceTo(segStart)
      log('[探索分段] waypoint', wx, wz, '段移動', segMoved.toFixed(1), '剩', Math.max(0, rem - seg).toFixed(1))
      if (segMoved < 2 && !reflexBusy && !digInBusy && !nearestHostile(8)) { // SURVIVAL_B_V1:直向No path(崖/水碗)改±60度側繞12格,不直接判探索失敗進熔斷
        for (const da of [Math.PI / 3, -Math.PI / 3]) {
          const a0 = Math.atan2(dz, dx) + da; const sx = Math.floor(bot.entity.position.x + Math.cos(a0) * 12); const sz = Math.floor(bot.entity.position.z + Math.sin(a0) * 12)
          if (wetColumn(sx, sz)) continue
          log('[探索分段] 直向無路側繞', sx, sz)
          await goto(new goals.GoalNearXZ(sx, sz, 3), exploreGotoMs(12), `探索移動 (${sx}, ${Math.floor(bot.entity.position.y)}, ${sz})`)
          segMoved = bot.entity.position.distanceTo(segStart)
          log('[探索分段] 側繞段移動', segMoved.toFixed(1))
          if (segMoved >= 4) break
        }
      }
      if (segMoved < 2 || reflexBusy || digInBusy || nearestHostile(8)) break
    }
  }
  // 審計0855 P1:goto熔斷以label為鍵,「探索移動」無座標→一個方向失敗2次毒化所有方向90s,
  // 之後每次explore瞬間跳過移動0.0格再計失敗+手動脫困亂走(00:54-00:57連環)。label帶座標,goto內已量化4格共用同區熔斷
  await segmentedExploreGoto(ang, dist)
  if (nearestHostile(8)) log('[探索] NO_THRESHOLD 敵對近,戰鬥反射處理')
  let moved = bot.entity.position.distanceTo(startPos)
  const needMoved0 = Math.max(4, dist * 0.55)
  if (moved < needMoved0 && towardBedAng === null && bot.health >= 8 && outdoorWorkOk()) { // 審計0925:朝床移動不足不換120度遠離床
    // 第一方向無路徑/逾時:換120度再試一次,不直接判失敗進熔斷
    const ang2 = ang + Math.PI * 2 / 3
    const x2 = Math.floor(bot.entity.position.x + Math.cos(ang2) * dist)
    const z2 = Math.floor(bot.entity.position.z + Math.sin(ang2) * dist)
    if (wetColumn(x2, z2)) { log('[探索避水] 第二方向目標欄有水,不換向入水'); }
    else {
    log('[探索] 第一方向移動不足', moved.toFixed(1), '換方向前往', x2, z2)
    lastExploreAng = ang2
    await segmentedExploreGoto(ang2, dist)
    moved = bot.entity.position.distanceTo(startPos)
    }
  }
  log('[探索] 實際移動', moved.toFixed(1), '格')
  const needMoved = Math.max(4, dist * 0.55) // 審計2355:門檻依距離比例,低血cap12移動9.6格是真進展不是失敗
  if (moved < needMoved) { log('[探索失敗] 移動不足', moved.toFixed(1), '<', needMoved.toFixed(1)); if (moved < 3) await unstuckMove(); return false } // 移動>=3格不挖路脫困(地表挖路goto失敗循環)
  if (nightRisk().mustShelter) { log('[探索] 刷怪風險已到,跳過環顧立即交主迴圈封洞', posStr()); stateLog('explore完成'); return true } // audit1525:舊版goto後環顧/scan約49秒地表暴露
  // 環顧四周，讓直播畫面看得到風景
  for (let i = 0; i < 4; i++) {
    const yaw = bot.entity.yaw + Math.PI / 2
    busyLooking = true
    try { await bot.look(yaw, -0.05, false) } catch {}
    busyLooking = false
    await sleep(900)
  }
  scanVillage()
  stateLog('explore完成')
  return moved >= needMoved
}


// 等待期並行任務（2026-12-13 使用者反映「等待乾等、不會同時做其它事」）：
// 熔爐冶煉/烹飪、熔斷冷卻、夜晚間隙等等待時段不再 sleep 乾等，
// 輪流做整理背包/合併堆疊、插火把、2x2 合成木棍火把、撿附近掉落、環顧警戒、進食。
// 安全：有視窗開啟時不動背包槽位；敵對接近立刻中止等待交回主迴圈反射層；副任務有逾時不拖住主任務。
let sideTaskIdx = 0
let inProductiveWait = false
async function sideTaskWhileWaiting (label) {
  // NO_THRESHOLD:等待副任務夜間門刪除
  if (bot.food < 18 || bot.health < 16) { if (await eatIfNeeded()) return '進食' } // 審計2225:無食物時 eatIfNeeded 回 false 仍回報進食,副任務永遠卡同一項不環顧/整理
  const tasks = ['順路採集', '整理背包', '插火把', '合成補給', '環顧警戒', '穿戴裝備'] // OPPORTUNISTIC_COLLECT_V1 等待間隙順手採集
  for (let k = 0; k < tasks.length; k++) {
    const t = tasks[(sideTaskIdx + k) % tasks.length]
    try {
      if (t === '順路採集') { sideTaskIdx++; if (await opportunisticCollect('等待間隙:' + label)) return t; continue }
      if (t === '整理背包') {
        if (bot.currentWindow) continue
        sideTaskIdx++; await mergeStacks(); await organizeHotbar(); return t
      }
      if (t === '插火把') {
        sideTaskIdx++
        if (await placeTorchIfDark(true)) return t
        continue
      }
      if (t === '合成補給') {
        if (bot.currentWindow) continue
        sideTaskIdx++
        if (count('torch') < 8 && (has('coal') || has('charcoal')) && has('stick')) { if (await craft('torch', 1, null)) return '合成火把' }
        if (count('stick') < 12 && countAny(PLANKS) >= 2) { if (await craft('stick', 1, null)) return '合成木棍' }
        const logName = LOGS.find(n => has(n))
        if (logName && countAny(PLANKS) < 16) { const plank = logName.replace(/_(log|wood|stem|hyphae)$/, '_planks'); if (await craft(plank, 1, null)) return '合成木板' }
        continue
      }
      if (t === '穿戴裝備') {
        if (bot.currentWindow) continue // 互斥:視窗開啟不動裝備槽
        sideTaskIdx++; const changed = await equipBestArmor(); if (changed) return t; continue
      }
      if (t === '環顧警戒') {
        sideTaskIdx++
        const drops = Object.values(bot.entities).some(e => e.name === 'item' && e.position && bot.entity.position.distanceTo(e.position) < 6)
        if (drops) { await collectDrops(6); return '撿拾附近掉落' }
        busyLooking = true
        try { await bot.look(bot.entity.yaw + 1.2, -0.03, false) } catch {}
        busyLooking = false
        const h = nearestHostile(20)
        log('[並行等待]', label, '環顧警戒', h ? `發現 ${h.name} 距離${bot.entity.position.distanceTo(h.position).toFixed(1)}` : '周遭安全')
        return t
      }
    } catch (e) { log('[並行等待] 副任務失敗', t, e.message); return t }
  }
  return '無副任務'
}
async function productiveWait (ms, label) {
  if (nightExposed() && nightTradeoff().choice !== 'continue') { log('[夜間權衡] productiveWait取消,agent選擇庇護先挖洞封閉', label, nightTradeoff().reason); await digInNow('productiveWait夜間權衡庇護'); return } // NIGHT_TRADEOFF_V1
  if (inProductiveWait || ms < 1200) { await sleep(ms); return }
  inProductiveWait = true
  const deadline = Date.now() + ms
  try {
    while (Date.now() < deadline - 300) {
      const h = nearestHostile(12)
      if (h) { log('[並行等待]', label, '敵對接近', h.name, '中止等待交反射層'); break }
      const remain = deadline - Date.now()
      const did = await withTimeout(sideTaskWhileWaiting(label), Math.min(6000, Math.max(1500, remain)), '等待副任務').catch(e => '副任務逾時')
      log('[並行等待]', label, '副任務=' + did, '剩餘約' + Math.max(0, Math.round((deadline - Date.now()) / 1000)) + 's')
      const left = deadline - Date.now()
      if (left > 300) await sleep(Math.min(800, left))
    }
  } finally { inProductiveWait = false }
}
// 熔爐等待：放料後關視窗，冶煉在背景進行，等待期做副任務，每約10秒重開取產出
async function furnaceWait (furnaceBlock, outputName, before, maxCycles, label, expected = 1) { // FOOD_CORE_V1 furnace
  const target = before + Math.max(1, expected)
  for (let i = 0; i < maxCycles && count(outputName) < target; i++) {
    try { if (bot.currentWindow) await bot.closeWindow(bot.currentWindow) } catch {}
    await productiveWait(10000, label)
    try {
      const f = await withTimeout(bot.openFurnace(furnaceBlock), 10000, '重開熔爐取產出')
      try { await f.takeOutput() } catch {}
      try { f.close() } catch {}
    } catch (e) { log('[熔爐取產出失敗]', label, e.message); break }
    if (nearestHostile(10)) { log('[熔爐等待] 敵對接近，先離開熔爐'); break }
  }
  log('[熔爐產出]', label, outputName, before, '->', count(outputName), '目標', target)
}
function chooseFuel (batch) {
  // 煤/木炭1燒8;原木/木板1燒1.5;木棍1燒0.5且保留4支工具火把。只放本批所需,不整疊8煤浪費。
  if (has('coal')) return ['coal', Math.min(count('coal'), Math.ceil(batch / 8))]
  if (has('charcoal')) return ['charcoal', Math.min(count('charcoal'), Math.ceil(batch / 8))]
  const plank = PLANKS.find(n => count(n) > 4)
  if (plank) return [plank, Math.min(count(plank) - 4, Math.ceil(batch / 1.5))]
  const logName = LOGS.find(n => count(n) > 2)
  if (logName) return [logName, Math.min(count(logName) - 2, Math.ceil(batch / 1.5))]
  if (count('stick') >= 6) return ['stick', Math.min(count('stick') - 4, batch * 2)]
  return [null, 0]
}

const RAW_MEATS = { beef: 'cooked_beef', porkchop: 'cooked_porkchop', chicken: 'cooked_chicken', mutton: 'cooked_mutton', rabbit: 'cooked_rabbit', cod: 'cooked_cod', salmon: 'cooked_salmon', potato: 'baked_potato' }
async function cookFood () { // FOOD_CORE_V1 cook:全部生食種類逐批烹飪並取完整產出
  if (!countAny(RAW_FOOD_ITEMS)) return false
  if (!has('furnace') && countAny(['cobblestone','cobbled_deepslate']) >= 8) await ensureBasics()
  if (!has('furnace') && !findBlocks(['furnace'], 6, 4).length) { const _cb = countAny(['cobblestone', 'cobbled_deepslate']); log('[烹飪前置] 無熔爐且圓石', _cb + '/8,先挖石補熔爐再烹,不計失敗 audit2225'); globalThis.__policyCancel = true; lastFailureReason = '缺熔爐前置:圓石' + _cb + '/8,先mineStone補熔爐'; return false }
  if (!chooseFuel(1)[0]) { log('[烹飪前置] 無可用燃料,政策延後不計失敗,先補木材/煤或依生食效用直接吃 RAW_EAT_V1'); globalThis.__policyCancel = true; lastFailureReason = '缺燃料前置:先gatherWood/mineCoal補燃料,或餓時直接吃生食'; return false }
  const cookedBefore = countAny(COOKED_FOODS); const rawBefore = countAny(RAW_FOOD_ITEMS)
  setGoal('烹飪全部生食成熟食')
  const p = bot.entity.position.floored()
  let furnaceBlock = findBlocks(['furnace'], 6, 4).map(pt => bot.blockAt(pt)).find(Boolean)
  let placedFurnace = false
  if (!furnaceBlock) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (await placeAt(p.offset(dx, 0, dz), 'furnace')) { furnaceBlock = bot.blockAt(p.offset(dx, 0, dz)); placedFurnace = true; break }
    }
  }
  if (!furnaceBlock) return false
  memory.furnacePlaced = true; saveMemory()
  try {
    await gotoNear(furnaceBlock.position, 2, 20000)
    for (const raw of Object.keys(RAW_MEATS)) {
      while (count(raw) > 0) {
        const batch = Math.min(8, count(raw))
        const [fuelName, fuelCount] = chooseFuel(batch)
        if (!fuelName || fuelCount <= 0) { log('[烹飪停批] 燃料不足', raw, '剩', count(raw)); break }
        const cookedName = RAW_MEATS[raw]; const before = count(cookedName)
        await lookAtSmooth(furnaceBlock.position.offset(0.5, 0.5, 0.5))
        const furnace = await withTimeout(bot.openFurnace(furnaceBlock), 10000, '開熔爐')
        await furnace.putFuel(item(fuelName).type, null, fuelCount)
        await furnace.putInput(item(raw).type, null, batch)
        log('[烹飪批次]', raw, 'x' + batch, '燃料', fuelName, 'x' + fuelCount, '->', cookedName)
        await furnaceWait(furnaceBlock, cookedName, before, batch + 3, '烹飪等待', batch)
        if (count(cookedName) <= before) { log('[烹飪批次無產出]', raw); break }
        if (nearestHostile(10)) break
      }
      if (nearestHostile(10)) break
    }
  } catch (e) { log('[烹飪失敗]', e.message) }
  if (placedFurnace) { const fb = bot.blockAt(furnaceBlock.position); if (fb && fb.name === 'furnace') { await digBlock(fb, ['stone_pickaxe','wooden_pickaxe','iron_pickaxe']); await collectDrops(8) } }
  const r = foodReserve()
  log('[烹飪進帳]', '生食', rawBefore, '->', countAny(RAW_FOOD_ITEMS), '熟食', cookedBefore, '->', countAny(COOKED_FOODS), '身上', r.carryCooked + '/8', '箱子', r.chestCooked + '/16')
  return countAny(COOKED_FOODS) > cookedBefore
}

async function placeBedAndSleep () {
  const bedItem = inv().find(i => i.name.endsWith('_bed'))
  const placed = findBlocks(['white_bed','red_bed','blue_bed','yellow_bed','black_bed','brown_bed','cyan_bed','gray_bed','green_bed','light_blue_bed','light_gray_bed','lime_bed','magenta_bed','orange_bed','pink_bed','purple_bed'], 16, 4)
  let bedBlock = placed.length ? bot.blockAt(placed[0]) : null
  if (!bedBlock && bedItem && !memory.bed) { // BED_HOME_V1:夜間也先權衡回基地安放,評分贏才繞路
    const _bh = bedHomeInfo()
    log('[床安放判斷] night', _bh.action, _bh.score, _bh.reason)
    if (_bh.action === 'place_at_anchor') {
      const _anchor = _bh.anchors && _bh.anchors.find(a => a.kind === _bh.anchorKind)
      if (_anchor && await placeBedAtAnchor(_anchor)) return true // 已安放+睡/設重生+記錄
    }
  }
  if (!bedBlock && bedItem) {
    const p = bot.entity.position.floored()
    for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2]]) {
      if (await placeAt(p.offset(dx, 0, dz), bedItem.name)) { bedBlock = bot.blockAt(p.offset(dx, 0, dz)); break }
    }
  }
  if (!bedBlock && memory.bed) {
    const bedPos = new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)
    // NIGHT_TRADEOFF_V1:床距/hp已進權衡,選睡床就執行,不再用距離門檻二次否決
    if (bot.entity.position.distanceTo(bedPos) < 160) {
      log('[回床] agent權衡選擇睡床,床距', bot.entity.position.distanceTo(bedPos).toFixed(0), 'hp', bot.health.toFixed(1))
      setGoal('回床睡覺')
      bot.setControlState('sprint', true)
      await gotoNear(bedPos, 2, Math.max(20000, Math.min(120000, bot.entity.position.distanceTo(bedPos) * 1200)))
      bot.setControlState('sprint', false)
      const b = bot.blockAt(bedPos)
      if (b && b.name.endsWith('_bed')) bedBlock = b
    }
  }
  if (!bedBlock) return false
  setGoal('睡床跳過夜晚')
  try {
    await gotoNear(bedBlock.position, 2, 20000)
    await withTimeout(bot.sleep(bedBlock), 15000, '睡覺')
    // 驗證真的睡著並跳到天亮，怪物在附近會失敗不能誤報
    for (let i = 0; i < 24 && isNight(); i++) {
      if (!bot.isSleeping && i > 2 && bot.time && bot.time.timeOfDay > 6000) throw new Error('未持續睡眠')
      await sleep(1000)
    }
    if (isNight()) throw new Error('睡眠未跳過夜晚')
    recordBed(bedBlock.position, 'sleep')
    log('[睡床成功] 重生點已設定', bedBlock.position.toString(), 'time=', bot.time?.timeOfDay)
    sheltered = false
    return true
  } catch (e) { log('[睡床失敗]', e.message); sheltered = false; return false }
}

// Voyager mineThreeIronOre/mineFiveCoalOre 改寫到我們的 digBlock/findBlocks 介面（1.21.4 含 deepslate 變體）
async function mineOre (oreNames, dropName, target) {
  if (!countAny(['wooden_pickaxe','stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'])) { log('[挖礦取消] 無鎬不探索找礦,先合成工具', dropName); return false }
  if (dropName === 'raw_iron') foodGateLog('mineOre') // NO_THRESHOLD
  setGoal(`挖礦 ${dropName} (目標 ${target})`)
  let fails = 0
  const gen0 = taskGeneration
  const oreDeadline = Date.now() + (dropName === 'raw_iron' ? 240000 : 180000) // IRON_STORAGE_V1:mineCoal曾吃492秒整天,礦任務限時
  while (count(dropName) < target && fails < 4 && (outdoorWorkOk() || nightCapability().tier >= 2) && bot.health > 0 && gen0 === taskGeneration && Date.now() < oreDeadline) {
    const pts = findBlocks(oreNames, 64, 32, true).filter(p => Math.abs(p.y - bot.entity.position.y) < 12)
    if (!pts.length) {
      if (dropName === 'raw_iron' && ironReady()) { log('[挖鐵] 無露天鐵礦,改階梯礦道往下挖'); const okStair = await staircaseMine(); return okStair || count(dropName) > 0 } // IRON_STORAGE_V1:露天找不到不等於沒鐵
      log('[找不到露天礦]', oreNames.join(','), '探索換區'); const movedExplore = await explore(32, null, 'relocate'); if (!movedExplore) { log('[挖礦取消] 探索被政策/地形取消,不連環重試', dropName); break } fails++; continue }
    const ok = await digBlock(bot.blockAt(pts[0]), ['iron_pickaxe', 'stone_pickaxe'])
    if (ok) { await collectDrops(12); fails = 0 } else fails++
    if (bot.health <= 8) break
  }
  stateLog('mineOre完成')
  return count(dropName) >= target
}

// Voyager smeltRawIron 改寫：通用冶煉（生鐵→鐵錠等），驗證產出進背包
async function smeltGeneric (inputName, outputName, maxCount = 8) {
  if (!has(inputName)) return false
  if (!has('furnace') && countAny(['cobblestone','cobbled_deepslate']) >= 8) await ensureBasics()
  if (!has('furnace') && !findBlocks(['furnace'], 6, 4).length) { const _cb = countAny(['cobblestone', 'cobbled_deepslate']); log('[冶煉前置] 無熔爐且圓石', _cb + '/8,先挖石補熔爐再冶煉,不計失敗 audit2225'); globalThis.__policyCancel = true; lastFailureReason = '缺熔爐前置:圓石' + _cb + '/8,先mineStone補熔爐'; return false }
  const smeltBatch = Math.min(maxCount, count(inputName))
  const [fuelName, fuelCount] = chooseFuel(smeltBatch)
  if (!fuelName) return false
  setGoal(`冶煉 ${inputName} → ${outputName}`)
  const p = bot.entity.position.floored()
  let furnaceBlock = findBlocks(['furnace'], 6, 4).map(pt => bot.blockAt(pt)).find(Boolean)
  let placedFurnace = false
  if (!furnaceBlock) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (await placeAt(p.offset(dx, 0, dz), 'furnace')) { furnaceBlock = bot.blockAt(p.offset(dx, 0, dz)); placedFurnace = true; break }
    }
  }
  if (!furnaceBlock) return false
  memory.furnacePlaced = true; saveMemory()
  const before = count(outputName)
  try {
    await gotoNear(furnaceBlock.position, 2, 20000)
    await lookAtSmooth(furnaceBlock.position.offset(0.5, 0.5, 0.5))
    const furnace = await withTimeout(bot.openFurnace(furnaceBlock), 10000, '開熔爐')
    await furnace.putFuel(item(fuelName).type, null, fuelCount)
    await furnace.putInput(item(inputName).type, null, smeltBatch)
    await furnaceWait(furnaceBlock, outputName, before, smeltBatch + 4, '冶煉等待', smeltBatch)
  } catch (e) { log('[冶煉失敗]', e.message); return false }
  log('[冶煉]', inputName, '→', outputName, before, '→', count(outputName))
  if (placedFurnace) { const fb = bot.blockAt(furnaceBlock.position); if (fb && fb.name === 'furnace') await digBlock(fb, ['stone_pickaxe','wooden_pickaxe','iron_pickaxe']) }
  return count(outputName) > before
}

// Mindcraft modes.unstuck 改寫：被庇護所/地形封住時挖開一面牆離開，避免探索無路徑無限迴圈
async function escapeIfEnclosed () {
  if (duskShelterHold()) { if (isEnclosedNow()) { sheltered = true; if (Date.now() - (globalThis.__escGuardLogAt || 0) > 30000) { globalThis.__escGuardLogAt = Date.now(); log('[脫困守衛] 黃昏接近刷怪封閉視為庇護,不挖出 tod=', nightRisk().tod, '距刷怪秒=', nightRisk().secondsToSpawn) } await sleep(4000) } return false } // audit1625死亡#44; audit0155守衛瞬間回false被呼叫端緊迴圈重試,8秒洗版7723行+CPU空轉,加退避+log節流
  // audit0155死亡#55:天亮封閉庇護內殭屍3.7-5格在外,脫困挖石被挖掘警戒連續中止後挖開封頂,殭屍貼身1.7格hp10->0三秒死。
  // 封閉且敵在外(>2.5格)貼近(<=9)且低血/貼身時先封閉等待敵離開或天亮燒死,不挖出;敵已突破<=2.5不等待交戰鬥/脫困。
  if (isEnclosedNow() && bot.health > 0) {
    let _h = nearestHostile(9)
    if (_h) { const _d0 = bot.entity.position.distanceTo(_h.position)
      if (_d0 > 2.5) { // audit0325死亡#57:hp15骷髏5.7格舊門檻(hp<=14或<=5)放行挖出封閉庇護被射死;已封閉敵2.5-9格一律先等,不分血量
        log('[脫困等待] 封閉內敵近不挖出', _h.name, _d0.toFixed(1), '格 hp=', bot.health.toFixed(1), posStr())
        for (let _w = 0; _w < 10 && bot.health > 0; _w++) { await sleep(2500); _h = nearestHostile(9); if (!_h || bot.entity.position.distanceTo(_h.position) > 9) break; if (bot.entity.position.distanceTo(_h.position) <= 2.5) break }
        _h = nearestHostile(9)
        if (_h && bot.entity.position.distanceTo(_h.position) > 2.5 && bot.entity.position.distanceTo(_h.position) <= 9) {
          // audit0855:陰影骷髏白天不燒不走,無上限等待=死鎖(food只降)。同封閉點白天累計等待>180s改朝遠離敵方階梯挖出(敵側牆不拆);夜間仍等。
          const _escKey = bot.entity.position.floored().toString()
          if (globalThis.__escWaitKey !== _escKey) { globalThis.__escWaitKey = _escKey; globalThis.__escWaitSince = Date.now() }
          const _todE = bot.time ? bot.time.timeOfDay : 6000
          if (_todE < 10000 && Date.now() - (globalThis.__escWaitSince || Date.now()) > 180000) { log('[脫困等待上限] 白天封閉等待>180s敵仍在', _h.name, bot.entity.position.distanceTo(_h.position).toFixed(1), '格,改朝遠離敵方階梯挖出', posStr()) } else { sheltered = true; /* audit0325死亡#57同上 */ globalThis.__policyCancel = true; log('[脫困等待] 敵仍貼近庇護,留在封閉處不挖出', _h.name, bot.entity.position.distanceTo(_h.position).toFixed(1), '格'); return false }
        } else { globalThis.__escWaitKey = null; globalThis.__escWaitSince = 0 }
      } }
  }
  const p = bot.entity.position.floored()
  let solid = 0
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const b = bot.blockAt(p.offset(dx, 0, dz))
    const b2 = bot.blockAt(p.offset(dx, 1, dz))
    if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid++
  }
  const roofCheck = bot.blockAt(p.offset(0, 2, 0))
  // audit2125 P1:舊版只認封閉(solid>=3+屋頂),隧道中不封閉就回false/escaped=true假成功
  // (12:57Z skyClear=false escaped=true),地表任務在地下goto全No path整天耗food。
  // 頭頂24格內有岩層且y<=68同樣要階梯脫困到見天。
  if (!isEnclosedNow() && !(hasRoofAbove() && bot.entity.position.y <= 68)) return false
  setGoal('脫困離開封閉空間')
  // 審計0355:舊版四面兩層挖8格(~30s)+跳350ms盲放柱高,淨上升約1格/分鐘,黃昏仍困y64。
  // 改斜上挖階梯 stairUp 為主(可靠),柱高 pillarStep 版為備案,不再四面亂挖。
  log('[脫困] 封閉面', solid, '斜上挖階梯脫困', posStr())
  sheltered = false
  const skyClear = () => !hasRoofAbove() // audit2125:見天才算脫困,樹葉不擋
  for (let attempt = 0; attempt < 4 && !skyClear() && bot.health > 0; attempt++) {
    const _rE = nightRisk()
    if (duskShelterHold()) { log('[脫困中止] 刷怪風險/預留已到 tod=', _rE.tod, _rE.level, '留在封閉處過夜不挖出'); sheltered = isEnclosedNow(); return false }
    const beforeY = bot.entity.position.y
    await stairUp(12, true)
    if (skyClear()) break
    if (bot.entity.position.y <= beforeY + 0.5) { // audit1525:階梯瞄準天花板連環失敗+柱高1/32假成功困7分鐘;pathfinder挖路16秒成功,改優先備案
      if (attempt === 0 && await unstuckMove() && skyClear()) break
      await pillarUp(8)
      if (!skyClear() && bot.entity.position.y <= beforeY + 0.5) break // 無進展不重跑多輪,交下個任務/天亮再試
    }
  }
  const escaped = skyClear() // audit2125:不封閉!=到地表,舊判式整天假成功
  log('[脫困完成] skyClear=', skyClear(), 'escaped=', escaped, posStr())
  if (escaped) await gotoNear(bot.entity.position.floored().offset(5, 0, 0), 1, 20000)
  return escaped
}

function nearestHostile (radius = 16) {
  const list = Object.values(bot.entities)
    .filter(e => HOSTILES.includes(e.name) && e.position && bot.entity.position.distanceTo(e.position) < radius)
    .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))
  return list[0] || null
}


// ===== TECHNIQUE_REFLEX_V1 人類技巧62規則落地反射/技能 2026-12-13 =====
// 戰鬥:保持3格、攻擊冷卻650ms才揮、左右橫移、揮後後退、盾擋苦力怕/骷髏、多怪退窄口、低血撤退
async function raiseShield (ms = 900) {
  let off = bot.inventory.slots[45]
  if ((!off || off.name !== 'shield') && has('shield')) { try { await bot.equip(item('shield'), 'off-hand'); off = bot.inventory.slots[45]; log('[戰鬥v3] 格檔前自動裝盾') } catch {} }
  if (!off || off.name !== 'shield') return false
  if (handUseBusy) { log('[互斥] 舉盾延後,主手使用中=', handUseBusy); return false }
  offhandUse = { name: 'shield', purpose: '格擋', reason: '舉盾格擋中' }
  handUseBusy = 'shieldRaise'
  try { bot.activateItem(true); await sleep(ms); bot.deactivateItem(); log('[技巧-盾擋] 舉盾', ms, 'ms'); return true } catch { return false } finally { if (handUseBusy === 'shieldRaise') handUseBusy = '' }
}

// COMBAT_COLLISION_V1 (2026-12-15 使用者:角色位置判定優化,戰鬥被周遭方塊卡到)
// 根因:戰鬥用3D距離(怪在崖上/下也往牆衝)、橫移/後退盲按不查碰撞、1格台階不跳、
// 之字逃跑forward+left實際是斜45度偏離評分路線、封閉判定只看中心floored一格(身體0.6寬跨格時誤判)。
function bodyColumnOffsets (pos) { // 純函式:身體四角(±0.29)落入的方塊欄位,去重
  const cols = []
  for (const dx of [-0.29, 0.29]) for (const dz of [-0.29, 0.29]) {
    const c = { x: Math.floor(pos.x + dx), z: Math.floor(pos.z + dz) }
    if (!cols.some(o => o.x === c.x && o.z === c.z)) cols.push(c)
  }
  return cols
}
function combatMoveDecision (inp) { // 純函式:依水平距離/高低差/四向碰撞決定移動鍵
  const d = inp.dHoriz; const dy = inp.dy || 0; const clear = inp.clear || {}
  const ok = dir => clear[dir] === 'clear' || clear[dir] === 'step'
  const jumpFor = dir => clear[dir] === 'step'
  const strafe = inp.strafeDir > 0 ? 'left' : 'right'
  const strafeAlt = strafe === 'left' ? 'right' : 'left'
  // 怪在頭頂2格以上且水平貼近:往前只會撞崖壁,後退拉開讓怪下來/看清地形
  if (dy >= 2 && d < 3.5) {
    if (ok('back')) return { back: true, jump: jumpFor('back'), reason: 'mob-above-back' }
    if (ok(strafe)) return { [strafe]: true, jump: jumpFor(strafe), reason: 'mob-above-strafe' }
    if (ok(strafeAlt)) return { [strafeAlt]: true, jump: jumpFor(strafeAlt), reason: 'mob-above-strafe-alt' }
    return { reason: 'mob-above-boxed' }
  }
  let radial = null
  if (d > 3.2) radial = 'forward'
  else if (d < 2.2) radial = 'back'
  // 理想:徑向+橫移斜走;任一分量撞牆/落差就丟掉該分量,不頂牆
  const want = []
  if (radial && ok(radial)) want.push(radial)
  if (ok(strafe)) want.push(strafe)
  if (want.length) {
    const out = { reason: want.join('+') }
    for (const w of want) out[w] = true
    out.jump = want.some(jumpFor)
    return out
  }
  // 理想方向全堵:換邊橫移,再不行反徑向脫困,全堵就跳(可能卡在1格凹口)
  if (ok(strafeAlt)) return { [strafeAlt]: true, jump: jumpFor(strafeAlt), flipStrafe: true, reason: 'strafe-alt' }
  const anti = radial === 'forward' ? 'back' : radial === 'back' ? 'forward' : null
  if (anti && ok(anti)) return { [anti]: true, jump: jumpFor(anti), flipStrafe: true, reason: 'anti-radial' }
  return { jump: true, flipStrafe: true, reason: 'boxed-jump' }
}
function moveClearance (ux, uz, dist = 1.3) { // 沿世界方向取樣身體寬度:clear/step(1格可跳)/wall/drop/hazard
  const pos = bot.entity.position; const px = -uz; const pz = ux
  let step = false
  for (const t of [0.55, 0.95, dist]) {
    for (const side of [-0.3, 0.3]) {
      const x = Math.floor(pos.x + ux * t + px * side); const z = Math.floor(pos.z + uz * t + pz * side)
      const feetY = Math.floor(pos.y)
      const feet = bot.blockAt(new Vec3(x, feetY, z)); const head = bot.blockAt(new Vec3(x, feetY + 1, z)); const above = bot.blockAt(new Vec3(x, feetY + 2, z))
      const solid = b => b && b.boundingBox === 'block'
      if (feet && (feet.name === 'water' || feet.name === 'lava' || feet.name === 'flowing_lava')) return 'hazard'
      if (solid(head)) return 'wall' // 頭高有牆:2格高障礙,跳不過
      if (solid(feet)) { if (solid(above)) return 'wall'; step = true } // 腳高1格:可跳上
    }
  }
  if (step) return 'step'
  // 終點下方落差:3.5格內無地面=懸崖,戰鬥走位不盲退下崖
  const ex = Math.floor(pos.x + ux * dist); const ez = Math.floor(pos.z + uz * dist)
  for (let gy = Math.floor(pos.y); gy > pos.y - 3.5; gy--) { const g = bot.blockAt(new Vec3(ex, gy, ez)); if (g && g.boundingBox === 'block') return 'clear' }
  return 'drop'
}
async function combatLoop (h) {
  // COMBAT_SURVIVAL_V4:無盾+甲不主動打怪,苦力怕/骷髏/末影人/女巫永不近戰
  const dec = combatDecision(combatSnapshot())
  if (!['fight','approachFight'].includes(dec.action) || dec.target !== h.name) { log('[戰鬥保命] 拒絕迎戰', h.name, '判定=', dec.action, dec.reason); return false }
  await equipBestArmor()
  await equipBest(['diamond_sword','iron_sword','stone_sword','iron_axe','stone_axe','wooden_sword','wooden_axe','iron_pickaxe','stone_pickaxe','wooden_pickaxe']); // COMBAT_TRY_V2 木劍/鎬也是武器 if (has('shield') && bot.inventory.slots[45]?.name !== 'shield') { try { await bot.equip(item('shield'), 'off-hand') } catch {} }
  const start = Date.now(); let hits = 0; let strafeDir = 1; let lastStrafe = 0; let lastHit = 0; let _stuckAt = 0; let _stuckPos = null; const _hpStart = bot.health // audit2125止損
  log('[技巧-戰鬥] 走位冷卻迎戰', h.name, 'hp=', bot.health.toFixed(1))
  while (Date.now() - start < 20000 && h.isValid && bot.health > 4) {
    if (_hpStart - bot.health >= 8 && hits <= 1) { log('[戰鬥止損] hp', _hpStart.toFixed(1), '->', bot.health.toFixed(1), '僅命中', hits, '下,勝算模型與實況不符,撤退封洞'); break } // audit2125 // COMBAT_WINCHANCE:判定勝算已決定迎戰,迴圈只守hp<=4底線(舊版hp>=14與判定hp>=10不一致,10-13血揮0下)
    if (hostilesWithin(16).length >= 3) { log('[戰鬥勝算] 第三隻敵對接近,勝算重估撤退'); break } // 勝算模型已含怪數,2隻不自動放棄
    const _dx = h.position.x - bot.entity.position.x; const _dz = h.position.z - bot.entity.position.z
    const d = Math.hypot(_dx, _dz); const dyMob = h.position.y - bot.entity.position.y // COMBAT_COLLISION_V1 水平距離控距,3D距離會朝崖上/下怪撞牆
    await lookAtSmooth(h.position.offset(0, (h.height || 1.8) * 0.75, 0))
    if (Date.now() - lastStrafe > (h.name === 'spider' ? 420 : 700)) { lastStrafe = Date.now(); strafeDir = -strafeDir } // 蜘蛛跳擊:更快換向
    // COMBAT_COLLISION_V1 四向碰撞取樣(朝怪/背怪/左右橫移),撞牆分量丟掉、1格台階跳、懸崖不盲退
    const _ux = d > 0.01 ? _dx / d : 0; const _uz = d > 0.01 ? _dz / d : 1
    const _clear = { forward: moveClearance(_ux, _uz), back: moveClearance(-_ux, -_uz), left: moveClearance(_uz, -_ux), right: moveClearance(-_uz, _ux) } // 面向怪時左手方向=(uz,-ux)
    const _mv = combatMoveDecision({ dHoriz: d, dy: dyMob, strafeDir, clear: _clear })
    if (_mv.flipStrafe) strafeDir = -strafeDir
    for (const c of ['forward', 'back', 'left', 'right']) bot.setControlState(c, !!_mv[c])
    if (_mv.jump && bot.entity.onGround) { bot.setControlState('jump', true); setTimeout(() => { try { bot.setControlState('jump', false) } catch {} }, 180) }
    // 卡牆偵測:想移動但700ms位移<0.25=被方塊卡住,換橫移邊+跳+log,不站樁被打
    if (!_stuckAt || Date.now() - _stuckAt > 700) {
      if (_stuckPos && (_mv.forward || _mv.back || _mv.left || _mv.right) && bot.entity.position.distanceTo(_stuckPos) < 0.25 && bot.entity.onGround) {
        strafeDir = -strafeDir; bot.setControlState('jump', true); setTimeout(() => { try { bot.setControlState('jump', false) } catch {} }, 200)
        log('[戰鬥卡牆] 位移不足換邊跳躍 clear=', JSON.stringify(_clear), 'mv=', _mv.reason, posStr())
      }
      _stuckAt = Date.now(); _stuckPos = bot.entity.position.clone()
    }
    const cdMs = (bot.heldItem && bot.heldItem.name.endsWith('_axe')) ? 1250 : 650 // 戰鬥v3:斧攻速0.8冷卻1250ms,劍1.6冷卻625ms
    if (h.name === 'spider' && d < 2.6 && bot.entity.onGround) { bot.setControlState('jump', true); bot.setControlState('back', true); await sleep(160); bot.setControlState('jump', false) } // 蜘蛛撲擊:跳退閃避不站樁
    let _los = true; try { _los = bot.canSeeEntity(h) } catch {} // COMBAT_COLLISION_V1 隔牆不揮空、不計命中
    if (d <= 3.4 && Math.abs(dyMob) <= 2 && _los && Date.now() - lastHit >= cdMs) { // 冷卻滿才揮,不亂揮降傷
      lastHit = Date.now()
      handUseBusy = 'attack'; try { await bot.attack(h); hits++ } catch {} finally { if (handUseBusy === 'attack') handUseBusy = '' }
      if (_clear.back === 'clear' || _clear.back === 'step') { bot.setControlState('back', true); bot.setControlState('sprint', true); await sleep(200); bot.setControlState('back', false); bot.setControlState('sprint', false) } // 揮後後退先查背後無牆/懸崖
    } else if (d <= 4.5 && has('shield')) { await raiseShield(300) } // 冷卻期間面向敵人舉盾格檔
    await sleep(90)
  }
  for (const c of ['forward','back','left','right','sprint','jump']) bot.setControlState(c, false) // COMBAT_COLLISION_V1 jump也要清,舊版殘留跳躍鍵
  log('[技巧-戰鬥] 結束 命中揮擊', hits, '目標存活=', !!h.isValid, 'hp=', bot.health.toFixed(1))
  return hits > 0
}
// 搭橋潛行:蹲行防掉落、逐格放腳前方塊驗證、每4格回頭確認、方塊不足停
async function bridgeSneak (steps = 6, dir = null) {
  const blockName = ['cobblestone','cobbled_deepslate','dirt',...PLANKS].find(n => count(n) >= 1)
  if (!blockName) { log('[技巧-搭橋] 無方塊'); return false }
  if (!dir) { const yaw = bot.entity.yaw; dir = Math.abs(Math.sin(yaw)) > Math.abs(Math.cos(yaw)) ? { x: -Math.sign(Math.sin(yaw)) || 1, z: 0 } : { x: 0, z: Math.sign(Math.cos(yaw)) || 1 } }
  await equipBest([blockName]); bot.setControlState('sneak', true)
  let placed = 0
  try {
    for (let i = 0; i < Math.min(steps, 16); i++) {
      if (count(blockName) < 1 || bot.health < 10 || nearestHostile(8)) break
      const feet = bot.entity.position.floored()
      const target = feet.offset(dir.x, -1, dir.z)
      const existing = bot.blockAt(target)
      if (!existing || existing.boundingBox !== 'block') {
        if (!await placeAt(target, blockName)) { log('[技巧-搭橋] 放置失敗停', target.toString()); break }
        placed++
      }
      const before = bot.entity.position.clone()
      await gotoNear(target.offset(0.5, 1, 0.5), 0, 6000)
      if (bot.entity.position.distanceTo(before) < 0.5) { log('[技巧-搭橋] 前進失敗停'); break }
      if ((i + 1) % 4 === 0) { await lookAtSmooth(before.offset(0, 1, 0)); log('[技巧-搭橋] 回頭確認 已鋪', placed, '剩方塊', count(blockName)) }
    }
  } finally { bot.setControlState('sneak', false) }
  log('[技巧-搭橋] 完成鋪格', placed, posStr())
  return placed > 0
}
// 挖掘安全守衛:不挖液體旁/沙礫支撐/正上方落沙,礦旁先堵液體
function miningGuard (pos) {
  for (const [dx,dy,dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,1,0]]) {
    const b = bot.blockAt(pos.offset(dx, dy, dz))
    if (b && ['lava','flowing_lava'].includes(b.name)) return '旁有熔岩'
    if (b && ['water','flowing_water'].includes(b.name) && dy === 1) return '上方有水'
  }
  const above = bot.blockAt(pos.offset(0, 2, 0))
  if (above && ['sand','gravel','red_sand'].includes(above.name)) return '上方沙礫防窒息'
  return null
}
// 村莊意識:探索後記錄村民/工作站/床座標供交易與搜刮,不拆床
function scanVillage () {
  const villagers = Object.values(bot.entities).filter(e => e.name === 'villager' && e.position && bot.entity.position.distanceTo(e.position) < 64)
  const stations = findBlocks(['lectern','composter','fletching_table','blast_furnace','grindstone','cartography_table'], 48, 8)
  const beds = findBlocks(['red_bed','white_bed','yellow_bed','blue_bed'], 48, 4)
  if (villagers.length || stations.length) {
    const p = bot.entity.position.floored()
    memory.village = { x: p.x, y: p.y, z: p.z, villagers: villagers.length, stations: stations.map(v => v.toString()), beds: beds.length, at: Date.now() }
    saveMemory(); log('[技巧-村莊] 記錄村莊', p.toString(), '村民', villagers.length, '工作站', stations.length, '床', beds.length)
    return true
  }
  return false
}
// 打龍走位技能骨架(門檻嚴格,未齊裝備不執行):緩降+弓箭+水晶優先+側面砍頭,不床炸
async function dragonFight () {
  log('[技巧-打龍] NO_THRESHOLD 裝備資訊:弓=', has('bow'), '箭=', count('arrow'), '緩降=', count('slow_falling_potion') + count('splash_potion'), 'hp=', bot.health, 'agent 自行決定打不打')
  const crystals = Object.values(bot.entities).filter(e => e.name === 'end_crystal' && e.position)
  log('[技巧-打龍] 水晶優先 目標', crystals.length, '顆,先射水晶再打龍,龍棲息側面砍頭')
  for (const c of crystals.slice(0, 10)) {
    await equipBest(['bow']); // NO_THRESHOLD await lookAtSmooth(c.position.offset(0, 0.5, 0))
    if (bot.hawkEye) { try { bot.hawkEye.autoAttack(c, 'bow'); await sleep(2500); bot.hawkEye.stop() } catch {} }
  }
  return true
}
// 紅石/農場自動化意識:農場照明圍欄檢查+小步驗證(先照明防刷怪再擴建)
async function farmAutomationCheck () {
  if (!memory.farm) { log('[技巧-自動化] 無農場先建小農場驗證'); return false }
  const f = new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)
  if (bot.entity.position.distanceTo(f) > 24) await gotoNear(f, 3, 30000)
  await placeTorchIfDark(true)
  const fences = findBlocks(PLANKS.map(n => n.replace('_planks','_fence')), 16, 32)
  log('[技巧-自動化] 農場照明已補 圍欄數', fences.length, fences.length >= 12 ? '可擴建' : '先補圍欄防踩踏')
  return await farmCycle()
}

// ===== COMBAT_WINCHANCE_V1 勝算判斷取代硬門檻(2026-12-15使用者:不要技能門檻,agent自行判斷) =====
// 以擊殺時間 vs 被擊殺時間估勝算:武器DPS/命中率、怪血量/傷害/攻擊間隔、甲盾減傷、食物回血、怪數。
// 數值採 Normal 保守估計(Easy 實際更有利);苦力怕爆炸/終界使者傳送屬機制風險,不以DPS硬打。
const MOB_STATS = { zombie:{hp:20,dmg:3,interval:1.0}, husk:{hp:20,dmg:3,interval:1.0}, drowned:{hp:20,dmg:3,interval:1.0}, zombie_villager:{hp:20,dmg:3,interval:1.0}, spider:{hp:16,dmg:2,interval:0.8}, cave_spider:{hp:12,dmg:2,interval:0.8}, skeleton:{hp:20,dmg:3,interval:1.6}, stray:{hp:20,dmg:3,interval:1.6}, creeper:{hp:20,dmg:20,interval:1.5}, enderman:{hp:40,dmg:7,interval:1.0}, witch:{hp:26,dmg:4,interval:1.5}, pillager:{hp:24,dmg:4,interval:1.6} }
// NIGHT_FLEE_SURROUND_V1 (2026-12-15 使用者:晚上外面遊蕩/躲怪躲到死路被圍攻)
// 圍攻是連續量:怪越近權重越大,方向越分散(向量抵消)圍攻分越高;同方向多怪可背對拉距,四面來怪不行。
function surroundScore (hostiles = []) {
  let pressure = 0; let vx = 0; let vz = 0; let close = 0
  for (const h of hostiles || []) {
    const d = Math.max(0.5, h.d ?? 12); const w = Math.exp(-d / 7)
    pressure += w; if (d < 8) close++
    const dx = h.dx ?? 0; const dz = h.dz ?? 0; const len = Math.hypot(dx, dz)
    if (len > 0.1) { vx += dx / len * w; vz += dz / len * w }
  }
  const angular = pressure > 0 ? Math.max(0, Math.min(1, 1 - Math.hypot(vx, vz) / pressure)) : 0
  return { pressure: +pressure.toFixed(2), close, angular: +angular.toFixed(2), score: +(pressure * (0.55 + 0.9 * angular)).toFixed(2) }
}
function combatWinChance (s, h) {
  const mob = MOB_STATS[h.name] || { hp: 20, dmg: 3, interval: 1 }
  const dps = (s.weaponDps || (s.weapon ? 5 : 1)) * 0.6 // audit2125校準:實測石劍4秒僅命中1下、殭屍約每秒打2.5,hp11.8勝算0.77迎戰→hp1.8;命中率折算0.6,滿血仍可試打、半血改拉距
  const ttk = mob.hp / Math.max(0.5, dps)
  const armorCut = Math.min(0.6, (s.armor || 0) * 0.12)
  const shieldCut = s.shield ? 0.45 : 0 // 冷卻期間舉盾擋下約半數近戰/箭
  const _weightedMobs = Math.max(1, (s.hostiles || []).reduce((a, x) => a + Math.exp(-Math.max(0, (x.d ?? 3) - 2) / 7), 0)) // NIGHT_FLEE_SURROUND_V1 遠怪不全額計入,近怪+圍攻方向計入
  const incoming = (mob.dmg / mob.interval) * 0.9 * (1 - armorCut) * (1 - shieldCut) * _weightedMobs * (1 + surroundScore(s.hostiles || []).angular * 0.35)
  const effectiveHp = s.hp + Math.min(8, (s.cooked || 0) * 2) // 有熟食可戰後/間隙回血
  const ttd = effectiveHp / Math.max(0.1, incoming)
  const ratio = ttd / Math.max(0.1, ttk)
  const chance = 1 / (1 + Math.exp(-2.2 * Math.log(ratio)))
  return { chance: +chance.toFixed(2), ttk: +ttk.toFixed(1), ttd: +ttd.toFixed(1), ratio: +ratio.toFixed(2) }
}
function combatDecision (s) { // COMBAT_TRY_V2:有武器遇單隻怪主動接近試打,不再被動等怪貼身
  const hs = (s.hostiles || []).filter(h => h.d < 24).sort((a, b) => a.d - b.d)
  if (!hs.length) return { action: 'none', reason: '無敵對' }
  const h = hs[0]
  const wc = combatWinChance(s, h)
  if (s.hp <= 4) return { action: s.nightExposed ? 'digIn' : 'fleeEat', target: h.name, winChance: wc.chance, reason: 'hp<=4保命底線撤退進食,勝算' + wc.chance }
  if (h.name === 'creeper') return { action: h.d < 8 ? 'flee' : 'barrierFlee', target: h.name, winChance: wc.chance, reason: '苦力怕爆炸機制風險,拉距不近戰' }
  if (['enderman', 'witch'].includes(h.name)) return { action: 'flee', target: h.name, winChance: wc.chance, reason: h.name + '機制高危(傳送/藥水)勝算模型不適用,撤退' }
  if (!s.weapon) return { action: h.d < 10 ? (s.nightExposed ? 'digIn' : 'flee') : 'watch', target: h.name, winChance: wc.chance, reason: 'COMBAT_TRY_V2 無武器/工具不空手打,先做木劍/石劍' }
  if (Math.abs(h.dy || 0) >= 4 && h.d >= 6) return { action: 'watch', target: h.name, winChance: wc.chance, reason: '高低差隔離,怪下不來不追' }
  const ranged = ['skeleton', 'stray', 'pillager'].includes(h.name)
  const surround = surroundScore(hs) // NIGHT_FLEE_SURROUND_V1
  if (surround.score >= 1.15) return { action: s.nightExposed && h.d < 6 ? 'digIn' : 'flee', target: h.name, winChance: wc.chance, surround, reason: '圍攻分' + surround.score + '(近怪' + surround.close + '方向分散' + surround.angular + ')不迎戰,先脫離包圍逐隻處理,勝算' + wc.chance }
  // audit1825死亡#75:木鎬當武器主動接近骷髏,勝算模型未含遠程接近暴露/地形跌水/低飽食,hp15.5跌水被溺屍殺全裝掉
  const realWeapon = /_(sword|axe)$/.test(s.weaponName || '')
  if (ranged && !realWeapon && !s.shield) return { action: h.d < 12 ? 'barrierFlee' : 'watch', target: h.name, winChance: wc.chance, reason: 'audit1825 遠程怪+只有工具(' + (s.weaponName || 'tool') + ')無盾不主動接近,掩體拉距先做劍盾' }
  if (wc.chance < 0.4) return { action: ranged ? 'barrierFlee' : 'flee', target: h.name, winChance: wc.chance, reason: 'audit1825 勝算' + wc.chance + '過低不試打,拉距補裝備食物' }
  if (h.d >= 10 || (ranged && h.d >= 8)) {
    // NIGHT_FLEE_SURROUND_V1 主動試打是連續效用,不是有武器就衝:勝算/孤立程度/夜間暴露/圍攻/血食一起算。
    // 白天孤立單隻仍會試打學習;夜間刷怪地表+附近還有怪時效用自動低於觀察,不再為試打走進怪群。
    const isolation = Math.exp(-surround.score * 1.6)
    const approachUtility = wc.chance * 2.2 + isolation * 0.9 + Math.min(0.3, (s.hp - 10) * 0.03) - (s.nightExposed ? 0.55 : 0) - surround.score * 0.8
    if (approachUtility < 1.35) return { action: 'watch', target: h.name, winChance: wc.chance, surround, reason: '接近效用' + approachUtility.toFixed(2) + '低於觀察(勝算' + wc.chance + '孤立' + isolation.toFixed(2) + '圍攻' + surround.score + (s.nightExposed ? '夜間暴露' : '') + ')不主動接近' + h.name }
    return { action: 'approachFight', target: h.name, winChance: wc.chance, surround, reason: 'COMBAT_TRY_V2 接近效用' + approachUtility.toFixed(2) + '有武器(' + (s.weaponName || 'tool') + ')試打孤立' + h.name + ',勝算' + wc.chance + '(擊殺' + wc.ttk + 's/存活' + wc.ttd + 's)', record: true }
  }
  return { action: 'fight', target: h.name, winChance: wc.chance, reason: 'COMBAT_TRY_V2 勝算' + wc.chance + '(擊殺' + wc.ttk + 's/存活' + wc.ttd + 's)agent 試打學習', record: true }
}
function hostilesWithin (r = 16) {
  return Object.values(bot.entities)
    .filter(e => HOSTILES.includes(e.name) && e.position && bot.entity.position.distanceTo(e.position) < r)
    .map(e => ({ e, name: e.name, d: bot.entity.position.distanceTo(e.position) }))
    .sort((a, b) => a.d - b.d)
}
function combatSnapshot () {
  const armor = [5, 6, 7, 8].filter(i => bot.inventory.slots[i]).length
  return {
    hp: bot.health, armor,
    shield: has('shield') || bot.inventory.slots[45]?.name === 'shield',
    weapon: ['diamond_sword', 'iron_sword', 'stone_sword', 'iron_axe', 'stone_axe', 'wooden_sword', 'wooden_axe', 'iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'].some(n => has(n)), // COMBAT_TRY_V2
    weaponName: ['diamond_sword', 'iron_sword', 'stone_sword', 'iron_axe', 'stone_axe', 'wooden_sword', 'wooden_axe', 'iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'].find(n => has(n)) || null,
    weaponDps: has('diamond_sword') ? 7 : has('iron_sword') ? 6 : has('stone_axe') || has('iron_axe') ? 6.5 : has('stone_sword') ? 5 : has('wooden_sword') || has('wooden_axe') ? 4 : has('iron_pickaxe') ? 4 : has('stone_pickaxe') ? 3.5 : has('wooden_pickaxe') ? 2.5 : 1,
    cooked: (() => { try { return foodReserve().carryCooked } catch { return 0 } })(),
    nightExposed: (() => { const r = nightRisk(); return (r.surfaceSpawn || r.leadWindow || r.deepDark) && !isEnclosedNow() })(), nightTradeoff: nightTradeoff(), // NIGHT_TRADEOFF_V1:暴露是事實,是否庇護看權衡; audit0325白天敵對交戰鬥反射
    nightTier: typeof nightCapability === 'function' ? nightCapability().tier : 0,
    hostiles: hostilesWithin(24).map(h => ({ name: h.name, d: h.d, dy: h.e.position.y - bot.entity.position.y, dx: h.e.position.x - bot.entity.position.x, dz: h.e.position.z - bot.entity.position.z })), food: bot.food
  }
}
async function placeBarrierToward (h) {
  // 在敵對方向放2格高掩體擋箭/擋撲擊;無方塊或放置失敗回false不站樁
  const mats = ['cobblestone', 'cobbled_deepslate', 'dirt', ...PLANKS]
  if (!mats.some(n => count(n) >= 1)) return false // audit0625死亡#61:只剩1塊也要先封眼高擋箭,舊版要求同種>=2直接放棄
  const p = bot.entity.position.floored()
  const dx = Math.sign(Math.round(h.position.x - p.x)); const dz = Math.sign(Math.round(h.position.z - p.z))
  const dir = Math.abs(h.position.x - p.x) > Math.abs(h.position.z - p.z) ? [dx || 1, 0] : [0, dz || 1]
  let placed = 0
  for (const dy of [1, 0]) { // 先眼高(擋箭射線)再腳邊
    const t = p.offset(dir[0], dy, dir[1])
    if (bot.blockAt(t)?.boundingBox === 'block') { placed++; continue }
    const blockName = mats.find(n => count(n) >= 1)
    if (blockName && await placeAt(t, blockName)) placed++
  }
  log('[戰鬥保命] 掩體', h.name, '方向', dir.join(','), '已立', placed, '/2')
  return placed >= 1
}
async function pillarEscape (h) {
  // 殭屍類墊高3格脫離近戰;蜘蛛會爬牆不用,骷髏會射不用
  if (countAny(['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS, ...LOGS, 'stone', 'andesite', 'diorite', 'granite']) < 3) return false // audit2125
  const y0 = bot.entity.position.y
  log('[戰鬥保命] 墊高脫離', h.name, posStr())
  await pillarUp(3)
  const ok = bot.entity.position.y > y0 + 2
  if (ok) { await eatIfNeeded(); log('[戰鬥保命] 墊高成功等怪散', posStr(), 'hp=', bot.health.toFixed(1)) }
  return ok
}

async function fleeOrFight () {
  if (!bot.entity || bot.health <= 0) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.clearControlStates() } catch {}; return false } // audit1455死亡#43:死後逃跑goto跑到逾時
  if (bot.vehicle) await dismountIfRiding('逃跑前下船') // 審計0655:船上之字逃跑移動0格被溺屍打死
  if (digInBusy) { await sleep(400); return true } // audit0725 P0:瞬間回true+mainLoop continue無sleep緊迴圈CPU100%餓死digIn timer,state/log凍結8分+;等待必須讓出event loop
  const hClose = nearestHostile(1.8)
  // 封閉空間內敵對在外：不逃跑洗迴圈（重啟後 sheltered 旗標遺失也要判斷）
  const pp = bot.entity.position.floored()
  let solidSides = 0
  for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const b = bot.blockAt(pp.offset(dx,0,dz)); const b2 = bot.blockAt(pp.offset(dx,1,dz)); if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solidSides++ }
  if (solidSides >= 3 && !hClose) { // NIGHT_TRADEOFF_V1:已被射擊/敵對貼近封牆是即時安全,不看背包分類 // 審計0825:洞內被骷髏3.1格隔開口射擊hp20->2.7
    const _recentDmg = Date.now() - (globalThis.__lastDamageAt || 0) < 12000 // audit0625死亡#61:封閉3面+1面缺口,骷髏7.7格射入hp16.5->0,canSeeEntity=false使舊版回false原地吃腐肉;剛受傷=射線存在,必封牆
    const hv = nearestHostile(_recentDmg ? 16 : 8); let vis = false; try { vis = hv && bot.canSeeEntity(hv) } catch {}
    if (hv) { const _hd = bot.entity.position.distanceTo(hv.position); if (!vis && _hd > 3 && !_recentDmg) { if (isNight()) sheltered = true; return false } if (Date.now() - (globalThis.__shelterBarrierAt || 0) < 10000 && (globalThis.__lastDamageAt || 0) <= (globalThis.__shelterBarrierAt || 0)) { await sleep(2000); return true } globalThis.__shelterBarrierAt = Date.now(); log('[庇護被射擊/貼近]', 'vis=', vis, hv.name, _hd.toFixed(1), '格,立掩體封牆不繼續挖礦 hp=', bot.health.toFixed(1), 'recentDmg=', _recentDmg); await placeBarrierToward(hv); await sealShelter(); await sleep(1000); return true } // audit0525:vis=false creeper7.8格隔牆仍觸發緊迴圈;不可見>3格且未受傷才不觸發,受傷後冷卻不擋重封
    if (isNight()) sheltered = true; return false }
  if (sheltered && !hClose) { const hv2 = nearestHostile(8); if (hv2) { if (Date.now() - (globalThis.__shelterBarrierAt || 0) < 10000) { await sleep(2000); return true } globalThis.__shelterBarrierAt = Date.now(); log('[庇護貼近] 敵對', hv2.name, bot.entity.position.distanceTo(hv2.position).toFixed(1), '格,封牆不空等'); await placeBarrierToward(hv2); await sealShelter(); await sleep(1000); return true } return false } // audit0355死亡#58:封閉內敵2格回false不封牆被殭屍貼身打死
  if (sheltered && hClose) { log('[庇護被突破]', hClose.name, '貼身，轉入戰鬥/逃跑'); sheltered = false }
  // 審計0835:封閉庇護內敵對貼身(00:33 zombie0.4格5怪)之字逃跑移動0格連環重試至死;先往下挖一格脫離同格再封頂,挖不了才走原逃跑
  if (solidSides >= 3 && hClose && bot.entity.position.distanceTo(hClose.position) > 2.5) { // audit2125死亡87:敵1.8格封閉內往下挖grass 5s hp19->0;貼身不慢挖,落入下方衝刺/墊高
    const belowB = bot.blockAt(pp.offset(0, -1, 0)); const underB = bot.blockAt(pp.offset(0, -2, 0))
    const softBelow = belowB && belowB.boundingBox === 'block' && !['bedrock', 'lava', 'water'].includes(belowB.name) && !belowB.name.endsWith('_leaves') && underB && underB.boundingBox === 'block' && !['lava', 'water'].includes(underB.name) && (!['stone','andesite','diorite','granite','deepslate','cobblestone'].includes(belowB.name) || inv().some(i => i.name.endsWith('_pickaxe')))
    if (softBelow) { log('[庇護被突破] 封閉內往下挖脫離', belowB.name, posStr()); if (await digBlock(belowB, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe', 'stone_axe'])) { await sleep(500); try { await collectDrops(4) } catch {}; await sealShelter(); return true } }
  }
  const h = nearestHostile(24) // COMBAT_TRY_V2 有武器主動接近24格內單隻怪
  if (!h) return false
  const d = bot.entity.position.distanceTo(h.position)
  if (physicallyInWater()) { log('[戰鬥保命] 水中敵對', h.name, '距', d.toFixed(1), '不之字陸地逃跑,改水中封隔/朝岸游泳'); if (waterReflexBusy) return true; return await escapeWater() } // audit1455:barrierFlee水中移動0.4格無效
  await equipBestArmor() // 有甲盾先穿戴再判定,不裸裝迎戰
  const snap = combatSnapshot()
  const dec = combatDecision(snap)
  if (dec.action !== 'watch' || Date.now() - (globalThis.__watchLogAt || 0) > 20000) { globalThis.__watchLogAt = Date.now(); log('[戰鬥保命] 判定', dec.action, dec.reason, '目標', h.name, '距離', d.toFixed(1), '敵對數', snap.hostiles.length, '盾', snap.shield, '甲', snap.armor, 'hp=', bot.health.toFixed(1)) } // audit1025 watch判定每120ms洗版169行/20s
  if (dec.action === 'watch') { // audit1025:下方隔離zombie7.4格watch回false不移動+mustShelter取消探索=白天原地死鎖;12格內主動水平拉距18格,20s冷卻防循環
    if (d >= 12 || Date.now() - (globalThis.__watchMoveAwayAt || 0) < 20000) return false
    globalThis.__watchMoveAwayAt = Date.now(); const _p = bot.entity.position; const _dx = _p.x - h.position.x; const _dz = _p.z - h.position.z; const _len = Math.hypot(_dx, _dz) || 1
    log('[戰鬥保命] watch拉距', h.name, '距離', d.toFixed(1), '朝遠離方向移動18格解死鎖', posStr()); setGoal('拉開與 ' + h.name + ' 距離')
    await goto(new goals.GoalNearXZ(Math.floor(_p.x + _dx / _len * 18), Math.floor(_p.z + _dz / _len * 18), 2), 10000, 'watch拉距'); return true }
  if (dec.action === 'digIn') {
    const _noWeapon = !inv().some(i => /(_sword|_axe|_pickaxe)$/.test(i.name))
    if (_noWeapon && d < 8) { log('[空背包保命] 無武器敵對', h.name, d.toFixed(1), '格,不慢挖封洞先衝刺拉距/墊高'); if (await pillarEscape(h)) return true }
    else if (await digInNow('敵對接近:' + h.name)) { await eatIfNeeded(); return true }
    log('[戰鬥保命] 封洞失敗,改拉距逃跑後再挖')
  }
  if (dec.action === 'approachFight') { // COMBAT_TRY_V2 主動接近試打
    setGoal(`主動迎戰 ${h.name}`)
    await equipBest(['diamond_sword','iron_sword','stone_sword','iron_axe','stone_axe','wooden_sword','wooden_axe','iron_pickaxe','stone_pickaxe','wooden_pickaxe'])
    log('[戰鬥試打] 主動接近', h.name, '距離', d.toFixed(1), '武器', snap.weaponName, '勝算', dec.winChance, posStr())
    if (['skeleton','stray','pillager'].includes(h.name) && d >= 8) await placeBarrierToward(h)
    await gotoNear(h.position, 2, 9000)
    const d2 = h.isValid ? bot.entity.position.distanceTo(h.position) : 99
    log('[戰鬥試打] 接近後距離', d2.toFixed(1), '目標存活=', !!h.isValid, 'hp=', bot.health.toFixed(1))
    if (!h.isValid || d2 > 10) return true // 追不到就回主任務,不無限追
    // 落入下方 fight 流程
  }
  if (dec.action === 'fight' || dec.action === 'approachFight') {
    setGoal(`迎戰 ${h.name}`)
    const _hp0 = bot.health; const _mob = h.name // COMBAT_TRY_V1 記錄勝負學習
    const _hits = await combatLoop(h)
    memory.combatRecord = memory.combatRecord || {}; const _cr = memory.combatRecord[_mob] = memory.combatRecord[_mob] || { attempts: 0, wins: 0, losses: 0, draws: 0 }
    _cr.attempts++; if (bot.health <= 0 || bot.health <= 4) _cr.losses++; else if (_hits && !h.isValid) _cr.wins++; else _cr.draws = (_cr.draws || 0) + 1; _cr.lastHpDelta = +(bot.health - _hp0).toFixed(1); _cr.lastAt = new Date().toISOString(); saveMemory() // COMBAT_TRY_V2 只有真的揮中且怪死才算贏
    log('[戰鬥學習]', _mob, JSON.stringify(_cr), 'hp', _hp0.toFixed(1), '->', bot.health.toFixed(1))
    if (bot.health < 16) await eatIfNeeded()
    return true
  }
  if (dec.action === 'pillarOrFlee' && d >= 4 && await pillarEscape(h)) return true
  if (dec.action === 'barrierFlee' && d >= 4) await placeBarrierToward(h) // 骷髏/蜘蛛先立掩體再之字拉距
  if (h.name === 'creeper' && d < 2.5 && has('shield')) { await lookAtSmooth(h.position.offset(0, 1, 0)); await raiseShield(400) } // 貼身來不及拉開才盾擋,不站原地等爆
  if (h.name === 'skeleton' && has('shield')) { await lookAtSmooth(h.position.offset(0, 1.4, 0)) }
  setGoal(`避開危險 ${h.name}`)
  try { bot.pathfinder.setGoal(null) } catch {} // 主任務pathfinder不得覆蓋逃跑方向
  const p = bot.entity.position
  const dx = p.x - h.position.x; const dz = p.z - h.position.z
  const len = Math.hypot(dx, dz) || 1
  // 手動之字衝刺逃離(不依賴pathfinder,箭下最快拉開距離+橫移躲箭)
  const fleeStart = p.clone()
  // SURVIVAL_B_V1死亡#64:之字逃跑落點查水/落差,低血禁入水;前方2格水/深落差轉60度
  // NIGHT_FLEE_SURROUND_V1 逃跑路線評分:16方向x前方3/6/9/12格取樣地面/水/落差/牆,
  // 加終點與所有敵對距離、側向出口(死路偵測)、背離怪群向量。只背對最近怪會跑進死路被圍。
  const fleeGroundAt = (x, z) => { for (let gy = Math.floor(bot.entity.position.y) + 2; gy > bot.entity.position.y - 9; gy--) { const gb = bot.blockAt(new Vec3(Math.floor(x), gy, Math.floor(z))); if (!gb) continue; if (gb.name === 'water' || gb.name === 'lava') return { hazard: gb.name, y: gy }; if (gb.boundingBox === 'block' && !gb.name.endsWith('_leaves')) return { y: gy } } return { hazard: 'drop', y: null } }
  const fleeRoute = () => {
    const p0 = bot.entity.position; const hsAll = hostilesWithin(28)
    let best = null
    for (let k = 0; k < 16; k++) {
      const th = k * Math.PI / 8; const ux = Math.cos(th); const uz = Math.sin(th)
      let open = 0; let hazardPenalty = 0; let wallPenalty = 0
      for (const dist of [1.5, 3, 4.5, 6, 9, 12]) { // COMBAT_COLLISION_V1 中間點+身體寬度取樣,舊版只查中心3/6/9/12漏掉樹幹/牆角
        for (const side of [-0.35, 0.35]) {
          const sx = p0.x + ux * dist - uz * side; const sz = p0.z + uz * dist + ux * side
          const g = fleeGroundAt(sx, sz)
          if (g.hazard) hazardPenalty += (g.hazard === 'lava' ? 6 : 2.5) / 2
          else if (g.y > p0.y + 1.5) wallPenalty += 0.8 // 前方高牆=死路
          else if (g.y < p0.y - 3.5) hazardPenalty += 1
          else {
            open += 0.5
            // 頭部淨空:地面上方1-2格有實心=牆/樹幹擋路(地面掃描看不到)
            for (const hy of [1, 2]) { const hb = bot.blockAt(new Vec3(Math.floor(sx), g.y + hy, Math.floor(sz))); if (hb && hb.boundingBox === 'block' && g.y + hy > p0.y + 0.5) { wallPenalty += 0.7; break } }
          }
        }
      }
      // 側向出口:6格處左右各3格有地面=不是窄死巷
      let exits = 0
      for (const side of [-1, 1]) { const g = fleeGroundAt(p0.x + ux * 6 - uz * side * 3, p0.z + uz * 6 + ux * side * 3); if (!g.hazard && g.y <= p0.y + 1.5 && g.y >= p0.y - 3.5) exits++ }
      const endX = p0.x + ux * 12; const endZ = p0.z + uz * 12
      let minEndDist = 28; let awayScore = 0
      for (const hh of hsAll) { const w = Math.exp(-hh.d / 9); minEndDist = Math.min(minEndDist, Math.hypot(endX - hh.e.position.x, endZ - hh.e.position.z)); awayScore += w * (ux * (p0.x - hh.e.position.x) / Math.max(1, hh.d) + uz * (p0.z - hh.e.position.z) / Math.max(1, hh.d)) }
      const openness = Math.min(1, open / 6) // COMBAT_COLLISION_V1 6取樣點
      const score = openness * 4 + exits * 0.9 + Math.min(14, minEndDist) * 0.28 + awayScore * 1.6 - hazardPenalty - wallPenalty
      if (!best || score > best.score) best = { yaw: Math.atan2(-ux, -uz), score: +score.toFixed(2), openness: +openness.toFixed(2), exits, minEndDist: +minEndDist.toFixed(1) }
    }
    return best
  }
  let _route = fleeRoute()
  let fleeYaw = _route.yaw
  const _surroundNow = surroundScore(snap.hostiles)
  log('[逃跑路線] 評分', _route.score, '開闊', _route.openness, '側出口', _route.exits, '終點最近敵', _route.minEndDist, '圍攻分', _surroundNow.score, 'hp=', bot.health.toFixed(1), posStr())
  // 路線普遍差+被圍:跑只會進死路,改墊高(近戰)/掩體封洞,連續比較而非硬門檻
  if (_route.score < 2.2 && _surroundNow.score > 0.8) {
    if (!['skeleton','stray','pillager','spider','cave_spider','creeper'].includes(h.name) && await pillarEscape(h)) return true
    await placeBarrierToward(h)
    if (await digInNow('逃跑路線差且被圍,封洞不進死路')) return true
    log('[逃跑路線] 墊高/封洞未成,仍沿最佳路線脫離')
  }
  try {
    await bot.look(fleeYaw, 0)
    bot.setControlState('sprint', true); bot.setControlState('forward', true)
    const _zigzag = ['skeleton', 'stray', 'pillager', 'creeper'].includes(h.name); let _fleePrevPos = null // audit2125:近戰怪直線衝刺拉距最快,之字橫移減速被殭屍貼身打死x3;遠程/苦力怕才之字躲箭躲爆
    for (let i = 0; i < 20; i++) { // audit2125死亡82-84:固定6x450ms=2.7s就判成功,敵仍0.8-4.8格;改跑到敵>12格或上限9s
      const _nh = nearestHostile(24)
      if (!_nh || bot.entity.position.distanceTo(_nh.position) > 12) break
      _route = fleeRoute(); fleeYaw = _route.yaw // NIGHT_FLEE_SURROUND_V1 每步重評16方向路線,不背對最近怪跑進死路
      if (i % 4 === 0) log('[逃跑路線] 重評', _route.score, '開闊', _route.openness, '側出口', _route.exits, '終點最近敵', _route.minEndDist, posStr())
      // COMBAT_COLLISION_V1 forward+left實際斜45度:轉頭補償∓45度使合力方向=評分路線,不再斜撞牆
      if (_zigzag) { const _side = i % 2 ? 'left' : 'right'; await bot.look(fleeYaw + (_side === 'left' ? Math.PI / 4 : -Math.PI / 4), 0); bot.setControlState(_side, true); bot.setControlState(_side === 'left' ? 'right' : 'left', false) } else { await bot.look(fleeYaw, 0); bot.setControlState('left', false); bot.setControlState('right', false) }
      if (_fleePrevPos && bot.entity.position.distanceTo(_fleePrevPos) < 0.3 && bot.entity.onGround) { bot.setControlState('jump', true); await sleep(150); bot.setControlState('jump', false); log('[逃跑卡牆] 步進位移不足跳躍脫困', posStr()) } // COMBAT_COLLISION_V1
      _fleePrevPos = bot.entity.position.clone()
      if (bot.entity.onGround && i % 2 === 0) { bot.setControlState('jump', true); await sleep(120); bot.setControlState('jump', false) }
      await sleep(450)
      if (bot.health <= 0) break // audit1455
    }
  } finally { for (const c of ['forward','left','right','sprint','jump']) bot.setControlState(c, false) }
  const movedFlee = bot.entity.position.distanceTo(fleeStart)
  const _endH = nearestHostile(24); const _endD = _endH ? bot.entity.position.distanceTo(_endH.position) : 99; log('[戰鬥v2] 衝刺逃離', h.name, '移動', movedFlee.toFixed(1), '格 結束敵距', _endD.toFixed(1), 'hp=', bot.health.toFixed(1)) // audit2125成功須看結束敵距非移動量
  if (bot.health <= 0) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.clearControlStates() } catch {}; log('[戰鬥v2] 已死亡,中止逃跑goto不逾時'); return true } // audit1455
  if (movedFlee < 4) { // 手動逃離被地形擋,pathfinder備案換方向;目標欄查水/落差(SURVIVAL_B_V1)
    let _fx = Math.floor(p.x + dx / len * 28); let _fz = Math.floor(p.z + dz / len * 28)
    for (const da of [0, Math.PI / 3, -Math.PI / 3, Math.PI * 2 / 3, -Math.PI * 2 / 3]) { const cx = Math.floor(p.x + Math.cos(Math.atan2(dz, dx) + da) * 28); const cz = Math.floor(p.z + Math.sin(Math.atan2(dz, dx) + da) * 28); let wet = false; for (let gy = Math.floor(p.y) + 2; gy > p.y - 8; gy--) { const gb = bot.blockAt(new Vec3(cx, gy, cz)); if (gb && (gb.name === 'water' || gb.name === 'lava')) { wet = true; break } if (gb && gb.boundingBox === 'block') break } if (!wet) { _fx = cx; _fz = cz; break } }
    const fled = await goto(new goals.GoalNearXZ(_fx, _fz, 2), 20000, '逃跑')
    if (!fled) await sleep(500)
  }
  if (_endD <= 8 && bot.health > 0) { log('[戰鬥v2] 逃跑後敵仍', _endD.toFixed(1), '格,墊高/封洞不判假成功'); if (!['skeleton','stray','pillager','spider','cave_spider'].includes(_endH.name) && await pillarEscape(_endH)) return true; await digInNow('逃跑後敵仍近封洞') } else if (nightExposed() && nightTradeoff().choice !== 'continue') await digInNow('逃跑後夜間權衡庇護') // audit2125+NIGHT_TRADEOFF_V1
  if (bot.health < 16 && !nearestHostile(8)) await eatIfNeeded() // 低血拉開距離後立即進食回血
  return true
}


// NIGHT_RISK_V1:夜晚風險以「會不會生怪」為準,不以黃昏時鐘一刀切。
// Java 1.21.4 地表敵對首刷:晴 tod13188、雨12969、雷雨12648;末刷晴22812、雨23031、雷雨23352。
// 地下/陰影:方塊光=0 且內部光<=7 即刷怪風險(白天洞穴照常),火把方塊光>0 使腳下不刷。
// 黃昏光照安全可續作,只依回床/庇護距離+封洞時間預留 lead;附近敵對/低血提前。
// NIGHT_TRADEOFF_V1 (2026-12-15 使用者糾正:不要空背包/有物資01標準,要讓agent決定)
// 死亡成本只提供連續資訊:物資/XP價值、重生恢復成本、滿血滿飽重置收益。
// 夜間選擇比較續推進/庇護工作/睡床的預期效用:推進收益、庇護收益、死亡機率、
// 敵對/地形/血食/裝備/床箱距離/距天亮/附近機會/切換成本一起權衡。沒有背包分類門檻:
// 空背包也可能因敵近、低血、近天亮、無機會而庇護;滿裝也可能因安全、高機會而續推進。
function deathCostDecision (items = [], xpLevel = 0) {
  let itemValue = 0
  const xpValue = Math.max(0, xpLevel) * 0.8
  const valuable = []
  for (const it of items || []) {
    const name = String(it.name || it); const count = Math.max(1, it.count || 1)
    let v = 0.15 // 泥土/沙礫/種子/樹苗等廉價雜物
    if (/^(diamond|netherite)_/.test(name) || ['diamond','netherite_ingot','netherite_scrap','ancient_debris','elytra','totem_of_undying','enchanted_golden_apple'].includes(name)) v = 30
    else if (/^(iron|golden|chainmail)_.*(sword|axe|pickaxe|shovel|hoe|helmet|chestplate|leggings|boots)$/.test(name) || ['shield','bucket','water_bucket','lava_bucket','bow','crossbow','fishing_rod','saddle','name_tag'].includes(name)) v = 10
    else if (['iron_ingot','raw_iron','gold_ingot','raw_gold','copper_ingot','emerald','lapis_lazuli','redstone','blaze_rod','ender_pearl','obsidian'].includes(name)) v = 6
    else if (name.endsWith('_bed')) v = 8
    else if (/^stone_.*(sword|axe|pickaxe|shovel|hoe)$/.test(name) || ['crafting_table','furnace','chest','blast_furnace','smoker','anvil','enchanting_table'].includes(name)) v = 4
    else if (/^(cooked_|baked_)/.test(name) || ['bread','apple','golden_carrot','pumpkin_pie','mushroom_stew'].includes(name)) v = 3
    else if (/^wooden_.*(sword|axe|pickaxe|shovel|hoe)$/.test(name) || /^leather_/.test(name)) v = 1.5
    else if (['beef','porkchop','mutton','chicken','rabbit','cod','salmon','carrot','potato','beetroot','sweet_berries','melon_slice','cookie'].includes(name)) v = 1.2
    else if (name.endsWith('_log') || name.endsWith('_stem')) v = 0.8
    else if (['coal','charcoal','flint','string','bone','gunpowder','wheat','sugar_cane','leather','wool'].includes(name) || name.endsWith('_wool')) v = 0.6
    else if (name.endsWith('_planks') || ['cobblestone','cobbled_deepslate','stone','torch','stick','glass','brick'].includes(name)) v = 0.25
    itemValue += v * count
    if (v >= 3) valuable.push(name + 'x' + count)
  }
  const score = +(itemValue + xpValue).toFixed(2)
  return { score, itemValue: +itemValue.toFixed(2), xpValue: +xpValue.toFixed(2), valuable,
    info: 'death-cost info: item value ' + (+itemValue.toFixed(2)) + ' + XP value ' + (+xpValue.toFixed(2)) + (valuable.length ? ' (' + valuable.join(',') + ')' : '') + '; weigh with risk/gain, not a category' }
}
function deathCost () {
  try {
    const items = [...inv()]
    for (const slot of [5, 6, 7, 8, 45]) { const it = bot.inventory.slots[slot]; if (it && !items.includes(it)) items.push(it) }
    return deathCostDecision(items, bot.experience?.level || 0)
  } catch { return { score: null, itemValue: null, xpValue: null, valuable: [], info: 'inventory read failed, death cost unknown; judge from other risk/gain info' } }
}
function nightTradeoffDecision (s = {}) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(+v) ? +v : lo))
  const logistic = x => 1 / (1 + Math.exp(-x))
  const hp = clamp(s.hp ?? 20, 0, 20); const food = clamp(s.food ?? 20, 0, 20)
  const cooked = Math.max(0, s.cooked || 0); const armor = clamp(s.armor || 0, 0, 4)
  const hostileDist = s.hostileDist == null ? 999 : s.hostileDist
  const hostileCount = Math.max(0, s.hostileCount || 0)
  const dangerousCount = Math.max(0, s.dangerousCount || 0)
  const minsToDawn = clamp(s.minsToDawn ?? 5, 0, 12)
  const horizonMin = clamp(s.horizonMin ?? Math.min(10, Math.max(2, minsToDawn || 10)), 1, 12)
  const spawnIntensity = s.surfaceSpawn || s.deepDark ? 1 : s.leadWindow ? clamp(1 - (s.secondsToSpawn || 0) / 600, 0.25, 0.9) : s.localDark ? 0.35 : 0.05
  const hostilePressure = hostileCount ? Math.exp(-Math.max(0, hostileDist) / 14) * (1 + Math.min(2, hostileCount - 1) * 0.55 + dangerousCount * 0.35) : 0
  const vulnerability = clamp(1.25 - hp / 28 - food / 90 - armor * 0.09 - (s.shield ? 0.16 : 0) - Math.min(0.18, (s.weaponDps || 1) * 0.025) - Math.min(0.12, (s.torches || 0) * 0.015) - Math.min(0.1, (s.blocks || 0) * 0.004), 0.35, 1.45)
  const enclosedFactor = s.enclosed ? 0.16 : 1
  const waterFactor = s.inWater ? 1.35 : 1
  const hazardContinue = (0.01 + spawnIntensity * 0.055 + hostilePressure * 0.45) * vulnerability * enclosedFactor * waterFactor
  const pContinue = clamp(1 - Math.exp(-hazardContinue * horizonMin), 0.005, 0.97)
  const shelterSetupExposure = s.enclosed ? 0.03 : clamp(0.25 + hostilePressure * 0.55 + Math.min(0.35, (s.shelterDist || 0) / 160) - Math.min(0.18, (s.blocks || 0) * 0.006), 0.08, 0.85)
  const pShelter = clamp(1 - Math.exp(-(0.003 + hazardContinue * shelterSetupExposure) * Math.min(horizonMin, 1.5)), 0.002, 0.9) // NIGHT_FLEE_SURROUND_V1 封洞暴露只有設置那1-2分鐘,封好後風險低;舊版用整個horizon使庇護死亡機率接近續推進,效用永遠輸
  const bedDist = s.bedDist == null ? 999 : s.bedDist
  const sleepTravel = s.bedItem ? 0.18 : clamp(bedDist / 90, 0.1, 1.4)
  const pSleep = s.bedReachable ? clamp(1 - Math.exp(-(0.006 + hazardContinue * sleepTravel) * Math.min(horizonMin, 4)), 0.003, 0.9) : 1

  const deathCostScore = s.deathCostScore == null ? 6 : Math.max(0, s.deathCostScore)
  const recoveryCost = clamp(s.recoveryCost ?? (3 + Math.min(8, (s.respawnDist || 0) / 24) + Math.min(5, (s.chestDist || 999) / 32)), 1, 18)
  const resetBenefit = clamp((20 - hp) * 0.22 + (20 - food) * 0.16, 0, 7)
  const interruptionCost = 7 // 死亡不扣分,但重生/回程/重做會吃掉推進時間
  const netDeathLoss = Math.max(0, deathCostScore + recoveryCost + interruptionCost - resetBenefit)
  const injuryCost = clamp(hostilePressure * (24 - hp) * 0.35 + spawnIntensity * Math.max(0, 12 - hp) * 0.18, 0, 10)

  const opportunity = clamp(s.opportunityScore || 0, 0, 14)
  const need = clamp((s.missingPick ? 7 : 0) + (s.missingStonePick ? 4 : 0) + (s.missingSword ? 3 : 0) + (s.missingFurnace ? 2.5 : 0) +
    Math.max(0, 6 - cooked) * 1.15 + (s.ironDone ? 0 : 4.5) + (s.baseDone ? 0 : 2.5) + (s.chestKnown ? 0 : 1.5) + Math.max(0, 8 - (s.torches || 0)) * 0.22, 0, 24)
  // NIGHT_FLEE_SURROUND_V1 推進收益要乘實際做得成的比例:怪壓/刷怪/無武器甲食時夜間地表多半在逃跑遊蕩,
  // 缺料need再高也兌現不了。舊版空背包need+機會灌爆progressGain,死亡成本低就整夜外面遊蕩。
  const progressEffectiveness = clamp(1 - hostilePressure * 0.62 - spawnIntensity * (0.34 - Math.min(0.2, (s.weaponDps || 1) * 0.028) - armor * 0.03 - (s.shield ? 0.05 : 0)) - Math.max(0, 10 - hp) * 0.02 - Math.max(0, 8 - food) * 0.015, 0.08, 1)
  const progressGain = +((2.5 + need + opportunity) * horizonMin / 10 * (s.enclosed ? 0.55 : 1) * progressEffectiveness).toFixed(2)
  const shelterWork = clamp((s.enclosed ? 3 : 0) + (s.hasPick ? 3.5 : 0) + (s.rawFood > 0 ? 2.5 : 0) + (s.rawIron > 0 ? 3 : 0) +
    (s.farmNear ? 2 : 0) + (s.chestNear ? 1.5 : 0) + Math.min(2, (s.torches || 0) * 0.2), 0, 14)
  const shelterBaseline = spawnIntensity * (3.2 + hostilePressure * 5 + vulnerability * 1.6) + Math.min(3, minsToDawn * 0.35) // NIGHT_FLEE_SURROUND_V1 庇護本身價值:避開刷怪夜+等天亮,無鎬無生食時shelterWork=0不代表庇護沒價值
  const shelterGain = +((shelterWork + shelterBaseline) * horizonMin / 10).toFixed(2)
  const sleepGain = s.bedReachable ? +(2 + Math.min(9, minsToDawn * 0.85) + (s.hasRespawn ? 0 : 2.5)).toFixed(2) : -999
  const shelterSetupCost = s.enclosed ? 0.3 : clamp(1.2 + Math.min(4, (s.shelterDist || 0) / 28) + Math.max(0, 12 - (s.blocks || 0)) * 0.12, 0.5, 7)
  const switchingCost = clamp(s.switchingCost ?? 0.7, 0, 3)
  const inertia = 1.4 // NIGHT_FLEE_SURROUND_V1 選擇遲滯:效用接近時不每2秒翻轉continue/shelter目標亂跳;怪壓大時效用差自然蓋過
  const utilities = {
    continue: +(progressGain - pContinue * netDeathLoss - injuryCost + (s.enclosed ? 0 : switchingCost) + (s.previousChoice === 'continue' ? inertia : 0)).toFixed(2),
    shelter: +(shelterGain - pShelter * netDeathLoss - shelterSetupCost + (s.enclosed ? switchingCost : 0) + (s.previousChoice === 'shelter' ? inertia : 0)).toFixed(2),
    sleep: s.bedReachable ? +(sleepGain - pSleep * netDeathLoss - sleepTravel * 1.5).toFixed(2) : -999
  }
  const choice = Object.entries(utilities).sort((a, b) => b[1] - a[1])[0][0]
  const sorted = Object.values(utilities).sort((a, b) => b - a)
  const margin = +(sorted[0] - sorted[1]).toFixed(2)
  const factors = [
    'deathCost ' + deathCostScore, 'recoveryCost ' + (+recoveryCost.toFixed(1)), 'resetBenefit ' + (+resetBenefit.toFixed(1)),
    'pDeathContinue ' + (+pContinue.toFixed(2)), 'pDeathShelter ' + (+pShelter.toFixed(2)),
    'progressGain ' + progressGain, 'shelterGain ' + shelterGain, 'hostileDist ' + (hostileDist >= 999 ? 'none' : Math.round(hostileDist)),
    'minsToDawn ~' + (+minsToDawn.toFixed(1)), 'opportunity ' + (+opportunity.toFixed(1))
  ]
  return { choice, utilities, margin, confidence: +logistic(margin / 3).toFixed(2),
    deathProbability: { continue: +pContinue.toFixed(3), shelter: +pShelter.toFixed(3), sleep: s.bedReachable ? +pSleep.toFixed(3) : null },
    deathCostScore, recoveryCost: +recoveryCost.toFixed(2), resetBenefit: +resetBenefit.toFixed(2), netDeathLoss: +netDeathLoss.toFixed(2),
    progressGain, shelterGain, sleepGain: s.bedReachable ? sleepGain : null, injuryCost: +injuryCost.toFixed(2),
    horizonMin: +horizonMin.toFixed(1), spawnIntensity: +spawnIntensity.toFixed(2), hostilePressure: +hostilePressure.toFixed(2),
    factors, reason: 'agent tradeoff chose ' + choice + ': utility continue ' + utilities.continue + ' / shelter ' + utilities.shelter + ' / sleep ' + utilities.sleep + '; ' + factors.join(', ') }
}
function nightTradeoffSnapshot (risk) {
  const p = bot.entity.position
  const hostiles = hostilesWithin(32)
  const dangerous = hostiles.filter(h => ['creeper','skeleton','stray','enderman','witch','pillager'].includes(h.name))
  let animalsDist = 999; let sheepDist = 999
  try { for (const e of Object.values(bot.entities || {})) { if (!e || !e.position || !ANIMALS.includes(e.name)) continue; const d = e.position.distanceTo(p); animalsDist = Math.min(animalsDist, d); if (e.name === 'sheep') sheepDist = Math.min(sheepDist, d) } } catch {}
  const reserve = foodReserve()
  const dc = deathCost()
  const bedItem = inv().some(i => i.name.endsWith('_bed'))
  const bedDist = memory.bed ? p.distanceTo(new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)) : 999
  const chestDist = memory.chest ? p.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) : 999
  const baseAnchor = memory.base || memory.bed || (memory.starterBase && memory.starterBase.site) || null
  const respawnDist = baseAnchor ? p.distanceTo(new Vec3(baseAnchor.x, baseAnchor.y, baseAnchor.z)) : 96
  const tod = bot.time ? bot.time.timeOfDay : 18000
  const minsToDawn = isNight() ? Math.max(0, (23500 - tod) / 1000 * 50 / 60) : Math.max(0, ((24000 - tod + 23500) % 24000) / 1000 * 50 / 60)
  const nearby = nearbyBlocksCached()
  const opportunityScore = Math.max(0, 7 - animalsDist / 8) + Math.max(0, 4 - sheepDist / 12) +
    (nearby.iron_ore || nearby.deepslate_iron_ore ? 6 : 0) + (nearby.coal_ore || nearby.deepslate_coal_ore ? 3 : 0) +
    (reserve.carryRaw > 0 ? 2 : 0)
  return { hp: bot.health, food: bot.food, cooked: reserve.carryCooked, rawFood: reserve.carryRaw, rawIron: count('raw_iron'),
    armor: [5,6,7,8].filter(i => bot.inventory.slots[i]).length,
    shield: bot.inventory.slots[45]?.name === 'shield' || has('shield'),
    weaponDps: has('diamond_sword') ? 7 : has('iron_sword') ? 6 : has('stone_sword') ? 5 : has('wooden_sword') ? 4 : inv().some(i => i.name.endsWith('_pickaxe')) ? 3 : 1,
    torches: count('torch'), blocks: countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS]),
    hostileDist: hostiles.length ? hostiles[0].d : 999, hostileCount: hostiles.length, dangerousCount: dangerous.length,
    surfaceSpawn: risk.surfaceSpawn, deepDark: risk.deepDark, leadWindow: risk.leadWindow, localDark: risk.localDark,
    secondsToSpawn: risk.secondsToSpawn, minsToDawn, enclosed: isEnclosedNow(), inWater: physicallyInWater(),
    bedItem, bedDist, bedReachable: isNight() && (bedItem || bedDist <= 96), hasRespawn: !!memory.bed,
    shelterDist: risk.shelterDist, chestDist, respawnDist, opportunityScore,
    missingPick: !inv().some(i => i.name.endsWith('_pickaxe')), missingStonePick: !['stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'].some(n => has(n)),
    missingSword: !inv().some(i => i.name.endsWith('_sword') || i.name.endsWith('_axe')), missingFurnace: !has('furnace') && !memory.furnacePlaced,
    hasPick: inv().some(i => i.name.endsWith('_pickaxe')), ironDone: ironGearDone(),
    baseDone: !!(memory.starterBase && memory.starterBase.done), chestKnown: has('chest') || !!memory.chest,
    farmNear: !!(memory.farm && p.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)) <= 32), chestNear: chestDist <= 24,
    deathCostScore: dc.score, deathCost: dc, previousChoice: globalThis.__lastNightTradeoffChoice || null }
}
function nightTradeoff (risk) {
  const now = Date.now()
  if (globalThis.__nightTradeoffCache && now - globalThis.__nightTradeoffCache.at < 1500) return globalThis.__nightTradeoffCache.value // 高頻nightRisk共用1.5s權衡快照,避免重掃
  const r = risk || nightRiskRaw()
  const snap = nightTradeoffSnapshot(r)
  const decision = nightTradeoffDecision(snap)
  const value = { ...decision, deathCost: snap.deathCost, inputs: { hp: snap.hp, food: snap.food, cooked: snap.cooked, hostileDist: snap.hostileDist >= 999 ? null : +snap.hostileDist.toFixed(1), hostileCount: snap.hostileCount, enclosed: snap.enclosed, bedDist: snap.bedDist >= 999 ? null : Math.round(snap.bedDist), chestDist: snap.chestDist >= 999 ? null : Math.round(snap.chestDist), opportunityScore: +snap.opportunityScore.toFixed(2), minsToDawn: +snap.minsToDawn.toFixed(1) }, at: new Date(now).toISOString() }
  globalThis.__nightTradeoffCache = { at: now, value }
  if (globalThis.__lastNightTradeoffChoice !== value.choice || now - (globalThis.__nightTradeoffLogAt || 0) > 60000) {
    globalThis.__lastNightTradeoffChoice = value.choice; globalThis.__nightTradeoffLogAt = now
    if (r.surfaceSpawn || r.leadWindow || r.deepDark || isNight()) log('[夜間權衡]', value.reason)
  }
  return value
}
function nightRiskCalc (input = {}) {
  const tod = input.tod ?? 6000
  const weather = input.weather || 'clear'
  const win = weather === 'thunder' ? { start: 12648, end: 23352 } : weather === 'rain' ? { start: 12969, end: 23031 } : { start: 13188, end: 22812 }
  const anchors = weather === 'thunder'
    ? [[0,10],[11941,10],[13670,4],[22331,4],[23701,9],[24000,10]]
    : weather === 'rain'
      ? [[0,12],[12010,12],[13670,4],[22331,4],[23992,12],[24000,12]]
      : [[0,15],[12040,15],[13670,4],[22331,4],[23961,15],[24000,15]]
  let internalSky = anchors[anchors.length - 1][1]
  for (let i = 1; i < anchors.length; i++) {
    if (tod <= anchors[i][0]) {
      const [t0, v0] = anchors[i - 1]; const [t1, v1] = anchors[i]
      internalSky = t1 === t0 ? v1 : v0 + (v1 - v0) * (tod - t0) / (t1 - t0)
      break
    }
  }
  const skyLight = input.skyLight ?? 15
  const blockLight = input.blockLight ?? 0
  const internalLight = Math.max(blockLight, internalSky - (15 - skyLight))
  const surfaceSpawn = tod >= win.start && tod <= win.end
  const spawnableHere = blockLight === 0 && internalLight <= 7
  const localDark = spawnableHere && skyLight < 15
  const secondsToSpawn = surfaceSpawn ? 0 : tod < win.start ? (win.start - tod) / 20 : (24000 - tod + win.start) / 20
  const shelterDist = input.shelterDist ?? null
  let leadTicks = shelterDist == null ? 1200 : Math.max(600, Math.min(3600, Math.round(shelterDist * 6 + 600)))
  if ((input.hp ?? 20) < 12) leadTicks += 600
  if (input.hasBlocks === false) leadTicks += 300
  const leadWindow = tod > 9000 && tod < win.start && (win.start - tod) <= leadTicks
  const hostileClose = (input.hostileDist ?? 999) <= 16
  const surfaceShelterDue = surfaceSpawn || leadWindow // ARBITER_V1: daytime hostileClose alone = combat reflex, not shelter (death#57/watch deadlock); night already covered by surfaceSpawn/deepDark
  // 審計1555 P1:白天近地表水坑/樹蔭/淺坑 sky=0 判 spawnableHere 就 mustShelter,
  // bot 上午 tod5900-7355 反覆挖緊急洞封頂->天亮離開->落水->再封洞,食物16->13零進展。
  // 近地表(y>=55)白天局部暗正確動作是脫困/移動到光亮處/插火把,不是原地封洞;
  // 深洞(y<55或未知)白天暗處仍照舊封閉,夜間刷怪/預留/敵近不變。
  const deepDark = spawnableHere && (input.y == null || input.y < 55)
  const shelterDue = surfaceShelterDue || deepDark
  const enclosed = !!input.enclosed
  const mustShelter = shelterDue && !enclosed
  const level = hostileClose ? 'hostile' : (surfaceSpawn || deepDark) ? 'spawn' : leadWindow ? 'return' : spawnableHere ? 'localdark' : (tod >= 11000 && tod < win.start) ? 'dusk' : 'safe'
  return { tod, weather, spawnStart: win.start, spawnEnd: win.end, skyLight, blockLight,
    internalLight: +internalLight.toFixed(1), surfaceSpawn, spawnableHere, localDark,
    underground: skyLight <= 7, secondsToSpawn: Math.round(secondsToSpawn), shelterDist,
    leadTicks, leadSeconds: Math.round(leadTicks / 20), leadWindow, hostileClose, deepDark,
    surfaceShelterDue, shelterDue, enclosed, mustShelter, canWork: !mustShelter && !hostileClose, level }
}
function duskShelterHold () { // audit1625死亡#44:封洞成功後距刷怪33s(lead30s)被escapeIfEnclosed挖出地表,9s脫困+重封失敗落水溺屍死;黃昏距刷怪<lead+120s封閉=庇護不挖出
  try { const r = nightRisk(); if (r.nightTradeoff.choice === 'continue') return false; return r.surfaceSpawn || r.leadWindow || (r.tod > 9000 && r.tod < r.spawnStart && r.secondsToSpawn < r.leadSeconds + 120) } catch { return false } // NIGHT_TRADEOFF_V1
}
function nightRiskRaw () {
  const tod = bot.time ? bot.time.timeOfDay : 6000
  const weather = bot.thunderState ? 'thunder' : bot.isRaining ? 'rain' : 'clear'
  let skyLight = 15; let blockLight = 0
  try {
    const pp = bot.entity.position.floored()
    const feet = bot.blockAt(pp); const head = bot.blockAt(pp.offset(0, 1, 0))
    skyLight = Math.max(feet?.skyLight ?? 0, head?.skyLight ?? 0)
    blockLight = Math.max(feet?.light ?? 0, head?.light ?? 0)
  } catch {}
  let shelterDist = null
  try {
    const anchors = [memory.bed, memory.shelter, memory.base, memory.starterBase && memory.starterBase.site].filter(Boolean)
    if (anchors.length) shelterDist = Math.round(Math.min(...anchors.map(a => bot.entity.position.distanceTo(new Vec3(a.x, a.y, a.z)))))
  } catch {}
  let hostileDist = 999
  try { const h = nearestHostile(32); if (h) hostileDist = +bot.entity.position.distanceTo(h.position).toFixed(1) } catch {}
  let enclosed = false; try { enclosed = isEnclosedNow() } catch {}
  const hasBlocks = countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS]) > 0
  const _r = nightRiskCalc({ tod, weather, skyLight, blockLight, enclosed, hostileDist, shelterDist, hp: bot.health, hasBlocks, y: bot.entity.position.y })
  return { ..._r, hostileDist } // NIGHT_TRADEOFF_V1:raw只給事實風險,不含背包分類
}
function nightRisk () {
  const _r = nightRiskRaw()
  const _nt = nightTradeoff(_r)
  const mustShelter = _r.shelterDue && !_r.enclosed && _nt.choice !== 'continue'
  return { ..._r, mustShelter, canWork: !mustShelter && !_r.hostileClose, deathCost: _nt.deathCost, nightTradeoff: _nt }
}
function logNightRisk (r = nightRisk()) { // audit-1755: NO_THRESHOLD部署誤刪定義,呼叫端(snapshot/shelterForNight/mainLoop)仍在,恢復
  if (globalThis.__nightRiskLevel === r.level) return r
  const prev = globalThis.__nightRiskLevel; globalThis.__nightRiskLevel = r.level
  if (prev) log('[夜晚風險]', prev, '->', r.level, 'tod=', r.tod, '天氣=', r.weather, '刷怪起點=', r.spawnStart, '距刷怪秒=', r.secondsToSpawn, '預留秒=', r.leadSeconds, 'sky/block/internal=', r.skyLight + '/' + r.blockLight + '/' + r.internalLight, '地表刷怪=', r.surfaceSpawn, '腳下可刷=', r.spawnableHere, '封閉=', r.enclosed, '敵距=', r.hostileDist, posStr())
  return r
}
function outdoorWorkOk () { return true } // NO_THRESHOLD:戶外工作門刪除

function isNight () {
  const t = bot.time ? bot.time.timeOfDay : 6000
  return t > 12500 && t < 23500
}

// ===== NIGHT_CAPABILITY_V1 常規玩家夜間分級(2026-12-14使用者:有床睡床;學會戰鬥/裝備達標可夜間活動) =====
// tier0能力不足封洞; tier1封閉庇護內工作; tier2照明基地農耕/冶煉/整理/地下挖礦;
// tier3盾甲武器血食火把方塊全達標且敵對少,有限短距探索/收集/挖礦/單怪戰鬥。
// 床永遠優先於夜行(跳夜+重生點);血食下降/多怪/高危怪接近即降級,反射層接管。
function nightCapability () {
  const tod = bot.time ? bot.time.timeOfDay : 6000
  const armorSlots = [5,6,7,8].map(i => bot.inventory.slots[i]).filter(Boolean)
  const armor = armorSlots.length
  const strongArmor = armorSlots.filter(i => /^(iron|diamond|netherite)_/.test(i.name)).length
  const shield = bot.inventory.slots[45]?.name === 'shield' || has('shield')
  const weapon = ['iron_sword','diamond_sword','netherite_sword','stone_sword','iron_axe','stone_axe'].some(n => has(n))
  const reserve = foodReserve()
  const cooked = reserve.carryCooked
  const torches = count('torch')
  const blocks = countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS])
  const hostiles = hostilesWithin(16)
  const dangerous = hostiles.filter(h => ['creeper','skeleton','stray','enderman','witch','pillager'].includes(h.name) && h.d < 16)
  const enclosed = (() => { try { return isEnclosedNow() } catch { return false } })()
  const anchors = [memory.base, memory.bed, memory.chest, memory.starterBase && memory.starterBase.center].filter(Boolean)
  const baseDist = anchors.length ? Math.min(...anchors.map(a => bot.entity.position.distanceTo(new Vec3(a.x, a.y, a.z)))) : 999
  const feet = bot.blockAt(bot.entity.position); const head = bot.blockAt(bot.entity.position.offset(0,1,0))
  const blockLight = Math.max(feet?.light ?? 0, head?.light ?? 0)
  const litBase = enclosed || (baseDist <= 24 && blockLight >= 8)
  const bedItem = inv().some(i => i.name.endsWith('_bed'))
  const bedDist = memory.bed ? bot.entity.position.distanceTo(new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)) : 999
  const bedReachable = isNight() && (bedItem || bedDist <= 48) // NO_THRESHOLD
  const baseReady = true // NO_THRESHOLD
  const fieldReady = true // NO_THRESHOLD
  const tier = !isNight() ? 3 : fieldReady ? 3 : baseReady ? 2 : enclosed ? 1 : 0
  const missing = []
  if (!shield && armor < 2) missing.push('盾/甲<2'); if (!weapon) missing.push('武器')
  if (bot.health < 12) missing.push('hp<12'); if (bot.food < 12) missing.push('飽食<12')
  if (cooked < 1) missing.push('熟食<1'); if (torches < 4) missing.push('火把<4') // BOLD missing對齊tier2
  if (!litBase) missing.push('非照明基地/未封閉'); if (hostiles.length > 1) missing.push('敵對>1')
  return { tier, mode: bedReachable ? 'sleep_first' : tier >= 3 ? 'limited_field' : tier === 2 ? 'lit_base_work' : tier === 1 ? 'enclosed_work' : 'seal_shelter',
    bedReachable, bedDist: Math.round(bedDist), baseDist: Math.round(baseDist), blockLight, enclosed, litBase,
    shield, armor, strongArmor, weapon, hp: bot.health, food: bot.food, cooked, torches, blocks,
    hostiles: hostiles.map(h => h.name + '@' + h.d.toFixed(0)), missing,
    rule: '有床先睡; tier2照明基地農耕冶煉整理地下礦; tier3有限夜行; 不足封洞' }
}
const NIGHT_BASE_TASKS = ['sleep','cookFood','eat','placeTorch','nightShelter','sealShelter','equipArmor','discardJunk','craftTorches','escapeWater','farmCycle','breedAnimals','smeltIron','organizeInventory','chestStore','craftChain','craftIronGear','staircaseMine','mineCoal','mineIron','collectDrops']
const NIGHT_FIELD_TASKS = [...NIGHT_BASE_TASKS, 'collectFood','huntFood','gatherWood','mineStone','collectSeeds','scanSurroundings','returnBase','returnBed','unstuck'] // EXPLORE_DEPRIORITIZE_V1:夜間任務不含explore
function nightTaskAllowed (id) { return true } // NO_THRESHOLD:夜間任務白名單/tier 門全刪
async function nightRoutine () {
  const _ntRoutine = nightTradeoff()
  const nc = nightCapability()
  if (_ntRoutine.choice === 'sleep') { if (await placeBedAndSleep()) return true; await shelterForNight({ explicit: true }); return true } // NIGHT_TRADEOFF_V1
  if (_ntRoutine.choice === 'shelter' && !nc.enclosed && !nc.litBase) { await shelterForNight({ explicit: true }); return true } // NIGHT_TRADEOFF_V1:選庇護先封閉,不因tier改去野外收集
  if (_ntRoutine.choice === 'shelter') {
    await placeTorchIfDark(true)
    if (memory.farm && nc.baseDist <= 24) return await runSkill('farmCycle', () => farmCycle(), () => true)
    if (countAny(RAW_FOOD_ITEMS) > 0 && chooseFuel(1)[0]) return await runSkill('cookFood', () => cookFood(), () => true) // RAW_EAT_V1 無燃料不派cook迴圈
    if (has('raw_iron')) return await runSkill('smeltIron', () => smeltGeneric('raw_iron','iron_ingot',8), () => true)
    if (needsStorage()) return await runSkill('chestStore', () => chestDepositWithdraw(), () => true)
    if (inv().some(i => i.name.endsWith('_pickaxe'))) return await runSkill('staircaseMine', () => staircaseMine(), () => count('raw_iron') + count('iron_ingot') > 0)
    await shelterForNight({ explicit: true }); return true
  }
  if (Date.now() - (globalThis.__lastNightCapLogAt || 0) > 60000) { globalThis.__lastNightCapLogAt = Date.now(); log('[夜間分級] tier=', nc.tier, nc.mode, '床可達=', nc.bedReachable, '基地距=', nc.baseDist, '光=', nc.blockLight, '盾=', nc.shield, '甲=', nc.armor, '熟食=', nc.cooked, '火把=', nc.torches, '敵對=', nc.hostiles.join(',') || '無', '缺=', nc.missing.join(',') || '無') }
  if (nc.tier >= 3 && !nc.bedReachable) {
    // 有限夜行一輪一件事,每輪重評;敵對/血食變化反射與分級立即降級
    if (memory.farm && nc.baseDist <= 24) return await runSkill('farmCycle', () => farmCycle(), () => true)
    if (countAny(RAW_FOOD_ITEMS) > 0 && chooseFuel(1)[0]) return await runSkill('cookFood', () => cookFood(), () => true) // RAW_EAT_V1 無燃料不派cook迴圈
    if (has('raw_iron')) return await runSkill('smeltIron', () => smeltGeneric('raw_iron','iron_ingot',8), () => true)
    if (needsStorage()) return await runSkill('chestStore', () => chestDepositWithdraw(), () => true)
    if (!ironGearDone() && ['stone_pickaxe','iron_pickaxe','diamond_pickaxe'].some(n => has(n))) return await runSkill('mineIron', () => mineOre(['iron_ore','deepslate_iron_ore'], 'raw_iron', count('raw_iron') + 6), () => count('raw_iron') + count('iron_ingot') > 0) // audit1855d:舊呼叫未定義mineIron()夜間連續熔斷18次;無鎬不排挖鐵
    if (isEnclosedNow() && nightTradeoff().choice !== 'continue') { await shelterForNight(); return true } // NIGHT_TRADEOFF_V1:agent選擇庇護才留在封閉處工作
    return await runSkill('collectFood', () => collectFood(), () => countAny(COOKED_FOODS) > 0) // BOLD
  }
  if (nc.tier === 2) {
    await placeTorchIfDark(true)
    if (memory.farm && nc.baseDist <= 24) return await runSkill('farmCycle', () => farmCycle(), () => true)
    if (countAny(RAW_FOOD_ITEMS) > 0 && chooseFuel(1)[0]) return await runSkill('cookFood', () => cookFood(), () => true) // RAW_EAT_V1 無燃料不派cook迴圈
    if (has('raw_iron')) return await runSkill('smeltIron', () => smeltGeneric('raw_iron','iron_ingot',8), () => true)
    if (needsStorage()) return await runSkill('chestStore', () => chestDepositWithdraw(), () => true)
    return await runSkill('staircaseMine', () => staircaseMine(), () => count('raw_iron') + count('iron_ingot') > 0) // BOLD tier2夜間階梯挖礦,不整理乾等
  }
  if (!sheltered) return await runSkill('nightShelter', async () => { await shelterForNight(); return sheltered }, () => sheltered)
  await shelterForNight(); return true
}

async function nightWork () {
  if (nightTradeoff().choice === 'continue') { sheltered = false; setGoal('夜間權衡續推進'); if (isEnclosedNow()) await escapeIfEnclosed(); return } // NIGHT_TRADEOFF_V1
  // 審計0825 P0:sheltered旗標過期未複檢,(17,71,859)僅2面牆未封閉仍進nightWork乾等9s/輪,骷髏射擊+蜘蛛闖入夜間逃跑連死#23-27;未封閉先封洞不乾等
  if (isNight() && !isEnclosedNow()) { log('[夜間工作] 未封閉(sheltered旗標=', sheltered, ')先挖洞封閉不乾等', posStr()); sheltered = false; await digInNow('nightWork未封閉'); return }
  // 高手夜間行動：不靜止等待。庇護所內合成/冶煉/整理/往下挖礦，HUD 顯示距天亮
  const t = bot.time ? bot.time.timeOfDay : 18000
  const minsToDawn = Math.max(0, Math.round((23500 - t) / 1000 * 50 / 60))
  const nm = nightMine() // NIGHT_MINE_V1:hp6.7/food0封閉有鎬無近敵=cautious安全夜挖,不一律乾等;hp<=4才保命等待
  if (!nm.ok && (bot.health <= 4 || (bot.health <= 10 && bot.food === 0 && countAny(FOODS) === 0))) { // 審計1325 P1低血保命等待,僅decision=no時
    setGoal(`夜晚低血庇護等待天亮｜距天亮約${minsToDawn}分鐘`)
    await placeTorchIfDark(true); await eatIfNeeded()
    if (Date.now() - (globalThis.__lastLowHpNightLogAt || 0) > 60000) { globalThis.__lastLowHpNightLogAt = Date.now(); log('[夜間工作] 低血hp=', bot.health.toFixed(1), 'food=', bot.food, '封閉等待不挖礦擴隧', posStr()) }
    busyLooking = true; try { await bot.look(bot.entity.yaw + 0.9, -0.05, false) } catch {}; busyLooking = false
    await sleepUnlessReseal(15000) // SURVIVAL_FSM_V1:補封請求提早交回主迴圈
    stateLog('夜間工作'); return
  }
  const nightFoodOk = nm.ok || foodExpeditionOk('mine') || (bot.food >= 16 && foodReserve().carryCooked >= 1) // NIGHT_MINE_V1 decision通過即挖,不再被熟食門擋整夜
  setGoal(!inv().some(i => i.name.endsWith('_pickaxe')) ? `夜晚庇護等待天亮(無鎬)｜距天亮約${minsToDawn}分鐘` : !nightFoodOk ? `夜晚封閉等待天亮(${nm.blockers.join('/') || '熟食不足'})｜距天亮約${minsToDawn}分鐘` : `夜晚地下工作/探礦｜距天亮約${minsToDawn}分鐘`) // 審計1225+1325:標籤與實際一致
  await placeTorchIfDark(true)
  await eatIfNeeded()
  await organizeHotbar()
  const nearTable = findBlocks(['crafting_table'], 5, 2)
  // 審計2058 P1:無鎬+材料齊全時夜間閒置整夜(工作台在背包未放置);庇護所內 ensureTable 挖壁龕合成木鎬,不離開庇護所
  // 21:10待部署補回:ensureBasics 節流60s(無鎬合成除外),避免每輪 goal 閃爍整理背包
  const noPickCraft = !inv().some(i => i.name.endsWith('_pickaxe')) && countAny(PLANKS) >= 3 && count('stick') >= 2
  // audit1325:背包未變時每65s ensureBasics->整理背包無變更空轉整夜;同簽名跳過,材料變化才重跑
  const _nightInvSig = invStr()
  if (noPickCraft || (nearTable.length && Date.now() - (globalThis.__lastNightEnsureAt || 0) > 60000 && globalThis.__lastNightEnsureInv !== _nightInvSig)) { globalThis.__lastNightEnsureAt = Date.now(); globalThis.__lastNightEnsureInv = _nightInvSig; await ensureBasics(); globalThis.__lastNightEnsureInv = invStr() }
  if (countAny(RAW_FOOD_ITEMS) && has('furnace')) await cookFood()
  { const r = foodReserve(); if ((r.carryCooked > FOOD_TARGET.carry || (r.deficitCarry > 0 && r.chestCooked > 0)) && memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) < 24) await chestDepositWithdraw() }
  if (has('raw_iron') && has('furnace')) await smeltGeneric('raw_iron', 'iron_ingot', 8)
  // 往下挖礦道：挖腳下方塊逐層下降找石頭/煤炭，天亮柱高回庇護所層
  const p = bot.entity.position.floored()
  const digTarget = bot.blockAt(p.offset(0, -1, 0))
  const canopyFloor = digTarget && (digTarget.name.endsWith('_leaves') || digTarget.name.endsWith('_log'))
  if (canopyFloor) { log('[夜間工作] 腳下是樹冠', digTarget.name, '不往下挖墜落,庇護等待天亮', posStr()); setGoal(`夜晚庇護等待天亮｜距天亮約${minsToDawn}分鐘`) }
  const stoneLike = digTarget && ['stone', 'andesite', 'diorite', 'granite', 'deepslate', 'cobblestone'].includes(digTarget.name)
  if (physicallyInWater()) { log('[夜間工作] 水中不挖礦,先自救上岸', posStr()); await escapeWater(); return } // 審計0355:水柱中nightWork續挖越陷越深
  if (!memory.nightAnchor || Date.now() - memory.nightAnchor.at > 12 * 60000) memory.nightAnchor = { y: memory.shelter ? memory.shelter.y : p.y, at: Date.now() } // 審計0355:錨點12分鐘過期(>一夜),昨夜舊錨點不得讓今夜地板下移y64->53
  if (memory.shelter && memory.shelter.y > memory.nightAnchor.y) memory.nightAnchor.y = memory.shelter.y // 本夜最高庇護層,shelter被低處新洞覆寫不得下移地板
  const nightFloorY = Math.max(40, memory.nightAnchor.y - (nm.ok ? nm.maxDepthBelowAnchor : 8)) // NIGHT_MINE_V1 cautious限深4
  const underBlock = bot.blockAt(p.offset(0, -2, 0)) // 審計0125:nightWork直下挖未查下方,挖穿腳下若是洞穴/熔岩直接墜落(emergencyHole有查、此處漏)
  let dugNight = false
  if (!nightFoodOk && Date.now() - (globalThis.__nightFoodLogAt || 0) > 60000) { globalThis.__nightFoodLogAt = Date.now(); log('[夜間食物檢查] 熟食', foodReserve().carryCooked, '飽食', bot.food, '不擴隧挖礦,封閉等待天亮collectFood') } // 審計1555:原每9秒洗版33次/8分,節流60s
  const shaftSides = [[1,0],[-1,0],[0,1],[0,-1]].filter(([dx,dz]) => { const a = bot.blockAt(p.offset(dx,-1,dz)); const b = bot.blockAt(p.offset(dx,0,dz)); return a && a.boundingBox === 'block' && b && b.boundingBox === 'block' }).length
  if (shaftSides < 3) log('[夜間挖礦] 腳下豎井側壁僅', shaftSides, '面,直下挖會破壞庇護圍封,改水平探礦/等待', posStr()) // 審計0425:地表庇護往下挖一格落到側壁開放層,主迴圈判夜間暴露->緊急洞連環下挖進水
  const vertFluid = digTarget && (fluidAdjacentTo(digTarget.position, new Set([`${p.x},${p.y},${p.z}`, `${p.x},${p.y - 2},${p.z}`])) || (underBlock && fluidAdjacentTo(underBlock.position, new Set([`${p.x},${p.y - 1},${p.z}`]))))
  if (vertFluid) log('[夜間挖礦] 腳下相鄰', vertFluid.name, vertFluid.position.toString(), '直下挖會灌水/熔岩,改水平/等待', posStr()) // 審計0955
  if (nightFoodOk && !vertFluid && shaftSides >= 3 && !canopyFloor && digTarget && digTarget.boundingBox === 'block' && !['bedrock', 'lava', 'water'].includes(digTarget.name) && underBlock && underBlock.boundingBox === 'block' && !['lava', 'water'].includes(underBlock.name) && p.y > nightFloorY && !(stoneLike && !inv().some(i => i.name.endsWith('_pickaxe')))) { // 審計2058:無鎬夜間不徒手往下挖石陷更深
    log('[夜間挖礦] 往下挖', digTarget.name, digTarget.position.toString())
    dugNight = await digBlock(digTarget, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'])
    await sleep(600)
    await collectDrops(6)
    // 側壁露出的礦優先挖（鐵/煤），其次石頭
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const side = [0,1].map(dy => bot.blockAt(bot.entity.position.floored().offset(dx, dy, dz))).find(b => b && ['coal_ore','deepslate_coal_ore','iron_ore','deepslate_iron_ore'].includes(b.name)) || bot.blockAt(bot.entity.position.floored().offset(dx, 0, dz))
      if (side && ['coal_ore','deepslate_coal_ore','iron_ore','deepslate_iron_ore'].includes(side.name)) { // 審計2155:夜間挖側壁普通石頭可能打通洞穴,skeleton 貼身突破庇護後逃出被射死;只挖礦不挖石牆
        log('[夜間挖礦] 側壁', side.name, side.position.toString())
        await digBlock(side, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'])
        await collectDrops(6)
        break
      }
    }
  }
  // 審計0155 P1:到下降上限(y53)後整夜乾等8分鐘只刷火把無位置(彈幕亦反映乾等/繞圈)。
  // 改水平探礦:選兩格高皆實心、再往前一格也實心(不打通洞穴/熔岩)的方向挖一格隧道前進,
  // 挖出空間後火把才有牆可插;距庇護所水平>14格不再延伸,避免天亮找不到豎井。
  if (nightFoodOk && !dugNight && !canopyFloor && inv().some(i => i.name.endsWith('_pickaxe'))) {
    const shelterXZ = memory.shelter ? Math.hypot(p.x - memory.shelter.x, p.z - memory.shelter.z) : 0
    { // 審計0325:距庇護>14舊版整夜原地空轉(-42,90,836 creeper4.9格);改只准往庇護方向挖,不朝近敵挖
      const TUNNELABLE = ['stone','andesite','diorite','granite','deepslate','cobblestone','dirt','gravel','coal_ore','deepslate_coal_ore','iron_ore','deepslate_iron_ore'] // 審計0325:移除grass_block,山坡表層挖穿露天
      const nearH = nearestHostile(8)
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        if (shelterXZ > (nm.ok ? nm.maxTunnelDist : 14) && memory.shelter && Math.hypot(p.x + dx - memory.shelter.x, p.z + dz - memory.shelter.z) >= shelterXZ) continue // NIGHT_MINE_V1 cautious限距8保留退路
        if (nearH && (nearH.position.x - p.x) * dx + (nearH.position.z - p.z) * dz > 0) continue
        const head = bot.blockAt(p.offset(dx, 1, dz)); const feetB = bot.blockAt(p.offset(dx, 0, dz))
        const beyondH = bot.blockAt(p.offset(dx * 2, 1, dz * 2)); const beyondF = bot.blockAt(p.offset(dx * 2, 0, dz * 2))
        const floorB = bot.blockAt(p.offset(dx, -1, dz))
        const roofB = bot.blockAt(p.offset(dx, 2, dz)); const beyondRoof = bot.blockAt(p.offset(dx * 2, 2, dz * 2))
        if (!head || !feetB || !TUNNELABLE.includes(head.name) || !TUNNELABLE.includes(feetB.name)) continue
        if (!beyondH || beyondH.boundingBox !== 'block' || !beyondF || beyondF.boundingBox !== 'block') continue // 前方是洞穴/空腔不打通
        if (!roofB || roofB.boundingBox !== 'block' || !beyondRoof || beyondRoof.boundingBox !== 'block') continue // 審計0325:前方上方無屋頂=山坡表層,挖了就露天被怪進隧道
        if (!floorB || floorB.boundingBox !== 'block' || ['lava','water'].includes(floorB.name)) continue
        const flood = memory.nightFlood
        if (flood && Date.now() - flood.at < 12 * 60000 && Math.hypot(p.x - flood.x, p.z - flood.z) < 24 && (flood.x - p.x) * dx + (flood.z - p.z) * dz > 0) { if (Date.now() - (globalThis.__lastFloodBanLogAt || 0) > 60000) { globalThis.__lastFloodBanLogAt = Date.now(); log('[夜間探礦] 方向', dx, dz, '朝本夜淹水點', flood.x, flood.z, '禁挖', posStr()) } continue } // 審計0955死亡#32
        const ignoreCells = new Set([`${p.x},${p.y},${p.z}`, `${p.x},${p.y + 1},${p.z}`, `${head.position.x},${head.position.y},${head.position.z}`, `${feetB.position.x},${feetB.position.y},${feetB.position.z}`])
        const adjFluid = fluidAdjacentTo(head.position, ignoreCells) || fluidAdjacentTo(feetB.position, ignoreCells)
        if (adjFluid) { if (Date.now() - (globalThis.__lastFluidBanLogAt || 0) > 60000) { globalThis.__lastFluidBanLogAt = Date.now(); log('[夜間探礦] 方向', dx, dz, '相鄰', adjFluid.name, adjFluid.position.toString(), '挖穿會灌水,禁挖', posStr()) } continue } // 審計0955死亡#32
        log('[夜間探礦] 水平隧道往', dx, dz, head.name, feetB.name, posStr())
        if (await digBlock(head, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe']) && await digBlock(feetB, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe'])) {
          await collectDrops(6)
          await gotoNear(p.offset(dx, 0, dz), 0, 6000)
          await placeTorchIfDark(true)
          dugNight = true
        }
        break
      }
      // 審計0925:隧尾距庇護>14時朝庇護方向是已挖通隧道(air非TUNNELABLE)、垂直/遠離方向全被距離守衛擋,整夜原地環顧乾等(23,62,829距庇護15格4分鐘不動);改走回庇護10格內,下一輪可垂直開支隧
      if (!dugNight && shelterXZ > (nm.ok ? nm.maxTunnelDist : 14) && memory.shelter) { log('[夜間探礦] 隧尾距庇護', Math.round(shelterXZ), '格無方向可挖,走回庇護附近開支隧'); if (await gotoNear(new Vec3(memory.shelter.x + 0.5, p.y, memory.shelter.z + 0.5), 10, 15000)) dugNight = true }
    }
  }
  // 自然環顧，讓直播畫面有動作(審計0125:有挖礦時跳過,舊版每格挖礦後環顧2.1s+productiveWait2.5s,約9s/格)
  if (!dugNight && !inv().some(i => i.name.endsWith('_pickaxe')) && count('cobblestone') >= 3 && count('stick') >= 2 && (has('crafting_table') || Math.max(...PLANKS.map(n => count(n))) >= 4) && Date.now() - (globalThis.__lastNightRecraftAt || 0) > 300000) { globalThis.__lastNightRecraftAt = Date.now(); log('[夜間工作] 鎬斷但材料齊(圓石', count('cobblestone'), '木棍', count('stick'), '),地下重合石鎬續挖不乾等'); try { await craft('stone_pickaxe') } catch {} } // 審計1225:石鎬夜挖斷裂、木板僅1合不了工作台整夜乾等;材料齊時先重合
  if (!dugNight && !inv().some(i => i.name.endsWith('_pickaxe'))) { setGoal(`夜晚庇護等待天亮(無鎬)｜距天亮約${minsToDawn}分鐘`); if (Date.now() - (globalThis.__lastNoPickLogAt || 0) > 60000) { globalThis.__lastNoPickLogAt = Date.now(); log('[夜間工作] 無鎬且材料不足合成(木板', countAny(PLANKS), '木棍', count('stick'), '),庇護等待天亮不徒手挖石', posStr()) } } // 審計0455:雙鎬斷後20:49-20:53原地4分50秒goal仍顯示探礦無說明
  if (!dugNight) { for (let i = 0; i < 3; i++) {
    busyLooking = true
    try { await bot.look(bot.entity.yaw + 0.9, -0.05 + i * 0.08, false) } catch {}
    busyLooking = false
    await sleep(700)
  } await sleepUnlessReseal(inv().some(i => i.name.endsWith('_pickaxe')) ? 5000 : 20000) } // SURVIVAL_FSM_V1 // 審計1225:無鎬等待舊版每約9s重入nightWork,goal在地下工作/等待天亮間閃爍刷log;無鎬拉長20s
  stateLog('夜間工作')
}


// ===== 夜間空背包死亡循環修復(死亡#9水中黃昏靜止/#10夜間地表scan/organize被圍殺) =====
// 原則:夜間地表未封閉 = 緊急狀態。禁止scan/organize/productiveWait填充,規劃returnBase/chest讓位,
// 立即挖洞封閉;敵對接近反射先入洞,失敗才逃跑再挖。封閉判定必須四面>=3且屋頂實心,旗標不可假陽性。
function solidSidesAt (pp) {
  let n = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
    const b = bot.blockAt(pp.offset(dx, 0, dz)); const b2 = bot.blockAt(pp.offset(dx, 1, dz))
    if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') n++
  }
  return n
}
function hasRoofAbove () { // audit2125:地下隧道不封閉但頭頂有岩層=未到地表;樹葉/樹幹不算屋頂(樹冠下不挖)
  if (!bot.entity) return false
  const pp = bot.entity.position.floored()
  for (let dy = 2; dy <= 24; dy++) { const b = bot.blockAt(pp.offset(0, dy, 0)); if (b && b.boundingBox === 'block' && !b.name.endsWith('_leaves') && !b.name.endsWith('_log')) return true }
  return false
}
function isEnclosedNow () {
  if (!bot.entity) return false
  // COMBAT_COLLISION_V1 身體0.6寬跨格時只看中心欄會假封閉:每個身體欄位都要封閉
  const y = Math.floor(bot.entity.position.y)
  return bodyColumnOffsets(bot.entity.position).every(c => {
    const pp = new Vec3(c.x, y, c.z); const roof = bot.blockAt(pp.offset(0, 2, 0)); const sides = solidSidesAt(pp)
    return sides >= 4 || (sides >= 3 && !!roof && roof.boundingBox === 'block')
  })
}
function isInPitNow () { // audit1855:開口坑(頭頂見天但三面以上實心牆)舊判式不算封閉,gatherWood掉坑後goto假成功乾跳344s
  if (!bot.entity) return false
  const pp = bot.entity.position.floored()
  const sides = [[1,0],[-1,0],[0,1],[0,-1]].filter(([dx, dz]) => bot.blockAt(pp.offset(dx, 0, dz))?.boundingBox === 'block' && bot.blockAt(pp.offset(dx, 1, dz))?.boundingBox === 'block').length
  return sides >= 3 && !hasRoofAbove()
}
async function ensureSurfaceAccess (label = '') { // audit1655:天亮封洞坑內地表任務先脫困,不卡牆goto
  if (!bot.entity || bot.health <= 0) return false
  const pp = bot.entity.position.floored(); const roof = bot.blockAt(pp.offset(0, 2, 0))
  if (isInPitNow()) { const _rP = nightRisk(); log('[坑內脫困]', label, '開口坑三面牆 tod=', _rP.tod, '距刷怪秒=', _rP.secondsToSpawn, posStr()); const _y0 = bot.entity.position.y; if (_rP.secondsToSpawn > 45 || _rP.tod < 10000 || _rP.tod > 23500) { await stairUp(6, false) } else { log('[坑內脫困] 刷怪將至不挖出,原地挖洞封閉過夜'); try { await digInNow('坑內夜間封閉') } catch {} } log('[坑內脫困] 結果 y', _y0.toFixed(1), '->', bot.entity.position.y.toFixed(1), '封閉=', isEnclosedNow(), posStr()); return !isInPitNow() || isEnclosedNow() || bot.entity.position.y > _y0 + 0.5 } // audit1855b:stairUp黃昏中止(tod>10000)與NIGHT_RISK不一致,距刷怪116s仍不挖出致夜間暴露坑內
  if (!isEnclosedNow() && !(hasRoofAbove() && bot.entity.position.y <= 68)) return true // audit2125:隧道頭頂岩層也要先脫困見天
  if (globalThis.__inSurfaceEscape) return false
  globalThis.__inSurfaceEscape = true; globalThis.__inEscape = true
  try {
    log('[地表任務脫困]', label, '封閉/頭頂實心先escapeIfEnclosed', posStr())
    let ok = false; try { ok = await escapeIfEnclosed() } catch (e) { log('[地表任務脫困失敗]', label, e.message) }
    if (!ok && (isEnclosedNow() || hasRoofAbove())) { try { ok = await unstuckMove() } catch {} }
    if (isEnclosedNow() || (hasRoofAbove() && bot.entity.position.y <= 68)) { log('[地表任務] 脫困未果仍封閉/地下,地表任務政策延後不對牆goto', label, posStr()); globalThis.__policyCancel = true; return false } // audit1855c不對牆goto; audit1925政策延後不計失敗/熔斷(原collectFood/gatherWood夜間連敗4-6次)
    sheltered = false; bot.museSheltered = false; return true
  } finally { globalThis.__inSurfaceEscape = false; globalThis.__inEscape = false }
}
function nightExposed () {
  if (!bot.entity) return false
  if (isEnclosedNow()) { sheltered = true; return false }
  const r = nightRisk()
  // audit1755 P1:白天 tod3833 距刷怪468s,樹蔭 localdark(spawnableHere)被舊判式當夜間暴露,
  // organize 填充取消+挖緊急洞封頂,封完立刻探索卡在洞內。暴露判定必須與 nightRiskCalc 一致:
  // 只有 shelterDue(地表刷怪/回庇護預留/深洞暗處)或敵對已近才緊急封洞,近地表白天局部暗不封。
  if (!(r.surfaceSpawn || r.leadWindow || r.deepDark)) { sheltered = false; bot.museSheltered = false; return false } // audit0325死亡#57:白天殘敵hostileClose不是夜間暴露,交戰鬥反射掩體逃跑,不挖緊急洞與脫困互打
  sheltered = false
  return true
}
let digInBusy = false
async function digInNow (reason = '') {
  if (!bot.entity || bot.health <= 0) return false
  if (bot.vehicle) await dismountIfRiding('挖洞前下船') // 審計0655:船上封洞全失敗
  if (isEnclosedNow()) { sheltered = true; return true }
  if (digInBusy) { log('[挖洞封閉] 已在進行,視為處理中不干擾', reason); return true } // 反射誤判失敗改逃跑會移動打斷挖掘(實測hp18->4)
  digInBusy = true; globalThis.__digInBusy = true
  try {
    setGoal('夜間立即挖洞封閉過夜')
    log('[挖洞封閉] 啟動', reason, posStr(), 'hp=', bot.health.toFixed(1), '背包', invStr())
    try { bot.pathfinder.setGoal(null) } catch {}
    for (const c of ['forward','back','left','right','jump','sprint']) { try { bot.setControlState(c, false) } catch {} }
    const roof0 = bot.blockAt(bot.entity.position.floored().offset(0, 2, 0))
    if (!isInWaterNow() && (sheltered || (roof0 && roof0.boundingBox === 'block')) && countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS]) > 0) { log('[挖洞封閉] 地下/有屋頂先封牆不往下挖', posStr()); if (await sealShelter()) return true } // 審計0455:nightExposed先把sheltered設false,0425的sheltered閘封牆永不觸發,夜隧轉角(2面+屋頂)被判暴露->緊急洞連挖三格y55->52->49鎬全斷;改以屋頂實心判地下先封牆
    if (isInWaterNow()) { await escapeWater() }
    // 審計0955死亡#32:地下淹水自救回乾隧道後,舊版直接emergencyHole往下挖(y53->50)再朝水體探礦;地下先封牆,封不成也不往下挖
    { const pp2 = bot.entity.position.floored(); const roof2 = bot.blockAt(pp2.offset(0, 2, 0))
      if (!isInWaterNow() && pp2.y < 62 && roof2 && roof2.boundingBox === 'block') { // audit1155:地下有屋頂無方塊也原地封/等,不往下挖(死亡#39 y46緊急洞挖穿進水窒息)
        log('[挖洞封閉] 地下有屋頂封牆過夜,不往下挖', posStr())
        if (await sealShelter() || isEnclosedNow()) { sheltered = true; return true }
        log('[挖洞封閉] 地下封牆未完全封閉,原地等待不往下挖', posStr())
        // audit1125 P0:水邊y61屋頂實心被判地下,西牆格鄰水無參考面seal placed0,舊版立即return主迴圈300ms重跑(349次/2分洗版)hp4.3夜間暴露靜止。連敗2次且12格無敵對:換附近乾地格(實心地面/腳頭非水非實心/四鄰腳格無水)再封牆,封不成挖緊急洞;仍失敗退避5s斷緊迴圈
        { const _k = pp2.toString(); globalThis.__sealFail = globalThis.__sealFailKey === _k ? (globalThis.__sealFail || 0) + 1 : 1; globalThis.__sealFailKey = _k
          if (globalThis.__sealFail >= 2 && !hostilesWithin(12).length) {
            const cands = []
            for (let dx = -5; dx <= 5; dx++) for (let dz = -5; dz <= 5; dz++) for (let dy = -1; dy <= 2; dy++) {
              if (Math.abs(dx) + Math.abs(dz) < 2) continue
              const g = bot.blockAt(pp2.offset(dx, dy - 1, dz)); const f = bot.blockAt(pp2.offset(dx, dy, dz)); const h = bot.blockAt(pp2.offset(dx, dy + 1, dz))
              if (!g || g.boundingBox !== 'block' || ['water','lava'].includes(g.name)) continue
              if (!f || f.boundingBox === 'block' || ['water','lava'].includes(f.name) || !h || h.boundingBox === 'block' || ['water','lava'].includes(h.name)) continue
              if ([[1,0],[-1,0],[0,1],[0,-1]].some(([ax,az]) => ['water','lava'].includes(bot.blockAt(pp2.offset(dx+ax, dy, dz+az))?.name))) continue
              cands.push({ x: pp2.x + dx, y: pp2.y + dy, z: pp2.z + dz, d: Math.hypot(dx, dz) + Math.abs(dy) })
            }
            cands.sort((a, b) => a.d - b.d)
            if (cands.length) { const c = cands[0]; log('[挖洞封閉] 封牆連敗換乾地格', c.x, c.y, c.z, posStr()); globalThis.__digInRelocate = true; try { await gotoNear(new Vec3(c.x + 0.5, c.y, c.z + 0.5), 0.5, 8000) } catch {} finally { globalThis.__digInRelocate = false }
              if (bot.entity.position.distanceTo(new Vec3(c.x + 0.5, c.y, c.z + 0.5)) < 1.6) { globalThis.__sealFail = 0; if (await sealShelter() || isEnclosedNow()) { sheltered = true; return true } if (await emergencyHole()) return true } }
          } }
        await sleep(5000); return isEnclosedNow()
      } }
    // 樹冠/樹幹上:先下降到地面再挖洞(死亡後重生樹冠,舊邏輯在樹葉上等20秒)
    let below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
    if (below && (below.name.endsWith('_leaves') || below.name.endsWith('_log'))) {
      log('[挖洞封閉] 腳下樹冠先下降', below.name, posStr())
      await unstuckMove()
      below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
    }
    if (await emergencyHole()) return true
    // audit1555:空背包站在石路y69,emergencyHole無鎬不挖石、軟土柱移動距離判定失敗,夜間暴露循環。
    // 先挖手邊相鄰軟土(腳/頭層,4格內)取得dirt封頂料,再封牆/封頂;挖不到才換柱。
    if (countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS]) === 0) {
      const _bp = bot.entity.position.floored(); let _dug = 0
      outer: for (let _r = 1; _r <= 3 && _dug < 4; _r++) for (let dx = -_r; dx <= _r; dx++) for (let dz = -_r; dz <= _r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== _r) continue
        for (const dy of [0, 1, -1]) {
          const _b = bot.blockAt(_bp.offset(dx, dy, dz))
          if (_b && ['grass_block','dirt','coarse_dirt','sand','gravel','clay','podzol','mud'].includes(_b.name) && bot.entity.position.offset(0,1.62,0).distanceTo(_b.position.offset(0.5,0.5,0.5)) <= 4.4) {
            log('[挖洞封閉] 挖相鄰軟土取封頂料', _b.name, _b.position.toString(), posStr())
            if (await digBlock(_b, ['stone_shovel','wooden_shovel'])) { _dug++; try { await collectDrops(3) } catch {} if (countAny(['dirt']) >= 2) break outer }
          }
        }
      }
      if (countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS]) > 0) { if (await emergencyHole()) return true; if (await sealShelter()) return true }
    }
    // 原地挖不了(石頭無鎬/懸空/樹冠):找附近可徒手挖的軟土柱,短距離移動後再挖;不回基地不開箱
    const SOFT = ['grass_block','dirt','coarse_dirt','rooted_dirt','sand','red_sand','gravel','clay','snow_block','moss_block','mud','podzol','mycelium']
    const bp = bot.entity.position.floored()
    const cands = []
    const _softCells = []; for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) _softCells.push([dx, dz])
    await chunkedScan(_softCells, ([dx, dz]) => { // NO_BLOCK_V1 chunked (was 13x13x6 sync + fluid checks)
      if (!dx && !dz) return
      for (let dy = 2; dy >= -3; dy--) {
        const ground = bot.blockAt(bp.offset(dx, dy - 1, dz))
        const feet = bot.blockAt(bp.offset(dx, dy, dz)); const head = bot.blockAt(bp.offset(dx, dy + 1, dz)); const under = bot.blockAt(bp.offset(dx, dy - 2, dz))
        if (ground && SOFT.includes(ground.name) && feet?.boundingBox !== 'block' && head?.boundingBox !== 'block' && under?.boundingBox === 'block' && !['water','lava'].includes(under.name) && !['water','lava'].includes(feet?.name) && ![[1,0],[-1,0],[0,1],[0,-1]].some(([ax,az]) => ['water','lava'].includes(bot.blockAt(bp.offset(dx+ax, dy, dz+az))?.name) || ['water','lava'].includes(bot.blockAt(bp.offset(dx+ax, dy-1, dz+az))?.name))) { // audit1625死亡#44:軟土柱鄰水盲移落水遇溺屍
          cands.push({ x: bp.x + dx, y: bp.y + dy, z: bp.z + dz, d: Math.hypot(dx, dz) }); break
        }
      }
    })
    cands.sort((a, b) => a.d - b.d)
    for (const c of cands.filter(c => c.d <= 3).slice(0, 3)) {
      log('[挖洞封閉] 手動移到軟土柱', c.x, c.y, c.z, '距離', c.d.toFixed(1))
      // 不用pathfinder:不可達1格柱同步A*會吃滿CPU卡死event loop(實測96%逾60秒)
      try {
        await Promise.race([bot.lookAt(new Vec3(c.x + 0.5, c.y + 0.5, c.z + 0.5)), sleep(800)]) // audit1723: lookAt force=true 同步卡死event loop 100%CPU逾5分,改非force+逾時
        // audit0125:固定時長盲衝+sprint會衝過軟土柱落入柱後水體(01:24-25連續6次水中自救);
        // 不疾跑,每100ms檢查到達/入水即停,逾時上限不變
        bot.setControlState('forward', true); bot.setControlState('jump', true)
        { const _t0 = Date.now(); const _budget = Math.min(2200, 700 + c.d * 500)
          while (Date.now() - _t0 < _budget) {
            const _p = bot.entity.position
            if (Math.hypot(_p.x - (c.x + 0.5), _p.z - (c.z + 0.5)) < 0.6) break
            if (isInWaterNow()) { log('[挖洞封閉] 移柱途中入水即停,不盲衝', posStr()); break }
            await sleep(100)
          } }
      } catch {} finally { for (const ctl of ['forward','jump','sprint']) { try { bot.setControlState(ctl, false) } catch {} } }
      if (bot.health <= 0) return false
      if (bot.entity.position.distanceTo(new Vec3(c.x + 0.5, c.y, c.z + 0.5)) < 1.6) {
        if (await emergencyHole()) return true
      }
    }
    // 有方塊就原地封牆封頂
    if (countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS]) > 0 && await sealShelter()) return true
    log('[挖洞封閉] 失敗,仍暴露', posStr(), '候選軟土柱', cands.length, '敵對', nearestHostile(16)?.name || '無')
    return isEnclosedNow()
  } catch (e) { log('[挖洞封閉失敗]', reason, e.message); return false } finally { digInBusy = false; globalThis.__digInBusy = false }
}

// 死亡檢討 2026-12-13：夜間在低地/水邊建庇護所無參考面、收集泥土暴露被打死。
// 新規則：夜晚不暴露收集，先挖 1x1 緊急洞封頂，或回床睡覺。
async function emergencyHole () {
  setGoal('挖緊急洞封頂過夜')
  const _hostileNearHole = (() => { try { return !!nearestHostile(12) } catch { return false } })()
  const _holeDepth = _hostileNearHole ? 2 : 3 // audit1155:重生點怪群貼身,挖2格封頂比3格快約2秒,71秒連死5次
  for (let i = 0; i < _holeDepth; i++) {
    const below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
    if (!below || below.boundingBox !== 'block' || below.name === 'bedrock') break
    // 審計2225:站在樹冠挖穿樹葉+草土,下方是洞穴直接墜落 y78->63 hp20->16.8 且無封頂料。樹葉不挖、下方懸空/水/熔岩不直下挖
    if (below.name.endsWith('_leaves')) { log('[緊急洞中止] 腳下是樹冠', below.name, '不挖穿墜落', posStr()); break }
    const under = bot.blockAt(bot.entity.position.floored().offset(0, -2, 0))
    if (!under || under.boundingBox !== 'block') { log('[緊急洞中止] 下方懸空', under?.name, '直下挖會墜入洞穴', posStr()); break }
    if (['stone','andesite','diorite','granite','deepslate','cobblestone'].includes(below.name) && !inv().some(i => i.name.endsWith('_pickaxe'))) break // 審計2058:無鎬不徒手挖石下陷
    { const _fl = fluidAdjacentTo(below.position, new Set([`${Math.floor(bot.entity.position.x)},${Math.floor(bot.entity.position.y)},${Math.floor(bot.entity.position.z)}`])); if (_fl) { log('[緊急洞中止] 腳下相鄰', _fl.name, '直下挖會灌水/熔岩,改原地封牆', posStr()); break } } // audit1155死亡#39:緊急洞挖stone下是水,灌入後封頂困死窒息hp20->0
    if (!await digBlock(below, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe'])) break
    await sleep(500)
  }
  if (!(_hostileNearHole && ['dirt','cobblestone','cobbled_deepslate',...PLANKS].some(n => has(n)))) { try { await collectDrops(_hostileNearHole ? 2 : 4) } catch {} } // audit1155:敵近且已有封頂料先封頂不撿掉落;空背包仍撿泥土封頂
  let coverName = ['dirt','cobblestone','cobbled_deepslate',...PLANKS].find(n => has(n))
  if (coverName) {
    const hp0 = bot.entity.position.floored(); const head = hp0.offset(0, 2, 0)
    // audit1625死亡#44:挖洞中止(鄰水)/淺挖時封頂格與側柱皆無參考面,舊版連放2次必失敗;無參考面直接回false交digInNow封牆/換柱
    const _roofRef = [[0,-1,0],[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]].some(([dx,dy,dz]) => bot.blockAt(head.offset(dx,dy,dz))?.boundingBox === 'block')
    const _sideRef = [[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz]) => bot.blockAt(hp0.offset(dx,1,dz))?.boundingBox === 'block' && bot.blockAt(hp0.offset(dx,2,dz))?.boundingBox !== 'block')
    if (!_roofRef && !_sideRef) { log('[緊急洞] 封頂無參考面且側柱無支撐,跳過封頂改封牆/換柱', posStr()); coverName = null }
    else {
    // 審計1355:淺洞(挖<3格)封頂格無參考面必失敗;先墊側柱第3格再封頂,同 sealShelter
    if (!(await placeAt(head, coverName))) {
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const belowSide = bot.blockAt(hp0.offset(dx, 1, dz)); const sideTop = bot.blockAt(hp0.offset(dx, 2, dz))
        if (belowSide?.boundingBox === 'block' && sideTop?.boundingBox !== 'block') { coverName = ['dirt','cobblestone','cobbled_deepslate',...PLANKS].find(n => has(n)); if (coverName && await placeAt(hp0.offset(dx, 2, dz), coverName)) break }
      }
      coverName = ['dirt','cobblestone','cobbled_deepslate',...PLANKS].find(n => has(n))
      if (coverName) await placeAt(head, coverName)
    }
    }
  }
  const pp = bot.entity.position.floored()
  let solid = 0
  for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
    const b = bot.blockAt(pp.offset(dx,0,dz)); const b2 = bot.blockAt(pp.offset(dx,1,dz))
    if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid++
  }
  const roof = bot.blockAt(pp.offset(0,2,0))
  sheltered = solid >= 3 && roof && roof.boundingBox === 'block'
  log('[緊急洞] 封閉面', solid, '封頂', roof?.name, 'sheltered=', sheltered, posStr())
  if (sheltered) { memory.shelter = { x: pp.x, y: pp.y, z: pp.z }; saveMemory(); await placeTorchIfDark(true) }
  return sheltered
}
async function shelterForNight (opts = {}) {
  const _ntShelter = nightTradeoff()
  if (!opts.explicit && _ntShelter.choice === 'continue') { // NIGHT_TRADEOFF_V1:自動庇護跟隨agent權衡;planner/Mindcraft明確任務不被否決
    sheltered = false; bot.museSheltered = false
    if (Date.now() - (globalThis.__nightTradeoffShelterLogAt || 0) > 60000) { globalThis.__nightTradeoffShelterLogAt = Date.now(); log('[夜間權衡]', _ntShelter.reason, '不封洞,脫困續推進', posStr()) }
    setGoal('夜間權衡續推進')
    if (isEnclosedNow()) await escapeIfEnclosed()
    return
  }
  { const _r = logNightRisk()
    if (!_r.shelterDue) log('[庇護判斷] NO_THRESHOLD agent 決定封洞,距刷怪秒=', _r.secondsToSpawn)
    if (_r.level === 'return') log('[回庇護預留] tod=', _r.tod, '距刷怪秒=', _r.secondsToSpawn, '預留秒=', _r.leadSeconds, '庇護距=', _r.shelterDist, '開始封洞/回庇護')
  }
  { // 審計0825:sheltered旗標每輪複檢,過期旗標不得跳過封閉判定直接nightWork乾等
    // 重啟後若已在封閉空間，視為庇護中，不要夜裡挖出去
    const pp = bot.entity.position.floored()
    let solidSides = 0
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const b = bot.blockAt(pp.offset(dx, 0, dz)); const b2 = bot.blockAt(pp.offset(dx, 1, dz))
      if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solidSides++
    }
    const roof0 = bot.blockAt(pp.offset(0, 2, 0))
    if (solidSides >= 3 && roof0 && roof0.boundingBox === 'block') { sheltered = true; if (Date.now() - (globalThis.__lastShelteredLogAt || 0) > 60000) { globalThis.__lastShelteredLogAt = Date.now(); log('[夜間] 已在封閉庇護所，轉入地下工作') } } else sheltered = false // 審計1225:每挖一格重檢就刷一行,節流60s
  }
  if (sheltered) { await nightWork(); return } // 審計0125:移除每輪productiveWait2.5s,夜間挖礦節奏約9s/格→約5s/格,環顧/整理已在nightWork內
  { const ncS = nightCapability(); if ((ncS.enclosed || ncS.litBase) && !ncS.bedReachable) { log('[夜間權衡] 已在封閉/照明基地,庇護內工作'); await nightRoutine(); return } } // NIGHT_TRADEOFF_V1:tier只是能力資訊,選庇護未封閉先封閉
  const blocks = ['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS]
  // 夜晚絕不暴露收集材料：方塊不足直接挖緊急洞封頂
  if (countAny(blocks) < 20) {
    if (await digInNow('夜間庇護方塊不足')) { await nightWork(); return }
    log('[夜間] 挖洞封閉失敗,不在地表等待,短暫退避後主迴圈重試')
    await sleep(1000); return
  }
  if (!String(currentGoal).startsWith('夜晚地下工作') && !String(currentGoal).startsWith('夜晚庇護等待')) setGoal('建造庇護所過夜', '夜晚政策') // 審計1225:夜挖每下降一格重封一格,goal在建造/地下工作間每5s閃爍;已在夜間工作不切goal
  const p = bot.entity.position.floored()
  // 審計0025:貼格邊緣放相鄰牆被伺服器拒絕(bot碰撞箱重疊),先站到格中心
  if (Math.abs(bot.entity.position.x - (p.x + 0.5)) > 0.22 || Math.abs(bot.entity.position.z - (p.z + 0.5)) > 0.22) { try { await gotoNear(new Vec3(p.x + 0.5, p.y, p.z + 0.5), 0.3, 3000) } catch {} }
  let placed = 0
  for (let level = 0; level < 3; level++) {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      if (dx === 0 && dz === 0 && level < 2) continue // level2 中心=屋頂
      const target = p.offset(dx, level, dz)
      const at = bot.blockAt(target)
      if (at && at.boundingBox === 'block') continue
      const name = blocks.find(n => has(n))
      if (!name) break
      if (await placeAt(target, name)) placed++
    }
  }
  // 周遭本來就是實心地形（凹地/山壁）也算天然掩體，不要夜裡亂走
  let solidExisting = 0
  for (let level = 0; level < 3; level++) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    if (dx === 0 && dz === 0 && level < 2) continue
    const b = bot.blockAt(p.offset(dx, level, dz))
    if (b && b.boundingBox === 'block') solidExisting++
  }
  const roofBlock = bot.blockAt(p.offset(0, 2, 0))
  log('[庇護所] 放置方塊', placed, '封閉總格', solidExisting, posStr())
  // 審計2325 P0:solidExisting 是放置後重數已含 placed,舊式 placed+solidExisting 雙重計數
  // 造成 11+14=25/17 假陽性,影格證實露天只靠一面土牆。改以重數總格>=16 且屋頂實心判定
  sheltered = solidExisting >= 16 && roofBlock && roofBlock.boundingBox === 'block'
  log('[庇護所驗證] 封閉格', solidExisting, '/17 屋頂', roofBlock?.name, 'sheltered=', sheltered)
  if (sheltered) { memory.shelter = { x: p.x, y: p.y, z: p.z }; if (!memory.base) memory.base = memory.shelter; saveMemory() }
  if (!sheltered) { log('[庇護所不足] 改挖洞封閉'); if (await digInNow('庇護所不足')) await nightWork(); else await sleep(1000) }
}

// audit0955死亡#63:天亮hp3.8 leaveShelter只避最近spider朝南挖出,zombie貼身2格兩下死。
// escapeIfEnclosed有敵近等待守衛,但主迴圈先跑leaveShelter繞過。低血(<=12)12格內有殘敵先留在封閉處等燒死/離開;
// 白天spider中立不算;同點白天累計等>180s放行防陰影怪死鎖(audit0855)。hostiles=[{name,d}]已排序。
function dawnExitWait (hp, hostiles, tod, waitedMs) { return _fsm.dawnExitWait(hp, hostiles, tod, waitedMs) } // SURVIVAL_FSM_V1: same rule, unit-tested (#55/#63)
async function leaveShelter () {
  if (!sheltered) return
  if (duskShelterHold()) return // audit1625死亡#44:lead+120s內不離開已封閉庇護
  { // audit0955死亡#63天亮低血殘敵守衛(見dawnExitWait)
    const _todW = bot.time ? bot.time.timeOfDay : 6000
    const _keyW = bot.entity.position.floored().toString()
    if (globalThis.__dawnWaitKey !== _keyW) { globalThis.__dawnWaitKey = _keyW; globalThis.__dawnWaitSince = Date.now() }
    const _hostW = hostilesWithin(16)
    if (dawnExitWait(bot.health, _hostW, _todW, Date.now() - (globalThis.__dawnWaitSince || Date.now()))) {
      log('[天亮等待] 低血殘敵未清不挖出 hp=', bot.health.toFixed(1), '敵=', _hostW.map(h => h.name + '@' + h.d.toFixed(1)).join(','), posStr())
      setGoal('天亮低血等待殘敵清除')
      await sleep(4000)
      return
    }
    globalThis.__dawnWaitKey = null; globalThis.__dawnWaitSince = 0 // 無需等待就重置累計,防舊時間戳繞過180s上限
  }
  const pp0 = bot.entity.position.floored()
  let solid0 = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const b = bot.blockAt(pp0.offset(dx,0,dz)); const b2 = bot.blockAt(pp0.offset(dx,1,dz)); if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid0++ }
  const targetY0 = memory.shelter ? memory.shelter.y : bot.entity.position.y
  setGoal('天亮離開庇護所')
  // 審計0325:夜隧末端(-42,90)距豎井14格,solid<3舊版直接放棄,bot地下獵食/explore空轉;先沿隧道走回豎井下方再柱高
  if (memory.shelter && Math.hypot(bot.entity.position.x - memory.shelter.x, bot.entity.position.z - memory.shelter.z) > 2 && bot.entity.position.y < targetY0 - 3) {
    log('[天亮離開] 沿夜隧回豎井', posStr(), '庇護', memory.shelter)
    await gotoNear(new Vec3(memory.shelter.x, Math.floor(bot.entity.position.y), memory.shelter.z), 1, 30000)
  }
  // 夜間挖礦下降後先柱高回庇護所層
  const targetY = memory.shelter ? memory.shelter.y : bot.entity.position.y
  // 審計2058 P1:舊版跳+350ms 盲放連續24次 y 不變(12:53 UTC);改用 pillarStep 並連續失敗2次就停,交給後續挖牆/unstuck
  let guard = 0; let pillarFails = 0
  while (bot.entity.position.y < targetY - 0.5 && guard++ < 24) {
    if (!['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS].some(n => has(n))) break
    if (await pillarStep()) pillarFails = 0
    else if (++pillarFails >= 2) { log('[柱高脫困] 連續失敗2次停止盲試 y=', bot.entity.position.y.toFixed(1), '目標', targetY); break }
  }
  const p = bot.entity.position.floored()
  // audit0855 P1死鎖:舊版無條件只挖東牆,骷髏在東5.8格看得見,挖掘警戒每1.2s中止x3失敗,
  // 挖失敗仍sheltered=false往東goto,主迴圈/escapeIfEnclosed等待/任務政策取消循環12分鐘+food下降。
  // 改:方向依遠離最近敵對排序(敵側牆不拆),逐方向驗證挖開才走,全失敗保留sheltered不假離開。
  const _hL = nearestHostile(16)
  // audit0955死亡#63:只避最近一隻不夠(避spider撞zombie);方向依出口格到全部16格內敵對的最小距離評分,越大越先
  const _allL = hostilesWithin(16).map(h => h.e)
  const _dirsL = _fsm.scoreExitSides({ x: p.x, y: p.y, z: p.z }, _allL.map(e => ({ x: e.position.x, z: e.position.z }))).map(d => [d.dx, d.dz]) // SURVIVAL_FSM_V1 (#63)
  _awOrderSides(p, _dirsL) // AWARENESS_V1: remembered death spots/water columns/cliffs push a side back (#43 #49 #66)
  for (const [dx, dz] of _dirsL) {
    if (stairDirFluid(p, dx, dz)) continue
    for (let level = 1; level >= 0; level--) {
      const b = bot.blockAt(p.offset(dx, level, dz))
      if (b && b.boundingBox === 'block') await digBlock(b, ['stone_pickaxe', 'wooden_pickaxe', 'stone_axe'], { enclosedEscape: true })
    }
    const _openL = [0, 1].every(level => { const b = bot.blockAt(p.offset(dx, level, dz)); return !b || b.boundingBox !== 'block' })
    if (!_openL) { log('[天亮離開] 方向', dx, dz, '未挖開,換遠離敵方下一方向', posStr()); continue }
    const _beforeL = bot.entity.position.clone()
    await gotoNear(p.offset(dx, 0, dz), 0, 8000) // 只先踏入挖開格,不盲goto牆外4格繞回敵側
    if (bot.entity.position.distanceTo(_beforeL) > 0.6) {
      log('[天亮離開] 朝遠離敵方', dx, dz, '挖出庇護', _hL ? _hL.name : '無敵', posStr())
      sheltered = false
      return
    }
    log('[天亮離開] 方向', dx, dz, '已挖開但踏入失敗,換方向', posStr())
  }
  sheltered = true
  log('[天亮離開] 四方向皆未成功挖出,保留sheltered等待/交escapeIfEnclosed', posStr())
  await sleep(3000)
}

async function digPos (pos, tools = ['iron_pickaxe', 'stone_pickaxe'], opts = {}) {
  const b = bot.blockAt(pos)
  if (!b || b.name === 'air' || b.name === 'cave_air') return true
  if (['bedrock', 'lava', 'water'].includes(b.name)) return false
  return digBlock(b, tools, opts)
}
async function scanAndMineOre () {
  let got = 0
  for (const [names, drop] of [[['iron_ore','deepslate_iron_ore'],'raw_iron'], [['coal_ore','deepslate_coal_ore'],'coal']]) {
    // 審計修復 19:52 死亡檢討: 原掃描 24 格並 goto 遠礦,bot 因此走進礦坑/洞穴被圍殺(hp20->0,11:47 UTC)。
    // 只挖 6 格內、同層附近的礦;敵對接近或低血立即中止,不深入洞穴追礦。
    const pts = findBlocks(names, 8, 16, true).filter(pt => pt.distanceTo(bot.entity.position) <= 6 && Math.abs(pt.y - bot.entity.position.y) <= 3)
    for (const pt of pts.slice(0, 6)) {
      if (count('raw_iron') + count('iron_ingot') >= 8 && drop === 'raw_iron') break
      if (nearestHostile(6)) { log('[挖礦] 敵對貼近交戰鬥反射 hp=', Math.round(bot.health), posStr()); await fleeOrFight() } // NO_THRESHOLD
      if (await digPos(pt)) { got++; await collectDrops(10) }
    }
  }
  return got
}
// 階梯礦道：露天找不到礦就往下挖到鐵礦層，條狀採礦找鐵/煤，天黑前回地面
async function staircaseMine () {
  foodGateLog('staircaseMine')
  const nmS = isNight() ? nightMine() : { ok: false, mode: 'day' } // NIGHT_MINE_V1:夜間封閉安全挖礦不被食物門/hp12門擋
  log('[階梯礦判斷] NO_THRESHOLD 石鎬=', has('stone_pickaxe'), 'hp=', bot.health.toFixed(1), 'food=', bot.food, '熟食=', foodStock(), '火把=', count('torch'))
  if (nmS.ok) log('[NIGHT_MINE_V1]', nmS.mode, nmS.reason, 'hp=', bot.health.toFixed(1), 'food=', bot.food)
  setGoal('階梯礦道挖鐵')
  const stairDeadline = Date.now() + (nmS.ok ? nmS.budgetMin : foodReserve().carryCooked >= FOOD_TARGET.carry ? 8 : 4) * 60000 // NIGHT_MINE_V1 cautious只挖3分鐘
  const ironBefore = count('raw_iron') + count('iron_ingot'); const nmStartHp = bot.health
  { const p = bot.entity.position.floored(); if (!memory.mineEntrance || Math.hypot(memory.mineEntrance.x - p.x, memory.mineEntrance.z - p.z) > 80) { memory.mineEntrance = { x: p.x, y: p.y, z: p.z }; saveMemory() } }
  await scanAndMineOre()
  if (count('raw_iron') + count('iron_ingot') >= 6) return true
  const dir = { x: 1, z: 0 }
  let guard = 0
  while (bot.entity.position.y > 38 && guard++ < 80 && Date.now() < stairDeadline) { // NO_THRESHOLD
    if (nearestHostile(12)) { log('[礦道中止] 敵對接近,先逃跑/迎戰', posStr()); await fleeOrFight(); break }
    // NO_THRESHOLD:hp 下降不停挖
    const p = bot.entity.position.floored()
    const guardReason = miningGuard(p.offset(dir.x, 0, dir.z))
    if (guardReason) { log('[技巧-挖掘安全] 停挖', guardReason, posStr()); break }
    // 前方兩格高 + 前下方一格，形成下降階梯
    if (!await digPos(p.offset(dir.x, 1, dir.z))) break
    if (!await digPos(p.offset(dir.x, 0, dir.z))) break
    if (!await digPos(p.offset(dir.x, -1, dir.z))) break
    const belowFront = bot.blockAt(p.offset(dir.x * 2, -1, dir.z * 2))
    if (belowFront && ['lava','water'].includes(belowFront.name)) { log('[礦道] 前方液體，停止下降'); break }
    await gotoNear(p.offset(dir.x, -1, dir.z), 0, 12000)
    await collectDrops(8)
    if (guard % 4 === 0) await scanAndMineOre()
    if (guard % 4 === 0) await placeTorchIfDark(true)
    if (bot.food < 18 || bot.health < 16) await eatIfNeeded()
  }
  log('[礦道] 到達 y=', bot.entity.position.y.toFixed(1), posStr())
  // 條狀採礦：向前挖 1x2 通道，側壁找礦
  for (let i = 0; i < 24 && (outdoorWorkOk() || isEnclosedNow() || bot.entity.position.y <= 62) && bot.health > (nmS.ok ? 2 : 10) && Date.now() < stairDeadline; i++) {
    if (nearestHostile(12)) { log('[礦道中止] 條狀採礦敵對接近,先逃跑/迎戰', posStr()); await fleeOrFight(); break }
    await scanAndMineOre()
    if (count('raw_iron') + count('iron_ingot') >= 6 && count('coal') + count('charcoal') >= 2) break
    const p = bot.entity.position.floored()
    if (!await digPos(p.offset(dir.x, 1, dir.z))) break
    if (!await digPos(p.offset(dir.x, 0, dir.z))) break
    const floor = bot.blockAt(p.offset(dir.x, -1, dir.z))
    if (floor && ['lava','water','air','cave_air'].includes(floor.name)) { log('[礦道] 前方地面危險，停止'); break }
    await gotoNear(p.offset(dir.x, 0, dir.z), 0, 12000)
    await collectDrops(8)
    if (i % 4 === 0) await placeTorchIfDark(true)
    if (bot.food < 18 || bot.health < 16) await eatIfNeeded()
  }
  stateLog('staircaseMine完成')
  // 回地面：沿階梯 pathfinder 上行
  if (memory.mineEntrance) {
    setGoal('回地面冶煉鐵')
    const backOk = await gotoNear(new Vec3(memory.mineEntrance.x, memory.mineEntrance.y, memory.mineEntrance.z), 2, 30000)
    if (!backOk && outdoorWorkOk()) await unstuckMove()
    log('[礦道] 回地面', posStr())
  }
  log('[挖鐵結果] 生鐵+鐵錠', ironBefore, '→', count('raw_iron') + count('iron_ingot'), posStr())
  return count('raw_iron') + count('iron_ingot') > ironBefore
}
async function collectSeeds (target = 12) { // FOOD_CORE_V1:種子保留4+播種8
  if (!await ensureSurfaceAccess('collectSeeds')) return false // audit1655
  setGoal('收集小麥種子')
  // NO_THRESHOLD:種子冷卻門刪除
  let fails = 0
  const tried = new Set()
  while (count('wheat_seeds') < target && fails < 8 && outdoorWorkOk()) {
    const pts = findBlocks(['short_grass','tall_grass','fern'], 24, 24, true)
      .filter(v => !tried.has(v.toString()) && Math.abs(v.y - bot.entity.position.y) <= 6).sort((a, b) => (a.distanceTo(bot.entity.position) + Math.abs(a.y - bot.entity.position.y) * 2) - (b.distanceTo(bot.entity.position) + Math.abs(b.y - bot.entity.position.y) * 2)) // SURVIVAL_B_V1丘陵地同高度±3無草,放寬±6優先近/低差小
    if (!pts.length) { globalThis.__seedNoGrassAt = Date.now(); log('[收集種子取消] 24格內無同高度可達草,交collectFood換區'); globalThis.__policyCancel = true; break }
    const b = bot.blockAt(pts[0]); tried.add(pts[0].toString())
    if (await digBlock(b, [])) { await collectDrops(10) } else fails++
  }
  log('[收集種子]', count('wheat_seeds'), '/', target, '保留', SEED_RESERVE.wheat_seeds)
  return count('wheat_seeds') >= Math.min(target, SEED_RESERVE.wheat_seeds + 4)
}
async function farmStart () {
  setGoal('建立小麥農場(留種子)')
  // NO_THRESHOLD:農場門刪除
  if (count('wheat_seeds') < 4) await collectSeeds(12)
  if (!has('stone_hoe')) await ensureBasics()
  if (!has('stone_hoe') || count('wheat_seeds') === 0) { log('[農場] 物理缺料:鋤=', has('stone_hoe'), '種子=', count('wheat_seeds')); return false }
  const waters = findBlocks(['water'], 40, 16)
  let planted = 0
  const candidates = findBlocks(['grass_block','dirt'], 24, 48, true)
    .filter(p => Math.abs(p.y - bot.entity.position.y) <= 2 && waters.some(w => Math.abs(w.x - p.x) <= 4 && Math.abs(w.z - p.z) <= 4 && Math.abs(w.y - p.y) <= 1)) // BREAD_CHAIN_V1耕地須水源4格內保濕,無水不種
    .sort((a, b) => {
      const da = waters.length ? Math.min(...waters.map(w => a.distanceTo(w))) : 99
      const db = waters.length ? Math.min(...waters.map(w => b.distanceTo(w))) : 99
      return da - db
    })
  for (const pt of candidates) {
    if (planted >= 16 || count('wheat_seeds') === 0) break // NO_THRESHOLD
    if (!await gotoNear(pt, 2, 15000)) continue
    const block = bot.blockAt(pt)
    if (!block || !['grass_block','dirt'].includes(block.name)) continue
    await equipBest(['stone_hoe'])
    await lookAtSmooth(pt.offset(0.5, 1, 0.5))
    try { await withTimeout(bot.activateBlock(block), 6000, '犁地') } catch (e) { log('[犁地失敗]', e.message); continue }
    await sleep(500)
    const tilled = bot.blockAt(pt)
    if (!tilled || tilled.name !== 'farmland') { log('[犁地驗證失敗]', tilled?.name); continue }
    await equipBest(['wheat_seeds'])
    try { await withTimeout(bot.activateBlock(tilled), 6000, '播種') } catch (e) { log('[播種失敗]', e.message); continue }
    await sleep(400)
    const crop = bot.blockAt(pt.offset(0, 1, 0))
    if (crop && crop.name === 'wheat') { planted++; log('[農場] 種下小麥', pt.toString(), '共', planted) }
  }
  if (planted > 0) { await applyBoneMeal(); if (has('torch')) await placeAt(bot.entity.position.floored().offset(1, 0, 0), 'torch').catch(() => {}); const p = bot.entity.position.floored(); memory.farm = { x: p.x, y: p.y, z: p.z, planted, seedReserve: SEED_RESERVE.wheat_seeds, establishedAt: new Date().toISOString() }; saveMemory(); log('[農場建立]', memory.farm, '種子剩', count('wheat_seeds')) }
  stateLog('farmStart完成')
  return planted >= 4
}
// ===== 開局基礎課程 starterBase（2026-12-14 攻略落地）=====
// 順序：選址(平坦/近樹/避水) → 備料(建材71+門料) → 5x5三層牆 → 家具(工作台/熔爐/箱子/床/火把)
//       → 屋頂 → 木門 → 食物備份。石劍斧由 ensureBasics 先行；第一鐵盾、鐵甲順序亦在 ensureBasics。
// 每階段持久化 memory.starterBase，死亡/重啟後以世界掃描續建，不重置世界、不重蓋已完成部分。
const SB_BUILD_MATS = () => [...PLANKS, 'cobblestone', 'cobbled_deepslate', 'stone', 'andesite', 'diorite', 'granite', 'dirt']
function sbState () {
  if (!memory.starterBase || typeof memory.starterBase !== 'object') memory.starterBase = { stage: 'site', checklist: {}, placed: 0, done: false }
  memory.starterBase.checklist = memory.starterBase.checklist || {}
  return memory.starterBase
}
function sbMatCount () { return countAny(SB_BUILD_MATS()) }
function sbPickMat () { return SB_BUILD_MATS().find(n => has(n)) || null }
function sbScan () {
  const sb = sbState(); if (!sb.site) return sb.checklist
  const s = new Vec3(sb.site.x, sb.site.y, sb.site.z)
  // HOME_BUILD_V1:遠離選址時區塊未載入,blockAt回null會把牆/家具清單洗成false;保留上次實掃結果
  if (bot.entity && bot.entity.position.distanceTo(s) > 32) { sb.scanStale = true; return sb.checklist }
  sb.scanStale = false
  let walls = 0; let roof = 0; const inside = {}
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    const rb = bot.blockAt(s.offset(dx, 3, dz)); if (rb && rb.boundingBox === 'block') roof++
    if (Math.abs(dx) === 2 || Math.abs(dz) === 2) {
      for (const dy of [0, 1, 2]) { if (dx === 0 && dz === 2 && dy < 2) continue; const b = bot.blockAt(s.offset(dx, dy, dz)); if (b && b.boundingBox === 'block') walls++ }
    } else {
      for (const dy of [0, 1, 2]) { const b = bot.blockAt(s.offset(dx, dy, dz)); if (b && b.name !== 'air') inside[b.name] = (inside[b.name] || 0) + 1 }
    }
  }
  const doorB = bot.blockAt(s.offset(0, 0, 2))
  sb.checklist = { ...sb.checklist,
    walls: walls >= 44, roof: roof >= 23, door: !!(doorB && doorB.name.endsWith('_door')),
    table: !!inside.crafting_table, furnace: !!inside.furnace, chest: !!(inside.chest || inside.trapped_chest),
    bed: Object.keys(inside).some(n => n.endsWith('_bed')), torch: !!(inside.torch || inside.wall_torch),
    stoneSword: has('stone_sword') || has('iron_sword'), stoneAxe: has('stone_axe') || has('iron_axe'),
    shield: has('shield') || (bot.inventory.slots[45] && bot.inventory.slots[45].name === 'shield'),
    ironArmor: [5, 6, 7, 8].every(i => bot.inventory.slots[i] && bot.inventory.slots[i].name.startsWith('iron_')) }
  sb.wallsSolid = walls; sb.roofSolid = roof
  return sb.checklist
}
function sbScore () { const c = sbScan(); return Object.values(c).filter(Boolean).length * 100 + (sbState().placed || 0) }
async function starterBase () {
  const sb = sbState()
  if (sb.done) return true
  // NO_THRESHOLD:基地施工門刪除
  // 審計0725:天亮在夜隧 y41 直接跑 starterBase,goto 基地無路徑+地下獵羊假成功;封閉/地下先交脫困,不施工不獵羊
  { const q = bot.entity.position.floored(); let roofed = false; for (let dy = 2; dy <= 10; dy++) { const b = bot.blockAt(q.offset(0, dy, 0)); if (b && b.boundingBox === 'block' && !b.name.endsWith('_leaves') && !b.name.endsWith('_log')) { roofed = true; break } } // 審計0925:樹冠葉/幹在頭頂2-10格被誤判地下封閉(6,71,878地表),starterBase政策取消與explore空轉互鎖;夜隧石頂仍判封閉
    if (roofed && !bot.vehicle) { log('[開局基地] NO_THRESHOLD 地下先脫困再施工', posStr()); await unstuckMove() } }
  // HOME_BUILD_V1:選址是唯一的家錨點,統一 base/places.home,避免回家/放床/存箱各指一處
  if (sb.site) {
    memory.base = { ...sb.site }
    memory.places = memory.places || {}
    const _home = memory.places.home
    if (!_home || Math.hypot(_home.x - sb.site.x, _home.z - sb.site.z) > 8) {
      memory.places.home = { ...sb.site, seenAt: Date.now(), stale: false, source: 'starterBase-site' }
      log('[蓋家] 統一家錨點 places.home/base = 選址', JSON.stringify(sb.site))
    }
    // 階段依實掃清單重算:牆未齊先補牆(舊版牆42/46就跳屋頂),家具缺件回家具,屋頂齊才裝門
    if (bot.entity.position.distanceTo(new Vec3(sb.site.x, sb.site.y, sb.site.z)) <= 32) {
      const _c = sbScan()
      const _stage = !_c.walls ? 'walls' : (!_c.table || !_c.furnace || !_c.chest || !_c.torch) ? 'furnish' : !_c.roof ? 'roof' : !_c.door ? 'door' : 'food'
      if (sb.stage !== _stage && sb.stage !== 'materials') { log('[蓋家] 階段重算', sb.stage, '->', _stage, '牆', sb.wallsSolid, '/46 屋頂', sb.roofSolid, '/25 缺件', homeBuildInfo().missing.join('、')); sb.stage = _stage }
    }
    saveMemory()
  }
  setGoal('開局基礎課程:蓋家/床/盾/武器/盔甲 (' + sb.stage + ')')
  const beforeScore = sbScore(); const beforeMats = sbMatCount(); const beforeStage = sb.stage
  const progress = () => sbScore() > beforeScore || sbMatCount() > beforeMats || sb.stage !== beforeStage
  // --- 階段1 選址：5x5 全平坦實心地面、上方淨空、近樹木、避水 ---
  if (sb.stage === 'site') {
    const c = bot.entity.position.floored()
    let best = null
    for (let r = 0; r <= 18; r += 2) for (let dx = -r; dx <= r; dx += 2) for (let dz = -r; dz <= r; dz += 2) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
      const ctr = c.offset(dx, 0, dz); let ok = true
      for (let ix = -2; ix <= 2 && ok; ix++) for (let iz = -2; iz <= 2; iz++) {
        const below = bot.blockAt(ctr.offset(ix, -1, iz)); const at = bot.blockAt(ctr.offset(ix, 0, iz)); const above = bot.blockAt(ctr.offset(ix, 1, iz))
        if (!below || below.boundingBox !== 'block' || ['water', 'lava'].includes(below.name) || !isReplaceable(at) || !isReplaceable(above)) { ok = false; break }
      }
      if (!ok) continue
      const trees = findBlocks(LOGS, 40, 16).filter(p => p.distanceTo(ctr) < 32).length
      const water = findBlocks(['water'], 24, 8).filter(p => p.distanceTo(ctr) < 10).length
      const score = trees * 3 - water * 8 - r
      if (!best || score > best.score) best = { ctr, score, trees }
    }
    if (!best) { log('[開局基地] 附近無平坦選址,定向換區'); await explore(32, null, 'relocate'); return progress() }
    sb.site = { x: best.ctr.x, y: best.ctr.y, z: best.ctr.z }; sb.stage = 'materials'
    memory.base = { ...sb.site }; saveMemory()
    log('[開局基地] 選址', best.ctr.toString(), '附近樹幹', best.trees, 'score', best.score)
    return true
  }
  const s = new Vec3(sb.site.x, sb.site.y, sb.site.z)
  // --- 階段2 備料：建材>=40先建牆且門料（門或木板>=6） ---
  if (sb.stage === 'materials') {
    while (countAny(PLANKS) < 40 && countAny(LOGS) > 0) {
      const li = inv().find(i => LOGS.includes(i.name))
      if (!li || !await craft(li.name.replace('_log', '_planks'), 1)) break
    }
    const doorReady = inv().some(i => i.name.endsWith('_door')) || countAny(PLANKS) >= 6
    if (sbMatCount() >= 40 && doorReady) { sb.stage = 'walls'; saveMemory(); log('[開局基地] 備料完成 建材', sbMatCount()); return true }
    if (countAny(LOGS) + countAny(PLANKS) / 4 < 12) await gatherLogs(14)
    else if (countAny(['cobblestone', 'cobbled_deepslate']) < 24 && inv().some(i => i.name.endsWith('_pickaxe'))) await mineStone(24)
    else await gatherLogs(14)
    await ensureBasics() // 石劍/石斧/熔爐/箱子/門順手合成
    log('[開局基地] 備料中 建材', sbMatCount(), '/40 木板', countAny(PLANKS), '鵝卵石', countAny(['cobblestone', 'cobbled_deepslate']), '泥土', count('dirt'))
    return progress()
  }
  // --- 階段3 牆：5x5 三層，南面中央留門洞 ---
  if (sb.stage === 'walls') {
    if (bot.entity.position.distanceTo(s) > 24) await gotoNear(s, 3, 60000)
    for (const dy of [0, 1, 2]) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      if (Math.abs(dx) !== 2 && Math.abs(dz) !== 2) continue
      if (dx === 0 && dz === 2 && dy < 2) continue
      const target = s.offset(dx, dy, dz)
      const cur = bot.blockAt(target); if (cur && cur.boundingBox === 'block') continue
      const mat = sbPickMat(); if (!mat) { sb.stage = 'materials'; saveMemory(); return progress() }
      if (bot.entity.position.distanceTo(target) > 4) await gotoNear(target, 2, 20000)
      if (await placeAt(target, mat)) sb.placed = (sb.placed || 0) + 1
      if (!outdoorWorkOk() || bot.health < 10) { saveMemory(); return progress() }
    }
    sbScan(); log('[開局基地] 牆面實心', sb.wallsSolid, '/46')
    if (sb.checklist.walls) sb.stage = 'furnish'
    saveMemory(); return progress() || sb.checklist.walls
  }
  // --- 階段4 家具：工作台/熔爐/箱子/床（羊毛3+木板3）/火把 ---
  if (sb.stage === 'furnish') {
    if (bot.entity.position.distanceTo(s) > 12) await gotoNear(s.offset(0, 0, 4), 2, 60000)
    await gotoNear(s.offset(0, 0, 1), 1, 30000)
    const c0 = sbScan()
    const placeInside = async (dx, dz, name) => {
      const target = s.offset(dx, 0, dz); const cur = bot.blockAt(target)
      if (cur && cur.name === name) return true
      if (!has(name)) return false
      return placeAt(target, name)
    }
    if (!c0.table) { if (!has('crafting_table')) await ensureBasics(); if (await placeInside(0, -1, 'crafting_table')) { memory.tableHome = { x: s.x, y: s.y, z: s.z - 1 }; delete memory.tempCraftingTable; saveMemory(); log('[工作台] 基地台定錨', memory.tableHome) } } // TABLE_CARRY_V1:基地只留這一台
    if (!c0.furnace) { if (!has('furnace')) await ensureBasics(); await placeInside(1, -1, 'furnace') }
    if (!c0.chest) { if (!has('chest')) await ensureBasics(); if (await placeInside(1, 0, 'chest')) { memory.chest = { x: s.x + 1, y: s.y, z: s.z }; } }
    if (!c0.bed) {
      const wool = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      if (!inv().some(i => i.name.endsWith('_bed')) && wool >= 3) await ensureBasics()
      const bedItem = inv().find(i => i.name.endsWith('_bed'))
      if (bedItem) {
        await gotoNear(s.offset(-1, 0, 1), 0.5, 20000) // 站南側朝北放,床頭向北佔西牆兩格
        await placeAt(s.offset(-1, 0, 0), bedItem.name)
      } else if (bedOpportunity().ok && !huntCooling('sheep')) { log('[開局基地] 順手羊做床 wool=', wool, bedOpportunity().reason); await hunt('sheep') } // BED_OPPORTUNISTIC_V1
      else log('[開局基地] 無床且無順手羊,封閉庇護+火把過夜,先完成箱子/屋頂/門不找羊')
    }
    if (!c0.torch) {
      if (!has('torch')) await craftTorches(8)
      if (has('torch')) await placeAt(s.offset(1, 0, 1), 'torch')
    }
    const c1 = sbScan()
    log('[開局基地] 家具', JSON.stringify({ table: c1.table, furnace: c1.furnace, chest: c1.chest, bed: c1.bed, torch: c1.torch }))
    if (c1.chest) memory.chest = { x: s.x + 1, y: s.y, z: s.z } // SURVIVAL_B_V1基地箱子為現行錨點,不再指舊箱
    if (c1.bed) { const _sbBed = findBlocks(OPP_BEDS, 6, 4).filter(pt => Math.abs(pt.x - s.x) <= 2 && Math.abs(pt.z - s.z) <= 2)[0]; recordBed(_sbBed || { x: s.x - 1, y: s.y, z: s.z }, 'starterBase') } // BED_HOME_V1
    if (c1.table && c1.furnace && c1.chest && c1.torch && !c1.roof) { sb.stage = 'roof'; memory.base = { ...sb.site }; log('[開局基地] 家具(除床)齊,先封屋頂不空等羊') } // SURVIVAL_B_V1床解耦:無羊時基地永遠無屋頂/門
    else if (c1.table && c1.furnace && c1.chest && c1.bed && c1.torch && c1.roof && c1.door) { sb.stage = 'food'; memory.base = { ...sb.site } }
    saveMemory(); return progress()
  }
  // --- 階段5 屋頂：站室內由外圈往中心封頂 ---
  if (sb.stage === 'roof') {
    await gotoNear(s.offset(0, 0, 1), 1, 30000)
    const cells = []
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) cells.push([dx, dz])
    cells.sort((a, b) => Math.max(Math.abs(b[0]), Math.abs(b[1])) - Math.max(Math.abs(a[0]), Math.abs(a[1])))
    for (const [dx, dz] of cells) {
      const target = s.offset(dx, 3, dz)
      const cur = bot.blockAt(target); if (cur && cur.boundingBox === 'block') continue
      const mat = sbPickMat(); if (!mat) { sb.stage = 'materials'; saveMemory(); return progress() }
      if (await placeAt(target, mat)) sb.placed = (sb.placed || 0) + 1
      if (!outdoorWorkOk() || bot.health < 10) { saveMemory(); return progress() }
    }
    sbScan(); log('[開局基地] 屋頂實心', sb.roofSolid, '/25')
    if (sb.checklist.roof) sb.stage = 'door'
    saveMemory(); return progress() || sb.checklist.roof
  }
  // --- 階段6 門：出屋後南面門洞裝木門（6木板=3門） ---
  if (sb.stage === 'door') {
    await gotoNear(s.offset(0, 0, 4), 1, 30000)
    if (!inv().some(i => i.name.endsWith('_door'))) await ensureBasics()
    const doorItem = inv().find(i => i.name.endsWith('_door'))
    if (doorItem) await placeAt(s.offset(0, 0, 2), doorItem.name)
    // 新手攻略:照明不只室內,門外/屋角/洞口暗面也要亮,否則怪在門口與屋頂生成
    if (has('torch')) for (const [dx,dz] of [[-2,3],[2,3],[0,3]]) { const tp=s.offset(dx,0,dz); const below=bot.blockAt(tp.offset(0,-1,0)); const at=bot.blockAt(tp); if (below && below.boundingBox==='block' && isReplaceable(at)) await placeAt(tp,'torch') }
    const c = sbScan(); c.perimeterLight = true; log('[開局基地] 門', c.door, '門外照明已檢查')
    if (c.door) sb.stage = 'food' // BED_OPPORTUNISTIC_V1:無床基地也完成,床順手再補不回家具空等
    saveMemory(); return progress()
  }
  // --- 階段7 食物備份：熟食/食物>=8 後存箱備份，課程完成 ---
  if (sb.stage === 'food') {
    const reserve = foodReserve()
    if (reserve.secure) {
      await chestDepositWithdraw().catch(() => false)
      sb.checklist.foodBackup = true; sb.done = true; sb.stage = 'done'
      memory.base = { ...sb.site }; saveMemory(); sbScan()
      log('[開局基地] 課程完成 checklist=', JSON.stringify(sb.checklist), 'site=', s.toString())
      return true
    }
    await collectFood()
    saveMemory(); return progress() || foodReserve().deficitScore < reserve.deficitScore
  }
  sb.stage = 'site'; saveMemory(); return false
}

async function animalPen () {
  setGoal('建造動物圈(留種畜)')
  // NO_THRESHOLD:動物圈門刪除
  const fenceNames = PLANKS.map(n => n.replace('_planks', '_fence'))
  if (countAny(fenceNames) < 8) await ensureBasics() // SIMPLIFY 柵欄16->8小圈先行
  const fence = fenceNames.find(n => has(n))
  if (!fence) return false
  const c = bot.entity.position.floored()
  // 找平坦中心：地面實心、上方兩格空
  let center = null
  outer: for (let r = 0; r < 12; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
    const pt = c.offset(dx, 0, dz)
    const below = bot.blockAt(pt.offset(0, -1, 0)); const at = bot.blockAt(pt); const above = bot.blockAt(pt.offset(0, 1, 0))
    if (below && below.boundingBox === 'block' && isReplaceable(at) && isReplaceable(above)) { center = pt; break outer }
  }
  if (!center) return false
  let placed = 0
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    if (Math.abs(dx) !== 2 && Math.abs(dz) !== 2) continue
    if (dx === 0 && dz === 2) continue // 門口缺口，之後引動物進來
    const target = center.offset(dx, 0, dz)
    const below = bot.blockAt(target.offset(0, -1, 0))
    if (!below || below.boundingBox !== 'block') continue
    if (bot.entity.position.distanceTo(target) > 4) await gotoNear(target, 2, 15000)
    if (await placeAt(target, fence)) placed++
    if (!outdoorWorkOk()) break
  }
  log('[動物圈] 柵欄放置', placed, '中心', center.toString())
  if (placed >= 8) { memory.animalPen = { x: center.x, y: center.y, z: center.z, fences: placed, breedingReserve: 2, establishedAt: new Date().toISOString() }; saveMemory(); log('[動物圈建立]', memory.animalPen, '成年種畜', JSON.stringify(adultAnimalCounts(48))) }
  stateLog('animalPen完成')
  return placed >= 8
}
async function treehouseStart () {
  setGoal('樹屋基地主結構')
  if (countAny(LOGS) + countAny(PLANKS) / 4 < 16) await gatherLogs(16)
  // 原木轉木板備料
  while (countAny(PLANKS) < 48 && countAny(LOGS) > 0) {
    const logItem = inv().find(i => LOGS.includes(i.name))
    if (!logItem || !await craft(logItem.name.replace('_log', '_planks'), 2)) break
  }
  const plank = PLANKS.find(n => has(n))
  if (!plank || countAny(PLANKS) < 16) return false // SIMPLIFY 樹屋木板30->16
  const c = bot.entity.position.floored()
  const baseY = c.y
  let placed = 0
  // 四根柱子（高4）+ 5x5 平台，柱頂平台即樹屋主結構起步
  for (const [dx, dz] of [[-2,-2],[2,-2],[-2,2],[2,2]]) {
    for (let level = 0; level < 4; level++) {
      const target = new Vec3(c.x + dx, baseY + level, c.z + dz)
      if (bot.entity.position.distanceTo(target) > 4) await gotoNear(new Vec3(target.x, baseY, target.z), 2, 15000)
      if (await placeAt(target, plank)) placed++
    }
  }
  // 柱高到平台層再鋪平台
  let guard = 0
  while (bot.entity.position.y < baseY + 4 && guard++ < 8) {
    await equipBest([plank])
    bot.setControlState('jump', true); await sleep(350)
    const ref = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
    try { if (ref && ref.boundingBox === 'block') await bot.placeBlock(ref, new Vec3(0, 1, 0)) } catch {}
    bot.setControlState('jump', false); await sleep(400)
  }
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    const target = new Vec3(c.x + dx, baseY + 4, c.z + dz)
    if (await placeAt(target, plank)) placed++
  }
  // 平台邊欄一層（留一格入口）
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    if (Math.abs(dx) !== 2 && Math.abs(dz) !== 2) continue
    if (dx === 0 && dz === 2) continue
    const target = new Vec3(c.x + dx, baseY + 5, c.z + dz)
    if (await placeAt(target, plank)) placed++
  }
  if (count('torch') > 0) await placeAt(new Vec3(c.x, baseY + 5, c.z), 'torch').catch(() => {})
  log('[樹屋] 主結構放置方塊', placed, '中心', c.toString(), '平台y=', baseY + 4)
  if (placed >= 16) { memory.treehouse = { x: c.x, y: baseY + 4, z: c.z, blocks: placed }; memory.base = memory.treehouse; saveMemory() }
  stateLog('treehouse完成')
  return placed >= 16
}


// ===== 技能包/Mindcraft 未匯入技能改寫 2026-12-13 =====
// 來源：Mindcraft skills.js（MIT）tradeWithVillager/equip/useItemOnEntity 模式、
// CaYa Bot Panel farm_cycle 設計（MIT）、minecraft-mcp autoFarm/breedAnimals/enchantItem/buildNetherPortal 工具設計；
// 全部改寫成本 bot 介面並加安全閘門，不整包安裝 MCP/面板。

async function craftBread () { // BREAD_CHAIN_V1 增量驗證,麵包計入COOKED_FOODS儲備
  const before = count('bread'); const plan = breadPlan(count('wheat'), countAny(COOKED_FOODS) + foodReserve().chestCooked)
  let made = 0
  while (made < plan.loaves) { if (!await craft('bread', 1, null)) break; made++ }
  if (made) log('[麵包鏈] 小麥->麵包', before, '->', count('bread'), '留小麥', count('wheat'), '熟食', countAny(COOKED_FOODS), '/8 箱子', foodReserve().chestCooked, '/16')
  return count('bread') > before
}
async function applyBoneMeal () { // BREAD_CHAIN_V1 骨頭->骨粉催熟未成熟小麥
  if (count('bone_meal') === 0 && count('bone') > 0) await craft('bone_meal', 1, null)
  if (count('bone_meal') === 0) return 0
  let applied = 0
  for (const pt of findBlocks(['wheat'], 24, 16)) {
    if (count('bone_meal') === 0 || applied >= 8) break
    const b = bot.blockAt(pt); if (!b || b.name !== 'wheat') continue
    const age = b.getProperties ? Number(b.getProperties().age) : b.metadata
    if (age >= 7) continue
    if (bot.entity.position.distanceTo(pt) > 3) await gotoNear(pt, 2, 12000)
    await equipBest(['bone_meal'])
    try { await lookAtSmooth(pt.offset(0.5, 0.5, 0.5)); await withTimeout(bot.activateBlock(b), 4000, '骨粉催熟'); applied++ } catch {}
    await sleep(300)
  }
  if (applied) log('[麵包鏈] 骨粉催熟小麥', applied, '株,骨粉剩', count('bone_meal'))
  return applied
}
async function forageFood () {
  const before = countAny(FOODS) + count('wheat')
  setGoal('採集食物(莓果/作物/乾草/瓜)')
  await collectDrops(14)
  while (has('hay_block')) { if (!await craft('wheat', 1, null)) break }
  await craftBread() // BREAD_CHAIN_V1
  const bushes = findBlocks(['sweet_berry_bush'], 24, 12, true)
  for (const pt of bushes.slice(0, 6)) {
    if (!outdoorWorkOk()) break
    const b = bot.blockAt(pt); if (!b) continue
    const age = b.getProperties ? Number(b.getProperties().age) : b.metadata
    if (age < 2) continue
    if (bot.entity.position.distanceTo(pt) > 3) await gotoNear(pt, 2, 15000)
    try { await lookAtSmooth(pt.offset(0.5, 0.5, 0.5)); await withTimeout(bot.activateBlock(b), 4000, '採甜莓') } catch {}
    await collectDrops(8)
  }
  const melons = findBlocks(['melon'], 24, 6, true)
  for (const pt of melons.slice(0, 3)) {
    if (!outdoorWorkOk()) break
    if (bot.entity.position.distanceTo(pt) > 3) await gotoNear(pt, 2, 15000)
    const b = bot.blockAt(pt); if (b && await digBlock(b, ['stone_axe','iron_axe'])) await collectDrops(8)
  }
  const matureCrops = ['wheat','carrots','potatoes','beetroots'].some(n => findBlocks([n], 20, 4).some(pt => { const b = bot.blockAt(pt); const age = b && b.getProperties ? Number(b.getProperties().age) : b?.metadata; return age >= (n === 'beetroots' ? 3 : 7) }))
  if (matureCrops) await farmCycle()
  const gained = countAny(FOODS) + count('wheat') - before
  log('[採集進帳]', '食物/小麥增量', gained, '熟食', countAny(COOKED_FOODS), '背包食物', countAny(FOODS))
  return gained > 0
}
async function fishFood () {
  const before = countAny(FOODS)
  if (!has('fishing_rod')) {
    if (count('string') < 3 || count('stick') < 3) { log('[釣魚取消] 無釣竿且線<3或木棍<3'); return false } // SURVIVAL_B_V1熟食0時釣竿優先於留線做弓
    const table = await ensureTable(); if (!table || !await craft('fishing_rod', 1, table)) return false
  }
  const waters = findBlocks(['water'], 20, 16, true).filter(pt => Math.abs(pt.y - bot.entity.position.y) <= 3)
  if (!waters.length || physicallyInWater()) { log('[釣魚取消] 附近無安全岸邊水面或人在水中'); return false }
  const water = waters[0]
  if (bot.entity.position.distanceTo(water) > 8) await gotoNear(water, 5, 20000)
  if (physicallyInWater() || nearestHostile(12)) { log('[釣魚取消] 入水或敵對接近'); return false }
  setGoal('岸邊釣魚補食物')
  await equipBest(['fishing_rod'])
  await lookAtSmooth(water.offset(0.5, 0.2, 0.5))
  try {
    await withTimeout(bot.fish(), 40000, '釣魚等待')
  } catch (e) {
    log('[釣魚未果]', e.message)
    try { bot.activateItem() } catch {}
    await sleep(500)
  }
  await collectDrops(10)
  const gained = countAny(FOODS) - before
  log('[釣魚進帳]', '食物增量', gained, '生魚', count('cod') + count('salmon'))
  return gained > 0
}
async function collectFood () { // FOOD_CORE_V1 collectFood
  { const _h = nearestHostile(16); if (_h) { log('[食物核心] NO_THRESHOLD 敵對資訊', _h.name, '交戰鬥反射判斷'); requestReflex('hostile_near') } }
  if (!await ensureSurfaceAccess('collectFood')) return false // audit1655
  const startReserve = foodReserve(); const farm0 = !!memory.farm; const pen0 = !!memory.animalPen
  const sources = []
  const deadline = Date.now() + 4 * 60000
  const tod0 = bot.time ? bot.time.timeOfDay : 6000
  setGoal('核心常駐收集食物 身上' + startReserve.carryCooked + '/8 箱子' + startReserve.chestCooked + '/8')
  log('[食物核心開始]', '身上熟食', startReserve.carryCooked + '/4', '箱子熟食', startReserve.chestCooked + '/8', '生食', startReserve.carryRaw, '農場', !!memory.farm, '動物圈', !!memory.animalPen, '種子', JSON.stringify(startReserve.seeds), posStr())
  const progress = () => { const r = foodReserve(); return r.deficitScore < startReserve.deficitScore || r.carryCooked + r.chestCooked > startReserve.carryCooked + startReserve.chestCooked || (!farm0 && !!memory.farm) || (!pen0 && !!memory.animalPen) }
  const finish = async (finalize = true) => { if (finalize && count('wheat') >= 3) { sources.push('bread'); await craftBread() }
    if (finalize && countAny(RAW_FOOD_ITEMS) && has('furnace')) { sources.push('cook'); await cookFood() }
    const r1 = foodReserve()
    if (finalize && (r1.carryCooked > FOOD_TARGET.carry || (r1.deficitCarry > 0 && r1.chestCooked > 0)) && chestFeasible()) { sources.push('chest'); await chestDepositWithdraw() }
    const r = foodReserve()
    memory.foodCore = { lastAt: new Date().toISOString(), sources, carryCooked: r.carryCooked, chestCooked: r.chestCooked, secure: r.secure }
    saveMemory()
    log('[食物核心結束]', '來源', sources.join('>') || '無', '身上熟食', startReserve.carryCooked, '->', r.carryCooked, '/4', '箱子熟食', startReserve.chestCooked, '->', r.chestCooked, '/8', '生食', r.carryRaw, '農場', !!memory.farm, '動物圈', !!memory.animalPen, '達標', r.secure)
    return progress()
  }
  // NO_THRESHOLD:夜晚/地下食物門刪除
  if (startReserve.carryRaw > 0) { sources.push('cook'); await cookFood() }
  // NO_THRESHOLD:熟食達標停收集門刪除
  { const r = foodReserve(); if (((r.deficitCarry > 0 && r.chestCooked > 0) || (!r.chestKnown && memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) < 24)) && chestFeasible()) { sources.push('chest-check'); await chestDepositWithdraw() } }
  if (foodReserve().secure) return finish()
  // BREAD_CHAIN_V1 無動物時農場鏈優先,不空轉狩獵:麵包->收割/催熟->種子/建農場
  { const animals = Object.values(adultAnimalCounts(48)).reduce((a, b) => a + b, 0)
    if (animals === 0 && outdoorWorkOk() && nightRisk().secondsToSpawn > 120) {
      log('[麵包鏈] 48格無成年動物,農場鏈優先(小麥', count('wheat'), '種子', count('wheat_seeds'), '農場', !!memory.farm, ')')
      if (count('wheat') >= 3) { sources.push('bread-first'); await craftBread() }
      if (memory.farm && bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)) <= 40) { sources.push('farmCycle-first'); await farmCycle() }
      else if (!memory.farm) { sources.push('seeds-first'); await collectSeeds(12); sources.push('farmStart-first'); await farmStart(); if (memory.farm) { sources.push('farmCycle-first'); await farmCycle() } }
      if (foodReserve().carryCooked >= 4) return finish()
    } }
  // 狩獵最多3隻,每隻驗證進帳;留種畜由 hunt 內建
  for (let i = 0; i < 3 && Date.now() < deadline && outdoorWorkOk() && nightRisk().secondsToSpawn > 60; i++) {
    const potential = foodReserve().carryCooked + foodReserve().chestCooked + countAny(RAW_FOOD_ITEMS)
    if (potential >= FOOD_TARGET.carry + FOOD_TARGET.chest) break
    sources.push('hunt')
    globalThis.__policyCancel = false
    const ok = await hunt()
    if (!ok) break
    if (countAny(RAW_FOOD_ITEMS) >= 4) { sources.push('cook'); await cookFood() }
  }
  { const gate = beginnerOpeningGate(foodReserve(), inv().some(i => i.name.endsWith('_bed')) || !!memory.bed, has('chest') || !!memory.chest, !!(memory.starterBase && memory.starterBase.done)); if (!gate.openingComplete && foodReserve().carryCooked >= 4) { log('[初學者開局] 狩獵後熟食達4,轉床/基地'); return finish() } }
  if (!foodReserve().secure && Date.now() < deadline && outdoorWorkOk() && nightRisk().secondsToSpawn > 60) { sources.push('forage'); await forageFood() }
  if (!foodReserve().secure && Date.now() < deadline && outdoorWorkOk() && nightRisk().secondsToSpawn > 90 && (has('fishing_rod') || count('string') >= 3)) { sources.push('fish'); await fishFood() } // SURVIVAL_B_V1釣竿配方線3
  // 本地無動物/採集/種子時先換區或回已知生活圈,再建農場;避免在石坑重試不可達目標
  if (!progress() && outdoorWorkOk() && nightRisk().secondsToSpawn > 180 && bot.health >= 10 && !nearestHostile(12) && ['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)) && (memory.bed || memory.base || (beginnerAnchor().dist ?? 0) <= 32 || (bot.health >= 14 && nightRisk().secondsToSpawn > 300))) { // ARBITER_V1白天滿血有武器可換區,無錨點不再困死無動物區 // audit2055死亡#49:空背包無武器explore55換區入蜘蛛區被殺,先重建工具武器再換區
    sources.push('relocate-food-source')
    globalThis.__huntNoAnimalUntil = 0; globalThis.__huntNoAnimalMap = {} // SURVIVAL_B_V1換區後舊區無動物冷卻失效
    const _relocFrom = bot.entity.position.clone()
    let moved = await explore(32, foodPlainsAngle(), 'relocate') // EXPLORE_DEPRIORITIZE_V1:定向找食物限距
    if (!moved && bot.entity.position.distanceTo(_relocFrom) >= 20) { moved = true; log('[食物換區] explore回false但實際位移', bot.entity.position.distanceTo(_relocFrom).toFixed(1), '格,視為已換區續獵不回遠農場') } // SURVIVAL_B_V1:04:13移動53格因敵對中止回false,跳過換區狩獵改跑53格外農場零進帳
    if (!moved && (bot.time?.timeOfDay ?? 6000) < 8000) {
      const anchors = [memory.base, memory.bed, memory.starterBase && memory.starterBase.site].filter(Boolean)
        .map(a => new Vec3(a.x, a.y, a.z))
        .filter(a => { const d = bot.entity.position.distanceTo(a); return d > 20 && d < 90 })
        .sort((a, b) => bot.entity.position.distanceTo(a) - bot.entity.position.distanceTo(b))
      if (anchors.length) { log('[食物換區] 探索無路,回已知生活圈', anchors[0].toString()); moved = await gotoNear(anchors[0], 4, 45000) }
    }
    if (moved) {
      sources.push('hunt-after-relocate'); globalThis.__policyCancel = false; await hunt()
      if (!progress()) { sources.push('forage-after-relocate'); await forageFood() }
    }
  }
  // 農場/畜牧逐步建立:即使本輪獵到食物,箱子未滿或無再生來源仍補建設
  if (!memory.farm && outdoorWorkOk() && nightRisk().secondsToSpawn > 150 && Date.now() < deadline) {
    sources.push('seeds'); await collectSeeds(12)
    sources.push('farmStart'); await farmStart()
  } else if (memory.farm && bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)) > 40 && foodReserve().carryCooked < 4) { log('[食物核心] 農場在', Math.round(bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z))), '格外且熟食<4,不回程空跑農場,本地狩獵/種子優先'); if (count('wheat_seeds') < SEED_RESERVE.wheat_seeds + 4) { sources.push('seeds-local'); await collectSeeds(12) } } // SURVIVAL_B_V1
  else if (memory.farm && !foodReserve().secure) { sources.push('farmCycle'); const _fc = await farmCycle(); if (!_fc && !progress() && outdoorWorkOk() && nightRisk().secondsToSpawn > 150 && count('wheat_seeds') < SEED_RESERVE.wheat_seeds + 4) { log('[食物核心] 農場空轉無收成且種子不足,補收集種子重播,不因farm=true跳過'); sources.push('seeds-reseed'); await collectSeeds(12); sources.push('farmStart-reseed'); await farmStart() } } // audit0555:farm=true但無作物/種子0時舊版只farmCycle瞬間0進帳,collectFood 0-1s快失敗熔斷,低血explore亂走
  if (!memory.animalPen && outdoorWorkOk() && nightRisk().secondsToSpawn > 150 && Date.now() < deadline) {
    const fences = countAny(PLANKS.map(n => n.replace('_planks', '_fence')))
    if (fences >= 10 || countAny(PLANKS) >= 16) { sources.push('animalPen'); await animalPen() }
    else log('[動物圈延後] 柵欄/木板不足', fences, countAny(PLANKS), '先食物進帳不耗整天備料')
  } else if (memory.animalPen && !foodReserve().secure) { sources.push('breed'); await breedAnimals() }
  // 無食物源就換新區塊再獵/採一次,不原地重試同一批動物
  if (!progress() && outdoorWorkOk() && nightRisk().secondsToSpawn > 180 && bot.health >= 10 && !nearestHostile(12) && ['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)) && (memory.bed || memory.base || (beginnerAnchor().dist ?? 0) <= 32 || (bot.health >= 14 && nightRisk().secondsToSpawn > 300))) { // ARBITER_V1白天滿血有武器可換區,無錨點不再困死無動物區 // audit2055死亡#49:空背包無武器explore55換區入蜘蛛區被殺,先重建工具武器再換區
    sources.push('explore-new-chunk')
    globalThis.__huntNoAnimalUntil = 0; globalThis.__huntNoAnimalMap = {}
    const _expFrom = bot.entity.position.clone(); const _expOk = await explore(32, foodPlainsAngle(), 'relocate') // EXPLORE_DEPRIORITIZE_V1
    if (_expOk || bot.entity.position.distanceTo(_expFrom) >= 20) { // SURVIVAL_B_V1位移判定同上
      sources.push('hunt-after-explore'); globalThis.__policyCancel = false; await hunt()
      if (!progress()) { sources.push('forage-after-explore'); await forageFood() }
    }
  }
  if (!progress() && outdoorWorkOk() && nightRisk().secondsToSpawn > 60) globalThis.__policyCancel = false // audit0555:白天無動物/無採集/農場空轉是真無進展,不是黃昏政策;清hunt殘留旗標防pending立即重試3次+快失敗熔斷
  return finish()
}

const CROPS = { wheat: { seed: 'wheat_seeds', mature: 7 }, carrots: { seed: 'carrot', mature: 7 }, potatoes: { seed: 'potato', mature: 7 }, beetroots: { seed: 'beetroot_seeds', mature: 3 } }
async function farmCycle () { // FOOD_CORE_V1 farmCycle
  setGoal('農場收割重種留種子')
  // audit2225:刷怪夜+農場遠(>24)不離庇護遠征,死亡#89根因;農場近或tier3夜行能力才夜耕,白天照常前往
  if (memory.farm && isNight() && nightRisk().surfaceSpawn && nightCapability().tier < 3) {
    const _fd = bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z))
    if (_fd > 24) { log('[農場夜間延後] 農場', Math.round(_fd), '格外,刷怪夜先庇護內工作,天亮再收割,不計失敗 audit2225'); globalThis.__policyCancel = true; lastFailureReason = '夜間農場遠距' + Math.round(_fd) + '格延後天亮'; return false }
  }
  if (memory.farm) {
    const f = new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)
    if (bot.entity.position.distanceTo(f) > 24) await gotoNear(f, 3, 30000)
    if (bot.entity.position.distanceTo(f) > 24) log('[農場] NO_THRESHOLD 農場錨點遠,現址掃作物', Math.round(bot.entity.position.distanceTo(f)), '格')
  }
  await applyBoneMeal(); const before = { wheat: count('wheat'), carrot: count('carrot'), potato: count('potato'), beetroot: count('beetroot'), seeds: count('wheat_seeds') + count('beetroot_seeds'), cooked: countAny(COOKED_FOODS) }
  let harvested = 0; let replanted = 0
  for (const [cropName, cfg] of Object.entries(CROPS)) {
    const pts = findBlocks([cropName], 20, 24)
    for (const pt of pts) {
      if (harvested >= 32) break // NO_THRESHOLD
      const block = bot.blockAt(pt)
      if (!block || block.name !== cropName) continue
      const age = block.getProperties ? Number(block.getProperties().age) : block.metadata
      if (age < cfg.mature) continue
      if (!await digBlock(block, [])) continue
      harvested++
      await collectDrops(8)
      const soil = bot.blockAt(pt.offset(0, -1, 0))
      // 重種優先用本株掉落;種子保留量是保險,重種後靠收穫補回,不把田收光不種
      if (soil && soil.name === 'farmland' && has(cfg.seed)) {
        await equipBest([cfg.seed])
        try { await withTimeout(bot.activateBlock(soil), 4000, '重種'); replanted++ } catch {}
      }
    }
  }
  await collectDrops(10)
  // 小麥留4繁殖飼料,超額做麵包;馬鈴薯留2種源,其餘烤熟
  await craftBread() // BREAD_CHAIN_V1
  if (count('potato') > SEED_RESERVE.potato && has('furnace')) await cookFood()
  if (memory.farm) { memory.farm.lastCycleAt = new Date().toISOString(); memory.farm.lastHarvest = harvested; saveMemory() }
  log('[農場進帳]', '收割', harvested, '重種', replanted, '小麥', before.wheat, '->', count('wheat'), '胡蘿蔔', before.carrot, '->', count('carrot'), '馬鈴薯', before.potato, '->', count('potato'), '種子', before.seeds, '->', count('wheat_seeds') + count('beetroot_seeds'), '熟食', before.cooked, '->', countAny(COOKED_FOODS))
  return harvested > 0 || countAny(COOKED_FOODS) > before.cooked
}
const BREED_FOOD = { cow: 'wheat', sheep: 'wheat', pig: 'carrot', chicken: 'wheat_seeds', rabbit: 'carrot' }
async function breedAnimals () { // FOOD_CORE_V1 breed
  setGoal('繁殖種畜(留飼料)')
  const feedReserve = { wheat: 0, wheat_seeds: 0, carrot: 0 } // NO_THRESHOLD
  for (const [species, food] of Object.entries(BREED_FOOD)) {
    if (count(food) < 2 + (feedReserve[food] || 0)) continue
    const adults = Object.values(bot.entities)
      .filter(e => e.name === species && e.position && !isBabyAnimal(e) && bot.entity.position.distanceTo(e.position) < 24)
      .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))
    if (adults.length < 2) continue
    const babiesBefore = Object.values(bot.entities).filter(e => e.name === species && isBabyAnimal(e)).length
    let fed = 0
    for (const animal of adults.slice(0, 2)) {
      if (bot.entity.position.distanceTo(animal.position) > 3) await gotoNear(animal.position, 2, 15000)
      await equipBest([food])
      await lookAtSmooth(animal.position.offset(0, 0.6, 0))
      try { await withTimeout(bot.useOn(animal), 4000, '餵食繁殖'); fed++ } catch (e) { log('[繁殖餵食失敗]', species, e.message) }
      await sleep(600)
    }
    await sleep(3000)
    const babiesAfter = Object.values(bot.entities).filter(e => e.name === species && isBabyAnimal(e)).length
    log('[繁殖進帳]', species, '餵食', fed, '成年', adults.length, '幼體', babiesBefore, '->', babiesAfter, '飼料剩', count(food))
    return fed >= 2 && babiesAfter > babiesBefore
  }
  log('[繁殖取消] 附近無2隻成年種畜或飼料不足保留量')
  globalThis.__policyCancel = true
  return false
}
async function tradeVillager () {
  setGoal('村民交易')
  const villager = Object.values(bot.entities)
    .filter(e => e.name === 'villager' && e.position && bot.entity.position.distanceTo(e.position) < 48)
    .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0]
  if (!villager) { log('[交易] 附近無村民'); return false }
  if (bot.entity.position.distanceTo(villager.position) > 3) await gotoNear(villager.position, 2, 20000)
  try {
    const window = await withTimeout(bot.openVillager(villager), 10000, '開村民交易')
    const trades = window.trades || []
    log('[交易] 可用交易', trades.length, trades.map(t => `${t.inputItem1?.name}x${t.inputItem1?.count}→${t.outputItem?.name}x${t.outputItem?.count}`).join(' | '))
    // 安全政策：只做綠寶石換食物/工具，或農作物換綠寶石；不亂花稀有物
    const idx = trades.findIndex(t => !t.tradeDisabled && (
      (t.inputItem1?.name === 'emerald' && (FOODS.includes(t.outputItem?.name) || t.outputItem?.name === 'enchanted_book') && count('emerald') >= t.inputItem1.count + 2) ||
      (['wheat','carrot','potato','beetroot'].includes(t.inputItem1?.name) && t.outputItem?.name === 'emerald' && count(t.inputItem1.name) >= t.inputItem1.count + 8)
    ))
    if (idx < 0) { log('[交易] 無符合安全政策的交易'); bot.closeWindow(window); return false }
    await withTimeout(bot.trade(window, idx, 1), 10000, '執行交易')
    log('[交易] 完成第', idx, '項', invStr())
    bot.closeWindow(window)
    return true
  } catch (e) { log('[交易失敗]', e.message); return false }
}
async function enchantGear () {
  setGoal('附魔裝備')
  if (count('lapis_lazuli') < 3 || (bot.experience && bot.experience.level < 3)) { log('[附魔] 青金石或等級不足', count('lapis_lazuli'), bot.experience?.level); return false }
  const tables = findBlocks(['enchanting_table'], 32, 4)
  if (!tables.length) { log('[附魔] 附近無附魔台'); return false }
  const target = ['diamond_pickaxe','iron_pickaxe','diamond_sword','iron_sword','iron_chestplate','diamond_chestplate'].map(n => inv().find(i => i.name === n && !(i.enchants && i.enchants.length))).find(Boolean); log('[技巧-附魔] 優先序鎬>劍>甲 目標', target?.name, '等級', bot.experience?.level, bot.experience?.level >= 30 ? '可30級' : '未滿30先交易/石英升等')
  if (!target) { log('[附魔] 無待附魔裝備'); return false }
  if (bot.entity.position.distanceTo(tables[0]) > 4) await gotoNear(tables[0], 2, 20000)
  const tableBlock = bot.blockAt(tables[0])
  try {
    const table = await withTimeout(bot.openEnchantmentTable(tableBlock), 10000, '開附魔台')
    await table.putTargetItem(target)
    await table.putLapis(item('lapis_lazuli'))
    await sleep(800)
    const choices = table.enchantments || []
    log('[附魔] 選項', JSON.stringify(choices))
    const choice = choices.findIndex(c => c && c.level <= bot.experience.level)
    if (choice < 0) { await table.takeTargetItem(); bot.closeWindow(table); return false }
    await withTimeout(table.enchant(choice), 10000, '執行附魔')
    await table.takeTargetItem()
    bot.closeWindow(table)
    log('[附魔] 完成', target.name, invStr())
    return true
  } catch (e) { log('[附魔失敗]', e.message); return false }
}
// 地獄門框（minecraft-mcp buildNetherPortal 設計改寫）：只在規劃明確要求且材料齊全時由人工/規劃觸發，不自動進地獄
async function buildNetherPortalFrame () {
  if (count('obsidian') < 10 || !has('flint_and_steel')) { log('[地獄門] 黑曜石或打火石不足'); return false }
  const base = bot.entity.position.floored().offset(2, 0, 0)
  const frame = []
  for (let dy = 0; dy < 5; dy++) { frame.push(base.offset(0, dy, 0)); frame.push(base.offset(3, dy, 0)) }
  frame.push(base.offset(1, 0, 0), base.offset(2, 0, 0), base.offset(1, 4, 0), base.offset(2, 4, 0))
  let placed = 0
  for (const pt of frame) { if (await placeAt(pt, 'obsidian')) placed++ }
  log('[地獄門] 門框放置', placed, '/12（未點火，進地獄需規劃確認）')
  return placed >= 8
}
// collectblock 礦脈整串採集（背包滿自動存基地箱子）
async function collectVein (block) {
  if (!bot.collectBlock || !block) return false
  try {
    if (memory.chest) bot.collectBlock.chestLocations = [new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)]
    await withTimeout(bot.collectBlock.collect(block, { ignoreNoPath: true }), 60000, '礦脈採集')
    return true
  } catch (e) { log('[礦脈採集失敗]', e.message); return false }
}

// ===== STRATEGY_DEATH_V1 策略性死亡重置(使用者2026-12-15:死亡不扣分,存箱後自殺換滿血) =====
function strategyDeathSnapshot () {
  const r = foodReserve()
  const anchor = memory.bed || memory.lastRespawnPos || null
  const chest = memory.chest || null
  const dist = (a, b) => (a && b) ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : 999
  const pos = bot.entity.position
  let respawnSafe = false
  if (anchor && chest && dist(anchor, chest) <= 64) {
    const ab = bot.blockAt(new Vec3(anchor.x, anchor.y, anchor.z))
    const loaded = ab && ab.name !== 'air' || dist(anchor, pos) < 48
    const hostileAtAnchor = Object.values(bot.entities || {}).some(e => e && e.position && HOSTILES.includes(e.name) && Math.hypot(e.position.x - anchor.x, e.position.z - anchor.z) < 16)
    respawnSafe = !!loaded && !hostileAtAnchor && !(ab && ['water', 'lava'].includes(ab.name))
  }
  const animals = Object.values(adultAnimalCounts(32)).reduce((a, b) => a + b, 0)
  const matureCrop = findBlocks(['wheat', 'carrots', 'potatoes'], 24, 4).some(pt => { const b = bot.blockAt(pt); const age = b && b.getProperties ? Number(b.getProperties().age) : b?.metadata; return age >= 7 })
  return { hp: bot.health, food: bot.food, cooked: r.carryCooked, chestCooked: r.chestCooked,
    rawEdible: countAny(RAW_FOOD_ITEMS) + countAny(['carrot', 'apple', 'sweet_berries', 'melon_slice']),
    nearQuickFood: animals > 0 || matureCrop || count('wheat') >= 3,
    chestKnown: !!chest, chestDist: chest ? pos.distanceTo(new Vec3(chest.x, chest.y, chest.z)) : 999,
    respawnSafe, chestToRespawnDist: dist(anchor, chest),
    secondsToSpawn: nightRisk().secondsToSpawn, hostileNear: !!nearestHostile(12),
    sinceStrategyDeathMs: Date.now() - ((memory.strategyDeath && memory.strategyDeath.lastAtMs) || 0),
    sinceRespawnMs: Date.now() - (globalThis.__deathAt || memory.lastRespawnAtMs || 0),
    inWater: physicallyInWater(), enclosed: isEnclosedNow(), anchor, chest,
    value: deathCost().itemValue || 0, valuable: deathCost().valuable,
    canPlaceChest: has('chest') || countAny(PLANKS) >= 8 || countAny(LOGS) >= 2,
    hostileDist: (() => { const h = nearestHostile(32); return h ? bot.entity.position.distanceTo(h.position) : 999 })(),
    night: nightRisk().shelterDue,
    lowValue: (deathCost().itemValue || 0) < 3 } // STRATEGY_DEATH_STORE_V2 連續價值:石工具/食物/煤/羊毛都算要存,泥土圓石木棍不拖
}
function knownChestPositions () { // STRATEGY_DEATH_STORE_V2 最近箱優先:重生箱/地點箱/基地箱
  const out = []; const seen = new Set()
  const add = c => { if (!c || !Number.isFinite(c.x)) return; const k = c.x + ',' + c.y + ',' + c.z; if (!seen.has(k)) { seen.add(k); out.push({ x: c.x, y: c.y, z: c.z }) } }
  add(memory.respawnChest); add(memory.places && memory.places.respawnChest)
  if (memory.places && Array.isArray(memory.places.chests)) memory.places.chests.forEach(add)
  add(memory.chest)
  return out.sort((a, b) => bot.entity.position.distanceTo(new Vec3(a.x, a.y, a.z)) - bot.entity.position.distanceTo(new Vec3(b.x, b.y, b.z)))
}
async function craftChestItem () { // STRATEGY_STORE_CAPACITY_V3 箱子只要8木板:原木先轉木板(含工作台4板)再合箱
  if (has('chest')) return true
  const needPlanks = has('crafting_table') ? 8 : 12 // 無隨身台:4板合台+8板合箱(附近有台ensureTable會用)
  let guard = 0
  while (countAny(PLANKS) < needPlanks && countAny(LOGS) > 0 && guard++ < 8) {
    const li = inv().find(i => LOGS.includes(i.name)); if (!li) break
    if (!await craft(li.name.replace('_log', '_planks'), 1)) break
  }
  if (countAny(PLANKS) < 8) return false
  try { const tb = await ensureTable(); if (tb) await craft('chest', 1, tb) } catch {}
  return has('chest')
}
function recordStrategyChest (pos) {
  memory.places = memory.places || {}; memory.places.chests = Array.isArray(memory.places.chests) ? memory.places.chests : []
  if (!memory.places.chests.some(c => c.x === pos.x && c.y === pos.y && c.z === pos.z)) memory.places.chests.push({ ...pos, seenAt: Date.now(), stale: false, strategyDeposit: true })
}
async function placeStrategyChest (adjacentTo = null) { // 就近放箱;adjacentTo=既有箱時優先貼旁邊成雙箱(容量27->54)
  if (!await craftChestItem()) return null
  const spots = []
  if (adjacentTo) { const a = adjacentTo.position || adjacentTo; for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) spots.push(new Vec3(a.x + dx, a.y, a.z + dz)) }
  const p = bot.entity.position.floored()
  for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[2,0,0],[-2,0,0],[0,0,2],[0,0,-2],[1,-1,0],[0,-1,1]]) spots.push(p.offset(dx, dy, dz))
  for (const t of spots) {
    const at = bot.blockAt(t); if (at && at.boundingBox === 'block') continue
    if (await placeAt(t, 'chest')) {
      const pos = { x: t.x, y: t.y, z: t.z }; recordStrategyChest(pos); saveMemory()
      const isDouble = adjacentTo && Math.abs(t.x - (adjacentTo.position || adjacentTo).x) + Math.abs(t.z - (adjacentTo.position || adjacentTo).z) === 1 && t.y === (adjacentTo.position || adjacentTo).y
      log('[策略死亡先存]', isDouble ? '貼既有箱擴成雙箱(容量54格)' : '就近放置物資箱', JSON.stringify(pos)); return bot.blockAt(t)
    }
  }
  return null
}
async function depositAllValuables (storeDec) { // STRATEGY_STORE_CAPACITY_V3 依重要程度排序存箱:容量足夠全存(只留16墊高料),不夠擴雙箱/就近做新箱(8木板),擴不了才留最不重要並依殘留價值決定中止
  // 裝備欄先卸下一起排序存
  for (const slot of [5, 6, 7, 8, 45]) { const it = bot.inventory.slots[slot]; if (it) { try { await bot.unequip(slot === 45 ? 'off-hand' : ['head','torso','legs','feet'][slot - 5]) } catch {} } }
  // 保留16墊高料(圓石優先,不足補泥土),其餘全是待存物資
  const keepOf = {}
  { let keep = 16; for (const n of ['cobblestone', 'dirt']) { const k = Math.min(keep, count(n)); keepOf[n] = k; keep -= k } }
  const toStoreItems = () => { const keepLeft = { ...keepOf }; return inv().map(it => { const k = Math.min(keepLeft[it.name] || 0, it.count); keepLeft[it.name] = (keepLeft[it.name] || 0) - k; return { ...it, count: it.count - k } }).filter(it => it.count > 0) }
  // 待存格數>20先預留擴箱材料(8木板/2原木不先存掉),存完無溢出再補存
  let reserveChestMat = toStoreItems().length > 20 && !has('chest')
  const depositChests = []
  let chestBlock = null
  if (storeDec && storeDec.action === 'place_chest') chestBlock = await placeStrategyChest()
  if (!chestBlock) {
    for (const near of knownChestPositions()) {
      const pos = new Vec3(near.x, near.y, near.z)
      if (bot.entity.position.distanceTo(pos) > 4) await gotoNear(pos, 2, 90000)
      const b = bot.blockAt(pos)
      if (b && ['chest', 'trapped_chest', 'barrel'].includes(b.name)) { chestBlock = b; break }
      log('[策略死亡先存] 記錄箱不存在/未載入,換下一個', JSON.stringify(near))
    }
  }
  if (!chestBlock) chestBlock = await findBaseChest()
  if (!chestBlock) chestBlock = await placeStrategyChest() // 遠箱不可達就就近做箱,不冒險夜行
  if (!chestBlock) return false
  const contentsAgg = {}
  for (let round = 0; round < 4; round++) {
    const cpos = { x: chestBlock.position.x, y: chestBlock.position.y, z: chestBlock.position.z }
    if (!depositChests.some(c => c.x === cpos.x && c.y === cpos.y && c.z === cpos.z)) depositChests.push(cpos)
    recordStrategyChest(cpos)
    setGoal('策略死亡先存物資:依重要程度存入箱子(' + cpos.x + ',' + cpos.y + ',' + cpos.z + ')驗證後才重置')
    if (bot.entity.position.distanceTo(chestBlock.position) > 4) await gotoNear(chestBlock.position, 2, 30000)
    if (bot.entity.position.distanceTo(chestBlock.position) > 5) return false
    await lookAtSmooth(chestBlock.position.offset(0.5, 0.5, 0.5))
    const chest = await withTimeout(bot.openContainer(chestBlock), 10000, '策略死亡開箱')
    const cap = chest.inventoryStart || 27 // 單箱27/雙箱54
    const freeSlots = chest.slots.slice(0, cap).filter(x => !x).length
    let items = toStoreItems()
    if (reserveChestMat) { // 預留擴箱材料先不存:8木板或2原木
      let heldPlanks = 0, heldLogs = 0
      items = items.map(it => { let c = it.count
        if (PLANKS.includes(it.name) && heldPlanks < 8) { const h = Math.min(8 - heldPlanks, c); heldPlanks += h; c -= h }
        else if (LOGS.includes(it.name) && heldPlanks < 8 && heldLogs < 2) { const h = Math.min(2 - heldLogs, c); heldLogs += h; c -= h }
        return { ...it, count: c } }).filter(it => it.count > 0)
    }
    const plan = strategyStorePlan(items, freeSlots, chest.containerItems())
    log('[策略死亡存箱規劃] 箱容量', cap, '空格', freeSlots, '待存', items.length, '種 排序存', plan.store.length, '種 溢出', plan.overflow.length, '種/' + plan.overflowSlots + '格 需擴箱', plan.extraChestsNeeded, plan.storeAll ? '(容量足夠全存)' : '(先存最重要的:' + plan.store.slice(0, 5).map(i => i.name).join(',') + ')')
    for (const it of plan.store) {
      try { await chest.deposit(it.type, null, it.count); contentsAgg[it.name] = (contentsAgg[it.name] || 0) + it.count; log('[策略死亡存箱]', it.name, 'x' + it.count, '重要度', it.importance) }
      catch (e) { log('[策略死亡存箱失敗]', it.name, e.message) }
      await sleep(60)
    }
    try { const ci = chest.containerItems(); recordChestContents(cpos, Object.fromEntries([...new Set(ci.map(i => i.name))].map(n => [n, ci.filter(j => j.name === n).reduce((a, j) => a + j.count, 0)]))) } catch {} // CHEST_MEMORY_RETRIEVE_V1
    try { chest.close() } catch {}
    const remaining = toStoreItems()
    if (!remaining.length) break
    if (reserveChestMat && plan.storeAll) { reserveChestMat = false; continue } // 無溢出:預留材料也補存進同箱
    // 溢出:擴箱。先貼既有箱成雙箱,不行就近新箱;材料不足(8木板)就停
    log('[策略死亡擴箱] 溢出剩', remaining.map(i => i.name + 'x' + i.count).join(','), '嘗試擴雙箱/做新箱(8木板)')
    reserveChestMat = false
    const expanded = await placeStrategyChest(chestBlock)
    if (!expanded) { log('[策略死亡擴箱失敗] 無材料/無位置擴箱,殘留最不重要物資'); break }
    chestBlock = expanded
  }
  globalThis.__strategyDepositChests = depositChests
  globalThis.__strategyDepositChest = depositChests[0]
  globalThis.__strategyDepositContents = contentsAgg
  saveMemory()
  const remaining = toStoreItems()
  const remValue = deathCostDecision(remaining).itemValue
  const remImportant = remaining.filter(i => strategyItemImportance(i.name) >= 1.2)
  log('[策略死亡存箱完成] 存入箱', JSON.stringify(depositChests), '內容', JSON.stringify(contentsAgg), '身上剩', invStr(), '殘留價值', remValue, '重要殘留', remImportant.map(i => i.name).join(',') || '無')
  if (remImportant.length || remValue >= 8) { log('[策略死亡中止] 重要物資未存完(容量不足且擴不了箱),不自殺'); return false }
  if (remaining.length) log('[策略死亡] 僅最不重要物資未存(擴箱成本高於價值),agent判斷可重置:', remaining.map(i => i.name + 'x' + i.count).join(','))
  return true
}
async function strategyDeathReset () {
  const snap = strategyDeathSnapshot(); const dec = strategyDeathDecision(snap)
  log('[策略死亡評估]', JSON.stringify({ hp: snap.hp, food: snap.food, cooked: snap.cooked, eligible: dec.eligible, reasons: dec.reasons, blockers: dec.blockers }))
  log('[策略死亡判斷] NO_THRESHOLD agent 決定重置,理由:', dec.reasons.join(';'), '風險資訊:', (dec.risks || []).join(';') || '無')
  const deaths0 = memory.metrics.deaths || 0 // STRATEGY_DEATH_STORE_V2 重生後舊重置迴圈不得續跑(21:31重生hp20還跳下)
  const known = knownChestPositions()
  const nearestChestDist = known.length ? bot.entity.position.distanceTo(new Vec3(known[0].x, known[0].y, known[0].z)) : 999
  const storeDec = strategyStoreDecision({ value: snap.value, valuableCount: (snap.valuable || []).length, chestDist: nearestChestDist, canPlaceChest: snap.canPlaceChest,
    hp: snap.hp, hostileDist: snap.hostileDist, night: snap.night,
    retrieveDist: snap.anchor ? Math.hypot(bot.entity.position.x - snap.anchor.x, bot.entity.position.z - snap.anchor.z) : 60 })
  log('[策略死亡先存] 背包=', invStr(), '貴重=', (snap.valuable || []).join(',') || '無', '決策=', storeDec.action, storeDec.reason)
  setGoal(storeDec.action === 'skip_low' ? '策略死亡重置:背包低價值不存箱(非意外死亡)' : '策略死亡先存物資:存箱驗證後才重置')
  if (snap.enclosed && nightRisk().shelterDue && count('dirt') + count('cobblestone') < 10 && storeDec.action === 'skip_low') { log('[策略死亡延後] 夜間封閉且墊高料<10,不挖出夜行崖邊,等天亮再重置/覓食'); return false } // audit1925
  if (snap.enclosed) { try { await leaveShelter() } catch {} }
  let deposited = false
  if (storeDec.action === 'abort_no_store') { log('[策略死亡中止] 物資價值高但存箱效用低/無箱可放,不自殺掉裝備,先覓食/回箱'); return false }
  if (storeDec.action !== 'skip_low') { // 使用者定案:先存放物資,存完驗證貴重歸零才重置
    if (!await depositAllValuables(storeDec)) { log('[策略死亡中止] 物資存箱未確認歸零,不自殺'); return false }
    if ((memory.metrics.deaths || 0) !== deaths0) { log('[策略死亡] 存箱途中已死亡重生,舊重置取消,物資在箱待取回'); return true }
    deposited = true
    setGoal('策略死亡重置:物資已存箱驗證,換滿血滿飽食(非意外死亡)')
  } else log('[策略死亡] 背包低價值,不存箱直接重置', invStr(), storeDec.reason)
  const recheck = strategyDeathDecision({ ...strategyDeathSnapshot(), cooked: 0, chestCooked: 0, rawEdible: 0, nearQuickFood: false })
  log('[策略死亡複檢] NO_THRESHOLD 不擋,風險資訊:', (recheck.risks || []).join(';') || '無')
  memory.strategyDeath = { pending: true, deposited, at: new Date().toISOString(), lastAtMs: Date.now(), chest: deposited ? (globalThis.__strategyDepositChest || memory.chest) : null, chests: deposited ? (globalThis.__strategyDepositChests || null) : null, contents: deposited ? (globalThis.__strategyDepositContents || null) : null, value: snap.value, storeAction: storeDec.action, anchor: snap.anchor, hp: snap.hp, food: snap.food, reason: dec.reasons.join(';') }
  saveMemory()
  log('[strategy_death] 存箱完成,主動重置換滿血滿飽食,重生後回箱取裝備', JSON.stringify(memory.strategyDeath))
  // STRATEGY_DEATH_V3:墊高跳下,落斜坡沒死立刻更高重試,不固定等60秒掛著不動(2026-12-15 y74->67 hp6.7->2.7卡60s)
  for (let attempt = 0; attempt < 4 && bot.health > 0 && (memory.metrics.deaths || 0) === deaths0 && !(bot.health >= 20 && bot.food >= 20); attempt++) { // STRATEGY_DEATH_STORE_V2 已死亡重生立刻停,不再跳第二次
    const mat = ['cobblestone', 'dirt'].find(n => count(n) >= 10)
    if (!mat) break
    const _yAttempt0 = bot.entity.position.y // audit2155:封閉坑柱高升不上去時中止,不連試4輪空轉
    for (let i = 0; i < 3 && bot.health > 0; i++) {
      const y0 = bot.entity.position.y
      await pillarUp(16 + attempt * 6)
      if (bot.entity.position.y > y0 + 12) break
      const head = bot.blockAt(bot.entity.position.floored().offset(0, 2, 0))
      if (head && head.boundingBox === 'block') { log('[策略死亡] 挖穿天花板', head.name); await digBlock(head, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe']) } else break
    }
    if (bot.entity.position.y - _yAttempt0 < 4) { log('[策略死亡] 柱高僅升', (bot.entity.position.y - _yAttempt0).toFixed(1), '格(封閉坑/天花板),中止跳下改回正常生存取回物資,不空轉'); break } // audit2155
    log('[策略死亡] 跳下重置 attempt', attempt + 1, 'y=', Math.floor(bot.entity.position.y), 'hp=', bot.health)
    bot.setControlState('forward', true); await sleep(900); bot.setControlState('forward', false)
    for (let i = 0; i < 50 && bot.health > 0; i++) { await sleep(100); if (bot.entity.onGround && Math.abs(bot.entity.velocity.y) < 0.1) break }
    if (bot.health > 0) log('[策略死亡] 落地未死亡 hp=', bot.health, '立即更高重試')
  }
  if (bot.health > 0 && !['cobblestone', 'dirt'].some(n => count(n) >= 10)) {
    const waters = findBlocks(['water'], 16, 4)
    if (waters.length) { await gotoNear(waters[0], 0, 20000); bot.setControlState('sneak', true); for (let i = 0; i < 25 && bot.health > 0; i++) await sleep(1000) }
  }
  if ((memory.metrics.deaths || 0) !== deaths0) { log('[strategy_death] 已重置重生,舊迴圈結束'); return true }
  if (bot.health > 0) { log('[strategy_death] 重置未死亡,取消pending回正常生存'); memory.strategyDeath.pending = false; memory.strategyDeath.abortAt = Date.now(); if (memory.strategyDeath.deposited) memory.strategyDeath.retrievePending = true; saveMemory(); return false } // audit2155:中止重置也要回箱取回已存物資
  return true
}
async function retrieveStrategyDeposit () { // STRATEGY_STORE_CAPACITY_V3 回實際存入的全部箱子取回(雙箱/多箱逐一),不跑錯基地/重生箱
  const sd = memory.strategyDeath || {}
  const targets = (Array.isArray(sd.chests) && sd.chests.length ? sd.chests : (sd.chest ? [sd.chest] : []))
  if (!targets.length) { memory.strategyDeath.retrievePending = false; saveMemory(); return false }
  let took = 0; let remainingTotal = 0; let reached = 0
  for (const target of targets) {
    const pos = new Vec3(target.x, target.y, target.z)
    setGoal('取回策略死亡存箱物資:箱子(' + target.x + ',' + target.y + ',' + target.z + ')')
    log('[策略死亡取回] 前往實際存入箱', JSON.stringify(target), '距', Math.round(bot.entity.position.distanceTo(pos)), '內容記錄', JSON.stringify(sd.contents || {}))
    for (let seg = 0; seg < 10 && bot.entity.position.distanceTo(pos) > 4; seg++) { const cur = bot.entity.position; const d = cur.distanceTo(pos); const t = Math.min(1, 16 / d); const wp = new Vec3(cur.x + (pos.x - cur.x) * t, cur.y + (pos.y - cur.y) * t, cur.z + (pos.z - cur.z) * t); const before = d; await gotoNear(wp, 2, 45000); log('[策略死亡取回分段]', seg + 1, '距箱', Math.round(bot.entity.position.distanceTo(pos))); if (before - bot.entity.position.distanceTo(pos) < 2) break }
    if (bot.entity.position.distanceTo(pos) > 6) { log('[策略死亡取回] 未到達箱子,保留待取回', JSON.stringify(target)); remainingTotal++; continue }
    const block = bot.blockAt(pos)
    if (!block || !['chest', 'trapped_chest', 'barrel'].includes(block.name)) { log('[策略死亡取回] 箱子不存在', block && block.name, '保留待確認'); remainingTotal++; continue }
    reached++
    await lookAtSmooth(pos.offset(0.5, 0.5, 0.5))
    globalThis.__strategyRetrieveBusy = true; let chest; try { chest = await withTimeout(bot.openContainer(block), 10000, '策略死亡取回開箱') } catch (e) { globalThis.__strategyRetrieveBusy = false; throw e } // STRATEGY_RETRIEVE_PERSIST_V1 開箱不被反射中斷
    // 依重要程度先取回(背包滿時重要的先拿),建材最後
    const items = [...chest.containerItems()].sort((a, b) => strategyItemImportance(b.name) - strategyItemImportance(a.name))
    for (const ci of items) {
      if (['dirt', 'cobblestone', 'gravel'].includes(ci.name) && count(ci.name) >= 32) continue
      try { await chest.withdraw(ci.type, null, ci.count); took += ci.count; log('[策略死亡取回]', ci.name, 'x' + ci.count) } catch (e) { log('[策略死亡取回失敗]', ci.name, e.message) }
      await sleep(60)
    }
    remainingTotal += chest.containerItems().filter(ci => !(['dirt', 'cobblestone', 'gravel'].includes(ci.name) && count(ci.name) >= 32)).length
    try { const ci2 = chest.containerItems(); recordChestContents(target, Object.fromEntries([...new Set(ci2.map(i => i.name))].map(n => [n, ci2.filter(j => j.name === n).reduce((a, j) => a + j.count, 0)]))) } catch {} // CHEST_MEMORY_RETRIEVE_V1
    try { chest.close() } catch {}
  }
  if (took > 0 && remainingTotal === 0 && reached === targets.length) { memory.strategyDeath.retrievePending = false; memory.strategyDeath.retrievedAt = new Date().toISOString(); saveMemory(); globalThis.__strategyRetrieveBusy = false; log('[策略死亡取回完成] 取回', took, '背包=', invStr()); return true }
  globalThis.__strategyRetrieveBusy = false; log('[策略死亡取回未完成] 取回', took, '箱內/未達仍有', remainingTotal, '保留待取回 背包=', invStr()); return false
}
async function mainLoop () {
  log('[記憶恢復]', JSON.stringify({ base: memory.base, shelter: memory.shelter, skills: memory.skills }))
  log('[知識匯入] Voyager技能', (KNOWLEDGE.voyagerSkills || []).length, 'Mindcraft反射', (KNOWLEDGE.mindcraftModes || []).length, '科技樹', (KNOWLEDGE.techTree || []).length, '礦物高度', Object.keys(KNOWLEDGE.oreHeights || {}).length, '怪物規則', Object.keys(KNOWLEDGE.hostileRules || {}).length, '攻略階段', ((KNOWLEDGE.strategy || {}).stages || []).length, '攻略規則', ((KNOWLEDGE.strategy || {}).rules || []).length, 'memorySeed', memory.strategySeed ? memory.strategySeed.stages.length : 0, '人類技巧類別', Object.keys((KNOWLEDGE.humanTechniques || {}).categories || {}).length, '技巧規則', Object.values((KNOWLEDGE.humanTechniques || {}).categories || {}).reduce((a, c) => a + (c.rules || []).length, 0))
  while (true) {
    try {
      { const _now = Date.now(); const _gap = _now - (globalThis.__mainIterAt || 0); if (_gap < 120) await sleep(120 - _gap); globalThis.__mainIterAt = Date.now() } // audit0725 P0:任何瞬間continue路徑不得緊迴圈餓死event loop(digInBusy死鎖)
      if (bot.health <= 0) { await sleep(3000); continue }
      if (globalThis.__externalTaskPending || (EMBEDDED && globalThis.__museActionDepth > 0 && !currentSkill)) { await sleep(400); continue } // NO_BLOCK_V1: 外部ActionManager action執行中,autopilot直呼digIn/escapeWater也不得平行
      if (Date.now() < (globalThis.__startupDangerUntil || 0) && !isEnclosedNow()) { const _h = nearestHostile(16); if ((_h || bot.health < 12 || nightExposed()) && nightTradeoff().choice !== 'continue' && !globalThis.__digInBusy && !globalThis.__reflexBusy) { if (Date.now() - (globalThis.__startupDangerLogAt || 0) > 10000) { globalThis.__startupDangerLogAt = Date.now(); log('[啟動危險] 重啟後敵對/低血/夜間暴露先封洞,不跑規劃任務 hp=', bot.health, '敵對=', _h ? _h.name : '無') } await runSurvival('digIn', () => digInNow('啟動危險先封洞')); await sleep(300); continue } }
      if (waterReflexBusy || reflexBusy) { await sleep(500); continue } // 自救/戰鬥反射進行中,主迴圈不搶控制(審計0225死亡#15:避開溺屍後mineCoal立刻覆蓋逃跑)
      if (reflexPending) { const _rp = reflexPending; reflexPending = null; if (nearestHostile(16)) { log('[事件匯流排] 任務邊界重觸發pending反射', _rp); requestReflex(_rp); await sleep(300); continue } } // ARBITER_V1: pending was cleared without acting
      if (physicallyInWater() && ((bot.oxygenLevel ?? 20) <= 16 || eyeInWater())) { await runSurvival('escapeWater', () => escapeWater()); continue } // 溺斃修復:主迴圈亦先自救
      // 反射層：保命優先，結束後回規劃任務
      if (await runSurvival('fleeOrFight', () => fleeOrFight())) { await sleep(300); continue } // audit0725 P0:反射瞬間回true不得緊迴圈
      if (globalThis.__resealRequest && await consumeResealRequest()) { await sleep(300); continue } // SURVIVAL_FSM_V1:夜間/受傷庇護缺口補封(#61)
      if ((bot.food < 18 || bot.health < 16) && countAny(FOODS) > 0) await runSurvival('eat', () => eatIfNeeded()) // audit1525:無可食物品不呼叫eat,避免executor_failed熔斷空轉(延續audit1455) // INTENT_V1/B2
      if (memory.strategyDeath && memory.strategyDeath.deposited && memory.strategyDeath.chest && !memory.strategyDeath.retrievedAt) memory.strategyDeath.retrievePending = true // STRATEGY_RETRIEVE_PERSIST_V1 存箱未取回跨死亡/重啟保留(21:31拿錯箱後pending被清,貴重物還在13,64,910)
      if (memory.strategyDeath && memory.strategyDeath.retrievePending && !nearestHostile(12) && Date.now() - (globalThis.__strategyRetrieveAt || 0) > 60000) { globalThis.__strategyRetrieveAt = Date.now(); log('[strategy_death] 重生後回實際存入箱取回物資'); const _ok = await runSkill('chestStore', () => retrieveStrategyDeposit(), () => !memory.strategyDeath.retrievePending); if (_ok) await runSurvival('eat', () => eatIfNeeded()); continue } // STRATEGY_DEATH_STORE_V2 成功才清pending
      if (memory.respawnRetrievePending && bot.health>0 && !nearestHostile(10) && Date.now()-(globalThis.__respawnRetrieveAt||0)>30000) { globalThis.__respawnRetrieveAt=Date.now(); const _rd=respawnRetrieveInfo(); log('[重生取物資決策]', _rd.action, _rd.reason, '選項', JSON.stringify(_rd.options)); if (_rd.action!=='rebuild') { const _ok=await runSkill('collectDrops',()=>retrieveRespawnSupplies(_rd),()=>true); memory.respawnRetrievePending=false; saveMemory(); if(_ok) continue } else { memory.respawnRetrievePending=false; saveMemory() } } // HUNT_CRIT_RETRIEVE_V1 意外死亡也評估撿屍/取箱,不直接重建
      if ((bot.health <= 12 || bot.food <= 6) && countAny(COOKED_FOODS) === 0 && Date.now() - (globalThis.__strategyDeathCheckAt || 0) > 60000 && Date.now() - ((memory.strategyDeath && memory.strategyDeath.abortAt) || 0) > 600000) // audit2155:重置中止後10分鐘冷卻,先取回物資覓食不立刻重觸發存箱-中止循環 { globalThis.__strategyDeathCheckAt = Date.now(); const _sd = strategyDeathDecision(strategyDeathSnapshot()); if (_sd.eligible) { await runSurvival('strategyDeath', () => strategyDeathReset()); continue } } // STRATEGY_DEATH_V1
      // TASK_COMMIT_V1:緊急中斷/夜間延後後優先恢復原小目標(安全條件下),不被planner或自主分支換掉
      { const pend = duePendingCommit() // SURVIVAL_B_V1
        if (pend && PLAN_TASKS[pend.id]) {
          if (true) { // NO_THRESHOLD 小目標恢復門刪除
             log('[小目標承諾] 恢復原任務', pend.id, pend.label, '第' + pend.attempt + '/' + COMMIT_MAX_ATTEMPTS + '次', '上次原因:', pend.reason); await PLAN_TASKS[pend.id](); await sleep(300); continue } // E116瞬間回傳防空轉
        } }
      if (!EMBEDDED && await runPlannerQueue(true)) continue // NATIVE: adopted queue consumed by ActionManager flows
      // 採納緊急計畫優先於夜間挖洞迴圈拾取（計畫任務仍受夜晚白名單閘門）
      try { const _pp = JSON.parse(fs.readFileSync(PLAN_FILE, 'utf8')); if (!EMBEDDED && _pp && _pp.priority === 'urgent' && _pp.id !== lastPlanId && await runPlannerQueue()) continue } catch {}
      const bedImmediate = isNight() && nightCapability().bedReachable // NIGHT_CAPABILITY_V1有床優先,32格內血量夠可回床
      // NO_THRESHOLD:夜間強制封洞門刪除,agent 決定夜行/挖礦/睡床/封洞
      // NO_THRESHOLD:低血強制撤退門刪除
      if (!EMBEDDED && await runPlannerQueue()) continue // NATIVE: plan queue via ActionManager
      // 戰鬥v3:低血無食物時只找食物,不砍樹挖石耗血(hp4.7探索/採集持續掉血缺口)
      if (outdoorWorkOk() && bot.health <= 8 && bot.food < 18 && countAny(FOODS) === 0 && !nearestHostile(16)) { // BOLD 低血只找食物10->8
        if (nightTradeoff().choice !== 'continue' && (nightRisk().shelterDue || (bot.health <= 8 && nightRisk().secondsToSpawn < 180))) { if (isEnclosedNow()) { setGoal('夜晚低血庇護等待天亮') /*audit1055:hp4.3距刷怪70s仍productiveWait原地等,低血提前3分鐘封洞不賭lead*/ /*審計1325 P2已封閉不每10s seal洗版*/; await sleepUnlessReseal(10000); continue } log('[戰鬥v3] 低血無食物且黃昏,封洞過夜不空轉 hp=', bot.health.toFixed(1)); if (await runSurvival('sealShelter', () => sealShelter())) { globalThis.__duskSealFails = 0; await sleep(10000) } else if ((globalThis.__duskSealFails = (globalThis.__duskSealFails || 0) + 1) >= 2) { log('[戰鬥v3] sealShelter連續失敗', globalThis.__duskSealFails, '次(屋頂無參考面),升級shelterForNight挖洞/建庇護不原地暴露'); globalThis.__duskSealFails = 0; await runSurvival('nightShelter', () => shelterForNight()); await sleep(3000) } else await sleep(3000); continue } // INTENT_V1/B2 // 審計1225:sealShelter四面實心但屋頂放不上sheltered=false,舊版每10s重試12次黃昏暴露2分鐘hp2.7;連敗2次升級
        log('[戰鬥v3] 低血無食物,專找食物 hp=', bot.health.toFixed(1), 'food=', bot.food)
        const bf = countAny(FOODS)
        const hunted = await runSkill('collectFood', () => collectFood(), () => countAny(FOODS) > bf)
        if (!hunted) {
          const _brk = breakerState(); const _bothCooling = (_brk.huntFood?.cooldownUntil || 0) > Date.now() && (_brk.explore?.cooldownUntil || 0) > Date.now()
          // 審計1255:hunt無動物+explore熔斷雙冷卻時舊版只剩productiveWait環顧,無鎬木板1永遠不砍樹做工作台/石鎬;樹在旁先砍樹補鏈
          if (_bothCooling && !has('stone_pickaxe') && !has('iron_pickaxe') && countAny(PLANKS) < 4) { log('[戰鬥v3] hunt/explore雙熔斷且無鎬缺木板,改砍樹補工作台鏈'); await runSkill('gatherWood', () => gatherLogs(4), () => countAny(LOGS) >= 1); await runSkill('craftChain', () => ensureBasics(), () => has('stone_pickaxe') || has('wooden_pickaxe')) }
          else if (bot.health >= 8 && Date.now() - (globalThis.__lowHpExploreAt || 0) >= 60000) { globalThis.__lowHpExploreAt = Date.now(); await runSkill('explore', () => explore(24, null, 'relocate')); globalThis.__huntNoAnimalUntil = 0 } // EXPLORE_DEPRIORITIZE_V1:低血不探索漂移 // audit0555:低血explore每2-10s無增量重跑52次/28分耗food15->11;節流60s,換區後清hunt冷卻讓下輪真掃動物
          else { log('[戰鬥v3] 低血explore節流中,原地警戒等collectFood冷卻/動物刷新,不亂走耗飢餓'); await productiveWait(12000, '低血等食物源') }
        }
        await runSurvival('eat', () => eatIfNeeded()) // INTENT_V1/B2
        continue
      }
      if (!EMBEDDED && await runPlannerQueue()) continue // NATIVE: plan queue via ActionManager
      if (!EMBEDDED && await runCoderQueue()) continue // NATIVE: coder queue via ActionManager
      // 連續夜晚血量里程碑追蹤
      if (isNight() && !wasNight) { wasNight = true; nightMinHp = bot.health; sleepTriedTonight = false }
      if (isNight()) nightMinHp = Math.min(nightMinHp, bot.health)
      if (!isNight() && wasNight) {
        wasNight = false
        if (nightMinHp >= 15) { memory.nightsHp15 = (memory.nightsHp15 || 0) + 1; log('[里程碑] 夜晚血量15+ 累計', memory.nightsHp15, '最低血量', nightMinHp) }
        else { memory.nightsHp15 = 0; log('[里程碑] 夜晚最低血量', nightMinHp, '未達15，連續計數歸零') }
        saveMemory()
      }
      // 夜晚政策：有床先睡;無床黃昏光照安全續作,刷怪/預留後依tier基地工作/有限夜行/封洞
      if (isNight() && (nightCapability().bedReachable || nightRisk().shelterDue) && nightTradeoff().choice !== 'continue') { // NIGHT_TRADEOFF_V1:agent選擇庇護/睡床才進夜間政策,否則落入採集/合成主線
        if (!bot.isSleeping && !sleepTriedTonight && (inv().some(i => i.name.endsWith('_bed')) || memory.bed)) {
          sleepTriedTonight = true
          if (await runSurvival('sleep', () => placeBedAndSleep())) { // INTENT_V1/B2
            if (bot.health >= 15) { memory.nightsHp15 = (memory.nightsHp15 || 0) + 1; log('[里程碑] 睡床跳夜血量15+ 累計', memory.nightsHp15); saveMemory() }
            wasNight = false
            refreshQueue('睡醒接續')
            await sleep(300); continue
          }
        }
        await runSurvival('nightRoutine', () => nightRoutine()) // NIGHT_CAPABILITY_V1:睡床失敗後依tier基地工作/有限夜行/封洞
        await sleep(300)
        continue
      }
      await runSurvival('leaveShelter', () => leaveShelter())
      if (outdoorWorkOk() && (freeSlots() <= 3 || armorUpgradeAvailable() || Date.now() - lastOrganizeAt > 10 * 60 * 1000)) {
        await runSkill('organizeInventory', () => organizeInventory(), () => hotbarOk())
      }
      // 審計0555:黃昏 tod>9500 已封洞,escapeIfEnclosed/坑底脫困不得拆庇護(unstuckMove 內亦有守衛)
      if (nightTradeoff().choice === 'continue' || !(nightRisk().surfaceSpawn || nightRisk().leadWindow)) await runSurvival('escapeEnclosed', () => escapeIfEnclosed()) // NIGHT_TRADEOFF_V1:agent選擇續推進或天亮脫困
      // 坑底/豎井脫困：白天四周封閉（不限高度）就挖路回地表
      if (nightTradeoff().choice === 'continue' || !(nightRisk().surfaceSpawn || nightRisk().leadWindow)) {
        const pp = bot.entity.position.floored()
        let solid = 0
        for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const b = bot.blockAt(pp.offset(dx,0,dz)); const b2 = bot.blockAt(pp.offset(dx,1,dz)); if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid++ }
        if (solid >= 3) { setGoal('脫困回地表'); await runSurvival('unstuck', () => unstuckMove()) }
      }
      // 黃昏政策：天黑前回床附近，避免夜裡暴露建庇護所
      const tod = bot.time ? bot.time.timeOfDay : 6000
      const _riskMain = logNightRisk()
      if ((_riskMain.level === 'return' || _riskMain.level === 'spawn') && memory.bed && _riskMain.nightTradeoff.choice !== 'continue') { // NIGHT_TRADEOFF_V1
        const bedPos = new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)
        if (bot.entity.position.distanceTo(bedPos) > 4 && bot.entity.position.distanceTo(bedPos) < 40 && bot.health >= 10) { // 審計2155:黃昏遠行回床同上,40格內且血量夠才走
          setGoal('黃昏回床')
          const okBed = await runSurvival('returnBed', () => gotoNear(bedPos, 2, 60000)) // INTENT_V1/B2
          if (!okBed) await sleep(1000)
          continue
        }
      }
      // 規劃層：依開局關鍵路徑，一次做完一個主任務
      const hasPick = has('wooden_pickaxe') || has('stone_pickaxe') || has('iron_pickaxe')
      if (!hasPick) {
        if (countAny(LOGS) + countAny(PLANKS) / 4 < 4) {
          await runSkill('gatherWood', () => gatherLogs(6), () => countAny(LOGS) + countAny(PLANKS) / 4 >= 4)
        }
        await runSkill('craftChain', () => ensureBasics(), () => has('wooden_pickaxe') || has('stone_pickaxe'))
        continue
      }
      if (!has('stone_pickaxe')) {
        if (countAny(PLANKS) < 4 && !has('crafting_table')) await runSkill('gatherWood', () => gatherLogs(4), () => countAny(LOGS) + countAny(PLANKS) / 4 >= 2)
        if (countAny(['cobblestone', 'cobbled_deepslate']) < 3) await runSkill('mineStone', () => mineStone(3), () => countAny(['cobblestone', 'cobbled_deepslate']) >= 3)
        await runSkill('craftChain', () => ensureBasics(), () => has('stone_pickaxe'))
        continue
      }
      if (!has('stone_sword') || (!has('furnace') && !memory.furnacePlaced && countAny(PLANKS) >= 4)) {
        if (countAny(['cobblestone', 'cobbled_deepslate']) < 11) {
          await runSkill('mineStone', () => mineStone(14), () => countAny(['cobblestone', 'cobbled_deepslate']) >= 8)
        }
        await runSkill('craftChain', () => ensureBasics(), () => has('stone_sword') && (has('furnace') || memory.furnacePlaced))
        continue
      }
      const _gsTop = goalScorerTop() // GOAL_SCORE_V1: shadow (default) only logs; MUSE_GOAL_SCORER=on lets the top runnable goal's branch go first
      const _gsLet = g => !_gsTop || _gsTop === g
      // HOME_BUILD_V1:蓋家與食物連續權衡,家分數贏且非夜間就先回選址續建(牆/屋頂/門/床/箱),不被熟食未滿永久擠掉
      { const _hb = (() => { try { return homeBuildInfo() } catch { return null } })()
        if (_hb && ['build_home', 'gather_materials'].includes(_hb.action) && !isNight() && bot.health >= 8 &&
            Date.now() > (globalThis.__homeBuildCooldownUntil || 0)) {
          const _foodScore = (envTaskScores().find(r => r.id === 'collectFood') || {}).score ?? 0
          log('[蓋家權衡]', _hb.action, '家分', _hb.score, '食物分', _foodScore, _hb.reason, posStr())
          if (_hb.score >= _foodScore - 8) {
            const _hbOk = await runSkill('starterBase', () => starterBase(), () => true)
            if (_hbOk) continue
            globalThis.__homeBuildCooldownUntil = Date.now() + 180000
            log('[蓋家權衡] 本輪未推進,3分鐘冷卻後再權衡,期間做食物/其他任務')
          }
        } }
      // FOOD_CORE_V1:收集食物核心常駐,優先於蓋家/挖礦遠征;無進展冷卻3分鐘落到其他任務防死鎖
      if (_gsLet('food')) { const reserve = foodReserve()
        const gateMain = beginnerOpeningGate(reserve, inv().some(i => i.name.endsWith('_bed')) || !!memory.bed, has('chest') || !!memory.chest, !!(memory.starterBase && memory.starterBase.done)) // BEGINNER_VIDEO_OPENING_V1 mainLoop
        if ((!gateMain.openingComplete ? reserve.carryCooked < 4 : !reserve.secure) && outdoorWorkOk() && Date.now() > (globalThis.__foodCoreCooldownUntil || 0)) {
          const score0 = reserve.deficitScore; const farm0 = !!memory.farm; const pen0 = !!memory.animalPen
          log('[食物核心優先]', '身上', reserve.carryCooked + '/8', '箱子', reserve.chestCooked + '/16', reserve.nextAction, posStr())
          const okFood = await runSkill('collectFood', () => collectFood(), () => { const r = foodReserve(); return r.deficitScore < score0 || (!farm0 && !!memory.farm) || (!pen0 && !!memory.animalPen) })
          if (okFood) continue
          globalThis.__foodCoreCooldownUntil = Date.now() + 180000
          log('[食物核心冷卻] 本輪無進展,3分鐘後再試;期間只做不遠征任務')
        }
      }
      // 多餘物資先存箱、門檻達標先挖鐵冶煉盾
      if (_gsLet('storage') && needsStorage() && chestFeasible() && bot.health >= 12 && Date.now() - (globalThis.__lastChestStoreAt || 0) > 120000) {
        globalThis.__lastChestStoreAt = Date.now()
        log('[儲物優先] 多餘物資', storageExcess(), '先存箱再推進主線', posStr())
        await runSkill('chestStore', () => chestDepositWithdraw(), () => true)
        continue
      }
      if (_gsLet('iron') && !ironGearDone() && ironReady() && foodExpeditionOk('mine') && Date.now() - (globalThis.__lastIronAt || 0) > 180000) { // FOOD_CORE_V1挖鐵前食物檢查
        globalThis.__lastIronAt = Date.now()
        if (count('iron_ingot') >= 1) { log('[鐵器優先] 鐵錠先做盾'); await runSkill('craftIronGear', () => ensureBasics(), () => has('shield') || has('iron_pickaxe')); continue }
        if (count('raw_iron') >= 1 && has('furnace')) { log('[鐵器優先] 冶煉生鐵', count('raw_iron')); await runSkill('smeltIron', () => smeltGeneric('raw_iron', 'iron_ingot', 8), () => count('iron_ingot') > 0); continue }
        log('[鐵器優先] 門檻達標挖鐵 hp=', bot.health.toFixed(1), 'food=', bot.food, '火把=', count('torch'), posStr())
        const ironB0 = count('raw_iron')
        await runSkill('mineIron', () => mineOre(['iron_ore','deepslate_iron_ore'], 'raw_iron', ironB0 + 6), () => count('raw_iron') > ironB0)
        continue
      }
      if (_gsLet('coal') && !ironGearDone() && has('stone_pickaxe') && has('stone_sword') && bot.health >= 12 && count('torch') < 4 && Date.now() - (globalThis.__lastCoalAt || 0) > 180000) {
        globalThis.__lastCoalAt = Date.now(); log('[挖鐵前置] 無火把先挖煤做火把,不去蓋家空轉')
        const coalB0 = count('coal'); await runSkill('mineCoal', () => mineOre(['coal_ore','deepslate_coal_ore'], 'coal', coalB0 + 4), () => count('coal') > coalB0)
        if (count('coal') > coalB0) await ensureBasics() // 合火把到16
        continue
      }
      // BED_HOME_V1:身上有床物品/同色羊毛可合成床且未安放,先權衡回基地安放設重生(不拖到夜間身旁亂放)
      if (!memory.bed && (inv().some(i => i.name.endsWith('_bed')) || bedHomeInfo().action === 'craft_then_place')) {
        const _bhMain = bedHomeInfo()
        log('[床安放判斷] mainLoop', _bhMain.action, _bhMain.score, _bhMain.reason)
        if (_bhMain.action !== 'defer') {
          const _bedOk = await runSkill('getWoolBed', () => ensureBedHome('mainLoop'), () => !!memory.bed)
          if (_bedOk || memory.bed) continue
          log('[床安放] 本輪未安放,fallthrough其他任務不空轉')
        }
      }
      // 開局基礎課程：石工具齊後先蓋封閉小屋（門床工作台熔爐箱子火把），再推進床/食物/鐵器
      if (_gsLet('base') && !(memory.starterBase && memory.starterBase.done) && bot.health >= 12 && humanOpeningDecision().buildOk) { // REGULAR_PLAYTHROUGH_V2:白天安全才施工,連敗先診斷補料不放棄基地
        const sbOk = await runSkill('starterBase', () => starterBase(), () => true)
        if (sbOk) continue
        log('[開局基地] 本輪未推進,fallthrough床/食物里程碑避免卡死')
      }
      // NIGHT_RISK_V1:黃昏光照安全續作;到回庇護預留/刷怪黑暗才封洞,不太早躲也不太晚暴露
      if (nightRisk().mustShelter && (nightRisk().surfaceSpawn || nightRisk().leadWindow || nightRisk().deepDark)) { // audit0325死亡#57:白天hostileClose-only不封洞,交戰鬥反射
        const _r = nightRisk()
        if (!isEnclosedNow()) { log('[刷怪風險封洞] tod=', tod, 'level=', _r.level, '距刷怪秒=', _r.secondsToSpawn, '預留秒=', _r.leadSeconds, 'sky/block/internal=', _r.skyLight + '/' + _r.blockLight + '/' + _r.internalLight); await runSurvival('digIn', () => digInNow('刷怪風險/預留已到')) } // INTENT_V1/B2
        else { sheltered = true; setGoal('封閉庇護等待天亮') }
        await sleep(3000); continue
      }
      // BED_HOME_V1:床機會型權衡——村莊床/順路羊評分贏過食物基地才做,不遠征找羊;無床不阻塞食物/基地/鐵
      const woolNow = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      if (!memory.bed && !inv().some(i => i.name.endsWith('_bed'))) { // BED_HOME_V1:有床物品但權衡延後時不困在此迴圈,fallthrough主線
        const _bhOpp = bedHomeInfo()
        if (['village_bed', 'sheep_opportunistic'].includes(_bhOpp.action) && !huntCooling('sheep')) {
          log('[床安放判斷] opportunistic', _bhOpp.action, _bhOpp.score, _bhOpp.reason)
          const _oppOk = await runSkill('getWoolBed', () => ensureBedHome('opportunistic'), () => !!memory.bed || inv().some(i => i.name.endsWith('_bed')))
          if (_oppOk || memory.bed) continue
        } else if (!inv().some(i => i.name.endsWith('_bed'))) {
          log('[床安放判斷] 無順手床機會,先食物/基地不找羊', _bhOpp.action, _bhOpp.score, _bhOpp.reason)
        }
        if (countAny(FOODS) < 5 && !huntCooling(null)) {
          const beforeFood = countAny(FOODS)
          const hunted = await runSkill('huntFood', () => hunt(), () => countAny(FOODS) > beforeFood)
          if (hunted) continue
        }
        if (huntCooling('sheep') || huntCooling(null)) log('[狩獵冷卻] 無動物冷卻中不重呼hunt,改換區/基地推進', posStr())
        // EXPLORE_DEPRIORITIZE_V1:無床不探索漂移,先小庇護/基地與食物(找羊換區由collectFood定向處理)
        if (!(memory.starterBase && memory.starterBase.done)) { await runSkill('starterBase', () => starterBase(), () => true); continue }
        await runSkill('collectFood', () => collectFood(), () => foodReserve().carryCooked >= 4)
        continue      }
      if (!foodReserve().secure) { // FOOD_CORE_V1:冷卻中也不挖礦遠征,先烹飪/存箱/探索找食物源
        if (countAny(RAW_FOOD_ITEMS) && has('furnace') && chooseFuel(1)[0]) {
          const cookedBefore = countAny(COOKED_FOODS)
          const cooked = await runSkill('cookFood', () => cookFood(), () => countAny(COOKED_FOODS) > cookedBefore)
          if (cooked) continue
        }
        if (!foodExpeditionOk('mine')) { await runSkill('collectFood', () => collectFood(), () => foodReserve().carryCooked >= 4); continue } // EXPLORE_DEPRIORITIZE_V1
      }
      // 里程碑4：鐵器。食物夠了才下礦找鐵，煤炭先行當燃料與火把
      if (!has('iron_pickaxe') || !has('iron_sword') || !has('shield')) {
        if (count('iron_ingot') >= 1 && (!has('iron_pickaxe') || !has('iron_sword') || !has('shield'))) {
          log('[鐵器突破] 已有鐵錠先合成,不等湊滿6')
          await runSkill('craftIronGear', () => ensureBasics(), () => has('iron_pickaxe') || has('iron_sword') || has('shield'))
          if (has('iron_pickaxe') || has('iron_sword') || has('shield')) continue
        }
        if (count('raw_iron') >= 3 && count('iron_ingot') < 3 && has('furnace')) {
          log('[鐵器突破] 生鐵>=3先冶煉做鐵鎬,不繼續冒險挖滿6')
          await runSkill('smeltIron', () => smeltGeneric('raw_iron', 'iron_ingot', 8), () => count('iron_ingot') >= 3)
          continue
        }
        if (count('raw_iron') + count('iron_ingot') < 6 && !(count('raw_iron') + count('iron_ingot') >= 5 && (taskFailures.staircaseMine || 0) >= 1)) {
          await runSkill('staircaseMine', () => staircaseMine(), () => count('raw_iron') + count('iron_ingot') >= 6)
          continue
        }
        if (count('raw_iron') + count('iron_ingot') >= 5 && count('raw_iron') + count('iron_ingot') < 6) log('[佇列備案] 挖鐵未滿6，先冶煉5生鐵做鐵鎬+鐵劍，盾牌下一輪')
        if (!has('furnace')) {
          if (countAny(PLANKS) < 4 && countAny(LOGS) < 1) await runSkill('gatherWood', () => gatherLogs(4), () => countAny(LOGS) >= 1)
          await runSkill('craftChain', () => ensureBasics(), () => has('furnace'))
          if (!has('furnace')) continue
        }
        if (count('coal') + count('charcoal') < 2 && countAny(LOGS) > 0 && has('furnace')) {
          const logName = LOGS.find(n => has(n))
          if (logName) await runSkill('smeltIron', () => smeltGeneric(logName, 'charcoal', 4), () => count('charcoal') >= 1)
        }
        if (count('iron_ingot') < 6 && has('raw_iron')) {
          await runSkill('smeltIron', () => smeltGeneric('raw_iron', 'iron_ingot', 8), () => count('iron_ingot') >= 3)
          continue
        }
        if (countAny(PLANKS) < 8 && countAny(LOGS) > 0) await ensureBasics()
        await runSkill('craftIronGear', () => ensureBasics(), () => has('iron_pickaxe') && has('iron_sword') && has('shield'))
        continue
      }
      // 里程碑5/6：食物達標後農場/動物圈維持,樹屋不搶食物
      if (!foodReserve().secure) { await runSkill('collectFood', () => collectFood(), () => foodReserve().secure); continue } // NO_THRESHOLD
      if (!memory.farm) {
        const okFarm = await runSkill('farmStart', () => farmStart(), () => !!memory.farm)
        if (okFarm) continue
      }
      if (!memory.animalPen) {
        const okPen = await runSkill('animalPen', () => animalPen(), () => !!memory.animalPen)
        if (okPen) continue
      }
      if (!memory.treehouse) {
        const okTree = await runSkill('treehouse', () => treehouseStart(), () => !!memory.treehouse)
        if (okTree) continue
      }
      if (countAny(LOGS) < 6) {
        await runSkill('gatherWood', () => gatherLogs(8), () => countAny(LOGS) >= 4)
        continue
      }
      // EXPLORE_DEPRIORITIZE_V1:預設目標生活圈維護,探索僅閘門通過的最低優先填充
      if (exploreGate('filler', 'mainLoop').ok) await runSkill('explore', () => explore(24, null, 'filler'))
      else if (!foodReserve().secure) await runSkill('collectFood', () => collectFood(), () => foodReserve().secure)
      else if (needsStorage()) await runSkill('chestStore', () => chestDepositWithdraw(), () => true)
      else await productiveWait(15000, '生活圈維護等待')
      if (bot.food < 18 && countAny(FOODS) < 3) await runSkill('huntFood', () => hunt(), () => countAny(FOODS) > 0)
    } catch (e) {
      log('[主迴圈錯誤]', e.message)
      bot.pathfinder.setGoal(null)
      refreshQueue('錯誤後備案')
      await new Promise(r => setTimeout(r, 500))
    }
    await new Promise(r => setTimeout(r, 50)) // 佇列已預排，任務間只留 50ms 反射檢查（原 800ms）
  }
}

async function startViewerOnce () {
  if (globalThis.__museViewerStarted) return
  const port = Number(process.env.VIEWER_PORT || 3007); const host = process.env.VIEWER_HOST || '127.0.0.1'
  const net = require('net')
  for (let i = 0; i < 30; i++) {
    const free = await new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(port, host, () => s.close(() => res(true))) })
    if (free) break
    if (i === 0) log('[viewer] port', port, '被占用,等待釋放不崩潰重啟')
    await sleep(2000)
  }
  globalThis.__museViewerStarted = true
  try { viewer(bot, { port, firstPerson: true, viewDistance: 5 }) } catch (e) { globalThis.__museViewerStarted = false; log('[viewer] 啟動失敗', e.message) }
}
function onSpawnInit () {
  globalThis.__startupDangerUntil = Date.now() + 20000 // 重啟後20s危險先封洞
  startViewerOnce().catch(e => log('[viewer] 啟動錯誤', e.message))
  const movements = new Movements(bot)
  movements.canDig = false // 禁止 pathfinder 挖穿庇護所/地形；脫困用 escapeIfEnclosed 手動挖
  movements.allowSprinting = false // 走路為主，省飢餓；逃跑才疾跑
  movements.allowParkour = false // 避免跳崖摔傷
  movements.maxDropDown = 2
  movements.scafoldingBlocks = []
  try { movements.liquidCost = 12 } catch {} // WATER_DEF_V1:pathfinder預設把水當可走路徑,goto常把bot帶進水再卡岸;提高液體成本優先陸路
  try { movements.infiniteLiquidDropdownDistance = false } catch {}
  bot.pathfinder.setMovements(movements)
  bot.pathfinder.tickTimeout = 5 // NO_BLOCK_V2: A* sync budget per tick
  bot.pathfinder.thinkTimeout = 1200 // 原5000,無路更快放棄換招
  bot.pathfinder.searchRadius = 64 // 原無限,長途回基地仍涵蓋
  started = true
  log('已進入世界，直播畫面在 port', process.env.VIEWER_PORT || 3007, '第一人稱')
  stateLog('spawn')
  setInterval(() => stateLog('定期'), 30000)
  writeStateSnapshot(); setInterval(writeStateSnapshot, EMBEDDED ? 5000 : 3000) // 觀察新鮮度 10s->3s（Kradle 事件觀察對齊）
  recordEvent('spawn', { pos: posStr() })
  setInterval(() => {
    const night = typeof isNight === 'function' ? isNight() : false
    if (night && !writeStateSnapshot._wasNight) recordEvent('nightfall', { goal: currentGoal }, true)
    if (!night && writeStateSnapshot._wasNight) recordEvent('dawn', { goal: currentGoal, hp: bot.health, food: bot.food }, true)
    writeStateSnapshot._wasNight = night
    if (Date.now() - lastGoalChangeAt > 10 * 60 * 1000 && Date.now() - idleEventAt > 15 * 60 * 1000) {
      idleEventAt = Date.now(); recordEvent('idle', { goal: currentGoal, idleMin: Math.round((Date.now() - lastGoalChangeAt) / 60000) }, true)
    }
  }, 1000) // 架構優化3:日夜/idle偵測30s->1s,事件即時觸發佇列重排
  ;(async () => {
    for (let i = 0; i < 30; i++) {
      const below = bot.blockAt(bot.entity.position.offset(0, -1, 0))
      if (below && below.name !== 'air') break
      await sleep(500)
    }
    log('[區塊載入完成]', posStr())
    mainLoop()
  })()
}
if (EMBEDDED && bot.entity) setTimeout(onSpawnInit, 100); else bot.once('spawn', onSpawnInit)

bot.on('death', () => {
  const _isStrategy = !!(memory.strategyDeath && memory.strategyDeath.pending && Date.now() - (memory.strategyDeath.lastAtMs || 0) < 5 * 60 * 1000)
  memory.metrics.deaths++; if (_isStrategy) { memory.metrics.strategyDeaths = (memory.metrics.strategyDeaths || 0) + 1; memory.strategyDeath.pending = false; memory.strategyDeath.retrievePending = !!memory.strategyDeath.deposited; recordEvent('strategy_death', { goal: '策略死亡重置(存箱完成換滿血)', pos: posStr() }, true); log('[strategy_death] 策略死亡完成,與意外死亡分開統計 strategyDeaths=', memory.metrics.strategyDeaths, '總死亡=', memory.metrics.deaths) } writeDeathsFloor(); recordEvent('death', { goal: currentGoal, pos: posStr() }, true)
  globalThis.__deathAt = Date.now(); _skillBreaker.reset()
  onStateChange('death', _isStrategy ? '策略死亡' : '意外死亡', { deferQueue: true, goal: '死亡重生中,依新狀態重新規劃', force: true }) // STATE_CHANGE_RESET_V1:清佇列/承諾/planner,goal立即切換
  log('[死亡檢討] 位置', posStr(), '目標', currentGoal, '背包', invStr(), '同樣死法不准第二次')
  try { if (bot.entity) aw().recordDeath(_awPos(), String(currentGoal || '')) } catch {} // AWARENESS_V1: death spot becomes a 24h hazard for direction choice
  memory.lessons = memory.lessons || []
  memory.lastDeath = { at: new Date().toISOString(), pos: bot.entity ? { x: +bot.entity.position.x.toFixed(1), y: +bot.entity.position.y.toFixed(1), z: +bot.entity.position.z.toFixed(1) } : null, goal: currentGoal, inv: invStr(), items: inv().map(i=>({name:i.name,count:i.count})), recoverBy: new Date(Date.now() + 5 * 60 * 1000).toISOString() } // 新手攻略:掉落物約5分鐘消失,先拿恢復包且安全才撿屍
  memory.lessons.push({ at: new Date().toISOString(), pos: posStr(), goal: currentGoal, inv: invStr() })
  memory.lessons = memory.lessons.slice(-20); saveMemory()
  sheltered = false; memory.nightsHp15 = 0
  // 審計2155:死亡全掉裝後 recovery 任務(gatherWood/craftChain)被舊熔斷擋住整份計畫瞬間失敗;死亡重置失敗計數與熔斷
  for (const k of Object.keys(taskFailures)) delete taskFailures[k]
  memory.failureBreaker = {}; log('[死亡重置] 任務失敗計數與熔斷已清,重生後可立即 recovery')
  saveMemory(); setTimeout(() => { try { bot.respawn() } catch {} }, 1500)
})
bot.on('respawn', () => { memory.lastRespawnAtMs = Date.now(); if (!(memory.strategyDeath&&memory.strategyDeath.retrievePending)) memory.respawnRetrievePending = true; learnRespawnPosition(); saveMemory(); if (bot.vehicle) { log('[下船] 重生清除殘留 vehicle 狀態(伺服器死亡已下船)', bot.vehicle.name || ''); bot.vehicle = null } const _dim = bot.game ? bot.game.dimension : null; const _dimChanged = globalThis.__lastDimension && _dim && _dim !== globalThis.__lastDimension; globalThis.__lastDimension = _dim; onStateChange(_dimChanged ? 'dimension' : 'respawn', _dimChanged ? '維度變化→' + _dim : '重生 hp=' + bot.health + ' food=' + bot.food + ' 背包=' + invStr(), { force: true }); stateLog('respawn') }) // STATE_CHANGE_RESET_V1:重生/維度變化立即依新狀態重排小目標 // 審計0725:死亡#22重生後vehicle殘留true,escapeWater假成功/挖洞前假下船
let lastHostileEventAt = 0
bot.on('entitySpawn', e => { // 敵對出現即時事件,不等主迴圈下輪 fleeOrFight 輪詢
  if (!started || !e || !HOSTILES.includes(e.name) || !e.position || !bot.entity) return
  const d = bot.entity.position.distanceTo(e.position)
  if (d < 16 && Date.now() - lastHostileEventAt > 5000) { lastHostileEventAt = Date.now(); recordEvent('hostile_near', { name: e.name, dist: +d.toFixed(1), goal: currentGoal }, d < 8) }
})
bot.on('health', () => {
  try { aw().onHealth(bot.health) } catch {} // AWARENESS_V1 hp trend for threat time budget
  if (lastHpSeen !== null && bot.health < lastHpSeen - 0.5) globalThis.__lastDamageAt = Date.now() // audit0625死亡#61:受傷時間供封閉庇護判定,被射中=有射線缺口,不看canSeeEntity
  if (lastHpSeen !== null && bot.health < lastHpSeen - 2) recordEvent('damage', { hp: bot.health, from: lastHpSeen, goal: currentGoal }, bot.health <= 10)
  if (bot.health <= 6 && Date.now() - (globalThis.__lastLowHpLogAt || 0) > 10000) { globalThis.__lastLowHpLogAt = Date.now(); log('[低血量]', bot.health, 'food=', bot.food, posStr()); recordEvent('low_hp', { hp: bot.health, food: bot.food }, true) } // 審計2155:health 事件每回血 tick 刷 log/事件,節流10s
  lastHpSeen = bot.health
})
bot.on('chat', (user, msg) => {
  log(`[chat] ${user}: ${msg}`)
  if (msg.trim() === '!status') bot.chat(`Muse 在 ${posStr()} 血量${bot.health} 飽食${bot.food} 目標:${currentGoal} 背包:${invStr()}`)
})
// 連線 watchdog：physicsTick 心跳，長時間無 tick 視為假連線，退出交 systemd 重連
let lastPhysicsAt = Date.now()
let watchdogArmed = false
bot.on('physicsTick', () => { lastPhysicsAt = Date.now() })
if (EMBEDDED && bot.entity) { watchdogArmed = true; lastPhysicsAt = Date.now() } else bot.once('spawn', () => { watchdogArmed = true; lastPhysicsAt = Date.now() })
let vehicleSince = 0
setInterval(() => {
  if (!watchdogArmed) return
  if (bot.vehicle && clearPhantomVehicle('watchdog')) vehicleSince = 0 // audit0825:幽靈vehicle不清會每45s下船彈回墜落
  if (bot.vehicle) { // 審計0655 P0:乘船時 physicsTick 本來就停發,不得誤判假連線重啟(x21次/10分鐘)
    if (!vehicleSince) vehicleSince = Date.now()
    lastPhysicsAt = Date.now()
    if (Date.now() - vehicleSince > 45000) { log('[watchdog] 乘船逾45s強制下船防凍結', posStr()); vehicleSince = Date.now(); (inSingleSlot() ? dismountIfRiding('watchdog乘船逾時') : globalThis.__museEnqueue('watchdog-dismount', () => dismountIfRiding('watchdog乘船逾時'))).catch(() => {}) } // INTENT_V1
    return
  }
  vehicleSince = 0
  const staleMs = Date.now() - lastPhysicsAt
  memory.metrics.lastPhysicsStaleMs = staleMs
  if (staleMs > 25000) {
    memory.metrics.watchdogRestarts = (memory.metrics.watchdogRestarts || 0) + 1
    saveMemory(); recordEvent('watchdog_restart', { staleMs }, true)
    log('[watchdog] 無 physics tick', staleMs, 'ms，假連線退出交 systemd 重連')
    process.exit(1)
  }
}, 5000)
// STATE_CHANGE_RESET_V1 watcher:傳送(座標跳變)/維度漂移/裝備全失(活著背包被清空)立即重排
{ let _scPos = null; let _scGear = 0; let _scItems = 0
  setInterval(() => {
    try {
      if (!started || !bot.entity || bot.health <= 0) { _scPos = null; return }
      const p = bot.entity.position
      const dim = bot.game ? bot.game.dimension : null
      if (globalThis.__lastDimension && dim && dim !== globalThis.__lastDimension) { globalThis.__lastDimension = dim; onStateChange('dimension', '維度變化→' + dim); _scPos = p.clone(); return }
      globalThis.__lastDimension = dim
      if (_scPos && !bot.vehicle && p.distanceTo(_scPos) > 64) { log('[狀態變化] 座標跳變', Math.round(p.distanceTo(_scPos)), '格,判定傳送'); onStateChange('teleport', '座標跳變' + Math.round(p.distanceTo(_scPos)) + '格'); _scPos = p.clone(); return }
      _scPos = p.clone()
      const gear = inv().filter(i => /_(pickaxe|sword|axe)$/.test(i.name) || i.name === 'shield').length
      const items = inv().reduce((a, i) => a + i.count, 0)
      if (_scGear >= 2 && gear === 0 && _scItems >= 10 && items <= 2 && Date.now() - (globalThis.__deathAt || 0) > 10000) { onStateChange('gear_lost', '裝備全失 gear ' + _scGear + '→0 items ' + _scItems + '→' + items) }
      _scGear = gear; _scItems = items
    } catch {}
  }, 1000) }
bot.on('kicked', r => { recordEvent('kicked', { reason: String(r).slice(0, 120) }, true); log('被踢出：', r) })
bot.on('error', e => log('錯誤：', e.message))
bot.on('end', () => { log('連線結束，交給 systemd 重啟'); process.exit(1) })

// MINDCRAFT_EMBEDDED_V1 executor: Mindcraft commands/modes dispatch here.
// Reflex skills bypass the queue (runtime interrupt flags stop the current
// skill's sleep); normal skills wait for the autopilot task boundary and
// hold __externalTaskPending so mainLoop yields the single execution slot.
const REFLEX_SKILLS = new Set(['fleeOrFight', 'escapeWater', 'eat', 'nightShelter', 'sealShelter', 'sleep', 'unstuck'])
// NATIVE_DISPATCH_V1: ActionManager is the single dispatch authority
// (modes/commands/plan/adopted/autopilot enqueue there). Executor here
// only runs the skill; no private promise chain, no autopilot waiting.
async function dispatchSurvival (id, args = {}) {
  const n = args && typeof args === 'object' ? (args.count ?? args.n) : args
  if (id === 'fleeOrFight') return runSkill('fleeOrFight', () => fleeOrFight(), () => true)
  const fn = PLAN_TASKS[id]
  if (!fn) return false
  if (['nightShelter','sealShelter','sleep'].includes(id)) { const tod = bot.time?.timeOfDay ?? 0; if (tod > 500 && tod < 11500) { log('[Mindcraft] 白天略過夜間技能', id, 'tod=', tod); return true } }
  log('[Mindcraft] native dispatch', id, 'count=', n ?? 'default')
  if (id === 'nightShelter') return runSkill('nightShelter', async () => { await shelterForNight({ explicit: true }); return sheltered || isEnclosedNow() }, () => sheltered || isEnclosedNow()) // NIGHT_TRADEOFF_V1 explicit Mindcraft choice
  return fn(Number(n) || undefined)
}
async function dispatchCoder (code, timeoutMs) {
  log('[Mindcraft] newAction sandbox dispatch bytes=', Buffer.byteLength(String(code || '')))
  const r = await runCoderCode(code, timeoutMs)
  recordEvent(r.ok ? 'task_complete' : 'task_failed', { task: 'newAction', error: r.error || null }, !r.ok)
  return r
}
module.exports = { bot, PLAN_TASKS, SKILLS, dispatchSurvival, dispatchCoder, runCoderCode, embedded: EMBEDDED, singleDriver: SINGLE_DRIVER, framework: EMBEDDED ? 'mindcraft' : 'standalone', currentSkill: () => currentSkill }
