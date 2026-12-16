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
function singleDriverBlock (what) { if (inSingleSlot()) return false; if (Date.now() - _sdBlockLogAt > 10000) { _sdBlockLogAt = Date.now(); console.log(new Date().toISOString(), '[single-driver] Blocked direct call outside slot', what, 'Switch to __museEnqueue') } return true }
const bot = EMBEDDED ? globalThis.__museBot : mineflayer.createBot({
  host: process.env.MC_HOST || '127.0.0.1', port: Number(process.env.MC_PORT || 25565), username: process.env.MC_USERNAME || process.env.BOT_NAME || 'muse', version: process.env.MC_VERSION || '1.21.4', auth: process.env.MC_AUTH || 'offline'
})
if (!bot.pathfinder) bot.loadPlugin(pathfinder)
// FAST_FIND_V1: bot.findBlocks built a Block per cell (~4096/section); snapshot 11-type scan cost ~300ms sync at shorelines.
// Same octahedron/palette/stop rule on raw state ids; function matchers fall back to the original. See runtime/fast-find-blocks.js.
try { require('./runtime/fast-find-blocks').installFastFindBlocks(bot) } catch (e) { console.log('[fastFindBlocks] Installation failed', e.message) }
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
]) { try { if (!present()) load() } catch (e) { console.log('[skill pack load failed]', name, e.message) } }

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
    try { if (currentSkill && Date.now() - (globalThis.__nightDeferCheckAt || 0) > 2000) { globalThis.__nightDeferCheckAt = Date.now(); globalThis.__nightDeferHit = typeof nightFieldDeferNow === 'function' && nightFieldDeferNow(currentSkill) } if (currentSkill && globalThis.__nightDeferHit) { globalThis.__nightDeferHit = false; globalThis.__policyCancel = true; throw new Error('NIGHT_SHELTER_INTERRUPT') } } catch (e) { if (e.message === 'NIGHT_SHELTER_INTERRUPT') throw e } // AUDIT0055:任務跨入刷怪窗且agent選shelter,中斷回主迴圈封洞,不夜間遊蕩到死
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
const NPC_ENTITIES = ['villager', 'wandering_trader', 'trader_llama', 'iron_golem', 'snow_golem', 'allay'] // ENTITY_PERCEPTION_V1: NPCs are sensed like animals/hostiles, not invisible
let currentGoal = 'Starting'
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
function commitDelta (before, after) { const parts = []; let gained = 0; for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) { const d = (after[k] || 0) - (before[k] || 0); if (d > 0) { gained += d; parts.push(k + '+' + d) } else if (d < 0) parts.push(k + d) } return { text: parts.slice(0, 6).join(' ') || 'no increment', gained } }
// GOAL_HYSTERESIS_V2 (2026-12-16 user: why does the goal suddenly change?)
// Causes found in live log: (a) nested sub-skills overwrote taskCommit, so
// collectFood -> hunt/cook/chestStore each replaced the headline; (b) a
// policy-deferred task became pending, interim filler tasks then replaced
// the headline every few seconds, then pending resumed; (c) the same task
// got a different label from queue/SKILLS/pending each time; (d) night
// tradeoff sleep had no inertia, flipping sleep<->shelter in the queue;
// (e) autopilot direct dispatch bypassed cooling, re-dispatching deferred
// tasks. Fixes: canonical labels, nested commits keep the outer headline,
// a soon-due pending task is the incumbent headline during interim work,
// sleep inertia, queue-head hold, and a cooling guard in runSkillInner.
// Switching still happens immediately on completion, urgent reflex, death/
// state change, or when the incumbent is long-deferred -- hysteresis is a
// switching cost, not a lock.
const GOAL_LABELS = { collectFood: 'Collect food', huntFood: 'Hunt for food', cookFood: 'Cook food', chestStore: 'Store / restock supplies', organizeInventory: 'Organize backpack', discardJunk: 'Discard junk', gatherWood: 'Gather wood', craftChain: 'Craft tools and basics', mineStone: 'Mine stone', mineIron: 'Mine iron', mineCoal: 'Mine coal', staircaseMine: 'Mine underground for iron/coal', smeltIron: 'Smelt iron', craftIronGear: 'Craft iron gear', nightShelter: 'Shelter for the night', sleep: 'Sleep in bed', eat: 'Eat', fleeOrFight: 'Avoid / fight hostile', escapeWater: 'Escape water to shore', unstuck: 'Escape back to surface', escapeEnclosed: 'Exit enclosed space', sealShelter: 'Seal shelter', starterBase: 'Build starter base', getWoolBed: 'Make bed / set respawn', farmStart: 'Start farm', farmCycle: 'Farm harvest and replant', animalPen: 'Build animal pen', breedAnimals: 'Breed livestock', explore: 'Explore for resources', collectSeeds: 'Collect seeds', collectDrops: 'Pick up drops', respawnChest: 'Respawn supply chest', returnBase: 'Return to base', craftTorches: 'Craft torches', placeTorch: 'Place torches', scanVillage: 'Scan village', treehouse: 'Build treehouse' }
function commitLabel (id) { return GOAL_LABELS[id] || (SKILLS[id] && SKILLS[id].provides) || id }
function pendingCommits () { if (!Array.isArray(memory.taskCommitQueue)) memory.taskCommitQueue = memory.taskCommit && memory.taskCommit.pending ? [memory.taskCommit] : []; return memory.taskCommitQueue } // TASK_COMMIT_V11
function firstPendingCommit () { return pendingCommits()[0] || null }
function pendingReady (x) { // RAW_EAT_V1:缺前置的待恢復不立即重跑(無燃料cookFood每2s迴圈66次),前置補齊才恢復
  try { if (x.id === 'cookFood') return countAny(RAW_FOOD_ITEMS) > 0 && !!chooseFuel(1)[0] } catch {}
  return true
}
function duePendingCommit () { const now = Date.now(); return pendingCommits().find(x => now >= (x.resumeAfter || 0) && pendingReady(x) && !(((typeof memory !== 'undefined' && memory.failureBreaker) || {})[x.id]?.cooldownUntil > now)) || null } // AUDIT0955: breaker-cooling pending is not due (collectFood resume spam while ActionManager circuit open) // SURVIVAL_B_V1:head冷卻不得擋住後面已到期任務(collectFood被getWoolBed 90s冷卻擋)
function huntCooling (prefer = null) { const e = (globalThis.__huntNoAnimalMap || {})[prefer || 'any']; return !!(e && e.until > Date.now() && bot.entity && Math.hypot(bot.entity.position.x - e.x, bot.entity.position.z - e.z) < 32) } // SURVIVAL_B_V1
function pushPendingCommit (c) { const q = pendingCommits().filter(x => x.id !== c.id); q.push(c); memory.taskCommitQueue = q.slice(-4); memory.taskCommit = q[0] || null }
function clearPendingCommit (id) { memory.taskCommitQueue = pendingCommits().filter(x => x.id !== id); memory.taskCommit = memory.taskCommitQueue[0] || null }
function taskCommitState () { const pend = firstPendingCommit(); const cur = taskCommit ? { ...taskCommit, elapsedSecs: Math.round((Date.now() - taskCommit.startedAt) / 1000), minRemainSecs: Math.max(0, Math.round((taskCommit.minUntil - Date.now()) / 1000)), subtask: currentGoal } : null; return { current: cur, pendingResume: pend, pendingQueue: pendingCommits(), maxAttempts: COMMIT_MAX_ATTEMPTS } }
// GOAL_DISPLAY_HYSTERESIS_V1 + GOAL_HYSTERESIS_V2: committed subgoal is the
// stable Current headline; substeps/nested skills are only the Sub-goal.
function goalDisplayDecision (o) {
  const cur = (o && o.currentGoal) || 'Exploring'
  if (o && o.urgent && o.commitLabel) return { headline: o.commitLabel, subGoal: cur !== o.commitLabel ? cur : '' }
  if (o && o.nested && o.parentLabel) return { headline: o.parentLabel, subGoal: cur !== o.parentLabel ? cur : (o.commitLabel || '') }
  const pendSoon = o && o.pendingLabel && o.pendingResumeInMs != null && o.pendingResumeInMs <= 120000
  if (o && o.commitLabel) {
    if (pendSoon && o.pendingId !== o.commitId) return { headline: o.pendingLabel, subGoal: cur !== o.pendingLabel ? cur : (o.commitLabel || '') }
    return { headline: o.commitLabel, subGoal: cur !== o.commitLabel ? cur : '' }
  }
  if (o && o.pendingLabel) {
    if (o.pendingResumeInMs != null && o.pendingResumeInMs > 120000) return { headline: cur, subGoal: 'Pending: ' + o.pendingLabel }
    return { headline: o.pendingLabel, subGoal: 'Pending recovery' }
  }
  return { headline: cur, subGoal: '' }
}
const GOAL_URGENT_IDS = new Set(['fleeOrFight', 'escapeWater', 'sealShelter'])
function goalDisplay () {
  const pend = firstPendingCommit()
  const d = goalDisplayDecision({ commitLabel: taskCommit && commitLabel(taskCommit.id), commitId: taskCommit && taskCommit.id,
    nested: !!(taskCommit && taskCommit.nested), parentLabel: taskCommit && taskCommit.parentLabel,
    urgent: !!(taskCommit && GOAL_URGENT_IDS.has(taskCommit.id)),
    pendingLabel: pend && commitLabel(pend.id), pendingId: pend && pend.id,
    pendingResumeInMs: pend ? Math.max(0, (pend.resumeAfter || 0) - Date.now()) : null, currentGoal })
  if (globalThis.__goalHeadline !== d.headline) {
    if (globalThis.__goalHeadline) log('[goal hysteresis] GOAL_HYSTERESIS_V2 headline', globalThis.__goalHeadline, '->', d.headline, 'commit=', taskCommit ? taskCommit.id : 'none', 'pending=', pend ? pend.id : 'none', 'sub=', d.subGoal || '-')
    globalThis.__goalHeadline = d.headline; globalThis.__goalHeadlineAt = Date.now()
  }
  return d
}
// Queue-head hold: planQueue is re-scored every 1.5s from live state, so a
// one-item score wobble (fragmentation, night tradeoff) used to flip the
// next-up goal back and forth. Keep the incumbent head while it is still
// in the queue, not cooling, and younger than the dwell; urgent survival
// heads and a vanished/cooling incumbent switch immediately.
function goalQueueHysteresisDecision (prevHeadId, queue, opts = {}) {
  const q = queue || []
  if (!prevHeadId || q.length < 2 || q[0].id === prevHeadId) return { ordered: q, held: false }
  const urgent = new Set(['nightShelter', 'sleep', 'eat', 'returnBase', 'escapeWater', 'fleeOrFight', 'sealShelter'])
  if (urgent.has(q[0].id)) return { ordered: q, held: false }
  const idx = q.findIndex(t => t.id === prevHeadId)
  if (idx < 0) return { ordered: q, held: false }
  if ((opts.coolingIds || []).includes(prevHeadId)) return { ordered: q, held: false }
  const ageMs = (opts.now || Date.now()) - (opts.headSince || 0)
  if (opts.headSince && ageMs > 90000) return { ordered: q, held: false }
  return { ordered: [q[idx], ...q.filter((_, i) => i !== idx)], held: true }
}
function displayGoalText () { return goalDisplay().headline }
function commitGoalSuffix () { const d = goalDisplay(); return d.subGoal ? '｜小目標:' + d.subGoal : '' }

// ===== SOURCE_PORT_V1 成熟agent源碼模式移植（無外部LLM API）=====
// Voyager有限重試+獨立增量驗證 / Mindcraft單一執行槽+反射checkpoint /
// GITM+JARVIS結構化經驗記憶 / DEPS失敗分類後重規劃 / Plan4MC佇列邊界重驗。
function classifyTaskFailure (name, reason, policyCancelled, interrupted) {
  const r = String(reason || '')
  if (policyCancelled) return 'policy_deferred'
  if (interrupted || /INTERRUPT|death interrupt|reflex|adopted.*interrupt|死亡中斷|反射|採納插隊/i.test(r)) return 'unsafe_context'
  if (/prerequisite|missing|no pickaxe|no tool|insufficient materials|missing ingredient|no raw food|no fuel|no animals|none nearby|no sheep|no trees|no stone|前置|缺料|無鎬|無工具|材料不足|無生食|無燃料|無動物|附近無|無羊|無樹|無石/i.test(r)) return 'missing_precondition'
  if (/No path|unreachable|insufficient movement|target unreachable|distance|blacklist|relocat|不可達|移動不足|目標不可達|距離|黑名單|換區/i.test(r)) return 'transient_path_or_target_moved'
  if (/timeout|timed out|no progress|below completion increment|instant completion but no state change|逾時|無進展|未達完成增量|瞬間完成但無狀態變化/i.test(r)) return 'no_progress_timeout'
  if (/capability|unsupported|unknown task|unknown_task|sandbox skill failed|能力|不支援|未知任務|沙盒技能失敗/i.test(r)) return 'capability_gap'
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
        nextStrategy: failureClass === 'missing_precondition' ? 'Fill in prerequisite task' : failureClass === 'transient_path_or_target_moved' ? 'Change target/coordinates/path' : failureClass === 'policy_deferred' ? 'Resume after condition clears' : failureClass === 'unsafe_context' ? 'checkpoint recovery after reflexes end' : failureClass === 'capability_gap' ? 'Decompose subgoal' : 'Change strategy or defer' }
      if (sameAsLast) log('[task flow] same failure signature recurred', sig, 'next time must change strategy:', tf.lastFailure.nextStrategy)
    }
    const phase = (() => { try { return nightRisk().level } catch { return 'unknown' } })()
    const entry = { key: name + '|' + phase + '|' + (verified ? 'success' : failureClass), task: name, phase,
      outcome: verified ? 'success' : policyCancelled ? 'deferred' : interrupted ? 'interrupted' : 'failed', failureClass,
      delta: deltaText, elapsedSecs: Math.round(elapsedMs / 1000), posBucket: (() => { try { return posBucket() } catch { return null } })(),
      hp: Math.round(bot.health || 0), food: bot.food || 0, at: new Date().toISOString() }
    memory.taskExperience = [...(memory.taskExperience || []), entry].slice(-100)
    recordSkillLibrary(name, verified, deltaText) // INTEGRATION_V2 Voyager技能庫
    return failureClass
  } catch (e) { try { log('[task flow] experience recording failed', e.message) } catch {} return null }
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
  return { ok: true, missing, note: 'NO_THRESHOLD: missing materials are information, not a threshold' }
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
  projects: ['Stone tools and bed','Food self-sufficiency farm','Birch forest treehouse base','Lighthouse/watchtower','Mine shaft and iron gear','enchanting and villager trading','Automated farm','Nether exploration','Ender Dragon','Museum'] }
// RENDER_FIX_V1:memory.json 非原子寫入曾在重啟瞬間截斷,整份記憶+死亡數歸零(2026-12-14 15:05)。
// 載入失敗改讀 .bak 最後一份完好記憶,不再靜默歸零。
try { memory = { ...memory, ...JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8')) } } catch (e) {
  try { memory = { ...memory, ...JSON.parse(fs.readFileSync(MEMORY_FILE + '.bak', 'utf8')) }; console.log('[memory recovery] memory.json corrupted, using memory.json.bak instead', e.message) } catch (e2) { console.log('[memory recovery] Both memory.json and .bak are unreadable; starting from defaults', e.message) }
}
// 速成匯入：Voyager/Mindcraft 等公開技能與通用記憶（knowledge.json，來源與授權記錄在檔內）
let KNOWLEDGE = {}
try { KNOWLEDGE = JSON.parse(fs.readFileSync(path.join(__dirname, 'knowledge.json'), 'utf8')) } catch {}
// 攻略匯入 seed：寫入 memory.strategySeed 保留現有經驗不覆蓋，saveMemory 時一併持久化
if (KNOWLEDGE.strategy && (!memory.strategySeed || memory.strategySeed.importedAt !== KNOWLEDGE.strategy.importedAt || memory.strategySeed.lang !== 'en')) {
  memory.strategySeed = { lang: 'en', importedAt: KNOWLEDGE.strategy.importedAt, source: KNOWLEDGE.strategy.source, principle: KNOWLEDGE.strategy.principle,
    stages: (KNOWLEDGE.strategy.stages || []).map(s => ({ id: s.id, name: s.name, gate: s.gate, tasks: s.tasks })),
    ironOrder: KNOWLEDGE.strategy.ironOrder, rules: KNOWLEDGE.strategy.rules, doNotUse: KNOWLEDGE.strategy.doNotUse, skillGaps: KNOWLEDGE.strategy.skillGaps }
}
// 人類技巧匯入 seed：走位/搭橋/挖掘安全/背包/夜晚/村莊/附魔/紅石/打龍，保留經驗不覆蓋
if (KNOWLEDGE.humanTechniques && (!memory.humanTechniquesSeed || memory.humanTechniquesSeed.importedAt !== KNOWLEDGE.humanTechniques.importedAt || memory.humanTechniquesSeed.lang !== 'en')) {
  memory.humanTechniquesSeed = { lang: 'en', importedAt: KNOWLEDGE.humanTechniques.importedAt, source: KNOWLEDGE.humanTechniques.source,
    categories: Object.fromEntries(Object.entries(KNOWLEDGE.humanTechniques.categories || {}).map(([k, v]) => [k, { name: v.name, rules: v.rules, reflex: v.reflex || null }])),
    reflexIndex: KNOWLEDGE.humanTechniques.reflexIndex }
}
// 反射/規劃查詢人類技巧：techniqueFor('combat') 等，查不到回 null 不影響主迴圈
function techniqueFor (key) { try { const ht = KNOWLEDGE.humanTechniques || {}; const cat = (ht.reflexIndex || {})[key] || key; return (ht.categories || {})[cat] || null } catch { return null } }
// EN_I18N_V1 (2026-12-15 user: database/knowledge/goals can all be English):
// migrate persisted Chinese labels/reasons in memory.json to English on startup.
// New goal/log/reason strings are English at the source; this covers history.
;(function migrateMemoryToEnglish () {
  const phrases = [['未達完成增量','below completion increment'],['無增量','no increment'],['耗時','elapsed '],['回地面冶煉鐵','return to surface to smelt iron'],['水中自救上岸','water self-rescue to shore'],['策略死亡重置:換滿血滿飽食(非意外死亡)','strategy death reset: full health/food (not an accidental death)'],['收集小麥種子','collect wheat seeds'],['狩獵','hunt '],['取得食物','for food'],['砍樹','chop wood'],['熔斷啟動','circuit breaker started'],['連續失敗','consecutive failures'],['冷卻','cooldown '],['換備案','switch to fallback'],['原因:','reason:'],['挖路','dig path'],['失敗啟動穿越策略','failed, starting traversal strategy'],['前往','heading to'],['目標距','target distance '],['狩獵放棄','hunt abandoned'],['爬升過高','climbed too high'],['自身','own '],['起始','start '],['封閉庇護所','sealed shelter'],['盔甲穿戴+快捷欄配置+堆疊整理+箱子存取','armor equip + hotbar layout + stack organizing + chest access'],['原木','logs'],['工具與工作台','tools and crafting table'],['鵝卵石','cobblestone'],['熟食身上8+箱子16(狩獵/釣魚/採集/農耕/畜牧/烹飪/存箱)','cooked food carry 8 + chest 16 (hunt/fish/gather/farm/ranch/cook/store)'],['安全過夜','safe night'],['新地形資訊','new terrain info'],['床與重生點','bed and respawn point'],['石工具與床','Stone tools and bed'],['食物自給農場','Food self-sufficiency farm'],['樺木森林樹屋基地','Birch forest treehouse base'],['燈塔瞭望塔','Lighthouse/watchtower'],['礦坑與鐵裝','Mine shaft and iron gear'],['附魔與村民交易','Enchanting and villager trading'],['自動化農場','Automated farm'],['地獄探險','Nether exploration'],['終界龍','Ender Dragon'],['博物館','Museum'],['(空)','(empty)'],['空手','empty-handed'],['熟食不足','not enough cooked food'],['夜晚封閉等待天亮','sealed in at night, waiting for dawn'],['距天亮約','about '],['分鐘',' minutes to dawn'],['失敗','failed'],['成功','success'],['死亡重生中,依新狀態重新規劃','dead, respawning; replanning from new state'],['座標跳變','coordinate jump '],['格',' blocks'],['整理背包（盔甲/快捷欄/堆疊/箱子）','organize inventory (armor/hotbar/stacks/chest)'],['[夜間] 挖洞封閉','[night] dig in and seal'],['放棄','abandoned'],['已存箱','stored in chest'],['待取回','awaiting retrieval'],['合成石工具/熔爐','craft stone tools/furnace'],['政策取消','policy cancelled']]
  const walk = (v) => {
    if (typeof v === 'string') { let s = v; for (const [zh, en] of phrases) s = s.split(zh).join(en); return s }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = walk(v[k]); return v }
    return v
  }
  for (const k of ['projects','failureLog','taskCommitQueue','taskCommit','taskFlow','taskExperience','lessons','skillLibrary','lastDeath','strategyDeath','places','lastStateChange','failureBreaker']) {
    if (memory[k] != null) memory[k] = walk(memory[k])
  }
  memory.lang = 'en'
})()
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
const KB_SKILL_WORDS = { gatherWood: ['chop', 'log', 'tree trunk', 'Chop tree', 'Logs', 'Tree trunk'], craftChain: ['craft', 'crafting table', '2x2', 'Craft', 'Crafting table'], craftIronGear: ['iron', 'shield', 'armor', 'Iron', 'Shield', 'Armor'], craftTorches: ['torch', 'charcoal', 'coal', 'torch', 'Charcoal', 'Coal'], placeTorch: ['torch', 'lighting', 'torch', 'Light'], unstuck: ['unstuck', 'staircase', 'Escape', 'Stairs'], starterBase: ['base', 'seal', 'wall', 'Base', 'Seal hole', 'Wall'], buildNetherPortal: ['nether', 'portal', 'Nether', 'Portal'], treehouse: ['treehouse', 'base', 'treehouse', 'Base'], scanSurroundings: ['look around', 'resources', 'Look around', 'Resources'] }
const KB_TAG_WORDS = { water: ['water', 'shore', 'swim', 'Water', 'Ashore', 'Swim'], drown: ['drown', 'oxygen', 'surface', 'Drown', 'oxygen', 'float up'], critical: ['near death', 'low health', 'regen', 'Near death', 'Low HP', 'Heal'], food: ['food', 'cooked', 'hunger', 'cook', 'Food', 'Cooked food', 'Satiety', 'Cook'], forage: ['forage', 'berries', 'apple', 'Forage', 'Wild berries', 'Apple'], night: ['night', 'dusk', 'seal', 'spawn', 'night', 'Dusk', 'Seal hole', 'Mob spawn'], combat: ['combat', 'strafe', 'shield', 'combat', 'Movement', 'Shield'], creeper: ['creeper', 'explosion', 'Creeper', 'Explosion'], skeleton: ['skeleton', 'cover', 'arrow', 'Skeleton', 'Cover', 'Arrow'], zombie: ['zombie', 'Zombie'], enderman: ['enderman', 'eye contact', 'Enderman', 'Look directly'], cave: ['cave', 'underground', 'torch', 'cave', 'underground', 'torch'], mine: ['mine', 'ore', 'pickaxe', 'Dig', 'Ore', 'Pickaxe'], wool: ['wool', 'bed', 'sheep', 'Wool', 'Bed', 'sheep'], storm: ['thunderstorm', 'rain', 'thunderstorm', 'Rain'], respawn: ['respawn', 'retrieve', 'gear', 'respawn', 'Retrieve', 'Equipment'], death: ['death', 'drops', 'recover', 'Death', 'drop', 'Recover'], inventory: ['inventory', 'chest', 'hotbar', 'Backpack', 'Chest', 'Hotbar'], farm: ['farm', 'wheat', 'seeds', 'Farm', 'Wheat', 'Seeds'], hunt: ['hunt', 'animal', 'Hunt', 'hunt', 'Animal'], notools: ['wooden pickaxe', 'stone tools', 'crafting table', 'log', 'Wooden pickaxe', 'Stone tools', 'Crafting table', 'Logs'], basics: ['hunger', 'saturation', 'oxygen', 'light level', 'tool', 'durability', 'armor', 'basics'], vitals: ['hunger', 'saturation', 'regeneration', 'oxygen', 'health'], oxygen: ['oxygen', 'bubble', 'drowning', 'air'], light: ['light level', 'spawn', 'torch'], toolTier: ['tool-tier', 'harvest tier', 'pickaxe'], durability: ['durability', 'broken', 'repair'], armor: ['armor', 'shield'], effects: ['poison', 'wither', 'milk', 'totem'], deathDrops: ['death', 'despawn', 'drops'] } // BASIC_RULES_V1
function kbSituationTags (ctx = {}) {
  const tags = new Set(KB_SKILL_KEYS[ctx.skill] || [])
  if (ctx.inWater) tags.add('water')
  if ((ctx.oxygen ?? 20) < 15) tags.add('drown')
  if ((ctx.hp ?? 20) <= 8) { tags.add('critical'); tags.add('food') }
  if ((ctx.food ?? 20) <= 6 || ctx.cooked === 0) { tags.add('food'); tags.add('forage') }
  for (const e of ctx.effectNames || []) { if (['poison', 'wither'].includes(e)) { tags.add('critical'); tags.add('food') } if (e === 'hunger') tags.add('food'); if (['weakness', 'slowness', 'blindness', 'mining_fatigue'].includes(e)) tags.add('combat') } // STATUS_KNOWLEDGE_V1
  if (ctx.isNight || (ctx.secondsToSpawn != null && ctx.secondsToSpawn < 180)) tags.add('night')
  if (ctx.underground) { tags.add('cave'); tags.add('mine') }
  if (ctx.raining) tags.add('storm')
  if (ctx.hasPickaxe === false) tags.add('notools')
  if (ctx.hasBed === false) tags.add('wool')
  for (const n of ctx.hostiles || []) { tags.add('combat'); if (KB_TAG_WORDS[n]) tags.add(n) }
  // BASIC_RULES_V1 (2026-12-16 user: at least know basic game rules): vitals/
  // oxygen/light/tool/armor state always pulls the basic-rules category into
  // retrieval, scored below situation-specific categories in kbRetrieve.
  tags.add('basics')
  if ((ctx.oxygen ?? 20) < 20 || ctx.inWater) tags.add('oxygen')
  if (ctx.dark || ctx.isNight || ctx.underground) tags.add('light')
  if ((ctx.food ?? 20) < 20 || (ctx.saturation ?? 0) < 6 || (ctx.hp ?? 20) < 20) tags.add('vitals')
  if (ctx.hasPickaxe === false || ctx.nearOre) tags.add('toolTier')
  return [...tags]
}
function kbRetrieve (tags, skill, limit = 8) {
  const ht = KNOWLEDGE.humanTechniques || {}; const cats = ht.categories || {}; const idx = ht.reflexIndex || {}
  const words = [...(KB_SKILL_WORDS[skill] || []), ...tags.flatMap(t => KB_TAG_WORDS[t] || [])]
  const wanted = new Set(tags.map(t => idx[t] || t))
  const scored = []
  for (const [key, cat] of Object.entries(cats)) {
    for (const rule of cat.rules || []) {
      let score = wanted.has(key) ? (key === 'basicGameRules' ? 6 : 10) : 0 // BASIC_RULES_V1 basics inform, specific categories lead
      for (const w of words) if (rule.includes(w)) score += 2
      if (/(hp|health|hunger|food|血量|飽食)\s*[<≤>=]/i.test(rule)) score -= 3 // demote threshold-style legacy rules
      if (/tod\s*[=約]|座標\s*\(?-?\d|當前批次|位置約|批次稽核|current batch|batch audit/.test(rule)) score -= 3 // demote stale snapshot-style info
      if (score > 0) scored.push({ category: key, name: cat.name || key, rule, score })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  const out = []; const perCat = {}; const seen = new Set()
  for (const r of scored) { if (seen.has(r.rule) || (perCat[r.category] || 0) >= 2) continue; seen.add(r.rule); perCat[r.category] = (perCat[r.category] || 0) + 1; out.push(r); if (out.length >= limit) break }
  // BASIC_RULES_V1: guarantee the top basic rule is cited (specific rules
  // still lead; basics are the floor knowledge every decision should see)
  if (wanted.has('basicGameRules') && !out.some(r => r.category === 'basicGameRules')) {
    const top = scored.find(r => r.category === 'basicGameRules')
    if (top) { if (out.length >= limit) out[out.length - 1] = top; else out.push(top) }
  }
  return out
}
function kbLiveCtx (skill) {
  const p = bot.entity.position
  return { skill, hp: bot.health, food: bot.food, saturation: bot.foodSaturation ?? 0, cooked: countAny(COOKED_FOODS), inWater: physicallyInWater(), oxygen: bot.oxygenLevel ?? 20, // VITALS_INFO_V1
    isNight: isNight(), secondsToSpawn: nightRisk().secondsToSpawn, underground: p.y < 55, raining: !!bot.isRaining,
    hasPickaxe: inv().some(i => i.name.endsWith('_pickaxe')), toolAction: (() => { try { return liveToolActionDecision() } catch { return null } })(), hasBed: inv().some(i => i.name.endsWith('_bed')) || !!memory.bed,
    hostiles: Object.values(bot.entities || {}).filter(e => e && e.position && HOSTILES.includes(e.name) && e.position.distanceTo(p) <= 24).map(e => e.name),
    rawFood: countAny(['beef','porkchop','chicken','mutton','rabbit','cod','salmon']), iron: count('iron_ingot') + count('raw_iron'), coal: count('coal') + count('charcoal'),
    torches: count('torch'), wood: inv().filter(i => i.name.endsWith('_log') || i.name.endsWith('_planks')).reduce((a, i) => a + i.count, 0),
    seeds: count('wheat_seeds'), blocks: inv().filter(i => ['dirt','cobblestone','stone'].includes(i.name) || i.name.endsWith('_planks')).reduce((a, i) => a + i.count, 0),
    hasShield: has('shield'), hasWeapon: inv().some(i => /_(sword|axe)$/.test(i.name)), hasStonePickaxe: inv().some(i => ['stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'].includes(i.name)),
    dark: p.y < 55 || isNight(), surplus: Math.max(0, inv().length - 20), emptyInventory: inv().length === 0,
    // BASIC_RULES_V1 live basic-rule state: light level, tool durability,
    // armor worn vs carried, effects, totem/milk/bone-meal availability
    lightLevel: (() => { try { const b = bot.blockAt(p); return b ? Math.max(b.light ?? 0, 0) : null } catch { return null } })(),
    skyLight: (() => { try { const b = bot.blockAt(p); return b ? (b.skyLight ?? null) : null } catch { return null } })(),
    minToolDurability: (() => { const ds = inv().filter(i => /_(pickaxe|axe|sword|shovel|hoe)$/.test(i.name) && i.maxDurability).map(i => i.maxDurability - (i.durabilityUsed || 0)); return ds.length ? Math.min(...ds) : null })(),
    armorPieces: (() => { try { return [5, 6, 7, 8].filter(i => bot.inventory.slots[i]).length } catch { return 0 } })(),
    armorCarried: inv().filter(i => /_(helmet|chestplate|leggings|boots)$/.test(i.name)).length,
    effects: (() => { try { return Object.keys(bot.entity.effects || {}) } catch { return [] } })(),
    hasTotem: has('totem_of_undying'), hasMilk: has('milk_bucket'), boneMeal: count('bone_meal'),
    hasWaterBucket: has('water_bucket'), onFire: !!(bot.entity && bot.entity.onFire),
    deathDropAgeSec: memory.lastDeath && memory.lastDeath.at ? Math.round((Date.now() - Date.parse(memory.lastDeath.at)) / 1000) : null, status: (() => { try { return liveStatusDecision() } catch { return null } })(), effectNames: (() => { try { return liveStatusDecision().effects.map(e => e.name) } catch { return [] } })() } // BASIC_RULES_V1 + STATUS_KNOWLEDGE_V1
}

// KB_CHECKS_V1 (2026-12-15 user-approved: ~30 guide rules as executable checks)
// Each is continuous information/scoring, not a gate: the agent weighs score vs
// situation. Emitted together by citeKnowledge.
function kbExecutableChecks (ctx = {}) {
  const c = { hp: 20, food: 20, oxygen: 20, cooked: 0, rawFood: 0, iron: 0, coal: 0, torches: 0, wood: 0, stone: 0, woolSame: 0, seeds: 0, hostiles: [], ...ctx }
  const out = []; const add = (id, score, advice, task) => { if (score > 0) out.push({ id, score: Math.round(score * 100) / 100, advice, task: task || null }) } // TOOL_ACTION_DECISION_V1 dynamic task
  add('iron-shield-first', c.iron > 0 && !c.hasShield ? 3 + Math.min(c.iron, 7) * 0.2 : 0, 'with iron, craft a shield first; defense pays more than a sword first')
  add('tool-tier', c.nearOre && !c.hasStonePickaxe ? 4 : 0, 'ores only drop with the right pickaxe tier; upgrade first or record coordinates')
  add('torch-place-not-hold', c.dark && c.torches > 0 ? 3.5 : 0, 'a held torch emits no light; place it to light the area and prevent spawns')
  add('charcoal-bootstrap', c.dark && c.torches === 0 && c.wood > 0 ? 3 : 0, 'without coal, smelt logs into charcoal to bootstrap torches')
  add('craft-2x2', c.needSmallCraft ? 2 : 0, 'planks/sticks/torches are 2x2 crafts; no need to run to a crafting table')
  add('table-carry', c.tablesNearby > 1 ? 2.5 : 0, 'reclaim stray crafting tables and carry one; keep only one at base')
  add('hunger-mechanics', c.food <= 7 || c.food === 0 ? 3 + Math.max(0, 7 - c.food) * 0.5 : 0, 'hunger>6 sprint 5.6b/s, hunger<=6 walk only 4.3b/s, hunger 0 starves 1HP/4s ignoring armor; sprinting costs 1 satiety point per ~40 blocks (sprint-jump ~20), walking/sneaking free; preserve the sprint escape reserve or eat before travel/fleeing') // HUNGER_MECHANICS_V1
  add('regen-saturation', (c.cooked > 0 || c.rawFood > 0) ? Math.max(0, 18 - c.food) * 0.25 + Math.max(0, 6 - (c.saturation ?? 0)) * 0.18 + (c.hp < 20 && c.food >= 20 && (c.saturation ?? 0) === 0 ? 1.2 : 0) : 0, 'slow regen starts at hunger 18, fast regen at hunger 20 with saturation>0; saturation is the hidden buffer, top it up with cooked food') // VITALS_INFO_V1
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
  add('status-cure', c.status && c.status.harmful.length && c.status.cureValue > 1 ? Math.min(6, c.status.cureValue) : 0, 'harmful status effects (' + (c.status ? c.status.harmful.join(',') : '') + '): milk bucket cures all effects; poison cannot kill but wither can, weakness/mining-fatigue/blindness ruin fighting/digging until cured or expired') // STATUS_KNOWLEDGE_V1
  add('status-window', c.status && c.status.opportunity > 0 ? c.status.opportunity : 0, 'beneficial effects active (' + (c.status ? c.status.beneficial.join(',') : '') + '): use the window (mine/fight/travel/cross water or lava) before it expires; milk would remove these too')
  add('fire-escape', c.status && c.status.onFire ? 8 : 0, 'on fire: reach water immediately, fire ticks bypass armor; fire resistance makes fire/lava safe')
  add('air-bubbles', c.inWater && !(c.status && c.status.canBreatheUnderwater) ? Math.max(0, 10 - Math.ceil((c.oxygen ?? 20) / 2)) * 0.5 + 0.5 : 0, 'air bubbles are the oxygen clock: 10 bubbles ~15s, then drowning damage every second; surface/air-pocket with budget to spare')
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
  // BASIC_RULES_V1 executable basic mechanics (continuous scores, not gates)
  add('basic-oxygen-bubbles', c.inWater ? 1.5 + Math.max(0, 20 - c.oxygen) * 0.45 : 0, 'bubbles are about 15 seconds of air; surface or make an air pocket before the last bubbles, drowning damage ignores armor')
  add('basic-light-zero-spawn', (c.dark || c.isNight || c.underground) && (c.lightLevel == null || c.lightLevel === 0) ? 3.2 : 0, 'hostiles spawn at block light level 0; placed torches (light 14) prevent spawns, a held torch emits no light')
  add('basic-sprint-hunger', c.food <= 6 ? 2 + (6 - c.food) * 0.5 : 0, 'hunger at or below 6 removes sprint and sprint-swim escape speed; eat or forage before fleeing far')
  add('basic-tool-durability', c.minToolDurability != null && c.minToolDurability <= 20 ? 1.5 + (20 - c.minToolDurability) * 0.12 : 0, 'a tool breaking mid-task fails the task; craft a spare, combine, or repair before the last uses')
  add('basic-armor-equip', c.armorCarried > c.armorPieces ? 2.6 : 0, 'carried armor gives no protection; wear the best pieces and keep shield/totem in the offhand')
  add('basic-death-drops-timer', c.deathDropAgeSec != null && c.deathDropAgeSec < 300 && c.emptyInventory ? 2 + c.deathDropAgeSec / 100 : 0, 'death drops despawn after 5 minutes in loaded chunks; weigh corpse retrieval time against chest re-gearing')
  add('basic-crop-bonemeal', c.seeds > 0 && c.boneMeal > 0 ? 2 : 0, 'bone meal instantly advances most crops; hydrated farmland and light speed growth, replant after harvest')
  add('tool-weapon-choice', c.hostiles.length && c.hasWeapon ? 2.4 : 0, 'sword = fast cooldown + sweep vs groups, axe = highest hit + disables shields, pickaxe/shovel are fallback weapons only; full-charge swings and falling crits (+50%) beat spam clicks') // TOOL_KNOWLEDGE_V1
  add('tool-action-choice', c.toolAction && c.toolAction.best && c.toolAction.best.task ? Math.max(0, Math.min(5, c.toolAction.best.score)) : 0, c.toolAction ? 'no correct tool: ' + c.toolAction.reason + '; options ' + c.toolAction.options.map(o => o.id + '=' + o.score).join(' > ') : '', c.toolAction && c.toolAction.best ? c.toolAction.best.task : null) // TOOL_ACTION_DECISION_V1
  add('tool-special-use', c.sheepNear || c.nearLeaves ? 2.2 : 0, 'shears shear sheep for 1-3 wool and make leaves/cobweb/wool drop themselves; hoe tills farmland and is fastest on leaves; shovel makes dirt paths')
  add('basic-totem-offhand', c.hasTotem && c.hp <= 10 ? 2.2 : 0, 'a totem in either hand prevents one death except void; keep it in the offhand when health is low')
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


// DB_DECISION_WIRING_V1 (2026-12-16 user: how strongly do the databases/info
// files actually drive decisions?) Audit found: memory.places + live state
// drive local decisions directly; info-memory/knowledge/taskExperience/
// awareness rules mostly reached only the planner brief/state snapshot, and
// citeKnowledge's executable checks + awareness "instead" suggestion were
// logged but never consumed locally. This wires them into queue ordering as
// bounded continuous bias: position prior decays, KB checks / experience
// success rate / awareness suggestion nudge order, nothing is added, removed
// or gated, and a pinned commitment still goes first in refreshQueue.
const KB_CHECK_TASK = { 'iron-shield-first': 'craftIronGear', 'tool-tier': 'craftChain', 'torch-place-not-hold': 'placeTorch', 'charcoal-bootstrap': 'craftTorches', 'cook-batch-fuel': 'cookFood', 'campfire-cook': 'cookFood', 'food-reserve-gap': 'collectFood', 'bread-chain': 'farmCycle', 'seed-reserve': 'farmCycle', 'bed-same-wool': 'getWoolBed', 'night-tradeoff': 'nightShelter', 'chest-anchor': 'chestStore', 'respawn-chest': 'chestStore', 'reserve-stock': 'chestStore', 'home-build': 'starterBase', 'regen-saturation': 'eat', 'hunger-mechanics': 'eat', 'basic-light-zero-spawn': 'placeTorch', 'basic-sprint-hunger': 'eat', 'basic-tool-durability': 'craftChain', 'basic-armor-equip': 'organizeInventory', 'basic-death-drops-timer': 'collectDrops', 'basic-crop-bonemeal': 'farmCycle', 'status-cure': 'eat', 'fire-escape': 'escapeWater' } // BASIC_RULES_V1 + STATUS_KNOWLEDGE_V1
function dbDecisionBiasDecision (queue, checks = [], experienceByTask = {}, suggest = null, now = Date.now()) {
  const bias = {}
  for (const c of checks || []) { const t = c.task || KB_CHECK_TASK[c.id]; if (t) bias[t] = (bias[t] || 0) + Math.min(4, c.score || 0) * 0.6 } // TOOL_ACTION_DECISION_V1 dynamic task
  for (const [t, e] of Object.entries(experienceByTask || {})) {
    if (!e || !e.samples || e.successRate == null) continue
    bias[t] = (bias[t] || 0) + (e.successRate - 0.5) * Math.min(10, e.samples) * 0.25
  }
  if (suggest && suggest.instead && now - (suggest.at || 0) < 120000) {
    bias[suggest.instead] = (bias[suggest.instead] || 0) + 1.2
    if (suggest.task) bias[suggest.task] = (bias[suggest.task] || 0) - 0.8
  }
  const scored = (queue || []).map((t, i) => ({ t, i, prior: Math.max(0, 10 - i * 3), bias: Math.round((bias[t.id] || 0) * 100) / 100 }))
    .map(x => ({ ...x, total: Math.round((x.prior + x.bias) * 100) / 100 }))
  const ordered = [...scored].sort((a, b) => b.total - a.total || a.i - b.i).map(x => x.t)
  return { ordered, scored, reordered: ordered.some((t, i) => t.id !== queue[i].id) }
}
function applyDbDecisionBias (q) {
  try {
    if (!q || q.length < 2 || !bot.entity) return q
    const checks = kbExecutableChecks(kbLiveCtx(q[0].id))
    const exp = {}; for (const t of q) exp[t.id] = retrieveExperience(t.id)
    const d = dbDecisionBiasDecision(q, checks, exp, globalThis.__awarenessSuggest || null)
    globalThis.__dbDecision = { at: new Date().toISOString(), before: q.map(t => t.id), after: d.ordered.map(t => t.id), scored: d.scored.map(x => ({ id: x.t.id, prior: x.prior, bias: x.bias, total: x.total })), checks: checks.slice(0, 5).map(c => c.id + ':' + c.score) }
    memory.dbDecisionUse = memory.dbDecisionUse || { total: 0, reorders: 0, lastAt: null }
    memory.dbDecisionUse.total++; memory.dbDecisionUse.lastAt = globalThis.__dbDecision.at
    if (d.reordered) { memory.dbDecisionUse.reorders++; log('[db decision] DB_DECISION_WIRING_V1 queue', globalThis.__dbDecision.before.join('>'), '->', globalThis.__dbDecision.after.join('>'), 'bias', d.scored.map(x => x.t.id + ':' + x.bias).join(' '), 'checks', globalThis.__dbDecision.checks.join(',')) }
    return d.ordered
  } catch { return q }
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
    const ctx = { food: bot.food, saturation: bot.foodSaturation ?? 0, vitals: r.vitals, edible: countAny(FOODS), foodReserve: r, openingComplete: gate.openingComplete, hasBed, wool: inv().filter(i => i.name.endsWith('_wool')).reduce((x, i) => x + i.count, 0),
      starterBaseDone: baseDone, baseBuildOk: run.base, ironGearDone: ironGearDone(), ironReady: run.iron, ironIngots: count('iron_ingot'), rawIron: count('raw_iron'), hasFurnace: has('furnace'),
      torches: count('torch'), hasStonePick: has('stone_pickaxe'), hasStoneSword: has('stone_sword'), needsStorage: run.storage, chestFeasible: true, freeSlots: freeSlots(),
      secondsToSpawn: nightRisk().secondsToSpawn, knownFoodDist: known.length ? known[0].dist : null, knownSheepDist: (known.find(k => k.what === 'sheep') || {}).dist ?? null,
      feasible: Object.fromEntries(Object.entries(run).map(([g, ok]) => [g, { ok }])) }
    const pick = a.pickGoal(ctx)
    globalThis.__situationDecision = { goal: pick && pick.goal, scores: pick && pick.scores, reason: pick && pick.reason, env: (typeof envTaskScores === 'function' ? envTaskScores().slice(0, 3) : []), nightTradeoff: (typeof nightTradeoff === 'function' ? nightTradeoff() : null), at: new Date().toISOString() } // SITUATION_V1 局勢判斷記錄理由
    if (globalThis.__lastSituationGoal !== globalThis.__situationDecision.goal) { globalThis.__lastSituationGoal = globalThis.__situationDecision.goal; log('[situation assessment]', JSON.stringify(globalThis.__situationDecision)) }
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
// INFO_CACHE_ARCH_V1: info-memory is a cache, not truth. Every fact carries
// source/confidence/freshness/expiry/dimension; consumers weigh distance x
// confidence and re-verify on arrival. Write-through on events, scan
// reconciliation nearby, tombstones prevent phantom resurrection.
const INFO_CACHE_POLICY = {
  self:{ttlMs:5000,verify:'live state'}, inventory:{ttlMs:5000,verify:'live inventory'}, equipment:{ttlMs:5000,verify:'live slots'},
  nearby:{ttlMs:5000,verify:'entity/block scan'}, tasks:{ttlMs:5000,verify:'queue'}, recentEffects:{ttlMs:21600000,verify:'per-domain TTL in ACTION_INFO_POLICY; keyed upsert, no history stacking'}, world:{ttlMs:30000,verify:'time/weather'},
  chests:{ttlMs:86400000,verify:'open container; contents only as fresh as last open'}, anchors:{ttlMs:2592000000,verify:'block check on arrival'},
  workstations:{ttlMs:2592000000,verify:'block check'}, beds:{ttlMs:2592000000,verify:'block check'}, containers:{ttlMs:2592000000,verify:'block check'},
  structures:{ttlMs:7776000000,verify:'clue inference, confirm on site'}, villages:{ttlMs:2592000000,verify:'villager/bell clustering'},
  resources:{ttlMs:604800000,verify:'block check; mined-out points pruned nearby'}, crops:{ttlMs:259200000,verify:'growth state on arrival'},
  water:{ttlMs:2592000000,verify:'block check'}, animals:{ttlMs:3600000,verify:'entity scan; herds move'}, dangers:{ttlMs:86400000,verify:'entity scan'},
  unreachable:{ttlMs:900000,verify:'retry after expiry'}, progress:{ttlMs:60000,verify:'advancement file'}
}
function _infoFreshness(seenAt,ttl,now){ if(!seenAt) return {freshness:'unknown',confidence:0.3,expiresAt:null}; const age=now-seenAt; const confidence=Math.max(0.05,Math.min(1,1-age/(ttl*2))); return {freshness:age<=ttl?'fresh':(age<=ttl*2?'stale':'expired'),confidence:+confidence.toFixed(2),expiresAt:new Date(seenAt+ttl).toISOString()} }

// ACTION_INFO_CACHE_V1 (2026-12-16 user: some just-completed actions should be
// written into the info temp store, dynamically updated, not stacked up).
// Design: info-memory is a cache of current decision facts, not a history log.
// A completed action therefore UPSERTS one entry per effect domain
// (food/storage/gear/shelter/base/farm/mining/...) in memory.actionInfo,
// replacing the previous entry for that domain; repeats only bump an
// aggregated count/totalGained. Bounds: allowlisted tasks only (an action is
// cached only if its completion changes a reusable decision fact), <=16
// domains, delta capped at 6 items, per-domain TTL, volatile (carry-bound)
// domains invalidated on death, exploration buckets LRU-capped at 24, and a
// signature check so an unchanged repeat does not rewrite/flush. Frequent
// micro-actions (eat, placeTorch, single dig/place) are deliberately not
// cached: inventory/places/block-mutation events already cover them and
// caching them would churn the store. Experience history stays in
// memory.taskExperience/completedTasks; this is only "what is true now
// because that action finished", exposed as info-memory recentEffects and in
// the planner brief so the agent need not rescan/re-derive it.
const ACTION_INFO_POLICY = {
  food: { ttlMs: 6 * 3600000, volatile: true },
  storage: { ttlMs: 24 * 3600000, volatile: false },
  inventory: { ttlMs: 6 * 3600000, volatile: true },
  gear: { ttlMs: 24 * 3600000, volatile: true },
  shelter: { ttlMs: 12 * 3600000, volatile: false },
  base: { ttlMs: 7 * 86400000, volatile: false },
  farm: { ttlMs: 3 * 86400000, volatile: false },
  mining: { ttlMs: 6 * 3600000, volatile: true },
  resources: { ttlMs: 6 * 3600000, volatile: true },
  exploration: { ttlMs: 2 * 3600000, volatile: false },
  scan: { ttlMs: 1800000, volatile: true },
  travel: { ttlMs: 3600000, volatile: true },
  safety: { ttlMs: 2 * 3600000, volatile: true },
  village: { ttlMs: 7 * 86400000, volatile: false },
  portal: { ttlMs: 30 * 86400000, volatile: false }
}
const ACTION_INFO_TASK_KEY = {
  cookFood: 'food', collectFood: 'food', huntFood: 'food', fish: 'food',
  chestStore: 'storage', respawnChest: 'storage',
  organizeInventory: 'inventory', discardJunk: 'inventory', collectDrops: 'inventory',
  craftChain: 'gear', craftIronGear: 'gear', equipArmor: 'gear', enchantGear: 'gear', smeltIron: 'gear', craftTorches: 'gear',
  nightShelter: 'shelter', sealShelter: 'shelter',
  starterBase: 'base', treehouse: 'base', getWoolBed: 'base',
  farmStart: 'farm', animalPen: 'farm', farmCycle: 'farm', breedAnimals: 'farm', farmAutomation: 'farm',
  mineStone: 'mining', mineIron: 'mining', mineCoal: 'mining', staircaseMine: 'mining',
  gatherWood: 'resources', collectSeeds: 'resources',
  explore: 'exploration', scanSurroundings: 'scan',
  returnBase: 'travel', returnBed: 'travel',
  escapeWater: 'safety', escapeEnclosed: 'safety', unstuck: 'safety', pillarUp: 'safety', bridgeSneak: 'safety',
  scanVillage: 'village', tradeVillager: 'village',
  buildNetherPortal: 'portal'
}
const ACTION_INFO_MAX_KEYS = 16
function actionInfoKeyForTask (name) { return ACTION_INFO_TASK_KEY[name] || null }
function pruneActionInfo (store, now = Date.now()) {
  const out = { version: 1, effects: {} }
  const effects = (store && typeof store === 'object' && store.effects && typeof store.effects === 'object') ? store.effects : {}
  for (const [key, e] of Object.entries(effects)) {
    const pol = ACTION_INFO_POLICY[key]
    if (!pol || !e || !Number.isFinite(+e.at)) continue
    if (now - (+e.at) > pol.ttlMs) continue // expired: drop, do not stack stale facts
    out.effects[key] = e
  }
  const keys = Object.keys(out.effects)
  if (keys.length > ACTION_INFO_MAX_KEYS) {
    keys.sort((a, b) => (+out.effects[a].at) - (+out.effects[b].at))
    for (const k of keys.slice(0, keys.length - ACTION_INFO_MAX_KEYS)) delete out.effects[k]
  }
  return out
}
// Pure upsert: same domain replaces, repeats aggregate count/totalGained,
// exploration buckets merge LRU (cap 24). changed=false when the material
// signature is unchanged and fresh (<10 min), so callers skip save/flush.
function upsertActionEffect (store, key, entry, now = Date.now()) {
  const next = pruneActionInfo(store, now)
  if (!ACTION_INFO_POLICY[key] || !entry) return { store: next, changed: false }
  const prev = next.effects[key] || null
  const facts = entry.facts || {}
  if (key === 'exploration') {
    const buckets = []
    const seen = new Set()
    for (const b of [...(facts.buckets || []), ...((prev && prev.facts && prev.facts.buckets) || [])]) {
      const id = Array.isArray(b) ? b.join(',') : String(b)
      if (seen.has(id)) continue
      seen.add(id); buckets.push(b)
      if (buckets.length >= 24) break
    }
    facts.buckets = buckets
  }
  const sig = JSON.stringify(facts)
  if (prev && prev.sig === sig && now - (+prev.at) < 600000) {
    prev.count = (prev.count || 1) + 1
    prev.totalGained = (prev.totalGained || 0) + Math.max(0, entry.gained || 0)
    return { store: next, changed: false, deduped: true }
  }
  next.effects[key] = {
    task: entry.task || null, at: now, atIso: new Date(now).toISOString(),
    pos: entry.pos || null, delta: String(entry.delta || '').slice(0, 120),
    facts, sig, count: (prev ? (prev.count || 1) : 0) + 1,
    totalGained: (prev ? (prev.totalGained || 0) : 0) + Math.max(0, entry.gained || 0),
    expiresAt: new Date(now + ACTION_INFO_POLICY[key].ttlMs).toISOString()
  }
  return { store: pruneActionInfo(next, now), changed: true }
}
// Death invalidates carry-bound facts (food on hand, gear, inventory,
// mining haul, where you are); world facts (base/farm/storage/village/
// shelter/portal/explored area) survive but keep ageing toward their TTL.
function invalidateActionInfo (store, reason, now = Date.now()) {
  const next = pruneActionInfo(store, now)
  if (reason === 'death' || reason === 'respawn' || reason === 'dimension') {
    for (const key of Object.keys(next.effects)) if (ACTION_INFO_POLICY[key].volatile) delete next.effects[key]
  }
  return next
}
function _actionPos (v) { return v && Number.isFinite(+v.x) ? { x: Math.round(+v.x), y: Math.round(+v.y || 0), z: Math.round(+v.z) } : null }
function actionInfoFacts (key) {
  const p = bot.entity ? bot.entity.position : null
  const pos = p ? { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) } : null
  try {
    if (key === 'food') { const r = foodReserve(); return { hunger: r.vitals.hunger, saturation: r.vitals.saturation, effectiveSatiety: r.vitals.effectiveSatiety, satietyUrgency: r.vitals.urgency, carryCooked: r.carryCooked, chestCooked: r.chestCooked, carryRaw: r.carryRaw, deficitScore: r.deficitScore, secure: r.secure, pendingFurnace: _actionPos(memory.pendingFurnace) } } // VITALS_INFO_V1
    if (key === 'storage') return { chest: _actionPos(memory.chest), chestContentsKnown: !!memory.chestContents, respawnChest: _actionPos(memory.respawnChest || (memory.places && memory.places.respawnChest)), excess: storageExcess() }
    if (key === 'inventory') { const f = organizeFragmentation(bot.inventory.slots); return { freeSlots: freeSlots(), fragmentation: f.score, excess: storageExcess() } }
    if (key === 'gear') {
      const best = fam => { const tiers = ['netherite', 'diamond', 'iron', 'chainmail', 'golden', 'stone', 'leather', 'wooden']; for (const t of tiers) if (has(t + '_' + fam)) return t + '_' + fam; return null }
      return { pickaxe: best('pickaxe'), sword: best('sword'), axe: best('axe'), shield: has('shield'), armorPieces: ['helmet', 'chestplate', 'leggings', 'boots'].filter(f => best(f)).length, torches: count('torch'), ironIngots: count('iron_ingot') }
    }
    if (key === 'shelter') return { enclosed: isEnclosedNow(), shelter: _actionPos(memory.shelter), pos }
    if (key === 'base') return { base: _actionPos(memory.base), bed: _actionPos(memory.bed), starterBaseStage: memory.starterBase ? (memory.starterBase.stage || null) : null, starterBaseDone: !!(memory.starterBase && memory.starterBase.done), treehouse: !!memory.treehouse }
    if (key === 'farm') return { farm: _actionPos(memory.farm), animalPen: _actionPos(memory.animalPen), wheatSeeds: count('wheat_seeds'), wheat: count('wheat') }
    if (key === 'mining') return { pos, depthY: pos ? pos.y : null, rawIron: count('raw_iron'), coal: count('coal'), cobblestone: countAny(['cobblestone', 'cobbled_deepslate']), torches: count('torch') }
    if (key === 'resources') return { logs: countAny(LOGS), planks: countAny(PLANKS), wheatSeeds: count('wheat_seeds'), pos }
    if (key === 'exploration') return { pos, buckets: pos ? [[Math.floor(pos.x / 32), Math.floor(pos.z / 32)]] : [] }
    if (key === 'scan') { const s = memory.lastScan || {}; return { pos: Array.isArray(s.pos) ? { x: s.pos[0], y: s.pos[1], z: s.pos[2] } : pos, entities: Array.isArray(s.entities) ? s.entities.slice(0, 8).map(e => e.name + '@' + e.dist) : [], blockTypes: s.blocks ? Object.keys(s.blocks).slice(0, 10) : [] } }
    if (key === 'travel') return { pos, atBase: !!(memory.base && p && p.distanceTo(new Vec3(memory.base.x, memory.base.y, memory.base.z)) < 8), atBed: !!(memory.bed && p && p.distanceTo(new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)) < 8) }
    if (key === 'safety') return { pos, enclosed: isEnclosedNow(), inWater: typeof physicallyInWater === 'function' ? physicallyInWater() : null, hp: Math.round(bot.health || 0), food: bot.food || 0, saturation: bot.foodSaturation ?? null } // VITALS_INFO_V1
    if (key === 'village') return { village: _actionPos(memory.village || (memory.places && memory.places.village)) }
    if (key === 'portal') return { pos, obsidian: count('obsidian') }
  } catch {}
  return { pos }
}
// Called only on verified completion. Returns true when the cache materially
// changed (caller then saves); deduped repeats update aggregates in memory
// without a flush. Never throws into the skill path.
function recordActionInfo (name, delta, gained = 0) {
  try {
    const key = actionInfoKeyForTask(name)
    if (!key || !bot.entity) return false
    const p = bot.entity.position
    const entry = { task: name, pos: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) }, delta: delta || '', gained, facts: actionInfoFacts(key) }
    const r = upsertActionEffect(memory.actionInfo, key, entry)
    memory.actionInfo = r.store
    if (r.changed) {
      log('[action info] ACTION_INFO_CACHE_V1', key, 'updated by', name, entry.delta || '', JSON.stringify(entry.facts).slice(0, 160))
      try { touchInfoMemory('action:' + key, ['food', 'storage', 'base', 'shelter'].includes(key)) } catch {}
    }
    return r.changed
  } catch { return false }
}
function actionInfoSummary (now = Date.now()) {
  const store = pruneActionInfo(memory.actionInfo, now)
  return Object.entries(store.effects)
    .sort((a, b) => (+b[1].at) - (+a[1].at))
    .map(([key, e]) => ({ key, task: e.task, ageSecs: Math.round((now - (+e.at)) / 1000), pos: e.pos, delta: e.delta, facts: e.facts, count: e.count || 1 }))
}

// STATUS_KNOWLEDGE_V1 (2026-12-16 user: does the agent know what satiety /
// air bubbles / other status values mean and how important they are?)
// Audit: hunger+saturation (VITALS_INFO_V1) and oxygen (WATER_OPS_V2 budget,
// escape reflex) were already interpreted and wired into decisions. The gap
// was status EFFECTS: info-memory self.effects was a bare list of numeric
// ids, planner/local decisions never interpreted poison/wither/hunger/
// weakness/mining-fatigue/slowness/blindness/levitation or beneficial
// windows (regen/resistance/water-breathing/slow-falling/absorption), and
// on-fire had no explicit status. This table is the meaning+importance of
// every status the HUD shows; statusDecision turns live values into
// continuous urgency/opportunity scores (no binary gates) consumed by
// info-memory, planner brief, KB retrieval/checks, eat (milk cure) and
// combat win-chance.
const STATUS_EFFECT_INFO = {
  speed: { kind: 'beneficial', meaning: 'move +20% per level; travel/flee window', move: 0.2 },
  slowness: { kind: 'harmful', meaning: 'move -15% per level; fleeing and kiting get harder', move: -0.15, urgency: 1.2 },
  haste: { kind: 'beneficial', meaning: 'mine/attack +10% per level; use the window to mine', mining: 0.1, combat: 0.05 },
  mining_fatigue: { kind: 'harmful', meaning: 'mining speed collapses (-70% then -91%+); digging out/self-rescue barely works, wait or cure', mining: -0.8, urgency: 2.2 },
  strength: { kind: 'beneficial', meaning: '+3 melee damage per level; fight window', combat: 0.35 },
  instant_health: { kind: 'beneficial', meaning: 'instant heal already applied', urgency: 0 },
  instant_damage: { kind: 'harmful', meaning: 'instant damage already applied', urgency: 0.5 },
  jump_boost: { kind: 'beneficial', meaning: 'jump higher, less fall damage; pillar/climb window', move: 0.1 },
  nausea: { kind: 'harmful', meaning: 'screen wobble only, no stat loss; ignore for decisions', urgency: 0.2 },
  regeneration: { kind: 'beneficial', meaning: 'heals over time regardless of hunger; can keep working/fighting', healPerSec: 0.4 },
  resistance: { kind: 'beneficial', meaning: '-20% damage taken per level; fight/escape window', combat: 0.3 },
  fire_resistance: { kind: 'beneficial', meaning: 'immune to fire/lava damage; lava/fire hazards are safe to cross', urgency: -2 },
  water_breathing: { kind: 'beneficial', meaning: 'oxygen does not drain underwater; bubbles stop mattering until it expires', urgency: -2 },
  invisibility: { kind: 'beneficial', meaning: 'mobs detect from much closer range; sneak past hostiles', combat: 0.2 },
  blindness: { kind: 'harmful', meaning: 'cannot sprint or crit, vision cut; retreat to safety, do not fight/explore', combat: -0.4, move: -0.2, urgency: 2.4 },
  night_vision: { kind: 'beneficial', meaning: 'see in darkness; night/cave work window (spawns still happen)', urgency: -0.5 },
  hunger: { kind: 'harmful', meaning: 'exhaustion drains saturation then hunger fast; eat sooner, milk cures', foodDrain: 1, urgency: 1.6 },
  weakness: { kind: 'harmful', meaning: '-4 melee damage per level; melee barely hurts, avoid fighting', combat: -0.45, urgency: 1.8 },
  poison: { kind: 'harmful', meaning: 'damage over time but cannot kill (stops at 1 hp); retreat, eat to regen after, milk cures', hpDrainPerSec: 0.4, urgency: 2.0 },
  wither: { kind: 'harmful', meaning: 'damage over time and CAN kill; cure/retreat/eat immediately', hpDrainPerSec: 0.5, urgency: 3.2 },
  health_boost: { kind: 'beneficial', meaning: 'max hp raised; extra buffer until expiry', combat: 0.15 },
  absorption: { kind: 'beneficial', meaning: 'golden hearts absorb damage first; fight/escape buffer', combat: 0.25 },
  saturation: { kind: 'beneficial', meaning: 'instantly restores hunger+saturation', urgency: -1 },
  glowing: { kind: 'harmful', meaning: 'visible through walls; minor, ignore unless hiding', urgency: 0.3 },
  levitation: { kind: 'harmful', meaning: 'forced upward; fall damage when it ends unless water/slow-falling', urgency: 2.6 },
  luck: { kind: 'beneficial', meaning: 'better loot/fishing odds', urgency: 0 },
  unluck: { kind: 'harmful', meaning: 'worse loot/fishing odds', urgency: 0.2 },
  slow_falling: { kind: 'beneficial', meaning: 'no fall damage, slow descent; cliff/dragon window', urgency: -1 },
  conduit_power: { kind: 'beneficial', meaning: 'underwater breathing+vision+haste near conduit', urgency: -2 },
  dolphins_grace: { kind: 'beneficial', meaning: 'swim much faster; cross water now', move: 0.3 },
  bad_omen: { kind: 'harmful', meaning: 'entering a village starts a raid; stay away from villages or cure with milk', urgency: 2.0 },
  hero_of_the_village: { kind: 'beneficial', meaning: 'villager trade discounts; trade window', urgency: 0 },
  darkness: { kind: 'harmful', meaning: 'vision pulses dark (warden); retreat from deep dark', urgency: 1.8 },
  trial_omen: { kind: 'harmful', meaning: 'trial spawners turn ominous; harder trial chamber', urgency: 1.2 },
  raid_omen: { kind: 'harmful', meaning: 'raid is about to start here', urgency: 2.4 },
  wind_charged: { kind: 'harmful', meaning: 'death releases a wind burst', urgency: 0.4 },
  weaving: { kind: 'harmful', meaning: 'death spawns cobwebs', urgency: 0.3 },
  oozing: { kind: 'harmful', meaning: 'death spawns slimes', urgency: 0.4 },
  infested: { kind: 'harmful', meaning: 'damage may spawn silverfish', urgency: 0.6 }
}
const STATUS_EFFECT_ID = { 1: 'speed', 2: 'slowness', 3: 'haste', 4: 'mining_fatigue', 5: 'strength', 6: 'instant_health', 7: 'instant_damage', 8: 'jump_boost', 9: 'nausea', 10: 'regeneration', 11: 'resistance', 12: 'fire_resistance', 13: 'water_breathing', 14: 'invisibility', 15: 'blindness', 16: 'night_vision', 17: 'hunger', 18: 'weakness', 19: 'poison', 20: 'wither', 21: 'health_boost', 22: 'absorption', 23: 'saturation', 24: 'glowing', 25: 'levitation', 26: 'luck', 27: 'unluck', 28: 'slow_falling', 29: 'conduit_power', 30: 'dolphins_grace', 31: 'bad_omen', 32: 'hero_of_the_village', 33: 'darkness', 34: 'trial_omen', 35: 'raid_omen', 36: 'wind_charged', 37: 'weaving', 38: 'oozing', 39: 'infested' }
function normalizeStatusEffects (raw) {
  const out = []
  const push = (key, v) => {
    let name = null; let id = null
    if (typeof v === 'string') name = v
    else if (v && typeof v === 'object' && v.name) name = v.name
    if (!name && key != null && STATUS_EFFECT_ID[key]) { id = +key; name = STATUS_EFFECT_ID[key] }
    if (!name && typeof key === 'string' && STATUS_EFFECT_INFO[key]) name = key
    if (!name) name = 'effect_' + key
    const amp = (v && typeof v === 'object' && v.amplifier != null) ? v.amplifier : 0
    const durTicks = (v && typeof v === 'object' && v.duration != null) ? v.duration : null
    const info = STATUS_EFFECT_INFO[name] || { kind: 'unknown', meaning: 'unknown effect, treat cautiously', urgency: 0.5 }
    out.push({ id, name, level: amp + 1, amplifier: amp, durationSec: durTicks == null || durTicks < 0 ? null : Math.round(durTicks / 20), kind: info.kind, meaning: info.meaning })
  }
  if (Array.isArray(raw)) for (const v of raw) push(v && (v.id ?? v.name), v)
  else if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) push(k, v)
  return out
}
function statusDecision (i = {}) {
  const hp = Math.max(0, Math.min(20, i.hp ?? 20))
  const oxygen = Math.max(0, Math.min(20, i.oxygen ?? 20))
  const effects = normalizeStatusEffects(i.effects)
  const has = n => effects.find(e => e.name === n)
  const bubbles = Math.ceil(oxygen / 2) // HUD air bubbles: 10 bubbles = 20 air = ~15s
  const airSeconds = +(oxygen * 0.75).toFixed(1)
  const canBreatheUnderwater = !!(has('water_breathing') || has('conduit_power'))
  const drownUrgency = canBreatheUnderwater ? 0 : (i.eyeInWater || i.inWater ? +Math.max(0, (16 - oxygen)) .toFixed(2) : 0)
  let urgency = 0; let hpDrainPerSec = 0; let foodDrain = 0; let combatDelta = 0; let miningDelta = 0; let moveDelta = 0; let opportunity = 0
  const advice = []
  for (const e of effects) {
    const info = STATUS_EFFECT_INFO[e.name] || {}
    const lvl = e.level || 1
    const remain = e.durationSec == null ? 1 : Math.min(1, e.durationSec / 60) // expiring effects matter less / windows close
    urgency += (info.urgency || 0) * (0.6 + 0.4 * lvl) * (info.kind === 'harmful' ? 0.7 + 0.3 * remain : 1) // lethal effects stay urgent even when expiring
    hpDrainPerSec += (info.hpDrainPerSec || 0) * lvl
    foodDrain += (info.foodDrain || 0) * lvl
    combatDelta += (info.combat || 0) * lvl; miningDelta += (info.mining || 0) * lvl; moveDelta += (info.move || 0) * lvl
    if (info.kind === 'beneficial' && e.durationSec != null && e.durationSec > 5) opportunity += 0.6
    if (info.kind === 'harmful') advice.push(e.name + ' ' + lvl + (e.durationSec != null ? ' ' + e.durationSec + 's' : '') + ': ' + info.meaning)
  }
  if (has('poison') && hp <= 4) { urgency += 2; advice.push('poison at low hp: it stops at 1 hp but any mob hit kills; shelter and eat') }
  if (has('wither')) advice.push('wither can kill outright: milk/retreat/eat now, do not keep working')
  if (has('hunger')) advice.push('hunger effect drains saturation first: eat cooked food, milk cures it')
  const fireImmune = !!has('fire_resistance')
  const onFire = !!i.onFire && !fireImmune
  if (onFire) { urgency += 6; hpDrainPerSec += 0.5; advice.push('on fire: get to water / stop drop, fire ticks bypass armor') }
  if (i.inLava && !fireImmune) { urgency += 10; hpDrainPerSec += 2; advice.push('in lava: exit immediately, gear burns on death in lava') }
  if (drownUrgency > 0) advice.push('air bubbles ' + bubbles + '/10 (~' + airSeconds + 's): surface or air-pocket before the budget runs out')
  const harmful = effects.filter(e => e.kind === 'harmful')
  const beneficial = effects.filter(e => e.kind === 'beneficial')
  // milk cures ALL effects: worth it when harmful urgency outweighs losing beneficial windows
  const cureValue = harmful.length ? +(urgency - opportunity * 0.8 - (i.hasMilk ? 0 : 1.5)).toFixed(2) : 0
  const vitals = typeof vitalsDecision === 'function' ? vitalsDecision({ hp, food: i.food ?? i.hunger ?? 20, saturation: i.saturation ?? 0 }) : null
  const xpLevel = i.xpLevel ?? 0
  return { hp, oxygen, bubbles, airSeconds, canBreatheUnderwater, drownUrgency, onFire, fireImmune,
    effects, harmful: harmful.map(e => e.name), beneficial: beneficial.map(e => e.name),
    urgency: +urgency.toFixed(2), hpDrainPerSec: +hpDrainPerSec.toFixed(2), foodDrain,
    combatDelta: +combatDelta.toFixed(2), miningDelta: +miningDelta.toFixed(2), moveDelta: +moveDelta.toFixed(2),
    opportunity: +opportunity.toFixed(2), cureValue, hasMilk: !!i.hasMilk,
    vitals, xpLevel, xpDeathLoss: 'death drops at most 100 xp points (~level 7); higher level = more to lose, bank gear before expeditions',
    armorPoints: i.armorPoints ?? null,
    advice,
    summary: 'hp ' + hp + ' hunger ' + (vitals ? vitals.hunger : '?') + ' sat ' + (vitals ? vitals.saturation : '?') + ' air ' + bubbles + '/10 bubbles' + (effects.length ? ' effects ' + effects.map(e => e.name + e.level + (e.durationSec != null ? '(' + e.durationSec + 's)' : '')).join(',') : ' no effects') + (onFire ? ' ON FIRE' : '') + ' statusUrgency ' + urgency.toFixed(1) }
}
function liveStatusDecision () {
  let onFire = false; let inLava = false
  try { const m = bot.entity && bot.entity.metadata; const flags = m && (typeof m[0] === 'number' ? m[0] : (m[0] && m[0].value)); onFire = !!(flags & 0x01) } catch {}
  try { const feet = bot.blockAt(bot.entity.position); const head = bot.blockAt(bot.entity.position.offset(0, 1, 0)); inLava = [feet, head].some(b => b && b.name === 'lava'); if ([feet, head].some(b => b && (b.name === 'fire' || b.name === 'soul_fire'))) onFire = true } catch {}
  const armorPts = { leather_helmet: 1, leather_chestplate: 3, leather_leggings: 2, leather_boots: 1, golden_helmet: 2, golden_chestplate: 5, golden_leggings: 3, golden_boots: 1, chainmail_helmet: 2, chainmail_chestplate: 5, chainmail_leggings: 4, chainmail_boots: 1, iron_helmet: 2, iron_chestplate: 6, iron_leggings: 5, iron_boots: 2, diamond_helmet: 3, diamond_chestplate: 8, diamond_leggings: 6, diamond_boots: 3, netherite_helmet: 3, netherite_chestplate: 8, netherite_leggings: 6, netherite_boots: 3, turtle_helmet: 2 }
  let armorPoints = 0; try { for (const idx of [5, 6, 7, 8]) { const it = bot.inventory.slots[idx]; if (it) armorPoints += armorPts[it.name] || 0 } } catch {}
  return statusDecision({ hp: bot.health, food: bot.food, saturation: bot.foodSaturation ?? 0, oxygen: bot.oxygenLevel ?? 20,
    inWater: typeof physicallyInWater === 'function' ? physicallyInWater() : false, eyeInWater: typeof eyeInWater === 'function' ? eyeInWater() : false,
    effects: bot.entity ? bot.entity.effects : {}, onFire, inLava, hasMilk: typeof count === 'function' ? count('milk_bucket') > 0 : false,
    xpLevel: bot.experience ? bot.experience.level : 0, armorPoints })
}

// TOOL_KNOWLEDGE_V1 (2026-12-16 user: does it know what each tool digs /
// attacks / does?) Block->tool already existed (TOOL_SELECT_V1 registry
// material/harvestTools + lowest sufficient tier) and hunt weapon stats
// existed, but combat equip was a fixed sword-first list (ignoring axe
// damage/shield-disable, sword sweep, cooldown DPS) and special uses
// (shears/hoe/shovel paths, sword cobweb, durability cost of wrong use,
// bow/crossbow/trident range) were not one decision the agent could weigh.
const TOOL_USE_INFO = {
  pickaxe: { blocks: 'stone/ores/metal/concrete/ice-type (mineable/pickaxe)', special: 'harvest tier gates ore drops: wood/gold coal+stone, stone iron/copper/lapis, iron gold/redstone/diamond/emerald, diamond/netherite obsidian+ancient debris', attack: 'weak melee fallback (2-5 dmg), never preferred over sword/axe' },
  axe: { blocks: 'logs/planks/wooden blocks/pumpkin/melon (mineable/axe)', special: 'strip logs, scrape copper/wax; high single-hit damage, can disable a raised shield ~5s', attack: 'highest melee hit (7-10 dmg) but slow cooldown 1.0-1.25s; crit x1.5 one-shots farm animals with stone+' },
  shovel: { blocks: 'dirt/sand/gravel/clay/snow/soul sand (mineable/shovel)', special: 'right-click grass/dirt/mycelium/podzol -> dirt path; extinguishes campfire', attack: 'poor melee, durability wasted fighting' },
  hoe: { blocks: 'leaves/sculk/hay/sponge/shroomlight (mineable/hoe), fastest on leaves', special: 'till dirt/grass into farmland (needs water within 4 for hydration); harvest crops by hand, hoe only for tilling/speed', attack: 'poor melee (1-5 dmg by tier)' },
  sword: { blocks: 'cobweb fast, bamboo; digging anything else is slow and costs 2 durability per block', special: 'sweep attack hits nearby mobs on full-charge ground swings; best sustained DPS (0.625s cooldown)', attack: '4-8 dmg fast cooldown; preferred vs groups and long fights' },
  shears: { blocks: 'leaves/cobweb/vine/wool blocks drop themselves only with shears', special: 'shear sheep (1-3 wool, sheep regrows by eating grass), carve pumpkin, harvest honeycomb, defuse tripwire', attack: 'not a weapon' },
  bow: { blocks: 'none', special: 'draw ~1s for full power (up to ~9-10 dmg crit arrow); needs arrows; useless point-blank/underwater drag', attack: 'ranged: skeletons/creepers/dragon at distance, keep cover between shots' },
  crossbow: { blocks: 'none', special: 'pre-load then instant shot, slower reload than bow, fireworks/multishot/piercing options', attack: 'ranged burst, loaded shot ready before peeking' },
  trident: { blocks: 'none', special: 'throwable melee (8 dmg), loyalty returns it, riptide launches in water/rain, impaling hurts aquatic mobs', attack: 'melee+ranged hybrid, do not throw away without loyalty' },
  shield: { blocks: 'none', special: 'raised shield blocks frontal melee/arrows/most explosion; axe hits can disable it; offhand, must face threat', attack: 'defense only, lower to eat/shoot/swing' },
  flint_and_steel: { blocks: 'none', special: 'light portals/campfires/TNT, burn leaves/webs; fire spreads, never near wooden base', attack: 'ignite mobs only as last resort' },
  fishing_rod: { blocks: 'none', special: 'fish for food/treasure, pull mobs/items toward you', attack: 'knockback/pull utility, no real damage' },
  bucket: { blocks: 'none', special: 'water bucket negates fall/fire/lava and makes obsidian/cobble; lava bucket is fuel (100 smelts) and a weapon', attack: 'lava placement burns, water placement pushes/slows' }
}
const MELEE_STATS = { netherite_axe:{dmg:10,cd:1000}, diamond_axe:{dmg:9,cd:1000}, iron_axe:{dmg:9,cd:1100}, stone_axe:{dmg:9,cd:1250}, golden_axe:{dmg:7,cd:1000}, wooden_axe:{dmg:7,cd:1250}, netherite_sword:{dmg:8,cd:625}, diamond_sword:{dmg:7,cd:625}, iron_sword:{dmg:6,cd:625}, stone_sword:{dmg:5,cd:625}, golden_sword:{dmg:4,cd:625}, wooden_sword:{dmg:4,cd:625}, netherite_pickaxe:{dmg:6,cd:833}, diamond_pickaxe:{dmg:5,cd:833}, iron_pickaxe:{dmg:4,cd:833}, stone_pickaxe:{dmg:3,cd:833}, golden_pickaxe:{dmg:2,cd:833}, wooden_pickaxe:{dmg:2,cd:833}, netherite_shovel:{dmg:6,cd:1000}, diamond_shovel:{dmg:5,cd:1000}, iron_shovel:{dmg:4,cd:1000}, stone_shovel:{dmg:3,cd:1000}, wooden_shovel:{dmg:2,cd:1000}, trident:{dmg:8,cd:909} }
function weaponDecision (invNames, ctx = {}) {
  const hp = ctx.targetHp ?? 20; const count = ctx.targetCount ?? 1
  const cands = [...new Set(invNames || [])].filter(n => MELEE_STATS[n]).map(n => {
    const w = MELEE_STATS[n]; const dps = w.dmg / (w.cd / 1000)
    const hits = Math.max(1, Math.ceil(hp / w.dmg)); const killMs = (hits - 1) * w.cd
    let score = dps * 2 - killMs / 2000
    if (n.endsWith('_sword') && count >= 2) score += 3 + count // sweep vs groups
    if (n.endsWith('_axe') && ctx.shielded) score += 6 // axe disables shields
    if (n.endsWith('_axe') && hp <= w.dmg * 1.5) score += 2 // crit one-shot window
    if (/_pickaxe$|_shovel$/.test(n)) score -= 4 // tools are fallback weapons, durability cost
    return { name: n, dmg: w.dmg, cd: w.cd, dps: Math.round(dps * 10) / 10, hits, killMs, score: Math.round(score * 100) / 100 }
  }).sort((a, b) => b.score - a.score)
  const ranged = (ctx.dist ?? 0) >= 8 && (invNames || []).includes('bow') && (ctx.arrows ?? 0) > 0
    ? { name: 'bow', reason: 'target ' + ctx.dist + ' blocks away with arrows: bow full-draw ~9 dmg from cover beats closing into melee' } : null
  return { best: cands[0] || null, candidates: cands, ranged,
    reason: cands[0] ? cands[0].name + ' ' + cands[0].dmg + 'dmg/' + cands[0].cd + 'ms dps' + cands[0].dps + ' hits' + cands[0].hits + (count >= 2 ? ' (sword sweep valued vs ' + count + ' targets)' : '') + (ctx.shielded ? ' (axe shield-disable valued)' : '') : 'no melee weapon carried; craft sword/axe before fighting' }
}
function toolUseDecision (blockName, material, invNames) {
  const mat = String(material || ''); let category = null
  if (/leaves|wool|cobweb|vine/.test(mat) || /_leaves$|cobweb|_wool$/.test(blockName || '')) category = 'shears'
  else if (mat.includes('mineable/pickaxe') || mat.includes('incorrect_for_wooden_tool')) category = 'pickaxe'
  else if (mat.includes('mineable/axe')) category = 'axe'
  else if (mat.includes('mineable/shovel')) category = 'shovel'
  else if (mat.includes('mineable/hoe')) category = 'hoe'
  const info = category ? TOOL_USE_INFO[category] : null
  return { category, info, carried: category ? (invNames || []).some(n => n === category || n.endsWith('_' + category)) : true,
    reason: info ? blockName + ' wants ' + category + ': ' + info.blocks + '; ' + info.special : (blockName || 'block') + ' hand-ok, no tool speed/drop gain' }
}
// TOOL_ACTION_DECISION_V1 (2026-12-16 user: give the agent tool-use
// knowledge and let IT decide what to do when). Knowing "axe=wood,
// pickaxe=stone" is not enough: with no correct tool the real choice is
// craft now vs retrieve from chest vs gather materials vs hand-dig vs
// defer/skip, and the right answer flips with urgency (escape/oxygen),
// planned blocks, drop loss, craft/travel cost and danger. This returns
// every option with a continuous score + reason; callers/planner weigh
// the ranking, nothing here is a gate. Wrong-category tools are scored
// explicitly: axe on stone = hand speed + durability loss, so dominated.
function toolActionDecision (i = {}) {
  const category = i.category || null
  const blocks = Math.max(1, i.blocks ?? 1)
  const handSec = i.handDigSecPerBlock ?? 7.5
  const toolSec = i.toolDigSecPerBlock ?? 0.6
  const savedSec = blocks * Math.max(0, handSec - toolSec)
  const dropTotal = i.dropLostWithoutTool ? blocks * (i.dropValuePerBlock ?? 3) : 0
  const future = Math.min(i.futureValue ?? 60, 120) // tool stays useful after this job
  const urgency = Math.min(10, Math.max(0, i.urgency ?? 0))
  const danger = Math.min(10, Math.max(0, i.danger ?? 0))
  const gain = savedSec + dropTotal + future * 0.3
  const opts = []
  const add = (id, score, reason, task) => opts.push({ id, task: task || null, score: Math.round(score * 100) / 100, reason })
  if (i.carriedCorrect) add('use-carried', 12 - ((i.durabilityLeft ?? 99) < 5 ? 2 : 0), 'correct ' + category + ' already carried; lowest sufficient tier preserves durability')
  if (i.craftable) add('craft-first', gain / 10 - (i.craftSeconds ?? 12) / 6 - danger * 0.7 + Math.min(blocks, 20) * 0.15,
    'craft ' + category + ' first: saves ~' + Math.round(savedSec) + 's over ' + blocks + ' blocks' + (dropTotal ? ', preserves drops hand-digging would lose' : '') + ', tool reusable; cost ~' + (i.craftSeconds ?? 12) + 's standing/crafting', 'craftChain')
  if (i.chestHasTool) add('retrieve-chest', gain / 10 - (i.chestDist ?? 32) / 18 - danger * 0.5,
    'known chest ' + (i.chestDist ?? '?') + ' blocks away holds a ' + category + '; travel cost vs craft cost', 'chestStore')
  if (!i.craftable && category) add('gather-materials', gain / 16 - (i.materialGap ?? 2) * 1.2 - danger * 0.4 + urgency * 0.2,
    'cannot craft ' + category + ' yet (material gap ' + (i.materialGap ?? '?') + '); gather wood/stone/sticks, then craft', 'gatherWood')
  add('hand-dig', urgency * 1.3 - savedSec / 12 - dropTotal / 8 - (blocks > 4 ? 1.5 : 0),
    'hand-dig now: immediate, no setup' + (dropTotal ? ' but drops are lost without the right tool' : '') + '; ~' + handSec + 's/block vs ~' + toolSec + 's with ' + category)
  if (i.wrongToolName) add('wrong-tool', urgency * 1.3 - savedSec / 12 - dropTotal / 8 - 3,
    i.wrongToolName + ' on ' + (category || 'this') + ' blocks = hand speed, only burns durability; dominated by hand-dig/unequip')
  add('defer-skip', dropTotal / 8 + danger * 0.8 - urgency * 1.6 - Math.min(blocks, 10) * 0.15,
    'defer/skip and record the spot: keeps drops/durability, costs delay; wins when valuable + dangerous + not urgent')
  opts.sort((a, b) => b.score - a.score)
  return { category, options: opts, best: opts[0] || null,
    reason: opts[0] ? opts[0].id + ' (' + opts[0].score + ') over ' + opts.slice(1, 3).map(o => o.id + ' ' + o.score).join(', ') + ': ' + opts[0].reason : 'no tool needed' }
}
function liveToolActionDecision () { // pickaxe is the recurring gap; brief/check surface the ranking
  try {
    if (inv().some(x => x.name.endsWith('_pickaxe'))) return null
    const cobble = countAny(['cobblestone', 'cobbled_deepslate']); const planks = countAny(PLANKS); const logs = countAny(LOGS); const sticks = count('stick')
    const craftable = (cobble >= 3 || planks >= 3 || logs >= 1) && (sticks >= 2 || planks + logs * 4 >= 2)
    let chestHasTool = false; let chestDist = null
    try { for (const c of chestEntriesMerged()) { if (c.contents && Object.keys(c.contents).some(n => n.endsWith('_pickaxe'))) { const d = Math.round(bot.entity.position.distanceTo(new Vec3(c.x, c.y, c.z))); if (chestDist == null || d < chestDist) { chestDist = d; chestHasTool = true } } } } catch {}
    let hostileDist = 99; try { const h = nearestHostile(24); if (h) hostileDist = bot.entity.position.distanceTo(h.position) } catch {}
    const urgency = Math.min(10, (physicallyInWater() && (bot.oxygenLevel ?? 20) <= 12 ? 8 : 0) + (hostileDist < 8 ? 5 : hostileDist < 16 ? 2 : 0) + (bot.health < 8 ? 2 : 0) + (bot.food <= 2 ? 2 : 0))
    const danger = Math.min(10, (hostileDist < 12 ? (12 - hostileDist) * 0.6 : 0) + (isNight() && !isEnclosedNow() ? 2 : 0))
    return toolActionDecision({ category: 'pickaxe', carriedCorrect: false, craftable, craftSeconds: has('crafting_table') ? 8 : 14,
      materialGap: Math.max(0, 3 - Math.max(cobble, planks, logs * 4)) + (sticks >= 2 ? 0 : 1), chestHasTool, chestDist,
      blocks: bot.entity.position.y < 55 ? 16 : 8, handDigSecPerBlock: 7.5, toolDigSecPerBlock: cobble >= 3 ? 0.6 : 1.15,
      dropLostWithoutTool: true, dropValuePerBlock: 3, urgency, danger,
      wrongToolName: bot.heldItem && /_axe$/.test(bot.heldItem.name) ? bot.heldItem.name : null })
  } catch { return null }
}
// TOOL_CRAFT_DECISION_V1 (2026-12-16 user: whether to craft a tool is the
// agent's decision, not hardcoded). Recipe costs/feasibility are game
// rules; everything else is continuous: missing category, durability left,
// planned use, tier unlock, material scarcity/opportunity cost (cobble for
// a pickaxe vs axe, planks for shield vs door), chest alternative, craft
// time, danger/night exposure and hunger delay. Each candidate is scored
// against defer / retrieve-from-chest / gather-materials options, so the
// same missing axe is crafted with surplus cobble, deferred when cobble is
// reserved for the first pickaxe, and a spare pickaxe only wins when the
// carried one is worn or materials are abundant. No fixed craft order.
function craftToolDecision (candidates = [], ctx = {}) {
  const base = { pickaxe: 10, shield: 9, bed: 8, sword: 7, chestplate: 7, axe: 6.5, furnace: 6, leggings: 6, chest: 4.5, door: 4, shovel: 4, shears: 4, boots: 4, helmet: 4, hoe: 3.5, boat: 3, fence: 2 }
  const matWeight = { cobble: 2, planks: 1.5, sticks: 1, iron: 6, leather: 2, wool: 2, logs: 2 }
  const surplus = ctx.surplus || {}
  const danger = Math.min(10, Math.max(0, ctx.danger ?? 0))
  const hunger = ctx.hunger ?? 20; const hp = ctx.hp ?? 20
  const nightExposed = ctx.nightExposed ? 1 : 0
  const maxUse = Math.max(0, ...(candidates || []).map(c => c.useSoon ?? 0))
  const deferScore = Math.round((1 + danger * 0.9 + Math.max(0, 7 - hunger) * 0.55 + nightExposed + (hp < 10 ? 1 : 0) - maxUse * 0.25) * 100) / 100
  const options = [{ id: 'defer', score: deferScore, reason: 'defer crafting: danger ' + danger + ', hunger ' + hunger + (nightExposed ? ', night exposed' : '') + '; revisit when safer/fed or materials are surplus' }]
  const crafts = []
  for (const c of candidates || []) {
    const cat = c.category || c.name
    const owned = c.owned ?? 0; const catOwned = c.categoryOwned ?? owned
    const durFrac = c.bestDurabilityFrac == null ? 1 : Math.min(1, Math.max(0, c.bestDurabilityFrac))
    const needFactor = catOwned === 0 ? 1 : c.spare ? Math.max(0.12, (1 - durFrac) * 0.9) / Math.max(1, catOwned) : Math.max(0.15, 1 - durFrac)
    const need = ((base[cat] ?? 4) + (c.valueBonus ?? 0) + (c.unlockValue ?? 0)) * needFactor
    const use = ((c.useSoon ?? 0) * 1.1 + (c.combatValue ?? 0)) * (catOwned === 0 ? 1 : Math.min(1, needFactor + 0.25))
    let matPenalty = 0; const matNotes = []
    for (const [mat, cost] of Object.entries(c.cost || {})) {
      if (!cost) continue
      const have = surplus[mat] ?? cost
      const pen = (cost / (have + 1)) * (matWeight[mat] ?? 1.5)
      matPenalty += pen; if (pen >= 0.8) matNotes.push(mat + ' scarce (' + have + ' for cost ' + cost + ')')
    }
    const timeRisk = (c.craftSeconds ?? 8) / 10 + danger * 0.55 + nightExposed * 0.8 + Math.max(0, 7 - hunger) * 0.3
    const score = Math.round((need + use - matPenalty - (c.reserveConflict ?? 0) - timeRisk) * 100) / 100
    const reason = (catOwned === 0 ? 'no ' + cat + ' carried' : c.spare ? 'spare ' + cat + ' (best durability ' + Math.round(durFrac * 100) + '%)' : cat + ' replacement (durability ' + Math.round(durFrac * 100) + '%)') +
      ', useSoon ' + (c.useSoon ?? 0) + (matNotes.length ? ', ' + matNotes.join(', ') : ', materials surplus') +
      ((c.reserveConflict ?? 0) > 0 ? ', reserve conflict -' + c.reserveConflict : '')
    if (c.feasible) { crafts.push({ ...c, score, need: Math.round(need * 100) / 100, reason }); options.push({ id: 'craft:' + c.id, name: c.name, score, reason }) } else if (catOwned === 0 || c.spare) {
      const gatherScore = Math.round(((need + use) / 2 - (c.materialGap ?? 2) * 1.1 - danger * 0.4) * 100) / 100
      options.push({ id: 'gather:' + c.id, name: c.name, score: gatherScore, task: 'gatherWood', reason: 'cannot craft ' + c.name + ' yet (gap ' + (c.materialGap ?? '?') + '); gather materials first: ' + reason })
    }
    const chestDist = ctx.chestHas && (ctx.chestHas[c.name] ?? ctx.chestHas[cat])
    if (chestDist != null && catOwned === 0) {
      const rScore = Math.round((need + use - chestDist / 14 - danger * 0.4) * 100) / 100
      options.push({ id: 'retrieve:' + c.id, name: c.name, score: rScore, task: 'chestStore', reason: 'known chest ' + chestDist + ' blocks away holds ' + c.name + '; travel vs craft/material cost' })
    }
  }
  crafts.sort((a, b) => b.score - a.score)
  for (const c of crafts) {
    const retrieve = options.find(o => o.id === 'retrieve:' + c.id)
    c.shouldCraft = c.score > deferScore && !(retrieve && retrieve.score > c.score + 0.5)
    c.retrieveBetter = !!(retrieve && retrieve.score > c.score + 0.5)
  }
  options.sort((a, b) => b.score - a.score)
  return { crafts, options, deferScore, best: options[0] || null,
    reason: options[0] ? options[0].id + ' (' + options[0].score + ') over ' + options.slice(1, 4).map(o => o.id + '=' + o.score).join(', ') + ' vs defer=' + deferScore : 'no craft candidates' }
}
function liveCraftToolDecision (candidates = []) {
  try {
    const names = inv().map(i => i.name)
    const chestHas = {}
    try { for (const c of chestEntriesMerged()) { if (!c.contents) continue; const d = Math.round(bot.entity.position.distanceTo(new Vec3(c.x, c.y, c.z))); for (const n of Object.keys(c.contents)) { if (chestHas[n] == null || d < chestHas[n]) chestHas[n] = d; const cat = toolCategoryOf(n); if (cat && (chestHas[cat] == null || d < chestHas[cat])) chestHas[cat] = d } } } catch {}
    let hostileDist = 99; try { const h = nearestHostile(24); if (h) hostileDist = bot.entity.position.distanceTo(h.position) } catch {}
    const planned = JSON.stringify(memory.planQueue || []).toLowerCase() + ' ' + String(globalThis.__goalLabel || '')
    const enriched = (candidates || []).map(c => {
      const catItems = inv().filter(i => i.name === c.category || i.name.endsWith('_' + c.category) || i.name === c.name)
      const durFracs = catItems.filter(i => i.maxDurability).map(i => Math.max(0, 1 - (i.durabilityUsed || 0) / i.maxDurability))
      let useSoon = c.useSoon ?? 3
      if (/mine|staircase|unstuck|escape/.test(planned) && c.category === 'pickaxe') useSoon = Math.max(useSoon, 8)
      if (/hunt|collectfood|flee|combat/.test(planned) && ['sword', 'shield', 'axe'].includes(c.category)) useSoon = Math.max(useSoon, 7)
      if (/gatherwood|chop/.test(planned) && c.category === 'axe') useSoon = Math.max(useSoon, 7)
      if (/farm/.test(planned) && c.category === 'hoe') useSoon = Math.max(useSoon, 7)
      if (/cook|smelt/.test(planned) && c.category === 'furnace') useSoon = Math.max(useSoon, 8)
      return { ...c, owned: c.owned ?? names.filter(n => n === c.name).length,
        categoryOwned: c.categoryOwned ?? catItems.length,
        bestDurabilityFrac: c.bestDurabilityFrac ?? (durFracs.length ? Math.max(...durFracs) : null), useSoon }
    })
    return craftToolDecision(enriched, {
      surplus: { cobble: countAny(['cobblestone', 'cobbled_deepslate']), planks: countAny(PLANKS), sticks: count('stick'), iron: count('iron_ingot'), leather: count('leather'), wool: inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0), logs: countAny(LOGS) },
      danger: Math.min(10, (hostileDist < 12 ? (12 - hostileDist) * 0.6 : 0) + (bot.health < 10 ? 1.5 : 0)),
      hunger: bot.food, hp: bot.health, nightExposed: isNight() && !isEnclosedNow(), chestHas })
  } catch { return craftToolDecision(candidates, {}) }
}
function toolBriefLine () {
  try { const names = inv().map(i => i.name); const wd = weaponDecision(names, { targetHp: 20, targetCount: 1 })
    const owned = Object.keys(TOOL_USE_INFO).filter(c => names.some(n => n === c || n.endsWith('_' + c)))
    return '- Tool knowledge (TOOL_KNOWLEDGE_V1): pickaxe=stone/ore (tier gates drops), axe=wood + highest hit/shield-disable, shovel=dirt/sand/gravel + paths, hoe=leaves + till farmland, sword=cobweb + sweep/fast DPS (digging with it wastes 2 durability/block), shears=leaves/wool/cobweb drops + shear sheep, bow/crossbow=ranged with arrows, shield=frontal block while raised. Owned categories: ' + (owned.join(',') || 'none') + '; best melee now: ' + wd.reason + '. Block digging already auto-equips the correct lowest sufficient tool and unequips wrong-category tools; weigh durability/speed, not as gates.' + (() => { const ta = liveToolActionDecision(); return ta ? ' No pickaxe carried: tool-action ranking ' + ta.options.map(o => o.id + '=' + o.score).join(' > ') + ' -- ' + ta.reason + '. The agent chooses by urgency/blocks/drop-loss/cost, not a fixed craft-first rule.' : '' })() + '\n' } catch { return '' }
}

function statusBriefLine () {
  try { const st = liveStatusDecision(); return '- Status knowledge (STATUS_KNOWLEDGE_V1, live): ' + st.summary + '; regen=' + (st.vitals ? st.vitals.regen : '?') + ' canSprint=' + (st.vitals ? st.vitals.canSprint : '?') + ' armorPoints=' + st.armorPoints + '/20 xpLevel=' + st.xpLevel + '. Meanings: hunger>=18 slow regen, 20+saturation fast regen, hunger<=6 cannot sprint, 0 starves; air bubbles 10=~15s then drowning damage; poison cannot kill (floor 1hp) but wither/fire/lava can; weakness/mining-fatigue/slowness/blindness make fighting/digging/fleeing much worse; milk cures all effects (also beneficial). ' + (st.advice.length ? 'Now: ' + st.advice.join('; ') + '. ' : '') + 'These scores already feed eat/combat/KB decisions; weigh them, not as gates.\n' } catch { return '' }
}

function buildInfoMemory (now = Date.now()) {
  const pl = memory.places || {}
  const anchors = {}
  for (const [k, v] of Object.entries({ home: pl.home || memory.base, base: memory.base, starterBase: memory.starterBase && memory.starterBase.site, bed: pl.bed || memory.bed, farm: pl.farm || memory.farm, animalPen: pl.animalPen || memory.animalPen, village: pl.village || memory.village, mineEntrance: pl.mineEntrance || memory.mineEntrance, shelter: pl.shelter || memory.shelter, spawn: pl.spawn, respawn: pl.respawn || memory.lastRespawnPos, death: pl.death || memory.lastDeath, respawnChest: pl.respawnChest || memory.respawnChest, tableHome: memory.tableHome, chest: memory.chest })) { const a = _infoAnchor(v); if (a) anchors[k] = a }
  // CHEST_MEMORY_RETRIEVE_V1:合併所有來源箱內容(places/主箱/重生箱/策略存箱),同座標取最新,不因去重丟棄已知內容;附距離
  const _distOf = c => { try { return bot.entity ? Math.round(Math.hypot(c.x - bot.entity.position.x, c.y - bot.entity.position.y, c.z - bot.entity.position.z)) : null } catch { return null } }
  const chests = (typeof chestEntriesMerged === 'function' ? chestEntriesMerged() : []).map(c => ({ x: c.x, y: c.y, z: c.z, contents: c.contents || null, contentsAt: c.contentsAt || null, seenAt: c.seenAt || null, dist: _distOf(c), contentsStale: !c.contents || !(c.contentsAt || c.seenAt) || now - (c.contentsAt || c.seenAt) > 86400000, dimension: c.dimension || 'overworld', source: c.contents ? 'container-open' : 'seen', ..._infoFreshness(c.contentsAt || c.seenAt, 86400000, now) })) // INFO_CACHE_ARCH_V1
  // INFO_RESOURCES_V1:recordPlaceMemory 舊格式 {what,pos:[x,y,z],at} 與新格式 {name,x,y,z,seenAt} 都要讀,
  // 否則資源/動物/危險記錄被 list() 濾掉,資訊記憶看不到(使用者問工作台/村莊/神殿是否包含時查出)。
  const list = (arr, ttl) => { const seen = new Map(); for (const e of (Array.isArray(arr) ? arr : [])) { if (!e) continue; const px = e.x ?? (Array.isArray(e.pos) ? e.pos[0] : null); const py = e.y ?? (Array.isArray(e.pos) ? e.pos[1] : 0); const pz = e.z ?? (Array.isArray(e.pos) ? e.pos[2] : null); if (!Number.isFinite(+px) || !Number.isFinite(+pz)) continue; const seenAt = e.seenAt || e.at || null; const item = { kind: e.kind || e.name || e.what || null, name: e.name || e.what || e.kind || null, x: Math.round(+px), y: Math.round(+py || 0), z: Math.round(+pz), count: e.count ?? null, seenAt, source: e.source || 'scan/event', dimension: e.dimension || 'overworld', stale: !!e.stale || (!!seenAt && now - seenAt > ttl), ..._infoFreshness(seenAt, ttl, now) }; if (seenAt && now - seenAt > ttl * 2) continue; const key = item.name + '@' + item.x + ',' + item.y + ',' + item.z; if (!seen.has(key) || (seenAt || 0) > (seen.get(key).seenAt || 0)) seen.set(key, item) } return [...seen.values()].sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0)).slice(0, 200) }
  const mergeLists = (...arrs) => arrs.flatMap(a => Array.isArray(a) ? a : [])
  // INFO_MEMORY_V2:知道自己有什麼/東西在哪/各種遊戲資訊,隨遊戲動態調整
  let self = null; let inventory = {}; let equipment = {}; let progress = null; let world = null
  try {
    if (typeof bot !== 'undefined' && bot.entity) {
      const pos = bot.entity.position
      self = { pos: [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)], hp: bot.health, food: bot.food, saturation: bot.foodSaturation ?? null, exhaustion: bot.foodExhaustion ?? null, oxygen: bot.oxygenLevel ?? 20, xpLevel: bot.experience ? bot.experience.level : null, xpProgress: bot.experience ? +(bot.experience.progress || 0).toFixed(2) : null, heldItem: bot.heldItem ? bot.heldItem.name : null, dimension: bot.game ? bot.game.dimension : null, goal: typeof currentGoal !== 'undefined' ? currentGoal : null, enclosed: typeof isEnclosedNow === 'function' ? isEnclosedNow() : null, inWater: typeof physicallyInWater === 'function' ? physicallyInWater() : null, onGround: !!(bot.entity && bot.entity.onGround), freeSlots: typeof freeSlots === 'function' ? freeSlots() : null, effects: (() => { try { return liveStatusDecision().effects } catch { return [] } })(), status: (() => { try { const _st = liveStatusDecision(); return { summary: _st.summary, urgency: _st.urgency, bubbles: _st.bubbles, airSeconds: _st.airSeconds, onFire: _st.onFire, harmful: _st.harmful, beneficial: _st.beneficial, cureValue: _st.cureValue, advice: _st.advice } } catch { return null } })(), pendingFurnace: /* STATUS_KNOWLEDGE_V1 interpreted effects, not bare ids */ memory.pendingFurnace ? { x: memory.pendingFurnace.x, y: memory.pendingFurnace.y, z: memory.pendingFurnace.z } : null, discardZones: (memory.discardZones || []).filter(z => !z.until || z.until > Date.now()).length } // INFO_DECISION_V1 self completeness: enclosed/water/ground/freeSlots/effects/pendingFurnace/discardZones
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
      nearby = { hostiles: ents.filter(e => typeof HOSTILES !== 'undefined' && HOSTILES.includes(e.name)).slice(0, 10), animals: ents.filter(e => typeof ANIMALS !== 'undefined' && ANIMALS.includes(e.name)).slice(0, 10), npcs: ents.filter(e => typeof NPC_ENTITIES !== 'undefined' && NPC_ENTITIES.includes(e.name)).slice(0, 10), entities: ents.filter(e => e.name !== 'item').slice(0, 16), blocks: typeof nearbyBlocksCached === 'function' ? nearbyBlocksCached() : null } // ENTITY_PERCEPTION_V1
      tasks = { goal: typeof currentGoal !== 'undefined' ? currentGoal : null, skill: typeof currentSkill !== 'undefined' ? currentSkill : null, queue: typeof taskQueue !== 'undefined' ? taskQueue.map(t => t.id || t) : [], commit: (typeof taskCommit !== 'undefined' && taskCommit) ? { id: taskCommit.id || null, label: taskCommit.label || null, attempt: taskCommit.attempt || null } : null } // INFO_CACHE_V1
      food = typeof foodReserve === 'function' ? foodReserve() : null
      for (const a of Object.values(anchors)) a.dist = Math.round(Math.hypot(a.x - pos.x, a.y - pos.y, a.z - pos.z))
    }
  } catch {}
  const _out = { version: 5, kind: 'info-memory', updatedAt: new Date(now).toISOString(), cache: { architecture: 'INFO_CACHE_ARCH_V1', model: 'write-through events + 20s nearby scan reconciliation + signature diff; atomic file + bak; coalesced flush 250ms/1s, urgent immediate', consistency: 'read-your-writes in-process; newest timestamp wins per coordinate; tombstones block phantom facts; far/unloaded facts kept stale, nearby mismatches pruned; verify on arrival before relying', policy: INFO_CACHE_POLICY, tombstones: ((pl.tombstones)||[]).slice(-50) },
    _schema: { self: 'Position/health/hunger/saturation/exhaustion/oxygen/experience/held item/dimension/goal (VITALS_INFO_V1: live vitals, TTL 5s, signature/event refreshed)', inventory: 'Total backpack items', equipment: 'armor, main/offhand tool durability', progress: 'Advancements/deaths/base stage/milestones', world: 'Day count/time/day-night/weather/biome', anchors: 'home base bed farm mine shelter respawn death chest coordinates + distance', chests: 'Chest coordinates, contents, freshness', resources: 'Resource points such as ores and trees (expire in 7 days)', workstations: 'Workstation coordinates: crafting table/furnace/enchanting table/anvil/brewing stand etc.', structures: 'Coordinates of structure clues such as villages, temples, ruins, strongholds, portals, spawners', crops: 'Crops/berries/sugar cane/melon/pumpkin/hay and other food resource points', water: 'Water source and lava locations (farm/fishing/danger)', animals: 'Animal group locations (expire in 1 hour)', villages: 'Village location (inferred from clustering of villagers/bell/bed/workstations)', dangers: 'Danger points (expire in 1 day)', unreachable: 'Unreachable point (expires in 15 minutes)', stock: 'Total chest inventory', nearby: 'Real-time snapshot of surrounding hostiles, animals, NPCs (villager/wandering_trader/trader_llama/iron_golem), all entities, blocks', tasks: 'Current goal and queue', food: 'Food reserves', recentEffects: 'Just-completed action effects, one entry per domain (food/storage/gear/shelter/base/farm/mining/...), replaced on repeat, TTL-expired, volatile domains cleared on death; not a history log' },
    nearby, tasks, food, recentEffects: actionInfoSummary(now), // ACTION_INFO_CACHE_V1
    note: 'Info memory:what you have (inventory/gear durability), where things are (anchors/chest contents/resources/animals/dangers), progress/advancements, position, time/weather, updated dynamically; experience memory is in memory.json. stale=may be invalid, agent judges before citing.',
    self, inventory, equipment, progress, world,
    anchors, chests,
    resources: list(mergeLists(pl.resources, pl.gathered), 7 * 86400000),
    workstations: list(mergeLists(pl.workstations, (pl.salvage || []).filter(e => /crafting_table|furnace|smoker|enchanting_table|anvil|brewing_stand|grindstone|smithing_table|stonecutter|cartography_table|fletching_table|loom|lectern|composter|cauldron|bell/.test(e.what || e.name || ''))), 30 * 86400000),
    structures: list(pl.structures, 90 * 86400000),
    crops: list(pl.crops, 3 * 86400000),
    water: list(pl.water, 30 * 86400000),
    animals: list(mergeLists(pl.animals, pl.herds), 3600000),
    villages: list(mergeLists(pl.villages, pl.village), 30 * 86400000),
    beds: list(pl.beds, 30 * 86400000),
    containers: list(pl.containers, 30 * 86400000),
    dangers: list(mergeLists(pl.dangers, pl.danger), 86400000),
    unreachable: list(pl.unreachable, 900000),
    stock: { chestContents: (typeof allChestContents === 'function' ? allChestContents() : memory.chestContents) || null, chestAt: memory.chestAt || null, chestKnownContents: chests.filter(c => c.contents).length, chestTotal: chests.length },
    counts: {} }
  _out.counts = { anchors: Object.keys(anchors).length, chests: chests.length, chestsKnownContents: chests.filter(c => c.contents).length, resources: _out.resources.length, workstations: _out.workstations.length, structures: _out.structures.length, crops: _out.crops.length, water: _out.water.length, animals: _out.animals.length, villages: _out.villages.length, beds: _out.beds.length, containers: _out.containers.length, dangers: _out.dangers.length, unreachable: _out.unreachable.length, structuresTotal: _out.structures.length, recentEffects: _out.recentEffects.length } // INFO_CACHE_V1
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
    vitals: [Math.round((bot.health || 0) * 2) / 2, bot.food, Math.round((bot.foodSaturation || 0) * 2) / 2, bot.oxygenLevel ?? 20].join(','), // VITALS_INFO_V1 saturation change refreshes cache
    status: (() => { try { const _st = liveStatusDecision(); return _st.effects.map(e => e.name + e.level + ':' + Math.ceil((e.durationSec || 0) / 10)).join(',') + (_st.onFire ? '|fire' : '') } catch { return '' } })(), // STATUS_KNOWLEDGE_V1 effect/fire change refreshes cache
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
  // INFO_EVENT_MUTATION_V1 (2026-12-15 user: info memory must add/remove/update with actions;
  // breaking a chest/table/bed etc. removes it, placing a new one adds it, immediately)
  bot.on('blockUpdate', (oldB, newB) => { try {
    const pt = (newB && newB.position) || (oldB && oldB.position); if (!pt) return
    const oldName = oldB && oldB.name; const newName = newB && newB.name
    if (typeof infoBlockCategory !== 'function') return
    if (!infoBlockCategory(oldName) && !infoBlockCategory(newName)) return
    if (typeof applyInfoBlockMutation === 'function') applyInfoBlockMutation(oldName, newName, pt)
    touchInfoMemory('block-mutation:' + (oldName || '?') + '->' + (newName || '?'), true)
  } catch {} })
  const _nearEnt = e => { try { return e && e.position && bot.entity && e.position.distanceTo(bot.entity.position) < 48 && (HOSTILES.includes(e.name) || ANIMALS.includes(e.name) || NPC_ENTITIES.includes(e.name)) } catch { return false } } // ENTITY_PERCEPTION_V1
  bot.on('entitySpawn', e => { if (_nearEnt(e)) { try { if (typeof recordPlaceMemory === 'function') recordPlaceMemory(e.name === 'villager' ? 'villages' : (HOSTILES.includes(e.name) ? 'dangers' : (NPC_ENTITIES.includes(e.name) ? 'structures' : 'animals')), e.name, e.position) } catch {} touchInfoMemory('entity:' + e.name) } }) // INFO_EVENT_MUTATION_V1
  bot.on('entityGone', e => { if (_nearEnt(e)) { try { if (typeof forgetPlaceMemoryNear === 'function') forgetPlaceMemoryNear(e.name, e.position, 3) } catch {} touchInfoMemory('entity-gone:' + e.name) } }) // INFO_EVENT_MUTATION_V1
} catch {}
function infoMemorySummary () { const i = syncInfoMemory(); if (!i) return null; const a = Object.entries(i.anchors).map(([k, v]) => k + ' ' + v.x + ',' + v.y + ',' + v.z + (v.stale ? '(stale?)' : '')).join('; '); const fmt = arr => (arr || []).slice(0, 12).map(e => e.name + ' ' + e.x + ',' + e.y + ',' + e.z + (e.stale ? '(stale?)' : '')); return { updatedAt: i.updatedAt, update: i.update || null, self: i.self || null, inventory: i.inventory || {}, equipment: i.equipment || {}, progress: i.progress || null, world: i.world || null, counts: i.counts, anchors: a, chests: i.chests.map(c => c.x + ',' + c.y + ',' + c.z + (c.contents ? ' ' + JSON.stringify(c.contents) : ' contents unknown') + (c.contentsStale ? '(contents may be stale)' : '')), workstations: fmt(i.workstations), structures: fmt(i.structures), crops: fmt(i.crops), water: fmt(i.water), villages: fmt(i.villages), resources: fmt(i.resources), animals: fmt(i.animals), recentEffects: (i.recentEffects || []).slice(0, 8) } } // ACTION_INFO_CACHE_V1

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
  organizeInventory: { requires: 'items in inventory', provides: 'armor worn + category-sorted backpack + merged stacks + hotbar layout + chest deposit/withdraw/tidy (ORGANIZE_V2)' },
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
  chestStore: { requires: 'base chest reachable', provides: 'category deposit/withdraw by keep levels + chest merge/sort tidy + junk cleanup when full (ORGANIZE_V2)' },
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
  bot.on('windowOpen', w => { windowOpenedAt = Date.now(); windowOpenedType = (w && w.type) || ''; log('[window] opened', windowOpenedType) })
  bot.on('windowClose', () => { if (windowOpenedAt) log('[window] Close', windowOpenedType, 'Open', Math.round((Date.now() - windowOpenedAt) / 1000), 's'); windowOpenedAt = 0; windowOpenedType = '' })
} catch {}
async function closeStaleWindow (reason, maxAgeMs = 20000) {
  if (!windowOpenNow() || handUseBusy === 'craftWindow') return false
  const age = windowOpenedAt ? Date.now() - windowOpenedAt : maxAgeMs + 1
  if (age <= maxAgeMs) return false
  log('[window reclaim] timeout not closed', windowOpenedType || (bot.currentWindow && bot.currentWindow.type) || '?', Math.round(age / 1000), 's reason=', reason)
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
// INFO_CACHE_V1 (2026-12-15 user: everything that should be written goes into info memory; it is the cache/temp store)
// Local-only info-backfill.json (never in repo) merges historically leaked chest contents
// recovered from logs, with old timestamps so any newer real opening wins.
let _infoBackfill = null; let _infoBackfillMtime = 0
function infoBackfill () { try { const f = path.join(__dirname, 'info-backfill.json'); const mt = fs.statSync(f).mtimeMs; if (!_infoBackfill || mt !== _infoBackfillMtime) { _infoBackfill = JSON.parse(fs.readFileSync(f, 'utf8')); _infoBackfillMtime = mt } } catch { if (!_infoBackfill) _infoBackfill = {} } return _infoBackfill } // INFO_CACHE_V1 reload on change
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
  if (sd && sd.deposited && sd.contents) { // INFO_CACHE_V1: keep as stale cache even after retrieval; newer openings win by timestamp
    const targets = (Array.isArray(sd.chests) && sd.chests.length ? sd.chests : (sd.chest ? [sd.chest] : []))
    if (targets.length === 1) add(targets[0], sd.contents, sd.at, { strategyDeposit: true })
    else targets.forEach(t => add(t, null, sd.at, { strategyDeposit: true }))
  }
  for (const c of ((typeof infoBackfill === 'function' ? infoBackfill() : {}).chests || [])) add(c, c.contents || null, c.contentsAt || c.seenAt, { backfill: true })
  return [...map.values()].filter(c => !c.removedAt)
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
  e.contents = contents || {}; e.contentsAt = now; e.seenAt = now; e.stale = false; delete e.removedAt
  memory.chest = { x: pos.x, y: pos.y, z: pos.z }; memory.chestContents = contents || {}; memory.chestAt = new Date(now).toISOString()
  saveMemory(); try { touchInfoMemory('chest-contents') } catch {}
}
function recordChestSeen (pos) { // INFO_CACHE_V1: seeing a chest caches its position even before opening
  if (!pos || !Number.isFinite(pos.x)) return
  memory.places = memory.places || {}; memory.places.chests = Array.isArray(memory.places.chests) ? memory.places.chests : []
  let e = memory.places.chests.find(c => c.x === pos.x && c.y === pos.y && c.z === pos.z)
  if (!e) { e = { x: pos.x, y: pos.y, z: pos.z }; memory.places.chests.push(e) }
  e.seenAt = Date.now(); e.stale = false; delete e.removedAt
  try { touchInfoMemory('chest-seen') } catch {}
}
function recordChestRemoved (pos) { // INFO_CACHE_V1: emptied+reclaimed chest must not stay as phantom stock
  const e = ((memory.places && memory.places.chests) || []).find(c => c.x === pos.x && c.y === pos.y && c.z === pos.z)
  if (e) { e.contents = {}; e.contentsAt = Date.now(); e.removedAt = Date.now(); e.stale = true; saveMemory(); try { touchInfoMemory('chest-removed', true) } catch {} }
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
// VITALS_INFO_V1 (2026-12-16 user: are status values like satiety in the info
// cache, and do they directly affect decisions?) Hunger (bot.food) already
// was: info-memory self.food (5s TTL, health-event + signature refresh),
// planner brief self JSON, and local decisions read bot.food live (fresher
// than any cache). The gap was hidden saturation (bot.foodSaturation): not
// in info-memory and ignored by eat/food scoring, so food=18/sat=0 (about to
// drop, no fast regen) looked identical to food=18/sat=18. This pure scorer
// makes saturation a continuous input everywhere hunger already is.
// HUNGER_MECHANICS_V1 (2026-12-16 user example: sprint/walk by hunger,
// starvation damage): basic game rules as continuous decision inputs, not
// policy gates. Mechanics (Java): walk 4.317 b/s, sprint 5.612 (needs
// hunger>6), sprint-jump 7.127, sneak ~1.3, sprint-swim ~3.92; exhaustion
// per block sprint 0.1 / sprint-jump ~0.2 / swim 0.01 / walk+sneak 0, jump
// 0.05, attack/damage 0.1, regen 6 per HP; every 4 exhaustion drains 1
// saturation first, then 1 hunger. Regen: hunger>=18 slow 1HP/4s, hunger=20
// + saturation>0 fast 1HP/0.5s, hunger<18 none. Hunger=0 starves 1HP/4s
// ignoring armor, floor easy=10 / normal=1 / hard=death (unknown difficulty
// is planned as hard). sprintDecision weighs time saved vs exhaustion cost
// and the escape reserve (dropping to hunger<=6 loses sprint entirely), so
// fleeing still sprints, routine travel walks, and near the reserve the
// agent eats or walks instead of spending its last sprint capability.
const HUNGER_MECHANICS = { walkSpeed: 4.317, sprintSpeed: 5.612, sprintJumpSpeed: 7.127, sneakSpeed: 1.3, sprintSwimSpeed: 3.92, swimSpeed: 2.2, exhaustionPerBlock: { walk: 0, sneak: 0, sprint: 0.1, sprintJump: 0.2, swim: 0.01 }, exhaustionPerJump: 0.05, exhaustionPerAttack: 0.1, exhaustionPerDamage: 0.1, exhaustionPerRegenHp: 6, exhaustionPerPoint: 4, starvationHpPerSec: 0.25, starvationFloor: { easy: 10, normal: 1, hard: 0 } }
function hungerMechanicsDecision (i = {}) {
  const hp = Math.max(0, Math.min(20, i.hp ?? 20))
  const hunger = Math.max(0, Math.min(20, i.food ?? i.hunger ?? 20))
  const saturation = Math.max(0, Math.min(hunger, i.saturation ?? 0))
  const canSprint = hunger > 6
  const regenHpPerSec = hunger >= 20 && saturation > 0 ? 2 : hunger >= 18 ? 0.25 : 0
  const starving = hunger <= 0
  const floor = HUNGER_MECHANICS.starvationFloor[i.difficulty] ?? 0 // unknown -> hard
  const starvationSecondsToFloor = starving ? Math.max(0, (hp - floor) / HUNGER_MECHANICS.starvationHpPerSec) : null
  // Points (saturation first) that can be spent before losing sprint / regen / hitting 0.
  const pointsToLoseSprint = Math.max(0, saturation + Math.max(0, hunger - 6))
  const pointsToLoseRegen = Math.max(0, saturation + Math.max(0, hunger - 17))
  const pointsToStarve = saturation + hunger
  const blocks = (pts, per) => per > 0 ? Math.floor(pts * HUNGER_MECHANICS.exhaustionPerPoint / per) : null
  return { canSprint, walkSpeed: HUNGER_MECHANICS.walkSpeed, sprintSpeed: canSprint ? HUNGER_MECHANICS.sprintSpeed : HUNGER_MECHANICS.walkSpeed,
    regenHpPerSec, starving, starvationHpPerSec: starving ? HUNGER_MECHANICS.starvationHpPerSec : 0, starvationFloor: floor,
    starvationSecondsToFloor: starvationSecondsToFloor == null ? null : +starvationSecondsToFloor.toFixed(1),
    sprintBlocksToLoseSprint: blocks(pointsToLoseSprint, HUNGER_MECHANICS.exhaustionPerBlock.sprint),
    sprintBlocksToStarve: blocks(pointsToStarve, HUNGER_MECHANICS.exhaustionPerBlock.sprint),
    sprintJumpBlocksToLoseSprint: blocks(pointsToLoseSprint, HUNGER_MECHANICS.exhaustionPerBlock.sprintJump),
    pointsToLoseSprint: +pointsToLoseSprint.toFixed(2), pointsToLoseRegen: +pointsToLoseRegen.toFixed(2), pointsToStarve: +pointsToStarve.toFixed(2),
    escapeReserve: +Math.max(0, Math.min(1, pointsToLoseSprint / 8)).toFixed(2) }
}
function sprintDecision (i = {}) {
  const m = hungerMechanicsDecision(i)
  const dist = Math.max(0, i.distance ?? 16)
  const urgency = Math.max(0, i.urgency ?? 0) // flee/combat/nightfall weight from caller
  const timeSavedSec = dist / HUNGER_MECHANICS.walkSpeed - dist / HUNGER_MECHANICS.sprintSpeed
  const hungerCost = dist * HUNGER_MECHANICS.exhaustionPerBlock.sprint / HUNGER_MECHANICS.exhaustionPerPoint
  const reserveCost = hungerCost * (2.2 - m.escapeReserve * 1.6) // spending near hunger 7 is expensive
  const score = +(urgency * 3 + timeSavedSec * 0.35 - reserveCost).toFixed(2)
  const sprint = m.canSprint && score > 0
  return { sprint, mode: !m.canSprint ? 'walk (hunger<=6 cannot sprint)' : sprint ? 'sprint' : 'walk (save hunger/escape reserve)',
    score, timeSavedSec: +timeSavedSec.toFixed(2), hungerCost: +hungerCost.toFixed(2), ...m }
}
function vitalsDecision (i = {}) {
  const hp = Math.max(0, Math.min(20, i.hp ?? 20))
  const hunger = Math.max(0, Math.min(20, i.food ?? i.hunger ?? 20))
  const saturation = Math.max(0, Math.min(hunger, i.saturation ?? 0)) // game caps saturation at hunger
  const effectiveSatiety = +(hunger + saturation).toFixed(2) // buffer before hunger bar falls
  const regen = hunger >= 20 && saturation > 0 ? 'fast' : hunger >= 18 ? 'slow' : hunger > 0 ? 'none' : 'starving'
  const canSprint = hunger > 6
  const mechanics = hungerMechanicsDecision(i) // HUNGER_MECHANICS_V1
  // urgency: missing hunger dominates, missing saturation buffer and low hp add;
  // a full saturation buffer genuinely defers eating/foraging.
  const urgency = +((20 - hunger) * 0.45 + Math.max(0, 12 - saturation) * 0.12 + Math.max(0, 16 - hp) * 0.35 + (hunger <= 6 ? 2.5 : 0) + (hunger === 0 ? 3 : 0)).toFixed(2)
  const topUpValue = hunger >= 18 && saturation < 6 ? +((6 - saturation) * 0.3 + Math.max(0, 20 - hp) * 0.1).toFixed(2) : 0
  return { hp, hunger, saturation: +saturation.toFixed(2), effectiveSatiety, regen, canSprint, urgency, topUpValue, mechanics,
    reason: 'hunger ' + hunger + '/20 saturation ' + saturation.toFixed(1) + ' effective ' + effectiveSatiety + ' regen=' + regen + (canSprint ? ' can sprint (' + mechanics.sprintBlocksToLoseSprint + ' sprint-blocks before losing sprint)' : ' cannot sprint, walk only') + (mechanics.starving ? ' STARVING 1HP/4s floor=' + mechanics.starvationFloor + ' ~' + mechanics.starvationSecondsToFloor + 's to floor' : '') }
}
function liveVitals () { return vitalsDecision({ hp: bot.health, food: bot.food, saturation: bot.foodSaturation ?? 0 }) }
function foodReserve () {
  const carryCooked = countAny(COOKED_FOODS)
  const chestCooked = COOKED_FOODS.reduce((a, n) => a + chestCount(n), 0)
  const carryRaw = countAny(RAW_FOOD_ITEMS)
  const chestRaw = RAW_FOOD_ITEMS.reduce((a, n) => a + chestCount(n), 0)
  const seeds = Object.fromEntries(Object.entries(SEED_RESERVE).map(([n, keep]) => [n, { have: count(n), keep, ok: count(n) >= keep }]))
  const deficitCarry = Math.max(0, FOOD_TARGET.carry - carryCooked)
  const deficitChest = Math.max(0, FOOD_TARGET.chest - chestCooked)
  const hunger = typeof bot.food === 'number' ? bot.food : 20
  const vitals = liveVitals() // VITALS_INFO_V1
  const localMineOk = true; const deepMineOk = true // NO_THRESHOLD
  let nextAction = 'food target met, advancing main line'
  if (vitals.urgency >= 6 && carryCooked > 0) nextAction = 'Eat carried cooked food now (' + vitals.reason + '), then replenish'
  else if (vitals.topUpValue >= 1.2 && carryCooked > 1) nextAction = 'Top up saturation with a high-saturation cooked food before a long task (' + vitals.reason + ')'
  else if (carryRaw > 0) nextAction = 'Cook all raw food first, then deposit to regulate'
  else if (deficitCarry > 0 && chestCooked > 0) nextAction = 'Open chest first to replenish carried cooked food to 8'
  else if (deficitCarry > 0) nextAction = 'Hunt/fish/gather/farm to bring carried cooked food to 8'
  else if (deficitChest > 0) nextAction = 'keep gathering and cooking, stash excess cooked food in chest up to 16'
  return { target: { ...FOOD_TARGET }, vitals, hunger: vitals.hunger, saturation: vitals.saturation, satietyUrgency: vitals.urgency, carryCooked, chestCooked, carryRaw, chestRaw,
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
  if (s.hp <= 8 && starving) reasons.push('hp<=8 and no food to heal')
  else if (s.food <= 4 && starving) reasons.push('food<=4 and no food at all')
  else if (s.hp <= 12 && s.food <= 6 && starving) reasons.push('hp<=12+food<=6 and no food, no hope of healing')
  const risks = []
  if (s.nearQuickFood) risks.push('Fast food nearby, eat first')
  if (!s.lowValue && (!s.chestKnown || s.chestDist > 48)) risks.push('Valuables in inventory and chest far, reset may drop gear')
  if (s.hostileNear) risks.push('Hostile nearby')
  if (s.inWater) risks.push('In water')
  // audit1855死亡#76:舊fallback hp<=12或food<=6即eligible,hp12/food20且生牛肉x5仍自殺全裝掉;只准真無任何食物(starving)才重置
  // AUDIT0555_STORE_TRAP_V1: hp7.1/food15 無食即全存重置,重置失敗裸裝困地下 food15->0。
  // 連續效用:重置收益 vs 覓食機會(food高=吃到東西就能回血,不值得全存賭重置);困住無覓食機會時不扣。
  const benefit = (20 - s.hp) * 0.55 + (20 - s.food) * 0.2
  const forageOpp = s.trapped ? 0 : Math.max(0, s.food - 6) * 0.55 + (s.nearQuickFood ? 3 : 0)
  const utility = +(benefit - forageOpp).toFixed(2)
  const eligible = reasons.length > 0 && utility >= 5
  if (reasons.length && !eligible) risks.push('Reset utility ' + utility + ' < forage opportunity (food=' + s.food + '), forage/heal first instead of store-all reset')
  return { eligible, reasons, blockers, risks, utility }
}
// AUDIT0555_STORE_TRAP_V1 純函式:存箱前先驗證重置手段可行,不可行不存(存了鎬就挖不了天花板)
function strategyResetFeasibility (i = {}) {
  const dropNeeded = Math.ceil((i.hp ?? 20) + 3) // 摔傷約 drop-3,需 >= hp
  const clearAbove = i.clearAbove ?? 0
  const pillarBlocks = i.pillarBlocks ?? 0
  // AUDIT0625:可行性必須用存箱後背包判定。depositAllValuables會把鎬也存掉,
  // 06:25實證:hasPickaxe(存前)判定可挖天花板->存箱後徒手挖石柱高只升2格中止裸裝再困。
  // 只有明確保留鎬(retainedPickaxe,存箱保留清單)時挖天花板才算可行。
  const canPillar = clearAbove >= dropNeeded || !!(i.ceilingDiggable && i.retainedPickaxe)
  const feasible = canPillar && pillarBlocks >= Math.min(10, dropNeeded)
  return { feasible, dropNeeded, clearAbove, pillarBlocks,
    reason: feasible ? 'pillar/drop feasible' : (!canPillar ? 'ceiling blocks pillaring and cannot dig through (clearAbove=' + clearAbove + ' dropNeeded=' + dropNeeded + ')' : 'not enough pillar blocks ' + pillarBlocks) }
}
// AUDIT0555_STORE_TRAP_V1 純函式:中止後冷卻+下一步(取回/脫困/覓食),不每分鐘重觸發 store-first
function strategyAbortDecision (i = {}) {
  const attempts = Math.max(1, i.attempts || 1)
  const cooldownMs = Math.min(1800000, 600000 * attempts) // 10分起,連敗拉長,上限30分
  const nextAction = i.retrievePending ? 'retrieve_or_dig_to_chest' : (i.trapped ? 'escape_underground' : 'forage')
  return { cooldownMs, nextAction, reason: i.reason || 'aborted' }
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
  const reason = 'Supply value' + value.toFixed(1) + ' nearest chest' + (chestDist >= 999 ? 'none' : Math.round(chestDist) + ' blocks') +
    ' can place chest nearby=' + !!s.canPlaceChest + ' hp=' + hp + ' enemy distance=' + (hostileDist >= 999 ? 'none' : Math.round(hostileDist)) +
    ' utility stashing' + utilities.store_nearest + '/place chest' + utilities.place_chest + '/skip' + utilities.skip_low + '/abort' + utilities.abort_no_store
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
  log('[food check]', task, kind === 'deep' ? 'Deep mining/expedition' : 'Mining', 'Cooked food on hand', r.carryCooked + '/' + FOOD_TARGET.carry,
    'Chest cooked food', r.chestCooked + '/' + FOOD_TARGET.chest, 'Raw food', r.carryRaw, 'Satiety', bot.food,
    'NO_THRESHOLD info for agent judgment, does not block mining')
  return r
}
// MINE_RESTOCK_V1 (danmaku arch 2026-12-16): hunger 2, zero carried cooked
// food, chest cooked 7, overloaded pack, yet staircaseMine kept running and
// the goal thrashed mining<->shelter. foodGateLog only logged (NO_THRESHOLD)
// and nightRoutine dispatched mining without pricing satiety or the chest
// restock path. Continuous tradeoff, not a gate: satiety urgency x restock
// feasibility (chest distance/cooling, carried cooked, raw to cook) x pack
// excess vs mining value discounted by urgency and empty hands. No feasible
// restock path -> mining continues; the agent still judges via scores in log.
function mineRestockDecision (i = {}) {
  const urgency = Math.max(0, i.urgency ?? 0)
  const urgencyNorm = Math.min(1, urgency / 12)
  const chestDist = i.chestDist ?? 32
  let path = 0; let pathKind = 'none'
  if ((i.carryCooked || 0) > 0) { path = 0.95; pathKind = 'eat-carried' }
  if ((i.chestCooked || 0) > 0) {
    const chestPath = Math.exp(-Math.max(0, chestDist) / 120) * (i.chestCooling ? 0.2 : 1)
    if (chestPath > path) { path = chestPath; pathKind = 'chest-restock' }
  }
  if (path === 0 && (i.carryRaw || 0) > 0) { path = 0.75; pathKind = 'cook-raw' }
  const excessBoost = 1 + Math.min(0.3, Math.max(0, i.storageExcess || 0) / 400)
  const restockScore = urgencyNorm * path * excessBoost + ((i.carryCooked || 0) === 0 && (i.chestCooked || 0) > 0 ? 0.15 * urgencyNorm * path : 0)
  const mineScore = 0.65 * Math.exp(-urgency / 7) * ((i.carryCooked || 0) > 0 ? 1 : 0.55)
  return { action: path > 0 && restockScore > mineScore ? 'restock' : 'mine', pathKind, restockScore: +restockScore.toFixed(3), mineScore: +mineScore.toFixed(3), urgency }
}
function mineRestockDecisionNow () {
  const r = foodReserve()
  let chestDist = 32
  try { const _kc = knownCookedChestNow(); if (_kc) chestDist = _kc.dist; else if (memory.chest && bot.entity) chestDist = bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) } catch {} // HOME_FOOD_RETURN_V1 price the chest that actually holds cooked food
  let chestCooling = false
  try { chestCooling = taskCooling('chestStore') } catch {}
  return { ...mineRestockDecision({ urgency: r.satietyUrgency, carryCooked: r.carryCooked, chestCooked: r.chestCooked, carryRaw: r.carryRaw, storageExcess: storageExcess(), chestDist, chestCooling }), carryCooked: r.carryCooked, chestCooked: r.chestCooked, chestDist: Math.round(chestDist) }
}
// HOME_FOOD_RETURN_V1 (2026-12-16 user: go home for food before starving):
// hunger 1, zero carried food, cooked beef x4 in the known chest 113 blocks
// away underground -- yet chestStore chopped trees/explored underground.
// Root causes: chestFeasible() only counted a chest within 64 blocks (or
// wood to craft one), so it gatherLogs() first; findBaseChest() only
// travelled when switching to a *different* chest, and the memory.chest
// branch fell through at >=64 blocks to crafting a new chest. A known
// cooked-food chest is a home to return to at any sane distance: continuous
// return-vs-stay score (urgency x food value x travel decay vs night/hostile
// stay value), no hard hunger/distance gate.
function homeFoodReturnDecision (i = {}) {
  const urgency = Math.max(0, i.urgency ?? 0)
  const need = Math.min(1, urgency / 12)
  const carry = i.carryCooked || 0
  const chestCooked = i.chestCooked || 0
  const dist = i.chestDist ?? 999
  if (chestCooked <= 0 || carry >= 4) return { action: 'none', returnScore: 0, stayScore: 0, urgency }
  const travel = Math.exp(-Math.max(0, dist) / 160)
  const foodValue = Math.min(1, chestCooked / 4)
  const returnScore = need * (0.35 + 0.65 * travel) * foodValue * (1 - carry / 8) + (carry === 0 ? 0.18 * need : 0)
  const hostile = i.hostileDist ?? 999
  const stayScore = 0.32 * (i.mustShelter ? 1 : 0.25) + (hostile < 24 ? 0.35 * (1 - hostile / 24) : 0) + ((i.hp ?? 20) <= 6 ? 0.15 : 0)
  return { action: returnScore > stayScore ? 'return' : 'defer', returnScore: +returnScore.toFixed(3), stayScore: +stayScore.toFixed(3), urgency }
}
function knownCookedChestNow () {
  try {
    const r = foodReserve()
    let mustShelter = false; try { mustShelter = !!nightRisk().mustShelter } catch {}
    let hostileDist = 999; try { const h = nearestHostile(32); if (h) hostileDist = bot.entity.position.distanceTo(h.position) } catch {}
    let best = null
    for (const c of chestEntriesMerged()) {
      if (!c.contents) continue
      const cooked = COOKED_FOODS.reduce((a, n) => a + (c.contents[n] || 0), 0)
      if (cooked <= 0) continue
      const dist = bot.entity.position.distanceTo(new Vec3(c.x, c.y, c.z))
      const dec = homeFoodReturnDecision({ urgency: r.satietyUrgency, carryCooked: r.carryCooked, chestCooked: cooked, chestDist: dist, mustShelter, hp: bot.health, hostileDist })
      const cand = { x: c.x, y: c.y, z: c.z, cooked, dist: Math.round(dist), ...dec }
      if (!best || cand.returnScore > best.returnScore || (cand.returnScore === best.returnScore && cand.dist < best.dist)) best = cand
    }
    return best
  } catch { return null }
}
const MINE_RESTOCK_TASKS = new Set(['staircaseMine', 'mineIron', 'mineCoal', 'mineStone'])
function storageExcess () { // 身上多餘物資量:超過保留量就該存箱,死亡不全失;ORGANIZE_V2含重複裝備/工作站/種子/羊毛/生食/貴重
  let excess = Math.max(0, count('cobblestone') - 32) + Math.max(0, count('dirt') - 16) +
    Math.max(0, countAny(LOGS) - 12) + Math.max(0, countAny(PLANKS) - 24) +
    Math.max(0, count('coal') - 16) + Math.max(0, count('charcoal') - 16) + Math.max(0, count('torch') - 16) +
    countAny(['gravel','granite','andesite','diorite','tuff']) + Math.max(0, count('raw_iron') - 6) +
    Math.max(0, count('raw_copper') - 16) + Math.max(0, count('copper_ingot') - 16) + // ORGANIZE_NIGHT_CHEST_V1:粗銅100不計超額,存箱觸發低估
    Math.max(0, count('iron_ingot') - 6) + Math.max(0, countAny(RAW_FOOD_ITEMS) - 4) +
    Math.max(0, count('wheat_seeds') - 16) + Math.max(0, count('stick') - 16) +
    countAny(['diamond','emerald','gold_ingot','raw_gold','lapis_lazuli','redstone','ancient_debris','netherite_ingot','ender_pearl','blaze_rod','enchanted_book']) * 4
  try {
    const fam = {}
    for (const it of inv()) {
      const m = it.name.match(/_(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots)$/)
      const f = m ? m[1] : (['shield','bow','crossbow','crafting_table','furnace','chest','bucket'].includes(it.name) ? it.name : null)
      if (f) fam[f] = (fam[f] || 0) + it.count
      if (it.name.endsWith('_wool')) fam.wool = (fam.wool || 0) + it.count
      if (it.name.endsWith('_bed')) fam.bed = (fam.bed || 0) + it.count
      if (it.name.endsWith('_boat') || it.name.endsWith('_raft')) fam.boat = (fam.boat || 0) + it.count
    }
    for (const [f, n] of Object.entries(fam)) excess += Math.max(0, n - (f === 'wool' ? 6 : 1)) * 4
  } catch {}
  return excess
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
    const _hf = knownCookedChestNow(); if (_hf && _hf.action === 'return') return true // HOME_FOOD_RETURN_V1 known cooked-food chest is reachable home, do not chop trees first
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
  let next = 'Main-line advance'
  if (!has('stone_pickaxe')) next = 'wooden pickaxe first -> 3 cobblestone -> stone pickaxe, do not queue iron mining'
  else if (excess >= 32) next = 'Store excess supplies in chest before going out/mining'
  else if (typeof freeSlots === 'function' && freeSlots() <= 6) next = 'organize inventory, keep at least 6 free slots'
  else if (!anchors.bed && !carryKit.bed && typeof bedOpportunity === 'function' && bedOpportunity().ok) next = 'Opportunistic bed:' + bedOpportunity().reason
  else if (!anchors.chest && !carryKit.chest) next = 'make chest from 8 planks beside bed/furnace to store supplies'
  else if (carryKit.torch < 8) next = 'Burn charcoal, top torches up to 16'
  else if (carryKit.food < 8 || carryKit.chestFood < 16) next = 'Core standing collectFood:8 cooked food on hand + 16 in chest'
  return { anchors, carryKit, freeSlots: typeof freeSlots === 'function' ? freeSlots() : null,
    storageExcess: excess, pickDurability: dur('stone_pickaxe') ?? dur('iron_pickaxe'),
    swordDurability: dur('stone_sword') ?? dur('iron_sword'), nextBasicAction: next,
    axes: 'X east+ Z south+ Y up, sunrise east, sunset west' }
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
    next: phase === 'first_food_4' ? 'Gather 4 cooked food carried first, do not delay bed and shelter for 16 in chest'
      : phase === 'storage' ? 'make chest beside bed for excess supplies and backups'
      : phase === 'starter_base' ? 'Finish small safe base:walls/door/lighting/chest/furnace/crafting table (bed only if convenient)'
      : 'living circle established, keep cooked food: 4 on hand + 8 in chest' }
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
  const phase = risk.level === 'spawn' || risk.level === 'hostile' ? 'Mob-spawn darkness: sleep/work sealed' : risk.level === 'return' ? 'Reserve time to return to shelter' : risk.level === 'dusk' ? 'Dusk light safe, continue work' : tod < 1000 ? 'Dawn organizing' : tod < 6000 ? 'morning gathering and building' : 'Afternoon gather/farm/reserve'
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
  const stage = !has('stone_pickaxe') ? 'Make stone tools' : !baseReady ? 'safe base' : !foodSecure ? 'Food self-sufficiency' : !ironGearDone() ? 'Iron shield iron armor' : !has('diamond_pickaxe') ? 'diamonds and enchanting' : 'Nether and End preparation'
  let next = 'Advance by main-line milestones; only expedition when gear/food reserves meet targets'
  if (risk.nightTradeoff && risk.nightTradeoff.choice !== 'continue' && anchor.pos) next = 'Night tradeoff choice' + risk.nightTradeoff.choice + '(' + risk.nightTradeoff.reason + '): return' + anchor.kind + 'Anchor(' + anchor.dist + 'blocks) cook, deposit, sleep in bed or seal hole'
  else if (anchor.tooFarForOpening) next = 'From anchor' + anchor.dist + ' blocks and no bed/base: return to living area first, do not expand further'
  else if (!has('stone_pickaxe')) next = 'Chop 8-12 logs for crafting table/wooden pickaxe, mine cobblestone to upgrade to stone pickaxe/axe/sword and furnace'
  else if (!bed && bedOpportunity().ok) next = 'bed opportunity:' + bedOpportunity().reason + ',opportunistically make bed and set respawn'
  else if (!bed && !chest) next = 'No bed, do not seek sheep:sealed shelter + torches overnight, chest/food/base first' // BED_OPPORTUNISTIC_V1
  else if (!chest) next = 'Make chest by bed and furnace, store surplus supplies and backup tools/food'
  else if (!baseReady && starterFails >= 3) next = 'base failing repeatedly, pause building to diagnose site/materials/missing sheep, replenish bed, food, storage, then resume, do not abandon and change area'
  else if (!baseReady && buildOk) next = 'By day build a small safe base: walls, door, lighting, bed, chest, furnace, crafting table all present'
  else if (!foodSecure) next = 'Core resident collectFood: cooked food carried' + reserve.carryCooked + '/8 chest' + reserve.chestCooked + '/16,' + reserve.nextAction
  else if (!ironGearDone()) next = ironReady() ? 'safely mine and smelt iron: shield->iron pickaxe->iron armor, return to base in batches to stash' : 'Restock torches food HP then mine iron, do not adventure in deep cave without armor'
  else if (!backupReady) next = 'Base chest backs up food/tools/torches/blocks, fast recovery after death'
  else if (!memory.farm) next = 'Expand small farm and animal pen, explore after food is renewable'
  else if (!has('diamond_pickaxe')) next = 'only stair-mine deep for diamonds once iron armor, shield, food, and torches are ready, return to base to enchant'
  return { bedOpportunity: bedOpportunity(), bedHome: bedHomeInfo(), homeBuild: (() => { try { return homeBuildInfo() } catch { return null } })(), // HOME_BUILD_V1 exploreGate: exploreGateDecision(exploreGateSnapshot('filler', false)), envTaskScores: envTaskScores(), style: 'regular_playthrough_not_speedrun', // ENV_SCORE_V1 stage, phase, tod, nightRisk: risk, near, bed, chest, food, foodReserve: reserve, openingGate, anchor, starterFails, baseReady, foodSecure, armorPieces, backupReady, buildOk, exploreOk, deepMineOk, returnHome, nextDecision: next,
    routine: 'Gather/build/farm by day; at dusk while light prevents spawns, keep working and reserve time to return to shelter; in true spawn darkness sleep in bed or work in sealed base; before each expedition check HP/food/torches/gear/backups and return time' }
}
// 依當前狀態同步預排未來 4 步（純判斷、零等待）；執行中由定時器持續刷新
function planQueue () { // FOOD_CORE_V1 planQueue
  try {
    const q = []
    const push = (id, label, tool) => { if (!q.some(t => t.id === id)) q.push({ id, label, tool: tool || [] }) } // NO_THRESHOLD
    const reserve = foodReserve()
    const _rQ = nightRisk(); if (_rQ.nightTradeoff && _rQ.nightTradeoff.choice !== 'continue' && (_rQ.surfaceSpawn || _rQ.leadWindow || _rQ.deepDark || isNight())) { // NIGHT_TRADEOFF_V1:佇列跟隨agent夜間選擇,床/物資本身不強制切夜間佇列
      if (_rQ.nightTradeoff.choice === 'sleep') push('sleep', 'Night tradeoff: choose to sleep in bed to skip night and set respawn point', [])
      else push('nightShelter', 'Night tradeoff chooses shelter: seal/return to base first, then work', ['stone_sword'])
      if (reserve.carryRaw > 0 && chooseFuel(1)[0]) push('cookFood', 'At night cook all raw food inside shelter', []) // RAW_EAT_V1 無燃料不排cookFood迴圈,餓時生食效用判斷直接吃
      if (needsStorage() || reserve.carryCooked > FOOD_TARGET.carry || (reserve.deficitCarry > 0 && reserve.chestCooked > 0)) push('chestStore', 'shelter chest balances cooked food and excess supplies', [])
      if (reserve.satietyUrgency >= 6) push('eat', 'Eat restocked cooked food before night mining (satiety urgency ' + reserve.satietyUrgency + ')', []) // DANMAKU_ARCH:上岸後目標切挖礦卻未排進食,開箱補給後先吃再挖
      if (memory.farm && _rQ.enclosed && bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)) <= 24) push('farmCycle', 'Sealed base night farming', ['stone_hoe']) // audit2225:臨時封洞≠基地,農場174格外夜間排farmCycle挖穿庇護外出致死亡#89;與nightWork baseDist<=24一致
      { const nmQ = nightMine(); if (nmQ.ok) push('staircaseMine', 'Underground mining inside shelter:' + nmQ.reason, ['stone_pickaxe','wooden_pickaxe']) }
      push('organizeInventory', 'Organize backpack inside shelter', [])
      return q.slice(0, 4)
    }
    const ho0 = humanOpeningDecision(); const gate0 = ho0.openingGate; // BEGINNER_VIDEO_OPENING_V1 planQueue

    if (bot.health <= 6) { push('returnBase', 'hp<=6 survival retreat to bed', []); push('eat', 'Eat to heal', []); push('chestStore', 'Base chest: take cooked food, top up to 8', []); push('collectFood', 'Restock food after safe', ['stone_sword']); return q } // BOLD 低血撤退10->6
    { const _org = (typeof organizeFragmentation === 'function') ? organizeFragmentation(bot.inventory.slots) : null // ORGANIZE_V2 碎片化評分觸發整理(連續資訊)
      if (_org && (_org.free <= 6 || _org.score >= 34)) push(needsStorage() ? 'chestStore' : 'organizeInventory',
        (needsStorage() ? 'stash in chest, organize supplies' : 'organize backpack') + ' fragmentation ' + _org.score + ': ' + _org.reason, []) }
    { const _rc = respawnChestInfo(); if (_rc.score >= 55) push('respawnChest', 'Respawn-point supply chest:' + _rc.reason, []) } // RESPAWN_CHEST_V1 機會評分排入,agent/planner可改判,非許可門檻
    { const _rs = reserveStock(); if (_rs.top && _rs.top.score >= 42 && has('stone_pickaxe')) push(_rs.top.task, 'material prep gap:' + _rs.reason, ['stone_pickaxe','stone_axe','stone_sword']); if (_rs.depositScore >= 24 && chestFeasible()) push('chestStore', 'Material prep chest-storage adjustment:' + _rs.summary, []) } // RESERVE_STOCK_V1缺口評分排入佇列,非01門檻
    if (!memory.bed && (inv().some(i => i.name.endsWith('_bed')) || bedHomeInfo().action === 'craft_then_place')) push('getWoolBed', 'has bed/wool: weigh returning to starterBase/home to place bed, sleep, set respawn, record places.bed', []) // BED_HOME_V1
    const hasPick = inv().some(i => i.name.endsWith('_pickaxe')) // CRAFT_PICKAXE_FIRST_V1 any tier counts
    if (!hasPick) { push('gatherWood', 'Chop tree', ['stone_axe']); push('craftChain', 'Craft wooden pickaxe', []); push('mineStone', 'Dig stone', ['wooden_pickaxe']); push('collectFood', 'Collect food opportunistically', ['stone_sword']) }
    else if (!has('stone_pickaxe')) { push('mineStone', 'Dig stone', ['wooden_pickaxe']); push('craftChain', 'craft stone tools/furnace', []); push('collectFood', 'Collect food (4 carried + 8 in chest)', ['stone_sword']) }
    else if (!has('stone_sword')) { push('craftChain', 'Craft stone sword/furnace', []); push('collectFood', 'Collect food (4 carried + 8 in chest)', ['stone_sword']) }
    else if (!gate0.openingComplete && reserve.carryCooked >= gate0.foodTargetCarry) {
      // 初學者節奏:身上4熟食後先床/小庇護/箱子/基地,不被8+16庫存拖住
      const wool0 = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      if (!ho0.bed && (ho0.near.sheep || wool0 >= 3)) { push('getWoolBed', 'Opportunistic sheep first, make bed and set respawn', ['stone_sword']); push('chestStore', 'Deposit backup by bed', []); push('collectFood', 'replenish food en route', ['stone_sword']) }
      else if (!(memory.starterBase && memory.starterBase.done) && ho0.buildOk) { push('starterBase', 'Small safe base: walls door lighting bed chest', ['stone_sword']); push('getWoolBed', 'Handy bed after base (only if sheep available)', ['stone_sword']); push('chestStore', 'Chest-storage backup', []); push('collectFood', 'Keep 4+ cooked food on hand', ['stone_sword']) }
      else if (!ho0.bed) { push('getWoolBed', 'Handy bed (only if sheep available)', ['stone_sword']); push('scanVillage', 'sweep village beds/food', []); push('collectFood', 'Keep 4+ cooked food on hand', ['stone_sword']); push('chestStore', 'Chest-storage backup', []) }
      else if (!ho0.chest) { push('chestStore', 'make chest beside bed for backups', []); push('collectFood', 'Keep 4+ cooked food on hand', ['stone_sword']) }
      else { push('starterBase', 'Finish small base then stock 8+16', ['stone_sword']); push('collectFood', 'Keep 4+ cooked food on hand', ['stone_sword']) }
    }
    else if (!reserve.secure) {
      // 核心常駐:先烹飪/開箱調節,再狩獵釣魚採集農耕畜牧;食物未達標不排挖礦遠征
      if (reserve.carryRaw > 0 && chooseFuel(1)[0]) push('cookFood', 'Cook all raw food', []) // RAW_EAT_V1 無燃料先補燃料/直接吃,不迴圈
      if (reserve.deficitCarry > 0 && reserve.chestCooked > 0) push('chestStore', 'open chest, top up carried cooked food to 8', [])
      push('collectFood', 'Core resident collect food carried' + reserve.carryCooked + '/8 chest' + reserve.chestCooked + '/16', ['stone_sword'])
      { const _hb = (() => { try { return homeBuildInfo() } catch { return null } })(); if (_hb && ['build_home', 'gather_materials'].includes(_hb.action)) push('starterBase', 'Build house tradeoff' + _hb.score + ':' + _hb.reason, ['stone_sword']) } // HOME_BUILD_V1 熟食未滿也依權衡蓋家,不被食物佇列永久擠掉
      if (!ironGearDone()) push('mineIron', 'NO_THRESHOLD mine iron in parallel to advance main line', ['stone_pickaxe'])
      if (memory.farm) push('farmCycle', 'Harvest farm, replant, keep seeds', ['stone_hoe'])
      else push('farmStart', 'Build farm gradually, keep seeds', ['stone_hoe'])
      if (!memory.animalPen) push('animalPen', 'Gradually build animal pen and keep breeding stock', PLANKS.map(n => n.replace('_planks', '_fence')))
      else push('breedAnimals', 'Breed livestock (keep feed)', [])
      if (reserve.carryCooked > 4 || storageExcess() > 0) push('chestStore', 'Deposit excess cooked food in chest down to 8', []) // audit-0225: no surplus -> no-op commit blocked planner plans
    }
    else if (needsStorage() && bot.health >= 6) { push('chestStore', 'chest stores excess cobblestone, wood, food, tools', []); if (foodExpeditionOk('mine')) push('mineIron', 'Food check passed, open-air/staircase mine iron', ['stone_pickaxe']); push('smeltIron', 'Smelt raw iron to make shield', []) }
    else if (!ironGearDone() && ironReady()) { // BOLD 挖鐵不再被食物庫存門擋
      if (count('iron_ingot') >= 1) push('craftIronGear', 'iron ingots first for shield/iron gear', [])
      else if (count('raw_iron') >= 1) push('smeltIron', 'Smelt raw iron', [])
      else push('mineIron', 'Food check passed, surface iron ore/staircase iron mining', ['stone_pickaxe'])
      push('smeltIron', 'Smelt raw iron', []); push('craftIronGear', 'Shield-first iron gear', []); push('collectFood', 'replenish food stock on return', ['stone_sword'])
    }
    else if (!ironGearDone() && has('stone_pickaxe') && bot.health >= 12 && count('torch') < 4) { push('mineCoal', 'Mine coal for torches (iron-mining prerequisite)', ['stone_pickaxe']); push('craftTorches', 'Craft torches', []); push('collectFood', 'Restock food, then mine iron', ['stone_sword']) }
    else if (!(memory.starterBase && memory.starterBase.done)) { const ho = humanOpeningDecision(); if (ho.near.sheep && !ho.bed) { push('getWoolBed', 'sheep en route, make bed first', ['stone_sword']); push('collectFood', 'Collect food opportunistically', ['stone_sword']) } else if (ho.buildOk) { push('starterBase', 'Build safe base by day', ['stone_sword']); push('collectFood', 'Collect food reserves', ['stone_sword']); push('getWoolBed', 'Handy bed (only if sheep available)', ['stone_sword']) } else { push('getWoolBed', 'sealed shelter (can spend night without bed)', ['stone_sword']); push('collectFood', 'Food reserves', ['stone_sword']); push('scanVillage', 'sweep village beds/food', []); push('chestStore', 'Store backup in chest before exploring', ['stone_sword']) } }
    else if (!memory.bed && bedOpportunity().ok) { push('getWoolBed', 'Handy bed (only if sheep available)', ['stone_sword']); push('collectFood', 'Collect food', ['stone_sword']); push('starterBase', 'small shelter/base before exploration', ['stone_sword']); push('chestStore', 'Chest-storage backup', []) }    else if (!has('iron_pickaxe') || !has('iron_sword') || !has('shield')) {
      if (count('iron_ingot') >= 1) push('craftIronGear', 'craft available iron gear first', [])
      else if (count('raw_iron') >= 3) push('smeltIron', 'Smelt first to break through to iron gear', [])
      else if (!foodExpeditionOk('mine')) push('collectFood', 'food check failed, replenish stock first', ['stone_sword'])
      else if (count('raw_iron') + count('iron_ingot') < 6) push('staircaseMine', 'food check passed, stair tunnel to mine iron', ['stone_pickaxe'])
      else if (!has('furnace')) push('craftChain', 'craft furnace', [])
      else if (count('iron_ingot') < 6 && has('raw_iron')) push('smeltIron', 'Smelt raw iron', [])
      else push('craftIronGear', 'craft iron pickaxe/iron sword/shield', [])
      push('smeltIron', 'Smelt raw iron', []); push('craftIronGear', 'craft iron pickaxe/iron sword/shield', []); push('collectFood', 'maintain food 8+16', ['stone_sword'])
    } else {
      if (!memory.farm) push('farmStart', 'build wheat farm, keep seeds', ['stone_hoe'])
      else push('farmCycle', 'Farm harvest and replant', ['stone_hoe'])
      if (!memory.animalPen) push('animalPen', 'Build animal pen and keep breeding stock', PLANKS.map(n => n.replace('_planks', '_fence')))
      else push('breedAnimals', 'Breed livestock', [])
      push('collectFood', 'maintain food 8+16', ['stone_sword'])
      if (!memory.treehouse) push('treehouse', 'Treehouse main structure', PLANKS)
      if (exploreGate('filler', 'planQueue').ok) push('explore', 'living circle established, filling with short-range exploration', ['iron_sword', 'stone_sword']) // EXPLORE_DEPRIORITIZE_V1:最低優先填充
      else { push('chestStore', 'Deposit and organize living area', []); push('craftTorches', 'Add torches to light base', []) }
    }
    return q.slice(0, 4)
  } catch { return taskQueue }
}
function refreshQueue (reason) {
  const _prevHead = taskQueue[0] && taskQueue[0].id // GOAL_HYSTERESIS_V2 incumbent next-up
  taskQueue = applyDbDecisionBias(planQueue()) // DB_DECISION_WIRING_V1
  if (!taskCommit && _prevHead) {
    const _cooling = taskQueue.filter(t => { try { return taskCooling(t.id) } catch { return false } }).map(t => t.id)
    const _hold = goalQueueHysteresisDecision(_prevHead, taskQueue, { now: Date.now(), headSince: globalThis.__queueHeadSince || 0, coolingIds: _cooling })
    if (_hold.held) { if (globalThis.__queueHoldLog !== _prevHead + '>' + taskQueue[0].id) { globalThis.__queueHoldLog = _prevHead + '>' + taskQueue[0].id; log('[goal hysteresis] GOAL_HYSTERESIS_V2 queue head held', _prevHead, 'over', taskQueue[0].id, '(switching cost, incumbent still viable)') } taskQueue = _hold.ordered }
  }
  if ((taskQueue[0] && taskQueue[0].id) !== _prevHead) globalThis.__queueHeadSince = Date.now()
  // EXPLORE_DEPRIORITIZE_V1:佇列中探索任務未過閘門即清除,不讓舊計畫把bot帶去漂移
  // NO_THRESHOLD:佇列不因探索/床閘門清除
  const pin = taskCommit || duePendingCommit() // RAW_EAT_V1 缺前置待恢復不 pin 進佇列頭
  if (pin) { taskQueue = [{ id: pin.id, label: (taskCommit ? 'In progress:' : 'Pending recovery:') + pin.label, tool: [] }, ...taskQueue.filter(t => t.id !== pin.id)].slice(0, 4) }
  const preview = taskQueue.map(t => t.label).join(' → ')
  if (preview && preview !== queuePreview) {
    queuePreview = preview
    log('[queue pre-planning]', reason, preview)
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
  const oldQueue = taskQueue.map(t => t.id).join('>') || '(empty)'
  const oldPending = pendingCommits().map(x => x.id).join('>') || '(empty)'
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
    setGoal(opts.goal || 'State changed, replanning', kind)
    log('[state change]', kind, detail, 'Old goal:', oldGoal, 'Clear queue:', oldQueue, 'Clear pending recovery:', oldPending, '→ goal:', currentGoal)
  } else {
    refreshQueue('State change:' + kind)
    const next = taskQueue[0]
    setGoal(next ? next.label : 'Replan based on new state', kind + (detail ? ' ' + detail : ''))
    log('[state change]', kind, detail, 'Old goal:', oldGoal, 'Clear queue:', oldQueue, 'Clear pending recovery:', oldPending, '→ New queue:', taskQueue.map(t => t.id).join('>') || '(empty)', 'goal:', currentGoal, bot.entity ? posStr() : '')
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
    gatherWood: ['Directional zone change to find trees', () => explore(32, null, 'relocate', true)],
    craftChain: ['Restock materials/escape', async () => { if (bot.entity.position.y < 55) return unstuckMove(); if (countAny(PLANKS) >= 3 && count('stick') >= 2) { log('[circuit-breaker fallback] materials ready, doing subtask while waiting for circuit-breaker cooldown'); await productiveWait(15000, 'Circuit-breaker cooldown'); return false } return gatherLogs(6) }], // 審計2003:材料齊全時gatherLogs瞬間完成造成3秒空轉刷log
    organizeInventory: ['ensureBasics tidy up opportunistically', () => ensureBasics()],
    mineStone: ['Move directionally to new area to find stone', () => explore(32, null, 'relocate', true)],
    huntFood: ['head to another area to find animals', () => explore(32, null, 'relocate')],
    collectFood: ['Move directionally to new area to find food source', () => explore(32, null, 'relocate')],
    farmCycle: ['collectSeeds to replenish seeds', () => collectSeeds(12)],
    breedAnimals: ['collectSeeds restock feed seeds', () => collectSeeds(12)],
    collectSeeds: ['head to plains to find seeds', () => explore(32, null, 'relocate', true)],
    chestStore: ['gatherWood restock planks to craft chest', () => gatherLogs(4)],
    getWoolBed: ['No handy sheep; collect food instead', () => collectFood()], // BED_OPPORTUNISTIC_V1:熔斷備案不遠征找羊    cookFood: ['huntFood switch to hunting for food', () => hunt()],
    staircaseMine: ['unstuckMove return to surface first', () => unstuckMove()],
    smeltIron: ['craftChain replenish furnace/fuel', () => ensureBasics()],
    craftIronGear: ['gatherWood to replenish planks', () => gatherLogs(6)],
    farmStart: ['gatherWood stock materials', () => gatherLogs(6)],
    animalPen: ['gatherWood stock fence materials', () => gatherLogs(8)],
    treehouse: ['gatherWood prepare plank materials', () => gatherLogs(10)],
    nightShelter: ['emergencyHole seal top', () => emergencyHole()],
    explore: ['unstuckMove to get unstuck', () => unstuckMove()],
    starterBase: ['gatherWood stock building materials', () => gatherLogs(10)]
  }[name]
  if (!fb) return false
  // 審計2325:黃昏熔斷備案 explore 又被黃昏取消、unstuck 在地表挖路 goto 失敗循環約70秒;
  // 黃昏後備案一律轉庇護,不探索不脫困挖路
  if (nightRisk().mustShelter && name !== 'nightShelter') { log('[circuit-breaker fallback]', name, 'mob-spawn risk/return-to-shelter reserve reached, switching to nightShelter shelter'); try { return !!(await shelterForNight(), sheltered) } catch (e) { log('[circuit-breaker fallback failed]', name, e.message); return false } }
  log('[circuit-breaker fallback]', name, 'Use instead', fb[0])
  try { return !!(await fb[1]()) } catch (e) { log('[circuit-breaker fallback failed]', name, e.message); return false }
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
  if (_skillRunning || reflexBusy) { log('[arbitration] Execution slot wait timed out, skip', name, 'running=', _skillRunning ? _skillRunning.name : 'reflex'); return false }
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
    if (st.reason !== 'same' && !st.held) _throttledLog('fsm:' + st.reason, '[survival state machine]', st.reason, 'hp=', bot.health.toFixed(1), 'enemy distance=', inp.hostileDist === 99 ? '-' : inp.hostileDist.toFixed(1), 'Sealed faces=', inp.enclosure.sides, 'Roof=', inp.enclosure.roof, posStr())
    for (const v of violations) {
      if (v.repair === 'clear_sheltered') {
        // debounce: walls can read open for a tick while placing/moving
        if (!globalThis.__staleShelterSince) { globalThis.__staleShelterSince = Date.now(); continue }
        if (Date.now() - globalThis.__staleShelterSince < 4000 || _execOwner === 'leaveShelter' || globalThis.__inEscape) continue
        sheltered = false; bot.museSheltered = false; globalThis.__staleShelterSince = 0
        _throttledLog('fsm:stale', '[survival state machine] sheltered flag does not match geometry (not sealed), clearing flag', posStr())
      } else if (v.repair === 'clear_vehicle') {
        clearPhantomVehicle('State machine invariants')
      } else if (v.repair === 'reseal') { if (typeof nightTradeoff === 'function' && nightTradeoff().choice === 'continue') continue // NIGHT_TRADEOFF_V1:agent選擇續推進時不補封耗夜
        if (globalThis.__resealRequest || _execOwner === 'leaveShelter' || _execOwner === 'sealShelter' || globalThis.__inEscape || globalThis.__inSurfaceEscape || digInBusy || inp.inWater) continue
        if (!_SEAL_MATS().some(n => has(n))) { _throttledLog('fsm:nomat', '[survival state machine] Shelter gap', v.gaps, ' blocks but no wall-sealing blocks', posStr()); continue }
        const key = bot.entity.position.floored().toString(); const f = _resealFails.get(key)
        if (f && f.until > Date.now()) continue
        globalThis.__resealRequest = { reason: v.id, key, at: Date.now() }
        _throttledLog('fsm:reseal', '[survival state machine] Shelter gap', v.gaps, ' blocks', v.id, 'Request sealing wall (via execution slot)', posStr())
      }
    }
    if (!violations.some(v => v.repair === 'clear_sheltered')) globalThis.__staleShelterSince = 0
  } catch (e) { _throttledLog('fsm:err', '[survival state machine] monitoring error', e.message) }
}, 2000)
// Long shelter waits (nightWork 15-20s, low-hp enclosed 10s) used to hold
// the slot past a reseal request; they now hand back early.
async function sleepUnlessReseal (ms) { const end = Date.now() + ms; while (Date.now() < end && !globalThis.__resealRequest && bot.health > 0) await sleep(Math.min(500, end - Date.now())) }
// Consumed by mainLoop inside the single execution slot; never actuates here.
async function consumeResealRequest () {
  const req = globalThis.__resealRequest
  if (!req) return false
  if (nightTradeoff().choice === 'continue') { globalThis.__resealRequest = null; log('[night tradeoff] agent chose to keep pushing, not resealing', nightTradeoff().reason); return false } // NIGHT_TRADEOFF_V1
  globalThis.__resealRequest = null
  if (Date.now() - req.at > 20000 || !bot.entity || bot.entity.position.floored().toString() !== req.key) return false
  const ok = await runSurvival('sealShelter', () => sealShelter())
  const pp = bot.entity.position.floored()
  const strict = _fsm.enclosureReport({ blockAt: (x, y, z) => bot.blockAt(new Vec3(x, y, z)), pos: { x: pp.x, y: pp.y, z: pp.z }, hostiles: [] }).sealed
  if (strict) { _resealFails.delete(req.key); log('[survival state machine] resealing complete: 4 sides, 2 layers + roof', req.reason, posStr()); return true }
  const f = _resealFails.get(req.key) || { n: 0, until: 0 }; f.n++
  if (f.n >= 3) { f.until = Date.now() + Math.min(120000, 15000 * 2 ** (f.n - 3)); log('[survival state machine] Re-sealing lost repeatedly', f.n, 'times,this block backs off', Math.round((f.until - Date.now()) / 1000), 's', posStr()) }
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
    try { entry.resolve(await Promise.race([runSkillLegacy(entry.name, entry.fn, entry.verify), new Promise(r => { _slotTimer = setTimeout(() => { if (_skillRunning !== entry) return r(false); log('[single execution slot] skill timeout, abandon', entry.name, '12min; releasing execution slot'); globalThis.__policyCancel = true; try { bot.pathfinder.setGoal(null) } catch {}; r(false) }, 12 * 60 * 1000) })])) } // NO_BLOCK_V2 hung skill cannot hold slot forever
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
    if (!innerRan) { meta.skipped = true; log('[single execution slot] ActionManager dedup/full, skipping', name, r?.message || ''); return false }
    return innerResult
  }
  const existing = _skillByName.get(name)
  if (existing) { meta.skipped = true; log('[single execution slot] Dedupe', name, 'already running/queued, sharing result'); return existing.promise }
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
    log('[single execution slot] reflex preempts', name, 'Interrupt', _skillRunning.name)
  } else if (_skillQueue.length >= 8) {
    _skillByName.delete(name); meta.skipped = true; log('[single execution slot] queue full, discard', name); return false
  } else _skillQueue.push(entry)
  _pumpSkills()
  return promise
}
async function runSkillLegacy (name, fn, verify) {
  const prevSkill = currentSkill; currentSkill = name; currentSkillAt = Date.now()
  const prevCommit = taskCommit; const prevGen = taskGeneration // STATE_CHANGE_RESET_V1:狀態變化後不復活舊承諾
  try { return await runSkillInner(name, fn, verify) } finally { if (currentSkill === name) currentSkill = prevSkill; if (prevGen === taskGeneration && prevCommit && taskCommit !== prevCommit && prevSkill) taskCommit = prevCommit }
}
// AUDIT0255: pending恢復原resumeAfter=now,完全無視circuit breaker冷卻,0秒失敗任務(farmCycle/placeTorch/fleeOrFight)
// 被pending立即重派連環洗版(30分breaker啟動63次)。pending延後到冷卻到期;真反射直派不經pending,不受影響。
// fleeOrFight無敵對/已封閉回false=無事可做,政策延後60s,不計失敗不熔斷。
const _PENDING_REFLEX_EXEMPT = new Set(['escapeWater', 'eat', 'nightShelter', 'sealShelter', 'sleep', 'unstuck'])
function pendingResumeAfter (name, policyCancelled, elapsedMs, cooldownUntil, now) {
  if (name === 'fleeOrFight' && policyCancelled) return now + 60000
  if (_PENDING_REFLEX_EXEMPT.has(name)) return now
  // AUDIT0825: policy-deferred pending returned resumeAfter=now, so the
  // dispatcher re-resumed the same deferred task every ~10s all daylight
  // (huntFood low-hp deferral spam) and no fallback task ever ran.
  // Deferral means "condition not met yet": wait 30s before re-checking.
  if (policyCancelled) return Math.max(now + 30000, cooldownUntil || 0) // AUDIT0955: policy defer must not shorten an active breaker cooldown
  let at = Math.max(now, cooldownUntil || 0)
  if (elapsedMs < 1500) at = Math.max(at, now + 15000)
  return at
}
// AUDIT0925: early policy defers (low-hp hold / night shelter) returned
// before taskCommit existed, so pendingResumeAfter never ran: the pending
// resumeAfter stayed in the past and the dispatcher re-resumed the same
// deferred task every ~1.8s (farmCycle/staircaseMine low-hp defer x90 in
// 30min, goal flipping, no enclosed fallback work ever ran). Record the
// deferral as a pending commit due in 30s plus a cooling map that direct
// dispatchers (nightRoutine) check to fall through to shelter/enclosed work.
function earlyPolicyDefer (name, now = Date.now()) {
  const resumeAfter = pendingResumeAfter(name, true, 0, 0, now)
  globalThis.__policyDeferUntil = { ...(globalThis.__policyDeferUntil || {}), [name]: resumeAfter }
  const prev = pendingCommits().find(x => x.id === name)
  pushPendingCommit({ id: name, label: (prev && prev.label) || commitLabel(name), attempt: (prev && prev.attempt) || 1, pending: true, reason: 'early policy defer AUDIT0925', progressText: (prev && prev.progressText) || '', resumeAfter, at: new Date(now).toISOString(), failureClass: 'policy_deferred' })
  saveMemory()
  return resumeAfter
}
function policyDeferCooling (name, now = Date.now()) { return ((globalThis.__policyDeferUntil || {})[name] || 0) > now }
// AUDIT0955: nightRoutine only checked policyDeferCooling, so a task in
// circuit-breaker cooldown (chestStore 0s fail x5, Cooldown180s at
// 01:55:40-48Z) was re-dispatched every ~2s and the enclosed fallback
// (staircaseMine) never ran. Cooling = policy defer OR breaker cooldown
// OR a pending commit not yet due.
function taskCooling (name, now = Date.now()) {
  if (policyDeferCooling(name, now)) return true
  try { if (((breakerState()[name] || {}).cooldownUntil || 0) > now) return true } catch {}
  try { const pend = pendingCommits().find(x => x.id === name); if (pend && (pend.resumeAfter || 0) > now) return true } catch {}
  return false
}
// AUDIT1025: AUDIT0955 fixed nightRoutine, but Mindcraft native dispatch
// still re-dispatched breaker-cooling tasks every ~40-120s (chestStore
// 02:21/02:22/02:23/02:25/02:27Z, Cooldown180s, consec 2->6; mineIron and
// staircaseMine likewise, each burning ~22s digPath to the same target).
// Cooling defers non-reflex dispatch; reflex/escape/shelter always run.
// Pending commit stays queued and resumes after cooldown (duePendingCommit).
const DISPATCH_COOLING_EXEMPT = new Set(['fleeOrFight', 'escapeWater', 'escapeEnclosed', 'unstuck', 'nightShelter', 'sealShelter', 'sleep', 'eat', 'strategyDeathReset'])
function dispatchCoolingDecision (id, cooling) { return cooling && !DISPATCH_COOLING_EXEMPT.has(id) ? 'defer' : 'run' }
// AUDIT1025: stairUp jump-forward fails when the bot's head clips its own
// ceiling (feet y99.6, ceiling stone y101 eye-distance 0.4, Block not in
// view): all 4 directions ok=false yet stairUp returned y>=71 (true at
// y99 inside a mountain), so unstuckMove logged manual escape success
// while nothing moved. Fallback: dig the low step block too and walk
// horizontally into the cleared cell (headroom restored), unless the low
// block is a workstation/chest or the cell below is fluid/a deep drop.
function stairFallbackDecision (inp) {
  if (inp.jumpOk) return 'jumped'
  if (['chest', 'crafting_table', 'furnace', 'blast_furnace', 'smoker', 'bedrock'].includes(inp.lowName) || /_bed$/.test(inp.lowName || '')) return 'protected'
  if (inp.underFluid) return 'fluid'
  if (!(inp.underDrop >= 0 && inp.underDrop <= 3)) return 'drop'
  return 'digLowWalk'
}
function stairUpSucceeded (gainedSteps) { return gainedSteps > 0 }
// AUDIT1025b: bot stood on a bed (feet y99.6) in a 2-high pocket, eye
// inside the ceiling stone (y101): every adjacent dig raycast hit its own
// ceiling first (Blocking 27, eye distance 0.4), so mid/head blocks never
// cleared and jump/walk fallbacks moved <=0.2. Sneaking lowers eye height
// below the ceiling bottom face, making the ceiling itself diggable;
// remove it first (unless fluid above would flood in, or it is a
// workstation/chest/bed), then normal stair digging is unoccluded.
function ceilingDigDecision (inp) {
  if (!inp.clip) return 'none'
  if (['chest', 'crafting_table', 'furnace', 'blast_furnace', 'smoker', 'bedrock'].includes(inp.ceilName) || /_bed$/.test(inp.ceilName || '')) return 'protected'
  if (inp.aboveFluid) return 'fluid'
  return 'sneakDigCeiling'
}
// STAIR_HEADROOM_V1 (2026-12-16 user: staircase digging keeps hitting head):
// stairUp dug only front +2/+1, so landing on the step left just 2 blocks
// of clearance (feet/head, ceiling at +2). The next jump rises 1.25 and the
// head (top +1.8) smacks the bot's own ceiling before it can cross onto the
// next step: live log alternated ok=true / ok=false + dig-low horizontal
// fallback every other step (245 failed jumps in 6h, y40->48 in 6min on the
// mine return). A human staircase has 3 blocks of clearance over every
// step. Clear own ceiling (+2) before jumping and pre-dig front +3, which
// becomes the next step's own ceiling, so the chain stays 3-high with only
// one extra dig per step. Skip a cell only when digging it is unsafe or
// destructive: protected block, the cell itself is fluid, or fluid sits
// directly above it and would flood in. Falling sand/gravel above is fine:
// digBlock re-digs the refilled cell.
function stairHeadroomCells (inp) {
  const cells = []
  for (const key of ['ownCeil', 'frontTop']) {
    const c = inp && inp[key]
    if (!c || !c.solid) continue
    if (['chest', 'trapped_chest', 'ender_chest', 'crafting_table', 'furnace', 'blast_furnace', 'smoker', 'bedrock', 'water', 'lava'].includes(c.name) || /_bed$/.test(c.name || '')) continue
    if (c.aboveName === 'water' || c.aboveName === 'lava') continue
    cells.push(key)
  }
  return cells
}
// STAIR_RETURN_V1 (2026-12-16 danmaku arch: staircase mine, why dig back
// up?): staircaseMine descent digs front +1/0/-1, a walkable 1:1 stair,
// and its own return walks it via gotoNear(mineEntrance). But when the
// descent is interrupted (creeper reflex at y48, restart) unstuckMove
// never tried that existing stair: no sky column nearby -> it dug a brand
// new staircase up through solid rock step by step (y44->61, each step
// digging frontTop/+2/+1). Before digging any new vertical route, walk
// the known mine entrance stair back up with canDig=false; only if that
// fails (blocked/sealed/stale entrance) fall through to digging. A failed
// attempt cools down 3min per entrance so repeated unstuck calls do not
// burn 45s goto timeouts on a sealed tunnel.
function stairReturnDecision (inp) {
  const pos = inp && inp.pos; const ent = inp && inp.entrance
  if (!pos || !ent || ![pos.x, pos.y, pos.z, ent.x, ent.y, ent.z].every(Number.isFinite)) return { tryWalk: false, reason: 'no-entrance' }
  const dy = ent.y - pos.y
  const horiz = Math.hypot(ent.x - pos.x, ent.z - pos.z)
  if (dy < 3) return { tryWalk: false, reason: 'entrance-not-above', dy, horiz }
  if (dy > 48 || horiz > 72) return { tryWalk: false, reason: 'entrance-too-far', dy, horiz }
  const key = ent.x + ',' + ent.y + ',' + ent.z
  if (inp.lastFailKey === key && inp.now - (inp.lastFailAt || 0) < 180000) return { tryWalk: false, reason: 'recent-fail-cooldown', dy, horiz, key }
  return { tryWalk: true, reason: 'walk-existing-stair', dy, horiz, key }
}
// STAIR_RETURN_V1 false-success guard (live 2026-12-16 11:13 Taipei):
// gotoNear returned ok=true in <1s with gainedY=0.0 and unstuck reported
// escape success without moving. Only real progress counts: climbed >2
// levels, or actually arrived near the entrance.
function stairReturnWalkSucceeded (inp) {
  if (!inp) return false
  if ((inp.gainedY || 0) > 2) return true
  return !!inp.ok && Number.isFinite(inp.distToEntrance) && inp.distToEntrance <= 3.5
}
// VERTICAL_CHOICE_V1 (2026-12-16 user: staircase / straight up-down digging /
// pillaring - let the agent decide how): vertical movement was fixed-order
// everywhere (stairUp first, pillar as backup; staircaseMine always +x and
// gave up when that direction hit fluid). Humans weigh: how many levels,
// whether horizontal progress also matters, ceiling/headroom, how hard the
// rock in front is vs overhead, scaffold in the bag (and the reserve kept
// for sealing), pickaxe presence/durability, fluid adjacency, fall damage
// vs current hp, hostile exposure while pillaring in the open, oxygen
// budget in water, and whether the route must stay reversible (mine return
// path vs one-way escape). Score every feasible method continuously and
// try them in ranked order; only physical impossibility / lethal outcomes
// veto (no scaffold, undiggable ceiling for pillaring, digging into fluid,
// straight-down into unverified ground, a drop that kills at current hp,
// a dig longer than the oxygen budget). No binary skill thresholds: a
// slow dig or scarce scaffold just lowers the score, urgency can still
// outweigh it.
function verticalMoveDecision (i = {}) {
  const dy = i.dy ?? 1
  const levels = Math.max(1, Math.abs(dy))
  const horiz = Math.max(0, i.horizontal ?? 0)
  const hp = i.hp ?? 20
  const hostile = i.hostileDist ?? 999
  const scaffold = i.scaffold ?? 0
  const reserve = i.reserveScaffold ?? 8
  const spare = scaffold - reserve
  const urgency = Math.min(1, Math.max(0, i.urgency ?? 0.3, i.inWater ? 1.3 - (i.oxygen ?? 20) / 20 : 0)) // drowning is urgent by itself
  const o2BudgetMs = i.inWater ? Math.max(0, ((i.oxygen ?? 20) - 3) * 750) : Infinity
  const digCost = ms => ms == null ? 6 : Math.min(8, ms / 2500) // per level, soft
  const scaffoldCost = per => {
    if (scaffold < per * levels) return null // physically cannot
    // spending into the sealing reserve hurts more the deeper it cuts
    const intoReserve = Math.max(0, per * levels - Math.max(0, spare))
    return per * 0.35 + intoReserve * 0.55
  }
  const exposure = i.enclosed || i.skyVisible === false ? 0 : Math.max(0, 1 - hostile / 24) * (hp < 10 ? 2.2 : 1.1)
  const out = []
  const add = (method, score, reasons, veto) => out.push({ method, score: veto ? -Infinity : Math.round(score * 100) / 100, reasons, veto: veto || null })
  if (dy > 0) {
    // staircase dig up: reversible, gains horizontal too, costs dig time
    {
      const r = []
      let s = 10 + Math.min(3, horiz * 0.25) - digCost(i.frontDigMs) * (1 - urgency * 0.4)
      if (i.returnNeeded) { s += 1.6; r.push('reversible return path') }
      if (!i.hasPick && (i.frontDigMs ?? 0) > 4000) { s -= 2.5; r.push('no pickaxe, slow front rock') }
      if ((i.pickDurabilityLeft ?? 99) < levels * 3) { s -= 1.2; r.push('pickaxe durability scarce') }
      r.push('front dig ' + (i.frontDigMs == null ? 'unknown' : Math.round(i.frontDigMs) + 'ms/level'))
      add('stairDig', s, r, i.frontFluid ? 'fluid in stair direction' : (i.inWater && (i.frontDigMs ?? 0) > o2BudgetMs ? 'dig exceeds oxygen budget' : null))
    }
    // straight pillar up (墊高): fast, no dig, eats scaffold, exposed, no horizontal
    {
      const c = scaffoldCost(1)
      const r = ['scaffold ' + scaffold + ' reserve ' + reserve]
      let s = 10.5 - (c ?? 0) - Math.min(2.5, horiz * 0.3) - exposure
      if (levels >= 4) { s -= (levels - 3) * 0.25; r.push('tall pillar, descent owed later') }
      if (i.returnNeeded) s -= 0.8
      if (urgency > 0.6) { s += 1.2; r.push('urgent: fastest rise') }
      add('pillar', s, r, c == null ? 'not enough scaffold' : (i.headroom != null && i.headroom < 2 ? 'ceiling blocks pillaring' : null))
    }
    // placed staircase up: scaffold + horizontal, walkable both ways
    {
      const c = scaffoldCost(1)
      const r = []
      let s = 9.6 - (c ?? 0) + Math.min(2.2, horiz * 0.3) - exposure * 0.6
      if (i.returnNeeded) { s += 1.4; r.push('walkable both ways') }
      if ((i.frontDigMs ?? 0) > 6000) { s += 1; r.push('front rock hard, placing beats digging') }
      if (i.inWater) { s -= 1.6; r.push('placed stair is slow while swimming') }
      add('stairPlace', s, r, c == null ? 'not enough scaffold' : (i.headroom != null && i.headroom < 2 ? 'ceiling blocks placed stair' : null))
    }
    // dig straight up shaft then pillar inside it: enclosed pockets where
    // the ceiling is the only way out; gravel/fluid above is the danger
    {
      const r = []
      let s = 8.6 - digCost(i.ceilingDigMs) - (scaffoldCost(1) ?? 2)
      if (i.enclosed && (i.headroom ?? 9) < 2) { s += 2.4; r.push('enclosed pocket, ceiling is the exit') }
      if (i.ceilingFalling) { s -= 2.2; r.push('sand/gravel above may bury') }
      if (i.returnNeeded) s -= 0.6
      add('digShaftUp', s, r, i.ceilingFluidAbove ? 'fluid above ceiling would flood in' : (i.ceilingDigMs == null && (i.headroom ?? 9) >= 2 ? 'no ceiling to dig, pillar instead' : (i.inWater && (i.ceilingDigMs ?? 0) > o2BudgetMs ? 'ceiling dig exceeds oxygen budget' : null)))
    }
  } else {
    // staircase dig down: reversible, horizontal progress, dig cost
    {
      const r = []
      let s = 10 + Math.min(3, horiz * 0.25) - digCost(i.frontDigMs) * (1 - urgency * 0.4)
      if (i.returnNeeded) { s += 1.8; r.push('climb back out the same stairs') }
      if (!i.hasPick && (i.frontDigMs ?? 0) > 4000) s -= 2.5
      r.push('front dig ' + (i.frontDigMs == null ? 'unknown' : Math.round(i.frontDigMs) + 'ms/level'))
      add('stairDigDown', s, r, i.frontFluid ? 'fluid in stair direction' : null)
    }
    // dig straight down: only on verified ground (own pillar / canopy /
    // known solid below); unknown below is how humans die in lava/caves
    {
      const r = []
      let s = 9.2 - digCost(i.belowDigMs) - Math.min(2.5, horiz * 0.3)
      if (i.returnNeeded) { s -= 2; r.push('shaft is hard to climb back') }
      if (i.ownPillar) { s += 1.6; r.push('digging own pillar down, known safe') }
      add('digStraightDown', s, r, i.belowFluid ? 'fluid below' : (!i.belowVerifiedSolid ? 'ground below unverified, never dig straight down blind' : null))
    }
    // step/drop down: free and instant when the fall is survivable
    {
      const drop = i.belowDrop ?? levels
      const dmg = Math.max(0, Math.ceil(drop - 3))
      const r = ['drop ' + drop + ' dmg~' + dmg + ' hp ' + hp]
      let s = 10.8 - dmg * 1.4 - Math.min(2, horiz * 0.2)
      if (i.belowFluid === 'water') { s += 1.5; r.push('water landing') }
      if (urgency > 0.6) s += 0.8
      add('dropDown', s, r, dmg >= hp ? 'fall would kill at current hp' : (i.belowFluid === 'lava' ? 'lava below' : null))
    }
    // placed staircase down / scaffold descent: spend blocks, keep hp
    {
      const c = scaffoldCost(1)
      const r = []
      let s = 9.4 - (c ?? 0) + Math.min(2, horiz * 0.25)
      if (hp < 8) { s += 1.4; r.push('low hp, blocks cheaper than fall damage') }
      if (i.returnNeeded) s += 1
      add('stairPlaceDown', s, r, c == null ? 'not enough scaffold' : null)
    }
  }
  out.sort((a, b) => b.score - a.score)
  const feasible = out.filter(x => !x.veto)
  return { dy, levels, choice: feasible[0]?.method || null, ranked: out }
}
// Staircase direction choice (descent mining / stair escape): score the 4
// horizontal directions continuously - dig hardness ahead, fluid veto,
// guard blocks, continuity with the current heading (straight tunnels are
// easier to return through), and turning away from a hostile. Returns the
// best feasible direction or null when every direction is vetoed.
function stairDirDecision (dirs = [], i = {}) {
  // STAIR_STRAIGHT_V1 (danmaku arch 2026-12-16): re-scoring every step let
  // already-dug side/reverse cells win because air digs in 0ms, so the
  // staircase kept turning back instead of one straight walkable stair.
  // Continuous fix: heading inertia grows with the current straight run,
  // turning/reversing costs grow with it, and already-open cells are
  // penalised (no new stair there); fluid/guard vetoes can still turn it.
  const run = Math.max(0, i.run ?? 0)
  const scored = dirs.map(d => {
    const r = []
    let s = 10 - Math.min(8, (d.digMs ?? 3000) / 2500)
    if (d.openCells) { s -= d.openCells * 1.6; r.push('already dug, no new stair') }
    if (i.pref && d.dx === i.pref[0] && d.dz === i.pref[1]) { s += 3.5 + Math.min(4, run * 0.35); r.push('keep heading, return path stays straight') }
    else if (i.pref && d.dx === -i.pref[0] && d.dz === -i.pref[1]) { s -= 4 + Math.min(6, run * 0.5); r.push('reverse undoes progress') }
    else if (i.pref) { s -= 2.5 + Math.min(3, run * 0.25); r.push('turn breaks straight stair') }
    if (i.hostileVec) { const dot = d.dx * i.hostileVec[0] + d.dz * i.hostileVec[1]; s -= dot * 1.6; if (dot < 0) r.push('away from hostile') }
    if (d.oreAhead) { s += 1.2; r.push('ore visible ahead') }
    return { dx: d.dx, dz: d.dz, score: Math.round(s * 100) / 100, reasons: r, veto: d.fluid ? 'fluid adjacent' : (d.guarded ? 'guarded: ' + d.guarded : null) }
  }).sort((a, b) => (b.veto ? -Infinity : b.score) - (a.veto ? -Infinity : a.score))
  const best = scored.find(x => !x.veto)
  return { choice: best ? [best.dx, best.dz] : null, ranked: scored }
}
async function runSkillInner (name, fn, verify) {
  if (name === 'escapeWater' && !bot.vehicle && (!physicallyInWater() || shallowGrounded()) && (bot.oxygenLevel ?? 20) >= 18) { clearPendingCommit('escapeWater'); saveMemory(); log('[water self-rescue] Already steady on land/shallow shore, clearing residual pending recovery, not counted as failure audit0625/audit2025'); recordActionInfo('escapeWater', 'already ashore'); saveMemory(); return true } // ACTION_INFO_CACHE_V1 // audit0625:死亡中斷的escapeWater在陸地恢復3次; audit2025死亡#80:sustainedDry認淺岸站穩ok=true,verify/殘留檢查只認dry翻失敗重排,craftChain拖回水坑溺死
  if (name === 'nightShelter') {
    if (isEnclosedNow()) { sheltered = true; bot.museSheltered = true; clearPendingCommit('nightShelter'); saveMemory(); log('[night shelter] sealed, commitment met, clear pending to prevent resume idle E116'); recordActionInfo('nightShelter', 'already sealed'); saveMemory(); return true } // ACTION_INFO_CACHE_V1
    if (digInBusy) {
      log('[night shelter] digIn in progress, wait for completion, not counted as failure, do not reschedule')
      const _t0 = Date.now(); while (digInBusy && Date.now() - _t0 < 45000 && bot.health > 0) await sleep(400)
      if (isEnclosedNow()) { sheltered = true; bot.museSheltered = true; clearPendingCommit('nightShelter'); saveMemory(); log('[night shelter] digIn complete and sealed, clearing pending E116'); return true }
      log('[night shelter] digIn ended still not sealed, continue formal shelter attempt')
    }
    // NO_THRESHOLD:夜間庇護冷卻門刪除
    globalThis.__lastNightShelterAttemptAt = Date.now()
  }
  // NO_THRESHOLD:失敗熔斷跳過門刪除,只記錄學習,agent 決定重試或換策略
  let _awPre = null // AWARENESS_V1: rulebook + feasibility before start, situation experience after
  try { _awPre = aw().preCheck(name, awarenessFacts(name)) } catch (e) { _awPre = null }
  if (_awPre && !_awPre.allow) { // NO_THRESHOLD:意識規則改警告資訊,不擋執行
    globalThis.__awarenessSuggest = { task: name, instead: _awPre.rule.instead, rule: _awPre.rule.id, at: Date.now() }
    log('[awareness warning] NO_THRESHOLD does not block', name, 'Rules:', _awPre.rule.id, 'suggested change:', _awPre.rule.instead)
  }
  if (nightFieldDeferNow(name)) { earlyPolicyDefer(name); log('[night shelter defer] AUDIT0055 AUDIT0925 resumeIn30s', name, 'agent night tradeoff chose shelter and spawn window/lead reached; deferring field task (pending kept, attempt not consumed), main loop shelters first'); globalThis.__policyCancel = true; return false }
  // DEATH107_LOWHP_SHELTER_V1: field switching (collectFood -> huntFood ->
  // chestStore) while a lethal hostile closes burns the escape window.
  // Defer field tasks when the shelter-exit tradeoff says hold; enclosed
  // surface tasks are exempt here because ensureSurfaceAccess hold-waits
  // inside the shelter instead of churn-dispatching. Reflex/base tasks
  // (flee/eat/seal/sleep) are never deferred by this.
  // DEATH108_LOWHP_HOLD_ALL_V1: the DEATH107 defer list was enumerative and
  // missed staircaseMine/farmStart/collectDrops, so at hp0.97 with a skeleton
  // 13-17 blocks away the hold decision was correct yet those tasks ran,
  // staircaseMine returned to the surface and the skeleton closed 13 -> 2.6
  // and shot the bot dead. Invert the list: while hold, defer every task
  // except reflex/shelter tasks and enclosed-safe in-place work, so a future
  // task cannot bypass the hold by omission.
  if (lowHpTaskDeferDecision(name, isEnclosedNow()).defer) {
    try {
      const _sd = shelterExitDecisionNow()
      const _surfaceAccessTask = ['collectFood', 'gatherWood', 'explore', 'collectSeeds'].includes(name)
      if (_sd.action === 'hold' && !(isEnclosedNow() && _surfaceAccessTask)) {
        earlyPolicyDefer(name)
        log('[low-hp field defer] DEATH107 DEATH108 AUDIT0925 resumeIn30s', name, 'hostile', _sd.hostileName, _sd.hostileDist, 'blocks hp=', bot.health.toFixed(1), 'hitsToDie=', _sd.hitsToDie, 'risk=', _sd.risk, 'benefit=', _sd.benefit, 'deferring field task, combat/shelter reflex first')
        requestReflex('hostile_near')
        globalThis.__policyCancel = true; return false
      }
    } catch {}
  }
  if (MINE_RESTOCK_TASKS.has(name)) { // MINE_RESTOCK_V1: mining yields to a feasible restock/eat path when satiety pricing wins; pending kept 30s so the goal does not thrash back
    try {
      const _mr = mineRestockDecisionNow()
      if (_mr.action === 'restock') { earlyPolicyDefer(name); log('[mine restock defer] MINE_RESTOCK_V1 resumeIn30s', name, 'urgency=', _mr.urgency, 'carryCooked=', _mr.carryCooked, 'chestCooked=', _mr.chestCooked, 'chestDist=', _mr.chestDist, 'path=', _mr.pathKind, 'restockScore=', _mr.restockScore, 'mineScore=', _mr.mineScore, 'shelter/restock/eat first, mining resumes after'); globalThis.__policyCancel = true; return false }
    } catch {}
  }
  // GOAL_HYSTERESIS_V2: autopilot direct dispatch used to bypass cooling
  // (only Mindcraft dispatch checked it), re-dispatching a just-deferred
  // task every few seconds and flipping the headline each time. Defer
  // without creating a commit; pending resumes when due.
  if (dispatchCoolingDecision(name, taskCooling(name)) === 'defer') {
    if (Date.now() - (globalThis.__goalCoolLogAt || 0) > 30000) { globalThis.__goalCoolLogAt = Date.now(); log('[goal hysteresis] GOAL_HYSTERESIS_V2 dispatch deferred, task cooling:', name, 'headline unchanged, pending resumes after cooldown') }
    globalThis.__policyCancel = true; await sleep(300); return false
  }
  citeKnowledge(name) // KB_RETRIEVAL_V1 技能開始引用相關攻略
  const t0 = Date.now()
  const gen = taskGeneration
  // TASK_COMMIT_V1:小目標承諾開始,最小執行時間內planner/佇列刷新不得覆蓋
  const _prevCommit = pendingCommits().find(x => x.id === name) || null
  const _outerCommit = (taskCommit && taskCommit.id !== name) ? taskCommit : null // GOAL_HYSTERESIS_V2 nested sub-skill keeps outer headline
  taskCommit = { id: name, label: commitLabel(name), nested: !!_outerCommit, parentId: _outerCommit ? _outerCommit.id : null, parentLabel: _outerCommit ? commitLabel(_outerCommit.id) : null, startedAt: t0, minUntil: t0 + (COMMIT_MIN_MS[name] || 15000), attempt: (_prevCommit ? (_prevCommit.attempt || 1) : 1), beforeCounts: commitCounts(), progressText: (_prevCommit && _prevCommit.progressText) || 'start' }
  if (_prevCommit && _prevCommit.pending) { memory.taskFlow = memory.taskFlow || { unfinishedSwitches: 0, interrupts: 0, resumes: 0, falseSuccessBlocked: 0, failureClasses: {} }; memory.taskFlow.resumes = (memory.taskFlow.resumes || 0) + 1; log('[task flow] checkpoint recovery', name, '#' + taskCommit.attempt + ' times', 'Keep progress:', taskCommit.progressText) }
  log('[subgoal commitment] Start', name, taskCommit.label, '#' + taskCommit.attempt + '/' + COMMIT_MAX_ATTEMPTS + ' times', 'Minimal execution', Math.round((COMMIT_MIN_MS[name] || 15000) / 1000) + 's')
  { const _pf = preflightTask(name); taskCommit.preflight = _pf; if (!_pf.ok) log('[task flow] preflight missing prerequisite', name, _pf.missing.join(','), 'skill fills prerequisites/policy-cancelled, not running blind') }
  const beforePos = bot.entity.position.clone()
  const beforeInv = invStr()
  // AUDIT0825: milestone tasks whose goal was already met before the run
  // (placed bed, existing farm/pen/treehouse) finish instantly with no
  // inventory/position change; the false-positive guard rejudged that as
  // failure, so pending recovery resumed them every cooldown forever and
  // blocked the whole daylight queue. Record pre-satisfied state.
  const _alreadyDoneTask = ['getWoolBed', 'farmStart', 'animalPen', 'treehouse', 'starterBase'].includes(name)
  let _verifyBefore = false
  if (_alreadyDoneTask && verify) { try { _verifyBefore = !!verify() } catch {} }
  lastFailureReason = ''
  globalThis.__policyCancel = false // 審計2325:黃昏政策取消不是任務失敗
  const gapMs = lastTaskEndAt ? t0 - lastTaskEndAt : 0
  refreshQueue('Task start')
  const nextUp = taskQueue.find(t => t.id !== name)
  log('[queue] start', name, 'pause since last task ended=' + gapMs + 'ms', 'Pre-schedule next step=' + (nextUp ? nextUp.label : 'none'))
  // 執行中持續預規劃：狀態變化時下一步已排好，結束即接續
  const planTimer = setInterval(() => refreshQueue('Pre-schedule during execution'), 1500)
  let ok
  try { ok = await fn() } catch (e) { lastFailureReason = e.message; if (String(e.message).startsWith('URGENT_PLAN_INTERRUPT')) { globalThis.__policyCancel = true; log('[adopted preemption] interrupting low-priority task', name, e.message) } ok = false } finally { clearInterval(planTimer) }
  let verified = ok === false ? false : (verify ? !!verify() : !!ok) // 審計2125:函式回傳false不得被絕對值verify(如已有熟食>0)翻成假成功
  // AUDIT0825 exception: pre-satisfied milestone (verify true before AND
  // after) is a true completion even if fn planted/placed nothing new.
  if (!verified && _verifyBefore && verify) { try { if (verify()) { verified = true; globalThis.__policyCancel = false; log('[already done] AUDIT0825', name, 'goal was already met before this run; clearing pending instead of rejudging as failure') } } catch {} }
  // 成功驗證防誤判：死亡中斷、或瞬間完成且背包/位置毫無變化，不算成功
  if (gen !== taskGeneration) { verified = false; lastFailureReason = 'died during task, interrupted' }
  const moved = bot.entity.position.distanceTo(beforePos)
  // audit2225:placeTorch從副手放置,invStr不含副手槽,成功插火把被誤判失敗,故豁免
  if (verified && !_verifyBefore && Date.now() - t0 < 800 && moved < 0.5 && invStr() === beforeInv && !['nightShelter', 'craftChain', 'organizeInventory', 'scanSurroundings', 'equipArmor', 'discardJunk', 'chestStore', 'craftTorches', 'collectDrops', 'sealShelter', 'starterBase', 'placeTorch'].includes(name)) { // 審計2058:背包本來就整齊時瞬間完成是真成功; AUDIT0825:_verifyBefore已達成瞬間完成亦真成功
    verified = false; lastFailureReason = 'Verification false-positive guard: instant completion but no state change'
    log('[verification false-positive guard]', name, 'Rejudged as failure')
  }
  const _elapsedMs = Date.now() - t0
  const _delta = commitDelta(taskCommit ? taskCommit.beforeCounts : {}, commitCounts())
  if (taskCommit) taskCommit.progressText = _delta.text
  const _critic = criticCheck(name, taskCommit ? taskCommit.beforeCounts : {}, commitCounts()) // INTEGRATION_V2
  if (verified && !_verifyBefore && _critic === 'fail' && _delta.gained === 0) { verified = false; lastFailureReason = 'critic predicate failed: no target increment'; log('[critic]', name, 'Rejudged as failure') } // AUDIT0825:already-met milestone needs no increment
  const _interrupted = /INTERRUPT/.test(lastFailureReason || '') || gen !== taskGeneration
  // TASK_COMMIT_V1:子步驟(如hunt無動物)設的policyCancel旗標殘留到collectFood長跑結束,舊版整段誤標政策取消不計失敗直接換目標;
  // 只有短任務或真刷怪風險延後才算政策取消,長跑未完成=未達增量,保留承諾恢復
  const _fleeNoAction = name === 'fleeOrFight' && !verified && _elapsedMs < 1500 && (!nearestHostile(24) || sheltered) // AUDIT0255:無敵對/已封閉的flee回false不是失敗
  if (_fleeNoAction) lastFailureReason = 'fleeOrFight no hostile within 24 or already sheltered, no action needed AUDIT0255'
  const policyCancelled = _fleeNoAction || (!verified && !!globalThis.__policyCancel && (_elapsedMs < 30000 || nightRisk().mustShelter || _interrupted))
  if (!verified && !lastFailureReason) lastFailureReason = 'below completion increment (' + _delta.text + ',time taken' + Math.round(_elapsedMs / 1000) + 's)'
  log('[subgoal progress]', name, verified ? 'complete' : policyCancelled ? 'Policy deferral' : 'Unfinished', 'increment:', _delta.text, 'Time taken=' + Math.round(_elapsedMs / 1000) + 's', verified ? '' : 'Reason:' + lastFailureReason)
  { const _fc = recordTaskExperience(name, verified, policyCancelled, _interrupted, lastFailureReason, _delta.text, _elapsedMs); if (_fc) log('[task flow] Failure classification', name, _fc, 'Next step:', memory.taskFlow.lastFailure.nextStrategy) }
  try { if (!policyCancelled && !_interrupted) aw().postRecord(name, _awPre, { ok: verified, failureClass: verified ? null : classifyTaskFailure(name, lastFailureReason, policyCancelled, _interrupted), seconds: _elapsedMs / 1000 }) } catch {} // AWARENESS_V1
  log(`[skill] ${name} requires=${SKILLS[name]?.requires} provides=${SKILLS[name]?.provides} result=${verified ? 'success' : policyCancelled ? 'policy cancelled' : 'failed'} elapsed=${Math.round((Date.now()-t0)/1000)}s`)
  { const m = memory.metrics; if (!policyCancelled) { m.attempts++; if (verified) m.successes++; else m.failures++ }
    if (gapMs > 0 && gapMs < 60000) { m.gapTotal = (m.gapTotal || 0) + gapMs; m.gapSamples++ }
    const ts = m.taskStats[name] = m.taskStats[name] || { attempts: 0, successes: 0, failures: 0, totalMs: 0 }
    if (!policyCancelled) { ts.attempts++; if (verified) ts.successes++; else ts.failures++ } ts.totalMs += Date.now() - t0; ts.lastAt = new Date().toISOString() }
  if (!policyCancelled) recordEvent(verified ? 'task_complete' : 'task_failed', { task: name, ms: Date.now() - t0, goal: currentGoal }, !verified && (taskFailures[name] || 0) >= 1)
  if (verified) { memory.skills[name] = (memory.skills[name] || 0) + 1; memory.completedTasks.push({ name, at: new Date().toISOString(), pos: posStr() }) }
  else if (!policyCancelled) memory.failedTasks.push({ name, at: new Date().toISOString(), pos: posStr() })
  memory.completedTasks = memory.completedTasks.slice(-50); memory.failedTasks = memory.failedTasks.slice(-50)
  if (verified) recordActionInfo(name, _delta.text, _delta.gained) // ACTION_INFO_CACHE_V1: completed action upserts its domain effect
  saveMemory()
  const breaker = breakerState() // audit1825:breaker未定義致成功/失敗記帳拋錯,跳過承諾清除,舊pending反覆插隊中斷新任務
  if (!verified && globalThis.__policyCancel) { globalThis.__policyDeferUntil = { ...(globalThis.__policyDeferUntil || {}), [name]: Date.now() + 30000 }; log('[policy cancelled]', name, 'proactively cancelled by dusk/night policy, not counted as failure, no circuit break'); globalThis.__policyCancel = false }
  else if (verified) { delete taskFailures[name]; delete breaker[name] } else {
    taskFailures[name] = (taskFailures[name] || 0) + 1
    const count = taskFailures[name]
    const cooldownMs = count >= 3 ? 180000 : count >= 2 ? 60000 : 0
    breaker[name] = { count, lastAt: new Date().toISOString(), cooldownUntil: cooldownMs ? Date.now() + cooldownMs : 0,
      reason: lastFailureReason || 'Verification failed', goal: currentGoal, bucket: posBucket(), pos: posStr() }
    memory.failureLog = (memory.failureLog || []).concat([{ name, count, at: breaker[name].lastAt, reason: breaker[name].reason, goal: currentGoal, pos: posStr() }]).slice(-30)
    if (cooldownMs) log('[circuit breaker activated]', name, 'Consecutive failures' + count + ' times', 'Cooldown' + (cooldownMs / 1000) + 's switch to fallback', 'Reason:', breaker[name].reason)
    saveMemory()
  }
  // TASK_COMMIT_V1:完成清承諾;未完成(中斷/政策延後/有部分增量/已達最小執行)保留待恢復,上限3次,達上限明確放棄
  if (taskCommit && taskCommit.id === name) {
    if (gen !== taskGeneration) { clearPendingCommit(name); saveMemory(); log('[state change] task', name, 'Interrupted by state change, do not keep pending recovery, reschedule per new state') } // STATE_CHANGE_RESET_V1
    else if (verified) { clearPendingCommit(name); saveMemory(); log('[small-goal commitment] Complete', name, 'increment:', _delta.text) }
    else if (taskCommit.attempt < COMMIT_MAX_ATTEMPTS || policyCancelled) { // TASK_COMMIT_V11; audit1625夜間+audit1025白天環境缺料政策取消皆不耗attempt(舊版白天無羊/無動物仍推到3/3+快失敗熔斷)
      // audit1925: policy_deferred resumeAfter 30s (1855 fix)
      const _pend = { id: name, label: taskCommit.label, attempt: policyCancelled ? taskCommit.attempt : taskCommit.attempt + 1, pending: true, reason: lastFailureReason || 'Unfinished', progressText: _delta.text, resumeAfter: pendingResumeAfter(name, policyCancelled, _elapsedMs, breaker[name] && breaker[name].cooldownUntil, Date.now()) /* AUDIT0255 pending遵守熔斷冷卻 */, at: new Date().toISOString(), failureClass: classifyTaskFailure(name, lastFailureReason, policyCancelled, _interrupted), checkpoint: { pos: [Math.round(bot.entity.position.x), Math.round(bot.entity.position.y), Math.round(bot.entity.position.z)], hp: Math.round(bot.health), food: bot.food, beforeCounts: taskCommit.beforeCounts, delta: _delta.text, goal: currentGoal } }
      pushPendingCommit(_pend); saveMemory(); log('[subgoal commitment] incomplete, kept for resumption', name, 'next, #' + _pend.attempt + '/' + COMMIT_MAX_ATTEMPTS + ' times', 'Reason:', _pend.reason, 'queue to resume:', pendingCommits().map(x => x.id).join('>'), 'After emergency/night ends, prioritize resuming, do not change target')
    } else {
      clearPendingCommit(name); saveMemory()
      log('[subgoal commitment] abandoned', name, 'Retry limit reached' + COMMIT_MAX_ATTEMPTS + 'times or no progress', 'Reason:', lastFailureReason || 'Unfinished')
    }
    taskCommit = null
  }
  lastTaskEndAt = Date.now(); lastTaskId = name
  // TABLE_CARRY_V1:技能結束順手回收隨身工作台(封閉/水中/敵近由 reclaim 內部延後,基地台不拆)
  if (memory.tempCraftingTable && !['starterBase', 'nightShelter', 'sealShelter', 'escapeWater', 'fleeOrFight', 'sleep'].includes(name)) { try { await reclaimTempTable('Skill end:' + name) } catch {} }
  refreshQueue('task ended')
  const nextTask = taskQueue.find(t => t.id !== name) || taskQueue[0]
  log('[queue] End', name, verified ? 'Success' : policyCancelled ? 'policy cancelled (not counted as failure)' : 'Failure (consecutive' + (taskFailures[name] || 0) + ' times)', 'Continue immediately=' + (nextTask ? nextTask.label : 'Planning'))
  if (!verified && !policyCancelled) await sleep(250) // 快速退避換備案，不站著想（原 2000ms）
  if (_elapsedMs < 1500) await sleep(1500 - _elapsedMs) // EXEC_SERIAL_V2 anti-spin: 0s policy-cancel cycle saturated CPU/event-loop (restart storm)
  return verified
}

const _logThrottle = new Map() // ARBITER_V1: identical log lines within 10s suppressed+counted (seal loop 349/2min, shelter reflex 252k lines)
function log (...args) {
  const text = args.map(a => typeof a === 'string' ? a : '').join(' ')
  { const _key = args.map(a => String(a)).join(' ').slice(0, 200); const _now = Date.now(); const _e = _logThrottle.get(_key)
    if (_e && _now - _e.at < 10000) { _e.suppressed++; return }
    if (_e && _e.suppressed > 0) console.log(new Date().toISOString(), '[log throttle] suppressing repeat of previous line', _e.suppressed, ' times')
    if (_logThrottle.size > 500) _logThrottle.clear()
    _logThrottle.set(_key, { at: _now, suppressed: 0 }) }
  if (/failed|failure|gave up|not found|no reference face|timeout|No path|unreachable|not sustained|insufficient movement|失敗|放棄|找不到|無參考面|逾時|不可達|未持續|移動不足/i.test(text) && !text.includes('[queue]') && !text.includes('[skill]') && !text.includes('[circuit breaker]') && !text.includes('[subgoal') && !text.includes('[policy cancelled]') && !text.includes('[substep]') && !text.includes('[task flow]')) lastFailureReason = text.slice(0, 160)
  console.log(new Date().toISOString(), ...args)
}
function inv () { return bot.inventory.items() }
function count (name) { const off = bot.inventory && bot.inventory.slots[45]; return inv().filter(i => i.name === name).reduce((s, i) => s + i.count, 0) + (off && off.name === name ? off.count : 0) } // OFFHAND_V1:副手火把/食物/方塊計入攜帶量,門檻不誤判0
function countAny (names) { return names.reduce((s, n) => s + count(n), 0) }
function has (name) { return count(name) > 0 }
function item (name) { return inv().find(i => i.name === name) }
function posStr () { const p = bot.entity.position; return `(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})` }
function invStr () { const m = {}; for (const i of inv()) m[i.name] = (m[i.name] || 0) + i.count; return Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}x${v}`).join(' ') || '(empty)' } // 審計2125:排序避免整理背包換槽位順序繞過瞬間完成防護
function stateLog (tag) {
  log(`[state:${tag}] pos=${posStr()} hp=${bot.health} food=${bot.food} time=${bot.time ? bot.time.timeOfDay : '?'} goal=${currentGoal} inv=${invStr()}`)
}

// [全成就主線] advancements 資料接入（伺服器 world/advancements/<muse uuid>.json）
const ADV_IDS = ["story/root", "story/mine_stone", "story/upgrade_tools", "story/smelt_iron", "story/obtain_armor", "story/lava_bucket", "story/iron_tools", "story/deflect_arrow", "story/form_obsidian", "story/enter_the_nether", "story/shiny_gear", "story/enchant_item", "story/cure_zombie_villager", "story/follow_ender_eye", "story/enter_the_end", "nether/root", "nether/return_to_sender", "nether/find_bastion", "nether/obtain_ancient_debris", "nether/fast_travel", "nether/find_fortress", "nether/obtain_crying_obsidian", "nether/distract_piglin", "nether/ride_strider", "nether/uneasy_alliance", "nether/loot_bastion", "nether/use_lodestone", "nether/netherite_armor", "nether/get_wither_skull", "nether/obtain_blaze_rod", "nether/charge_respawn_anchor", "nether/ride_strider_in_overworld", "nether/explore_nether", "nether/summon_wither", "nether/brew_potion", "nether/create_beacon", "nether/all_potions", "nether/create_full_beacon", "nether/all_effects", "end/root", "end/kill_dragon", "end/dragon_egg", "end/enter_end_gateway", "end/respawn_dragon", "end/dragon_breath", "end/find_end_city", "end/elytra", "end/levitate", "adventure/root", "adventure/voluntary_exile", "adventure/kill_a_mob", "adventure/trade", "adventure/honey_block_slide", "adventure/ol_betsy", "adventure/fall_from_world_height", "adventure/sleep_in_bed", "adventure/hero_of_the_village", "adventure/throw_trident", "adventure/shoot_arrow", "adventure/kill_all_mobs", "adventure/totem_of_undying", "adventure/summon_iron_golem", "adventure/two_birds_one_arrow", "adventure/whos_the_pillager_now", "adventure/arbalistic", "adventure/adventuring_time", "adventure/sound_of_music", "adventure/light_as_a_rabbit", "adventure/is_it_a_bird", "adventure/is_it_a_balloon", "adventure/is_it_a_plane", "adventure/crafters_crafting_crafters", "adventure/light_up", "adventure/who_needs_rockets", "adventure/under_lock_and_key", "adventure/revaulting", "adventure/blowback", "adventure/over_overkill", "husbandry/root", "husbandry/plant_seed", "husbandry/breed_an_animal", "husbandry/tame_an_animal", "husbandry/fishy_business", "husbandry/safely_harvest_honey", "husbandry/total_beelocation", "husbandry/two_by_two", "husbandry/complete_catalogue", "husbandry/tactical_fishing", "husbandry/balanced_diet", "husbandry/obtain_netherite_hoe", "husbandry/wax_on", "husbandry/wax_off", "husbandry/axolotl_in_a_bucket", "husbandry/kill_axolotl_target", "husbandry/froglights", "husbandry/leash_all_frog_variants", "husbandry/feed_snifflet", "husbandry/plant_any_sniffer_seed", "husbandry/allay_deliver_item_to_player", "husbandry/allay_deliver_cake_to_note_block", "husbandry/obtain_sniffer_egg", "husbandry/ride_a_boat_with_a_goat", "husbandry/make_a_sign_glow", "husbandry/remove_wolf_armor", "husbandry/repair_wolf_armor"]
let _advCache = null, _advAt = 0
function readAdvancements () {
  if (_advCache && Date.now() - _advAt < 30000) { bot.museAdvancements = bot.duetAdvancements = _advCache; return _advCache } // ADV_PANEL_COUNT_V1:快取命中也要寫bot,否則viewer status advancements=null面板永遠fallback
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

function setGoal (g, reason = '') { if (g !== currentGoal) { lastGoalChangeAt = Date.now(); log(taskCommit ? '[substep]' : '[goal switch]', taskCommit ? taskCommit.id + ':' : '', currentGoal, '→', g, reason ? `reason:${reason}` : '', posStr()); currentGoal = g; try { touchInfoMemory('goal', true) } catch {} const day = bot.time ? Math.floor(bot.time.age / 24000) + 1 : 1; const adv = readAdvancements(); bot.museGoal = bot.duetGoal = `Muse All Advancements Challenge Day ${day}｜Advancements ${adv.doneCount}/${adv.total}｜${displayGoalText()}` + commitGoalSuffix() } } // TASK_COMMIT_V1:承諾中小目標固定顯示,子步驟切換不算換目標



// ===== Flagship harness (KradleBench-style): events, metrics, approved skills =====
const EVENTS_FILE = path.join(__dirname, 'events.json')
const TRIGGER_FILE = path.join(__dirname, 'planner-trigger.json')
const METRICS_FILE = path.join(__dirname, 'metrics.json')
memory.metrics = memory.metrics || { deaths: 0, attempts: 0, successes: 0, failures: 0, gapTotal: 0, gapSamples: 0, taskStats: {}, startedAt: new Date().toISOString() }

// SURVIVED_CURRENT_LIFE_V1 (2026-12-15 user: Survived resets on death):
// survivalDays = whole in-game days of the CURRENT life only (death -> 0).
// worldDay = cumulative world day; playDays = cumulative real days played
// since 2026-12-13 (Asia/Taipei, day 1). Life start persists in memory.life
// so bot restarts do not reset it; only death does.
function lifeAgeNow () { return bot.time && Number.isFinite(bot.time.age) ? bot.time.age : null }
function playDaysNow (nowMs = Date.now()) {
  const tp = new Date(nowMs + 8 * 3600000) // Asia/Taipei calendar date
  const dayMs = Date.UTC(tp.getUTCFullYear(), tp.getUTCMonth(), tp.getUTCDate())
  return Math.max(1, Math.round((dayMs - Date.UTC(2026, 11, 13)) / 86400000) + 1)
}
function ensureLifeStart () {
  if (memory.life && Number.isFinite(memory.life.startedAge)) return memory.life
  const age = lifeAgeNow(); if (age == null) return null
  // First run after this feature: estimate current life start from the last
  // respawn/death real timestamp (game runs in real time, 1 tick = 50ms).
  const sinceMs = memory.lastRespawnAtMs || (memory.lastDeath && Date.parse(memory.lastDeath.at)) || null
  const startedAge = sinceMs ? Math.max(0, age - Math.max(0, Date.now() - sinceMs) / 50) : age
  memory.life = { startedAtMs: sinceMs || Date.now(), startedAge, startedDay: Math.floor(startedAge / 24000) + 1, deathsAtStart: memory.metrics.deaths || 0, estimated: !!sinceMs }
  try { saveMemory() } catch {}
  return memory.life
}
function resetLife (reason) {
  const age = lifeAgeNow()
  memory.life = { startedAtMs: Date.now(), startedAge: age == null ? 0 : age, startedDay: age == null ? null : Math.floor(age / 24000) + 1, deathsAtStart: memory.metrics.deaths || 0, reason }
  bot.museSurvival = survivalInfo()
  try { saveMemory() } catch {}
  log('[survival days] death resets to zero, new life begins reason=', reason, 'worldDay=', bot.museSurvival.worldDay)
  return memory.life
}
function survivalInfo () {
  const age = lifeAgeNow(); const life = ensureLifeStart()
  const worldDay = age == null ? null : Math.floor(age / 24000) + 1
  const survivalDays = (age == null || !life) ? 0 : Math.max(0, Math.floor((age - life.startedAge) / 24000))
  return { survivalDays, worldDay, playDays: playDaysNow(), lifeStartedAtMs: life ? life.startedAtMs : null, deaths: memory.metrics.deaths || 0 }
}
{ const _floor = readDeathsFloor(); if (_floor > (memory.metrics.deaths || 0)) { log('[death count restored] memory deaths=', memory.metrics.deaths, 'floor tier=', _floor, 'take lower bound'); memory.metrics.deaths = _floor } }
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
    log('[event-triggered planning]', type, JSON.stringify(detail).slice(0, 160))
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
  if (currentSkill === 'escapeWater' || (typeof physicallyInWater === 'function' && physicallyInWater()) || (bot.oxygenLevel ?? 20) <= 16) { reflexPending = reason; log('[event bus] in water/self-rescue, do not preempt with combat reflex', reason, 'oxygen=', bot.oxygenLevel); return }
  if (!near) { reflexPending = reason; log('[event bus] no hostiles within 16 blocks, not preempting with fleeOrFight', reason, 'hp=', bot.health); return }
  if (!urgent) { reflexPending = reason; return }
  if (reflexBusy || Date.now() - lastReflexAt < 1500) { reflexPending = reason; return }
  if (_execOwner && !['fleeOrFight', 'escapeWater'].includes(_execOwner)) { globalThis.__combatReflex = true; reflexPending = reason; log('[arbitration] survival action in progress, reflex to pending, not parallel', _execOwner, reason); return } // ARBITER_V1
  reflexBusy = true; lastReflexAt = Date.now(); reflexPending = null
  const t0 = Date.now()
  globalThis.__combatReflex = true
  if (inSingleSlot()) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.stopDigging() } catch {}; try { bot.clearControlStates() } catch {} } // INTENT_V1槽外反射只送意圖
  log('[event bus] Emergency reflexes activated', reason, 'hp=', bot.health, 'Hostile=', near ? near.name + '@' + nearD.toFixed(1) : 'none', 'Event seq=', ev && ev.seq)
  ;(async () => {
    try {
      const acted = typeof fleeOrFight === 'function' ? await runSkill('fleeOrFight', async () => { globalThis.__inCombatReflex = true; try { return await fleeOrFight() } finally { globalThis.__inCombatReflex = false } }, () => true) : false
      if ((!acted || bot.health < 16) && typeof eatIfNeeded === 'function') await eatIfNeeded()
      log('[event bus] emergency reflex complete', reason, 'Reaction latency ms=', Date.now() - t0, 'hp=', bot.health)
    } catch (e) { log('[event bus] reflex error', e.message) } finally {
      globalThis.__inCombatReflex = false; globalThis.__combatReflex = false; reflexBusy = false
      if (reflexPending && bot.health > 0) { const r = reflexPending; reflexPending = null; lastReflexAt = 0; requestReflex(r, ev) }
    }
  })()
}
for (const t of ['damage', 'low_hp', 'hostile_near']) eventBus.on(t, ev => { if (started && bot.health > 0) requestReflex(t, ev) })
for (const t of ['task_complete', 'task_failed', 'plan_done', 'dawn', 'nightfall', 'death', 'plan_arrived']) {
  eventBus.on(t, () => { try { refreshQueue('Event:' + t) } catch {} // 佇列即時重排,不等1.5s預排定時器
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
    log('[adopted preemption] urgent plan interrupts low-priority task', currentSkill, 'plan=', plan.id, 'adoption to interruption seconds=', latency)
  } else {
    log('[adopted queue-jump] Urgent plan waits for task boundary', plan.id, 'current=', currentSkill || 'none', 'hp=', bot.health, 'hostileClose=', !!hostileClose, 'nightExposed=', !!exposed, 'Adoption to arrival seconds=', latency)
  }
}
// plan-queue.json 即時 watch:規劃計畫一寫入就標記+重排佇列,主迴圈下個邊界優先拾取(安全閘不變)
let planArrivedAt = 0
let announcedPlanId = '' // 審計0225:fs.watch同一計畫觸發3次,plan_arrived事件三連發
try {
  fs.watch(path.join(__dirname, 'plan-queue.json'), () => {
    planArrivedAt = Date.now()
    try { const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'plan-queue.json'), 'utf8'))
      if (plan && plan.id && plan.id !== lastPlanId && plan.id !== announcedPlanId) { announcedPlanId = plan.id; log('[event bus] new plan arrived', plan.id, 'priority=', plan.priority || 'normal'); recordEvent('plan_arrived', { planId: plan.id, priority: plan.priority || 'normal' })
        if (plan.priority === 'urgent') requestUrgentInterrupt(plan) } } catch {}
  })
} catch (e) { console.log('[event bus] plan watch failed; falling back to main-loop pickup', e.message) }
// ADOPTED_DIRECT_V1: 採納白名單簡單動作直注佇列,不等 planner;watch 到達即中斷低優先任務
let announcedAdoptedId = ''
try {
  fs.watch(__dirname, (ev, fn) => { if (fn && fn !== 'adopted-queue.json') return;
    try { const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'adopted-queue.json'), 'utf8'))
      if (plan && plan.id && plan.id !== announcedAdoptedId) { announcedAdoptedId = plan.id; log('[adopt direct] arrived', plan.id, 'Task:', (plan.tasks||[]).map(t=>t.id).join(' → ')); requestUrgentInterrupt(plan) } } catch {}
  })
} catch (e) { console.log('[adopted direct] watch failed, falling back to main loop pickup', e.message) }
// ===== 事件匯流排訂閱者結束 =====
function metricsSnapshot () {
  const m = memory.metrics
  const perTask = {}
  for (const [k, v] of Object.entries(m.taskStats || {})) perTask[k] = { ...v, successRate: v.attempts ? +(v.successes / v.attempts).toFixed(3) : null }
  return { at: new Date().toISOString(), deaths: m.deaths, attempts: m.attempts, successes: m.successes, failures: m.failures,
    successRate: m.attempts ? +(m.successes / m.attempts).toFixed(3) : null,
    avgGapMs: m.gapSamples ? Math.round(m.gapTotal / m.gapSamples) : null, gapSamples: m.gapSamples,
    nightsHp15: memory.nightsHp15 || 0, pillar: { attempts: m.pillarAttempts || 0, success: m.pillarSuccess || 0, rate: m.pillarAttempts ? +((m.pillarSuccess || 0) / m.pillarAttempts).toFixed(3) : null }, place: { attempts: m.placeAttempts || 0, success: m.placeSuccess || 0 }, watchdogRestarts: m.watchdogRestarts || 0, milestones: { bed: !!memory.bed, farm: !!memory.farm, animalPen: !!memory.animalPen, treehouse: !!memory.treehouse },
    score: (() => { try { const adv = readAdvancements(); const sr = m.attempts ? m.successes / m.attempts : 0; return { total: +(adv.doneCount * 2 + sr * 30 - m.deaths * 5 + (memory.nightsHp15 || 0) * 3).toFixed(1), advancements: adv.doneCount, successRate: +sr.toFixed(3), deaths: m.deaths, formula: 'advancements*2+success rate*30-deaths*5+safe nights*3 (Kradle/MineCollab-style composite evaluation)' } } catch { return null } })(),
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
      if (fs.statSync(full).size > 32768) { log('[approved skill rejected] Too large', f); continue }
      const src = fs.readFileSync(full, 'utf8')
      const m = src.match(/^\/\/ coder-skill (\{.*\})\n/)
      if (!m) { log('[approved skill rejected] missing coder-skill header (old format no longer executed in main program)', f); continue }
      const meta = JSON.parse(m[1])
      const code = src.slice(m[0].length)
      if (!/^[a-zA-Z][a-zA-Z0-9_]{2,40}$/.test(meta.id || '')) { log('[approved skill rejected] id format error', f); continue }
      const problems = coderSandbox.reviewCode(code)
      if (problems.length) { log('[approved skill rejected] Review not passed', f, problems.join(';')); continue }
      APPROVED_SKILLS[meta.id] = { id: meta.id, requires: meta.requires, provides: meta.provides, code }
      _approvedMtimes[f] = fs.statSync(full).mtimeMs
      SKILLS[meta.id] = { requires: meta.requires || 'planner skill', provides: meta.provides || 'custom skill output' }
      log('[approved skill load-sandbox]', meta.id, 'from', f)
    } catch (e) { log('[approved skill load failed]', f, e.message) }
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
    if (changed) { log('[approved skill hot-reload] Change detected; reloading'); loadApprovedSkills(); registerApprovedTasks() }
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
// WATER_PREEMPT_V1 (2026-12-15 drowned): escapeWater intent queued at priority 98
// but gatherWood->explore->goto->digPath swallowed every interrupt as a plain
// goto failure and retried new directions for ~25s until oxygen hit 0. The
// running skill must unwind immediately so the lifesaving intent can dispatch.
function waterEmergency () {
  try { return !globalThis.__inWaterReflex && currentSkill !== 'escapeWater' && physicallyInWater() && (eyeInWater() || (bot.oxygenLevel ?? 20) <= 16) } catch { return false }
}
function throwIfWaterEmergency (where = '') {
  if (!waterEmergency()) return false
  globalThis.__waterReflex = true; globalThis.__policyCancel = true
  try { bot.pathfinder.setGoal(null) } catch {}
  try { bot.stopDigging() } catch {}
  log('[water preempt] aborting', currentSkill || 'task', where, 'oxygen=', bot.oxygenLevel, posStr(), 'yielding slot to escapeWater')
  throw new Error('WATER_REFLEX_INTERRUPT')
}
// WATER_OPS_V2 (2026-12-16 user: optimize in-water operation): oxygen is a
// time budget (~0.75s per point, 20 = ~15s). Every water strategy is priced
// against it before starting; enclosed submerged pockets (solid ceiling,
// head underwater) must not burn that budget on surfacing / unverified
// clear-column / through-wall shore swims that cannot work there.
function oxygenBudgetMs (o2) { return Math.max(0, (o2 ?? 20) - 3) * 750 }
function waterOpsDecision (i = {}) { // pure, unit-tested
  const o2 = i.oxygen ?? 20
  const budget = oxygenBudgetMs(o2)
  const enclosed = !!i.eyeWater && !!i.ceilingSolid
  const digOk = i.digMs != null && i.digMs <= budget
  let order
  if (enclosed) {
    order = []
    if (i.hasAirPocketItem) order.push('airPocket')
    if (digOk) order.push('digOverhead')
    order.push('digStair', 'placeStair', 'pillar')
    if (i.verifiedClearColumn) order.push('clearColumn')
    if (!i.hasAirPocketItem && !digOk) order.push('digOverheadLastResort')
  } else if (i.eyeWater || o2 <= 16) {
    order = ['surface']
    if (i.hasAirPocketItem && o2 <= 14) order.unshift('airPocket')
    order.push('shoreSwim', 'placeStair', 'digShore', 'pillar', 'boat')
  } else {
    order = ['shoreSwim', 'walkOut', 'placeStair', 'digShore', 'pillar', 'boat']
  }
  return { enclosed, budgetMs: budget, digOk, order, reason: enclosed ? 'enclosed submerged: ceiling solid, surfacing/shore swim cannot work' : 'open water' }
}
function ceilingSolidAbove () { try { const b = bot.blockAt(bot.entity.position.offset(0, 2.2, 0)); return !!(b && b.boundingBox === 'block' && !WATER_BLOCKS.includes(b.name)) } catch { return false } }
function hasAirPocketItem () { try { return inv().some(i => /_door$/.test(i.name) || /_fence_gate$/.test(i.name) || ['ladder'].includes(i.name) || /_sign$/.test(i.name)) } catch { return false } }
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
  log('[hostile in water] abort slow digging/zigzag fleeing', h.name, 'Distance', d0.toFixed(1), 'hp=', bot.health.toFixed(1), posStr())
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
  if (lands.length) { const _land = lands[0]; log('[water hostile] Sprint-swim toward dry shore target', _land.toString(), 'Distance', _land.distanceTo(bot.entity.position).toFixed(1), 'Tried shore points', _memH.triedLands.size); const _prog = await swimToward(_land, 6000); if (!await sustainedDry(600, 1000)) { _memH.triedLands.add(`${_land.x},${_land.y},${_land.z}`); log('[hostile in water] shore point no progress, marking tried progress=', _prog.toFixed(1), 'Switch to next shore point/side pillar') } }
  else if (!await tryPillarEscape()) { // 岸點試盡:旁柱墊高脫水,失敗才背敵游
    const dx = bot.entity.position.x - h.position.x; const dz = bot.entity.position.z - h.position.z; const len = Math.hypot(dx, dz) || 1
    log('[hostile in water] No dry shore/pillaring failed; swim away from enemy to gain distance')
    await swimToward(bot.entity.position.offset(dx / len * 12, 0, dz / len * 12), 5000)
  }
  if (bot.health > 0 && physicallyInWater() && h.isValid !== false && bot.entity.position.distanceTo(h.position) < 3 && typeof raiseShield === 'function') { try { await bot.lookAt(h.position.offset(0, 1, 0)); await raiseShield(500) } catch {} }
  log('[water hostile] Distance after handling', h.isValid === false ? 'Enemy gone' : bot.entity.position.distanceTo(h.position).toFixed(1), 'hp=', bot.health.toFixed(1), posStr())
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
  log('[leave boat] Clearing ghost vehicle', v.name || v.type || '', 'Distance=', Number.isFinite(d) ? d.toFixed(1) : 'No coordinates', why, posStr())
  bot.vehicle = null
  boatCooldownUntil = Math.max(boatCooldownUntil, Date.now() + 300000) // 幽靈船後5分鐘不再上附近船
  return true
}
let dismountFailStreak = 0
async function dismountIfRiding (reason = '') {
  if (!bot.vehicle) return false
  if (clearPhantomVehicle(reason)) return true
  log('[dismount]', reason, 'vehicle=', bot.vehicle.name || bot.vehicle.type, posStr())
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
  } catch (e) { log('[dismount] Failed', e.message) } finally {
    try { bot.setControlState('sneak', false) } catch {}
    try { bot._client.write('player_input', { inputs: { shift: false } }) } catch {}
  }
  if (bot.vehicle && clearPhantomVehicle(reason + ':after dismounting boat')) { dismountFailStreak = 0; log('[dismount boat] result vehicle= false(ghost cleared)', posStr()); return true }
  // audit0825:連續2次下船失敗且已離水落地=伺服器端早已下船、僅本地殘留,清掉防escapeWater/watchdog死迴圈
  if (bot.vehicle && !physicallyInWater() && bot.entity.onGround && ++dismountFailStreak >= 2) {
    log('[leave boat] Repeated failures and landed on land; clearing residual vehicle', posStr()); bot.vehicle = null; dismountFailStreak = 0
    boatCooldownUntil = Math.max(boatCooldownUntil, Date.now() + 300000)
  } else if (!bot.vehicle) dismountFailStreak = 0
  log('[dismount boat] result vehicle=', !!bot.vehicle, posStr())
  return !bot.vehicle
}
let waterReflexCooldownUntil = 0 // 審計0355:escapeWater失敗(仍在水但有空氣)後冷卻20s,讓主任務脫困挖掘不被反射每3秒打斷;氧氣<=8仍立即觸發
async function sustainedDry (holdMs = 1200, waitMs = 2500) { // 審計0355:浮沉短暫出水面不算上岸,須持續離水且落地/上船
  const t0 = Date.now(); let drySince = 0
  while (Date.now() - t0 < waitMs && bot.health > 0) {
    if (bot.vehicle && physicallyInWater()) { drySince = 0; await sleep(150); continue } // 審計0655:在船上(水中)不算上岸;audit0825陸地落地殘留vehicle不擋上岸判定
    if (!physicallyInWater() || shallowGrounded()) { try { bot.setControlState('jump', false) } catch {}; if (!drySince) drySince = Date.now(); if (Date.now() - drySince >= holdMs && bot.entity.onGround) { if (bot.vehicle) clearPhantomVehicle('sustainedDry landed on land'); return true } } else drySince = 0 // WATER_DEF_V1淺岸站穩眼離水氧氣滿=上岸,不再游泳輪替
    await sleep(150)
  }
  return false
}
function clearSwimControls () { for (const c of ['forward','back','left','right','sprint']) try { bot.setControlState(c, false) } catch {} }
async function swimSurface (ms = 3000) {
  if (eyeInWater() && ceilingSolidAbove()) { log('[water ops] solid ceiling overhead, surfacing impossible here, skip surface attempt oxygen=', bot.oxygenLevel, posStr()); return false } // WATER_OPS_V2
  const t0 = Date.now(); const startO2 = bot.oxygenLevel ?? 20
  bot.setControlState('jump', true); bot.setControlState('sprint', true)
  try { await bot.look(bot.entity.yaw, -0.35) } catch {}
  while (Date.now() - t0 < ms && !waterSafe()) {
    if (!eyeInWater() && (bot.oxygenLevel ?? 20) >= Math.min(20, startO2 + 2)) break
    await sleep(200)
  }
  bot.setControlState('sprint', false)
  log('[water self-rescue] surface attempt oxygen', startO2, '→', bot.oxygenLevel, 'eyeWater=', eyeInWater(), posStr())
  return !eyeInWater()
}
// AUDIT0655:岸唇下空氣層困5.5分hp7.1->1.1。候選在最近環湊滿8個全是stand y=surfY+1
// 的高岸(站上需爬1.2格,游泳跳不上去,旁柱/放階全失敗),stand y<=surfY的低岸
// (爬0.2格)不在池內,試盡清記憶重試同岸。掃描須找到低岸或擴到16格才停,
// 評分對高於水面的站立格連續加重(距離與爬升成本一起權衡,非硬排除高岸)。
function landCandidateScore (dist, y, surfY) { return dist + Math.max(0, y - surfY) * 6 + Math.max(0, y - surfY - 1) * 4 }
function landScanEnough (ys, surfY, ring, maxR) { return ys.length >= 8 && (ys.some(y => y <= surfY) || ring >= Math.min(16, maxR)) }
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
    if (landScanEnough(out.map(l => l.y), surfY, r, maxR)) break // AUDIT0655:全高岸不算湊滿,繼續擴環找低岸
  }
  // audit1255死亡#66/#67:最近岸是陡崖頂,朝崖游卡水下遮擋溺死;低岸優先(AUDIT0655評分見上)
  return out.sort((a, b) => landCandidateScore(a.distanceTo(bot.entity.position), a.y, surfY) - landCandidateScore(b.distanceTo(bot.entity.position), b.y, surfY)).slice(0, 8)
}
function swimProgressXZ (start, target, cur) { return Math.hypot(target.x - start.x, target.z - start.z) - Math.hypot(target.x - cur.x, target.z - cur.z) } // AUDIT0655
async function swimToward (target, ms = 4500) {
  const start = bot.entity.position.clone(); const startDist = target ? start.distanceTo(target) : 0
  bot.setControlState('forward', true); bot.setControlState('sprint', true)
  const t0 = Date.now(); let lastPos = start.clone(); let lastCheck = Date.now(); let drySince = 0
  while (Date.now() - t0 < ms && bot.health > 0) { // audit0555:1格淺水跳躍浮沉feet瞬間高於水面使waterSafe() flicker,舊版游泳段0.5s中止x14輪原地卡水溝;須持續離水+落地600ms才算上岸停游
    if (!physicallyInWater() && bot.entity.onGround) { if (!drySince) drySince = Date.now(); if (Date.now() - drySince >= 600) break } else drySince = 0
    // WATER_OPS_V2 sprint-swim: holding jump only bobs at the surface (slow).
    // Head submerged -> jump to surface; head clear -> release jump and
    // sprint-swim horizontally (fast swim pose), look level toward target.
    const _eye = eyeInWater()
    try { bot.setControlState('jump', _eye && !ceilingSolidAbove()) } catch {}
    try { bot.setControlState('sprint', true); bot.setControlState('forward', true) } catch {}
    if (target) { try { await bot.lookAt(new Vec3(target.x + 0.5, Math.min(target.y + 0.4, bot.entity.position.y + (_eye ? 1.2 : 1.55)), target.z + 0.5)) } catch {} } // audit1255:岸點y高時仰頭撞崖面卡住
    await sleep(150)
    if (Date.now() - lastCheck >= 1200) {
      const moved = Math.hypot(bot.entity.position.x - lastPos.x, bot.entity.position.z - lastPos.z) // audit1955死亡#77:水面bobbing的y位移>0.6使3D無進展判定永不觸發,同XZ卡135s;只算水平位移
      if (moved < 0.35) { log('[water self-rescue] position not progressing, changing strategy movedXZ=', moved.toFixed(2), 'oxygen=', bot.oxygenLevel, posStr()); break }
      lastPos = bot.entity.position.clone(); lastCheck = Date.now()
    }
  }
  clearSwimControls(); bot.setControlState('jump', true)
  // AUDIT0655:progress用3D距離,水柱浮沉y60->62.5假進展1.4-1.9,XZ不動卻跳過挖岸/旁柱輪替同岸點。只算水平。
  const progress = target ? swimProgressXZ(start, target, bot.entity.position) : Math.hypot(bot.entity.position.x - start.x, bot.entity.position.z - start.z)
  log('[water self-rescue] Swim segment progress=', progress.toFixed(1), 'oxygen=', bot.oxygenLevel, posStr())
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
    // WATER_OPS_V2: column must be verified open upward (water/air only until
    // two air cells); a pocket ceiling a few cells up is not a clear column.
    let airRun = 0; let open = false
    for (let dy = 1; dy <= 14; dy++) {
      const b = bot.blockAt(base.offset(dx, dy, dz))
      if (!b) break
      if (b.name === 'air' || b.name === 'cave_air') { if (++airRun >= 2) { open = true; break } continue }
      if (WATER_BLOCKS.includes(b.name)) { airRun = 0; continue }
      break // solid ceiling: enclosed pocket, not clear
    }
    if (open) cols.push(base.offset(dx, 0, dz))
  })
  cols.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))
  const mem = waterMemSync()
  let fresh = cols.filter(c => !mem.triedCols.has(`${c.x},${c.z}`))
  if (!fresh.length && cols.length) { log('[water self-rescue] All clear water columns tried, clear memory and rotate to a new set of directions'); mem.triedCols.clear(); fresh = cols }
  for (const c of fresh.slice(0, (bot.oxygenLevel ?? 20) <= 6 ? 1 : 3)) { // WATER_OPS_V2 low oxygen: nearest verified column only
    mem.triedCols.add(`${c.x},${c.z}`)
    log('[water self-rescue] Swim sideways to clear water column', c.toString(), 'Distance', c.distanceTo(bot.entity.position).toFixed(1), 'oxygen=', bot.oxygenLevel)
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
    log('[water self-rescue] on boat toward shore', land.toString(), 'Distance', land.distanceTo(bot.entity.position).toFixed(1))
    try { await bot.lookAt(land.offset(0.5, 0.4, 0.5)) } catch {}
    bot.setControlState('forward', true); bot.setControlState('sprint', true)
    await sleep(4000); clearSwimControls()
  } else log('[water self-rescue] on boat 32 blocks no shore, dismount to swim/dig stairs, change strategy')
  const _dismounted = await dismountIfRiding('Boat to shore/no shore, dismount')
  if (await sustainedDry(1000, 2500)) { log('[water self-rescue] dismounted and reached shore successfully', posStr()); return true }
  boatCooldownUntil = Date.now() + (_dismounted ? 60000 : 300000) // audit0825:下船失敗=幽靈vehicle風險,5分鐘不再上船
  log('[water self-rescue] Still in water after leaving boat; boat cooldown 60s, switch to swimming/digging stairs', posStr())
  return false
}
async function tryBoatEscape () {
  if (Date.now() < boatCooldownUntil && (bot.oxygenLevel ?? 20) > 8) return false // 審計0655:剛下船未上岸不立刻重上同一艘船空轉
  const nearBoat = Object.values(bot.entities || {}).find(e => e?.position && /(^|_)boat$/.test(e.name || '') && e.position.distanceTo(bot.entity.position) < 4)
  if (nearBoat) { try { bot.mount(nearBoat); await sleep(700); if (bot.vehicle) { log('[water self-rescue] Boarded nearby boat'); return await boatToShore() } } catch (e) { log('[water self-rescue] Failed to board nearby boat', e.message) } }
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
    log('[water self-rescue] place boat/board boat vehicle=', !!bot.vehicle, 'oxygen=', bot.oxygenLevel)
    return bot.vehicle ? await boatToShore() : false
  } catch (e) { log('[water self-rescue] boat placement failed', e.message); return false }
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
      if (!okPlace || !verified) { log('[water self-rescue] side pillar placement not verified successful, disable this direction', target.toString(), 'mat=', mat); noRise++; continue }
      placedTotal++
      log('[water self-rescue] side pillar raised, verified', target.toString(), 'mat=', mat, 'remaining', count(mat), '(original', beforeCount, ')')
    }
    // 試爬:朝柱頂游跳,驗證真的升高/離水
    const yBeforeClimb = bot.entity.position.y
    bot.setControlState('jump', true); bot.setControlState('forward', true)
    try { await bot.lookAt(new Vec3(target.x + 0.5, target.y + 1, target.z + 0.5)) } catch {}
    await sleep(2200); clearSwimControls(); bot.setControlState('jump', true)
    if (await sustainedDry()) return true
    if (bot.entity.position.y > yBeforeClimb + 0.5 && bot.entity.onGround) { log('[water self-rescue] standing on side pillar', posStr()); if (await sustainedDry(1500, 3000)) return true }
    noRise++
    log('[water self-rescue] Side pillar did not rise noRise=', noRise, 'placedTotal=', placedTotal, posStr())
  }
  if (noRise >= 2) log('[water self-rescue] Side pillar failed to rise 2 times in a row, stop pillaring, save materials mat=', mat, 'remaining', count(mat))
  return bot.entity.position.y > startY + 0.5 && await sustainedDry()
}
async function digAboveIfBlocked () {
  const head = bot.blockAt(bot.entity.position.offset(0, 2, 0))
  if (head?.boundingBox === 'block') {
    // WATER_OPS_V2: equip the right tool first; digTime with dirt in hand
    // (sand 18.75s) wrongly vetoed digging that a shovel does in budget.
    try { await equipToolForBlock(head, { keepJump: true }) } catch {}
    if (!inv().some(i => i.name.endsWith('_pickaxe') || i.name.endsWith('_shovel')) && (bot.oxygenLevel ?? 20) > 12) await craftPickaxeForEscape() // audit1155; low oxygen: no crafting, spend budget escaping
    let _ms = 0; try { _ms = bot.digTime(head) } catch {}
    const _hAbove = typeof nearestHostile === 'function' ? nearestHostile(12) : null
    if (_ms > 60000 || ((_hAbove || bot.health <= 8) && _ms > 4000)) { log('[water self-rescue] Overhead', head.name, 'Estimated digging', Math.round(_ms / 1000), 's', _hAbove ? 'enemy near' + _hAbove.name : '', 'hp=', bot.health.toFixed(1), 'No slow digging, switch to horizontal swim/side pillar'); return false } // SURVIVAL_B_V1死亡#64頭頂dirt18.75s被射死
    // audit1525死亡#71:頭沉水挖grass_block預估22.5s>滿氧約15s,氧氣耗盡仍續挖溺死。
    // 頭在水中時挖掘預估必須小於剩餘氧氣預算(每氧點約0.75s,留5點上浮),否則禁挖改橫游找淨空水柱/旁柱。
    const _oxyA = bot.oxygenLevel ?? 20
    if (eyeInWater() && _ms > Math.max(3000, (_oxyA - 5) * 650)) { log('[water self-rescue] Overhead', head.name, 'Estimated digging', Math.round(_ms / 1000), 's exceeds oxygen budget oxygen=', _oxyA, 'No slow digging, switch to horizontal swim/side pillar'); return false }
    const _softAbove = ['dirt','grass_block','coarse_dirt','rooted_dirt','sand','red_sand','gravel','clay','mud','moss_block','snow_block','podzol','mycelium'].includes(head.name)
    log('[water self-rescue] Digging overhead obstruction', head.name, 'Estimated ms=', Math.round(_ms), 'oxygen=', _oxyA); try { return await digBlock(head, _softAbove ? ['iron_shovel','stone_shovel','wooden_shovel','iron_pickaxe','stone_pickaxe','wooden_pickaxe'] : ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe','wooden_axe'], { keepJump: true }) } catch { return false }
  }
  return false
}
async function craftPickaxeForEscape () {
  // 審計0525 P0:背包無鎬(birch_logx10/cobblestonex6)水中徒手挖石37-50s/格,固定30s逾時永遠歸零。
  // 挖階梯前先就地合成鎬:有cobble>=3直接石鎬,否則木鎬;工作台放鄰格(水格可放,靠牆/底參考面)。
  const picks = ['netherite_pickaxe','diamond_pickaxe','iron_pickaxe','stone_pickaxe','golden_pickaxe','wooden_pickaxe']
  if (picks.some(n => has(n))) { await equipBest(picks); return true } // CRAFT_PICKAXE_FIRST_V1
  const canStone = countAny(['cobblestone','cobbled_deepslate']) >= 3
  const logItem = inv().find(i => LOGS.includes(i.name))
  if (!canStone && !logItem && countAny(PLANKS) < 3) { log('[water self-rescue] no pickaxe and insufficient materials to craft (need logs/planks or cobble>=3), switching to soft-block direction/long-timeout hand digging'); return false }
  log('[water self-rescue] No pickaxe, craft on spot first', canStone ? 'stone_pickaxe' : 'wooden_pickaxe', 'Backpack', invStr())
  const jumpHold = setInterval(() => { try { bot.setControlState('jump', true) } catch {} }, 200) // 合成窗開啟會清jump,保持浮面防沉水
  try {
    while (countAny(PLANKS) < 8 && inv().some(i => LOGS.includes(i.name))) {
      const li = inv().find(i => LOGS.includes(i.name))
      if (!await craft(li.name.replace('_log', '_planks'), 1)) break
    }
    while (count('stick') < 2 && countAny(PLANKS) >= 2) { if (!await craft('stick')) break }
    if (count('stick') < 2) { log('[water self-rescue] Crafting pickaxe lacks sticks'); return false }
    if (!has('crafting_table')) {
      if (countAny(PLANKS) < 4) { log('[water self-rescue] crafting pickaxe lacks planks for crafting table planks=', countAny(PLANKS)); return false }
      if (!await craft('crafting_table')) { log('[water self-rescue] Crafting table crafting failed'); return false }
    }
    let table = null
    const p0 = bot.entity.position.floored()
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[1,1,0],[-1,1,0],[0,1,1],[0,1,-1],[1,-1,0],[-1,-1,0],[0,-1,1],[0,-1,-1]]) {
      const target = p0.offset(dx, dy, dz)
      if (bot.blockAt(target)?.name === 'crafting_table') { table = bot.blockAt(target); break }
      if (!isReplaceable(bot.blockAt(target))) continue
      if (await placeAt(target, 'crafting_table')) { table = bot.blockAt(target); log('[water self-rescue] crafting table placed', target.toString()); break }
    }
    if (!table) { // AUDIT0025: 1-wide tunnel all-solid neighbours -> ensureTable digs an alcove niche
      log('[water self-rescue] nowhere to place crafting table, trying ensureTable alcove')
      try { table = await ensureTable() } catch (e) { log('[water self-rescue] ensureTable alcove failed', e.message) }
      if (!table) return false
    }
    const want = canStone ? 'stone_pickaxe' : 'wooden_pickaxe'
    const ok = await craft(want, 1, table)
    log('[water self-rescue] Craft pickaxe result', want, ok, 'Backpack', invStr())
    if (has(want)) { await equipBest(picks); return true }
    return false
  } catch (e) { log('[water self-rescue] pickaxe crafting error', e.message); return false } finally { clearInterval(jumpHold) }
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
  }).filter(d => { if (!(d.head?.boundingBox === 'block' && !['bedrock','lava','water'].includes(d.head.name) && !(d.behind && ['lava','water'].includes(d.behind.name)))) return false; if (physicallyInWater()) return true; const _f = stairDirFluid(bot.entity.position.floored(), d.dx, d.dz); if (_f) log('[water self-rescue] stair-digging direction', d.dx, d.dz, 'Adjacent', _f.name, _f.position.toString(), 'Digging forbidden to avoid digging into water pit'); return !_f }) // audit1455; audit2025死亡#80:已在水坑中四方向皆相鄰水,fluid ban全擋digStair永不啟動,游泳/旁柱/台階耗氧溺死;水中挖岸階梯本就是自救,behind水格仍擋
    .sort((a, b) => a.score - b.score)
  log('[water self-rescue] Stair-digging direction order', scored.map(d => `${d.dx},${d.dz}:${d.head.name}/score${d.score}`).join(' '))
  for (const { dx, dz } of scored) {
    log('[water self-rescue] sealed water pit, dig stairs up escape direction', dx, dz, posStr())
    for (let step = 0; step < 10 && bot.health > 0; step++) {
      { const _h = typeof nearestHostile === 'function' ? nearestHostile(8) : null; if (_h) { log('[water self-rescue] hostile', _h.name, bot.entity.position.distanceTo(_h.position).toFixed(1), ' blocks <=8; abort stair digging, switch to swimming/sealing off'); return false } } // audit1455
      { const _f = physicallyInWater() ? null : stairDirFluid(bot.entity.position.floored(), dx, dz); if (_f) { log('[water self-rescue] stair-digging direction', dx, dz, 'Adjacent', _f.name, _f.position.toString(), 'No digging, switch to dry direction'); break } } // audit1455/audit2025水中不ban
      if (await sustainedDry(800, 1200)) return true
      const q = bot.entity.position.floored()
      const head = bot.blockAt(q.offset(dx, 1, dz)); const above = bot.blockAt(q.offset(dx, 2, dz))
      let dug = false
      const tools = ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe','wooden_axe']
      const _slowDig = (b) => { try { return bot.digTime(b) > 6000 } catch { return false } } // audit1255死亡#67:水下慢挖>6s氧氣不夠,禁挖改橫游
      // STAIR_HEADROOM_V1: pre-dig front +3 so the landing step keeps 3-high
      // clearance; optional in water, so a slow dig skips it instead of
      // aborting the escape and burning oxygen.
      const _frontTop = bot.blockAt(q.offset(dx, 3, dz)); const _frontTopAbove = bot.blockAt(q.offset(dx, 4, dz))
      if (stairHeadroomCells({ frontTop: { name: _frontTop?.name, solid: _frontTop?.boundingBox === 'block', aboveName: _frontTopAbove?.name } }).includes('frontTop') && !_slowDig(_frontTop)) { log('[water self-rescue] STAIR_HEADROOM_V1 clearing front +3 headroom', _frontTop.name, posStr()); dug = await digBlock(_frontTop, tools, { keepJump: true }) || dug }
      if (above && above.boundingBox === 'block' && !['bedrock','lava','water'].includes(above.name)) { if (_slowDig(above)) { log('[water self-rescue] Digging stairs: slow digging overhead is forbidden', above.name, 'Oxygen=', bot.oxygenLevel); return false } dug = await digBlock(above, tools, { keepJump: true }) || dug }
      if (head && head.boundingBox === 'block' && !['bedrock','lava','water'].includes(head.name)) { if (_slowDig(head)) { log('[water self-rescue] do not dig slow block ahead when digging stairs', head.name, 'Oxygen=', bot.oxygenLevel); return false } dug = await digBlock(head, tools, { keepJump: true }) || dug }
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
      if (_msP > 6000) { log('[water self-rescue] padding up underfoot, overhead', above.name, 'Slow-dig estimate', Math.round(_msP / 1000), 's oxygen=', bot.oxygenLevel, 'No slow digging, swim sideways out from cover instead'); break } // audit1255死亡#67 dirt18.7s挖到溺死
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
    const ok = bodyInCell ? (log('[water self-rescue] block underfoot would occupy body space, skipping placement that would be rejected', target.toString()), false) : await placeAt(target, mat)
    await sleep(350); bot.setControlState('jump', false)
    await sleep(250)
    log('[water self-rescue] Pillar up underfoot', target.toString(), 'ok=', ok, 'y', y0.toFixed(1), '->', bot.entity.position.y.toFixed(1), 'mat remaining', count(mat))
    if (ok && bot.blockAt(target)?.name === mat) placed++
    else if (bot.entity.position.y <= y0 + 0.2) { if (++fails >= 3) break }
    if (bot.entity.position.y > startY + 14) break
  }
  log('[water self-rescue] Pillaring under feet finished placed=', placed, 'y', startY.toFixed(1), '->', bot.entity.position.y.toFixed(1), posStr())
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
      try { await equipToolForBlock(b, { keepJump: true }) } catch {} // AUDIT0655:先裝對工具再估時,手持圓石估挖土19s誤超氧氣預算跳過挖岸(digAbove同款)
      let ms = 0; try { ms = bot.digTime(b) } catch {}
      const oxy = bot.oxygenLevel ?? 20
      if (eyeInWater() && ms > Math.max(2500, (oxy - 4) * 650)) { log('[water self-rescue] Dig bank', b.name, 'Estimate', Math.round(ms / 1000), 's exceeds oxygen budget', oxy, 'Switch to placing steps/air pocket'); continue }
      log('[water self-rescue] dig shore steps', b.name, t.toString(), 'Estimated ms=', Math.round(ms), 'oxygen=', oxy)
      if (await digBlock(b, [], { keepJump: true })) dug++
    }
    return dug > 0
  } catch (e) { log('[water self-rescue] Digging shore failed', e.message); return false }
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
    if (await placeAt(t, mat) && bot.blockAt(t)?.name === mat) { placed++; log('[water self-rescue] Place steps to go ashore', t.toString(), 'mat=', mat, 'Remaining', count(mat)) }
  }
  if (!placed) return false
  bot.setControlState('jump', true); bot.setControlState('forward', true)
  try { await bot.lookAt(new Vec3(land.x + 0.5, Math.min(land.y + 0.4, p.y + 1.4), land.z + 0.5)) } catch {}
  await sleep(2400); clearSwimControls(); bot.setControlState('jump', true)
  const ok = await sustainedDry(800, 1600)
  log('[water self-rescue] Placed step to climb shore, result ok=', ok, 'placed=', placed, posStr())
  return ok
}
async function airPocketEscape () { // 門/梯子/告示牌空氣袋:頭沉水浮不出時放門造2格空氣換氣,再續逃
  const item = inv().find(i => /_door$/.test(i.name)) || inv().find(i => ['ladder', 'oak_sign', 'birch_sign', 'spruce_sign'].includes(i.name) || /_fence_gate$/.test(i.name))
  if (!item) return false
  const feet = bot.entity.position.floored(); const o2before = bot.oxygenLevel ?? 20
  for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const t = feet.offset(dx, 0, dz)
    if (!isReplaceable(bot.blockAt(t))) continue
    log('[water self-rescue] Air pocket attempt', item.name, 'at', t.toString(), 'oxygen=', o2before)
    if (!await placeAt(t, item.name)) continue
    // 站進空氣袋等氧氣回升
    bot.setControlState('jump', false)
    try { await bot.lookAt(t.offset(0.5, 1.2, 0.5)) } catch {}
    bot.setControlState('forward', true); await sleep(900); clearSwimControls()
    for (let i = 0; i < 16 && bot.health > 0; i++) { await sleep(400); if (!eyeInWater() && (bot.oxygenLevel ?? 20) >= Math.min(20, o2before + 6)) break }
    const ok = !eyeInWater() && (bot.oxygenLevel ?? 20) > o2before
    log('[water self-rescue] air pocket result ok=', ok, 'oxygen', o2before, '->', bot.oxygenLevel, posStr())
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
    if (await placeAt(t, mat) && bot.blockAt(t)?.name === mat) { sealed++; log('[water self-rescue] Seal water-flow entrance', t.toString(), 'mat=', mat) }
  }
  return sealed > 0
}
async function walkOutShallow () { // 淺水走出:腳濕眼離水有地面,朝最近乾岸走跳,不游泳輪替
  const lands = await findLandCandidates(16)
  if (!lands.length) return false
  const land = lands[0]
  log('[water self-rescue] walk out of shallow water toward shore', land.toString(), 'Distance', land.distanceTo(bot.entity.position).toFixed(1), 'state=', waterState())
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
  setGoal('water self-rescue to shore') // 審計0525:goal曾顯示探索周遭與實際自救不符305s,HUD/state須一致
  const t0 = Date.now()
  try {
    try { bot.pathfinder.setGoal(null) } catch {}
    try { bot.stopDigging() } catch {}
    log('[water self-rescue] reflex triggered oxygen=', bot.oxygenLevel, 'hp=', bot.health, posStr(), 'Backpack', invStr())
    if (isNight() && bot.entity.position.y < 62) { memory.nightFlood = { x: Math.round(bot.entity.position.x), z: Math.round(bot.entity.position.z), at: Date.now() }; saveMemory(); log('[water self-rescue] Record night underground flooding point', memory.nightFlood.x, memory.nightFlood.z, 'Prospecting in this direction forbidden tonight') } // 審計0955:淹水後digIn更深(y53->50)又朝同方向挖回同一水體
    // 策略輪替,每段查進展;氧氣越低越先浮面/船/墊高,不等規劃
    const hostileNear = () => { try { return Object.values(bot.entities || {}).some(e => e && e.position && e !== bot.entity && /drowned|zombie|skeleton|creeper|spider|witch|enderman/.test(e.name || '') && e.position.distanceTo(bot.entity.position) < 16) } catch { return false } }
    const budgetMs = (isNight() || hostileNear()) ? 360000 : 180000 // 審計0255夜間延長;審計0525:挖階梯含合成鎬+長逾時挖掘,150s預算中途放棄重來更耗,氧氣有空氣時給足一輪
    let noProgressRounds = 0; let hostileRounds = 0 // audit1955死亡#77:敵對分支無上限continue繞過輪替
    for (let round = 0; round < 14 && bot.health > 0 && Date.now() - t0 < budgetMs; round++) {
      if (await sustainedDry(1000, 1800)) break // 審計0355:浮沉出水面不結束,持續離水落地才算上岸
      { const _h = typeof nearestHostile === 'function' ? nearestHostile(8) : null; if (_h && hostileRounds < 3) { hostileRounds++; if (await waterHostileEscape(_h)) break; continue } if (_h) log('[water self-rescue] Consecutive hostile branches', hostileRounds, ' rounds without reaching shore, switching to strategy rotation (side pillar/dig stairs/change shore), not endlessly charging the same shore') } // audit1455敵對<=8不慢挖;audit1955上限3輪
      if (waterState() === 'shallow' && await walkOutShallow()) break // WATER_DEF_V1淺水先走出
      // WATER_OPS_V2 enclosed submerged fast path: solid ceiling + head
      // underwater. Surfacing / shore swim / boat cannot work; spend the
      // oxygen budget on air pocket -> budgeted overhead dig -> dig stair
      // -> place stair/pillar, re-checking oxygen between each step.
      if (eyeInWater() && ceilingSolidAbove()) {
        const _dec = waterOpsDecision({ eyeWater: true, ceilingSolid: true, oxygen: bot.oxygenLevel ?? 20, hasAirPocketItem: hasAirPocketItem() })
        log('[water ops] enclosed submerged pocket oxygen=', bot.oxygenLevel, 'budgetMs=', _dec.budgetMs, 'order=', _dec.order.join('>'), posStr())
        if (hasAirPocketItem() && await airPocketEscape()) log('[water ops] air pocket breathing, continuing escape')
        if (await sustainedDry(800, 1200)) break
        if (eyeInWater() && ceilingSolidAbove()) {
          if (await digAboveIfBlocked()) { await swimSurface(2500); if (await sustainedDry(800, 1200)) break }
          if ((bot.oxygenLevel ?? 20) > 4 && await digStairUpEscape()) break
          if (await sustainedDry(800, 1200)) break
          if (hasAirPocketItem() && (bot.oxygenLevel ?? 20) <= 10 && await airPocketEscape()) log('[water ops] air pocket breathing after dig attempts')
          if ((bot.oxygenLevel ?? 20) > 4 && await pillarUpSelf()) break
          if (await sustainedDry(800, 1200)) break
          // last resort: verified clear column only (openWaterEscape now verifies)
          await openWaterEscape()
          if (await sustainedDry(800, 1200)) break
          if (!eyeInWater()) continue // head clear now: normal open-water rotation next round
          continue // still enclosed: next round repeats fast path, never shore-swim through walls
        }
      }
      if (eyeInWater() && (bot.oxygenLevel ?? 20) <= 14) { if (await airPocketEscape()) log('[water self-rescue] breathing in air pocket, then continuing escape'); } // WATER_PLACE_DIG_V1/WATER_OPS_V2 earlier trigger
      if (eyeInWater() || (bot.oxygenLevel ?? 20) <= 16) { await digAboveIfBlocked(); await swimSurface(3000)
        if (eyeInWater() && (bot.oxygenLevel ?? 20) <= 16) { log('[water self-rescue] Cannot surface; oxygen=', bot.oxygenLevel, 'Swim sideways to clear water column to breathe first', posStr()); await openWaterEscape() } } // SURVIVAL_B_V3
      // WATER_COLUMN_V1死亡#69:浮面y63.6腳瞬間離水舊版break結束自救,無地面落回y59同柱整夜浮沉。
      // 只有持續離水+落地(sustainedDry)才算上岸;浮面必須接著橫游到岸/墊高/挖階梯。
      if (await sustainedDry(800, 1200)) break
      const mem = waterMemSync()
      if (mem.fails >= 2 && round === 0) { // 連敗輪替:先橫游淨空+旁柱+挖階梯,不再先朝同一岸游
        log('[water self-rescue] Consecutive failures in same area', mem.fails, ' times, strategy rotation: swim across clear water→side pillar→dig stairs→boat→change shore point')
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
      if (!lands.length && allLands.length) { log('[water self-rescue] all shore points tried with no progress, clearing memory, changing anchor/rotating eight directions'); mem.triedLands.clear(); lands = [] }
      let progressed = false
      for (const land of lands.slice(0, 3)) {
        log('[water self-rescue] swimming toward shore round=', round, 'goal', land.toString(), 'Distance', land.distanceTo(bot.entity.position).toFixed(1), 'oxygen=', bot.oxygenLevel)
        const prog = await swimToward(land, (bot.oxygenLevel ?? 20) <= 8 ? 2500 : 5000)
        if (await sustainedDry(600, 1000)) { progressed = true; break }
        if (prog > 1.2) { progressed = true; break }
        mem.triedLands.add(`${land.x},${land.y},${land.z}`) // 無進展岸點不再重試
        if (prog <= 0.5) { // audit1555死亡#73:卡牆換岸點只會左右振盪耗氧,先挖岸台階/換氣再游
          if ((bot.oxygenLevel ?? 20) > 8 && await tryPillarEscape()) { progressed = true; break } // WATER_SIM_V1 pillar before slow underwater dig
          if (await placeShoreStair(land)) { progressed = true; break } // WATER_PLACE_DIG_V1/AUDIT0325:字面\n原吞掉挖岸迴圈
          for (let _k = 0; _k < 4; _k++) { if (!await digShoreStep(land)) break; const p2 = await swimToward(land, 4000); if (p2 > 0.5 || await sustainedDry(600, 1000)) { progressed = true; break } await swimSurface(2000) }
          if (progressed) break
          if ((bot.oxygenLevel ?? 20) <= 10) { await swimSurface(2500); break }
        }
        if (eyeInWater()) { await openWaterEscape(); if (!eyeInWater()) { progressed = true; break } log('[water self-rescue] Head still submerged and no progress toward shore, stop trying shore points, dig stairs/pillar up instead audit2025'); break } // SURVIVAL_B_V3; audit2025死亡#80連試三岸點耗氧,挖階梯被氧氣門檻跳過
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
          log('[water self-rescue] no shore, swim directionally toward anchor', a.x, a.y, a.z, 'Distance', Math.hypot(a.x - bot.entity.position.x, a.z - bot.entity.position.z).toFixed(0), 'oxygen=', bot.oxygenLevel)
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
      try { memory.shoreBlacklist = { x: Math.round(bot.entity.position.x), z: Math.round(bot.entity.position.z), until: Date.now() + 900000 }; saveMemory(); log('[water self-rescue] Shore landing point blacklisted for 15 minutes, explore/collectFood will not return', memory.shoreBlacklist.x, memory.shoreBlacklist.z) } catch {} } // audit1555死亡#72:上岸後explore/collectFood反覆回同一水岸
    else if (bot.health > 0) {
      memEnd.fails++
      // WATER_COLUMN_V1:連敗不設長冷卻擋保命(死亡#69熔斷擋反射沉底),短退避後以輪替策略重跑
      waterReflexCooldownUntil = Date.now() + ((bot.oxygenLevel ?? 20) <= 12 ? 0 : 5000)
      log('[water self-rescue] consecutive failures in same area total', memEnd.fails, 'next time force strategy change (tried shore points', memEnd.triedLands.size, 'Water column', memEnd.triedCols.size, ')')
    }
    try { memory.metrics = memory.metrics || {}; memory.metrics.waterEscapeAttempts = (memory.metrics.waterEscapeAttempts || 0) + 1; if (ok) memory.metrics.waterEscapeSuccess = (memory.metrics.waterEscapeSuccess || 0) + 1; saveMemory() } catch {}
    log('[water self-rescue] End ok=', ok, 'Success rate=', memory.metrics?.waterEscapeSuccess || 0, '/', memory.metrics?.waterEscapeAttempts || 0, 'Time taken s=', Math.round((Date.now() - t0) / 1000), 'oxygen=', bot.oxygenLevel, 'hp=', bot.health, posStr())
    // WATER_COLUMN_V1黃昏上岸即封洞:刷怪風險已到不回地表任務,先挖洞封閉
    if (ok && !physicallyInWater() && typeof nightRisk === 'function' && nightRisk().mustShelter && typeof digInNow === 'function') {
      log('[water self-rescue] Ashore and spawn risk has arrived, seal hole immediately, do not return to surface tasks', posStr())
      try { await digInNow('Water self-rescue ashore, dusk seal hole') } catch (e) { log('[water self-rescue] reached shore but cave sealing failed', e.message) }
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
  if (memory.lastScan && memory.lastScan.pos && Math.hypot(pos.x-memory.lastScan.pos[0],pos.z-memory.lastScan.pos[2])<16 && Date.now()-Date.parse(memory.lastScan.at)<300000) { log('[anti-loop] scan same area skip, advance main line first'); return true }
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) { try { await Promise.race([bot.look(yaw, 0, false), sleep(700)]) } catch {} await sleep(80) } // 審計0025:look 等待造成 scan 13-26s 佇列停頓
  const entities = Object.values(bot.entities || {}).filter(e => e && e.position && e !== bot.entity && e.position.distanceTo(pos) < 32)
    .map(e => ({ name: e.name || e.username || e.type, dist: +e.position.distanceTo(pos).toFixed(1) })).sort((a, b) => a.dist - b.dist).slice(0, 20)
  const blocks = {}
  for (const n of ['oak_log','birch_log','iron_ore','coal_ore','crafting_table','furnace','chest','water','lava','bedrock']) {
    try { const f = bot.findBlocks({ matching: bot.registry.blocksByName[n]?.id, maxDistance: 16, count: 2 }); if (f && f.length) blocks[n] = f.map(v => [v.x, v.y, v.z]) } catch {} await sleep(0)
  }
  memory.lastScan = { at: new Date().toISOString(), pos: [Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)], entities, blocks }
  saveMemory(); log('[building-block-scanSurroundings] entities', entities.length, 'Block types', Object.keys(blocks).length, posStr())
  return true
}
function sealWaterDecision (state, grounded) { return state === 'dry' ? 'seal' : (state === 'shallow' && grounded ? 'seal_shallow' : 'escape_first') } // AUDIT0725 pure
async function sealShelter () {
  // AUDIT0725 P0:淺水站穩 shallowGrounded/sustainedDry 認上岸,escapeWater 2s假成功,
  // sealShelter 卻以 isInWaterNow(shallow!=dry)拒封,夜間hp1.08暴露迴圈~7分。淺水有地面參考面:
  // 先試踏上鄰乾格,踏不上就原地封洞(牆取代腳邊水格);游泳/沉水仍先逃生(死亡#7)。
  if (sealWaterDecision(waterState(), shallowGrounded()) === 'escape_first') { log('[building-block-sealShelter] Do not seal shelter in water; go ashore first', posStr()); await escapeWater(); return false }
  if (waterState() === 'shallow') {
    const f0 = bot.entity.position.floored()
    const dry = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz]) => f0.offset(dx,0,dz)).find(q => { const g = bot.blockAt(q.offset(0,-1,0)); const a = bot.blockAt(q); return g?.boundingBox === 'block' && !WATER_BLOCKS.includes(g.name) && !WATER_BLOCKS.includes(a?.name) && a?.boundingBox !== 'block' })
    if (dry) { try { await gotoNear(dry.offset(0.5,0,0.5), 0.3, 3000) } catch {} }
    log('[building-block-sealShelter] shallow grounded shore, sealing in place if still wet', waterState(), posStr())
  }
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
  log('[block-sealShelter] placing', placed, 'Sealing face', solid, 'sheltered=', sheltered)
  if (sheltered) { memory.shelter = { x: p.x, y: p.y, z: p.z }; saveMemory(); await placeTorchIfDark(true) }
  return sheltered
}
async function craftTorches (target = 16) {
  const before = count('torch')
  while (count('torch') < target && count('coal') + count('charcoal') >= 1 && count('stick') >= 1) { if (!await craft('torch', 1)) break }
  log('[building-block-craftTorches] torches', before, '→', count('torch'))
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
    const nearbyEntities = Object.values(bot.entities || {}) // ENTITY_PERCEPTION_V1: sort by distance before capping (was arbitrary order, NPC could be cut), radius 48
      .filter(e => e && e.position && e !== bot.entity && e.name !== 'item' && e.position.distanceTo(pos) < 48)
      .map(e => ({ name: e.name || e.username || e.type, dist: +e.position.distanceTo(pos).toFixed(1), pos: [Math.round(e.position.x), Math.round(e.position.y), Math.round(e.position.z)] }))
      .sort((a, b) => a.dist - b.dist).slice(0, 24)
    const nearbyBlocks = nearbyBlocksCached() // NO_BLOCK_V1: one cached scan shared with world query (was 11+11 findBlocks radius32 every snapshot)
    const invMap = {}; for (const i of inv()) invMap[i.name] = (invMap[i.name] || 0) + i.count
    const slots = bot.inventory.slots.map((i, idx) => i ? { slot: idx, name: i.name, count: i.count, durability: (i.maxDurability && i.durabilityUsed != null) ? i.maxDurability - i.durabilityUsed : null } : null)
    const hostiles = nearbyEntities.filter(e => HOSTILES.includes(e.name)).sort((a, b) => a.dist - b.dist)
    const tod = bot.time ? bot.time.timeOfDay : null
    let biome = null; try { const b = bot.blockAt(pos); biome = b && b.biome ? (b.biome.name || b.biome.id) : null } catch {}
    let _awSnap = null // AWARENESS_V1
    try { awarenessTick(); const _invC = {}; for (const i of inv()) _invC[i.name] = (_invC[i.name] || 0) + i.count
      _awSnap = aw().snapshot({ pos: [pos.x, pos.y, pos.z], hp: Math.round(bot.health), food: bot.food, dimension: bot.game ? bot.game.dimension : null, biome, timeOfDay: tod, isNight: isNight(), secondsToSpawn: nightRisk().secondsToSpawn, inWater: physicallyInWater(), oxygen: bot.oxygenLevel ?? 20 }, { currentGoal, inventoryCounts: _invC })
      if (_awSnap && _awSnap.brief) { const _nt = nightTradeoff(); const _b = _awSnap.brief + `- Night tradeoff: agent chose ${_nt.choice}; death cost ${_nt.deathCost.score} (${_nt.deathCost.valuable.join(',') || 'no valuables'}), continue utility ${_nt.utilities.continue}/pDeath ${_nt.deathProbability.continue}, shelter utility ${_nt.utilities.shelter}/pDeath ${_nt.deathProbability.shelter}, sleep utility ${_nt.utilities.sleep}; progress gain ${_nt.progressGain}, shelter gain ${_nt.shelterGain}; ${_nt.reason}. This is information plus the local choice; the planner may override by main line/opportunity, without empty-vs-stocked binary thinking.\n` + (() => { try { const _rc = respawnChestInfo(); const _rc2 = reserveStock(); return `- Reserve safety stock (carry+chest, gap scored continuously, not a gate): ${_rc2.summary}; chest-deposit score ${_rc2.depositScore}. Top up gaps opportunistically; full stock is deprioritized, never blocks the main line.\n` + `- Respawn supply chest: anchor ${_rc.anchor ? _rc.anchor.x + ',' + _rc.anchor.y + ',' + _rc.anchor.z : 'not learned'}, distance ${_rc.anchorDist}, chest ${_rc.chest ? _rc.chest.x + ',' + _rc.chest.y + ',' + _rc.chest.z : 'none'}, score ${_rc.score}; ${_rc.reason}. The respawnChest skill can place a chest with a backup kit or retrieve it on empty inventory; the agent judges by opportunity.\n` + (() => { try { const _im = infoMemorySummary(); return _im ? `- Info memory (info-memory.json, dynamically updated): self ${_im.self ? JSON.stringify(_im.self) : 'unknown'}, inventory ${JSON.stringify(_im.inventory)}, equipment ${JSON.stringify(_im.equipment)}, progress ${JSON.stringify(_im.progress)}, world ${JSON.stringify(_im.world)}; anchors ${_im.anchors || 'none'}; chests ${_im.chests.join(' | ') || 'none'}; resource points ${_im.counts.resources}, workstations ${_im.counts.workstations || 0} (${(_im.workstations || []).join(';') || 'none'}), structures ${_im.counts.structures || 0} (${(_im.structures || []).join(';') || 'none'}), villages ${_im.counts.villages || 0}, crops ${_im.counts.crops || 0}, water ${_im.counts.water || 0}, animals ${_im.counts.animals}. Coordinates/contents may be stale; the agent judges by distance and freshness.\n` + (() => { const _v = liveVitals(); return `- Vitals (live, also info-memory self, TTL 5s): hp ${_v.hp} hunger ${_v.hunger}/20 saturation ${_v.saturation} effectiveSatiety ${_v.effectiveSatiety} regen=${_v.regen} canSprint=${_v.canSprint} satietyUrgency=${_v.urgency} topUpValue=${_v.topUpValue}. Hunger/saturation directly score eating, food foraging, night/expedition and strategy-death decisions; low saturation means the hunger bar will fall soon even if it looks full. Basic hunger mechanics: sprint needs hunger>6 (5.6 vs walk 4.3 b/s), sprint costs ~1 satiety/40 blocks (sprint-jump ~20), walk/sneak free, hunger>=18 regen (20+sat fast), hunger=0 starves 1HP/4s ignoring armor; sprintBlocksToLoseSprint=${_v.mechanics.sprintBlocksToLoseSprint} escapeReserve=${_v.mechanics.escapeReserve}.\n` })() + (typeof statusBriefLine === 'function' ? statusBriefLine() : '') + (typeof toolBriefLine === 'function' ? toolBriefLine() : '') + ((_im.recentEffects && _im.recentEffects.length) ? `- Recent completed-action effects (info cache, one per domain, replaced not stacked): ${_im.recentEffects.map(e => e.key + ' via ' + e.task + ' ' + e.ageSecs + 's ago ' + JSON.stringify(e.facts)).join('; ')}. Treat as current state until its TTL/death invalidation; do not redo an action whose effect already satisfies the need.\n` : '') : '' } catch { return '' } })() } catch { return '' } })() + (() => { try { return knowledgeBriefLine() } catch { return '' } })(); writeAtomic(BRIEF_FILE, () => _b) } } catch (e) { if (Date.now() - (globalThis.__awErrAt || 0) > 60000) { globalThis.__awErrAt = Date.now(); log('[awareness] snapshot failed', e.message) } }
    const snap = {
      schemaVersion: 2, harness: 'muse-flagship-v2', awareness: _awSnap, // AWARENESS_V1
      at: new Date().toISOString(), pos: [+pos.x.toFixed(1), +pos.y.toFixed(1), +pos.z.toFixed(1)],
      yaw: bot.entity.yaw, pitch: bot.entity.pitch, velocity: bot.entity.velocity ? [+bot.entity.velocity.x.toFixed(2), +bot.entity.velocity.y.toFixed(2), +bot.entity.velocity.z.toFixed(2)] : null,
      onGround: !!bot.entity.onGround, dimension: bot.game ? bot.game.dimension : null, biome,
      hp: bot.health, food: bot.food, foodSaturation: bot.foodSaturation ?? null, oxygen: bot.oxygenLevel ?? null,
      status: (() => { try { const _st = liveStatusDecision(); return { summary: _st.summary, urgency: _st.urgency, bubbles: _st.bubbles, airSeconds: _st.airSeconds, onFire: _st.onFire, effects: _st.effects, harmful: _st.harmful, beneficial: _st.beneficial, cureValue: _st.cureValue, combatDelta: _st.combatDelta, miningDelta: _st.miningDelta, moveDelta: _st.moveDelta, advice: _st.advice } } catch { return null } })(), // STATUS_KNOWLEDGE_V1
      xp: bot.experience ? { level: bot.experience.level, points: bot.experience.points, progress: bot.experience.progress } : null,
      heldItem: bot.heldItem ? bot.heldItem.name : null,
      weather: { raining: !!bot.isRaining, thunder: !!bot.thunderState },
      timeOfDay: tod, phase: tod == null ? null : tod < 1000 ? 'dawn' : tod < 11000 ? 'day' : nightRisk().level === 'dusk' ? 'dusk_safe' : nightRisk().level === 'return' ? 'return_shelter' : tod < 23000 ? 'spawn_dark' : 'late_night', nightRisk: logNightRisk(),
      minutesToDawn: tod == null ? null : +(((24000 - tod) % 24000) / 1000).toFixed(1),
      minutesToNight: +(nightRisk().secondsToSpawn / 60).toFixed(1), minutesToSpawn: +(nightRisk().secondsToSpawn / 60).toFixed(1),
      day: bot.time ? Math.floor(bot.time.age / 24000) + 1 : null, survival: (() => { const _sv = survivalInfo(); bot.museSurvival = _sv; return _sv })(), survivalDays: bot.museSurvival ? bot.museSurvival.survivalDays : 0, worldDay: bot.museSurvival ? bot.museSurvival.worldDay : null, playDays: bot.museSurvival ? bot.museSurvival.playDays : null, isNight: typeof isNight === 'function' ? isNight() : null,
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
      dbDecision: globalThis.__dbDecision || null, dbDecisionUse: memory.dbDecisionUse || null, // DB_DECISION_WIRING_V1
      humanTechniques: KNOWLEDGE.humanTechniques ? { categories: Object.keys(KNOWLEDGE.humanTechniques.categories || {}).length, rules: Object.values(KNOWLEDGE.humanTechniques.categories || {}).reduce((a, c) => a + (c.rules || []).length, 0) } : null, // NO_BLOCK_V1: full rules live in knowledge.json; serializing 340 rules every snapshot blocked the loop
      strategy: KNOWLEDGE.strategy ? { principle: KNOWLEDGE.strategy.principle, stages: (KNOWLEDGE.strategy.stages || []).map(s => ({ id: s.id, name: s.name, order: s.order, gate: s.gate, tasks: s.tasks, advancements: s.advancements || [] })), ironOrder: KNOWLEDGE.strategy.ironOrder, rules: KNOWLEDGE.strategy.rules, doNotUse: KNOWLEDGE.strategy.doNotUse, skillGaps: KNOWLEDGE.strategy.skillGaps } : null
    }
    bot.museSheltered = !!(sheltered || isEnclosedNow())
    try { const _day = bot.time ? Math.floor(bot.time.age / 24000) + 1 : 1; const _adv = readAdvancements(); bot.museGoal = bot.duetGoal = `Muse All Advancements Challenge Day ${_day}｜Advancements ${_adv.doneCount}/${_adv.total}｜${displayGoalText()}` + commitGoalSuffix() } catch {} // TASK_COMMIT_V1直播小目標進度每3s刷新
    ++_stateTmpSeq; writeAtomic(STATE_FILE, () => JSON.stringify(snap)) // ATOMIC_WRITE_V1: one write in flight, latest wins (async fs.writeFile + renameSync could land out of order)
    const _snapMs = Date.now() - _snapT0; if (_snapMs > 200) log('[state snapshot slow]', _snapMs, 'ms lag=', globalThis.__loopLagMs || 0, 'skill=', currentSkill || 'none')
  } catch (e) { log('[state snapshot failed]', e.message) } finally { _snapshotBusy = false }
}
// 安全閘門：只允許白名單任務、參數夾限、計畫新鮮度、失敗熔斷、夜晚限制
const PLAN_TASKS = {
  gatherWood: n => runSkill('gatherWood', async () => { if (!await ensureSurfaceAccess('gatherWood')) return false; return gatherLogs(Math.min(16, Math.max(1, n || 6))) }, () => countAny(LOGS) > 0),
  craftChain: () => { const _gear = () => inv().filter(i => /_(pickaxe|axe|sword|shovel|hoe|helmet|chestplate|leggings|boots)$/.test(i.name) || ['shield', 'furnace', 'crafting_table', 'chest'].includes(i.name) || i.name.endsWith('_boat') || i.name.endsWith('_door')).reduce((a, i) => a + i.count, 0); const _b = _gear(); return runSkill('craftChain', async () => { if (!countAny(LOGS) && countAny(PLANKS) < 3 && countAny(['cobblestone','cobbled_deepslate']) < 3 && !has('crafting_table')) { log('[missing prerequisite] craftChain no logs/planks<3/cobblestone<3/crafting table, policy defers chop trees first, not counted as failure'); globalThis.__policyCancel = true; return false } delete globalThis.__toolCraftDeferred; const r = await ensureBasics(); if (globalThis.__toolCraftDeferred) { log('[tool craft decision] craftChain deferred by scored decision, not a failure:', globalThis.__toolCraftDeferred); globalThis.__policyCancel = true; return false } return r }, () => { const fullSet = has('stone_pickaxe') && has('stone_axe') && has('stone_sword') && has('furnace'); return _gear() > _b || fullSet }) }, // TOOL_CRAFT_DECISION_V1 defer is a decision, any ranked craft counts // audit1655:工作台放置失敗table-1/dirt-2仍假成功,改目標增量或石鎬斧劍熔爐齊全
  mineStone: n => { const b0 = countAny(['cobblestone','cobbled_deepslate']); return runSkill('mineStone', () => mineStone(Math.min(32, Math.max(1, n || 11))), () => countAny(['cobblestone','cobbled_deepslate']) > b0) }, // 審計2003:原 verify >0,已有1顆時1秒假成功
  huntFood: () => { const b0 = countAny(FOODS); return runSkill('huntFood', () => hunt(), () => countAny(FOODS) > b0) }, // 食物進帳增量驗證
  collectFood: () => { const r0 = foodReserve(); const farm0 = !!memory.farm; const pen0 = !!memory.animalPen; return runSkill('collectFood', () => collectFood(), () => { const r = foodReserve(); return r.deficitScore < r0.deficitScore || r.carryCooked + r.chestCooked > r0.carryCooked + r0.chestCooked || (!farm0 && !!memory.farm) || (!pen0 && !!memory.animalPen) }) },
  getWoolBed: () => { const _bh = bedHomeInfo(); log('[bed placement decision] planner', _bh.action, _bh.score, _bh.reason); const w0 = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0); const bed0 = inv().filter(i => i.name.endsWith('_bed')).reduce((a, i) => a + i.count, 0); return runSkill('getWoolBed', () => ensureBedHome('planner'), () => !!memory.bed || inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0) > w0 || inv().filter(i => i.name.endsWith('_bed')).reduce((a, i) => a + i.count, 0) > bed0) }, // BED_HOME_V1:有床回基地安放,羊只順路
  cookFood: () => { const b0 = countAny(COOKED_FOODS); return runSkill('cookFood', async () => { if (!memory.pendingFurnace && (!countAny(RAW_FOOD_ITEMS) || (!['coal','charcoal',...LOGS,...PLANKS].some(n => has(n)) && count('stick') < 6))) { log('[prerequisite missing] cookFood has no raw food or fuel; not counted as failure'); globalThis.__policyCancel = true; return false } return cookFood() }, () => countAny(COOKED_FOODS) > b0) },
  fish: () => { const b0 = countAny(FOODS); return runSkill('fish', () => fishFood(), () => countAny(FOODS) > b0) }, // FOOD_CHAIN_V2 planner排fish但技能未註冊實證
  explore: n => runSkill('explore', async () => { const g = exploreGate('filler', 'planner'); log('[exploration decision] NO_THRESHOLD risk info:', g.risks.join(';') || 'none'); if (!await ensureSurfaceAccess('explore')) return false; return explore(Math.max(10, n || 24), null, 'filler') }), // NO_THRESHOLD
  staircaseMine: () => { const i0 = count('raw_iron') + count('iron_ingot'); return runSkill('staircaseMine', async () => { foodGateLog('staircaseMine'); return staircaseMine() }, () => count('raw_iron') + count('iron_ingot') > i0) }, // NO_THRESHOLD
  smeltIron: () => { const b0 = count('iron_ingot'); return runSkill('smeltIron', async () => { if (!has('raw_iron') || (!['coal','charcoal',...LOGS,...PLANKS].some(n => has(n)) && count('stick') < 6)) { log('[missing prerequisite] smeltIron has no raw iron or fuel, not counted as failure'); globalThis.__policyCancel = true; return false } return smeltGeneric('raw_iron', 'iron_ingot', 8) }, () => count('iron_ingot') > b0) }, // 審計0325:上游零進展時下游0秒失敗進熔斷
  craftIronGear: () => { const g0 = countAny(['iron_pickaxe','iron_sword','shield','iron_chestplate','iron_leggings','iron_boots','iron_helmet']); return runSkill('craftIronGear', async () => { if (!has('iron_ingot')) { log('[missing prerequisite] craftIronGear no iron ingots, not counted as failure'); globalThis.__policyCancel = true; return false } return ensureBasics() }, () => countAny(['iron_pickaxe','iron_sword','shield','iron_chestplate','iron_leggings','iron_boots','iron_helmet']) > g0) },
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
  craftTorches: n => { const b0 = count('torch'); return runSkill('craftTorches', async () => { if (!has('coal') && !has('charcoal')) { log('[prerequisite missing] craftTorches has no coal/charcoal; not counted as failure'); globalThis.__policyCancel = true; return false } return craftTorches(Math.min(64, Math.max(4, n || 16))) }, () => count('torch') > b0) }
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
    gotoNear: async ([x, y, z, range]) => { if (globalThis.__inWaterReflex || waterEmergency()) throw new Error('WATER_REFLEX_INTERRUPT coder goto blocked during water rescue'); return gotoNear(_coderVec(x, y, z, 96), _coderNum(range ?? 2, 0, 8), 60000) },
    equip: async ([name]) => { await equipBest([_coderName(name)]); return bot.heldItem ? bot.heldItem.name : null },
    digAt: async ([x, y, z]) => { if (globalThis.__inWaterReflex || waterEmergency()) throw new Error('WATER_REFLEX_INTERRUPT coder dig blocked during water rescue'); const v = _coderVec(x, y, z, 6); const b = bot.blockAt(v); if (!b || b.name === 'air') throw new Error('no block at target'); return digBlock(b) }, // WATER_OPS_V2 parallel coder digging burned oxygen vs escapeWater
    placeAt: async ([x, y, z, name]) => { if (globalThis.__inWaterReflex || waterEmergency()) throw new Error('WATER_REFLEX_INTERRUPT coder place blocked during water rescue'); return placeAt(_coderVec(x, y, z, 6), _coderName(name)) }
  }
}
async function runCoderCode (code, timeoutMs) {
  const r = await coderSandbox.runSandboxed({ code, apiImpl: coderApiImpl(), timeoutMs: _coderNum(timeoutMs ?? 60000, 1000, 120000), maxApiCalls: 200, log })
  for (const line of r.logs) log('[Coder output]', line)
  return r
}
async function runCoderQueue () {
  let job
  try { job = JSON.parse(fs.readFileSync(CODER_QUEUE_FILE, 'utf8')) } catch { return false }
  if (!job || !job.id || job.id === lastCoderId || typeof job.code !== 'string') return false
  const ageMs = Date.now() - Date.parse(job.createdAt || 0)
  if (!(ageMs > -300000 && ageMs < 2 * 3600 * 1000)) { log('[Coder sandbox] work expired, skip', job.id); lastCoderId = job.id; return false }
  if (nightRisk().mustShelter && !job.nightOk) { log('[Coder sandbox] deferred for night', job.id); return false }
  if (bot.health <= 10) { log('[Coder sandbox] low HP deferred', job.id, 'hp=' + bot.health); return false }
  if (physicallyInWater() && (eyeInWater() || (bot.oxygenLevel ?? 20) <= 16)) { log('[Coder sandbox] deferred in water', job.id, 'oxygen=' + bot.oxygenLevel); return false } // WATER_OPS_V2
  lastCoderId = job.id
  setGoal('Coder sandbox skill ' + job.id)
  log('[Coder sandbox] Execute', job.id, 'codeBytes=' + Buffer.byteLength(job.code))
  const r = await runCoderCode(job.code, job.timeoutMs)
  let library = null
  const skill = r.ok && r.value && r.value.skill
  if (skill && /^[a-zA-Z][a-zA-Z0-9_]{2,40}$/.test(skill.id || '') && skill.requires && skill.provides) {
    try {
      const dir = path.join(__dirname, 'skills-approved'); fs.mkdirSync(dir, { recursive: true })
      const header = '// coder-skill ' + JSON.stringify({ id: skill.id, requires: String(skill.requires).slice(0, 120), provides: String(skill.provides).slice(0, 120) }) + '\n'
      fs.writeFileSync(path.join(dir, skill.id + '.js'), header + job.code)
      library = skill.id
      log('[Coder sandbox] Successfully stored', skill.id, 'Add to whitelist after hot reload')
      loadApprovedSkills(); registerApprovedTasks()
    } catch (e) { log('[Coder sandbox] Failed to store', e.message) }
  }
  const result = { id: job.id, at: new Date().toISOString(), ok: r.ok, value: r.value ?? null, error: r.error || null, rejected: !!r.rejected, logs: r.logs, apiCalls: r.apiCalls, durationMs: r.durationMs, library }
  try { fs.writeFileSync(CODER_RESULT_FILE, JSON.stringify(result, null, 2)) } catch {}
  log('[Coder sandbox] result', job.id, r.ok ? 'Success' : 'Failure:' + r.error, 'apiCalls=' + r.apiCalls, 'Elapsed ms=' + r.durationMs)
  recordEvent(r.ok ? 'task_complete' : 'task_failed', { task: 'coder:' + job.id, error: r.error || null }, !r.ok)
  writeStateSnapshot()
  return true
}
// ===== Coder沙盒結束 =====
// Planner-written approved skills join the whitelist after review; hot-reloadable without restart
function registerApprovedTasks () {
  for (const [id, mod] of Object.entries(APPROVED_SKILLS)) {
    PLAN_TASKS[id] = n => runSkill(id, async () => { const r = await runCoderCode(mod.code, 120000); if (!r.ok) { lastFailureReason = 'Sandbox skill failed:' + r.error; return false } return r.value !== false }, () => true)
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
      if (Date.now() - (globalThis.__commitDeferLogAt || 0) > 60000) { globalThis.__commitDeferLogAt = Date.now(); log('[subgoal commitment] planner plan deferred, do not overwrite', plan.id, 'Finish/recover first', (taskCommit || pend).id, (taskCommit || pend).label) }
      return false
    } }
  if (direct) {
    plan.tasks = plan.tasks.filter(t => DIRECT_TASKS.has(t.id)).slice(0, 3)
    if (!plan.tasks.length) { log('[adopted direct] no whitelisted task, rejected', plan.id); lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; saveMemory(); return false }
    const sig = plan.tasks.map(t => t.id).join(',')
    const recent = (memory.adoptedDirectRecent || []).filter(r => Date.now() - r.at < 10 * 60 * 1000)
    if (recent.some(r => r.sig === sig && r.id !== plan.id)) { log('[adopt direct] deduplicate same task within 10 minutes, skip', sig, plan.id); lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; memory.adoptedDirectRecent = recent; saveMemory(); return false }
    memory.adoptedDirectRecent = [...recent, { sig, at: Date.now(), id: plan.id }].slice(-20)
  }
  const ageMs = Date.now() - Date.parse(plan.createdAt || 0)
  const maxAgeMs = direct ? 10 * 60 * 1000 : 2 * 3600 * 1000
  if (!(ageMs > -300000 && ageMs < maxAgeMs)) { log(direct ? '[adopt direct] expired, skip' : '[LLM planning] Plan expired or time anomaly; skipping', plan.id); if (direct) { lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; saveMemory() } else lastPlanId = plan.id; return false }
  if (direct) { lastAdoptedDirectId = plan.id; memory.lastAdoptedDirectId = plan.id; saveMemory() } else lastPlanId = plan.id
  log('[event bus] Planned pickup delay ms=', planArrivedAt ? Date.now() - planArrivedAt : -1, plan.id); planArrivedAt = 0; // 審計0025:未重置造成延遲累計到1416s誤導
  if (urgentInterrupt && urgentInterrupt.planId === plan.id) urgentInterrupt = null
  const actionStartAt = Date.now()
  lastAdoptedAction = { planId: plan.id, priority: plan.priority || 'normal', source: plan.source || null,
    commentTs: plan.commentTs || null, adoptedAt: plan.adoptedAt || null, actionStartAt: new Date(actionStartAt).toISOString(),
    commentToActionSecs: plan.commentTs ? Math.round((actionStartAt - plan.commentTs) / 1000) : null,
    adoptedToActionSecs: plan.adoptedAt ? Math.round((actionStartAt - Date.parse(plan.adoptedAt)) / 1000) : null }
  log(direct ? '[adopted direct] Start action' : '[LLM planning] plan received', plan.id, 'priority=', plan.priority || 'normal', 'Comment to action seconds=', lastAdoptedAction.commentToActionSecs, 'Adoption to action seconds=', lastAdoptedAction.adoptedToActionSecs, 'Reason:', plan.reason || '', 'Task:', plan.tasks.map(t => t.id).join(' → '))
  const results = []
  for (const t of plan.tasks.slice(0, direct ? 3 : 6)) {
    if (!direct) { try { const _ad = JSON.parse(fs.readFileSync(ADOPTED_FILE, 'utf8')); if (_ad && _ad.id && _ad.id !== lastAdoptedDirectId) { log('[adopted direct] yielding between planner tasks', _ad.id); break } } catch {} } // ADOPTED_DIRECT_V1:不等整份planner計畫跑完
    const fn = PLAN_TASKS[t.id]
    if (!fn) { log('[LLM planning] reject unknown task', t.id); results.push({ id: t.id, ok: false, error: 'unknown_task' }); continue }
    // NO_THRESHOLD:規劃任務熔斷門刪除
    // NO_THRESHOLD:規劃任務夜間延後門刪除,agent 決定夜裡執行什麼
    if (bot.health <= 0) break
    { const _pf = preflightTask(t.id); if (_pf.missing.length) log('[prerequisite info] NO_THRESHOLD do not defer', t.id, _pf.missing.join(',')) }
    try { const ok = await fn(Number(t.n)); results.push({ id: t.id, ok: !!ok }) }
    catch (e) { log('[LLM planning] Task error', t.id, e.message); results.push({ id: t.id, ok: false, error: e.message }) }
    writeStateSnapshot()
  }
  try { fs.writeFileSync(direct ? ADOPTED_RESULT_FILE : PLAN_RESULT_FILE, JSON.stringify({ planId: plan.id, at: new Date().toISOString(), priority: plan.priority || 'normal', adoptedLatency: lastAdoptedAction, results }, null, 2)) } catch {}
  if (!direct) memory.lastCompletedPlanId = plan.id; saveMemory(); log(direct ? '[adopted direct] Execution complete' : '[LLM planning] Plan execution finished', plan.id, JSON.stringify(results)); recordEvent('plan_done', { planId: plan.id, results }, results.some(r => !r.ok))
  return true
}
// ===== LLM規劃迴圈結束 =====

async function withTimeout (promise, ms, label) {
  let t
  const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`timeout:${label}`)), ms) })
  try { return await Promise.race([promise, timeout]) } finally { clearTimeout(t) }
}

let __gotoSeq = 0, __gotoActive = null // EXEC_SERIAL_V2: pathfinder goto single-flight, concurrent goto = sync A* thrash
async function gotoOnce (goal, ms = 45000, label = 'move', toolNames = null) {
  if (label !== 'flee') throwIfWaterEmergency('goto:' + label) // WATER_PREEMPT_V1
  if (singleDriverBlock('goto:' + label)) return false // INTENT_V1
  if (!bot.entity || bot.health <= 0) return false // audit1455:死亡不啟動goto
  if (bot.vehicle) await dismountIfRiding('Dismount boat before goto:' + label) // 審計0655:船上pathfinder假成功/原地不動
  const _m=label.match(/\((-?\d+), (-?\d+), (-?\d+)\)/); if(_m) label=label.replace(_m[0],'('+_m.slice(1).map(v=>Math.round(+v/4)*4).join(', ')+')') // 防繞圈:同區4格內目標共用熔斷,不換座標重試
  const gRec = gotoFailures[label]
  // 戰鬥v2:逃跑永不熔斷(死亡#8後實測goto逃跑冷卻60s,骷髏箭下原地橫移hp20->4.7)
  // NO_THRESHOLD:goto 熔斷門刪除,失敗換挖路/搭橋策略
  // SURVIVAL_B_V1:目標點在水/熔岩/樹冠時調整到同欄乾地面+1,避免goto水下/樹冠假成功困住
  try { if (typeof goal.x === 'number' && typeof goal.y === 'number' && label !== 'flee') { const gb = bot.blockAt(new Vec3(Math.floor(goal.x), Math.floor(goal.y), Math.floor(goal.z))); if (gb && (['water', 'lava'].includes(gb.name) || gb.name.endsWith('_leaves'))) { for (let gy = Math.floor(goal.y) + 6; gy > goal.y - 10; gy--) { const b2 = bot.blockAt(new Vec3(Math.floor(goal.x), gy, Math.floor(goal.z))); if (b2 && b2.boundingBox === 'block' && !b2.name.endsWith('_leaves') && !['water', 'lava'].includes(b2.name)) { log('[goto target correction]', label, gb.name, 'y', goal.y, '->', gy + 1); goal.y = gy + 1; break } } } } } catch {}
  const __myGoto = ++__gotoSeq
  if (__gotoActive) {
    if (__gotoActive.label === 'flee' && label !== 'flee') { log('[goto serialization] fleeing in progress, reject new goto', label); return false }
    log('[goto serialization] New goto preempts old goto', label, '<-', __gotoActive.label)
    try { bot.pathfinder.setGoal(null) } catch {}
  }
  __gotoActive = { seq: __myGoto, label }
  try {
    bot.pathfinder.tickTimeout = label === 'flee' ? 12 : 5 // NO_BLOCK_V2 A* sync budget cut // CPU優化:A*預設每tick40ms吃滿主執行緒,日常12ms/逃跑25ms
    const _deathWatch = new Promise((_, rej) => { const _iv = setInterval(() => { if (__gotoSeq !== __myGoto) { clearInterval(_iv); rej(new Error('GOTO_PREEMPTED')) } else if (!bot.entity || bot.health <= 0) { clearInterval(_iv); try { bot.pathfinder.setGoal(null) } catch {}; try { bot.clearControlStates() } catch {}; rej(new Error('DEATH_INTERRUPT_GOTO')) } else if (label !== 'flee' && waterEmergency()) { clearInterval(_iv); try { bot.pathfinder.setGoal(null) } catch {}; rej(new Error('WATER_REFLEX_INTERRUPT')) } else if (label !== 'flee' && !globalThis.__inCombatReflex && !globalThis.__digInRelocate && (reflexBusy || digInBusy)) { clearInterval(_iv); try { bot.pathfinder.setGoal(null) } catch {}; rej(new Error('GOTO_PREEMPTED')) } }, 200); setTimeout(() => clearInterval(_iv), ms + 1000) }) // audit1455死亡#43:死後逃跑goto跑24s逾時; audit2055死亡#48/#49:反射digIn啟動後父任務goto/撤退仍並行搶控制,反射進行中非逃跑goto立即讓位(不計失敗)
    const moving = withTimeout(Promise.race([bot.pathfinder.goto(goal), _deathWatch]), ms, label)
    moving.catch(() => {}) // 先掛 handler，移動中選工具期間不觸發 unhandled rejection
    // 移動中預先選工具：到達即可直接動作，不停下來換手
    const tools = toolNames || (taskQueue[0] && taskQueue[0].tool)
    if (tools && tools.length) { try { await equipBest(tools) } catch {} }
    try { refreshQueue('pre-plan next step while moving') } catch {} // 移動途中規劃下一步，到達不空轉
    const _t0 = Date.now(); const _p0 = bot.entity.position.clone()
    await moving
    // 審計0625 P1:pathfinder goto 瞬間假成功(15ms resolve、移動0格、無goto失敗log),
    // explore/starterBase 在 (11.5,68,912) 原地空轉>10分鐘、遠距放工作台連續5s逾時。
    // 偵測:目標XZ仍遠+幾乎沒動+瞬間結束 -> 手動朝目標步行(看前方落差/水/敵對,安全才走)
    const _gx = goal.x; const _gz = goal.z
    if (typeof _gx === 'number' && typeof _gz === 'number' && label !== 'flee') {
      const _range = goal.range || 2
      const _distGoal = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
      const _moved = bot.entity.position.distanceTo(_p0)
      if (_distGoal > _range + 2 && _moved < 0.5 && Date.now() - _t0 < 3000) {
        log('[goto false success]', label, 'Target distance', _distGoal.toFixed(1), 'move', _moved.toFixed(1), 'switch to manual walking', posStr())
        const _deadline = Date.now() + Math.min(ms, 25000)
        let _lastPos = bot.entity.position.clone(); let _stuckMs = 0; let _bestD = _distGoal; let _bestAt = Date.now() // audit1855:坑內跳牆y69<->70.3位移>0.1反重置卡住計時,每趟乾跳20s連環;改以目標距離進展判定
        try {
          while (Date.now() < _deadline) {
            const _d = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
            if (Date.now() - (globalThis.__inplaceJumpStopAt || 0) < 10000) { log('[manual walk] INPLACE_JUMP_V1 guard stopped in-place jumping, abort manual walk and re-plan'); break }
            if (_d <= _range + 0.5) break
            const _hWalk = nearestHostile(8); let _hWalkVisible = false; try { _hWalkVisible = _hWalk ? bot.canSeeEntity(_hWalk) : false } catch {}
            if (_hWalk && (_hWalkVisible || bot.entity.position.distanceTo(_hWalk.position) < 2.5)) { log('[manual walk] Visible hostile approaching, abort', _hWalk.name); break } // 審計1255:舊版hp<8一律中止,hp0.7柱頂無敵對也移動0格永遠下不來;落差檢查已防摔傷,低血白天仍須能走去找食物/樹
            const _yaw = Math.atan2(-(_gx - bot.entity.position.x), -(_gz - bot.entity.position.z))
            busyLooking = true; try { await bot.look(_yaw, 0, false) } catch {}; busyLooking = false
            // 前方1格地面落差檢查:>2格深或水/熔岩不走(避崖)
            const _fx = Math.floor(bot.entity.position.x - Math.sin(_yaw) * 1.2)
            const _fz = Math.floor(bot.entity.position.z - Math.cos(_yaw) * 1.2)
            let _ground = null
            for (let gy = Math.floor(bot.entity.position.y) + 2; gy > bot.entity.position.y - 6; gy--) { const gb = bot.blockAt(new Vec3(_fx, gy, _fz)); if (gb && gb.boundingBox === 'block') { _ground = gy; break } if (gb && ['water', 'lava'].includes(gb.name)) { _ground = -999; break } }
            if (_ground === null || _ground < bot.entity.position.y - 1 - safeMaxDropDown(bot.health)) { log('[manual walk] Drop/water ahead, abort groundY=', _ground, 'hp=', bot.health.toFixed(1), 'safeDrop=', safeMaxDropDown(bot.health), 'LOWHP_FALL_V1'); break } // LOWHP_FALL_V1: fixed 3-block drop is lethal at hp<1
            bot.setControlState('forward', true)
            bot.setControlState('jump', _ground > bot.entity.position.y - 0.5 && _ground <= bot.entity.position.y + 0.5 && bot.blockAt(new Vec3(_fx, _ground + 2, _fz))?.boundingBox !== 'block') // INPLACE_JUMP_V1: only jump a true 1-block step with head clearance, never hop against a 2+ wall / low ceiling
            await sleep(300)
            const _dNow = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
            if (_dNow < _bestD - 0.5) { _bestD = _dNow; _bestAt = Date.now() } else if (Date.now() - _bestAt > 3500) { log('[manual walking] Target distance: no progress for 3.5s, aborting best=', _bestD.toFixed(1), posStr()); break }
            // INPLACE_JUMP_V1 horizontal only: vertical hop displacement used to reset the stuck timer
            if (Math.hypot(bot.entity.position.x - _lastPos.x, bot.entity.position.z - _lastPos.z) < 0.1) { _stuckMs += 300; if (_stuckMs >= 2400) { log('[manual walking] stuck, aborting', posStr()); break } } else { _stuckMs = 0; _lastPos = bot.entity.position.clone() }
          }
        } finally { try { bot.clearControlStates() } catch {} }
        const _d2 = Math.hypot(_gx - bot.entity.position.x, _gz - bot.entity.position.z)
        log('[manual walking] end target distance', _d2.toFixed(1), 'Total movement', bot.entity.position.distanceTo(_p0).toFixed(1), posStr())
        if (_d2 > _range + 2 && bot.entity.position.distanceTo(_p0) < 1) {
          const count = ((gotoFailures[label] || {}).count || 0) + 1
          gotoFailures[label] = { count, cooldownUntil: count >= 2 ? Date.now() + 90000 : 0, reason: 'goto false success; manual walking did not work' }
          return false
        }
      }
    }
    { const _gx2 = goal.x; const _gz2 = goal.z // ARBITER_V1: long false-success (resolve but no displacement, still far) counts as failure+blacklist
      if (typeof _gx2 === 'number' && typeof _gz2 === 'number' && label !== 'flee') {
        const _dEnd = Math.hypot(_gx2 - bot.entity.position.x, _gz2 - bot.entity.position.z)
        if (_dEnd > (goal.range || 2) + 4 && bot.entity.position.distanceTo(_p0) < 1) {
          const count = ((gotoFailures[label] || {}).count || 0) + 1
          gotoFailures[label] = { count, cooldownUntil: count >= 2 ? Date.now() + 90000 : 0, reason: 'goto false success, no displacement' }
          log('[goto false success] Long false success judged as failure', label, 'Target distance', _dEnd.toFixed(1), 'move', bot.entity.position.distanceTo(_p0).toFixed(1))
          if (__gotoActive && __gotoActive.seq === __myGoto) __gotoActive = null
          return false
        } } }
    delete gotoFailures[label]
    if (__gotoActive && __gotoActive.seq === __myGoto) __gotoActive = null
    return true
  } catch (e) {
    if (__gotoActive && __gotoActive.seq === __myGoto) __gotoActive = null
    if (/WATER_REFLEX_INTERRUPT/.test(e.message)) throw e // WATER_PREEMPT_V1: never swallow as goto failure/retry
    if (/GOTO_PREEMPTED/.test(e.message)) { log('[goto serialization] Old goto preempted and ended', label); return false }
    bot.pathfinder.setGoal(null)
    if (bot.health <= 0 || /DEATH_INTERRUPT/.test(e.message)) { try { bot.clearControlStates() } catch {}; log('[goto death abort]', label, 'Not counted as failure, do not continue fleeing'); return false } // audit1455
    const count = ((gotoFailures[label] || {}).count || 0) + 1
    gotoFailures[label] = { count, cooldownUntil: count >= 2 ? Date.now() + 90000 : 0, reason: e.message }
    if (count >= 2) log('[circuit breaker triggered] goto', label, '2 consecutive failures, cooldown 90s, change zone')
    log('[goto failed]', label, e.message, posStr())
    return false
  }
}

// ===== DIG_PATH_V1 (2026-12-15 使用者:路找不到的話也可以用挖的) =====
// goto No path/無進展不再只失敗冷卻:分段waypoint→搭橋/墊柱→挖隧道/階梯→繞行。
// 安全閘:夜間刷怪/敵對貼近/低血/低氧/水中不慢挖;不挖穿水熔岩相鄰、不挖沙礫天花板、
// 保留8封牆方塊、暗處插火把、挖掘距離/時間/耐久上限,挖不動換策略。
function digPathDecision (i = {}) { // NO_THRESHOLD:挖路門刪除,風險只供判斷
  const risks = []
  if ((i.hp ?? 20) < 10) risks.push('Low HP' + i.hp)
  if ((i.oxygen ?? 20) < 18 || i.inWater) risks.push('Low oxygen/in water')
  if ((i.hostileDist ?? 999) <= 10) risks.push('hostile close')
  if (i.mustShelter) risks.push('Night spawns')
  return { eligible: !i.reflexBusy && !i.inWater && (i.oxygen ?? 20) >= 18, reason: risks.join(';') || 'ok', risks } // WATER_PREEMPT_V1: dig-path in water burned all oxygen
}
function digBlockSafety (name, adjNames = [], aboveName = null, hasPickaxe = false, digMs = 0) {
  if (['bedrock', 'lava', 'water', 'flowing_lava', 'flowing_water'].includes(name)) return 'Not diggable' + name
  if (name === 'obsidian' && !hasPickaxe) return 'Obsidian no pickaxe'
  if (adjNames.some(n => ['water', 'flowing_water', 'lava', 'flowing_lava'].includes(n))) return 'Adjacent water/lava: do not dig through'
  if (['sand', 'gravel', 'red_sand'].includes(aboveName)) return 'sand/gravel above, prevent collapse burying'
  if (['sand', 'gravel', 'red_sand'].includes(name) && ['sand', 'gravel', 'red_sand'].includes(aboveName)) return 'Do not dig gravel pillar'
  // NO_THRESHOLD:慢挖門刪除,agent 判斷挖或繞
  return null
}
function digPathPlan (dist, dy, ctx = null) {
  const plan = ['waypoint']
  if (ctx && Math.abs(dy) >= 1) {
    // VERTICAL_CHOICE_V1: pillaring vs digging the slope is scored, not
    // fixed-order - hard rock + plenty scaffold pillars first, scarce
    // scaffold / soft rock / return route digs the staircase first
    const dec = verticalMoveDecision({ dy: Math.round(dy), horizontal: dist, ...ctx })
    const pillarScore = Math.max(...dec.ranked.filter(x => ['pillar', 'stairPlace', 'stairPlaceDown'].includes(x.method)).map(x => x.score))
    const digScore = Math.max(...dec.ranked.filter(x => ['stairDig', 'stairDigDown', 'digShaftUp', 'digStraightDown'].includes(x.method)).map(x => x.score))
    if (pillarScore > digScore) plan.push('bridgePillar', 'dig')
    else plan.push('dig', 'bridgePillar')
    plan.push('detour')
    return plan
  }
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
    if (await gotoOnce(new goals.GoalNear(wp.x, wp.y, wp.z, 2), 20000, label + ':segments')) return true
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
      bot.setControlState('jump', false); await sleep(300); await sleep(200) // INPLACE_JUMP_V1 release jump before landing wait, no re-jump on pillar top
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
      await gotoOnce(new goals.GoalNear(front.x + 0.5, front.y, front.z + 0.5, 0), 6000, 'Bridge forward')
      if (bot.entity.position.distanceTo(before) < 0.5) break
      progressed = true
    }
  } finally { try { bot.setControlState('sneak', false) } catch {} }
  return progressed
}
async function digPathTunnel (goal) {
  // AUDIT0025: digPath tunnel never crafted a pickaxe/torch first (unlike digStairUpEscape):
  // bot barehand-dug granite underground at night (~17s/step, pitch black) despite
  // cobble157+coal4+stick5+log1 in inventory. Craft on the spot before tunnelling.
  try { if (!countAny(['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'])) await craftPickaxeForEscape() } catch (e) { log('[dig path] pickaxe craft failed', e.message) }
  try { if (!count('torch') && count('coal') + count('charcoal') >= 1 && count('stick') >= 1) { await craft('torch', 1); log('[dig path] crafted torches for tunnel, now', count('torch')) } } catch {}
  const deadline = Date.now() + 90000
  const startDist = Math.hypot(goal.x - bot.entity.position.x, (goal.y ?? bot.entity.position.y) - bot.entity.position.y, goal.z - bot.entity.position.z) // AUDIT0555:箱在正下方時水平距~0舊式直接結束,永遠下不去
  let steps = 0; let noProgress = 0; let lastDist = startDist
  const maxSteps = Math.min(12, Math.max(2, Math.ceil(startDist)))
  while (steps < maxSteps && Date.now() < deadline && bot.health > 0) {
    if (!digPathSafeNow()) { log('[dig path] safety gate abort (night/hostile/low HP/low oxygen)', posStr()); break }
    const p = bot.entity.position
    const dist = Math.hypot(goal.x - p.x, (goal.y ?? p.y) - p.y, goal.z - p.z)
    if (dist <= (goal.range || 2) + 0.5) break
    // AUDIT0555:目標正下方先朝 +x 挖階梯下降,再水平挖回;水平目標照舊選主軸
    const dir = (Math.hypot(goal.x - p.x, goal.z - p.z) < 1.5 && (goal.y ?? p.y) < p.y - 0.5) ? { x: 1, z: 0 } : (Math.abs(goal.x - p.x) > Math.abs(goal.z - p.z) ? { x: Math.sign(goal.x - p.x) || 1, z: 0 } : { x: 0, z: Math.sign(goal.z - p.z) || 1 })
    const feet = p.floored(); const front = feet.offset(dir.x, 0, dir.z)
    const dyGoal = (goal.y ?? p.y) - p.y
    // 階梯:上行挖前頭+再上,下行/水平挖前腳+前頭
    const cells = dyGoal > 0.5 ? [front.offset(0, 1, 0), front.offset(0, 2, 0)] : (dyGoal < -0.5 ? [front.offset(0, -1, 0), front, front.offset(0, 1, 0)] : [front, front.offset(0, 1, 0)]) // AUDIT0555 下行挖前下格成階梯
    let blocked = false
    for (const cell of cells) {
      const b = bot.blockAt(cell)
      if (!b || b.boundingBox !== 'block') continue
      let ms = 0; try { ms = bot.digTime(b) } catch {}
      const adj = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].map(([x,y,z]) => bot.blockAt(cell.offset(x,y,z))?.name)
      const hasPick = countAny(['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe']) > 0
      const unsafe = digBlockSafety(b.name, adj, bot.blockAt(cell.offset(0, 1, 0))?.name, hasPick, ms)
      if (unsafe) { log('[dig path] Do not dig', b.name, cell.toString(), unsafe, 'change strategy'); blocked = true; break }
      // 工具耐久上限:鎬剩<=4且挖石類就停,保留工具
      const pick = bot.inventory.items().find(it => it.name.endsWith('_pickaxe'))
      if (pick && pick.maxDurability && (pick.maxDurability - (pick.durabilityUsed || 0)) <= 4 && /stone|deepslate|ore/.test(b.name)) { log('[dig path] Pickaxe durability low, preserve tool'); blocked = true; break }
      if (!await digBlock(b, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe', 'iron_shovel', 'stone_shovel', 'iron_axe', 'stone_axe'])) { blocked = true; break }
    }
    if (blocked) break
    // 前進一格(上行跳上台階,下行落一格;退路=已挖隧道不封)
    const targetY = dyGoal > 0.5 ? front.y + 1 : (dyGoal < -0.5 ? front.y - 1 : front.y) // AUDIT0555
    const before = bot.entity.position.clone()
    await gotoOnce(new goals.GoalNear(front.x + 0.5, targetY, front.z + 0.5, 0), 6000, 'Dig path forward')
    if (bot.entity.position.distanceTo(before) < 0.4) {
      bot.setControlState('forward', true); bot.setControlState('jump', dyGoal > 0.5)
      for (let _w = 0; _w < 7; _w++) { await sleep(100); if (bot.entity.position.distanceTo(before) > 0.5) break } // INPLACE_JUMP_V1 release on progress, do not hold jump against the tunnel wall
      bot.clearControlStates()
    }
    steps++
    // 暗處照明:腳下光<=7且火把>4,每4步插一支
    try { const fl = bot.blockAt(bot.entity.position.floored()); if ((steps === 1 || steps % 4 === 0) && (fl?.light ?? 15) <= 7 && count('torch') > 0) await placeAt(bot.entity.position.floored(), 'torch') } catch {}
    const nd = Math.hypot(goal.x - bot.entity.position.x, (goal.y ?? bot.entity.position.y) - bot.entity.position.y, goal.z - bot.entity.position.z)
    if (nd < lastDist - 0.5) { lastDist = nd; noProgress = 0 } else if (++noProgress >= 3) { log('[dig path] 3 steps no progress, abort'); break }
    log('[dig path] step', steps, '/', maxSteps, 'Target distance', nd.toFixed(1), posStr())
  }
  const endDist = Math.hypot(goal.x - bot.entity.position.x, (goal.y ?? bot.entity.position.y) - bot.entity.position.y, goal.z - bot.entity.position.z)
  log('[dig path] end steps', steps, 'distance', startDist.toFixed(1), '->', endDist.toFixed(1))
  return endDist < startDist - 1
}
async function digPathDetour (goal, label) {
  const p = bot.entity.position
  const dx = goal.x - p.x; const dz = goal.z - p.z; const len = Math.hypot(dx, dz) || 1
  for (const side of [1, -1]) {
    if (!digPathSafeNow()) return false
    const wp = new Vec3(p.x + (-dz / len) * 12 * side + dx / len * 6, goal.y ?? p.y, p.z + (dx / len) * 12 * side + dz / len * 6)
    if (await gotoOnce(new goals.GoalNear(wp.x, wp.y, wp.z, 2), 25000, label + ':detour')) return true
  }
  return false
}
async function goto (goal, ms = 45000, label = 'move', toolNames = null) {
  if (label !== 'flee') throwIfWaterEmergency('goto-wrapper:' + label) // WATER_PREEMPT_V1
  if (__digPathBusy || label === 'flee' || typeof goal?.x !== 'number') return gotoOnce(goal, ms, label, toolNames)
  memory.metrics.gotoAttempts = (memory.metrics.gotoAttempts || 0) + 1
  if (await gotoOnce(goal, ms, label, toolNames)) { memory.metrics.gotoSuccess = (memory.metrics.gotoSuccess || 0) + 1; if (!__oppBusy && !digInnerActive && !/逃跑|順路/.test(label)) await opportunisticCollect('After moving:' + label).catch(() => {}); return true } // OPPORTUNISTIC_COLLECT_V1 移動到達順手採集; audit2055挖掘中goto不順路採集防自等死鎖
  const p = bot.entity?.position; if (!p || bot.health <= 0) return false
  const dist = Math.hypot(goal.x - p.x, goal.z - p.z)
  const h = nearestHostile(16)
  const dec = digPathDecision({ label, dist, hp: bot.health, oxygen: bot.oxygenLevel ?? 20, inWater: physicallyInWater(),
    hostileDist: h ? p.distanceTo(h.position) : 999, mustShelter: (() => { try { return nightRisk().mustShelter } catch { return false } })(),
    reflexBusy: reflexBusy || digInBusy })
  if (!dec.eligible) { log('[dig path] Do not start', label, dec.reason, 'Target distance', dist.toFixed(1)); return false }
  log('[dig path] goto failed, starting traversal strategy', label, 'Target distance', dist.toFixed(1), posStr())
  __digPathBusy = true
  try {
    const _vctx = Math.abs((goal.y ?? p.y) - p.y) >= 1 ? verticalChoiceNow(Math.round((goal.y ?? p.y) - p.y), { horizontal: dist, returnNeeded: true }).inp : null
    for (const strat of digPathPlan(dist, (goal.y ?? p.y) - p.y, _vctx)) {
      if (!digPathSafeNow()) { log('[dig path] Safety gate aborted strategy', strat); break }
      memory.metrics.digPathAttempts = (memory.metrics.digPathAttempts || 0) + 1
      let progressed = false
      try {
        if (strat === 'waypoint') progressed = await digPathWaypoint(goal, label)
        else if (strat === 'bridgePillar') progressed = await digPathBridgePillar(goal)
        else if (strat === 'dig') progressed = await digPathTunnel(goal)
        else if (strat === 'detour') progressed = await digPathDetour(goal, label)
      } catch (e) { if (/WATER_REFLEX_INTERRUPT/.test(e.message)) throw e; log('[path digging] Strategy exception', strat, e.message) } // WATER_PREEMPT_V1
      log('[dig path] strategy', strat, 'Progress=', progressed, posStr())
      // STUCK_2053:策略無進展且位置未動時重試原goto必再逾時25-30s,四策略串連凍結2分+;無進展直接換策略不重試
      if (!progressed) { delete gotoFailures[label]; continue }
      delete gotoFailures[label] // 清冷卻才准重試原目標
      if (await gotoOnce(goal, Math.min(ms, 30000), label, toolNames)) {
        memory.metrics.gotoSuccess = (memory.metrics.gotoSuccess || 0) + 1
        memory.metrics.digPathSuccess = (memory.metrics.digPathSuccess || 0) + 1
        log('[dig path] traversal succeeded', strat, 'goto success rate', `${memory.metrics.gotoSuccess}/${memory.metrics.gotoAttempts}`)
        return true
      }
      if (bot.health <= 0) return false
    }
  } finally { __digPathBusy = false }
  gotoFailures[label] = { count: 2, cooldownUntil: Date.now() + 90000, reason: 'digPath all strategies failed' }
  try { aw().recordUnreachable([goal.x, goal.y ?? p.y, goal.z], label) } catch {} // AWARENESS_V1: skip this target in memory-driven searches for 15 min
  log('[dig path] all strategies failed, cooldown 90s', label, 'goto success rate', `${memory.metrics.gotoSuccess || 0}/${memory.metrics.gotoAttempts}`)
  return false
}

const gotoNear = (p, range = 2, ms, toolNames) => goto(new goals.GoalNear(p.x, p.y, p.z, range), ms, `Go to ${p}`, toolNames)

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
      // WATER_PREEMPT_V1: enqueue once per episode (was every 250ms, log flood
      // + deduped intents while the running skill kept retrying goto)
      if (!globalThis.__waterEscapeQueued) {
        globalThis.__waterEscapeQueued = true
        log('[water self-rescue] Low oxygen reflex triggered oxygen=', oxygen, 'current=', currentSkill || 'none', posStr())
        runSkill('escapeWater', () => escapeWater(), () => !physicallyInWater() || shallowGrounded())
          .catch(e => log('[water self-rescue] reflex error', e.message))
          .finally(() => { globalThis.__waterEscapeQueued = false })
      }
    }
  } else if (bot.controlState.jump && !bot.pathfinder.isMoving() && !waterReflexBusy && !globalThis.__eatingInWater && !physicallyInWater()) bot.setControlState('jump', false) // PARALLEL:上浮進食/水中漂浮不搶 jump
}, 250)

// 防繞圈watchdog:20秒淨位移<2但路徑>6或朝向累計>2圈=原地轉圈,中斷任務換區;夜間封洞/挖掘/合成不干擾
const _circleSamples=[]; let _circleCooldown=0
setInterval(()=>{
  if(!started||!bot.entity||bot.health<=0||Date.now()<_circleCooldown) return
  const skip=['nightShelter','sealShelter','craftChain','organizeInventory','scanSurroundings','escapeWater','sleep','eat','starterBase','staircaseMine','mineStone','mineIron','mineCoal','cookFood','smeltIron']
  if(globalThis.__homeFoodReturn){_circleSamples.length=0;return} // HOME_FOOD_RETURN_V1 long dig-out/travel home is progress, not circling
  if(!currentSkill||skip.includes(currentSkill)||['unstuck','escapeEnclosed'].includes(currentSkill)||globalThis.__inUnstuck||globalThis.__inEscape||digInBusy||globalThis.__inCombatReflex||globalThis.__inWaterReflex){_circleSamples.length=0;return}
  const p=bot.entity.position; _circleSamples.push({t:Date.now(),x:p.x,y:p.y,z:p.z,yaw:bot.entity.yaw,skill:currentSkill})
  while(_circleSamples.length&&Date.now()-_circleSamples[0].t>20000)_circleSamples.shift()
  if(_circleSamples.length<8||Date.now()-_circleSamples[0].t<18000)return
  let path=0,yawTurn=0; for(let i=1;i<_circleSamples.length;i++){path+=Math.hypot(_circleSamples[i].x-_circleSamples[i-1].x,_circleSamples[i].z-_circleSamples[i-1].z);let d=_circleSamples[i].yaw-_circleSamples[i-1].yaw;while(d>Math.PI)d-=Math.PI*2;while(d<-Math.PI)d+=Math.PI*2;yawTurn+=Math.abs(d)}
  const a=_circleSamples[0],net=Math.hypot(p.x-a.x,p.z-a.z)
  if((net<2&&path>6)||(net<2&&yawTurn>Math.PI*4)||(net<1&&bot.pathfinder.isMoving())){
    log('[anti-loop] interrupting',currentSkill,'20s net displacement',net.toFixed(1),'Path',path.toFixed(1),'Heading cumulative',(yawTurn/Math.PI).toFixed(1)+'π',posStr())
    _circleCooldown=Date.now()+30000;_circleSamples.length=0;globalThis.__circleInterrupt=true
    if(inSingleSlot()){try{bot.pathfinder.setGoal(null)}catch{}; try{bot.clearControlStates()}catch{}} // INTENT_V1槽外只設中斷旗標
    if(typeof lastExploreAng!=='undefined') lastExploreAng=(lastExploreAng||0)+Math.PI/2 // 換區方向
  }
},2000)
// INPLACE_JUMP_V1 (2026-12-16 user: sometimes jumps in place): several loops
// held jump for a fixed duration (stairUp 1.4s, manual escape 2.2s, pillar
// landing sleep) and pathfinder/manual-walk retry jumping against a wall,
// so the bot visibly bunny-hops with zero displacement. Fixed-duration
// holds below now release on progress / abort when stuck, and this guard
// is the backstop: >=4 jump starts in ~8s with no net horizontal or
// vertical displacement on dry land -> clear jump/forward/sprint, cancel
// the pathfinder goal so the caller re-plans (dig/detour) instead of
// hopping. Water bobbing, eating float, combat and vehicle are exempt;
// successful pillaring/stair-climbing gains height, so it never triggers.
function inplaceJumpDecision (s = {}) {
  if (!s || s.inWater || s.vehicle || s.exempt) return { stop: false, reason: 'exempt' }
  const jumps = s.jumps || 0; const spanMs = s.spanMs || 0
  const netHoriz = s.netHoriz ?? 999; const netY = s.netY ?? 0
  if (jumps >= 4 && spanMs >= 2000 && netHoriz < 0.7 && Math.abs(netY) < 0.7) return { stop: true, reason: 'repeated-jump-no-displacement' }
  return { stop: false, reason: 'progress-or-few-jumps' }
}
const _jumpStarts = []; let _jumpPrevGround = true; let _jumpGuardCooldown = 0
setInterval(() => {
  if (!started || !bot.entity || bot.health <= 0) { _jumpStarts.length = 0; return }
  const p = bot.entity.position; const ground = !!bot.entity.onGround
  const vy = bot.entity.velocity ? bot.entity.velocity.y : 0
  if (_jumpPrevGround && !ground && vy > 0.12) _jumpStarts.push({ t: Date.now(), x: p.x, y: p.y, z: p.z, skill: currentSkill || '' })
  _jumpPrevGround = ground
  while (_jumpStarts.length && Date.now() - _jumpStarts[0].t > 8000) _jumpStarts.shift()
  if (_jumpStarts.length < 4 || Date.now() < _jumpGuardCooldown) return
  const a = _jumpStarts[0]
  const exempt = physicallyInWater() || !!bot.vehicle || globalThis.__eatingInWater || globalThis.__inWaterReflex || globalThis.__inCombatReflex || currentSkill === 'escapeWater'
  const dec = inplaceJumpDecision({ jumps: _jumpStarts.length, spanMs: Date.now() - a.t, netHoriz: Math.hypot(p.x - a.x, p.z - a.z), netY: p.y - a.y, inWater: physicallyInWater(), vehicle: !!bot.vehicle, exempt })
  if (!dec.stop) return
  _jumpGuardCooldown = Date.now() + 15000; _jumpStarts.length = 0
  globalThis.__inplaceJumpStopAt = Date.now()
  log('[inplace jump guard] INPLACE_JUMP_V1 repeated jumps with no displacement, clearing jump and cancelling path goal skill=', currentSkill || 'none', posStr())
  if (inSingleSlot()) { for (const c of ['jump', 'forward', 'sprint']) { try { bot.setControlState(c, false) } catch {} } try { bot.pathfinder.setGoal(null) } catch {} }
}, 200)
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
  if (hasI('totem_of_undying') && (hp <= 8 || (hp <= 12 && hostileDist != null && hostileDist <= 10))) return { name: 'totem_of_undying', purpose: 'survival', reason: 'Low-HP totem saves life' }
  if (hasI('shield') && hostileDist != null && hostileDist <= 16) return { name: 'shield', purpose: 'Block', reason: 'Hostile approaching, combat priority' }
  if (hasI('shield') && input.night) return { name: 'shield', purpose: 'Block', reason: 'night defense first' }
  if (hp <= 12 || food <= 12) { const f = pick(OFFHAND_FOODS, 'Heal', 'low HP/low hunger, food in offhand'); if (f) return f }
  if ((input.dark || OFFHAND_MINING_SKILLS.includes(skill)) && hasI('torch')) return { name: 'torch', purpose: 'Lighting', reason: input.dark ? 'Dark mining/exploring: torch in offhand' : 'Mining/explore offhand torch' }
  if (OFFHAND_BUILD_SKILLS.includes(skill)) { const b = pick(OFFHAND_BLOCKS, 'Pillar up and seal hole', 'Building/escape offhand block'); if (b) return b }
  if (hasI('shield')) return { name: 'shield', purpose: 'Block', reason: 'Default shield defense' }
  if (hasI('torch')) return { name: 'torch', purpose: 'Lighting', reason: 'offhand torch backup' }
  return pick(OFFHAND_FOODS, 'Heal', 'Offhand food reserve') || pick(OFFHAND_BLOCKS, 'Pillar up and seal hole', 'Offhand blocks as backup')
}
let offhandUse = { name: null, purpose: 'empty', reason: 'No usable offhand item yet' }
let lastOffhandCheckAt = 0
function offhandState () {
  const off = bot.inventory && bot.inventory.slots[45]
  return { item: off ? off.name : null, count: off ? off.count : 0,
    purpose: off ? (offhandUse.name === off.name ? offhandUse.purpose : 'Backup') : 'empty',
    reason: off ? (offhandUse.name === off.name ? offhandUse.reason : 'Offhand item pending situational judgment') : 'No usable offhand item yet',
    mainHand: bot.heldItem ? bot.heldItem.name : null }
}
async function ensureOffhand (reason = 'Situation check', force = false) {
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
    if (!dec) { offhandUse = { name: null, purpose: 'empty', reason: 'No usable offhand item yet' }; return false }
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
        log('[offhand]', dec.name, 'use=', dec.purpose, 'Reason=', dec.reason, 'trigger=', reason, 'Keep main hand=', bot.heldItem ? bot.heldItem.name : 'Empty-handed', mainBefore === (bot.heldItem ? bot.heldItem.name : null) ? '' : '(main hand swapped, anomaly)')
        return true
      }
      log('[offhand failed]', dec.name, 'offhand after equipping=', after ? after.name : 'empty')
      return false
    } finally { globalThis.__offhandBusy = false }
  } catch (e) { log('[offhand failed]', e.message); return false }
}
async function consumeOffhandFood (name) {
  const beforeFood = bot.food; const beforeCount = count(name)
  try {
    bot.activateItem(true) // 副手進食,不換主手工具
    for (let i = 0; i < 25; i++) { await sleep(120); if (bot.food > beforeFood || count(name) < beforeCount) break }
  } finally { try { bot.deactivateItem() } catch {} }
  return bot.food > beforeFood || count(name) < beforeCount
}
setInterval(() => { if (reflexBusy || digInBusy || _execOwner) return; if (!inSingleSlot()) { if (!globalThis.__offhandQueued) { globalThis.__offhandQueued = true; globalThis.__museEnqueue('offhand', async () => { globalThis.__offhandQueued = false; return ensureOffhand('periodic situation check') }).catch(() => { globalThis.__offhandQueued = false }) } return } ensureOffhand('periodic situation check').catch(() => {}) }, 3000) // INTENT_V1副手走佇列 // ARBITER_V1
const REPLACEABLE = ['air', 'cave_air', 'water', 'short_grass', 'tall_grass', 'grass', 'fern', 'large_fern', 'snow', 'dead_bush', 'dandelion', 'poppy', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley', 'sunflower', 'lilac', 'rose_bush', 'peony', 'vine', 'seagrass']
function isReplaceable (b) { return !b || REPLACEABLE.includes(b.name) }
async function placeAt (target, blockName) {
  if (singleDriverBlock('place:' + blockName)) return false // INTENT_V1
  // 審計0625:遠距放置(58格外工作台)每參考面5s逾時x3連環耗20s;超過6格直接拒絕,呼叫端須先走到附近
  if (bot.entity && target.distanceTo(bot.entity.position) > 6) { log('[placement failed] target too far', blockName, 'at', target.toString(), 'Distance', target.distanceTo(bot.entity.position).toFixed(1), posStr()); return false }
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
      if (!bot.heldItem || bot.heldItem.name !== blockName) { log('[place failed] Not holding', blockName); return false }
    }
    // 看向參考面的面中心（不是目標方塊中心），放置判定更準
    const faceCenter = target.offset(0.5 - dx * 0.5, 0.5 - dy * 0.5, 0.5 - dz * 0.5)
    busyLooking = true
    try { await bot.lookAt(faceCenter) } catch {} finally { busyLooking = false }
    // 審計0555:潛行放置,參考面為工作台/熔爐/箱子/門時不觸發開啟視窗/開門
    const _wasSneak = !!(bot.controlState && bot.controlState.sneak)
    try { bot.setControlState('sneak', true) } catch {}
    try {
      await withTimeout(useOffhand && bot._placeBlockWithOptions ? bot._placeBlockWithOptions(ref, new Vec3(-dx, -dy, -dz), { offhand: true, swingArm: 'left' }) : bot.placeBlock(ref, new Vec3(-dx, -dy, -dz)), 6000, `Place ${blockName}`)
    } catch (e) { log('[placement failed]', blockName, 'at', target.toString(), 'ref', dx, dy, dz, e.message); continue } finally { try { bot.setControlState('sneak', _wasSneak) } catch {} }
    // 放置後驗證：輪詢等伺服器確認，不立刻判失敗
    for (let i = 0; i < 6; i++) {
      const placedBlock = bot.blockAt(target)
      // 火把等 boundingBox 非 block，須以名稱驗證（wall_torch 亦算 torch 成功）
      if (placedBlock && (placedBlock.name === blockName || (blockName === 'torch' && placedBlock.name === 'wall_torch') || placedBlock.boundingBox === 'block')) { memory.metrics.placeSuccess = (memory.metrics.placeSuccess || 0) + 1; if (useOffhand) log('[offhand placement]', blockName, 'at', target.toString(), 'Keep main hand=', bot.heldItem ? bot.heldItem.name : 'Empty-handed'); return true }
      await sleep(120)
    }
    log('[placement verification failed]', blockName, 'at', target.toString(), 'change reference surface')
  }
  if (!tried) log('[placement failed] No reference face', target.toString())
  return false
}

async function equipBest (names) {
  if (handUseBusy && handUseBusy !== 'dig') { log('[mutex] item switch deferred, main hand in use=', handUseBusy); return null } // 進食/拉弓/舉盾/合成窗不切手
  if (windowOpenNow() && !(await closeStaleWindow('equipBest'))) { log('[mutual exclusion] Window open; do not switch main hand'); return null }
  for (const n of names) {
    const it = item(n)
    if (it) {
      const moving = !!(bot.pathfinder && bot.pathfinder.isMoving())
      try { await withTimeout(bot.equip(it, 'hand'), 5000, 'equip ' + n) } catch (e) { log('[equip timeout/failure]', n, e.message) } // audit1825:equip無逾時疑似坑壁digBlock卡死12分鐘零log
      if (moving) log('[parallel item switch] Switch while moving', n, posStr()) // 不停 pathfinder/方向鍵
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
// WRONG_TOOL_UNEQUIP_V1 (danmaku arch 2026-12-16: viewer saw axe mining stone):
// toolSelectDecision only equips the correct tool; when none is carried it
// returned tool=null and the previously held axe stayed in hand, and escape
// dig paths passed ['iron_pickaxe','stone_pickaxe','stone_axe'] so equipBest
// fell back to the axe on stone. Wrong-category tools dig at hand speed but
// burn durability, so filter caller tool lists to the block's category and
// unequip a wrong-category tool instead of mining with it.
function toolCategoryOf (name) {
  if (!name) return null
  if (name === 'shears') return 'shears'
  const m = String(name).match(/_(pickaxe|axe|shovel|hoe|sword)$/)
  return m ? m[1] : null
}
function wrongToolDecision (i = {}) {
  const cat = i.category || null
  const heldCategory = toolCategoryOf(i.heldName)
  const acceptable = cat === 'shears' ? ['shears', 'sword', 'hoe'] : [cat]
  const unequip = !!(cat && heldCategory && !acceptable.includes(heldCategory))
  const equipCandidates = (i.toolNames || []).filter(n => !cat || acceptable.includes(toolCategoryOf(n)))
  return { unequip, heldCategory, equipCandidates }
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
      if (valuable && !opts.keepJump && !opts.escape) { log('[insufficient tools, skipping]', block.name, 'Need', dec.category, 'harvest tool, none in inventory, mining yields no drop, not wasting time'); return dec }
      log('[insufficient tools, hand digging]', block.name, 'none', dec.category, 'Escape priority barehanded dig (no drops)')
      return { ...dec, ok: true, tool: null }
    }
    if (dec.tool && bot.heldItem?.name !== dec.tool) {
      await equipBest([dec.tool])
      log('[tool selection]', block.name, '->', bot.heldItem?.name || 'Empty-handed', dec.category || '')
    }
    // WRONG_TOOL_UNEQUIP_V1: no correct tool in hand (none carried, or equip
    // failed) -> do not mine with a wrong-category tool; bare hand is the
    // same speed and preserves durability until a pickaxe is crafted.
    if (dec.category && bot.heldItem?.name !== dec.tool) {
      const wd = wrongToolDecision({ category: dec.category, heldName: bot.heldItem?.name })
      if (wd.unequip) {
        log('[tool selection] unequip wrong tool', bot.heldItem.name, 'for', block.name, 'needs', dec.category, '- hand dig, craft correct tool first')
        try { await withTimeout(bot.unequip('hand'), 5000, 'unequip wrong tool') } catch (e) { log('[tool selection] unequip failed', e.message) }
      }
    }
    return dec
  } catch (e) { return { ok: true, tool: null, category: null, reason: 'error:' + e.message } }
}


// CRAFT_PICKAXE_FIRST_V1 (2026-12-16 user: no pickaxe -> axe on stone; the
// fix is to craft a pickaxe, not just unequip the axe and hand-dig).
// Hand/axe digging stone is ~7.5s/block with NO cobblestone drop; a wooden
// pickaxe is ~1.15s with drop, stone ~0.6s. So before digging a
// pickaxe-category block with no pickaxe carried, craft one on the spot
// when materials allow (stone first if cobble>=3, else wooden; iron only
// as fallback). Emergency (low oxygen submerged, hostile on top of a
// low-hp bot) still hand-digs/flees first -- crafting takes ~10s of
// standing still. Material requirements are game rules, the rest is a
// continuous benefit-vs-risk score, not a policy gate.
function pickaxeCraftDecision (i = {}) {
  const missing = []
  if (i.category !== 'pickaxe') return { craft: false, want: null, reason: 'not-pickaxe-block', missing }
  if (i.hasPickaxe) return { craft: false, want: null, reason: 'already-has-pickaxe', missing }
  const planks = i.planks || 0; const logs = i.logs || 0; const sticks = i.sticks || 0
  const cobble = i.cobble || 0; const iron = i.ironIngots || 0
  const plankBudget = planks + logs * 4
  const tablePlanks = (i.tableNearby || i.hasTableItem) ? 0 : 4
  const stickPlanks = sticks >= 2 ? 0 : 2
  const tableFeasible = !!(i.tableNearby || i.hasTableItem || (i.maxSamePlanks || 0) + logs * 4 >= 4)
  const sticksFeasible = sticks >= 2 || plankBudget >= tablePlanks + 2
  let want = null
  if (cobble >= 3 && sticksFeasible && tableFeasible && plankBudget >= tablePlanks + stickPlanks) want = 'stone_pickaxe'
  else if (((i.maxSamePlanks || 0) >= 3 || logs >= 1) && sticksFeasible && tableFeasible && plankBudget >= tablePlanks + stickPlanks + 3) want = 'wooden_pickaxe'
  else if (iron >= 3 && sticksFeasible && tableFeasible && plankBudget >= tablePlanks + stickPlanks) want = 'iron_pickaxe'
  if (!want) {
    if (cobble < 3 && (i.maxSamePlanks || 0) < 3 && logs < 1 && iron < 3) missing.push('cobblestone>=3 or planks/logs for wooden pickaxe head')
    if (!sticksFeasible) missing.push('sticks (2 planks)')
    if (!tableFeasible) missing.push('crafting table (4 same-type planks)')
    if (!missing.length) missing.push('planks for table+sticks+head')
    return { craft: false, want: null, reason: 'materials-missing', missing }
  }
  const benefit = want === 'stone_pickaxe' ? 10 : want === 'iron_pickaxe' ? 11 : 8
  let risk = 0
  if (i.eyeInWater && (i.oxygen ?? 20) <= 12) risk += 14
  else if (i.inWater && (i.oxygen ?? 20) <= 8) risk += 10
  const hd = i.hostileDist ?? 99; const hp = i.hp ?? 20
  if (hd < 12) risk += (12 - hd) * (hp < 10 ? 1.2 : 0.45)
  const score = Math.round((benefit - risk) * 100) / 100
  return { craft: score > 0, want, reason: score > 0 ? 'craft-' + want + '-first' : 'emergency-hand-dig-first', missing, score, benefit, risk: Math.round(risk * 100) / 100 }
}
async function maybeCraftPickaxeBeforeDig (block, opts = {}) {
  try {
    if (!block || globalThis.__pickCraftActive || digInnerActive) return false
    if (inv().some(i => i.name.endsWith('_pickaxe'))) return false
    const def = bot.registry.blocksByName[block.name]
    const harvestTools = def && def.harvestTools ? Object.keys(def.harvestTools).map(id => bot.registry.items[id]?.name).filter(Boolean) : null
    const dec0 = toolSelectDecision(block.name, def?.material, harvestTools, inv().map(i => ({ name: i.name })))
    if (dec0.category !== 'pickaxe') return false
    const sig = [countAny(['cobblestone', 'cobbled_deepslate']), countAny(PLANKS), countAny(LOGS), count('stick'), count('crafting_table'), count('iron_ingot')].join('/')
    const fail = globalThis.__pickCraftFail
    if (fail && fail.sig === sig && Date.now() - fail.at < 45000) return false
    let hostileDist = 99; try { const h = nearestHostile(24); if (h) hostileDist = bot.entity.position.distanceTo(h.position) } catch {}
    const dec = pickaxeCraftDecision({
      category: dec0.category, hasPickaxe: false,
      cobble: countAny(['cobblestone', 'cobbled_deepslate']), planks: countAny(PLANKS),
      maxSamePlanks: Math.max(...PLANKS.map(n => count(n))), logs: countAny(LOGS),
      sticks: count('stick'), ironIngots: count('iron_ingot'),
      hasTableItem: has('crafting_table'), tableNearby: findBlocks(['crafting_table'], 5, 1).length > 0,
      hp: bot.health, oxygen: bot.oxygenLevel ?? 20,
      inWater: typeof physicallyInWater === 'function' && physicallyInWater(),
      eyeInWater: typeof eyeInWater === 'function' && eyeInWater(), hostileDist
    })
    // TOOL_CRAFT_DECISION_V1: crafting first is one scored option, not a
    // fixed rule. The agent compares craft vs hand-dig vs defer vs chest
    // retrieval by urgency (oxygen/hostile/hp), planned blocks and drop
    // loss; a single escape block under pressure hand-digs, a mining run
    // with drop loss crafts. Recipe feasibility above stays a game rule.
    if (dec.craft) {
      let _chestDist = null
      try { for (const c of chestEntriesMerged()) if (c.contents && Object.keys(c.contents).some(n => n.endsWith('_pickaxe'))) { const d = Math.round(bot.entity.position.distanceTo(new Vec3(c.x, c.y, c.z))); if (_chestDist == null || d < _chestDist) _chestDist = d } } catch {}
      const _urgency = Math.min(10, ((bot.oxygenLevel ?? 20) <= 12 && physicallyInWater() ? 8 : 0) + (hostileDist < 8 ? 5 : hostileDist < 16 ? 2 : 0) + (bot.health < 8 ? 2 : 0) + (opts.escape || opts.keepJump ? 3 : 0))
      const _ta = toolActionDecision({ category: 'pickaxe', carriedCorrect: false, craftable: true, craftSeconds: has('crafting_table') ? 8 : 14,
        chestHasTool: _chestDist != null, chestDist: _chestDist, blocks: opts.escape ? 3 : 12,
        handDigSecPerBlock: 7.5, toolDigSecPerBlock: dec.want === 'wooden_pickaxe' ? 1.15 : 0.6,
        dropLostWithoutTool: true, dropValuePerBlock: /_ore$|ancient_debris|obsidian/.test(block.name) ? 8 : 3,
        urgency: _urgency, danger: Math.min(10, hostileDist < 12 ? (12 - hostileDist) * 0.6 : 0),
        wrongToolName: bot.heldItem && /_axe$/.test(bot.heldItem.name) ? bot.heldItem.name : null })
      if (!_ta.best || _ta.best.id !== 'craft-first') {
        if (Date.now() - (globalThis.__pickCraftLogAt || 0) > 60000) { globalThis.__pickCraftLogAt = Date.now(); log('[tool craft decision] not crafting pickaxe before', block.name, '- agent chose', _ta.reason) }
        return false
      }
      dec.toolAction = _ta
    }
    if (!dec.craft) {
      if (Date.now() - (globalThis.__pickCraftLogAt || 0) > 60000) { globalThis.__pickCraftLogAt = Date.now(); log('[craft pickaxe first] no pickaxe for', block.name, dec.reason, dec.missing.join('; ') || ('score=' + dec.score), '- hand dig gives no drop, queue gatherWood/craftChain materials') }
      return false
    }
    log('[tool craft decision] crafting', dec.want, 'before digging', block.name, dec.toolAction ? dec.toolAction.reason : ('score=' + dec.score), 'backpack', invStr())
    let placedTempTable = false
    globalThis.__pickCraftActive = true
    const jumpHold = (opts.keepJump || (typeof physicallyInWater === 'function' && physicallyInWater())) ? setInterval(() => { try { bot.setControlState('jump', true) } catch {} }, 200) : null
    try {
      try { bot.pathfinder.setGoal(null) } catch {}
      for (const c of ['forward', 'back', 'left', 'right', 'sprint']) { try { bot.setControlState(c, false) } catch {} }
      // logs -> planks until the table+sticks(+head) budget is covered
      let guard = 0
      while (countAny(PLANKS) < 9 && inv().some(i => LOGS.includes(i.name)) && guard++ < 4) {
        const li = inv().find(i => LOGS.includes(i.name))
        if (!await craft(li.name.replace('_log', '_planks'), 1)) break
      }
      guard = 0
      while (count('stick') < 2 && countAny(PLANKS) >= 2 && guard++ < 3) { if (!await craft('stick')) break }
      if (count('stick') < 2) throw new Error('no sticks after crafting attempt')
      let table = null
      const nearTables = findBlocks(['crafting_table'], 5, 1)
      if (nearTables.length) table = bot.blockAt(nearTables[0])
      if (!table) {
        if (!has('crafting_table') && !await craft('crafting_table')) throw new Error('crafting table craft failed')
        const p0 = bot.entity.position.floored()
        for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[1,1,0],[-1,1,0],[0,1,1],[0,1,-1],[2,0,0],[-2,0,0],[0,0,2],[0,0,-2]]) {
          const target = p0.offset(dx, dy, dz)
          const at = bot.blockAt(target)
          if (at?.name === 'crafting_table') { table = at; break }
          if (!at || !['air', 'cave_air', 'water', 'snow'].includes(at.name)) continue
          if (await placeAt(target, 'crafting_table')) { table = bot.blockAt(target); placedTempTable = true; try { markTablePlaced(target, 'craft pickaxe first') } catch {}; log('[craft pickaxe first] crafting table placed', target.toString()); break }
        }
      }
      if (!table) throw new Error('nowhere adjacent to place crafting table')
      const ok = await craft(dec.want, 1, table)
      if (!has(dec.want)) throw new Error('craft ' + dec.want + ' did not credit ok=' + ok)
      await equipBest([dec.want])
      log('[craft pickaxe first] crafted and equipped', dec.want, 'held=', bot.heldItem?.name, 'backpack', invStr())
      delete globalThis.__pickCraftFail
      if (placedTempTable) { globalThis.__pickCraftActive = false; try { await reclaimTempTable('craft pickaxe first done') } catch {}; globalThis.__pickCraftActive = true } // TABLE_CARRY_V1
      return true
    } catch (e) {
      globalThis.__pickCraftFail = { at: Date.now(), sig }
      log('[craft pickaxe first] failed:', e.message, '- backoff 45s unless materials change, hand dig this once')
      return false
    } finally {
      if (jumpHold) clearInterval(jumpHold)
      globalThis.__pickCraftActive = false
    }
  } catch (e) { log('[craft pickaxe first] error', e.message); return false }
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
  if (digInnerActive) { log('[digging reentry rejected]', key, 'in progress=', activeDigKey, 'avoid digChain self-wait deadlock'); return Promise.resolve(false) }
  if (globalThis.__pickCraftActive) { log('[digging deferred] pickaxe crafting in progress, nested dig rejected to avoid digChain deadlock', key); return Promise.resolve(false) }
  if (activeDigKey === key && activeDigPromise) { log('[digging dedup] Same target already being dug; do not issue duplicate order', key); return activeDigPromise }
  const run = async () => { digInnerActive = true; try { return await digBlockInner(block, toolNames, opts) } finally { digInnerActive = false } }
  const prevChain = digChain
  const p = (async () => { await maybeCraftPickaxeBeforeDig(block, opts); return prevChain.then(run, run) })() // CRAFT_PICKAXE_FIRST_V1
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
      if (bot.entity.position.offset(0, 1.62, 0).distanceTo(targetPos.offset(0.5, 0.5, 0.5)) > 4.4) { log('[digging too far] still at distance after goto', bot.entity.position.distanceTo(targetPos).toFixed(1), fresh.name, targetPos.toString(), 'Change target, do not aim at nothing'); return false } // 審計2155:16格外對 oak_log 連瞄15次
      fresh = bot.blockAt(targetPos)
      if (!fresh || fresh.name === 'air' || fresh.name === 'cave_air') return true
    }
    // 審計2255:short_grass等非實心植物raycast穿透到下方dirt,準星永遠不等於目標,collectSeeds同一株連失敗15s/次。非實心直接看著挖,不做準星驗證/清障
    if (fresh.boundingBox !== 'block') {
      try { await equipToolForBlock(fresh, opts); busyLooking = true; await bot.lookAt(targetPos.offset(0.5, 0.4, 0.5)); await withTimeout(bot.dig(fresh), 8000, 'dig plants') } catch (e) { log('[plant digging failed]', fresh.name, targetPos.toString(), e.message); return false } finally { busyLooking = false }
      await sleep(300)
      const afterP = bot.blockAt(targetPos)
      if (!afterP || afterP.name === 'air' || afterP.name === 'cave_air') { log('[digging]', fresh.name, 'at', targetPos.toString()); return true }
      return false
    }
    const _toolDec = await equipToolForBlock(fresh, opts) // TOOL_SELECT_V1
    if (!_toolDec.ok) return false
    if (!_toolDec.tool && toolNames.length) { const _cand = wrongToolDecision({ category: _toolDec.category, heldName: bot.heldItem?.name, toolNames }).equipCandidates; if (_cand.length && !(bot.heldItem && _cand.includes(bot.heldItem.name))) await equipBest(_cand) } // WRONG_TOOL_UNEQUIP_V1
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
      if (cursor && cursor.position.equals(targetPos) && !(lockedAim.x % 1 === 0.5 && lockedAim.z % 1 === 0.5)) log('[digging aim]', fresh.name, targetPos.toString(), 'Change aim point to avoid obstruction aim=', lockedAim.toString())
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
        log('[digging clearing]', fresh.name, targetPos.toString(), 'Dig blocking path first', occ.name, occ.position.toString(), `Blocking ${dec.hit.blocks} aim point eye distance ${dec.hit.eyeDist.toFixed(1)} attempt ${digBlockInner._clears}`)
        let occAim = occ.position.offset(0.5, 0.5, 0.5) // 清障本身也先模擬找看得到的瞄準點,不對中心空瞄
        for (const [ox, oy, oz] of aimGridOffsets()) { const a = occ.position.offset(ox, oy, oz); const h = simHit(a); if (h && h.position.equals(occ.position)) { occAim = a; break } }
        let cleared = false
        try {
          const td = await equipToolForBlock(occ, opts)
          if (!td.ok) throw new Error('No harvest tool, do not dig valuable blocking blocks')
          busyLooking = true; await bot.lookAt(occAim); await withTimeout(bot.dig(occ, true, 'raycast'), 8000, 'Clear obstacle'); cleared = true
        } catch (e) { log('[digging clear-obstacle failed]', e.message, occ.name, occ.position.toString(), 'marking this block, switching to another blocking block/position'); digBlockInner._clearFailed.add(occ.position.toString()) } finally { busyLooking = false }
        await sleep(400)
        const afterOcc = bot.blockAt(occ.position)
        if (cleared && afterOcc && afterOcc.name !== 'air' && afterOcc.name !== 'cave_air' && afterOcc.name !== 'water') { log('[digging clearing did not disappear]', occ.name, occ.position.toString(), 'Server still is', afterOcc.name, 'Mark and change position'); digBlockInner._clearFailed.add(occ.position.toString()) }
        attempt--; continue // 清完(或標記失敗格)重新模擬瞄準,不消耗挖掘attempt
      }
      if (dec.action === 'moveCloser' && attempt < maxAttempts) { log('[digging obstacle clearance too far]', fresh.name, targetPos.toString(), 'Blocking object beyond digging range; move closer before clearing'); await gotoNear(targetPos, 1, 10000, toolNames); continue }
      cursor = hits.slice().sort((a, b) => (b.blocks || 0) - (a.blocks || 0))[0]?.block || null
    }
    // 審計2125:準星落在相鄰同類方塊(樹幹/石牆y+1,13:21 birch_log連18次、13:28 stone)就改挖準星那格,不空轉失敗
    if (cursor && !cursor.position.equals(targetPos) && cursor.name === fresh.name && cursor.position.distanceTo(targetPos) <= 1.01) {
      log('[digging target changed]', fresh.name, targetPos.toString(), '→crosshair same type', cursor.position.toString())
      targetPos = cursor.position.clone()
      continue
    }
    if (!cursor || !cursor.position.equals(targetPos)) {
      log('[digging line of sight not aligned]', fresh.name, 'at', targetPos.toString(), 'Crosshair=', cursor ? `${cursor.name} ${cursor.position}` : 'none', `Attempt ${attempt}`)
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
    if (opts.keepJump && digMs > 6000) { const _h0 = typeof nearestHostile === 'function' ? nearestHostile(8) : null; if (_h0) { log('[digging aborted] underwater slow-dig estimate', Math.round(digMs / 1000), 's>6s and hostile', _h0.name, bot.entity.position.distanceTo(_h0.position).toFixed(1), 'blocks <=8, do not keep digging, swim/seal off instead', fresh.name); busyLooking = false; bot.museDigging = bot.duetDigging = null; if (handUseBusy === 'dig') handUseBusy = ''; return false } }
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
          if (Date.now() - digLockLastLog > 2000) { digLockLastLog = Date.now(); log('[underwater digging locked]', fresh.name, 'bobbing drift, re-aiming crosshair=', cur ? `${cur.name} ${cur.position}` : 'none', 'drift=', drift.toFixed(3), 'progress=', Math.round(dec.progress * 100) + '%', 'correction=', digLockCorrections, 'Drift=', digLockDrifts) }
        }
      } catch {}
    }, 100) : null
    const clearDigTimers = () => { clearInterval(digVigilance); if (digLock) clearInterval(digLock) }
    const digVigilance = setInterval(() => { // PARALLEL:挖掘+警戒並行,不等挖完才發現怪
      if (opts.keepJump && !digLock) { try { bot.setControlState('jump', true) } catch {} } // 有鎖定迴圈時跳躍由浮沉補償控制,不每500ms強制按跳加大浮沉
      if (opts.keepJump && !oxygenAbort && eyeInWater() && (bot.oxygenLevel ?? 20) <= 6) { oxygenAbort = true; log('[digging alert] underwater digging oxygen<=6 oxygen=', bot.oxygenLevel, 'Abort digging, float up/swim sideways instead', fresh.name); try { bot.stopDigging() } catch {} }
      try {
        const h = typeof nearestHostile === 'function' ? nearestHostile(8) : null
        const waterEscapeDig = opts.keepJump && !(h && bot.entity.position.distanceTo(h.position) < 2.5 && Math.abs(h.position.y - bot.entity.position.y) < 1.5) // 審計0525:岸上spider距4格反覆停挖,bot困水坑hp4.5;水中自救挖掘優先,貼身同高才停
        if (opts.keepJump && digMs > 6000 && h && bot.entity.position.distanceTo(h.position) <= 8) { hostileAbort = true; log('[digging alert] slow digging in water', Math.round(digMs / 1000), 's hostile', h.name, bot.entity.position.distanceTo(h.position).toFixed(1), 'blocks<=8, abort, do not continue digging'); try { bot.stopDigging() } catch {} } // audit1455死亡#43:drowned 2.1格仍續挖同一stone 3次
        // 審計0625:封閉洞內 drowned 隔牆3.1格,警戒每500ms停挖連環中止同一方塊,夜挖近乎停滯。
        // 隔牆看不見且非貼身(>=2.5)不中止挖掘;看得見或貼身才停挖交反射
        const _hDist = h ? bot.entity.position.distanceTo(h.position) : 99
        let _hVisible = true; try { _hVisible = h ? bot.canSeeEntity(h) : false } catch {}
        // 審計0825:封閉洞內骷髏6.4格(canSeeEntity誤判/洞穴下方)每500ms停挖,同一granite連環中止整夜零進度;封閉且非貼身不中止
        const _enclosedDig = _hDist >= 2.5 && ((opts.enclosedEscape) || (!_hVisible && typeof isEnclosedNow === 'function' && isEnclosedNow())) // audit0855封閉內朝遠離敵方挖出不中止;audit0925半開口後isEnclosedNow=false豁免失效,天亮脫困被骷髏7.5格警戒中止21次耗時105s;enclosedEscape呼叫端已遠離敵方排序,半開口仍豁免(貼身<2.5仍停)
        if (h && !globalThis.__inCombatReflex && !waterEscapeDig && !_enclosedDig && (_hVisible || _hDist < 2.5)) { hostileAbort = true; log('[digging alert] Hostile approaching', h.name, _hDist.toFixed(1), 'Stop digging, hand to reflex, do not retry same target AUDIT0125'); try { bot.stopDigging() } catch {} } // AUDIT0125死亡#100:警戒只stopDigging未設hostileAbort,catch重試同格3次殭屍5.8->2.8格貼身打死;設旗標後digBlock直接回false交反射/封洞呼叫端break
      } catch {}
    }, 500)
    // 審計0525 P0:舊逾時 min(30000,...) 封頂30s,水中無鎬挖石digTime37-50s每格被中止進度歸零卡死>5分鐘。
    // 逾時依 bot.digTime(硬度/工具/頭沉水/離地倍率)估算,不封短頂;逾時先不中止進行中的dig,續等同一挖掘完成。
    const digTimeoutMs = Math.min(300000, Math.max(8000, digMs * 1.6 + 4000))
    if (digMs > 8000) log('[digging time estimate]', fresh.name, 'digMs=', Math.round(digMs), 'timeoutMs=', Math.round(digTimeoutMs), 'held=', bot.heldItem?.name || 'Empty-handed', 'eyeWater=', eyeInWater(), 'onGround=', bot.entity.onGround)
    if (opts.keepJump && eyeInWater() && digMs > oxygenBudgetMs(bot.oxygenLevel ?? 20)) { log('[digging aborted] WATER_OPS_V2 underwater dig estimate', Math.round(digMs / 1000), 's exceeds oxygen budget', Math.round(oxygenBudgetMs(bot.oxygenLevel ?? 20) / 1000), 's oxygen=', bot.oxygenLevel, fresh.name); clearDigTimers(); busyLooking = false; bot.museDigging = bot.duetDigging = null; if (handUseBusy === 'dig') handUseBusy = ''; return false }
    if (opts.keepJump && digMs > 60000) { log('[digging aborted] water self-rescue digging estimate', Math.round(digMs / 1000), 's>60s, change strategy, do not get stuck', fresh.name); clearDigTimers(); busyLooking = false; bot.museDigging = bot.duetDigging = null; if (handUseBusy === 'dig') handUseBusy = ''; return false } // NO_BLOCK_V2: leaked vigilance interval + handUseBusy blocked all later digging/craft/eat // audit1155
    const digPromise = bot.dig(fresh, true, 'raycast')
    try {
      try {
        await withTimeout(digPromise, digTimeoutMs, `Dig ${fresh.name}`)
      } catch (e0) {
        if (!/逾時/.test(e0.message)) throw e0
        log('[digging timeout, keep waiting]', fresh.name, 'at', targetPos.toString(), 'Do not abort digging in progress, keep waiting for same target')
        await withTimeout(digPromise, Math.max(30000, digMs), `Continue waiting to dig ${fresh.name}`)
      }
    } catch (e) {
      if (hostileAbort || oxygenAbort || bot.health <= 0) { log('[digging aborted] Hostile/low oxygen/death abort; do not resume digging same target', fresh.name, 'hp=', bot.health); clearDigTimers(); if (handUseBusy === 'dig') handUseBusy = ''; busyLooking = false; bot.museDigging = bot.duetDigging = null; return false } // audit1455
      log('[digging interrupted]', fresh.name, 'at', targetPos.toString(), e.message, `Attempt ${attempt} progress about ${Math.round(Math.min(1,(Date.now()-digStartedAt)/digMs)*100)}% lock corrections ${digLockCorrections}, continue digging same target`)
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
      log('[digging]', fresh.name, 'at', targetPos.toString(), attempt > 1 ? `(continued digging attempt ${attempt} complete)` : '', digLockCorrections ? `water lock corrections ${digLockCorrections}, drifts ${digLockDrifts}` : '')
      return true
    }
    memory.metrics.digRestored = (memory.metrics.digRestored || 0) + 1
    log('[digging reverted]', fresh.name, 'at', targetPos.toString(), 'Server still is', after.name, `Attempt ${attempt}, keep digging the same target`)
    await sleep(250)
  }
  log('[digging failed]', block.name, 'at', targetPos.toString(), `still not gone after digging ${maxAttempts} more times, changing target`)
  return false
}

async function collectDrops (radius = 14) {
  for (let i = 0; i < 6; i++) {
    const drops = Object.values(bot.entities)
      .filter(e => e.name === 'item' && e.position && bot.entity.position.distanceTo(e.position) < radius && !isDiscardedDrop(e)) // DISCARD_ROADSIDE_V1:路邊丟棄的確定不要物品不撿回
      .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))
    if (!drops.length) return true
    if (isEnclosedNow() && bot.entity.position.distanceTo(drops[0].position) > 2.5) { log('[pickup deferred] Drops inside sealed shelter are outside the wall', bot.entity.position.distanceTo(drops[0].position).toFixed(1), 'blocks, policy deferral, no goto/digging into wall'); globalThis.__policyCancel = true; return false } // audit1925:夜間坑內對牆外掉落連環goto 26-61s反射中斷輪轉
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
      await goto(new goals.GoalNear(d.position.x, d.position.y, d.position.z, 1), 15000, 'Pick up drops')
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
  if (i.ownAnchor) return { ...base, action: 'record', need: 0.1, reason: 'own base/bed/chest anchors, keep and use, do not dismantle' }
  if (name === 'chest' || name === 'barrel') return { ...base, action: 'loot', need: i.freeSlots <= 2 ? 0.7 : 1.2, reason: 'Open chest to take supplies first, then decide reclaiming empty chest' }
  if (name.endsWith('_bed')) {
    if (i.hasBed) return { ...base, action: 'record', need: 0.2, reason: 'Already have bed/respawn point, record location as backup' }
    return { ...base, action: i.isNight ? 'use' : 'recycle', need: 1.3, reason: i.isNight ? 'Night no bed, sleep first to set respawn point' : 'no bed in daytime, mine it up and carry it' }
  }
  if (/torch|lantern/.test(name)) {
    if (i.nearBase) return { ...base, action: 'record', need: 0.1, reason: 'Keep base lighting' }
    return { ...base, need: carry < 16 ? 1.2 : carry < 32 ? 0.5 : 0.1, reason: `Torch stock ${carry}` }
  }
  if (name === 'crafting_table') return { ...base, need: carry === 0 ? 1.3 : 0.35, reason: carry === 0 ? 'No crafting table carried, reclaim and take it' : 'Already have crafting table on hand, take extras along, do not leave on road' }
  if (/furnace|smoker/.test(name)) return { ...base, need: carry === 0 ? 1.25 : 0.3, reason: carry === 0 ? 'No furnace-type item on hand, reclaim and take' : 'Already have furnace-type item; low spare value' }
  return { ...base, need: carry === 0 ? 1.1 : 0.35, reason: carry === 0 ? 'Not carrying it; make full use of recovered items' : 'Already have same type; low spare value' }
}
function opportunisticDecision (i = {}) { // 純函式:價值-繞路-風險評分,agent 判斷不設硬門檻
  const value = i.value ?? 0; const dist = i.dist ?? 999
  const detour = Math.max(0, dist - 3) // 3格內幾乎零繞路
  const risk = (i.hostileDist != null && i.hostileDist < 12 ? (12 - i.hostileDist) * 4 : 0) + (i.inWater ? 30 : 0) + (i.hp != null && i.hp <= 6 ? 15 : 0)
  const need = i.need ?? 1 // 庫存越缺倍率越高,已囤滿降權
  const score = value * need - detour * 3 - risk
  return { score: Math.round(score), take: score > 18, reason: `Value ${value}x need ${need}-detour ${Math.round(detour)} blocks-risk ${Math.round(risk)}` }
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
    const dim = (typeof bot !== 'undefined' && bot.game && bot.game.dimension) || 'overworld'; if (Array.isArray(memory.places.tombstones)) memory.places.tombstones = memory.places.tombstones.filter(t => !(t.name === what && t.x === x && t.y === y && t.z === z)); if (ex) { ex.at = Date.now(); ex.seenAt = ex.at; ex.x = x; ex.y = y; ex.z = z; ex.name = what; ex.what = what; ex.pos = [x, y, z]; ex.source = 'observed'; ex.dimension = dim } else list.push({ key, what, name: what, x, y, z, pos: [x, y, z], at: Date.now(), seenAt: Date.now(), source: 'observed', dimension: dim }) // INFO_CACHE_ARCH_V1
    if (list.length > 200) { // INFO_DECISION_V1: evict lowest value x freshness, not FIFO (live lists saturated at 200 with sand/kelp/bat spam evicting ores/logs)
      const _now = Date.now(); const _keep = e => infoFactValue(e.name || e.what) * (0.25 + 0.75 * Math.max(0, 1 - (_now - (e.seenAt || e.at || _now)) / 604800000))
      list.sort((a, b) => _keep(b) - _keep(a)); list.length = 200 }
    saveMemory(); try { touchInfoMemory('place:' + kind + ':' + what) } catch {} // INFO_EVENT_V1 資源/動物/危險發現即更新
  } catch {}
}

// INFO_DECISION_V1 (2026-12-16 user: is the info cache complete, does it
// actually affect decisions?) Audit finding: categories resources/
// workstations/crops/water/animals/dangers/structures were write-only for
// local decisions (only planner-brief counts), and every list was capped
// FIFO at 200 so low-value spam (sand/kelp/bat/skeleton sightings) evicted
// ores/logs/beds. Fix: value-aware retention + a scored cached-place lookup
// that local skills consult before blind explore, verifying on arrival and
// forgetting/tombstoning facts that no longer match the world.
function infoFactValue (name) {
  const n = String(name || '')
  if (/diamond|netherite|ancient_debris|emerald/.test(n)) return 100
  if (/_ore$|obsidian|spawner|end_portal|nether_portal|enchanting_table|anvil|brewing_stand/.test(n)) return 80
  if (/_log$|_bed$|crafting_table|furnace|smoker|blast_furnace|chest|barrel|shulker/.test(n)) return 60
  if (/cow|pig|sheep|chicken|rabbit|villager|wheat|carrots|potatoes|beetroots|melon|pumpkin|sweet_berry|hay_block/.test(n)) return 50
  if (/lava|creeper|skeleton|zombie|spider|enderman|witch|pillager/.test(n)) return 40
  if (/sand|gravel|kelp|bat|torch|_door$|dirt|stone$|cobblestone|seagrass|fern|grass$/.test(n)) return 5
  return 25
}
const INFO_KIND_TTL = { resources: 604800000, gathered: 604800000, workstations: 2592000000, beds: 2592000000, containers: 2592000000, structures: 7776000000, crops: 259200000, water: 2592000000, animals: 3600000, herds: 3600000, villages: 2592000000, dangers: 86400000, unreachable: 900000 }
function cachedPlaceDecision (entries, names, pos, opts = {}) {
  const now = opts.now || Date.now(); const ttl = opts.ttlMs || 604800000; const maxDist = opts.maxDist || 128
  const want = names && names.length ? new Set(names) : null
  const unreach = new Set((opts.unreachable || []).filter(e => now - (e.seenAt || e.at || 0) < 900000).map(e => Math.floor(e.x ?? e.pos?.[0]) + ',' + Math.floor(e.y ?? e.pos?.[1] ?? 0) + ',' + Math.floor(e.z ?? e.pos?.[2])))
  const ranked = []
  for (const e of (entries || [])) {
    if (!e) continue
    const name = e.name || e.what; if (want && !want.has(name)) continue
    const x = e.x ?? (Array.isArray(e.pos) ? e.pos[0] : null); const y = e.y ?? (Array.isArray(e.pos) ? e.pos[1] : 0); const z = e.z ?? (Array.isArray(e.pos) ? e.pos[2] : null)
    if (!Number.isFinite(+x) || !Number.isFinite(+z)) continue
    if (unreach.has(Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z))) continue
    const seenAt = e.seenAt || e.at || null; const age = seenAt ? now - seenAt : ttl
    if (age > ttl * 2) continue // expired: hypothesis too old to travel for
    const confidence = Math.max(0.05, Math.min(1, 1 - age / (ttl * 2)))
    const dist = Math.hypot(x - pos.x, y - pos.y, z - pos.z); if (dist > maxDist || dist < (opts.minDist || 0)) continue
    const dy = y - pos.y
    const score = infoFactValue(name) * confidence + (opts.need || 0) - dist * 0.35 - Math.abs(dy) * 1.2 - (dy > 12 ? 30 : 0)
    ranked.push({ name, x: Math.floor(x), y: Math.floor(y), z: Math.floor(z), dist: Math.round(dist), dy: Math.round(dy), confidence: +confidence.toFixed(2), score: +score.toFixed(1), seenAt })
  }
  ranked.sort((a, b) => b.score - a.score)
  return { best: ranked[0] || null, ranked: ranked.slice(0, 5), reason: ranked[0] ? 'cached ' + ranked[0].name + ' d' + ranked[0].dist + ' conf' + ranked[0].confidence + ' score' + ranked[0].score : 'no usable cached place' }
}
function cachedPlaces (kind, names, opts = {}) {
  try {
    const pl = memory.places || {}
    const entries = [...(pl[kind] || []), ...(kind === 'resources' ? (pl.gathered || []) : []), ...(kind === 'animals' ? (pl.herds || []) : [])]
    return cachedPlaceDecision(entries, names, bot.entity.position, { ttlMs: INFO_KIND_TTL[kind] || 604800000, unreachable: pl.unreachable || [], ...opts })
  } catch { return { best: null, ranked: [], reason: 'cache lookup failed' } }
}
async function gotoCachedPlace (kind, names, opts = {}) {
  const dec = cachedPlaces(kind, names, opts)
  if (!dec.best) { log('[info decision] INFO_DECISION_V1', kind, dec.reason, '- falling back to live scan/explore'); return null }
  const b = dec.best; const target = new Vec3(b.x, b.y, b.z)
  log('[info decision] INFO_DECISION_V1 using cached', kind, dec.reason, 'at', b.x, b.y, b.z, opts.label || '')
  const ok = await gotoNear(target, opts.near || 3, Math.min(60000, 15000 + b.dist * 400))
  const here = bot.entity.position.distanceTo(target)
  if (!ok && here > 16) { recordPlaceMemory('unreachable', b.name, target); log('[info decision] cached', b.name, 'unreachable, marked 15min, dist left', Math.round(here)); return null }
  // verify on arrival: a cached block fact that no longer matches is forgotten
  if (opts.verifyBlock !== false && here <= 24) {
    const blk = bot.blockAt(target)
    if (blk && blk.name !== b.name && !(names || []).includes(blk.name)) { forgetPlaceMemory(b.name, target); log('[info decision] cached', b.name, 'gone (now', blk.name + '), forgotten+tombstoned'); return null }
  }
  return target
}

// INFO_EVENT_MUTATION_V1: event-driven add/remove/update of basic cached facts.
// blockUpdate covers placing/breaking by the bot or anyone in loaded chunks:
// old interesting block -> removed from every place list + anchors cleared;
// new interesting block -> recorded in its category (+ chest seen) at once.
function infoBlockCategory (name) {
  if (!name || name === 'air' || name === 'cave_air' || name === 'void_air') return null
  if (/^(chest|trapped_chest|barrel|ender_chest|hopper|dispenser|dropper)$/.test(name) || /shulker_box$/.test(name)) return 'containers'
  if (/_bed$/.test(name)) return 'beds'
  if (/^(crafting_table|furnace|blast_furnace|smoker|enchanting_table|anvil|chipped_anvil|damaged_anvil|brewing_stand|grindstone|smithing_table|stonecutter|cartography_table|fletching_table|loom|lectern|composter|cauldron|water_cauldron|lava_cauldron|powder_snow_cauldron|bell)$/.test(name)) return 'workstations'
  if (/^(wheat|carrots|potatoes|beetroots|sweet_berry_bush|sugar_cane|melon|pumpkin|hay_block|cocoa|bamboo|kelp|kelp_plant|nether_wart|glow_berries|cave_vines|cave_vines_plant)$/.test(name)) return 'crops'
  if (name === 'water' || name === 'lava') return 'water'
  if (/_ore$/.test(name) || /_log$/.test(name) || /^(sand|red_sand|clay|gravel|obsidian|crying_obsidian|farmland|torch|wall_torch|soul_torch|soul_wall_torch|lantern|soul_lantern|ladder|bee_nest|beehive|amethyst_cluster|budding_amethyst|glowstone|magma_block|soul_sand|soul_soil|basalt|blackstone|end_stone|purpur_block|chorus_plant|chorus_flower|netherite_block|diamond_block|iron_block|gold_block|emerald_block|coal_block|redstone_block|lapis_block|copper_block)$/.test(name) || /_door$/.test(name)) return 'resources'
  if (/^(spawner|mossy_cobblestone|mossy_stone_bricks|chiseled_stone_bricks|cracked_stone_bricks|infested_stone_bricks|prismarine|prismarine_bricks|dark_prismarine|sea_lantern|end_portal_frame|nether_portal|respawn_anchor|beacon|conduit|lodestone|dragon_egg|sculk_shrieker|sculk_catalyst|reinforced_deepslate|chiseled_sandstone|cut_sandstone|smooth_sandstone|chiseled_red_sandstone|terracotta|cobweb|rail|powered_rail|detector_rail|activator_rail)$/.test(name) || /glazed_terracotta$/.test(name)) return 'structures'
  return null
}
function _infoPosEq (a, x, y, z) { return !!a && Math.floor(a.x) === x && Math.floor(a.y) === y && Math.floor(a.z) === z }
function forgetPlaceMemory (name, pos) {
  let removed = 0
  try {
    const x = Math.floor(pos.x); const y = Math.floor(pos.y); const z = Math.floor(pos.z)
    memory.places = memory.places || {}
    for (const [kind, list] of Object.entries(memory.places)) {
      if (!Array.isArray(list)) continue
      const before = list.length
      memory.places[kind] = list.filter(e => {
        if (!e) return false
        const ex = e.x ?? (Array.isArray(e.pos) ? e.pos[0] : null); const ey = e.y ?? (Array.isArray(e.pos) ? e.pos[1] : null); const ez = e.z ?? (Array.isArray(e.pos) ? e.pos[2] : null)
        const samePos = Math.floor(ex) === x && Math.floor(ey) === y && Math.floor(ez) === z
        const sameName = !name || e.name === name || e.what === name || (typeof e.what === 'string' && e.what.startsWith(name + ':'))
        return !(samePos && sameName)
      })
      removed += before - memory.places[kind].length
    }
    // anchors pointing at the removed block must not stay as phantom facts
    if (/^(chest|trapped_chest|barrel)$/.test(name || '')) {
      if (typeof recordChestRemoved === 'function') recordChestRemoved({ x, y, z })
      if (_infoPosEq(memory.chest, x, y, z)) { memory.chest = null; memory.chestContents = null; memory.chestAt = null }
      if (_infoPosEq(memory.respawnChest, x, y, z)) { memory.respawnChest = null; memory.respawnChestContents = null; memory.respawnChestAt = null }
      if (_infoPosEq(memory.places.respawnChest, x, y, z)) memory.places.respawnChest = null
      const sd = memory.strategyDeath
      if (sd && _infoPosEq(sd.chest, x, y, z)) { sd.chest = null; sd.contents = null }
    }
    if (/_bed$/.test(name || '')) {
      if (_infoPosEq(memory.bed, x, y, z)) memory.bed = null
      if (_infoPosEq(memory.places.bed, x, y, z)) memory.places.bed = null
    }
    if (name === 'crafting_table') {
      if (_infoPosEq(memory.tableHome, x, y, z)) delete memory.tableHome
      if (_infoPosEq(memory.tempCraftingTable, x, y, z)) delete memory.tempCraftingTable
    }
    if (name === 'farmland' && _infoPosEq(memory.farm, x, y, z)) memory.farm = null
    if (name) { memory.places.tombstones = memory.places.tombstones || []; memory.places.tombstones.push({ name, x, y, z, removedAt: Date.now() }); if (memory.places.tombstones.length > 200) memory.places.tombstones.splice(0, memory.places.tombstones.length - 200) } // INFO_CACHE_ARCH_V1 tombstone
    if (removed || name) { saveMemory(); try { touchInfoMemory('place-removed:' + name, true) } catch {} }
  } catch {}
  return removed
}
function forgetPlaceMemoryNear (name, pos, radius = 3) {
  let removed = 0
  try {
    memory.places = memory.places || {}
    for (const kind of ['animals', 'herds', 'dangers', 'danger', 'villages', 'village']) {
      const list = memory.places[kind]; if (!Array.isArray(list)) continue
      const before = list.length
      memory.places[kind] = list.filter(e => {
        if (!e || (e.name !== name && e.what !== name)) return true
        const ex = e.x ?? (Array.isArray(e.pos) ? e.pos[0] : null); const ey = e.y ?? (Array.isArray(e.pos) ? e.pos[1] : 0); const ez = e.z ?? (Array.isArray(e.pos) ? e.pos[2] : null)
        return Math.hypot(ex - pos.x, ey - pos.y, ez - pos.z) > radius
      })
      removed += before - memory.places[kind].length
    }
    if (removed) { saveMemory(); try { touchInfoMemory('entity-removed:' + name, true) } catch {} }
  } catch {}
  return removed
}
function applyInfoBlockMutation (oldName, newName, pos) {
  const result = { removed: 0, added: null }
  try {
    if (oldName && oldName !== newName && infoBlockCategory(oldName)) result.removed = forgetPlaceMemory(oldName, pos)
    const cat = infoBlockCategory(newName)
    if (cat && newName !== oldName) {
      recordPlaceMemory(cat, newName, pos)
      if (newName === 'lava') recordPlaceMemory('dangers', 'lava', pos)
      if (/^(chest|trapped_chest|barrel)$/.test(newName) && typeof recordChestSeen === 'function') recordChestSeen({ x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) })
      result.added = cat + ':' + newName
    } else if (cat && newName === oldName) {
      recordPlaceMemory(cat, newName, pos) // state change (crop growth, furnace lit): refresh freshness
      result.added = cat + ':' + newName
    }
  } catch {}
  return result
}
function pruneInfoPlacesNearby () {
  // INFO_EVENT_MUTATION_V1: scan-time correction for changes blockUpdate missed
  // (chunk reload, explosion, other player): nearby cached block facts that no
  // longer match the world are removed; far/unloaded facts are left untouched.
  let removed = 0
  try {
    if (!bot.entity) return 0
    const p = bot.entity.position
    for (const kind of ['workstations', 'containers', 'beds', 'resources', 'gathered', 'crops', 'water', 'structures', 'salvage']) {
      const list = (memory.places || {})[kind]; if (!Array.isArray(list)) continue
      for (const e of [...list]) {
        const name = e && (e.name || e.what); if (!name || !infoBlockCategory(name)) continue
        const ex = e.x ?? (Array.isArray(e.pos) ? e.pos[0] : null); const ey = e.y ?? (Array.isArray(e.pos) ? e.pos[1] : 0); const ez = e.z ?? (Array.isArray(e.pos) ? e.pos[2] : null)
        if (!Number.isFinite(+ex) || Math.hypot(ex - p.x, ey - p.y, ez - p.z) > 32) continue
        const b = bot.blockAt({ x: Math.floor(ex), y: Math.floor(ey), z: Math.floor(ez) })
        if (b && b.name !== name) removed += forgetPlaceMemory(name, { x: ex, y: ey, z: ez })
      }
    }
    for (const c of [...(((memory.places || {}).chests) || [])]) {
      if (!c || c.removedAt || Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) > 32) continue
      const b = bot.blockAt({ x: c.x, y: c.y, z: c.z })
      if (b && !/^(chest|trapped_chest|barrel)$/.test(b.name)) { if (typeof recordChestRemoved === 'function') recordChestRemoved(c); removed += forgetPlaceMemory(null, c) + 1 }
    }
  } catch {}
  return removed
}
// INFO_RESOURCES_V1 (2026-12-15 使用者:資訊記憶會包含工作台熔爐附魔台村莊神殿遺跡等各種資源?)
// 定期掃描半徑32:工作站/結構線索/礦物/作物/水源/動物/村民,動態寫入 memory.places -> info-memory.json。
// 結構是線索推定(苔石/雕紋磚/海晶石/刷怪籠/傳送門/村民+鐘床工作站群聚),不是伺服器結構清單,agent 依新鮮度判斷。
const INFO_WORKSTATIONS = ['crafting_table','furnace','blast_furnace','smoker','enchanting_table','anvil','chipped_anvil','damaged_anvil','brewing_stand','grindstone','smithing_table','stonecutter','cartography_table','fletching_table','loom','lectern','composter','cauldron','bell']
const INFO_STRUCTURE_HINTS = ['spawner','mossy_cobblestone','mossy_stone_bricks','chiseled_stone_bricks','cracked_stone_bricks','infested_stone_bricks','prismarine','prismarine_bricks','dark_prismarine','sea_lantern','end_portal_frame','nether_portal','respawn_anchor','beacon','conduit','lodestone','dragon_egg','sculk_shrieker','sculk_catalyst','reinforced_deepslate','chiseled_sandstone','cut_sandstone','smooth_sandstone','chiseled_red_sandstone','terracotta','glazed_terracotta','cobweb','rail','powered_rail','detector_rail','activator_rail']
const INFO_CONTAINERS = ['chest','trapped_chest','barrel','ender_chest','shulker_box','white_shulker_box','orange_shulker_box','magenta_shulker_box','light_blue_shulker_box','yellow_shulker_box','lime_shulker_box','pink_shulker_box','gray_shulker_box','light_gray_shulker_box','cyan_shulker_box','purple_shulker_box','blue_shulker_box','brown_shulker_box','green_shulker_box','red_shulker_box','black_shulker_box','hopper','dispenser','dropper']
const INFO_BEDS = ['white_bed','orange_bed','magenta_bed','light_blue_bed','yellow_bed','lime_bed','pink_bed','gray_bed','light_gray_bed','cyan_bed','purple_bed','blue_bed','brown_bed','green_bed','red_bed','black_bed']
const INFO_RESOURCE_BLOCKS = ['oak_log','birch_log','spruce_log','jungle_log','acacia_log','dark_oak_log','mangrove_log','cherry_log','sand','red_sand','clay','gravel','obsidian','crying_obsidian','farmland','torch','wall_torch','lantern','soul_lantern','ladder','oak_door','iron_door','netherite_block','diamond_block','iron_block','gold_block','emerald_block','coal_block','redstone_block','lapis_block','copper_block','amethyst_cluster','budding_amethyst','glowstone','magma_block','soul_sand','soul_soil','basalt','blackstone','end_stone','purpur_block','chorus_plant','chorus_flower']
const INFO_CROPS_SCAN = ['wheat','carrots','potatoes','beetroots','sweet_berry_bush','sugar_cane','melon','pumpkin','hay_block','cocoa','bamboo','kelp','nether_wart','glow_berries']
let _infoScanAt = 0
function scanInfoResources () {
  try {
    if (!bot.entity || bot.health <= 0 || Date.now() - _infoScanAt < 20000) return
    _infoScanAt = Date.now()
    try { pruneInfoPlacesNearby() } catch {} // INFO_EVENT_MUTATION_V1
    const names = [...INFO_WORKSTATIONS, ...INFO_STRUCTURE_HINTS, ...INFO_CROPS_SCAN, ...INFO_CONTAINERS, ...INFO_BEDS, ...INFO_RESOURCE_BLOCKS, ...Object.keys(OPP_ORES), 'water', 'lava', 'bee_nest', 'beehive'] // INFO_CACHE_V1
    const ids = names.map(n => bot.registry.blocksByName[n] && bot.registry.blocksByName[n].id).filter(v => v != null)
    const pts = bot.findBlocks({ matching: ids, maxDistance: 32, count: 160 }) || []
    const perName = {}
    let villageSignals = 0; let villagePt = null
    for (const pt of pts) {
      const b = bot.blockAt(pt); if (!b) continue
      perName[b.name] = (perName[b.name] || 0) + 1
      if (perName[b.name] > 4 && !INFO_WORKSTATIONS.includes(b.name)) continue // 同類只記最近幾點,避免水/作物洗版
      if (INFO_CONTAINERS.includes(b.name)) { recordPlaceMemory('containers', b.name, pt); if (['chest','trapped_chest','barrel'].includes(b.name) && typeof recordChestSeen === 'function') recordChestSeen(pt) }
      else if (INFO_BEDS.includes(b.name)) recordPlaceMemory('beds', b.name, pt)
      else if (INFO_RESOURCE_BLOCKS.includes(b.name)) recordPlaceMemory('resources', b.name, pt)
      else if (INFO_WORKSTATIONS.includes(b.name)) { recordPlaceMemory('workstations', b.name, pt); if (['bell','lectern','composter','fletching_table','cartography_table','grindstone'].includes(b.name)) { villageSignals++; villagePt = pt } }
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
      else if (NPC_ENTITIES.includes(e.name)) recordPlaceMemory('structures', e.name, e.position) // ENTITY_PERCEPTION_V1 incl trader_llama
      else if (typeof HOSTILES !== 'undefined' && HOSTILES.includes(e.name)) recordPlaceMemory('dangers', e.name, e.position) // INFO_CACHE_V1 hostile sightings are danger cache
      else if (['wolf','cat','horse','donkey','mule','llama','fox','bee','turtle','axolotl','frog','goat','panda','polar_bear','dolphin','squid','glow_squid','bat','parrot','ocelot'].includes(e.name)) recordPlaceMemory('animals', e.name, e.position)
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
    const chest = await withTimeout(bot.openContainer(bot.blockAt(pt)), 10000, 'Open roadside chest')
    const items = chest.containerItems().slice()
    log('[en-route recovery] open chest', name, pt.toString(), 'Contents', items.map(i => i.name + 'x' + i.count).join(',') || '(empty)')
    // 食物/工具/貴重優先,其餘有空位也物盡其用;背包滿就留著不硬塞
    const prio = n => /cooked_|bread|baked_|_sword|_pickaxe|_axe|shield|iron_|gold_|diamond|emerald|ender|totem|arrow|torch|coal|bed/.test(n) ? 0 : 1
    items.sort((a, b) => prio(a.name) - prio(b.name))
    for (const ci of items) {
      if (freeSlots() <= 1 && prio(ci.name) > 0) continue
      const before = count(ci.name)
      try { await chest.withdraw(ci.type, null, ci.count) } catch {}
      const got = count(ci.name) - before
      if (got > 0) { took += got; log('[opportunistic recovery] Take out', ci.name, 'x' + got) }
      await sleep(80)
    }
    emptyAfter = chest.containerItems().length === 0
    try { const ci2 = chest.containerItems(); recordChestContents(pt, Object.fromEntries([...new Set(ci2.map(i => i.name))].map(n => [n, ci2.filter(j => j.name === n).reduce((a, j) => a + j.count, 0)]))) } catch {} // INFO_CACHE_V1 roadside chest contents were the leak
    recordPlaceMemory('salvage', name + (emptyAfter ? ':empty' : ':loot'), pt)
    try { chest.close() } catch {}
  } catch (e) { log('[opportunistic recovery] failed to open chest', name, e.message); return false }
  if (emptyAfter && count(name) === 0) { // 空箱回收帶走,之後存物資不用再合
    const ok = await digBlock(bot.blockAt(pt), ['iron_axe','stone_axe','wooden_axe','iron_pickaxe','stone_pickaxe','wooden_pickaxe'])
    if (ok) { recordChestRemoved(pt); await collectDrops(8); log('[opportunistic recovery] recovering empty chest to take along', name, count(name)) } // INFO_CACHE_V1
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
    const drops = Object.values(bot.entities).filter(e => e.name === 'item' && e.position && p.distanceTo(e.position) <= 10 && Math.abs(e.position.y - p.y) <= 4 && !isDiscardedDrop(e)) // DISCARD_ROADSIDE_V1
    if (drops.length && opportunisticDecision({ value: 45, dist: p.distanceTo(drops[0].position), hostileDist, hp: bot.health }).take) {
      log('[opportunistic gathering]', context, 'drops x' + drops.length, 'Distance', p.distanceTo(drops[0].position).toFixed(1), posStr())
      await collectDrops(10); did++
    }
    // 2) 方塊類:一次掃描全部候選
    const _reserve = reserveStock() // RESERVE_STOCK_V1:順路加權看總庫存(身上+箱子)+消耗,不只看身上
    const needLog = _reserve.need.wood
    const needStone = _reserve.need.stone
    const needFood = _reserve.need.food
    log('[prepare materials]', context, _reserve.reason, 'Chest deposit score', _reserve.depositScore)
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
    log('[opportunistic gathering] Scan', context, 'Candidate', scored.length, scored.slice(0,3).map(c=>c.name+'@'+c.dist.toFixed(0)+' blocks/'+c.score).join(','), posStr())
    const takenVeins = new Set()
    for (const c of scored) {
      if (did >= 8 || Date.now() - t0 > budgetMs) break
      if (nearestHostile(7)) { log('[opportunistic gathering] hostile close, aborting, returning to main goal'); break }
      const fresh = bot.blockAt(c.pt); if (!fresh || fresh.name !== c.name) continue
      log('[opportunistic gathering]', context, c.kind, c.name, 'Distance', c.dist.toFixed(1), 'Score', c.score, c.reason, c.pt.toString())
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
            await withTimeout(bot.sleep(bedBlock), 15000, 'Sleep in roadside bed'); ok = true
            log('[opportunistic recovery] sleep in roadside bed to set respawn', c.pt.toString())
          }
        } catch (e) { log('[opportunistic reclaim] Roadside bed sleep failed, record instead', e.message); recordPlaceMemory('salvage', c.name, c.pt) }
      } else if (c.kind === 'salvage:recycle') {
        ok = await digBlock(fresh, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','iron_axe','stone_axe','wooden_axe','shears'])
        if (ok) log('[opportunistic reclaim] Reclaim and take', c.name, 'currently carried', count(c.name))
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
            log('[opportunistic gathering] Follow and mine vein', c.name, vein.toString())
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
        log('[opportunistic gathering]', context, 'Animal', animal.name, 'Distance', p.distanceTo(animal.position).toFixed(1), posStr())
        recordPlaceMemory('herds', animal.name, animal.position)
        if (await hunt(animal.name, true)) did++
      }
    }
    if (did) { memory.metrics.opportunisticCollects = (memory.metrics.opportunisticCollects || 0) + did; saveMemory(); log('[opportunistic gathering] complete', context, 'opportunistically', did, 'items elapsed', Math.round((Date.now() - t0) / 1000), 's return to main goal', currentGoal) }
    return did > 0
  } catch (e) { log('[opportunistic gather] Exception', e.message); return false } finally { __oppBusy = false }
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
      const opened = new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('Crafting table window open timeout')), 6000); bot.once('windowOpen', win2 => { clearTimeout(t); res(win2) }) })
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
  if (!placements.length || placements.some(x => !x.itemName)) throw new Error('recipe parsing failed ' + name)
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
    log('[crafting grid verification failed]', name, 'result slot=', result?.name || 'empty', 'Crafting grid=', gridDesc)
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
  if (handUseBusy && handUseBusy !== 'craftWindow') { log('[mutex] Crafting deferred, main hand in use=', handUseBusy); return false }
  const _prevHandUse = handUseBusy; handUseBusy = 'craftWindow' // audit0055:先佔手再移副手,防 ensureOffhand 競態把材料移回副手致無配方 (merged from live ada9db26)
  try {
    { const off = bot.inventory.slots[45]; if (off && !['shield', 'totem_of_undying'].includes(off.name)) { const empty = bot.inventory.slots.findIndex((it, idx) => !it && idx >= 9 && idx <= 44); if (empty >= 0) { try { await bot.moveSlotItem(45, empty); log('[offhand] before crafting', off.name, 'Move back to inventory') } catch {} } } }
    return await craftInner(name, times, table)
  } finally { handUseBusy = _prevHandUse; ensureOffhand('Re-judge after crafting').catch(() => {}) }
}
async function craftInner (name, times = 1, table = null) {
  // 審計0555:殘留工作台視窗下做2x2合成,win=bot.inventory 與實際視窗格位錯位,合成格永遠空
  if (bot.currentWindow && (!table || !(bot.currentWindow.type || '').startsWith('minecraft:crafting'))) {
    log('[window cleanup] Close residual windows before crafting', bot.currentWindow.type || '?', 'table=', !!table)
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
      if (!freshTable || freshTable.name !== 'crafting_table') { log('[crafting failed] Crafting table no longer exists', name); return false }
      table = freshTable
      if (bot.entity.position.distanceTo(table.position) > 4) await gotoNear(table.position, 2, 20000)
      if (bot.entity.position.distanceTo(table.position) > 5) { log('[crafting failed] crafting table too far', name, bot.entity.position.distanceTo(table.position).toFixed(1)); return false }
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
          const needs = allRecipes.length ? recipeNeeds(allRecipes[0]).map(x => `${x.name} needs ${x.need}, has ${count(x.name)}`).join(' ') : 'No recipe'
          log('[insufficient crafting materials]', name, needs, 'inventory:', invStr()); return count(name) > before
        }
        // 優先材料最充裕的配方變體
        recipes.sort((a, b) => Math.min(...recipeNeeds(b).map(x => count(x.name) - x.need)) - Math.min(...recipeNeeds(a).map(x => count(x.name) - x.need)))
        let craftErr = null
        for (const recipe of recipes) {
          try { const okManual = await withTimeout(craftManualOnce(name, recipe, table), 20000, `Craft ${name}`); if (!okManual) throw new Error('Crafting grid/result slot verification failed'); craftErr = null; break }
          catch (e) { craftErr = e; log('[crafting recipe variant failed]', name, e.message); await sleep(400) }
        }
        if (craftErr) { log('[crafting retry]', name, '#' + (attempt + 1) + 'th failure:', craftErr.message); await sleep(700); continue }
        for (let i = 0; i < 12 && count(name) <= batchBefore; i++) await sleep(250)
        if (count(name) <= batchBefore && bot.currentWindow && bot.currentWindow.type && bot.currentWindow.type.startsWith('minecraft:crafting')) {
          const win = bot.currentWindow
          const result = win.slots[0]
          if (result && result.name === name) {
            log('[crafting rescue] output in result slot, taking it out manually', name)
            try {
              await bot.clickWindow(0, 0, 0)
              const empty = win.slots.findIndex((it, idx) => !it && idx >= win.inventoryStart && idx < win.inventoryEnd)
              if (empty !== -1) await bot.clickWindow(empty, 0, 0)
            } catch (e) { log('[crafting rescue failed]', name, e.message) }
            for (let i = 0; i < 8 && count(name) <= batchBefore; i++) await sleep(250)
          }
        }
        if (count(name) <= batchBefore) { await collectDrops(6); await sleep(300) }
        batchOk = count(name) > batchBefore
        if (!batchOk) log('[craft output did not enter inventory; retry]', name, 'attempt', attempt + 1, 'inventory:', invStr())
      }
      if (!batchOk) break
    }
    const after = count(name)
    log('[crafting]', name, 'x', times, `${before}→${after}`, 'inventory:', invStr())
    if (after <= before) { log('[craft verification failed] Output did not enter inventory', name, 'Material check inventory:', invStr()); return false }
    return true
  } catch (e) { log('[crafting failed]', name, e.message, 'inventory:', invStr()); return false }
}

// 火把照明：地下/夜晚/庇護所自動插火把（直播地下全黑觀眾看不到）；無火把先用煤+木棍合成
let lastTorchAt = 0; let lastTorchLogAt = 0
async function placeTorchIfDark (force = false) {
  try {
    if (!started || !bot.entity) return false
    const p = bot.entity.position
    const dark = force || sheltered || isNight() || p.y < 62
    if (!dark) return false
    // AUDIT0225:附近7格已有火把=照明目標已達成,回true;原回false使placeTorch技能0秒判失敗(有torchx12實證),連帶熔斷/pending重試
    if (findBlocks(['torch', 'wall_torch'], 7, 4).length) return true
    if (Date.now() - lastTorchAt < 8000) return false
    if (count('torch') < 4 && count('coal') + count('charcoal') >= 1 && count('stick') >= 1) {
      // audit1325:craft finally的ensureOffhand把火把移往副手途中count瞬間=0,原版立刻判無火把不插;等移動落定再計
      if (await craft('torch', 1)) { await sleep(500); log('[torch lighting] crafting torches, current', count('torch')) }
    }
    if (!has('torch')) { if (Date.now() - lastTorchLogAt > 60000) { log('[torch lighting] No torches and missing coal/sticks coal=', count('coal') + count('charcoal'), 'stick=', count('stick')); lastTorchLogAt = Date.now() } lastTorchAt = Date.now(); return false } // 審計2058:原每9秒刷一行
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
        log('[torch lighting] Torch placed at', target.toString(), 'remaining', count('torch'))
        memory.metrics.torchesPlaced = (memory.metrics.torchesPlaced || 0) + 1
        return true
      }
    }
    if (Date.now() - lastTorchLogAt > 60000) { log('[torch lighting] no nearby place to place torch', posStr()); lastTorchLogAt = Date.now() } // 審計0155:1x1豎井每9秒刷一行整夜
    return false
  } catch (e) { log('[torch lighting failed]', e.message); return false }
}


// TABLE_CARRY_V1 (2026-12-15 使用者:路上很多工作台,留一個就好其他帶身上)
// 根因:ensureTable 每次在身旁放一台新工作台後從不回收,離開>12格或夜間>4格就再合一台
// 放路邊,且每次放置都把 memory.base 改到台子位置。修復:工作台分兩種身分——
// 基地台(memory.tableHome,基地旁只留一個,不拆)與隨身台(放身旁用完挖回背包帶走);
// 路邊舊台被 ensureTable 用到或順路經過時認領為隨身台,用完回收,不再沿路留台。
function tableCarryDecision (i = {}) { // 純函式供模擬測試
  if (i.isHome) return { action: 'keepHome', reason: 'Base crafting table keep only one, do not dismantle' }
  if (i.nearBase && !i.hasHome) return { action: 'adoptHome', reason: 'first table beside base designated base table' }
  if (i.sheltered || i.inWater) return { action: 'defer', reason: 'Sealed shelter/underwater do not dig platform, avoid opening wall or sinking, recover after escape' }
  if (i.hostileDist != null && i.hostileDist <= 8) return { action: 'defer', reason: 'Hostile close, survive first, recover later' }
  return { action: 'reclaim', reason: 'Portable table: dig back into inventory after use and take' }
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
  if (dec.action === 'adoptHome') { memory.tableHome = rec; delete memory.tempCraftingTable; log('[crafting table] Base table anchored', target.toString(), how) }
  else { memory.tempCraftingTable = rec; log('[crafting table] portable table placed', target.toString(), how, 'Recover after use and carry it') }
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
  if (dec.action === 'adoptHome') { memory.tableHome = { ...t }; delete memory.tempCraftingTable; saveMemory(); log('[crafting table] Base table anchored', pos.toString(), reason); return false }
  if (dec.action === 'defer') { log('[crafting table reclaim deferred]', dec.reason, pos.toString(), reason); return false }
  const dist = bot.entity.position.distanceTo(pos)
  if (dist > 5) { log('[crafting table recovery deferred] Portable table distance', dist.toFixed(1), 'blocks too far, do not make special trip back, claim/recover next time passing', pos.toString()); return false }
  __reclaimTableBusy = true
  try {
    const before = count('crafting_table')
    const ok = await digBlock(block, ['iron_axe', 'stone_axe', 'wooden_axe', 'iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'])
    if (ok) await collectDrops(5)
    const afterBlock = bot.blockAt(pos)
    if (!afterBlock || afterBlock.name !== 'crafting_table') {
      delete memory.tempCraftingTable; saveMemory()
      log('[crafting table reclaim]', pos.toString(), 'Dig back and carry crafting_table', before, '->', count('crafting_table'), reason)
      return count('crafting_table') > before
    }
    log('[crafting table recovery failed] table still there', pos.toString(), reason)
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
      if (!_tablePosEq(near[0], memory.tableHome)) markTablePlaced(near[0], 'Claim old roadside table')
      return b
    }
    if (b && b.name === 'crafting_table') log('[crafting table] nearby crafting table unreachable distance', bot.entity.position.distanceTo(near[0]).toFixed(1), 'Place beside me instead')
  }
  if (!has('crafting_table')) {
    if (Math.max(...PLANKS.map(n => count(n))) < 4) { const _ct = await gotoCachedPlace('workstations', ['crafting_table'], { maxDist: 96, label: 'ensureTable cannot craft' }); if (_ct) { const _cb = bot.blockAt(_ct); if (_cb && _cb.name === 'crafting_table' && bot.entity.position.distanceTo(_ct) <= 5) return _cb } log('[crafting table] fewer than 4 planks of same type, cannot craft crafting table', PLANKS.filter(n => count(n)).map(n => n + 'x' + count(n)).join(' ')); return null } // audit-1025 INFO_DECISION_V1 cached table before giving up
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
        log('[place] crafting_table at', target.toString())
        markTablePlaced(target, 'Place beside me') // TABLE_CARRY_V1:不再把 memory.base 改到路邊台子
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
      log('[crafting table] dig alcove in sealed space', target.toString(), at.name)
      if (await digBlock(at, ['stone_pickaxe', 'wooden_pickaxe', 'stone_axe', 'wooden_axe']) && await placeAt(target, 'crafting_table')) {
        log('[place] crafting_table alcove at', target.toString()); markTablePlaced(target, 'alcove placement'); return bot.blockAt(target)
      }
      alcove = true; break
    }
    log('[crafting table] No flat ground beside me; move and retry')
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
  if (bot.armorManager && bot.armorManager.equipAll) { try { await withTimeout(bot.armorManager.equipAll(), 5000, 'armor-manager equip') } catch {} }
  for (const { dest, slot, suffix } of ARMOR_SLOTS) {
    const candidates = inv().filter(i => i.name.endsWith(suffix)).sort((a, b) => armorScore(b) - armorScore(a))
    if (!candidates.length) continue
    const worn = bot.inventory.slots[slot]
    if (worn && armorScore(worn) >= armorScore(candidates[0])) continue
    try { await bot.equip(candidates[0], dest); changed++; log('[equip armor]', dest, candidates[0].name) } catch (e) { log('[armor equipping failed]', dest, e.message) }
    await sleep(80)
  }
  // OFFHAND_V1:副手依情境(戰鬥/夜間盾、挖礦火把、低血食物、圖騰、方塊)
  if (await ensureOffhand('Organize gear', true)) changed++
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

// ===== ORGANIZE_V2 (2026-12-16 使用者:學習整理背包跟物資箱) =====
// 舊版只有快捷欄+同名合併(誤把不可堆疊工具/16堆疊當64)+固定存取清單,
// 且先丟垃圾才存箱(圓石直接丟掉不入箱)、箱內不合併不分類、重複裝備/工作站不存、
// 缺裝備/床/船/工作台不取、箱滿一失敗全停。V2:分類評分+碎片化評分(連續資訊供
// planner 判斷,非許可門檻)+存取規劃純函式(依箱容量/背包空格優先序裁剪)+
// 背包主格與箱內同套合併/分類排序+存箱優先於丟棄+箱內垃圾在箱滿時清出丟棄。
function itemCategory (name) {
  if (!name) return 99
  if (['diamond','emerald','gold_ingot','raw_gold','lapis_lazuli','redstone','ancient_debris','netherite_ingot','ender_pearl','blaze_rod','ghast_tear','name_tag','saddle','enchanted_book','totem_of_undying','elytra','nether_star','dragon_egg','heart_of_the_sea','trident'].includes(name)) return 0 // valuables
  if (/(_sword|_pickaxe|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots)$/.test(name) || ['shield','bow','crossbow','fishing_rod','shears','flint_and_steel','arrow','spectral_arrow','tipped_arrow'].includes(name)) return 1 // gear
  if (COOKED_FOODS.includes(name) || ['apple','carrot','baked_potato','sweet_berries','melon_slice','dried_kelp','golden_carrot','golden_apple','enchanted_golden_apple','honey_bottle','mushroom_stew','beetroot_soup','rabbit_stew','pumpkin_pie','cookie','chorus_fruit','glow_berries'].includes(name)) return 2 // ready food
  if (RAW_FOOD_ITEMS.includes(name) || ['rabbit','cod','salmon','tropical_fish','pufferfish'].includes(name)) return 3 // raw food (cook first)
  if (['coal','charcoal','raw_iron','iron_ingot','raw_copper','copper_ingot','iron_block','copper_block','quartz','amethyst_shard','prismarine_shard','prismarine_crystals','obsidian','crying_obsidian','flint','gunpowder','slime_ball','magma_cream','ender_eye','experience_bottle'].includes(name)) return 4 // ore/fuel/material
  if (LOGS.includes(name) || PLANKS.includes(name) || ['stick','bamboo','sugar_cane'].includes(name) || /(_log|_wood|_planks|_stem|_hyphae)$/.test(name)) return 5 // wood
  if (['torch','soul_torch','lantern','soul_lantern','crafting_table','furnace','blast_furnace','smoker','chest','trapped_chest','barrel','bucket','water_bucket','lava_bucket','milk_bucket','powder_snow_bucket'].includes(name) || /(_bed|_boat|_raft|_door|_trapdoor|_fence|_fence_gate|_sign|_hanging_sign)$/.test(name) || ['ladder','rail','powered_rail','detector_rail','activator_rail','minecart','scaffolding','campfire','soul_campfire','anvil','enchanting_table','brewing_stand','cauldron','composter','lectern','loom','cartography_table','fletching_table','smithing_table','grindstone','stonecutter','beehive','bee_nest','shulker_box'].includes(name) || /_shulker_box$/.test(name)) return 6 // utility/workstation
  if (/_seeds$/.test(name) || ['wheat','beetroot','potato','carrot','pumpkin','melon','cocoa_beans','nether_wart','bone_meal','egg','kelp','seagrass'].includes(name) || /_sapling$/.test(name)) return 7 // farm
  if (['leather','string','bone','feather','wool','ink_sac','glow_ink_sac','rabbit_hide','rabbit_foot','spider_eye','fermented_spider_eye','phantom_membrane','scute','armadillo_scute','honeycomb','wax','turtle_egg','sniffer_egg'].includes(name) || /_wool$/.test(name) || /_dye$/.test(name)) return 8 // mob/craft drops
  if (['rotten_flesh','poisonous_potato'].includes(name)) return 11 // junk (discard, never deposit)
  if (['gravel','diorite','andesite','granite','tuff','calcite','dripstone_block','pointed_dripstone'].includes(name) || /(_flower|_tulip|_orchid|_daisy|_bluet|_allium|_poppy|_dandelion|_cornflower|_lily|_petals|_leaves|_grass|_fern|_bush|_vine|_moss|_roots|_sprouts|_fungus|_mushroom|_coral|_coral_fan|_coral_block)$/.test(name)) return 10 // low-value bulk/decor
  return 9 // building blocks + misc
}
const ORGANIZE_CATEGORY_LABELS = ['valuables','gear','ready-food','raw-food','ore-fuel','wood','utility','farm','mob-drops','blocks','low-value','junk']
function organizeStackSize (name, item) {
  if (item && item.stackSize) return item.stackSize
  if (/(sword|axe|pickaxe|shovel|hoe|helmet|chestplate|leggings|boots|bow|crossbow|shield|bucket|bed|boat|raft|fishing_rod|shears|flint_and_steel|elytra|totem|trident|saddle|minecart|potion|stew|soup|honey_bottle)/.test(name || '')) return 1
  if (['egg','snowball','ender_pearl','sign','hanging_sign','banner','armor_stand','cake','saddle'].some(k => (name || '').includes(k))) return 16
  return 64
}
function organizeItemSignature (it) {
  if (!it) return ''
  let extra = ''
  try { extra = JSON.stringify(it.nbt || it.metadata || '') } catch { extra = '' }
  return it.name + '|' + extra
}
function compareOrganizeItems (a, b) {
  const ca = itemCategory(a.name); const cb = itemCategory(b.name)
  if (ca !== cb) return ca - cb
  if (a.name !== b.name) return a.name < b.name ? -1 : 1
  return (b.count || 0) - (a.count || 0) // fuller stacks first
}
// 碎片化評分:空格壓力+可合併的分散堆疊+分類逆序+重複裝備+垃圾格。
// 分數是連續資訊(整理收益),planner 依分數與當下機會決定,不是整理許可門檻。
function organizeFragmentation (slots) {
  const arr = Array.isArray(slots) ? slots : []
  const main = arr.length >= 45 ? arr.slice(9, 36) : arr
  const carry = arr.length >= 45 ? arr.slice(9, 45) : arr
  const used = carry.filter(Boolean)
  const free = carry.length - used.length
  const groups = {}
  for (const it of used) {
    if (!it || organizeStackSize(it.name, it) <= 1 || it.count >= organizeStackSize(it.name, it)) continue
    const k = organizeItemSignature(it); (groups[k] = groups[k] || []).push(it)
  }
  const dupGroups = Object.values(groups).filter(g => g.length > 1)
  const partialStacks = Object.values(groups).reduce((a, g) => a + g.length, 0)
  let inversions = 0
  const seq = main.filter(Boolean).map(it => itemCategory(it.name))
  for (let i = 0; i < seq.length; i++) for (let j = i + 1; j < seq.length; j++) if (seq[i] > seq[j]) inversions++
  const gearFam = {}
  for (const it of used) {
    const m = it.name.match(/_(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots)$/)
    const fam = m ? m[1] : (['shield','bow','crossbow'].includes(it.name) ? it.name : null)
    if (fam) gearFam[fam] = (gearFam[fam] || 0) + it.count
  }
  const duplicateGear = Object.values(gearFam).reduce((a, n) => a + Math.max(0, n - 1), 0)
  const junkSlots = used.filter(it => itemCategory(it.name) === 11).length
  const score = Math.round(Math.max(0, 10 - free) * 4 + dupGroups.length * 9 + partialStacks * 1.5 +
    Math.min(30, inversions * 0.7) + duplicateGear * 5 + junkSlots * 5)
  const reasons = []
  if (free <= 6) reasons.push('only ' + free + ' free slots')
  if (dupGroups.length) reasons.push(dupGroups.length + ' split stack groups (' + dupGroups.map(g => g[0].name).slice(0, 4).join(',') + ')')
  if (inversions >= 12) reasons.push(inversions + ' category inversions in backpack')
  if (duplicateGear) reasons.push(duplicateGear + ' duplicate gear pieces')
  if (junkSlots) reasons.push(junkSlots + ' junk slots')
  return { score, free, used: used.length, partialStacks, duplicatePartialGroups: dupGroups.length,
    inversions, duplicateGear, junkSlots, reason: reasons.join('; ') || 'backpack already tidy' }
}
// 存取規劃純函式:carry/chest 為 {name:count};依保留水位算存/取,
// 再依箱容量(空格+可合併量)與背包空格(存出後釋放)以優先序裁剪,不整批失敗。
function organizeTransferPlan (carry = {}, chest = {}, opts = {}) {
  const c = n => Math.max(0, carry[n] || 0)
  const k = n => Math.max(0, chest[n] || 0)
  const dep = []; const wd = []
  const addDep = (name, n, pri) => { n = Math.min(Math.floor(n || 0), c(name)); if (n > 0) dep.push({ name, count: n, pri }) }
  const addWd = (name, n, pri) => { n = Math.min(Math.floor(n || 0), k(name)); if (n > 0) wd.push({ name, count: n, pri }) }
  const total = names => names.reduce((a, n) => a + c(n), 0)
  const chestTotal = names => names.reduce((a, n) => a + k(n), 0)
  // 1) 貴重全存(死亡不失),垃圾永不存
  for (const n of ['diamond','emerald','gold_ingot','raw_gold','lapis_lazuli','redstone','ancient_debris','netherite_ingot','ender_pearl','blaze_rod','ghast_tear','name_tag','saddle','enchanted_book','nether_star','dragon_egg','heart_of_the_sea']) addDep(n, c(n), 100)
  // 2) 重複裝備:每家族身上留最佳1件,其餘存箱當備份
  const tiers = ['netherite','diamond','iron','chainmail','golden','stone','leather','wooden']
  const gearRank = n => { const i = tiers.findIndex(t => n.startsWith(t + '_')); return i === -1 ? 99 : i }
  for (const fam of ['sword','pickaxe','axe','shovel','hoe','helmet','chestplate','leggings','boots']) {
    const names = Object.keys(carry).filter(n => n.endsWith('_' + fam) && c(n) > 0).sort((a, b) => gearRank(a) - gearRank(b))
    let keepLeft = 1
    for (const n of names) { const keep = Math.min(keepLeft, c(n)); keepLeft -= keep; addDep(n, c(n) - keep, 90) }
    if (!names.length) { // 缺裝備從箱取最佳
      const cn = Object.keys(chest).filter(n => n.endsWith('_' + fam) && k(n) > 0).sort((a, b) => gearRank(a) - gearRank(b))[0]
      if (cn) addWd(cn, 1, 95)
    }
  }
  for (const n of ['shield','bow','crossbow','fishing_rod','shears','flint_and_steel','totem_of_undying','elytra','trident']) {
    addDep(n, c(n) - 1, 90); if (!c(n)) addWd(n, 1, 95)
  }
  addDep('arrow', c('arrow') - 32, 60); if (c('bow') + k('bow') > 0 && c('arrow') < 16) addWd('arrow', 16 - c('arrow'), 70)
  // 3) 食物調節:熟食身上留目標量超額存箱;生食留少量待煮,超額存箱不腐壞遺失;缺熟食先取熟食再取生食
  let cookedExcess = Math.max(0, total(COOKED_FOODS) - FOOD_TARGET.carry)
  for (const n of COOKED_FOODS) { const m = Math.min(cookedExcess, c(n)); addDep(n, m, 85); cookedExcess -= m }
  let rawExcess = Math.max(0, total(RAW_FOOD_ITEMS) - 4)
  for (const n of RAW_FOOD_ITEMS) { const m = Math.min(rawExcess, c(n)); addDep(n, m, 55); rawExcess -= m }
  let cookedNeed = Math.max(0, FOOD_TARGET.carry - total(COOKED_FOODS))
  for (const n of COOKED_FOODS) { const m = Math.min(cookedNeed, k(n)); addWd(n, m, 98); cookedNeed -= m }
  if (cookedNeed > 0) for (const n of RAW_FOOD_ITEMS) { const m = Math.min(cookedNeed, k(n)); addWd(n, m, 80); cookedNeed -= m; if (!cookedNeed) break }
  // 4) 工作站/交通/保命件:身上留1,缺了從箱取
  for (const n of ['crafting_table','furnace','blast_furnace','smoker','chest','barrel','bucket','water_bucket','lava_bucket','anvil','enchanting_table','brewing_stand']) {
    addDep(n, c(n) - 1, 75); if (!c(n) && ['crafting_table','furnace','bucket','water_bucket'].includes(n)) addWd(n, 1, 72)
  }
  for (const suffix of ['_bed','_boat','_raft']) {
    const names = Object.keys(carry).filter(n => n.endsWith(suffix) && c(n) > 0)
    let keepLeft = 1
    for (const n of names) { const keep = Math.min(keepLeft, c(n)); keepLeft -= keep; addDep(n, c(n) - keep, 75) }
    if (!names.length) { const cn = Object.keys(chest).find(n => n.endsWith(suffix) && k(n) > 0); if (cn) addWd(cn, 1, 72) }
  }
  // 5) 材料保留水位(身上夠用即可,超額存箱;缺料從箱補,不重採)
  const keepMap = { raw_iron: 6, iron_ingot: 6, raw_copper: 16, copper_ingot: 16, coal: 16, charcoal: 16,
    torch: 16, stick: 16, cobblestone: 32, cobbled_deepslate: 32, dirt: 16, sand: 16, red_sand: 16,
    stone: 16, deepslate: 16, netherrack: 16, end_stone: 16, obsidian: 4, flint: 8, gravel: 0,
    granite: 0, andesite: 0, diorite: 0, tuff: 0, wheat: 8, egg: 8, sugar_cane: 8, bamboo: 16,
    leather: 16, string: 16, bone: 16, feather: 16, gunpowder: 16, slime_ball: 16, quartz: 16,
    wheat_seeds: 16, beetroot_seeds: 8, melon_seeds: 8, pumpkin_seeds: 8, carrot: 8, potato: 8, beetroot: 8,
    bone_meal: 16, honeycomb: 8, ink_sac: 8, glow_ink_sac: 8, prismarine_shard: 16, amethyst_shard: 16 }
  for (const [n, keep] of Object.entries(keepMap)) addDep(n, c(n) - keep, n === 'iron_ingot' || n === 'raw_iron' ? 82 : 50)
  // 木材總量調節(從數量最多的種類存出)
  let logExcess = Math.max(0, total(LOGS) - 12)
  for (const n of [...LOGS].sort((a, b) => c(b) - c(a))) { const m = Math.min(logExcess, c(n)); addDep(n, m, 52); logExcess -= m }
  let plankExcess = Math.max(0, total(PLANKS) - 24)
  for (const n of [...PLANKS].sort((a, b) => c(b) - c(a))) { const m = Math.min(plankExcess, c(n)); addDep(n, m, 52); plankExcess -= m }
  let woolExcess = Math.max(0, Object.keys(carry).filter(n => n.endsWith('_wool')).reduce((a, n) => a + c(n), 0) - 6)
  for (const n of Object.keys(carry).filter(n => n.endsWith('_wool')).sort((a, b) => c(b) - c(a))) { const m = Math.min(woolExcess, c(n)); addDep(n, m, 48); woolExcess -= m }
  for (const n of Object.keys(carry).filter(n => n.endsWith('_sapling'))) addDep(n, c(n) - 4, 40)
  for (const [suffix, keep] of [['_door',1],['_fence',8],['_fence_gate',2],['_trapdoor',2],['_sign',4],['_hanging_sign',2],['_dye',8]]) {
    let excess = Math.max(0, Object.keys(carry).filter(n => n.endsWith(suffix)).reduce((a, n) => a + c(n), 0) - keep)
    for (const n of Object.keys(carry).filter(n => n.endsWith(suffix)).sort((a, b) => c(b) - c(a))) { const m = Math.min(excess, c(n)); addDep(n, m, 42); excess -= m }
  }
  addDep('ladder', c('ladder') - 8, 42); addDep('rail', c('rail') - 16, 42)
  // 裝飾/低價值:存箱不丟(花/葉/珊瑚等),釋放背包格
  for (const n of Object.keys(carry)) if (itemCategory(n) === 10 && !(n in keepMap)) addDep(n, c(n), 30)
  // 取回補給水位
  if (c('torch') < 16) addWd('torch', 16 - c('torch'), 78)
  if (c('cobblestone') + c('dirt') < 32) { let need = 32 - c('cobblestone') - c('dirt'); for (const n of ['cobblestone','dirt','cobbled_deepslate']) { const m = Math.min(need, k(n)); addWd(n, m, 65); need -= m; if (!need) break } }
  if (c('stick') < 8) addWd('stick', 8 - c('stick'), 62)
  if (total(LOGS) + total(PLANKS) / 4 < 8) { const n = LOGS.find(x => k(x) > 0); if (n) addWd(n, Math.min(8, k(n)), 62) }
  if (c('coal') + c('charcoal') < 8) { let need = 8 - c('coal') - c('charcoal'); for (const n of ['coal','charcoal']) { const m = Math.min(need, k(n)); addWd(n, m, 68); need -= m; if (!need) break } }
  if (c('iron_ingot') < 6 && (!Object.keys(carry).some(n => n.endsWith('_pickaxe')) || !c('shield'))) addWd('iron_ingot', 6 - c('iron_ingot'), 76)
  for (const [n, keep] of [['wheat_seeds',16],['carrot',8],['potato',8],['beetroot_seeds',8],['bone',8],['string',8],['leather',8],['flint',8]]) if (c(n) < keep) addWd(n, keep - c(n), 45)
  const woolCarry = Object.keys(carry).filter(n => n.endsWith('_wool')).reduce((a, n) => a + c(n), 0)
  const hasBed = Object.keys(carry).some(n => n.endsWith('_bed') && c(n) > 0)
  if (!hasBed && woolCarry < 3) { let need = 3 - woolCarry; for (const n of Object.keys(chest).filter(x => x.endsWith('_wool'))) { const m = Math.min(need, k(n)); addWd(n, m, 58); need -= m; if (!need) break } }
  // 箱內垃圾清理:箱快滿才清出(取出後丟棄),不為了垃圾專程開箱搬運
  const cleanup = []
  if ((opts.chestFreeSlots == null ? 27 : opts.chestFreeSlots) <= 3 && !opts.enclosed && (opts.freeSlots == null ? 9 : opts.freeSlots) >= 2) {
    for (const n of ['rotten_flesh','poisonous_potato']) if (k(n) > 0) cleanup.push([n, k(n)])
  }
  // 去重合併同名(取較高優先),再依容量裁剪
  const dedupe = list => { const m = new Map(); for (const e of list) { const old = m.get(e.name); if (old) { old.count += e.count; old.pri = Math.max(old.pri, e.pri) } else m.set(e.name, { ...e }) } return [...m.values()].sort((a, b) => b.pri - a.pri || a.name.localeCompare(b.name)) }
  let deposit = dedupe(dep); let withdraw = dedupe(wd)
  // 存入容量:箱空格 + 同名未滿堆疊可吸收量
  let chestFree = opts.chestFreeSlots == null ? 27 : Math.max(0, opts.chestFreeSlots)
  const depositSkipped = []
  deposit = deposit.filter(e => {
    const ss = organizeStackSize(e.name)
    const mergeRoom = k(e.name) % ss === 0 ? 0 : ss - (k(e.name) % ss)
    const slotsNeeded = Math.ceil(Math.max(0, e.count - mergeRoom) / ss)
    if (slotsNeeded <= chestFree) { chestFree -= slotsNeeded; e.slots = slotsNeeded; return true }
    if (chestFree > 0 || mergeRoom > 0) { // 部分存入塞滿,不整批放棄
      const can = mergeRoom + chestFree * ss
      if (can > 0 && can < e.count) { depositSkipped.push([e.name, e.count - can]); e.count = can; e.slots = chestFree; chestFree = 0; return true }
    }
    depositSkipped.push([e.name, e.count]); return false
  })
  // 取回容量:背包空格 + 存出釋放的格(整堆存出才釋放,估算)
  let invFree = (opts.freeSlots == null ? 36 : Math.max(0, opts.freeSlots)) +
    deposit.reduce((a, e) => a + (e.count >= c(e.name) ? Math.ceil(c(e.name) / organizeStackSize(e.name)) : 0), 0)
  const withdrawSkipped = []
  withdraw = withdraw.filter(e => {
    const ss = organizeStackSize(e.name)
    const mergeRoom = c(e.name) % ss === 0 ? 0 : ss - (c(e.name) % ss)
    const slotsNeeded = Math.ceil(Math.max(0, e.count - mergeRoom) / ss)
    if (slotsNeeded <= invFree) { invFree -= slotsNeeded; e.slots = slotsNeeded; return true }
    if (invFree > 0 || mergeRoom > 0) {
      const can = mergeRoom + invFree * ss
      if (can > 0 && can < e.count) { withdrawSkipped.push([e.name, e.count - can]); e.count = can; e.slots = invFree; invFree = 0; return true }
    }
    withdrawSkipped.push([e.name, e.count]); return false
  })
  return { deposit: deposit.map(e => [e.name, e.count]), withdraw: withdraw.map(e => [e.name, e.count]),
    cleanupWithdraw: cleanup, depositSkipped, withdrawSkipped,
    chestFreeLeft: chestFree, invFreeLeft: invFree }
}
// 通用合併:只合併可堆疊且同簽名(NBT/附魔不同不混),合入最大堆疊釋放格子;無進展即停不空轉
async function mergeStacksGeneric (getSlot, indices, label) {
  let moves = 0; let freed = 0
  try {
    for (let pass = 0; pass < 2; pass++) {
      const groups = {}
      for (const idx of indices) {
        const it = getSlot(idx)
        if (!it || organizeStackSize(it.name, it) <= 1 || it.count >= organizeStackSize(it.name, it)) continue
        const key = organizeItemSignature(it); (groups[key] = groups[key] || []).push(idx)
      }
      let passMoves = 0
      for (const idxs of Object.values(groups)) {
        if (idxs.length < 2) continue
        idxs.sort((a, b) => (getSlot(b)?.count || 0) - (getSlot(a)?.count || 0))
        const dst = idxs[0]
        for (let t = 1; t < idxs.length; t++) {
          const srcIt = getSlot(idxs[t]); const dstIt = getSlot(dst)
          if (!srcIt || !dstIt || organizeItemSignature(srcIt) !== organizeItemSignature(dstIt)) continue
          if (dstIt.count >= organizeStackSize(dstIt.name, dstIt)) break
          const beforeSrc = srcIt.count; const beforeDst = dstIt.count
          await bot.moveSlotItem(idxs[t], dst); moves++; passMoves++; await sleep(60)
          const afterSrc = getSlot(idxs[t]); const afterDst = getSlot(dst)
          if (!afterSrc) freed++
          if (afterSrc && afterSrc.count >= beforeSrc && afterDst && afterDst.count <= beforeDst) break // 無進展不重試同組
        }
      }
      if (!passMoves) break
    }
  } catch (e) { log('[merge stacks failed]', label, e.message) }
  return { moves, freed }
}
// 通用分類排序:選擇排序把非空格依類別/名稱/堆疊量排到前面;移動次數有上限,失敗即停
async function sortSlotsGeneric (getSlot, indices, label, maxMoves = 40) {
  let moves = 0
  try {
    const filled = indices.filter(i => getSlot(i)).length
    for (let pos = 0; pos < filled && moves < maxMoves; pos++) {
      const dest = indices[pos]
      let best = -1
      for (let t = pos; t < indices.length; t++) {
        const it = getSlot(indices[t]); if (!it) continue
        if (best === -1 || compareOrganizeItems(it, getSlot(indices[best])) < 0) best = t
      }
      if (best === -1 || best === pos) continue
      const want = getSlot(indices[best]).name
      await bot.moveSlotItem(indices[best], dest); moves++; await sleep(60)
      const now = getSlot(dest)
      if (!now || now.name !== want) { log('[sort slots] move did not land as expected, stop sorting', label, want, '->', now ? now.name : 'empty'); break }
    }
  } catch (e) { log('[sort slots failed]', label, e.message) }
  return moves
}
let lastChestTidy = null
async function tidyChestContainer (chest, label = 'chest') {
  const end = chest && chest.inventoryStart ? chest.inventoryStart : 27
  const indices = Array.from({ length: end }, (_, i) => i)
  const getSlot = i => chest.slots[i]
  const before = organizeFragmentation(indices.map(i => getSlot(i)))
  const merged = await mergeStacksGeneric(getSlot, indices, label)
  const sorted = await sortSlotsGeneric(getSlot, indices, label, 40)
  const after = organizeFragmentation(indices.map(i => getSlot(i)))
  lastChestTidy = { label, beforeScore: before.score, afterScore: after.score, merged: merged.moves, freed: merged.freed, sorted, free: after.free, at: Date.now() }
  log('[chest tidy] ORGANIZE_V2', label, 'fragmentation', before.score, '->', after.score, 'merged', merged.moves, 'freed slots', merged.freed, 'sort moves', sorted, 'free slots', after.free, before.reason)
  return lastChestTidy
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
  } catch (e) { log('[hotbar organizing failed]', e.message) }
}
async function mergeStacks () {
  const r = await mergeStacksGeneric(i => bot.inventory.slots[i],
    Array.from({ length: 36 }, (_, t) => 9 + t), 'backpack')
  return r.moves
}
async function sortBackpack () {
  return sortSlotsGeneric(i => bot.inventory.slots[i],
    Array.from({ length: 27 }, (_, t) => 9 + t), 'backpack', 36)
}

// ===== DISCARD_ROADSIDE_V1 (2026-12-16 使用者:一般整理背包會把確定不要的東西丟在路邊不會撿回來的地方) =====
// 舊版朝前上方丟,落點在行進路徑上,走過去自動撿回/collectDrops 又撿回,整理等於沒丟。
// 新版:先存箱(確定不要=存箱後仍超額的垃圾/低價值),再走到側邊/後方路邊點朝外丟,
// 登記禁撿區(memory.discardZones,掉落物 5 分鐘消失+緩衝),collectDrops/順路採集都跳過,
// 丟完走回原點離開落點,不跨過垃圾堆。無安全路邊/敵近/低血/封閉時延後丟,不丟腳邊。
const DISCARD_ZONE_TTL_MS = 6 * 60 * 1000
function pruneDiscardZones (zones, now) {
  return (Array.isArray(zones) ? zones : []).filter(z => z && now - (z.at || 0) < DISCARD_ZONE_TTL_MS)
}
function droppedItemName (e) {
  try { const it = e && e.getDroppedItem && e.getDroppedItem(); if (it && it.name) return it.name } catch {}
  try { const m = (e && e.metadata || []).find(x => x && typeof x === 'object' && x.itemId != null); if (m && bot.registry && bot.registry.items[m.itemId]) return bot.registry.items[m.itemId].name } catch {}
  return null
}
function isDiscardedDropAt (pos, name, zones, now) {
  if (!pos) return false
  for (const z of pruneDiscardZones(zones, now)) {
    const d = Math.hypot(pos.x - z.x, pos.y - z.y, pos.z - z.z)
    if (name) { if (d < 4 && z.items && z.items[name]) return true }
    else if (d < 2.5) return true // 名稱未知時只擋垃圾堆正上方,避免誤擋附近死亡掉落
  }
  return false
}
function isDiscardedDrop (e) {
  if (!e || !e.position) return false
  return isDiscardedDropAt(e.position, droppedItemName(e), memory.discardZones, Date.now())
}
function recordDiscardZone (pos, items) {
  const now = Date.now()
  memory.discardZones = pruneDiscardZones(memory.discardZones, now)
  const near = memory.discardZones.find(z => Math.hypot(pos.x - z.x, pos.z - z.z) < 4)
  if (near) { near.x = pos.x; near.y = pos.y; near.z = pos.z; near.at = now; for (const [n, c] of Object.entries(items)) near.items[n] = (near.items[n] || 0) + c }
  else memory.discardZones.push({ x: pos.x, y: pos.y, z: pos.z, items: { ...items }, at: now })
  memory.discardZones = memory.discardZones.slice(-12)
  saveMemory()
}
// 路邊評分(純函式):側邊/後方優先(不在行進路徑上),距離適中,遠離基地/箱子/床錨點
function discardOffsetScore (dx, dz, yaw, anchorDist) {
  const dist = Math.hypot(dx, dz); if (!dist) return -999
  const fx = -Math.sin(yaw); const fz = -Math.cos(yaw) // mineflayer yaw 前向
  const dot = (dx * fx + dz * fz) / dist // 1=正前方(路徑上) 0=側邊 -1=後方
  let score = 10 - Math.abs(dist - 6) * 1.2
  score += dot <= 0.2 ? (0.2 - dot) * 6 : -(dot - 0.2) * 14 // 前方重罰:丟了會走過去撿回
  if (anchorDist != null) score += anchorDist < 6 ? -30 : Math.min(6, anchorDist - 6)
  return score
}
function findRoadsideDiscardSite () {
  const p = bot.entity.position; const yaw = bot.entity.yaw || 0
  const anchors = [memory.chest, memory.bed, memory.base, memory.shelter].filter(Boolean)
  let best = null
  for (let ring = 5; ring <= 8; ring++) {
    for (let i = 0; i < 16; i++) {
      const ang = i * Math.PI / 8
      const dx = Math.round(Math.cos(ang) * ring); const dz = Math.round(Math.sin(ang) * ring)
      if (!dx && !dz) continue
      for (let dy = 2; dy >= -3; dy--) {
        const t = new Vec3(Math.floor(p.x) + dx, Math.floor(p.y) + dy, Math.floor(p.z) + dz)
        const ground = bot.blockAt(t.offset(0, -1, 0)); const feet = bot.blockAt(t); const head = bot.blockAt(t.offset(0, 1, 0))
        if (!ground || ground.boundingBox !== 'block' || ['water','lava','magma_block','cactus','fire'].includes(ground.name)) continue
        if (!feet || !head || feet.boundingBox === 'block' || head.boundingBox === 'block') continue
        if (['water','lava'].includes(feet.name)) continue
        const anchorDist = anchors.length ? Math.min(...anchors.map(a => Math.hypot(t.x - a.x, t.z - a.z))) : null
        const score = discardOffsetScore(dx, dz, yaw, anchorDist) - Math.abs(dy) * 0.8
        if (!best || score > best.score) best = { pos: t, dx, dz, score }
        break // 此方向取最高可站面
      }
    }
  }
  return best && best.score > 0 ? best : null
}

// 垃圾與過量物資：只在空間不足時丟，貴重/工具/食物永遠不丟（Mindcraft discard 改寫）
const JUNK_KEEP_MAX = { rotten_flesh: 0, poisonous_potato: 0, gravel: 0, dirt: 16, cobblestone: 32, cobbled_deepslate: 32, diorite: 0, andesite: 0, granite: 0, tuff: 0, flint: 8, egg: 8 } // ORGANIZE_V2:與存箱保留水位一致,存箱後仍超額才丟
async function discardJunk (opts = {}) {
  // ORGANIZE_V2:存箱優先於丟棄——附近有箱先存,存不下/沒箱才丟超額;organize/箱清理已存過傳 skipChest
  if (!opts.skipChest && !__chestBusy && typeof chestDepositWithdraw === 'function' &&
      (nearBase() || (memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) < 24))) {
    try { await chestDepositWithdraw() } catch {}
  }
  if (typeof isEnclosedNow === 'function' && isEnclosedNow()) { log('[drop junk] do not drop in sealed space, would pick it right back up', posStr()); return 0 } // 審計0455:天亮地下organize丟cobble42,30秒內撿回106,0425丟遠在洞內無效
  const __bulk = new Set(['cobblestone','cobbled_deepslate','dirt','gravel','diorite','andesite','granite','tuff'])
  const __underground = bot.entity.position.y < 62 || (typeof isEnclosedNow === 'function' && isEnclosedNow())
  const plan = [] // DISCARD_ROADSIDE_V1:先算確定不要的超額,無超額不移動
  for (const [name, keep] of Object.entries(JUNK_KEEP_MAX)) {
    if (__bulk.has(name) && __underground && freeSlots() > 2) { if (count(name) > keep) log('[drop junk] ORGANIZE_V2 keep bulk underground for chest storage', name, count(name), 'free', freeSlots()); continue }
    const keepEff = (name === 'rotten_flesh' && (countAny(FOODS) < 8 || bot.health < 16)) ? 8 : keep
    const excess = count(name) - keepEff
    if (excess > 0) plan.push({ name, excess, keepEff })
  }
  if (!plan.length) return 0
  // 安全門:敵近/低血/水中不為丟垃圾移動或停留,延後到安全時(不丟腳邊)
  const __hostile = typeof nearestHostile === 'function' ? nearestHostile(12) : null
  if (__hostile || bot.health < 8 || (typeof physicallyInWater === 'function' && physicallyInWater())) {
    log('[drop junk] DISCARD_ROADSIDE_V1 defer discard, unsafe', __hostile ? __hostile.name : '', 'hp', bot.health, plan.map(x => x.name + 'x' + x.excess).join(',')); return 0
  }
  const origin = bot.entity.position.clone()
  const site = findRoadsideDiscardSite()
  if (!site) { log('[drop junk] DISCARD_ROADSIDE_V1 no roadside site, defer instead of dropping at feet', posStr(), plan.map(x => x.name + 'x' + x.excess).join(',')); return 0 }
  // 走到路邊點邊緣(距落點約2格),朝外丟,落點不在回程路徑上
  const len = Math.hypot(site.dx, site.dz) || 1
  const outX = site.dx / len; const outZ = site.dz / len
  const stand = new Vec3(site.pos.x - outX * 2, site.pos.y, site.pos.z - outZ * 2)
  try { await goto(new goals.GoalNear(stand.x, stand.y, stand.z, 1), 12000, 'roadside discard') } catch (e) { log('[drop junk] DISCARD_ROADSIDE_V1 goto site failed, toss toward site from here', e.message) }
  const landing = { x: site.pos.x + outX * 1.5, y: site.pos.y, z: site.pos.z + outZ * 1.5 }
  const droppedItems = {}
  let tossed = 0
  for (const { name, excess, keepEff } of plan) {
    let remain = excess
    while (remain > 0) { const it = item(name); if (!it) break
      try { const bpD = bot.entity.position; await bot.lookAt(new Vec3(bpD.x + outX * 8, bpD.y + 2.2, bpD.z + outZ * 8)); const n = Math.min(remain, it.count); await bot.toss(it.type, null, n); tossed += n; remain -= n; droppedItems[name] = (droppedItems[name] || 0) + n; log('[drop junk] DISCARD_ROADSIDE_V1 roadside', name, 'x' + n, 'Keep', keepEff, 'landing', Math.round(landing.x), Math.round(landing.y), Math.round(landing.z)) } catch (e) { log('[drop failed]', name, e.message); break }
      await sleep(80) }
    await sleep(100)
  }
  if (tossed > 0) recordDiscardZone(landing, droppedItems) // 禁撿區:collectDrops/順路採集跳過,直到消失
  // 立刻離開落點走回原點,不跨過垃圾堆自動撿回
  try { await goto(new goals.GoalNear(origin.x, origin.y, origin.z, 1), 12000, 'leave discard site') } catch (e) { log('[drop junk] DISCARD_ROADSIDE_V1 leave site goto failed', e.message) }
  log('[drop junk] DISCARD_ROADSIDE_V1 done tossed', tossed, 'zone registered, will not pick back; back at', posStr())
  return tossed
}
function nearBase () {
  const p = bot.entity.position
  const anchor = memory.bed || memory.base
  return anchor ? p.distanceTo(new Vec3(anchor.x, anchor.y, anchor.z)) < 20 : false
}
async function placeCarriedChest (reason) { // ORGANIZE_V2:身上帶箱且超額/空格少,就地放箱存,不走遠箱不丟物資
  if (!has('chest')) return null
  const p = bot.entity.position.floored()
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[2,0],[0,2],[-2,0],[0,-2]]) {
    const t = p.offset(dx, 0, dz)
    if (await placeAt(t, 'chest')) {
      memory.chest = { x: t.x, y: t.y, z: t.z }; saveMemory()
      try { recordChestSeen(t) } catch {}
      log('[base chest] ORGANIZE_V2 place carried chest nearby', memory.chest, reason || '')
      return bot.blockAt(t)
    }
  }
  return null
}
function canCraftLocalChest () { return has('chest') || Math.max(...PLANKS.map(n => count(n))) >= 8 || countAny(LOGS) >= 2 } // ORGANIZE_NIGHT_CHEST_V1b:沒帶箱但有木料也能就地合箱
async function craftLocalChest () {
  if (!has('chest')) { try { await ensureBasics() } catch {} }
  if (!has('chest')) { try { const tb = await ensureTable(); if (tb) await craft('chest', 1, tb) } catch {} }
  return has('chest')
}
async function findBaseChest () {
  // HOME_FOOD_RETURN_V1: starving with cooked food in a known chest -> go
  // home and get it, even if it is the memory.chest and >64 blocks away.
  try {
    const _hf = knownCookedChestNow()
    if (_hf && _hf.action === 'return') {
      const pos = new Vec3(_hf.x, _hf.y, _hf.z)
      log('[home food return] HOME_FOOD_RETURN_V1 hunger=', bot.food, 'carryCooked=0 chestCooked=', _hf.cooked, 'chest=', _hf.x + ',' + _hf.y + ',' + _hf.z, 'dist=', _hf.dist, 'returnScore=', _hf.returnScore, 'stayScore=', _hf.stayScore, posStr())
      setGoal('Return home to chest for cooked food')
      globalThis.__homeFoodReturn = true
      try {
        if (!inv().some(i => i.name.endsWith('_pickaxe')) && countAny(['cobblestone', 'cobbled_deepslate']) >= 3 && (has('crafting_table') || Math.max(...PLANKS.map(n => count(n))) >= 4)) { log('[home food return] no pickaxe, craft basics before digging out'); try { await ensureBasics() } catch {} }
        if (bot.entity.position.distanceTo(pos) > 4 && (isEnclosedNow() || (hasRoofAbove() && bot.entity.position.y <= 68))) { const _surf = await ensureSurfaceAccess('home food return'); log('[home food return] surface escape', _surf, posStr()) }
        if (bot.entity.position.distanceTo(pos) > 4) await gotoNear(pos, 2, Math.min(240000, Math.max(60000, _hf.dist * 900)))
      } finally { globalThis.__homeFoodReturn = false }
      const b = bot.blockAt(pos)
      if (b && ['chest', 'trapped_chest', 'barrel'].includes(b.name) && bot.entity.position.distanceTo(pos) <= 5) { memory.chest = { x: _hf.x, y: _hf.y, z: _hf.z }; saveMemory(); log('[home food return] arrived at food chest', posStr()); return b }
      log('[home food return] not at food chest yet, dist=', Math.round(bot.entity.position.distanceTo(pos)), posStr())
      return null
    }
  } catch (e) { globalThis.__homeFoodReturn = false; log('[home food return] failed', e.message) }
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
          log('[chest retrieval decision] choose chest by contents', bestKey, 'Distance', dec.best.dist, 'hit', dec.best.hits.join(','), 'Score', dec.best.score, 'Candidate', dec.scored.slice(0, 3).map(c => '(' + c.x + ',' + c.y + ',' + c.z + ' distance' + c.dist + ' points' + c.score + ' ' + (c.hits.join('/') || (c.contents ? 'No needed items' : 'Contents unknown')) + ')').join(' '))
          const pos = new Vec3(dec.best.x, dec.best.y, dec.best.z)
          if (bot.entity.position.distanceTo(pos) > 4) await gotoNear(pos, 2, 90000)
          const b = bot.blockAt(pos)
          if (b && ['chest', 'trapped_chest', 'barrel'].includes(b.name)) { memory.chest = { x: dec.best.x, y: dec.best.y, z: dec.best.z }; saveMemory(); return b }
          log('[chest retrieval decision] chest missing/not loaded on arrival', bestKey)
        } else log('[chest retrieval decision] Known needed item is at', bestKey, dec.best.hits.join(','), 'but night shelter tradeoff: do not travel far, retrieve at dawn')
      }
    }
  } catch (e) { log('[chest retrieval decision] evaluation failed', e.message) }
  // 只認基地箱子（memory.chest 或基地附近的箱子），不把礦坑/地牢箱子當倉庫
  if (memory.chest) {
    const pos = new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)
    if (bot.entity.position.distanceTo(pos) < 24) { // 生存硬化:回床後箱子約6-10格也要能取備份
      if (bot.entity.position.distanceTo(pos) > 6 && nightRisk().mustShelter && canCraftLocalChest() && (freeSlots() <= 8 || storageExcess() >= 32)) { // ORGANIZE_NIGHT_CHEST_V1b:實證沒帶箱、舊箱19格、organize Chest access false,圓石/粗銅只增不減
        if (await craftLocalChest()) { const placed = await placeCarriedChest('night shelter local chest (crafted), old chest ' + Math.round(bot.entity.position.distanceTo(pos)) + ' blocks away, excess ' + storageExcess()); if (placed) return placed }
      }
      const b = bot.blockAt(pos)
      if (b && (b.name === 'chest' || b.name === 'trapped_chest')) return b
    }
    if (bot.entity.position.distanceTo(pos) < 64) { // audit-1425:舊版中距直接null,存箱0秒必失敗;白天走過去存,黃昏/夜晚不冒險
      const _r = nightRisk()
      // ORGANIZE_NIGHT_CHEST_V1:10:58彈幕實證帶chest、圓石328/粗銅100、舊箱45格,
      // mustShelter先return null使就地放箱永遠輪不到,整理只能丟了撿回。帶箱且超額/空格少
      // 先在庇護所就地放箱存(不外出),舊箱內容仍在places清單不遺失;放不了才依夜間權衡延後。
      if (canCraftLocalChest() && (freeSlots() <= 8 || storageExcess() >= 32)) {
        if (await craftLocalChest()) { const placed = await placeCarriedChest('old chest ' + Math.round(bot.entity.position.distanceTo(pos)) + ' blocks away, excess ' + storageExcess() + ', free ' + freeSlots() + (_r.mustShelter ? ', night shelter local chest' : ''))
        if (placed) return placed }
      }
      if (_r.mustShelter) { log('[base chest] medium-distance old chest', Math.round(bot.entity.position.distanceTo(pos)), ' blocks; night tradeoff chooses shelter, do not go', _r.level, 'Seconds to mob spawning', _r.secondsToSpawn, _r.nightTradeoff.reason); return null } // NIGHT_TRADEOFF_V1
      log('[base chest] medium-distance old chest', Math.round(bot.entity.position.distanceTo(pos)), ' blocks; walk over to store supplies')
      await gotoNear(pos, 2, 60000)
      const b2 = bot.blockAt(pos)
      if (b2 && (b2.name === 'chest' || b2.name === 'trapped_chest')) return b2
      log('[base chest] chest missing/not loaded on arrival', pos.toString()); return null
    }
    if (Date.now() - (globalThis.__farChestLogAt || 0) > 60000) { globalThis.__farChestLogAt = Date.now(); log('[base chest] Old chest too far', Math.round(bot.entity.position.distanceTo(pos)), 'blocks, place new chest at current shelter/base to store supplies') } // IRON_STORAGE_V1+audit0455節流60s
  }
  // 現址附近已有箱子直接認領(庇護所/起始屋)
  const nearChest = findBlocks(['chest', 'trapped_chest'], 12, 4)
  if (nearChest.length) { memory.chest = { x: nearChest[0].x, y: nearChest[0].y, z: nearChest[0].z }; saveMemory(); log('[base chest] Claim nearby chest', memory.chest); return bot.blockAt(nearChest[0]) }
  if (!has('chest') && countAny(PLANKS) >= 8) { try { const tb = await ensureTable(); if (tb) await craft('chest', 1, tb) } catch {} if (!has('chest')) { try { await ensureBasics() } catch {} } } // 木板夠先合箱子(不需石鎬)
  if (!has('chest') && countAny(LOGS) >= 2) { try { await ensureBasics() } catch {} }
  const pts = findBlocks(['chest', 'trapped_chest'], 16, 4)
  if (pts.length) {
    memory.chest = { x: pts[0].x, y: pts[0].y, z: pts[0].z }; saveMemory()
    log('[base chest] recording location', pts[0].toString())
    return bot.blockAt(pts[0])
  }
  // 基地附近沒箱子但背包有箱子：放一個當倉庫
  if (has('chest')) {
    const p = bot.entity.position.floored()
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (await placeAt(p.offset(dx, 0, dz), 'chest')) {
        memory.chest = { x: p.x + dx, y: p.y, z: p.z + dz }; saveMemory()
        log('[base chest] placing new chest', memory.chest)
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
  log('[respawn chest]', info.reason, 'anchor=', JSON.stringify(info.anchor), 'Distance=', info.anchorDist, 'Score=', info.score)
  if (!info.anchor) { log('[respawn chest] anchor not learned, stash in base chest first and wait to learn on next respawn'); return chestDepositWithdraw() }
  const anchor = new Vec3(info.anchor.x, info.anchor.y, info.anchor.z)
  if (bot.entity.position.distanceTo(anchor) > 6) await gotoNear(anchor, 3, 90000)
  // 錨點附近已有箱子就認領(掃描半徑16),不重複放
  let chestPos = null
  const near = findBlocks(['chest', 'trapped_chest'], 16, 8).filter(p => p.distanceTo(anchor) <= 16)
  if (near.length) chestPos = near.sort((a, b) => a.distanceTo(anchor) - b.distanceTo(anchor))[0]
  if (!chestPos) {
    if (!has('chest') && countAny(PLANKS) >= 8) { try { const tb = await ensureTable(); if (tb) await craft('chest', 1, tb) } catch {} }
    if (!has('chest') && countAny(LOGS) >= 2) { try { await ensureBasics() } catch {} }
    if (!has('chest')) { log('[respawn chest] no chest and insufficient wood, chop trees for materials first'); await gatherLogs(4); try { await ensureBasics() } catch {} }
    if (has('chest')) {
      const p = bot.entity.position.floored()
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2], [-2, 0], [0, -2]]) {
        const t = p.offset(dx, 0, dz)
        if (t.distanceTo(anchor) > 16) continue
        if (await placeAt(t, 'chest')) { chestPos = t; log('[respawn chest] Place supply chest', JSON.stringify({ x: t.x, y: t.y, z: t.z }), 'Distance to anchor', Math.round(t.distanceTo(anchor))); break }
      }
    }
  }
  if (!chestPos) { log('[respawn chest] Placing chest failed, deposit in base chest instead'); return chestDepositWithdraw() }
  recordRespawnChest(chestPos)
  memory.chest = { x: chestPos.x, y: chestPos.y, z: chestPos.z }; saveMemory()
  const ok = await chestDepositWithdraw() // 存多餘/備份,空背包時取回工具食物火把方塊
  recordRespawnChest(chestPos, memory.chestContents || null)
  log('[respawn chest] complete', JSON.stringify(memory.respawnChest), 'content=', JSON.stringify(memory.respawnChestContents || {}), 'Inventory=', invStr())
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
      if (!prev || Math.hypot(prev.x - pos.x, prev.z - pos.z) > 4) log('[respawn-point learning] True respawn coordinates', JSON.stringify(pos), 'old record', JSON.stringify(prev || null))
    } catch {}
  }, ms)
}
let __chestBusy = false
// AUDIT0225:同一箱開箱timeout後無冷卻,craftChain/organize/chestStore在3分鐘內連續5次各等10秒timeout重試同一箱,阻塞佇列。
// 失敗位置90秒內延後(換箱/90秒後照常),箱蓋上方被不透明實心方塊壓住直接延後不空等;成功清紀錄。這是失敗退避資訊,不是存箱許可門檻。
let __chestFail = { key: '', at: 0 }
function chestAccessDecision (i = {}) {
  if (i.aboveBlocked) return 'defer_blocked_above'
  if (i.key && i.key === i.failKey && i.now - i.failAt < 90000) return 'defer_recent_failure'
  return 'open'
}
async function chestDepositWithdraw () { // audit0455:findBaseChest->ensureBasics->organizeInventory->chestDepositWithdraw無重入守衛遞迴,chestStore卡425s+洗版4010行,hp2.3被忽略
  if (__chestBusy) return false
  // NO_THRESHOLD:低血存箱門刪除
  __chestBusy = true
  try { return await chestDepositWithdrawInner() } finally { __chestBusy = false }
}
async function chestDepositWithdrawInner () { // FOOD_CORE_V1 chest
  if (!chestFeasible()) { log('[stash decision] NO_THRESHOLD no chest and lacking planks, chop trees for materials before stashing'); await gatherLogs(4) }
  const reserve0 = foodReserve(); const excess0 = storageExcess()
  let chestBlock = await findBaseChest()
  if (!chestBlock) return false
  if (bot.entity.position.distanceTo(chestBlock.position) > 4) await gotoNear(chestBlock.position, 2, 20000)
  if (bot.entity.position.distanceTo(chestBlock.position) > 5) {
    const placed = await placeCarriedChest('target chest unreachable, distance ' + Math.round(bot.entity.position.distanceTo(chestBlock.position))) // ORGANIZE_V2
    if (!placed) return false
    chestBlock = placed
  }
  const __chestKey = chestBlock.position.x + ',' + chestBlock.position.y + ',' + chestBlock.position.z
  const __above = bot.blockAt(chestBlock.position.offset(0, 1, 0))
  const __access = chestAccessDecision({ key: __chestKey, failKey: __chestFail.key, failAt: __chestFail.at, now: Date.now(), aboveBlocked: !!(__above && __above.boundingBox === 'block' && __above.transparent === false) })
  if (__access !== 'open') { log('[chest access deferred] AUDIT0225', __access, __chestKey, 'above=', __above ? __above.name : 'none'); return false }
  let acted = false; let checked = false
  try {
    await lookAtSmooth(chestBlock.position.offset(0.5, 0.5, 0.5))
    const chest = await withTimeout(bot.openContainer(chestBlock), 10000, 'Open chest')
    checked = true; __chestFail = { key: '', at: 0 }
    // ORGANIZE_V2:先合併箱內分散堆疊釋放格子,再依容量規劃存取,最後分類排序+記錄內容
    const __chestEnd = chest.inventoryStart || 27
    const __merge0 = await mergeStacksGeneric(i => chest.slots[i], Array.from({ length: __chestEnd }, (_, t) => t), 'chest-pre')
    if (__merge0.moves) acted = true
    const __carryCounts = {}; for (const it of inv()) __carryCounts[it.name] = (__carryCounts[it.name] || 0) + it.count
    const __chestCounts = {}; for (const it of chest.containerItems()) __chestCounts[it.name] = (__chestCounts[it.name] || 0) + it.count
    const __chestFree = chest.slots.slice(0, __chestEnd).filter(i => !i).length
    const __plan = organizeTransferPlan(__carryCounts, __chestCounts,
      { chestFreeSlots: __chestFree, freeSlots: freeSlots(),
        enclosed: typeof isEnclosedNow === 'function' && isEnclosedNow() })
    log('[chest organize plan] ORGANIZE_V2 deposit', JSON.stringify(__plan.deposit), 'withdraw', JSON.stringify(__plan.withdraw),
      'cleanup', JSON.stringify(__plan.cleanupWithdraw), 'skipped(deposit full)', JSON.stringify(__plan.depositSkipped),
      'skipped(withdraw full)', JSON.stringify(__plan.withdrawSkipped), 'chestFree', __chestFree)
    let __withdrewGear = false; let __cleanupTaken = 0
    for (const [name, n] of __plan.deposit) {
      let remain = n
      while (remain > 0) {
        const it = item(name); if (!it) break
        const move = Math.min(remain, it.count)
        const _beforeDep = count(name)
        try { await chest.deposit(it.type, null, move); acted = true; log('[store in chest]', name, 'x' + move) }
        catch (e) { if (count(name) < _beforeDep) { acted = true; log('[deposit chest] Increment judged success (UI errored but inventory decreased)', name, _beforeDep, '->', count(name), e.message) } else { log('[deposit chest failed]', name, e.message, 'continue with next item'); break } } // ORGANIZE_V2:單項失敗不整批停,可合併的其他物品照存
        remain -= move; await sleep(100)
      }
    }
    for (const [name, n] of [...__plan.withdraw, ...__plan.cleanupWithdraw]) {
      let remain = n
      while (remain > 0) {
        const ci = chest.containerItems().find(i => i.name === name); if (!ci) break
        const move = Math.min(remain, ci.count)
        const _beforeWd = count(name)
        try { await chest.withdraw(ci.type, null, move); acted = true; log('[take from chest]', name, 'x' + move) }
        catch (e) { if (count(name) > _beforeWd) { acted = true; log('[take from chest] Incremental check succeeded', name, _beforeWd, '->', count(name), e.message) } else { log('[take from chest failed]', name, e.message, 'continue with next item'); break } }
        if (/(_sword|_pickaxe|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots)$/.test(name) || ['shield','bow','crossbow'].includes(name)) __withdrewGear = true
        if (['rotten_flesh','poisonous_potato'].includes(name)) __cleanupTaken += move
        remain -= move; await sleep(100)
      }
    }
    const __tidy = await tidyChestContainer(chest, __chestKey)
    if (__tidy.merged || __tidy.sorted) acted = true
    try { const ci2 = chest.containerItems(); const _cc = Object.fromEntries([...new Set(ci2.map(i => i.name))].map(name => [name, ci2.filter(j => j.name === name).reduce((a,j)=>a+j.count,0)])); recordChestContents(chestBlock.position, _cc); log('[chest inventory]', JSON.stringify(_cc), 'location', JSON.stringify(memory.chest), 'Chest with known contents', chestEntriesMerged().filter(c => c.contents).length + '/' + chestEntriesMerged().length, 'Total inventory across chests', JSON.stringify(allChestContents())) } catch {} // CHEST_MEMORY_RETRIEVE_V1
    try { chest.close() } catch {}
    if (__cleanupTaken > 0) { const tossed = await discardJunk({ skipChest: true }); log('[chest cleanup] ORGANIZE_V2 junk taken from full chest', __cleanupTaken, 'discarded', tossed) }
    if (__withdrewGear) { try { await equipBestArmor(); await organizeHotbar() } catch {} }
  } catch (e) { __chestFail = { key: __chestKey, at: Date.now() }; log('[chest access failed]', e.message, 'AUDIT0225 defer same chest 90s') }
  if (bot.food < 18 && countAny(COOKED_FOODS) > 0) { try { await eatIfNeeded(); log('[home food return] ate after restock, hunger=', bot.food) } catch {} } // HOME_FOOD_RETURN_V1 do not wait for the queue to eat
  const r = foodReserve()
  log('[food chest storage]', 'Cooked food on hand', reserve0.carryCooked, '->', r.carryCooked, '/', FOOD_TARGET.carry, 'Chest cooked food', reserve0.chestCooked, '->', r.chestCooked, '/', FOOD_TARGET.chest, 'Surplus supplies', excess0, '->', storageExcess(), 'acted=', acted, 'checked=', checked)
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
  setGoal('Organize inventory (armor/hotbar/stacks/chest)')
  const beforeFree = freeSlots()
  const beforeFrag = organizeFragmentation(bot.inventory.slots)
  const beforeHotbar = bot.inventory.slots.slice(36, 45).map(i => i ? i.name : '-').join(',')
  const armorChanged = await equipBestArmor()
  const merged = await mergeStacks()
  await organizeHotbar()
  const sorted = await sortBackpack() // ORGANIZE_V2:快捷欄交換後再分類,主背包順序不被交換打亂
  // ORGANIZE_V2:先存箱(超額/重複/貴重入箱)才丟垃圾,舊版先丟圓石等物資永遠進不了箱
  let chestActed = false
  if ((needsStorage() || nearBase() || (memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) < 24)) && !(nightRisk().mustShelter && memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) > 6 && !canCraftLocalChest() /* ORGANIZE_NIGHT_CHEST_V1b:帶箱或有木料合箱可在庇護所就地放箱存,不必等天亮走遠箱 */)) { // IRON_STORAGE_V1; audit1625:刷怪期不走遠箱離開庇護
    chestActed = await chestDepositWithdraw()
  }
  const tossed = await discardJunk({ skipChest: true })
  // 存取/丟棄後再合併+分類+快捷欄,讓背包以整理後狀態結束
  const merged2 = await mergeStacks()
  if (chestActed) await equipBestArmor()
  await organizeHotbar()
  const sorted2 = await sortBackpack()
  lastOrganizeAt = Date.now()
  const afterFrag = organizeFragmentation(bot.inventory.slots)
  const afterHotbar = bot.inventory.slots.slice(36, 45).map(i => i ? i.name : '-').join(',')
  log('[organize backpack] ORGANIZE_V2 fragmentation', beforeFrag.score, '->', afterFrag.score, '(' + beforeFrag.reason + ')',
    'free slots', beforeFree, '→', freeSlots(), 'armor change', armorChanged, 'Merge stacks', merged + merged2,
    'sort moves', sorted + sorted2, 'Discard', tossed, 'Chest access', chestActed,
    'chest tidy', lastChestTidy ? (lastChestTidy.beforeScore + '->' + lastChestTidy.afterScore) : 'none',
    'Hotbar', beforeHotbar, '→', afterHotbar, 'inventory:', invStr())
  return true
}

async function ensureBasics () {
  await organizeHotbar()
  const shieldPending = count('iron_ingot') >= 1 && !has('shield') // audit-1425:第一鐵盾優先,木板保留6給盾,不先合鋤/門/火把耗料
  if (shieldPending && countAny(PLANKS) < 6 && countAny(LOGS) === 0 && outdoorWorkOk() && !sheltered && bot.entity.position.y >= 58) {
    log('[shield priority] planks', countAny(PLANKS), '<6 chop trees first for logs to make shield')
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
  const needPick = !inv().some(i => i.name.endsWith('_pickaxe')) // CRAFT_PICKAXE_FIRST_V1 diamond/golden/netherite count too
  const cobble = countAny(['cobblestone', 'cobbled_deepslate'])
  const woolCount = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
  // 教練修復：舊條件只在缺鎬時進工作台，導致石斧/熔爐/床永遠做不出。任何可合成需求都要進。
  const needTable = needPick || !has('stone_pickaxe') || !has('stone_axe') || !has('stone_sword') || !has('furnace') ||
    (woolCount >= 3 && !inv().some(i => i.name.endsWith('_bed'))) ||
    (count('iron_ingot') >= 1 && (!has('shield') || !has('iron_pickaxe') || !has('iron_chestplate') || !has('iron_leggings') || !has('iron_boots') || !has('iron_helmet') || !has('iron_sword'))) ||
    (has('stone_pickaxe') && has('stone_sword') && !inv().some(i => i.name.endsWith('_boat')) && countAny(PLANKS) >= 16) || (count('leather') >= 5 && !has('iron_chestplate')) || (!inv().some(i => i.name.endsWith('_door')) && !(memory.starterBase && memory.starterBase.checklist && memory.starterBase.checklist.door) && countAny(PLANKS) >= 6) || (!has('stone_hoe') && has('wheat_seeds')) || countAny(PLANKS.map(n=>n.replace('_planks','_fence'))) < 8 // audit-1425:無種子不為石鋤跑工作台
  // audit-1025:混種木板(oak2+birch3)合不出工作台(配方依木板種類),白天先砍原木補同種木板
  if (needTable && !has('crafting_table') && Math.max(...PLANKS.map(n => count(n))) < 4 && countAny(LOGS) === 0 && outdoorWorkOk() && !sheltered && bot.entity.position.y >= 58) {
    log('[crafting table] Fewer than 4 planks of same wood type, chop trees for logs first', PLANKS.filter(n => count(n)).map(n => n + 'x' + count(n)).join(' '))
    await gatherLogs(3)
    while (countAny(LOGS) > 0 && Math.max(...PLANKS.map(n => count(n))) < 4) {
      const li = inv().find(i => LOGS.includes(i.name))
      if (!li || !await craft(li.name.replace('_log', '_planks'), 1)) break
    }
  }
  // TOOL_CRAFT_DECISION_V1: candidates + recipe feasibility are game
  // rules; WHETHER and in what order to craft is scored live (need,
  // durability, planned use, material scarcity/reserve, chest alternative,
  // danger/hunger) against defer/retrieve/gather. Re-check feasibility at
  // execution because earlier crafts consume materials.
  const _cob = () => countAny(['cobblestone', 'cobbled_deepslate'])
  const _plankType = PLANKS.slice().sort((a, b) => count(b) - count(a))[0].replace('_planks', '')
  const _rawFood = countAny(['beef', 'porkchop', 'chicken', 'mutton', 'rabbit', 'cod', 'salmon'])
  const _craftCands = [
    { id: 'stone_pickaxe', name: 'stone_pickaxe', category: 'pickaxe', valueBonus: 2, unlockValue: 2, useSoon: bot.entity.position.y < 55 ? 8 : 6, cost: { cobble: 3, sticks: 2 }, feasible: () => _cob() >= 3 && count('stick') >= 2 && !has('stone_pickaxe') && !has('iron_pickaxe') && !has('diamond_pickaxe') && !has('netherite_pickaxe') },
    { id: 'wooden_pickaxe', name: 'wooden_pickaxe', category: 'pickaxe', unlockValue: 1, useSoon: bot.entity.position.y < 55 ? 8 : 6, cost: { planks: 3, sticks: 2 }, feasible: () => !inv().some(i => i.name.endsWith('_pickaxe')) && countAny(PLANKS) >= 3 && count('stick') >= 2 },
    { id: 'stone_pickaxe_spare', name: 'stone_pickaxe', category: 'pickaxe', spare: true, useSoon: bot.entity.position.y < 55 ? 7 : 4, cost: { cobble: 3, sticks: 2 }, feasible: () => count('stone_pickaxe') >= 1 && count('stone_pickaxe') < 2 && !has('iron_pickaxe') && _cob() >= 3 && count('stick') >= 2 },
    { id: 'shield', name: 'shield', category: 'shield', combatValue: 2, useSoon: 6, cost: { iron: 1, planks: 6 }, feasible: () => count('iron_ingot') >= 1 && countAny(PLANKS) >= 6 && !has('shield'), after: async () => { try { await bot.equip(item('shield'), 'off-hand'); log('[tool craft decision] Shield equipped in offhand') } catch {} } },
    { id: 'iron_pickaxe', name: 'iron_pickaxe', category: 'pickaxe', valueBonus: 2.5, unlockValue: 3, useSoon: 7, cost: { iron: 3, sticks: 2 }, feasible: () => count('iron_ingot') >= 3 && count('stick') >= 2 && !has('iron_pickaxe') && !has('diamond_pickaxe') },
    { id: 'stone_axe', name: 'stone_axe', category: 'axe', combatValue: 1, useSoon: 5, cost: { cobble: 3, sticks: 2 }, reserveConflict: needPick && _cob() <= 6 ? 2.5 : 0, feasible: () => _cob() >= 3 && count('stick') >= 2 && !has('stone_axe') && !has('iron_axe') },
    { id: 'stone_sword', name: 'stone_sword', category: 'sword', combatValue: 1.5, useSoon: 5, cost: { cobble: 2, sticks: 1 }, reserveConflict: needPick && _cob() <= 5 ? 2 : 0, feasible: () => _cob() >= 2 && count('stick') >= 1 && !has('stone_sword') && !has('iron_sword') },
    { id: 'wooden_sword', name: 'wooden_sword', category: 'sword', combatValue: 1, useSoon: 5, cost: { planks: 2, sticks: 1 }, feasible: () => !['stone_sword', 'iron_sword', 'wooden_sword', 'stone_axe', 'wooden_axe'].some(n => has(n)) && countAny(PLANKS) >= 2 && count('stick') >= 1 },
    { id: 'furnace', name: 'furnace', category: 'furnace', useSoon: _rawFood > 0 || count('raw_iron') > 0 ? 8 : 4, cost: { cobble: 8 }, reserveConflict: needPick && _cob() <= 11 ? 3 : 0, feasible: () => _cob() >= 8 && !has('furnace') },
    { id: 'iron_chestplate', name: 'iron_chestplate', category: 'chestplate', combatValue: 3, useSoon: 6, cost: { iron: 8 }, feasible: () => count('iron_ingot') >= 8 && !has('iron_chestplate'), after: async () => equipBestArmor() },
    { id: 'iron_leggings', name: 'iron_leggings', category: 'leggings', combatValue: 2.5, useSoon: 6, cost: { iron: 7 }, feasible: () => count('iron_ingot') >= 7 && !has('iron_leggings'), after: async () => equipBestArmor() },
    { id: 'iron_boots', name: 'iron_boots', category: 'boots', combatValue: 1, useSoon: 5, cost: { iron: 4 }, feasible: () => count('iron_ingot') >= 4 && !has('iron_boots'), after: async () => equipBestArmor() },
    { id: 'iron_helmet', name: 'iron_helmet', category: 'helmet', combatValue: 1, useSoon: 5, cost: { iron: 5 }, feasible: () => count('iron_ingot') >= 5 && !has('iron_helmet'), after: async () => equipBestArmor() },
    { id: 'iron_sword', name: 'iron_sword', category: 'sword', combatValue: 2, useSoon: 6, cost: { iron: 2, sticks: 1 }, feasible: () => count('iron_ingot') >= 2 && count('stick') >= 1 && !has('iron_sword') },
    { id: 'leather_chestplate', name: 'leather_chestplate', category: 'chestplate', combatValue: 1.5, useSoon: 4, cost: { leather: 8 }, feasible: () => count('leather') >= 8 && !has('leather_chestplate') && !has('iron_chestplate'), after: async () => equipBestArmor() },
    { id: 'leather_helmet', name: 'leather_helmet', category: 'helmet', combatValue: 0.5, useSoon: 3, cost: { leather: 5 }, feasible: () => count('leather') >= 5 && !has('leather_helmet') && !has('iron_helmet') && !bot.inventory.slots[5], after: async () => equipBestArmor() },
    { id: 'stone_hoe', name: 'stone_hoe', category: 'hoe', useSoon: has('wheat_seeds') ? 6 : 1, cost: { cobble: 2, sticks: 2 }, reserveConflict: shieldPending ? 2 : 0, feasible: () => !has('stone_hoe') && has('wheat_seeds') && _cob() >= 2 && count('stick') >= 2 },
    { id: 'chest', name: 'chest', category: 'chest', useSoon: freeSlots() <= 6 ? 8 : 3, cost: { planks: 8 }, reserveConflict: shieldPending && countAny(PLANKS) < 14 ? 2.5 : 0, feasible: () => !has('chest') && countAny(PLANKS) >= 8 && (!memory.chest || bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) > 64) },
    { id: 'door', name: _plankType + '_door', category: 'door', useSoon: memory.starterBase && memory.starterBase.checklist && !memory.starterBase.checklist.door ? 6 : 2, cost: { planks: 6 }, reserveConflict: shieldPending ? 3 : 0, feasible: () => !inv().some(i => i.name.endsWith('_door')) && !(memory.starterBase && memory.starterBase.checklist && memory.starterBase.checklist.door) && countAny(PLANKS) >= 6 },
    { id: 'boat', name: _plankType + '_boat', category: 'boat', useSoon: physicallyInWater() ? 8 : 2, cost: { planks: 5 }, reserveConflict: shieldPending ? 2.5 : 0, feasible: () => !inv().some(i => i.name.endsWith('_boat')) && countAny(PLANKS) >= 5 },
    { id: 'fence', name: _plankType + '_fence', category: 'fence', useSoon: memory.animalPen ? 4 : 1, cost: { planks: 4, sticks: 2 }, reserveConflict: shieldPending ? 2.5 : 0, feasible: () => countAny(PLANKS.map(n => n.replace('_planks', '_fence'))) < 16 && countAny(PLANKS) >= 4 && count('stick') >= 2 }
  ]
  const _craftDec = liveCraftToolDecision(_craftCands.map(c => ({ ...c, feasible: c.feasible() })))
  log('[tool craft decision]', _craftDec.reason, '| crafts', _craftDec.crafts.map(c => c.id + '=' + c.score + (c.shouldCraft ? '' : c.retrieveBetter ? '(retrieve)' : '(defer)')).join(' ') || 'none')
  const _bedFeasible = woolCount >= 3 && countAny(PLANKS) >= 3 && !inv().some(i => i.name.endsWith('_bed'))
  if (needTable && (countAny(PLANKS) >= 3 || cobble >= 2) && (_craftDec.crafts.some(c => c.shouldCraft) || _bedFeasible)) {
    const table = await ensureTable()
    if (table) {
      for (const ranked of _craftDec.crafts) {
        if (!ranked.shouldCraft) continue
        const cand = _craftCands.find(c => c.id === ranked.id)
        if (!cand || !cand.feasible()) { log('[tool craft decision] skip', ranked.id, 'materials changed after earlier crafts'); continue }
        log('[tool craft decision] crafting', cand.name, 'score', ranked.score, '>', 'defer', _craftDec.deferScore, '-', ranked.reason)
        await craft(cand.name, 1, table)
        if (cand.after && has(cand.name)) await cand.after()
      }
      const wool = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      const bedName = ['white_bed','orange_bed','magenta_bed','light_blue_bed','yellow_bed','lime_bed','pink_bed','gray_bed','light_gray_bed','cyan_bed','purple_bed','blue_bed','brown_bed','green_bed','red_bed','black_bed'].find(n => bot.recipesFor(bot.registry.itemsByName[n]?.id, null, 1, table).length)
      if (wool >= 3 && countAny(PLANKS) >= 3 && bedName && !inv().some(i => i.name.endsWith('_bed'))) await craft(bedName, 1, table)
      if (count('coal') + count('charcoal') >= 1 && count('stick') >= 1 && count('torch') < 16) await craft('torch', 1, table)
    }
  } else if (needTable) { globalThis.__toolCraftDeferred = _craftDec.reason; log('[tool craft decision] deferring table trip:', _craftDec.reason) }
  await reclaimTempTable('Crafting chain ended') // TABLE_CARRY_V1:隨身台用完帶身上,基地台保留
  await organizeInventory()
}

async function gatherLogs (target = 10) {
  setGoal(`Chop trees for wood (target ${target})`)
  let fails = 0
  const failedPts = new Set() // 審計2225:同一棵不可達樹幹被每輪 gatherLogs 重選,黑名單換樹
  while (countAny(LOGS) + countAny(PLANKS) / 4 < target && fails < 5 && outdoorWorkOk()) {
    if (isInPitNow()) { log('[chop tree in pit] fell in pit, escape first then chop tree', posStr()); if (!await ensureSurfaceAccess('gatherWood')) { fails++; continue } } // audit1855
    // AUDIT2355:escapeWater 成功上岸(3,800)黑名單15分只有 explore 擋,gatherWood 5秒後
    // 又選黑名單水岸邊的樹走回水裡,低氧反射連環觸發。砍樹目標避開黑名單水岸16格。
    const _sb2 = memory.shoreBlacklist
    const pts = findBlocks(LOGS, 48, 128).filter(p => p.y <= bot.entity.position.y + 5 && p.y >= bot.entity.position.y - 4 && !failedPts.has(p.toString()) && !(_sb2 && _sb2.until > Date.now() && Math.hypot(p.x-_sb2.x, p.z-_sb2.z) < 16 && p.distanceTo(bot.entity.position) > 8)) // 審計0155:count32 全是樹冠高處 log 被 y 過濾掉,畫面有白樺幹卻報找不到樹去探索;放寬取樣與高差
    if (!pts.length) { const _cachedTree = await gotoCachedPlace('resources', LOGS, { maxDist: 160, label: 'gatherWood no live tree' }); if (_cachedTree) continue; log('[tree not found] Move directionally to new area to find trees'); await explore(32, null, 'relocate', true); fails++; continue } // INFO_DECISION_V1 cached logs before blind explore
    // 優先低處的樹幹; audit2055:dy+4樹冠oak_log(17,76,849)被樹葉擋Block not in view,
    // 近距高處原木壓過可達樹幹致整天卡同一棵;dy>2先降一級,只剩高處才挖高處
    const _logScore = p => (p.y - bot.entity.position.y > 2 ? 100 : 0) + p.distanceTo(bot.entity.position) + Math.max(0, p.y - bot.entity.position.y) * 3
    pts.sort((a, b) => _logScore(a) - _logScore(b))
    const block = bot.blockAt(pts[0])
    const beforeLogs = countAny(LOGS)
    const ok = await digBlock(block, ['stone_axe', 'wooden_axe'])
    if (ok) { await collectDrops(10); if (countAny(LOGS) > beforeLogs) fails = 0; else { fails++; failedPts.add(pts[0].toString()); log('[chop tree not credited] digging succeeded but logs did not increase', beforeLogs, '->', countAny(LOGS)) } } else { fails++; failedPts.add(pts[0].toString()) } // 審計2003:掉落未撿到不重置失敗計數
    if (await fleeOrFight()) return
    if ((bot.food < 18 || bot.health < 16) && countAny(FOODS) > 0) await runSurvival('eat', () => eatIfNeeded()) // audit1525:無可食物品不呼叫eat,避免executor_failed熔斷空轉(延續audit1455)
    if (bot.health <= 6) break
  }
  stateLog('gatherLogs complete')
}

async function mineStone (target = 11) {
  if (countAny(['cobblestone', 'cobbled_deepslate']) >= target) { log('[mine stone cancelled] Cobblestone', countAny(['cobblestone', 'cobbled_deepslate']), 'Target met', target, 'Not counted as failure'); globalThis.__policyCancel = true; return false } // audit-1425:圓石62仍排挖石11瞬間失敗
  // NO_THRESHOLD:挖石夜間門刪除
  // 審計2058 P0:無鎬徒手挖石不掉鵝卵石,digBlock 卻回成功重置 fails,無限往下挖陷更深(12:56-13:02 UTC y74->65 cobble 0)
  if (!inv().some(i => i.name.endsWith('_pickaxe'))) { log('[dig stone cancelled] no pickaxe, craftChain craft wooden pickaxe first'); return false }
  setGoal(`Dig stone to get cobblestone (target ${target})`)
  let fails = 0; let noDrop = 0; const startY = bot.entity.position.y; const digFailedAt = new Map() // 審計0725:同格遮擋失敗黑名單60s,原「換目標」仍重選同一格連20輪
  while (countAny(['cobblestone', 'cobbled_deepslate']) < target && fails < 6 && outdoorWorkOk()) {
    const pts = findBlocks(['stone', 'cobblestone', 'andesite', 'diorite', 'granite', 'deepslate'], 48, 32, true)
      .filter(p => Math.abs(p.y - bot.entity.position.y) < 6 && Date.now() - (digFailedAt.get(p.toString()) || 0) > 60000)
    if (!pts.length) {
      // 無露天石：往下挖找石頭，不再探索亂跑
      log('[mine stone] no surface stone, digging down')
      const below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
      if (below && below.boundingBox === 'block' && await digBlock(below, ['stone_pickaxe','wooden_pickaxe'])) { await collectDrops(8); continue }
      const side = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz]) => bot.blockAt(bot.entity.position.floored().offset(dx,0,dz))).find(b => b && ['stone','andesite','diorite','granite','deepslate','cobblestone'].includes(b.name))
      if (side && await digBlock(side, ['stone_pickaxe','wooden_pickaxe'])) { await collectDrops(8); continue }
      await explore(24, null, 'relocate', true); fails++; continue
    }
    const cobbleBefore = countAny(['cobblestone', 'cobbled_deepslate'])
    const ok = await digBlock(bot.blockAt(pts[0]), ['stone_pickaxe', 'wooden_pickaxe']); if (!ok) digFailedAt.set(pts[0].toString(), Date.now())
    if (ok) { await collectDrops(10); fails = 0; if (countAny(['cobblestone', 'cobbled_deepslate']) <= cobbleBefore) { if (++noDrop >= 3) { log('[stone mining aborted] mined cobblestone 3 times in a row with no income, changing task'); break } } else noDrop = 0 } else fails++
    if (bot.entity.position.y < startY - 4) { log('[stone mining aborted] descended more than 4 blocks, avoiding getting trapped underground', posStr()); break }
    if (await fleeOrFight()) return
    if (bot.food < 18 || bot.health < 16) await eatIfNeeded()
    if (bot.health <= 6) break
  }
  stateLog('mineStone complete')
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
  const sat = Math.max(0, Math.min(food, ctx.saturation ?? Math.min(food, 6))) // VITALS_INFO_V1 hidden buffer; unknown saturation = neutral buffer, live callers pass real value
  const need = Math.max(0, 18 - food) / 18 * 2 + Math.max(0, 16 - hp) / 16 * 2 + (food < 6 ? 1 : 0) + (hp < 8 ? 0.8 : 0) + Math.max(0, 6 - sat) * 0.06 - Math.min(sat, 12) * 0.03
  const gain = Math.min(v[0], Math.max(0, 20 - food))
  const satGain = Math.max(0, Math.min(food + gain, sat + v[1]) - sat) // saturation capped at post-eat hunger
  const poisonCost = v[2] * (5.5 + Math.max(0, 12 - hp) * 0.3) * (food > 6 ? 1 : 0.4) // 快餓死時中毒成本相對低,先活下來
  const cookCost = RAW_COOKED_GAIN[name] ? (RAW_COOKED_GAIN[name] - v[0]) * (ctx.cookOpp || 0) * Math.max(0.15, 1 - need * 0.7) : 0
  const score = gain * (0.6 + need) + satGain * 0.25 * (0.5 + need * 0.5) - poisonCost - cookCost // VITALS_INFO_V1 capped satGain, not nominal
  const _fp = (typeof KNOWLEDGE !== 'undefined' && KNOWLEDGE.foodPriority) || []; const _fpi = _fp.indexOf(name); const kbFoodBias = _fpi >= 0 ? (_fp.length - _fpi) * 0.01 : 0 // DB_DECISION_WIRING_V1 knowledge.json foodPriority was unread; small tie-breaker only
  return { name, score: Math.round((score + kbFoodBias) * 100) / 100, kbFoodBias, need: Math.round(need * 100) / 100, gain, satGain: Math.round(satGain * 100) / 100, saturation: sat, poisonCost: Math.round(poisonCost * 100) / 100, cookCost: Math.round(cookCost * 100) / 100, cookOpp: ctx.cookOpp || 0 }
}
function cookOpportunity () { // 有爐有燃料=留生食煮划算;無燃料/無爐=機會成本低
  try {
    if (memory.pendingFurnace) return 0.9 // FOOD_CHAIN_V2烹飪進行中,生食保留等下一批
    const hasFurnace = has('furnace') || findBlocks(['furnace'], 6, 4).length > 0
    const hasFuel = typeof chooseFuel === 'function' && !!chooseFuel(1)[0]
    if (hasFurnace && hasFuel) return 0.9
    if (hasFurnace) return 0.25 // 有爐無燃料:等燃料不確定,餓了就吃
    if (countAny(['cobblestone', 'cobbled_deepslate']) >= 8 && hasFuel) return 0.55
    return 0.1
  } catch { return 0.1 }
}
function rawReserveDecision (i = {}) { // FOOD_CHAIN_V2:可烹飪生食保留煮熟(雞2->6/牛3->8),危急才生吃;否則每隻獵物被反射立刻生吃,熟食永遠0
  if (!RAW_COOKED_GAIN[i.name]) return false
  if ((i.cookOpp || 0) < 0.55) return false
  if ((i.hp ?? 20) < 8) return false
  if (i.hostileClose) return false
  return true
}
function chooseFoodToEat () {
  const ctx = { food: bot.food, hp: bot.health, saturation: bot.foodSaturation ?? 0, cookOpp: cookOpportunity() } // VITALS_INFO_V1
  const ranked = FOODS.filter(n => item(n)).map(n => eatDecisionFor(n, ctx)).filter(Boolean).sort((a, b) => b.score - a.score)
  const _cookedAvail = ranked.some(r => !RAW_COOKED_GAIN[r.name] && r.score > 0)
  if (!_cookedAvail && ranked.length && rawReserveDecision({ name: ranked[0].name, cookOpp: ctx.cookOpp, hp: bot.health, hostileClose: !!nearestHostile(8) })) { log('[raw food reserved for cooking]', ranked[0].name, 'cookOpp', ctx.cookOpp, 'hp', bot.health.toFixed(1), 'food', bot.food, 'cook first FOOD_CHAIN_V2'); return null }
  if (!ranked.length) return null
  const best = ranked[0]
  if (Date.now() - (globalThis.__rawEatLogAt || 0) > 30000) { globalThis.__rawEatLogAt = Date.now(); log('[raw-food judgment]', ranked.slice(0, 4).map(r => r.name + ':' + r.score + '(poisoned-' + r.poisonCost + ' cooking opportunity-' + r.cookCost + ')').join(' '), 'food=', bot.food, 'hp=', bot.health.toFixed(1), 'cookOpp=', ctx.cookOpp) }
  return best.score > 0 ? item(best.name) : null // 效用為負(不餓+留著煮/中毒不划算)就不吃,等烹飪或更餓再判
}
async function eatIfNeeded () {
  // 教練修復：回血需要飽食>=18。低血量時只要沒吃滿就吃，不要等餓到15以下。
  const _vit = liveVitals() // VITALS_INFO_V1
  if (bot.food >= 20 && _vit.saturation >= 6) return false
  if (bot.food >= 18 && bot.health >= 16 && _vit.topUpValue < 1.2) { if (countAny(RAW_FOOD_ITEMS) && Date.now() - (globalThis.__rawEatLogAt || 0) > 60000) { globalThis.__rawEatLogAt = Date.now(); const _d = eatDecisionFor(RAW_FOOD_ITEMS.find(n => item(n)), { food: bot.food, hp: bot.health, saturation: bot.foodSaturation ?? 0, cookOpp: cookOpportunity() }); log('[raw food decision] hunger', bot.food, 'hp', bot.health.toFixed(1), 'Raw food utility', _d && _d.name, _d && _d.score, 'Not hungry, keep for cooking/reserve for now') } return false }
  if (handUseBusy && handUseBusy !== 'eat') { log('[mutex] eating deferred, main hand in use=', handUseBusy); return false }
  if (windowOpenNow()) { log('[mutual exclusion] Window open; do not eat, close window first'); return false }
  if (globalThis.__inWaterReflex) return false // 水中自救擁有控制權,不搶
  // STATUS_KNOWLEDGE_V1: milk cures all effects; drink when harmful urgency
  // outweighs losing beneficial windows (cureValue), not on any effect.
  try { const _st = liveStatusDecision(); if (_st.hasMilk && _st.cureValue >= 2.5 && !windowOpenNow() && !(physicallyInWater() && eyeInWater())) { const milk = item('milk_bucket'); if (milk) { log('[status cure] drinking milk harmful=', _st.harmful.join(','), 'cureValue=', _st.cureValue, 'urgency=', _st.urgency); handUseBusy = 'eat'; try { await bot.equip(milk, 'hand'); await withTimeout(bot.consume(), 8000, 'Milk cure'); log('[status cure] milk drunk, effects now=', liveStatusDecision().effects.map(e => e.name).join(',') || 'none'); return true } catch (e) { log('[status cure failed]', e.message) } finally { if (handUseBusy === 'eat') handUseBusy = '' } } } } catch {}
  const cooked = [...COOKED_FOODS, 'apple', 'sweet_berries', 'melon_slice']
  // PARALLEL:水中氧氣低/頭沉水先上岸再吃;水面則按住 jump 上浮邊吃。陸上移動中進食不清 pathfinder/方向鍵
  if (physicallyInWater() && !bot.vehicle && (eyeInWater() || (bot.oxygenLevel ?? 20) <= 16)) {
    log('[eating in water] Low oxygen/head submerged; go ashore before eating oxygen=', bot.oxygenLevel, posStr())
    await escapeWater()
    if (physicallyInWater() && !bot.vehicle) return false
  }
  let ateAny = false
  const prevGoal = currentGoal // EAT_GOAL_RESTORE_V1:進食是子步驟,吃完還原原目標,飽食滿不殘留顯示進食
  const prevJump = !!(bot.controlState && bot.controlState.jump)
  let floatTimer = null
  handUseBusy = 'eat'
  try {
    for (let i = 0; i < 4 && (bot.food < 20 || (bot.foodSaturation ?? 0) < 6) && (bot.food < 18 || bot.health < 16 || liveVitals().topUpValue >= 1.2); i++) { // VITALS_INFO_V1 saturation top-up
      if (physicallyInWater() && !bot.vehicle && (eyeInWater() || (bot.oxygenLevel ?? 20) <= 12)) { log('[eating in water] oxygen dropping, interrupting eating to reach shore first oxygen=', bot.oxygenLevel); break }
      if (typeof nearestHostile === 'function' && nearestHostile(6) && !globalThis.__inCombatReflex) { log('[eating] Hostile close; handle combat first'); break }
      const food = chooseFoodToEat() // RAW_EAT_V1 連續效用選食,生雞/腐肉不再二元緊急門
      if (!food) break
      if (bot.food >= 18 && bot.health >= 16 && (RAW_FOOD_ITEMS.includes(food.name) || (FOOD_VALUE[food.name] && FOOD_VALUE[food.name][1] < 3))) break // VITALS_INFO_V1 top-up only cooked high-saturation food, never raw/low-sat snacks
      const inWater = physicallyInWater() && !bot.vehicle
      const moving = !!(bot.pathfinder && bot.pathfinder.isMoving())
      setGoal(`Eat ${food.name}`)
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
        if (useOffhandFood) { if (!(await consumeOffhandFood(food.name))) throw new Error('offhand eating failed') }
        else { await bot.equip(food, 'hand'); await withTimeout(bot.consume(), 8000, 'Eat') }
        ateAny = true
        log('[eat]', food.name, useOffhandFood ? 'Offhand eating, main hand kept=' + (bot.heldItem ? bot.heldItem.name : 'Empty-handed') : 'Main-hand eating', 'food=', bot.food, 'hp=', bot.health.toFixed(1), inWater ? 'Eat while surfacing' : moving ? 'Eat while moving' : 'in place', bot.food >= 18 ? 'Healing activated' : 'below healing threshold, keep eating')
      } catch (e) { log('[eating failed]', e.message); break }
    }
  } finally {
    if (floatTimer) clearInterval(floatTimer)
    globalThis.__eatingInWater = false
    if (handUseBusy === 'eat') handUseBusy = ''
    if (String(currentGoal).startsWith('Eat ') && prevGoal && !String(prevGoal).startsWith('Eat ')) setGoal(prevGoal, 'Eating complete, restore target') // EAT_GOAL_RESTORE_V1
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
    if (bot.health <= 10 && bot.health > 0 && Date.now() - (globalThis.__retreatBlockLogAt || 0) > 60000) { globalThis.__retreatBlockLogAt = Date.now(); log('[survival hardening] night/sealed enemy near low HP, do not dig out to retreat, stay in shelter until dawn hp=', bot.health.toFixed(1), 'tod=', bot.time ? bot.time.timeOfDay : '?', posStr()) }
    return false
  } // NIGHT_RISK_V1 supplemental:黃昏光照安全低血可回床,刷怪黑暗不遠行
  if (Date.now() - lastRetreatAt < 5 * 60 * 1000) return false
  lastRetreatAt = Date.now()
  await eatIfNeeded()
  const anchor = memory.bed || memory.base
  if (!anchor) { log('[survival hardening] low HP hp=', bot.health.toFixed(1), 'no bed coordinates, shelter in place'); if (nearestHostile(16)) await emergencyHole(); return false }
  const bedPos = new Vec3(anchor.x, anchor.y, anchor.z)
  const dist = bot.entity.position.distanceTo(bedPos)
  log('[survival hardening] Low HP forced retreat to bed hp=', bot.health.toFixed(1), 'food=', bot.food, 'Food inventory=', foodStock(), 'bed distance=', dist.toFixed(0))
  if (dist > 64) { log('[survival hardening] bed too far, do not travel far, shelter/resupply nearby first'); if (nearestHostile(16)) await emergencyHole(); return false }
  setGoal('low HP, retreat to bed')
  // 地下庇護所 pathfinder 會假成功(原地回true,14:13 UTC實證):先脫困回地表再走,到達以實際距離驗證
  const pp = bot.entity.position.floored()
  let solid = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const bl = bot.blockAt(pp.offset(dx,0,dz)); const b2 = bot.blockAt(pp.offset(dx,1,dz)); if (bl && bl.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid++ }
  if (solid >= 3) { log('[survival hardening] Underground sealed, escape first'); await unstuckMove() }
  await gotoNear(bedPos, 3, 90000)
  const ok = bot.entity.position.distanceTo(bedPos) < 8
  log('[survival hardening] Retreat result', ok, posStr(), 'bed distance=', bot.entity.position.distanceTo(bedPos).toFixed(0), 'hp=', bot.health.toFixed(1))
  if (ok || bot.entity.position.distanceTo(bedPos) < 8) {
    await chestDepositWithdraw() // 取備份食物/工具
    await eatIfNeeded()
    await organizeInventory()
    log('[survival hardening] after returning to bed to resupply hp=', bot.health.toFixed(1), 'food=', bot.food, 'Food inventory=', foodStock(), 'inventory:', invStr())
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
    reason: cands[0] ? cands[0].name+' critical hit'+cands[0].crit+' approx. '+cands[0].hits+'down kill'+animal+'('+hp+'hp) cooldown'+cands[0].cd+'ms' : 'No weapon:barehanded crit 1.5 needs'+bare.hits+'down, panicked animals almost always get lost, making a weapon first beats bare chasing' }
}
// 重生取物資連續效用:撿屍(價值x時限內到達機率-旅行-風險) vs 取箱(已知內容價值-旅行) vs 重建。
// 舊版意外死亡只記lastDeath不排取回,佇列直接砍樹重建;策略死亡存箱才有retrievePending。
function respawnRetrieveDecision (s = {}) {
  const opts = []
  if (s.deathPos && (s.deathValue||0) > 0) {
    const dist = s.deathDist ?? 999, minsLeft = s.deathMinsLeft ?? 0
    // AUDIT2325 死亡#91後撿屍:夜間94格回水中死亡點 arriveP 被 +0.35 灌到0.95、eta 用220格/分
    // 無視夜間地形/goto成功率,效用20.22 選夜闖沉屍水域,46s goto全失敗空手而回。
    // 連續資訊修正:速度依晝夜/水中死亡點折扣,到達機率乘夜間與水中成功折扣,不設二元門檻。
    const speed = (s.night ? 70 : 120) * (s.deathInWater ? 0.6 : 1)
    const etaMin = dist / speed
    const arriveP = minsLeft <= 0 ? 0 : Math.max(0, Math.min(0.9, (minsLeft - etaMin) / Math.max(1, minsLeft))) * (s.night ? 0.55 : 0.85) * (s.deathInWater ? 0.5 : 1)
    const risk = (s.night?6:0) + Math.max(0, 16-(s.hostileDist??999))*0.8 + (s.deathInWater?8:0) + Math.max(0, Math.abs(s.deathDy||0)-8)*0.3
    opts.push({ action:'death_drops', pos:s.deathPos, dist:Math.round(dist), value:+(s.deathValue).toFixed(1), arriveP:+arriveP.toFixed(2), utility:+(s.deathValue*arriveP - dist*0.06 - risk).toFixed(2), reason:'Drop value'+(+s.deathValue).toFixed(1)+' distance'+Math.round(dist)+' remaining'+minsLeft.toFixed(1)+'points arrival probability'+arriveP.toFixed(2)+' risk'+risk.toFixed(1) })
  }
  if (s.chestPos && (s.chestUseful||0) > 0) {
    const dist = s.chestDist ?? 999
    // AUDIT2355 死亡#94/#95:夜間47格取箱 risk 記0.0(二元 dist>24 門+night旗標不穩),
    // 空手夜闖被殭屍/骷髏連殺。風險改連續:夜間基礎+隨距離暴露時間線性增加。
    const risk = (s.night ? 2 + dist*0.12 : 0) + Math.max(0, 12-(s.hostileDist??999))*0.6
    opts.push({ action:'chest', pos:s.chestPos, dist:Math.round(dist), value:+(s.chestUseful).toFixed(1), utility:+(s.chestUseful*0.9 - dist*0.06 - risk).toFixed(2), reason:'Value of needed items in chest'+(+s.chestUseful).toFixed(1)+' distance'+Math.round(dist)+' risk'+risk.toFixed(1) })
  }
  opts.sort((a,b)=>b.utility-a.utility)
  const best = opts[0] || null
  // 重建基準:砍樹做木鎬約2-3分鐘;效用>2才值得先取回,否則重建順路再拿
  return { action: best && best.utility > 2 ? best.action : 'rebuild', best, options:opts,
    reason: best ? best.reason+' utility'+best.utility+(best.utility>2?' retrieve first, then rebuild':' not worth it, rebuild first') : 'No known drops/chest supplies, rebuild' }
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
  log('[hunt crit]', target.name, weapon?.name || 'Bare-handed', crit?'jump crit x1.5':'Normal attack', 'Cooldown', cd+'ms')
  return crit
}
async function retrieveRespawnSupplies (dec) {
  const best = dec.best; if (!best) return false
  const pos = new Vec3(best.pos.x, best.pos.y, best.pos.z)
  setGoal(best.action==='death_drops' ? 'Respawn, pick up death-drop supplies first' : 'After respawn, retrieve chest supplies first')
  log('[respawn take supplies]', dec.action, dec.reason, 'goal', JSON.stringify(best.pos), posStr())
  const before = invStr()
  for (let seg=0; seg<8 && bot.entity.position.distanceTo(pos)>3; seg++) {
    const cur=bot.entity.position, d=cur.distanceTo(pos), t=Math.min(1,16/d)
    const wp=new Vec3(cur.x+(pos.x-cur.x)*t, cur.y+(pos.y-cur.y)*t, cur.z+(pos.z-cur.z)*t)
    const b=d; await gotoNear(wp,2,45000)
    if (b-bot.entity.position.distanceTo(pos)<2) break
    if (nearestHostile(10)) { log('[respawn supply retrieval] Hostile approaching; aborting, hand off to reflexes'); return false }
  }
  if (best.action==='death_drops') { await collectDrops(18); await sleep(400); await collectDrops(18) }
  else {
    const block=bot.blockAt(pos)
    if (block && ['chest','trapped_chest','barrel'].includes(block.name)) {
      try { const chest=await withTimeout(bot.openContainer(block),10000,'Respawn take chest')
        const items=[...chest.containerItems()].sort((a,b)=>strategyItemImportance(b.name)-strategyItemImportance(a.name))
        for (const ci of items) { if (['dirt','cobblestone','gravel'].includes(ci.name)) continue; try{ await chest.withdraw(ci.type,null,ci.count); log('[respawn retrieve chest]',ci.name,'x'+ci.count)}catch(e){log('[respawn chest retrieval failed]',ci.name,e.message)} await sleep(60) }
        try{ const ci2=chest.containerItems(); recordChestContents(best.pos,Object.fromEntries([...new Set(ci2.map(i=>i.name))].map(n=>[n,ci2.filter(j=>j.name===n).reduce((a,j)=>a+j.count,0)]))) }catch{}
        try{chest.close()}catch{}
      } catch(e){ log('[respawn chest retrieval] failed to open chest',e.message); return false }
    } else { log('[respawn chest retrieval] chest does not exist', block&&block.name); return false }
  }
  const gained = invStr()!==before
  log('[respawn supply retrieval complete]', dec.action, 'Backpack', before,'->',invStr())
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
    // AUDIT2325:deathInWater 從未傳入(風險+8永遠不生效);night 用 mustShelter 在重生點
    // 刷怪夜也可能 false。改傳死亡點水體資訊與刷怪黑暗本身,供效用連續權衡。
    let deathInWater=false
    try { if (ld?.pos) { const db=bot.blockAt(new Vec3(Math.floor(ld.pos.x),Math.floor(ld.pos.y),Math.floor(ld.pos.z))); deathInWater = db ? ['water','seagrass','tall_seagrass','kelp','kelp_plant'].includes(db.name) : ld.pos.y<=62.5 } } catch { deathInWater = !!(ld?.pos && ld.pos.y<=62.5) }
    const nr=nightRisk()
    // AUDIT2355:nr.surfaceSpawn 在重生點(地下/陰影)刷怪夜也回 false,15:46Z tod14938
    // 取箱決策 night=false risk0.0 夜闖47格死亡。刷怪黑暗以 tod 刷怪窗本身為準。
    const tod=bot.time?.timeOfDay ?? nr.tod ?? 0
    const spawnDark = tod>=13188 && tod<=22812
    return respawnRetrieveDecision({ deathPos:ld?.pos||null, deathValue, deathDist, deathMinsLeft, deathDy, deathInWater,
      chestPos:chestBest?{x:chestBest.x,y:chestBest.y,z:chestBest.z}:null, chestUseful:chestBest?chestBest.useful:0, chestDist:chestBest?chestBest.dist:999,
      night:!!(spawnDark || nr.surfaceSpawn || nr.level==='spawn' || nr.level==='hostile'), hostileDist:h?bot.entity.position.distanceTo(h.position):999 })
  } catch(e){ return {action:'rebuild',best:null,options:[],reason:'evaluation failed'+e.message} }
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
    .sort((a, b) => ((speciesValue[b.name] || 0) * 0.3 - bot.entity.position.distanceTo(b.position) - Math.abs(b.position.y - bot.entity.position.y) * 3) - ((speciesValue[a.name] || 0) * 0.3 - bot.entity.position.distanceTo(a.position) - Math.abs(a.position.y - bot.entity.position.y) * 3)) // FOOD_CHAIN_V2崖上動物高差懲罰加重
  if (prefer) animals = animals.filter(e => e.name === prefer) // 指定物種不 fallback
  // AUDIT0855:崖上獵物(target y>own y+12)舊版仍被選為animals[0],進迴圈0.4s climb too high瞬間失敗+黑名單5分,
  // 明明有其他動物也不試,food0時huntFood/collectFood連環空轉進熔斷(08:39-08:56六次)。選目標前先剔除爬不上去的;
  // 全部都在崖上=環境不可達,政策取消不計失敗,讓collectFood轉採集/換區,動物下崖後可再獵。
  const _cliffAnimals = animals.filter(e => e.position.y - bot.entity.position.y > 12)
  if (_cliffAnimals.length && _cliffAnimals.length < animals.length) { log('[hunt target] skipping', _cliffAnimals.length, 'cliff animal(s) above +12:', _cliffAnimals.map(e => e.name + '@y' + e.position.y.toFixed(0)).join(','), 'own y', bot.entity.position.y.toFixed(0), 'trying reachable one instead'); animals = animals.filter(e => e.position.y - bot.entity.position.y <= 12) }
  else if (_cliffAnimals.length && _cliffAnimals.length === animals.length) { setGoal('Animals are up a cliff; forage or switch area for food'); log('[hunt deferred] all', animals.length, 'animal(s) on cliff above +12:', animals.map(e => e.name + '@y' + e.position.y.toFixed(0) + ' d' + bot.entity.position.distanceTo(e.position).toFixed(0)).join(','), 'own y', bot.entity.position.y.toFixed(0), 'environment unreachable, policy cancel not failure'); globalThis.__policyCancel = true; return false }
  // NO_THRESHOLD:留種畜門刪除,成年數是資訊
  if (!animals.length && !approachedFar) { // 審計1325 P1:動物在30-39格(state near pig36/cow39)時32格硬上限瞬間失敗進熔斷,explore隨機9格低血亂走入水food11->9整段白天無食物;改朝已知32-48格動物接近一次再獵
    const far = Object.values(bot.entities).filter(e => ANIMALS.includes(e.name) && e.position && !isBabyAnimal(e) && (!prefer || e.name === prefer) && (prefer || (adultCounts[e.name] || 0) > 2 || countAny(COOKED_FOODS) < 2) && bot.entity.position.distanceTo(e.position) >= 48 && bot.entity.position.distanceTo(e.position) < 64 && Math.abs(e.position.y - bot.entity.position.y) <= 10 && !(globalThis.__huntBlacklist?.[e.id] > Date.now())).sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0] // BOLD 遠獵48-64
    const _rFar = nightRisk()
    if (far) { // NO_THRESHOLD
      const d0 = bot.entity.position.distanceTo(far.position)
      setGoal(`Approach known ${far.name} to hunt (${Math.round(d0)} blocks)`)
      log('[hunting approach]', far.name, 'distance', d0.toFixed(1), 'Beyond 32-block limit, approach first, no circuit break', posStr())
      await gotoNear(far.position.clone(), 18, 20000)
      const d1 = far.isValid ? bot.entity.position.distanceTo(far.position) : 999
      log('[hunt approach] Result', far.name, 'distance', d0.toFixed(1), '->', d1.toFixed(1), posStr())
      if (d1 < 48) return hunt(prefer, true) // BOLD
      ;(globalThis.__huntBlacklist ??= {})[far.id] = Date.now() + 300000
    }
  }
  if (!animals.length && !approachedFar) { // AWARENESS_V1: walk to a herd seen earlier (<=96 blocks, fresh, low hazard) before giving up to random explore (collectFood ~0%)
    const _known = (() => { try { return aw().knownFood(_awPos(), 128).filter(f => (!prefer || f.what === prefer) && f.dist >= 20 && !aw().isUnreachable(f.pos)) } catch { return [] } })()[0]
    const _rK = nightRisk()
    if (_known) { // NO_THRESHOLD
      setGoal(`Go to remembered ${_known.what} group (${Math.round(_known.dist)} blocks)`)
      log('[spatial memory] heading to known', _known.what, 'x' + _known.count, 'distance', _known.dist, 'About', Math.round((Date.now() - _known.at) / 1000) + 's ago saw', posStr())
      const _kp = new Vec3(_known.pos[0], _known.pos[1], _known.pos[2])
      const _okK = await gotoNear(_kp, 10, Math.min(60000, 15000 + _known.dist * 400))
      if (!_okK && bot.entity.position.distanceTo(_kp) > 24) { try { aw().recordUnreachable(_known.pos, 'herd') } catch {} }
      else return hunt(prefer, true)
    }
  }
  if (!animals.length) { setGoal(prefer ? `No ${prefer} nearby; switch area to search` : 'No animals nearby, change zone to find food'); log('[hunt cancelled] none within 48 blocks nearby', prefer || 'Animal', 'Environment missing materials, not counted toward circuit breaker, recheck in 90 seconds'); globalThis.__policyCancel = true; return false } // NO_THRESHOLD 無動物是物理資訊,無冷卻 // 審計2355 goal誤顯示;審計1355不計熔斷
  const target = animals[0]
  // AUDIT0725:hunt迴圈 hp>1.5 才跑,hp1.08 時每0.4s瞬間失敗重選同一cow洗版熔斷。
  // 低血獵食風險由agent權衡,但物理上迴圈不會執行=環境延後,政策取消+冷卻,不計失敗。
  if (bot.health <= 1.5) { if (Date.now() - (globalThis.__huntLowHpLogAt || 0) > 60000) { globalThis.__huntLowHpLogAt = Date.now(); log('[hunt deferred] hp', bot.health.toFixed(1), 'too low to chase', target.name, 'defer until healed/fed, not a failure') } globalThis.__policyCancel = true; return false }
  setGoal(`Hunt ${target.name} for food`)
  const _wd = huntWeaponDecision(inv().map(i=>i.name), target.name) // HUNT_CRIT_RETRIEVE_V1
  log('[hunting weapon]', _wd.reason, 'Candidate', _wd.candidates.map(c=>c.name+'Explode'+c.crit+'/'+c.hits+'down').join(' ')||'none')
  if (!_wd.best) { // 空背包裸追證據2026-12-15 15:01追cow20s距離2.4放棄零進帳;先做武器再獵
    if (countAny(PLANKS)>=3 && count('stick')>=2) { log('[hunting weapon] Have materials; craft axe/sword before hunting'); await ensureBasics() }
    const _wd2 = huntWeaponDecision(inv().map(i=>i.name), target.name)
    if (!_wd2.best) { log('[hunt cancelled] No weapon, do not chase barehanded', target.name, _wd.reason, 'Chop trees first to craft weapons'); globalThis.__policyCancel=true; return false }
    await equipBest([_wd2.best.name]); globalThis.__huntWeapon=_wd2.best
  } else { await equipBest([_wd.best.name]); globalThis.__huntWeapon=_wd.best }
  const start = Date.now(); const startY = bot.entity.position.y
  let bestDist = 999; let lastProgress = Date.now(); let gaveUp = false; let duskAbort = false; let approachTried = false // FOOD_CHAIN_V2
  while (Date.now() - start < 45000 && target.isValid && bot.health > 1.5) { // 審計2355:被動動物不反擊,hp3.7舊門檻>6永不攻擊永遠沒食物
    const _rH = nightRisk()
    // NO_THRESHOLD:追獵黃昏門刪除
    // audit1525死亡#71:崖頂追cow落入水下仍續追,escapeWater慢挖溺死。落水或目標在水中立即放棄交escapeWater,不撿掉落拖延。
    if (eyeInWater() || bot.blockAt(bot.entity.position.floored())?.name === 'water' || bot.blockAt(target.position.floored())?.name === 'water') { log('[hunting abandoned] Fell in water or target is in water', target.name, posStr(), 'Hand to escapeWater, do not continue chasing'); (globalThis.__huntBlacklist ??= {})[target.id] = Date.now() + 300000; gaveUp = true; duskAbort = true; break }
    if (bot.entity.position.y - startY > 10 || target.position.y - startY > 12) { log('[hunting abandoned] climb too high', target.name, 'Own y', bot.entity.position.y.toFixed(0), 'Start y', startY.toFixed(0), 'Target y', target.position.y.toFixed(0), 'dist', bot.entity.position.distanceTo(target.position).toFixed(1)); (globalThis.__huntBlacklist ??= {})[target.id] = Date.now() + 300000; gaveUp = true; break }
    const dd = bot.entity.position.distanceTo(target.position)
    if (dd < bestDist - 1) { bestDist = dd; lastProgress = Date.now() }
    if (Date.now() - lastProgress > 6000 && dd > 4 && !approachTried) { // FOOD_CHAIN_V2:GoalFollow崖地原地不動12秒直接放棄實證,改gotoNear接近(含挖路)一次再判
      approachTried = true; bot.pathfinder.setGoal(null); bot.setControlState('sprint', false)
      log('[hunt approach retry] GoalFollow no progress, gotoNear', target.name, 'distance', dd.toFixed(1), 'dy', (target.position.y - bot.entity.position.y).toFixed(1))
      await gotoNear(target.position.clone(), 3, 25000)
      lastProgress = Date.now(); bestDist = target.isValid ? bot.entity.position.distanceTo(target.position) : 999
      log('[hunt approach retry] result distance', bestDist.toFixed(1), posStr())
      continue
    }
    if (Date.now() - lastProgress > 12000) { log('[hunt abandoned] target unreachable', target.name, 'distance', dd.toFixed(1)); (globalThis.__huntBlacklist ??= {})[target.id] = Date.now() + 300000; gaveUp = true; break }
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
  stateLog('hunt complete')
  const gained = countAny(FOODS) - foodBeforeHunt
  log('[hunt income]', target.name, 'Food', foodBeforeHunt, '->', countAny(FOODS), 'Increment', gained, 'Adult breeding animals', JSON.stringify(adultAnimalCounts(48)))
  if (gaveUp) return false
  return gained > 0
}

async function centerOnBlock () {
  const p = bot.entity.position
  const cx = Math.floor(p.x) + 0.5; const cz = Math.floor(p.z) + 0.5
  if (Math.abs(p.x - cx) < 0.18 && Math.abs(p.z - cz) < 0.18) return true
  try { await goto(new goals.GoalNear(cx, Math.floor(p.y), cz, 0), 6000, 'pillar up centered') } catch {}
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
  if (!ref || ref.boundingBox !== 'block') { log('[pillar-up failed] No solid reference face under feet', posStr()); return false }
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
      try { await bot.placeBlock(ref, new Vec3(0, 1, 0)); placed = true } catch (e) { log('[pillar-up failed]', e.message) }
      break
    }
  }
  bot.setControlState('jump', false) // INPLACE_JUMP_V1 release before landing sleep, else it re-jumps in place on the new pillar block
  await sleep(500)
  const ok = placed && bot.blockAt(feet)?.boundingBox === 'block' && bot.entity.position.y > startY + 0.5
  if (ok) memory.metrics.pillarSuccess = (memory.metrics.pillarSuccess || 0) + 1
  log('[pillar up]', ok ? 'Success' : 'Failed', posStr(), 'Success rate', `${memory.metrics.pillarSuccess || 0}/${memory.metrics.pillarAttempts}`)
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
  log('[staircase pillar] Rise', gained, posStr())
  return gained > 0
}
async function pillarUp (levels = 6) {
  { const _pp = bot.entity.position.floored(); const _ceil = bot.blockAt(_pp.offset(0, 2, 0)); if (_ceil && _ceil.boundingBox === 'block') { log('[pillar up] solid ceiling 2 blocks overhead', _ceil.name, 'pillaring up cannot gain height, skipping to avoid wasting blocks', posStr()); return false } } // audit1525:y64坑天花板y66柱高失敗32次耗圓石
  const startY = bot.entity.position.y
  let fails = 0
  for (let i = 0; i < levels; i++) {
    if (await pillarStep()) { fails = 0; continue }
    fails++
    if (fails >= 2) {
      log('[pillar up] Failed 2 times in a row, switch to staircase pillaring/change position, do not retry in place')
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

// VERTICAL_CHOICE_V1 live inputs + executor: gather the continuous facts
// verticalMoveDecision scores (front-rock hardness per direction, ceiling,
// headroom, scaffold vs sealing reserve, hp/hostile/oxygen), log the
// ranking so the choice is inspectable, then try methods in ranked order,
// re-deciding after real progress instead of blindly repeating one method.
function scaffoldCount () { try { return ['dirt', 'cobblestone', 'cobbled_deepslate', 'gravel', 'stone', 'andesite', 'diorite', 'granite', 'sandstone', 'netherrack', ...PLANKS, ...LOGS].reduce((a, n) => a + count(n), 0) } catch { return 0 } }
function verticalChoiceNow (dy, opts = {}) {
  const p = bot.entity.position.floored()
  const digMsOf = pos => { const b = bot.blockAt(pos); if (!b || b.boundingBox !== 'block') return 0; try { return bot.digTime(b) } catch { return 3000 } }
  let bestFront = null; let dryDirs = 0
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (stairDirFluid(p, dx, dz)) continue
    dryDirs++
    const cells = dy > 0 ? [p.offset(dx, 1, dz), p.offset(dx, 2, dz)] : [p.offset(dx, 1, dz), p.offset(dx, 0, dz), p.offset(dx, -1, dz)]
    const ms = cells.reduce((a, c) => a + digMsOf(c), 0)
    if (bestFront == null || ms < bestFront) bestFront = ms
  }
  let headroom = 0
  for (let k = 2; k <= 5; k++) { const b = bot.blockAt(p.offset(0, k, 0)); if (b && b.boundingBox === 'block') break; headroom++ }
  const ceil = bot.blockAt(p.offset(0, 2, 0)); const aboveCeil = bot.blockAt(p.offset(0, 3, 0))
  const below = bot.blockAt(p.offset(0, -1, 0)); const below2 = bot.blockAt(p.offset(0, -2, 0))
  let belowDrop = 0
  for (let gy = p.y - 1; gy > p.y - 24; gy--) { const gb = bot.blockAt(p.offset(0, gy - p.y, 0)); if (gb && (gb.name === 'water' || gb.name === 'lava')) { belowDrop = p.y - (gy + 1); break } if (gb && gb.boundingBox === 'block') { belowDrop = p.y - (gy + 1); break } belowDrop = p.y - gy }
  const pick = (() => { try { return inv().find(it => it.name.endsWith('_pickaxe')) } catch { return null } })()
  const h = nearestHostile(24)
  const inp = {
    dy, horizontal: opts.horizontal ?? 0, hp: bot.health,
    hostileDist: h ? bot.entity.position.distanceTo(h.position) : 999,
    scaffold: scaffoldCount(), reserveScaffold: opts.reserveScaffold ?? 8,
    frontDigMs: bestFront, frontFluid: dryDirs === 0,
    headroom, ceilingDigMs: ceil && ceil.boundingBox === 'block' ? digMsOf(p.offset(0, 2, 0)) : null,
    ceilingFluidAbove: !!(aboveCeil && (aboveCeil.name === 'water' || aboveCeil.name === 'lava')),
    ceilingFalling: !!(aboveCeil && ['sand', 'gravel', 'red_sand'].includes(aboveCeil.name)),
    hasPick: !!pick, pickDurabilityLeft: pick && pick.maxDurability ? pick.maxDurability - (pick.durabilityUsed || 0) : 99,
    belowDigMs: digMsOf(p.offset(0, -1, 0)),
    belowVerifiedSolid: !!(below2 && below2.boundingBox === 'block'),
    belowFluid: below && below.name === 'lava' ? 'lava' : (below && below.name === 'water' ? 'water' : null),
    belowDrop, ownPillar: !!(below && ['cobblestone', 'dirt'].includes(below.name)),
    oxygen: bot.oxygenLevel ?? 20, inWater: physicallyInWater(),
    enclosed: isEnclosedNow(), skyVisible: !hasRoofAbove(),
    returnNeeded: !!opts.returnNeeded, urgency: opts.urgency ?? 0.3
  }
  const dec = verticalMoveDecision(inp); dec.inp = inp
  log('[vertical choice] dy=', dy, 'choice=', dec.choice, 'ranked=', dec.ranked.map(x => x.method + ':' + (x.veto ? 'veto(' + x.veto + ')' : x.score)).join(' '), 'frontDigMs=', bestFront, 'scaffold=', inp.scaffold, 'headroom=', headroom, 'hp=', bot.health.toFixed(1), posStr())
  return dec
}
async function digShaftUp (levels = 6) { // dig ceiling, pillar inside the shaft, repeat
  const startY = bot.entity.position.y
  for (let i = 0; i < levels && bot.health > 0; i++) {
    const p = bot.entity.position.floored()
    const ceil = bot.blockAt(p.offset(0, 2, 0))
    if (ceil && ceil.boundingBox === 'block') {
      const above = bot.blockAt(p.offset(0, 3, 0))
      if (above && (above.name === 'water' || above.name === 'lava')) { log('[dig shaft up] fluid above ceiling, stop', posStr()); break }
      if (!await digOverheadCell(p.offset(0, 2, 0))) { log('[dig shaft up] ceiling dig failed', ceil.name, posStr()); break }
    }
    if (!await pillarStep()) { log('[dig shaft up] pillar step failed in shaft', posStr()); break }
  }
  const gained = bot.entity.position.y - startY
  log('[dig shaft up] gained', gained.toFixed(1), posStr())
  return gained > 0.5
}
async function runVerticalUp (levels = 6, opts = {}) {
  const startY = bot.entity.position.y
  const dec = verticalChoiceNow(Math.max(1, levels), opts)
  for (const cand of dec.ranked) {
    if (cand.veto) continue
    if (opts.abortAtDusk) { const tod = bot.time ? bot.time.timeOfDay : 6000; if (tod > 10000 && tod < 23500) { log('[vertical choice] dusk abort before', cand.method, 'tod=', tod); break } }
    const beforeY = bot.entity.position.y
    let ok = false
    try {
      if (cand.method === 'stairDig') ok = await stairUp(Math.max(4, levels * 2), !!opts.abortAtDusk)
      else if (cand.method === 'pillar') ok = await pillarUp(levels)
      else if (cand.method === 'stairPlace') ok = await stairPlaceUp(levels)
      else if (cand.method === 'digShaftUp') ok = await digShaftUp(levels)
    } catch (e) { if (/WATER_REFLEX_INTERRUPT|DEATH_INTERRUPT/.test(e.message)) throw e; log('[vertical choice]', cand.method, 'exception', e.message) }
    const gained = bot.entity.position.y - beforeY
    log('[vertical choice] tried', cand.method, 'score=', cand.score, 'ok=', ok, 'gainedY=', gained.toFixed(1), posStr())
    if (gained > 0.5) return { method: cand.method, gainedY: bot.entity.position.y - startY }
    // no progress: fall through to the next-ranked method with fresh eyes
  }
  return { method: null, gainedY: bot.entity.position.y - startY }
}

// STAIR_HEADROOM_V1: dig the cell directly overhead. Normal raycast dig
// first; if it stays solid (eye too close / inside the cell, raycast gate
// rejects), direct bottom-face dig like a human looking straight up.
async function digOverheadCell (pos) {
  await digPos(pos, ['iron_pickaxe', 'stone_pickaxe', 'stone_axe'], { enclosedEscape: true })
  const still = bot.blockAt(pos)
  if (!still || still.boundingBox !== 'block') return true
  log('[staircase escape] overhead raycast dig failed, direct bottom-face dig', still.name, pos.toString(), posStr())
  await equipToolForBlock(still, { escape: true }) // WRONG_TOOL_UNEQUIP_V1
  busyLooking = true
  try { await bot.lookAt(pos.offset(0.5, 0, 0.5)); await withTimeout(bot.dig(still, true, new Vec3(0, -1, 0)), 10000, 'dig ceiling bottom face') } catch (e) { log('[staircase escape] bottom-face ceiling dig failed', e.message, posStr()) } finally { busyLooking = false }
  await sleep(400)
  const after = bot.blockAt(pos)
  return !after || after.boundingBox !== 'block'
}
async function stairUp (steps = 10, abortAtDusk = false) {
  // 斜上挖階梯脫困，比柱高可靠
  // audit2125 P1:每階固定順序試方向,成功方向不保留,下一步常反向挖回原處
  // (13:01-13:02Z y56->60 花90秒來回振盪,整天困地下food14->8)。保留成功方向
  // 跨階/跨呼叫(10分鐘內)優先續走同向,反向排最後避免抵銷進度。
  let pref = (globalThis.__stairPref && Date.now() - (globalThis.__stairPrefAt || 0) < 600000) ? globalThis.__stairPref : null
  let gainedSteps = 0 // AUDIT1025: success = real progress, not absolute y
  for (let i = 0; i < steps; i++) {
    if (abortAtDusk) { const todS = bot.time ? bot.time.timeOfDay : 6000; if (todS > 10000 && todS < 23500) { log('[stair unstuck aborted] dusk/nightfall tod=', todS); break } } // 審計0425:脫困跨黃昏即停;escapeWater不傳此旗標,溺水自救照常
    const p = bot.entity.position.floored()
    let done = false
    { // AUDIT1025b head-clip: sneak-dig own ceiling first
      const ceil = bot.blockAt(p.offset(0, 2, 0))
      const eyeY = bot.entity.position.y + 1.62
      const clip = !!(ceil && ceil.boundingBox === 'block' && eyeY >= ceil.position.y)
      const above = bot.blockAt(p.offset(0, 3, 0))
      const dec = ceilingDigDecision({ clip, ceilName: ceil?.name, aboveFluid: !!(above && (above.name === 'water' || above.name === 'lava')) })
      if (dec === 'sneakDigCeiling') {
        log('[staircase escape] head clip in ceiling', ceil.name, ceil.position.toString(), 'eyeY=', eyeY.toFixed(2), 'sneak-dig ceiling first', posStr())
        try {
          bot.setControlState('sneak', true); await sleep(350)
          await digPos(ceil.position, ['iron_pickaxe', 'stone_pickaxe', 'stone_axe'], { enclosedEscape: true })
          // AUDIT1025c: mineflayer raycast dig rejects faces with |delta|<=0.5
          // on every axis (eye inside ceiling) even sneaking. Direct bottom-
          // face dig (digFace vector, no raycast gate) is the legit overhead
          // break a human does looking up at the ceiling underside.
          const _still = bot.blockAt(ceil.position)
          if (_still && _still.boundingBox === 'block') {
            log('[staircase escape] ceiling raycast dig failed, direct bottom-face dig', _still.name, ceil.position.toString(), posStr())
            await equipToolForBlock(_still, { escape: true }) // WRONG_TOOL_UNEQUIP_V1
            busyLooking = true
            try { await bot.lookAt(ceil.position.offset(0.5, 0, 0.5)); await withTimeout(bot.dig(_still, true, new Vec3(0, -1, 0)), 10000, 'dig ceiling bottom face') } catch (e) { log('[staircase escape] bottom-face ceiling dig failed', e.message, posStr()) } finally { busyLooking = false }
            await sleep(400)
          }
        } finally { try { bot.setControlState('sneak', false) } catch {} }
        log('[staircase escape] ceiling after sneak-dig=', bot.blockAt(p.offset(0, 2, 0))?.name, posStr())
      } else if (clip) log('[staircase escape] head clip but ceiling dig skipped:', dec, ceil?.name, posStr())
    }
    let _dirs = pref ? [pref, ...[[1,0],[-1,0],[0,1],[0,-1]].filter(d => !(d[0] === pref[0] && d[1] === pref[1]) && !(d[0] === -pref[0] && d[1] === -pref[1])), [-pref[0], -pref[1]]] : [[1,0],[-1,0],[0,1],[0,-1]]
    { const _hS = typeof nearestHostile === 'function' ? nearestHostile(9) : null; if (_hS) { const _hx = _hS.position.x - bot.entity.position.x; const _hz = _hS.position.z - bot.entity.position.z; _dirs = [..._dirs].sort((a, b) => (a[0] * _hx + a[1] * _hz) - (b[0] * _hx + b[1] * _hz)) } } // audit0855封閉脫困朝遠離敵方;audit0925半開口isEnclosedNow=false排序失效,脫困方向不再保證遠離骷髏;有敵9格內一律遠離排序
    for (const [dx,dz] of _dirs) {
      const _fluid = stairDirFluid(p, dx, dz); if (_fluid) { log('[stair unstuck] direction', dx, dz, 'Adjacent', _fluid.name, _fluid.position.toString(), 'No digging, switch to dry direction', posStr()); continue } // audit1455死亡#43:朝已知水體東挖進水坑
      const head = bot.blockAt(p.offset(dx,2,dz)); const mid = bot.blockAt(p.offset(dx,1,dz)); const low = bot.blockAt(p.offset(dx,0,dz))
      if (low && low.boundingBox === 'block') {
        // STAIR_HEADROOM_V1: 3-high clearance over this step and the landing
        // step, else the jump head-clips own ceiling every other step.
        const _cell = (pos) => { const b = bot.blockAt(pos); const a = bot.blockAt(pos.offset(0, 1, 0)); return { name: b?.name, solid: b?.boundingBox === 'block', aboveName: a?.name } }
        const _clear = stairHeadroomCells({ ownCeil: _cell(p.offset(0, 2, 0)), frontTop: _cell(p.offset(dx, 3, dz)) })
        if (_clear.length) log('[staircase escape] STAIR_HEADROOM_V1 clearing 3-high headroom', _clear.join(','), 'dir', dx, dz, posStr())
        if (_clear.includes('ownCeil')) await digOverheadCell(p.offset(0, 2, 0))
        if (_clear.includes('frontTop')) await digPos(p.offset(dx,3,dz), ['iron_pickaxe','stone_pickaxe','stone_axe'], { enclosedEscape: true })
        await digPos(p.offset(dx,2,dz), ['iron_pickaxe','stone_pickaxe','stone_axe'], { enclosedEscape: true })
        await digPos(p.offset(dx,1,dz), ['iron_pickaxe','stone_pickaxe','stone_axe'], { enclosedEscape: true })
        const beforeY = bot.entity.position.y
        await lookAtSmooth(p.offset(dx + 0.5, 1.5, dz + 0.5))
        bot.setControlState('forward', true); bot.setControlState('jump', true); bot.setControlState('sprint', true)
        // INPLACE_JUMP_V1: fixed 1.4s hold kept jumping on the landing step /
        // against the next wall after a successful hop; release jump as soon
        // as the step is gained, abort the hold early when stuck head-clipping.
        { const _t0 = Date.now(); const _p0 = bot.entity.position.clone()
          while (Date.now() - _t0 < 1400) { await sleep(100)
            if (bot.entity.position.y > beforeY + 0.5) { bot.setControlState('jump', false); if (bot.entity.onGround) break }
            else if (Date.now() - _t0 > 750 && Math.hypot(bot.entity.position.x - _p0.x, bot.entity.position.z - _p0.z) < 0.15 && bot.entity.onGround) break } }
        bot.setControlState('forward', false); bot.setControlState('jump', false); bot.setControlState('sprint', false)
        let ok = bot.entity.position.y > beforeY + 0.5
        log('[staircase escape]', dx, dz, 'ok=', ok, posStr())
        if (!ok) { // AUDIT1025 head-clip fallback: dig low step, walk in horizontally
          let underDrop = -1; let underFluid = false
          for (let gy = p.y - 1; gy >= p.y - 5; gy--) { const gb = bot.blockAt(p.offset(dx, gy - p.y, dz)); if (gb && (gb.name === 'water' || gb.name === 'lava')) { underFluid = true; break } if (gb && gb.boundingBox === 'block') { underDrop = p.y - (gy + 1); break } }
          const fb = stairFallbackDecision({ jumpOk: ok, lowName: low.name, underFluid, underDrop })
          if (fb === 'digLowWalk') {
            const beforePos = bot.entity.position.clone()
            log('[staircase escape fallback] jump failed (head clip?), dig low', low.name, p.offset(dx, 0, dz).toString(), 'and walk in horizontally underDrop=', underDrop, posStr())
            await digPos(p.offset(dx, 0, dz), ['iron_pickaxe', 'stone_pickaxe', 'stone_axe'], { enclosedEscape: true })
            await lookAtSmooth(p.offset(dx + 0.5, 0.5, dz + 0.5))
            bot.setControlState('forward', true); bot.setControlState('sprint', true)
            for (let _w = 0; _w < 14; _w++) { await sleep(100); if (Math.hypot(bot.entity.position.x - beforePos.x, bot.entity.position.z - beforePos.z) > 0.7) break } // INPLACE_JUMP_V1 stop at arrival
            bot.setControlState('forward', false); bot.setControlState('sprint', false)
            const moved = Math.hypot(bot.entity.position.x - beforePos.x, bot.entity.position.z - beforePos.z)
            ok = moved > 0.7
            log('[staircase escape fallback]', dx, dz, 'moved=', moved.toFixed(2), 'ok=', ok, posStr())
          } else log('[staircase escape fallback] skipped', dx, dz, fb, 'low=', low.name, posStr())
        }
        if (ok) { done = true; gainedSteps++; pref = [dx, dz]; globalThis.__stairPref = pref; globalThis.__stairPrefAt = Date.now(); break }
      }
    }
    if (!done) { log('[stair escape] No dry direction to dig (adjacent water/lava in all directions or no stairs); do not dig into a water pit; hand off to pillaring up/sealing in place and waiting', posStr()); break } // audit1455
    if (gainedSteps > 0 && typeof hasRoofAbove === 'function' && !hasRoofAbove()) break // AUDIT1025: sky reached (was y>=72, false inside mountains)
  }
  return stairUpSucceeded(gainedSteps)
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
            if (await gotoNear(new Vec3(cx, gy + 1, cz), 0, 12000) && Math.hypot(bot.entity.position.x - p.x, bot.entity.position.z - p.z) > 0.8) { log('[pillar-top descent] walked to adjacent ground drop=', drop, posStr()); stepped = true }
          }
          break
        }
      }
      if (stepped) break
    }
    if (stepped) return true
    const below = bot.blockAt(p.offset(0, -1, 0)); const below2 = bot.blockAt(p.offset(0, -2, 0))
    if (!below || !['cobblestone','dirt','stone','andesite','granite','diorite','gravel'].includes(below.name)) { log('[pillar-top descent] block underfoot is not pillar block', below?.name, posStr()); return startY - bot.entity.position.y >= 2 }
    if (!below2 || below2.boundingBox !== 'block') { log('[pillar-top descent] Next block down is not solid; do not dig', below2?.name, posStr()); return startY - bot.entity.position.y >= 2 }
    const beforeY = bot.entity.position.y
    log('[pillar-top descent] digging underfoot', below.name, 'at', p.offset(0, -1, 0).toString(), posStr())
    if (!await digPos(p.offset(0, -1, 0), ['iron_pickaxe','stone_pickaxe','wooden_pickaxe','stone_axe'])) { log('[pillar-top descent] digging failed', posStr()); return startY - bot.entity.position.y >= 2 }
    await sleep(600)
    if (bot.entity.position.y > beforeY - 0.5) { log('[pillar-top descent] Did not descend', posStr()); return startY - bot.entity.position.y >= 2 }
  }
  return startY - bot.entity.position.y >= 2
}
async function unstuckMove () {
  // 審計0555 P1:黃昏 tod10001 封洞 sheltered=true 後,isNight 門檻12500 未到,主迴圈 solid>=3 判定被困,
  // unstuckMove 挖穿封牆/樹葉柱高迎夜(22:02-22:04 UTC)。黃昏/夜晚封閉=庇護不是被困,不挖出;黎明 tod>23500 才脫困。
  { const _r = nightRisk()
    if (duskShelterHold() && !physicallyInWater() && isEnclosedNow()) { if (Date.now() - (globalThis.__escGuardLogAt || 0) > 30000) { globalThis.__escGuardLogAt = Date.now(); log('[manual escape] Dusk approaching mob-spawn/mob-spawn darkness: sealed counts as shelter; do not dig out tod=', _r.tod, _r.level, 'Seconds to mob spawn=', _r.secondsToSpawn, posStr()) } await sleep(4000); return false } } // audit1625死亡#44; audit0155緊迴圈退避
  // audit0155死亡#55:ensureSurfaceAccess脫困失敗備案走unstuckMove,同樣封閉+敵貼近+低血不挖出,防備案繞過等待守衛
  { const _hU = nearestHostile(9); if (_hU && isEnclosedNow() && bot.health <= 14) { const _dU = bot.entity.position.distanceTo(_hU.position); if (_dU > 2.5 && _dU <= 9) { log('[manual escape] Enemy close inside sealed area; do not dig out', _hU.name, _dU.toFixed(1), 'blocks hp=', bot.health.toFixed(1)); await sleep(3000); return false } } } // 審計0835:舊版無條件夜間拒絕,樹冠重生digInNow呼叫下降被擋(樹冠非封閉庇護)瞬間失敗連死#29-31;只有真封閉才不挖出
  // 審計0525 P1:地表開闊(頭頂淨空、四面非封閉、腳下實心)時explore失敗觸發手動脫困柱高到y74再摔落hp8.5->4.5。
  // 開闊地表不是困住:不挖路/不柱高,水平換方向移動即可;低血尤其禁止柱高後跳下。
  { // 審計1255:高處柱頂先沿柱下降,openSurface水平移動落差>3全跳過會永遠回false擋住下降分支
    const _pp = bot.entity.position.floored(); const _below = bot.blockAt(_pp.offset(0, -1, 0))
    if (outdoorWorkOk() && _pp.y >= 68 && _below && ['cobblestone','dirt'].includes(_below.name)) {
      let _maxDrop = 0
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { for (let gy = _pp.y; gy > _pp.y - 16; gy--) { const gb = bot.blockAt(new Vec3(_pp.x + dx, gy, _pp.z + dz)); if (gb?.boundingBox === 'block') { _maxDrop = Math.max(_maxDrop, _pp.y - (gy + 1)); break } } }
      if (_maxDrop > 3) { log('[manual unstuck] high on pillar top, descend along pillar first maxDrop=', _maxDrop, posStr()); if (await pillarDigDown()) { log('[manual escape success] Pillar-top descent', posStr()); return true } }
    }
  }
  {
    const pp = bot.entity.position.floored()
    const roof = bot.blockAt(pp.offset(0, 2, 0)); const roof3 = bot.blockAt(pp.offset(0, 3, 0))
    const belowB = bot.blockAt(pp.offset(0, -1, 0))
    const sides = [[1,0],[-1,0],[0,1],[0,-1]].filter(([dx, dz]) => bot.blockAt(pp.offset(dx, 0, dz))?.boundingBox === 'block' || bot.blockAt(pp.offset(dx, 1, dz))?.boundingBox === 'block').length
    const openSurface = pp.y >= 60 && belowB?.boundingBox === 'block' && !belowB.name.endsWith('_leaves') && roof?.boundingBox !== 'block' && roof3?.boundingBox !== 'block' && sides <= 2 && !physicallyInWater()
    if (openSurface) {
      log('[manual escape] open surface, do not pillar up, move horizontally in another direction hp=', bot.health.toFixed(1), posStr())
      const startO = bot.entity.position.clone()
      for (const [dx, dz] of [[8,0],[-8,0],[0,8],[0,-8],[6,6],[-6,-6]]) {
        const tx = Math.floor(startO.x) + dx; const tz = Math.floor(startO.z) + dz
        let gy = null
        for (let y = Math.floor(startO.y) + 3; y > startO.y - 6; y--) { const gb = bot.blockAt(new Vec3(tx, y, tz)); if (gb?.boundingBox === 'block') { gy = y; break } }
        if (gy === null || Math.abs(gy + 1 - startO.y) > 3) continue // 落差>3不去,防摔傷
        if (await gotoNear(new Vec3(tx, gy + 1, tz), 2, 20000) && bot.entity.position.distanceTo(startO) > 3) { log('[manual escape success] Open surface horizontal move', posStr()); return true }
      }
      log('[manual unstuck] horizontal movement on open surface failed, not pillaring up, returning to main task to change target', posStr())
      return false
    }
  }
  // 審計0025 P0:樹冠上 y74 舊式 y>=71 瞬間假成功被驗證改判失敗,從未嘗試下降;returnBase No path 夜間困樹冠
  const below0 = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
  // 審計0055 P0:鵝卵石平台y79困30分鐘,腳下非樹葉不進下降模式,通用挖路goto瞬間假成功149次;白天高處(y>=68)一律先找地面下降
  if (below0 && (below0.name.endsWith('_leaves') || below0.name.endsWith('_log') || (outdoorWorkOk() && bot.entity.position.y >= 68))) {
    log('[manual unstuck] high-place descent mode, underfoot', below0.name, posStr())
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
      log('[manual escape] descend canopy target ground', c.x, c.y, c.z, 'distance', c.d.toFixed(0), 'height difference', c.drop.toFixed(0))
      try { bot.pathfinder.movements.canDig = true } catch {}
      const okD = await gotoNear(new Vec3(c.x, c.y, c.z), 2, 30000)
      try { bot.pathfinder.movements.canDig = false } catch {}
      const nb = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
      if (okD && nb && !nb.name.endsWith('_leaves')) { log('[manual escape success] Descended from tree canopy to ground', posStr()); return true }
    }
    log('[manual unstuck] high-place descent failed', posStr(), 'Candidate', cands.length)
    // audit0955 P1:重生樹冠birch_leaves y73,goto地面全No path,空背包砍樹/探索連敗困約5分鐘。
    // goto下不去就挖腳下樹葉/樹幹逐格下降(每格落差1),直到腳下非樹葉/樹幹或挖不動。
    if (below0.name.endsWith('_leaves') || below0.name.endsWith('_log')) {
      for (let _i = 0; _i < 8; _i++) {
        const _ppD = bot.entity.position.floored(); const _belD = bot.blockAt(_ppD.offset(0, -1, 0))
        if (!_belD || !(_belD.name.endsWith('_leaves') || _belD.name.endsWith('_log'))) { log('[manual unstuck succeeded] dug through canopy down to non-canopy ground', _belD?.name, posStr()); return true }
        const _yD = bot.entity.position.y
        log('[manual escape] dig canopy underfoot to descend', _belD.name, posStr())
        if (!await digPos(_ppD.offset(0, -1, 0), ['stone_axe', 'wooden_axe', 'iron_axe'])) break
        await sleep(700)
        if (bot.entity.position.y > _yD - 0.5) { log('[manual escape] Dug tree canopy, did not descend', posStr()); break }
      }
      const _belF = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
      if (_belF && !_belF.name.endsWith('_leaves') && !_belF.name.endsWith('_log')) return true
      return false // 樹冠仍下不去留在原地等規劃;平台無候選續走通用脫困
    }
  }
  const digStart = bot.entity.position.clone()
  { // STAIR_RETURN_V1: walk the existing staircase back to the mine
    // entrance before digging a new one (canDig=false: no new digging).
    const _sr = stairReturnDecision({ pos: bot.entity.position, entrance: memory.mineEntrance, now: Date.now(), lastFailKey: globalThis.__stairReturnFailKey, lastFailAt: globalThis.__stairReturnFailAt })
    if (_sr.tryWalk) {
      const ent = memory.mineEntrance
      log('[manual unstuck] STAIR_RETURN_V1 walk existing staircase to mine entrance', ent.x, ent.y, ent.z, 'dy=', _sr.dy.toFixed(0), 'horiz=', _sr.horiz.toFixed(0), posStr())
      let _prevDig = null
      try { _prevDig = bot.pathfinder.movements.canDig; bot.pathfinder.movements.canDig = false } catch {}
      const _y0 = bot.entity.position.y
      const _okWalk = await gotoNear(new Vec3(ent.x, ent.y, ent.z), 2, 45000).catch(() => false)
      try { if (_prevDig !== null) bot.pathfinder.movements.canDig = _prevDig } catch {}
      const _gained = bot.entity.position.y - _y0
      log('[manual unstuck] STAIR_RETURN_V1 walk result ok=', _okWalk, 'gainedY=', _gained.toFixed(1), posStr())
      const _distEnt = bot.entity.position.distanceTo(new Vec3(ent.x, ent.y, ent.z))
      if (stairReturnWalkSucceeded({ ok: _okWalk, gainedY: _gained, distToEntrance: _distEnt })) { log('[manual escape success] STAIR_RETURN_V1 walked existing staircase up', posStr()); return true }
      log('[manual unstuck] STAIR_RETURN_V1 walk made no real progress (ok=', _okWalk, 'gainedY=', _gained.toFixed(1), 'distEnt=', _distEnt.toFixed(1), '), cooldown + fall back to digging', posStr())
      globalThis.__stairReturnFailKey = _sr.key; globalThis.__stairReturnFailAt = Date.now()
    } else if (memory.mineEntrance) log('[manual unstuck] STAIR_RETURN_V1 skip walk-back', _sr.reason, posStr())
  }
  log('[manual escape] pathfinder dig path back to surface', posStr())
  try {
    const mv = bot.pathfinder.movements
    const prevDig = mv.canDig
    mv.canDig = true; mv.scafoldingBlocks = []
    const _dryDir = [[1,0],[-1,0],[0,1],[0,-1]].find(([dx, dz]) => !stairDirFluid(bot.entity.position.floored(), dx, dz)) // audit1455:挖路方向先避相鄰水/熔岩
    if (!_dryDir) { log('[manual escape] Water/lava adjacent in all directions, skip pathfinder digging, do not dig into water pit', posStr()); throw new Error('all-directions-fluid') }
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
    if (!target) { log('[manual unstuck] no sky-visible surface pillar in four directions, skipping pathfinder goto, direct stairs', posStr()); throw new Error('no-surface-column') }
    const ok = await gotoNear(target, 2, 12000)
    mv.canDig = prevDig
    log('[manual escape] Path-digging result', ok, posStr())
    if (ok && bot.entity.position.distanceTo(digStart) > 3) return true
    if (ok) log('[manual escape] Digging path falsely succeeded (position unchanged), continue stairs/pillar up', posStr()) // 審計0055:平台上gotoNear 50ms回true位置不變,連環假成功
  } catch (e) { log('[manual unstuck dig-path failed]', e.message); try { bot.pathfinder.movements.canDig = false } catch {} }
  log('[manual unstuck] VERTICAL_CHOICE_V1 ranked vertical escape', posStr())
  let _vPillared = false
  { const _v = await runVerticalUp(6, { urgency: 0.4, horizontal: 2 })
    if (_v.gainedY > 0.5 && _v.method !== 'pillar') { log('[manual escape success] vertical', _v.method, 'gainedY=', _v.gainedY.toFixed(1), posStr()); return true }
    _vPillared = _v.method === 'pillar' && _v.gainedY > 0.5 } // pillared: fall through to safe-descent handling, do not pillar again
  if (bot.health < 10) log('[manual escape] low HP hp=', bot.health.toFixed(1), 'After pillaring up, never jump straight down; descend via stairs/water/drop <=3')
  { const _rp = bot.entity.position.floored(); const _roof = bot.blockAt(_rp.offset(0, 2, 0)); const _roof3 = bot.blockAt(_rp.offset(0, 3, 0))
    if (_roof?.boundingBox !== 'block' && _roof3?.boundingBox !== 'block' && bot.entity.position.y >= 62) { log('[manual escape] Daylight visible; do not pillar up (prevent pillaring from y67 to y73 and being unable to get down)', posStr()); return bot.entity.position.distanceTo(digStart) > 3 } } // 審計1255
  if (_vPillared || await pillarUp(6)) {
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
    if (bot.entity.position.distanceTo(start) > 3) { log('[manual escape success] Safe descent/move after pillaring up hp=', bot.health.toFixed(1), posStr()); return true }
    log('[manual escape] No safe descent point after pillaring up; dig down along pillar hp=', bot.health.toFixed(1), posStr())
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
    // INPLACE_JUMP_V1: blind 2.2s forward+jump+sprint held against a wall is
    // literal in-place jumping; jump only with head clearance, poll progress,
    // abort this direction when stuck instead of hopping for the full hold.
    bot.setControlState('jump', bot.blockAt(bot.entity.position.floored().offset(0, 2, 0))?.boundingBox !== 'block')
    bot.setControlState('sprint', true)
    { const _t0 = Date.now(); const _p0 = bot.entity.position.clone()
      while (Date.now() - _t0 < 2200) { await sleep(150)
        if (bot.entity.position.distanceTo(start) > 3) break
        if (Date.now() - _t0 > 750 && Math.hypot(bot.entity.position.x - _p0.x, bot.entity.position.z - _p0.z) < 0.15 && bot.entity.onGround) { log('[manual escape] INPLACE_JUMP_V1 stuck against wall, stop jumping this direction', posStr()); break } } }
    bot.setControlState('forward', false)
    bot.setControlState('jump', false)
    bot.setControlState('sprint', false)
    if (bot.entity.position.distanceTo(start) > 3) { log('[manual escape success]', posStr()); return true }
  }
  log('[manual escape failed]', posStr())
  return false
}


// EXPLORE_DEPRIORITIZE_V1(2026-12-15使用者:bot很愛探索周遭,改掉):explore降為最低優先填充。
// filler=純探索:熟食>=4、hp/food健康、白天充足、工具齊、已知基地/箱子可回、無主線待辦才允許,限距限時含回程預算。
// relocate=定向換區找食物/羊/樹/石(主線子步驟,非探索目標):仍限距、避水崖、低血夜間禁止,不漂移。
function exploreGateDecision (s) { // NO_THRESHOLD:探索/換區門全刪,回傳風險資訊供評分
  const risks = []
  if (s.inWater) risks.push('In water')
  if (s.mustShelter) risks.push('Spawn darkness')
  if (s.hostileNear) risks.push('Hostile approaching')
  if (s.hp < 12) risks.push('hp' + Math.round(s.hp))
  if (s.food < 10) risks.push('Satiety' + s.food)
  if (s.cooked < 2) risks.push('Cooked food' + s.cooked)
  if (!s.anchorKnown) risks.push('no anchor')
  return { ok: true, blockers: [], risks, maxDist: 64, purpose: s.purpose || 'filler' }
}
function exploreGateSnapshot (purpose, toolsExempt) {
  const r = nightRisk(); const reserve = foodReserve(); const anchor = beginnerAnchor()
  const bed = inv().some(i => i.name.endsWith('_bed')) || !!memory.bed
  const chest = has('chest') || !!memory.chest
  const mainlinePending = []
  if (reserve.carryCooked < 4) mainlinePending.push('Food')
  if (!bed) mainlinePending.push('Bed')
  if (!(memory.starterBase && memory.starterBase.done)) mainlinePending.push('Base')
  if (!chest) mainlinePending.push('Chest')
  if (!ironGearDone()) mainlinePending.push('Iron')
  if (needsStorage()) mainlinePending.push('store')
  return { purpose, toolsExempt: !!toolsExempt, cooked: reserve.carryCooked, hp: bot.health, food: bot.food,
    secondsToSpawn: r.secondsToSpawn, mustShelter: !!(r.mustShelter && (r.surfaceSpawn || r.leadWindow || r.deepDark)),
    hasStoneTools: has('stone_pickaxe') && ['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)), // BOLD:石鎬+任一武器
    hasWeapon: ['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)),
    anchorKnown: !!anchor.pos, anchorDist: anchor.dist ?? 999, mainlinePending,
    hostileNear: !!nearestHostile(12), inWater: physicallyInWater() }
}
function exploreGate (purpose = 'filler', reason = '', toolsExempt = false) {
  const dec = exploreGateDecision(exploreGateSnapshot(purpose, toolsExempt))
  if (dec.risks.length && Date.now() - (globalThis.__exploreGateLogAt || 0) > 30000) { globalThis.__exploreGateLogAt = Date.now(); log('[explore judgment] NO_THRESHOLD', purpose, reason, 'Risk info:', dec.risks.join(';')) }
  return dec
}
// BED_OPPORTUNISTIC_V1+ENV_SCORE_V1(2026-12-15使用者:找羊很久浪費時間,應隨環境判斷):
// 床價值=重生點+睡覺跳夜,但封閉庇護+火把可過夜,床不是開局阻塞項。
// 只有羊<=32格順手/同色羊毛>=3/已有床物品/村莊床<=32格才做床;禁止遠征找羊、禁止為床停下食物/基地/鐵。
function bedOpportunityDecision (s) { // NO_THRESHOLD:床門刪除,距離/羊毛只供評分
  if (s.hasBed) return { ok: false, done: true, reason: 'Already have bed/respawn point' }
  const via = s.bedItem ? 'bedItem' : s.woolSameColor >= 3 ? 'wool' : s.villageBedDist <= 48 ? 'villageBed' : 'sheep'
  return { ok: true, via, reason: 'NO_THRESHOLD bed opportunity info: sheep' + (s.sheepDist >= 999 ? 'Not seen' : Math.round(s.sheepDist) + ' blocks') + ' wool' + s.woolSameColor + ' village bed' + (s.villageBedDist >= 999 ? 'Not seen' : Math.round(s.villageBedDist) + ' blocks') }
}
function envTaskScoreDecision (s) {
  const outdoorPenalty = (s.secondsToSpawn < 300 ? 40 : 0) + (s.hp < 12 ? 30 : 0) + (s.hostileDist <= 12 ? 50 : 0) + (s.inWater ? 60 : 0)
  const bed = bedOpportunityDecision(s)
  const rows = [
    { id: 'collectFood', score: (s.cooked < 4 ? 60 : s.cooked < 8 ? 35 : 5) + (s.animalsDist <= 32 ? 20 : 0) + (s.rawFood > 0 ? 25 : 0) + (s.farm ? 15 : 0) - outdoorPenalty, reason: 'Cooked food' + s.cooked + '/8 animals' + (s.animalsDist >= 999 ? 'none' : Math.round(s.animalsDist) + ' blocks') },
    { id: 'starterBase', score: s.homeBuild ? s.homeBuild.score : ((s.starterDone ? -20 : 40) + (s.buildOk ? 20 : -30) - outdoorPenalty), reason: s.homeBuild ? ('house-building tradeoff:' + s.homeBuild.reason) : (s.starterDone ? 'Base complete' : 'Small base unfinished') }, // HOME_BUILD_V1
    { id: 'chestStore', score: (s.needsStorage ? 45 : 0) + (s.chestKnown ? 10 : 0) + (s.reserve ? s.reserve.depositScore : 0), reason: s.reserve ? ('Material prep chest-storage adjustment' + s.reserve.depositScore + ' ' + s.reserve.summary) : (s.needsStorage ? 'Deposit surplus supplies in chest' : 'no storage pressure') }, // RESERVE_STOCK_V1
    { id: 'respawnChest', score: s.respawnChest ? s.respawnChest.score : 0, reason: s.respawnChest ? s.respawnChest.reason : 'respawn anchor not learned' }, // RESPAWN_CHEST_V1
    { id: 'mineIron', score: (s.ironDone ? -20 : s.ironReady ? 65 : 15) + (s.ironDist <= 24 ? 25 : 0) + (s.reserve ? s.reserve.items.iron.score * 0.5 : 0) - outdoorPenalty, reason: s.reserve ? ('Iron material prep' + s.reserve.items.iron.total + '/' + s.reserve.items.iron.effTarget) : (s.ironDone ? 'Iron gear complete' : 'Iron shield/iron armor main line') }, // RESERVE_STOCK_V1
    { id: 'mineStone', score: (s.reserve ? s.reserve.items.stone.score : 0) - outdoorPenalty, reason: s.reserve ? ('Stone material prep' + s.reserve.items.stone.total + '/' + s.reserve.items.stone.effTarget) : 'Stone' }, // RESERVE_STOCK_V1
    { id: 'craftTorches', score: (s.reserve ? s.reserve.items.torch.score * 0.8 : 0) - outdoorPenalty * 0.5, reason: s.reserve ? ('Torch material prep' + s.reserve.items.torch.total + '/' + s.reserve.items.torch.effTarget) : 'torch' }, // RESERVE_STOCK_V1
    { id: 'mineCoal', score: (s.torches < 8 ? 35 : 0) + (s.reserve ? s.reserve.items.coal.score * 0.7 : 0) - outdoorPenalty, reason: s.reserve ? ('Coal supplies' + s.reserve.items.coal.total + '/' + s.reserve.items.coal.effTarget + ' torch' + s.torches) : 'torch' + s.torches }, // RESERVE_STOCK_V1
    { id: 'gatherWood', score: (s.planks < 8 ? 30 : 5) + (s.reserve ? s.reserve.items.wood.score * 0.8 : 0) - outdoorPenalty, reason: s.reserve ? ('Wood material prep' + s.reserve.items.wood.total + '/' + s.reserve.items.wood.effTarget + ' planks' + s.planks) : 'Planks' + s.planks }, // RESERVE_STOCK_V1
    { id: 'getWoolBed', score: bed.done ? -20 : bedHomeDecision(s).score, reason: bedHomeDecision(s).reason }, // BED_HOME_V1
    { id: 'explore', score: 20 - outdoorPenalty, reason: 'NO_THRESHOLD exploration scoring participation' }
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
  log('[bed placement] record respawn bed', JSON.stringify(bed), 'Source', source || 'placed', 'places.bed synced')
  return bed
}
function bedHomeDecision (s) { // 純函式:候選評分取最高,成本連續計入不設門檻
  const risks = []
  if (s.inWater) risks.push('In water')
  if (s.hostileDist <= 12) risks.push('Hostile' + Math.round(s.hostileDist) + ' blocks')
  if (s.hp <= 8) risks.push('hp' + Math.round(s.hp))
  if (s.secondsToSpawn < 180) risks.push('from mob spawning' + Math.round(s.secondsToSpawn) + 's')
  if (s.hasPlacedBed) return { action: 'done', score: 100, risks, candidates: [], reason: 'Already have placed bed/respawn point' }
  const riskPenalty = (s.inWater ? 45 : 0) + (s.hostileDist <= 12 ? (12 - s.hostileDist) * 3 : 0) + (s.hp <= 8 ? 18 : 0)
  const anchors = (s.anchors || []).map(a => {
    const travelSec = a.dist / 4 // 步行/疾跑混合約4格/s,只是成本估計
    const duskPenalty = s.isNight ? Math.min(30, a.dist * 0.25) : Math.max(0, travelSec + 30 - s.secondsToSpawn) * 0.5
    return { ...a, score: Math.round(a.value - a.dist * 0.55 - duskPenalty - riskPenalty * 0.5) }
  }).sort((a, b) => b.score - a.score)
  const best = anchors[0] || null
  const cand = []
  if (s.bedItem && best) cand.push({ action: 'place_at_anchor', anchorKind: best.kind, anchorDist: best.dist, score: best.score, reason: 'Have bed item, return to' + best.kind + '(' + best.dist + 'blocks) place to set respawn' })
  if (s.bedItem) cand.push({ action: 'sleep_here', score: Math.round((s.isNight ? 72 : 24) - riskPenalty), reason: s.isNight ? 'place bed in place at night, sleep to skip night' : 'Place bed in daytime to set respawn (when base too far/risk high)' })
  if (!s.bedItem && s.woolSameColor >= 3 && best) cand.push({ action: 'craft_then_place', anchorKind: best.kind, anchorDist: best.dist, score: best.score - 4, reason: 'Same-color wool' + s.woolSameColor + 'After crafting bed return' + best.kind + 'Place' })
  if (!s.bedItem && s.woolSameColor >= 3) cand.push({ action: 'craft_then_place', anchorKind: null, anchorDist: null, score: Math.round((s.isNight ? 66 : 34) - riskPenalty), reason: 'Same-color wool crafts bed, place on spot' })
  if (!s.bedItem && s.villageBedDist < 999) cand.push({ action: 'village_bed', mode: s.isNight ? 'sleep' : (best ? 'carry_home' : 'use_in_place'),
    score: Math.round(68 - s.villageBedDist * 0.7 - riskPenalty * 0.5), reason: 'village bed en route' + Math.round(s.villageBedDist) + 'blocks:' + (s.isNight ? 'Sleep first to set respawn' : best ? 'Dig up and bring back to base to place' : 'Set respawn record on the spot') })
  if (!s.bedItem && s.woolSameColor < 3 && s.sheepDist < 999) cand.push({ action: 'sheep_opportunistic', score: Math.round(52 - s.sheepDist * 0.55 - riskPenalty * 0.5),
    reason: 'Opportunistic sheep' + Math.round(s.sheepDist) + ' blocks (if far, loses scoring to food/base, no expedition)' })
  cand.push({ action: 'defer', score: Math.round(28 + (s.cooked < 4 ? 14 : 0) + (s.hp <= 8 ? 10 : 0)), reason: 'food/base/survival first, bed opportunity later (cooked food' + s.cooked + ')' })
  cand.sort((a, b) => b.score - a.score)
  const top = cand[0]
  return { ...top, risks, candidates: cand, anchors, reason: top.reason + (risks.length ? ' risk:' + risks.join(';') : '') }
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
      await withTimeout(bot.sleep(bedBlock), 15000, 'Place bed and sleep')
      for (let i = 0; i < 24 && isNight(); i++) await sleep(1000)
      log('[bed placement] sleep in bed complete time=', bot.time && bot.time.timeOfDay, 'Respawn point=', JSON.stringify(memory.bed))
      return !isNight()
    }
    await lookAtSmooth(bedBlock.position.offset(0.5, 0.4, 0.5))
    await bot.activateBlock(bedBlock) // 白天使用床:設定重生點(不睡覺)
    log('[bed placement] Right-click bed by day to set respawn point', JSON.stringify(memory.bed))
    return true
  } catch (e) { log('[bed placement] Sleep/set respawn failed (bed recorded, sleep next night)', e.message); return false }
}
async function placeBedAtAnchor (anchor) { // 回 starterBase/home/base 安放;失敗回false交權衡改就地/延後
  const bedItem = inv().find(i => i.name.endsWith('_bed'))
  if (!bedItem || !anchor) return false
  const a = new Vec3(anchor.pos.x, anchor.pos.y, anchor.pos.z)
  setGoal('Return' + anchor.kind + 'Place bed to set respawn')
  log('[bed placement] Go to', anchor.kind, a.toString(), 'Distance', Math.round(bot.entity.position.distanceTo(a)), 'Bed=', bedItem.name)
  await gotoNear(a, 2, Math.max(30000, Math.min(150000, bot.entity.position.distanceTo(a) * 1500)))
  if (bot.entity.position.distanceTo(a) > 10) { log('[bed placement] not arrived', anchor.kind, 'Remaining distance', Math.round(bot.entity.position.distanceTo(a))); return false }
  const spots = anchor.kind === 'starterBase'
    ? [[-1, 0], [-1, -1], [0, -1], [1, 0], [-1, 1], [0, 1], [1, 1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, -1]]
  for (const [dx, dz] of spots) {
    const t = a.offset(dx, 0, dz)
    const cur = bot.blockAt(t)
    if (cur && cur.name.endsWith('_bed')) { log('[bed placement]', anchor.kind, 'Already have bed', t.toString()); return setRespawnByBed(cur, 'anchor:' + anchor.kind) || !!memory.bed }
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
  log('[bed placement]', anchor.kind, 'No nearby cell to place bed/placement failed, keep bed item and weigh again')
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
    log('[bed placement decision]', context || '', dec.action, 'Score', dec.score, dec.reason,
      'Candidate', dec.candidates.map(c => c.action + ':' + c.score).join(','))
    if (dec.action === 'done') return true
    if (dec.action === 'defer') { globalThis.__policyCancel = true; return false }
    if (dec.action === 'craft_then_place' && !snap.bedItem) {
      await ensureBasics() // 同色羊毛3+木板3合成床(ensureBasics既有配方路徑)
      if (!inv().some(i => i.name.endsWith('_bed'))) { log('[bed placement] wool bed crafting failed (missing planks/crafting table), replenishing materials first'); globalThis.__bedHomeFailUntil = Date.now() + 120000; globalThis.__policyCancel = true; return false }
      continue // 下一輪重新權衡安放位置
    }
    if (dec.action === 'place_at_anchor' || dec.action === 'craft_then_place') {
      const anchor = dec.anchors && dec.anchors.find(a => a.kind === dec.anchorKind)
      if (anchor && await placeBedAtAnchor(anchor)) return true
      if (isNight() && await placeBedBeside('anchor-fallback-night')) return true
      log('[bed placement] failed to place back at base, keep bed item and weigh later (do not randomly place a daytime bed on the spot)')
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
      setGoal('opportunistically get village bed when passing')
      await gotoNear(vt, 2, 60000)
      const vb = bot.blockAt(vt)
      if (!vb || !vb.name.endsWith('_bed')) { log('[bed placement] Village bed no longer there', vt.toString()); globalThis.__policyCancel = true; return false }
      if (dec.mode === 'carry_home') {
        const okDig = await digBlock(vb, ['iron_axe', 'stone_axe', 'wooden_axe', 'iron_pickaxe', 'stone_pickaxe'])
        if (okDig) { await collectDrops(8); log('[bed placement] dig up village bed and take it, beds carried=', inv().filter(i => i.name.endsWith('_bed')).length); continue }
        log('[bed placement] failed to mine village bed, setting respawn record in place instead')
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
  if (!s.hasPick) risks.push('Without pickaxe, stone mining is slow/ore drops nothing')
  if (!s.enclosed) risks.push('Unsealed surface')
  if (s.hostileDist <= 6) risks.push('Hostile near')
  if (s.inWater || s.oxygen < 18) risks.push('in water/low oxygen')
  if (s.hp <= 2) risks.push('hp extremely low')
  const full = s.hp >= 8 && (s.food >= 4 || s.cooked >= 1 || s.hp >= 14)
  return { ok: true, mode: full ? 'full' : 'cautious', blockers: [], risks, maxDepthBelowAnchor: 16, maxTunnelDist: 32, budgetMin: 12, reason: 'NO_THRESHOLD night digging judged by agent, risk:' + (risks.join(';') || 'none') }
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
  if (s.hp <= 8) risks.push('hp low')
  if (s.inWater && s.oxygen <= 12) risks.push('Low oxygen')
  if (s.creeperDist < 10) risks.push('creeper nearby')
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
  if (s.done) return { action: 'done', score: 100, candidates: [], missing: [], reason: 'home complete: walls, roof, door, and furniture done, maintain chest/farm/bed' }
  const missing = []
  if (!s.walls) missing.push('Wall' + (s.wallsSolid ?? '?') + '/46')
  if (!s.roof) missing.push('Roof' + (s.roofSolid ?? '?') + '/25')
  if (!s.door) missing.push('door')
  if (!s.table) missing.push('Crafting table')
  if (!s.furnace) missing.push('furnace')
  if (!s.chest) missing.push('Chest')
  if (!s.bed) missing.push('Bed')
  if (!s.torch) missing.push('torch')
  if (!s.farm) missing.push('Farm')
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
    { action: 'build_home', score: buildScore, reason: 'Return to site to continue building missing parts:' + (missing.join('、') || 'wrap-up') + ' distance' + Math.round(s.siteDist ?? 999) + ' blocks building materials' + (s.materials || 0) },
    { action: 'gather_materials', score: gatherScore, reason: 'Prepare building/door materials first, then return to site; building materials' + (s.materials || 0) },
    { action: 'food_first', score: foodScore, reason: 'food first: cooked food' + s.cooked + ' hunger' + s.food },
    { action: 'defer', score: deferScore, reason: 'Risk/night defer construction, shelter or survive first' }
  ].sort((a, b) => b.score - a.score)
  const top = cand[0]
  return { ...top, candidates: cand, missing, stage: s.stage || null,
    reason: top.reason + ' | home value' + Math.round(value) + ' travel cost' + Math.round(travel) + ' risk' + Math.round(risk) }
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
    log('[food zone change] plains direction best score', best ? best.score : '?', 'Angle', best ? Math.round(best.a * 180 / Math.PI) : '?')
    return best && best.score > 0 ? best.a : null
  } catch { return null }
}
async function explore (dist = 24, preferAng = null, purpose = 'relocate', toolsExempt = false) {
  throwIfWaterEmergency('explore') // WATER_PREEMPT_V1: never start/continue exploring while drowning
  { const _g = exploreGate(purpose, 'explore()', toolsExempt); log('[explore] NO_THRESHOLD', purpose, 'distance', dist, 'risk:', _g.risks.join(';') || 'none') }
  // NO_THRESHOLD:探索夜間/回程限距門刪除
  // NO_THRESHOLD:低血探索門刪除
  if (bot.health < 8) { // 審計2155 P0死鎖:hp3.4/food17無食物,探索被禁→找不到樹/食物→永遠不回血,原地3秒一輪空轉。白天無敵對時改短距離謹慎探索找樹/食物
    if (nearestHostile(16)) { log('[explore cancelled] low HP and hostile approaching hp=' + bot.health.toFixed(1)); return false }
    const cap = bot.health < 4 ? 12 : 20; if (dist > cap) { log('[low-HP cautious explore] hp=' + bot.health.toFixed(1), 'Distance limit' + cap); dist = cap }
  }
  const todE = bot.time ? bot.time.timeOfDay : 6000
  const bedDistE = memory.bed ? bot.entity.position.distanceTo(new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)) : 0
  let towardBedAng = null
  if (nightRisk().level === 'dusk' && bedDistE > 40) { // 黃昏光照安全可續作,但離床遠只朝床方向短距移動,保留回程預留
    towardBedAng = Math.atan2(memory.bed.z - bot.entity.position.z, memory.bed.x - bot.entity.position.x)
    if (dist > 24) dist = 24
    log('[explore] Afternoon leave bed', Math.round(bedDistE), 'blocks, move toward bed instead', dist, 'blocks, do not travel far')
  }
  if (todE > 7000 && nightRisk().secondsToSpawn < 300 && bedDistE > 56 && dist > 20) { log('[explore] <5 minutes to mob spawning and far from bed; distance cap 20'); dist = 20 }
  setGoal(purpose === 'filler' ? 'short-range exploration (living circle established)' : 'Targeted area switch to find resources') // EXPLORE_DEPRIORITIZE_V1:不再以探索周遭為目標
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
      const _sb = memory.shoreBlacklist; const shoreBad = shoreExploreBad(tx, tz, p.x, p.z, _sb, Date.now()) // AUDIT0055:剛上岸亦擋,只准遠離黑名單方向
      if (shoreBad) log('[explore avoid shore blacklist] Target near shore-landing blacklist', _sb.x, _sb.z, 'Change direction')
      if (cliff) log('[explore avoid cliff/steep rise] target ground y=' + groundY, 'Own y=' + p.y.toFixed(0), 'hp=' + bot.health.toFixed(1), 'Change direction')
      if (wet) log('[explore avoid water] Target/midpoint column has', wet, 'hp=' + bot.health.toFixed(1), 'Change direction; do not enter water')
      dirBad = cliff || !!wet || shoreBad
      if (!dirBad && !recentExplorePts.some(q => Math.hypot(q.x - tx, q.z - tz) < dist * 0.7)) { dirBad = false; break }
      if (!dirBad && tries === 5) { dirBad = false; break } // 只有近期點重疊:用最後已檢查方向,不用未檢查的下一方向
      dirBad = true
      ang += Math.PI / 3
    }
    if (dirBad && dist > 10) { dist = Math.max(8, Math.ceil(dist / 2)); log('[explore avoid water/cliff] All directions poor, distance shortened to', dist, 'retry') }
  }
  if (dirBad) log('[explore] NO_THRESHOLD surrounding water/cliff info')
  lastExploreAng = ang
  recentExplorePts.push({ x: p.x, z: p.z }); if (recentExplorePts.length > 6) recentExplorePts.shift()
  const x = Math.floor(p.x + Math.cos(ang) * dist)
  const z = Math.floor(p.z + Math.sin(ang) * dist)
  log('[explore] Go to', x, z)
  const startPos = p.clone()
  // audit1055 P1:45-55格單一GoalNearXZ pathfinder常Took to long決定路徑失敗,explore移動3.8<30零進展且pending四任務輪轉;改16格分段waypoint,每段重查水/敵對/反射,段移動<2格即停換向
  const segmentedExploreGoto = async (angUse, distUse) => {
    const fx = bot.entity.position.x + Math.cos(angUse) * distUse; const fz = bot.entity.position.z + Math.sin(angUse) * distUse
    let guard = 0
    while (guard++ < 6) {
      throwIfWaterEmergency('explore-segment') // WATER_PREEMPT_V1
      const dx = fx - bot.entity.position.x; const dz = fz - bot.entity.position.z; const rem = Math.hypot(dx, dz)
      if (rem <= 4) break
      const seg = Math.min(16, rem); const wx = Math.floor(bot.entity.position.x + dx / rem * seg); const wz = Math.floor(bot.entity.position.z + dz / rem * seg)
      { let _wetSeg = wetColumn(wx, wz); if (!_wetSeg) { const _sx = bot.entity.position.x, _sz = bot.entity.position.z; for (let _i = 1; _i < 3 && !_wetSeg; _i++) _wetSeg = wetColumn(_sx + (wx - _sx) * _i / 3, _sz + (wz - _sz) * _i / 3) } if (_wetSeg) { log('[explore segments] Water along waypoint; stopping segment', wx, wz, _wetSeg); break } } // audit1255死亡#67
      const segStart = bot.entity.position.clone()
      await goto(new goals.GoalNearXZ(wx, wz, 3), exploreGotoMs(seg), `Explore move (${wx}, ${Math.floor(bot.entity.position.y)}, ${wz})`)
      let segMoved = bot.entity.position.distanceTo(segStart)
      log('[explore segments] waypoint', wx, wz, 'segment move', segMoved.toFixed(1), 'Remaining', Math.max(0, rem - seg).toFixed(1))
      if (segMoved < 2 && !reflexBusy && !digInBusy && !nearestHostile(8)) { // SURVIVAL_B_V1:直向No path(崖/水碗)改±60度側繞12格,不直接判探索失敗進熔斷
        for (const da of [Math.PI / 3, -Math.PI / 3]) {
          const a0 = Math.atan2(dz, dx) + da; const sx = Math.floor(bot.entity.position.x + Math.cos(a0) * 12); const sz = Math.floor(bot.entity.position.z + Math.sin(a0) * 12)
          if (wetColumn(sx, sz)) continue
          log('[explore segmented] straight path blocked, detour sideways', sx, sz)
          await goto(new goals.GoalNearXZ(sx, sz, 3), exploreGotoMs(12), `Explore-move (${sx}, ${Math.floor(bot.entity.position.y)}, ${sz})`)
          segMoved = bot.entity.position.distanceTo(segStart)
          log('[explore segments] Side-detour segment movement', segMoved.toFixed(1))
          if (segMoved >= 4) break
        }
      }
      if (segMoved < 2 || reflexBusy || digInBusy || nearestHostile(8)) break
    }
  }
  // 審計0855 P1:goto熔斷以label為鍵,「探索移動」無座標→一個方向失敗2次毒化所有方向90s,
  // 之後每次explore瞬間跳過移動0.0格再計失敗+手動脫困亂走(00:54-00:57連環)。label帶座標,goto內已量化4格共用同區熔斷
  await segmentedExploreGoto(ang, dist)
  if (nearestHostile(8)) log('[explore] NO_THRESHOLD hostile near, combat reflex handles it')
  let moved = bot.entity.position.distanceTo(startPos)
  const needMoved0 = Math.max(4, dist * 0.55)
  if (moved < needMoved0 && towardBedAng === null && bot.health >= 8 && outdoorWorkOk()) { // 審計0925:朝床移動不足不換120度遠離床
    // 第一方向無路徑/逾時:換120度再試一次,不直接判失敗進熔斷
    const ang2 = ang + Math.PI * 2 / 3
    const x2 = Math.floor(bot.entity.position.x + Math.cos(ang2) * dist)
    const z2 = Math.floor(bot.entity.position.z + Math.sin(ang2) * dist)
    if (wetColumn(x2, z2)) { log('[explore avoid water] second direction target column has water, do not turn into water'); }
    else {
    log('[explore] Insufficient movement in first direction', moved.toFixed(1), 'Change direction to go', x2, z2)
    lastExploreAng = ang2
    await segmentedExploreGoto(ang2, dist)
    moved = bot.entity.position.distanceTo(startPos)
    }
  }
  log('[exploration] actual movement', moved.toFixed(1), ' blocks')
  const needMoved = Math.max(4, dist * 0.55) // 審計2355:門檻依距離比例,低血cap12移動9.6格是真進展不是失敗
  if (moved < needMoved) { log('[exploration failed] insufficient movement', moved.toFixed(1), '<', needMoved.toFixed(1)); if (moved < 3) await unstuckMove(); return false } // 移動>=3格不挖路脫困(地表挖路goto失敗循環)
  if (nightRisk().mustShelter) { log('[explore] Spawn risk has arrived, skip looking around, hand to main loop to seal hole immediately', posStr()); stateLog('explore complete'); return true } // audit1525:舊版goto後環顧/scan約49秒地表暴露
  // 環顧四周，讓直播畫面看得到風景
  for (let i = 0; i < 4; i++) {
    const yaw = bot.entity.yaw + Math.PI / 2
    busyLooking = true
    try { await bot.look(yaw, -0.05, false) } catch {}
    busyLooking = false
    await sleep(900)
  }
  scanVillage()
  stateLog('explore complete')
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
  if (bot.food < 18 || bot.health < 16) { if (await eatIfNeeded()) return 'Eat' } // 審計2225:無食物時 eatIfNeeded 回 false 仍回報進食,副任務永遠卡同一項不環顧/整理
  const tasks = ['opportunistic gathering', 'organize inventory', 'Place torch', 'Craft supplies', 'Look around alert', 'Equip gear'] // OPPORTUNISTIC_COLLECT_V1 等待間隙順手採集
  for (let k = 0; k < tasks.length; k++) {
    const t = tasks[(sideTaskIdx + k) % tasks.length]
    try {
      if (t === 'opportunistic gathering') { sideTaskIdx++; if (await opportunisticCollect('Wait gap:' + label)) return t; continue }
      if (t === 'organize inventory') {
        if (bot.currentWindow) continue
        sideTaskIdx++; await mergeStacks(); await organizeHotbar(); return t
      }
      if (t === 'Place torch') {
        sideTaskIdx++
        if (await placeTorchIfDark(true)) return t
        continue
      }
      if (t === 'Craft supplies') {
        if (bot.currentWindow) continue
        sideTaskIdx++
        if (count('torch') < 8 && (has('coal') || has('charcoal')) && has('stick')) { if (await craft('torch', 1, null)) return 'Craft torches' }
        if (count('stick') < 12 && countAny(PLANKS) >= 2) { if (await craft('stick', 1, null)) return 'craft sticks' }
        const logName = LOGS.find(n => has(n))
        if (logName && countAny(PLANKS) < 16) { const plank = logName.replace(/_(log|wood|stem|hyphae)$/, '_planks'); if (await craft(plank, 1, null)) return 'Craft planks' }
        continue
      }
      if (t === 'Equip gear') {
        if (bot.currentWindow) continue // 互斥:視窗開啟不動裝備槽
        sideTaskIdx++; const changed = await equipBestArmor(); if (changed) return t; continue
      }
      if (t === 'Look around alert') {
        sideTaskIdx++
        const drops = Object.values(bot.entities).some(e => e.name === 'item' && e.position && bot.entity.position.distanceTo(e.position) < 6 && !isDiscardedDrop(e)) // DISCARD_ROADSIDE_V1
        if (drops) { await collectDrops(6); return 'pick up nearby drops' }
        busyLooking = true
        try { await bot.look(bot.entity.yaw + 1.2, -0.03, false) } catch {}
        busyLooking = false
        const h = nearestHostile(20)
        log('[parallel wait]', label, 'Look around alert', h ? `Found ${h.name} distance ${bot.entity.position.distanceTo(h.position).toFixed(1)}` : 'Surroundings safe')
        return t
      }
    } catch (e) { log('[parallel wait] Side task failed', t, e.message); return t }
  }
  return 'no subtask'
}
async function productiveWait (ms, label) {
  if (nightExposed() && nightTradeoff().choice !== 'continue') { log('[night tradeoff] productiveWait cancelled, agent chooses shelter, dig in and seal first', label, nightTradeoff().reason); await digInNow('productiveWait night tradeoff shelter'); return } // NIGHT_TRADEOFF_V1
  if (inProductiveWait || ms < 1200) { await sleep(ms); return }
  inProductiveWait = true
  const deadline = Date.now() + ms
  try {
    while (Date.now() < deadline - 300) {
      const h = nearestHostile(12)
      if (h) { log('[parallel wait]', label, 'Hostile approaching', h.name, 'Abort waiting; hand off to reflex layer'); break }
      const remain = deadline - Date.now()
      const did = await withTimeout(sideTaskWhileWaiting(label), Math.min(6000, Math.max(1500, remain)), 'Wait for subtask').catch(e => 'subtask timeout')
      log('[parallel wait]', label, 'subtask=' + did, 'About remaining' + Math.max(0, Math.round((deadline - Date.now()) / 1000)) + 's')
      const left = deadline - Date.now()
      if (left > 300) await sleep(Math.min(800, left))
    }
  } finally { inProductiveWait = false }
}
// FOOD_CHAIN_V2:食物鏈決策純函式(可單測)。順序是資訊排序不是門檻:熔爐遺留產出>生食烹飪>小麥麵包>動物>空農場收種子重種>有作物農場>採集/釣魚
function foodSourcePlan (i = {}) {
  const plan = []
  if (i.pendingFurnace) plan.push('retrieveFurnace')
  if ((i.raw || 0) > 0) plan.push('cook')
  if ((i.wheat || 0) >= 3) plan.push('bread')
  if ((i.animals || 0) > 0 || (i.knownAnimals || 0) > 0) plan.push('hunt')
  if (i.farm && i.farmEmpty && (i.seeds || 0) === 0 && (i.wheat || 0) < 3) plan.push('seedsReseed')
  else if (i.farm) plan.push('farmCycle')
  else plan.push('seedsFarmStart')
  plan.push('forage')
  if (i.canFish) plan.push('fish')
  return plan
}
function farmEmptyDecision (i = {}) { // 無成熟/未成熟作物且無種子無小麥=空田,重跑harvest永遠0
  return !i.mature && !i.immature && !(i.seeds > 0) && !(i.wheat >= 3)
}
// FOOD_CHAIN_V2:熔爐放料後記錄位置/產出,被反射中斷/死亡/重啟後必回來取,不讓牛肉爛在野外熔爐(2026-12-16 02:42 beefx3實證)
async function retrievePendingFurnace () {
  const pf = memory.pendingFurnace
  if (!pf || pf.x == null) return false
  const pos = new Vec3(pf.x, pf.y, pf.z)
  const dist = bot.entity.position.distanceTo(pos)
  if (dist > 96) { log('[furnace retrieval deferred] pending furnace', Math.round(dist), 'blocks away', pf.cooked || '', 'record kept for return trip'); return false }
  const before = countAny(COOKED_FOODS) + countAny(RAW_FOOD_ITEMS)
  try {
    if (dist > 4) await gotoNear(pos, 2, 30000)
    const fb = bot.blockAt(pos)
    if (!fb || fb.name !== 'furnace') { log('[furnace retrieval] furnace gone at', pos.toString(), 'clearing record'); memory.pendingFurnace = null; saveMemory(); return false }
    await lookAtSmooth(pos.offset(0.5, 0.5, 0.5))
    const f = await withTimeout(bot.openFurnace(fb), 10000, 'open pending furnace')
    try { await f.takeOutput() } catch {}
    try { if (f.inputItem && f.inputItem()) await f.takeInput() } catch {}
    try { if (f.fuelItem && f.fuelItem()) await f.takeFuel() } catch {}
    try { f.close() } catch {}
    const gained = countAny(COOKED_FOODS) + countAny(RAW_FOOD_ITEMS) - before
    log('[furnace retrieval]', pf.raw || '', '->', pf.cooked || '', 'at', pos.toString(), 'food increment', gained, 'cooked carried', countAny(COOKED_FOODS))
    memory.pendingFurnace = null; saveMemory()
    return gained > 0
  } catch (e) { log('[furnace retrieval failed]', e.message, 'record kept'); return false }
}
// 熔爐等待：放料後關視窗，冶煉在背景進行，等待期做副任務，每約10秒重開取產出
async function furnaceWait (furnaceBlock, outputName, before, maxCycles, label, expected = 1) { // FOOD_CHAIN_V2等滿烹飪時間取產出
  const target = before + Math.max(1, expected)
  const deadline = Date.now() + Math.max(1, expected) * 10000 + 3000
  while (Date.now() < deadline && count(outputName) < target) {
    try { if (bot.currentWindow) await bot.closeWindow(bot.currentWindow) } catch {}
    // 分段睡眠吸收反射中斷,不做副任務(副任務曾吃掉待煮生食/合成中斷燒完等待週期,5秒棄產出實證)
    const sliceEnd = Math.min(deadline, Date.now() + 2000)
    while (Date.now() < sliceEnd) {
      try { await sleep(Math.min(500, sliceEnd - Date.now())) } catch (e) {
        if (e.message === 'MINDCRAFT_REFLEX_INTERRUPT' && !nearestHostile(10) && !eyeInWater()) { globalThis.__policyCancel = false; continue }
        throw e
      }
    }
    if (nearestHostile(10)) { log('[furnace wait] Hostile approaching, leave furnace first, pending record kept'); break }
    try {
      const f = await withTimeout(bot.openFurnace(furnaceBlock), 10000, 'Reopen furnace to take output')
      try { await f.takeOutput() } catch {}
      try { f.close() } catch {}
    } catch (e) { log('[furnace output retrieval failed]', label, e.message); break }
  }
  log('[furnace output]', label, outputName, before, '->', count(outputName), 'goal', target)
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
  await retrievePendingFurnace() // FOOD_CHAIN_V2先取遺留產出
  if (!countAny(RAW_FOOD_ITEMS)) return countAny(COOKED_FOODS) > 0
  // FOOD_CHAIN_V2:只直接合熔爐,不跑ensureBasics全套合成鏈(實證65秒合火把/鎬/斧/劍/門,天黑被中斷牛肉留熔爐)
  if (!has('furnace') && !findBlocks(['furnace'], 6, 4).length && countAny(['cobblestone','cobbled_deepslate']) >= 8) { const _t = await ensureTable(); if (_t) await craft('furnace', 1, _t); log('[cooking] crafted furnace directly, furnace=', count('furnace')) }
  if (!has('furnace') && !findBlocks(['furnace'], 6, 4).length) { const _cb = countAny(['cobblestone', 'cobbled_deepslate']); log('[cooking prerequisite] no furnace and cobblestone', _cb + '/8, mine stone first to make a furnace, then cook, not counted as failure audit2225'); globalThis.__policyCancel = true; lastFailureReason = 'Missing furnace prerequisite: cobblestone' + _cb + '/8,mineStone first to restock furnace'; return false }
  if (!chooseFuel(1)[0]) { log('[cooking prerequisite] No usable fuel; policy defers without counting as failure; first replenish wood/coal or eat raw directly per raw-food utility RAW_EAT_V1'); globalThis.__policyCancel = true; lastFailureReason = 'Missing fuel prerequisite: first gatherWood/mineCoal to replenish fuel, or eat raw food directly when hungry'; return false }
  const cookedBefore = countAny(COOKED_FOODS); const rawBefore = countAny(RAW_FOOD_ITEMS)
  setGoal('Cook all raw food into cooked food')
  const p = bot.entity.position.floored()
  let furnaceBlock = findBlocks(['furnace'], 6, 4).map(pt => bot.blockAt(pt)).find(Boolean)
  let placedFurnace = false
  if (!furnaceBlock) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (await placeAt(p.offset(dx, 0, dz), 'furnace')) { furnaceBlock = bot.blockAt(p.offset(dx, 0, dz)); placedFurnace = true; break }
    }
  }
  if (!furnaceBlock) { // AUDIT0725:封閉1x1庇護四面實心無處放熔爐,0s失敗x54洗版熔斷;環境延後不計失敗
    if (Date.now() - (globalThis.__smeltNoPlaceLogAt || 0) > 60000) { globalThis.__smeltNoPlaceLogAt = Date.now(); log('[smelting deferred] no adjacent cell to place furnace (sealed/enclosed), defer until space opens', posStr()) }
    globalThis.__policyCancel = true; return false }
  memory.furnacePlaced = true; saveMemory()
  try {
    await gotoNear(furnaceBlock.position, 2, 20000)
    for (const raw of Object.keys(RAW_MEATS)) {
      while (count(raw) > 0) {
        const batch = Math.min(8, count(raw))
        const [fuelName, fuelCount] = chooseFuel(batch)
        if (!fuelName || fuelCount <= 0) { log('[cooking stop batch] Insufficient fuel', raw, 'Remaining', count(raw)); break }
        const cookedName = RAW_MEATS[raw]; const before = count(cookedName)
        await lookAtSmooth(furnaceBlock.position.offset(0.5, 0.5, 0.5))
        const furnace = await withTimeout(bot.openFurnace(furnaceBlock), 10000, 'open furnace')
        await furnace.putFuel(item(fuelName).type, null, fuelCount)
        await furnace.putInput(item(raw).type, null, batch)
        memory.pendingFurnace = { x: furnaceBlock.position.x, y: furnaceBlock.position.y, z: furnaceBlock.position.z, raw, cooked: cookedName, batch, at: new Date().toISOString() }; saveMemory() // FOOD_CHAIN_V2
        log('[cooking batch]', raw, 'x' + batch, 'Fuel', fuelName, 'x' + fuelCount, '->', cookedName)
        await furnaceWait(furnaceBlock, cookedName, before, batch + 3, 'Cooking wait', batch)
        if (count(cookedName) > before) { memory.pendingFurnace = null; saveMemory() }
        if (count(cookedName) <= before) { log('[cooking batch produced nothing yet, pending furnace recorded for retrieval]', raw, JSON.stringify(memory.pendingFurnace)); break }
        if (nearestHostile(10)) break
      }
      if (nearestHostile(10)) break
    }
  } catch (e) { log('[cooking failed]', e.message, memory.pendingFurnace ? 'pending furnace kept for retrieval ' + JSON.stringify(memory.pendingFurnace) : '') }
  // FOOD_CHAIN_V2:熔爐內還有食物不挖掉熔爐棄產出
  if (placedFurnace && !memory.pendingFurnace) { const fb = bot.blockAt(furnaceBlock.position); if (fb && fb.name === 'furnace') { await digBlock(fb, ['stone_pickaxe','wooden_pickaxe','iron_pickaxe']); await collectDrops(8) } }
  const r = foodReserve()
  log('[cooking income]', 'Raw food', rawBefore, '->', countAny(RAW_FOOD_ITEMS), 'Cooked food', cookedBefore, '->', countAny(COOKED_FOODS), 'Carried', r.carryCooked + '/8', 'Chest', r.chestCooked + '/16')
  return countAny(COOKED_FOODS) > cookedBefore
}

async function placeBedAndSleep () {
  const bedItem = inv().find(i => i.name.endsWith('_bed'))
  const placed = findBlocks(['white_bed','red_bed','blue_bed','yellow_bed','black_bed','brown_bed','cyan_bed','gray_bed','green_bed','light_blue_bed','light_gray_bed','lime_bed','magenta_bed','orange_bed','pink_bed','purple_bed'], 16, 4)
  let bedBlock = placed.length ? bot.blockAt(placed[0]) : null
  if (!bedBlock && bedItem && !memory.bed) { // BED_HOME_V1:夜間也先權衡回基地安放,評分贏才繞路
    const _bh = bedHomeInfo()
    log('[bed placement decision] night', _bh.action, _bh.score, _bh.reason)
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
    // AUDIT0125死亡#100:執行權衡選擇——刷怪窗/lead且權衡未選sleep(sleep=-999床太遠)不遠征回床,回false交呼叫端就地封洞
    try { const _rBed = nightRisk(); const _ntBed = _rBed.nightTradeoff || nightTradeoff(_rBed); if (!returnBedTravelDecision(_ntBed.choice, !!(_rBed.surfaceSpawn || _rBed.leadWindow))) { log('[return to bed deferred] tradeoff choice=', _ntBed.choice, 'sleep utility=', _ntBed.utilities && _ntBed.utilities.sleep, 'bed distance', Math.round(bot.entity.position.distanceTo(bedPos)), 'hp', bot.health.toFixed(1), 'seal in place instead AUDIT0125'); return false } } catch {}
    // NIGHT_TRADEOFF_V1:床距/hp已進權衡,選睡床就執行,不再用距離門檻二次否決
    if (bot.entity.position.distanceTo(bedPos) < 160) {
      log('[return to bed] agent tradeoff chooses sleep in bed, bed distance', bot.entity.position.distanceTo(bedPos).toFixed(0), 'hp', bot.health.toFixed(1))
      setGoal('return to bed to sleep')
      // AUDIT0155死亡#102:95格一次goto最長114s,途中權衡17:46:10翻continue/17:46:30翻shelter也不中止,爬山到y99 hp9->0被殭屍殺;改15s分段,每段重評當下權衡,翻離sleep就中止回false交呼叫端就地封洞
      const _bedDeadline = Date.now() + Math.max(20000, Math.min(120000, bot.entity.position.distanceTo(bedPos) * 1200))
      let _noProgress = 0
      try {
        while (bot.health > 0 && Date.now() < _bedDeadline) {
          const _distBefore = bot.entity.position.distanceTo(bedPos)
          let _choice = 'sleep'; let _spawnRisk = false
          try { const _rSeg = nightRisk(); const _ntSeg = _rSeg.nightTradeoff || nightTradeoff(_rSeg); _choice = _ntSeg.choice; _spawnRisk = !!(_rSeg.surfaceSpawn || _rSeg.leadWindow) } catch {}
          const _seg = returnBedSegmentDecision(_choice, _spawnRisk, _distBefore, _noProgress)
          if (_seg === 'arrived') break
          if (_seg !== 'continue') { log('[return to bed aborted]', _seg, 'tradeoff choice=', _choice, 'bed distance', Math.round(_distBefore), 'hp', bot.health.toFixed(1), 'seal in place instead AUDIT0155'); return false }
          bot.setControlState('sprint', true)
          await gotoNear(bedPos, 2, Math.min(15000, Math.max(3000, _bedDeadline - Date.now())))
          const _distAfter = bot.entity.position.distanceTo(bedPos)
          _noProgress = _distAfter < _distBefore - 1 ? 0 : _noProgress + 1
        }
      } finally { try { bot.setControlState('sprint', false) } catch {} }
      const b = bot.blockAt(bedPos)
      if (b && b.name.endsWith('_bed') && bot.entity.position.distanceTo(bedPos) <= 6) bedBlock = b
    }
  }
  if (!bedBlock) return false
  setGoal('Sleep in bed to skip night')
  try {
    await gotoNear(bedBlock.position, 2, 20000)
    await withTimeout(bot.sleep(bedBlock), 15000, 'sleep')
    // 驗證真的睡著並跳到天亮，怪物在附近會失敗不能誤報
    for (let i = 0; i < 24 && isNight(); i++) {
      if (!bot.isSleeping && i > 2 && bot.time && bot.time.timeOfDay > 6000) throw new Error('did not stay asleep')
      await sleep(1000)
    }
    if (isNight()) throw new Error('Sleep did not skip night')
    recordBed(bedBlock.position, 'sleep')
    log('[slept in bed] Respawn point set', bedBlock.position.toString(), 'time=', bot.time?.timeOfDay)
    sheltered = false
    return true
  } catch (e) { log('[sleep in bed failed]', e.message); sheltered = false; return false }
}

// Voyager mineThreeIronOre/mineFiveCoalOre 改寫到我們的 digBlock/findBlocks 介面（1.21.4 含 deepslate 變體）
async function mineOre (oreNames, dropName, target) {
  if (!countAny(['wooden_pickaxe','stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'])) { log('[mining cancelled] No pickaxe; do not explore for ore; craft tools first', dropName); return false }
  if (dropName === 'raw_iron') foodGateLog('mineOre') // NO_THRESHOLD
  setGoal(`Mine ${dropName} (target ${target})`)
  let fails = 0
  const gen0 = taskGeneration
  const oreDeadline = Date.now() + (dropName === 'raw_iron' ? 240000 : 180000) // IRON_STORAGE_V1:mineCoal曾吃492秒整天,礦任務限時
  while (count(dropName) < target && fails < 4 && (outdoorWorkOk() || nightCapability().tier >= 2) && bot.health > 0 && gen0 === taskGeneration && Date.now() < oreDeadline) {
    const pts = findBlocks(oreNames, 64, 32, true).filter(p => Math.abs(p.y - bot.entity.position.y) < 12)
    if (!pts.length) {
      if (dropName === 'raw_iron' && ironReady()) { log('[mine iron] No surface iron ore, staircase mine tunnel downward instead'); const okStair = await staircaseMine(); return okStair || count(dropName) > 0 } // IRON_STORAGE_V1:露天找不到不等於沒鐵
      log('[no surface ore found]', oreNames.join(','), 'Explore change zone'); const movedExplore = await explore(32, null, 'relocate'); if (!movedExplore) { log('[mining cancelled] Exploration cancelled by policy/terrain; do not retry in a chain', dropName); break } fails++; continue }
    const ok = await digBlock(bot.blockAt(pts[0]), ['iron_pickaxe', 'stone_pickaxe'])
    if (ok) { await collectDrops(12); fails = 0 } else fails++
    if (bot.health <= 8) break
  }
  stateLog('mineOre complete')
  return count(dropName) >= target
}

// Voyager smeltRawIron 改寫：通用冶煉（生鐵→鐵錠等），驗證產出進背包
async function smeltGeneric (inputName, outputName, maxCount = 8) {
  if (!has(inputName)) return false
  if (!has('furnace') && countAny(['cobblestone','cobbled_deepslate']) >= 8) await ensureBasics()
  if (!has('furnace') && !findBlocks(['furnace'], 6, 4).length) { const _cb = countAny(['cobblestone', 'cobbled_deepslate']); log('[smelting prerequisite] No furnace and cobblestone', _cb + '/8, mine stone first to make a furnace, then smelt, not counted as failure audit2225'); globalThis.__policyCancel = true; lastFailureReason = 'Missing furnace prerequisite: cobblestone' + _cb + '/8,mineStone first to restock furnace'; return false }
  const smeltBatch = Math.min(maxCount, count(inputName))
  const [fuelName, fuelCount] = chooseFuel(smeltBatch)
  if (!fuelName) return false
  setGoal(`Smelt ${inputName} → ${outputName}`)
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
    const furnace = await withTimeout(bot.openFurnace(furnaceBlock), 10000, 'open furnace')
    await furnace.putFuel(item(fuelName).type, null, fuelCount)
    await furnace.putInput(item(inputName).type, null, smeltBatch)
    await furnaceWait(furnaceBlock, outputName, before, smeltBatch + 4, 'Smelting wait', smeltBatch)
  } catch (e) { log('[smelting failed]', e.message); return false }
  log('[smelt]', inputName, '→', outputName, before, '→', count(outputName))
  if (placedFurnace) { const fb = bot.blockAt(furnaceBlock.position); if (fb && fb.name === 'furnace') await digBlock(fb, ['stone_pickaxe','wooden_pickaxe','iron_pickaxe']) }
  return count(outputName) > before
}

// Mindcraft modes.unstuck 改寫：被庇護所/地形封住時挖開一面牆離開，避免探索無路徑無限迴圈
async function escapeIfEnclosed () {
  if (duskShelterHold()) { if (isEnclosedNow()) { sheltered = true; if (Date.now() - (globalThis.__escGuardLogAt || 0) > 30000) { globalThis.__escGuardLogAt = Date.now(); log('[escape guard] dusk near mob spawn, sealed treated as shelter, do not dig out tod=', nightRisk().tod, 'Seconds to mob spawn=', nightRisk().secondsToSpawn) } await sleep(4000) } return false } // audit1625死亡#44; audit0155守衛瞬間回false被呼叫端緊迴圈重試,8秒洗版7723行+CPU空轉,加退避+log節流
  // audit0155死亡#55:天亮封閉庇護內殭屍3.7-5格在外,脫困挖石被挖掘警戒連續中止後挖開封頂,殭屍貼身1.7格hp10->0三秒死。
  // 封閉且敵在外(>2.5格)貼近(<=9)且低血/貼身時先封閉等待敵離開或天亮燒死,不挖出;敵已突破<=2.5不等待交戰鬥/脫困。
  if (isEnclosedNow() && bot.health > 0) {
    let _h = nearestHostile(9)
    if (_h) { const _d0 = bot.entity.position.distanceTo(_h.position)
      if (_d0 > 2.5) { // audit0325死亡#57:hp15骷髏5.7格舊門檻(hp<=14或<=5)放行挖出封閉庇護被射死;已封閉敵2.5-9格一律先等,不分血量
        log('[unstuck wait] enemy near inside sealed space, not digging out', _h.name, _d0.toFixed(1), 'blocks hp=', bot.health.toFixed(1), posStr())
        for (let _w = 0; _w < 10 && bot.health > 0; _w++) { await sleep(2500); _h = nearestHostile(9); if (!_h || bot.entity.position.distanceTo(_h.position) > 9) break; if (bot.entity.position.distanceTo(_h.position) <= 2.5) break }
        _h = nearestHostile(9)
        if (_h && bot.entity.position.distanceTo(_h.position) > 2.5 && bot.entity.position.distanceTo(_h.position) <= 9) {
          // audit0855:陰影骷髏白天不燒不走,無上限等待=死鎖(food只降)。同封閉點白天累計等待>180s改朝遠離敵方階梯挖出(敵側牆不拆);夜間仍等。
          const _escKey = bot.entity.position.floored().toString()
          if (globalThis.__escWaitKey !== _escKey) { globalThis.__escWaitKey = _escKey; globalThis.__escWaitSince = Date.now() }
          const _todE = bot.time ? bot.time.timeOfDay : 6000
          if (_todE < 10000 && Date.now() - (globalThis.__escWaitSince || Date.now()) > 180000) { log('[escape wait limit] daytime sealed wait>180s enemy still present', _h.name, bot.entity.position.distanceTo(_h.position).toFixed(1), ' blocks; dig stairs out away from enemy instead', posStr()) } else { sheltered = true; /* audit0325死亡#57同上 */ globalThis.__policyCancel = true; log('[escape wait] Enemy still close to shelter; stay sealed, do not dig out', _h.name, bot.entity.position.distanceTo(_h.position).toFixed(1), ' blocks'); return false }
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
  setGoal('Escape and leave sealed space')
  // 審計0355:舊版四面兩層挖8格(~30s)+跳350ms盲放柱高,淨上升約1格/分鐘,黃昏仍困y64。
  // 改斜上挖階梯 stairUp 為主(可靠),柱高 pillarStep 版為備案,不再四面亂挖。
  log('[escape] Sealed face', solid, 'Dig stairs diagonally up to escape', posStr())
  sheltered = false
  const skyClear = () => !hasRoofAbove() // audit2125:見天才算脫困,樹葉不擋
  for (let attempt = 0; attempt < 4 && !skyClear() && bot.health > 0; attempt++) {
    const _rE = nightRisk()
    if (duskShelterHold()) { log('[escape aborted] Mob-spawn risk/reserve time reached tod=', _rE.tod, _rE.level, 'Stay sealed overnight, do not dig out'); sheltered = isEnclosedNow(); return false }
    const beforeY = bot.entity.position.y
    // VERTICAL_CHOICE_V1: score stair-dig / pillar / placed-stair / dig-shaft
    // from live facts each attempt instead of fixed stair-first order
    await runVerticalUp(6, { abortAtDusk: true, urgency: 0.5, horizontal: 2 })
    if (skyClear()) break
    if (bot.entity.position.y <= beforeY + 0.5) { // audit1525:階梯瞄準天花板連環失敗+柱高1/32假成功困7分鐘;pathfinder挖路16秒成功,改優先備案
      if (attempt === 0 && await unstuckMove() && skyClear()) break
      if (!skyClear() && bot.entity.position.y <= beforeY + 0.5) break // 無進展不重跑多輪,交下個任務/天亮再試
    }
  }
  const escaped = skyClear() // audit2125:不封閉!=到地表,舊判式整天假成功
  log('[unstuck complete] skyClear=', skyClear(), 'escaped=', escaped, posStr())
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
  if ((!off || off.name !== 'shield') && has('shield')) { try { await bot.equip(item('shield'), 'off-hand'); off = bot.inventory.slots[45]; log('[combat v3] auto-equip shield before blocking') } catch {} }
  if (!off || off.name !== 'shield') return false
  if (handUseBusy) { log('[mutex] shield raise deferred, main hand in use=', handUseBusy); return false }
  offhandUse = { name: 'shield', purpose: 'Block', reason: 'Shield raised blocking' }
  handUseBusy = 'shieldRaise'
  try { bot.activateItem(true); await sleep(ms); bot.deactivateItem(); log('[technique-shield block] Raise shield', ms, 'ms'); return true } catch { return false } finally { if (handUseBusy === 'shieldRaise') handUseBusy = '' }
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
  if (!['fight','approachFight'].includes(dec.action) || dec.target !== h.name) { log('[combat survival] Refusing to engage', h.name, 'Judgment=', dec.action, dec.reason); return false }
  await equipBestArmor()
  await equipBest(weaponDecision(inv().map(i => i.name), { targetHp: 20, targetCount: hostilesWithin(8).length }).candidates.map(c => c.name)) // TOOL_KNOWLEDGE_V1 dps/sweep/shield-disable scored, not fixed sword-first; // COMBAT_TRY_V2 木劍/鎬也是武器 if (has('shield') && bot.inventory.slots[45]?.name !== 'shield') { try { await bot.equip(item('shield'), 'off-hand') } catch {} }
  const start = Date.now(); let hits = 0; let strafeDir = 1; let lastStrafe = 0; let lastHit = 0; let _stuckAt = 0; let _stuckPos = null; let _lastBoxedJumpAt = 0; const _hpStart = bot.health // INPLACE_JUMP_V1 boxed/wall-stuck jump cooldown // audit2125止損
  log('[skill-combat] Strafing cooldown, engage', h.name, 'hp=', bot.health.toFixed(1))
  while (Date.now() - start < 20000 && h.isValid && bot.health > 4) {
    if (_hpStart - bot.health >= 8 && hits <= 1) { log('[combat stop-loss] hp', _hpStart.toFixed(1), '->', bot.health.toFixed(1), 'Hits only', hits, 'below, win-rate model does not match reality, retreat and seal hole'); break } // audit2125 // COMBAT_WINCHANCE:判定勝算已決定迎戰,迴圈只守hp<=4底線(舊版hp>=14與判定hp>=10不一致,10-13血揮0下)
    if (hostilesWithin(16).length >= 3) { log('[combat odds] Third hostile approaching, re-estimate odds and retreat'); break } // 勝算模型已含怪數,2隻不自動放棄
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
    if (_mv.jump && bot.entity.onGround && (_mv.reason !== 'boxed-jump' || (Date.now() - _lastBoxedJumpAt > 2500 && bot.blockAt(bot.entity.position.floored().offset(0, 2, 0))?.boundingBox !== 'block'))) { if (_mv.reason === 'boxed-jump') _lastBoxedJumpAt = Date.now(); bot.setControlState('jump', true); setTimeout(() => { try { bot.setControlState('jump', false) } catch {} }, 180) } // INPLACE_JUMP_V1 boxed-in used to hop every loop iteration in place
    // 卡牆偵測:想移動但700ms位移<0.25=被方塊卡住,換橫移邊+跳+log,不站樁被打
    if (!_stuckAt || Date.now() - _stuckAt > 700) {
      if (_stuckPos && (_mv.forward || _mv.back || _mv.left || _mv.right) && bot.entity.position.distanceTo(_stuckPos) < 0.25 && bot.entity.onGround) {
        strafeDir = -strafeDir; if (Date.now() - _lastBoxedJumpAt > 1500) { _lastBoxedJumpAt = Date.now(); bot.setControlState('jump', true); setTimeout(() => { try { bot.setControlState('jump', false) } catch {} }, 200) } // INPLACE_JUMP_V1 wall-stuck jump at most every 1.5s
        log('[combat wall-stuck] insufficient displacement, jumping from other side clear=', JSON.stringify(_clear), 'mv=', _mv.reason, posStr())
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
  log('[skill-combat] End hit swings', hits, 'Target alive=', !!h.isValid, 'hp=', bot.health.toFixed(1))
  return hits > 0
}
// 搭橋潛行:蹲行防掉落、逐格放腳前方塊驗證、每4格回頭確認、方塊不足停
async function bridgeSneak (steps = 6, dir = null) {
  const blockName = ['cobblestone','cobbled_deepslate','dirt',...PLANKS].find(n => count(n) >= 1)
  if (!blockName) { log('[skill-bridge] no blocks'); return false }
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
        if (!await placeAt(target, blockName)) { log('[technique-bridging] Placement failed; stop', target.toString()); break }
        placed++
      }
      const before = bot.entity.position.clone()
      await gotoNear(target.offset(0.5, 1, 0.5), 0, 6000)
      if (bot.entity.position.distanceTo(before) < 0.5) { log('[technique-bridging] advance failed, stopping'); break }
      if ((i + 1) % 4 === 0) { await lookAtSmooth(before.offset(0, 1, 0)); log('[technique-bridging] Look back to confirm; paved', placed, 'Blocks remaining', count(blockName)) }
    }
  } finally { bot.setControlState('sneak', false) }
  log('[technique-bridging] finished placing blocks', placed, posStr())
  return placed > 0
}
// 挖掘安全守衛:不挖液體旁/沙礫支撐/正上方落沙,礦旁先堵液體
function miningGuard (pos) {
  for (const [dx,dy,dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,1,0]]) {
    const b = bot.blockAt(pos.offset(dx, dy, dz))
    if (b && ['lava','flowing_lava'].includes(b.name)) return 'lava nearby'
    if (b && ['water','flowing_water'].includes(b.name) && dy === 1) return 'Water above'
  }
  const above = bot.blockAt(pos.offset(0, 2, 0))
  if (above && ['sand','gravel','red_sand'].includes(above.name)) return 'sand/gravel above, prevent suffocation'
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
    saveMemory(); log('[technique-village] Record village', p.toString(), 'villager', villagers.length, 'workstation', stations.length, 'Bed', beds.length)
    return true
  }
  return false
}
// 打龍走位技能骨架(門檻嚴格,未齊裝備不執行):緩降+弓箭+水晶優先+側面砍頭,不床炸
async function dragonFight () {
  log('[technique-dragon fight] NO_THRESHOLD gear info: bow=', has('bow'), 'Arrows=', count('arrow'), 'Slow falling=', count('slow_falling_potion') + count('splash_potion'), 'hp=', bot.health, 'agent decides itself whether to fight')
  const crystals = Object.values(bot.entities).filter(e => e.name === 'end_crystal' && e.position)
  log('[technique-dragon fight] crystals first, target', crystals.length, ' crystals; shoot crystals first, then fight dragon; slash head from side when dragon perches')
  for (const c of crystals.slice(0, 10)) {
    await equipBest(['bow']); // NO_THRESHOLD await lookAtSmooth(c.position.offset(0, 0.5, 0))
    if (bot.hawkEye) { try { bot.hawkEye.autoAttack(c, 'bow'); await sleep(2500); bot.hawkEye.stop() } catch {} }
  }
  return true
}
// 紅石/農場自動化意識:農場照明圍欄檢查+小步驗證(先照明防刷怪再擴建)
async function farmAutomationCheck () {
  if (!memory.farm) { log('[skill-automation] No farm yet, build small farm to verify first'); return false }
  const f = new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)
  if (bot.entity.position.distanceTo(f) > 24) await gotoNear(f, 3, 30000)
  await placeTorchIfDark(true)
  const fences = findBlocks(PLANKS.map(n => n.replace('_planks','_fence')), 16, 32)
  log('[technique-automation] farm lighting topped up, fence count', fences.length, fences.length >= 12 ? 'Expandable' : 'Repair fence first to prevent trampling')
  return await farmCycle()
}

// ===== COMBAT_WINCHANCE_V1 勝算判斷取代硬門檻(2026-12-15使用者:不要技能門檻,agent自行判斷) =====
// 以擊殺時間 vs 被擊殺時間估勝算:武器DPS/命中率、怪血量/傷害/攻擊間隔、甲盾減傷、食物回血、怪數。
// 數值採 Normal 保守估計(Easy 實際更有利);苦力怕爆炸/終界使者傳送屬機制風險,不以DPS硬打。
const MOB_STATS = { zombie:{hp:20,dmg:3,interval:1.0}, husk:{hp:20,dmg:3,interval:1.0}, drowned:{hp:20,dmg:5,interval:2.0}, zombie_villager:{hp:20,dmg:3,interval:1.0}, spider:{hp:16,dmg:2,interval:0.8}, cave_spider:{hp:12,dmg:2,interval:0.8}, skeleton:{hp:20,dmg:3,interval:1.6}, stray:{hp:20,dmg:3,interval:1.6}, creeper:{hp:20,dmg:20,interval:1.5}, enderman:{hp:40,dmg:7,interval:1.0}, witch:{hp:26,dmg:4,interval:1.5}, pillager:{hp:24,dmg:4,interval:1.6} }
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
  const _stDelta = s.statusCombatDelta ?? (() => { try { return liveStatusDecision().combatDelta } catch { return 0 } })() // STATUS_KNOWLEDGE_V1 weakness/blindness vs strength/resistance/absorption
  const dps = (s.weaponDps || (s.weapon ? 5 : 1)) * 0.6 * Math.max(0.15, 1 + _stDelta) // audit2125校準:實測石劍4秒僅命中1下、殭屍約每秒打2.5,hp11.8勝算0.77迎戰→hp1.8;命中率折算0.6,滿血仍可試打、半血改拉距
  const ttk = mob.hp / Math.max(0.5, dps)
  const armorCut = Math.min(0.6, (s.armor || 0) * 0.12)
  const shieldCut = s.shield ? 0.45 : 0 // 冷卻期間舉盾擋下約半數近戰/箭
  const _weightedMobs = Math.max(1, (s.hostiles || []).reduce((a, x) => a + Math.exp(-Math.max(0, (x.d ?? 3) - 2) / 7), 0)) // NIGHT_FLEE_SURROUND_V1 遠怪不全額計入,近怪+圍攻方向計入
  const incoming = (mob.dmg / mob.interval) * 0.9 * (1 - armorCut) * (1 - shieldCut) * _weightedMobs * (1 + surroundScore(s.hostiles || []).angular * 0.35)
  const effectiveHp = Math.max(1, s.hp + Math.min(8, (s.cooked || 0) * 2) - ((s.statusHpDrainPerSec ?? (() => { try { return liveStatusDecision().hpDrainPerSec } catch { return 0 } })()) * 8)) // STATUS_KNOWLEDGE_V1 poison/wither/fire drain during fight; 有熟食可戰後/間隙回血
  const ttd = effectiveHp / Math.max(0.1, incoming)
  const ratio = ttd / Math.max(0.1, ttk)
  const chance = 1 / (1 + Math.exp(-2.2 * Math.log(ratio)))
  return { chance: +chance.toFixed(2), ttk: +ttk.toFixed(1), ttd: +ttd.toFixed(1), ratio: +ratio.toFixed(2) }
}
function combatDecision (s) { // COMBAT_TRY_V2:有武器遇單隻怪主動接近試打,不再被動等怪貼身
  const hs = (s.hostiles || []).filter(h => h.d < 24).sort((a, b) => a.d - b.d)
  if (!hs.length) return { action: 'none', reason: 'No hostiles' }
  const h = hs[0]
  const wc = combatWinChance(s, h)
  if (s.hp <= 4) return { action: s.nightExposed ? 'digIn' : 'fleeEat', target: h.name, winChance: wc.chance, reason: 'hp<=4 survival floor, retreat and eat, win chance' + wc.chance }
  if (h.name === 'creeper') return { action: h.d < 8 ? 'flee' : 'barrierFlee', target: h.name, winChance: wc.chance, reason: 'Creeper explosion mechanic risk, keep distance, no melee' }
  if (['enderman', 'witch'].includes(h.name)) return { action: 'flee', target: h.name, winChance: wc.chance, reason: h.name + 'High-risk mechanic (teleport/potion), win-rate model not applicable, retreat' }
  if (!s.weapon) return { action: h.d < 10 ? (s.nightExposed ? 'digIn' : 'flee') : 'watch', target: h.name, winChance: wc.chance, reason: 'COMBAT_TRY_V2 no weapon/tool, do not fight barehanded, make wooden/stone sword first' }
  if (Math.abs(h.dy || 0) >= 4 && h.d >= 6) return { action: 'watch', target: h.name, winChance: wc.chance, reason: 'height difference isolates, mobs cannot come down, not chasing' }
  const ranged = ['skeleton', 'stray', 'pillager', 'drowned'].includes(h.name) // COVER_FIRST_V1 death#105:trident drowned is ranged, not melee
  const surround = surroundScore(hs) // NIGHT_FLEE_SURROUND_V1
  if (surround.score >= 1.15) return { action: s.nightExposed && h.d < 6 ? 'digIn' : 'flee', target: h.name, winChance: wc.chance, surround, reason: 'Siege score' + surround.score + '(nearby mob' + surround.close + 'Directions dispersed' + surround.angular + ') do not engage; first break out of encirclement and handle one by one; win chance' + wc.chance }
  // audit1825死亡#75:木鎬當武器主動接近骷髏,勝算模型未含遠程接近暴露/地形跌水/低飽食,hp15.5跌水被溺屍殺全裝掉
  const realWeapon = /_(sword|axe)$/.test(s.weaponName || '')
  if (ranged && !realWeapon && !s.shield) return { action: h.d < 12 ? 'barrierFlee' : 'watch', target: h.name, winChance: wc.chance, reason: 'audit1825 ranged mob + only tools (' + (s.weaponName || 'tool') + ')no shield, do not actively approach, use cover to keep distance, make sword and shield first' }
  if (wc.chance < 0.4) return { action: ranged ? 'barrierFlee' : 'flee', target: h.name, winChance: wc.chance, reason: 'audit1825 win chance' + wc.chance + 'Too low, do not test-fight, kite and restock gear/food' }
  if (h.d >= 10 || (ranged && h.d >= 8)) {
    // NIGHT_FLEE_SURROUND_V1 主動試打是連續效用,不是有武器就衝:勝算/孤立程度/夜間暴露/圍攻/血食一起算。
    // 白天孤立單隻仍會試打學習;夜間刷怪地表+附近還有怪時效用自動低於觀察,不再為試打走進怪群。
    const isolation = Math.exp(-surround.score * 1.6)
    const approachUtility = wc.chance * 2.2 + isolation * 0.9 + Math.min(0.3, (s.hp - 10) * 0.03) - (s.nightExposed ? 0.55 : 0) - surround.score * 0.8
    if (approachUtility < 1.35) return { action: 'watch', target: h.name, winChance: wc.chance, surround, reason: 'Approach utility' + approachUtility.toFixed(2) + 'Below observation (win chance' + wc.chance + 'Isolated' + isolation.toFixed(2) + 'Siege' + surround.score + (s.nightExposed ? 'Night exposure' : '') + ') do not actively approach' + h.name }
    return { action: 'approachFight', target: h.name, winChance: wc.chance, surround, reason: 'COMBAT_TRY_V2 approach utility' + approachUtility.toFixed(2) + 'has weapon (' + (s.weaponName || 'tool') + ')try fighting isolated' + h.name + ',win rate' + wc.chance + '(kill' + wc.ttk + 's/survival' + wc.ttd + 's)', record: true }
  }
  return { action: 'fight', target: h.name, winChance: wc.chance, reason: 'COMBAT_TRY_V2 win chance' + wc.chance + '(kill' + wc.ttk + 's/survival' + wc.ttd + 's) agent trial-fight learning', record: true }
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
  log('[combat survival] Cover', h.name, 'Direction', dir.join(','), 'Established', placed, '/2')
  return placed >= 1
}
async function pillarEscape (h) {
  // 殭屍類墊高3格脫離近戰;蜘蛛會爬牆不用,骷髏會射不用
  if (countAny(['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS, ...LOGS, 'stone', 'andesite', 'diorite', 'granite']) < 3) return false // audit2125
  const y0 = bot.entity.position.y
  log('[combat survival] padding up to escape', h.name, posStr())
  await pillarUp(3)
  const ok = bot.entity.position.y > y0 + 2
  if (ok) { await eatIfNeeded(); log('[combat survival] Pillared up successfully; wait for mobs to disperse', posStr(), 'hp=', bot.health.toFixed(1)) }
  return ok
}

// FLEE_JUMP_V1 (danmaku arch 2026-12-16): flee loop jumped unconditionally
// every other step (i%2), so in a sealed shelter / flat ground it bunny-hopped
// against the wall (live: creeper 22.2 blocks, sprint escape moved 0.0).
// Jump only for a real need: wall-stuck displacement, or a 1-block step ahead
// with head clearance. Flat/blocked-head fleeing stays grounded.
function fleeJumpDecision (s = {}) {
  s = s || {}
  if (!s.onGround) return { jump: false, reason: 'airborne' }
  if (s.stuck) return { jump: true, reason: 'wall-stuck' }
  if (s.stepAhead && s.headClear) return { jump: true, reason: 'step-ahead' }
  return { jump: false, reason: 'flat-or-blocked' }
}
async function fleeOrFight () {
  if (!bot.entity || bot.health <= 0) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.clearControlStates() } catch {}; return false } // audit1455死亡#43:死後逃跑goto跑到逾時
  if (bot.vehicle) await dismountIfRiding('Dismount boat before fleeing') // 審計0655:船上之字逃跑移動0格被溺屍打死
  if (digInBusy) { await sleep(400); return true } // audit0725 P0:瞬間回true+mainLoop continue無sleep緊迴圈CPU100%餓死digIn timer,state/log凍結8分+;等待必須讓出event loop
  const hClose = nearestHostile(1.8)
  // 封閉空間內敵對在外：不逃跑洗迴圈（重啟後 sheltered 旗標遺失也要判斷）
  const pp = bot.entity.position.floored()
  let solidSides = 0
  for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const b = bot.blockAt(pp.offset(dx,0,dz)); const b2 = bot.blockAt(pp.offset(dx,1,dz)); if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solidSides++ }
  if (solidSides >= 3 && !hClose) { // NIGHT_TRADEOFF_V1:已被射擊/敵對貼近封牆是即時安全,不看背包分類 // 審計0825:洞內被骷髏3.1格隔開口射擊hp20->2.7
    const _recentDmg = Date.now() - (globalThis.__lastDamageAt || 0) < 12000 // audit0625死亡#61:封閉3面+1面缺口,骷髏7.7格射入hp16.5->0,canSeeEntity=false使舊版回false原地吃腐肉;剛受傷=射線存在,必封牆
    const hv = nearestHostile(_recentDmg ? 16 : 8); let vis = false; try { vis = hv && bot.canSeeEntity(hv) } catch {}
    if (hv) { const _hd = bot.entity.position.distanceTo(hv.position); if (!vis && _hd > 3 && !_recentDmg) { if (isNight()) sheltered = true; return false } if (Date.now() - (globalThis.__shelterBarrierAt || 0) < 10000 && (globalThis.__lastDamageAt || 0) <= (globalThis.__shelterBarrierAt || 0)) { await sleep(2000); return true } globalThis.__shelterBarrierAt = Date.now(); log('[shelter shot at/closed in on]', 'vis=', vis, hv.name, _hd.toFixed(1), ' blocks, building cover and sealing wall, not continuing to mine hp=', bot.health.toFixed(1), 'recentDmg=', _recentDmg); await placeBarrierToward(hv); await sealShelter(); await sleep(1000); return true } // audit0525:vis=false creeper7.8格隔牆仍觸發緊迴圈;不可見>3格且未受傷才不觸發,受傷後冷卻不擋重封
    if (isNight()) sheltered = true; return false }
  if (sheltered && !hClose) { const hv2 = nearestHostile(8); if (hv2) { if (Date.now() - (globalThis.__shelterBarrierAt || 0) < 10000) { await sleep(2000); return true } globalThis.__shelterBarrierAt = Date.now(); log('[shelter close] Hostile', hv2.name, bot.entity.position.distanceTo(hv2.position).toFixed(1), 'blocks,seal wall, do not wait idle'); await placeBarrierToward(hv2); await sealShelter(); await sleep(1000); return true } return false } // audit0355死亡#58:封閉內敵2格回false不封牆被殭屍貼身打死
  if (sheltered && hClose) { log('[shelter breached]', hClose.name, 'close in, switch to combat/flee'); sheltered = false }
  // 審計0835:封閉庇護內敵對貼身(00:33 zombie0.4格5怪)之字逃跑移動0格連環重試至死;先往下挖一格脫離同格再封頂,挖不了才走原逃跑
  if (solidSides >= 3 && hClose && bot.entity.position.distanceTo(hClose.position) > 2.5) { // audit2125死亡87:敵1.8格封閉內往下挖grass 5s hp19->0;貼身不慢挖,落入下方衝刺/墊高
    const belowB = bot.blockAt(pp.offset(0, -1, 0)); const underB = bot.blockAt(pp.offset(0, -2, 0))
    const softBelow = belowB && belowB.boundingBox === 'block' && !['bedrock', 'lava', 'water'].includes(belowB.name) && !belowB.name.endsWith('_leaves') && underB && underB.boundingBox === 'block' && !['lava', 'water'].includes(underB.name) && (!['stone','andesite','diorite','granite','deepslate','cobblestone'].includes(belowB.name) || inv().some(i => i.name.endsWith('_pickaxe')))
    if (softBelow) { log('[shelter breached] Dig down inside sealed area to escape', belowB.name, posStr()); if (await digBlock(belowB, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe', 'stone_axe'])) { await sleep(500); try { await collectDrops(4) } catch {}; await sealShelter(); return true } }
  }
  const h = nearestHostile(24) // COMBAT_TRY_V2 有武器主動接近24格內單隻怪
  if (!h) return false
  const d = bot.entity.position.distanceTo(h.position)
  if (physicallyInWater()) { log('[combat survival] hostile in water', h.name, 'Distance', d.toFixed(1), 'Do not zigzag flee on land, switch to water barrier/swim toward shore'); if (waterReflexBusy) return true; return await escapeWater() } // audit1455:barrierFlee水中移動0.4格無效
  await equipBestArmor() // 有甲盾先穿戴再判定,不裸裝迎戰
  const snap = combatSnapshot()
  const dec = combatDecision(snap)
  if (dec.action !== 'watch' || Date.now() - (globalThis.__watchLogAt || 0) > 20000) { globalThis.__watchLogAt = Date.now(); log('[combat survival] decision', dec.action, dec.reason, 'goal', h.name, 'distance', d.toFixed(1), 'Hostile count', snap.hostiles.length, 'Shield', snap.shield, 'Armor', snap.armor, 'hp=', bot.health.toFixed(1)) } // audit1025 watch判定每120ms洗版169行/20s
  if (dec.action === 'watch') { // audit1025:下方隔離zombie7.4格watch回false不移動+mustShelter取消探索=白天原地死鎖;12格內主動水平拉距18格,20s冷卻防循環
    if (d >= 12 || Date.now() - (globalThis.__watchMoveAwayAt || 0) < 20000) return false
    globalThis.__watchMoveAwayAt = Date.now(); const _p = bot.entity.position; const _dx = _p.x - h.position.x; const _dz = _p.z - h.position.z; const _len = Math.hypot(_dx, _dz) || 1
    log('[combat survival] watch keeping distance', h.name, 'distance', d.toFixed(1), 'Move 18 blocks away to break deadlock', posStr()); setGoal('Gain distance from ' + h.name + ' distance')
    await goto(new goals.GoalNearXZ(Math.floor(_p.x + _dx / _len * 18), Math.floor(_p.z + _dz / _len * 18), 2), 10000, 'watch kite distance'); return true }
  if (dec.action === 'digIn') {
    const _noWeapon = !inv().some(i => /(_sword|_axe|_pickaxe)$/.test(i.name))
    if (_noWeapon && d < 8) { log('[empty backpack survival] hostile with no weapon', h.name, d.toFixed(1), ' blocks; do not slow-dig to seal cave; sprint to gain distance/pillar up first'); if (await pillarEscape(h)) return true }
    else if (await digInNow('Hostile approaching:' + h.name)) { await eatIfNeeded(); return true }
    log('[combat survival] Sealing hole failed, kite away then dig again')
  }
  if (dec.action === 'approachFight') { // COMBAT_TRY_V2 主動接近試打
    setGoal(`actively engaging ${h.name}`)
    await equipBest(weaponDecision(inv().map(i => i.name), { targetHp: 20, targetCount: hostilesWithin(8).length }).candidates.map(c => c.name)) // TOOL_KNOWLEDGE_V1 dps/sweep/shield-disable scored, not fixed sword-first
    log('[combat test-fight] Actively approach', h.name, 'distance', d.toFixed(1), 'Weapon', snap.weaponName, 'Odds of winning', dec.winChance, posStr())
    if (['skeleton','stray','pillager','drowned'].includes(h.name) && d >= 8) await placeBarrierToward(h) // COVER_FIRST_V1
    await gotoNear(h.position, 2, 9000)
    const d2 = h.isValid ? bot.entity.position.distanceTo(h.position) : 99
    log('[combat trial] Distance after approaching', d2.toFixed(1), 'Target alive=', !!h.isValid, 'hp=', bot.health.toFixed(1))
    if (!h.isValid || d2 > 10) return true // 追不到就回主任務,不無限追
    // 落入下方 fight 流程
  }
  if (dec.action === 'fight' || dec.action === 'approachFight') {
    setGoal(`Fight ${h.name}`)
    const _hp0 = bot.health; const _mob = h.name // COMBAT_TRY_V1 記錄勝負學習
    const _hits = await combatLoop(h)
    memory.combatRecord = memory.combatRecord || {}; const _cr = memory.combatRecord[_mob] = memory.combatRecord[_mob] || { attempts: 0, wins: 0, losses: 0, draws: 0 }
    _cr.attempts++; if (bot.health <= 0 || bot.health <= 4) _cr.losses++; else if (_hits && !h.isValid) _cr.wins++; else _cr.draws = (_cr.draws || 0) + 1; _cr.lastHpDelta = +(bot.health - _hp0).toFixed(1); _cr.lastAt = new Date().toISOString(); saveMemory() // COMBAT_TRY_V2 只有真的揮中且怪死才算贏
    log('[combat learning]', _mob, JSON.stringify(_cr), 'hp', _hp0.toFixed(1), '->', bot.health.toFixed(1))
    if (bot.health < 16) await eatIfNeeded()
    return true
  }
  if (dec.action === 'pillarOrFlee' && d >= 4 && await pillarEscape(h)) return true
  if (dec.action === 'barrierFlee' && d >= 4) await placeBarrierToward(h) // 骷髏/蜘蛛先立掩體再之字拉距
  if (h.name === 'creeper' && d < 2.5 && has('shield')) { await lookAtSmooth(h.position.offset(0, 1, 0)); await raiseShield(400) } // 貼身來不及拉開才盾擋,不站原地等爆
  if (h.name === 'skeleton' && has('shield')) { await lookAtSmooth(h.position.offset(0, 1.4, 0)) }
  setGoal(`Avoid danger ${h.name}`)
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
  log('[escape route] Score', _route.score, 'Open', _route.openness, 'Side exit', _route.exits, 'nearest enemy at destination', _route.minEndDist, 'Siege score', _surroundNow.score, 'hp=', bot.health.toFixed(1), posStr())
  // 路線普遍差+被圍:跑只會進死路,改墊高(近戰)/掩體封洞,連續比較而非硬門檻
  if (_route.score < 2.2 && _surroundNow.score > 0.8) {
    if (!['skeleton','stray','pillager','drowned','spider','cave_spider','creeper'].includes(h.name) && await pillarEscape(h)) return true // COVER_FIRST_V1:pillaring does not stop tridents
    await placeBarrierToward(h)
    if (await digInNow('escape route poor and surrounded, sealing cave, not entering dead end')) return true
    log('[escape route] Pillar/seal failed, still leave via best route')
  }
  try {
    await bot.look(fleeYaw, 0)
    { const _sd = sprintDecision({ hp: bot.health, food: bot.food, saturation: bot.foodSaturation ?? 0, distance: 16, urgency: 3 }); bot.setControlState('sprint', _sd.sprint); if (!_sd.canSprint) log('[hunger mechanics] HUNGER_MECHANICS_V1 fleeing on foot, hunger<=6 cannot sprint, hunger=', bot.food, posStr()) } // HUNGER_MECHANICS_V1
    bot.setControlState('forward', true)
    const _zigzag = ['skeleton', 'stray', 'pillager', 'drowned', 'creeper'].includes(h.name); let _fleePrevPos = null // AUDIT0325:宣告原被//註解吞掉致_fleePrevPos is not defined; COVER_FIRST_V1/audit2125:近戰怪直線衝刺拉距最快,之字橫移減速被殭屍貼身打死x3;遠程/苦力怕才之字躲箭躲爆
    for (let i = 0; i < 20; i++) { // audit2125死亡82-84:固定6x450ms=2.7s就判成功,敵仍0.8-4.8格;改跑到敵>12格或上限9s
      const _nh = nearestHostile(24)
      if (!_nh || bot.entity.position.distanceTo(_nh.position) > 12) break
      _route = fleeRoute(); fleeYaw = _route.yaw // NIGHT_FLEE_SURROUND_V1 每步重評16方向路線,不背對最近怪跑進死路
      if (i % 4 === 0) log('[escape route] re-evaluate', _route.score, 'Open', _route.openness, 'Side exit', _route.exits, 'nearest enemy at destination', _route.minEndDist, posStr())
      // COMBAT_COLLISION_V1 forward+left實際斜45度:轉頭補償∓45度使合力方向=評分路線,不再斜撞牆
      if (_zigzag) { const _side = i % 2 ? 'left' : 'right'; await bot.look(fleeYaw + (_side === 'left' ? Math.PI / 4 : -Math.PI / 4), 0); bot.setControlState(_side, true); bot.setControlState(_side === 'left' ? 'right' : 'left', false) } else { await bot.look(fleeYaw, 0); bot.setControlState('left', false); bot.setControlState('right', false) }
      { // FLEE_JUMP_V1: no periodic bunny-hop; jump only wall-stuck / step-ahead
        const _stuck = !!(_fleePrevPos && bot.entity.position.distanceTo(_fleePrevPos) < 0.3)
        const _fp = bot.entity.position.floored()
        const _fdx = Math.round(-Math.sin(fleeYaw)); const _fdz = Math.round(-Math.cos(fleeYaw))
        const _stepB = (_fdx || _fdz) ? bot.blockAt(_fp.offset(_fdx, 0, _fdz)) : null
        const _stepTop = (_fdx || _fdz) ? bot.blockAt(_fp.offset(_fdx, 1, _fdz)) : null
        const _ownHead = bot.blockAt(_fp.offset(0, 2, 0))
        const _jd = fleeJumpDecision({ onGround: !!bot.entity.onGround, stuck: _stuck, stepAhead: _stepB?.boundingBox === 'block', headClear: _stepTop?.boundingBox !== 'block' && _ownHead?.boundingBox !== 'block' })
        if (_jd.jump) { bot.setControlState('jump', true); await sleep(150); bot.setControlState('jump', false); if (_jd.reason === 'wall-stuck') log('[flee wall-stuck] step displacement insufficient, jumping to get unstuck', posStr()) }
      }
      _fleePrevPos = bot.entity.position.clone()
      await sleep(450)
      if (bot.health <= 0) break // audit1455
    }
  } finally { for (const c of ['forward','left','right','sprint','jump']) bot.setControlState(c, false) }
  const movedFlee = bot.entity.position.distanceTo(fleeStart)
  let _endH = nearestHostile(24); let _endD = _endH ? bot.entity.position.distanceTo(_endH.position) : 99; log('[combat v2] Sprint escape', h.name, 'move', movedFlee.toFixed(1), ' blocks; end enemy distance', _endD.toFixed(1), 'hp=', bot.health.toFixed(1)) // audit2125成功須看結束敵距非移動量
  if (bot.health <= 0) { try { bot.pathfinder.setGoal(null) } catch {}; try { bot.clearControlStates() } catch {}; log('[combat v2] already dead, abort flee goto, no timeout'); return true } // audit1455
  // DEATH107_LOWHP_SHELTER_V1: flee loop breaks at enemy>12 even when the
  // bot never moved because it is sealed in; goto-ing 28 blocks through
  // the shelter wall then fails and the stale end-distance reported
  // success while the zombie closed. Enclosed + no progress = reseal/hold.
  if (movedFlee < 4 && isEnclosedNow()) {
    const _sdFlee = shelterExitDecisionNow()
    log('[flee enclosed hold] DEATH107 no flee progress inside sealed shelter, resealing instead of goto through wall; hostile', _sdFlee.hostileName, _sdFlee.hostileDist, 'blocks hp=', bot.health.toFixed(1), 'hitsToDie=', _sdFlee.hitsToDie, posStr())
    sheltered = true; bot.museSheltered = true
    if (countAny(COOKED_FOODS) > 0 && bot.food < 18) await eatIfNeeded()
    await sealShelter(); await sleep(2000); return true
  }
  if (movedFlee < 4) { // 手動逃離被地形擋,pathfinder備案換方向;目標欄查水/落差(SURVIVAL_B_V1)
    let _fx = Math.floor(p.x + dx / len * 28); let _fz = Math.floor(p.z + dz / len * 28)
    for (const da of [0, Math.PI / 3, -Math.PI / 3, Math.PI * 2 / 3, -Math.PI * 2 / 3]) { const cx = Math.floor(p.x + Math.cos(Math.atan2(dz, dx) + da) * 28); const cz = Math.floor(p.z + Math.sin(Math.atan2(dz, dx) + da) * 28); let wet = false; for (let gy = Math.floor(p.y) + 2; gy > p.y - 8; gy--) { const gb = bot.blockAt(new Vec3(cx, gy, cz)); if (gb && (gb.name === 'water' || gb.name === 'lava')) { wet = true; break } if (gb && gb.boundingBox === 'block') break } if (!wet) { _fx = cx; _fz = cz; break } }
    const fled = await goto(new goals.GoalNearXZ(_fx, _fz, 2), 20000, 'flee')
    if (!fled) await sleep(500)
    // DEATH107_LOWHP_SHELTER_V1: end distance must be re-measured after
    // the goto; the pre-goto value hid a closing zombie behind success.
    _endH = nearestHostile(24); _endD = _endH ? bot.entity.position.distanceTo(_endH.position) : 99
    log('[combat v2] flee goto re-measured end enemy distance', _endD.toFixed(1), 'hp=', bot.health.toFixed(1))
  }
  if (_endH && _endD <= 12 && bot.health > 0 && shelterExitDecisionNow().action === 'hold') { log('[combat v2] DEATH107 enemy still', _endD.toFixed(1), 'blocks at lethal hp, sealing cave instead of false flee success'); await digInNow('Enemy still close at lethal hp after fleeing; seal cave'); return true }
  if (_endD <= 8 && bot.health > 0) { log('[combat v2] after fleeing, enemy still', _endD.toFixed(1), ' blocks, padding up/sealing cave, not counting as false success'); if (!['skeleton','stray','pillager','drowned','spider','cave_spider'].includes(_endH.name) && await pillarEscape(_endH)) return true; await digInNow('Enemy still close after fleeing; seal cave') } else if (nightExposed() && nightTradeoff().choice !== 'continue') await digInNow('After fleeing, night tradeoff shelter') // audit2125+NIGHT_TRADEOFF_V1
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
    sleep: s.bedReachable ? +(sleepGain - pSleep * netDeathLoss - sleepTravel * 1.5 + (s.previousChoice === 'sleep' ? inertia : 0)).toFixed(2) : -999 // GOAL_HYSTERESIS_V2 sleep had no inertia, flipping sleep<->shelter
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
  const dangerous = hostiles.filter(h => ['creeper','skeleton','stray','enderman','witch','pillager','drowned'].includes(h.name)) // COVER_FIRST_V1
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
    if (r.surfaceSpawn || r.leadWindow || r.deepDark || isNight()) log('[night tradeoff]', value.reason)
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
  if (prev) log('[night risk]', prev, '->', r.level, 'tod=', r.tod, 'Weather=', r.weather, 'Spawn start=', r.spawnStart, 'Seconds to mob spawn=', r.secondsToSpawn, 'Reserved seconds=', r.leadSeconds, 'sky/block/internal=', r.skyLight + '/' + r.blockLight + '/' + r.internalLight, 'surface mob spawning=', r.surfaceSpawn, 'can spawn underfoot=', r.spawnableHere, 'sealed=', r.enclosed, 'enemy distance=', r.hostileDist, posStr())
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
  const dangerous = hostiles.filter(h => ['creeper','skeleton','stray','enderman','witch','pillager','drowned'].includes(h.name) && h.d < 16) // COVER_FIRST_V1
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
  if (!shield && armor < 2) missing.push('shield/armor<2'); if (!weapon) missing.push('Weapon')
  if (bot.health < 12) missing.push('hp<12'); if (bot.food < 12) missing.push('hunger<12')
  if (cooked < 1) missing.push('Cooked food<1'); if (torches < 4) missing.push('Torches <4') // BOLD missing對齊tier2
  if (!litBase) missing.push('Not a lit base/not sealed'); if (hostiles.length > 1) missing.push('Hostiles>1')
  return { tier, mode: bedReachable ? 'sleep_first' : tier >= 3 ? 'limited_field' : tier === 2 ? 'lit_base_work' : tier === 1 ? 'enclosed_work' : 'seal_shelter',
    bedReachable, bedDist: Math.round(bedDist), baseDist: Math.round(baseDist), blockLight, enclosed, litBase,
    shield, armor, strongArmor, weapon, hp: bot.health, food: bot.food, cooked, torches, blocks,
    hostiles: hostiles.map(h => h.name + '@' + h.d.toFixed(0)), missing,
    rule: 'Sleep first if there is a bed; tier2 lit-base farming/smelting/organizing/underground mining; tier3 limited night travel; seal a cave if insufficient' }
}
const NIGHT_BASE_TASKS = ['sleep','cookFood','eat','placeTorch','nightShelter','sealShelter','equipArmor','discardJunk','craftTorches','escapeWater','farmCycle','breedAnimals','smeltIron','organizeInventory','chestStore','craftChain','craftIronGear','staircaseMine','mineCoal','mineIron','collectDrops']
const NIGHT_FIELD_TASKS = [...NIGHT_BASE_TASKS, 'collectFood','huntFood','gatherWood','mineStone','collectSeeds','scanSurroundings','returnBase','returnBed','unstuck'] // EXPLORE_DEPRIORITIZE_V1:夜間任務不含explore
const NIGHT_FIELD_DEFER_TASKS = new Set(['gatherWood','explore','farmCycle','collectFood','huntFood','getWoolBed','collectSeeds','starterBase','farmStart','animalPen','breedAnimals','treehouse','scanVillage','tradeVillager','collectDrops','mineStone','scanSurroundings'])
function nightFieldDeferDecision (name, choice, surfaceSpawn, leadWindow, enclosed) { // AUDIT0055:執行agent自己夜間權衡的shelter選擇,不是新門檻;continue/封閉內/黃昏安全光照照常
  return NIGHT_FIELD_DEFER_TASKS.has(name) && choice !== 'continue' && !!(surfaceSpawn || leadWindow) && !enclosed
}
function nightFieldDeferNow (name) { try { const r = nightRisk(); return nightFieldDeferDecision(name, r.nightTradeoff && r.nightTradeoff.choice, r.surfaceSpawn, r.leadWindow, r.enclosed) } catch { return false } }
function returnBedTravelDecision (choice, spawnRisk) { return !spawnRisk || choice === 'sleep' } // AUDIT0125死亡#100:刷怪夜權衡sleep=-999(床103格不可達)選shelter,survival:sleep仍直派placeBedAndSleep遠征回床hp10被殭屍殺;執行agent自己的權衡,非新距離門檻,白天回床設重生照常
function returnBedSegmentDecision (choice, spawnRisk, dist, noProgressChunks) { // AUDIT0155死亡#102:出發時選sleep,途中權衡翻continue/shelter仍一次goto爬95格被殭屍殺;分段重評執行當下權衡
  if (dist <= 3) return 'arrived'
  if (!returnBedTravelDecision(choice, spawnRisk)) return 'abort_tradeoff'
  if (noProgressChunks >= 2) return 'stalled'
  return 'continue'
}
function shoreExploreBad (tx, tz, px, pz, sb, now) { // AUDIT0055死亡#98:剛上岸在黑名單中心時舊條件(自身>=12格)不擋,explore走回同一水坑;只准朝遠離黑名單方向離開
  if (!sb || !(sb.until > now)) return false
  const td = Math.hypot(tx - sb.x, tz - sb.z); const pd = Math.hypot(px - sb.x, pz - sb.z)
  return td < 24 // AUDIT0055:目標仍在上岸黑名單24格內一律換方向,路徑會繞回水坑;朝外32格探索目標自然>24放行
}
// LOWHP_FALL_V1 (death #104, 2026-12-16): hp0.17/food0, native
// !searchForEntity found no path and navigated anyway with destructive
// default Movements (maxDropDown 4, canDig, parkour/sprint on), fell
// y78->75 and died. Fall damage is continuous information, not a task
// gate: damage ~= ceil(drop-3), so the survivable drop shrinks with hp.
// safeMaxDropDown grades the pathfinder drop cap by hp (1 at hp<4, 2 at
// hp4-7, 3 at hp8-11, 4 above); a hostile within 6 blocks adds +1
// because fleeing damage then outweighs a one-block-larger drop.
// applyFallRiskMovements only ever lowers caps, so it can guard ANY
// Movements object native Mindcraft code installs (watchdog below).
function fallDamageEstimate (drop) { return Math.max(0, Math.ceil((drop || 0) - 3)) }
function lowHpFallRisk (hp, drop, hostileDist = 999) {
  const damage = fallDamageEstimate(drop)
  return { hp, drop, damage, lethal: damage >= hp, safeMaxDropDown: safeMaxDropDown(hp, hostileDist),
    score: hp > 0 ? Math.min(1, damage / hp) : 1 }
}
function safeMaxDropDown (hp, hostileDist = 999) {
  let cap = Math.max(1, Math.min(4, Math.floor(1 + Math.max(0, hp || 0) / 4)))
  if (hostileDist <= 6) cap = Math.min(4, cap + 1) // fleeing: hostile hit is the larger risk
  return cap
}
function applyFallRiskMovements (mv, hp, hostileDist = 999) {
  if (!mv) return mv
  const cap = safeMaxDropDown(hp, hostileDist)
  if (typeof mv.maxDropDown !== 'number' || mv.maxDropDown > cap) mv.maxDropDown = cap
  if (hp < 8) mv.allowParkour = false // parkour jumps add fall height/momentum
  if (hp < 4 && hostileDist > 8) mv.allowSprinting = false // sprint-jump momentum at lethal hp
  // canDig untouched here: unstuck/dig-to-surface legitimately enables it;
  // native goToGoal disables destructive digging itself at low hp.
  return mv
}
// COVER_FIRST_V1 (death #105, 2026-12-16): startup digIn at hp14 with 28
// blocks, drowned 7 blocks away throwing tridents (5 hp/hit). emergencyHole
// aborted (void below), then digInNow hunted soft-dirt pillars for ~6s and
// only sealed walls last; hp 14->9->4->0 in the open. Cover vs dig is a
// continuous tradeoff: ranged proximity + low hp + recent damage raise the
// value of breaking line-of-sight with blocks already in hand, while having
// few blocks or a distant melee mob leaves digging first cheaper.
function digInCoverFirstDecision (i = {}) {
  const ranged = ['drowned', 'skeleton', 'stray', 'pillager', 'witch'].includes(i.hostileName)
  const dist = i.hostileDist ?? 999
  const proximity = Math.exp(-Math.max(0, dist) / 6)
  const vulnerability = Math.max(0, Math.min(1, (20 - (i.hp ?? 20)) / 20))
  const recentDamage = i.recentDamageMs != null && i.recentDamageMs < 12000 ? Math.exp(-i.recentDamageMs / 6000) : 0
  const blockFeasibility = Math.min(1, (i.blocks || 0) / 8)
  const coverScore = blockFeasibility * (proximity * (ranged ? 1.7 : 0.75) + vulnerability * 0.55 + recentDamage * 0.6)
  const digScore = 0.55
  return { action: coverScore > digScore ? 'coverFirst' : 'digFirst', coverScore: +coverScore.toFixed(3), digScore, ranged }
}
// DEATH107_LOWHP_SHELTER_V1 (death #107, 2026-12-16): hp1.08/food0 sealed
// shelter (sheltered=true, zombie 12.6 blocks) was dug open by collectFood's
// ensureSurfaceAccess, flee moved 0.4 blocks and still reported success
// (stale end-distance), then huntFood/chestStore switching burned ~10s while
// the zombie closed 12.2 -> 4.1 and killed in one hit. Leaving a sealed
// shelter is a continuous tradeoff, not an hp gate: hits-to-die from the
// nearest hostile's damage (armor/shield discounted), contact time at mob
// speed, hostile count and enclosure raise the exit risk; food urgency
// raises the exit benefit but is discounted by forage feasibility at low
// hp (hunt is deferred there anyway) and by contact time (a gather that a
// reflex will interrupt in seconds has little expected yield). Starvation
// on Normal does not kill below 1hp, so holding sealed at lethal hp while
// the hostile burns/wanders off is a real option the agent must price.
function shelterExitDecision (i = {}) {
  const dist = i.hostileDist ?? 999
  const hp = i.hp ?? 20
  if (!i.hostileName || dist >= 999) return { action: 'exit', risk: 0, benefit: 1, hitsToDie: 99, contactSeconds: 999 }
  const dmgTable = { zombie: 3, husk: 3, zombie_villager: 3, drowned: 5, spider: 2, cave_spider: 2, skeleton: 3, stray: 3, creeper: 20, enderman: 7, witch: 4, pillager: 4 }
  const speedTable = { zombie: 2.3, husk: 2.3, zombie_villager: 2.3, drowned: 2.0, spider: 3.0, cave_spider: 3.0, skeleton: 2.0, stray: 2.0, creeper: 2.3, enderman: 3.2, witch: 2.0, pillager: 2.0 }
  const armorCut = Math.min(0.6, (i.armor || 0) * 0.12)
  const dmgPerHit = (dmgTable[i.hostileName] || 3) * (1 - armorCut) * (i.shield ? 0.7 : 1)
  const hitsToDie = Math.max(1, Math.ceil(hp / Math.max(0.1, dmgPerHit)))
  // DEATH108: ranged hostiles threaten from arrow range, not melee contact;
  // price proximity/contact from effective distance beyond their range.
  const rangeTable = { skeleton: 16, stray: 16, pillager: 16, witch: 10 }
  const weaponRange = rangeTable[i.hostileName] || 0
  const effDist = Math.max(0, dist - weaponRange)
  const contactSeconds = Math.max(0, (effDist - (weaponRange ? 0 : 1.8)) / (speedTable[i.hostileName] || 2.3))
  const proximity = Math.exp(-effDist / 8)
  const lethality = (1 / hitsToDie) * Math.exp(-Math.max(0, hitsToDie - 2) * 0.35)
  const risk = lethality * (0.08 + 0.92 * proximity) * (i.enclosed ? 1 : 0.85) * (1 + 0.25 * Math.max(0, (i.hostileCount || 1) - 1))
  const foodUrgency = (i.cooked || 0) > 0 ? 0.15 : (i.food ?? 20) <= 0 ? 0.55 : (i.food ?? 20) < 8 ? 0.45 : 0.25
  const forageFeasibility = Math.min(1, hp / 12)
  const benefit = foodUrgency * (0.35 + 0.65 * forageFeasibility) * (0.2 + 0.8 * Math.min(1, contactSeconds / 25))
  return { action: risk > benefit ? 'hold' : 'exit', risk: +risk.toFixed(3), benefit: +benefit.toFixed(3), hitsToDie, contactSeconds: +contactSeconds.toFixed(1), dmgPerHit: +dmgPerHit.toFixed(2) }
}
function shelterExitDecisionNow () {
  const hs = hostilesWithin(32)
  const h = hs[0]
  return { ...shelterExitDecision({ hp: bot.health, food: bot.food, cooked: countAny(COOKED_FOODS), hostileName: h ? h.name : null, hostileDist: h ? h.d : 999, hostileCount: hs.length, enclosed: isEnclosedNow(), armor: [5, 6, 7, 8].filter(x => bot.inventory.slots[x]).length, shield: has('shield') || bot.inventory.slots[45]?.name === 'shield' }), hostileName: h ? h.name : null, hostileDist: h ? +h.d.toFixed(1) : 999 }
}
// DEATH108_LOWHP_HOLD_ALL_V1: see runSkillInner. Reflex/shelter tasks and
// enclosed-safe in-place work (cook/smelt/craft/organize/torch inside a
// sealed shelter) may run while the shelter-exit tradeoff says hold;
// everything else (field, digging, mining, building, travel) defers.
const _LOWHP_REFLEX_TASKS = new Set(['escapeWater', 'eat', 'fleeOrFight', 'nightShelter', 'sealShelter', 'sleep', 'unstuck', 'equipArmor', 'discardJunk', 'scanSurroundings'])
const _LOWHP_ENCLOSED_SAFE_TASKS = new Set(['cookFood', 'smeltIron', 'craftChain', 'craftTorches', 'organizeInventory', 'placeTorch'])
function lowHpTaskDeferDecision (name, enclosed) {
  if (_LOWHP_REFLEX_TASKS.has(name)) return { defer: false, reason: 'reflex-or-shelter' }
  if (enclosed && _LOWHP_ENCLOSED_SAFE_TASKS.has(name)) return { defer: false, reason: 'enclosed-safe' }
  return { defer: true, reason: 'field-digging-or-travel' }
}
function nightTaskAllowed (id) { return true } // NO_THRESHOLD:夜間任務白名單/tier 門全刪
async function nightRoutine () {
  const _ntRoutine = nightTradeoff()
  const nc = nightCapability()
  if (_ntRoutine.choice === 'sleep') { if (await placeBedAndSleep()) return true; await shelterForNight({ explicit: true }); return true } // NIGHT_TRADEOFF_V1
  if (_ntRoutine.choice === 'shelter' && !nc.enclosed && !nc.litBase) { await shelterForNight({ explicit: true }); return true } // NIGHT_TRADEOFF_V1:選庇護先封閉,不因tier改去野外收集
  if (_ntRoutine.choice === 'shelter') {
    await placeTorchIfDark(true)
    if (memory.farm && nc.baseDist <= 24 && !taskCooling('farmCycle')) return await runSkill('farmCycle', () => farmCycle(), () => true)
    if (countAny(RAW_FOOD_ITEMS) > 0 && chooseFuel(1)[0]) return await runSkill('cookFood', () => cookFood(), () => true) // RAW_EAT_V1 無燃料不派cook迴圈
    if (has('raw_iron')) return await runSkill('smeltIron', () => smeltGeneric('raw_iron','iron_ingot',8), () => true)
    if ((needsStorage() || mineRestockDecisionNow().action === 'restock') && !taskCooling('chestStore')) return await runSkill('chestStore', () => chestDepositWithdraw(), () => true) // MINE_RESTOCK_V1
    if (inv().some(i => i.name.endsWith('_pickaxe')) && !taskCooling('staircaseMine')) return await runSkill('staircaseMine', () => staircaseMine(), () => count('raw_iron') + count('iron_ingot') > 0)
    await shelterForNight({ explicit: true }); return true
  }
  if (Date.now() - (globalThis.__lastNightCapLogAt || 0) > 60000) { globalThis.__lastNightCapLogAt = Date.now(); log('[night tiers] tier=', nc.tier, nc.mode, 'Bed reachable=', nc.bedReachable, 'Base distance=', nc.baseDist, 'Light=', nc.blockLight, 'Shield=', nc.shield, 'Armor=', nc.armor, 'Cooked food=', nc.cooked, 'Torches=', nc.torches, 'Hostile=', nc.hostiles.join(',') || 'none', 'missing=', nc.missing.join(',') || 'none') }
  if (nc.tier >= 3 && !nc.bedReachable) {
    // 有限夜行一輪一件事,每輪重評;敵對/血食變化反射與分級立即降級
    if (memory.farm && nc.baseDist <= 24 && !taskCooling('farmCycle')) return await runSkill('farmCycle', () => farmCycle(), () => true)
    if (countAny(RAW_FOOD_ITEMS) > 0 && chooseFuel(1)[0]) return await runSkill('cookFood', () => cookFood(), () => true) // RAW_EAT_V1 無燃料不派cook迴圈
    if (has('raw_iron')) return await runSkill('smeltIron', () => smeltGeneric('raw_iron','iron_ingot',8), () => true)
    if ((needsStorage() || mineRestockDecisionNow().action === 'restock') && !taskCooling('chestStore')) return await runSkill('chestStore', () => chestDepositWithdraw(), () => true) // MINE_RESTOCK_V1
    if (!ironGearDone() && ['stone_pickaxe','iron_pickaxe','diamond_pickaxe'].some(n => has(n))) return await runSkill('mineIron', () => mineOre(['iron_ore','deepslate_iron_ore'], 'raw_iron', count('raw_iron') + 6), () => count('raw_iron') + count('iron_ingot') > 0) // audit1855d:舊呼叫未定義mineIron()夜間連續熔斷18次;無鎬不排挖鐵
    if (isEnclosedNow() && nightTradeoff().choice !== 'continue') { await shelterForNight(); return true } // NIGHT_TRADEOFF_V1:agent選擇庇護才留在封閉處工作
    if (taskCooling('collectFood')) { await shelterForNight(); return true } // AUDIT0925
    return await runSkill('collectFood', () => collectFood(), () => countAny(COOKED_FOODS) > 0) // BOLD
  }
  if (nc.tier === 2) {
    await placeTorchIfDark(true)
    if (memory.farm && nc.baseDist <= 24 && !taskCooling('farmCycle')) return await runSkill('farmCycle', () => farmCycle(), () => true)
    if (countAny(RAW_FOOD_ITEMS) > 0 && chooseFuel(1)[0]) return await runSkill('cookFood', () => cookFood(), () => true) // RAW_EAT_V1 無燃料不派cook迴圈
    if (has('raw_iron')) return await runSkill('smeltIron', () => smeltGeneric('raw_iron','iron_ingot',8), () => true)
    if ((needsStorage() || mineRestockDecisionNow().action === 'restock') && !taskCooling('chestStore')) return await runSkill('chestStore', () => chestDepositWithdraw(), () => true) // MINE_RESTOCK_V1
    if (taskCooling('staircaseMine')) { await shelterForNight(); return true } // AUDIT0925 cooling: shelter instead of re-dispatch churn
    return await runSkill('staircaseMine', () => staircaseMine(), () => count('raw_iron') + count('iron_ingot') > 0) // BOLD tier2夜間階梯挖礦,不整理乾等
  }
  if (!sheltered) return await runSkill('nightShelter', async () => { await shelterForNight(); return sheltered }, () => sheltered)
  await shelterForNight(); return true
}

async function nightWork () {
  if (nightTradeoff().choice === 'continue') { sheltered = false; setGoal('Night tradeoff: keep advancing'); if (isEnclosedNow()) await escapeIfEnclosed(); return } // NIGHT_TRADEOFF_V1
  // 審計0825 P0:sheltered旗標過期未複檢,(17,71,859)僅2面牆未封閉仍進nightWork乾等9s/輪,骷髏射擊+蜘蛛闖入夜間逃跑連死#23-27;未封閉先封洞不乾等
  if (isNight() && !isEnclosedNow()) { log('[night work] Not sealed (sheltered flag=', sheltered, ')dig in and seal first, do not wait idle', posStr()); sheltered = false; await digInNow('nightWork not sealed'); return }
  // 高手夜間行動：不靜止等待。庇護所內合成/冶煉/整理/往下挖礦，HUD 顯示距天亮
  const t = bot.time ? bot.time.timeOfDay : 18000
  const minsToDawn = Math.max(0, Math.round((23500 - t) / 1000 * 50 / 60))
  const nm = nightMine() // NIGHT_MINE_V1:hp6.7/food0封閉有鎬無近敵=cautious安全夜挖,不一律乾等;hp<=4才保命等待
  if (!nm.ok && (bot.health <= 4 || (bot.health <= 10 && bot.food === 0 && countAny(FOODS) === 0))) { // 審計1325 P1低血保命等待,僅decision=no時
    setGoal(`Night low HP shelter wait for dawn｜about ${minsToDawn} minutes to dawn`)
    await placeTorchIfDark(true); await eatIfNeeded()
    if (Date.now() - (globalThis.__lastLowHpNightLogAt || 0) > 60000) { globalThis.__lastLowHpNightLogAt = Date.now(); log('[night work] low HP hp=', bot.health.toFixed(1), 'food=', bot.food, 'sealed waiting, not mining or expanding tunnel', posStr()) }
    busyLooking = true; try { await bot.look(bot.entity.yaw + 0.9, -0.05, false) } catch {}; busyLooking = false
    await sleepUnlessReseal(15000) // SURVIVAL_FSM_V1:補封請求提早交回主迴圈
    stateLog('night work'); return
  }
  const nightFoodOk = nm.ok || foodExpeditionOk('mine') || (bot.food >= 16 && foodReserve().carryCooked >= 1) // NIGHT_MINE_V1 decision通過即挖,不再被熟食門擋整夜
  setGoal(!inv().some(i => i.name.endsWith('_pickaxe')) ? `Night shelter, wait for dawn (no pickaxe) | about ${minsToDawn} minutes to dawn` : !nightFoodOk ? `Sealed in at night, waiting for dawn (${nm.blockers.join('/') || 'not enough cooked food'}) | about ${minsToDawn} minutes to dawn` : `Night underground work/prospecting | about ${minsToDawn} minutes to dawn`) // 審計1225+1325:標籤與實際一致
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
  if (canopyFloor) { log('[night work] Tree canopy under feet', digTarget.name, 'Do not dig down and fall; shelter and wait for dawn', posStr()); setGoal(`Night shelter waiting for dawn | about ${minsToDawn} minutes to dawn`) }
  const stoneLike = digTarget && ['stone', 'andesite', 'diorite', 'granite', 'deepslate', 'cobblestone'].includes(digTarget.name)
  if (physicallyInWater()) { log('[night work] Do not mine in water; self-rescue ashore first', posStr()); await escapeWater(); return } // 審計0355:水柱中nightWork續挖越陷越深
  if (!memory.nightAnchor || Date.now() - memory.nightAnchor.at > 12 * 60000) memory.nightAnchor = { y: memory.shelter ? memory.shelter.y : p.y, at: Date.now() } // 審計0355:錨點12分鐘過期(>一夜),昨夜舊錨點不得讓今夜地板下移y64->53
  if (memory.shelter && memory.shelter.y > memory.nightAnchor.y) memory.nightAnchor.y = memory.shelter.y // 本夜最高庇護層,shelter被低處新洞覆寫不得下移地板
  const nightFloorY = Math.max(40, memory.nightAnchor.y - (nm.ok ? nm.maxDepthBelowAnchor : 8)) // NIGHT_MINE_V1 cautious限深4
  const underBlock = bot.blockAt(p.offset(0, -2, 0)) // 審計0125:nightWork直下挖未查下方,挖穿腳下若是洞穴/熔岩直接墜落(emergencyHole有查、此處漏)
  let dugNight = false
  if (!nightFoodOk && Date.now() - (globalThis.__nightFoodLogAt || 0) > 60000) { globalThis.__nightFoodLogAt = Date.now(); log('[night food check] cooked food', foodReserve().carryCooked, 'Satiety', bot.food, 'do not expand tunnel/mining, stay sealed waiting for dawn collectFood') } // 審計1555:原每9秒洗版33次/8分,節流60s
  const shaftSides = [[1,0],[-1,0],[0,1],[0,-1]].filter(([dx,dz]) => { const a = bot.blockAt(p.offset(dx,-1,dz)); const b = bot.blockAt(p.offset(dx,0,dz)); return a && a.boundingBox === 'block' && b && b.boundingBox === 'block' }).length
  if (shaftSides < 3) log('[night mining] Vertical shaft under feet, side wall only', shaftSides, 'face, digging straight down would break shelter seal, horizontal prospecting/wait instead', posStr()) // 審計0425:地表庇護往下挖一格落到側壁開放層,主迴圈判夜間暴露->緊急洞連環下挖進水
  const vertFluid = digTarget && (fluidAdjacentTo(digTarget.position, new Set([`${p.x},${p.y},${p.z}`, `${p.x},${p.y - 2},${p.z}`])) || (underBlock && fluidAdjacentTo(underBlock.position, new Set([`${p.x},${p.y - 1},${p.z}`]))))
  if (vertFluid) log('[night mining] Adjacent underfoot', vertFluid.name, vertFluid.position.toString(), 'Digging straight down would flood water/lava, go horizontal/wait instead', posStr()) // 審計0955
  if (nightFoodOk && !vertFluid && shaftSides >= 3 && !canopyFloor && digTarget && digTarget.boundingBox === 'block' && !['bedrock', 'lava', 'water'].includes(digTarget.name) && underBlock && underBlock.boundingBox === 'block' && !['lava', 'water'].includes(underBlock.name) && p.y > nightFloorY && !(stoneLike && !inv().some(i => i.name.endsWith('_pickaxe')))) { // 審計2058:無鎬夜間不徒手往下挖石陷更深
    log('[night mining] dig down', digTarget.name, digTarget.position.toString())
    dugNight = await digBlock(digTarget, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'])
    await sleep(600)
    await collectDrops(6)
    // 側壁露出的礦優先挖（鐵/煤），其次石頭
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const side = [0,1].map(dy => bot.blockAt(bot.entity.position.floored().offset(dx, dy, dz))).find(b => b && ['coal_ore','deepslate_coal_ore','iron_ore','deepslate_iron_ore'].includes(b.name)) || bot.blockAt(bot.entity.position.floored().offset(dx, 0, dz))
      if (side && ['coal_ore','deepslate_coal_ore','iron_ore','deepslate_iron_ore'].includes(side.name)) { // 審計2155:夜間挖側壁普通石頭可能打通洞穴,skeleton 貼身突破庇護後逃出被射死;只挖礦不挖石牆
        log('[night mining] side wall', side.name, side.position.toString())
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
        if (flood && Date.now() - flood.at < 12 * 60000 && Math.hypot(p.x - flood.x, p.z - flood.z) < 24 && (flood.x - p.x) * dx + (flood.z - p.z) * dz > 0) { if (Date.now() - (globalThis.__lastFloodBanLogAt || 0) > 60000) { globalThis.__lastFloodBanLogAt = Date.now(); log('[night prospecting] Direction', dx, dz, 'toward tonight’s flooding point', flood.x, flood.z, 'Digging forbidden', posStr()) } continue } // 審計0955死亡#32
        const ignoreCells = new Set([`${p.x},${p.y},${p.z}`, `${p.x},${p.y + 1},${p.z}`, `${head.position.x},${head.position.y},${head.position.z}`, `${feetB.position.x},${feetB.position.y},${feetB.position.z}`])
        const adjFluid = fluidAdjacentTo(head.position, ignoreCells) || fluidAdjacentTo(feetB.position, ignoreCells)
        if (adjFluid) { if (Date.now() - (globalThis.__lastFluidBanLogAt || 0) > 60000) { globalThis.__lastFluidBanLogAt = Date.now(); log('[night prospecting] Direction', dx, dz, 'Adjacent', adjFluid.name, adjFluid.position.toString(), 'Digging through would flood water, digging forbidden', posStr()) } continue } // 審計0955死亡#32
        log('[night prospecting] horizontal tunnel toward', dx, dz, head.name, feetB.name, posStr())
        if (await digBlock(head, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe']) && await digBlock(feetB, ['iron_pickaxe','stone_pickaxe','wooden_pickaxe'])) {
          await collectDrops(6)
          await gotoNear(p.offset(dx, 0, dz), 0, 6000)
          await placeTorchIfDark(true)
          dugNight = true
        }
        break
      }
      // 審計0925:隧尾距庇護>14時朝庇護方向是已挖通隧道(air非TUNNELABLE)、垂直/遠離方向全被距離守衛擋,整夜原地環顧乾等(23,62,829距庇護15格4分鐘不動);改走回庇護10格內,下一輪可垂直開支隧
      if (!dugNight && shelterXZ > (nm.ok ? nm.maxTunnelDist : 14) && memory.shelter) { log('[night prospecting] Tunnel end distance to shelter', Math.round(shelterXZ), 'blocks, no direction to dig, walk back near shelter and open branch tunnel'); if (await gotoNear(new Vec3(memory.shelter.x + 0.5, p.y, memory.shelter.z + 0.5), 10, 15000)) dugNight = true }
    }
  }
  // 自然環顧，讓直播畫面有動作(審計0125:有挖礦時跳過,舊版每格挖礦後環顧2.1s+productiveWait2.5s,約9s/格)
  if (!dugNight && !inv().some(i => i.name.endsWith('_pickaxe')) && count('cobblestone') >= 3 && count('stick') >= 2 && (has('crafting_table') || Math.max(...PLANKS.map(n => count(n))) >= 4) && Date.now() - (globalThis.__lastNightRecraftAt || 0) > 300000) { globalThis.__lastNightRecraftAt = Date.now(); log('[night work] Pickaxe broken but materials complete (cobblestone', count('cobblestone'), 'stick', count('stick'), '),underground overlapping stone pickaxe keeps digging, do not wait idle'); try { await craft('stone_pickaxe') } catch {} } // 審計1225:石鎬夜挖斷裂、木板僅1合不了工作台整夜乾等;材料齊時先重合
  if (!dugNight && !inv().some(i => i.name.endsWith('_pickaxe'))) { setGoal(`Night shelter, wait for dawn (no pickaxe) | about ${minsToDawn} minutes to dawn`); if (Date.now() - (globalThis.__lastNoPickLogAt || 0) > 60000) { globalThis.__lastNoPickLogAt = Date.now(); log('[night work] no pickaxe and insufficient materials to craft (planks', countAny(PLANKS), 'stick', count('stick'), '), sheltering until dawn, not hand-mining stone', posStr()) } } // 審計0455:雙鎬斷後20:49-20:53原地4分50秒goal仍顯示探礦無說明
  if (!dugNight) { for (let i = 0; i < 3; i++) {
    busyLooking = true
    try { await bot.look(bot.entity.yaw + 0.9, -0.05 + i * 0.08, false) } catch {}
    busyLooking = false
    await sleep(700)
  } await sleepUnlessReseal(inv().some(i => i.name.endsWith('_pickaxe')) ? 5000 : 20000) } // SURVIVAL_FSM_V1 // 審計1225:無鎬等待舊版每約9s重入nightWork,goal在地下工作/等待天亮間閃爍刷log;無鎬拉長20s
  stateLog('night work')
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
  if (isInPitNow()) { const _rP = nightRisk(); log('[pit escape]', label, 'Open pit with three walls tod=', _rP.tod, 'Seconds to mob spawn=', _rP.secondsToSpawn, posStr()); const _y0 = bot.entity.position.y; if (_rP.secondsToSpawn > 45 || _rP.tod < 10000 || _rP.tod > 23500) { await stairUp(6, false) } else { log('[pit unstuck] mob spawning imminent, not digging out, digging in and sealing for night in place'); try { await digInNow('Sealed in pit at night') } catch {} } log('[pit escape] Result y', _y0.toFixed(1), '->', bot.entity.position.y.toFixed(1), 'sealed=', isEnclosedNow(), posStr()); return !isInPitNow() || isEnclosedNow() || bot.entity.position.y > _y0 + 0.5 } // audit1855b:stairUp黃昏中止(tod>10000)與NIGHT_RISK不一致,距刷怪116s仍不挖出致夜間暴露坑內
  // DEATH107_LOWHP_SHELTER_V1: do not dig open a sealed shelter into a
  // lethal hostile for a field task. Hold inside, eat if possible, and
  // re-evaluate as the hostile burns at dawn / wanders off / hp regens.
  if (isEnclosedNow()) {
    let _sd = shelterExitDecisionNow()
    if (_sd.action === 'hold') {
      log('[low-hp shelter hold] DEATH107', label, 'sealed shelter kept: hostile', _sd.hostileName, _sd.hostileDist, 'blocks hp=', bot.health.toFixed(1), 'food=', bot.food, 'hitsToDie=', _sd.hitsToDie, 'contact=', _sd.contactSeconds + 's', 'risk=', _sd.risk, 'benefit=', _sd.benefit, posStr())
      setGoal('Hold sealed shelter until hostile leaves or hp recovers')
      const _holdEnd = Date.now() + 25000
      while (Date.now() < _holdEnd && bot.health > 0) {
        if (countAny(COOKED_FOODS) > 0 && bot.food < 18) { try { await eatIfNeeded() } catch {} }
        await sleep(1000)
        const _breach = nearestHostile(4)
        if (_breach && !isEnclosedNow()) { log('[low-hp shelter hold] DEATH107 shelter breached by', _breach.name, 'handing to combat reflex', posStr()); requestReflex('hostile_near'); globalThis.__policyCancel = true; return false }
        _sd = shelterExitDecisionNow()
        if (_sd.action !== 'hold') break
      }
      if (_sd.action === 'hold') { log('[low-hp shelter hold] DEATH107 still holding after wait, deferring', label, 'hostile', _sd.hostileName, _sd.hostileDist, 'blocks hp=', bot.health.toFixed(1), posStr()); globalThis.__policyCancel = true; return false }
      log('[low-hp shelter hold] DEATH107 released:', label, 'hostile', _sd.hostileName, _sd.hostileDist, 'blocks hp=', bot.health.toFixed(1), 'risk=', _sd.risk, 'benefit=', _sd.benefit, posStr())
    }
  }
  if (!isEnclosedNow() && !(hasRoofAbove() && bot.entity.position.y <= 68)) return true // audit2125:隧道頭頂岩層也要先脫困見天
  if (globalThis.__inSurfaceEscape) return false
  globalThis.__inSurfaceEscape = true; globalThis.__inEscape = true
  try {
    log('[surface task escape]', label, 'Sealed/solid overhead: escapeIfEnclosed first', posStr())
    let ok = false; try { ok = await escapeIfEnclosed() } catch (e) { log('[surface-task escape failed]', label, e.message) }
    if (!ok && (isEnclosedNow() || hasRoofAbove())) { try { ok = await unstuckMove() } catch {} }
    if (isEnclosedNow() || (hasRoofAbove() && bot.entity.position.y <= 68)) { log('[surface task] Escape failed, still sealed/underground, surface tasks deferred by policy, no goto into wall', label, posStr()); globalThis.__policyCancel = true; return false } // audit1855c不對牆goto; audit1925政策延後不計失敗/熔斷(原collectFood/gatherWood夜間連敗4-6次)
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
  if (bot.vehicle) await dismountIfRiding('Dismount before digging hole') // 審計0655:船上封洞全失敗
  if (isEnclosedNow()) { sheltered = true; return true }
  if (digInBusy) { log('[dig-in seal] Already in progress, treat as handling, do not interfere', reason); return true } // 反射誤判失敗改逃跑會移動打斷挖掘(實測hp18->4)
  digInBusy = true; globalThis.__digInBusy = true
  try {
    setGoal('At night immediately dig a hole, seal it, and spend the night')
    log('[dig-in seal] start', reason, posStr(), 'hp=', bot.health.toFixed(1), 'Backpack', invStr())
    try { bot.pathfinder.setGoal(null) } catch {}
    for (const c of ['forward','back','left','right','jump','sprint']) { try { bot.setControlState(c, false) } catch {} }
    const roof0 = bot.blockAt(bot.entity.position.floored().offset(0, 2, 0))
    if (!isInWaterNow() && (sheltered || (roof0 && roof0.boundingBox === 'block')) && countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS]) > 0) { log('[dig-in seal] underground/has roof, seal wall first, do not dig down', posStr()); if (await sealShelter()) return true } // 審計0455:nightExposed先把sheltered設false,0425的sheltered閘封牆永不觸發,夜隧轉角(2面+屋頂)被判暴露->緊急洞連挖三格y55->52->49鎬全斷;改以屋頂實心判地下先封牆
    if (isInWaterNow()) { await escapeWater() }
    // 審計0955死亡#32:地下淹水自救回乾隧道後,舊版直接emergencyHole往下挖(y53->50)再朝水體探礦;地下先封牆,封不成也不往下挖
    { const pp2 = bot.entity.position.floored(); const roof2 = bot.blockAt(pp2.offset(0, 2, 0))
      if (!isInWaterNow() && pp2.y < 62 && roof2 && roof2.boundingBox === 'block') { // audit1155:地下有屋頂無方塊也原地封/等,不往下挖(死亡#39 y46緊急洞挖穿進水窒息)
        log('[dig-in sealed] underground with roof, sealing wall for the night, not digging down', posStr())
        if (await sealShelter() || isEnclosedNow()) { sheltered = true; return true }
        log('[dig-in seal] underground sealing wall not fully sealed, wait in place, do not dig down', posStr())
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
            if (cands.length) { const c = cands[0]; log('[dig-in seal] Wall sealing lost repeatedly, change to dry ground block', c.x, c.y, c.z, posStr()); globalThis.__digInRelocate = true; try { await gotoNear(new Vec3(c.x + 0.5, c.y, c.z + 0.5), 0.5, 8000) } catch {} finally { globalThis.__digInRelocate = false }
              if (bot.entity.position.distanceTo(new Vec3(c.x + 0.5, c.y, c.z + 0.5)) < 1.6) { globalThis.__sealFail = 0; if (await sealShelter() || isEnclosedNow()) { sheltered = true; return true } if (await emergencyHole()) return true } }
          } }
        await sleep(5000); return isEnclosedNow()
      } }
    // 樹冠/樹幹上:先下降到地面再挖洞(死亡後重生樹冠,舊邏輯在樹葉上等20秒)
    let below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
    if (below && (below.name.endsWith('_leaves') || below.name.endsWith('_log'))) {
      log('[dig-in seal] canopy underfoot, descend first', below.name, posStr())
      await unstuckMove()
      below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
    }
    { // COVER_FIRST_V1 death#105:有方塊+遠程敵近先掩體封牆斷射線,不先找軟土柱暴露移動
      const _hCover = nearestHostile(16)
      const _blocksCover = countAny(['dirt','cobblestone','cobbled_deepslate',...PLANKS])
      if (_hCover && _blocksCover > 0 && !isInWaterNow()) {
        const _decCover = digInCoverFirstDecision({ hostileName: _hCover.name, hostileDist: bot.entity.position.distanceTo(_hCover.position), hp: bot.health, blocks: _blocksCover, recentDamageMs: globalThis.__lastDamageAt ? Date.now() - globalThis.__lastDamageAt : null })
        const _coverKey = bot.entity.position.floored().toString()
        const _coverCooldown = globalThis.__digInCoverKey === _coverKey && Date.now() - (globalThis.__digInCoverAt || 0) < 15000 && bot.health >= (globalThis.__digInCoverHp ?? 0)
        if (_decCover.action === 'coverFirst' && !_coverCooldown) {
          globalThis.__digInCoverKey = _coverKey; globalThis.__digInCoverAt = Date.now(); globalThis.__digInCoverHp = bot.health
          log('[dig-in cover first]', _hCover.name, bot.entity.position.distanceTo(_hCover.position).toFixed(1), 'blocks hp=', bot.health.toFixed(1), 'coverScore=', _decCover.coverScore, 'barrier+seal before digging COVER_FIRST_V1', posStr())
          try { await placeBarrierToward(_hCover) } catch {}
          if (bot.health > 0 && await sealShelter()) return true
          log('[dig-in cover first] wall seal incomplete, barrier placed, continue emergency hole', posStr())
        }
      }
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
            log('[dig-in seal] dig adjacent soft dirt for sealing material', _b.name, _b.position.toString(), posStr())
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
      log('[dig cave to seal] Manually move to soft dirt column', c.x, c.y, c.z, 'distance', c.d.toFixed(1))
      // 不用pathfinder:不可達1格柱同步A*會吃滿CPU卡死event loop(實測96%逾60秒)
      try {
        await Promise.race([bot.lookAt(new Vec3(c.x + 0.5, c.y + 0.5, c.z + 0.5)), sleep(800)]) // audit1723: lookAt force=true 同步卡死event loop 100%CPU逾5分,改非force+逾時
        // audit0125:固定時長盲衝+sprint會衝過軟土柱落入柱後水體(01:24-25連續6次水中自救);
        // 不疾跑,每100ms檢查到達/入水即停,逾時上限不變
        bot.setControlState('forward', true); bot.setControlState('jump', c.y > bot.entity.position.y + 0.5) // INPLACE_JUMP_V1 only jump when the column is actually a step up, not bunny-hop on flat ground
        { const _t0 = Date.now(); const _budget = Math.min(2200, 700 + c.d * 500); const _p0 = bot.entity.position.clone()
          while (Date.now() - _t0 < _budget) {
            const _p = bot.entity.position
            if (Math.hypot(_p.x - (c.x + 0.5), _p.z - (c.z + 0.5)) < 0.6) break
            if (isInWaterNow()) { log('[dig-in seal] stop if entering water while moving pillar, do not blindly charge', posStr()); break }
            if (Date.now() - _t0 > 650 && Math.hypot(_p.x - _p0.x, _p.z - _p0.z) < 0.15 && bot.entity.onGround) { log('[dig-in seal] INPLACE_JUMP_V1 stuck moving to soft column, stop jumping', posStr()); break }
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
    log('[dig-in seal] Failed, still exposed', posStr(), 'Candidate soft-dirt pillar', cands.length, 'Hostile', nearestHostile(16)?.name || 'none')
    return isEnclosedNow()
  } catch (e) { log('[dig-in seal failed]', reason, e.message); return false } finally { digInBusy = false; globalThis.__digInBusy = false }
}

// 死亡檢討 2026-12-13：夜間在低地/水邊建庇護所無參考面、收集泥土暴露被打死。
// 新規則：夜晚不暴露收集，先挖 1x1 緊急洞封頂，或回床睡覺。
async function emergencyHole () {
  setGoal('dig emergency hole, seal top for night')
  const _hostileNearHole = (() => { try { return !!nearestHostile(12) } catch { return false } })()
  const _holeDepth = _hostileNearHole ? 2 : 3 // audit1155:重生點怪群貼身,挖2格封頂比3格快約2秒,71秒連死5次
  for (let i = 0; i < _holeDepth; i++) {
    const below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))
    if (!below || below.boundingBox !== 'block' || below.name === 'bedrock') break
    // 審計2225:站在樹冠挖穿樹葉+草土,下方是洞穴直接墜落 y78->63 hp20->16.8 且無封頂料。樹葉不挖、下方懸空/水/熔岩不直下挖
    if (below.name.endsWith('_leaves')) { log('[emergency hole aborted] Tree canopy underfoot', below.name, 'do not dig through and fall', posStr()); break }
    const under = bot.blockAt(bot.entity.position.floored().offset(0, -2, 0))
    if (!under || under.boundingBox !== 'block') { log('[emergency hole aborted] void below', under?.name, 'Digging straight down would fall into a cave', posStr()); break }
    if (['stone','andesite','diorite','granite','deepslate','cobblestone'].includes(below.name) && !inv().some(i => i.name.endsWith('_pickaxe'))) break // 審計2058:無鎬不徒手挖石下陷
    { const _fl = fluidAdjacentTo(below.position, new Set([`${Math.floor(bot.entity.position.x)},${Math.floor(bot.entity.position.y)},${Math.floor(bot.entity.position.z)}`])); if (_fl) { log('[emergency hole aborted] Adjacent underfoot', _fl.name, 'digging straight down would flood water/lava, sealing wall in place instead', posStr()); break } } // audit1155死亡#39:緊急洞挖stone下是水,灌入後封頂困死窒息hp20->0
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
    if (!_roofRef && !_sideRef) { log('[emergency hole] Ceiling has no reference face and side pillar unsupported, skip ceiling, seal wall/change pillar instead', posStr()); coverName = null }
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
  log('[emergency hole] Sealing face', solid, 'seal top', roof?.name, 'sheltered=', sheltered, posStr())
  if (sheltered) { memory.shelter = { x: pp.x, y: pp.y, z: pp.z }; saveMemory(); await placeTorchIfDark(true) }
  return sheltered
}
async function shelterForNight (opts = {}) {
  const _ntShelter = nightTradeoff()
  if (!opts.explicit && _ntShelter.choice === 'continue') { // NIGHT_TRADEOFF_V1:自動庇護跟隨agent權衡;planner/Mindcraft明確任務不被否決
    sheltered = false; bot.museSheltered = false
    if (Date.now() - (globalThis.__nightTradeoffShelterLogAt || 0) > 60000) { globalThis.__nightTradeoffShelterLogAt = Date.now(); log('[night tradeoff]', _ntShelter.reason, 'Do not seal cave; escape and keep advancing', posStr()) }
    setGoal('Night tradeoff: keep advancing')
    if (isEnclosedNow()) await escapeIfEnclosed()
    return
  }
  { const _r = logNightRisk()
    if (!_r.shelterDue) log('[shelter decision] NO_THRESHOLD agent decides to seal hole, seconds to mob spawn=', _r.secondsToSpawn)
    if (_r.level === 'return') log('[shelter-return reserve] tod=', _r.tod, 'Seconds to mob spawn=', _r.secondsToSpawn, 'Reserved seconds=', _r.leadSeconds, 'Shelter distance=', _r.shelterDist, 'Start sealing cave/returning to shelter')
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
    if (solidSides >= 3 && roof0 && roof0.boundingBox === 'block') { sheltered = true; if (Date.now() - (globalThis.__lastShelteredLogAt || 0) > 60000) { globalThis.__lastShelteredLogAt = Date.now(); log('[night] Already in sealed shelter; switching to underground work') } } else sheltered = false // 審計1225:每挖一格重檢就刷一行,節流60s
  }
  if (sheltered) { await nightWork(); return } // 審計0125:移除每輪productiveWait2.5s,夜間挖礦節奏約9s/格→約5s/格,環顧/整理已在nightWork內
  { const ncS = nightCapability(); if ((ncS.enclosed || ncS.litBase) && !ncS.bedReachable) { log('[night tradeoff] Already in sealed/lit base; work inside shelter'); await nightRoutine(); return } } // NIGHT_TRADEOFF_V1:tier只是能力資訊,選庇護未封閉先封閉
  const blocks = ['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS]
  // 夜晚絕不暴露收集材料：方塊不足直接挖緊急洞封頂
  if (countAny(blocks) < 20) {
    if (await digInNow('Night shelter blocks insufficient')) { await nightWork(); return }
    log('[night] Dig-in sealing failed, do not wait on surface, brief backoff then main loop retries')
    await sleep(1000); return
  }
  if (!String(currentGoal).startsWith('night underground work') && !String(currentGoal).startsWith('Night shelter wait')) setGoal('Build shelter for the night', 'Night policy') // 審計1225:夜挖每下降一格重封一格,goal在建造/地下工作間每5s閃爍;已在夜間工作不切goal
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
  log('[shelter] place blocks', placed, 'Total sealed blocks', solidExisting, posStr())
  // 審計2325 P0:solidExisting 是放置後重數已含 placed,舊式 placed+solidExisting 雙重計數
  // 造成 11+14=25/17 假陽性,影格證實露天只靠一面土牆。改以重數總格>=16 且屋頂實心判定
  sheltered = solidExisting >= 16 && roofBlock && roofBlock.boundingBox === 'block'
  log('[shelter verification] Sealed blocks', solidExisting, '/17 roof', roofBlock?.name, 'sheltered=', sheltered)
  if (sheltered) { memory.shelter = { x: p.x, y: p.y, z: p.z }; if (!memory.base) memory.base = memory.shelter; saveMemory() }
  if (!sheltered) { log('[insufficient shelter] Dig in and seal instead'); if (await digInNow('Shelter insufficient')) await nightWork(); else await sleep(1000) }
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
      log('[dawn wait] Low health and remaining enemies not cleared; do not dig out hp=', bot.health.toFixed(1), 'Enemy=', _hostW.map(h => h.name + '@' + h.d.toFixed(1)).join(','), posStr())
      setGoal('Dawn low HP wait for remaining enemies to clear')
      await sleep(4000)
      return
    }
    globalThis.__dawnWaitKey = null; globalThis.__dawnWaitSince = 0 // 無需等待就重置累計,防舊時間戳繞過180s上限
  }
  const pp0 = bot.entity.position.floored()
  let solid0 = 0
  for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const b = bot.blockAt(pp0.offset(dx,0,dz)); const b2 = bot.blockAt(pp0.offset(dx,1,dz)); if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid0++ }
  const targetY0 = memory.shelter ? memory.shelter.y : bot.entity.position.y
  setGoal('Dawn leave shelter')
  // 審計0325:夜隧末端(-42,90)距豎井14格,solid<3舊版直接放棄,bot地下獵食/explore空轉;先沿隧道走回豎井下方再柱高
  if (memory.shelter && Math.hypot(bot.entity.position.x - memory.shelter.x, bot.entity.position.z - memory.shelter.z) > 2 && bot.entity.position.y < targetY0 - 3) {
    log('[leave at dawn] returning via night tunnel to shaft', posStr(), 'Shelter', memory.shelter)
    await gotoNear(new Vec3(memory.shelter.x, Math.floor(bot.entity.position.y), memory.shelter.z), 1, 30000)
  }
  // 夜間挖礦下降後先柱高回庇護所層
  const targetY = memory.shelter ? memory.shelter.y : bot.entity.position.y
  // 審計2058 P1:舊版跳+350ms 盲放連續24次 y 不變(12:53 UTC);改用 pillarStep 並連續失敗2次就停,交給後續挖牆/unstuck
  let guard = 0; let pillarFails = 0
  while (bot.entity.position.y < targetY - 0.5 && guard++ < 24) {
    if (!['dirt', 'cobblestone', 'cobbled_deepslate', ...PLANKS].some(n => has(n))) break
    if (await pillarStep()) pillarFails = 0
    else if (++pillarFails >= 2) { log('[pillar-up unstuck] 2 consecutive failures, stopping blind attempts y=', bot.entity.position.y.toFixed(1), 'goal', targetY); break }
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
    if (!_openL) { log('[dawn exit] direction', dx, dz, 'not dug through, switching to next direction away from enemy', posStr()); continue }
    const _beforeL = bot.entity.position.clone()
    await gotoNear(p.offset(dx, 0, dz), 0, 8000) // 只先踏入挖開格,不盲goto牆外4格繞回敵側
    if (bot.entity.position.distanceTo(_beforeL) > 0.6) {
      log('[dawn exit] toward away from enemies', dx, dz, 'Dig out of shelter', _hL ? _hL.name : 'Invincible', posStr())
      sheltered = false
      return
    }
    log('[dawn exit] direction', dx, dz, 'Dug open but failed to step in; change direction', posStr())
  }
  sheltered = true
  log('[dawn exit] failed to dig out in all four directions, keep sheltered wait/hand to escapeIfEnclosed', posStr())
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
      if (nearestHostile(6)) { log('[mining] Hostile close, hand to combat reflex hp=', Math.round(bot.health), posStr()); await fleeOrFight() } // NO_THRESHOLD
      if (await digPos(pt)) { got++; await collectDrops(10) }
    }
  }
  return got
}
// 階梯礦道：露天找不到礦就往下挖到鐵礦層，條狀採礦找鐵/煤，天黑前回地面
async function staircaseMine () {
  foodGateLog('staircaseMine')
  const nmS = isNight() ? nightMine() : { ok: false, mode: 'day' } // NIGHT_MINE_V1:夜間封閉安全挖礦不被食物門/hp12門擋
  log('[stair-mining judgment] NO_THRESHOLD stone pickaxe=', has('stone_pickaxe'), 'hp=', bot.health.toFixed(1), 'food=', bot.food, 'Cooked food=', foodStock(), 'Torches=', count('torch'))
  if (nmS.ok) log('[NIGHT_MINE_V1]', nmS.mode, nmS.reason, 'hp=', bot.health.toFixed(1), 'food=', bot.food)
  setGoal('Staircase mine tunnel dig iron')
  const stairDeadline = Date.now() + (nmS.ok ? nmS.budgetMin : foodReserve().carryCooked >= FOOD_TARGET.carry ? 8 : 4) * 60000 // NIGHT_MINE_V1 cautious只挖3分鐘
  const ironBefore = count('raw_iron') + count('iron_ingot'); const nmStartHp = bot.health
  { const p = bot.entity.position.floored(); if (!memory.mineEntrance || Math.hypot(memory.mineEntrance.x - p.x, memory.mineEntrance.z - p.z) > 80) { memory.mineEntrance = { x: p.x, y: p.y, z: p.z }; saveMemory() } }
  await scanAndMineOre()
  if (count('raw_iron') + count('iron_ingot') >= 6) return true
  let dir = { x: 1, z: 0 }
  let stairRun = 0 // STAIR_STRAIGHT_V1 straight-run length feeding heading inertia
  let guard = 0
  while (bot.entity.position.y > 38 && guard++ < 80 && Date.now() < stairDeadline) { // NO_THRESHOLD
    if (nearestHostile(12)) { log('[mine tunnel abort] Hostile approaching, flee/fight first', posStr()); await fleeOrFight(); break }
    // NO_THRESHOLD:hp 下降不停挖
    const p = bot.entity.position.floored()
    // VERTICAL_CHOICE_V1: staircase direction is scored each step (rock
    // hardness, fluid/guard veto, heading continuity for the return path)
    // instead of always +x and abandoning the mine when +x hits fluid
    { const _dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => {
        const cells = [p.offset(dx, 1, dz), p.offset(dx, 0, dz), p.offset(dx, -1, dz)]
        const digMs = cells.reduce((a, c) => { const b = bot.blockAt(c); if (!b || b.boundingBox !== 'block') return a; try { return a + bot.digTime(b) } catch { return a + 3000 } }, 0)
        const oreAhead = cells.some(c => /_ore$/.test(bot.blockAt(c)?.name || ''))
        const openCells = cells.filter(c => { const b = bot.blockAt(c); return !b || b.boundingBox !== 'block' }).length
        return { dx, dz, digMs, oreAhead, openCells, fluid: !!stairDirFluid(p, dx, dz), guarded: miningGuard(p.offset(dx, 0, dz)) }
      })
      const _dec = stairDirDecision(_dirs, { pref: [dir.x, dir.z], run: stairRun })
      if (!_dec.choice) { log('[mine tunnel] every staircase direction vetoed (fluid/guard), stop descending', posStr()); break }
      if (_dec.choice[0] !== dir.x || _dec.choice[1] !== dir.z) log('[vertical choice] staircase mine turns', dir.x, dir.z, '->', _dec.choice[0], _dec.choice[1], 'ranked=', _dec.ranked.map(x => x.dx + ',' + x.dz + ':' + (x.veto ? 'veto' : x.score)).join(' '), posStr())
      stairRun = (_dec.choice[0] === dir.x && _dec.choice[1] === dir.z) ? stairRun + 1 : 0
      dir = { x: _dec.choice[0], z: _dec.choice[1] } }
    const guardReason = miningGuard(p.offset(dir.x, 0, dir.z))
    if (guardReason) { log('[skill-digging safety] Stop digging', guardReason, posStr()); break }
    // 前方兩格高 + 前下方一格，形成下降階梯
    if (!await digPos(p.offset(dir.x, 1, dir.z))) break
    if (!await digPos(p.offset(dir.x, 0, dir.z))) break
    if (!await digPos(p.offset(dir.x, -1, dir.z))) break
    const belowFront = bot.blockAt(p.offset(dir.x * 2, -1, dir.z * 2))
    if (belowFront && ['lava','water'].includes(belowFront.name)) { log('[mine tunnel] Liquid ahead; stop descending'); break }
    await gotoNear(p.offset(dir.x, -1, dir.z), 0, 12000)
    await collectDrops(8)
    if (guard % 4 === 0) await scanAndMineOre()
    if (guard % 4 === 0) await placeTorchIfDark(true)
    if (bot.food < 18 || bot.health < 16) await eatIfNeeded()
  }
  log('[mine tunnel] Reached y=', bot.entity.position.y.toFixed(1), posStr())
  // 條狀採礦：向前挖 1x2 通道，側壁找礦
  for (let i = 0; i < 24 && (outdoorWorkOk() || isEnclosedNow() || bot.entity.position.y <= 62) && bot.health > (nmS.ok ? 2 : 10) && Date.now() < stairDeadline; i++) {
    if (nearestHostile(12)) { log('[mine tunnel abort] Strip mining, hostile approaching, flee/fight first', posStr()); await fleeOrFight(); break }
    await scanAndMineOre()
    if (count('raw_iron') + count('iron_ingot') >= 6 && count('coal') + count('charcoal') >= 2) break
    const p = bot.entity.position.floored()
    if (!await digPos(p.offset(dir.x, 1, dir.z))) break
    if (!await digPos(p.offset(dir.x, 0, dir.z))) break
    const floor = bot.blockAt(p.offset(dir.x, -1, dir.z))
    if (floor && ['lava','water','air','cave_air'].includes(floor.name)) { log('[mine tunnel] dangerous ground ahead, stopping'); break }
    await gotoNear(p.offset(dir.x, 0, dir.z), 0, 12000)
    await collectDrops(8)
    if (i % 4 === 0) await placeTorchIfDark(true)
    if (bot.food < 18 || bot.health < 16) await eatIfNeeded()
  }
  stateLog('staircaseMine complete')
  // 回地面：沿階梯 pathfinder 上行
  if (memory.mineEntrance) {
    setGoal('Return to surface to smelt iron')
    const backOk = await gotoNear(new Vec3(memory.mineEntrance.x, memory.mineEntrance.y, memory.mineEntrance.z), 2, 30000)
    if (!backOk && outdoorWorkOk()) await unstuckMove()
    log('[mine tunnel] return to surface', posStr())
  }
  log('[iron mining result] raw iron + iron ingots', ironBefore, '→', count('raw_iron') + count('iron_ingot'), posStr())
  return count('raw_iron') + count('iron_ingot') > ironBefore
}
async function collectSeeds (target = 12) { // FOOD_CORE_V1:種子保留4+播種8
  if (!await ensureSurfaceAccess('collectSeeds')) return false // audit1655
  setGoal('Collect wheat seeds')
  // NO_THRESHOLD:種子冷卻門刪除
  let fails = 0
  const tried = new Set()
  while (count('wheat_seeds') < target && fails < 8 && outdoorWorkOk()) {
    const pts = findBlocks(['short_grass','tall_grass','fern'], 48, 32, true)
      .filter(v => !tried.has(v.toString()) && Math.abs(v.y - bot.entity.position.y) <= 10) // FOOD_CHAIN_V2:24格同高無草實證0種子,擴48格/高差10.sort((a, b) => (a.distanceTo(bot.entity.position) + Math.abs(a.y - bot.entity.position.y) * 2) - (b.distanceTo(bot.entity.position) + Math.abs(b.y - bot.entity.position.y) * 2)) // SURVIVAL_B_V1丘陵地同高度±3無草,放寬±6優先近/低差小
    if (!pts.length) { globalThis.__seedNoGrassAt = Date.now(); log('[seed collection cancelled] No reachable grass at same height within 24 blocks, hand to collectFood to change area'); globalThis.__policyCancel = true; break }
    const b = bot.blockAt(pts[0]); tried.add(pts[0].toString())
    if (await digBlock(b, [])) { await collectDrops(10) } else fails++
  }
  log('[collect seeds]', count('wheat_seeds'), '/', target, 'Keep', SEED_RESERVE.wheat_seeds)
  return count('wheat_seeds') >= Math.min(target, SEED_RESERVE.wheat_seeds + 4)
}
async function farmStart () {
  setGoal('Build wheat farm (keep seeds)')
  // NO_THRESHOLD:農場門刪除
  if (count('wheat_seeds') < 4) await collectSeeds(12)
  if (!has('stone_hoe')) await ensureBasics()
  if (!has('stone_hoe') || count('wheat_seeds') === 0) { log('[farm] physical missing material: hoe=', has('stone_hoe'), 'Seeds=', count('wheat_seeds')); return false }
  const waters = findBlocks(['water'], 40, 16)
  let planted = 0
  const candidates = findBlocks(['grass_block','dirt'], 24, 48, true)
    .filter(p => Math.abs(p.y - bot.entity.position.y) <= 2 && waters.some(w => Math.abs(w.x - p.x) <= 4 && Math.abs(w.z - p.z) <= 4 && Math.abs(w.y - p.y) <= 1)) // BREAD_CHAIN_V1耕地須水源4格內保濕,無水不種
    .sort((a, b) => {
      const da = waters.length ? Math.min(...waters.map(w => a.distanceTo(w))) : 99
      const db = waters.length ? Math.min(...waters.map(w => b.distanceTo(w))) : 99
      return da - db
    })
  // AUDIT0825: hilltop with no water-adjacent dirt returned false in 0ms
  // with no reason, counted as failure and pending-resumed all daylight.
  // No feasible plot here is an environment deferral, not a failure.
  if (!candidates.length) { log('[farm] AUDIT0825 no water-adjacent dirt/grass plot within range here (waters', waters.length, '); deferring farmStart until terrain changes, not counted as failure'); globalThis.__policyCancel = true; stateLog('farmStart complete'); return false }
  for (const pt of candidates) {
    if (planted >= 16 || count('wheat_seeds') === 0) break // NO_THRESHOLD
    if (!await gotoNear(pt, 2, 15000)) continue
    const block = bot.blockAt(pt)
    if (!block || !['grass_block','dirt'].includes(block.name)) continue
    await equipBest(['stone_hoe'])
    await lookAtSmooth(pt.offset(0.5, 1, 0.5))
    try { await withTimeout(bot.activateBlock(block), 6000, 'till') } catch (e) { log('[till soil failed]', e.message); continue }
    await sleep(500)
    const tilled = bot.blockAt(pt)
    if (!tilled || tilled.name !== 'farmland') { log('[tilling verification failed]', tilled?.name); continue }
    await equipBest(['wheat_seeds'])
    try { await withTimeout(bot.activateBlock(tilled), 6000, 'Sow seeds') } catch (e) { log('[sowing failed]', e.message); continue }
    await sleep(400)
    const crop = bot.blockAt(pt.offset(0, 1, 0))
    if (crop && crop.name === 'wheat') { planted++; log('[farm] planted wheat', pt.toString(), 'total', planted) }
  }
  if (planted > 0) { await applyBoneMeal(); if (has('torch')) await placeAt(bot.entity.position.floored().offset(1, 0, 0), 'torch').catch(() => {}); const p = bot.entity.position.floored(); memory.farm = { x: p.x, y: p.y, z: p.z, planted, seedReserve: SEED_RESERVE.wheat_seeds, establishedAt: new Date().toISOString() }; saveMemory(); log('[farm built]', memory.farm, 'Seeds remaining', count('wheat_seeds')) }
  stateLog('farmStart complete')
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
    if (roofed && !bot.vehicle) { log('[starter base] NO_THRESHOLD underground, escape first then build', posStr()); await unstuckMove() } }
  // HOME_BUILD_V1:選址是唯一的家錨點,統一 base/places.home,避免回家/放床/存箱各指一處
  if (sb.site) {
    memory.base = { ...sb.site }
    memory.places = memory.places || {}
    const _home = memory.places.home
    if (!_home || Math.hypot(_home.x - sb.site.x, _home.z - sb.site.z) > 8) {
      memory.places.home = { ...sb.site, seenAt: Date.now(), stale: false, source: 'starterBase-site' }
      log('[build home] Unified home anchor places.home/base = site selection', JSON.stringify(sb.site))
    }
    // 階段依實掃清單重算:牆未齊先補牆(舊版牆42/46就跳屋頂),家具缺件回家具,屋頂齊才裝門
    if (bot.entity.position.distanceTo(new Vec3(sb.site.x, sb.site.y, sb.site.z)) <= 32) {
      const _c = sbScan()
      const _stage = !_c.walls ? 'walls' : (!_c.table || !_c.furnace || !_c.chest || !_c.torch) ? 'furnish' : !_c.roof ? 'roof' : !_c.door ? 'door' : 'food'
      if (sb.stage !== _stage && sb.stage !== 'materials') { log('[build house] phase recalculated', sb.stage, '->', _stage, 'Wall', sb.wallsSolid, '/46 roof', sb.roofSolid, '/25 missing pieces', homeBuildInfo().missing.join('、')); sb.stage = _stage }
    }
    saveMemory()
  }
  setGoal('Opening basics course: build home/bed/shield/weapon/armor (' + sb.stage + ')')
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
    if (!best) { log('[starter base] No flat site nearby, move directionally to new area'); await explore(32, null, 'relocate'); return progress() }
    sb.site = { x: best.ctr.x, y: best.ctr.y, z: best.ctr.z }; sb.stage = 'materials'
    memory.base = { ...sb.site }; saveMemory()
    log('[starter base] site selection', best.ctr.toString(), 'nearby trunks', best.trees, 'score', best.score)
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
    if (sbMatCount() >= 40 && doorReady) { sb.stage = 'walls'; saveMemory(); log('[opening base] Materials ready; building materials', sbMatCount()); return true }
    if (countAny(LOGS) + countAny(PLANKS) / 4 < 12) await gatherLogs(14)
    else if (countAny(['cobblestone', 'cobbled_deepslate']) < 24 && inv().some(i => i.name.endsWith('_pickaxe'))) await mineStone(24)
    else await gatherLogs(14)
    await ensureBasics() // 石劍/石斧/熔爐/箱子/門順手合成
    log('[starter base] preparing materials building materials', sbMatCount(), '/40 planks', countAny(PLANKS), 'cobblestone', countAny(['cobblestone', 'cobbled_deepslate']), 'Dirt', count('dirt'))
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
    sbScan(); log('[starter base] solid wall', sb.wallsSolid, '/46')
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
    if (!c0.table) { if (!has('crafting_table')) await ensureBasics(); if (await placeInside(0, -1, 'crafting_table')) { memory.tableHome = { x: s.x, y: s.y, z: s.z - 1 }; delete memory.tempCraftingTable; saveMemory(); log('[crafting table] Base table anchored', memory.tableHome) } } // TABLE_CARRY_V1:基地只留這一台
    if (!c0.furnace) { if (!has('furnace')) await ensureBasics(); await placeInside(1, -1, 'furnace') }
    if (!c0.chest) { if (!has('chest')) await ensureBasics(); if (await placeInside(1, 0, 'chest')) { memory.chest = { x: s.x + 1, y: s.y, z: s.z }; } }
    if (!c0.bed) {
      const wool = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      if (!inv().some(i => i.name.endsWith('_bed')) && wool >= 3) await ensureBasics()
      const bedItem = inv().find(i => i.name.endsWith('_bed'))
      if (bedItem) {
        await gotoNear(s.offset(-1, 0, 1), 0.5, 20000) // 站南側朝北放,床頭向北佔西牆兩格
        await placeAt(s.offset(-1, 0, 0), bedItem.name)
      } else if (bedOpportunity().ok && !huntCooling('sheep')) { log('[starter base] handy sheep make bed wool=', wool, bedOpportunity().reason); await hunt('sheep') } // BED_OPPORTUNISTIC_V1
      else log('[starter base] no bed and no handy sheep, sealed shelter+torches overnight, finish chest/roof/door first, do not look for sheep')
    }
    if (!c0.torch) {
      if (!has('torch')) await craftTorches(8)
      if (has('torch')) await placeAt(s.offset(1, 0, 1), 'torch')
    }
    const c1 = sbScan()
    log('[opening base] Furniture', JSON.stringify({ table: c1.table, furnace: c1.furnace, chest: c1.chest, bed: c1.bed, torch: c1.torch }))
    if (c1.chest) memory.chest = { x: s.x + 1, y: s.y, z: s.z } // SURVIVAL_B_V1基地箱子為現行錨點,不再指舊箱
    if (c1.bed) { const _sbBed = findBlocks(OPP_BEDS, 6, 4).filter(pt => Math.abs(pt.x - s.x) <= 2 && Math.abs(pt.z - s.z) <= 2)[0]; recordBed(_sbBed || { x: s.x - 1, y: s.y, z: s.z }, 'starterBase') } // BED_HOME_V1
    if (c1.table && c1.furnace && c1.chest && c1.torch && !c1.roof) { sb.stage = 'roof'; memory.base = { ...sb.site }; log('[starter base] furniture (except bed) complete, seal roof first instead of idly waiting for sheep') } // SURVIVAL_B_V1床解耦:無羊時基地永遠無屋頂/門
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
    sbScan(); log('[starter base] Solid roof', sb.roofSolid, '/25')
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
    const c = sbScan(); c.perimeterLight = true; log('[starter base] Door', c.door, 'Lighting outside door checked')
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
      log('[starter base] curriculum complete checklist=', JSON.stringify(sb.checklist), 'site=', s.toString())
      return true
    }
    await collectFood()
    saveMemory(); return progress() || foodReserve().deficitScore < reserve.deficitScore
  }
  sb.stage = 'site'; saveMemory(); return false
}

async function animalPen () {
  setGoal('Build animal pen (keep breeding stock)')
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
  log('[animal pen] Place fence', placed, 'Center', center.toString())
  if (placed >= 8) { memory.animalPen = { x: center.x, y: center.y, z: center.z, fences: placed, breedingReserve: 2, establishedAt: new Date().toISOString() }; saveMemory(); log('[animal pen built]', memory.animalPen, 'Adult breeding animals', JSON.stringify(adultAnimalCounts(48))) }
  stateLog('animalPen complete')
  return placed >= 8
}
async function treehouseStart () {
  setGoal('Treehouse base main structure')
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
  log('[treehouse] main structure place blocks', placed, 'Center', c.toString(), 'platform y=', baseY + 4)
  if (placed >= 16) { memory.treehouse = { x: c.x, y: baseY + 4, z: c.z, blocks: placed }; memory.base = memory.treehouse; saveMemory() }
  stateLog('treehouse complete')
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
  if (made) log('[bread chain] wheat->bread', before, '->', count('bread'), 'Keep wheat', count('wheat'), 'Cooked food', countAny(COOKED_FOODS), '/8 chest', foodReserve().chestCooked, '/16')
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
    try { await lookAtSmooth(pt.offset(0.5, 0.5, 0.5)); await withTimeout(bot.activateBlock(b), 4000, 'Bone meal ripening'); applied++ } catch {}
    await sleep(300)
  }
  if (applied) log('[bread chain] Bone meal ripens wheat', applied, ' plants; bone meal remaining', count('bone_meal'))
  return applied
}
async function forageFood () {
  const before = countAny(FOODS) + count('wheat')
  setGoal('Gather food (berries/crops/hay/melon)')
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
    try { await lookAtSmooth(pt.offset(0.5, 0.5, 0.5)); await withTimeout(bot.activateBlock(b), 4000, 'Pick sweet berries') } catch {}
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
  log('[gather income]', 'Food/wheat increment', gained, 'Cooked food', countAny(COOKED_FOODS), 'inventory food', countAny(FOODS))
  return gained > 0
}
async function fishFood () {
  const before = countAny(FOODS)
  if (!has('fishing_rod')) {
    if (count('string') < 3 || count('stick') < 3) { log('[fishing cancelled] no fishing rod and string<3 or sticks<3'); return false } // SURVIVAL_B_V1熟食0時釣竿優先於留線做弓
    const table = await ensureTable(); if (!table || !await craft('fishing_rod', 1, table)) return false
  }
  const waters = findBlocks(['water'], 20, 16, true).filter(pt => Math.abs(pt.y - bot.entity.position.y) <= 3)
  if (!waters.length || physicallyInWater()) { log('[fishing cancelled] no safe shore water nearby or player in water'); return false }
  const water = waters[0]
  if (bot.entity.position.distanceTo(water) > 8) await gotoNear(water, 5, 20000)
  if (physicallyInWater() || nearestHostile(12)) { log('[fishing cancelled] entered water or hostile approaching'); return false }
  setGoal('fish by shore to replenish food')
  await equipBest(['fishing_rod'])
  await lookAtSmooth(water.offset(0.5, 0.2, 0.5))
  try {
    await withTimeout(bot.fish(), 40000, 'Fishing wait')
  } catch (e) {
    log('[fishing unsuccessful]', e.message)
    try { bot.activateItem() } catch {}
    await sleep(500)
  }
  await collectDrops(10)
  const gained = countAny(FOODS) - before
  log('[fishing income]', 'food increment', gained, 'raw fish', count('cod') + count('salmon'))
  return gained > 0
}
async function collectFood () { // FOOD_CORE_V1 collectFood
  { const _h = nearestHostile(16); if (_h) { log('[food core] NO_THRESHOLD hostile info', _h.name, 'Hand to combat reflex to judge'); requestReflex('hostile_near') } }
  if (!await ensureSurfaceAccess('collectFood')) return false // audit1655
  const startReserve = foodReserve(); const farm0 = !!memory.farm; const pen0 = !!memory.animalPen
  const sources = []
  const deadline = Date.now() + 4 * 60000
  const tod0 = bot.time ? bot.time.timeOfDay : 6000
  setGoal('Core resident collect food carried' + startReserve.carryCooked + '/8 chest' + startReserve.chestCooked + '/8')
  log('[food core start]', 'Cooked food on hand', startReserve.carryCooked + '/4', 'Chest cooked food', startReserve.chestCooked + '/8', 'Raw food', startReserve.carryRaw, 'Farm', !!memory.farm, 'animal pen', !!memory.animalPen, 'Seeds', JSON.stringify(startReserve.seeds), posStr())
  const progress = () => { const r = foodReserve(); return r.deficitScore < startReserve.deficitScore || r.carryCooked + r.chestCooked > startReserve.carryCooked + startReserve.chestCooked || (!farm0 && !!memory.farm) || (!pen0 && !!memory.animalPen) }
  const finish = async (finalize = true) => { if (finalize && count('wheat') >= 3) { sources.push('bread'); await craftBread() }
    if (finalize && (countAny(RAW_FOOD_ITEMS) || memory.pendingFurnace)) { sources.push('cook'); await cookFood() } // FOOD_CHAIN_V2無熔爐物品也烹飪,cookFood自合熔爐
    const r1 = foodReserve()
    if (finalize && (r1.carryCooked > FOOD_TARGET.carry || (r1.deficitCarry > 0 && r1.chestCooked > 0)) && chestFeasible()) { sources.push('chest'); await chestDepositWithdraw() }
    const r = foodReserve()
    memory.foodCore = { lastAt: new Date().toISOString(), sources, carryCooked: r.carryCooked, chestCooked: r.chestCooked, secure: r.secure }
    saveMemory()
    log('[food core end]', 'Source', sources.join('>') || 'none', 'Cooked food on hand', startReserve.carryCooked, '->', r.carryCooked, '/4', 'Chest cooked food', startReserve.chestCooked, '->', r.chestCooked, '/8', 'Raw food', r.carryRaw, 'Farm', !!memory.farm, 'animal pen', !!memory.animalPen, 'Target met', r.secure)
    return progress()
  }
  // NO_THRESHOLD:夜晚/地下食物門刪除
  if (memory.pendingFurnace) { sources.push('retrieveFurnace'); await retrievePendingFurnace() }
  if (countAny(RAW_FOOD_ITEMS) > 0) { sources.push('cook'); await cookFood() } // FOOD_CHAIN_V2取回生食後重判,不用舊快照
  // NO_THRESHOLD:熟食達標停收集門刪除
  { const r = foodReserve(); if (((r.deficitCarry > 0 && r.chestCooked > 0) || (!r.chestKnown && memory.chest && bot.entity.position.distanceTo(new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)) < 24)) && chestFeasible()) { sources.push('chest-check'); await chestDepositWithdraw() } }
  if (foodReserve().secure) return finish()
  // BREAD_CHAIN_V1 無動物時農場鏈優先,不空轉狩獵:麵包->收割/催熟->種子/建農場
  { const animals = Object.values(adultAnimalCounts(48)).reduce((a, b) => a + b, 0)
    if (animals === 0 && outdoorWorkOk() && nightRisk().secondsToSpawn > 120) {
      log('[bread chain] No adult animals within 48 blocks; farm chain takes priority (wheat', count('wheat'), 'Seeds', count('wheat_seeds'), 'Farm', !!memory.farm, ')')
      if (count('wheat') >= 3) { sources.push('bread-first'); await craftBread() }
      const _farmEmpty = memory.farm && farmEmptyDecision({ mature: memory.farm.lastHarvest > 0, immature: false, seeds: count('wheat_seeds'), wheat: count('wheat') }) && (memory.farm.emptyUntil || 0) > Date.now()
      if (_farmEmpty) { log('[bread chain] farm is empty (no crops/seeds/wheat), collect seeds and replant instead of zero-harvest farmCycle loop FOOD_CHAIN_V2'); sources.push('seeds-reseed-first'); await collectSeeds(12); sources.push('farmStart-reseed-first'); await farmStart() }
      else if (memory.farm && bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)) <= 40) { sources.push('farmCycle-first'); await farmCycle() }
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
  { const gate = beginnerOpeningGate(foodReserve(), inv().some(i => i.name.endsWith('_bed')) || !!memory.bed, has('chest') || !!memory.chest, !!(memory.starterBase && memory.starterBase.done)); if (!gate.openingComplete && foodReserve().carryCooked >= 4) { log('[beginner start] Cooked food reached 4 after hunting, switch to bed/base'); return finish() } }
  if (!foodReserve().secure && Date.now() < deadline && outdoorWorkOk() && nightRisk().secondsToSpawn > 60) { sources.push('forage'); await forageFood() }
  if (!foodReserve().secure && Date.now() < deadline && outdoorWorkOk() && nightRisk().secondsToSpawn > 90 && (has('fishing_rod') || count('string') >= 3)) { sources.push('fish'); await fishFood() } // SURVIVAL_B_V1釣竿配方線3
  // 本地無動物/採集/種子時先換區或回已知生活圈,再建農場;避免在石坑重試不可達目標
  if (!progress() && outdoorWorkOk() && nightRisk().secondsToSpawn > 180 && bot.health >= 10 && !nearestHostile(12) && ['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)) && (memory.bed || memory.base || (beginnerAnchor().dist ?? 0) <= 32 || (bot.health >= 14 && nightRisk().secondsToSpawn > 300))) { // ARBITER_V1白天滿血有武器可換區,無錨點不再困死無動物區 // audit2055死亡#49:空背包無武器explore55換區入蜘蛛區被殺,先重建工具武器再換區
    sources.push('relocate-food-source')
    globalThis.__huntNoAnimalUntil = 0; globalThis.__huntNoAnimalMap = {} // SURVIVAL_B_V1換區後舊區無動物冷卻失效
    const _relocFrom = bot.entity.position.clone()
    let moved = await explore(32, foodPlainsAngle(), 'relocate') // EXPLORE_DEPRIORITIZE_V1:定向找食物限距
    if (!moved && bot.entity.position.distanceTo(_relocFrom) >= 20) { moved = true; log('[food area switch] explore returned false but actually moved', bot.entity.position.distanceTo(_relocFrom).toFixed(1), 'blocks, treated as zone changed, keep hunting, do not return to distant farm') } // SURVIVAL_B_V1:04:13移動53格因敵對中止回false,跳過換區狩獵改跑53格外農場零進帳
    if (!moved && (bot.time?.timeOfDay ?? 6000) < 8000) {
      const anchors = [memory.base, memory.bed, memory.starterBase && memory.starterBase.site].filter(Boolean)
        .map(a => new Vec3(a.x, a.y, a.z))
        .filter(a => { const d = bot.entity.position.distanceTo(a); return d > 20 && d < 90 })
        .sort((a, b) => bot.entity.position.distanceTo(a) - bot.entity.position.distanceTo(b))
      if (anchors.length) { log('[food area switch] Exploration has no path; return to known living area', anchors[0].toString()); moved = await gotoNear(anchors[0], 4, 45000) }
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
  } else if (memory.farm && bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)) > 40 && foodReserve().carryCooked < 4) { log('[food core] Farm at', Math.round(bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z))), 'blocks away and cooked food<4, do not run back empty to farm, local hunting/seeds first'); if (count('wheat_seeds') < SEED_RESERVE.wheat_seeds + 4) { sources.push('seeds-local'); await collectSeeds(12) } } // SURVIVAL_B_V1
  else if (memory.farm && !foodReserve().secure) { sources.push('farmCycle'); const _fc = await farmCycle(); if (!_fc && !progress() && outdoorWorkOk() && nightRisk().secondsToSpawn > 150 && count('wheat_seeds') < SEED_RESERVE.wheat_seeds + 4) { log('[food core] farm idling with no harvest and too few seeds, gather more seeds and replant, do not skip just because farm=true'); sources.push('seeds-reseed'); await collectSeeds(12); sources.push('farmStart-reseed'); await farmStart() } } // audit0555:farm=true但無作物/種子0時舊版只farmCycle瞬間0進帳,collectFood 0-1s快失敗熔斷,低血explore亂走
  if (!memory.animalPen && outdoorWorkOk() && nightRisk().secondsToSpawn > 150 && Date.now() < deadline) {
    const fences = countAny(PLANKS.map(n => n.replace('_planks', '_fence')))
    if (fences >= 10 || countAny(PLANKS) >= 16) { sources.push('animalPen'); await animalPen() }
    else log('[animal pen deferred] insufficient fences/planks', fences, countAny(PLANKS), 'get food income first, do not spend all day preparing materials')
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
  // AUDIT0825: at hp<=1.5 hunt() deliberately deferred (chasing prey would
  // likely kill the bot) and relocate requires hp>=10, so no local food
  // source was actually attempted; clearing the flag here turned that
  // deferral into a counted failure + pending loop all daylight. Keep it
  // a policy deferral (pending now waits 30s, AUDIT0825) so fallback
  // tasks can run; only clear when healthy enough that sources were tried.
  if (!progress() && bot.health <= 1.5) { globalThis.__policyCancel = true; log('[food core] AUDIT0825 hp', bot.health.toFixed(1), 'too low to hunt/relocate and no local food income; deferring collectFood, not counted as failure') }
  else if (!progress() && outdoorWorkOk() && nightRisk().secondsToSpawn > 60) globalThis.__policyCancel = false // audit0555:白天無動物/無採集/農場空轉是真無進展,不是黃昏政策;清hunt殘留旗標防pending立即重試3次+快失敗熔斷
  return finish()
}

const CROPS = { wheat: { seed: 'wheat_seeds', mature: 7 }, carrots: { seed: 'carrot', mature: 7 }, potatoes: { seed: 'potato', mature: 7 }, beetroots: { seed: 'beetroot_seeds', mature: 3 } }
async function farmCycle () { // FOOD_CORE_V1 farmCycle
  setGoal('Harvest farm, replant, keep seeds')
  // FOOD_CHAIN_V2:空田冷卻中且無種子不遠征重跑零收穫
  if (memory.farm && (memory.farm.emptyUntil || 0) > Date.now() && count('wheat_seeds') === 0 && count('wheat') < 3) { log('[farm empty deferral] no crops/seeds/wheat, deferred until seeds collected FOOD_CHAIN_V2'); globalThis.__policyCancel = true; lastFailureReason = 'Farm empty: collect seeds and replant first'; return false }
  // audit2225:刷怪夜+農場遠(>24)不離庇護遠征,死亡#89根因;農場近或tier3夜行能力才夜耕,白天照常前往
  if (memory.farm && isNight() && nightRisk().surfaceSpawn && nightCapability().tier < 3) {
    const _fd = bot.entity.position.distanceTo(new Vec3(memory.farm.x, memory.farm.y, memory.farm.z))
    if (_fd > 24) { log('[farm night deferral] Farm', Math.round(_fd), ' blocks away; on mob-spawn nights work inside shelter first, harvest after daylight, not counted as failure audit2225'); globalThis.__policyCancel = true; lastFailureReason = 'Night farm far away' + Math.round(_fd) + ' blocks, deferred until dawn'; return false }
  }
  if (memory.farm) {
    const f = new Vec3(memory.farm.x, memory.farm.y, memory.farm.z)
    if (bot.entity.position.distanceTo(f) > 24) await gotoNear(f, 3, 30000)
    if (bot.entity.position.distanceTo(f) > 24) log('[farm] NO_THRESHOLD farm anchor far, sweeping crops at current location', Math.round(bot.entity.position.distanceTo(f)), ' blocks')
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
        try { await withTimeout(bot.activateBlock(soil), 4000, 'Replant'); replanted++ } catch {}
      }
    }
  }
  await collectDrops(10)
  // FOOD_CHAIN_V2:空耕地直接播種,不等farmStart重建
  let plantedEmpty = 0
  if (count('wheat_seeds') > 0) for (const pt of findBlocks(['farmland'], 20, 24)) { if (!count('wheat_seeds') || plantedEmpty >= 16) break; const above = bot.blockAt(pt.offset(0, 1, 0)); if (above && above.name !== 'air') continue; if (bot.entity.position.distanceTo(pt) > 3) await gotoNear(pt, 2, 12000); await equipBest(['wheat_seeds']); try { await lookAtSmooth(pt.offset(0.5, 1, 0.5)); await withTimeout(bot.activateBlock(bot.blockAt(pt)), 4000, 'Sow empty farmland'); plantedEmpty++ } catch {} }
  if (plantedEmpty) log('[farm] sowed empty farmland', plantedEmpty, 'seeds remaining', count('wheat_seeds'))
  replanted += plantedEmpty
  // 小麥留4繁殖飼料,超額做麵包;馬鈴薯留2種源,其餘烤熟
  await craftBread() // BREAD_CHAIN_V1
  if (count('potato') > SEED_RESERVE.potato) await cookFood()
  const _immature = Object.keys(CROPS).some(n => findBlocks([n], 20, 4).length > 0)
  if (memory.farm) { memory.farm.lastCycleAt = new Date().toISOString(); memory.farm.lastHarvest = harvested; if (farmEmptyDecision({ mature: harvested > 0, immature: _immature, seeds: count('wheat_seeds'), wheat: count('wheat') })) { memory.farm.emptyUntil = Date.now() + 10 * 60000; log('[farm empty] zero harvest, no crops/seeds/wheat; defer farmCycle 10min, collect seeds and replant FOOD_CHAIN_V2') } else memory.farm.emptyUntil = 0; saveMemory() }
  log('[farm income]', 'Harvest', harvested, 'Replant', replanted, 'Wheat', before.wheat, '->', count('wheat'), 'Carrot', before.carrot, '->', count('carrot'), 'Potato', before.potato, '->', count('potato'), 'Seeds', before.seeds, '->', count('wheat_seeds') + count('beetroot_seeds'), 'Cooked food', before.cooked, '->', countAny(COOKED_FOODS))
  return harvested > 0 || countAny(COOKED_FOODS) > before.cooked
}
const BREED_FOOD = { cow: 'wheat', sheep: 'wheat', pig: 'carrot', chicken: 'wheat_seeds', rabbit: 'carrot' }
async function breedAnimals () { // FOOD_CORE_V1 breed
  setGoal('Breed livestock (keep feed)')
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
      try { await withTimeout(bot.useOn(animal), 4000, 'Feed to breed'); fed++ } catch (e) { log('[breeding feeding failed]', species, e.message) }
      await sleep(600)
    }
    await sleep(3000)
    const babiesAfter = Object.values(bot.entities).filter(e => e.name === species && isBabyAnimal(e)).length
    log('[breeding income]', species, 'feed', fed, 'Adult', adults.length, 'Juvenile', babiesBefore, '->', babiesAfter, 'Feed remaining', count(food))
    return fed >= 2 && babiesAfter > babiesBefore
  }
  log('[breeding cancelled] Fewer than 2 adult breeding animals nearby or feed below reserve')
  globalThis.__policyCancel = true
  return false
}
async function tradeVillager () {
  setGoal('Villager trading')
  const villager = Object.values(bot.entities) // ENTITY_PERCEPTION_V1: wandering trader trades too
    .filter(e => ['villager', 'wandering_trader'].includes(e.name) && e.position && bot.entity.position.distanceTo(e.position) < 48)
    .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0]
  if (!villager) { log('[trading] no villager/wandering_trader nearby'); return false } log('[trading] target', villager.name, Math.round(bot.entity.position.distanceTo(villager.position)), 'blocks')
  if (bot.entity.position.distanceTo(villager.position) > 3) await gotoNear(villager.position, 2, 20000)
  try {
    const window = await withTimeout(bot.openVillager(villager), 10000, 'Start villager trading')
    const trades = window.trades || []
    log('[trade] available trades', trades.length, trades.map(t => `${t.inputItem1?.name}x${t.inputItem1?.count}→${t.outputItem?.name}x${t.outputItem?.count}`).join(' | '))
    // 安全政策：只做綠寶石換食物/工具，或農作物換綠寶石；不亂花稀有物
    const idx = trades.findIndex(t => !t.tradeDisabled && (
      (t.inputItem1?.name === 'emerald' && (FOODS.includes(t.outputItem?.name) || t.outputItem?.name === 'enchanted_book') && count('emerald') >= t.inputItem1.count + 2) ||
      (['wheat','carrot','potato','beetroot'].includes(t.inputItem1?.name) && t.outputItem?.name === 'emerald' && count(t.inputItem1.name) >= t.inputItem1.count + 8)
    ))
    if (idx < 0) { log('[trade] No trade meeting safety policy'); bot.closeWindow(window); return false }
    await withTimeout(bot.trade(window, idx, 1), 10000, 'execute trade')
    log('[trade] Completed No.', idx, 'items', invStr())
    bot.closeWindow(window)
    return true
  } catch (e) { log('[trade failed]', e.message); return false }
}
async function enchantGear () {
  setGoal('Enchant gear')
  if (count('lapis_lazuli') < 3 || (bot.experience && bot.experience.level < 3)) { log('[enchant] Insufficient lapis lazuli or levels', count('lapis_lazuli'), bot.experience?.level); return false }
  const tables = findBlocks(['enchanting_table'], 32, 4)
  if (!tables.length) { log('[enchant] no enchanting table nearby'); return false }
  const target = ['diamond_pickaxe','iron_pickaxe','diamond_sword','iron_sword','iron_chestplate','diamond_chestplate'].map(n => inv().find(i => i.name === n && !(i.enchants && i.enchants.length))).find(Boolean); log('[technique-enchanting] Priority pickaxe>sword>armor target', target?.name, 'Level', bot.experience?.level, bot.experience?.level >= 30 ? 'Can reach level 30' : 'Below 30, trade/quartz to level up first')
  if (!target) { log('[enchanting] No gear awaiting enchanting'); return false }
  if (bot.entity.position.distanceTo(tables[0]) > 4) await gotoNear(tables[0], 2, 20000)
  const tableBlock = bot.blockAt(tables[0])
  try {
    const table = await withTimeout(bot.openEnchantmentTable(tableBlock), 10000, 'Open enchanting table')
    await table.putTargetItem(target)
    await table.putLapis(item('lapis_lazuli'))
    await sleep(800)
    const choices = table.enchantments || []
    log('[enchanting] options', JSON.stringify(choices))
    const choice = choices.findIndex(c => c && c.level <= bot.experience.level)
    if (choice < 0) { await table.takeTargetItem(); bot.closeWindow(table); return false }
    await withTimeout(table.enchant(choice), 10000, 'Perform enchanting')
    await table.takeTargetItem()
    bot.closeWindow(table)
    log('[enchant] Complete', target.name, invStr())
    return true
  } catch (e) { log('[enchant failed]', e.message); return false }
}
// 地獄門框（minecraft-mcp buildNetherPortal 設計改寫）：只在規劃明確要求且材料齊全時由人工/規劃觸發，不自動進地獄
async function buildNetherPortalFrame () {
  if (count('obsidian') < 10 || !has('flint_and_steel')) { log('[Nether portal] insufficient obsidian or flint and steel'); return false }
  const base = bot.entity.position.floored().offset(2, 0, 0)
  const frame = []
  for (let dy = 0; dy < 5; dy++) { frame.push(base.offset(0, dy, 0)); frame.push(base.offset(3, dy, 0)) }
  frame.push(base.offset(1, 0, 0), base.offset(2, 0, 0), base.offset(1, 4, 0), base.offset(2, 4, 0))
  let placed = 0
  for (const pt of frame) { if (await placeAt(pt, 'obsidian')) placed++ }
  log('[Nether portal] placing frame', placed, '/12 (not lit, entering Nether needs planning confirmation)')
  return placed >= 8
}
// collectblock 礦脈整串採集（背包滿自動存基地箱子）
async function collectVein (block) {
  if (!bot.collectBlock || !block) return false
  try {
    if (memory.chest) bot.collectBlock.chestLocations = [new Vec3(memory.chest.x, memory.chest.y, memory.chest.z)]
    await withTimeout(bot.collectBlock.collect(block, { ignoreNoPath: true }), 60000, 'ore vein gathering')
    return true
  } catch (e) { log('[vein mining failed]', e.message); return false }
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
    inWater: physicallyInWater(), enclosed: isEnclosedNow(), trapped: isEnclosedNow() || (typeof hasRoofAbove === 'function' && hasRoofAbove() && pos.y <= 68), anchor, chest, // AUDIT0555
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
      log('[strategic death store first]', isDouble ? 'Place against existing chest to expand to double chest (54 slots)' : 'Place supply chest nearby', JSON.stringify(pos)); return bot.blockAt(t)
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
      // AUDIT0555:箱在下方8-15格 goto 90s No path 反覆 aborted;短逾時試一次,不可達就就近放箱/中止冷卻
      if (bot.entity.position.distanceTo(pos) > 4) await gotoNear(pos, 2, Math.min(20000, 6000 + bot.entity.position.distanceTo(pos) * 600))
      const b = bot.blockAt(pos)
      if (b && ['chest', 'trapped_chest', 'barrel'].includes(b.name)) { chestBlock = b; break }
      log('[strategy death store first] recorded chest missing/not loaded, try next', JSON.stringify(near))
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
    setGoal('Strategic death: store supplies first: put into chest by importance (' + cpos.x + ',' + cpos.y + ',' + cpos.z + ')reset only after verification')
    if (bot.entity.position.distanceTo(chestBlock.position) > 4) await gotoNear(chestBlock.position, 2, 30000)
    if (bot.entity.position.distanceTo(chestBlock.position) > 5) return false
    await lookAtSmooth(chestBlock.position.offset(0.5, 0.5, 0.5))
    const chest = await withTimeout(bot.openContainer(chestBlock), 10000, 'strategic death chest opening')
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
    log('[strategic death chest plan] Chest capacity', cap, 'free slot', freeSlots, 'to stash', items.length, ' types, sorted storage', plan.store.length, ' types overflow', plan.overflow.length, ' seeds/' + plan.overflowSlots + 'blocks need chest expansion', plan.extraChestsNeeded, plan.storeAll ? '(capacity enough, store all)' : '(store the most important first:' + plan.store.slice(0, 5).map(i => i.name).join(',') + ')')
    for (const it of plan.store) {
      try { await chest.deposit(it.type, null, it.count); contentsAgg[it.name] = (contentsAgg[it.name] || 0) + it.count; log('[strategy-death chest deposit]', it.name, 'x' + it.count, 'Importance', it.importance) }
      catch (e) { log('[strategy death chest storage failed]', it.name, e.message) }
      await sleep(60)
    }
    try { const ci = chest.containerItems(); recordChestContents(cpos, Object.fromEntries([...new Set(ci.map(i => i.name))].map(n => [n, ci.filter(j => j.name === n).reduce((a, j) => a + j.count, 0)]))) } catch {} // CHEST_MEMORY_RETRIEVE_V1
    try { chest.close() } catch {}
    const remaining = toStoreItems()
    if (!remaining.length) break
    if (reserveChestMat && plan.storeAll) { reserveChestMat = false; continue } // 無溢出:預留材料也補存進同箱
    // 溢出:擴箱。先貼既有箱成雙箱,不行就近新箱;材料不足(8木板)就停
    log('[strategy-death expand chest] Overflow remaining', remaining.map(i => i.name + 'x' + i.count).join(','), 'try expanding to double chest/making new chest (8 planks)')
    reserveChestMat = false
    const expanded = await placeStrategyChest(chestBlock)
    if (!expanded) { log('[strategy death chest expansion failed] no materials/no space to expand chest, leave least important supplies'); break }
    chestBlock = expanded
  }
  globalThis.__strategyDepositChests = depositChests
  globalThis.__strategyDepositChest = depositChests[0]
  globalThis.__strategyDepositContents = contentsAgg
  saveMemory()
  const remaining = toStoreItems()
  const remValue = deathCostDecision(remaining).itemValue
  const remImportant = remaining.filter(i => strategyItemImportance(i.name) >= 1.2)
  log('[strategic death stashing complete] stashed in chest', JSON.stringify(depositChests), 'Contents', JSON.stringify(contentsAgg), 'Carried remaining', invStr(), 'residual value', remValue, 'important residue', remImportant.map(i => i.name).join(',') || 'none')
  if (remImportant.length || remValue >= 8) { log('[strategic death aborted] Important supplies not fully stored (insufficient capacity and cannot expand chest); do not suicide'); return false }
  if (remaining.length) log('[strategic death] only least important supplies unstashed (expanding chest costs more than their value), agent judges reset is OK:', remaining.map(i => i.name + 'x' + i.count).join(','))
  return true
}
function recordStrategyAbort (reason) { // AUDIT0555_STORE_TRAP_V1
  const prev = memory.strategyDeathAbort || {}
  const attempts = (Date.now() - (prev.at || 0) < 3600000) ? (prev.attempts || 0) + 1 : 1
  const d = strategyAbortDecision({ attempts, reason, retrievePending: !!(memory.strategyDeath && memory.strategyDeath.retrievePending), trapped: isEnclosedNow() || (typeof hasRoofAbove === 'function' && hasRoofAbove()) })
  memory.strategyDeathAbort = { at: Date.now(), until: Date.now() + d.cooldownMs, attempts, reason, nextAction: d.nextAction }
  if (memory.strategyDeath) memory.strategyDeath.abortAt = Date.now()
  saveMemory(); log('[strategy death abort cooldown]', reason, 'attempts', attempts, 'cooldownMin', Math.round(d.cooldownMs / 60000), 'next', d.nextAction)
  return d
}
function resetFeasibilityNow () { // AUDIT0555 存前驗證:頭頂淨空/天花板可挖/墊高料
  const pp = bot.entity.position.floored(); let clearAbove = 0; let ceiling = null
  for (let dy = 2; dy <= 24; dy++) { const b = bot.blockAt(pp.offset(0, dy, 0)); if (b && b.boundingBox === 'block') { ceiling = b; break } clearAbove++ }
  return strategyResetFeasibility({ hp: bot.health, clearAbove, ceilingDiggable: !!(ceiling && !['bedrock', 'obsidian'].includes(ceiling.name)), hasPickaxe: countAny(['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe']) > 0, pillarBlocks: count('cobblestone') + count('dirt') })
}
async function strategyDeathReset () {
  // AUDIT0555:中止冷卻內不重觸發 store-first(舊版每60s重試不可達箱);取回/脫困/覓食優先
  if (memory.strategyDeathAbort && Date.now() < (memory.strategyDeathAbort.until || 0)) { log('[strategy death] abort cooldown until', new Date(memory.strategyDeathAbort.until).toISOString(), 'next', memory.strategyDeathAbort.nextAction, 'not re-triggering store-first'); return false }
  const snap = strategyDeathSnapshot(); const dec = strategyDeathDecision(snap)
  log('[strategic death evaluation]', JSON.stringify({ hp: snap.hp, food: snap.food, cooked: snap.cooked, eligible: dec.eligible, reasons: dec.reasons, blockers: dec.blockers }))
  log('[strategic death decision] NO_THRESHOLD agent decided to reset, reason:', dec.reasons.join(';'), 'Risk info:', (dec.risks || []).join(';') || 'none')
  const deaths0 = memory.metrics.deaths || 0 // STRATEGY_DEATH_STORE_V2 重生後舊重置迴圈不得續跑(21:31重生hp20還跳下)
  const known = knownChestPositions()
  const nearestChestDist = known.length ? bot.entity.position.distanceTo(new Vec3(known[0].x, known[0].y, known[0].z)) : 999
  const storeDec = strategyStoreDecision({ value: snap.value, valuableCount: (snap.valuable || []).length, chestDist: nearestChestDist, canPlaceChest: snap.canPlaceChest,
    hp: snap.hp, hostileDist: snap.hostileDist, night: snap.night,
    retrieveDist: snap.anchor ? Math.hypot(bot.entity.position.x - snap.anchor.x, bot.entity.position.z - snap.anchor.z) : 60 })
  log('[strategy death store first] backpack=', invStr(), 'Valuable=', (snap.valuable || []).join(',') || 'none', 'decision=', storeDec.action, storeDec.reason)
  setGoal(storeDec.action === 'skip_low' ? 'Strategy death reset: backpack low value, do not store in chest (not accidental death)' : 'Strategic death: store supplies first: reset only after chest storage is verified')
  if (snap.enclosed && nightRisk().shelterDue && count('dirt') + count('cobblestone') < 10 && storeDec.action === 'skip_low') { log('[strategic death deferred] Sealed at night with <10 pillaring materials; do not dig out onto a night cliff edge; wait for daylight to reset/forage'); return false } // audit1925
  if (snap.enclosed) { try { await leaveShelter() } catch {} }
  let deposited = false
  if (storeDec.action === 'abort_no_store') { log('[strategy death aborted] supplies valuable but chest-storage utility low/no chest available, do not suicide and drop gear, forage/return to chest first'); recordStrategyAbort('abort_no_store'); return false }
  if (storeDec.action !== 'skip_low') { // 使用者定案:先存放物資,存完驗證貴重歸零才重置
    // AUDIT0555:存箱前先驗證重置可行;地下天花板擋柱高又挖不穿時先脫困,不把鎬存進箱裸裝困死
    let feas = resetFeasibilityNow()
    if (!feas.feasible) { log('[strategy death] reset not feasible here:', feas.reason, 'escape first, do not deposit tools yet'); try { await escapeIfEnclosed() } catch {} feas = resetFeasibilityNow() }
    if (!feas.feasible) { log('[strategic death aborted] reset infeasible:', feas.reason); recordStrategyAbort('reset_infeasible:' + feas.reason); return false }
    if (!await depositAllValuables(storeDec)) { log('[strategic death aborted] supplies not confirmed fully stashed, not suiciding'); recordStrategyAbort('chest_unreachable_or_unconfirmed'); return false }
    if ((memory.metrics.deaths || 0) !== deaths0) { log('[strategic death] died and respawned while stashing, old reset cancelled, supplies in chest awaiting retrieval'); return true }
    deposited = true
    setGoal('Strategy death reset: supplies stored in chest verified, swap to full HP full hunger (not accidental death)')
  } else log('[strategy death] backpack low value, reset directly without chest storage', invStr(), storeDec.reason)
  const recheck = strategyDeathDecision({ ...strategyDeathSnapshot(), cooked: 0, chestCooked: 0, rawEdible: 0, nearQuickFood: false })
  log('[strategic death recheck] NO_THRESHOLD does not block; risk info:', (recheck.risks || []).join(';') || 'none')
  memory.strategyDeath = { pending: true, deposited, at: new Date().toISOString(), lastAtMs: Date.now(), chest: deposited ? (globalThis.__strategyDepositChest || memory.chest) : null, chests: deposited ? (globalThis.__strategyDepositChests || null) : null, contents: deposited ? (globalThis.__strategyDepositContents || null) : null, value: snap.value, storeAction: storeDec.action, anchor: snap.anchor, hp: snap.hp, food: snap.food, reason: dec.reasons.join(';') }
  saveMemory()
  log('[strategy_death] Chest storage complete; proactively reset for full health and hunger; retrieve gear from chest after respawn', JSON.stringify(memory.strategyDeath))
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
      if (head && head.boundingBox === 'block') { log('[strategic death] Dig through ceiling', head.name); await digBlock(head, ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe']) } else break
    }
    if (bot.entity.position.y - _yAttempt0 < 4) { log('[strategic death] Pillaring only rose', (bot.entity.position.y - _yAttempt0).toFixed(1), 'blocks (sealed pit/ceiling), abort jumping down, return to normal survival to retrieve supplies, do not idle'); break } // audit2155
    log('[strategic death] Jump down to reset attempt', attempt + 1, 'y=', Math.floor(bot.entity.position.y), 'hp=', bot.health)
    bot.setControlState('forward', true); await sleep(900); bot.setControlState('forward', false)
    for (let i = 0; i < 50 && bot.health > 0; i++) { await sleep(100); if (bot.entity.onGround && Math.abs(bot.entity.velocity.y) < 0.1) break }
    if (bot.health > 0) log('[strategy death] landed, did not die hp=', bot.health, 'Retry higher immediately')
  }
  if (bot.health > 0 && !['cobblestone', 'dirt'].some(n => count(n) >= 10)) {
    const waters = findBlocks(['water'], 16, 4)
    if (waters.length) { await gotoNear(waters[0], 0, 20000); bot.setControlState('sneak', true); for (let i = 0; i < 25 && bot.health > 0; i++) await sleep(1000) }
  }
  if ((memory.metrics.deaths || 0) !== deaths0) { log('[strategy_death] Reset and respawned; old loop ended'); return true }
  if (bot.health > 0) { log('[strategy_death] reset did not die, cancel pending and return to normal survival'); memory.strategyDeath.pending = false; if (memory.strategyDeath.deposited) memory.strategyDeath.retrievePending = true; saveMemory(); recordStrategyAbort('reset_did_not_die'); return false } // audit2155+AUDIT0555:中止重置回箱取回+冷卻不重觸發
  return true
}
async function retrieveStrategyDeposit () { // STRATEGY_STORE_CAPACITY_V3 回實際存入的全部箱子取回(雙箱/多箱逐一),不跑錯基地/重生箱
  const sd = memory.strategyDeath || {}
  const targets = (Array.isArray(sd.chests) && sd.chests.length ? sd.chests : (sd.chest ? [sd.chest] : []))
  if (!targets.length) { memory.strategyDeath.retrievePending = false; saveMemory(); return false }
  let took = 0; let remainingTotal = 0; let reached = 0
  for (const target of targets) {
    const pos = new Vec3(target.x, target.y, target.z)
    setGoal('Retrieve strategy-death chest supplies:chest(' + target.x + ',' + target.y + ',' + target.z + ')')
    log('[strategy-death retrieval] Heading to actual deposit chest', JSON.stringify(target), 'Distance', Math.round(bot.entity.position.distanceTo(pos)), 'content record', JSON.stringify(sd.contents || {}))
    for (let seg = 0; seg < 10 && bot.entity.position.distanceTo(pos) > 4; seg++) { const cur = bot.entity.position; const d = cur.distanceTo(pos); const t = Math.min(1, 16 / d); const wp = new Vec3(cur.x + (pos.x - cur.x) * t, cur.y + (pos.y - cur.y) * t, cur.z + (pos.z - cur.z) * t); const before = d; await gotoNear(wp, 2, 45000); log('[strategic death retrieval segments]', seg + 1, 'Distance to chest', Math.round(bot.entity.position.distanceTo(pos))); if (before - bot.entity.position.distanceTo(pos) < 2) break }
    if (bot.entity.position.distanceTo(pos) > 6 && bot.entity.position.distanceTo(pos) <= 28) { // AUDIT0555:箱在下方不可達就挖階梯/隧道過去,不只 goto No path
      log('[strategy-death retrieval] chest unreachable by walking, digging toward it', JSON.stringify(target), 'dist', Math.round(bot.entity.position.distanceTo(pos)))
      try { await digPathTunnel(pos) } catch (e) { log('[strategy-death retrieval] dig toward chest failed', e.message) }
      if (bot.entity.position.distanceTo(pos) > 4) await gotoNear(pos, 2, 30000)
    }
    if (bot.entity.position.distanceTo(pos) > 6) { log('[strategy-death retrieval] Did not reach chest, keep pending retrieval', JSON.stringify(target)); remainingTotal++; continue }
    const block = bot.blockAt(pos)
    if (!block || !['chest', 'trapped_chest', 'barrel'].includes(block.name)) { log('[strategy death retrieval] chest does not exist', block && block.name, 'kept pending confirmation'); remainingTotal++; continue }
    reached++
    await lookAtSmooth(pos.offset(0.5, 0.5, 0.5))
    globalThis.__strategyRetrieveBusy = true; let chest; try { chest = await withTimeout(bot.openContainer(block), 10000, 'Strategy death retrieval open chest') } catch (e) { globalThis.__strategyRetrieveBusy = false; throw e } // STRATEGY_RETRIEVE_PERSIST_V1 開箱不被反射中斷
    // 依重要程度先取回(背包滿時重要的先拿),建材最後
    const items = [...chest.containerItems()].sort((a, b) => strategyItemImportance(b.name) - strategyItemImportance(a.name))
    for (const ci of items) {
      if (['dirt', 'cobblestone', 'gravel'].includes(ci.name) && count(ci.name) >= 32) continue
      try { await chest.withdraw(ci.type, null, ci.count); took += ci.count; log('[strategy death retrieval]', ci.name, 'x' + ci.count) } catch (e) { log('[strategic death retrieval failed]', ci.name, e.message) }
      await sleep(60)
    }
    remainingTotal += chest.containerItems().filter(ci => !(['dirt', 'cobblestone', 'gravel'].includes(ci.name) && count(ci.name) >= 32)).length
    try { const ci2 = chest.containerItems(); recordChestContents(target, Object.fromEntries([...new Set(ci2.map(i => i.name))].map(n => [n, ci2.filter(j => j.name === n).reduce((a, j) => a + j.count, 0)]))) } catch {} // CHEST_MEMORY_RETRIEVE_V1
    try { chest.close() } catch {}
  }
  if (took > 0 && remainingTotal === 0 && reached === targets.length) { memory.strategyDeath.retrievePending = false; memory.strategyDeath.retrievedAt = new Date().toISOString(); memory.strategyDeath.retrieveFails = 0; memory.strategyDeath.retrieveNextAt = 0; memory.strategyDeathAbort = { at: Date.now(), until: Date.now() + 600000, attempts: (memory.strategyDeathAbort && memory.strategyDeathAbort.attempts) || 1, reason: 'post_retrieval_grace', nextAction: 'forage' }; saveMemory(); log('[strategy-death retrieval grace] AUDIT0625 retrieved gear in hand, 10min grace to forage/escape before any store-first re-evaluation (06:25 retrieve->re-store->reset-fail 90s loop)'); globalThis.__strategyRetrieveBusy = false; log('[strategy-death retrieval complete] Retrieved', took, 'Inventory=', invStr()); return true }
  globalThis.__strategyRetrieveBusy = false
  // AUDIT0555:取回失敗退避(60s起連敗拉長上限10分),期間主迴圈先脫困/覓食,不每分鐘撞同一不可達箱
  { const sd2 = memory.strategyDeath || {}; sd2.retrieveFails = (sd2.retrieveFails || 0) + 1; sd2.retrieveNextAt = Date.now() + Math.min(600000, 60000 * sd2.retrieveFails); memory.strategyDeath = sd2; saveMemory(); log('[strategy-death retrieval backoff] fails', sd2.retrieveFails, 'next in', Math.round((sd2.retrieveNextAt - Date.now()) / 1000), 's') }
  log('[strategy-death retrieval incomplete] Retrieved', took, 'in chest/below target still has', remainingTotal, 'Keep pending retrieval backpack=', invStr()); return false
}
async function mainLoop () {
  log('[memory recovery]', JSON.stringify({ base: memory.base, shelter: memory.shelter, skills: memory.skills }))
  log('[knowledge import] Voyager skills', (KNOWLEDGE.voyagerSkills || []).length, 'Mindcraft reflex', (KNOWLEDGE.mindcraftModes || []).length, 'Tech tree', (KNOWLEDGE.techTree || []).length, 'Ore height', Object.keys(KNOWLEDGE.oreHeights || {}).length, 'Monster rules', Object.keys(KNOWLEDGE.hostileRules || {}).length, 'Progression stage', ((KNOWLEDGE.strategy || {}).stages || []).length, 'strategy rules', ((KNOWLEDGE.strategy || {}).rules || []).length, 'memorySeed', memory.strategySeed ? memory.strategySeed.stages.length : 0, 'Human skill category', Object.keys((KNOWLEDGE.humanTechniques || {}).categories || {}).length, 'technique rules', Object.values((KNOWLEDGE.humanTechniques || {}).categories || {}).reduce((a, c) => a + (c.rules || []).length, 0))
  while (true) {
    try {
      { const _now = Date.now(); const _gap = _now - (globalThis.__mainIterAt || 0); if (_gap < 120) await sleep(120 - _gap); globalThis.__mainIterAt = Date.now() } // audit0725 P0:任何瞬間continue路徑不得緊迴圈餓死event loop(digInBusy死鎖)
      if (bot.health <= 0) { await sleep(3000); continue }
      if (globalThis.__externalTaskPending || (EMBEDDED && globalThis.__museActionDepth > 0 && !currentSkill)) { await sleep(400); continue } // NO_BLOCK_V1: 外部ActionManager action執行中,autopilot直呼digIn/escapeWater也不得平行
      if (Date.now() < (globalThis.__startupDangerUntil || 0) && !isEnclosedNow()) { const _h = nearestHostile(16); if ((_h || bot.health < 12 || nightExposed()) && nightTradeoff().choice !== 'continue' && !globalThis.__digInBusy && !globalThis.__reflexBusy) { if (Date.now() - (globalThis.__startupDangerLogAt || 0) > 10000) { globalThis.__startupDangerLogAt = Date.now(); log('[startup danger] After restart, hostile/low health/night exposure: seal a cave first, do not run planned tasks hp=', bot.health, 'Hostile=', _h ? _h.name : 'none') } await runSurvival('digIn', () => digInNow('Startup danger, seal hole first')); await sleep(300); continue } }
      if (waterReflexBusy || reflexBusy) { await sleep(500); continue } // 自救/戰鬥反射進行中,主迴圈不搶控制(審計0225死亡#15:避開溺屍後mineCoal立刻覆蓋逃跑)
      if (reflexPending) { const _rp = reflexPending; reflexPending = null; if (nearestHostile(16)) { log('[event bus] task boundary retriggers pending reflex', _rp); requestReflex(_rp); await sleep(300); continue } } // ARBITER_V1: pending was cleared without acting
      if (physicallyInWater() && ((bot.oxygenLevel ?? 20) <= 16 || eyeInWater())) { await runSurvival('escapeWater', () => escapeWater()); continue } // 溺斃修復:主迴圈亦先自救
      // 反射層：保命優先，結束後回規劃任務
      if (await runSurvival('fleeOrFight', () => fleeOrFight())) { await sleep(300); continue } // audit0725 P0:反射瞬間回true不得緊迴圈
      if (globalThis.__resealRequest && await consumeResealRequest()) { await sleep(300); continue } // SURVIVAL_FSM_V1:夜間/受傷庇護缺口補封(#61)
      if ((bot.food < 18 || bot.health < 16) && countAny(FOODS) > 0) await runSurvival('eat', () => eatIfNeeded()) // audit1525:無可食物品不呼叫eat,避免executor_failed熔斷空轉(延續audit1455) // INTENT_V1/B2
      if (memory.strategyDeath && memory.strategyDeath.deposited && memory.strategyDeath.chest && !memory.strategyDeath.retrievedAt) memory.strategyDeath.retrievePending = true // STRATEGY_RETRIEVE_PERSIST_V1 存箱未取回跨死亡/重啟保留(21:31拿錯箱後pending被清,貴重物還在13,64,910)
      if (memory.strategyDeath && memory.strategyDeath.retrievePending && !nearestHostile(12) && Date.now() >= (memory.strategyDeath.retrieveNextAt || 0) && Date.now() - (globalThis.__strategyRetrieveAt || 0) > 60000) { globalThis.__strategyRetrieveAt = Date.now(); log('[strategy_death] After respawn return to actual deposit chest to retrieve supplies'); const _ok = await runSkill('chestStore', () => retrieveStrategyDeposit(), () => !memory.strategyDeath.retrievePending); if (_ok) await runSurvival('eat', () => eatIfNeeded()); continue } // STRATEGY_DEATH_STORE_V2 成功才清pending
      if (memory.respawnRetrievePending && bot.health>0 && !nearestHostile(10) && Date.now()-(globalThis.__respawnRetrieveAt||0)>30000) { globalThis.__respawnRetrieveAt=Date.now(); const _rd=respawnRetrieveInfo(); log('[respawn supply retrieval decision]', _rd.action, _rd.reason, 'Options', JSON.stringify(_rd.options)); if (_rd.action!=='rebuild') { const _ok=await runSkill('collectDrops',()=>retrieveRespawnSupplies(_rd),()=>true); memory.respawnRetrievePending=false; saveMemory(); if(_ok) continue } else { memory.respawnRetrievePending=false; saveMemory() } } // HUNT_CRIT_RETRIEVE_V1 意外死亡也評估撿屍/取箱,不直接重建
      if ((bot.health <= 12 || bot.food <= 6) && countAny(COOKED_FOODS) === 0 && Date.now() - (globalThis.__strategyDeathCheckAt || 0) > 60000 && Date.now() >= ((memory.strategyDeathAbort && memory.strategyDeathAbort.until) || 0)) { // AUDIT0555 中止冷卻閘 audit2155/AUDIT0325:原{被//吞掉,pending恢復區塊被誤門控
        globalThis.__strategyDeathCheckAt = Date.now(); const _sd = strategyDeathDecision(strategyDeathSnapshot()); if (_sd.eligible) { await runSurvival('strategyDeath', () => strategyDeathReset()); continue } } // STRATEGY_DEATH_V1
      // TASK_COMMIT_V1:緊急中斷/夜間延後後優先恢復原小目標(安全條件下),不被planner或自主分支換掉
      { const pend = duePendingCommit() // SURVIVAL_B_V1
        if (pend && PLAN_TASKS[pend.id] && nightFieldDeferNow(pend.id)) log('[night shelter defer] AUDIT0055 pending', pend.id, 'kept for dawn; falling through to night policy instead of resuming in spawn darkness')
        else if (pend && PLAN_TASKS[pend.id]) {
          if (true) { // NO_THRESHOLD 小目標恢復門刪除
             log('[subgoal commitment] Resume original task', pend.id, pend.label, '#' + pend.attempt + '/' + COMMIT_MAX_ATTEMPTS + ' times', 'Last reason:', pend.reason); await PLAN_TASKS[pend.id](); await sleep(300); continue } // E116瞬間回傳防空轉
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
        if (nightTradeoff().choice !== 'continue' && (nightRisk().shelterDue || (bot.health <= 8 && nightRisk().secondsToSpawn < 180))) { if (isEnclosedNow()) { setGoal('Night low-HP shelter, wait for dawn') /*audit1055:hp4.3距刷怪70s仍productiveWait原地等,低血提前3分鐘封洞不賭lead*/ /*審計1325 P2已封閉不每10s seal洗版*/; await sleepUnlessReseal(10000); continue } log('[combat v3] low HP, no food, and dusk, sealing cave for night instead of idling hp=', bot.health.toFixed(1)); if (await runSurvival('sealShelter', () => sealShelter())) { globalThis.__duskSealFails = 0; await sleep(10000) } else if ((globalThis.__duskSealFails = (globalThis.__duskSealFails || 0) + 1) >= 2) { log('[combat v3] sealShelter failed repeatedly', globalThis.__duskSealFails, ' times (no roof reference surface), escalating to shelterForNight to dig in/build shelter instead of staying exposed'); globalThis.__duskSealFails = 0; await runSurvival('nightShelter', () => shelterForNight()); await sleep(3000) } else await sleep(3000); continue } // INTENT_V1/B2 // 審計1225:sealShelter四面實心但屋頂放不上sheltered=false,舊版每10s重試12次黃昏暴露2分鐘hp2.7;連敗2次升級
        log('[combat v3] low HP no food, focus on finding food hp=', bot.health.toFixed(1), 'food=', bot.food)
        const bf = countAny(FOODS)
        const hunted = await runSkill('collectFood', () => collectFood(), () => countAny(FOODS) > bf)
        if (!hunted) {
          const _brk = breakerState(); const _bothCooling = (_brk.huntFood?.cooldownUntil || 0) > Date.now() && (_brk.explore?.cooldownUntil || 0) > Date.now()
          // 審計1255:hunt無動物+explore熔斷雙冷卻時舊版只剩productiveWait環顧,無鎬木板1永遠不砍樹做工作台/石鎬;樹在旁先砍樹補鏈
          if (_bothCooling && !has('stone_pickaxe') && !has('iron_pickaxe') && countAny(PLANKS) < 4) { log('[combat v3] hunt/explore both circuit-broken, no pickaxe and short on planks, chop trees to restore crafting-table chain'); await runSkill('gatherWood', () => gatherLogs(4), () => countAny(LOGS) >= 1); await runSkill('craftChain', () => ensureBasics(), () => has('stone_pickaxe') || has('wooden_pickaxe')) }
          else if (bot.health >= 8 && Date.now() - (globalThis.__lowHpExploreAt || 0) >= 60000) { globalThis.__lowHpExploreAt = Date.now(); await runSkill('explore', () => explore(24, null, 'relocate')); globalThis.__huntNoAnimalUntil = 0 } // EXPLORE_DEPRIORITIZE_V1:低血不探索漂移 // audit0555:低血explore每2-10s無增量重跑52次/28分耗food15->11;節流60s,換區後清hunt冷卻讓下輪真掃動物
          else { log('[combat v3] low HP, explore throttled, holding position alert while waiting for collectFood cooldown/animal respawns, not wandering and wasting hunger'); await productiveWait(12000, 'Low health waiting for food source') }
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
        if (nightMinHp >= 15) { memory.nightsHp15 = (memory.nightsHp15 || 0) + 1; log('[milestone] night HP 15+ cumulative', memory.nightsHp15, 'Minimum HP', nightMinHp) }
        else { memory.nightsHp15 = 0; log('[milestone] Lowest HP at night', nightMinHp, 'Below 15; consecutive count reset to zero') }
        saveMemory()
      }
      // 夜晚政策：有床先睡;無床黃昏光照安全續作,刷怪/預留後依tier基地工作/有限夜行/封洞
      if (isNight() && (nightCapability().bedReachable || nightRisk().shelterDue) && nightTradeoff().choice !== 'continue') { // NIGHT_TRADEOFF_V1:agent選擇庇護/睡床才進夜間政策,否則落入採集/合成主線
        if (!bot.isSleeping && !sleepTriedTonight && (inv().some(i => i.name.endsWith('_bed')) || memory.bed)) {
          sleepTriedTonight = true
          if (await runSurvival('sleep', () => placeBedAndSleep())) { // INTENT_V1/B2
            if (bot.health >= 15) { memory.nightsHp15 = (memory.nightsHp15 || 0) + 1; log('[milestone] slept in bed to skip night, HP 15+, total', memory.nightsHp15); saveMemory() }
            wasNight = false
            refreshQueue('Continue after waking')
            await sleep(300); continue
          }
        }
        await runSurvival('nightRoutine', () => nightRoutine()) // NIGHT_CAPABILITY_V1:睡床失敗後依tier基地工作/有限夜行/封洞
        await sleep(300)
        continue
      }
      await runSurvival('leaveShelter', () => leaveShelter())
      if (outdoorWorkOk() && (freeSlots() <= 3 || armorUpgradeAvailable() || organizeFragmentation(bot.inventory.slots).score >= 34 || Date.now() - lastOrganizeAt > 10 * 60 * 1000)) { // ORGANIZE_V2
        await runSkill('organizeInventory', () => organizeInventory(), () => hotbarOk())
      }
      // 審計0555:黃昏 tod>9500 已封洞,escapeIfEnclosed/坑底脫困不得拆庇護(unstuckMove 內亦有守衛)
      if (nightTradeoff().choice === 'continue' || !(nightRisk().surfaceSpawn || nightRisk().leadWindow)) await runSurvival('escapeEnclosed', () => escapeIfEnclosed()) // NIGHT_TRADEOFF_V1:agent選擇續推進或天亮脫困
      // 坑底/豎井脫困：白天四周封閉（不限高度）就挖路回地表
      if (nightTradeoff().choice === 'continue' || !(nightRisk().surfaceSpawn || nightRisk().leadWindow)) {
        const pp = bot.entity.position.floored()
        let solid = 0
        for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const b = bot.blockAt(pp.offset(dx,0,dz)); const b2 = bot.blockAt(pp.offset(dx,1,dz)); if (b && b.boundingBox === 'block' && b2 && b2.boundingBox === 'block') solid++ }
        if (solid >= 3) { setGoal('Escape back to surface'); await runSurvival('unstuck', () => unstuckMove()) }
      }
      // 黃昏政策：天黑前回床附近，避免夜裡暴露建庇護所
      const tod = bot.time ? bot.time.timeOfDay : 6000
      const _riskMain = logNightRisk()
      if ((_riskMain.level === 'return' || _riskMain.level === 'spawn') && memory.bed && _riskMain.nightTradeoff.choice !== 'continue') { // NIGHT_TRADEOFF_V1
        const bedPos = new Vec3(memory.bed.x, memory.bed.y, memory.bed.z)
        if (bot.entity.position.distanceTo(bedPos) > 4 && bot.entity.position.distanceTo(bedPos) < 40 && bot.health >= 10) { // 審計2155:黃昏遠行回床同上,40格內且血量夠才走
          setGoal('return to bed at dusk')
          const okBed = await runSurvival('returnBed', () => gotoNear(bedPos, 2, 60000)) // INTENT_V1/B2
          if (!okBed) await sleep(1000)
          continue
        }
      }
      // 規劃層：依開局關鍵路徑，一次做完一個主任務
      const hasPick = inv().some(i => i.name.endsWith('_pickaxe')) // CRAFT_PICKAXE_FIRST_V1 any tier counts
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
          log('[build-home tradeoff]', _hb.action, 'House score', _hb.score, 'Food score', _foodScore, _hb.reason, posStr())
          if (_hb.score >= _foodScore - 8) {
            const _hbOk = await runSkill('starterBase', () => starterBase(), () => true)
            if (_hbOk) continue
            globalThis.__homeBuildCooldownUntil = Date.now() + 180000
            log('[build-home tradeoff] No progress this round, re-weigh after 3-minute cooldown, do food/other tasks meanwhile')
          }
        } }
      // FOOD_CORE_V1:收集食物核心常駐,優先於蓋家/挖礦遠征;無進展冷卻3分鐘落到其他任務防死鎖
      if (_gsLet('food')) { const reserve = foodReserve()
        const gateMain = beginnerOpeningGate(reserve, inv().some(i => i.name.endsWith('_bed')) || !!memory.bed, has('chest') || !!memory.chest, !!(memory.starterBase && memory.starterBase.done)) // BEGINNER_VIDEO_OPENING_V1 mainLoop
        if ((!gateMain.openingComplete ? reserve.carryCooked < 4 : !reserve.secure) && outdoorWorkOk() && Date.now() > (globalThis.__foodCoreCooldownUntil || 0)) {
          const score0 = reserve.deficitScore; const farm0 = !!memory.farm; const pen0 = !!memory.animalPen
          log('[food core priority]', 'Carried', reserve.carryCooked + '/8', 'Chest', reserve.chestCooked + '/16', reserve.nextAction, posStr())
          const okFood = await runSkill('collectFood', () => collectFood(), () => { const r = foodReserve(); return r.deficitScore < score0 || (!farm0 && !!memory.farm) || (!pen0 && !!memory.animalPen) })
          if (okFood) continue
          globalThis.__foodCoreCooldownUntil = Date.now() + 180000
          log('[food core cooldown] no progress this round, retry in 3 minutes; meanwhile only non-expedition tasks')
        }
      }
      // 多餘物資先存箱、門檻達標先挖鐵冶煉盾
      if (_gsLet('storage') && needsStorage() && chestFeasible() && bot.health >= 12 && Date.now() - (globalThis.__lastChestStoreAt || 0) > 120000) {
        globalThis.__lastChestStoreAt = Date.now()
        log('[storage priority] excess supplies', storageExcess(), 'Deposit in chest first, then advance main line', posStr())
        await runSkill('chestStore', () => chestDepositWithdraw(), () => true)
        continue
      }
      if (_gsLet('iron') && !ironGearDone() && ironReady() && foodExpeditionOk('mine') && Date.now() - (globalThis.__lastIronAt || 0) > 180000) { // FOOD_CORE_V1挖鐵前食物檢查
        globalThis.__lastIronAt = Date.now()
        if (count('iron_ingot') >= 1) { log('[iron priority] Use iron ingots for shield first'); await runSkill('craftIronGear', () => ensureBasics(), () => has('shield') || has('iron_pickaxe')); continue }
        if (count('raw_iron') >= 1 && has('furnace')) { log('[iron gear priority] smelt raw iron', count('raw_iron')); await runSkill('smeltIron', () => smeltGeneric('raw_iron', 'iron_ingot', 8), () => count('iron_ingot') > 0); continue }
        log('[iron priority] Threshold met; mining iron hp=', bot.health.toFixed(1), 'food=', bot.food, 'Torches=', count('torch'), posStr())
        const ironB0 = count('raw_iron')
        await runSkill('mineIron', () => mineOre(['iron_ore','deepslate_iron_ore'], 'raw_iron', ironB0 + 6), () => count('raw_iron') > ironB0)
        continue
      }
      if (_gsLet('coal') && !ironGearDone() && has('stone_pickaxe') && has('stone_sword') && bot.health >= 12 && count('torch') < 4 && Date.now() - (globalThis.__lastCoalAt || 0) > 180000) {
        globalThis.__lastCoalAt = Date.now(); log('[iron-mining prerequisite] No torches, mine coal for torches first, do not idle building home')
        const coalB0 = count('coal'); await runSkill('mineCoal', () => mineOre(['coal_ore','deepslate_coal_ore'], 'coal', coalB0 + 4), () => count('coal') > coalB0)
        if (count('coal') > coalB0) await ensureBasics() // 合火把到16
        continue
      }
      // BED_HOME_V1:身上有床物品/同色羊毛可合成床且未安放,先權衡回基地安放設重生(不拖到夜間身旁亂放)
      if (!memory.bed && (inv().some(i => i.name.endsWith('_bed')) || bedHomeInfo().action === 'craft_then_place')) {
        const _bhMain = bedHomeInfo()
        log('[bed placement judgment] mainLoop', _bhMain.action, _bhMain.score, _bhMain.reason)
        if (_bhMain.action !== 'defer') {
          const _bedOk = await runSkill('getWoolBed', () => ensureBedHome('mainLoop'), () => !!memory.bed)
          if (_bedOk || memory.bed) continue
          log('[bed placement] not placed this round, fallthrough to other tasks, no idle')
        }
      }
      // 開局基礎課程：石工具齊後先蓋封閉小屋（門床工作台熔爐箱子火把），再推進床/食物/鐵器
      if (_gsLet('base') && !(memory.starterBase && memory.starterBase.done) && bot.health >= 12 && humanOpeningDecision().buildOk) { // REGULAR_PLAYTHROUGH_V2:白天安全才施工,連敗先診斷補料不放棄基地
        const sbOk = await runSkill('starterBase', () => starterBase(), () => true)
        if (sbOk) continue
        log('[starter base] no progress this round, fallthrough to bed/food milestone to avoid deadlock')
      }
      // NIGHT_RISK_V1:黃昏光照安全續作;到回庇護預留/刷怪黑暗才封洞,不太早躲也不太晚暴露
      if (nightRisk().mustShelter && (nightRisk().surfaceSpawn || nightRisk().leadWindow || nightRisk().deepDark)) { // audit0325死亡#57:白天hostileClose-only不封洞,交戰鬥反射
        const _r = nightRisk()
        if (!isEnclosedNow()) { log('[mob-spawn risk sealing cave] tod=', tod, 'level=', _r.level, 'Seconds to mob spawn=', _r.secondsToSpawn, 'Reserved seconds=', _r.leadSeconds, 'sky/block/internal=', _r.skyLight + '/' + _r.blockLight + '/' + _r.internalLight); await runSurvival('digIn', () => digInNow('mob-spawn risk/reserve reached')) } // INTENT_V1/B2
        else { sheltered = true; setGoal('Sealed shelter waiting for dawn') }
        await sleep(3000); continue
      }
      // BED_HOME_V1:床機會型權衡——村莊床/順路羊評分贏過食物基地才做,不遠征找羊;無床不阻塞食物/基地/鐵
      const woolNow = inv().filter(i => i.name.endsWith('_wool')).reduce((a, i) => a + i.count, 0)
      if (!memory.bed && !inv().some(i => i.name.endsWith('_bed'))) { // BED_HOME_V1:有床物品但權衡延後時不困在此迴圈,fallthrough主線
        const _bhOpp = bedHomeInfo()
        if (['village_bed', 'sheep_opportunistic'].includes(_bhOpp.action) && !huntCooling('sheep')) {
          log('[bed placement judgment] opportunistic', _bhOpp.action, _bhOpp.score, _bhOpp.reason)
          const _oppOk = await runSkill('getWoolBed', () => ensureBedHome('opportunistic'), () => !!memory.bed || inv().some(i => i.name.endsWith('_bed')))
          if (_oppOk || memory.bed) continue
        } else if (!inv().some(i => i.name.endsWith('_bed'))) {
          log('[bed placement decision] no convenient bed opportunity, food/base first, not seeking sheep', _bhOpp.action, _bhOpp.score, _bhOpp.reason)
        }
        if (countAny(FOODS) < 5 && !huntCooling(null)) {
          const beforeFood = countAny(FOODS)
          const hunted = await runSkill('huntFood', () => hunt(), () => countAny(FOODS) > beforeFood)
          if (hunted) continue
        }
        if (huntCooling('sheep') || huntCooling(null)) log('[hunting cooldown] No animals; cooling down, do not re-call hunt; switch area/advance base instead', posStr())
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
          log('[iron breakthrough] Already have iron ingots; craft first, do not wait to gather 6')
          await runSkill('craftIronGear', () => ensureBasics(), () => has('iron_pickaxe') || has('iron_sword') || has('shield'))
          if (has('iron_pickaxe') || has('iron_sword') || has('shield')) continue
        }
        if (count('raw_iron') >= 3 && count('iron_ingot') < 3 && has('furnace')) {
          log('[iron breakthrough] raw iron>=3 smelt first to make iron pickaxe, do not keep risking digging to 6')
          await runSkill('smeltIron', () => smeltGeneric('raw_iron', 'iron_ingot', 8), () => count('iron_ingot') >= 3)
          continue
        }
        if (count('raw_iron') + count('iron_ingot') < 6 && !(count('raw_iron') + count('iron_ingot') >= 5 && (taskFailures.staircaseMine || 0) >= 1)) {
          await runSkill('staircaseMine', () => staircaseMine(), () => count('raw_iron') + count('iron_ingot') >= 6)
          continue
        }
        if (count('raw_iron') + count('iron_ingot') >= 5 && count('raw_iron') + count('iron_ingot') < 6) log('[queue fallback] iron mined under 6, smelt 5 raw iron first for iron pickaxe + iron sword, shield next round')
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
      else await productiveWait(15000, 'living circle maintenance wait')
      if (bot.food < 18 && countAny(FOODS) < 3) await runSkill('huntFood', () => hunt(), () => countAny(FOODS) > 0)
    } catch (e) {
      log('[main loop error]', e.message)
      bot.pathfinder.setGoal(null)
      refreshQueue('Fallback after error')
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
    if (i === 0) log('[viewer] port', port, 'Occupied; wait for release, do not crash-restart')
    await sleep(2000)
  }
  globalThis.__museViewerStarted = true
  try { viewer(bot, { port, firstPerson: true, viewDistance: 5 }) } catch (e) { globalThis.__museViewerStarted = false; log('[viewer] Startup failed', e.message) }
}
function onSpawnInit () {
  globalThis.__startupDangerUntil = Date.now() + 20000 // 重啟後20s危險先封洞
  startViewerOnce().catch(e => log('[viewer] startup error', e.message))
  const movements = new Movements(bot)
  movements.canDig = false // 禁止 pathfinder 挖穿庇護所/地形；脫困用 escapeIfEnclosed 手動挖
  movements.allowSprinting = false // 走路為主，省飢餓；逃跑才疾跑
  movements.allowParkour = false // 避免跳崖摔傷
  movements.maxDropDown = 2
  movements.scafoldingBlocks = []
  try { movements.liquidCost = 12 } catch {} // WATER_DEF_V1:pathfinder預設把水當可走路徑,goto常把bot帶進水再卡岸;提高液體成本優先陸路
  try { movements.infiniteLiquidDropdownDistance = false } catch {}
  applyFallRiskMovements(movements, bot.health || 20) // LOWHP_FALL_V1
  bot.pathfinder.setMovements(movements)
  if (!globalThis.__lowHpFallWatchdog) { // LOWHP_FALL_V1: native Mindcraft commands install fresh default Movements (maxDropDown4/canDig/parkour) bypassing the caps above; re-grade whatever movements object is live, by current hp + nearest hostile
    globalThis.__lowHpFallWatchdog = setInterval(() => { try {
      const mv = bot.pathfinder && bot.pathfinder.movements; if (!mv || !bot.entity || bot.health <= 0) return
      const h = nearestHostile(16); const hd = h ? bot.entity.position.distanceTo(h.position) : 999
      const before = mv.maxDropDown
      applyFallRiskMovements(mv, bot.health, hd)
      if (before !== mv.maxDropDown && Date.now() - (globalThis.__lowHpFallLogAt || 0) > 30000) { globalThis.__lowHpFallLogAt = Date.now(); log('[low-hp fall guard] maxDropDown', before, '->', mv.maxDropDown, 'hp=', bot.health.toFixed(1), 'hostileDist=', Math.round(hd), 'LOWHP_FALL_V1') }
    } catch {} }, 400)
  }
  bot.pathfinder.tickTimeout = 5 // NO_BLOCK_V2: A* sync budget per tick
  bot.pathfinder.thinkTimeout = 1200 // 原5000,無路更快放棄換招
  bot.pathfinder.searchRadius = 64 // 原無限,長途回基地仍涵蓋
  started = true
  log('entered world, livestream at port', process.env.VIEWER_PORT || 3007, 'First person')
  stateLog('spawn')
  setInterval(() => stateLog('Periodic'), 30000)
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
    log('[chunk loading complete]', posStr())
    mainLoop()
  })()
}
if (EMBEDDED && bot.entity) setTimeout(onSpawnInit, 100); else bot.once('spawn', onSpawnInit)

// DEATH_REVIEW_V1 (2026-12-16 user: every death, check whether related
// operations can be optimized): each accidental death automatically gets a
// root-cause review + repair task. Bot side: 90s context ring buffer
// (hp/food/oxygen/pos/goal/skill/hostile/water/night every 2s), death
// message capture, cause classification, and a death-review-queue.json
// entry the harness turns into a Muse repair worker (analyze log around
// the death -> fix the operation -> test -> deploy-guard -> push -> report
// to user). Strategy deaths are intentional and skipped. Same cause+skill
// within 30 min merges into one review (death storms do not flood workers);
// the merged count travels with the entry so repeats raise priority.
const DEATH_REVIEW_FILE = path.join(__dirname, 'death-review-queue.json')
const __deathCtx = []
let __lastDeathMessage = ''
function classifyDeathCause (msg, ctx) {
  const m = String(msg || '').toLowerCase()
  const last = (ctx && ctx[ctx.length - 1]) || {}
  if (/drowned/.test(m)) return { cause: 'drown', detail: 'drowned' }
  if (/blew up|blown up/.test(m)) return { cause: 'creeper', detail: 'explosion' }
  if (/lava|burned|went up in flames|fire/.test(m)) return { cause: 'lava_fire', detail: m.slice(0, 80) }
  if (/fell|hit the ground|fall/.test(m)) return { cause: 'fall', detail: m.slice(0, 80) }
  if (/starved/.test(m)) return { cause: 'starve', detail: 'starved' }
  if (/suffocated|wall/.test(m)) return { cause: 'suffocate', detail: m.slice(0, 80) }
  const slain = m.match(/(?:slain|killed|shot|pricked|stung) by (?:a |an )?([a-z_ ]+?)(?: using| with|\.|$)/)
  if (slain) return { cause: 'hostile', detail: slain[1].trim() }
  if (last.oxygen != null && last.oxygen <= 2 && last.inWater) return { cause: 'drown', detail: 'oxygen exhausted in water (no death message captured)' }
  if (last.hostile && last.hostileDist != null && last.hostileDist <= 4) return { cause: 'hostile', detail: last.hostile + ' within ' + last.hostileDist + ' blocks' }
  if (last.food != null && last.food <= 0) return { cause: 'starve', detail: 'food 0 before death' }
  return { cause: 'unknown', detail: m.slice(0, 80) || 'no death message captured' }
}
function deathReviewDecision (entry, queue, nowMs) {
  // Pure merge/cap decision so tests can pin storm behavior.
  const q = Array.isArray(queue) ? queue : []
  const dup = q.find(e => e && !e.acked && e.cause === entry.cause && e.skill === entry.skill && nowMs - Date.parse(e.at) < 30 * 60 * 1000)
  if (dup) return { action: 'merge', id: dup.id, count: (dup.count || 1) + 1 }
  if (q.filter(e => e && !e.acked).length >= 4) return { action: 'defer', reason: 'review queue full (4 pending); audit will pick it up' }
  return { action: 'enqueue' }
}
function queueDeathReview (isStrategy) {
  if (isStrategy) { log('[death review] strategy death, no review task (intentional reset)'); return }
  try {
    const ctx = __deathCtx.slice(-45)
    const { cause, detail } = classifyDeathCause(__lastDeathMessage, ctx)
    const entry = {
      id: 'death-' + Date.now(), at: new Date().toISOString(), deaths: memory.metrics.deaths,
      cause, detail, message: __lastDeathMessage || null,
      pos: bot.entity ? { x: +bot.entity.position.x.toFixed(1), y: +bot.entity.position.y.toFixed(1), z: +bot.entity.position.z.toFixed(1) } : null,
      goal: currentGoal, skill: currentSkill || null, inventory: invStr(),
      context: ctx, count: 1, acked: false
    }
    let queue = []
    try { queue = JSON.parse(fs.readFileSync(DEATH_REVIEW_FILE, 'utf8')) } catch {}
    if (!Array.isArray(queue)) queue = []
    const dec = deathReviewDecision(entry, queue, Date.now())
    if (dec.action === 'merge') {
      const dup = queue.find(e => e.id === dec.id); dup.count = dec.count; dup.lastAt = entry.at; dup.deaths = entry.deaths
      log('[death review] merged into pending review', dec.id, 'cause=', cause, 'skill=', entry.skill, 'count=', dec.count)
    } else if (dec.action === 'defer') {
      log('[death review] deferred:', dec.reason, 'cause=', cause)
      memory.deathReviews = [...(memory.deathReviews || []), { at: entry.at, deaths: entry.deaths, cause, detail, skill: entry.skill, deferred: true }].slice(-30)
      return
    } else {
      queue.push(entry)
      log('[death review] queued for root-cause repair', entry.id, 'cause=', cause, detail, 'skill=', entry.skill, 'goal=', currentGoal)
    }
    writeAtomic(DEATH_REVIEW_FILE, JSON.stringify(queue.slice(-10), null, 2))
    memory.deathReviews = [...(memory.deathReviews || []), { at: entry.at, deaths: entry.deaths, cause, detail, skill: entry.skill, id: entry.id }].slice(-30)
  } catch (e) { log('[death review] queue failed', e.message) }
}
setInterval(() => {
  try {
    if (!bot.entity || bot.health <= 0) return
    let hostile = null, hostileDist = null
    for (const e of Object.values(bot.entities || {})) {
      if (!e || !HOSTILES.includes(e.name) || !e.position) continue
      const d = bot.entity.position.distanceTo(e.position)
      if (hostileDist == null || d < hostileDist) { hostile = e.name; hostileDist = +d.toFixed(1) }
    }
    const eye = bot.blockAt(bot.entity.position.offset(0, 1.62, 0))
    __deathCtx.push({ t: new Date().toISOString(), hp: bot.health, food: bot.food, oxygen: bot.oxygenLevel, pos: [Math.round(bot.entity.position.x), Math.round(bot.entity.position.y), Math.round(bot.entity.position.z)], goal: currentGoal, skill: currentSkill || null, inWater: !!(eye && eye.name === 'water'), hostile, hostileDist })
    if (__deathCtx.length > 60) __deathCtx.splice(0, __deathCtx.length - 60)
  } catch {}
}, 2000).unref?.()
bot.on('messagestr', msg => { if (/\bmuse\b.*(drowned|was slain|was killed|blew up|fell|hit the ground|starved|burned|lava|suffocated|was shot)/i.test(String(msg))) __lastDeathMessage = String(msg).slice(0, 160) })

bot.on('death', () => {
  globalThis.__lifeResetPending = true; try { resetLife('death') } catch {} // SURVIVED_CURRENT_LIFE_V1:死掉就重新算
  const _isStrategy = !!(memory.strategyDeath && memory.strategyDeath.pending && Date.now() - (memory.strategyDeath.lastAtMs || 0) < 5 * 60 * 1000)
  memory.metrics.deaths++; if (_isStrategy) { memory.metrics.strategyDeaths = (memory.metrics.strategyDeaths || 0) + 1; memory.strategyDeath.pending = false; memory.strategyDeath.retrievePending = !!memory.strategyDeath.deposited; recordEvent('strategy_death', { goal: 'Strategic death reset (chest storage complete, restore full health)', pos: posStr() }, true); log('[strategy_death] Strategic death complete, counted separately from accidental deaths strategyDeaths=', memory.metrics.strategyDeaths, 'Total deaths=', memory.metrics.deaths) } writeDeathsFloor(); recordEvent('death', { goal: currentGoal, pos: posStr() }, true)
  globalThis.__deathAt = Date.now(); _skillBreaker.reset()
  onStateChange('death', _isStrategy ? 'strategic death' : 'accidental death', { deferQueue: true, goal: 'Respawning after death; replanning from new state', force: true }) // STATE_CHANGE_RESET_V1:清佇列/承諾/planner,goal立即切換
  log('[death review] location', posStr(), 'goal', currentGoal, 'Backpack', invStr(), 'Same cause of death not allowed a second time')
  try { if (bot.entity) aw().recordDeath(_awPos(), String(currentGoal || '')) } catch {} // AWARENESS_V1: death spot becomes a 24h hazard for direction choice
  memory.lessons = memory.lessons || []
  memory.lastDeath = { at: new Date().toISOString(), pos: bot.entity ? { x: +bot.entity.position.x.toFixed(1), y: +bot.entity.position.y.toFixed(1), z: +bot.entity.position.z.toFixed(1) } : null, goal: currentGoal, inv: invStr(), items: inv().map(i=>({name:i.name,count:i.count})), recoverBy: new Date(Date.now() + 5 * 60 * 1000).toISOString() } // 新手攻略:掉落物約5分鐘消失,先拿恢復包且安全才撿屍
  memory.lessons.push({ at: new Date().toISOString(), pos: posStr(), goal: currentGoal, inv: invStr() })
  memory.lessons = memory.lessons.slice(-20); saveMemory()
  queueDeathReview(_isStrategy) // DEATH_REVIEW_V1: every accidental death -> root-cause repair task
  sheltered = false; memory.nightsHp15 = 0; try { memory.actionInfo = invalidateActionInfo(memory.actionInfo, 'death') } catch {} // ACTION_INFO_CACHE_V1 volatile effects die with the inventory
  // 審計2155:死亡全掉裝後 recovery 任務(gatherWood/craftChain)被舊熔斷擋住整份計畫瞬間失敗;死亡重置失敗計數與熔斷
  for (const k of Object.keys(taskFailures)) delete taskFailures[k]
  memory.failureBreaker = {}; log('[death reset] Task failure counts and circuit breakers cleared, recovery can start immediately after respawn')
  saveMemory(); setTimeout(() => { try { bot.respawn() } catch {} }, 1500)
})
bot.on('respawn', () => { if (globalThis.__lifeResetPending) { globalThis.__lifeResetPending = false; try { resetLife('respawn') } catch {} } memory.lastRespawnAtMs = Date.now(); if (!(memory.strategyDeath&&memory.strategyDeath.retrievePending)) memory.respawnRetrievePending = true; learnRespawnPosition(); saveMemory(); if (bot.vehicle) { log('[dismount] Respawn cleared residual vehicle state (server already dismounted on death)', bot.vehicle.name || ''); bot.vehicle = null } const _dim = bot.game ? bot.game.dimension : null; const _dimChanged = globalThis.__lastDimension && _dim && _dim !== globalThis.__lastDimension; globalThis.__lastDimension = _dim; onStateChange(_dimChanged ? 'dimension' : 'respawn', _dimChanged ? 'Dimension change →' + _dim : 'Respawn hp=' + bot.health + ' food=' + bot.food + ' inventory=' + invStr(), { force: true }); stateLog('respawn') }) // STATE_CHANGE_RESET_V1:重生/維度變化立即依新狀態重排小目標 // 審計0725:死亡#22重生後vehicle殘留true,escapeWater假成功/挖洞前假下船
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
  if (bot.health <= 6 && Date.now() - (globalThis.__lastLowHpLogAt || 0) > 10000) { globalThis.__lastLowHpLogAt = Date.now(); log('[low health]', bot.health, 'food=', bot.food, posStr()); recordEvent('low_hp', { hp: bot.health, food: bot.food }, true) } // 審計2155:health 事件每回血 tick 刷 log/事件,節流10s
  lastHpSeen = bot.health
})
bot.on('chat', (user, msg) => {
  log(`[chat] ${user}: ${msg}`)
  if (msg.trim() === '!status') bot.chat(`Muse at ${posStr()} health ${bot.health} hunger ${bot.food} goal:${currentGoal} inventory:${invStr()}`)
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
    if (Date.now() - vehicleSince > 45000) { log('[watchdog] Boating over 45s; forcing boat exit to prevent freezing', posStr()); vehicleSince = Date.now(); (inSingleSlot() ? dismountIfRiding('watchdog boat timeout') : globalThis.__museEnqueue('watchdog-dismount', () => dismountIfRiding('watchdog boat timeout'))).catch(() => {}) } // INTENT_V1
    return
  }
  vehicleSince = 0
  const staleMs = Date.now() - lastPhysicsAt
  memory.metrics.lastPhysicsStaleMs = staleMs
  if (staleMs > 25000) {
    memory.metrics.watchdogRestarts = (memory.metrics.watchdogRestarts || 0) + 1
    saveMemory(); recordEvent('watchdog_restart', { staleMs }, true)
    log('[watchdog] no physics tick', staleMs, 'ms, fake connection exits, hand to systemd to reconnect')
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
      if (globalThis.__lastDimension && dim && dim !== globalThis.__lastDimension) { globalThis.__lastDimension = dim; onStateChange('dimension', 'Dimension change →' + dim); _scPos = p.clone(); return }
      globalThis.__lastDimension = dim
      if (_scPos && !bot.vehicle && p.distanceTo(_scPos) > 64) { log('[state change] Coordinates jumped', Math.round(p.distanceTo(_scPos)), 'blocks, judged as teleport'); onStateChange('teleport', 'Coordinate jump' + Math.round(p.distanceTo(_scPos)) + ' blocks'); _scPos = p.clone(); return }
      _scPos = p.clone()
      const gear = inv().filter(i => /_(pickaxe|sword|axe)$/.test(i.name) || i.name === 'shield').length
      const items = inv().reduce((a, i) => a + i.count, 0)
      if (_scGear >= 2 && gear === 0 && _scItems >= 10 && items <= 2 && Date.now() - (globalThis.__deathAt || 0) > 10000) { onStateChange('gear_lost', 'All gear lost gear ' + _scGear + '→0 items ' + _scItems + '→' + items) }
      _scGear = gear; _scItems = items
    } catch {}
  }, 1000) }
bot.on('kicked', r => { recordEvent('kicked', { reason: String(r).slice(0, 120) }, true); log('Kicked:', r) })
bot.on('error', e => log('Error: ', e.message))
bot.on('end', () => { log('Connection ended, hand to systemd to restart'); process.exit(1) })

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
  if (['nightShelter','sealShelter','sleep'].includes(id)) { const tod = bot.time?.timeOfDay ?? 0; if (tod > 500 && tod < 11500) { log('[Mindcraft] daytime skip night skill', id, 'tod=', tod); return true } }
  if (dispatchCoolingDecision(id, taskCooling(id)) === 'defer') { log('[Mindcraft] dispatch deferred, task cooling (breaker/policy/pending), not executed, pending resumes after cooldown:', id); return true } // AUDIT1025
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
