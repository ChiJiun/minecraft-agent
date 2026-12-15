// 無頭 Chromium（SwiftShader WebGL）對 world-server.js 截圖。
// 用法: node shoot.mjs <port> <輸出資料夾> [場景,...]
//   需要 @sparticuz/chromium 與 puppeteer-core，路徑用 PUPPETEER_DIR 指定（預設 ~/.cache/muse-shoot）
import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'
import os from 'os'
const dir = process.env.PUPPETEER_DIR || path.join(os.homedir(), '.cache/muse-shoot')
const req = createRequire(path.join(dir, 'package.json'))
const chromium = (await import(req.resolve('@sparticuz/chromium'))).default
const puppeteer = (await import(req.resolve('puppeteer-core'))).default

const port = Number(process.argv[2] || 3101)
const out = process.argv[3] || 'shots'
const scenes = (process.argv[4] || 'day,forest,pond,cave,deep,sunset,night').split(',')
const gamma = process.env.MUSE_GAMMA || 'vanilla'
fs.mkdirSync(out, { recursive: true })
const base = `http://127.0.0.1:${port}`

const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720'],
  headless: 'shell',
  defaultViewport: { width: 1280, height: 720 }
})
const report = {}
for (const name of scenes) {
  await fetch(`${base}/scene?name=${name}`)
  const page = await browser.newPage()
  const logs = []
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/status of 404/.test(m.text())) logs.push(m.type() + ': ' + m.text()) })
  page.on('pageerror', e => logs.push('pageerror: ' + e.message))
  page.on('response', r => { if (r.status() >= 400) logs.push(r.status() + ' ' + r.url().replace(base, '')) })
  await page.setCookie({ name: 'muse_mode', value: 'viewer', url: base }, { name: 'muse_view', value: 'first', url: base })
  await page.evaluateOnNewDocument((g) => { try { localStorage.setItem('muse_gamma', g) } catch (e) {} }, gamma)
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  // 等 section mesh 數量穩定 4 秒（最多 90 秒）
  let last = -1; let stableSince = Date.now(); const t0 = Date.now()
  while (Date.now() - t0 < 90000) {
    await new Promise(r => setTimeout(r, 1000))
    const n = await page.evaluate(() => {
      const w = window.__museViewer && window.__museViewer.world
      return w ? Object.keys(w.sectionMeshs).length : -1
    }).catch(() => -1)
    if (n !== last) { last = n; stableSince = Date.now() } else if (n > 0 && Date.now() - stableSince > 4000) break
  }
  // 只留 3D 畫面：藏掉 HUD/按鈕/手/準星
  await page.addStyleTag({ content: 'body > *:not(canvas){visibility:hidden!important} #real-video{display:none!important}' })
  await new Promise(r => setTimeout(r, 1500))
  const file = path.join(out, `${name}.png`)
  await page.screenshot({ path: file })
  report[name] = {
    sections: last,
    vanilla: await page.evaluate(() => window.__museVanilla ? window.__museVanilla.stats() : null).catch(() => null),
    logs: logs.slice(0, 15)
  }
  console.log(name, 'sections=' + last, file, logs.length ? logs.length + ' console msgs' : '')
  await page.close()
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
await browser.close()
