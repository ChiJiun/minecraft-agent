# SSH deployment notes (Muse host × game VM split)

## Division of labor

| Role | Responsible for |
|---|---|
| Muse host (where Muse runs) | planner / reviewer / critic, danmaku FIFO, audit, development and deployment commands |
| Game VM | Paper server, Mineflayer bot, livestream viewer, replay recording |

The game VM runs only Minecraft-related services; the bot connects only to the local server, the livestream viewer is the sole public entry point, and the server port is not exposed publicly.

## Connection concept (Tailscale + ProxyCommand)

Raw outbound TCP from the Muse host is restricted, so SSH reaches the game VM through a Tailscale private-network tunnel: a small local program forwards SSH traffic into the Tailscale tunnel, and `ProxyCommand` points at that forwarder.

```bash
# Placeholders — use your own host and key; never commit real IPs/hostnames/key paths to the repo
ssh -i <SSH_KEY_PATH> \
  -o ProxyCommand="python3 <CONNECT_PROXY_SCRIPT> %h %p" \
  <SSH_USER>@<GAME_VM_TAILSCALE_IP>
```

Environment variables (local `.env` only, never in the repo):

```bash
GAME_VM_HOST=<tailscale-ip-or-name>
GAME_VM_USER=<ssh-user>
SSH_KEY_PATH=<path-to-private-key>
CONNECT_PROXY_SCRIPT=<path-to-proxy-script>
MC_HOST=127.0.0.1
MC_PORT=25565
VIEWER_PORT=3007
```

## Interaction model (state return / task queues / livestream danmaku)

- **Planning**: the Muse planner reads the `state.json` the bot returns (coordinates, hp/food, inventory, queues, subgoal commitment, threats, night risk) and writes `plan-queue.json` over SSH; the bot picks it up and executes, writing results to `plan-result.json`. Only one active subgoal at a time; after an emergency interruption the checkpoint resumes it, and the planner never overwrites a running task.
- **Audit**: Muse periodically reads logs over SSH and screenshots the livestream; problems are fixed and deployed through deploy-guard (below), shipped as soon as fixed, never batched.
- **Danmaku**: viewer comments enter the viewer queue and the Muse reviewer replies in FIFO order (replies follow each comment's language — Chinese comments get Chinese replies; replying ≠ adopting). Adopted allowlisted simple tasks are injected into the bot via `adopted-queue.json`; complex suggestions go to the planner asynchronously without blocking the next reply. Comments can never control the bot directly.
- **Livestream**: the viewer is the sole public entry point (first/third person, HUD, danmaku, traffic cap); Paper and bot internal ports listen on localhost only.
- Full replication steps: [replication.md](replication.md).

## deploy-guard flow

Deployment always goes through the guard script; never restart by hand:

1. **Mutex**: local flock + remote lock, so multiple agents do not deploy at once.
2. **Syntax check**: if `node --check bot.js` fails, do not deploy.
3. **Backup**: the old remote version is backed up first for rollback.
4. **Safety check**: refuse deployment while the bot is at low health, in combat, or in danger in water; wait for safety or an explicit force.
5. **Cooldown**: normal deployments are spaced out; only emergency fixes (death loop / livestream outage) use the emergency reason.
6. **Verification**: after deploying, wait for the log to show world entry and the viewer port, then confirm the livestream page returns HTTP 200.
7. **Static files**: frontend files are uploaded without restarting the bot, verified with cache-busting.

```bash
deploy-guard.sh check                 # status only
deploy-guard.sh bot                   # batch-deploy bot.js
deploy-guard.sh bot --emergency "reason" # emergency deployment
deploy-guard.sh static <local> <remote-under-bot-dir>
```

## Non-public principles

- Never publish: real IPs, hostnames, SSH key path details, tokens, passwords, world saves.
- If the game VM is shared with family: touch only the Minecraft directory and its services; do not read/modify/restart other services or other users' files.
- New public URLs/ports, firewall, or tunnel changes need the owner's confirmation first.
