#!/usr/bin/env bash
# Builds the signed release APK into dist/anywhere.apk, in Docker (the Budget Buddy Android build image:
# JDK 17, Android SDK 35, Gradle). Set AW_VERSION_CODE for each build you install over an older one.
set -euo pipefail
cd "$(dirname "$0")"
: "${AW_VERSION_CODE:=1}" "${AW_VERSION_NAME:=0.1}"
if [ ! -f keystore/release.jks ]; then           # first build: make the signing key (back it up!)
  mkdir -p keystore && chmod 700 keystore
  head -c 24 /dev/urandom | base64 | tr -d '/+=' > keystore/pass && chmod 600 keystore/pass
  docker run --rm -u "$(id -u):$(id -g)" -v "$PWD/keystore:/ks" bb-android-build keytool -genkeypair -noprompt \
    -keystore /ks/release.jks -alias anywhere -keyalg RSA -keysize 3072 -validity 10000 \
    -dname "CN=Anywhere, O=magickite" -storepass "$(cat keystore/pass)" -keypass "$(cat keystore/pass)"
  chmod 600 keystore/release.jks
fi
# Own Gradle cache (other apps' builds lock the shared one); a new Docker volume is owned by root at first.
docker run --rm -v aw-android-gradle:/gradle bb-android-build chown "$(id -u):$(id -g)" /gradle
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e GRADLE_USER_HOME=/gradle \
  -e AW_KS_PASS="$(cat keystore/pass)" -e AW_VERSION_CODE -e AW_VERSION_NAME \
  -v aw-android-gradle:/gradle -v "$PWD:/src" -w /src bb-android-build gradle --no-daemon -q assembleRelease
mkdir -p dist && cp app/build/outputs/apk/release/app-release.apk dist/anywhere.apk
echo "dist/anywhere.apk  $(sha256sum dist/anywhere.apk | cut -c1-16)…"
