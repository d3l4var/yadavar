/**
 * P3 i18n keys — Discovery, External Integration, AI Audit.
 *
 * These keys are merged into the main locale objects (fa, en, ar) at
 * import time in i18n/index.ts. Keeping them in a separate file avoids
 * re-editing the large locale files and makes the P3 addition reviewable.
 *
 * P3 UI/UX Specification §13 — namespaces:
 *   discovery, suggested, auditLog, suggestedEventTypes
 *
 * The standalone Integrations page, its source manager and its prefs were never
 * built (OAuth/webhooks live inside settings.*), so the integrations,
 * discoverySources, discoveryPrefs and privacySettings blocks were removed —
 * nothing referenced them (see the prune PR for the zero-hit evidence).
 */

export const p3Keys = {
  fa: {
    discovery: {
      empty: 'الان پیشنهاد جدیدی نیست.',
      emptyHint: 'منابع هر ۶ ساعت بررسی می‌شوند.',
      showMore: 'نمایش بیشتر ({{count}} پیشنهاد دیگر)',
      km: '{{value}} کیلومتر',
      loading: 'در حال بارگذاری پیشنهادها…',
    },
    suggested: {
      accept: 'پذیرفتن',
      later: 'بعداً',
      reject: 'رد کردن',
      why: 'چرا این پیشنهاد؟',
      matchScore: 'ضریب تطابق',
      discount: '{{percent}}٪ تخفیف',
      added: 'رویداد به تقویم اضافه شد',
      addedHint: '«{{title}}» — امشب {{time}}',
      reasons: {
        label_subject: 'لیبل مرتبط داری',
        label_context: 'با زمینه‌ات مرتبط است',
        nearby: 'نزدیک توست',
        off_peak_hours: 'با ساعت اوجت هم‌خوان است',
        has_discount: 'تخفیف دارد',
      },
    },
    suggestedEventTypes: {
      CINEMA: 'سینما',
      EXHIBITION: 'نمایشگاه',
      MEETING: 'جلسه',
      CONCERT: 'کنسرت',
      CLASS: 'کلاس',
      SOCIAL: 'اجتماعی',
      OTHER: 'سایر',
    },
  },

  en: {
    discovery: {
      empty: 'No new suggestions right now.',
      emptyHint: 'Sources are checked every 6 hours.',
      showMore: 'Show more ({{count}} more suggestions)',
      km: '{{value}} km',
      loading: 'Loading suggestions…',
    },
    suggested: {
      accept: 'Accept',
      later: 'Later',
      reject: 'Not now',
      why: 'Why this suggestion?',
      matchScore: 'Match score',
      discount: '{{percent}}% off',
      added: 'Event added to calendar',
      addedHint: '"{{title}}" — tonight at {{time}}',
      reasons: {
        label_subject: 'You have a matching label',
        label_context: 'It matches your context',
        nearby: 'It is close to you',
        off_peak_hours: 'It fits your peak hours',
        has_discount: 'It has a discount',
      },
    },
    suggestedEventTypes: {
      CINEMA: 'Cinema',
      EXHIBITION: 'Exhibition',
      MEETING: 'Meeting',
      CONCERT: 'Concert',
      CLASS: 'Class',
      SOCIAL: 'Social',
      OTHER: 'Other',
    },
  },

  ar: {
    discovery: {
      empty: 'لا توجد اقتراحات جديدة حالياً.',
      emptyHint: 'يتم فحص المصادر كل 6 ساعات.',
      showMore: 'عرض المزيد ({{count}} اقتراح آخر)',
      km: '{{value}} كم',
      loading: 'جارٍ تحميل الاقتراحات…',
    },
    suggested: {
      accept: 'قبول',
      later: 'لاحقاً',
      reject: 'ليس الآن',
      why: 'لماذا هذا الاقتراح؟',
      matchScore: 'درجة التطابق',
      discount: '{{percent}}٪ تخفيض',
      added: 'تمت إضافة الحدث إلى التقويم',
      addedHint: '«{{title}}» — الليلة في {{time}}',
      reasons: {
        label_subject: 'لديك تسمية مطابقة',
        label_context: 'يتطابق مع سياقك',
        nearby: 'قريب منك',
        off_peak_hours: 'يتناسب مع ساعات ذروتك',
        has_discount: 'به تخفيض',
      },
    },
    suggestedEventTypes: {
      CINEMA: 'سينما',
      EXHIBITION: 'معرض',
      MEETING: 'اجتماع',
      CONCERT: 'حفلة موسيقية',
      CLASS: 'صف',
      SOCIAL: 'اجتماعي',
      OTHER: 'أخرى',
    },
  },
};
