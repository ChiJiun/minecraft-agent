// STATE_CHANGE_RESET_V1: death/respawn/teleport/dimension/gear-loss must
// immediately clear old goal queue + pending commits + planner/adopted plans,
// replan from new state, and sync goal display. (Log/goal strings checked in English since EN_I18N_V1.)
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('function onStateChange'), 'onStateChange exists')
const fn = src.slice(src.indexOf('function onStateChange'), src.indexOf('function breakerState'))
for (const s of ['taskQueue = []', 'taskCommit = null', 'memory.taskCommitQueue = []', 'reflexPending = null',
  'taskGeneration++', "refreshQueue('State change:' + kind)", 'setGoal(', 'writeStateSnapshot()',
  'lastPlanId = _plan.id', 'lastAdoptedDirectId = _ad.id', 'e.resolve(false)']) {
  assert.ok(fn.includes(s), 'onStateChange clears/replans: ' + s)
}
// death defers queue to respawn but switches goal immediately
assert.ok(src.includes("onStateChange('death'") && src.includes('deferQueue: true'), 'death wired')
// respawn/dimension replans immediately
assert.ok(src.includes("onStateChange(_dimChanged ? 'dimension' : 'respawn'"), 'respawn/dimension wired')
// watcher: teleport jump + gear wipe
assert.ok(src.includes("onStateChange('teleport'"), 'teleport watcher')
assert.ok(src.includes("onStateChange('gear_lost'"), 'gear loss watcher')
// interrupted skill must not resurrect pending commit / prevCommit
assert.ok(src.includes('gen !== taskGeneration') && src.includes('do not keep pending recovery'), 'no pending resurrection') // log text English since EN_I18N_V1
assert.ok(src.includes('prevGen === taskGeneration'), 'no prevCommit resurrection')
// state snapshot exposes last state change
assert.ok(src.includes('stateChange: memory.lastStateChange'), 'state.stateChange exposed')
console.log('test-state-change PASS')
