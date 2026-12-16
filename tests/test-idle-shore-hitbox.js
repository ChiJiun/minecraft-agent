// IDLE_PROGRESS_V1 + SHORE_HITBOX_V1 regression (2026-12-16 18:43 user:
// bot looks like doing nothing; mind collision box when landing).
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('IDLE_PROGRESS_V1'))
assert(src.includes('SHORE_HITBOX_V1'))
// cooling plan tasks are not executable remaining work
assert(src.includes('planExecutable'))
assert(src.includes('planRemaining: planExecutable'))
// fallback must not clear idle anchor before local work runs
const a = src.indexOf('function authorityFallbackDispatched')
const b = src.indexOf('function requestPlannerRound', a)
assert(a > 0 && b > a)
assert(!src.slice(a, b).includes('__authorityIdleSince = 0'))
// shore hitbox pricing: open low shore beats pinched/overhang/high lip
const c = src.indexOf('function shoreHitboxDecision')
const d = src.indexOf('function shoreHitboxAt', c)
assert(c > 0 && d > c); eval(src.slice(c, d))
const open = shoreHitboxDecision({ headroomCells: 3, widthClear: 4, approachBlocked: 0, stepUp: 0 })
const pinch = shoreHitboxDecision({ headroomCells: 2, widthClear: 1, approachBlocked: 2, stepUp: 2 })
const overhang = shoreHitboxDecision({ headroomCells: 1, widthClear: 4, approachBlocked: 0, stepUp: 0 })
assert.strictEqual(open.penalty, 0)
assert(pinch.penalty > 15 && pinch.reasons.length >= 3)
assert.strictEqual(overhang.feasible, false)
assert(src.includes('_shorePenalty'))
assert(src.includes('0.6x1.8 body AABB'))
console.log('test-idle-shore-hitbox PASS')
