// NIGHT_EMPTY_CONTINUE_V1: 空背包/無物資夜間不封洞耗夜,續採集;有物資才保命
const fs = require('fs')
const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')
const m = src.match(/function deathCostDecision[\s\S]*?\n}\nfunction deathCost/)
if (!m) { console.error('FAIL deathCostDecision not found'); process.exit(1) }
const deathCostDecision = eval('(' + m[0].replace(/\nfunction deathCost$/, '') + ')')
let fail = 0
const check = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL'), name); if (!cond) fail++ }
check('empty inventory low', deathCostDecision([]).low === true)
check('dirt only low', deathCostDecision([{ name: 'dirt', count: 20 }]).low === true)
check('wooden pickaxe + dirt low', deathCostDecision([{ name: 'wooden_pickaxe', count: 1 }, { name: 'dirt', count: 5 }]).low === true)
check('stone pickaxe not low', deathCostDecision([{ name: 'stone_pickaxe', count: 1 }]).low === false)
check('cooked food not low', deathCostDecision([{ name: 'cooked_beef', count: 2 }]).low === false)
check('iron gear not low', deathCostDecision([{ name: 'iron_pickaxe', count: 1 }, { name: 'shield', count: 1 }]).low === false)
check('logs progress not low', deathCostDecision([{ name: 'oak_log', count: 8 }]).low === false)
check('high xp not low', deathCostDecision([], 10).low === false)
check('wiring nightRisk mustShelter off', src.includes('emptyNightContinue') && src.includes('_r.mustShelter = false'))
check('wiring mainLoop skips night shelter', src.includes('空背包跳過夜間庇護'))
check('wiring shelterForNight escapes', src.includes('夜間空背包續採集推進'))
process.exit(fail ? 1 : 0)
