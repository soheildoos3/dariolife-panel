# DARIO ERP

سامانه یکپارچه مدیریت عملیات داریو: کاتالوگ و تنوع محصول، موجودی و انبار، ورود و خروج، انتقال و شمارش، کنترل کیفیت، فروش و مرجوعی، گارانتی، کارهای مستقل خیاطی، حسابداری، خزانه و منابع انسانی.

## اجزای پروژه

| مسیر | کاربرد |
|---|---|
| `backend/` | API مبتنی بر FastAPI، PostgreSQL، SQLAlchemy و Alembic |
| `dario-panel/` | پنل مدیریتی React، TypeScript و Vite |
| `dario-warranty/` | رابط عمومی استعلام و فعال‌سازی گارانتی و QR |
| `docs/` | دو سیاست عملیاتی مرجع برای فروش و انبار |
| `.github/workflows/ci.yml` | بررسی خودکار کد، تست Backend و Build دو Frontend |
| `docker-compose.yml` | اجرای PostgreSQL، API، پنل و صفحه گارانتی |

منطق موجودی، مجوزها و عملیات مالی در Backend مرجع نهایی است؛ کنترل‌های رابط کاربری به‌تنهایی جایگزین اعتبارسنجی سرور نیستند.

## اجرای کامل با Docker

پیش‌نیاز: Docker Engine و Docker Compose v2.

1. از ریشه پروژه فایل تنظیمات محلی را بسازید:

   ```bash
   cp .env.example .env
   ```

   در Windows می‌توانید فایل `.env.example` را کپی و نام نسخه کپی را `.env` بگذارید.

2. برای هر سه رمز اصلی، مقدار تصادفی و مستقل تولید کنید. نمونه Linux/macOS:

   ```bash
   openssl rand -hex 32
   ```

   خروجی‌ها را به‌ترتیب در `POSTGRES_PASSWORD`، `JWT_SECRET_KEY` و `WARRANTY_ACTIVATION_SECRET` قرار دهید. برای `BOOTSTRAP_TOKEN` نیز یک مقدار تصادفی مستقل حداقل ۳۲ کاراکتری قرار دهید. رمز PostgreSQL باید hex یا URL-safe باشد.

3. برای اجرای محلی با HTTP روی localhost، مقادیر نمونه `DEBUG=true` و `COOKIE_SECURE=false` مناسب‌اند. سپس اجرا کنید:

   ```bash
   docker compose up -d --build
   docker compose ps
   ```

4. آدرس‌ها:
   - پنل: `http://localhost:8080`
   - استعلام گارانتی: `http://localhost:5174`
   - سلامت API: `http://localhost:8080/api/health`

   Nginx پنل و صفحه گارانتی، مسیرهای `/api` و `/media` را به Backend هدایت می‌کند؛ بنابراین لازم نیست API یا PostgreSQL را مستقیماً روی اینترنت منتشر کنید. Reverse Proxy بیرونی باید Host و هدر `X-Forwarded-Proto` را حفظ/ارسال کند.
   پورت‌ها در حالت پیش‌فرض فقط روی localhost در دسترس‌اند. برای دسترسی LAN یا Reverse Proxy داخل یک کانتینر دیگر، `PANEL_BIND` و/یا `WARRANTY_BIND` را به `0.0.0.0` تغییر دهید و دسترسی را با Firewall محدود کنید؛ در این حالت Originهای مجاز را نیز در `CORS_ORIGINS` وارد کنید.

5. در اولین ورود، صفحه راه‌اندازی اولیه پنل را باز کنید و مقدار `BOOTSTRAP_TOKEN` را وارد کنید تا حساب مدیرکل ساخته شود. پس از ایجاد مدیرکل، مقدار `BOOTSTRAP_TOKEN` را در `.env` خالی کنید و سرویس API را بازسازی/راه‌اندازی مجدد کنید:

   ```bash
   docker compose up -d --force-recreate api
   ```

   این کار مسیر ایجاد مدیرکل جدید را می‌بندد.

### استقرار Production

- هر دو Frontend را پشت Reverse Proxy دارای HTTPS قرار دهید؛ پورت‌های داخلی Docker را مستقیم در اینترنت منتشر نکنید.
- در `.env` مقدار `DEBUG=false` و `COOKIE_SECURE=true` باشد.
- `CORS_ORIGINS` را فقط به Originهای دقیق پنل و صفحه گارانتی محدود کنید؛ بدون اسلش انتهایی.
- `PANEL_BASE_URL` و `WARRANTY_BASE_URL` را با دامنه‌های واقعی HTTPS تنظیم کنید. `WARRANTY_BASE_URL` باید به صفحه عمومی گارانتی ختم شود، مانند `https://warranty.example.com/warranty`.
- `POSTGRES_PASSWORD`، `JWT_SECRET_KEY`، `WARRANTY_ACTIVATION_SECRET` و `BOOTSTRAP_TOKEN` باید مستقل، تصادفی و محرمانه باشند. پس از راه‌اندازی اولیه، `BOOTSTRAP_TOKEN` را خالی کنید.
- بعد از تغییر متغیرهای `VITE_*` باید Frontend مربوطه دوباره Build شود؛ این متغیرها هنگام Build در فایل‌های استاتیک قرار می‌گیرند.

### مسیر QR و استعلام گارانتی

- مسیر ثابت چاپ‌شده روی QR به شکل `/q/{serial}` است و باید در Reverse Proxy به API منتقل شود؛ تنظیم این مسیر در Nginx هر دو سرویس `panel` و `warranty` انجام شده است.
- وقتی مقصد گارانتی روی مقدار محلی پیش‌فرض باشد، مسیر `/warranty/{serial}` روی دامنه پنل به سرویس عمومی `warranty` هدایت می‌شود؛ مسیر قدیمی `/product/{serial}` نیز برای سازگاری حفظ شده است.
- اگر Reverse Proxy دیگری جلوی Docker قرار دارد، مسیر `/q/` را بدون حذف prefix به API و مسیرهای `/warranty/` و `/product/` روی دامنه پنل را به سرویس عمومی گارانتی منتقل کنید. برای دامنه مستقل گارانتی، `/warranty/{serial}` باید به SPA گارانتی و `/q/{serial}` به API برسد.

## حذف ماژول تولید و مواد اولیه

ماژول عملیاتی تولید و مواد اولیه از پنل و Backend حذف شده است. Migration با شناسه `f8a1c2d3e4b5` جداول و داده‌های اختصاصی مواد، فرمول ساخت، دستور تولید، خرید مواد، سربار و دستمزد تولید را حذف می‌کند. پیش از اولین استقرار این نسخه، از PostgreSQL بکاپ کامل بگیرید؛ این Migration عمداً برگشت‌پذیر نیست.

سوابق مشترک حسابداری و ممیزی، موجودی کالاهای نهایی، سوابق کنترل کیفیت، کارهای مستقل خیاطی و بهای تمام‌شده هر واحد محصول حفظ می‌شوند. حساب‌های قدیمی مرتبط با مواد اولیه/سربار فقط در صورت نداشتن سند مالی حذف می‌شوند؛ در صورت وجود سابقه سند، غیرفعال باقی می‌مانند تا تاریخچه مالی مخدوش نشود.

## توسعه محلی بدون Docker

### Backend

```bash
cd backend
# از .env.example یک کپی با نام .env بسازید و DATABASE_URL و secretها را تنظیم کنید.
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python -m alembic current
python -m alembic heads
python -m alembic upgrade head
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### پنل اصلی

```bash
cd dario-panel
npm ci
npm run dev -- --host 127.0.0.1 --port 5173
```

### صفحه گارانتی

```bash
cd dario-warranty
npm ci
npm run dev -- --host 127.0.0.1 --port 5174
```

برای توسعه محلی، Vite از `VITE_BACKEND_TARGET` برای پراکسی `/api` و `/media` استفاده می‌کند. فایل‌های `.env.example` هر بخش را در صورت نیاز به `.env` کپی کنید.

## کنترل کیفیت قبل از انتشار

```bash
# Backend
cd backend
python -m compileall -q app migrations tests
python -m alembic heads
pytest -q

# Main panel
cd ../dario-panel
npm ci
npm run typecheck
npm run build

# Warranty app
cd ../dario-warranty
npm ci
npm run typecheck
npm run build
```

GitHub Actions همین بررسی‌ها را روی Push و Pull Request به شاخه‌های `main` و `master` اجرا می‌کند.

## عملیات Docker

```bash
# مشاهده وضعیت و لاگ‌ها
docker compose ps
docker compose logs -f api

# به‌روزرسانی بعد از دریافت نسخه جدید
docker compose up -d --build

# توقف سرویس‌ها (داده‌ها و Volumeها باقی می‌مانند)
docker compose down

# توقف و حذف Volumeها — فقط با تصمیم آگاهانه؛ تمام داده‌های محلی حذف می‌شوند
# docker compose down -v
```

### پشتیبان‌گیری

بکاپ PostgreSQL را خارج از Volume و ترجیحاً روی فضای امن دیگری نگه دارید:

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > dario-postgres.dump
```

رسانه‌های آپلودشده در Volume مستقل Compose (به‌صورت پیش‌فرض `dario-erp_dario_media`) قرار دارند و باید جداگانه پشتیبان‌گیری شوند. اگر نام پروژه را تغییر داده‌اید، نام Volume را با `docker volume ls` پیدا کنید. نمونه:

```bash
docker run --rm -v dario-erp_dario_media:/data:ro -v "$PWD":/backup alpine \
  tar -czf /backup/dario-media.tar.gz -C /data .
```

بکاپ را دوره‌ای بازیابی آزمایشی کنید. پیش از هر Migration یا ارتقای نسخه، بکاپ قابل‌بازیابی از دیتابیس و رسانه‌ها بگیرید. Migrationها هنگام شروع API در Docker اجرا می‌شوند؛ در محیط عملیاتی ابتدا نسخه جدید را روی محیط آزمایشی بررسی کنید.

#### بکاپ داخلی و بازیابی از پنل

در «تنظیمات سازمانی ← گزارش و پشتیبان» مدیر سیستم یا کاربران دارای مجوز می‌توانند بکاپ ZIP کامل (دیتابیس + رسانه‌ها) یا ZIP فقط دیتابیس تهیه کنند. هر دو ZIP از همان قسمت قابل درون‌ریزی هستند؛ فایل SQL خروجی برای pgAdmin است و از فرم پنل پذیرفته نمی‌شود.

برای اعطای دسترسی به نقش‌ها، در «نقش‌ها و دسترسی» این مجوزها را جداگانه فعال کنید:

- `system.backup.create`: تهیه و دانلود فایل‌های پشتیبان.
- `system.backup.restore`: جایگزینی دیتابیس از یک فایل ZIP معتبر.

بازیابی، تمام ردیف‌های فعلی جداول برنامه را با snapshot انتخاب‌شده جایگزین می‌کند و فقط وقتی انجام می‌شود که نسخه Migration و ساختار دیتابیس با بکاپ دقیقاً سازگار باشند. عملیات با تأیید صریح انجام می‌شود، نشست همه کاربران باطل می‌شود و همه باید دوباره وارد شوند. قبل از اجرا، بکاپ فعلی را جداگانه دانلود و خارج از سرور نگهداری کنید. ZIP فقط دیتابیس، رسانه‌های فعلی را تغییر نمی‌دهد؛ ZIP کامل فایل‌های رسانه‌ای موجود در بکاپ را اضافه می‌کند و اگر فایل هم‌نام با محتوای متفاوت در مقصد باشد، بازیابی را متوقف می‌کند.

## Git و حفاظت از اطلاعات

```bash
git init
git add .
git status --short   # پیش از Commit بررسی کنید .env یا بکاپ وارد نشده باشد
git commit -m "Prepare DARIO ERP release"
```

فایل `.gitignore` تنظیمات محرمانه، محیط‌های مجازی، وابستگی‌ها، خروجی Build، فایل‌های موقت، دیتابیس و رسانه‌ها را کنار می‌گذارد. فایل `.env` را هرگز Commit نکنید. اگر رمز یا کلیدی قبلاً در مخزن عمومی قرار گرفته است، حذف فایل به‌تنهایی کافی نیست؛ کلیدها را تعویض کنید.

## نکات داده و سازگاری

- داده‌های PostgreSQL و رسانه‌های آپلودشده خارج از سورس کد و در Volumeهای Docker نگهداری می‌شوند.
- این نسخه برای قابلیت نمایش موجودی محصول در کاتالوگ از موجودی ثبت‌شده در جدول Stock استفاده می‌کند و تمام تنوع‌های محصول را در سطح انبار جمع می‌زند؛ قفسه و محل داخلی در این خلاصه نمایش داده نمی‌شوند.
- این تغییر موجودی و URL تصویر به ستون/ساختار جدید دیتابیس نیاز ندارد؛ Migration جدیدی برای آن‌ها اضافه نشده است.
- لینک تصویر خارجی فقط ذخیره می‌شود و خود سرور تصویر را کپی نمی‌کند. لینک باید عمومی و مستقیم باشد و میزبان تصویر باید نمایش از دامنه برنامه را مجاز کند.
- فایل‌های سیاستی موجود در `docs/` مرجع قواعد عملیاتی‌اند و نباید بدون بررسی اثرشان بر فرآیندهای فروش و انبار حذف یا تغییر داده شوند.
