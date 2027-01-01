# Candidate validation · بررسی نسخهٔ آزمایشی

## Reproduce the local checks

From `release/`, run `npm run test:restore` after installing dependencies. The drill uses two local SQLite stores. It restores the same server ID in two different accounts, reopens the destination and compares the digests. It also checks rejection of invalid input and counts outbound requests. Use `npm run test:kv-recovery` separately for KV. These checks use temporary data.

From a clean extraction use [the release checklist](release.md). After building the Worker, run `npm run test:a11y` in `release/`. This starts a disposable loopback demo, uses Chromium and axe-core with the local administrator fixture, and checks the landing page, sign-in, two directions, server details and eight sections at desktop and phone widths. It checks selected WCAG rules. It cannot establish screen reader usability or conformance.

For a registry-backed review run `npm audit --include=dev --include=optional --audit-level=high` and `npm audit signatures` in a clean install with registry access. See [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/). Do not rely on offline advisory counts.

Miniflare pins an older version of `ws`. The override in `release/package.json` selects [8.23.4](https://github.com/advisories/GHSA-25qv-j4h4-x525). On the next Miniflare upgrade, check `npm ls ws` and remove the override once the dependency resolves to a patched version on its own.

## Independent review before a public release

Give a second reviewer the candidate hash and the source-only archive. Use fictional data. Record the exact revision and test names, severity, reproduction and outcome. Keep private findings out of public issues.

- Check access boundaries for an administrator and viewer, expired login, revoked sessions and grants, a second account and a second browser. A failed access check must deny the action. Check the tests for operator requests, user preferences and unknown results.
- In both languages, test an empty account list and old Add buttons. They should open the panel without asking for a token in chat. With synthetic credentials, check that revoked and static sessions cannot change accounts. Inspect the return link, browser storage and bot replies for accidental disclosure.
- Check the allowlist, screenshots, dependency notices and workflow permissions. Compare the packaged files to a clean checkout. Review any intended repository history separately.
- Confirm that a requester can submit a report privately. If GitHub reporting is unavailable, verify a separate private maintainer contact before announcing a release. See [GitHub reporting instructions](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

## Recovery drill for an independently authorized test installation

Keep this separate from production. Use a new test namespace and empty control store with no provider credentials, webhook, schedules or live archive binding. Require the owner to verify isolation before writing any records. Do not restore real data. Start with the [operations guide](operations.md).

1. Record expected counts for synthetic accounts, access records, operator requests, pending receipts, unknown results and holds. Include two accounts with the same sample server ID.
2. Preserve a reference digest. Restore only to an empty test destination. Verify account separation, expiration, encryption and the approved exclusions. Check that restored operator access requires review and that no operations were replayed.
3. Confirm a corrupt or incomplete backup is rejected. Record recovery time, digest, counts and any gaps. Stop on an unexpected write, a missing hold or any real endpoint. Never mix this exercise with AWS migration or R2 activation.

## Physical devices and pilot

Use [the pilot](pilot.md) with [a blank score sheet](pilot-results.csv). A volunteer should use the local demo on their own machine. Do not expose the loopback preview to a network. For a phone use an independently approved private test environment. Do not paste credentials into the demo.

- Check VoiceOver on iPhone, TalkBack on Android and a desktop screen reader. Include RTL reading order, language switch, input descriptions, focus return, alert announcements and scrollable tables.
- At 200% browser zoom check the menu, help, login, view editor, view manager, details, creation, confirmation and bulk preview. Cancel all operations without submission.
- Treat any permission leak or wrong account selection as a stop condition. Record observed evidence and unresolved issues separately from automated test results.

<div dir="rtl" lang="fa">

## ترتیب بازبینی

ابتدا در پوشهٔ release با داده‌های محلی و آزمون‌های راهنمای نسخه شروع کنید. دستور `npm run test:a11y` به ساخت قبلی و مرورگر Chromium نیاز دارد. برای بررسی روز وابستگی‌ها از رجیستری رسمی استفاده کنید. نتایج آفلاین برای تأیید وضعیت روز کافی نیستند.

برای بازبینی مستقل، نسخه و هش بسته را ثبت کنید. تفاوت مجوزها، نشست باطل‌شده، درخواست‌های اپراتور، پیام محرمانه، رسید نامعلوم و وضعیت قفل را با دو حساب ساختگی بسنجید. هیچ داده‌ای از نصب اصلی منتقل نشود.

بازیابی ابری فقط در مقصد آزمایشی خالی با مجوز جداگانه انجام شود. نتیجه را با تعداد رکوردها، هش و نبود عملیات تکراری مقایسه کنید. اگر حساب اشتباه، مجوز ناخواسته یا مقصد واقعی دیدید، متوقف شوید. اجرای آزمون محلی جای بازیابی ابری مستقل را نمی‌گیرد.

در آزمون انسانی، رضایت داوطلب را بگیرید، هیچ اطلاعات شخصی ذخیره نکنید و فقط نتایج مشاهده‌شده را وارد برگه کنید. استفاده از گوشی و صفحه‌خوان واقعی را جدا از شبیه‌سازی ثبت کنید.

</div>

## Rehearse KV recovery locally

After `npm ci`, run `npm run test:kv-recovery` from `release/`. The drill starts a loopback API serving two temporary Miniflare namespaces, exercises both CLI commands, rejects a corrupt copy before writing and checks the restored bytes, metadata, expiry and an unrelated key after restart. No production identifiers or credentials are needed. These checks cover the local KV path. ControlPlane backups have a different format. Verify their complete input against a trusted digest before passing individual pages to the HTTP restore endpoint. A preview counts against the rate limit and a successful apply can create audit records.

برای تمرین بازیابی محلی، از پوشهٔ `release` فرمان `npm run test:kv-recovery` را اجرا کنید. اطلاعات این آزمون ساختگی است. پیش از بازیابی صفحه‌ای ControlPlane، تمام ورودی را با هش معتبر مبدأ تطبیق دهید. پیش‌نمایش HTTP می‌تواند شمارندهٔ محدودیت را تغییر دهد و بازیابی موفق رویداد ممیزی ثبت کند.
