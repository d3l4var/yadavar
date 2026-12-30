# یادداشت‌های انتشار v0.43.0 — «پایش و کمینه‌سازی دسترسی»

**تاریخ:** 2026-12-30
**PRها:** #191، #192، #193، #197، #199، #200، #201
**CI:** هر چهار جاب روی `main` سبز — Backend (typecheck/unit/e2e) · Frontend (typecheck/build) · Agent (AX probes) · Playwright (کل مجموعه)
**نسخهٔ مستقر:** `0.43.0` روی کانتینر `yadavar` (`/srv/yadavar`)
**مایگریشن تازه:** `0030_drop_dormant_tables` (۳۱ = ۳۱ در ledger)

---

## ۱. خلاصه

این نسخه سه چیز را تمام می‌کند: **پایش** (Jobهای پس‌زمینه و وضعیت وابستگی‌ها و تازگی
پشتیبان از `/metrics` دیده می‌شوند)، **کمینه‌سازی دسترسی** (چهار نقش دیتابیس جدا شد و
نقش runtime دیگر DDL ندارد)، و **اثبات هستهٔ تجربه** (سفر کامل یک وظیفه از ثبت تا مرور
روزانه به‌صورت یک سناریوی Playwright، در هر سه زبان fa/en/ar). در کنارش رجیستری
چهاروضعیتی قابلیت‌ها اضافه شد و سه جدول بدون خواننده/نویسنده حذف صریح شدند.

---

## ۲. تغییرات برجسته

### ۲.۱ — پایش Jobهای پس‌زمینه (#192، بخشی از #182)
- `yadavar_scheduler_job_runs_total{job,outcome}` (ran/skipped/failed)،
  `yadavar_scheduler_job_duration_seconds{job}`،
  `yadavar_scheduler_last_success_timestamp_seconds{job}` و
  `yadavar_notification_dispatch_delay_seconds{type}`.
- `GET /internal/scheduler/status` (همان گارد توکن): آخرین اجرای هر Job (۷ روز در Redis)
  و اینکه قفلش هنوز گرفته شده یا نه — اجرایی که وسط sweep متوقف شده.
- `scripts/probe-scheduler.mjs`: ۲۱ probe زنده شامل drill قفل جامانده و بازیابی.

### ۲.۲ — وضعیت وابستگی‌ها و تازگی پشتیبان (#197، ادامهٔ #182)
- `yadavar_dependency_up{name="postgres"|"redis"}` در زمان scrape.
- `yadavar_backup_last_success_timestamp_seconds`، `..._failure_...` و
  `..._drill_timestamp_seconds{result}` از کلیدهایی که `backup-db.sh` و
  `backup-drill.sh` در Redis می‌نویسند.
- `scripts/probe-ops.mjs`: ۱۰ probe (تازگی پشتیبان ≤ ۲۶ ساعت، تمرین بازیابی ≤ ۸ روز).

### ۲.۳ — سفر هستهٔ تجربه (#193، #199 — بستن #183)
- `frontend/e2e/core-journey.spec.ts`: ثبت سریع با `Ctrl+K` → خردکردن به دو گام →
  زمان‌بندی در تقویم → شروع با Assist → وقفه (`PAUSED`) → ادامه (`RESUMED`) → تکمیل →
  مرور روزانه؛ تاریخچهٔ اجرا `STARTED, PAUSED, RESUMED, COMPLETED`.
- صفحهٔ «امروز» کارت اقدام بعدی را با همان وظیفه نشان می‌دهد؛ entry تمام‌روز قدیمی در
  `/calendar/goals` به‌عنوان Goal برمی‌گردد؛ گیت UI هر هفت صفحه را در fa/en/ar می‌راند.

### ۲.۴ — تفکیک نقش‌های دیتابیس و جدول‌های خاموش (#201، بندهای ۴ و ۶ از #179)
- `yadavar_migrate` مالک schema (تنها نقش DDL)، `yadavar` فقط DML بدون `CREATE`/`CREATEDB`،
  `yadavar_backup` فقط `SELECT`، `yadavar_ops` فقط `CREATE/DROP DATABASE`.
  `scripts/db-roles-split.sh` + `scripts/check-db-roles.sh` (۱۳/۱۳).
- مایگریشن `0030_drop_dormant_tables`: حذف `discovery_ingestion_logs`،
  `recurring_task_instances`، `schedules` (بدون خواننده/نویسنده/مدل Prisma).
- `npm audit --omit=dev` صفر روی هر دو اپ.

### ۲.۵ — رجیستری وضعیت قابلیت‌ها (#200 — بستن #181)
- `12_IMPLEMENTATION/CAPABILITY_STATUS_REGISTRY_v1.0.md`: چهار حالت مستقل
  PLANNED → IMPLEMENTED → VERIFIED → RELEASED با شاهد اجراشدنی برای هر ردیف.

### ۲.۶ — اسکریپت‌ها و هارنس تست (#191، #201)
- `probe-ranking`، `scenario-audit` و `seed-demo` با قرارداد جدید چرخهٔ عمر هم‌راستا شدند.
- `probe-ps1-registry` رمز را از `backend/.env` می‌خواند (بدون نیاز به export دستی).
- هارنس Playwright: timeout ۹۰ ثانیه و پیروی از `Retry-After` در `registerAccount`
  (محدودیت نرخ `/auth/*` دیگر دو spec را در `beforeAll` نمی‌اندازد).

---

## ۳. شمارنده‌های اندازه‌گیری‌شده در این نسخه

| سنجه | مقدار |
|---|---|
| unit | ۱۴۴۳ تست / ۹۶ suite (همچنین با `TZ=Asia/Hong_Kong`) |
| e2e (PostgreSQL/Redis واقعی) | ۲۳۳ تست / ۷ suite |
| Playwright | ۱۸۳ تست / ۴۹ فایل |
| i18n | ۱۲۳۱ کلید × ۳ زبان |
| OpenAPI | ۲۱۶ عملیات مستند · ۰ شکاف |
| schema | ۷۲ جدول · ۶۴ ENUM · ۳۱ مایگریشن (آخرین `0030_drop_dormant_tables`) |
| smoke / edge / recovery | ۱۰۸/۱۰۸ · ۵۴/۵۴ · ۵۰/۵۰ |
| probe-scheduler / probe-ops / check-db-roles | ۲۱/۲۱ · ۱۰/۱۰ · ۱۳/۱۳ |

---

## ۴. ارتقا از 0.42.0

- `sudo bash scripts/db-roles-split.sh` (یک‌بار؛ نقش‌ها را می‌سازد و `MIGRATION_DATABASE_URL` را در `backend/.env` و `BACKUP_PG*` را در `/etc/yadavar/ops.env` می‌نویسد).
- `set -a && . backend/.env && set +a && bash scripts/migrate.sh` (مایگریشن `0030_drop_dormant_tables`).
- `bash scripts/deploy-local.sh` (build هر دو اپ + restart سرویس).
- `sudo bash scripts/check-db-roles.sh` باید `DB ROLES OK` بدهد؛ `/health` باید `"version":"0.43.0"` گزارش کند.

---

## ۵. باقی‌مانده (تصمیم مالک)

- #179 — سه بند بیرونی G1: بازبینی امنیتی مستقل Auth/OAuth/CalDAV/Webhook، سازگاری ICS با Google/Apple واقعی، آزمون نفوذ مستقل. (بندهای اسکریپتی بسته شدند.)
- #123 — ارزیابی روند توسعه.
- Draftهای #108/#111.
