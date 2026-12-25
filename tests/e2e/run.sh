#!/bin/bash
# Наскрізні тести на емуляторах Auth + Database: шлях нового майстра (адмінка, onboarding.e2e.mjs) і запис клієнта
# (клієнтський застосунок, booking.e2e.mjs). Обидва застосунки збираються з VITE_EMULATOR=1.
# Клієнт — з CLIENT_DIR (за замовчуванням ../Juno-client). Потрібні Java і Playwright (tests/smoke).
set -e
cd "$(dirname "$0")/../.."
ADMIN=$PWD
CLIENT_DIR=$(cd "${CLIENT_DIR:-../Juno-client}" 2>/dev/null && pwd) || { echo "Немає клієнта: вкажіть CLIENT_DIR"; exit 1; }
# Тести реєструють користувачів — збірка МУСИТЬ ходити в емулятори, а не в справжній Firebase
build() {
  (cd "$1" && VITE_EMULATOR=1 npx vite build --outDir dist-e2e --emptyOutDir > /dev/null)
  grep -rqs "127.0.0.1:9099" "$1/dist-e2e" || { echo "$1: збірка без емуляторів — зупинка"; exit 1; }
}
build "$ADMIN"
build "$CLIENT_DIR"
(cd "$ADMIN" && exec npx vite preview --outDir dist-e2e --port 4180 --strictPort > /dev/null 2>&1) &
P1=$!
(cd "$CLIENT_DIR" && exec npx vite preview --outDir dist-e2e --port 4181 --strictPort > /dev/null 2>&1) &
P2=$!
trap 'kill $P1 $P2 2>/dev/null; pkill -f "vite preview --outDir dist-e2e" 2>/dev/null' EXIT  # npx не передає kill самому vite
for port in 4180 4181; do for i in $(seq 1 30); do curl -sf http://localhost:$port > /dev/null && break; sleep 1; done; done
ln -sfn ../smoke/node_modules tests/e2e/node_modules   # playwright із tests/smoke
npx --yes firebase-tools@13 emulators:exec --config tests/e2e/firebase.json --only auth,database --project demo-e2e \
  "node $ADMIN/tests/e2e/onboarding.e2e.mjs && node $ADMIN/tests/e2e/booking.e2e.mjs && node $ADMIN/tests/e2e/timezone.e2e.mjs"
