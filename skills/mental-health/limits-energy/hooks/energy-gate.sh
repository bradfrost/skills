#!/usr/bin/env bash
# energy-gate.sh — Claude Code UserPromptSubmit hook: the OPT-IN energy
# budget gate. Inert unless the user chose ENERGY_BUDGET_MODE=restrict in
# the limits-setup interview, eyes open about what the number is.
#
# Honest limits of this mechanism (see limits-setup ENFORCEMENT.md):
#   - The budget compares against FLOOR ESTIMATES, not measurements.
#   - This is the softest of the three gates: quiet hours read the clock
#     and the session gate reads hook-written state, but this one reads a
#     ledger the AI itself writes at session ends — real enforcement fed
#     by best-effort data.
#   - Hooks fail open by platform design. Overridable by a deliberate
#     typed act via the CLI — honored, logged, counted, never refused.

DIR="${AI_LIMITS_DIR:-$HOME/.config/ai-limits}"
CONF="$DIR/config"
LEDGER="$DIR/state/energy-ledger.log"
OVERRIDE="$DIR/state/override-energy-budget"

[ -f "$CONF" ] || exit 0
# shellcheck disable=SC1090
. "$CONF"
[ "${ENERGY_BUDGET_MODE:-}" = "restrict" ] || exit 0
case "${ENERGY_BUDGET_WH_WEEK:-}" in (*[!0-9]*|'') exit 0 ;; esac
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
is_scheduled_task "$(cat 2>/dev/null)" && exit 0
[ -f "$LEDGER" ] || exit 0

# The budget week is fixed, not rolling: it starts Monday at the day
# boundary (default 4AM) and resets the following Monday, so the refusal
# can name the reset moment.
bh=4
case "${DAY_BOUNDARY:-}" in
  [0-9][0-9]:[0-9][0-9]|[0-9]:[0-9][0-9]) bh=$((10#${DAY_BOUNDARY%%:*})) ;;
esac
if [ "$((10#$(date +%H)))" -lt "$bh" ]; then
  today=$(date -v-1d +%Y-%m-%d 2>/dev/null || date -d yesterday +%Y-%m-%d)
else
  today=$(date +%Y-%m-%d)
fi
dow=$(date -j -f %Y-%m-%d "$today" +%u 2>/dev/null || date -d "$today" +%u)
weekstart=$(date -j -v-$((dow-1))d -f %Y-%m-%d "$today" +%Y-%m-%d 2>/dev/null || date -d "$today -$((dow-1)) days" +%Y-%m-%d)
resetday=$(date -j -v+7d -f %Y-%m-%d "$weekstart" "+%a %b %d" 2>/dev/null || date -d "$weekstart +7 days" "+%a %b %d")

# Sum the floor estimates from this week's ledger lines:
#   2026-08-27  wh=3+  turns=8  context
total=0
while read -r d whf _; do
  [ -n "$d" ] || continue
  [ "$d" \< "$weekstart" ] && continue
  n=${whf#wh=}
  n=${n%+}
  case "$n" in (*[!0-9]*|'') continue ;; esac
  total=$((total + n))
done < "$LEDGER"

[ "$total" -ge "$ENERGY_BUDGET_WH_WEEK" ] || exit 0

# A recent override (younger than 8h) was a deliberate typed act, already
# logged by the CLI that created it. Honor it without comment.
if [ -f "$OVERRIDE" ] && [ -n "$(find "$OVERRIDE" -mmin -480 2>/dev/null)" ]; then
  exit 0
fi

# No command paths in the refusal — see sessions-gate.sh for why.
cat >&2 <<MSG
🌍 You reached your weekly energy budget of $ENERGY_BUDGET_WH_WEEK Wh, which means tool calls are paused until the budget resets at ${bh}AM $resetday.

(You can adjust your settings if needed)
MSG
exit 2
