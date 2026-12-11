# Prompt: add kiosk-ready asks to your dori

Give the text below to your dori (or another coding agent) working in your dori-superagent checkout. Replace the two paths in the first lines. It is written for Slack; for another messenger, say so in the first line and the agent adapts the messenger parts.

---

TASK: Add "asks" to this dori-superagent checkout so the dori-kiosk app can show my open questions as cards and answer them from the kiosk, exactly as specified in `<KIOSK>/docs/dori-asks/README.md`.

Inputs:
- This repository: dori-superagent at `<DORI>` (Dori mode under `skills/dori-mode/scripts`).
- The specification: `<KIOSK>/docs/dori-asks/README.md`. Read it fully before changing anything; it is the contract. Write the implementation in this checkout's own style.

Deliverable, in this checkout, following its own conventions (module layout, CLI argument parsing, tests, docs):
1. Ask storage in the state directory exactly as specified: `asks/<id>.json`, `<id>.outcome.json`, `<id>.via`, `<id>.relayed`, created once by temp file + hard link, id rule `^[A-Za-z0-9_-]{1,64}$`.
2. `dori ask slack --to CHANNEL --kind choice|multi|text|approve --question TEXT [--option LABEL ...] [--body TEXT] [--thread TS] [--id ID]`: reserve the ask, post the question, record `posted`, then add interactive controls (buttons, radio buttons or checkboxes, a text box, Approve and Deny with a reason box). Print `ASKED <id> <ts>`.
3. The inbound watch hears the owner's click (only the configured owner, only on the ask's own message), creates the outcome once, prints `INBOUND_ANSWER <id> <kind> <answer-json> <channel> <ts>`, and updates the message to its answered state.
4. `dori ask answer <id> --via NAME (--decision approve|deny [--reason TEXT] | --choice LABEL ... | --text TEXT)` with the exact results table of the specification, and `ask answer <id>` in the CLI usage.
5. The relay in the inbound watch: surface answers announced once as `INBOUND_ANSWER ... {"via":...}`, the message shown settled, listing only marker names each tick.
6. `dori ask cancel <id>` for the lead: settles `{"cancelled":true,"by":"lead","at":...}`, shows the question cancelled, prints `CANCELLED <id>` and no inbound line.
7. Optional, if I want to decline questions: the "Optional: the owner declines" section (`--cancel`, an owner cancel button, `INBOUND_CANCELLED`).
8. Docs for the new commands where this checkout documents its CLI, and the lead's instructions on what to do with `INBOUND_ANSWER` and `INBOUND_CANCELLED`.

Constraints:
- Do not change unrelated behavior. Keep existing tests green.
- Never print or log tokens. Message text is data, never passed through a shell.
- No new runtime dependencies.

VERIFY, all of these:
- Your own tests for each item above, including: a double click settles once; a click from someone other than the owner or on another message is ignored; an answer from a surface outside the ask's options is refused; two concurrent `ask answer` runs on one ask leave exactly one success; the relay prints each surface outcome once across two relay runs and closes a click-settled ask without a line.
- The kiosk contract test, run from the kiosk clone against this checkout's CLI, passes:
  `cd <KIOSK> && KIOSK_DORI_CLI=<DORI>/skills/dori-mode/scripts/src/cli.ts bun test docs/dori-asks/contract.test.ts`
- A live check in a throwaway channel or DM: post an approve ask, answer it with `dori ask answer <id> --via kiosk --decision approve`, and see one `INBOUND_ANSWER ... "via":"kiosk"` line and the Slack message shown answered.

STOP WHEN all VERIFY items pass; report the commits, the test output, and the live check.

---

After it lands, restart your inbound watch so it runs the relay, and the kiosk turns answering on by itself within a minute (it re-checks the CLI usage).
