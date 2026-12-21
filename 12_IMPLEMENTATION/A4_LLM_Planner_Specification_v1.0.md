# A4 — LLM Planner Specification v1.0

> وضعیت: پیاده‌سازی شده در `backend/src/agent/llm/llm-planner.ts`
> پیش‌نیازها: A3.5 (provider بیرونی + دروازه رضایت)، A2/A3 (جریان proposal)
> مدل پین‌شده: `deepseek-v4-flash` روی `https://api.gapgpt.ir/v1`

## ۱. هدف

تا A3.5 مدل بیرونی فقط یک کار می‌کرد: وقتی برنامه‌ریز قاعده‌محور (`rule-based-v1`) جملهٔ کاربر را نمی‌فهمید، مدل «یکی از ابزارهای ثبت‌شده» را انتخاب می‌کرد. A4 خودِ **برنامه‌ریزی** را به مدل می‌سپارد: یک فراخوانی، یک `Plan` کامل — همان شکلی که قواعد می‌سازند — تا همهٔ چیز پایین‌دستی (router، جریان proposal، پاسخ‌های قالبی) بدون تغییر کار کند. برنامه‌ریز قاعده‌محور حذف نمی‌شود؛ **fallback** می‌شود.

## ۲. ترتیب تصمیم در یک turn

```
کاربر رضایت داده (users.preferences.ai.enabled) و provider تنظیم شده؟
├─ بله → یک فراخوانی LLM → Plan معتبر؟
│        ├─ بله → همان Plan اجرا می‌شود (planner: 'llm-v1')
│        ├─ خیر + دلیل provider_error → همان Plan قاعده‌محور می‌ماند؛
│        │   fallback انتخاب-ابزار (A3.5) هم اجرا نمی‌شود (provider یک‌بار شکست خورده؛
│        │   دومین فراخوانی فقط یک timeout دیگر روی همان درخواست است)
│        └─ خیر + دلیل not_allowed / invalid → مسیر A3.5 سر جایش است
└─ خیر → رفتار فعلی بدون هیچ تغییری
```

## ۳. قرارداد ارسال (حریم خصوصی)

به provider فقط این می‌رود:

| فیلد | محتوا |
|---|---|
| `now` | لحظهٔ سرور (ISO) — برای حل «امروز/فردا» |
| `locale` | `fa` یا `en` |
| `question` | جملهٔ کاربر (≤۵۰۰ کاراکتر، همین‌طور که آمده) |
| `context.last_entity` | فقط در صورت وجود hint نوبت قبل (A3.2) |
| `catalog` | نام ابزار، `kind`، توضیح یک‌خطی (≤۸۰ نویسه)، **نام فیلدهای ورودی + required** |

هیچ تسکی، بلوکی، یادداشتی، id یا نتیجهٔ ابزاری به provider نمی‌رود. به همین دلیل پاسخ‌های read همچنان با قالب‌های قطعی (`formatRead` / `planner.answer`) از روی دادهٔ واقعی ساخته می‌شوند؛ مدل متن پاسخ نمی‌نویسد چون داده را نمی‌بیند.

## ۴. قرارداد Plan و اعتبارسنجی (fail-closed)

خروجی مدل باید این شکل را بدهد:

```json
{
  "intent": "TODAY",
  "calls": [{ "tool": "calendar.entries", "input": {"start_date": "...", "end_date": "..."}, "reason": "بلوک‌های امروز" }],
  "proposal": { "tool": "tasks.create", "input": {"title": "..."} },
  "target": { "reference": "گزارش", "due_date": "..." },
  "refusal": "..."
}
```

قواعد اعتبارسنجی — هر تخلف کل Plan را رد می‌کند (نه اینکه بخشی بی‌صدا حذف شود؛ Plan نیمه‌معتبر همان‌جایی است که اشتباه مدل به غافلگیری کاربر تبدیل می‌شود):

1. `intent` باید دقیقاً از فهرست ۱۷ intent باشد.
2. هر عضو `calls` باید ابزاری **read** از catalog باشد؛ ابزار write در `calls` = رد کامل.
3. `input` باید object ساده باشد؛ فیلدهای تاریخ‌دار شناخته‌شده (`start_date/end_date/due_date/start_at/end_at`) باید ISO قابل پارس باشند.
4. `proposal` فقط برای چهار intent ساخت (PROPOSE_TASK/CREATE_EVENT/CREATE_NOTE/PLAN_WEEK) و فقط با ابزار write.
5. intent ساخت **بدون** proposal = رد — وگرنه ask service جملهٔ «پیشنهادش کردم» را می‌گفت بدون هیچ پیشنهادی؛ دروغی که این معماری اجازه نمی‌دهد.
6. intent تغییر/حذف **بدون** `target` (reference یا pronoun) = رد — resolver چیزی برای پیدا کردن ندارد.
7. تعداد calls به ۴ بریده می‌شود (همان `MAX_CALLS_PER_TURN`)؛ بیش از ۸ = رد (سوءاستفاده از prompt).
8. `refusal` غیرخالی → intent به UNSUPPORTED تبدیل می‌شود؛ رد مدل همان رد نهایی است.

هر تخلف → `{plan: null, reason: 'invalid'}` → مسیر قاعده‌محور. هیچ استثنایی به کاربر نمی‌رسد.

## ۵. خطوط ایمنی دست‌نخورده

- **دروازهٔ رضایت:** `LlmPlannerService` فقط از طریق `LlmGateService.allowed(userId)` فعال می‌شود (`users.preferences.ai.enabled === true` + کلید تنظیم‌شده). بدون رضایت حتی یک بایت هم جابه‌جا نمی‌شود.
- **PROPOSE_TASK:** مدل راهی به handler ندارد. نوشتن فقط با `proposal` (ردیف `agent_proposals` با انقضا) یا `intent + target` که ask service رکورد را resolve و پیشنهاد می‌سازد. تأیید با کاربر است؛ ابزار write داخل `calls` کل plan را می‌کشد.
- **مدل پین‌شده:** تغییر `LLM_MODEL` در محیط، خطای راه‌اندازی می‌دهد (A3.5، بدون تغییر).
- **بدون ذخیرهٔ مکالمه:** مکالمه ذخیره نمی‌شود؛ فقط hint نوبت قبل که با tab می‌میرد.

## ۶. تست‌ها

| فایل | پوشش |
|---|---|
| `llm/llm-planner.spec.ts` | ۱۸ تست: without-consent، بدون ارسال داده، write-in-calls، ابزار hallucinated، create بدون proposal، update بدون target، تاریخ خراب، refusal نهایی، برش ۴ call، نگاشت خطاها |
| `agent-ask.llm-planner.spec.ts` | ۱۰ تست: ترتیب تلاش‌ها، skip شدن fallback بعد از provider_error، رفتار A3.5 بدون consent، proposal از مسیر مدل، refusal به‌عنوان پاسخ، سازگاری بیت‌به‌بیت wiring قدیمی |
| `llm/llm-client.spec.ts` | +۷ تست برای `completeJson` (fence، max_tokens، NOT_CONFIGURED، MALFORMED، HTTP بدون نشت متن خطا، timeout) |

کل مجموعه بعد از A4: **۸۰ suite / ۱۲۱۳ تست — پاس**.

## ۷. تنظیم محیط (بدون تغییر نسبت به A3.5)

```
LLM_BASE_URL=https://api.gapgpt.ir/v1
LLM_MODEL=deepseek-v4-flash   # پین‌شده در کد
LLM_API_KEY=...               # scripts/set-llm-key.sh
LLM_TIMEOUT_MS=8500
```

کلید provider هنوز تنظیم نشده (`scripts/set-llm-key.sh`)؛ تا آن موقع همهٔ استقرارها دقیقاً مثل قبل رفتار می‌کنند.
