// FAST_FIND_V1: findBlocksFast must return exactly what mineflayer's
// findBlocks returns (same octahedron order, palette pre-check, layer stop
// rule, distance sort, count cut), only faster. Runs on the headless
// fake world in tests/harness (no Minecraft server).
'use strict'
const assert = require('assert')
const { createFakeBot, registry, Vec3 } = require('./harness/fake-bot')
const findBlocksOrig = require('./harness/find-blocks')
const { findBlocksFast, installFastFindBlocks } = require('../src/bot/runtime/fast-find-blocks')
const id = n => registry.blocksByName[n].id
;(async () => {
  const bot = await createFakeBot({ pos: new Vec3(-2.5, 63, 0.5) })
  const cases = [
    { matching: [id('iron_ore'), id('deepslate_iron_ore')], maxDistance: 64, count: 32 },
    { matching: id('oak_log'), maxDistance: 48, count: 128 },
    { matching: id('water'), maxDistance: 32, count: 3 },
    { matching: id('lava'), maxDistance: 32, count: 3 },
    { matching: id('stone'), maxDistance: 16, count: 5 },
    { matching: [id('grass_block'), id('dirt')], maxDistance: 24, count: 50, point: new Vec3(10, 64, 5) },
    { matching: id('dirt'), maxDistance: 8, count: 1, point: new Vec3(-6, 50, 0) }
  ]
  let tOrig = 0, tFast = 0
  for (const c of cases) {
    let t = process.hrtime.bigint(); const a = findBlocksOrig(bot, c); tOrig += Number(process.hrtime.bigint() - t) / 1e6
    t = process.hrtime.bigint(); const b = findBlocksFast(bot, c); tFast += Number(process.hrtime.bigint() - t) / 1e6
    const p = (c.point || bot.entity.position).floored()
    assert.deepStrictEqual(b.map(v => v.distanceTo(p)), a.map(v => v.distanceTo(p)), 'distances differ for ' + JSON.stringify(c.matching))
    assert.strictEqual(b.length, a.length)
    const sa = new Set(a.map(String))
    // ties may order differently; every fast result at a non-boundary distance must be in the original set
    const lastD = a.length ? a[a.length - 1].distanceTo(p) : 0
    for (const v of b) if (v.distanceTo(p) < lastD) assert.ok(sa.has(String(v)), 'unexpected block ' + v)
  }
  // wrapper: numeric -> fast path, function matcher -> original
  let calls = 0
  bot.findBlocks = (o) => { calls++; return findBlocksOrig(bot, o) }
  assert.strictEqual(installFastFindBlocks(bot), true)
  assert.strictEqual(installFastFindBlocks(bot), false, 'idempotent')
  bot.findBlocks({ matching: id('water'), maxDistance: 8, count: 1 })
  assert.strictEqual(calls, 0, 'numeric matcher must use fast path')
  bot.findBlocks({ matching: b => b.name === 'water', maxDistance: 4, count: 1 })
  assert.strictEqual(calls, 1, 'function matcher must fall back')
  assert.ok(tFast < tOrig, `fast ${tFast.toFixed(1)}ms should beat original ${tOrig.toFixed(1)}ms`)
  console.log(`FAST_FIND_V1 PASS cases=${cases.length} original=${tOrig.toFixed(1)}ms fast=${tFast.toFixed(1)}ms`)
})().catch(e => { console.error('FAST_FIND_V1 FAIL', e); process.exit(1) })
