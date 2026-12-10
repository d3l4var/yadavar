# یادآور | YADAVAR

## AI Agent & Cross-Module Orchestration Architecture

**نسخه:** 1.0  
**وضعیت:** پیشنهادی برای تثبیت معماری — آماده بازبینی  
**تاریخ:** ۲۰۲۶-۱۲-۱۰  
**مراجع:** Product Vision v1.0، System Architecture v1.0، Security Architecture v1.0، Cross-Module Oversight v1.0، P2.6 AI Layer

---

## ۱. خلاصه و هدف

این سند معماری لایه‌ای را تعریف می‌کند که یادآور را از مجموعه‌ای از ابزارهای مرتبط به یک **سیستم مدیریت زندگی با همراه هوشمند و عامل اجرایی کنترل‌شده** تبدیل می‌کند.

AI باید بتواند با اجازه و در محدوده مجوزهای کاربر، وضعیت ماژول‌های محصول را بفهمد، اطلاعات مرتبط را کنار هم قرار دهد، پیشنهاد بسازد، گردش‌کار اجرا کند و نتیجه را پیگیری کند. این لایه نباید منطق دامنه را از نو پیاده‌سازی کند یا مستقیماً جداول پایگاه داده را دست‌کاری کند.

هدف تجربه کاربر این است:

> کاربر لازم نباشد برای استفاده از یادآور، دائماً بین ابزارها جابه‌جا شود یا بداند هر کار در کدام ماژول قرار دارد. او هدف یا مسئله‌اش را بیان می‌کند؛ یادآور زمینه را پیدا می‌کند، اقدام مناسب را پیشنهاد می‌دهد و با حفظ اختیار کاربر آن را اجرا می‌کند.

این قابلیت ابزار تشخیص یا درمان ADHD نیست. معیار موفقیت آن کاهش بار شناختی، آسان‌ترشدن شروع فعالیت و افزایش توان بازگشت به برنامه است.

## ۲. اصول غیرقابل مذاکره

1. **یکپارچگی واقعی:** AI از APIها و سرویس‌های دامنه موجود استفاده می‌کند؛ نه از query مستقیم و پراکنده به جداول.
2. **دسترسی جامع، مجوز محدود:** همه ابزارهای مجاز سیستم برای Agent قابل کشف‌اند، اما هر فراخوانی در سطح کاربر، منبع، عملیات و حساسیت داده مجوزدهی می‌شود.
3. **Privacy قبل از Context:** هیچ داده‌ای پیش از Privacy Check وارد prompt، حافظه مکالمه یا Provider نمی‌شود.
4. **Autonomy قبل از Write:** هر عملیات تغییردهنده از Autonomy Gateway عبور می‌کند.
5. **قابل توضیح و قابل بازگشت:** اقدام، دلیل، منبع، اثر و راه Undo باید روشن باشد.
6. **پیشنهاد کم، ارزش بالا:** حداکثر یک اقدام اصلی و چند گزینه محدود؛ نه فهرست بلند پیشنهادها.
7. **عدم سرزنش:** عدم پاسخ یا انجام‌نشدن پیشنهاد، نباید پیام‌های تنبیهی یا فشارآور تولید کند.
8. **AI افزاینده است، نه وابستگی حیاتی:** مسیرهای اصلی محصول بدون AI نیز باید قابل استفاده بمانند.
9. **Fail closed:** در ابهام مجوز، شکست Privacy، خطای ابزار یا نتیجه نامطمئن، نوشتار انجام نمی‌شود.
10. **عدم جعل واقعیت:** Agent باید میان داده ثبت‌شده، استنباط، پیشنهاد و اطلاعات نامعلوم تمایز بگذارد.

## ۳. معماری مفهومی

```text
User Intent
   │
   ├── Floating Assistant (Web / PWA)
   ├── In-App Contextual Assistant
   └── Actionable Notification
             │
             ▼
      Conversation & Interaction API
             │
             ▼
       AI Agent Orchestrator
       ├── Intent / Context Resolver
       ├── User Context Builder
       ├── Policy & Permission Resolver
       ├── Tool Registry / Tool Router
       ├── Plan & Action Composer
       ├── Confirmation Manager
       └── Result Explainer
             │
      ┌──────┴───────────────┐
      ▼                      ▼
 Privacy Service       Autonomy Gateway
      │                      │
      └──────────┬───────────┘
                 ▼
          Domain Tool Layer
     ├── Calendar Tools
     ├── Task Tools
     ├── Notes Tools
     ├── Event Tools
     ├── Labels / Relations
     ├── Planning Tools
     ├── Notification Tools
     ├── Discovery Tools
     └── User Preferences / Insights
                 │
                 ▼
       Existing Domain Services
                 │
                 ▼
        PostgreSQL / Redis
                 │
                 ▼
       Audit + Event Bus + Metrics
```

### مسئولیت‌ها

- **Interaction API:** ورودی‌های کاربر و کانال‌های تعاملی را یکسان می‌کند.
- **Agent Orchestrator:** هدف را تحلیل و ابزارهای لازم را به ترتیب انتخاب می‌کند.
- **Context Builder:** فقط داده‌های مجاز و حداقلی را گردآوری می‌کند.
- **Tool Registry:** قرارداد، schema، مجوز، حساسیت و سطح اثر هر ابزار را نگه می‌دارد.
- **Policy Resolver:** هویت، scope، consent، privacy و autonomy را بررسی می‌کند.
- **Domain Tool Layer:** تنها مسیر مجاز Agent برای خواندن و تغییر ماژول‌هاست.
- **Audit:** تصمیم‌ها، دسترسی‌ها، فراخوانی ابزار و نتیجه را ثبت می‌کند.

## ۴. دسترسی AI به ماژول‌ها

«دسترسی به تمام بخش‌ها» باید به معنی پوشش ابزارهای هر ماژول باشد، نه مجوز بی‌قیدوشرط.

| ماژول | خواندن مجاز | اقدام نوشتاری قابل ارائه به Agent | محدودیت |
|---|---|---|---|
| Calendar | تعهدات، بازه آزاد، ظرفیت و نماها | پیشنهاد زمان‌بندی، ساخت Change Set، اعمال تغییر مجاز | Fixed Commitment بدون تأیید تغییر نمی‌کند |
| Tasks | Inbox، وضعیت، موعد، اولویت و روابط | ساخت، خردکردن، ویرایش، شروع، تکمیل و زمان‌بندی | حذف و تغییر انبوه نیازمند تأیید صریح |
| Notes | metadata و محتوای مجاز طبق سطح Privacy | ساخت Note، خلاصه یا استخراج اقدام با consent | PRIVATE مطلقاً ممنوع؛ STANDARD محدود؛ PUBLIC طبق consent |
| Events | رویدادهای شخصی و پذیرفته‌شده | ساخت، ویرایش، آماده‌سازی و پیگیری | Suggested Event تا پذیرش، تعهد تقویمی نیست |
| Labels | فهرست و معنا/رابطه لیبل‌ها | پیشنهاد یا ساخت Label | ادغام/حذف دسته‌جمعی با تأیید |
| Relations | روابط موجود | پیشنهاد/ایجاد/حذف رابطه | تغییرات گسترده با تأیید |
| Planning | پروفایل، الگوها، برآوردها و Change Set | تحلیل، پیشنهاد، بازچینی و ساخت Change Set | Autonomy Gateway اجباری |
| Notifications | ترجیحات و اعلان‌های کاربر | ساخت/زمان‌بندی/لغو اعلان و پاسخ تعاملی | محدودیت فرکانس و quiet hours |
| Discovery | پیشنهادهای مجاز و فیلترها | جست‌وجو، رتبه‌بندی و ثبت پیشنهاد | هیچ رویداد بیرونی خودکار به تعهد تبدیل نمی‌شود |
| Integrations | وضعیت اتصال و خطاهای غیرحساس | پیشنهاد اصلاح یا شروع OAuth مجاز | Credential، token و secret برای LLM ممنوع |
| Privacy / Audit | وضعیت رضایت و لاگ متعلق به کاربر | نمایش و توضیح دسترسی‌ها | تغییر سیاست امنیتی یا حذف Audit با Agent ممنوع |
| Account / Auth | timezone، locale و ترجیحات لازم | تغییر تنظیمات کم‌خطر با تأیید مناسب | رمز، توکن نشست، کلید رمزنگاری و ایمیل خصوصی ممنوع |

### سه نوع Scope

- **Read Scope:** خواندن داده مشخص و مجاز.
- **Action Scope:** اجرای عملیات مشخص در یک ماژول.
- **Administrative Scope:** عملیات مدیریتی حساس؛ به Agent عمومی داده نمی‌شود.

Scope باید در سمت سرور و بر اساس کاربر احراز هویت‌شده اعمال شود؛ مدل زبانی نباید بتواند scope خود را افزایش دهد.

## ۵. قرارداد Tool

هر Tool باید یک قرارداد تایپ‌شده و نسخه‌دار داشته باشد:

```ts
type ToolRisk = 'READ_ONLY' | 'LOW' | 'MEDIUM' | 'HIGH' | 'FORBIDDEN';

interface AgentToolDefinition {
  name: string;
  version: string;
  module: string;
  description: string;
  inputSchema: unknown;
  outputSchema: unknown;
  requiredScopes: string[];
  dataSensitivity: 'PUBLIC' | 'STANDARD' | 'PRIVATE';
  risk: ToolRisk;
  requiresConfirmation: boolean;
  supportsUndo: boolean;
  timeoutMs: number;
}
```

قواعد اجرایی:

- ابزارها با allow-list سمت سرور ثبت می‌شوند؛ مدل اجازه ساخت ابزار یا URL دلخواه ندارد.
- ورودی و خروجی هر ابزار با schema اعتبارسنجی می‌شوند.
- مالکیت user_id از session معتبر استخراج می‌شود، نه از آرگومان مدل.
- Tool نباید query عمومی SQL یا دسترسی به filesystem/secret ارائه دهد.
- هر write دارای idempotency key، correlation id و audit event است.
- ابزارهای چندمرحله‌ای باید dry-run/preview داشته باشند.
- اجرای تکراری یک درخواست نباید داده تکراری بسازد.
- خروجی ابزار، متن نامطمئن تلقی می‌شود و نمی‌تواند دستورهای سیستمی Agent را تغییر دهد.

### سطح اثر و تأیید

| سطح | نمونه | رفتار |
|---|---|---|
| READ_ONLY | مشاهده برنامه امروز | اجرا پس از Privacy/Scope |
| LOW | پیشنهاد Label یا ساخت Draft | خودکار فقط در صورت consent و policy؛ Undo |
| MEDIUM | ایجاد Task یا Reminder | پیش‌نمایش و تأیید در تعامل اولیه؛ سیاست قابل تنظیم برای تکرارهای کم‌خطر |
| HIGH | جابه‌جایی تعهد، بازسازی روز، حذف، تغییر انبوه | تأیید صریح با نمایش اثر |
| FORBIDDEN | خواندن PRIVATE، دسترسی به credential، دورزدن guard | همیشه رد |

Autonomy Policy می‌تواند عملیات کم‌خطر را خودکار کند؛ ولی هرگز نمی‌تواند Privacy Deny یا Forbidden را override کند.

## ۶. چرخه اجرای Agent

1. دریافت پیام/رویداد و احراز هویت کاربر.
2. تشخیص Intent و تعیین کانال و زمینه.
3. گردآوری حداقل Context موردنیاز.
4. اجرای Privacy Check برای هر Entity.
5. انتخاب ابزارهای allow-listed و اعتبارسنجی scope.
6. ساخت Plan کوتاه با گام‌ها و اثر مورد انتظار.
7. اجرای ابزارهای Read و دریافت نتیجه واقعی.
8. در صورت نیاز، تولید Preview/Change Set.
9. اجرای Autonomy Evaluation.
10. گرفتن تأیید از همان کاربر و همان session برای اقدام حساس.
11. اجرای Transactional write با idempotency.
12. ثبت Audit، انتشار Event و تولید پاسخ قابل فهم.
13. پایش نتیجه و ارائه Undo/Follow-up در صورت پشتیبانی.

مدل زبانی فقط پیشنهاددهنده انتخاب ابزار است؛ تصمیم نهایی مجوز و اجرای عملیات در Backend انجام می‌شود.

## ۷. حافظه و زمینه

سه سطح حافظه از هم جدا باشند:

- **Conversation Context:** زمینه موقت یک گفت‌وگو، با TTL و قابلیت پاک‌سازی.
- **User Working Context:** ترجیحات و اطلاعات عملیاتی مجاز مانند timezone، سبک برنامه‌ریزی، quiet hours و اولویت‌های تأیید.
- **Derived Insights:** الگوهای رفتاری مانند مدت واقعی کار یا زمان‌های مناسب تمرکز؛ با شفافیت، consent، امکان مشاهده و حذف.

قواعد:
- متن PRIVATE وارد هیچ‌یک از حافظه‌های AI نمی‌شود.
- یادگیری از رفتار کاربر نباید به استنباط تشخیص پزشکی منجر شود.
- ترجیح یا الگوی استنباطی باید با منبع و confidence ذخیره شود.
- کاربر باید بتواند یک برداشت اشتباه را اصلاح کند.
- اطلاعاتی که برای یک اقدام لازم نیست، به prompt ارسال نمی‌شود.

## ۸. Event-Driven Intelligence

Agent باید فقط منتظر پیام کاربر نباشد؛ اما فعال‌بودن آن باید کنترل‌شده و کم‌مزاحمت باشد.

رویدادهای قابل بررسی:
- task.overdue / task.blocked / task.started / task.completed
- calendar.conflict / calendar.free_slot_changed
- planning.disruption_detected / change_set.pending
- event.preparation_due / event.followup_due
- note.action_candidate_detected (فقط در صورت مجاز بودن پردازش)
- notification.unanswered / user.snoozed
- user.checkin_requested

Event Bus فقط رویداد دامنه‌ای حداقلی را منتقل می‌کند؛ محتوای حساس یادداشت در event payload قرار نمی‌گیرد. مصرف‌کننده باید Context را دوباره از Privacy Service درخواست کند.

در MVP، Event Bus فعلی in-process باقی می‌ماند. برای پردازش بادوام و چندنمونه‌ای، Outbox/Queue در فاز بعد لازم است؛ نباید روی event fire-and-forget برای عملیات حیاتی تکیه شود.

## ۹. امنیت و حریم خصوصی

- Consent سراسری AI در P2.6 پیش‌فرض خاموش است؛ توسعه Agent باید این رضایت را به رضایت‌های تفکیک‌شده تبدیل کند: مکالمه، تحلیل داده، پیشنهاد pro-active، کانال Push و Provider خارجی.
- رضایت Push با رضایت AI یکی نیست.
- Provider خارجی تا قبل از انتخاب صریح کاربر و تعیین دامنه داده غیرفعال می‌ماند.
- هیچ متن PRIVATE، رمز، access token، refresh token، API key، encryption key یا اطلاعات احراز هویت به Provider ارسال نمی‌شود.
- Prompt injection در Note، Event، عنوان Task، محتوای وب و Connectorها باید به‌عنوان داده نامطمئن تلقی شود.
- Tool output هرگز مجوز جدید یا دستور سیستمی ایجاد نمی‌کند.
- Rate limit، هزینه/توکن، timeout، circuit breaker و سقف اقدامات لازم است.
- Audit باید actor، tool، entity، policy decision، confirmation، outcome و correlation id را ثبت کند؛ محتوای کامل مکالمه به‌طور پیش‌فرض در Audit ذخیره نشود.
- شکست Privacy، Scope، Autonomy یا Audit بادوام برای عملیات حساس باید fail-closed باشد.

## ۱۰. فازبندی

### A0 — پایه و قراردادها
- Tool Registry و Tool Contract
- Permission Resolver
- Context Builder
- Agent Run / Tool Call / Confirmation مدل داده
- Audit و trace

### A1 — Copilot فقط‌خواندنی
- پرسش از برنامه امروز/هفته
- جست‌وجوی Task، Note مجاز، Event و Relation
- توضیح علت اولویت و پیشنهاد اقدام بعدی
- هیچ write از طریق Agent

### A2 — Action Copilot
- ساخت و ویرایش Task، Note و Reminder
- تبدیل Note مجاز به Task
- ساخت Event draft
- Change Set برای Calendar/Planning
- Preview، confirmation و Undo

### A3 — Proactive Companion
- رویدادهای زمینه‌ای و پیشنهادهای کم‌تعداد
- اعلان قابل پاسخ
- Snooze، Done، Reschedule، Ask AI
- تنظیم quiet hours، frequency cap و digest

### A4 — Cross-Module Agent
- سناریوهای چندماژولی
- پیگیری نتیجه اقدام
- حافظه ترجیحات و insights با consent
- تحلیل کیفیت و بهبود گردش‌کارها

### A5 — Provider و کانال‌های توسعه‌یافته
- Provider خارجی اختیاری
- PWA Push و در صورت ساخت کلاینت، Native Push
- ابزارهای صوتی/ورودی چندرسانه‌ای در صورت نیاز

## ۱۱. معیارهای پذیرش

- هیچ Tool بدون Auth، Scope و Privacy اجرا نشود.
- هیچ write بدون Autonomy Evaluation ثبت نشود.
- همه ابزارهای اصلی ماژول‌ها در Registry با schema و تست قرارداد ثبت شوند.
- تست منفی برای PRIVATE، user isolation، prompt injection و tool output spoofing وجود داشته باشد.
- تمام writeها idempotent و در صورت پشتیبانی قابل Undo باشند.
- عملیات حساس با تأیید کاربر از طریق یک confirmation record غیرقابل جعل انجام شوند.
- کاربر بتواند در Audit ببیند AI چه داده‌ای را خوانده و چه تغییری داده است.
- خاموش‌کردن AI، قابلیت‌های اصلی برنامه را مختل نکند.
- نرخ اعلان ناخواسته و dismiss/snooze پایش شود.
- سناریوهای انتهابه‌انتها از Intent تا نتیجه و Undo آزموده شوند.

## ۱۲. تصمیم‌های باز برای تثبیت

1. Provider مکالمه‌ای نسخه اول: Local-only، یا Provider خارجی اختیاری با consent مستقل؟
2. محدوده consent: سراسری با کنترل‌های تفکیک‌شده یا consent در سطح هر ماژول؟
3. سیاست خودکارسازی عملیات LOW/MEDIUM و سقف تعداد اقدامات در هر Run.
4. نگهداری تاریخچه مکالمه و مدت TTL.
5. کانال Push: PWA Web Push در اولین نسخه یا پس از تکمیل Action Copilot؟
6. سیاست کاربر برای پیام‌های proactive: خاموش، digest، یا real-time محدود؟

این موارد تا تصویب، پیش‌فرض محافظه‌کارانه دارند: Provider محلی، proactive خاموش، Push اختیاری، و writeهای حساس نیازمند تأیید.
