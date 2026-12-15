# Operations layer: audit, brain log, task space

These are Muse-host-side flows (not inside the game-VM bot), coexisting with the Mindcraft core:

## Proactive audit
- Patrol every 30 minutes: livestream screenshots/recordings (first/third person, HUD, inventory, mobile), bot logs for repeated failures/deaths/stalls/goal thrashing, connection and restart counts, milestones.
- Grade problems (P0/P1/P2) and fix what can be fixed: static files without restart; bot fixes through `scripts/deploy-guard.sh` with mutex deployment, backup, syntax check, livestream 200, and visual verification.
- Suggest lowering the frequency only after several consecutive rounds with clearly fewer new problems; the user decides.

## Brain log
- The Muse planner has two tiers: light (task boundaries / low queue watermark, about every 60–180 seconds) and full (death/low health/milestone/repeated failures); a hook checks state.json every 5 seconds to trigger.
- Each round records the trigger reason, hp/food/advancements/deaths, decision queue, outcome, and interval, shown in the task space; low success rates raise the frequency automatically, stability lowers it.

## Task space
- Shows livestream status, main-line stage, advancements/deaths, audit trends, architecture comparison, brain log, and raw viewer comments (masking only credentials/highly sensitive personal data) with adoption/settlement judgments.
- Internal vote counts/adoption status live only in the task space, never on the livestream.
- Adopted suggestions become adopted-queue.json through the allowlist; complex suggestions go to the planner. Replying and adopting are separate, and comments can never execute code directly. Replies to viewer comments follow each comment's language; Chinese comments get Chinese replies.
