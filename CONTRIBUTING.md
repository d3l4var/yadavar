# مشارکت در یادآور (Yadavar)

این مخزن با یک جریان ثابت پیش می‌رود: **مشخصات → ممیزی کد → پیاده‌سازی → تست → یادداشت انتشار**.
هر تغییر کوچک هم از همان دروازه‌ها می‌گذرد، چون گیت‌ها ارزان‌تر از باگ در Production هستند.

> مجوز (LICENSE) هنوز انتخاب نشده است؛ تا آن زمان مشارکت‌ها فقط با هماهنگی مالک مخزن پذیرفته می‌شوند.

## پیش‌نیاز محیط

- Node.js 22+، PostgreSQL 16، Redis 7، `psql`، `gh` (اختیاری برای PR)
- کپی کاری فقط `/srv/yadavar` داخل کانتینر `yadavar` است (به `README.md` §وضعیت فعلی نگاه کنید)
- `backend/.env` و `frontend/.env` را از نمونه بسازید؛ هیچ رمزی را کامیت نکنید

## جریان کار

1. **issue یا مشخصات:** تغییر رفتاری اول در issue ثبت می‌شود (مشخصات v1.0 + ارجاع `file:line` برای ممیزی).
2. **شاخه:** از `main` شاخه بسازید: `fix/...`، `feat/...`، `docs/...`، `test/...`، `chore/...`، `ci/...`.
3. **پیاده‌سازی + تست:** تست همراه تغییر است (unit برای منطق، e2e برای مسیر کاربر، Playwright برای UI).
4. **گیت‌های محلی** (از `backend/` و `frontend/`):

   ```bash
   # backend
   npm run typecheck && npm run lint && npm test && npm run test:e2e
   node ../scripts/check-openapi-coverage.mjs
   bash ../scripts/migration-drill.sh
   # frontend
   npm run typecheck && npm run build
   node ../scripts/check-i18n-keys.mjs
   node ../scripts/check-time-helper.mjs
   npx playwright test
   ```

5. **PR:** توضیح شامل «مسئله، تغییر، تأیید»؛ ارقام وضعیت (README و `12_IMPLEMENTATION/README.md`)
   اگر تغییر کرده‌اند در همان PR به‌روز شوند — گیت `check-docs-numbers.mjs` در CI آن‌ها را می‌سنجد.
6. **ادغام:** فقط با CI سبز روی همان SHA و شاخهٔ همگام با `main` (branch protection با ۴ required check).
   روش ادغام: merge commit؛ پیام merge شامل شمارهٔ PR.

## قواعد کد

- TypeScript سخت‌گیر: `no-floating-promises` و `no-misused-promises` خطا هستند؛ `any` تازه هشدار است.
- خطاها با `AppError` و کد پایدار (`VALIDATION_ERROR`، `NOT_FOUND`، …) برگردانده می‌شوند؛
  پاکت خطا هرگز stack یا نام ORM را لو نمی‌دهد.
- هر مسیر سرویس‌شده باید در `09_TECHNICAL_SPECIFICATIONS/openapi.yaml` مستند باشد (گیت CI).
- هر کلید i18n باید در هر سه زبان `fa/en/ar` وجود داشته باشد (گیت CI).
- مایگریشن‌ها فقط افزایشی و با `scripts/migrate.sh` اعمال می‌شوند؛ لجر `schema_migrations`
  باید با پوشه‌های `backend/prisma/migrations` همگام بماند (`scripts/data-census.mjs --check`).
- رمز و کلید در کد یا تست هاردکد نمی‌شود؛ اعتبارنامه‌ها از `backend/.env` یا `/etc/yadavar/ops.env` می‌آیند.

## تست‌ها و پروب‌ها (خلاصه)

| ابزار | چه چیزی را می‌گیرد |
|---|---|
| `npm test` | unit (Jest) — منطق، اعتبارسنجی، رمزنگاری |
| `npm run test:e2e` | API روی PostgreSQL/Redis واقعی — مسیر کاربر، جداسازی مالکیت |
| `npx playwright test` | سفرهای UI، کنتراست WCAG همهٔ فصل‌ها، i18n |
| `scripts/smoke-test.mjs` | ۱۰۸ بررسی HTTP روی قرارداد OpenAPI |
| `scripts/probe-edge-cases.mjs` | ورودی بد، صفحه‌بندی، مالکیت، SQL |
| `scripts/probe-recovery.mjs` | بازیابی برنامه و undo |
| `scripts/probe-ax.mjs` | چرخهٔ plan، گیت رضایت، مالکیت |
| `scripts/probe-pentest.mjs` | سقف نرخ + Retry-After، بدنه/آپلود بزرگ، توکن، هدرها، CORS |
| `scripts/probe-llm-health.mjs` | سلامت provider بیرونی روی استقرار |
| `scripts/data-census.mjs --check` | همگامی لجر مایگریشن |

پس از انفجار سقف نرخ در `probe-pentest.mjs`، پنجرهٔ `/auth` همان IP مصرف می‌شود؛ پیش از
اجرای مجموعهٔ بعدی: `redis-cli --scan --pattern 'throttle:*' | xargs -r redis-cli del`.
