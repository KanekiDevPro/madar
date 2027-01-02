# Roadmap

## Release checks

- Have a second maintainer trace an operator request from grant to revocation and check that restoring a backup cannot bring back an old grant without review.
- Repeat the local recovery drill in a separate disposable installation. Record which receipts, locks and settings survive a restart.
- Try the bot in Telegram Desktop, Android and iOS. Check the panel on small screens with VoiceOver and TalkBack. Start with [these tasks](docs/pilot.md).
- Confirm that a private report reaches a maintainer. Run the [release checks](docs/release.md) on the exact revision proposed for release and rebuild the public ZIP independently.

## After 1.0

Start with the parts people find hard to use. The first questions are whether an operator can tell a request from an executed change and whether a missing cost or traffic reading is clear.

Provider migrations, remote backup storage and new provider integrations each need a separate proposal, test account and recovery plan.

See [the changelog](CHANGELOG.md) for work already in the code.
