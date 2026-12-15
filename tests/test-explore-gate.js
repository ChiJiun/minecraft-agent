const fs=require('fs'),assert=require('assert'),_p=require('path')
const src=fs.readFileSync(_p.join(__dirname,'../src/bot/bot.js'),'utf8')
function fn(name,next){const seg=src.slice(src.indexOf('function '+name),src.indexOf('function '+next));return new Function(seg+';return '+name)()}

const f=fn('exploreGateDecision','exploreGateSnapshot')
for(const s of [{cooked:0,hp:2,food:0,mustShelter:true,hostileNear:true,inWater:true},{cooked:8,hp:20,food:20}]){const d=f(s);assert.strictEqual(d.ok,true);assert.deepStrictEqual(d.blockers,[]);assert.strictEqual(d.maxDist,64)}
console.log('test-explore-gate PASS NO_THRESHOLD')
