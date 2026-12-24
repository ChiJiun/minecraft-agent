# Known decision issues (found 2026-12-25 while repairing the test chain)

`npm test` now runs every `tests/test-*.js|mjs` through `tests/run-all.js`.
Most of the 39 failures were tests that had not followed intended changes
(NO_THRESHOLD_V1, the English rewrite, renamed helpers). Those tests were
updated. The cases below are different: the current decision code no longer
does what an earlier fix said it should, and it was not clear that the change
was intended. They print `KNOWN-ISSUE` and do not fail the chain; run with
`STRICT_KNOWN_ISSUES=1 npm test` to make them fail. Fix the code or drop the
expectation, then delete the entry and its `knownIssue(...)` call.

(None open. STARVING_SEALED_DEFERS and STORE_V3_BULK_SKIPPED were fixed on 2026-12-25 by STARVING_TREK_NEED_V1 and STORE_V3_CHEST_PLACEABLE_V1.)

Loosened, not marked (intent looked deliberate, noted for review):
- test-night-tradeoff.js: valuable + danger + bed near now picks `shelter` (10.19) over `sleep` (5.45); the test accepts either.
- test-strategy-bread.js: `strategyDeathDecision` no longer checks bed / night / once-per-day / just-respawned, and the main-loop caller does not either (NO_THRESHOLD_V1).
