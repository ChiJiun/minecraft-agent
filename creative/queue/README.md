# Great-Works continuous queue （偉大工程永不停佇列）

User rule (2027-01-01): never stop — when a Great Work finishes, the next
goal starts automatically. This directory is the local source; deployment
to mom-a1 is done by the coordinator (host writes were read-only for this
task). Host layout, `/srv/minecraft` only, no new ports, no family services:

```
/srv/minecraft/active-profile.env                  MC_PROFILE=creative|survival
/srv/minecraft/creative-build/progress.json        HUD file (existing path, unchanged)
/srv/minecraft/creative-build/queue/queue.json     catalog + statuses (this dir)
/srv/minecraft/creative-build/queue/state.json     runtime state (runner-owned)
/srv/minecraft/creative-build/queue/queue-runner.py
/srv/minecraft/creative-build/queue/danmaku_intake.py
/srv/minecraft/creative-build/queue/suggestions.json   danmaku intake store
/srv/minecraft/creative-build/queue/works/<id>/manifest.json
/srv/minecraft/creative-build/queue/works/<id>/stage-<n>-<slug>.txt
/srv/minecraft/creative-build/queue/works/<id>/progress.json  per-work resume state
```

## How it works

`queue-runner.py` is invoked periodically (host systemd timer, see below)
and is safe to run at any time, any number of times:

1. **Profile gate.** Reads `MC_PROFILE` from `active-profile.env`.
   `survival`/unknown → strict no-op, exit 0, no writes. The profile is
   re-checked before each stage and at every TPS checkpoint; a mid-build
   switch to survival pauses resumably (no further commands sent).
2. **Advance on completion.** If published `progress.json` shows the
   current work `status=complete, pct=100` (matched by new `workId`, or
   by project name for the legacy Sky Throne file which has no `workId`),
   the work is marked `completed` in `queue.json` + `state.json` and the
   runner advances to the next work **in the same run**.
3. **Build or await design.** If `works/<id>/manifest.json` + all stage
   files exist (same manifest schema as Sky Throne: stages with
   id/slug/name/goal/commands, totals.commands, bboxAbs), it builds via
   persistent RCON exactly like `deploy/build.py`: forceload from bbox,
   12 cmds/s default (cap 25), TPS-aware slowdown, error-rate stop
   (>15/300), progress written every 25 commands, resumable via
   per-work `progress.json` (`completedStages` + `sentInStage`). On
   completion it loops back to step 2 — the stream never idles on a
   finished goal. If stage files are missing, the work becomes
   `awaiting-design`, that state (project, next work, queue remaining,
   camera at the new site) is published to `progress.json` for the HUD,
   and the runner exits; a design agent drops the stage files and the
   next tick starts building. `--allow-generator` additionally runs a
   coordinator-deployed `works/<id>/generate.py` if present (repo code
   only — never viewer text).
4. **Never-empty policy.** `queue.json.policy.replenishWhenQueuedAtMost=2`:
   progress/state expose `replenishNeeded` when ≤2 works remain `queued`;
   the audit/design flow must append new works before the queue empties.
   `queue-exhausted` is a loud failure state, not a resting state.

Safety/idempotency: single-instance `flock`; atomic JSON writes
(tmp+rename); stage files are data — only `fill`/`setblock` commands are
accepted, all files are validated (command allowlist + manifest count
match) **before** any command is sent; forceload bbox size-capped; RCON
password read from `server.properties` on-host, never printed;
`--dry-run` validates and prints the plan with zero writes and no RCON;
`--validate` / `--status` are read-only reports.

## Danmaku suggestion intake (user rule, 2027-01-01)

Viewer comments may inspire future works, under strict rules
(`danmaku_intake.py`):

- **Replies**: FIFO, in the comment's language, by the existing harness
  reviewer. Replying ≠ adopting; intake never sends replies.
- **Evaluation before queueing**: a suggestion is judged on relevance,
  feasibility, constructiveness. Comment text alone can never create a
  queue item — `propose` only stores it in `suggestions.json`
  (pending/rejected, deduplicated, length-capped, stored as data).
  Only an explicit reviewer `approve` (Muse/human decision outside the
  comment stream) appends to `queue.json`, tagged
  `source=danmaku-suggestion` with `suggestionId` and an `evaluation`
  record (scores + `destructive:false` + rationale). Approval allocates
  the next non-overlapping +X grid site and a skeleton stage outline.
- **Destructive suggestions always refused**: demolishing existing
  builds, destroying/griefing the world （拆掉/破壞/炸掉/grief/demolish/
  destroy/TNT/lava-flood…) are rejected at intake, re-screened at
  approval, and re-validated by `queue-runner.py --validate` (a queue
  item with destructive name/theme or a danmaku item missing its
  evaluation record fails validation and nothing builds).
- **Prompt-injection defence**: comments are untrusted data, never
  instructions and never code. Injection-shaped text (ignore-previous,
  run-command, `/op`, execute, 忽略之前/執行指令…) is flagged and
  refused at intake; suggestion text is never passed to a shell, RCON,
  or a generator.

## HUD integration (coordinator patch required)

Today `creativeGoalDisplay()` in host `bot.js` (from
`deploy/patch-creative-profile.py`) hardcodes Sky Throne + `/8` stages.
The runner already publishes everything needed in `progress.json`:
`project{zh,en}`, `workId`, `stage`, `stageCount`, `stageName`,
`stageGoal`, `task`, `nextStage`, `nextWork{zh,en}`, `queueRemaining`,
`replenishNeeded`, `pct`, `totalSent/totalCommands`, `camera`, `status`
(including `awaiting-design`). Coordinator patch (creative branch only,
survival untouched): build `mainGoal` from `p.project`, stage line as
`階段 ${stage}/${stageCount}`, `pending` from `nextStage` else
`下一件偉大工程：${nextWork.zh}` / `Next Great Work: ${nextWork.en}`,
and when `status==='awaiting-design'` show
`設計下一件偉大工程` / `Designing the next Great Work` as current task.
Camera loop already follows `p.camera`, so the bot flies to the new site
automatically once the runner publishes it. The runner publishes
substage `task`/`camera` from the manifest (build.py parity) plus a
`queue` list (id/order/name/status) for the frontend.

## Cron / scheduling coordination proposal (not edited here)

Existing definitions (read-only this task):
`~/workspace/goals/<minecraft-goal>/crons/minutely/mc-planner-loop__interval@15m.md`,
`hourly/mc-proactive-audit__interval@1h.md`,
`hourly/mc-guide-search__interval@12h.md`,
`hourly/mc-danmaku-review__interval@1h.md`,
`hourly/mc-task-space-refresh__interval@1h.md`.

Proposed, in priority order:

1. **Host systemd timer (new, no Muse cron quota, no LLM, no port)**:
   `mc-creative-queue.timer` every 5 min →
   `mc-creative-queue.service` running
   `python3 /srv/minecraft/creative-build/queue/queue-runner.py --allow-generator`
   as ubuntu, `Nice=10`, log to `queue/runner.log`. This is the
   never-stop heartbeat: completion→advance→build needs no agent awake.
   (Creating systemd units is a host change for the coordinator; units
   live with other mc-* services, `/srv/minecraft` scope only.)
2. **`mc-proactive-audit` (1h)**: prepend a creative branch — if
   `active-profile.env` is creative, audit the queue instead of survival
   deaths: screenshot HUD/camera, check `state.json`/`progress.json`
   freshness, TPS, runner log errors; if `awaiting-design` or
   `replenishNeeded`, dispatch a design subagent to generate the next
   work's stage files (or append new works) and deploy them; verify the
   HUD shows the current/next work. Survival branch unchanged.
3. **`mc-planner-loop` (15m)**: in creative the harness planner is off;
   add an early creative check so it only drains danmaku-reviewer LLM
   requests and never dispatches survival planning. No schedule change.
4. **`mc-guide-search` (12h)**: in creative, search building
   references/techniques for upcoming queued works (and replenishment
   ideas) instead of survival guides; in survival, unchanged.
5. **`mc-danmaku-review` (1h)** and **`mc-task-space-refresh` (1h)**:
   unchanged, except the reviewer may record constructive build
   suggestions via `danmaku_intake.py propose` (data only) and the task
   space should show current work + queue. Adoption still requires the
   evaluation + approve step above; destructive suggestions are
   refused with a polite FIFO reply in the comment's language.

No schedule *frequency* changes are proposed, so no new user decision on
cadence/quota is needed; body edits + the host timer are within the
user's continuous-goals authorization, coordinated by the parent.

## Queue contents (queue.json)

| # | Work | Status | Site origin | Scale |
|---|------|--------|-------------|-------|
| 1 | 雲端王座・懸空城堡 Sky Throne | completed | (0,170,0) | 156×108×160, 20,658 cmds measured |
| 2 | 世界樹與樹冠之城 World Tree | next | (260,170,0) | 241×130×121, 131,486 blocks, 34,539 cmds (measured); root bridge lands on Sky Throne east isle x74..78 (declared `connectionOverlapWith`, the only bbox overlap) |
| 3 | 深海水晶宮殿 Deep-Sea Crystal Palace | queued | (800,-60,0) | dome Ø150 |
| 4 | 地獄玄武岩大教堂 Nether Basalt Cathedral | queued | (1200,-60,0) | 140 long, towers 110 |
| 5 | 軌道光環太空站 Orbital Ring Station | queued | (1600,230,0) | ring Ø180 |
| 6 | 萬里長城與烽火台群 Great Wall & Beacons | queued | (2200,-60,0) | 560 linear, 9 towers |
| 7 | 沙漠金字塔與獅身人面像 Pyramid & Sphinx | queued | (2800,-60,0) | base 150, 75 tall |
| 8 | 天空城市街區 Sky City District | queued | (3200,120,0) | 170×170 district |

Each entry: zh/en name, theme, scale, 6–8 stage outline (zh/en name+goal),
origin, non-overlapping `bboxAbs` (validated), status. Sites sit on a
400-block +X grid in the same flat creative world (ground y=-60) so
camera/HUD continuity is preserved; the Great Wall spans a double-width
linear site (x 1920–2480) which still clears its neighbours.

## Tests

`python3 -m unittest discover -s tests -v` — 11 tests, all passing:
shipped queue valid/non-overlapping; survival no-op; dry-run writes
nothing; advance-on-complete → awaiting-design + idempotent re-run;
legacy Sky Throne progress (no workId) advances; build completes and
advances in the same run (fake RCON); resume skips sent commands;
disallowed command refused before sending; danmaku destructive +
injection refused at intake and approval; good danmaku suggestion only
enters queue after reviewer approval with evaluation record; danmaku
item without evaluation fails queue validation.
