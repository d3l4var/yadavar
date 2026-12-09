# ۰۵ — مدل داده و شمای دیتابیس

این پوشه شامل مدل داده، شمای دیتابیس، روابط موجودیت‌ها و قواعد یکپارچگی است.

## اسناد برنامه‌ریزی‌شده

- Conceptual Data Model
- Logical Schema
- Physical Schema (PostgreSQL/other)
- Entity Relationship Diagram
- Migration Strategy

## موجودیت‌های اصلی شناسایی‌شده

### ماژول Calendar
- Calendar، CalendarView، CalendarEntry (FixedCommitment / FlexibleActivity / ProtectedTime / SharedCommitment)
- Schedule (StartAt، EndAt، Duration، TimeWindow)
- PlanningProfile (PlanningMethod، MethodConfiguration، PlanningRule)
- ChangeSet (ProposedChanges، ImpactAnalysis، ApprovalStatus)
- AutonomyPolicy، ScheduleHistory

### ماژول Tasks
- Task (Title، Status، Priority، EstimatedDuration، Energy، Context، Labels، ParentTask، Subtasks، Dependencies)
- TaskStatus (Inbox / Ready / Scheduled / InProgress / Completed / Blocked / Stuck / Canceled / Archived)
- RecurringTask (Instance / Series)
- UserPriority / SystemRanking / ExecutionReadiness (سه فیلد مجزا)

### ماژول Notes
- Note (Title، Content، TemplateType، CreatedAt، UpdatedAt، ArchivedAt)
- Attachments، NoteLinks، NoteRelations
- NotePrivacyLevel (Public / Standard / Private)
- AIAnalysis (Summary، SuggestedLabels، SuggestedActions، SemanticIndex)

### ماژول Events
- Event (Origin: Personal/External/Suggested، Type، CommitmentStatus: Tentative/Confirmed)
- CalendarEntry (جایگاه زمانی در تقویم — موجودیت متمایز از Event)
- EventPreparation (اختیاری)، EventFollowup (اختیاری)

### لایه‌های Cross-cutting
- Label (سرویس سراسری)
- Relation (TaskRelation، EventRelation، CalendarRelation، ProjectRelation)
- User (Preferences، PrivacySettings، PlanningProfile)

## وضعیت

- **مرحله فعلی:** تعریف مفهومی موجودیت‌ها — مدل داده منطقی و فیزیکی در مرحله بعدی
- **وضعیت:** در انتظار تکمیل اسناد ماژول‌ها
