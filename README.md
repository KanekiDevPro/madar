![Madar on desktop and mobile, showing the local demo](docs/images/madar-banner.png)

# Madar

[![CI](https://github.com/KanekiDevPro/madar/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/KanekiDevPro/madar/actions/workflows/ci.yml) [![GitHub release](https://img.shields.io/github/v/release/KanekiDevPro/madar?include_prereleases&sort=semver)](https://github.com/KanekiDevPro/madar/releases) [Apache 2.0](LICENSE) · [فارسی](README.fa.md)

Madar is a self-hosted Telegram bot and web panel for managing servers across DigitalOcean, Linode and AWS EC2. Both run on one Cloudflare Worker.

Have an IP address but can’t remember which account it belongs to? Search for it in the panel. Open the server to see its region, traffic and the receipt from its last reboot.

[Watch the walkthrough](docs/images/tour.mp4) · [Installation and costs](docs/field-guide.md) · [Bot commands and permissions](docs/operations.md) · [Changelog](CHANGELOG.md)

## Try it locally

You need Node.js 22.19 or later and npm. Start at the root of the checkout. The demo uses six fictional servers and runs without a Telegram token or a cloud account.

```sh
cd release
npm run setup
npm ci
npm run demo
```

1. Open [127.0.0.1:18744](http://127.0.0.1:18744/), switch to **EN**, sign in with **Panel password** and enter `local-viewer`.
2. Search for `192.0.2.42`. You should see `atlas-api` in Frankfurt. Open it to see its traffic and operation history.
3. Sign out and try `local-admin` to see which controls become available. Keep the demo on localhost. Press **Ctrl+C** in the terminal to stop it.

Both passwords are public demo values. Choose your own credentials for a separate installation. If the preview fails to start, see [local setup](docs/local.md).

## When someone asks for a reboot

In a private chat, an operator can use `/accounts`, then `/find ACCOUNT atlas-api`. The command `/request ACCOUNT 42 reboot` asks an administrator to review the request. Replace `ACCOUNT` and `42` with the account and server IDs from the search.

Approval records a decision. Running the reboot takes a separate confirmation from an administrator. If the connection drops, use `/receipt ACCOUNT RECEIPT_ID` and check the provider console before trying again. An `unknown` result can mean the provider received the request but the reply never arrived.

## What each provider supports

| Task | DigitalOcean | Linode | AWS EC2 |
| --- | --- | --- | --- |
| List, start, shut down or reboot | Yes | Yes | Yes |
| Create from the web panel | Yes | Yes | Unavailable |
| Resize | Power off first | Provider checks | Power off first |
| Snapshot | Power off first | Provider checks | Volume workflow |
| Rebuild, reset password or toggle backups | Yes | Yes | Unavailable |
| Restore a provider backup in the panel | Unavailable | Opt in and confirm | Unavailable |
| Traffic | Estimated egress | Transfer | Unavailable |

Region, account permissions and current server state can narrow these options. Missing traffic samples stay unknown. Check the provider invoice for exact charges. AWS account identity migration needs [separate approval](docs/field-guide.md).

### Signing in to a new server

For Linode, save your **public SSH key** in the panel before creating a server in Telegram. Check the fingerprint and keep the matching private key on your device. The panel also accepts a password for Linode. Use the panel to reset it or rebuild the server.

DigitalOcean handles initial access. You can add a public SSH key in the panel. If you used an older version, [check whether you need to change a password](SECURITY.md).

## Known limits

Persian is the default. Use `/language en` in the bot or **EN** in the panel. A few provider prompts and validation errors still appear in Persian. Names and operator notes stay as entered. The map shows approximate locations.

The demo only simulates DigitalOcean. See [what the tests cover](docs/validation.md) and [upgrade and rollback notes](docs/field-guide.md) before connecting an account. For a reported problem, [contact the maintainer privately if it involves security](SECURITY.md).

[Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Roadmap](ROADMAP.md) · [Release checks](docs/release.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
