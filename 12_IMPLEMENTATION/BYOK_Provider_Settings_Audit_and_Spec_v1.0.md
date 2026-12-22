# BYOK — تنظیمات ارائه‌دهندهٔ AI توسط کاربر (URL، کلید، کشف مدل) — ممیزی و پیش‌نویس

| فیلد | مقدار |
|---|---|
| وضعیت | **پیاده‌سازی شد (PR #82 بک‌اند، PR #83 رابط)** — چهار تصمیم با پیش‌فرض‌های این سند |
| تاریخ | ۲۰۲۶-۱۲-۲۲ |
| خواستهٔ کاربر | «یک مسیر url و api key ایجاد کن تا کاربر بتونه تعویض خدمات‌دهندهٔ AI داشته باشه تا فقط gapgpt نباشه؛ مدل‌های ارائه‌دهنده هم شناسایی بشن تا کاربر بدونه چه مدلی انتخاب کنه» |

## ۱. ممیزی وضعیت فعلی

- `backend/src/agent/llm/llm-client.ts:30` — `PINNED_MODEL = 'deepseek-v4-flash'`؛ `readLlmConfig`
  (خط ۳۲) از env می‌خواند: `LLM_BASE_URL`، `LLM_API_KEY`، `LLM_MODEL`؛ اگر مدل با `PINNED_MODEL`
  یکی نباشد **بالا می‌آید** (خط ۴۷) و کلاینت `null` می‌ماند (fail-closed). یعنی مدل «قید» است نه
  پیش‌فرض — این طراحی عمدی A3.5 است.
- `LlmGateService` (`llm-gate.service.ts:39`) در سازنده یک `LlmClient` می‌سازد و تا عمر پروسه نگه
  می‌دارد. سه شرط عبور: کلید env هست، `ai.enabled` کاربر روشن است، سؤال از planner محلی بهتر است.
- هیچ اندپوینت provider وجود ندارد؛ در OpenAPI هم نیست. `AiSettingsCard.tsx` فقط کلیدهای
  `enabled`/`proactive` و رضایت گفتگو را دارد. README: «اتصال Provider خارجی و اجرای واقعی BYOK —
  پیاده‌سازی نشده؛ عمداً خارج از دامنهٔ این مرحله بود».
- زیرساخت لازم موجود است: `CryptoService` (AES-GCM، همان envelope یادداشت‌های خصوصی و webhook
  secretها)، `AiService.settings(userId)`، الگوی SSRF در `webhooks.service.ts` (خط ~۲۲ استدلال
  «آدرس خصوصی پذیرفته نیست»).

## ۲. طراحی پیشنهادی (پیش‌فرض‌هایی که با آن‌ها جلو می‌روم)

**جدول جدید `user_ai_providers`** (migration تازه): `user_id` یکتا، `base_url`،
`api_key_encrypted` (CryptoService)، `api_key_hint` (۴ رقم آخر، فقط برای نمایش)، `model`،
`verified_at`، `created_at`، `updated_at`. کلید هرگز برنمی‌گردد؛ فقط `hint`.

**اندپوینت‌ها** (همه زیر `/api/v1/ai/provider`، همه با رضایت/لاگین کاربر):
- `GET /ai/provider` → `{ source: 'user'|'server'|'none', base_url?, model, key_hint?, verified_at? }`
  — `source: 'server'` یعنی env سرور فعال است (وضعیت امروز)، `'none'` یعنی هیچ‌کدام.
- `PUT /ai/provider` `{ base_url, api_key, model }` → اعتبارسنجی: https اجباری (مگر
  `LLM_ALLOW_LOCAL_PROVIDER=1` برای تست)، میزبان خصوصی/loopback/لینک‌لوکال رد (SSRF)، `base_url`
  باید به `/v1` ختم شود، سپس `GET {base_url}/models` با کلید کاربر (timeout ۸ ثانیه، بدون
  redirect، سقف حجم پاسخ) → `model` باید در فهرست باشد وگرنه ۴۲۲؛ ذخیرهٔ رمزشده.
- `GET /ai/provider/models?base_url=&api_key=` (یا با کلید ذخیره‌شده) → `{ models: string[] }`
  برای پرکردن انتخابگر مدل. بدون هیچ ارسال به provider دیگر.
- `DELETE /ai/provider` → حذف ردیف کاربر؛ برگشت به env سرور (اگر هست).

**انتخاب کلاینت:** `LlmGateService` به‌جای یک کلاینت ثابت، `resolve(userId)` می‌کند: ردیف کاربر (با
رمزگشایی کلید) → کلاینت کش‌شده در حافظه (کلید کش = hash از url+key+model، سقف ۳۲ کلاینت) →
وگرنه کلاینت env سرور (با همان `PINNED_MODEL`). `allowed(userId)` = `ai.enabled` و (کلاینت کاربر
یا کلاینت سرور). قید `PINNED_MODEL` فقط برای کلاینت سرور می‌ماند؛ مدل کاربر از فهرست خودش آمده و
در زمان ذخیره اعتبارسنجی شده — هر فراخوانی هم مدل را دوباره با کش/فهرست چک نمی‌کند تا هزینهٔ
اضافی نباشد؛ خطای ۴۰۴ مدل از provider به پیام فارسی برمی‌گردد.

**حریم خصوصی:** همان مرزهای فعلی — فقط سؤال و نام ابزارها؛ کلید هیچ‌جا لاگ نمی‌شود (تست: نبود
کلید در لاگ/پاسخ). رضایت `ai.enabled` همچنان شرط است و کاربر خودش کلید را وارد کرده.

**UI (`AiSettingsCard.tsx`):** بخش «ارائه‌دهنده» زیر کلید AI: `base_url` (متن)، `api_key`
(password، بدون مقدار ذخیره‌شده)، دکمهٔ «دریافت مدل‌ها» → `select` مدل، «ذخیره»، «حذف»؛ پیش‌فرض
خالی = استفاده از provider سرور. نمایش وضعیت: «ارائه‌دهندهٔ شخصی فعال» / «پیش‌فرض سرور» / «بدون
provider». کلیدهای i18n ×۳.

**تست‌ها:** واحد برای گارد SSRF، رمزنگاری/رمزگشایی، ترتیب resolve، اعتبارسنجی مدل در فهرست؛ e2e با
یک سرور stub محلی (`LLM_ALLOW_LOCAL_PROVIDER=1` در setup-env) برای `GET /models`، `PUT` معتبر/۴۲۲/۴۰۰؛
Playwright برای وجود بخش و پیام خطای URL نامعتبر؛ openapi برای ۴ مسیر.

## ۳. تصمیم‌های باز (پیش‌فرض پیشنهادی در پرانتز)

۱. ذخیره‌سازی: جدول جدا (پیشنهاد) یا JSON در `users.preferences`؟
۲. مدل: قید `PINNED_MODEL` برای provider سرور بماند و فقط BYOK آزاد باشد (پیشنهاد)؟
۳. اجازهٔ http محلی فقط با env تست (پیشنهاد) یا اجازهٔ http برای همه؟
۴. ارائه‌دهنده‌های سازگار با OpenAI فقط (پیشنهاد) یا فرمت‌های دیگر هم؟

## ۴. نتیجه (PR #82 / #83)

- جدول `user_ai_providers` (migration `0023_user_ai_providers`) — تصمیم ۱ با جدول جدا.
- `GET/PUT/DELETE /ai/provider` و `GET /ai/provider/models` در `src/ai/provider/`؛ کلید رمزشده + `key_hint`؛
  گارد URL در `provider-url.ts` (https، `/v1`، بدون میزبان خصوصی، loopback فقط با opt-in تست)؛ مدل باید در
  فهرست `/models` باشد.
- `LlmGateService`: `configuredFor/userFor/chooseToolFor/generateResponseFor/completeJsonFor/modelFor`؛ کلاینت
  کاربر با کش هش (سقف ۳۲)؛ `PINNED_MODEL` فقط برای کلاینت سرور می‌ماند (تصمیم ۲).
- رابط در `AiSettingsCard.tsx` (بخش `ai-provider-form`)؛ `apiPut` به `lib/api.ts`.
- تست‌ها: `provider-url.spec.ts` (۱۴ تست)، ۴ e2e با stub روی 127.0.0.1، `e2e/ai-provider.spec.ts`.
