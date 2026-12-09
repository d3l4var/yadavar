# یادآور | YADAVAR

## Security Architecture

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹
**معماری مرجع:** System Architecture v1.0، Physical Schema DDL v1.0، API Specification v1.0، Technical Stack Selection v1.0، Runbook & Deployment v1.0

---

## فهرست

۱. مأموریت سند و جایگاه آن
۲. ویژگی حیاتی: داده‌های سلامت‌محور ADHD
۳. اصول امنیت یادآور
۴. مدل تهدید (Threat Model)
۵. احراز هویت (Authentication)
۶. کنترل دسترسی و مجوزدهی (Authorization)
۷. رمزنگاری داده‌ها
۸. معماری حریم خصوصی سه‌سطحی
۹. امنیت Autonomy Gateway و Change Set
۱۰. امنیت API
۱۱. امنیت کلاینت‌ها (Web و Mobile)
۱۲. امنیت زیرساخت و DevOps
۱۳. مدیریت Secretها و کلیدها
۱۴. Audit Logging و مانیتورینگ امنیتی
۱۵. امنیت Backup و بازیابی
۱۶. انطباق با مقررات (GDPR و ارتساخت)
۱۷. ریسک‌های امنیتی و شاخص‌های کاهش
۱۸. تست‌های امنیتی و مرور دوره‌ای
۱۹. ADRهای امنیتی
۲۰. تاریخچه نسخه‌ها
۲۱. ارجاعات

---

## ۱. مأموریت سند و جایگاه آن

### ۱.۱ — مأموریت

این سند معماری امنیت یادآور را به‌صورت تفصیلی و اجرایی تعریف می‌کند: مدل تهدید، کنترل‌های فنی، رمزنگاری، حریم خصوصی، امنیت زیرساخت و فرآیندهای مربوطه.

### ۱.۲ — جایگاه در سلسله‌مراتب اسناد

```
System Architecture v1.0 (بخش ۱۱: معماری امنیت — سطح کلی)
        ↓ تفصیلی‌سازی
این سند (Security Architecture v1.0 — سطح اجرایی)
        ↓ اعمال در
Physical Schema DDL v1.0 (رمزنگاری در سطح شما)
API Specification v1.0 (امنیت در سطح قرارداد API)
Runbook & Deployment v1.0 (امنیت در بهره‌برداری)
Testing & QA Strategy v1.0 (تست‌های امنیتی)
```

### ۱.۳ — دامنه

- همه سرویس‌های Backend (NestJS)، کلاینت‌های Web (React) و Mobile (React Native)
- PostgreSQL 16، Redis 7، S3-compatible storage (MinIO)، زیرساخت Docker
- همه داده‌های کاربر: تقویم، تسک، نوت، ایونت، لیبل، attachment، پروفایل برنامه‌ریزی

---

## ۲. ویژگی حیاتی: داده‌های سلامت‌محور ADHD

### ۲.۱ — طبقه‌بندی حساسیت داده

داده‌های یادآور علی‌رغم ظاهر «ابزار بهره‌وری»، ماهیتاً داده‌های **سلامت‌محور** هستند:

| داده | حساسیت | دلیل |
|---|---|---|
| یادداشت‌های Private (فکر، ژورنال، Brain Dump) | **حیاتی** | ممکن است افکار شخصی، وضعیت روان، یا محتوای درمانی باشند |
| الگوی انرژی و رفتاری کاربر (Energy Level، Stuck الگوها) | بالا | از این داده‌ها می‌توان وضعیت سلامت روان را استنباط کرد |
| تقویم و رویدادها | بالا | نقشه زندگی شخصی و حرفه‌ای |
| تسک‌ها و لیبل‌ها | بالا | زمینه‌های کاری و شخصی |
| اطلاعات احراز هویت | حیاتی | credential |
| Attachments | حیاتی | محتوای فایل کاربر |

### ۲.۲ — نتیجه معماری

این طبقه‌بندی سه پیامد طراحی دارد:

۱. **پیاده‌سازی استانداردهای داده سلامت‌محور** حتی اگر از نظر قانونی «ابزار بهره‌وری» باشیم (شکست امنیتی در این دسته، آسیب شخصی واقعی می‌زند نه صرفاً مالی)
۲. **Prevent Data Inference:** هیچ‌گونه خروجی آماری/تحلیلی نباید امکان استنباط وضعیت سلامت کاربر را برای طرف‌های ثالث فراهم کند
۳. **Minimization:** MVP فقط داده‌هایی جمع می‌کند که قابلیت‌ها واقعاً نیاز دارند (مثلاً GPS در MVP اصلاً وجود ندارد — F09)

---

## ۳. اصول امنیت یادآور

| # | اصل | معنی عملیاتی |
|---|---|---|
| S1 | **Privacy by Design + Privacy by Default** | پیش‌فرض‌ها محافظه‌کارانه: AI خاموش برای PRIVATE، Discovery فقط در Protected Time |
| S2 | **Least Privilege** | هر سرویس/کاربر حداقل دسترسی لازم |
| S3 | **Defense in Depth** | هر کنترل در ≥۲ لایه (مثلاً محدودیت AI روی PRIVATE: سرویس + تریگر DB + View) |
| S4 | **Secure by Failure** | شکست هر چک امنیتی = مسدود کردن اقدام، نه ادامه دادن |
| S5 | **Audit Everything Sensitive** | هر تغییر برنامه، هر دسترسی AI، هر ورود — ثبت با origin |
| S6 | **No Secrets in Client** | کلاینت هرگز کلید داده را نمی‌بیند؛ رمزگشایی فقط سمت سرور |
| S7 | **Human-Controlled Intelligence** | همان اصل محصول در امنیت: هیچ اقدام خودکار پراثر بدون تأیید کاربر |
| S8 | **Consistent Origin** | هر تغییر دارای منشأ مشخص (user / planning_engine / automation) — ستون origin در شما |

---

## ۴. مدل تهدید (Threat Model)

### ۴.۱ — بازیگران تهدید

| بازیگر | انگیزه | برد تهدید |
|---|---|---|
| **مهاجم بیرونی** | سرقت داده کاربران، باج‌گیری | عمومی (اینترنت) |
| **ذخیره‌ساز ابری** (اگر SaaS) | تجاری | به دسترسی اپ اعتماد نمی‌کنیم → رمزنگاری سمت اپ |
| **اپراتور سرور self-hosted** | — | خطر داخلی؛ مستندات امنیتی و audit log |
| **سرویس AI ثالث** (فاز ۳) | — | نباید متن PRIVATE دریافت کند؛ فقط خلاصه‌های غیرحساس |
| **خود اپلیکیشن** | — | Bug و over-collection؛ با minimization و review کنترل می‌شود |

### ۴.۲ — STRIDE برای یادآور

| تهدید | سناریوی ویژه یادآور | کنترل اصلی |
|---|---|---|
| **Spoofing** | جعل JWT برای دسترسی به حافظه خارجی کاربر | JWT امضاشده + Refresh Rotation + مالکیت در هر Query |
| **Tampering** | دستکاری برنامه کاربر (سوزاندن تعهدات) | Audit Trail کامل + Change Set + امضای origin |
| **Repudiation** | انکار تغییر خودکار توسط سیستم | schedule_history با origin + change_set_id |
| **Information Disclosure** | نشت یادداشت PRIVATE به AI یا لایه لاگ | تریگر DB + View + Sanitizer لاگ (§۱۴) |
| **Denial of Service** | Rate limit در Quick Capture به‌عنوان لایه حیاتی UX | Rate limit اختصاصی (§۱۰) + Circuit breaker |
| **Elevation of Privilege** | دسترسی سرویس به داده ماژول دیگر | مرزبندی سرویس‌ها + Service Token با scope محدود |

### ۴.۳ — خلاصه ریسک‌های برتر

۱. نشت یادداشت PRIVATE (اثر: حیاتی)
۲. Compromis توکن نشست (اثر: بالا)
۳. تسری افقی پس از نفوذ سرویس (اثر: بالا)
۴. زنجیره تأمین (dependency compromise) (اثر: بالا، احتمال: متوسط)

---

## ۵. احراز هویت (Authentication)

### ۵.۱ — معماری احراز هویت

| مؤلفه | تصمیم | جزئیات |
|---|---|---|
| **هش رمز عبور** | `argon2id` | حافظه 64MB، iterations 3، parallelism 1 (تنظیم قابل بازبینی)؛ هیچ الگوریتم دیگری مجاز نیست |
| **Access Token** | JWT RS256 | اعتبار ۱۵ دقیقه؛ claims: `sub`، `scope`، `jti`، `iat`، `exp` |
| **Refresh Token** | Opaque random (256-bit) در Redis | **چرخش با Detection:** هر refresh، توکن قبلی باطل؛ استفاده مجدد از توکن مصرف‌شده → ابطال کل خانواده نشست (Theft Detection) |
| **OAuth 2.0 / OIDC** | Google/Apple — فاز ۲ | PKCE الزامی؛ mapping به حساب محلی |
| **Biometric (Mobile)** | Face ID / Fingerprint | فقط قفل محلی اپ؛ جایگزین احراز هویت سرور نیست |

### ۵.۲ — نشست‌ها

| قاعده | مقدار |
|---|---|
| **حداکثر نشست‌های فعال** | ۵ دستگاه |
| **Suspension** | ابطال همه نشست‌ها پس از تغییر رمز |
| **Idle timeout (Web)** | اپ نشست سمت سرور ندارد؛ JWT کوتاه‌عمر + refresh |
| **Logout** | ابطال access (blocklist تا انقضا) + حذف refresh |

### ۵.۳ — محافظت از Credential

| تهدید | کنترل |
|---|---|
| Credential Stuffing | Rate limit ورود (۱۰/min) + تأخیر تطبیقی پس از ۵ شکست از یک IP/حساب |
| Brute Force | قفل موقت تدریجی (1s → 2s → 5s → 15s)؛ بدون افشای «کاربر وجود دارد» |
| Enumeration | پاسخ یکسان برای «ایمیل ناموجود» و «رمز اشتباه» |
| Leaked Passwords | چک در برابر wordlist رایج (MVP) + HIBP API (فاز ۲، k-anonymity) |

---

## ۶. کنترل دسترسی و مجوزدهی (Authorization)

### ۶.۱ — مدل مجوز

یادآور از مدل **Ownership-Based + Scope** استفاده می‌کند (نه RBAC سازمانی):

```
هر درخواست:
  JWT scope validation (read / write / planning / notifications / admin)
        ↓
  Ownership check: user_id منبع = sub توکن
        ↓
  Service-level access (Service Token فقط سرویس‌های داخلی با scope محدود)
```

### ۶.۲ — قواعد دسترسی داده

| سطح (System Architecture §۱۱.۴) | دسترسی |
|---|---|
| **Owner** | کاربر به همه داده‌های خودش؛ هیچ کاربری به داده کاربر دیگر |
| **Shared** | فقط Shared Commitment با رضایت صریح دو طرف (فاز ۲+) |
| **Public** | فقط metadata رویدادهای عمومی Discovery — بدون داده شخصی |
| **System** | Service Token per-service؛ هر سرویس فقط به جداول حوزه خودش |

### ۶.۳ — قاعده مرز داده

> **هیچ سرویسی حق SELECT روی جداول ماژول دیگر را ندارد.** Planning Engine فقط از طریق APIهای Calendar داده می‌خواند و فقط با Change Set می‌نویسد. تضمین در review + Job سازگاری شبانه.

---

## ۷. رمزنگاری داده‌ها

### ۷.۱ — سه لایه رمزنگاری

| لایه | سازوکار | دامنه |
|---|---|---|
| **In transit** | TLS 1.3 (کلاینت ↔ Gateway؛ سرویس ↔ DB داخل شبکه خصوصی) | همه اتصالات؛ TLS 1.2 ممنوع |
| **At rest (DB)** | رمزنگاری دیسک/حجم (LUKS یا encryption حجم) | کل پایگاه داده |
| **At rest (Application)** | AES-256-GCM با کلید per-user (envelope) | فقط `notes.content` هنگام `privacy_level='PRIVATE'` |

### ۷.۲ — Envelope Encryption برای یادداشت‌های Private

```
Key Hierarchy:
Master Key (KMS محیطی / فایل محافظت‌شده self-hosted)
    ↓ (wrap)
User Key (DEK per user)  ← هرگز سمت کلاینت یا لاگ نمی‌رود
    ↓ (AES-256-GCM)
notes.content (فقط rows با privacy_level='PRIVATE')
```

| قاعده | جزئیات |
|---|---|
| **چرخش** | چرخش فصلی Master Key + re-wrap User Keyها (بدون re-encrypt داده) |
| **Nonce** | تصادفی 96-bit per write؛ هرگز تکرار نمی‌شود (GCM) |
| **مکان کلید** | Redis با TTL کوتاه پس از نشست فعال؛ cache key گره‌خورده به session |
| **حق فراموشی** | حذف User Key = داده بدون امکان بازیابی (Crypto-shredding) — مکمل soft delete |

### ۷.۳ — Attachmentها

- Server-Side Encryption در S3/MinIO
- `storage_path` منطقی؛ هرگز شامل credential یا presigned URL بلندعمر نیست
- Presigned URL: عمر ۱۰ دقیقه؛ صرفاً برای owner

---

## ۸. معماری حریم خصوصی سه‌سطحی

### ۸.۱ — سیاست پردازش بر اساس سطح

| سطح | جست‌وجوی متنی | AI Analysis (فاز ۲+) | Semantic Index | Export |
|---|---|---|---|---|
| **PUBLIC** | ✓ | ✓ | ✓ | ✓ |
| **STANDARD** | ✓ | ✓ (محدود) | ✓ | ✓ |
| **PRIVATE** | ✓ (سرور خودمان) | **ممنوع** | **ممنوع** | ✓ |

### ۸.۲ — کنترل‌های اجرای سیاست (Defense in Depth — سه خط دفاعی)

```
خط ۱ — سرویس: Privacy Service چک قبل از ارسال به AI
خط ۲ — دیتابیس: تریگر note_ai_analysis → EXCEPTION برای PRIVATE/off
خط ۳ — کانال خواندن: سرویس AI فقط از View notes_ai_processable می‌خواند
```

### ۸.۳ — سیاست لاگ در برابر محتوا

| قاعده | جزئیات |
|---|---|
| **بدون محتوا در لاگ** | لاگ‌ها فقط شامل ID، عملیات، نتیجه هستند؛ متن نوت/تسک هرگز در لاگ نمی‌آید |
| **Sanitizer** | Logger hook: فیلدهای محتوایی قبل از serialization حذف می‌شوند |
| **Error reporting** | Sentry با `beforeSend` که payloadهای محتوایی را ماسک می‌کند |

---

## ۹. امنیت Autonomy Gateway و Change Set

### ۹.۱ — پیوند امنیت با اصل محصول

قواعد Human-Controlled Intelligence در Planning Engine v1.0 از دیدگاه امنیتی یعنی **داخل‌سازی تغییرات پراثر در کنترل رضایت کاربر**:

| کنترل امنیتی | پیاده‌سازی |
|---|---|
| **سیاست مالکیتی** | `autonomy_policies` per profile per change_type — UNIQUE(profile_id, change_type) در DB |
| **مسدودسازی کامل** | autonomy_level=FORBIDDEN → هر تلاش اعمال خودکار با `AUTONOMY_VIOLATION` (HTTP 422) |
| **تغییرات حساس** | FIXED_CHANGE، FIXED_RESCHEDULE، PROTECTED_CHANGE، DELETE، MULTI_DAY_REPLAN به‌صورت پیش‌فرض ≥ USER_APPROVAL |
| **امضای origin** | هر اعمال دارای origin ثبت‌شده در `schedule_history` — انکارپذیری رد می‌شود |
| **Atomicity** | اعمال Change Set در یک تراکنش؛ شکست جزئی = rollback کامل |
| **Undo الزامی** | هر اعمال خودکار → history state برای UNDO؛ بدون undo log، apply رد می‌شود |

### ۹.۲ — سناریوی حمله و پاسخ

| سناریو | پاسخ |
|---|---|
| سرویس آلوده تلاش می‌کند Fixed Commitment را خودکار جابه‌جا کند | Gateway چک policy → 422 AUTONOMY_VIOLATION + Alert امنیتی |
| کاربر Change Set را تأیید می‌کند اما بین تأیید و اعمال، برنامه تغییر کرده | Conflict check قبل از اعمال؛ تداخل → 409 CONFLICT_STATUS + ساخت Change Set جدید |
| تلاش Undo خارج از پنجره مجاز | پنجره Undo: ۲۴ ساعت؛ خروج از پنجره → مسیر Replanning دستی |

---

## ۱۰. امنیت API

### ۱۰.۱ — اعتبارسنجی ورودی

| لایه | سازوکار |
|---|---|
| **Schema validation** | Zod strict روی همه DTOها؛ فیلد ناشناخته = رد (پیش‌فرض strict) |
| **محدودیت طول** | title ≤500، content ≤ 1MB، فایل ≤ 25MB (MVP) |
| **Sanitization** | خروجی HTML از محتوا فقط با escape سمت کلاینت (XSS) |
| **UUID check** | همه شناسه‌ها با format uuid اعتبارسنجی می‌شوند |

### ۱۰.۲ — Rate Limiting (از API Specification §۱۷)

| مسیر | حد |
|---|---|
| Auth | 10/min — 100/h |
| عادی (Authenticated) | 100/min — 5,000/h |
| Quick Capture | 300/min — 20,000/h |
| Planning Engine | 30/min — 1,000/h |

> منطق ADHD: Quick Capture باید در لحظه Brain Dump نرخ بالا تحمل کند؛ Planning محدود است چون محاسباتی و حساس است.

### ۱۰.۳ — محافظت‌های OWASP API Top 10

| ریسک | کنترل یادآور |
|---|---|
| API1 Broken Object Level | Ownership check در repository layer (کلاینت هرگز user_id نمی‌فرستد) |
| API2 Broken Authentication | §۵ کامل |
| API3 Broken Property Level | Response DTOها با allowlist فیلد؛ مخلوط شدن schemaهای read/write ممنوع |
| API4 Unrestricted Resource | Rate limit + محدودیت صفحه (limit ≤100) + timeout 10s |
| API5 Broken Function Level | Admin endpoints جدا با scope=admin |
| API6 Unrestricted Business Flow | Autonomy Gateway + Change Set (بخش ۹) |
| API7 SSRF | هیچ ورودی URL از کاربر fetch نمی‌شود (فقط ذخیره) |
| API8 Security Misconfiguration | Config review در CI؛ helmet/NestJS middleware |
| API9 Improper Inventory | OpenAPI contract = منبع واحد؛ drift detection |
| API10 Unsafe Consumption | Webhookهای ثالث فقط فاز بعد + امضای HMAC |

---

## ۱۱. امنیت کلاینت‌ها (Web و Mobile)

### ۱۱.۱ — Web (React)

| کنترل | جزئیات |
|---|---|
| CSP | `Content-Security-Policy` سخت‌گیرانه؛ بدون inline script |
| Cookies | نشست فقط با JWT در memory + refresh در httpOnly Cookie (SameSite=Lax, Secure) |
| XSS | هیچ `dangerouslySetInnerHTML` برای محتوای کاربر؛ escape پیش‌فرض |
| CSRF | توکن‌های Bearer در header؛ کوکی refresh با SameSite + چک Origin |

### ۱۱.۲ — Mobile (React Native)

| کنترل | جزئیات |
|---|---|
| ذخیره توکن | Keychain (iOS) / Keystore (Android) — نه AsyncStorage |
| قفل محلی | Biometric/PIN اختیاری برای بازکردن اپ |
| Deep Link | اعتبارسنجی host؛ بدون اجرای data خارجی |
| Screenshot (اختیاری) | پرچم حذف محتوا در app switcher — به‌دلیل حساسیت یادداشت‌ها |
| Build | بدون secret در bundle؛ config از سرور |

---

## ۱۲. امنیت زیرساخت و DevOps

### ۱۲.۱ — شبکه (مطابق Runbook §۱۲)

| کنترل | جزئیات |
|---|---|
| Firewall | UFW: فقط 443 (+22 با whitelist)؛ DB/Redis/MinIO فقط شبکه داخلی Docker |
| SSH | کلید عمومی؛ fail2ban؛ root login ممنوع |
| SSL | Let's Encrypt + autorenewal؛ HSTS |
| Container | user non-root؛ imageهای minimal؛ read-only filesystem در صورت امکان |

### ۱۲.۲ — CI/CD Security Gates

| گیت | ابزار | مسدودسازی؟ |
|---|---|---|
| Dependency scan | npm audit + Dependabot + Snyk (فاز ۲) | High/Critical = block merge |
| SAST | ESLint security rules + Semgrep (فاز ۲) | Error = block |
| Secret scanning | gitleaks روی کل تاریخچه | همیشه block |
| Container scan | Trivy | Critical = block |
| IaC review | docker-compose/nginx در PR review | Manual |

### ۱۲.۳ — زنجیره تأمین

- Lockfile الزامی (`package-lock.json`)؛ نصب با `npm ci`
- حداقل‌سازی dependencyها؛ هیچ پکیج با روزنامه‌نگاری کمتر از ۱۲ ماه نگهداری جدید اضافه نمی‌شود بدون justification
- Base imageها با digest ثابت (not latest)

---

## ۱۳. مدیریت Secretها و کلیدها

| قاعده | پیاده‌سازی |
|---|---|
| **Secretها هرگز در git** | .env فقط در سرور/CI secrets؛ gitleaks در pre-commit و CI |
| **چرخش** | DB credential فصلی؛ JWT keypair سالانه؛ Master Key فصلی |
| **دسترسی** | تولید فقط با deploy pipeline؛ ورود دستی ممنوع در Prod |
| **Self-hosted** | Master Key در فایل با permission 0600 خارج volume مشترک؛ Runbook مسیر دقیق |
| **ترتیب ابطال** | نشست → توکن → کلید داده → credential زیرساخت |

---

## ۱۴. Audit Logging و مانیتورینگ امنیتی

### ۱۴.۱ — رویدادهای الزامی Audit

| رویداد | جزئیات ثبت |
|---|---|
| ورود/خروج/شکست ورود | user، IP، زمان، نتیجه |
| تغییر رمز / ابطال نشست | user، زمان |
| اعمال Change Set | change_set_id، origin، تعداد آیتم‌ها |
| تلاش AUTONOMY_VIOLATION | سرویس، change_type، policy (سینال امنیتی) |
| دسترسی/حذف AI analysis | note_id (بدون متن)، نتیجه چک privacy |
| تغییر privacy_level | از/به، مخصوصاً به PRIVATE (شامل پاک‌سازی AI) |
| دسترسی فایل | attachment_id، عملیات |

### ۱۴.۲ — پایداری لاگ

| مورد | مقدار |
|---|---|
| محل | جدول audit + Loki (فقط metadata) |
| Retention | امنیتی: ۱۲ ماه؛ عملیاتی: ۳۰ روز |
| دسترسی | فقط Operator (self-hosted) / تیم امنیت (SaaS)؛ خواندنی برای کاربر: بخش «فعالیت‌های من» |

### ۱۴.۳ — Alerting

| آلارم | آستانه |
|---|---|
| شکست ورود پیاپی | >۲۰ در ۱۰ دقیقه از یک IP |
| AUTONOMY_VIOLATION تکراری | >۵ در ۱ ساعت |
| حجم Quick Capture غیرعادی | >۱۰۰۰/min یک user (نشانه abuse/script) |
| خطای رمزگشایی GCM | هر مورد = صفحه P1 |

---

## ۱۵. امنیت Backup و بازیابی

| کنترل | جزئیات |
|---|---|
| رمزنگاری Backup | کل backupها رمزنگاری‌شده؛ کلید جدا از DB |
| محل | خارج سرور اصلی (object storage دوم/سرور دوم) |
| تست بازیابی | ماهانه — شامل صحت رمزگشایی Private notes |
| حذف امن | Backupهای منقضی با destructive delete (نه فقط expiry فایل) |
| پیوند حق فراموشی | حذف کامل کاربر بعد از ۳۰ روز اعمال روی DB + seed برای انطباق backup در چرخه retention |

---

## ۱۶. انطباق با مقررات (GDPR و ارتساخت)

### ۱۶.۱ — حقوق کاربر

| حق | پیاده‌سازی یادآور |
|---|---|
| **دسترسی (Export)** | JSON Export کامل همه داده‌ها (شامل Private — رمزگشایی برای خود کاربر) |
| **حذف (Erasure)** | حذف نرم فوری + hard delete ۳۰ روزه + crypto-shredding کلید |
| **تصحیح** | ویرایش مستقیم همه موجودیت‌ها |
| **انتقال‌پذیری** | فرمت JSON استاندارد در Export |
| **اعتراض به پردازش خودکار** | خاموش‌کردن AI per-note و سراسری؛ Autonomy policies |

### ۱۶.۲ — اصول پردازش

| اصل | پاسخ یادآور |
|---|---|
| **Purpose limitation** | داده فقط برای حافظه خارجی و برنامه‌ریزی استفاده می‌شود؛ فروش/تبلیغات ممنوع |
| **Minimization** | GPS، مخاطبین، OCR — در MVP وجود ندارند (F09) |
| **Storage limitation** | حذف حساب → پاک‌سازی در ۳۰ روز |
| **نقل‌قول علمی مرتبط** | BMC Psychiatry ۲۰۲۵: مرز «ابزار پشتیبانی، نه درمان» — پیامد امنیتی: نباید ادعای درمان کرد و نباید داده را مثل داده درمانی بیرون فرستاد |

### ۱۶.۳ — ارسال داده به ثالث

| ثالث | داده ارسالی | ممنوعیت |
|---|---|---|
| سرویس AI (فاز ۳) | فقط نوت‌های غیرPRIVATE + خلاصه‌های ایمن‌شده | متن PRIVATE هرگز |
| Push service | payload خاموش (بدون محتوا): «یادآور: ۱ یادآوری» | متن یادآوری در push خاموش |
| Analytics | شمارنده رویداد بی‌نام | هیچ identifier مستقیم |

---

## ۱۷. ریسک‌های امنیتی و شاخص‌های کاهش

| ریسک | احتمال | اثر | کاهش | باقیمانده |
|---|---|---|---|---|
| نشت PRIVATE به AI/لاگ | پایین | حیاتی | سه خط دفاعی §۸ | پایین |
| سرقت نشست | متوسط | بالا | Refresh rotation + detection §۵ | متوسط-پایین |
| باج‌افزار سرور self-hosted | متوسط | بالا | Backup رمزنگاری خارجی + تست بازیابی §۱۵ | متوسط |
| Dependency compromise | متوسط | بالا | گیت‌های CI §۱۲.۳ | متوسط |
| پیکربندی غلط استقرار | متوسط | بالا | Runbook + IaC review | پایین |

---

## ۱۸. تست‌های امنیتی و مرور دوره‌ای

| فعالیت | تناوب | ملاک پذیرش |
|---|---|---|
| Security Unit Tests (ownership, privacy, autonomy) | هر commit | 100% pass |
| Dependency scan | هر commit | بدون Critical |
| تست نفوذ داخلی (checklist OWASP) | هر Release Minor | بدون یافته High |
| تست نفوذ بیرونی | فاز ۲ و هر سال | بدون یافته High بدون ticket |
| مرور دسترسی‌ها و secretها | هر فصل | ثبت در Runbook |
| شبیه‌سازی حادثه ( tabletop ) | هر فصل | گزارش و به‌روزرسانی Runbook |

> تست‌های مرتبط با Testing & QA Strategy v1.0: Security Suite بخشی از CI است و آماده‌سازی ۴ پرسونا ADHD شامل سناریوهای حریم خصوصی (PRIVATE → بدون AI) نیز هست.

---

## ۱۹. ADRهای امنیتی

### ADR-S01: Refresh Token با چرخش و Detection

**وضعیت:** تأییدشده

**زمینه:** JWT بلندعمر ساده، ریسک سرقت نشست بالا می‌برد؛ UX ADHD به ورود مکرر تحمل ندارد.

**تصمیم:** Access کوتاه‌عمر (۱۵ دقیقه) + Refresh Opaque با چرخه خانوادگی؛ استفاده مجدد توکن مصرف‌شده → ابطال کل خانواده.

**نتیجه:** تعادل UX (لاگین نادر) با امنیت (پنجره سرقت < ۱۵ دقیقه + تشخیص).

### ADR-S02: رمزنگاری سمت اپ برای PRIVATE (envelope)

**وضعیت:** تأییدشده

**زمینه:** حالت SaaS یعنی اعتماد به اپراتور DB ناکافی است؛ محتوای ذهنی کاربر حیاتی‌ترین داده است.

**تصمیم:** AES-256-GCM per-user روی notes.content فقط برای PRIVATE؛ کلیدها با envelope از KMS/Master Key.

**نتیجه:** حتی نفوذ DB بدون کلید، متن خوانا نمی‌دهد؛ حق فراموشی با crypto-shredding تضمین می‌شود.

### ADR-S03: سه خط دفاعی حریم خصوصی AI

**وضعیت:** تأییدشده

**زمینه:** نقض «بدون AI روی PRIVATE» خطای حیاتی است؛ یک لایه چک کافی نیست.

**تصمیم:** Privacy Service (خط ۱) + تریگر DB (خط ۲) + View اختصاصی خواندن AI (خط ۳).

**نتیجه:** عبور حمله نیازمند سه شکست هم‌زمان؛ each layer مستقل تست می‌شود.

### ADR-S04: امنیت Autonomy Gateway به‌عنوان کنترل رضایت

**وضعیت:** تأییدشده

**زمینه:** تغییرات خودکار برنامه، سطح اثر بالا دارند و اعتماد کاربر ADHD شکننده است.

**تصمیم:** سیاست‌ها per-profile در DB با UNIQUE enforcement؛ تغییرات حساس هرگز AUTO نمی‌شوند؛ ثبت origin در history.

**نتیجه:** انکارپذیری حذف؛ Human-Controlled Intelligence از نظر فنی قابل اثبات است.

### ADR-S05: MVP بدون GPS و بدون مخاطبین

**وضعیت:** تأییدشده

**زمینه:** Context Awareness کامل (F09) نیاز به مکان دارد؛ اما minimization مهم‌تر از کامل‌بودن است.

**تصمیم:** Context در MVP فقط از لیبل‌های زمینه‌ای و زمان؛ GPS فاز ۳ با رضایت per-use.

**نتیجه:** سطح داده جمع‌آوری کمینه؛ ریسک Privacy از روز اول پایین.

---

## ۲۰. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تدوین اولیه معماری امنیت: مدل تهدید، احراز هویت، رمزنگاری envelope، سه خط دفاعی حریم خصوصی، امنیت Autonomy Gateway، ADR-S01..S05 |

---

## ۲۱. ارجاعات

### اسناد مرجع

- **System Architecture v1.0** — بخش ۱۱ (اصول امنیت) و ADR-006 (Privacy by Design)
- **Physical Schema DDL v1.0** — بخش ۱۶ (رمزنگاری در سطح شما) و تریگر حریم خصوصی
- **API Specification v1.0** — کدهای خطا، Rate Limiting، scopes
- **Technical Stack Selection v1.0** — NestJS، Passport، argon2، Redis، MinIO
- **Runbook & Deployment v1.0** — امنیت بهره‌برداری، Backup، Incident Response
- **Testing & QA Strategy v1.0** — سناریوهای تست حریم خصوصی و پرسوناها
- **Notes Module v1.0** — سه سطح حریم خصوصی، ممنوعیت AI روی PRIVATE
- **Planning Engine Module v1.0** — Autonomy Gateway، Change Set
- **BMC Psychiatry Systematic Review (۲۰۲۵)** — مرز «ابزار پشتیبانی، نه درمان ADHD»

---

*این سند مرجع رسمی امنیت یادآور است. هر تغییر در Stack، شمای داده یا API باید اثر امنیتی خود را در این سند ارزیابی و ثبت کند.*
