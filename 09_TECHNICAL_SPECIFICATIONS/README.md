# ۰۹ — مشخصات فنی، API و زیرساخت

این پوشه شامل انتخاب تکنولوژی، طراحی API، شمای فیزیکی دیتابیس، قرارداد OpenAPI و زیرساخت است.

## اسناد موجود

- [API Specification v1.0](./API_Specification_v1.0.md) — طراحی REST API کامل  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | ۱۱ سرویس API، ۴ type Quick Capture، Change Set API؛ همگام‌سازی کامل با openapi.yaml (۸۷ operation، ۶۴ مسیر)*

- [Technical Stack Selection v1.0](./Technical_Stack_Selection_v1.0.md) — انتخاب تکنولوژی با استدلال  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | Node.js + NestJS + PostgreSQL + React + React Native*

- [Physical Schema DDL v1.0](./Physical_Schema_DDL_v1.0.md) — شمای فیزیکی کامل PostgreSQL 16  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | ۳۲ جدول دامنه + schema_migrations، ۳۳ ENUM، ۴۰ ایندکس، تریگر حریم خصوصی، راهبرد Prisma Migrate*

- [OpenAPI Specification 3.0.3](./openapi.yaml) — قرارداد اجرایی API  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | ۸۷ operation، ۷۹ schema تایپ‌شده، ۱۱ تگ سرویس، هم‌خوان با API Spec و DDL؛ ممیزی YAML معتبر*

> **نکته:** Security Architecture v1.0 در پوشه [۰۴_ARCHITECTURE](../04_ARCHITECTURE/Security_Architecture_v1.0.md) قرار دارد.

## اسناد برنامه‌ریزی‌شده

- Infrastructure & Deployment v1.0 — زیرساخت و استقرار تفصیلی با IaC
- Third-Party Integrations v1.0 — یکپارچگی با سرویس‌های بیرونی (تقویم ثالث، Discovery)
- [Client Platform Architecture v1.0](../04_ARCHITECTURE/Client_Platform_Architecture_v1.0.md) — معماری هدف کلاینت‌های بومی اندروید و وب واکنش‌گرا.

## Stack فعلی ثبت‌شده

### Backend
- **Runtime:** Node.js (LTS) + TypeScript
- **Framework:** NestJS 10.x
- **ORM:** Prisma 5.x
- **Validation:** Zod 3.x
- **Auth:** JWT + Passport.js + argon2

### Web
- **Framework:** React 18 + TypeScript 5 + Vite
- **State:** Zustand + React Query
- **UI:** Radix UI + Tailwind CSS + Lucide React
- **هدف انتشار:** وب‌اپ کامل و Responsive برای موبایل، تبلت، لپ‌تاپ و نمایشگرهای بزرگ.

### Mobile — وضعیت و هدف
- **انتخاب ثبت‌شده فعلی در Technical Stack Selection:** React Native (Expo SDK 51+).
- **هدف محصولی جدید:** Android Native با Kotlin، Jetpack Compose و Jetpack Glance برای ویجت‌ها؛ Room برای داده محلی و WorkManager برای همگام‌سازی پایدار.
- **وضعیت:** هدف بومی‌بودن اندروید قطعی است؛ جایگزینی فناوری فعلی هنوز مجوز اجرایی ندارد. پیش از مهاجرت باید کد موبایل، قابلیت‌های قابل استفاده مجدد، API coverage، کیفیت آفلاین و هزینه مهاجرت ممیزی و در ADR جداگانه تصویب شود.

### Data Layer
- **Database:** PostgreSQL 16 (با extensions: pgcrypto، pg_trgm، uuid-ossp، btree_gin)
- **Cache:** Redis 7
- **Search:** PostgreSQL FTS (MVP) → pgvector/Elasticsearch (فاز ۳)
- **File Storage:** S3-compatible (MinIO برای self-hosted)

### Infrastructure
- **Container:** Docker + Docker Compose
- **CI/CD:** GitHub Actions
- **Monitoring:** Prometheus + Grafana + Loki + Sentry
- **Background Jobs:** BullMQ (Redis-based)

### Testing
- **Unit/Integration:** Jest + Supertest
- **E2E Web:** Playwright
- **Load:** k6 یا Artillery
- **Mobile:** Detox؛ برای کلاینت بومی جدید باید تست instrumentation و widget نیز افزوده شود.

## اصول فنی تثبیت‌شده

- هر تغییر برنامه باید منشأ مشخص داشته باشد: کاربر، موتور برنامه‌ریزی یا اتوماسیون
- تغییرات باید Transactional باشند
- تغییرات خودکار باید قابلیت Undo داشته باشند
- سیستم باید از تغییرات هم‌زمان و متناقض جلوگیری کند
- تغییر سبک نباید داده‌های قبلی را حذف یا بازنویسی کند
- زمان‌های ثابت، مهلت‌های قطعی و محدودیت‌های کاربر باید در موتور زمان‌بندی قابل تشخیص باشند
- سیستم باید دلیل هر پیشنهاد مهم را توضیح دهد
- برای پیشنهادهای هوشمند باید Confidence و میزان اثر تغییر مشخص باشد
- اعتماد پایین یا پیامد نامشخص نباید مجوز اجرای خودکار ایجاد کند
- Offline writeها باید در outbox پایدار و با idempotency همگام شوند؛ دامنه عملیات مجاز آفلاین باید جداگانه مشخص شود.

## استراتژی MVP

- معماری چندسبکی از روز اول
- هوشمندی تدریجی
- وابستگی نسخه اول به LLM/AI خارجی ضروری نیست — قواعد قطعی و الگوریتم زمان‌بندی بخش بزرگی از کار را انجام می‌دهند
- نسخه اول باید بدون هوش مصنوعی هم کاملاً کاربردی باشد

## ADRهای فنی

| # | عنوان | تصمیم |
|---|---|---|
| ADR-T01 | Backend Runtime | Node.js + NestJS |
| ADR-T02 | Database | PostgreSQL |
| ADR-T03 | Frontend | React + React Native فعلی؛ هدف بومی Android نیازمند ADR مهاجرت |
| ADR-T04 | ORM | Prisma |

## اهداف عملکرد شمای فیزیکی

| Query | هدف p95 |
|---|---|
| GET calendar entries | < ۸۰ms |
| GET tasks next-actions | < ۱۰۰ms |
| جست‌وجوی Note (pg_trgm) | < ۱۵۰ms |

## وضعیت
- مرحله فعلی: تکمیل اسناد API، Stack، Physical Schema DDL و OpenAPI + ممیزی همگام‌سازی سه‌طرفه.
- گام بعدی کلاینت: audit موبایل فعلی، تعریف offline matrix، proof-of-concept اندروید native و آزمون responsive web.
