#!/usr/bin/env bash
# Project-level guard for every MCP call (configured in .claude/settings.json).
#
# - Call made by a subagent (input has agent_id): any write-looking tool is DENIED.
#   Agents only read and propose.
# - Call made by the main conversation (the owner driving Claude Code): any
#   write-looking tool must be confirmed by the owner (permissionDecision "ask"),
#   even if a permission rule would otherwise allow it.
# - Read tools: no decision; the normal permission flow applies.
#
# Requires jq. If jq is missing, subagent calls fail closed (blocked) and
# main-thread calls fall back to "ask" behaviour via the normal permission flow.

set -uo pipefail

INPUT="$(cat)"

if ! command -v jq >/dev/null 2>&1; then
  echo "Homefy guard: jq is not installed; MCP calls from agents are blocked until it is (brew install jq / apt install jq)." >&2
  exit 2
fi

TOOL="$(printf '%s' "$INPUT" | jq -r '.tool_name // empty')"
AGENT_ID="$(printf '%s' "$INPUT" | jq -r '.agent_id // empty')"
[ -z "$TOOL" ] && exit 0

SHORT="${TOOL##*__}"
SHORT_LC="$(printf '%s' "$SHORT" | sed -E 's/([a-z0-9])([A-Z])/\1_\2/g' | tr '[:upper:]' '[:lower:]')"   # camelCase -> snake_case
WRITE_PATTERN='(^|[-_])(create|update|upsert|delete|remove|destroy|set|bulk|publish|unpublish|upload|add|assign|mutation|mutate|send|activate|deactivate|pause|resume|enable|disable|duplicate|copy|edit|archive|import|install|switch|cancel|refund|fulfill|tag|untag|schedule|launch|start|stop)([-_]|$)'

if printf '%s' "$SHORT_LC" | grep -Eq "$WRITE_PATTERN"; then
  if [ -n "$AGENT_ID" ]; then
    echo "Blocked by Homefy policy: '$TOOL' looks like a write and was called by an agent. Agents only read and propose. Put the change in your output as a proposal." >&2
    exit 2
  fi
  jq -n --arg t "$TOOL" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "ask",
      permissionDecisionReason: ("Homefy: \($t) changes an external system (store, ads, email). Confirm only if you reviewed the proposal and want to apply it now. Log the decision in logs/decisions.csv.")
    }
  }'
  exit 0
fi

exit 0
