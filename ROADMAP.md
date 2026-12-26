# Roadmap

## From v1.0.0-rc.5 to a stable release

See the [changelog](CHANGELOG.md), [demo](docs/walkthrough.md) and [pilot](docs/pilot.md). Use the [maintainer checklist](docs/candidate.md#maintainer-checklist) for each source release.

1. Run the [validation checklist](docs/validation.md). Check Firefox on a compatible runner and test on physical Android and iOS devices. Include assistive technology, long labels and the smallest supported viewport.
2. Have independent reviewers check identity, authorization, revocation, receipts, recovery, the release archive and provider-specific wording. Review uncommon English errors and bot submenus with native readers.
3. With separate authorization, run a recovery drill in a disposable environment with dedicated test accounts. Verify the restore inventory, account boundaries, grants, holds and absence of operation replays.
4. Before public access, configure private security reporting and confirm the hosted workflow on a private branch. Collect pilot feedback, prioritize issues and verify fixes.
5. Only publish or deploy after an explicit decision. Account migrations, remote archiving and new providers remain out of scope.
