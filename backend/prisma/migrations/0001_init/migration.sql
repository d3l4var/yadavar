-- YADAVAR Physical Schema v1.0 (canonical, extracted from 09_TECHNICAL_SPECIFICATIONS/Physical_Schema_DDL_v1.0.md)

-- ============================================================
-- YADAVAR Physical Schema v1.0
-- PostgreSQL 16.x | UTF-8 | LC_COLLATE: user locale
-- ============================================================

-- Extensions الزامی (Technical Stack Selection v1.0)
CREATE EXTENSION IF NOT EXISTS pgcrypto;      -- gen_random_uuid, digest
CREATE EXTENSION IF NOT EXISTS pg_trgm;       -- جست‌وجوی تقریبی فارسی/انگلیسی
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";   -- سازگاری ابزارهای خارجی
CREATE EXTENSION IF NOT EXISTS btree_gin;     -- ایندکس GIN ترکیبی

-- (فاز ۳) pgvector برای Semantic Index یادداشت‌ها
-- CREATE EXTENSION IF NOT EXISTS vector;

-- ---------- Calendar & Planning ----------
CREATE TYPE entry_type AS ENUM (
  'FIXED_COMMITMENT', 'FLEXIBLE_ACTIVITY', 'PROTECTED_TIME', 'SHARED_COMMITMENT'
);

CREATE TYPE planning_method_type AS ENUM (
  'TIME_BLOCKING', 'MIT', 'POMODORO', 'EISENHOWER', 'ENERGY_BASED', 'FLEXIBLE'
);

CREATE TYPE planning_rule_type AS ENUM (
  'FIXED_NON_MOVABLE', 'DAILY_FLOATING', 'FREE_TIME_PROTECTED',
  'REST_INCLUDED', 'DAILY_REVIEW'
);

CREATE TYPE autonomy_change_type AS ENUM (
  'FLOATING_MOVE', 'TIME_ADJUST', 'TASK_SPLIT', 'FIXED_CHANGE',
  'PRIORITY_CHANGE', 'FIXED_RESCHEDULE', 'DELETE', 'STYLE_CHANGE',
  'MULTI_DAY_REPLAN', 'PROTECTED_CHANGE'
);

CREATE TYPE autonomy_level AS ENUM (
  'AUTO', 'SUGGEST', 'USER_APPROVAL', 'FORBIDDEN'
);

CREATE TYPE change_set_trigger AS ENUM (
  'DELAY', 'CANCEL', 'RESCHEDULE', 'CAPACITY_CHANGE', 'USER_REQUEST'
);

CREATE TYPE change_set_status AS ENUM (
  'PROPOSED', 'AUTO_APPROVED', 'PENDING_USER', 'APPROVED', 'REJECTED', 'APPLIED'
);

CREATE TYPE change_item_type AS ENUM (
  'MOVE', 'RESCHEDULE', 'SPLIT', 'DELETE', 'INSERT'
);

CREATE TYPE impact_level AS ENUM ('LOW', 'MEDIUM', 'HIGH');

CREATE TYPE history_action AS ENUM (
  'CREATE', 'UPDATE', 'DELETE', 'MOVE', 'UNDO'
);

CREATE TYPE recurrence_kind AS ENUM (
  'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM'
);

-- ---------- Tasks ----------
CREATE TYPE task_status AS ENUM (
  'INBOX', 'READY', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED',
  'BLOCKED', 'STUCK', 'CANCELED', 'ARCHIVED'
);

CREATE TYPE priority_level AS ENUM ('LOW', 'MEDIUM', 'HIGH');
CREATE TYPE energy_level AS ENUM ('LOW', 'MEDIUM', 'HIGH');
CREATE TYPE recurrence_scope AS ENUM ('INSTANCE', 'SERIES');

CREATE TYPE task_dependency_type AS ENUM (
  'FINISH_TO_START', 'START_TO_START', 'FINISH_TO_FINISH'
);

-- ---------- Notes ----------
CREATE TYPE note_template_type AS ENUM (
  'TEXT', 'RESEARCH', 'IDEA', 'MEETING', 'JOURNAL'
);

CREATE TYPE privacy_level AS ENUM ('PUBLIC', 'STANDARD', 'PRIVATE');
CREATE TYPE attachment_kind AS ENUM ('IMAGE', 'FILE', 'AUDIO');

CREATE TYPE ai_analysis_type AS ENUM (
  'SUMMARY', 'SUGGESTED_LABELS', 'SUGGESTED_ACTIONS', 'SEMANTIC_INDEX'
);

-- ---------- Events ----------
CREATE TYPE event_origin AS ENUM ('PERSONAL', 'EXTERNAL', 'SUGGESTED');
CREATE TYPE commitment_status AS ENUM ('TENTATIVE', 'CONFIRMED');

CREATE TYPE event_status AS ENUM (
  'SUGGESTED', 'TENTATIVE', 'CONFIRMED', 'IN_PROGRESS',
  'COMPLETED', 'CANCELED', 'ARCHIVED'
);

CREATE TYPE attendee_status AS ENUM ('PENDING', 'CONFIRMED', 'DECLINED');

CREATE TYPE discovery_decision AS ENUM (
  'PENDING', 'ACCEPTED', 'REJECTED', 'SAVED_FOR_LATER'
);

-- ---------- Cross-cutting ----------
CREATE TYPE label_family AS ENUM (
  'SUBJECT', 'PROJECT', 'CONTEXT', 'ENERGY', 'TIME',
  'PRIORITY', 'BEHAVIORAL', 'PERSONAL', 'CUSTOM'
);

CREATE TYPE labeled_entity AS ENUM (
  'NOTE', 'TASK', 'EVENT', 'CALENDAR_ENTRY', 'PROJECT'
);

CREATE TYPE label_workflow_type AS ENUM ('PROJECT', 'CATALYST', 'CUSTOM');

CREATE TYPE entity_relation_kind AS ENUM (
  'NOTE_TO_TASK', 'TASK_TO_NOTE', 'TASK_TO_CALENDAR', 'CALENDAR_TO_NOTE',
  'EVENT_TO_TASK', 'EVENT_TO_NOTE', 'CUSTOM'
);

CREATE TYPE notification_type AS ENUM (
  'TIME_BASED', 'PREPARATION_BASED', 'CONTEXT_BASED', 'RECOVERY_BASED'
);

CREATE TYPE notification_status AS ENUM (
  'PENDING', 'SENT', 'READ', 'DISMISSED'
);

CREATE TYPE project_status AS ENUM (
  'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED'
);

-- ---------- Users ----------
CREATE TYPE user_status AS ENUM ('ACTIVE', 'SUSPENDED', 'DELETED');

-- ============================================================
-- ۵.۱ — users
-- مرجع: System Architecture v1.0 (User Management)
-- همه جداول دیگر به این جدول ارجاع دارند
-- ============================================================
CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           VARCHAR(255) NOT NULL,
  password_hash   VARCHAR(255) NOT NULL,          -- argon2id (Stack: ADR-T01)
  display_name    VARCHAR(100),
  timezone        VARCHAR(50)  NOT NULL DEFAULT 'Asia/Tehran',
  locale          VARCHAR(10)  NOT NULL DEFAULT 'fa',
  preferences     JSONB,                          -- تنظیمات عمومی (اعلان، نمای پیش‌فرض)
  status          user_status  NOT NULL DEFAULT 'ACTIVE',
  last_login_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ,                    -- حذف نرم: حق فراموشی با انصراف ۳۰ روزه
  CONSTRAINT uk_users_email UNIQUE (email)
);

CREATE INDEX idx_users_status ON users (status) WHERE deleted_at IS NULL;

-- ============================================================
-- ۶.۱ — recurrence_patterns (پیش از calendar_entries؛ FK مشترک
--       با tasks و events) — Data Model §۴.۱۱
-- ============================================================
CREATE TABLE recurrence_patterns (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern_type recurrence_kind NOT NULL,
  rule         JSONB NOT NULL,                  -- RRULE (RFC 5545) به‌صورت JSON
  start_date   DATE NOT NULL,
  end_date     DATE,                            -- NULL = بدون پایان
  exceptions   JSONB,                           -- تاریخ‌های مستثنی
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- ۶.۲ — calendars — Data Model §۴.۱
-- ============================================================
CREATE TABLE calendars (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          VARCHAR(100) NOT NULL,
  timezone      VARCHAR(50)  NOT NULL,
  default_view  VARCHAR(20)  NOT NULL DEFAULT 'week',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_calendars_user_name UNIQUE (user_id, name)
);

-- ============================================================
-- ۶.۳ — calendar_entries (جدول مرکزی؛ چهار نوع موجودیت زمانی)
--       Data Model §۴.۲
-- ============================================================
CREATE TABLE calendar_entries (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id            UUID NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  entry_type             entry_type NOT NULL,
  title                  VARCHAR(200) NOT NULL,
  description            TEXT,
  start_at               TIMESTAMPTZ NOT NULL,
  end_at                 TIMESTAMPTZ NOT NULL,
  all_day                BOOLEAN     NOT NULL DEFAULT false,
  is_recurring           BOOLEAN     NOT NULL DEFAULT false,
  recurrence_pattern_id  UUID REFERENCES recurrence_patterns(id) ON DELETE SET NULL,
  location               VARCHAR(200),
  metadata               JSONB,
  source_entity_type     VARCHAR(50),          -- TASK / EVENT / NOTE
  source_entity_id       UUID,
  confidence             DECIMAL(3,2),         -- برای پیشنهادهای موتور
  origin                 VARCHAR(20) NOT NULL DEFAULT 'user'
                           CHECK (origin IN ('user','planning_engine','automation')),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at             TIMESTAMPTZ,
  CONSTRAINT chk_entry_time_order CHECK (end_at >= start_at),
  CONSTRAINT chk_entry_confidence CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  CONSTRAINT chk_entry_recurring CHECK (
    is_recurring = false OR recurrence_pattern_id IS NOT NULL
  )
);

-- ============================================================
-- ۶.۴ — schedules — Data Model §۴.۳
-- ============================================================
CREATE TABLE schedules (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_entry_id  UUID NOT NULL REFERENCES calendar_entries(id) ON DELETE CASCADE,
  start_at           TIMESTAMPTZ NOT NULL,
  end_at             TIMESTAMPTZ NOT NULL,
  duration_minutes   INTEGER NOT NULL,
  time_window_start  TIMESTAMPTZ,              -- Flexible Activity
  time_window_end    TIMESTAMPTZ,
  is_approximate     BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT chk_schedule_time_order CHECK (end_at > start_at),
  CONSTRAINT chk_schedule_duration CHECK (duration_minutes > 0),
  CONSTRAINT chk_schedule_window CHECK (
    (time_window_start IS NULL AND time_window_end IS NULL) OR
    (time_window_start IS NOT NULL AND time_window_end IS NOT NULL
       AND time_window_end > time_window_start)
  )
);

-- ============================================================
-- ۶.۵ — planning_profiles — Data Model §۴.۴
--       نسخه‌بندی پروفایل؛ تغییر سبک داده قبلی را بازنویسی نمی‌کند
-- ============================================================
CREATE TABLE planning_profiles (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       VARCHAR(100) NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- فقط یک پروفایل فعال برای هر کاربر
CREATE UNIQUE INDEX uk_profiles_one_active
  ON planning_profiles (user_id) WHERE is_active = true;

-- ============================================================
-- ۶.۶ — planning_methods — Data Model §۴.۵
-- ============================================================
CREATE TABLE planning_methods (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id    UUID NOT NULL REFERENCES planning_profiles(id) ON DELETE CASCADE,
  method_type   planning_method_type NOT NULL,
  is_enabled    BOOLEAN NOT NULL DEFAULT true,
  configuration JSONB,
  CONSTRAINT uk_methods_profile_type UNIQUE (profile_id, method_type)
);

-- ============================================================
-- ۶.۷ — planning_rules — Data Model §۴.۶
-- ============================================================
CREATE TABLE planning_rules (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES planning_profiles(id) ON DELETE CASCADE,
  rule_type  planning_rule_type NOT NULL,
  rule_value JSONB NOT NULL
);

-- ============================================================
-- ۶.۸ — autonomy_policies (Autonomy Gateway)
--       Data Model §۴.۷ — سیاست هر نوع تغییر برای هر پروفایل
-- ============================================================
CREATE TABLE autonomy_policies (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id     UUID NOT NULL REFERENCES planning_profiles(id) ON DELETE CASCADE,
  change_type    autonomy_change_type NOT NULL,
  autonomy_level autonomy_level NOT NULL,
  CONSTRAINT uk_autonomy_profile_change UNIQUE (profile_id, change_type)
);

-- ============================================================
-- ۶.۹ — change_sets (Change Set قبل از اعمال تغییر)
--       Data Model §۴.۸
-- ============================================================
CREATE TABLE change_sets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger_type    change_set_trigger NOT NULL,
  status          change_set_status NOT NULL DEFAULT 'PROPOSED',
  impact_analysis JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at      TIMESTAMPTZ,
  applied_at      TIMESTAMPTZ
);

CREATE INDEX idx_change_sets_user_pending
  ON change_sets (user_id, status)
  WHERE status IN ('PROPOSED', 'PENDING_USER');

-- ============================================================
-- ۶.۱۰ — change_set_items — Data Model §۴.۹
-- ============================================================
CREATE TABLE change_set_items (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_set_id      UUID NOT NULL REFERENCES change_sets(id) ON DELETE CASCADE,
  change_type        change_item_type NOT NULL,
  target_entity_type VARCHAR(50) NOT NULL,
  target_entity_id   UUID NOT NULL,
  from_state         JSONB,
  to_state           JSONB NOT NULL,
  reason             TEXT NOT NULL,            -- توضیح‌پذیری (اصل P5)
  confidence         DECIMAL(3,2) NOT NULL,
  impact_level       impact_level NOT NULL,
  CONSTRAINT chk_item_confidence CHECK (confidence BETWEEN 0 AND 1)
);

CREATE INDEX idx_change_set_items_set ON change_set_items (change_set_id);
CREATE INDEX idx_change_set_items_target
  ON change_set_items (target_entity_type, target_entity_id);

-- ============================================================
-- ۶.۱۱ — schedule_history (Audit Trail تغییرات تقویم)
--        Data Model §۴.۱۰
-- ============================================================
CREATE TABLE schedule_history (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_entry_id  UUID NOT NULL REFERENCES calendar_entries(id) ON DELETE CASCADE,
  change_set_id      UUID REFERENCES change_sets(id) ON DELETE SET NULL,
  action             history_action NOT NULL,
  previous_state     JSONB,
  new_state          JSONB,
  origin             VARCHAR(20) NOT NULL
                       CHECK (origin IN ('user','planning_engine','automation')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_schedule_history_entry
  ON schedule_history (calendar_entry_id, created_at DESC);

-- ============================================================
-- ۷.۱ — tasks — Data Model §۵.۱
--       سه فیلد اولویت مجزا؛ status مستقل از Schedule
-- ============================================================
CREATE TABLE tasks (
  id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                         VARCHAR(500) NOT NULL,
  description                   TEXT,
  status                        task_status NOT NULL DEFAULT 'INBOX',
  user_priority                 priority_level,          -- اولویت کاربر
  system_ranking                DECIMAL(5,2),            -- رتبه موتور برنامه‌ریزی
  execution_readiness           DECIMAL(3,2),            -- 0..1
  estimated_duration_minutes    INTEGER,
  actual_duration_minutes       INTEGER,
  due_date                      TIMESTAMPTZ,             -- تعهد بیرونی
  preferred_time_window_start   TIMESTAMPTZ,
  preferred_time_window_end     TIMESTAMPTZ,
  scheduled_slot_id             UUID REFERENCES calendar_entries(id) ON DELETE SET NULL,
  energy_level                  energy_level,
  context                       VARCHAR(100),            -- "home" / "work" / ...
  parent_task_id                UUID REFERENCES tasks(id) ON DELETE CASCADE,
  is_recurring                  BOOLEAN NOT NULL DEFAULT false,
  recurrence_pattern_id         UUID REFERENCES recurrence_patterns(id) ON DELETE SET NULL,
  recurrence_type               recurrence_scope,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at                  TIMESTAMPTZ,
  deleted_at                    TIMESTAMPTZ,
  CONSTRAINT chk_task_estimated CHECK (
    estimated_duration_minutes IS NULL OR estimated_duration_minutes > 0
  ),
  CONSTRAINT chk_task_actual CHECK (
    actual_duration_minutes IS NULL OR actual_duration_minutes > 0
  ),
  CONSTRAINT chk_task_readiness CHECK (
    execution_readiness IS NULL OR execution_readiness BETWEEN 0 AND 1
  ),
  CONSTRAINT chk_task_window CHECK (
    (preferred_time_window_start IS NULL AND preferred_time_window_end IS NULL) OR
    (preferred_time_window_start IS NOT NULL AND preferred_time_window_end IS NOT NULL
       AND preferred_time_window_end > preferred_time_window_start)
  ),
  CONSTRAINT chk_task_completed CHECK (
    (status = 'COMPLETED') = (completed_at IS NOT NULL)
  ),
  CONSTRAINT chk_task_recurring CHECK (
    is_recurring = false OR recurrence_pattern_id IS NOT NULL
  ),
  CONSTRAINT chk_task_no_self_parent CHECK (parent_task_id IS DISTINCT FROM id)
);

-- ============================================================
-- ۷.۲ — task_dependencies — Data Model §۵.۲
-- ============================================================
CREATE TABLE task_dependencies (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id              UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_task_id   UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  dependency_type      task_dependency_type NOT NULL,
  CONSTRAINT uk_task_dependency UNIQUE (task_id, depends_on_task_id),
  CONSTRAINT chk_dependency_no_self CHECK (task_id <> depends_on_task_id)
);

-- ============================================================
-- ۷.۳ — task_progress_steps (پیشرفت گام‌به‌گام؛ بدون درصد)
--       Data Model §۵.۳ — تصمیم Tasks v1.0
-- ============================================================
CREATE TABLE task_progress_steps (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id      UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  step_number  INTEGER NOT NULL,
  title        VARCHAR(500) NOT NULL,
  is_completed BOOLEAN NOT NULL DEFAULT false,
  completed_at TIMESTAMPTZ,
  CONSTRAINT uk_step_number UNIQUE (task_id, step_number),
  CONSTRAINT chk_step_number CHECK (step_number > 0),
  CONSTRAINT chk_step_completed CHECK (
    (is_completed = true AND completed_at IS NOT NULL) OR
    (is_completed = false AND completed_at IS NULL)
  )
);

-- ============================================================
-- ۷.۴ — recurring_task_instances — Data Model §۵.۴
-- ============================================================
CREATE TABLE recurring_task_instances (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_task_id    UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  instance_date     DATE NOT NULL,
  instance_task_id  UUID REFERENCES tasks(id) ON DELETE SET NULL,
  CONSTRAINT uk_recurring_instance UNIQUE (parent_task_id, instance_date)
);

-- ============================================================
-- ۸.۱ — note_folders — Data Model §۶.۲
-- ============================================================
CREATE TABLE note_folders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,
  parent_folder_id  UUID REFERENCES note_folders(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- ۸.۲ — notes — Data Model §۶.۱
--       سه سطح حریم خصوصی در سطح موجودیت
-- ============================================================
CREATE TABLE notes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title               VARCHAR(500),               -- اختیاری در Quick Capture
  content             TEXT NOT NULL,
  template_type       note_template_type NOT NULL DEFAULT 'TEXT',
  folder_id           UUID REFERENCES note_folders(id) ON DELETE SET NULL,
  privacy_level       privacy_level NOT NULL DEFAULT 'PUBLIC',
  ai_analysis_enabled BOOLEAN NOT NULL DEFAULT true,
  is_pinned           BOOLEAN NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at         TIMESTAMPTZ,
  CONSTRAINT chk_notes_content_not_empty CHECK (length(btrim(content)) > 0)
);

-- ============================================================
-- ۸.۳ — note_links — Data Model §۶.۳
-- ============================================================
CREATE TABLE note_links (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_note_id  UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  target_note_id  UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  link_type       VARCHAR(50),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_note_link UNIQUE (source_note_id, target_note_id),
  CONSTRAINT chk_note_link_no_self CHECK (source_note_id <> target_note_id)
);

-- ============================================================
-- ۸.۴ — attachments (موجودیت مستقل از Note)
--       Data Model §۶.۴ — تصمیم Notes v1.0
-- ============================================================
CREATE TABLE attachments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_id      UUID REFERENCES notes(id) ON DELETE CASCADE,  -- NULL = بدون Note
  file_name    VARCHAR(255) NOT NULL,
  file_type    attachment_kind NOT NULL,
  file_size    BIGINT NOT NULL,
  storage_path VARCHAR(500) NOT NULL,          -- مسیر منطقی S3/MinIO (بدون secret)
  mime_type    VARCHAR(100) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_attachment_size CHECK (file_size >= 0)
);

CREATE INDEX idx_attachments_user ON attachments (user_id, created_at DESC);
CREATE INDEX idx_attachments_note ON attachments (note_id) WHERE note_id IS NOT NULL;

-- ============================================================
-- ۸.۵ — note_ai_analysis (فاز ۲ و ۳)
--       Data Model §۶.۵ — فقط برای یادداشت‌های غیرPRIVATE
--       اعمال سیاست با تریگر §۱۳.۲
-- ============================================================
CREATE TABLE note_ai_analysis (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id       UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  analysis_type ai_analysis_type NOT NULL,
  result        JSONB NOT NULL,
  confidence    DECIMAL(3,2),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_ai_confidence CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1)
);

CREATE INDEX idx_note_ai_note ON note_ai_analysis (note_id, analysis_type);

-- ============================================================
-- ۹.۱ — events — Data Model §۷.۱
--       تفکیک Event از Calendar Entry (calendar_entry_id nullable)
-- ============================================================
CREATE TABLE events (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                 VARCHAR(200) NOT NULL,
  description           TEXT,
  origin                event_origin NOT NULL,
  event_type            VARCHAR(50) NOT NULL,   -- MEETING / CLASS / SOCIAL / ...
  commitment_status     commitment_status NOT NULL DEFAULT 'TENTATIVE',
  status                event_status NOT NULL DEFAULT 'TENTATIVE',
  start_at              TIMESTAMPTZ,            -- NULL = Event بدون زمان
  end_at                TIMESTAMPTZ,
  all_day               BOOLEAN NOT NULL DEFAULT false,
  location              VARCHAR(200),
  calendar_entry_id     UUID REFERENCES calendar_entries(id) ON DELETE SET NULL,
  is_recurring          BOOLEAN NOT NULL DEFAULT false,
  recurrence_pattern_id UUID REFERENCES recurrence_patterns(id) ON DELETE SET NULL,
  source                VARCHAR(100),           -- برای Suggested Events
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  canceled_at           TIMESTAMPTZ,
  CONSTRAINT chk_event_time_order CHECK (
    end_at IS NULL OR start_at IS NULL OR end_at > start_at
  ),
  CONSTRAINT chk_event_recurring CHECK (
    is_recurring = false OR recurrence_pattern_id IS NOT NULL
  ),
  CONSTRAINT chk_event_canceled CHECK (
    (status = 'CANCELED') = (canceled_at IS NOT NULL)
  )
);

-- ============================================================
-- ۹.۲ — suggested_events (موجودیت مستقل؛ هنوز Event نیست)
--       Data Model §۷.۲ — تصمیم Events v1.0
-- ============================================================
CREATE TABLE suggested_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source             VARCHAR(100) NOT NULL,     -- discovery engine source
  title              VARCHAR(200) NOT NULL,
  description        TEXT,
  category           VARCHAR(50) NOT NULL,      -- cinema / exhibition / concert / ...
  start_at           TIMESTAMPTZ NOT NULL,
  end_at             TIMESTAMPTZ NOT NULL,
  location           VARCHAR(200),
  url                VARCHAR(500),
  discovery_metadata JSONB,                     -- matching score, reasons
  user_decision      discovery_decision NOT NULL DEFAULT 'PENDING',
  decided_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_suggested_time_order CHECK (end_at > start_at)
);

CREATE INDEX idx_suggested_events_user_pending
  ON suggested_events (user_id, created_at DESC) WHERE user_decision = 'PENDING';

-- ============================================================
-- ۹.۳ — event_attendees — Data Model §۷.۳
-- ============================================================
CREATE TABLE event_attendees (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name     VARCHAR(200) NOT NULL,
  email    VARCHAR(255),
  status   attendee_status NOT NULL DEFAULT 'PENDING'
);

CREATE INDEX idx_event_attendees_event ON event_attendees (event_id);

-- ============================================================
-- ۹.۴ — event_preparations (اختیاری) — Data Model §۷.۴
-- ============================================================
CREATE TABLE event_preparations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  template_type VARCHAR(50) NOT NULL,
  is_enabled    BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_event_preparation UNIQUE (event_id, template_type)
);

-- ============================================================
-- ۹.۵ — event_followups (اختیاری) — Data Model §۷.۵
-- ============================================================
CREATE TABLE event_followups (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  template_type VARCHAR(50) NOT NULL,
  is_enabled    BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_event_followup UNIQUE (event_id, template_type)
);

-- ============================================================
-- ۱۰.۱ — labels (سرویس سراسری) — Data Model §۸.۱
-- ============================================================
CREATE TABLE labels (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              VARCHAR(100) NOT NULL,
  family            label_family NOT NULL,
  color             VARCHAR(20),
  description       TEXT,
  workflow_enabled  BOOLEAN NOT NULL DEFAULT false,
  is_custom_family  BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_user_label_name UNIQUE (user_id, name)
);

CREATE INDEX idx_labels_user_family ON labels (user_id, family);

-- ============================================================
-- ۱۰.۲ — label_relations (پیوند لیبل با هر موجودیت)
--        Data Model §۸.۲ — polymorphic بدون FK فیزیکی
-- ============================================================
CREATE TABLE label_relations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label_id          UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  entity_type       labeled_entity NOT NULL,
  entity_id         UUID NOT NULL,
  relation_metadata JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_label_relation UNIQUE (label_id, entity_type, entity_id)
);

CREATE INDEX idx_label_relations_entity
  ON label_relations (entity_type, entity_id);

-- ============================================================
-- ۱۰.۳ — label_workflows — Data Model §۸.۳
-- ============================================================
CREATE TABLE label_workflows (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label_id           UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  workflow_type      label_workflow_type NOT NULL,
  trigger_conditions JSONB,
  actions            JSONB NOT NULL,
  is_active          BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT uk_label_workflow UNIQUE (label_id, workflow_type)
);

-- ============================================================
-- ۱۰.۴ — entity_relations (مدل قابل توسعه روابط)
--        Data Model §۸.۴ — افزودن نوع جدید بدون تغییر schema
-- ============================================================
CREATE TABLE entity_relations (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  relation_type      entity_relation_kind NOT NULL,
  source_entity_type VARCHAR(50) NOT NULL,
  source_entity_id   UUID NOT NULL,
  target_entity_type VARCHAR(50) NOT NULL,
  target_entity_id   UUID NOT NULL,
  relation_metadata  JSONB,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_entity_relation UNIQUE (
    relation_type, source_entity_type, source_entity_id,
    target_entity_type, target_entity_id
  )
);

CREATE INDEX idx_entity_relations_source
  ON entity_relations (source_entity_type, source_entity_id);
CREATE INDEX idx_entity_relations_target
  ON entity_relations (target_entity_type, target_entity_id);
CREATE INDEX idx_entity_relations_type ON entity_relations (relation_type);

-- ============================================================
-- ۱۰.۵ — notifications — Data Model §۸.۵
-- ============================================================
CREATE TABLE notifications (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_type notification_type NOT NULL,
  title             VARCHAR(200) NOT NULL,
  body              TEXT NOT NULL,
  entity_type       VARCHAR(50),
  entity_id         UUID,
  scheduled_at      TIMESTAMPTZ NOT NULL,
  sent_at           TIMESTAMPTZ,
  read_at           TIMESTAMPTZ,
  status            notification_status NOT NULL DEFAULT 'PENDING',
  CONSTRAINT chk_notification_read CHECK (read_at IS NULL OR sent_at IS NOT NULL)
);

-- صف کاری Scheduler یادآوری‌ها
CREATE INDEX idx_notifications_due
  ON notifications (scheduled_at) WHERE status = 'PENDING';
CREATE INDEX idx_notifications_user
  ON notifications (user_id, scheduled_at DESC);

-- ============================================================
-- ۱۰.۶ — projects — Data Model §۸.۶
-- ============================================================
CREATE TABLE projects (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        VARCHAR(200) NOT NULL,
  description TEXT,
  start_date  DATE,
  end_date    DATE,
  status      project_status NOT NULL DEFAULT 'ACTIVE',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_project_dates CHECK (
    end_date IS NULL OR start_date IS NULL OR end_date >= start_date
  )
);

-- ============================================================
-- ۱۱.۱ — schema_migrations (Data Model §۱۳.۱)
--        پیگیری نسخه مهاجرت‌ها؛ Forward-only
-- ============================================================
CREATE TABLE schema_migrations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version    VARCHAR(255) NOT NULL,          -- مثل 20261209120000
  name       VARCHAR(255) NOT NULL,          -- نام migration
  checksum   VARCHAR(64),                    -- SHA-256 محتوای migration
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_migration_version UNIQUE (version)
);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- اعمال روی همه جداول دارای updated_at
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','recurrence_patterns','calendars','calendar_entries',
    'planning_profiles','tasks','notes','events','projects'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%s_updated_at
         BEFORE UPDATE ON %I
         FOR EACH ROW EXECUTE FUNCTION set_updated_at();', t, t
    );
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION check_note_privacy_before_ai()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM notes
    WHERE id = NEW.note_id
      AND (privacy_level = 'PRIVATE' OR ai_analysis_enabled = false)
  ) THEN
    RAISE EXCEPTION
      'AI analysis forbidden for private or opt-out notes (note_id=%)', NEW.note_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_note_privacy
  BEFORE INSERT ON note_ai_analysis
  FOR EACH ROW EXECUTE FUNCTION check_note_privacy_before_ai();

-- ============================================================
-- ۱۴.۱ — یادداشت‌های قابل پردازش AI (Data Model §۱۴.۱)
-- ============================================================
CREATE VIEW notes_ai_processable AS
SELECT id, user_id, title, content, template_type, privacy_level,
       created_at, updated_at
FROM notes
WHERE privacy_level <> 'PRIVATE'
  AND ai_analysis_enabled = true
  AND archived_at IS NULL;

-- ---------- Calendar ----------
CREATE INDEX idx_calendar_entries_calendar_id_start_at
  ON calendar_entries (calendar_id, start_at);
CREATE INDEX idx_calendar_entries_entry_type
  ON calendar_entries (entry_type);
CREATE INDEX idx_calendar_entries_source
  ON calendar_entries (source_entity_type, source_entity_id);

-- نمای هفتگی: فقط ردیف‌های زنده
CREATE INDEX idx_calendar_weekly
  ON calendar_entries (calendar_id, start_at, end_at)
  WHERE deleted_at IS NULL;

-- ---------- Tasks ----------
CREATE INDEX idx_tasks_user_id_status    ON tasks (user_id, status);
CREATE INDEX idx_tasks_user_id_due_date  ON tasks (user_id, due_date);
CREATE INDEX idx_tasks_parent_task_id    ON tasks (parent_task_id);
CREATE INDEX idx_tasks_scheduled_slot_id ON tasks (scheduled_slot_id);
CREATE INDEX idx_tasks_user_id_context   ON tasks (user_id, context);

-- نمای Today: فقط سه وضعیت اقدام‌پذیر
CREATE INDEX idx_tasks_today
  ON tasks (user_id, status, due_date)
  WHERE status IN ('READY', 'SCHEDULED', 'IN_PROGRESS') AND deleted_at IS NULL;

-- Context-filtered Next Actions (F09)
CREATE INDEX idx_tasks_next_actions
  ON tasks (user_id, status, context)
  WHERE status = 'READY' AND context IS NOT NULL;

-- Quick Wins (F13): زیر ۲ دقیقه
CREATE INDEX idx_tasks_quick_wins
  ON tasks (user_id, status, estimated_duration_minutes)
  WHERE estimated_duration_minutes IS NOT NULL
    AND estimated_duration_minutes <= 2
    AND status IN ('INBOX','READY');

-- Stuck detection (وضعیت Stuck + Continue Assist)
CREATE INDEX idx_tasks_stuck
  ON tasks (user_id, status, updated_at)
  WHERE status IN ('IN_PROGRESS','BLOCKED');

-- ---------- Notes ----------
CREATE INDEX idx_notes_user_id_created_at
  ON notes (user_id, created_at DESC);
CREATE INDEX idx_notes_user_id_template_type
  ON notes (user_id, template_type);
CREATE INDEX idx_notes_user_id_privacy_level
  ON notes (user_id, privacy_level);

-- جست‌وجوی متنی فارسی: trigram (substring) + FTS ساده
CREATE INDEX idx_notes_fulltext_trgm
  ON notes USING gin (content gin_trgm_ops);
CREATE INDEX idx_notes_fts
  ON notes USING gin (to_tsvector('simple', content));

-- ---------- Events ----------
CREATE INDEX idx_events_user_id_start_at     ON events (user_id, start_at);
CREATE INDEX idx_events_origin               ON events (origin);
CREATE INDEX idx_events_commitment_status    ON events (commitment_status);
CREATE INDEX idx_events_calendar_entry_id    ON events (calendar_entry_id);
