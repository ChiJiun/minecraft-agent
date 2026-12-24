// COVER_FIRST_V1 (death #105): digIn with blocks in hand vs ranged hostile
// must break line-of-sight (barrier + seal) before hunting a soft-dirt
// pillar in the open; trident drowned counts as ranged everywhere.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(botSrc.includes('COVER_FIRST_V1'), 'COVER_FIRST_V1 present')
const seg = botSrc.slice(botSrc.indexOf('function digInCoverFirstDecision'), botSrc.indexOf('function nightTaskAllowed'))
const { digInCoverFirstDecision } = new Function(seg + ';return {digInCoverFirstDecision}')()
// Death #105 replay: hp14, drowned 7 blocks, 28 blocks in hand.
assert.strictEqual(digInCoverFirstDecision({ hostileName: 'drowned', hostileDist: 7, hp: 14, blocks: 28 }).action, 'coverFirst', 'death105 cover first')
// Already taking trident hits at 4.2 blocks, hp9.
assert.strictEqual(digInCoverFirstDecision({ hostileName: 'drowned', hostileDist: 4.2, hp: 9, blocks: 26, recentDamageMs: 2000 }).action, 'coverFirst', 'under fire cover first')
// Distant melee mob, full hp: digging first is cheaper.
assert.strictEqual(digInCoverFirstDecision({ hostileName: 'zombie', hostileDist: 14, hp: 20, blocks: 28 }).action, 'digFirst', 'distant zombie dig first')
// No blocks: cover is infeasible however close the skeleton is.
assert.strictEqual(digInCoverFirstDecision({ hostileName: 'skeleton', hostileDist: 5, hp: 10, blocks: 0 }).action, 'digFirst', 'no blocks dig first')
// Score is continuous in distance: closer ranged mob scores strictly higher.
const near = digInCoverFirstDecision({ hostileName: 'drowned', hostileDist: 4, hp: 14, blocks: 28 }).coverScore
const far = digInCoverFirstDecision({ hostileName: 'drowned', hostileDist: 10, hp: 14, blocks: 28 }).coverScore
assert.ok(near > far, 'cover score decreases with distance')
// digInNow must try cover before the first emergencyHole attempt.
const digIn = botSrc.slice(botSrc.indexOf('async function digInNow'), botSrc.indexOf('async function emergencyHole'))
assert.ok(digIn.indexOf('[dig-in cover first]') > -1 && digIn.indexOf('[dig-in cover first]') < digIn.indexOf('Manually move to soft dirt column'), 'cover attempted before soft-pillar hunt')
// Trident drowned treated as ranged in combat paths.
assert.ok(botSrc.includes("const ranged = ['skeleton', 'stray', 'pillager', 'witch', 'drowned'].includes(i.hostileName)"), 'combatDecision ranged includes drowned and witch (DEATH244)')
assert.ok(botSrc.includes("drowned:{hp:20,dmg:5,interval:2.0}"), 'drowned trident damage modelled')
console.log('test-cover-first PASS')
