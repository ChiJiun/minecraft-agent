// THIRD_SURROUND_V2 回歸測試：察看周遭的距離/俯仰/FOV/遮擋評分
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const root = fs.existsSync(path.join(__dirname, '../src/frontend/js')) ? '../src/frontend' : '../src'
const src = fs.readFileSync(path.join(__dirname, root + '/js/70-fidelity-steve.js.html'), 'utf8')
const hud = fs.readFileSync(path.join(__dirname, root + '/js/30-hud.js.html'), 'utf8')
const css = fs.readFileSync(path.join(__dirname, root + '/styles/60-ui-toggle.css.html'), 'utf8')

assert(src.includes('THIRD_SURROUND_V2') && src.includes('CRACK_PARTICLES_V2') && src.includes('WORLD_ARMOR_V1'), 'guards intact')
assert(/ZOOM_MIN = 1\.4; const ZOOM_MAX = 16/.test(src), 'zoom 1.4-16')
assert(/ORBIT_EL_MIN = -0\.65; const ORBIT_EL_MAX = 1\.45/.test(src), 'pitch -37..83deg')
assert(hud.includes('__duetThirdFov'), 'third FOV wired in HUD loop')
assert(css.includes('body.third-inspecting #goal-bar'), 'HUD fade while inspecting')

// 抽出純函數實際執行
const m = src.match(/function thirdCamScore[\s\S]*?\n  }\n  function thirdFovFor[\s\S]*?\n  }\n/)
assert(m, 'pure functions present')
const { thirdCamScore, thirdFovFor } = new Function(m[0] + '; return { thirdCamScore, thirdFovFor }')()

// 開闊：desired 滿距勝過偏角滿距
assert(thirdCamScore(0, 0, 12, 12, true) < thirdCamScore(1.57, 0, 12, 12, true), 'open: desired wins')
// 封閉塌陷：desired 0.7 格必須輸給側向 6 格（舊評分在此選塌陷，Steve 消失）
assert(thirdCamScore(1.57, 0, 6, 12, true) < thirdCamScore(0, 0, 0.7, 12, true), 'enclosed: usable distance wins over exact angle')
// 隧道：desired 1.2 格輸給偏 45° 的 4 格
assert(thirdCamScore(0.79, 0.2, 4, 6, true) < thirdCamScore(0, 0, 1.2, 6, true), 'tunnel: escape direction wins')
// FOV：第三人稱比原版 70 寬，拉遠更寬，直式更寬
assert(thirdFovFor(1.78, 5) >= 80 && thirdFovFor(1.78, 20) > thirdFovFor(1.78, 5), 'fov widens with distance')
assert(thirdFovFor(0.5, 6) > thirdFovFor(1.78, 6), 'portrait fov wider')
console.log('test-third-surround PASS')
