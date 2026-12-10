# Yadavar — Provider Strategy & AI Cost Model v1.0

**Status:** Proposed architecture  
**Scope:** Provider abstraction, model capability selection, inference metering, cost controls and Subscription/BYOK economics  
**Related documents:** AI Agent Architecture, AI Access & Entitlements & Academy Architecture  
**Implementation status:** Documentation only. No provider is connected and no billing or inference metering service is implemented by this document.

---

## 1. Executive decision

Yadavar must be provider-independent. Product behavior, safety policy, tool permissions and user experience must not depend on a specific model vendor.

The architecture separates five concerns:

1. **AI Orchestrator:** decides which product workflow is being executed.
2. **Model Capability Registry:** describes what a model can reliably do and its operational constraints.
3. **Provider Adapter / Gateway:** translates a normalized inference request into a provider-specific API call.
4. **Policy & Entitlement Enforcement:** decides whether the user, workflow and data may use the requested capability.
5. **Usage Metering & Cost Ledger:** records usage and attributes inference and infrastructure costs.

The LLM is never the authority for access control, billing, privacy or autonomy.

## 2. Architectural boundaries

### 2.1 AI Orchestrator

Owns workflow-level decisions:
- classify the request and select an approved workflow;
- assemble a bounded context through Context Builder;
- request a model capability, not a hard-coded vendor/model;
- invoke tools only through Tool Registry and the backend permission path;
- validate structured output and handle bounded retries;
- return a user-visible result and an auditable execution trace.

It must not:
- read or write the database directly;
- receive raw provider credentials;
- decide that a user has paid or has an entitlement;
- silently change the provider or billing source;
- override Privacy, Autonomy, Consent or Audit policy.

### 2.2 Model Capability Registry

The registry describes models by capability and constraints rather than treating a model name as a product feature.

Suggested fields:
- provider_id, model_id, adapter_id and model_version;
- capability tags: general_reasoning, structured_output, tool_calling, long_context, multilingual, low_latency, classification, summarization;
- supported input/output modalities;
- context_window and output_limit;
- structured-output and tool-call compatibility;
- data handling / retention classification, where verified;
- availability region, endpoint class and operational status;
- pricing metadata with currency, unit, effective_at, source_url and verification_status;
- quality evaluation version and benchmark results;
- allowed task classes and prohibited data classes;
- rate limits and known failure modes.

Registry values are operational configuration. A model must not be advertised as supporting a capability until compatibility tests pass.

### 2.3 Provider Adapter and Gateway

Each adapter implements a normalized contract:

- generate(request) → normalized response;
- stream(request) → normalized event stream, if supported;
- estimate_usage(request) → estimate with explicit uncertainty;
- normalize_error(provider_error) → stable internal error;
- health_check() → provider/credential/route health.

The gateway is responsible for:
- resolving the selected provider and credential source;
- endpoint allowlisting and TLS verification;
- secret injection only at the outbound request boundary;
- timeouts, bounded retries and rate limiting;
- response normalization and provider-specific error mapping;
- usage extraction and reconciliation;
- redaction of secrets and sensitive payload fragments from logs.

An adapter must not receive broader application permissions than required to perform inference.

### 2.4 Policy and Entitlement Enforcement

Before every inference request, the backend evaluates:
- authenticated user and tenant scope;
- AI consent and external-provider consent;
- data classification and allowed processing purpose;
- product capability entitlement;
- inference funding source: Yadavar Subscription or BYOK;
- quota, budget, concurrency and rate limits;
- provider/model allowlist for the selected route;
- retention and region constraints where applicable.

The result is a short-lived, server-issued execution authorization. The model cannot create or modify this authorization.

### 2.5 Usage Metering and Cost Ledger

Metering is independent of the UI and provider response text. It records both estimated and provider-reported usage, with provenance.

A usage record should include:
- request_id, user_id, workspace_id and conversation_id where applicable;
- workflow_id, tool-call count and task class;
- funding_source (subscription or BYOK);
- provider_id, model_id, adapter_version;
- input_tokens, output_tokens, cached_input_tokens and other billable units when reported;
- provider_cost, currency, pricing_version and cost_status;
- latency, retry_count, outcome and error_class;
- timestamps and correlation IDs.

Do not store raw prompts or private note contents in the cost ledger. Usage telemetry must follow the same privacy and retention controls as other product data.

## 3. Provider selection policy

### 3.1 Capability-first routing

The workflow requests a capability profile, for example:

- `quick_capture_parse`: low latency, structured output, low cost;
- `daily_plan_reasoning`: reasoning quality, context handling, structured output;
- `note_summarization`: summarization, multilingual quality, context capacity;
- `tool_orchestration`: reliable tool calling and schema adherence;
- `safety_sensitive_action`: high reliability, strict structured output and mandatory backend confirmation.

The registry returns eligible models. A routing policy ranks them using:
1. policy and data eligibility;
2. capability compatibility and evaluation score;
3. user-selected provider/model constraints;
4. latency and availability;
5. cost estimate and remaining budget.

Cost must never outrank privacy or hard safety requirements.

### 3.2 User choice and system routing

Users may select an allowed provider/model preference where the product exposes that control. The system may choose among eligible models when the user has not pinned one.

A pinned provider/model that becomes unavailable must produce a clear failure or ask the user to approve a different route. It must not silently route to another provider or funding source.

### 3.3 Fallback rules

Fallback is allowed only when all conditions hold:
- the fallback is on the server-managed allowlist;
- data classification and consent permit it;
- the funding source is unchanged;
- the user's provider pinning preference permits fallback;
- the fallback model satisfies the workflow's minimum capability score;
- the estimated cost remains within the same authorized budget;
- the event is written to the audit and usage records.

No silent Subscription-to-BYOK or BYOK-to-Subscription switch is allowed. No fallback may expand the data scope or tool permissions.

If these conditions are not met, fail closed and offer a transparent retry or provider-selection action.

## 4. Subscription and BYOK cost boundaries

### 4.1 Subscription

Yadavar funds eligible inference and the infrastructure services explicitly included in the user's plan.

The entitlement service enforces:
- included capability set;
- usage quota and billing period;
- model/provider tier where applicable;
- background execution, proactive monitoring and notification entitlements;
- concurrency, rate and fair-use limits.

A plan must not promise unlimited usage unless the underlying economics and abuse controls justify it.

### 4.2 BYOK

The user supplies a supported provider credential and is billed by that provider under the user's own provider account.

Yadavar still enforces:
- the same product capability and safety policies;
- the same privacy and external-processing consent;
- provider and endpoint allowlists;
- per-user request rate, concurrency and abuse controls;
- infrastructure entitlements for Yadavar-hosted background work, monitoring, storage and delivery.

BYOK does not mean that Yadavar infrastructure is free or unlimited. Provider charges are external to Yadavar's subscription ledger, but Yadavar should still meter usage for transparency and reliability.

### 4.3 No hidden funding-source substitution

Every request has exactly one funding source:
- `YADAVAR_SUBSCRIPTION`
- `USER_BYOK`

The source is resolved before inference and becomes immutable for that request. If the selected source fails, the request stops. The user must explicitly authorize a new request using another source.

## 5. Cost model

### 5.1 Inference cost

For token-priced models, estimate:

`inference_cost = (input_tokens × input_rate) + (output_tokens × output_rate) + cached_input_cost + other_billable_units`

Rates must be stored with:
- provider and model identifiers;
- currency and billing unit;
- effective date and retrieval timestamp;
- official source URL;
- whether the rate is input, output, cached input, image, audio, tool or other unit;
- verification state and last checked timestamp.

Do not hard-code vendor prices in application logic. Prices change and may differ by region, model version, batch mode or account agreement.

For non-token billing, use a provider-specific cost adapter that converts the billable unit into a normalized cost record.

### 5.2 Total service cost

Track separately:

`total_service_cost = inference_cost + orchestration_cost + background_execution_cost + notification_delivery_cost + storage_and_network_cost + support_cost`

Not every component must be charged to the user. The separation is required to understand gross margin and avoid confusing external inference spend with Yadavar infrastructure spend.

### 5.3 Subscription unit economics

For each plan and billing period, measure:
- revenue net of taxes, payment fees and refunds;
- average and percentile inference cost per active user;
- infrastructure cost per active user;
- gross margin and contribution margin;
- cost by workflow and model;
- high-percentile and abuse-case usage;
- support and operational cost.

Pricing should not be finalized until representative usage distributions are measured. A small pilot should measure typical, heavy and burst usage before public plan limits are selected.

### 5.4 BYOK unit economics

BYOK removes Yadavar's direct inference bill for those requests, but does not remove:
- gateway and orchestration costs;
- background processing costs;
- storage, telemetry and notification costs;
- abuse prevention, support and operational costs.

BYOK may therefore require separate infrastructure entitlements or a low-cost platform tier. The commercial design must not assume zero marginal cost.

## 6. Budgeting, quota and overload protection

Use independent controls; do not collapse them into one token quota.

| Control | Purpose | Enforcement |
|---|---|---|
| Inference quota | Limit funded model usage | Entitlement/Metering |
| Monetary budget | Bound estimated or actual spend | Budget service |
| Request rate | Prevent bursts and abuse | Gateway |
| Concurrency | Bound simultaneous work | Orchestrator |
| Context budget | Limit unnecessary context | Context Builder |
| Retry budget | Prevent retry cost amplification | Orchestrator |
| Background quota | Bound scheduled execution | Job scheduler |
| Notification quota | Prevent excessive delivery | Notification service |

Before a request:
1. estimate usage and cost where possible;
2. reserve quota/budget atomically;
3. execute inference;
4. reconcile reservation against provider-reported usage;
5. release unused reservation;
6. record uncertainty if provider usage is unavailable.

If a provider does not return trustworthy usage, mark the cost as estimated. Never present an estimate as a final invoice amount.

## 7. Context and token-efficiency policy

ADHD-supportive behavior should be concise and low-friction without sacrificing correctness.

- Build context per task; do not send the entire user's workspace by default.
- Prefer compact structured facts and references over full note bodies.
- Retrieve only the minimum authorized context needed for the current workflow.
- Use summaries with source references and freshness metadata.
- Cache only where consent, data classification and retention rules permit.
- Never reuse one user's context across users or tenants.
- Avoid repeated model calls for deterministic operations; use domain services for calculations, sorting and validation.
- Tool calls should be purposeful, bounded and idempotent where possible.
- Ask a short clarification question rather than expanding context speculatively.

## 8. Retry, timeout and idempotency

- Retry only transient, classified errors.
- Use bounded exponential backoff with jitter and a strict retry budget.
- Do not retry invalid credentials, policy denials, quota exhaustion or malformed requests without a state change.
- Use idempotency keys for inference jobs where supported.
- Distinguish client disconnect from provider cancellation; cancel upstream work when safe and supported.
- Record every attempt and its cost/usage when billable.
- Never let a retry create duplicate domain actions. Tool execution requires independent idempotency and authorization.

## 9. BYOK credential security

- Encrypt credentials at rest using managed key encryption; define rotation and key-access controls before production.
- Decrypt only inside the server-side Provider Gateway at the moment of use.
- Never return a full credential to the client after submission.
- Never store credentials in browser storage, prompts, analytics, traces or application logs.
- Mask credential display; support revoke and replacement.
- Validate provider identity and endpoint against a strict allowlist. Arbitrary custom URLs are not accepted in the initial release.
- Prevent SSRF, DNS rebinding and redirects to unapproved destinations.
- Apply outbound network policy and TLS certificate verification.
- Redact secrets from exceptions and provider error bodies.
- Separate credentials by user and provider; enforce tenant ownership on every lookup.
- Define incident response and credential rotation procedures.

## 10. Reliability and observability

Minimum operational metrics:
- success rate and error rate by provider/model/adapter;
- p50/p95 latency and time to first token;
- timeout, rate-limit and authentication failure rates;
- token and cost distribution by workflow;
- estimated-versus-reported cost variance;
- fallback frequency and reason;
- quota denials and budget exhaustion;
- retry amplification;
- provider health and regional availability.

Logs and traces must use correlation IDs and redacted metadata. They must not become a secondary store of private notes or credentials.

## 11. Provider evaluation framework

No vendor is selected by this document. Evaluate candidates with a repeatable scorecard:

| Dimension | Evidence required |
|---|---|
| API compatibility | Official API documentation and adapter tests |
| Tool calling | Schema adherence and multi-step tool evaluations |
| Structured output | Validity rate under production-like prompts |
| Multilingual quality | Persian and English task evaluation |
| Reasoning quality | Yadavar-specific planning and recovery benchmark |
| Privacy and retention | Official terms, DPA and verified settings |
| Regional availability | Official supported-country and endpoint documentation |
| Reliability | Measured latency, error and rate-limit behavior |
| Cost | Official pricing and measured workload cost |
| Portability | Exportability, model versioning and lock-in risk |
| Operational fit | Key management, billing, support and incident response |

Provider selection must consider the actual target markets and the user's ability to create accounts, pay, obtain API access and maintain service. These conditions require current verification; do not infer availability from a provider's global marketing page.

### Evaluation gate

A provider may enter the production allowlist only after:
1. legal, privacy and regional review;
2. credential and endpoint security review;
3. adapter contract tests;
4. tool-calling and structured-output evaluation;
5. Persian/English quality evaluation;
6. latency, rate-limit and failure testing;
7. cost benchmark using representative workflows;
8. operational owner and incident procedure are assigned.

## 12. Acceptance scenarios

1. Subscription request is charged to the Yadavar plan ledger.
2. BYOK request uses only the user's selected credential.
3. BYOK credential is never returned to the frontend or written to logs.
4. A provider failure does not silently change funding source.
5. A pinned provider outage produces a transparent failure.
6. An eligible fallback preserves data policy, funding source and budget.
7. A privacy-denied context item is excluded before prompt assembly.
8. Quota reservation is atomic under concurrent requests.
9. Provider-reported usage reconciles the reservation.
10. Missing provider usage is marked estimated, not final.
11. Retries stop at the configured budget.
12. Tool retries do not duplicate task or calendar mutations.
13. An expired/revoked key is rejected without repeated retries.
14. An unapproved custom endpoint is rejected.
15. Cost reporting separates inference from Yadavar infrastructure.
16. A workflow exceeding budget is stopped before unauthorized spend.
17. User-visible usage reporting explains the funding source and estimation status.
18. Provider/model version changes trigger compatibility evaluation.

## 13. Delivery plan

| Phase | Deliverable | Gate |
|---|---|---|
| PS0 | Provider-neutral contracts and threat model | Architecture review |
| PS1 | Model Capability Registry and adapter interface | Contract tests |
| PS2 | One approved provider adapter in test environment | Security + quality evaluation |
| PS3 | Usage Metering and cost ledger | Reconciliation tests |
| PS4 | Subscription quota and budget enforcement | Concurrency and abuse tests |
| PS5 | BYOK credential vault and provider gateway | Security review |
| PS6 | Routing, bounded fallback and operational dashboards | Reliability gate |
| PS7 | Pricing and plan limits | Pilot usage data |

PS2 must not begin until PS0/PS1 contracts and security requirements are approved. Production provider credentials and paid usage require a separate explicit operational approval.

## 14. Decisions intentionally left open

The following must not be guessed or prematurely fixed:
- official provider allowlist and supported regions;
- initial production model and fallback model;
- supported API compatibility profiles;
- exact quota units and plan limits;
- subscription price and included usage;
- BYOK infrastructure fee or entitlement boundaries;
- budget warning and hard-stop thresholds;
- data retention by provider and workflow;
- key-management service and rotation schedule;
- provider-specific pricing snapshot and review cadence;
- pilot cohort and representative usage distribution.

## 15. Architecture decisions recorded by this document

- Provider adapters are replaceable; orchestration is provider-neutral.
- Model selection is capability-first and policy-constrained.
- Subscription and BYOK share product capabilities and safety policy.
- Each inference request has one immutable funding source.
- No silent provider or funding-source substitution is allowed.
- Inference cost and Yadavar infrastructure cost are measured separately.
- Quota, monetary budget, rate, concurrency, context and retry limits are independent controls.
- No provider, price, quota number or production SLA is approved here.

---

**Document status:** Proposed for review.  
**Next recommended work:** define the provider-neutral adapter contract and model capability registry as implementation-ready technical specifications, then evaluate candidate providers against current official terms and measured Yadavar workloads.
