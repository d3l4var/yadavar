# تغییرات

نسخه‌گذاری معنایی: `MAJOR.MINOR.PATCH`. هر نسخه با Tag در مخزن ثبت می‌شود و
Release Gate آن در `12_IMPLEMENTATION/README.md` مستند است.

---

## [Unreleased] — P3 Specifications (آمادهٔ پیاده‌سازی)

سه سند تثبیت‌شده در `07_AI_PLANNING_ENGINE/` فاز P3 را تعریف می‌کنند —
بزرگ‌ترین گام تکاملی یادآور پس از MVP: کشف رویداد بیرونی، یکپارچگی خارجی
دوطرفه، و نظارت میان‌ماژولی هوش مصنوعی.

### افزوده (اسناد)

- **[`Discovery_Service_Specification_v1.0.md`](./07_AI_PLANNING_ENGINE/Discovery_Service_Specification_v1.0.md)**
  — سرویس Lifestyle & Social Discovery: کشف رویداد بیرونی (سینما، نمایشگاه،
  همایش، تخفیف)، معماری چهارلایه، Connector framework (Eventbrite، Evand،
  ایسمان، Telegram، custom HTTP)، Ingestion API با Service Token، رتبه‌بندی
  ۶ مؤلفه‌ای (label_match، distance، time_fit، energy_fit، price، discount)،
  Geofilter، Deduplication، Privacy-First Ingestion، فازبندی P3.1–P3.4.
- **[`External_Integration_Architecture_v1.0.md`](./07_AI_PLANNING_ENGINE/External_Integration_Architecture_v1.0.md)**
  — یکپارچگی دوطرفه با دنیای بیرونی: Service Token با scope و IP allow-list،
  Webhook subscriptions با HMAC-SHA256 و retry policy (۵ تلاش)، Calendar
  Export (iCalendar + CalDAV)، Embeddable Widgets (Quick Capture، Today،
  Next Action)، OAuth 2.0 برای سرویس‌های ثالث، Rate Limiting چندلایه (IP /
  user / token / source / endpoint)، Audit trail و Prometheus metrics.
- **[`Cross_Module_Oversight_v1.0.md`](./07_AI_PLANNING_ENGINE/Cross_Module_Oversight_v1.0.md)**
  — نظارت و دسترسی میان‌ماژولی هوش مصنوعی: ماتریس دسترسی کامل (READ / WRITE /
  CONDITIONAL / DENY) در سراسر ۱۱ ماژول، Privacy Service به‌عنوان نگهبان
  خواندن (PUBLIC/STANDARD/PRIVATE)، Autonomy Gateway به‌عنوان کنترل‌کنندهٔ
  نوشتار (AUTO/USER_APPROVAL/PENDING/DENIED)، چهار جریان نظارتی (Discovery →
  Calendar، Planning → Calendar، AI Enhancement → Notes، External Inbound →
  SuggestedEvent)، Internal Event Bus، AI audit log با API کاربر، DB trigger
  privacy_gate به‌عنوان لایهٔ دوم دفاعی.
- **`07_AI_PLANNING_ENGINE/README.md`** به‌روزرسانی شد — فهرست سه سند جدید،
  مؤلفه‌های لایهٔ AI (۵ مؤلفه)، فازبندی P3، قواعد اختیار جدید برای کشف و
  ورودی بیرونی.

### تصمیم‌های کلیدی

| موضوع | تصمیم | سند مرجع |
|---|---|---|
| کشف رویداد همیشه پیشنهاد است | هیچ SuggestedEvent بدون `POST /accept` وارد تقویم نمی‌شود | Discovery §۲.۲ |
| منبع بیرونی هرگز دادهٔ کاربر را نمی‌بیند | Privacy-First Ingestion — فقط کاندید می‌فرستد | Discovery §۱۰.۱ |
| یادداشت PRIVATE هرگز به AI نمی‌رود | دو لایه: Privacy Service + DB trigger | Oversight §۴.۴، §۹.۲ |
| هر دسترسی AI سه gate عبور می‌کند | Privacy Service → Autonomy Gateway → Audit Trail | Oversight §۲.۲ |
| External Inbound فقط به `suggested_events` می‌نویسد | هیچ write به Calendar/Tasks/Notes | Oversight §۸.۲ |
| Rate Limiting به Redis منتقل می‌شود | الزامی برای چند نمونهٔ API | Ext. Integration §۷.۲ |

### قابلیت‌های جدید برای پیاده‌سازی (P3.1)

| بخش | endpointهای جدید |
|---|---|
| Inbound | `POST /events/suggested/ingest`، `POST /ingest-batch` |
| User-Facing | `GET /suggested`، `POST /accept`، `POST /reject`، `POST /save-for-later` |
| Source Management | `GET/POST/DELETE /sources`، `POST /sources/:id/test` |
| Service Token | `POST/GET/DELETE /integrations/tokens` |
| Calendar Export | `GET /calendar/export.ics`، `GET /calendar/feed.ics` |
| Webhooks | `POST/GET/DELETE /integrations/webhooks`، `POST /webhooks/:id/test` |
| Audit | `GET /users/me/ai-audit-log` |
| Health | `GET /integrations/health` |

### فازبندی P3

| فاز | تمرکز | وضعیت |
|---|---|---|
| **P3.1** | Discovery Foundation + External Integration + Privacy/Audit | آمادهٔ پیاده‌سازی |
| **P3.2** | Connector Expansion + Webhooks + Enforcement | برنامه‌ریزی‌شده |
| **P3.3** | AI Enhancement + Transparency + Widgets | برنامه‌ریزی‌شده |
| **P3.4** | OAuth 2.0 + CalDAV + Hardening | برنامه‌ریزی‌شده |

---

## [Unreleased] — P3.1 Oversight foundation (audit trail)

سند Cross-Module Oversight سه لایهٔ نظارت تعریف می‌کند: Privacy Service، Autonomy
Gateway و Audit Trail. دو لایهٔ اول از قبل بودند (P2.6 و v0.2.0)؛ لایهٔ سوم اصلاً
وجود نداشت — هیچ‌جا ثبت نمی‌شد که AI چه چیزی را خوانده، نوشته یا رد کرده است.

### افزوده

- **جدول `ai_audit_log`** (migration `0006`) با enumهای `ai_actor_type`،
  `ai_audit_action`، `ai_audit_privacy`، `ai_audit_autonomy` و دو ایندکس
  (ردپای کاربر به‌ترتیب زمان، و رد شدن‌ها).
- **`ai/audit.service.ts`** — `record()` هرگز خطا را به فراخوان نمی‌دهد (از دست
  دادن یک خط لاگ بهتر از از کار انداختن endpoint است) و `list()` همیشه با
  `user_id` محدود می‌شود.
- **`ai/events.ts`** — Event Bus داخلی (EventEmitter) با شنوندهٔ محافظت‌شده؛
  شنوندهٔ خطادار نمی‌تواند ناشر را بشکند. bus توزیع‌شده (Redis Pub/Sub) کار P3.4 است.
- **`GET /users/me/ai-audit-log`** — ردپای خودِ کاربر با `from`/`to`/`action`/`limit`.
- **اتصال به دو مسیر واقعی:** تحلیل یادداشت (READ و DENIED با دلیل) و اعمال
  تغییرمجموعهٔ برنامه‌ریزی (WRITE با `autonomy_level = USER_APPROVAL`).

### اصلاح‌شده (دور بازبینی همین افزایش)

- **یادداشت PRIVATE می‌توانست `ai_analysis_enabled = true` داشته باشد** اگر
  همان درخواست صریحاً `true` می‌فرستاد؛ امروز نشتی نبود (gate اول PRIVATE را
  می‌بیند) ولی حالتی بود که با اولین بازنویسی gate به نشتی تبدیل می‌شد. حالا
  PRIVATE مطلق است.
- **بررسی checksum در `restore-db.sh` به نام فایل داخل sidecar وابسته بود** —
  یک پشتیبان کپی/تغییرنام‌داده‌شده به دلیل اشتباه رد یا پذیرفته می‌شد. حالا هش
  خودِ فایل با هش ثبت‌شده مقایسه می‌شود (خروجی ۴ در عدم تطابق).

### تأیید

```
typecheck OK · unit 323/323 · e2e 37/37 · smoke OK (شامل audit-log)
54 لبه · 44 رتبه‌بندی · 50 بازسازی · 27 AI · concurrency OK
i18n 685 کلید × ۳ · openapi سبز · Playwright 40/40 · drill OK
```

---

## [Unreleased] — P2.7 Operational readiness

دو چیز که «کار می‌کرد» ولی در لحظهٔ بحران جواب نمی‌داد: پشتیبانی که هرگز
بازگردانده نشده بود، و سقف نرخی که در حافظهٔ هر پروسه جدا شمرده می‌شد.

### افزوده

- **آزمون بازیابی (`scripts/backup-drill.sh`)** — پشتیبان تازه می‌گیرد، checksum
  را بررسی می‌کند، در پایگاه دادهٔ موقت `yadavar_restore_check` بازمی‌گرداند،
  تعداد ردیف‌های هشت جدول کلیدی را با زنده مقایسه می‌کند و پایگاه دادهٔ موقت را
  پاک می‌کند. اختلاف = شکست.
- **`scripts/restore-db.sh`** — بازیابی با تأیید checksum؛ بازنویسی پایگاه دادهٔ
  زنده فقط با `--to-live` و `CONFIRM_RESTORE=yes`.
- **`sha256` کنار هر دامپ** — تشخیص خرابی خاموش بدون باز کردن آرشیو.
- **`yadavar-backup.timer`** (systemd کاربری، روزانه ۰۳:۳۰، `Persistent=true`) +
  `scripts/install-backup-timer.sh` با `enable-linger` تا با بسته‌شدن نشست از کار نیفتد.
- **`RedisThrottlerStorage`** — شمارندهٔ سقف نرخ در Redis، کلید
  `throttle:<name>:<key>`؛ همهٔ نمونه‌های API یک سقف مشترک دارند.

### تصمیم

**Fail-open در قطع Redis:** درخواست‌ها مسدود نمی‌شوند و یک هشدار لاگ می‌شود؛
قطع کش نباید API را از کار بیندازد (همان رفتار قبلی با storage حافظه‌ای).

### تأیید

```
typecheck OK · unit 317/317 · e2e 37/37
smoke OK · 54 لبه · 44 رتبه‌بندی · 49 بازسازی · 17 AI · concurrency OK
i18n 685 کلید × ۳ · openapi سبز · Playwright 40/40
drill OK — ۸ جدول، live == restored
سقف مشترک: ۳۴ درخواست متناوب روی دو نمونه (3000/3001) → ۳۰ پاسخ ۲۰۰ و ۴ پاسخ ۴۲۹
```

---

## [Unreleased] — P2.6 AI layer with a privacy gate

زیرساخت دادهٔ AI (جدول `note_ai_analysis`، تریگر محافظ، نمای `notes_ai_processable`)
از روز اول وجود داشت و هیچ مصرف‌کننده‌ای نداشت. حالا مسیر کامل است — با gate
قبل از provider، نه بعد از آن.

### افزوده

- **`ai/privacy.ts`** — تصمیم خالص `canProcess` با دلیل خوانا: `NO_CONSENT`،
  `NOTE_PRIVATE`، `NOTE_OPT_OUT`، `NOTE_ARCHIVED`.
- **`ai/provider.ts`** — رابط `AiProvider` + پیاده‌سازی پیش‌فرض
  `LocalExtractiveProvider`: خلاصهٔ استخراجی (جمله‌های خودِ متن)، برچسب از
  موضوع‌های موجود، پیشنهاد اقدام از جمله‌های امری. **هیچ درخواست شبکه‌ای، هیچ
  متن بیرون‌رفته** — با تست واحد که `fetch` را مسموم می‌کند.
- **`GET/PATCH /ai/settings`** — رضایت در `users.preferences.ai` با
  `jsonb_set` (بدون read-modify-write). **پیش‌فرض خاموش.**
- **`POST /notes/:id/analyze`** — سه خط دفاع: تصمیم gate، خواندن متن از نمای
  `notes_ai_processable` (نه جدول)، و تریگر پایگاه داده. رد → ۴۲۲
  `PRIVACY_VIOLATION` با `reason`.
- **`GET/DELETE /notes/:id/analysis`** — خواندن تحلیل‌ها و پاک‌سازی کامل
  (حق فراموشی بدون حذف یادداشت).
- **رابط کاربری:** کارت رضایت در تنظیمات با توضیح صریح محل اجرا؛ دکمهٔ «تحلیل»
  در یادداشت فقط با رضایت روشن، و پیام صریح برای یادداشت خصوصی.

### اصلاح‌شده

- **`ai_analysis_enabled` در API نبود** — انصراف هر یادداشت در داده وجود داشت
  ولی راهی برای تنظیمش نبود؛ حالا در `PATCH /notes/:id` پذیرفته می‌شود و
  انصراف صریح بر مقدار مشتق‌شده از `privacy_level` اولویت دارد.

### تصمیم مهم

provider پیش‌فرض **محلی و قطعی** است (ADR-005: MVP بدون AI خارجی). رابط provider
طوری ساخته شد که افزودن یک فروشندهٔ بیرونی، یک فایل باشد و همان gate جلوی آن
بماند — gate قبل از انتخاب فروشنده وجود دارد، نه بعد از آن.

---

## [Unreleased] — P2.5 Planning methods

روش برنامه‌ریزی از یک ردیف ذخیره‌شده به یک قاعدهٔ واقعی تبدیل شد: کاربر روش را
انتخاب می‌کند و شکل چیدن کارها عوض می‌شود.

### افزوده

- **`planning/methods.ts`** — تابع خالص `activeMethod` (تقدم) و `shapePlan`
  (جای‌گذاری بر اساس روش). شش روش: بلوک زمانی، انعطاف‌پذیر، MIT (سقف تعداد کار
  مهم)، پومودورو (جلسه‌های تمرکز + استراحت، بدون شکستن کار بین دو پنجره)،
  آیزنهاور (ترتیب ربع‌ها)، بر اساس انرژی (اولویت ساعت‌های اوج تکمیل).
- **`PATCH /calendar/planning-profiles/:id`** حالا `methods[]` و `rules[]` را
  می‌پذیرد و **جایگزین** می‌کند (یک تراکنش، `version` یکی بالا). پیش از این روش
  فقط لحظهٔ ساخت پروفایل نوشته می‌شد، یعنی انتخاب روش اصلاً راهی به پایگاه داده نداشت.
- **`POST /planning/recovery`** فیلد `method` (روش اعمال‌شده + پیکربندی) و
  `skipped[]` (کارهای کنارگذاشته با دلیل `not_mit` / `no_room`) برمی‌گرداند؛
  همان اطلاعات در `impact_analysis` تغییرمجموعه ذخیره می‌شود.
- **رابط کاربری:** انتخاب‌گر روش در تنظیمات (با پیکربندی MIT و پومودورو) و خط
  «روش اعمال‌شده» زیر پیش‌نمایش بازسازی در «امروز».

### اصلاح‌شده

- **ساخت پروفایل تازه، روش انتخاب‌شده را پاک نمی‌کرد؟ می‌کرد.** پروفایلی که دکمهٔ
  «ساخت ساعت کاری» می‌سازد هیچ روشی نداشت و انتخاب کاربر بی‌صدا از بین می‌رفت؛
  اکنون روش‌های پروفایل فعال به پروفایل تازه به ارث می‌رسد.
- **`type` در ساخت و `method_type` در پاسخ** — کلاینتی که پاسخ را دوباره می‌فرستاد
  ۴۰۰ می‌گرفت؛ هر دو نام پذیرفته می‌شود.
- **سقف نرخ در CI:** کل مجموعهٔ Playwright همهٔ سفرها را از یک IP در کمتر از دو
  دقیقه اجرا می‌کند و از سقف مستند `/planning/*` (۳۰ در دقیقه) می‌گذرد؛ کارت
  اختلال بی‌صدا ناپدید می‌شد و تست شکست می‌خورد. متغیر `THROTTLE_SCALE` (پیش‌فرض
  ۱) فقط در job وب‌ای‌ای‌ای‌ی CI روی ۴ تنظیم می‌شود؛ تولید دست‌نخورده است.

### تصمیم مهم

روش خنثی (`TIME_BLOCKING`) در تقدم اول است: هر کاربر تازه سه روش فعال دارد و
انتخاب روش یعنی جایگزینی فهرست. بنابراین تا وقتی کاربر روشی انتخاب نکرده، رفتار
قبلی عوض نمی‌شود؛ اگر MIT اول بود، برنامهٔ همهٔ کاربران بی‌صدا به «۳ کار» تبدیل
می‌شد.

### وضعیت تأییدشده

| بررسی | نتیجه |
|---|---|
| unit | ۲۹۸ |
| e2e | ۳۷ |
| smoke (۸۷ عملیات) | سبز |
| probe لبه | ۵۴ |
| probe رتبه‌بندی | ۴۴ |
| probe بازسازی | ۴۹ |
| هم‌زمانی | سبز |
| i18n (۶۷۱ کلید × ۳) / openapi | سبز |
| Playwright | ۳۸ |

---

## [Unreleased] — P2.4 Planning engine depth

سه قابلیتی که در کد وجود داشتند و هیچ اثری نداشتند، حالا واقعاً کار می‌کنند.

### افزوده

- **`GET /planning/estimates`** — مدل تخمین زمان از کارهای تکمیل‌شدهٔ ۱۸۰ روز
  گذشته: میانهٔ نسبت `actual/estimated`، حداقل ۵ نمونه، محدود به `[0.5, 2]`،
  با `clamped` و `state` صریح. بازسازی برنامه با تخمین اصلاح‌شده جا می‌دهد.
- **`GET /planning/patterns`** — توزیع تکمیل‌ها در هشت سطل سه‌ساعته و هفت روز
  هفته در منطقهٔ زمانی کاربر، به‌همراه میانهٔ تأخیر بین ساخت و شروع کار.
  فقط می‌شمارد؛ تفسیر یا توصیه نمی‌کند.

### اصلاح‌شده

- **`REST_INCLUDED` اجرا می‌شود:** پس از هر بلوک ≥۹۰ دقیقه، استراحت از پنجرهٔ
  آزاد کسر می‌شود؛ پیش از این برنامه استراحتی را وعده می‌داد که هرگز رزرو نمی‌شد.
- **`FREE_TIME_PROTECTED` اجرا می‌شود:** بازه‌های محافظت‌شده از پنجره‌های آزاد
  حذف می‌شوند.
- بدون این قاعده‌ها، خروجی `free_windows` دقیقاً مثل قبل است — رفتار قبلی برای
  دادهٔ بدون قاعده تغییر نکرده.
- **مرزهای زمانی دقیق شدند:** `wallClockToUtc` باقی‌ماندهٔ ثانیه/میلی‌ثانیهٔ لحظهٔ
  جاری را به هر مرز مشتق‌شده اضافه می‌کرد، پس پنجرهٔ کاری، بازهٔ محافظت‌شده و
  استراحت تا ۵۹٫۹ ثانیه دیرتر شروع می‌شدند.
- **خط «پیشرفت» کارت «الگوی تو»** پیشرفتِ سنجهٔ یادنگرفته را نشان می‌دهد، نه
  بزرگ‌ترین شمارش نمونه.

### وضعیت تأییدشده

| بررسی | نتیجه |
|---|---|
| unit | ۲۸۲ |
| e2e | ۳۷ |
| smoke (۸۷ عملیات) | سبز |
| probe لبه | ۵۴ |
| probe رتبه‌بندی | ۴۴ |
| probe بازسازی | ۴۴ |
| هم‌زمانی | سبز |
| i18n / openapi | سبز |

---

## [Unreleased] — P2 Adaptive Planning

سه گام P2.1 (رتبه‌بندی تطبیقی)، P2.2 (رابط رتبه‌بندی) و P2.3 (تشخیص اختلال و
بازسازی برنامه) به‌همراه یک دور بازبینی که هفت نقص واقعی را بیرون کشید.

### افزوده

- **موتور رتبه‌بندی تطبیقی (P2.1):** تابع خالص `score.ts` با وزن‌های فعال از
  `ranking_weights`، حالت‌های تلاش (شروع/توقف/پایان)، اسنپ‌شات قابل بازپخش
  (`replayScore`/`replayRanks`)، بازخورد idempotent، و جداسازی `BLOCKED/STUCK`
  از کار آماده.
- **رابط رتبه‌بندی (P2.2):** کارت چک‌این ظرفیت/انرژی، کارت «اقدام بعدی» با
  دلیل‌ها و برچسب اطمینان، فهرست مسدودها، و «رد کردن پیشنهاد با دلیل».
- **تشخیص اختلال (P2.3):** `OVERDUE_TASKS`، `MISSED_BLOCK`، `CAPACITY_DROP`،
  `UNPLANNED_TIME` — تشخیص هرگز چیزی را تغییر نمی‌دهد.
- **بازسازی برنامه (P2.3):** جای‌گذاری حریصانه در پنجره‌های آزاد واقعی، همیشه به
  شکل Change Set با `PENDING_USER`، با پیش‌نمایش پنجره‌ها پیش از تأیید.
- **کارت «برنامه‌ات به هم خورده؟»** روی «امروز» با تأیید/رد و متن ترجمه‌شده.
- **ساخت ساعت کاری از Settings** — قاعدهٔ `WORKING_HOURS` با یک کلیک ساخته و
  فعال می‌شود؛ پیش از این ظرفیت روز برای کاربر تازه هرگز معلوم نمی‌شد.

### اصلاح‌شده (دور بازبینی)

- کلیدهای `disruption.*` در هیچ زبانی تعریف نشده بودند و کارت به جملهٔ عمومی
  fallback می‌کرد؛ `scripts/check-i18n-keys.mjs` + گام CI + assert در Playwright
  این کلاس نقص را می‌بندد.
- `reject` بدون شرط وضعیت بود و می‌توانست Change Set اعمال‌شده را به REJECTED
  برگرداند؛ حالا claim شرطی + ۴۰۹.
- `is_active` در ساخت پروفایل برنامه‌ریزی توسط zod حذف می‌شد (خدمت هرگز آن را
  نمی‌دید)؛ حالا در همان درخواست اعمال می‌شود.
- `npm run typecheck` روی `planning.service.spec.ts` خطا می‌داد (امضای قدیمی
  سازنده) در حالی که تست‌های واحد سبز بودند.
- spec تست P2.3 روی حساب مشترک demo می‌نوشت و fixture بقیهٔ تست‌ها را تغییر
  می‌داد؛ حالا حساب مستقل می‌سازد.
- شدت `high` در کارت اختلال با رنگ کهربایی نمایش داده می‌شد.

---

## [0.2.0] — 2026-12-09 — Engineering Hardening & Release Readiness

پیش از توسعهٔ فاز بعدی محصول، شش ایراد شناسایی‌شده در ممیزی مستقل اصلاح شد.
هیچ‌کدام «قابلیت جدید» نیست؛ همه دربارهٔ درستی، امنیت و یکپارچگی داده‌اند.

### P0 — حیاتی

- **منطق Autonomy و تداخل تقویم:** تصمیم نهایی دیگر فقط بر اساس سیاست کاربر
  گرفته نمی‌شود. `effectiveAutonomy()` تداخل زمانی، سطح Impact و آستانهٔ
  Confidence را مستقل ارزیابی می‌کند؛ هر تغییر دارای تداخل یا با اطمینان کمتر
  از ۰٫۷ حداکثر `USER_APPROVAL` می‌گیرد و هرگز `AUTO_APPROVED` نمی‌شود.
  `apply-auto` روی چنین مجموعه‌ای ۴۲۲ برمی‌گرداند.
- **چرخش اتمیک Refresh Token:** مصرف توکن با `GETDEL` (اتمیک در Redis) انجام
  می‌شود؛ از ۸ درخواست هم‌زمان دقیقاً یکی موفق می‌شود. استفادهٔ مجدد از توکن
  چرخیده، **همهٔ نشست‌های آن کاربر** را باطل می‌کند.
- **هم‌زمانی تأیید و Undo:** تغییر وضعیت Change Set با `updateMany` شرطی داخل
  تراکنش «claim» می‌شود؛ شش درخواست هم‌زمان فقط یک اعمال تولید می‌کند. Undo هم
  با یک UPDATE شرطی روی JSONB اتمیک شده و پیش از بازگردانی بررسی می‌کند که
  رویداد پس از اعمال توسط کاربر تغییر نکرده باشد (`CONFLICT_TIME`).

### P1 — بالا

- **Brain Dump تراکنشی:** یادداشت تخلیه، وظایف، روابط و لینک‌ها در یک تراکنش
  ساخته می‌شوند؛ خطای وسط کار هیچ نیمه‌کاره‌ای باقی نمی‌گذارد.
- **جداسازی و نسخه‌بندی کلید رمزنگاری:** کلید مستقل `NOTES_ENCRYPTION_KEY`
  (۳۲ بایت hex) در Production **اجباری** است و دیگر از `JWT_SECRET` مشتق
  نمی‌شود. قالب رمزنگاری نسخه‌دار شد: `enc:v2:<key-id>:<iv>:<tag>:<ct>`؛
  `NOTES_ENCRYPTION_KEY_PREVIOUS` چرخش کلید را بدون از دست دادن داده ممکن
  می‌کند و متن‌های `enc:v1` قدیمی همچنان خوانده می‌شوند.
- **آزمون‌های امنیت و مالکیت:** ۱۴ آزمون واحد جدید (autonomy + رمزنگاری) و
  گسترش پروب‌های HTTP برای مالکیت روی همهٔ منابع.
- **آزمون‌های واقعی هم‌زمانی:** `scripts/concurrency-check.mjs` — چرخش توکن،
  تأیید، Undo و Brain Dump را با درخواست‌های موازی واقعی می‌سنجد.

### مدیریت مخزن

- README اصلی با وضعیت اجرایی همگام شد.
- نسخه‌گذاری و Release Notes از این نسخه آغاز می‌شود.
- Definition of Done و Release Gate در `12_IMPLEMENTATION/README.md` ثبت شد.

### وضعیت تأییدشده

| بررسی | نتیجه |
|---|---|
| unit | ۱۳۲ |
| e2e | ۳۷ |
| smoke (۸۷ عملیات) | سبز |
| probe لبه | ۵۴ |
| هم‌زمانی | ۴/۴ |
| Playwright | ۱۸/۱۸ |

---

## [0.1.0] — 2026-12-09 — MVP

پیاده‌سازی اولیه: ۸۷ عملیات OpenAPI در ۱۱ سرویس، رابط React سه‌زبانه با پالت
فصلی و دارک‌مود خودکار، نماهای تقویم روز/هفته/ماه/فصل/سال، عضویت خودکار
وظیفه و یادداشت در بلوک‌های تقویم، و استقرار روی کانتینر Incus.
