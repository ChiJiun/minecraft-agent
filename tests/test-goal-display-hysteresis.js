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
// pending recovery keeps its label stable
assert.deepStrictEqual(goalDisplayDecision({ pendingLabel: 'Store in chest', currentGoal: 'Dig emergency hole' }), { headline: 'Store in chest', subGoal: 'Pending recovery' })
// wiring: both museGoal writers use the stable headline, suffix is frontend-parsed sub-goal
assert.strictEqual((src.match(/displayGoalText\(\)/g) || []).length >= 2, true)
assert(src.includes("'｜小目標:' + d.subGoal"))
console.log('test-goal-display-hysteresis PASS')
