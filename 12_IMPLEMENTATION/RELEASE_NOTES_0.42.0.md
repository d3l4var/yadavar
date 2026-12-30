# یادداشت‌های انتشار v0.42.0 — «تثبیت»: چرخهٔ عمر وظیفه، تقویم منطقه‌ای، اتمیک‌سازی زمان‌بندی

**تاریخ:** 2026-12-30
**PRها:** #169، #170، #171، #172 (superset #176)، #175، #184، #185، #186، #187، #188، #189
**CI:** هر چهار جاب روی `main` سبز — Backend (typecheck/unit/e2e) · Frontend (typecheck/build) · Agent (AX probes) · Playwright (کل مجموعه)
**نسخهٔ مستقر:** `0.42.0` روی کانتینر `yadavar` (`/srv/yadavar`)
**مایگریشن تازه:** `0029_task_schedule_link_unique` (۳۰ = ۳۰ در ledger)

---

## ۱. خلاصه

از `0.36.0` تا این نسخه، سه محور پیش رفت: **تاریخچهٔ اجرا** (هر تغییر وضعیت وظیفه از یک
هستهٔ مشترک می‌گذرد و رویدادش ثبت می‌شود)، **زمان‌بندی اتمیک** (وظیفه و بلوک تقویم در یک
تراکنش با قفل ردیف و قید یگانیگی پیوند)، و **تقویم در منطقهٔ زمانی خودِ تقویم** (روزهای
۲۳/۲۵ ساعتهٔ DST و پرش نیمه‌شب). در کنارش شروع/ادامهٔ کمکی وظیفه (F08) اتمیک و گارددار
شد، شمارنده‌های مستندات با اندازه‌گیری همگام شدند و گزارش ممیزی محصول و نقشهٔ راه
توسعه اضافه شد. نسخه‌های ۰٫۳۷ تا ۰٫۴۱ که پیش‌تر بدون یادداشت تغییرات و تگ ادغام شده
بودند در `CHANGELOG.md` ثبت و با همین نسخه منتشر می‌شوند.

---

## ۲. تغییرات برجسته

### ۲.۱ — چرخهٔ عمر وظیفه (#187)
- `backend/src/tasks/task-lifecycle.ts`: `executionEventFor` (نگاشت گذار وضعیت → رویداد
  اجرا) و `transitionLifecycle` (فیلتر مالکیت → `SELECT … FOR UPDATE` به ترتیب شناسه →
  `updateMany` با شرط `status = وضعیت خوانده‌شده` → یک رویداد برای هر تغییر واقعی).
- همهٔ نویسندگان وضعیت به آن وصل شدند: `start`، `complete`، `bulk`، `schedule`،
  `unschedule`، `startFromAssist`، `update`، ابزارهای عامل، حذف بلوک تقویم و `drop`
  مرور روزانه. جابه‌جایی بی‌تغییر نه می‌نویسد نه رویداد می‌سازد؛ رویداد دامنه فقط پس از
  commit منتشر می‌شود.
- `bulk` یک تراکنش با قفل ردیف برای هر وظیفه است؛ `affected` فقط تغییرات واقعی را
  می‌شمارد.
- `PATCH /tasks/:id` وضعیت‌های دارای مسیر اختصاصی (`IN_PROGRESS`، `COMPLETED`،
  `SCHEDULED`) را با ۴۰۰ رد می‌کند؛ `BLOCKED`/`STUCK`/`CANCELED`/`ARCHIVED` مجازند و از
  همان گذار با رویداد می‌گذرند.

### ۲.۲ — اتمیک‌سازی زمان‌بندی (#188، issue #178)
- `CalendarService.createEntryWithClient/updateEntryWithClient/deleteEntryWithClient`:
  هستهٔ تراکنشی روی client ارسالی.
- `TasksService.schedule/unschedule`: یک تراکنش با قفل ردیف وظیفه؛ بلوک، back-pointer،
  حذف بلوک قبلی، slot و گذار وضعیت با هم commit یا rollback می‌شوند.
- مایگریشن `0029_task_schedule_link_unique`: ایندکس یکتای جزئی
  `uk_calendar_entries_source_entity` روی `(source_entity_type, source_entity_id)` برای
  ردیف‌های زنده + پاک‌کردن slotهای یتیم (۱ مورد در دادهٔ زنده).
- `scripts/audit-schedule-links.mjs` (`--check`) برای گزارش `orphan_block` / `orphan_slot`
  / `duplicate` / `foreign_block`.

### ۲.۳ — شروع/ادامهٔ کمکی وظیفه (F08) (#175، #186)
- `GET /tasks/:id/start-assist` و `GET /tasks/:id/continue-assist` با یک resolver مشترک؛
  `POST /tasks/:id/assist/start` وضعیت را شروع/ادامه می‌دهد و گام انتخاب‌شده را در
  تاریخچهٔ اجرا ثبت می‌کند؛ micro-start فقط با تأیید صریح ذخیره می‌شود.
- گارد مسیر ادامه: قفل ردیف + رد ۴۰۹ وقتی آخرین رویداد اجرا همان گام در حال اجرا را
  نشان دهد؛ `PAUSED` یا نبود سابقه مسیر را باز می‌کند.
- کارت Assist برای وظایف `BLOCKED`/`CANCELED`/`ARCHIVED` نمایش داده نمی‌شود.

### ۲.۴ — تقویم در منطقهٔ زمانی تقویم (#172، superset #176)
- `calendars.timezone` مرجع bucketها و مرزهای بازهٔ ماه/فصل/سال؛ fallback به
  `users.timezone` و سپس `Asia/Tehran`؛ پاسخ API مقدار مؤثر و منبع fallback را برمی‌گرداند.
- `/calendar/summary` و `/calendar/goals` از یک resolver مشترک با `calendar_id` استفاده
  می‌کنند؛ بازه‌ها نیمه‌باز `[start, end)`؛ روزهای ۲۳/۲۵ ساعتهٔ DST و پرش نیمه‌شب درست
  محاسبه می‌شوند.

### ۲.۵ — برنامه‌ریزی و پروفایل لیبل (#169، #170، #171)
- افق «ماه» برنامه‌ریزی ۳۰ روز (سقف ۳۱) را پوشش می‌دهد.
- وضعیت ذخیره‌نشدهٔ ویرایشگر پروفایل ساختاریافته بین لیبل‌ها ایزوله است.
- ذخیرهٔ هم‌زمان پروفایل با CAS و پاسخ ۴۰۹ از lost update جلوگیری می‌کند.

### ۲.۶ — کیفیت و مستندات (#184، #185، #189)
- تست‌های تاریخ از منطقهٔ زمانی ماشین مستقل شدند؛ CI سوئیت واحد را یک بار دیگر با
  `TZ=Asia/Hong_Kong` اجرا می‌کند.
- گزارش ممیزی محصول و نقشهٔ راه توسعه:
  `12_IMPLEMENTATION/PRODUCT_TECHNICAL_AUDIT_2026-12-30.md`،
  `12_IMPLEMENTATION/MASTER_DEVELOPMENT_ROADMAP_v1.0.md`.
- شواهد e2e برای یکپارچگی تاریخچهٔ اجرا در همهٔ مسیرهای شروع (#189): مسابقهٔ `/start` و
  `/assist/start` → یک `STARTED`، Continue Assist پس از شروع از فهرست، سازگاری
  `/planning/patterns`، rollback تکمیل.

---

## ۳. شمارنده‌های اندازه‌گیری‌شده در این نسخه

| سنجه | مقدار |
|---|---|
| unit | ۱۴۳۴ تست / ۹۵ suite |
| e2e (PostgreSQL/Redis واقعی) | ۲۳۳ تست / ۷ suite |
| Playwright | ۱۷۴ تست / ۴۸ فایل |
| i18n | ۱۲۳۱ کلید × ۳ زبان |
| OpenAPI | ۲۱۵ مسیر سرویس · ۲۱۶ عملیات مستند · ۰ شکاف |
| schema | ۷۵ جدول · ۶۴ ENUM · ۳۰ مایگریشن (آخرین `0029_task_schedule_link_unique`) |
| smoke / edge / recovery | ۱۰۸/۱۰۸ · ۵۴/۵۴ · ۵۰/۵۰ |

---

## ۴. ارتقا از 0.36.0

- `bash scripts/migrate.sh` (مایگریشن `0029_task_schedule_link_unique`).
- `bash scripts/deploy-local.sh` (build هر دو اپ + restart سرویس).
- `node scripts/audit-schedule-links.mjs --check` باید `SCHEDULE LINKS OK` بدهد.
- `/health` باید `"version":"0.42.0"` گزارش کند.

---

## ۵. باقی‌مانده (تصمیم مالک)

- #179 — بستن G1 (بازبینی امنیتی مستقل Auth/OAuth/CalDAV/Webhook و آزمون نفوذ مستقل).
- #181 — رجیستری چهاروضعیتی وضعیت قابلیت‌ها (PLANNED → IMPLEMENTED → VERIFIED → RELEASED).
- #182 — پایداری Jobهای پس‌زمینه و شاخص‌های عملیاتی.
- #183 — سناریوی سرتاسری Playwright هستهٔ تجربه.
- Draftهای #108/#111.
