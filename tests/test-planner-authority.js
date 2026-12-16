// PLANNER_AUTHORITY_V1: general goals belong to the planner; local code
// supplies candidates/cost/risk/feasibility + lifesaving reflexes, waits
// safely for one planner roundtrip, and only falls back locally when the
// planner is slow/failing. Adopted danmaku commands still run at once.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('PLANNER_AUTHORITY_V1'))
const a = src.indexOf('const PLANNER_WAIT_MS'); const b = src.indexOf('function _readQueueFile', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
// fresh remaining plan: planner owns general goals
assert.deepStrictEqual(
  (({ mode, localGeneral }) => ({ mode, localGeneral }))(plannerAuthorityDecision({ planAgeMs: 10000, planRemaining: 2 })),
  { mode: 'planner', localGeneral: false })
// adopted good suggestion becomes immediate command, above planner wait
assert.strictEqual(plannerAuthorityDecision({ planAgeMs: 10000, planRemaining: 2, adoptedRemaining: 1 }).mode, 'adopted')
// danger: reflex owns slot regardless of plan
assert.strictEqual(plannerAuthorityDecision({ danger: true, planRemaining: 2 }).mode, 'reflex')
// plan exhausted recently: safe wait + re-trigger, no local general dispatch
assert.strictEqual(plannerAuthorityDecision({ planAgeMs: 200000, planRemaining: 0, sincePlanExhaustedMs: 30000 }).mode, 'safe_wait')
// planner slow/failure: local fallback resumes so bot never idles forever
assert.deepStrictEqual(
  (({ mode, localGeneral }) => ({ mode, localGeneral }))(plannerAuthorityDecision({ planAgeMs: 600000, planRemaining: 0, sincePlanExhaustedMs: 300000 })),
  { mode: 'local_fallback', localGeneral: true })
assert.strictEqual(plannerAuthorityDecision({}).mode, 'local_fallback')
// wiring: local general skills below plan/adopted, candidates are info,
// mainLoop gate + planner re-trigger + state/brief exposure
assert(src.includes("priority: _REFLEX_SKILLS.has(name) ? 'reflex' : 'autopilot'"))
assert(src.includes('Local candidates (PLANNER_AUTHORITY_V1, information not dispatch)'))
assert(src.includes('requestPlannerRound(_auth.reason)'))
assert(src.includes('plannerAuthority: (() => { try { return plannerAuthorityState() }'))
assert(src.includes("productiveWait(8000, 'Planner authority: safe low-risk wait"))
// harness: authority facts reach planner, cadence keys off planRemaining
const harness = fs.readFileSync(path.join(__dirname, '..', 'src/harness/harness.js'), 'utf8')
assert(harness.includes('PLANNER_AUTHORITY_V1: general goals are yours to choose'))
assert(harness.includes('state.plannerAuthority.planRemaining'))
assert(harness.includes("['Local candidates', 500]"))
console.log('test-planner-authority PASS')
