const fs=require('fs'),assert=require('assert'),_p=require('path')
const src=fs.readFileSync(_p.join(__dirname,'../src/bot/bot.js'),'utf8')
globalThis.mainlineArgmaxDecision = require('./harness/extract').globalDecl('mainlineArgmaxDecision') // test harness: bot.js helper the extracted code calls
function fn(name,next){const seg=src.slice(src.indexOf('function '+name),src.indexOf('function '+next));return new Function(seg+';return '+name)()}

const f=fn('boldDecision','boldSnapshot')
const d=f({hp:2,inWater:true,oxygen:5,creeperDist:3,hasStonePick:false,cooked:0,ironDone:false})
assert.deepStrictEqual(d.blockers,[]);assert.strictEqual(d.nightField,true);assert.strictEqual(d.nightMine,true)
console.log('test-bold-progress PASS NO_THRESHOLD')
