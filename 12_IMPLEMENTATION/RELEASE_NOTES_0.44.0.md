# یادداشت‌های انتشار v0.44.0 — «مرحلهٔ سهٔ ADHD، مقایسه و واگرد»

**تاریخ:** 2026-12-31
**PRها:** #204، #205، #206، #207، #208، #209، #210، #211، #212
**CI:** هر چهار جاب روی `main` سبز — Backend (typecheck/unit/e2e) · Frontend (typecheck/build) · Agent (AX probes) · Playwright (کل مجموعه)
**نسخهٔ مستقر:** `0.44.0` روی کانتینر `yadavar` (`/srv/yadavar`)
**مایگریشن تازه:** ندارد (۳۱ = ۳۱ در ledger؛ آخرین: `0030_drop_dormant_tables`)

---

## ۱. خلاصه

این نسخه **مرحلهٔ سهٔ نقشهٔ راه** (تجربهٔ اختصاصی ADHD) را کامل می‌کند و دو قابلیت
«جزئی» مرحلهٔ دو را می‌بندد:

- **A-009 Learning Center** — درس کوتاه در لحظهٔ نیاز، انتخاب‌شده از سیگنال‌های واقعی امروز.
- **A-010 Re-entry Flow** — بازگشت بدون شرم پس از روزهای غیبت.
- **A-011 Overload Detection** — سیستم خودش بار اضافه نمی‌سازد؛ می‌گوید.
- **A-012 Adaptive Silence** — یادآورها وقتی خوانده نمی‌شوند، خودشان ساکت می‌شوند.
- **C-008 Compare Plans** — برنامه‌ریزی جعبهٔ سیاه نیست: روش‌ها کنار هم.
- **C-010 Calendar Undo** — هر جابه‌جایی بلوک راه برگشت دارد.
- **AI-011 Feedback loop** — بازخورد کاربر وزن‌های رتبه‌بندی را برای خودش تنظیم می‌کند.
- **W12** — اثبات اینکه counsel واقعاً از پایگاه دانش می‌خواند (و وقتی مدخلی نیست، نمی‌خواند).

---

## ۲. تغییرات برجسته

### ۲.۱ — A-009 Learning Center (#207)
- `GET /learning/lessons` (`backend/src/learning`): حداکثر دو درس از روی نوع‌های اختلال،
  انرژی چک‌این و تعداد کارهای باز. حساب تازه (کمتر از سه کار باز) درس «از کجا شروع
  کنم؟» می‌گیرد؛ روز بی‌سیگنال فهرست خالی است.
- کارت «آموزش کوتاه» در صفحهٔ امروز (`learning-card`، `learning-lesson-<topic>`،
  `learning-action-<topic>`، `learning-dismiss`)، «فعلاً نه» برای همان روز.
- کلیدهای `learning.*` در fa/en/ar؛ `learning.lessons.` در `DYNAMIC_PREFIXES` گیت i18n.

### ۲.۲ — A-010 Re-entry Flow (#204)
- `GET /planning/reentry`: پس از ≥۳ روز غیبت با کار باز، سه کار کوچک پیشنهاد می‌شود؛
  بدون شمارندهٔ عقب‌افتاده. **یادداشت روزانهٔ خودکار فعالیت حساب نمی‌شود** (وگرنه هر
  بازدید «امروز» شمارنده را صفر می‌کرد).
- کارت «خوش برگشتی» بالای «اقدام‌های بعدی»؛ قابل رد کردن برای همان روز.

### ۲.۳ — A-011 Overload Detection (#206)
- نوع تازهٔ `OVERLOAD` در `detectDisruptions`: دقیقه‌های کار زمان‌بندی‌شدهٔ امروز در
  برابر `checkin.minutes_available` (یا ظرفیت تطبیقی)، شدت `high` در ≥۱٫۵ برابر.
- `disruption.overload` در fa/en/ar؛ `OVERLOAD` در enum و توضیح OpenAPI.

### ۲.۴ — A-012 Adaptive Silence (#205)
- `isAdaptiveSilence`: ≥۳ پیشنهاد خوانده‌نشده در ۷ روز و آخرین ارسال <۷۲ ساعت پیش →
  سکوت proactive (دلیل `ADAPTIVE_SILENCE` پیش از سقف روزانه). خواندن یکی سکوت را
  برمی‌دارد؛ پس از ۷۲ ساعت یک تلاش دوباره.

### ۲.۵ — C-008 Compare Plans (#209)
- `POST /planning/compare`: یک عکس‌برداری از امروز (پنجره‌های آزاد، کارهای
  رتبه‌بندی‌شده، تخمین یادگیرنده) با هر روش درخواستی شکل می‌گیرد؛ خروجی
  `scheduled_count`/`scheduled_minutes`/`skipped_count`/`items`/`skipped`. بدون ذخیره.
- کارت «مقایسهٔ روش‌ها» در تب برنامه‌ریزی تنظیمات.

### ۲.۶ — C-010 Calendar Undo (#208)
- `POST /calendar/entries/:id/undo`: بازگردانی از `previous_state` تاریخچه با قفل ردیف،
  به‌روزرسانی آینهٔ `events` و ثبت ردیف `UNDO` (واگرد دوباره بدون تغییر تازه ۴۰۰).
- دکمهٔ «واگرد» در کشوی بلوک.

### ۲.۷ — AI-011 Feedback loop (#210)
- `ranking/adaptive.ts`: خلاصهٔ ۳۰ روزهٔ بازخورد؛ با سیگنال غالب (≥۳ رد و ≥۴۰٪)
  `NO_TIME`→`c`، `LOW_ENERGY`→`e`، `MISFIT`→`p`+`i`، `PRIORITY_CHANGED`→`p`؛ گام
  ۰٫۰۳، سقف ۰٫۰۹، کف ۰٫۰۵، جمع دقیقاً ۱. وزن‌های ذخیره‌شدهٔ اپراتور دست‌نخورده.
- `GET /ranking/feedback/summary`؛ `rank()` نتیجه را در `adaptive` گزارش می‌کند.

### ۲.۸ — W12 counsel با KB و بدون آن (#211)
- `test/knowledge-counsel.e2e-spec.ts` با provider ساختگی محلی (BYOK): با مدخل فعال،
  عنوان مدخل در prompt مدل دیده می‌شود و `sources`/`entry_ids` آن را دارند؛ پس از
  غیرفعال‌سازی، `sources` خالی و prompt بی‌اثر است.

### ۲.۹ — رفع فلیک (#210)
- `Labels.tsx`: فیلدهای نام/توضیح از `formRef.current` می‌خوانند (ویرایش در همان tick
  گم نمی‌شود)؛ تست `edit-clearing` پیش از ثبت منتظر می‌ماند پیش‌نمایش از state به‌روز
  شود.

---

## ۳. شمارنده‌ها (اندازه‌گیری‌شده)

| سنجه | مقدار |
|---|---|
| unit | ۱۴۹۲ / ۱۰۰ suite (شامل اجرای `TZ=Asia/Hong_Kong`) |
| e2e | ۲۴۲ / ۱۳ suite روی PostgreSQL و Redis واقعی |
| Playwright | ۱۹۱ / ۵۵ فایل (کل مجموعه روی استقرار: ۱۹۰ pass + ۱ skip) |
| i18n | ۱۲۶۷ کلید × ۳ زبان |
| پروب‌ها | smoke ۱۰۸ · edge ۵۴ · recovery ۵۰ · AX ۵۰ · ranking ۴۵ · ai ۲۷ · scheduler ۲۱ · scenario-audit ۲۰ · connector ۱۳ · ops ۱۰ · multiday ۱۰ |
| مایگریشن | ۳۱ = ۳۱ |

---

## ۴. تأیید روی استقرار زنده (2026-12-31)

- Playwright کامل: ۱۹۰ pass + ۱ skip از ۱۹۱ (۱۰٫۹ دقیقه).
- همهٔ پروب‌ها سبز (فهرست §۳)؛ `probe-pentest` ۰ شکست؛ `concurrency-check` OK.
- Drillها: `check-db-roles.sh` ۱۳/۱۳ · `migration-drill.sh` OK (0030 روی دادهٔ زنده) ·
  `backup-drill.sh` روی هاست OK (بازیابی کامل، شمارش جدول‌ها برابر).
- گیت‌ها: `check-docs-numbers` OK · `check-openapi-coverage` OK · `check-i18n-keys` OK ·
  `check-time-helper` OK · `data-census --check` OK · `audit-schedule-links --check` OK.

---

## ۵. باز (خارج از این نسخه)

- **G1 / #179** — بازبینی امنیتی مستقل، سازگاری ICS با Google/Apple، pen-test بیرونی.
- **R-001..R-006، R-010..R-012** — موبایل/Push، Google دوطرفه، آفلاین، تست کاربری بیرونی.
- **تصمیم‌های مالک** — LICENSE/CONTRIBUTING (W15)، محور فاز بعد (W11)، Google دوطرفه (W13).
