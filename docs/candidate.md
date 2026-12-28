# Trying Madar 1.0

[Download rc.5](https://github.com/KanekiDevPro/madar/releases/tag/v1.0.0-rc.5) for the first public preview. The changes listed under [Unreleased](../CHANGELOG.md) are only in the working tree until a new release is tagged.

## Try one server

Start the [local demo](start.md#en) and sign in with `local-viewer`. Search for `192.0.2.42`. Check that the server is `atlas-api` in Frankfurt. Open its history. An empty list means there are no receipts for that server. If the panel cannot load the list, it should tell you what failed.

Switch to `local-admin`. Look at the action buttons and cancel the confirmation. In a real account, always check the account name, region and server ID together. Two accounts can have servers with the same name or ID.

[Watch the 17-second panel tour](images/tour.mp4) · [Bot reply and earlier panel demo](images/demo.webm)

## Limits and feedback

The demo uses synthetic DigitalOcean data. It cannot establish how a particular provider account handles a request. Some bot prompts still use Persian. Account migration on AWS and remote backup storage require separate configuration.

If a step is confusing, tell us what you clicked, which role you used and what you expected to happen. Replace identifiers with the demo values above. For a permission problem or exposed data, [contact us privately](../SECURITY.md).

## قبل از اتصال حساب

[نسخهٔ نمایشی](start.md#fa) را با `local-viewer` باز کنید. سرور `atlas-api` را پیدا کنید و تاریخچه‌اش را ببینید. اگر هنوز عملیاتی روی آن انجام نشده، فهرست باید خالی باشد. وقتی دریافت تاریخچه خطا می‌دهد، پنل باید دلیلش را جداگانه نشان بدهد.

برای مقایسه با دسترسی مدیر، خارج شوید و با `local-admin` وارد شوید. در پنجرهٔ تأیید، نام حساب و شناسهٔ سرور را ببینید و «انصراف» را بزنید. اگر جایی به جای راهنما با حدس پیش رفتید، همان مرحله را در گزارش بنویسید.

[بررسی پیش از انتشار](validation.md) · [راهنمای نگهداری](operations.fa.md)
