# AX-1 — Plan Primitive Specification

| فیلد | مقدار |
|---|---|
| فاز | AX-1 (ADR-A01) |
| تاریخ | ۱۵ دسامبر ۲۰۲۶ |
| وضعیت | پیاده‌سازی شده، منتظر بازبینی |
| وابسته | PR #25 (ADR-A01) |
| Issue | #26 |

## هدف

`POST /agent/plans` یک plan تولید می‌کند، اجرا نمی‌کند. این فاز پایهٔ AX-2 تا AX-5 است.

## فایل‌های این فاز

| فایل | نقش | تست‌ها |
|---|---|---|
| `backend/prisma/migrations/0018_agent_plans/migration.sql` | جدول `agent_plans` + `plan_id` روی `agent_tool_calls` | migration drill |
| `backend/src/agent/plans/plan-contract.ts` | Zod schemas + types (pure) | — |
| `backend/src/agent/plans/plan-contract.spec.ts` | تست‌های validation | ۳۰ تست |
| `backend/src/agent/plans/plan-builder.ts` | ساخت prompt با tool shapes (pure) | — |
| `backend/src/agent/plans/plan-builder.spec.ts` | تست‌های builder + privacy boundary | ۲۵ تست |
| `backend/src/agent/plans/agent-plans.service.ts` | CRUD با raw SQL + owner scoping | — |
| `backend/src/agent/plans/agent-plans.controller.ts` | POST/GET endpoints | — |
| `backend/src/agent/plans/plans.module.ts` | NestJS module | — |
| `backend/src/agent/plans/agent-plans.spec.ts` | integration tests (fake Prisma + fake Llm) | ۱۴ تست |
| `backend/src/agent/agent.module.ts` | import PlansModule | — |
| `scripts/ax-1-restore-schema.sh` | ترمیم schema.prisma + AX-1 additions | — |

**مجموع تست‌ها: ۶۹ (۳۰ contract + ۲۵ builder + ۱۴ service)**

## جریان اجرا

```
POST /agent/plans
  ↓
  AgentPlansController.create()
  ↓
  AgentPlansService.create()
    1. consent gate (LlmGateService.allowed)
       → off → template fallback (intent=TEMPLATE_FALLBACK)
    2. build prompt (buildPlanPrompt)
       → only tool names + shapes, never user data
    3. LLM call (LlmGateService.generateResponse)
       → timeout/error → template fallback
    4. validate response (LlmPlanResponseSchema)
       → invalid JSON or Zod fail → template fallback
    5. store plan (INSERT INTO agent_plans, status=PENDING)
    6. return plan + answer + expires_at
```

## مرز privacy

به provider می‌رود:
- `message` کاربر (با consent)
- tool names با parameter shapes (نه values)

به provider نمی‌رود:
- عنوان هیچ task یا note
- محتوای هیچ یادداشت
- user id یا email
- نتایج read tool

تست privacy: `plan-builder.spec.ts` → "does NOT include any user data" — این تست اگر کسی user data به prompt اضافه کند، fail می‌شود.

## Owner scoping

هر query در `AgentPlansService` carries `user_id = $1`:
- `list(userId, ...)` → WHERE user_id = userId
- `getById(userId, planId)` → WHERE id = planId AND user_id = userId

تست: `agent-plans.spec.ts` → "getById returns null for a plan owned by another user"

## مسیر fallback

| شرایط | نتیجه |
|---|---|
| provider off یا no consent | template fallback |
| LLM call throws | template fallback |
| LLM returns invalid JSON | template fallback |
| LLM returns JSON but Zod fails | template fallback |
| LLM returns >5 steps | template fallback |
| LLM returns valid plan | plan stored in PENDING |

## اجرای محلی

```bash
# ۱. ترمیم schema.prisma (اگر truncate شده)
bash scripts/ax-1-restore-schema.sh

# ۲. Migration
cd backend
npx prisma migrate dev --name ax1_agent_plans

# ۳. تست‌ها
npm test -- --testPathPattern=plans
# یا کل تست‌ها
npm test
```

## گیت‌های ورود

| گیت | شرط | وضعیت |
|---|---|---|
| تست‌های واحد | ۶۹ تست سبز | ✓ |
| Privacy boundary | هیچ user data به provider نمی‌رود | ✓ (تست) |
| Owner scoping | کاربر A به plan کاربر B دسترسی ندارد | ✓ (تست) |
| Fallback | با provider off، template پاسخ می‌دهد | ✓ (تست) |
| Max 5 steps | plan با >5 step reject | ✓ (Zod + SQL CHECK) |
| TTL | ۳۰ دقیقه برای PENDING | ✓ (PLAN_TTL_MINUTES) |
| Schema | `scripts/ax-1-restore-schema.sh` برای ترمیم | ✓ |

## گام‌های بعدی (AX-2)

- `POST /agent/plans/:id/approve` — شروع execution
- `plan-executor.service.ts` — اجرای مرحله به مرحله
- `plan_id` در `agent_tool_calls` populated می‌شود
