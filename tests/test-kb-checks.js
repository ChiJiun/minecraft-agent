// KB_CHECKS_V1 + cleaned knowledge: ~30 executable checks, continuous scores
const fs=require('fs');const path=require('path');const assert=require('assert');const root=path.join(__dirname,'..')
const src=fs.readFileSync(path.join(root,'src/bot/bot.js'),'utf8')
const a=src.indexOf('// KB_RETRIEVAL_V1');const b=src.indexOf('// AWARENESS_V1');assert(a>0&&b>a)
let KNOWLEDGE=JSON.parse(fs.readFileSync(path.join(root,'data/knowledge.json'),'utf8'))
let memory={};const logs=[];const log=(...x)=>logs.push(x.join(' '))
let bot={entity:{position:{y:64,distanceTo:()=>99}},health:6,food:3,oxygenLevel:10,isRaining:false,entities:{}}
const countAny=()=>0;const count=()=>0;const COOKED_FOODS=[];const physicallyInWater=()=>true;const isNight=()=>true
const nightRisk=()=>({secondsToSpawn:0});const inv=()=>[];const has=()=>false;const HOSTILES=['zombie','creeper','skeleton']
eval(src.slice(a,b))
const cats=KNOWLEDGE.humanTechniques.categories
assert(Object.values(cats).every(c=>c&&Array.isArray(c.rules)),'normalized categories')
const rules=Object.values(cats).flatMap(c=>c.rules)
assert(!rules.some(r=>/tod\s*[=約]\s*\d|當前批次/.test(r)),'snapshot rules removed')
const checks=kbExecutableChecks({hp:6,food:3,cooked:0,rawFood:4,iron:3,coal:2,torches:0,wood:8,seeds:4,hostiles:['skeleton','creeper'],hasWeapon:true,inWater:true,oxygen:8,blocks:16,dark:true,isNight:true,secondsToSpawn:60,nearOre:true,surplus:20,materialMarginal:2.5,materialTopTask:'mineIron',homeIncomplete:true})
assert(checks.length>=12,checks.length);assert(checks[0].score>=checks[checks.length-1].score)
assert(checks.some(c=>c.id==='iron-shield-first'));assert(checks.some(c=>c.id==='skeleton-cover'))
const all=kbExecutableChecks({hp:10,food:10,cooked:0,rawFood:2,iron:1,coal:0,torches:4,wood:8,seeds:4,hostiles:['zombie','skeleton','creeper','enderman'],hasWeapon:true,inWater:true,oxygen:8,blocks:8,dark:true,isNight:true,secondsToSpawn:60,nearOre:true,needSmallCraft:true,tablesNearby:3,woolSame:3,dropHeight:10,digTargetHigh:true,leavesBlocking:true,surplus:8,strategyDeath:true,emptyInventory:true,materialMarginal:1.2,homeIncomplete:true})
assert(all.length>=28,'about 30 checks, got '+all.length)
citeKnowledge('escapeWater');assert(logs.some(l=>l.includes('checks')),'checks in log');assert(knowledgeBriefLine().includes('Executable checks'))
console.log('test-kb-checks PASS cats='+Object.keys(cats).length+' rules='+rules.length+' checks='+all.length)
