# یادآور | YADAVAR

## P3 Integration Alignment Specification

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده (آمادهٔ پیاده‌سازی — فاز P3)
**تاریخ تدوین:** ۲۰۲۶-۱۲-۱۰
**مرجع:** همهٔ اسناد P2.1–P2.7، Discovery Service v1.0، External Integration v1.0، Cross-Module Oversight v1.0

---

## فهرست

۱. مأموریت سند
۲. ماتریس همگامی کامل
۳. همگامی با P2.1 — رتبه‌بندی تطبیقی
۴. همگامی با P2.3 — تشخیص اختلال
۵. همگامی با P2.4 — تخمین زمان و الگو
۶. همگامی با P2.5 — روش‌های برنامه‌ریزی
۷. همگامی با P2.6 — لایهٔ AI با Privacy Gate
۸. همگامی با P2.7 — آمادگی عملیاتی
۹. همگامی با ماژول‌های محصول
۱۰. ماتریس عدم تداخل
۱۱. جریان‌های دادهٔ یکپارچه
۱۲. مهاجرت و سازگاری عقبرونده
۱۳. تست‌های یکپارچگی
۱۴. ریسک‌های همگامی
۱۵. ارجاعات

---

## ۱. مأموریت سند

این سند تضمین می‌کند که فاز P3 (کشف رویداد، یکپارچگی خارجی، نظارت AI) با
**همهٔ بخش‌های موجود پروژه** همگام است — هیچ تداخلی با قابلیت‌های P2.1 تا P2.7
ندارد، هیچ ماژول موجود را خراب نمی‌کند، و از همان اصول و الگوها پیروی می‌کند.

### ۱.۱ — اهداف

- **عدم تداخل** — P3 با هیچ قابلیت موجود تداخل ایجاد نمی‌کند
- **استفادهٔ مجدد** — P3 از داده‌ها و سرویس‌های موجود استفاده می‌کند
- **سازگاری عقبرونده** — افزودن P3 داده‌های موجود را خراب نمی‌کند
- **هم‌راستایی اصول** — همان اصل Privacy-by-Design، Autonomy Gateway، Non-Punitive

### ۱.۲ — قاعدهٔ طلایی

> **P3 یک لایهٔ افزاینده است، نه جایگزین.** هر قابلیت P3 باید بدون فعال‌شدن
> هم کار کند — مثل ADR-005 (AI as Enhancement).

---

## ۲. ماتریس همگامی کامل

### ۲.۱ — همگامی با فازهای P2

| فاز | قابلیت | تعامل P3 | نوع |
|---|---|---|---|
| **P2.1** | رتبه‌بندی تطبیقی | Discovery از `next-actions` (top-1) برای energy_fit استفاده می‌کند | READ |
| **P2.1** | رتبه‌بندی تطبیقی | Discovery از `check-in` برای energy curve استفاده می‌کند | READ |
| **P2.3** | تشخیص اختلال | Discovery اختلال ایجاد نمی‌کند (SuggestedEvent تقویم نیست) | None |
| **P2.3** | بازسازی برنامه | هنگام بازسازی، SuggestedEventهای پENDING حذف نمی‌شوند | Preserve |
| **P2.4** | تخمین زمان | Discovery از `GET /planning/estimates` برای تخمین مدت رفت‌وآمد استفاده می‌کند | READ |
| **P2.4** | الگوی رفتاری | Discovery از `GET /planning/patterns` برای `time_fit_score` استفاده می‌کند | READ |
| **P2.5** | روش‌های برنامه‌ریزی | Discovery روش را تغییر نمی‌دهد — فقط پیشنهاد می‌دهد | None |
| **P2.5** | روش‌های برنامه‌ریزی | اگر کاربر MIT انتخاب کرده، فقط N کار مهم پیشنهاد می‌شود | READ |
| **P2.6** | AI layer | Discovery و AI Enhancement از همان Privacy Service استفاده می‌کنند | Share |
| **P2.6** | AI layer | هر دو در `ai_audit_log` ثبت می‌شوند | Share |
| **P2.7** | آمادگی عملیاتی | جداول P3 در backup گنجانده می‌شوند | Backup |
| **P2.7** | Rate Limiting | P3 از همان `RedisThrottlerStorage` استفاده می‌کند | Share |

### ۲.۲ — همگامی با ماژول‌های محصول

| ماژول | تعامل P3 | نوع |
|---|---|---|
| **Auth** | P3 از JWT کاربر و Service Token استفاده می‌کند | Share |
| **Users** | Discovery از `timezone`، `locale`، `preferences` می‌خواند | READ |
| **Calendar** | SuggestedEvent هرگز Calendar Entry نمی‌سازد تا `accept` | None → Write |
| **Tasks** | Discovery می‌تواند Preparation Task بسازد (پس از `accept`) | Write (conditional) |
| **Notes** | Discovery می‌تواند Follow-up Note بسازد (پس از `accept`) | Write (conditional) |
| **Events** | SuggestedEvent پس از `accept` به Event تبدیل می‌شود | Write (conditional) |
| **Labels** | Discovery از لیبل‌های کاربر برای `label_match` استفاده می‌کند | READ |
| **Relations** | Discovery پس از `accept` روابط می‌سازد | Write (conditional) |
| **Planning** | Discovery از `patterns` و `estimates` می‌خواند | READ |
| **Notifications** | Discovery می‌تواند یادآوری بسازد (پس از `accept`) | Write (conditional) |
| **Ranking** | Discovery از `check-in` و `next-actions` می‌خواند | READ |
| **Geo** | Discovery از موقعیت کاربر برای `distance_score` استفاده می‌کند | READ (ephemeral) |
| **Weather** | Discovery از آب‌وهوا برای فیلتر رویداد بیرونی استفاده می‌کند | READ |
| **Capture** | External Inbound از طریق `POST /capture` می‌تواند Quick Capture کند | Write (scoped) |

---

## ۳. همگامی با P2.1 — رتبه‌بندی تطبیقی

### ۳.۱ — نقاط تماس

| دادهٔ P2.1 | استفاده در P3 | نحوه |
|---|---|---|
| `GET /ranking/check-in` | `energy_fit_score` در Discovery | اگر کاربر انرژی HIGH دارد، رویدادهای پرانرژی boost |
| `GET /tasks/next-actions?limit=1` | تشخیص «آیا کاربر الان در حال کار است؟» | اگر next-action وجود دارد، Discovery کم‌تر نشان بده |
| `ranking_weights` | Discovery وزن‌ها را تغییر نمی‌دهد | Read-only |

### ۳.۲ — قاعدهٔ عدم تداخل

> **Discovery هرگز رتبه‌بندی وظایف را تغییر نمی‌دهد.**

- `ranking_weights` فقط توسط `RANKING_ADMIN_EMAILS` قابل تغییر است (P2.1)
- Discovery فقط `READ` می‌کند، نه `WRITE`
- اگر کاربر در حال انجام یک وظیفه با امتیاز بالا است، Discovery کم‌تر مزاحم می‌شود

### ۳.۳ — هم‌زیستی next-actions و SuggestedEvent

```
صفحهٔ امروز:
1. NextActionCard (از P2.1) — «الان این کار را بکن»
2. SuggestionCard (از P3) — «امشب این رویداد را ببین»
```

این دو رقابت نمی‌کنند — یکی برای **اکنون**، دیگری برای **بعد**.

---

## ۴. همگامی با P2.3 — تشخیص اختلال

### ۴.۱ — قاعدهٔ کلیدی

> **SuggestedEvent هرگز اختلال محسوب نمی‌شود.**

`detectDisruptions` چهار نوع اختلال تشخیص می‌دهد:
- `OVERDUE_TASKS`
- `MISSED_BLOCK`
- `CAPACITY_DROP`
- `UNPLANNED_TIME`

هیچ‌کدام به SuggestedEvent مربوط نیست — چون SuggestedEvent هنوز تعهد نیست.

### ۴.۲ — بازسازی برنامه و SuggestedEvent

وقتی `planRecovery` روز را بازسازی می‌کند:

| مورد | رفتار |
|---|---|
| SuggestedEventهای PENDING | دست‌نخورده باقی می‌مانند |
| SuggestedEventهای ACCEPTED (هنوز Tentative) | اگر تداخل دارند، هشدار داده می‌شود |
| SuggestedEventهای REJECTED | نادیده گرفته می‌شوند |

### ۴.۳ — جریان یکپارچه

```
۱. اختلال تشخیص داده می‌شود (P2.3)
   ↓
۲. کاربر «بازسازی برنامه» را کلیک می‌کند
   ↓
۳. planRecovery وظایف را در پنجره‌های آزاد جای‌گذاری می‌کند
   ↓
۴. اگر SuggestedEvent ACCEPTED با پنجرهٔ جدید تداخل دارد:
   - هشدار: «رویداد پیشنهادی قبلی با برنامهٔ جدید تداخل دارد»
   - کاربر می‌تواند رویداد را لغو کند یا برنامه را تنظیم مجدد
```

---

## ۵. همگامی با P2.4 — تخمین زمان و الگو

### ۵.۱ — استفاده از `GET /planning/patterns`

Discovery از الگوی رفتاری کاربر برای `time_fit_score` استفاده می‌کند:

```typescript
function timeFitScore(eventStart: Date, userPatterns: Patterns): number {
  const hour = getHourInUserTimezone(eventStart, userPatterns.timezone);
  const dayOfWeek = getDayOfWeek(eventStart, userPatterns.timezone);

  // اگر ساعت در ۳ سطل پرکار کاربر است، امتیاز بالا
  const bucketIndex = Math.floor(hour / 3);
  const completionRate = userPatterns.hour_buckets[bucketIndex];

  return completionRate; // 0-1
}
```

### ۵.۲ — استفاده از `GET /planning/estimates`

Discovery از تخمین زمان برای پیش‌بینی مدت رفت‌وآمد استفاده می‌کند:

- اگر کاربر قبلاً تخمین‌های واقعی ثبت کرده، Discovery با تخمین اصلاح‌شده کار می‌کند
- اگر `state: not_enough_history`، Discovery از تخمین خام استفاده می‌کند

### ۵.۳ — قاعدهٔ عدم ساخت عدد

> **اگر `patterns` یا `estimates` دادهٔ کافی ندارند، Discovery عدد ساخته نمی‌کند.**

همان قاعدهٔ P2.4: `state: not_enough_history` → ضریب ۱ (خنثی).

---

## ۶. همگامی با P2.5 — روش‌های برنامه‌ریزی

### ۶.۱ — احترام به روش فعال

Discovery روش برنامه‌ریزی کاربر را تغییر نمی‌دهد، اما آن را می‌خواند:

| روش | تأثیر بر Discovery |
|---|---|
| `TIME_BLOCKING` | بدون تأثیر خاص |
| `FLEXIBLE` | بدون تأثیر خاص |
| `MIT` | اگر کاربر MIT با `max_items=3` دارد، فقط ۳ رویداد در روز پیشنهاد می‌شود |
| `POMODORO` | رویدادهای کوتاه‌تر از یک session pomodoro (۲۵ دقیقه) اولویت دارند |
| `EISENHOWER` | رویدادهای فوری+مهم (بر اساس deadline) اولویت دارند |
| `ENERGY_BASED` | رویدادها در ساعت‌های اوج انرژی کاربر پیشنهاد می‌شوند |

### ۶.۲ — قاعدهٔ عدم تغییر روش

> **Discovery هرگز روش فعال را تغییر نمی‌دهد.**

حتی اگر کاربر ۱۰ رویداد پیشنهادی در روز بپذیرد، روش برنامه‌ریزی او دست‌نخورده
می‌ماند. پذیرش رویداد فقط Calendar Entry می‌سازد، نه تغییر روش.

---

## ۷. همگامی با P2.6 — لایهٔ AI با Privacy Gate

### ۷.۱ — اشتراک Privacy Service

همان Privacy Service که در P2.6 برای تحلیل یادداشت استفاده می‌شود، در P3
برای کشف رویداد هم استفاده می‌شود:

```
P2.6: note → Privacy Service → canProcess? → AI Provider → analysis
P3:   source → Privacy Service → canIngest? → Discovery → suggested_event
```

### ۷.۲ — اشتراک Audit Log

هر دو در `ai_audit_log` ثبت می‌شوند:

| Actor | Action | Target | Reason |
|---|---|---|---|
| `AI_ENHANCEMENT` | `READ` | `notes` | تحلیل یادداشت X |
| `DISCOVERY` | `READ` | `planning_patterns` | رتبه‌بندی پیشنهاد Y |
| `DISCOVERY` | `WRITE` | `suggested_events` | کشف رویداد Z |

### ۷.۳ — قاعدهٔ یکدستی

> **همهٔ دسترسی‌های AI (P2.6 و P3) از همان سه gate عبور می‌کنند:**
> Privacy Service → Autonomy Gateway → Audit Trail

---

## ۸. همگامی با P2.7 — آمادگی عملیاتی

### ۸.۱ — Backup

جداول جدید P3 در backup گنجانده می‌شوند:

| جدول | اهمیت |
|---|---|
| `suggested_events` | متوسط (می‌تواند دوباره کشف شود) |
| `discovery_sources` | بالا (پیکربندی کاربر) |
| `discovery_ingestion_logs` | پایین (لاگ) |
| `service_tokens` | حیاتی (توکن‌ها) |
| `webhook_subscriptions` | بالا (پیکربندی) |
| `webhook_deliveries` | پایین (لاگ) |
| `ai_audit_log` | بالا (شفافیت) |

`scripts/backup-drill.sh` باید این جداول را در تست بازیابی شامل شود.

### ۸.۲ — Rate Limiting

P3 از همان `RedisThrottlerStorage` (P2.7) استفاده می‌کند:

| لایه | سقف | Storage |
|---|---|---|
| Inbound per-IP | ۶۰/min | Redis |
| Inbound per-Source | `rate_limit_per_hour` | Redis |
| Outbound per-User | ۱۰۰/min | Redis |
| Webhook delivery | بدون سقف (INTERNAL) | — |

### ۸.۳ — Fail-open

همان قاعدهٔ P2.7: اگر Redis قطع شد، rate limit fail-open می‌شود (هشدار لاگ
می‌شود، اما API از کار نمی‌افتد).

---

## ۹. همگامی با ماژول‌های محصول

### ۹.۱ — Events Module (P3.1 اصلی‌ترین تعامل)

| تعامل | جهت | شرط |
|---|---|---|
| SuggestedEvent → Event | تبدیل | `POST /suggested/:id/accept` |
| Event → Calendar Entry | ایجاد | خودکار پس از تبدیل |
| Event → Tasks (Preparation) | ایجاد | `create_preparation_tasks: true` |
| Event → Notes (Follow-up) | ایجاد | `create_followup_note: true` |
| Event → Relations | ایجاد | خودکار |

**هم‌راستایی با Events Module v1.0:**
- Origin = `EXTERNAL` (نه `PERSONAL` یا `SUGGESTED` — چون تبدیل شده)
- Commitment Status = `TENTATIVE` (تا کاربر Confirm نکند)
- Golden Statement حفظ می‌شود: «یک Event باید همیشه به‌سادگی یک رویداد در
  تقویم سنتی قابل ثبت باشد» — SuggestedEvent ساده است، تبدیل هم ساده است.

### ۹.۲ — Calendar Module

| تعامل | جهت | قاعده |
|---|---|---|
| SuggestedEvent → Calendar Entry | ❌ قبل از accept | هرگز |
| Event → Calendar Entry | ✓ بعد از accept | FLEXIBLE_ACTIVITY (چون Tentative) |
| Calendar Entry → Fixed | ✓ بعد از Confirm | کاربر باید تأیید کند |

**هم‌راستایی با Calendar Module v1.0:**
- SuggestedEvent در `Calendar Entry` نمایش داده نمی‌شود (فقط نشان در popover)
- Calendar Entry از نوع `FLEXIBLE_ACTIVITY` تا `Confirm` (با P2.3 هم‌راستا)
- پس از `Confirm`، به `FIXED_COMMITMENT` ارتقا می‌یابد

### ۹.۳ — Tasks Module

| تعامل | جهت | شرط |
|---|---|---|
| Preparation Task ایجاد | Write | `accept` با `create_preparation_tasks: true` |
| Preparation Task نوع | — | `FLEXIBLE_ACTIVITY` |
| Preparation Task عنوان | — | «آماده‌سازی برای: {event title}» |
| Preparation Task relation | — | `EVENT_TO_TASK` در Relations Service |

**هم‌راستایی با Task Management Module v1.0:**
- Preparation Task مانند هر Task دیگر رفتار می‌کند
- در `next-actions` نمایش داده می‌شود
- `start-assist` و `continue-assist` برایش کار می‌کنند
- `2-minute rule` اعمال می‌شود

### ۹.۴ — Notes Module

| تعامل | جهت | شرط |
|---|---|---|
| Follow-up Note ایجاد | Write | `accept` با `create_followup_note: true` |
| Follow-up Note template | — | بر اساس `event_type` |
| Follow-up Note privacy | — | `STANDARD` (نه PRIVATE) |
| Follow-up Note relation | — | `EVENT_TO_NOTE` در Relations Service |

### ۹.۵ — Labels Module

| تعامل | جهت | قاعده |
|---|---|---|
| Discovery از لیبل‌های کاربر | READ | برای `label_match` |
| SuggestedEvent لیبل | — | بر اساس `event_type` (مثلاً «سینما») |
| Event پس از accept | Write | لیبل از SuggestedEvent به Event کپی می‌شود |

### ۹.۶ — Relations Module

| رابطه | هنگام | source → target |
|---|---|---|
| `EVENT_TO_TASK` | پس از accept با Preparation | Event → Task |
| `EVENT_TO_NOTE` | پس از accept با Follow-up | Event → Note |
| `SUGGESTED_TO_EVENT` | پس از accept | SuggestedEvent → Event |

### ۹.۷ — Planning Module

| تعامل | جهت | قاعده |
|---|---|---|
| Discovery از `patterns` | READ | `time_fit_score` |
| Discovery از `estimates` | READ | تخمین مدت رفت‌وآمد |
| Discovery از `disruptions` | None | SuggestedEvent اختلال نیست |
| Discovery به `change-sets` | None | Discovery Change Set نمی‌سازد |

### ۹.۸ — Notifications Module

| تعامل | جهت | شرط |
|---|---|---|
| یادآوری رویداد پذیرفته‌شده | Write | `accept` با notification فعال |
| یادآوری Preparation | Write | اگر Preparation Task ساخته شده |
| نوع یادآوری | — | `TIME_BASED` + `PREPARATION_BASED` |

---

## ۱۰. ماتریس عدم تداخل

### ۱۰.۱ — تداخل‌های احتمالی و راهکار

| تداخل احتمالی | راهکار |
|---|---|
| Discovery و Focus Mode | Discovery در Focus Mode خاموش می‌شود (UX §۱۵.۱) |
| Discovery و Recovery Mode | Discovery محدود می‌شود (۱ پیشنهاد در روز) |
| SuggestedEvent و Calendar Block | SuggestedEvent هرگز بلوک نمی‌شود، فقط نشان |
| Webhook و Rate Limit | Webhook delivery از rate limit exempt است (داخلی) |
| Service Token و User JWT | Service Token scope محدود است، نمی‌تواند JWT جایگزین شود |
| External Inbound و Privacy | External Inbound هیچ‌گاه به یادداشت PRIVATE دسترسی ندارد |
| Audit Log و Performance | Audit Log با sampling برای READ (نه WRITE) |

### ۱۰.۲ — قواعد عدم تداخل

1. **هیچ قابلیت P3 در صفحات Tasks/Notes/Planning ظاهر نمی‌شود**
2. **هیچ SuggestedEvent بدون accept در Calendar Entry نمی‌نشیند**
3. **هیچ External Inbound به دادهٔ کاربر دسترسی ندارد**
4. **هیچ یادداشت PRIVATE به AI خارجی نمی‌رود**
5. **هیچ Webhook بدون HMAC امضا نمی‌شود**
6. **هیچ Service Token بدون scope نمی‌سازد**

---

## ۱۱. جریان‌های دادهٔ یکپارچه

### ۱۱.۱ — جریان کامل: از کشف تا یادآوری

```
۱. Discovery Service رویداد کشف می‌کند
   ├── READ: Users (timezone, preferences)
   ├── READ: Labels (user's labels)
   ├── READ: Planning (patterns, estimates)
   ├── READ: Geo (ephemeral location)
   ├── READ: Calendar (next 7 days — for conflict detection)
   ↓
۲. Privacy Service → canIngest? ✓
   ↓
۳. Ranker → match_score
   ↓
۴. WRITE: suggested_events (PENDING)
   ↓
۵. Audit Trail → ثبت
   ↓
[کاربر accept می‌کند]
   ↓
۶. Autonomy Gateway → evaluate("CREATE_EVENT", ...)
   Impact=LOW, Confidence=1.0 (تأیید کاربر) → AUTO_APPROVED
   ↓
۷. WRITE: events (Origin=EXTERNAL, Commitment=TENTATIVE)
   ↓
۸. WRITE: calendar_entries (FLEXIBLE_ACTIVITY)
   ↓
۹. (اختیاری) WRITE: tasks (Preparation) + Relations (EVENT_TO_TASK)
   ↓
۱۰. (اختیاری) WRITE: notes (Follow-up) + Relations (EVENT_TO_NOTE)
   ↓
۱۱. WRITE: notifications (TIME_BASED + PREPARATION_BASED)
   ↓
۱۲. Audit Trail → ثبت همه
   ↓
۱۳. Event Bus → emit("suggested_event.accepted")
   ↓
۱۴. (اختیاری) Webhook → delivery to subscribers
```

### ۱۱.۲ — جریان External Inbound

```
۱. منبع بیرونی POST /events/suggested/ingest
   ↓
۲. API Gateway → Service Token validation
   ↓
۳. Rate Limiter (Redis) → check(source_id, ip)
   ↓
۴. Schema Validation → validate payload
   ↓
۵. Privacy Service → checkSourceAuthorization(source_id, user_id)
   آیا کاربر این منبع را تأیید کرده؟ ✓
   ↓
۶. WRITE: suggested_events (PENDING)
   ❌ NO WRITE to calendar_entries
   ❌ NO WRITE to tasks
   ❌ NO WRITE to notes
   ❌ NO READ of user data
   ↓
۷. Audit Trail → ثبت: "Source X ingested event Y"
   ↓
۸. Ranker (async) → محاسبه match_score
   ↓
۹. Event Bus → emit("suggested_event.ingested")
```

---

## ۱۲. مهاجرت و سازگاری عقبرونده

### ۱۲.۱ — مهاجرت دیتابیس

P3 جداول جدید اضافه می‌کند، اما هیچ جدول موجود را تغییر نمی‌دهد:

```sql
-- Migration 0006_p3_discovery.sql
CREATE TABLE suggested_events (...);
CREATE TABLE discovery_sources (...);
CREATE TABLE discovery_ingestion_logs (...);
CREATE TABLE service_tokens (...);
CREATE TABLE webhook_subscriptions (...);
CREATE TABLE webhook_deliveries (...);
CREATE TABLE ai_audit_log (...);

-- هیچ ALTER TABLE روی جداول موجود
-- هیچ DROP TABLE
-- هیچ تغییر ENUM موجود
```

### ۱۲.۲ — سازگاری API

| تغییر | نوع | سازگاری |
|---|---|---|
| `POST /events/suggested/ingest` | endpoint جدید | ✓ non-breaking |
| `GET /events/suggested` | endpoint جدید | ✓ non-breaking |
| `POST /integrations/tokens` | endpoint جدید | ✓ non-breaking |
| `GET /calendar/export.ics` | endpoint جدید | ✓ non-breaking |
| `GET /users/me/ai-audit-log` | endpoint جدید | ✓ non-breaking |
| `users.preferences` JSONB | فیلد جدید در JSON | ✓ non-breaking |

### ۱۲.۳ — سازگاری OpenAPI

- همهٔ endpointهای جدید به `openapi.yaml` اضافه می‌شوند
- `scripts/check-openapi-coverage.mjs` باید آنها را ببیند
- هیچ endpoint موجود حذف یا تغییر نمی‌کند

### ۱۲.۴ — سازگاری Frontend

- هیچ صفحهٔ موجود حذف نمی‌شود
- صفحات Tasks/Notes/Planning دست‌نخورده می‌مانند
- فقط صفحهٔ Events (تب جدید) و Settings (پنل‌های جدید) به‌روز می‌شوند
- bundle اصلی بیش از ۳۰KB (gzip) بزرگ نمی‌شود

---

## ۱۳. تست‌های یکپارچگی

### ۱۳.۱ — تست‌های هم‌زیستی

| تست | توضیح |
|---|---|
| `discovery + ranking` | Discovery رتبه‌بندی را تغییر نمی‌دهد |
| `discovery + disruption` | SuggestedEvent اختلال نیست |
| `discovery + patterns` | اگر patterns خالی، time_fit_score = ۱ |
| `discovery + methods` | MIT تعداد پیشنهادها را محدود می‌کند |
| `discovery + ai-layer` | هر دو در audit_log ثبت می‌شوند |
| `discovery + backup` | جداول P3 در backup گنجانده می‌شوند |
| `external + privacy` | External Inbound به PRIVATE note دسترسی ندارد |
| `webhook + autonomy` | Webhook فقط پس از تأیید کاربر ارسال می‌شود |

### ۱۳.۲ — پروب‌های یکپارچگی

```javascript
// probe: Discovery نباید ranking_weights را تغییر دهد
const before = await getRankingWeights(user);
await ingestSuggestedEvent(source, event);
const after = await getRankingWeights(user);
assert(before === after, 'Discovery must not modify ranking weights');

// probe: SuggestedEvent نباید در calendar_entries باشد
await ingestSuggestedEvent(source, event);
const entries = await getCalendarEntries(user, event.start_at);
assert(!entries.some(e => e.source === 'suggested'),
  'SuggestedEvent must not appear in calendar_entries');
```

### ۱۳.۳ — Playwright یکپارچگی

```typescript
test('Discovery + Focus Mode', async ({ page }) => {
  // فعال‌کردن Focus Mode
  await page.click('[data-testid="focus-mode-toggle"]');

  // بررسی اینکه کارت پیشنهاد نمایش داده نمی‌شود
  await expect(page.locator('[data-testid="suggestion-card"]')).not.toBeVisible();
});

test('Discovery + MIT method', async ({ page }) => {
  // تنظیم روش MIT با max_items=3
  await setPlanningMethod('MIT', { max_items: 3 });

  // پذیرش ۴ رویداد
  for (let i = 0; i < 4; i++) {
    await acceptSuggestedEvent(page, i);
  }

  // فقط ۳ رویداد باید در تقویم باشد
  const events = await getAcceptedEvents(page);
  expect(events.length).toBe(3);
});
```

---

## ۱۴. ریسک‌های همگامی

| ریسک | احتمال | اثر | راهکار |
|---|---|---|---|
| **Discovery با Focus Mode تداخل دارد** | پایین | متوسط | تست Playwright + قاعده UX §۱۵.۱ |
| **SuggestedEvent در تقویم نمایش داده می‌شود** | پایین | بالا | تست یکپارچگی + قاعده UX §۶.۲ |
| **External Inbound به دادهٔ کاربر دسترسی می‌یابد** | پایین | حیاتی | Privacy Service + تست نفوذ |
| **Webhook spam مقصد** | متوسط | متوسط | Rate limit + disable on 5 failures |
| **جداول P3 در backup نیست** | متوسط | بالا | به‌روزرسانی `backup-drill.sh` |
| **Rate Limit Redis قطع** | پایین | متوسط | Fail-open (P2.7) |
| **Audit Log پربار** | متوسط | پایین | Sampling برای READ |

---

## ۱۵. ارجاعات

### اسناد مرجع

- **P2.1** — Adaptive Task Ranking Specification
- **P2.3** — Disruption Detection (§۱۴ از 12_IMPLEMENTATION/README)
- **P2.4** — Planning Engine (§۱۵)
- **P2.5** — Planning Methods
- **P2.6** — AI Layer with Privacy Gate
- **P2.7** — Operational Readiness
- **Discovery Service Specification v1.0**
- **External Integration Architecture v1.0**
- **Cross-Module Oversight v1.0**
- **P3 UI/UX Specification v1.0**

### اسناد ماژول

- Events Module v1.0
- Smart Adaptive Calendar Module v1.0
- Task Management Module v1.0
- Notes Module v1.0
- Labels & Workflows Module v1.0
- Planning Engine Module v1.0

---

*این سند به‌عنوان مرجع رسمی همگامی فاز P3 با بخش‌های موجود یادآور شناخته می‌شود.*
