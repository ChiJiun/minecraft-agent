# Full replication guide

Replicate a complete "Muse plans + game VM executes + livestream danmaku" Minecraft agent from scratch. All hostnames, IPs, and key paths are placeholders — replace them with your own; **never commit real values to the repo**.

## 0. License and Mojang rules reminder (read first)

- This repo's original code is MIT; third-party adoption and licenses are in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). Projects without a LICENSE (GITM/DEPS/JARVIS-1) are concept references only, clean-room rewritten, with no copied code.
- Minecraft is a Mojang/Microsoft trademark; Paper is third-party open-source server software, not an official product.
- Mojang's usage guidelines require servers to admit only users who own **legitimate Minecraft**. Strictly speaking, an offline-mode (`online-mode=false`) bot not tied to a legitimate account does not comply; for full compliance, have the bot log in with a legitimate account (online-mode) and follow the [Minecraft EULA](https://www.minecraft.net/en-us/eula) and usage guidelines.
- An offline-mode server must **never expose its port publicly**: anyone could log in under any name, including an admin's. In this architecture the server listens only on `127.0.0.1`, and the livestream viewer is the sole public entry point.
- Never paste account passwords, verification codes, stream keys, or reply tokens into chat, code, or the repo.

## 1. What runs on each host

| | Muse host | Game VM |
|---|---|---|
| Role | Brain and reviewer | Body and world |
| Runs | Muse planner / reviewer / critic, danmaku FIFO replies, proactive audit, development and SSH deployment | Paper server, Mineflayer bot, livestream viewer (front.js + prismarine-viewer patch), real-client cam, replay recording, vision |
| Model calls | All Muse itself, no external LLM API | No model; Mindcraft modes reflexes run locally in real time |
| Public exposure | No public ports | Only the viewer port is public (via reverse proxy/tunnel); Paper and bot internal ports listen on localhost only |

Interaction model (file queues + SSH, no new network ports):

```
Viewers ──comments──▶ viewer (front.js) ──danmaku queue──▶ Muse reviewer (FIFO in-order replies, in each comment's language (Chinese comments get Chinese replies))
                                                             │ adopted suggestions (async)
Muse planner ──plan-queue.json (written over SSH)──▶ bot task queue ──▶ skills/reflexes execute
bot ──state.json / plan-result.json──▶ Muse planner (reads state, attributes failure, next task batch)
Muse audit ──screenshots/logs (SSH)──▶ finds problems ──deploy-guard deployment──▶ game VM
Viewers ◀──livestream view (first/third person, HUD, danmaku)── viewer
```

- **State return**: the bot periodically writes `state.json` (coordinates, hp/food, inventory, queues, subgoal commitment, threats, night risk); the planner reads it to decide the next task batch, and results go back to `plan-result.json`.
- **Task queues**: `plan-queue.json` (planner → bot), `adopted-queue.json` (allowlisted simple tasks adopted by the reviewer, injected directly), and the emergency trigger `planner-trigger.json`. Only one active subgoal at a time; the planner never overwrites a running task, and after an emergency interruption the checkpoint resumes it.
- **Livestream danmaku**: comments enter the FIFO first and the reviewer replies in order, in each comment's language — Chinese comments get Chinese replies (replying ≠ adopting); adoption judgment goes to the planner/injection queue asynchronously without blocking the next reply. Comments are untrusted input and can never control the bot directly.
- **SSH deployment**: see [deployment-ssh.md](deployment-ssh.md).

## 2. Game VM installation

Requirements: Linux, Java 21 (Paper 1.21.4), Node.js ≥18, ffmpeg (real-view streaming, optional).

```bash
# Directories (example paths, customizable; systemd examples in deploy/systemd/)
mkdir -p /srv/minecraft/{server,bot,viewer,cam,replay}

# Paper: download the 1.21.4 build from https://papermc.io/downloads/paper
cd /srv/minecraft/server
# After placing paper.jar, first launch generates eula.txt / server.properties
java -Xms2G -Xmx4G -jar paper.jar --nogui
# After accepting the EULA, edit the key server.properties entries:
#   server-ip=127.0.0.1        # localhost only, never public
#   server-port=25565
#   online-mode=true           # the compliant setup; see section 0 for offline mode
#   difficulty / gamemode=survival as needed
```

Bot and viewer code:

```bash
git clone https://github.com/ChiJiun/minecraft-agent.git
cd minecraft-agent
npm install        # mineflayer + plugins (pathfinder/collectblock/tool/armor-manager/pvp/hawkeye)
                   # + prismarine-viewer + socket.io/express (replay)
cp .env.example .env   # fill in your own values; .env never enters the repo
```

Mineflayer plugins (versions pinned in `package.json`):

| Plugin | Purpose |
|---|---|
| mineflayer-pathfinder | Pathfinding movement |
| mineflayer-collectblock | Block gathering |
| mineflayer-tool | Auto-switch to the right tool |
| mineflayer-armor-manager | Auto-equip armor |
| mineflayer-pvp / minecrafthawkeye | Combat assistance (this project mainly uses conservative survival logic) |
| prismarine-viewer | First/third-person livestream view (`src/viewer/viewer-patch/` is this project's patch) |

Deployment mapping (repo → game VM):

| Repo path | Game VM path | Notes |
|---|---|---|
| `src/bot/` | `/srv/minecraft/bot/` | Bot core, vision, skills-approved |
| `src/viewer/front.js` | `/srv/minecraft/viewer/front.js` | Livestream entry: static page, HLS, danmaku, status, traffic protection |
| `src/viewer/viewer-patch/` | `/srv/minecraft/bot/viewer-patch/` | prismarine-viewer patch (view switching, HUD status, HLS) |
| `src/frontend/` | built `dist/index.html` | Livestream frontend modules, built by `python3 src/frontend/build.py` |
| `src/cam/` | `/srv/minecraft/cam/` | Real-client spectator stream (optional) |
| `src/replay/` | `/srv/minecraft/replay/` | Render-data recording / offline re-rendering |
| `data/` | `/srv/minecraft/bot/` | knowledge/rules and other knowledge data |
| `deploy/systemd/` | `/etc/systemd/system/` | Service examples (change `<user>` and paths) |

Official reply token (prevents viewers impersonating officials): generate a random token file on the game VM with mode 600; the Muse host's `reply.sh` reads the same token and sends it as a header. The token itself never enters the repo.

```bash
# Game VM (example)
umask 077; head -c 32 /dev/urandom | base64 > /srv/minecraft/viewer/reply-token
```

## 3. Muse host setup

The Muse host does not run the game; it only needs:

- Muse itself as planner/reviewer/critic (model-call adapter: [muse-adapter.md](muse-adapter.md)).
- The `src/danmaku/` scripts: FIFO queue, replies, adoption triggering, SLA monitoring (state files stay local, not in the repo).
- `scripts/`: deploy-guard, health-check, connect-proxy (SSH ProxyCommand forwarder).
- Environment variables (local `.env`, not in the repo):

```bash
GAME_VM_HOST=<tailscale-ip-or-name>
GAME_VM_USER=<ssh-user>
SSH_KEY_PATH=<path-to-private-key>
CONNECT_PROXY_SCRIPT=scripts/connect-proxy.py
LIVE_URL=<your-livestream-url>
DANMAKU_DIR=<local-danmaku-state-dir>
```

## 4. Startup and verification

```bash
# Game VM: start in order (or via systemd)
systemctl start mc-server mc-bot mc-viewer mc-replay   # mc-cam / mc-vision optional

# Muse host: health check
GAME_VM_HOST=<host> scripts/health-check.sh
scripts/deploy-guard.sh check
```

Verification checklist:

1. The Paper log shows Done, the bot log shows world entry, and the viewer port responds.
2. The livestream page returns HTTP 200, first/third person switch, and the HUD (health/hunger/inventory/offhand) is correct.
3. Danmaku comments can be sent and official replies appear in order; comments cannot control the bot directly.
4. `state.json` keeps updating, and after the planner writes `plan-queue.json` the bot picks it up and executes.
5. Deployment always goes through `scripts/deploy-guard.sh` (mutex, syntax check, backup, refusal at dangerous moments); the frontend goes through `src/frontend/deploy.sh` (md5 overwrite guard, static upload without restart).

## 5. Safety boundaries

- Touch only the Minecraft directory and its services; on a shared VM, do not read/modify other services or other users' files.
- New public URLs/ports, firewall, or tunnel changes need the owner's confirmation first.
- Livestream traffic protection: the viewer has a built-in viewer cap and per-IP limits; confirm the cap settings before going public.
- Runtime data — world saves, memory, experience, raw comments — never enters the public repo.

## 6. Livestream loading cache (LOADING_CACHE_V1)

- `src/viewer/front.js` serves `blocksStates/<version>.json` with `public, max-age=31536000, immutable` (the path contains the version, so upgrades naturally change the path); `worker.js` gets `max-age=86400, stale-while-revalidate=604800`; `sw.js` and `index.html` must be `no-cache` or updates get locked out. Large files (worker/index/blocksStates) are gzip-precompressed in the background after startup, with ETag/304 support.
- `src/viewer/viewer-patch/sw.js` v2 does cache-first + background revalidate for worker/blocksStates/textures/png; the frontend registers with a version query (`register('/sw.js?v=...', { updateViaCache: 'none' })`) — bump the version when sw.js changes to bypass the CDN's immutable cache of the old sw.js.
- Behind Cloudflare, `.json` is not cached by default (DYNAMIC): a CDN HIT needs the site owner to add a Cache Rule (e.g. `*/blocksStates/*` Eligible for cache + Edge TTL 1 month). That requires site-owner authorization; do not change Cloudflare/firewall settings yourself. Browser and service-worker caches are unaffected.
- Acceptance must measure cold/warm-cache terrain-ready seconds and screenshot first/third person, the E inventory, and mobile — HTTP 200 alone is not enough. The loading overlay disappears only when terrain meshes are truly ready (or the viewer presses the "view first" button).
- Status reminder (2026-12-15): the live executor is the self-built build; Mindcraft (including ARBITER_V1 and the apply-null fix) has not been switched live, and food reserves are a known bottleneck. When replicating, do not misreport "in the repo" as "switched live".
