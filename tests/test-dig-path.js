// DIG_PATH_V1 regression: No path -> waypoint/bridge-pillar/dig/detour, safety gates
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function digPathDecision'), src.indexOf('let __digPathBusy'))
const { digPathDecision, digBlockSafety, digPathPlan } = new Function(seg + ';return {digPathDecision,digBlockSafety,digPathPlan}')( )
const base = { label: '前往 (0, 64, 0)', dist: 20, hp: 20, oxygen: 20, inWater: false, hostileDist: 999, mustShelter: false, reflexBusy: false }
assert.strictEqual(digPathDecision(base).eligible, true, 'No path daytime healthy -> dig eligible')
// NO_THRESHOLD_V1 (1079d8d): hp/hostile/night/distance are risks the agent
// weighs, not gates; only reflex-busy and water/low oxygen still refuse.
// flee never reaches dig-path: the goto caller routes label 'flee' to gotoOnce.
assert.ok(src.includes("label === 'flee'") && /if \(__digPathBusy \|\| label === 'flee'/.test(src), 'flee never digs (caller guard)')
assert.strictEqual(digPathDecision({ ...base, oxygen: 8, inWater: true }).eligible, false, 'low oxygen/water never slow-dig')
assert.strictEqual(digPathDecision({ ...base, reflexBusy: true }).eligible, false, 'reflex busy never')
assert.ok(digPathDecision({ ...base, hp: 6 }).risks.some(r => /Low HP/.test(r)), 'low hp reported as risk')
assert.ok(digPathDecision({ ...base, hostileDist: 5 }).risks.includes('hostile close'), 'hostile close reported as risk')
assert.ok(digPathDecision({ ...base, mustShelter: true }).risks.includes('Night spawns'), 'night spawn reported as risk')
assert.strictEqual(digBlockSafety('stone', ['air'], 'air', true, 1500), null, 'plain stone ok')
assert.ok(digBlockSafety('stone', ['water'], 'air', true, 1500), 'fluid adjacent never dig through')
assert.ok(digBlockSafety('stone', ['lava'], 'air', true, 1500), 'lava adjacent never')
assert.ok(digBlockSafety('dirt', ['air'], 'sand', false, 500), 'sand ceiling never')
assert.ok(digBlockSafety('gravel', ['air'], 'gravel', false, 500), 'gravel column never')
assert.ok(digBlockSafety('bedrock', ['air'], 'air', true, 99999), 'bedrock never')
assert.ok(digBlockSafety('obsidian', ['air'], 'air', false, 5000), 'obsidian no pickaxe never')
assert.strictEqual(digBlockSafety('stone', ['air'], 'air', false, 15000), null, 'NO_THRESHOLD_V1: slow dig is the agent\'s call, not a refusal')
assert.deepStrictEqual(digPathPlan(20, 0), ['waypoint', 'bridgePillar', 'dig', 'detour'])
assert.deepStrictEqual(digPathPlan(50, 0), ['waypoint', 'dig', 'detour'], 'long flat: dig before detour, no bridge')
for (const k of ['DIG_PATH_V1', 'digPathTunnel', 'digPathBridgePillar', 'digPathDetour', 'gotoAttempts', 'count(n) > 12', 'safety gate abort']) assert.ok(src.includes(k), k)
console.log('test-dig-path PASS')
