# یادآور | YADAVAR

## System Architecture

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹
**معماری مرجع:** Product Vision & Scope v1.0، Module Specifications v1.0

---

## فهرست

۱. مأموریت سند و دامنه
۲. اصول معماری
۳. نمای کلی معماری سیستم
۴. لایه‌بندی معماری
۵. مرزبندی سرویس‌ها
۶. معماری ماژول‌های محصول
۷. معماری لایه‌های Cross-cutting
۸. جریان‌های داده اصلی
۹. الگوهای معماری
۱۰. تصمیم‌های معماری (ADRs)
۱۱. معماری امنیت
۱۲. معماری مقیاس‌پذیری و عملکرد
۱۳. استراتژی استقرار
۱۴. تکنولوژی‌های پیشنهادی
۱۵. نقشه راه معماری
۱۶. ریسک‌های معماری
۱۷. تاریخچه نسخه‌ها
۱۸. ارجاعات

---

## ۱. مأموریت سند و دامنه

### ۱.۱ — مأموریت

این سند معماری کلی سیستم یادآور را تعریف می‌کند: چگونگی ساختار ماژول‌ها، تعامل آن‌ها، جریان داده‌ها، و اصول فنی که تمام تصمیم‌های پیاده‌سازی باید بر اساس آن‌ها انجام شود.

### ۱.۲ — دامنه

این سند شامل:

- معماری لایه‌بندی سیستم
- مرزبندی سرویس‌ها و مسئولیت‌ها
- الگوهای معماری اصلی
- تصمیم‌های معماری (ADRs)
- معماری امنیت و مقیاس‌پذیری
- استراتژی استقرار

این سند شامل جزئیات پیاده‌سازی (کد، فریم‌ورک‌های خاص) نیست — این موارد در اسناد فنی پوشش داده می‌شوند.

### ۱.۳ — مرجع

این سند مبتنی بر تصمیم‌های تثبیت‌شده در دوره ۱ است:

- Product Vision & Scope v1.0
- Smart Adaptive Calendar Module v1.0
- Task Management Module v1.0
- Notes Module v1.0
- Events Module v1.0
- Labels & Workflows Module v1.0
- Planning Engine Module v1.0

---

## ۲. اصول معماری

### ۲.۱ — اصول غیرقابل‌مذاکره

این اصول از Product Vision & Scope v1.0 استخراج شده‌اند:

۱. **یادآور باید حافظه خارجی کاربر باشد، نه یک فهرست وظایف دیگر.**
۲. **یادآور باید کاربر را به اقدام برساند، نه فقط برنامه تولید کند.**
۳. **یادآور باید هنگام به‌هم‌ریختن برنامه هم مفید باقی بماند.**
۴. **در یادآور، کاربر با داده‌هایش سروکار دارد، نه با ابزارها.**
۵. **یادآور نباید کاربر را به‌خاطر انجام ندادن وظایف سرزنش کند.**

### ۲.۲ — اصول فنی تأییدشده

از دوره ۱، این اصول فنی تثبیت شده‌اند:

| # | اصل | منبع |
|---|---|---|
| ۱ | هر تغییر برنامه باید منشأ مشخص داشته باشد (کاربر/موتور/اتوماسیون) | Calendar v1.0 |
| ۲ | تغییرات باید Transactional باشند | Calendar v1.0 |
| ۳ | تغییرات خودکار باید قابلیت Undo داشته باشند | Calendar v1.0 |
| ۴ | سیستم باید از تغییرات هم‌زمان و متناقض جلوگیری کند | Calendar v1.0 |
| ۵ | تغییر سبک نباید داده‌های قبلی را حذف یا بازنویسی کند | Planning Engine v1.0 |
| ۶ | زمان‌های ثابت، مهلت‌های قطعی و محدودیت‌های کاربر باید در موتور زمان‌بندی قابل تشخیص باشند | Planning Engine v1.0 |
| ۷ | سیستم باید دلیل هر پیشنهاد مهم را توضیح دهد | Planning Engine v1.0 |
| ۸ | برای پیشنهادهای هوشمند باید Confidence و Impact مشخص باشد | Planning Engine v1.0 |
| ۹ | اعتماد پایین یا پیامد نامشخص نباید مجوز اجرای خودکار ایجاد کند | Planning Engine v1.0 |
| ۱۰ | Label باید یک سرویس سراسری باشد، نه زیرمجموعه یک ماژول | Notes v1.0 |
| ۱۱ | ارتباط بین موجودیت‌ها باید از طریق یک مدل Relation قابل توسعه مدیریت شود | Notes v1.0 |
| ۱۲ | پیوست‌ها باید موجودیت مستقلی از Note داشته باشند | Notes v1.0 |
| ۱۳ | تنظیمات حریم خصوصی باید در سطح کاربر و موجودیت قابل ارزیابی باشند | Notes v1.0 |
| ۱۴ | موتور هوشمند باید پیش از تحلیل هر یادداشت، مجوز پردازش آن را بررسی کند | Notes v1.0 |
| ۱۵ | Quick Capture باید از نقاط مختلف برنامه قابل دسترسی باشد | Notes v1.0 |
| ۱۶ | Planning Engine نباید مستقیماً اطلاعات تقویم را تغییر دهد (Change Set اول) | Planning Engine v1.0 |

### ۲.۳ — اصول طراحی معماری

| اصل | معنا |
|---|---|
| **Separation of Concerns** | هر ماژول مسئولیت مشخصی دارد |
| **Single Source of Truth** | هر داده در یک مکان اصلی نگهداری می‌شود |
| **Eventual Consistency برای Cross-Module** | هماهنگی نهایی برای روابط میان‌ماژولی |
| **Strong Consistency برای User Actions** | هماهنگی قوی برای اقدامات کاربر |
| **Progressive Enhancement** | امکانات پیشرفته تدریجی اضافه می‌شوند |
| **AI as Enhancement, Not Dependency** | هوش مصنوعی افزاینده است، نه شرط استفاده |
| **Privacy by Design** | حریم خصوصی در طراحی، نه به‌عنوان افزونه |

---

## ۳. نمای کلی معماری سیستم

### ۳.۱ — مدل معماری کلی

```
┌─────────────────────────────────────────────────────────────────────┐
│                        Client Layer                                  │
│  ┌──────────┐    ┌──────────┐    ┌──────────┐    ┌──────────┐        │
│  │  Mobile   │    │   Web    │    │ Desktop  │    │ Notification│   │
│  │  (iOS/    │    │ (PWA/    │    │ (Electron │    │  (Push/    │    │
│  │  Android) │    │  React)  │    │ /Tauri)   │    │  In-App)   │    │
│  └─────┬────┘    └─────┬────┘    └─────┬────┘    └─────┬────┘        │
│        │                │                │                │            │
└────────┴────────────────┴────────────────┴────────────────┴────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    API Gateway Layer                                  │
│  ┌────────────┐  ┌────────────┐  ┌────────────┐  ┌────────────┐    │
│  │    REST    │  │  WebSocket │  │  GraphQL   │  │   Auth     │    │
│  │    API     │  │  (Realtime) │  │  (Optional)│  │  Middleware│    │
│  └─────┬──────┘  └─────┬──────┘  └─────┬──────┘  └─────┬──────┘    │
└────────┴────────────────┴────────────────┴────────────────┴────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    Application Services Layer                          │
│                                                                        │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────┐    │
│  │  Calendar   │ │    Tasks    │ │    Notes    │ │   Events    │    │
│  │  Service    │ │  Service    │ │  Service    │ │  Service    │    │
│  └──────┬──────┘ └──────┬──────┘ └──────┬──────┘ └──────┬──────┘    │
│         │                │                │                │           │
│  ┌──────┴────────────────┴────────────────┴────────────────┴──────┐  │
│  │              Cross-cutting Services                            │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────┐    │  │
│  │  │  Labels  │ │  Relations│ │  Planning │ │  Notification│    │  │
│  │  │  Service │ │  Service  │ │   Engine  │ │   Service    │    │  │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────────┘    │  │
│  └─────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    Data Layer                                          │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌─────────┐  │
│  │  Primary DB  │  │   Cache      │  │  File Store  │  │ Search  │  │
│  │ (PostgreSQL) │  │  (Redis)     │  │  (S3/Local)  │  │ (ES)    │  │
│  └──────────────┘  └──────────────┘  └──────────────┘  └─────────┘  │
└─────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    Intelligence Layer (Progressive)                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐               │
│  │  AI Services │  │  Analytics   │  │  Background  │               │
│  │  (Optional)  │  │  Engine      │  │  Jobs         │               │
│  └──────────────┘  └──────────────┘  └──────────────┘               │
└─────────────────────────────────────────────────────────────────────┘
```

### ۳.۲ — لایه‌های اصلی

| لایه | مسئولیت | وضعیت MVP |
|---|---|---|
| **Client Layer** | رابط کاربری در پلتفرم‌های مختلف | ضروری (وب + موبایل) |
| **API Gateway** | ورودی واحد، احراز هویت، مسیریابی | ضروری |
| **Application Services** | منطق کسب‌وکار ماژول‌ها | ضروری |
| **Cross-cutting Services** | سرویس‌های سراسری (Labels، Relations، Planning) | ضروری |
| **Data Layer** | ذخیره‌سازی، کش، فایل، جست‌وجو | ضروری |
| **Intelligence Layer** | هوش مصنوعی، تحلیل، پردازش پس‌زمینه | تدریجی |

---

## ۴. لایه‌بندی معماری

### ۴.۱ — الگوی لایه‌بندی

یادآور از یک معماری **لایه‌ای با مرزبندی واضح** استفاده می‌کند:

```
Presentation Layer  (رابط کاربری)
        ↓
Application Layer   (منطق کسب‌وکار)
        ↓
Domain Layer        (مدل داده و قواعد)
        ↓
Infrastructure Layer (ذخیره‌سازی، سرویس‌های بیرونی)
```

### ۴.۲ — قواعد لایه‌بندی

| قاعده | توضیح |
|---|---|
| **وابستگی به داخل** | لایه‌های بیرونی به لایه‌های درونی وابسته‌اند، نه برعکس |
| **عدم وابستگی دایره‌ای** | هیچ دو ماژولی نباید به‌صورت دایره‌ای به هم وابسته باشند |
| **مرزبندی ماژول‌ها** | ماژول‌ها از طریق APIهای مشخص با هم ارتباط دارند، نه ارجاع مستقیم |
| **Domain Logic مستقل** | منطق دامنه نباید به فریم‌ورک یا زیرساخت وابسته باشد |

### ۴.۳ — تفکیک منطق از زیرساخت

> **منطق دامنه (Domain Logic) نباید به تکنولوژی ذخیره‌سازی وابسته باشد.**

این اجازه می‌دهد در آینده تغییر زیرساخت (مثلاً از PostgreSQL به другой DBMS) بدون بازنویسی منطق کسب‌وکار انجام شود.

---

## ۵. مرزبندی سرویس‌ها

### ۵.۱ — مرزهای ماژول‌های اصلی

هر ماژول اصلی یک **Service** مستقل با مرز مشخص است:

| سرویس | مسئولیت اصلی | مرز با سایر سرویس‌ها |
|---|---|---|
| **Calendar Service** | مدیریت تقویم، Calendar Entry، Planning Profile | از طریق Planning Engine و Relations Service |
| **Task Service** | مدیریت وظایف، چرخه عمر، شکستن | از طریق Calendar (Scheduled Slot) و Relations Service |
| **Notes Service** | مدیریت یادداشت‌ها، Quick Capture | از طریق Task/Event (Relations) و Labels Service |
| **Events Service** | مدیریت رویدادها، Origin، Commitment | از طریق Calendar (Calendar Entry) و Relations Service |

### ۵.۲ — مرزهای سرویس‌های Cross-cutting

| سرویس | مسئولیت | نحوه استفاده توسط ماژول‌ها |
|---|---|---|
| **Labels Service** | مدیریت لیبل‌ها و روابط آن‌ها | API سراسری — همه ماژول‌ها از آن استفاده می‌کنند |
| **Relations Service** | مدیریت روابط میان‌موجودیت‌ها | API سراسری — همه ماژول‌ها از آن استفاده می‌کنند |
| **Planning Engine** | تولید Change Set، تحلیل، پیشنهاد | API مشخص — Calendar و Task از آن استفاده می‌کنند |
| **Notification Service** | یادآوری‌ها و اعلان‌ها | API مشخص — همه ماژول‌ها از آن استفاده می‌کنند |
| **Privacy Service** | بررسی مجوز پردازش هوشمند | API سراسری — Intelligence Layer از آن استفاده می‌کند |

### ۵.۳ — قاعده مرزبندی

> **هیچ ماژولی نباید مستقیماً به جدول یا مدل داده ماژول دیگر دسترسی داشته باشد.**

ارتباط میان ماژول‌ها فقط از طریق:
- APIهای مشخص
- Relations Service (برای روابط)
- Event Bus (برای رویدادهای داخلی)

---

## ۶. معماری ماژول‌های محصول

### ۶.۱ — Calendar Service

**مسئولیت‌ها:**
- مدیریت Calendar Entry (Fixed/Flexible/Protected/Shared)
- مدیریت Schedule (StartAt، EndAt، Duration، TimeWindow)
- مدیریت Planning Profile و نسخه‌بندی
- مدیریت Schedule History

**وابستگی‌ها:**
- Planning Engine (برای تولید Change Set)
- Labels Service (برای فیلتر تقویم)
- Relations Service (برای اتصال به Tasks/Notes/Events)
- Notification Service (برای یادآوری‌ها)

**مدل داده مفهومی:**
```
Calendar Service
├── CalendarEntry (Fixed/Flexible/Protected/Shared)
├── Schedule
├── PlanningProfile
├── ChangeSet
├── AutonomyPolicy
└── ScheduleHistory
```

### ۶.۲ — Task Service

**مسئولیت‌ها:**
- مدیریت Task و چرخه عمر (Inbox→Ready→Scheduled→InProgress→Completed)
- مدیریت زیر‌وظایف و وابستگی‌ها
- مدیریت اولویت (User Priority / System Ranking / Execution Readiness)
- مدیریت تکرار (Recurring Instance / Recurring Series)
- اجرای 2-Minute Rule و Energy Matching

**وابستگی‌ها:**
- Calendar Service (برای Scheduled Slot)
- Labels Service (برای Context filter)
- Planning Engine (برای محاسبه System Ranking)
- Relations Service (برای اتصال به Notes/Events)

### ۶.۳ — Notes Service

**مسئولیت‌ها:**
- مدیریت Note و Templates
- Quick Capture
- مدیریت Note Relations
- مدیریت Privacy Level (Public/Standard/Private)
- مدیریت Attachments (موجودیت مستقل)

**وابستگی‌ها:**
- Labels Service (برای دسته‌بندی)
- Relations Service (برای Note-to-Task/Event)
- Privacy Service (برای بررسی مجوز پردازش)
- File Store (برای پیوست‌ها)

### ۶.۴ — Events Service

**مسئولیت‌ها:**
- مدیریت Event با Origin (Personal/External/Suggested)
- مدیریت Commitment Status (Tentative/Confirmed)
- مدیریت SuggestedEvent (پیش از تبدیل به Event)
- مدیریت Event Preparation و Follow-up (اختیاری)
- مدیریت رویدادهای تکرارشونده

**وابستگی‌ها:**
- Calendar Service (برای Calendar Entry)
- Task Service (برای Preparation/Follow-up Tasks)
- Notes Service (برای Preparation/Follow-up Notes)
- Labels Service
- Relations Service

---

## ۷. معماری لایه‌های Cross-cutting

### ۷.۱ — Labels Service

**نقش:** سرویس سراسری برای مدیریت لیبل‌ها و روابط آن‌ها با موجودیت‌ها.

```
Labels Service
├── Label Management (CRUD)
├── Label Assignment (به Note/Task/Event/CalendarEntry/Project)
├── Label Family Management
├── Label Workflow Management
└── Label Search & Filter
```

**API مفهومی:**
- `createLabel(name, family)`
- `assignLabel(labelId, entityType, entityId)`
- `getEntitiesByLabel(labelId)`
- `getLabelsByEntity(entityType, entityId)`
- `enableWorkflow(labelId, workflowType)`

### ۷.۲ — Relations Service

**نقش:** مدیریت تمام روابط میان‌موجودیت‌ها در یک مدل قابل توسعه.

```
Relations Service
├── Relation Types
│   ├── NoteToTask
│   ├── TaskToCalendar
│   ├── CalendarToNote
│   ├── EventToTask
│   ├── EventToNote
│   └── LabelToEntity
├── Relation Metadata
└── Relation History
```

**قاعده طراحی:**
> **هر نوع رابطه جدید باید بدون تغییر در ماژول‌های موجود قابل افزودن باشد.**

### ۷.۳ — Planning Engine

**نقش:** زیرسیستم مرکزی برای ساخت، تحلیل و بازتنظیم برنامه.

**هفت مؤلفه:**
۱. User Preferences & Planning Education
۲. Planning Profile Engine
۳. Planning Methods
۴. Context Engine
۵. Adaptive Planning Engine
۶. Decision & Autonomy Gateway
۷. Dynamic Calendar

**قاعده طلایی:**
> **Planning Engine مستقیماً تقویم را تغییر نمی‌دهد — ابتدا Change Set تولید می‌کند.**

### ۷.۴ — Notification Service

**نقش:** مدیریت یادآوری‌ها و اعلان‌ها در چهار نوع:
- Time-based
- Preparation-based
- Context-based
- Recovery-based

### ۷.۵ — Privacy Service

**نقش:** بررسی مجوز پردازش هوشمند برای هر موجودیت پیش از تحلیل.

```
Privacy Check Flow:
Entity → Privacy Service → Check Privacy Level → Allow/Deny AI Processing
```

---

## ۸. جریان‌های داده اصلی

### ۸.۱ — جریان Quick Capture

```
User Action (Quick Capture)
    ↓
Client → API Gateway
    ↓
Notes Service → Create Note (title-only)
    ↓
Save to Primary DB
    ↓
Async: Labels Service (suggest labels - فاز دوم)
    ↓
Return to User
```

### ۸.۲ — جریان تبدیل Note به Task (Explicit Conversion)

```
User Action (Select text → Convert to Task)
    ↓
Notes Service → Identify source note
    ↓
Task Service → Create Task (from selected text)
    ↓
Relations Service → Create NoteToTask relation
    ↓
Labels Service → Copy labels from Note to Task (optional)
    ↓
Return to User
```

### ۸.۳ — جریان Adaptive Planning

```
Trigger (delay detected / user request / schedule change)
    ↓
Planning Engine → Context Engine → Generate Context Snapshot
    ↓
Planning Engine → Adaptive Planning Engine → Analyze constraints
    ↓
Planning Engine → Generate Change Set
    ↓
Planning Engine → Autonomy Gateway → Determine approval level
    ↓
    ├── Auto-approved → Apply to Calendar (Transactional)
    └── User-approval needed → Send to User → Wait → Apply or Reject
    ↓
Calendar Service → Apply changes (Transactional + Undo log)
    ↓
Schedule History → Record change
    ↓
Notification Service → Inform user (if needed)
```

### ۸.۴ — جریان Suggested Event Acceptance

```
Lifestyle & Social Discovery → Generate SuggestedEvent
    ↓
User previews suggestion
    ↓
User accepts
    ↓
Events Service → Create Event (Origin=External, Commitment=Tentative)
    ↓
Calendar Service → Create Calendar Entry (Fixed Commitment after confirmation)
    ↓
Optional: Task Service → Create Preparation Tasks (if enabled)
    ↓
Optional: Notes Service → Suggest Follow-up Note template (if enabled)
    ↓
Return to User
```

### ۸.۵ — جریان AI Processing با Privacy Check

```
AI Service receives entity for processing
    ↓
Privacy Service → Check entity privacy level
    ↓
    ├── Public → Process normally
    ├── Standard → Process but limit semantic search visibility
    └── Private → Deny AI processing, return text-only search
    ↓
AI Service → Process (if allowed)
    ↓
Return results with confidence score
```

---

## ۹. الگوهای معماری

### ۹.۱ — الگوهای اصلی

| الگو | کاربرد | دلیل |
|---|---|---|
| **Layered Architecture** | لایه‌بندی کلی | Separation of Concerns |
| **Service-Oriented** | ماژول‌های اصلی | مرزبندی واضح، توسعه‌پذیری |
| **CQRS (partial)** | تقویم و تسک | جداسازی خواندن از نوشتن (برای عملکرد) |
| **Event Sourcing (partial)** | Schedule History | ثبت تاریخچه تغییرات |
| **Repository Pattern** | دسترسی به داده | استقلال منطق از زیرساخت |
| **Unit of Work** | تراکنش‌ها | Transactional integrity |
| **Strategy Pattern** | Planning Methods | ترکیب روش‌های برنامه‌ریزی |
| **Observer Pattern** | Notifications | جداسازی تولید از مصرف اعلان‌ها |
| **Command Pattern** | Change Set | ثبت و اجرای تغییرات با Undo |

### ۹.۲ — الگوی Change Set

این الگو مختص یادآور است:

```
Command (change request)
    ↓
Generate Change Set (proposed changes + impact analysis)
    ↓
Autonomy Gateway (determine approval level)
    ↓
    ├── Auto-apply (Transactional + Undo log)
    └── User approval → Apply or Reject
    ↓
Schedule History (record)
```

### ۹.۳ — الگوی Privacy-by-Design

```
Any AI Processing Request
    ↓
Privacy Service → Check entity privacy level
    ↓
Decision: Allow / Deny / Limit
    ↓
AI Service respects decision
```

---

## ۱۰. تصمیم‌های معماری (ADRs)

### ADR-001: انتخاب معماری Service-Oriented

**وضعیت:** تأییدشده
**تاریخ:** ۲۰۲۶-۱۲-۰۹

** زمینه:**
یادآور شامل ماژول‌های مستقل با مرزهای مشخص است (Calendar، Tasks، Notes، Events). نیاز به معماری‌ای بود که مرزبندی واضح را امکان‌پذیر کند.

**تصمیم:**
استفاده از معماری Service-Oriented با مرزبندی واضح. هر ماژول یک Service مستقل با API مشخص.

**نتیجه:**
- مرزبندی واضح مسئولیت‌ها
- توسعه‌پذیری مستقل ماژول‌ها
- امکان تست مستقل هر ماژول

### ADR-002: Labels به‌عنوان سرویس سراسری

**وضعیت:** تأییدشده

**زمینه:**
در معماری اولیه، لیبل‌ها می‌توانستند زیرمجموعه Notes یا Tasks باشند. اما تصمیم محصول (v1.2) لیبل‌ها را به‌عنوان Cross-cutting Capability تعریف کرد.

**تصمیم:**
Labels یک سرویس سراسری مستقل است که همه ماژول‌ها از آن استفاده می‌کنند.

**نتیجه:**
- یکپارچگی معنایی لیبل‌ها در کل سیستم
- امکان Label-Driven Workflow
- جست‌وجوی یکپارچه با لیبل

### ADR-003: Planning Engine با Change Set

**وضعیت:** تأییدشده

**زمینه:**
Planning Engine نیاز به تغییر برنامه داشت. اما تغییر مستقیم تقویم خطرناک بود (ممکن است تعهدات ثابت را نقض کند).

**تصمیم:**
Planning Engine مستقیماً تقویم را تغییر نمی‌دهد. ابتدا Change Set تولید می‌کند، سپس Autonomy Gateway سطح اختیار را تعیین می‌کند.

**نتیجه:**
- جلوگیری از تغییرات ناخواسته
- امکان Undo
- شفافیت در تصمیم‌ها

### ADR-004: تفکیک Event از Calendar Entry

**وضعیت:** تأییدشده

**زمینه:**
در تقویم‌های سنتی، Event و Calendar Entry یکی هستند. اما یادآور نیاز به Event بدون زمان‌بندی داشت (مثلاً "کنفرانس X" بدون تاریخ مشخص).

**تصمیم:**
Event و Calendar Entry دو موجودیت متمایز هستند. یک Event می‌تواند بدون Calendar Entry وجود داشته باشد.

**نتیجه:**
- مدل‌سازی دقیق‌تر واقعیت
- هم‌راستایی با Tasks (که نیز می‌تواند بدون زمان‌بندی باشد)
- قابل پیش‌بینی برای کاربر

### ADR-005: AI به‌عنوان افزاینده، نه وابستگی

**وضعیت:** تأییدشده

**زمینه:**
استفاده از هوش مصنوعی می‌توانست شرط استفاده از محصول باشد. اما این با اصل MVP بدون وابستگی خارجی در تضاد بود.

**تصمیم:**
نسخه اول باید بدون هوش مصنوعی هم کاملاً کاربردی باشد. هوش مصنوعی کیفیت تجربه را افزایش می‌دهد، نه شرط استفاده.

**نتیجه:**
- MVP مستقل از سرویس‌های AI خارجی
- قواعد قطعی و الگوریتم‌ها بخش بزرگی از کار را انجام می‌دهند
- اضافه‌شدن تدریجی هوشمندی در فازهای بعد

### ADR-006: Privacy-by-Design

**وضعیت:** تأییدشده

**زمینه:**
پردازش هوشمند یادداشت‌ها نیازمند احترام به حریم خصوصی کاربر بود.

**تصمیم:**
سه سطح حریم خصوصی (Public/Standard/Private) + Privacy Service برای بررسی مجوز پردازش پیش از هر تحلیل AI.

**نتیجه:**
- کاربر کنترل کامل روی داده‌هایش دارد
- AI بدون مجوز کاربر پردازش نمی‌کند
- شفافیت در فرآیند پردازش

### ADR-007: Relations Service مستقل

**وضعیت:** تأییدشده

**زمینه:**
روابط میان‌موجودیت‌ها (Note→Task، Task→Calendar، و...) اگر در هر ماژول پیاده‌سازی می‌شدند، باعث تکرار و عدم یکپارچگی می‌شدند.

**تصمیم:**
یک Relations Service مستقل برای مدیریت تمام روابط میان‌موجودیت‌ها.

**نتیجه:**
- مدل رابطه قابل توسعه
- افزودن رابطه جدید بدون تغییر ماژول‌ها
- جست‌وجوی یکپارچه روابط

---

## ۱۱. معماری امنیت

### ۱۱.۱ — اصول امنیت

| اصل | توضیح |
|---|---|
| **Authentication** | احراز هویت همه کاربران |
| **Authorization** | کنترل دسترسی به منابع |
| **Data Encryption** | رمزنگاری داده‌ها در حال انتقال و در حال استراحت |
| **Privacy by Design** | حریم خصوصی در طراحی، نه افزونه |
| **Audit Trail** | ثبت تمام تغییرات مهم |
| **Minimal Data Access** | حداقل دسترسی به داده‌ها |

### ۱۱.۲ — لایه‌های امنیت

```
Security Layers
├── Network Security (TLS، Firewall)
├── Application Security (Auth، Input Validation)
├── Data Security (Encryption، Access Control)
├── Privacy Layer (Privacy Service)
└── Audit Layer (Change History)
```

### ۱۱.۳ — احراز هویت

| روش | کاربرد |
|---|---|
| **OAuth 2.0 / OIDC** | احراز هویت کاربران |
| **JWT** | توکن‌های دسترسی |
| **Refresh Token** | تمدید نشست |
| **Biometric (mobile)** | احراز هویت بیومتریک (اختیاری) |

### ۱۱.۴ — کنترل دسترسی

| سطح | دسترسی |
|---|---|
| **Owner** | کاربر مالک داده‌های خودش است |
| **Shared** | داده‌های مشترک (Shared Commitment) با رضایت |
| **Public** | رویدادهای عمومی (Lifestyle Discovery) |
| **System** | سرویس‌های داخلی با توکن سرویس |

### ۱۱.۵ — حریم خصوصی داده‌ها

| نوع داده | سطح حفاظت |
|---|---|
| **یادداشت‌های Private** | رمزنگاری شده، بدون پردازش AI |
| **یادداشت‌های Standard** | پردازش AI محدود |
| **یادداشت‌های Public** | پردازش AI مجاز |
| **اطلاعات شخصی** | رمزنگاری در حال استراحت |
| **موقعیت مکانی** | فقط با رضایت، قابل حذف |

---

## ۱۲. معماری مقیاس‌پذیری و عملکرد

### ۱۲.۱ — استراتژی مقیاس‌پذیری

| استراتژی | کاربرد |
|---|---|
| **Horizontal Scaling** | Application Services (افزودن نمونه) |
| **Vertical Scaling** | Database (در صورت نیاز) |
| **Caching** | داده‌های پرکاربرد (Redis) |
| **CDN** | محتوای استاتیک و فایل‌ها |
| **Read Replicas** | پایگاه داده (در فاز بعدی) |
| **Async Processing** | پردازش‌های سنگین (Background Jobs) |

### ۱۲.۲ — عملکرد مورد انتظار

| متریک | هدف |
|---|---|
| **API Response Time** | < ۲۰۰ms (p95) برای عملیات اصلی |
| **Quick Capture** | < ۵۰۰ms (ثبت کامل) |
| **Calendar Load** | < ۱s (نمای هفتگی) |
| **Search** | < ۵۰۰ms (جست‌وجوی متنی) |
| **Notification Delivery** | < ۳۰s (Push notification) |

### ۱۲.۳ — استراتژی Cache

| داده | TTL | محل |
|---|---|---|
| **User Session** | ۲۴ ساعت | Redis |
| **Planning Profile** | ۱ ساعت | Redis |
| **Calendar View** | ۵ دقیقه | Redis |
| **Labels** | ۱ ساعت | Redis |
| **Static Content** | ۲۴ ساعت | CDN |

---

## ۱۳. استراتژی استقرار

### ۱۳.۱ — محیط‌ها

| محیط | هدف | وضعیت MVP |
|---|---|---|
| **Development** | توسعه و تست محلی | ضروری |
| **Staging** | تست پیش از تولید | ضروری |
| **Production** | محیط واقعی | ضروری |

### ۱۳.۲ — استراتژی Container

```
Docker Containers
├── API Services (Cal/Tasks/Notes/Events)
├── Cross-cutting Services (Labels/Relations/Planning/Notification)
├── Web Frontend (PWA)
├── Background Workers
└── Database / Cache / Search
```

### ۱۳.۳ — استراتژی CI/CD

```
Developer Push → CI Pipeline
    ↓
    ├── Lint & Type Check
    ├── Unit Tests
    ├── Integration Tests
    └── Build Container
    ↓
Deploy to Staging
    ↓
    ├── E2E Tests
    └── Smoke Tests
    ↓
Deploy to Production (with rollback capability)
```

### ۱۳.۴ — مانیتورینگ

| نوع | ابزار پیشنهادی |
|---|---|
| **Application Monitoring** | Prometheus + Grafana |
| **Log Aggregation** | ELK Stack یا Loki |
| **Error Tracking** | Sentry |
| **Uptime Monitoring** | Uptime Robot یا داخلی |
| **User Analytics** | Privacy-respecting analytics |

---

## ۱۴. تکنولوژی‌های پیشنهادی

### ۱۴.۱ — تکنولوژی‌های پیشنهادی (موضوعی به تأیید نهایی)

| لایه | تکنولوژی پیشنهادی | دلیل |
|---|---|---|
| **Backend** | Node.js (TypeScript) یا Python | توسعه سریع، اکوسیستم قوی |
| **Database** | PostgreSQL | قابلیت‌های JSON، روابط، عملکرد |
| **Cache** | Redis | عملکرد بالا، ساختارهای داده |
| **Search** | PostgreSQL Full-Text (MVP) / Elasticsearch (فاز بعد) | جست‌وجوی متنی |
| **File Storage** | S3-compatible (MinIO برای self-hosted) | مقیاس‌پذیری |
| **Frontend Web** | React + TypeScript | اکوسیستم، نوع‌دهی |
| **Frontend Mobile** | React Native یا PWA | توسعه یکپارچه |
| **Realtime** | WebSocket | به‌روزرسانی زنده تقویم |
| **Background Jobs** | Bull (Node) یا Celery (Python) | پردازش پس‌زمینه |
| **Container** | Docker + Docker Compose | استقرار ساده |
| **CI/CD** | GitHub Actions | یکپارچگی با مخزن |

> **توجه:** این پیشنهادها اولیه هستند و در سند Technical Stack نهایی تأیید خواهند شد.

### ۱۴.۲ — اصول انتخاب تکنولوژی

| اصل | توضیح |
|---|---|
| **Maturity** | تکنولوژی بالغ و پشتیبانی‌شده |
| **Community** | جامعه فعال و مستندات قوی |
| **Type Safety** | پشتیبانی از TypeScript یا Type Hints |
| **Self-Hostable** | امکان استقرار روی سرور شخصی |
| **Privacy-Respecting** | احترام به حریم خصوصی کاربران |
| **Cost-Effective** | هزینه‌های راه‌اندازی و نگهداری معقول |

---

## ۱۵. نقشه راه معماری

### ۱۵.۱ — فازبندی معماری

| فاز | محدوده | تمرکز |
|---|---|---|
| **MVP** | معماری پایه با ۴ سرویس اصلی + Labels + Relations | عملکرد هسته‌ای |
| **فاز ۲** | Planning Engine کامل + Notification پیشرفته + Realtime | هوشمندی تدریجی |
| **فاز ۳** | Intelligence Layer + Semantic Search + Analytics | هوش مصنوعی |
| **فاز ۴** | مقیاس‌پذیری پیشرفته + Multi-tenant | رشد |

### ۱۵.۲ — اولویت‌های معماری MVP

۱. معماری پایه با ۴ سرویس اصلی (Calendar، Tasks، Notes، Events)
۲. Labels Service و Relations Service
۳. Planning Engine نسخه ساده (بدون AI)
۴. Notification Service پایه
۵. Privacy Service
۶. API Gateway و Auth
۷. Database و Cache

### ۱۵.۳ — تصمیم‌های به تعویق‌افتاده

| تصمیم | زمان |
|---|---|
| GraphQL vs REST فقط | فاز ۲ |
| Microservices کامل vs Modular Monolith | فاز ۳ |
| Multi-tenant | فاز ۴ |
| Event Sourcing کامل | فاز ۳ |

---

## ۱۶. ریسک‌های معماری

### ۱۶.۱ — ریسک‌های شناسایی‌شده

| ریسک | احتمال | اثر | راهکار |
|---|---|---|---|
| **پیچیدگی Planning Engine** | بالا | بالا | شروع ساده، توسعه تدریجی |
| **هماهنگی Cross-Module** | متوسط | بالا | Relations Service + Event Bus |
| **عملکرد تقویم با داده زیاد** | متوسط | متوسط | CQRS + Caching |
| **وابستگی به AI خارجی** | پایین | بالا | AI as Enhancement اصل |
| **حریم خصوصی داده‌ها** | متوسط | حیاتی | Privacy by Design |
| **مقیاس‌پذیری** | پایین (MVP) | متوسط | Horizontal Scaling آماده |

### ۱۶.۲ — استراتژی کاهش ریسک

| ریسک | استراتژی |
|---|---|
| **پیچیدگی** | MVP ساده، توسعه تدریجی، تست مداوم |
| **هماهنگی** | APIهای مشخص، Event Bus، Relations Service |
| **عملکرد** | Caching، CQRS، شاخص‌های عملکرد |
| **حریم خصوصی** | Privacy Service، رمزنگاری، شفافیت |
| **مقیاس‌پذیری** | طراحی stateless، Horizontal Scaling آماده |

---

## ۱۷. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تدوین اولیه معماری سیستم بر اساس تصمیم‌های دوره ۱؛ یکدست‌سازی نام سرویس روابط به «Relations Service» (مطابق ADR-007، جدول §۵.۲ و API Spec) |

---

## ۱۸. ارجاعات

### اسناد مرجع

- **Product Vision & Scope v1.0** — مرجع اصلی محصول و اصول غیرقابل‌مذاکره
- **Smart Adaptive Calendar Module v1.0** — Change Set، Autonomy Gateway، Fixed/Flexible/Protected
- **Task Management Module v1.0** — سه فیلد اولویت، Start/Continue Assist
- **Notes Module v1.0** — Privacy levels، Labels سراسری، Quick Capture
- **Events Module v1.0** — Origin Model، Event/Calendar Entry تفکیک
- **Labels & Workflows Module v1.0** — Cross-cutting Capability، Label-Driven Workflow
- **Planning Engine Module v1.0** — هفت مؤلفه، Change Set، Autonomy Gateway

### الزامات معماری ثبت‌شده در ماژول‌ها

۱. Label باید یک سرویس سراسری باشد (Notes v1.0)
۲. Relations باید قابل توسعه باشند (Notes v1.0)
۳. پیوست‌ها موجودیت مستقل دارند (Notes v1.0)
۴. Privacy باید در سطح کاربر و موجودیت قابل ارزیابی باشد (Notes v1.0)
۵. Planning Engine مستقیماً تقویم را تغییر نمی‌دهد (Planning Engine v1.0)
۶. تغییرات Transactional با Undo (Calendar v1.0)
۷. Quick Capture سراسری (Notes v1.0)

### اسناد بعدی

- **Data Model & Schema v1.0** (05_DATA_MODEL)
- **API Specification v1.0** (09_TECHNICAL_SPECIFICATIONS)
- **Technical Stack Selection v1.0** (09_TECHNICAL_SPECIFICATIONS)
- **Security Architecture v1.0** (04_ARCHITECTURE)

---

*این سند به‌عنوان مرجع رسمی معماری سیستم یادآور شناخته می‌شود. تمام اسناد فنی بعدی باید با این سند هم‌راستا باشند.*