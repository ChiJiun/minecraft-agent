const fs=require('fs'),assert=require('assert')
const src=fs.readFileSync(process.env.BOT_JS||'src/bot/bot.js','utf8')
for(const k of ['INFO_MEMORY_V1','info-memory.json','buildInfoMemory','syncInfoMemory','infoMemorySummary','infoMemory:']) assert(src.includes(k),k)
// extract pure builders
const start=src.indexOf('function _infoAnchor'), end=src.indexOf('function syncInfoMemory')
let memory={base:{x:26,y:69,z:871},bed:null,farm:{x:29,y:66,z:899},chest:{x:13,y:64,z:910},chestContents:{stone_pickaxe:1},chestAt:new Date().toISOString(),
 places:{home:{x:26,y:69,z:871,seenAt:Date.now()},chests:[{x:13,y:64,z:910,contents:{stone_pickaxe:1},seenAt:Date.now()}],
 resources:[{kind:'iron_ore',x:17,y:46,z:909,seenAt:Date.now()},{kind:'coal_ore',x:1,y:2,z:3,seenAt:Date.now()-20*86400000}],
 animals:[{name:'sheep',x:5,y:64,z:5,seenAt:Date.now()}],villages:[{x:100,y:64,z:100,seenAt:Date.now()}],dangers:[],unreachable:[]}}
eval(src.slice(start,end))
const info=buildInfoMemory()
assert.strictEqual(info.kind,'info-memory'); assert.strictEqual(info.anchors.home.x,26); assert.strictEqual(info.anchors.farm.z,899)
assert.strictEqual(info.chests.length,1); assert.strictEqual(info.chests[0].contents.stone_pickaxe,1); assert.strictEqual(info.chests[0].contentsStale,false)
assert.strictEqual(info.resources.length,1,'expired resource dropped'); assert.strictEqual(info.animals[0].name,'sheep'); assert.strictEqual(info.villages.length,1)
console.log('test-info-memory PASS')
