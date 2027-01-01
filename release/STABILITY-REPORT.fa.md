# گزارش پایداری و تحویل — ۲۰۲۶-۱۰-۱۴

> مسیرهای خروجی ساخت، شواهد آزمون و پیوست‌های تاریخی این سند به فایل‌های محلی اشاره دارند. برای نسخهٔ سورس، [راهنمای اجرای محلی](../docs/local.fa.md) و [معرفی تصویری](../docs/walkthrough.md) را ببینید.

## دامنه و معیار پذیرش

این مرحله: رفع ۱۴ ایراد بازتولیدشدهٔ گزارش baseline و D01–D04 تحویل؛ یک build اصلی مدار؛ سورس کامل و lock/config/tests در ZIP؛ تست همان artifact با hash؛ بازسازی در پوشهٔ پاک. هیچ deploy یا تماس با حساب واقعی مجاز یا اجرا نشده است.

گزارش baseline در audit (`../audit/CURRENT-STATE-AND-ROADMAP.fa.md`) تاریخی است. موارد «ریسک» و «فیچر فاز E» با باگ قطعی یکی نیستند؛ ادعای رفع تمام پروژه یا production-ready نمی‌شود.

## اصلاحات

| شناسه | نتیجه و شاهد |
|---|---|
| R01 | principal یک‌بار، immutable و per-request؛ بدون fallback مدیر. تست revocation race و outage در [stability](test/stability.test.mjs). |
| R02 | storage missing/empty با corrupt/unavailable جدا؛ خطای 503 typed و حفظ آخرین inventory در UI. تست backend و [مرورگر پایداری](../ui-prototype/stability-browser-test.mjs). |
| R03/R07 | schema مشترک، object/length/size/query/method allowlist؛ 400/413/405/404 JSON و requestId؛ async handler داخل مرز خطا await می‌شود. |
| R04 | پاسخ mutation به‌تفکیک provider/endpoint اعتبارسنجی؛ پاسخ مبهم unknown و قفل replay؛ empty success فقط قرارداد مشخص. [contract](src/provider-contract.js)، [regression](test/stability-operations.test.mjs). |
| R05/R08 | ساخت accepted/failed/unknown + operationId و receipt پایدار؛ timeout به failed قطعی تبدیل نمی‌شود؛ safeToRetry فقط وقتی هیچ dispatch ثبت نشده است. batch عضوها و partial حفظ می‌شوند. |
| R06 | reserve attempt تراکنشی برای static failure و bootstrap؛ ۱۵ تلاش در ۵ دقیقه، Retry-After؛ credential معتبر تحت حملهٔ همان IP اجازه دارد. IP خام/رمز در throttle ذخیره نمی‌شود. |
| R10 | dedupe inventory بر scope حساب و منطقه؛ alias صریح؛ شناسهٔ یکسان در دو حساب متفاوت جدا می‌ماند. |
| R11 | policy رمز provisioning مشترک UI/backend، کنترل پیش از پاک‌کردن فرم؛ رفع قفل فقط با safeToRetry صریح و بدون unknown. |
| R12 | AWS nextToken باقیمانده پس از cap یعنی truncated؛ inventory ناقص کامل معرفی نمی‌شود؛ duplicate-name scan ناقص ساخت را متوقف می‌کند. |
| R13 | AWS enum مستند ENABLED/DISABLED و epoch seconds؛ totalReported جدا؛ disabled/expired از remaining حذف، status/expiry/currency نامعلوم → null؛ service/sharing همچنان conditional. |
| U01 | قیمت ماهانه/ساعتی منطقهٔ منتخب به‌جای base؛ region change بروزرسانی می‌شود. |
| U02 | drawer باز پس از refresh هم‌snapshot با جدول؛ منبع حذف‌شده drawer را می‌بندد. |
| D01–D03 | build اصلی مدار، legacy فقط dist/legacy؛ گیت تازه با hash source/artifact/log؛ manifest صریح بدون git ls-files یا شمار تاریخی؛ ZIP شامل UI sibling و collector untracked؛ workflow خودکار GitHub Actions (`.github/workflows/ci.yml`) برای build، تست و بازسازی بسته بدون deploy زنده. Git فقط release است؛ مهاجرت مخزن یا commit انجام نشده. |
| D04 | README جاری و سند/شواهد تاریخی برچسب‌گذاری؛ guide واحد monitoring اصلاح شده است. |
| R09 (Reconciliation فقط‌خواندنی) | پروب فقط‌خواندنی در `GET /api/operation` (`reconcileOperationReceipt`) برای تعیین نتیجهٔ رسیدها از روی شواهد مستقیم provider (DO action، وضعیت منبع Linode، 404 حذف، AWS DescribeSnapshots و آمادگی ساخت) بدون ارسال مجدد mutation؛ نمایش وضعیت و شواهد reconciliation همراه با دکمهٔ استعلام فقط‌خواندنی هم در صفحهٔ تاریخچهٔ عملیات و هم در کشوی جزئیات سرور؛ وضعیت `unknown` و قفل ایمنی منبع هرگز به‌طور خودکار آزاد نمی‌شود و فقط شواهد برای بازبینی اپراتور ثبت می‌گردد. |
| اعتبارنامهٔ AWS هر دیتاسنتر | از نسخهٔ 1.0.2 مدیر پس از ورود با تلگرام، کلیدها را در تنظیمات پنل ثبت می‌کند. برای تعویض کلید، مدار دسترسی و هویت حساب را بررسی می‌کند. کلید نامعتبر یا ناخوانا باعث توقف بررسی می‌شود. |
| پشتیبان‌گیری و بازگردانی ControlPlane | export صفحه‌به‌صفحه و key-sorted برای هر scope با redaction اعتبارنامه‌ها و حذف نشانگرهای زندهٔ `lease:`/`effect:`؛ restore فقط مدیر و same-origin، پیش‌فرض dry-run و create-only، رد کلید ناشناخته و هرگونه نوشتن اعتبارنامه/نشانگر زنده؛ بازگردانی قفل یک منبع دارای warning حل‌نشده را باز نمی‌کند و نشانگر را از روی رسید دوام‌دار بازمی‌سازد؛ هر apply یک ردیف `restore:` و یک رکورد audit می‌سازد. شاهد: [backup.test.mjs](test/backup.test.mjs)، drill واقعی روی workerd/SQLite در `runtime-results.json` (۲۲ رکورد قابل‌بازگردانی، export ۳ms، restore ۱۵ms، digest یکسان) و [BACKUP-RESTORE](BACKUP-RESTORE.fa.md). RPO عمداً عدد ثابت اعلام نمی‌شود. |
| فونت و عملیات تکمیلی وب‌پنل | فونت وزیرمتن (`Vazirmatn` نسخهٔ متغیر WOFF2) به‌صورت self-hosted و بدون فراخوانی شبکهٔ خارجی داخل باندل مدار و پنل نمونه تعبیه شد و تحت سیاست سخت‌گیرانهٔ CSP بارگذاری می‌شود. همچنین عملیات ساخت اسنپ‌شات (`snapshot`)، مشاهدهٔ لیست اسنپ‌شات‌ها (`snaps`)، روشن/خاموش کردن بکاپ خودکار (`enable_backups`/`disable_backups`)، تغییر سایز (`resize`)، نصب مجدد (`rebuild`)، تغییر نام (`rename`)، بازنشانی رمز (`password_reset`)، تاریخچهٔ پایدار عملیات سروری (`GET /api/operation`)، تأیید ایمن وضعیت `unknown` پس از استعلام Reconciliation (`POST /api/operation/ack`) و ساخت سرور با کلید عمومی SSH (`sshPublicKey`) به پنل متصل مدار اضافه شدند. |

## نتایج اجرا

گیت نهایی محلی شامل ۱۲۰ تست backend، ۱۷ client، ۲۶ سناریوی workerd و ۳۲ سناریوی Edge است؛ نتیجه و hash دقیق هر اجرا در evidence ثبت می‌شود. آخرین گیت بسته با همهٔ این بررسی‌ها پاس شد. تست‌های historical fixture اصلاح شدند چون AWS enum مستند ENABLED است (نه ACTIVE) و Linode power success طبق OpenAPI یک object خالی است (نه `{ok:true}`). تست outage اکنون پاسخ صریح AUTH_UNAVAILABLE/503 و نبود داده را assert می‌کند؛ این تغییر قرارداد، تضعیف fail-closed نیست.

وضعیت نهایی و شمار واقعی بررسی‌ها پس از اجرای گیت از evidence (`artifact-verification.json`) خوانده می‌شود؛ قبل از وجود evidence موفق، هیچ ادعای پاس همهٔ تحویل معتبر نیست. بازسازی ZIP باید hash Worker را دقیقاً حفظ کند؛ manifest (`PACKAGE-CONTENTS.json`) و بسته (`managedatacenter-release.zip`).

## عمداً باقی‌مانده

- R09: recoveryِ accepted بدون اثبات completion، unknown می‌ماند. اکنون reconciliation فقط‌خواندنی (`GET /api/operation`) شواهد provider را ثبت و رسیدهای `accepted` را در صورت اثبات قطعی به `succeeded`/`failed` مقید می‌کند، اما وضعیت `unknown` و قفل منبع هرگز به‌طور خودکار آزاد نمی‌شود (نیازمند بررسی اپراتور و `/ack` صریح است) تحویل اعلان اکنون bounded است (backoff نمایی با jitter، سقف تلاش و dead-letter برای رد دائمی) و intake وبهوک یک ledger دوام‌دار دارد که آپدیت نیمه‌کاره را بدون replay قابل بازبینی نگه می‌دارد ([delivery.test.mjs](test/delivery.test.mjs)). workflow حذف دیتاسنتر اکنون وضعیت ControlPlane آن اوشن را نیز پاک می‌کند: حذف اتصال از ربات (`del_dc_`) با op جدید `purge` نشانگرهای `lease:`/`effect:` حذف و هشدارهای درانتظار را به‌صورت dead-letter با دلیل `provider-removed` می‌بندد — فقط با تأیید صریح، فقط وقتی هویت حساب قابل حل است و هیچ اتصال هم‌scope دیگری باقی نمانده؛ نتیجه در audit ثبت می‌شود تا دیتاسنتر حذف‌شده دیگر نتواند پیام «نتیجهٔ نامعلوم» را از آلارم DO قدیمی بفرستد ([control-plane-purge.test.mjs](test/control-plane-purge.test.mjs)). delivery چندکاناله/outbox برای سایر کانال‌ها هنوز پیاده نشده است.
- برای چرخش کلید در تنظیمات پنل، [راهنمای انتقال AWS](AWS-SCOPE-MIGRATION.fa.md) را بررسی کنید. ابطال کلید قبلی در IAM و کنترل `AWS_ACCOUNT_ID` در سطح ورکر به عهدهٔ مدیر است.
- inventory/telemetry split، cron fairness، index/pending scan و benchmark/SLO باقی‌اند. janitor انقضایی ControlPlane (idempotency، deny، رمز یک‌بارمصرف، لینک بوت‌استرپ، throttle و رسیدهای terminal تأییدشدهٔ قدیمی) اضافه شد و با [retention.test.mjs](test/retention.test.mjs) و [runtime](test/runtime.mjs) تست می‌شود، اما pruning جامع audit و workflow حذف/backup را پوشش نمی‌دهد؛ speedup یا ظرفیت اندازه‌گیری‌نشده ادعا نمی‌شود.
- فاز E (RBAC/approval/MFA، SSH-key-first، history/chart، forecast و automation)، تصمیم محصول و acceptance مستقل می‌خواهد؛ این‌ها «رفع باگ» محسوب نمی‌شوند.
- آزمون حساب واقعی، permissions/provider پاسخ واقعی، restore داخل سرور (دادهٔ خود سرورها)، migration نصب موجود، مرورگرهای غیر Edge و dependency security audit انجام نشده‌اند. وضعیت خود ControlPlane اکنون export/restore با drill محلی و digest یکسان دارد ([BACKUP-RESTORE](BACKUP-RESTORE.fa.md))، اما RPO به دورهٔ export دستی وابسته است و پشتیبان زمان‌بندی‌شده وجود ندارد.
- مدار اکنون روشن/خاموش، راه‌اندازی مجدد، حذف، ساخت اسنپ‌شات، لیست اسنپ‌شات/بکاپ با روشن/خاموش‌کردن بکاپ خودکار، تغییر سایز، نصب مجدد، تغییر نام، ریست رمز، تاریخچهٔ پایدار عملیات با تأیید صریح و ساخت سرور با کلید SSH را در UI ارائه می‌دهد؛ قابلیت‌های اختصاصی دیگر legacy مانند restore از بکاپ، ساخت/attach والیوم از اسنپ‌شات و snapshot-to-volume هنوز parity ندارند؛ bot/backend حفظ شده‌اند.

## تکمیل امنیت و کیفیت

- نشست جدید MAC ۱۲۸‌بیتی دارد؛ signed legacy-width برای compatibility پذیرفته می‌شود و revocation همچنان الزامی است. rotation کلید و حذف tag قدیمی migration مستقل می‌خواهد.
- مدل عددی UI object/array/boolean را به صفر تبدیل نمی‌کند؛ خطاهای خام شبکه به پاسخ کاربر وارد نمی‌شوند.
- quote ساعتی منطقه با چهار رقم اعشار نمایش داده می‌شود تا 0.012 به 0.01 تقلیل نیابد. quotedAt/version و quote الزام‌آور backend هنوز فیچر جداست.
- بازبینی نهایی caller ساخت AWS هم اصلاح شد: خطای scan نام مستقیماً provisioning را متوقف می‌کند؛ تست مسیر واقعی، همهٔ callها را DescribeInstances محدود می‌کند. قرارداد restore لینود طبق OpenAPI object خالی معتبر است، با تست عدم boot خودکار.
- manifest کامل و گیت با تست منفی stale source/artifact/log/report و missing check بررسی می‌شود؛ `verify:package` تست clean extraction را اجرا می‌کند.
- اولین clean extraction در مسیر بسیار بلند workspace ویندوز هنگام اجرای binary وابستگی esbuild با ENOENT شکست خورد؛ آن تلاش پاس نیست. ابزار بازسازی اکنون پوشهٔ تازه و کوتاه در temp سیستم می‌سازد و پس از موفقیت آن را پاک می‌کند (فقط در صورت شکست برای عیب‌یابی نگه می‌دارد)؛ log نصب و نتیجهٔ اجرای مجدد در گزارش بازسازی (`package-rebuild-verification.json`) ثبت می‌شود.
- راه‌اندازی نخست preview wrapper به خطای workerd خورد؛ علت مسیر rebundle/wrapper حذف شد و preview همان artifact دقیق را اجرا می‌کند. تلاش ناموفق به‌عنوان پاس گزارش نمی‌شود.

## قراردادهای بیرونی

[AWS GetCredits](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_billing_GetCredits.html)، [CreditData](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_billing_CreditData.html)، [Linode Restore schema](https://techdocs.akamai.com/linode-api/reference/post-restore-backup.md)، [Linode Reboot schema](https://techdocs.akamai.com/linode-api/reference/post-reboot-linode-instance.md)، [Linode Boot schema](https://techdocs.akamai.com/linode-api/reference/post-boot-linode-instance.md)، [Droplet actions](https://docs.digitalocean.com/reference/api/reference/droplet-actions/). تحقیق exact response body همهٔ mutationهای Linode و DO از متن استخراج‌شده کامل نبود؛ قراردادهای گسترده‌تر باید با OpenAPI نسخه‌دار و نمونهٔ redacted حساب آزمایشی بعداً تطبیق داده شوند. پاسخ ناشناخته fail-closed است، نه accepted حدسی.
