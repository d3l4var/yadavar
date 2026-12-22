# Converse — تحلیل نوبت گفتگو: چند درخواست در یک جمله، یک درخواست در چند جمله، هم‌صحبتی → یادداشت

| فیلد | مقدار |
|---|---|
| وضعیت | **پیاده‌سازی شد** — ۲الف و ۲ج در PR #85، ۲ب (هستهٔ متحد converse) در PR #87 |
| تاریخ | ۲۰۲۶-۱۲-۲۲ |
| خواستهٔ کاربر | «دستیار باید بتونه تشخیص بده کاربر چند درخواست تو یک جمله داره، یا یک درخواست رو تو چند جمله بیان می‌کنه، یا صحبتش نیاز به هم‌صحبتی و درج در یادداشت داره» |

## ۱. ممیزی وضعیت فعلی

- سه مسیر جدا در بک‌اند: `/agent/ask` (planner محلی/تک‌ابزار LLM)، `/agent/plans` (پلن چندمرحله‌ای
  با رضایت `agent.converse`)، `/agent/react` (حلقهٔ محلی خواندن، بدون LLM).
- `src/agent/intent.ts` فقط `COUNSEL_WORDS` دارد (کلمات هم‌صحبتی) و `CounselOrchestrator` در
  `knowledge/` برای پاسخ هم‌صحبتی (KAP-5) — اما هیچ‌کدام «درج در یادداشت» نمی‌کند و تشخیص
  چند-درخواستی/چند-جمله‌ای وجود ندارد.
- شاخهٔ کهنهٔ `a4-converse-unified-chat` (کامیت `62b6e6f`، ادغام‌نشده) یک هستهٔ converse دارد:
  `converse-contract.ts` (اسکیمای تصمیم `ANSWER|TOOLS|CLARIFY|PLAN`، `history` تا ۶ نوبت،
  `partitionSteps` با سقف ۵ گام/۳ نوشتن، پرامپت‌ها، `validateComposedAnswer`) و
  `converse.service.ts` (~۴۳۵ خط) که با یک فراخوانی مدل تصمیم می‌گیرد و از همان router/proposal
  عبور می‌دهد. این دقیقاً همان چیزی است که «چند درخواست در یک جمله» (چند `step`) و «یک درخواست
  در چند جمله» (history + پیگیری) را پوشش می‌دهد؛ هم‌صحبتی → یادداشت در آن نیست.

## ۲. طراحی پیشنهادی

**۲الف. تشخیص ساختار نوبت (بدون LLM، همیشه):** یک تابع خالص `analyzeTurn(message, history)` در
`src/agent/converse/turn-shape.ts`:
- `requests: number` — تعداد درخواست‌های مستقل: جداسازی با «و»، «،»، نقطه/سؤال تکراری،
  «بعدش»، «همچنین»، یا شروع‌های امری پشت‌سرهم (الگوهای فارسی/انگلیسی)؛ خروجی `multi_request`
  وقتی ≥۲ باشد.
- `continuation: boolean` — جملهٔ ناقص/وابسته («اونو هم…»، «یعنی…»، «می‌گم…»، «همون که گفتم»)
  یا history اخیر با همان نیت → `single_request_multi_sentence`.
- `companionship: boolean` — بدون فعل درخواستی + بار احساسی/گفت‌وگو (از `COUNSEL_WORDS` + الگوی
  «حالم…»، «دلم…»، «امروز…»، «خسته‌ام»): پاسخ هم‌صحبتی، و پیشنهاد «در یادداشت ثبت کنم؟» (نه
  نوشتن خودکار).
خروجی در پاسخ `POST /agent/ask` (و converse) به‌صورت `turn: { kind, requests, continuation,
companionship }` تا کلاینت دکمهٔ «ثبت در یادداشت» را نشان دهد؛ نوشتن فقط با تأیید (ADR-A01).

**۲ب. converse متحد (شاخهٔ a4):** بازآوری `converse-contract`/`converse.service` روی main با
اصلاح دو چیز: (۱) `companionship` را به `mode: 'ANSWER'` با پیشنهاد ثبت در یادداشت وصل کند،
(۲) تصمیم‌گیری برای «چند درخواست» همان `steps` است (هر درخواست ≥۱ گام؛ نوشتن‌ها proposal جدا)،
«چند جمله» با `history` (۶ نوبت، سمت کلاینت) و `CLARIFY` وقتی ابهام هست.
اندپوینت: `POST /agent/converse` پشت همان رضایت `agent.converse`؛ بدون رضایت → همان `/agent/ask`.

**۲ج. ثبت در یادداشت با تأیید:** دکمهٔ «ثبت در یادداشت» → `POST /agent/notes/capture`
`{ message, kind: 'journal' }` که از `notes` service استفاده می‌کند (body = پیام کاربر،
title = تاریخ جلالی امروز، visibility private). صرفاً بعد از تأیید کاربر؛ هیچ نوشتن خودکار.

**تست‌ها:** واحد برای `analyzeTurn` (جمله‌های نمونه فارسی/انگلیسی: «کارهامو ببین و فردا هم
برنامه‌م رو نشون بده» → multi_request؛ «می‌خوام… یعنی یه کاری…» + history → continuation؛ «امروز
حالم گرفته» → companionship)؛ e2e برای فیلد `turn` و `POST /agent/notes/capture`؛ Playwright برای
دکمهٔ ثبت در یادداشت؛ و اگر converse بازآوری شد، تست‌های همان شاخه.

## ۳. تصمیم‌های باز (پیش‌فرض پیشنهادی در پرانتز)

۱. converse متحد الان بازآوری شود (نیاز به رضایت و کلید معتبر؛ کلید gapgpt الان ۴۰۳ است — پیشنهاد:
   `analyzeTurn` + ثبت در یادداشت اول، converse بعد از درست‌شدن کلید/BYOK)؟
۲. ثبت در یادداشت: با دکمهٔ تأیید (پیشنهاد) یا نوشتن خودکار وقتی کاربر گفت «ثبت کن»؟
۳. زبان تشخیص: فارسی+انگلیسی با الگوهای ساختاری (پیشنهاد) یا فقط LLM؟

## ۴. نتیجه (PR #87 — بخش ۲ب)

- `backend/src/agent/converse/converse-contract.ts` و `converse.service.ts` از شاخهٔ `a4-converse-unified-chat`
  بازآوری و به APIهای فعلی تطبیق داده شدند: گیت کاربرمحور (`configuredFor/allowed/generateResponseFor/modelFor`)،
  و ذخیرهٔ پلن با متد تازهٔ `AgentPlansService.storeAuthored()` (چون `plans.store` دیگر وجود ندارد).
- پاسخ `turn` (از `analyzeTurn`) را هم حمل می‌کند؛ بدون provider یا رضایت → `mode: FALLBACK` با همان planner/template.
- `POST /agent/converse` + استفادهٔ دستیار از آن وقتی رضایت گفتگو روشن است + کارت پلن converse (تأیید/رد/بازگردانی)
  و فهرست دستهٔ پیشنهادها.
