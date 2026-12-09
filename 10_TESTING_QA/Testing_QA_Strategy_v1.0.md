# یادآور | YADAVAR

## Testing & QA Strategy

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹
**معماری مرجع:** System Architecture v1.0، Technical Stack v1.0، Module Specifications v1.0

---

## فهرست

۱. مأموریت سند
۲. اصول تست
۳. هرم تست
۴. استراتژی تست لایه‌ها
۵. Unit Testing
۶. Integration Testing
۷. E2E Testing
۸. Performance Testing
۹. Security Testing
۱۰. Accessibility Testing
۱۱. ADHD-Specific Usability Testing
۱۲. Test Data Strategy
۱۳. CI/CD Integration
۱۴. شاخص‌های کیفیت
۱۵. ابزارهای تست
۱۶. نقشه راه تست
۱۷. تاریخچه نسخه‌ها
۱۸. ارجاعات

---

## ۱. مأموریت سند

### ۱.۱ — مأموریت

این سند استراتژی تست و کنترل کیفیت یادآور را تعریف می‌کند: سطوح تست، پوشش هدف، ابزارها و فرآیند CI/CD.

### ۱.۲ — دامنه

- Unit، Integration، E2E Testing
- Performance، Security، Accessibility Testing
- ADHD-Specific Usability Testing
- Test Data و CI/CD Integration

### ۱.۳ — مرجع

این سند مبتنی بر:
- System Architecture v1.0
- Technical Stack Selection v1.0
- Module Specifications v1.0
- UX Principles & Design System v1.0

---

## ۲. اصول تست

### ۲.۱ — اصول کلی

| اصل | توضیح |
|---|---|
| **Test Early** | تست از همان ابتدا |
| **Test Often** | تست مکرر در CI/CD |
| **Automate** | اتوماسیون حداکثری |
| **Isolate** | تست‌ها مستقل از هم |
| **Fast Feedback** | بازخورد سریع |
| **Maintainable** | تست‌ها قابل نگهداری |
| **Meaningful** | تست‌ها معنی‌دار، نه فقط پوشش |

### ۲.۲ — اصول خاص یادآور

| اصل | توضیح |
|---|---|
| **Privacy-Aware Testing** | تست privacy levels و AI analysis permissions |
| **Transactional Testing** | تست Transactional integrity در Change Set |
| **Autonomy Testing** | تست Autonomy Gateway قواعد |
| **ADHD Scenario Testing** | تست سناریوهای خاص ADHD |
| **Cross-Module Testing** | تست روابط میان‌ماژولی |
| **Real-time Testing** | تست WebSocket و هماهنگی |

### ۲.۳ — شاخص‌های کیفیت هدف

| شاخص | هدف |
|---|---|
| **Unit Test Coverage** | ۸۰%+ برای logic |
| **Integration Test Coverage** | ۹۰%+ برای API endpoints |
| **E2E Coverage** | ۱۰۰% برای جریان‌های اصلی |
| **Bug Escape Rate** | < ۵% در production |
| **Critical Bug Rate** | ۰ در هر release |
| **Test Execution Time** | < ۱۰ دقیقه برای CI |

---

## ۳. هرم تست

### ۳.۱ — مدل هرم

```
            ┌───────────┐
            │    E2E    │  ← کم، کند، گران
            └───────────┘
          ┌───────────────┐
          │  Integration  │  ← متوسط
          └───────────────┘
        ┌───────────────────┐
        │     Unit Tests    │  ← زیاد، سریع، ارزان
        └───────────────────┘
```

### ۳.۲ — توزیع هدف

| سطح | تعداد نسبی | سرعت | هزینه |
|---|---|---|---|
| **Unit** | ۷۰% | < ۱ ثانیه برای هر تست | پایین |
| **Integration** | ۲۰% | < ۵ ثانیه | متوسط |
| **E2E** | ۱۰% | < ۳۰ ثانیه | بالا |

### ۳.۳ — قاعده زمان اجرا

| مجموع تست | زمان هدف |
|---|---|
| **Unit Tests** | < ۳۰ ثانیه |
| **Integration Tests** | < ۳ دقیقه |
| **E2E Tests** | < ۱۰ دقیقه |
| **مجموع CI** | < ۱۵ دقیقه |

---

## ۴. استراتژی تست لایه‌ها

### ۴.۱ — Backend (NestJS)

| نوع | ابزار | پوشش |
|---|---|---|
| **Unit** | Jest | Services، Controllers، Guards، Pipes |
| **Integration** | Jest + Supertest | API endpoints، Database |
| **E2E** | Supertest | جریان‌های کامل API |

### ۴.۲ — Frontend (React/React Native)

| نوع | ابزار | پوشش |
|---|---|---|
| **Unit** | Jest + React Testing Library | Components، Hooks، Utils |
| **Integration** | React Testing Library | Component interactions |
| **E2E (Web)** | Playwright | جریان‌های کاربر |
| **E2E (Mobile)** | Detox | جریان‌های موبایل |

### ۴.۳ — Database

| نوع | ابزار | پوشش |
|---|---|---|
| **Schema** | Prisma migrate + test DB | Migration validation |
| **Queries** | Jest + test DB | Query correctness |
| **Constraints** | Jest | Integrity rules |

### ۴.۴ — Planning Engine

| نوع | پوشش |
|---|---|
| **Unit** | هر مؤلفه (Context Engine، Adaptive Engine، Autonomy Gateway) |
| **Integration** | Change Set generation + approval flow |
| **E2E** | سناریوهای تأخیر، بازچینی، autonomy |

---

## ۵. Unit Testing

### ۵.۱ — قواعد Unit Testing

| قاعده | توضیح |
|---|---|
| **AAA Pattern** | Arrange، Act، Assert |
| **One Concern** | هر تست یک موضوع |
| **Isolated** | بدون وابستگی به تست دیگر |
| **Fast** | < ۱ ثانیه |
| **Repeatable** | نتیجه یکدست |
| **Named Clearly** | نام توصیفی |

### ۵.۲ — نمونه Unit Test (TypeScript)

```typescript
// tests/unit/tasks.service.spec.ts
describe('TasksService', () => {
  let service: TasksService;
  let repository: MockType<TasksRepository>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TasksService,
        { provide: TasksRepository, useFactory: mockRepositoryFactory },
      ],
    }).compile();

    service = module.get<TasksService>(TasksService);
    repository = module.get(MockType<TasksRepository>);
  });

  describe('createTask', () => {
    it('should create task with title only (Quick Capture)', async () => {
      // Arrange
      const dto: CreateTaskDto = { title: 'تماس با تأمین‌کننده' };
      repository.create.mockReturnValue({ id: 'uuid', ...dto, status: 'INBOX' });

      // Act
      const result = await service.createTask('user-uuid', dto);

      // Assert
      expect(result.status).toBe('INBOX');
      expect(result.title).toBe('تماس با تأمین‌کننده');
      expect(repository.create).toHaveBeenCalledWith({
        userId: 'user-uuid',
        title: 'تماس با تأمین‌کننده',
        status: 'INBOX',
      });
    });

    it('should not require other fields for Quick Capture', async () => {
      // Test that only title is required
    });
  });
});
```

### ۵.۳ — Unit Tests مورد نیاز برای هر ماژول

#### Calendar Service

| تست | توضیح |
|---|---|
| `createCalendarEntry` | ایجاد با انواع entry_type |
| `updateFixedCommitment` | نباید بدون تأیید تغییر کند |
| `moveFlexibleActivity` | باید در محدوده مجاز جابه‌جا شود |
| `applyChangeSet` | باید transactional باشد |

#### Tasks Service

| تست | توضیح |
|---|---|
| `createTask` | فقط title الزامی (Quick Capture) |
| `completeTask` | تغییر status به COMPLETED |
| `breakdownTask` | ایجاد زیر‌وظایف |
| `getQuickWins` | فیلتر تسک‌های < ۲ دقیقه |
| `getNextActions` | فیلتر بر اساس context و energy |

#### Notes Service

| تست | توضیح |
|---|---|
| `createNote` | فقط content الزامی |
| `convertToTask` | تبدیل به تسک |
| `changePrivacyLevel` | به Private نباید AI analysis داشته باشد |
| `search` | جست‌وجوی متنی |

#### Planning Engine

| تست | توضیح |
|---|---|
| `generateChangeSet` | تولید Change Set |
| `applyChangeSet` | اعمال transactional |
| `undoChangeSet` | قابلیت بازگشت |
| `checkAutonomy` | قواعد اختیار |
| `calculateConfidence` | محاسبه اطمینان |

---

## ۶. Integration Testing

### ۶.۱ — قواعد Integration Testing

| قاعده | توضیح |
|---|---|
| **Real Dependencies** | استفاده از DB واقعی (test) |
| **Test Database** | PostgreSQL test instance |
| **Cleanup** | پاک‌سازی بین تست‌ها |
| **Isolated Data** | هر تست داده مستقل |

### ۶.۲ — نمونه Integration Test

```typescript
// tests/integration/tasks.api.spec.ts
describe('Tasks API (Integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication();
    prisma = module.get<PrismaService>(PrismaService);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await prisma.cleanDatabase();
  });

  describe('POST /api/v1/tasks', () => {
    it('should create task with title only', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ title: 'تسک جدید' })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.title).toBe('تسک جدید');
      expect(response.body.data.status).toBe('INBOX');
    });

    it('should reject task without title', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${authToken}`)
        .send({})
        .expect(400);
    });
  });
});
```

### ۶.۳ — Integration Tests مورد نیاز

#### API Endpoints

| Endpoint | تست |
|---|---|
| `POST /tasks` | ایجاد با minimum و full |
| `GET /tasks` | فیلتر، pagination |
| `POST /notes` | Quick Capture |
| `POST /notes/{id}/convert-to-task` | تبدیل |
| `POST /planning/generate-change-set` | تولید Change Set |
| `POST /planning/change-sets/{id}/approve` | اعمال |

#### Database Integration

| تست | توضیح |
|---|---|
| **Foreign Key Constraints** | رعایت FK |
| **Cascade Behavior** | cascade درست |
| **Soft Delete** | deleted_at به‌جای حذف |
| **Check Constraints** | اعتبارسنجی |

#### Cross-Module Integration

| تست | توضیح |
|---|---|
| **Note → Task** | تبدیل + ایجاد relation |
| **Task → Calendar** | زمان‌بندی + Calendar Entry |
| **Event → Calendar** | ایجاد Calendar Entry |
| **Label Assignment** | اختصاص به چند موجودیت |

---

## ۷. E2E Testing

### ۷.۱ — قواعد E2E Testing

| قاعده | توضیح |
|---|---|
| **User Perspective** | از دید کاربر |
| **Real Flow** | جریان واقعی |
| **Stable Selectors** | selectors پایدار |
| **Independent** | بدون وابستگی به تست دیگر |
| **Cleanup After** | پاک‌سازی پس از تست |

### ۷.۲ — نمونه E2E Test (Playwright)

```typescript
// tests/e2e/quick-capture.spec.ts
import { test, expect } from '@playwright/test';

test('Quick Capture flow', async ({ page }) => {
  await page.goto('/');
  await page.click('text=ورود');
  await page.fill('[data-testid=email]', 'test@yadavar.app');
  await page.fill('[data-testid=password]', 'password');
  await page.click('text=submit');

  // Quick Capture
  await page.keyboard.press('Control+K');
  await page.waitForSelector('[data-testid=quick-capture-input]');
  await page.fill('[data-testid=quick-capture-input]', 'ایده جدید پروژه');
  await page.keyboard.press('Enter');

  // Verify
  await expect(page.locator('text=ثبت شد')).toBeVisible();
  await page.click('text=یادداشت‌ها');
  await expect(page.locator('text=ایده جدید پروژه')).toBeVisible();
});
```

### ۷.۳ — E2E Scenarios مورد نیاز

#### جریان‌های اصلی کاربر

| # | سناریو | توضیح |
|---|---|---|
| ۱ | **Onboarding** | ثبت‌نام → انتخاب سبک → اولین تسک |
| ۲ | **Quick Capture** | ثبت سریع از هر نقطه |
| ۳ | **Note to Task** | تبدیل یادداشت به تسک |
| ۴ | **Task to Calendar** | زمان‌بندی تسک |
| ۵ | **Adaptive Planning** | تأخیر → Change Set → تأیید |
| ۶ | **Suggested Event** | کشف → پذیرش → تقویم |
| ۷ | **Label Workflow** | ساخت لیبل → اختصاص → جست‌وجو |
| ۸ | **Privacy Change** | تغییر privacy level → حذف AI analysis |
| ۹ | **Recovery Mode** | عقب‌افتادگی → بازچینی |
| ۱۰ | **Multi-Device** | هماهنگی چند دستگاه (فاز ۲) |

---

## ۸. Performance Testing

### ۸.۱ — اهداف عملکرد

| متریک | هدف |
|---|---|
| **API p50** | < ۱۰۰ms |
| **API p95** | < ۲۰۰ms |
| **API p99** | < ۵۰۰ms |
| **Quick Capture** | < ۵۰۰ms (کامل) |
| **Calendar Load** | < ۱s (نمای هفتگی) |
| **Search** | < ۵۰۰ms |

### ۸.۲ — ابزار Performance Testing

| ابزار | کاربرد |
|---|---|
| **k6** | Load testing API |
| **Artillery** | Load testing (جایگزین) |
| **Lighthouse CI** | Frontend performance |
| ** clinic.js** | Node.js profiling |

### ۸.۳ — سناریوهای Performance

| سناریو | توضیح |
|---|---|
| **Normal Load** | ۱۰۰ کاربر هم‌زمان |
| **Peak Load** | ۵۰۰ کاربر هم‌زمان |
| **Stress Test** | افزایش تا شکست |
| **Spike Test** | افزایش ناگهانی |
| **Soak Test** | بار طولانی‌مدت |

### ۸.۴ — نمونه k6 Test

```javascript
// tests/performance/api-load.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 100 },
    { duration: '1m', target: 100 },
    { duration: '30s', target: 0 },
  ],
};

export default function () {
  const response = http.get('https://api.yadavar.app/api/v1/tasks', {
    headers: { Authorization: `Bearer ${__ENV.TOKEN}` },
  });

  check(response, {
    'status is 200': (r) => r.status === 200,
    'response time < 200ms': (r) => r.timings.duration < 200,
  });

  sleep(1);
}
```

---

## ۹. Security Testing

### ۹.۱ — موارد تست امنیت

| مورد | توضیح |
|---|---|
| **Authentication** | احراز هویت برای همه endpoints |
| **Authorization** | scope‌های مجوز |
| **SQL Injection** | با Prisma (parameterized) |
| **XSS** | با React (auto-escape) |
| **CSRF** | Same-Site cookies |
| **CORS** | پیکربندی درست |
| **Rate Limiting** | کارکرد درست |
| **Privacy** | رعایت privacy levels |
| **Data Encryption** | رمزنگاری in transit و at rest |

### ۹.۲ — ابزارهای Security Testing

| ابزار | کاربرد |
|---|---|
| **OWASP ZAP** | اسکن خودکار |
| **npm audit** | وابستگی‌ها |
| **Snyk** | اسکن مداوم |
| **Snyk Code** | code analysis |

### ۹.۳ — سناریوهای Security

| سناریو | توضیح |
|---|---|
| **Access Another User's Data** | نباید ممکن باشد |
| **Privilege Escalation** | نباید ممکن باشد |
| **Token Theft** | بررسی JWT |
| **Privacy Bypass** | بررسی Private notes |

---

## ۱۰. Accessibility Testing

### ۱۰.۱ — استانداردها

- **WCAG 2.1 AA** (حداقل)
- **Section 508** (اگر قابل اجرا)
- **EN 301 549** (اگر قابل اجرا)

### ۱۰.۲ — موارد تست

| مورد | ابزار |
|---|---|
| **Semantic HTML** | axe-core |
| **ARIA Labels** | axe-core + manual |
| **Keyboard Navigation** | manual + automated |
| **Screen Reader** | NVDA، VoiceOver (manual) |
| **Color Contrast** | axe-core |
| **Focus Management** | manual |

### ۱۰.۳ — ابزارهای Accessibility

| ابزار | کاربرد |
|---|---|
| **axe-core** | automated accessibility testing |
| **@axe-core/playwright** | integration با Playwright |
| **Lighthouse Accessibility** | audit |
| **WAVE** | browser extension |

### ۱۰.۴ — نمونه Accessibility Test

```typescript
// tests/e2e/accessibility.spec.ts
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('Calendar page accessibility', async ({ page }) => {
  await page.goto('/calendar');
  const accessibilityScanResults = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();

  expect(accessibilityScanResults.violations).toEqual([]);
});
```

---

## ۱۱. ADHD-Specific Usability Testing

### ۱۱.۱ — مأموریت

> **یادآور باید با کاربران واقعی ADHD تست شود، نه فقط با کاربران عمومی.**

### ۱۱.۲ — روش‌های تست

| روش | توضیح |
|---|---|
| **Think Aloud** | کاربر افکارش را می‌گوید |
| **Task Completion** | تکمیل وظایف مشخص |
| **Time Measurement** | زمان شروع، تکمیل |
| **Error Rate** | تعداد خطاها |
| **Satisfaction Survey** | رضایت کاربر |
| **Follow-up Interview** | مصاحبه پس از تست |

### ۱۱.۳ — سناریوهای ADHD-Specific

| # | سناریو | شاخص |
|---|---|---|
| ۱ | **شروع تسک دشوار** | زمان شروع |
| ۲ | **بازگشت پس از وقفه** | Plan Recovery Rate |
| ۳ | **تأخیر و بازچینی** | Adaptive Recovery Time |
| ۴ | **اولویت‌بندی** | Task Initiation Time |
| ۵ | **Quick Capture** | Capture Rate |
| ۶ | **Focus Mode** | مدت تمرکز |
| ۷ | **Daily Review** | First Action Latency |

### ۱۱.۴ — پرسونا‌های تست

| پرسونا | توضیح |
|---|---|
| **آرش** | ۳۲ ساله، ADHD تشخیص‌داده‌شده، دانشجوی دکترا |
| **مریم** | ۲۸ ساله، ADHD، فریلنسر |
| **رضا** | ۴۵ ساله، ADHD، مدیر پروژه |
| **سارا** | ۲۴ ساله، ADHD، کارمند |

### ۱۱.۵ — شاخص‌های ADHD Usability

| شاخص | هدف |
|---|---|
| **Task Initiation Time** | کاهش |
| **Plan Recovery Rate** | افزایش |
| **Capture Rate** | افزایش |
| **Notification Fatigue** | کاهش |
| **Cognitive Burden** | کاهش (subjective) |
| **User Retention** | افزایش |

---

## ۱۲. Test Data Strategy

### ۱۲.۱ — استراتژی Test Data

| استراتژی | توضیح |
|---|---|
| **Factories** | تولید داده با factories |
| **Seeds** | داده‌های seed برای تست |
| **Cleanup** | پاک‌سازی بین تست‌ها |
| **Isolation** | هر تست داده مستقل |

### ۱۲.۲ — Test Data Factories

```typescript
// tests/factories/task.factory.ts
export class TaskFactory {
  static create(overrides: Partial<Task> = {}): Task {
    return {
      id: uuidv4(),
      userId: overrides.userId ?? uuidv4(),
      title: overrides.title ?? 'تسک نمونه',
      status: overrides.status ?? 'INBOX',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  }
}
```

### ۱۲.۳ — Seed Data

| داده | کاربرد |
|---|---|
| **Planning Profiles** | ۴ پروفایل آماده |
| **Label Families** | ۸ خانواده |
| **Note Templates** | ۵ قالب |
| **Test Users** | کاربران تست |
| **Sample Tasks/Notes** | داده نمونه |

### ۱۲.۴ — محیط‌های Test Data

| محیط | داده |
|---|---|
| **Unit** | mock data |
| **Integration** | test database + factories |
| **E2E** | test database + seeds |
| **Staging** | anonymized production-like |

---

## ۱۳. CI/CD Integration

### ۱۳.۱ — Pipeline مراحل

```
Push/PR
  ↓
Lint & Type Check
  ↓
Unit Tests
  ↓
Integration Tests
  ↓
Build
  ↓
E2E Tests (staging)
  ↓
Performance Tests (optional)
  ↓
Security Scan
  ↓
Deploy
```

### ۱۳.۲ — GitHub Actions Workflow

```yaml
name: CI

on: [push, pull_request]

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck

  unit-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: npm ci
      - run: npm test -- --coverage
      - uses: codecov/codecov-action@v3

  integration-tests:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_PASSWORD: postgres
        ports:
          - 5432:5432
      redis:
        image: redis:7
        ports:
          - 6379:6379
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run test:integration

  e2e-tests:
    runs-on: ubuntu-latest
    needs: [lint, unit-tests, integration-tests]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run build
      - run: npx playwright install
      - run: npm run test:e2e
```

### ۱۳.۳ — Quality Gates

| Gate | شرط عبور |
|---|---|
| **Lint** | بدون خطا |
| **Type Check** | بدون خطا |
| **Unit Tests** | ۱۰۰% pass، ۸۰%+ coverage |
| **Integration Tests** | ۱۰۰% pass |
| **E2E Tests** | ۱۰۰% pass |
| **Security Scan** | بدون critical |
| **Build** | موفق |

---

## ۱۴. شاخص‌های کیفیت

### ۱۴.۱ — شاخص‌های محصول (از Module Specs)

| شاخص | منبع |
|---|---|
| **Schedule Adherence** | Calendar v1.0 |
| **Plan Recovery Rate** | Calendar v1.0 |
| **Task Initiation Time** | Tasks v1.0 |
| **Capture Rate** | Notes v1.0 |
| **Notification Fatigue** | Calendar v1.0 |
| **Protected Time Integrity** | Calendar v1.0 |
| **First Action Latency** | Calendar v1.0 |
| **Adaptive Recovery Time** | Calendar v1.0 |

### ۱۴.۲ — شاخص‌های فنی

| شاخص | هدف |
|---|---|
| **API Error Rate** | < ۱% |
| **API p95 Latency** | < ۲۰۰ms |
| **Uptime** | ۹۹.۵%+ |
| **Test Coverage** | ۸۰%+ |
| **Bug Escape Rate** | < ۵% |

### ۱۴.۳ — اندازه‌گیری

| شاخص | ابزار |
|---|---|
| **API Metrics** | Prometheus |
| **Error Rate** | Sentry |
| **Uptime** | Uptime monitoring |
| **Coverage** | Jest + Codecov |
| **Bug Rate** | Sentry + issue tracker |

---

## ۱۵. ابزارهای تست

### ۱۵.۱ — خلاصه ابزارها

| لایه | ابزار | کاربرد |
|---|---|---|
| **Unit/Integration Backend** | Jest | تست NestJS |
| **E2E Backend** | Supertest | API testing |
| **Unit Frontend** | Jest + React Testing Library | React components |
| **E2E Web** | Playwright | جریان‌های مرورگر |
| **E2E Mobile** | Detox | React Native |
| **Performance** | k6 | Load testing |
| **Accessibility** | axe-core + Playwright | a11y testing |
| **Security** | OWASP ZAP + npm audit | Security scan |
| **Coverage** | Jest + Codecov | Code coverage |
| **Visual Regression** | Playwright + screenshot comparison | Visual testing |

### ۱۵.۲ — Configuration Files

- `jest.config.js` — تنظیمات Jest
- `playwright.config.ts` — تنظیمات Playwright
- `k6` scripts — اسکریپت‌های performance

---

## ۱۶. نقشه راه تست

### ۱۶.۱ — فازبندی تست

| فاز | محدوده |
|---|---|
| **MVP** | Unit + Integration + E2E پایه |
| **فاز ۲** | Performance + Security + Mobile |
| **فاز ۳** | ADHD Usability + Visual Regression |
| **فاز ۴** | Load testing پیشرفته + Chaos |

### ۱۶.۲ — اولویت‌های MVP

۱. Unit tests برای logic اصلی
۲. Integration tests برای API endpoints
۳. E2E برای ۵ جریان اصلی
۴. Accessibility tests با axe-core
۵. CI/CD pipeline

### ۱۶.۳ — تصمیم‌های به تعویق‌افتاده

| موضوع | زمان |
|---|---|
| **Visual Regression** | فاز ۲ |
| **Chaos Testing** | فاز ۴ |
| **Fuzzing** | فاز ۳ |
| **Mutation Testing** | فاز ۳ |

---

## ۱۷. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تدوین اولیه استراتژی تست |

---

## ۱۸. ارجاعات

### اسناد مرجع

- **System Architecture v1.0** — معماری و لایه‌ها
- **Technical Stack Selection v1.0** — ابزارهای تست
- **Module Specifications v1.0** — شاخص‌های ارزیابی
- **UX Principles & Design System v1.0** — دسترس‌پذیری

### استانداردها

- **WCAG 2.1 AA** — Web Content Accessibility Guidelines
- **ISTQB** — Software Testing
- **OWASP Testing Guide** — Security Testing

### مستندات ابزارها

- [Jest](https://jestjs.io/)
- [Playwright](https://playwright.dev/)
- [k6](https://k6.io/)
- [axe-core](https://github.com/dequelabs/axe-core)
- [OWASP ZAP](https://www.zaproxy.org/)

### اسناد بعدی

- **Runbook & Deployment v1.0** (11_RUNBOOK)
- **Feature Specifications v1.0** (06_FEATURE_SPECIFICATIONS)

---

*این سند به‌عنوان مرجع رسمی استراتژی تست و کنترل کیفیت یادآور شناخته می‌شود. تمام توسعه باید با این استراتژی هم‌راستا باشد.*
