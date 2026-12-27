// AUDIT1455_DEEP_RETRIEVE_ROUTE_V1 (2026-12-27 14:55 Taipei audit):
// 06:57:48Z retrieve_known_bed 65 > defer 42 > sheep 14 sent the bot to a
// bed (-80,55,806) 55 blocks away, dy=-15, hostile 11, hp14/food8, no
// carried food, daylight with collectFood pending; it dug y70->58, failed
// 40 short after 55s (cobble+35) and stayed sealed underground, burning
// daylight digging out (cobble+76). Same shape: chestStore walked three
// strategy-death chests whose content record was only {cobblestone:47}
// while stone marginal value was 0 (carry 51 + chest 3719), 51s
// path_failure. Retrieve pricing must count the 3D route (descent +
// escape debt), failure evidence, content marginal value vs stock,
// daylight food opportunity and hostile exposure -- continuously, no
// binary gate. Near/surface/scarce retrieve must still win.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1455_DEEP_RETRIEVE_ROUTE_V1'), 'marker')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + '[\\s\\S]*?\\n}\\n'))
  assert(m, name + ' present'); return m[0]
}
eval(extract('audit1455RetrieveRouteDecision'))
eval(extract('audit1455ChestRetrieveDecision'))
eval(extract('bedValueDecision'))
eval(extract('bedHomeDecision'))

// --- Incident bed shape: defer (food) must beat deep retrieve ---
const incident = { hasPlacedBed: true, placedBedAnchorDist: 125, bedItem: false,
  woolSameColor: 1, sheepDist: 67, villageBedDist: 999, isNight: false,
  secondsToSpawn: 391, hp: 14, food: 8, cooked: 0, hostileDist: 11,
  inWater: false, botY: 70, pickFactor: 1,
  anchors: [{ kind: 'home', pos: { x: 0, y: 70, z: 0 }, value: 78, dist: 90 }],
  knownBeds: [{ pos: { x: -80, y: 55, z: 806 }, dist: 55, anchorDist: 125, isRespawn: true }] }
const dIncident = bedHomeDecision(incident)
assert.strictEqual(dIncident.action, 'defer',
  'deep bed dy-15 hostile11 food8 defers to food: ' + JSON.stringify(dIncident.candidates))
const bedCand = dIncident.candidates.find(c => c.action === 'retrieve_known_bed')
assert.ok(bedCand.score < 42, 'retrieve repriced below defer 42, was 65: ' + bedCand.score)
assert.ok(/AUDIT1455 routeCost/.test(bedCand.reason), 'reason carries route pricing: ' + bedCand.reason)

// Continuity: same bed on the surface (dy=0) prices far cheaper; deeper
// prices monotonically more; hostile closer / food lower each raise cost.
const surf = audit1455RetrieveRouteDecision({ dist: 55, dy: 0, hp: 14, food: 8, cooked: 0, hostileDist: 11, secondsToSpawn: 391, pickFactor: 1 })
const deep = audit1455RetrieveRouteDecision({ dist: 55, dy: -15, hp: 14, food: 8, cooked: 0, hostileDist: 11, secondsToSpawn: 391, pickFactor: 1 })
const deeper = audit1455RetrieveRouteDecision({ dist: 55, dy: -30, hp: 14, food: 8, cooked: 0, hostileDist: 11, secondsToSpawn: 391, pickFactor: 1 })
assert.ok(deep.totalCost > surf.totalCost + 15, 'descent+escape debt priced: ' + surf.totalCost + ' -> ' + deep.totalCost)
assert.ok(deeper.totalCost > deep.totalCost, 'deeper costs more, continuous')
assert.ok(deep.routeSecs > 40, 'route seconds include dig/escape, not 55/4 walk: ' + deep.routeSecs)
const hostileNear = audit1455RetrieveRouteDecision({ dist: 55, dy: -15, hp: 14, food: 8, cooked: 0, hostileDist: 4, secondsToSpawn: 391, pickFactor: 1 })
assert.ok(hostileNear.totalCost > deep.totalCost, 'hostile exposure continuous')
const fed = audit1455RetrieveRouteDecision({ dist: 55, dy: -15, hp: 20, food: 20, cooked: 8, hostileDist: 999, secondsToSpawn: 391, pickFactor: 1 })
assert.ok(fed.totalCost < deep.totalCost, 'fed/safe deep route cheaper than hungry/exposed')

// Failure evidence: after a failed trip the same bed is not redispatched
// at the same score; stale evidence fades.
const afterFail = bedHomeDecision({ ...incident,
  bedFailEvidence: { key: '-80,55,806', at: Date.now() - 180000, count: 1 } })
const bedAfterFail = afterFail.candidates.find(c => c.action === 'retrieve_known_bed')
assert.ok(bedAfterFail.score < bedCand.score, 'failed trip reprices down: ' + bedCand.score + ' -> ' + bedAfterFail.score)
const failFresh = audit1455RetrieveRouteDecision({ dist: 55, dy: -15, hp: 14, food: 8, cooked: 0, hostileDist: 11, secondsToSpawn: 391, pickFactor: 1, failEvidence: { count: 1, ageMs: 60000 } })
const failStale = audit1455RetrieveRouteDecision({ dist: 55, dy: -15, hp: 14, food: 8, cooked: 0, hostileDist: 11, secondsToSpawn: 391, pickFactor: 1, failEvidence: { count: 1, ageMs: 3600000 } })
assert.ok(failFresh.failureCost > 5 && failStale.failureCost < 0.1,
  'failure evidence decays (engineering freshness): ' + failFresh.failureCost + ' / ' + failStale.failureCost)

// --- Counterexample: near, surface, scarce bed still retrieved ---
const nearBed = bedHomeDecision({ ...incident, hp: 20, food: 18, cooked: 4,
  hostileDist: 999, woolSameColor: 0, sheepDist: 999,
  knownBeds: [{ pos: { x: 8, y: 70, z: 0 }, dist: 8, anchorDist: 125, isRespawn: true }] })
assert.strictEqual(nearBed.action, 'retrieve_known_bed',
  'near surface bed retrieved: ' + JSON.stringify(nearBed.candidates))
// Existing far-bed daytime relocation (healthy, surface) still retrieves.
const farKnown = bedHomeDecision({ hasPlacedBed: true, placedBedAnchorDist: 138,
  bedItem: false, woolSameColor: 1, sheepDist: 999, villageBedDist: 999,
  isNight: false, secondsToSpawn: 600, hp: 20, cooked: 1, hostileDist: 999,
  inWater: false, anchors: [{ kind: 'starterBase', pos: {}, value: 92, dist: 30 }],
  knownBeds: [{ pos: { x: -99, y: 117, z: 835 }, dist: 101, anchorDist: 138, isRespawn: true }] })
assert.strictEqual(farKnown.action, 'retrieve_known_bed', 'healthy surface far bed still retrieved')

// --- Incident chest shape: cobble-only contents, stock already huge ---
const stock = { cobblestone: 3770, stone_pickaxe: 1, stone_sword: 1, stone_axe: 1 }
for (const [dist, dy] of [[8.6, -1], [10.7, -4], [27, -20]]) {
  const c = audit1455ChestRetrieveDecision({ contents: { cobblestone: 47 },
    carried: { cobblestone: 51 }, stockTotals: stock, dist, dy,
    hp: 14, food: 8, cooked: 0, hostileDist: 11, secondsToSpawn: 391,
    pickFactor: 1, failEvidence: { count: 170, ageMs: 300000 } })
  assert.strictEqual(c.action, 'defer', 'cobble47 chest dist=' + dist + ' dy=' + dy + ' defers: ' + c.reason)
  assert.ok(c.contentValue < 0.1, 'cobble marginal value near zero at stock 3770: ' + c.contentValue)
}
// Even with no failure evidence, the deep cobble chest defers on
// content-vs-route alone.
assert.strictEqual(audit1455ChestRetrieveDecision({ contents: { cobblestone: 47 },
  carried: { cobblestone: 51 }, stockTotals: stock, dist: 27, dy: -20,
  hp: 14, food: 8, cooked: 0, hostileDist: 11, secondsToSpawn: 391, pickFactor: 1 }).action,
  'defer', 'deep cobble chest defers without failure evidence')
// Marginal value continuity: same cobble chest is worth more when stock
// is actually low, and scarce contents keep value.
const cobbleScarce = audit1455ChestRetrieveDecision({ contents: { cobblestone: 47 },
  carried: {}, stockTotals: { cobblestone: 47 }, dist: 6, dy: 0,
  hp: 20, food: 18, cooked: 4, hostileDist: 999, secondsToSpawn: 600, pickFactor: 1 })
assert.ok(cobbleScarce.contentValue > 3, 'cobble valued when stock low: ' + cobbleScarce.contentValue)

// --- Counterexamples: near scarce contents retrieve ---
for (const [label, contents] of [['iron', { raw_iron: 4 }], ['bed', { red_bed: 1 }]]) {
  const c = audit1455ChestRetrieveDecision({ contents, carried: {},
    stockTotals: { ...contents }, dist: 8, dy: 0, hp: 20, food: 18,
    cooked: 4, hostileDist: 999, secondsToSpawn: 600, pickFactor: 1 })
  assert.strictEqual(c.action, 'retrieve', 'near scarce ' + label + ' retrieved: ' + c.reason)
}
const foodChest = audit1455ChestRetrieveDecision({ contents: { cooked_beef: 4 },
  carried: {}, stockTotals: { cooked_beef: 4 }, dist: 8, dy: 0,
  hp: 14, food: 8, cooked: 0, hostileDist: 999, secondsToSpawn: 391, pickFactor: 1 })
assert.strictEqual(foodChest.action, 'retrieve', 'near chest food beats foraging when hungry: ' + foodChest.reason)

// Wiring: snapshot facts, failure evidence record/clear, chest pricing
// before heading, deferred-only is a decision not a failure.
for (const needle of ['botY: bot.entity ? bot.entity.position.y : null',
  '__bedRetrieveFailEvidence = { key: _k1455',
  'delete globalThis.__bedRetrieveFailEvidence',
  'audit1455ChestRetrieveDecision({ contents: _contents1455',
  'AUDIT1455 all', 'deferred by route/content pricing',
  '__chestRetrieveFailEvidence', 'sd2.retrieveFailAt = Date.now()',
  'if (!sd2.retrieveFailAt) sd2.retrieveFailAt = Date.now() - 600000']) {
  assert.ok(src.includes(needle), 'wiring: ' + needle)
}
console.log('test-audit1455-deep-retrieve-route PASS',
  JSON.stringify({ incidentBed: bedCand.score, defer: 42, deepRouteCost: deep.totalCost, nearBed: nearBed.score }))
