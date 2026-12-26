# Contributing · مشارکت

Use [local setup](docs/local.md) first. Keep changes focused, include regression tests and describe any effect on permissions, data formats or recovery. Use synthetic fixtures only. For sensitive reports follow [SECURITY.md](SECURITY.md).

Work in `release/src/` for the Worker and `ui-prototype/` for the connected panel. Rebuild generated artifacts from source. From `release/` after `npm ci` run the relevant checks.

| Command | Coverage |
| --- | --- |
| `npm run check` | Build, type checks, backend and client tests |
| `node --import ./test/block-external-fetch.mjs --test test/doctor.test.mjs` | Focused preflight tests |
| `npm run verify:release` | Local release checks including workerd, SQLite, fixture and browser flows |
| `npm run test:matrix` | Browser engines after a build, with matching Playwright browsers installed |
| `npm run release` | Verify, then package the verified inputs |
| `npm run verify:package` | Rebuild and verify the extracted package, including dependency installation |

The release browser checks use Edge by default. Set `BROWSER_CHANNEL` for another supported installed channel. Stop any demo on the selected loopback port first. Packaging requires Python 3 available as `python` or via `PYTHON`. A changed input requires fresh verification.

Describe test commands, failures and skipped checks. For UI work include desktop and narrow-screen images with fixtures and check keyboard navigation, RTL and mixed-direction labels. Exclude local configs, logs, credentials, generated bundles and account data.

<div dir="rtl" lang="fa">

## مشارکت

از [اجرای محلی](docs/local.fa.md) شروع کنید. کد ورکر در `release/src/` و رابط در `ui-prototype/` است. فایل تولیدشده را ویرایش نکنید. برای هر تغییر آزمون مرتبط بنویسید و اثر بر دسترسی، داده و بازیابی را توضیح دهید. فقط از دادهٔ ساختگی استفاده کنید.

فرمان‌های جدول را پس از نصب از `release/` اجرا کنید. بررسی اصلی با `npm run check` و آزمون کامل محلی با `npm run verify:release` انجام می‌شود. پیش از آزمون، دمو را روی درگاه انتخابی ببندید. مرورگر پیش‌فرض Edge است. برای مرورگر نصب‌شدهٔ سازگار دیگر `BROWSER_CHANNEL` را تنظیم کنید. بسته‌بندی به پایتون ۳ نیاز دارد. پس از تغییر ورودی‌ها دوباره بررسی کنید.

آزمون‌های اجراشده، ناموفق و اجرا‌نشده را اعلام کنید. تغییرات رابط را با صفحه‌کلید، متن راست‌به‌چپ و ترکیبی و نمایشگر کوچک بسنجید. تصاویر نمونه را بدون اطلاعات واقعی بفرستید. فایل تنظیمات محلی، گزارش خام و اسرار را حذف کنید. [گزارش امنیتی](SECURITY.md) را خصوصی بفرستید.

</div>
