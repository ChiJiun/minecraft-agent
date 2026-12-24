// AUDIT1925_CLEAR_OBSTACLE_PRICING_V1 replay (2026-12-24 audit-1925):
// 11:14:16-11:15:28Z sealed-commit bouts alternated cobblestone
// (-23,64,782) blocks=18 and (-24,63,782) blocks=9 eight times, each a
// fixed-8000ms clear-obstacle timeout against a ~50000ms barehanded
// floating mechanism dig time (hp5, empty inventory, water pocket,
// skeleton ~27 blocks away). Failed set reset every digBlockInner call.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
function extractFn (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' exists')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const decide = extractFn('aimClearDecision')
const timeoutMs = extractFn('clearObstacleTimeoutMs')
const evidence = extractFn('clearFailEvidence')

// Mechanism timeout covers dig time, never the old fixed 8000ms under 50s.
assert.strictEqual(timeoutMs(50000), 84000)
assert.ok(timeoutMs(50000) > 50000)
assert.strictEqual(timeoutMs(750), 8000, 'fast dig keeps engineering floor')

// Replay: 8 bouts, same two cells, priced out every time -> zero clear
// attempts, zero doomed timeouts, reposition/rotate instead of ping-pong.
const cellA = { name: 'cobblestone', pos: '(-23, 64, 782)', eyeDist: 0.7, blocks: 18, digMs: 50000, failEvidence: 0 }
const cellB = { name: 'cobblestone', pos: '(-24, 63, 782)', eyeDist: 0.9, blocks: 9, digMs: 50000, failEvidence: 0 }
const replayCtx = { clears: 0, targetEyeDist: 1.4, hp: 5, breathable: true, onlyExit: false, oxygenBudgetMs: null, hostileDist: 27.1, hostileClosingSpeed: 0 }
let clearAttempts = 0
for (let bout = 0; bout < 8; bout++) {
  const d = decide({ hits: [{ ...cellA }, { ...cellB }], ...replayCtx })
  if (d.action === 'clear') clearAttempts++
  assert.strictEqual(d.action, 'reposition', 'bout ' + bout + ' priced out, no ping-pong dig')
  assert.strictEqual(d.reason, 'priced-out')
  assert.strictEqual(d.best.pos, cellA.pos, 'best-priced cell still reported for the log')
  assert.ok(d.best.expectedSec > d.budgetSec, 'expected 50s exceeds hp/hostile exposure budget')
  assert.ok(Math.abs(d.budgetSec - 27.1 * 0.5) < 0.01, 'budget = hostile ETA x sqrt(hp/20), continuous')
  assert.strictEqual(d.best.timeoutMs, 84000, 'priced fields carry mechanism timeout')
}
assert.strictEqual(clearAttempts, 0, 'eight bouts burn no 8s timeouts')

// Cross-bout evidence: after A times out once (safe budget), B is chosen
// next instead of immediately reselecting A; evidence decays and a faster
// tool mostly retires it.
const evA = evidence({ fails: 1, lastAt: 100000, digMs: 50000 }, 100000, 50000)
assert.ok(Math.abs(evA - 1) < 1e-9)
let d = decide({ hits: [{ ...cellA, digMs: 10000, failEvidence: evA }, { ...cellB, digMs: 10000, failEvidence: 0 }], clears: 0, targetEyeDist: 1.4, hp: 20, breathable: true, hostileDist: null, oxygenBudgetMs: null })
assert.strictEqual(d.action, 'clear')
assert.strictEqual(d.hit.pos, cellB.pos, 'failed cell not immediately reselected over untried alternative')
assert.ok(evidence({ fails: 1, lastAt: 0, digMs: 50000 }, 180000, 50000) < 0.37, 'evidence decays with age')
assert.ok(evidence({ fails: 2, lastAt: 100000, digMs: 50000 }, 100000, 750) < 0.05, 'pickaxe dig time retires barehand timeout evidence')

// Only exit and safe: full mechanism timeout clear is allowed.
d = decide({ hits: [{ ...cellA }], clears: 0, targetEyeDist: 1.4, hp: 5, breathable: true, onlyExit: true, oxygenBudgetMs: null, hostileDist: 200, hostileClosingSpeed: 0 })
assert.strictEqual(d.action, 'clear', 'only-exit safe clear proceeds')
assert.strictEqual(d.hit.timeoutMs, 84000)
assert.ok(d.hit.onlyExitSafe)
// Only exit but eye underwater with insufficient oxygen budget: not safe.
d = decide({ hits: [{ ...cellA }], clears: 0, targetEyeDist: 1.4, hp: 5, breathable: false, onlyExit: true, oxygenBudgetMs: 12750, hostileDist: null })
assert.strictEqual(d.action, 'reposition', 'oxygen budget below mechanism dig time refuses the clear')

// Soft alternative wins over priced-out stone in the same geometry.
d = decide({ hits: [{ ...cellA }, { name: 'dirt', pos: '(-23, 63, 782)', eyeDist: 0.8, blocks: 9, digMs: 750, failEvidence: 0 }], ...replayCtx })
assert.strictEqual(d.action, 'clear')
assert.strictEqual(d.hit.name, 'dirt', 'soft direction chosen instead of 50s cobblestone')

// Control: with a pickaxe the same cobblestone clears normally.
d = decide({ hits: [{ ...cellA, digMs: 750 }], ...replayCtx })
assert.strictEqual(d.action, 'clear', 'pickaxe cobblestone feasible under same budget')
assert.strictEqual(d.hit.timeoutMs, 8000)

// Wiring: cross-call evidence map, mechanism timeout, priced log fields.
const dig = src.slice(src.indexOf('async function digBlockInner'), src.indexOf('async function collectDrops'))
assert.ok(src.includes('AUDIT1925_CLEAR_OBSTACLE_PRICING_V1'), 'marker present')
assert.ok(src.includes('const clearObstacleEvidence = new Map()'), 'evidence survives across bouts')
assert.ok(dig.includes('clearFailEvidence(clearObstacleEvidence.get('), 'evidence priced into hits')
assert.ok(dig.includes('noteClearObstacleFailure(occ.position.toString()'), 'failure recorded across bouts')
assert.ok(dig.includes('clearObstacleEvidence.delete(occ.position.toString())'), 'verified clear retires evidence')
assert.ok(dig.includes('_occTimeoutMs, \'Clear obstacle\')'), 'mechanism timeout used for clear dig')
assert.ok(!dig.includes("withTimeout(bot.dig(occ, true, 'raycast'), 8000"), 'fixed 8000ms clear timeout removed')
assert.ok(dig.includes('[digging clear-obstacle priced-out]') && dig.includes('AUDIT1925 digMs='), 'priced-out log with AUDIT1925 fields')
assert.ok(dig.includes('failEvidence=') && dig.includes('budgetSec=') && dig.includes('hostileDist='), 'pricing fields logged')
console.log('test-audit1925-clear-obstacle-pricing PASS')
