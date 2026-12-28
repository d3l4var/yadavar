# ADR-0012: Security boundary for sensitive label-profile data

- **Status:** Proposed
- **Date:** 2026-12-28
- **Scope:** Label profiles, assistant context, reminders, audit, and future sensitive profile storage

## Context

The structured-profile foundation intentionally stores only non-sensitive preferences. Consent metadata is not, by itself, an authorization boundary for sensitive values. The current consent-event migration describes its event table as append-only, but its foreign keys cascade on deletion of consent, user, and label rows; parent deletion can therefore delete historical events. This lifecycle must be resolved before claiming an immutable ledger.

No sensitive health, medication, reproductive, body, or allergy values may be stored through the current profile API.

## Verified implementation inventory (main at `ae7bad8ba0bf3a75bf0d357ec88a682eb0f11dfc`)

This section records inspected implementation facts, not target-state claims.

### CryptoService
- `backend/src/common/crypto/crypto.service.ts` uses Node.js AES-256-GCM with a fresh 12-byte random IV and a 16-byte authentication tag in a versioned string envelope.
- The current API is `encrypt(plain: string)` / `decrypt(value: string)`; it has no AAD parameter and therefore does not bind ciphertext to user, label, record, purpose, or schema identity.
- Key selection supports the current key plus one configured previous key ID. This is not a general key ring and there is no dedicated rotation workflow in this service.
- Production requires `NOTES_ENCRYPTION_KEY`; development derives a stable development-only key. A legacy v1 decrypt path may fall back to a JWT-derived key for compatibility.
- Existing unit tests cover round-trip, randomized ciphertext, tamper rejection, and plaintext passthrough. They do not cover AAD binding, tenant/record binding, multi-version key-ring rotation, or backup restore.
- The current decrypt API returns non-encrypted input unchanged. A future sensitive-record adapter must reject plaintext envelopes explicitly; it must never use this compatibility behavior as a fallback.

### Audit and privacy
- `AiAuditService.record` writes to `ai_audit_log`, falls back to `AuditOutboxService`, and publishes an `ai.access` event containing the supplied metadata.
- `AuditOutboxService.enqueue` persists the full `AuditEntry` as JSON payload. Consequently, caller-supplied metadata and reason fields must be treated as potentially persisted and propagated; sensitive plaintext must be prohibited at the API boundary.
- Audit write failures are intentionally non-fatal to the originating request. This is a product availability policy, not proof of guaranteed audit completeness. The outbox itself can also fail and logs an error.
- The canonical `ai_audit_log` relation to `users` uses `onDelete: Cascade`; user deletion can remove audit rows. This conflicts with any unconditional append-only/immutable claim and requires explicit retention/erasure design.
- `PrivacyService` is a general AI privacy gate. It does not by itself implement purpose/scope consent checks for future sensitive label-profile records.
- Current `AiService` uses note privacy settings and module consent and writes audit entries around AI note analysis. It is not a reusable authorization boundary for sensitive profile records.
- The label-profile service currently stores only strict, non-sensitive preference schemas. Healthcare, exercise, and food templates deliberately do not accept diagnosis, medication, allergy, body, reproductive, or other sensitive values. Consent records currently represent grants/revocations; they do not authorize any sensitive-record read/write API because none exists.

### Consequences
- Do not pass sensitive plaintext through the existing generic `encrypt` API until a separately reviewed AAD-capable envelope is implemented.
- Do not treat the existing AI audit table or outbox as an immutable sensitive-data audit ledger.
- Do not infer that existing AI privacy settings grant profile-scope consent.
- Keep sensitive profile collection and assistant retrieval disabled.

## Decision

### Data classification
- **Class A — ordinary preferences:** learning formats, cuisine preferences, training preferences, reminder style. Store only through strict template validation.
- **Class B — sensitive personal data:** diagnoses, medication details, allergies, body measurements, reproductive/sexual-health information, health constraints, recovery details. Do not store in current profile JSON or general notes metadata. Use a dedicated encrypted-record boundary in a future implementation.
- **Class C — derived assistant context:** summaries/embeddings derived from Class B are sensitive too and inherit source classification, consent scope, retention, and deletion policy. Never copy them into generic chat history, analytics, telemetry, or logs.

### Encryption envelope
Reuse the existing CryptoService and key-management configuration only after verifying its exact API and operational guarantees; do not introduce parallel cryptography. Each record must use authenticated encryption (AES-256-GCM where supported) with a fresh unique nonce. AAD must bind application/environment, tenant/user, label, record ID, data class, purpose/scope, and schema version. Reconstruct AAD from trusted database identifiers at read time, never from client authority. Authentication failure fails closed.

Store only ciphertext, nonce, key-version ID, schema version, and minimum routing metadata. Never put plaintext in audit metadata.

### Key lifecycle
Keep keys outside the database/source control. Support key IDs and staged rotation. Rotation is resumable and idempotent: decrypt using recorded key version, re-encrypt with active key, verify authentication, atomically replace envelope. Retain old versions only for documented migration/backup recovery. Never fall back to plaintext on key loss or authentication failure.

### Consent as runtime authorization
Every read, write, update, export, assistant retrieval, and derived-context generation must verify owner, exact purpose/scope, unexpired and non-revoked consent, accepted policy version, and actor permissions. A check at chat start is insufficient. Re-check at point of access and before background jobs consume, commit, or deliver data. Revocation blocks subsequent assistant/background access. User self-access remains independent of assistant consent.

### Audit and deletion
Audit events contain actor, action, purpose/scope, record reference, outcome, policy version, and timestamp — never sensitive values, plaintext, prompts, or decrypted payloads.

Before claiming append-only behavior, implement and test database rejection of ordinary UPDATE/DELETE, explicit retention and account-erasure semantics, no accidental cascade deletion, restricted operational purge with separate authorization and an auditable purge record, and tenant-scoped audit reads. If erasure requires removal of identifiable audit data, use documented anonymization/cryptographic erasure rather than silent cascades. Do not claim absolute immutability against privileged database operators.

### Assistant and observability
Redact sensitive values before logs, exception metadata, tracing, analytics, and support diagnostics. Do not use them for model training or generic chat history/prompt caches. Retrieval is purpose-bound, scope-filtered, minimal, and short-lived. Background jobs re-check authorization at execution. The assistant must not infer diagnoses or prescribe medication; reminders may reflect user-entered instructions but must not alter dosage/treatment.

## Required implementation sequence
1. Inventory existing CryptoService, key source, AuditService, redaction pipeline, and deletion flows; record exact APIs/gaps.
2. Resolve consent-ledger immutability and parent-deletion semantics.
3. Add dedicated sensitive-record schema/migration with owner-scoped constraints and encrypted envelope fields.
4. Implement encryption adapters using existing crypto and canonical AAD.
5. Add one authorization service for read/write/export/assistant/background paths.
6. Add key rotation and backup/restore compatibility.
7. Add adversarial tests: cross-user, wrong label/scope/AAD, tampered ciphertext, revoked/expired consent, concurrent revocation, queued-job revocation, log leakage, deletion, and key rotation.
8. Keep sensitive data entry disabled until all security tests and runbooks pass.

## Acceptance criteria
- No Class B plaintext in persistence, logs, telemetry, audit metadata, chat history, or analytics.
- Wrong-user/label/scope, expired/revoked consent, and tampered ciphertext fail closed.
- Consent is checked at point of use for sync and async paths.
- User self-access is independent from assistant consent.
- Rotation is resumable, verifiable, and tested against backup restoration.
- Event-ledger behavior matches documented immutability/deletion guarantees.
- No sensitive-data UI/API is enabled before full tests and security review.

## Non-goals
This ADR does not authorize sensitive-data collection, medical decision support, sensitive fields in current profile APIs, or assistant access to health/medication data.
