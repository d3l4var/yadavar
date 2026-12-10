# ۰۷ — موتور هوش مصنوعی و برنامه‌ریزی

این پوشه شامل موتور برنامه‌ریزی تطبیقی، کشف رویداد، یکپارچگی بیرونی، نظارت میان‌ماژولی و معماری عامل هوشمند یادآور است.

## اسناد معماری و محصول

### اسناد موجود و تثبیت‌شده

- [Discovery Service Specification v1.0](./Discovery_Service_Specification_v1.0.md) — کشف رویداد بیرونی و Connectorها.
- [External Integration Architecture v1.0](./External_Integration_Architecture_v1.0.md) — اتصال دوطرفه، Service Token، Webhook و Calendar Export.
- [Cross-Module Oversight & Access v1.0](./Cross_Module_Oversight_v1.0.md) — ماتریس دسترسی، Privacy Service، Autonomy Gateway و Audit Trail.
- [P3 UI/UX Specification v1.0](./P3_UI_UX_Specification_v1.0.md) — تجربه کاربری قابلیت‌های P3.
- [P3 Integration Alignment v1.0](./P3_Integration_Alignment_v1.0.md) — همگامی P3 با ماژول‌های موجود.

### اسناد جدید عامل هوشمند — پیشنهادی برای تثبیت

- [AI Agent Architecture v1.0](./AI_Agent_Architecture_v1.0.md) — معماری عامل اجرایی، Tool Registry، دسترسی میان‌ماژولی، Context Builder، Privacy/Autonomy و فازبندی.
- [AI Interaction, Floating Assistant & Actionable Notifications v1.0](./AI_Interaction_UX_Notifications_v1.0.md) — حباب شناور، دستیار زمینه‌ای، اعلان قابل پاسخ، PWA Push و UX ضد مزاحمت.
- [AI Usage Scenarios v1.0](./AI_Usage_Scenarios_v1.0.md) — ۲۰ سناریوی عملیاتی با ابزارها، رفتار مورد انتظار، محدودیت‌ها و تست‌های پذیرش.\n- [AI Access, Entitlements & Interaction Academy Architecture v1.0](./AI_Access_Entitlements_Academy_Architecture_v1.0.md) — مدل Subscription/BYOK، entitlementهای inference و زیرساخت، امنیت API Key، Metering و آموزش استاندارد تعامل.

## مؤلفه‌های موتور برنامه‌ریزی

۱. User Preferences & Planning Education  
۲. Planning Profile Engine  
۳. Planning Methods  
۴. Context Engine  
۵. Adaptive Planning Engine  
۶. Decision & Autonomy Gateway  
۷. Dynamic Calendar

## مؤلفه‌های هوش مصنوعی و هماهنگ‌سازی

۸. Discovery Service  
۹. External Integration Gateway  
۱۰. AI Enhancement Layer  
۱۱. Privacy Service  
۱۲. Audit Trail  
۱۳. AI Agent Orchestrator  
۱۴. Tool Registry & Tool Router  
۱۵. Context Builder & Permission Resolver  
۱۶. Conversation / Interaction API  
۱۷. Proactive Event Coordinator  
۱۸. Actionable Notification Adapter  \n۱۹. AI Access & Entitlement Manager  \n۲۰. Provider Gateway  \n۲۱. AI Usage Metering  \n۲۲. Yadavar AI Academy & Interaction Framework

## اصل دسترسی میان‌ماژولی

AI باید ابزارهای همه ماژول‌های مجاز را بشناسد و از آن‌ها استفاده کند، اما مجوز اجرای هر ابزار باید در Backend بررسی شود. هیچ LLM نباید scope خود را تعیین یا افزایش دهد.

سه Gate اجباری:
**Privacy Service (خواندن) → Autonomy Gateway (نوشتن) → Audit Trail (ردیابی).**

- خواندن PRIVATE برای AI ممنوع است.
- پردازش STANDARD محدود و مشروط به سیاست Privacy است.
- نوشتار از مسیر Domain Service و Toolهای allow-listed انجام می‌شود.
- تغییرات مهم، حذف، عملیات انبوه و تعهدات ثابت نیازمند تأیید صریح‌اند.
- خروجی ابزار و محتوای خارجی داده نامطمئن هستند و نمی‌توانند دستورهای Agent را تغییر دهند.

## اصل دسترسی Subscription و BYOK\n\n- Subscription و BYOK دو مسیر تأمین مدل‌اند، نه دو نسخه متفاوت از هوش محصول.\n- قابلیت‌های Product، سناریوها، Toolها و Policyهای مجاز در هر دو مسیر یکسان‌اند.\n- تفاوت در منبع پرداخت inference، سهمیه و entitlement خدمات زیرساختی است.\n- اجرای پس‌زمینه، پایش proactive و Push می‌توانند entitlement مستقل داشته باشند.\n- BYOK به معنی رایگان‌بودن Provider یا دسترسی نامحدود به زیرساخت یادآور نیست.\n- کلید API فقط در Backend و از طریق Provider Gateway قابل استفاده است؛ ورود آن به Prompt، Frontend Storage و Log ممنوع است.\n- رضایت ارسال داده به Provider خارجی، رضایت پردازش ماژول‌ها و رضایت proactive مستقل‌اند.\n\n## اصول تجربه کاربری AI

- حباب شناور همیشه قابل دسترسی، اما قابل بستن و غیرفعال‌سازی است.
- دستیار زمینه‌ای باید صفحه و Entity فعلی را بفهمد، بدون اینکه context به‌معنی رضایت برای خواندن محتوای خصوصی باشد.
- اعلان‌ها باید قابل Snooze، Dismiss و پاسخ باشند و به حباب/گفت‌وگو متصل شوند.
- quiet hours، Protected Time، frequency cap و digest از الزامات پایه‌اند.
- عدم پاسخ، رضایت محسوب نمی‌شود؛ عدم انجام وظیفه نیز نباید پیام سرزنش‌آمیز تولید کند.

آموزش تعامل باید کوتاه، مرحله‌ای، ADHD-friendly و در هر دو مسیر دسترسی یکسان باشد.\n\n## فازبندی پیشنهادی AI Agent

| فاز | تمرکز | خروجی |
|---|---|---|
| A0 | قراردادها و امنیت | Tool Registry، Permission Resolver، Context Builder، Audit |
| A1 | Read-only Copilot | پرسش از برنامه و جست‌وجوی مجاز در ماژول‌ها |
| A2 | Action Copilot | ساخت/ویرایش Task، Note، Reminder و Change Set با تأیید |
| A3 | Proactive Companion | Event-driven prompts و اعلان قابل پاسخ |
| A4 | Cross-Module Agent | سناریوهای چندماژولی و پیگیری نتیجه |
| A5 | Provider/Channels | Provider خارجی اختیاری و کانال‌های Push/Native |

## سناریوهای مرجع

۲۰ سناریو در [AI Usage Scenarios](./AI_Usage_Scenarios_v1.0.md) ثبت شده‌اند؛ از Quick Capture و خردکردن Task تا بازچینی روز، تبدیل Note به Task، آمادگی رویداد، کاهش خستگی اعلان، بازیابی پس از وقفه و کنترل درخواست‌های پرریسک.

## وضعیت

- P2.6 AI Enhancement با Provider محلی و رضایت خاموش پیش‌فرض پیاده‌سازی شده است.
- P3.1 زیرساخت Discovery، Integration، Privacy و Audit را به مخزن اضافه کرده است.
- Agent مکالمه‌ای با Tool Registry اجرایی، حباب شناور و اعلان Push تعاملی هنوز پیاده‌سازی نشده است.
- اسناد AI Agent، Interaction UX، Scenarios و Access/Entitlements در شاخه مستقل برای بازبینی ایجاد شده‌اند؛ این اسناد هنوز نباید به‌عنوان قابلیت عملیاتی تلقی شوند.
