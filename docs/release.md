# Preparing a source candidate · آماده‌سازی بسته

This is a local release checklist. Never push a working directory containing a private configuration, traces, local accounts, backups or deployment output. Use a fresh source directory. Start in `release/` with Python 3.12+, Node 22.19+, npm and the matching Playwright browsers available.

```sh
npm run setup
npm ci
npm run setup -- --installed
npm run release
npm run test:a11y
npm run test:matrix -- --html dist/dashboard.html
npm run test:kv-recovery
npm run verify:package
python test/public-source.py
npm run source:index
npm run source:zip
```

See the [independent review and recovery checklist](validation.md). The engine matrix needs Chromium, Firefox and WebKit. Run `npx --no-install playwright install chromium firefox webkit` separately on a machine authorized to download them. See [local requirements](local.md). Use a current vulnerability database and a clean Linux runner for the final review. Cached npm results do not establish current advisory status.

1. For version changes update `release/package.json`, both root version entries in `release/package-lock.json`, `release/src/version.js`, and the [change log](../CHANGELOG.md). Use x.y.z or x.y.z-beta.N, alpha.N or rc.N. Run the checks before creating any tag.
2. Review every entry in [public-files.json](../release/scripts/public-files.json) and check any additions against the source tree. Only listed paths are included. Tests contain synthetic AWS example IDs and a bare, invalid key heading. The built-in pattern scan is limited. Review media, names, sample credentials, historical reports and third-party terms manually.
3. `source:zip` writes `madar-VERSION-source.zip` in the checkout root and refuses to overwrite an existing archive. Keep prior versions separately. Compare the printed SHA-256 and extracted files. Rebuild from the extracted `madar/release/` directory. Byte equality for ZIP files assumes the same Python and compression versions. The internal verification package includes generated files and local evidence. Keep that package private.
4. The README badges follow main and the latest GitHub release, including previews. They cannot verify an unpublished checkout. Review the demo video before updating its SHA-256 in the source packager. Check hosted CI, private reporting, [pilot feedback](pilot.md) and independent review separately. Neither packaging command creates a Git tag, contacts providers to change resources, deploys or publishes a release.

<div dir="rtl" lang="fa">

## کنترل نسخهٔ عمومی

فقط سورس بازشده از بستهٔ بررسی‌شده را برای انتشار در نظر بگیرید. بستهٔ داخلی آزمون و پوشهٔ کاری شامل خروجی‌های محلی‌اند. در هر نسخه فهرست مجاز، رسانه‌ها و مجوزها را بررسی کنید. فایل خروجی با نام تکراری بازنویسی نمی‌شود. پس از استخراج، نصب و ساخت را دوباره انجام دهید و هش‌ها را مقایسه کنید. کنترل الگوهای حساس جای بازبینی مستقل را نمی‌گیرد. اجرای فرایند روی گیت‌هاب، دریافت بازخورد و تصمیم انتشار مراحل جداگانه‌اند.

</div>

## Verify the source download

From a clean extraction, run `npm run source:zip` in `release/`. Keep the printed digest separately. Verify a received ZIP with `Get-FileHash -Algorithm SHA256` on Windows or `sha256sum` on Linux. Rebuilding twice requires separate directories. Compare file bytes and digests on the same toolchain. The lockfile includes optional platform packages, so an installed dependency list may be smaller.

[Candidate notes](candidate.md) · [Operator configuration and rollback](field-guide.md)

## Offline rollout rehearsal

From `release` after the fixture gate, run `node scripts/plan-staged-release.mjs --rehearse local.json`. Keep observations outside the source tree. This command reads local evidence and simulates only 0%, 5% and 100%. It cannot change traffic or run a migration. A nonzero exit means the simulated rollout did not finish on the candidate.

Supply the same `baseline` object as the planner, a different `candidateId` UUID, an integer `startedAt` in milliseconds and ordered `proofs`. Each record carries the worker name, candidate ID, baseline ID, candidate SHA-256, an increasing `observedAt` timestamp, traffic percentage and explicit health observations. A failed observation stops the rollout. To test recovery, provide `rollback` with a fresh observation, candidate traffic zero, the original `versionId` and baseline SHA-256. The test in `release/test/staged-release.test.mjs` shows the exact fields and failure cases. Review identity, configuration and unexpected writes manually. No proof here is evidence of a live operation.

## Publication rehearsal

Start with an empty checkout and copy the **contents** of the extracted `madar/` directory, including `.github/`. Review the files you intend to stage. From `release/` run `python test/public-source.py` and `npm run source:index` after staging. The latter scans the working files and compares each blob to the Git index. It fails on unexpected paths, missing files, content drift or non-regular modes. The check is read-only and does not cover past commits, remote refs, LFS objects or binary image contents. Review those independently. Use `npm run source:zip` to build a source archive without Git.

در مخزن تمیز، محتوای پوشهٔ `madar` را در ریشه قرار دهید. پس از انتخاب و آماده‌سازی فایل‌ها برای ثبت، از پوشهٔ `release` فرمان `npm run source:index` را اجرا کنید. این دستور چیزی به Git اضافه نمی‌کند. اگر بررسی رد شد، تفاوت را در `git status`، `git diff` و `git diff --cached` بررسی کنید. برای حل خطا فایل ناشناس را خودکار وارد فهرست مجاز نکنید.
