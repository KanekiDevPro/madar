# بررسی محلی منابع و هزینهٔ باقی‌مانده

ابزار اختیاری با Node.js نسخهٔ ۲۲٫۱۸ یا جدیدتر، از پوشهٔ `release` اجرا می‌شود. فایل تنظیمات را در پوشه‌ای خصوصی **بیرون مخزن و بستهٔ انتشار** بسازید. رمز، کلید یا توکن را در فایل ننویسید. نمونهٔ فرضی برای `team.json` در DigitalOcean

```json
{
  "provider": "do",
  "accountId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "deletions": [
    {
      "serverId": 41,
      "deletedAt": "2026-11-01T12:00:00Z",
      "resources": [{"kind":"ip","id":"192.0.2.7"}]
    }
  ],
  "charges": [{"kind":"ip","id":"192.0.2.7","monthlyUsd":2}]
}
```

مقادیر نمونه را عوض کنید. اگر سند حذف قطعی یا نرخ ندارید، کلیدهای اختیاری `deletions` و `charges` را حذف کنید. برای هر حساب یا منطقهٔ AWS از یک فایل جدا استفاده کنید. شناسهٔ حساب باید رشته باشد. با دسترسی فقط‌خواندنی به تمام منابع موردنظر کار کنید، چون محدودیت دسترسی ممکن است بعضی منابع را از پاسخ موفق پنهان کند.

| ارائه‌دهنده | تنظیمات و دسترسی محلی | پوشش |
|---|---|---|
| `do` | متغیر محیطی `DIGITALOCEAN_ACCESS_TOKEN` و `accountId` برابر [شناسهٔ تیم](https://docs.digitalocean.com/reference/api/reference/account/) یعنی `account.team.uuid` یا در نبود تیم `account.uuid` | همهٔ مناطق حساب، Droplet، IPv4 رزرو، دیسک و [اسنپ‌شات](https://docs.digitalocean.com/reference/api/reference/snapshots/) |
| `linode` | متغیر محیطی `LINODE_TOKEN` و `accountId` برابر `euuid` از [حساب](https://techdocs.akamai.com/linode-api/reference/get-account) با همان بزرگی و کوچکی حروف | همهٔ مناطق، سرورها، [IPv4 عمومی](https://techdocs.akamai.com/linode-api/reference/get-ips)، دیسک و [اسنپ‌شات دستی](https://techdocs.akamai.com/linode-api/reference/get-backups) جاری یا در حال ساخت سرورهای دارای بکاپ. تصویر خصوصی، بکاپ خودکار و اسنپ‌شات سرور حذف‌شده از این مسیر خوانده نمی‌شود |
| `aws` | AWS CLI نسخهٔ ۲ با پروفایل محلی مورداعتماد، `accountId` دوازده‌رقمی و کلید الزامی `"region": "us-east-1"` با منطقهٔ مدنظر. STS GetCallerIdentity پیش و پس از خواندن بررسی می‌شود | EC2 DescribeInstances، DescribeAddresses، DescribeVolumes و [DescribeSnapshots](https://docs.aws.amazon.com/cli/latest/reference/ec2/describe-snapshots.html) فقط با مالک self، در همان منطقه و با [صفحه‌بندی CLI](https://docs.aws.amazon.com/cli/latest/userguide/cli-usage-pagination.html) |

اجرای یک‌باره یا دوره‌ای با مسیر واقعی فایل

```sh
node scripts/resource-inventory.mjs --capture --config /private/team.json
node scripts/resource-inventory.mjs --capture --config /private/team.json --interval-minutes 60
```

اجرا فوراً شروع می‌شود. حالت دوره‌ای پس از هر موفقیت ۱۵ تا ۱۴۴۰ دقیقه طبق آرگومان صبر می‌کند و تنظیمات را دوباره می‌خواند. یک پردازش برای هر فایل اجرا کنید. با Ctrl+C متوقف می‌شود. روی Worker زمان‌بندی نصب نمی‌کند و حساب، منابع یا تنظیمات سرویس‌دهنده را تغییر نمی‌دهد. پیش از اجرا سقف فراخوانی و شرایط هزینهٔ ارائه‌دهنده را بررسی کنید.

فایل `team.inventory.json` کنار تنظیمات شامل فهرست و `report.findings` و جمع نرخ‌های مشخص در `report.retained` است. در پنل بررسی منابع همین فایل را انتخاب کنید. پنل نتیجه را دوباره محاسبه می‌کند. فایل‌ها شناسهٔ منابع، IP، اثرانگشت دامنهٔ حساب، سوابق حذف و نرخ‌ها را دارند. سطح دسترسی پوشه را به خودتان محدود کنید. در ویندوز مجوز پوشه را جداگانه کنترل کنید. فایل‌ها را منتشر نکنید.

برای ارتباط با حذف، زمان UTC و شناسهٔ قطعی سرور و ارتباط مستند منبع از نوع `ip`، `volume` یا `snapshot` را ثبت کنید. برای AWS شناسهٔ IP همان AllocationId است. مبدأ اسنپ‌شات Droplet هم می‌تواند شاهد ارتباط باشد. نبود سرور به‌تنهایی نشانهٔ حذف نیست. برای IP واگذارشده به دیگری، سوابق قدیمی را کنار بگذارید. نرخ‌ها را خودتان بر اساس شرایط حساب وارد کنید. نرخ ناشناخته صفر محسوب نمی‌شود و جمع نرخ‌های مشخص صورتحساب نیست.

زمان `observedAt` آغاز آخرین برداشت موفق است. برداشت چنددرخواستی ممکن است هم‌زمان با تغییر منابع باشد. خطای دسترسی، عدم تطابق حساب، صفحهٔ ناقص، دادهٔ نامعتبر یا خروجی بالای ۴ مگابایت پردازش را با خطا متوقف می‌کند و نتیجهٔ موفق پیشین باقی می‌ماند. پیش از تفسیر گزارش، زمان را کنترل کنید. ابزار داده‌های پیشین را بایگانی نمی‌کند.
