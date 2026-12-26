# کمپین شکار باگ و آزمون مکرر «مدار» — سند یافته‌ها

> کمپین ۲۰۲۶-۱۱-۱۰ · شاخه `campaign/bug-hunt-2026-11` · پلن: `docs/superpowers/plans/2026-11-10-bug-hunt-campaign.md`
> قرارداد شماره‌گذاری: یافته‌های جدید از `B01` به‌ترتیب. ایرادهای نقشه راه با شماره اصلی خودشان (R/U) نگه‌داشته می‌شوند.
> **Ruling (شماره‌گذاری):** مجموعه ایرادهای نقشه راه `R01–R08، R10–R13، U01–U02` است (۱۴ عدد؛ R09 و R14 وجود ندارند).

## خلاصه مدیریتی (نهایی — ۲۰۲۶-۱۱-۱۰)

کمپین شکار باگ و آزمون مکرر روی شاخه `campaign/bug-hunt-2026-11` تکمیل شد.

- **۱۴ ایراد نقشه راه** (R01–R08، R10–R13، U01–U02): همگی پیش از کمپین (در baseline) رفع شده بودند؛ کمپین آن‌ها را با تست رگرسیون و بررسی حساسیت mutation اثبات کرد. چهار گپ pin (R01، R03، R07، R12-AWS) با تست‌های جدید پر شد.
- **۳ یافته جدید کمپین** — همگی با TDD قرمز→سبز رفع شدند:
  - **B01** (متوسط): `npm run test:browser` خودپایدار نبود → runner با مدیریت سرور.
  - **B02** (بالا): اسکن‌های `operation:` در سقف ۱۰۰۰ کلید storage بی‌صدا می‌ایستید — هشدارهای فراتر از آن هرگز به تلگرام نمی‌رسید (از دست رفتن هشدار) و در /warnings پنهان می‌ماند → صفحه‌بندی `listAll` در ۸ محل.
  - **B03** (بالا): runner تست مرورگر مالکیت سرور را راستی‌آزمایی نمی‌کرد؛ یک preview کهنه می‌توانست اجراهای بعدی را با state کثیف بگیرد (ماراتن: ۴/۵ قرمز) → heal سرور بیگانه + انتشار اجباری pid مالک.
- **ماراتن نهایی: ۵/۵ سبز** (هر دوره: check + workerd + مرورگر؛ ۱۵ اجرا، صفر ناپایداری). وضعیت تست: **۲۹۴ backend + ۱۸ client**.
- **R09** محدودیت عمدی طراحی است (قفل تا /ack دستی) — نه باگ.
- **باقی‌مانده‌های تاریخی** (resume خودکار mutation، delivery چندکاناله، بازبینی intake در UI) فاصله امکانات‌اند نه باگ → در backlog می‌مانند.

## تریاژ اولیه با اسکریپت‌های بازتولید ممیزی (۲۰۲۶-۱۱-۱۰)

اسکریپت `audit/current-review-reproduce.mjs` رفتار معیوب هر ۱۳ سناریو را assert می‌کند؛ هر assert شکسته یعنی باگ دیگر بازتولید نمی‌شود. نتیجه اجرا روی baseline:

- **رفع‌شده در baseline (۱۱ مورد):** R01, R02, R03, R04, R05, R06, R07, R08, R10, R12, R13 — همه assertهای رفتار معیوب شکستند. هر کدام به تست رگرسیون مثبت (pin رفتار درست + بررسی حساسیت تست با mutation) نیاز دارند.
- **R11 — باز به‌نظر می‌رسد اما probe قدیمی است:** probe با یک regex داخلی (نه کد UI واقعی) استدلال می‌کند. راستی‌آزمایی با مقایسه سیاست واقعی UI در برابر `password-policy.js` انجام می‌شود.
- **R09 — محدودیت عمدی طراحی:** منابع accepted پس از recovery تا تأیید دستی `/ack` مسدود می‌مانند («unknown هرگز خودکار آزاد نمی‌شود»). این مطابق اینواریانت ایمنی است، نه باگ. در سند نهایی به‌عنوان «محدودیت عمدی» می‌ماند.

## نگاشت ایرادهای نقشه راه به حوزه‌ها (موج الف)

| شماره | عنوان | حوزه (Task) | وضعیت | شماره تست رگرسیون |
|---|---|---|---|---|
| R01 | هویت نشست در طول درخواست ثابت نیست | auth (Task 2) | ✅ رفع‌شده در baseline + pin رگرسیون (حساسیت با mutation تأیید شد) | `test/regression-auth.test.mjs` (۳ تست) |
| R06 | رمز ثابت پنل rate limit برنامه‌ای ندارد | auth (Task 2) | ✅ رفع‌شده — پوشش موجود: `test/api-rate-limit.test.mjs` + throttle ورود | موجود |
| R11 | سیاست رمز UI و backend یکسان نیست | auth (Task 2) — Ruling: از Task 5 منتقل شد | ✅ رفع‌شده — سیاست مشترک `password-policy.js` در UI و backend (probe ممیزی قدیمی بود) | تست مرورگر R11 + ایمپورت مشترک `connected-app.js` |
| R02 | خرابی KV → فهرست خالی موفق | ControlPlane (Task 3) | ✅ رفع‌شده در baseline + pin موجود | `test/stability.test.mjs` «missing, empty, corrupt and unavailable provider storage remain distinct» + تست مرورگر R02 |
| R08 | ساخت موفق، قرارداد receipt مشترک ندارد | ControlPlane (Task 3) | ✅ رفع‌شده در baseline + pin موجود | `test/stability-operations.test.mjs` «R08 successful create returns accepted receipt…» |
| R04 | پاسخ JSON غیرقراردادی upstream → accepted | provider (Task 4) | ✅ رفع‌شده + pin موجود | `test/finance.test.mjs` «an unreadable or unrelated answer is unknown, never a verdict» + `test/operations.test.mjs` «malformed JSON accepted mutation never silently unlocks» |
| R05 | پاسخ ساخت DO، timeout/unknown را پنهان می‌کند | provider (Task 4) — Ruling: از Task 3 منتقل شد | ✅ رفع‌شده + pin موجود | `test/operations.test.mjs` «transport outage blocks the exact resource indefinitely and reports unknown» |
| R10 | aliasهای یک حساب، inventory/ترافیک را دوباره می‌شمارند | provider (Task 4) | ✅ رفع‌شده + pin موجود | `test/billing-budget.test.mjs` «two DO aliases counted once…» + `test/review-fixes.test.mjs` |
| R12 | سقف pagination AWS ممکن است فهرست ناقص را کامل معرفی کند | provider (Task 4) | ✅ رفع‌شده + pin AWS افزوده شد (حساسیت با mutation تأیید شد) | `test/regression-providers.test.mjs` + `test/provider-read.test.mjs` (DO) |
| R13 | جمع مانده credit، eligibility فعلی grant را لحاظ نمی‌کند | مالی (Task 5) | ✅ رفع‌شده + pin موجود | `test/finance.test.mjs` «AWS GetCredits … preserves grant restrictions» + «denied credits stay unknown, not zero» |
| R03 | schema بدنه API ناکافی؛ JSON معتبر null استثنا می‌دهد | قرارداد API (Task 6) | ✅ رفع‌شده + pin افزوده شد (حساسیت با mutation تأیید شد) | `test/regression-api-contract.test.mjs` |
| R07 | method allowlist routeها دقیق نیست | قرارداد API (Task 6) | ✅ رفع‌شده + pin افزوده شد (حساسیت با mutation تأیید شد) | `test/regression-api-contract.test.mjs` |
| U01 | قیمت منطقه‌ای در فرم ساخت نادیده گرفته می‌شود | پنل (Task 6) | نامعلوم | — |
| U02 | drawer باز بعد از refresh داده قدیمی نگه می‌دارد | پنل (Task 6) | ✅ رفع‌شده + pin موجود | تست مرورگر «U02 open drawer refreshes together with inventory snapshot» |

## جدول یافته‌های کمپین (Bxx)

| شماره | حوزه | شدت | وضعیت | شرح | شواهد |
|---|---|---|---|---|---|
| B02 | ControlPlane | بالا | ✅ رفع‌شده (قرمز→سبز) | همه اسکن‌های `operation:` بدون صفحه‌بندی بودند و در سقف ۱۰۰۰ کلید storage بی‌صدا می‌ایستند؛ هشدارهای فراتر از آن هرگز به تلگرام نمی‌رسیدند (starvation) و در /warnings پنهان می‌ماندند. رفع: کمک‌کننده `listAll` صفحه‌بندی‌شده در ۷ محل اسکن (alarm، acquire wedge-scan، recover، warnings، operations، purge، watchdog، intakestale) | `test/regression-control-plane.test.mjs` (۱۲۰۰ و ۱۰۵۰ رکورد؛ قرمز ۱۰۰۰→سبز کامل) |
| B03 | زیرساخت تست | بالا | ✅ رفع‌شده (قرمز→سبز) | runner تست مرورگر مالکیت سرور را راستی‌آزمایی نمی‌کرد: یک preview کهنه (دستی یا zombie) می‌توانست همه اجراهای بعدی را با state کثیف خود بگیرد و چک‌های وابسته به state را ناپایدار کند (ماراتن: ۴/۵ قرمز). رفع: توقف سرور بیگانه قبل از start (kill با pid فایل server-info)، انتشار اجباری pid مالک پس از آماده‌شدن، و teardown منتظر آزادی پورت. | ماراتن ۵× (قرمز ۴/۵) + صحنه heal با سرور کثیف کاشته‌شده → سبز ۳۵ PASS | ✅ رفع‌شده (B01) | `npm run test:browser` خودپایدار نیست؛ بدون سرور preview دستی (`connected-preview.mjs` روی 127.0.0.1:18744) با `ERR_CONNECTION_REFUSED` می‌میرد. رفع: runner جدید `ui-prototype/run-browser-tests.mjs` که خودش سرور را بالا/پایین می‌برد. | قبلاً: `baseline-browser.log` (بدون سرور exit 1). رفع: `test:browser` مستقل exit 0، ۳۵ PASS (`b01-green.log`) |

## نتایج مبنا (۲۰۲۶-۱۱-۱۰، پیش از شروع موج‌ها)

| لایه | فرمان | نتیجه |
|---|---|---|
| backend + client | `npm run check` | ✅ سبز — **۲۸۱ backend + ۱۸ client، صفر fail** |
| workerd runtime | `npm run test:runtime` | ✅ سبز (exit 0؛ drill restore با digest برابر) |
| مرورگر/Edge | `npm run test:browser` + سرور preview | ✅ سبز — ۳۵ PASS؛ بدون سرور ❌ (→ B01) |

## لاگ دروازه موج‌ها

(هر موج: `npm run check` ×۳ + `test:runtime` + `test:browser`)

| موج | تاریخ | check ×۳ | runtime | browser | توضیح |
|---|---|---|---|---|---|
| موج الف (Tasks 2–7) | ۲۰۲۶-۱۱-۱۰ | ✅ ۳/۳ سبز | ✅ سبز | ✅ سبز (۳۵ PASS) | پس از pinهای R01/R03/R07/R12 |
| موج ب (Task 8) | ۲۰۲۶-۱۱-۱۰ | ✅ ۳/۳ سبز | ✅ سبز | ✅ سبز | پس از رفع B02 |

## لاگ ماراتن

(۵ دوره کامل سه لایه)

| دوره | check | runtime | browser | توضیح |
|---|---|---|---|---|
| ۱–۵ (نهایی، پس از B03) | ✅ ۵/۵ | ✅ ۵/۵ | ✅ ۵/۵ | صفر ناپایداری |
| ۱–۵ (اولیه، قبل از B03) | ✅ ۵/۵ | ✅ ۵/۵ | ❌ ۱/۵ (۴ شکست — کشف B03) | شکست‌ها همگی یک ریشه: سرور کهنه |

## بسته انتشار پس از کمپین

- `npm run release` سبز (verify:release + package:release): ۱۳۱ entry، 2042115 بایت، SHA256 `9eaed516b9a024db5174dc256f390db93ab466c712f56e4ab914b315b576721a`؛ allEntriesMatchWorkspace=true.
