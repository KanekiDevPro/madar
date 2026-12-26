Report sensitive issues privately as described in SECURITY.md before opening a pull request.

موارد امنیتی را پیش از ایجاد درخواست ادغام، طبق راهنمای SECURITY.md به‌صورت خصوصی گزارش کنید.

## Change and scope

## Checks and limitations

- [ ] Used only fixtures, with no cloud changes or secrets
- [ ] Reviewed authorization, receipts, backup and rollback implications
- [ ] Checked relevant RTL, LTR, keyboard and narrow layouts
- [ ] Described tests run and any failures or gaps

## Verification evidence

Give the commands, fixture role and expected result. Explain any skipped browser or provider. For UI changes include redacted examples in both directions. Do not upload raw archives or credentials.

- [ ] Updated documentation and checked sample configuration
- [ ] Compared permission and retry behavior before and after
- [ ] Described a rollback or explained why it is unnecessary
- [ ] Reviewed new public files in `release/scripts/public-files.json` and ran `npm run source:zip`
