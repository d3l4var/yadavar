# Yadavar Client Platform Architecture

| Field | Value |
|---|---|
| Document ID | YAD-ARCH-CLIENT-001 |
| Version | 1.0 |
| Date | 2026-12-23 |
| Status | Product target approved; implementation architecture proposed for technical validation |

## 1. Product decision

At commercial maturity, Yadavar must ship two first-party clients backed by one domain model and API contract:

1. **Android Native App:** a polished native Android experience with useful, interactive home-screen widgets, notifications, quick capture and platform integrations.
2. **Responsive Web App:** a complete browser experience that adapts to phone, tablet, laptop and large desktop displays.

A WebView wrapper is not an acceptable substitute for the native Android product. The Web client is not a reduced landing page; it must support the core calendar, goals, tasks, notes and planning workflows.

## 2. Shared domain, separate presentation

Both clients consume the same authenticated domain APIs and share:
- identity and account/session policy;
- calendar, goal, task, note and label semantics;
- permission and privacy rules;
- planning and recommendation contracts;
- synchronization identifiers and conflict semantics.

Presentation and platform capabilities remain client-specific. Business logic must not be duplicated in widgets or browser components.

## 3. Android target architecture

Preferred target for the native client:
- Kotlin;
- Jetpack Compose for UI;
- Jetpack Glance for Android home-screen widgets;
- Room for local persistence/cache;
- WorkManager for durable background synchronization;
- Android notification and deep-link APIs.

This is the recommended target architecture, not a claim that the current repository already implements it. React Native/Expo is the previously recorded mobile technology selection, not an existing client in this repository. The implemented client in this repository is the responsive web SPA; no React Native application code is present. The Kotlin/Compose target therefore requires a technical decision ADR comparing implementation choices and a vertical-slice proof. Do not describe this work as migration from an existing React Native client or imply that such a client is currently shipped.

### Widget principles
Widgets must be useful at a glance and support safe direct actions:
- Today overview and next commitment;
- compact month/week agenda;
- quick task capture;
- mark task complete;
- view available planning blocks;
- deep-link to the relevant calendar/task detail.

Widget data is a privacy-controlled projection, not a second source of truth. Sensitive content must respect device lock-screen privacy settings. Widget refresh must be opportunistic and must not require continuous network access.

## 4. Responsive Web target

The web app must support:
- mobile-first layouts without horizontal overflow;
- tablet layouts with adaptive navigation and calendar density;
- desktop multi-column workspace;
- keyboard navigation and accessible focus states;
- responsive calendar month/quarter/year and day/week/month planning;
- graceful handling of narrow viewports and reduced motion.

Responsive behavior must be tested at representative viewport widths, not only visually inspected on a desktop browser.

## 5. Offline and synchronization

Core user workflows should remain usable with cached/local data:
- read calendar, tasks, goals and notes already synchronized;
- create/update local drafts and permitted offline operations;
- enqueue mutations in a durable outbox;
- sync when connectivity returns;
- resolve conflicts using entity version/updated_at and explicit conflict policy;
- never silently overwrite a newer server change.

Use idempotency keys for retryable mutations. The server remains authoritative for cross-device conflict resolution and permission checks. Local state must not bypass server authorization after reconnect.

The exact offline write matrix must be specified per entity and operation before implementation. Do not promise full offline parity for operations that require live server coordination.

## 6. Accessibility, performance and quality gates

- Responsive layout at phone, tablet and desktop breakpoints.
- Widget refresh and background sync have bounded work and battery cost.
- App launch and calendar scrolling have measurable performance budgets.
- Screen-reader labels, dynamic font scaling, contrast and keyboard support.
- E2E coverage for Android widgets/actions, web responsive flows and cross-client synchronization.
- If a mobile client is later deployed and subsequently replaced, require a data migration and rollback plan before that replacement.

## 7. Delivery sequence

1. Audit the current responsive web client, backend API coverage and the recorded React Native/Expo technology decision; confirm that no mobile client exists in this repository.
2. Define shared client API contract and offline operation matrix.
3. Build Android native proof: sign-in, today view, task quick capture, one Glance widget and sync.
4. Build/validate responsive web shell and calendar flows.
5. Add cross-client conflict and offline E2E tests.
6. Only then decide whether to implement the selected mobile stack or adopt the Kotlin/Compose target; there is no in-repository React Native client to migrate or deprecate.

## 8. Non-goals

- Rewriting the backend solely to support a new UI framework.
- Treating widgets as a second data store.
- Requiring continuous connectivity for basic personal planning.
- Claiming native widgets or full offline writes before implementation and device tests.
