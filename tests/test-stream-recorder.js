// STREAM_RECORD_V1：錄影腳本對模擬直播（同 mc-cam 參數的 HLS）實跑一小段，
// 檢查切段、只留最新 KEEP_SEGMENTS 段、縮圖總覽、systemd 路徑。沒有 ffmpeg 就只做語法檢查。
'use strict'
const { spawnSync, spawn } = require('child_process')
const fs = require('fs'), path = require('path'), os = require('os')
const assert = require('assert')
const root = path.join(__dirname, '..')
const script = path.join(root, 'src/record/record-stream.sh')

assert.strictEqual(spawnSync('bash', ['-n', script]).status, 0, 'bash -n record-stream.sh')
const unit = fs.readFileSync(path.join(root, 'deploy/systemd/mc-record.service'), 'utf8')
assert.ok(unit.includes('ExecStart=/bin/bash /srv/minecraft/record/record-stream.sh'), 'unit ExecStart path')
assert.ok(/Environment=SHEET_DIR=\s*$/m.test(unit), 'contact sheet off by default (would be public under stream/)')
const src = fs.readFileSync(script, 'utf8')
assert.ok(src.includes('-c copy'), 'no re-encode')
assert.ok(src.includes('/srv/minecraft/bot/stream/live.m3u8'), 'reads local HLS on the VM')

if (spawnSync('ffmpeg', ['-version']).status !== 0) { console.log('skip live run: no ffmpeg'); process.exit(0) }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'))
const hls = path.join(tmp, 'stream'), out = path.join(tmp, 'out'), sheet = path.join(tmp, 'sheet')
fs.mkdirSync(hls)
const source = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
  '-c:v', 'libx264', '-preset', 'superfast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '24', '-x264-params', 'scenecut=0',
  '-b:v', '1200k', '-maxrate', '1400k', '-bufsize', '1200k',
  '-f', 'hls', '-hls_time', '1', '-hls_list_size', '5', '-hls_flags', 'delete_segments+temp_file',
  '-hls_segment_filename', path.join(hls, 'seg%05d.ts'), path.join(hls, 'live.m3u8')], { stdio: 'ignore' })
spawnSync('sleep', ['3'])
const r = spawnSync('bash', [script], {
  env: { ...process.env, SRC: path.join(hls, 'live.m3u8'), OUT_DIR: out, SHEET_DIR: sheet, SEG_SECONDS: '4', KEEP_SEGMENTS: '2',
    RETAIN_SLACK: '1', RECORD_RUN_SECONDS: '20', CHECK_EVERY: '1', STALL_SECONDS: '8', MIN_FREE_MB: '1', MAX_TOTAL_MB: '500' },
  encoding: 'utf8', timeout: 60000
})
source.kill('SIGKILL')
const log = fs.existsSync(path.join(out, 'record.log')) ? fs.readFileSync(path.join(out, 'record.log'), 'utf8') : ''
const mp4 = fs.readdirSync(out).filter(f => /^mc-\d{8}-\d{6}\.mp4$/.test(f))
try {
  assert.strictEqual(r.status, 0, 'recorder exit 0: ' + r.stderr)
  assert.ok(mp4.length >= 1 && mp4.length <= 3, 'kept 1..3 files, got ' + mp4.join(','))
  assert.ok(/deleted mc-.*\(keep=2\)/.test(log), 'old segment rotated out')
  assert.ok(fs.statSync(path.join(out, mp4[0])).size > 100000, 'segment has video')
  assert.ok(fs.statSync(path.join(sheet, 'last-hour.jpg')).size > 1000, 'contact sheet made')
  JSON.parse(fs.readFileSync(path.join(sheet, 'last-hour.json'), 'utf8'))
} catch (e) { console.log(log); throw e } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
console.log('ok stream recorder: files=' + mp4.length)
