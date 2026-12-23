# اعتبارسنجی اتصال فرصت‌های تجاری یادآور به خواب‌آور و بارآور

| Field | Value |
|---|---|
| Document ID | YAD-OPP-COM-001 |
| Version | 1.0 |
| Date | 2026-12-23 |
| Status | Validation plan; integration and delivery are not yet proven |
| Related | Contextual Opportunity Engine v1.0, Opportunity Trust Addendum v1.1, Keyavar KEY-INT-001 |

## 1. هدف

دو قابلیت باید با داده و عملیات واقعی اثبات شوند:

1. دریافت قابل اعتماد اعلان کمپین آنلاین‌شاپ، به‌ویژه Black Friday، از Khabavar؛
2. نمایش پیشنهاد محصولات تخفیف‌دار که قیمت پایه و موجودی آن از Baaravar و قیمت/اعتبار کمپین آن از Khabavar قابل ردیابی باشد.

این سند هیچ API، event consumer، push delivery یا recommendation runtime پیاده‌سازی‌شده‌ای را فرض نمی‌کند.

## 2. مسیر داده و مالکیت

- Baaravar: مرجع کالا/variant پایه، قیمت پایه و snapshot مجاز موجودی.
- Khabavar: مرجع انتشار آنلاین، campaign terms، campaign price، زمان اعتبار و canonical product URL.
- Yadavar: مرجع consent، preferences، opportunity eligibility، ranking/presentation و تعامل کاربر.

مسیر پیشنهادی: Baaravar → Khabavar → Yadavar. Yadavar نباید مستقیماً به DB بارآور یا خواب‌آور دسترسی داشته باشد.

## 3. قرارداد Opportunity/Campaign

payload پیشنهادی و حداقلی:
- event_id، event_type، event_version، source، organization_id، correlation_id؛
- campaign_id، publisher_id و verified_status؛
- product_ref، title، category، canonical_url؛
- base_price، campaign_price، currency و discount terms؛
- starts_at، ends_at، timezone، status؛
- stock freshness/source_version، observed_at و expires_at.

قواعد:
- تخفیف باید از قیمت پایه معتبر محاسبه شود؛ ادعای درصد تخفیف صرفاً از متن بازاریابی پذیرفته نیست.
- قیمت و موجودی stale یا کمپین منقضی/لغوشده موجب عدم نمایش پیشنهاد می‌شود.
- publisher verification پیش‌شرط انتشار عمومی/تجاری است.
- رویداد باید از Outbox پس از commit ارسال و با Inbox/idempotency مصرف شود.
- اعلان دقیقاً یک‌بار تضمین نمی‌شود؛ اثر تکراری با event_id و idempotency خنثی می‌شود.

## 4. Black Friday — معیارهای قابلیت اعتماد

- campaign start/end با timezone صریح و timestamp معتبر.
- اعلان زمان‌بندی‌شده فقط برای کمپین active و معتبر ارسال شود.
- تغییر زمان، لغو کمپین و توقف ناشر قبل از dispatch مجدداً بررسی شود.
- retry/DLQ/replay نباید اعلان تکراری بسازد.
- اعلان قدیمی پس از پایان کمپین ارسال نشود.
- quiet hours، frequency cap، category preferences و opt-out رعایت شود.
- اعلان تجاری با Notification/Activity تفکیک شود؛ هیچ Task یا Calendar Commitment خودکار ساخته نشود.
- link مقصد canonical و قابل دسترس باشد.

آزمون‌ها: event duplicate، out-of-order، delayed delivery، timezone boundary، daylight-saving boundary، campaign cancellation، consent revoke، provider outage و retry.

## 5. کیفیت پیشنهاد محصول تخفیف‌دار

هر فرصت باید قبل از ranking از eligibility gate عبور کند:
1. ناشر verified؛
2. کمپین active و بازه زمانی معتبر؛
3. قیمت پایه/قیمت کمپین سازگار و قابل ردیابی؛
4. موجودی تازه و معتبر؛
5. لینک مقصد معتبر؛
6. consent و preference مجاز؛
7. حداقل relevance.

Organic و Sponsored جدا هستند. بودجه یا bid وارد relevance score نمی‌شود. اگر هیچ فرصت واجد شرایطی نیست، چیزی نمایش داده نمی‌شود؛ Sponsored fallback نامرتبط مجاز نیست.

## 6. Privacy و کنترل کاربر

- فقط context envelope حداقلی ارسال شود؛ متن Task/Note/Calendar و داده مالی خصوصی هرگز به ناشر منتقل نشود.
- consent برای purpose مشخص و قابل لغو باشد؛ در زمان dispatch دوباره بررسی شود.
- کاربر بتواند اعلان را خاموش، دسته را محدود، پیشنهاد را dismiss و دلیل نمایش را مشاهده کند.
- click/engagement/conversion با حداقل داده و retention محدود سنجیده شود.
- ناشر فقط aggregate analytics مجاز را ببیند و نتواند هویت یا برنامه خصوصی کاربر را استنتاج کند.

## 7. آزمون‌های پذیرش

| ID | سناریو | معیار نتیجه |
|---|---|---|
| YAD-COM-01 | Black Friday active | اعلان معتبر در بازه مجاز |
| YAD-COM-02 | event تکراری | یک اعلان قابل مشاهده |
| YAD-COM-03 | campaign canceled/expired | عدم ارسال/نمایش |
| YAD-COM-04 | timezone/DST | شروع و پایان در زمان صحیح |
| YAD-COM-05 | consent revoked | dispatch بعدی متوقف |
| YAD-COM-06 | stale stock | پیشنهاد خرید حذف یا نامطمئن |
| YAD-COM-07 | invalid discount | پیشنهاد رد |
| YAD-COM-08 | unverified publisher | انتشار و delivery رد |
| YAD-COM-09 | low relevance sponsored | عدم نمایش |
| YAD-COM-10 | opt-out/frequency cap | کنترل کاربر رعایت شود |

## 8. معیار موفقیت محصولی

موفقیت فقط به delivery فنی محدود نیست. پس از تأیید صحت داده و privacy، باید این شاخص‌ها با نمونه‌گیری و حداقل داده سنجیده شوند:
- delivery success و latency؛
- duplicate/stale/expired suppression؛
- impression-to-open و dismissal rate؛
- relevance feedback و conversion در سطح aggregate؛
- opt-out و complaint rate.

این شاخص‌ها نباید به قیمت نقض privacy یا افزایش بی‌رویه اعلان بهینه شوند.

## 9. وضعیت اجرا

این سند برنامه اعتبارسنجی است. تا زمانی که event publisher در Khabavar، event consumer/delivery در Yadavar، contract tests و E2E واقعی ایجاد نشده‌اند، Black Friday notification و commerce opportunity را قابلیت آماده معرفی نکنید.
