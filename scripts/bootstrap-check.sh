#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/.."
fail=0
check() { if eval "$2"; then echo "OK  $1"; else echo "MISS $1"; fail=1; fi; }
check "Node.js >= 18" "command -v node >/dev/null && [ \"\$(node -p 'process.versions.node.split(\".\")[0]')\" -ge 18 ]"
check "Java available (Paper 1.21.4 needs Java 21)" "command -v java >/dev/null"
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
