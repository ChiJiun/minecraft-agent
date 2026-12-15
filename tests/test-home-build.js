// HOME_BUILD_V1 pure decision tests: extract homeBuildDecision from bot.js
const fs = require('fs')
const src = fs.readFileSync(process.env.BOT_JS || require('path').join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')
const start = src.indexOf('function homeBuildDecision')
const end = src.indexOf('function homeBuildInfo')
if (start < 0 || end < 0) { console.error('FAIL homeBuildDecision not found'); process.exit(1) }
eval(src.slice(start, end))
let pass = 0, fail = 0
const eq = (name, got, want) => { if (got === want) { pass++; console.log('PASS', name, got) } else { fail++; console.log('FAIL', name, 'got', got, 'want', want) } }
const base = { done: false, stage: 'roof', walls: false, roof: false, door: false, table: true, furnace: true, chest: true, bed: false, torch: true, farm: true, wallsSolid: 42, roofSolid: 19, siteDist: 20, materials: 30, hp: 18, food: 16, cooked: 2, isNight: false, secondsToSpawn: 420, inWater: false, hostileDist: 99, farmNear: true, chestNear: true }
// 白天近選址有建材缺WallRoofdoorBed -> 蓋家
eq('day-near-build', homeBuildDecision(base).action, 'build_home')
// 同Backpack夜間Low HPenemy near -> 不蓋家(延後或Food)
const night = homeBuildDecision({ ...base, isNight: true, hp: 6, food: 4, cooked: 0, hostileDist: 6, secondsToSpawn: 0 })
eq('night-risk-not-build', night.action !== 'build_home', true)
// 遠DistanceDusk -> 不Return選址施工
const far = homeBuildDecision({ ...base, siteDist: 120, secondsToSpawn: 90, cooked: 0, food: 8 })
eq('far-dusk-not-build', far.action !== 'build_home', true)
// none建材近選址 -> 備料或蓋家(不延後)
const nomat = homeBuildDecision({ ...base, materials: 0, siteDist: 8 })
eq('no-mat-gather-or-build', ['gather_materials', 'build_home'].includes(nomat.action), true)
// complete -> done
eq('done', homeBuildDecision({ ...base, done: true }).action, 'done')
// 缺件清單含WallRoofdoorBed
const m = homeBuildDecision(base).missing.join(',')
eq('missing-list', /Wall42\/46/.test(m) && /Roof19\/25/.test(m) && m.includes('door') && m.includes('Bed'), true)
// 同條件Cooked food0時Food score上升但近選址白天仍可權衡(分數連續非01)
const hungry = homeBuildDecision({ ...base, cooked: 0, food: 6 })
console.log('hungry candidates', hungry.candidates.map(c => c.action + ':' + c.score).join(' '))
eq('hungry-continuous', hungry.candidates.length === 4, true)
console.log(`home-build tests pass=${pass} fail=${fail}`)
process.exit(fail ? 1 : 0)
