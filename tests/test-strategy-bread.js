const fs=require('fs'),assert=require('assert'),_p=require('path')
const src=fs.readFileSync(_p.join(__dirname,'../src/bot/bot.js'),'utf8')
function fn(name,next){const seg=src.slice(src.indexOf('function '+name),src.indexOf('function '+next));return new Function(seg+';return '+name)()}

const seg=src.slice(src.indexOf('function strategyDeathDecision'),src.indexOf('function foodExpeditionOk'))
const {strategyDeathDecision,breadPlan}=new Function(seg+';return {strategyDeathDecision,breadPlan}')()
const d=strategyDeathDecision({hp:6,food:0,cooked:0,rawEdible:0,chestCooked:0,nearQuickFood:true,chestKnown:false,chestDist:999,hostileNear:true,inWater:true,lowValue:false})
assert.strictEqual(d.eligible,true);assert.deepStrictEqual(d.blockers,[]);assert.ok(d.risks.length>=3)
assert.strictEqual(breadPlan(9,0).keepWheat,0)
console.log('test-strategy-bread PASS NO_THRESHOLD')
