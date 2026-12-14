# KAP-1 — Knowledge Base Foundation

**نسخه:** 1.0  
**وضعیت:** آماده پیاده‌سازی  
**تاریخ:** 2026-12-14  
**مرجع:** KAP Architecture (گفت‌وگوی طراحی)

---

## ۱. هدف

ساخت یک پایگاه دانش (Knowledge Base) قابل توسعه که Provider خارجی بتواند با استفاده از آن پاسخ‌های مبتنی بر شواهد علمی به کاربر بدهد — بدون ارسال داده خصوصی کاربر.

این فاز فقط **ساختار داده و محتوای اولیه** را ایجاد می‌کند. یکپارچه‌سازی با LlmClient (KAP-4) و AgentAskService (KAP-5) در فازهای بعدی است.

---

## ۲. خروجی‌های این فاز

| خروجی | فایل |
|---|---|
| Migration SQL | `backend/prisma/migrations/0016_knowledge_base/migration.sql` |
| Retriever logic | `backend/src/agent/knowledge/retriever-logic.ts` |
| Retriever service | `backend/src/agent/knowledge/retriever.service.ts` |
| Module | `backend/src/agent/knowledge/knowledge.module.ts` |
| Tests | `backend/src/agent/knowledge/retriever.spec.ts` |
| Seed data | `scripts/seed-knowledge.mjs` |
| Spec | `12_IMPLEMENTATION/KAP-1_Knowledge_Base_Specification_v1.0.md` |

---

## ۳. مدل داده

### ۳.۱ جدول `knowledge_entries`

```sql
CREATE TABLE knowledge_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category VARCHAR(50) NOT NULL,
  title VARCHAR(200) NOT NULL,
  summary VARCHAR(500) NOT NULL,
  content TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  language VARCHAR(5) NOT NULL DEFAULT 'fa',
  source_type VARCHAR(30) NOT NULL,
  source_ref TEXT,
  confidence NUMERIC(3,2) NOT NULL DEFAULT 0.50,
  is_active BOOLEAN NOT NULL DEFAULT true,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  CONSTRAINT kb_category_check CHECK (category IN (
    'adhd_research','planning_method','counsel_pattern',
    'task_decomposition','time_management','behavioral_nudge'
  )),
  CONSTRAINT kb_source_type_check CHECK (source_type IN (
    'scientific_paper','clinical_guideline','product_research','expert_input'
  )),
  CONSTRAINT kb_confidence_check CHECK (confidence >= 0.0 AND confidence <= 1.0),
  CONSTRAINT kb_language_check CHECK (language IN ('fa', 'en'))
);
```

### ۳.۲ جدول `knowledge_usage_log`

```sql
CREATE TABLE knowledge_usage_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  entry_ids UUID[] NOT NULL DEFAULT '{}',
  intent VARCHAR(30) NOT NULL,
  emotion VARCHAR(100),
  provider VARCHAR(50),
  tokens_used INT,
  response_accepted BOOLEAN NOT NULL DEFAULT true,
  rejection_reason VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

## ۴. Retriever — Tag-based Retrieval

هر intent به مجموعه‌ای از tags نگاشته می‌شود. COUNSEL با emotion-specific tags ترکیب می‌شود:

| Intent | Tags |
|---|---|
| COUNSEL (base) | emotional_support, non_punitive, reframing |
| COUNSEL + خسته | + fatigue, rest, energy_management |
| COUNSEL + شروع | + task_initiation, 2_minute_rule, micro_step |
| COUNSEL + عقب | + plan_recovery, self_compassion, forgiveness |
| COUNSEL + استرس | + anxiety, grounding, overwhelm |
| COUNSEL + گیر | + procrastination, unblock, momentum |
| COUNSEL + بی‌فایده | + self_compassion, achievement_review, reframing |
| CREATE | capture, frictionless, external_memory |
| PLAN | planning_method, time_blocking, capacity, energy_matching |
| QUERY (task) | task_overview, next_action |

PostgreSQL array overlap (`&&`) با GIN index — سریع و بدون embedding.

---

## ۵. Seed Data — ۲۵ entries

از ۵ منبع علمی پروژه (`01_RESEARCH/README.md`):

| Category | تعداد | نمونه‌ها |
|---|---|---|
| adhd_research | ۸ | Time Blindness, Task Initiation, Evidence Quality, Time Organization, Time Perception, Prospective Memory, Cognitive Load, Behavioral Reinforcement |
| counsel_pattern | ۵ | Non-Punitive Reframing, Fatigue Response, Plan Recovery, Overwhelm Reduction, Ethical Boundary |
| planning_method | ۴ | Energy Matching, Time Blocking, MIT, Pomodoro |
| task_decomposition | ۳ | Breakdown, First Physical Step, 2-Minute Rule |
| time_management | ۳ | Estimation Correction, Non-Punitive Reminders, Daily Review |
| behavioral_nudge | ۲ | Implementation Intentions, External Memory |

هر entry با `source_ref` و `confidence` (0.60-0.95).

---

## ۶. Tests — ۲۲ unit tests

```
✓ tagsForIntent: 13 tests
  - 7 intent mappings
  - 7 emotion-specific COUNSEL tags
  - deduplication

✓ selectBest: 9 tests
  - match_count ordering
  - confidence tie-breaking
  - limit enforcement
  - inactive exclusion
  - empty cases
```

---

## ۷. حریم خصوصی

- KB entries همگی PUBLIC هستند (تحقیقات منتشرشده)
- هیچ داده کاربر در KB نیست
- Retriever فقط entries فعال برمی‌گرداند
- Admin endpoints پشت guard (KAP-2)
- هر retrieval در `knowledge_usage_log` ثبت می‌شود

---

## ۸. فازهای بعدی

| فاز | تمرکز |
|---|---|
| KAP-2 | Admin CRUD API + guard |
| KAP-3 | Prompt Builder + Validator |
| KAP-4 | گسترش LlmClient با `generateResponse()` mode |
| KAP-5 | یکپارچه‌سازی با `AgentAskService.counsel()` |
| KAP-6 | یکپارچه‌سازی با planning explanation |
| KAP-7 | یکپارچه‌سازی با task breakdown |
| KAP-8 | UI: نمایش sources + شفافیت |

این فاز **تغییر رفتار محصول ایجاد نمی‌کند** — فقط زیرساخت اضافه می‌شود.
