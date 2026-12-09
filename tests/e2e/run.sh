#!/bin/bash
# Наскрізний тест шляху нового майстра: збирає адмінку з емуляторами (VITE_EMULATOR=1), запускає її
# і емулятори Auth + Database, проганяє tests/e2e/onboarding.e2e.mjs. Потрібні Java і Playwright (tests/smoke).
set -e
cd "$(dirname "$0")/../.."
VITE_EMULATOR=1 npx vite build --outDir dist-e2e --emptyOutDir > /dev/null
npx vite preview --outDir dist-e2e --port 4180 --strictPort > /dev/null 2>&1 &
PREVIEW=$!
trap 'kill $PREVIEW 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -sf http://localhost:4180 > /dev/null && break; sleep 1; done
ln -sfn ../smoke/node_modules tests/e2e/node_modules   # playwright із tests/smoke
npx --yes firebase-tools@13 emulators:exec --config tests/e2e/firebase.json --only auth,database --project demo-e2e "node $PWD/tests/e2e/onboarding.e2e.mjs"
