# Operator guide

[راهنمای تنظیمات، مجوزها و بازیابی · Configuration and recovery](field-guide.md)


[فارسی](operations.fa.md) · [Home](../README.md) · [Architecture](architecture.md)

For a walkthrough, use the [local demo](local.md). The following checklist describes a separate, owner-managed installation. No deployment is part of the demo.

## Access matrix

| Identity | Scope | Allowed work | Limits |
| --- | --- | --- | --- |
| Telegram viewer | Each account explicitly granted in private chat | `/accounts` and `/find ACCOUNT QUERY` | No operation requests or panel login from the grant |
| Telegram operator | Same scope as viewer | Also `/request ACCOUNT SERVER reboot`, `shutdown` or `poweron` as the final argument | Review only, no direct execution |
| Telegram admin | Configured admin ID | Manage accounts, grant/revoke access, review requests, use operation workflows and request panel login | Account identity and provider checks still apply |
| Panel viewer | Static viewer password, first configured admin's context | Inventory, billing, audit, permitted reads and presentation preferences | No provider mutations, grants or backup export |
| Panel admin | Static password uses the first admin. Telegram session uses the authenticated admin. | Permitted provider changes, review, access management and backup tools | Some features, including bot favorites, require a Telegram session |

Send `/password` by itself in the private admin chat. Use the newest code once within five minutes. A new code replaces the previous one for that admin. Delete the message manually if it remains visible. Panel sessions issued before 1.0.2 require a fresh login.

Sign-out removes local access immediately. Wait for confirmation before assuming a Telegram session was revoked on the Worker. Static passwords remain valid after sign-out. Leaving the page clears local state and does not request server revocation.

A static viewer password can expose information across the admin's accounts. Use individual Telegram grants for narrower visibility. Identical static passwords resolve to viewer. Keep them distinct or leave them unset.

All administrators must trust one another. The shared control-plane backup spans administrators and can contain audit data and session revocations. Use separate installations for independent tenants. Keep exports private.

Restore cannot shorten a recorded session revocation or overwrite a pending warning. Restored resize receipts never start a workflow. Check the provider again before acknowledging a warning. If work remains, review the current state and submit a new request.

Sign in through Telegram and open **Settings → Accounts and sessions**. Enter provider tokens and AWS keys there. Activate a new account in the bot. Keep the old key valid until the panel has verified both identities and saved the replacement. Revoke the old key at the provider. If you see a plaintext warning, verify the encryption key, encrypt the records and reopen the list to check the count. Signing out other devices affects Telegram panel sessions for this admin. Rotate static passwords separately.

## Installation checklist

1. Establish ownership of a dedicated HTTPS origin, Worker, KV namespace, SQLite Durable Object and Telegram bot. Review [the template](../release/wrangler.jsonc) and [deployment gate](../release/scripts/deploy.mjs). The template contains placeholders. From `release/` use `npm run setup -- --installed --config wrangler.deploy.json` for a local structural check. Check actual resource ownership, migration state and secrets independently. The gate reads `release/wrangler.deploy.json`. Keep the owner-specific file out of source control.
2. Verify the entry point `dist/deploy/worker.mjs` relative to `release/`, the `KV` binding and the `CONTROL_PLANE` binding to class `ControlPlane`. Review migration history before selecting a tag. Select the intended cron schedule for monitoring and cleanup. Preserve existing resources when upgrading.
3. Set runtime configuration privately using the table below. Store secrets in the environment's secret store. Never put credentials in the public configuration, build output, screenshots or issue tracker.
4. Follow the owner's reviewed release process from a clean, verified revision. `npm run deploy` contacts Cloudflare. It is outside local setup. Record the previous version and rollback plan before a change.
5. Register the bot webhook for an HTTPS path outside `/api/` on that Worker, with Telegram's `secret_token` matching `WEBHOOK_SECRET`. Confirm in a private admin chat with `/diagnostics`. Check the origin and sign in with `/password`. Start with read-only provider access and compare inventory with an independently verified account before enabling changes.

| Runtime setting | Purpose |
| --- | --- |
| `ADMIN_ID` | Comma-separated Telegram admin IDs. `ADMINS` is a fallback. Order matters for static login. |
| `BOT_TOKEN`, `WEBHOOK_SECRET` | Separate private credentials for outgoing Telegram calls and inbound webhook authentication |
| `ENCRYPTION_KEY` | High-entropy secret used for provider credential encryption and signing key derivation. Preserve separately for recovery. |
| `APP_ORIGIN`, `PANEL_URL` | Use the same HTTPS origin. Leave credentials, query strings and fragments out of the panel address. `DASHBOARD_URL` is a fallback for the panel address. |
| `DASHBOARD_PASSWORD`, `DASHBOARD_READONLY_PASSWORD` | Optional static admin and viewer secrets. Never reuse demo values. |

## Routine checks

- `/health` checks intake and connectivity. `/ops` lists recent operations. `/receipt ACCOUNT ID` looks up an exact receipt.
- `/grant ACCOUNT USER viewer` or `operator` delegates access. Use `off` to revoke it. `/requests` lists the queue. Approval, rejection, referral and closure record review decisions without executing a server operation.
- `/cost` and `/backup` report costs and control-plane backup status. `/quiet 23:00 07:00` delays routine notices on Tehran time. Urgent alerts remain immediate.
- If an operation is `unknown`, preserve the lock, compare provider-side events with the resource and receipt ID, and reconcile before acknowledgement. Do not replay an interrupted webhook automatically.

## Upgrade and rollback

Inventory bindings, migrations, secrets, routes, cron schedules, pending receipts and the current Worker version. Preserve separate private backups of KV and the control plane. Verify the candidate locally and review storage compatibility in an isolated environment. After an approved upgrade, check sign-in, roles, inventory and existing receipts before resuming changes.

If checks fail, pause mutations. Restore a compatible previous Worker through the owner's change process only after checking data compatibility. Reverting code does not undo writes, billing or provider operations. Never delete a namespace to repair an upgrade. See [rollback notes in Persian](../release/ROLLBACK.fa.md).

## Decommissioning

Stop new work and reconcile open requests. Disable the webhook and schedules, revoke provider and panel access, and retain required backups, audit records and keys under the owner's retention policy. Remove routes and the Worker only after checking shared dependencies. Review persistent storage separately with the owner. Removing Madar leaves provider resources and any ongoing charges in place.

## Bot onboarding

In the administrator’s private chat use `/start`, `/help`, `/language` and `/about`. `/diagnostics` summarizes setup and scheduler health without account identifiers or keys. Treat `/health` as private. English covers navigation and selected flows. Some operational messages remain in Persian.

[Blank runtime settings](../release/.env.example) document names only. The demo needs no environment file.
