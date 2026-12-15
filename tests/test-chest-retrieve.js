// CHEST_MEMORY_RETRIEVE_V1: per-chest contents merge/aggregate/retrieve decision
const fs=require('fs');const path=require('path');const assert=require('assert')
const src=fs.readFileSync(path.join(__dirname,'..','src/bot/bot.js'),'utf8')
assert(src.includes('CHEST_MEMORY_RETRIEVE_V1'))
const a=src.indexOf('function chestEntriesMerged');const b=src.indexOf('function isBabyAnimal',a)
assert(a>0&&b>a)
let memory={places:{chests:[{x:25,y:68,z:810,contents:{stone_pickaxe:1,gravel:13},contentsAt:Date.now()},{x:13,y:64,z:910,seenAt:1}]},
 chest:{x:-1,y:72,z:879},chestContents:{dirt:38,birch_door:2},chestAt:new Date().toISOString(),
 strategyDeath:{deposited:true,chest:{x:-65,y:66,z:947},contents:{coal:16,torch:18,stone_sword:1},at:new Date().toISOString()}}
const saveMemory=()=>{};const touchInfoMemory=()=>{}
eval(src.slice(a,b))
const entries=chestEntriesMerged()
assert.strictEqual(entries.length,4)
assert(entries.find(c=>c.x===-65).contents.coal===16,'strategy contents merged')
assert(entries.find(c=>c.x===-1).contents.dirt===38,'main chest merged into places list')
assert.strictEqual(chestCount('coal'),16);assert.strictEqual(chestCount('stone_pickaxe'),1)
assert.strictEqual(allChestContents().torch,18)
// record per-chest does not erase others
recordChestContents({x:13,y:64,z:910},{cooked_beef:3})
assert.strictEqual(chestCount('cooked_beef'),3);assert.strictEqual(chestCount('coal'),16)
assert(memory.places.chests.find(c=>c.x===13).contents.cooked_beef===3)
// decision: needs coal/torch -> strategy chest beats dirt chest despite distance
const dec=chestRetrieveDecision(chestEntriesMerged(),{coal:{want:8,weight:1.2},torch:{want:16,weight:0.8},cooked_beef:{want:8,weight:3}},{x:-59,y:87,z:918})
console.log(dec.scored.map(c=>[c.x,c.z,c.dist,c.useful,c.score,c.hits]))
assert(dec.best.x===13||dec.best.x===-65)
assert(dec.scored.find(c=>c.x===-1).useful===0)
console.log('test-chest-retrieve PASS')
