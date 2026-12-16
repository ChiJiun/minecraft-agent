// STAIR_HEADROOM_V1: staircase digging kept hitting head. stairUp dug only
// front +2/+1, landing left 2-high clearance, next jump head-clipped own
// ceiling every other step (245 failed jumps / 6h live). Fix clears own
// ceiling (+2) and pre-digs front +3 for a 3-high staircase chain.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('STAIR_HEADROOM_V1'))
const a = src.indexOf('function stairHeadroomCells')
const b = src.indexOf('async function runSkillInner', a)
assert(a > 0 && b > a)
eval(src.slice(a, b))

const solid = (name, aboveName = 'stone') => ({ name, solid: true, aboveName })
const air = { name: 'air', solid: false, aboveName: 'air' }

// normal underground step: both cells cleared for 3-high chain
assert.deepStrictEqual(stairHeadroomCells({ ownCeil: solid('stone'), frontTop: solid('dirt') }), ['ownCeil', 'frontTop'])
// already 3-high (previous step pre-dug front +3): nothing to dig
assert.deepStrictEqual(stairHeadroomCells({ ownCeil: air, frontTop: air }), [])
// only landing headroom missing
assert.deepStrictEqual(stairHeadroomCells({ ownCeil: air, frontTop: solid('stone') }), ['frontTop'])
// fluid above a cell: digging it would flood in, skip that cell only
assert.deepStrictEqual(stairHeadroomCells({ ownCeil: solid('stone', 'water'), frontTop: solid('stone', 'lava') }), [])
assert.deepStrictEqual(stairHeadroomCells({ ownCeil: solid('stone', 'water'), frontTop: solid('stone') }), ['frontTop'])
// protected blocks never dug for headroom
for (const name of ['chest', 'trapped_chest', 'ender_chest', 'crafting_table', 'furnace', 'blast_furnace', 'smoker', 'bedrock', 'white_bed', 'water', 'lava']) {
  assert.deepStrictEqual(stairHeadroomCells({ ownCeil: solid(name), frontTop: solid(name) }), [], name)
}
// falling blocks above are fine: digBlock re-digs the refilled cell
assert.deepStrictEqual(stairHeadroomCells({ ownCeil: solid('gravel', 'gravel'), frontTop: solid('sand', 'sand') }), ['ownCeil', 'frontTop'])
// missing input is safe
assert.deepStrictEqual(stairHeadroomCells({}), [])
assert.deepStrictEqual(stairHeadroomCells(null), [])

// wiring: stairUp clears own ceiling + front +3 before front +2/+1 jump,
// water stair escape pre-digs front +3, overhead dig has bottom-face fallback
const stairUp = src.slice(src.indexOf('async function stairUp'), src.indexOf('async function pillarDigDown'))
assert(stairUp.includes("stairHeadroomCells({ ownCeil:"))
assert(stairUp.includes("digOverheadCell(p.offset(0, 2, 0))"))
assert(stairUp.includes('p.offset(dx,3,dz)'))
assert(stairUp.indexOf('digPos(p.offset(dx,3,dz)') < stairUp.indexOf('digPos(p.offset(dx,2,dz)'), 'front +3 dug before +2')
const water = src.slice(src.indexOf('async function digStairUpEscape'), src.indexOf('async function pillarUpSelf'))
assert(water.includes('STAIR_HEADROOM_V1') && water.includes('q.offset(dx, 3, dz)'))
assert(src.includes('async function digOverheadCell') && src.includes('direct bottom-face dig'))

console.log('test-stair-headroom PASS')
