# Replication acceptance checklist

When someone hands Muse only the repo link, use this checklist to verify the replication actually succeeded. Every item needs evidence; an HTTP 200, a log line, or a document existing does not by itself prove the view and behavior are correct.

## Fresh clone

- [ ] `git clone https://github.com/ChiJiun/minecraft-agent.git` succeeds, with the right branch roles: `main` is the external integration build, `self-built` is the complete self-built build.
- [ ] `bash scripts/bootstrap-check.sh --test` passes.
- [ ] `.env` is created from `.env.example` with your own values; the repo diff has no tokens, passwords, sessions, world saves, or real host information.
- [ ] Node.js, Java, Paper 1.21.4, and dependency versions match the docs; external-code licenses have been read in `THIRD_PARTY_NOTICES.md`.

## VM / Paper / bot

- [ ] Paper listens only on localhost or a private network; offline-mode is not exposed to the internet.
- [ ] online-mode uses your own legitimate Minecraft account; the credential cache stays local.
- [ ] Bot login, movement, gathering, crafting, eating, night survival, and reconnect have log/state evidence.
- [ ] Task commitment, delta verification, failure classification, and checkpoint resume are each verified at least once; anything not naturally triggered is marked awaiting verification.

## Viewer / danmaku / replay

- [ ] Viewer first/third person, HUD, hotbar, offhand slot, inventory, and mobile layout look correct in screenshots.
- [ ] Loading, reconnect, viewer cap, and traffic protection are verified.
- [ ] Cold/warm-cache loading measured to terrain-ready in seconds (target: warm cache <5s); if missed, report measured numbers and the blocker (e.g. CDN Cache Rule not set).
- [ ] `blocksStates/<version>.json` returns an immutable long cache, `sw.js`/`index.html` return no-cache; inventory icons all load or show name fallbacks, no broken images.
- [ ] If the socket.io client fails to load, the page does not go black (io guard) and the console has no `io is not defined`.
- [ ] Danmaku comments only enter the suggestion queue; official replies (following each comment's language; Chinese comments get Chinese replies) are FIFO, deduplicated, allowlist-adopted, and safety-gated, all verified.
- [ ] Replay recording and offline re-rendering verified for at least one segment; long-term retention and disk cap explained.

## Schedules and operations

- [ ] systemd unit examples are adapted to your own user/paths, started one by one, and their logs checked.
- [ ] Planner, audit, danmaku backup, and knowledge-update schedule frequencies and how to stop them are explained to the user; see [schedules.md](schedules.md).
- [ ] Deployment has backups, syntax checks, a mutual-exclusion lock, and rollback; no restarts during combat, at low health, or while exposed at night.
- [ ] The report separates verified, awaiting natural verification, and unfinished, with commits, tests, logs, and screenshots.
