/**
 * Yadavar seed — demo user + reference data (labels, planning profile, sample content).
 * Idempotent: re-running keeps the demo user and refreshes reference rows.
 * Run: npm run db:seed
 */
import {
  Prisma,
  PrismaClient,
  type autonomy_change_type,
  type autonomy_level,
  type label_family,
  type planning_method_type,
  type planning_rule_type,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConfigService } from '@nestjs/config';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { databaseUrl } from '../src/common/prisma/database-url';
import { CryptoService } from '../src/common/crypto/crypto.service';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl() }) });

/** Same lookup order as the API: process env first, then backend/.env. */
function envValue(key: string): string | undefined {
  if (process.env[key] !== undefined) return process.env[key];
  const envFile = join(process.cwd(), '.env');
  if (!existsSync(envFile)) return undefined;
  const line = readFileSync(envFile, 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '') : undefined;
}

// The seed writes rows directly (no NotesService), so it must encrypt the
// PRIVATE note itself — otherwise a freshly seeded database holds one private
// note in plaintext and the "encrypted at rest" guarantee is false for it.
const crypto = new CryptoService({ get: (key: string) => envValue(key) } as unknown as ConfigService);

const DEMO_EMAIL = process.env.SEED_EMAIL ?? 'demo@yadavar.app';
const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? 'Demo12345!';

async function main() {
  const password_hash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
  const user = await prisma.users.upsert({
    where: { email: DEMO_EMAIL },
    update: {
      password_hash,
      status: 'ACTIVE',
      // The demo account always boots in Persian with automatic theming, and it
      // is a showcase account, not a new user: skip the v0.37 onboarding card.
      preferences: {
        language: 'fa',
        theme_mode: 'auto',
        season_mode: 'auto',
        notifications_enabled: true,
        onboarding: { done: true, problem: 'skipped' },
      },
    },
    create: {
      email: DEMO_EMAIL,
      password_hash,
      display_name: 'کاربر نمونه',
      timezone: 'Asia/Tehran',
      locale: 'fa',
      preferences: {
        language: 'fa',
        theme_mode: 'auto',
        season_mode: 'auto',
        default_view: 'today',
        notifications_enabled: true,
        onboarding: { done: true, problem: 'skipped' },
      },
    },
  });

  // Default calendar
  let calendar = await prisma.calendars.findFirst({ where: { user_id: user.id, name: 'تقویم من' } });
  if (!calendar) {
    calendar = await prisma.calendars.create({
      data: { user_id: user.id, name: 'تقویم من', timezone: user.timezone, default_view: 'week' },
    });
  }

  // Planning profile
  let profile = await prisma.planning_profiles.findFirst({ where: { user_id: user.id, is_active: true } });
  if (!profile) {
    profile = await prisma.planning_profiles.create({ data: { user_id: user.id, name: 'پیش‌فرض', version: 1, is_active: true } });
  }
  // Typed as the Prisma enums, so a value the database would reject fails here.
  const methods: Array<[planning_method_type, boolean, Prisma.InputJsonValue]> = [
    ['TIME_BLOCKING', true, { block_minutes: 45 }],
    ['MIT', true, {}],
    ['POMODORO', false, { work: 25, rest: 5 }],
    ['EISENHOWER', false, {}],
    ['ENERGY_BASED', true, {}],
    ['FLEXIBLE', true, {}],
  ];
  for (const [method_type, is_enabled, configuration] of methods) {
    await prisma.planning_methods.upsert({
      where: { profile_id_method_type: { profile_id: profile.id, method_type } },
      update: { is_enabled, configuration },
      create: { profile_id: profile.id, method_type, is_enabled, configuration },
    });
  }
  const rules: Array<[planning_rule_type, Prisma.InputJsonValue]> = [
    ['FIXED_NON_MOVABLE', {}],
    ['DAILY_FLOATING', { max_minutes: 120 }],
    ['FREE_TIME_PROTECTED', { min_minutes: 60 }],
    ['REST_INCLUDED', { minutes: 15 }],
    ['DAILY_REVIEW', { at: '21:00' }],
  ];
  for (const [rule_type, rule_value] of rules) {
    const exists = await prisma.planning_rules.findFirst({ where: { profile_id: profile.id, rule_type } });
    if (!exists) await prisma.planning_rules.create({ data: { profile_id: profile.id, rule_type, rule_value } });
  }
  const policies: Array<[autonomy_change_type, autonomy_level]> = [
    ['FLOATING_MOVE', 'AUTO'],
    ['TIME_ADJUST', 'AUTO'],
    ['TASK_SPLIT', 'SUGGEST'],
    ['FIXED_CHANGE', 'USER_APPROVAL'],
    ['FIXED_RESCHEDULE', 'USER_APPROVAL'],
    ['DELETE', 'USER_APPROVAL'],
    ['PROTECTED_CHANGE', 'FORBIDDEN'],
  ];
  for (const [change_type, autonomy_level] of policies) {
    await prisma.autonomy_policies.upsert({
      where: { profile_id_change_type: { profile_id: profile.id, change_type } },
      update: { autonomy_level },
      create: { profile_id: profile.id, change_type, autonomy_level },
    });
  }

  // Label families (8 canonical families from the module spec)
  const labels: Array<[string, label_family, string]> = [
    ['کاری', 'CONTEXT', '#4A90E2'],
    ['خانه', 'CONTEXT', '#27AE60'],
    ['بیرون', 'CONTEXT', '#F2994A'],
    ['تمرکز عمیق', 'ENERGY', '#9B51E0'],
    ['انرژی کم', 'ENERGY', '#56CCF2'],
    ['فوری', 'PRIORITY', '#EB5757'],
    ['پروژه یادآور', 'PROJECT', '#2D9CDB'],
    ['یادگیری', 'SUBJECT', '#6FCF97'],
  ];
  const labelMap = new Map<string, string>();
  for (const [name, family, color] of labels) {
    const l = await prisma.labels.upsert({
      where: { user_id_name: { user_id: user.id, name } },
      update: { family, color },
      create: { user_id: user.id, name, family, color, workflow_enabled: family === 'PROJECT' },
    });
    labelMap.set(name, l.id);
  }

  // Sample content (only when the user has no tasks yet)
  const taskCount = await prisma.tasks.count({ where: { user_id: user.id, deleted_at: null } });
  if (taskCount === 0) {
    const now = new Date();
    const at = (h: number, m = 0, dayOffset = 0) => {
      const d = new Date(now);
      d.setDate(d.getDate() + dayOffset);
      d.setHours(h, m, 0, 0);
      return d;
    };

    const t1 = await prisma.tasks.create({
      data: {
        user_id: user.id,
        title: 'نوشتن پیش‌نویس گزارش هفتگی',
        description: 'خلاصه پیشرفت پروژه و موانع',
        status: 'READY',
        user_priority: 'HIGH',
        estimated_duration_minutes: 45,
        due_date: at(18, 0),
        energy_level: 'HIGH',
        context: 'work',
        system_ranking: 32,
        execution_readiness: 0.8,
      },
    });
    const t2 = await prisma.tasks.create({
      data: {
        user_id: user.id,
        title: 'پاسخ دادن به ایمیل تأمین‌کننده',
        status: 'READY',
        user_priority: 'MEDIUM',
        estimated_duration_minutes: 2,
        energy_level: 'LOW',
        context: 'work',
        system_ranking: 25,
        execution_readiness: 0.7,
      },
    });
    const t3 = await prisma.tasks.create({
      data: {
        user_id: user.id,
        title: 'خرید میوه و سبزیجات',
        status: 'INBOX',
        user_priority: 'LOW',
        estimated_duration_minutes: 30,
        energy_level: 'LOW',
        context: 'outside',
        system_ranking: 12,
        execution_readiness: 0.6,
      },
    });
    const t4 = await prisma.tasks.create({
      data: {
        user_id: user.id,
        title: 'مرور معماری Planning Engine',
        status: 'SCHEDULED',
        user_priority: 'HIGH',
        estimated_duration_minutes: 60,
        energy_level: 'HIGH',
        context: 'home',
        system_ranking: 30,
        execution_readiness: 0.85,
      },
    });

    // Progress steps + subtasks for the deep-work task
    await prisma.task_progress_steps.createMany({
      data: [
        { task_id: t1.id, step_number: 1, title: 'جمع‌آوری داده‌های هفته', is_completed: true, completed_at: now },
        { task_id: t1.id, step_number: 2, title: 'نوشتن بخش پیشرفت', is_completed: false },
        { task_id: t1.id, step_number: 3, title: 'نوشتن بخش موانع و برنامه هفته بعد', is_completed: false },
      ],
    });
    await prisma.tasks.create({
      data: { user_id: user.id, parent_task_id: t1.id, title: 'باز کردن فایل گزارش', status: 'READY', estimated_duration_minutes: 10 },
    });

    // Calendar: fixed commitment + flexible activity today
    await prisma.calendar_entries.createMany({
      data: [
        {
          calendar_id: calendar.id,
          entry_type: 'FIXED_COMMITMENT',
          title: 'جلسه تیم محصول',
          start_at: at(10, 0),
          end_at: at(11, 0),
          location: 'دفتر',
          origin: 'user',
        },
        {
          calendar_id: calendar.id,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'بلوک تمرکز: گزارش هفتگی',
          start_at: at(14, 0),
          end_at: at(15, 0),
          origin: 'user',
          source_entity_type: 'TASK',
          source_entity_id: t4.id,
        },
        {
          calendar_id: calendar.id,
          entry_type: 'PROTECTED_TIME',
          title: 'زمان آزاد / استراحت',
          start_at: at(16, 0),
          end_at: at(17, 30),
          origin: 'user',
        },
      ],
    });
    await prisma.tasks.update({ where: { id: t4.id }, data: { scheduled_slot_id: (await prisma.calendar_entries.findFirst({ where: { source_entity_id: t4.id } }))?.id } });

    // Notes
    const note = await prisma.notes.create({
      data: {
        user_id: user.id,
        title: 'ایده‌های بهبود Quick Capture',
        content:
          'ایده‌های بهبود Quick Capture\n\n- پیشنهاد خودکار نوع بر اساس طول متن\n- ثبت صوتی با تبدیل به متن\n- اتصال خودکار به یادداشت روزانه',
        template_type: 'IDEA',
        privacy_level: 'PUBLIC',
      },
    });
    await prisma.notes.create({
      data: {
        user_id: user.id,
        title: 'یادداشت خصوصی',
        content: crypto.encrypt('این یادداشت خصوصی است و نباید در جست‌وجوی متنی ظاهر شود.'),
        template_type: 'TEXT',
        privacy_level: 'PRIVATE',
        ai_analysis_enabled: false,
      },
    });
    await prisma.label_relations.createMany({
      data: [
        { label_id: labelMap.get('پروژه یادآور')!, entity_type: 'NOTE', entity_id: note.id },
        { label_id: labelMap.get('کاری')!, entity_type: 'TASK', entity_id: t1.id },
        { label_id: labelMap.get('فوری')!, entity_type: 'TASK', entity_id: t1.id },
        { label_id: labelMap.get('خانه')!, entity_type: 'TASK', entity_id: t4.id },
      ],
    });

    // Event + suggested event
    await prisma.events.create({
      data: {
        user_id: user.id,
        title: 'مصاحبه با کاربران ADHD',
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'CONFIRMED',
        status: 'CONFIRMED',
        start_at: at(17, 0, 1),
        end_at: at(18, 0, 1),
        location: 'آنلاین',
      },
    });
    // Notification due in 1 minute
    await prisma.notifications.create({
      data: {
        user_id: user.id,
        notification_type: 'TIME_BASED',
        title: 'زمان مطالعه',
        body: 'زمان مطالعه شروع شد!',
        entity_type: 'TASK',
        entity_id: t1.id,
        scheduled_at: new Date(Date.now() + 60_000),
      },
    });

    void t2;
    void t3;
  }

  // Suggested events (Discovery, F11 level 1) — always refreshed so the
  // accept / reject / save-for-later flow stays demoable and testable.
  // The P3 enum has seven values; the seed's categories are free-form.
  const SEED_EVENT_TYPE: Record<string, 'CINEMA' | 'EXHIBITION' | 'MEETING' | 'CONCERT' | 'CLASS' | 'SOCIAL' | 'OTHER'> = {
    exhibition: 'EXHIBITION',
    workshop: 'CLASS',
    social: 'SOCIAL',
    cinema: 'CINEMA',
    concert: 'CONCERT',
    meeting: 'MEETING',
  };

  const suggested: Array<{ title: string; description: string; category: string; day: number; hour: number; location: string }> = [
    { title: 'نمایشگاه کتاب تهران', description: 'فرصت مناسب برای عصر پنجشنبه', category: 'exhibition', day: 2, hour: 16, location: 'مصلای تهران' },
    { title: 'کارگاه آنلاین مدیریت زمان', description: 'دو ساعت، رایگان، مناسب ADHD', category: 'workshop', day: 3, hour: 19, location: 'آنلاین' },
    { title: 'پیاده‌روی گروهی پارک', description: 'فعالیت سبک برای شارژ انرژی', category: 'social', day: 4, hour: 9, location: 'پارک لاله' },
  ];
  for (const s of suggested) {
    const start = new Date();
    start.setDate(start.getDate() + s.day);
    start.setHours(s.hour, 0, 0, 0);
    const end = new Date(start.getTime() + 2 * 36e5);
    const existing = await prisma.suggested_events.findFirst({ where: { user_id: user.id, title: s.title } });
    // P3 renamed the columns: source -> source_id, category -> event_type,
    // location -> location_name (migration 0006_p3_discovery).
    const data = {
      user_id: user.id,
      source_id: 'discovery',
      source_event_id: `seed-${s.title}`,
      title: s.title,
      description: s.description,
      event_type: SEED_EVENT_TYPE[s.category] ?? 'OTHER',
      start_at: start,
      end_at: end,
      location_name: s.location,
      discovery_metadata: { match_score: 0.8, reasons: ['زمان آزاد', 'علاقه‌مندی ثبت‌شده'] },
      user_decision: 'PENDING' as const,
      decided_at: null,
    };
    if (existing) await prisma.suggested_events.update({ where: { id: existing.id }, data });
    else await prisma.suggested_events.create({ data });
  }

  console.log(`seed ok — demo user: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
