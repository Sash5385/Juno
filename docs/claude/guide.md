# Інструкція з показом (landing/guide, landing/en/guide, landing/pl/guide)

- Тексти: `scripts/guide/cards.mjs` (uk, шлях у демо), `cards.en.mjs`, `cards.pl.mjs` (лише тексти). Готові сторінки руками не правити.
- Змінився текст — `node scripts/guide/build.mjs`. Змінився екран застосунку — `npm run build`, `npx vite preview --port 4173`, далі `node scripts/guide/shoot.mjs uk|en|pl [картка …]` і `build.mjs`.
- Знімки робляться з фіксованою датою (вівторок 29.12.2026): розклад демо залежить від дня тижня.
- `build.mjs` перевіряє, що назви кнопок у лапках (en/pl) справді є в `src/i18n/dict.json`.
- Імена, ціни й валюта демо іншими мовами — `src/demo/demoLocale.js`.
