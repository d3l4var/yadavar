# ۰۹ — مشخصات فنی، API و زیرساخت

این پوشه شامل انتخاب تکنولوژی، طراحی API، زیرساخت و DevOps است.

## اسناد موجود

- [API Specification v1.0](./API_Specification_v1.0.md) — طراحی REST API کامل  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | ۱۱ سرویس API، ۴ type Quick Capture، Change Set API*

- [Technical Stack Selection v1.0](./Technical_Stack_Selection_v1.0.md) — انتخاب تکنولوژی با استدلال  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | Node.js + NestJS + PostgreSQL + React + React Native*

## اسناد برنامه‌ریزی‌شده

- Physical Schema (PostgreSQL DDL) v1.0 — شمای فیزیکی با DDL کامل
- Security Architecture v1.0 — معماری امنیت تفصیلی
- Infrastructure & Deployment v1.0 — زیرساخت و استقرار تفصیلی
- Third-Party Integrations v1.0 — یکپارچگی با سرویس‌های بیرونی
- OpenAPI/Swagger Specification — مستندات API قابل اجرا

## Stack تکنولوژی تثبیت‌شده

### Backend
- **Runtime:** Node.js (LTS) + TypeScript
- **Framework:** NestJS 10.x
- **ORM:** Prisma 5.x
- **Validation:** Zod 3.x
- **Auth:** JWT + Passport.js + argon2/bcrypt

### Frontend
- **Web:** React 18 + TypeScript 5 + Vite
- **Mobile:** React Native (Expo SDK 51+)
- **State:** Zustand + React Query
- **UI:** Radix UI + Tailwind CSS + Lucide React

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
- **E2E:** Playwright
- **Load:** k6 یا Artillery
- **Mobile:** Detox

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

## استراتژی MVP

- معماری چندسبکی از روز اول
- هوشمندی تدریجی
- وابستگی نسخه اول به LLM/AI خارجی ضروری نیست — قواعد قطعی و الگوریتم زمان‌بندی بخش بزرگی از کار را انجام می‌دهند
- نسخه اول باید بدون هوش مصنوعی هم کاملاً کاربردی باشد

## ADR‌های فنی

| # | عنوان | تصمیم |
|---|---|---|
| ADR-T01 | Backend Runtime | Node.js + NestJS |
| ADR-T02 | Database | PostgreSQL |
| ADR-T03 | Frontend | React + React Native |
| ADR-T04 | ORM | Prisma |

## وضعیت

- **مرحله فعلی:** تکمیل ۴ سند اصلی فاز ۲ (Architecture، Data Model، API، Stack)
- **سند بعدی:** Physical Schema DDL یا Security Architecture
