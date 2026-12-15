// SALVAGE_V2:路邊物資物盡其用決策單測(從 bot.js 抽純函式)
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')
const m = src.match(/const OPP_BEDS[\s\S]*?\n}\nfunction opportunisticDecision/)
assert(m, 'salvageDecision 存在')
const code = m[0].replace(/\nfunction opportunisticDecision$/, '')
const salvageDecision = new Function(code + '; return salvageDecision')()

const cases = [
  [{ name: 'crafting_table', carry: 0 }, 'recycle'],
  [{ name: 'crafting_table', carry: 1 }, 'recycle'], // 多餘工作台帶走不留路上,need 低
  [{ name: 'furnace', carry: 0 }, 'recycle'],
  [{ name: 'chest', carry: 0, freeSlots: 10 }, 'loot'],
  [{ name: 'barrel', carry: 0, freeSlots: 10 }, 'loot'],
  [{ name: 'chest', carry: 0, ownAnchor: true }, 'record'], // 自家箱不拆
  [{ name: 'red_bed', carry: 0, isNight: true, hasBed: false }, 'use'],
  [{ name: 'red_bed', carry: 0, isNight: false, hasBed: false }, 'recycle'],
  [{ name: 'red_bed', carry: 0, isNight: true, hasBed: true }, 'record'],
  [{ name: 'torch', carry: 2, nearBase: false }, 'recycle'],
  [{ name: 'torch', carry: 2, nearBase: true }, 'record'], // 基地照明保留
  [{ name: 'anvil', carry: 0 }, 'recycle'],
  [{ name: 'enchanting_table', carry: 0 }, 'recycle'],
]
for (const [input, want] of cases) {
  const d = salvageDecision(input)
  assert.strictEqual(d.action, want, `${input.name} carry=${input.carry} 期望 ${want} 得 ${d.action}`)
}
assert(salvageDecision({ name: 'crafting_table', carry: 0 }).need > salvageDecision({ name: 'crafting_table', carry: 2 }).need, '缺工作台需求高於已有')
assert(salvageDecision({ name: 'torch', carry: 0 }).need > salvageDecision({ name: 'torch', carry: 40 }).need, '缺火把需求高於囤滿')
assert(src.includes('salvageLootContainer'), '開箱取物接線')
assert(src.includes("kind = 'salvage:' + sd.action"), '掃描分類接線')
assert(src.includes("'cocoa'") || src.includes('cocoa: 2'), '可可豆成熟採收')
console.log('test-salvage PASS', cases.length, 'cases')
