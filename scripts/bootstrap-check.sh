#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/.."
fail=0
check() { if eval "$2"; then echo "OK  $1"; else echo "MISS $1"; fail=1; fi; }
check "Node.js >= 18" "command -v node >/dev/null && [ \"\$(node -p 'process.versions.node.split(\".\")[0]')\" -ge 18 ]"
# Java 21 is only required on the game VM (Paper 1.21.4); the Muse host
# runs planner/reviewer/tests and does not need Java. Set
# BOOTSTRAP_ROLE=game on the game VM to make a missing/old Java a failure.
if command -v java >/dev/null; then
  java_major="$(java -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -1)"
  if [ "${java_major:-0}" -ge 21 ]; then echo "OK  Java >= 21 (found $java_major)"; else echo "MISS Java >= 21 (found ${java_major:-unknown})"; [ "${BOOTSTRAP_ROLE:-muse}" = "game" ] && fail=1; fi
elif [ "${BOOTSTRAP_ROLE:-muse}" = "game" ]; then
  echo "MISS Java available (Paper 1.21.4 needs Java 21)"; fail=1
else
  echo "SKIP Java (only needed on game VM; BOOTSTRAP_ROLE=game to enforce)"
fi
check "package.json" "[ -f package.json ]"
check ".env.example" "[ -f .env.example ]"
check "README / CONTRIBUTING / ROADMAP" "[ -f README.md ] && [ -f CONTRIBUTING.md ] && [ -f ROADMAP.md ]"
check "replication docs" "[ -f docs/replication.md ] && [ -f docs/muse-replication-prompt.md ] && [ -f docs/acceptance-checklist.md ]"
check "systemd examples" "[ -f deploy/systemd/mc-server.service ] && [ -f deploy/systemd/mc-bot.service ] && [ -f deploy/systemd/mc-viewer.service ]"
check "schedule examples" "[ -f docs/schedules.md ] && [ -f deploy/cron.example ]"
if [ "${1:-}" = "--test" ]; then
  npm test || fail=1
fi
exit "$fail"
