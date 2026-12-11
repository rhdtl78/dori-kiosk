# Asks: what your dori needs for question cards and answers

The kiosk's lane view works with any Dori mode install. Question cards and answering from the device need your dori to keep questions ("asks") as files and to accept answers from another surface. Stock dori-superagent may not have this yet. This folder is everything your own dori needs to add it:

- this specification: the files, their schemas, the CLI contract and the lines your lead hears;
- [`PROMPT.md`](PROMPT.md): a prompt to give your dori (or any coding agent) so it implements this in your dori-superagent checkout, with the acceptance checks it must pass;
- [`contract.test.ts`](contract.test.ts): the acceptance test that runs the kiosk feed against your dori CLI.

This folder deliberately ships no implementation: your dori writes its own, in its own codebase and under its license, from this specification.

## How the pieces meet

```
 lead/lane:  dori ask slack ...  ──> asks/<id>.json (posted in your messenger with buttons)
 owner taps in the messenger    ──> asks/<id>.outcome.json ──> INBOUND_ANSWER line to the lead
 owner taps on the kiosk:  feed ──> dori ask answer <id> --via kiosk ...
                                    ──> asks/<id>.via + asks/<id>.outcome.json
                                    ──> your inbound relay ──> INBOUND_ANSWER ... {"via":"kiosk"} + messenger shows it answered
```

The kiosk feed only reads `asks/` and runs `dori ask answer`. How a question is posted and how a click is heard belong to your messenger integration; this document specifies what they must store and print so the kiosk and the lead agree with them.

## State files

All files live in `<stateDir>/asks/`, where `<stateDir>` is dori's state directory (`~/.dori/state` by default, `DORI_STATE_DIR` overrides it; the feed passes its own state directory to dori in `DORI_STATE_DIR`).

An ask id matches `^[A-Za-z0-9_-]{1,64}$`. Every file name is built from a checked id, so an id can never name a path outside `asks/`.

| File | Written | Content |
|---|---|---|
| `<id>.json` | once when the question is created, then replaced whole (rename) when it is posted | the ask record |
| `<id>.outcome.json` | exactly once, by whoever settles the ask first | the outcome |
| `<id>.via` | once, just before a surface settles the ask | `{"via":"<name>"}` |
| `<id>.relayed` | once, by the relay that announces a surface outcome | `{"at":"<iso>"}` |

**Create-once rule.** `<id>.json` (at creation), `<id>.outcome.json`, `<id>.via` and `<id>.relayed` are created by writing a temporary file in the same directory and hard-linking it to the final name (`link(2)`), then removing the temporary file. `link` fails with `EEXIST` for every writer but the first, in any process, so a double tap, a redelivered event, or a cancel racing an answer settles an ask exactly once. Readers never see a half-written file. A plain `open(O_CREAT|O_EXCL)` followed by a write does not give that guarantee, because a reader can see the empty file.

An ask is **open** while it has no outcome file, and **settled** once it has one. The kiosk lists open asks as cards and, below them and disabled, the asks settled in the last 24 hours (at most 10, newest first by the outcome's `at`).

### Ask record: `<id>.json`

```json
{
 "id": "deploy-42",
 "kind": "approve",
 "question": "Deploy *v1.4* to production?",
 "options": [],
 "allowOther": false,
 "body": "Optional context, shown under the question",
 "threadTs": "1700000000.000100",
 "askedAt": "2026-01-01T09:00:00.000Z",
 "posted": { "channel": "C0123", "ts": "1700000001.000200" }
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | the ask id, equal to the file name |
| `kind` | yes | `choice` (exactly one option), `multi` (one or more options), `text` (free text) or `approve` (approve or deny with an optional reason) |
| `question` | yes | the question in your messenger's markup; the kiosk converts Slack mrkdwn to plain text and redacts it |
| `options` | yes | option labels for `choice` and `multi`, `[]` otherwise; labels are distinct |
| `allowOther` | no | a `choice` ask also takes a typed answer in the messenger; the kiosk never offers it |
| `body` | no | longer context in your messenger's markup; the kiosk keeps Slack mrkdwn line structure (a line starting with `*bold*` becomes a heading, `•` or `-` lines become bullets, `*bold*` and `` `code` `` spans stay marked), redacts every piece, and shows up to 1500 characters |
| `threadTs` | no | the thread the question was posted in; the kiosk uses it to clear a lane's "waiting" state once every ask in that thread is settled |
| `askedAt` | yes | ISO time the ask was created; the kiosk sorts cards by it |
| `posted` | after posting | where the message landed; an ask without `posted` cannot be answered yet |

### Outcome: `<id>.outcome.json`

An answer:

```json
{ "answer": { "decision": "deny", "reason": "not today" }, "user": "kiosk", "via": "kiosk", "at": "2026-01-01T09:05:00.000Z" }
```

`answer` is one of:

| Kind | Answer |
|---|---|
| `choice` | `{"choice":"<label>"}`; a typed messenger answer adds `"other":true` |
| `multi` | `{"choices":["<label>", ...]}` in the ask's option order |
| `text` | `{"text":"<text>"}` |
| `approve` | `{"decision":"approve"\|"deny","reason":"<trimmed text, may be empty>"}` |

`user` is the messenger user who clicked, or the surface name for an answer from another surface. `via` is present only for an answer from another surface and names it. `at` is the ISO time the ask was settled; an outcome without it is not shown among the recently settled asks. A settled card shows the decision of an `approve` (never its reason), the chosen labels or the text (redacted), and `via`.

A cancellation (the owner-cancel parts, `by: "owner"` with `via`, are optional; see [Optional: the owner declines](#optional-the-owner-declines)):

```json
{ "cancelled": true, "by": "owner", "user": "kiosk", "via": "kiosk", "at": "2026-01-01T09:05:00.000Z" }
```

`by` is `owner` (the owner declined, in the messenger or on a surface) or `lead` (the lead withdrew the question). `via` names the surface when the owner cancelled on one; a cancel without `by` is the lead's. The kiosk treats every outcome, answer or cancel, as settled.

## The CLI the kiosk calls

The feed runs your dori CLI with Bun: `bun <FEED_DORI_CLI> ...`.

**Support probe.** Run with no arguments, the CLI prints its usage on stdout. Answering is offered on the kiosk only if that usage contains `ask answer <id>`. The feed re-checks once a minute.

**Answer.**

```
ask answer <id> --via NAME (--decision approve|deny [--reason TEXT] | --choice LABEL ... | --text TEXT | --cancel)
```

- `--via NAME`: the surface, `^[a-z0-9][a-z0-9-]{0,31}$`. The kiosk passes the device name from `FEED_DEVICES`.
- The answer must fit the ask's kind: `--decision` for `approve`, exactly one `--choice` for `choice`, one or more distinct `--choice` for `multi` (stored in option order), `--text` for `text`. Every `--choice` must be one of the ask's own labels; a typed "other" answer is never accepted from a surface.
- `--cancel` is optional; see below.
- Order: check `--via` and the id, read the ask, refuse if it is missing, not posted, or already settled, validate the answer, create `<id>.via`, then create `<id>.outcome.json`. If the outcome already exists at that moment, refuse as already settled.

**Results.** The feed maps these exactly:

| Situation | Exit | Output |
|---|---|---|
| answered | 0 | stdout `ANSWERED <id>` |
| cancelled (optional `--cancel`) | 0 | stdout `CANCELLED <id>` |
| already settled (by anyone) | 1 | last stderr line contains `already settled` |
| no such ask | 1 | last stderr line contains `no stored question` |
| id fails the id rule | 1 | last stderr line contains `not an ask id` |
| any other refusal | 1 | last stderr line explains it |

When the answer is refused as already settled, the feed reads `<id>.outcome.json`: if `via` is this device and the answer is the same, the kiosk shows it as already answered (a double tap); otherwise as answered elsewhere.

## The lines your lead hears

Your inbound watch (for Slack, `dori inbound slack`) prints one line per settled ask that the lead needs to act on.

A click in the messenger, after creating the outcome file:

```
INBOUND_ANSWER <id> <kind> <answer-json> <channel> <ts>
```

An answer from a surface, relayed by the inbound watch: the same line with `"via":"<name>"` added to the answer JSON:

```
INBOUND_ANSWER deploy-42 approve {"decision":"deny","reason":"not today","via":"kiosk"} C0123 1700000001.000200
```

The JSON is always on one line, and `<channel> <ts>` is the ask's `posted` place.

**Relay.** A few times a minute, the inbound watch lists `asks/*.via` without a matching `.relayed`, and for each one with an outcome: creates `<id>.relayed` (skip the ask if that fails: another relay has it), prints the line if the outcome came from that surface (an `answer` with `via`, or, with the optional cancel, a `cancelled` outcome with `by: "owner"` and `via`), and updates the messenger message to show it settled. An ask marked but settled by a click first gets `.relayed` and no line. An ask marked but not settled yet is left for the next tick. List only marker file names in the steady state; do not read every outcome file on every tick.

## Optional: the owner declines

A dori can let the owner decline a question instead of answering it, so the lead knows the waiting work is not to be done. The kiosk works without this. When your usage line for `ask answer` ends with `| --cancel)`, the kiosk shows a "답 안 함" (decline) button on every card; after confirmation it posts `{"cancel":true}` and the feed runs `ask answer <id> --via <device> --cancel`. Success shows as declined; a repeat from the same device after its own cancel is "already cancelled"; an ask settled any other way is a conflict. Without `--cancel` in the usage the button is hidden and the feed refuses a decline with 503.

- `ask answer <id> --via NAME --cancel` takes no answer flag. Same checks and order as an answer; the outcome is `{"cancelled":true,"by":"owner","user":NAME,"via":NAME,"at":"<iso>"}`, stdout `CANCELLED <id>`, exit 0. Afterwards the ask refuses every answer as already settled.
- An owner cancel in the messenger records `{"cancelled":true,"by":"owner","user":"<messenger user>","at":"<iso>"}`.
- The lead's own withdrawal (`dori ask cancel <id>`) records `"by":"lead"` and prints no inbound line; the lead already knows.
- The owner declining is announced once, for a messenger click right away and for a surface by the relay:

```
INBOUND_CANCELLED <id> <channel> <ts> {"by":"owner","via":"<surface name, or slack>"}
```

## Security notes

- The CLI trusts its caller: anyone who can run your dori CLI as you can answer. The kiosk feed restricts who reaches it (the device allow-list and `tailscale whois`); keep other surfaces behind a similar check.
- A surface answer can only pick the ask's own options, so a compromised surface cannot inject a new choice.
- Ask files contain the question text. Keep the state directory private to the user running dori.

## Checking your implementation

From a clone of this repository:

```sh
KIOSK_DORI_CLI=/path/to/your/dori/cli.ts bun test docs/dori-asks/contract.test.ts
```

This runs the kiosk feed, unchanged, against your CLI on a temporary state directory holding asks written as specified above: the support probe, answering, the double-tap and conflict cases, an unknown ask, and the decline (checked as working when your usage offers `--cancel`, as refused otherwise). Without `KIOSK_DORI_CLI` it fails and says so.
