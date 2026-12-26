# Private usability run

[Blank score sheet](pilot-results.csv) · [Review checklist](validation.md)

Use a separate copy per session. Keep feedback anonymous and outside the source directory. Record one of pass, blocked or failed for each task. Leave untested rows blank. Only enter text as plain values, never spreadsheet formulas.

Use only the local [demo](local.md) with made-up data. Never paste real tokens. Record the candidate hash, language, browser, viewport, completion time, number of errors and a rating from 1 to 5 for each task. Do not collect user IDs, credentials, screenshots of private accounts or raw diagnostics.

| Task | Pass condition |
| --- | --- |
| Start and log in | A new tester reaches the overview using the README and viewer credentials. |
| Find a server | Search for atlas-api and identify its region. Verify read-only restrictions. |
| Compare costs | Load costs, enter 20 as a temporary target and explain the ring. Reload without saving and confirm the target is cleared. Save it explicitly, sign in again to check the amount, then clear it. Confirm that a different role does not inherit it. |
| Switch language | Change language with an open draft. Verify the draft and inspect the narrow layout. |
| Review activity | Distinguish empty receipts from an audit event. |
| Sign out | Return to sign-in without private server details. |

Record each result as pass, blocked or failed. Stop on unintended access or data loss. Collect one confusing label and one missing control per session. Prioritize permission and data risks, then blocked tasks, then visual polish. External results are pending. No testers have been contacted.

## Local checks before the pilot

The automated demo covered sign-in and sign-out, viewer restrictions, server search, the temporary budget and its reset, and both languages at 320, 390 and 1440 pixels. These checks use simulated records. They cannot measure task time, user satisfaction or how well a first-time user understands a warning. Record those observations separately when the private pilot is authorized.

## Anonymous feedback sheet

Record a random session label, candidate hash, browser family, language and viewport. Do not collect names or account details. Use one row per task. A blocked task has no numeric score. Keep any real feedback outside the public source tree.

| Task | Pass / blocked / failed | Seconds | Mistakes | Ease 1–5 | Confusing wording | Suggested improvement |
| --- | --- | ---: | ---: | ---: | --- | --- |
| Sign in | | | | | | |
| Find and inspect a server | | | | | | |
| Compare, persist and clear | | | | | | |
| Change language | | | | | | |
| Read activity | | | | | | |
| Sign out | | | | | | |

Stop for a permission or data leak. Otherwise rank findings by inability to finish, then frequency and severity. Repeat failed tasks after fixes.

<div dir="rtl" lang="fa">

## اجرای آزمایشی داوطلبانه

با رضایت داوطلب، فقط در دموی محلی و با نقش نمایشی شروع کنید. بدون راهنمایی اولیه ورود، یافتن سرور، تغییر و پاک کردن سقف، تعویض زبان، خواندن تاریخچه و خروج را امتحان کنید. در جدول بالا برای هر کار نتیجه، زمان، تعداد خطا و امتیاز راحتی از ۱ تا ۵ را یادداشت کنید. هیچ شناسه یا اطلاعات تماس ثبت نکنید. اگر دسترسی غیرمنتظره یا اطلاعات حساس دیدید، آزمون را متوقف کنید و خصوصی اطلاع دهید.

</div>
