# Yadavar — Implementation (MVP)

پیاده‌سازی MVP یادآور بر اساس اسناد تثبیت‌شدهٔ همین مخزن (۱۹ سند، چهار دوره). این سند نگاشت اسناد به کد، تصمیم‌های اجرایی و راهنمای بهره‌برداری است.

---

## ۱. وضعیت

| بخش | وضعیت |
|---|---|
| Backend (NestJS + Prisma + PostgreSQL 16 + Redis 7) | پیاده‌سازی‌شده — ۳۰ کنترلر، ۲۲۳ مسیر؛ ۲۲۴ عملیات در openapi مستند، ۰ شکاف شناخته‌شده (فقط دروازهٔ CalDAV با `@All` بیرون از walk اسکریپت است) |
| Frontend (React 18 + Vite + Tailwind، RTL فارسی) | پیاده‌سازی‌شده — ۸ صفحه، تقویم با ۵ نما + بخش «هدف» و کشوی برنامه‌ریزی، بازبینی روزانه در صفحهٔ وظایف، کارگاه AI در تنظیمات، دستیار شناور در همهٔ صفحات |
| Schema فیزیکی | DDL کانونی سند به‌صورت migration اجرا می‌شود (۷۳ جدول شامل `schema_migrations`، ۶۴ ENUM، ۳۲ مایگریشن از 0001_init تا 0031_note_revisions؛ دو مایگریشن شمارهٔ 0006 دارند: 0006_ai_audit_log و 0006_p3_discovery — ترتیب الفبایی اعمال را تعیین می‌کند) |
| تست | ۱۵۲۶ unit (۱۰۳ suite) + ۲۵۷ e2e (PostgreSQL/Redis واقعی) + ۱۹۳ Playwright (۵۶ فایل) + smoke با ۱۰۸ بررسی + ۲۰۰ پروب HTTP (۵۴ edge + ۵۰ recovery + ۵۰ AX + ۲۳ pen-test + ۱۳ connector + ۹ task-calendar integrity) + ۱۵ پروب یکپارچگی زنده |
| استقرار | کانتینر Incus `yadavar` (به‌جای Docker) — systemd + nginx؛ `deploy/install.sh` ایدمپوتنت |
| پشتیبان‌گیری | `scripts/backup-db.sh` (dump + sha256) و `scripts/backup-drill.sh` (بازیابی واقعی در DB موقت) |
| CI | GitHub Actions: typecheck، unit، e2e با سرویس‌های PG/Redis، build، Playwright |

---

## ۲. نگاشت سند ↔ کد

| سند | پیاده‌سازی |
|---|---|
| `09_TECHNICAL_SPECIFICATIONS/Physical_Schema_DDL_v1.0.md` | `backend/prisma/migrations/0001_init/migration.sql` (استخراج مستقیم، مرجع کانونی) |
| `openapi.yaml` | `backend/src/*/*.controller.ts` — همان مسیرها، همان پوشش پاسخ `{success,data,meta}` |
| `API_Specification_v1.0.md` | همان ۱۱ سرویس: auth، users، capture، calendar، tasks، notes، events، labels، relations، planning، notifications |
| `Feature_Specifications_v1.0.md` | F01/F13 (capture + quick-wins)، F03 (breakdown)، F04 (actual duration)، F08 (start/continue assist)، F09/F14 (context/energy)، F12 (labels)، F15 (daily note)، F16 (convert & schedule) |
| `System_Architecture_v1.0.md` | ماژول‌های مستقل + Labels/Relations سراسری + Change Set/Autonomy Gateway |
| `Security_Architecture_v1.0.md` | argon2id، JWT + refresh rotation در Redis، AES-256-GCM برای یادداشت Private، تریگر DB به‌عنوان خط دفاع دوم |
| `Testing_QA_Strategy_v1.0.md` | Jest + Supertest، e2e روی DB واقعی، smoke script |
| `Runbook_Deployment_v1.0.md` | `deploy/` + `scripts/` (systemd، nginx، backup، reseed) |

---

## ۳. ساختار مخزن

```
backend/                 NestJS API
  prisma/migrations/     DDL کانونی (اجراشده با psql، سپس db pull برای کلاینت)
  prisma/seed.ts         داده نمونه (کاربر demo، لیبل‌ها، پروفایل برنامه‌ریزی)
  src/<module>/          controller + service + zod schemas
  test/                  e2e (global-setup با psql، setup-env)
frontend/                React + Vite + Tailwind (RTL)
deploy/                  yadavar-api.service، nginx-yadavar.conf
scripts/                 deploy-local، db-reset، install-api-service، install-web، smoke-test، reseed-demo
.github/workflows/ci.yml
12_IMPLEMENTATION/       همین سند
```

---

## ۴. معماری اجرا (Incus، بدون Docker)

```
Host (Manjaro)
└── Incus container `yadavar` (Ubuntu 24.04 — نشانی محیط داخلی: 11_RUNBOOK/Local_Environment_Notes_v1.0.md)
    ├── nginx :80  →  /srv/yadavar/frontend/dist  +  proxy /api → 127.0.0.1:3000
    ├── systemd `yadavar-api` → node dist/main.js (User=ubuntu, :3000)
    ├── PostgreSQL 16 (yadavar / yadavar_test)
    └── Redis 7 (refresh token rotation + شمارش شکست ورود)
```

تنها کپی کاری مخزن همان `/srv/yadavar` داخل کانتینر است (git remote: `origin`، با `git` و `gh` نصب‌شده در کانتینر)؛ دایرکتوری محلی روی هاست وجود ندارد. توسعه، تست، commit و push همه داخل کانتینر انجام می‌شود: `runuser -u ubuntu -- git ...` یا مستقیم با کاربر `ubuntu`. استقرار محلی: `scripts/deploy-local.sh` (یا `scripts/deploy.sh`). `scripts/sync-to-container.sh` و `scripts/deploy-container.sh` فقط برای provisioning اولیه از یک clone تازه به کار می‌روند.

### راه‌اندازی از صفر

```bash
incus launch images:ubuntu/24.04 yadavar
# نصب Node 22/26، PostgreSQL 16، Redis 7، nginx، git و gh داخل کانتینر
incus exec yadavar -- runuser -u ubuntu -- bash -lc 'git clone https://github.com/d3l4var/yadavar.git /srv/yadavar'
incus exec yadavar -- runuser -u ubuntu -- bash -lc 'cd /srv/yadavar/backend && npm ci && npx prisma generate && npm run build'
incus exec yadavar -- runuser -u ubuntu -- bash -lc 'bash /srv/yadavar/scripts/db-reset.sh'   # DDL + شمارش‌ها
incus exec yadavar -- runuser -u ubuntu -- bash -lc 'cd /srv/yadavar/backend && npm run db:seed'
./scripts/install-api-service.sh
./scripts/install-web.sh
```

دسترسی به محیط داخلی و حساب نمونه: [`11_RUNBOOK/Local_Environment_Notes_v1.0.md`](../11_RUNBOOK/Local_Environment_Notes_v1.0.md) — مقادیر اپراتور، فقط برای محیط محلی؛ در مستندات عمومی تکرار نمی‌شوند و حساب نمونه در هیچ استقرار نیمه‌عمومی seed نمی‌شود.

---

## ۵. تصمیم‌های اجرایی (و انحراف‌های مستند)

| موضوع | تصمیم | دلیل |
|---|---|---|
| منبع Schema | DDL سند مستقیماً اجرا و سپس `prisma db pull` | حفظ وفاداری کامل به سند کانونی؛ Prisma فقط کلاینت |
| `notes_ai_processable` | حذف شرط `deleted_at` از View | جدول `notes` ستون `deleted_at` ندارد (ناسازگاری سند) — بایگانی با `archived_at` |
| ثبت‌نام | افزودن `POST /auth/register` | OpenAPI فقط login دارد؛ برای bootstrap کاربر لازم بود (non-breaking) |
| تقویم‌ها | افزودن `GET/POST /calendar/calendars` | Entry بدون Calendar قابل ساخت نیست و سند endpoint تقویم ندارد |
| رویداد زمان‌دار | ایجاد خودکار Calendar Entry | Golden Statement «Event مثل تقویم سنتی ثبت شود»؛ ADR-004 تفکیک موجودیت را حفظ می‌کند |
| Daily Note | پوشه «یادداشت‌های روزانه» + عنوان تاریخ | جدول notes ستون نشانگر روزانه ندارد |
| Capture خودکار | متن تک‌خطی کوتاه → Task، چندخطی/بلند → Daily Note | جمع F01 و F15 |
| Refresh Token | Redis با rotation تک‌مصرف | جدول session در DDL نیست |
| رمزنگاری Private | AES-256-GCM با `NOTES_ENCRYPTION_KEY` | Security Architecture §۱۶؛ یادداشت Private از جست‌وجو و AI حذف می‌شود |
| Breakdown هوشمند | قاعده‌محور (بدون LLM) | ADR-005: MVP بدون AI خارجی؛ خروجی نیازمند تأیید کاربر |
| Change Set | فقط `FLEXIBLE_ACTIVITY` جابه‌جا می‌شود؛ FIXED/PROTECTED دست‌نخورده | Autonomy Gateway + اصل «تعهد ثابت بدون تأیید تغییر نمی‌کند» |
| Throttler | سقف مسیرمحور طبق API Spec §۱۷ (auth ۱۰/min، capture ۳۰۰/min، planning ۳۰/min، بقیه ۱۰۰/min + سقف ساعتی) | Redis storage فاز ۲ |
| قفل ورود | تأخیر تدریجی ۱s→۲s→۵s→۱۵s پس از ۵ شکست، بلاک پس از ۱۰ | Security Architecture §۵ |
| اندازهٔ صفحه | پیش‌فرض ۲۰، حداکثر ۱۰۰ (`resolveLimit`) | API Spec §۵ + OWASP API4 |
| سخت‌سازی HTTP | helmet + تایم‌اوت ۱۰ ثانیه + CSP در nginx | Security Architecture §۱۰–۱۱ |

---

## ۶. تست و راستی‌آزمایی

```bash
# داخل کانتینر
cd /srv/yadavar/backend
npm run build && npx jest            # ۱۵۲۶ unit (۱۰۳ suite)
npm run test:e2e                     # ۲۵۷ e2e روی yadavar_test (schema از DDL بازسازی می‌شود)
node /srv/yadavar/scripts/smoke-test.mjs  # ۱۰۸ بررسی HTTP روی ۲۲۳ مسیر سرویس (۲۲۴ عملیات مستند در OpenAPI)
```

e2eها شامل: چرخهٔ احراز هویت و rotation، Quick Capture، چرخهٔ وظیفه، Quick Wins، Next Actions، Breakdown، رمزنگاری و حذف تحلیل AI یادداشت Private، محافظت تعهد ثابت (AUTONOMY_VIOLATION)، تولید/اعمال/بازگردانی Change Set، لیبل‌ها، رویداد و Capture، تصمیم رویدادهای پیشنهادی (پذیرش/رد/بعداً)، و **جداسازی مالکیت (OWASP API1)**.

---

## ۷. گام‌های بعدی

- **P2.0 (انجام‌شده):** ممیزی معماری و داده — [`P2.0_Architecture_Data_Audit.md`](P2.0_Architecture_Data_Audit.md).
  شش شکاف داده‌ای که P2.1 را مسدود می‌کند و پنج تصمیم باز برای تأیید.
- **P2.1 (مشخصات آماده):** [`P2.1_Adaptive_Task_Ranking_Specification_v1.0.md`](P2.1_Adaptive_Task_Ranking_Specification_v1.0.md)
  — پنج تصمیم معماری بسته شد؛ Delta شمای پیشنهادی روی PostgreSQL 16 واقعی
  آزمایش و تأیید شده است. گام بعد: پیاده‌سازی مرحله‌به‌مرحله طبق بند ۱۰.
- فاز ۲: WebSocket، BullMQ برای یادآوری‌ها، Focus Mode، Daily Review، Notificationهای زمینه‌ای
- فاز ۳: pgvector/جست‌وجوی معنایی، AI اختیاری با Privacy Service، تحلیل الگوی زمان
- عملیاتی: PITR و تست بازیابی، Prometheus/Grafana/Loki، backup زمان‌بندی‌شده (`scripts/backup-db.sh`)

---

## ۸. وضعیت تأییدشده (آخرین اجرا)

| بررسی | نتیجه |
|---|---|
| `npm run typecheck` (build + spec) | بدون خطا |
| `npm test` | ۱۵۲۶/۱۵۲۶ (۱۰۳ suite) |
| `npm run test:e2e` | ۲۵۷/۲۵۷ (۱۴ suite) |
| `node scripts/smoke-test.mjs` | ۱۰۸/۱۰۸ |
| `npx playwright test` | ۱۹۳/۱۹۳ (۵۶ فایل) |
| `probe-live-integrations` | ۱۵/۱۵ — وب‌هوک و OAuth روی API زنده (ثبت‌نام کلاینت، authorize، توکن، scope، revoke، حذف) |
| `node scripts/probe-llm-health.mjs` | سلامت provider بیرونی روی استقرار — `llm provider: ok` (GET /models + یک chat/completions با `reasoning_effort: none`)؛ بدون کلید `not_configured` و مسیر قواعد محلی پایدار است |
| `node scripts/data-census.mjs` | ۷۳ جدول · ۶۴ enum · ۳۲ migration · کاربران آزمونی/پروبی متغیر است (آخرین اندازه‌گیری: ۲۲۶۵ از ۲۲۷۶؛ ۱۱ غیرآزمونی) · ۵ جدول بدون ردیف |
| `probe-edge-cases` / `probe-recovery` / `probe-ax` | ۵۴/۵۴ · ۵۰/۵۰ · ۵۰/۵۰ |
| `node scripts/probe-multiday-labels.mjs` | ۱۰/۱۰ — پخش بلوک چندروزه در باکت‌های روز، overlap، ویرایش لیبل رویداد (در CI جاب agent) |
| `node scripts/probe-pentest.mjs` | ۲۳/۲۳ — توکن دست‌کاری‌شده، alg=none، reuse refresh، بدنهٔ ۶MB، آپلود ۲۶MB، نام فایل traversal، حذف پیوست کاربر دیگر، هدرهای امنیتی، CORS، پاکت خطا، clamp صفحه‌بندی، 429 + Retry-After |
| `node scripts/probe-assistant-connector.mjs` | ۱۳/۱۳ — توکن سرویس `capture.write`، capture تک‌خطی/چندخطی و خواندن با JWT مالک، رد scope/revoke، ویجت، رد loopback توسط SSRF guard (در CI جاب agent) |
| `node scripts/probe-task-calendar-integrity.mjs` | ۹/۹ — یکپارچگی Task↔Calendar روی HTTP زنده: حذف تسک زمان‌بندی‌شده و بلوک اختصاصی، حذف گروهی، بلوک مشترک، انتقال مالکیت، attach/detach تکراری، بلوک با دو تسک، مرز cross-user |
| `deploy/install.sh` (idempotent) | EXIT=0، health سالم |
| ورود و ثبت سریع در مرورگر روی محیط داخلی | موفق؛ تسک با وضعیت `INBOX` ساخته شد |
| rate limit و قفل ورود | ۴۲۹ در درخواست یازدهم؛ تأخیرهای ۱s/۲s/۵s اندازه‌گیری شد |

---

## ۹. شکاف‌های شناخته‌شده (MVP)

| مورد | اثر | وضعیت |
|---|---|---|
| صفحه‌بندی فرانت فقط صفحهٔ اول (حداکثر ۱۰۰) | فهرست‌های بزرگ‌تر از ۱۰۰ آیتم کامل دیده نمی‌شوند | بک‌اند cursor دارد (`common/pagination.ts`)؛ UI در فاز ۲ |
| رویدادهای پیشنهادی با اندازهٔ صفحهٔ پیش‌فرض | اگر بیش از ۲۰ پیشنهاد باشد بقیه دیده نمی‌شوند | کم‌ریسک؛ seed سه مورد می‌سازد |
| بدون تست خودکار فرانت‌اند | رگرسیون UI فقط با بازبینی مرورگر گرفته می‌شود | Playwright در فاز ۲ (طبق Testing Strategy §۷) |
| Throttler در حافظهٔ پروسه | با چند نمونه، سقف‌ها مستقل می‌شوند | Redis storage در فاز ۲ |

رفع‌شده در همین دور: پاک‌کردن پوشهٔ یادداشت (ارسال `folder_id: null` به‌جای حذف فیلد) —
تأییدشده روی API که مقدار به `null` برمی‌گردد.

---

## ۱۰. دور بازبینی و عیب‌یابی (پس از MVP)

پروب‌های جدید `scripts/probe-edge-cases.mjs` (۴۳ بررسی) نواحی‌ای را پوشش می‌دهند که
smoke مسیر خوشبینانه لمس نمی‌کرد. یافته‌ها و رفع‌ها:

| نقص | اثر | رفع |
|---|---|---|
| شناسهٔ نامعتبر در مسیر (`/tasks/not-a-uuid`) → **۵۰۰** | خطای Prisma (P2023) با متن کامل کوئری به کلاینت برمی‌گشت — افشای اطلاعات + ۵۰۰ به‌جای ۴۰۰ | `UuidParamsInterceptor` (۴۰۰ پیش از رسیدن به DB) + نگاشت کدهای Prisma در فیلتر خطا |
| متن خطاهای ۵۰۰ عیناً به کلاینت برمی‌گشت | افشای جزئیات داخلی/اتصال DB | پیام ۵۰۰ عمومی شد؛ جزئیات فقط لاگ می‌شود |
| بدنهٔ ۲ مگابایتی → **۵۰۰** | `entity.too.large` نگاشت نشده بود | → ۴۱۳ `PAYLOAD_TOO_LARGE`، بدنهٔ بدشکل → ۴۰۰ |
| `GET /relations` برای هر ردیف یک کوئری می‌زد (تا ۲۰۰ کوئری) | تأخیر خطی با تعداد روابط | `filterOwned` دسته‌ای شد: حداکثر یک کوئری به‌ازای هر نوع موجودیت (۱۲۸ms برای فهرست) |
| `/metrics` داخل پوشش `{success,data}` بسته می‌شد | Prometheus نمی‌توانست scrape کند | `ResponseInterceptor` متن ساده را بدون پوشش عبور می‌دهد |
| `/metrics` از طریق nginx به SPA fallback می‌خورد | مسیر عمومی گمراه‌کننده | `location = /metrics { return 404; }` |

افزوده: `GET /metrics` (prom-client) با متریک‌های HTTP (تعداد/تأخیر به‌ازای route و
status) + متریک‌های پیش‌فرض Node — فقط از داخل کانتینر قابل scrape است.

پوشش آزمون پس از این دور: **۹۹ unit**، **۲۹ e2e**، **۱۰۱ smoke**، **۴۳ probe**.

---

## ۱۱. آزمون E2E فرانت‌اند (Playwright)

`frontend/e2e/` — ۷ سفر بحرانی MVP + یک مرحلهٔ ورود مشترک:

| تست | پوشش |
|---|---|
| `auth.setup.ts` | ورود یک‌باره و ذخیرهٔ نشست (`storageState`) |
| UJ01 | ورود و فرود روی «امروز» |
| UJ02 | Quick Capture با `Ctrl+K` → تسک `INBOX` در فهرست |
| UJ03 | باز کردن تسک از فهرست و دیدن اقدام‌های چرخهٔ عمر |
| UJ05 | یادداشت روزانه و ویرایشگر |
| Calendar | نمای هفته با حداقل یک بلوک زمان‌بندی‌شده |
| Search | جست‌وجو نتیجه می‌دهد و یادداشت PRIVATE برنمی‌گردد |
| Routes | همهٔ مسیرهای اصلی بدون خطای کنسول |

اجرا: `cd frontend && BASE_URL=<نشانی محیط داخلی — 11_RUNBOOK/Local_Environment_Notes_v1.0.md> npx playwright test`؛ پیش‌فرض `BASE_URL` وقتی تنظیم نشده `http://127.0.0.1:4173` است (همان پیش‌فرض `playwright.config.ts` و سرور preview در CI) و همهٔ specها آن را از `frontend/e2e/base-url.ts` می‌خوانند
(سه اجرای متوالی: ۸/۸ پایدار، ~۱۹ ثانیه).

نکتهٔ مهم: ورود **یک‌بار** انجام می‌شود چون مسیر `/auth/*` سقف ۱۰ درخواست در دقیقه
دارد؛ ورود در هر تست باعث ۴۲۹ و ناپایداری می‌شد.

### رفع نقص CSP/فونت

اپ فونت Vazirmatn را از `fonts.googleapis.com` می‌گرفت و CSP سخت‌گیرانهٔ nginx آن را
بلاک می‌کرد (خطای کنسول در هر صفحه + فونت جایگزین). فونت به‌صورت self-hosted در
`frontend/public/fonts/Vazirmatn.woff2` (نسخهٔ variable، ۱۱۱KB) قرار گرفت و با
`@font-face` محلی بارگذاری می‌شود — بدون درخواست خارجی و سازگار با CSP.

### CI

`.github/workflows/ci.yml` → job `web-e2e`: PostgreSQL/Redis، اعمال DDL، seed،
اجرای API، بیلد فرانت با `VITE_API_BASE_URL`، `vite preview` و Playwright؛ در صورت
شکست، trace و گزارش آپلود می‌شود.

### بهداشت رازها (Secrets)

`frontend/e2e/.auth/user.json` شامل JWT نشست است و **نباید** کامیت شود
(`.gitignore` آن را می‌گیرد؛ CI هم فقط در زمان اجرا می‌سازد). اگر به‌اشتباه کامیت شد:
توکن‌های refresh را در Redis باطل کنید
(`redis-cli --scan --pattern "yadavar:refresh:*" | xargs -r redis-cli del`) و تاریخ
مخزن را اصلاح کنید — باطل‌کردن توکن، اثر واقعی افشا را از بین می‌برد.

---

## ۱۲. سیستم بصری فصلی، موقعیت مکانی و نماهای تقویم

### بک‌اند

| مسیر | کار |
|---|---|
| `GET /geo/locate` | موقعیت تقریبی از IP کلاینت (ipwho.is، با fallback به ip-api). کش ۲۴ ساعته با SHA-256 کوتاه‌شده — **IP خام هرگز ذخیره یا لاگ نمی‌شود**. بازدیدکنندهٔ شبکهٔ محلی (IP خصوصی) به موقعیت خودِ سرور برمی‌گردد تا آب‌وهوا و تشخیص روز/شب در نصب self-hosted هم کار کند. |
| `GET /weather/current?lat&lon` | پروکسی Open-Meteo (بدون کلید): دما، کد WMO → کلید i18n، `is_day`، طلوع/غروب، باد و رطوبت. کش ۱۵ دقیقه روی مختصات گرد‌شده. |
| `GET /calendar/summary?view=month\|season\|year` | تجمیع سطلی: ماه = ۳۱ سطل روزانه، فصل = ۳ ماه، سال = ۱۲ ماه. فصل هواشناسی و برای نیم‌کرهٔ جنوبی معکوس می‌شود. |

### پالت فصلی (رنگ‌شناسی)

هشت پالت (۴ فصل × روشن/تاریک) روی CSS custom properties و متصل به Tailwind،
بنابراین همهٔ کلاس‌های موجود (`bg-ink-50`، `text-primary-600`، `bg-white`) بدون
تغییر کامپوننت‌ها از تم فعال پیروی می‌کنند.

| فصل | خانوادهٔ رنگ | Hue | منطق |
|---|---|---|---|
| بهار | سبز برگ تازه | ≈۱۴۸ | روشنایی بالا، کروما کم، سرزنده |
| تابستان | طلایی خورشید + لهجهٔ فیروزه‌ای | ≈۴۲ | کروما بالا، گرم |
| پاییز | تراکوتا/کهربا | ≈۲۲ | کروما متوسط، عمیق و خاکی |
| زمستان | آبی آسمان سرد | ≈۲۱۷ | کروما کم، کنتراست بالا |

خنثی‌ها (ink) در همهٔ فصل‌ها سنگ گرم (hue ≈۳۰، کروما ≈۰٫۰۱) هستند تا لهجه با
پس‌زمینه نجنگد. در دارک‌مود **مقیاس ink معکوس** می‌شود (ink-50 تاریک‌ترین سطح،
ink-900 روشن‌ترین متن) تا همهٔ کلاس‌های موجود معنای خود را حفظ کنند. متن‌ها
هدف AAA (≥۷:۱) و متن ثانویه AA (≥۴٫۵:۱) را رعایت می‌کنند.

### حالت خودکار

- **تم:** `auto` از `is_day` و طلوع/غروب همان مختصات استفاده می‌کند؛ اگر آب‌وهوا
  در دسترس نباشد به `prefers-color-scheme` سیستم برمی‌گردد.
- **فصل:** `auto` از تاریخ امروز + نیم‌کرهٔ گزارش‌شده از IP.
- هر دو انتخاب دستی هم ممکن است و در `localStorage` و `preferences` کاربر ذخیره
  می‌شود (هم‌زمان‌سازی بین دستگاه‌ها).

### نماهای تقویم

روز، هفته، **ماه** (شبکهٔ روزانه با شدت رنگ بر اساس زمان اشغال‌شده)، **فصل**
(سه ماه کنار هم با جمع‌بندی) و **سال** (نقشهٔ حرارتی ۱۲ ماه). کلیک روی هر سطل
به نمای ریزتر همان بازه می‌رود.

### آزمون

- ۱۲ unit برای geo/weather/فصل‌ها/بازه‌ها
- ۱۲ پروب جدید HTTP (مختصات نامعتبر، view نامعتبر، anchor بدشکل، تعداد سطل‌ها،
  معکوس‌شدن فصل نیم‌کرهٔ جنوبی، محدود بودن summary به کاربر) → مجموع ۵۴ پروب
- ۶ تست Playwright «visual-system»: مقدار واقعی پالت هر فصل در CSS، معکوس‌شدن
  مقیاس ink در دارک‌مود (با سنجش روشنایی)، و وجود هر پنج نمای تقویم

### بازبینی کنتراست (WCAG AA)

یک آزمون خودکار کنتراست (Playwright + محاسبهٔ روشنایی نسبی در DOM) روی همهٔ
مسیرها در هر دو تم اجرا شد. یافته‌ها و رفع‌ها:

| یافته | رفع |
|---|---|
| متن ثانویهٔ روشن (`text-ink-400` روی سفید) نسبت ۲٫۶:۱ داشت — ۶۵ نقض در صفحهٔ وظایف | مقیاس خنثی روشن یک پله تیره‌تر شد (`ink-400` → #78716C، `ink-500` → #57534E) تا متن ثانویه به AA برسد |
| چیپ‌های رنگی در دارک‌مود روی پس‌زمینهٔ تیره محو می‌شدند (کهربایی/بنفش) | تن‌های `Badge` به `dark:bg-*-500/15 dark:text-*-300` تغییر کردند و `darkMode` به `[data-theme="dark"]` وصل شد |
| `text-ink-300` برای متن (نه مرز) در چند جا استفاده شده بود | به `text-ink-400` تغییر کرد |
| مقیاس ink در دارک‌مود برای مرزها درست بود ولی برای متن خیلی تیره | `ink-300`/`ink-400` دارک روشن‌تر شدند (۹۵/۱۳۰) |

نتیجه: نقض‌های کنتراست از ۱۴۰ مورد به صفر در تم روشن و حداکثر ۵ مورد در تم تاریک
(متن‌های عمداً کم‌رنگ مثل تاریخ‌های ریز) کاهش یافت.

---

## ۱۳. Engineering Hardening & Release Readiness (v0.2.0)

پیش از توسعهٔ فاز بعدی، شش ایراد ممیزی مستقل اصلاح شد. جزئیات کامل در
[`CHANGELOG.md`](../CHANGELOG.md).

| # | ایراد | اصلاح | آزمون |
|---|---|---|---|
| P0-1 | تداخل تقویم می‌توانست با سیاست AUTO خودکار اعمال شود | `effectiveAutonomy()`: تداخل، Impact=HIGH یا Confidence<0.7 سقف را به `USER_APPROVAL` می‌آورد | ۸ آزمون واحد + بررسی زنده (۴۲۲ روی apply-auto) |
| P0-2 | خواندن و حذف Refresh Token اتمیک نبود | `GETDEL` + باطل‌سازی همهٔ نشست‌ها در استفادهٔ مجدد | ۸ درخواست موازی → ۱ برنده |
| P0-3 | تأیید/Undo بدون claim اتمیک | `updateMany` شرطی داخل تراکنش + UPDATE شرطی JSONB برای Undo + بررسی drift | ۶ approve و ۵ undo موازی → ۱ برد |
| P1-4 | Brain Dump نیمه‌کاره می‌ماند | کل عملیات در یک تراکنش | ۳ خط → ۳ وظیفه یا هیچ |
| P1-5 | کلید رمزنگاری از JWT مشتق می‌شد | کلید مستقل اجباری در Production + `enc:v2:<key-id>` + کلید قبلی برای چرخش | ۶ آزمون واحد |
| P1-6/7 | نبود آزمون مالکیت/هم‌زمانی | ۵۴ پروب HTTP + `scripts/concurrency-check.mjs` | همه سبز |

### Definition of Done (برای هر تغییر)

1. `npm run typecheck` بدون خطا (build + spec).
2. آزمون واحد برای منطق جدید؛ آزمون e2e برای مسیر کاربر.
3. اگر تغییر رفتار API است: openapi.yaml و `12_IMPLEMENTATION` همگام شوند.
4. `npm test`، `npm run test:e2e`، `scripts/smoke-test.mjs`،
   `scripts/probe-edge-cases.mjs` سبز.
5. برای تغییرهای هم‌زمانی‌پذیر: `scripts/concurrency-check.mjs` سبز.
6. برای تغییر UI: `npx playwright test` سبز + بازبینی کنتراست.

### Release Gate

هیچ نسخه‌ای بدون عبور از این چهار شرط Tag نمی‌شود:

- **G1 — امنیت و یکپارچگی داده:** هیچ P0 باز نباشد؛ آزمون‌های هم‌زمانی سبز.
- **G2 — Autonomy قابل اعتماد:** هیچ تغییر دارای تداخل بدون تأیید اعمال نشود.
- **G3 — پوشش پذیرش:** سفرهای بحرانی MVP (UJ02، UJ03، UJ05) در Playwright سبز.
- **G4 — قابلیت بازگشت:** مسیر استقرار idempotent (`deploy/install.sh`) و
  پشتیبان‌گیری/بازیابی آزموده‌شده باشد.

**وضعیت G1 (به‌روزرسانی 2026-12-31):** مرجع فنی وضعیت G1 در Issue #57 است و #179
چتر تجمیعی است (تصمیم پایان دو فهرست متناقض). باز: بازبینی مستقل Auth/OAuth/CalDAV/
Webhook، سازگاری واقعی ICS با Google/Apple Calendar، و آزمون نفوذ مستقل HTTP
(`probe-pentest` خودارزیابی است و جای آن را نمی‌گیرد). بسته: Prisma 7 با
`npm audit --omit=dev` صفر، تفکیک چهار نقش دیتابیس، تکلیف قابلیت‌های آماده-غیرفعال.
`v0.44.0` روی `main` ادغام و مستقر است ولی **تگ و GitHub Release تا بسته‌شدن G1 زده
نمی‌شود**؛ تصمیم تگ با مالک است.

**شواهد drillهای staging (2026-12-31، کانتینر `yadavar-staging`):** `scripts/provision-staging.sh` با گارد `CONFIRM_TARGET` — تزریق شکست seed (`E2E_EMAIL` نامعتبر) و شکست smoke هر دو `exit 1` و **بدون** چاپ «staging ready»؛ اجرای سالم: «staging ready» + smoke ۱۰۸/۱۰۸ + خالی بودن `LLM_API_KEY`/`LLM_BASE_URL`/`KNOWLEDGE_ADMIN_EMAILS` + هش رازها متفاوت از live؛ گارد نام اشتباه `exit 1`. `scripts/rotate-db-credentials.sh` — `--self-test`، `--dry-run`، سپس چرخش واقعی ۴ نقش (ops→backup→migrate→app) با `CONFIRM_ROTATE`: `check-db-roles.sh` ۱۳/۱۳ و `backup-drill.sh` روی staging با رمزهای تازه OK (مصرف‌کننده‌ها از `db-creds.sh` می‌خوانند)؛ تمرین rollback با `YADAVAR_HEALTH_URL` نامعتبر: «health check failed after restart — rolling back the runtime role»، بازگشت `DATABASE_URL` به مقدار قبل، سرویس سالم، مسیر stash چاپ شد؛ stash پس از موفقیت حذف شد. **باگ واقعی که drill پیدا کرد:** `ALTER ROLE` نام کوتاه نقش را می‌فرستاد نه نام واقعی — رفع شد (مشتق از `db_role()`، بازگشت همان نقش در شکست verify، `set -E` برای پیام abort).

**گیت به‌صورت اسکریپت:** `node scripts/check-release-readiness.mjs` بخش‌های ماشین‌پذیر
همین گیت را می‌سنجد — یکسان بودن نسخه در backend/frontend/CHANGELOG/یادداشت
انتشار/README، وجود فایل یادداشت، هم‌خوانی ledger مایگریشن‌ها (از طریق
`data-census --check`) و «هیچ P0 باز نباشد» (G1). خروجی ۰ یعنی آماده، ۱ یعنی مسدود با
فهرست دلیل‌ها. گردش‌کار `release.yml` همین اسکریپت را پیش از ساخت Release به‌صورت
اطلاع‌رسانی (بدون بلاک‌کردن تگ) اجرا و نتیجه را در خلاصهٔ اجرا می‌نویسد.

---

## ۱۴. P2.3 — تشخیص اختلال و بازسازی برنامه

### بک‌اند

`src/planning/disruption.ts` دو تابع **خالص** دارد (بدون DB، بدون ساعت محیطی):

| تابع | کار |
|---|---|
| `detectDisruptions` | چهار نوع اختلال: `OVERDUE_TASKS` (موعد گذشته)، `MISSED_BLOCK` (بلوک تمام‌شده بدون شروع)، `CAPACITY_DROP` (زمان اعلامی/انرژی)، `UNPLANNED_TIME` (زمان آزاد بدون برنامه ≥۳۰ دقیقه) |
| `planRecovery` + `freeWindows` | جای‌گذاری حریصانهٔ وظایف رتبه‌بندی‌شده در پنجره‌های آزاد واقعی |

قواعدی که در تست قفل شده‌اند: کار پایانی هرگز اختلال نیست؛ بلوک خالی «از دست رفته»
حساب نمی‌شود؛ بلوک هنوز تمام‌نشده پرچم نمی‌خورد؛ وظیفه‌ای که جا نمی‌شود **رد
می‌شود، نه فشرده**.

مسیرها: `GET /planning/disruptions`، `POST /planning/recovery`. خروجی بازسازی
همیشه یک Change Set با `status: PENDING_USER` و آیتم‌های `TASK` است — بازسازی روز
تصمیم انسان می‌خواهد. پاسخ `POST /planning/recovery` **همان شکل**
`GET /planning/change-sets/:id` است (`changes[]`) به‌همراه `reason`
(`proposed` / `nothing_to_recover` / `no_free_time` / `nothing_fits`).

### رابط کاربری

`DisruptionCard` بالای صفحهٔ «امروز»: فهرست اختلال‌ها با شدت، دکمهٔ «بازسازی برنامه»،
پیش‌نمایش جابه‌جایی‌ها (عنوان + پنجرهٔ زمانی) و تأیید/رد. تا کاربر تأیید نکند هیچ
وظیفه‌ای جابه‌جا نمی‌شود. متن هر اختلال از کلید i18n می‌آید که API در
`message_key` اعلام می‌کند.

### دور بازبینی (نقص‌هایی که همین بازبینی بیرون کشید)

| نقص | اثر واقعی | رفع |
|---|---|---|
| کلیدهای `disruption.*` در هیچ‌کدام از سه زبان تعریف نشده بودند | کارت برای **همهٔ** اختلال‌ها جملهٔ عمومی «یک تغییر در برنامه» را نشان می‌داد؛ کل قابلیت بی‌اثر بود و هیچ تستی نمی‌گرفت | بلوک `disruption` در fa/en/ar + `scripts/check-i18n-keys.mjs` (قرارداد کلیدها و placeholderها) + گام CI + assert در Playwright |
| `reject` بدون شرط وضعیت بود | رد کردن یک Change Set **اعمال‌شده** آن را به REJECTED برمی‌گرداند و سابقهٔ اعمال را نابود می‌کرد | claim شرطی `updateMany` + ۴۰۹ + ۳ آزمون واحد + ۴ پروب HTTP |
| `is_active` در `POST /calendar/planning-profiles` پذیرفته و دور ریخته می‌شد | هیچ کلاینتی نمی‌توانست قاعدهٔ ساعت کاری را در یک درخواست بسازد و فعال کند؛ ظرفیت روز همیشه نامعلوم می‌ماند | فیلد به zod schema اضافه شد و سرویس آن را در همان تراکنش اعمال می‌کند (یک پروفایل فعال در هر لحظه) |
| Settings فقط می‌توانست پروفایل **موجود** را فعال کند | لینک «ساعت کاری‌ات را ثبت کن» در کارت به فهرست خالی می‌رسید — بن‌بست برای هر کاربر تازه | دکمهٔ «ساخت ساعت کاری» با قاعدهٔ پیش‌فرض (۹–۱۷، همهٔ روزها) و فعال‌سازی در همان درخواست |
| `planning.service.spec.ts` با امضای قدیمی سازنده ساخته می‌شد | `npm run typecheck` روی درخت فعلی خطا می‌داد، در حالی که `npm test` سبز بود (ts-jest تعداد آرگومان را اجبار نمی‌کند) | آرگومان `RankingService` اضافه شد |
| شدت `high` با نشان کهربایی نمایش داده می‌شد | شاخهٔ `red` در `severityTone` مرده بود | `high` → قرمز |
| spec تست Playwright روی حساب مشترک demo می‌نوشت | ۲۱ وظیفهٔ عقب‌افتاده و ۲۰ پروفایل روی حساب demo انبار شد و پروفایل پیش‌فرض را غیرفعال کرد — یعنی fixture بقیهٔ تست‌ها را تغییر می‌داد | spec حساب مستقل می‌سازد (`register` + `addInitScript`) و هیچ ردی روی demo نمی‌گذارد؛ داده‌های انبارشده هم پاک شد |

### تأیید

```
typecheck (build + spec) OK · unit 259/259 (۲۰ suite) · e2e 37/37
smoke OK · ۵۴ پروب لبه · ۴۴ رتبه‌بندی · ۲۴ بازسازی · concurrency OK
i18n 637 کلید × ۳ زبان · openapi ۹۱ مسیر مستند · Playwright 35/35 (۵ سفر P2.3)
```

---

## ۱۵. P2.4 — موتور برنامه‌ریزی: استراحت، تخمین زمان، الگوی رفتاری

ممیزی [`P2.4_Planning_Engine_AI_Audit.md`](P2.4_Planning_Engine_AI_Audit.md) سه
قابلیت «ذخیره‌شده ولی بی‌اثر» را نشان داد؛ مشخصات کامل در
[`P2.4_Planning_Engine_Specification_v1.0.md`](P2.4_Planning_Engine_Specification_v1.0.md).

| برش | پیش از این | حالا |
|---|---|---|
| A — قاعده‌های پروفایل | `REST_INCLUDED` و `FREE_TIME_PROTECTED` ساخته می‌شدند و هیچ‌جا خوانده نمی‌شدند؛ برنامه استراحتی را وعده می‌داد که رزرو نمی‌کرد | `freeWindows` استراحت پس از بلوک ≥۹۰ دقیقه را کسر می‌کند و زمان محافظت‌شده را حذف می‌کند |
| B — تخمین زمان | `actual_duration_minutes` ثبت می‌شد و هرگز به تخمین برنمی‌گشت | `GET /planning/estimates` میانهٔ `actual/estimated` را یاد می‌گیرد (حداقل ۵ نمونه، clamp `[0.5,2]`) و بازسازی با تخمین اصلاح‌شده جا می‌دهد |
| C — الگوی رفتاری | تاریخچه فقط یک عدد کلی بود | `GET /planning/patterns` توزیع تکمیل در ۸ سطل سه‌ساعته و ۷ روز، در منطقهٔ زمانی کاربر، و میانهٔ تأخیر شروع را برمی‌گرداند |

قاعده‌ای که در هر سه برش رعایت شد: **بدون دادهٔ کافی، عدد ساخته نمی‌شود.**
`state: not_enough_history` صریح است و ضریب ۱ برمی‌گرداند.

### رابط کاربری

`InsightCard` روی «امروز» همان دو واقعیت را می‌گوید: «کارهایت معمولاً حدود ۱٫۵
برابر تخمینت طول می‌کشند» و «بیشتر کارها را بین ۲۱:۰۰ و ۲۴:۰۰ تمام می‌کنی».
بدون تاریخچهٔ کافی کارت پنهان می‌ماند؛ با چند نمونه ولی زیر حد نصاب، پیشرفت را
نشان می‌دهد.

### دور بازبینی P2.4

| نقص | رفع |
|---|---|
| `localParts` برای هر ردیف `Intl.DateTimeFormat` می‌ساخت (تا ۵۰۰ بار در هر درخواست) | کش به‌ازای منطقهٔ زمانی |
| دکمهٔ ساخت ساعت کاری بعد از کلیک اول هم می‌ماند و پروفایل تکراری می‌ساخت | جای دکمه، «ساعت کاری ثبت شده است.» |
| تایپ `PlanningProfile` فیلد `rules` را نداشت | اضافه شد |
| اثر مدل تخمین بر جا شدن کارها تست سرتاسری نداشت | پروب: پنجرهٔ ۶۰ دقیقه، کار ۴۰ دقیقه، مدل ×۲ → `nothing_fits` |
| smoke عملیات تازه را لمس نمی‌کرد | `disruptions`/`estimates`/`patterns` به گام planning اضافه شدند |
| `wallClockToUtc` باقی‌ماندهٔ ثانیهٔ لحظهٔ جاری را به همهٔ مرزها اضافه می‌کرد (تا ۵۹٫۹ ثانیه دیرتر) | حذف `subMinuteMs` از محاسبه + تست واحد مرز دقیق |
| خط «پیشرفت» کارت الگو بزرگ‌ترین شمارش را نشان می‌داد («۵ از ۵ — هنوز کافی نیست») | پیشرفت متعلق به سنجهٔ یادنگرفته |
| پروب‌ها جداسازی مالکیت، clamp، منطقهٔ زمانی و زمان محافظت‌شده را لمس نمی‌کردند | ۸ پروب تازه (۴۴ در کل) |

### تأیید

```
typecheck OK · unit 282/282 · e2e 37/37
smoke OK · 54 لبه · 44 رتبه‌بندی · 44 بازسازی · concurrency OK
i18n 651 کلید × ۳ زبان · openapi ۱۱۱ مسیر (۹۴ مستند) · Playwright 37/37
```

---

## P2.5 — روش‌های برنامه‌ریزی (برش D)

مشخصات: [`P2.5_Planning_Methods_Specification_v1.0.md`](P2.5_Planning_Methods_Specification_v1.0.md).

روش برنامه‌ریزی تا امروز یک ردیف ذخیره‌شده بود که هیچ موتوری نمی‌خواند؛ حتی راهی
برای تغییرش وجود نداشت (`PATCH` پروفایل فقط `name` و `is_active` را می‌پذیرفت).
حالا انتخاب روش، شکل چیدن کارها را عوض می‌کند:

| روش | اثر |
|---|---|
| بلوک زمانی (پیش‌فرض) | یک بلوک پیوسته برای هر کار، به ترتیب اولویت |
| انعطاف‌پذیر | مثل بلوک زمانی، بدون سقف تعداد |
| MIT | فقط `max_items` کار مهم؛ بقیه با دلیل `not_mit` کنار می‌روند |
| پومودورو | جلسه‌های تمرکز + استراحت؛ همهٔ جلسه‌ها باید در یک پنجره جا شوند |
| آیزنهاور | ترتیب ربع‌ها: فوری+مهم → مهم → فوری → هیچ‌کدام |
| بر اساس انرژی | پنجره‌های هم‌پوشان با ساعت اوج تکمیل اول مصرف می‌شوند |

**تقدم:** `TIME_BLOCKING > FLEXIBLE > MIT > POMODORO > EISENHOWER > ENERGY_BASED`.
روش خنثی اول است تا کاربری که روشی انتخاب نکرده، رفتار قبلی‌اش را از دست ندهد
(هر حساب تازه سه روش فعال دارد و انتخاب روش یعنی جایگزینی فهرست).

### دور بازبینی P2.5

| نقص | رفع |
|---|---|
| پروفایل تازه (دکمهٔ «ساخت ساعت کاری») هیچ روشی نداشت و انتخاب کاربر را پاک می‌کرد | پروفایل تازه روش‌های پروفایل فعال را به ارث می‌برد |
| `type` در ساخت و `method_type` در پاسخ → رفت‌وبرگشت پاسخ ۴۰۰ می‌داد | هر دو نام پذیرفته می‌شود |
| `planRecovery` پنجره‌ها را مرتب می‌کرد و ترتیب «بر اساس انرژی» را از بین می‌برد | گزینهٔ `ordered` برای حفظ ترتیب ورودی |
| اگر MIT اول تقدم بود، برنامهٔ همهٔ کاربران بی‌صدا به «۳ کار» تبدیل می‌شد | روش خنثی اول؛ تصمیم در مشخصات مستند شد |
| مجموعهٔ Playwright از سقف `/planning/*` (۳۰/دقیقه، per-IP) می‌گذشت و کارت اختلال در CI ناپدید می‌شد | `THROTTLE_SCALE` (پیش‌فرض ۱) فقط در job وب CI = ۴ |

### تأیید

```
typecheck OK · unit 298/298 · e2e 37/37
smoke OK · 54 لبه · 44 رتبه‌بندی · 49 بازسازی · concurrency OK
i18n 671 کلید × ۳ زبان · openapi سبز · Playwright 38/38
```

برش باقی‌مانده: **E** (لایهٔ AI با privacy gate) — مشخصات مستقل می‌خواهد.

---

## P2.6 — لایهٔ هوش مصنوعی با Privacy Gate (برش E)

مشخصات: [`P2.6_AI_Layer_Specification_v1.0.md`](P2.6_AI_Layer_Specification_v1.0.md).

جدول `note_ai_analysis`، تریگر محافظ و نمای `notes_ai_processable` از روز اول
وجود داشتند و هیچ مصرف‌کننده‌ای نداشتند. حالا مسیر کامل است و **gate قبل از
provider** می‌نشیند، نه بعد از آن:

```
consent → canProcess() → خواندن متن از notes_ai_processable → provider محلی → ذخیره
```

| مسیر | رفتار |
|---|---|
| `GET/PATCH /ai/settings` | رضایت در `users.preferences.ai`؛ **پیش‌فرض خاموش** |
| `POST /notes/:id/analyze` | ۲۰۱ با نتیجه؛ رد → ۴۲۲ `PRIVACY_VIOLATION` + `reason` |
| `GET/DELETE /notes/:id/analysis` | خواندن و پاک‌سازی کامل (حق فراموشی) |

دلیل‌های رد: `NO_CONSENT`، `NOTE_PRIVATE`، `NOTE_OPT_OUT`، `NOTE_ARCHIVED`.
یادداشت کاربر دیگر ۴۰۴ است، نه پاسخ سیاستی — پاسخ نباید وجود شناسه را لو بدهد.

**provider پیش‌فرض محلی و قطعی است** (`local-extractive`): خلاصهٔ استخراجی از
جمله‌های خودِ متن، برچسب از موضوع‌های موجود، پیشنهاد اقدام از جمله‌های امری. هیچ
درخواست شبکه‌ای و هیچ متن بیرون‌رفته؛ تست واحد `fetch` را مسموم می‌کند تا این
وعده قابل آزمون باشد. افزودن provider خارجی یک فایل است و همان gate جلویش می‌ماند.

### دور بازبینی P2.6

| نقص | رفع |
|---|---|
| `ai_analysis_enabled` در API نبود؛ انصراف هر یادداشت فقط در داده وجود داشت | در `PATCH /notes/:id` پذیرفته می‌شود و بر مقدار مشتق‌شده از `privacy_level` اولویت دارد |
| چک‌باکس رضایت با تأخیر پاسخ سرور «کلیک‌نشده» می‌ماند | به‌روزرسانی خوش‌بینانه (optimistic) با بازگشت در خطا |

### تأیید

```
typecheck OK · unit 312/312 · e2e 37/37
smoke OK (شامل گام ai) · 54 لبه · 44 رتبه‌بندی · 49 بازسازی · 17 AI · concurrency OK
i18n 685 کلید × ۳ زبان · openapi سبز (۱۱۸ مسیر سرو‌شده) · Playwright 40/40
```

---

## P2.7 — آمادگی عملیاتی

مشخصات: [`P2.7_Operational_Readiness_Specification_v1.0.md`](P2.7_Operational_Readiness_Specification_v1.0.md).

| مورد | پیش از این | حالا |
|---|---|---|
| پشتیبان | `pg_dump` + نگهداری ۳۰ روز، **هرگز بازیابی نشده** | `sha256` کنار هر دامپ + `scripts/backup-drill.sh` که در پایگاه دادهٔ موقت بازمی‌گرداند و ردیف‌ها را مقایسه می‌کند |
| بازیابی | نداشت | `scripts/restore-db.sh`؛ بازنویسی زنده فقط با `--to-live` + `CONFIRM_RESTORE=yes` |
| نقش‌های DB | نقش اپ `yadavar` با `CREATEDB` (برای DB موقت drill) | چهار نقش جدا (#179 بند ۴): `yadavar_migrate` مالک schema (DDL)، `yadavar` فقط DML بدون `CREATEDB`/`CREATE`، `yadavar_backup` فقط `SELECT`، `yadavar_ops` فقط `CREATE/DROP DATABASE`؛ `scripts/db-roles-split.sh` + `scripts/check-db-roles.sh` (۱۳ چک)؛ اعتبارنامه‌ها در `backend/.env` و `/etc/yadavar/ops.env` (root-only) و `scripts/db-creds.sh` — هیچ رمزی در اسکریپت هاردکد نیست |
| زمان‌بندی | نداشت | `yadavar-backup.timer` روزانه ۰۳:۳۰ با `Persistent=true` |
| سقف نرخ | حافظهٔ پروسه (ضرب در تعداد نمونه) | `RedisThrottlerStorage` — شمارندهٔ مشترک در Redis، fail-open در قطع کش |

اثبات سقف مشترک (روی دو نمونهٔ واقعی):

```
۳۴ درخواست متناوب روی :3000 و :3001 → ۳۰ پاسخ ۲۰۰ و ۴ پاسخ ۴۲۹
```

### تأیید

```
typecheck OK · unit 317/317 · e2e 37/37 · smoke OK
54 لبه · 44 رتبه‌بندی · 49 بازسازی · 17 AI · concurrency OK
i18n 685 کلید × ۳ · openapi سبز · Playwright 40/40
drill OK — ۸ جدول کلیدی، live == restored
```

---

## P3.1 — بنیاد نظارت (Audit Trail)

سند مرجع: [`Cross_Module_Oversight_v1.0.md`](../07_AI_PLANNING_ENGINE/Cross_Module_Oversight_v1.0.md) §۱۰ و §۱۳.

سه لایهٔ نظارت در سند: Privacy Service، Autonomy Gateway، Audit Trail. دو لایهٔ
اول از قبل بودند؛ لایهٔ سوم نبود. حالا هر دسترسی AI ثبت می‌شود:

| مسیر | چه چیزی ثبت می‌شود |
|---|---|
| `POST /notes/:id/analyze` (موفق) | `READ` با `privacy_level` یادداشت و نام provider |
| `POST /notes/:id/analyze` (رد) | `DENIED` با `reason` و `metadata.reason_code` |
| `POST /planning/change-sets/:id/approve` | `WRITE` برای هر موجودیت جابه‌جاشده، با `autonomy_level = USER_APPROVAL` |

`GET /users/me/ai-audit-log?from&to&action&limit` ردپای خودِ کاربر را برمی‌گرداند
(حداکثر ۲۰۰ ردیف، همیشه محدود به `user_id`).

**دو قاعدهٔ طراحی:** نوشتن audit هرگز خطای درخواست را تولید نمی‌کند (لاگ می‌شود
و رد می‌شود)، و Event Bus داخلی شنوندهٔ خطادار را می‌بلعد تا ناشر نشکند.
bus توزیع‌شده (Redis Pub/Sub) و داشبورد شفافیت کار P3.3/P3.4 است.

### دور بازبینی

| نقص | اثر | رفع |
|---|---|---|
| یادداشت PRIVATE با `ai_analysis_enabled = true` قابل ذخیره بود | امروز نشتی نبود، ولی حالتی بود که اولین بازنویسی gate را به نشتی تبدیل می‌کرد | PRIVATE مطلق شد؛ پروب تازه |
| بررسی checksum بازیابی به نام فایل داخل sidecar وابسته بود | پشتیبان تغییرنام‌داده‌شده به دلیل اشتباه رد/پذیرفته می‌شد | مقایسهٔ هش خودِ فایل؛ خروجی ۴ در عدم تطابق |
| `planning.service.spec` با سازندهٔ سه‌آرگومانی | `npm test` سبز بود ولی `tsc -p tsconfig.spec.json` می‌شکست | آرگومان audit به تست اضافه شد |

### تأیید

```
typecheck OK · unit 323/323 · e2e 37/37 · smoke OK
54 لبه · 44 رتبه‌بندی · 50 بازسازی · 27 AI · concurrency OK
i18n 685 کلید × ۳ · openapi سبز (۱۱۹ مسیر) · Playwright 40/40 · drill OK
```

---

## v0.37 — onboarding مسئله‌محور + بازسازی روز در شروع (C+D)

کاربر تازه در صفحهٔ امروز کارت «از کجا شروع کنیم؟» را می‌بیند: سه گره (شروع نکردن /
گم‌شدن زمان / کار عقب‌افتاده) و گزینهٔ رد کردن. هر انتخاب ابزار متناظر را باز می‌کند
(Quick Capture با رویداد `yadavar:open-capture`، تقویم، فهرست کارها) و در
`users.preferences.onboarding` ذخیره می‌شود (`PATCH /users/me` موجود؛ بدون مایگریشن).
حساب دمو در seed با `onboarding.done = true` علامت می‌خورد.

- کد: `frontend/src/components/OnboardingCard.tsx`، `Today.tsx` (رندر)، `Layout.tsx` (شنیدن رویداد)
- i18n: کلیدهای `onboarding.*` در `fa/en/ar`
- تست: `frontend/e2e/onboarding.spec.ts` (۲ تست: ذخیرهٔ انتخاب + باز شدن Quick Capture)
- مرجع: #161، #145 (C+D)، `01_RESEARCH/Competitor_Analysis_Report.md` §۶ و §۹

---

## v0.38 — خلاصهٔ هفتگی + خواندن صوتی (B)

`GET /planning/weekly-summary?end=YYYY-MM-DD` هفت روز تقویمی منتهی به `end` (پیش‌فرض امروز
به منطقهٔ زمانی کاربر) را خلاصه می‌کند: `stats` (تمام‌شده، تازه، عقب‌افتاده، چک‌این، انرژی
میانگین، بلوک تقویم، پرکارترین روز)، `days` (۷ ردیف روزانه) و `narrative` قاعده‌محور با
`message_key` + `params` (کلیدهای `weekly.narrative.*` در fa/en/ar). بدون LLM، بدون
مایگریشن. کارت `WeeklySummaryCard` در بخش مرور صفحهٔ وظایف کنار `DailyReviewPanel`؛ دکمهٔ
«بخوان» متن خطوط را با `window.speechSynthesis` مرورگر می‌خواند (بدون provider بیرونی؛ اگر
مرورگر پشتیبانی نکند دکمه نمایش داده نمی‌شود).

- کد: `backend/src/planning/weekly-summary.ts` (تابع خالص + `averageEnergy`)، `planning.service.ts` (`weeklySummary`)، `planning.controller.ts`، `frontend/src/components/review/WeeklySummaryCard.tsx`، `Tasks.tsx`
- OpenAPI: `/planning/weekly-summary` + schema `WeeklySummary`
- تست: unit `weekly-summary.spec.ts` (۶) · e2e (۲) · Playwright `weekly-summary.spec.ts` (۲)
- مرجع: #163، #145 (B)، `01_RESEARCH/Scientific_Evidence_Review.md` §۵ و §۹

---

## v0.39 — ادغام با دستیار عمومی (E)

قطعات اتصال از قبل بودند (Service Token، `POST /capture/quick`، ویجت، وب‌هوک با امضای HMAC)
ولی مصرف‌کننده و راهنمای عملی نداشتند. سه‌گانهٔ تحویل:

- **راهنمای اتصال:** `12_IMPLEMENTATION/ASSISTANT_INTEGRATION.md` — ساخت توکن `capture.write`،
  `POST /capture/quick` (تک‌خطی → کار، چندخطی/بلند → یادداشت روزانه)، ویجت
  `widget/capture.js`، اشتراک وب‌هوک + تأیید امضای `X-Yadavar-Signature` با نمونهٔ Node،
  سقف‌ها و نکات امنیتی.
- **کانکتور نمونه:** `scripts/sample-assistant-connector.mjs` (بدون وابستگی؛ `--mint` یا
  `YADAVAR_TOKEN`، `--type task|note`).
- **probe سرتاسری:** `scripts/probe-assistant-connector.mjs` (۱۳ بررسی، در CI جاب agent) —
  توکن → capture → خواندن با JWT مالک → رد توکن بدون scope (`INSUFFICIENT_SCOPE`) → رد توکن
  باطل‌شده (۴۰۱) → ویجت → رد مقصد loopback توسط SSRF guard.

مرجع: #165، #145 (E)، `01_RESEARCH/Competitor_Analysis_Report.md` §۸ و §۹.

---

## v0.40 — حضور هم‌تمرکز (بدی‌دابلینگ سبک) + ADR-BD-001 (A)

اتاق‌های تمرکز با **حضور زودگذر** (بدون ویدیو/صدا/چت): کاربر با کد اتاق می‌پیوندد (۲۵ یا ۵۰
دقیقه) و فقط نام نمایشی/حالت/زمان همراهان را می‌بیند. حضور در Redis با TTL ۱۲۰ ثانیه و
heartbeat هر ۳۰ ثانیه است؛ بدون جدول و مایگریشن. شناسهٔ همراه `sha256(user:room)[:12]` است
و `user_id` هرگز در پاسخ نیست. غیرعضو اتاق را ۴۰۴ می‌بیند؛ سقف ۱۲ نفر؛ کد
`[a-z0-9-]{3,32}`. مدل حریم خصوصی در `04_ARCHITECTURE/ADR-BD-001_Body_Doubling_Presence_v1.0.md`.

- کد: `backend/src/focus/` (service/controller/module)، `frontend/src/components/FocusRoomCard.tsx` (کارت Today)
- OpenAPI: `/focus/rooms/{code}` (join/heartbeat/leave/get) + schema `FocusRoom`
- تست: unit `focus.service.spec.ts` (۷) · e2e (۲) · Playwright `focus-room.spec.ts` (۲)
- مرجع: #167، #145 (A)، `01_RESEARCH/Scientific_Evidence_Review.md` §۵ و §۹

---

## v0.41 — تجربهٔ کاربری پروفایل ساختاریافتهٔ لیبل (#153)

قالب‌های پروفایل ساختاریافته (learning / healthcare / exercise / food) که API و مایگریشن‌های
0027/0028 آن‌ها را داشتند، حالا در صفحهٔ برچسب‌ها قابل استفاده‌اند:

- کاتالوگ قالب‌ها (`GET /labels/templates`) و ساخت لیبل از قالب (`POST /labels/templates/:key/instantiate`).
- ویرایشگر پیش‌روندهٔ پروفایل روی لیبل انتخاب‌شده (`GET/PUT /labels/:id/profile`) با فیلدهای
  متن/فهرست/انتخاب/چندانتخابی، چیپ‌های مقادیر تکرارشونده و ذخیرهٔ جزئی.
- ارسال صریح `null` یک مقدار اختیاری را پاک می‌کند (بدون دست‌زدن به بقیهٔ فیلدها) — تغییر
  `label-profiles.service.ts` + تست واحد.
- فیلدهای حساس درمانی عمداً محدود مانده‌اند (سبک یادآوری نوبت و روش تماس ترجیحی)؛ این برش
  رضایت یا مصرف‌کنندهٔ AI/برنامه‌ریزی برای پروفایل اضافه نمی‌کند.
- i18n: کلیدهای `labels.profile*` در `fa/en/ar` (۱۲۲۵ کلید × ۳)؛ `labels.profileFields.` و
  `labels.profileOptions.` در allowlist گیت i18n.
- سند: `docs/product/STRUCTURED_LABEL_PROFILE_UX_SPEC.md`؛ تست: unit (+۱)، Playwright
  `structured-label-profiles.spec.ts` (۲).

مرجع: #153، #131 (پروفایل ساختاریافته)، #132 (ADR-SEC-002).

---

## v0.44 — مرحلهٔ سهٔ ADHD، مقایسه و واگرد، حلقهٔ بازخورد

مرحلهٔ سه کامل شد (A-009 Learning Center، A-010 Re-entry، A-011 Overload، A-012
Adaptive Silence — PRهای #204، #205، #206، #207)، دو قابلیت مرحلهٔ دو بسته شد
(C-008 مقایسهٔ روش‌ها #209، C-010 واگرد تقویم #208) و حلقهٔ بازخورد رتبه‌بندی
(AI-011 #210) با e2e «counsel با KB» (W12 #211) کامل شد. یادداشت کامل:
`12_IMPLEMENTATION/RELEASE_NOTES_0.44.0.md`.

## v0.43 — پایش، کمینه‌سازی دسترسی و اثبات هستهٔ تجربه

پایش Jobهای پس‌زمینه و وابستگی‌ها (#192، #197)، سفر هستهٔ تجربه در Playwright (#193،
#199)، رجیستری وضعیت قابلیت‌ها (#200) و تفکیک چهار نقش دیتابیس + حذف سه جدول خاموش
(#201). یادداشت کامل: `12_IMPLEMENTATION/RELEASE_NOTES_0.43.0.md`.

## v0.42 — تثبیت: چرخهٔ عمر وظیفه، تقویم منطقه‌ای، اتمیک‌سازی زمان‌بندی

دور تثبیت (PRهای #169 تا #189) که در `CHANGELOG.md` و
`12_IMPLEMENTATION/RELEASE_NOTES_0.42.0.md` کامل آمده است:

- **چرخهٔ عمر وظیفه:** `backend/src/tasks/task-lifecycle.ts` تنها نویسندهٔ وضعیت است
  (`executionEventFor` + `transitionLifecycle` با قفل ردیف، نوشتن محافظت‌شده و یک رویداد
  برای هر تغییر واقعی)؛ `start`/`complete`/`bulk`/`update`/`schedule`/`unschedule`/
  `startFromAssist`/ابزارهای عامل/حذف بلوک تقویم/`drop` مرور روزانه از آن می‌گذرند؛
  `PATCH /tasks/:id` وضعیت‌های دارای مسیر اختصاصی را رد می‌کند.
- **اتمیک‌سازی زمان‌بندی:** `CalendarService.*WithClient` + `TasksService.schedule/
  unschedule` در یک تراکنش با قفل ردیف؛ مایگریشن `0029_task_schedule_link_unique`
  (ایندکس یکتای جزئی پیوند وظیفه↔بلوک + پاک‌سازی slot یتیم)؛ `scripts/audit-schedule-links.mjs`.
- **F08 شروع/ادامهٔ کمکی:** resolver مشترک، شروع اتمیک با رویداد اجرا، گارد مسیر ادامه
  (۴۰۹ روی همان گام در حال اجرا)، کارت Assist فقط برای وضعیت‌های قابل شروع.
- **تقویم:** تجمیع در منطقهٔ زمانی تقویم با fallback و بازهٔ نیمه‌باز؛ DST و پرش نیمه‌شب.
- **برنامه‌ریزی/لیبل:** افق ماه ۳۰ روزه، ایزوله‌بودن وضعیت ذخیره‌نشدهٔ پروفایل، CAS و ۴۰۹.
- **کیفیت:** تست‌های تاریخ مستقل از TZ ماشین (CI با `TZ=Asia/Hong_Kong`)، گزارش ممیزی
  محصول و نقشهٔ راه (`PRODUCT_TECHNICAL_AUDIT_2026-12-30.md`، `MASTER_DEVELOPMENT_ROADMAP_v1.0.md`).
- **انتشار:** نسخه‌های ۰٫۳۷ تا ۰٫۴۱ که بدون یادداشت تغییرات و تگ ادغام شده بودند در
  `CHANGELOG.md` ثبت و با `v0.42.0` منتشر شدند (تگ annotated + GitHub Release از
  `RELEASE_NOTES_0.42.0.md`).

---

## یکپارچگی اکوسیستم Keyavar — شرطی (مسیر C)

یادآور در مسیر فعلی اکوسیستم (مسیر A: بارآور → خواب‌آور) نقشی ندارد. یادآور
کاندید **مسیر C** (رویداد تأییدشدهٔ کمپین از خواب‌آور) برای آینده است و تا
تصمیم مالک در Keyavar (OD-15: تفکیک event/offer/ad/reminder/recommendation و
سیاست رضایت) هیچ کار runtime/schema/migration مجاز نیست.

سند هم‌راستایی: [`KEYAVAR_ECOSYSTEM_ALIGNMENT_v0.1.md`](KEYAVAR_ECOSYSTEM_ALIGNMENT_v0.1.md)
(YAD-ECO-001) — وضعیت چک‌لیست S1–S10، دارایی‌های موجود مرتبط (وب‌هوک/OAuth/events)
و شکاف‌ها.

| گام | شرح | مرجع Keyavar | وضعیت |
|---|---|---|---|
| Y1 | سند هم‌راستایی و ثبت آن | KEY-GOV-007 §3.3 | در PR الحاق |
| Y2 | همین بخش برنامهٔ کار | KEY-EXEC-001 §1.4 | در PR الحاق |
| WC-01 | تصمیم تاکسونومی رویداد و سیاست رضایت | KEY-GOV-002 (OD-15) | مسدود تا تصمیم مالک |
| WC-02…WC-05 | مدل کمپین/تأیید ناشر در خواب‌آور، اتصال مصرف‌کننده در یادآور، بستهٔ آزمون چرخهٔ کمپین، اثبات E2E با کوهورت آزمایشی | KEY-EXEC-001 §1.4 | شرطی — پس از WC-01 |

هیچ ادعای قابلیت جدیدی در این بخش نیست؛ ردیف‌ها فقط برنامه‌اند.

## شروع و بازیابی اقدام (F08)

- `GET /tasks/:id/start-assist` و `GET /tasks/:id/continue-assist` از یک resolver برای نخستین گام تکمیل‌نشده استفاده می‌کنند.
- اقدام واقعی از نوع `existing_step` است؛ micro-start عمومی با `suggested_micro_start` مشخص می‌شود و فقط پس از انتخاب صریح کاربر ذخیره می‌شود.
- `POST /tasks/:id/assist/start` وضعیت وظیفه را شروع/ادامه می‌دهد و شناسه گام انتخاب‌شده را در execution history ثبت می‌کند؛ «فعلاً نه» فقط کارت را در همان بازشدن صفحه پنهان می‌کند.
- اگر همه گام‌ها کامل باشند، API وضعیت `all_complete` می‌دهد و گام ساختگی تازه‌ای پیشنهاد نمی‌کند.
- سه نوشتنِ شروع کمکی (ساخت گام micro-start، گذار وضعیت، ثبت رویداد اجرا) در یک تراکنش PostgreSQL انجام می‌شود: شکست هرکدام همه را برمی‌گرداند و دو شروع هم‌زمان هرگز دو micro-step یا دو رویداد `STARTED` نمی‌سازد — بازندهٔ مسابقه پاسخ ۴۰۹ می‌گیرد. رویداد دامنهٔ `task.started` فقط پس از commit منتشر می‌شود.
- مسیر ادامه (RESUMED) هم گارد دارد: تراکنش ابتدا ردیف وظیفه را قفل می‌کند و اگر آخرین رویداد اجرا همان گام در حال اجرا را نشان دهد، درخواست دوم ۴۰۹ می‌گیرد؛ رویداد `PAUSED` (یا نبود سابقه) مسیر ادامه را باز می‌کند.

## تجمیع تقویم در منطقهٔ زمانی تقویم

- `calendars.timezone` مرجع اصلی bucketها و مرزهای بازهٔ ماه/فصل/سال است؛ منطقهٔ زمانی نامعتبر به‌ترتیب با `users.timezone` و سپس `Asia/Tehran` جایگزین می‌شود. پاسخ API مقدار مؤثر و منبع fallback را برمی‌گرداند.
- درخواست‌های `/calendar/summary` و `/calendar/goals` از یک resolver مشترک استفاده می‌کنند و با `calendar_id` روی یک تقویم مشخص محدود می‌شوند. در نبود شناسه، قدیمی‌ترین تقویم کاربر انتخاب می‌شود.
- `anchor` به‌صورت تاریخ تقویمی `YYYY-MM-DD` در منطقهٔ زمانی تقویم تفسیر می‌شود؛ timestampهای ISO نیز به تاریخ محلی همان تقویم تبدیل می‌شوند.
- مرز روز بعد جداگانه از IANA timezone حل می‌شود؛ روزهای ۲۳/۲۵ ساعتهٔ DST با افزودن ثابت ۲۴ ساعت محاسبه نمی‌شوند. بازه‌ها نیمه‌باز `[start, end)` هستند.
- زمان رویدادهای زمان‌دار همچنان instant و ISO timestamp باقی می‌ماند؛ فقط bucket روز محلی آن‌ها تغییر می‌کند. بازه‌های all-day و Goal با مرز نیمه‌شب تقویم باقی می‌مانند و busy minutes تولید نمی‌کنند.

## چرخهٔ عمر وظیفه (Task Lifecycle)

هر تغییر وضعیت وظیفه یک «گذار چرخهٔ عمر» است، نه ویرایش فیلد: `backend/src/tasks/task-lifecycle.ts`
تنها جایی است که تصمیم می‌گیرد یک جابه‌جایی وضعیت چه معنایی دارد و کدام رویداد اجرا
(`task_execution_events`) را می‌سازد. تاریخچهٔ اجرا ورودی رتبه‌بندی تطبیقی، تخمین زمان و
Continue Assist است؛ وضعیتی که بدون رویداد عوض شود، تاریخچه را دروغگو می‌کند.

نگاشت وضعیت → رویداد:

| گذار | رویداد اجرا |
|---|---|
| → `IN_PROGRESS` | `STARTED` (و `RESUMED` فقط وقتی وظیفه از قبل `IN_PROGRESS` است و caller صریحاً ادامه می‌دهد) |
| → `COMPLETED` | `COMPLETED` |
| → `BLOCKED` یا `STUCK` | `BLOCKED` |
| → `CANCELED` | `ABANDONED` |
| → `INBOX` / `READY` / `SCHEDULED` از `IN_PROGRESS` | `PAUSED` |
| → `INBOX` / `READY` / `SCHEDULED` از وضعیت دیگر | رویدادی ندارد |
| → `ARCHIVED` | رویدادی ندارد (بایگانی رویداد اجرا نیست) |

قواعد `transitionLifecycle`:

- **یک تراکنش، یک قفل، یک نوشتن محافظت‌شده.** برای هر وظیفه ابتدا مالکیت فیلتر می‌شود،
  سپس `SELECT … FOR UPDATE` به ترتیب شناسه گرفته می‌شود (دو انتخاب هم‌پوشان به‌جای
  deadlock در صف می‌نشینند) و نوشتن با شرط `status = وضعیت خوانده‌شده` انجام می‌شود؛
  بازندهٔ مسابقه صفر ردیف می‌بیند و هیچ رویدادی ثبت نمی‌کند.
- **بی‌اثر بودن تکرار.** وظیفه‌ای که از قبل در وضعیت مقصد است نه نوشته می‌شود، نه رویداد
  می‌گیرد، نه در `affected` شمرده می‌شود.
- **رویداد دامنه پس از commit.** `task.started` / `task.completed` فقط بعد از موفقیت
  تراکنش منتشر می‌شوند؛ `RESUMED` رویداد دامنهٔ تازه نمی‌سازد.

نویسندگان وضعیت (همه از همین مسیر می‌روند):

| مسیر | گذار | رویداد |
|---|---|---|
| `POST /tasks/:id/start` | وضعیت قابل شروع → `IN_PROGRESS` | `STARTED` |
| `POST /tasks/:id/complete` | → `COMPLETED` (+ `actual_duration_minutes`) | `COMPLETED` |
| `POST /tasks/:id/assist/start` | → `IN_PROGRESS` (ادامه: `RESUMED`) | `STARTED` / `RESUMED` |
| `POST /tasks/bulk` (`action=status`) | هر وضعیت → وضعیت مقصد | طبق نگاشت بالا |
| `PATCH /tasks/:id` | `INBOX`/`READY` (بازگشایی) و `BLOCKED`/`STUCK`/`CANCELED`/`ARCHIVED` | طبق نگاشت بالا |
| `POST /tasks/:id/schedule` | → `SCHEDULED` | `PAUSED` اگر از `IN_PROGRESS` |
| `DELETE /tasks/:id/schedule` | `SCHEDULED` → `READY` | — |
| حذف بلوک تقویم (`CalendarService.deleteEntry`) | `SCHEDULED` → `READY` | — |
| مرور روزانه (`action=drop`) | → `CANCELED` | `ABANDONED` |
| `POST /tasks/:id/execution-events` با `kind=COMPLETED` | → `COMPLETED` (نوشتن محافظت‌شده، بدون رویداد دوم) | `COMPLETED` (همان رویداد درخواستی) |
| ابزارهای عامل (`tasks.complete` / `tasks.start` / `tasks.update`) | همان سرویس‌ها | همان رویدادها |

محدودیت `PATCH /tasks/:id`: وضعیت‌هایی که مسیر اختصاصی دارند — `IN_PROGRESS`،
`COMPLETED` و `SCHEDULED` — با ۴۰۰ `VALIDATION_ERROR` رد می‌شوند و پیام خطا مسیر اختصاصی
را نام می‌برد؛ ویرایش فیلد نباید بتواند وظیفه را شروع، تکمیل یا زمان‌بندی کند.
`BLOCKED`/`STUCK`/`CANCELED`/`ARCHIVED` مسیر اختصاصی ندارند، پس PATCH می‌تواند آن‌ها را
بگذارد — ولی از همان گذار چرخهٔ عمر می‌روند و رویدادشان ثبت می‌شود.

## اتمیک‌سازی زمان‌بندی (Schedule / Unschedule) — issue #178

`POST /tasks/:id/schedule` و `DELETE /tasks/:id/schedule` دو موجودیت را با هم
دست‌کاری می‌کنند — وظیفه و بلوک تقویم — و پیوند میانشان (`tasks.scheduled_slot_id`
↔ `calendar_entries.source_entity_id`). پیش از این، نوشتن‌ها چند فراخوانی جدا
بودند: شکست بین ساخت بلوک و نوشتن back-pointer یک بلوک یتیم می‌گذاشت، و شکست بین
حذف بلوک و پاک‌کردن slot یک `scheduled_slot_id` یتیم.

- **یک تراکنش، یک قفل.** هر دو مسیر ابتدا ردیف وظیفه را `SELECT … FOR UPDATE`
  می‌قفل می‌کنند و سپس همهٔ نوشتن‌ها — بلوک، back-pointer، حذف بلوک قبلی، slot و
  گذار وضعیت — روی همان client تراکنش انجام می‌شوند. `CalendarService` برای این کار
  هستهٔ تراکنشی خود را جدا کرده است: `createEntryWithClient`،
  `updateEntryWithClient`، `deleteEntryWithClient` (متدهای عمومی همان‌ها را با
  `this.prisma` صدا می‌زنند و خروجی را hydrate می‌کنند).
- **قید یگانگی پیوند.** مایگریشن `0029_task_schedule_link_unique` یک ایندکس یکتای
  جزئی می‌سازد: `uk_calendar_entries_source_entity` روی
  `(source_entity_type, source_entity_id)` برای ردیف‌های زنده
  (`deleted_at IS NULL`)؛ بلوک حذف‌نرم‌شده با بلوک زنده رقابت نمی‌کند. همان مایگریشن
  slotهای یتیم را پاک می‌کند (اندازه‌گیری پیش از نوشتن: ۰ پیوند تکراری، ۰ بلوک یتیم،
  ۱ وظیفه با slot اشاره‌گر به بلوک حذف‌شده — همان یکی پاک شد).
- **گزارش دادهٔ قدیمی.** `scripts/audit-schedule-links.mjs` (خواندنی) پنج شمارنده
  را گزارش می‌کند: `orphan_block`، `orphan_slot`، `duplicate`، `foreign_block`،
  `scheduled_without_slot`؛ با `--check` در صورت وجود هر مورد خروجی ۱ می‌دهد.

تست‌ها: `backend/test/task-schedule-atomicity.e2e-spec.ts` روی PostgreSQL واقعی —
تزریق خرابی در نوشتن back-pointer و در آخرین نوشتن unschedule (rollback کامل، بدون
بلوک یا slot یتیم)، مسابقهٔ دو schedule (یک بلوک زنده)، مسابقهٔ schedule/unschedule
(وضعیت سازگار)، و رد شدن بلوک دوم با `P2002` از ایندکس یکتا.

## پایداری و پایش Jobهای پس‌زمینه (issue #182)

تیک پس‌زمینه (A5) شش Job دارد — `retention`، `outbox`، `webhooks`، `proactive`،
`scheduled`، `followups` — که هرکدام زیر قفل Redis خودش (`SET NX PX`، TTL ۱۲۰ ثانیه)
اجرا می‌شوند، پس تیک هم‌پوشان یا دو نمونهٔ API کار را دوباره اجرا نمی‌کند. این دور سه
شکاف را بست:

- **قفلِ جامانده = بازیابی.** اگر اجرایی وسط sweep بمیرد، قفلش تا پایان TTL می‌ماند و
  تیک بعدی آن Job را skip می‌کند و بقیه را می‌راند؛ پس از انقضای TTL همان Job دوباره
  اجرا می‌شود. `GET /internal/scheduler/status` (با همان توکن) برای هر Job
  `last` (زمان، `duration_ms`، `result` یا `error`، نگهداری ۷ روز در Redis) و
  `locked` را برمی‌گرداند، پس «Jobی که ساعت‌ها موفق نشده» یا «قفلی که هنوز گرفته شده»
  بدون گشتن در journal دیده می‌شود.
- **متریک‌ها (#182):** `yadavar_scheduler_job_runs_total{job,outcome}` (ran/skipped/failed)،
  `yadavar_scheduler_job_duration_seconds{job}`،
  `yadavar_scheduler_last_success_timestamp_seconds{job}` و
  `yadavar_notification_dispatch_delay_seconds{type}` (تأخیر بین `scheduled_at` و ارسال
  در `NotificationsService.dispatchDue`). متریک‌های HTTP موجود
  (`yadavar_http_request_duration_seconds{method,route,status}` و
  `yadavar_http_requests_total`) صدک‌های P50/P95/P99 و نرخ خطا به تفکیک route را از
  `/metrics` می‌دهند.
- **probe زنده:** `scripts/probe-scheduler.mjs` — رد توکن غایب/غلط (۴۰۳)، تیک سالم
  (۲۰۰ + هر شش Job)، قفل جامانده (skip همان Job، اجرای بقیه، بازیابی پس از حذف قفل)،
  `status` با `last` و `locked`، idempotency sweep تکراری proactive، وجود متریک‌ها در
  `/metrics` و فعال‌بودن `yadavar-agent.timer`.

تست واحد: `scheduler.service.spec.ts` — ثبت outcomeها (ran/failed/skipped)، آخرین موفقیت
فقط روی موفقیت، ذخیرهٔ آخرین اجرا و خواندن آن با وضعیت قفل، و `null` برای Job بدون سابقه.

## سفر هستهٔ تجربه (issue #183)

یک سناریوی سرتاسری ثبت‌شده در Playwright — `frontend/e2e/core-journey.spec.ts` — که
Today/Calendar/Task/Goal را به‌عنوان یک سیستم واحد اثبات می‌کند: یک وظیفه از لحظهٔ ثبت
تا بسته‌شدن روز:

1. **ثبت سریع** با `Ctrl+K` (Quick Capture) — وظیفه در فهرست ظاهر می‌شود.
2. **خردکردن** در کشوی وظیفه: دو گام واقعی اضافه می‌شود و گام اول تیک می‌خورد.
3. **برنامه‌ریزی درون تقویم**: حالت «شروع و پایان» با بلوک ۴۵ دقیقه‌ای؛ وضعیت `SCHEDULED`.
4. **شروع با Assist**: کارت گام ناقص («نوشتن پیش‌نویس») را پیشنهاد می‌دهد و «شروع این گام»
   رویداد `STARTED` را ثبت می‌کند.
5. **وقفه**: رویداد `PAUSED` (وضعیت همان `IN_PROGRESS` می‌ماند).
6. **بازگشت با Continue Assist**: کارت همان گام را نشان می‌دهد و «ادامه از این گام» رویداد
   `RESUMED` را ثبت می‌کند.
7. **تکمیل** از کشو: رویداد `COMPLETED` و وضعیت `COMPLETED`.
8. **مرور روزانه**: پنل بازبینی در صفحهٔ وظایف، شمارندهٔ «انجام‌شده» را ۱ نشان می‌دهد.

تاریخچهٔ اجرای همان وظیفه در پایان `STARTED, PAUSED, RESUMED, COMPLETED` است — هر سطح
همان وضعیتی را می‌خواند که سطح قبلی جا گذاشته است.

### شاخص‌های عملیاتی: وضعیت وابستگی‌ها و تازگی پشتیبان (ادامهٔ #182)

- **`yadavar_dependency_up{name="postgres"|"redis"}`** — در زمان scrape با ping واقعی
  (مهلت ۱٫۵ ثانیه) مقدار ۱ یا ۰ می‌گیرد؛ `/health` هم همان وضعیت db/cache را گزارش می‌کند.
- **اسکریپت‌های پشتیبان نتیجه را در Redis ثبت می‌کنند** و `/metrics` آن‌ها را به
  timestamp تبدیل می‌کند:
  `yadavar_backup_last_success_timestamp_seconds`،
  `yadavar_backup_last_failure_timestamp_seconds` و
  `yadavar_backup_last_drill_timestamp_seconds{result="ok"|"failed"}`.
  `scripts/backup-db.sh` (روی هاست، تایمر روزانهٔ ۰۳:۳۰) با `trap ERR` شکست را ثبت
  می‌کند و در موفقیت فایل/sha256/اندازه را؛ `scripts/backup-drill.sh` نتیجهٔ تمرین
  بازیابی را در هر دو مسیر موفق/ناموفق ثبت می‌کند.
- **`scripts/probe-ops.mjs`** — ۱۰ probe زنده: ping هر دو وابستگی، توافق `/health`، وجود
  پشتیبان موفق و تازگی آن (بیش از ۲۶ ساعت = هشدار)، تازگی تمرین بازیابی (بیش از ۸ روز =
  هشدار)، و اینکه هیچ شکستی بعد از آخرین موفقیت ثبت نشده باشد.

### سه شکاف باقی‌ماندهٔ #183

- **«امروز» پاسخ می‌دهد:** در همان سفر هسته، پس از ثبت سریع، کارت اقدام بعدی در صفحهٔ
  امروز همان وظیفه را نام می‌برد (`next-action-card` / `next-action-title`) — نه فهرست
  امکانات.
- **سازگاری دادهٔ قدیمی:** خواندن `/calendar/goals` «هر entry تمام‌روز در بازه» است، پس
  entryای که پیش از قرارداد Goal ساخته شده هم به‌عنوان Goal دیده می‌شود؛ تست
  `calendar-goals.spec.ts` یک entry تمام‌روز در ماه گذشته می‌سازد و حضورش را در
  `goals` تأیید می‌کند.
- **سه زبان:** گیت سلامت UI (`ui-audit.spec.ts`) حالا هر هفت صفحه را در `fa`، `en` و
  `ar` می‌راند — جهت و `lang`، نبود کلید خام/undefined/NaN، نبود سرریز افقی در ۳۷۵px و
  نبود کلاس جهت فیزیکی؛ عربی هم RTL است ولی رشته‌هایش بلندترند.

## رجیستری وضعیت قابلیت‌ها (#181)

[`CAPABILITY_STATUS_REGISTRY_v1.0.md`](./CAPABILITY_STATUS_REGISTRY_v1.0.md) برای هر قابلیت
چهار حالت مستقل را ثبت می‌کند — PLANNED → IMPLEMENTED → VERIFIED → RELEASED — همراه با
مشکل کاربر، وابستگی، معیار پذیرش و شاهد اجراشدنی (نام تست/probe). هر PR که رفتار قابلیتی
را تغییر دهد همان ردیف را به‌روز می‌کند؛ «کد نوشته شد» با «اثبات شد» و «منتشر شد» یکی
گرفته نمی‌شود.

## تاریخچهٔ تغییرات یادداشت (N-001..N-008)

آخرین بخش «جزئی» یادداشت‌ها بسته شد: ویرایشی که عنوان یا متن را تغییر دهد نسخهٔ پیشین را
نگه می‌دارد و کاربر می‌تواند آن را بازگردانی کند.

- **Backend:** جدول `note_revisions` (مایگریشن `0031_note_revisions`) با `note_id`/`user_id`
  (حذف آبشاری)، `title`، `content`، `privacy_level`، `template_type` و `created_at`.
  `NotesService.update` در همان تراکنش ویرایش، وضعیت پیشین را ثبت می‌کند — فقط وقتی عنوان
  یا متن عوض شود؛ تغییر `is_pinned`/پوشه/لیبل تاریخچه نمی‌سازد و تغییر صرف `privacy_level`
  که همان متن را دوباره رمز می‌کند ویرایش محتوا نیست. متن یادداشت PRIVATE در تاریخچه هم
  رمزنگاری‌شده ذخیره می‌شود و فقط برای مالک رمزگشایی می‌شود. حداکثر ۵۰ نسخهٔ آخر هر یادداشت
  نگه داشته می‌شود.
- **API:** `GET /notes/:id/revisions` (جدیدترین اول، `limit` پیش‌فرض ۲۰ و سقف ۱۰۰) و
  `POST /notes/:id/revisions/:revisionId/restore` — بازگردانی عنوان و متن آن نسخه را
  می‌گذارد و وضعیت فعلی را پیش از آن ثبت می‌کند، پس خودش هم قابل واگرد است؛ سطح حریم خصوصی
  فعلی یادداشت حفظ می‌شود. یادداشت یا نسخهٔ حساب دیگر ۴۰۴ و شناسهٔ بدشکل ۴۰۰ است.
- **Frontend:** بخش «تاریخچهٔ تغییرات» (`note-history`) در کشوی یادداشت: عنوان، بریدهٔ متن،
  زمان و دکمهٔ «بازگردانی» با تأیید.
- **تست:** `notes.service.spec.ts` (۷ تست تاریخچه)، `test/note-revisions.e2e-spec.ts` روی
  PostgreSQL واقعی (ثبت، ترتیب، رمزنگاری PRIVATE، بازگردانی، ۴۰۴/۴۰۰) و
  `frontend/e2e/note-history.spec.ts`.

## صفحه‌بندی فهرست‌ها (رفع شکاف P2 ممیزی)

`GET /tasks` و `GET /notes` در قرارداد OpenAPI پارامتر `cursor` و `meta.pagination` داشتند
ولی پیاده‌سازی آن‌ها را نادیده می‌گرفت (فقط `take: limit` با سقف ۱۰۰) و صفحه‌های وظیفه و
یادداشت هم `limit: 100` می‌گرفتند بدون راهی برای رسیدن به ردیف ۱۰۱.

- **Backend:** هر دو فهرست keyset-paginated شدند — یک ردیف اضافه خوانده می‌شود تا
  `has_more` معلوم شود؛ `data` همان آرایه می‌ماند (سازگاری با مصرف‌کننده‌های موجود) و
  `meta.pagination` حامل `cursor` است. ترتیب وظایف `system_ranking DESC NULLS LAST,
  created_at DESC, id DESC` است (بی‌رتبه‌ها پیش‌تر اول می‌آمدند) و ترتیب یادداشت‌ها
  `is_pinned DESC, created_at DESC, id DESC`. مقایسهٔ زمان در cursor با «سطل یک
  میلی‌ثانیه‌ای» انجام می‌شود چون Postgres میکروثانیه نگه می‌دارد و JS Date فقط
  میلی‌ثانیه — وگرنه ردیف‌های هم‌زمان گم می‌شوند.
- **Frontend:** `getPage()` در `lib/api.ts` متادیتا را برمی‌گرداند؛ صفحه‌های وظیفه و
  یادداشت با `useInfiniteQuery` صفحه‌ها را جمع می‌کنند و دکمهٔ «بیشتر»
  (`tasks-load-more` / `notes-load-more`) تا وقتی `has_more` باشد نمایش داده می‌شود.
  کلید `common.loadMore` در fa/en/ar اضافه شد.
- **تست:** `frontend/e2e/list-pagination.spec.ts` — ۱۰۱ ردیف در هر فهرست (با SQL، هم‌زمان
  برای آزمودن tie-break)، بررسی قرارداد API (has_more، cursor، نبود ردیف تکراری) و
  دکمهٔ «بیشتر» در هر دو صفحه؛ تست‌های واحد سرویس برای cursor رتبه‌دار/بی‌رتبه و
  یادداشت سنجاق‌شده.

## بازگشت پس از غیبت (A-010 — Re-entry Flow)

قابلیت مرحلهٔ سه: وقتی از آخرین فعالیت کاربر (رویداد اجرا، وظیفه یا یادداشت) حداقل سه
روز گذشته و کاری باز مانده باشد، صفحهٔ امروز کارت «خوش برگشتی» نشان می‌دهد — بدون شمارندهٔ
عقب‌افتاده — با سه کار کوچک باز (کم‌ترین تخمین زمان اول) به‌عنوان راه برگشت.

- **Backend:** `GET /planning/reentry` (`ReentryService`) — `needs_reentry`، `days_away`،
  `last_activity_at` و `suggestions` (سه کار باز با `estimated_duration_minutes` صعودی،
  سپس `system_ranking` نزولی). حساب تازه یا بدون کار باز پیشنهادی ندارد. **یادداشت
  روزانه‌ای که باز کردن «امروز» خودکار می‌سازد فعالیت حساب نمی‌شود** — وگرنه هر بازدید
  شمارنده را صفر می‌کرد و کارت هرگز دیده نمی‌شد (در اجرای اول spec پیدا شد).
- **Frontend:** کارت `reentry-card` بالای «اقدام‌های بعدی» در صفحهٔ امروز؛ هر پیشنهاد به
  کشوی همان وظیفه می‌رود؛ «فعلاً نه» (`reentry-dismiss`) کارت را برای همان روز در
  `localStorage` خاموش می‌کند. کلیدهای `reentry.title/body/dismiss` در fa/en/ar.
- **تست:** `reentry.service.spec.ts` (۷ تست: آستانه، حساب تازه، بدون کار باز، ترتیب
  کوچک‌ترین‌ها، فعالیت از رویداد اجرا، یادداشت روزانه) و `reentry-flow.spec.ts` (بازگشت
  پنج‌روزه با SQL، قرارداد API، دکمهٔ پیشنهاد و رد کردن).

## سکوت تطبیقی (A-012 — Adaptive Silence)

قابلیت مرحلهٔ سه: یادآورها خودشان نباید عامل حواس‌پرتی شوند. اگر در هفت روز گذشته
حداقل سه پیشنهاد فعال (notification از نوع `CONTEXT_BASED`) فرستاده شده باشد و کاربر
هیچ‌کدام را نخوانده باشد، جاروی proactive به‌مدت ۷۲ ساعت (از آخرین پیشنهاد) ساکت
می‌ماند و بعد فقط یک تلاش دوباره می‌کند؛ خواندن حتی یکی از پیشنهادها سکوت را فوراً
برمی‌دارد.

- `isAdaptiveSilence` در `proactive-rules.ts` (تابع خالص) و دلیل تازهٔ
  `ADAPTIVE_SILENCE` در `canEmit` (پیش از سقف روزانه بررسی می‌شود).
- `ProactiveService.evaluateUser` شمارش‌های هفت‌روزه (کل/خوانده‌شده) و آخرین ارسال را
  می‌خواند و نتیجه را به `canEmit` می‌دهد؛ همهٔ تضمین‌های قبلی (سکوت شبانه، سقف ۳ در
  ۲۴ ساعت، dedupe) دست‌نخورده‌اند.
- تست: `proactive-rules.spec.ts` (آستانه/پنجره/رفع سکوت با خواندن/ترتیب دلایل) و
  `proactive.service.spec.ts` (سکوت پس از سه خوانده‌نشده، تلاش دوباره پس از ۷۲ ساعت،
  رفع سکوت با خواندن یکی).

## تشخیص اضافه‌بار (A-011 — Overload Detection)

قابلیت مرحلهٔ سه: سیستم خودش بار اضافه نمی‌سازد. اگر مجموع دقیقه‌های کارهای بازِ
زمان‌بندی‌شده در بلوک‌های امروز از وقتی که کاربر در چک‌این اعلام کرده (یا وقتی چک‌این
نیست، از ظرفیت تطبیقی `capacity.time_minutes`) بیشتر باشد، `GET /planning/disruptions`
یک اختلال از نوع `OVERLOAD` برمی‌گرداند — با `planned_minutes`، `available_minutes`،
`over_by_minutes` و پنج کار بزرگ‌تر. شدت `high` وقتی بار ≥ ۱٫۵ برابر وقت موجود باشد،
وگرنه `medium`. کارهای زمان‌بندی‌شده در روزهای دیگر در این محاسبه نمی‌آیند.

- `disruption.ts` (تابع خالص `detectDisruptions`): بلوک ۵، پیش از مرتب‌سازی شدت.
- `DisruptionCard` همان کارت موجود را با پیام `disruption.overload` نشان می‌دهد
  (کلید در fa/en/ar؛ پارامتر `planned` به کارت اضافه شد).
- OpenAPI: نوع `OVERLOAD` در enum و توضیح `/planning/disruptions`.
- تست: `disruption.spec.ts` (بار بیش از وقت، بار سازگار و کار روز دیگر، شدت `high`
  در ۱٫۵ برابر، بازگشت به ظرفیت تطبیقی بدون چک‌این) و
  `test/overload-detection.e2e-spec.ts` روی PostgreSQL واقعی (چک‌این ۶۰ دقیقه و دو کار
  ۶۰ دقیقه‌ای زمان‌بندی‌شده → `OVERLOAD`؛ چک‌این ۲۴۲ دقیقه → پرچم برداشته می‌شود).

## مرکز آموزش (A-009 — Learning Center)

قابلیت مرحلهٔ سه: آموزش کوتاه در لحظهٔ نیاز، مستقل از مسیر درمانی. درس از روی
سیگنال‌های واقعی امروز انتخاب می‌شود (نوع‌های اختلال، انرژی چک‌این، تعداد کارهای باز)
و حداکثر دو درس در کارت «آموزش کوتاه» صفحهٔ امروز می‌آید — هر درس یک عنوان، یک توضیح
دو خطی، یک گام عملی و پیوند به جایی که آن گام انجام می‌شود.

- `learning-rules.ts` (تابع خالص `pickLessons`): حساب تازه (کمتر از سه کار باز) درس
  «از کجا شروع کنم؟» می‌گیرد؛ سپس به ترتیب `OVERLOAD` → `MISSED_BLOCK` →
  `CAPACITY_DROP` → `OVERDUE_TASKS` → `UNPLANNED_TIME`؛ انرژی کم بدون افت ظرفیت هم
  یک درس اضافه می‌کند. روزی که سیگنالی ندارد فهرست خالی است و کارتی دیده نمی‌شود.
- `GET /learning/lessons` (`LearningService`): خروجی `lessons[]` (با `title_key`/
  `body_key`/`step_key`، `action_path`، `minutes`)، `signals` و `context`.
- Frontend: `LearningCard` زیر کارت اختلال‌ها؛ «فعلاً نه» برای همان روز در
  `localStorage`؛ کلیدهای `learning.*` در fa/en/ar (و `learning.lessons.` در
  `DYNAMIC_PREFIXES` گیت i18n).
- OpenAPI: `/learning/lessons` مستند شد.
- تست: `learning-rules.spec.ts` (۶ تست)، `test/learning.e2e-spec.ts` روی PostgreSQL
  واقعی (حساب تازه → `first_steps`؛ سه کار و چک‌این ۶۰ دقیقه با دو کار زمان‌بندی‌شده
  → `overload`)، و `frontend/e2e/learning-center.spec.ts`.

## واگرد تغییرات تقویم (C-010 — Undo)

قابلیت مرحلهٔ دو: برنامه با یک تغییر نمی‌ریزد. هر تغییر `MOVE`/`UPDATE` روی بلوک
از قبل `previous_state` را در `schedule_history` نگه می‌داشت؛ اکنون همان ردیف
مبنای واگرد است.

- `POST /calendar/entries/:id/undo` (`CalendarService.undoLastChange`): در یک
  تراکنش با `FOR UPDATE` روی ردیف، آخرین ردیف تاریخچه خوانده می‌شود؛ اگر
  `MOVE`/`UPDATE` با `previous_state` بود، عنوان/نوع/زمان/مکان برمی‌گردد، آینهٔ
  رویداد (`events`) هم به‌روز می‌شود و خود واگرد با action=`UNDO` ثبت می‌شود.
  بلوکِ فقط‌ساخته‌شده، حذف‌شده یا واگردشده ۴۰۰ می‌گیرد — واگرد دوباره بدون تغییر
  تازه تلق‌تلق نمی‌کند.
- Frontend: دکمهٔ «واگرد» (`entry-undo`) در کشوی بلوک کنار ویرایش/حذف؛ پیام
  `calendar.undoToast` و برچسب `entryDetail.undo` در fa/en/ar.
- OpenAPI: `/calendar/entries/{id}/undo` مستند شد.
- تست: `calendar.service.spec.ts` (۴ تست واگرد: بازگردانی + ثبت UNDO، رد کردن
  CREATE، رد کردن واگرد پشت‌سرهم، بلوک کاربر دیگر)، `test/calendar-undo.e2e-spec.ts`
  روی PostgreSQL واقعی، و `frontend/e2e/calendar-undo.spec.ts`.

## مقایسهٔ برنامه‌ها (C-008 — Compare Plans)

قابلیت مرحلهٔ دو: برنامه‌ریزی نباید جعبهٔ سیاه باشد. یک عکس‌برداری از امروز
(وقت‌های آزاد از قانون ساعت کاری، کارهای آمادهٔ رتبه‌بندی‌شده، تخمین یادگیرنده) با
هر روش درخواستی شکل می‌گیرد و خلاصه‌ها کنار هم برمی‌گردند — بدون نوشتن هیچ چیزی.

- `compare.ts` (تابع خالص `comparePlans`): برای هر روش `shapePlan` اجرا می‌شود و
  `scheduled_count`، `scheduled_minutes`، `skipped_count`، `items` (با `minutes`) و
  `skipped` برمی‌گردد.
- `POST /planning/compare` (`PlanningService.comparePlans`): روش‌های درخواستی، وگرنه
  روش‌های فعال پروفایل، وگرنه هر شش روش؛ برای `ENERGY_BASED` اوج ساعت‌های یادگرفته
  هم لحاظ می‌شود. خروجی `comparisons[]` + `context` (پنجره‌های آزاد، تعداد
  کاندیدها، تاریخ محلی).
- Frontend: `PlanCompareCard` در تب برنامه‌ریزی تنظیمات با دکمهٔ «مقایسه کن»
  (`plan-compare-run`) و ردیف هر روش (`plan-compare-<TYPE>`،
  `plan-compare-count-<TYPE>`)؛ کلیدهای `planCompare.*` در fa/en/ar.
- OpenAPI: `/planning/compare` مستند شد.
- تست: `compare.spec.ts` (۶ تست: ترتیب، سقف MIT، پومودورو با احتساب استراحت،
  `no_room` در FLEXIBLE، پنجرهٔ خالی، fallback)، `test/plan-compare.e2e-spec.ts` روی
  PostgreSQL واقعی، و `frontend/e2e/plan-compare.spec.ts`.

## حلقهٔ بازخورد برنامه‌ریزی (AI-011 — Planning Feedback)

قابلیت مرحلهٔ دو که «جزئی» مانده بود: برنامه از بازخورد یاد نمی‌گرفت. بازخورد
(`ranking_feedback`) نوشته می‌شد و هیچ‌جا خوانده نمی‌شد — کاربر می‌توانست هر روز
همان پیشنهاد را رد کند و رتبه‌بندی متوجه نشود.

- `adaptive.ts` (تابع خالص `adaptWeights` + `summarizeFeedback`): بازخورد ۳۰ روز
  گذشته خلاصه می‌شود؛ اگر ≥۳ رد با یک دلیل و آن دلیل ≥۴۰٪ ردها باشد، وزن‌های
  متناظر جابه‌جا می‌شوند: `NO_TIME` → `c` (تناسب وقت)، `LOW_ENERGY` → `e` (تناسب
  انرژی)، `MISFIT` → `p` و `i`، `PRIORITY_CHANGED` → `p`. هر گام ۰٫۰۳، سقف
  ۰٫۰۹ برای هر وزن، کف ۰٫۰۵، و جمع وزن‌ها دقیقاً ۱ می‌ماند. `BLOCKED` و
  `CONSCIOUS_CHOICE` عمداً بی‌اثرند (یکی وضعیت کار است، دیگری تأیید رتبه‌بندی).
- `RankingService.rank`: وزن‌های ذخیره‌شدهٔ اپراتور منبع حقیقت می‌مانند؛ نسخهٔ
  تطبیقی فقط برای همان کاربر و همان رتبه‌بندی اعمال می‌شود و نتیجه در
  `adaptive` (`applied`، `reason`، `adjustments`، `based_on`) برمی‌گردد.
- `GET /ranking/feedback/summary`: `stats`، `window_days`، `stored_weights` و
  `adaptive` (وزن‌های تطبیقی + دلیل).
- OpenAPI: `/ranking/feedback/summary` مستند شد.
- تست: `adaptive.spec.ts` (۶ تست)، `ranking.service.spec.ts` (۳ تست حلقه)،
  `test/ranking-feedback-loop.e2e-spec.ts` روی PostgreSQL واقعی (سه رد `NO_TIME`
  → `applied: true`، `adjustments: {c: 0.03}`، وزن‌ها جمعاً ۱، وزن ذخیره‌شده
  دست‌نخورده).

## counsel با پایگاه دانش و بدون آن (W12)

آخرین بند باز KAP در #123: اثبات اینکه نوبت COUNSEL واقعاً از پایگاه دانش
می‌خواند و وقتی مدخلی نیست، چیزی به مدل نمی‌فرستد. provider در این تست ساختگی
است (BYOK روی یک سرور محلی در همان تست)، پس قرارداد دقیق است و به استقرار وابسته
نیست:

- **با مدخل فعال:** عنوان مدخل در prompt ارسالی به مدل دیده می‌شود،
  `answer_engine: llm`، `sources` مدخل را نام می‌برد و
  `knowledge_usage_log.entry_ids` آن را ثبت می‌کند (`response_accepted: true`).
- **پس از غیرفعال‌سازی (DELETE نرم):** همان نوبت از مدل جواب می‌گیرد ولی
  `sources` خالی است، عنوان مدخل در prompt نیست و `entry_ids` آن را ندارد.
- تست: `backend/test/knowledge-counsel.e2e-spec.ts` (روی PostgreSQL واقعی).
