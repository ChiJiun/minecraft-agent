const fs=require('fs'),assert=require('assert'),_p=require('path')
const src=fs.readFileSync(_p.join(__dirname,'../src/bot/bot.js'),'utf8')
function fn(name,next){const seg=src.slice(src.indexOf('function '+name),src.indexOf('function '+next));return new Function(seg+';return '+name)()}

const f=fn('nightMineDecision','nightMineSnapshot')
// NO_THRESHOLD: never hard blockers; NIGHT_OPPORTUNITY_INFO_V1 (eee48be): ok = priced worth, risks are facts
const bad=f({hp:2,food:0,cooked:0,hasPick:false,enclosed:false,hostileDist:2,inWater:true,oxygen:5})
const good=f({hp:20,food:20,cooked:4,hasPick:true,enclosed:true,hostileDist:99,oxygen:20})
for(const d of [bad,good]) assert.deepStrictEqual(d.blockers,[])
assert.strictEqual(good.ok,true); assert.strictEqual(bad.ok,false,'no pick, exposed, drowning: mining not worth it')
assert.ok(bad.risks.length>=4 && good.risks.length===0, 'risks reported as facts')
assert.ok(good.mineValue>good.waitValue && bad.mineValue<bad.waitValue)
console.log('test-night-mine PASS NO_THRESHOLD')
