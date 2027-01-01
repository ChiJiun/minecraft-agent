# Creative profile integration (deployed 2027-01-01)

Live on mom-a1: profile=creative, world-creative (flat, seed
-5347629841899093047, ground y=-60), Sky Throne built 8/8 stages,
20,658/20,658 commands via RCON at 12/s, TPS 20.0 throughout.

- `patch-creative-profile.py` — MC_PROFILE=creative gates (bot.js
  mainLoop->builder camera loop, skill/reflex/dispatch refusal, bilingual
  HUD goalDisplay from progress.json; overlay queue consumption off;
  harness planner/adoption/death-review off, danmaku replies stay;
  index.html goal title + zh/en select). Backups `*.bak-creative-<ts>`
  beside each patched file on host. Survival profile = no-op.
- `build.py` — persistent-RCON builder, resumable via
  /srv/minecraft/creative-build/progress.json, TPS-aware rate control,
  substage camera written to progress for the bot HUD/camera loop.
- `shots/` — MuseCam HLS frames (stage1, stage2, complete).

Host state: /srv/minecraft/creative-build/{stage-*.txt,manifest.json,
build.py,progress.json,build.log}; forceload 121 chunks over build bbox;
bot parked (42,196,56) looking at (0,180,0); MuseCam spectator spectating
muse. Switch back: `/srv/minecraft/switch-profile.sh switch survival --yes`
(dry-run verified). Not yet pushed to GitHub.

## World Tree + continuous queue (deployed 2027-01-01)

- Queue live at `/srv/minecraft/creative-build/queue/` (queue.json,
  queue-runner.py, danmaku_intake.py, works/world-tree/{manifest,hud,
  stage-1..8.txt}); Sky Throne progress archived as
  `progress-skythrone-complete.json`; pre-build world backup
  `backup-world-creative-pre-worldtree-20270101055908.tar.gz` (2.0M).
- World Tree origin (260,170,0), bbox x74..314 y139..268 z-61..59,
  34,539 commands; root-bridge landing x74..78 is a declared
  `connectionOverlapWith: [sky-throne]` (only bbox overlap).
- HUD dynamic: `patch-queue-hud.py` (QUEUE_HUD_V1) — creativeGoalDisplay
  reads project/stage/stageCount/task/nextStage/nextWork/queue from
  progress.json, awaiting-design zh/en; survival untouched. Deployed via
  deploy-guard (414/414 tests), bot rejoined, stream 200.
- `mc-creative-queue.timer` (5min, enabled) + `.service` (oneshot,
  ubuntu, Nice=10, --rate 12 TPS-aware, flock single-instance, log
  queue/runner.log; units in deploy/systemd/). Timer first trigger
  started the World Tree build 06:03:34 UTC; forceload 112 chunks.
- Cron bodies (audit/planner/guide) gained creative branches, frequency
  unchanged. Danmaku suggestions: intake propose/evaluate/approve only,
  destructive never adopted.
