# پشتیبان KV و برگرداندن محلی/اختیاری

هیچ‌یک از ابزارها در زمان تهیهٔ این تحویل به حساب واقعی اجرا نشده‌اند. Node >=22 لازم است؛ وابستگی جدید ندارند.

## export فقط‌خواندنی

توکن محدود به همان حساب/namespace با مجوز **Workers KV Storage Read** را فقط در محیط محلی با نام `CF_KV_API_TOKEN` قرار دهید؛ مقدار را در خط فرمان، چت، Git یا گزارش ننویسید. برای export مجوز Write لازم نیست.

```bash
mkdir -p backups
node scripts/kv-export.mjs --account YOUR_ACCOUNT_ID --namespace YOUR_EXISTING_KV_ID --file backups/before.kv-export.jsonl
```

اسکریپت فقط `GET /keys` (تمام صفحه‌ها) و `GET /values/{encoded-key}` می‌فرستد؛ هیچ PUT، POST یا DELETE ندارد. فایل JSON Lines شامل header نسخه‌دار، رکوردهای base64 بایت‌به‌بایت، metadata، expiration مطلق و footer تعداد/SHA-256 است. ابتدا فایل partial خصوصی ساخته می‌شود؛ تنها پس از پایان موفق فایل نهایی ایجاد می‌شود. فایل موجود overwrite نمی‌شود؛ خطای API یا کلید حذف‌شده/منقضی‌شده عملیات را ناموفق می‌کند؛ کلید جاافتاده را موفق فرض نمی‌کند. برای فایل‌سیستم بدون hard-link، export شکست می‌خورد و باید مسیر محلی دیگری انتخاب شود.

**این snapshot اتمیک نیست:** KV eventual consistency دارد. قبل از export، نوشتن از پنل/تلگرام، cron و هر نویسندهٔ دیگر را با هماهنگی متوقف کنید، منتظر انتشار تغییرات بمانید و زمان شروع/پایان را ثبت کنید. تغییر همزمان metadata/value ممکن است سازگاری را خراب کند. export به‌تنهایی DO، Secrets، cron، bindings یا منابع provider را ذخیره نمی‌کند.

فایل ممکن است token، نشست یا **رمز root قدیمی** داشته باشد. الگوهای `*.kv-export.jsonl`، partial و پوشهٔ `backups/` در `.gitignore` هستند، اما این رمزنگاری نیست؛ فایل را خارج از پوشهٔ public، با ACL خصوصی و ذخیره‌سازی رمزنگاری‌شده نگه دارید. mode=0600 در Unix اعمال می‌شود؛ در Windows دسترسی پوشه را خودتان محدود کنید. مقدار backup را در Git یا چت نگذارید.

## import: ابتدا dry-run بدون شبکه

```bash
node scripts/kv-import.mjs --account YOUR_ACCOUNT_ID --namespace TARGET_KV_ID --file backups/before.kv-export.jsonl
```

dry-run کل فایل، footer، checksum، نوع‌ها و تکرار کلید را بررسی می‌کند؛ هیچ درخواست شبکه‌ای نمی‌فرستد. برای آزمون واقعی ابتدا namespace آزمایشی انتخاب کنید. import نیازمند توکن محدود **Workers KV Storage Write** است؛ Read-only export را با این توکن اجرا نکنید.

فقط پس از تأیید هدف و توقف نویسنده‌ها، به انتخاب خودتان:

```bash
node scripts/kv-import.mjs --account YOUR_ACCOUNT_ID --namespace TARGET_KV_ID --file backups/before.kv-export.jsonl --apply --confirm TARGET_KV_ID
```

`--confirm` باید دقیقاً ID مقصد باشد. import کلیدهای موجود را overwrite می‌کند ولی **هیچ کلیدی را حذف نمی‌کند**؛ کلیدهای اضافهٔ مقصد می‌مانند، پس restore دقیق به وضعیت قدیم نیست. هر درخواست فقط یک کلید با base64 می‌نویسد تا اندازهٔ bulk محدود بماند. metadata و expiration مطلق حفظ می‌شوند؛ expiration گذشته یا کمتر از ۶۰ ثانیهٔ آینده skip و شمارش می‌شود، نه تمدید TTL. این کار کلید موجود مقصد را هم حذف نمی‌کند. import اتمیک نیست؛ در شکست، writeهای قبلی باقی می‌مانند و ابزار با کد غیرصفر متوقف می‌شود، retry خودکار ندارد. فایل هنگام import تغییر نکند.

**بازگرداندن backup قدیمی می‌تواند رمز watch، نشست یا تنظیم schedule قدیمی را برگرداند.** نسخهٔ جدید watch ناامن را حذف می‌کند و نشست KV قدیمی را نمی‌پذیرد؛ نسخهٔ قدیمی ممکن است چنین حفاظتی نداشته باشد. قبل از rollback امنیت این داده‌ها را بررسی کنید. audit جدید DO و checkpoint عملیات با import KV برنمی‌گردند.

## شواهد محلی

`node --test test/kv-tools.test.mjs` همان CLIها را با HTTP server محلی و credential ساختگی اجرا می‌کند: چندصفحه‌ای، کلید Unicode/اسلش، مقدار خالی و binary، metadata/expiration، GET-only، عدم overwrite، dry-run بدون شبکه، تأیید import، فایل ناقص و خطای دریافت مقدار. هیچ حساب واقعی آزموده نشده است.

## منابع رسمی

- [List keys و cursor](https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/subresources/keys/methods/list/)
- [Get raw value](https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/subresources/values/methods/get/)
- [Bulk write و base64](https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/methods/bulk_update/)
- [expiration و حدود KV](https://developers.cloudflare.com/kv/api/write-key-value-pairs/)
