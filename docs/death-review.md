# Death review (DEATH_REVIEW_V1)

User rule (2026-12-16): every death, check whether the related operation
can be optimized. Each accidental death automatically becomes a
root-cause repair task; strategy deaths (intentional resets) are skipped.

## Flow

1. Bot keeps a 90-second context ring buffer (hp/food/oxygen/position/
   goal/skill/nearest hostile/in-water, sampled every 2 s) and captures
   the server death message.
2. On accidental death the bot classifies the cause
   (drown/hostile/creeper/fall/lava_fire/starve/suffocate/unknown, with
   context fallbacks when no message was captured) and appends an entry
   to `death-review-queue.json` next to bot.js. Same cause+skill within
   30 minutes merges into one entry with a count, so death storms do not
   flood workers; at most 4 unacked entries queue (extras are recorded in
   `memory.deathReviews` as deferred for the audit).
3. The VM harness polls the queue every tick and dispatches each entry
   (max 2 in flight) as a `death-review` LLM request to the Muse host
   worker, with the entry, context buffer, and slim state.
4. The worker analyzes the bot log around the death, names the root
   cause with evidence, and if an operation can be improved implements
   it: code + tests + deploy-guard deploy + GitHub push + live verify.
   Continuous scoring only; no new hard thresholds. Unavoidable or
   already-fixed deaths are reported as such with evidence.
5. Completion is recorded in harness `deathReports` /
   `death-reports.jsonl` and reported to the user in chat. Nothing is
   posted to danmaku.

Runtime files (`death-review-queue.json`, `death-reports.jsonl`,
`memory.deathReviews`) hold real game data and never enter the repo.
