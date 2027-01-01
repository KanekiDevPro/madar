# Security · امنیت

## Report privately

Use [Report a vulnerability](https://github.com/KanekiDevPro/madar/security/advisories/new) to contact the maintainers privately. Keep details out of public issues, discussions and pull requests. If you cannot reach the maintainers privately, ask only how to contact them. Wait for a private reply before sending details.

In your private report, include the affected revision, component, role, impact and a minimal reproduction with synthetic data. Omit tokens, codes, webhook addresses, chat IDs, account identifiers, real IPs, raw logs and backups. We cannot promise a response time.

**Private contact on Telegram** — [@Mr_KanekiDev](https://t.me/Mr_KanekiDev). Start with a direct message asking the maintainer to acknowledge your request. Wait for a reply before sharing a redacted report. Do not use a public group or the server management bot.

## Upgrading from 1.0.0 or earlier

A password hidden by a Telegram spoiler is still part of the message. Older versions could also place passwords in DigitalOcean user data. Confirm that you have another way to sign in before rotating any affected credentials. Change active passwords at the provider or on the host, including anywhere you reused them. Remove old messages where possible and review sign-ins. An update cannot change an existing password or remove old metadata, exports or forwarded messages.

Never send root passwords or private SSH keys to the bot. The `/password` command is for signing in to the panel.

## Protect an installation

- Use separate secrets per environment and the least provider permissions required. Protect Telegram admin accounts and the first admin's static-login scope.
- Treat Worker administration, KV, control-plane exports and local backups as privileged. Preserve the encryption key separately. Changing it can make saved credentials unreadable and invalidate signatures.
- For suspected exposure, contain affected access, revoke compromised credentials and sessions, retain redacted evidence privately and reconcile activity with provider records. Plan key replacement with a recovery path before changing it.
- Review [trust boundaries](docs/architecture.md) and [role limits](docs/operations.md). Local tests do not establish production security.

<div dir="rtl" lang="fa">

## گزارش خصوصی

[گزارش خصوصی گیت‌هاب](https://github.com/KanekiDevPro/madar/security/advisories/new) را باز کنید. جزئیات را در گزارش عمومی، گفت‌وگو یا درخواست ادغام ننویسید. اگر مسیر خصوصی در دسترس نیست، فقط راه تماس را بپرسید و پیش از ارسال جزئیات منتظر پاسخ خصوصی بمانید.

در گزارش خصوصی نسخه، بخش، نقش، اثر و مراحل بازتولید با دادهٔ ساختگی را بفرستید. رمز، کد، نشانی وب‌هوک، شناسهٔ کاربر و حساب، IP واقعی، گزارش خام و پشتیبان را حذف کنید. زمان مشخصی برای پاسخ تضمین نمی‌کنیم.

**راه تماس خصوصی در تلگرام** — به [@Mr_KanekiDev](https://t.me/Mr_KanekiDev) پیام مستقیم بدهید. ابتدا فقط درخواست تأیید دریافت کنید. پس از پاسخ نگهدارنده، گزارش پاک‌سازی‌شده را در همان گفت‌وگوی خصوصی بفرستید. از گروه عمومی یا ربات مدیریت سرور استفاده نکنید.

### ارتقا از 1.0.0 و نسخه‌های قدیمی‌تر

رمزی که تلگرام زیر پوشش پیام مخفی می‌کند همچنان در پیام وجود دارد. در نسخه‌های قبلی ممکن بود رمز در داده‌های اولیهٔ سرور DigitalOcean هم باقی بماند. ابتدا از وجود راه ورود جایگزین مطمئن شوید. هر رمز متأثری را که هنوز معتبر است، روی سرور یا از طریق دیتاسنتر تغییر دهید. اگر همان رمز را جای دیگری به کار برده‌اید، آنجا هم عوضش کنید. پیام قدیمی را در صورت امکان پاک کنید و سابقهٔ ورودها را بررسی کنید. به‌روزرسانی مدار به‌تنهایی رمز قبلی را باطل نمی‌کند و نسخه‌های ارسال‌شده، فراداده یا بکاپ‌های قبلی را پاک نمی‌کند.

رمز root و کلید خصوصی SSH را به ربات نفرستید. فرمان `/password` برای ورود به پنل است.

### نگهداری امن

برای هر محیط اسرار جدا و کمترین مجوز لازم را به کار ببرید. از حساب مدیران تلگرام، دسترسی مدیریت ورکر، خروجی‌ها و کلید رمزگذاری محافظت کنید. در صورت افشا، دسترسی آسیب‌دیده را محدود و رمز و نشست مربوط را لغو کنید. شواهد پالایش‌شده را خصوصی نگه دارید و فعالیت را با سوابق ارائه‌دهنده بسنجید. پیش از تغییر کلید برای بازیابی برنامه داشته باشید، زیرا ممکن است اطلاعات قبلی خوانده نشوند. [معماری](docs/architecture.fa.md) و [محدودهٔ نقش‌ها](docs/operations.fa.md) را بخوانید.

</div>

## Verifying the reporting channel

Ask someone outside the maintainer team to send a fictional report after agreeing on a test. Check that a maintainer can receive and reply to it and that the report stays private. Keep the result in the release review. A visible button alone cannot confirm delivery.

## Credentials sent to Telegram before upgrading

1. Privately list affected accounts and servers by alias. Record the date, owner and completion of each action. Keep passwords, tokens and chat exports out of tickets and logs.
2. Treat any root password previously posted in chat as exposed. From a trusted console, confirm alternate access, replace it and any reused copies, and check login history and authorized keys. Verify that the replacement works before closing the console.
3. Review provider credentials sent in chat, including failed setup attempts. Provision a replacement with the minimum required permissions, verify account identity in the panel and retire the old credential at the provider. For an unverified AWS identity, stop and recover ownership separately. Preserve existing protections and receipts.
4. Review forwarded messages, notifications, exports and backups. Remove accessible copies and record any remaining exposure. Deleting a message or upgrading Madar cannot revoke a password or token.
5. Sign in again through Telegram after upgrading. In Settings check legacy storage, encrypt any remaining plaintext records and review panel sessions. Verify completion independently for every admin.

## پیگیری اطلاعاتی که قبلاً در تلگرام فرستاده‌اید

برای هر سرور یا حساب فقط نام مستعار، مسئول پیگیری و تاریخ انجام کار را ثبت کنید. رمز قبلی root را افشاشده فرض کنید. ابتدا از دسترسی جایگزین مطمئن شوید، سپس رمز و هر نسخهٔ تکراری آن را عوض کنید و سابقهٔ ورود و کلیدهای مجاز را بررسی کنید. کلید یا توکن ارسال‌شده در چت را پس از تأیید هویت حساب و کارکرد جایگزین، نزد ارائه‌دهنده باطل کنید. اگر هویت حساب AWS روشن نیست، ابتدا مالکیت حساب را جداگانه بررسی کنید. پاک‌کردن پیام و نصب نسخهٔ جدید به‌تنهایی اعتبار رمز قبلی را از بین نمی‌برد. نشست‌ها و وضعیت رمزگذاری هر مدیر را هم در تنظیمات پنل بررسی کنید.
