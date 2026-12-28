# یادآور | YADAVAR

## Technical Stack Selection

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹
**معماری مرجع:** System Architecture v1.0، API Specification v1.0

---

## فهرست

۱. مأموریت سند
۲. اصول انتخاب تکنولوژی
۳. نمای کلی Stack
۴. Backend
۵. Frontend
۶. Database
۷. Cache و Realtime
۸. File Storage
۹. Search
۱۰. Background Jobs
۱۱. DevOps و استقرار
۱۲. مانیتورینگ و لاگ
۱۳. امنیت و رمزنگاری
۱۴. تست
۱۵. ابزارهای توسعه
۱۶. تحلیل تصمیم‌ها
۱۷. جایگزین‌ها و ملاحظات
۱۸. نقشه راه Stack
۱۹. تاریخچه نسخه‌ها
۲۰. ارجاعات

---

## ۱. مأموریت سند

### ۱.۱ — مأموریت

این سند انتخاب تکنولوژی‌های یادآور را تعریف می‌کند: چرا، کجا، و چه زمانی از هر تکنولوژی استفاده می‌کنیم.

### ۱.۲ — دامنه

- Backend، Frontend، Database، Cache، Storage، Search
- DevOps، Testing، Monitoring
- ملاحظات امنیتی و مقیاس‌پذیری

### ۱.۳ — مرجع

این سند مبتنی بر:
- System Architecture v1.0
- Data Model v1.0
- API Specification v1.0

---

## ۲. اصول انتخاب تکنولوژی

### ۲.۱ — اصول اصلی

| اصل | توضیح |
|---|---|
| **Maturity** | تکنولوژی بالغ، پشتیبانی‌شده و اثبات‌شده |
| **Community** | جامعه فعال، مستندات قوی، پاسخ به سؤالات |
| **Type Safety** | پشتیبانی از TypeScript یا Type Hints برای کاهش خطا |
| **Self-Hostable** | امکان استقرار روی سرور شخصی (privacy-respecting) |
| **Privacy-Respecting** | احترام به حریم خصوصی کاربران |
| **Cost-Effective** | هزینه‌های راه‌اندازی و نگهداری معقول |
| **Performance** | عملکرد کافی برای نیازهای MVP |
| **Ecosystem** | اکوسیستم قوی با کتابخانه‌های موجود |

### ۲.۲ — اصول خاص یادآور

| اصل | توضیح |
|---|---|
| **MVP بدون وابستگی AI خارجی** | نسخه اول باید بدون LLM خارجی کار کند |
| **Privacy by Design** | Stack باید امکان رمزنگاری و کنترل حریم خصوصی را بدهد |
| **Cross-Platform** | Web + Mobile از یک کدبیس یا API یکپارچه |
| **Transactional** | پشتیبانی از تراکنش‌های atomic |
| **Realtime-Ready** | آماده برای WebSocket و به‌روزرسانی زنده |

---

## ۳. نمای کلی Stack

### ۳.۱ — نمای کلی

```
┌─────────────────────────────────────────────────────────────┐
│                    Frontend                                  │
│  Web: React + TypeScript + Vite + Tailwind                  │
│  Mobile: React Native (Expo) + TypeScript                   │
│  State: Zustand + React Query                                │
│  UI: Radix UI + Custom Components                            │
└─────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────┐
│                    Backend                                   │
│  Runtime: Node.js (LTS) + TypeScript                         │
│  Framework: NestJS (modular, opinionated)                   │
│  ORM: Prisma (type-safe, migrations)                        │
│  Validation: Zod                                              │
│  Auth: JWT + Passport                                        │
└─────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────┐
│                    Data Layer                                 │
│  Primary DB: PostgreSQL 16                                   │
│  Cache: Redis 7                                             │
│  Search: PostgreSQL Full-Text (MVP) → Elasticsearch (Phase 3)│
│  File Storage: S3-compatible (MinIO for self-hosted)         │
└─────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────┐
│                    Infrastructure                             │
│  Container: Docker + Docker Compose                          │
│  CI/CD: GitHub Actions                                       │
│  Monitoring: Prometheus + Grafana + Loki                     │
│  Error Tracking: Sentry                                       │
└─────────────────────────────────────────────────────────────┘
```

### ۳.۲ — خلاصه Stack

| لایه | تکنولوژی | نسخه |
|---|---|---|
| **Backend Runtime** | Node.js | LTS (20.x یا 22.x) |
| **Backend Framework** | NestJS | 10.x |
| **ORM** | Prisma | 5.x |
| **Database** | PostgreSQL | 16 |
| **Cache** | Redis | 7 |
| **Frontend Web** | React + TypeScript + Vite | React 18، TS 5 |
| **Frontend Mobile** | React Native (Expo) | SDK 51+ |
| **State Management** | Zustand + React Query | - |
| **UI Components** | Radix UI + Tailwind | - |
| **Validation** | Zod | 3.x |
| **Container** | Docker | 24+ |
| **CI/CD** | GitHub Actions | - |

---

## ۴. Backend

### ۴.۱ — Node.js + TypeScript

**چرا Node.js؟**

| دلیل | توضیح |
|---|---|
| **TypeScript Support** | TypeScript بهترین پشتیبانی را در Node.js دارد |
| **Ecosystem** | npm بزرگ‌ترین اکوسیستم کتابخانه است |
| **Realtime** | WebSocket و Realtime در Node.js طبیعی است |
| **Cross-Platform** | همان زبان در Frontend و Backend |
| **Developer Experience** | توسعه سریع، ابزارهای قوی |
| **Community** | جامعه بزرگ، مستندات فراوان |

**چرا TypeScript؟**

| دلیل | توضیح |
|---|---|
| **Type Safety** | کاهش خطاهای runtime |
| **Refactoring** | refactoring آسان و امن |
| **Documentation** | نوع‌ها به‌عنوان مستند عمل می‌کنند |
| **IDE Support** | autocomplete و IntelliSense قوی |
| **Ecosystem** | NestJS، Prisma، Zod همگی TypeScript-first هستند |

### ۴.۲ — NestJS

**چرا NestJS؟**

| دلیل | توضیح |
|---|---|
| **Modular Architecture** | ماژول‌بندی طبیعی، مناسب Service-Oriented |
| **Opinionated** | ساختار مشخص، کاهش تصمیم‌های دشوار |
| **Dependency Injection** | DI داخلی، مناسب برای testability |
| **TypeScript-First** | طراحی‌شده برای TypeScript |
| **Ecosystem** | نگهداری‌شده توسط جامعه قوی |
| **Enterprise-Ready** | مناسب برای پروژه‌های متوسط و بزرگ |

**مقایسه با Express:**

| معیار | Express | NestJS |
|---|---|---|
| **ساختار** | آزاد | opinionated |
| **DI** | نیاز به کتابخانه | داخلی |
| **ماژول‌بندی** | دستی | طبیعی |
| **مستندات** | خوب | عالی |
| **منحنی یادگیری** | پایین | متوسط |
| **تناسب یادآور** | برای پروژه کوچک | برای ماژول‌های متعدد |

> **تصمیم:** NestJS برای یادآور با چندین ماژول مستقل مناسب‌تر است.

### ۴.۳ — Prisma ORM

**چرا Prisma؟**

| دلیل | توضیح |
|---|---|
| **Type Safety** | تولید خودکار TypeScript types از schema |
| **Migrations** | سیستم migration داخلی |
| **Schema-First** | schema.prisma به‌عنوان source of truth |
| **PostgreSQL Support** | پشتیبانی قوی از PostgreSQL |
| **Query Performance** | تولید query بهینه |
| **Developer Experience** | Prisma Studio، autocomplete قوی |

**مقایسه با TypeORM:**

| معیار | TypeORM | Prisma |
|---|---|---|
| **Type Safety** | دستی | خودکار |
| **Schema** | decorators | schema file |
| **Migrations** | داخلی | داخلی |
| **Query Builder** | قوی | قوی |
| **منحنی یادگیری** | متوسط | پایین |
| **پشتیبانی PostgreSQL** | خوب | عالی |

### ۴.۴ — Zod

**چرا Zod؟**

| دلیل | توضیح |
|---|---|
| **TypeScript-First** | تولید نوع از schema |
| **Runtime Validation** | اعتبارسنجی در runtime |
| **Composition** | ترکیب schemas آسان |
| **Ecosystem** | یکپارچه با NestJS و Prisma |
| **Performance** | سریع و سبک |

### ۴.۵ — Authentication

| تکنولوژی | کاربرد |
|---|---|
| **JWT (jsonwebtoken)** | توکن‌های دسترسی |
| **Passport.js** | استراتژی‌های احراز هویت |
| **bcrypt / argon2** | هش کردن رمز عبور |
| **OAuth 2.0** | ورود با Google/Apple (فاز دوم) |

---

## ۵. Frontend

### ۵.۱ — React + TypeScript + Vite

**چرا React؟**

| دلیل | توضیح |
|---|---|
| **Ecosystem** | بزرگ‌ترین اکوسیستم Frontend |
| **Community** | جامعه فعال، پاسخ به سؤالات |
| **TypeScript Support** | پشتیبانی عالی |
| **Mobile** | React Native برای موبایل |
| **Developer Availability** | تعداد توسعه‌دهندگان زیاد |
| **Maturity** | بالغ و اثبات‌شده |

**چرا Vite؟**

| دلیل | توضیح |
|---|---|
| **Speed** | development server بسیار سریع |
| **Modern** | پشتیبانی از ES modules |
| **HMR** | Hot Module Replacement سریع |
| **Build** | Rollup برای production build |
| **Configuration** | ساده و انعطاف‌پذیر |

### ۵.۲ — React Native (Expo)

> **وضعیت پیاده‌سازی (2026-12-28):** React Native/Expo **انتخاب ثبت‌شدهٔ پشته برای موبایل** است، نه کدی که وجود دارد. در مخزن تا v0.36.0 هیچ کلاینت موبایلی نیست؛ کلاینت اجرایی، SPA وب (`frontend/`) است و API از طریق `POST /capture/quick` + Service Token و ویجت وب برای اتصال‌های آینده آماده است. هر سندی که از «مهاجرت از React Native فعلی» حرف می‌زند (مثل پیش‌نویس #111) بر مبنای اشتباه بنا شده و باید با این یادداشت هم‌راست شود.

**چرا React Native؟**

| دلیل | توضیح |
|---|---|
| **Cross-Platform** | iOS + Android از یک کدبیس |
| **Same Stack** | همان React + TypeScript |
| **Ecosystem** | کتابخانه‌های فراوان |
| **Expo** | توسعه آسان، build ابری |
| **Community** | جامعه فعال |
| **Performance** | نزدیک به native |

**چرا Expo؟**

| دلیل | توضیح |
|---|---|
| **Simplicity** | بدون native code در ابتدا |
| **OTA Updates** | به‌روزرسانی بدون app store |
| **Build Service** | build ابری |
| **EAS** | Expo Application Services |

### ۵.۳ — State Management

| تکنولوژی | کاربرد |
|---|---|
| **Zustand** | State سراسری ساده |
| **React Query (TanStack Query)** | کش و هماهنگی داده با server |
| **React Context** | state محلی |

**چرا Zustand؟**

| دلیل | توضیح |
|---|---|
| **Simplicity** | API ساده |
| **TypeScript** | پشتیبانی عالی |
| **Performance** | بدون boilerplate |
| **Size** | سبک |

**چرا React Query؟**

| دلیل | توضیح |
|---|---|
| **Server State** | مدیریت state داده‌های server |
| **Caching** | کش خودکار |
| **Optimistic Updates** | به‌روزرسانی بهینه |
| **Background Sync** | هماهنگی پس‌زمینه |
| **Pagination** | پشتیبانی از cursor-based pagination |

### ۵.۴ — UI Components

| تکنولوژی | کاربرد |
|---|---|
| **Radix UI** | primitive components (accessible) |
| **Tailwind CSS** | استایل‌دهی utility-first |
| **Lucide React** | آیکون‌ها |
| **date-fns** | کار با تاریخ |
| **cmdk** | command palette |

**چرا Radix UI + Tailwind؟**

| دلیل | توضیح |
|---|---|
| **Accessibility** | Radix UI accessible است |
| **Customization** | Tailwind برای استایل‌دهی |
| **No Lock-in** | بدون وابستگی به design system خاص |
| **Performance** | بدون runtime CSS-in-JS |

---

## ۶. Database

### ۶.۱ — PostgreSQL

**چرا PostgreSQL؟**

| دلیل | توضیح |
|---|---|
| **Reliability** | ACID-compliant، قوی |
| **JSON Support** | JSONB برای metadata |
| **Full-Text Search** | جست‌وجوی متنی داخلی |
| **Extensions** | pgcrypto، pg_trgm، PostGIS (در صورت نیاز) |
| **Performance** | عملکرد عالی |
| **Open Source** | رایگان و open source |
| **Ecosystem** | ابزارهای فراوان |

**نسخه:** PostgreSQL 16

### ۶.۲ — تنظیمات کلیدی

| تنظیم | مقدار پیشنهادی |
|---|---|
| **max_connections** | 100 |
| **shared_buffers** | 25% RAM |
| **effective_cache_size** | 50% RAM |
| **work_mem** | 4MB |
| **maintenance_work_mem** | 64MB |

### ۶.۳ — Extensions مورد استفاده

| Extension | کاربرد |
|---|---|
| **pgcrypto** | رمزنگاری داده‌ها |
| **pg_trgm** | جست‌وجوی fuzzy |
| **uuid-ossp** | تولید UUID |
| **btree_gin** | ایندکس‌های composed |

---

## ۷. Cache و Realtime

### ۷.۱ — Redis

**چرا Redis؟**

| دلیل | توضیح |
|---|---|
| **Performance** | در-memory، بسیار سریع |
| **Data Structures** | string، hash، list، set، sorted set |
| **Persistence** | پشتیبانی از persistence |
| **Pub/Sub** | برای realtime notifications |
| **Sessions** | ذخیره session |
| **Rate Limiting** | شمارشگرهای atomic |

**کاربردها در یادآور:**

| کاربرد | TTL |
|---|---|
| **User Session** | ۲۴ ساعت |
| **Planning Profile Cache** | ۱ ساعت |
| **Calendar View Cache** | ۵ دقیقه |
| **Labels Cache** | ۱ ساعت |
| **Rate Limit Counters** | ۱ دقیقه |

### ۷.۲ — WebSocket

| تکنولوژی | کاربرد |
|---|---|
| **Socket.io** | WebSocket با fallback (فاز دوم) |
| **Native WebSocket** | برای اتصال مستقیم |

**کاربردهای Realtime:**

- به‌روزرسانی زنده تقویم
- اعلان‌های real-time
- به‌روزرسانی چند دستگاه

---

## ۸. File Storage

### ۸.۱ — S3-Compatible Storage

**چرا S3-compatible؟**

| دلیل | توضیح |
|---|---|
| **Standard** | API استاندارد |
| **Self-Hostable** | MinIO برای self-hosted |
| **Cloud-Ready** | AWS S3، Cloudflare R2، etc. |
| **Scalable** | مقیاس‌پذیر |
| **Cost-Effective** | ارزان |

**گزینه‌ها:**

| گزینه | محیط | توضیح |
|---|---|---|
| **MinIO** | Self-hosted | سازگار با S3، رایگان |
| **AWS S3** | Cloud | پرکاربرد، قابل اعتماد |
| **Cloudflare R2** | Cloud | بدون هزینه egress |
| **Local filesystem** | Development | برای توسعه محلی |

### ۸.۲ — کاربردها

- پیوست‌های یادداشت‌ها (تصاویر، فایل‌ها، صوت)
- فایل‌های کاربر
- Backup‌ها (در صورت نیاز)

---

## ۹. Search

### ۹.۱ — MVP: PostgreSQL Full-Text Search

**چرا PostgreSQL FTS در MVP؟**

| دلیل | توضیح |
|---|---|
| **No Additional Service** | نیازی به سرویس اضافی نیست |
| **Transactional** | هماهنگ با database |
| **Sufficient** | برای نیازهای MVP کافی است |
| **Simpler** | معماری ساده‌تر |

### ۹.۲ — Phase 3: Elasticsearch (یا Meilisearch)

**چرا در فاز ۳؟**

| دلیل | توضیح |
|---|---|
| **Semantic Search** | جست‌وجوی معنایی نیاز به vector search دارد |
| **Scale** | برای داده‌های زیاد |
| **Complex Queries** | جست‌وجوی پیچیده |

**گزینه‌ها:**

| گزینه | مزیت |
|---|---|
| **Elasticsearch** | قدرتمند، اکوسیستم |
| **Meilisearch** | سبک، سریع، ساده |
| **Typesense** | open source، سریع |
| **PostgreSQL + pgvector** | برای vector search در PostgreSQL |

> **تصمیم:** برای Semantic Search، PostgreSQL + pgvector گزینه جذاب است (بدون سرویس اضافی).

---

## ۱۰. Background Jobs

### ۱۰.۱ — BullMQ

**چرا BullMQ؟**

| دلیل | توضیح |
|---|---|
| **Redis-Based** | استفاده از Redis موجود |
| **TypeScript** | پشتیبانی عالی |
| **Features** | retry، delay، priority، cron |
| **Monitoring** | Bull Board برای مانیتورینگ |
| **Performance** | سریع و مقیاس‌پذیر |

### ۱۰.۲ — کاربردها

| Job | توضیح | فاز |
|---|---|---|
| **Notification Sender** | ارسال یادآوری‌ها | MVP |
| **Recurrence Generator** | تولید نمونه‌های تکرارشونده | MVP |
| **AI Analysis** | تحلیل هوشمند یادداشت‌ها | فاز ۲-۳ |
| **Analytics Aggregation** | تجمیع داده‌ها | فاز ۲ |
| **Backup** | پشتیبان‌گیری | فاز ۲ |

---

## ۱۱. DevOps و استقرار

### ۱۱.۱ — Docker

**چرا Docker؟**

| دلیل | توضیح |
|---|---|
| **Consistency** | محیط یکدست |
| **Isolation** |隔离 سرویس‌ها |
| **Portability** | اجرا در هر محیط |
| **Scaling** | مقیاس‌پذیری آسان |
| **Ecosystem** | Docker Hub، Compose |

### ۱۱.۲ — Docker Compose (MVP)

```yaml
# docker-compose.yml (نمونه)
services:
  api:
    build: ./backend
    ports:
      - "3000:3000"
    environment:
      - DATABASE_URL=postgresql://...
      - REDIS_URL=redis://redis:6379
    depends_on:
      - db
      - redis

  web:
    build: ./frontend
    ports:
      - "5173:5173"

  db:
    image: postgres:16
    volumes:
      - postgres_data:/var/lib/postgresql/data
    environment:
      - POSTGRES_DB=yadavar
      - POSTGRES_USER=...
      - POSTGRES_PASSWORD=...

  redis:
    image: redis:7
    volumes:
      - redis_data:/data

  minio:
    image: minio/minio
    ports:
      - "9000:9000"
    environment:
      - MINIO_ROOT_USER=...
      - MINIO_ROOT_PASSWORD=...

volumes:
  postgres_data:
  redis_data:
```

### ۱۱.۳ — Kubernetes (فاز ۳)

برای مقیاس‌پذیری پیشرفته.

### ۱۱.۴ — CI/CD: GitHub Actions

**چرا GitHub Actions؟**

| دلیل | توضیح |
|---|---|
| **Integrated** | یکپارچه با GitHub |
| **Free Tier** | برای پروژه‌های open source |
| **Ecosystem** | action های فراوان |
| **YAML** | پیکربندی ساده |

**Pipeline نمونه:**

```yaml
name: CI/CD
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
      - run: npm run build

  deploy-staging:
    needs: test
    if: github.ref == 'refs/heads/staging'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - # deploy steps
```

---

## ۱۲. مانیتورینگ و لاگ

### ۱۲.۱ — Stack مانیتورینگ

| ابزار | کاربرد |
|---|---|
| **Prometheus** | جمع‌آوری متریک‌ها |
| **Grafana** | داشبورد و visualization |
| **Loki** | تجمیع لاگ‌ها |
| **Sentry** | ردیابی خطاها |
| **Uptime Robot** | مانیتورینگ uptime (یا داخلی) |

### ۱۲.۲ — متریک‌های کلیدی

| متریک | توضیح |
|---|---|
| **API Response Time** | p50، p95، p99 |
| **Error Rate** | درصد خطاها |
| **Request Rate** | requests/sec |
| **Database Query Time** | زمان query |
| **Cache Hit Rate** | درصد cache hits |
| **Active Users** | کاربران فعال |
| **Quick Capture Rate** | نرخ Quick Capture |

### ۱۲.۳ — لاگ‌ها

| سطح | کاربرد |
|---|---|
| **ERROR** | خطاهای بحرانی |
| **WARN** | هشدارها |
| **INFO** | اطلاعات عملیاتی |
| **DEBUG** | برای debugging |

> **قاعده:** لاگ‌ها نباید داده‌های حساس کاربر را شامل شوند.

---

## ۱۳. امنیت و رمزنگاری

### ۱۳.۱ — رمزنگاری

| نوع | تکنولوژی |
|---|---|
| **In Transit** | TLS 1.3 |
| **At Rest (DB)** | PostgreSQL encryption |
| **At Rest (Files)** | S3 server-side encryption |
| **Application-Level** | crypto module در Node.js (برای Private notes) |
| **Passwords** | argon2 یا bcrypt |

### ۱۳.۲ — امنیت API

|措施 | توضیح |
|---|---|
| **Rate Limiting** | با Redis |
| **Input Validation** | Zod |
| **SQL Injection Prevention** | Prisma (parameterized queries) |
| **XSS Prevention** | React ( escaping خودکار) |
| **CSRF Prevention** | Same-Site cookies |
| **CORS** | پیکربندی صحیح |
| **Helmet** | HTTP headers امن |

### ۱۳.۳ — Dependencies Security

| ابزار | کاربرد |
|---|---|
| **npm audit** | بررسی vulnerability |
| **Snyk** | اسکن مداوم |
| **Dependabot** | PR خودکار برای آپدیت |

---

## ۱۴. تست

### ۱۴.۱ — Framework‌های تست

| نوع | ابزار |
|---|---|
| **Unit Testing** | Jest |
| **Integration Testing** | Jest + Supertest |
| **E2E Testing** | Playwright |
| **Load Testing** | k6 یا Artillery |
| **Mobile Testing** | Detox (React Native) |

### ۱۴.۲ — استراتژی تست

| سطح | پوشش هدف |
|---|---|
| **Unit** | ۸۰%+ برای logic |
| **Integration** | API endpoints |
| **E2E** | جریان‌های اصلی کاربر |
| **Performance** | شاخص‌های عملکرد |

---

## ۱۵. ابزارهای توسعه

### ۱۵.۱ — ابزارهای ضروری

| ابزار | کاربرد |
|---|---|
| **ESLint** | linting JavaScript/TypeScript |
| **Prettier** | قالب‌بندی کد |
| **Husky** | git hooks |
| **lint-staged** | lint فقط فایل‌های staged |
| **commitlint** | قالب commit message |
| **TypeScript** | type checking |
| **Prisma Studio** | visual database editor |

### ۱۵.۲ — DevTools

| ابزار | کاربرد |
|---|---|
| **VS Code** | IDE اصلی |
| **Postman / Insomnia** | تست API |
| **Prisma Studio** | مدیریت DB |
| **Redis Insight** | مدیریت Redis |
| **Bull Board** | مانیتورینگ jobs |

---

## ۱۶. تحلیل تصمیم‌ها

### ۱۶.۱ — ADR-T01: Node.js + NestJS

**تصمیم:** Node.js + NestJS برای Backend

**جایگزین‌ها:**
- Python (Django/FastAPI): خوب برای AI، اما دو زبان
- Go: سریع، اما ecosystem کمتر برای enterprise
- Java (Spring): enterprise-ready، اما سنگین

**دلیل انتخاب:**
- TypeScript در Frontend و Backend
- Realtime با WebSocket طبیعی
- Ecosystem قوی
- Developer experience عالی

### ۱۶.۲ — ADR-T02: PostgreSQL

**تصمیم:** PostgreSQL برای Primary DB

**جایگزین‌ها:**
- MySQL: خوب، اما JSONB و full-text در PostgreSQL قوی‌تر
- MongoDB: NoSQL، اما نیاز به relational برای یادآور
- SQLite: برای development، اما نه production

**دلیل انتخاب:**
- ACID compliance
- JSONB برای metadata
- Full-Text Search داخلی
- pgvector برای semantic search

### ۱۶.۳ — ADR-T03: React + React Native

**تصمیم:** React + React Native برای Frontend

**جایگزین‌ها:**
- Vue + NativeScript: خوب، اما ecosystem کمتر
- Svelte + Svelte Native: سریع، اما جامعه کوچک‌تر
- Angular + Ionic: enterprise، اما سنگین

**دلیل انتخاب:**
- Ecosystem بزرگ
- TypeScript پشتیبانی عالی
- React Native برای موبایل
- تعداد توسعه‌دهندگان زیاد

### ۱۶.۴ — ADR-T04: Prisma

**تصمیم:** Prisma برای ORM

**جایگزین‌ها:**
- TypeORM: خوب، اما type safety کمتر
- Knex: query builder، بدون ORM کامل
- Drizzle: جدید، اما کم‌تجربه

**دلیل انتخاب:**
- Type safety خودکار
- Migration system
- Schema-first
- PostgreSQL support عالی

---

## ۱۷. جایگزین‌ها و ملاحظات

### ۱۷.۱ — جایگزین‌های مورد بررسی

| لایه | انتخاب | جایگزین | دلیل رد |
|---|---|---|---|
| **Backend** | Node.js | Python | دو زبان |
| **Backend** | NestJS | Express | نیاز به ساختار |
| **DB** | PostgreSQL | MongoDB | نیاز به relational |
| **ORM** | Prisma | TypeORM | Type safety |
| **Frontend** | React | Vue | Ecosystem |
| **Mobile** | React Native | Flutter | دو زبان |
| **Cache** | Redis | Memcached | Data structures |
| **Search** | PG FTS (MVP) | Elasticsearch (MVP) | سادگی |
| **CI/CD** | GitHub Actions | Jenkins | یکپارچگی |

### ۱۷.۲ — ملاحظات آینده

| موضوع | زمان بازنگری |
|---|---|
| **GraphQL** | فاز ۲ (اگر نیاز به query‌های پیچیده) |
| **Microservices** | فاز ۳ (اگر ماژول‌ها بزرگ شوند) |
| **Elasticsearch** | فاز ۳ (برای semantic search) |
| **Kubernetes** | فاز ۳-۴ (برای scale) |
| **Multi-tenant** | فاز ۴ |

---

## ۱۸. نقشه راه Stack

### ۱۸.۱ — فازبندی Stack

| فاز | محدوده |
|---|---|
| **MVP** | Node.js + NestJS + PostgreSQL + Redis + React + React Native |
| **فاز ۲** | WebSocket + Background Jobs + Advanced Notifications |
| **فاز ۳** | Semantic Search (pgvector یا Elasticsearch) + AI Services |
| **فاز ۴** | Kubernetes + Multi-tenant + Advanced Analytics |

### ۱۸.۲ — Dependencies

```
Phase 1 (MVP):
- Node.js + NestJS + Prisma
- PostgreSQL + Redis
- React + React Native + TypeScript
- Docker + GitHub Actions

Phase 2:
- + WebSocket (Socket.io)
- + Background Jobs (BullMQ)
- + Sentry + Prometheus + Grafana

Phase 3:
- + pgvector یا Elasticsearch
- + AI Services (اختیاری)
- + Advanced Analytics

Phase 4:
- + Kubernetes
- + Multi-tenant
- + Advanced Scaling
```

---

## ۱۹. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تدوین اولیه Stack تکنولوژی |

---

## ۲۰. ارجاعات

### اسناد مرجع

- **System Architecture v1.0** — معماری کلی و اصول
- **Data Model v1.0** — مدل داده و نیازمندی‌های DB
- **API Specification v1.0** — طراحی API و نیازمندی‌های Backend

### مستندات تکنولوژی‌ها

- [Node.js](https://nodejs.org/)
- [NestJS](https://nestjs.com/)
- [Prisma](https://www.prisma.io/)
- [PostgreSQL](https://www.postgresql.org/)
- [Redis](https://redis.io/)
- [React](https://react.dev/)
- [React Native](https://reactnative.dev/)
- [TypeScript](https://www.typescriptlang.org/)
- [Vite](https://vitejs.dev/)
- [Tailwind CSS](https://tailwindcss.com/)
- [Docker](https://www.docker.com/)
- [GitHub Actions](https://github.com/features/actions)

### اسناد بعدی

- **Physical Schema (PostgreSQL DDL) v1.0** — شمای فیزیکی
- **Development Setup Guide** — راهنمای راه‌اندازی
- **Deployment Guide** (11_RUNBOOK) — راهنمای استقرار

---

*این سند به‌عنوان مرجع رسمی Stack تکنولوژی یادآور شناخته می‌شود. تغییرات باید با توجه به نقشه راه و اصول انتخاب انجام شود.*
