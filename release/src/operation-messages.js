// Translate only known historical defaults. Custom warnings are evidence.
const legacyWarnings = new Set([
  'تکمیل عملیات هنوز تأیید نشده است. این هشدار به معنی خاموش بودن سرور نیست. پیش از تکرار عملیات، رسید و وضعیت سرور را در دیتاسنتر بررسی کنید.',
  'تکمیل ساخت سرور هنوز تأیید نشده است. برای جلوگیری از ساخت سرور تکراری، ابتدا رسید و فهرست سرورها را در دیتاسنتر بررسی کنید.',
  'Operation interrupted or completion unverified; server may remain offline. Inspect provider before boot or retry.',
  'Operation interrupted or completion unverified',
  'Operation interrupted',
  'Server may remain offline; inspect before boot or retry.',
  'Server may remain offline; inspect before retry.',
  'Server may remain offline'
]);
export const defaultWarning='نتیجهٔ عملیات هنوز تأیید نشده است. سرور ممکن است روشن یا خاموش باشد. پیش از تکرار، رسید و وضعیت سرور را در دیتاسنتر بررسی کنید.';
export function uncertainOperation(resource){
  return resource==='create'?'ساخت سرور هنوز تأیید نشده است. برای جلوگیری از ساخت سرور تکراری، ابتدا رسید و فهرست سرورهای همین حساب را بررسی کنید.':defaultWarning;
}
export function warningText(warning,resource,en=false){
  if(warning!==defaultWarning && warning!==uncertainOperation(resource) && !legacyWarnings.has(String(warning).trim())) return warning;
  if(!en) return uncertainOperation(resource);
  return resource==='create'
    ? 'Creation is unconfirmed. To avoid a duplicate, check the receipt and this account’s server list first.'
    : 'The outcome is unconfirmed. Check the receipt and the server’s power state in the provider console before retrying.';
}

// Never interpolate provider response bodies or suggest replaying an ambiguous mutation.
export const uncertainMessage='نتیجهٔ عملیات نامعلوم است. پیش از تکرار، رسید و وضعیت دیتاسنتر را بررسی کنید.';
const statuses=new Map([
  [401,'اطلاعات ورود معتبر نیست. دوباره وارد شوید.'],
  [403,'برای این درخواست دسترسی لازم را ندارید.'],
  [404,'مورد درخواستی پیدا نشد. فهرست را تازه کنید.'],
  [409,'ممکن است وضعیت تغییر کرده باشد. آخرین اطلاعات را بررسی کنید.'],
  [429,'تعداد درخواست‌ها محدود شده است. کمی صبر کنید.'],
  [503,'سرویس موقتاً در دسترس نیست.']
]);
export function responseMessage(status,uncertain=false){
  if(uncertain)return uncertainMessage;
  return statuses.get(status)||'درخواست پذیرفته نشد. وضعیت و مجوزها را بررسی کنید.';
}

// Only translate messages owned by the application. Keep unknown provider evidence intact.
const englishMessages = new Map(Object.entries({
  "پارامترهای درخواست معتبر نیستند.": "Invalid request parameters.",
  "ادامهٔ فهرست به تاریخچهٔ همین سرور نیاز دارد.": "Select this server to continue its history.",
  "حجم درخواست بیش از حد مجاز است.": "Request exceeds the size limit.",
  "ساختار JSON درخواست معتبر نیست.": "Invalid JSON.",
  "درخواست باید یک شیء JSON باشد.": "The request must be a JSON object.",
  "درخواست شامل فیلد ناشناخته است.": "Unrecognized request field.",
  "فهرست رکوردهای پشتیبان معتبر نیست.": "Invalid list of backup records.",
  "رکورد پشتیبان معتبر نیست.": "Invalid backup record.",
  "تعداد معتبر نیست.": "Invalid count.",
  "نوع یا طول یکی از فیلدها معتبر نیست.": "Check the type and length of each field.",
  "یکی از فیلدهای الزامی ارسال نشده است.": "A required field is missing.",
  "❌ کلیدهای AWS این دیتاسنتر قابل رمزگشایی نیستند؛ کلیدها را دوباره ثبت کنید.": "❌ Cannot decrypt the AWS keys for this account. Register them again.",
  "❌ اعتبار AWS تنظیم نشده است؛ کلیدهای دسترسی را از «مدیریت دیتاسنترها» ثبت کنید.": "❌ AWS credentials missing. Add access keys in Accounts.",
  "⏳ زمان عملیات تمام شد.": "⏳ Operation timed out.",
  "❌ خطا در امضای درخواست": "❌ Could not sign the request.",
  "⚠️ لیمیت درخواست AWS پر شده؛ کمی بعد تلاش کنید.": "⚠️ AWS rate limit reached. Try again later.",
  "AWS_ACCOUNT_ID لازم است.": "AWS_ACCOUNT_ID is required.",
  "ساختار credits نامعتبر است.": "Invalid credits data.",
  "جست‌وجوی نام تکراری کامل نشد. ساخت سرور متوقف شد.": "Name check incomplete. Creation stopped.",
  "❌ شناسه نمونه AWS نامعتبر است.": "❌ Invalid AWS instance ID.",
  "❌ نمونه‌ای با این شناسه یافت نشد.": "❌ Instance not found.",
  "⏳ عملیات AWS بیش از حد طول کشید.": "⏳ AWS operation timed out.",
  "❌ شناسه Subnet نامعتبر است.": "❌ Invalid subnet ID.",
  "❌ شناسه Security Group نامعتبر است.": "❌ Invalid security group ID.",
  "❌ نام Key Pair نامعتبر است.": "❌ Invalid key pair name.",
  "❌ VPC برای ساخت Security Group مشخص نیست.": "❌ A VPC is required to create a security group.",
  "❌ ساب‌نت مشخص نیست. AWS_SUBNET_ID را در Secrets تنظیم کنید.": "❌ Set AWS_SUBNET_ID in Secrets.",
  "❌ Security Group مشخص نیست. AWS_SECURITY_GROUP_ID را در Secrets تنظیم کنید.": "❌ Set AWS_SECURITY_GROUP_ID in Secrets.",
  "❌ VPC مشخص نیست.": "❌ No VPC selected.",
  "❌ شناسه Security Group ساخته‌شده خوانده نشد.": "❌ Could not read the new security group ID.",
  "❌ ریجن AWS نامعتبر است.": "❌ Invalid AWS region.",
  "❌ کلیدهای AWS این دیتاسنتر قابل رمزگشایی نیستند (ENCRYPTION_KEY تغییر کرده؟). کلیدها را دوباره ثبت کنید.": "❌ Cannot decrypt the AWS keys. Check ENCRYPTION_KEY and register the credentials again.",
  "❌ اعتبار AWS این دیتاسنتر تنظیم نشده است؛ از «مدیریت دیتاسنترها» کلیدهای دسترسی را ثبت کنید.": "❌ AWS credentials missing for this account. Add access keys in Accounts.",
  "محدودیت درخواست AWS فعال است.": "AWS rate limit active.",
  "ارتباط با AWS برقرار نشد.": "Could not connect to AWS.",
  "تغییر منبعی غیر از سرور انتخاب‌شده مجاز نیست.": "Only the selected server may be changed.",
  "قفل ایمنی AWS معتبر نیست یا سرور محافظت شده است.": "AWS safety lock invalid or instance protected.",
  "درخواست بازیابی پذیرفته شد. پیش از روشن کردن، پایان بازیابی را در حساب بررسی کنید.": "Restore accepted. Verify completion in the provider account before powering on.",
  "حساب تحت مدیریت شما پیدا نشد.": "Managed account not found.",
  "هویت حساب قابل‌تأیید نیست.": "Could not verify account identity.",
  "ذخیرهٔ دسترسی ممکن نشد.": "Could not save access.",
  "گیرنده باید اپراتور دیگری با دسترسی فعال به همین حساب باشد.": "Choose another operator with active access to this account.",
  "پیوند ورود نامعتبر یا منقضی شده است.": "Sign-in link invalid or expired.",
  "ایجاد نشست ممکن نشد.": "Could not create a session.",
  "ابطال نشست تأیید نشد؛ دوباره تلاش کنید.": "Could not verify session revocation. Try again.",
  "وضعیت ساخت در پاسخ دیتاسنتر مشخص نیست. پیش از تلاش دوباره، حساب را بررسی کنید.": "Creation status unclear. Check the provider account before retrying.",
  "با توجه به نامعلوم بودن نتیجهٔ مورد قبلی، درخواست ارسال نشد.": "Request withheld because the previous outcome is unknown.",
  "بررسی نام سرورها کامل نشد. درخواستی برای ساخت ارسال نشد. دوباره تلاش کنید.": "Name check incomplete. No creation request was sent. Try again.",
  "❌ شناسه سرور نامعتبر است.": "❌ Invalid server ID.",
  "❌ سرور یافت نشد.": "❌ Server not found.",
  "❌ تنظیمات AWS نامعتبر است.": "❌ Invalid AWS configuration.",
  "❌ عملیات با خطا مواجه شد.": "❌ Operation failed.",
  "⏳ عملیات بیش از حد طول کشید.": "⏳ Operation timed out.",
  "⏳ عملیات Linode بیش از حد طول کشید.": "⏳ Linode operation timed out.",
  "ارائه‌دهنده پشتیبانی نمی‌شود.": "Unsupported provider.",
  "فهرست اسنپ‌شات‌ها معتبر نیست.": "Invalid snapshot list.",
  "قبلاً حذف شده بود.": "Already deleted.",
  "ℹ️ حذف اسنپ‌شات برای این پرووایدر پشتیبانی نمی‌شود.": "ℹ️ Snapshot deletion is unavailable for this provider.",
  "مرحلهٔ عملیات مشخص نیست.": "Unknown operation step.",
  "تکمیل مرحلهٔ عملیات تأیید نشد. پیش از تکرار، رسید را بررسی کنید.": "Step completion unverified. Check the receipt before retrying.",
  "فضای ذخیره‌سازی در دسترس نیست.": "Storage unavailable.",
  "اطلاعات ذخیره‌شدهٔ دیتاسنتر قابل خواندن نیست.": "Could not read stored account data.",
  "❌ توکن این دیتاسنتر قابل رمزگشایی نیست (ENCRYPTION_KEY تغییر کرده؟). آن را حذف و دوباره اضافه کنید یا کلید قبلی را برگردانید.": "❌ Cannot decrypt the account token. Check ENCRYPTION_KEY and register the token again.",
  "شمارهٔ صفحه معتبر نیست.": "Invalid page number.",
  "عملیات معتبر نیست.": "Invalid operation.",
}));
export function knownEnglishMessage(message){
  return englishMessages.get(message);
}
