# PS1 → Model Revision — Migration Plan v1.0

**وضعیت:** سند طراحی؛ هیچ DDL یا کدی در این گام نوشته نشده است.
**دامنه:** تطبیق اسکلت اجرایی PS1 با مدل مرجع اسناد هنجاری شاخهٔ `feature/ai-agent-interaction-architecture`، طراحی مهاجرت افزایشی `0008`، بازنویسی Adapter، و معیارهای پذیرش پیش از Merge.
**مرجع هنجاری:** `07_AI_PLANNING_ENGINE/Model_Capability_Registry_Specification_v1.0.md`، `07_AI_PLANNING_ENGINE/AI_Provider_Adapter_Contract_v1.0.md`، `07_AI_PLANNING_ENGINE/AI_Provider_Strategy_Cost_Model_v1.0.md`، `07_AI_PLANNING_ENGINE/AI_Access_Entitlements_Academy_Architecture_v1.0.md`، `07_AI_PLANNING_ENGINE/AI_Agent_Architecture_v1.0.md`.
**اسکلت فعلی:** شاخهٔ `feat/ps1-model-registry`، PR #8 (باز می‌ماند).

---

## ۰. اصل حاکم بر این مهاجرت

> هیچ جدول یا داده‌ای صرفاً برای ساده‌سازی حذف نمی‌شود؛ هر ساختار قدیمی تا زمانی که هم‌ارزی (parity) اثبات نشده باقی می‌ماند و حذف آن مهاجرت جداگانه دارد.

سه قاعدهٔ اجرایی که از همین اصل می‌آید:

1. `0008` **افزایشی** است: فقط `CREATE TABLE`، `ADD COLUMN`، `CREATE TYPE`، ایندکس و Backfill. هیچ `DROP`ای در آن نیست.
2. مسیر قدیمی تا پایان فاز T2 فعال و تست‌شده می‌ماند؛ Resolver جدید فقط پس از عبور تست parity جایگزین می‌شود.
3. حذف ساختار قدیمی، مهاجرت `0010` جداگانه با پیش‌شرط «پایدار بودن T2 در یک دورهٔ کامل» است.

---

## ۱. تصمیم‌های تثبیت‌شده و جایگاه هرکدام در اسکیما

| # | تصمیم | جایگاه در مدل داده / کد |
|---|---|---|
| ۱ | اعداد پلن‌ها Seed و غیرتجاری‌اند | `ai_plans` با `is_seed BOOLEAN DEFAULT true` و `pricing_status`؛ هیچ عددی در کد Registry نیست |
| ۲ | `SEMANTIC_INDEX` در FREE محدود | `ai_plans.allowed_capabilities` + سهمیهٔ جدا برای قابلیت؛ ایندکس پس‌زمینه نیازمند entitlement مستقل `BACKGROUND_EXECUTION` |
| ۳ | حفظ دائمی اعتبار تاریخی تحلیل‌ها | `note_ai_analysis` ستون `model_revision_id` می‌گیرد؛ بازنشستگی Revision آن را نامعتبر نمی‌کند |
| ۴ | نمایش چندسطحی مدل به کاربر | `ai_model_invocations` باید `provider_id`, `model_id`, `model_revision_id`, `adapter_version`, `funding_source` را داشته باشد تا هر سه سطح نمایش قابل ساخت باشد |
| ۵ | سهمیه بر تقویم محلی کاربر | `ai_entitlements.quota_timezone` (IANA) + محاسبهٔ دوره با `date_trunc` روی بازهٔ محلی؛ تغییر منطقه از دورهٔ بعد |
| ۶ | گزارش مصرف در `GET /users/me/ai-audit-log` | دو منبع مستقل: `ai_audit_log` (Security Audit) و `ai_model_invocations` (Usage Ledger)؛ Endpoint ترکیب می‌کند ولی ادغام نمی‌کند |

**تصمیم ۵ — جزئیات پیاده‌سازی:** بازه‌ها همیشه UTC ذخیره می‌شوند؛ محاسبهٔ «امروز» با `Intl`/`date_trunc` روی منطقهٔ کاربر انجام و به بازهٔ UTC تبدیل می‌شود. منطقهٔ زمانی در `ai_entitlements` قفل می‌شود تا تغییر آن سهمیهٔ مجدد ندهد؛ تغییر از دورهٔ بعد اعمال می‌شود (`quota_timezone_effective_from`). عبور از DST با محاسبهٔ بازهٔ محلی و تبدیل به UTC مدیریت می‌شود، نه با افزودن ۲۴ ساعت.

**تصمیم ۶ — تفکیک:** `ai_audit_log` می‌ماند «چه کسی چه چیزی را دید/نوشت/رد شد»؛ `ai_model_invocations` می‌شود «چه مدلی، چند توکن، چه هزینه‌ای، با چه منبع تأمینی». Endpoint ترکیبی هر ردیف را با `record_type: 'SECURITY' | 'USAGE'` برمی‌گرداند. هیچ API Key، متن Note یا Prompt خام در هیچ‌کدام ذخیره نمی‌شود.

---

## ۲. ممیزی شاخهٔ اسناد و سبز کردن CI (گام ۱)

**یافته:** شاخهٔ اسناد فقط `.md` است (`git diff --stat origin/main...origin/feature/...` → ۹ فایل، همه مستند)، پس شکست CI آن ناشی از اسناد نبود.

**علت واقعی:** `frontend/e2e/recovery.spec.ts` هر حساب آزمایشی را با `timezone: 'Asia/Tehran'` می‌ساخت و `beforeEach` انتظار `disruption-card` داشت. کارت بازسازی فقط وقتی وجود دارد که روزِ کاربر هنوز ساعت باقی داشته باشد؛ بین ۲۰:۳۰ تا ۲۴:۰۰ UTC تهران ساعت ۲۳:۰۰+ است، روز عملاً تمام شده و کارت هرگز رندر نمی‌شد → سه تست با `element(s) not found` و تایم‌اوت ۲۰ ثانیه شکست می‌خوردند.

**اصلاح:** fixture اکنون منطقه‌ای را انتخاب می‌کند که ساعت محلی آن نزدیک ۰۸:۰۰ است (`timezoneWithLocalHour`) و همان منطقه در حساب و در قاعدهٔ `WORKING_HOURS` استفاده می‌شود. این همان کلاس خطای «دنیا را حول `now` ساختن بدون بررسی اینکه `now` روزی باقی می‌گذارد» است که در daily-review e2e و روزنمای تقویم هم دیده شد.

**نتیجه:** ۸/۸ تست recovery محلی پاس شد؛ commit `23048d0` روی شاخهٔ اسناد push شد و CI همان PR (#5) دوباره اجرا شد.

**نکتهٔ مهم برای گام ۳:** این اصلاح فقط روی شاخهٔ اسناد است. شاخهٔ PS1 همان تست شکننده را دارد؛ پیش از Merge باید rebase شود تا اصلاح را دریافت کند (بند ۸.۱).

---

## ۳. ماتریس نگاشت PS1 → مدل مرجع

### ۳.۱ Provider

| PS1 | مدل مرجع | اقدام |
|---|---|---|
| `code` | `slug` | `RENAME COLUMN` (مقادیر حفظ می‌شوند) |
| `display_name` | `display_name` | بدون تغییر |
| `kind` (`LOCAL`/`EXTERNAL`) | — (در سند صریح نیست) | **حفظ**؛ لازمهٔ قید حریم خصوصی |
| `is_enabled` | `status` (`DRAFT/ACTIVE/SUSPENDED/RETIRED`) | ستون جدید + Backfill: `true→ACTIVE`, `false→SUSPENDED`؛ `is_enabled` موقتاً می‌ماند |
| `base_url` | `endpoint_profile_id` (ارجاع) | ستون جدید `endpoint_profile_id`؛ `base_url` تا T3 می‌ماند (سند: endpoint پروفایل سمت سرور) |
| `auth_mode`, `credential_ref` | — (سند: Gateway) | **حفظ**؛ Gateway در PS2 می‌آید |
| `metadata` | `terms_evidence`, `documentation_url`, `supported_regions` | سه ستون صریح جدید؛ `metadata` می‌ماند |
| — | `provider_id` (UUID) | همان `id` موجود |

قید `ck_ai_providers_local_no_network` **باقی می‌ماند** و به `status` هم تعمیم می‌یابد: Provider محلی نمی‌تواند `endpoint_profile_id` داشته باشد.

### ۳.۲ Model و Model Revision

| PS1 | مدل مرجع | اقدام |
|---|---|---|
| `ai_models.code` | `ai_models.slug` | `RENAME COLUMN` |
| `ai_models.status` | `ai_models.lifecycle_status` | `RENAME COLUMN` + گسترش مقادیر (سند: `ACTIVE/DEPRECATED/RETIRED`) |
| `ai_models.context_window` | `ai_model_revisions.context_window` | **انتقال** به Revision (سند: پنجره روی Revision است) |
| `ai_models.max_output_tokens` | `ai_model_revisions.max_output_tokens` | انتقال |
| `ai_models.cost_*_per_1k` | `ai_pricing_records` | انتقال به جدول قیمت نسخه‌دار |
| `ai_models.released_at`, `retired_at` | `ai_models` / Revision | `released_at` می‌ماند؛ `retired_at` روی Revision |
| — | `ai_model_revisions` (جدول جدید) | ایجاد + Backfill (بند ۶) |
| — | `ai_models.model_family` | ستون جدید (nullable) |

**قاعدهٔ حاکم:** پس از `0008`، `ai_models` دیگر هدف مسیریابی نیست؛ فقط `ai_model_revisions` مسیریابی می‌شود. Resolver جدید هیچ‌گاه `model_id` را به Adapter نمی‌دهد، فقط `model_revision_id`.

### ۳.۳ Capability

| PS1 | مدل مرجع | اقدام |
|---|---|---|
| `ai_model_capabilities.model_id` | `ai_capability_assertions.model_revision_id` | انتقال با Backfill |
| `capability` (enum محصولی) | `capability_key` (واژگان مستقل) | نگاشت در بند ۴ |
| `support` (`NATIVE/PROMPTED/UNSUPPORTED`) | `support_level` (`SUPPORTED/PARTIAL/UNSUPPORTED/UNKNOWN`) | نگاشت: NATIVE→SUPPORTED، PROMPTED→PARTIAL، UNSUPPORTED→UNSUPPORTED |
| `quality_tier` (۱..۵) | `quality_score` + `quality_threshold` | `quality_score = tier/5`؛ آستانه NULL تا سنجش واقعی |
| — | `verification_status` (`UNVERIFIED/TESTING/VERIFIED/STALE/REVOKED`) | Backfill: `VERIFIED` برای مدل محلی (Contract Suite پاس شده) |
| — | `evaluation_suite_version` | `ps1-contract-c1-c9` |
| — | `evidence_refs`, `verified_at`, `expires_at` | ستون‌های جدید |
| `notes`, `max_input_tokens` | — | **حفظ** روی Assertion (اطلاعات عملیاتی مفید) |
| جدول `ai_model_capabilities` | — | تا T3 می‌ماند؛ فقط خواندنی |

### ۳.۴ Routing و Profile

| PS1 | مدل مرجع | اقدام |
|---|---|---|
| `ai_routing_rules` (`capability × data_class → model`) | `ai_capability_profiles` + `ai_capability_profile_requirements` | جدول‌های جدید؛ قواعد فعلی به‌عنوان Profile ترجمه می‌شوند |
| `preferred_model_id` / `fallback_model_id` | `ranking_weights` + hard constraints | ترجیح صریح مدل، در سند فقط به‌عنوان pin کاربر مجاز است؛ در Profile به `pinned_revision_id` تبدیل می‌شود |
| `max_cost_per_call` | `hard_constraints.maxCostPerRequest` | انتقال به JSONB با اعتبارسنجی |
| `data_class` | `hard_constraints.dataClassesAllowed` | انتقال |
| جدول `ai_routing_rules` | — | تا T3 می‌ماند؛ Resolver قدیمی از آن می‌خواند |

**تصمیم طراحی:** `ai_routing_rules` به‌عنوان «پل گذار» حفظ می‌شود و در T2 فقط برای مقایسهٔ parity خوانده می‌شود. حذف آن در `0010`.

### ۳.۵ Entitlement

| PS1 | مدل مرجع | اقدام |
|---|---|---|
| `ai_plans.allows_external` | `ai_plans.allowed_provider_kinds` | ستون جدید (آرایه) |
| `ai_plans.daily_call_quota`, `monthly_token_quota` | همان + `quota_timezone` | ستون‌های سهمیه می‌مانند؛ `quota_timezone` اضافه |
| `ai_plans.allowed_capabilities` | همان | می‌ماند |
| — | `entitlement_categories` (۹ دستهٔ سند) | ستون `entitlements JSONB` روی `ai_plans` با کلیدهای نسخه‌دار |
| `ai_entitlements` | همان + `funding_source` | ستون `funding_source` (`SUBSCRIPTION`/`BYOK`) + `quota_timezone` + `quota_timezone_effective_from` |
| — | `ai_byok_credentials` | جدول جدید در PS2 (کلید رمزنگاری‌شده، هرگز در این سند مقدار) |

### ۳.۶ Usage Ledger

| PS1 | مدل مرجع (Cost Model §۲.۵) | اقدام |
|---|---|---|
| `model_id` | `model_id` + `model_revision_id` | ستون `model_revision_id` اضافه |
| `capability` | `workflow_id` + `task_class` | ستون‌های جدید؛ `capability` می‌ماند |
| `tokens_in/out` | `input_tokens/output_tokens` | `RENAME COLUMN` |
| `cost_usd` | `provider_cost` + `currency` + `pricing_version` + `cost_status` | ستون‌های جدید؛ `cost_usd` تا T3 می‌ماند |
| `outcome`, `error_code` | `outcome`, `error_class` | `error_code` → `error_class` |
| `trace_id` | `trace_id` + `request_id` + `idempotency_key` | ستون‌های جدید |
| — | `funding_source`, `adapter_version`, `retry_count`, `cached_input_tokens`, `other_billable_units` | ستون‌های جدید |

---

## ۴. نگاشت واژگان قابلیت

### ۴.۰ تفکیک Capability از Feature (تصمیم قطعی)

مرز معماری: **Capability یک توانایی مدل است** و در Registry ثبت می‌شود؛ **Feature یک قابلیت محصول است** و در Profile/Workflow بیان می‌شود. این دو هرگز در یک سطح قرار نمی‌گیرند.

- `EMBEDDING_GENERATION` **به واژگان Capability اضافه می‌شود** (تغییر نسخه‌دار واژگان، Registry Spec §۳.۴).
- `SEMANTIC_INDEX` **از واژگان Capability حذف می‌شود**؛ این یک Feature محصول است که در آینده از `EMBEDDING_GENERATION` + ذخیره‌سازی برداری + بازیابی معنایی ساخته می‌شود.
- نتیجه: Registry هرگز نام یک Feature محصول را نمی‌شناسد. افزودن Feature جدید نیازی به تغییر واژگان Capability ندارد.

واژگان نسخه‌دار در جدول `ai_capability_vocabulary` نگهداری می‌شود (`key`, `version`, `kind`, `description`, `is_active`)، و `ai_capability_assertions.capability_key` به آن ارجاع می‌دهد. افزودن کلید = ردیف جدید با `version` بالاتر، نه `ALTER TYPE`.

### ۴.۱ نگاشت واژگان

| PS1 (محصولی) | واژگان Capability | یادداشت |
|---|---|---|
| `SUMMARY` | `SUMMARIZATION` | `PERSIAN_QUALITY` به‌عنوان الزام کیفیت Profile اضافه می‌شود |
| `SUGGESTED_LABELS` | `CLASSIFICATION` | برچسب‌گذاری = طبقه‌بندی |
| `SUGGESTED_ACTIONS` | `STRUCTURED_OUTPUT` | استخراج عمل از جمله = خروجی ساختاریافته |
| `SEMANTIC_INDEX` | `EMBEDDING_GENERATION` | **Feature → Capability**؛ نام Feature حفظ نمی‌شود |
| `PLANNING` | `GENERAL_REASONING` + `STRUCTURED_OUTPUT` | ترکیب Profile، نه یک کلید |
| `TOOL_CALLING` | `TOOL_CALLING` | یکسان |
| `VISION` | `IMAGE_INPUT` | یکسان‌سازی نام |
| `EMBEDDING` | `EMBEDDING_GENERATION` | ادغام با SEMANTIC_INDEX |

**Profiles اولیه (Seed، غیرفعال تا T2):**

| profile_id | requirements | hard_constraints |
|---|---|---|
| `note_summarization` | `SUMMARIZATION=SUPPORTED`, `PERSIAN_QUALITY≥0.85` | TEXT، `dataClassesAllowed=[PUBLIC,STANDARD]` |
| `quick_capture_parse` | `STRUCTURED_OUTPUT=SUPPORTED`, `LOW_LATENCY` | TEXT، `maxLatencyClass=INTERACTIVE` |
| `semantic_indexing` | `EMBEDDING_GENERATION=SUPPORTED` | TEXT، نیازمند entitlement `BACKGROUND_EXECUTION` |

`PRIVATE_LOCAL_ONLY` در PS1 به `PRIVATE` در سند نگاشت می‌شود، **ولی قید «هرگز Provider خارجی» حفظ می‌شود** — این قید در سند به‌صورت `dataClassesAllowed` بیان شده و ما آن را به `hard_constraints.localOnly = true` برای طبقهٔ PRIVATE تبدیل می‌کنیم تا رفتار امروز عوض نشود.

### ۴.۲ شش تصمیم باز به‌صورت سیاست قابل پیکربندی

هیچ‌کدام از این شش مورد «عدد قطعی» نمی‌گیرد؛ هر کدام یک **ساختار قابل تغییر و نسخه‌دار** می‌گیرد تا بدون مهاجرت جدید قابل تنظیم باشد. اعداد اولیه Seed و غیرتجاری‌اند.

| تصمیم | ساختار | محل تنظیم | پیش‌فرض Seed |
|---|---|---|---|
| آستانهٔ کیفیت و وزن‌های ranking | `ai_capability_profiles.ranking_weights` + `ai_capability_profile_requirements.minimum_score` | هر Profile، نسخه‌دار | وزن‌ها ۰٫۴۵/۰٫۲۰/۰٫۲۰/۰٫۱۵؛ `minimum_score` = NULL (بدون آستانه تا سنجش) |
| انقضای شواهد | `ai_capability_assertions.expires_at` + `ai_registry_settings['evidence.expiry_days']` | هر Assertion + تنظیم سراسری | `expiry_days = NULL` (بدون انقضا تا تعیین سیاست) |
| ماتریس منطقه/سیاست داده | `ai_model_revisions.data_policy` + `region_constraints` + `ai_registry_settings['policy.required_data_properties']` | هر Revision + تنظیم سراسری | برای Provider خارجی **خالی** ⇒ هرگز `VERIFIED` نمی‌شود |
| Health و Circuit Breaker | `ai_provider_health` + `ai_registry_settings['health.*']` | جدول وضعیت + تنظیم سراسری | `degraded_error_rate = NULL`, `open_after_failures = NULL` (خاموش تا تنظیم) |
| نقش‌ها و حد نصاب تأیید | `ai_approval_policies(action, required_role, quorum)` | جدول مستقل از Resolver | `verify_revision → REGISTRY_REVIEWER, quorum 1`؛ `suspend_revision → INCIDENT_RESPONDER, quorum 1` |
| بازآوری قیمت | `ai_pricing_records.effective_from/retrieved_at/source_url` + `ai_registry_settings['pricing.refresh_days']` | هر رکورد + تنظیم سراسری | `refresh_days = NULL` (بدون بازآوری خودکار) |

**قاعده:** `ai_registry_settings` یک جدول کلید/مقدار JSONB با `version` و `updated_by` است. Resolver هرگز مقدار ثابت ندارد؛ اگر کلیدی غایب باشد، رفتار «محافظه‌کارانه» است (مثلاً آستانهٔ نامعلوم ⇒ کاندیدا واجد شرایط نیست)، نه رفتار سهل‌گیرانه.

---

## ۵. طراحی DDL مهاجرت `0008`

### ۵.۱ فهرست تغییرات (همه افزایشی)

```
-- انواع جدید
CREATE TYPE ai_provider_status      AS ENUM ('DRAFT','ACTIVE','SUSPENDED','RETIRED');
CREATE TYPE ai_revision_status      AS ENUM ('DRAFT','TESTING','VERIFIED','SUSPENDED','DEPRECATED','RETIRED');
CREATE TYPE ai_support_level        AS ENUM ('SUPPORTED','PARTIAL','UNSUPPORTED','UNKNOWN');
CREATE TYPE ai_verification_status  AS ENUM ('UNVERIFIED','TESTING','VERIFIED','STALE','REVOKED');
CREATE TYPE ai_funding_source       AS ENUM ('SUBSCRIPTION','BYOK');
CREATE TYPE ai_cost_status          AS ENUM ('PROVIDER_REPORTED','ADAPTER_ESTIMATED','UNKNOWN');
CREATE TYPE ai_health_state         AS ENUM ('HEALTHY','DEGRADED','UNAVAILABLE','UNKNOWN');

-- جدول‌های جدید
ai_model_revisions            (id, model_id, provider_model_identifier, api_compatibility_profile,
                               adapter_id, adapter_contract_version, adapter_version_range,
                               revision_status, context_window, max_output_tokens,
                               supported_modalities, region_constraints, data_policy,
                               rate_limit_profile_id, verified_at, verified_by)
ai_capability_assertions      (id, model_revision_id, capability_key, support_level,
                               verification_status, quality_score, quality_threshold,
                               evaluation_suite_version, evidence_refs, verified_at, expires_at,
                               max_input_tokens, notes)
ai_capability_profiles        (profile_id, profile_version, display_name, hard_constraints,
                               ranking_weights, is_active)
ai_capability_profile_requirements (profile_id, profile_version, capability_key,
                               minimum_support, minimum_score, evaluation_suite)
ai_pricing_records            (id, provider_id, model_revision_id, unit_type, rate, currency,
                               billing_unit, effective_from, effective_to, retrieved_at,
                               source_url, verification_status, verified_by, region, service_mode)
ai_provider_health            (provider_id, model_revision_id, state, observed_at, reason, source)
ai_capability_vocabulary      (key, version, kind, description, is_active)   -- واژگان نسخه‌دار
ai_registry_settings          (key, value, version, updated_by, updated_at)  -- سیاست‌های قابل پیکربندی
ai_approval_policies          (action, required_role, quorum, is_active)     -- مستقل از Resolver

-- ستون‌های جدید روی جدول‌های موجود (بدون DROP)
ai_providers    += status, endpoint_profile_id, supported_regions, documentation_url, terms_evidence
ai_models       += model_family
ai_plans        += is_seed, pricing_status, entitlements, allowed_provider_kinds, quota_timezone
ai_entitlements += funding_source, quota_timezone, quota_timezone_effective_from
ai_model_invocations += model_revision_id, request_id, idempotency_key, workflow_id, task_class,
                        funding_source, adapter_version, retry_count, cached_input_tokens,
                        other_billable_units, currency, pricing_version, cost_status
note_ai_analysis += model_revision_id

-- تغییر نام‌های امن (مقدارها حفظ می‌شوند)
ai_providers.code            -> slug
ai_models.code               -> slug
ai_models.status             -> lifecycle_status
ai_model_invocations.tokens_in  -> input_tokens
ai_model_invocations.tokens_out -> output_tokens
ai_model_invocations.error_code -> error_class
```

### ۵.۲ قیدها و ایندکس‌های جدید

- `ck_ai_revisions_verified`: `revision_status='VERIFIED'` ⇔ `verified_at IS NOT NULL AND verified_by IS NOT NULL`.
- `ck_ai_assertions_verified`: `verification_status='VERIFIED'` ⇔ `verified_at IS NOT NULL`.
- `ck_ai_assertions_score`: `quality_score IS NULL OR quality_score BETWEEN 0 AND 1`.
- `uk_ai_assertions` روی `(model_revision_id, capability_key)`.
- `uk_ai_profile_requirements` روی `(profile_id, profile_version, capability_key)`.
- ایندکس جزئی `idx_ai_revisions_eligible` روی `(model_id) WHERE revision_status='VERIFIED'`.
- ایندکس `idx_ai_assertions_lookup` روی `(capability_key, support_level, verification_status)`.
- `ck_ai_pricing_positive`: `rate >= 0 AND (effective_to IS NULL OR effective_to > effective_from)`.

### ۵.۳ چیزهایی که `0008` **نمی‌کند**

- هیچ `DROP TABLE` / `DROP COLUMN` / `DROP TYPE`.
- هیچ حذف داده‌ای در Backfill.
- هیچ تغییری در رفتار API؛ Resolver قدیمی دست‌نخورده کار می‌کند.

---

## ۶. راهبرد Backfill

یک تراکنش، سه گام، همه idempotent (`ON CONFLICT DO NOTHING` تا اجرای دوباره بی‌خطر باشد):

1. **Revision برای هر مدل:** برای هر ردیف `ai_models` یک `ai_model_revisions` با
   `provider_model_identifier = ai_models.code`، `adapter_id='local-extractive'`،
   `adapter_contract_version='v1'`، `revision_status='VERIFIED'`،
   `verified_by='migration:0008'`، `verified_at=now()`،
   `context_window`/`max_output_tokens` کپی‌شده، `data_policy` با
   `{"retention":"NONE","training_use":false,"regions":["local"]}` (فقط برای Provider محلی — این ادعا برای Provider خارجی **مجاز نیست** و Backfill برای آن‌ها `revision_status='DRAFT'` می‌گذارد).
2. **Assertion برای هر قابلیت:** نگاشت بند ۴ + `verification_status='VERIFIED'` + `evaluation_suite_version='ps1-contract-c1-c9'` + `quality_score=tier/5`.
3. **Pricing:** برای هر مدل، یک `ai_pricing_record` با `rate` از `cost_*_per_1k`، `currency='USD'`، `cost_status='ADAPTER_ESTIMATED'`، `verification_status='VERIFIED'` برای مدل محلی (هزینه صفر قابل اثبات است) و `UNVERIFIED` برای بقیه.

**تضمین‌های پس از Backfill (در همان مهاجرت، به‌صورت `DO $$ ... RAISE EXCEPTION`):**

- `count(ai_models) = count(distinct model_id in ai_model_revisions)`.
- هر `ai_model_capabilities` یک Assertion متناظر دارد.
- هیچ Assertion بدون Revision نیست (FK).
- هیچ Revision `VERIFIED` بدون `verified_by` نیست.

**داده‌های تاریخی:** `note_ai_analysis.model_revision_id` با نگاشت `note_ai_analysis.note_id → ai_model_invocations` پر نمی‌شود (تحلیل‌های قدیمی invocation ندارند)؛ به‌جای حدس، `NULL` می‌ماند و در گزارش «مدل نامشخص» نمایش داده می‌شود. حدس‌زدن مدلِ یک تحلیل قدیمی، تاریخ را جعل می‌کند.

---

## ۷. Adapter جدید و سازگاری با Orchestrator

### ۷.۱ تغییر امضا

| امروز (PS1) | مقصد (قرارداد هنجاری) |
|---|---|
| `invoke(input, {deadline_ms, trace_id})` | `generate(request: GenerationRequest, ctx: AdapterExecutionContext)` |
| `ModelInvocationInput {capability, text, title}` | `messages: NormalizedMessage[]` + `responseFormat` |
| `ModelInvocationResult {output, confidence, usage}` | `GenerationResult {outputText, structuredOutput, toolProposals, finishReason, usage}` |
| — | `stream?()`، `estimateUsage?()`، `healthCheck()`، `normalizeError()` |
| `ModelAdapterError` (۵ کد) | `NormalizedProviderError` با تاکسونومی سند (§۸) |

### ۷.۲ Envelope

`AuthorizedInferenceEnvelope` شامل `requestId`, `idempotencyKey`, `workflowId`, `taskClass`, `userId`, `fundingSource`, `authorizationId`, `consentPolicyVersion`, `dataClass`, `allowedDataPurposes`, `requestedCapabilityProfileId`, `resolvedModelRevisionId`, `deadlineAt`, `maxOutputTokens`, `maxAttempts`, `traceId`.

**مسئولیت ساخت:** Orchestrator. Adapter فقط آن را مصرف می‌کند و **نباید** بتواند `dataClass`، `fundingSource` یا `resolvedModelRevisionId` را تغییر دهد (invariant ۲ و ۵ سند).

### ۷.۳ نگاشت Contract Suite فعلی به مجموعهٔ سند

| PS1 | سند (§۱۲) | وضعیت |
|---|---|---|
| C1 قابلیت صادق | Capability truth | حفظ و تعمیم به `capability_key` |
| C2 بدون fetch برای محلی | Security | حفظ |
| C3 قطعیت | Compatibility | حفظ |
| C4 مصرف صادق | Response mapping / Usage | حفظ + گسترش به `NormalizedUsage` |
| C5 confidence در بازه | Response mapping | حفظ (به `structuredOutput` منتقل می‌شود) |
| C6 پنجره | Limits | حفظ |
| C7 deadline | Limits | حفظ + `deadlineAt` مطلق |
| C8 خطای typed | Error mapping | **بازنویسی** به تاکسونومی سند |
| C9 ورودی خالی | Limits | حفظ |
| — | Request mapping، Streaming، Idempotency، Observability | **افزودن** (۵ گروه جدید) |

### ۷.۴ سازگاری Orchestrator

`AiOrchestratorService.run` امروز: `resolve → invoke → record`. مقصد:

```
buildEnvelope → resolver.resolve(profile, context) → gateway.generate(envelope)
  → validateOutput (untrusted) → reconcileUsage(reservation, reported)
  → recordLedger → return
```

سه تغییر رفتاری که باید تست شوند:
1. **Reservation قبل از فراخوانی** (Cost Model §۶): رزرو سهمیه/بودجه اتمیک، آزادسازی مانده پس از reconcile.
2. **Pin در طول retry:** Revision انتخاب‌شده برای کل درخواست منطقی قفل می‌شود؛ fallback فقط با تصمیم صریح مجاز است.
3. **خروجی Provider نامطمئن است:** قبل از بازگشت به Workflow اعتبارسنجی می‌شود؛ Tool Proposal اجرا نمی‌شود، فقط پیشنهاد است.

---

## ۸. دورهٔ گذار و حذف تدریجی

### ۸.۱ فاز T0 — آماده‌سازی (بدون تغییر رفتار)
- rebase شاخهٔ PS1 روی شاخهٔ اسناد (برای دریافت اصلاح recovery).
- `0008` اعمال می‌شود؛ Resolver قدیمی همچنان از `ai_routing_rules` می‌خواند.
- تست parity نوشته می‌شود ولی هنوز gate نیست.

### ۸.۲ فاز T1 — نوشتن دوگانه
- Orchestrator هم `model_id` و هم `model_revision_id` را در Ledger می‌نویسد.
- Assertionهای جدید فقط خوانده می‌شوند (dry-run) و با انتخاب Resolver قدیمی مقایسه می‌شوند؛ اختلاف‌ها لاگ می‌شوند، رفتار عوض نمی‌شود.

### ۸.۳ فاز T2 — Resolver جدید فعال
- `ModelResolverServiceV2` با Profile کار می‌کند؛ `ai_routing_rules` فقط برای parity خوانده می‌شود.
- شرط عبور: ۱۰۰٪ هم‌ارزی انتخاب مدل روی کاتالوگ فعلی + همهٔ تست‌های پذیرش بند ۱۰.
- Adapter جدید (`ProviderAdapter`) در کنار Adapter قدیمی ثبت می‌شود؛ `local-extractive` هر دو را دارد.

### ۸.۴ فاز T3 — حذف تدریجی (مهاجرت `0010`)

**اسکریپت Rollback به‌تنهایی تضمین ایمنی نیست.** پیش‌شرط‌های `0010` صریح‌اند:

| پیش‌شرط | معیار قابل سنجش |
|---|---|
| پایداری T2 | دست‌کم یک دورهٔ کامل بدون اختلاف parity و بدون رگرسیون Ledger |
| نسخهٔ پشتیبان | `scripts/backup-db.sh` با `.sha256` و **اثبات بازیابی** (`scripts/backup-drill.sh`) روی همان نسخه |
| معیار نگهداری داده | `ai_model_invocations` و `note_ai_analysis` هرگز حذف نمی‌شوند؛ فقط ستون‌های تکراری |
| قابلیت بازیابی | `scripts/rollback-0010.sh` روی یک کپی از دیتابیس تولیدی آزموده شده و زمان بازیابی ثبت شده |
| شرط توقف | اگر در پنجرهٔ مهاجرت هر یک از این‌ها رخ دهد، مهاجرت متوقف و بازگردانی می‌شود: خطای FK، اختلاف تعداد ردیف Ledger، یا نبود نسخهٔ پشتیبان معتبر |

اجرای `0010` بدون این پنج مورد **مجاز نیست**، حتی اگر CI سبز باشد.
- حذف `ai_routing_rules`، `ai_model_capabilities`، ستون‌های تکراری (`is_enabled`, `base_url`, `cost_*`, `tokens_in/out`, `error_code`, `cost_usd`).
- حذف `ModelAdapter` قدیمی و `LocalExtractiveAdapter` نسخهٔ PS1.
- `0010` تنها مهاجرت مخرب این مسیر است و اسکریپت `scripts/rollback-0010.sh` همراه آن می‌آید. (`0009` به outbox ممیزی اختصاص یافت.)

---

## ۹. طرح تست

| گروه | تست | معیار |
|---|---|---|
| Migration | `0001..0008` روی پایگاه دادهٔ تازه | بدون خطا؛ همهٔ تضمین‌های بند ۶ برقرار |
| Migration | اجرای دوبارهٔ `0008` (idempotency) | بدون خطا؛ تعداد ردیف‌ها تغییر نمی‌کند |
| Migration | هر `ai_models` یک Revision دارد | `count` برابر |
| Rollback | بازگردانی از dump + حذف جدول‌های `0008` | داده‌های PS1 سالم؛ API قدیمی کار می‌کند |
| Parity | انتخاب مدل قدیم vs جدید روی ۹ قاعدهٔ فعلی | ۱۰۰٪ یکسان |
| Parity | انتخاب مدل با کاتالوگ مصنوعی (۱۰ مدل، ۳ Provider) | یکسان یا اختلاف مستند |
| Entitlement | سهمیهٔ صفر → ۴۲۹؛ قابلیت بیرون از پلن → ۴۰۳ | همان رفتار امروز |
| Entitlement | سهمیه بر تقویم محلی؛ تغییر منطقه سهمیهٔ مجدد نمی‌دهد | تست واحد + integration |
| Privacy | `PRIVATE` هرگز به Provider خارجی نمی‌رسد | تست واحد + پروب زنده |
| Privacy | Assertion `STALE` الزام سخت را رد می‌کند | تست واحد |
| Adapter | Contract Suite جدید (۱۴ گروه سند) | همه پاس |
| Adapter | `normalizeError` برای ۷ کلاس خطا | نگاشت درست |
| E2E | مسیر تحلیل Note از UI تا Ledger | ۲۰۱ + ردیف Ledger با `model_revision_id` |
| E2E | نمایش سه‌سطحی مدل (تصمیم ۴) | عناصر UI موجود |
| Security | هیچ API Key یا متن Note در Ledger/Audit | پروب + بازرسی ستون‌ها |

---

## ۱۰. معیارهای پذیرش پیش از Merge

1. `0008` روی پایگاه دادهٔ تازه و روی پایگاه دادهٔ موجود (با دادهٔ PS1) بدون خطا اعمال می‌شود.
2. Backfill همهٔ تضمین‌های بند ۶ را برقرار می‌کند و idempotent است.
3. تست parity انتخاب مدل ۱۰۰٪ پاس است.
4. Contract Suite جدید (۱۴ گروه) پاس است؛ هیچ Adapterی بدون آن `VERIFIED` نمی‌شود.
5. typecheck، unit، e2e، smoke، edge probes، PS1 probes، Playwright — همه سبز.
6. `prisma migrate diff` برای جدول‌های جدید تمیز است.
7. هیچ مسیری وجود ندارد که Adapter از Privacy/Entitlement/Audit/Tool Registry عبور کند (Acceptance §۱۴ سند Adapter).
8. هیچ ستون یا جدولی در `0008` حذف نشده است.
9. مستند `12_IMPLEMENTATION/PS1_Model_Registry_Audit_and_Data_Model_v1.0.md` با مدل مرجع هم‌راستا شده و بخش «تصمیم‌های باز» آن بسته شده است.
10. CI سبز روی PR؛ Merge به `main` تصمیم جداگانهٔ شماست.

### ۱۰.۱ شروط هفت‌گانهٔ تأیید `0008` و تست متناظر

| # | شرط | تست |
|---|---|---|
| ۱ | Idempotency: اجرای دوبارهٔ Backfill رکورد تکراری یا وضعیت متناقض نمی‌سازد | `scripts/test-migration-0008.mjs` — بخش «backfill re-run»: تعداد Revision/Assertion/Pricing پس از اجرای دوم تغییر نمی‌کند |
| ۲ | Data preservation: تعداد و شناسهٔ رکوردهای قدیمی قبل/بعد قابل مقایسه است | همان اسکریپت — snapshot شناسه‌ها قبل از `0008` و مقایسهٔ مجموعه‌ای بعد از آن |
| ۳ | Historical integrity: تحلیل‌های قدیمی `model_revision_id = NULL` می‌مانند | همان اسکریپت — هیچ `UPDATE` روی `note_ai_analysis` انجام نمی‌شود و شمارش `NOT NULL` صفر است |
| ۴ | Provider isolation: هیچ مسیر اجرایی Provider خارجی تأییدنشده را انتخاب نمی‌کند | تست واحد Resolver + پروب زنده: Revision خارجی `DRAFT` هرگز کاندیدا نمی‌شود |
| ۵ | Compatibility: Resolver قدیمی تا Parity Gate قابل بازگشت است | `AI_REGISTRY_V2_ENABLED=false` کل مسیر قدیمی را برمی‌گرداند؛ تست parity هر دو را مقایسه می‌کند |
| ۶ | Rollback safety: Rollback سابقهٔ مصرف و تحلیل‌ها را از بین نمی‌برد | `scripts/rollback-0008.sql` + تست: تعداد ردیف `ai_model_invocations` و `note_ai_analysis` قبل و بعد یکسان |
| ۷ | No real provider: فقط Provider محلی و Adapter آزمایشی | هیچ ردیف `EXTERNAL` با `VERIFIED` در Seed نیست؛ تست بازرسی کاتالوگ |

---

## ۱۱. ریسک‌ها و تصمیم‌های باز باقی‌مانده

| ریسک | اثر | کاهش |
|---|---|---|
| دو منبع حقیقت در T1/T2 (rules و profiles) | انتخاب متفاوت مدل | parity gate + لاگ اختلاف |
| Backfill ادعای `data_policy` برای Provider خارجی | ادعای نادرست حریم خصوصی | فقط Provider محلی `VERIFIED`؛ بقیه `DRAFT` |
| `note_ai_analysis` قدیمی بدون Revision | نمایش «مدل نامشخص» | پذیرفته‌شده؛ حدس نمی‌زنیم |
| حذف `ai_routing_rules` زودهنگام | شکستن Resolver قدیمی | `0010` جداگانه با پیش‌شرط T2 |
| افزودن `EMBEDDING_GENERATION` به واژگان | واژگان سند ناقص است | تغییر نسخه‌دار واژگان (Registry Spec §۳.۴) |

**تصمیم‌های باز که همچنان نیازمند شماست** (از Registry Spec §۱۳ و این سند):
1. آستانه‌های عددی کیفیت (`PERSIAN_QUALITY ≥ ?`) و وزن‌های ranking.
2. دورهٔ انقضای شواهد (`expires_at`) برای هر قابلیت.
3. ماتریس پذیرش منطقه/سیاست داده.
4. آستانه‌های health و circuit breaker.
5. نقش‌های مدیر و حد نصاب تأیید برای `verifyRevision`/`suspendRevision`.
6. فرکانس بازآوری قیمت و مالک مالی آن.
7. آیا `EMBEDDING_GENERATION` به واژگان اضافه شود یا `SEMANTIC_INDEX` حفظ شود.

---

## ۱۲. وضعیت پیاده‌سازی (به‌روزرسانی همین سند)

`0008` نوشته و اعمال شد؛ Resolver جدید پشت پرچم آمد. آنچه واقعاً ساخته شد:

| جزء | فایل | وضعیت |
|---|---|---|
| مهاجرت `0008` | `backend/prisma/migrations/0008_ps1_model_revisions/migration.sql` | اعمال‌شده؛ صفر عملیات مخرب |
| Backfill مستقل و idempotent | `scripts/backfill-ps1-revisions.sql` | دوبار اجرا شد؛ بدون تکرار |
| Rollback | `scripts/rollback-0008.sql` | سابقهٔ مصرف و تحلیل‌ها دست‌نخورده |
| تست مهاجرت | `scripts/test-migration-0008.mjs` | ۲۶ بررسی، همه پاس |
| هستهٔ انتخاب Revision | `backend/src/ai/registry/resolver.v2.ts` | pure، ۲۹ تست |
| Resolver V2 | `backend/src/ai/registry/resolver-v2.service.ts` | پشت `AI_REGISTRY_V2_ENABLED` (پیش‌فرض خاموش) |
| Parity Gate | `backend/test/app.e2e-spec.ts` | ۳ قابلیت × ۳ طبقهٔ داده، ۱۰۰٪ یکسان |

### ۱۲.۱ تصمیم‌هایی که در حین پیاده‌سازی گرفته شد

1. **ستون‌ها تغییر نام ندادند.** `code`, `status`, `tokens_in/out`, `error_code` دست‌نخورده ماندند تا شرط «Resolver قدیمی قابل بازگشت» با هزینهٔ صفر برقرار باشد؛ نام‌گذاری مقصد در `0010` انجام می‌شود. این انحراف از بند ۳ سند است و آگاهانه است.
2. **`ai_provider_health.model_revision_id` اجباری شد**، چون بخشی از کلید اصلی است؛ سلامت همیشه برای یک Revision مشاهده می‌شود، نه برای یک Provider به‌طور کلی.
3. **`is_active` پروفایل‌ها `true` است.** معنای آن «این نسخهٔ پروفایل قابل استفاده است» است، نه «قابلیت روشن است». گیت روشن‌کردن، پرچم `AI_REGISTRY_V2_ENABLED` است. اگر `is_active=false` می‌ماند، Resolver جدید هیچ پروفایلی پیدا نمی‌کرد.
4. **`dataClassesAllowed` در Resolver اعمال می‌شود** و `PRIVATE_LOCAL_ONLY` هم در پروفایل‌های Seed مجاز است؛ در غیر این صورت Parity با مسیر فعلی می‌شکست. قید «هرگز Provider خارجی» جداگانه و سخت‌گیرانه‌تر اعمال می‌شود.
5. **هزینه در امتیاز جمع نمی‌شود.** ابتدا به‌صورت جریمهٔ ۰٫۲ در یک عدد جمع می‌شد و باعث می‌شد مدل ارزان‌تر با کیفیت کمتر برنده شود؛ اکنون مرتب‌سازی سه‌مرحله‌ای است: کیفیت → هزینه → محلی‌بودن → شناسه. هزینهٔ نامعلوم آخر صف می‌ایستد، نه صفر.
6. **`ai_model_invocations` اکنون `model_revision_id` را می‌نویسد** (وقتی Resolver آن را بداند) به‌همراه `funding_source`, `adapter_version`, `cost_status`. با پرچم روشن، ردیف زنده این را نشان داد؛ با پرچم خاموش، `NULL` می‌ماند — که خودش گواهی است بر اینکه کدام مسیر پاسخ داده.

### ۱۲.۲ آنچه هنوز انجام نشده (و عمداً)

- Envelope کامل Adapter (`fundingSource`, `idempotencyKey`, `workflowId`, streaming, cancellation) — PS2.
- `ai_approval_policies` جدول دارد ولی هیچ endpointی آن را اعمال نمی‌کند.
- `ai_provider_health` جدول دارد ولی هیچ probeی آن را پر نمی‌کند.
- بازنشستگی Resolver قدیمی و `0010` — مشروط به پنج پیش‌شرط بند ۸.۴.

## ۱۳. گام بعدی

با تأیید این سند: نوشتن `0008_ps1_model_revisions/migration.sql` + تست‌های Migration، سپس `ModelResolverServiceV2` پشت پرچم و تست parity. هیچ Provider واقعی در این مسیر انتخاب یا متصل نمی‌شود.
