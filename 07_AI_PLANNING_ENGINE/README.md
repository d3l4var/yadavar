# ۰۷ — موتور هوش مصنوعی و برنامه‌ریزی

این پوشه شامل اسناد موتور برنامه‌ریزی تطبیقی، کشف رویداد بیرونی،
یکپارچگی خارجی و نظارت میان‌ماژولی هوش مصنوعی است.

## اسناد موجود

### مشخصات فنی

- [Discovery Service Specification v1.0](./Discovery_Service_Specification_v1.0.md) — کشف رویداد بیرونی
  *تثبیت‌شده | ۲۰۲۶-۱۲-۱۰ | سرویس Lifestyle & Social Discovery، معماری چهارلایه، Connector framework، Ingestion API، فازبندی P3.1–P3.4*

- [External Integration Architecture v1.0](./External_Integration_Architecture_v1.0.md) — یکپارچگی دوطرفه با دنیای بیرونی
  *تثبیت‌شده | ۲۰۲۶-۱۲-۱۰ | Service Token، Webhook subscriptions، Calendar Export (ICS/CalDAV)، Embeddable Widgets، OAuth 2.0، Rate Limiting چندلایه*

- [Cross-Module Oversight & Access v1.0](./Cross_Module_Oversight_v1.0.md) — نظارت و دسترسی میان‌ماژولی
  *تثبیت‌شده | ۲۰۲۶-۱۲-۱۰ | ماتریس دسترسی کامل، Privacy Service، Autonomy Gateway، Audit Trail، Event Bus داخلی*

### طراحی و همگامی

- [P3 UI/UX Specification v1.0](./P3_UI_UX_Specification_v1.0.md) — جاگیری بصری و تعاملی P3
  *تثبیت‌شده | ۲۰۲۶-۱۲-۱۰ | معماری اطلاعات، کارت پیشنهاد، تقویم و popover، تنظیمات یکپارچگی، داشبورد حریم خصوصی، سیستم بصری، الگوهای تعاملی، i18n، دسترس‌پذیری، ضد تداخل*

- [P3 Integration Alignment v1.0](./P3_Integration_Alignment_v1.0.md) — همگامی با بخش‌های موجود
  *تثبیت‌شده | ۲۰۲۶-۱۲-۱۰ | ماتریس همگامی با P2.1–P2.7، همگامی ماژول‌به‌ماژول، ۶ قاعدهٔ عدم تداخل، جریان‌های دادهٔ یکپارچه، سازگاری عقبرونده، تست‌های یکپارچگی*

## مؤلفه‌های موتور برنامه‌ریزی

۱. **User Preferences & Planning Education** — آموزش روش‌ها، انتخاب سبک و شناخت ترجیحات کاربر
۲. **Planning Profile Engine** — ساخت و مدیریت پروفایل برنامه‌ریزی شخصی
۳. **Planning Methods** — روش‌ها و قواعد برنامه‌ریزی (Time Blocking، MIT، Pomodoro، Eisenhower، Energy-Based، Flexible Planning)
۴. **Context Engine** — زمان، انرژی، اولویت و شرایط
۵. **Adaptive Planning Engine** — ساخت، تحلیل و بازتنظیم برنامه
۶. **Decision & Autonomy Gateway** — تعیین سطح اختیار (تغییر کوچک/مهم)
۷. **Dynamic Calendar** — نمایش برنامه و تعامل مستقیم کاربر با تقویم

## مؤلفه‌های لایهٔ هوش مصنوعی (فاز P3)

۸. **Discovery Service** — کشف رویداد بیرونی (سینما، نمایشگاه، همایش، تخفیف)
۹. **External Integration Gateway** — ورودی/خروجی به برنامه‌های ثالث (Service Token، Webhook، ICS)
۱۰. **AI Enhancement Layer** — تحلیل هوشمند با احترام به حریم خصوصی (Privacy-Gated)
۱۱. **Privacy Service** — نگهبان دسترسی AI به دادهٔ کاربر
۱۲. **Audit Trail** — ردیابی کامل دسترسی‌های AI

## قواعد اختیار سیستم

| نوع تغییر | سطح اختیار |
|---|---|
| جابه‌جایی وظیفه شناور در محدوده مجاز | خودکار |
| تنظیم جزئی زمان یک فعالیت شناور | خودکار |
| تقسیم وظیفه بزرگ به مراحل کوچک | پیشنهاد یا خودکار طبق تنظیم کاربر |
| تغییر زمان تعهد ثابت | ممنوع بدون تأیید |
| تغییر اولویت یک وظیفه مهم | تأیید کاربر |
| جابه‌جایی قرار یا جلسه ثابت | تأیید کاربر |
| حذف وظیفه یا رویداد | تأیید کاربر |
| تغییر سبک اصلی برنامه‌ریزی | تأیید کاربر |
| تغییر زمان محافظت‌شده | تأیید کاربر |
| کشف رویداد بیرونی | فقط پیشنهاد — هرگز خودکار به تقویم |
| ورودی از منبع بیرونی | فقط SuggestedEvent — هرگز به دادهٔ کاربر |

## اصل مهم

تغییر خودکار نباید هیچ تعهد ثابت، محدودیت سخت، اولویت حیاتی یا تصمیم قبلی کاربر را نقض کند. تمام تغییرات خودکار باید قابل مشاهده، قابل بازگشت و دارای تاریخچه باشند.

هوش مصنوعی بدون نظارت ساختاریافته، به جای کاهش بار شناختی، آن را
افزایش می‌دهد. لایهٔ AI یادآور با سه gate اجباری کنترل می‌شود:
**Privacy Service** (خواندن) → **Autonomy Gateway** (نوشتن) → **Audit Trail** (ردیابی).

## فازبندی P3

| فاز | تمرکز | وضعیت | سند پیاده‌سازی |
|---|---|---|---|
| **P3.1** | Discovery Foundation + External Integration + Privacy/Audit | آمادهٔ پیاده‌سازی | [`P3.1_Implementation_Plan_v1.0.md`](../12_IMPLEMENTATION/P3.1_Implementation_Plan_v1.0.md) |
| **P3.2** | Connector Expansion + Webhooks + Enforcement | برنامه‌ریزی‌شده | — |
| **P3.3** | AI Enhancement + Transparency + Widgets | برنامه‌ریزی‌شده | — |
| **P3.4** | OAuth 2.0 + CalDAV + Hardening | برنامه‌ریزی‌شده | — |

## تضمین‌های کلیدی P3

1. **همگامی کامل** — ماتریس همگامی با همهٔ فازهای P2 و همهٔ ماژول‌ها (Integration Alignment §۲)
2. **جاگیری صحیح** — تب در Events، پنل در Settings، ۰ آیکون در sidebar (UI/UX §۳)
3. **ضد تداخل** — ۶ قاعدهٔ صریح برای جلوگیری از تداخل بصری و منطقی (UI/UX §۱۶)
4. **سبکی** — حداکثر ۱ کارت در امروز، lazy loading، bundle budget <۳۰KB gzip (UI/UX §۱۶.۴)
5. **برجستگی بصری** — کشف‌پذیر اما مزاحم نیست، Progressive Disclosure (UI/UX §۲.۱)
6. **یکپارچگی** — همان پالت فصلی، دارک‌مود، RTL، i18n، WCAG AA (UI/UX §۱۱)
7. **نظارت AI** — هر دسترسی سه gate عبور می‌کند (Oversight §۲.۲)
8. **شفافیت** — کاربر می‌بیند AI چه کرده (Oversight §۱۰، UI/UX §۱۰)

## وضعیت

- **مرحله فعلی:** اسناد P3 تثبیت‌شده (۵ سند) — آمادهٔ ورود به فاز پیاده‌سازی
- **مرحلهٔ قبلی:** P2.7 (آمادگی عملیاتی) — پیاده‌سازی‌شده ✓
- **گام بعد:** شروع P3.1 طبق [`P3.1_Implementation_Plan_v1.0.md`](../12_IMPLEMENTATION/P3.1_Implementation_Plan_v1.0.md)
