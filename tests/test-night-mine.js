const fs=require('fs'),assert=require('assert'),_p=require('path')
const src=fs.readFileSync(_p.join(__dirname,'../src/bot/bot.js'),'utf8')
function fn(name,next){const seg=src.slice(src.indexOf('function '+name),src.indexOf('function '+next));return new Function(seg+';return '+name)()}

const f=fn('nightMineDecision','nightMineSnapshot')
for(const s of [{hp:2,food:0,cooked:0,hasPick:false,enclosed:false,hostileDist:2,inWater:true,oxygen:5},{hp:20,food:20,cooked:4,hasPick:true,enclosed:true,hostileDist:99,oxygen:20}]){const d=f(s);assert.strictEqual(d.ok,true);assert.deepStrictEqual(d.blockers,[])}
console.log('test-night-mine PASS NO_THRESHOLD')
