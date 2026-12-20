#!/usr/bin/env sh
# vendor/anthropic-sdk.js 를 다시 만드는 스크립트 (SDK를 새 버전으로 올릴 때만 필요)
set -e
TMP=$(mktemp -d)
cp "$(dirname "$0")/anthropic-sdk-entry.js" "$TMP/entry.js"
cd "$TMP"
npm init -y >/dev/null
npm install @anthropic-ai/sdk esbuild >/dev/null
npx esbuild entry.js --bundle --format=esm --minify --platform=browser --outfile=anthropic-sdk.js
cd - >/dev/null
cp "$TMP/anthropic-sdk.js" "$(dirname "$0")/../vendor/anthropic-sdk.js"
echo "vendor/anthropic-sdk.js 갱신 완료"
