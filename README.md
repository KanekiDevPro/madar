![Madar on desktop and mobile, showing the local demo](docs/images/madar-banner.png)

# Madar

Madar is a Telegram bot and web panel for DigitalOcean, Linode and AWS EC2. Both run on a single Cloudflare Worker in your account.

[Install on Cloudflare](#install) · [Upgrade](docs/field-guide.md#upgrade) · [Bot commands](docs/operations.md) · [Watch the demo](docs/images/tour.mp4) · [فارسی](README.fa.md)

## Local demo

Unpack the [latest source ZIP](https://github.com/KanekiDevPro/madar/releases/latest) and open a terminal in the folder that contains `release`. You’ll need Node.js 22.19 or newer and npm. The demo runs with six fictional servers. No account or bot token required.

```sh
cd release
npm run setup
npm ci
npm run demo
```

Open [the local panel](http://127.0.0.1:18744/), switch to **EN** and choose **Panel password**. Sign in with `local-viewer` and search for `192.0.2.42`. You should see `atlas-api` in Frankfurt.

Use `local-admin` to try the admin controls. Both passwords are public. Keep the demo on localhost and stop it with **Ctrl+C**. [Troubleshooting](docs/local.md)

<a id="install"></a>

## Install on Cloudflare

For a new installation, create a bot with BotFather, pick an unused Worker name and create an empty KV namespace in Cloudflare. Start in a separate directory with Git.

```sh
git clone https://github.com/KanekiDevPro/madar.git
cd madar/release
npm ci
npm run setup -- --new
```

The wizard asks for the Worker name and KV ID, then writes a local `wrangler.deploy.json`. Keep your bot token out of the terminal. Follow [the remaining steps](docs/field-guide.md#install) to configure secrets and the Telegram webhook.

Already running Madar? Use the [upgrade and rollback guide](docs/field-guide.md#upgrade).

<details>
<summary>Operator example, provider support and SSH access</summary>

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

</details>

## Known limits

Persian is the default. Use `/language en` in the bot or **EN** in the panel. A few provider prompts and validation errors still appear in Persian. Names and operator notes stay as entered. The map shows approximate locations.

The demo only simulates DigitalOcean. See [what the tests cover](docs/validation.md) and [upgrade and rollback notes](docs/field-guide.md) before connecting an account. For a reported problem, [contact the maintainer privately if it involves security](SECURITY.md).

[Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Roadmap](ROADMAP.md) · [Release checks](docs/release.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

[![CI](https://github.com/KanekiDevPro/madar/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/KanekiDevPro/madar/actions/workflows/ci.yml) · [Apache 2.0](LICENSE) · [Changelog](CHANGELOG.md)
