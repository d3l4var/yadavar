# Opportunity Trust & Adaptive Delivery — Addendum

| Field | Value |
|---|---|
| Document ID | YAD-OPP-ADD-001 |
| Version | 1.1 |
| Date | 2026-12-23 |
| Status | Product decisions confirmed; implementation remains future work |
| Related | Contextual_Opportunity_Engine_Specification_v1.0.md (Draft PR #108) |

This addendum resolves the relevant open product choices in the v1.0 proposal. It does not assert that publisher verification, commercial plugins or adaptive delivery are already implemented.

## 1. Confirmed product decisions

| Topic | Decision |
|---|---|
| Business publisher identity | Mandatory verification before public/commercial publishing |
| Opportunity presentation | Adaptive |
| Extension strategy | Hybrid: official extensions plus controlled third-party extensions |

## 2. Mandatory business verification

A business account may be created before verification, but it must not publish publicly, sponsor campaigns or distribute commercial opportunities until its identity and organization are verified.

Minimum lifecycle:
1. account and organization registration;
2. identity/business evidence submission;
3. review and verification decision;
4. verified status with reviewer/source, timestamp and validity;
5. expiry, suspension, revocation and appeal;
6. re-check at publish, campaign activation and relevant high-risk actions.

Verification is not a decorative badge. It is an eligibility gate enforced server-side. A client-side badge or hidden UI control is not sufficient. Publisher identity must be auditable. Additional trust levels may be introduced later, but basic verification is mandatory for every public publisher.

## 3. Adaptive opportunity presentation

Adaptive means the system chooses eligible placement, timing, density and presentation format based on:
- explicit context type (shopping task, event, shared plan, goal or free-time window);
- user-selected preferences and categories;
- time relevance and expiry;
- location only with purpose-specific consent;
- user display settings, frequency limits and quiet hours;
- device and viewport capabilities.

Adaptive presentation must not infer sensitive traits or expose private task/note text. If no suitable opportunity exists, show nothing. User controls must include dismiss, category controls, opt-out and an explanation of why an item is shown.

Organic and Sponsored results remain separate. Relevance is computed before paid placement; campaign budget/bid never changes relevance score. Sponsored items require a clear label and must pass the same safety, trust, freshness and minimum relevance gates.

## 4. Hybrid extension policy

Official extensions are the initial distribution path. Third-party extensions are permitted only after the platform supports:
- verified publisher identity;
- signed/versioned package and manifest;
- explicit capability and data permissions;
- API allowlist and scoped tokens;
- isolated execution boundary and resource quotas;
- review, audit, disable/revoke and rollback.

Do not execute third-party code inside the core application process. Until isolation and review controls exist, third-party extensions remain unavailable for installation, even though the long-term strategy is Hybrid.

## 5. Privacy and data boundary

The opportunity engine receives a minimal Context envelope, not raw private records. Business publishers never receive a user's full calendar, notes, tasks, financial data, internal IDs or group members' private preferences. Shared Plan context includes only fields explicitly shared for that plan.

Consent must be purpose-specific, revocable and checked at dispatch time. Revocation prevents new context delivery and triggers the documented retention/deletion policy for previously received context.

## 6. Acceptance criteria

- [ ] Unverified publisher cannot publish a public opportunity or activate a campaign.
- [ ] Expired or revoked verification blocks further publication and delivery.
- [ ] Adaptive placement changes presentation, not user commitments or task priority.
- [ ] No eligible result means no sponsored fallback.
- [ ] Paid budget does not affect relevance score.
- [ ] Context payload excludes raw task/note/calendar text.
- [ ] Consent revocation prevents subsequent context dispatch.
- [ ] Third-party code cannot execute in the core process.
- [ ] Every opportunity has publisher provenance, freshness and expiry metadata.

## 7. Implementation boundary

The v1.0 specification remains a proposal in Draft PR #108. This addendum records confirmed product decisions. API schemas, verification provider, review workflow, plugin sandbox and ranking weights require separate technical design and tests before implementation.
