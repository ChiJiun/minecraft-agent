// DEATH271_RANGED_SWIM_FIRE_ABORT_V1 replay: 2026-12-27 death #271,
// shore water (-8.6,62,805.7) hp20/food15 empty-handed; pillager
// 2.7 -> 5.3 blocks shot hp20 -> 0 over ~57s of escapeWater, body only
// moved (-5,806) -> (-9,806). DEATH117 swim abort only looked within
// 4.5 blocks, so at 5.2-5.3 no segment aborted and each new segment
// reset its hp baseline. Fix prices segment abort continuously from
// ranged envelope x landed-damage evidence x vulnerability vs observed
// progress rate and oxygen urgency.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH271_RANGED_SWIM_FIRE_ABORT_V1'), 'marker')
assert.ok(src.includes('hostilesWithin(20)'), 'swim segment scans ranged envelope, not 4.5')
assert.ok(src.includes('DEATH271 shore-swim contact reprice'), 'shore contact recheck wiring')
const seg = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)))
const { death271SwimFireAbortDecision } = new Function(seg('function death271SwimFireAbortDecision', 'async function swimToward') + ';return {death271SwimFireAbortDecision}')()

// Incident: pillager@5.3, arrow landed this segment, episode hp loss
// already 8, slow progress -> abort and re-price geometry.
const incident = death271SwimFireAbortDecision({ hostileName: 'pillager', hostileDist: 5.3, segmentHpLoss: 3, episodeHpLoss: 8, damageFresh: 0.7, hp: 12, oxygen: 20, los: true, progressRate: 0.1 })
assert.strictEqual(incident.abort, true, incident.reason)
// First shore swim, no landed damage yet: keep swimming (DEATH238
// pricing upstream already chose this segment).
assert.strictEqual(death271SwimFireAbortDecision({ hostileName: 'pillager', hostileDist: 5.3, segmentHpLoss: 0, episodeHpLoss: 0, damageFresh: 0, hp: 20, oxygen: 20, los: true, progressRate: 0.1 }).abort, false)
// Fast swim exiting the envelope edge despite a landed hit: continue.
assert.strictEqual(death271SwimFireAbortDecision({ hostileName: 'pillager', hostileDist: 14, segmentHpLoss: 3, episodeHpLoss: 3, damageFresh: 0.5, hp: 18, oxygen: 20, los: true, progressRate: 1.6 }).abort, false)
// Low oxygen: surfacing/air outranks repricing at envelope edge.
assert.strictEqual(death271SwimFireAbortDecision({ hostileName: 'skeleton', hostileDist: 12, segmentHpLoss: 2, episodeHpLoss: 2, damageFresh: 0.4, hp: 16, oxygen: 4, los: true, progressRate: 0.4 }).abort, false)
// Skeleton mid-envelope, landed hit, low hp, slow: abort.
assert.strictEqual(death271SwimFireAbortDecision({ hostileName: 'skeleton', hostileDist: 8, segmentHpLoss: 2, episodeHpLoss: 6, damageFresh: 0.6, hp: 9, oxygen: 20, los: true, progressRate: 0.3 }).abort, true)
// DEATH117 melee preserved: point-blank aborts with no damage yet;
// melee at 6 blocks cannot be the damage source, keep swimming.
assert.strictEqual(death271SwimFireAbortDecision({ hostileName: 'drowned', hostileDist: 2.0, segmentHpLoss: 0, episodeHpLoss: 0, hp: 20, oxygen: 20, progressRate: 0.2 }).abort, true)
assert.strictEqual(death271SwimFireAbortDecision({ hostileName: 'zombie', hostileDist: 6, segmentHpLoss: 3, episodeHpLoss: 3, damageFresh: 0.8, hp: 15, oxygen: 20, progressRate: 0.2 }).abort, false)
// No-LOS geometry discounted until damage proves the firing line.
const noLosCalm = death271SwimFireAbortDecision({ hostileName: 'pillager', hostileDist: 9, segmentHpLoss: 0, episodeHpLoss: 0, damageFresh: 0, hp: 20, oxygen: 20, los: false, progressRate: 0.2 })
const losHit = death271SwimFireAbortDecision({ hostileName: 'pillager', hostileDist: 9, segmentHpLoss: 3, episodeHpLoss: 3, damageFresh: 0.8, hp: 17, oxygen: 20, los: false, progressRate: 0.2 })
assert.strictEqual(noLosCalm.abort, false, noLosCalm.reason)
assert.ok(losHit.abortScore > noLosCalm.abortScore * 3, JSON.stringify({ noLosCalm, losHit }))
// Continuous in distance, damage and progress.
const score = o => death271SwimFireAbortDecision(o).abortScore
assert.ok(score({ hostileName: 'pillager', hostileDist: 5, segmentHpLoss: 3, hp: 12, oxygen: 20 }) > score({ hostileName: 'pillager', hostileDist: 13, segmentHpLoss: 3, hp: 12, oxygen: 20 }), 'distance continuous')
assert.ok(score({ hostileName: 'pillager', hostileDist: 6, segmentHpLoss: 6, hp: 12, oxygen: 20 }) > score({ hostileName: 'pillager', hostileDist: 6, segmentHpLoss: 1, hp: 12, oxygen: 20 }), 'damage continuous')
console.log('test-death271-ranged-swim-fire-abort PASS', incident.reason)
