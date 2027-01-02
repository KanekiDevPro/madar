# راهنمای نصب و نگهداری مدار · Deployment reference

[شروع محلی](start.md) · [Operations](operations.md) · [محدودهٔ نقش‌ها](operations.fa.md) · [آزمون قبل از انتشار](validation.md)

<a id="install"></a>

## First install

For a new Worker, start with the [README commands](../README.md#install). The wizard creates `release/wrangler.deploy.json` without contacting Cloudflare. It sets the first migration tag to `v1` and leaves scheduled work off. It cannot tell whether a Worker name or a KV namespace is already in use. [Upgrading an existing installation?](#upgrade)

1. From `release/`, run `npm run setup -- --installed --config wrangler.deploy.json`. Compare the Worker name and KV ID with the empty namespace in your Cloudflare account. The expected bindings are `KV` and `CONTROL_PLANE` (SQLite class `ControlPlane`).
2. When you are ready to put the new Worker online, review [costs](#capacity-and-costs) and confirm the target account. Sign in with `npx wrangler login` and run `npm run deploy` from a clean Git checkout. This step uploads the Worker. Keep the HTTPS address Wrangler prints.
3. In the Worker's private settings, save `BOT_TOKEN`, a separate `WEBHOOK_SECRET` (for example, 32 random bytes encoded as hex) and a separate random `ENCRYPTION_KEY` as secrets. Keep a recovery copy of the encryption key. Set `ADMIN_ID` to your numeric Telegram ID, `APP_ORIGIN` to the HTTPS origin and `PANEL_URL` to the same address with a trailing slash. To show a return link, set `BOT_USERNAME` to the public username assigned to this bot by BotFather. Static passwords are optional.
4. Use [setWebhook](https://core.telegram.org/bots/api#setwebhook) from a trusted private client. Use your Worker’s HTTPS address outside `/api/`, the same `WEBHOOK_SECRET` as `secret_token` and enable `message` and `callback_query`. Keep the bot token out of logs. Check [getWebhookInfo](https://core.telegram.org/bots/api#getwebhookinfo) for delivery errors.
5. In a private admin chat send `/diagnostics`, then `/start`. Choose **Connect first account**, check the panel address and enter a read-only token in **Accounts and sessions**. Return to the bot with `/accounts` and select the account. Missing scheduled runs are expected until you configure cron.

<div lang="fa" dir="rtl">

## اولین اتصال مستقل

برای آزمون اولیه فقط از دموی محلی استفاده کنید. مسیر زیر برای مالک یک نصب جداگانه است. اگر فقط پنل را می‌خواهید ببینید، به [راهنمای شروع](start.md) برگردید. نمودارها مراحل را نشان می‌دهند و تصویر حساب واقعی نیستند.

</div>

```mermaid
flowchart LR
  F["@BotFather • /newbot"] --> N["Name + unique username ending in bot"]
  N --> T["BOT_TOKEN in Worker secrets"]
  W["Dedicated Worker"] --> K["KV binding • KV"]
  W --> D["CONTROL_PLANE • ControlPlane • SQLite"]
  W --> S["Independent secrets • no cron during setup"]
  S --> H["HTTPS endpoint"]
  T --> H
```

<div lang="fa" dir="rtl">

1. در [BotFather](https://t.me/BotFather) فرمان `/newbot` را بزنید، نام و شناسهٔ یکتا بدهید. توکن را فقط در محل امن نگه دارید. برای نصب آزمایشی، ربات مجزا بسازید. هر ربات در یک زمان فقط یک وب‌هوک فعال دارد.
2. در Cloudflare یک نام آزاد برای ورکر انتخاب کنید و یک فضای KV خالی بسازید. [دستورهای نصب تازه](../README.fa.md#install) را اجرا کنید. راه‌انداز فایل محلی `wrangler.deploy.json` را می‌سازد. بررسی کنید که `KV` به همان فضای خالی و `CONTROL_PLANE` به کلاس `ControlPlane` وصل باشد. در نصب تازه زمان‌بندی خاموش است.
3. در پوشهٔ `release` دستور زیر را اجرا کنید و نام ورکر و شناسهٔ KV را با حساب خودتان تطبیق دهید.

</div>

```sh
npm run setup -- --installed --fa --config wrangler.deploy.json
```

```mermaid
sequenceDiagram
  participant A as Owner
  participant T as Telegram
  participant W as Worker
  A->>T: setWebhook (HTTPS URL + secret_token)
  T->>W: POST + X-Telegram-Bot-Api-Secret-Token
  W-->>T: HTTP 200 for accepted update
  A->>T: getWebhookInfo
  A->>T: /diagnostics in private chat
  T-->>A: KV, control plane and scheduler status
```

<div lang="fa" dir="rtl">

4. پس از بررسی هزینه و حساب مقصد، برای انتشار واقعی ورکر تازه در پوشهٔ `release` ابتدا `npx wrangler login` و سپس `npm run deploy` را اجرا کنید. در تنظیمات ورکر، `BOT_TOKEN`، `WEBHOOK_SECRET` و `ENCRYPTION_KEY` را جداگانه به‌عنوان Secret ذخیره کنید. از کلید رمزگذاری نسخهٔ امن بگیرید. `ADMIN_ID` شناسهٔ عددی مدیر تلگرام است. `APP_ORIGIN` نشانی HTTPS ورکر و `PANEL_URL` همان نشانی با `/` در پایان است. برای دکمهٔ بازگشت، نام کاربری همین ربات را بدون `@` در `BOT_USERNAME` بنویسید.

5. از یک کلاینت خصوصی با [setWebhook](https://core.telegram.org/bots/api#setwebhook) استفاده کنید. پارامتر `url` را نشانی HTTPS همان ورکر در مسیری خارج از `/api/` و `secret_token` را برابر مقدار `WEBHOOK_SECRET` بگذارید. پیام و دکمه به `message` و `callback_query` نیاز دارند. توکن ربات در مسیر API تلگرام قرار می‌گیرد. ثبت URL در لاگ و ارسال تصویر آن را غیرفعال کنید. به‌روزرسانی‌های معوق را پاک نکنید.
6. با [getWebhookInfo](https://core.telegram.org/bots/api#getwebhookinfo) نشانی، خطای اخیر و روند صف را بررسی کنید. سپس در گفت‌وگوی خصوصی مدیر `/about` و `/diagnostics` را بزنید. با زمان‌بندی خالی نبود اجرای اخیر طبیعی است. `/health` به حساب‌های متصل مراجعه می‌کند. آن را برای بررسی صرف ورکر به کار نبرید.

7. در ربات `/start` و «اتصال اولین حساب» را بزنید. دامنهٔ پنل را بررسی کنید، کلید محدود را در «حساب‌ها و نشست‌ها» ثبت کنید و با `/accounts` در ربات حساب را فعال کنید.

</div>

## Configuration reference

The demo needs no secrets. Examples in [the environment reference](../release/.env.example) are placeholders. Supply secrets through the owner's private runtime settings. A blank value below means omit the option. A fresh installation starts without any cloud account.

| Binding or setting | Initial value / role |
|---|---|
| `KV`, `CONTROL_PLANE` | Required isolated resources. Keep IDs and class history per installation. |
| `ADMIN_ID` / `ADMINS` | Numeric administrator IDs, comma separated. The latter is a fallback. The first ID owns static dashboard login. |
| `BOT_TOKEN`, `WEBHOOK_SECRET` | Private values for outgoing and incoming Telegram requests. Use distinct secrets. |
| `BOT_USERNAME` | Optional public handle of your own bot, without `@`. Enables the return link after adding an account. If omitted, use `/accounts` in the bot. |
| `ENCRYPTION_KEY` | Independent high-entropy secret. Keep a protected recovery copy separate from exports. |
| `APP_ORIGIN`, `PANEL_URL` / `DASHBOARD_URL` | Set canonical HTTPS origin and matching panel URL. The last option is a fallback. |
| `DASHBOARD_PASSWORD`, `DASHBOARD_READONLY_PASSWORD` | Optional static credentials. Keep distinct and omit when unused. |
| `AWS_REGION`, `AWS_ACCOUNT_ID` | Region fallback `eu-west-1` and optional account context. Validate identity before use. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | Optional environment credentials. Legacy key aliases `AWS_ACCESS_KEY` and `AWS_SECRET_KEY`. Prefer dedicated roles with minimal scope. |
| `AWS_KEY_NAME`, `AWS_SUBNET_ID`, `AWS_SECURITY_GROUP_ID` | Existing resources in the chosen account and region. Verify the network before creation. |
| `AWS_AUTO_OPEN_SG` | Off unless explicitly true. Leave off. This option can open broad access. |
| `AWS_SCOPE_MIGRATION_PLAN` | Omit. A separately reviewed administrative procedure must supply any migration plan. |
| `DO_BANDWIDTH_UNIT` | Leave unset or use `Mbps`. Unknown units invalidate traffic estimates. |
| `PUBLIC_CRON_HEALTH`, `PANEL_LINODE_RESTORE`, `TIMED_POWER_ACTIONS` | Disabled by default. Each requires an explicit `1`. |
| `BACKUP_ARCHIVE` | Optional R2 binding. Omit for local setup. |
| `SCHEDULED_BACKUP_MIN_INTERVAL_MS` | Default 3600000 ms between eligible backups. This does not create a cron trigger. |
| `DELIVERY_CHAT_IDS`, `DELIVERY_WEBHOOK_URL`, `DELIVERY_WEBHOOK_SECRET` | Additional destinations are optional. Restrict recipients and keep webhook credentials private. |
| `DELIVERY_MAX_SENDS` | Default 5. The internal retry ceiling is separate. |

## Provider permissions

Start with an empty test account. Confirm the exact endpoint grants in the linked provider guides. An inventory check does not prove billing or monitoring access. If a feature is unavailable, keep it disabled until its specific permission is reviewed.

| Provider | Inventory baseline | Separate review |
|---|---|---|
| [DigitalOcean](https://docs.digitalocean.com/reference/api/scopes/) | Droplet read access. Review region, size and image reads for the catalog. | Monitoring metrics, account balance and billing history have separate requirements. Withhold create, update and delete unless required. |
| [Linode](https://techdocs.akamai.com/linode-api/reference/get-linode-instances) | `linodes:read_only` plus access to the intended instances. | Verify account, billing, image and backup reads separately. A restore needs additional rights and an enabled gate. |
| [AWS EC2](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonec2.html) | Confirm caller identity, then review `ec2:DescribeInstances` for the selected region. | Scope additional Describe operations to the catalog and networking workflow. Review CloudWatch and Cost Explorer independently. Keep write operations and security group changes disabled. |

## Capacity and costs

[Workers](https://developers.cloudflare.com/workers/platform/pricing/) chargeable dimensions include requests and CPU. Review [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [KV](https://developers.cloudflare.com/kv/platform/pricing/) reads, writes and storage separately. An optional [R2 archive](https://developers.cloudflare.com/r2/pricing/) adds storage and operations. Provider instances, disks, snapshots, IPs and egress may continue billing independently. Budget alerts do not cap charges.

At one scheduled run every 3 minutes, a 30-day period contains 14,400 scheduled starts. Multiply by measured reads, writes and provider calls per run, then add panel and Telegram traffic. Compare against current account allowances before enabling a schedule. A trigger count alone cannot predict cost.

<a id="upgrade"></a>

## Code-only upgrade and rollback · ارتقا و بازگشت

1. Save the active version ID, clean source digest, Worker hash, immutable resource identities, compatibility settings, schedules and exact local class history in protected storage. Verify a separate recovery copy before promotion. Preserve `ENCRYPTION_KEY`.
2. Review the private configuration locally. Keep both inputs outside version control. Launch the following from `release/`. No command in this block uploads code.

```sh
npm run setup -- --installed --config wrangler.deploy.json
node scripts/plan-staged-release.mjs --config ../backups/recorded.private.json wrangler.deploy.json
```

The second command requires equal JSON configurations. It writes a new `wrangler.candidate.private.json` once, keeps the migration chain or existing live export and sets `no_bundle` and `keep_vars`. Record changes to routes, compatibility, storage and scheduling as separate reviews. A duplicate local file blocks generation. Confirm its provenance before moving it to protected storage.

3. Use exactly one class lifecycle. Keep the recorded `migrations` array on an existing installation. A project already using [declarative exports](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) can preserve `"exports":{"ControlPlane":{"type":"durable-object","storage":"sqlite"}}` with its local binding. `legacy-kv` is reserved for a verified existing namespace. Never guess the backend or substitute an empty migration array.
4. After local verification, `node scripts/plan-staged-release.mjs baseline.private.json` reads an approved baseline containing `worker`, `version`, `versionId`, `trafficPercent` (100) and `code.sha256`. An optional second file can supply `metadata.has_preview` and the reported `url`. Workers implementing Durable Objects have no standalone [Version URL](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/). Use the version override on the primary domain at 0% for public reads. Neither path isolates resources. Never synthesize an address from a version ID.
5. The release plan is advisory. `npm run deploy` is a direct deployment command. For a staged release review the exact candidate hash at 0%, inspect webhook outcomes and scheduled runs at 5%, then repeat the checks at 100%. The local `rolloutDecision` helper rejects missing proof. An AWS migration always needs its own authorization and is excluded from the release.
6. Freeze writes on unexpected activity, configuration drift, failed scheduling or errors. Check old code compatibility with persisted data. Only an authorized owner can route traffic back to the recorded version. Verify the served hash, sign-in, webhook, cron and pending receipts afterward. Do not replay unknown operations, restore old grants automatically or overwrite active storage. [Recovery drill](validation.md).

<div lang="fa" dir="rtl">

## پرسش‌های رایج

| نشانه | اقدام |
|---|---|
| نصب روی `ENOTCACHED` متوقف شد | نسخهٔ Node و دسترسی به کش یا رجیستری npm را بررسی کنید. فایل قفل را برای رفع خطا حذف نکنید. |
| صفحهٔ دمو باز نمی‌شود | ترمینال دمو را باز نگه دارید. نشانی چاپ‌شده و آزاد بودن پورت را بررسی کنید. دمو باید روی `127.0.0.1` بماند. |
| پاسخ 401 یا 403 | برای 401 نشست یا رمز وب‌هوک را بررسی کنید. برای 403 نقش، مبدأ و حساب انتخابی را بررسی کنید. |
| پاسخ 409 هنگام ذخیره | پیش‌نویس را نگه دارید، تنظیمات جدید را بارگیری و اختلاف دو نشست را بررسی کنید. |
| پاسخ 429 یا کندی | تا زمان اعلام‌شده از سوی سرویس صبر کنید. تعداد حساب و دفعات دریافت را کم کنید. |
| نتیجهٔ عملیات نامعلوم است | ابتدا رسید و رویداد ارائه‌دهنده را بررسی کنید. درخواست را تکرار نکنید. |
| پیش‌نمایش 404 دارد | برای این ورکر از آزمون نسخه روی دامنهٔ اصلی استفاده کنید. برای آزمون نوشتن، محیط مستقل لازم است. |
| هشدار ControlPlane دیده می‌شود | اتصال و تاریخچهٔ واقعی کلاس را تطبیق دهید. روش‌های `exports` و `migrations` را هم‌زمان تعریف نکنید. |

برای ارتقا، شناسه و هش نسخهٔ قبلی، تنظیمات، رسیدها، نسخهٔ بازیابی‌شدهٔ آزمایشی و کلید رمزنگاری را جداگانه حفظ کنید. در صورت بروز خطا، نوشتن را متوقف کنید، سازگاری داده با نسخهٔ قبلی را بسنجید و پس از تأیید مالک فقط ترافیک کد را برگردانید. بازگرداندن کد، عملیات دیتاسنتر را خنثی نمی‌کند.

</div>
