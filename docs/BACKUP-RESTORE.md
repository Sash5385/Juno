# Резервні копії і відновлення

**Копії.** Щоночі о 03:00 (Київ) функція `nightlyBackup` зберігає дані кожного майстра в Storage: `backups/{YYYY-MM-DD}/{iid}.json` + `_global.json`, 30 днів. Працює лише з увімкненим тумблером у суперадмінці; там же кнопка «Зробити копію зараз» і статус. Не копіюються: чати, timeslots, сповіщення, push-токени.

**Відновлення** — `functions/scripts/restore-backup.js`, з ПК:

1. Firebase Console → Project settings → Service accounts → Generate new private key (файл НЕ комітити, після роботи видалити).
2. `cd functions && npm ci && cd ..`
3. `export GOOGLE_APPLICATION_CREDENTIALS=/шлях/до/ключа.json`
4. Перегляд (нічого не пише):
   `node functions/scripts/restore-backup.js --iid <iid> --date 2026-12-14 --keys bookings`
5. Запис — те саме + `--apply` (попросить ввести iid для підтвердження).

- `--mode merge` (типово): повертає лише видалене, новіші дані не чіпає. `--mode replace`: вузол цілком як у копії.
- `--keys` — вузли або підшляхи: `bookings,users`, `bookings/<uid>`. Без `--keys` — усі вузли копії.
- Перед записом створюється `restore-undo-<iid>-<час>.json`; скрипт друкує готову команду відкату.
- `--global` замість `--iid` — глобальні вузли (salons, slugs, індекси): стосуються всіх майстрів, лише `--keys` точково.
- iid майстра — у суперадмінці або в назві файлу копії в Storage.
