// AUDIT1355_MIGRATION_DAYLIGHT_EXIT_V1 (2026-12-23 audit-1355): Day716
// dawn tunnelled 24 blocks yet nearestRanged 16.4 -> 13.4 (6 blocks) ->
// 13.1 (12) -> 8.9 (18) -> 11.7 (24), distAnchor looped 20 -> 11 -> 14;
// risk<0.75 exit never fired, night sealed mid-tunnel before ascent,
// next dawn repeated. Food 11 -> 9, zero logs/food/tools two daytimes.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1355_MIGRATION_DAYLIGHT_EXIT_V1'), 'marker')
assert.ok(src.includes('spawn darkness mid-tunnel'), 'dusk ascent wired, seal only in spawn window')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const decide = extract('migrationTunnelDecision')

// Live replay segment 6 (05:37Z, tod~7262): threat closing despite
// straight tunnel -> ascend while daylight covers ascent + surface work.
const seg6 = decide({ segments: 6, displacement: 6, nearRanged: 13.4, nearRangedStart: 16.4, distAnchor: 20, tod: 7262, ascentBlocks: 12, secsPerSegment: 18 })
assert.strictEqual(seg6.action, 'ascend', JSON.stringify(seg6))
assert.ok(seg6.daylightBudget > 0, 'ascent still fits daylight: ' + JSON.stringify(seg6))
// Live replay segment 24: looping (efficiency ~0.54), threat closer.
const seg24 = decide({ segments: 24, displacement: 13, nearRanged: 11.7, nearRangedStart: 16.4, distAnchor: 14, tod: 10262, ascentBlocks: 12, secsPerSegment: 18 })
assert.strictEqual(seg24.action, 'ascend', JSON.stringify(seg24))

// Genuine escape still tunnels: threat receding, straight displacement,
// ample daylight.
const escaping = decide({ segments: 6, displacement: 6, nearRanged: 24, nearRangedStart: 16, distAnchor: 26, tod: 3000, ascentBlocks: 10, secsPerSegment: 12 })
assert.strictEqual(escaping.action, 'continue', JSON.stringify(escaping))
// Early segments are evidence sample, not yet judged on trend.
const early = decide({ segments: 3, displacement: 3, nearRanged: 13, nearRangedStart: 16, distAnchor: 18, tod: 3000, ascentBlocks: 10, secsPerSegment: 12 })
assert.strictEqual(early.action, 'continue', JSON.stringify(early))
// Risk decayed exit preserved.
const decayed = decide({ segments: 10, displacement: 10, nearRanged: 40, nearRangedStart: 16, distAnchor: 40, tod: 3000, ascentBlocks: 10, secsPerSegment: 12 })
assert.strictEqual(decayed.action, 'ascend', JSON.stringify(decayed))
// Daylight budget: receding threat but tod late enough that more tunnel
// would eat the ascent + surface-work window -> ascend now.
const lateDay = decide({ segments: 6, displacement: 6, nearRanged: 22, nearRangedStart: 16, distAnchor: 24, tod: 11000, ascentBlocks: 12, secsPerSegment: 15 })
assert.strictEqual(lateDay.action, 'ascend', JSON.stringify(lateDay))
assert.ok(lateDay.why.includes('daylight'), JSON.stringify(lateDay))
// No ranged threat at all: risk exit after sample, not infinite tunnel.
const gone = decide({ segments: 9, displacement: 9, nearRanged: 999, nearRangedStart: 16, distAnchor: 30, tod: 3000, ascentBlocks: 10, secsPerSegment: 12 })
assert.strictEqual(gone.action, 'ascend', JSON.stringify(gone))

console.log('test-audit1355-migration-daylight-exit PASS')
