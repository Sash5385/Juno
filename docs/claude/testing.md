# Тести
- Збірка: `npm run build` (обидва репо).
- Smoke (демо, без Firebase): `npx vite preview --port 4173` (адмінка) / `--port 4174` (клієнт), далі `cd tests/smoke && PW_CHROMIUM=/opt/pw-browsers/chromium node smoke.mjs admin http://localhost:4173` (або `client http://localhost:4174`). Відкриває `/?demo=1&lang=uk`.
- Правила БД: `npx firebase-tools@13 emulators:exec --only database --project demo-rt "cd tests/rules && cp ../../database.rules.json . && node rules.test.mjs; rm database.rules.json"`.
- Сценарії (сервер+клієнт): `CLIENT_DIR=/home/user/juno-client bash tests/flows/run.sh`.
- Функції: `node functions/test/i18n.test.js`, `node functions/test/rebook.test.js`, `node functions/test/telegram.test.js`; оплати: `npx firebase-tools@13 emulators:exec --only database --project demo-pay "node functions/test/payments.e2e.js"`.
- Юніт-тести фронтенду (ціна запису `src/pricing.js`, допуслуги, пакети, групи, салон, порахунки розкладу `scheduleIndex.js`): `for f in tests/addons/*.test.mjs; do node "$f"; done` — є в CI.
- Шлях нового майстра (реальний UI адмінки + реальні правила на емуляторах Auth/Database; є в CI): `PW_CHROMIUM=/opt/pw-browsers/chromium bash tests/e2e/run.sh`. Збірка з `VITE_EMULATOR=1` (код емуляторів у прод не потрапляє). Українська мова — через `locale: "uk-UA"` контексту.
- Playwright: `/opt/node-tools/node_modules/playwright/index.mjs`, chromium `/opt/pw-browsers/chromium`. Не використовувати `pkill -f` (вбиває власний shell) — лише kill PID.

- Сервер: `functions/index.js` — лише реекспорт; код у `functions/src/` за темами (base → notify → … → payments, без циклів). Новий спільний помічник — у нижчий шар. Серверні сценарії — `functions/test/server.e2e.js`.

- Аудит інтерфейсу (вручну, не в CI): `node tests/smoke/ui-audit.mjs <admin|salon|client> <URL> <папка> [320,390,1280]` — скриншоти + JSON: обрізаний текст, вихід за край, перекрите навбаром у кінці прокрутки, контраст, дрібний шрифт.
