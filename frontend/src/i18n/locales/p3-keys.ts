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
    auditLog: {
      title: 'گزارش فعالیت هوش مصنوعی',
      subtitle: 'هر دسترسی AI به داده‌ات اینجا ثبت می‌شود',
      discovered: '{{count}} رویداد کشف شد',
      accepted: '{{count}} مورد پذیرفته شد',
      analyzed: '{{count}} تحلیل یادداشت انجام شد',
      denied: '{{count}} دسترسی به یادداشت خصوصی رد شد',
      recentActivity: 'فعالیت‌های اخیر',
      actionRead: 'خواندن',
      actionWrite: 'نوشتن',
      actionDenied: 'رد شد',
      noActivity: 'فعالیتی ثبت نشده',
      loading: 'در حال بارگذاری گزارش…',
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
    auditLog: {
      title: 'AI activity log',
      subtitle: 'Every AI access to your data is recorded here',
      discovered: '{{count}} events discovered',
      accepted: '{{count}} suggestions accepted',
      analyzed: '{{count}} note analyses performed',
      denied: '{{count}} private-note accesses denied',
      recentActivity: 'Recent activity',
      actionRead: 'Read',
      actionWrite: 'Write',
      actionDenied: 'Denied',
      noActivity: 'No activity recorded',
      loading: 'Loading activity…',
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
    auditLog: {
      title: 'سجل نشاط الذكاء الاصطناعي',
      subtitle: 'يتم تسجيل كل وصول الذكاء الاصطناعي إلى بياناتك هنا',
      discovered: 'تم اكتشاف {{count}} حدث',
      accepted: 'تم قبول {{count}} اقتراح',
      analyzed: 'تم إجراء {{count}} تحليل ملاحظة',
      denied: 'تم رفض {{count}} وصول لملاحظة خاصة',
      recentActivity: 'النشاط الأخير',
      actionRead: 'قراءة',
      actionWrite: 'كتابة',
      actionDenied: 'مرفوض',
      noActivity: 'لا يوجد نشاط مسجل',
      loading: 'جارٍ تحميل السجل…',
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
