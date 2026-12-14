// 視覺抽幀觸發守護: 監看 state.json/events, 危險/卡住/死亡/定期抽幀
const fs = require('fs');
const { execFile } = require('child_process');
const BOT = '/srv/minecraft/bot';
let lastGrab = {}, lastPos = null, lastMoveAt = Date.now(), lastGoal = '', lastSeq = 0;
function grab(trigger, cooldownMs) {
  const now = Date.now();
  if (lastGrab[trigger] && now - lastGrab[trigger] < cooldownMs) return;
  lastGrab[trigger] = now;
  execFile('/bin/bash', [BOT + '/vision/frame-grab.sh', trigger], (e, out) => {
    console.log('[vision]', trigger, e ? 'FAIL ' + e.message : out.trim());
  });
}
setInterval(() => {
  let s; try { s = JSON.parse(fs.readFileSync(BOT + '/state.json', 'utf8')); } catch { return; }
  if (s.hp <= 10) grab('lowhp', 60000);
  if (s.threat && s.threat.level === 'high') grab('threat', 60000);
  const p = s.pos || [0, 0, 0];
  if (!lastPos || Math.hypot(p[0]-lastPos[0], p[1]-lastPos[1], p[2]-lastPos[2]) > 2) {
    lastPos = p; lastMoveAt = Date.now();
  } else if (Date.now() - lastMoveAt > 180000 && s.goal === lastGoal) {
    grab('stuck', 300000); lastMoveAt = Date.now();
  }
  lastGoal = s.goal;
  // events: damage 大掉血 / death
  try {
    const lines = fs.readFileSync(BOT + '/events.jsonl', 'utf8').trim().split('\n').slice(-20);
    for (const l of lines) {
      const ev = JSON.parse(l);
      if (ev.seq <= lastSeq) continue; lastSeq = ev.seq;
      if (ev.type === 'damage' && ev.from - ev.hp >= 4) grab('damage', 60000);
      if (ev.type === 'death' || ev.type === 'respawn') grab('death', 10000);
    }
  } catch {}
}, 5000);
setInterval(() => grab('periodic', 0), 30000); // 每 30 秒定期幀
grab('startup', 0);
console.log('[vision] watcher started');
