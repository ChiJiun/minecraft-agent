// 離線重渲染播放器原型：讀分段事件，餵回 prismarine-viewer client
// 用法: node player.js [segment.jsonl.gz] [port] [speed]
const express = require('express')
const fs = require('fs')
const zlib = require('zlib')
const readline = require('readline')
const { setupRoutes } = require('prismarine-viewer/lib/common')

const seg = process.argv[2] || `${__dirname}/segments/sample-45s.jsonl.gz`
const port = Number(process.argv[3] || 3099)
const speed = Number(process.argv[4] || 4)
const app = express()
setupRoutes(app)
const http = require('http').createServer(app)
const io = require('socket.io')(http)
io.on('connection', async (socket) => {
  console.log('replay client connected')
  const rl = readline.createInterface({ input: fs.createReadStream(seg).pipe(zlib.createGunzip()) })
  let lastT = 0
  for await (const line of rl) {
    const { t, ev, data } = JSON.parse(line)
    const wait = Math.min(2000, Math.max(0, (t - lastT) / speed))
    lastT = t
    if (wait) await new Promise(r => setTimeout(r, wait))
    if (ev === 'meta' || ev === 'status') continue
    // 實體量化格式還原成 viewer 格式
    if (ev === 'entity' && Array.isArray(data.pos)) {
      data.pos = { x: data.pos[0], y: data.pos[1], z: data.pos[2] }
      if (data.w) { data.width = data.w; data.height = data.h }
    }
    socket.emit(ev, data)
  }
  console.log('replay done')
})
http.listen(port, () => console.log('replay player on', port))
