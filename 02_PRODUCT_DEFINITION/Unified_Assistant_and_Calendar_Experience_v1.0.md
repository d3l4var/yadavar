# Unified Calendar & Yadavar Assistant Experience — Product/UX Specification v1.0

**Status:** Proposed for product and architecture review  
**Date:** 2026-12-28  
**Target branch:** `docs/unified-assistant-temporal-calendar`  
**Scope:** Calendar block semantics and visual language; unified capture/assistant surface; persistent conversation history; natural-language temporal understanding; contextual create/edit flows.

> This document defines intended product behavior. It does not claim that the proposed UX, durable conversations, or the full temporal resolver are already implemented.

---

## 1. Product intent

Yadavar is an external memory and adaptive planning environment. Calendar, tasks, notes, events, and the assistant should behave as one connected system rather than separate destinations.

The redesign must achieve four outcomes:

1. Make the meaning of a calendar block immediately legible without forcing users to read dense metadata.
2. Let users express an intention in ordinary language and have Yadavar understand both the requested action and its temporal meaning.
3. Preserve useful conversational context and user-authored information across sessions, with explicit privacy and retention controls.
4. Reduce mode selection and form friction while keeping consequential changes reviewable and reversible.

The assistant's visible product name is **یادآور**. Do not expose a separate AI product name or require users to choose Ask / Plan / React before speaking. The server may still use internal orchestration modes; these are implementation details, not user-facing concepts.

## 2. Calendar block: one commitment, two temporal shapes

### 2.1 Core mental model

A calendar block represents a **commitment**. Every block has one commitment type:

- `FIXED_COMMITMENT` — a fixed commitment.
- `FLEXIBLE_ACTIVITY` — an activity that can move within an acceptable window.
- `PROTECTED_TIME` — time intentionally reserved and protected.
- `SHARED_COMMITMENT` — a commitment involving another person or group.

Separately, the user chooses whether that commitment is represented as a clock-based time block or as a goal spanning one or more calendar days.

The current `all_day` capability is retained. Its user-facing label changes from **«تمام‌روز»** to **«هدف»**. This is a semantic and presentation change, not a request to delete or replace the underlying capability.

| User-facing state | Existing data behavior | Meaning |
|---|---|---|
| Goal OFF | `all_day = false` | A commitment occupies a specific time interval. |
| Goal ON | `all_day = true` | A commitment is expressed as a day-level goal, without a clock-time slot, for one or more dates. |

A goal is therefore still a calendar commitment. It is not automatically a Task, a new entity type, or a new database table.

### 2.2 One-day and multi-day goals

- A one-day goal is shown in the all-day/goal lane for that date.
- A multi-day goal uses an inclusive set of local calendar dates and is visually continuous across the covered dates where the view supports continuity.
- **Target canonical interval:** local start-of-first-day inclusive, local start-of-day-after-last-day exclusive. This avoids end-of-day precision errors. However, the current repository contains all-day range examples using an end-of-day timestamp; Phase 0 must audit the actual service/API behavior and existing records before standardizing this contract. If current data is inclusive, use a compatibility adapter or explicit migration rather than silently changing interpretation.
- The interface should display the selected date range in human terms, not expose the storage boundary.
- A multi-day goal must not be rendered as a misleading midnight-to-midnight timed appointment.

### 2.3 Conversion between goal and timed commitment

Users can convert:
- timed commitment → goal (one or multiple dates);
- goal → timed commitment.

Conversion must be explicit and previewed. Preserve title, commitment type, description, labels, location, relations, and recurrence intent. When converting a timed commitment to a goal, do not silently discard the former time: retain it in an undoable change record or ask whether it should be kept as a note. When converting a multi-day goal to a timed block, ask which date should receive the time slot; do not guess.

### 2.4 Goal is not the same as a task

A goal answers: **What do I intend to make progress on during this day or date range?**  
A task answers: **What concrete action should I perform?**

A goal may be linked to one or more tasks, but it does not have to be. A task may contribute to a goal. The UI should make this relationship discoverable without forcing it during quick capture.

### 2.5 Type-specific visual identity

Each commitment type receives a stable visual grammar. The sticker/background is a decorative reinforcement, not the only carrier of meaning.

| Type | Art direction | Semantic cue |
|---|---|---|
| Fixed commitment | stationery / clock motif | fixed time; changes need care |
| Flexible activity | cloud / movable paper motif | movable within a window |
| Protected time | shield / leaf motif | reserved capacity; protect from collision |
| Shared commitment | linked shapes / paired pieces | involves other people |

Rules:
- Keep type identity separate from user Labels. Label colors must not overwrite commitment-type identity.
- Use a restrained base tint, a small repeatable texture or sticker motif, and a visible icon or text label.
- In compact blocks, retain at least one non-color semantic cue.
- Decorative art must not reduce title contrast or obscure time, status, selection, or drag handles.
- Support light/dark themes, RTL, zoom, high contrast, reduced motion, color-vision differences, and dense month/quarter/year views.
- For multi-day goals, use a consistent edge/continuation treatment so the range reads as one goal.
- Do not use punitive red or visual states that imply failure when a goal is not completed.

### 2.6 Entry form behavior

Replace the current all-day checkbox label with **«هدف»**, while retaining the same boolean behavior in this product iteration.

When Goal is enabled:
- hide or de-emphasize clock start/end fields;
- show date or date-range controls;
- explain briefly: «این تعهد را به‌صورت هدف روزانه یا چندروزه نگه دار؛ بدون ساعت مشخص.»
- support start date and end date, defaulting to one day;
- show a clear conversion affordance when editing an existing timed block.

When Goal is disabled:
- show start/end time controls;
- preserve the existing interval validation and timezone behavior.

Do not rename the event module's unrelated all-day fields blindly. The calendar-entry block editor is the first target; event-specific semantics and API contracts require a separate compatibility review.

---

## 3. One unified capture and assistant surface

### 3.1 One entry point, not three competing tools

Unify Quick Capture, Brain Dump, and the floating assistant under one interaction surface called **یادآور**.

The user should be able to type a fragment, a long brain dump, a question, a request to create or edit something, or a conversational thought in the same composer. No Ask / Plan / React selector is shown.

The interface can classify the turn internally into:
- conversational response;
- question about the user's data;
- quick capture;
- one or more create/update requests;
- planning or replanning request;
- clarification needed;
- mixed request containing more than one of the above.

Classification must not be exposed as a mandatory first step.

### 3.2 Suggested interaction layout

- A persistent but dismissible assistant entry point opens a spacious conversation surface.
- The conversation surface has a single composer with progressive expansion for long-form brain dumps.
- Contextual create actions are placed at the top of the surface, before the conversation content. Their exact set depends on the current module (e.g. New block in Calendar, New task in Tasks, New note in Notes).
- The user can always ignore those actions and simply write naturally.
- The current module and selected entity may be supplied as context hints, but do not grant permission to read private content.
- The surface should work at desktop, tablet, and mini-laptop widths; narrow layouts must remain usable without requiring mobile-first compromises.

### 3.3 Unified create/edit modal

Use one modal shell and a consistent visual language, but do not force every entity into one giant generic form.

- The shell, title area, assistant suggestion area, action footer, spacing, focus behavior, and error states are shared.
- Entity-specific fields remain specialized.
- AI assistance appears as optional, contextual suggestions adjacent to the relevant field or in a compact suggestion panel.
- Suggestions must be editable before acceptance.
- A user can dismiss suggestions and continue manually.
- A suggestion must explain what it inferred (for example: «فردا» → date, «یک ساعت» → duration).
- No silent writes. Save is an explicit user action; consequential edits still pass through the existing proposal / Change Set / autonomy policy.

### 3.4 Assistant-supported forms

For a calendar block, the assistant may suggest:
- a concise title;
- commitment type;
- Goal on/off and date range;
- start/end time or duration;
- flexible window;
- related task, event, or note;
- labels and location.

For tasks and notes, suggestions must remain specific to their schemas. Do not populate unrelated fields merely because the model can generate plausible values.

---

## 4. Natural-language understanding: intent AND time

### 4.1 Required interpretation shape

For every user turn, the assistant should derive a structured interpretation before proposing a write:

- `intent`: answer, capture, create, update, delete, move, schedule, reschedule, query, plan, reflect, or clarify;
- `entities`: task, calendar block, event, note, goal, label, or referenced existing entity;
- `action`: the operation and target;
- `temporal`: date, time, duration, interval, date range, recurrence, deadline, flexible window, relative anchor, timezone, and precision;
- `constraints`: fixed/flexible/protected/shared, availability, working hours, buffer, priority, and user-stated limits;
- `references`: pronouns and references such as «اون»، «همون جلسه»، «بعد از قرارم»;
- `confidence`: confidence per extracted field, not just one overall score;
- `evidence`: source phrase/span from the user's message or earlier conversation turn;
- `missing_or_ambiguous`: only the details that genuinely block safe execution.

The assistant must preserve the difference between:
- explicit time supplied by the user;
- time inferred from a relative expression;
- time suggested by the planner from availability;
- default duration or fallback value.

Never present a planner suggestion or default as if the user explicitly said it.

### 4.2 Temporal language coverage

The resolver should support, in the user's locale and calendar:

**Absolute dates**
- Gregorian and Jalali dates;
- localized month names and numeric formats;
- explicit year and year omission;
- date ranges and inclusive day ranges.

**Relative dates**
- today, tomorrow, day after tomorrow;
- yesterday only for historical queries, not new scheduling;
- this/next week, weekend, month, quarter;
- weekday names with locale-specific week start;
- «آخر ماه»، «اول هفته»، «دو روز دیگه»، «سه‌شنبه هفته بعد».

**Clock time**
- 24-hour and 12-hour formats;
- Persian, Arabic, and Latin digits;
- «ساعت ۵»، «۵ عصر»، «نیمه‌شب»، «ظهر»، «صبح زود»;
- ranges such as «از ۹ تا ۱۱»;
- approximate periods such as «حدود ۵»، «بین ۴ و ۶»، «بعدازظهر».

**Duration**
- «نیم ساعت»، «یک ساعت و نیم»، «۹۰ دقیقه»، «دو روز»;
- distinguish duration from clock time and from deadline;
- use duration to calculate end time only when a start is known or safely resolved.

**Relative anchors and ordering**
- «بعد از جلسه‌ام»، «قبل از ناهار»، «وقتی از محل کار برگشتم»;
- «بین دو جلسه»، «بعد از ساعت ۶»، «قبل از جمعه»;
- identify the referenced event from authorized calendar data; if multiple matches exist, ask which one;
- if the anchor is not known, ask a short question instead of inventing a time.

**Recurrence**
- «هر دوشنبه»، «روزهای کاری»، «هفته‌ای یک بار»، «اول هر ماه»;
- distinguish recurrence rule from a one-off date;
- state the recurrence interpretation in the preview.

**Deadlines vs scheduled blocks**
- «تا جمعه تحویل بدم» is a deadline, not necessarily a Friday appointment;
- «جمعه ساعت ۱۰ انجامش بدم» is a scheduled block;
- «این هفته برایش وقت بگذار» is a flexible planning window, not a fixed appointment.

### 4.3 Contextual time resolution

A time phrase may depend on:
1. the current local date/time;
2. the user's IANA timezone and calendar;
3. the current calendar view or selected date;
4. previous messages in the same conversation;
5. an existing referenced event or commitment;
6. the user's working hours, preferences, and protected time.

The resolver must use the calendar's IANA timezone (for example, `Europe/Berlin`) rather than relying only on a fixed UTC offset. A UTC offset is insufficient across daylight-saving transitions. If the account has multiple calendars/timezones, resolve against the active calendar or ask.

### 4.4 Temporal resolution pipeline

Recommended deterministic-first, model-assisted pipeline:

1. **Normalize input**: normalize digits and locale-specific punctuation without losing source offsets.
2. **Resolve conversational references**: identify whether «اون جلسه» or «بعد از قرارم» refers to a known prior entity.
3. **Extract candidates**: parse date, clock, duration, range, recurrence, relative anchor, and deadline independently.
4. **Resolve locale/calendar**: convert Jalali/Gregorian dates and weekday references using the active calendar locale.
5. **Resolve timezone**: convert local civil date/time through the IANA timezone database; detect nonexistent or repeated DST times.
6. **Resolve anchors**: query only the authorized calendar scope to find referenced events and available windows.
7. **Build temporal interpretation**: preserve raw phrase, normalized value, timezone, precision, confidence, and evidence.
8. **Validate constraints**: end after start, duration bounds, past-time policy, protected-time collisions, fixed commitments, recurrence limits.
9. **Choose action**: create/update proposal, planner suggestion, or one clarification question.
10. **Preview**: show the interpreted date/time in local human-readable form before a write is approved.

A model may help interpret ambiguous language, but it must not be the sole authority for timezone conversion, date arithmetic, availability, or validation. The final normalized temporal shape must pass deterministic validation.

### 4.5 Confidence and clarification policy

- **High confidence + low impact:** prefill the form or prepare a proposal; still show the interpretation.
- **Medium confidence:** show one compact confirmation, e.g. «منظورت پنجشنبهٔ همین هفته است؟»
- **Low confidence or conflicting interpretations:** ask one focused question; do not create a guessed time.
- **Conflicting calendar commitments:** show the conflict and propose alternatives; never silently move a fixed commitment.
- **Relative anchor with multiple matches:** list the matching event titles and dates, then ask the user to select one.
- **No explicit clock time:** do not invent one. A date without a clock is not automatically a Goal: distinguish a day-level commitment («فردا برای پایان‌نامه وقت بگذار») from a task deadline («تا جمعه تحویل بدهم») and a date reference («جلسه فردا»). Only the first is a Goal candidate; the second is a deadline and the third may need a clock or a clarification. If the request is to schedule a timed activity, use the planning engine to suggest an available slot and label it as a suggestion.

### 4.6 Applying time to create AND edit

The same temporal resolver must be used for both create and update operations.

Examples:
- «فردا بعد از جلسه‌ام یک ساعت ورزش بذار» → resolve tomorrow, find the referenced meeting, locate a valid one-hour slot after it, then show the proposed slot.
- «جلسه فردا رو بنداز پنجشنبه ساعت ۳» → resolve the existing meeting, resolve Thursday in the active timezone, preserve duration unless the user changes it, then preview the move.
- «این هدف رو تا آخر هفته ادامه بده» → extend the goal's date range through the locale's interpretation of end-of-week; clarify if the locale or week boundary is ambiguous.
- «از ۹ تا ۱۱ وقت محافظت‌شده بذار» → create a two-hour protected block, subject to collision and autonomy checks.

An update must use the existing entity's duration, commitment type, labels, and other fields as defaults unless the user explicitly changes them. Never reset unspecified fields during an update.

---

## 5. Conversation continuity, archive, and memory

### 5.1 Three distinct concepts

Do not conflate:

1. **Conversation history** — the user-visible transcript, retained so the user can return to prior discussions.
2. **Conversation context** — a bounded, privacy-filtered subset used to understand the current turn.
3. **Assistant memory** — selected, structured facts/preferences that are useful across conversations and can be reviewed and controlled.

A full transcript is not automatically a memory, and a memory summary is not a replacement for the transcript.

### 5.2 Persistence requirements

The current client-held six-turn history is not sufficient for the requested product. Introduce durable, user-owned conversations and messages through a dedicated persistence design; do not repurpose `agent_runs`, `agent_plans`, or tool-call digests as chat storage.

Minimum conceptual entities:
- `conversations`: owner, title, status, created/updated timestamps, last activity, archive state;
- `conversation_messages`: conversation, owner/tenant, role, content, created timestamp, message order, content classification;
- `conversation_summaries`: compact summaries for context retrieval, versioned and linked to source message ranges;
- `assistant_memories`: selected structured facts/preferences, provenance, confidence, created/updated timestamps, user review state;
- `conversation_attachments`: references to files/media, not uncontrolled inline blobs.

All records must be scoped to the authenticated user/tenant. Enforce ownership in service and database access paths. Never allow a conversation ID to become an authorization shortcut.

### 5.3 Archive, backup, export, and deletion

- Conversation history is available until the user deletes it or a disclosed retention policy expires it.
- Archiving hides a conversation from the active list but does not delete it.
- Search across archived and active conversations must respect privacy scope.
- Provide user export and delete controls.
- Deletion must cover messages, summaries, derived memories, attachments, and backup lifecycle according to a documented deletion/expiry policy.
- Backups must be encrypted, access-controlled, tested for restore, and governed by a documented retention window. A backup is disaster recovery, not a way to bypass user deletion indefinitely.
- Show a clear distinction between archive and delete.
- Do not use PRIVATE notes or PRIVATE module content as assistant context unless a separate, explicit permission model allows it.

### 5.4 Context construction

For a new turn, construct a bounded context from:
- recent messages in the active conversation;
- a versioned conversation summary when needed;
- the last relevant entity/action;
- relevant user-approved memories;
- current module and selected item;
- current local date/time and IANA timezone.

Apply data minimization and module-level consent before retrieval. The user must be able to see what context was used when the assistant reads personal records. External-provider consent remains separate from permission to access a module.

### 5.5 Incidental ideas and thoughts

If the user shares a useful idea without saying «یادداشت کن»:
- keep it in the conversation transcript;
- make it searchable and retrievable later;
- optionally offer a quiet, dismissible «می‌خواهی این بخش را به یادداشت تبدیل کنم؟» suggestion when confidence is high;
- never convert it to a note automatically.

This satisfies the user's ability to return to a thought without turning every conversation into an unsolicited note.

---

## 6. Contextual create actions and assistant suggestions

- Place the module's primary create action above the conversation area.
- Keep the assistant composer available in every primary module.
- In Calendar, expose New block / Goal; in Tasks, New task; in Notes, New note; in Events, New event.
- A create action opens the shared modal shell with the module-specific form.
- The assistant may prefill fields from the conversation, but every inferred value remains visible and editable.
- Each suggestion card includes: suggested value, reason/evidence, confidence when useful, Edit, Accept, and Dismiss.
- Accepting a suggestion fills a draft; it does not bypass Save, proposal approval, or Change Set rules.
- For updates, display a before/after summary and preserve undo where supported.

---

## 7. Accessibility, visual quality, and ADHD-aware interaction

- One primary action per surface; avoid competing buttons and mode selectors.
- Use progressive disclosure rather than exposing every advanced field at once.
- Keep the composer visually calm and spacious; the conversation can expand without making the calendar unusable.
- Avoid excessive stickers, motion, badges, and simultaneous accent colors.
- Use predictable placement and stable visual semantics.
- Do not communicate status by color alone.
- Support keyboard navigation, visible focus, screen readers, text scaling, RTL/LTR, and reduced motion.
- Use supportive, non-punitive language. A missed goal is a state to recover from, not a failure label.
- Make dismiss, undo, and manual editing first-class actions.

---

## 8. Current implementation audit (main @ ae7bad8)

This section records the code-level baseline observed while preparing this specification.

### 8.1 Calendar block semantics and visuals

- `calendar_entries.all_day` is an existing boolean and `EntryFields.tsx` currently renders it as a checkbox labeled with `common.allDay`.
- `EntryFields` is shared by create/edit entry forms, making it a central point for the first UI change.
- `calendar_entries.entry_type` already distinguishes the four commitment types.
- Current block rendering uses type-neutral colors and label colors in parts of the calendar; type identity and user-label color need explicit separation.
- Existing goal-related behavior/tests already treat all-day calendar entries as goal-like ranges. The requested terminology aligns with this existing direction, but range semantics and conversion need a deliberate audit before implementation.
- Event records also contain `all_day`; do not apply the block-specific label change indiscriminately to event-specific forms or APIs.


### 8.1.1 Phase 0 code audit — verified findings at `main@ae7bad8`

The first pass across `CalendarService`, `EntryFields`, `CalendarPage`, `GoalSection`, and the ICS exporter establishes the following implementation facts and risks:

**Existing date-boundary contract**
- The application currently behaves as if an all-day entry's end is inclusive at the user-facing date level. The calendar day expansion, goal day-coloring, and multi-day rendering subtract 1 ms from `end_at` before identifying the last covered date.
- The API stores `start_at` and `end_at` as timestamps and validates only `end_at >= start_at`. Create/update do not normalize an all-day entry to local day boundaries.
- ICS export converts the stored start and end instants to the user's local dates and emits RFC 5545 DATE values with an exclusive `DTEND` on the day after the last covered local date. This is the correct external representation for an inclusive UI date range.
- Therefore, the proposed exclusive-end canonical storage contract is **not** the current contract. Changing it directly would alter which dates existing goals cover. Phase 1 must retain the current inclusive UI semantics and introduce an explicit, tested boundary adapter before any storage migration is considered.

**Current form mismatch**
- `EntryFields.tsx` shows `datetime-local` start and end inputs even when `all_day` is checked. The checkbox changes a boolean; it does not switch the form into date-only mode or normalize the underlying timestamps.
- The Goal label cannot safely ship as a simple text replacement alone: a user can currently mark a timed interval as all-day while leaving its clock values intact. The form must make the date-level semantics explicit and preview the resulting covered dates.
- The calendar-entry `all_day` field is mirrored to linked `events.all_day` during block updates. The Event form and event list still have their own all-day wording and behavior. Keep the new «هدف» label scoped to calendar-entry UI; preserve event wording unless a separately reviewed event-product decision changes it.

**Aggregate-view and capacity risk**
- `CalendarService.summary()` currently adds `end_at - start_at` to `busy_minutes` for every entry, including `all_day` entries. A multi-day goal can therefore be counted as 24-hour-per-day occupancy and distort capacity/busy-time summaries.
- The same summary buckets count all-day entries in `entry_count` and `by_type`, which may be appropriate, but the product must distinguish commitment count from clock-time occupancy.
- The goal endpoint selects `all_day = true` entries and treats them as goals. It computes task progress only from tasks attached through `scheduled_slot_id`; notes and other forms of progress are not represented in that percentage.

**Visual identity gap**
- Calendar blocks currently choose label color first and commitment-type neutral color as fallback. A label can therefore fully replace the type's visual accent, contrary to the intended independent sticker/type identity.
- `GoalSection.goalColor()` uses a label color only; it does not yet provide a type-specific visual fallback or motif. This is separate from the date-range correctness work.

**Required implementation safeguards**
1. Preserve inclusive local-date semantics at the API boundary for this iteration; do not migrate existing timestamps to exclusive-end storage as part of the label change.
2. Introduce a date-only Goal editor that derives local start/end instants using the owning calendar's IANA timezone. On toggle, show the dates that will be retained; never silently discard clock information.
3. Add explicit tests for one-day, multi-day, midnight boundaries, leap day, Jalali/Gregorian year boundary, timezone changes, and DST gap/overlap.
4. Exclude all-day goals from clock-capacity `busy_minutes` (or expose a separately named day-occupancy metric) while retaining them in commitment counts and goal summaries.
5. Preserve ICS output as DATE values with exclusive `DTEND`; extend conformance tests to cover multi-day goals and local dates around DST transitions.
6. Keep Event UI copy unchanged; test that editing a calendar block continues to synchronize linked event dates and `all_day` without changing event-only form semantics.
7. Add migration-free regression tests for existing entries whose `end_at` is `23:59:59.999`, `23:59:59`, or an exact next-day midnight, because the current code paths do not interpret all three identically.

These findings are an audit, not a runtime change. No API, schema, migration, or frontend code has been modified in this PR.

### 8.2 Assistant and conversation

- `AgentAssistant.tsx` currently owns Quick Capture-like interaction, a floating panel, recent history, activity draft, and assistant actions in one component.
- The component currently exposes Ask / Plan / React modes. These should be removed from the user-facing interaction and replaced with automatic intent routing.
- The client currently keeps only a short recent history (six turns) in component state and sends it back to the API.
- `converse-contract.ts` explicitly documents that the server stores no conversation text; history is capped and sanitized for each request.
- `agent_runs` and `agent_plans` are operational records, not substitutes for durable chat history.
- The current UI includes a separate «capture this as a note» action. The transcript archive should make incidental thoughts retrievable without requiring this action.

### 8.3 Temporal understanding already present

- `activity-shape.ts` is a deterministic parser for Persian/English digits, selected weekday names, today/tomorrow/day-after-tomorrow, simple clock expressions, duration, and a limited place phrase.
- A date without a clock is currently interpreted as `all_day = true`; a clock expression creates a timed interval.
- When a clock is present without a date and has already passed, the parser moves it to the next day.
- A timed activity defaults to a one-hour duration when the user gives no duration.
- The current extractor is a useful deterministic foundation, not a complete temporal language engine. It does not yet cover the full range of Jalali dates, «بعد از جلسه»، robust time ranges, recurrence, deadlines, ambiguous periods, or timezone/DST resolution described above.
- The frontend currently sends a UTC offset. The calendar model already has an IANA timezone field; temporal resolution should use that canonical timezone rather than a fixed offset.
- The existing agent flow can create proposals and plans. The temporal resolver must feed those existing guarded write paths, not introduce a parallel direct-write route.

### 8.4 What is not yet implemented by this specification

- Durable conversation/message persistence and full archive search.
- Structured assistant memory with provenance and user controls.
- Full temporal parser/resolver and timezone-aware relative-anchor matching.
- Unified capture/brain-dump/assistant experience without mode selection.
- Goal-labeled calendar block UI and multi-day conversion flow.
- Commitment-type sticker/texture system and its accessibility states.
- Shared create-modal shell and contextual AI suggestion components.

---

## 9. Delivery plan and acceptance criteria

### Phase 0 — Contract and regression audit
- Map all current all-day usages across calendar entries, events, ICS import/export, agent tools, forms, and tests.
- Confirm whether multi-day all-day entries use inclusive UI dates and exclusive storage end.
- Identify all create/update endpoints that accept temporal values.
- Document timezone ownership and current calendar selection rules.

**Exit:** no unresolved ambiguity in API semantics, existing data migration requirements, or ICS compatibility.

### Phase 1 — Calendar visual language and Goal behavior
- Introduce type-specific visual tokens and motifs.
- Separate commitment type from label color.
- Rename the calendar-entry control to Goal.
- Add date-range interaction and explicit conversion preview.
- Preserve API field `all_day` in this phase unless a separate versioned API decision is approved.

**Acceptance:**
- All four commitment types are distinguishable without color alone.
- Labels do not erase type identity.
- Goal ON creates/edits a date-level commitment; Goal OFF creates/edits a timed interval.
- One-day and multi-day goals render correctly in day/week/month/quarter/year views.
- Timed ↔ goal conversion preserves all non-temporal fields and has an undo/confirmation path.
- Event all-day behavior and ICS conformance tests remain unchanged.

### Phase 2 — Unified assistant shell
- Merge Quick Capture, Brain Dump, and assistant composer experiences.
- Remove visible Ask / Plan / React selection.
- Add contextual create actions above the conversation.
- Replace separate mode-dependent UI with server-side intent classification.
- Keep the assistant named «یادآور».

**Acceptance:**
- A user can ask, capture, brainstorm, create, edit, or plan from the same composer.
- No mode selection is required.
- The assistant can respond conversationally without creating records.
- Writes remain proposals or approval-gated actions.
- The same composer works from Calendar, Tasks, Notes, and Events with correct contextual hints.

### Phase 3 — Temporal understanding v2
- Add structured temporal interpretation and field-level confidence.
- Support Jalali/Gregorian date expressions, ranges, durations, deadlines, relative anchors, recurrence, and timezone/DST.
- Use the same resolver for create and update.
- Connect relative anchors to authorized calendar reads and the planning engine.

**Acceptance:**
- «فردا بعد از جلسه‌ام یک ساعت ورزش بذار» resolves the referenced meeting and proposes a valid one-hour slot after it.
- If there are multiple possible meetings, the assistant asks which one.
- «تا جمعه تحویل بدم» is treated as a deadline, not a Friday appointment.
- «جلسه فردا رو بنداز پنجشنبه ساعت ۳» preserves the existing duration and other fields.
- Date/time previews match the active calendar timezone, including DST boundary tests.
- No inferred or default time is described as user-supplied.

### Phase 4 — Durable conversation and memory
- Add dedicated persistence, access isolation, summaries, archive/search, export/delete, backup and restore policy.
- Separate transcript from assistant memory.
- Add optional suggestion to convert incidental ideas into notes.

**Acceptance:**
- Conversation history survives closing and reopening the app and across supported devices.
- Archived conversations remain searchable but are not in the active list.
- Memory entries expose provenance and can be reviewed/removed by the user.
- Deleting a conversation follows the documented deletion and backup-expiry policy.
- Cross-user/tenant access tests, privacy tests, backup-restore tests, and retention tests pass.

### Phase 5 — Shared create experience and QA
- Apply shared modal shell to each entity type.
- Add editable, evidence-backed AI field suggestions.
- Run visual regression, keyboard/screen-reader, RTL, theme, responsive, and end-to-end tests.

**Exit:** all user-visible claims match implemented behavior; no feature is labeled complete solely because its schema or API exists.

---

## 10. Required test matrix

| Area | Critical cases |
|---|---|
| Goal semantics | one-day, multi-day, leap day, month/year boundary, Jalali/Gregorian boundary |
| Conversion | timed→goal, goal→timed, cancel, undo, preserve labels/relations/type |
| Commitment visuals | four types × light/dark × compact/dense × label colors |
| Time parsing | Persian/Arabic/Latin digits, 12/24h, relative dates, weekday, range, duration |
| Temporal ambiguity | approximate time, ambiguous weekday, multiple anchor events, missing timezone |
| Timezone | DST gap, DST overlap, timezone change, cross-midnight interval |
| Create/update | same temporal resolver, preserve unspecified fields, conflicts |
| Conversation | session restore, multi-device, archive/search, long history summarization |
| Privacy | consent off, PRIVATE data exclusion, tenant isolation, export/delete, backup expiry |
| Assistant autonomy | proposal, reject, expiry, conflict, undo, no silent writes |
| Accessibility | keyboard, focus, screen reader, contrast, reduced motion, text scaling, RTL |

## 11. Product metrics

Measure behavior rather than clinical outcomes:

- **Capture completion rate:** share of started captures that become a useful saved item.
- **Temporal correction rate:** share of AI-inferred dates/times edited before approval.
- **Time-to-correct schedule:** time from request to a valid, user-approved schedule.
- **Plan recovery rate:** share of disrupted plans that return to a workable state.
- **Suggestion acceptance / dismissal:** quality and relevance of field suggestions.
- **Conversation retrieval success:** ability to find a prior thought or decision.
- **Unintended write rate:** target zero.

These are product usability metrics, not diagnostic or treatment measures.

---

## 12. Decisions required before implementation

1. Confirm the user's active calendar is the canonical timezone source when multiple calendars exist.
2. Confirm the exact week boundary for «آخر هفته» in each supported locale.
3. Define whether a multi-day goal is represented by one all-day entry with an exclusive end date (recommended) or by one entry per date.
4. Define conversation retention duration and backup expiry after user deletion.
5. Define whether conversation memory is opt-in at first use or enabled with a clear, granular privacy setting.
6. Confirm the first implementation surface: desktop/tablet calendar and assistant, followed by Tasks, Notes, and Events.

**Recommendation:** retain `all_day` in the storage/API contract for now, expose it as **Goal** in the calendar-entry UI, and ship the new behavior only after the all-day/ICS regression audit. Build temporal interpretation as a shared domain service used by both assistant create and update paths.
