// RESPAWN_CHEST_V1: 重生點物資箱評分是機會資訊,非許可門檻;真實重生座標延遲取樣學習。
const fs = require('fs')
const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')
const start = src.indexOf('function respawnChestDecision')
const end = src.indexOf('function respawnChestInfo', start)
if (start < 0 || end < 0) { console.error('FAIL respawn chest decision not found'); process.exit(1) }
const { respawnChestDecision } = eval('(() => { ' + src.slice(start, end) + '; return { respawnChestDecision } })()')
let fail = 0
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL'), name, extra); if (!cond) fail++ }
const base = { anchorKnown: true, anchorDist: 8, chestToAnchor: 53, emptyInventory: false, surplus: 10, hasChestItem: false, planks: 16, logs: 0, hostileDist: 999, inWater: false }
check('no chest near respawn + surplus + planks scores high', respawnChestDecision(base).score >= 55 && !respawnChestDecision(base).hasKitChest, JSON.stringify(respawnChestDecision(base)))
check('empty inventory + kit chest scores high for retrieval', respawnChestDecision({ ...base, chestToAnchor: 4, emptyInventory: true, surplus: 0, planks: 0 }).score >= 55)
check('far anchor lowers score (opportunistic, not forced)', respawnChestDecision({ ...base, anchorDist: 120 }).score < respawnChestDecision(base).score)
check('hostile/water lowers score', respawnChestDecision({ ...base, hostileDist: 6 }).score < respawnChestDecision(base).score && respawnChestDecision({ ...base, inWater: true }).score < respawnChestDecision(base).score)
check('unknown anchor explained', /未學|not learned/.test(respawnChestDecision({ ...base, anchorKnown: false }).reason)) // reasons English since EN_I18N_V1
check('learns true respawn pos delayed, not death pos', src.includes('learnRespawnPosition') && /\[(重生點學習|respawn-point learning)\]/.test(src) && !src.includes("memory.lastRespawnPos = { x: Math.round(bot.entity.position.x)"))
check('skill registered everywhere', src.includes("respawnChest: () => runSkill('respawnChest'") && src.includes("'respawnChest','mineCoal'") && src.includes('respawnChest: respawnChestInfo()') || src.includes('respawnChest: (typeof respawnChestInfo'))
check('places memory records respawn chest', src.includes('memory.places.respawnChest'))
process.exit(fail ? 1 : 0)
