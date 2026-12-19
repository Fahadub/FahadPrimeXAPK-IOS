#!/usr/bin/env bash
# Builds WifiRemote-v2.apk (version 2.2, in the folder above this one) without Android Studio or Gradle.
#
# Android 5 and newer. Needs a JDK (javac, keytool) and Android's command-line build tools. On Ubuntu or Debian:
#   sudo apt-get install openjdk-17-jdk-headless aapt dalvik-exchange zipalign apksigner zip curl
# The Android 14 framework (for aapt and javac) is downloaded once from Maven Central into ~/.cache.
#
# Signing: give the key file, and its password in KEYSTORE_PASS (KEY_ALIAS is "wifiremote" unless you set it):
#   KEYSTORE_PASS=... android/build.sh /path/to/wifiremote-v2.jks
# Android installs an update over v2 only when it is signed with the same key as before, so the published
# WifiRemote-v2.apk can only be updated with its own key. Without a key a new one is made in
# android/release.keystore (kept out of git): fine for your own phones, but it can't update the published app.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(dirname "$HERE")"
OUT="$REPO/WifiRemote-v2.apk"
B="$HERE/build"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/wifiremote-build"
FRAMEWORK_VER="14-robolectric-10818077"
FRAMEWORK="$CACHE/android-all-$FRAMEWORK_VER.jar"

for tool in aapt dalvik-exchange zipalign apksigner javac keytool zip; do
  command -v "$tool" >/dev/null || { echo "missing: $tool (see the top of this file)"; exit 1; }
done

if [ ! -s "$FRAMEWORK" ]; then
  echo "downloading the Android 14 framework (about 140 MB, once)…"
  mkdir -p "$CACHE"
  # Maven Central, or Google's copy of it when Central is busy
  for mirror in https://repo1.maven.org/maven2 https://maven-central.storage-download.googleapis.com/maven2; do
    if curl -fL --retry 2 -o "$FRAMEWORK.part" \
        "$mirror/org/robolectric/android-all/$FRAMEWORK_VER/android-all-$FRAMEWORK_VER.jar"; then
      mv "$FRAMEWORK.part" "$FRAMEWORK"
      break
    fi
  done
  [ -s "$FRAMEWORK" ] || { echo "could not download the Android framework"; exit 1; }
fi

rm -rf "$B"
mkdir -p "$B/gen" "$B/classes" "$B/assets/web/fonts" "$B/assets/web/icons"

# the connect page wears the remote's own styles, fonts and logo
cp -r "$HERE/assets/connect" "$B/assets/"
cp "$REPO/server/web/base.css" "$REPO/server/web/app.css" "$B/assets/web/"
cp "$REPO"/server/web/fonts/*.woff2 "$REPO/server/web/fonts/OFL.txt" "$B/assets/web/fonts/"
cp "$REPO/server/web/icons/logo.svg" "$B/assets/web/icons/"

echo "resources…"
aapt package -f -M "$HERE/AndroidManifest.xml" -S "$HERE/res" -A "$B/assets" -I "$FRAMEWORK" \
  -J "$B/gen" -F "$B/app.unsigned.apk" -0 woff2

echo "code…"
find "$HERE/src" -name '*.java' > "$B/sources.txt"
find "$B/gen" -name '*.java' >> "$B/sources.txt"
javac --release 8 -Xlint:-options -encoding UTF-8 -classpath "$FRAMEWORK" -d "$B/classes" @"$B/sources.txt"
dalvik-exchange --dex --min-sdk-version=21 --output="$B/classes.dex" "$B/classes"
(cd "$B" && zip -q -j app.unsigned.apk classes.dex)
zipalign -f -p 4 "$B/app.unsigned.apk" "$B/app.aligned.apk"

echo "signing…"
KEYSTORE="${1:-${KEYSTORE:-$HERE/release.keystore}}"
KEYSTORE_PASS="${KEYSTORE_PASS:-${KEY_PASS:-}}"  # KEY_PASS: the name build.sh used up to v2.1
KEY_ALIAS="${KEY_ALIAS:-wifiremote}"
if [ ! -f "$KEYSTORE" ]; then
  KEYSTORE_PASS="${KEYSTORE_PASS:-$(head -c 18 /dev/urandom | base64 | tr -d '/+=')}"
  keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -storepass "$KEYSTORE_PASS" -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 3072 -validity 12000 -dname "CN=Wi-Fi Remote" >/dev/null
  printf '%s\n' "$KEYSTORE_PASS" > "$KEYSTORE.pass"
  chmod 600 "$KEYSTORE" "$KEYSTORE.pass"
  echo "made a new signing key: $KEYSTORE (password in $KEYSTORE.pass). Keep both private."
fi
if [ -z "${KEYSTORE_PASS:-}" ] && [ -f "$KEYSTORE.pass" ]; then
  KEYSTORE_PASS="$(cat "$KEYSTORE.pass")"
fi
KEYSTORE_PASS="${KEYSTORE_PASS:?set KEYSTORE_PASS}" apksigner sign --ks "$KEYSTORE" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:KEYSTORE_PASS --out "$OUT" "$B/app.aligned.apk"
apksigner verify "$OUT"
rm -f "$OUT.idsig"
echo "built $OUT ($(du -k "$OUT" | cut -f1) KB)"
