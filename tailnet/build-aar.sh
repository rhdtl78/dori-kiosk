#!/bin/sh
# Builds app/libs/tailnet.aar, the gomobile binding of this package. The app's Gradle build runs it.
# Needs Go (the version in go.mod) and an Android NDK: ANDROID_NDK_HOME, or the newest one under
# $ANDROID_HOME/ndk. gomobile and gobind are built from the versions pinned in go.mod.
# ts_omit_logtail leaves out Tailscale's log uploader, so the node never sends logs to log.tailscale.com.
set -eu
cd "$(dirname "$0")"
bin="$PWD/build/bin"
mkdir -p "$bin" ../app/libs
go build -o "$bin/" golang.org/x/mobile/cmd/gomobile golang.org/x/mobile/cmd/gobind
if [ -z "${ANDROID_NDK_HOME:-}" ] && [ -d "${ANDROID_HOME:-}/ndk" ]; then
    ANDROID_NDK_HOME="$ANDROID_HOME/ndk/$(ls "$ANDROID_HOME/ndk" | sort -V | tail -1)"
    export ANDROID_NDK_HOME
fi
PATH="$bin:$PATH" gomobile bind \
    -target="${TAILNET_TARGETS:-android/arm64}" -androidapi 33 \
    -javapkg dev.dori.kiosk -tags ts_omit_logtail -trimpath -ldflags="-s -w" \
    -o ../app/libs/tailnet.aar .
