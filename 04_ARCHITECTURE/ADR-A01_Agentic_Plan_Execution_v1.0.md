# ADR-A01 — اجرای آژانسی با الگوی Plan-then-Execute

| فیلد | مقدار |
|---|---|
| وضعیت | پیشنهادی (Proposed) |
| تاریخ | ۱۴۰۵-۰۹-۲۵ (۱۵ دسامبر ۲۰۲۶) |
| نویسنده | D3l4VAR |
| مرتبط با | ADR-005 (AI افزاینده)، ADR-006 (Privacy-by-Design)، ADR-S04 (Autonomy Gateway)، Issue #24 (KAP) |
| جایگزین می‌کند | هیچ — این فاز جدید است، نه بازنویسی |
| مسیر ارتقا | AX-1 → AX-5 (۶-۸ هفته نیم‌وقت) |

## ۱. زمینه و مسئله

### ۱.۱ وضعیت فعلی عامل هوشمند

`POST /agent/ask` یک **pipeline خطی تک‌مرحله‌ای** است:

```
user question → intent classifier (rule-based، ۷ intent)
            → tool match (یک ابزار)
            → execute
            → answer
```

این مدل با اصول تأییدشدهٔ پروژه (ADR-006 Privacy، ADR-S04 Autonomy، ADR-005 AI افزاینده) همسوست و آن را حفظ می‌کند. ولی وقتی کاربر می‌خواهد یک کار چندمرحله‌ای انجام دهد — مثلاً «سه تا وظیفهٔ فردا رو ببین و برای هرکدوم یه بلاک دو ساعته بساز و یادآورشون رو تنظیم کن» — فعلاً ممکن نیست. کاربر باید سه بار جدا پرسید، سه بار جدا proposal ساخت، سه بار جدا approve کرد. این بار شناختی برای کاربر ADHD سنگین است و دقیقاً برخلاف اصل محصول «اقدام بعدی روشن» است.

### ۱.۲ محدودیت‌هایی که قصد داریم بشکنیم

| محدودیت فعلی | دلیل طراحی فعلی | چرا الآن محدودکننده است |
|---|---|---|
| فقط ۱ intent → ۱ tool per turn | predictability، scope tightening | کاربر نمی‌تواند کار چندمرحله‌ای انجام دهد |
| Server مکالمه را ذخیره نمی‌کند | privacy — حرف‌های کاربر روی سرور نماند | ضمیر و ارجاع میان چند turn کار نمی‌کند |
| Write نیاز به propose-approve per action دارد | autonomy — کاربر کنترل دارد | بار تصمیم‌گیری برای کاربر ADHD |
| فقط `question + tool names` به provider می‌رود | privacy — عنوان task روی سرور می‌ماند | برای reasoning چندمرحله‌ای، provider باید بداند چه می‌خواهد انجام دهد |
| Intent classifier rule-based داخل سرور | deterministic، auditable | ناتوان در سؤالات خارج از سناریوهای تست‌شده |

### ۱.۳ مسئله

**چگونه عامل هوشمند را از یک جعبهٔ ابزار تک‌مرحله‌ای به یک همکار آژانسی چندمرحله‌ای ارتقا دهیم، به‌طوری که:**

1. کاربر بتواند سؤالات آزاد (خارج از سناریوهای تست‌شده) بپرسد
2. عامل بتواند چند ابزار پشت سر هم در یک turn صدا بزند
3. اصول Privacy، Autonomy و Audit حفظ شوند
4. مسیر fallback همیشه وجود داشته باشد
5. برای کاربر ADHD، بار شناختی کاهش یابد نه افزایش

## ۲. تصمیم

**الگوی Plan-then-Execute** را به‌عنوان نقطهٔ شروع اتخاذ می‌کنیم، نه ReAct loop کامل. عامل ابتدا یک **plan** تولید می‌کند (با tool schemas، نه user data)، کاربر plan را می‌بیند و یک‌بار approve می‌کند (نه per-action)، سپس executor مرحله به مرحله اجرا می‌کند. در فاز AX-5 به‌صورت اختیاری می‌توانیم ReAct loop کامل را برای intent‌های پیچیده اضافه کنیم.

### ۲.۱ جریان اصلی

```
user: «سه تا وظیفه فردا رو ببین و بلاک دو ساعته بساز»

POST /agent/converse
  body: { message, conversation_id?, locale, context? }

server:
  1. intent classification
     - rule-based: اگر با ۷ intent فعلی match شد → همان مسیر موجود
     - اگر match نشد → intent جدید: MULTI_STEP_PLAN
  2. اگر intent = MULTI_STEP_PLAN:
     - LLM call با tool schemas (نه user data)
       prompt: "User wants: <message>. Available tools: <list with shapes>. Produce a plan."
       output: { steps: [{tool, input_shape, input?, why, kind: read|write}, ...] }
     - validation با Zod
     - برای هر step:
       * scope check
       * privacy check (چه داده‌ای نیاز است؟)
       * اگر نیاز به user data دارد → label as "needs_data"
     - ذخیره plan در DB (status: PENDING)
     - return plan to user
  3. user approves (همه یا زیرمجموعه‌ای از steps)
     POST /agent/plans/:id/approve
  4. executor مرحله به مرحله اجرا می‌کند:
     - read steps → execute immediately
     - write steps → batch propose → batch approve (یک کلیک)
  5. final answer با:
     - citations (چه خوانده شد)
     - sources (KB entries اگر از KB استفاده شد)
     - tool_calls log (چه اجرا شد)
     - plan_undo_token (برای undo کل plan)
```

### ۲.۲ چرا Plan-then-Execute، نه ReAct کامل

| معیار | Plan-then-Execute | ReAct کامل |
|---|---|---|
| Privacy | sender: tool names + parameter shapes | sender: tool names + parameter values + results |
| Autonomy | یک approval در سطح plan | approval در هر step یا بدون approval |
| Audit | ۱ row per plan + N rows per step | پیچیده — ردیف‌های متعدد با parent-child |
| Cost | ۱ LLM call برای plan + N tool exec | چند LLM call (thinking + tool + result) |
| Latency | ۲-۳ ثانیه برای plan + سریع برای exec | ۵-۱۰ ثانیه per iteration |
| ADHD-safety | کاربر plan را قبل از اجرا می‌بیند | کاربر ممکن است mid-loop از دست بدهد |
| Fail-closed | plan نامعتبر → template fallback | loop کنترل‌نشدنی → timeout یا max iterations |
| مسیر ارتقا | AX-5 می‌تواند ReAct را اضافه کند | بازگشت به plan دشوار است |

### ۲.۳ آنچه تغییر نمی‌کند

این اصول تأییدشده **دست‌نخورده** باقی می‌مانند:

| اصل | چرا حفظ می‌شود |
|---|---|
| Tool Contract نسخه‌پذیر | ابزارها همان‌اند، فقط caller عوض می‌شود |
| Tool Registry allow-listed | هیچ ابزار جدیدی لازم نیست، فقط caller جدید |
| Privacy Service در هر tool call | plan executor هم از همان gate عبور می‌کند |
| Audit log per tool call | اضافه می‌شود: ۱ row per plan + N rows per step با `plan_id` join |
| Crisis detection | در هر LLM response چک می‌شود |
| Medical claim detection | در هر LLM response چک می‌شود |
| KB-augmented counsel | همان مسیر باقی می‌ماند |
| Template fallback | اگر LLM plan معقول ندهد، template پاسخ می‌دهد |
| Default-deny OAuth | plan endpoints هم پشت `@Scopes` هستند |
| Tool Router سه‌گاتی | plan executor هم از همان router عبور می‌کند |

## ۳. مدل داده

### ۳.۱ جدول‌های جدید

```sql
-- Migration 0018_agent_plans.sql

CREATE TABLE agent_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL,
  intent TEXT NOT NULL,           -- 'MULTI_STEP_PLAN' یا intent قبلی
  message TEXT NOT NULL,          -- پیام اصلی کاربر (رمزنگاری‌شده اگر retention لازم)
  plan JSONB NOT NULL,            -- { steps: [{tool, input_shape, input?, why, kind}] }
  status TEXT NOT NULL DEFAULT 'PENDING',
    -- PENDING | APPROVED | REJECTED | EXECUTING | PARTIAL | COMPLETED | FAILED | EXPIRED | UNDONE
  approved_at TIMESTAMPTZ,
  approved_steps INT[],          -- کدام stepها approved شدند (افزودنی)
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  undo_token UUID UNIQUE,        -- برای undo کل plan
  model TEXT,                    -- نام مدل که plan را تولید کرد
  tokens_used INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_agent_plans_user ON agent_plans(user_id, created_at DESC);
CREATE INDEX idx_agent_plans_conversation ON agent_plans(conversation_id);
CREATE INDEX idx_agent_plans_status ON agent_plans(status) WHERE status IN ('PENDING', 'APPROVED', 'EXECUTING');

-- ALTER TABLE agent_tool_calls ADD COLUMN plan_id UUID REFERENCES agent_plans(id) ON DELETE SET NULL;
```

### ۳.۲ conversation_id و retention

`conversation_id` یک UUID است که توسط client تولید می‌شود (با همان `uuid()` helper). اگر client نفرستد، server یک UUID جدید تولید می‌کند و برمی‌گرداند. Retention:

- Plan در `PENDING` بعد از ۳۰ دقیقه → `EXPIRED`
- Plan در `COMPLETED` بعد از ۷ روز → hard delete (پاک‌سازی فیزیکی)
- Plan در `UNDONE` → hard delete بلافاصله
- **هیچ متن مکالمه‌ای ذخیره نمی‌شود** — فقط `message` اولیه و `plan` JSON

### ۳.۲.۱ اصلاح — ورودی اجرا (`input`)

بازبینی 2026-12-19: plan تنها `input_shape` (نام→نوع) را نگه می‌داشت و executor هر
step را با `{}` صدا می‌زد؛ در نتیجه هر write step با ابزار `.strict()` (مثل
`tasks.create` که `title` لازم دارد) در اعتبارسنجی شکست می‌خورد و «تأیید یک‌کلیکی»
عملاً چیزی نمی‌ساخت. اکنون هر step می‌تواند `input` اختیاری (مقادیر مشخصی که خود
جملهٔ کاربر داده) داشته باشد. `input_shape` همان توصیف نوع‌محورِ ارسالی به provider
می‌ماند؛ `input` فقط در ردیف plan خودِ کاربر ذخیره می‌شود و اگر نباشد step با `{}`
اجرا می‌شود و صادقانه FAILED می‌خورد (هیچ مقداری حدس زده نمی‌شود).

### ۳.۲.۲ اصلاح — ابزار `tasks.create` نسخهٔ ۲ (A3.3)

قالب SPLIT قاعدهٔ STALLED (مشخصات `12_IMPLEMENTATION/A3.3_Split_Rule_Specification_v1.0.md`)
گام‌های تقسیم را با همان ابزار `tasks.create` می‌سازد، پس این ابزار دو فیلد اختیاری
گرفت و نسخه‌اش `2` شد. `onModuleInit` هر دو نسخه را ثبت می‌کند (v1 کنار v2) تا
پیشنهاد تعاملیِ pinned به نسخهٔ ۱ که پیش از deploy ساخته شده و در TTL ۱۵ دقیقه‌ای
خود تأیید می‌شود، با `TOOL_VERSION_MISMATCH` نشکند؛ `resolve` بدون نسخه همیشه
جدیدترین (v2) را می‌دهد.

```ts
{
  title: string,                          // لازم
  due_date?: string,                      // ISO
  user_priority?: 'LOW'|'MEDIUM'|'HIGH',
  parent_task_id?: uuid,                  // A3.3 — گام زیر یک کار والد
  estimated_duration_minutes?: number,    // A3.3 — ۵ تا ۴۸۰ دقیقه
  parent_task_title?: string              // نمایشی؛ handler نادیده می‌گیرد (الگوی task_title)
}
```

- `summarize` برای گام: «ساخت گام «{{title}}» ({{minutes}} دقیقه) زیر کار {{parent}}» —
  جملهٔ تأیید باید والد و طول گام را با هم نام ببرد.
- گام‌های SPLIT `due_date` ندارند؛ اسکلت‌اند و سررسیدشان تصمیم خود کاربر است.
- undo معکوسِ create همان delete است (`tasks.create → tasks.delete` در `plan-undo.ts`)،
  پس حذف نرم گام‌ها به ترتیب معکوس انجام می‌شود و والد هرگز نوشته یا حذف نمی‌شود.

### ۳.۳ رمزنگاری

اگر retention پیام کاربر لازم باشد (مثلاً برای ۳۰ دقیقه)، `message` با `NOTES_ENCRYPTION_KEY` (همان کلید note‌ها) رمزنگاری می‌شود. ولی ترجیح ما: **عدم ذخیرهٔ پیام کاربر**، فقط digest (SHA-256) برای dedup.

## ۴. API Surface

### ۴.۱ endpointهای جدید

| Method | Path | Scope | توضیح |
|---|---|---|---|
| POST | `/agent/converse` | `tasks.read` | ورودی اصلی — جایگزین `/agent/ask` در آینده، ولی فعلاً کنار آن |
| GET | `/agent/plans` | `tasks.read` | لیست planهای کاربر (با pagination) |
| GET | `/agent/plans/:id` | `tasks.read` | جزئیات یک plan با stepها و status |
| POST | `/agent/plans/:id/approve` | `tasks.write` | approve کل plan یا زیرمجموعه‌ای از steps |
| POST | `/agent/plans/:id/reject` | `tasks.write` | reject plan |
| POST | `/agent/plans/:id/undo` | `tasks.write` | undo کل plan (اگر قابل undo باشد) |

### ۴.۲ POST /agent/converse

```typescript
// Request
{
  message: string,          // 2..500 chars
  conversation_id?: string,  // UUID
  locale?: 'fa' | 'en',
  context?: {
    last_entity?: { type, id, title }
  }
}

// Response (intent = MULTI_STEP_PLAN)
{
  conversation_id: string,
  intent: 'MULTI_STEP_PLAN',
  plan: {
    id: string,
    steps: [{
      tool: string,          // 'tasks.create'
      input_shape: object,   // {title: 'string', duration: 'number'} — types only
      input?: object,        // {title: 'خرید نان'} — concrete values from the user's sentence
      why: string,           // «برای ساخت بلاک برای وظیفهٔ X»
      kind: 'read' | 'write',
      needs_data: boolean    // آیا نیاز به user data دارد؟
    }],
    expires_at: string,
    undo_available: boolean
  },
  answer: string,            // توضیح فارسی plan
  citations: Citation[],
  sources: KnowledgeSource[], // اگر KB استفاده شد
  answer_engine: 'llm' | 'template',
  deterministic: boolean
}

// Response (intent = یکی از ۷ intent قبلی)
{
  conversation_id: string,
  intent: 'COUNSEL' | 'PLAN' | ...,
  answer: string,
  citations: Citation[],
  tool_calls: ToolCall[],
  sources: KnowledgeSource[],
  answer_engine: 'llm' | 'template' | null,
  deterministic: boolean,
  proposal: Proposal | null    // همان proposal موجود
}
```

### ۴.۳ POST /agent/plans/:id/approve

```typescript
// Request
{
  step_indices?: number[]   // اگر undefined → همهٔ steps. اگر [] → هیچ. اگر [0,2] → فقط 0 و 2.
}

// Response
{
  plan_id: string,
  status: 'EXECUTING',
  execution: [{
    step_index: number,
    tool: string,
    status: 'OK' | 'FAILED',
    result: object | null,
    error: string | null,
    tool_call_id: string   // برای audit
  }],
  final_answer: string,
  undo_token: string
}
```

## ۵. امنیت و حریم خصوصی

### ۵.۱ consent تفکیک‌شده

consent فعلی AI (`ai.enabled`) کافی نیست. یک consent جدید لازم است: `agent.converse`. scopeها:

- `tasks.read` — فقط خواندن plan (ولی نه approve)
- `tasks.write` — approve و reject
- `agent.converse` — استفاده از `/agent/converse`

در UI Settings یک toggle اضافه می‌شود: «عامل آژانسی (چندمرحله‌ای)» با توضیح «اجازه دهید عامل چند ابزار پشت سر هم صدا بزند، با تأیید شما برای هر plan».

### ۵.۲ مرز privacy برای LLM call

به provider فقط می‌رود:

- `message` کاربر (با consent)
- لیست tool names با parameter shapes (نه values)
- اگر intent از نوع plan باشد: توضیح هر step

**به provider نمی‌رود:**

- عنوان هیچ task یا note
- محتوای هیچ یادداشت
- user id یا email
- نتایج read tool (تنها زمانی که در LLM call برای reasoning لازم باشد، summary می‌شود — count، type، نه value)

### ۵.۳ audit

هر plan یک ردیف در `agent_plans` دارد. هر step اجرا شده یک ردیف در `agent_tool_calls` دارد با `plan_id`. join می‌شود برای بازبینی:

```sql
SELECT p.id, p.intent, p.status, p.created_at,
       array_agg(
         json_build_object(
           'tool', tc.tool_name,
           'status', tc.status,
           'duration_ms', tc.duration_ms
         )
       ) AS steps
FROM agent_plans p
LEFT JOIN agent_tool_calls tc ON tc.plan_id = p.id
WHERE p.user_id = $1
GROUP BY p.id
ORDER BY p.created_at DESC
LIMIT 20;
```

## ۶. فازبندی پیاده‌سازی

| فاز | هدف | مدت | وابستگی |
|---|---|---|---|
| AX-1 | Plan primitive — `POST /agent/plans` فقط plan تولید می‌کند، اجرا نمی‌کند | ۲ هفته | این ADR |
| AX-2 | Plan execution — executor مرحله به مرحله، write steps با per-action approve (موجود) | ۲ هفته | AX-1 |
| AX-3 | Batched approval — یک کلیک برای کل plan | ۱ هفته | AX-2 |
| AX-4 | Conversation context — `conversation_id` و retention ۳۰ دقیقه | ۲ هفته | AX-3 |
| AX-5 | ReAct loop اختیاری برای intent‌های پیچیده | ۳ هفته (optional) | AX-4 |

### ۶.۱ معیار قبول هر فاز

| فاز | معیار قبول |
|---|---|
| AX-1 | ۱. `/agent/plans` plan تولید می‌کند ۲. ۲۵+ تست واحد سبز ۳. negative control: با LLM mock نامعتبر، template fallback کار می‌کند ۴. OpenAPI به‌روز ۵. audit log نوشته می‌شود |
| AX-2 | ۱. executor read steps را اجرا می‌کند ۲. write steps به propose-approve موجود می‌رود ۳. cross-user isolation test ۴. timeout per step ۵. max ۵ steps per plan |
| AX-3 | ۱. یک کلیک approve ۲. stepهای optional deselect می‌شوند ۳. undo_token کار می‌کند ۴. timeout ۳۰ دقیقه |
| AX-4 | ۱. `conversation_id` از client می‌آید ۲. retention ۳۰ دقیقه ۳. بعد از expire، state پاک می‌شود ۴. `last_entity` از client به server (با consent) |
| AX-5 | ۱. ReAct فقط برای intent‌های پیچیده ۲. max ۵ iterations ۳. fallback به template ۴. timeout ۲۰ ثانیه |

## ۷. ریسک‌ها و کاهش

| ریسک | احتمال | شدت | کاهش |
|---|---|---|---|
| LLM plan نامعتبر (ابزار اشتباه یا shape اشتباه) | متوسط | پایین | validation با Zod قبل از execution، fallback به template |
| Provider timeout در plan generation | بالا | پایین | timeout ۲۰s، fallback به template |
| Cost overrun (چند LLM call) | متوسط | متوسط | max ۵ iterations، rate limit per user، rate limit per conversation |
| Privacy leak از طریق tool result summary | پایین | بالا | summary فقط count، نه value؛ never raw data به provider |
| ADHD user over-trust (action تکانشی) | بالا | متوسط | plan review اجباری، undo همیشه موجود، ۳۰ دقیقه expire |
| Audit complexity | متوسط | پایین | `plan_id` join، ۱ row per plan به‌علاوهٔ N per step |
| Migration drift | متوسط | بالا | migration drill، `prisma migrate diff` برای verify |
| Conversation state leak | پایین | بالا | retention ۳۰ دقیقه، رمزنگاری، hard delete پس از expire |

## ۸. آزمون‌های ورود (Release Gates)

| گیت | شرط |
|---|---|
| G1-Security | بازبینی امنیتی مستقل endpoint‌های `/agent/converse` و `/agent/plans/*` |
| G2-Autonomy | هیچ plan بدون approval اجرا نمی‌شود (تست) |
| G3-Privacy | هیچ user data (title، note content) به provider نمی‌رود (تست با echo provider) |
| G4-Audit | هر plan + هر step قابل audit است (تست) |
| G5-Fallback | با provider off، template پاسخ می‌دهد (negative control) |
| G6-Undo | undo_token کار می‌کند (تست) |
| G7-Timeout | plan generation بعد از ۲۰s timeout می‌شود (تست) |
| G8-Cross-User | کاربر A به plan کاربر B دسترسی ندارد (تست دو-حسابی) |

## ۹. تصمیم‌های باز

| سوال | گزینه‌های من | زمان تصمیم |
|---|---|---|
| آیا `/agent/converse` جایگزین `/agent/ask` می‌شود؟ | فعلاً نه — کنار هم. بعد از AX-4 می‌توانیم ادغام کنیم | AX-4 |
| آیا message کاربر ذخیره شود؟ | ترجیح: نه. فقط digest. ولی اگر undo نیاز دارد، شاید لازم باشد | AX-3 |
| آیا plan قابل ویرایش قبل از approve باشد؟ | بله — کاربر می‌تواند stepها را deselect کند | AX-3 |
| آیا max steps per plan؟ | ۵ (مثل max iterations) | AX-1 |
| آیا max plans per user per day؟ | بله — rate limit | AX-1 |
| آیا ReAct در AX-5 یا فاز بعد؟ | AX-5 فقط برای intent‌های پیچیده؛ general ReAct به v1.1 منتقل شود | AX-5 |

## ۱۰. مرجع و سازگاری

| سند | رابطه |
|---|---|
| ADR-005 (AI افزاینده) | حفظ — plan فقط مسیر جدید است، نه جایگزین |
| ADR-006 (Privacy-by-Design) | حفظ — فقط shape به provider می‌رود |
| ADR-S04 (Autonomy Gateway) | حفظ — approval در سطح plan |
| Issue #24 (KAP) | فاز KAP-9 (semantic retrieval) پایه‌گذار این فاز است |
| System Architecture v1.0 §Tool Router | حفظ — plan executor از همان router استفاده می‌کند |

## ۱۱. وضعیت

این ADR **پیشنهادی** است و باید پیش از شروع پیاده‌سازی AX-1 بازبینی و تأیید شود. پس از تأیید، وضعیت به «تأییدشده» تغییر می‌کند و Issue‌های AX-1 تا AX-5 ایجاد می‌شوند.
