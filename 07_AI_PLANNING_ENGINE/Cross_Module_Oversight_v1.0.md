# یادآور | YADAVAR

## Cross-Module Oversight & Access Specification

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده (آمادهٔ پیاده‌سازی — فاز P3)
**تاریخ تدوین:** ۲۰۲۶-۱۲-۱۰
**معماری مرجع:** System Architecture v1.0، Security Architecture v1.0، Planning Engine Module v1.0

---

## فهرست

۱. مأموریت سند و دامنه
۲. اصل نظارت میان‌ماژولی
۳. ماتریس دسترسی (Access Matrix)
۴. Privacy Service به‌عنوان نگهبان
۵. Autonomy Gateway به‌عنوان کنترل‌کنندهٔ نوشتار
۶. جریان‌های نظارتی (Oversight Flows)
۷. Read Access — دسترسی فقط‌خواندن
۸. Write Access — دسترسی نوشتاری
۹. Explicit Deny — دسترسی‌های ممنوع
۱۰. Audit & Traceability
۱۱. Event Bus داخلی
۱۲. ماتریس نظارت کامل
۱۳. فازبندی
۱۴. معیارهای موفقیت
۱۵. ریسک‌ها
۱۶. ارجاعات

---

## ۱. مأموریت سند و دامنه

### ۱.۱ — مأموریت

این سند تعریف می‌کند که لایهٔ هوش مصنوعی یادآور (شامل **Discovery Service**،
**Planning Engine**، **AI Enhancement Layer**) چگونه به سایر ماژول‌های
محصول دسترسی دارد، چگونه نظارت می‌کند، و چه محدودیت‌هایی برای حفاظت از
حریم خصوصی و autonomy کاربر اعمال می‌شود.

### ۱.۲ — دامنه

| در دامنه | خارج از دامنه |
|---|---|
| ماتریس دسترسی AI به ماژول‌ها | احراز هویت کاربر نهایی |
| Privacy Service به‌عنوان gatekeeper | رمزنگاری داده‌ها |
| Autonomy Gateway برای write access | Rate limiting (در External Integration) |
| Event Bus داخلی برای هماهنگی | API Gateway routing |
| Audit trail برای هر دسترسی | — |

### ۱.۳ — چرا این سند مهم است

> **هوش مصنوعی بدون نظارت ساختاریافته، به جای کاهش بار شناختی، آن را
> افزایش می‌دهد.** این سند تضمین می‌کند که AI یادآور هرگز خارج از مرزهای
> تعریف‌شده عمل نمی‌کند.

---

## ۲. اصل نظارت میان‌ماژولی

### ۲.۱ — سه لایهٔ نظارت

```
┌─────────────────────────────────────────────────────────────┐
│  لایه ۱ — Privacy Service (نگهبان حریم خصوصی)                 │
│  بررسی مجوز پردازش پیش از هر دسترسی AI به دادهٔ کاربر          │
└─────────────────────────┬───────────────────────────────────┘
                          │ Allow / Deny / Limit
                          ▼
┌─────────────────────────────────────────────────────────────┐
│  لایه ۲ — Autonomy Gateway (کنترل‌کنندهٔ نوشتار)                │
│  تعیین سطح اختیار پیش از هر تغییر AI در دادهٔ کاربر           │
└─────────────────────────┬───────────────────────────────────┘
                          │ AUTO / USER_APPROVAL / DENY
                          ▼
┌─────────────────────────────────────────────────────────────┐
│  لایه ۳ — Audit Trail (ردیابی کامل)                           │
│  ثبت هر دسترسی، هر تصمیم، هر تغییر — قابل بازبینی توسط کاربر  │
└─────────────────────────────────────────────────────────────┘
```

### ۲.۲ — قاعده طلایی

> **هر دسترسی AI به دادهٔ کاربر باید سه مرحله را طی کند:**
> ۱. Privacy Service مجوز می‌دهد (یا رد می‌کند)
> ۲. Autonomy Gateway سطح اختیار را تعیین می‌کند
> ۳. Audit Trail آن را ثبت می‌کند
>
> **هیچ دسترسی‌ای بدون عبور از این سه مرحله ممکن نیست.**

---

## ۳. ماتریس دسترسی (Access Matrix)

### ۳.۱ — نمادگذاری

| نماد | معنا |
|---|---|
| ✅ READ | دسترسی فقط-خواندن |
| ✏️ WRITE | دسترسی نوشتاری (با شرط) |
| ⚠️ CONDITIONAL | مشروط به تأیید کاربر یا Privacy Service |
| ❌ DENY | دسترسی ممنوع |
| 🔒 ENCRYPTED | دادهٔ رمزنگاری‌شده، فقط با کلید مناسب |

### ۳.۲ — ماتریس کامل

| ماژول هدف | داده | Discovery Service | Planning Engine | AI Enhancement | External Inbound |
|---|---|---|---|---|---|
| **Users** | `timezone`، `locale` | ✅ READ | ✅ READ | ✅ READ | ❌ DENY |
| **Users** | `preferences` | ✅ READ | ✅ READ | ✅ READ | ❌ DENY |
| **Users** | `email`، `password` | ❌ DENY | ❌ DENY | ❌ DENY | ❌ DENY |
| **Calendar** | تقویم هفتهٔ آینده | ✅ READ | ✅ READ | ✅ READ | ❌ DENY |
| **Calendar** | Calendar Entry | ❌ DENY | ⚠️ via Change Set | ❌ DENY | ❌ DENY |
| **Calendar** | Planning Profile | ✅ READ | ✅ READ + ✏️ WRITE | ✅ READ | ❌ DENY |
| **Tasks** | لیست وظایف | ✅ READ (metadata) | ✅ READ (metadata) | ❌ DENY (content) | ❌ DENY |
| **Tasks** | عنوان/توضیحات وظیفه | ❌ DENY | ❌ DENY | ⚠️ with Privacy | ❌ DENY |
| **Tasks** | `status`، `priority` | ✅ READ | ✅ READ + ✏️ via Change Set | ✅ READ | ❌ DENY |
| **Tasks** | ساخت Preparation Task | ✏️ WRITE (on accept) | ❌ DENY | ❌ DENY | ❌ DENY |
| **Notes** | لیست یادداشت‌ها | ✅ READ (count) | ✅ READ (count) | ⚠️ with Privacy | ❌ DENY |
| **Notes** | محتوای یادداشت PUBLIC | ❌ DENY | ❌ DENY | ⚠️ with Privacy | ❌ DENY |
| **Notes** | محتوای یادداشت STANDARD | ❌ DENY | ❌ DENY | ⚠️ with Privacy | ❌ DENY |
| **Notes** | محتوای یادداشت PRIVATE | ❌ DENY | ❌ DENY | ❌ DENY | ❌ DENY |
| **Notes** | ساخت Follow-up Note | ✏️ WRITE (on accept) | ❌ DENY | ❌ DENY | ❌ DENY |
| **Events** | لیست رویدادها | ✅ READ | ✅ READ | ✅ READ | ❌ DENY |
| **Events** | ساخت Event | ✏️ WRITE (on accept) | ❌ DENY | ❌ DENY | ❌ DENY |
| **Events** | SuggestedEvent | ✅ READ + ✏️ WRITE | ❌ DENY | ✅ READ | ✏️ WRITE (ingest) |
| **Labels** | لیبل‌های کاربر | ✅ READ | ✅ READ | ✅ READ | ❌ DENY |
| **Labels** | ساخت لیبل | ❌ DENY | ❌ DENY | ❌ DENY | ❌ DENY |
| **Relations** | روابط موجودیت‌ها | ✅ READ | ✅ READ | ✅ READ | ❌ DENY |
| **Relations** | ساخت رابطه | ✏️ WRITE (on accept) | ⚠️ via Change Set | ❌ DENY | ❌ DENY |
| **Planning** | `patterns` | ✅ READ | ✅ READ + ✏️ WRITE | ✅ READ | ❌ DENY |
| **Planning** | `estimates` | ✅ READ | ✅ READ + ✏️ WRITE | ✅ READ | ❌ DENY |
| **Planning** | `disruptions` | ❌ DENY | ✅ READ + ✏️ WRITE | ❌ DENY | ❌ DENY |
| **Planning** | `change-sets` | ❌ DENY | ✅ READ + ✏️ WRITE | ❌ DENY | ❌ DENY |
| **Ranking** | `check-in` | ❌ DENY | ✅ READ | ✅ READ | ❌ DENY |
| **Ranking** | `next-actions` | ✅ READ (top-1) | ✅ READ | ✅ READ | ❌ DENY |
| **Ranking** | `weights` | ❌ DENY | ⚠️ admin only | ❌ DENY | ❌ DENY |
| **Geo** | موقعیت تقریبی | ✅ READ (ephemeral) | ✅ READ (ephemeral) | ❌ DENY | ❌ DENY |
| **Weather** | آب‌وهوای فعلی | ✅ READ | ✅ READ | ❌ DENY | ❌ DENY |
| **Notifications** | یادآوری‌ها | ❌ DENY | ✏️ WRITE (via Planning) | ❌ DENY | ❌ DENY |
| **Auth** | توکن‌ها، رمزها | ❌ DENY | ❌ DENY | ❌ DENY | ❌ DENY |

---

## ۴. Privacy Service به‌عنوان نگهبان

### ۴.۱ — نقش

Privacy Service قبل از هر دسترسی AI به دادهٔ کاربر، مجوز پردازش را بررسی
می‌کند. این یک **gate اجباری** است — هیچ AI‌ای نمی‌تواند آن را دور بزند.

### ۴.۲ — سه سطح حریم خصوصی (از Notes Module v1.0)

| سطح | معنا | دسترسی AI |
|---|---|---|
| **PUBLIC** | یادداشت عمومی | ✅ پردازش کامل (طبقه‌بندی، تحلیل معنایی، خلاصه‌سازی) |
| **STANDARD** | یادداشت عادی | ⚠️ پردازش محدود (طبقه‌بندی بله، تحلیل معنایی نه) |
| **PRIVATE** | یادداشت خصوصی | ❌ هیچ پردازشی — حتی جست‌وجوی متنی فقط در عنوان |

### ۴.۳ — جریان Privacy Check

```
AI Service درخواست دسترسی به Entity X
   ↓
Privacy Service → checkPrivacyLevel(entityX)
   ↓
   ├── PUBLIC → Allow full processing
   ├── STANDARD → Allow limited processing (no semantic search)
   └── PRIVATE → Deny AI processing
   ↓
نتیجه در audit_log ثبت می‌شود
   ↓
AI Service بر اساس مجوز عمل می‌کند
```

### ۴.۴ — قاعده غیرقابل‌مذاکره

> **یادداشت PRIVATE هرگز به هیچ سرویس AI خارجی ارسال نمی‌شود. حتی در
> خلاصه‌سازی. حتی در جست‌وجو. حتی در تست.**

این قاعده در سطح دیتابیس (تریگر privacy_gate) و در سطح اپلیکیشن
(Privacy Service) اعمال می‌شود — دو لایهٔ دفاعی.

---

## ۵. Autonomy Gateway به‌عنوان کنترل‌کنندهٔ نوشتار

### ۵.۱ — نقش

Autonomy Gateway قبل از هر تغییر AI در دادهٔ کاربر، سطح اختیار را تعیین
می‌کند. این gate نوشتار را کنترل می‌کند، همان‌طور که Privacy Service خواندن را.

### ۵.۲ — چهار سطح اختیار (از Planning Engine Module v1.0)

| سطح | معنا | شرط |
|---|---|---|
| `AUTO_APPROVED` | تغییر خودکار | بدون تداخل + Impact ≤ MEDIUM + Confidence ≥ 0.7 |
| `USER_APPROVAL` | نیازمند تأیید کاربر | تداخل زمانی یا Impact = HIGH یا Confidence < 0.7 |
| `CHANGE_SET_PENDING` | Change Set با PENDING_USER | همیشه برای بازسازی روز یا تغییرات بزرگ |
| `AUTONOMY_VIOLATION` | ممنوع (422) | تغییر FIXED_COMMITMENT بدون تأیید |

### ۵.۳ — جریان Autonomy Check

```
AI Service درخواست تغییر Y
   ↓
Autonomy Gateway → evaluate(changeType, target, context)
   ↓
   ├── AUTO_APPROVED → تغییر اعمال می‌شود (با Undo log)
   ├── USER_APPROVAL → Change Set ساخته می‌شود (PENDING_USER)
   ├── CHANGE_SET_PENDING → Change Set ساخته می‌شود
   └── AUTONOMY_VIOLATION → 422 برگردانده می‌شود
   ↓
نتیجه در audit_log و schedule_history ثبت می‌شود
```

### ۵.۴ — قاعده غیرقابل‌مذاکره

> **هیچ تغییر AI با تداخل زمانی، Impact=HIGH، یا Confidence < 0.7 هرگز
> خودکار اعمال نمی‌شود.** `apply-auto` روی چنین Change Set‌ای 422 برمی‌گرداند.

این قاعده در `effectiveAutonomy()` پیاده‌سازی شده و با ۸ آزمون単 قفل شده است.

---

## ۶. جریان‌های نظارتی (Oversight Flows)

### ۶.۱ — جریان ۱: Discovery → Calendar (کشف رویداد)

```
Discovery Service کاندید رویداد پیدا می‌کند
   ↓
Privacy Service → checkUserPreferences(user)
   آیا کاربر کشف رویداد را فعال کرده؟ ✅/❌
   ↓
Ranker → محاسبه match_score با دسترسی READ به:
   - Users (timezone, preferences)
   - Labels (لیبل‌های کاربر)
   - Planning (patterns, estimates)
   - Geo (موقعیت)
   ↓
ذخیره به‌عنوان SuggestedEvent (user_decision = PENDING)
   ↓
[کاربر پیشنهاد را می‌بیند و accept می‌کند]
   ↓
Autonomy Gateway → evaluate("CREATE_EVENT", ...)
   Impact = LOW (یک رویداد جدید)، Confidence = 1.0 (تأیید کاربر)
   → AUTO_APPROVED
   ↓
WRITE به Events (ساخت Event)
WRITE به Calendar (ساخت Calendar Entry)
WRITE به Tasks (Preparation Tasks — اختیاری)
WRITE به Notes (Follow-up Note — اختیاری)
WRITE به Relations (روابط)
   ↓
Audit Trail → ثبت همه تغییرات
```

### ۶.۲ — جریان ۲: Planning → Calendar (بازسازی برنامه)

```
Planning Engine اختلال تشخیص می‌دهد
   ↓
Privacy Service → checkUserPreferences(user)
   آیا موتور برنامه‌ریزی فعال است؟ ✅/❌
   ↓
Planning Engine → planRecovery()
   READ به Calendar (پنجره‌های آزاد)
   READ به Tasks (وظایف رتبه‌بندی‌شده)
   READ به Planning (estimates — تخمین اصلاح‌شده)
   ↓
Autonomy Gateway → evaluate("REBUILD_DAY", ...)
   Impact = HIGH (بازسازی کل روز)
   → CHANGE_SET_PENDING (همیشه)
   ↓
WRITE به Planning (ساخت Change Set با PENDING_USER)
   ↓
[کاربر Change Set را می‌بیند و approve می‌کند]
   ↓
Autonomy Gateway → evaluate("APPLY_CHANGE_SET", ...)
   کاربر تأیید کرده → مجاز
   ↓
WRITE به Calendar (اعمال تغییرات — Transactional)
WRITE به Tasks (به‌روزرسانی scheduled_slot_id)
   ↓
Audit Trail + Schedule History → ثبت کامل
```

### ۶.۳ — جریان ۳: AI Enhancement → Notes (تحلیل یادداشت)

```
AI Enhancement Layer درخواست تحلیل یادداشت X
   ↓
Privacy Service → checkPrivacyLevel(noteX)
   ├── PUBLIC → ✅ پردازش کامل مجاز
   ├── STANDARD → ⚠️ پردازش محدود مجاز
   └── PRIVATE → ❌ رد
   ↓
[اگر مجاز]
   READ به Notes (محتوای یادداشت — فقط PUBLIC/STANDARD)
   ↓
AI Processing (خارج از یادآور یا داخلی)
   ↓
WRITE به Notes (note_ai_analysis — فقط برای PUBLIC/STANDARD)
   ↓
Audit Trail → ثبت: "AI processed note X with privacy level Y"
```

### ۶.۴ — جریان ۴: External Inbound → SuggestedEvent (ورودی بیرونی)

```
منبع بیرونی POST /events/suggested/ingest
   ↓
API Gateway → Service Token validation
   ↓
Rate Limiter → check(source_id, ip)
   ↓
Schema Validation → validate payload
   ↓
Privacy Service → checkSourceAuthorization(source_id, user_id)
   آیا کاربر این منبع را تأیید کرده؟ ✅/❌
   ↓
[اگر مجاز]
   WRITE به Events (suggested_events — فقط PENDING)
   ❌ NO WRITE به Calendar (هرگز!)
   ❌ NO WRITE به Tasks
   ❌ NO WRITE به Notes
   ❌ NO READ به دادهٔ کاربر
   ↓
Audit Trail → ثبت: "Source X ingested event Y"
   ↓
Ranker (async) → محاسبه match_score
```

---

## ۷. Read Access — دسترسی فقط‌خواندن

### ۷.۱ — اصول

1. **حداقل دسترسی** — AI فقط داده‌ای را می‌خواند که واقعاً نیاز دارد.
2. **Metadata ترجیح داده می‌شود** — شمارش، نوع، وضعیت به محتوا ترجیح داده می‌شود.
3. **موقعیت موقت** — موقعیت کاربر در حافظه است، هرگز ذخیره نمی‌شود.
4. **Privacy gate** — هر read از محتوای یادداشت باید از Privacy Service عبور کند.

### ۷.۲ — نمونه: Discovery Service چه می‌خواند؟

```
برای رتبه‌بندی یک SuggestedEvent:

READ  Users.timezone         → تبدیل زمان رویداد به منطقهٔ کاربر
READ  Users.preferences      → آیا کشف رویداد فعال است؟
READ  Labels (user's labels) → آیا لیبل «سینما» دارد؟ (label_match)
READ  Planning.patterns      → چه ساعتی پرکار است؟ (time_fit_score)
READ  Planning.estimates     → تخمین مدت رفت‌وآمد (اختیاری)
READ  Geo (ephemeral)        → فاصله تا رویداد (distance_score)
READ  Calendar (next 7 days) → آیا تداخل وجود دارد؟ (conflict warning)

❌ NO READ  Notes.content     → هرگز محتوای یادداشت
❌ NO READ  Tasks.title       → هرگز عنوان وظیفه
❌ NO READ  Events.attendees  → هرگز شرکت‌کنندگان رویداد
```

---

## ۸. Write Access — دسترسی نوشتاری

### ۸.۱ — اصول

1. **همیشه مشروط** — هیچ write بدون شرط (تأیید کاربر یا Autonomy Gateway) مجاز نیست.
2. **Transactional** — همهٔ writeها در یک تراکنش، یا همه یا هیچ.
3. **Undo log** — هر write قابل بازگشت است.
4. **Audit** — هر write در audit_log و schedule_history ثبت می‌شود.

### ۸.۲ — ماتریس Write Access

| چه کسی | کجا می‌نویسد | شرط |
|---|---|---|
| **Discovery Service** | `suggested_events` | همیشه (PENDING) |
| **Discovery Service** | `events` | فقط `POST /accept` توسط کاربر |
| **Discovery Service** | `calendar_entries` | فقط پس از ساخت Event |
| **Discovery Service** | `tasks` | فقط `create_preparation_tasks: true` |
| **Discovery Service** | `notes` | فقط `create_followup_note: true` |
| **Planning Engine** | `planning_change_sets` | همیشه (PENDING_USER) |
| **Planning Engine** | `calendar_entries` | فقط `approve` توسط کاربر یا AUTO |
| **Planning Engine** | `tasks` | فقط via Change Set |
| **AI Enhancement** | `notes_ai_analysis` | فقط privacy_level ≠ PRIVATE |
| **External Inbound** | `suggested_events` | فقط با Service Token + allow-list |
| **External Inbound** | هیچ جای دیگر | ❌ هرگز |

---

## ۹. Explicit Deny — دسترسی‌های ممنوع

### ۹.۱ — فهرست ممنوعیت‌ها

| منبع | هدف | دلیل |
|---|---|---|
| هر AI | `notes` WHERE `privacy_level = PRIVATE` | Privacy-by-Design (ADR-006) |
| هر AI | `users.password_hash` | Security |
| هر AI | `users.email` | Privacy |
| هر AI | `auth_sessions` | Security |
| هر AI | `service_tokens` | Security |
| External Inbound | هر جدول به‌جز `suggested_events` | Isolation |
| External Inbound | `calendar_entries` | Calendar Integrity |
| Discovery Service | `notes.content` | Privacy |
| Discovery Service | `tasks.title` / `tasks.description` | Privacy |
| AI Enhancement | `notes_ai_analysis` WHERE `privacy_level = PRIVATE` | Privacy-by-Design |

### ۹.۲ — مکانیسم اجرای ممنوعیت

#### لایه ۱: اپلیکیشن (Privacy Service + Autonomy Gateway)
- هر service قبل از دسترسی، Privacy Service را صدا می‌زند.
- هر service قبل از نوشتار، Autonomy Gateway را صدا می‌زند.

#### لایه ۲: دیتابیس (تریگر privacy_gate)
- تریگر PostgreSQL چک می‌کند که AI write به `notes_ai_analysis` فقط برای
  یادداشت‌های non-PRIVATE انجام شود.
- اگر نقض شود: `RAISE EXCEPTION` و rollback.

#### لایه ۳: Audit
- هر دسترسی ممنوع تلاش‌شده در `audit_log` با `status = DENIED` ثبت می‌شود.
- هشدار به کاربر (در صورت تلاش مکرر).

---

## ۱۰. Audit & Traceability

### ۱۰.۱ — جدول `ai_audit_log`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | UUID PK | |
| `timestamp` | TIMESTAMPTZ | |
| `actor_type` | ENUM | DISCOVERY / PLANNING / AI_ENHANCEMENT / EXTERNAL |
| `actor_id` | VARCHAR(100) | شناسه actor (مثلاً source_id) |
| `user_id` | UUID FK | کاربر متأثر |
| `action` | VARCHAR(50) | READ / WRITE / DENIED |
| `target_entity` | VARCHAR(50) | نام جدول یا موجودیت |
| `target_id` | UUID | شناسه موجودیت |
| `privacy_level` | ENUM | PUBLIC / STANDARD / PRIVATE / N/A |
| `autonomy_level` | ENUM | AUTO / USER_APPROVAL / PENDING / DENIED / N/A |
| `reason` | TEXT | دلیل دسترسی یا رد |
| `metadata` | JSONB | جزئیات اضافی |

### ۱۰.۲ — نمونه‌های Audit Log

```json
{
  "actor_type": "DISCOVERY",
  "action": "READ",
  "target_entity": "planning_patterns",
  "reason": "match_score calculation for suggested_event xyz",
  "privacy_level": "N/A",
  "autonomy_level": "N/A"
}
```

```json
{
  "actor_type": "AI_ENHANCEMENT",
  "action": "DENIED",
  "target_entity": "notes",
  "target_id": "uuid-of-private-note",
  "reason": "privacy_level=PRIVATE, AI processing denied",
  "privacy_level": "PRIVATE"
}
```

```json
{
  "actor_type": "PLANNING",
  "action": "WRITE",
  "target_entity": "calendar_entries",
  "target_id": "uuid-of-entry",
  "reason": "Change Set abc approved by user",
  "autonomy_level": "USER_APPROVAL"
}
```

### ۱۰.۳ — API Audit برای کاربر

```
GET /api/v1/users/me/ai-audit-log?from=2026-12-01&to=2026-12-10
```

کاربر می‌تواند ببیند AI در ۱۰ روز گذشته چه داده‌ای را خوانده، چه چیزی
نوشته، و چه چیزی را به دلیل حریم خصوصی رد کرده است.

---

## ۱۱. Event Bus داخلی

### ۱۱.۱ — نقش

Event Bus برای هماهنگی میان AI subsystems و ماژول‌های محصول استفاده
می‌شود. این یک **event-driven** مکانیزم است که ماژول‌ها را از وابستگی
مستقیم به هم独立 می‌کند.

### ۱۱.۲ — رویدادهای داخلی

| Event | تولیدکننده | مصرف‌کننده |
|---|---|---|
| `task.completed` | Task Service | Planning Engine (به‌روزرسانی patterns) |
| `task.started` | Task Service | Planning Engine (به‌روزرسانی execution_events) |
| `note.privacy_changed` | Notes Service | AI Enhancement (حذف analysis اگر PRIVATE شد) |
| `event.confirmed` | Events Service | Calendar Service (ارتقاء به Fixed Commitment) |
| `change_set.applied` | Planning Engine | Notification Service (اطلاع کاربر) |
| `disruption.detected` | Planning Engine | Notification Service (هشدار) |
| `suggested_event.ingested` | Discovery Service | Ranker (محاسبه match_score) |
| `suggested_event.accepted` | Discovery Service | Events Service (ساخت Event) |
| `profile.updated` | Users Service | Discovery Service (باز‌رتبه‌بندی) |
| `source.revoked` | Discovery Service | Discovery Service (حذف PENDING) |

### ۱۱.۳ — پیاده‌سازی

```typescript
// EventEmitter داخلی NestJS
@Injectable()
export class InternalEventBus {
  private emitter = new EventEmitter();

  emit(event: InternalEvent) {
    this.emitter.emit(event.type, event);
  }

  on(type: string, handler: (event: InternalEvent) => void) {
    this.emitter.on(type, handler);
  }
}

// نمونه: Planning Engine گوش می‌دهد
this.eventBus.on('task.completed', (event) => {
  this.planningService.updatePatterns(event.userId, event.taskId);
});
```

> **نکته:** Event Bus در همان پروسه است (نه Redis/RabbitMQ). برای فاز ۴
> انتقال به Redis Pub/Sub یا NATS برنامه‌ریزی شده.

---

## ۱۲. ماتریس نظارت کامل

این ماتریس خلاصهٔ کامل است: چه کسی، روی چه چیزی، چه نوع دسترسی دارد، و
چه gate‌ای باید عبور کند.

| Actor | Target | Access | Privacy Gate | Autonomy Gate | Audit |
|---|---|---|---|---|---|
| Discovery | Users (tz, prefs) | READ | ✅ | — | ✅ |
| Discovery | Calendar (7d) | READ | ✅ | — | ✅ |
| Discovery | Labels | READ | ✅ | — | ✅ |
| Discovery | Planning (patterns) | READ | ✅ | — | ✅ |
| Discovery | Geo (ephemeral) | READ | ✅ | — | ✅ |
| Discovery | SuggestedEvent | WRITE | ✅ | — | ✅ |
| Discovery | Event (on accept) | WRITE | ✅ | ✅ | ✅ |
| Discovery | Calendar Entry | WRITE | ✅ | ✅ | ✅ |
| Discovery | Task (Prep) | WRITE | ✅ | ✅ | ✅ |
| Discovery | Note (Follow-up) | WRITE | ✅ | ✅ | ✅ |
| Planning | Calendar | READ | ✅ | — | ✅ |
| Planning | Tasks (metadata) | READ | ✅ | — | ✅ |
| Planning | Change Set | WRITE | ✅ | ✅ | ✅ |
| Planning | Calendar Entry | WRITE | ✅ | ✅ | ✅ |
| Planning | Tasks (via CS) | WRITE | ✅ | ✅ | ✅ |
| Planning | Notifications | WRITE | ✅ | ✅ | ✅ |
| AI Enhancement | Notes (PUBLIC) | READ+WRITE | ✅ | — | ✅ |
| AI Enhancement | Notes (STANDARD) | READ+WRITE | ⚠️ limited | — | ✅ |
| AI Enhancement | Notes (PRIVATE) | DENY | ❌ | — | ✅ DENIED |
| External Inbound | SuggestedEvent | WRITE | ✅ | — | ✅ |
| External Inbound | Anything else | DENY | ❌ | ❌ | ✅ DENIED |

---

## ۱۳. فازبندی

### P3.1 — Foundation

| قابلیت | توضیح |
|---|---|
| Privacy Service | پیاده‌سازی کامل با سه سطح |
| Autonomy Gateway | در حال حاضر پیاده‌سازی شده (P0-1 از v0.2.0) |
| Audit Log | جدول `ai_audit_log` + API |
| Event Bus | EventEmitter داخلی NestJS |
| Access Matrix | اعمال در سطح service |

### P3.2 — Enforcement

| قابلیت | توضیح |
|---|---|
| DB Trigger `privacy_gate` | لایهٔ دوم دفاعی |
| Audit Dashboard UI | کاربر می‌بیند AI چه کرده |
| Rate Limit per Actor | سقف دسترسی per AI subsystem |
| Anomaly Detection | هشدار اگر AI دسترسی غیرعادی دارد |

### P3.3 — Transparency

| قابلیت | توضیح |
|---|---|
| `GET /users/me/ai-audit-log` | کاربر تاریخچه کامل |
| Explainability | هر پیشنهاد AI باید دلیل داشته باشد |
| User Controls | کاربر می‌تواند AI را per-module فعال/غیرفعال کند |
| Privacy Dashboard | نمای گرافیکی از سطح حریم خصوصی |

### P3.4 — Hardening

| قابلیت | توضیح |
|---|---|
| Redis Pub/Sub | Event Bus توزیع‌شده |
| Per-tenant isolation | برای multi-tenant فاز ۴ |
| External Audit | امکان ممیزی خارجی |
| Privacy by Design certification | بررسی تطابق با GDPR/کانون |

---

## ۱۴. معیارهای موفقیت

| شاخص | هدف |
|---|---|
| **Privacy Gate Coverage** | ۱۰۰٪ دسترسی AI از Privacy Service عبور می‌کند |
| **Autonomy Gate Coverage** | ۱۰۰٪ writeهای AI از Autonomy Gateway عبور می‌کند |
| **Audit Coverage** | ۱۰۰٪ دسترسی AI در audit_log ثبت می‌شود |
| **PRIVATE Note Protection** | ۰ نشت یادداشت PRIVATE به AI |
| **User Audit API Latency** | < ۲۰۰ms (p95) |
| **Anomaly Detection Rate** | > ۹۵٪ دسترسی غیرعادی شناسایی می‌شود |

---

## ۱۵. ریسک‌ها

| ریسک | راهکار |
|---|---|
| **دور زدن Privacy Service** | DB trigger به‌عنوان لایهٔ دوم + audit |
| **AI hallucination در write** | همهٔ writeها باید schema-valid باشند + Undo |
| **Audit log پربار** | Sampling برای READ، کامل برای WRITE/DENIED |
| **Event Bus single point** | Fallback به direct call + retry |
| **کاربر ناآگاه از دسترسی AI** | Privacy Dashboard + notification |

---

## ۱۶. ارجاعات

### اسناد مرجع

- **System Architecture v1.0** — ADR-005/006، لایه‌های Cross-cutting
- **Security Architecture v1.0** — Privacy Service، Audit
- **Planning Engine Module v1.0** — Autonomy Gateway، Change Set
- **Notes Module v1.0** — Privacy Levels
- **Events Module v1.0** — SuggestedEvent، Origin Model
- **Discovery Service Specification v1.0** — Inbound ingestion
- **External Integration Architecture v1.0** — Service Token، Webhook

---

*این سند به‌عنوان مرجع رسمی نظارت و دسترسی میان‌ماژولی یادآور شناخته می‌شود.*
