# Yadavar — Model Capability Registry Specification v1.0

**Status:** Proposed technical specification for review  
**Phase:** PS0 / PS1  
**Scope:** Provider/model catalog, capability evidence, immutable revisions, eligibility and model resolution  
**Implementation status:** Specification only. No registry service, database migration or production model selection is implemented by this document.

## 1. Purpose

The Model Capability Registry is the server-owned source of truth for which model revisions may be considered for a Yadavar workflow and what each revision has demonstrated it can do.

It separates:
- provider identity and endpoint configuration;
- model identity and immutable model revisions;
- capability claims and test evidence;
- workflow capability requirements;
- policy eligibility and runtime availability;
- pricing metadata and cost estimation.

A model name, vendor marketing claim or user preference is not evidence that a capability is supported.

## 2. Registry authority and invariants

1. Only authorized server-side operators or controlled registry pipelines may create or change registry records.
2. The LLM, frontend and user-supplied prompts cannot modify registry data.
3. Every inference request resolves to one immutable `modelRevisionId`.
4. Only `VERIFIED` revisions are eligible for normal production routing.
5. `UNKNOWN` capability values are treated as unsupported for hard requirements.
6. Capability verification is scoped to a model revision, adapter version, API compatibility profile and evaluation suite version.
7. Pricing data is versioned independently from capability verification.
8. Data residency, retention and privacy claims require documentary evidence and an explicit verification status.
9. A suspended revision is immediately ineligible for new requests; in-flight requests follow the incident policy.
10. Registry state never overrides consent, privacy, entitlements, budget, funding source or autonomy policy.

## 3. Conceptual data model

### 3.1 Provider

Represents a provider organization and approved integration identity.

| Field | Type | Rule |
|---|---|---|
| `providerId` | UUID/string | Stable internal identifier |
| `slug` | string | Unique, immutable key |
| `displayName` | string | User-safe display label |
| `status` | enum | `DRAFT`, `ACTIVE`, `SUSPENDED`, `RETIRED` |
| `endpointProfileId` | reference | Server-managed endpoint profile |
| `supportedRegions` | string[] | Verified region identifiers |
| `documentationUrl` | URL | Official API documentation |
| `termsEvidence` | reference[] | Terms, DPA, retention and regional evidence |
| `createdAt/updatedAt` | timestamp | Audit metadata |

Provider activation is not sufficient to make any model revision eligible.

### 3.2 Model

Represents a logical model family. It is not directly routable.

| Field | Type | Rule |
|---|---|---|
| `modelId` | UUID/string | Stable internal identifier |
| `providerId` | reference | Owning provider |
| `slug` | string | Unique within provider |
| `displayName` | string | Human-readable name |
| `modelFamily` | string | Optional family grouping |
| `lifecycleStatus` | enum | `ACTIVE`, `DEPRECATED`, `RETIRED` |
| `createdAt/updatedAt` | timestamp | Audit metadata |

### 3.3 Model revision

A revision is the immutable routing target.

| Field | Type | Rule |
|---|---|---|
| `modelRevisionId` | UUID/string | Immutable primary identifier |
| `modelId` | reference | Logical model |
| `providerModelIdentifier` | string | Exact provider-side model/version identifier |
| `apiCompatibilityProfile` | string | Versioned provider API profile |
| `adapterId` | string | Adapter implementation identity |
| `adapterContractVersion` | string | Contract compatibility |
| `adapterVersionRange` | string | Approved implementation range |
| `revisionStatus` | enum | `DRAFT`, `TESTING`, `VERIFIED`, `SUSPENDED`, `DEPRECATED` |
| `contextWindow` | integer/null | Verified maximum input context |
| `maxOutputTokens` | integer/null | Verified output limit |
| `supportedModalities` | enum[] | `TEXT`, `IMAGE`, `AUDIO_INPUT`, `AUDIO_OUTPUT`, etc. |
| `regionConstraints` | object | Verified processing/availability restrictions |
| `dataPolicy` | object | Retention, training use, residency, subprocessors; evidence-backed |
| `rateLimitProfileId` | reference/null | Operational limit profile |
| `createdAt/verifiedAt` | timestamp | Audit metadata |
| `verifiedBy` | identity/reference | Authorized reviewer or pipeline |

A change to provider model identifier, API profile, adapter compatibility, data policy or capability evidence creates a new revision. Do not edit an existing verified revision in place.

### 3.4 Capability assertion

A capability assertion records one claim for one immutable model revision.

| Field | Type | Rule |
|---|---|---|
| `assertionId` | UUID | Stable identifier |
| `modelRevisionId` | reference | Immutable revision |
| `capabilityKey` | enum/string | Controlled vocabulary |
| `supportLevel` | enum | `SUPPORTED`, `PARTIAL`, `UNSUPPORTED`, `UNKNOWN` |
| `verificationStatus` | enum | `UNVERIFIED`, `TESTING`, `VERIFIED`, `STALE`, `REVOKED` |
| `qualityScore` | decimal/null | Score on named evaluation scale |
| `qualityThreshold` | decimal/null | Required threshold for the capability |
| `evaluationSuiteVersion` | string | Reproducible test suite |
| `evidenceRefs` | reference[] | Test reports, official docs or measured results |
| `verifiedAt` | timestamp/null | Verification time |
| `expiresAt` | timestamp/null | Optional evidence freshness deadline |

Recommended initial capability vocabulary:
- `GENERAL_REASONING`
- `STRUCTURED_OUTPUT`
- `TOOL_CALLING`
- `JSON_SCHEMA_STRICT`
- `LONG_CONTEXT`
- `PERSIAN_QUALITY`
- `ENGLISH_QUALITY`
- `MULTILINGUAL`
- `LOW_LATENCY`
- `CLASSIFICATION`
- `SUMMARIZATION`
- `STREAMING`
- `IMAGE_INPUT`
- `AUDIO_INPUT`
- `AUDIO_OUTPUT`
- `CANCELLATION`
- `USAGE_REPORTING`

Capability vocabulary changes are versioned. Do not overload one capability key with multiple meanings.

### 3.5 Capability profile

A profile describes the minimum capabilities required by a workflow. It does not name a provider.

Example profile:

```json
{
  "profileId": "daily_plan_reasoning",
  "profileVersion": 1,
  "requirements": [
    { "key": "GENERAL_REASONING", "minimumSupport": "SUPPORTED" },
    { "key": "STRUCTURED_OUTPUT", "minimumSupport": "SUPPORTED" },
    { "key": "PERSIAN_QUALITY", "minimumScore": 0.85, "evaluationSuite": "yadavar-persian-v1" }
  ],
  "hardConstraints": {
    "modalities": ["TEXT"],
    "maxLatencyClass": "STANDARD",
    "dataClassesAllowed": ["PUBLIC", "STANDARD"],
    "requiresVerifiedUsageReporting": false
  },
  "rankingWeights": {
    "quality": 0.45,
    "latency": 0.20,
    "cost": 0.20,
    "reliability": 0.15
  }
}
```

The example values illustrate structure only; they are not approved production thresholds or weights.

Profiles are versioned and owned by product/engineering. Hard constraints cannot be overridden by ranking weights.

### 3.6 Pricing record

Pricing is separate from capability verification.

Required fields:
- `pricingRecordId`, `providerId`, `modelRevisionId`;
- `unitType` (input token, output token, cached token, image, audio, request, time or other);
- `rate`, `currency`, `billingUnit`;
- `effectiveFrom`, `effectiveTo`, `retrievedAt`;
- `sourceUrl`, `verificationStatus`, `verifiedBy`;
- `region`, `serviceMode` and any conditions that change the rate.

Pricing must never be embedded as constants in routing code. If a valid pricing record is unavailable, cost is `UNKNOWN`; the resolver must follow the workflow's budget policy rather than inventing a rate.

## 4. Capability verification lifecycle

### 4.1 Revision lifecycle

`DRAFT → TESTING → VERIFIED → DEPRECATED → RETIRED`

Any active revision may transition to `SUSPENDED` when a security, privacy, reliability or compatibility incident occurs. Only an authorized review can restore it to `VERIFIED`.

### 4.2 Verification requirements

Before a revision becomes `VERIFIED`:
1. official API and model identity are confirmed;
2. adapter contract suite passes for the pinned adapter version;
3. capability tests pass against the declared evaluation suite;
4. Persian and English task quality is measured where relevant;
5. structured output and tool calling are evaluated independently;
6. usage reporting and cost provenance are characterized;
7. privacy, retention, training-use, region and subprocessor evidence is reviewed;
8. endpoint, credential and network controls pass security review;
9. latency, rate limits, cancellation and failure modes are measured;
10. reviewer, evidence references and verification timestamp are recorded.

An official feature claim may be recorded as documentary evidence, but it does not replace behavioral tests for Yadavar workflows.

### 4.3 Staleness

A capability assertion becomes `STALE` when:
- its evidence expires;
- the provider model/API behavior changes;
- the adapter compatibility changes;
- the evaluation suite is materially updated;
- a relevant incident invalidates the result.

A stale hard requirement makes the revision ineligible until reverified.

## 5. Model resolution algorithm

The resolver accepts a workflow capability profile and a server-authorized request context. It returns an immutable model revision or a typed failure.

### Step 1 — Authorization gate

Verify:
- user/workspace identity;
- consent and provider-processing permission;
- data class and purpose;
- product capability entitlement;
- immutable funding source;
- budget/quota/rate/concurrency constraints;
- regional and retention constraints.

If authorization fails, stop before registry selection.

### Step 2 — Candidate set

Select only revisions where:
- provider and model are active;
- revision status is `VERIFIED`;
- adapter and API compatibility versions are supported;
- all hard capability requirements are verified;
- data class and region policy are compatible;
- funding source permits the provider credential route;
- no suspension, incident block or user exclusion applies.

### Step 3 — User constraints

Apply explicit user preferences such as pinned provider/model only if:
- the selected revision is eligible;
- the user has authority to set the preference;
- the preference does not violate policy or entitlement.

If a pinned revision is unavailable, return `PINNED_MODEL_UNAVAILABLE`. Do not silently ignore the pin.

### Step 4 — Ranking

Rank eligible candidates using profile weights and measured operational data:
- quality against workflow-specific evaluation;
- reliability and current health;
- latency distribution;
- verified cost estimate;
- operational availability.

Hard privacy, consent, capability and budget constraints are filters, never weighted preferences.

### Step 5 — Authorization snapshot

Return a short-lived resolution containing:
- selected `modelRevisionId`;
- `adapterId` and compatible adapter version;
- capability profile version;
- registry revision/version;
- funding source;
- authorization reference;
- budget reservation reference;
- expiry/deadline;
- resolution reason code.

The selected revision is pinned for the logical request and its retries. Re-resolving is allowed only as an explicit fallback decision under the same authorization invariants.

## 6. Resolver outcomes

| Code | Meaning | Required behavior |
|---|---|---|
| `MODEL_SELECTED` | Eligible model resolved | Pin immutable revision |
| `NO_ELIGIBLE_MODEL` | No revision meets hard constraints | Fail closed; explain no compatible model |
| `PINNED_MODEL_UNAVAILABLE` | User pin cannot be honored | Ask user to select/approve another route |
| `CAPABILITY_UNVERIFIED` | Required capability lacks evidence | Do not call provider |
| `DATA_POLICY_MISMATCH` | Provider data terms/region incompatible | Do not call provider |
| `FUNDING_SOURCE_UNAVAILABLE` | No credential/plan funding for route | Do not switch funding source |
| `BUDGET_UNAVAILABLE` | Budget cannot be reserved | Stop before inference |
| `REGISTRY_STALE` | Registry/evidence freshness cannot be trusted | Fail closed or use separately approved safe profile |
| `PROVIDER_SUSPENDED` | Provider/model blocked | Do not route |

## 7. Data policy model

Data policy must be represented as explicit, evidence-backed fields rather than a single vague privacy score.

Minimum dimensions:
- whether provider may retain request content;
- retention duration or verified zero-retention mode;
- whether provider may use data for model training;
- processing and storage regions;
- subprocessors and transfer mechanism;
- whether data is used for abuse monitoring;
- whether deletion is supported and under what conditions;
- applicable account/contract tier and configuration prerequisites;
- evidence source, verification date and reviewer.

Unknown values are not treated as favorable. If a workflow requires a property that is unknown, the candidate is ineligible.

## 8. Operational health and circuit breaking

Registry capability verification and live provider health are distinct.

- Registry verification answers: "Has this revision passed the required tests?"
- Health status answers: "Is the approved route currently usable?"

Health states: `HEALTHY`, `DEGRADED`, `UNAVAILABLE`, `UNKNOWN`.

Health checks must not expose credentials or user content. Use bounded probes and provider status signals where trustworthy. A health failure can temporarily remove a revision from new candidate selection without rewriting its historical verification evidence.

Circuit-breaker thresholds are operational configuration and must be observable, reviewed and reversible. Do not hard-code vendor-specific thresholds into product workflows.

## 9. Registry API boundaries

Suggested internal service operations:

| Operation | Caller | Mutability |
|---|---|---|
| `resolve(profile, context)` | AI Orchestrator | Read-only resolution |
| `getRevision(revisionId)` | Provider Gateway | Read-only |
| `listEligible(profile, context)` | Admin/diagnostics | Read-only, policy-filtered |
| `createDraftRevision(input)` | Registry Admin | Write, audited |
| `submitForVerification(revisionId)` | Registry Admin/CI | State transition |
| `recordCapabilityEvidence(input)` | Verification pipeline | Append-only evidence |
| `verifyRevision(revisionId)` | Authorized reviewer/pipeline | Controlled transition |
| `suspendRevision(revisionId, reason)` | Incident role | Immediate, audited |
| `publishPricingRecord(input)` | Finance/operations role | Versioned, audited |

Public client APIs must not expose credential references, private endpoint configuration, raw evidence documents or internal ranking details that could create a security risk.

## 10. Audit and change management

Audit events should include:
- actor/service identity and role;
- action and target revision;
- prior/new lifecycle state;
- reason and ticket/incident reference;
- evidence references and evaluation suite version;
- timestamp and correlation ID.

Never overwrite verification evidence. Corrections create a new evidence record and, where necessary, a new immutable model revision.

Emergency suspension must be possible without a deployment. Reinstatement requires a recorded review.

## 11. Acceptance tests

1. Draft/testing/suspended/deprecated revisions are excluded from production resolution.
2. An unknown hard capability is treated as unsupported.
3. A verified capability is tied to exact model revision, adapter version and test suite.
4. A changed provider model identifier creates a new immutable revision.
5. A stale privacy assertion blocks a workflow requiring that property.
6. A user-pinned unavailable model returns a transparent typed failure.
7. Cost ranking never overrides a privacy or hard capability constraint.
8. Missing pricing remains unknown and cannot be displayed as a precise estimate.
9. Resolution is deterministic for the same registry snapshot and context.
10. A resolved request remains pinned to one revision across retries.
11. Funding source cannot change during fallback.
12. Provider suspension prevents new inference requests immediately.
13. Every registry mutation creates an audit event.
14. Unauthorized callers cannot create, verify, publish or suspend registry records.
15. Registry reads are tenant-safe and do not return credential material.

## 12. Delivery sequence

| Step | Deliverable | Exit condition |
|---|---|---|
| PS0.1 | Registry vocabulary and lifecycle | Architecture approval |
| PS0.2 | Data-policy evidence model | Privacy/security approval |
| PS0.3 | Resolver hard constraints and failure codes | Threat-model review |
| PS1.1 | Persistence/read model and immutable revisions | Migration + repository tests |
| PS1.2 | Capability profiles and verification pipeline | Reproducible evaluation |
| PS1.3 | Resolver service | Deterministic unit/integration tests |
| PS1.4 | Adapter contract harness integration | Shared conformance suite passes |

## 13. Decisions intentionally open

Do not decide without evidence:
- initial provider/model allowlist;
- numeric quality thresholds and ranking weights;
- verification evidence expiry periods;
- exact region/data-policy acceptance matrix;
- operational health thresholds and circuit-breaker values;
- database storage layout and indexing strategy;
- administrator roles and approval quorum;
- pricing refresh frequency and finance ownership.

**Next recommended work:** map these logical entities to the existing NestJS/Prisma architecture and write migrations only after reviewing the current schema, auth model and audit conventions. No real provider should be selected or connected as part of PS0/PS1.
