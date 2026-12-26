# Madar · راه‌اندازی و نگهداری

[راهنمای تنظیمات، مجوزها و بازیابی · Configuration and recovery](field-guide.md)


[فارسی](#fa) · [English](#en) · [تصاویر پنل / Screenshots](walkthrough.md)

<a id="fa"></a>
<div lang="fa" dir="rtl">

## اولین اجرا با دادهٔ آزمایشی

با Node.js نسخهٔ 22.19 یا جدیدتر و npm در ریشهٔ پروژه شروع کنید. نصب، بسته‌ها را از رجیستری یا کش می‌خواند. ابزار بررسی تنظیمات با شبکه تماس نمی‌گیرد و اطلاعات محرمانه نمی‌خواهد.

```sh
cd release
npm run setup -- --fa
npm ci
npm run setup -- --fa --installed
npm run demo
```

نشانی چاپ‌شده را باز کنید. در «ورود به پنل» روش «رمز ثابت پنل» را بزنید. با `local-viewer` جست‌وجو و با `local-admin` منوهای مدیر را امتحان کنید. با Ctrl+C دمو متوقف می‌شود. این دو رمز عمومی‌اند و فقط برای دمو هستند.

![ورود محلی با رمز نمایشی](images/sign-in.png)

## پیش از نصب جداگانه

نمودارها مسیر کار را نشان می‌دهند. نام دکمه‌های سرویس‌های بیرونی ممکن است متفاوت باشد. برای اجرای دمو هیچ‌کدام از منابع زیر لازم نیست.

```mermaid
flowchart LR
  A["BotFather · /newbot"] --> B["Bot name + username"]
  B --> C["Private secret · BOT_TOKEN"]
  D["Private webhook secret"] --> E["WEBHOOK_SECRET"]
  C --> F["Worker"]
  E --> F
  F --> G["Private chat · /diagnostics"]
```

۱. در تلگرام هویت BotFather را بررسی و با `/newbot` نام و شناسهٔ ربات اختصاصی انتخاب کنید. خروجی محرمانه را فقط در تنظیمات خصوصی مالک بگذارید. شناسهٔ عددی مدیر را برای `ADMIN_ID` تعیین کنید. این مقدار شناسهٔ ربات نیست.

۲. شناسهٔ امنیتی وب‌هوک و کلید رمزنگاری مستقل تعیین کنید. مبدأ HTTPS و نشانی پنل باید به همان نصب اشاره کنند. [فهرست متغیرها](../release/.env.example) فقط راهنماست. رمزها را در JSON ورکر یا خط فرمان ننویسید.

```mermaid
flowchart TD
  A["Worker"] -->|"KV"| B["Isolated KV namespace"]
  A -->|"CONTROL_PLANE"| C["ControlPlane · SQLite"]
  D["New installation"] --> E["New tag · new_sqlite_classes"]
  E --> C
  F["Existing installation"] --> G["Preserve names, IDs and migrations"]
```

۳. برای نصب تازه فضای KV مستقل ایجاد و شناسهٔ آن را در اتصال `KV` ثبت کنید. اتصال `CONTROL_PLANE` به کلاس `ControlPlane` اشاره می‌کند. برای اولین نصب، کلاس SQLite با برچسب مهاجرت تازه در پیکربندی تعریف می‌شود. در ارتقا هرگز تاریخچه را از الگوی نصب تازه نسازید.

۴. برای نصب تازه از روی `wrangler.jsonc` یک فایل خصوصی `wrangler.deploy.json` بسازید. نام ورکر، شناسهٔ KV و برچسب مهاجرت را کامل کنید. برای آزمون بدون زمان‌بندی آرایهٔ `crons` را خالی بگذارید. در ارتقا از [راهنمای ورکر موجود](../release/DEPLOY-EXISTING.fa.md) استفاده کنید. از داخل `release` ساختار را قبل از هر تصمیم برای انتشار بررسی کنید.

```sh
npm run setup -- --fa --installed --config wrangler.deploy.json
```

این بررسی به حساب وصل نمی‌شود، درستی واقعی اتصال‌ها و تاریخچه را اثبات نمی‌کند و چیزی نمی‌سازد. تنظیم وب‌هوک روی مسیر HTTPS خارج از `/api/` با `secret_token` همسان، پس از راه‌اندازی جداگانه انجام می‌شود. ابتدا `/diagnostics` را در گفت‌وگوی خصوصی بزنید.

۵. در ربات، `/start`، «افزودن حساب» و ارائه‌دهنده را انتخاب کنید. فقط پس از درخواست ربات در چت خصوصی، دسترسی محدود حساب آزمایشی را وارد کنید. با دسترسی خواندن فهرست شروع کنید. دسترسی هزینه یا پایش را تنها برای قابلیت مورد نیاز بدهید. در AWS منطقه را هم بررسی کنید. حساب فعال و هویت آن را با کنسول خودتان تطبیق دهید. اگر حذف پیام تأیید نشد، آن را پاک و در صورت افشا اعتبار را تعویض کنید.

### ارتقا و حذف

- قبل از ارتقا، نسخهٔ سالم، مسیرها، اتصال‌ها، تنظیمات و رسیدهای باز را یادداشت کنید. از KV و بخش کنترل خروجی جداگانه بگیرید و کلید رمزنگاری را جدا نگه دارید. در محیط دورریختنی بازیابی و هش رکوردها را تأیید کنید. پس از بررسی محلی و تأیید مالک، انتشار مرحله‌ای و بررسی مجدد انجام شود. در صورت خطا نسخهٔ قبلی را برگردانید. بازگرداندن کد داده را عقب نمی‌برد.
- برای خروج از سرویس، ابتدا عملیات باز را تعیین تکلیف و خروجی‌ها را تصدیق کنید. سپس ورودی وب‌هوک و زمان‌بندی را متوقف و دسترسی‌های اختصاصی را لغو کنید. پیش از حذف ورکر و منابع ذخیره‌سازی وابستگی سایر نصب‌ها و سیاست نگهداری را بررسی کنید. این کار سرورهای ابری یا هزینهٔ آن‌ها را متوقف نمی‌کند.

### اگر کار نکرد

| نشانه | بررسی نخست |
|---|---|
| دمو بالا نمی‌آید | نسخهٔ Node، نصب قفل‌شده، آزاد بودن درگاه و حضور هر دو پوشه را بررسی کنید. |
| ورود ناموفق | روش ورود، مبدأ و زمان اعتبار را کنترل کنید. برای کد تازه در چت خصوصی فقط `/password` را بفرستید. |
| خطای 403 | نقش پنل، حساب فعال و مجوز خواندن قابلیت مربوط را بررسی کنید. |
| خطای 409 | دادهٔ تازه را بگیرید، اختلاف دو نشست را مقایسه و تغییر خود را دوباره اعمال کنید. |
| درخواست محدود یا 429 | زمان اعلام‌شده را رعایت کنید. عملیات تغییردهنده را خودکار تکرار نکنید. |
| فهرست ناقص یا هزینهٔ نامعلوم | وضعیت هر حساب و دوره را بررسی کنید. دادهٔ غایب معادل صفر نیست. |
| رسید نامعلوم | پیش از تأیید یا تکرار، نتیجه را با شناسهٔ دقیق در کنسول بررسی کنید. |

</div>

<a id="en"></a>

## Local preview and first installation

Run the first command block without `--fa`. Choose **Panel password** and use `local-viewer`, then `local-admin`. Stop the loopback demo with Ctrl+C. Use [local troubleshooting](local.md) for port and installation errors.

For a separate installation follow the diagrams above. Create a dedicated bot with `/newbot` in BotFather. Keep the bot token, webhook secret and encryption key separate. Configure the numeric admin ID, HTTPS origin and panel URL using the [operator guide](operations.md). Keep credentials out of files and reports.

For a **new** Worker, copy the template to a private `release/wrangler.deploy.json`. Supply its name, a dedicated KV namespace ID bound to `KV` and a unique initial SQLite migration tag for `ControlPlane` bound to `CONTROL_PLANE`. Use an empty cron array for unscheduled testing. In `release/` run `npm run setup -- --installed --config wrangler.deploy.json`. This checks local structure only. Verify bindings, secrets, compatibility and migration history separately. Do not replace an existing migration chain.

After an independently approved installation, register the HTTPS webhook outside `/api/` with the same secret. Use `/diagnostics` in private chat. Add only a disposable, read-only account via `/start`. Verify the account and region before granting any additional scope. For upgrades preserve receipts and restore-test both stores first. For removal reconcile operations, stop webhook and schedules, revoke dedicated credentials and check for shared storage before any deletion. Cloud resources keep running independently.

For 401 check origin and sign-in method. For 403 confirm the role and account. For 409 reload and compare current settings. For 429 wait. For an uncertain outcome verify the receipt against provider records before deciding what to do.
