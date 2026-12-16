// BASIC_RULES_V1: dedicated basic game-rules category + retrieval + checks
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const root = path.join(__dirname, '..')
const src = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8')
const a = src.indexOf('// KB_RETRIEVAL_V1'); const b = src.indexOf('// AWARENESS_V1')
assert(a > 0 && b > a, 'KB markers')
let KNOWLEDGE = JSON.parse(fs.readFileSync(path.join(root, 'data/knowledge.json'), 'utf8'))
let memory = {}; const logs = []; const log = (...x) => logs.push(x.join(' '))
let bot = { entity: { position: { y: 64, distanceTo: () => 99 } }, health: 6, food: 3, oxygenLevel: 10, isRaining: false, entities: {} }
const countAny = () => 0; const count = () => 0; const COOKED_FOODS = []
const physicallyInWater = () => true; const isNight = () => true
const nightRisk = () => ({ secondsToSpawn: 0 }); const inv = () => []; const has = () => false
const HOSTILES = ['zombie', 'creeper', 'skeleton']
eval(src.slice(a, b)) // eslint-disable-line

const ht = KNOWLEDGE.humanTechniques
const basic = ht.categories.basicGameRules
assert(basic && basic.rules.length >= 36, 'basicGameRules category with >=36 rules')
const joined = basic.rules.join('\n').toLowerCase()
for (const kw of ['saturation', 'oxygen', 'bubble', 'light level 0', 'tool-tier', 'durability', 'armor', 'shield', 'despawn after 5 minutes', 'bone meal', 'totem', 'fall', 'suffocation', 'lava', 'bed', 'enchanting', 'portal']) {
  assert(joined.includes(kw), 'basic rules cover ' + kw)
}
assert.strictEqual(ht.reflexIndex.basics, 'basicGameRules')
assert.strictEqual(ht.reflexIndex.oxygen, 'basicGameRules')
const total = Object.values(ht.categories).reduce((n, c) => n + c.rules.length, 0)
assert(total >= 640, 'total rules grew, got ' + total)

// Retrieval: basics tag always present, basic rules cited but specific lead
const tags = kbSituationTags({ skill: 'escapeWater', inWater: true, oxygen: 10, hp: 6, food: 3, saturation: 0, cooked: 0, isNight: true, hostiles: ['zombie'], hasPickaxe: false, hasBed: false })
for (const t of ['basics', 'oxygen', 'light', 'vitals', 'toolTier']) assert(tags.includes(t), 'tag ' + t)
const cited = kbRetrieve(tags, 'escapeWater')
assert(cited.some(c => c.category === 'basicGameRules'), 'basic rules retrieved: ' + cited.map(c => c.category).join(','))
assert(cited.length <= 8)

// Executable basic checks fire from live-state ctx and map to queue tasks
const checks = kbExecutableChecks({ hp: 6, food: 3, saturation: 0, cooked: 0, inWater: true, oxygen: 8, dark: true, isNight: true, lightLevel: 0, minToolDurability: 5, armorPieces: 1, armorCarried: 3, deathDropAgeSec: 120, emptyInventory: true, seeds: 4, boneMeal: 2, hasTotem: true })
for (const id of ['basic-oxygen-bubbles', 'basic-light-zero-spawn', 'basic-sprint-hunger', 'basic-tool-durability', 'basic-armor-equip', 'basic-death-drops-timer', 'basic-crop-bonemeal', 'basic-totem-offhand']) {
  assert(checks.some(c => c.id === id), 'check ' + id + ' in ' + checks.map(c => c.id).join(','))
}
const bias = dbDecisionBiasDecision([{ id: 'staircaseMine' }, { id: 'placeTorch' }, { id: 'eat' }], checks, {}, null)
assert(bias.scored.find(x => x.t.id === 'placeTorch').bias > 0, 'light check biases placeTorch')
assert(bias.scored.find(x => x.t.id === 'eat').bias > 0, 'sprint-hunger check biases eat')

// Calm state: basic checks stay quiet (information, not gates)
const calm = kbExecutableChecks({ hp: 20, food: 20, saturation: 10, cooked: 8, inWater: false, oxygen: 20, dark: false, isNight: false, lightLevel: 15, minToolDurability: 200, armorPieces: 4, armorCarried: 4 })
assert(!calm.some(c => c.id.startsWith('basic-')), 'no basic checks in calm state: ' + calm.map(c => c.id).join(','))

console.log('test-basic-rules PASS basic=' + basic.rules.length + ' total=' + total + ' cited=' + cited.map(c => c.category).join(','))
