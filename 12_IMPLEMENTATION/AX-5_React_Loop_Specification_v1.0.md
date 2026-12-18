# AX-5 — ReAct Loop Specification

| فیلد | مقدار |
|---|---|
| فاز | AX-5 (ADR-A01) — اختیاری |
| تاریخ | ۱۵ دسامبر ۲۰۲۶ |
| وضعیت | پیاده‌سازی شده، منتظر بازبینی |
| وابسته | PR #34 (AX-4) |
| Issue | #30 |

## هدف

`POST /agent/react` — حلقهٔ ReAct برای intent‌های پیچیده (شرطی، چندشاخه‌ای). فقط read tools را صدا می‌زند و جوابی بر اساس نتایج می‌دهد.

## فایل‌های این فاز

| فایل | نقش | تست‌ها |
|---|---|---|
| `react-loop.ts` | منطق خالص: needsReactLoop، shouldContinue، classifyReactStatus | — |
| `react-loop.spec.ts` | تست‌های loop | ۳۰ تست |
| `react-executor.service.ts` | اجرای loop با LOCAL planner (rule-based) | — |
| `react-executor.service.spec.ts` | تست‌های executor | ۱۴ تست |
| `agent-plans.controller.ts` | به‌روز: POST /agent/react | — |
| `plans.module.ts` | به‌روز: ReactExecutorService | — |

**مجموع تست‌های AX-5: ۴۴ تست واحد**

## تصمیم کلیدی: ReAct محلی، نه external LLM

**مسیر AX-1 تا AX-4** (Plan-then-Execute): از external LLM برای تولید plan استفاده می‌کند، ولی فقط tool names + shapes (نه user data) به provider می‌رود.

**مسیر AX-5** (ReAct loop): از **LOCAL rule-based planner** استفاده می‌کند، نه external LLM. این یعنی:
- **هیچ داده‌ای به provider خارج نمی‌رود** — کل loop محلی است
- read tools داده‌های کاربر را می‌خوانند (این هدف loop است)
- planner تصمیم می‌گیرد کدام tool بعدی صدا زده شود
- latency پایین (بدون LLM call)
- cost صفر (بدون API call)

این یک تصمیم آگاهانه است: ReAct loop برای intent‌های شرطی طراحی شده که نیاز به خواندن داده‌های کاربر دارند. ارسال این داده‌ها به external LLM نقض privacy است. پس planner محلی تصمیم می‌گیرد و داده‌ها روی سرور می‌مانند.

## جریان اجرا

```
POST /agent/react  { message: "اگر وظیفه‌ای هست، بگو" }
  ↓
  1. AX-4 consent gate → 403 if not consented
  2. needsReactLoop(message) → true (conditional)
  3. get available read tools
  4. loop (max 5 iterations):
     a. planner picks next step (LOCAL rule-based)
     b. validate step (only read tools)
     c. invoke tool via ToolRouterService
     d. record result + duration
     e. shouldContinue? → next iteration or stop
  5. classify status: completed / max_iterations / failed
  6. extract final answer
  7. return { iterations, final_answer, status, tool_calls }
```

## Intent classification

| نوع پیام | مسیر | مثال |
|---|---|---|
| ساده (تک‌مرحله) | `/agent/ask` (موجود) | «وظیفه‌های امروز رو نشان بده» |
| چندمرحله‌ای (خطی) | `/agent/plans` (AX-1) | «وظیفه‌ها رو ببین و بعدش بلاک بساز» |
| شرطی (چندشاخه‌ای) | `/agent/react` (AX-5) | «اگر وظیفه‌ای هست، بگو» |

`needsReactLoop` پیام را با keyword matching بررسی می‌کند:
- «اگر»، «if»، «depends on»، «depending» → ReAct
- «بعدش»، «and then»، «for each» → Plan

## گیت‌های ورود

| گیت | شرط | وضعیت |
|---|---|---|
| Only read tools | ReAct فقط read tools صدا می‌زند | ✓ (تست) |
| Max 5 iterations | loop بعد از ۵ تکرار متوقف می‌شود | ✓ (تست) |
| Local planner | هیچ external LLM call | ✓ (طراحی) |
| Fail-closed | خطای tool → loop متوقف | ✓ (تست) |
| Consent gate | 403 اگر consent off | ✓ |
| Tests | ۴۴ تست واحد | ✓ |

## وضعیت کلی فاز AX — تکمیل‌شده

| فاز | PR | تست‌ها | وضعیت |
|---|---|---|---|
| AX-1 | #31 | ۶۹ | آماده بازبینی |
| AX-2 | #32 | ۴۴ | آماده بازبینی |
| AX-3 | #33 | ۵۳ | آماده بازبینی |
| AX-4 | #34 | ۳۴ | آماده بازبینی |
| AX-5 | این PR | ۴۴ | آماده بازبینی |
| **مجموع** | — | **۲۴۴** | — |

## نقطه اتمام فاز AX

فاز AX کامل شد. کل معماری **Plan-then-Execute + ReAct** (ADR-A01) پیاده‌سازی شد:
- **AX-1**: تولید plan (بدون اجرا)
- **AX-2**: اجرای مرحله به مرحله (read فوری، write proposal)
- **AX-3**: batched approval + undo
- **AX-4**: conversation context + consent + retention
- **AX-5**: ReAct loop محلی برای intent‌های شرطی

**۲۴۴ تست واحد** در ۵ PR.
