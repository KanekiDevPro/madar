# سخت‌سازی API و rate limiting

- **عیب‌یابی عمومی** هر دو مسیر `/api/diag` و `/api/trust/diag` فقط یک پرچم `ok` دارند. هر نمونهٔ ورکر تا ۱۰۲۴ شناسهٔ هم‌زمان و برای هر IP تا ۳۰ درخواست در پنج دقیقه را می‌پذیرد. اگر ظرفیت پر شود، شناسهٔ تازه تا انقضای اولین شمارنده پاسخ `429` با `Retry-After` می‌گیرد. این سقف محلی با شروع نمونهٔ جدید از نو محاسبه می‌شود. برای بررسی دقیق‌تر مدیر در چت خصوصی از `/diagnostics` استفاده کند.
- **ورود (`/api/bootstrap` و credential ثابت):** قبلاً سقف `15` تلاش در ۵ دقیقه به ازای هر IP (`BOOTFAIL_MAX`) وجود داشت و همچنان فعال است.
- **خواندن‌های گران authenticated:** هر principal برای هر path از (`/api/servers`، `/api/billing`، `/api/catalog`، `/api/operation`، `/api/audit`، `/api/backup*`، `/api/prefs`) سقف `180` در ۵ دقیقه؛
- **mutationها (`/api/action`، `/api/create-server`، `/api/alert`، `/api/bot-message`، `/api/backup/restore`، `/api/backup/legalhold`، `/api/operation/ack`، `/api/revoke`، `/api/prefs/save|reset`)**: سقف `30` در ۵ دقیقه. رزرو بودج اتمی با op `attempt` (مرجع ControlPlane) انجام می‌شود و پس از سقف `429` با `Retry-After` برمی‌گردد.
- **هویت‌ها هرگز خام ذخیره نمی‌شوند:** IP و userId فقط به‌صورت SHA-256 هشت ذخیره می‌شود (`diag:` / `api-read:` / `api-write:` به‌همراه مسیر). خرابی ControlPlane روی خواندن authenticated به‌معنای `503 AUTH_UNAVAILABLE` است (fail-closed برای mutation، همان سیاست موجود).
- شاهد: `test/api-rate-limit.test.mjs` — صد نهم diag پر می‌شود (بقیه IPها جدا)، هدر `Retry-After` ست است؛ `npm run check` باید سبز بماند (به‌ویژه تست «public diagnostics read-only» در `test/worker.test.mjs`).
