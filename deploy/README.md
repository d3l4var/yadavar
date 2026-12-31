# استقرار یادآور روی Incus

این پروژه در محیط توسعه با **کانتینر Incus** اجرا می‌شود، نه Docker. همه‌چیز
(PostgreSQL 16، Redis 7، سرویس API) داخل یک کانتینر سیستمی با systemd مستقر
می‌شود؛ بنابراین همان چرخه‌ی «نصب، بیلد، ری‌استارت، سلامت‌سنجی» که Runbook برای
Docker توصیف کرده، اینجا با `incus exec` انجام می‌شود.

## پیش‌نیازها (روی میزبان)

- Incus نصب و مقداردهی‌شده (`incus list` بدون خطا کار کند)
- دسترسی به شبکه برای نصب بسته‌ها و npm
- `git`، `tar`، `bash`

## نصب از صفر

```bash
git clone https://github.com/d3l4var/yadavar.git
cd yadavar
deploy/install.sh            # کانتینر yadavar را می‌سازد و کامل مستقر می‌کند
```

اسکریپت idempotent است: اجرای دوباره داده‌های PostgreSQL را پاک نمی‌کند و فقط
کد را به‌روز و سرویس را ری‌استارت می‌کند.

نام کانتینر دلخواه:

```bash
deploy/install.sh yadavar-staging
```

بدون داده‌ی نمونه:

```bash
SKIP_SEED=1 deploy/install.sh
```

## استقرار یک تغییر جدید

```bash
scripts/deploy-local.sh               # داخل کانتینر (/srv/yadavar): npm ci (در صورت تغییر lock) + typecheck + build + restart + health
```

## چه چیزی کجا نصب می‌شود

| مسیر | محتوا |
|---|---|
| `/srv/yadavar` | کپی کاری مخزن (docs + backend + frontend + scripts) |
| `/srv/yadavar/backend/.env` | پیکربندی محیط (۶۰۰، تولیدشده با کلیدهای تصادفی) |
| `/srv/yadavar/var/uploads` | فایل‌های پیوست یادداشت‌ها |
| `/srv/yadavar/var/log` | لاگ سرویس (در صورت تنظیم `StandardOutput`) |
| `/etc/systemd/system/yadavar-api.service` | واحد systemd سرویس API |

سرویس‌های سیستمی داخل کانتینر: `postgresql`، `redis-server`، `yadavar-api`.

## پیکربندی محیط

`backend/.env` (نمونه در `backend/.env.example`):

| کلید | توضیح |
|---|---|
| `DATABASE_URL` | اتصال PostgreSQL 16 |
| `REDIS_URL` | Redis (توکن‌های refresh و rate limit) |
| `JWT_SECRET` | کلید امضای توکن (حداقل ۳۲ کاراکتر) |
| `NOTES_ENCRYPTION_KEY` | کلید ۳۲ بایتی hex برای AES-256-GCM یادداشت‌های PRIVATE |
| `PORT` | پورت API (پیش‌فرض ۳۰۰۰) |
| `STORAGE_DIR` | مسیر ذخیره پیوست‌ها |

## عملیات روزمره

```bash
# وضعیت و لاگ
incus exec yadavar -- systemctl status yadavar-api --no-pager
incus exec yadavar -- journalctl -u yadavar-api -n 100 --no-pager

# سلامت (نشانی کانتینر: 11_RUNBOOK/Local_Environment_Notes_v1.0.md)
curl -s http://<container-ip>:3000/health

# ری‌استارت
incus exec yadavar -- systemctl restart yadavar-api

# شِل داخل کانتینر
incus exec yadavar -- bash -l

# پشتیبان‌گیری دیتابیس
incus exec yadavar -- bash -lc 'PGPASSWORD=yadavar_dev_pw pg_dump -h 127.0.0.1 -U yadavar yadavar' > backup-$(date +%F).sql

# بازگردانی
incus exec yadavar -- bash -lc 'PGPASSWORD=yadavar_dev_pw psql -h 127.0.0.1 -U yadavar -d yadavar' < backup-2026-12-09.sql
```

## آزمون‌ها

```bash
# unit (بدون دیتابیس)
incus exec yadavar -- bash -lc 'cd /srv/yadavar/backend && npm test'

# e2e (دیتابیس تست yadavar_test را از DDL بازسازی می‌کند)
incus exec yadavar -- bash -lc 'cd /srv/yadavar/backend && npm run test:e2e'

# دود سرتاسری روی نمونه‌ی در حال اجرا (۱۰۱ بررسی، همه‌ی ۸۷ عملیات OpenAPI)
incus exec yadavar -- bash -lc 'cd /srv/yadavar && node scripts/smoke-test.mjs'
```

## تفاوت با Runbook (نسخه Docker)

| موضوع | Runbook (Docker) | این محیط (Incus) |
|---|---|---|
| جداسازی | کانتینرهای Docker Compose | یک کانتینر سیستمی Incus |
| سوپروایزر | `docker compose restart` | `systemd` (`yadavar-api.service`) |
| دیتابیس | سرویس `db` در Compose | `postgresql-16` داخل کانتینر |
| کش | سرویس `redis` | `redis-server` داخل کانتینر |
| شبکه | شبکه bridge داکر | `incusbr0` (شبکهٔ خصوصی میزبان) |
| بیلد | `docker build` | `npm run build` + `dist/` |

CI (`.github/workflows/ci.yml`) همچنان از سرویس‌های GitHub Actions برای
PostgreSQL/Redis استفاده می‌کند؛ این تنها بخشی است که Docker در آن باقی می‌ماند و
صرفاً برای اجرای آزمون‌ها است، نه استقرار.
