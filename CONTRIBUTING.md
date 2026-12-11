# Contributing

Issues and pull requests are welcome.

## Setup

- Feed: Bun 1.4.5 or newer. `cd feed && bun test`. To check a dori against the feed: `KIOSK_DORI_CLI=/path/to/dori/cli.ts bun test docs/dori-asks/contract.test.ts`.
- App: JDK 17 and the Android SDK (platform 35). `./gradlew assembleDebug -PfeedUrl=http://127.0.0.1:8787/status.json`.

CI runs both on every pull request; keep them green.

## Rules the code depends on

- **The feed carries no secrets.** Every text field that reaches `status.json` goes through `feed/redact.ts`. When you add a field, add a case for it to `feed/model.test.ts`.
- **One write path.** `POST /asks/<id>/answer` is the only endpoint that changes state, and only a device listed in `FEED_DEVICES` whose node name `tailscale whois` confirms may use it. The device check runs before the body is read. Discuss any new write path or a looser check in an issue first.
- **Never listen on every interface.** `FEED_HOST` defaults to loopback, and wildcard addresses are refused.
- **Configuration is read in one place,** `feed/config.ts`, and a bad value stops the feed with the variable named instead of being ignored.
- **Neutral fixtures.** Tests use made-up names, addresses and IDs; never real Slack IDs, hostnames, tailnet addresses or project names.
- **The dori contract is `docs/dori-asks/README.md`.** A feed change that reads asks or calls dori differently updates that specification and its contract test together. The folder ships no implementation of dori's side: dori-superagent is under a different license, so do not copy or adapt its code here.
- **Fail soft per source.** A broken lane file, a missing `asks/` directory or a failing `hc ls` degrades only that part of the feed.

## Pull requests

Keep a pull request to one change with its tests, describe what you ran to check it, and add screenshots for UI changes.
