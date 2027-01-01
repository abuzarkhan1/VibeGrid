#!/usr/bin/env bash
# Builds, signs and checks the release APK on this Mac: npm run release:apk -- android-v0.1.0-beta.1
set -euo pipefail
tag="${1:?Give a tag, such as android-v0.1.0-beta.1}"
cd "$(dirname "$0")/.."
item="VibeGrid Android signing key"
fingerprint="A5:09:B3:9D:6C:92:B5:EE:1C:D6:24:BB:6C:18:4D:CB:06:B1:FD:2A:C0:5A:CC:45:DA:87:9E:1E:E7:75:3A:B7"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
JAVA_HOME="$(/usr/libexec/java_home -v 17)"
export JAVA_HOME

info="$(node scripts/release.mjs version "$tag")"
version="$(sed -n 's/^version=//p' <<< "$info")"
VIBEGRID_VERSION_CODE="$(sed -n 's/^code=//p' <<< "$info")"
VIBEGRID_KEYSTORE="${VIBEGRID_KEYSTORE:-$HOME/VibeGrid-Keys/vibegrid-release.keystore}"
VIBEGRID_KEY_ALIAS=vibegrid
VIBEGRID_KEYSTORE_PASSWORD="$(security find-generic-password -a vibegrid -s "$item" -w)"
VIBEGRID_KEY_PASSWORD="$VIBEGRID_KEYSTORE_PASSWORD"
export VIBEGRID_VERSION_CODE VIBEGRID_KEYSTORE VIBEGRID_KEY_ALIAS VIBEGRID_KEYSTORE_PASSWORD VIBEGRID_KEY_PASSWORD
test -f "$VIBEGRID_KEYSTORE" || { echo "No signing key at $VIBEGRID_KEYSTORE" >&2; exit 1; }

(cd android && ./gradlew --no-daemon lintProductionRelease assembleProductionRelease)
unset VIBEGRID_KEYSTORE_PASSWORD VIBEGRID_KEY_PASSWORD

out="release/$version"
mkdir -p "$out"
cp android/app/build/outputs/apk/production/release/app-production-release.apk "$out/VibeGrid-$version.apk"
VIBEGRID_FINGERPRINT="$fingerprint" node scripts/release.mjs verify "$out/VibeGrid-$version.apk" "$tag" "$out/android-release.json"
(cd "$out" && shasum -a 256 "VibeGrid-$version.apk" > SHA256SUMS.txt)
echo "Ready: mobile/$out/VibeGrid-$version.apk"
