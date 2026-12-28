# ۰۲ — تعریف رسمی ماژول‌های محصول

این پوشه شامل تعریف رسمی و مشخصات هر ماژول یادآور است.

- [Unified Assistant & Calendar Experience v1.0](./Unified_Assistant_and_Calendar_Experience_v1.0.md) — تجربهٔ یکپارچهٔ دستیار، هدف‌های تقویمی و درک زمان طبیعی  
  *پیشنهادی برای بازبینی | ۲۰۲۶-۱۲-۲۸*

## دوره ۱ تکمیل شد ✓

### اسناد موجود

- [Product Vision & Scope v1.0](../00_PRODUCT/Product_Vision_Scope_v1.0.md) — تعریف کلی محصول  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | تلفیق Vision v1.0 + Architecture v1.1 + Unified Definition v1.2*

- [Smart Adaptive Calendar Module v1.0](./Smart_Adaptive_Calendar_Module_v1.0.md) — ماژول تقویم هوشمند  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹*

- [Task Management Module v1.0](./Task_Management_Module_v1.0.md) — ماژول مدیریت وظایف  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹*

- [Notes Module v1.0](./Notes_Module_v1.0.md) — ماژول یادداشت‌ها  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹*

- [Events Module v1.0](./Events_Module_v1.0.md) — ماژول رویدادها  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹*

- [Labels & Workflows Module v1.0](./Labels_Workflows_Module_v1.0.md) — ماژول لیبل‌ها و جریان‌ها  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹*

- [Planning Engine Module v1.0](./Planning_Engine_Module_v1.0.md) — ماژول موتور برنامه‌ریزی  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹*

## ماژول‌های اصلی

| ماژول | نسخه | وضعیت | Golden Statement |
|---|---|---|---|
| Product Vision | v1.0 | تثبیت شد | «حافظه خارجی، نه فهرست وظایف دیگر» |
| Smart Adaptive Calendar | v1.0 | تثبیت شد | «تقویم با زندگی کاربر تطبیق پیدا می‌کند، نه برعکس» |
| Task Management | v1.0 | تثبیت شد | «کاربر فقط وظیفه را ثبت می‌کند؛ سیستم آن را به اقدام تبدیل می‌کند» |
| Notes | v1.0 | تثبیت شد | «کاربر نباید هنگام ثبت یک فکر بداند چه کاربردی خواهد داشت» |
| Events | v1.0 | تثبیت شد | «یک Event باید همیشه به‌سادگی یک رویداد در تقویم سنتی قابل ثبت باشد» |
| Labels & Workflows | v1.0 | تثبیت شد | «لیبل‌ها لایه ارتباطی و کاتالیزور هستند؛ نه صرفاً یک برچسب دسته‌بندی» |
| Planning Engine | v1.0 | تثبیت شد | «موتور برنامه‌ریزی باید خودش را با کاربر تطبیق دهد، بدون گرفتن کنترل» |

## ترتیب تدوین

۱. ~~Smart Adaptive Calendar Module v1.0~~ ✓
۲. ~~Task Management Module v1.0~~ ✓
۳. ~~Notes Module v1.0~~ ✓
۴. ~~Events Module v1.0~~ ✓
۵. ~~Labels & Workflows Module v1.0~~ ✓
۶. ~~Planning Engine Module v1.0~~ ✓

## خلاصه تصمیم‌های معماری کلیدی

### تقویم هوشمند
- چهار نوع موجودیت زمانی (Fixed/Flexible/Protected/Shared)
- Change Set قبل از اعمال تغییرات (Transactional safety)
- Autonomy Gateway (small=auto, important=user approval)
- زیرسیستم Lifestyle & Social Discovery با ۳ قاعده محافظت ADHD

### مدیریت وظایف
- Task و Calendar Entry به‌عنوان دو موجودیت متمایز
- سه فیلد اولویت مجزا (User Priority/System Ranking/Execution Readiness)
- Start Assist + Continue Assist برای ADHD
- وضعیت Stuck (علاوه بر Blocked)
- پیشرفت گام‌به‌گام (بدون درصد برای ADHD)

### یادداشت‌ها
- Quick Capture با قاعده طلایی (فقط متن)
- Labels اصلی، Folders اختیاری
- AI در Notes = صفر در MVP
- سه نوع اتصال به زمان (Date Reference/Event Attachment/Time-bound Note)
- سه سطح حریم خصوصی (Public/Standard/Private)

### رویدادها
- مدل یکپارچه با سه Origin (Personal/External/Suggested)
- تفکیک Event از Calendar Entry
- Commitment Status (Tentative/Confirmed)
- Preparation/Follow-up اختیاری (قاعده طلایی: Event ساده قابل ثبت)

### لیبل‌ها و جریان‌ها
- Cross-cutting Capability (سرویس سراسری)
- دو حالت Simple Label/Workflow Label
- ۸ خانواده معنایی (راهنما، نه محدودیت)
- Cross-Module Navigation (بدون خروج از مسیر فعلی)

### موتور برنامه‌ریزی
- ۷ مؤلفه (User Preferences → Planning Profile → Methods → Context → Adaptive Engine → Autonomy Gateway → Dynamic Calendar)
- Planning Profile با نسخه‌بندی
- ۶ روش قابل ترکیب + ۴ پروفایل آماده
- Confidence/Impact Matrix
- ۹ اصل فنی برای جلوگیری از خطا

## وضعیت

- **دوره ۱:** تکمیل شد ✓
- **مرحله بعدی:** آغاز دوره ۲ (اسناد فنی و معماری)
- **سند بعدی:** System Architecture
