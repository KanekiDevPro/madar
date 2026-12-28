# Contributing to Madar

A useful bug report can be as short as “I signed in as `local-viewer`, searched for `192.0.2.42` and the server list stayed empty.” Include the version and browser or Telegram client. Use the [demo](docs/start.md) for examples. If you found a way to see another account’s data, [report it privately](SECURITY.md).

## Making a change

Edit the Worker in `release/src/` and the panel in `ui-prototype/`. The build generates the dashboard module and the files under `release/dist/`.

```sh
cd release
npm ci
npm run check
```

| If you changed | Also run |
| --- | --- |
| A panel flow | `npm run test:browser` after the build |
| Layout, labels or keyboard navigation | `npm run test:a11y` and `npm run test:matrix -- --html dist/dashboard.html` |
| Backups, locks or receipts | `npm run test:restore` and `npm run test:kv-recovery` |
| Files included in the public ZIP | Update `scripts/public-files.json` and run `npm run source:index` after staging |

See [local setup](docs/local.md) for browser requirements. Stop the demo before running the browser tests. Use fictional accounts and keep tokens, traces, local configuration and backups out of the diff.

In your pull request, explain how to reproduce the old behavior, what changed and which checks you ran. If permissions or stored data changed, include the upgrade and rollback steps. Screenshots help with layout changes. Please check both writing directions and a narrow viewport.

## مشارکت به فارسی

می‌توانید گزارش و درخواست ادغام را به فارسی بنویسید. برای بازتولید مشکل از [دموی محلی](docs/start.md#fa) استفاده کنید. نسخه، نقش کاربر، کاری که انجام دادید و نتیجه‌ای را که انتظار داشتید بنویسید. اگر موضوع به دسترسی یا افشای اطلاعات مربوط است، [خصوصی گزارش دهید](SECURITY.md).

کد پنل در `ui-prototype/` و کد ربات و ورکر در `release/src/` است. تغییر را در کد اصلی انجام دهید و از پوشهٔ `release/` آزمون‌های جدول را اجرا کنید. اگر تستی اجرا نشد، دلیلش را بنویسید. برای تغییر ظاهری، یک تصویر باریک و یک تصویر دسکتاپ با دادهٔ ساختگی کافی است.
