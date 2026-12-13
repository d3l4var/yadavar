# آمادگی انتشار — v0.15.0

**تاریخ:** 2026-12-13 · **کامیت:** `7fbd187` · **تگ:** `v0.15.0` · **مهاجرت‌ها:** ۱۶

این سند دروازهٔ انتشار (`12_IMPLEMENTATION/README.md` → Release Gate) را با **اجرای واقعی** بررسی می‌کند، نه با ادعا. هر ردیف، فرمان و خروجی‌اش را دارد تا کسی بتواند دوباره اجرا کند.

---

## ۱. دروازه‌ها

### G1 — هیچ P0 بازی نمانده

| بررسی | نتیجه |
|---|---|
| issueهای باز | **۰** (از ۵ به ۰) |
| آخرین P0 (#10 — نقص هویت در کنترلر ممیزی) | بسته شد با `5ee9610`؛ ۶ تست e2e شامل تست دوکاربره و نگهبان grep روی `req.user.id` |
| `grep -rn 'req\.user\.id' backend/src` | خالی |

### G2 — تغییرِ دارای تداخل بدون تأیید اعمال نمی‌شود

اصل محصول: «تعهد ثابت بدون تأیید تغییر نمی‌کند؛ فقط `FLEXIBLE_ACTIVITY` جابه‌جا می‌شود.»

| بررسی | نتیجه |
|---|---|
| تست‌های مرتبط با change set / تعهد ثابت | ۴۹ ارجاع در specهای backend |
| تست‌های ماژول planning | ۹۹ تست در ۷ فایل (`autonomy`, `disruption`, `hardening`, `methods`, `patterns`, `estimates`, `planning.service`) |
| تست UI برای عضویت بلوک | `frontend/e2e/block-membership.spec.ts` |
| مسیر تأیید در عامل AI | A2: `authorization: {proposal_id}` — ابزار نوشتاری بدون تأیید صریح انسان با `WRITE_REQUIRES_CONFIRMATION` (۴۰۳) رد می‌شود |

### G3 — سفرهای UJ02 / UJ03 / UJ05 سبز

| سفر | تست | وضعیت |
|---|---|---|
| UJ02 — Quick Capture با Ctrl+K | `critical-journeys.spec.ts:37` | ✅ |
| UJ03 — باز کردن و شروع کار از فهرست | `critical-journeys.spec.ts:57` | ✅ |
| UJ05 — یادداشت روزانه قابل دسترسی و ویرایش | `critical-journeys.spec.ts:85` | ✅ |

کل مجموعهٔ Playwright: **۹۱ تست، ۹۱ سبز** (اجرای محلی روی کانتینر و در CI).

### G4 — استقرار idempotent و پشتیبان‌گیری/بازیابی آزموده‌شده

**استقرار idempotent:** دو بار پشت‌سرهم `deploy-container.sh` روی دادهٔ زنده.

```
قبل:  1259,3725,1368,1207,4   (users,tasks,notes,calendar_entries,agent_proposals)
بعد:  1259,3725,1368,1207,4
/health → {"status":"ok","db":"ok","cache":"ok","version":"0.15.0"}
```

**پشتیبان‌گیری/بازیابی:** `scripts/backup-drill.sh` از میزبان.

```
ok   planning_profiles — live=1805 restored=1805
ok   change_sets — live=669 restored=669
ok   note_ai_analysis — live=82 restored=82
ok   ranking_snapshots — live=3296 restored=3296
DRILL OK — yadavar_20261214_011009.sql.gz restores into yadavar_restore_check
```

**ارتقای مهاجرت روی دادهٔ موجود:** `scripts/migration-drill.sh` (در CI اجرا می‌شود).

```
==> applying 15 migration(s), holding back 0015_feed_token_index
==> inserting representative data
==> applying 0015_feed_token_index on top of that data
MIGRATION DRILL OK — applied over live data, counts unchanged (1/1/2/1)
```

---

## ۲. فهرست آزمون‌ها

| نوع | تعداد | اجرا |
|---|---|---|
| unit (backend) | ۶۰۹ | `npm test` |
| e2e (PostgreSQL + Redis واقعی) | ۱۲۱ | `npm run test:e2e` |
| Playwright (UI) | ۹۱ | `npx playwright test` |
| smoke | ۱۰۸ بررسی | `scripts/smoke-test.mjs` |
| probes (لبه‌ها) | ۵۴ بررسی | `scripts/probe-edge-cases.mjs` |
| i18n | ۱۰۰۲ کلید × ۳ زبان | `scripts/check-i18n-keys.mjs` |
| OpenAPI | ۱۶۶ مسیر، ۱۴۷ مستند | `scripts/check-openapi-coverage.mjs` |
| مهاجرت | ۱۶ | `scripts/migration-drill.sh` |

همه در CI سبز: typecheck (backend + frontend)، lint، unit، e2e، migration drill، Playwright، i18n، OpenAPI.

---

## ۳. آنچه عمداً انجام نشده (و چرا)

| مورد | وضعیت | دلیل |
|---|---|---|
| **CalDAV نوشتنی** (PUT/DELETE) | فقط‌خواندنی | مسیر PUT نیمه‌کاره همان چیزی است که همگام‌سازی کلاینت را بی‌صدا خراب می‌کند. نوشتن نیاز به ETag، مدیریت تعارض و تست با کلاینت واقعی دارد |
| **مدل زبانی بیرونی** | برنامه‌ریز محلی (rule-based) | A1 عمداً بدون شبکه و بدون کلید است — همان وعدهٔ مرز provider در P2.6. اتصال مدل بیرونی یک فایل است، پشت همان گیت |
| **۲۲ شکاف OpenAPI** | فهرست صریح در `check-openapi-coverage.mjs` | بدهیِ مستند، نه نقص پنهان؛ اسکریپت در CI اجرا می‌شود و هر مسیر تازه باید مستند شود |
| **A3 — زنجیرهٔ پیشنهادها** | طراحی‌شده، پیاده‌نشده | A2 یک تأیید برای یک تغییر دارد؛ اجرای دسته‌ای با یک تأیید نیاز به بازبینی UX دارد |
| **چندکاربری/تیم** | خارج از دامنه | محصول «برنامه‌ریز شخصی» است؛ مدل داده تک‌کاربره است |

---

## ۴. توصیه

**دروازهٔ انتشار برآورده شده است.** هر چهار شرط با اجرای واقعی تأیید شدند، هیچ P0 باز نیست، و هر فاز مستندشده (P1 → P3، و A0 → A2 در حوزهٔ عامل هوشمند) پیاده‌سازی و تست شده است.

**پیشنهاد: `1.0.0`** — با این شرط که سه مورد جدول §۳ در یادداشت انتشار به‌عنوان «خارج از دامنهٔ ۱.۰» ذکر شوند: CalDAV نوشتنی، مدل بیرونی، و A3.

اگر ترجیح می‌دهی ۱.۰ اعلام نشود، `0.16.0` هم درست است؛ تفاوتشان یک ادعای محصولی است، نه یک تفاوت فنی. تصمیمش با توست — تگ زدن یک فرمان است.
