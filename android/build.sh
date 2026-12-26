#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
sdk=$ANDROID_HOME
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
out=$(mktemp -d)
mkdir -p "$out/classes" "$out/dex" releases
REACT_APP_BACKEND_URL="${VT_SERVER_URL:-https://voicetranslate-14hb.onrender.com}" npm run build --prefix client
"$tools/aapt2" compile --dir android/res -o "$out/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest android/AndroidManifest.xml \
  -A client/build -o "$out/app.apk" "$out/resources.zip"
"$JAVA_HOME/bin/javac" --release 8 -classpath "$platform" -d "$out/classes" android/*.java
"$JAVA_HOME/bin/jar" cf "$out/app.jar" -C "$out/classes" .
"$tools/d8" --min-api 26 --release --lib "$platform" --output "$out/dex" "$out/app.jar"
zip -qj "$out/app.apk" "$out/dex/classes.dex"
"$tools/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
"$tools/apksigner" sign --ks "$VT_KEYSTORE" --ks-pass file:"$VT_PASSWORD_FILE" \
  --out "$out/release.apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose "$out/release.apk"
version=$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' android/AndroidManifest.xml)
code=$(sed -n 's/.*android:versionCode="\([0-9]*\)".*/\1/p' android/AndroidManifest.xml)
cp "$out/release.apk" "releases/VoiceTranslate-$version.apk"
if [ "${VT_PUBLISH:-0}" = "1" ]; then
  mkdir -p server/android-release
  cp "$out/release.apk" server/android-release/VoiceTranslate.apk
  hash=$(shasum -a 256 "$out/release.apk" | cut -d ' ' -f 1)
  printf '{"versionCode":%s,"versionName":"%s","sha256":"%s"}\n' "$code" "$version" "$hash" > server/android-release/latest.json
fi
