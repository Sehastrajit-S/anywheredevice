#!/usr/bin/env bash
# Builds the next version and publishes it on the tailnet: https://magickite/anywhere.apk + anywhere.json.
# The app reads the JSON and offers "Update available" when its versionCode is higher than the installed one.
# Usage: ./publish.sh "What's new"   (shown on https://magickite/store/)
set -euo pipefail
NOTES=${1:?usage: ./publish.sh "What's new"}
cd "$(dirname "$0")"
WWW=/var/www/magickite
last=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["versionCode"])' "$WWW/anywhere.json" 2>/dev/null || echo 0)
export AW_VERSION_CODE=$((last + 1)) AW_VERSION_NAME="0.$((last + 1))"
./build.sh
printf '{"versionCode": %d, "versionName": "%s", "url": "https://magickite/anywhere.apk"}\n' \
  "$AW_VERSION_CODE" "$AW_VERSION_NAME" > dist/anywhere.json
# APK first, then the JSON, so the app never points at an APK that isn't there yet.
sudo install -o root -g root -m 644 dist/anywhere.apk "$WWW/anywhere.apk"
sudo install -o root -g root -m 644 dist/anywhere.json "$WWW/anywhere.json"
~/work/tools/app-store/store.py publish anywhere-android "$NOTES"
echo "published $AW_VERSION_NAME (code $AW_VERSION_CODE)"
