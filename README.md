# Yadavar | یادآور

## Your External Brain for Everyday Life

### Adaptive Life & Planning System

یادآور یک سیستم هوشمند و یکپارچه مدیریت زندگی روزمره است که تقویم تطبیق‌پذیر را در مرکز خود قرار می‌دهد و با استفاده از یادداشت‌ها، وظایف، رویدادها و یک لایه ارتباطی مبتنی بر لیبل، اطلاعات پراکنده را به جریان‌های معنادار و قابل اجرا تبدیل می‌کند.

این محصول با تمرکز ویژه بر نیازهای بزرگسالان دارای ADHD طراحی می‌شود و هدف آن کاهش بار شناختی، تسهیل شروع فعالیت‌ها، بهبود مدیریت زمان و ایجاد تجربه‌ای منعطف، قابل اعتماد و بدون سرزنش است.

## مخاطب هدف

بزرگسالان دارای ADHD که با دشواری‌های شناختی مشخص مواجه‌اند: شروع کار، تخمین زمان، حفظ تمرکز، اولویت‌بندی، پیگیری وظایف و بازگشت به مسیر پس از اختلال.

## معماری محصول

چهار ماژول اصلی یکپارچه:

- **تقویم هوشمند (Smart Adaptive Calendar)** — هسته مرکزی
- **مدیریت وظایف (Task Management)** — واحدهای اجرایی فعالیت
- **یادداشت‌ها (Notes)** — حافظه بیرونی و اطلاعات
- **رویدادها (Events)** — تعهدات و اتفاقات زمان‌محور

دو لایه Cross-cutting:

- **لایه لیبل‌ها و جریان‌ها (Labels & Workflows)** — لایه ارتباطی و کاتالیزور
- **موتور برنامه‌ریزی هوشمند (Planning Engine)** — هسته هوشمند تطبیق

## اسناد پروژه — کلیه دوره‌ها تکمیل شد ✓

### دوره ۱ — اسناد پایه محصول ✓

| # | سند | نسخه | وضعیت |
|---|---|---|---|
| ۱ | [Product Vision & Scope](./00_PRODUCT/Product_Vision_Scope_v1.0.md) | v1.0 | تثبیت شد |
| ۲ | [Smart Adaptive Calendar](./02_PRODUCT_DEFINITION/Smart_Adaptive_Calendar_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۳ | [Task Management](./02_PRODUCT_DEFINITION/Task_Management_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۴ | [Notes](./02_PRODUCT_DEFINITION/Notes_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۵ | [Events](./02_PRODUCT_DEFINITION/Events_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۶ | [Labels & Workflows](./02_PRODUCT_DEFINITION/Labels_Workflows_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۷ | [Planning Engine](./02_PRODUCT_DEFINITION/Planning_Engine_Module_v1.0.md) | v1.0 | تثبیت شد |

### دوره ۲ — اسناد فنی و معماری ✓

| # | سند | نسخه | وضعیت |
|---|---|---|---|
| ۸ | [System Architecture](./04_ARCHITECTURE/System_Architecture_v1.0.md) | v1.0 | تثبیت شد |
| ۹ | [Data Model & Schema](./05_DATA_MODEL/Data_Model_Schema_v1.0.md) | v1.0 | تثبیت شد |
| ۱۰ | [API Specification](./09_TECHNICAL_SPECIFICATIONS/API_Specification_v1.0.md) | v1.0 | تثبیت شد |
| ۱۱ | [Technical Stack Selection](./09_TECHNICAL_SPECIFICATIONS/Technical_Stack_Selection_v1.0.md) | v1.0 | تثبیت شد |

### دوره ۳ — اسناد تجربه کاربری، تست و بهره‌برداری ✓

| # | سند | نسخه | وضعیت |
|---|---|---|---|
| ۱۲ | [UX Principles & Design System](./03_UX_UX_RESEARCH/UX_Principles_Design_System_v1.0.md) | v1.0 | تثبیت شد |
| ۱۳ | [Testing & QA Strategy](./10_TESTING_QA/Testing_QA_Strategy_v1.0.md) | v1.0 | تثبیت شد |
| ۱۴ | [Runbook & Deployment](./11_RUNBOOK/Runbook_Deployment_v1.0.md) | v1.0 | تثبیت شد |

## ساختار اسناد

```
YADAVAR/
├── 00_PRODUCT/                  ✓ Product Vision & Scope v1.0
├── 01_RESEARCH/                 تحقیقات رقبا و شواهد علمی
├── 02_PRODUCT_DEFINITION/       ✓ ۶ سند ماژول‌ها
├── 03_UX_UX_RESEARCH/           ✓ UX Principles & Design System v1.0
├── 04_ARCHITECTURE/             ✓ System Architecture v1.0
├── 05_DATA_MODEL/               ✓ Data Model & Schema v1.0
├── 06_FEATURE_SPECIFICATIONS/   مشخصات تفصیلی قابلیت‌ها (آینده)
├── 07_AI_PLANNING_ENGINE/        موتور هوش مصنوعی (آینده)
├── 08_LABELS_WORKFLOWS/          سیستم لیبل (در ۰۲)
├── 09_TECHNICAL_SPECIFICATIONS/ ✓ API و Stack
├── 10_TESTING_QA/               ✓ Testing & QA Strategy v1.0
└── 11_RUNBOOK/                  ✓ Runbook & Deployment v1.0
```

## Stack تکنولوژی تثبیت‌شده

- **Backend:** Node.js + NestJS + Prisma + TypeScript
- **Frontend:** React + React Native + Vite + TypeScript
- **Database:** PostgreSQL 16 + Redis 7
- **Storage:** S3-compatible (MinIO)
- **DevOps:** Docker + GitHub Actions
- **Monitoring:** Prometheus + Grafana + Loki + Sentry
- **Testing:** Jest + Playwright + k6 + axe-core

## اصول غیرقابل‌مذاکره محصول

۱. یادآور باید **حافظه خارجی کاربر** باشد، نه یک فهرست وظایف دیگر.
۲. یادآور باید کاربر را به **اقدام** برساند، نه اینکه فقط برنامه تولید کند.
۳. یادآور باید هنگام به‌هم‌ریختن برنامه هم **مفید باقی بماند**.
۴. یادآور باید **حافظه خارجی**، **برنامه‌ریز** و **همراه اجرایی** باشد.
۵. در یادآور، کاربر با **داده‌هایش** سروکار دارد، نه با **ابزارها**.

## Golden Statements

| ماژول | Golden Statement |
|---|---|
| Product Vision | «حافظه خارجی، نه فهرست وظایف دیگر» |
| Smart Adaptive Calendar | «تقویم با زندگی کاربر تطبیق پیدا می‌کند، نه برعکس» |
| Task Management | «کاربر فقط وظیفه را ثبت می‌کند؛ سیستم آن را به اقدام تبدیل می‌کند» |
| Notes | «کاربر نباید هنگام ثبت یک فکر بداند چه کاربردی خواهد داشت» |
| Events | «یک Event باید همیشه به‌سادگی یک رویداد در تقویم سنتی قابل ثبت باشد» |
| Labels & Workflows | «لیبل‌ها لایه ارتباطی و کاتالیزور هستند؛ نه صرفاً یک برچسب دسته‌بندی» |
| Planning Engine | «موتور برنامه‌ریزی باید خودش را با کاربر تطبیق دهد، بدون گرفتن کنترل» |

## آمار اسناد

- **۱۴ سند تثبیت‌شده** در سه دوره
- **~۳۵۰KB محتوای ساختاریافته**
- **۷ ADR معماری** + **۴ ADR فنی**
- **۳۰+ موجودیت داده** در ۳ گروه
- **۱۱ سرویس API** با ۱۰۰+ endpoint
- **۸ اصول طراحی UX** + **Design System کامل**
- **۴ پرسونا** برای تست ADHD Usability
- **۳ محیط** استقرار (Dev/Staging/Production)

## وضعیت پروژه

- **مرحله فعلی:** تکمیل مستندسازی پایه (۳ دوره)
- **آینده:** Feature Specifications تفصیلی، User Flows، Physical Schema DDL، OpenAPI/Swagger
- **زبان اصلی اسناد:** فارسی با اصطلاحات فنی انگلیسی

## نقشه راه بعدی

### اسناد قابل توسعه

- Feature Specifications v1.0 (۰۶_FEATURE_SPECIFICATIONS) — مشخصات تفصیلی هر قابلیت
- User Flows & Wireframes v1.0 (۰۳_UX_UX_RESEARCH) — جریان‌های کاربری
- Physical Schema DDL v1.0 (۰۹_TECHNICAL_SPECIFICATIONS) — شمای فیزیکی PostgreSQL
- OpenAPI/Swagger Specification — مستندات API قابل اجرا
- Security Architecture v1.0 (۰۴_ARCHITECTURE) — معماری امنیت تفصیلی
- ADRs تفصیلی — هر Architecture Decision Record به‌صورت جداگانه

### فازهای توسعه محصول

۱. ~~تعریف محصول~~ ✓
۲. ~~معماری و فنی~~ ✓
۳. ~~UX و تست~~ ✓
۴. **توسعه MVP** (آینده)
۵. قابلیت‌های اختصاصی ADHD
۶. آزمایش با کاربران واقعی
۷. عرضه و توسعه

## لایسنس

این پروژه در مرحله تعریف است. حقوق انتشار و استفاده در مراحل بعدی مشخص خواهد شد.

---

*یادآور فقط برنامه‌های موجود کاربر را مدیریت نمی‌کند، بلکه فرصت‌های جدیدی را در زندگی واقعی او کشف می‌کند.*
