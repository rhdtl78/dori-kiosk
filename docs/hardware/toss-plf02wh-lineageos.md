# Toss Front PLF02WH on LineageOS (optional)

dori-kiosk runs on any Android 13+ device. These notes are for one device it was built and tested on: the Toss Front PLF02WH, a counter-top display, running LineageOS 20 (Android 13). Installing LineageOS on it is outside this guide; the notes assume it already boots LineageOS with USB or wireless debugging available.

## The device

- Screen: 800x1280 pixels, portrait, 260 dpi (about 492x788 dp). The layout targets this size and scales to others.
- No Google Play services, no Play Store and no web browser. Apps are sideloaded as APKs with `adb install`. The app needs no Play services: it polls over HTTP instead of using push.

## adb over Wi-Fi

1. Enable Developer options and Wireless debugging in Settings.
2. From a computer on the same network: `adb pair <ip>:<pairing-port>` with the code shown on the device, then `adb connect <ip>:<port>`.
3. The port can change after a reboot; `adb mdns services` lists the current `_adb-tls-connect` endpoint.

## Tailscale without Play Store or browser

- Download the official universal APK from <https://pkgs.tailscale.com/stable/>, check it with `apksigner verify --print-certs`, and `adb install` it.
- To join a self-hosted Headscale, choose "Use an alternate server" in the app and enter your Headscale URL. The app then shows a login URL that the device cannot open; register the node from the Headscale server with `headscale nodes register --user <user> --key <key>`, taking the key from that URL.
- Keep the app version compatible with your Headscale. On this device, Tailscale 1.106.4 did not complete WireGuard handshakes with Headscale 0.29.5, and 1.104.4 did; pin the working version and check the Headscale release notes before upgrading.
- `tailscale ping` (disco) can succeed while ordinary traffic fails. Before blaming the app, test an actual HTTP request to the feed from the device's network.

## Installing dori-kiosk

```sh
./gradlew assembleDebug -PfeedUrl=http://<feed-tailnet-ip>:8787/status.json
adb connect <device-ip>:<port>
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n dev.dori.kiosk/.MainActivity
```

The app keeps the screen on and hides the system bars; swipe from an edge to show them briefly.
