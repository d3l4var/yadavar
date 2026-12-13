/**
 * A1 i18n keys — the read-only assistant.
 *
 * Kept beside `p3-keys.ts` for the same reason: adding a namespace to three large
 * locale files in one diff is unreviewable, and the merge point in
 * `i18n/index.ts` is where a missing language gets caught.
 */

export const agentKeys = {
  fa: {
    agent: {
      open: 'دستیار',
      title: 'دستیار یادآور',
      subtitle: 'فقط می‌خواند — هیچ چیزی را تغییر نمی‌دهد.',
      placeholder: 'مثلاً: برنامهٔ امروز من چیست؟',
      ask: 'بپرس',
      asking: 'در حال خواندن…',
      readWhat: 'چه چیزی خوانده شد',
      citations: 'برگرفته از',
      empty: 'هنوز چیزی نپرسیده‌ای.',
      hint: 'سه نمونه: «برنامهٔ امروز»، «چه کاری اول؟»، «یادداشت‌ها را بگرد».',
      error: 'پاسخ نگرفت. دوباره تلاش کن.',
      readOnly: 'این نسخه فقط خواندن می‌داند؛ برای تغییر، از صفحهٔ مربوطه استفاده کن.',
      failedCall: 'خوانده نشد',
      close: 'بستن',
    },
  },
  en: {
    agent: {
      open: 'Assistant',
      title: 'Yadavar assistant',
      subtitle: 'Read-only — it changes nothing.',
      placeholder: 'e.g. What does my day look like?',
      ask: 'Ask',
      asking: 'Reading…',
      readWhat: 'What it read',
      citations: 'Based on',
      empty: 'Nothing asked yet.',
      hint: 'Three examples: “what is today”, “what first”, “search notes”.',
      error: 'No answer. Try again.',
      readOnly: 'This version only reads; make changes on the relevant page.',
      failedCall: 'not read',
      close: 'Close',
    },
  },
  ar: {
    agent: {
      open: 'المساعد',
      title: 'مساعد يادآور',
      subtitle: 'للقراءة فقط — لا يغيّر شيئًا.',
      placeholder: 'مثال: ما برنامج اليوم؟',
      ask: 'اسأل',
      asking: 'جارٍ القراءة…',
      readWhat: 'ما تمت قراءته',
      citations: 'مستند إلى',
      empty: 'لم تسأل شيئًا بعد.',
      hint: 'ثلاثة أمثلة: «برنامج اليوم»، «ما الأول؟»، «ابحث في الملاحظات».',
      error: 'لم يصل جواب. أعد المحاولة.',
      readOnly: 'هذه النسخة تقرأ فقط؛ أجرِ التغييرات من الصفحة المعنية.',
      failedCall: 'لم تُقرأ',
      close: 'إغلاق',
    },
  },
};
