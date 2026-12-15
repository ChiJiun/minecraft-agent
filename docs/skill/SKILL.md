# Minecraft Play and Livestream

## Environment and boundaries

- The game runs on the game VM (Ubuntu 22.04 ARM64, 4 cores, 24 GB). The server is Paper 1.21.4 at `<MC_HOME>/server`, listening only on 127.0.0.1:25565, offline mode, version pinned at 1.21.4 — do not upgrade.

- The bot is at `<MC_HOME>/bot/bot.js`, using mineflayer 4.39.1, mineflayer-pathfinder, and prismarine-viewer 1.33.0. Its username is muse; do not rename it — a rename creates a new player and loses inventory and position.

- Node 22 is in `/opt/node/bin`; use it and do not install a global Node. Plugins install only inside `<MC_HOME>/bot` at pinned versions; confirm 1.21.4 compatibility first.

- The livestream is prismarine-viewer on fixed port 3007, public URL https://<viewer-host> ; changing the port breaks the stream. First person by default, switchable view, smoothness over latency.

- If the game VM is shared with other services, operate only on the Minecraft directory and services; do not read, modify, or restart other services, the firewall, SSH, or other users' directories.

- A new public URL or port needs the user's approval first; do not change Cloudflare or the firewall yourself. Touch only `<MC_HOME>` and the mc-bot and mc-server services.

## Connection and deployment

- Raw outbound TCP from Muse's VM is blocked, so direct SSH to a public IP does not connect. Confirm Tailscale is connected, then use ProxyCommand through the Tailscale tunnel to reach the game VM.

- SSH connections use environment-variable placeholders (see docs/deployment-ssh.md); never write real hosts, key paths, or proxy contents into the repo.

- Back up bot.js before editing it; the original random-walk template backup is `bot.js.bak-20261213` — keep it. Validate syntax with `/opt/node/bin/node --check` before writing.

- **Deploy as soon as fixed (explicit user instruction, 2026-12-13, replacing the earlier 30-minute cooldown)**:
  - Deploy every fix; do not accumulate changes waiting out a cooldown. The user accepts a roughly 30-second livestream interruption on restart.
  - Static files (viewer index.html/index.js bundle, etc.) are uploaded only, **without restarting mc-bot**; verify with cache-busting.
  - Once a bot.js change passes validation (node --check, backup), deploy and restart immediately. Still avoid simultaneous deployments by multiple agents: coordinate with the deploy-guard mutex, and confirm the bot is not in combat or in low-health danger before deploying.
  - Deployment always goes through `<workspace>/minecraft/deploy-guard.sh`; never restart by hand.
  - After a real deployment, wait for the log to show world entry and viewer port 3007, then confirm https://<viewer-host> returns 200 before calling it done; note the restart count and reason in the report.

- Check status with `journalctl -u mc-bot -n 50 --no-pager` and `systemctl is-active mc-bot mc-server`. The bot log should periodically output coordinates, health, hunger, game time, current goal, and an inventory summary; judge progress by log evidence, never fabricate.

## Survival play

- The bot runs autonomously long-term, not as a one-off session. The behavior loop advances through progression: gather wood and basic materials, craft planks/sticks/crafting table/wooden tools, find food, build shelter, upgrade tools, explore, and mine.

- Survival first. Have shelter or dig in before dark, avoid combat at low health, find food first at low hunger. Never use creative mode or cheat commands to change progress.

- Every behavior needs a timeout and error handling. If stuck, retry or switch goals; after death and respawn, keep going; disconnects are handled by systemd restart. Avoid meaningless spinning in place and repeatedly failing the same goal.

- When gathering, walk beside the target block, look at it, then mine; after mining, confirm the drops entered the inventory. After crafting, confirm the inventory change; on failure, record the reason and take another path.

- Accumulate capability with Voyager's skill-library method: turn verified behaviors into reusable functions, record preconditions and verification, and update this skill or the bot's behavior modules — rather than installing unknown third-party skills or MCPs.

- External Minecraft MCPs and skills are almost all Mineflayer wrappers with the same core as the current stack. To adopt one, audit the source, pin the version, and assess dependencies first; never run npx latest directly. Research notes: `<workspace>/minecraft/research-skill-mcp.md`.

- Mature plugins worth evaluating: mineflayer-collectblock, mineflayer-tool, mineflayer-auto-eat, mineflayer-armor-manager, mineflayer-pvp. Before adding a plugin, confirm version compatibility and necessity; add one at a time and verify.

## Livestream view and smoothness

- First person comes from the viewer option `firstPerson: true`. Once the client receives a position packet with pitch it enters first person and disables OrbitControls, and the page cannot switch back — so switching must change on the server whether packets carry pitch, then reload the page.

- The view-switch button lives on the livestream page, same port 3007, no new public port. First person by default. Switching must complete instantly on the client — no reload, no socket reconnect, no chunk reload; both views share the same world data and only swap camera control. Reload-based switching re-receives chunks and rebuilds meshes; the user has explicitly said that is too slow, so do not use it.

- First load must also be fast: long cache headers for static assets, a clear loading screen while loading, no blank screen or half-built terrain.

- Patched prismarine-viewer files are kept separately in `<MC_HOME>/bot/viewer-patch/`, with notes on what changed and how to reapply after an npm reinstall. Back up originals before editing node_modules.

- Smoothness first, latency can be sacrificed. Turn with segmented interpolation and rate limits, never snap the head. While moving, look smoothly toward the movement direction or target; while mining or interacting, look at the target; avoid staring at the ground or sky for long.

- viewDistance affects viewer-side rendering load and chunk-loading stutter; shrink it moderately in exchange for frame rate. Confirm socket.io uses websocket rather than polling; if it degrades, find the cause without changing Cloudflare or the firewall.

- The view may deliberately buffer a few tenths of a second for interpolation to smooth out network jitter. Judge bottlenecks separately across viewer-device WebGL rendering, network jitter, chunk loading, and how the bot turns its head, and report what was actually adjusted.

- The livestream page needs a HUD overlay: a 9-slot hotbar at the bottom with item icons, counts, and selected-slot highlight, plus health, hunger, experience bar, center crosshair, and the current goal in small text. Data comes from the bot via socket events or a status endpoint on the same port 3007; item icons prefer the viewer's existing 1.21.4 textures, falling back to name text — never broken images.

- Viewing experience is the top priority; latency is unlimited. The client uses position/view interpolation buffering for continuous smoothness; 300–1000ms of latency is acceptable. Rebuild the viewer client bundle or write a custom frontend when needed, keeping socket-protocol compatibility and backing up originals. If view switching can be per-viewer on the client, prefer that.

- First person has no hand model; the camera sits at eye height following yaw and pitch. Explain this limit clearly to the user and do not overpromise immersion.

## Operational coherence

- Read `references/playbook.md` first: it collects the Voyager skill-library method, the survival reflex layer, the opening critical path, and coherence rules. External skills and memory may contribute methods and knowledge; third-party code is audited and version-pinned first.

- Only one main task at a time. Switch only when it is done, clearly failed, or an emergency hits; goal switches need hysteresis and a logged reason — no switching goals every few seconds or declaring exploration complete while standing still.

- Reflex layer and planning layer are separate. Auto-eating, combat or fleeing, and night shelter are reflexes; after the emergency, return to the original task. The planning layer follows the opening critical path: bed, stone tools, and food first; economy before building.

- Fixed action order: look at the target, move into range, equip the right tool, execute, verify, pick up drops. Gathering and crafting chains run to completion; do not mine one block then wander off.

- Long-term memory records base, bed, and chest locations, completed and failed tasks, and skill-library functions' preconditions and verification. Restore context after restart.

## Cost guard

- Planning and audit frequency follow task risk and available quota; when quota is short, reduce non-urgent planning frequency without affecting reflex-layer survival.
- Do not store quota, account, or host status in the repo.

## Reporting

- Report play progress with evidence: coordinates, health, hunger, inventory items, current goal, and log excerpts. Distinguish verified, in progress, and unconfirmed.
- When verifying the livestream or any web view, actually screenshot it and look at the image/video content yourself; take consecutive screenshots or record video to judge smoothness when needed. HTTP 200, DOM, or logs cannot prove the view is correct — that is how a fully black screen slipped through.
- Cap simultaneous livestream viewers to stay within the 10TB/month outbound traffic budget. When full, show a friendly notice with automatic retry, release slots when idle, record traffic usage, and degrade automatically near the quota.

- What the user wants to see is smooth first-person play. After deploying or switching, ask the user to refresh the livestream page to confirm, and explain what the bot is doing now.

- Do not use the user's Minecraft or Microsoft account, password, or verification codes. The bot plays on a local offline-mode server and needs no user account.

- **Night risk definition NIGHT_RISK_V1 (2026-12-14, user: risk exists only if mobs can spawn)**: no dusk-clock cutoff. First surface hostile spawns: clear tod13188, rain 12969, thunderstorm 12648; last spawns: clear 22812 / rain 23031 / thunderstorm 23352. Dusk light is safe to keep working; judge only by distance back to bed/shelter plus sealing-in lead time (`state.nightRisk.level=dusk/return/spawn/hostile`, `secondsToSpawn`, `leadSeconds`). Underground/shadowed blocks with block light 0 and internal light <=7 are a spawn risk even in daytime; torch block light >0 means no spawn underfoot; nearby hostiles <=16 or low health move the deadline earlier. Only in true spawn darkness, act by tier: sleep if there is a bed, tier2 work in a lit base, tier3 limited night travel, otherwise seal in.
