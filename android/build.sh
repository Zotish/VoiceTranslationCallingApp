#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
sdk=$ANDROID_HOME
tools="$sdk/build-tools/35.0.0"
out=$(mktemp -d)
mkdir -p releases
sh android/prepare-speech.sh
REACT_APP_BACKEND_URL="${VT_SERVER_URL:-https://voicetranslate-14hb.onrender.com}" npm run build --prefix client
"${GRADLE:-gradle}" -p android assembleRelease --console plain
unsigned=android/build/outputs/apk/release/VoiceTranslate-release-unsigned.apk
"$tools/apksigner" sign --ks "$VT_KEYSTORE" --ks-pass file:"$VT_PASSWORD_FILE" \
  --out "$out/release.apk" "$unsigned"
"$tools/apksigner" verify --verbose "$out/release.apk"
metadata=./android/build/outputs/apk/release/output-metadata.json
version=$(node -p "require('$metadata').elements[0].versionName")
code=$(node -p "require('$metadata').elements[0].versionCode")
cp "$out/release.apk" "releases/VoiceTranslate-$version.apk"
if [ "${VT_PUBLISH:-0}" = "1" ]; then
  if [ "$(wc -c < "$out/release.apk")" -gt 33554432 ]; then
    echo "APK exceeds the installed updater's 32 MiB limit" >&2
    exit 1
  fi
  mkdir -p server/android-release
  cp "$out/release.apk" server/android-release/VoiceTranslate.apk
  hash=$(shasum -a 256 "$out/release.apk" | cut -d ' ' -f 1)
  printf '{"versionCode":%s,"versionName":"%s","sha256":"%s"}\n' "$code" "$version" "$hash" > server/android-release/latest.json
fi
