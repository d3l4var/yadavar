# Structured Label Profile UX — Implementation Slice A

Status: Proposed implementation contract for review through a draft PR.
Scope: Frontend experience for existing structured label templates. This document does not authorize new sensitive-data storage, AI access, consent grants, or changes to backend policy.

## Product objective

Turn a label from a visual tag into a lightweight, reusable context card that can organize related tasks, notes, events, and calendar blocks without creating another complex settings area. The experience must remain fast to scan and low-friction for adults with ADHD.

## Entry points

1. Keep the existing Labels board and its current CRUD/assignment behavior.
2. Add a clearly named “قالب ساختاریافته” action to the create flow and a profile summary to the label detail panel when template_key is present.
3. Offer the four existing templates from GET /labels/templates; instantiate only after an explicit user action through POST /labels/templates/:templateKey/instantiate.
4. Do not infer a template from a label name. Existing labels may be adopted only by the backend instantiate endpoint.

## Profile editor contract

Use the existing endpoints only:
- GET /labels/:id/profile
- PUT /labels/:id/profile

Treat template_key and schema_version returned by the server as authoritative. Render only fields defined for that template and schema version. Keep updates partial and preserve the existing profile values returned by the API.

### learning
- education_level: short text
- field: short text
- languages: repeatable short-text values
- interests: repeatable short-text values
- study_formats: multi-select from reading, video, audio, practice, group

### healthcare
- appointment_reminder_style: gentle, standard, advance
- preferred_contact_method: phone, message, email

This is strictly an appointment-reminder preference card. Do not add medication names, dosage, diagnoses, symptoms, treatment, provider notes, or medical history. Do not display or edit consent scopes in this slice.

### exercise
- preferred_activities: repeatable short-text values
- experience_level: beginner, intermediate, advanced
- equipment: repeatable short-text values
- training_formats: multi-select from solo, coach, group, class, outdoor

### food
- cuisines: repeatable short-text values
- flavor_preferences: repeatable short-text values
- cooking_skill: beginner, intermediate, advanced
- kitchen_equipment: repeatable short-text values
- budget_band: low, medium, high

Do not add dietary restrictions, allergies, diagnoses, body metrics, calorie targets, or medical nutrition instructions. These are outside the current profile schema and require a separate security/privacy review.

## ADHD-oriented interaction requirements

- Progressive disclosure: show a one-line summary first; expand fields only on request.
- No mandatory completion. Empty profile is a valid state.
- One clear primary action; save feedback is visible and does not erase the user's context.
- Repeatable values are added one at a time with keyboard support and removable chips.
- Avoid multi-step wizards, countdowns, streaks, guilt language, and red overdue-style indicators.
- Preserve typed values on API errors; show field-level validation where the server provides safe issue paths.
- Keep profile editing separate from label assignment. Label relationships remain the existing source of truth for cross-module links.

## Cross-module behavior

A label continues to attach to TASK, NOTE, EVENT, and CALENDAR_ENTRY through existing assignment endpoints. Profile preferences must not be copied into those entities. Calendar chips and entity counts remain presentation summaries; they must not reveal profile preferences.

## Privacy and security boundaries

- Never include profile preferences in generic GET /labels results, analytics, logs, assistant traces, or notification previews.
- Do not call consent endpoints or silently grant consent.
- No AI/planning consumer is introduced by this UI slice.
- Do not add healthcare/medication data fields. The healthcare template remains limited to reminder style and contact preference.
- Treat all profile reads and writes as user-owned data and rely on the authenticated server endpoints for ownership enforcement.
- Do not claim that a profile is encrypted or protected by a consent gate unless the backend implementation and ADR-SEC-002 acceptance gates prove that claim.

## Acceptance criteria

1. Existing label CRUD, family filters, entity assignment, and unassignment remain unchanged.
2. User can instantiate each of the four server-provided templates without duplicate labels or overwriting customized legacy labels.
3. User can read and update only the fields belonging to the returned template.
4. Unknown template keys and unsupported schema versions fail closed with a clear fallback message.
5. Empty values can be saved; partial updates preserve fields not edited in the current form.
6. No sensitive health, medication, dietary restriction, body metric, or treatment field is introduced.
7. No consent is granted and no assistant access is enabled by opening or saving a profile.
8. RTL, keyboard navigation, accessible labels, loading/error/empty states, and all supported locales are covered.
9. Existing frontend typecheck, lint, unit, and Playwright critical journeys remain green.

## Delivery sequence

- Slice A1: template discovery, instantiation, and non-sensitive profile editor.
- Slice A2: RTL/accessibility/i18n and component/API tests.
- Slice A3: cross-module presentation checks for task, note, event, and calendar block labels.
- Separate future security work: sensitive encrypted storage, purpose-specific consent, audit durability, retention/deletion, and independent privacy review. This UX spec does not authorize that work.
