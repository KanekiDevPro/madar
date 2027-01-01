# Changelog

## 1.0.3 (unreleased)

Choose **Connect first account** after `/start`. The bot opens **Accounts and sessions** in the panel. Once you save the account, select it with `/accounts`. Set `BOT_USERNAME` to show a return link. Existing accounts stay available under **Settings**, alongside language and help.

- Public diagnostics return only `ok`. Update any checks that read individual settings. For details, send `/diagnostics` in a private admin chat.
- The panel explains whose accounts a static login can see. For a new installation, `npm run setup -- --new` creates a local Worker configuration.

برای اتصال اولین حساب، بعد از `/start` دکمهٔ «اتصال اولین حساب» را بزنید. کلید را در پنل ذخیره کنید و در ربات با `/accounts` حساب را فعال کنید. اگر `BOT_USERNAME` را تنظیم کنید، بعد از ذخیره دکمهٔ بازگشت به ربات هم دیده می‌شود. حساب‌ها، زبان و راهنما در تنظیمات ربات هستند.

- اگر برای پایش از عیب‌یابی عمومی استفاده می‌کنید، فقط مقدار `ok` را بخوانید. برای جزئیات، مدیر می‌تواند در چت خصوصی `/diagnostics` را بزند.
- پنل محدودهٔ دسترسی رمز ثابت را نشان می‌دهد. برای نصب تازه، دستور `npm run setup -- --new --fa` تنظیمات محلی ورکر را می‌سازد.

## [v1.0.2](https://github.com/KanekiDevPro/madar/releases/tag/v1.0.2)

Sign in through Telegram again after upgrading. Open **Settings → Accounts and sessions** to add an account, replace a token, encrypt older credentials or sign out other devices. The panel needs a Telegram admin session for these changes. If you sent a working credential in chat, replace it and revoke the old one.

- The bot generates a one-time code when you send `/password` in a private chat. Only the newest code for that admin works, for up to five minutes. Telegram message removal is best effort.
- Account changes now check for concurrent edits. Key rotation stops if Madar cannot verify that the replacement belongs to the same account.
- The panel keeps an operation locked when its outcome is uncertain. A matching, verified receipt lets you use the control again. Telegram receipts distinguish acceptance from completion.

پس از ارتقا دوباره از تلگرام وارد پنل شوید. در **تنظیمات ← حساب‌ها و نشست‌ها** می‌توانید حساب اضافه کنید، کلید عوض کنید، اطلاعات قدیمی را رمزگذاری کنید و نشست‌های دیگر را ببندید. اگر قبلاً کلیدی در چت فرستاده‌اید، آن را جایگزین کنید و کلید قبلی را باطل کنید.

- برای ورود، `/password` را به‌تنهایی در چت خصوصی ربات بفرستید. فقط آخرین کد همان مدیر تا پنج دقیقه و برای یک بار معتبر است. ممکن است تلگرام اجازهٔ حذف پیام را ندهد.
- پنل پیش از ذخیره، تغییر هم‌زمان فهرست حساب‌ها را بررسی می‌کند. اگر هویت حساب تأیید نشود، تعویض کلید متوقف می‌شود.
- اگر نتیجهٔ عملیات نامشخص باشد، پنل جلوی ارسال دوباره را می‌گیرد. رسید تأییدشدهٔ همان عملیات قفل را باز می‌کند. ربات هم پذیرش درخواست و تأیید تکمیل آن را جدا نشان می‌دهد.

## [v1.0.1](https://github.com/KanekiDevPro/madar/releases/tag/v1.0.1)

**If an older bot message contains a root password that still works, change it.** Updating Madar cannot invalidate an existing password or erase copies of a message.

- Telegram no longer asks for or sends root passwords. To create a Linode from the bot, save a public SSH key in the panel first. The bot shows its fingerprint and checks the key again before creation. Use the panel for Linode password resets and rebuilds.
- The panel accepts an SSH key alone for Linode. DigitalOcean requests no longer put passwords in droplet metadata. If you call the API directly, omit the DigitalOcean `password` field. Older clients that send a password receive HTTP 400.
- New panel sign-in links carry the one-time code in the URL fragment. Existing links still expire on their original schedule. The error journal filters credentials on both read and write.

## [v1.0.0](https://github.com/KanekiDevPro/madar/releases/tag/v1.0.0)

- Telegram names the action on the confirmation button and explains the risk before a destructive change. Each recipient gets operation alerts in their own language when a preference is available.
- The dashboard distinguishes costs that have yet to load, failed requests and totals that cannot be compared. The panel has clearer wording for sync status, alerts and incomplete Telegram messages.
- A new recovery test restores two accounts with the same server ID into a separate SQLite store, restarts it and verifies the records without replaying operations.
- The [local walkthrough](docs/walkthrough.md) now includes a short recording, new screenshots and an IP search you can follow in the demo.

## [v1.0.0-rc.5](https://github.com/KanekiDevPro/madar/releases/tag/v1.0.0-rc.5) · First public preview

- Verify the staged file list, modes and contents before packaging a public checkout.
- Build the panel before npm test and catch impossible numeric schedule fields during setup.
- Translate additional review errors, keep keyboard focus during installation and report the pending browser prompt.
- Exercise both themes in each language, revoked sessions, reissued grants and a local KV round trip across a restart.
- Include a private reporting contact in [SECURITY.md](SECURITY.md) and direct sensitive reports away from public forms.

## Earlier development builds

These versions were used for local testing. The first public download is rc.5.

### v1.0.0-rc.4

- Use the selected region's price in Telegram receipts as well as confirmations. Add bilingual warnings and keep IP updates in the original language.
- Improve English panel feedback, signed-out installation guidance, offline recovery and keyboard checks.
- Skip catalog requests for rows missing plan IDs. Check simultaneous account reads with overlapping IDs and a denied account.
- Rehearse advancement and recovery with stage-specific observations. Preview labels and validate badge inputs entirely offline.

### v1.0.0-rc.3

- Add actionable setup guidance, a configuration reference, upgrade safeguards and a fail-closed code-only rollout planner.
- Translate additional panel failures and Telegram creation confirmations. Keep regional prices, role checks and callback identities intact.
- Pin the CI actions, check registry signatures and include a release checklist for source verification.

### v1.0.0-rc.2

- Restrict the production entry point to the Worker and ControlPlane. Import test helpers only from source.
- Validate one explicit Durable Object lifecycle. Preserve the recorded storage backend and migration history. Prefer a version override when no version URL was advertised.

### v1.0.0-rc.1

- Use the stored language of each operator for request decisions and referrals. Keep free-form notes intact and use Persian when a preference is missing or unreadable.
- Allow active delegated users to choose English or Persian with `/language` in private chats without enabling administrator controls. Localize account lists and request feedback.
- Cover mixed languages, revoked access, escaped notes, preference storage failures and duplicate decisions in offline Telegram tests.

### v1.0.0-beta.4

- Require Node.js 22.19.0 or later to match the pinned development tools. Check the boundary in the setup tests.
- Center non-interactive status messages so saving a budget leaves navigation available.
- Translate Telegram update states in the English activity panel, including loading, errors and stale data.
- Localize the admin request queue, grant responses and review actions. Check that revoked operators cannot use an earlier approval.
- Allow minor edge rendering differences when comparing the reopened login dialog. The browser check still rejects changes to image dimensions and visible shifts.

### v1.0.0-beta.3

- Update Wrangler and Miniflare to move development tooling to ws 8.23.1. Add a registry audit and a comparison of tracked files with the source allowlist in CI.
- Stop token prompts when temporary state cannot be saved. Give cleanup guidance when Telegram cannot delete a token, including failed validation. Omit raw KV exception messages from the shared storage helpers.
- Extend the offline configuration check for private variables, calendar dates and malformed migrations.
- Restore keyboard access to scrollable history tables. Derive accessible button names from their visible labels. Add a bilingual axe-core demo check.
- Localize snapshot controls and additional server setup prompts. Preserve server IDs, action references and routes.
- Add a recovery and independent review checklist and a blank feedback sheet. Real account checks, a live deployment and publication are outside this candidate.

### v1.0.0-beta.2

- Check package metadata, local prerequisites and an optional private deployment configuration with `npm run setup`. Run the local configuration check before deployment.
- Add role-specific first-account instructions, a three-step guide, glossary and installed version in panel settings. Show the same version in Telegram `/about` and add bilingual warning review guidance.
- Test both help menus, failed credential-message cleanup, stale search buttons, cancellation, card geometry, dialog reopening and compact first visits with simulated accounts.
- Add a reviewed source list, deterministic ZIP command, a bilingual setup guide, refreshed screenshots and a local walkthrough recording.
- No automatic deployment, account migration, new cloud provider or remote archive activation.

### v1.0.0-beta.1

- Require an explicit negative revocation check before accepting a signed session.
- Save comparison limits only on request, with currency and role isolation, revision checks and a clear option. Display resets also remove saved limits.
- Split previously merged map markers. Add coverage for secondary regions and ignore malformed Linode image IDs.
- Extend the English interface, alerts, Telegram command guidance and inline navigation. Escape dynamic password content separately from Telegram formatting.
- Cover command and account navigation, role boundaries, comparison preferences and translated prompts with local fixtures.

### Earlier local changes after 173

- Standardized Latin digits in both panel languages, including Persian calendar dates and the budget ring. Search still accepts Persian and Arabic numerals.
- Separated overview status into metric cards. Extended English messages for the reports, operational warnings and private Telegram health and receipt checks.
- Added Apache-2.0 and packaged notices.

- Added a responsive navigation rail, a light and dark workspace, and updated card, table and dialog styling.
- Added an approximate region map, observed traffic ranking and an optional spending comparison. The comparison never sets a provider or Telegram budget.
- Added an English interface preview and Persian default, a guided introduction, local preflight checks and a six-server loopback demo.
- Added private Telegram language preferences, first-account guidance, help, about and redacted diagnostics.
- Added a local contributor guide, a security reporting process and a private usability checklist.

These changes do not enable an R2 archive or migrate AWS identities. No deployment or hosted release is implied.
