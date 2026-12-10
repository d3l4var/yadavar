# یادآور | YADAVAR

## External Integration Architecture

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده (آمادهٔ پیاده‌سازی — فاز P3)
**تاریخ تدوین:** ۲۰۲۶-۱۲-۱۰
**معماری مرجع:** System Architecture v1.0، API Specification v1.0، Security Architecture v1.0

---

## فهرست

۱. مأموریت سند و دامنه
۲. مدل یکپارچگی دوطرفه
۳. Inbound Gateway — ورودی از بیرون
۴. Outbound Gateway — خروجی به بیرون
۵. Webhook Subscriptions
۶. Calendar Export (iCalendar / CalDAV)
۷. Embeddable Widgets
۸. OAuth 2.0 برای سرویس‌های ثالث
۹. Service Token Management
۱۰. Rate Limiting چندلایه
۱۱. Audit & Observability
۱۲. فازبندی
۱۳. معیارهای موفقیت
۱۴. ریسک‌ها
۱۵. ارجاعات

---

## ۱. مأموریت سند و دامنه

### ۱.۱ — مأموریت

این سند معماری **یکپارچگی دوطرفه** یادآور با دنیای بیرونی را تعریف می‌کند:
چطور برنامه‌های ثالث می‌توانند به API یادآور دسترسی داشته باشند (Outbound)
و چطور سرویس‌های بیرونی می‌توانند داده به یادآور بفرستند (Inbound).

### ۱.۲ — دامنه

| در دامنه | خارج از دامنه |
|---|---|
| Service Token برای سرویس‌های بیرونی | احراز هویت کاربر نهایی (JWT) |
| Webhook subscriptions و delivery | Push notification به موبایل |
| Calendar Export (ICS، CalDAV) | Import از تقویم گوگل (فاز بعدی) |
| Embeddable Widgets (Quick Capture، Today) | رابط کاربری کامل یادآور |
| OAuth 2.0 برای سرویس‌های ثالث | SSO سازمانی |
| Rate Limiting چندلایه | — |

---

## ۲. مدل یکپارچگی دوطرفه

```
                    ┌─────────────────────────────┐
                    │      External World          │
                    │  (Apps, Bots, AI Services,   │
                    │   Calendar Apps, Widgets)    │
                    └──────────┬──────────────────┘
                               │
              ┌────────────────┼────────────────┐
              ↓                ↓                ↓
     ┌─────────────┐  ┌──────────────┐  ┌─────────────┐
     │  Inbound    │  │  Outbound    │  │  Webhook    │
     │  Gateway    │  │  Gateway     │  │  Delivery   │
     │             │  │              │  │             │
     │ POST /ingest│  │ GET /export  │  │ POST → URL  │
     │ (Service    │  │ .ics         │  │ ( HMAC      │
     │  Token)     │  │ Widgets      │  │  signed )   │
     └──────┬──────┘  └──────┬───────┘  └──────┬──────┘
            │                │                 │
            └────────────────┼─────────────────┘
                             ↓
              ┌──────────────────────────────┐
              │       API Gateway             │
              │  (Auth، Rate Limit، Routing)  │
              └──────────────┬───────────────┘
                             ↓
              ┌──────────────────────────────┐
              │    Application Services (11)  │
              └──────────────────────────────┘
```

---

## ۳. Inbound Gateway — ورودی از بیرون

### ۳.۱ — سناریوها

| منبع بیرونی | چه چیزی می‌فرستد | Endpoint |
|---|---|---|
| سرویس کشف رویداد ثالث | SuggestedEvent کاندید | `POST /events/suggested/ingest` |
| ربات تلگرام هوشمند | یادداشت/وظیفه از پیام | `POST /capture` (با user delegation) |
| افزونه مرورگر | Quick Capture از صفحه | `POST /capture` (با user JWT) |
| iOS Shortcuts | وظیفه از دستور صوتی | `POST /tasks` (با user JWT) |
| Email-to-Task gateway | وظیفه از ایمیل | `POST /capture` (با Service Token) |
| Home Assistant | موقعیت/حالت خانه | `POST /users/me/context` (فاز ۲) |

### ۳.۲ — دو نوع احراز هویت Inbound

#### الف) Service Token — برای سرویس‌ها

```
Authorization: Bearer <SERVICE_TOKEN>
X-Source-Id: <registered_source_id>
```

| ویژگی | توضیح |
|---|---|
| صادرکننده | یادآور (کاربر یا admin) |
| ذخیره‌سازی | هش SHA-256 در `service_tokens` |
| Scope | محدود به endpoint مشخص (مثلاً `events.suggested.ingest`) |
| Rotation | قابل بازتولید، باطل‌کردن فوری |
| انقضا | اختیاری (`expires_at`) |
| IP allow-list | اختیاری (`allowed_ips[]`) |

#### ب) User JWT Delegation — برای کلاینت‌های کاربر

```
Authorization: Bearer <USER_JWT>
```

کلاینت‌هایی که از طرف کاربر عمل می‌کنند (افزونه مرورگر، iOS Shortcuts) از
همان JWT کاربر استفاده می‌کنند. هیچ توکن خاصی نیاز نیست.

### ۳.۳ — جدول `service_tokens`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID FK | مالک توکن |
| `source_id` | VARCHAR(100) | شناسهٔ منبع |
| `token_hash` | VARCHAR(64) | SHA-256 توکن |
| `token_prefix` | VARCHAR(8) | ۸ کاراکتر اول (برای نمایش) |
| `scopes` | TEXT[] | آرایه scopeها |
| `allowed_ips` | INET[] | اختیاری |
| `expires_at` | TIMESTAMPTZ | اختیاری |
| `last_used_at` | TIMESTAMPTZ | |
| `created_at` | TIMESTAMPTZ | |
| `revoked_at` | TIMESTAMPTZ | |

### ۳.۴ — API مدیریت Service Token

#### POST /api/v1/integrations/tokens

ایجاد Service Token جدید.

**Request:**
```json
{
  "source_id": "my-telegram-bot",
  "name": "ربات تلگرام شخصی",
  "scopes": ["capture.write", "tasks.read"],
  "allowed_ips": ["203.0.113.50"],
  "expires_at": "2027-06-01T00:00:00Z"
}
```

**Response (201):**
```json
{
  "success": true,
  "data": {
    "token_id": "uuid",
    "token": "ydv_sk_<random_64_chars>",
    "token_prefix": "ydv_sk_aB",
    "source_id": "my-telegram-bot",
    "scopes": ["capture.write", "tasks.read"],
    "expires_at": "2027-06-01T00:00:00Z"
  }
}
```

> **نکته:** `token` فقط در این پاسخ نمایش داده می‌شود و دیگر هرگز قابل بازیابی نیست.

#### GET /api/v1/integrations/tokens

لیست توکن‌های فعال کاربر (بدون مقدار توکن).

#### DELETE /api/v1/integrations/tokens/:id

ابطال فوری یک توکن.

### ۳.۵ — Scopeهای تعریف‌شده

| Scope | دسترسی |
|---|---|
| `events.suggested.ingest` | فقط `POST /events/suggested/ingest` |
| `capture.write` | `POST /capture` و `POST /capture/brain-dump` |
| `tasks.read` | `GET /tasks`، `GET /tasks/next-actions` |
| `tasks.write` | `POST /tasks`، `PATCH /tasks/:id`، `POST /tasks/:id/complete` |
| `calendar.read` | `GET /calendar/entries`، `GET /calendar/summary` |
| `calendar.export` | `GET /calendar/export.ics` |
| `notes.read` | `GET /notes` (به‌جز PRIVATE) |
| `planning.read` | `GET /planning/*` |
| `webhooks.manage` | `POST/DELETE /webhooks` |

---

## ۴. Outbound Gateway — خروجی به بیرون

### ۴.۱ — سناریوها

| مصرف‌کننده بیرونی | چه چیزی از یادآور می‌گیرد | روش |
|---|---|---|
| تقویم گوگل/اپل | ICS feed | `GET /calendar/export.ics` |
| دستیار صوتی | Next Action، Daily Review | REST API با user JWT |
| Apple Watch | کارت Today | REST API با user JWT |
| Email digest | خلاصه روزانه | Webhook → Email service |
| Home Assistant | وضعیت روز | Webhook |
| Dashboard خارجی | آمار رفتار | REST API با `planning.read` |

### ۴.۲ — Calendar Export

#### GET /api/v1/calendar/export.ics

صادرات کامل تقویم کاربر به فرمت iCalendar (RFC 5545).

**احراز هویت:** User JWT یا Service Token با scope `calendar.export`.

**Query Parameters:**
- `from` (date) — پیش‌فرض: امروز
- `to` (date) — پیش‌فرض: ۹۰ روز آینده
- `include_tentative` (boolean) — پیش‌فرض: true

**Response:**
```
Content-Type: text/calendar; charset=utf-8
Content-Disposition: attachment; filename="yadavar.ics"

BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Yadavar//Calendar//FA
X-WR-CALNAME:یادآور
X-WR-TIMEZONE:Asia/Tehran
BEGIN:VEVENT
UID:evt-uuid@yadavar.app
DTSTAMP:20261210T100000Z
DTSTART:20261215T163000Z
DTEND:20261215T173000Z
SUMMARY:جلسه با تأمین‌کننده
LOCATION:دفتر
STATUS:CONFIRMED
END:VEVENT
...
END:VCALENDAR
```

**تقویم اشتراکی (Feed URL):**

برای اشتراک فقط-خواندنی بدون JWT:

```
GET /api/v1/calendar/feed.ics?token=<FEED_TOKEN>
```

`FEED_TOKEN` یک توکن بلندمدت است که کاربر در Settings تولید می‌کند.
این توکن فقط به تقویم فقط-خواندنی دسترسی دارد و قابل ابطال است.

#### CalDAV Server (فاز P3.4)

```
CALDAV URL: https://yadavar.example/caldav/principals/<user>/
```

پشتیبانی از:
- `PROPFIND`، `REPORT`، `GET`، `PUT`، `DELETE`
- همگام‌سازی دوطرفه با تقویم گوگل، اپل، مایکروسافت

### ۴.۳ — Embeddable Widgets

#### Quick Capture Widget

یک دکمه شناور (`Ctrl+K` یا floating button) که در هر اپ وب قابل جاسازی است.

```html
<script src="https://yadavar.example/widgets/quick-capture.js"
        data-token="<USER_JWT_OR_FEED_TOKEN>"
        async>
</script>
```

#### Today Widget

ویجت صفحهٔ اول موبایل با ۳ کار مهم امروز.

```html
<iframe src="https://yadavar.example/widgets/today?token=<FEED_TOKEN>"
        width="320" height="200"
        frameborder="0">
</iframe>
```

#### Next Action Card

کارت شناور برای دستیارهای صوتی یا داشبوردها.

```html
<iframe src="https://yadavar.example/widgets/next-action?token=<FEED_TOKEN>"
        width="400" height="120"
        frameborder="0">
</iframe>
```

---

## ۵. Webhook Subscriptions

### ۵.۱ — مدل

کاربر یک URL ثبت می‌کند. یادآور هنگام رخدادهای مشخص، یک POST با payload
امضا‌شده (HMAC-SHA256) به آن URL می‌فرستد.

### ۵.۲ — رویدادهای قابل اشتراک

| Event | توضیح | Payload |
|---|---|---|
| `task.created` | وظیفه ساخته شد | `{ task_id, title, status }` |
| `task.completed` | وظیفه تکمیل شد | `{ task_id, completed_at }` |
| `task.started` | وظیفه شروع شد | `{ task_id, started_at }` |
| `note.created` | یادداشت ساخته شد | `{ note_id, template_type }` |
| `note.converted_to_task` | یادداشت به تسک تبدیل شد | `{ note_id, task_id }` |
| `event.confirmed` | رویداد تأیید شد | `{ event_id, start_at }` |
| `event.suggested` | پیشنهاد جدید رسید | `{ suggested_event_id, match_score }` |
| `change_set.proposed` | Change Set پیشنهاد شد | `{ change_set_id, status }` |
| `change_set.applied` | Change Set اعمال شد | `{ change_set_id, applied_at }` |
| `disruption.detected` | اختلال تشخیص داده شد | `{ disruption_type, severity }` |
| `daily_review.ready` | مرور روزانه آماده است | `{ date, open_count, overdue_count }` |

### ۵.۳ — API

#### POST /api/v1/integrations/webhooks

ثبت یک subscription جدید.

**Request:**
```json
{
  "url": "https://my-home-assistant.local/yadavar-hook",
  "events": ["task.completed", "disruption.detected", "daily_review.ready"],
  "secret": "my-webhook-secret-for-hmac"
}
```

**Response (201):**
```json
{
  "success": true,
  "data": {
    "webhook_id": "uuid",
    "url": "https://my-home-assistant.local/yadavar-hook",
    "events": ["task.completed", "disruption.detected", "daily_review.ready"],
    "is_active": true
  }
}
```

#### GET /api/v1/integrations/webhooks

لیست subscriptionهای کاربر.

#### DELETE /api/v1/integrations/webhooks/:id

حذف یک subscription.

#### POST /api/v1/integrations/webhooks/:id/test

ارسال یک رویداد تستی.

### ۵.۴ — Delivery

```http
POST <subscriber_url> HTTP/1.1
Content-Type: application/json
X-Yadavar-Event: task.completed
X-Yadavar-Delivery: <delivery_uuid>
X-Yadavar-Signature: sha256=<hex_hmac>
User-Agent: Yadavar-Webhook/1.0

{
  "event": "task.completed",
  "delivery_id": "uuid",
  "timestamp": "2026-12-10T10:30:00Z",
  "data": {
    "task_id": "uuid",
    "title": "تماس با تأمین‌کننده",
    "completed_at": "2026-12-10T10:30:00Z"
  }
}
```

### ۵.۵ — امضای HMAC

```typescript
const payload = JSON.stringify(webhookPayload);
const signature = crypto
  .createHmac('sha256', secret)
  .update(payload)
  .digest('hex');

headers['X-Yadavar-Signature'] = `sha256=${signature}`;
```

گیرنده باید امضا را تأیید کند:
```typescript
const expected = `sha256=${
  crypto.createHmac('sha256', secret).update(body).digest('hex')
}`;
if (signature !== expected) return res.status(401).send('Invalid signature');
```

### ۵.۶ — Retry Policy

| تلاش | تأخیر |
|---|---|
| ۱ | فوری |
| ۲ | ۳۰ ثانیه |
| ۳ | ۲ دقیقه |
| ۴ | ۱۰ دقیقه |
| ۵ | ۱ ساعت |

پس از ۵ تلاش ناموفق، webhook به‌صورت خودکار غیرفعال می‌شود و کاربر
از طریق اعلان مطلع می‌گردد.

### ۵.۷ — جدول `webhook_subscriptions`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID FK | |
| `url` | TEXT | URL مقصد |
| `events` | TEXT[] | آرایه رویدادها |
| `secret_hash` | VARCHAR(64) | هش secret |
| `is_active` | BOOLEAN | |
| `failure_count` | INTEGER | شمارش متوالی ناموفق |
| `last_delivery_at` | TIMESTAMPTZ | |
| `last_status` | SMALLINT | آخرین HTTP status |
| `created_at` | TIMESTAMPTZ | |

### ۵.۸ — جدول `webhook_deliveries`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | UUID PK | |
| `subscription_id` | UUID FK | |
| `event_type` | VARCHAR(50) | |
| `payload` | JSONB | |
| `attempt` | SMALLINT | شماره تلاش (۱-۵) |
| `status` | ENUM | PENDING / DELIVERED / FAILED |
| `response_status` | SMALLINT | HTTP status مقصد |
| `delivered_at` | TIMESTAMPTZ | |
| `next_retry_at` | TIMESTAMPTZ | |

---

## ۶. OAuth 2.0 برای سرویس‌های ثالث (فاز P3.4)

### ۶.۱ — جریان Authorization Code

```
Third-Party App → Redirect to Yadavar Auth
   ↓
User logs in + approves scope
   ↓
Redirect back with code
   ↓
Third-Party exchanges code for access_token + refresh_token
   ↓
Third-Party calls API with access_token
```

### ۶.۲ — Endpoints

| Endpoint | توضیح |
|---|---|
| `GET /oauth/authorize` | صفحهٔ تأیید کاربر |
| `POST /oauth/token` | تبادل code → token / refresh → token |
| `POST /oauth/revoke` | ابطال توکن |

### ۶.۳ — Client Registration

```
POST /api/v1/integrations/oauth/clients
{
  "name": "My Dashboard App",
  "redirect_uris": ["https://myapp.example/callback"],
  "scopes": ["tasks.read", "calendar.read", "planning.read"]
}
```

---

## ۷. Rate Limiting چندلایه

### ۷.۱ — لایه‌ها

| لایه | محدوده | سقف |
|---|---|---|
| Global | کل API | ۱۰٬۰۰۰ req/min per IP |
| Per-User (JWT) | per user | ۱۰۰ req/min، ۵۰۰۰ req/hour |
| Per-Service-Token | per token | `rate_limit_per_hour` منبع |
| Per-Endpoint | per route | طبق API Spec §۱۷ |
| Per-Source (Inbound) | per source_id | ۱۰۰ req/hour (پیش‌فرض) |

### ۷.۲ — Storage

| روش | فاز |
|---|---|
| In-memory (پروسه) | MVP (فعلی) |
| Redis | فاز P3.1 |
| Redis Cluster | فاز ۴ |

> **نکته:** انتقال به Redis در P3.1 الزامی است، چون Inbound Gateway با
> چند نمونه از API کار می‌کند و rate limit درون‌حافظه‌ای نادرست می‌شود.

---

## ۸. Audit & Observability

### ۸.۱ — Audit Log

هر فراخوانی Inbound و هر delivery Outbound در لاگ ثبت می‌شود:

```json
{
  "timestamp": "2026-12-10T10:30:00Z",
  "direction": "inbound",
  "source_id": "cinema-fars-ehsan",
  "endpoint": "POST /events/suggested/ingest",
  "status": 201,
  "latency_ms": 45,
  "ip": "203.0.113.50",
  "user_id": "uuid"
}
```

### ۸.۲ — Metrics (Prometheus)

| Metric | توضیح |
|---|---|
| `yadavar_inbound_requests_total{source_id, endpoint, status}` | شمارش Inbound |
| `yadavar_inbound_latency_seconds{endpoint}` | تأخیر Inbound |
| `yadavar_webhook_deliveries_total{event, status}` | شمارش Webhook |
| `yadavar_webhook_retry_total{event, attempt}` | شمارش retry |
| `yadavar_service_token_active` | تعداد توکن فعال |
| `yadavar_ics_export_total` | شمارش ICS export |

### ۸.۳ — Health Checks

```
GET /api/v1/integrations/health
```

```json
{
  "success": true,
  "data": {
    "inbound_gateway": "healthy",
    "outbound_gateway": "healthy",
    "webhook_dispatcher": "healthy",
    "redis": "connected",
    "queue_depth": 0
  }
}
```

---

## ۹. فازبندی

### P3.1 — Foundation

- Service Token management (CRUD)
- `POST /events/suggested/ingest` (از Discovery Service spec)
- Calendar Export (`GET /calendar/export.ics` + feed token)
- Redis-based rate limiting
- Audit log

### P3.2 — Webhooks

- Webhook subscription CRUD
- Event emission برای ۶ رویداد اصلی
- HMAC signing + retry policy
- Webhook delivery dashboard در Settings

### P3.3 — Widgets & Delegation

- Quick Capture Widget (embeddable)
- Today Widget
- Next Action Card
- iOS Shortcuts guide
- Telegram Bot template (open-source)

### P3.4 — OAuth & CalDAV

- OAuth 2.0 Authorization Code flow
- Client registration UI
- CalDAV server
- Two-way Google Calendar sync

---

## ۱۰. معیارهای موفقیت

| شاخص | هدف |
|---|---|
| **Inbound Latency (p95)** | < ۵۰۰ms |
| **Webhook Delivery Rate** | > ۹۹٪ در ۳ تلاش |
| **Webhook Delivery Latency** | < ۵ ثانیه |
| **ICS Generation Time** | < ۲ ثانیه (۹۰ روز) |
| **Service Token Validation** | < ۱۰ms |
| **Audit Log Coverage** | ۱۰۰٪ Inbound + Outbound |

---

## ۱۱. ریسک‌ها

| ریسک | راهکار |
|---|---|
| **توکن نشت‌کرده** | Rotation فوری + IP allow-list + audit |
| **Webhook spam به مقصد** | Rate limit per subscription + disable on 5 failures |
| **ICS leak** | Feed token قابل ابطال + فقط-خواندنی |
| **OAuth scope creep** | کاربر در Settings scopeها را می‌بیند و می‌تواند ابطال کند |
| **Redis down** | Fallback به in-memory با هشدار |

---

## ۱۲. ارجاعات

### اسناد مرجع

- **API Specification v1.0** (§۱۷: Rate Limiting، §۱۸: Webhooks)
- **Security Architecture v1.0** (§: Service Token، Audit)
- **System Architecture v1.0** (§۳.۱: API Gateway)
- **Discovery Service Specification v1.0** — Inbound ingestion جزئیات

### اسناد مرتبط

- [`Cross_Module_Oversight_v1.0.md`](./Cross_Module_Oversight_v1.0.md) — نظارت میان‌ماژولی

---

*این سند به‌عنوان مرجع رسمی یکپارچگی خارجی یادآور شناخته می‌شود.*
