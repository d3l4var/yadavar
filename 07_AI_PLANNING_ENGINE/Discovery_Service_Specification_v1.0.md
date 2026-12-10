# یادآور | YADAVAR

## Discovery Service Specification

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده (آمادهٔ پیاده‌سازی — فاز P3)
**تاریخ تدوین:** ۲۰۲۶-۱۲-۱۰
**معماری مرجع:** System Architecture v1.0، Events Module v1.0، Planning Engine Module v1.0

---

## فهرست

۱. مأموریت سند و دامنه
۲. زمینه معماری
۳. مفاهیم بنیادی
۴. معماری چهارلایه
۵. مدل داده
۶. API قرارداد — Inbound (ورودی از منابع بیرونی)
۷. API قرارداد — User-Facing (تعامل کاربر)
۸. چارچوب Connector
۹. رتبه‌بندی و فیلتر
۱۰. Privacy & Security
۱۱. نظارت و دسترسی میان‌ماژولی
۱۲. فازبندی پیاده‌سازی
۱۳. معیارهای موفقیت
۱۴. ریسک‌ها و راهکارها
۱۵. قاعده طلایی
۱۶. تاریخچه نسخه‌ها
۱۷. ارجاعات

---

## ۱. مأموریت سند و دامنه

### ۱.۱ — مأموریت

این سند سرویس **Lifestyle & Social Discovery** را تعریف می‌کند: زیرسیستم
هوش مصنوعی یادآور که رویدادهای بیرونی (سینما، نمایشگاه، همایش، کنسرت،
تخفیف‌های محلی، برنامه‌های فرهنگی) را کشف، نرمال‌سازی، فیلتر و رتبه‌بندی
می‌کند و در قالب **SuggestedEvent** به کاربر پیشنهاد می‌دهد — بدون آنکه
هرگز بدون تأیید انسانی به تقویم دست بزند.

### ۱.۲ — دامنه

| در دامنه | خارج از دامنه |
|---|---|
| کشف رویداد از منابع بیرونی | پردازش یادداشت‌های کاربر (در Notes AI) |
| نرمال‌سازی schema منابع متنوع | تحلیل معنایی یادداشت PRIVATE |
| فیلتر جغرافیایی و پروفایلی | تولید خودکار تقویم |
| رتبه‌بندی پیشنهادها | اعمال تغییر بدون تأیید کاربر |
| Ingestion API برای منابع ثالث | جایگزینی موتور برنامه‌ریزی |
| Connector framework قابل توسعه | — |

### ۱.۳ — مرجع

این سند مبتنی بر:
- **Events Module v1.0** (§۳: مدل Origin، §۴: SuggestedEvent، §۶: چرخه عمر)
- **System Architecture v1.0** (§۷.۳: Planning Engine، §۸.۴: جریان Suggested Event)
- **Planning Engine Module v1.0** (§: Context Engine، Adaptive Planning)
- **Security Architecture v1.0** (§: Service Token، Rate Limiting)

---

## ۲. زمینه معماری

### ۲.۱ — ADRهای مرجع

| ADR | ارتباط با Discovery |
|---|---|
| **ADR-004** | تفکیک Event از Calendar Entry — SuggestedEvent هنوز Event نیست |
| **ADR-005** | AI به‌عنوان افزاینده — کشف رویداد شرط استفاده از محصول نیست |
| **ADR-006** | Privacy-by-Design — منبع بیرونی هرگز دادهٔ کاربر را نمی‌بیند |
| **ADR-007** | Relations Service — SuggestedEvent پس از پذیرش به Event تبدیل و Relation می‌سازد |

### ۲.۲ — اصل غیرقابل‌مذاکره

> **هیچ رویداد پیشنهادی بدون تأیید صریح کاربر وارد تقویم نمی‌شود.**

SuggestedEvent یک کاندید است، نه یک تعهد. تبدیل به Event و سپس Calendar
Entry تنها پس از `POST /events/suggested/:id/accept` رخ می‌دهد.

---

## ۳. مفاهیم بنیادی

### ۳.۱ — SuggestedEvent

موجودیت مستقلی است که **هنوز Event نیست**. در Events Module v1.0 (§۶.۲)
به‌عنوان اولین مرحلهٔ چرخه عمر تعریف شده: `Suggested → Tentative →
Confirmed → In Progress → Completed`.

| فیلد | توضیح |
|---|---|
| `id` | UUID |
| `source_id` | شناسهٔ منبع (مثلاً `cinema_fars_ehsan`) |
| `source_event_id` | شناسهٔ رویداد در منبع (مثلاً `mv-12345`) |
| `title` | عنوان |
| `description` | شرح (نرمال‌شده) |
| `event_type` | CINEMA / EXHIBITION / MEETING / CONCERT / CLASS / SOCIAL / OTHER |
| `start_at` | زمان شروع (UTC) |
| `end_at` | زمان پایان (UTC) |
| `all_day` | تمام‌روز |
| `location` | `{ lat, lon, name, address }` |
| `url` | لینک منبع |
| `price` | قیمت (اختیاری) |
| `discount_percent` | درصد تخفیف (اختیاری) |
| `metadata` | JSON آزاد برای اطلاعات خاص منبع |
| `discovery_metadata` | `{ match_score, reasons[], fetched_at, expires_at }` |
| `user_decision` | PENDING / ACCEPTED / REJECTED / SAVED_FOR_LATER |

### ۳.۲ — Origin Model (هم‌راستا با Events Module)

پس از پذیرش، SuggestedEvent به Event تبدیل می‌شود با:
- `origin = EXTERNAL` (چون از منبع بیرونی آمده)
- `commitment_status = TENTATIVE` (تا کاربر Confirm نکند)
- `source = source_id` (ردیابی منشأ)

### ۳.۳ — دو حالت کشف

| حالت | توضیح | مزیت | محدودیت |
|---|---|---|---|
| **A — کشف فعال** | Discovery Service داخلی با Connector به منابع متصل می‌شود | کنترل کامل کیفیت | نیازمند نگهداری Connector |
| **B — Ingestion منفعل** | منبع بیرونی از طریق API کاندید می‌فرستد | بدون نگهداری Connector | کنترل محدود کیفیت |
| **C — ترکیبی** | هر دو به‌صورت موازی | پوشش گسترده + کنترل | پیچیدگی بیشتر |

**تصمیم:** حالت **C (ترکیبی)** برای یادآور.

---

## ۴. معماری چهارلایه

```
┌──────────────────────────────────────────────────────────┐
│  لایه ۱ — منابع دادهٔ بیرونی                                │
│                                                            │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐      │
│  │ Eventbrite│ │ Evand    │ │ ایسمان   │ | Telegram  │      │
│  │ API      │ │ API      │ │ (سینما)  │ | Channels   │      │
│  └────┬─────┘ └────┬─────┘ └────┬─────┘ └────┬─────┘      │
│       │            │            │            │              │
│  ┌────┴─────┐ ┌────┴─────┐ ┌────┴─────┐ ┌────┴─────┐      │
│  | Museum   │ | Telewebion│ | تور     │ | Custom    │      │
│  | Websites │ | (کنسرت)  │ | Agencies | | HTTP Source│      │
│  └────┬─────┘ └────┬─────┘ └────┬─────┘ └────┬─────┘      │
└───────┴───────────┴───────────┴───────────┴──────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────────┐
│  لایه ۲ — Discovery Service (درون یادآور)                  │
│                                                            │
│  ┌──────────────────────────────────────────────────┐     │
│  │ 1. Collector    — fetch زمان‌بندی‌شده از منابع      │     │
│  │ 2. Normalizer   — یکپارچه‌سازی schema              │     │
│  │ 3. Geofilter    — فیلتر بر اساس موقعیت کاربر        │     │
│  │ 4. Ranker       — رتبه‌بندی بر اساس پروفایل کاربر    │     │
│  │ 5. Deduplicator — حذف رویداد تکراری                │     │
│  │ 6. Persister    — ذخیره به‌عنوان SuggestedEvent     │     │
│  └──────────────────────┬───────────────────────────┘     │
│                         │                                  │
│  + Ingestion API (حالت B):                                │
│    POST /events/suggested/ingest ← منابع بیرونی           │
└─────────────────────────┬────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│  لایه ۳ — AI Enhancement (اختیاری، Privacy-Gated)          │
│                                                            │
│  ┌──────────────────────────────────────────────────┐     │
│  │ - خلاصه‌سازی توضیحات طولانی                       │     │
│  │ - پیشنهاد Preparation Tasks خودکار                │     │
│  │ - تشخیص تداخل با تعهدات فعلی کاربر               │     │
│  │ - یادآوری context-based                          │     │
│  │ - تشخیص زبان و ترجمهٔ عنوان (اگر فارسی نباشد)     │     │
│  └──────────────────────────────────────────────────┘     │
│                                                            │
│  شرط اجرا: Privacy Service مجوز داده                      │
└─────────────────────────┬────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│  لایه ۴ — تأیید کاربر (همیشه انسانی)                        │
│                                                            │
│  GET /events/suggested → preview                           │
│  ├── accept  → Event (Origin=EXTERNAL, Commitment=TENTATIVE)│
│  │           → Calendar Entry (FLEXIBLE_ACTIVITY)          │
│  │           → (اختیاری) Preparation Tasks + Follow-up Note │
│  ├── reject  → حذف از Discovery                            │
│  └── save    → باقی می‌ماند برای بعد                        │
└──────────────────────────────────────────────────────────┘
```

---

## ۵. مدل داده

### ۵.۱ — جدول `suggested_events`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID FK | مالک (کاربری که پیشنهاد برای اوست) |
| `source_id` | VARCHAR(100) | شناسهٔ منبع |
| `source_event_id` | VARCHAR(255) | شناسه در منبع |
| `title` | TEXT | |
| `description` | TEXT | |
| `event_type` | ENUM | CINEMA / EXHIBITION / MEETING / CONCERT / CLASS / SOCIAL / OTHER |
| `start_at` | TIMESTAMPTZ | |
| `end_at` | TIMESTAMPTZ | |
| `all_day` | BOOLEAN | |
| `location_lat` | NUMERIC(10,7) | |
| `location_lon` | NUMERIC(10,7) | |
| `location_name` | TEXT | |
| `location_address` | TEXT | |
| `url` | TEXT | |
| `price` | INTEGER | به ریال |
| `discount_percent` | SMALLINT | |
| `metadata` | JSONB | اطلاعات خاص منبع |
| `discovery_metadata` | JSONB | `{ match_score, reasons[], fetched_at, expires_at }` |
| `user_decision` | ENUM | PENDING / ACCEPTED / REJECTED / SAVED_FOR_LATER |
| `decided_at` | TIMESTAMPTZ | |
| `created_at` | TIMESTAMPTZ | |
| `updated_at` | TIMESTAMPTZ | |

**ایندکس‌ها:**
- `idx_suggested_user_decision` ON (`user_id`, `user_decision`)
- `idx_suggested_user_start` ON (`user_id`, `start_at`)
- `idx_suggested_source` ON (`source_id`, `source_event_id`) — برای dedup
- `idx_suggested_location` USING GIST (`location_lat`, `location_lon`) — برای geofilter

### ۵.۲ — جدول `discovery_sources`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | UUID PK | |
| `source_id` | VARCHAR(100) UNIQUE | شناسهٔ public |
| `name` | TEXT | نام نمایشی |
| `source_type` | ENUM | ACTIVE_CONNECTOR / PASSIVE_INGESTION |
| `connector_type` | VARCHAR(50) | eventbrite / evand / cinema_isman / telegram / custom_http |
| `connector_config` | JSONB | پیکربندی (API key، URL، دورهٔ fetch) |
| `is_enabled` | BOOLEAN | |
| `is_user_authorized` | BOOLEAN | آیا کاربر این منبع را تأیید کرده |
| `rate_limit_per_hour` | INTEGER | سقف ingestion |
| `created_at` | TIMESTAMPTZ | |
| `updated_at` | TIMESTAMPTZ | |

### ۵.۳ — جدول `discovery_ingestion_logs`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | UUID PK | |
| `source_id` | VARCHAR(100) | |
| `ingested_at` | TIMESTAMPTZ | |
| `event_count` | INTEGER | |
| `rejected_count` | INTEGER | رد شده به دلیل schema/spam |
| `deduplicated_count` | INTEGER | |
| `status` | ENUM | SUCCESS / PARTIAL / FAILED |
| `error_detail` | TEXT | |

---

## ۶. API قرارداد — Inbound (ورودی از منابع بیرونی)

### ۶.۱ — POST /api/v1/events/suggested/ingest

ثبت کاندید رویداد از یک منبع بیرونی. این endpoint با **Service Token**
احراز هویت می‌شود، نه با JWT کاربر.

**Headers:**
```
Authorization: Bearer <SERVICE_TOKEN>
X-Source-Id: cinema-fars-ehsan
Content-Type: application/json
```

**Request Body:**
```json
{
  "source_event_id": "mv-12345",
  "title": "نمایش فیلم «خانه دوست کجاست»",
  "description": "کارگردان: عباس کیارستمی، ۸۳ دقیقه",
  "event_type": "CINEMA",
  "start_at": "2026-12-15T20:00:00+03:30",
  "end_at": "2026-12-15T22:00:00+03:30",
  "all_day": false,
  "location": {
    "lat": 35.7008,
    "lon": 51.3910,
    "name": "سینما فرهنگ",
    "address": "تهران، میدان انقلاب"
  },
  "url": "https://cinema-fars.example/movie/12345",
  "price": 250000,
  "discount_percent": 20,
  "metadata": {
    "director": "عباس کیارستمی",
    "duration_minutes": 83,
    "tags": ["cinema", "classic", "discount"]
  }
}
```

**Response (201 Created):**
```json
{
  "success": true,
  "data": {
    "suggested_event_id": "uuid",
    "status": "stored",
    "deduplicated": false
  }
}
```

**Response (200 OK — deduplicated):**
```json
{
  "success": true,
  "data": {
    "suggested_event_id": "uuid",
    "status": "already_exists",
    "deduplicated": true
  }
}
```

**خطاها:**

| کد | شرط |
|---|---|
| 400 | schema نامعتبر |
| 401 | Service Token نامعتبر |
| 403 | source_id غیرمجاز یا غیرفعال |
| 409 | `source_id` + `source_event_id` تکراری ولی با دادهٔ متفاوت → `CONFLICT_VERSION` |
| 422 | زمان رویداد در گذشته است |
| 429 | عبور از rate limit منبع |
| 413 | بدنهٔ بیش از حد بزرگ |

### ۶.۲ — POST /api/v1/events/suggested/ingest-batch

ثبت دسته‌ای (حداکثر ۵۰ رویداد در هر درخواست).

**Request Body:**
```json
{
  "events": [ { ... }, { ... }, ... ]
}
```

**Response (207 Multi-Status):**
```json
{
  "success": true,
  "data": {
    "total": 50,
    "stored": 42,
    "deduplicated": 6,
    "rejected": 2,
    "errors": [
      { "index": 17, "error_code": "VALIDATION_ERROR", "message": "start_at required" },
      { "index": 31, "error_code": "PAST_EVENT", "message": "event in the past" }
    ]
  }
}
```

### ۶.۳ — مدیریت منابع

#### GET /api/v1/events/suggested/sources

لیست منابع کشف فعال برای کاربر جاری.

#### POST /api/v1/events/suggested/sources

کاربر یک منبع جدید را تأیید/فعال می‌کند.

**Request:**
```json
{
  "source_id": "eventbrite_personal",
  "name": "Eventbrite — رویدادهای شخصی من",
  "source_type": "ACTIVE_CONNECTOR",
  "connector_type": "eventbrite",
  "connector_config": {
    "api_key": "...",
    "fetch_interval_hours": 6
  }
}
```

#### DELETE /api/v1/events/suggested/sources/:id

قطع دسترسی یک منبع. **همهٔ SuggestedEvent‌های پENDING آن منبع پاک می‌شوند.**
پذیرفته‌شده‌ها (ACCEPTED) دست‌نخورده می‌مانند (چون تبدیل به Event شده‌اند).

#### POST /api/v1/events/suggested/sources/:id/test

تست اتصال یک Connector فعال — بدون ذخیره‌سازی.

---

## ۷. API قرارداد — User-Facing (تعامل کاربر)

### ۷.۱ — GET /api/v1/events/suggested

لیست پیشنهادهای پENDING برای کاربر.

**Query Parameters:**
- `event_type` (enum) — فیلتر نوع
- `max_distance_km` (number) — فیلتر فاصله
- `max_price` (integer) — فیلتر قیمت
- `has_discount` (boolean) — فقط تخفیف‌دارها
- `date_from`، `date_to` (ISO 8601) — فیلتر زمانی
- `sort` (enum) — `match_score` (پیش‌فرض) / `start_at` / `distance` / `price`
- `limit` (int) — پیش‌فرض ۱۰، حداکثر ۵۰
- `cursor` — صفحه‌بندی

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "title": "نمایش فیلم «خانه دوست کجاست»",
      "event_type": "CINEMA",
      "start_at": "2026-12-15T20:00:00+03:30",
      "end_at": "2026-12-15T22:00:00+03:30",
      "location": {
        "name": "سینما فرهنگ",
        "distance_km": 1.2,
        "address": "تهران، میدان انقلاب"
      },
      "price": 250000,
      "discount_percent": 20,
      "match_score": 0.87,
      "match_reasons": ["cinema_label", "nearby", "off_peak_hours"],
      "url": "https://..."
    }
  ],
  "meta": {
    "pagination": { "cursor": "...", "has_more": false }
  }
}
```

### ۷.۲ — POST /api/v1/events/suggested/:id/accept

پذیرش پیشنهاد → تبدیل به Event + Calendar Entry.

**Request (اختیاری):**
```json
{
  "create_preparation_tasks": true,
  "create_followup_note": true,
  "commitment_status": "TENTATIVE"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "event_id": "uuid",
    "calendar_entry_id": "uuid",
    "preparation_task_ids": ["uuid1", "uuid2"],
    "followup_note_id": "uuid"
  }
}
```

### ۷.۳ — POST /api/v1/events/suggested/:id/reject

رد پیشنهاد. `user_decision = REJECTED`.

**Request (اختیاری):**
```json
{
  "reason": "too_far",
  "feedback": "دور از خانه‌ام است"
}
```

دلایل مجاز: `too_far` / `too_expensive` / `time_conflict` / `not_interested` / `other`.

### ۷.۴ — POST /api/v1/events/suggested/:id/save-for-later

ذخیره برای بعد. `user_decision = SAVED_FOR_LATER`. پیشنهاد در فهرست پENDING
نمی‌آید ولی در زبانهٔ «ذخیره‌شده» قابل دسترسی است.

### ۷.۵ — GET /api/v1/events/suggested/:id

جزئیات کامل یک پیشنهاد.

---

## ۸. چارچوب Connector

### ۸.۱ — رابط Connector

هر Connector یک ماژول TypeScript با این رابط است:

```typescript
interface DiscoveryConnector {
  readonly connectorType: string;
  readonly sourceId: string;

  // تست اتصال — بدون ذخیره
  testConnection(config: ConnectorConfig): Promise<ConnectionTestResult>;

  // fetch رویدادها — زمان‌بندی‌شده توسط Scheduler
  fetch(config: ConnectorConfig, since: Date): Promise<RawEvent[]>;

  // نرمال‌سازی — تبدیل RawEvent به SuggestedEventIngest
  normalize(raw: RawEvent): SuggestedEventIngest;

  // اعتبارسنجی منبع
  validateSource?(config: ConnectorConfig): ValidationResult;
}
```

### ۸.۲ — Connectorهای پیشنهادی برای فاز P3.1

| Connector | منبع | نوع | فاز |
|---|---|---|---|
| `eventbrite` | Eventbrite API | ACTIVE | P3.1 |
| `evand` | Evand.com (همایش‌های ایران) | ACTIVE | P3.1 |
| `cinema_isman` | ایسمان (سینماهای ایران) | ACTIVE | P3.1 |
| `telegram_channel` | کانال‌های تلگرام (تخفیف/رویداد) | ACTIVE | P3.2 |
| `custom_http` | هر منبع HTTP با schema مشخص | PASSIVE/ACTIVE | P3.1 |
| `telewebion` | تلوبیون (کنسرت/نمایش) | ACTIVE | P3.2 |
| `meetup` | Meetup.com | ACTIVE | P3.3 |

### ۸.۳ — Scheduler

```typescript
// اجرای زمان‌بندی‌شده با BullMQ
@Processor('discovery-fetch')
export class DiscoveryFetchProcessor {
  async handle(job: Job<{ sourceId: string }>) {
    const source = await this.getSource(job.data.sourceId);
    const connector = this.connectorRegistry.get(source.connector_type);
    const rawEvents = await connector.fetch(source.connector_config, source.last_fetched_at);
    const normalized = rawEvents.map(e => connector.normalize(e));
    await this.ingestionService.ingestBatch(source.source_id, normalized);
    await this.updateLastFetched(source.id);
  }
}
```

**دورهٔ fetch پیش‌فرض:** ۶ ساعت (قابل پیکربندی در `connector_config.fetch_interval_hours`).

---

## ۹. رتبه‌بندی و فیلتر

### ۹.۱ — خط لایهٔ پردازش

```
Raw Events (از Connector یا Ingestion API)
   ↓
1. Schema Validation — رد موارد نامعتبر
   ↓
2. Time Filter — حذف رویدادهای گذشته
   ↓
3. Geofilter — فیلتر بر اساس موقعیت خانه/کار کاربر
   ↓
4. Deduplication — حذف (`source_id` + `source_event_id`) تکراری
   ↓
5. Profile Matching — محاسبهٔ match_score
   ↓
6. Ranking — مرتب‌سازی بر اساس match_score
   ↓
7. Persistence — ذخیره به‌عنوان SuggestedEvent
```

### ۹.۲ — فرمول match_score

```
match_score = w1 × label_match
            + w2 × distance_score
            + w3 × time_fit_score
            + w4 × energy_fit_score
            + w5 × price_score
            + w6 × discount_bonus
```

| مؤلفه | محاسبه | وزن پیش‌فرض |
|---|---|---|
| `label_match` | آیا کاربر لیبل مرتبط دارد؟ (0/1) | 0.30 |
| `distance_score` | `max(0, 1 - distance_km / max_km)` | 0.20 |
| `time_fit_score` | آیا زمان با الگوی فعالیت کاربر هم‌خوان است؟ (از `GET /planning/patterns`) | 0.20 |
| `energy_fit_score` | آیا انرژی موردنیاز با ساعت اوج کاربر هم‌خوان است؟ | 0.10 |
| `price_score` | `max(0, 1 - price / max_price)` | 0.10 |
| `discount_bonus` | `discount_percent / 100` | 0.10 |

> **قاعده:** وزن‌ها قابل پیکربندی هستند و در `discovery_metadata.reasons[]`
> ذخیره می‌شوند تا کاربر بداند چرا این پیشنهاد رتبهٔ بالایی دارد.

### ۹.۳ — Geofilter

```typescript
function geofilter(
  events: SuggestedEvent[],
  userLocations: UserLocation[],  // خانه، محل کار
  maxDistanceKm: number
): SuggestedEvent[] {
  return events.filter(event => {
    const minDistance = Math.min(
      ...userLocations.map(loc =>
        haversineDistance(loc, event.location)
      )
    );
    event.discovery_metadata.distance_km = minDistance;
    return minDistance <= maxDistanceKm;
  });
}
```

### ۹.۴ — Deduplication

```sql
INSERT INTO suggested_events (source_id, source_event_id, ...)
VALUES (...)
ON CONFLICT (source_id, source_event_id)
DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  start_at = EXCLUDED.start_at,
  updated_at = NOW()
WHERE suggested_events.user_decision = 'PENDING';
  -- اگر کاربر قبلاً تصمیم گرفته، به‌روزرسانی نکن
```

---

## ۱۰. Privacy & Security

### ۱۰.۱ — اصل Privacy-First Ingestion

> **منبع بیرونی هرگز نمی‌داند کاربر چه یادداشت‌ها/وظایف/رویدادهایی دارد.**

منبع فقط کاندید می‌فرستد. یادآور کاندید را بر اساس پروفایل کاربر فیلتر و
رتبه‌بندی می‌کند. هیچ query از منبع بیرونی به دادهٔ کاربر ارسال نمی‌شود.

### ۱۰.۲ — Service Token

| ویژگی | مقدار |
|---|---|
| نوع | توکن مستقل (نه JWT کاربر) |
| ذخیره‌سازی | هش شده در `discovery_sources.api_token_hash` |
| Rotation | قابل بازتولید توسط کاربر |
| Scope | فقط `events.suggested.ingest` |

### ۱۰.۳ — Rate Limiting دوگانه

| لایه | سقف |
|---|---|
| Per-IP | ۶۰ درخواست در دقیقه |
| Per-Source | `discovery_sources.rate_limit_per_hour` (پیش‌فرض ۱۰۰/ساعت) |
| Per-Batch | حداکثر ۵۰ رویداد در هر `ingest-batch` |

### ۱۰.۴ — Audit Trail

هر ingestion در `discovery_ingestion_logs` ثبت می‌شود:
- `source_id`، `ingested_at`، `event_count`، `rejected_count`، `status`

هر SuggestedEvent رد شد:
- `rejection_reason` در `discovery_metadata` ذخیره می‌شود (برای بهبود رتبه‌بندی)

### ۱۰.۵ — Allow-list منابع

- کاربر باید هر منبع را صریح تأیید کند (`is_user_authorized = true`).
- SuggestedEvent از منبع غیرمجاز ذخیره نمی‌شود (۴۰۳).
- کاربر می‌تواند هر منبع را در هر زمان قطع کند (`DELETE /sources/:id`).
- قطع منبع → حذف همهٔ `PENDING` و `SAVED_FOR_LATER` آن منبع.

---

## ۱۱. نظارت و دسترسی میان‌ماژولی

این بخش تعریف می‌کند که Discovery Service چگونه به سایر ماژول‌ها دسترسی
دارد و چگونه نظارت می‌کند. جزئیات کامل در سند جداگانه
[`Cross_Module_Oversight_v1.0.md`](./Cross_Module_Oversight_v1.0.md).

### ۱۱.۱ — دسترسی فقط-خواندن (Read Access)

| ماژول | دادهٔ خوانده‌شده | هدف |
|---|---|---|
| **Users** | `timezone`، `locale`، `preferences` | نرمال‌سازی زمان و زبان |
| **Calendar** | تقویم هفتهٔ آینده | تشخیص تداخل پیشنهاد |
| **Labels** | لیبل‌های کاربر | `label_match` در رتبه‌بندی |
| **Planning** | `GET /planning/patterns` | `time_fit_score` و `energy_fit_score` |
| **Planning** | `GET /planning/estimates` | تخمین مدت رفت‌وآمد |
| **Geo** | موقعیت تقریبی کاربر | `distance_score` |

### ۱۱.۲ — دسترسی نوشتاری (Write Access — فقط پس از تأیید کاربر)

| ماژول | دادهٔ نوشته‌شده | شرط |
|---|---|---|
| **Events** | ساخت Event | `POST /suggested/:id/accept` |
| **Calendar** | ساخت Calendar Entry | فقط پس از ساخت Event |
| **Tasks** | ساخت Preparation Tasks | `create_preparation_tasks: true` |
| **Notes** | ساخت Follow-up Note | `create_followup_note: true` |
| **Relations** | روابط EVENT_TO_TASK، EVENT_TO_NOTE | خودکار پس از ساخت |

### ۱۱.۳ — عدم دسترسی (Explicit Deny)

| ماژول | داده | دلیل |
|---|---|---|
| **Notes** | محتوای یادداشت‌ها | Privacy — حتی برای رتبه‌بندی |
| **Notes** | یادداشت‌های PRIVATE | Privacy-by-Design (ADR-006) |
| **Tasks** | عنوان/توضیحات وظایف | Privacy |
| **Auth** | رمز عبور، توکن | Security |
| **Users** | ایمیل، رمز | Security |

---

## ۱۲. فازبندی پیاده‌سازی

### P3.1 — Discovery Foundation

| قابلیت | توضیح |
|---|---|
| مدل داده | `suggested_events`، `discovery_sources`، `discovery_ingestion_logs` |
| Ingestion API | `POST /ingest`، `POST /ingest-batch` |
| User-Facing API | `GET /suggested`، `POST /accept`، `POST /reject`، `POST /save-for-later` |
| Source Management | `GET/POST/DELETE /sources` |
| Connector Framework | رابط + `custom_http` + `eventbrite` |
| Ranker | فرمول ۶ مؤلفه‌ای |
| Geofilter | بر اساس موقعیت کاربر |
| Deduplication | `ON CONFLICT` |
| تست | unit + e2e + probe + Playwright |

### P3.2 — Connector Expansion

| قابلیت | توضیح |
|---|---|
| `evand` Connector | همایش‌های ایران |
| `cinema_isman` Connector | سینماهای ایران |
| `telegram_channel` Connector | کانال‌های تخفیف/رویداد |
| Scheduler با BullMQ | fetch زمان‌بندی‌شده |
| AI Enhancement | خلاصه‌سازی توضیحات طولانی |
| Deduplication هوشمند | تشخیص رویداد مشابه بین منابع مختلف |

### P3.3 — AI Enhancement Layer

| قابلیت | توضیح |
|---|---|
| Conflict Prediction | هشدار «سه‌شنبه سنگین است» |
| Preparation Template | پیشنهاد Preparation Tasks بر اساس `event_type` |
| Energy Curve Learning | ترکیب با `GET /planning/patterns` |
| Semantic Match | تشبیه عنوان رویداد با علاقه‌مندی کاربر |

### P3.4 — Outbound Integration

| قابلیت | توضیح |
|---|---|
| `GET /calendar/export.ics` | صادرات iCalendar |
| Webhook subscriptions | رویدادهای `change_set.applied`، `event.confirmed` |
| OAuth 2.0 | برای سرویس‌های ثالث |
| CalDAV server | همگام‌سازی دوطرفه با تقویم گوگل/اپل |

---

## ۱۳. معیارهای موفقیت

| شاخص | هدف | نحوهٔ اندازه‌گیری |
|---|---|---|
| **Suggested Event Acceptance Rate** | > ۱۵٪ | `accepted / (accepted + rejected)` |
| **Discovery Coverage** | > ۵۰ رویداد/هفته برای کاربر فعال | شمارش `suggested_events` |
| **Deduplication Accuracy** | > ۹۵٪ | `deduplicated / (stored + deduplicated)` |
| **Geofilter Precision** | > ۹۰٪ | نظرسنجی کاربر |
| **Match Score Correlation** | همبستگی > ۰٫۶ با پذیرش | تحلیل آماری |
| **Ingestion Latency** | < ۲ ثانیه (p95) | متریک Prometheus |
| **Source Uptime** | > ۹۵٪ | `discovery_ingestion_logs.status` |

---

## ۱۴. ریسک‌ها و راهکارها

| ریسک | احتمال | اثر | راهکار |
|---|---|---|---|
| **Spam از منابع بیرونی** | بالا | متوسط | Rate limit + allow-list + spam detection |
| **کیفیت پایین دادهٔ منبع** | متوسط | بالا | Schema validation سخت‌گیرانه + rejection log |
| **مصرف API key منابع** | متوسط | متوسط | Cache + fetch دوره‌ای (نه on-demand) |
| **حریم خصوصی موقعیت** | پایین | حیاتی | موقعیت فقط در حافظه، هرگز ذخیره نمی‌شود |
| **رویداد منقضی‌شده** | متوسط | پایین | `expires_at` + cleanup خودکار |
| **تداخل با Privacy Service** | پایین | حیاتی | Privacy Service همیشه اول بررسی می‌شود |

---

## ۱۵. قاعده طلایی

> **کشف رویداد بدون تأیید کاربر، فقط یک پیشنهاد است — نه یک تعهد.**

Discovery Service هرگز به تقویم دست نمی‌زند. هرگز یادداشت کاربر را
نمی‌خواند. هرگز نمی‌داند کاربر چه وظایفی دارد. فقط کاندید می‌فرستد و
کاربر تصمیم می‌گیرد.

---

## ۱۶. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۱۰ | تدوین اولیه — معماری چهارلایه، مدل داده، API قرارداد، Connector framework، فازبندی P3.1–P3.4 |

---

## ۱۷. ارجاعات

### اسناد مرجع

- **Events Module v1.0** — مدل Origin، SuggestedEvent، چرخه عمر
- **System Architecture v1.0** — ADR-004/005/006/007، جریان Suggested Event
- **Planning Engine Module v1.0** — Context Engine، Adaptive Planning
- **Security Architecture v1.0** — Service Token، Rate Limiting
- **API Specification v1.0** — Events API، قراردادهای عمومی

### اسناد مرتبط در همین پوشه

- [`External_Integration_Architecture_v1.0.md`](./External_Integration_Architecture_v1.0.md) — معماری یکپارچگی دوطرفه (Inbound + Outbound)
- [`Cross_Module_Oversight_v1.0.md`](./Cross_Module_Oversight_v1.0.md) — نظارت و دسترسی میان‌ماژولی

---

*این سند به‌عنوان مرجع رسمی سرویس کشف یادآور شناخته می‌شود. پیاده‌سازی باید با این سند هم‌راستا باشد.*
