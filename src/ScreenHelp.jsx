// Довідка до екрана (кнопка «i» у шапці): що тут є і як цим користуватись. Те саме скляне вікно, що «Підказки по розкладу».
import { useContext } from "react";
import { createPortal } from "react-dom";
import { MetalIcon } from "./MetalIcon";
import { ThemeContext, GOLD } from "./theme.js";
import FogScope from "./FogScope";
import { getLang } from "./i18n";

// Повна інструкція на лендингу: українською — картки з показом, польською й англійською (для решти мов) — довідка
export const HELP_URL = () => `https://juno-booking.web.app${{ uk: "/guide/", pl: "/pl/help" }[getLang()] ?? "/en/help"}`;

// Тексти — українською (переклад через dict.json). i — іконка MetalIcon
export const SCREEN_HELP = {
  bookings: { title: "Записи списком", items: [
    { i: "list", t: "Усі записи по днях", d: "Натисніть на запис — телефон клієнта, послуга, ціна й кнопки дій." },
    { i: "users", t: "Черга", d: "Якщо хтось чекає на вільне місце, черга відкривається сама." },
  ] },
  queue: { title: "Черга очікування", items: [
    { i: "users", t: "Хто тут", d: "Клієнти, які хотіли записатись на зайнятий час. Щойно місце звільниться, вони дізнаються першими." },
    { i: "bell", t: "Запросити", d: "Клієнт отримує сповіщення, що час вільний, і може записатись. «Запросити ще раз» — нагадати." },
    { i: "check", t: "Записаний", d: "Позначте, коли клієнт уже записався, — він піде з активної черги." },
    { i: "clock", t: "Минулі", d: "Коли час минув, запит більше не активний. «Прибрати всі в архів» очищає список." },
  ] },
  students: { title: "Клієнти", items: [
    { i: "search", t: "Пошук і сортування", d: "Шукайте за ім'ям або телефоном. Сортування — за алфавітом або кількістю записів." },
    { i: "plus", t: "Новий клієнт", d: "Додайте клієнта вручну або надішліть йому запрошення в застосунок." },
    { i: "user", t: "Картка клієнта", d: "Телефон, записи, нотатки, пакети, колір у розкладі. Звідси можна написати, подзвонити чи записати." },
    { i: "paint", t: "Колір", d: "Колір клієнта — колір його записів у розкладі, щоб бачити постійних одразу." },
  ] },
  services: { title: "Послуги", items: [
    { i: "list", t: "Що бачить клієнт", d: "Клієнт обирає послугу під час запису. Вимкнена послуга з запису зникає, але не видаляється." },
    { i: "clock", t: "Тривалість і ціна", d: "Від тривалості залежить, скільки місця запис займе в розкладі. «Перерва після запису» — час на прибирання." },
    { i: "calendar", t: "Нова ціна з дати", d: "Ціна зміниться сама з обраного дня; візити до цієї дати — за старою ціною." },
    { i: "plus", t: "Допуслуги", d: "Додатки до послуги з окремою ціною й часом — клієнт обирає їх під час запису." },
    { i: "bell", t: "Нагадати про повторний запис", d: "Через вказану кількість днів клієнт отримає нагадування записатися знову." },
  ] },
  chats: { title: "Чати", items: [
    { i: "chat", t: "Листування", d: "Тут переписка з клієнтами. Натисніть на розмову, щоб відкрити її." },
    { i: "search", t: "Новий чат", d: "Почніть вводити ім'я чи телефон у пошуку — і оберіть клієнта." },
    { i: "bolt", t: "Швидкі відповіді", d: "Готові фрази одним дотиком — щоб не набирати те саме щоразу." },
    { i: "mega", t: "Розсилка", d: "Одне повідомлення одразу всім клієнтам: акція, вихідний, зміна адреси." },
  ] },
  stats: { title: "Статистика", items: [
    { i: "calendar", t: "Період", d: "День, місяць або свій період. Стрілки — попередній і наступний місяць." },
    { i: "chart", t: "Огляд", d: "Скільки записів і доходу, звідки клієнти, популярні послуги й години." },
    { i: "star", t: "Ціль місяця", d: "Вкажіть, скільки хочете заробити, — побачите, скільки лишилось." },
    { i: "users", t: "Клієнти й зайнятість", d: "Топ клієнтів, хто давно не приходив, які години заповнені найбільше." },
  ] },
  journal: { title: "Журнал", items: [
    { i: "note", t: "Усі зміни", d: "Нові записи, скасування й перенесення — з датою і часом, коли це сталося." },
    { i: "users", t: "Хто змінив", d: "Фільтр «Клієнти» або «Майстер» — що зробили клієнти, а що ви самі." },
    { i: "calendar", t: "Пошук і дата", d: "Знайдіть клієнта або перейдіть на потрібний день у календарі." },
  ] },
};

function Sheet({ help, onClose }) {
  const { BORDER, TEXT, SURFACE, SURF_HI } = useContext(ThemeContext);
  return createPortal(
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 9000, background: "rgba(0,0,0,0.35)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div role="dialog" aria-label={help.title} onClick={(e) => e.stopPropagation()} style={{
        width: "100%", maxWidth: 640, maxHeight: "88dvh", display: "flex", flexDirection: "column", color: TEXT,
        borderRadius: "22px 22px 0 0", border: `1px solid ${BORDER}`, borderBottom: "none",
        background: `linear-gradient(145deg,${SURF_HI},${SURFACE})`, backdropFilter: "blur(26px)", WebkitBackdropFilter: "blur(26px)",
      }}>
        <div style={{ position: "relative", textAlign: "center", padding: "16px 48px 12px", flexShrink: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 800, display: "inline-flex", alignItems: "center", gap: 7 }}><MetalIcon name="info" size={28}/>{help.title}</div>
          <button onClick={onClose} aria-label="Закрити" style={{ position: "absolute", top: 12, right: 14, width: 32, height: 32, borderRadius: "50%", border: "none", background: "none", color: "#ef4444", fontSize: 22, cursor: "pointer" }}>✕</button>
        </div>
        <div style={{ overflowY: "auto", WebkitOverflowScrolling: "touch", padding: "2px 14px calc(18px + env(safe-area-inset-bottom, 0px))", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,290px),1fr))", gap: 10 }}>
          {help.items.map((it) => (
            <div key={it.t} style={{ display: "grid", gridTemplateColumns: "48px 1fr", gap: 12, alignItems: "center", padding: "10px 12px", borderRadius: 16, background: "rgba(255,255,255,0.07)", border: "1px solid rgba(45,212,191,0.25)" }}>
              <div style={{ height: 48, borderRadius: 13, background: "rgba(45,212,191,0.10)", display: "flex", alignItems: "center", justifyContent: "center" }}><MetalIcon name={it.i} size={26}/></div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 800, lineHeight: 1.25 }}>{it.t}</div>
                <div style={{ fontSize: 12.5, lineHeight: 1.45, color: "rgba(255,255,255,0.82)", marginTop: 3 }}>{it.d}</div>
              </div>
            </div>
          ))}
          <div style={{ gridColumn: "1 / -1", textAlign: "center", fontSize: 12, marginTop: 4 }}>
            <a href={HELP_URL()} target="_blank" rel="noopener noreferrer" style={{ color: GOLD, fontWeight: 700 }}>Повна інструкція</a>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function ScreenHelp({ tab, onClose }) {
  const help = SCREEN_HELP[tab];
  return help ? <FogScope><Sheet help={help} onClose={onClose}/></FogScope> : null;
}
