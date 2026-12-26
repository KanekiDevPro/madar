# بازبینی امنیتی بک‌اند — ۲۰۲۶-۱۱-۰۹

بازبینی عمیق روی سورس فعلی انجام شد (بدون آزمون حساب واقعی). محورها و وضعیت:

## احراز و نشست
- `authenticatePrincipal`: مقایسه ثابت‌زمان (`safeEqualStr`)، اولویت viewer در صورت تساوی رمزها، سقف طول ۲۰۴۸، نشست فقط از مسیر `sess_` با MAC.
- `openSession`: امضای HMAC با `ENCRYPTION_KEY` (MAC ۱۲۸‌بیتی جدید؛ legacy ۶۴‌بیتی فقط تا انقضای موجود)، انقضا، عضویت ADMIN و `denycheck` اجباری با **fail-closed** هنگام outage — دقیقاً ضد #09 ممیزی تاریخی.
- خرابی/control-plane به اجازهٔ mutation تبدیل نمی‌شود؛ webhook با `safeEqual` و same-origin روی POSTها.

## throttle
- ورود: سقف ۱۵ تلاش خطا در ۵ دقیقه به‌ازای IP هشت‌شده (`BOOTFAIL_MAX`) + ریسک rate limit جدید در [`API-HARDENING.fa.md`](API-HARDENING.fa.md) (diag ۳۰/۵دقیقه درون‌پردازشی، خواندن گران ۱۸۰/۵دقیقه، mutation ۳۰/۵دقیقه). IP خام هرگز ذخیره نمی‌شود.

## رمزنگاری و امضا
- توکن‌ها با AES-GCM + IV تصادفی ۱۲‌بایتی؛ نبود کلید = **fail-closed** (`encryptToken` null برمی‌گرداند و callers ذخیره نمی‌کنند) — ضد #11 (رمز خام در watch نیست؛ watch جدید رمز ندارد).
- SigV4 تنها با Web Crypto، هدرهای ثابت `host` + `x-amz-date` (+ توکن نشست)، body hash از payload واقعی؛ قرارداد(provider-contract.js) فقط پاسخ‌های مستند شناخته‌شده را می‌پذیرد و پاسخ ناشناخته fail-closed است (anti-hallucination).

## XSS و قرارداد body
- ربات/پنل: فیلدهای ربات در worker با `escapeHtml` (اکنون شامل کوتیشن‌ها) و داشبورد با همان + `textContent` در نقاط حساس (ضد #10). `/api` allowlist کامل method/path/query/body با سقف ۶۵/۲۵۶KB، خطاهای تایپ‌دار بدون I/O.

## موارد تقویت‌شده در این دور
1. `generateSecurePassword` fallback قبلی از modulo با بایاس و `'x'.repeat` استفاده می‌کرد → حالا rejection sampling کامل بدون بایاس و بدون padding ثابت.
2. `escapeHtml` روی worker قبلاً فقط `&<>` می‌گریخت → اکنون `"` و `'` هم escape می‌شوند (داشبورد قبلاً همین کار را می‌کرد؛ رفتار یکدست شد).

## محدودیت‌های باقی‌مانده (مستند، خارج از ادعای این بازبینی)
- سقف diag درون‌پردازشی است و با restart isolate ریست می‌شود؛ مهاجم با چرخش `X-Forwarded-For` می‌تواند سقف را شل کند — برای diag کم‌ریسک پذیرفتنی و ثبت‌شده است.
- کلید قدیمی KVMashave در `#11` (richข้อความ در KV، restore/import خام) کاملاً حل نشده؛ تیم امنیتی باید قبل از هر restore، نسخهٔ خام حاوی رمز را بررسی کند (همان هشدار `KV-BACKUP.fa.md`).
- تست‌های fuzz/mutation trên حجم ۵ دقیقه فقط روی fixture محلی اجرا شده‌اند؛ آزمون فشار روی plan واقعی لازم است (`LIVE-CHECKLIST.fa.md` بخش ۶).
