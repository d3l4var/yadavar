# اتصال دستیار عمومی به یادآور (Assistant Integration)

این راهنما برای کسی نوشته شده که می‌خواهد از **بیرون** اپ (یک دستیار عمومی، بات تلگرام،
Shortcut آیفون، بوکمارکلت یا هر اسکریپتی) فکر/کار در یادآور ثبت کند یا رویدادهای یادآور
را دریافت کند. معماری کامل در
[`07_AI_PLANNING_ENGINE/External_Integration_Architecture_v1.0.md`](../07_AI_PLANNING_ENGINE/External_Integration_Architecture_v1.0.md) است؛
این سند مسیر عملی و قابل‌اجراست.

## ۱. ساخت Service Token

توکن سرویس یک اعتبارنامهٔ محدود (scope‌دار) است که به‌جای نشست کاربر کار می‌کند. فقط یک‌بار
نمایش داده می‌شود؛ در پایگاه داده تنها هش SHA-256 آن ذخیره می‌شود.

```bash
# ورود کاربر (JWT)
TOKEN=$(curl -s -X POST "$BASE/api/v1/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"…"}' | jq -r .data.access_token)

# ساخت توکن سرویس با scope ثبت سریع
curl -s -X POST "$BASE/api/v1/integrations/tokens" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"source_id":"my-assistant","name":"دستیار من","scopes":["capture.write"]}'
# → { "data": { "token_id": "…", "token": "ydv_sk_…", "token_prefix": "ydv_sk_abc", "scopes": ["capture.write"], "expires_at": null } }
```

گزینه‌های اختیاری: `allowed_ips` (فهرست IP مجاز)، `expires_at` (ISO-8601).
فهرست توکن‌ها: `GET /api/v1/integrations/tokens` — ابطال: `DELETE /api/v1/integrations/tokens/:id`.

## ۲. ثبت فکر با `POST /capture/quick`

```bash
curl -s -X POST "$BASE/api/v1/capture/quick" \
  -H "authorization: Bearer $YADAVAR_TOKEN" -H 'content-type: application/json' \
  -d '{"content":"زنگ زدن به دکتر"}'
# → { "data": { "entity_type": "TASK", "entity_id": "…", "entity": { … } } }
```

قاعدهٔ `suggested_type` (پیش‌فرض `auto`):

| ورودی | نتیجه |
|---|---|
| تک‌خطی و ≤ ۱۴۰ کاراکتر | **کار** (`TASK`) — خط اول عنوان می‌شود |
| چندخطی یا بلندتر | **یادداشت روزانه** (`NOTE`) |
| `"suggested_type": "task"` / `"note"` | اجبار به همان نوع |

مالک آیتم همیشه صاحب توکن است؛ بدنهٔ درخواست نمی‌تواند مالک را تعیین کند.
سقف‌ها: ۲۰٬۰۰۰ کاراکتر برای `content`؛ نرخ ۱۲۰ درخواست در دقیقه و ۵٬۰۰۰ در ساعت برای هر توکن.
خطاها با پاکت استاندارد برمی‌گردند: `401` (توکن نامعتبر/باطل)، `403` با کد
`INSUFFICIENT_SCOPE` (توکن بدون `capture.write`)، `429` با `Retry-After`.

## ۳. ویجت قابل‌جاسازی

```html
<script src="https://yadavar.example.com/api/v1/widget/capture.js"
        data-token="ydv_sk_…"
        data-label="ثبت سریع در یادآور"
        data-placeholder="چه چیزی در ذهن داری؟"></script>
```

اسکریپت بدون وابستگی و بدون مرحلهٔ build است؛ یک فرم کوچک کنار تگ تزریق می‌کند و به
`/capture/quick` همان میزبان درخواست می‌زند. توجه: توکن در HTML صفحه دیده می‌شود — برای
صفحات شخصی/داخلی مناسب است؛ برای صفحهٔ عمومی از یک واسط سرور-side استفاده کنید.

## ۴. دریافت رویدادها با وب‌هوک

```bash
curl -s -X POST "$BASE/api/v1/integrations/webhooks" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"url":"https://assistant.example.com/hooks/yadavar","events":["task.created","note.created"],"secret":"یک-کلید-حداقل-۱۶-کاراکتری"}'
```

رویدادها (`GET /api/v1/integrations/webhooks/events`): `task.created`, `task.completed`,
`task.started`, `note.created`, `note.converted_to_task`, `event.confirmed`,
`event.suggested`, `change_set.proposed`, `change_set.applied`, `disruption.detected`,
`daily_review.ready`.

بدنهٔ ارسالی JSON است:

```json
{ "event": "task.created", "delivery_id": "…", "timestamp": "2026-12-29T…Z", "data": { … } }
```

هدرها: `X-Yadavar-Event`، `X-Yadavar-Delivery`،
`X-Yadavar-Signature: sha256=<HMAC-SHA256(secret, بدنهٔ خام)>`.

تأیید امضا در گیرنده (Node):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(rawBody, signatureHeader, secret) {
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader ?? '');
  return a.length === b.length && timingSafeEqual(a, b);
}
```

نکات: تحویل با تلاش مجدد ۳۰s → ۱۲۰s → ۶۰۰s → ۳۶۰۰s (حداکثر ۵ تلاش) انجام می‌شود و پس از
آخرین شکست اشتراک غیرفعال و رویداد `webhook.delivery_failed` صادر می‌شود. مقصدهای داخلی
(loopback، RFC-1918، link-local) با SSRF guard رد می‌شوند — برای تست از یک دامنهٔ عمومی
استفاده کنید. `POST /api/v1/integrations/webhooks/:id/test` یک تحویل آزمایشی می‌فرستد.

## ۵. کانکتور نمونه

[`scripts/sample-assistant-connector.mjs`](../scripts/sample-assistant-connector.mjs) یک
اسکریپت بدون وابستگی است:

```bash
# با توکن موجود
YADAVAR_URL=http://127.0.0.1:3000 YADAVAR_TOKEN=ydv_sk_… \
  node scripts/sample-assistant-connector.mjs "فکر امروز"

# یا ساخت توکن در همان اجرا
node scripts/sample-assistant-connector.mjs --mint --email you@example.com --password '…' "فکر امروز"
# گزینه‌ها: --type task|note
```

## ۶. راستی‌آزمایی خودکار

`scripts/probe-assistant-connector.mjs` مسیر بالا را سرتاسر روی API زنده می‌سنجد (ساخت توکن،
ثبت تک‌خطی/چندخطی و تأیید موجودیت با JWT مالک، رد توکن بدون scope، رد توکن باطل‌شده، ویجت،
و رد مقصد داخلی توسط SSRF guard). در CI جاب agent اجرا می‌شود:

```bash
BASE=http://127.0.0.1:3000 node scripts/probe-assistant-connector.mjs
```
