// DEATH270 (2026-12-27 death #270): hp9/food0 empty-handed, thunderstorm
// tod10413 (~112s to thunder spawn window), zombie/skeleton 7-13 blocks.
// Explicit !nightShelter clock-skipped 3x (tod 500-11500 daytime gate),
// collectDrops goto dug out of roofed cover toward a low-value drop ~9
// blocks out, then watch kite hand-dug stone ~7s while zombie closed
// 6.8 -> 1.7, hp9 -> 1.5 -> slain. Fix prices all three continuously:
// shelter dispatch (spawn slack/hostile/vulnerability vs daylight work),
// drop exit exposure (dig-out seconds vs hostile eta), watch kite
// traversal (dig seconds vs time-to-contact). No strategy hard gate.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
for (const m of ['DEATH270_SHELTER_DISPATCH_PRICING_V1', 'DEATH270_DROP_EXIT_EXPOSURE_V1', 'DEATH270_WATCH_KITE_DIG_EXPOSURE_V1']) assert.ok(src.includes(m), m)
assert.ok(src.includes('AUDIT1125_SEAL_RELOCATE_DROP_V1') && src.includes('AUDIT1155_FLEE_ENDPOINT_FAIL_V1'), 'superset 1125/1155')
const seg = (a, b) => src.slice(src.indexOf(a), src.indexOf(b))
const { death270ShelterDispatchDecision } = new Function(seg('function death270ShelterDispatchDecision', 'function duskShelterHold') + ';return {death270ShelterDispatchDecision}')()
const { dropPickupDecision } = new Function(seg('function dropPickupDecision', 'function dropPickupScore') + ';return {dropPickupDecision}')()
const { death270WatchKiteDecision } = new Function(seg('function death270WatchKiteDecision', 'async function fleeOrFight') + ';return {death270WatchKiteDecision}')()

// Incident shelter: thunder slack ~112s, lead ~90, hostile 10 closing.
const incident = death270ShelterDispatchDecision({ secondsToSpawn: 112, leadSeconds: 90, hostileDist: 10, closingSpeed: 0.5, hp: 9, food: 0, weapon: false, shield: false, armorPoints: 0, hasPick: false })
assert.strictEqual(incident.action, 'seal', incident.reason)
// Calm geared daylight, long slack: defer preserved (AUDIT0325 class).
assert.strictEqual(death270ShelterDispatchDecision({ secondsToSpawn: 640, leadSeconds: 45, hostileDist: 999, hp: 20, food: 20, weapon: true, shield: true, armorPoints: 12, hasPick: true }).action, 'deferDaylight')
// Spawn-dark / shelterDue seals at any clock; fresh damage seals.
assert.strictEqual(death270ShelterDispatchDecision({ secondsToSpawn: 640, leadSeconds: 45, surfaceSpawn: true, hostileDist: 999, hp: 20, food: 20 }).action, 'seal')
assert.strictEqual(death270ShelterDispatchDecision({ secondsToSpawn: 400, leadSeconds: 45, hostileDist: 6, damageFresh: 1, hp: 9, food: 0 }).action, 'seal')
// Continuous in slack and hostile distance.
const seal = o => death270ShelterDispatchDecision(o).sealScore
assert.ok(seal({ secondsToSpawn: 100, leadSeconds: 90, hostileDist: 10, hp: 9, food: 0 }) > seal({ secondsToSpawn: 400, leadSeconds: 90, hostileDist: 10, hp: 9, food: 0 }), 'slack continuous')
assert.ok(seal({ secondsToSpawn: 112, leadSeconds: 90, hostileDist: 5, hp: 9, food: 0 }) > seal({ secondsToSpawn: 112, leadSeconds: 90, hostileDist: 20, hp: 9, food: 0 }), 'hostile continuous')

// Incident drop: low value, 9 blocks out of roofed cover, zombie closing.
const drop = dropPickupDecision({ value: 5, dropDist: 9, hostileDropDist: 12, hostileBotDist: 10, closingSpeed: 0.8, roofed: true, enclosed: false, dy: 4, hp: 9, food: 0, armorPoints: 0, weapon: false, shield: false, hasPickaxe: false, secondsToSpawn: 112 })
assert.strictEqual(drop.take, false, drop.reason)
// Drop inside cover still taken; open-ground safe drop still taken.
assert.strictEqual(dropPickupDecision({ value: 25, dropDist: 1.5, hostileDropDist: 12, hostileBotDist: 10, closingSpeed: 0.8, roofed: true, hp: 9, food: 0, secondsToSpawn: 112 }).take, true, 'inside cover pickup')
assert.strictEqual(dropPickupDecision({ value: 25, dropDist: 3, hostileDropDist: 999, hostileBotDist: 999, hp: 20, food: 20 }).take, true, 'safe open pickup')
// Geared, fed, distant still hostile: valuable drop out of cover can win.
assert.strictEqual(dropPickupDecision({ value: 100, dropDist: 6, hostileDropDist: 30, hostileBotDist: 30, closingSpeed: 0, roofed: true, dy: 2, hp: 20, food: 20, armorPoints: 15, weapon: true, shield: true, hasPickaxe: true, secondsToSpawn: 600 }).take, true, 'geared valuable exit')

// Incident kite: roofed, no pickaxe, eta ~9s, hp9/food0 -> hold cover.
const kite = death270WatchKiteDecision({ dist: 6.8, etaSecs: 9.2, roofed: true, hasPickaxe: false, hp: 9, food: 0 })
assert.strictEqual(kite.kite, false, kite.reason)
// Open ground kites; pickaxe + distant eta kites; geared roofed can kite.
assert.strictEqual(death270WatchKiteDecision({ dist: 6.8, etaSecs: 9.2, roofed: false, enclosed: false, hp: 9, food: 0 }).kite, true, 'open kite')
assert.strictEqual(death270WatchKiteDecision({ dist: 16, etaSecs: 40, roofed: true, hasPickaxe: true, hp: 20, food: 20, weapon: true, shield: true, armorPoints: 12 }).kite, true, 'geared pick kite')
// Wiring present.
assert.ok(src.includes('death270ShelterDispatchDecision({ secondsToSpawn: _nr270'), 'dispatch wiring')
assert.ok(src.includes('hostileBotDist: (() => { try { const h = nearestHostile(32)'), 'drop wiring')
assert.ok(src.includes('death270WatchKiteDecision({ dist: d'), 'kite wiring')
console.log('test-death270-shelter-drop-kite PASS', incident.reason, '|', drop.reason, '|', kite.reason)
