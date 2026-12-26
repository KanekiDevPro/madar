# Local setup

[فارسی](local.fa.md) · [Home](../README.md)

Use a complete clone or an extracted workspace with sibling `release/` and `ui-prototype/` directories. Start at their parent. A single Worker bundle cannot rebuild the panel or run the demo.

```sh
cd release
node scripts/doctor.mjs
npm ci
npm run doctor -- --installed
npm run demo
```

The first check runs on Node alone. It checks Node 22.19+, core source files and direct dependency declarations against the lockfile. The second checks installed direct development dependency versions too. Add `--fa` for Persian. Exit codes are 0 for success, 1 for a failed check and 2 for unsupported arguments. The doctor does not contact a service, read credentials, probe ports or install dependencies.

The [preview](../ui-prototype/connected-preview.mjs) runs a local Worker with simulated provider responses. Open [the panel](http://127.0.0.1:18744/), choose the static password option and try `local-viewer` or `local-admin`. Look for the sample server `atlas-api`. Login by Telegram and operations that require an actual bot session are outside this demo. A successful simulated action does not prove the provider accepted a real request.

## Confirm your first run

Choose **Panel password** and use `local-viewer` in the local demo. Look for `atlas-api` and search for `192.0.2.42`. A viewer can inspect the server. Sign out, refresh and check that the sign-in screen returns. No Telegram or cloud account is needed. For a separate installation see the [setup guide](field-guide.md).

If an offline install reports `ENOTCACHED`, populate a trusted cache with a normal `npm ci` while connected to the registry. Keep the lockfile. If a direct Node test cannot find `dashboard.generated.js`, run `npm run build` first. The regular `npm test` command does that automatically.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| Missing UI or build inputs | Restore both sibling folders from the same revision. Run the doctor from `release/`. |
| Installation failed | Check Node and npm versions, registry/cache access and the lockfile. Keep development dependencies installed. |
| Port 18744 is busy | Use a free loopback port below. Leave other processes alone. |
| Login rejected | Check the port and password method. The default one-time method expects a Telegram code. |
| Stale UI | Stop with Ctrl+C, run the demo again and reload. Edit UI sources, never generated HTML. |
| Browser tests fail to launch | Check the selected browser and [test prerequisites](../CONTRIBUTING.md). |

PowerShell in `release/`

```powershell
$env:MADAR_PREVIEW_ORIGIN = "http://127.0.0.1:18748"
npm run demo
```

POSIX shell in `release/`

```sh
MADAR_PREVIEW_ORIGIN=http://127.0.0.1:18748 npm run demo
```

Use the URL printed by the preview. Stop it before running release verification on the same port. To remove the demo, stop the process and remove only your disposable checkout after saving any work. The demo creates no cloud resources.
