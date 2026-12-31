// RECOVERY_PRIORITY_V1 (2026-12-27 live watch, deaths #263-#272):
// 1. hunger 0, nothing edible, goal stayed "gather wood / make tools";
// 2. sealed for hours, each escape call gave up after one attempt;
// 3. new lives died on day 0-1 (walk back to the killer at the drops,
//    strategic reset right after a respawn).
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const rp = require('../src/bot/runtime/recovery-priority')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('RECOVERY_PRIORITY_V1'), 'marker')

// ---- 1. food first -------------------------------------------------------
const ff = rp.hungerFoodFirstDecision
// live: hp 20, hunger 6, no food -> was "Gather wood", now food first
assert.strictEqual(ff({ hp: 20, food: 6, carryEdible: 0 }).foodFirst, true, 'hunger 6 no food goes food first at full hp')
assert.strictEqual(ff({ hp: 10, food: 0, carryEdible: 0 }).foodFirst, true, 'easy starvation floor hp10 food0 goes food first')
assert.strictEqual(ff({ hp: 7, food: 15, carryEdible: 0 }).foodFirst, true, 'old low-hp case kept')
assert.strictEqual(ff({ hp: 20, food: 12, carryEdible: 0 }).foodFirst, false, 'hunger 12 full hp still workable')
assert.strictEqual(ff({ hp: 10, food: 0, carryEdible: 2 }).foodFirst, false, 'food carried: eat, no search')
assert.strictEqual(ff({ hp: 20, food: 3, carryEdible: 0, cooldownActive: true }).foodFirst, false, 'healthy: failed search lets tools run')
assert.strictEqual(ff({ hp: 6, food: 3, carryEdible: 0, cooldownActive: true }).foodFirst, true, 'low hp ignores the retry cooldown')
assert.ok(rp.FOOD_FIRST_RETRY_MS > 0 && rp.FOOD_FIRST_RETRY_MS <= 300000)

// queue: the live no-pickaxe queue had collectFood last
const live = [{ id: 'gatherWood' }, { id: 'craftChain' }, { id: 'mineStone' }, { id: 'collectFood' }]
assert.deepStrictEqual(rp.foodFirstQueueOrder(live).map(t => t.id), ['collectFood', 'gatherWood', 'craftChain', 'mineStone'])
// escape / night shelter keep their place ahead of food
assert.deepStrictEqual(rp.foodFirstQueueOrder([{ id: 'nightShelter' }, { id: 'gatherWood' }, { id: 'escapeWater' }]).map(t => t.id),
  ['nightShelter', 'escapeWater', 'collectFood', 'gatherWood'])
assert.ok(rp.foodFirstQueueOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]).length === 4, 'queue stays 4 long')

// wiring: main loop branch and queue use the decision, not hp <= 8 alone
assert.ok(src.includes("const _foodFirst = hungerFoodFirstNow()"), 'main loop food-first branch')
assert.ok(src.includes('outdoorWorkOk() && _foodFirst.foodFirst && !nearestHostile(16)'), 'branch gate uses the decision')
assert.ok(!src.includes('outdoorWorkOk() && bot.health <= 8 && bot.food < 18 && countAny(FOODS) === 0'), 'old hp<=8-only gate gone')
assert.ok(src.includes('_recovery.foodFirstQueueOrder(taskQueue)'), 'refreshQueue puts collectFood first')
assert.ok(src.includes("globalThis.__foodFirstRetryAt = Date.now() + _recovery.FOOD_FIRST_RETRY_MS"), 'failed search sets retry cooldown')
assert.ok(src.includes("[food first] RECOVERY_PRIORITY_V1 pending"), 'pending non-food task waits while food first')
// food-first branch sits before the local tool ladder
assert.ok(src.indexOf("const _foodFirst = hungerFoodFirstNow()") < src.indexOf("await runSkill('gatherWood', () => gatherLogs(6)"), 'food before tools in main loop')

// ---- 2. sealed escape escalation ---------------------------------------
const se = rp.sealedEscapeEscalationDecision
assert.deepStrictEqual([se({ episodeSecs: 30, failedCalls: 0 }).tier, se({ episodeSecs: 30, failedCalls: 0 }).persist], [0, false], 'fresh episode unchanged')
assert.strictEqual(se({ episodeSecs: 60, failedCalls: 2 }).persist, true, 'two failed calls keep trying')
assert.strictEqual(se({ episodeSecs: 700, failedCalls: 0 }).tier, 1, '10+ min sealed escalates')
assert.strictEqual(se({ episodeSecs: 60, failedCalls: 4 }).tunnel, true, 'four failed calls tunnel sideways')
assert.strictEqual(se({ episodeSecs: 3 * 3600, failedCalls: 1 }).tunnel, true, 'hours sealed tunnels')
assert.strictEqual(se({ episodeSecs: 3 * 3600, failedCalls: 9, spawnDark: true }).tier, 0, 'night shelter is not a trap')
assert.strictEqual(se({ episodeSecs: 3 * 3600, failedCalls: 9, hostileHolding: true }).tier, 0, 'holder pricing owns the exit')
const g0 = rp.escapeTunnelGoal({ x: 0.5, y: 55, z: 825.5 }, 0); const g1 = rp.escapeTunnelGoal({ x: 0.5, y: 55, z: 825.5 }, 1)
assert.ok(g0.y > 55 && g0.y <= 67, 'tunnel rises (capped 12)')
assert.notDeepStrictEqual([g0.x, g0.z], [g1.x, g1.z], 'side rotates per failed call')
assert.strictEqual(rp.escapeTunnelGoal({ x: 0, y: 69, z: 0 }, 0).y, 73, 'near the surface still rises at least 4')
// wiring in escapeIfEnclosedInner
const esc = src.slice(src.indexOf('async function escapeIfEnclosedInner'), src.indexOf('\nfunction nearestHostile'))
assert.ok(esc.includes('_recovery.sealedEscapeEscalationDecision('), 'escape prices escalation')
assert.ok(esc.includes('(attempt === 0 || _esc.persist) && await unstuckMove()'), 'escalated attempts fall back to the dig route each time')
assert.ok(esc.includes('if (!_esc.persist && !skyClear()'), 'escalated call does not give up after one attempt')
assert.ok(esc.includes('_esc.tunnel') && esc.includes('digPathTunnel(_tg'), 'tier 2 tunnels')
assert.ok(esc.includes('else _ep.fails++'), 'failed calls counted')
assert.ok(esc.includes('globalThis.__escapeEpisode = null; return false'), 'episode clears once out')

// ---- 3. respawn recovery -------------------------------------------------
const kr = rp.respawnKillerRisk
assert.strictEqual(kr({ cause: 'fall', deathAgeMin: 1 }).risk, 0, 'no killer for a fall')
const zFresh = kr({ cause: 'hostile', detail: 'zombie', deathAgeMin: 0.5 }).risk
const sFresh = kr({ cause: 'hostile', detail: 'skeleton', deathAgeMin: 0.5 }).risk
assert.ok(zFresh > 4 && sFresh > zFresh, 'fresh killer priced, ranged more')
assert.ok(kr({ cause: 'hostile', detail: 'skeleton', deathAgeMin: 0.5, night: true }).pDie <= 0.9, 'pDie capped')
assert.ok(kr({ cause: 'hostile', detail: 'zombie', deathAgeMin: 0.5, armed: true }).risk < zFresh, 'armed lowers risk')
assert.ok(kr({ cause: 'hostile', detail: 'zombie', deathAgeMin: 20 }).risk < 0.2 * zFresh, 'risk decays')
assert.ok(kr({ cause: 'creeper', deathAgeMin: 0.5 }).risk < zFresh, 'creeper is gone after the blast')

// respawnRetrieveDecision consumes killerRisk (same extraction as test-hunt-crit-retrieve)
const seg = src.slice(src.indexOf('const WEAPON_STATS'), src.indexOf('async function attackWithCrit'))
const { respawnRetrieveDecision } = new Function(seg + ';return{respawnRetrieveDecision}')()
const drops = { deathPos: { x: 0, y: 64, z: 0 }, deathValue: 25, deathDist: 30, deathMinsLeft: 4.5, hostileDist: 999 }
assert.strictEqual(respawnRetrieveDecision(drops).action, 'death_drops', 'unchanged without a killer')
const kS = kr({ cause: 'hostile', detail: 'skeleton', deathAgeMin: 0.5 })
assert.strictEqual(respawnRetrieveDecision({ ...drops, killerRisk: kS.risk, killerPDie: kS.pDie }).action, 'rebuild', 'fresh skeleton kill: rebuild, do not walk back empty-handed')
const kOld = kr({ cause: 'hostile', detail: 'zombie', deathAgeMin: 4, armed: true })
assert.strictEqual(respawnRetrieveDecision({ ...drops, deathMinsLeft: 1, deathDist: 10, killerRisk: kOld.risk, killerPDie: kOld.pDie }).action, 'death_drops', 'armed, older melee kill close by: still worth the drops')
assert.ok(src.includes('_recovery.respawnKillerRisk(') && src.includes('killerRisk, killerPDie,'), 'live info passes killer risk')

// strategic reset right after respawn
const sseg = src.slice(src.indexOf('function strategyDeathDecision'), src.indexOf('function strategyStoreDecision'))
const { strategyDeathDecision } = new Function(sseg + ';return {strategyDeathDecision}')()
const base = { cooked: 0, rawEdible: 0, chestCooked: 0, nearQuickFood: false, chestKnown: true, chestDist: 8, hostileNear: false, inWater: false, lowValue: true }
assert.strictEqual(strategyDeathDecision({ ...base, hp: 17, food: 0 }).eligible, true, 'old behaviour without life age')
assert.ok(!strategyDeathDecision({ ...base, hp: 17, food: 0, lifeMins: 25 }).eligible, 'fresh life does not reset into the same empty respawn')
assert.strictEqual(strategyDeathDecision({ ...base, hp: 6, food: 0, lifeMins: 25 }).eligible, true, 'still allowed when truly dying')
assert.strictEqual(strategyDeathDecision({ ...base, hp: 17, food: 0, lifeMins: 240 }).eligible, true, 'old life unchanged')
assert.strictEqual(rp.respawnRepeatCost(25), +(6 * Math.exp(-25 / 30)).toFixed(2), 'module and inline cost agree')
assert.ok(src.includes('lifeMins: memory.lastRespawnAtMs ?'), 'snapshot passes life age')

console.log('test-recovery-priority PASS')

// ---- RECOVERY_PRIORITY_V2 (2026-12-30) ----------------------------------
// eat with nothing to eat (status.json 12/30: headline Eat, no food carried)
const eq = (q, n) => rp.eatNeedsFoodOrder(q, n).map(t => t.id)
assert.deepStrictEqual(eq([{ id: 'returnBase' }, { id: 'eat' }, { id: 'chestStore' }, { id: 'collectFood' }], 0), ['returnBase', 'chestStore', 'collectFood'], 'hp<=6 queue: eat dropped, food search kept')
assert.deepStrictEqual(eq([{ id: 'nightShelter' }, { id: 'eat' }], 0), ['nightShelter', 'collectFood'], 'night queue eat becomes food search')
assert.deepStrictEqual(eq([{ id: 'chestStore' }, { id: 'eat' }], 0), ['chestStore', 'eat'], 'eat after a chest trip stays')
assert.deepStrictEqual(eq([{ id: 'eat' }, { id: 'gatherWood' }], 3), ['eat', 'gatherWood'], 'food carried: unchanged')
assert.ok(src.includes('_recovery.eatNeedsFoodOrder(taskQueue, countAny(FOODS))'), 'refreshQueue applies it')
assert.ok(src.includes("eat: async () => { if (countAny(FOODS) === 0 && bot.food < 18)") && src.includes("return markPolicyDefer('eat')"), 'PLAN_TASKS.eat defers instead of failing without food')
assert.ok(!/\n\s+await runSurvival\('eat', \(\) => eatIfNeeded\(\)\) \/\/ INTENT_V1\/B2\n/.test(src), 'no unguarded eat dispatch in the food branch')

// sealed flee spin (12/30 ~02:55 Taipei: an hour at y49 in daylight)
const sp = rp.sealedFleeSpinDecision
assert.strictEqual(sp({ fleeResult: true, digInNoop: true, enclosed: true, recentDamageMs: 60000 }).spin, true, 'no-op dig-in success while sealed is no action')
assert.ok(sp({ fleeResult: true, digInNoop: true, enclosed: true, recentDamageMs: 60000 }).coolMs > 0)
assert.strictEqual(sp({ fleeResult: true, digInNoop: true, enclosed: true, recentDamageMs: 3000 }).spin, false, 'being hurt still re-runs flee')
assert.strictEqual(sp({ fleeResult: true, digInNoop: false, enclosed: true, recentDamageMs: 60000 }).spin, false, 'a real dig-in/flee is not a spin')
assert.strictEqual(sp({ fleeResult: false, digInNoop: true, enclosed: true, recentDamageMs: 60000 }).spin, false, 'no-action result already falls through')
assert.ok(src.includes('globalThis.__digInNoopCount = (globalThis.__digInNoopCount || 0) + 1; return true'), 'digIn counts its enclosed no-op')
assert.ok(src.includes('_recovery.sealedFleeSpinDecision({ fleeResult: _fr'), 'main loop flee gate checks the spin')
assert.ok(src.includes("fleeOrFight: Date.now() + _spin.coolMs"), 'spin cools fleeOrFight so fleeNoActionCoolingDecision skips it')
// the cooling is read by the existing sealed skip
const fseg = src.slice(src.indexOf('function fleeNoActionCoolingDecision'), src.indexOf('// AUDIT0855_LOWHP_PASSIVE_HUNT_V1'))
const { fleeNoActionCoolingDecision } = new Function(fseg + ';return {fleeNoActionCoolingDecision}')()
assert.strictEqual(fleeNoActionCoolingDecision({ cooling: true, enclosed: true, recentDamageMs: 60000, nearestDist: 9 }).skip, true, 'cooled sealed flee is skipped, slot goes to food/escape')

// labels: daytime combat dig-in is not "for the night"
assert.strictEqual(rp.digInGoalLabel(false), 'Dig in and seal against nearby hostile')
assert.strictEqual(rp.digInGoalLabel(true), 'Dig in and seal for the night')
assert.ok(src.includes("setGoal(isNight() ? 'dig emergency hole, seal top for night' : 'dig emergency hole, seal top against hostile')"))
const hud = fs.readFileSync(path.join(__dirname, '../src/frontend/js/30-hud.js.html'), 'utf8')
assert.ok(hud.includes("['dig emergency hole, seal top against hostile','挖緊急洞封頂躲怪']"), 'HUD translates the daytime label')

// remembered herd gone (12/29-30: walked to a chicken group, no food)
const kh = rp.knownHerdArrivalDecision
assert.strictEqual(kh({ huntOk: false, distToHerd: 8, animalsSeen: 0, what: 'chicken' }).mark, true, 'empty remembered herd is forgotten')
assert.strictEqual(kh({ huntOk: false, distToHerd: 8, animalsSeen: 3, what: 'chicken' }).mark, false, 'herd still there: keep')
assert.strictEqual(kh({ huntOk: true, distToHerd: 8, animalsSeen: 0 }).mark, false, 'hunt got food: keep')
assert.strictEqual(kh({ huntOk: false, distToHerd: 60, animalsSeen: 0 }).mark, false, 'did not reach it: unreachable path handles that')
assert.ok(src.includes("aw().recordUnreachable(_known.pos, 'herd-gone')"), 'hunt forgets an empty remembered herd')
console.log('test-recovery-priority V2 PASS')

// ---- RECOVERY_PRIORITY_V3 (2026-12-31: every life ends at hunger 0) -----
// food desert: failed sessions near the same spot double the relocate step
let fs1 = rp.foodSearchUpdate(null, { x: -104, z: 989, gained: false, now: 1000 })
assert.strictEqual(fs1.fails, 1)
assert.strictEqual(rp.foodRelocateDistance(null), 32, 'first search unchanged')
assert.strictEqual(rp.foodRelocateDistance(fs1), 64)
fs1 = rp.foodSearchUpdate(fs1, { x: -90, z: 1000, gained: false, now: 2000 })
assert.strictEqual(fs1.fails, 2, 'same area within 48 blocks')
assert.strictEqual(rp.foodRelocateDistance(fs1), 128)
assert.strictEqual(rp.foodRelocateDistance({ fails: 9 }), 160, 'capped')
assert.strictEqual(rp.foodSearchUpdate(fs1, { x: -90, z: 1000, gained: true, now: 3000 }).fails, 0, 'food found resets')
assert.strictEqual(rp.foodSearchUpdate(fs1, { x: 200, z: 1000, gained: false, now: 3000 }).fails, 1, 'new area starts over')
assert.strictEqual(rp.foodSearchUpdate(fs1, { x: -90, z: 1000, gained: false, now: 2000 + 7 * 3600000 }).fails, 1, 'old evidence expires')
// leave the desert, away from its center; bed/base fallback skipped
assert.strictEqual(rp.foodDesertAwayAngle({ x: 0, z: 0, fails: 1 }, { x: 10, z: 0 }), null, 'one failure: normal direction choice')
assert.ok(Math.abs(rp.foodDesertAwayAngle({ x: 0, z: 0, fails: 2 }, { x: 10, z: 0 })) < 1e-9, 'points away from the center (+x)')
assert.ok(rp.foodDesertAwayAngle({ x: 0, z: 0, fails: 3 }, { x: 0, z: 1 }) !== null, 'at the center still picks a direction')
// relocate gate: wooden weapons count, starving unarmed goes in daylight
const ra = rp.foodRelocateAllowed
assert.strictEqual(ra({ weapon: true, hp: 14, food: 10, secondsToSpawn: 600 }).ok, true, 'wooden sword counts (day-11 life had one)')
assert.strictEqual(ra({ weapon: false, hp: 16, food: 5, carryEdible: 0, secondsToSpawn: 600 }).ok, true, 'starving unarmed relocates in daylight')
assert.strictEqual(ra({ weapon: false, hp: 16, food: 15, carryEdible: 0, secondsToSpawn: 600 }).ok, false, 'not starving: build a weapon first (audit2055)')
assert.strictEqual(ra({ weapon: true, hp: 16, food: 5, secondsToSpawn: 120 }).ok, false, 'dusk: no relocate')
assert.strictEqual(ra({ weapon: true, hp: 16, food: 5, secondsToSpawn: 600, hostileNear: true }).ok, false)
// wiring
assert.ok(!src.includes("['stone_sword','iron_sword','stone_axe','iron_axe'].some(n => has(n)) && (memory.bed"), 'stone/iron-only weapon gate gone from collectFood relocate')
assert.strictEqual((src.match(/foodRelocateAllowedNow\(\)\.ok && \(memory\.bed/g) || []).length, 2, 'both relocate paths use the gate')
assert.ok(src.includes('_recovery.foodRelocateDistance(memory.foodSearch, bot.entity.position)'), 'relocate distance grows')
assert.ok(src.includes("&& _desertAng === null) { // RECOVERY_PRIORITY_V3"), 'no walk back to the base inside the desert')
assert.ok(src.includes('memory.foodSearch = _recovery.foodSearchUpdate(memory.foodSearch'), 'session outcome recorded')
// satiety travel pricing: walking is free, the distance stands
const tseg = src.slice(src.indexOf('const HUNGER_MECHANICS'), src.indexOf('function applySatietyMovements'))
const tr = new Function(tseg + ';return audit1755SatietyTravelDecision')()
const starvingWalk = tr({ hp: 16, food: 5, saturation: 0, distance: 128, carriedSatiety: 0, hostileDist: 999 })
assert.strictEqual(starvingWalk.sprint, false, 'hunger 5 cannot sprint')
assert.strictEqual(starvingWalk.recommendedDistance, 128, 'walking 128 blocks costs no hunger: not cut to 8')
const fed = tr({ hp: 20, food: 20, saturation: 5, distance: 64, carriedSatiety: 0, hostileDist: 999 })
assert.ok(fed.recommendedDistance <= 64 && fed.recommendedDistance >= 8, 'sprint pricing still applies when sprinting')
console.log('test-recovery-priority V3 PASS')

// ---- RECOVERY_PRIORITY_V4 (2026-12-31 17:05Z: strategic reset, new life at
// full hunger with nothing, back in the same spawn food desert) ----------
// areas: food found elsewhere does not erase the respawn desert
let st = rp.foodSearchUpdate(null, { x: 0, z: 850, gained: false, now: 1000 })
st = rp.foodSearchUpdate(st, { x: 10, z: 860, gained: false, now: 2000 })
assert.strictEqual(rp.foodDesertFailsAt(st, { x: 5, z: 855 }, 3000), 2, 'spawn desert has 2 failures')
st = rp.foodSearchUpdate(st, { x: 160, z: 850, gained: true, now: 4000 })
assert.strictEqual(rp.foodDesertFailsAt(st, { x: 5, z: 855 }, 5000), 2, 'food found 160 blocks away keeps the spawn desert')
assert.strictEqual(rp.foodDesertFailsAt(st, { x: 160, z: 850 }, 5000), 0, 'the area with food is not a desert')
st = rp.foodSearchUpdate(st, { x: 5, z: 855, gained: true, now: 6000 })
assert.strictEqual(rp.foodDesertFailsAt(st, { x: 5, z: 855 }, 7000), 0, 'food found in the desert clears it')
assert.strictEqual(rp.foodDesertFailsAt({ x: 0, z: 0, fails: 3, at: 1000 }, { x: 10, z: 0 }, 2000), 3, 'old single-record state still read')
assert.strictEqual(rp.foodRelocateDistance({ areas: [{ x: 0, z: 0, fails: 2, at: Date.now() }] }, { x: 3, z: 0 }), 128, 'distance from the nearest area')
// fresh life at full hunger in a known desert leaves at once in daylight
const ffd = rp.hungerFoodFirstDecision
const fresh = ffd({ hp: 20, food: 20, carryEdible: 0, desertFails: 2, daylight: true })
assert.deepStrictEqual([fresh.foodFirst, fresh.desertLeave], [true, true], 'full-hunger fresh life leaves the desert')
assert.strictEqual(ffd({ hp: 20, food: 20, carryEdible: 0, desertFails: 1, daylight: true }).foodFirst, false, 'one failure is not a desert')
assert.strictEqual(ffd({ hp: 20, food: 20, carryEdible: 0, desertFails: 3, daylight: false }).foodFirst, false, 'not at night')
assert.strictEqual(ffd({ hp: 20, food: 20, carryEdible: 2, desertFails: 3, daylight: true }).foodFirst, false, 'carrying food: no rush')
assert.strictEqual(ffd({ hp: 20, food: 20, carryEdible: 0, desertFails: 3, daylight: true, cooldownActive: true }).foodFirst, false, 'retry cooldown after a failed leave')
assert.strictEqual(ffd({ hp: 20, food: 4, carryEdible: 0, desertFails: 3, daylight: true }).desertLeave, false, 'starving uses the normal food search path')
assert.strictEqual(rp.foodRelocateAllowed({ weapon: false, hp: 20, food: 20, carryEdible: 0, desertFails: 2, secondsToSpawn: 600 }).ok, true, 'unarmed fresh life may leave a desert in daylight')
assert.strictEqual(rp.foodRelocateAllowed({ weapon: false, hp: 20, food: 20, carryEdible: 0, desertFails: 0, secondsToSpawn: 600 }).ok, false, 'no desert evidence: build a weapon first')
// wiring
assert.ok(src.includes('if (_foodFirst.desertLeave) {'), 'main loop leaves the desert directly (collectFood returns at full hunger)')
assert.ok(src.includes("desertFails: _recovery.foodDesertFailsAt(memory.foodSearch, bot.entity.position), daylight: _daylight"), 'food-first gets desert evidence')
assert.ok(src.indexOf('if (_foodFirst.desertLeave) {') < src.indexOf("const hunted = await runSkill('collectFood', () => collectFood()"), 'desert leave before the collectFood path')
console.log('test-recovery-priority V4 PASS')
