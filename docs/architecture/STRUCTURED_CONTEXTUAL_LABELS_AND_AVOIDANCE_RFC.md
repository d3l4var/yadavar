# Structured Contextual Labels & Avoidance — Architecture RFC

Status: Draft / architecture-first. This document defines the next implementation slice; it does not claim runtime support.

## 1. Product contract

Labels remain the user's cross-module semantic layer. A label is not a task category and not a replacement for existing entity relations. It adds reusable context to Tasks, Notes, Events, and Calendar Entries (including date-only Goals), while preserving the existing `label_relations` assignment mechanism.

Initial built-in label templates:
- `learning`
- `healthcare` (user-facing Persian: «پزشک و دارو»)
- `exercise`
- `food`

Templates are user-owned instances, not global shared profile records. A user may create a label without completing its profile, add free-form description, and fill structured fields gradually. Built-in templates must be seeded idempotently per user and must never overwrite user edits.

## 2. Current implementation baseline (main)

- `labels` currently stores name, enum family, color, description, workflow_enabled and is_custom_family.
- `label_relations` provides polymorphic links for NOTE, TASK, EVENT, CALENDAR_ENTRY and PROJECT.
- `label_workflows` stores workflow type, trigger_conditions and actions as JSON.
- `LabelsService` already supports create/list/update, assignment, batch assignment and entity hydration.
- `PrivacyService` is a mandatory AI read gate, but its current matrix treats labels/relations as readable for several AI actors and has no domain-profile sensitivity classification.
- Existing label families are generic. Do not overload `family` as a domain schema and do not break existing family values or API clients.

## 3. Domain profile model

Keep label identity/appearance separate from domain profile data. Add a stable `template_key` and `template_version` to distinguish built-in semantics from display names. Profile data must be validated by template-specific schemas and must not be interpreted as arbitrary executable workflow JSON.

Recommended relational shape:
- `label_profiles`: one-to-one with label; template_key, schema_version, non-sensitive preferences JSON, created/updated timestamps.
- `label_profile_secrets`: one-to-one with profile; encrypted sensitive payload, key version, updated timestamp. Never return ciphertext or plaintext through generic label list/entity hydration.
- Domain-specific validators and typed DTOs in backend; versioned JSON payload is acceptable for evolving preference fields, but sensitive fields must be isolated and encrypted.

Profile fields by template (all optional unless explicitly required for a specific feature):

### Learning
- education level, field/discipline, current courses/books/skills
- study interests, preferred formats and study techniques
- language preferences and learning goals
- course/chapter/book completion targets belong to Tasks/Projects, linked by label; do not duplicate task state in profile.

### Healthcare / medication
- care context, clinician-provided instructions, medication schedule references, allergies and relevant restrictions
- recovery windows are Calendar Entries / Goals; medication reminders are Tasks or scheduled notifications; appointments are Events; clinician notes remain Notes.
- sex-related and reproductive-health details, diagnoses and other highly sensitive facts are strictly optional, separately consented, encrypted, and excluded from assistant context unless the current request requires them and the user has granted the relevant purpose-specific access.
- Do not infer diagnosis, medication, dosage, or treatment. The assistant may organize user-entered clinician instructions, but must not create or alter medical instructions.

### Exercise
- preferred sports, goals, experience level, available equipment and preferred training formats
- physical measurements, injuries, conditions and limitations are optional sensitive attributes, separately consented and encrypted.
- workouts are Tasks; workout sessions and competitions are Calendar Entries / Events; coach guidance is Notes.

### Food
- cuisine and taste preferences, cooking skill, kitchen equipment, budget and locally available ingredients
- allergies, dietary restrictions and health-related nutrition constraints are sensitive and purpose-limited.
- nationality must not be used to infer food preferences; let the user explicitly choose cuisines/cultural food preferences. Location is optional and used only for availability/seasonality when explicitly allowed.
- meal suggestions are proposals; grocery preparation can create Tasks; cooking time can create Calendar Entries.

## 4. Avoidance rules

Introduce an independent `avoidance_rules` aggregate; do not model avoidance as a negative label. Each rule has:
- owner, title, explanation, category (behavioral, temporal, location, food, health, personal, other)
- severity/importance, enabled state, start/end validity and recurrence
- trigger scope: linked entity (label/task/note/event/calendar entry), label family/template, temporal condition, geographic condition
- user-authored reminder text and optional suggested safe action
- consent/purpose metadata for sensitive categories

Rules must support explicit links to a label, Task, Note, Event or Calendar Entry, and contextual triggers with no entity link. A rule can have more than one scope only when the matching semantics are explicit (ALL/ANY), not implicit.

Location triggers are opt-in, permission-gated, coarse where possible, and must not create continuous location tracking. Temporal triggers use the owning calendar/user IANA timezone and explicit recurrence semantics. No geofence or notification may be activated merely by creating a rule; the user must enable the trigger.

## 5. Context assembly and assistant policy

Implement a single `ContextAssembler` for assistant/planning use. It receives the current user request, requested operation, entity IDs, time window, timezone, and explicit purpose. It returns a minimal context bundle with provenance and access decisions.

Order:
1. Authenticate owner and resolve target entities.
2. Apply PrivacyService policy to each data class.
3. Include only profile fields relevant to the request purpose.
4. Evaluate active avoidance rules against explicit entity/time/location context.
5. Produce suggestions with short explanations ("why this was suggested") and source references.
6. Require user confirmation before creating/updating commitments, medication reminders, event attendance or other consequential changes.

Default deny for sensitive profile fields. Consent is purpose-specific, revocable and auditable. Assistant responses must distinguish user-provided facts, inferred non-sensitive preferences, and suggestions. Never treat model inference as a stored health fact.

## 6. Privacy, security, retention

- Separate consent records by purpose and sensitive data class; record actor, purpose, scope, version, timestamp and revocation.
- Encrypt sensitive profile payloads using the existing CryptoModule/key-management pattern; include key version and rotation plan.
- Enforce owner scoping in every query and test cross-tenant access as 404/denied consistently with existing policy.
- Never expose secrets in list endpoints, logs, analytics, audit payloads, assistant traces, exports or generic entity hydration.
- Audit reads and writes to sensitive profile data and consent changes without copying plaintext into audit records.
- Revocation immediately blocks future context assembly; deletion must cover encrypted payloads, derived caches and assistant context stores according to retention policy.
- Do not store a user's medical/sexual data in the general-purpose label description or chat history as a substitute for the protected profile.

## 7. API contract direction

Proposed endpoints (exact routes to be finalized against current route conventions):
- `GET /labels/templates`
- `GET /labels/:id/profile`
- `PUT /labels/:id/profile` (template-specific validation; partial, versioned updates)
- `GET /avoidance-rules`
- `POST /avoidance-rules`
- `PATCH /avoidance-rules/:id`
- `DELETE /avoidance-rules/:id`
- `POST /avoidance-rules/:id/links` and corresponding unlink operation
- consent grant/revoke endpoints under the existing privacy conventions.

Generic `GET /labels` must remain safe and must not hydrate profile secrets. Profile reads should return only fields the caller is authorized to see, with explicit redaction metadata where useful.

## 8. Implementation sequence and acceptance gates

### Slice A — safe foundation
1. Add template registry and idempotent built-in label seeding.
2. Add profile metadata and non-sensitive profile CRUD with schema versioning.
3. Add explicit template validators and ownership tests.
4. Add privacy classification and deny-by-default tests before any sensitive profile fields are persisted.

### Slice B — protected domain profiles
1. Add consent model and purpose-specific grant/revoke.
2. Add encrypted sensitive payload storage via CryptoModule.
3. Add access audit and cross-tenant, revoked-consent, log-redaction and deletion tests.
4. Add healthcare/exercise/food sensitive fields only after these gates pass.

### Slice C — avoidance
1. Add typed avoidance rules, links and scope evaluation.
2. Add timezone-aware temporal evaluator.
3. Add opt-in location evaluator with permission checks.
4. Add deterministic tests for ALL/ANY scopes, recurrence, expiry and disabled rules.

### Slice D — assistant integration
1. Add ContextAssembler and provenance.
2. Integrate with assistant and planning through existing privacy gates.
3. Add explanation, confirmation and refusal tests.
4. Only then enable meal, learning, exercise and care-context suggestions.

## 9. Explicit non-goals for this RFC

- No automatic diagnosis, prescription, dosage recommendation or medical treatment.
- No nationality-based inference of food preference.
- No background location tracking.
- No automatic changes to fixed commitments or sensitive schedules.
- No breaking changes to current label family enum, label relations, Events or Calendar storage contract.
- No merge to main until migrations, API contracts, security tests, frontend workflows and CI are green.

## 10. Required tests

- Existing label create/update/assign/replace/hydration regression suite.
- Idempotent template seeding and user customization preservation.
- Template mismatch, schema version migration and malformed payload rejection.
- Cross-tenant profile/rule/consent access denied.
- Sensitive data absent from generic label list, logs, analytics and assistant traces.
- No assistant access without purpose-specific consent; revocation blocks subsequent reads.
- Avoidance ALL/ANY matching, time-zone boundaries, recurrence, expiry and explicit location permission.
- Assistant provenance, minimal context, explanation and confirmation before mutations.
