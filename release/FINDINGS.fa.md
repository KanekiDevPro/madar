# وضعیت ۴۹ یافتهٔ ممیزی

> مسیرهای خروجی ساخت، شواهد آزمون و پیوست‌های تاریخی این سند به فایل‌های محلی اشاره دارند. برای نسخهٔ سورس، [راهنمای اجرای محلی](../docs/local.fa.md) و [معرفی تصویری](../docs/walkthrough.md) را ببینید.

> سند تاریخی: شمارهای تست و وضعیت قبلی، شاهد نسخهٔ جاری نیستند؛ [گزارش پایداری](STABILITY-REPORT.fa.md) مرجع فعلی است. Collector فعلی DO واحد مستند Mbps را پیش‌فرض می‌گیرد؛ نبود DO_BANDWIDTH_UNIT مانع دریافت آن نیست.

این جدول همان شماره‌گذاری ۰۱ تا ۴۹ گزارش اصلی ممیزی را حفظ می‌کند. «اصلاح محلی» یعنی کد اصلاح شده و سناریوی مشخص محلی بررسی شده؛ نه تضمین بی‌نقص بودن یا تأیید حساب production. «جزئی» یعنی بخشی از معیار اصلی هنوز انجام نشده. «مهار» جای پیاده‌سازی قابلیت را نمی‌گیرد.

## شواهد

- **W**: [تست Worker/API](test/worker.test.mjs).
- **O**: [تست عملیات و خطای شبکه](test/operations.test.mjs).
- **C**: [تست کنترل‌پلن و همزمانی](test/control-plane.test.mjs).
- **F**: [تست مالی](test/finance.test.mjs).
- **A**: [تست قرارداد AWS و امضا](test/aws-contracts.test.mjs).
- **B**: [تست بودجهٔ API مالی](test/billing-budget.test.mjs).
- **REC**: [قطع/restart، عدم replay و checkpoint](test/recovery.test.mjs)، [alarm و retry هشدار تلگرام](test/recovery-alarm.test.mjs).
- **L**: [دادهٔ قدیمی watch/schedule/audit/session](test/legacy-kv.test.mjs): fixture قبل از fix چهار شکست داشت، پس از fix هر هفت سناریو موفق‌اند.
- **D**: [قالب چهارمقداری و CLI آماده‌سازی config](test/deploy-config.test.mjs).
- **KV**: [CLI export/import محلی](test/kv-tools.test.mjs)، [انقضا و شکست bulk](test/kv-import-errors.test.mjs).
- تست محتوای [rollback](test/rollback-doc.test.mjs) و [گزارش تحویل](test/delivery-docs.test.mjs)، آزمون حساب واقعی/rollback provider نیست.
- **R**: آزمون runtime واقعی workerd (`runtime-results.json`)، با KV محلی و SQLite Durable Objects.
- **UI**: نتیجهٔ Edge (`browser-results.json`)، روی HTML نهایی با CSP و APIهای fixture؛ نه حساب واقعی provider.
- build/typecheck: لاگ اجرای نهایی (`final-check.log`). بستهٔ Worker: dry-run مستقیم CLI (`item4-dry-run-direct.log`)، exit=0 بدون upload؛ wrapper میزبان timeout داشت. ۷۵ تست نهایی (`test-results.log`)، ۱۱ workerd و ۱۷ Edge؛ هیچ skip ندارد.

## A — عملیات، ورود، امنیت

| # | وضعیت | اصلاح و شاهد | آنچه باقی است |
|---|---|---|---|
| 01 | اصلاح کد/قالب؛ نصب واقعی باز | backend واحد `CONTROL_PLANE`؛ قالب چهارمقداری و حفظ history/bindingها از config ثبت‌شده، منع بازآفرینی کلاس موجود؛ W/R/D و [راهنمای نصب](DEPLOY-EXISTING.fa.md) | ID واقعی KV، history و plan ارائه نشده‌اند؛ قالب به‌تنهایی امن نیست. DO محلی دیگر نیازمند حفظ کد است؛ حالت مبهم توقف می‌کند. |
| 02 | مهار قطع/restart تست‌شده؛ resume جزئی | checkpoint پیش از mutation، receipt قبل از مرحلهٔ بعد؛ پس از timeout/restart، unknown و هشدار خاموش‌ماندن پایدار، منع replay؛ REC/O/C/R/UI. accepted پایان عملیات نیست. | resume خودکار mutation و reconciliation همهٔ providerها کامل نیست؛ شرط کاربر با شاخهٔ unknown و warning مهار شده، نه با ادامهٔ خودکار. تحویل هشدار اکنون backoff/sقف تلاش/dead-letter دارد و intake وبهوک دوام‌دار است ([delivery.test.mjs](test/delivery.test.mjs))؛ UI بازبینی intake نیمه‌کاره و delivery چندکاناله نبود. — به‌روزرسانی ۲۰۲۶-۱۱-۱۰: بازبینی intake در پنل (GET /api/intake + بستن با audit) و delivery چندکاناله (تلگرام چندچتی DELIVERY_CHAT_IDS + webhook DELIVERY_WEBHOOK_URL با امضای HMAC اختیاری؛ کلاهک sends سراسری) اضافه شد؛ resume امن workflowهای resize با شواهد فقط‌خواندنی provider پیاده شد (اینواریانت unknown دست‌نخورده). تست‌ها: intake-review، delivery-channels، workflow-resume. |
| 03 | مهار محلی | unknown منقضی نمی‌شود؛ `/ack` فقط با operationId دقیق پس از بررسی مدیر؛ C/O/R | بررسی provider خودکار نیست؛ مدیر باید واقعیت را در کنسول بررسی کند. |
| 04 | اصلاح محلی | حذف fallback D1؛ یک DO authoritative؛ خطای storage مجوز mutation نمی‌دهد؛ W/R | بازیابی disaster و مهاجرت دادهٔ حساب موجود آزموده نشده. |
| 05 | اصلاح محلی | session مستقل از رمز ثابت؛ W/R، ورود bootstrap سپس auth | ورود ربات روی origin عمومی باید انجام شود. |
| 06 | اصلاح محلی | normalization مشترک credential؛ viewer با NBSP همچنان viewer و mutation آن 403؛ W | رمز admin و viewer را متفاوت تنظیم کنید. |
| 07 | اصلاح محلی | consume تراکنشی، بدون قبول mirror KV؛ C/W/O/R؛ ۲۰ و ۳۰ درخواست همزمان فقط یک برنده | آزمون چند location عمومی انجام نشده. |
| 08 | اصلاح محلی | رکورد رمز با hash مستقل و مالک؛ دو مدیر یکدیگر را overwrite نمی‌کنند؛ C | آزمون همزمان دو مدیر واقعی ربات انجام نشده. |
| 09 | اصلاح محلی | denycheck fail-closed؛ logout API، رد bearer قبلی، خرابی backend؛ W/R | logout روی دامنهٔ عمومی و webview نیازمند آزمون است. |
| 10 | اصلاح و تست مسیرهای گزارش‌شده | escaping فیلدها، حذف event handler رشته‌ای runtime، CSP hash، CSS محلی؛ UI/R. payload نام/ID/IP/snapshot/service به متن تبدیل می‌شود | این تست‌ها اثبات نبود همهٔ XSSهای ممکن نیستند؛ تست امنیت مستقل همچنان ارزش دارد. |
| 11 | اصلاح محلی با migration مستقیم | watch جدید رمز ندارد؛ watch legacy، malformed یا حساس به‌جای انتقال حذف می‌شود؛ اسکن صفحه‌ای حتی بدون index، retry پس از خطای delete و حفظ v2 امن؛ W/O/L | تکمیل cleanup حساب واقعی تأیید نشده؛ نیازمند cron و چند tick برای namespace بزرگ است. backup قدیمی ممکن است رمز داشته باشد؛ rollback/import خام می‌تواند آن را برگرداند. |
| 12 | اصلاح محلی | Web Crypto و policy در مولد پنل، input رمز؛ UI با ۳۰ نمونه | ذخیرهٔ امن رمز انتخابی بر عهدهٔ کاربر است. |
| 13 | اصلاح مسیر گزارش‌شده | diagnostics عمومی کم‌هزینه و بدون write؛ probe مخرب حذف شده؛ W/R | تست فشار endpoint عمومی انجام نشده. |
| 14 | اصلاح محلی | audit/فهرست منابع فقط principal جاری؛ migration audit KV تراکنشی فقط یک‌بار تحت خواندن همزمان، حفظ source و جداسازی مالک؛ W/C/R/L | مدل sharing چندمدیری اضافه نشده؛ migration واقعی account آزموده نشده. |

## B — مالی و ترافیک

| # | وضعیت | اصلاح و شاهد | آنچه باقی است |
|---|---|---|---|
| 15 | اصلاح contract محلی | `UnblendedCost`/`AmortizedCost` صحیح؛ W/B | IAM، فعال‌بودن CE و تطبیق مبلغ واقعی آزموده نشده. |
| 16 | اصلاح contract محلی | `AWSBilling.GetCredits`، JSON 1.0، accountId و بازهٔ زمانی، حفظ restrictions؛ F | فراخوانی واقعی Billing انجام نشده؛ query فعلی بازهٔ یک‌سال گذشته است و پوشش همهٔ grantها تضمین نمی‌شود. |
| 17 | اصلاح مدل؛ تطبیق باز | مانده از grantهای گزارش‌شده، نه grant فرضی منهای مصرف CE؛ F | expiry، eligibility، sharing و تاریخچهٔ grant حساب باید با کنسول تطبیق داده شوند. |
| 18 | اصلاح محلی | refresh صریح حساب AWS از وب با cache/budget و freshness؛ B/F | refresh در بودجهٔ یک‌ساعته ممکن است cache بدهد؛ زمان upstream همان لحظه نیست. |
| 19 | اصلاح محلی با محدودیت | cache و attempt اتمیک مشترک credentials؛ شکست هم بودجه را مصرف می‌کند؛ B/R | دو query CE در refresh ممکن است هزینه داشته باشد؛ pricing/view واقعی و credential rotation بررسی شود. |
| 20 | جزئی | قرارداد byte و metadata؛ واحدهای صریح و quota نامعلوم مستقیم تست شده‌اند؛ F/UI | واحد DO monitoring هنوز نیازمند تأیید نمونهٔ واقعی است؛ بدون `DO_BANDWIDTH_UNIT` داده unknown می‌ماند. |
| 21 | مهار نمایش غلط | بازه calendar-month؛ accrued quota حدس زده نمی‌شود و unknown است؛ F | گزارش معتبر pool کامل تیم، منابع حذف‌شده و plan history پیاده‌سازی نشده. |
| 22 | جزئی | unit صریح، sort/validation، همهٔ series، حذف extrapolation و gapهای بزرگ؛ F | coverage عددی دقیق، series semantics و واحد باید با پاسخ واقعی بررسی شوند؛ این estimate صورتحساب نیست. |
| 23 | مهار نمایش غلط | سهمیهٔ مشترک providerها ساخته نمی‌شود؛ حساب/دورهٔ ناسازگار جمع نمی‌شود؛ F/UI | مدل کامل نمایش pool هر account و گزارش upstream همهٔ providerها تکمیل نشده. |
| 24 | اصلاح محلی | usage و quota مستقل؛ missing usage برابر `—`، نه صفر؛ UI | نبود داده همچنان ممکن است ناشی از دسترسی/نبود telemetry باشد. |
| 25 | جزئی | hourly واقعی و createdAt برای سناریو، برچسب estimate؛ F/UI | billed-hour/history حذف/resize، مالیات و مخارج جانبی قطعی موجود نیست. |
| 26 | اصلاح محلی | resolver منطقه‌ای Linode با hourly/monthly واقعی catalog؛ F | نرخ با کنسول/plan واقعی باید تطبیق داده شود. |
| 27 | اصلاح مدل محلی | نگه‌داری Estimated/currency/period، عدم تبدیل EUR به USD و عدم جمع دورهٔ ناسازگار؛ F | تعریف net/gross/tax و اختلاف lag واقعی نیازمند نمونهٔ حساب است. |
| 28 | جزئی | promotional credit از ماندهٔ عمومی جدا، missing صفر نمی‌شود؛ F. ادعای ثابت «100% Covered» حذف شد؛ UI | runway دقیق با eligibility/cap/expiry و همهٔ مخارج هنوز محاسبه نمی‌شود. |
| 29 | اصلاح dedupe محلی؛ ادغام جزئی | account identity برای DO/Linode، یک‌بار حساب‌شدن alias؛ F/O | region breakdown چندحسابی کامل و دو token واقعی یک حساب آزموده نشده. |
| 30 | جزئی/قابلیت باقی‌مانده | تفکیک SERVICE واقعی CE و علامت partial برای صفحهٔ ناقص؛ UI/B | REGION، CloudWatch، inventory جامع EBS/IP/LB/storage/database و مصرف دقیق non-compute موجود نیست. |

## C — قرارداد API و تلگرام/وب

| # | وضعیت | اصلاح و شاهد | آنچه باقی است |
|---|---|---|---|
| 31 | اصلاح مسیر گزارش‌شده | shape check سپس catalog معتبر؛ plan خارج از fallback پذیرفته و batch ساخته می‌شود؛ W | fallback catalog و availability/arch واقعی باید بررسی شوند. |
| 32 | اصلاح contract محلی | Linode enable/cancel با POST رسمی؛ O | re-read و تأیید نتیجهٔ provider واقعی انجام نشده. |
| 33 | اصلاح parser محلی | automatic و snapshot.current/in_progress، successful→available؛ W/UI | همهٔ enumها/shapeهای آینده یا حساب واقعی تأیید نشده‌اند. |
| 34 | اصلاح پذیرش محلی؛ completion باز | `CreateSnapshots` یک‌درخواست چندوالیومی، Name و IDها، خطا/بدون volume شکست؛ A. پاسخ بدون ID، unknown را حفظ و retry را مسدود می‌کند. | snapshot completed و سازگاری دادهٔ اپلیکیشن به quiescing/restore drill نیاز دارند. |
| 35 | اصلاح مسیر وب؛ تحویل واقعی باز | رمز انتخابی الزامی، فقط ارسال به provider؛ reset Linode با پیش‌شرط offline؛ O/UI | SSH key پیش‌فرض/one-time vault اضافه نشده؛ نصب و ورود واقعی با رمز باید روی منبع آزمایشی تأیید شود. |
| 36 | مهار race؛ workflow جزئی | resize AWS/DO فقط پس از stopped/off؛ AWS running بدون Stop/Modify رد می‌شود؛ A | workflow خودکار stop→resize→restart/resume کامل نبود — به‌روزرسانی ۲۰۲۶-۱۱-۱۰: مسیر وب اکنون stop→verify→resize→start را زیر یک receipt با resume مبتنی بر شواهد اجرا می‌کند (حفظ وضعیت توان اولیه؛ سرور خاموش هرگز خودکار روشن نمی‌شود). |
| 37 | اصلاح پذیرش batch محلی؛ resume باز | requested/count/partial/failed و notification مستقل؛ پاسخ عضو پذیرفته‌شده پیش از درخواست بعد checkpoint می‌شود، timeout عضو دوم unknown و بدون root secret؛ W/O/REC | retry/resume خودکار هر عضو اضافه نشده بود — به‌روزرسانی ۲۰۲۶-۱۱-۱۰: retry سطح عضو با retryOf (فقط شکست قطعی/عدم‌ارسال؛ هر عضو unknown کل retry را رد می‌کند) + نتایج per-member روی receipt ثبت می‌شود. |
| 38 | اصلاح قرارداد پیام؛ command پشتیبانی نمی‌شود | Telegram 403 موفقیت نیست؛ delivery جدا؛ W/O. عنوان/placeholder پنل صریحاً پیام بدون اجرای فرمان است؛ UI | dispatcher فرمان از وب پیاده‌سازی نشده؛ پیام `/status` اجرا نمی‌شود. |

## D — رابط کاربر

| # | وضعیت | اصلاح و شاهد | آنچه باقی است |
|---|---|---|---|
| 39 | اصلاح محلی | selection مرکب provider و server، watch/schedule مرکب؛ O/UI/L؛ legacy schedule round-trip و برخورد ID تست شده‌اند؛ کلیک DO drawer صحیح را باز می‌کند | منابع چندریجن یک provider AWS باید در integration واقعی آزموده شوند. |
| 40 | اصلاح محلی | لغو/رد API آیتم را حذف نمی‌کند؛ UI | lifecycle حذف پذیرفته‌شده با refresh/کنسول تأیید می‌شود، نه حذف optimistic. |
| 41 | اصلاح مسیر گزارش‌شده | transition واقعی، power غیرفعال، IP نامعتبر null و SSH نامعتبر ساخته نمی‌شود؛ A/UI | AWS بدون sshUser فرمان root ساختگی ندارد؛ user/key واقعی باید مشخص شود. |
| 42 | اصلاح drawer؛ قابلیت AWS محدود | گزینه‌ها از catalog همان provider، فیلتر منطقه/معماری؛ UI | ساخت AWS از وب هنوز unsupported؛ discovery تایپ AWS استاتیک است، نه همهٔ تایپ‌های موجود. |
| 43 | اصلاح محلی | ستون‌های audit و تاریخ حفظ می‌شوند؛ UI | تست timezoneهای گوناگون انجام نشده. |
| 44 | اصلاح محلی | diagnostics DO مستقل از D1 و exception scope اصلاح؛ W/O/UI | domain/webhook عمومی باید تطبیق داده شود. |
| 45 | جزئی | نمودار تزئینی صریح، سرعت/latency unknown، جستجوی provider/OS، Web Crypto؛ dialog/Escape/focus و drawer بسته hidden/inert؛ UI | audit جامع WCAG، screen reader، reduced-motion همهٔ animations و Telegram webview انجام نشده‌اند. |

## E — پایداری، state، توسعه‌پذیری

| # | وضعیت | اصلاح و شاهد | آنچه باقی است |
|---|---|---|---|
| 46 | جزئی | timeout پنل ۳۲s در برابر budget ۲۶s، concurrency enrichment چهار، partial برای credentials خراب؛ F | endpoint inventory سبک مستقل telemetry، benchmark ناوگان و limits حساب واقعی کامل نیست. تست mapLimit، benchmark fleet محسوب نمی‌شود. |
| 47 | migration محلی اصلاح؛ retention جزئی | audit append و import legacy تراکنشی؛ dedupe، schedule round-trip، پاک‌سازی watch و سیاست ورود دوبارهٔ نشست KV قدیمی؛ C/O/R/L/REC | janitor انقضایی ControlPlane اکنون رکوردهای منقضی idempotency/deny/رمز/لینک/throttle و رسیدهای terminal تأییدشدهٔ قدیمی را صفحه‌به‌صفحه حذف می‌کند ([retention.test.mjs](test/retention.test.mjs))؛ pruning جامع audit، workflow حذف با preview و backup DO هنوز نیست. KV export، backup DO نیست. |
| 48 | مهار خطر؛ قابلیت کامل نیست | snapshot زمان‌بندی‌شده متوقف؛ A. restore فقط offline و بدون boot فوری؛ قطع workflow با unknown/warning پایدار؛ REC/R/UI | retention و restore drill داده تغییر نکرده؛ resume خودکار و cron واقعی انجام نشده. زمان‌بندی را فعال نکنید. |
| 49 | جزئی | پنل source خوانا، build محلی CSS و CSP، embedding صرفاً artifact؛ tests مشترک action/finance | adapter/capability architecture کامل و حذف تمام شاخه‌های تکراری انجام نشده؛ بازنویسی بزرگ حل کامل این مورد است، نه بخشی پنهان از این تحویل. |

## R — ریشه‌یابی تکرار هشدار «ae46ffae» (عملیات create، دیتاسنتر حذف‌شدهٔ dc_08bbed7a)

هشدارِ `Operation interrupted or completion unverified … Operation: ae46ffae … Provider: dc_08bbed7a … Resource: create` چند روز پشت سر هم برای دو عملیات (ae46ffae برای `create` و 690a6ba1 برای سرور 109302134) دوباره می‌رسید. ریشه از کد نسخهٔ دیپلوی آن زمان (dist/deploy/worker.mjs، منطق `recover` و `alarm` همان نسخه) سه حلقهٔ به‌هم‌پیوسته بود:

| # | ریشه | توضیح کد | اصلاح فعلی و شاهد |
|---|---|---|---|
| R1 | تنزل رسیدِ پذیرفته‌شدهٔ create به unknown | در `recover` قدیمی، رکورد عملیاتِ `accepted` بدون lease فعال را بی‌قید به `unknown` + مارکر `effect:create` می‌برد؛ برای create که provider به آن پاسخ داده («pending received») این یک `unknown` جعلی می‌ساخت که فقط با `/ack` باز می‌شد و قفل «در جریان است» را نگه می‌داشت. | اکنون فقط `unknown` واقعی `create` را می‌بندد؛ `accepted` دوباره `create` را مسدود نمی‌کند و lease منقضیِ undispatched create پاک می‌شود ([recovery.test.mjs](test/recovery.test.mjs)، [stability-operations.test.mjs](test/stability-operations.test.mjs)). |
| R2 | فضای DO دیتاسنتر حذف‌شده بی‌سرپرست می‌ماند | حذف اوشن فقط رکورد provider را از KV می‌کشید؛ namespace ControlPlaneِ همان scope باقی می‌ماند، پس هشدارهای در انتظار هیچ مسیر ack و هیچ جریان نهایی‌شد نداشتند و آلارم DO از یک اتصال حذف‌شده به کار ادامه می‌داد. | op جدید `purge` با تأیید صریح: حذف `lease:`/`effect:` و dead-letterکردن هشدارهای open با دلیل `provider-removed` (فقط وقتی هویت حساب قابل حل است و هیچ اتصال هم‌scope باقی نمانده)؛ در مسیر حذف ربات اجرا می‌شود و نتیجه در audit ثبت است ([control-plane-purge.test.mjs](test/control-plane-purge.test.mjs)). |
| R3 | بستن هشدار دست‌سنگین بود؛ ack عملی انجام نمی‌شد | مسیر ack نیازمند یادنمودن providerId + serverId + operationId کامل بود؛ بدون فهرست کاربرید، رکوردها open می‌ماندند و هر بار آلارم (سونای backoff تا dead-letter، یا restart isolate) دوباره پیام می‌رفت. | دستور `/warnings` (فهرست هشدارهای باز با دادهٔ status) و `/ack N` (بستن با شمارهٔ فهرست، حالت legacy کامل برجای مانده؛ فهرست ۱۵ دقیقه‌ای در KV) به ربات اضافه شد؛ تست: [worker.test.mjs](test/worker.test.mjs) و [delivery.test.mjs](test/delivery.test.mjs)، [recovery-alarm.test.mjs](test/recovery-alarm.test.mjs). |
| R4 | هیچ سقف مطلق بر «ارسال بدون ack» وجود نداشت؛ هر باگ مسیرِ آینده می‌توانست تکرارِ چندروزه را بازتولید کند | شمارش تلاشِ خطا سقف داشت، اما تعداد ارسالِ موفقِ یک هشدارِ بی‌ack ثبت نمی‌شد و هیچ گذر دوره‌ای آن را بسته نمی‌کرد. | شمارندهٔ `sends` روی هر ارسال موفق ثبت می‌شود و پایش کرون (`runDeliveryWatchdog`) که در هر کرون از همهٔ دیتاسنترها می‌پرسد، به `ControlPlane` فرمان می‌دهد: هر هشدارِ بدون ack با بیش از `env.DELIVERY_MAX_SENDS` (پیش‌فرض ۵) ارسالِ ثبت‌شده یا بیش از سقف ۶ تلاشِ خطا، خودکار با دلیل `sends-unacked-limit`/`attempts-exhausted` dead-letter می‌شود و بسته‌شدنش در audit با `watchdog-limit` ثبت است؛ ack‌شده و زیر سقف دست‌نخورده می‌مانند ([delivery-watchdog.test.mjs](test/delivery-watchdog.test.mjs)). |

این سه ریشه چرخهٔ «هشدار → ack نشدن → آلارم دوباره» را می‌بستند؛ ack پنل/شاخهٔ علامت‌زده هم این نسخه بسته می‌شود، پس هشدارهای گذشته دو عملیات مذکور پس از `/ack` دیگر تکرار نمی‌شوند (تأیید tail پس از ack ثبت شد). R4 سقف مطلق ارسال است: حتی اگر مسائل ناشناختهٔ آینده دوباره یک هشدار بی‌ack را پخش کند، پس از N ارسال خودش بسته می‌شود.

## نتیجهٔ پذیرش

این تحویل **رفع کامل ۴۹ مورد یا تأیید production نیست**. اصلاحات بحرانی گزارش‌شده دارای شواهد محلی‌اند، اما موارد علامت‌خوردهٔ جزئی/مهار و آزمایش حساب واقعی باز هستند. [چک‌لیست حساب واقعی](LIVE-CHECKLIST.fa.md) دروازهٔ rollout است؛ ساخت snapshot، restore و سایر عملیات پولی فقط روی منابع آزمایشی با تأیید و بودجه انجام شوند.
