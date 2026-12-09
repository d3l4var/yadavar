# یادآور | YADAVAR

## API Specification

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹
**معماری مرجع:** System Architecture v1.0، Data Model v1.0، Module Specifications v1.0

---

## فهرست

۱. مأموریت سند
۲. اصول طراحی API
۳. معماری API
۴. احراز هویت و مجوز
۵. قراردادهای عمومی
۶. Calendar API
۷. Tasks API
۸. Notes API
۹. Events API
۱۰. Labels API
۱۱. Relations API
۱۲. Planning Engine API
۱۳. Notifications API
۱۴. Quick Capture API
۱۵. خطاها و کدهای وضعیت
۱۶. Pagination و فیلتر
۱۷. Rate Limiting
۱۸. Webhooks (فاز بعدی)
۱۹. نسخه‌بندی API
۲۰. تاریخچه نسخه‌ها
۲۱. ارجاعات

---

## ۱. مأموریت سند

### ۱.۱ — مأموریت

این سند API یادآور را تعریف می‌کند: endpoint‌ها، request/response‌ها، احراز هویت، قراردادها و الگوهای طراحی.

### ۱.۲ — دامنه

- REST API (اصلی)
- WebSocket (برای Realtime — فاز دوم)
- GraphQL (اختیاری — فاز بعدی)

### ۱.۳ — مرجع

این سند مبتنی بر:
- System Architecture v1.0 (معماری سرویس‌ها)
- Data Model v1.0 (موجودیت‌ها و روابط)
- Module Specifications v1.0 (رفتار ماژول‌ها)

---

## ۲. اصول طراحی API

### ۲.۱ — اصول کلی

| اصل | توضیح |
|---|---|
| **RESTful** | پیروی از اصول REST |
| **Resource-Oriented** | API حول منابع (resources) طراحی شده |
| **Stateless** | هر request مستقل است |
| **Consistent Naming** | نام‌گذاری یکدست |
| **Versioned** | نسخه‌بندی در URL (`/api/v1/`) |
| **Documented** | هر endpoint با OpenAPI/Swagger مستند |
| **Typed** | TypeScript types یا JSON Schema |
| **Error-Consistent** | فرمت خطا یکدست |

### ۲.۱ — اصول خاص یادآور

| اصل | منبع |
|---|---|
| **Transactional Changes** | تغییرات Calendar باید atomic باشند (Calendar v1.0) |
| **Change Set Pattern** | Planning Engine از طریق Change Set کار می‌کند (Planning Engine v1.0) |
| **Privacy-Aware** | API باید privacy_level را در Notes رعایت کند (Notes v1.0) |
| **Quick Capture Everywhere** | Quick Capture از هر نقطه قابل دسترسی است (Notes v1.0) |
| **Autonomy Gateway** | تغییرات خودکار vs تأیید کاربر (Planning Engine v1.0) |

### ۲.۲ — قراردادهای نام‌گذاری

| قرارداد | مثال |
|---|---|
| **URL** | `/api/v1/tasks`، `/api/v1/calendar/entries` |
| **Resource** | جمع (tasks، notes، events) |
| **Actions** | `/api/v1/tasks/{id}/complete` |
| **Query Params** | `?status=ready&context=home` |
| **Fields** | snake_case (`created_at`، `user_id`) |

---

## ۳. معماری API

### ۳.۱ — نمای کلی

```
Client
  ↓
API Gateway (Auth، Rate Limit، Routing)
  ↓
Service (Calendar/Tasks/Notes/Events/Labels/...)
  ↓
Database
```

### ۳.۲ — سرویس‌های API

| سرویس | Base URL | توضیح |
|---|---|---|
| **Calendar** | `/api/v1/calendar` | مدیریت تقویم و Calendar Entry |
| **Tasks** | `/api/v1/tasks` | مدیریت وظایف |
| **Notes** | `/api/v1/notes` | مدیریت یادداشت‌ها |
| **Events** | `/api/v1/events` | مدیریت رویدادها |
| **Labels** | `/api/v1/labels` | سرویس سراسری لیبل |
| **Relations** | `/api/v1/relations` | روابط میان‌موجودیت‌ها |
| **Planning** | `/api/v1/planning` | Planning Engine |
| **Notifications** | `/api/v1/notifications` | یادآوری‌ها و اعلان‌ها |
| **Quick Capture** | `/api/v1/capture` | ثبت سریع از هر نقطه |
| **Users** | `/api/v1/users` | مدیریت کاربر و تنظیمات |
| **Auth** | `/api/v1/auth` | احراز هویت |

**نگاشت به سرویس‌های معماری** (System Architecture v1.0 §۵-§۷):

| سرویس API | سرویس معماری | نکته |
|---|---|---|
| Calendar | Calendar Service (§۶.۱) | |
| Tasks | Task Service (§۶.۲) | |
| Notes | Notes Service (§۶.۳) | |
| Events | Events Service (§۶.۴) | |
| Labels | Labels Service (§۷) | سرویس سراسری |
| Relations | Relations Service (§۷، ADR-007) | سرویس سراسری |
| Planning | Planning Engine (§۷) | Change Set + Autonomy Gateway |
| Notifications | Notification Service (§۷) | |
| Quick Capture | بخشی از Notes Service (§۶.۳) | با endpoint مستقل `/capture` |
| Users | مدیریت کاربر — لایه احراز هویت و امنیت (§۱۱) | |
| Auth | API Gateway + Authentication (§۳.۲، §۱۱) | |

سرویس‌های داخلی **Privacy Service** و **AI Service** بدون API عمومی مستقیم‌اند؛ اثر آن‌ها در کدهای خطا (`PRIVACY_VIOLATION`، `AUTONOMY_VIOLATION`) و محدودیت‌های Planning ظاهر می‌شود.

### ۳.۳ — فرمت Request/Response

| مورد | فرمت |
|---|---|
| **Request Body** | JSON |
| **Response Body** | JSON |
| **Encoding** | UTF-8 |
| **Date Format** | ISO 8601 (`2026-12-09T10:30:00Z`) |
| **IDs** | UUID v4 |
| **Pagination** | Cursor-based (برای مجموعه‌های بزرگ) |

---

## ۴. احراز هویت و مجوز

### ۴.۱ — احراز هویت

| نوع | کاربرد |
|---|---|
| **Bearer Token (JWT)** | احراز هویت کاربران |
| **Service Token** | احراز هویت سرویس‌های داخلی |
| **OAuth 2.0** | ورود با Google/Apple (فاز دوم) |

### ۴.۲ — Header احراز هویت

```
Authorization: Bearer <JWT_TOKEN>
```

### ۴.۳ — scopes مجوز

| Scope | دسترسی |
|---|---|
| `read` | خواندن داده‌های کاربر |
| `write` | ایجاد/ویرایش داده‌های کاربر |
| `planning` | استفاده از Planning Engine |
| `notifications` | مدیریت یادآوری‌ها |
| `admin` | مدیریت حساب (تنظیمات، حریم خصوصی) |

### ۴.۴ — نمونه Auth Flow

```
POST /api/v1/auth/login
  Body: { "email": "...", "password": "..." }
  Response: { "access_token": "...", "refresh_token": "..." }

POST /api/v1/auth/refresh
  Body: { "refresh_token": "..." }
  Response: { "access_token": "..." }

POST /api/v1/auth/logout
  ابطال refresh_token جاری — نشست خاتمه می‌یابد

GET /api/v1/auth/me
  میان‌بر کلاینت برای پروفایل جاری — منبع اصلی: GET /api/v1/users/me
```

### ۴.۵ — سایر Endpoints احراز هویت

#### POST /api/v1/auth/logout

خروج و ابطال refresh_token جاری. پاسخ: `204 No Content`.

#### GET /api/v1/auth/me

پروفایل کاربر جاری — میان‌بر کلاینت (همان پاسخ `GET /api/v1/users/me`).

### ۴.۶ — Users API (مدیریت کاربر)

#### GET /api/v1/users/me

پروفایل کاربر جاری (منبع اصلی سرویس Users — جدول ۳.۲).

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "email": "user@example.com",
    "display_name": "...",
    "timezone": "Asia/Tehran",
    "locale": "fa",
    "preferences": { }
  }
}
```

#### PATCH /api/v1/users/me

به‌روزرسانی بخشی از پروفایل؛ همه فیلدها اختیاری: `display_name`، `timezone`، `locale`، `preferences`.

---

## ۵. قراردادهای عمومی

### ۵.۱ — فرمت Response استاندارد

#### موفقیت

```json
{
  "success": true,
  "data": { ... },
  "meta": {
    "pagination": {
      "cursor": "base64cursor",
      "has_more": true
    }
  }
}
```

#### خطا

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Title is required",
    "details": { ... }
  }
}
```

### ۵.۲ — کدهای وضعیت HTTP

| کد | معنا | کاربرد |
|---|---|---|
| 200 | OK | موفقیت در GET، PUT، PATCH |
| 201 | Created | موفقیت در POST |
| 204 | No Content | موفقیت در DELETE |
| 400 | Bad Request | خطای اعتبارسنجی |
| 401 | Unauthorized | احراز هویت نشده |
| 403 | Forbidden | عدم مجوز |
| 404 | Not Found | منبع یافت نشد |
| 409 | Conflict | تداخل (مثلاً تداخل زمانی) |
| 422 | Unprocessable Entity | خطای منطق کسب‌وکار |
| 429 | Too Many Requests | Rate limit |
| 500 | Internal Server Error | خطای سرور |

### ۵.۳ — Pagination

| پارامتر | توضیح |
|---|---|
| `limit` | تعداد آیتم‌ها (پیش‌فرض: ۲۰، حداکثر: ۱۰۰) |
| `cursor` | نشانگر برای صفحه بعدی |
| `sort` | مرتب‌سازی (مثلاً `-created_at` برای نزولی) |

### ۵.۴ — فیلتر

| پارامتر | توضیح |
|---|---|
| `status` | فیلتر بر اساس status |
| `label_id` | فیلتر بر اساس لیبل |
| `context` | فیلتر بر اساس context |
| `start_date`، `end_date` | فیلتر زمانی |

---

## ۶. Calendar API

### ۶.۱ — Calendar Entries

#### GET /api/v1/calendar/entries

لیست Calendar Entry‌ها با فیلتر.

**Query Parameters:**
- `calendar_id` (UUID) — فیلتر بر اساس تقویم
- `entry_type` (enum) — FIXED_COMMITMENT / FLEXIBLE_ACTIVITY / PROTECTED_TIME / SHARED_COMMITMENT
- `start_date`، `end_date` (ISO 8601) — فیلتر زمانی
- `label_id` (UUID) — فیلتر بر اساس لیبل

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "calendar_id": "uuid",
      "entry_type": "FLEXIBLE_ACTIVITY",
      "title": "مطالعه",
      "description": "...",
      "start_at": "2026-12-09T10:00:00Z",
      "end_at": "2026-12-09T11:00:00Z",
      "all_day": false,
      "location": null,
      "source_entity_type": "TASK",
      "source_entity_id": "uuid",
      "origin": "user",
      "labels": [...]
    }
  ]
}
```

#### POST /api/v1/calendar/entries

ایجاد Calendar Entry جدید.

**Request:**
```json
{
  "calendar_id": "uuid",
  "entry_type": "FIXED_COMMITMENT",
  "title": "جلسه با تیم",
  "start_at": "2026-12-09T14:00:00Z",
  "end_at": "2026-12-09T15:00:00Z",
  "location": "دفتر",
  "label_ids": ["uuid1", "uuid2"]
}
```

#### GET /api/v1/calendar/entries/{id}

دریافت یک Calendar Entry.

#### PATCH /api/v1/calendar/entries/{id}

ویرایش Calendar Entry.

> **نکته:** برای تغییر `entry_type` FIXED_COMMITMENT، تأیید کاربر الزامی است (درخواست با `requires_confirmation: true`).

#### DELETE /api/v1/calendar/entries/{id}

حذف نرم (soft delete).

### ۶.۲ — Planning Profiles

#### GET /api/v1/calendar/planning-profiles

لیست پروفایل‌های برنامه‌ریزی کاربر.

#### POST /api/v1/calendar/planning-profiles

ایجاد پروفایل جدید.

**Request:**
```json
{
  "name": "Flexible Structure",
  "methods": [
    { "type": "TIME_BLOCKING", "is_enabled": true, "configuration": {} },
    { "type": "MIT", "is_enabled": true },
    { "type": "FLEXIBLE", "is_enabled": true }
  ],
  "rules": [
    { "rule_type": "FIXED_NON_MOVABLE", "rule_value": {} },
    { "rule_type": "DAILY_FLOATING", "rule_value": {} }
  ],
  "autonomy_policies": [
    { "change_type": "FLOATING_MOVE", "autonomy_level": "AUTO" },
    { "change_type": "FIXED_CHANGE", "autonomy_level": "USER_APPROVAL" }
  ]
}
```

#### PATCH /api/v1/calendar/planning-profiles/{id}

> **نکته:** تغییر سبک اصلی پروفایل، یک نسخه جدید ایجاد می‌کند (Planning Engine v1.0).

### ۶.۳ — Schedule History

#### GET /api/v1/calendar/entries/{id}/history

دریافت تاریخچه تغییرات یک Calendar Entry.

### ۶.۴ — Recurrence Patterns

#### POST /api/v1/calendar/recurrence-patterns

ایجاد الگوی تکرار.

**Request:**
```json
{
  "pattern_type": "WEEKLY",
  "rule": {
    "frequency": 1,
    "days_of_week": [1, 3, 5],
    "start_date": "2026-12-09"
  }
}
```

---

## ۷. Tasks API

### ۷.۱ — Tasks

#### GET /api/v1/tasks

لیست وظایف با فیلتر.

**Query Parameters:**
- `status` (enum) — INBOX / READY / SCHEDULED / IN_PROGRESS / COMPLETED / BLOCKED / STUCK
- `context` (string) — فیلتر بر اساس context (مثلاً "home")
- `label_id` (UUID)
- `parent_task_id` (UUID) — زیر‌وظایف
- `due_before`، `due_after` (ISO 8601)
- `energy_level` (enum) — LOW / MEDIUM / HIGH
- `is_quick_win` (boolean) — وظایف زیر ۲ دقیقه

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "title": "تماس با تأمین‌کننده",
      "description": "...",
      "status": "READY",
      "user_priority": "HIGH",
      "system_ranking": 8.5,
      "execution_readiness": 0.85,
      "estimated_duration_minutes": 30,
      "due_date": "2026-12-10T23:59:59Z",
      "scheduled_slot_id": null,
      "energy_level": "MEDIUM",
      "context": "work",
      "parent_task_id": null,
      "is_recurring": false,
      "labels": [...],
      "subtasks": [...],
      "progress_steps": [
        { "step_number": 1, "title": "...", "is_completed": true }
      ]
    }
  ]
}
```

#### POST /api/v1/tasks

> **قاعده طلایی Quick Capture:** ثبت اولیه فقط با `title` مجاز است. سایر فیلدها اختیاری هستند.

**Request (Minimal - Quick Capture):**
```json
{
  "title": "تماس با تأمین‌کننده"
}
```

**Request (Full):**
```json
{
  "title": "تماس با تأمین‌کننده",
  "description": "...",
  "user_priority": "HIGH",
  "estimated_duration_minutes": 30,
  "due_date": "2026-12-10T23:59:59Z",
  "energy_level": "MEDIUM",
  "context": "work",
  "label_ids": ["uuid1"]
}
```

#### GET /api/v1/tasks/{id}

#### PATCH /api/v1/tasks/{id}

> **نکته:** `status` و `scheduled_slot_id` مستقل هستند. تغییر یکی دیگری را تغییر نمی‌دهد.

#### DELETE /api/v1/tasks/{id}

حذف نرم.

### ۷.۲ — Task Actions

#### POST /api/v1/tasks/{id}/complete

علامت‌گذاری تسک به‌عنوان تکمیل‌شده.

#### POST /api/v1/tasks/{id}/start

شروع تسک (status → IN_PROGRESS).

#### POST /api/v1/tasks/{id}/schedule

زمان‌بندی تسک (ایجاد Calendar Entry).

**Request:**
```json
{
  "calendar_id": "uuid",
  "start_at": "2026-12-09T10:00:00Z",
  "end_at": "2026-12-09T10:30:00Z"
}
```

#### POST /api/v1/tasks/{id}/breakdown

شکستن تسک به زیر‌وظایف (با پیشنهاد هوشمند در فاز دوم).

**Request:**
```json
{
  "mode": "manual",
  "subtasks": [
    { "title": "تحقیق بازار" },
    { "title": "شناسایی رقبا" }
  ]
}
```

**Request (AI-Suggested - فاز دوم):**
```json
{
  "mode": "ai_suggested"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "proposed_subtasks": [
      { "title": "تحقیق بازار", "estimated_duration_minutes": 60 },
      { "title": "شناسایی رقبا", "estimated_duration_minutes": 30 }
    ]
  }
}
```

> **قاعده:** کاربر باید پیشنهاد AI را تأیید کند.

### ۷.۳ — Subtasks

#### GET /api/v1/tasks/{id}/subtasks

#### POST /api/v1/tasks/{id}/subtasks

### ۷.۴ — Progress Steps

#### POST /api/v1/tasks/{id}/progress-steps

#### PATCH /api/v1/tasks/{id}/progress-steps/{step_id}

```json
{
  "is_completed": true
}
```

> **قاعده:** درصد پیشرفت در response محاسبه و نمایش داده نمی‌شود — فقط `completed_steps` و `total_steps`.

### ۷.۵ — Next Actions (Context-filtered)

#### GET /api/v1/tasks/next-actions

**Query Parameters:**
- `context` (string) — "home" / "work" / "outside"
- `energy_level` (enum)
- `limit` (int)

**Response:**
```json
{
  "success": true,
  "data": {
    "context": "home",
    "energy_level": "MEDIUM",
    "next_actions": [
      { "id": "uuid", "title": "...", "execution_readiness": 0.9 }
    ]
  }
}
```

### ۷.۶ — Quick Wins

#### GET /api/v1/tasks/quick-wins

وظایف با `estimated_duration_minutes < 2`.

### ۷.۷ — Task Initiation Assist (F08 — فاز ۲)

#### GET /api/v1/tasks/{id}/start-assist

وقتی تسک Stuck است یا مدت‌ها شروع نشده: گام اول کوچک، نسخه کوچک‌تر و مدت تخمینی گام اول پیشنهاد می‌شود (اصل P7 — رسیدن به اقدام).

**Response:**
```json
{
  "success": true,
  "data": {
    "task_id": "uuid",
    "first_step": "فقط فایل‌های هزینه را باز کن",
    "smaller_version": "به‌جای کل گزارش، فقط بخش اول",
    "estimated_first_step_minutes": 10
  }
}
```

#### GET /api/v1/tasks/{id}/continue-assist

وقتی کاربر به تسک In Progress برمی‌گردد: آخرین گام انجام‌شده، گام بعدی و زمان تخمینی باقی‌مانده («کجا بودم؟»). رفع کال‌بک بدون هزینه شناختی.

**Response:**
```json
{
  "success": true,
  "data": {
    "task_id": "uuid",
    "last_completed_step": "وارد کردن ۳ هزینه اول",
    "next_step": "حالا هزینه چهارم را وارد کن",
    "estimated_remaining_minutes": 20
  }
}
```

---

## ۸. Notes API

### ۸.۱ — Notes

#### GET /api/v1/notes

**Query Parameters:**
- `template_type` (enum)
- `folder_id` (UUID)
- `label_id` (UUID)
- `privacy_level` (enum) — PUBLIC / STANDARD / PRIVATE
- `search` (string) — جست‌وجوی متنی
- `archived` (boolean)

#### POST /api/v1/notes

> **قاعده طلایی Quick Capture:** فقط `content` الزامی است. `title` اختیاری است (سیستم از اولین خط استخراج می‌کند).

**Request (Minimal):**
```json
{
  "content": "ایده جدید برای پروژه..."
}
```

**Request (Full):**
```json
{
  "title": "ایده پروژه",
  "content": "...",
  "template_type": "IDEA",
  "folder_id": "uuid",
  "privacy_level": "PUBLIC",
  "label_ids": ["uuid1"]
}
```

#### GET /api/v1/notes/{id}

#### PATCH /api/v1/notes/{id}

> **نکته:** تغییر `privacy_level` مجاز است، اما اگر به `PRIVATE` تغییر کند، `note_ai_analysis` مربوطه حذف می‌شود.

#### DELETE /api/v1/notes/{id}

حذف نرم (archived_at).

### ۸.۲ — Note Actions

#### POST /api/v1/notes/{id}/convert-to-task

تبدیل یادداشت به تسک.

**Request:**
```json
{
  "selected_text": "باید با تأمین‌کننده تماس بگیرم",
  "title": "تماس با تأمین‌کننده"
}
```

#### POST /api/v1/notes/{id}/convert-and-schedule

تبدیل به تسک و زمان‌بندی در یک حرکت (Convert & Schedule).

**Request:**
```json
{
  "task_title": "...",
  "calendar_id": "uuid",
  "start_at": "2026-12-09T10:00:00Z",
  "end_at": "2026-12-09T10:30:00Z"
}
```

### ۸.۳ — Note Folders

#### GET /api/v1/notes/folders

#### POST /api/v1/notes/folders

### ۸.۴ — Attachments

#### POST /api/v1/notes/{id}/attachments

آپلود فایل پیوست (multipart/form-data).

#### GET /api/v1/notes/{id}/attachments

#### DELETE /api/v1/attachments/{id}

### ۸.۵ — Note Links

#### POST /api/v1/notes/{id}/links

ایجاد ارتباط Note-to-Note.

### ۸.۶ — Search

#### GET /api/v1/notes/search

**Query:**
- `q` (string) — عبارت جست‌وجو
- `semantic` (boolean) — جست‌وجوی معنایی (فاز دوم، با confidence)

**Response (Semantic - فاز دوم):**
```json
{
  "success": true,
  "data": [
    {
      "note_id": "uuid",
      "title": "...",
      "snippet": "...",
      "confidence": 0.85
    }
  ]
}
```

### ۸.۷ — Daily Note (F15)

#### GET /api/v1/notes/daily/{date}

Daily Note روز مورد نظر (`date` به فرمت ISO 8601 در منطقه زمانی کاربر). اگر برای تاریخ داده‌شده وجود نداشته باشد، در زمان پیکربندی‌شده (پیش‌فرض ۰۶:۰۰) یا در اولین دسترسی ایجاد می‌شود.

نقش Daily Note در معماری:
- نقطه ورود یکپارچه روز — تعهدات ثابت، تسک‌های امروز، یادداشت‌های امروز و بخش آزاد
- Quick Capture بدون نوع مشخص پیش‌فرض به Daily Note می‌رود (F01 ↔ F15)
- پایه Daily Review (F10)

**Response:** همان schema استاندارد `Note`.

#### POST /api/v1/notes (با `daily_note=true`)

ایجاد صریح Daily Note؛ فیلد `daily_note` به `NoteCreate` اضافه شده است (هم‌خوان با OpenAPI).

---

## ۹. Events API

### ۹.۱ — Events

#### GET /api/v1/events

**Query Parameters:**
- `origin` (enum) — PERSONAL / EXTERNAL / SUGGESTED
- `commitment_status` (enum) — TENTATIVE / CONFIRMED
- `status` (enum)
- `start_date`، `end_date`
- `label_id`

#### POST /api/v1/events

**Request:**
```json
{
  "title": "جلسه با تأمین‌کننده",
  "origin": "PERSONAL",
  "event_type": "MEETING",
  "commitment_status": "CONFIRMED",
  "start_at": "2026-12-09T14:00:00Z",
  "end_at": "2026-12-09T15:00:00Z",
  "location": "دفتر",
  "attendees": [{ "name": "...", "email": "..." }],
  "label_ids": ["uuid1"]
}
```

#### GET /api/v1/events/{id}

#### PATCH /api/v1/events/{id}

> **نکته:** تغییر `commitment_status` از `CONFIRMED` به `TENTATIVE` نیاز به تأیید کاربر دارد.

#### DELETE /api/v1/events/{id}

### ۹.۲ — Event Actions

#### POST /api/v1/events/{id}/confirm

تغییر commitment_status به CONFIRMED.

#### POST /api/v1/events/{id}/cancel

لغو رویداد (status → CANCELED).

#### POST /api/v1/events/{id}/add-to-calendar

ایجاد Calendar Entry برای Event.

### ۹.۳ — Suggested Events

#### GET /api/v1/events/suggested

لیست پیشنهادهای Lifestyle & Social Discovery.

#### POST /api/v1/events/suggested/{id}/accept

پذیرش پیشنهاد → تبدیل به Event.

#### POST /api/v1/events/suggested/{id}/reject

رد پیشنهاد.

#### POST /api/v1/events/suggested/{id}/save-for-later

ذخیره برای بعد.

### ۹.۴ — Event Preparation & Followup

#### POST /api/v1/events/{id}/preparations

فعال‌سازی Preparation Workflow (اختیاری).

#### POST /api/v1/events/{id}/followups

فعال‌سازی Follow-up Workflow (اختیاری).

---

## ۱۰. Labels API

> **نکته:** Labels یک سرویس سراسری است و با همه موجودیت‌ها کار می‌کند.

### ۱۰.۱ — Labels

#### GET /api/v1/labels

**Query:**
- `family` (enum)
- `search` (string)

#### POST /api/v1/labels

**Request:**
```json
{
  "name": "یادگیری",
  "family": "SUBJECT",
  "color": "#4A90E2",
  "description": "موضوعات یادگیری"
}
```

#### GET /api/v1/labels/{id}

#### PATCH /api/v1/labels/{id}

#### DELETE /api/v1/labels/{id}

### ۱۰.۲ — Label Assignment

#### POST /api/v1/labels/{id}/assign

**Request:**
```json
{
  "entity_type": "NOTE",
  "entity_id": "uuid"
}
```

#### DELETE /api/v1/labels/{id}/assign

**Query:**
- `entity_type`، `entity_id`

### ۱۰.۳ — Label Entities

#### GET /api/v1/labels/{id}/entities

لیست تمام موجودیت‌های دارای این لیبل.

**Query:**
- `entity_type` (enum) — فیلتر بر اساس نوع موجودیت

**Response:**
```json
{
  "success": true,
  "data": {
    "label_id": "uuid",
    "label_name": "یادگیری",
    "entities": {
      "notes": [...],
      "tasks": [...],
      "events": [...],
      "calendar_entries": [...]
    }
  }
}
```

### ۱۰.۴ — Label Workflows

#### POST /api/v1/labels/{id}/workflow

فعال‌سازی Workflow برای لیبل.

**Request:**
```json
{
  "workflow_type": "PROJECT",
  "trigger_conditions": {},
  "actions": { ... }
}
```

---

## ۱۱. Relations API

### ۱۱.۱ — Entity Relations

#### GET /api/v1/relations

**Query:**
- `source_entity_type`، `source_entity_id`
- `target_entity_type`، `target_entity_id`
- `relation_type` (enum)

#### POST /api/v1/relations

**Request:**
```json
{
  "relation_type": "NOTE_TO_TASK",
  "source_entity_type": "NOTE",
  "source_entity_id": "uuid",
  "target_entity_type": "TASK",
  "target_entity_id": "uuid",
  "relation_metadata": {}
}
```

#### DELETE /api/v1/relations/{id}

### ۱۱.۲ — Relation Types

#### GET /api/v1/relations/types

لیست نوع روابط موجود (قابل توسعه).

---

## ۱۲. Planning Engine API

### ۱۲.۱ — Generate Change Set

#### POST /api/v1/planning/generate-change-set

تولید Change Set بر اساس trigger.

**Request:**
```json
{
  "trigger_type": "DELAY",
  "context": {
    "delayed_entry_id": "uuid",
    "delay_minutes": 60
  }
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "change_set_id": "uuid",
    "status": "PENDING_USER",
    "changes": [
      {
        "id": "uuid",
        "change_type": "MOVE",
        "target_entity_type": "CALENDAR_ENTRY",
        "target_entity_id": "uuid",
        "from_state": { "start_at": "2026-12-09T10:00:00Z" },
        "to_state": { "start_at": "2026-12-09T12:00:00Z" },
        "reason": "Delay detected, moving flexible activity",
        "confidence": 0.92,
        "impact_level": "LOW"
      }
    ],
    "impact_analysis": {
      "affected_entities": [...],
      "side_effects": []
    }
  }
}
```

### ۱۲.۲ — Approve Change Set

#### POST /api/v1/planning/change-sets/{id}/approve

```json
{
  "approved_changes": ["uuid1", "uuid2"]
}
```

> **نکته:** این عمل Transactional است — یا همه تغییرات اعمال می‌شوند یا هیچ‌کدام.

### ۱۲.۳ — Reject Change Set

#### POST /api/v1/planning/change-sets/{id}/reject

### ۱۲.۴ — Apply Auto-Approved Changes

#### POST /api/v1/planning/change-sets/{id}/apply-auto

برای تغییراتی که autonomously تأیید شده‌اند.

### ۱۲.۵ — Undo Change Set

#### POST /api/v1/planning/change-sets/{id}/undo

> **قاعده:** تمام تغییرات خودکار باید قابل Undo باشند.

### ۱۲.۶ — Context Snapshot

#### GET /api/v1/planning/context

دریافت Context Snapshot فعلی.

**Response:**
```json
{
  "success": true,
  "data": {
    "time_context": {
      "current_time": "2026-12-09T10:30:00Z",
      "time_of_day": "morning",
      "day_of_week": 2
    },
    "energy_context": {
      "current_energy_level": "HIGH"
    },
    "priority_context": {
      "urgent_tasks_count": 3,
      "upcoming_deadlines": [...]
    },
    "environment_context": {
      "location": "home"
    }
  }
}
```

### ۱۲.۷ — Suggest Planning Style

#### GET /api/v1/planning/suggest-style

پیشنهاد سبک برنامه‌ریزی بر اساس الگوی رفتاری (فاز سوم).

---

## ۱۳. Notifications API

### ۱۳.۱ — Notifications

#### GET /api/v1/notifications

**Query:**
- `status` (enum) — PENDING / SENT / READ / DISMISSED
- `notification_type` (enum)
- `entity_type`، `entity_id`

#### POST /api/v1/notifications

ایجاد یادآوری جدید.

**Request:**
```json
{
  "notification_type": "TIME_BASED",
  "title": "مطالعه",
  "body": "زمان مطالعه شروع شد",
  "entity_type": "TASK",
  "entity_id": "uuid",
  "scheduled_at": "2026-12-09T10:00:00Z"
}
```

#### PATCH /api/v1/notifications/{id}

#### POST /api/v1/notifications/{id}/dismiss

---

## ۱۴. Quick Capture API

### ۱۴.۱ — Universal Quick Capture

#### POST /api/v1/capture

ثبت سریع از هر نقطه. این endpoint نوع ورودی را تشخیص می‌دهد و در ماژول مناسب ذخیره می‌کند.

**Request:**
```json
{
  "content": "ایده جدید...",
  "suggested_type": "auto"
}
```

یا صریح:
```json
{
  "content": "تماس با تأمین‌کننده",
  "suggested_type": "task"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "entity_type": "TASK",
    "entity_id": "uuid",
    "entity": { ... }
  }
}
```

> **قاعده:** اگر `suggested_type` مشخص نشود، سیستم بر اساس محتوا پیشنهاد می‌دهد (فاز دوم).

---

## ۱۵. خطاها و کدهای وضعیت

### ۱۵.۱ — کدهای خطای اختصاصی

| Code | HTTP | توضیح |
|---|---|---|
| `AUTH_REQUIRED` | 401 | احراز هویت الزامی |
| `AUTH_INVALID_TOKEN` | 401 | توکن نامعتبر |
| `AUTH_EXPIRED_TOKEN` | 401 | توکن منقضی |
| `FORBIDDEN` | 403 | عدم مجوز |
| `NOT_FOUND` | 404 | منبع یافت نشد |
| `VALIDATION_ERROR` | 400 | خطای اعتبارسنجی |
| `CONFLICT_TIME` | 409 | تداخل زمانی |
| `CONFLICT_STATUS` | 409 | تداخل وضعیت |
| `PRIVACY_VIOLATION` | 422 | نقض حریم خصوصی |
| `AUTONOMY_VIOLATION` | 422 | نقض قواعد اختیار |
| `CHANGE_SET_PENDING` | 422 | Change Set در انتظار تأیید |
| `RATE_LIMIT_EXCEEDED` | 429 | عبور از محدودیت نرخ |

### ۱۵.۲ — نمونه خطا

```json
{
  "success": false,
  "error": {
    "code": "AUTONOMY_VIOLATION",
    "message": "Cannot auto-move a fixed commitment without user approval",
    "details": {
      "entry_id": "uuid",
      "entry_type": "FIXED_COMMITMENT",
      "required_action": "user_approval"
    }
  }
}
```

---

## ۱۶. Pagination و فیلتر

### ۱۶.۱ — Cursor-based Pagination

```json
{
  "data": [...],
  "meta": {
    "pagination": {
      "cursor": "eyJpZCI6IjEyMzQ1...}",
      "has_more": true,
      "total_estimate": 150
    }
  }
}
```

### ۱۶.۲ — استفاده از cursor

```
GET /api/v1/tasks?limit=20&cursor=eyJpZCI6IjEyMzQ1...
```

---

## ۱۷. Rate Limiting

### ۱۷.۱ — محدودیت‌ها

| نوع کاربر | Requests/minute | Requests/hour |
|---|---|---|
| **Authenticated** | 100 | 5,000 |
| **Quick Capture** | 300 | 20,000 |
| **Planning Engine** | 30 | 1,000 |
| **Auth** | 10 | 100 |

### ۱۷.۲ — Headers

```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 95
X-RateLimit-Reset: 1702142400
```

---

## ۱۸. Webhooks (فاز بعدی)

### ۱۸.۱ — Event Types

| Event | توضیح |
|---|---|
| `task.created` | تسک ایجاد شد |
| `task.completed` | تسک تکمیل شد |
| `note.created` | یادداشت ایجاد شد |
| `note.converted_to_task` | یادداشت به تسک تبدیل شد |
| `event.confirmed` | رویداد تأیید شد |
| `change_set.proposed` | Change Set پیشنهاد شد |
| `change_set.applied` | Change Set اعمال شد |
| `notification.sent` | اعلان ارسال شد |

### ۱۸.۲ — Webhook Payload

```json
{
  "event": "task.completed",
  "timestamp": "2026-12-09T10:30:00Z",
  "data": {
    "task_id": "uuid",
    "user_id": "uuid"
  }
}
```

---

## ۱۹. نسخه‌بندی API

### ۱۹.۱ — استراتژی

- URL-based versioning: `/api/v1/`، `/api/v2/`
- نسخه‌های قدیمی حداقل ۱۲ ماه پشتیبانی می‌شوند
- Breaking changes نیاز به نسخه جدید دارند
- Non-breaking changes در همان نسخه اضافه می‌شوند

### ۱۹.۲ — Changelog

هر نسخه باید CHANGELOG.md داشته باشد.

---

## ۲۰. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تدوین اولیه API Specification؛ همگام‌سازی با OpenAPI (auth logout/me، Users API، Start/Continue Assist، Daily Note) و نگاشت سرویس‌ها به System Architecture |

---

## ۲۱. ارجاعات

### اسناد مرجع

- **System Architecture v1.0** — معماری سرویس‌ها و لایه‌ها
- **Data Model v1.0** — موجودیت‌ها و روابط
- **Module Specifications v1.0** — رفتار ماژول‌ها
- **Planning Engine Module v1.0** — Change Set، Autonomy Gateway
- **Notes Module v1.0** — Privacy Levels، Quick Capture
- **Tasks Module v1.0** — Next Actions، 2-Minute Rule
- **Feature Specifications v1.0** — قابلیت‌های F01-F16 و endpoint‌های متناظر
- **OpenAPI Specification (openapi.yaml)** — قرارداد اجرایی هم‌خوان با همین سند

### اسناد بعدی

- **Technical Stack Selection v1.0** — انتخاب تکنولوژی
- **Physical Schema (PostgreSQL DDL) v1.0** — شمای فیزیکی

---

*این سند به‌عنوان مرجع رسمی API یادآور شناخته می‌شود. قرارداد اجرایی OpenAPI در فایل openapi.yaml نگهداری و با این سند ممیزی سه‌طرفه شده است.*