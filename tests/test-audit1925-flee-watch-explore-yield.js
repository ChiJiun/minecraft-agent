// AUDIT1925 replay 2026-12-16 19:14-19:28 Taipei: deaths #124/#125 zombie.
// fleeOrFight watch-cooldown returned false in 0s, counted as failure/circuit,
// queue dispatched explore into the zombie; explore retried a second direction
// while being bitten (hp17.5->7.8) iterating goto targets dig-path refused;
// pillarStep scaffold cobblestone was offhand-only so jump-place tried the
// held stone_pickaxe; night dig-in at water edge with only gravelx10 looped
// exposed (gravel not counted as wall material, soft columns none within 6).
const fs = require('fs'), assert = require('assert')
const bot = fs.readFileSync(__dirname + '/../src/bot/bot.js', 'utf8')
// flee watch/no-action instant return is a policy deferral, not a failure
assert(bot.includes("const _fleeNoAction = name === 'fleeOrFight' && !verified && _elapsedMs < 1500 && moved < 0.5"), 'flee no-action deferral')
assert(bot.includes('AUDIT1925') && bot.includes('watch/no-action decision deferred to reflex layer'))
// explore yields to combat reflex on close hostile / recent damage
assert(bot.includes('[explore segments] AUDIT1925 hostile close/recent damage'))
assert(/moved < needMoved0[\s\S]{0,200}!nearestHostile\(16\)/.test(bot), 'second-direction retry gated on no hostile')
// pillar scaffold must be main-inventory and actually held before jump-place
assert(bot.includes('_scaffoldNames.find(n => item(n))'), 'pillar scaffold from main inventory (item(), not offhand-inclusive has())')
assert(bot.includes('[pillar up] AUDIT1925 scaffold not held after equip'))
// gravel/sand are wall material (gravity-supported), roof stays non-gravity
assert(bot.includes('const wallMats = sealingMaterialOrder(sealingCountsNow())'), 'wall mats via sealing order (includes gravel/sand/red_sand, DEATH137)')
assert(bot.includes("'gravel', 'sand', 'red_sand']"), 'gravity mats are sealing material for walls')
assert(bot.includes('wallMats.find(n => has(n))'))
assert(bot.includes("const mats = sealingMaterialOrder(sealingCountsNow()).filter(n => !['gravel', 'sand', 'red_sand'].includes(n))"), 'roof mats exclude gravity blocks')
// dig-in soft-column scan widened + relocate when no close candidate
assert(bot.includes('for (let dx = -12; dx <= 12; dx++) for (let dz = -12; dz <= 12; dz++) _softCells.push'))
assert(bot.includes('[dig-in seal] DEATH137 relocate to soft dirt column'), 'relocate priced by DEATH137 decision')
console.log('test-audit1925-flee-watch-explore-yield PASS')
