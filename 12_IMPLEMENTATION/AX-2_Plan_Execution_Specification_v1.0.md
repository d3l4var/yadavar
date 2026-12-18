# AX-2 — Plan Execution Specification

| فیلد | مقدار |
|---|---|
| فاز | AX-2 (ADR-A01) |
| تاریخ | ۱۵ دسامبر ۲۰۲۶ |
| وضعیت | پیاده‌سازی شده، منتظر بازبینی |
| وابسته | PR #31 (AX-1) |
| Issue | #27 |

## هدف

`POST /agent/plans/:id/approve` و `POST /agent/plans/:id/reject` — اجرای plan تأییدشده. read steps فوری، write steps به proposal موجود می‌روند.

## فایل‌های این فاز

| فایل | نقش | تست‌ها |
|---|---|---|
| `backend/src/agent/plans/plan-executor.ts` | منطق خالص: selectSteps، classifyExecution، executionAnswer | — |
| `backend/src/agent/plans/plan-executor.spec.ts` | تست‌های executor | ۲۸ تست |
| `backend/src/agent/plans/plan-execution.service.ts` | approve، reject، execute با atomic claim | — |
| `backend/src/agent/plans/plan-execution.service.spec.ts` | تست‌های service (fake Prisma + fake Router) | ۱۶ تست |
| `backend/src/agent/plans/agent-plans.controller.ts` | به‌روز: approve + reject endpoints | — |
| `backend/src/agent/plans/plans.module.ts` | به‌روز: PlanExecutionService | — |

**مجموع تست‌های AX-2: ۴۴ (۲۸ executor + ۱۶ service)**

## جریان اجرا

### approve

```
POST /agent/plans/:id/approve  { step_indices?: [0, 2] }
  ↓
  PlanExecutionService.approve()
    1. load plan (owner-scoped) → 404 if not found
    2. validate step_indices → 400 if invalid
    3. atomic claim: UPDATE WHERE status='PENDING' AND expires_at > now
       → 0 rows = already decided / expired / other user
    4. select steps (plan-executor.selectSteps)
    5. for each step:
       - read  → ToolRouterService.invoke (immediate)
       - write → AgentProposalsService.propose (per-action approval)
    6. classify: COMPLETED / PARTIAL / FAILED
    7. update plan status
    8. return { plan_id, status, steps[], final_answer }
```

### reject

```
POST /agent/plans/:id/reject
  ↓
  PlanExecutionService.reject()
    1. atomic claim: UPDATE WHERE status='PENDING' AND expires_at > now
    2. return { id, status: 'REJECTED' }
```

## تصمیم‌های طراحی

### چرا read و write متفاوت؟

- **read steps** هیچ داده‌ای تغییر نمی‌دهند → فوری اجرا می‌شوند
- **write steps** داده‌ها را تغییر می‌دهند → باید proposal شوند (ADR-S04 Autonomy)

در AX-2، write steps به مسیر موجود `AgentProposalsService.propose` می‌روند. کاربر باید هر proposal را جداگانه approve کند. در AX-3، batched approval اضافه می‌شود (یک کلیک برای کل plan).

### چرا atomic claim؟

الگوی `UPDATE...WHERE status='PENDING'` (مثل AgentProposalsService):
- دو درخواست همزمان → دقیقاً یکی موفق
- plan expired → رد می‌شود
- plan مال کاربر دیگر → رد می‌شود

### چرا step‌های ناموفق اجرا را متوقف نمی‌کنند؟

اگر step 2 fail شود، step 3 و 4 هنوز اجرا می‌شوند. دلیل:
- کاربر ADHD باید بداند چه شد، نه چه نشد
- partial completion قابل audit است
- کاربر می‌تواند step‌های ناموفق را دستی retry کند

## Owner scoping

هر query در service carries `user_id`:
- `loadPlan(userId, planId)` → WHERE id = planId AND user_id = userId
- `approve` UPDATE → WHERE id = planId AND user_id = userId
- `reject` UPDATE → WHERE id = planId AND user_id = userId

تست: `plan-execution.service.spec.ts` → "throws 404 when plan belongs to another user"

## گیت‌های ورود

| گیت | شرط | وضعیت |
|---|---|---|
| read steps فوری | read steps از ToolRouterService اجرا می‌شوند | ✓ (تست) |
| write steps proposal | write steps به AgentProposalsService می‌روند | ✓ (تست) |
| Atomic claim | دو approve همزمان فقط یکی موفق | ✓ (تست) |
| Expiry | plan expired نمی‌تواند approve شود | ✓ (تست) |
| Owner scoping | کاربر A به plan کاربر B دسترسی ندارد | ✓ (تست) |
| Max 5 steps | enforce در SQL + Zod + executor | ✓ |
| Failed step ادامه | step ناموفق اجرا را متوقف نمی‌کند | ✓ (تست) |
| Step selection | step_indices کار می‌کند | ✓ (تست) |
| Tests | ۴۴ تست واحد | ✓ |

## گام‌های بعدی (AX-3)

- **Batched approval** — یک کلیک برای کل plan (به‌جای per-action)
- **undo_token** — برگرداندن کل plan
- **UI** — کارت plan با checkbox و countdown
