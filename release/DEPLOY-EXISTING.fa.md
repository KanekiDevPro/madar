# چک‌لیست دیپلوی روی همان Worker موجود

این تحویل هیچ حساب واقعی را نخوانده یا تغییر نداده است. این راهنما مجوز انتشار توسط عامل نیست؛ فرمان‌های آنلاین فقط وقتی خودتان تصمیم گرفتید اجرا شوند.

## ۱. قبل از هر تغییر: ثبت وضعیت فعلی

در محل امن خارج از Git و public، این اطلاعات را از پیکربندی اصلی و Dashboard نصب فعلی یادداشت کنید. نبود اطلاعات = توقف، نه حدس:

- حساب و environment دقیق، **name فعلی Worker**، URL/routes/custom domains، deployment/version ID فعلی و آخرین نسخهٔ سالم؛ سورس و خروجی همان نسخه را نگه دارید.
- همهٔ bindingها با **نام، نوع و ID مقصد**: KV، D1، R2، DO، service، queue، secret و غیره. این برنامه به `KV` و `CONTROL_PLANE` نیاز دارد. ID namespace فعلی KV باید دقیقاً همان بماند.
- برای هر Durable Object: نام binding، `class_name`، `script_name` (اگر external است)، namespace ID، backend (`sqlite` یا `legacy-kv`)، نام‌گذاری instanceها و **تمام تاریخچهٔ مرتب migrations، tag آخر واقعاً اعمال‌شده و environment آن**. نبود فایل migrations را «تاریخچهٔ خالی» فرض نکنید.
- همهٔ cronهای فعلی (UTC) و نویسنده‌های دیگر KV؛ compatibility date/flags، limits، observability، routes، assets و build options.
- مقدار متغیرهای عادی و فقط **نام Secrets**؛ Secrets را اینجا یا در چت ننویسید. `ENCRYPTION_KEY` قبلی باید در همان Worker حفظ شود: عوض‌کردنش tokenهای رمزنگاری‌شده و نشست‌های امضاشده را خراب می‌کند.
- `ADMIN_ID`، `BOT_TOKEN`، `WEBHOOK_SECRET`، `APP_ORIGIN` و تنظیمات AWS اگر قبلاً استفاده می‌شدند. رمزهای ثابت پنل اختیاری‌اند و روش اصلی ورود نیستند. webhook فعلی تلگرام و hostname آن را بدون تغییر ثبت کنید.

## ۲. توقف نویسنده‌ها و backup

با هماهنگی کاربران، mutationهای پنل و تلگرام و cron/نویسنده‌های دیگر را موقتاً متوقف کنید. عملیات provider در حال اجرا را بررسی کنید؛ reboot/boot کور نزنید. وضعیت سرورهای خاموش، operation ID و pending/unknownها را ثبت کنید.

[راهنمای KV](KV-BACKUP.fa.md) را اجرا کنید: export فقط‌خواندنی به فایل خصوصی، بررسی footer/checksum با import dry-run، و ترجیحاً restore به namespace آزمایشی. برای KV eventual consistency زمان بدهید. KV export **DO، Secrets یا منابع provider را backup نمی‌کند**. پاک‌سازی watch قدیمی بعد از نصب عمداً دادهٔ حساس را حذف می‌کند؛ backup خام ممکن است همان رمز را داشته باشد.

## ۳. چهار مقدار در قالب — نه جایگزینی کور تنظیمات قبلی

در [wrangler.jsonc](wrangler.jsonc) فقط این چهار مقدار را پر کنید:

1. `__FILL_NAME__`: name دقیق همان Worker، نه اسم جدید.
2. `__FILL_KV_ID__`: ID دقیق namespace موجود که به binding `KV` متصل است.
3. `__FILL_CRON__`: cron ثبت‌شدهٔ شما؛ مقدار پیش‌فرض حدس زده نشده. اگر چند cron دارید، همان آرایهٔ کامل را در `crons` قرار دهید؛ اگر cron ندارید `[]` بگذارید (در این حالت پاک‌سازی دوره‌ای watch اجرا نمی‌شود).
4. `__FILL_NEXT_MIGRATION_TAG__`: tag یکتای بعدی از تاریخچهٔ ثبت‌شده. اگر `ControlPlane` از قبل وجود دارد، ابزار tag جدید را اعمال نمی‌کند؛ تغییر صرف کد migration جدید لازم ندارد.

**قالب به‌تنهایی برای Worker موجود deploy-ready نیست.** فایل فعلی نصب را به JSON استاندارد، بدون comment و با environment مورد نظر به‌صورت flattened ذخیره کنید؛ همهٔ اطلاعات موجود را حفظ کنید، فقط Secrets را از آن بیرون نگه دارید. این فایل را مثلاً `backups/existing-config.json` بنامید. این فایل از حساب واقعی خودکار دریافت نمی‌شود و ابزار صحت آنلاین آن را نمی‌تواند تأیید کند.

```bash
node scripts/prepare-deploy.mjs backups/existing-config.json
```

ابزار محلی [prepare-deploy.mjs](scripts/prepare-deploy.mjs) به شبکه وصل نمی‌شود، روی فایل خروجی موجود overwrite نمی‌کند و `wrangler.deploy.json` خصوصی/ignored می‌سازد. تاریخچه، متغیرها، routes و bindingهای دیگر را نگه می‌دارد. build قدیمی کنار گذاشته می‌شود؛ سورس این تحویل build شده است. مسیر main از ریشهٔ همین پوشه درست است. تنظیم نهایی را سطر‌به‌سطر با وضعیت ثبت‌شده مقایسه کنید؛ dry-run به‌تنهایی تاریخچهٔ آنلاین را اعتبارسنجی نمی‌کند.

### تصمیم دربارهٔ ControlPlane

- **کلاس موجود با تاریخچهٔ مشخص** (`new_sqlite_classes` یا `new_classes`): هیچ بازآفرینی یا تبدیل backend انجام نمی‌شود؛ migrationها همان قبلی‌اند. نسخهٔ محلی با SQLite تست شده؛ backend قدیمی باید جدا در environment آزمایشی شما تست شود.
- **کلاس واقعاً وجود ندارد:** فقط یک migration جدید `new_sqlite_classes: ["ControlPlane"]` پس از تاریخچهٔ کامل اضافه می‌شود. باقی tagها حذف/تغییر داده نمی‌شوند.
- **binding external یا کلاس با نام دیگر، تاریخچهٔ ناقص/rename/delete/transfer، `exports` جدید Cloudflare یا named environments حل‌نشده:** ابزار متوقف می‌شود. بدون تطبیق دستی نشر نکنید. این تحویل از migrations legacy استفاده می‌کند و انتقال به `exports` انجام نمی‌دهد.
- **DO محلی دیگر در Worker:** این bundle فقط `ControlPlane` را export می‌کند. ابزار متوقف می‌شود، چون حفظ binding بدون کد کلاس قبلی امن نیست؛ کد آن کلاس باید آگاهانه ادغام و جدا تست شود. DO خارجی فقط پیکربندی‌اش حفظ می‌شود.

چهار مقدار برای تعیین هویت کافی‌اند، ولی **بدون پیکربندی و تاریخچهٔ فعلی، دیپلوی امن عمومی با فقط این چهار مقدار ممکن نیست**. هیچ account ID، کلاس، backend، tag قبلی یا cron در این تحویل حدس زده نشده است.

## ۴. ساخت و بررسی محلی، قبل از انتشار

از ریشهٔ `release` با Node >=22:

```bash
npm ci
npm run check
npm run test:runtime
npm run test:browser
node node_modules/wrangler/bin/wrangler.js deploy --help
node node_modules/wrangler/bin/wrangler.js deploy --config wrangler.deploy.json --dry-run --outdir dry-run
```

در این میزبان Windows، wrapper `bin/wrangler.js` پس از پیام پایان dry-run معطل ماند؛ همان CLI نصب‌شده با ورودی مستقیم `node node_modules/wrangler/wrangler-dist/cli.js deploy --config wrangler.deploy.json --dry-run --outdir dry-run` با exit=0 بررسی شد. پیام «exiting now» به‌تنهایی موفقیت نیست؛ exit status را هم بررسی کنید.

dry-run انتشار نیست؛ metadata تاریخچهٔ آنلاین را ثابت نمی‌کند. history و namespace IDها باید پیش‌تر تطبیق داده شده باشند. flags و resources اضافهٔ نصب فعلی را با workerd محلی/حساب آزمایشی خودتان نیز تست کنید. تست‌های این بسته فقط داده و binding محلی دارند. CloudWatch، هزینه‌های غیرcompute و retention در این مرحله تغییر نکنند.

## ۵. انتشار اختیاری توسط شما

برای تغییر صرف کد، پس از گذراندن `npm run verify:release` می‌توان با `node scripts/plan-staged-release.mjs <sanitized-baseline.json>` برنامهٔ انتشار مرحله‌ای را تولید کرد. ابزار فایل Worker و شواهد آزمون را دوباره تطبیق می‌دهد و به شبکه وصل نمی‌شود. برنامه شامل پیش‌نمایش ایزوله، ترافیک محدود و سپس انتشار کامل است.

انتقال دامنه‌های AWS را بعد از تأیید پذیرش ۱۰۰٪ ترافیک توسط کد سازگار برنامه‌ریزی کنید. در انتشار محدود، کد قبلی هنوز می‌تواند قفل‌ها را در دامنهٔ قدیمی بخواند. [راهنمای انتقال AWS](AWS-SCOPE-MIGRATION.fa.md)

ابتدا [راهنمای rollback](ROLLBACK.fa.md) را بخوانید و نسخهٔ سالمِ قابل‌اجرای بعد از migration داشته باشید. برای migration جدید DO، gradual rollout/version upload جای `deploy` را نمی‌گیرد؛ lifecycle change با `wrangler deploy` اعمال می‌شود. Worker جدید یا namespace تازه نسازید.

فقط بعد از تأیید همهٔ مراحل، توسط خودتان:

```bash
# گیت پیش‌دیپلوی: درخت تمیز + npm run check سبز + مطابقت هش‌های باندل با build-info تازه،
# سپس دیپلوی و نگاشت version id به کامیت در dist/deploy-info.json.
# تغییرات committedنشده باید اول کامیت شوند؛ باندل دقیقاً «همان کامیت verified» است.
npm run deploy   # = node scripts/deploy.mjs — روی dirty tree / check شکسته / بیلد کهنه بایست می‌کند
node scripts/deploy.mjs --force   # فقط اگر می‌دانید چه چیزی را رد می‌کنید؛ صریحاً چاپ و ثبت می‌شود
```

مسیر دستی معادل:

```bash
node node_modules/wrangler/bin/wrangler.js deploy --config wrangler.deploy.json
```

ردپای نسخه: `dist/build-info.json` (فیلدهای `gitCommit` و `verifiedCheck`) نگاشت نهایی به کامیت verified را نگه می‌دارد و `dist/deploy-info.json` version id واقعی wrangler را به همان کامیت وصل می‌کند؛ نسخهٔ دیپلوی بدون این دو، ناشناس است.

deploy/version ID، tag اعمال‌شده و زمان را ثبت کنید. bindingها، متغیرها و cron را دوباره با یادداشت قبلی مقایسه کنید. تغییر cron ممکن است تا ۱۵ دقیقه منتشر شود؛ اجرای آن را با logs تأیید کنید، نه صرف وجود تنظیم.

## ۶. smoke tests سریع پس از انتشار

1. صفحهٔ اصلی، JS/CSS/CSP و موبایل؛ console/network نباید خطای runtime یا فایل گمشده داشته باشد.
2. بدون credential، `GET /api/servers` باید 401؛ mutation با Origin خارجی باید 403 و **هیچ درخواست provider** تولید نکند.
3. ورود کامل تلگرام/رمز یک‌بارمصرف → `/api/bootstrap` → `/api/auth`؛ رمز مصرف‌شده بار دوم 401؛ logout → نشست قبلی 401. نشست KV قدیمی باید دوباره وارد شود، نه آنکه بی‌صدا معتبر شود.
4. `/api/servers` و `/api/audit` با ورود درست: فقط دادهٔ همان admin، providerهای قبلی، audit KV قدیمی همراه audit جدید؛ refresh چندباره نباید audit قدیمی را تکرار کند.
5. server ID یکسان در دو provider نباید جابه‌جا شود؛ schedule قدیمی در پنل/تلگرام scope درست داشته باشد. اجرای خودکار snapshot عمداً غیرفعال باقی مانده است.
6. پس از cron: watchهای قدیمی/ناامن باید حذف شوند؛ batch cleanup صفحه‌ای است و برای namespace بزرگ چند tick نیاز دارد. خطای `Legacy watch cleanup incomplete` باید بررسی شود؛ نبود cron یعنی cleanup کامل خودکار انجام نشده.
7. عملیات آزمایشی فقط روی سرور **آزمایشی**: accepted/operation ID، قطع میان مراحل، وضعیت unknown، هشدار پایدار پنل و اعلان تلگرام. سرور خاموش را از provider بررسی کنید. بعد از timeout عملیات را تکرار نکنید؛ پس از بررسی receipt و وضعیت واقعی، فقط با ID دقیق ack کنید.
8. اعلان به Telegram ممکن است خطا بخورد؛ هشدار DO باقی می‌ماند و alarm دوباره تلاش می‌کند. دیدن warning کافی برای ادعای تحویل موفق پیام نیست؛ پیام واقعی را مشاهده کنید.
9. نویسنده‌ها/cronهای قبلی را فقط پس از smoke test موفق بازگردانید و تا یک چرخهٔ کامل مانیتورینگ بررسی کنید. snapshot retention را فعال یا تغییر ندهید.

## منابع رسمی

- [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
- [Migration history و backend](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/)
- [Exports جدید و محدودیت برگشت](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)
- [Deployment management](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/)
- [Cron triggers و زمان propagation](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
