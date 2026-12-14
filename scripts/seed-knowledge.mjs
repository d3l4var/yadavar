// scripts/seed-knowledge.mjs
//
// Idempotent seed for the knowledge_entries table.
// Run: node scripts/seed-knowledge.mjs --base http://127.0.0.1:3000
//
// Each entry is derived from the five scientific sources the project already
// references in 01_RESEARCH/README.md, or from the product's own UX principles.
// Running twice is safe: entries are matched by (title, language) and updated,
// not duplicated.

const ENTRIES = [
  // ─── adhd_research (8 entries) ───

  {
    category: 'adhd_research',
    title: 'Time Blindness در بزرگسالان ADHD',
    summary: 'ADHD با تفاوت معنادار در ادراک زمان مرتبط است - تخمین، بازتولید و مدیریت',
    content: 'فراتحلیل 2024 (824 effect sizes) نشان می‌دهد بزرگسالان ADHD در تخمین مدت زمان‌ها به‌طور معناداری ضعیف‌تر عمل می‌کنند. این time blindness بر سه مؤلفه تأثیر می‌گذارد: (1) تخمین مدت گذشته، (2) بازتولید فواصل زمانی، (3) پیش‌بینی زمان لازم برای کارها. راهکارهای مؤثر: تایمرهای بصری، time blocking، و تقسیم کار به بلوک‌های کوچک‌تر از 25 دقیقه (Pomodoro). مهم: این یک تفاوت شناختی است، نه تنبلی یا بی‌حوصلگی.',
    tags: ['time_blindness', 'time_estimation', 'pomodoro', 'executive_function', 'time_management'],
    source_type: 'scientific_paper',
    source_ref: 'Meta-analysis 2024, 824 effect sizes',
    confidence: 0.80,
  },
  {
    category: 'adhd_research',
    title: 'دشواری شروع کار در ADHD',
    summary: 'بزرگسالان ADHD در تبدیل قصد به اقدام دشواری دارند - نه بی‌انگیزگی، مشکلی اجرایی است',
    content: 'تحقیقات نشان می‌دهد دشواری شروع کار در ADHD ناشی از نقص در کارکردهای اجرایی (executive functions) است، نه بی‌انگیزگی یا تنبلی. مطالعه حافظه آینده‌نگر 2026 نشان داد عملکرد بزرگسالان ADHD در اجرای قصدهای روزمره ضعیف‌تر است. راهکارهای مؤثر: (1) قانون 2 دقیقه - اگر کمتر از 2 دقیقه طول می‌کشد، الان انجام بده؛ (2) micro-stepping - فقط اولین قدم فیزیکی را تعریف کن (مثلاً فایل رو باز کن)؛ (3) implementation intentions - قصد را به زمان و مکان مشخص bind کن (وقتی ساعت 3 شد، در میز کارم...)؛ (4) کاهش threshold شروع - هدف 5 دقیقه است نه تکمیل.',
    tags: ['task_initiation', 'executive_function', '2_minute_rule', 'micro_step', 'implementation_intentions'],
    source_type: 'scientific_paper',
    source_ref: 'Prospective memory study 2026; Executive function research',
    confidence: 0.75,
  },
  {
    category: 'adhd_research',
    title: 'کیفیت پایین شواهد مداخلات دیجیتال ADHD',
    summary: 'مرور نظام‌مند 2025 نشان داد کیفیت شواهد مداخلات دیجیتال ADHD پایین است - ادعای درمان بی‌اساس است',
    content: 'مرور نظام‌مند BMC Psychiatry آوریل 2025 (26 مرور سیستماتیک، 34،442 شرکت‌کننده) نشان داد کیفیت شواهد مداخلات دیجیتال برای ADHD پایین است. این یعنی: هیچ ابزار دیجیتال (از جمله یادآور) نمی‌تواند ادعای درمان یا بهبود بالینی ADHD داشته باشد. متغیر موفقیت ابزار، شاخص‌های رفتاری است (Capture Rate، Task Initiation Time، Plan Recovery Rate)، نه اثربخشی بالینی. این مرز اخلاقی غیرقابل مذاکره است.',
    tags: ['evidence_quality', 'ethical_boundary', 'non_medical', 'behavioral_metrics'],
    source_type: 'scientific_paper',
    source_ref: 'BMC Psychiatry systematic review April 2025, 34,442 participants',
    confidence: 0.90,
  },
  {
    category: 'adhd_research',
    title: 'سازمان‌دهی زمان و کارکردهای اجرایی',
    summary: 'سازمان‌دهی زمان ضعیف در ADHD با نقص کارکردهای اجرایی مرتبط است، نه با هوش یا انگیزه',
    content: 'مطالعه نوامبر 2025 (69 ADHD + 52 کنترل) نشان داد سازمان‌دهی زمان در بزرگسالان ADHD به‌طور معناداری ضعیف‌تر است و این ضعف با کارکردهای اجرایی (working memory، cognitive flexibility، inhibition) مرتبط است، نه با هوش یا انگیزه. راهکار: ابزار باید سازمان‌دهی را از ذهن به بیرون منتقل کند - ساختار بصری، یادآوری‌های زمانی، و breakdown خودکار کارها. کاربر نباید مجبور باشه همه‌چیز رو در ذهن نگه داره.',
    tags: ['time_organization', 'executive_function', 'external_memory', 'working_memory'],
    source_type: 'scientific_paper',
    source_ref: 'Time organization study November 2025, 69 ADHD + 52 control',
    confidence: 0.75,
  },
  {
    category: 'adhd_research',
    title: 'ادراک زمان در بزرگسالان ADHD - تخمین، بازتولید، مدیریت',
    summary: 'مرور پژوهشی 2023 - سه بعد ادراک زمان در ADHD همگی تحت تأثیر قرار می‌گیرند',
    content: 'مرور پژوهشی 2023 سه بعد ادراک زمان را در ADHD بررسی کرد: (1) تخمین زمان گذشته - بزرگسالان ADHD تمایل دارند زمان را کمتر از واقع تخمین کنند؛ (2) بازتولید فواصل - در تولید فواصل زمانی دقت کمتری دارند؛ (3) مدیریت زمان پیش‌رو - در پیش‌بینی زمان لازم برای کارهای آینده دچار خطای سیستماتیک هستند. راهکار عملی: همیشه تخمین کاربر را با ضریب 1.5 ضرب کنید (یک کار 30 دقیقه‌ای را 45 دقیقه در نظر بگیرید). ابزار باید تخمین‌های گذشته را ذخیره کند و تخمین‌های آینده را با داده واقعی اصلاح کند.',
    tags: ['time_blindness', 'time_estimation', 'time_reproduction', 'time_management'],
    source_type: 'scientific_paper',
    source_ref: 'Adult ADHD time perception review 2023',
    confidence: 0.70,
  },
  {
    category: 'adhd_research',
    title: 'حافظه آینده‌نگر و اجرای قصدها',
    summary: 'بزرگسالان ADHD در اجرای قصدهای روزمره ضعیف‌تر عمل می‌کنند - تصور ذهنی کمک می‌کند',
    content: 'مطالعه حافظه آینده‌نگر 2026 نشان داد بزرگسالان ADHD در اجرای قصدهای روزمره (prospective memory) ضعیف‌تر عمل می‌کنند. یک یافته کلیدی: تصور ذهنی (mental simulation) انجام کار قبل از موعد، اجرای آن را بهبود می‌بخشد. راهکار: وقتی کاربری یک کار با سررسید فردا ثبت می‌کند، ابزار می‌تواند پیشنهاد دهد: تصور کن فردا ساعت 10 صبح این کار رو شروع می‌کنی - کجا هستی؟ چه اولین قدم است؟ این simulation اجرای واقعی را آسان‌تر می‌کند.',
    tags: ['prospective_memory', 'task_initiation', 'mental_simulation', 'implementation_intentions'],
    source_type: 'scientific_paper',
    source_ref: 'Prospective memory study 2026',
    confidence: 0.70,
  },
  {
    category: 'adhd_research',
    title: 'بار شناختی و ساده‌سازی رابط کاربری',
    summary: 'بار شناختی در ADHD بالاتر است - رابط باید حداقل اطلاعات همزمان نمایش دهد',
    content: 'بزرگسالان ADHD بار شناختی بالاتری را در پردازش اطلاعات تجربه می‌کنند. این یعنی رابط کاربری باید: (1) حداقل اطلاعات همزمان نمایش دهد - Progressive Disclosure؛ (2) تصمیم‌گیری را کاهش دهد - یک اقدام اصلی، نه فهرست گزینه‌ها؛ (3) context را حفظ کند - کاربر نباید مجبور باشه یادش بمونه کجا بود؛ (4) خطاها بدون سرزنش باشند - undo آسان، پیام خطا بدون تنبیه. هر صفحه باید یک سؤال اصلی پاسخ دهد: قدم بعدی چیست؟',
    tags: ['cognitive_load', 'progressive_disclosure', 'ui_simplification', 'non_punitive'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0 — Low Cognitive Load; ADHD cognitive research',
    confidence: 0.75,
  },
  {
    category: 'adhd_research',
    title: 'تقویت رفتار و پاداش کوچک',
    summary: 'ADHD نیاز به پاداش فوری و مکرر دارد - تأخیر در پاداش انگیزه را از بین می‌برد',
    content: 'تحقیقات تقویت رفتار نشان می‌دهد بزرگسالان ADHD به پاداش فوری و مکرر واکنش بهتری نشان می‌دهند. پاداش تأخیری (مثلاً تکمیل پروژه در پایان ماه) انگیزه کمتری ایجاد می‌کند. راهکار: هر تکمیل کار کوچک باید acknowledgment فوری داشته باشد - نه جشن بزرگ، اما یک نشانه بصری ساده (تیک سبز، پیام کوتاه). مهم: پاداش نباید تنبیهی باشد - اگر کار انجام نشد، پیام نباید شکست باشد بلکه هنوز باز است. تناوب پاداش متغیر (گاهی پیام، گاهی سکوت) مؤثرتر از پاداش ثابت است.',
    tags: ['behavioral_reinforcement', 'immediate_reward', 'positive_feedback', 'non_punitive'],
    source_type: 'scientific_paper',
    source_ref: 'Behavioral reinforcement research; ADHD reward processing',
    confidence: 0.65,
  },

  // ─── counsel_pattern (5 entries) ───

  {
    category: 'counsel_pattern',
    title: 'بازچینش شناختی بدون سرزنش',
    summary: 'الگوی پاسخ حمایتی: نام‌گذاری واقعیت → یادآوری موفقیت → قدم کوچک',
    content: 'وقتی کاربر احساس شکست می‌کند، پاسخ باید سه بخش داشته باشد: (1) نام‌گذاری واقعیت بدون سرزنش - عقب موندی، این واقعیه نه باید زودتر شروع می‌کردی؛ (2) یادآوری موفقیت‌های واقعی از داده - کارهایی که امروز یا این هفته تموم شدند؛ (3) یک قدم کوچک و مشخص - نه برنامه‌ات رو مرتب کن بلکه فایل گزارش رو باز کن، فقط 5 دقیقه. نکته کلیدی: عدم انجام کار، شکست نیست - اطلاعات است. سیستم باید با شرایط تازه سازگار بشه، نه کاربر رو سرزنش کنه.',
    tags: ['emotional_support', 'non_punitive', 'reframing', 'self_compassion', 'plan_recovery'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0 — Non-Punitive UX; User Flows P2',
    confidence: 0.70,
  },
  {
    category: 'counsel_pattern',
    title: 'پاسخ به خستگی و فرسودگی',
    summary: 'وقتی کاربر خسته است: نام‌گذاری، اعتبارسنجی، پیشنهاد استراحت نه فشار',
    content: 'وقتی کاربر می‌گوید خسته است، پاسخ صحیح: (1) نام‌گذاری - امروز سه بلوک داشتی و دو کار تموم کردی، طبیعیه که خسته باشی؛ (2) اعتبارسنجی - استراحت لازم است، نه تنبلی؛ (3) پیشنهاد - 15 دقیقه استراحت، یا فردا ادامه می‌دهیم. نباید: تو می‌تونی، فقط شروع کن، یکی دیگه بزن. فشار وقتی کاربر خسته است، نتیجه معکوس می‌دهد - فردا برنمی‌گرده. اگر کاربر چند بار خستگی را ابراز کرد، سیستم باید الگوی بیش‌برآورد را تشخیص دهد و حجم برنامه را کاهش دهد.',
    tags: ['emotional_support', 'fatigue', 'rest', 'energy_management', 'non_punitive'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0 — Non-Punitive UX; Energy matching research',
    confidence: 0.70,
  },
  {
    category: 'counsel_pattern',
    title: 'بازیابی برنامه پس از اختلال',
    summary: 'وقتی برنامه به هم می‌خورد: حفظ تعهدات ثابت، بازچینی انعطاف‌پذیر، بدون سرزنش',
    content: 'اختلال برنامه اجتناب‌ناپذیر است - جلسه طولانی، مریضی، خستگی. الگوی بازیابی: (1) تعهدات ثابت (Fixed Commitments) جابه‌جا نمی‌شوند - جلسه مشتری، قرار پزشک؛ (2) کارهای انعطاف‌پذیر (Flexible Activities) بازچینی می‌شوند در زمان‌های آزاد باقیمانده؛ (3) زمان محافظت‌شده (Protected Time) اگر نقض شود، در روز دیگری جبران می‌شود؛ (4) کارهای عقب‌افتاده به ترتیب اولویت، نه به ترتیب موعد. نکته کلیدی برای ADHD: عقب افتادن = اطلاعات، نه شکست. اگر سه روز پشت سر هم برنامه به هم خورد، مشکل برنامه است نه کاربر - باید سبک برنامه‌ریزی عوض بشه.',
    tags: ['plan_recovery', 'non_punitive', 'flexibility', 'self_compassion', 'forgiveness'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0 — Flexible Planning; User Flows UJ07 Replanning',
    confidence: 0.75,
  },
  {
    category: 'counsel_pattern',
    title: 'کاهش اضطراب و overwhelm',
    summary: 'وقتی کاربر احساس غرق‌شدن می‌کند: کاهش به یک کار، نه فهرست کامل',
    content: 'وقتی کاربر احساس overwhelm می‌کند (گیر کردم، نمی‌تونم، زیاده)، پاسخ: (1) نام‌گذاری - می‌بینم که زیاده؛ (2) کاهش - فقط یک کار الان، بقیه فردا؛ (3) قدم فیزیکی - اولین قدم چیست؟ باز کردن فایل؟ نوشتن یک خط؟ الگوی غلط: نمایش فهرست کامل کارهای باز، چون این overwhelm را تشدید می‌کند. اگر کاربر چند بار در هفته overwhelm را ابراز کرد، سیستم باید پیشنهاد دهد حجم Inbox را کاهش دهیم - شاید کارهای قدیمی را آرشیو کنیم.',
    tags: ['emotional_support', 'anxiety', 'overwhelm', 'grounding', 'non_punitive'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0 — Low Cognitive Load; ADHD overwhelm research',
    confidence: 0.65,
  },
  {
    category: 'counsel_pattern',
    title: 'مرز مشاور و تراپیست',
    summary: 'یادآور برنامه‌ریز است نه درمانگر - مرز اخلاقی غیرقابل مذاکره',
    content: 'یادآور یک ابزار پشتیبانی عملکرد روزمره است، نه جایگزین مراقبت تخصصی. مرزها: (1) هیچ‌گاه تشخیص نمی‌گذارد - نه ADHD، نه افسردگی، نه اضطراب؛ (2) هیچ‌گاه دارو توصیه نمی‌کند یا تغییر درمان پیشنهاد نمی‌دهد؛ (3) هیچ‌گاه ادعای درمان یا بهبود ندارد؛ (4) اگر کاربر نشانه‌های بحرانی بدهد (نمی‌خوام زنده بمونم، خیلی بدم)، پاسخ فوری حمایتی + ارجاع به متخصص ضروری است. در متن: صحبت با یک مشاور واقعی کمک بیشتری می‌کند. این مرز در مرور نظام‌مند BMC Psychiatry 2025 تثبیت شده است.',
    tags: ['ethical_boundary', 'non_medical', 'crisis_referral', 'counsel_pattern'],
    source_type: 'product_research',
    source_ref: 'Product Vision v1.0 — مرز اخلاقی; BMC Psychiatry 2025',
    confidence: 0.95,
  },

  // ─── planning_method (4 entries) ───

  {
    category: 'planning_method',
    title: 'هماهنگی وظایف با سطح انرژی',
    summary: 'برنامه‌ریزی بر اساس انرژی روزانه - کارهای سنگین در ساعات اوج، کارهای سبک در کاهش انرژی',
    content: 'Energy Matching یعنی چیدمان کارها بر اساس نوسان طبیعی انرژی در طول روز. اکثر افراد دو اوج دارند: صبح (9-11) و اواخر بعدازظهر (16-18). کارهای نیاز به تمرکز بالا در این بازه‌ها قرار بگیرند. کارهای مکانیکی (پاسخ ایمیل، مرتب‌سازی) در کاهش انرژی (13-15 یا شب). برای ADHD این مهم‌تر است چون تنظیم انرژی خودکار ضعیف‌تر است. راهکار: کارهای سنگین را با label high_energy مشخص کن و planner می‌گذاردشون در ساعات اوج. اگر کاربر احساس می‌کند انرژی نداره، کار high_energy را به فردا موکول کنه، نه اصرار روی انجام امروز.',
    tags: ['energy_matching', 'planning_method', 'capacity', 'time_blocking'],
    source_type: 'product_research',
    source_ref: 'P2.5 Planning Methods Specification; Energy curve learning',
    confidence: 0.65,
  },
  {
    category: 'planning_method',
    title: 'Time Blocking - بلوک‌بندی زمانی',
    summary: 'تخصیص بلوک‌های زمانی مشخص به هر کار - کاهش تصمیم‌گیری لحظه‌ای',
    content: 'Time Blocking یعنی هر کار در یک بلوک زمانی مشخص قرار می‌گیرد (مثلاً 10-11:30 کار روی گزارش). مزیت برای ADHD: (1) کاهش تصمیم‌گیری لحظه‌ای - الان چی کار کنم؟ سؤال از بین می‌رود؛ (2) مرز بصری - می‌بینی که 3 بلوک امروز پر شده‌اند، چهارمی جا نیست؛ (3) حفظ تمرکز - در بلوک، فقط یک کار. نکته: بلوک‌ها نباید بیش از 90 دقیقه باشند (پس از آن توجه افت می‌کند). بین بلوک‌ها 10-15 دقیقه استراحت. اگر کار در بلوک تمام نشد، به بلوک بعدی منتقل نمی‌شود - بلوک بعدی کار دیگری دارد.',
    tags: ['time_blocking', 'planning_method', 'focus', 'capacity', 'time_management'],
    source_type: 'product_research',
    source_ref: 'P2.5 Planning Methods Specification; Time management research',
    confidence: 0.70,
  },
  {
    category: 'planning_method',
    title: 'MIT - Most Important Task',
    summary: 'هر روز حداکثر سه کار مهم تعریف کن - اولویت اول قبل از هر چیز',
    content: 'MIT (Most Important Task) روشی است که در آن هر روز 1-3 کار به‌عنوان مهم‌ترین تعریف می‌شوند و اولویت اول دارند. برای ADHD مفید است چون: (1) کاهش choice paralysis - به‌جای فهرست 20 کاره، سه کار مهم؛ (2) احساس موفقیت زودتر - تکمیل اولین کار مهم انگیزه می‌دهد؛ (3) حتی اگر روز به هم بخورد، مهم‌ترین انجام شده. نکته: MIT باید واقعاً مهم باشد، نه فوری. فوری (ایمیل که الان باید جواب بده) متفاوت از مهم (گزارشی که تا آخر هفته لازم است). هر شب برای فردا MIT را تعریف کن.',
    tags: ['planning_method', 'mit', 'priority', 'task_initiation'],
    source_type: 'product_research',
    source_ref: 'P2.5 Planning Methods Specification; Productivity research',
    confidence: 0.65,
  },
  {
    category: 'planning_method',
    title: 'Pomodoro - تمرکز کوتاه و استراحت',
    summary: '25 دقیقه تمرکز + 5 دقیقه استراحت - مناسب ADHD چون کوتاه و قابل‌تکمیل',
    content: 'Pomodoro Technique: 25 دقیقه تمرکز کامل روی یک کار، سپس 5 دقیقه استراحت کوتاه. هر 4 پومودورو، استراحت بلندتر (15-30 دقیقه). برای ADHD مفید است چون: (1) 25 دقیقه کوتاه است - شروع آسان‌تر؛ (2) پایان مشخص دارد - نمی‌ترسد که بی‌نهایت ادامه دارد؛ (3) استراحت ساخته‌شده - نیازی به تصمیم‌گیری نیست؛ (4) پیشرفت قابل‌شماری - امروز 6 پومودورو انجام دادم. نکته: اگر در 25 دقیقه کار تمام شد، تا پایان بلوک استراحت نکن - کار دیگری شروع کن یا مرور کن. Pomodoro برای کارهای نیاز به تمرکز است، نه کارهای مکانیکی.',
    tags: ['pomodoro', 'planning_method', 'focus', 'task_initiation', 'time_management'],
    source_type: 'product_research',
    source_ref: 'P2.5 Planning Methods Specification; Time management research',
    confidence: 0.70,
  },

  // ─── task_decomposition (3 entries) ───

  {
    category: 'task_decomposition',
    title: 'خردکردن کار مبهم به قدم‌های قابل‌شروع',
    summary: 'هر کار بزرگ به 3-5 قدم کوچک تقسیم شود - اولین قدم باید فیزیکی و مشخص باشد',
    content: 'کارهای مبهم (مثلاً راه‌اندازی وب‌سایت) برای ADHD غیرقابل‌شروع هستند چون مغز نمی‌داند از کجا شروع کند. خردکردن: (1) تقسیم به 3-5 قدم، نه بیشتر - فهرست طولانی خودش overwhelm ایجاد می‌کند؛ (2) اولین قدم باید فیزیکی و مشخص باشد - باز کردن فایل، نوشتن یک عنوان، ایجاد دایرکتوری؛ (3) هر قدم باید 15-30 دقیقه باشد - نه کمتر (احساس پیشرفت نمی‌کند) نه بیشتر (شروع دشوار می‌شود)؛ (4) زیرکارها باید قابل‌تکمیل مستقل باشند - وابستگی خطی ایجاد نکنند. نکته: خردکردن باید با تأیید کاربر باشد - سیستم پیشنهاد می‌دهد، کاربر تأیید می‌کند.',
    tags: ['task_decomposition', 'task_initiation', 'micro_step', 'planning_method'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0; P2.5 Task Breakdown; Executive function research',
    confidence: 0.70,
  },
  {
    category: 'task_decomposition',
    title: 'اولین قدم فیزیکی - کاهش threshold شروع',
    summary: 'اولین قدم هر کار باید یک اقدام فیزیکی ساده باشد - نه یک تصمیم',
    content: 'وقتی کاربری می‌گوید نمی‌تونم شروع کنم، مشکل اغلب در اولین قدم است. اگر اولین قدم تصمیم است (چه بنویسم؟ از کجا شروع کنم؟)، شروع سخت است. اگر اولین قدم فیزیکی است (فایل رو باز کن، یک سند خالی بساز، قلم رو بردار)، شروع آسان است. راهکار: برای هر کار، first step را به‌صورت یک اقدام فیزیکی تعریف کن. مثلاً: گزارش ماهانه → اولین قدم: فایل Word خالی بساز و عنوان رو بنویس. نه: فکر کن چی باید بنویسی. این با تحقیقات task initiation در ADHD همخوان است - کاهش threshold شروع کلیدی است.',
    tags: ['task_decomposition', 'task_initiation', 'micro_step', '2_minute_rule'],
    source_type: 'product_research',
    source_ref: 'Task initiation research; UX Principles v1.0',
    confidence: 0.65,
  },
  {
    category: 'task_decomposition',
    title: 'قانون 2 دقیقه',
    summary: 'اگر کار کمتر از 2 دقیقه طول می‌کشد، الان انجام بده - نه ثبت در فهرست',
    content: 'قانون 2 دقیقه (David Allen): اگر یک کار کمتر از 2 دقیقه طول می‌کشد، الان انجام بده، نه ثبت در فهرست کارها. برای ADHD مفید است چون: (1) کاهش انباشت کارهای کوچک در Inbox - هر کار کوچک بار شناختی دارد؛ (2) احساس موفقیت فوری - کار انجام شد، نه منتظر مان؛ (3) کاهش procrastination روی کارهای کوچک. نکته: قانون برای کارهای کوچک قابل‌تکمیل است (پاسخ به یک ایمیل کوتاه، یک تماس سریع)، نه کارهایی که نیاز به تمرکز دارند. سیستم باید کارهای زیر 2 دقیقه را تشخیص دهد و پیشنهاد دهد الان انجام شوند.',
    tags: ['2_minute_rule', 'task_initiation', 'capture', 'frictionless'],
    source_type: 'product_research',
    source_ref: 'Product Vision v1.0 — 2-Minute Rule; David Allen GTD',
    confidence: 0.60,
  },

  // ─── time_management (3 entries) ───

  {
    category: 'time_management',
    title: 'تخمین زمان واقعی با داده گذشته',
    summary: 'تخمین کاربر را با ضریب 1.5 اصلاح کن - ADHD زمان را کمتر از واقع تخمین می‌زند',
    content: 'بزرگسالان ADHD تمایل دارند زمان لازم برای کارها را کمتر از واقع تخمین کنند (time blindness). راهکار داده‌محور: (1) تخمین اولیه کاربر را با ضریب 1.5 ضرب کن - یک کار 30 دقیقه‌ای را 45 دقیقه در نظر بگیر؛ (2) زمان واقعی تکمیل‌شده را ذخیره کن - بعد از تکمیل، actual vs estimated را مقایسه کن؛ (3) تخمین‌های آینده را با داده گذشته اصلاح کن - اگر کاربر همیشه 2 برابر تخمینش طول می‌کشد، تخمین جدید را خودکار 2 برابر کن؛ (4) حداقل 5 نمونه لازم است قبل از اصلاح - یک داده نویز است. نکته: این باید شفاف باشد - کاربر می‌بیند که تخمینش اصلاح شده و چرا.',
    tags: ['time_estimation', 'time_blindness', 'data_driven', 'time_management'],
    source_type: 'product_research',
    source_ref: 'P2.4 Planning Engine; Time perception meta-analysis 2024',
    confidence: 0.70,
  },
  {
    category: 'time_management',
    title: 'یادآوری‌های بدون سرزنش',
    summary: 'یادآوری باید کمک‌کننده باشد نه تنبیهی - زمان و فرکانس مهم‌تر از محتوا',
    content: 'یادآوری‌های سنتی اغلب تنبیهی هستند (هنوز انجام نشدی؟ وقت داره تموم میشه!). برای ADHD این نتیجه معکوس می‌دهد - کاربر یاد می‌گیرد یادآوری را نادیده بگیرد یا برنامه را حذف کند. راهکار: (1) لحن خنثی - گزارش آماده شده، می‌تونی ادامه بدی نه باید زودتر شروع می‌کردی؛ (2) فرکانس کنترل‌شده - نه هر 5 دقیقه، نه هیچ‌وقت؛ (3) snooze آسان - اگر الان نمی‌تونم، 30 دقیقه دیگر؛ (4) dismiss معتبر - اگر کار انجام شد یا دیگر لازم نیست، dismiss بدون سرزنش؛ (5) quiet hours - در زمان محافظت‌شده، یادآوری غیرضروری متوقف شود. اگر کاربر چند بار dismiss کرد، پیشنهاد کاهش فرکانس.',
    tags: ['behavioral_nudge', 'non_punitive', 'reminders', 'notification_fatigue'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0 — Non-Punitive UX; Gentle Reminders',
    confidence: 0.75,
  },
  {
    category: 'time_management',
    title: 'مرور روزانه - جمع‌بندی بدون قضاوت',
    summary: 'هر شب 5 دقیقه مرور: چه انجام شد، چه منتقل شد، قدم اول فردا',
    content: 'مرور روزانه (Daily Review) یک آیین کوتاه (5-10 دقیقه) در پایان روز است. برای ADHD مفید است چون: (1) دید موفقیت‌های واقعی - نه احساس کلی که هیچی انجام ندادم؛ (2) تصمیم آگاهانه درباره منتقل‌کردن - نه فراموشی و سرزنش فردا؛ (3) تعریف قدم اول فردا - شروع آسان‌تر. ساختار: (الف) چه انجام شد؟ - از داده؛ (ب) چه منتقل شود؟ - کاربر تصمیم می‌گیرد؛ (ج) قدم اول فردا چیست؟ - یک کار مشخص. لحن: بی‌قضاوت. انجام نشدن = اطلاعات، نه شکست. اگر سه روز پشت سر هم چیزی انجام نشد، پیشنهاد کاهش حجم برنامه.',
    tags: ['daily_review', 'reflection', 'non_punitive', 'plan_recovery', 'behavioral_nudge'],
    source_type: 'product_research',
    source_ref: 'UX Principles v1.0; User Flows UJ11 Daily Review',
    confidence: 0.70,
  },

  // ─── behavioral_nudge (2 entries) ───

  {
    category: 'behavioral_nudge',
    title: 'Implementation Intentions - قصد به زمان و مکان',
    summary: 'قصد را به زمان و مکان مشخص bind کن - وقتی X شد، در Y، کار Z را انجام می‌دهم',
    content: 'Implementation Intentions (Gollwitzer): به‌جای من می‌خوام ورزش کنم، بگو: وقتی ساعت 6 صبح شد، در اتاق خوابم، کفش ورزشی رو می‌پوشم. فرمول: وقتی [زمان/محیط] شد، در [مکان]، [اقدام فیزیکی]. برای ADHD مؤثر است چون: (1) تبدیل قصد به trigger - مغز نیازی به تصمیم‌گیری لحظه‌ای ندارد؛ (2) مشخص بودن - ابهام از بین می‌رود؛ (3) قابل‌اجرا - اولین قدم فیزیکی است. راهکار: وقتی کاربری یک کار با سررسید ثبت می‌کند، پیشنهاد بده: چه وقتی؟ کجا؟ اولین قدم فیزیکی چیست؟ نه فقط عنوان و موعد.',
    tags: ['implementation_intentions', 'task_initiation', 'behavioral_nudge', 'micro_step'],
    source_type: 'scientific_paper',
    source_ref: 'Gollwitzer implementation intentions research; Behavioral psychology',
    confidence: 0.70,
  },
  {
    category: 'behavioral_nudge',
    title: 'External Memory - انتقال بار از ذهن به سیستم',
    summary: 'هر فکر، ایده، تعهد را فورا ثبت کن - مغز برای تولید ایده است نه ذخیره',
    content: 'External Memory یعنی سیستم (نه مغز) مسئول ذخیره اطلاعات است. برای ADHD حیاتی است چون حافظه کاری ضعیف‌تر است. اصول: (1) Frictionless Capture - ثبت باید کمتر از 5 ثانیه باشد، بدون انتخاب دسته/پوشه/لیبل؛ (2) Brain Dump - تخلیه ذهنی، همه افکار در یک جلسه، بعداً سازماندهی؛ (3) اعتماد به سیستم - اگر کاربر بداند همه‌چیز ذخیره شده، بار شناختی کاهش می‌یابد؛ (4) بازیابی آسان - جستجو باید سریع و هوشمند باشد. نکته: اگر ثبت کندار یا پیچیده باشد، کاربر به ذهن برمی‌گردد و سیستم بی‌فایده می‌شود.',
    tags: ['external_memory', 'frictionless', 'capture', 'brain_dump', 'cognitive_load'],
    source_type: 'product_research',
    source_ref: 'Product Vision v1.0 — Externalized Memory; UX Principles v1.0',
    confidence: 0.80,
  },
];

async function main() {
  const base = process.argv.find(a => a.startsWith('--base='))?.split('=')[1] ?? 'http://127.0.0.1:3000';
  const adminToken = process.env.SEED_ADMIN_TOKEN;
  if (!adminToken) {
    console.error('SEED_ADMIN_TOKEN is required (knowledge admin endpoint)');
    process.exit(1);
  }

  // Idempotency is checked here, not hoped for: the API has no unique constraint on
  // (title, language) — two entries may legitimately share a title — so "run it twice
  // and get 409" was never true and the second run silently duplicated the corpus.
  const existing = await fetch(`${base}/api/v1/knowledge/entries?limit=100`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (!existing.ok) {
    console.error(`cannot read the existing entries: ${existing.status} ${await existing.text()}`);
    process.exit(1);
  }
  const seen = new Set(
    ((await existing.json()).data.entries ?? []).map((row) => `${row.title}\u0000${row.language}`),
  );

  let created = 0;
  let skipped = 0;

  for (const entry of ENTRIES) {
    const key = `${entry.title}\u0000fa`;
    if (seen.has(key)) {
      skipped++;
      console.log(`  ~ ${entry.title} (already present)`);
      continue;
    }

    const res = await fetch(`${base}/api/v1/knowledge/entries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ ...entry, language: 'fa' }),
    });

    if (res.status === 201) {
      created++;
      seen.add(key);
      console.log(`  + ${entry.title}`);
    } else {
      const body = await res.text();
      console.error(`  ! ${entry.title}: ${res.status} ${body}`);
    }
  }

  console.log(`\nSeed complete: ${created} created, ${skipped} already present, ${ENTRIES.length} total.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
