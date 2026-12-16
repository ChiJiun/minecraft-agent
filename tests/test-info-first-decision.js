// INFO_FIRST_DECISION_V1 (2026-12-16 user principle): user-mentioned
// strategies are reference examples/knowledge only, never the agent's fixed
// option menu or a dedicated branch. The brief feeds information (rules,
// mechanics, tool uses, state effects, costs/risks/opportunities, principles
// as values) and the planner/agent composes its own sequence.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function decisionInfoLine'), src.indexOf('function decisionInfoBriefLine'))
const { decisionInfoLine } = new Function(seg + ';return {decisionInfoLine}')()

const line = decisionInfoLine({ hp: 8, hunger: 0, saturation: 0, oxygen: 20, carryCooked: 0, chestCooked: 7, night: true, enclosed: true, inWater: false, hostileDist: null })
assert.ok(line.includes('not a menu'), 'brief states information, not a menu')
assert.ok(line.includes('reference knowledge'), 'examples are reference knowledge')
assert.ok(line.includes('compose any sequence'), 'agent composes its own sequence')
assert.ok(line.includes('including ones nobody suggested'), 'novel compositions allowed')
assert.ok(line.includes('not orders'), 'local scores are information, not orders')
assert.ok(line.includes('hunger 0/20') && line.includes('cooked in known chests 7'), 'facts are present: ' + line)
assert.ok(!/you must|always store|always craft|always return/i.test(line), 'no prescriptive strategy rule')
// wired into the planner brief, and KB advice is facts not a prescribed option
assert.ok(src.includes('decisionInfoBriefLine()'), 'brief wiring present')
assert.ok(src.includes('not a prescribed option'), 'water KB advice reframed as information')
console.log('test-info-first-decision PASS')
