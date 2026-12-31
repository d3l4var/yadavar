# رجیستری وضعیت قابلیت‌ها — v1.0 (2026-12-30)

این سند پاسخ issue #181 است: برای هر قابلیت، وضعیت آن در **چهار حالت مستقل** ثبت می‌شود تا
«نوشته‌شدن کد» با «اثبات‌شدن» و «منتشر‌شدن» اشتباه نشود. مبنا:
[`MASTER_DEVELOPMENT_ROADMAP_v1.0.md`](./MASTER_DEVELOPMENT_ROADMAP_v1.0.md) و
[`PRODUCT_TECHNICAL_AUDIT_2026-12-30.md`](./PRODUCT_TECHNICAL_AUDIT_2026-12-30.md).

## چهار حالت مستقل

| حالت | معنا | شرط ثبت |
|---|---|---|
| **PLANNED** | تصمیم و معیار پذیرش نوشته شده، کدی نیست | شناسه + مشکل کاربر + معیار پذیرش در نقشهٔ راه |
| **IMPLEMENTED** | کد در `main` هست | PR ادغام‌شده |
| **VERIFIED** | شاهد اجراشدنی دارد | تست واحد/e2e/probe نام‌برده‌شده که روی `main` سبز است |
| **RELEASED** | در یک نسخهٔ تگ‌خورده و مستقر است | تگ نسخه (فعلاً `v0.43.0`) شامل آن باشد |

قاعده: هر PR که رفتار قابلیتی را تغییر می‌دهد همان ردیف را به‌روز می‌کند؛ حالت‌ها با هم
جمع نمی‌شوند (یک قابلیت می‌تواند IMPLEMENTED و VERIFIED باشد ولی RELEASED نباشد —
همهٔ PRهای بعد از `v0.42.0`). شاهدها نام فایل‌اند، نه ادعا.

## مرحلهٔ صفر — تثبیت فنی

| شناسه | قابلیت | مشکل کاربر | کد | VERIFIED | RELEASED | وابستگی | معیار پذیرش / شاهد |
|---|---|---|---|---|---|---|---|
| F-001 | ادغام حساب‌شدهٔ #172/#176 | روزهای تقویم در منطقهٔ اشتباه | IMPLEMENTED | ✔ CI | ✔ v0.42.0 | — | `calendar-timezone.spec.ts`، `calendar-today-timezone.spec.ts` |
| F-002 | اعتبارسنجی timezone در همهٔ مسیرهای ایجاد/ویرایش | زمان‌بندی در منطقهٔ نادرست | IMPLEMENTED — چهار مسیر ورودی (تقویم #176، پروفایل کاربر، ثبت‌نام auth، مکان ذخیره‌شده) همه از اعتبارسنج مشترک `common/validation/iana-timezone.ts` می‌گذرند | ✔ `iana-timezone.spec.ts` (۱۶ تست)، `calendar.service.spec.ts` | — | #179 | بدون مایگریشن؛ مقدار ذخیره‌شدهٔ غلط دیگر با ثبت‌نام/ذخیرهٔ مکان ممکن نیست؛ رفتار خواندن با fallback موجود دست‌نخورده |
| F-003 | شروع روز در مناطق با پرش نیمه‌شب/DST | روز ۲۳/۲۵ ساعته | IMPLEMENTED | ✔ | ✔ v0.42.0 | F-001 | `calendar/calendar-timezone.spec.ts` |
| F-004 | تراکنش‌های Task Start/Assist | تغییر وضعیت بدون رویداد | IMPLEMENTED | ✔ | ✔ v0.42.0 | — | `tasks-lifecycle.e2e-spec.ts`، `tasks-start-paths.e2e-spec.ts` |
| F-005 | اتمیک‌سازی Schedule/Unschedule | وظیفهٔ زمان‌بندی‌شده بدون بلوک | IMPLEMENTED | ✔ | ✔ v0.42.0 | — | `task-schedule-atomicity.e2e-spec.ts`، `audit-schedule-links.mjs` |
| F-006 | تست هم‌زمانی/rollback روی PostgreSQL واقعی | از دست رفتن تغییر هم‌زمان | IMPLEMENTED | ✔ | ✔ v0.42.0 | — | سه e2e بالا + `tasks-assist-atomicity.e2e-spec.ts` |
| F-007..F-010 | G1: بازبینی مستقل، ICS واقعی، آسیب‌پذیری زنجیره، `CREATEDB` | بدهی امنیتی | جزئی — نقش‌ها ✔ (چهار نقش)، `npm audit --omit=dev` صفر ✔، probe-pentest ✔، ICS ✔، جدول‌های خاموش ✔؛ بازبینی مستقل و ICS واقعی Google/Apple باز | ✔ `check-db-roles.sh` ۱۳/۱۳، `probe-pentest`، `ics-conformance.spec.ts`؛ شاهد staging 2026-12-31: `provision-staging.sh` با گارد `CONFIRM_TARGET` (تزریق شکست seed/smoke → exit≠0 و بدون «staging ready»؛ اجرای سالم → «staging ready» + smoke ۱۰۸/۱۰۸ + نبود `LLM_API_KEY`/`KNOWLEDGE_ADMIN_EMAILS`)، `backup-drill.sh` روی staging با رمزهای چرخیده OK | — | #179، #57 | بازبینی مستقل بیرونی + سازگاری ICS واقعی (نویسندهٔ `ai_provider_health` ✔ در #232) |
| F-011 | استقلال تست‌های تاریخ از TZ ماشین | CI در TZ دیگر می‌شکند | IMPLEMENTED | ✔ (CI با `TZ=Asia/Hong_Kong`) | ✔ v0.42.0 | — | `agent/intent.spec.ts`، `agent/planner.spec.ts` |
| F-012 | سینک مستندات/شمارنده‌ها + رجیستری وضعیت | عدد و سند از کد عقب می‌ماند | IMPLEMENTED | ✔ `check-docs-numbers`، `check-openapi-coverage`، `check-i18n-keys` | ✔ v0.43.0 | — | همین سند |
| F-013 | پایداری Background Jobها و شاخص‌های عملیاتی | Job بی‌صدا می‌میرد؛ پشتیبان کهنه | IMPLEMENTED | ✔ | ✔ v0.43.0 | — | `scheduler.service.spec.ts`، `metrics.module.spec.ts`، `probe-scheduler.mjs` (۲۱/۲۱)، `probe-ops.mjs` (۱۰/۱۰) |

## مرحلهٔ یک — هستهٔ تجربه

| شناسه | قابلیت | مشکل کاربر | کد | VERIFIED | RELEASED | وابستگی | معیار پذیرش / شاهد |
|---|---|---|---|---|---|---|---|
| C-001..C-003 | پنج نمای یکپارچه؛ Goal در ماه/فصل/سال؛ هدف چندروزهٔ پیوسته | تقویم و هدف دو چیز جدا | IMPLEMENTED | ✔ | ✔ v0.42.0 | F-001 | `calendar-goals.spec.ts`، `core-journey.spec.ts` |
| C-004, C-005 | هویت بصری نوع تعهد؛ تفکیک Fixed/Flexible/Protected/Shared | نوع تعهد دیده نمی‌شود | IMPLEMENTED | ✔ (کنتراست AA) | ✔ v0.42.0 | — | `visual-system.spec.ts`، `contrast.spec.ts` |
| C-006..C-008 | برنامه‌ریزی درون تقویم؛ پیش‌نمایش بلوک؛ مقایسهٔ برنامه‌ها | برنامه‌ریزی جعبهٔ سیاه | IMPLEMENTED | ✔ `compare.spec.ts` (۶ تست)، `test/plan-compare.e2e-spec.ts`، `plan-compare.spec.ts` | ✔ v0.44.0 | AI-005..AI-010 | `POST /planning/compare` + کارت «مقایسهٔ روش‌ها» در تب برنامه‌ریزی: یک عکس‌برداری از امروز با هر روش شکل می‌گیرد (تعداد/دقیقه/جا‌نشده‌ها) بدون ذخیرهٔ چیزی |
| C-009, C-010 | بازچینی پس از اختلال؛ Undo تغییرات تقویم | برنامه با یک تغییر می‌ریزد | IMPLEMENTED | ✔ `calendar.service.spec.ts` (۴ تست واگرد)، `test/calendar-undo.e2e-spec.ts`، `calendar-undo.spec.ts` | ✔ v0.44.0 | AI-012 | `POST /calendar/entries/:id/undo` + دکمهٔ «واگرد» در کشوی بلوک: بازگردانی از `previous_state` تاریخچه و ثبت ردیف `UNDO` (واگرد دوباره بدون تغییر تازه ۴۰۰) |
| T-001..T-005 | ثبت سریع، خردکردن، Next Action، اولویت، آمادگی اجرا | «نمی‌دانم از کجا شروع کنم» | IMPLEMENTED | ✔ | ✔ v0.42.0 | — | `today-plan.spec.ts`، `core-journey.spec.ts`، `ranking.service.spec.ts` |
| T-006..T-008 | Start/Pause/Resume/Complete؛ تاریخچهٔ تلاش؛ زمان واقعی | تلاش‌ها گم می‌شوند | IMPLEMENTED | ✔ | ✔ v0.42.0 | F-004 | `task-assist.spec.ts`، `tasks-lifecycle.e2e-spec.ts`، `core-journey.spec.ts` |
| T-009..T-012 | وظایف مسدود؛ اقدام بعدی؛ مرور روزانه/هفتگی؛ عقب‌افتاده‌ها | مرور روز فراموش می‌شود | IMPLEMENTED | ✔ | ✔ v0.42.0 | — | `blocked-and-reject.spec.ts`، `daily-review.spec.ts`، `weekly-summary.spec.ts` |
| N-001..N-008 | یادداشت: ویرایشگر، جست‌وجو، پیوست، حریم خصوصی AES-GCM، تاریخچهٔ تغییرات | افکار پراکنده | IMPLEMENTED | ✔ `notes.service.spec.ts` (۷ تست تاریخچه)، `test/note-revisions.e2e-spec.ts`، `note-history.spec.ts` | ✔ v0.42.0 (جزئی) · بعد از v0.44.0 (تاریخچه) | — | تاریخچهٔ تغییرات: `note_revisions` (مایگریشن 0031) — هر ویرایش عنوان/متن وضعیت پیشین را نگه می‌دارد (PRIVATE رمزنگاری‌شده، حداکثر ۵۰ نسخه)، `GET /notes/:id/revisions`، `POST /notes/:id/revisions/:revisionId/restore` (بازگردانی، خودش قابل واگرد) و بخش «تاریخچهٔ تغییرات» در کشوی یادداشت |
| L-001..L-008 | لیبل‌های معنایی/قالب‌دار؛ نمایش یکجا؛ گردش کار | برچسب‌ها بی‌معنا | جزئی (گردش کار تخصصی باز) | ✔ | ✔ v0.42.0 (جزئی) | — | `label-profiles.service.spec.ts`، `labels-board.spec.ts`، `structured-label-profiles.spec.ts`، `multiday-labels.spec.ts` |

## مرحلهٔ دو — موتور هوشمند برنامه‌ریزی

| شناسه | قابلیت | مشکل کاربر | کد | VERIFIED | RELEASED | وابستگی | معیار پذیرش / شاهد |
|---|---|---|---|---|---|---|---|
| AI-001 | Check-in روزانه (انرژی/ظرفیت) | برنامه با انرژی امروز نمی‌خواند | جزئی (اتصال به موتور نیازمند راستی‌آزمایی) | — | ✔ v0.42.0 (جدول) | — | `ranking/capacity.spec.ts` |
| AI-002 | Ranking پویا | «مهم» یعنی چه | IMPLEMENTED | ✔ | ✔ v0.42.0 | T-006 | `ranking/ranking.service.spec.ts`، `ranking/score.spec.ts`، `adaptive-ranking.spec.ts`، `ranking-weights.spec.ts` |
| AI-003 | تخمین یادگیرنده | تخمین زمان همیشه غلط | IMPLEMENTED | ✔ | ✔ v0.42.0 | T-006 | `planning/estimates.spec.ts` |
| AI-004 | الگوی اجرا | بهترین ساعت من کِی است | IMPLEMENTED | ✔ | ✔ v0.42.0 | T-006 | `planning/patterns.spec.ts` |
| AI-005..AI-010 | Time Blocking / MIT / Pomodoro / Eisenhower / Energy / Flexible | یک روش برای همه | IMPLEMENTED | ✔ (تقدم رسمی) | ✔ v0.42.0 | AI-002 | `planning/methods.spec.ts`، `planning/hardening.spec.ts` |
| AI-011 | Planning Feedback | برنامه از بازخورد یاد نمی‌گیرد | IMPLEMENTED | ✔ `adaptive.spec.ts` (۶ تست)، `ranking.service.spec.ts` (۳ تست حلقه)، `test/ranking-feedback-loop.e2e-spec.ts` | ✔ v0.44.0 | AI-002 | حلقهٔ بازخورد: بازخورد ۳۰ روزه خلاصه می‌شود و با سیگنال غالب وزن‌ها برای همان کاربر محدود جابه‌جا می‌شوند (`adaptWeights`، سقف ۰٫۰۹، کف ۰٫۰۵، جمع دقیق ۱)؛ وزن‌های اپراتور دست‌نخورده؛ `GET /ranking/feedback/summary` |
| AI-012 | Recovery Engine | یک روز از دست رفته = رها کردن | IMPLEMENTED | ✔ | ✔ v0.42.0 | AI-004 | `planning/disruption.spec.ts`، `recovery.spec.ts` |

## مرحلهٔ سه — تجربهٔ اختصاصی ADHD

| شناسه | قابلیت | مشکل کاربر | کد | VERIFIED | RELEASED | وابستگی | معیار پذیرش / شاهد |
|---|---|---|---|---|---|---|---|
| A-001, A-002 | Start/Continue Assist | شروع سخت است | IMPLEMENTED | ✔ | ✔ v0.42.0 | F-004 | `task-assist.spec.ts`، `core-journey.spec.ts` |
| A-003 | Micro Steps | کار بزرگ غیرقابل شروع | IMPLEMENTED | ✔ | ✔ v0.42.0 | — | `agent/knowledge/breakdown.service.spec.ts`، `core-journey.spec.ts` |
| A-004 | Body Doubling | تنهایی کار نمی‌چسبد | IMPLEMENTED | ✔ | ✔ v0.40.0 | — | `focus/focus.service.spec.ts`، `focus-room.spec.ts` |
| A-005..A-008 | یادآوری ملایم، آگاهی زمان، پرامپت زمینه‌ای، روتین | یادآوری‌های آزاردهنده | جزئی | ✔ (سکوت ۲۲–۸، سقف ۳) | ✔ v0.42.0 (جزئی) | F-013 | `proactive-rules.spec.ts`، `proactive.service.spec.ts`، `proactive.e2e-spec.ts`، `notifications.spec.ts` |
| A-009 | Learning Center | آموزش کوتاه در لحظهٔ نیاز | IMPLEMENTED | ✔ `learning-rules.spec.ts` (۶ تست)، `test/learning.e2e-spec.ts`، `learning-center.spec.ts` | ✔ v0.44.0 | A-005 | `GET /learning/lessons` + کارت «آموزش کوتاه» در صفحهٔ امروز: حداکثر دو درس از روی سیگنال‌های امروز (اختلال‌ها، انرژی چک‌این، تعداد کار باز)؛ متن کوتاه و مستقل از مسیر درمانی |
| A-010 | Re-entry Flow | بازگشت پس از غیبت طولانی | IMPLEMENTED | ✔ `reentry.service.spec.ts` (۷ تست)، `reentry-flow.spec.ts`، `GET /planning/reentry` | ✔ v0.44.0 | AI-012 | مسیر بازگشت بدون شرم: کارت «خوش برگشتی» با سه کار کوچک، بدون شمارندهٔ عقب‌افتاده؛ یادداشت روزانهٔ خودکار فعالیت حساب نمی‌شود |
| A-011 | Overload Detection | سیستم خودش بار اضافه می‌سازد | IMPLEMENTED | ✔ `disruption.spec.ts` (۳ تست تازه)، `test/overload-detection.e2e-spec.ts` (روی PostgreSQL واقعی) | ✔ v0.44.0 | AI-004 | نوع `OVERLOAD` در `detectDisruptions`: دقیقه‌های کار زمان‌بندی‌شدهٔ امروز در برابر وقت اعلام‌شده در چک‌این (یا ظرفیت تطبیقی)، `disruption.overload` در fa/en/ar |
| A-012 | Adaptive Silence | یادآورها خودشان عامل حواس‌پرتی می‌شوند | IMPLEMENTED | ✔ `proactive-rules.spec.ts`، `proactive.service.spec.ts` (۳ پیشنهاد خوانده‌نشده در هفته → ۷۲ ساعت سکوت؛ خواندن یکی سکوت را برمی‌دارد؛ پس از ۷۲ ساعت یک تلاش دوباره) | ✔ v0.44.0 | A-005..A-008 | `isAdaptiveSilence` + دلیل `ADAPTIVE_SILENCE` در `canEmit` |

## مرحلهٔ چهار — آمادگی عرضه

| شناسه | قابلیت | مشکل کاربر | کد | VERIFIED | RELEASED | وابستگی | معیار پذیرش / شاهد |
|---|---|---|---|---|---|---|---|
| R-001, R-002 | موبایل، Push | یادآوری فقط در مرورگر | PLANNED | — | — | — | کلاینت وب فعلی |
| R-003, R-004 | Google دوطرفه، Apple | تقویم من جای دیگری است | PLANNED | — | — | F-007 | تصمیم #123 W13 |
| R-005, R-006 | همگام‌سازی آفلاین، تعارض | بدون اینترنت از کار می‌افتد | PLANNED | — | — | — | — |
| R-007..R-009 | پشتیبان/بازیابی خودکار، اشتراک، پایش محصول | از دست رفتن داده؛ کوری عملیاتی | IMPLEMENTED (پشتیبان/پایش ✔، اشتراک باز) | ✔ | ✔ v0.43.0 | F-013 | `backup-db.sh`، `backup-drill.sh`، `probe-ops.mjs`، متریک‌های `/metrics` |
| R-010..R-012 | تست کاربری با بزرگسالان ADHD، نگهداشت، دسترس‌پذیری | محصول برای کاربر واقعی ساخته نشده | PLANNED | جزئی (`ui-audit.spec.ts` در fa/en/ar) | — | — | تست کاربری بیرونی |
| R-013, R-014 | مستندات انتشار، واکنش به رخداد امنیتی | — | IMPLEMENTED | ✔ | ✔ v0.42.0 (R-013) · بعد از v0.43.0 (R-014) | — | `RELEASE_NOTES_0.42.0.md`، `CHANGELOG.md`؛ رویهٔ R-014: `12_IMPLEMENTATION/SECURITY_INCIDENT_RESPONSE_v1.0.md` (شدت SEV1-3، مهار به تفکیک سناریو با دستور واقعی، حفظ شاهد، بازیابی و تأیید، گزارش پس از رخداد)؛ چرخش رمز چهار نقش DB با `scripts/rotate-db-credentials.sh` (ترتیب ops→backup→migrate→app، آزمون اتصال واقعی هر نقش، ری‌استارت+health نقش runtime، بازگشت خودکار در خطا، بدون راز در لاگ، `--dry-run`/`--self-test`؛ پاک‌سازی عمومی `throttle:*` از رویه حذف شد)؛ شاهد staging 2026-12-31: چرخش واقعی ۴ نقش با `CONFIRM_ROTATE` (ops→backup→migrate→app)، `check-db-roles.sh` ۱۳/۱۳، `backup-drill.sh` روی staging با رمزهای تازه OK، تمرین rollback با شکست health (بازگشت `DATABASE_URL` به مقدار قبل، سرویس سالم، مسیر stash چاپ شد)، stash پس از موفقیت حذف شد؛ باگ واقعی drill (نام کوتاه نقش در `ALTER ROLE`) رفع شد |

## قرارداد توسعهٔ هر قابلیت

هر آیتم پیش از شروع باید داشته باشد: شناسه و اولویت · مشکل واقعی کاربر · نتیجهٔ مورد
انتظار · وضعیت فعلی کد · وابستگی‌های معماری · تغییرات Backend/Frontend/دیتابیس ·
تست‌های لازم (واحد + e2e واقعی) · معیار پذیرش · سند مرجع · وضعیت PR و انتشار
(جزئیات در `MASTER_DEVELOPMENT_ROADMAP_v1.0.md` §قرارداد توسعهٔ هر قابلیت).
