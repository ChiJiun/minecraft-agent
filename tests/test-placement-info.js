// PLACEMENT_INFO_V1: door/block placement rules as information:
// support, footprint, clearance, orientation, collision, water, reach.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
const harness = fs.readFileSync(path.join(__dirname, '../src/harness/harness.js'), 'utf8')
const kb = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/knowledge.json'), 'utf8'))
assert.ok(src.includes('PLACEMENT_INFO_V1') && src.includes('placementInfo') && src.includes('placementFeasibility') && src.includes('placementBriefLine'), 'placement info wired')
assert.ok(src.includes('placementBriefLine()'), 'brief line called')
assert.ok(harness.includes("['Placement information'"), 'planner excerpt category')
const cat = kb.humanTechniques.categories.placementRules
assert.ok(cat && cat.rules.length >= 12, 'KB placementRules category')
assert.strictEqual(kb.humanTechniques.reflexIndex.placement, 'placementRules')
const joined = cat.rules.join(' ')
for (const term of ['door', 'torch', 'bed', 'crafting table', 'furnace', 'chest', 'ladder', 'sign', 'boat', 'air pocket', 'hinge', 'lid', 'gravity', '4.5', 'collision']) {
  assert.ok(joined.toLowerCase().includes(term), 'KB covers ' + term)
}
const seg = src.slice(src.indexOf('function placementInfo'), src.indexOf('function placementCellsAt'))
const { placementInfo, placementFeasibility } = new Function(seg + ';return {placementInfo, placementFeasibility}')()
// door: support + 2 clear cells, underwater air pocket, not climbable
assert.strictEqual(placementInfo('oak_door').kind, 'door')
assert.ok(placementInfo('oak_door').water.includes('air pocket'))
const doorNoFloor = placementFeasibility('oak_door', { targetReplaceable: true, aboveReplaceable: true, belowSolid: false, inWater: true })
assert.ok(!doorNoFloor.feasible && doorNoFloor.blockers.some(b => b.includes('support')), 'mid-water door refused: ' + doorNoFloor.blockers)
const doorOk = placementFeasibility('birch_door', { targetReplaceable: true, aboveReplaceable: true, belowSolid: true, inWater: true })
assert.ok(doorOk.feasible && doorOk.notes.some(n => n.includes('air pocket')), 'supported underwater door feasible')
// bed: second cell matters
const bedBlocked = placementFeasibility('white_bed', { targetReplaceable: true, headReplaceable: false, belowSolid: true, headBelowSolid: true })
assert.ok(!bedBlocked.feasible && bedBlocked.blockers.some(b => b.includes('head cell')), 'bed head cell checked')
// chest lid
const chestLid = placementFeasibility('chest', { targetReplaceable: true, lidAboveOpaque: true })
assert.ok(!chestLid.feasible && chestLid.blockers.some(b => b.includes('lid')), 'chest lid clearance')
assert.ok(placementFeasibility('barrel', { targetReplaceable: true, lidAboveOpaque: true }).feasible, 'barrel opens under ceiling')
// torch / ladder / sign support faces
assert.ok(!placementFeasibility('torch', { targetReplaceable: true, supportFace: 'ceiling' }).feasible, 'torch never ceiling')
assert.ok(!placementFeasibility('torch', { targetReplaceable: true, supportFace: 'floor', inWater: true }).feasible, 'torch not in water')
assert.ok(!placementFeasibility('ladder', { targetReplaceable: true, sideSupport: false }).feasible, 'ladder needs wall')
assert.ok(placementInfo('oak_sign').water.includes('breathable'), 'sign air pocket')
// boat entity clearance, reach, body intersection, gravity note
assert.ok(!placementFeasibility('oak_boat', { clearWater: false }).feasible, 'boat spawn clearance')
assert.ok(!placementFeasibility('dirt', { targetReplaceable: true, eyeDist: 9 }).feasible, 'reach limit')
assert.ok(!placementFeasibility('cobblestone', { targetReplaceable: true, playerIntersects: true }).feasible, 'body intersection refused')
assert.ok(placementFeasibility('gravel', { targetReplaceable: true, belowSolid: false }).notes.some(n => n.includes('fall')), 'gravity fall judged')
// workstation recovery facts
assert.ok(placementInfo('furnace').recover.includes('pickaxe'), 'furnace recovery tool')
assert.ok(placementInfo('crafting_table').recover.includes('portable'), 'table portable')
console.log('test-placement-info PASS', doorOk.score, doorNoFloor.score)
