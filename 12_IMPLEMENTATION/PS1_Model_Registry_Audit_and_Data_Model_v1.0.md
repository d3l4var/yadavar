# PS1 — Model Registry & Resolution Layer

**وضعیت:** پیاده‌سازی‌شده روی شاخهٔ `feat/ps1-model-registry` — بدون تغییر `main`، بدون انتخاب Provider، بدون فراخوانی شبکه‌ای و بدون هزینهٔ API.
**دامنه:** ممیزی Backend فعلی (گام ۱)، مدل دادهٔ رجیستری (گام ۲)، سرویس‌های رجیستری و Resolver (گام ۳)، قرارداد Adapter و تست‌های Contract (گام ۴)، اتصال به لایهٔ AI با کنترل Privacy و Entitlement (گام ۵)، تست‌های امنیتی/یکپارچگی (گام ۶).

---

## ۱. ممیزی Backend فعلی (مبتنی بر `file:line`)

هر قابلیت در یکی از سه دستهٔ «موجود و قابل استفاده»، «موجود اما نیازمند توسعه» و «کاملاً جدید» طبقه‌بندی می‌شود.

### ۱.۱ NestJS — ساختار ماژول‌ها

| موضوع | وضعیت | مرجع |
|---|---|---|
| ۲۲ ماژول دامنه‌ای، هر کدام با `*.module.ts` مستقل | موجود و قابل استفاده | `src/app.module.ts:39-95` |
| پیشوند سراسری `api/v1` با استثنای `health` و `metrics` | موجود و قابل استفاده | `src/main.ts:24` |
| پوشش `{success,data,meta}` روی همهٔ پاسخ‌ها | موجود و قابل استفاده | `src/common/http/response.interceptor.ts:12` |
| نگاشت خطا به کدهای پایدار و پاک‌سازی ۵xx | موجود و قابل استفاده | `src/common/http/all-exceptions.filter.ts:104-108` |
| ترتیب import ماژول‌ها به‌عنوان قرارداد (Discovery قبل از Events) | موجود و قابل استفاده | `src/app.module.ts:70-76` |
| ماژول مستقل و بدون وابستگی به دامنه برای AI | **کاملاً جدید** | — |

**نتیجه:** ساختار ماژولار آمادهٔ افزودن یک ماژول زیرساختی است؛ `ModelRegistryModule` هیچ ماژول دامنه‌ای را import نمی‌کند تا حلقه ایجاد نشود.

### ۱.۲ Prisma و مدل داده

| موضوع | وضعیت | مرجع |
|---|---|---|
| ۴۴ مدل، ۳۰+ enum، کلید UUID با `gen_random_uuid()` | موجود و قابل استفاده | `prisma/schema.prisma` |
| `note_ai_analysis` (نتیجهٔ تحلیل) | موجود و قابل استفاده | `prisma/schema.prisma:243` |
| `ai_audit_log` (مسیر دسترسی AI) | موجود و قابل استفاده | `prisma/schema.prisma:584` |
| رضایت کاربر در `users.preferences.ai` (JSONB) | موجود و قابل استفاده | `src/ai/ai.service.ts:28-51` |
| ثبت/اجرای DDL با `scripts/migrate.sh` و دفتر `schema_migrations` | موجود و قابل استفاده | `scripts/migrate.sh:1-80` |
| رجیستری Provider/Model/Capability | **کاملاً جدید** | مهاجرت `0007_ps1_model_registry` |
| سیاست مسیریابی (capability × data_class) | **کاملاً جدید** | همان |
| دفتر مصرف (توکن/هزینه) برای سهمیه | **کاملاً جدید** | همان |
| موجودیت Entitlement/Plan | **کاملاً جدید** | همان |

**نتیجه:** هیچ جدولی برای «کدام مدل» وجود نداشت؛ انتخاب مدل یک ثابت در کد بود (`src/ai/ai.service.ts:23`).

### ۱.۳ احراز هویت و مجوز

| موضوع | وضعیت | مرجع |
|---|---|---|
| `JwtAuthGuard` سراسری با `@Public()` | موجود و قابل استفاده | `src/common/auth/jwt-auth.guard.ts:9-35` |
| refresh token یک‌بارمصرف و اتمیک (GETDEL) | موجود و قابل استفاده | `src/common/redis/redis.service.ts` |
| rate limit مشترک روی Redis با fail-open | موجود و قابل استفاده | `src/common/http/redis-throttler.storage.ts` |
| `CurrentUser` → `req.user.userId` | موجود و قابل استفاده | `src/common/auth/current-user.decorator.ts:10` |
| مفهوم Plan/سهمیه/Entitlement | **کاملاً جدید** | — |
| بررسی مالکیت در لایهٔ سرویس (نه فقط FK) | موجود و قابل استفاده | `src/ai/ai.service.ts:55-61` |

**یافتهٔ ممیزی (اصلاح شد):** `src/audit/audit.controller.ts` یک کنترلر **ثبت‌نشده** روی مسیر `users/me/ai-audit-log` بود که `req.user.id` می‌خواند — گارد `userId` می‌گذارد، پس مقدار `undefined` به Prisma می‌رسید و فیلتر `user_id` حذف می‌شد؛ یعنی در صورت اتصال، ردیف‌های همهٔ کاربران برگردانده می‌شد. مسیر واقعی توسط `AiController` سرو می‌شود (`src/ai/ai.controller.ts:57-65`). فایل مرده حذف شد و توضیح `src/audit/audit.service.ts:20-25` اصلاح شد.

### ۱.۴ لایهٔ Audit

| موضوع | وضعیت | مرجع |
|---|---|---|
| `AiAuditService.record` با قاعدهٔ «شکست audit هرگز درخواست را نمی‌شکند» | موجود و قابل استفاده | `src/ai/audit.service.ts:55-85` |
| مسیر قابل خواندن برای کاربر (`GET /users/me/ai-audit-log`) | موجود و قابل استفاده | `src/ai/ai.controller.ts:57` |
| رویداد داخلی `ai.access` برای مصرف‌کننده‌های آینده | موجود و قابل استفاده | `src/ai/events.ts:20-55` |
| تفکیک «چه چیزی دیده شد» از «چه هزینه‌ای داشت» | **کاملاً جدید** | `ai_model_invocations` |

**تصمیم:** دفتر مصرف از `ai_audit_log` جدا ماند. Audit به سؤال «AI چه دید؟» پاسخ می‌دهد و باید برای کاربر خوانا باشد؛ دفتر مصرف به «کدام مدل، چند توکن، چه هزینه‌ای؟» پاسخ می‌دهد و مبنای سهمیه است. ادغام آن‌ها یکی از دو کار را خراب می‌کرد.

### ۱.۵ لایهٔ AI موجود (P2.6)

| موضوع | وضعیت | مرجع |
|---|---|---|
| `AiProvider` همگام و محلی | موجود اما نیازمند توسعه | `src/ai/provider.ts:27-30` |
| Provider ثابت در سازندهٔ سرویس | موجود اما نیازمند توسعه | `src/ai/ai.service.ts:23` |
| دروازهٔ سه‌لایه (تصمیم → view → trigger) | موجود و قابل استفاده | `src/ai/privacy.ts:31-38`، `src/ai/ai.service.ts:80-90` |
| نگاشت رد به `422 PRIVACY_VIOLATION` با `reason` | موجود و قابل استفاده | `src/ai/ai.service.ts:63-78` |
| پاک‌سازی تحلیل (حق فراموشی) | موجود و قابل استفاده | `src/ai/ai.service.ts:135-140` |
| تست e2e برای مسیر AI | **نبود — اضافه شد** | `test/app.e2e-spec.ts`، بخش «PS1 model registry» |
| انتخاب مدل بر اساس قابلیت/طبقهٔ داده | **کاملاً جدید** | `src/ai/registry/*` |

**نتیجه:** `AiProvider` برای یک Provider استخراجی محلی کافی بود و برای هر چیز دیگری (deadline، بودجهٔ توکن، هزینه، شبکه) ناکافی. `ModelAdapter` تعمیم آن است و `AiProvider` دست‌نخورده باقی ماند تا ۳۶۷ تست قبلی معتبر بمانند.

---

## ۲. اصل معماری

> رجیستری مدل و انتخاب مدل مستقل از Agent است. تغییر مدل یا Provider نباید منطق برنامه‌ریزی، ابزارهای Task/Calendar یا سیاست‌های دسترسی یادآور را تغییر دهد.

این اصل در سه جا **قابل اجرا** شده است، نه فقط مستند:

1. **کلید مسیریابی `(capability, data_class)` است، نه نام Agent.** هیچ ستونی به نام feature/agent در جدول‌ها وجود ندارد (`0007_ps1_model_registry/migration.sql`, جدول `ai_routing_rules`).
2. **`ModelRegistryModule` هیچ ماژول دامنه‌ای را import نمی‌کند** (`src/ai/registry/registry.module.ts`)، پس وابستگی معکوس ساختاری ممکن نیست.
3. **هستهٔ تصمیم pure است** (`src/ai/registry/resolver.ts`): بدون I/O، بدون ساعت، بدون Prisma — قابل تست بدون Provider.

---

## ۳. مدل داده (گام ۲)

مهاجرت: `backend/prisma/migrations/0007_ps1_model_registry/migration.sql` — ۷ جدول، ۷ enum، ۵ تریگر `updated_at`، دادهٔ مرجع.

### ۳.۱ `ai_providers`
`code` (یکتا)، `display_name`، `kind` (`LOCAL|EXTERNAL`)، `base_url`، `auth_mode` (`NONE|API_KEY|OAUTH|MTLS`)، `credential_ref` (نام متغیر محیطی، **هرگز خود راز**)، `is_enabled`، `metadata`.

محدودیت‌های DDL که «محلی» را به واقعیت پایگاه داده تبدیل می‌کنند:
- `ck_ai_providers_local_no_network`: `kind='LOCAL'` ⇒ `base_url IS NULL AND auth_mode='NONE' AND credential_ref IS NULL`.
- `ck_ai_providers_external_credential`: `kind='EXTERNAL'` ⇒ هر سه مقدار اجباری.

### ۳.۲ `ai_models`
`provider_id`، `code` (یکتا به‌ازای Provider)، `context_window`، `max_output_tokens`، `cost_input_per_1k`، `cost_output_per_1k`، `status` (`ACTIVE|DEPRECATED|RETIRED`)، `retired_at`، `is_enabled`.
- `ck_ai_models_window`: `max_output_tokens <= context_window`.
- `ck_ai_models_retired`: `RETIRED` ⇔ `retired_at IS NOT NULL`.

### ۳.۳ `ai_model_capabilities` — ماتریس نرمال‌شده
کلید اصلی `(model_id, capability)`؛ `support` (`NATIVE|PROMPTED|UNSUPPORTED`)، `quality_tier` (۱..۵)، `max_input_tokens`.
JSONB انتخاب نشد: Resolver باید «کدام مدل فعال، قابلیت X را با tier ≥ ۳ دارد» را در یک پرس‌وجو بپرسد و DDL باید مقدار نامعتبر را رد کند.

### ۳.۴ `ai_routing_rules`
`capability` × `data_class` → `preferred_model_id` + `fallback_model_id` + `priority` + `max_cost_per_call`.
- ایندکس یکتای جزئی `uk_ai_routing_rules_active` روی `(capability, data_class) WHERE is_active` — Prisma این را بیان نمی‌کند، پس در SQL ماند.
- `ck_ai_routing_rules_distinct`: fallback ≠ preferred.

### ۳.۵ `ai_plans` و `ai_entitlements`
`ai_plans`: `code` (PK)، `allows_external`، `daily_call_quota`، `monthly_token_quota`، `allowed_capabilities ai_capability[]`.
`ai_entitlements`: `user_id` (PK)، `plan_code`، `allow_external_override`، `daily_call_quota_override`، پنجرهٔ `effective_from/to`.
**تصمیم:** نبودِ ردیف = پلن `FREE`، نه «بدون دسترسی». در غیر این صورت هر حساب تازه نمی‌توانست چیزی را تحلیل کند.

### ۳.۶ `ai_model_invocations` — دفتر مصرف
`user_id`، `model_id` (nullable، `ON DELETE SET NULL` تا بازنشستگی مدل دفتر کاربر را حذف نکند)، `capability`، `data_class`، `outcome` (`OK|ERROR|DENIED|TIMEOUT`)، `tokens_in/out`، `cost_usd`، `latency_ms`، `trace_id`، `error_code`.

### ۳.۷ دادهٔ مرجع
یک Provider (`local-extractive`, `LOCAL`)، یک مدل (`local-extractive-v1`, پنجرهٔ ۸۰۰۰)، سه قابلیت (SUMMARY / SUGGESTED_LABELS / SUGGESTED_ACTIONS, tier ۲)، ۹ قاعدهٔ مسیریابی (۳ قابلیت × ۳ طبقهٔ داده)، سه پلن (FREE / STANDARD / PREMIUM).
**هیچ Provider خارجی درج نشد:** انتخاب فروشنده تصمیم محصول است، نه مهاجرت.

### ۳.۸ اعتبارسنجی مدل داده روی PostgreSQL واقعی
اجرا روی پایگاه دادهٔ تازه (`yadavar_migcheck`) با `scripts/migrate.sh`: هر ۸ مهاجرت اعمال شد.
هفت محدودیت با ورودی نامعتبر آزموده و رد شدند:

| محدودیت | ورودی نامعتبر | نتیجه |
|---|---|---|
| `ck_ai_providers_local_no_network` | Provider محلی با `base_url` | رد شد |
| `ck_ai_providers_external_credential` | Provider خارجی بدون endpoint | رد شد |
| `uk_ai_routing_rules_active` | قاعدهٔ دوم فعال برای `(SUMMARY, PUBLIC)` | رد شد |
| PK `(model_id, capability)` | ردیف تکراری قابلیت | رد شد |
| `ck_ai_model_capabilities_tier` | `quality_tier = 9` | رد شد |
| `ck_ai_models_window` | `max_output_tokens > context_window` | رد شد |
| `ck_ai_models_retired` | `RETIRED` بدون `retired_at` | رد شد |

هم‌خوانی Prisma و SQL: `prisma validate` موفق؛ `prisma migrate diff --from-url … --to-schema-datamodel …` هیچ `CREATE TABLE` / `ADD COLUMN` / `DROP` برای این هفت جدول برنگرداند (تنها اختلاف‌های باقی‌مانده مربوط به drift قبلی P3.1 است: `ai_audit_log.target_entity`، `suggested_events`، `discovery_sources`، `webhook_subscriptions`).

---

## ۴. سرویس‌ها (گام ۳)

### ۴.۱ `ModelCapabilityRegistryService` — `src/ai/registry/registry.service.ts`
سؤال واحد: «کدام مدل‌ها می‌توانند این قابلیت را پاسخ دهند و به چه ترتیبی؟»
- `get(ttl)` — snapshot در حافظه، TTL پیش‌فرض ۶۰ ثانیه، اشتراک یک بارگذاری بین فراخوان‌های هم‌زمان.
- `candidatesFor(capability, dataClass)` — مدل ترجیحی قاعده اول، fallback دوم، بقیهٔ کاتالوگ به‌عنوان آخرین راه.
- `capabilities()` — آنچه امروز واقعاً قابل سرو است.
- `invalidate()` / `refresh()` — تنها راه تغییر snapshot.
- **بدون دانش دامنه، بدون تصمیم حریم خصوصی، بدون Adapter.**

### ۴.۲ `ModelResolverService` — `src/ai/registry/resolver.service.ts`
تنها جایی که «کدام مدل و آیا این کاربر مجاز است؟» پاسخ می‌گیرد. ترتیب، خودِ ویژگی است:
1. **Entitlement** — پلن و سهمیه (`entitlementFor`, `usageFor`).
2. **Privacy** — `PRIVATE_LOCAL_ONLY` هرگز به Provider خارجی نمی‌رسد، حتی اگر پلن اجازه دهد.
3. **Catalogue** — قاعدهٔ مسیریابی و fallback آن.

نگاشت خطا به قرارداد API:

| دلیل | پاسخ |
|---|---|
| `CAPABILITY_NOT_IN_PLAN` / `EXTERNAL_NOT_ENTITLED` | `403 FORBIDDEN` |
| `EXTERNAL_FORBIDDEN_FOR_DATA_CLASS` | `422 PRIVACY_VIOLATION` با `reason` |
| `CONTEXT_TOO_SMALL` | `400 VALIDATION_ERROR` |
| سهمیهٔ روزانه/ماهانه | `429 AI_QUOTA_EXHAUSTED` |
| `NO_CAPABLE_MODEL` / مدل بدون Adapter | `503 MODEL_UNAVAILABLE` |

### ۴.۳ `AiOrchestratorService` — `src/ai/registry/orchestrator.service.ts`
`resolve → invoke → record`. هرگز نام مدل یا Provider را نمی‌برد؛ capability و data_class می‌گیرد و پاسخ + حساب‌رسی برمی‌گرداند. ثبت دفتر best-effort و غیرمسدودکنندهٔ نتیجهٔ کاربر است. از PR #232، `ProviderHealthWriter` نیز وضعیت runtime را با کلید provider/revision در `ai_provider_health` ثبت می‌کند: `HEALTHY` پس از invocation موفق و `DEGRADED` پس از خطای adapter؛ مسیر legacy که revision واقعی ندارد، رکورد سلامت نمی‌سازد. این ثبت telemetry best-effort است و شکست ذخیره‌سازی نباید درخواست را fail کند. مشاهده‌ها timestamp دارند تا upsert قدیمی‌تر، وضعیت جدیدتر را بازنویسی نکند.

### ۴.۴ ترتیب مقایسهٔ کاندیداها (`resolver.ts:compareCandidates`)
`PREFERRED` قبل از `FALLBACK` → `LOCAL` قبل از `EXTERNAL` → `quality_tier` نزولی → `NATIVE` قبل از `PROMPTED` → هزینهٔ ورودی کمتر → `model_code` (tie-break پایدار، تا نتیجه قابل assert باشد).

---

## ۵. قرارداد Adapter (گام ۴)

`src/ai/registry/adapter.ts` — `ModelAdapter` ناهمگام با اعلان قابلیت، گزارش مصرف و اعلام صریح `makesNetworkCalls`.

قرارداد در `src/ai/registry/adapter.contract.spec.ts` **اجرا** می‌شود، نه فقط مستند:

| # | ویژگی |
|---|---|
| C1 | قابلیت اعلام‌شده صادق است؛ قابلیت دیگر `CAPABILITY_UNSUPPORTED` می‌دهد |
| C2 | `makesNetworkCalls=false` ⇒ هیچ `fetch`ای انجام نمی‌شود (fetch مسموم می‌شود) |
| C3 | برای ورودی یکسان، خروجی یکسان (اگر `deterministic`) |
| C4 | `tokens_in/out` صحیح و `cost_usd ≥ 0`؛ Adapter محلی هزینهٔ صفر |
| C5 | `confidence` در `[0,1]` |
| C6 | ورودی بزرگ‌تر از پنجره ⇒ `INPUT_TOO_LARGE` پیش از هر کار |
| C7 | deadline مصرف‌شده ⇒ `TIMEOUT`، نه معلق ماندن |
| C8 | هر خطا `ModelAdapterError` با `code` پایدار است |
| C9 | ورودی خالی پاسخ می‌گیرد، نه crash |

افزودن Adapter جدید = یک خط در `ADAPTERS` + عبور از همین مجموعه. `LocalExtractiveAdapter` تنها Adapter ثبت‌شده است و همان `LocalExtractiveProvider` را می‌پوشاند.

---

## ۶. اتصال به لایهٔ AI (گام ۵)

`AiService.analyze` اکنون از `AiOrchestratorService` می‌پرسد (`src/ai/ai.service.ts:104-150`). ترتیب دروازهٔ P2.6 دست‌نخورده ماند: رضایت → تصمیم → خواندن از `notes_ai_processable` → Provider. تنها گام آخر تعویض شد.

- طبقهٔ داده از سطح حریم یادداشت مشتق می‌شود: `dataClassForNote` (`resolver.ts`).
- پاسخ `provider` را نگه می‌دارد (سازگاری با `AiSettingsCard.tsx:72`) و `model` را اضافه می‌کند.
- `GET /ai/settings` اکنون مدلی را گزارش می‌کند که رجیستری انتخاب می‌کند، نه یک ثابت در کد.

**Fallback عمداً باریک است:** فقط وقتی کاتالوگ اصلاً پاسخ ندارد (`NO_CAPABLE_MODEL` / `NO_PLAN`) به Provider درون‌ساخت برمی‌گردد. مدلی که انتخاب شد و سپس شکست خورد (بدون Adapter، خطای Provider، timeout) **باید** سطح خطا بدهد؛ جایگزینی خاموش آن با مدل دیگر همان چیزی است که پروب entitlement کشف کرد (۵۰۳ به ۲۰۱ از مدل اشتباه تبدیل می‌شد).

---

## ۷. تست و اعتبارسنجی (گام ۶)

| مجموعه | نتیجه |
|---|---|
| `npm run typecheck` (build + spec) | پاک |
| `npm test` | **۴۰۹** تست، ۳۲ سوئیت (۳۶۷ قبلی + ۴۲ جدید) |
| `npm run test:e2e` | **۴۲** تست (۳۷ قبلی + ۵ جدید برای رجیستری) |
| `scripts/smoke-test.mjs` | ۱۰۸ بررسی، همه موفق |
| `scripts/probe-edge-cases.mjs` | ۵۴ پروب، همه موفق |
| `scripts/probe-ps1-registry.mjs` (جدید) | ۲۰ پروب: تنظیمات، دفتر مصرف، رد بدون ردیف، سهمیهٔ صفر، دامنهٔ مالکیت |
| پروب entitlement (خارجی ترجیح‌داده‌شده در کاتالوگ) | ۶ پروب: FREE مدل خارجی را رد می‌کند، STANDARD آن را انتخاب می‌کند و fail-closed می‌شود، سهمیهٔ صفر ۴۲۹، قابلیت بیرون از پلن ۴۰۳ |
| `scripts/check-i18n-keys.mjs` | ۶۸۵ کلید × ۳ زبان، OK |
| `scripts/check-openapi-coverage.mjs` | OK (۲۲ شکاف شناخته‌شدهٔ قبلی) |

پروب زندهٔ entitlement یک نقص واقعی پیدا کرد: انتخاب مدلی که Adapter ندارد، به‌جای `503 MODEL_UNAVAILABLE` یک `500 INTERNAL_ERROR` می‌داد، چون `ModelAdapterError` از فیلتر استثنا رد می‌شد. اصلاح: نگاشت صریح به `AppError.serviceUnavailable` در `resolver.service.ts`.

---

## ۸. تصمیم‌هایی که خودم گرفتم (قابل اصلاح)

1. **نام‌گذاری قیدها به سبک پیش‌فرض PostgreSQL** (`<table>_<column>_fkey`) تا `prisma migrate diff` تمیز بماند و drift واقعی دیده شود.
2. **`PRIVATE_LOCAL_ONLY` قاعدهٔ سخت است، نه ترجیح.** «مجاز بودن» دربارهٔ صورت‌حساب است؛ این دربارهٔ حریم خصوصی.
3. **نبود ردیف entitlement = پلن FREE.**
4. **سهمیهٔ روزانه پیش‌فرض FREE = ۲۰۰ فراخوان، ماهانه = ۲۰۰٬۰۰۰ توکن**؛ STANDARD ۱۰۰۰/۲M؛ PREMIUM ۵۰۰۰/۲۰M.
5. **`tier` مدل محلی = ۲** (از ۵) تا هر مدل خارجی معتبر بالاتر بیاید.
6. **دفتر مصرف جدا از audit.**
7. **Fallback فقط برای «کاتالوگ بی‌پاسخ»**، نه برای «مدل انتخاب‌شدهٔ شکست‌خورده».
8. **حذف `src/audit/audit.controller.ts`** (فایل مرده با باگ دسترسی متقاطع).

## ۹. تصمیم‌های باز — **بسته شد (۲۰۲۶-۱۲-۱۰)**

شش تصمیم زیر به‌عنوان تصمیم محصولی/معماری ثبت و در سند
`PS1_to_ModelRevision_Migration_Plan_v1.0.md` §۱ به اسکیما نگاشت شدند:

| # | تصمیم | نتیجه |
|---|---|---|
| ۱ | اعداد پلن‌ها | Seed و غیرتجاری؛ `is_seed` + `pricing_status`؛ هیچ عددی در کد Registry نیست |
| ۲ | `SEMANTIC_INDEX` در FREE | دسترسی محدود در FREE؛ ایندکس پس‌زمینه نیازمند entitlement مستقل |
| ۳ | بازنشستگی مدل | تحلیل‌های تاریخی دائماً معتبر؛ `note_ai_analysis.model_revision_id` اضافه می‌شود |
| ۴ | نمایش مدل در UI | بله، سه‌سطحی (ساده / جزئیات عملیات / گزارش مصرف) |
| ۵ | مبنای سهمیه | تقویم محلی کاربر؛ بازه‌ها UTC، منطقه قفل‌شده تا دورهٔ بعد |
| ۶ | دفتر مصرف در audit-log | بله، با تفکیک `SECURITY` و `USAGE` در لایهٔ داده |

**تصمیم معماری:** مدل دادهٔ مرجع، اسناد هنجاری شاخهٔ `feature/ai-agent-interaction-architecture` است؛
اسکلت PS1 به آن تطبیق داده می‌شود (گزینهٔ الف). PS1 حذف نمی‌شود: هستهٔ pure، Contract Suite،
دفتر مصرف، Entitlement Gateway و ابزار مهاجرت حفظ می‌شوند.

**تصمیم‌های باز باقی‌مانده** (آستانه‌های کیفیت، دورهٔ انقضای شواهد، ماتریس منطقه، آستانهٔ health،
نقش‌های تأیید، فرکانس قیمت، واژگان embedding) در سند مهاجرت §۱۱ فهرست شده‌اند.

## ۹.۱ یادداشت تاریخی (پیش از تصمیم)



1. **پلن‌ها واقعی‌اند یا نمایشی؟** اعداد بالا حدس محصولی من هستند. اگر مدل درآمدی مشخص است، `ai_plans` باید بازنویسی شود.
2. **آیا `SEMANTIC_INDEX` در FREE باشد؟** فعلاً نه (نیازمند Embedding و هزینهٔ واقعی).
3. **سیاست بازنشستگی مدل:** وقتی `status='RETIRED'` شد، تحلیل‌های ذخیره‌شده با آن مدل باید بمانند یا پاک شوند؟ فعلاً می‌مانند.
4. **نمایش به کاربر:** آیا کاربر باید مدل مصرف‌شده را در UI ببیند (مثلاً زیر هر تحلیل) یا فقط در تنظیمات؟
5. **سهمیه بر اساس UTC یا منطقهٔ زمانی کاربر؟** فعلاً `date_trunc('day', now())` یعنی UTC.
6. **آیا `ai_model_invocations` باید در `GET /users/me/ai-audit-log` هم دیده شود؟** فعلاً نه.

## ۱۰. گام بعدی پیشنهادی (PS2)

- اولین Adapter خارجی **پشت پرچم غیرفعال** و با کلید در محیط، فقط برای عبور از Contract Suite — بدون فراخوانی واقعی در CI.
- Endpoint مدیریتی برای `ai_routing_rules` با گیت `RANKING_ADMIN_EMAILS`-مانند.
- اتصال `planning` و `discovery` به همان Resolver (هر دو اکنون `AiAuditService` را می‌شناسند اما مدل انتخاب نمی‌کنند).
- سهمیه بر مبنای منطقهٔ زمانی کاربر، اگر تصمیم باز ۵ تأیید شود.
