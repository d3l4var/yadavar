# Yadavar — بازبینی امنیتی (self-review) — ۲۰۲۶-۱۲-۲۱

**دامنه:** مخزن `d3l4var/yadavar` روی `main`، کپی کاری داخل کانتینر `/srv/yadavar`، نسخهٔ مستقر `0.35.0` به‌همراه تغییرات همین دور (G1 follow-up).
**روش:** اجرای واقعی روی کانتینر `yadavar` (۱۰.۳۹.۹۹.۲۰۹) — اسکن وابستگی‌ها، بازرسی هدرها و سطح شبکه، بازرسی رازها در git، و آزمون‌های موجود امنیت/مالکیت.
**این سند یک self-review است، نه G1.** بازبینی مستقل بیرونی هنوز انجام نشده و شرط بسته‌شدن گیت G1 همان است (بخش ۶).

---

## ۱. نتیجهٔ خلاصه

| محور | وضعیت پیش از این دور | وضعیت پس از این دور |
|---|---|---|
| وابستگی‌های production بک‌اند (`npm audit --omit=dev`) | ۹ آسیب‌پذیری high | ۴ آسیب‌پذیری high (همه در زنجیرهٔ `prisma@6`؛ نیازمند ارتقای major به ۷) |
| وابستگی‌های production فرانت‌اند | ۲ آسیب‌پذیری (۱ high در `react-router-dom` ≤ 7.17) | ۰ |
| راز در مخزن | پاک | پاک (بازآزمایی شد) |
| هدرهای امنیتی | CSP + nosniff + X-Frame-Options + HSTS روی API | تأیید شد؛ نکتهٔ جزئی: هدرهای `X-Content-Type-Options`/`X-Frame-Options` روی `/api` دو بار می‌آیند (helmet + nginx) |
| سطح `/metrics` | ۴۰۴ از nginx، ۲۰۰ فقط داخل کانتینر | تأیید شد |
| نقش دیتابیس اپلیکیشن | `yadavar` با `CREATEDB` | یافتهٔ باقی‌مانده (بند ۴-۲) |
| تست‌های امنیتی/مالکیت | smoke ۱۰۸ + edge ۵۴ + AX ۵۰ + concurrency | همه سبز پس از تغییرات (بند ۵) |

## ۲. وابستگی‌ها

### بک‌اند

پیش از تغییر، `npm audit --omit=dev` نه مورد high گزارش می‌کرد:

- `sharp@0.32.6` (زیر `@xenova/transformers@2.17.2`) — CVE-های libvips/libheif/librsvg (GHSA-f88m-g3jw-g9cj، GHSA-rgj7-g3m4-5g8c، GHSA-wq5f-xc86-pv6w)
- `protobufjs@6.11.6` (زیر `onnx-proto@4.0.4` ← `onnxruntime-web@1.14.0` ← transformers) — چندین GHSA از جمله code injection
- `deepmerge-ts@7.1.5` و `effect@3.21.0` (زیر `@prisma/config@6.19.3` ← `prisma@6.19.3` ← `@prisma/client@6.19.3`)

اقدام: در `backend/package.json` بلوک `overrides` اضافه شد:

```json
"overrides": { "sharp": "^0.35.6", "protobufjs": "^7.6.6" }
```

نتیجه (`npm audit --omit=dev`): **۴ high باقی‌مانده** — همه در زنجیرهٔ `prisma@6.19.3 → @prisma/config → deepmerge-ts/effect`. رفع آن نیازمند ارتقای major به `prisma@7` است و عمداً به یک تغییر جدا موکول شد (ریسک شکستن generator/CLI در همین دور نبود). اثر عملی: این زنجیره فقط هنگام بارگذاری فایل‌های پیکربندی محلی/CLI اجرا می‌شود، نه روی ورودی کاربر؛ با این حال به‌عنوان بدهی ثبت شده است.

اعتبارسنجی پس از override: `npm run build`، ۱۱۷۶ تست واحد (۷۸ suite)، e2e ۱۶۲/۱۶۲، و اجرای واقعی مدل embedding محلی:

```
embedding_dim 384 norm 1.0000
```

(مدل `Xenova/all-MiniLM-L6-v2` با `sharp@0.35.6` و `protobufjs@7.6.6` بارگذاری و اجرا شد.)

### فرانت‌اند

`react-router-dom@6.30.6` آسیب‌پذیر (GHSA در بازهٔ 6.0.0-alpha تا 7.17.0) بود. ارتقا به `react-router-dom@7.18.8` انجام شد:

- `npm audit --omit=dev`: **found 0 vulnerabilities**
- `npm run typecheck` و `npm run build` سبز
- ۳۲ تست Playwright (ui-audit در fa/en، critical-journeys، signup) پس از deploy روی بستهٔ جدید سبز

## ۳. رازها و پیکربندی

- `git ls-files | grep -E '\.env'` ⇒ فقط `.env.example`ها؛ `frontend/e2e/.auth/user.json` tracked نیست.
- `git grep` برای الگوهای کلید/رمز/توکن ۱۶+ کاراکتری در کد ⇒ یافته‌ای نداشت.
- `backend/.env` روی کانتینر mode 600 و مالک `ubuntu` است؛ سرویس با `User=ubuntu` اجرا می‌شود.
- طول رازها (بدون چاپ مقدار): `JWT_SECRET` ۶۴، `NOTES_ENCRYPTION_KEY` ۶۴، `LLM_API_KEY` ۵۱ (فعال).
- `GET /agent/capabilities` هیچ کلید یا endpoint credential برنمی‌گرداند (تأیید زنده).

## ۴. سطح اجرا و شبکه

1. هدرها روی `http://127.0.0.1/` (nginx) و `/api/v1/health` (API):
   `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'`، `X-Content-Type-Options: nosniff`، `X-Frame-Options: SAMEORIGIN`، `Referrer-Policy: strict-origin-when-cross-origin`، و روی API `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
   نکتهٔ جزئی: `X-Content-Type-Options` و `X-Frame-Options` روی `/api` دو بار ظاهر می‌شوند (هم helmet هم nginx) — بی‌ضرر ولی قابل تمیزکاری.
2. **یافتهٔ باز:** نقش اتصال اپلیکیشن (`DATABASE_URL`) دارای `CREATEDB = true` است (superuser نیست). اصل کمینهٔ دسترسی حکم می‌کند نقش اپ فقط DML/DDL روی همان دیتابیس را داشته باشد؛ اسکریپت‌های `restore-db.sh`/`backup-drill.sh` که دیتابیس موقت می‌سازند باید نقش جداگانه بگیرند. تغییر دادهٔ نقش در این دور انجام نشد (خارج از دامنهٔ کد؛ نیازمند تصمیم عملیاتی).
3. `/metrics`: از طریق nginx `404`، فقط داخل کانتینر `200` — مطابق طراحی.
4. `/health`: عمومی، فقط `status/db/cache/version/timestamp` — بدون افشای جزئیات.
5. نرخ‌محدودیت‌ها: auth 10/min (+ قفل تدریجی)، capture 300/min، planning 30/min با ذخیره‌ساز Redis توزیع‌شده (fail-open)؛ در e2e و concurrency-check پوشش داده شده‌اند.

## ۵. آزمون‌های امنیتی پس از تغییرات (اجرای امروز روی کانتینر)

| آزمون | نتیجه |
|---|---|
| `npm test` (unit) | ۱۱۷۶/۱۱۷۶ (۷۸ suite) |
| `npm run test:e2e` | ۱۶۲/۱۶۲ (۳ suite) |
| `scripts/smoke-test.mjs` | ۱۰۸/۱۰۸ |
| `scripts/probe-edge-cases.mjs` | ۵۴/۵۴ |
| `scripts/probe-recovery.mjs` | ۵۰/۵۰ |
| `scripts/probe-ax.mjs` | ۵۰/۵۰ |
| `scripts/concurrency-check.mjs` | سبز (refresh/approve/undo/brain-dump) |
| `npm run lint` | ۰ error، ۰ warning (۸ warning پیشین پاک شد) |
| `npx playwright test` | ۱۲۴/۱۲۶ + ۱ skip برنامه‌ریزی‌شده؛ ۱ شکست داده‌ای در `calendar-week-and-ai` که با مستقل‌کردن حساب تست رفع شد و مجدداً سبز است |
| `scripts/check-openapi-coverage.mjs` | ۱۸۷ مسیر، ۱۸۸ عملیات مستند، ۰ شکاف (اسکریپت برای فایل‌های چند-کنترلری و `@All` اصلاح شد) |
| `scripts/probe-live-integrations.mjs` | ۱۵/۱۵ — چرخهٔ کامل وب‌هوک و OAuth روی API زنده: ثبت‌نام کلاینت، authorize، تبادل کد، خواندن در scope، رد نوشتن خارج از scope (۴۰۳ `INSUFFICIENT_SCOPE`)، revoke و ابطال توکن، حذف کلاینت با cascade |
| `scripts/data-census.mjs` | گزارش فقط‌خواندنی: ۷۰ جدول، ۶۴ enum، ۲۳ migration؛ ۱۹۷۱ کاربر که ۱۹۶۰ آن آزمونی/پروبی است (۱۱ غیرآزمونی)؛ ۹ جدول بدون ردیف |

## ۶. آنچه برای بستن گیت G1 هنوز لازم است

G1 «امنیت و یکپارچگی داده» فقط با بازبینی مستقل بیرونی بسته می‌شود. این سند شش کار باقی‌مانده را روشن نگه می‌دارد:

1. بازبینی مستقل کد مسیرهای auth/OAuth/CalDAV/webhook و مدل مالکیت.
2. آزمون سازگاری ICS با Google Calendar و Apple Calendar (parsing واقعی).
3. تصمیم دربارهٔ زنجیرهٔ `prisma 6 → 7` و بستن ۴ high باقی‌مانده.
4. کمینه‌کردن دسترسی نقش دیتابیس (حذف `CREATEDB` از نقش اپ + نقش جداگانه برای بازیابی).
5. آزمون نفوذ سطح HTTP (rate limit، payload بزرگ، آپلود فایل) توسط شخص سوم.
6. تأیید اینکه قابلیت‌های بدون ردیف در این deployment (وب‌هوک/OAuth/ingestion) در محیط واقعی فعال و پایش می‌شوند یا به‌صراحت خارج از دامنه اعلام شوند. (کارکرد وب‌هوک و OAuth با `scripts/probe-live-integrations.mjs` روی همین کانتینر اثبات شد — ۱۵/۱۵؛ ردیف‌ها پس از probe پاک شدند، پس جدول‌ها همچنان صفر می‌مانند و این وضعیت طبیعی است.)

## ۷. بازتولید

```bash
# داخل کانتینر به‌عنوان ubuntu
cd /srv/yadavar/backend && npm audit --omit=dev
cd /srv/yadavar/frontend && npm audit --omit=dev
cd /srv/yadavar && git grep -nE "(api[_-]?key|secret|password|token)\s*[:=]\s*['\"][A-Za-z0-9_-]{16,}"
curl -sI http://127.0.0.1/ | grep -iE 'content-security|x-frame|x-content|referrer|strict-transport'
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1/metrics
```
