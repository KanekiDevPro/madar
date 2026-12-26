# Madar v1.0.0-rc.5 · Release candidate

Madar combines a Persian-first control panel and Telegram bot on a Cloudflare Worker. This pre-release is for testing the workflow with fictional accounts. Start with [the local demo](start.md). Open a server as a viewer, check a receipt and compare the administrator controls. The [short demo](images/demo.webm) begins with a rendered fixture reply from the bot and continues with a recording of the local web application.

## Changes since rc.1

- Production builds expose the default Worker and ControlPlane. Node tests use a separate source import for helpers.
- Configuration checks distinguish migration history from declarative exports. Code-only staging preserves resource identities and checks the target before preparing a local file.
- English error messages cover protected actions, stale preferences and uncertain outcomes. Creation confirmations include the selected region's price where available.
- Installation, upgrade and rollback guidance now includes expected costs and a troubleshooting table. See [the field guide](field-guide.md).

## Review rc.5

Run `npm test` in `release/` after installing dependencies. It builds the generated modules before running backend tests with external fetch blocked. Test the staged checkout separately with `npm run source:index`. This check requires Git. It never stages files or pushes changes.

The local KV drill uses a disposable store and both CLI entry points. The accessibility checks cover both themes in both languages. Check real devices, human comprehension and recovery in a separate environment before relying on these results for operations.

## Local checks introduced in rc.4

Run `node --test test/staged-release.test.mjs test/github-readiness.test.mjs test/regression-providers.test.mjs` in `release` after building. These checks also run inside the fixture gate. Test the installation prompt, cancellation, failure, offline fallback and standalone state with `node test/mobile-install.mjs`. Browser events are simulated. Verify installation and relaunch on real devices separately.

Run `node scripts/github-readiness.mjs` in `release` for the proposed label catalog. Pass one local JSON file with `labels` holding all existing label objects to list missing names. No labels are overwritten. The optional `hosted` object holds `repository` (owner/repo), `commit` (the resolved tag commit), `run` and `release`. Both records must include that repository. The run needs a positive numeric `id`, `workflow` equal to `ci.yml`, `head_sha`, `status` and `conclusion`. The release needs its resolved `commit`, `tag_name`, `draft`, `prerelease` and `published_at`. Check against the hosted records before using the preview. The tool only checks internal consistency. It never connects to GitHub.

## Before testing

Use the source-only ZIP from a trusted distribution and verify its SHA-256. Follow the [local build checklist](release.md) on a clean extraction. Test reports, runtime backups, test credentials for real systems and private deployment configurations do not belong in the repository. The passwords documented for the loopback demo are public fixtures.

## Limits and feedback

This candidate does not migrate AWS identities or enable remote archives. It carries no guarantee of a hosted CI run, independent human review, real-device accessibility or cloud recovery. English remains a preview. Report ordinary issues using the demo reproduction template. Use [private reporting](../SECURITY.md) for anything sensitive.

## Maintainer checklist

- Before enabling public access, verify a private reporting fallback, inspect the final Git index and history and confirm private CI. Attach local checksums from the verified revision. Only link hosted badges to an actual repository and release.
- After public access is authorized, enable and test private vulnerability reporting. Verify the release page and a clean source download before announcing it.
- Suggested labels include `bug`, `enhancement`, `documentation`, `panel`, `telegram`, `accessibility`, `localization`, `needs-reproduction`, `release-blocker`. Triage by impact and reproducibility. Keep sensitive reports private.

<a id="fa"></a>
<div dir="rtl" lang="fa">

## خلاصهٔ نسخه

در [راهنمای نصب](start.md#fa) با حساب مشاهده‌گر شروع کنید. جست‌وجوی سرور، مشاهدهٔ جزئیات و لغو عملیات را با دادهٔ ساختگی امتحان کنید. تغییرات این نسخه شامل جداسازی کد تست، بررسی تنظیمات، ترجمهٔ پیام‌های عملیاتی و راهنمای ارتقا است.

ترجمهٔ انگلیسی هنوز کامل نیست. آزمون‌های محلی برای تأیید عملکرد روی گوشی واقعی یا بازیابی در محیط ابری کافی نیستند. این نسخه مهاجرت AWS یا فعال‌سازی R2 را انجام نمی‌دهد. برای بازخورد عمومی از دادهٔ نمونه استفاده کنید و موارد امنیتی را از [مسیر خصوصی](../SECURITY.md) گزارش دهید.

</div>
