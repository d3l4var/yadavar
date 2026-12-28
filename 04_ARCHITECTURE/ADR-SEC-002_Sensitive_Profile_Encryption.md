# ADR-SEC-002 — رمزنگاری و کنترل دسترسی داده‌های حساس پروفایل

- **وضعیت:** پیشنهادی؛ نیازمند بازبینی امنیتی پیش از پیاده‌سازی
- **تاریخ:** ۲۰۲۶-۱۲-۲۸
- **دامنه:** پروفایل‌های ساختاریافتهٔ Labelهای یادگیری، پزشک و دارو، ورزش و غذا؛ داده‌های حساس وابسته به آن‌ها؛ دسترسی دستیار
- **مرتبط:** `04_ARCHITECTURE/Security_Architecture_v1.0.md`، `CryptoService`، `AiAuditService`، `LabelProfilesService`

## 1. زمینه و مسئله

یادآور اکنون یک `CryptoService` مبتنی بر AES-256-GCM دارد که رمزنگاری محتوای Note با سطح `PRIVATE` را انجام می‌دهد. قالب فعلی ciphertext نسخه‌دار است و شناسهٔ کلید و امکان خواندن ciphertext قدیمی را دارد. این پیاده‌سازی **معادل معماری Envelope Encryption با DEK مستقل هر کاربر نیست** و در API فعلی `encrypt(plain)` و `decrypt(value)`، AAD به رکورد، کاربر یا حوزهٔ داده متصل نشده است.

همچنین `NotesService.hydrate` محتوای رمز‌شده را برای مالک رمزگشایی می‌کند؛ این مسیر به‌تنهایی مرز مناسبی برای دسترسی Agent نیست. `AiAuditService.record` در صورت شکست ثبت، از Outbox استفاده می‌کند و سپس بازمی‌گردد؛ این رفتار برای telemetry مفید است، اما برای تضمین ثبت دسترسی حساس باید مسیر durable و fail-closed مستقلی تعریف شود.

پروفایل‌های Label در این مرحله فقط باید ترجیحات کم‌حساسیت را نگه دارند. داده‌های پزشکی، دارویی، جنسی، بیماری‌ها، محدودیت‌های سلامت و داده‌های جسمانی تا تکمیل کنترل‌های این ADR نباید از طریق schema عمومی یا مسیرهای عادی پروفایل ذخیره شوند.

## 2. تصمیم‌ها

### 2.1 طبقه‌بندی و حداقل‌سازی

1. داده‌ها به سه طبقه تقسیم می‌شوند:
   - **Preference:** ترجیحات غیرحساس مانند قالب مطالعه، سبک ورزش یا سلیقهٔ غذایی؛ دسترسی بر اساس مالکیت و تنظیمات عادی.
   - **Sensitive profile:** بیماری، دارو، اطلاعات جنسی، وضعیت جسمانی، محدودیت پزشکی، رژیم درمانی و دادهٔ سلامت قابل استنباط؛ رمزنگاری سمت برنامه الزامی.
   - **Secret/credential:** کلیدها و توکن‌ها؛ هرگز در پروفایل یا متن Audit ذخیره نمی‌شوند.
2. هر فیلد باید purpose، domain، retention و مجوز استفادهٔ مشخص داشته باشد. داده‌ای که برای یک قابلیت لازم نیست جمع‌آوری نمی‌شود.
3. تا آماده شدن مسیر رمزنگاری و رضایت، فیلدهای حساس در API با پاسخ کنترل‌شدهٔ `FEATURE_NOT_AVAILABLE` یا اعتبارسنجی رد می‌شوند؛ fallback به ذخیرهٔ plaintext ممنوع است.

### 2.2 Envelope Encryption

1. برای هر کاربر یک DEK مستقل و تصادفی 256-bit در نظر گرفته می‌شود؛ DEK فقط در سمت سرور و در حافظهٔ کوتاه‌عمر قابل استفاده است.
2. DEK با KEK محیطی/KMS یا سازوکار مدیریت کلید self-hosted مورد تأیید Wrap می‌شود. کلید خام در DB، Redis، Log، Backup قابل‌خواندن یا کلاینت ذخیره نمی‌شود.
3. ciphertext شامل نسخهٔ قالب، شناسهٔ کلید، nonce تصادفی 96-bit، tag احراز اصالت و ciphertext است.
4. چرخش KEK با re-wrap کردن DEKها انجام می‌شود؛ چرخش DEK مستلزم decrypt/re-encrypt کنترل‌شده و قابل بازیابی است.
5. کلید مشتق‌شده از JWT secret فقط برای خواندن دادهٔ legacy در مسیر مهاجرت محدود باقی می‌ماند؛ ایجاد ciphertext جدید یا fallback خاموش و بی‌صدا به آن ممنوع است. حذف fallback فقط پس از گزارش مهاجرت کامل و Backup قابل بازیابی مجاز است.

### 2.3 AAD و جلوگیری از جابه‌جایی ciphertext

هر رمزنگاری باید AAD canonical و versioned داشته باشد که حداقل شامل این مقادیر پایدار باشد:

- `user_id` (مرز tenant/مالک)
- `entity_type` و `entity_id`
- `field_name`
- `data_domain` (مانند `healthcare`، `nutrition`، `exercise`)
- `purpose` یا purpose ثابت رمزنگاری
- `aad_version`

AAD نباید به نام، رنگ، ترتیب یا شناسهٔ اتصال‌پذیر و قابل‌تغییر Label وابسته باشد؛ تغییر Label نباید داده را غیرقابل رمزگشایی کند. مجوز scope و رضایت در لایهٔ Authorization جداگانه بررسی می‌شوند و نباید با AAD جایگزین شوند. هر تغییر در AAD version نیازمند مسیر مهاجرت صریح است.

### 2.4 مجوز و رضایت در زمان دسترسی

1. مجوز هر درخواست از ترکیب مالکیت، actor، purpose، scope، وضعیت رضایت، انقضا، لغو و privacy classification محاسبه می‌شود.
2. رضایت فقط مجوز پردازش مشخص است؛ به معنی انتقال مالکیت داده یا مجوز دسترسی دائمی نیست.
3. مالک می‌تواند دادهٔ خودش را از مسیر عادی بخواند؛ Agent، Planning، Recommendation و سرویس خارجی فقط از facade محدود و scope-specific استفاده می‌کنند.
4. بررسی رضایت باید در همان عملیات حساس و تا حد امکان در همان transaction انجام شود؛ cache رضایت بدون invalidation قطعی پس از revoke مجاز نیست.
5. لغو رضایت باید قبل از هر دسترسی بعدی مؤثر شود. لغو دسترسی Agent نباید دسترسی مستقیم مالک به داده را مسدود کند.
6. هیچ سرویس AI ثالثی دادهٔ حساس خام دریافت نمی‌کند مگر اینکه قابلیت، قرارداد پردازش، رضایت مجزا و بررسی امنیتی مستقل تصویب شده باشد. پیش‌فرض: عدم ارسال.

### 2.5 Audit قابل اتکا

1. برای هر READ، WRITE، DENIED، EXPORT و DELETE حساس، یک رویداد حداقلی شامل actor، user، purpose، scope، entity، نتیجه، زمان و correlation id ثبت می‌شود.
2. متن، مقدار فیلد، کلید، ciphertext، token یا دادهٔ پزشکی خام وارد Audit metadata یا Log نمی‌شود.
3. برای عملیات رمزگشایی حساس، ثبت Audit باید durable و fail-closed باشد: اگر ثبت رویداد یا Outbox پایدار در دسترس نیست، دسترسی Agent رد می‌شود.
4. Audit باید append-only در سطح مجوز DB باشد؛ نقش runtime مجوز UPDATE/DELETE روی رکوردهای Audit ندارد. اصلاحات با رویداد جبرانی انجام می‌شود.
5. Outbox و عملیات حساس باید در یک transaction مرجع ثبت شوند تا شکست بین ثبت رویداد و عملیات قابل تشخیص و بازیابی باشد.
6. `AiAuditService.record` فعلی برای telemetry و رویدادهای غیرحیاتی باقی می‌ماند؛ به‌تنهایی تضمین امنیتی این ADR محسوب نمی‌شود.

### 2.6 حذف و نگهداری

- سیاست retention برای هر domain و purpose مشخص و قابل مشاهده است.
- حذف قطعی داده باید شامل ciphertext، نسخه‌های مشتق‌شده، cache، index، export موقت و نسخه‌های پشتیبان طبق چرخهٔ انقضا باشد.
- Crypto-shredding فقط وقتی ادعا می‌شود که تمام نسخه‌های DEK و کلیدهای قابل بازیابی مربوط به کاربر از مسیرهای فعال و Backup طبق سیاست حذف شده باشند.
- حذف حساب یا لغو رضایت به‌تنهایی نباید به‌اشتباه معادل حذف فوری همهٔ نسخه‌های Backup معرفی شود.

## 3. معماری مرجع جریان Agent

```
Agent request
  -> authenticate actor
  -> resolve user ownership
  -> resolve purpose + requested scopes
  -> evaluate current consent + expiry + revocation
  -> enforce data classification and minimization
  -> durable audit intent / transaction
  -> decrypt via scoped data-access facade (AAD verified)
  -> return minimum necessary projection
  -> record completion / denial outcome
```

هر مرحله با شکست غیرمنتظره باید به‌صورت امن متوقف شود. Agent نباید به Prisma یا CryptoService خام دسترسی مستقیم داشته باشد.

## 4. مهاجرت از وضعیت موجود

1. **Inventory:** تمام call-siteهای `CryptoService.encrypt/decrypt`، فیلدهای حساس، مسیرهای read/list/export، cacheها، Agent tools و logها شناسایی شوند.
2. **Schema:** جدول کلید کاربر، metadata نسخهٔ رمزنگاری و شناسهٔ کلید با constraints و ownership مناسب طراحی شود؛ plaintext در migration تولید نشود.
3. **Crypto vNext:** API صریح مانند `encryptField(context, plaintext)` و `decryptField(context, envelope)` اضافه شود؛ API بدون context برای دادهٔ حساس قابل استفاده نباشد.
4. **Access facade:** مسیرهای مالک و Agent از هم جدا شوند؛ Agent فقط projection حداقلی و scope-authorized دریافت کند.
5. **Audit:** outbox تراکنشی و محدودیت‌های append-only قبل از فعال‌سازی دادهٔ حساس مستقر شوند.
6. **Backfill:** داده‌های موجود فقط با job قابل resume، batch، idempotent، قابل پایش و با نگهداری ciphertext قدیمی تا تأیید decrypt آزمایشی منتقل شوند.
7. **Cutover:** نوشتن plaintext برای domain حساس با constraint/guard سمت سرویس و دیتابیس ممنوع شود.
8. **Legacy retirement:** کلید legacy و قالب قدیمی پس از تأیید کامل صحت، Backup restore drill و تأیید امنیتی حذف شوند.

## 5. معیارهای پذیرش

- [ ] جابه‌جایی ciphertext میان دو کاربر، دو رکورد، دو فیلد یا دو domain به‌علت AAD نامعتبر رد شود.
- [ ] دسترسی cross-tenant در API، Agent tool، export و background job رد شود.
- [ ] revoke و expiry در همان درخواست بعدی اعمال شود؛ تست race و cache invalidation وجود داشته باشد.
- [ ] Agent بدون scope یا consent معتبر حتی نتواند plaintext را دریافت کند.
- [ ] خرابی DB/Outbox مانع رمزگشایی Agent شود و رویداد حساس بی‌صدا حذف نشود.
- [ ] هیچ دادهٔ حساس یا secret در logs، traces، event bus عمومی، analytics یا error reporting ظاهر نشود.
- [ ] تست tamper، nonce، key id ناشناخته، key rotation، re-wrap، re-encrypt و restore از Backup وجود داشته باشد.
- [ ] تست مهاجرت اثبات کند دادهٔ legacy قابل خواندن می‌ماند و پس از cutover plaintext جدید تولید نمی‌شود.
- [ ] تست حذف و retention تمام نسخه‌های مشتق‌شده و مسیرهای Backup را پوشش دهد.
- [ ] تست‌های مالک، Agent، revoke، expired consent، concurrent revoke/grant و cross-user به‌صورت خودکار در CI اجرا شوند.

## 6. ریسک‌ها و گزینه‌های ردشده

- **رمزنگاری با یک کلید سراسری بدون AAD:** رد؛ جابه‌جایی ciphertext و blast radius نامحدودتر ایجاد می‌کند.
- **استفاده از JWT secret به‌عنوان کلید داده:** رد؛ چرخهٔ عمر و دامنهٔ این دو secret متفاوت است.
- **اتکا به prompt یا دستورالعمل Agent برای حریم خصوصی:** رد؛ کنترل باید در backend و مرز داده enforce شود.
- **اتکا به Audit غیرهمزمان best-effort برای دسترسی حساس:** رد؛ از دست رفتن Audit باید دسترسی Agent را متوقف کند.
- **ذخیرهٔ دادهٔ حساس تا زمان تکمیل امنیت و وعدهٔ رمزنگاری در آینده:** رد؛ در این فاصله جمع‌آوری این داده‌ها غیرفعال می‌ماند.

## 7. مرز این ADR

این سند تصمیم معماری است، نه ادعای پیاده‌سازی. تصویب آن به معنی فعال شدن فیلدهای پزشکی/دارویی/جسمانی نیست. اجرای هر مرحله باید در PRهای کوچک با تست، بررسی امنیتی، migration plan و rollback مستقل انجام شود.

## 8. اسناد مرتبط

- `04_ARCHITECTURE/Security_Architecture_v1.0.md`
- `backend/src/common/crypto/crypto.service.ts`
- `backend/src/ai/audit.service.ts`
- `backend/src/labels/label-profiles.service.ts`
- `backend/src/notes/notes.service.ts`
