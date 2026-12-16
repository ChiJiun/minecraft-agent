// BOAT_SKILL_V1 (2026-12-16 user: boat skill library may need fixing).
// 12/12 place/board failures: steep activateItem ray spawned the boat
// colliding with the swimmer (rejected, item stayed in inventory), mount
// sent without looking at the boat, steering used setControlState which
// sends no vehicle input in 1.21.4 (paddling is bot.moveVehicle).
const fs = require('fs')
const assert = require('assert')
const path = require('path')
const cand = [process.env.BOT_JS, path.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('BOAT_SKILL_V1'), 'marker present')
assert.ok(src.includes('bot.placeEntity(waterBlock'), 'placement via placeEntity on water block')
assert.ok(src.includes('bot.moveVehicle(dec.left, dec.forward)'), 'steering via moveVehicle paddle input')
assert.ok(!src.includes("bot.setControlState('forward', true); bot.setControlState('sprint', true)\n    await sleep(4000)"), 'blind 4s forward steering removed')
assert.ok(src.includes('boatPlacementCandidates'), 'placement cell scoring exists')
assert.ok(src.includes('boardBoat'), 'board with lookAt + vehicle verification exists')
assert.ok(src.includes('retrieveBoat'), 'dock recovery exists')
assert.ok(src.includes('boatBriefLine'), 'brief facts exist')
assert.ok(src.includes('paddle sign flipped'), 'adaptive paddle sign calibration exists')

const seg = src.slice(src.indexOf('function isBoatItemName'), src.indexOf('function boatPlacementCandidates'))
const { isBoatItemName, boatSteerDecision, boatDesiredYaw } = new Function(seg + ';return {isBoatItemName, boatSteerDecision, boatDesiredYaw}')()

assert.ok(isBoatItemName('birch_boat') && isBoatItemName('oak_chest_boat') && isBoatItemName('bamboo_raft'), 'boat/raft names')
assert.ok(!isBoatItemName('boat') === false, 'plain boat name matches')
assert.ok(!isBoatItemName('birch_planks'), 'planks are not a boat')

// Desired yaw convention: mineflayer forward = (-sin yaw, -cos yaw).
// Target due north (-z) => yaw 0; due south (+z) => |yaw| = pi; east (+x) => -pi/2.
assert.ok(Math.abs(boatDesiredYaw({ x: 0, z: 0 }, { x: 0, z: -10 })) < 1e-9, 'north yaw 0')
assert.ok(Math.abs(Math.abs(boatDesiredYaw({ x: 0, z: 0 }, { x: 0, z: 10 })) - Math.PI) < 1e-9, 'south yaw pi')
assert.ok(Math.abs(boatDesiredYaw({ x: 0, z: 0 }, { x: 10, z: 0 }) + Math.PI / 2) < 1e-9, 'east yaw -pi/2')

const straight = boatSteerDecision({ yaw: 0, desiredYaw: 0.05, dist: 20 })
assert.strictEqual(straight.action, 'straight'); assert.strictEqual(straight.forward, 1); assert.strictEqual(straight.left, 0)
const turn = boatSteerDecision({ yaw: 0, desiredYaw: 0.8, dist: 20 })
assert.strictEqual(turn.action, 'turn'); assert.notStrictEqual(turn.left, 0)
const flipped = boatSteerDecision({ yaw: 0, desiredYaw: 0.8, dist: 20, sign: -1 })
assert.strictEqual(flipped.left, -turn.left, 'sign flip reverses paddle side')
const arrive = boatSteerDecision({ yaw: 0, desiredYaw: 0, dist: 2 })
assert.strictEqual(arrive.action, 'arrive'); assert.strictEqual(arrive.forward, 0)
const obstacle = boatSteerDecision({ yaw: 0, desiredYaw: 0.5, dist: 20, obstacleAhead: true })
assert.strictEqual(obstacle.action, 'back-turn'); assert.strictEqual(obstacle.forward, -1)
const behind = boatSteerDecision({ yaw: 0, desiredYaw: 3.0, dist: 20 })
assert.strictEqual(behind.forward, -1, 'target behind: reverse-turn instead of wide arc')

// KB + harness wiring
const kb = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/knowledge.json'), 'utf8'))
const water = kb.humanTechniques.categories.waterEscapeShipwreck.rules.join('\n')
assert.ok(water.includes('BOAT_SKILL_V1'), 'KB boat mechanics present')
assert.strictEqual(kb.humanTechniques.reflexIndex.boat, 'waterEscapeShipwreck', 'KB boat reflex index')
const harness = fs.readFileSync(path.join(__dirname, '../src/harness/harness.js'), 'utf8')
assert.ok(harness.includes("'Boat information'"), 'harness brief category for boat facts')

console.log('test-boat-skill PASS')
