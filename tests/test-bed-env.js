const fs=require('fs'),assert=require('assert'),_p=require('path')
const src=fs.readFileSync(_p.join(__dirname,'../src/bot/bot.js'),'utf8')
function fn(name,next){const seg=src.slice(src.indexOf('function '+name),src.indexOf('function '+next));return new Function(seg+';return '+name)()}

const f=fn('bedOpportunityDecision','envTaskScoreDecision')
assert.strictEqual(f({hasBed:false,bedItem:false,woolSameColor:0,sheepDist:999,villageBedDist:999}).ok,true)
assert.strictEqual(f({hasBed:true}).done,true)
console.log('test-bed-env PASS NO_THRESHOLD')
