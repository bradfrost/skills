#!/usr/bin/env bash
# quiet-hours.sh — Claude Code PreToolUse hook: refuse tool calls inside
# the quiet hours the user set for themselves.
#
# Honest limits of this mechanism (see ENFORCEMENT.md):
#   - Blocks tool calls (the work), not model text (the answers).
#   - Hooks fail open by platform design: a timed-out or broken hook does
#     not block. This is a speed bump, not a wall.
#   - Overridable through a deliberate typed act (ai-limits override),
#     which is honored for 8 hours, logged, and counted — never refused.

DIR="${AI_LIMITS_DIR:-$HOME/.config/ai-limits}"
CONF="$DIR/config"
OVERRIDE="$DIR/state/override-quiet-hours"

[ -f "$CONF" ] || exit 0
# shellcheck disable=SC1090
. "$CONF"
[ -n "$QUIET_START" ] && [ -n "$QUIET_END" ] || exit 0

# Automation sessions (daemons, cron, scheduled tasks) declare themselves
# with AI_LIMITS_AUTOMATION=1 in their environment and may run inside quiet
# hours — the Round 5 deal. Their obligation not to notify is on them.
[ "${AI_LIMITS_AUTOMATION:-}" = "1" ] && exit 0
# Scheduled-task runs (the Claude desktop app's scheduled tasks) can't set
# their own environment, so they're recognised by the prompt the app sends
# them, which always starts with <scheduled-task name=...>. Only the prompt
# being answered counts: once you type into a scheduled-task session, even
# while it's still running, your prompt is the latest one and the limits
# apply to it as to any other.
is_scheduled_task() {
  # On the prompt-submit event, this prompt alone decides; never a tool
  # call's input that happens to carry a prompt of its own. A background
  # task's notification or a subagent's report also arrives as a prompt; it
  # isn't one, so the transcript decides for it, as on a tool call.
  case "$1" in *'"tool_input"'*) ;; *'"hook_event_name":"UserPromptSubmit"'*|*'"hook_event_name": "UserPromptSubmit"'*)
    case "$1" in
      *'"prompt":"<scheduled-task name='*|*'"prompt": "<scheduled-task name='*) return 0 ;;
      *'"prompt":"<task-notification>'*|*'"prompt": "<task-notification>'*) ;;
      *'"prompt":"<agent-message '*|*'"prompt": "<agent-message '*) ;;
      *) return 1 ;;
    esac ;;
  esac
  # On a tool call, the latest prompt in the transcript decides. A prompt is
  # a user line, or a prompt typed while the agent was busy (logged at once
  # as a queue enqueue, later as a queued_command attachment), that is not a
  # tool result, a background-task notification, a subagent's report, a
  # compaction summary, a logged API request, or a line the app marks isMeta
  # (hook feedback, skill text). Read transcript_path from the hook's own
  # fields, never from a tool's input.
  tp=$(printf '%s' "${1%%\"tool_input\"*}" | sed -n 's/.*"transcript_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
  [ -n "$tp" ] && [ -f "$tp" ] || return 1
  last=$(grep -F -e '"type":"user","message":{"role":"user","content":' \
      -e '"attachment":{"type":"queued_command"' \
      -e '"type":"queue-operation","operation":"enqueue"' "$tp" 2>/dev/null \
    | grep -vF -e '"isMeta":true' -e '"isCompactSummary":true' -e '"type":"api-request-blob"' \
      -e '"content":"<task-notification>' -e '"commandMode":"task-notification"' \
      -e '"content":"<agent-message ' \
      -e '"content":[{"type":"tool_result"' -e '"content":[{"tool_use_id"' \
    | tail -n 1)
  case "$last" in
    *'"message":{"role":"user","content":"<scheduled-task name='*) return 0 ;;
  esac
  return 1
}

to_min() { IFS=: read -r h m <<EOF
$1
EOF
echo $((10#$h * 60 + 10#$m)); }

now=$((10#$(date +%H) * 60 + 10#$(date +%M)))
start=$(to_min "$QUIET_START")
end=$(to_min "$QUIET_END")

in_quiet=0
if [ "$start" -le "$end" ]; then
  [ "$now" -ge "$start" ] && [ "$now" -lt "$end" ] && in_quiet=1
else # window wraps midnight, e.g. 22:00-07:00
  { [ "$now" -ge "$start" ] || [ "$now" -lt "$end" ]; } && in_quiet=1
fi
[ "$in_quiet" -eq 1 ] || exit 0

# An override younger than 8 hours was a deliberate typed act, already
# logged by the CLI that created it. Honor it without comment.
if [ -f "$OVERRIDE" ] && [ -n "$(find "$OVERRIDE" -mmin -480 2>/dev/null)" ]; then
  exit 0
fi
is_scheduled_task "$(cat 2>/dev/null)" && exit 0

# No command paths in the refusal — see sessions-gate.sh for why.
cat >&2 <<MSG
🛏️ Your quiet hour limits ($QUIET_START-$QUIET_END) are in effect, which means tool calls are paused.

(You can adjust your settings if needed)
MSG
exit 2
