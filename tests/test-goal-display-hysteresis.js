// GOAL_DISPLAY_HYSTERESIS_V1: substeps must not replace the committed goal headline.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('GOAL_DISPLAY_HYSTERESIS_V1'))
const a = src.indexOf('function goalDisplayDecision')
const b = src.indexOf('function goalDisplay ()', a)
assert(a > 0 && b > a)
eval(src.slice(a, b))
// committed mining, substep says ascend: headline stays mining, ascend is sub-goal
assert.deepStrictEqual(goalDisplayDecision({ commitLabel: 'Mine iron for armor', currentGoal: 'Ascend to surface' }), { headline: 'Mine iron for armor', subGoal: 'Ascend to surface' })
assert.deepStrictEqual(goalDisplayDecision({ commitLabel: 'Mine iron for armor', currentGoal: 'Dig staircase down' }), { headline: 'Mine iron for armor', subGoal: 'Dig staircase down' })
// no commitment: current goal is the headline, no sub-goal
assert.deepStrictEqual(goalDisplayDecision({ currentGoal: 'Explore' }), { headline: 'Explore', subGoal: '' })
// HUD_PENDING_LABEL_V1: pending never seizes the headline or hides behind
// bare 'Pending recovery'; the running goal headlines, pending is named.
assert(src.includes('HUD_PENDING_LABEL_V1'))
assert.deepStrictEqual(goalDisplayDecision({ pendingLabel: 'Store in chest', pendingId: 'chestStore', pendingResumeInMs: 0, currentGoal: 'Dig emergency hole' }), { headline: 'Dig emergency hole', subGoal: 'Pending: Store in chest' })
// exact 2026-12-16 incident: overdue collectDrops pending, water rescue running, no commit
assert.deepStrictEqual(
  goalDisplayDecision({ urgentLabel: 'Escape water to shore', pendingLabel: 'Pick up drops', pendingId: 'collectDrops', pendingResumeInMs: 0, currentGoal: 'Escape water to shore' }),
  { headline: 'Escape water to shore', subGoal: 'Pending: Pick up drops' })
// urgent interim keeps its specific sub-step and still names the pending task
assert.deepStrictEqual(
  goalDisplayDecision({ urgentLabel: 'Escape water to shore', pendingLabel: 'Pick up drops', pendingId: 'collectDrops', pendingResumeInMs: 0, currentGoal: 'Dig through granite to shore' }),
  { headline: 'Escape water to shore', subGoal: 'Dig through granite to shore · Pending: Pick up drops' })
// commit headlines over a soon-due pending; pending is named in sub-goal
assert.deepStrictEqual(
  goalDisplayDecision({ commitLabel: 'Organize backpack', commitId: 'organizeInventory', pendingLabel: 'Store / restock supplies', pendingId: 'chestStore', pendingResumeInMs: 30000, currentGoal: 'Organize inventory' }),
  { headline: 'Organize backpack', subGoal: 'Organize inventory · Pending: Store / restock supplies' })
// wiring: reflex flags name the urgent headline even without a commit
assert(src.includes('__inWaterReflex'))
assert(src.includes('urgentLabel: urgentId'))
// HUD_GOAL_HIERARCHY_V1 structured layers for the frontend card
assert(src.includes('HUD_GOAL_HIERARCHY_V1'))
assert(src.includes("mainGoal: 'Beat the dragon'"))
assert(src.includes('current: d.headline'))
// wiring: both museGoal writers use the stable headline, suffix is frontend-parsed sub-goal
assert.strictEqual((src.match(/displayGoalText\(\)/g) || []).length >= 2, true)
assert(src.includes("'｜小目標:' + d.subGoal"))
// HUD order: Main > Stage > Current > Pending > Step (bottom = most immediate)
// Scope to the rendered goal-card markup: bare class names also occur earlier
// in the i18n refresh helper (which has no pending row), so first-mention
// indices do not reflect display order.
const hud = fs.readFileSync(path.join(__dirname, '..', 'src/frontend/js/30-hud.js.html'), 'utf8')
const order = ['class="goal-head"', 'class="goal-row goal-stage"', 'class="goal-row goal-current"', 'class="goal-row goal-pending"', 'class="goal-row goal-small goal-step"'].map(x => hud.indexOf(x))
assert(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), 'goal hierarchy order ' + order)
assert(!hud.includes("pendingGoal ? 'Pending: ' + pendingGoal"), 'pending must not merge into Step')
// DANMAKU_ARCH_GOAL_FOOD_V1: starving shelter-wait headline must surface food recovery
assert(src.includes('DANMAKU_ARCH_GOAL_FOOD_V1'))
assert.deepStrictEqual(
  goalDisplayDecision({ currentGoal: 'Night low HP shelter wait for dawn', food: 0, cookedCarried: 0 }),
  { headline: 'Night low HP shelter wait for dawn · food recovery next (hunger 0, no cooked food)', subGoal: '' })
assert.strictEqual(goalDisplayDecision({ currentGoal: 'Collect food', food: 0, cookedCarried: 0 }).headline, 'Collect food')
assert.strictEqual(goalDisplayDecision({ currentGoal: 'Mine stone', food: 0, cookedCarried: 2 }).headline, 'Mine stone')
assert.strictEqual(goalDisplayDecision({ currentGoal: 'Mine stone', food: 18, cookedCarried: 0 }).headline, 'Mine stone')
console.log('test-goal-display-hysteresis PASS')
