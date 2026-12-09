#!/usr/bin/env bash
# End-to-end smoke test against a running Yadavar API (default http://127.0.0.1:3000).
set -euo pipefail
BASE="${BASE:-http://127.0.0.1:3000}"
EMAIL="${SMOKE_EMAIL:-smoke@yadavar.app}"
PASS="${SMOKE_PASSWORD:-Smoke12345!}"
pass=0; fail=0

check() { # name, expected_substring, actual
  local name="$1" expect="$2" actual="$3"
  if [[ "$actual" == *"$expect"* ]]; then echo "PASS  $name"; pass=$((pass+1));
  else echo "FAIL  $name — expected '$expect' in: ${actual:0:300}"; fail=$((fail+1)); fi
}

echo "== health"
H=$(curl -s "$BASE/health"); check "health ok" '"status":"ok"' "$H"

echo "== auth"
LOGIN=$(curl -s -X POST "$BASE/api/v1/auth/login" -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}")
if [[ "$LOGIN" != *'"access_token"'* ]]; then
  # Dedicated smoke account so the demo dataset stays clean.
  LOGIN=$(curl -s -X POST "$BASE/api/v1/auth/register" -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"display_name\":\"Smoke Test\"}")
fi
check "login returns access token" '"access_token"' "$LOGIN"
TOKEN=$(echo "$LOGIN" | jq -r .data.access_token)
[[ "$TOKEN" != "null" && -n "$TOKEN" ]] || { echo "cannot continue without token"; exit 1; }
AUTH=(-H "authorization: Bearer $TOKEN" -H 'content-type: application/json')

ME=$(curl -s "$BASE/api/v1/users/me" "${AUTH[@]}"); check "users/me" "$EMAIL" "$ME"

echo "== tasks"
TASKS=$(curl -s "$BASE/api/v1/tasks" "${AUTH[@]}"); check "tasks list" '"title"' "$TASKS"
QW=$(curl -s "$BASE/api/v1/tasks/quick-wins" "${AUTH[@]}"); check "quick wins" 'quick_wins' "$QW"
NA=$(curl -s "$BASE/api/v1/tasks/next-actions?context=work" "${AUTH[@]}"); check "next actions" 'next_actions' "$NA"

NEWTASK=$(curl -s -X POST "$BASE/api/v1/tasks" "${AUTH[@]}" -d '{"title":"تست خودکار: تماس با تیم"}')
check "task create (title only)" '"status":"INBOX"' "$NEWTASK"
TID=$(echo "$NEWTASK" | jq -r .data.id)
COMPLETE=$(curl -s -X POST "$BASE/api/v1/tasks/$TID/complete" "${AUTH[@]}" -d '{"actual_duration_minutes":7}')
check "task complete" '"status":"COMPLETED"' "$COMPLETE"
BD=$(curl -s -X POST "$BASE/api/v1/tasks/$TID/breakdown" "${AUTH[@]}" -d '{"mode":"ai_suggested"}')
check "breakdown proposal" 'proposed_subtasks' "$BD"
SA=$(curl -s "$BASE/api/v1/tasks/$TID/start-assist" "${AUTH[@]}"); check "start assist" 'first_step' "$SA"
CA=$(curl -s "$BASE/api/v1/tasks/$TID/continue-assist" "${AUTH[@]}"); check "continue assist" 'next_step' "$CA"

echo "== capture"
CAP=$(curl -s -X POST "$BASE/api/v1/capture" "${AUTH[@]}" -d '{"content":"تست کپچر سریع"}')
check "capture auto -> TASK" '"entity_type":"TASK"' "$CAP"
CAP2=$(curl -s -X POST "$BASE/api/v1/capture" "${AUTH[@]}" -d '{"content":"خط اول\nخط دوم\nخط سوم","suggested_type":"note"}')
check "capture note" '"entity_type":"NOTE"' "$CAP2"

echo "== notes"
NOTES=$(curl -s "$BASE/api/v1/notes" "${AUTH[@]}"); check "notes list" '"content"' "$NOTES"
NID=$(echo "$NOTES" | jq -r '.data[0].id // empty')
if [[ -z "$NID" ]]; then
  # Fresh smoke account: create a searchable note first.
  NID=$(curl -s -X POST "$BASE/api/v1/notes" "${AUTH[@]}" -d '{"content":"Quick capture smoke note","title":"Smoke Note"}' | jq -r .data.id)
fi
SEARCH=$(curl -s "$BASE/api/v1/notes/search?q=Quick" "${AUTH[@]}"); check "notes search" 'note_id' "$SEARCH"
PRIV=$(curl -s -G "$BASE/api/v1/notes/search" --data-urlencode 'q=خصوصی' "${AUTH[@]}"); check "private note excluded from search" '[]' "$PRIV"
DAILY=$(curl -s "$BASE/api/v1/notes/daily/2026-12-09" "${AUTH[@]}"); check "daily note" 'یادداشت روزانه' "$DAILY"
CONV=$(curl -s -X POST "$BASE/api/v1/notes/$NID/convert-to-task" "${AUTH[@]}" -d '{"selected_text":"باید با تأمین‌کننده تماس بگیرم","title":"تماس با تأمین‌کننده"}')
check "convert to task" '"task"' "$CONV"

echo "== calendar"
CALS=$(curl -s "$BASE/api/v1/calendar/calendars" "${AUTH[@]}"); check "calendars" '"name"' "$CALS"
CALID=$(echo "$CALS" | jq -r '.data[0].id')
ENTRIES=$(curl -s "$BASE/api/v1/calendar/entries" "${AUTH[@]}"); check "entries list" '"entry_type"' "$ENTRIES"
NEWENTRY=$(curl -s -X POST "$BASE/api/v1/calendar/entries" "${AUTH[@]}" -d "{\"calendar_id\":\"$CALID\",\"entry_type\":\"FLEXIBLE_ACTIVITY\",\"title\":\"بلوک تست\",\"start_at\":\"2026-12-10T09:00:00Z\",\"end_at\":\"2026-12-10T10:00:00Z\"}")
check "entry create" 'بلوک تست' "$NEWENTRY"
EID=$(echo "$NEWENTRY" | jq -r .data.id)
HIST=$(curl -s "$BASE/api/v1/calendar/entries/$EID/history" "${AUTH[@]}"); check "entry history" '"CREATE"' "$HIST"

echo "== events"
EV=$(curl -s -X POST "$BASE/api/v1/events" "${AUTH[@]}" -d '{"title":"رویداد تست","event_type":"MEETING","origin":"PERSONAL","start_at":"2026-12-11T10:00:00Z","end_at":"2026-12-11T11:00:00Z"}')
check "event create + calendar entry" '"calendar_entry_id"' "$EV"
EVS=$(curl -s "$BASE/api/v1/events/suggested" "${AUTH[@]}")
SID=$(echo "$EVS" | jq -r '.data[0].id // empty')
if [[ -z "$SID" ]]; then
  # Self-contained fixture: seed a pending suggestion if the demo one was already accepted.
  USERID=$(echo "$ME" | jq -r .data.id)
  PGPASSWORD="${PGPASSWORD:-yadavar_dev_pw}" psql -h 127.0.0.1 -U yadavar -d yadavar -q -c \
    "insert into suggested_events (user_id, source, title, category, start_at, end_at, location) values ('$USERID','smoke','رویداد پیشنهادی تست','cinema', now() + interval '2 days', now() + interval '2 days 2 hours', 'سینما');" >/dev/null
  EVS=$(curl -s "$BASE/api/v1/events/suggested" "${AUTH[@]}")
  SID=$(echo "$EVS" | jq -r '.data[0].id')
fi
check "suggested events" '"title"' "$EVS"
ACC=$(curl -s -X POST "$BASE/api/v1/events/suggested/$SID/accept" "${AUTH[@]}"); check "suggested accept -> event" '"origin":"EXTERNAL"' "$ACC"

echo "== labels"
LBLS=$(curl -s "$BASE/api/v1/labels" "${AUTH[@]}")
LID=$(echo "$LBLS" | jq -r '.data[0].id // empty')
if [[ -z "$LID" ]]; then
  LID=$(curl -s -X POST "$BASE/api/v1/labels" "${AUTH[@]}" -d '{"name":"smoke-label","family":"CONTEXT"}' | jq -r .data.id)
  LBLS=$(curl -s "$BASE/api/v1/labels" "${AUTH[@]}")
fi
check "labels list" '"family"' "$LBLS"
ASSIGN=$(curl -s -X POST "$BASE/api/v1/labels/$LID/assign" "${AUTH[@]}" -d "{\"entity_type\":\"TASK\",\"entity_id\":\"$TID\"}")
check "label assign" 'entity_id' "$ASSIGN"
LENT=$(curl -s "$BASE/api/v1/labels/$LID/entities" "${AUTH[@]}"); check "label entities" '"entities"' "$LENT"

echo "== relations"
REL=$(curl -s -X POST "$BASE/api/v1/relations" "${AUTH[@]}" -d "{\"relation_type\":\"NOTE_TO_TASK\",\"source_entity_type\":\"NOTE\",\"source_entity_id\":\"$NID\",\"target_entity_type\":\"TASK\",\"target_entity_id\":\"$TID\"}")
check "relation create" 'relation_type' "$REL"

echo "== planning"
CTX=$(curl -s "$BASE/api/v1/planning/context" "${AUTH[@]}"); check "context" 'time_context' "$CTX"
STYLE=$(curl -s "$BASE/api/v1/planning/suggest-style" "${AUTH[@]}"); check "suggest style" 'suggested_method' "$STYLE"
CS=$(curl -s -X POST "$BASE/api/v1/planning/generate-change-set" "${AUTH[@]}" -d '{"trigger_type":"DELAY","context":{"delay_minutes":30}}')
check "change set generated" 'change_set_id' "$CS"
CSID=$(echo "$CS" | jq -r .data.change_set_id)
CSSTATUS=$(echo "$CS" | jq -r .data.status)
if [[ "$CSSTATUS" == "PENDING_USER" || "$CSSTATUS" == "AUTO_APPROVED" ]]; then
  AP=$(curl -s -X POST "$BASE/api/v1/planning/change-sets/$CSID/approve" "${AUTH[@]}" -d '{}')
  check "change set approve/apply" '"status":"APPLIED"' "$AP"
  UN=$(curl -s -X POST "$BASE/api/v1/planning/change-sets/$CSID/undo" "${AUTH[@]}")
  check "change set undo" '"undone":true' "$UN"
fi

echo "== notifications"
NOTIF=$(curl -s "$BASE/api/v1/notifications" "${AUTH[@]}")
if [[ "$NOTIF" == *'"data":[]'* ]]; then
  curl -s -X POST "$BASE/api/v1/notifications" "${AUTH[@]}" -d '{"notification_type":"TIME_BASED","title":"یادآوری تست","body":"زمان شروع شد","scheduled_at":"2026-12-09T10:00:00Z"}' >/dev/null
  NOTIF=$(curl -s "$BASE/api/v1/notifications" "${AUTH[@]}")
fi
check "notifications list" '"notification_type"' "$NOTIF"

echo
echo "RESULT: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
