// SUBGOAL_STALE_SYNC_V1 (audit1325 P2): HUD sub-goal stayed
// 'Retrieve known bed 47 blocks away' for the whole 95s chestStore run after
// getWoolBed succeeded, because currentGoal (sub-step text) was never cleared
// at skill boundaries and chestStore sets no sub-step of its own.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('SUBGOAL_STALE_SYNC_V1'))
let a = src.indexOf('function goalDisplayDecision'); let b = src.indexOf('function displayGoalText', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
// skill start: sub-step resets to the starting skill's canonical label, so a
// skill that sets no sub-step (chestStore) cannot inherit the previous one
assert.deepStrictEqual(
  subgoalSyncDecision({ phase: 'start', skillLabel: 'Store / restock supplies' }),
  { goal: 'Store / restock supplies', reason: 'skill start sync' })
// audit1325 replay: getWoolBed ends, next queued task is chestStore
assert.strictEqual(
  subgoalSyncDecision({ phase: 'end', endedGoal: 'Retrieve known bed 47 blocks away', nextLabel: 'Store / restock supplies' }).goal,
  'Store / restock supplies')
// skill end with empty queue: Planning, never the finished sub-step
assert.strictEqual(
  subgoalSyncDecision({ phase: 'end', endedGoal: 'Retrieve known bed 47 blocks away' }).goal,
  'Planning next step')
// nested skill end restores the outer skill's sub-step
assert.strictEqual(
  subgoalSyncDecision({ phase: 'end', outerLabel: 'Collect food', prevGoal: 'Collect food by marginal value', endedGoal: 'Hunt pig for food', nextLabel: 'Mine iron' }).goal,
  'Collect food by marginal value')
// nested end where sub-step never moved: outer label, not the nested label
assert.strictEqual(
  subgoalSyncDecision({ phase: 'end', outerLabel: 'Collect food', prevGoal: 'Hunt pig for food', endedGoal: 'Hunt pig for food' }).goal,
  'Collect food')
// display layers after start-sync: headline = commit, no stale sub-goal
assert.deepStrictEqual(
  goalDisplayDecision({ commitLabel: 'Store / restock supplies', commitId: 'chestStore', currentGoal: 'Store / restock supplies' }),
  { headline: 'Store / restock supplies', subGoal: '' })
// wiring: start sync, end sync, outer commitment restored, state exposes layers
assert(src.includes("subgoalSyncDecision({ phase: 'start'"))
assert(src.includes("subgoalSyncDecision({ phase: 'end'"))
assert(src.includes('taskCommit = _outerCommit || null'))
assert(src.includes('const _prevGoalBeforeSkill = currentGoal'))
assert(src.includes('goalDisplay: (() => { try { return goalDisplay() }'))
console.log('test-subgoal-stale-sync PASS')
