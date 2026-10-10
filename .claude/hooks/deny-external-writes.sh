#!/usr/bin/env bash
# Homefy agents are read-only. This PreToolUse hook blocks any MCP tool whose
# name looks like a write (create, update, delete, publish, send, mutation...).
# It runs for every MCP call made by a Homefy subagent (see each agent's
# frontmatter). Writes are always done by the owner or, in the app, by the
# executor process, never by an LLM agent.
#
# Exit 0  = allow
# Exit 2  = block; stderr is shown to the agent

set -euo pipefail

INPUT="$(cat)"

if ! command -v jq >/dev/null 2>&1; then
  echo "Homefy guard: jq is not installed; agent MCP calls are blocked until it is." >&2
  exit 2
fi

TOOL="$(printf '%s' "$INPUT" | jq -r '.tool_name // empty')"

[ -z "$TOOL" ] && exit 0

# Only the part after the last "__" is the tool's own name.
SHORT="${TOOL##*__}"
SHORT_LC="$(printf '%s' "$SHORT" | sed -E 's/([a-z0-9])([A-Z])/\1_\2/g' | tr '[:upper:]' '[:lower:]')"   # camelCase -> snake_case

WRITE_PATTERN='(^|[-_])(create|update|upsert|delete|remove|destroy|set|bulk|publish|unpublish|upload|add|assign|mutation|mutate|send|activate|deactivate|pause|resume|enable|disable|duplicate|copy|edit|archive|import|install|switch|cancel|refund|fulfill|tag|untag|schedule|launch|start|stop)([-_]|$)'

if printf '%s' "$SHORT_LC" | grep -Eq "$WRITE_PATTERN"; then
  echo "Blocked by Homefy policy: '$TOOL' looks like a write. Agents only read and propose. Put the change in your output as a proposal for the owner." >&2
  exit 2
fi

exit 0
