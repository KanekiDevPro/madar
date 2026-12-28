# Madar · Local walkthrough

[Find a server by IP · جست‌وجوی سرور با IP](images/tour.mp4) · [Earlier bot and panel demo](images/demo.webm)

<div lang="fa" dir="rtl">

## اجرای آزمایشی مدار

با Node.js نسخهٔ 22.19 یا بالاتر، بستهٔ کامل سورس را باز کنید. پوشه‌های `release` و `ui-prototype` باید کنار هم باشند. در ریشهٔ بسته، فرمان‌های زیر را اجرا کنید. برای نصب به کش کامل یا دسترسی به npm نیاز دارید.

</div>

```sh
cd release
npm run doctor
npm ci
npm run doctor -- --installed
npm run demo
```

<div lang="fa" dir="rtl">

### 1. ورود محلی

نشانی چاپ‌شده در ترمینال را باز کنید. گزینهٔ رمز ثابت را انتخاب کنید و `local-viewer` را وارد کنید. این مقدار عمومی فقط برای دموی محلی است. هیچ رمز واقعی وارد نکنید.

![ورود به نسخهٔ نمایشی](images/sign-in.png)

### 2. مقایسهٔ هزینه

در «نمای کلی» روی «دریافت هزینهٔ دوره» بزنید. با ورود `20` در کادر سقف، مصرف نمونهٔ `12.34 USD` به صورت `62%` دیده می‌شود. برای ماندگاری باید «ذخیرهٔ سقف» را بزنید. ذخیره و پاک‌کردن سقف فقط ترجیحات پنل را تغییر می‌دهد.

![مقایسهٔ هزینهٔ نمونه](images/comparison.png)

### 3. جست‌وجو و خروج

در «سرورها» نام `atlas-api` یا IP سرور، `192.0.2.42`، را جست‌وجو کنید. عددهای فارسی هم پذیرفته می‌شوند. منطقهٔ فرانکفورت و جزئیات را بررسی کنید. با Escape پنجره را ببندید. از تنظیمات خارج شوید. برای مقایسهٔ سطح دسترسی می‌توانید با `local-admin` وارد شوید. پس از پایان در ترمینال Ctrl+C بزنید.

![نتیجهٔ جست‌وجوی سرور نمونه](images/find.png)

[رفع اشکال](local.fa.md) · [راهنمای مدیر](operations.fa.md)

</div>

## English

Run the commands above in a complete source checkout with Node.js 22.19+ and an npm cache or registry access. Keep the demo on loopback. Use the address printed in the terminal. Never enter real credentials.

1. Select EN and choose static sign-in. Use `local-viewer`. The screenshots above follow the Persian interface.
2. Load period costs. Compare `12.34 USD` to `20` and check for `62%`. Choose **Save limit** to keep the amount for this identity, role and currency. **Clear limit** removes it. This does not change billing or alerts.
3. Find `atlas-api` in Servers and check Frankfurt. Press Escape to close the details. Sign out in Settings. Compare the controls with `local-admin` if needed. Stop the demo with Ctrl+C.

[Troubleshooting](local.md) · [Operator guide](operations.md) · [Private pilot](pilot.md)

## Screens from the local demo

[Desktop](images/overview.png) · [Mobile](images/mobile-home.png) · [English](images/english.png) · [Light theme](images/light.png) · [Servers](images/fleet.png)

The recording uses the demo account. The server history is empty because no operation was submitted.
