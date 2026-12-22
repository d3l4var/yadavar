# A5 — اجرای پس‌زمینه — ممیزی و پیش‌نویس مشخصات

| فیلد | مقدار |
|---|---|
| وضعیت | **پیاده‌سازی شد** — A5.1/A5.2 در PR #79، و تصمیم‌های ۳ و ۴ (entitlement و اجرای پلن زمان‌بندی‌شده) در PR #90 |
| تاریخ | ۲۰۲۶-۱۲-۲۲ · پس از PR #76/#77 |
| پیش‌نیاز roadmap | A4 سبز ✓ · entitlement مستقل (هنوز gate ندارد) |
| خطوط مبنای roadmap | `12_IMPLEMENTATION/AI_Agent_A0_A1_Roadmap_v1.0.md` §۵ (ردیف A5) |

## ۱. ممیزی — امروز در پس‌زمینه چه چیزی اجرا می‌شود

چهار تایمر درون‌پروسه‌ای (`setInterval` + `unref`)، همه در همان پروسهٔ `yadavar-api`:

| job | فایل | تناوب | کار |
|---|---|---|---|
| `NotificationsService.dispatchDue` | `notifications.service.ts:33` | ۳۰ ثانیه (ثابت) | `PENDING` سررسیدشده → `SENT` |
| proactive sweep | `proactive.service.ts:58` | `PROACTIVE_INTERVAL_MS` (پیش‌فرض ۵ دقیقه، `0` خاموش) | دو قاعدهٔ A3.1 با ساعات سکوت/سقف |
| `WebhooksService.drain` | `webhooks.service.ts:89` | `WEBHOOK_INTERVAL_MS` (پیش‌فرض ۱۵ ثانیه) | تحویل ردیف‌های `PENDING` با backoff |
| `AuditOutboxService.drain` | `audit-outbox.service.ts:46` | `AUDIT_OUTBOX_INTERVAL_MS` (پیش‌فرض ۳۰ ثانیه) | تخلیهٔ outbox ممیزی AI |

چیزهایی که **زمان‌بند ندارند**:

- `PlanRetentionService` (`agent/plans/plan-retention.service.ts`): `sweep()` و `deleteOld()` نوشته شده‌اند
  (کامنت `:43` می‌گوید «cron sweep») ولی هیچ فراخوانی زمان‌بندی‌شده‌ای ندارند؛ فقط `expirePending()` به‌صورت
  lazy در `POST /agent/plans` اجرا می‌شود. یعنی پلن‌های `COMPLETED`/`FAILED`/`UNDONE` تا وقتی کاربر
  پلن تازه‌ای نسازد در جدول می‌مانند.
- جدول `schedules` (`prisma/schema.prisma:423`) به بلوک‌های زمان‌بندی‌شدهٔ تقویم مربوط است، نه cron؛
  هیچ ارجاعی در کد ندارد (grep تهی) — نامش گمراه‌کننده است و برای A5 استفاده نمی‌شود.
- `ai_entitlements` + `ai_plans` (`schema.prisma:730`) فقط در `ai/registry/resolver.service.ts:207`
  خوانده می‌شوند و آن هم پشت پرچم `AI_REGISTRY_V2_ENABLED` است؛ هیچ تصمیم مجوزی از آن گرفته نمی‌شود.

زیرساخت: هیچ `@nestjs/schedule`، `bullmq` یا `cron` در `backend/package.json` نیست؛ تنها systemd timer
پروژه `deploy/yadavar-backup.timer` است. هیچ قفل رهبری بین نمونه‌ها نیست — با دو نمونه هر تایمر دو بار
اجرا می‌شود (الان فقط یک نمونه داریم).

## ۲. شکاف A5 (طبق roadmap: «اجرای پس‌زمینه با cron» + «entitlement مستقل»)

1. retention بدون زمان‌بند است (بند بالا) — خانه‌تکانی به بازدید کاربر وابسته است.
2. «اجرای پس‌زمینهٔ عامل» تعریف محصولی ندارد: ADR-A01 می‌گوید هیچ نوشتنی بدون تأیید انجام نمی‌شود؛
   پس A5 یا فقط کارهای **نگهداری** را زمان‌بندی می‌کند، یا اگر «اجرای پلن در زمان مقرر» است باید
   تأیید صریح قبلی («بعداً اجرا کن») و پنجرهٔ زمانی داشته باشد.
3. entitlement: جدول آماده است ولی gate ندارد؛ هیچ‌جا `ai_entitlements` برای «اجازهٔ اجرای پس‌زمینه»
   پرسیده نمی‌شود.

## ۳. پیش‌نویس مشخصات (حداقلی و fail-safe)

**A5.1 — یک زمان‌بند بیرونی، چهار job موجود.** یک اندپوینت داخلی `POST /internal/scheduler/tick`
(محافظت با هدر توکن `SCHEDULER_TOKEN` از env؛ نه scope کاربر، نه از طریق nginx — فقط 127.0.0.1) که
idempotent اجرا می‌کند: `planRetention.sweep()`، `auditOutbox.drain()`، `webhooks.drain()`،
`proactive.runOnce()` و گزارش تعداد هرکدام را برمی‌گرداند. فراخوان: یک systemd timer (پیشنهاد: هر
۱۰ دقیقه) یا cron میزبان که داخل کانتینر `curl` می‌زند. چرا بیرونی: ری‌استارت سرویس تایمرها را
ریست می‌کند، چند نمونه هر کدام جدا می‌شمارند، و زمان‌بند بیرونی در `journalctl` قابل مشاهده و در
تست قابل صدا زدن است.

**A5.2 — قفل همزمانی.** هر tick با `SET NX PX` روی Redis (کلید `scheduler:tick:<job>`) قفل می‌شود و
قفل در `finally` آزاد می‌شود؛ دو tick همزمان (مثلاً timer + اجرای دستی) تداخل نمی‌کنند. redis همین
الان در استک هست.

**A5.3 — entitlement (فقط اگر تصمیم ۳ «بله» باشد).** `assertBackgroundAllowed(userId)` از
`ai_entitlements`/`ai_plans.allowed_capabilities` می‌خواند؛ پیش‌فرض FREE = خاموش. در این حالت
`proactive sweep` فقط برای کاربران دارای entitlement اجرا می‌شود (رفتار فعلی برای بقیه حفظ می‌شود تا
تصمیم مشخص شود).

**A5.4 — اگر «اجرای پلن در زمان» داخل دامنه باشد.** هر پلن یک ستون `scheduled_for` و یک مسیر صریح
«تأیید برای اجرا در زمان X» می‌گیرد؛ tick فقط پلن‌های `APPROVED_SCHEDULED` با `scheduled_for <= now`
را اجرا می‌کند، با همان claim اتمیک و undo توکن موجود. پلن بدون رضایت گفتگو هرگز زمان‌بندی نمی‌شود.

**تست‌ها:** واحد برای tick (هر job یک بار، قفل، توکن غلط ۴۰۱/۴۰۳)؛ e2e برای `POST /internal/scheduler/tick`
با توکن env؛ probe-ax یا اسکریپت جدید `scripts/probe-scheduler.mjs` که tick را صدا می‌زند و گزارش
counts را با DB مقایسه می‌کند؛ و `deploy/yadavar-agent.timer` + قید در `deploy/install.sh`.

## ۴. تصمیم‌های باز (پیش‌فرض پیشنهادی من در پرانتز)

۱. **زمان‌بند:** systemd timer + `POST /internal/scheduler/tick` (پیشنهاد) یا افزودن `@nestjs/schedule`
و cron درون‌پروسه‌ای؟
۲. **دامنه:** فقط نگهداری — retention/outbox/webhooks/proactive (پیشنهاد) یا اجرای پلن زمان‌بندی‌شده هم؟
۳. **entitlement:** خواندن از `ai_entitlements` با پیش‌فرض خاموش (پیشنهاد) یا فعلاً برای همه روشن و
بعداً gate؟
۴. **قفل:** Redis `SET NX` (پیشنهاد) یا اکتفا به idempotent بودن jobها؟

تا پاسخ این چهار مورد، این سند فقط ممیزی است.

## ۵. نتیجه (PR #79)

۲ تصمیم اول با پیش‌فرض بسته شد و دو تای دیگر آگاهانه باز ماندند:

- **زمان‌بند بیرونی:** `POST /internal/scheduler/tick` (بیرون از پیشوند `/api/v1`، پس nginx پروکسی نمی‌کند؛
  محافظت با هدر `x-scheduler-token` و مقایسهٔ constant-time؛ بدون `SCHEDULER_TOKEN` → ۵۰۳).
  `deploy/yadavar-agent.timer` هر ۱۰ دقیقه `deploy/yadavar-agent.service` را صدا می‌زند (oneshot، `curl`
  به `127.0.0.1:3000` با توکن از `backend/.env`). `deploy/install.sh` توکن را در env قدیمی هم اضافه و
  تایمر را نصب می‌کند.
- **دامنه:** فقط نگهداری — `planRetention.sweep()`، `auditOutbox.drain()`، `webhooks.drain()`،
  `proactive.runOnce()`. هر job قفل Redis (`SET NX PX`، آزادسازی compare-and-delete) دارد؛ خطای یک job
  گزارش می‌شود و بقیه ادامه می‌دهند.
- **باز مانده (تصمیم ۳ و ۴):** gate entitlement از `ai_entitlements` و «اجرای پلن در زمان» — بدون کد.

شاهد زنده (اجرای واقعی تایمر در کانتینر، ۲۰۲۶-۱۲-۲۲): `retention: {expired:0, deleted:11}` — یعنی ۱۱ پلن
قدیمی که هیچ زمان‌بندی پاکشان نمی‌کرد؛ `outbox: {dispatched:0}`، `webhooks: {attempted:0}`،
`proactive: {emitted:0, skipped:7}`. `POST` بدون توکن ۴۰۳، با توکن غلط ۴۰۳، از nginx ۴۰۵، با پیشوند
`/api/v1` ۴۰۴. تست‌ها: ۶ واحد (`scheduler.service.spec.ts`) + ۳ e2e.

## ۶. نتیجه (PR #90 — تصمیم‌های ۳ و ۴)

- **تصمیم ۳ (entitlement):** مقدار تازهٔ `BACKGROUND_EXECUTION` در `ai_capability` (migration 0024) به
  `STANDARD` و `PREMIUM` اضافه شد؛ `PlanExecutionService` از `ModelResolverService.entitlementFor` می‌خواند
  (کاربر بدون ردیف → FREE) و نبود قابلیت → `403 ENTITLEMENT_REQUIRED` با `{capability, plan_code}`.
- **تصمیم ۴ (اجرای پلن در زمان مقرر):** `agent_plan_status.SCHEDULED` + `agent_plans.scheduled_for`؛
  `POST /agent/plans/:id/schedule` با پنجرهٔ ۱ دقیقه تا ۳۰ روز و کشیدن `expires_at` تا یک ساعت بعد از
  زمان مقرر؛ `approve`/`reject` هر دو PENDING یا SCHEDULED را claim می‌کنند (approve = همین حالا،
  reject = لغو زمان‌بندی)؛ job `scheduled` در تیک A5 (`runDueScheduled`) قابلیت را دوباره می‌سنجد و پلن‌های
  سررسیدشده را از همان مسیر `approve()` اجرا می‌کند. UI: انتخابگر زمان + دکمهٔ «زمان‌بندی اجرا» در کارت پلن.
- تست‌ها: `plan-execution.service.spec.ts` (پنجره/TTL/قابلیت، اجرا/پرش/نادیده‌گرفتنِ سررسیدن)،
  `scheduler.service.spec.ts` (job تازه)، ۴ e2e (۴۰۳ روی FREE، زمان‌بندی→تأیید، زمان‌بندی→تیک→COMPLETED،
  رد کردن زمان‌بندی، ۴۰۰ زمان گذشته)، ۲ Playwright (`plan-schedule-surface.spec.ts`).
