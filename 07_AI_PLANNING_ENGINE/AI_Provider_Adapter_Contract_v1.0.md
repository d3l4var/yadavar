# Yadavar — Provider Adapter Contract v1.0

**Status:** Proposed technical contract for review  
**Phase:** PS0 / PS1  
**Scope:** Server-side inference adapter boundary; synchronous generation, streaming, usage, errors, cancellation and conformance  
**Implementation status:** Specification only. No adapter or provider integration is implemented by this document.

## 1. Purpose and non-goals

This contract defines the only boundary through which Yadavar's AI Orchestrator may execute model inference. It prevents provider-specific request/response shapes from leaking into product workflows.

The contract does not:
- grant access to product data or tools;
- authorize a user, consent, entitlement, funding source or budget;
- define a provider allowlist or select a production model;
- store provider credentials or implement a credential vault;
- execute product actions or tool calls;
- promise that every provider supports streaming, structured output or tool calling.

The backend remains authoritative for identity, privacy, consent, autonomy, entitlements, budget and audit.

## 2. Trust boundaries and call path

Expected call path:

`Product Workflow → AI Orchestrator → Policy/Entitlement Authorization → Model Capability Resolver → Provider Gateway → Adapter → External Provider`

The Orchestrator supplies a server-authorized execution envelope. The Gateway resolves the approved adapter and credential reference. The adapter receives only the credential material required for the outbound request and must not receive database handles, domain-service clients, user session tokens or general application permissions.

Provider output is untrusted input. It must be validated before it is returned to the workflow or considered for tool execution.

## 3. Core invariants

1. **One request, one funding source.** `YADAVAR_SUBSCRIPTION` or `USER_BYOK` is fixed before execution and immutable for the request and all its retries.
2. **No policy authority in the adapter.** An adapter cannot grant consent, widen data scope, change entitlements, authorize tools or bypass budget checks.
3. **No direct domain actions.** Tool calls are returned as untrusted proposals. Only Tool Registry + backend authorization may execute them.
4. **No credential persistence by adapters.** Credentials are injected at the outbound boundary and must not be copied to logs, traces, exceptions or response objects.
5. **No hidden fallback.** A fallback is a new, explicitly authorized route decision that preserves funding source, data policy, user pinning and budget.
6. **Bounded execution.** Every request has server-enforced timeout, output limit, retry budget and cancellation behavior.
7. **Observable without content leakage.** Emit correlation and operational metadata; do not emit raw prompts, private note bodies or credentials into telemetry.
8. **Capability claims are evidence-backed.** Unsupported or unverified features must be rejected before the provider call.

## 4. Normalized TypeScript contract

The following is normative interface guidance. Implementations may use internal classes, but externally observable behavior must conform.

```ts
type FundingSource = "YADAVAR_SUBSCRIPTION" | "USER_BYOK";

type InferenceMode = "generate" | "stream";

type DataClass = "PUBLIC" | "STANDARD" | "PRIVATE";

interface AuthorizedInferenceEnvelope {
  requestId: string;                 // server-generated UUID
  idempotencyKey: string;            // stable across retries of this logical request
  workflowId: string;
  taskClass: string;
  userId: string;
  workspaceId?: string;
  conversationId?: string;
  fundingSource: FundingSource;
  authorizationId: string;           // short-lived backend authorization reference
  consentPolicyVersion: string;
  dataClass: Exclude<DataClass, "PRIVATE">;
  allowedDataPurposes: string[];
  requestedCapabilityProfileId: string;
  resolvedModelRevisionId: string;   // immutable registry revision
  deadlineAt: string;                // RFC 3339 UTC timestamp
  maxOutputTokens: number;
  maxAttempts: number;
  traceId: string;
}

interface NormalizedMessage {
  role: "system" | "developer" | "user" | "assistant";
  content: NormalizedContentPart[];
}

type NormalizedContentPart =
  | { type: "text"; text: string }
  | { type: "image_ref"; assetRef: string; mimeType: string }
  | { type: "audio_ref"; assetRef: string; mimeType: string };

interface GenerationRequest {
  envelope: AuthorizedInferenceEnvelope;
  messages: NormalizedMessage[];
  responseFormat:
    | { type: "text" }
    | { type: "json_schema"; schemaId: string; schemaVersion: string; strict: true };
  toolDefinitions?: NormalizedToolDefinition[];
  sampling?: {
    temperature?: number;
    topP?: number;
    seed?: number;
  };
  providerOptions?: Record<string, string | number | boolean>;
}

interface NormalizedToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  strict: true;
}

interface NormalizedToolProposal {
  proposalId: string;
  name: string;
  arguments: unknown;
  providerCallId?: string;
}

interface NormalizedUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  imageUnits?: number;
  audioInputUnits?: number;
  audioOutputUnits?: number;
  otherBillableUnits?: Array<{ unit: string; quantity: number }>;
  source: "PROVIDER_REPORTED" | "ADAPTER_ESTIMATED" | "UNAVAILABLE";
  rawProviderUsageAvailable: boolean;
}

interface GenerationResult {
  requestId: string;
  providerId: string;
  modelId: string;
  modelRevisionId: string;
  adapterVersion: string;
  outputText?: string;
  structuredOutput?: unknown;
  toolProposals: NormalizedToolProposal[];
  finishReason: "completed" | "length" | "tool_calls" | "content_filtered" | "unknown";
  usage: NormalizedUsage;
  providerRequestId?: string;
  startedAt: string;
  completedAt: string;
}

interface StreamEvent {
  requestId: string;
  sequence: number;
  emittedAt: string;
  type:
    | "message_start"
    | "text_delta"
    | "structured_delta"
    | "tool_proposal_delta"
    | "usage_update"
    | "message_end";
  textDelta?: string;
  structuredDelta?: unknown;
  toolProposalDelta?: unknown;
  usage?: NormalizedUsage;
  finishReason?: GenerationResult["finishReason"];
}

interface ProviderAdapter {
  readonly adapterId: string;
  readonly adapterVersion: string;

  generate(
    request: GenerationRequest,
    context: AdapterExecutionContext
  ): Promise<GenerationResult>;

  stream?(
    request: GenerationRequest,
    context: AdapterExecutionContext
  ): AsyncIterable<StreamEvent>;

  estimateUsage?(
    request: GenerationRequest,
    context: AdapterExecutionContext
  ): Promise<UsageEstimate>;

  healthCheck(
    context: AdapterHealthContext
  ): Promise<AdapterHealthResult>;

  normalizeError(
    error: unknown,
    context: AdapterErrorContext
  ): NormalizedProviderError;
}
```

`AdapterExecutionContext` is server-created and contains a deadline, cancellation signal, approved endpoint, credential handle, trace metadata and outbound policy. It must not expose general application services. The concrete credential value should be resolved only by the Gateway and passed through a narrowly scoped secret accessor.

## 5. Request validation

Before adapter invocation, the Gateway MUST validate:

- authorization reference is active and bound to the authenticated user/workspace;
- request funding source matches the immutable authorization;
- resolved model revision is active and eligible for the requested workflow;
- request data class and purposes are allowed by consent and provider policy;
- all referenced assets are authorized, tenant-bound and retrievable;
- message roles and content parts are supported by the selected model revision;
- output limits, deadline, sampling parameters and tool schemas are within policy;
- provider options contain only keys explicitly allow-listed for that adapter;
- no PRIVATE content is present;
- tool definitions are from the server Tool Registry, not arbitrary client-supplied functions.

Reject invalid requests before network I/O. Do not silently drop unsupported content or reinterpret unsupported parameters.

## 6. Response normalization and validation

The adapter must normalize provider responses into the contract above. The Gateway/Orchestrator must then:

1. validate response size and declared output format;
2. validate JSON against the exact schema version when structured output was requested;
3. treat tool proposals as untrusted data and validate names/arguments against the registered tool schema;
4. reject unknown tools, malformed arguments and provider attempts to supply execution credentials;
5. record provider-reported usage when available, preserving its provenance;
6. mark missing or estimated usage explicitly;
7. never treat a tool proposal as an executed action;
8. apply content/safety policy before presenting output to the user.

A partial or malformed stream must end with an explicit normalized error or incomplete terminal state; it must not be presented as a successful completed response.

## 7. Streaming semantics

Streaming is optional per adapter and model revision. The registry must declare whether streaming is supported and tested.

Normative behavior:
- events are ordered by monotonically increasing `sequence` within a request;
- exactly one terminal `message_end` event is emitted for a completed stream;
- provider disconnect, timeout, cancellation and malformed payloads map to normalized errors;
- text deltas are not assumed to be safe or complete until the stream is finalized;
- tool proposal deltas are buffered and validated before they can be surfaced as actionable proposals;
- usage may arrive at the end; absent usage remains `UNAVAILABLE`;
- client disconnect cancellation is propagated upstream when supported;
- reconnecting the client must not duplicate domain actions or restart billable inference implicitly.

The Gateway may translate provider-specific streaming events into the normalized event sequence. It must not fabricate completion or usage.

## 8. Error taxonomy

Adapters normalize errors into a stable internal taxonomy:

| Code | Retryable | Meaning |
|---|---:|---|
| `AUTHENTICATION_FAILED` | No | Credential invalid, revoked or unauthorized |
| `AUTHORIZATION_FAILED` | No | Provider rejected account/model access |
| `RATE_LIMITED` | Conditional | Provider rate limit; retry only within deadline and retry budget |
| `QUOTA_EXCEEDED` | No | Provider/account quota exhausted |
| `BUDGET_EXCEEDED` | No | Yadavar authorization budget exhausted |
| `MODEL_UNAVAILABLE` | Conditional | Model unavailable; fallback only through routing policy |
| `INVALID_REQUEST` | No | Request incompatible with provider/model |
| `UNSUPPORTED_CAPABILITY` | No | Required capability not supported by this revision |
| `CONTENT_FILTERED` | No | Provider refused or filtered content |
| `TIMEOUT` | Conditional | Deadline or provider timeout |
| `NETWORK_ERROR` | Conditional | Connection or transport failure |
| `UPSTREAM_5XX` | Conditional | Provider server failure |
| `MALFORMED_RESPONSE` | No | Response cannot be normalized safely |
| `STREAM_INTERRUPTED` | Conditional | Stream terminated before valid completion |
| `CANCELLED` | No | Request cancelled by caller or server |
| `UNKNOWN_PROVIDER_ERROR` | No by default | Unclassified failure; fail closed |

Normalized error shape:

```ts
interface NormalizedProviderError {
  code: string;
  category: "authentication" | "authorization" | "rate_limit" | "quota" |
    "budget" | "capability" | "request" | "content" | "timeout" |
    "network" | "upstream" | "protocol" | "cancelled" | "unknown";
  retryable: boolean;
  retryAfterMs?: number;
  providerCode?: string;       // sanitized, bounded
  providerRequestId?: string;
  safeMessageKey: string;      // localization key, not raw provider text
  occurredAt: string;
}
```

Never expose raw provider error bodies to the client. Never retry authentication, authorization, policy, budget or malformed-request failures without a relevant state change.

## 9. Timeout, retry, cancellation and idempotency

- The Gateway computes the effective deadline as the earliest of request deadline, workflow deadline and platform maximum.
- Each attempt consumes the same logical request idempotency key and immutable funding source.
- Retries are limited to classified transient errors and a server-owned retry budget.
- Use bounded exponential backoff with jitter; respect provider retry-after only when it fits the remaining deadline.
- Do not retry after a terminal stream event.
- Cancellation is best-effort upstream; record whether provider cancellation was confirmed, unsupported or unknown.
- Inference idempotency does not imply product-action idempotency. Domain mutations require their own idempotency key and authorization.
- Every attempt records attempt number, outcome, duration and usage/cost provenance.
- A retry must not duplicate tool execution because adapters never execute tools.

## 10. Credential and endpoint handling

- Adapter code must not read credentials from environment variables, user input, database rows or browser state directly.
- The Gateway resolves a credential reference after policy checks and supplies it only for the outbound call.
- Credentials are never included in normalized request/result/error types.
- Provider endpoints are server-managed allowlisted values; arbitrary custom URLs are out of scope for the initial release.
- Validate TLS, redirects, DNS resolution and outbound destination policy; block private, loopback, link-local and metadata-service destinations.
- Do not follow redirects to a destination outside the approved provider endpoint policy.
- Redact authorization headers, query secrets and provider error fragments before logging.

## 11. Usage and cost provenance

Usage is a measurement, not an authorization decision. The adapter reports raw normalized usage; the Metering service calculates cost using a versioned pricing record.

Rules:
- distinguish provider-reported, adapter-estimated and unavailable usage;
- preserve unit type and source;
- never convert unknown units into tokens;
- do not infer provider cost from token count unless a verified pricing revision applies;
- retain provider-reported usage separately from Yadavar's estimate;
- reconcile reservations in the Metering service, not in the adapter;
- do not store prompt text or private content in usage records.

## 12. Adapter conformance test suite

Every adapter version must pass a shared contract suite before registration as `VERIFIED`.

| Test group | Required cases |
|---|---|
| Request mapping | Roles, text, schema, tools and supported modalities map correctly |
| Response mapping | Text, structured output, finish reason, tool proposals and usage normalize correctly |
| Error mapping | Auth, quota, rate limit, timeout, 4xx, 5xx and malformed payload |
| Security | Secret redaction, endpoint allowlist, redirect rejection, no credential leakage |
| Limits | Deadline, output cap, request size, concurrency and cancellation |
| Streaming | Ordering, terminal event, disconnect, partial response and usage-at-end |
| Idempotency | Stable logical request identity across retries |
| Capability truth | Unsupported features rejected before outbound request |
| Observability | Correlation metadata present; prompt and credential content absent |
| Compatibility | Pinned adapter version and provider API revision are reproducible |

Tests must use mocks or provider sandbox credentials. No production credential or paid inference is required for pure contract tests.

## 13. Versioning and compatibility

- Adapter interface version and adapter implementation version are distinct.
- Breaking contract changes require a new major contract version and migration plan.
- Model revision pins provider model identifier, API compatibility profile, adapter version range and capability evaluation revision.
- Provider API changes must not silently alter an existing verified model revision.
- A revision is suspended when critical compatibility, security or data-policy evidence becomes invalid.
- Rollback must restore a previously verified adapter/model revision without changing historical usage records.

## 14. Acceptance gate for PS0/PS1

PS0/PS1 is complete only when:
- the normalized types and invariants are reviewed and approved;
- the error taxonomy and retry matrix are approved;
- streaming and cancellation semantics are documented;
- credential and endpoint trust boundaries are explicit;
- registry fields and verification lifecycle are defined;
- shared conformance tests are specified and can be implemented without a real provider;
- no code path allows adapters to bypass Privacy, Entitlement, Autonomy, Audit or Tool Registry.

**Next phase:** implement the shared interfaces, registry persistence/read model and provider-free contract test harness. A real provider adapter remains PS2 and requires separate security, quality and operational approval.
