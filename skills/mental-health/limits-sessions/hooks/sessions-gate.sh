#!/usr/bin/env bash
# sessions-gate.sh — Claude Code UserPromptSubmit hook: enforce the
# sessions-per-day ceiling the user set for themselves.
#
# How it counts: a session is "used" the first time you prompt in it —
# opening a session you never use costs nothing. Sessions admitted earlier
# today keep working. Session N+1 gets a terse, identical refusal on every
# prompt. A raised limit takes effect in NEW sessions only: a session
# refused today stays refused today.
#
# Honest limits of this mechanism (see ENFORCEMENT.md):
#   - Hooks fail open by platform design; this is a speed bump, not a wall.
#   - The user can always edit their own config. That's the point:
#     drifting past a limit should be deliberate, never frictionless.

DIR="${AI_LIMITS_DIR:-$HOME/.config/ai-limits}"
CONF="$DIR/config"
STATE="$DIR/state"

[ -f "$CONF" ] || exit 0
# shellcheck disable=SC1090
. "$CONF"

# "No thanks" is honored fully: tracking off means no counting at all.
[ "${SESSIONS_TRACKING:-}" = "off" ] && exit 0

# Automation sessions (daemons, cron, scheduled tasks) declare themselves
# with AI_LIMITS_AUTOMATION=1 in their environment: they neither consume
# the day's allowance nor get refused. That's the Round 5 deal — they may
# run; they may not pull you back to the keyboard.
[ "${AI_LIMITS_AUTOMATION:-}" = "1" ] && exit 0

# Identify this session from the hook's stdin JSON; fail open if we can't.
input=$(cat 2>/dev/null)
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
is_scheduled_task "$input" && exit 0
sid=$(printf '%s' "$input" | sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
[ -n "$sid" ] || exit 0

mkdir -p "$STATE"

# The limits day rolls over at DAY_BOUNDARY (default 04:00), not midnight,
# so a late-night session belongs to the day it started.
bh=4
case "$DAY_BOUNDARY" in
  [0-9][0-9]:[0-9][0-9]|[0-9]:[0-9][0-9]) bh=$((10#${DAY_BOUNDARY%%:*})) ;;
esac
if [ "$((10#$(date +%H)))" -lt "$bh" ]; then
  day=$(date -v-1d +%Y-%m-%d 2>/dev/null || date -d yesterday +%Y-%m-%d)
else
  day=$(date +%Y-%m-%d)
fi

SESSIONS="$STATE/sessions-$day"
REFUSED="$STATE/refused-$day"
touch "$SESSIONS"

# Deliberately no command paths in the refusal: printed commands become a
# TAB+ENTER autosuggestion, and friction is the point. Finding the way to
# change the limit is itself the intentional next step.
refuse() {
  grep -qxF "$sid" "$REFUSED" 2>/dev/null || echo "$sid" >> "$REFUSED"
  noun=sessions; [ "$SESSIONS_PER_DAY" = "1" ] && noun=session
  cat >&2 <<MSG
🚫 You've reached your limit of $SESSIONS_PER_DAY AI $noun per day that you set for yourself. This session won't run, and the daily session count resets at ${bh}AM.
(You can update your session limit number if desired.)
MSG
  exit 2
}

# A session refused today stays refused today, even if the limit was raised.
if grep -qxF "$sid" "$REFUSED" 2>/dev/null; then
  refuse
fi

# Sessions already admitted today keep working.
grep -qxF "$sid" "$SESSIONS" 2>/dev/null && exit 0

# No ceiling set = measure first: count honestly, never block.
if [ -z "$SESSIONS_PER_DAY" ]; then
  echo "$sid" >> "$SESSIONS"
  exit 0
fi

used=$(sort -u "$SESSIONS" | wc -l | tr -d ' ')
if [ "$used" -lt "$SESSIONS_PER_DAY" ]; then
  echo "$sid" >> "$SESSIONS"
  exit 0
fi
refuse
