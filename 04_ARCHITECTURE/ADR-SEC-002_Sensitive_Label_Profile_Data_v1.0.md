# ADR-SEC-002 — حفاظت از داده‌های حساس پروفایل لیبل

- **وضعیت:** Proposed — نیازمند بازبینی پیش از پیاده‌سازی
- **تاریخ:** 2026-12-28
- **دامنه:** Label Profiles (healthcare, food, exercise, learning) و دسترسی دستیار
- **وابستگی:** Security Architecture v1.0، CryptoService موجود، AuditService/AiAuditService
- **هدف:** تعریف قرارداد امنیتی Slice B2؛ این ADR به‌تنهایی مجوز ذخیره داده حساس یا فعال‌سازی دستیار نیست.

## 1. زمینه و مسئله

یادآور ممکن است در آینده داده‌هایی مانند اطلاعات پزشکی، دارو، آلرژی، وضعیت جسمانی، رژیم غذایی و سایر داده‌های خصوصی را در پروفایل‌های ساختاریافته نگهداری کند. این داده‌ها می‌توانند سلامت یا ویژگی‌های حساس فرد را آشکار کنند. کنترل دسترسی صرفاً بر اساس مالکیت رکورد کافی نیست: هر مصرف‌کننده (کاربر، دستیار، سرویس داخلی، export و job) باید برای هر عملیات و scope مجاز باشد.

زیرساخت موجود شامل CryptoService با AES-256-GCM و قالب ciphertext نسخه‌دار، و AuditService متصل به AiAuditService است. CryptoService فعلی یک کلید فعال سراسری برای محتوای Private Note دارد و API آن AAD دریافت نمی‌کند. بنابراین استفاده مستقیم از آن برای پروفایل‌ها بدون توسعه، جداسازی cryptographic context را تضمین نمی‌کند. AuditService نیز در حال حاضر write را best-effort انجام می‌دهد؛ این رفتار برای مسیر حساس که ثبت دسترسی بخشی از کنترل امنیتی است کافی نیست.

## 2. تصمیم‌ها

### D1 — توسعه زیرساخت موجود، نه ایجاد رمزنگاری موازی

CryptoService موجود حفظ و با API صریح context-aware توسعه داده می‌شود. هیچ کد رمزنگاری موازی در LabelProfilesService نوشته نمی‌شود. سازگاری ciphertextهای فعلی Note حفظ می‌شود و تغییرات قالب باید versioned و backward-compatible باشند.

### D2 — AES-256-GCM با AAD اجباری و canonical

هر payload حساس با AES-256-GCM رمز می‌شود. AAD باید از encoding canonical و versioned ساخته شود و حداقل این مقادیر را bind کند:

- tenant/user ID
- label ID
- profile record ID
- data domain / field group
- schema version
- encryption context version

AAD محرمانگی ایجاد نمی‌کند، اما جابه‌جایی ciphertext بین کاربران، لیبل‌ها، رکوردها یا دامنه‌های متفاوت را با شکست authentication tag متوقف می‌کند. AAD از ورودی کاربر یا رشته‌های مبهم concatenation ساخته نمی‌شود. تمام اجزای آن از رکورد مالکیت‌سنجی‌شده سمت سرور استخراج می‌شوند.

### D3 — Envelope encryption و جداسازی کلید

برای هر کاربر یک DEK تصادفی مستقل در نظر گرفته می‌شود؛ DEK فقط به‌صورت wrapped در پایگاه داده ذخیره می‌شود. KEK در secret manager/KMS یا در self-hosted در secret store خارج از DB نگهداری می‌شود. کلید خام هرگز در DB، لاگ، telemetry یا کلاینت ذخیره نمی‌شود.

ساختار metadata کلید باید شامل key ID، algorithm، wrapping version و timestamps باشد. چرخش KEK با re-wrap کردن DEKها انجام می‌شود؛ چرخش DEK مستلزم decrypt/re-encrypt رکوردهای مربوطه است. تا زمانی که backup کلید و بازیابی آن آزموده نشده، حذف یا rotation مخرب کلید مجاز نیست.

### D4 — کنترل رضایت در هر عملیات

رضایت یک snapshot زمان ورود به چت نیست. هر read/write توسط دستیار باید در همان درخواست، پس از احراز هویت و ownership check، اعتبار موارد زیر را بررسی کند:

1. رضایت فعال و منقضی‌نشده برای همان user و label؛
2. purpose متناسب با قابلیت درخواستی؛
3. scope دقیق داده/عملیات موردنیاز؛
4. نسخه سیاست و وضعیت لغو؛
5. privacy mode و محدودیت‌های سراسری کاربر.

در شکست، ابهام، timeout یا عدم دسترسی به مرجع رضایت، رفتار **deny-by-default** است. لغو رضایت باید دسترسی‌های بعدی را فوراً متوقف کند؛ cacheهای مجوز باید حذف یا با version/revocation epoch بی‌اعتبار شوند. دسترسی مستقیم کاربر به داده خودش از رضایت دستیار مستقل است.

### D5 — Audit اجباری و بدون payload

برای هر درخواست حساس، رویدادهای READ، WRITE، DENIED، DECRYPT و EXPORT با actor، user، label، record، purpose، scope، policy version، نتیجه و correlation ID ثبت می‌شوند. مقدار حساس، plaintext، ciphertext، prompt، متن چت و داده‌های مشتق‌شده در metadata یا log قرار نمی‌گیرند.

در مسیرهای حساس، audit باید durable و fail-closed باشد: عملیات داده و درج audit در یک transaction/outbox اتمیک انجام می‌شوند یا عملیات تا تضمین ثبت durable متوقف می‌شود. استفاده از fire-and-forget فعلی AuditService برای این مسیر مجاز نیست. دسترسی به audit نیز محدود و خود قابل ممیزی است.

### D6 — تمامیت ledger و حذف داده

رویدادهای consent/audit باید append-only باشند: نقش برنامه مجوز UPDATE/DELETE مستقیم ندارد و trigger یا privilegeهای DB این قاعده را enforce می‌کنند. با این حال، «append-only» به معنی نگهداری نامحدود اطلاعات قابل‌شناسایی نیست. سیاست retention، حذف حساب، legal hold و crypto-shredding باید جداگانه تعریف شوند.

در migration فعلی consent ledger، FKهای ON DELETE CASCADE و نبود trigger/privilege enforcement با ادعای append-only مطلق سازگار نیستند. تا زمان تعیین سیاست retention، مستندات باید آن را event history بنامند، نه ledger غیرقابل‌دستکاری. تغییر این رفتار باید با طراحی حذف/ناشناس‌سازی سازگار باشد، نه با حذف کورکورانه cascade.

### D7 — جداسازی داده حساس از پردازش عمومی

- داده حساس فقط از طریق repository/service مخصوص و پس از policy check قابل خواندن است.
- Prisma model یا generic CRUD نباید plaintext را به ماژول‌های عمومی expose کند.
- plaintext فقط در حافظه و در محدودهٔ کوتاه عملیات مجاز وجود دارد و هرگز به logger، error payload، analytics، tracing یا crash report نمی‌رود.
- ارسال به مدل خارجی فقط با رضایت purpose/scope مشخص و پس از data minimization و redaction مجاز است؛ رضایت کلی assistant personalization مجوز ارسال داده سلامت به provider نیست.
- یادداشت‌ها و مکالمات عمومی دستیار به‌صورت خودکار محل backup داده حساس ساختاریافته نیستند.

## 3. قرارداد API داخلی پیشنهادی

نمونه مفهومی؛ امضای نهایی باید با TypeScript types و تست‌های امنیتی تثبیت شود:

```ts
encryptProfileValue(input: {
  plaintext: Uint8Array;
  context: {
    userId: string;
    labelId: string;
    recordId: string;
    domain: string;
    schemaVersion: number;
  };
}): Promise<EncryptedEnvelope>;

decryptProfileValue(input: {
  envelope: EncryptedEnvelope;
  context: ProfileCryptoContext;
}): Promise<Uint8Array>;
```

Context باید از رکوردی که ownership آن قبلاً تأیید شده ساخته شود؛ فراخواننده حق انتخاب arbitrary userId یا keyId را ندارد. API عمومی encrypt/decrypt نباید قابلیت دور زدن policy consent را داشته باشد؛ crypto و authorization دو کنترل مستقل‌اند.

## 4. مدل داده پیشنهادی

- جدول metadata کلید کاربر: user ID، wrapped DEK، KEK key ID، wrapping version، timestamps و status.
- payload رمز‌شده: ciphertext، nonce، authentication tag یا envelope versioned؛ AAD canonical هنگام decrypt بازسازی می‌شود.
- کلیدها و ciphertext در یک transaction سازگار ایجاد/به‌روزرسانی می‌شوند.
- unique/foreign-key constraints باید مالکیت user-label-record را به‌صورت قابل اثبات enforce کنند؛ صرف وجود user_id و label_id مستقل بدون composite relation کافی نیست.

از ذخیره داده حساس در JSON preferences فعلی یا در consent metadata خودداری می‌شود. preferences فعلی فقط برای مقادیر غیرحساس allowlisted باقی می‌ماند.

## 5. تهدیدها و کنترل‌ها

| تهدید | کنترل الزامی |
|---|---|
| جابه‌جایی ciphertext بین دو کاربر/لیبل | AAD شامل user/label/record/domain |
| نشت DEK یا KEK | envelope encryption، secret manager، عدم logging |
| استفاده پس از لغو رضایت | بررسی آنلاین policy، revocation epoch، deny-by-default |
| audit گم‌شده | transaction/outbox durable و fail-closed |
| prompt/log/trace leakage | data minimization و redaction در همه خروجی‌ها |
| replay یا downgrade | envelope version، key ID، schema/context version و validation |
| cross-tenant access | ownership query و composite constraints |
| حذف غیرقابل‌بازگشت اشتباه | backup/restore drills و crypto-shredding کنترل‌شده |

## 6. آزمون‌های پذیرش Slice B2

1. Round-trip برای payloadهای UTF-8 و binary و شکست tag در صورت تغییر ciphertext.
2. decrypt با AAD اشتباه برای user، label، record، domain یا schema version باید fail شود.
3. کلید ناشناخته، کلید حذف‌شده، envelope ناقص و نسخه ناشناخته باید fail-closed شوند.
4. لغو یا انقضای consent بین دو درخواست باید درخواست دوم را رد کند؛ تست race هم‌زمان الزامی است.
5. کاربر A نتواند رکورد یا wrapped DEK کاربر B را بخواند یا decrypt کند.
6. هیچ plaintext/ciphertext/prompt حساس در log، trace، analytics، error و audit metadata ظاهر نشود.
7. audit write failure باید عملیات حساس را متوقف یا transaction را rollback کند.
8. rotation و re-wrap با backup/restore واقعی و rollback آزمایش شوند.
9. حذف حساب، retention، backup و crypto-shredding end-to-end تست شوند.
10. export فقط برای owner و با audit قابل ردیابی باشد.

## 7. مراحل اجرا

- **B2.0 — قرارداد و threat model:** تصویب این ADR، تعیین data inventory، purpose/scope matrix و retention policy.
- **B2.1 — Crypto foundation:** context-bound envelope، DEK/KEK lifecycle، migration و compatibility tests.
- **B2.2 — Authorization:** policy service برای consent/scope در هر read/write و invalidation.
- **B2.3 — Durable audit:** outbox/transactional audit، DB permissions و append-only enforcement.
- **B2.4 — Encrypted profile storage:** فقط پس از تکمیل B2.1 تا B2.3؛ هیچ UI یا AI consumer زودتر فعال نشود.
- **B2.5 — Verification:** adversarial tests، restore/rotation drill، privacy review و penetration test.

## 8. پیامدها و محدودیت‌ها

- latency و پیچیدگی ذخیره‌سازی افزایش می‌یابد؛ caching plaintext مجاز نیست مگر با TTL کوتاه، scope-bound و revocation-aware.
- قابلیت جست‌وجوی مستقیم روی plaintext رمز‌شده محدود می‌شود؛ هر index مشتق‌شده باید جداگانه threat-model و consent داشته باشد.
- رمزنگاری به‌تنهایی مجوز پردازش یا ارسال داده نیست.
- این ADR ادعای انطباق حقوقی با GDPR یا مقررات پزشکی ایجاد نمی‌کند؛ بررسی حقوقی جداگانه لازم است.

## 9. موارد باز برای تصویب پیش از کدنویسی

1. KMS/secret manager هدف برای محیط production و self-hosted.
2. retention و deletion semantics برای consent events و audit events.
3. ماتریس دقیق purpose × scope × actor × operation.
4. آیا و تحت چه شرایطی داده حساس می‌تواند به provider خارجی ارسال شود.
5. تعریف backup key escrow و مسئولیت recovery.

**قاعده انتشار:** تا زمانی که B2.1–B2.3 و آزمون‌های پذیرش مرتبط سبز نشده‌اند، دریافت یا ذخیره فیلدهای حساس سلامت/بدن/دارو در API ممنوع است.
