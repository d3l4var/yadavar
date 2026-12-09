# ۰۵ — مدل داده و شمای دیتابیس

این پوشه شامل مدل داده، شمای دیتابیس، روابط موجودیت‌ها و قواعد یکپارچگی است.

## اسناد موجود

- [Data Model & Schema v1.0](./Data_Model_Schema_v1.0.md) — مدل داده مفهومی و منطقی  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | شامل ۳۲ موجودیت دامنه در ۵ گروه ماژولی + users*
- Physical Schema (PostgreSQL DDL) — تدوین شد و در سند [Physical Schema DDL v1.0](../09_TECHNICAL_SPECIFICATIONS/Physical_Schema_DDL_v1.0.md) نگهداری می‌شود  
  *تثبیت‌شده | ۲۰۲۶-۱۲-۰۹ | ۳۲ جدول دامنه + `schema_migrations`، ۳۳ ENUM، ۴۰ ایندکس، ۱ View حریم خصوصی*

## اسناد برنامه‌ریزی‌شده

- Entity Relationship Diagram (ERD) — نمودار ER کامل (نمونه‌های متنی در بخش ۱۵ Data Model موجود است)
- Migration Scripts — اسکریپت‌های مهاجرت اجرایی (راهبرد در Physical Schema DDL §۱۷ ثبت شده است)
- Data Seeding Plan — داده‌های اولیه (پروفایل‌ها، خانواده‌ها، قالب‌ها)

## موجودیت‌های اصلی شناسایی‌شده

### ماژول Calendar و Planning Engine (۱۱ جدول)
- calendars، calendar_entries، schedules
- planning_profiles، planning_methods، planning_rules، autonomy_policies
- change_sets، change_set_items، schedule_history، recurrence_patterns

### ماژول Tasks (۴ جدول)
- tasks، task_dependencies، task_progress_steps، recurring_task_instances

### ماژول Notes (۵ جدول)
- notes، note_folders، note_links، attachments، note_ai_analysis

### ماژول Events (۵ جدول)
- events، suggested_events، event_attendees، event_preparations، event_followups

### لایه‌های Cross-cutting + users (۷ جدول)
- labels، label_relations، label_workflows، entity_relations، notifications، projects
- users (هویت کاربر — Data Model §۸.۷)

> جدول زیرساختی `schema_migrations` جزو مدل دامنه نیست و در DDL برای رهگیری مهاجرت‌های Prisma نگه‌داری می‌شود.

## الزامات مدل داده تثبیت‌شده

۱. Labels به‌عنوان سرویس سراسری (جدول مستقل)
۲. Relations قابل توسعه (entity_relations با CUSTOM type)
۳. Attachments مستقل از Note
۴. Privacy Level در سطح Note (نه سرویس)
۵. تفکیک Task از Calendar Entry (scheduled_slot_id nullable)
۶. تفکیک Event از Calendar Entry (calendar_entry_id nullable)
۷. سه فیلد اولویت مجزا (user_priority، system_ranking، execution_readiness)
۸. Status مستقل از Schedule Status
۹. Change Set قبل از تغییر تقویم
۱۰. Schedule History برای audit trail

## قواعد یکپارچگی ویژه

- Privacy Check با trigger (جلوگیری از AI analysis روی Private notes)
- Polymorphic relations برای label_relations و entity_relations
- Step-based progress (بدون ذخیره درصد)
- Suggested Events به‌عنوان موجودیت مستقل (قبل از پذیرش)

## وضعیت

- **مرحله فعلی:** Data Model v1.0 و Physical Schema DDL v1.0 هر دو تثبیت و ممیزی هم‌خوانی شده‌اند (موجودیت‌ها، ENUM ها و شمارش‌ها بین دو سند هم‌خوان است)
- **گام بعدی:** توسعه MVP بر اساس Physical Schema DDL و راهبرد Prisma Migrate