// KB_RETRIEVAL_V1: situation tags -> technique retrieval -> citation log/count/brief
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const root = path.join(__dirname, '..')
const src = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8')
const a = src.indexOf('// KB_RETRIEVAL_V1'); const b = src.indexOf('// AWARENESS_V1')
assert(a > 0 && b > a, 'KB markers in bot.js')
let KNOWLEDGE = JSON.parse(fs.readFileSync(path.join(root, 'data/knowledge.json'), 'utf8'))
let memory = {}; const logs = []; const log = (...x) => logs.push(x.join(' '))
let bot = { entity: { position: { y: 64, distanceTo: () => 99 } }, health: 6, food: 3, oxygenLevel: 10, isRaining: false, entities: { e1: { name: 'zombie', position: { distanceTo: () => 10 } } } }
const countAny = () => 0; const count = () => 0; const COOKED_FOODS = []; const physicallyInWater = () => true; const isNight = () => true
const nightRisk = () => ({ secondsToSpawn: 0 }); const inv = () => []; const has = () => false; const HOSTILES = ['zombie', 'creeper', 'skeleton']
eval(src.slice(a, b)) // eslint-disable-line
eval(require('./harness/extract').extractDecl('isHostileEntity')) // kbLiveCtx calls it; a missing helper is swallowed by citeKnowledge's catch
const tags = kbSituationTags({ skill: 'escapeWater', inWater: true, oxygen: 10, hp: 6, food: 3, cooked: 0, isNight: true, hostiles: ['zombie'], hasPickaxe: false, hasBed: false })
for (const t of ['water', 'drown', 'critical', 'food', 'night', 'combat', 'zombie', 'notools', 'wool']) assert(tags.includes(t), t)
const cited = kbRetrieve(tags, 'escapeWater')
assert(cited.length > 0 && cited.length <= 8)
assert.strictEqual(new Set(cited.map(c => c.rule)).size, cited.length, 'deduped')
const per = {}; for (const c of cited) { per[c.category] = (per[c.category] || 0) + 1; assert(per[c.category] <= 2, 'per-category cap') }
const food = kbRetrieve(kbSituationTags({ skill: 'collectFood', cooked: 0, food: 10, hp: 20 }), 'collectFood')
assert(food.length > 0)
citeKnowledge('escapeWater')
assert(logs.some(l => l.includes('[knowledge]')), 'citation log')
assert.strictEqual(memory.knowledgeUse.total, 1)
assert(knowledgeBriefLine().includes('Relevant guide rules'))
citeKnowledge('escapeWater')
assert.strictEqual(memory.knowledgeUse.total, 1, 'same-situation throttle')
console.log('test-kb-retrieval PASS cited=' + cited.map(c => c.category).join(','))
