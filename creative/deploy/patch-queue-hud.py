#!/usr/bin/env python3
"""QUEUE_HUD_V1 (2027-01-01): creativeGoalDisplay dynamic from progress.json.

Replaces the Sky-Throne-hardcoded HUD in bot.js (CREATIVE_PROFILE_V1) with
project/stage/stageCount/task/nextStage/nextWork from the queue runner's
progress.json, incl. awaiting-design text (zh/en). Creative branch only;
survival goalDisplay untouched. Usage: patch-queue-hud.py [path/to/bot.js]
Backs up to <path>.bak-queue-<ts> before writing (unless already patched).
"""
import shutil, sys, time

path = sys.argv[1] if len(sys.argv) > 1 else '/srv/minecraft/bot/bot.js'
s = open(path, encoding='utf-8').read()
if 'QUEUE_HUD_V1' in s:
    print('already patched, skip', path); sys.exit(0)

OLD = """function creativeGoalDisplay () {
  const p = creativeProgress() || {}
  const stage = p.stage || 1; const pct = (p.pct ?? 0).toFixed(1)
  const sent = p.totalSent || 0; const total = p.totalCommands || 20658
  const zh = { mainGoal: '偉大工程：雲端王座・懸空城堡',
    stage: `階段 ${stage}/8 ${(p.stageName && p.stageName.zh) || '懸空島嶼'} — ${(p.stageGoal && p.stageGoal.zh) || '在雲端凝聚一座倒錐形浮島，瀑布垂落虛空'}`,
    current: (p.task && p.task.zh) || '凝聚懸空島嶼岩體',
    headline: (p.task && p.task.zh) || '凝聚懸空島嶼岩體',
    step: `工程進度 ${pct}%（已送指令 ${sent.toLocaleString()}/${total.toLocaleString()}）`,
    subGoal: `工程進度 ${pct}%`, pending: p.nextStage ? `下一步：${p.nextStage.zh}` : '' }
  const en = { mainGoal: 'Great Work: The Sky Throne — Floating Citadel of Muse',
    stage: `Stage ${stage}/8 ${(p.stageName && p.stageName.en) || 'The Floating Isle'} — ${(p.stageGoal && p.stageGoal.en) || 'Conjure an inverted floating island in the clouds'}`,
    current: (p.task && p.task.en) || 'Conjuring the floating island rock',
    headline: (p.task && p.task.en) || 'Conjuring the floating island rock',
    step: `Build progress ${pct}% (commands ${sent.toLocaleString()}/${total.toLocaleString()})`,
    subGoal: `Build progress ${pct}%`, pending: p.nextStage ? `Next: ${p.nextStage.en}` : '' }
  return { ...zh, zh, en, creative: true }
}"""

NEW = """function creativeGoalDisplay () { // QUEUE_HUD_V1 dynamic Great-Works queue HUD
  const p = creativeProgress() || {}
  const stage = p.stage || 1; const stageCount = p.stageCount || 8
  const pct = (p.pct ?? 0).toFixed(1)
  const sent = p.totalSent || 0; const total = p.totalCommands || 0
  const projZh = (p.project && p.project.zh) || '偉大工程佇列'
  const projEn = (p.project && p.project.en) || 'Great Works Queue'
  const awaiting = p.status === 'awaiting-design'
  const taskZh = awaiting ? '設計下一件偉大工程' : ((p.task && p.task.zh) || '建造中')
  const taskEn = awaiting ? 'Designing the next Great Work' : ((p.task && p.task.en) || 'Building')
  const pendZh = p.nextStage ? `下一步：${p.nextStage.zh}` : (p.nextWork ? `下一件偉大工程：${p.nextWork.zh}` : '')
  const pendEn = p.nextStage ? `Next: ${p.nextStage.en}` : (p.nextWork ? `Next Great Work: ${p.nextWork.en}` : '')
  const zh = { mainGoal: projZh.startsWith('偉大工程') ? projZh : `偉大工程：${projZh}`,
    stage: `階段 ${stage}/${stageCount} ${(p.stageName && p.stageName.zh) || projZh}${p.stageGoal && p.stageGoal.zh ? ` — ${p.stageGoal.zh}` : ''}`,
    current: taskZh, headline: taskZh,
    step: `工程進度 ${pct}%（已送指令 ${sent.toLocaleString()}/${total.toLocaleString()}）`,
    subGoal: `工程進度 ${pct}%`, pending: pendZh }
  const en = { mainGoal: projEn.startsWith('Great Work') ? projEn : `Great Work: ${projEn}`,
    stage: `Stage ${stage}/${stageCount} ${(p.stageName && p.stageName.en) || projEn}${p.stageGoal && p.stageGoal.en ? ` — ${p.stageGoal.en}` : ''}`,
    current: taskEn, headline: taskEn,
    step: `Build progress ${pct}% (commands ${sent.toLocaleString()}/${total.toLocaleString()})`,
    subGoal: `Build progress ${pct}%`, pending: pendEn }
  return { ...zh, zh, en, creative: true, workId: p.workId || null, status: p.status || null,
    pct: p.pct ?? 0, stageNum: stage, stageCount, queueRemaining: p.queueRemaining ?? null,
    nextWork: p.nextWork || null, queue: p.queue || null }
}"""

for old, new, label in [
    (OLD, NEW, 'creativeGoalDisplay'),
    ("bot.chat('偉大工程開始：雲端王座・懸空城堡')",
     "bot.chat(`偉大工程開始：${(p && p.project && p.project.zh) || '偉大工程佇列'}`)",
     'announce'),
]:
    n = s.count(old)
    if n != 1:
        print(f'ANCHOR FAIL {label}: count={n}'); sys.exit(1)
    s = s.replace(old, new)
    print(label, 'ok')

ts = time.strftime('%Y%m%d%H%M%S')
shutil.copy2(path, f'{path}.bak-queue-{ts}')
open(path, 'w', encoding='utf-8').write(s)
print('patched', path, 'backup', f'{path}.bak-queue-{ts}')
