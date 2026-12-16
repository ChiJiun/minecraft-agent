// GOAL_HYSTERESIS_V2: goal must not suddenly flip on nested sub-skills,
// interim filler during a soon-due pending task, queue score wobble, or
// night sleep<->shelter utility wobble; completion/urgent/long-defer switch.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('GOAL_HYSTERESIS_V2'))
let a = src.indexOf('function goalDisplayDecision'); let b = src.indexOf('function displayGoalText', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
// nested sub-skill keeps outer headline
assert.deepStrictEqual(
  goalDisplayDecision({ commitLabel: 'Hunt for food', commitId: 'huntFood', nested: true, parentLabel: 'Collect food', currentGoal: 'Hunt pig for food' }),
  { headline: 'Collect food', subGoal: 'Hunt pig for food' })
// urgent reflex takes headline even when nested
assert.strictEqual(goalDisplayDecision({ commitLabel: 'Avoid / fight hostile', commitId: 'fleeOrFight', nested: true, parentLabel: 'Collect food', urgent: true, currentGoal: 'Avoid danger creeper' }).headline, 'Avoid / fight hostile')
// HUD_PENDING_LABEL_V1: soon-due pending no longer seizes the headline
// during interim work; running commit headlines, pending named in sub-goal
assert.deepStrictEqual(
  goalDisplayDecision({ commitLabel: 'Organize backpack', commitId: 'organizeInventory', pendingLabel: 'Store / restock supplies', pendingId: 'chestStore', pendingResumeInMs: 30000, currentGoal: 'Organize inventory' }),
  { headline: 'Organize backpack', subGoal: 'Organize inventory · Pending: Store / restock supplies' })
// long-deferred pending does not stick the headline
assert.strictEqual(goalDisplayDecision({ commitLabel: 'Mine underground for iron/coal', commitId: 'staircaseMine', pendingLabel: 'Store / restock supplies', pendingId: 'chestStore', pendingResumeInMs: 3600000, currentGoal: 'Staircase mine' }).headline, 'Mine underground for iron/coal')
assert.strictEqual(goalDisplayDecision({ pendingLabel: 'Store / restock supplies', pendingResumeInMs: 3600000, currentGoal: 'Mine iron' }).headline, 'Mine iron')
// queue head hold vs urgent/cooling/vanished/aged incumbent
const q = [{ id: 'chestStore' }, { id: 'collectFood' }, { id: 'mineIron' }]
assert.strictEqual(goalQueueHysteresisDecision('collectFood', q, { now: 100000, headSince: 90000 }).held, true)
assert.strictEqual(goalQueueHysteresisDecision('collectFood', [{ id: 'nightShelter' }, { id: 'collectFood' }], { now: 100000, headSince: 90000 }).held, false)
assert.strictEqual(goalQueueHysteresisDecision('collectFood', q, { now: 100000, headSince: 90000, coolingIds: ['collectFood'] }).held, false)
assert.strictEqual(goalQueueHysteresisDecision('gone', q, { now: 100000, headSince: 90000 }).held, false)
assert.strictEqual(goalQueueHysteresisDecision('collectFood', q, { now: 1000000, headSince: 90000 }).held, false)
// night tradeoff: sleep inertia holds a near-tie
a = src.indexOf('function nightTradeoffDecision'); b = src.indexOf('function nightTradeoffSnapshot', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
const base = { hp: 20, food: 20, cooked: 4, armor: 2, shield: true, weaponDps: 5, torches: 8, blocks: 32, hostileDist: 999, hostileCount: 0, surfaceSpawn: true, minsToDawn: 5, enclosed: true, bedReachable: true, bedDist: 10, hasRespawn: true, hasPick: true, rawFood: 0, rawIron: 0, ironDone: false, baseDone: true, chestKnown: true }
const dSleep = nightTradeoffDecision({ ...base, previousChoice: 'sleep' })
const dShelter = nightTradeoffDecision({ ...base, previousChoice: 'shelter' })
assert(dSleep.utilities.sleep > dShelter.utilities.sleep, 'sleep inertia applied')
assert(Math.abs((dSleep.utilities.sleep - dShelter.utilities.sleep) - 1.4) < 0.01)
// wiring: nested marking, cooling guard, canonical labels
assert(src.includes('nested: !!_outerCommit'))
assert(src.includes("dispatchCoolingDecision(name, taskCooling(name)) === 'defer'"))
assert(src.includes("collectFood: 'Collect food'"))

// STARVATION_QUEUE_LOCK_V1: starving + chest cooked food locks chestStore->eat
assert(src.includes('STARVATION_QUEUE_LOCK_V1'))
assert.deepStrictEqual(
  starvationQueueLockDecision([{ id: 'collectFood' }, { id: 'nightShelter' }, { id: 'eat' }, { id: 'chestStore' }], { urgency: 18.74, carryCooked: 0, chestCooked: 7 }).ordered.map(t => t.id),
  ['chestStore', 'eat', 'collectFood', 'nightShelter'])
assert.deepStrictEqual(
  starvationQueueLockDecision([{ id: 'getWoolBed' }, { id: 'staircaseMine' }], { urgency: 18.74, carryCooked: 0, chestCooked: 7 }).ordered.map(t => t.id),
  ['chestStore', 'eat', 'getWoolBed', 'staircaseMine'])
assert.deepStrictEqual(
  starvationQueueLockDecision([{ id: 'collectFood' }], { urgency: 12, carryCooked: 2, chestCooked: 7 }).ordered.map(t => t.id),
  ['eat', 'chestStore', 'collectFood'])
assert.strictEqual(starvationQueueLockDecision([{ id: 'collectFood' }], { urgency: 3, carryCooked: 0, chestCooked: 7 }).locked, false)
assert.strictEqual(starvationQueueLockDecision([{ id: 'collectFood' }], { urgency: 18, carryCooked: 0, chestCooked: 0 }).locked, false)
assert.deepStrictEqual(
  starvationQueueLockDecision([{ id: 'collectFood' }, { id: 'escapeWater' }], { urgency: 18, carryCooked: 0, chestCooked: 7 }).ordered.map(t => t.id),
  ['escapeWater', 'chestStore', 'eat', 'collectFood'])
assert(src.includes('pending resume waits until fed'))

console.log('test-goal-hysteresis PASS')
