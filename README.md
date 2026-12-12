# dori-kiosk

![dori-kiosk on a desk display: three questions waiting, the list after answering one with the answered question greyed below the open ones, and one question opened in full](docs/media/hero.png)

A wall or desk display for [Dori](https://github.com/sisyphuslabs/dori-superagent): an Android kiosk app that shows what your Dori lanes are doing and the questions waiting for you, and lets you answer them from the device.

One look tells you whether Dori needs you. OmO, the character in the middle, tilts with a "!" when a question is waiting, hops while lanes are working, breathes slowly when everything is idle, and turns gray and shuts its eyes when the device loses the connection. Tap the amber banner to open the questions, open one to read it in full, answer and confirm: you are back on the list, and the answered question stays there for a day, greyed and below the open ones.

## See it

<img src="docs/media/demo.gif" width="320" alt="Demo: three questions waiting, open the list, open the first question in full and scroll it, approve, confirm, and the app is back on the list with two open questions and the answered one greyed below them">

The same demo as [MP4](docs/media/demo.mp4) (27 s). Captured on a Toss Front (800x1280, Android 13) from a fixture feed with made-up lanes and questions; see [Regenerating the media](#regenerating-the-media).

| Needs an answer | Questions | The question in full |
|---|---|---|
| <img src="docs/media/home-asks.png" width="240" alt="Home with 3 questions waiting"> | <img src="docs/media/inbox.png" width="240" alt="Compact question cards: kind, age, question, a two-line summary and an open button"> | <img src="docs/media/detail.png" width="240" alt="Question detail: headings, bullets, bold and code with a shortened commit id, answer buttons pinned at the bottom"> |
| **Confirm before sending** | **Answered** | **Working** |
| <img src="docs/media/confirm.png" width="240" alt="Confirmation dialog: approve, send?"> | <img src="docs/media/answered.png" width="240" alt="Back on the list after answering: two open questions, then the answered one greyed with no buttons and the line 답함 · 승인 · via kiosk"> | <img src="docs/media/working.png" width="240" alt="Two lanes working, OmO hopping"> |

Everyone idle: <a href="docs/media/idle.png">idle.png</a>. Connection lost, last screen kept with a red banner: <a href="docs/media/offline.png">offline.png</a>. All lanes, by urgency: <a href="docs/media/lanes.png">lanes.png</a>.

It has two parts:

- `feed/`: a small [Bun](https://bun.sh) server that runs next to Dori, reads its state files, and serves a redacted `GET /status.json`. It accepts one write, `POST /asks/<id>/answer`, and only from devices you list.
- `app/`: a Kotlin + Jetpack Compose app for any Android 13+ phone or tablet. It polls the feed every 7 seconds and shows an animated OmO character, the number of open questions, and the lanes that are working, waiting or blocked. Open questions appear as compact cards; open one to read its body with headings, bullets and code, then answer it, or decline ("답 안 함"), after a confirmation screen.

The app talks to the feed over a private network. [Tailscale](https://tailscale.com) (or a self-hosted [Headscale](https://headscale.net)) is the recommended transport; the feed is never exposed publicly.

```
 Dori host                                          kiosk device (Android 13+)
 ~/.dori/state ──> feed (Bun, tailnet IP:8787) <──── app, polls /status.json
                         │  POST /asks/<id>/answer     (answers after confirming)
                         └─> dori ask answer <id> --via <device>
```

The UI text is in Korean.

## Requirements

- A Linux host running Dori mode from dori-superagent, with Bun 1.4.5 or newer.
- What you see depends on the dori you run:

  | Feature | Needs |
  |---|---|
  | Lanes and their state (working, waiting, blocked, idle) | any Dori mode install: the feed reads `lanes/` under the Dori state directory |
  | Live "working" state | `hc` (herdr-core) on the feed's `PATH`; without it, lanes show as idle |
  | Question cards | a dori that stores questions ("asks") under `asks/` in its state directory |
  | Answering from the device | a dori whose usage lists `ask answer <id> --via NAME` |
  | Declining from the device | the same, with `--cancel` in that usage line |

  Stock dori-superagent may not have asks yet. Without them the kiosk shows lanes, the question count reads `?`, and answering stays off. To add them to your own dori, [docs/dori-asks/](docs/dori-asks/) has the specification, a ready-to-paste [prompt](docs/dori-asks/PROMPT.md) for your dori to implement it, and a contract test that checks your dori against the kiosk feed. The feed re-checks dori's usage once a minute, so answering turns on without a restart.

- A tailnet that both the host and the device join.
- To build the app: JDK 17, the Android SDK (platform 35) with an NDK, and Go (the version in `tailnet/go.mod`). The Gradle wrapper downloads Gradle 8.10.2; the build compiles the embedded tailnet node in `tailnet/` with gomobile.
- `adb` to install the app, unless your device can install an APK another way.

## Setup

### 1. Get the code and check the feed

```sh
git clone https://github.com/rhdtl78/dori-kiosk.git ~/dori-kiosk
cd ~/dori-kiosk/feed
bun test
bun server.ts            # listens on 127.0.0.1:8787, read-only
curl -s http://127.0.0.1:8787/status.json
```

You should see JSON with `lanes`, `asks` and `"canAnswer": false`. Stop it with Ctrl-C.

### 2. Put the host and the device on a tailnet

1. Install Tailscale on the Dori host and sign in. Note its address: `tailscale ip -4`.
2. Install the Tailscale app on the device and sign in to the same tailnet. Devices without Google Play can sideload the official APK from <https://pkgs.tailscale.com/stable/>; verify it with `apksigner verify --print-certs` before installing.
3. On the host, find the device's address and node name: `tailscale status`, then `tailscale whois --json <device-ip>`. The node name the feed checks is `Node.ComputedName` in that output.

If you run your own Headscale, keep client and server versions compatible: check the Headscale release notes before upgrading the Tailscale app on the device, and pin the app if a newer client stops connecting. (One observed case: Tailscale for Android 1.106.4 could not complete WireGuard handshakes with Headscale 0.29.5, while 1.104.4 worked.) A device without a web browser cannot open the login URL; with Headscale, register it from the server instead (`headscale nodes register --user <user> --key <key>`, where the key is shown in the app's login URL).

### 3. Run the feed as a user service

```sh
mkdir -p ~/.config/dori-kiosk ~/.config/systemd/user
cp ~/dori-kiosk/contrib/feed.env.example ~/.config/dori-kiosk/feed.env
$EDITOR ~/.config/dori-kiosk/feed.env      # FEED_HOST, and FEED_DEVICES to allow answering
cp ~/dori-kiosk/contrib/dori-kiosk-feed.service ~/.config/systemd/user/
$EDITOR ~/.config/systemd/user/dori-kiosk-feed.service   # only if the clone or bun live elsewhere
systemctl --user daemon-reload
systemctl --user enable --now dori-kiosk-feed
loginctl enable-linger "$USER"             # keep it running after you log out
journalctl --user -u dori-kiosk-feed -n 5  # "feed on http://<tailnet-ip>:8787/status.json; answering devices: ..."
curl -s http://<tailnet-ip>:8787/status.json
```

If the tailnet is not up yet when the service starts, binding fails and systemd retries every 5 seconds.

### 4. Build and install the app

```sh
cd ~/dori-kiosk
./gradlew assembleDebug -PfeedUrl=http://<tailnet-ip>:8787/status.json
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The feed address is fixed at build time. An APK built without `-PfeedUrl` opens a screen that says so. The build compiles `tailnet/` for 64-bit ARM with the NDK pinned in `app/build.gradle.kts`; other devices run the app on their own network, or add `-PtailnetTargets=android/arm64,android/arm` (any `gomobile bind -target` list). The app keeps the screen on, hides the system bars, and runs in portrait; to use the device as a dedicated kiosk, set the app as the launcher or use your device's screen pinning.

### Optional: let the app join the tailnet itself

On some phones a VPN that stays on gets in the way (some payment wallets refuse to work while one is up). The app can instead run its own userspace Tailscale node ([tsnet](https://pkg.go.dev/tailscale.com/tsnet)): no Tailscale app, no VPN permission, and only the app's requests to the feed use it.

1. Build with your control server: `./gradlew assembleDebug -PfeedUrl=http://<tailnet-ip>:8787/status.json -PtailnetControlUrl=https://<headscale-host>` (Headscale or Tailscale's own `https://controlplane.tailscale.com`).
2. Make a single-use pre-auth key, e.g. `headscale preauthkeys create --user <user-id> --expiration 1h`.
3. Open the app's tailnet settings: the "앱 내장 tailnet 설정" button on the cannot-connect screen, or a long press on the footer line of the home screen. Enter the key and tap 등록. Or pass it with adb, then confirm it on the device (the app asks, since any app could send such an intent). This reads the key without echo, so it stays out of your shell history, and hands it to the device over stdin, since some devices log adb shell command lines:
   ```bash
   read -rs KEY && printf '%s\n' "$KEY" | adb shell 'read -r k; am start -n dev.dori.kiosk/.MainActivity --es tailnetAuthKey "$k"'; unset KEY
   ```
4. The device joins as `dori-kiosk-<model>` with its own tailnet address. To answer from it, add that node to `FEED_DEVICES` on the feed.

The node key is kept in the app's private storage, excluded from backups, and never logged; the node uploads no logs. It runs only while the app is on screen and reconnects when you return. 등록 해제 in the settings deletes the key; the node stays listed on the control server until you remove it there. An app that is not enrolled, or built without `-PtailnetControlUrl`, uses the device's network exactly as before.

## Configuration

The feed reads its environment once at startup (the service loads it from `~/.config/dori-kiosk/feed.env`). A wrong value stops the feed with a message naming the variable.

| Variable | Default | Meaning |
|---|---|---|
| `FEED_HOST` | `127.0.0.1` | Address to listen on. Use the host's tailnet address. `0.0.0.0` and `::` are refused. |
| `FEED_PORT` | `8787` | Port. |
| `FEED_DEVICES` | empty | Devices allowed to answer, as `name=ipv4` pairs separated by commas, e.g. `kiosk=100.101.102.103`. `name` is the device's node name from `tailscale whois`. Empty means read-only. |
| `FEED_STATE_DIR` | `$DORI_STATE_DIR`, else `~/.dori/state` | Dori's state directory. |
| `FEED_DORI_CLI` | `~/.dori/src/skills/dori-mode/scripts/src/cli.ts` | The dori CLI the feed runs (with its own Bun) to check for and record answers. |
| `FEED_TAILSCALE` | `tailscale` | Tailscale CLI used for `whois`. |
| `FEED_HC` | `hc` | herdr-core CLI used for `hc ls`. |
| `FEED_ACTION_LOG` | `~/.local/state/dori-kiosk/answers.jsonl` | Append-only log of every answer attempt. |

## Security model

- **Read-only by default.** `GET /status.json` is the only read. It carries lane titles and states, question text and options, and host load; it never carries tokens, message bodies or report text. Emails, URLs and token-like strings are masked (`feed/redact.ts`), and texts are length-capped.
- **The tailnet is the access control.** The feed has no login. It listens on one address, never on all interfaces, and should only be reachable over your tailnet. Traffic is plain HTTP inside WireGuard.
- **One write path.** `POST /asks/<id>/answer` is the only endpoint that changes anything: an answer, or `{"cancel":true}` to decline. Every other path and method is 404.
- **Device identity.** An answer is accepted only when the caller's address is listed in `FEED_DEVICES` and `tailscale whois` reports that address belongs to a node with the listed name. Anything else gets 403 before the request body is read. Bodies over 4 KB are refused.
- **Embedded node.** An app that joined the tailnet itself sends only its own feed requests through its node; it opens no local port or proxy, so other apps on the device cannot use the node's address to answer.
- **Confirmation on the device.** The app shows the exact answer and asks "send?" before it posts.
- **Dori records the answer.** The feed runs `dori ask answer <id> --via <device-name>`; dori settles the question once, so a second tap gets "already answered" and a conflicting answer gets 409. The ask id must match `[A-Za-z0-9_-]{1,64}`.
- **Audit log.** Every attempt is appended to `FEED_ACTION_LOG` with time, id, caller, result, and the reason's length but not its text.

## Troubleshooting

| Symptom | Check |
|---|---|
| App: "Dori에 연결할 수 없어요" (cannot connect) | Is the device on the tailnet? From the device's network, does `http://<tailnet-ip>:8787/status.json` answer? `tailscale ping` can succeed while ordinary traffic fails, so test an actual HTTP request. |
| App tailnet settings: "실패 · ..." | The key was used, expired, or belongs to another control server, or the control server is unreachable. The app keeps its node state either way and retries on its next start; if the key was bad, tap 등록 해제 and enroll with a new single-use key. |
| App: "피드 주소가 없어요" (no feed address) | The APK was built without `-PfeedUrl`. Rebuild with it. |
| Feed exits with `FEED_HOST: ... listens on every interface` | Set `FEED_HOST` to the host's tailnet address. |
| Feed exits with `FEED_DEVICES: ... is not name=ipv4` | Use `name=100.x.y.z`, comma-separated. |
| Service keeps restarting | `journalctl --user -u dori-kiosk-feed`; usually the tailnet address is not up yet, or `bun` is not at the path in `ExecStart`. |
| Cards show but there are no answer buttons ("Slack에서 답해줘") | `canAnswer` is false: `FEED_DEVICES` is empty, or the dori at `FEED_DORI_CLI` has no `ask answer`. Run `bun $FEED_DORI_CLI` and look for `ask answer <id>`. |
| Answering returns "이 기기에서는 보낼 수 없어" (403) | The device's address or node name does not match `FEED_DEVICES`. Run `tailscale whois --json <device-ip>` as the feed's user; the `ComputedName` must equal the listed name. |
| Question count shows `?` | The feed cannot read `asks/` under the state directory (missing with upstream Dori, or wrong `FEED_STATE_DIR`). |
| All lanes show idle | `hc ls` fails for the feed's user; check `FEED_HC` and `PATH`. |

## Hardware

The app works on any Android 13+ device. Notes for a specific device, the Toss Front PLF02WH running LineageOS, are in [docs/hardware/toss-plf02wh-lineageos.md](docs/hardware/toss-plf02wh-lineageos.md).

## Development

- Feed: `cd feed && bun test`.
- Your dori against the feed: `KIOSK_DORI_CLI=/path/to/dori/cli.ts bun test docs/dori-asks/contract.test.ts`.
- App: `./gradlew assembleDebug -PfeedUrl=...`.
- CI runs both on every pull request. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Regenerating the media

The screenshots and demo in `docs/media/` come from `docs/media/fixture-feed.ts`, a stand-in feed that serves made-up lanes and questions in the real feed's format. It reads no Dori state, keeps answers in memory only to list them as answered, and listens on loopback only.

```sh
bun docs/media/fixture-feed.ts --scene asks       # also: demo (one question), working, idle; stop it for offline
./gradlew assembleDebug -PfeedUrl=http://127.0.0.1:8788/status.json -PapplicationIdSuffix=.demo
adb install -r app/build/outputs/apk/debug/app-debug.apk   # installs dev.dori.kiosk.demo beside the real app
adb reverse tcp:8788 tcp:8788                              # the device reaches the fixture on its own loopback
adb shell am start -n dev.dori.kiosk.demo/dev.dori.kiosk.MainActivity
adb exec-out screencap -p > shot.png
```

Afterwards: `adb reverse --remove tcp:8788` and `adb uninstall dev.dori.kiosk.demo`.

## License

MIT, see [LICENSE](LICENSE), except the OmO character art: `app/src/main/res/drawable/omo_icon.xml` is the OmO icon from [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent) under the Sustainable Use License 1.0, which allows personal and non-commercial use only. See [third_party/omo/NOTICE.md](third_party/omo/NOTICE.md). For commercial use, replace that drawable with your own art. The screenshots and demo in `docs/media/` show that art and fall under the same notice.

## 한국어 요약

Dori의 레인 상태와 답을 기다리는 질문을 안드로이드 13 이상 기기에 보여주고, 기기에서 확인 후 답할 수 있게 하는 키오스크 앱과 상태 피드입니다. 피드는 Dori 호스트에서 tailnet 주소에만 바인딩하고, 쓰기는 `FEED_DEVICES`에 등록한 기기의 `POST /asks/<id>/answer` 하나뿐입니다. 설치는 위 Setup 순서를 따르세요.
