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

## اسناد پروژه

### دوره ۱ — اسناد پایه محصول ✓ تکمیل شد

| # | سند | نسخه | وضعیت |
|---|---|---|---|
| ۱ | [Product Vision & Scope](./00_PRODUCT/Product_Vision_Scope_v1.0.md) | v1.0 | تثبیت شد |
| ۲ | [Smart Adaptive Calendar](./02_PRODUCT_DEFINITION/Smart_Adaptive_Calendar_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۳ | [Task Management](./02_PRODUCT_DEFINITION/Task_Management_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۴ | [Notes](./02_PRODUCT_DEFINITION/Notes_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۵ | [Events](./02_PRODUCT_DEFINITION/Events_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۶ | [Labels & Workflows](./02_PRODUCT_DEFINITION/Labels_Workflows_Module_v1.0.md) | v1.0 | تثبیت شد |
| ۷ | [Planning Engine](./02_PRODUCT_DEFINITION/Planning_Engine_Module_v1.0.md) | v1.0 | تثبیت شد |

### دوره ۲ — اسناد فنی و معماری ✓ تکمیل شد

| # | سند | نسخه | وضعیت |
|---|---|---|---|
| ۸ | [System Architecture](./04_ARCHITECTURE/System_Architecture_v1.0.md) | v1.0 | تثبیت شد |
| ۹ | [Data Model & Schema](./05_DATA_MODEL/Data_Model_Schema_v1.0.md) | v1.0 | تثبیت شد |
| ۱۰ | [API Specification](./09_TECHNICAL_SPECIFICATIONS/API_Specification_v1.0.md) | v1.0 | تثبیت شد |
| ۱۱ | [Technical Stack Selection](./09_TECHNICAL_SPECIFICATIONS/Technical_Stack_Selection_v1.0.md) | v1.0 | تثبیت شد |

### دوره ۳ — اسناد تجربه کاربری، تست و بهره‌برداری (در دست اقدام)

| # | سند | پوشه | وضعیت |
|---|---|---|---|
| ۱۲ | UX Principles & Design System | 03_UX_UX_RESEARCH | برنامه‌ریزی‌شده |
| ۱۳ | User Flows & Wireframes | 03_UX_UX_RESEARCH | برنامه‌ریزی‌شده |
| ۱۴ | Feature Specifications | 06_FEATURE_SPECIFICATIONS | برنامه‌ریزی‌شده |
| ۱۵ | Testing & QA Strategy | 10_TESTING_QA | برنامه‌ریزی‌شده |
| ۱۶ | Runbook & Deployment | 11_RUNBOOK | برنامه‌ریزی‌شده |

## ساختار اسناد

```
YADAVAR/
├── 00_PRODUCT/                  ✓ تعریف کلی محصول
├── 01_RESEARCH/                 تحقیقات رقبا و شواهد علمی
├── 02_PRODUCT_DEFINITION/       ✓ تعریف ماژول‌ها (۷ سند)
├── 03_UX_UX_RESEARCH/           تحقیق و طراحی UX
├── 04_ARCHITECTURE/             ✓ معماری سیستم (۱ سند)
├── 05_DATA_MODEL/               ✓ مدل داده (۱ سند)
├── 06_FEATURE_SPECIFICATIONS/   مشخصات قابلیت‌ها
├── 07_AI_PLANNING_ENGINE/        موتور هوش مصنوعی
├── 08_LABELS_WORKFLOWS/          سیستم لیبل و جریان‌ها
├── 09_TECHNICAL_SPECIFICATIONS/ ✓ API و Stack (۲ سند)
├── 10_TESTING_QA/               استراتژی تست
└── 11_RUNBOOK/                  راهنمای بهره‌برداری
```

## Stack تکنولوژی تثبیت‌شده

- **Backend:** Node.js + NestJS + Prisma + TypeScript
- **Frontend:** React + React Native + Vite + TypeScript
- **Database:** PostgreSQL 16 + Redis 7
- **Storage:** S3-compatible (MinIO)
- **DevOps:** Docker + GitHub Actions
- **Monitoring:** Prometheus + Grafana + Sentry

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

## وضعیت پروژه

- **مرحله فعلی:** آغاز دوره ۳ (UX، Feature Specs، Testing، Runbook)
- **سند فعلی بعدی:** UX Principles & Design System
- **زبان اصلی اسناد:** فارسی با اصطلاحات فنی انگلیسی

## آمار اسناد

- **۱۱ سند تثبیت‌شده** در دو دوره
- **~۲۰۰KB محتوای ساختاریافته**
- **۷ ADR معماری** + **۴ ADR فنی**
- **۳۰+ موجودیت داده** در ۳ گروه
- **۱۱ سرویس API** با ۱۰۰+ endpoint

## لایسنس

این پروژه در مرحله تعریف است. حقوق انتشار و استفاده در مراحل بعدی مشخص خواهد شد.

---

*یادآور فقط برنامه‌های موجود کاربر را مدیریت نمی‌کند، بلکه فرصت‌های جدیدی را در زندگی واقعی او کشف می‌کند.*
