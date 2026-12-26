# دروازهٔ انتشار و آزمون حساب واقعی

**هیچ مورد این چک‌لیست روی حساب واقعی اجرا نشده است.** تست‌های محلی از APIهای fixture استفاده می‌کنند؛ workerd و مرورگر واقعی‌اند، منابع دیتاسنتر واقعی نیستند. هیچ مقدار Secret، bearer، لینک ورود یا رمز root را در چت/گزارش نگذارید.

ترتیب کامل نصب همان Worker در [DEPLOY-EXISTING](DEPLOY-EXISTING.fa.md)، backup فقط‌خواندنی در [KV-BACKUP](KV-BACKUP.fa.md) و محدودیت‌های برگشت در [ROLLBACK](ROLLBACK.fa.md) است. چهار placeholder فقط هویت‌ها را تعیین می‌کنند؛ history/config واقعی باید ثبت و حفظ شود. ابزارها و تست‌های این بسته به حساب واقعی وصل نشده‌اند.

## ۱. نصب و مهاجرت — پیش از بارگذاری

- [ ] نام Worker، custom domain و origin پنل/وب‌هوک مشخص و یکسان باشند.
- [ ] ID واقعی namespace موجود با binding `KV` متصل باشد؛ از کد و تنظیمات قبلی نسخهٔ بازگشت داشته باشید.
- [ ] `ENCRYPTION_KEY` قبلی بدون تغییر حفظ شود؛ namespace اشتباه می‌تواند providerها را خالی نشان دهد.
- [ ] تاریخچهٔ migrations واقعی با [قالب تنظیمات](wrangler.jsonc) تطبیق داده شود. ثبت کلاس جدید SQLite را با تبدیل کلاس legacy اشتباه نگیرید؛ migrations قبلی حذف نشوند.
- [ ] binding `CONTROL_PLANE` با export کلاس `ControlPlane` متصل باشد؛ KV-only یا fallback D1 کافی نیست. کلاس موجود دوباره `new_sqlite_classes` اعلام نشود؛ DO محلی دیگر بدون کد قبلی deploy نشود.
- [ ] migration audit KV فقط یک‌بار و با scope مالک دیده شود؛ schedule قدیمی round-trip و watch قدیمی/حساس پس از اسکن کامل cron حذف شود. نبود cron یعنی cleanup خودکار کامل نیست. نشست KV قدیمی باید دوباره وارد شود.
- [ ] سناریوی قطع/restart روی منابع آزمایشی، unknown و warning پایدار پنل/پیام واقعی تلگرام را تأیید کند؛ mutation کور replay نشود.
- [ ] plan و limits Cloudflare شامل Durable Objects، CPU/subrequests و cron با تعداد منابع سازگار باشند.
- [ ] Secrets از تنظیمات خصوصی Cloudflare وارد شوند، نه داخل کد/HTML/log. `AWS_AUTO_OPEN_SG` false یا unset بماند.
- [ ] بسته در یک Worker آزمایشی و namespace جدا ابتدا نصب شود؛ این مرحله انتشار عمومی است و باید توسط مالک انجام شود.

## ۲. ورود، مجوز و جداسازی

- [ ] ربات در چت خصوصی مدیر اول با `/password` رمز بسازد؛ ورود پنل بدون نیاز به رمز ثابت موفق شود.
- [ ] رمز مصرف‌شده، منقضی و تغییرکرده رد شود؛ یک رمز در دو مرورگر همزمان فقط یک‌بار قبول شود.
- [ ] مدیر دوم رمز مستقل بگیرد و رمز اول overwrite نشود؛ inventory و audit مدیرها ناخواسته مشترک نباشند.
- [ ] magic link از دکمهٔ ربات روی همان origin باز و session تأیید شود؛ replay و origin دیگر رد شوند.
- [ ] ورود در مرورگر معمولی و Telegram webview هر دو آزموده شود؛ URL پس از bootstrap از token پاک شود.
- [ ] نقش viewer صرفاً خواندنی بماند؛ mutation با whitespace اضافی credential هم 403 بدهد.
- [ ] خروج، bearer قبلی را در `/api/auth` رد کند؛ خرابی کنترل‌پلن هرگز به اجازهٔ mutation تبدیل نشود.
- [ ] درخواست mutation با Origin خارجی 403 و API بدون auth برابر 401 باشد.
- [ ] logها شامل credential یا متن خام بدنهٔ حساس provider نباشند.

## ۳. دادهٔ مالی — نخست فقط خواندنی

برای هر provider یک حساب، timestamp UTC، دوره و currency یکسان انتخاب کنید. پاسخ‌های نمونه را فقط با حذف مقادیر حساس نگه دارید.

- [ ] AWS: CE enabled، IAM محدود `ce:GetCostAndUsage` و `billing:GetCredits`/Free Tier/Price List بر اساس نیاز؛ 403 را با تغییر به wildcard رفع نکنید.
- [ ] AWS: Unblended/Amortized/Estimated و lag با کنسول تطبیق؛ SERVICE breakdown، pagination و partial بررسی شوند.
- [ ] AWS: accountId، تاریخ query credits، grant expiry/eligibility/sharing را با کنسول تطبیق دهید؛ ماندهٔ grant برابر وجه نقد نیست.
- [ ] دو alias/مدیر همان credentials، در یک ساعت فقط یک refresh upstream داشته باشند؛ تا دو query CE پولی برای هر refresh در بودجه منظور شود.
- [ ] DO: account balance، prepayment، promo و MTD جدا تطبیق داده شوند؛ ماندهٔ نامعلوم نباید صفر شود.
- [ ] DO: collector به‌طور پیش‌فرض قرارداد مستند Mbps را مصرف می‌کند؛ override واحد فقط با شاهد معتبر. پوشش نمونه، gap و null/zero با نمونهٔ واقعی تطبیق داده شود؛ estimate با billable bandwidth یکی نیست.
- [ ] DO: allowance accrued واقعی تیم از planهای فعلی حدس زده نشود؛ نبود گزارش upstream به‌صورت unknown نمایش داده شود.
- [ ] Linode: region price، balance، balance_uninvoiced و promotional cap/expiry با کنسول تطبیق داده شوند.
- [ ] دو token از همان حساب DO/Linode یک‌بار در جمع حساب لحاظ شوند؛ حساب‌های متفاوت واقعاً جدا باشند.
- [ ] اختلاف دوره/currency/tax/refund/credit ثبت شود؛ محاسبهٔ estimate زیر عنوان invoice قطعی گزارش نشود.

## ۴. عملیات حساب آزمایشی — پولی/مخرب؛ فقط با تأیید مالک

قبل از هر مورد، منبع disposable و سقف هزینه مشخص شود. روی production اجرا نشود. **restore/rebuild/destroy داده را از بین می‌برند.**

- [ ] یک سرور کوچک از هر provider انتخاب و هویت providerId + region + serverId در درخواست و کنسول بررسی شود.
- [ ] shutdown پذیرفته شود، سپس وضعیت واقعی off/stopped خوانده شود؛ poweron جداگانه موفق و نتیجه ثبت شود.
- [ ] resize فقط پس از خاموشی؛ پس از تأیید پایان، boot جداگانه؛ صحت plan/دیسک/داده بررسی شود.
- [ ] batch سه‌عضوی با خطای یک عضو؛ requested/created/failed/unknown و مبلغ واقعی مقایسه شوند. retry فقط پس از بررسی عدم ایجاد عضو نامعلوم باشد.
- [ ] یک mutation با همان Idempotency-Key دوباره ارسال شود؛ فقط یک اثر provider داشته باشد. کلید را به عملیات متفاوت نسبت ندهید.
- [ ] timeout تزریق‌شده/پاسخ نامعلوم، retry را مسدود کند؛ تنها پس از بررسی واقعی و operationId دقیق از `/ack` استفاده شود.
- [ ] snapshot چندوالیومی AWS دارای ID واقعی و وضعیت completed شود؛ read-only فهرست ناقص از backup سالم تفکیک شود.
- [ ] reset/rebuild Linode با رمز انتخابی امن فقط روی سرور آزمایشی؛ پس از پایان با همان credential وارد شوید. رمز را در گزارش نگذارید.
- [ ] تلگرام blocked/403 باعث «تحویل شد» نشود؛ provision و notification دو نتیجهٔ مستقل داشته باشند.
- [ ] destroy لغوشده یا ردشده آیتم UI را حذف نکند؛ destroy پذیرفته‌شده با کنسول تأیید شود.

## ۵. restore drill و نگه‌داری — فعلاً مانع فعال‌سازی scheduler

- [ ] پیش از backup، فایل marker تصادفی و checksum در منبع آزمایشی ثبت شود؛ برای دیتابیس quiesce/application backup لازم است.
- [ ] backup کامل شود؛ سپس دادهٔ آزمایشی تغییر کند، restore اجرا و فایل/checksum/سرویس پس از boot بررسی شوند.
- [ ] Linode restore با offline شروع شود؛ accepted با پایان restore اشتباه نشود؛ DO/AWS مسیر restore هم‌ارز عمومی ندارند.
- [ ] RPO/RTO واقعی اندازه‌گیری و خطا/هزینهٔ باقی‌مانده ثبت شود.
- [ ] janitor انقضایی ControlPlane هر cron یک prefix را به‌صورت bounded و با cursor پاک می‌کند؛ شاهد محلی [retention.test.mjs](test/retention.test.mjs) و [runtime](test/runtime.mjs). این فقط انقضاست، نه workflow حذف با preview.
- [ ] حذف دیتاسنتر از ربات: پس از حذف، وضعیت ControlPlane همان اوشن پاک شود (`purge` در [control-plane.js](src/control-plane.js)؛ نشانگرهای lease/effect حذف و هشدارهای درانتظار dead-letter با دلیل `provider-removed`)؛ اگر هویت حساب قابل حل نبود یا اتصال هم‌scope دیگری باقی بود، purge رد و در audit با دلیل ثبت می‌شود؛ شاهد [control-plane-purge.test.mjs](test/control-plane-purge.test.mjs).
- [ ] تا پیاده‌سازی retention با preview حذف، تأیید مالک و حفاظت آخرین backup سالم، **scheduler سفارشی غیرفعال بماند**؛ keep فعلی وعدهٔ عملی نگه‌داری نیست.
- [ ] cron monitoring/IP-watch در حساب واقعی مشاهده شود؛ restart isolate نباید به فراموشی نتیجهٔ نامعلوم تعبیر شود.
- [ ] مسیر تحویل اعلان با یک بلاک واقعی ربات آزموده شود: warning به reason=permanent و deadLettered می‌رسد و دیگر هر ۳ دقیقه تکرار نمی‌شود؛ intake نیمه‌کاره در `intakestale` دیده شود و هیچ دستور mutation دوباره اجرا نشود.
- [ ] از هر scope (مشترک و هر حساب) export بگیرید و `backupdigest` را ثبت کنید؛ در یک Worker آزمایشی با namespace جدا restore کنید، `rejected` باید صفر و digest مقصد با مبدأ یکسان باشد، و منبع دارای warning حل‌نشده باید پس از restore هم قفل بماند. رویه: [BACKUP-RESTORE](BACKUP-RESTORE.fa.md).

## ۶. کارایی و رابط

- [ ] دادهٔ واقعی شامل بیش از ۴۰ منبع، provider نامعتبر، pagination و دو منبع با ID یکسان آزموده شود.
- [ ] p50/p95 زمان `/api/servers` و subrequests/storage operations روی plan واقعی اندازه‌گیری شوند؛ در این تحویل ادعای speedup/ظرفیت fleet نشده است.
- [ ] پوشش partial با کنسول مقایسه شود؛ timeout UI نباید به تلاش خودکار mutation تبدیل شود.
- [ ] keyboard، focus، Escape، modal تو در تو، screen reader و reduced-motion بررسی شوند.
- [ ] موبایل و Telegram webview؛ chart تزئینی، سرعت unknown و نبود telemetry با عدد ساختگی جایگزین نشوند.

## ۷. بازگشت امن

بازگشت صرفاً به کد قدیمی می‌تواند مشکلات بحرانی ممیزی‌شده را برگرداند و state جدید DO را نمی‌خواند. rollback بی‌قید توصیه نمی‌شود.

- [ ] پیش از rollout، روش توقف درخواست‌های تغییر، نسخهٔ شناخته‌شده و وضعیت bindingها مشخص باشد.
- [ ] اگر rollout شکست خورد، ابتدا mutationها را متوقف و رسیدهای unknown/provider واقعی را بررسی کنید؛ retry کور نکنید.
- [ ] KV/DO یا snapshotهای دیتاسنتر برای «پاک‌کردن خطا» حذف نشوند؛ داده و history حفظ شوند.
- [ ] rollback migration یا چرخاندن ENCRYPTION_KEY بدون طرح مهاجرت انجام نشود.
- [ ] انتشار production فقط پس از عبور موارد ضروری بالا؛ موارد جزئی [جدول یافته‌ها](FINDINGS.fa.md) همچنان بدهی فنی محسوب می‌شوند.
