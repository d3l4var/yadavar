# یادآور | YADAVAR

## Events Module

**نسخه ۱.۰**  
**وضعیت:** تثبیت‌شده  
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹  
**معماری مرجع:** Product Vision & Scope v1.0  

---

## فهرست

۱. مأموریت ماژول
۲. تفاوت Event با Task و Note
۳. تصمیم معماری بنیادی: مدل یکپارچه با Origin‌های متفاوت
۴. مدل Origin: Personal / External / Suggested
۵. Commitment Status: Tentative / Confirmed
۶. چرخه عمر Event
۷. اطلاعات هر Event (مدل داده)
۸. Event Preparation Workflow
۹. Event Follow-up Capture
۱۰. ارتباط با Calendar (Event و Calendar Entry)
۱۱. رویدادهای تکرارشونده
۱۲. تقابل زمانی و مدیریت تداخل
۱۳. یادآوری‌های مرتبط با Event
۱۴. ارتباط با سایر ماژول‌ها
۱�۵. معماری داده مفهومی
۱۶. محدوده MVP
۱۷. شاخص‌های ارزیابی
۱۸. قاعده طلایی ماژول
۱۹. اصول طراحی ماژول
۲۰. تاریخچه نسخه‌ها
۲۱. ارجاعات

---

## ۱. مأموریت ماژول

### ۱.۱ — تعریف رسمی

> **یادآور باید اتفاقات و تعهدات زمان‌محور زندگی را مدیریت کند.**

### ۱.۲ — نمونه‌هایی که مدیریت می‌شود

- جلسات، قرارها و ملاقات‌ها
- کلاس‌ها، دوره‌ها و برنامه‌های آموزشی
- رویدادهای خانوادگی و اجتماعی
- مناسبت‌ها و برنامه‌های شخصی
- رویدادهای فرهنگی و تفریحی
- رویدادهای پیشنهادی سیستم از زیرسیستم Lifestyle & Social Discovery

### ۱.۳ — نقش ماژول در محصول

Events ماژولی است که تعهدات و اتفاقات با زمان مشخص را مدیریت می‌کند. این ماژول با Tasks (که اجرایی هستند) و Notes (که حافظه‌ای هستند) متفاوت است.

---

## ۲. تفاوت Event با Task و Note

### ۲.۱ — جدول مرزها

| موجودیت | مفهوم | مثال |
|---|---|---|
| **Note** | اطلاعاتی که باید حفظ شوند | یادداشت درباره جلسه |
| **Task** | کاری که باید انجام شود | آماده‌سازی ارائه جلسه |
| **Event** | اتفاق یا تعهد زمان‌محور | جلسه با تأمین‌کننده |
| **Calendar Entry** | جایگاه زمانی یک فعالیت | سه‌شنبه ۱۰ تا ۱۱ برای جلسه |

### ۲.۲ — روابط کلیدی

- یک Event می‌تواند چند Task داشته باشد (آماده‌سازی، مطالعه، پیگیری).
- یک Event می‌تواند به Note متصل شود.
- یک Event به Calendar Entry متصل می‌شود.

### ۲.۳ — تفاوت اصلی Event و Task

| مفهوم | توضیح |
|---|---|
| **Event** | اتفاقی که در زمان مشخص رخ می‌دهد یا قرار است رخ دهد. کاربر در آن شرکت‌کننده است، نه مسئول اجرای آن. |
| **Task** | کاری که کاربر باید خودش انجام دهد، با زمان قابل‌جابه‌جایی. |

---

## ۳. تصمیم معماری بنیادی: مدل یکپارچه با Origin‌های متفاوت

### ۳.۱ — سؤال بنیادی

> آیا رویدادهای شخصی و تعهدات کاربر (مثل جلسه، قرار پزشک و تولد) و رویدادهای بیرونی (مثل سینما، همایش، نمایشگاه و کلاس) باید در یک ماژول یکپارچه Events مدیریت شوند؟

### ۳.۲ — تصمیم نهایی

> **بله، یکپارچه — با سه ملاحظه معماری حیاتی.**

### ۳.۳ — استدلال برای یکپارچگی

۱. **از دید کاربر، همه‌چیز «یک اتفاق» است** — کاربر نمی‌خواهد بداند رویداد از کجا آمده است.
۲. **Calendar integration ساده‌تر می‌شود** — یک مدل Calendar Entry، نه چند مدل.
۳. **Suggested Event می‌تواند بدون تبدیل پیچیده وارد تقویم شود** — این کل ارزش پیشنهادی Lifestyle & Social Discovery است.
۴. **Label-Driven Workflow یکپارچه‌تر عمل می‌کند** — یک لیبل می‌تواند هم رویداد شخصی و هم رویداد کشف‌شده را پوشش دهد.

---

## ۴. مدل Origin: Personal / External / Suggested

### ۴.۱ — تفکیک Origin از Type و Commitment Status

این سه **نباید** در یک فیلد ادغام شوند:

| مفهوم | ماهیت | مثال |
|---|---|---|
| **Origin** (منشأ) | چطور رویداد ایجاد شده | Personal / External / Suggested |
| **Type** (نوع) | چه نوع رویدادی است | Meeting / Class / Social / ... |
| **Commitment Status** | سطح تعهد | Tentative / Confirmed |

### ۴.۲ — نمونه‌های ترکیبی

- یک رویداد می‌تواند Origin=External، Type=Class، Commitment=Confirmed باشد.
- یک رویداد می‌تواند Origin=Suggested، Type=Social، Commitment=Tentative باشد.

### ۴.۳ — سه Origin

| Origin | تعریف | مثال |
|---|---|---|
| **Personal** | رویدادی که کاربر شخصاً تعریف کرده | جلسه با دوست، تولد خانواده |
| **External** | رویدادی از منبع بیرونی ثبت شده | کلاس، همایش، وقت پزشک |
| **Suggested** | پیشنهاد از Lifestyle & Social Discovery | سینما، نمایشگاه، رویداد کشف‌شده |

---

## ۵. Commitment Status: Tentative / Confirmed

### ۵.۱ — دو سطح تعهد

| Status | معنا |
|---|---|
| **Tentative** | تعهد موقت — ممکن است تغییر کند |
| **Confirmed** | تعهد قطعی — فقط با تأیید آگاهانه کاربر تغییر می‌کند |

### ۵.۲ — رفتار سیستم

- رویدادهای **Tentative** می‌توانند به‌صورت خودکار در صورت تداخل جابه‌جا شوند.
- رویدادهای **Confirmed** مانند Fixed Commitment رفتار می‌کنند — بدون تأیید کاربر تغییر نمی‌کنند.

---

## ۶. چرخه عمر Event

### ۶.۱ — چرخه عمومی

```
Suggested (در Discovery)
    ↓
User Preview (کاربر بررسی می‌کند)
    ↓
    ├── Reject → حذف از Discovery
    ├── Save for Later → باقی می‌ماند در Discovery
    └── Accept → تبدیل به Event (Origin=External, Commitment=Tentative)
        ↓
    Calendar Integration → Calendar Entry (Fixed Commitment)
        ↓
    Event Occurrence → In Progress
        ↓
    Completed (با Follow-up Notes)
        ↓
    Archived
```

### ۶.۲ — نکته معماری حیاتی

> **در مرحله Suggested، این موجودیت در Calendar Entry نیست** — چون هنوز تعهد نیست.

این با اصل v1.1 (هیچ تعهد ثابتی بدون تأیید کاربر در تقویم قرار نمی‌گیرد) هم‌راستاست.

### ۶.۳ — وضعیت‌های اصلی

| وضعیت | معنا |
|---|---|
| **Suggested** | پیشنهاد در Discovery (هنوز Event نیست) |
| **Tentative** | Event با تعهد موقت |
| **Confirmed** | Event با تعهد قطعی |
| **In Progress** | در حال رخ دادن |
| **Completed** | تکمیل شده (با Follow-up) |
| **Canceled** | لغو شده |
| **Archived** | بایگانی شده |

---

## ۷. اطلاعات هر Event (مدل داده)

### ۷.۱ — مدل اطلاعاتی اولیه

| فیلد | توضیح |
|---|---|
| **Title** | عنوان رویداد |
| **Description** | شرح و جزئیات |
| **Origin** | Personal / External / Suggested |
| **Type** | نوع رویداد (Meeting/Class/Social/...) |
| **CommitmentStatus** | Tentative / Confirmed |
| **Status** | وضعیت چرخه عمر |
| **StartAt** | زمان شروع |
| **EndAt** | زمان پایان |
| **AllDay** | آیا تمام‌روز است |
| **Location** | مکان |
| **Attendees** | شرکت‌کنندگان |
| **Labels** | لیبل‌های مرتبط |
| **Notes** | یادداشت‌های مرتبط |
| **Tasks** | وظایف مرتبط (Preparation/Follow-up) |
| **CalendarEntry** | ارجاع به CalendarEntry |
| **Recurrence** | تکرار رویداد |
| **Reminder** | یادآوری‌های مرتبط |
| **Source** | منبع ایجاد (برای Suggested) |

---

## ۸. Event Preparation Workflow

### ۸.۱ — مفهوم

این یکی از قوی‌ترین فرصت‌های تمایز است. یک Event معمولاً **نیاز به آماده‌سازی** دارد.

| نوع Event | نمونه Preparation |
|---|---|
| جلسه | پیش‌خوانی، آماده‌سازی دستور جلسه |
| کلاس | مطالعه قبل، آماده‌سازی سؤال |
| سفر | رزرو بلیط، بستن وسایل |
| نمایشگاه | بررسی نقشه، انتخاب بخش‌ها |

### ۸.۲ — رفتار سیستم

Event باید یک **Preparation Task List** خودکار داشته باشد. این به‌صورت یک Template قابل تنظیم است:

- جلسه → [آماده‌سازی دستور جلسه، پیش‌خوانی، آماده‌سازی اسناد]
- سفر → [رزرو بلیط، رزرو هتل، بستن چمدان، چک کردن اسناد]

### ۸.۳ — اتصال به ماژول Tasks

این Preparation Tasks به‌صورت **Flexible Activity** در تقویم پیشنهاد می‌شوند.

### ۸.۴ — اختیاری بودن

> **Preparation Tasks اختیاری هستند.** کاربر می‌تواند فعال یا غیرفعال کند.

---

## ۹. Event Follow-up Capture

### ۹.۱ — مفهوم

بعد از یک Event، معمولاً **اقدامات و یادداشت‌ها** تولید می‌شود.

| نوع Event | نمونه Follow-up |
|---|---|
| جلسه | تصمیم‌ها، اقدامات بعدی |
| کلاس | نکات، تمرین‌ها |
| نمایشگاه | ایده‌ها، اطلاعات تماس |

### ۹.۲ — رفتار سیستم

یک **Post-Event Note** خودکار، با قالب مرتبط با نوع Event.

مثلاً بعد از یک Meeting Event، یک Note با قالب «Meeting Notes» (حاضرین/تصمیم‌ها/اقدامات) پیشنهاد می‌شود.

### ۹.۳ — اتصال به ماژول Notes

این با قالب‌های آماده Notes (که در v1.0 تأیید شد) هم‌راستاست.

### ۹.۴ — اختیاری بودن

> **Follow-up Notes اختیاری هستند.** کاربر می‌تواند فعال یا غیرفعال کند.

---

## ۱۰. ارتباط با Calendar (Event و Calendar Entry)

### ۱۰.۱ — تفکیک معماری حیاتی

| موجودیت | معنا | مثال |
|---|---|---|
| **Event** | اتفاق یا تعهد زمان‌محور | «جلسه با تأمین‌کننده» |
| **Calendar Entry** | جایگاه زمانی آن در تقویم | «سه‌شنبه ۱۰ تا ۱۱» |

### ۱۰.۲ — اصل معماری

> **یک Event می‌تواند بدون Calendar Entry وجود داشته باشه.**

مثلاً «کنفرانس X» که هنوز تاریخش مشخص نیست. این با اصل Tasks (یک Task می‌تواند بدون زمان‌بندی وجود داشته باشد) هم‌راستاست و قابل پیش‌بینی برای کاربر است.

### ۱۰.۳ — ارتباط با Fixed/Flexible/Protected

| نوع Event | نوع Calendar Entry |
|---|---|
| Confirmed Event | Fixed Commitment |
| Tentative Event | Flexible Activity (تا زمان Confirmation) |
| Suggested Event | هنوز Calendar Entry ندارد |

---

## ۱۱. رویدادهای تکرارشونده

### ۱۱.۱ — نمونه‌ها

- کلاس‌ها (هفتگی)
- جلسات تکرارشونده
- قرارهای پزشکی دوره‌ای
- مناسبت‌های سالانه

### ۱۱.۲ — مدل تکرار

با ماژول Tasks هم‌راستاست:

| مدل | توضیح | مثال |
|---|---|---|
| **Recurring Instance** | هر نوبت یک رویداد مستقل | حضور در همایش‌های مختلف |
| **Recurring Series** | یک مجموعه تکرارشونده | کلاس زبان هفتگی |

### ۱۱.۳ — مدیریت استثنا

موتور تکرار باید بتواند:

- استثناها را مدیریت کند
- لغو یک نوبت را مدیریت کند
- تغییر زمان یک نوبت را بدون خراب‌کردن کل الگو مدیریت کند

---

## ۱۲. تقابل زمانی و مدیریت تداخل

### ۱۲.۱ — اصل طراحی

تقویم سنتی فقط می‌گوید «تداخل دارید.» یادآور باید **بگوید چیکار کنی**.

### ۱۲.۲ — مدیریت تداخل تطبیقی

| وضعیت تداخل | پیشنهاد یادآور |
|---|---|
| دو Event شخصی هم‌زمان | «کدام اولویت بالاتر دارد؟» + پیشنهاد جابه‌جایی |
| Event + Protected Time | «آیا Protected Time را می‌شکنیم یا Event را جابه‌جا می‌کنیم؟» |
| Event + Flexible Activity | «فعالیت شناور به زمان دیگر منتقل شد» (خودکار) |
| دو Suggested Event هم‌زمان | «کدام را انتخاب می‌کنی؟» + حذف دیگری از Discovery |

### ۱۲.۳ — هم‌راستایی با Calendar

این با موتور Change Set در Calendar v1.0 هم‌راستاست.

---

## ۱۳. یادآوری‌های مرتبط با Event

### ۱۳.۱ — چهار نوع یادآوری

با Calendar v1.0 هم‌راستاست:

| نوع یادآوری | زمان ارسال |
|---|---|
| **Time-based** | در زمان مشخص |
| **Preparation-based** | پیش از شروع (با پیشنهاد آماده‌سازی) |
| **Context-based** | هنگام فراهم‌شدن شرایط |
| **Recovery-based** | زمانی که کاربر از برنامه خارج شده |

### ۱۳.۲ — نمونه یادآوری Event

به‌جای اینکه فقط بگوید «جلسه ساعت ۱۰»، می‌تواند یادآوری کند:

> «جلسه با تأمین‌کننده ۳۰ دقیقه دیگر شروع می‌شود؛ یادداشت آماده‌سازی را باز کرده‌اید؟»

---

## ۱۴. ارتباط با سایر ماژول‌ها

### ۱۴.۱ — جدول تعامل

| ماژول | تعامل با Events |
|---|---|
| **Calendar** | تبدیل Event به Calendar Entry |
| **Tasks** | Preparation Tasks و Follow-up Tasks |
| **Notes** | Preparation Notes و Follow-up Notes |
| **Labels** | فیلتر، گروه‌بندی و Workflow |
| **Lifestyle & Social Discovery** | منبع Suggested Events |
| **Notification Engine** | یادآوری‌های مرتبط با Event |
| **Planning Engine** | تحلیل تداخل و پیشنهاد بازچینی |

### ۱۴.۲ — نمونه تعامل یکپارچه

یک Suggested Event از Lifestyle & Social Discovery:

۱. کاربر در Discovery پیشنهاد را می‌بیند.
۲. پیشنهاد را Accept می‌کند.
۳. سیستم به‌صورت خودکار یک Event (Origin=External, Commitment=Tentative) می‌سازد.
۴. Calendar Entry ایجاد می‌شود.
۵. در صورت تمایل کاربر، Preparation Tasks پیشنهاد می‌شود.
۶. در صورت تمایل کاربر، Follow-up Note با قالب مناسب پیشنهاد می‌شود.

---

## ۱۵. معماری داده مفهومی

```
Events
│
├── Event
│   ├── Title
│   ├── Description
│   ├── Origin (Personal/External/Suggested)
│   ├── Type (Meeting/Class/Social/...)
│   ├── CommitmentStatus (Tentative/Confirmed)
│   ├── Status (Suggested/Tentative/Confirmed/InProgress/Completed/Canceled/Archived)
│   ├── StartAt
│   ├── EndAt
│   ├── AllDay
│   ├── Location
│   ├── Attendees
│   ├── Labels (ارجاع به سرویس سراسری لیبل)
│   ├── CalendarEntry (ارجاع به CalendarEntry)
│   ├── Recurrence
│   └── Reminder
│
├── EventPreparation (اختیاری)
│   ├── TemplateType
│   ├── Tasks (ارجاع به ماژول Tasks)
│   └── Notes (ارجاع به ماژول Notes)
│
├── EventFollowup (اختیاری)
│   ├── TemplateType
│   ├── Notes (ارجاع به ماژول Notes)
│   └── Tasks (ارجاع به ماژول Tasks)
│
├── SuggestedEvent (موجودیت مستقل، هنوز Event نیست)
│   ├── Source (Discovery Engine)
│   ├── DiscoveryMetadata
│   └── UserDecision (Pending/Accepted/Rejected/SavedForLater)
│
├── RecurringEvent
│   ├── RecurringInstance (مدل مستقل)
│   └── RecurringSeries (مدل مجموعه)
│
└── EventHistory
```

---

## ۱۶. محدوده MVP

### ۱۶.۱ — قابلیت‌های MVP

| قابلیت | MVP | فاز دوم | فاز سوم |
|---|---|---|---|
| ثبت Event شخصی (Personal) | ضروری | | |
| ثبت Event بیرونی (External) | ضروری | | |
| Commitment Status (Tentative/Confirmed) | ضروری | | |
| Event → Calendar Entry | ضروری | | |
| Event تکرارشونده (هر دو مدل) | ضروری | | |
| یادآوری‌های اصلی | ضروری | | |
| تداخل ساده (نمایش) | ضروری | | |
| اتصال به Tasks | ضروری | | |
| اتصال به Notes | ضروری | | |
| Suggested Event (پذیرش ساده) | ضروری | | |
| Event Preparation Workflow | | فاز دوم | |
| Event Follow-up Capture | | فاز دوم | |
| Adaptive Conflict Management | | فاز دوم | |
| Lifestyle & Social Discovery سطح ۲ | | فاز دوم | |
| Lifestyle & Social Discovery سطح ۳ | | | فاز پیشرفته |

### ۱۶.۲ — اصل MVP

> **یک Event باید همیشه به‌سادگی یک رویداد در تقویم سنتی قابل ثبت باشد.**

Preparation Tasks و Follow-up Notes باید **اختیاری** باشند و فقط در صورت تمایل کاربر فعال شوند.

---

## ۱۷. شاخص‌های ارزیابی

| شاخص | مفهوم |
|---|---|
| **Event Attendance Rate** | درصد رویدادهایی که کاربر واقعاً در آن‌ها شرکت کرده |
| **Preparation Adoption** | درصد رویدادهایی که Preparation Tasks برای آن‌ها فعال شده |
| **Follow-up Capture Rate** | درصد رویدادهایی که Follow-up Note برای آن‌ها ساخته شده |
| **Suggested Event Acceptance** | درصد پیشنهادهای کشف‌شده که پذیرفته شده‌اند |
| **Conflict Resolution Time** | زمان لازم برای حل تداخل‌ها |
| **Recurring Event Stability** | ثبات الگوهای تکرارشونده |
| **Event-to-Task Conversion** | درصد رویدادهایی که به تسک تبدیل شده‌اند |

---

## ۱۸. قاعده طلایی ماژول

> **یک Event باید همیشه به‌سادگی یک رویداد در تقویم سنتی قابل ثبت باشد.**

### ۱۸.۱ — هشدار: Event Overload در ADHD

یک ریسک جدی برای ADHD: **Eventها می‌توانند منبع جدید استرس شوند.**

اگر یادآور با رابطه‌های پیچیده (Preparation/Follow-up/Recurrence) یک Event ساده را به یک «پروژه کوچک» تبدیل کند، بار شناختی به‌جای کاهش، افزایش پیدا می‌کند.

### ۱۸.۲ — راهکار

- Preparation Tasks و Follow-up Notes **اختیاری** هستند.
- فقط در صورت تمایل کاربر فعال می‌شوند.
- کاربر می‌تواند به‌سادگی یک Event ثبت کند و ادامه دهد.

---

## ۱۹. اصول طراحی ماژول

### ۱۹.۱ — اصول کلی محصول که در این ماژول اعمال می‌شوند

- **Low Cognitive Load** — حداقل بار شناختی در ثبت Event
- **Frictionless Capture** — ثبت سریع رویدادها
- **Non-Punitive UX** — حذف احساس گناه و سرزنش در تداخل‌ها
- **Adaptive Experience** — مدیریت تطبیقی تداخل‌ها
- **Human-Controlled Intelligence** — تأیید کاربر برای تغییرات مهم

### ۱۹.۲ — اصول اختصاصی Events

- Event و Calendar Entry دو موجودیت متمایز هستند.
- یک Event می‌تواند بدون Calendar Entry وجود داشته باشد.
- رویدادهای شخصی، بیرونی و پیشنهادی در یک ماژول یکپارچه مدیریت می‌شوند.
- هیچ رویداد پیشنهادی بدون تأیید کاربر به تقویم وارد نمی‌شود.
- Preparation و Follow-up اختیاری هستند.
- مدیریت تداخل تطبیقی است، نه فقط نمایش.
- Suggested Event هنوز Event نیست — یک پیشنهاد است.

---

## ۲۰. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 0.1 | ۲۰۲۶-۱۲-۰۹ | پیش‌نویس اولیه — مأموریت، تفاوت با Task/Note، تصمیم بنیادی یکپارچگی |
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تثبیت نهایی — اضافه‌شدن Origin Model، Commitment Status، چرخه عمر، Preparation Workflow، Follow-up Capture، Adaptive Conflict Management، قاعده طلایی |

---

## ۲۱. ارجاعات

- **Product Vision & Scope v1.0** — مرجع اصلی محصول
- **Smart Adaptive Calendar Module v1.0** — Calendar Entry، Fixed/Flexible/Protected Time، Change Set
- **Task Management Module v1.0** — Preparation/Follow-up Tasks، Recurring Instance/Series
- **Notes Module v1.0** — Preparation/Follow-up Notes، Templates
- **Unified Definition v1.2** — Label به‌عنوان Cross-cutting Capability
- **Research Phase 1** — شواهد علمی Prospective Memory و Time Blindness

---

*این سند به‌عنوان مرجع رسمی ماژول Events شناخته می‌شود. تغییرات در این ماژول باید با این سند هم‌راستا باشند.*
