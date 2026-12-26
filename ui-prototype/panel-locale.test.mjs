import test from 'node:test';
import assert from 'node:assert/strict';
import {translateLabel} from './panel-locale.js';
test('provider, restore and validation messages stay actionable in English',()=>{
 for(const source of ['فهرست رکوردهای پشتیبان معتبر نیست.','محدودیت درخواست AWS فعال است.',
 'گیرنده باید اپراتور دیگری با دسترسی فعال به همین حساب باشد.','خطای دریافت','وضعیت رسیدها نامعلوم است.',
 'دریافت تاریخچهٔ عملیات ممکن نشد. دوباره تلاش کنید.','در حال خواندن گزارش‌ها…','انتخاب در نتیجه‌های فعلی']){
   assert.doesNotMatch(translateLabel(source),/[آ-ی]/,source);
 }
 assert.equal(translateLabel('جابه‌جایی «تهران ۲» به بالا'),'Move “تهران ۲” up');
 assert.equal(translateLabel('۲ انتخاب خارج از نتیجه‌ها'),'2 selected outside the results');
 assert.match(translateLabel('1 درخواست پذیرفته شد · 2 ردشده · 3 نامعلوم · 4 ارسال‌نشده. نتیجه نامعلوم را پیش از تکرار در دیتاسنتر بررسی کنید.'),/3 unknown.*before retrying/);
});
test('known panel labels preserve whitespace and unknown values are untouched',()=>{
 assert.equal(translateLabel(' سرورها '),' Servers ');
 assert.equal(translateLabel('۳ اتصال ثبت‌شده'),'3 connections');
 assert.equal(translateLabel('edge-۰۱'),'edge-۰۱');
});
test('operational warnings preserve units, numbers and destructive consequences',()=>{
 assert.equal(translateLabel('هدف فاصلهٔ بکاپ: 24 ساعت'),'Backup interval target · 24 h');
 assert.equal(translateLabel('پوشش پایین نمونه‌ها · 12.5% · پس از ایجاد در ماه'),'Low sample coverage · 12.5% · since creation this month');
 assert.match(translateLabel('سیستم‌عامل مقصد (تمام داده‌های فعلی دیسک پاک می‌شود)'),/all current disk data will be erased/);
 assert.match(translateLabel('رمز: 12 تا 64 نویسه، حرف و عدد؛ فقط حروف انگلیسی، اعداد و !@#$%^&*._-'),/12–64/);
});

import { responseMessage, uncertainOperation } from '../release/src/operation-messages.js';
test('translate known API errors and preserve instructions to verify before retrying',()=>{
 for(const code of [400,401,403,404,409,429,503]){
   assert.doesNotMatch(translateLabel(responseMessage(code)),/[آ-ی]/);
 }
 assert.match(translateLabel(uncertainOperation('create')),/duplicate/);
 assert.match(translateLabel(responseMessage(500,true)),/before retrying/);
 assert.match(translateLabel('دسترسی فقط‌خواندنی است.'),/Read-only/);
});

test('server details, filter options and nested resource forms have English labels',()=>{
 for(const label of ['آزمون دسترسی ضروری (اختیاری)','انتخاب قالب','همهٔ وضعیت‌ها','پایان نگه‌داری (وقت محلی)','سقف نرخ ماهانه (USD)']){
  assert.doesNotMatch(translateLabel(label),/[آ-ی]/);
 }
});

test('Telegram update states stay in English during loading, failure and recovery',()=>{
 assert.equal(translateLabel('در حال خواندن ورودی‌های ربات…'),'Loading Telegram updates…');
 assert.equal(translateLabel('خواندن ورودی‌های تلگرام ممکن نشد.'),'Could not load Telegram updates.');
 assert.equal(translateLabel('خواندن ورودی‌های تلگرام ممکن نشد. آخرین دادهٔ دریافت‌شده نمایش داده می‌شود.'),'Could not load Telegram updates. Showing the latest available data.');
 assert.equal(translateLabel('زمان دریافت'),'Received at');
 assert.equal(translateLabel('انجام‌شده'),'Completed');
 assert.equal(translateLabel('پردازش ناموفق'),'Processing failed');
 assert.equal(translateLabel('نیمه‌کاره'),'Incomplete');
 assert.equal(translateLabel('ارسال پاسخ ناموفق'),'Reply delivery failed');
});

test('account locks, billing, backup and creation failures stay actionable in English',()=>{
 for(const message of ['هویت حساب قابل تأیید نیست.','نتیجهٔ ساخت قبلی نامعلوم است؛ در دیتاسنتر بررسی کنید.',
 'نام دقیق فعلی سرور را وارد کنید.','نسخه‌برداری ناموفق بود.','ترجیحات در نشست دیگری تغییر کرده‌اند. دوباره آن‌ها را بخوانید.',
 'بودجهٔ استعلام ساعتی مصرف شده؛ بعداً دوباره تلاش کنید.']){
   assert.doesNotMatch(translateLabel(message),/[آ-ی]/);
 }
 assert.equal(translateLabel('مشتری 42'),'مشتری 42');
});

test('review and provider errors explain how to recover in English',()=>{
  for(const text of [
    'درخواست یا مجوز فعلی قابل تأیید نیست.','درخواست پیدا نشد یا در دسترس نیست.',
    'شناسه، تصمیم یا دلیل معتبر نیست.','❌ ثبت تگ Name ناموفق بود.'
  ])assert.doesNotMatch(translateLabel(text),/[آ-ی]/,text);
});

test('one result and other singular counters keep the number and language',()=>{
 for(const [label,expected] of [
  ['۱ نتیجه','1 result'],['0 نتیجه','0 results'],['11 نتیجه','11 results'],
  ['1 از 1 نتیجه','1 of 1 result'],['1 از 12 نتیجه','1 of 12 results'],
  ['از 1 سرور','of 1 server'],['1 حوزه نیازمند بررسی','1 scope needs review'],
  ['خروجی نمونه · 1 روز','Sampled egress · 1 day'],['1 مشاهدهٔ هم‌واحد','1 observation in matching units'],
  ['· 1 منبع دریافت‌شده','· 1 resource'],['1 از 1 منبع · جمع جزئی','1 of 1 resource · partial sum']
 ])assert.equal(translateLabel(label),expected,label);
});
