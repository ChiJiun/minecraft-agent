// 常駐事件匯流排（架構優化3，2026-12-13）
// 取代分鐘級檔案輪詢：bot 事件即時分發給反射/佇列/快照訂閱者，
// 並以 Unix socket（本機、0600、不開公開 port）廣播給本機消費者
// （規劃/審計可即時訂閱，不必等 cron 輪詢 planner-trigger.json）。
// 安全：socket 只讀廣播，僅接受 ping/stats，不接受任何控制指令，
// 不能經此控制 bot。Muse 規劃仍是戰略層，安全閘（白名單/熔斷/
// 夜晚限制）全保留在 bot.js runPlannerQueue。
// 回滾：EVENT_BUS=0 停用 socket/jsonl（訂閱分發仍運作）；
// 或還原 bot.js 備份並刪除本檔，events.json/trigger 相容路徑不受影響。
'use strict'
const { EventEmitter } = require('events')
const fs = require('fs')
const net = require('net')
const path = require('path')

const ENABLED = process.env.EVENT_BUS !== '0'
const SOCK_PATH = process.env.EVENT_BUS_SOCK || path.join(__dirname, 'event.sock')
const JSONL_PATH = process.env.EVENT_BUS_JSONL || path.join(__dirname, 'events.jsonl')
const JSONL_MAX = 5 * 1024 * 1024

class EventBus extends EventEmitter {
  constructor () {
    super()
    this.setMaxListeners(50)
    this.seq = 0
    this.clients = new Set()
    this.latency = {} // type -> {n, totalMs, maxMs, lastMs}
    this.published = 0
    this.droppedJsonl = 0
    this._jsonlQueue = []
    this._jsonlWriting = false
    this.server = null
    if (ENABLED) this._startSocket()
  }

  _startSocket () {
    try { fs.unlinkSync(SOCK_PATH) } catch {}
    this.server = net.createServer(sock => {
      this.clients.add(sock)
      sock.on('data', buf => {
        // 只讀協定：ping/stats，任何其他內容忽略（防注入控制）
        const line = buf.toString('utf8').trim().slice(0, 200)
        if (line === 'ping' || line === '{"cmd":"ping"}') sock.write(JSON.stringify({ type: 'pong', seq: this.seq, at: new Date().toISOString() }) + '\n')
        else if (line === 'stats' || line === '{"cmd":"stats"}') sock.write(JSON.stringify({ type: 'stats', stats: this.stats() }) + '\n')
      })
      sock.on('close', () => this.clients.delete(sock))
      sock.on('error', () => this.clients.delete(sock))
      sock.write(JSON.stringify({ type: 'hello', seq: this.seq, at: new Date().toISOString() }) + '\n')
    })
    this.server.on('error', e => console.log('[event bus] socket error', e.message))
    this.server.listen(SOCK_PATH, () => {
      try { fs.chmodSync(SOCK_PATH, 0o600) } catch {}
      console.log('[event bus] Unix socket listening', SOCK_PATH, '(local read-only broadcast, no public port)')
    })
    this.server.unref()
  }

  // publish: 同步分發給訂閱者（反射/佇列），量測事件到 handler 延遲；
  // 非同步寫 jsonl 與 socket 廣播，不阻塞遊戲迴圈。
  publish (type, detail = {}) {
    const t0 = process.hrtime.bigint()
    const ev = { seq: ++this.seq, at: new Date().toISOString(), type, ...detail }
    this.published++
    try { this.emit(type, ev) } catch (e) { console.log('[event bus] handler error', type, e.message) }
    try { this.emit('*', ev) } catch {}
    const ms = Number(process.hrtime.bigint() - t0) / 1e6
    const s = this.latency[type] = this.latency[type] || { n: 0, totalMs: 0, maxMs: 0, lastMs: 0 }
    s.n++; s.totalMs += ms; s.lastMs = +ms.toFixed(3); s.maxMs = Math.max(s.maxMs, +ms.toFixed(3))
    ev.dispatchMs = s.lastMs
    if (ENABLED) {
      const line = JSON.stringify(ev) + '\n'
      for (const c of this.clients) { try { c.write(line) } catch { this.clients.delete(c) } }
      if (this._jsonlQueue.length > 1000) this.droppedJsonl++
      else { this._jsonlQueue.push(line); this._flushJsonl() }
    }
    return ev
  }

  _flushJsonl () {
    if (this._jsonlWriting || !this._jsonlQueue.length) return
    this._jsonlWriting = true
    const chunk = this._jsonlQueue.splice(0).join('')
    fs.stat(JSONL_PATH, (err, st) => {
      const append = () => fs.appendFile(JSONL_PATH, chunk, () => { this._jsonlWriting = false; this._flushJsonl() })
      if (!err && st.size > JSONL_MAX) fs.rename(JSONL_PATH, JSONL_PATH + '.1', append)
      else append()
    })
  }

  stats () {
    const latency = {}
    for (const [k, v] of Object.entries(this.latency)) latency[k] = { n: v.n, avgMs: +(v.totalMs / v.n).toFixed(3), maxMs: v.maxMs, lastMs: v.lastMs }
    return { published: this.published, seq: this.seq, socketClients: this.clients.size, droppedJsonl: this.droppedJsonl, latency }
  }
}

module.exports = new EventBus()
module.exports.EventBus = EventBus
