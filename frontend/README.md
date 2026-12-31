# Yadavar Frontend (MVP)

React 18 + TypeScript + Vite, RTL Persian UI, wired to the Yadavar NestJS API.

## Run

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
```

The dev server proxies `/api` and `/health` to `VITE_PROXY_TARGET` (default `http://127.0.0.1:3000`), but the app itself calls the API through `VITE_API_BASE_URL`.

## API base URL

`VITE_API_BASE_URL` sets the origin of the API. **Default: empty — same origin.**
The client appends `/api/v1`, so the app works behind nginx in production and
through the Vite dev proxy in development.

```bash
# same-origin (default) — dev proxy or nginx handles /api
npm run dev
npm run build

# only when the API lives on another origin (the local operator address
# lives in 11_RUNBOOK/Local_Environment_Notes_v1.0.md)
VITE_API_BASE_URL=<api-origin> npm run build
```

## Build & typecheck

```bash
npm run build        # tsc --noEmit && vite build
npm run typecheck
```

## Demo login

The seeded demo account exists only in the operator's local environment —
credentials live in `11_RUNBOOK/Local_Environment_Notes_v1.0.md` (never in
public docs; override `SEED_EMAIL`/`SEED_PASSWORD` before seeding anything
semi-public).

## Screens

- `/login` — email/password, tokens persisted in `localStorage`, automatic refresh on 401.
- `/` — Today: daily note, today's calendar blocks, next actions, quick wins, context snapshot.
- `/calendar` — week and day views, create/edit/delete blocks, move by editing times.
- `/tasks` — filters (status/context/energy), title-only quick add, detail drawer with steps, subtasks, start/complete/breakdown/schedule, next actions and quick wins.
- `/notes` — list, search, folders, daily note, editor, convert-to-task, convert-and-schedule, attachments.
- `/events` — list, create, confirm/cancel, add-to-calendar, suggested events (accept/reject/save-for-later).
- `/labels` — grouped by family, create, assign/unassign entities.
- `/planning` — context snapshot, generate change set, review changes, approve/reject/undo.
- `/settings` — profile and planning profiles.

Global Quick Capture: `Ctrl/Cmd + K` from any screen. `Ctrl/Cmd + N` opens a new task.

## Design

Tokens come from `03_UX_UX_RESEARCH/UX_Principles_Design_System_v1.0.md` (primary `#4A90E2`, canvas `#FAFAFA`, Vazirmatn, 8/12px radii, WCAG AA focus states). Styling uses Tailwind utilities configured with those tokens; no component framework.
