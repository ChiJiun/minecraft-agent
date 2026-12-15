# Schedule examples

Schedules come in two kinds: systemd services on the game VM run the resident processes; schedules on the Muse host handle the planner, audit, danmaku backup, and knowledge updates. Before creating a schedule, explain its frequency, purpose, and how to stop it to the user; never create paid services or external LLM APIs on your own.

## Game VM (systemd)

Examples live in `deploy/systemd/`: `mc-server` (Paper), `mc-bot` (bot), `mc-viewer` (livestream entry), `mc-cam` (optional real view), `mc-replay` (replay recording), `mc-vision` (optional vision). Before copying them to `/etc/systemd/system/`, change `<user>`, the working directory, and the `.env` path to your own values, then `systemctl daemon-reload` and start and verify them one by one.

## Muse host (suggested frequencies)

| Schedule | Suggested frequency | Purpose | Stop / slow-down condition |
|---|---|---|---|
| Planner wake-up | Event-triggered + 10-minute backup | Plan the next batch at task boundaries, low queue watermark, death/low health | Do not wake when the queue is healthy and there are no events |
| Proactive audit | Every 30 minutes | Screenshots/recordings, logs, death and repeated-failure checks; deploy fixes as they land | After several rounds with no P0/P1, suggest slowing down and wait for the user |
| Guide/knowledge updates | Hourly | Add techniques and knowledge for the current stage; never restart the bot for a knowledge update | End silently when there is nothing new of value |
| Danmaku backup | Hourly | Catch up replies the watcher missed, keeping FIFO and dedupe (replies follow each comment's language; Chinese comments get Chinese replies) | Finish fast when no comments are overdue |
| State/task-space refresh | Hourly | Sync deaths, advancements, brain log, comments, and architecture status | Do not rewrite when nothing changed |

See `deploy/cron.example` for cron format examples; adjust actual command paths, timezone, and Muse scheduling tools to your environment. Schedules must not store tokens, passwords, or real host information in the repo.
