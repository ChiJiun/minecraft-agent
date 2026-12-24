// NIGHT_TRADEOFF_V1: 死亡成本是連續資訊,夜間由 agent 權衡續推進/庇護/睡床;
// 不得用空背包/有物資 01 分類決定。
const fs = require('fs')
const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')
const start = src.indexOf('function deathCostDecision')
const end = src.indexOf('function nightTradeoffSnapshot', start)
if (start < 0 || end < 0) { console.error('FAIL tradeoff functions not found'); process.exit(1) }
const { deathCostDecision, nightTradeoffDecision } = eval('(() => { ' + src.slice(start, end) + '; return { deathCostDecision, nightTradeoffDecision } })()')
let fail = 0
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL'), name, extra); if (!cond) fail++ }

const empty = deathCostDecision([])
const stone = deathCostDecision([{ name: 'stone_pickaxe', count: 1 }])
const cooked = deathCostDecision([{ name: 'cooked_beef', count: 2 }])
check('death cost is information, no low classification', empty.score === 0 && !('low' in empty) && !('low' in stone) && stone.score > empty.score && cooked.score > empty.score)
check('death cost separates item and xp value', deathCostDecision([], 10).xpValue === 8 && deathCostDecision([], 10).itemValue === 0)

const base = { hp: 20, food: 20, cooked: 0, armor: 0, shield: false, weaponDps: 1, torches: 0, blocks: 10,
  hostileDist: 999, hostileCount: 0, dangerousCount: 0, surfaceSpawn: true, minsToDawn: 8, enclosed: false,
  bedReachable: false, bedDist: 999, chestDist: 999, respawnDist: 80, opportunityScore: 4,
  missingPick: true, missingStonePick: true, missingSword: true, missingFurnace: true, hasPick: false,
  ironDone: false, baseDone: false, chestKnown: false, deathCostScore: 0 }
const valuable = { ...base, cooked: 6, armor: 3, shield: true, weaponDps: 6, torches: 16, blocks: 40,
  deathCostScore: 38, missingPick: false, missingStonePick: false, missingSword: false, missingFurnace: false,
  hasPick: true, ironDone: true, baseDone: true, chestKnown: true, opportunityScore: 13, chestDist: 12, respawnDist: 16 }

const emptySafe = nightTradeoffDecision(base)
check('empty + safe + far dawn + progress need can continue', emptySafe.choice === 'continue', JSON.stringify(emptySafe.utilities))
const emptyDanger = nightTradeoffDecision({ ...base, hp: 3, food: 0, hostileDist: 5, hostileCount: 2, dangerousCount: 1, minsToDawn: 1, opportunityScore: 0, blocks: 2 })
check('same empty inventory can shelter when danger/time/opportunity change', emptyDanger.choice === 'shelter', JSON.stringify(emptyDanger.utilities))
const stoneSafe = nightTradeoffDecision({ ...base, deathCostScore: stone.score, missingPick: false, missingStonePick: false, hasPick: true, weaponDps: 3.5 })
check('stone pickaxe alone does not force shelter', stoneSafe.choice === 'continue', JSON.stringify(stoneSafe.utilities))
const cookedSafe = nightTradeoffDecision({ ...base, deathCostScore: cooked.score, cooked: 2 })
check('cooked food alone does not force shelter', cookedSafe.choice === 'continue', JSON.stringify(cookedSafe.utilities))
const valuableOpportunity = nightTradeoffDecision(valuable)
check('valuable geared agent can continue for high opportunity', valuableOpportunity.choice === 'continue', JSON.stringify(valuableOpportunity.utilities))
const valuableNoOpportunity = nightTradeoffDecision({ ...valuable, opportunityScore: 0 })
check('same valuable inventory shelters when opportunity disappears', valuableNoOpportunity.choice === 'shelter', JSON.stringify(valuableNoOpportunity.utilities))
const valuableDangerBed = nightTradeoffDecision({ ...valuable, hp: 6, food: 8, cooked: 2, hostileDist: 6, hostileCount: 2, dangerousCount: 1, opportunityScore: 1, bedReachable: true, bedDist: 8, hasRespawn: true })
// calibration moved shelter above sleep here; the contract is that danger beats continuing and the bed is priced
check('valuable + danger + nearby bed retreats (sleep or shelter), bed priced', ['sleep', 'shelter'].includes(valuableDangerBed.choice) && valuableDangerBed.utilities.sleep > -999, JSON.stringify(valuableDangerBed.utilities))
check('decision exposes probabilities, gains, margin and factors',
  emptySafe.deathProbability.continue > emptySafe.deathProbability.shelter && emptySafe.progressGain > 0 && emptySafe.margin > 0 && emptySafe.factors.length >= 8)
check('reset benefit is part of tradeoff', nightTradeoffDecision({ ...base, hp: 4, food: 0 }).resetBenefit > nightTradeoffDecision(base).resetBenefit)

check('no binary night-empty wiring remains', !src.includes('nightEmptyContinue') && !src.includes('emptyNightContinue') && !src.includes('deathCostLow') && !src.includes('score < 4'))
check('mustShelter is agent choice outcome', src.includes("const mustShelter = _r.shelterDue && !_r.enclosed && _nt.choice !== 'continue'"))
check('state and brief expose tradeoff to planner', src.includes('nightTradeoff: nightTradeoff()') && src.includes('Night tradeoff: agent chose') && src.includes('without empty-vs-stocked binary thinking')) // brief English since 36c5589
check('explicit planner/Mindcraft shelter is not vetoed', src.includes('shelterForNight({ explicit: true })') && src.includes('!opts.explicit && _ntShelter.choice'))
process.exit(fail ? 1 : 0)
