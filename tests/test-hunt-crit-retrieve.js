// HUNT_CRIT_RETRIEVE_V1
const fs=require('fs'),path=require('path'),assert=require('assert')
const src=fs.readFileSync(path.join(__dirname,'../src/bot/bot.js'),'utf8')
assert(src.includes('HUNT_CRIT_RETRIEVE_V1'))
const seg=src.slice(src.indexOf('const WEAPON_STATS'),src.indexOf('async function attackWithCrit'))
const fn=new Function(seg+';return{huntWeaponDecision,respawnRetrieveDecision}')
const {huntWeaponDecision,respawnRetrieveDecision}=fn()
// stone axe crit13.5 one-shot cow, beats stone sword crit7.5 two hits
let d=huntWeaponDecision(['stone_sword','stone_axe'],'cow');assert.strictEqual(d.best.name,'stone_axe');assert.strictEqual(d.best.hits,1)
// wooden axe crit10.5 one-shot pig beats wooden sword
d=huntWeaponDecision(['wooden_sword','wooden_axe'],'pig');assert.strictEqual(d.best.name,'wooden_axe')
// iron sword vs stone axe cow: axe 1 hit wins; chicken both 1 hit, sword faster cd wins
d=huntWeaponDecision(['iron_sword','stone_axe'],'chicken');assert.strictEqual(d.best.name,'iron_sword')
// bare hands
d=huntWeaponDecision([],'cow');assert.strictEqual(d.best,null);assert(d.bare.hits>=7)
// respawn: valuable drops near, time left -> death_drops
let r=respawnRetrieveDecision({deathPos:{x:0,y:64,z:0},deathValue:25,deathDist:40,deathMinsLeft:4,hostileDist:999})
assert.strictEqual(r.action,'death_drops',JSON.stringify(r))
// far expired drops -> rebuild
r=respawnRetrieveDecision({deathPos:{x:0,y:64,z:0},deathValue:25,deathDist:180,deathMinsLeft:0.5,hostileDist:999})
assert.strictEqual(r.action,'rebuild',JSON.stringify(r))
// chest with tools near beats rebuild; night far chest lower
r=respawnRetrieveDecision({chestPos:{x:0,y:64,z:0},chestUseful:18,chestDist:30,hostileDist:999})
assert.strictEqual(r.action,'chest',JSON.stringify(r))
// low value dirt drops far -> rebuild
r=respawnRetrieveDecision({deathPos:{x:0,y:64,z:0},deathValue:2,deathDist:90,deathMinsLeft:3,hostileDist:999})
assert.strictEqual(r.action,'rebuild',JSON.stringify(r))
console.log('test-hunt-crit-retrieve PASS')
