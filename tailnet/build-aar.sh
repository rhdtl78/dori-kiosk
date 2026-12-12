#!/bin/sh
# Builds app/libs/tailnet.aar, the gomobile binding of this package. The app's Gradle build runs it.
# Needs Go (the version in go.mod) and ANDROID_NDK_HOME, the NDK pinned in app/build.gradle.kts
# (Gradle sets it). gomobile and gobind are built from the versions pinned in go.mod.
# ts_omit_logtail leaves out Tailscale's log uploader, so the node never sends logs to log.tailscale.com.
set -eu
cd "$(dirname "$0")"
bin="$PWD/build/bin"
mkdir -p "$bin" ../app/libs
go build -o "$bin/" golang.org/x/mobile/cmd/gomobile golang.org/x/mobile/cmd/gobind
if [ ! -d "${ANDROID_NDK_HOME:?set ANDROID_NDK_HOME to the pinned NDK}" ]; then
    echo "build-aar.sh: NDK not installed: $ANDROID_NDK_HOME (sdkmanager --install \"ndk;$(basename "$ANDROID_NDK_HOME")\")" >&2
    exit 1
fi
PATH="$bin:$PATH" gomobile bind \
    -target="${TAILNET_TARGETS:-android/arm64}" -androidapi 33 \
    -javapkg dev.dori.kiosk -tags ts_omit_logtail -trimpath -ldflags="-s -w" \
    -o ../app/libs/tailnet.aar .
