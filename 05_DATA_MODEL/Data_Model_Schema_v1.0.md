# یادآور | YADAVAR

## Data Model & Schema

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹
**معماری مرجع:** System Architecture v1.0، Module Specifications v1.0

---

## فهرست

۱. مأموریت سند
۲. اصول مدل داده
۳. نمای کلی مدل مفهومی
۴. موجودیت‌های ماژول Calendar
۵. موجودیت‌های ماژول Tasks
۶. موجودیت‌های ماژول Notes
۷. موجودیت‌های ماژول Events
۸. موجودیت‌های لایه‌های Cross-cutting
۹. مدل روابط (Relations)
۱۰. شمای منطقی (Logical Schema)
۱۱. قواعد یکپارچگی داده‌ها
۱۲. ایندکس‌گذاری و عملکرد
۱۳. استراتژی مهاجرت داده‌ها
۱۴. حریم خصوصی در مدل داده
۱۵. نمونه‌های ERD
۱۶. تاریخچه نسخه‌ها
۱۷. ارجاعات

---

## ۱. مأموریت سند

### ۱.۱ — مأموریت

این سند مدل داده مفهومی و منطقی یادآور را تعریف می‌کند: موجودیت‌ها، روابط، فیلدها، قواعد یکپارچگی و ایندکس‌گذاری.

### ۱.۲ — دامنه

- مدل مفهومی (Conceptual)
- مدل منطقی (Logical)
- قواعد یکپارچگی
- ایندکس‌گذاری پیشنهادی
- شمای فیزیکی در سند فنی بعدی پوشش داده می‌شود

### ۱.۳ — مرجع

این سند مبتنی بر:
- System Architecture v1.0
- Module Specifications v1.0 (Calendar، Tasks، Notes، Events، Labels، Planning Engine)

---

## ۲. اصول مدل داده

### ۲.۱ — اصول طراحی

| اصل | توضیح |
|---|---|
| **Single Source of Truth** | هر داده در یک مکان اصلی نگهداری می‌شود |
| **Normalization (3NF)** | نرمال‌سازی تا سطح سوم، با denormalization هدف‌دار برای عملکرد |
| **Soft Delete** | حذف نرم (آرشیو) به‌جای حذف سخت |
| **Audit Trail** | ثبت تاریخچه تغییرات برای موجودیت‌های مهم |
| **Privacy-Aware** | مدل داده باید از سه سطح حریم خصوصی پشتیبانی کند |
| **Versionable** | موجودیت‌های قابل نسخه‌بندی (مثل Planning Profile) |
| **Relational Integrity** | تمام روابط با کلید خارجی و قواعد یکپارچگی |

### ۲.۲ — اصول خاص یادآور

| اصل | منبع |
|---|---|
| **Task و Calendar Entry متمایز** | Tasks v1.0 |
| **Event و Calendar Entry متمایز** | Events v1.0 |
| **Labels به‌عنوان سرویس سراسری** | Notes v1.0، Labels v1.0 |
| **Relations قابل توسعه** | Notes v1.0 |
| **Attachments مستقل از Note** | Notes v1.0 |
| **سه فیلد اولویت مجزا** | Tasks v1.0 |
| **Status مستقل از Schedule Status** | Tasks v1.0 |
| **Privacy Level در سطح موجودیت** | Notes v1.0 |

### ۲.۳ — قراردادهای نام‌گذاری

| قرارداد | مثال |
|---|---|
| **جدول‌ها** | `calendar_entries`، `tasks`، `notes` |
| **فیلدها** | `created_at`، `user_id`، `title` |
| **کلید اصلی** | `id` (UUID) |
| **کلید خارجی** | `<table>_id` (مثلاً `user_id`، `task_id`) |
| **این Deksteها** | `idx_<table>_<columns>` (مثلاً `idx_tasks_user_id_status`) |
| **Enum‌ها** | UPPER_CASE (مثلاً `TASK_STATUS_INBOX`) |

---

## ۳. نمای کلی مدل مفهومی

### ۳.۱ — گروه‌بندی موجودیت‌ها

```
┌─────────────────────────────────────────────────────────────────────┐
│                    Core Entities                                      │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐            │
│  │   User   │  │ Calendar │  │   Task   │  │   Note   │             │
│  └──────────┘  └──────────┘  └──────────┘  └──────────┘            │
│  ┌──────────┐  ┌──────────┐                                   │
│  │  Event   │  │ Project  │                                   │
│  └──────────┘  └──────────┘                                   │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│                    Cross-cutting Entities                             │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐            │
│  │  Label   │  │ Relation │  │  Change  │  │ Schedule │             │
│  │          │  │          │  │   Set    │  │ History  │             │
│  └──────────┘  └──────────┘  └──────────┘  └──────────┘            │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│                    Supporting Entities                                │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐            │
│  │Attachment│  │ Reminder│  │Notification│ │  Audit   │             │
│  │          │  │          │  │           │  │  Log     │             │
│  └──────────┘  └──────────┘  └──────────┘  └──────────┘            │
└─────────────────────────────────────────────────────────────────────┘
```

### ۳.۲ — شمارش موجودیت‌ها

| گروه | تعداد موجودیت‌ها |
|---|---|
| ماژول Calendar و Planning Engine (§۴) | ۱۱ |
| ماژول Tasks (§۵) | ۴ |
| ماژول Notes (§۶) | ۵ |
| ماژول Events (§۷) | ۵ |
| لایه‌های Cross-cutting + users (§۸) | ۷ |
| **مجموع موجودیت‌های دامنه** | **۳۲** |

شمارش بالا دقیقاً با ۳۲ جدول دامنه سند Physical Schema DDL هم‌خوان است (DDL علاوه بر آن جدول زیرساختی `schema_migrations` را نیز دارد).

---

## ۴. موجودیت‌های ماژول Calendar

### ۴.۱ — calendars

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | کلید اصلی |
| `user_id` | UUID | NOT NULL | مالک تقویم |
| `name` | VARCHAR(100) | NOT NULL | نام تقویم |
| `timezone` | VARCHAR(50) | NOT NULL | منطقه زمانی |
| `default_view` | VARCHAR(20) | NOT NULL | نمای پیش‌فرض |
| `created_at` | TIMESTAMP | NOT NULL | |
| `updated_at` | TIMESTAMP | NOT NULL | |

### ۴.۲ — calendar_entries

این جدول مرکزی است که از سه/چهار نوع موجودیت زمانی پشتیبانی می‌کند.

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | کلید اصلی |
| `calendar_id` | UUID | NOT NULL | ارجاع به calendar |
| `entry_type` | ENUM | NOT NULL | FIXED_COMMITMENT / FLEXIBLE_ACTIVITY / PROTECTED_TIME / SHARED_COMMITMENT |
| `title` | VARCHAR(200) | NOT NULL | |
| `description` | TEXT | NULL | |
| `start_at` | TIMESTAMP | NOT NULL | زمان شروع |
| `end_at` | TIMESTAMP | NOT NULL | زمان پایان |
| `all_day` | BOOLEAN | NOT NULL DEFAULT false | |
| `is_recurring` | BOOLEAN | NOT NULL DEFAULT false | |
| `recurrence_pattern_id` | UUID | NULL | ارجاع به recurrence_patterns |
| `location` | VARCHAR(200) | NULL | |
| `metadata` | JSONB | NULL | داده‌های اضافی |
| `source_entity_type` | VARCHAR(50) | NULL | TASK / EVENT / NOTE (اگر از موجودیت دیگری ایجاد شده) |
| `source_entity_id` | UUID | NULL | شناسه موجودیت منبع |
| `confidence` | DECIMAL(3,2) | NULL | برای پیشنهادهای هوشمند |
| `origin` | VARCHAR(20) | NOT NULL DEFAULT 'user' | user / planning_engine / automation |
| `created_at` | TIMESTAMP | NOT NULL | |
| `updated_at` | TIMESTAMP | NOT NULL | |
| `deleted_at` | TIMESTAMP | NULL | soft delete |

**ایندکس‌ها:**
- `idx_calendar_entries_calendar_id_start_at` (calendar_id, start_at)
- `idx_calendar_entries_user_id` (calendar_id, user_id از طریق JOIN)
- `idx_calendar_entries_entry_type` (entry_type)
- `idx_calendar_entries_source` (source_entity_type, source_entity_id)

### ۴.۳ — schedules

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `calendar_entry_id` | UUID | NOT NULL | |
| `start_at` | TIMESTAMP | NOT NULL | |
| `end_at` | TIMESTAMP | NOT NULL | |
| `duration_minutes` | INTEGER | NOT NULL | |
| `time_window_start` | TIMESTAMP | NULL | برای Flexible Activity |
| `time_window_end` | TIMESTAMP | NULL | برای Flexible Activity |
| `is_approximate` | BOOLEAN | NOT NULL DEFAULT true | مدت تخمینی |

### ۴.۴ — planning_profiles

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `name` | VARCHAR(100) | NOT NULL | مثل "Flexible Structure" |
| `version` | INTEGER | NOT NULL DEFAULT 1 | نسخه پروفایل |
| `is_active` | BOOLEAN | NOT NULL DEFAULT true | |
| `created_at` | TIMESTAMP | NOT NULL | |
| `updated_at` | TIMESTAMP | NOT NULL | |

### ۴.۵ — planning_methods

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `profile_id` | UUID | NOT NULL | ارجاع به planning_profiles |
| `method_type` | ENUM | NOT NULL | TIME_BLOCKING / MIT / POMODORO / EISENHOWER / ENERGY_BASED / FLEXIBLE |
| `is_enabled` | BOOLEAN | NOT NULL DEFAULT true | |
| `configuration` | JSONB | NULL | تنظیمات اختصاصی روش |

### ۴.۶ — planning_rules

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `profile_id` | UUID | NOT NULL | |
| `rule_type` | ENUM | NOT NULL | FIXED_NON_MOVABLE / DAILY_FLOATING / FREE_TIME_PROTECTED / REST_INCLUDED / DAILY_REVIEW |
| `rule_value` | JSONB | NOT NULL | |

### ۴.۷ — autonomy_policies

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `profile_id` | UUID | NOT NULL | |
| `change_type` | ENUM | NOT NULL | FLOATING_MOVE / TIME_ADJUST / TASK_SPLIT / FIXED_CHANGE / PRIORITY_CHANGE / FIXED_RESCHEDULE / DELETE / STYLE_CHANGE / MULTI_DAY_REPLAN / PROTECTED_CHANGE |
| `autonomy_level` | ENUM | NOT NULL | AUTO / SUGGEST / USER_APPROVAL / FORBIDDEN |

### ۴.۸ — change_sets

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `trigger_type` | ENUM | NOT NULL | DELAY / CANCEL / RESCHEDULE / CAPACITY_CHANGE / USER_REQUEST |
| `status` | ENUM | NOT NULL | PROPOSED / AUTO_APPROVED / PENDING_USER / APPROVED / REJECTED / APPLIED |
| `impact_analysis` | JSONB | NULL | |
| `created_at` | TIMESTAMP | NOT NULL | |
| `decided_at` | TIMESTAMP | NULL | |
| `applied_at` | TIMESTAMP | NULL | |

### ۴.۹ — change_set_items

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `change_set_id` | UUID | NOT NULL | |
| `change_type` | ENUM | NOT NULL | MOVE / RESCHEDULE / SPLIT / DELETE / INSERT |
| `target_entity_type` | VARCHAR(50) | NOT NULL | |
| `target_entity_id` | UUID | NOT NULL | |
| `from_state` | JSONB | NULL | |
| `to_state` | JSONB | NOT NULL | |
| `reason` | TEXT | NOT NULL | |
| `confidence` | DECIMAL(3,2) | NOT NULL | |
| `impact_level` | ENUM | NOT NULL | LOW / MEDIUM / HIGH |

### ۴.۱۰ — schedule_history

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `calendar_entry_id` | UUID | NOT NULL | |
| `change_set_id` | UUID | NULL | اگر از Change Set اعمال شده |
| `action` | ENUM | NOT NULL | CREATE / UPDATE / DELETE / MOVE / UNDO |
| `previous_state` | JSONB | NULL | |
| `new_state` | JSONB | NULL | |
| `origin` | VARCHAR(20) | NOT NULL | user / planning_engine / automation |
| `created_at` | TIMESTAMP | NOT NULL | |

### ۴.۱۱ — recurrence_patterns

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `pattern_type` | ENUM | NOT NULL | DAILY / WEEKLY / MONTHLY / YEARLY / CUSTOM |
| `rule` | JSONB | NOT NULL | قواعد تکرار (iCalendar RRULE format) |
| `start_date` | DATE | NOT NULL | |
| `end_date` | DATE | NULL | NULL = بدون پایان |
| `exceptions` | JSONB | NULL | تاریخ‌های مستثنی |

---

## ۵. موجودیت‌های ماژول Tasks

### ۵.۱ — tasks

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `title` | VARCHAR(500) | NOT NULL | |
| `description` | TEXT | NULL | |
| `status` | ENUM | NOT NULL DEFAULT 'INBOX' | INBOX / READY / SCHEDULED / IN_PROGRESS / COMPLETED / BLOCKED / STUCK / CANCELED / ARCHIVED |
| `user_priority` | ENUM | NULL | LOW / MEDIUM / HIGH |
| `system_ranking` | DECIMAL(5,2) | NULL | محاسبه‌شده توسط Planning Engine |
| `execution_readiness` | DECIMAL(3,2) | NULL | 0-1 |
| `estimated_duration_minutes` | INTEGER | NULL | |
| `actual_duration_minutes` | INTEGER | NULL | |
| `due_date` | TIMESTAMP | NULL | موعد نهایی (تعهد بیرونی) |
| `preferred_time_window_start` | TIMESTAMP | NULL | |
| `preferred_time_window_end` | TIMESTAMP | NULL | |
| `scheduled_slot_id` | UUID | NULL | ارجاع به calendar_entries (Scheduled Slot) |
| `energy_level` | ENUM | NULL | LOW / MEDIUM / HIGH |
| `context` | VARCHAR(100) | NULL | زمینه (مثلاً "home"، "work") |
| `parent_task_id` | UUID | NULL | برای زیر‌وظایف |
| `is_recurring` | BOOLEAN | NOT NULL DEFAULT false | |
| `recurrence_pattern_id` | UUID | NULL | |
| `recurrence_type` | ENUM | NULL | INSTANCE / SERIES |
| `created_at` | TIMESTAMP | NOT NULL | |
| `updated_at` | TIMESTAMP | NOT NULL | |
| `completed_at` | TIMESTAMP | NULL | |
| `deleted_at` | TIMESTAMP | NULL | soft delete |

**ایندکس‌ها:**
- `idx_tasks_user_id_status` (user_id, status)
- `idx_tasks_user_id_due_date` (user_id, due_date)
- `idx_tasks_parent_task_id` (parent_task_id)
- `idx_tasks_scheduled_slot_id` (scheduled_slot_id)
- `idx_tasks_user_id_context` (user_id, context)

### ۵.۲ — task_dependencies

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `task_id` | UUID | NOT NULL | وظیفه وابسته |
| `depends_on_task_id` | UUID | NOT NULL | وظیفه پیش‌نیاز |
| `dependency_type` | ENUM | NOT NULL | FINISH_TO_START / START_TO_START / FINISH_TO_FINISH |

### ۵.۳ — task_progress_steps

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `task_id` | UUID | NOT NULL | |
| `step_number` | INTEGER | NOT NULL | |
| `title` | VARCHAR(500) | NOT NULL | |
| `is_completed` | BOOLEAN | NOT NULL DEFAULT false | |
| `completed_at` | TIMESTAMP | NULL | |

> **توجه:** درصد پیشرفت ذخیره نمی‌شود — فقط گام‌ها نمایش داده می‌شوند (تصمیم Tasks v1.0).

### ۵.۴ — recurring_task_instances

برای مدل Recurring Instance (هر نمونه یک تسک مستقل)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `parent_task_id` | UUID | NOT NULL | تسک اصلی |
| `instance_date` | DATE | NOT NULL | |
| `instance_task_id` | UUID | NULL | ارجاع به tasks (نمونه مستقل) |

---

## ۶. موجودیت‌های ماژول Notes

### ۶.۱ — notes

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `title` | VARCHAR(500) | NULL | (اختیاری در Quick Capture) |
| `content` | TEXT | NOT NULL | |
| `template_type` | ENUM | NOT NULL DEFAULT 'TEXT' | TEXT / RESEARCH / IDEA / MEETING / JOURNAL |
| `folder_id` | UUID | NULL | (اختیاری) |
| `privacy_level` | ENUM | NOT NULL DEFAULT 'PUBLIC' | PUBLIC / STANDARD / PRIVATE |
| `ai_analysis_enabled` | BOOLEAN | NOT NULL DEFAULT true | |
| `is_pinned` | BOOLEAN | NOT NULL DEFAULT false | |
| `created_at` | TIMESTAMP | NOT NULL | |
| `updated_at` | TIMESTAMP | NOT NULL | |
| `archived_at` | TIMESTAMP | NULL | |

**ایندکس‌ها:**
- `idx_notes_user_id_created_at` (user_id, created_at DESC)
- `idx_notes_user_id_template_type` (user_id, template_type)
- `idx_notes_user_id_privacy_level` (user_id, privacy_level)
- `idx_notes_fulltext` (GIN on content) — برای جست‌وجوی متنی

### ۶.۲ — note_folders

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `name` | VARCHAR(100) | NOT NULL | |
| `parent_folder_id` | UUID | NULL | برای سلسله‌مراتب |
| `created_at` | TIMESTAMP | NOT NULL | |

### ۶.۳ — note_links

ارتباط مستقیم بین یادداشت‌ها (بدون نیاز به لیبل)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `source_note_id` | UUID | NOT NULL | |
| `target_note_id` | UUID | NOT NULL | |
| `link_type` | VARCHAR(50) | NULL | (اختیاری) |
| `created_at` | TIMESTAMP | NOT NULL | |

### ۶.۴ — attachments

موجودیت مستقل از Note (تصمیم Notes v1.0)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `note_id` | UUID | NULL | (می‌تواند بدون note باشد) |
| `file_name` | VARCHAR(255) | NOT NULL | |
| `file_type` | VARCHAR(50) | NOT NULL | IMAGE / FILE / AUDIO |
| `file_size` | BIGINT | NOT NULL | |
| `storage_path` | VARCHAR(500) | NOT NULL | |
| `mime_type` | VARCHAR(100) | NOT NULL | |
| `created_at` | TIMESTAMP | NOT NULL | |

### ۶.۵ — note_ai_analysis

برای تحلیل‌های هوشمند (فاز دوم و سوم)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `note_id` | UUID | NOT NULL | |
| `analysis_type` | ENUM | NOT NULL | SUMMARY / SUGGESTED_LABELS / SUGGESTED_ACTIONS / SEMANTIC_INDEX |
| `result` | JSONB | NOT NULL | |
| `confidence` | DECIMAL(3,2) | NULL | |
| `created_at` | TIMESTAMP | NOT NULL | |

> **قاعده:** فقط برای یادداشت‌هایی با `privacy_level != 'PRIVATE'` و `ai_analysis_enabled = true` ساخته می‌شود.

---

## ۷. موجودیت‌های ماژول Events

### ۷.۱ — events

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `title` | VARCHAR(200) | NOT NULL | |
| `description` | TEXT | NULL | |
| `origin` | ENUM | NOT NULL | PERSONAL / EXTERNAL / SUGGESTED |
| `event_type` | VARCHAR(50) | NOT NULL | MEETING / CLASS / SOCIAL / APPOINTMENT / TRAVEL / CULTURAL / ... |
| `commitment_status` | ENUM | NOT NULL DEFAULT 'TENTATIVE' | TENTATIVE / CONFIRMED |
| `status` | ENUM | NOT NULL DEFAULT 'TENTATIVE' | SUGGESTED / TENTATIVE / CONFIRMED / IN_PROGRESS / COMPLETED / CANCELED / ARCHIVED |
| `start_at` | TIMESTAMP | NULL | (می‌تواند NULL باشد — Event بدون زمان) |
| `end_at` | TIMESTAMP | NULL | |
| `all_day` | BOOLEAN | NOT NULL DEFAULT false | |
| `location` | VARCHAR(200) | NULL | |
| `calendar_entry_id` | UUID | NULL | ارجاع به calendar_entries |
| `is_recurring` | BOOLEAN | NOT NULL DEFAULT false | |
| `recurrence_pattern_id` | UUID | NULL | |
| `source` | VARCHAR(100) | NULL | برای Suggested Events |
| `created_at` | TIMESTAMP | NOT NULL | |
| `updated_at` | TIMESTAMP | NOT NULL | |
| `canceled_at` | TIMESTAMP | NULL | |

**ایندکس‌ها:**
- `idx_events_user_id_start_at` (user_id, start_at)
- `idx_events_origin` (origin)
- `idx_events_commitment_status` (commitment_status)
- `idx_events_calendar_entry_id` (calendar_entry_id)

### ۷.۲ — suggested_events

موجودیت مستقل — هنوز Event نیست (تصمیم Events v1.0)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `source` | VARCHAR(100) | NOT NULL | discovery engine source |
| `title` | VARCHAR(200) | NOT NULL | |
| `description` | TEXT | NULL | |
| `category` | VARCHAR(50) | NOT NULL | cinema / exhibition / concert / conference / ... |
| `start_at` | TIMESTAMP | NOT NULL | |
| `end_at` | TIMESTAMP | NOT NULL | |
| `location` | VARCHAR(200) | NULL | |
| `url` | VARCHAR(500) | NULL | |
| `discovery_metadata` | JSONB | NULL | (matching score, reasons) |
| `user_decision` | ENUM | NOT NULL DEFAULT 'PENDING' | PENDING / ACCEPTED / REJECTED / SAVED_FOR_LATER |
| `decided_at` | TIMESTAMP | NULL | |
| `created_at` | TIMESTAMP | NOT NULL | |

### ۷.۳ — event_attendees

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `event_id` | UUID | NOT NULL | |
| `name` | VARCHAR(200) | NOT NULL | |
| `email` | VARCHAR(255) | NULL | |
| `status` | ENUM | NOT NULL | PENDING / CONFIRMED / DECLINED |

### ۷.۴ — event_preparations (اختیاری)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `event_id` | UUID | NOT NULL | |
| `template_type` | VARCHAR(50) | NOT NULL | |
| `is_enabled` | BOOLEAN | NOT NULL DEFAULT false | |
| `created_at` | TIMESTAMP | NOT NULL | |

### ۷.۵ — event_followups (اختیاری)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `event_id` | UUID | NOT NULL | |
| `template_type` | VARCHAR(50) | NOT NULL | |
| `is_enabled` | BOOLEAN | NOT NULL DEFAULT false | |
| `created_at` | TIMESTAMP | NOT NULL | |

---

## ۸. موجودیت‌های لایه‌های Cross-cutting

### ۸.۱ — labels (سرویس سراسری)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | (هر کاربر لیبل‌های خودش) |
| `name` | VARCHAR(100) | NOT NULL | |
| `family` | ENUM | NOT NULL | SUBJECT / PROJECT / CONTEXT / ENERGY / TIME / PRIORITY / BEHAVIORAL / PERSONAL / CUSTOM |
| `color` | VARCHAR(20) | NULL | |
| `description` | TEXT | NULL | |
| `workflow_enabled` | BOOLEAN | NOT NULL DEFAULT false | |
| `is_custom_family` | BOOLEAN | NOT NULL DEFAULT false | |
| `created_at` | TIMESTAMP | NOT NULL | |

**ایندکس‌ها:**
- `idx_labels_user_id_name` (user_id, name) UNIQUE
- `idx_labels_user_id_family` (user_id, family)

### ۸.۲ — label_relations

ارتباط لیبل با موجودیت‌ها

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `label_id` | UUID | NOT NULL | |
| `entity_type` | ENUM | NOT NULL | NOTE / TASK / EVENT / CALENDAR_ENTRY / PROJECT |
| `entity_id` | UUID | NOT NULL | |
| `relation_metadata` | JSONB | NULL | |
| `created_at` | TIMESTAMP | NOT NULL | |

**ایندکس‌ها:**
- `idx_label_relations_label_id` (label_id)
- `idx_label_relations_entity` (entity_type, entity_id)
- `idx_label_relations_unique` UNIQUE (label_id, entity_type, entity_id)

### ۸.۳ — label_workflows

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `label_id` | UUID | NOT NULL | |
| `workflow_type` | ENUM | NOT NULL | PROJECT / CATALYST / CUSTOM |
| `trigger_conditions` | JSONB | NULL | |
| `actions` | JSONB | NOT NULL | |
| `is_active` | BOOLEAN | NOT NULL DEFAULT true | |

### ۸.۴ — entity_relations

مدل قابل توسعه برای روابط میان‌موجودیت‌ها (تصمیم Notes v1.0)

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `relation_type` | ENUM | NOT NULL | NOTE_TO_TASK / TASK_TO_NOTE / TASK_TO_CALENDAR / CALENDAR_TO_NOTE / EVENT_TO_TASK / EVENT_TO_NOTE / CUSTOM |
| `source_entity_type` | VARCHAR(50) | NOT NULL | |
| `source_entity_id` | UUID | NOT NULL | |
| `target_entity_type` | VARCHAR(50) | NOT NULL | |
| `target_entity_id` | UUID | NOT NULL | |
| `relation_metadata` | JSONB | NULL | |
| `created_at` | TIMESTAMP | NOT NULL | |

**ایندکس‌ها:**
- `idx_entity_relations_source` (source_entity_type, source_entity_id)
- `idx_entity_relations_target` (target_entity_type, target_entity_id)
- `idx_entity_relations_type` (relation_type)

> **قاعده:** افزودن `relation_type` جدید نباید نیاز به تغییر schema داشته باشد (استفاده از ENUM باCUSTOM).

### ۸.۵ — notifications

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `notification_type` | ENUM | NOT NULL | TIME_BASED / PREPARATION_BASED / CONTEXT_BASED / RECOVERY_BASED |
| `title` | VARCHAR(200) | NOT NULL | |
| `body` | TEXT | NOT NULL | |
| `entity_type` | VARCHAR(50) | NULL | |
| `entity_id` | UUID | NULL | |
| `scheduled_at` | TIMESTAMP | NOT NULL | |
| `sent_at` | TIMESTAMP | NULL | |
| `read_at` | TIMESTAMP | NULL | |
| `status` | ENUM | NOT NULL DEFAULT 'PENDING' | PENDING / SENT / READ / DISMISSED |

### ۸.۶ — projects

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | |
| `user_id` | UUID | NOT NULL | |
| `name` | VARCHAR(200) | NOT NULL | |
| `description` | TEXT | NULL | |
| `start_date` | DATE | NULL | |
| `end_date` | DATE | NULL | |
| `status` | ENUM | NOT NULL DEFAULT 'ACTIVE' | ACTIVE / PAUSED / COMPLETED / ARCHIVED |
| `created_at` | TIMESTAMP | NOT NULL | |
| `updated_at` | TIMESTAMP | NOT NULL | |

### ۸.۷ — users (هویت کاربر)

جدول هویت، مالکیت و تنظیمات — مرجع فیزیکی: DDL بخش ۵ (`users`) با `password_hash` از نوع argon2id و حذف نرم برای حق فراموشی (انصراف ۳۰ روزه).

| فیلد | نوع | nullable | توضیح |
|---|---|---|---|
| `id` | UUID | NOT NULL | PK |
| `email` | VARCHAR(255) | NOT NULL | UNIQUE |
| `password_hash` | VARCHAR(255) | NOT NULL | argon2id (ADR-T01) |
| `display_name` | VARCHAR(100) | NULL | |
| `timezone` | VARCHAR(50) | NOT NULL | پیش‌فرض `Asia/Tehran` — مبنای محاسبه «امروز» |
| `locale` | VARCHAR(10) | NOT NULL | پیش‌فرض `fa` |
| `preferences` | JSONB | NULL | اعلان‌ها، نمای پیش‌فرض، زمان Daily Note |
| `status` | ENUM | NOT NULL DEFAULT 'ACTIVE' | ACTIVE / SUSPENDED / DELETED (هم‌خوان با `user_status` در DDL) |
| `last_login_at` | TIMESTAMP | NULL | |
| `created_at` / `updated_at` | TIMESTAMP | NOT NULL | |
| `deleted_at` | TIMESTAMP | NULL | حذف نرم — حق فراموشی با انصراف ۳۰ روزه |

> **نکته زیرساختی:** جدول `schema_migrations` جزو مدل دامنه نیست و فقط رهگیری مهاجرت‌های Prisma را نگه می‌دارد (سند Physical Schema DDL، راهبرد مهاجرت).

---

## ۹. مدل روابط (Relations)

### ۹.۱ — طبقه‌بندی روابط

| نوع رابطه | منبع | مقصد | جدول |
|---|---|---|---|
| **Label-to-Entity** | Label | Any Entity | `label_relations` |
| **Entity-to-Entity** | Any Entity | Any Entity | `entity_relations` |
| **Note-to-Note** | Note | Note | `note_links` |
| **Task-to-Task** | Task | Task | `task_dependencies` |
| **Task-to-Calendar** | Task | Calendar Entry | `tasks.scheduled_slot_id` |
| **Event-to-Calendar** | Event | Calendar Entry | `events.calendar_entry_id` |

### ۹.۲ — قواعد روابط

| قاعده | توضیح |
|---|---|
| **Bi-directional** | روابط باید در هر دو جهت قابل جست‌وجو باشند |
| **Cascade on Delete** | حذف منبع باید رابطه را حذف کند، نه مقصد را |
| **Metadata Support** | هر رابطه می‌تواند metadata داشته باشد |
| **Type Extensible** | افزودن نوع جدید بدون تغییر schema |

---

## ۱۰. شمای منطقی (Logical Schema)

### ۱۰.۱ — نمای کلی

```
┌─────────────────────────────────────────────────────────────────┐
│                    Calendar Module                                │
│  calendars → calendar_entries → schedules                        │
│  planning_profiles → planning_methods → planning_rules           │
│  autonomy_policies                                               │
│  change_sets → change_set_items                                  │
│  schedule_history                                                │
│  recurrence_patterns                                             │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    Tasks Module                                   │
│  tasks → task_dependencies                                        │
│  tasks → task_progress_steps                                      │
│  recurring_task_instances                                         │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    Notes Module                                   │
│  notes → note_folders                                            │
│  notes → note_links (Note-to-Note)                                │
│  notes → attachments                                              │
│  notes → note_ai_analysis                                         │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    Events Module                                  │
│  events → event_attendees                                        │
│  events → event_preparations                                      │
│  events → event_followups                                         │
│  suggested_events (مستقل تا پذیرش)                                │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    Cross-cutting                                   │
│  labels → label_relations → (any entity)                        │
│  label_workflows                                                  │
│  entity_relations (any-to-any)                                   │
│  notifications                                                    │
│  projects                                                        │
└─────────────────────────────────────────────────────────────────┘
```

### ۱۰.۲ — روابط کلیدی (FK)

| از | به | نوع |
|---|---|---|
| `calendar_entries.calendar_id` | `calendars.id` | Many-to-One |
| `tasks.scheduled_slot_id` | `calendar_entries.id` | One-to-One (nullable) |
| `events.calendar_entry_id` | `calendar_entries.id` | One-to-One (nullable) |
| `calendar_entries.source_entity_id` | `tasks.id` یا `events.id` | Polymorphic |
| `tasks.parent_task_id` | `tasks.id` | Self-reference |
| `notes.folder_id` | `note_folders.id` | Many-to-One (nullable) |
| `label_relations.label_id` | `labels.id` | Many-to-One |
| `label_relations.entity_id` | (polymorphic) | Polymorphic |

---

## ۱۱. قواعد یکپارچگی داده‌ها

### ۱۱.۱ — قواعد کلیدی

| قاعده | توضیح |
|---|---|
| **اعمال FK** | تمام روابط با Foreign Key اعمال می‌شوند |
| **ON DELETE CASCADE** | برای روابط parent-child (مثلاً حذف Note → حذف Attachments) |
| **ON DELETE SET NULL** | برای روابط optional (مثلاً حذف Calendar Entry → SET NULL در tasks.scheduled_slot_id) |
| **Unique Constraints** | برای جلوگیری از داده تکراری |
| **Check Constraints** | برای اعتبارسنجی مقدار فیلدها |

### ۱۱.۲ — قواعد خاص یادآور

| قاعده | توضیح |
|---|---|
| **Task Status ≠ Calendar Status** | status و scheduled_slot_id مستقل هستند (Tasks v1.0) |
| **Privacy Level Check** | note_ai_analysis فقط برای non-PRIVATE notes |
| **Origin Check** | calendar_entries.origin یکی از مقادیر مجاز |
| **Commitment Status** | events.commitment_status فقط یکی از مقادیر مجاز |
| **Autonomy Policy** | تغییرات خودکار باید با autonomy_policies هم‌خوان باشند |

### ۱۱.۳ — مثال Check Constraints

```sql
-- Tasks: estimated_duration باید مثبت باشد
ALTER TABLE tasks ADD CONSTRAINT chk_duration_positive
  CHECK (estimated_duration_minutes IS NULL OR estimated_duration_minutes > 0);

-- Events: end_at باید بعد از start_at باشد
ALTER TABLE events ADD CONSTRAINT chk_event_time_order
  CHECK (end_at IS NULL OR start_at IS NULL OR end_at > start_at);

-- Notes: privacy_level باید یکی از مقادیر مجاز باشد
ALTER TABLE notes ADD CONSTRAINT chk_privacy_level
  CHECK (privacy_level IN ('PUBLIC', 'STANDARD', 'PRIVATE'));

-- Labels: هر کاربر نمی‌تواند دو لیبل هم‌نام داشته باشد
ALTER TABLE labels ADD CONSTRAINT uk_user_label_name
  UNIQUE (user_id, name);
```

---

## ۱۲. ایندکس‌گذاری و عملکرد

### ۱۲.۱ — ایندکس‌های اصلی

| جدول | ایندکس | نوع | هدف |
|---|---|---|---|
| `calendar_entries` | `(calendar_id, start_at)` | B-Tree | جست‌وجوی تقویم بر اساس زمان |
| `tasks` | `(user_id, status)` | B-Tree | فیلتر تسک‌ها |
| `tasks` | `(user_id, due_date)` | B-Tree | موعدهای نزدیک |
| `notes` | `(user_id, created_at DESC)` | B-Tree | لیست یادداشت‌ها |
| `notes` | `content` | GIN | جست‌وجوی متنی |
| `labels` | `(user_id, name)` | B-Tree UNIQUE | یکتایی نام |
| `label_relations` | `(entity_type, entity_id)` | B-Tree | جست‌وجوی لیبل‌های یک موجودیت |
| `entity_relations` | `(source_entity_type, source_entity_id)` | B-Tree | جست‌وجوی روابط |

### ۱۲.۲ — ایندکس‌های Composed

```sql
-- برای نمای Today Tasks
CREATE INDEX idx_tasks_today ON tasks (user_id, status, due_date)
  WHERE status IN ('READY', 'SCHEDULED', 'IN_PROGRESS');

-- برای تقویم هفتگی
CREATE INDEX idx_calendar_weekly ON calendar_entries (calendar_id, start_at, end_at)
  WHERE deleted_at IS NULL;

-- برای Next Actions با Context
CREATE INDEX idx_tasks_next_actions ON tasks (user_id, status, context)
  WHERE status = 'READY' AND context IS NOT NULL;
```

---

## ۱۳. استراتژی مهاجرت داده‌ها

### ۱۳.۱ — نسخه‌بندی schema

| استراتژی | توضیح |
|---|---|
| **Migration Files** | هر تغییر یک فایل migration با timestamp |
| **Forward-only** | migrations فقط forward هستند |
| **Rollback Plan** | هر migration باید rollback script داشته باشد |
| **Version Tracking** | جدول `schema_migrations` برای پیگیری |

### ۱۳.۲ — استراتژی MVP

| مرحله | محتوا |
|---|---|
| **۱. Initial Schema** | تمام جدول‌های MVP |
| **۲. Seed Data** | پروفایل‌های آماده، خانواده‌های لیبل |
| **۳. Views/Materialized Views** | برای query های پرکاربرد |
| **۴. Triggers (minimal)** | فقط برای audit و auto-update |

### ۱۳.۳ — داده‌های Seed

- ۴ پروفایل آماده برنامه‌ریزی (Structured Day / Flexible Day / Focus Day / Recovery Day)
- ۸ خانواده لیبل (موضوعی، پروژه‌ای، زمینه‌ای، انرژی، زمانی، اولویتی، رفتاری، شخصی)
- ۵ Template یادداشت (Text / Research / Idea / Meeting / Journal)

---

## ۱۴. حریم خصوصی در مدل داده

### ۱۴.۱ — پیاده‌سازی Privacy Levels

```sql
-- View برای یادداشت‌های قابل پردازش AI
CREATE VIEW notes_ai_processable AS
SELECT * FROM notes
WHERE privacy_level != 'PRIVATE'
  AND ai_analysis_enabled = true
  AND archived_at IS NULL;

-- Trigger برای جلوگیری از AI analysis روی Private notes
CREATE OR REPLACE FUNCTION check_note_privacy_before_ai()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM notes
    WHERE id = NEW.note_id
    AND (privacy_level = 'PRIVATE' OR ai_analysis_enabled = false)
  ) THEN
    RAISE EXCEPTION 'Cannot create AI analysis for private or disabled notes';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_note_privacy
  BEFORE INSERT ON note_ai_analysis
  FOR EACH ROW EXECUTE FUNCTION check_note_privacy_before_ai();
```

### ۱۴.۲ — رمزنگاری

| نوع داده | رمزنگاری |
|---|---|
| **یادداشت‌های Private** | Application-level encryption |
| **اطلاعات شخصی** | Database-level encryption (at rest) |
| **ارتباطات** | TLS (in transit) |
| **Attachments** | S3 server-side encryption |

---

## ۱۵. نمونه‌های ERD

### ۱۵.۱ — ERD ماژول Calendar (مختصر)

```
┌─────────────┐       ┌─────────────────┐       ┌──────────────┐
│  calendars  │──1:N──│ calendar_entries │──1:1──│  schedules   │
│             │       │                 │       │              │
│ id (PK)     │       │ id (PK)         │       │ id (PK)      │
│ user_id (FK)│       │ calendar_id(FK) │       │ entry_id (FK)│
│ name        │       │ entry_type      │       │ start_at     │
│ timezone    │       │ title           │       │ end_at       │
│ default_view│       │ start_at        │       │ duration     │
└─────────────┘       │ end_at          │       └──────────────┘
                      │ origin          │
                      └─────────────────┘
                              │
                              │ 1:1 (nullable)
                              ▼
                      ┌──────────────────┐
                      │ recurrence_       │
                      │ patterns          │
                      │                  │
                      │ id (PK)          │
                      │ pattern_type    │
                      │ rule            │
                      └──────────────────┘
```

### ۱۵.۲ — ERD ماژول Tasks (مختصر)

```
┌──────────┐        ┌─────────────────┐       ┌─────────────────┐
│  tasks   │──1:N──│ task_progress_  │       │ task_dependencies│
│          │       │ steps           │       │                 │
│ id (PK)  │       │ id (PK)         │       │ id (PK)         │
│ user_id  │       │ task_id (FK)    │       │ task_id (FK)    │
│ title    │       │ step_number     │       │ depends_on_id  │
│ status   │       │ title           │       │ dependency_type │
│ due_date │       │ title           │       └─────────────────┘
│ scheduled│       └─────────────────┘
│ _slot_id │──1:1──→ calendar_entries (نام موجودیت دیگر)
│ parent_  │──self─→ tasks (Self-reference)
│ task_id  │
└──────────┘
```

### ۱۵.۳ — ERD روابط لیبل (مختصر)

```
┌──────────┐        ┌─────────────────┐        ┌─────────────────┐
│  labels  │──1:N──│ label_relations │──N:1──│ (any entity)     │
│          │       │                 │        │ notes/tasks/     │
│ id (PK)  │       │ id (PK)         │        │ events/...       │
│ user_id  │       │ label_id (FK)   │        │                  │
│ name     │       │ entity_type     │        │ (polymorphic)   │
│ family   │       │ entity_id       │        └─────────────────┘
└──────────┘       └─────────────────┘
```

---

## ۱۶. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تدوین اولیه مدل داده مفهومی و منطقی بر اساس معماری سیستم و ماژول‌ها؛ افزودن موجودیت users (§۸.۷)، اصلاح شمارش موجودیت‌ها (۳۲ دامنه) و همگام‌سازی با Physical Schema DDL |

---

## ۱۷. ارجاعات

### اسناد مرجع

- **System Architecture v1.0** — معماری کلی و لایه‌ها
- **Smart Adaptive Calendar Module v1.0** — CalendarEntry، Schedule، PlanningProfile
- **Task Management Module v1.0** — Task، سه فیلد اولویت، Progress Steps
- **Notes Module v1.0** — Note، Privacy Level، Attachments مستقل
- **Events Module v1.0** — Event، SuggestedEvent، Origin/Commitment
- **Labels & Workflows Module v1.0** — Label، LabelRelation، LabelWorkflow
- **Planning Engine Module v1.0** — ChangeSet، AutonomyPolicy

### الزامات مدل داده ثبت‌شده

۱. Labels به‌عنوان سرویس سراسری (جدول مستقل)
۲. Relations قابل توسعه (entity_relations با CUSTOM type)
۳. Attachments مستقل از Note
۴. Privacy Level در سطح Note (نه سرویس)
۵. تفکیک Task از Calendar Entry (scheduled_slot_id nullable)
۶. تفکیک Event از Calendar Entry (calendar_entry_id nullable)
۷. سه فیلد اولویت مجزا (user_priority، system_ranking، execution_readiness)
۸. Status مستقل از Schedule Status
۹. Change Set قبل از تغییر تقویم
۱۰. Schedule History برای audit trail

### اسناد بعدی

- **API Specification v1.0** (09_TECHNICAL_SPECIFICATIONS)
- **Physical Schema (PostgreSQL DDL)** (09_TECHNICAL_SPECIFICATIONS)
- **Migration Scripts** (09_TECHNICAL_SPECIFICATIONS)

---

*این سند به‌عنوان مرجع رسمی مدل داده یادآور شناخته می‌شود. شمای فیزیکی (DDL) در سند [Physical Schema DDL v1.0](../09_TECHNICAL_SPECIFICATIONS/Physical_Schema_DDL_v1.0.md) تدوین شده و هم‌خوانی موجودیت‌ها و ENUM ها با آن ممیزی شده است.*