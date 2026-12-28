# یادداشت‌های فنی نسخه‌های پیشین

این پوشه سوابق توسعه را هم نگه می‌دارد. شماره‌های قدیمی، نتیجهٔ آزمون‌های قبلی و مسیر فایل‌های محلی به همان زمان مربوط‌اند. برای نصب امروز از [راهنمای شروع](../docs/start.md#fa) و برای بررسی نسخه از [تغییرات](../CHANGELOG.md) استفاده کنید.

> مسیرهای خروجی ساخت، شواهد آزمون و پیوست‌های تاریخی این سند به فایل‌های محلی اشاره دارند. برای نسخهٔ سورس، [راهنمای اجرای محلی](../docs/local.fa.md) و [معرفی تصویری](../docs/walkthrough.md) را ببینید.

[تغییرات محلی پس از نسخهٔ ۱۷۲](NEXT-LOCAL.fa.md)

[راهنمای امکانات، محدودیت‌ها و آزمون بستهٔ ۶۹ ردیفی](ROADMAP-69.fa.md)

[راهنمای تغییرات محلی پس از نسخهٔ ۱۷۱](AFTER-171.fa.md)

[راهنمای آماده‌سازی انتشار و امکانات اختیاری](RELEASE-READINESS.fa.md)

## مسیر اصلی

**مدار target اصلی است.** سورس backend در [worker](src/worker.js)، [کنترل‌پلن](src/control-plane.js) و ماژول‌های هم‌پوشه است؛ UI و تست‌هایش در [ui-prototype](../ui-prototype/CONNECTED.fa.md) قرار دارند. workspace کامل، نه release به‌تنهایی، واحد بازسازی است. برای بازسازی، از ریشهٔ بستهٔ کامل سورس شروع کنید.

```bash
cd release
npm ci
npm run check
npm run release
npm run verify:package
```

Node >=22 و Python برای ZIP لازم‌اند؛ lockfile حفظ می‌شود. مرورگر آزمون پیش‌فرض Edge نصب‌شده است؛ برای مرورگر نصب‌شدهٔ دیگر `BROWSER_CHANNEL` تنظیم کنید. پورت 18744 باید برای fixture اختصاصی گیت آزاد باشد؛ در صورت اشغال، `MADAR_PREVIEW_ORIGIN=http://127.0.0.1:PORT` روی پورت آزاد تنظیم کنید، بدون توقف سرور دیگران. هیچ Secret واقعی لازم نیست و شبکهٔ دیتاسنتر در تست‌ها fixture است.

- [build](build.mjs): ساخت مدار در Worker (`dist/managedatacenter.mjs`)، TXT (`dist/managedatacenter.txt`) و entrypoint deploy (`dist/deploy/worker.mjs`)، بایت‌به‌بایت یکسان.
- اطلاعات build (`dist/build-info.json`): نسخه و hash سورس و Worker؛ بدون timestamp غیردeterministic در کد.
- `npm run build:legacy`: پنل قبلی فقط در dist/legacy؛ منسوخ و خارج از گیت انتشار. قابلیت‌های اختصاصی قدیمی خودکار به مدار منتقل نشده‌اند.
- `npm run verify:release`: build، typecheck backend/UI، تمام unit/contract و client tests، workerd/SQLite/KV، ترافیک، Edge و رگرسیون پایداری؛ ثبت exit code واقعی و hash log. هر شکست evidence معتبر را حذف می‌کند.
- `npm run test:matrix` پس از build، پنل را با پاسخ‌های محلی روی Chromium، Firefox و WebKit می‌آزماید. `BROWSER_ENGINES` انتخاب موتور و `MADAR_MATRIX_FLEET_SIZE` اندازهٔ دادهٔ آزمون کارایی را تعیین می‌کنند. CI هر سه موتور را اجرا می‌کند و هیچ اتصال‌دهندهٔ واقعی در این آزمون استفاده نمی‌شود.
- `npm run package:release`: فقط پس از گیت موفق همان سورس و artifact؛ تغییر یک ورودی، log یا خروجی، بسته‌بندی را متوقف می‌کند. شمار تست hardcode نیست.
- ZIP (`managedatacenter-release.zip`): ساختار کامل release و ui-prototype، lockfile، سورس، tests، configs، خروجی و evidence؛ بدون dependencies، backup و secret.
- manifest بسته (`PACKAGE-CONTENTS.json`)، شواهد دقیق تست (`artifact-verification.json`)، [گزارش نهایی](STABILITY-REPORT.fa.md).

## بازسازی بسته

ZIP را در پوشهٔ پاک استخراج کنید؛ وارد managedatacenter-release/release شوید و `npm ci && npm run release` اجرا کنید. hash Worker باید با `dist/build-info.json` و evidence بسته یکسان باشد. `npm run verify:package` استخراج امن و checksum تک‌تک entryها، نصب frozen، اجرای گیت کامل در extraction و تطابق hash Worker را بررسی می‌کند؛ پورت مستقل پیش‌فرض 18747 با `MADAR_REBUILD_ORIGIN` قابل‌تغییر است. ZIPِ تازه می‌تواند به‌دلیل زمان شواهد تست متفاوت باشد؛ Worker از سورس ثابت باید دقیقاً یکسان شود.

## فرمان‌های عملیاتی ربات

| فرمان | کاربرد |
|---|---|
| `/health` | وضعیت وب‌هوک، صف تلگرام، خطاهای دریافت و تحویل پاسخ، و اتصال حساب‌های ثبت‌شده |
| `/ops` و `/receipt شناسه‌حساب شناسه‌رسید` | رسیدهای اخیر و استعلام رسید دقیق با پیوند به پنل |
| `/find عبارت` | جست‌وجو با نام، IP، شناسه، حساب، منطقه یا نام کوتاه شخصی سرور |
| `/pin شناسه‌حساب شناسه‌سرور [نام کوتاه]`، `/unpin` و `/favorites` | ذخیره، حذف و مشاهدهٔ علاقه‌مندی شخصی |
| `/quiet 23:00 07:00` و `/quiet off` | نگه‌داشتن اعلان‌های عادی در ساعات سکوت تهران و ارسال خلاصه پس از آن. هشدار فوری در همان زمان ارسال می‌شود. |
| `/protect شناسه‌حساب شناسه‌سرور on\|off` | مدیر می‌تواند تغییرات سرورهای DigitalOcean و Linode را در ربات و پنل قفل کند. خواندن و استعلام ادامه دارد. |
| `/grant شناسه‌حساب شناسه‌تلگرام viewer\|operator\|off` | مدیر به یک حساب دسترسی مشاهده یا ثبت درخواست می‌دهد و می‌تواند آن را لغو کند. |
| `/accounts`، `/find شناسه‌حساب عبارت` و `/request شناسه‌حساب شناسه‌سرور reboot\|shutdown\|poweron` | مشاهده‌گر و اپراتور، در چت خصوصی، حساب‌های مجاز را می‌بینند. اپراتور می‌تواند درخواست ثبت کند. |
| `/requests` و `/requests شناسه‌درخواست` | مدیر صف درخواست‌ها را می‌بیند یا موردی را می‌بندد. اگر تصمیم به اجرا گرفت، از مسیر عادی عملیات استفاده می‌کند. |
| `/backup [شناسه‌حساب]` و `/cost [do\|linode\|aws]` | نمایش وضعیت بکاپ کنترل‌پلن یا هزینه و ترافیک هر حساب همراه با دوره، منبع و زمان داده |

اعلان بودجه پس از عبور از آستانه‌های ۸۰ و ۱۰۰ درصد سقف تنظیم‌شدهٔ مدیر ارسال می‌شود. هر آستانه در هر ماه یک بار اعلان دارد. اگر اولین گزارش از سقف گذشته باشد، همان اعلان سقف ارسال می‌شود.

در پایش دوره‌ای، ادامهٔ خطای احراز هویت یا مجوز پس از دست‌کم ۶ ساعت یادآوری می‌شود. خطاهای دیگر پس از سه دریافت ناموفق پیاپی هشدار می‌دهند و تا زمان برقراری اتصال با فاصلهٔ دست‌کم ۲۴ ساعت یادآوری می‌شوند.

## ایمنی و محدودیت‌ها

- **unknown** هرگز با گذشت زمان موفق یا قابل retry نمی‌شود؛ [recovery tests](test/recovery.test.mjs) و [alarm tests](test/recovery-alarm.test.mjs). `/ack` فقط پس از بررسی واقعی provider و operationId دقیق.
- دادهٔ legacy: [تست مهاجرت KV](test/legacy-kv.test.mjs)؛ watch حساس پاک می‌شود، audit به‌صورت یک‌بار تراکنشی منتقل می‌شود. نشست قدیمی نیازمند ورود دوباره است.
- [KV-BACKUP](KV-BACKUP.fa.md) صرفاً KV را پوشش می‌دهد؛ snapshot اتمیک یا backup کنترل‌پلن و سرورها نیست.
- [DEPLOY-EXISTING](DEPLOY-EXISTING.fa.md): قالب همچنان **چهار** placeholder دارد؛ history فعلی bindings/migrations باید حفظ شود. هیچ deploy در این کار انجام نمی‌شود.
- [ROLLBACK](ROLLBACK.fa.md): حذف namespace برای رفع خطا ممنوع؛ rollback واقعی آزموده نشده است.
- [یافته‌های تاریخی](FINDINGS.fa.md) و [چک‌لیست حساب واقعی](LIVE-CHECKLIST.fa.md)؛ نتایج قدیمی شاهد نسخهٔ فعلی نیستند.
- نرخ و اعتبار مالی conditional هستند؛ monitoring مصرف نهایی صورتحساب نیست. زمان‌بندی snapshot سرورهای ارائه‌دهنده تا آزمون بازگردانی غیرفعال است. پاک‌سازی ControlPlane از پیش‌نمایش و legal hold پشتیبانی می‌کند و رسیدهای unknown، قفل‌های زنده و audit را حفظ می‌کند.
- تحویل اعلان و intake دوام‌دار شد: هر warning رکورد delivery خودش را دارد (backoff نمایی با jitter و سقف تلاش؛ رد دائمی تلگرام dead-letter می‌شود، نه retry بی‌پایان)، و هر آپدیت وبهوک در یک ledger دوام‌دار ثبت و فقط پس از پایان handler done می‌شود؛ intake نیمه‌کاره برای بازبینی گزارش می‌شود و هرگز blind replay نمی‌شود.
- export دستی هر scope کنترل‌پلن صفحه‌به‌صفحه است. بکاپ زمان‌بندی‌شدهٔ اتمیک تا سقف ۴۰۰۰ کلید خام و ۸ MiB از JSON رکوردها را پوشش می‌دهد و از کپی اختیاری در باکت خصوصی R2 پشتیبانی می‌کند. restore فقط برای مدیر، same-origin و به‌صورت پیش‌فرض dry-run و create-only است. رسید دارای هشدار حل‌نشده بعد از بازگردانی همچنان قفل منبع را حفظ می‌کند. هدف RPO برابر ۲۴ ساعت است و وضعیت آخرین بکاپ معتبر در API و پنل مدیر گزارش می‌شود. [پشتیبان و بازگردانی](BACKUP-RESTORE.fa.md)
- آزمون حساب زنده، migration نصب موجود، restore، benchmark ظرفیت، audit کامل dependency و WCAG در این تحویل ادعا نمی‌شوند.

برای تست رابط محلی: `npm run build && npm run preview:local`؛ رمزهای صرفاً ساختگی local-admin / local-viewer، شبکهٔ واقعی دیتاسنتر مسدود است.
