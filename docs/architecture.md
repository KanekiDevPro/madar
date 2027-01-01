# Architecture

[فارسی](architecture.fa.md) · [Operator guide](operations.md)

```mermaid
flowchart LR
  Browser -->|Same-origin API| Worker
  Telegram -->|Webhook| Worker
  Cron --> Worker
  Worker -->|Accounts and cached data| KV
  Worker -->|CONTROL_PLANE| ControlPlane[(Durable Object / SQLite)]
  Worker -->|Provider adapters| Providers[DigitalOcean / Linode / AWS EC2]
  Worker -->|Notifications| Telegram
```

## Request paths

- [The build](../ui-prototype/build-connected.mjs) embeds the connected UI in the [Worker](../release/src/worker.js). The browser calls that origin. The [contract](../release/src/api-contract.js) defines methods and accepted fields. The server checks credentials and role, even when the UI hides an action.
- Telegram authenticates incoming updates with a shared webhook secret. The Worker checks the user and delegated account scope separately. [Request review](../release/src/operator-requests.js) records a decision. Execution uses a separate provider workflow.
- Scheduled work shares the Worker and storage. Delayed notifications or interrupted intake need review. A successful HTTP response alone cannot establish delivery or completion of a cloud operation.

## State and trust

[Panel authentication](../release/src/panel-auth.js) supports static credentials and signed admin sessions. A one-time `/password` is valid for five minutes. Session lifetime is one hour and access depends on current admin membership and the revocation check. [Diagnostics](../release/src/panel-exchange.js) at `/api/diag` and `/api/trust/diag` return one boolean (`ok`) for basic configuration. Neither endpoint probes a provider or reads storage. Use `/diagnostics` in a private admin chat for details.

KV holds account records and caches. [Credential handling](../release/src/security.js) uses AES-GCM for encrypted tokens and accepts legacy plaintext on read. Protect all exports. The [control plane](../release/src/control-plane.js) maintains coordinated state including receipts, locks, login controls and requests. A KV export cannot reconstruct it. Neither store provides a backup of provider disks. See [backup notes in Persian](../release/BACKUP-RESTORE.fa.md).
