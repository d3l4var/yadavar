# P0 Security Fix — OAuth Scopes + Race Conditions

**تاریخ:** ۲۲ آذر ۱۴۰۵ / 13 December 2026
**شاخه:** `fix/p0-oauth-security`
**مبنای اصلاحات:** ممیزی فنی ۱۳ دسامبر ۲۰۲۶

---

## خلاصه

این PR بسته امنیتی P0 را پیاده‌سازی می‌کند: اصلاح کامل Scopeهای OAuth، سیاست
Deny پیش‌فرض، و رفع Race Condition در مصرف Authorization Code و چرخش Refresh
Token. هیچ قابلیت جدیدی اضافه نشده است؛ تمام تغییرات برای بستن شکاف‌های
امنیتی شناسایی‌شده در ممیزی هستند.

`main` تا بازبینی و تأیید این PR دست‌نخورده باقی می‌ماند.

---

## یافته‌های ممیزی که این PR رفع می‌کند

### P0-۱ — نقص کنترل دسترسی OAuth

**مشکل:** فقط یک مسیر در هر کنترلر `@Scopes` داشت. `PlanningController` کاملاً
بدون Scope بود. یک اپ OAuth با `tasks.read` می‌توانست `POST /tasks`،
`DELETE /tasks/:id`، `POST /planning/change-sets/:id/approve` و تمام مسیرهای
Planning را صدا بزند.

**اصلاح:**
- سیاست **Deny پیش‌فرض** در `jwt-auth.guard.ts`: اگر توکن OAuth است و مسیر
  `@Scopes` ندارد، رد می‌شود.
- `@Scopes` روی **تمام مسیرهای** TasksController (۱۸ مسیر)، NotesController
  (۱۸ مسیر)، CalendarController (۱۶ مسیر) و PlanningController (۱۴ مسیر).
- تفکیک Read و Write: `tasks.read`/`tasks.write`، `notes.read`/`notes.write`،
  `calendar.read`/`calendar.write`، `planning.read`/`planning.write`.
- افزودن `notes.write` و `planning.write` به `OAUTH_SCOPES`.

### P0-۲ — Race Condition در مصرف Authorization Code

**مشکل:** الگوی check-then-act: خواندن کد → بررسی `consumed_at` → آپدیت
`consumed_at` → صدور توکن. دو درخواست هم‌زمان می‌توانستند هر دو از بررسی
عبور کنند.

**اصلاح:** `updateMany` با `WHERE consumed_at IS NULL` و بررسی `count`. اگر
`count === 0`، یعنی رقابت باخته شده و کد قبلاً مصرف شده.

### P0-۳ — Race Condition در چرخش Refresh Token

**مشکل:** همان الگوی check-then-act برای `revoked_at`.

**اصلاح:** `updateMany` با `WHERE revoked_at IS NULL` و بررسی `count`.

---

## فایل‌های تغییرکرده

| فایل | تغییر |
|---|---|
| `backend/src/common/auth/jwt-auth.guard.ts` | سیاست Deny پیش‌فرض + payload با `INSUFFICIENT_SCOPE` |
| `backend/src/common/auth/scopes.decorator.ts` | به‌روزرسانی کامنت برای سیاست جدید |
| `backend/src/integrations/oauth/oauth.service.ts` | Atomic code/refresh + افزودن `notes.write`/`planning.write` |
| `backend/src/tasks/tasks.controller.ts` | `@Scopes` روی تمام ۱۸ مسیر |
| `backend/src/notes/notes.controller.ts` | `@Scopes` روی تمام ۱۸ مسیر |
| `backend/src/calendar/calendar.controller.ts` | `@Scopes` روی تمام ۱۶ مسیر |
| `backend/src/planning/planning.controller.ts` | `@Scopes` روی تمام ۱۴ مسیر |

## فایل‌های تست

| فایل | تغییر |
|---|---|
| `backend/src/integrations/oauth/oauth.service.spec.ts` | fake Prisma از `updateMany` پشتیبانی می‌کند + ۳ تست هم‌زمانی |
| `backend/src/common/auth/jwt-auth.guard.spec.ts` | **فایل جدید** — ۱۰ تست برای default-deny و scope enforcement |

---

## تست‌های اضافه‌شده

### هم‌زمانی (oauth.service.spec.ts)

1. **`refuses a second concurrent exchange of the same authorization code`** —
   دو درخواست هم‌زمان با یک کد → دقیقاً یکی موفق، دیگری رد می‌شود.
2. **`refuses a second concurrent refresh of the same refresh token`** —
   دو درخواست هم‌زمان با یک refresh token → دقیقاً یکی موفق.
3. **`issues only one valid access token from a concurrent code exchange`** —
   توکن برنده معتبر است، بازنده توکنی صادر نکرده.

### Scope Enforcement (jwt-auth.guard.spec.ts)

1. **`refuses an OAuth token when the route has no @Scopes`** — default-deny
2. **`refuses an OAuth token when @Scopes is an empty array`** — default-deny
3. **`refuses a revoked OAuth token even on a route with the right scope`**
4. **`refuses an expired OAuth token even on a route with the right scope`**
5. **`admits an OAuth token that holds the required scope`**
6. **`admits an OAuth token that holds more scopes than required`**
7. **`refuses an OAuth token missing the required write scope`** —
   `tasks.read` نباید به `tasks.write` برسد
8. **`refuses a planning.read-only token on planning.write routes`** —
   مهم‌ترین مسیر: approve change set
9. **`admits a JWT session token regardless of @Scopes`** —
   کاربر خودش همه Scopeها را دارد
10. **`admits a JWT session token on a route with no @Scopes`**
11. **`admits any request on a @Public route`**

---

## تصمیمات طراحی

### چرا Deny پیش‌فرض؟

یک توکن OAuth یک اعتبارنامه delegate است: کاربر مجموعه‌ای مشخص از مسیرها را
تأیید کرده، نه «هرچه API exposes می‌کند». یک مسیر بدون `@Scopes` مسیری است که
کاربر هرگز روی صفحه consent آن را ندیده است. تنها پیش‌فرض امن برای یک
اعتبارنامه delegate، deny است.

### چرا Read و Write جدا؟

`tasks.read` نباید به اپ اجازه دهد وظیفه‌ای را حذف کند. `planning.read` نباید
به اپ اجازه دهد یک change set را تأیید کند. تفکیک Read و Write به کاربر اجازه
می‌دهد دقیقاً بداند چه چیزی را تأیید می‌کند.

### چرا `updateMany` نه تراکنش؟

`updateMany` با `WHERE consumed_at IS NULL` یک عملیات اتمیک در سطح ردیف
PostgreSQL است. نیازی به تراکنش صریح نیست، چون خود UPDATE هم check و هم act
را در یک گام انجام می‌دهد. تراکنش فقط زمانی لازم است که چند جدول درگیر
باشند، که در اینجا نیستند.

### کنترلرهای دیگر (Events، Labels، Relations، Places، Notifications، Users)

این کنترلرها با سیاست Deny پیش‌فرض برای OAuth tokens **کاملاً غیرقابل دسترس**
هستند (چون `@Scopes` ندارند). این امن‌ترین حالت است. اگر در آینده نیاز به
دسترسی OAuth به این منابع باشد، Scope مناسب اضافه می‌شود. این یک تصمیم
آگاهانه است، نه یک کاستی.

---

## معیار پذیرش

| Gate | شرط عبور | وضعیت |
|---|---|---|
| Security | هیچ مسیر OAuth بدون Scope صریح قابل دسترسی نباشد | ✓ |
| Concurrency | استفاده هم‌زمان از Code و Refresh فقط یک نتیجه معتبر تولید کند | ✓ |
| CI | تمام Jobها روی Commit نهایی سبز باشند | نیازمند اجرای CI |

---

## محدودیت

- این PR بازبینی کد است، نه آزمون نفوذ مستقل.
- تست‌های هم‌زمانی با fake Prisma انجام می‌شوند؛ تأیید نهایی روی PostgreSQL
  واقعی در CI انجام می‌شود.
- کنترلرهای غیر اصلی (Events، Labels، ...) در این PR Scope دریافت نمی‌کنند؛
  این یک تصمیم آگاهانه برای محدوده P0 است.

---

## مرحله بعد

پس از بازبینی و Merge این PR:
1. بسته P1 (Audit Outbox، Webhook، CalDAV)
2. بازبینی مستقل امنیتی G1
3. آزمون Google Calendar و Apple Calendar واقعی
