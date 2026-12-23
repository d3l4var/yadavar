# Activity Detail Capture and Follow-ups — Audit and Spec v1.0

| | |
|---|---|
| تاریخ | ۲۰۲۶-۱۲-۲۳ |
| وضعیت | **پیاده‌سازی شد** — استخراج‌کننده (PR #93)؛ جدول شکاف‌ها، نوتیفیکیشن `DETAIL_REQUEST`، API و کارت زنگ (PR #94)؛ اتصال به چت و ادامهٔ گفتگو روی جزئیات ناقص (PR #95) |
| دامنه | دستیار (چت)، فرم‌های دستی کار/بلوک/یادداشت، نوتیفیکیشن‌ها، تیک پس‌زمینه |

## ۱. خواستهٔ کاربر

> وقتی کاربر به دستیار یک سطر توضیح می‌دهد که چه کاری را چه زمانی می‌خواهد انجام بدهد، باید از داخل
> این سطر هم **کار** شناخته بشود، هم **فعالیت**، هم **زمان**، هم **مکان** و هر کدام داخل جزئیات قرار
> بگیرند تا دستیار بتواند کار کاربر را کامل به‌جای او انجام دهد؛ در غیر این صورت چت ادامه داده شود تا
> جزئیات اصلی کامل شود. همچنین در صورت قطع مکالمه، دستیار باید نقص‌های فعالیت‌ها را یادش بماند و در
> قسمت نوتیفیکیشن این جزئیات را از کاربر طلب کند. همچنین دستیار باید جزئیات اصلی‌ای را که کاربر هنگام
> ایجاد دستی بلوک/وظیفه/یادداشت پر می‌کند، بعد از ایجاد یا به مرور زمان بپرسد و کامل کند.

## ۲. ممیزی وضعیت فعلی

چه چیزی هست:

| نقش | جای کد | آنچه دارد |
|---|---|---|
| فرم دستی وظیفه | `frontend/src/pages/Tasks.tsx`؛ `TaskCreateSchema`/`TaskUpdateSchema` در `backend/src/tasks/tasks.service.ts` | عنوان، شرح، اولویت، انرژی، مدت تخمینی، بافت، موعد یا بلوک شروع/پایان (PR #92)، برچسب/بلوک |
| فرم دستی بلوک تقویم | `frontend/src/components/EventFields.tsx` | عنوان، نوع ورودی، تقویم، شروع/پایان، تمام‌روز، مکان، شرح، برچسب، تکرار |
| فرم دستی یادداشت | `frontend/src/pages/Notes.tsx`؛ `NoteCreateSchema` در `backend/src/notes/notes.service.ts` | محتوا، عنوان، قالب، پوشه، سطح محرمانگی، برچسب، بلوک/زمان |
| چت دستیار | `agent-ask.service.ts` (A3)، `converse.service.ts` (A4) | تصمیم/پلن/پیشنهاد؛ همهٔ نوشتن‌ها با پیشنهاد تأیید کاربر |
| پیشنهاد و پلن | `agent-proposals.service.ts`، `plans/agent-plans.service.ts` | `tasks.create`، `calendar.createEntry`، … |
| نوتیفیکیشن | `notifications` (enum `notification_type`: TIME_BASED، PREPARATION_BASED، CONTEXT_BASED، RECOVERY_BASED)، `NotificationBell.tsx` | نمایش با نوع؛ هیچ نوع «طلب جزئیات» ندارد |
| پس‌زمینه | تیک A5 (`POST /internal/scheduler/tick`، هر ۱۰ دقیقه) | retention، outbox، webhooks، proactive، scheduled |

چه چیزی نیست (شکاف‌ها):

1. **استخراج ساختاریافته از یک سطر:** نه `/agent/ask` و نه مسیر fallback مکالمه، «کار/فعالیت/زمان/مکان»
   را از جملهٔ کاربر بیرون نمی‌کشند؛ هر چه هست به تصمیم مدل (اگر کلید معتبر باشد) واگذار شده و بدون مدل،
   راه قطعی وجود ندارد.
2. **شکاف ماندگار:** اگر گفتگو قطع شود یا کاربر جواب ندهد، هیچ جایی ثبت نمی‌شود که «چه چیزی از این کار
   کم است».
3. **پرسش در نوتیفیکیشن:** نوتیفیکیشن‌ها فقط چهار نوع ثابت دارند و هیچ‌کدام نمی‌پرسند و پاسخ نمی‌گیرند.
4. **پرسش به مرور زمان:** `proactive` فقط از قالب‌های یک‌مرحله‌ای پیشنهاد می‌سازد؛ سراغ موجودیت‌های ناقص
   نمی‌رود.

## ۳. مدل داده پیشنهادی

### ۳.۱ خروجی استخراج (`ActivityShape`) — پیاده شد

`backend/src/agent/activity/activity-shape.ts`، تابع خالص:

```ts
extractActivity(text, { now, utcOffsetMinutes }) => {
  kind: 'task' | 'event' | 'note',
  title: string,                 // «کار»
  activity: 'meeting'|'call'|'errand'|'focus'|'exercise'|'personal'|null,  // «فعالیت»
  when: { start, end, all_day, date } | null,   // «زمان»
  where: string | null,          // «مکان» (برای وظیفه: بافت)
  duration_minutes: number | null,
  missing: Array<'title'|'when'|'activity'|'where'>,
}
```

قواعد قطعی (بدون مدل): نرمال‌سازی ارقام فارسی/عربی و ی/ک؛ ساعت («ساعت ۵ عصر»، «۱۴:۰۰»، «9am») با
تصحیح صبح/ظهر/عصر/شب؛ روز نسبی (امروز/فردا/پسفردا/امشب/دیروز)، روز هفته (نزدیک‌ترین رخداد)،
«هفتهٔ بعد»؛ مدت («۴۵ دقیقه»، «نیم ساعت»، «2h»)؛ مکان با حرف اضافه (در/توی/داخل/سر/at/in) با
کنارگذاشتن زمان‌ها؛ کلمات نشانهٔ فعالیت و نوع؛ حذف عبارات زمان/مکان/مدت از عنوان و حذف فیلرهای ابتدایی
(«یادم باشه»، «لطفاً»). «ساعت ۵» تنها = نزدیک‌ترین پنجِ بعدی؛ اشارهٔ بی‌ساعت = تمام‌روز.
خروجی: `missing` برای وظیفه `title/activity/when`، برای رویداد افزون بر آن `where`، برای یادداشت فقط `title`.

### ۳.۲ جدول شکاف‌ها (migration 0026 — گام بعد)

`activity_detail_gaps`

| ستون | نوع | توضیح |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid → users | |
| `entity_type` | text | `TASK` \| `CALENDAR_ENTRY` \| `NOTE` |
| `entity_id` | uuid | |
| `field` | text | `when`\|`activity`\|`where`\|`duration`\|`energy`\|`priority`\|`context`\|`title`\|`description`\|`location`\|`folder` |
| `source` | text | `CHAT` (گفتگو قطع شد) \| `SWEEP` (به مرور زمان) |
| `status` | text | `OPEN` \| `ANSWERED` \| `DISMISSED` |
| `asked_at` / `settled_at` | timestamptz | |
| یکتا | (`user_id`,`entity_type`,`entity_id`,`field`) | هر فیلد یک بار پرسیده می‌شود؛ dismiss دائمی است |

### ۳.۳ نوع نوتیفیکیشن (migration 0026 — گام بعد)

`notification_type` یک مقدار تازه می‌گیرد: `DETAIL_REQUEST`. بدنهٔ نوتیفیکیشن همان سؤال است؛
`metadata` (یا ستون ارجاع) شامل `gap_id`، `entity_type`، `entity_id`، `field`، `kind` و `options`.
پاسخ کاربر از همان کارت نوتیفیکیشن → `POST /agent/followups/:id/answer` → پر شدن فیلد از طریق سرویس
موجود (TasksService.update / NotesService.update / CalendarService.updateEntry) و `status=ANSWERED`.

## ۴. جریان‌ها

### ۴.۱ گفتگو (مسیر «چت ادامه داده شود»)

1. ورودی کاربر → `extractActivity`.
2. **کامل** (`missing` خالی): پاسخ شامل `activity` و پیشنهاد (proposal) متناسب با `kind`
   (`tasks.create` / `calendar.createEntry` / `notes.create`) با ورودی‌های استخراج‌شده؛ تأیید کاربر = اجرا.
3. **ناقص**: پاسخ = یک پرسش کوتاه از `missing[0]` (مثلاً «زمانش کی باشه؟»)؛ همان `missing` با
   `source=CHAT` در جدول شکاف‌ها درج می‌شود. پاسخ بعدی کاربر فقط برای پر کردن همان شکاف‌ها پردازش
   می‌شود؛ وقتی `missing` خالی شد → مرحلهٔ ۲. سقف ۳ پرسش در یک نوبت، بعد از آن «بعداً می‌پرسم».
4. اگر مکالمه قطع شود، ردیف‌های `OPEN` با `source=CHAT` باقی می‌مانند و در گام ۴.۲ به نوتیفیکیشن می‌رسند.

### ۴.۲ پس‌زمینه و نوتیفیکیشن (مسیر «به مرور زمان / قطع مکالمه»)

- job تازهٔ تیک A5: `followups` → `FollowupService.sweep()`:
  - موجودیت‌های ۷ روز اخیر کاربران (وظیفهٔ ناتمام، یادداشت غیرآرشیو، بلوک آینده)؛
  - فیلدهای اصلیِ خالی طبق قواعد بخش ۵؛
  - درج `OPEN` (ON CONFLICT DO NOTHING)، سقف ۳ شکاف به ازای هر موجودیت و ۵ شکاف در هر تیک برای هر کاربر؛
  - برای هر شکاف تازه یک نوتیفیکیشن `DETAIL_REQUEST`.
- `GET /agent/followups` فهرست کارت‌ها (حداکثر ۵) با `question_key`، `kind` (`date`/`enum`/`number`/`text`)،
  `options`؛ کارت در بالای پنل دستیار و در `NotificationBell` نمایش داده می‌شود؛
- `POST /agent/followups/:id/answer { value }` (اعتبارسنجی بر اساس `kind` و `field`) و
  `POST /agent/followups/:id/dismiss`.

## ۵. قواعد فیلدهای اصلی (همان چیزی که فرم دستی می‌پرسد)

| موجودیت | فیلدها به ترتیب اولویت | نوع پاسخ |
|---|---|---|
| وظیفه | `when` (موعد/بازه)، `activity`، `duration`، `energy`، `priority`، `context` | date / enum / number / enum / enum / text |
| بلوک (رویداد) | `where` (مکان)، `activity` (نوع)، `description` | text / enum / text |
| یادداشت | `title`، `folder` (پوشه)، `labels` | text / enum (پوشه‌های کاربر) / multi |

## ۶. تست‌ها

- واحد: `activity-shape.spec.ts` (۸ سناریو: فارسی کامل، ناقص بدون مکان، فیلر + فعالیت نامعلوم، خرگوش
  خرید بدون زمان، یادداشت، انگلیسی، مدت + ارقام فارسی، روز هفته/ساعت گذشته، تمام‌روز، خلوص).
- گام بعد: واحد برای `sweep`/قواعد شکاف؛ e2e برای `GET/answer/dismiss` + نوتیفیکیشن `DETAIL_REQUEST`
  + job `followups`؛ Playwright برای کارت نوتیفیکیشن.

## ۷. تصمیم‌های باز (پیش‌فرض پیشنهادی)

| # | تصمیم | پیش‌فرض پیشنهادی |
|---|---|---|
| ۱ | سقف پرسش در گفتگو | ۳ پرسش در نوبت، هر فیلد یک بار؛ dismiss دائمی |
| ۲ | پنجرهٔ اسکن پس‌زمینه | ۷ روز اخیر؛ سقف ۵ نوتیفیکیشن در تیک برای هر کاربر |
| ۳ | نوع `DETAIL_REQUEST` در enum نوتیفیکیشن | افزودن مقدار تازه (migration 0026) — نه استفادهٔ دوباره از چهار نوع موجود |
| ۴ | آیا نوتیفیکیشن پاسخ‌دادن به یک شکاف، شکاف‌های دیگر همان موجودیت را هم می‌پرسد؟ | نه در همان کارت؛ شکاف بعدی در کارت/تیک بعدی |

## ۸. نتیجه (PR #94)

- **جدول و نوتیفیکیشن:** migration 0026 (`activity_detail_gaps` + `notification_type.DETAIL_REQUEST`).
- **job `followups`** در تیک A5 (`FollowupService.sweep`): وظیفهٔ ناتمام، یادداشت غیرآرشیو و بلوک آیندهٔ ۷ روز
  اخیر؛ سقف `MAX_GAPS_PER_ENTITY=3` و ۵ شکاف در تیک برای هر کاربر؛ برای هر شکاف یک نوتیفیکیشن
  `DETAIL_REQUEST` (entity_type `ACTIVITY_GAP`).
- **API:** `GET /agent/followups` (اعتبارسنجی دوبارهٔ موجودیت زنده و بستن خودکار شکاف‌های پر‌شده/کهنه)،
  `POST /agent/followups/:id/answer` (اعتبارسنجی بر اساس فیلد و اعمال از طریق TasksService/NotesService/
  CalendarService)، `POST /agent/followups/:id/dismiss` (بستن دائمی فیلد + نوتیفیکیشن).
- **UI:** بخش «چند جزئیات مانده» در زنگ نوتیفیکیشن با ورودی تاریخ/متن، چیپ گزینه‌ها (enum/number/folder) و
  دکمهٔ «بعداً».
- **تست‌ها:** `followup.service.spec.ts` (۹)، e2e (۳: sweep→notification، answer→اعمال+بستن، dismiss +
  عدم پرسش دوباره در sweep بعدی)، Playwright `followups-bell.spec.ts` (۲).
- **اتصال به چت (PR #95):** در `/agent/ask` (مسیر قاعده‌ای) `extractActivity` + `mergeActivity` پیش از
  پلن‌ریز اجرا می‌شود: جزئیات ناقصِ مسدودکننده (`when`/`activity`/`title`) → پرسش + `activity_draft` برای
  نوبت بعد؛ مکان مسدودکننده نیست (پیشنهاد ساخته می‌شود و شکاف `location` ثبت می‌شود). با کامل‌شدن، پیشنهاد
  با جزئیات ساخته می‌شود (`events.create` با `location`/`all_day`، `tasks.create` با `due_date`/`context`/
  `estimated_duration_minutes`، `notes.create`). پس از تأیید پیشنهاد، `recordCreated` دو جزئیات باقی‌مانده را
  با `source=CHAT` ثبت و در زنگ اعلام می‌کند.
- **مسیر converse (PR #96):** `/agent/converse` هم `activity_draft`/`utc_offset_minutes` را می‌پذیرد
  (`activity/draft-schema.ts`)؛ مسیر fallback آن‌ها را به `/agent/ask` می‌دهد و `activity`/`activity_draft`
  را در پاسخ برمی‌گرداند. draft سمت کلاینت است و برای هر دو endpoint فرستاده می‌شود.
- **باقیمانده:** مسیر تصمیم ارائه‌دهندهٔ LLM (وقتی provider و رضایت فعال است) همچنان برنامه‌ریزی مدل را
  نگه می‌دارد و استخراج قاعده‌ای در آن اجرا نمی‌شود.
