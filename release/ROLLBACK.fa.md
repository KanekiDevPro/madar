# راهنمای rollback — کد با داده یکسان نیست

هیچ rollback، deployment یا دسترسی به حساب واقعی در این تحویل انجام نشده است. این راهنما بر اسناد رسمی تکیه دارد؛ تست محلی محتوا، rollback واقعی Cloudflare را اثبات نمی‌کند.

## اصل مهم

Worker version شامل کد، assets، bindings و compatibility settings است؛ **KV، دادهٔ DO و منابع provider با rollback برنمی‌گردند**. rollback به معنای «برگرداندن دیتابیس» یا «برگرداندن سرور cloud» نیست. سقف انتخاب Cloudflare، **۱۰۰ نسخهٔ منتشرشدهٔ اخیر** است. namespace/bucket/queue حذف‌شده‌ای که target به آن bind بوده می‌تواند rollback را مسدود کند.

## در حادثه، ابتدا توقف و ثبت

1. mutationهای کاربر، webhook و cron/نویسنده‌های دیگر را با هماهنگی متوقف کنید؛ اطلاعات و کد را حذف نکنید. ID نسخهٔ خراب و سالم، config، زمان و operation IDها را ثبت کنید.
2. وضعیت واقعی provider را بررسی کنید: سرور خاموش، resize/restore/snapshot یا batch نیمه‌تمام. در وضعیت unknown درخواست را replay نکنید و server را کور boot نکنید.
3. backup فعلی KV را جدا از backup قبل از نصب نگه دارید؛ DO، audit، warning و checkpointها را حفظ کنید. KV import، DO را restore نمی‌کند.
4. class lifecycle/migrations را با قبل از نصب مقایسه کنید؛ از جدول زیر تصمیم بگیرید. نسخهٔ قدیمی باید با دادهٔ فعلی سازگار باشد و حفرهٔ امنیتی رفع‌شده را دوباره باز نکند.

## شاخه‌های تصمیم

| حالت | مسیر مجاز/محدودیت |
|---|---|
| فقط تغییر کد، `ControlPlane` و namespace/backend قبلی دست‌نخورده | rollback نسخه ممکن است مجاز باشد، ولی ابتدا سازگاری کد قدیمی با دادهٔ جدید و bindings/vars را تست کنید. نسخهٔ قبل از اصلاح امنیتی ممکن است replay رمز، viewer bypass یا watch secret را دوباره باز کند؛ امن فرض نکنید. |
| migration جدیدی که کلاس DO ایجاد/حذف/rename/transfer کرده (`lifecycle`) | **Cloudflare rollback از مرز این lifecycle change را مسدود می‌کند**. برای برگشت به نسخهٔ قبل، حذف کلاس یا namespace راه امن نیست. |
| کلاس قبلی با SQLite یا legacy-kv، فقط کد عوض شده | همین backend حفظ شود؛ تغییر کد migration جدید لازم ندارد. `new_sqlite_classes` برای کلاس موجود، تبدیل backend نیست. |
| انتقال از migrations به `exports` جدید | این تحویل چنین انتقالی انجام نمی‌دهد؛ اگر قبلاً انجام شده، بازگشت به migrations legacy پشتیبانی نمی‌شود. تنظیم قبلی را کور upload نکنید. |
| resource مقصد حذف شده یا تاریخچه مشخص نیست | توقف؛ ابتدا وضعیت را با پیکربندی ثبت‌شده و docs فعلی تطبیق دهید. rollback تضمین‌شده ندارید. |

## وقتی migration جدید اضافه شده: forward-fix

راه محافظه‌کارانه، **forward-fix** است: یک نسخهٔ اصلاحی سازگار با schema و lifecycle فعلی deploy کنید. اگر منطق قدیمی لازم است، آن را در نسخه‌ای جدید و با export کلاس‌های فعلی، bindingها، namespaceها و تاریخچهٔ کامل فعلی ادغام کنید؛ migration حذف یا تبدیل backend ندهید. این «rollback داده» نیست و نیاز به تست جداگانه دارد.

در نسخهٔ اصلاحی حتی وقتی UI قبلی را برمی‌گردانید، `ControlPlane` فعلی و هشدارهای unknown را نگه دارید؛ حذف/تغییر نام کلاس یا تغییر instance naming می‌تواند رسیدها را غیرقابل‌دسترسی کند. صرف export یک کلاس خالی هم ادامهٔ کار alarm و قرارداد storage را تضمین نمی‌کند. کد سالم قبلی که این کلاس را ندارد، برای این کار آماده نیست؛ این بسته نسخهٔ forward-fix برای هر نصب ناشناخته تولید نکرده است.

اگر rollback معمول مجاز بود، ابتدا CLI نصب‌شده را ببینید، سپس **خودتان و تنها پس از تأیید target** از فرمان rollback یا Dashboard استفاده کنید:

```bash
node node_modules/wrangler/bin/wrangler.js rollback --help
# اجرای rollback واقعی در این تحویل انجام نشده است.
```

پس از تغییر، همان smoke tests [راهنمای دیپلوی](DEPLOY-EXISTING.fa.md) را انجام دهید. cron را جدا بررسی/به مقدار ثبت‌شده برگردانید؛ docs rollback تضمین جداگانه‌ای برای بازگشت cron نمی‌دهند. Secrets را از منبع امن خودتان تطبیق دهید، نه از Git. vars/bindings در نسخه‌اند ولی تاریخچهٔ مقدار Secrets را backup فرض نکنید. مقدار قبلی `ENCRYPTION_KEY` باید حفظ شود.

## دقیقاً چه چیزی ممکن است از دست برود؟

- **حذف یا بازآفرینی namespace DO:** تمام audit جدید، checkpoint عملیات، receipt شناسه‌های provider، هشدار خاموش‌ماندن، lease/uncertainty، idempotency، password/bootstrap مصرف‌شده، session `deny`/revocation و cache/budget نگه‌داری‌شده در آن از دست می‌روند. replay و ازبین‌رفتن هشدار می‌تواند خطر عملیاتی ایجاد کند. export KV هیچ‌کدام را برنمی‌گرداند. در این راهنما هیچ migration `deleted_classes` برای rollback پیشنهاد نمی‌شود.
- **restore فقط KV:** audit قدیمی KV هست، ولی audit پس از مهاجرت در DO است. providers، schedule و stateها فقط تا زمان export برمی‌گردند؛ writeهای جدید overwrite می‌شوند؛ کلیدهای اضافی حذف نمی‌شوند. این ابزار restore دقیق نقطهٔ زمانی نیست. expiration مطلق گذشته باززنده نمی‌شود و رکورد نزدیک انقضا skip می‌شود.
- **پاک‌سازی watchهای قدیمی:** رکورد watch حاوی رمز root عمداً حذف شده؛ بدون backup خصوصی قبلی قابل‌بازیابی نیست. برگشت این رکوردها، نقص #11 را دوباره وارد می‌کند. IP notification قدیمی ممکن است از دست برود؛ می‌توانید IP واقعی را از provider بخوانید، اما رمز را در watch تازه ذخیره نکنید.
- **نشست‌های KV قدیمی:** به نسخهٔ جدید migrateِ معتبر نمی‌شوند و ورود دوباره لازم است. برگشت به کدی که آن‌ها را قبول کند می‌تواند نشست قدیمی را دوباره فعال کند؛ rollback امن احراز هویت نیست. revokeهای فعلی DO را از دست ندهید.
- **کلید رمزنگاری گم/عوض‌شده:** tokenهای `enc:` و نشست‌های امضاشده با کلید جدید باز نمی‌شوند؛ backup KV بدون `ENCRYPTION_KEY` قبلی کافی نیست. توکن‌ها ممکن است نیازمند اتصال دوباره باشند. کلید را به backup عمومی یا چت اضافه نکنید.
- **عملیات provider:** instance/volume/snapshot ساخته‌شده، resize، restore، destroy یا reset password با rollback Worker برنمی‌گردد؛ منابع واقعی و هزینه‌ها باقی می‌مانند. حذف منابع یا برگرداندن حجم data تصمیم جداگانه و پرخطر است؛ این تحویل آن را انجام نمی‌دهد.
- **سورس/نسخهٔ سالم ثبت نشده:** Git محلی این بسته تاریخچهٔ production شما نیست؛ baseline محلی هم نسخهٔ قدیمیِ اصلاح‌نشدهٔ حساب شما را ندارد. نبود سورس/asset/config قبلی مانع بازیابی مطمئن است.

اگر چرخهٔ داده یا migration معلوم نیست، **برگشت امن قابل‌تضمین نیست**. مشکل را با forward-fix و حفظ storage مهار کنید؛ برای آسان‌کردن rollback، داده/namespace را قربانی نکنید. SQLite DO امکانات بازیابی خودش را دارد، اما در این تحویل backup/restore DO پیاده یا آزموده نشده و نباید تضمین‌شده اعلام شود.

## شواهد و منابع

تست `test/rollback-doc.test.mjs` فقط وجود محدودیت‌ها و دسته‌های از‌دست‌رفتن داده را کنترل می‌کند. تست‌های recovery نشان می‌دهند restart محلی checkpoint و warning را نگه می‌دارد؛ **نه اینکه Cloudflare rollback واقعی انجام شده باشد**.

- [Rollback، موانع lifecycle و ۱۰۰ نسخه](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
- [محتوای version در مقابل resource data](https://developers.cloudflare.com/workers/versions-and-deployments/)
- [Migration و backend DO](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/)
- [Exports و محدودیت بازگشت](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)
- [Cron propagation](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
