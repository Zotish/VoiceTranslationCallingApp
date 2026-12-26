#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
sdk=$ANDROID_HOME
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
out=$(mktemp -d)
mkdir -p "$out/classes" "$out/dex" releases
REACT_APP_BACKEND_URL="${VT_SERVER_URL:-}" npm run build --prefix client
"$tools/aapt2" compile --dir android/res -o "$out/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest android/AndroidManifest.xml \
  -A client/build -o "$out/app.apk" "$out/resources.zip"
"$JAVA_HOME/bin/javac" --release 8 -classpath "$platform" -d "$out/classes" android/MainActivity.java
"$JAVA_HOME/bin/jar" cf "$out/app.jar" -C "$out/classes" .
"$tools/d8" --min-api 26 --release --lib "$platform" --output "$out/dex" "$out/app.jar"
zip -qj "$out/app.apk" "$out/dex/classes.dex"
"$tools/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
"$tools/apksigner" sign --ks "$VT_KEYSTORE" --ks-pass file:"$VT_PASSWORD_FILE" \
  --out releases/VoiceTranslate.apk "$out/aligned.apk"
"$tools/apksigner" verify --verbose releases/VoiceTranslate.apk
