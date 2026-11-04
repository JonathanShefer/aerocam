#!/bin/bash
# Stop hook: before Claude ends a turn, run typecheck + tests if code changed.
# On failure, block the stop and hand the errors back so Claude fixes them.
input=$(cat)

# Don't loop forever: if this stop was already triggered by this hook, let it end.
if [ "$(echo "$input" | jq -r '.stop_hook_active // false')" = "true" ]; then
  exit 0
fi

cd "$CLAUDE_PROJECT_DIR" || exit 0

# Hooks do not get the login shell PATH; node and npm live in the conda base env.
export PATH="/opt/anaconda3/bin:$PATH"

# Only verify when source or tests have uncommitted changes.
if [ -z "$(git status --porcelain -- src tests 2>/dev/null)" ]; then
  exit 0
fi

out=$( { npm run typecheck && npm test; } 2>&1 )
if [ $? -ne 0 ]; then
  jq -n --arg r "Typecheck or tests failed. Fix them before finishing:
$(echo "$out" | tail -40)" '{decision: "block", reason: $r}'
fi
exit 0
