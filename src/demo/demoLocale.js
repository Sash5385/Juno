// Демо іншими мовами: місцеві імена, валюта, ціни й тексти замість українських (інтерфейс перекладає словник i18n).
// Імена частинами: ім'я + прізвище; частина без перекладу лишається як є.
const PARTS = { // [en, pl]
  "Марія": ["Mary", "Maria"], "Олексій": ["Alex", "Aleksander"], "Ірина": ["Irene", "Irena"], "Дмитро": ["Daniel", "Dominik"], "Софія": ["Sophie", "Zofia"], "Андрій": ["Andrew", "Andrzej"],
  "Наталія": ["Natalie", "Natalia"], "Наталя": ["Nora", "Nadia"], "Максим": ["Max", "Maksymilian"], "Катерина": ["Kate", "Katarzyna"], "Владислав": ["Victor", "Władysław"], "Анастасія": ["Anna", "Anna"],
  "Богдан": ["Brian", "Bogdan"], "Юлія": ["Julia", "Julia"], "Сергій": ["Simon", "Szymon"], "Олена": ["Helen", "Helena"], "Тарас": ["Thomas", "Tomasz"], "Вікторія": ["Victoria", "Wiktoria"],
  "Роман": ["Ryan", "Roman"], "Дарина": ["Diana", "Daria"], "Євген": ["Eugene", "Eugeniusz"], "Оксана": ["Olivia", "Oliwia"], "Артем": ["Arthur", "Artur"], "Людмила": ["Lucy", "Ludwika"], "Ярослав": ["James", "Jarosław"],
  "Аліна": ["Alice", "Alicja"], "Віталій": ["Vincent", "Witold"], "Галина": ["Grace", "Halina"], "Денис": ["Dennis", "Dawid"], "Єлизавета": ["Elizabeth", "Elżbieta"], "Захар": ["Zachary", "Zenon"], "Інна": ["Isabel", "Inga"],
  "Кирило": ["Carl", "Cyryl"], "Лариса": ["Laura", "Laura"], "Микола": ["Nicholas", "Mikołaj"], "Ніна": ["Nina", "Nina"], "Остап": ["Oscar", "Oskar"], "Поліна": ["Pauline", "Paulina"], "Ростислав": ["Russell", "Rafał"],
  "Світлана": ["Stella", "Sylwia"], "Тимур": ["Timothy", "Tymon"], "Уляна": ["Una", "Urszula"], "Федір": ["Frederick", "Fryderyk"], "Христина": ["Christine", "Krystyna"], "Яна": ["Jane", "Joanna"],
  "Ігор": ["Ian", "Igor"], "Анна": ["Hannah", "Hanna"], "Олег": ["Oliver", "Olgierd"], "Павло": ["Paul", "Paweł"], "Назар": ["Nathan", "Norbert"],
  "Шевчук": ["Shaw", "Szymczak"], "Коваленко": ["Cooper", "Kaczmarek"], "Бондаренко": ["Bennett", "Baran"], "Мельник": ["Miller", "Młynarczyk"], "Ткаченко": ["Turner", "Tkacz"], "Кравченко": ["Carter", "Krawczyk"],
  "Олійник": ["Oliver", "Olszewska"], "Поліщук": ["Parker", "Polak"], "Лисенко": ["Lewis", "Lis"], "Гриценко": ["Green", "Grabowski"], "Мороз": ["Morris", "Mróz"], "Савчук": ["Sawyer", "Sawicki"], "Руденко": ["Reed", "Rutkowska"],
  "Павленко": ["Palmer", "Pawlak"], "Кузьменко": ["Collins", "Kuźniar"], "Іваненко": ["Evans", "Iwański"], "Семенко": ["Stone", "Sikora"], "Гончаренко": ["Gordon", "Górski"], "Остапенко": ["Owen", "Ostrowska"],
  "Марченко": ["Marsh", "Marczak"], "Бойко": ["Boyd", "Bielska"], "Нестеренко": ["Nelson", "Nowicki"], "Пархоменко": ["Parsons", "Pająk"], "Коваль": ["Smith", "Kowal"], "Ткачук": ["Tucker", "Tkaczyk"], "Гнатюк": ["Grant", "Gajda"],
  "Петренко": ["Peters", "Pietrzak"], "Савченко": ["Saunders", "Sadowy"], "Кравець": ["Taylor", "Krawiec"], "Зінченко": ["Ellis", "Zięba"], "Литвин": ["Little", "Litwin"], "Бондар": ["Bond", "Bednarz"], "Карпенко": ["Carr", "Karpiuk"],
  "Шевченко": ["Shepherd", "Szewczyk"], "Квітка": ["Flowers", "Kwiatek"], "Соловей": ["Nightingale", "Słowik"], "Левченко": ["Lyon", "Lewandowska"], "Майстер": ["Specialist", "Specjalista"],
};
const TEXT = {
  "Київ, Оболонь": ["London, Camden", "Warszawa, Mokotów"], "Київ, Поділ": ["London, Soho", "Warszawa, Praga"], "Львів, центр": ["Bristol, city centre", "Kraków, centrum"], "Одеса, Аркадія": ["Brighton, seafront", "Gdańsk, Wrzeszcz"],
  "Онлайн · Zoom": ["Online · Zoom", "Online · Zoom"], "Київ, Печерськ · онлайн": ["London, Chelsea · online", "Warszawa, Śródmieście · online"], "Київ": ["London", "Warszawa"],
  "Зустріч із постачальником": ["Meeting with a supplier", "Spotkanie z dostawcą"], "Оплата рахунків": ["Pay the bills", "Opłacić rachunki"], "Офіс на Оболоні": ["Office in Camden", "Biuro na Mokotowie"], "Обід": ["Lunch", "Obiad"],
  "Уточнити побажання": ["Check preferences", "Dopytać o życzenia"], "Повторний візит": ["Repeat visit", "Kolejna wizyta"], "Підготувати матеріали": ["Prepare materials", "Przygotować materiały"], "Додаткові деталі в чаті": ["More details in the chat", "Szczegóły na czacie"],
  "Другий етап роботи": ["Second stage", "Drugi etap pracy"], "Коригування за результатом": ["Adjust to the result", "Poprawki po efekcie"], "Чи можна на 10 хвилин пізніше?": ["Can I come 10 minutes later?", "Czy mogę przyjść 10 minut później?"],
  "Буду з другом": ["I'll bring a friend", "Przyjdę ze znajomym"], "Хочу обговорити деталі на місці": ["I'd like to discuss the details on site", "Chcę omówić szczegóły na miejscu"],
  "Постійний клієнт, віддає перевагу ранковим годинам": ["Regular client, prefers mornings", "Stała klientka, woli poranne godziny"], "5 записів": ["5 bookings", "5 wizyt"],
  "Підготувати матеріали на завтра": ["Prepare materials for tomorrow", "Przygotować materiały na jutro"], "Нагадати про оплату за місяць": ["Remind about the monthly payment", "Przypomnieć o płatności za miesiąc"],
  "Доброго дня! Підкажіть, чи можна перенести завтрашній запис на годину пізніше?": ["Hello! Could we move tomorrow's booking an hour later?", "Dzień dobry! Czy można przełożyć jutrzejszą wizytę o godzinę później?"],
  "Добрий день, Маріє! Так, ставлю на 11:00 ✅": ["Hi Mary! Sure, 11:00 it is ✅", "Dzień dobry, Pani Mario! Tak, zapisuję na 11:00 ✅"], "Дякую велике!": ["Thank you so much!", "Dziękuję bardzo!"],
  "Андрію, я трохи запізнюсь, буду за 10 хвилин": ["Andrew, I'm running late, I'll be there in 10 minutes", "Spóźnię się trochę, będę za 10 minut"],
  "Нагадую: завтра запис о 10:00": ["A reminder: you're booked tomorrow at 10:00", "Przypominam: jutro wizyta o 10:00"], "Прийняв, буду вчасно 👍": ["Got it, I'll be on time 👍", "Jasne, będę na czas 👍"], "А щось брати з собою?": ["Should I bring anything?", "Czy coś ze sobą zabrać?"],
  "Чи є вільні години на суботу?": ["Do you have any free time on Saturday?", "Czy są wolne godziny w sobotę?"], "Так, на 11:00 та 12:00 вільно — записуйтесь у застосунку": ["Yes, 11:00 and 12:00 are free. You can book in the app", "Tak, wolne są 11:00 i 12:00. Można zapisać się w aplikacji"],
  "Ірино, на п'ятницю з'явилось вікно о 16:00 — якщо хочете, запишіться в застосунку": ["Irene, 16:00 on Friday has just opened up. Book it in the app if it suits you", "Pani Ireno, w piątek zwolniła się 16:00. Jeśli pasuje, proszę zapisać się w aplikacji"],
  "Дякую! Вже записалась 😊": ["Thank you! Already booked 😊", "Dziękuję! Już się zapisałam 😊"], "Чудово, чекаю на вас!": ["Great, see you then!", "Świetnie, czekam na Panią!"], "Дякую за запис! Результат дуже сподобався": ["Thank you! I love the result", "Dziękuję za wizytę! Efekt bardzo mi się podoba"],
  "Уважний майстер, пояснює кожен крок. Після трьох записів дуже задоволена. Рекомендую!": ["Very attentive and explains every step. Three visits in and I'm very happy. Recommended!", "Uważny specjalista, wyjaśnia każdy krok. Po trzech wizytach jestem bardzo zadowolona. Polecam!"],
  "Чітка робота й зрозумілі пояснення, результат з першого разу.": ["Clear work, clear explanations, and the right result first time.", "Precyzyjna praca i jasne wyjaśnienia, efekt za pierwszym razem."], "Зручна система запису — все в телефоні.": ["Booking is easy, everything is on my phone.", "Wygodne zapisy, wszystko w telefonie."],
  "Що хочете отримати від запису?": ["What would you like from your visit?", "Czego oczekujesz od wizyty?"], "Як зручніше спілкуватись": ["How would you like to be contacted", "Preferowany kontakt"], "Є особливі побажання чи обмеження": ["Any special requests or restrictions", "Szczególne życzenia lub ograniczenia"],
  "Телефон": ["Phone", "Telefon"], "Месенджер": ["Messenger", "Komunikator"], "Не телефонуйте": ["Please don't call", "Proszę nie dzwonić"],
};
const MONEY = /^(price|customPrice|discount|surcharge|prepayAmount|debtAmount|fixedPrice)$/;
const SETUP = { en: [0, "GBP", 20], pl: [1, "PLN", 5], de: [0, "EUR", 20], es: [0, "EUR", 20], fr: [0, "EUR", 20] }; // стовпчик, валюта, у скільки разів менші числа

export function localizeDemo(tree, lang) {
  const set = SETUP[lang];
  if (!set) return tree;
  const [i, currency, div] = set;
  const text = (s) => TEXT[s]?.[i] ?? (s.split(" ").every((w) => PARTS[w] || /^\d+$/.test(w)) ? s.split(" ").map((w) => PARTS[w]?.[i] ?? w).join(" ") : s);
  const seen = new WeakSet(); // послуги й записи трапляються в дереві кілька разів: ціну ділимо лише раз
  const walk = (o) => {
    if (seen.has(o)) return;
    seen.add(o);
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === "string") o[k] = text(v);
      else if (typeof v === "number" && MONEY.test(k)) o[k] = Math.round(v / div);
      else if (v && typeof v === "object") walk(v);
    }
  };
  walk(tree);
  for (const inst of Object.values(tree.instructors || {})) if (inst?.admin_settings) inst.admin_settings.currency = currency;
  return tree;
}
