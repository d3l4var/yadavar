# AX-4 — Conversation Context Specification

| فیلد | مقدار |
|---|---|
| فاز | AX-4 (ADR-A01) |
| تاریخ | ۱۵ دسامبر ۲۰۲۶ |
| وضعیت | پیاده‌سازی شده، منتظر بازبینی |
| وابسته | PR #33 (AX-3) |
| Issue | #29 |

## هدف

1. **conversation_id** — session با retention ۳۰ دقیقه
2. **last_entity** — از client به server (با consent)
3. **consent `agent.converse`** — تفکیک‌شده از `ai.enabled`
4. **Max 5 plans per conversation**
5. **Retention sweeper** — PENDING→EXPIRED, COMPLETED→DELETE بعد از ۷ روز

## فایل‌های این فاز

| فایل | نقش | تست‌ها |
|---|---|---|
| `conversation-context.ts` | منطق خالص: consent، retention، last_entity | — |
| `conversation-context.spec.ts` | تست‌های context | ۳۴ تست |
| `plan-retention.service.ts` | retention sweeper + conversation count | — |
| `agent-converse-consent.service.ts` | consent management | — |
| `agent-plans.controller.ts` | به‌روز: consent gate + conversation_id + last_entity | — |
| `plans.module.ts` | به‌روز: retention + consent services | — |

**مجموع تست‌های AX-4: ۳۴ تست واحد**

## تصمیمات طراحی

### چرا consent جداگانه؟

| consent | معنی | ریسک |
|---|---|---|
| `ai.enabled` | «یادداشت‌های من را برای تحلیل به LLM بفرست» | متن یادداشت به provider می‌رود |
| `agent.converse` | «اجازه دهید عامل چندمرحله‌ای روی داده‌ام برنامه‌ریزی کند» | سؤال کاربر + tool shapes به provider می‌رود |

این دو عمل متفاوت با پروفایل ریسک متفاوت‌اند. کاربر باید به هرکدام مستقل consent بدهد.

### conversation_id

- UUID تولید شده توسط client (با `uuid()` helper)
- اگر client نفرستد، server تولید می‌کند
- retention ۳۰ دقیقه برای PENDING، ۷ روز برای COMPLETED
- max ۵ plan per conversation_id

### last_entity

- entity قبلی (task/note/event) برای resolving ضمیر («این رو تبدیل کن»)
- client در request body می‌فرستد (در `context.last_entity`)
- server فقط hint ذخیره می‌کند — **هیچ متن مکالمه‌ای ذخیره نمی‌شود**
- با conversation_id می‌میرد

### Retention sweeper

| وضعیت plan | عمل | زمان |
|---|---|---|
| PENDING + expired | → EXPIRED | بعد از ۳۰ دقیقه |
| COMPLETED + old | → hard DELETE | بعد از ۷ روز |
| FAILED + old | → hard DELETE | بعد از ۷ روز |
| UNDONE | → hard DELETE | بلافاصله |
| REJECTED | → KEEP | تا ۷ روز (سپس DELETE) |

**Lazy sweep**: قبل از هر `create()`، PENDING‌های expired به EXPIRED تبدیل می‌شوند.
**Cron sweep** (اختیاری): `deleteOld()` برای hard-delete کردن plan‌های قدیمی.

## جریان اجرا

### create (با consent gate)

```
POST /agent/plans
  ↓
  1. AX-4: check agent.converse consent → 403 if not consented
  2. AX-4: lazy retention sweep (expire stale PENDING)
  3. AX-4: generate conversation_id if absent
  4. AX-4: validate last_entity if provided
  5. AX-4: check max 5 plans per conversation → 409 if full
  6. AX-1: build prompt + LLM call + validate + store
  7. return plan with conversation_id
```

### consent management

```
GET  /agent/converse-consent → { enabled: boolean }
POST /agent/converse-consent { enabled: true } → { enabled: boolean }
```

## گیت‌های ورود

| گیت | شرط | وضعیت |
|---|---|---|
| Consent gate | 403 اگر agent.converse consent off | ✓ (تست) |
| Consent مستقل | جدا از ai.enabled | ✓ (تست) |
| conversation_id | تولید می‌شود اگر client نفرستد | ✓ (تست) |
| Max 5 plans | 409 اگر conversation full | ✓ (تست) |
| last_entity validation | 400 اگر invalid | ✓ (تست) |
| Retention PENDING→EXPIRED | بعد از ۳۰ دقیقه | ✓ (تست) |
| Retention COMPLETED→DELETE | بعد از ۷ روز | ✓ (تست) |
| Retention UNDONE→DELETE | بلافاصله | ✓ (تست) |
| Tests | ۳۴ تست واحد | ✓ |

## گام‌های بعدی (AX-5)

- **ReAct loop** برای intent‌های پیچیده (اختیاری)
- max ۵ iterations
- fallback به template
- timeout ۲۰ ثانیه per iteration
