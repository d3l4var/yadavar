# یادآور | YADAVAR

## Runbook & Deployment Guide

**نسخه ۱.۰**
**وضعیت:** تثبیت‌شده
**تاریخ تدوین:** ۲۰۲۶-۱۲-۰۹
**معماری مرجع:** System Architecture v1.0، Technical Stack v1.0، Testing Strategy v1.0

---

## فهرست

۱. مأموریت سند
۲. محیط‌های استقرار
۳. پیش‌نیازهای استقرار
۴. راهنمای استقرار MVP
۵. پیکربندی محیط
۶. مانیتورینگ و observability
۷. پشتیبان‌گیری و بازیابی
۸. پاسخ به حوادث
۹. نگهداری روزانه
۱۰. به‌روزرسانی و Release
۱۱. مقیاس‌پذیری
۱۲. امنیت در بهره‌برداری
۱۳. عیب‌یابی
۱۴. نقشه راه بهره‌برداری
۱۵. تاریخچه نسخه‌ها
۱۶. ارجاعات

---

## ۱. مأموریت سند

### ۱.۱ — مأموریت

این سند راهنمای استقرار، پایش، نگهداری و بهره‌برداری یادآور را تعریف می‌کند.

### ۱.۲ — دامنه

- استقرار در محیط‌های مختلف
- پیکربندی محیط
- مانیتورینگ و observability
- پشتیبان‌گیری و بازیابی
- پاسخ به حوادث
- نگهداری روزانه
- به‌روزرسانی و release

### ۱.۳ — مرجع

این سند مبتنی بر:
- System Architecture v1.0
- Technical Stack Selection v1.0
- Testing & QA Strategy v1.0

---

## ۲. محیط‌های استقرار

### ۲.۱ — محیط‌های اصلی

| محیط | هدف | داده | دسترسی |
|---|---|---|---|
| **Development** | توسعه و تست محلی | mock + local DB | توسعه‌دهندگان |
| **Staging** | تست پیش از production | anonymized-like | تیم QA |
| **Production** | محیط واقعی | داده واقعی کاربران | کاربران |

### ۲.۲ — مشخصات هر محیط

#### Development

| مورد | توضیح |
|---|---|
| **Compute** | Local machine یا Docker |
| **Database** | PostgreSQL local یا Docker |
| **Cache** | Redis local یا Docker |
| **Storage** | Local filesystem |
| **Monitoring** | Console logs |
| **CI** | GitHub Actions (on PR) |

#### Staging

| مورد | توضیح |
|---|---|
| **Compute** | Single VPS یا Docker |
| **Database** | PostgreSQL (managed یا self-hosted) |
| **Cache** | Redis |
| **Storage** | MinIO یا S3 |
| **Monitoring** | Prometheus + Grafana + Sentry |
| **CI** | GitHub Actions (auto-deploy from staging branch) |

#### Production

| مورد | توضیح |
|---|---|
| **Compute** | Multiple instances (Docker Swarm یا Kubernetes) |
| **Database** | PostgreSQL managed (RDS، Cloud SQL) یا self-hosted HA |
| **Cache** | Redis (managed یا self-hosted) |
| **Storage** | S3-compatible (AWS S3، Cloudflare R2) |
| **Monitoring** | Prometheus + Grafana + Loki + Sentry |
| **CI** | GitHub Actions (manual deploy from main branch) |

### ۲.۳ — استراتژی Branch

| Branch | محیط | رفتار |
|---|---|---|
| `feature/*` | Development | تست‌های محلی |
| `staging` | Staging | auto-deploy پس از merge |
| `main` | Production | manual deploy پس از تأیید |

---

## ۳. پیش‌نیازهای استقرار

### ۳.۱ — پیش‌نیازهای سخت‌افزاری

#### MVP (تا ۱۰۰۰ کاربر)

| منبع | حداقل | توصیه |
|---|---|---|
| **CPU** | 2 cores | 4 cores |
| **RAM** | 4 GB | 8 GB |
| **Disk** | 50 GB SSD | 100 GB SSD |
| **Network** | 100 Mbps | 1 Gbps |

#### فاز ۲ (تا ۱۰٬۰۰۰ کاربر)

| منبع | حداقل | توصیه |
|---|---|---|
| **API Server** | 2 × 2 cores | 2 × 4 cores |
| **Database** | 4 cores، 8 GB RAM | 8 cores، 16 GB RAM |
| **Redis** | 1 GB | 2 GB |
| **Storage** | 500 GB | 1 TB |

### ۳.۲ — پیش‌نیازهای نرم‌افزاری

| نرم‌افزار | نسخه |
|---|---|
| **Docker** | 24+ |
| **Docker Compose** | 2.20+ |
| **Node.js** | 20 LTS |
| **PostgreSQL** | 16 |
| **Redis** | 7 |
| **Nginx** (reverse proxy) | 1.24+ |
| **Certbot** (Let's Encrypt) | latest |

### ۳.۳ — پیش‌نیازهای امنیتی

| مورد | توضیح |
|---|---|
| **SSL Certificate** | Let's Encrypt یا تجاری |
| **Firewall** | UFW یا iptables |
| **SSH Key** | احراز هویت با کلید |
| **Non-root User** | اجرای سرویس‌ها با non-root |
| **Fail2ban** | برای SSH protection |

---

## ۴. راهنمای استقرار MVP

### ۴.۱ — استقرار با Docker Compose

#### مرحله ۱: آماده‌سازی سرور

```bash
# به‌روزرسانی سیستم
sudo apt update && sudo apt upgrade -y

# نصب Docker
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh

# نصب Docker Compose
sudo apt install docker-compose-plugin -y

# نصب ابزارهای ضروری
sudo apt install git curl wget ufw fail2ban -y
```

#### مرحله ۲: پیکربندی فایروال

```bash
# پیکربندی UFW
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp    # SSH
sudo ufw allow 80/tcp   # HTTP
sudo ufw allow 443/tcp  # HTTPS
sudo ufw enable
```

#### مرحله ۳: کلون کردن پروژه

```bash
git clone https://github.com/d3l4var/yadavar.git
cd yadavar
```

#### مرحله ۴: پیکربندی Environment

```bash
cp .env.example .env
nano .env
```

**نمونه `.env`:**

```env
# Database
DATABASE_URL=postgresql://yadavar:strongpassword@db:5432/yadavar
POSTGRES_DB=yadavar
POSTGRES_USER=yadavar
POSTGRES_PASSWORD=strongpassword

# Redis
REDIS_URL=redis://redis:6379

# JWT
JWT_SECRET=your-super-secret-jwt-key-min-32-chars
JWT_EXPIRES_IN=1h
JWT_REFRESH_EXPIRES_IN=30d

# App
NODE_ENV=production
PORT=3000
API_URL=https://api.yadavar.app
WEB_URL=https://yadavar.app

# Storage (S3-compatible)
S3_ENDPOINT=http://minio:9000
S3_ACCESS_KEY=minio-access-key
S3_SECRET_KEY=minio-secret-key
S3_BUCKET=yadavar

# Sentry
SENTRY_DSN=https://...@sentry.io/...
```

#### مرحله ۵: Build و اجرا

```bash
# Build images
docker compose build

# Run migrations
docker compose run --rm api npx prisma migrate deploy

# Seed data (initial setup)
docker compose run --rm api npm run db:seed

# Start all services
docker compose up -d

# Check status
docker compose ps
```

#### مرحله ۶: پیکربندی Reverse Proxy (Nginx)

```nginx
# /etc/nginx/sites-available/yadavar
server {
    listen 80;
    server_name api.yadavar.app;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/yadavar /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx

# SSL Certificate
sudo certbot --nginx -d api.yadavar.app
```

### ۴.۲ — Verify Deployment

```bash
# Health check
curl https://api.yadavar.app/health

# Expected response:
# {"status":"ok","timestamp":"...","version":"1.0.0"}
```

---

## ۵. پیکربندی محیط

### ۵.۱ — متغیرهای Environment

#### 필دی

| متغیر | توضیح |
|---|---|
| `DATABASE_URL` | اتصال PostgreSQL |
| `REDIS_URL` | اتصال Redis |
| `JWT_SECRET` | کلید JWT (حداقل ۳۲ کاراکتر) |
| `NODE_ENV` | `production` یا `staging` |
| `PORT` | پورت API |

#### اختیاری

| متغیر | توضیح |
|---|---|
| `SENTRY_DSN` | ارسال خطاها به Sentry |
| `S3_ENDPOINT` | S3-compatible endpoint |
| `S3_BUCKET` | نام bucket |
| `LOG_LEVEL` | `error`، `warn`، `info`، `debug` |

### ۵.۲ — پیکربندی Database

#### PostgreSQL Settings

```postgresql
# postgresql.conf (key settings)
max_connections = 100
shared_buffers = 1GB  # 25% of RAM
effective_cache_size = 2GB  # 50% of RAM
work_mem = 4MB
maintenance_work_mem = 64MB
```

#### Redis Settings

```conf
# redis.conf
maxmemory 512mb
maxmemory-policy allkeys-lru
appendonly yes
appendfsync everysec
```

### ۵.۳ — پیکربندی Nginx

```nginx
# nginx.conf
worker_processes auto;
events {
    worker_connections 1024;
}

http {
    gzip on;
    gzip_types text/plain application/json application/javascript text/css;
    client_max_body_size 50M;  # For file uploads
    
    # Rate limiting
    limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;
    
    upstream api_backend {
        server 127.0.0.1:3000;
    }
    
    server {
        listen 443 ssl http2;
        server_name api.yadavar.app;
        
        ssl_certificate /etc/letsencrypt/live/api.yadavar.app/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/api.yadavar.app/privkey.pem;
        ssl_protocols TLSv1.2 TLSv1.3;
        
        location /api/ {
            limit_req zone=api burst=20 nodelay;
            proxy_pass http://api_backend;
        }
        
        location /ws/ {
            proxy_pass http://api_backend;
            proxy_http_version 1.1;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection "upgrade";
        }
    }
}
```

---

## ۶. مانیتورینگ و Observability

### ۶.۱ — Stack مانیتورینگ

| ابزار | کاربرد |
|---|---|
| **Prometheus** | جمع‌آوری metrics |
| **Grafana** | داشبورد visualization |
| **Loki** | log aggregation |
| **Sentry** | error tracking |
| **Uptime monitoring** | external uptime |

### ۶.۲ — Metrics کلیدی

#### Application Metrics

| Metric | توضیح |
|---|---|
| `http_requests_total` | تعداد کل requests |
| `http_request_duration_seconds` | زمان response |
| `http_requests_in_progress` | requests فعال |
| `db_query_duration_seconds` | زمان query DB |
| `cache_hits_total` / `cache_misses_total` | cache rate |
| `planning_engine_change_sets_total` | تعداد Change Set‌ها |
| `quick_capture_total` | تعداد Quick Capture |

#### System Metrics

| Metric | توضیح |
|---|---|
| `process_cpu_seconds_total` | CPU usage |
| `process_resident_memory_bytes` | Memory usage |
| `nodejs_eventloop_lag_seconds` | Event loop lag |
| `nodejs_active_handles_total` | Active handles |

#### Business Metrics

| Metric | توضیح |
|---|---|
| `active_users_daily` | کاربران فعال روزانه |
| `tasks_created_total` | تسک‌های ایجادشده |
| `tasks_completed_total` | تسک‌های تکمیل‌شده |
| `notes_created_total` | یادداشت‌های ایجادشده |
| `change_set_approval_rate` | نرخ تأیید Change Set |

### ۶.۳ — Dashboards

#### داشبورد Overview

| پنل | توضیح |
|---|---|
| **Request Rate** | requests/sec |
| **Error Rate** | % خطا |
| **Response Time** | p50، p95، p99 |
| **Active Users** | کاربران فعال |
| **System Health** | CPU، Memory، Disk |

#### داشبورد API

| پنل | توضیح |
|---|---|
| **Endpoint Performance** | هر endpoint |
| **Slow Queries** | DB query‌های کند |
| **Cache Hit Rate** | % cache hits |
| **Rate Limit Hits** | تعداد 429 |

#### داشبورد Business

| پنل | توضیح |
|---|---|
| **Task Completion** | نرخ تکمیل تسک |
| **Plan Recovery** | نرخ بازیابی برنامه |
| **Capture Rate** | نرخ Quick Capture |
| **Change Set Approval** | نرخ تأیید |

### ۶.۴ — Alerting Rules

| Alert | شرط | شدت |
|---|---|---|
| **High Error Rate** | error rate > ۵% | Critical |
| **High Latency** | p95 > ۵۰۰ms | Warning |
| **DB Connection Pool** | pool > ۸۰% | Warning |
| **Memory Usage** | > ۸۵% | Warning |
| **Disk Space** | < ۱۰% free | Critical |
| **Service Down** | health check fail | Critical |

### ۶.۵ — Log Management

#### Levels

| Level | استفاده |
|---|---|
| **ERROR** | خطاهای بحرانی |
| **WARN** | هشدارها |
| **INFO** | اطلاعات عملیاتی |
| **DEBUG** | فقط development |

#### قاعده لاگ

> **لاگ‌ها نباید داده‌های حساس کاربر (رمز، token، محتوای یادداشت) را شامل شوند.**

#### نمونه لاگ ساختاریافته

```json
{
  "timestamp": "2026-12-09T10:30:00Z",
  "level": "info",
  "service": "api",
  "module": "tasks",
  "action": "create",
  "userId": "uuid",
  "entityId": "uuid",
  "duration_ms": 45,
  "metadata": { ... }
}
```

---

## ۷. پشتیبان‌گیری و بازیابی

### ۷.۱ — استراتژی پشتیبان‌گیری

#### Database

| نوع | فرکانس | مدت نگهداری |
|---|---|---|
| **Full Backup** | روزانه | ۳۰ روز |
| **Incremental** | ساعتی | ۷ روز |
| **WAL Archive** | مداوم | ۷ روز |
| **Monthly Snapshot** | ماهانه | ۱۲ ماه |

#### File Storage

| نوع | فرکانس | مدت نگهداری |
|---|---|---|
| **S3 Sync** | روزانه | ۳۰ روز |
| **Cross-Region Replication** | real-time | (در صورت استفاده از S3) |

### ۷.۲ — اسکریپت پشتیبان‌گیری

```bash
#!/bin/bash
# scripts/backup-db.sh

BACKUP_DIR="/backups/postgres"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="$BACKUP_DIR/yadavar_$TIMESTAMP.sql.gz"

# Create backup
pg_dump $DATABASE_URL | gzip > $BACKUP_FILE

# Upload to S3
aws s3 cp $BACKUP_FILE s3://yadavar-backups/postgres/

# Cleanup old backups (keep 30 days)
find $BACKUP_DIR -name "yadavar_*.sql.gz" -mtime +30 -delete

# Log
echo "[$(date)] Backup completed: $BACKUP_FILE" >> /var/log/yadavar-backup.log
```

### ۷.۳ — Cron Job

```bash
# /etc/cron.d/yadavar-backup
0 2 * * * yadavar /opt/yadavar/scripts/backup-db.sh
0 3 * * 0 yadavar /opt/yadavar/scripts/backup-weekly.sh
```

### ۷.۴ — بازیابی

#### Database Restore

```bash
# Stop API
docker compose stop api

# Restore from backup
gunzip -c /backups/postgres/yadavar_20261209_020000.sql.gz | psql $DATABASE_URL

# Run migrations (if needed)
docker compose run --rm api npx prisma migrate deploy

# Start API
docker compose start api
```

#### File Storage Restore

```bash
# Restore from S3
aws s3 sync s3://yadavar-backups/files/ /data/files/
```

### ۷.۵ — تست بازیابی

> **قاعده:** پشتیبان‌گیری باید ماهی یک‌بار تست بازیابی شود.

```bash
# Restore test
./scripts/test-restore.sh

# Verify data integrity
./scripts/verify-backup.sh
```

---

## ۸. پاسخ به حوادث

### ۸.۱ — سطوح حادثه

| سطح | توضیح | زمان پاسخ |
|---|---|---|
| **P0 (Critical)** | سرویس کاملاً down | < ۱۵ دقیقه |
| **P1 (High)** | بخش بزرگی از سرویس down | < ۳۰ دقیقه |
| **P2 (Medium)** | عملکرد کاهش‌یافته | < ۲ ساعت |
| **P3 (Low)** | مشکل جزئی | < ۲۴ ساعت |

### ۸.۲ — فرآیند پاسخ

```
Detection
    ↓
Triage (severity assignment)
    ↓
Notification (team alert)
    ↓
Investigation (root cause)
    ↓
Mitigation (temporary fix)
    ↓
Resolution (permanent fix)
    ↓
Post-mortem (learning)
```

### ۸.۳ — Contact List

| نقش | روش تماس |
|---|---|
| **On-Call Engineer** | PagerDuty / phone |
| **Tech Lead** | phone |
| **Product Owner** | email / phone |
| **Security Officer** | phone (P0 security) |

### ۸.۴ — نمونه Incident Response

#### P0: API Down

```bash
# 1. Check status
docker compose ps
curl -f http://localhost:3000/health

# 2. Check logs
docker compose logs api --tail 100

# 3. Check DB connection
docker compose exec db psql -U yadavar -c "SELECT 1"

# 4. Check Redis
docker compose exec redis redis-cli ping

# 5. Restart if needed
docker compose restart api

# 6. Verify
curl -f https://api.yadavar.app/health
```

### ۸.۵ — Post-Mortem

پس از هر حادثه P0/P1:

- **Timeline:** چرخه حادثه
- **Root Cause:** علت اصلی
- **Impact:** اثر بر کاربران
- **Action Items:** اقدامات برای جلوگیری از تکرار
- **Lessons Learned:** درس‌ها

---

## ۹. نگهداری روزانه

### ۹.۱ — کارهای روزانه

| کار | زمان | توضیح |
|---|---|---|
| **بررسی Health** | صبح | بررسی health endpoints |
| **بررسی Backups** | صبح | تأیید backup موفق |
| **بررسی Errors** | صبح | بررسی Sentry برای خطاهای جدید |
| **بررسی Performance** | ظهر | بررسی dashboard عملکرد |
| **برریق Alerts** | مداوم | پاسخ به alerts |

### ۹.۲ — کارهای هفتگی

| کار | روز | توضیح |
|---|---|---|
| **Security Update** | دوشنبه | npm audit + dependency update |
| **DB Maintenance** | شنبه | VACUUM، ANALYZE |
| **Log Review** | جمعه | بررسی الگوهای خطا |
| **Capacity Planning** | شنبه | بررسی رشد داده |

### ۹.۳ — کارهای ماهانه

| کار | توضیح |
|---|---|
| **Security Audit** | اسکن کامل امنیتی |
| **Backup Restore Test** | تست بازیابی |
| **Performance Review** | تحلیل عملکرد ماهانه |
| **Dependency Update** | به‌روزرسانی وابستگی‌ها |
| **SSL Renewal** | تمدید گواهی SSL (در صورت نیاز) |

### ۹.۴ — Database Maintenance

```bash
# هفتگی: VACUUM و ANALYZE
docker compose exec db psql -U yadavar -c "VACUUM ANALYZE;"

# ماهانه: REINDEX (در صورت نیاز)
docker compose exec db psql -U yadavar -c "REINDEX DATABASE yadavar;"

# بررسی اندازه جداول
docker compose exec db psql -U yadavar -c "
  SELECT schemaname, tablename, pg_size_pretty(pg_total_relation_size('"'||schemaname||'.'||tablename||'"')) as size
  FROM pg_tables
  WHERE schemaname = 'public'
  ORDER BY pg_total_relation_size('"'||schemaname||'.'||tablename||'"') DESC;
"
```

---

## ۱۰. به‌روزرسانی و Release

### ۱۰.۱ — استراتژی Release

| نوع | فرکانس | روش |
|---|---|---|
| **Patch** | هفتگی | auto-deploy to staging، manual to production |
| **Minor** | ماهانه | manual deploy با تأیید |
| **Major** | فصلی | manual deploy با migration |

### ۱۰.۲ — Release Process

#### مرحله ۱: آماده‌سازی

```bash
# Create release branch
git checkout -b release/v1.1.0

# Update version
npm version minor  # یا patch / major

# Update CHANGELOG
nano CHANGELOG.md

# Commit
git commit -am "chore: prepare release v1.1.0"
```

#### مرحله ۲: تست در Staging

```bash
# Merge to staging
git checkout staging
git merge release/v1.1.0
git push origin staging

# Auto-deploy to staging (via GitHub Actions)

# Run smoke tests
./scripts/smoke-test-staging.sh
```

#### مرحله ۳: Deploy به Production

```bash
# Merge to main
git checkout main
git merge release/v1.1.0
git push origin main

# Manual deploy (via GitHub Actions manual trigger)

# Verify production
./scripts/smoke-test-production.sh
```

#### مرحله ۴: Post-Deploy

```bash
# Monitor for 1 hour
./scripts/monitor-post-deploy.sh

# Notify users (if needed)
```

### ۱۰.۳ — Rollback Strategy

> **قاعده:** هر deploy باید قابل rollback باشد.

#### Database Migration Rollback

```bash
# Prisma supports rollback
npx prisma migrate resolve --rolled-back <migration_name>
```

#### Application Rollback

```bash
# Rollback to previous image
docker compose down
docker tag yadavar-api:previous yadavar-api:latest
docker compose up -d
```

### ۱۰.۴ — Blue-Green Deployment (فاز ۲)

برای zero-downtime deploy.

---

## ۱۱. مقیاس‌پذیری

### ۱۱.۱ — استراتژی مقیاس‌پذیری

| سطح | راهکار |
|---|---|
| **Vertical Scaling** | افزایش منابع سرور |
| **Horizontal Scaling** | افزودن نمونه API |
| **Database Scaling** | read replicas |
| **Cache Scaling** | Redis cluster |
| **CDN** | برای static assets |

### ۱۱.۲ — مقیاس‌پذیری API

```yaml
# docker-compose.scale.yml
services:
  api:
    deploy:
      replicas: 3
      resources:
        limits:
          cpus: '2'
          memory: 1G
  
  nginx:
    image: nginx:1.24
    volumes:
      - ./nginx.load-balancer.conf:/etc/nginx/nginx.conf
    depends_on:
      - api
    ports:
      - "80:80"
      - "443:443"
```

### ۱۱.۳ — Load Balancer Nginx

```nginx
# nginx.load-balancer.conf
upstream api_backend {
    least_conn;
    server api-1:3000;
    server api-2:3000;
    server api-3:3000;
}
```

### ۱۱.۴ — Database Scaling

#### Read Replicas (فاز ۲)

```env
# .env
DATABASE_PRIMARY_URL=postgresql://...
DATABASE_REPLICA_URL=postgresql://...
```

#### Connection Pooling

```env
# PgBouncer
DATABASE_URL=postgresql://pgbouncer:5432/yadavar
```

---

## ۱۲. امنیت در بهره‌برداری

### ۱۲.۱ — اقدامات امنیتی

| اقدام | فرکانس |
|---|---|
| **Security Scan** | هفتگی |
| **Dependency Audit** | هفتگی |
| **SSL Renewal** | ماهانه (auto) |
| **Penetration Testing** | فصلی |
| **Access Review** | ماهانه |
| **Log Audit** | هفتگی |

### ۱۲.۲ — مدیریت Secret‌ها

| روش | توضیح |
|---|---|
| **Environment Variables** | برای تنظیمات |
| **Docker Secrets** | برای sensitive data |
| **Vault** (فاز ۲) | برای مدیریت متمرکز |
| **آیا در Git قرار می‌گیرد؟** | خیر، هرگز |

### ۱۲.۳ — Access Control

| نقش | دسترسی |
|---|---|
| **Developer** | Read access to logs |
| **DevOps** | Full access to infrastructure |
| **On-Call** | SSH + deploy access |
| **Auditor** | Read access to audit logs |

---

## ۱۳. عیب‌یابی

### ۱۳.۱ — ابزارهای عیب‌یابی

| ابزار | کاربرد |
|---|---|
| **Docker logs** | `docker compose logs` |
| **Prisma Studio** | بررسی DB |
| **Redis Insight** | بررسی Redis |
| **Grafana** | بررسی metrics |
| **Sentry** | بررسی خطاها |
| **Kibana/Loki** | جست‌وجوی لاگ |

### ۱۳.۲ — فرآیند عیب‌یابی

```
Report Issue
    ↓
Reproduce
    ↓
Check Logs
    ↓
Check Metrics
    ↓
Check Recent Changes
    ↓
Identify Root Cause
    ↓
Fix or Workaround
    ↓
Document
```

### ۱۳.۳ — Common Issues

#### API Slow

```bash
# Check response time
curl -w "@curl-format.txt" -o /dev/null -s https://api.yadavar.app/api/v1/tasks

# Check DB query time
docker compose exec db psql -U yadavar -c "SELECT * FROM pg_stat_activity WHERE state = 'active';"

# Check Redis
docker compose exec redis redis-cli --latency
```

#### High Memory Usage

```bash
# Check container stats
docker compose stats

# Check Node.js memory
docker compose exec api node --inspect=0.0.0.0:9229
```

#### Database Connection Pool Exhausted

```bash
# Check active connections
docker compose exec db psql -U yadavar -c "SELECT count(*) FROM pg_stat_activity;"

# Check max_connections
docker compose exec db psql -U yadavar -c "SHOW max_connections;"
```

---

## ۱۴. نقشه راه بهره‌برداری

### ۱۴.۱ — فازبندی بهره‌برداری

| فاز | محدوده |
|---|---|
| **MVP** | Single server، Docker Compose |
| **فاز ۲** | Horizontal scaling، read replicas |
| **فاز ۳** | Kubernetes، multi-region |
| **فاز ۴** | Multi-tenant، advanced scaling |

### ۱۴.۲ — معیارهای ارتقا

| معیار | هدف برای فاز بعد |
|---|---|
| **کاربران فعال** | > ۱۰۰۰ برای فاز ۲ |
| **Uptime** | ۹۹.۵%+ |
| **Error Rate** | < ۱% |
| **P95 Latency** | < ۲۰۰ms |

### ۱۴.۳ — تصمیم‌های به تعویق‌افتاده

| موضوع | زمان |
|---|---|
| **Kubernetes** | فاز ۳ |
| **Multi-region** | فاز ۳ |
| **Service Mesh** | فاز ۴ |
| **Chaos Engineering** | فاز ۴ |

---

## ۱۵. تاریخچه نسخه‌ها

| نسخه | تاریخ | تغییرات |
|---|---|---|
| 1.0 | ۲۰۲۶-۱۲-۰۹ | تدوین اولیه Runbook و Deployment Guide |

---

## ۱۶. ارجاعات

### اسناد مرجع

- **System Architecture v1.0** — معماری و سرویس‌ها
- **Technical Stack Selection v1.0** — تکنولوژی‌ها
- **Testing & QA Strategy v1.0** — استراتژی تست
- **API Specification v1.0** — API و health endpoints

### مستندات تکنولوژی‌ها

- [Docker](https://docs.docker.com/)
- [PostgreSQL](https://www.postgresql.org/docs/)
- [Redis](https://redis.io/docs/)
- [Nginx](https://nginx.org/en/docs/)
- [Let's Encrypt](https://letsencrypt.org/docs/)
- [Prometheus](https://prometheus.io/docs/)
- [Grafana](https://grafana.com/docs/)
- [Sentry](https://docs.sentry.io/)

### اسناد مرتبط

- **Feature Specifications v1.0** (06_FEATURE_SPECIFICATIONS)
- **Security Architecture v1.0** (04_ARCHITECTURE)

---

*این سند به‌عنوان مرجع رسمی Runbook و Deployment یادآور شناخته می‌شود. تمام عملیات بهره‌برداری باید با این سند هم‌راستا باشد.*
