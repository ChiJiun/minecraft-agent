const fs=require('fs'),assert=require('assert')
const src=fs.readFileSync(process.env.BOT_JS||'src/bot/bot.js','utf8')
globalThis.executionFeedbackSummary = require('./harness/extract').globalDecl('executionFeedbackSummary') // test harness: bot.js helper the extracted code calls
for(const k of ['INFO_MEMORY_V1','info-memory.json','buildInfoMemory','syncInfoMemory','infoMemorySummary','infoMemory:']) assert(src.includes(k),k)
// extract pure builders
const start=src.indexOf('function _infoAnchor'), end=src.indexOf('function syncInfoMemory')
let memory={base:{x:26,y:69,z:871},bed:null,farm:{x:29,y:66,z:899},chest:{x:13,y:64,z:910},chestContents:{stone_pickaxe:1},chestAt:new Date().toISOString(),
 places:{home:{x:26,y:69,z:871,seenAt:Date.now()},chests:[{x:13,y:64,z:910,contents:{stone_pickaxe:1},seenAt:Date.now()}],
 resources:[{kind:'iron_ore',x:17,y:46,z:909,seenAt:Date.now()},{kind:'coal_ore',x:1,y:2,z:3,seenAt:Date.now()-20*86400000}],
 animals:[{name:'sheep',x:5,y:64,z:5,seenAt:Date.now()}],villages:[{x:100,y:64,z:100,seenAt:Date.now()}],dangers:[],unreachable:[]}}
eval(src.slice(start,end))
eval(require('./harness/extract').extractDecl('chestEntriesMerged')) // chests now come from the merged chest view
const info=buildInfoMemory()
assert.strictEqual(info.kind,'info-memory'); assert.strictEqual(info.anchors.home.x,26); assert.strictEqual(info.anchors.farm.z,899)
assert.strictEqual(info.chests.length,1); assert.strictEqual(info.chests[0].contents.stone_pickaxe,1); assert.strictEqual(info.chests[0].contentsStale,false)
assert.strictEqual(info.resources.length,1,'expired resource dropped'); assert.strictEqual(info.animals[0].name,'sheep'); assert.strictEqual(info.villages.length,1)
console.log('test-info-memory PASS')
// INFO_EVENT_V1:事件驅動合併節流
for(const k of ['INFO_EVENT_V1','touchInfoMemory','updateSlot','heldItemChanged','playerCollect','forcedMove','container-open','entitySpawn','blockUpdate','sig:']) assert(src.includes(k),k)
;(async()=>{let flushes=0;const handlers={}
global.bot={entity:{position:{x:0,y:64,z:0,distanceTo:()=>10}},inventory:{on:(e,f)=>handlers[e]=f,slots:[]},on:(e,f)=>handlers[e]=f,health:20,food:20,oxygenLevel:20,experience:{level:1,points:0},heldItem:null,game:{dimension:'overworld'},time:{timeOfDay:1000}}
global.inv=()=>[];global.currentGoal='test';global.taskQueue=[];global.HOSTILES=['zombie'];global.ANIMALS=['pig']
function syncInfoMemory(){flushes++}
const s2=src.indexOf('const _infoDirtyReasons'),e2=src.indexOf('function infoMemorySummary')
eval(src.slice(s2,e2)+';global.touchInfoMemory=touchInfoMemory;global._infoStats=_infoStats')
for(let i=0;i<20;i++)touchInfoMemory('inventory')
assert.strictEqual(flushes,0)
await new Promise(r=>setTimeout(r,400));assert.strictEqual(flushes,1,'burst coalesced')
touchInfoMemory('death',true);await new Promise(r=>setTimeout(r,60));assert.strictEqual(flushes,2,'urgent flush')
for(const e of ['updateSlot','heldItemChanged','playerCollect','health','experience','move','forcedMove','rain','windowOpen','windowClose','death','respawn','message','blockUpdate','entitySpawn','entityGone'])assert(handlers[e],'handler '+e)
console.log('test-info-event PASS')})()
