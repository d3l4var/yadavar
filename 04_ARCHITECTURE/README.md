# ۰۴ — معماری سیستم

این پوشه شامل معماری کلان، معماری امنیت، تصمیم‌های معماری (ADR) و الگوهای طراحی یادآور است.

## اسناد معماری

- [System Architecture v1.0](./System_Architecture_v1.0.md) — معماری کلان سیستم، مرزبندی سرویس‌ها و جریان‌های اصلی.
- [Security Architecture v1.0](./Security_Architecture_v1.0.md) — مدل تهدید STRIDE، رمزنگاری، احراز هویت و امنیت API.
- [Client Platform Architecture v1.0](./Client_Platform_Architecture_v1.0.md) — هدف انتشار دوکلاینتی Android Native و Responsive Web، ویجت‌ها، آفلاین و مسیر مهاجرت فنی.
- [AI Agent Architecture v1.0](../07_AI_PLANNING_ENGINE/AI_Agent_Architecture_v1.0.md) — معماری عامل هوشمند میان‌ماژولی، Tool Registry، Context Builder، Policy Resolver، Privacy/Autonomy و Audit. وضعیت: پیشنهادی برای تثبیت.
- [ADR-A01: Agentic Plan Execution](./ADR-A01_Agentic_Plan_Execution_v1.0.md) — ارتقای عامل هوشمند به الگوی Plan-then-Execute چندمرحله‌ای. وضعیت: پیشنهادی (۱۴۰۵-۰۹).\n- [ADR-SEC-002: Sensitive Label Profile Data](./ADR-SEC-002_Sensitive_Label_Profile_Data_v1.0.md) — رمزنگاری context-bound، چرخه کلید، کنترل رضایت و audit پایدار برای داده‌های حساس پروفایل. وضعیت: پیشنهادی؛ پیش‌نیاز Slice B2.
- [ADR-SEC-002: Sensitive Label Profile Data](./ADR-SEC-002_Sensitive_Label_Profile_Data_v1.0.md) — رمزنگاری context-bound، چرخه کلید، کنترل رضایت و audit پایدار برای داده‌های حساس پروفایل. وضعیت: پیشنهادی؛ پیش‌نیاز Slice B2.
- [ADR-BD-001: Body Doubling Presence](./ADR-BD-001_Body_Doubling_Presence_v1.0.md) — مدل حریم خصوصی حضور هم‌تمرکز: فقط حضور زودگذر در Redis، شناسهٔ مبهم، بدون محتوای حساب. وضعیت: تأییدشده (v0.40).

## تصمیم‌های معماری تثبیت‌شده (ADRs)

### معماری سیستم

| # | عنوان | وضعیت |
|---|---|---|
| ADR-001 | Service-Oriented Architecture | تأییدشده |
| ADR-002 | Labels به‌عنوان سرویس سراسری | تأییدشده |
| ADR-003 | Planning Engine با Change Set | تأییدشده |
| ADR-004 | تفکیک Event از Calendar Entry | تأییدشده |
| ADR-005 | AI به‌عنوان افزاینده، نه وابستگی | تأییدشده |
| ADR-006 | Privacy-by-Design | تأییدشده |
| ADR-007 | Relations Service مستقل | تأییدشده |
| ADR-BD-001 | حضور هم‌تمرکز (Body Doubling) — حریم خصوصی | تأییدشده (v0.40) |

### معماری امنیت

| # | عنوان | وضعیت |
|---|---|---|
| ADR-S01 | Refresh Token با چرخش و Detection | تأییدشده |
| ADR-S02 | رمزنگاری سمت اپ برای PRIVATE (envelope) | تأییدشده |
| ADR-S03 | سه خط دفاعی حریم خصوصی | تأییدشده |
| ADR-S04 | Autonomy Gateway به‌عنوان کنترل رضایت | تأییدشده |
| ADR-S05 | MVP بدون GPS و بدون مخاطبین | تأییدشده |\n| ADR-SEC-002 | حفاظت از داده حساس پروفایل لیبل | پیشنهادی؛ پیش از B2 تصویب شود |

### معماری AI Agent

| # | عنوان | وضعیت |
|---|---|---|
| ADR-A01 | Agentic Plan Execution (Plan-then-Execute) | پیشنهادی |

## الزامات معماری

۱. Label یک سرویس سراسری است، نه بخشی از کد اختصاصی Notes.
۲. ارتباط بین موجودیت‌ها از طریق Relation مدیریت می‌شود.
۳. پیوست‌ها موجودیت مستقل‌اند.
۴. تنظیمات حریم خصوصی در سطح کاربر و موجودیت ارزیابی می‌شوند.
۵. هر دسترسی AI به داده از Privacy Service عبور می‌کند.
۶. هر نوشتار AI از Autonomy Gateway عبور می‌کند.
۷. Planning Engine ابتدا Change Set تولید می‌کند و مستقیماً تقویم را تغییر نمی‌دهد.
۸. تغییرات حساس Transactional، قابل Audit و در صورت امکان قابل Undo هستند.
۹. Toolهای AI فقط از APIهای دامنه استفاده می‌کنند؛ SQL مستقیم و دسترسی به Secret ممنوع است.
۱۰. scope ابزارها سمت سرور و بر اساس کاربر احراز هویت‌شده اعمال می‌شود.
۱۱. هیچ Provider خارجی بدون consent مستقل داده دریافت نمی‌کند.
۱۲. AI باید در صورت خطای Policy یا ابهام مجوز، fail-closed عمل کند.
۱۳. هر plan آژانسی باید پیش از اجرا توسط کاربر تأیید شود (ADR-A01).

## لایه‌های امنیت

~~~text
Network Security
Application Security (Auth, Scope, Rate Limit, Validation)
Data Security (Encryption / Key Management)
Privacy Layer (Privacy Service + Database protections)
Autonomy Layer (Change Set + Approval + Undo + Plan Approval)
Audit Layer (AI access, tool calls, decisions, outcomes, plans)
~~~

## وضعیت

- System Architecture و Security Architecture: تثبیت‌شده.
- Client Platform Architecture: هدف محصولی قطعی؛ مسیر فنی و مهاجرت نیازمند ارزیابی و ADR اجرایی.
- AI Agent Architecture: سند پیشنهادی جدید برای بازبینی.
- ADR-A01 (Agentic Plan Execution): پیشنهادی، منتظر بازبینی پیش از شروع AX-1.\n- ADR-SEC-002 (Sensitive Label Profile Data): پیشنهادی، پیش‌نیاز هرگونه ذخیره داده حساس در Slice B2.
- جزئیات Tool Registry، Agent Runtime و کانال‌های تعاملی تا تصویب سند، مجوز شروع پیاده‌سازی مستقل ندارند.
