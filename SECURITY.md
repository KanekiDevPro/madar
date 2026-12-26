# Security · امنیت

## Report privately

Use **Security → Report a vulnerability** in this repository when available. Keep details out of public issues, discussions and pull requests. If you cannot reach the maintainers privately, ask only how to contact them. Wait for a private reply before sending details.

In your private report, include the affected revision, component, role, impact and a minimal reproduction with synthetic data. Omit tokens, codes, webhook addresses, chat IDs, account identifiers, real IPs, raw logs and backups. No support window or response deadline is promised for this release candidate.

**Private contact on Telegram** — [@Mr_KanekiDev](https://t.me/Mr_KanekiDev). Start with a direct message asking the maintainer to acknowledge your request. Wait for a reply before sharing a redacted report. Do not use a public group or the server management bot.

## Protect an installation

- Use separate secrets per environment and the least provider permissions required. Protect Telegram admin accounts and the first admin's static-login scope.
- Treat Worker administration, KV, control-plane exports and local backups as privileged. Preserve the encryption key separately. Changing it can make saved credentials unreadable and invalidate signatures.
- For suspected exposure, contain affected access, revoke compromised credentials and sessions, retain redacted evidence privately and reconcile activity with provider records. Plan key replacement with a recovery path before changing it.
- Review [trust boundaries](docs/architecture.md) and [role limits](docs/operations.md). Local tests do not establish production security.

<div dir="rtl" lang="fa">

## گزارش خصوصی

اگر در بخش Security مخزن گزینهٔ «Report a vulnerability» فعال است، از آن استفاده کنید. جزئیات را در گزارش عمومی، گفت‌وگو یا درخواست ادغام ننویسید. اگر مسیر خصوصی در دسترس نیست، فقط راه تماس را بپرسید و پیش از ارسال جزئیات منتظر پاسخ خصوصی بمانید.

در گزارش خصوصی نسخه، بخش، نقش، اثر و مراحل بازتولید با دادهٔ ساختگی را بفرستید. رمز، کد، نشانی وب‌هوک، شناسهٔ کاربر و حساب، IP واقعی، گزارش خام و پشتیبان را حذف کنید. برای این نامزد انتشار بازهٔ پشتیبانی یا زمان پاسخ تضمین نشده است.

**راه تماس خصوصی در تلگرام** — به [@Mr_KanekiDev](https://t.me/Mr_KanekiDev) پیام مستقیم بدهید. ابتدا فقط درخواست تأیید دریافت کنید. پس از پاسخ نگهدارنده، گزارش پاک‌سازی‌شده را در همان گفت‌وگوی خصوصی بفرستید. از گروه عمومی یا ربات مدیریت سرور استفاده نکنید.

برای هر محیط اسرار جدا و کمترین مجوز لازم را به کار ببرید. از حساب مدیران تلگرام، دسترسی مدیریت ورکر، خروجی‌ها و کلید رمزگذاری محافظت کنید. در صورت افشا، دسترسی آسیب‌دیده را محدود و رمز و نشست مربوط را لغو کنید. شواهد پالایش‌شده را خصوصی نگه دارید و فعالیت را با سوابق ارائه‌دهنده بسنجید. پیش از تغییر کلید برای بازیابی برنامه داشته باشید، زیرا ممکن است اطلاعات قبلی خوانده نشوند. [معماری](docs/architecture.fa.md) و [محدودهٔ نقش‌ها](docs/operations.fa.md) را بخوانید.

</div>

## Maintainer checks

Before public access, verify the fallback contact and review the history of the branch you intend to share. After opening the repository, enable private reporting on GitHub and confirm delivery from a non-maintainer account. A template cannot enable the feature.

Confirm a maintainer can receive a private test report and a second reviewer can triage it. Keep the project private until the owner has verified this path. Use a fictional report with no credentials. Confirm that the report is invisible to ordinary readers. Never publish a real report as an issue to test delivery.

For an independent review, use a disposable local copy. Review role scoping, webhook verification, session expiry, explicit revocation decisions, cross-origin handling, recovery of grants, replay protection, exported files and the release workflow. Record revision, scope, evidence, severity and retest status privately. Do not probe deployed installations or import production data.
