# ۰۴ — معماری سیستم

این پوشه شامل اسناد معماری کلی سیستم، تصمیم‌های معماری (ADR) و الگوهای طراحی است.

## اسناد موجود

- [System Architecture v1.0](./System_Architecture_v1.0.md) — معماری کلی سیستم  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | شامل ۷ ADR و ۹ الگوی معماری*

- [Security Architecture v1.0](./Security_Architecture_v1.0.md) — معماری امنیت تفصیلی  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | مدل تهدید STRIDE، رمزنگاری envelope، احراز هویت، OWASP API Top 10، ۵ ADR امنیتی*

## اسناد برنامه‌ریزی‌شده (آینده)

- Architecture Decision Records (ADRs) — تدوین تفصیلی هر ADR
- Service Architecture & Boundaries — جزئیات مرزبندی سرویس‌ها
- Scalability & Performance Architecture — معماری مقیاس‌پذیری

## تصمیم‌های معماری تثبیت‌شده (ADRs)

### ADRهای معماری (System Architecture v1.0)

| # | عنوان | وضعیت |
|---|---|---|
| ADR-001 | انتخاب معماری Service-Oriented | تأییدشده |
| ADR-002 | Labels به‌عنوان سرویس سراسری | تأییدشده |
| ADR-003 | Planning Engine با Change Set | تأییدشده |
| ADR-004 | تفکیک Event از Calendar Entry | تأییدشده |
| ADR-005 | AI به‌عنوان افزاینده، نه وابستگی | تأییدشده |
| ADR-006 | Privacy-by-Design | تأییدشده |
| ADR-007 | Relations Service مستقل | تأییدشده |

### ADRهای امنیتی (Security Architecture v1.0)

| # | عنوان | وضعیت |
|---|---|---|
| ADR-S01 | Refresh Token با چرخش و Detection | تأییدشده |
| ADR-S02 | رمزنگاری سمت اپ برای PRIVATE (envelope) | تأییدشده |
| ADR-S03 | سه خط دفاعی حریم خصوصی AI | تأییدشده |
| ADR-S04 | امنیت Autonomy Gateway به‌عنوان کنترل رضایت | تأییدشده |
| ADR-S05 | MVP بدون GPS و بدون مخاطبین | تأییدشده |

## الزامات معماری ثبت‌شده

۱. Label باید یک سرویس سراسری باشد، نه بخشی از کد اختصاصی Notes.
۲. ارتباط بین موجودیت‌ها باید از طریق یک مدل Relation قابل توسعه مدیریت شود.
۳. پیوست‌ها باید موجودیت مستقلی از Note داشته باشند.
۴. تنظیمات حریم خصوصی باید در سطح کاربر و موجودیت قابل ارزیابی باشند.
۵. موتور هوشمند باید پیش از تحلیل هر یادداشت، مجوز پردازش آن را بررسی کند.
۶. Quick Capture باید از نقاط مختلف برنامه قابل دسترسی باشد، نه فقط از صفحه Notes.
۷. Planning Engine نباید مستقیماً اطلاعات تقویم را تغییر دهد؛ ابتدا Change Set تولید کند.
۸. تغییرات باید Transactional باشند؛ یا کامل اعمال شوند یا اصلاً اعمال نشوند.
۹. تغییرات خودکار باید قابلیت Undo داشته باشند.
۱۰. تغییرات کوچک می‌توانند خودکار باشند؛ تغییرات مهم نیازمند تأیید کاربرند.

## لایه‌های امنیت (از Security Architecture v1.0)

```
Security Layers
├── Network Security (TLS 1.3، Firewall، UFW)
├── Application Security (argon2id، JWT، Rate Limit، Zod Validation)
├── Data Security (رمزنگاری دیسک + AES-256-GCM سمت اپ برای PRIVATE)
├── Privacy Layer (سه خط دفاعی: سرویس + تریگر DB + View)
└── Audit Layer (schedule_history با origin + Audit Events)
```

## وضعیت

- **مرحله فعلی:** تکمیل ۲ سند اصلی (معماری سیستم + معماری امنیت)
- **گام بعدی:** توسعه MVP بر اساس این اسناد
