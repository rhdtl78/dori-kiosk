# dori-kiosk

- Read README.md and CONTRIBUTING.md first; the rules in CONTRIBUTING.md bind code changes.
- The feed carries no secrets. A new field goes through `feed/redact.ts` and gets a case in `feed/model.test.ts`.
- `POST /asks/<id>/answer` is the only write path. It accepts only devices listed in `FEED_DEVICES` and confirmed by `tailscale whois`, and records answers only through `dori ask answer --via <device>`. Do not loosen the check or add write paths without the maintainer's approval.
- The feed never binds to `0.0.0.0` or a public route; `FEED_HOST` defaults to 127.0.0.1.
- Never commit auth keys, tokens, real tailnet addresses, hostnames or chat IDs, including in tests and docs.
- Do not upgrade a device's Tailscale app without checking compatibility with its control server.
- Run `cd feed && bun test` before committing feed changes, and build the app for app changes.
