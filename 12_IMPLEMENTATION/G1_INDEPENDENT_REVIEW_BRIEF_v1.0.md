# G1 — بستهٔ بازبینی امنیتی مستقل (v1.0)

**تاریخ:** 2026-12-31
**وضعیت:** آمادهٔ واگذاری به بازبین بیرونی — G1 باز است
**مرجع فنی وضعیت G1:** Issue #57 · **چتر تجمیعی:** Issue #179
**سند پایه:** `12_IMPLEMENTATION/SECURITY_REVIEW_2026-12-21.md` (self-review)

---

## ۱. هدف

Release Gate G1 می‌گوید بازبینی امنیتی مستقل انجام نشده و تست‌های سبز جای آن را
نمی‌گیرند. این سند همان چیزی است که بازبین بیرونی برای شروع کار لازم دارد: دامنه،
دسترسی به محیط، آنچه تا امروز اثبات شده (و آنچه اثبات نشده)، قالب گزارش و معیار
بسته‌شدن G1.

**نویسندهٔ کد نمی‌تواند G1 را ببندد.** خروجی این کار یک گزارش بیرونی است، نه تأیید
خودارزیابی.

---

## ۲. آنچه تا امروز اثبات شده (خودارزیابی — جای بازبینی مستقل را نمی‌گیرد)

| سنجه | مقدار | اسکریپت |
|---|---|---|
| smoke | ۱۰۸/۱۰۸ | `scripts/smoke-test.mjs` |
| edge cases | ۵۴/۵۴ | `scripts/probe-edge-cases.mjs` |
| AX (دسترس‌پذیری/سطح) | ۵۰/۵۰ | `scripts/probe-ax.mjs` |
| pen-test probes (خودارزیابی) | ۰ شکست | `scripts/probe-pentest.mjs` |
| هم‌زمانی | OK | `scripts/concurrency-check.mjs` |
| نقش‌های دیتابیس | ۱۳/۱۳ | `scripts/check-db-roles.sh` |
| وابستگی‌ها | `npm audit --omit=dev` صفر (Prisma 7) | — |
| مالکیت (OWASP API1) | e2e دوکاربره | `backend/test/app.e2e-spec.ts` |

`probe-pentest` **خودارزیابی** است: محدودیت نرخ، payload و upload را می‌آزماید، اما
جای آزمون نفوذ مستقل را نمی‌گیرد. این جمله در #57 و #179 ثبت شده است.

---

## ۳. دامنهٔ بازبینی (بندهای باز G1)

### ۳.۱ — Auth / OAuth / CalDAV / Webhook (بند ۱ و ۵)

| سطح | مسیرها | چه چیزی باید بررسی شود |
|---|---|---|
| Auth | `POST /api/v1/auth/register`، `login`، `refresh`، `change-password`، `logout`، `GET /auth/me` | هش رمز (Argon2id)، ابطال نشست پس از تغییر رمز، انقضای access/refresh، replay توکن refresh، شمارش/قفل تلاش ناموفق، نشت پیام خطا |
| OAuth 2.0 | `GET /oauth/scopes`، `integrations/oauth/clients` (ساخت/فهرست/حذف)، `GET/POST /oauth/authorize`، `POST /oauth/token`، `POST /oauth/revoke` | انطباق با RFC 6749/7636 (اگر PKCE هست)، اعتبارسنجی redirect_uri، چرخش کد، scope enforcement روی هر مسیر (`@Scopes`)، ابطال دسترسی |
| Service tokens | `integrations/tokens` | صدور/ابطال، دامنه، هش ذخیره‌سازی، عدم ثبت راز در لاگ |
| CalDAV | `/api/v1/caldav/*` — یک هندلر `@All('*')` (PROPFIND/REPORT/GET/PUT/DELETE) | Basic auth، محدودیت به تقویم خود کاربر، متدهای غیرمجاز، path traversal، حجم بدنه |
| Webhooks | `integrations/webhooks` | SSRF (loopback/RFC1918/IPv6 literal/DNS rebinding)، امضای HMAC، retry و idempotency، نشت راز در پاسخ/لاگ |
| مالکیت | همهٔ مسیرهای `:id` | دسترسی کاربر دیگر باید ۴۰۴ بدهد نه ۴۰۳ (بدون افشای وجود) |
| هدرها و لایهٔ شبکه | nginx + helmet | CSP، HSTS، `X-Content-Type-Options`، هدرهای تکراری `/api`، `/metrics` فقط داخل کانتینر |
| رازها | مخزن و لاگ‌ها | بازرسی دستی مخزن (`git log -p` برای فایل‌های env) و لاگ‌های `journalctl -u yadavar-api`؛ هیچ اسکریپت خودکاری برای این محور وجود ندارد |

### ۳.۲ — سازگاری واقعی تقویم (بند ۲)

تست parser با `ical.js` (`backend/src/calendar/ics-conformance.spec.ts`) پوشش دارد؛
آنچه اثبات نشده interop واقعی است. چک‌لیست:

- [ ] رویداد تکرارشونده (`RRULE`) و استثناها (`EXDATE`/`RECURRENCE-ID`)
- [ ] منطقهٔ زمانی و DST (تغییر ساعت، رویدادهای ۲۳/۲۵ ساعته)
- [ ] لغو و به‌روزرسانی رویداد (`SEQUENCE`، `STATUS:CANCELLED`)
- [ ] `UID` پایدار و جلوگیری از ایجاد رویداد تکراری در import مکرر
- [ ] import از Google Calendar و Apple Calendar (فایل `.ics` واقعی) و export به آن‌ها
- [ ] (خارج از این بند) همگام‌سازی دوطرفه — R-003 باز است و تصمیم مالک دارد

---

## ۴. دسترسی به محیط

- کانتینر: `yadavar` (۱۰.۳۹.۹۹.۲۰۹)، کپی کاری `/srv/yadavar`، کاربر `ubuntu`.
- استقرار محلی: `bash scripts/deploy-local.sh` (health + web:200).
- سرویس: `systemctl status yadavar-api`، لاگ: `journalctl -u yadavar-api -n 200`.
- دیتابیس: `backend/.env` (اعتبارنامه‌ها در فایل‌اند و در اسناد تکرار نمی‌شوند)؛
  نقش‌ها با `scripts/check-db-roles.sh` بررسی می‌شوند.
- **پیش از هر probe/Playwright:** `redis-cli --scan --pattern "throttle:*" | xargs -r redis-cli del`
  (وگرنه ۴۲۹).
- حساب آزمایشی: با `POST /api/v1/auth/register` ساخته می‌شود؛ برای آزمون دوکاربره دو
  حساب لازم است.

---

## ۵. قالب گزارش و معیار بسته‌شدن G1

گزارش در `12_IMPLEMENTATION/SECURITY_REVIEW_<YYYY-MM-DD>_INDEPENDENT.md` ثبت و لینک آن
در #57 (مرجع فنی) و #179 (چتر) گذاشته می‌شود.

| شناسه | شدت | مسیر/جزء | بازتولید | اثر | اصلاح پیشنهادی | وضعیت |
|---|---|---|---|---|---|---|
| F-01 | Critical/High/Medium/Low | … | گام‌های دقیق | … | … | باز/بسته |

**G1 وقتی بسته می‌شود که:**
1. گزارش بیرونی برای هر سه بند باز (#57) ثبت شده باشد؛
2. یافته‌های Critical/High رفع و با تست/شاهد دوباره‌آزمایی شده باشند؛
3. چک‌لیست interop تقویم (بخش ۳.۲) با نتیجهٔ واقعی Google/Apple پر شده باشد؛
4. نتیجه در #57 و #179 آینه و سپس G1 «بسته» اعلام شود.

**وضعیت انتشار:** `v0.44.0` روی `main` ادغام و مستقر است (`d75f4d0`)؛ تگ `v0.44.0` و
GitHub Release تا بسته‌شدن G1 زده نمی‌شوند (Release Gate، شرط G1). تصمیم تگ با مالک است.
