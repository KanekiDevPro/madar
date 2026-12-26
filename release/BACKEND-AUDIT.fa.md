# Audit بک‌اند و مقیاس‌پذیری — ۲۰۲۶-۱۱-۱۰

## روش
- نمونه مرجع: Cloudflare KV روی high-read/low-write ساخته شده و eventually consistent است؛ بنابراین داده‌های دسترس‌پذیر از KV باید با mirror قوی (DO/D1) تکمیل شوند — معماری فعلی همین کار را می‌کند (`lbput/gap-mirror`، `control-plane`).
- کل سطح Worker/DO با grep برای محدودیت‌ها، بودجه‌ها و حلقه‌های بی‌حد بررسی شد؛ هر گپ قابل اصلاح در این دور بسته شد.

## وضعیت هر سطح (شواهد در کد)
| سطح | وضعیت | شواهد |
|---|---|---|
| بودجه اجرای کامل | ✅ | `TOTAL_BUDGET_MS=26s` برای /api و آپدیت؛ `MON_BUDGET_MS=9min` برای cron؛ همه حلقه‌ها با `hasTime` شکسته می‌شوند |
| برگشت/ingest IP polling | ✅ | backoff ۳–۵s و سقف `IP_POLL_MAX_MS`؛ `IPWATCH_MAX_KEYS=50`؛ waitUntil + تسویه cron |
| مانیتورینگ identity/status | ✅ | listAll صفحه‌ای با `INV_PAGES_MAX/INV_PAGE_SIZE` و `incomplete/budget` → skip sweep |
| حذف کاذب بعد از ساخت | ✅ اصلاح شد | هشدار «از لیست حذف شد» فقط بعد از **دو غیبت متوالی** (تست reliability) |
| رشد history | ✅ اصلاح شد | audit در DO به **۲۰۰ ردیف آخر** محدود شد (append و import هر دو prune می‌کنند؛ تست audit-bound)؛ mon_state/outbox (۲۰)، tasks (۱۰۰)، error journal (۳۰۰)، finance (۲۰۰۰) قبلاً محدود بودند |
| rate limiting ورودی | ✅ | diag ۳۰/۵دقیقه؛ خواندن گران ۱۸۰/۵دقیقه؛ mutation ۳۰/۵دقیقه؛ `429` + `Retry-After` (سند API-HARDENING) |
| احراز و نشست (fail-closed) | ✅ | denycheck اجباری با خرابی ControlPlane؛ AES-GCM fail-closed؛ SigV4 استاندارد |
| XSS/قرارداد/بدنه | ✅ | escape کامل؛ allowlist کامل مسیرها؛ تست keep-the-leak در suite |

## موارد باقی‌مانده که نیاز به scale واقعی دارد (خارج از ادعای fixture)
- در یک تیک ۵ دقیقه‌ای، مانیتورینگ identity چند هزار سرور را به‌صورت صفحه‌ای sequential می‌خواند؛ سقف ۵k/hr provider و بودجه cron در اولویت‌اند. اگر تعداد دیتاسنتر/سرور به ده‌ها هزار برسد، راه‌حل معماری `shard`-کردن کار cron سنترالی (per-provider single-flight جداگانه) و تبدیل listAll به iterator افزایشی است — رفتار فعلی دست‌کم degrade gracefully دارد (`incomplete: true`) و هشدار حذف کاذب نمی‌دهد.
- `lastconn_<ip>` با TTL یک‌ساعته است و در برابر flood IP دیستینکت تا یک ساعت می‌تواند صدها کلید بنویسد، اما تهاجمی نیست؛ مهاجم قادر به انباشت بی‌نهایت نیست.

## تایید
- تست جدید: `test/reliability.test.mjs` (غیبت دو نوبت) و `test/audit-bound.test.mjs` (سقف ۲۰۰).
- `npm run check`: **۲۸۱ تست backend + ۱۸ client، صفر fail** (exit 0). deploy انجام نشد.
