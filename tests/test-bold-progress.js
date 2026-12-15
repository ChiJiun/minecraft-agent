// BOLD_PROGRESS_V1: relaxed conservative gates, lifesaving bottom lines kept
const fs=require('fs'),assert=require('assert'),p=require('path')
const cand=[process.env.BOT_JS,p.join(__dirname,'../src/bot/bot.js'),p.join(__dirname,'../../next/bot.js')].filter(Boolean)
const src=fs.readFileSync(cand.find(c=>fs.existsSync(c)&&fs.readFileSync(c,'utf8').includes('boldDecision')),'utf8')
function seg(a,b){return src.slice(src.indexOf(a),src.indexOf(b))}
const {boldDecision}=new Function(seg('function boldDecision','function boldSnapshot')+';return{boldDecision}')()
const {exploreGateDecision}=new Function(seg('function exploreGateDecision','function exploreGateSnapshot')+';return{exploreGateDecision}')()
const {bedOpportunityDecision,envTaskScoreDecision}=new Function(seg('function bedOpportunityDecision','function bedOpportunitySnapshot')+';return{bedOpportunityDecision,envTaskScoreDecision}')()
const {combatDecision}=new Function(seg('const MOB_STATS','function hostilesWithin')+';return{combatDecision}')()
const base={hp:20,food:20,cooked:4,hasStonePick:true,ironDone:false,diamondPick:false,inWater:false,oxygen:20,creeperDist:99,nightTier:3,nightMineOk:true}
assert.strictEqual(boldDecision(base).nextTask,'mineIron','cooked4 iron stage pushes mineIron')
assert.strictEqual(boldDecision({...base,cooked:1}).nextTask,'collectFood')
assert.ok(boldDecision({...base,hp:8}).blockers.length,'hp<=8 bottom line')
assert.ok(boldDecision({...base,creeperDist:5}).blockers.length,'creeper bottom line')
assert.ok(boldDecision({...base,inWater:true,oxygen:8}).blockers.length,'oxygen bottom line')
// explore relaxed: cooked2 hp12 food10 daytime180 anchor96 mainline bed/base pending still ok
const ex={purpose:'filler',cooked:2,hp:12,food:10,secondsToSpawn:400,mustShelter:false,hasStoneTools:true,anchorKnown:true,anchorDist:90,mainlinePending:['床','基地','鐵'],hostileNear:false,inWater:false}
assert.strictEqual(exploreGateDecision(ex).ok,true,'bold explore gate passes at relaxed thresholds')
assert.strictEqual(exploreGateDecision({...ex,cooked:1}).ok,false,'cooked<2 still blocked')
assert.strictEqual(exploreGateDecision({...ex,mainlinePending:['食物']}).ok,false,'food mainline blocks explore')
assert.strictEqual(exploreGateDecision({purpose:'relocate',hp:6,secondsToSpawn:120,hasWeapon:true,anchorKnown:true,mustShelter:false,hostileNear:false,inWater:false}).maxDist,48)
// bed: sheep 40 now opportunistic, 60 still no expedition
const bed={hasBed:false,bedItem:false,woolSameColor:0,villageBedDist:999,sheepDist:40,inWater:false,hostileDist:99,hp:8,secondsToSpawn:150}
assert.strictEqual(bedOpportunityDecision(bed).ok,true,'sheep40 bold opportunistic')
assert.strictEqual(bedOpportunityDecision({...bed,sheepDist:60}).ok,false,'no sheep expedition >48')
// env score: mineIron top when ironReady even cooked2
const env=envTaskScoreDecision({cooked:2,animalsDist:99,rawFood:0,farm:false,secondsToSpawn:600,hp:20,hostileDist:99,inWater:false,starterDone:true,buildOk:true,needsStorage:false,chestKnown:true,ironDone:false,ironReady:true,ironDist:99,torches:8,planks:16,hasBed:true,bedItem:false,woolSameColor:0,villageBedDist:999,sheepDist:999})
assert.strictEqual(env[0].id,'mineIron','mainline iron score top')
// combat: shield+armor1 hp12 fights single zombie; hp8 flees; 3 hostiles flee; creeper flee
const cbase={hp:12,armor:1,shield:true,weapon:true,nightExposed:false,nightTier:0,hostiles:[{name:'zombie',d:4,dy:0}]}
assert.strictEqual(combatDecision(cbase).action,'fight','bold combat ready')
assert.strictEqual(combatDecision({...cbase,hp:4}).action,'fleeEat','hp<=4 bottom line (COMBAT_WINCHANCE_V1)')
assert.strictEqual(combatDecision({hp:10,armor:0,shield:false,weapon:true,nightExposed:false,nightTier:0,hostiles:[{name:'zombie',d:4,dy:0}]}).action,'fight','COMBAT_TRY weapon only zombie')
assert.strictEqual(combatDecision({hp:10,armor:0,shield:false,weapon:true,nightExposed:false,nightTier:0,hostiles:[{name:'skeleton',d:7,dy:0}]}).action,'fight','COMBAT_TRY skeleton cover approach')
assert.strictEqual(combatDecision({...cbase,hostiles:[{name:'zombie',d:4},{name:'zombie',d:5},{name:'spider',d:6}]}).action,'flee','3 hostiles flee')
assert.strictEqual(combatDecision({...cbase,hostiles:[{name:'creeper',d:5}]}).action,'flee','creeper distance kept')
for(const k of ['BOLD_PROGRESS_V1','boldProgress:','熟食>=4並行挖鐵','tier3夜行挖鐵']) assert.ok(src.includes(k),k)
console.log('test-bold-progress PASS')
// SIMPLIFY+SITUATION+COMBAT_TRY assertions (source-level)
const src2 = fs.readFileSync(p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src2.includes('FOOD_TARGET = { carry: 4, chest: 8 }'), 'food target 4+8')
assert.ok(src2.includes('sbMatCount() >= 40'), 'base materials 40')
assert.ok(src2.includes('countAny(fenceNames) < 8'), 'pen fences 8')
assert.ok(src2.includes('needsStorage() && bot.health >= 6'), 'chest hp6')
assert.ok(src2.includes('wc.chance >= 0.55'), 'combat try by winChance (COMBAT_WINCHANCE_V1)')
assert.ok(src2.includes('combatRecord'), 'combat learning record')
assert.ok(src2.includes('__situationDecision'), 'situation decision logged')
console.log('SIMPLIFY/SITUATION/COMBAT_TRY PASS')
