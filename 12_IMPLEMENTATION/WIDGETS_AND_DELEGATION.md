# ویجت‌ها و واگذاری (P3.3)

سه راه برای اینکه یک فکر، وقتی اپ باز نیست، در یادآور ثبت شود. هر سه از یک
مسیر استفاده می‌کنند: `POST /api/v1/capture/quick` با **توکن سرویس** و
scope `capture.write`. مالک آیتم همان صاحب توکن است؛ بدنهٔ درخواست هرگز
مالک را تعیین نمی‌کند.

## ۰. ساختن توکن

```bash
curl -sX POST "$BASE/api/v1/integrations/tokens" \
  -H "Authorization: Bearer $JWT" -H 'content-type: application/json' \
  -d '{"source_id":"widget","name":"Quick Capture","scopes":["capture.write"]}'
```

مقدار `token` فقط همین یک‌بار برمی‌گردد. توکن را می‌توان هر لحظه با
`DELETE /api/v1/integrations/tokens/:id` باطل کرد.

## ۱. ویجت قابل جاسازی (وب)

```html
<script src="https://yadavar.example/api/v1/widget/capture.js"
        data-token="ydv_sk_…"
        data-label="ثبت سریع"
        data-placeholder="چه چیزی در ذهن داری؟"></script>
```

اسکریپت بدون فریم‌ورک و بدون مرحلهٔ build است، چون در صفحه‌ای اجرا می‌شود که
مال ما نیست. یک فرم کوچک می‌سازد، `POST /capture/quick` می‌فرستد و نتیجه را
زیر همان فرم نشان می‌دهد. توکن در صفحهٔ میزبان دیده می‌شود، پس فقط برای
صفحه‌های تحت کنترل خودت مناسب است — برای صفحهٔ عمومی، از مسیر سرور خودت
استفاده کن.

## ۲. iOS Shortcut

یک Shortcut با دو اکشن:

1. **Ask for Input** (Text) — همان چیزی که کاربر می‌گوید/می‌نویسد.
2. **Get Contents of URL**
   - URL: `https://yadavar.example/api/v1/capture/quick`
   - Method: `POST`
   - Headers: `Authorization: Bearer ydv_sk_…`، `Content-Type: application/json`
   - Request Body: JSON با کلید `content` = خروجی اکشن اول.

می‌توانی Shortcut را به Siri وصل کنی («هی سیری، ثبت سریع») یا به Back Tap.
پاسخ ۲۰۱ یعنی ثبت شد؛ پاسخ ۴۰۳ یعنی توکن scope لازم را ندارد و پیام
`INSUFFICIENT_SCOPE` می‌گوید کدام scope کم است.

## ۳. قالب ربات تلگرام

```js
// ربات حداقلی: هر پیام متنی را به Quick Capture می‌فرستد.
const BOT = process.env.TELEGRAM_TOKEN;
const YADAVAR = process.env.YADAVAR_URL;        // https://yadavar.example
const TOKEN = process.env.YADAVAR_SERVICE_TOKEN; // ydv_sk_…

const api = (method, body) =>
  fetch(`https://api.telegram.org/bot${BOT}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

let offset = 0;
for (;;) {
  const { result = [] } = await api('getUpdates', { offset, timeout: 30 });
  for (const update of result) {
    offset = update.update_id + 1;
    const text = update.message?.text;
    if (!text) continue;

    const res = await fetch(`${YADAVAR}/api/v1/capture/quick`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ content: text }),
    });

    await api('sendMessage', {
      chat_id: update.message.chat.id,
      text: res.ok ? 'ثبت شد ✅' : `ناموفق (HTTP ${res.status})`,
    });
  }
}
```

نکته‌ها: توکن سرویس را در محیط نگه دار، نه در کد. اگر ربات را برای چند کاربر
می‌خواهی، به‌ازای هر کاربر یک توکن بساز؛ مالکیت آیتم از توکن می‌آید.

## محدودیت‌ها

- نرخ: ۱۲۰/دقیقه و ۵۰۰۰/ساعت برای `capture/quick`.
- `suggested_type` می‌تواند `task` یا `note` باشد؛ پیش‌فرض `auto` است و
  بر اساس متن تصمیم می‌گیرد.
- متن حداکثر ۲۰٬۰۰۰ نویسه.
