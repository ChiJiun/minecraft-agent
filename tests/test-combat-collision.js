// COMBAT_COLLISION_V1: 戰鬥被周遭方塊卡到修復單測
const fs = require('fs')
const assert = require('assert')
const bot = fs.readFileSync(require('path').join(__dirname, '../src/bot/bot.js'), 'utf8')
function extract (name) {
  const m = bot.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const combatMoveDecision = extract('combatMoveDecision')
const bodyColumnOffsets = extract('bodyColumnOffsets')
const C = { forward: 'clear', back: 'clear', left: 'clear', right: 'clear' }

// 開闊:遠前進+橫移,近後退+橫移,中距只橫移
let mv = combatMoveDecision({ dHoriz: 5, dy: 0, strafeDir: 1, clear: C })
assert.ok(mv.forward && mv.left && !mv.jump, 'far forward+left ' + JSON.stringify(mv))
mv = combatMoveDecision({ dHoriz: 1.5, dy: 0, strafeDir: -1, clear: C })
assert.ok(mv.back && mv.right, 'close back+right ' + JSON.stringify(mv))
mv = combatMoveDecision({ dHoriz: 2.8, dy: 0, strafeDir: 1, clear: C })
assert.ok(!mv.forward && !mv.back && mv.left, 'mid strafe only ' + JSON.stringify(mv))

// 前方牆:丟前進分量只橫移,不頂牆;橫移邊牆:換邊
mv = combatMoveDecision({ dHoriz: 5, dy: 0, strafeDir: 1, clear: { ...C, forward: 'wall' } })
assert.ok(!mv.forward && mv.left, 'wall forward dropped ' + JSON.stringify(mv))
mv = combatMoveDecision({ dHoriz: 2.8, dy: 0, strafeDir: 1, clear: { ...C, left: 'wall' } })
assert.ok(mv.right && mv.flipStrafe, 'strafe wall flip ' + JSON.stringify(mv))

// 1格台階:移動+跳;背後懸崖:不盲退,改橫移
mv = combatMoveDecision({ dHoriz: 5, dy: 0, strafeDir: 1, clear: { ...C, forward: 'step', left: 'wall' } })
assert.ok(mv.forward && mv.jump, 'step jump ' + JSON.stringify(mv))
mv = combatMoveDecision({ dHoriz: 1.5, dy: 0, strafeDir: 1, clear: { ...C, back: 'drop' } })
assert.ok(!mv.back && mv.left, 'cliff back dropped ' + JSON.stringify(mv))

// 怪在崖上2格貼近:後退不撞崖壁;全堵:跳+換邊
mv = combatMoveDecision({ dHoriz: 1.2, dy: 3, strafeDir: 1, clear: C })
assert.ok(mv.back && !mv.forward, 'mob above back ' + JSON.stringify(mv))
mv = combatMoveDecision({ dHoriz: 2.8, dy: 0, strafeDir: 1, clear: { forward: 'wall', back: 'wall', left: 'wall', right: 'wall' } })
assert.ok(mv.jump && mv.flipStrafe, 'boxed jump ' + JSON.stringify(mv))

// 身體欄位:格中心1欄,格角4欄,格邊2欄
assert.strictEqual(bodyColumnOffsets({ x: 0.5, z: 0.5 }).length, 1, 'center 1 col')
assert.strictEqual(bodyColumnOffsets({ x: 0.95, z: 0.95 }).length, 4, 'corner 4 cols')
assert.strictEqual(bodyColumnOffsets({ x: 0.95, z: 0.5 }).length, 2, 'edge 2 cols')
assert.strictEqual(bodyColumnOffsets({ x: -0.05, z: 0.5 }).length, 2, 'negative edge 2 cols')

// 原始碼守衛:水平距離/LOS/卡牆/之字補償/頭部淨空都在
for (const marker of ['COMBAT_COLLISION_V1', '[戰鬥卡牆]', '[逃跑卡牆]', 'canSeeEntity(h)', 'Math.PI / 4', 'bodyColumnOffsets(bot.entity.position).every']) {
  assert.ok(bot.includes(marker), 'marker ' + marker)
}
console.log('test-combat-collision PASS')
