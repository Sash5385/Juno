# Тести
- Збірка: `npm run build` (обидва репо).
- Smoke (демо, без Firebase): `npx vite preview --port 4173` (адмінка) / `--port 4174` (клієнт), далі `cd tests/smoke && PW_CHROMIUM=/opt/pw-browsers/chromium node smoke.mjs admin http://localhost:4173` (або `client http://localhost:4174`). Відкриває `/?demo=1&lang=uk`.
- Правила БД: `npx firebase-tools@13 emulators:exec --only database --project demo-rt "cd tests/rules && cp ../../database.rules.json . && node rules.test.mjs; rm database.rules.json"`.
- Сценарії (сервер+клієнт): `CLIENT_DIR=/home/user/juno-client bash tests/flows/run.sh`.
- Функції: `node functions/test/i18n.test.js`, `node functions/test/rebook.test.js`, `node functions/test/telegram.test.js`, `node --test functions/test/calendar.test.js` (підписка на календар); оплати: `npx firebase-tools@13 emulators:exec --only database --project demo-pay "node functions/test/payments.e2e.js"`.
- Юніт-тести фронтенду (ціна запису `src/pricing.js`, допуслуги, пакети, групи, салон, порахунки розкладу `scheduleIndex.js`): `for f in tests/addons/*.test.mjs; do node "$f"; done` — є в CI.
- E2E на емуляторах Auth/Database (реальний UI + реальні правила; є в CI обох репо): шлях нового майстра (`tests/e2e/onboarding.e2e.mjs`) і запис клієнта (`tests/e2e/booking.e2e.mjs`: SMS-вхід, запис, одночасний запис двох клієнтів, правила, скасування; майстер відкритий в адмінці й бачить записи наживо). Запуск: `PW_CHROMIUM=/opt/pw-browsers/chromium bash tests/e2e/run.sh` (клієнт — `CLIENT_DIR`, за замовчуванням ../Juno-client). Збірки з `VITE_EMULATOR=1` (код емуляторів у прод не потрапляє; run.sh зупиняється, якщо збірка не йде в емулятори). SMS-коди — з API емулятора. Українська — через `locale: "uk-UA"`.
- Playwright: `/opt/node-tools/node_modules/playwright/index.mjs`, chromium `/opt/pw-browsers/chromium`. Не використовувати `pkill -f` (вбиває власний shell) — лише kill PID.

- Сервер: `functions/index.js` — лише реекспорт; код у `functions/src/` за темами (base → notify → … → payments, без циклів). Новий спільний помічник — у нижчий шар. Серверні сценарії — `functions/test/server.e2e.js`.

- Аудит інтерфейсу (вручну, не в CI): `node tests/smoke/ui-audit.mjs <admin|salon|client> <URL> <папка> [320,390,1280]` — скриншоти + JSON: обрізаний текст, вихід за край, перекрите навбаром у кінці прокрутки, контраст, дрібний шрифт.
