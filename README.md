[![Madar](docs/images/banner.svg)](docs/images/mark.svg)

[![Version](https://img.shields.io/badge/version-1.0.0--rc.5-126475)](CHANGELOG.md) [![Tests](https://img.shields.io/badge/tests-local%20fixtures-315581)](docs/release.md) [![CI workflow](https://img.shields.io/badge/CI-workflow-34526d)](.github/workflows/ci.yml) [![License](https://img.shields.io/badge/license-Apache--2.0-126475)](LICENSE)

[فارسی](README.fa.md) · [Local setup](docs/local.md) · [Operations](docs/operations.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

Madar brings a Telegram bot and a Persian-first web panel to the same Cloudflare Worker. Find a server across DigitalOcean, Linode and AWS EC2, review traffic and cost data, and follow a change by its operation receipt.

**v1.0.0-rc.5 · release candidate.** Try the [local demo](docs/start.md#en) with simulated accounts before connecting a provider. See the [release notes and known limits](docs/candidate.md#limits-and-feedback).

[Video · bot reply and local panel](docs/images/demo.webm) · [Source verification](docs/release.md) · [Validation and recovery](docs/validation.md) · [Code of conduct](CODE_OF_CONDUCT.md)

![Madar desktop panel with sample infrastructure](docs/images/overview.png)

[First deployment and operating costs](docs/field-guide.md) · [Known limits](#known-limits) · [Candidate notes](docs/candidate.md)

## Try it locally

Start in a complete checkout with **Node.js 22.19+ and npm**. Keep `release/` and `ui-prototype/` side by side. No cloud account, Telegram bot or real credentials are needed. Dependency installation needs npm registry access or a populated cache.

```sh
cd release
npm run setup
npm ci
npm run demo
```

1. Open [127.0.0.1:18744](http://127.0.0.1:18744/). Choose sign-in, then the **Panel password** option.
2. Enter `local-viewer`. Open the server list, search for `atlas-api` and inspect the traffic sample.
3. Sign out and use `local-admin` to compare the available controls. Both passwords are public demo values. Keep the preview on loopback and stop it with **Ctrl+C**.

[Illustrated walkthrough](docs/walkthrough.md) · [Mobile preview](docs/images/mobile.png) · [Setup, checks and troubleshooting](docs/local.md)

The language toggle preserves the current form. English is a preview. Some detailed warnings, validation messages and provider-specific flows are still in Persian. The map is schematic. The comparison limit stays in memory unless you choose **Save limit**. A saved amount belongs to the current panel identity and role and applies only in its currency. Static users sharing one login also share this preference. Use **Clear limit** to remove it. It never sets alerts or changes billing.

[Light mode](docs/images/light.png) · [English preview](docs/images/english.png) · [Private usability checklist](docs/pilot.md)

## What each provider supports

These are adapter capabilities. Credentials, region, resource state and individual workflows can further restrict an operation.

| Capability | DigitalOcean | Linode | AWS EC2 |
| --- | --- | --- | --- |
| Inventory, start, shutdown, reboot | Yes | Yes | Yes |
| Create from the web panel | Yes | Yes | No |
| Resize | Power off first | Provider checks | Power off first |
| Snapshot | Power off first | Provider checks | Volume workflow |
| Rebuild, password reset, backup toggle | Yes | Yes | No |
| AWS key identity | — | — | Separate migration and review |
| Backup restore from panel | — | Opt-in, confirmation required | — |
| Traffic in the shared model | Estimated egress | Transfer | Unavailable |

Costs depend on the source and billing period. Treat missing samples as unknown and check the provider invoice for settlement. See [adapter rules](release/src/provider-capabilities.js) and the [access matrix](docs/operations.md).

## Follow a request

An operator can ask for a reboot in a private Telegram chat. An admin reviews the request. Approval records the decision. To execute it the admin must separately select the account and server, check their state and confirm the operation. If a receipt is `unknown`, inspect the provider and the exact receipt before taking further action. Never retry on elapsed time alone.

## Project map

- [Architecture](docs/architecture.md) traces the bot, panel, Worker, KV and Durable Object boundaries.
- [Operator guide](docs/operations.md) covers configuration, roles, commands, upgrades, rollback and removal.
- [Development](CONTRIBUTING.md) covers checks and package verification. [Security](SECURITY.md) explains private reporting.
- [Changelog](CHANGELOG.md) and [roadmap](ROADMAP.md) separate local work from planned validation.

The source archive excludes build output, test logs and past audit attachments. Earlier reports list these local paths for reference. Use the guides above for a fresh checkout.

Madar is licensed under [Apache-2.0](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled assets.

### Operator notification language

With an active grant, send `/language en` or `/language fa` in your private bot chat. Use `/accounts` to check your access. A requester and an assigned operator receive notices in their own languages. Notes stay as written. Persian is the fallback if no preference is available. Reviewing a request does not run a server operation.

## Known limits

- The local viewer never changes a server. The demo uses synthetic DigitalOcean data. Availability, pricing and permissions vary by region and account.
- A Telegram operator can ask for a change. Review alone does not execute it. A lost response may leave an unresolved receipt. Check provider history before trying again.
- English coverage is partial. Names and notes retain their original language. A simulated phone cannot verify native installation, assistive technology or device notifications.
- The production Worker implements a Durable Object. A generated version hostname can return 404. Read [the staging guide](docs/field-guide.md) before testing any deployment.
