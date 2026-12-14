// Event-loop stress on the headless fake world: the water-edge workload
// that froze the bot (state snapshot block scans, escapeWater shore search,
// A* toward an unreachable target under catch-up physics ticks) runs
// concurrently while a 5 ms probe timer measures how long the loop stalls.
//
//   node tests/harness/bench-hotspots.js            # before vs after table
//   node --cpu-prof --cpu-prof-dir=prof tests/harness/bench-hotspots.js after
//
// "before" uses the code as of 5bb99a8 (git show) with stock findBlocks and
// no A* window budget; "after" uses the current tree.
'use strict'
const { execSync } = require('child_process')
const path = require('path')
const { monitorEventLoopDelay, performance } = require('perf_hooks')
const { createFakeBot, registry, Vec3 } = require('./fake-bot')
const findBlocksOrig = require('./find-blocks')
const { extractFunction } = require('./extract')
const { installFastFindBlocks } = require('../../src/bot/runtime/fast-find-blocks')
const { createYielder } = require('../../src/bot/runtime/yield')
const { installAStarBudget, astarStats } = require('../../src/bot/runtime/pathfinder-budget')
const ROOT = path.join(__dirname, '../..')
const WATER_BLOCKS = ['water', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column'] // same as src/bot/bot.js
const SNAP_TYPES = ['oak_log', 'birch_log', 'iron_ore', 'deepslate_iron_ore', 'coal_ore', 'deepslate_coal_ore', 'crafting_table', 'furnace', 'chest', 'water', 'lava']

function loadFn (src, name, scope) {
  const re = new RegExp('^(async )?function ' + name + ' \\(', 'm'); const m = re.exec(src)
  let i = src.indexOf('{', m.index), d = 0, end
  for (let j = i; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) { end = j + 1; break } }
  const keys = Object.keys(scope)
  return new Function(...keys, src.slice(m.index, end) + '\nreturn ' + name)(...keys.map(k => scope[k]))
}

async function runScenario (mode = 'after', durationMs = 3000) {
  const before = mode === 'before'
  const bot = await createFakeBot({ pos: new Vec3(-2.5, 62, 0.5) })
  bot.findBlocks = (o) => findBlocksOrig(bot, o)
  if (!before) installFastFindBlocks(bot)
  const src = before ? execSync('git show 5bb99a8:src/bot/bot.js', { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }) : require('fs').readFileSync(path.join(ROOT, 'src/bot/bot.js'), 'utf8')
  const findLandCandidates = loadFn(src, 'findLandCandidates', { bot, WATER_BLOCKS, createYielder })
  const AStar = require('mineflayer-pathfinder/lib/astar')
  if (!before) installAStarBudget(AStar, { budgetMs: 12 })
  const { Movements, goals } = require('mineflayer-pathfinder')
  require('mineflayer-pathfinder').pathfinder(bot)
  const movements = new Movements(bot)

  const hist = monitorEventLoopDelay({ resolution: 5 }); hist.enable()
  let maxGap = 0; let last = performance.now()
  const probe = setInterval(() => { const t = performance.now(); maxGap = Math.max(maxGap, t - last - 5); last = t }, 5)
  const ops = { snapshots: 0, snapshotMaxMs: 0, landScans: 0, landMaxSyncMs: 0, physicsTicks: 0, astarCalls: 0 }
  const stopAt = performance.now() + durationMs
  // a) state snapshot scan (production: every 5s; here every 250ms)
  const snap = setInterval(() => {
    const t = performance.now()
    for (const n of SNAP_TYPES) bot.findBlocks({ matching: registry.blocksByName[n].id, maxDistance: 32, count: 3 })
    ops.snapshots++; ops.snapshotMaxMs = Math.max(ops.snapshotMaxMs, performance.now() - t)
  }, 250)
  // b) escapeWater rounds searching for shore
  const land = (async () => { while (performance.now() < stopAt) { const t = performance.now(); const r = findLandCandidates(32); if (r && r.then) await r; else ops.landMaxSyncMs = Math.max(ops.landMaxSyncMs, performance.now() - t); ops.landScans++; await new Promise(r => setTimeout(r, 20)) } })()
  // c) mineflayer-style physics loop (50ms, up to 4 catch-up ticks) driving A* to an unreachable pillar top
  let ctx = null; let lastFrame = performance.now(); let acc = 0
  const goal = new goals.GoalBlock(-6, 67, 0)
  const phys = setInterval(() => {
    const now = performance.now(); acc += now - lastFrame; lastFrame = now; let n = 0
    while (acc >= 50) {
      acc -= 50; ops.physicsTicks++
      if (!ctx) ctx = new AStar(new (require('mineflayer-pathfinder/lib/move'))(-3, 62, 0, 0, 0), movements, goal, 2000, 20, 96)
      const r = ctx.compute(); ops.astarCalls++
      if (r.status !== 'partial') ctx = null
      if (++n >= 4) { acc = 0; break }
    }
  }, 50)
  await new Promise(r => setTimeout(r, durationMs)); await land
  clearInterval(probe); clearInterval(snap); clearInterval(phys); hist.disable()
  return { mode, lagP50: +(hist.percentile(50) / 1e6).toFixed(1), lagP99: +(hist.percentile(99) / 1e6).toFixed(1), lagMax: +(hist.max / 1e6).toFixed(1), probeMaxGap: +maxGap.toFixed(1),
    snapshotMaxMs: +ops.snapshotMaxMs.toFixed(1), landScans: ops.landScans, landMaxSyncMs: +ops.landMaxSyncMs.toFixed(1), physicsTicks: ops.physicsTicks, expectedTicks: Math.floor(durationMs / 50), astarWindowMaxMs: before ? null : +astarStats.windowMaxMs.toFixed(1) }
}
module.exports = { runScenario }
if (require.main === module) {
  (async () => {
    const which = process.argv[2]
    const modes = which ? [which] : ['before', 'after']
    const out = []
    for (const m of modes) { const { execFileSync } = require('child_process'); out.push(JSON.parse(execFileSync(process.execPath, [...process.execArgv, '-e', `require(${JSON.stringify(__filename)}).runScenario(${JSON.stringify(m)}).then(r=>{process.stdout.write(JSON.stringify(r));process.exit(0)})`], { encoding: 'utf8', cwd: ROOT }))) }
    console.table(out)
  })()
}
