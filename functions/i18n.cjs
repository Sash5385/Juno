// Локалізація серверних текстів (push, сповіщення, автоповідомлення чату) мовою отримувача.
// Мова зберігається в БД: клієнт — users/{uid}/lang, власник — admin_settings/lang, майстер салону — staff/{uid}/lang.
// Ключ словника — український текст-шаблон з {змінними}; uk (або немає мови/рядка в словнику) → текст як є,
// тож поведінка для української не змінюється. Тексти, які змінив майстер (шаблони, повідомлення в чаті), у словнику
// не збігаються за ключем і лишаються без перекладу — перекладаються лише вбудовані (типові) тексти.
// УВАГА: заміна слів за напрямком (terms.cjs: запис→сеанс…) діє лише для uk — викликач застосовує її окремо.

const LANGS = ["uk", "en", "pl", "de", "es", "fr"];
const LOCALE = { uk: "uk-UA", en: "en-GB", pl: "pl-PL", de: "de-DE", es: "es-ES", fr: "fr-FR" };
const normLang = (l) => (LANGS.includes(l) ? l : "uk");

// [uk, en, pl, de, es, fr]
const E = (uk, en, pl, de, es, fr) => [uk, { en, pl, de, es, fr }];
const DICT = Object.fromEntries([
  // ── Загальне ──
  E("{date} о {time}", "{date} at {time}", "{date} o {time}", "{date} um {time}", "{date} a las {time}", "{date} à {time}"),
  E("Клієнт", "Client", "Klient", "Kunde", "Cliente", "Client"),
  E("Майстер", "Specialist", "Specjalista", "Profi", "Profesional", "Pro"),
  E("Повідомлення", "Message", "Wiadomość", "Nachricht", "Mensaje", "Message"),
  E("{h} год", "{h} h", "{h} godz.", "{h} Std.", "{h} h", "{h} h"),
  E("{m} хв", "{m} min", "{m} min", "{m} Min.", "{m} min", "{m} min"),
  E("{h} год {m} хв", "{h} h {m} min", "{h} godz. {m} min", "{h} Std. {m} Min.", "{h} h {m} min", "{h} h {m} min"),
  E("о {time}", "at {time}", "o {time}", "um {time}", "a las {time}", "à {time}"),
  E(" та ", " and ", " i ", " und ", " y ", " et "),
  E("послуга не групова", "this is not a group service", "to nie jest usługa grupowa", "keine Gruppenleistung", "el servicio no es grupal", "ce n’est pas une prestation de groupe"),
  E("у цей час уже інша група", "another group is already booked at this time", "o tej porze jest już inna grupa", "zu dieser Zeit gibt es schon eine andere Gruppe", "a esa hora ya hay otro grupo", "un autre groupe est déjà prévu à cette heure"),
  E("група заповнена", "the group is full", "grupa jest pełna", "die Gruppe ist voll", "el grupo está lleno", "le groupe est complet"),
  // ── Клієнту ──
  E("💳 Передоплату отримано", "💳 Prepayment received", "💳 Przedpłata otrzymana", "💳 Anzahlung erhalten", "💳 Anticipo recibido", "💳 Acompte reçu"),
  E("❌ Запис знято", "❌ Appointment released", "❌ Wizyta zwolniona", "❌ Termin freigegeben", "❌ Cita liberada", "❌ Rendez-vous libéré"),
  E("Передоплату за {date} о {time} не отримано вчасно", "Prepayment for {date} at {time} was not received in time", "Przedpłata za {date} o {time} nie wpłynęła na czas", "Die Anzahlung für {date} um {time} ist nicht rechtzeitig eingegangen", "El anticipo para el {date} a las {time} no llegó a tiempo", "L’acompte pour le {date} à {time} n’a pas été reçu à temps"),
  E("⌛ Запис знято: без передоплати", "⌛ Appointment released: no prepayment", "⌛ Wizyta zwolniona: brak przedpłaty", "⌛ Termin freigegeben: keine Anzahlung", "⌛ Cita liberada: sin anticipo", "⌛ Rendez-vous libéré : pas d’acompte"),
  E("📱 Поділитися номером", "📱 Share phone number", "📱 Udostępnij numer", "📱 Nummer teilen", "📱 Compartir número", "📱 Partager le numéro"),
  E("Щоб підтвердити запис, поділіться номером кнопкою нижче. Якщо ви зараз не записуєтесь у Juno — нічого не натискайте.", "To confirm your booking, share your number with the button below. If you are not booking in Juno right now, do not tap anything.", "Aby potwierdzić wizytę, udostępnij numer przyciskiem poniżej. Jeśli nie umawiasz się teraz w Juno — nic nie naciskaj.", "Um den Termin zu bestätigen, teilen Sie Ihre Nummer mit der Taste unten. Wenn Sie gerade keinen Termin in Juno buchen, tippen Sie nichts an.", "Para confirmar la cita, comparte tu número con el botón de abajo. Si ahora no estás reservando en Juno, no pulses nada.", "Pour confirmer le rendez-vous, partagez votre numéro avec le bouton ci-dessous. Si vous ne réservez pas sur Juno en ce moment, n’appuyez sur rien."),
  E("✅ Номер отримано. Поверніться в Juno — запис завершиться сам.", "✅ Number received. Go back to Juno — the booking will finish automatically.", "✅ Numer otrzymany. Wróć do Juno — wizyta zapisze się sama.", "✅ Nummer erhalten. Zurück zu Juno — der Termin wird automatisch abgeschlossen.", "✅ Número recibido. Vuelve a Juno: la cita se completará sola.", "✅ Numéro reçu. Revenez sur Juno — le rendez-vous se finalisera tout seul."),
  E("⚠️ Забагато заявок", "⚠️ Too many requests", "⚠️ Zbyt wiele zgłoszeń", "⚠️ Zu viele Anfragen", "⚠️ Demasiadas solicitudes", "⚠️ Trop de demandes"),
  E("Дочекайтесь підтвердження попередніх записів або напишіть майстру.", "Please wait for your previous bookings to be confirmed or message your specialist.", "Poczekaj na potwierdzenie poprzednich rezerwacji lub napisz do specjalisty.", "Bitte warten Sie auf die Bestätigung Ihrer bisherigen Termine oder schreiben Sie Ihrem Profi.", "Espera la confirmación de tus reservas anteriores o escribe a tu profesional.", "Attendez la confirmation de vos réservations précédentes ou écrivez à votre pro."),
  E("⚠️ Запис недоступний", "⚠️ Booking unavailable", "⚠️ Rezerwacja niedostępna", "⚠️ Termin nicht verfügbar", "⚠️ Reserva no disponible", "⚠️ Réservation indisponible"),
  E("Не вдалося записати в групу: {reason}.", "Could not book into the group: {reason}.", "Nie udało się zapisać do grupy: {reason}.", "Buchung in der Gruppe nicht möglich: {reason}.", "No se pudo reservar en el grupo: {reason}.", "Impossible de réserver dans le groupe : {reason}."),
  E("Майстер тимчасово не приймає нові записи.", "The specialist is temporarily not accepting new bookings.", "Specjalista chwilowo nie przyjmuje nowych rezerwacji.", "Der Profi nimmt vorübergehend keine neuen Buchungen an.", "El profesional no acepta nuevas reservas por el momento.", "Le pro n'accepte temporairement pas de nouvelles réservations."),
  E("📋 Запис заплановано", "📋 Appointment scheduled", "📋 Wizyta zaplanowana", "📋 Termin eingeplant", "📋 Cita programada", "📋 Rendez-vous planifié"),
  E("✅ Запис підтверджено", "✅ Appointment confirmed", "✅ Wizyta potwierdzona", "✅ Termin bestätigt", "✅ Cita confirmada", "✅ Rendez-vous confirmé"),
  E("❌ Запис скасовано", "❌ Appointment cancelled", "❌ Wizyta odwołana", "❌ Termin abgesagt", "❌ Cita cancelada", "❌ Rendez-vous annulé"),
  E("⚠️ Пізнє скасування", "⚠️ Late cancellation", "⚠️ Późne odwołanie", "⚠️ Kurzfristige Absage", "⚠️ Cancelación tardía", "⚠️ Annulation tardive"),
  E("{name} · {date} о {time} — менше ніж за {h} год", "{name} · {date} at {time} — less than {h} h before", "{name} · {date} o {time} — mniej niż {h} godz. wcześniej", "{name} · {date} um {time} — weniger als {h} Std. vorher", "{name} · {date} a las {time} — menos de {h} h antes", "{name} · {date} à {time} — moins de {h} h avant"),
  E("🔄 Запис перенесено", "🔄 Appointment rescheduled", "🔄 Wizyta przeniesiona", "🔄 Termin verschoben", "🔄 Cita reprogramada", "🔄 Rendez-vous déplacé"),
  E("Новий час: {date} о {time} (було {oldDate} о {oldTime})", "New time: {date} at {time} (was {oldDate} at {oldTime})", "Nowy termin: {date} o {time} (było {oldDate} o {oldTime})", "Neue Zeit: {date} um {time} (vorher {oldDate} um {oldTime})", "Nueva hora: {date} a las {time} (antes {oldDate} a las {oldTime})", "Nouvelle heure : {date} à {time} (avant : {oldDate} à {oldTime})"),
  E("🎉 Слот зарезервовано для вас!", "🎉 A slot is reserved for you!", "🎉 Termin zarezerwowany dla Ciebie!", "🎉 Ein Termin ist für Sie reserviert!", "🎉 ¡Hay un hueco reservado para ti!", "🎉 Un créneau est réservé pour vous !"),
  E("{date} о {time} — у вас 30 хвилин щоб записатись", "{date} at {time} — you have 30 minutes to book it", "{date} o {time} — masz 30 minut na rezerwację", "{date} um {time} — Sie haben 30 Minuten zum Buchen", "{date} a las {time} — tienes 30 minutos para reservar", "{date} à {time} — vous avez 30 minutes pour réserver"),
  E("📅 Звільнився слот!", "📅 A slot has opened up!", "📅 Zwolnił się termin!", "📅 Ein Termin ist frei geworden!", "📅 ¡Se ha liberado un hueco!", "📅 Un créneau s'est libéré !"),
  E("{date} о {time} — є вільне місце", "{date} at {time} — a spot is available", "{date} o {time} — jest wolne miejsce", "{date} um {time} — ein Platz ist frei", "{date} a las {time} — hay un hueco libre", "{date} à {time} — une place est disponible"),
  E("📅 Є вільний слот!", "📅 A free slot is available!", "📅 Jest wolny termin!", "📅 Ein freier Termin ist verfügbar!", "📅 ¡Hay un hueco libre!", "📅 Un créneau est disponible !"),
  E("⏰ Нагадування про запис", "⏰ Appointment reminder", "⏰ Przypomnienie o wizycie", "⏰ Terminerinnerung", "⏰ Recordatorio de cita", "⏰ Rappel de rendez-vous"),
  E("Завтра о {time} — {date}", "Tomorrow at {time} — {date}", "Jutro o {time} — {date}", "Morgen um {time} — {date}", "Mañana a las {time} — {date}", "Demain à {time} — {date}"),
  E("⏰ Запис через 2 години", "⏰ Appointment in 2 hours", "⏰ Wizyta za 2 godziny", "⏰ Termin in 2 Stunden", "⏰ Cita en 2 horas", "⏰ Rendez-vous dans 2 heures"),
  E("о {time} — {date}", "at {time} — {date}", "o {time} — {date}", "um {time} — {date}", "a las {time} — {date}", "à {time} — {date}"),
  E("📅 Час записатись знову", "📅 Time to book again", "📅 Czas umówić się ponownie", "📅 Zeit für den nächsten Termin", "📅 Es hora de volver a reservar", "📅 C'est le moment de reprendre rendez-vous"),
  E("Минуло {days} дн. після «{service}». Оберіть зручний час.", "{days} days have passed since “{service}”. Pick a convenient time.", "Minęło {days} dni od „{service}”. Wybierz dogodny termin.", "Seit „{service}“ sind {days} Tage vergangen. Wählen Sie einen passenden Termin.", "Han pasado {days} días desde «{service}». Elige un horario que te convenga.", "{days} jours se sont écoulés depuis « {service} ». Choisissez un horaire qui vous convient."),
  // ── Типові шаблони майстра (admin_data/templates; змінений майстром текст не перекладається) ──
  E("Нагадування за 24 год", "24-hour reminder", "Przypomnienie 24 godz. wcześniej", "Erinnerung 24 Std. vorher", "Recordatorio 24 h antes", "Rappel 24 h avant"),
  E("Нагадування за 2 год", "2-hour reminder", "Przypomnienie 2 godz. wcześniej", "Erinnerung 2 Std. vorher", "Recordatorio 2 h antes", "Rappel 2 h avant"),
  E("Нагадування за 24 години", "24-hour reminder", "Przypomnienie 24 godz. wcześniej", "Erinnerung 24 Std. vorher", "Recordatorio 24 h antes", "Rappel 24 h avant"),
  E("Нагадування за 2 години", "2-hour reminder", "Przypomnienie 2 godz. wcześniej", "Erinnerung 2 Std. vorher", "Recordatorio 2 h antes", "Rappel 2 h avant"),
  E("Підтвердження запису", "Booking confirmation", "Potwierdzenie rezerwacji", "Buchungsbestätigung", "Confirmación de reserva", "Confirmation de réservation"),
  E("Скасування запису", "Booking cancellation", "Odwołanie rezerwacji", "Buchungsstornierung", "Cancelación de reserva", "Annulation de réservation"),
  E("Вітання нового клієнта", "Welcome message", "Powitanie nowego klienta", "Willkommensnachricht", "Bienvenida al nuevo cliente", "Message de bienvenue"),
  E("Пропозиція вільного слоту", "Free slot offer", "Propozycja wolnego terminu", "Angebot eines freien Termins", "Oferta de hueco libre", "Proposition de créneau libre"),
  E("Прохання про відгук", "Review request", "Prośba o opinię", "Bitte um Bewertung", "Solicitud de reseña", "Demande d'avis"),
  E("Особливі умови", "Special offer", "Oferta specjalna", "Sonderangebot", "Oferta especial", "Offre spéciale"),
  E("Привіт, {ім'я}! 🔔 Нагадуємо про запис завтра {дата} о {час}. Чекаємо на тебе! Якщо потрібно перенести — напиши нам.",
    "Hi, {ім'я}! 🔔 A reminder about your appointment tomorrow, {дата} at {час}. We look forward to seeing you! If you need to reschedule, just message us.",
    "Cześć, {ім'я}! 🔔 Przypominamy o wizycie jutro, {дата} o {час}. Czekamy na Ciebie! Jeśli chcesz przełożyć termin, napisz do nas.",
    "Hallo, {ім'я}! 🔔 Wir erinnern dich an deinen Termin morgen, {дата} um {час}. Wir freuen uns auf dich! Wenn du verschieben möchtest, schreib uns einfach.",
    "¡Hola, {ім'я}! 🔔 Te recordamos tu cita de mañana, {дата} a las {час}. ¡Te esperamos! Si necesitas cambiarla, escríbenos.",
    "Bonjour {ім'я} ! 🔔 Nous vous rappelons votre rendez-vous demain, {дата} à {час}. Nous vous attendons ! Si vous devez le déplacer, écrivez-nous."),
  E("🔔 Нагадуємо: запис сьогодні о {час}. Майстер: {майстер}",
    "🔔 Reminder: your appointment is today at {час}. Specialist: {майстер}",
    "🔔 Przypominamy: wizyta dziś o {час}. Specjalista: {майстер}",
    "🔔 Zur Erinnerung: Dein Termin ist heute um {час}. Profi: {майстер}",
    "🔔 Recordatorio: tu cita es hoy a las {час}. Profesional: {майстер}",
    "🔔 Rappel : votre rendez-vous est aujourd'hui à {час}. Pro : {майстер}"),
  E("✅ {ім'я}, твій запис підтверджено!\n📅 {дата} о {час}\n💼 {послуга} — {ціна} ₴\nЧекаємо!",
    "✅ {ім'я}, your appointment is confirmed!\n📅 {дата} at {час}\n💼 {послуга} — {ціна} ₴\nSee you soon!",
    "✅ {ім'я}, Twoja wizyta została potwierdzona!\n📅 {дата} o {час}\n💼 {послуга} — {ціна} ₴\nDo zobaczenia!",
    "✅ {ім'я}, dein Termin ist bestätigt!\n📅 {дата} um {час}\n💼 {послуга} — {ціна} ₴\nBis bald!",
    "✅ {ім'я}, ¡tu cita está confirmada!\n📅 {дата} a las {час}\n💼 {послуга} — {ціна} ₴\n¡Te esperamos!",
    "✅ {ім'я}, votre rendez-vous est confirmé !\n📅 {дата} à {час}\n💼 {послуга} — {ціна} ₴\nÀ bientôt !"),
  E("❌ {ім'я}, на жаль запис {дата} о {час} скасовано. Якщо хочеш записатись на інший час — напиши нам або відкрий додаток.",
    "❌ {ім'я}, unfortunately your appointment on {дата} at {час} has been cancelled. If you want to book another time, message us or open the app.",
    "❌ {ім'я}, niestety wizyta {дата} o {час} została odwołana. Jeśli chcesz umówić się na inny termin, napisz do nas lub otwórz aplikację.",
    "❌ {ім'я}, dein Termin am {дата} um {час} wurde leider abgesagt. Wenn du einen anderen Termin buchen möchtest, schreib uns oder öffne die App.",
    "❌ {ім'я}, lamentablemente tu cita del {дата} a las {час} ha sido cancelada. Si quieres reservar otro horario, escríbenos o abre la app.",
    "❌ {ім'я}, votre rendez-vous du {дата} à {час} a malheureusement été annulé. Pour en réserver un autre, écrivez-nous ou ouvrez l'application."),
  E("👋 Вітаємо, {ім'я}! Раді бачити Вас у {майстер}!\nОбирайте послугу й зручний час та записуйтесь онлайн — будемо раді Вас бачити! 🙂",
    "👋 Hello, {ім'я}! Welcome to {майстер}!\nChoose a service and a time that suits you and book online — we look forward to seeing you! 🙂",
    "👋 Dzień dobry, {ім'я}! Witamy w {майстер}!\nProszę wybrać usługę i dogodny termin i umówić się online — będzie nam miło Państwa gościć! 🙂",
    "👋 Guten Tag, {ім'я}! Willkommen bei {майстер}!\nWählen Sie eine Leistung und eine passende Zeit und buchen Sie online — wir freuen uns auf Sie! 🙂",
    "👋 ¡Hola, {ім'я}! Le damos la bienvenida a {майстер}.\nElija un servicio y la hora que le convenga y reserve en línea: ¡será un placer verle! 🙂",
    "👋 Bonjour, {ім'я} ! Bienvenue chez {майстер} !\nChoisissez une prestation et un horaire qui vous convient et réservez en ligne — au plaisir de vous voir ! 🙂"),
  E("👋 Привіт, {ім'я}! Раді бачити тебе в {майстер}!\nОбирай послугу й зручний час та записуйся онлайн — будемо раді тебе бачити! 🙂",
    "👋 Hi, {ім'я}! Welcome to {майстер}!\nPick a service and a time that suits you and book online — we'd love to see you! 🙂",
    "👋 Cześć, {ім'я}! Witamy w {майстер}!\nWybierz usługę i dogodny termin i umów się online — chętnie Cię zobaczymy! 🙂",
    "👋 Hallo, {ім'я}! Willkommen bei {майстер}!\nWähle eine Leistung und eine passende Zeit und buche online — wir freuen uns auf dich! 🙂",
    "👋 ¡Hola, {ім'я}! ¡Bienvenido a {майстер}!\nElige un servicio y la hora que te venga bien y reserva en línea — ¡te esperamos! 🙂",
    "👋 Bonjour, {ім'я} ! Bienvenue chez {майстер} !\nChoisissez une prestation et un horaire qui vous convient et réservez en ligne — à bientôt ! 🙂"),
  E("👋 Привіт, {ім'я}! Раді бачити тебе в Juno!\nЯ — {майстер}, твій майстер.\nЗаписуйся на перший запис — будемо раді тебе бачити! 🙂",
    "👋 Hi, {ім'я}! Welcome to Juno!\nI'm {майстер}, your specialist.\nBook your first appointment — we'd love to see you! 🙂",
    "👋 Cześć, {ім'я}! Witamy w Juno!\nJestem {майстер}, Twój specjalista.\nUmów pierwszą wizytę — chętnie Cię zobaczymy! 🙂",
    "👋 Hallo, {ім'я}! Willkommen bei Juno!\nIch bin {майстер}, dein Profi.\nBuche deinen ersten Termin — wir freuen uns auf dich! 🙂",
    "👋 ¡Hola, {ім'я}! ¡Bienvenido/a a Juno!\nSoy {майстер}, tu profesional.\nReserva tu primera cita: ¡nos encantará verte! 🙂",
    "👋 Bonjour {ім'я} ! Bienvenue sur Juno !\nJe suis {майстер}, votre pro.\nPrenez votre premier rendez-vous — nous serons ravis de vous voir ! 🙂"),
  E("⏳ {ім'я}, з'явився вільний запис {дата} о {час}! Підтвердити запис → відкрий додаток.",
    "⏳ {ім'я}, a slot has opened up on {дата} at {час}! To book it, open the app.",
    "⏳ {ім'я}, zwolnił się termin {дата} o {час}! Aby go zarezerwować, otwórz aplikację.",
    "⏳ {ім'я}, am {дата} um {час} ist ein Termin frei geworden! Zum Buchen öffne die App.",
    "⏳ {ім'я}, ¡se ha liberado un hueco el {дата} a las {час}! Para reservarlo, abre la app.",
    "⏳ {ім'я}, un créneau s'est libéré le {дата} à {час} ! Pour le réserver, ouvrez l'application."),
  E("Привіт, {ім'я}! Як пройшов запис {дата}? Буду вдячний за відгук 🙏",
    "Hi, {ім'я}! How was your appointment on {дата}? I'd appreciate your feedback 🙏",
    "Cześć, {ім'я}! Jak minęła wizyta {дата}? Będę wdzięczny za opinię 🙏",
    "Hallo, {ім'я}! Wie war dein Termin am {дата}? Ich freue mich über dein Feedback 🙏",
    "¡Hola, {ім'я}! ¿Qué tal fue tu cita del {дата}? Agradecería tu opinión 🙏",
    "Bonjour {ім'я} ! Comment s'est passé votre rendez-vous du {дата} ? Je serais ravi d'avoir votre avis 🙏"),
  E("Привіт! Для тебе діє спеціальна пропозиція: {послуга} за {ціна} ₴. Діє тільки цього тижня!",
    "Hi! A special offer for you: {послуга} for {ціна} ₴. Valid this week only!",
    "Cześć! Mamy dla Ciebie ofertę specjalną: {послуга} za {ціна} ₴. Tylko w tym tygodniu!",
    "Hallo! Ein Sonderangebot für dich: {послуга} für {ціна} ₴. Nur diese Woche gültig!",
    "¡Hola! Tenemos una oferta especial para ti: {послуга} por {ціна} ₴. ¡Solo esta semana!",
    "Bonjour ! Une offre spéciale pour vous : {послуга} pour {ціна} ₴. Valable uniquement cette semaine !"),
  // ── Майстру / власнику ──
  E("⚠️ Запис у групу відхилено", "⚠️ Group booking rejected", "⚠️ Odrzucono rezerwację w grupie", "⚠️ Gruppenbuchung abgelehnt", "⚠️ Reserva en grupo rechazada", "⚠️ Réservation de groupe refusée"),
  E("{name} · {date} о {time}: {reason}", "{name} · {date} at {time}: {reason}", "{name} · {date} o {time}: {reason}", "{name} · {date} um {time}: {reason}", "{name} · {date} a las {time}: {reason}", "{name} · {date} à {time} : {reason}"),
  E("🔁 Запис перенесено", "🔁 Appointment rescheduled", "🔁 Wizyta przeniesiona", "🔁 Termin verschoben", "🔁 Cita reprogramada", "🔁 Rendez-vous déplacé"),
  E("📋 Новий запис", "📋 New booking", "📋 Nowa rezerwacja", "📋 Neue Buchung", "📋 Nueva reserva", "📋 Nouvelle réservation"),
  E("з {od} о {ot} на {nd} о {nt}", "from {od} at {ot} to {nd} at {nt}", "z {od} o {ot} na {nd} o {nt}", "von {od} um {ot} auf {nd} um {nt}", "del {od} a las {ot} al {nd} a las {nt}", "du {od} à {ot} au {nd} à {nt}"),
  E("{name} · {date} о {time}", "{name} · {date} at {time}", "{name} · {date} o {time}", "{name} · {date} um {time}", "{name} · {date} a las {time}", "{name} · {date} à {time}"),
  E("{date} о {time} · {phone}", "{date} at {time} · {phone}", "{date} o {time} · {phone}", "{date} um {time} · {phone}", "{date} a las {time} · {phone}", "{date} à {time} · {phone}"),
  E("✅ Підтвердив присутність", "✅ Attendance confirmed", "✅ Potwierdzono obecność", "✅ Teilnahme bestätigt", "✅ Asistencia confirmada", "✅ Présence confirmée"),
  E("💬 Коментар до запису", "💬 Booking comment", "💬 Komentarz do rezerwacji", "💬 Kommentar zur Buchung", "💬 Comentario de la reserva", "💬 Commentaire sur la réservation"),
  E("⭐ Оцініть візит", "⭐ Rate your visit", "⭐ Oceń wizytę", "⭐ Bewerten Sie Ihren Besuch", "⭐ Valora la cita", "⭐ Évaluez votre rendez-vous"),
  E("Як пройшов візит {date} о {time}? Залиште відгук", "How was your visit on {date} at {time}? Leave a review", "Jak minęła wizyta {date} o {time}? Zostaw opinię", "Wie war der Termin am {date} um {time}? Hinterlassen Sie eine Bewertung", "¿Qué tal la cita del {date} a las {time}? Deja tu opinión", "Comment s'est passé le rendez-vous du {date} à {time} ? Laissez un avis"),
  E("🎉 Новий клієнт", "🎉 New client", "🎉 Nowy klient", "🎉 Neuer Kunde", "🎉 Nuevo cliente", "🎉 Nouveau client"),
  E("Новий клієнт", "New client", "Nowy klient", "Neuer Kunde", "Nuevo cliente", "Nouveau client"),
  E("⏰ Нагадування", "⏰ Reminder", "⏰ Przypomnienie", "⏰ Erinnerung", "⏰ Recordatorio", "⏰ Rappel"),
  E("🔔 Нагадування", "🔔 Reminder", "🔔 Przypomnienie", "🔔 Erinnerung", "🔔 Recordatorio", "🔔 Rappel"),
  E("Нотатка на {date}", "Note for {date}", "Notatka na {date}", "Notiz für {date}", "Nota para el {date}", "Note pour le {date}"),
  E("🔒 Режим читання", "🔒 Read-only mode", "🔒 Tryb tylko do odczytu", "🔒 Lesemodus", "🔒 Modo de solo lectura", "🔒 Mode lecture seule"),
  E("Підписку не оплачено — акаунт переведено в режим читання. Оплатіть у Налаштуваннях, щоб відновити роботу.",
    "The subscription is unpaid — the account is now read-only. Pay in Settings to restore access.",
    "Subskrypcja nie została opłacona — konto przełączono w tryb tylko do odczytu. Opłać ją w Ustawieniach, aby przywrócić działanie.",
    "Das Abonnement wurde nicht bezahlt — das Konto ist jetzt im Lesemodus. Zahlen Sie in den Einstellungen, um die Nutzung fortzusetzen.",
    "La suscripción no se ha pagado: la cuenta está en modo de solo lectura. Paga en Ajustes para recuperar el acceso.",
    "L'abonnement n'est pas payé — le compte est passé en lecture seule. Payez dans les Réglages pour rétablir l'accès."),
  E("⚠️ Підписку не оплачено", "⚠️ Subscription unpaid", "⚠️ Subskrypcja nieopłacona", "⚠️ Abonnement nicht bezahlt", "⚠️ Suscripción sin pagar", "⚠️ Abonnement impayé"),
  E("Сьогодні остання доба — далі акаунт перейде в режим читання. Оплатіть у Налаштуваннях.",
    "Today is the last day — after that the account becomes read-only. Pay in Settings.",
    "Dziś ostatni dzień — potem konto przejdzie w tryb tylko do odczytu. Opłać w Ustawieniach.",
    "Heute ist der letzte Tag — danach wechselt das Konto in den Lesemodus. Zahlen Sie in den Einstellungen.",
    "Hoy es el último día: después la cuenta pasará a solo lectura. Paga en Ajustes.",
    "Aujourd'hui est le dernier jour — ensuite le compte passera en lecture seule. Payez dans les Réglages."),
  E("📨 Відповідь на ваше звернення", "📨 Reply to your message", "📨 Odpowiedź na Twoje zgłoszenie", "📨 Antwort auf Ihre Nachricht", "📨 Respuesta a tu mensaje", "📨 Réponse à votre message"),
  E("Відкрийте профіль, щоб прочитати", "Open your profile to read it", "Otwórz profil, aby przeczytać", "Öffnen Sie Ihr Profil, um sie zu lesen", "Abre tu perfil para leerla", "Ouvrez votre profil pour la lire"),
  E("⏳ Скоро завершення", "⏳ Ending soon", "⏳ Wkrótce koniec", "⏳ Läuft bald ab", "⏳ Finaliza pronto", "⏳ Bientôt terminé"),
  E("Пробний період", "The trial period", "Okres próbny", "Der Testzeitraum", "El periodo de prueba", "La période d'essai"),
  E("Підписка", "The subscription", "Subskrypcja", "Das Abonnement", "La suscripción", "L'abonnement"),
  E("{what} закінчується {date} (через {days} дн.). Продовжіть у Налаштуваннях.",
    "{what} ends on {date} (in {days} days). Renew in Settings.",
    "{what} kończy się {date} (za {days} dni). Przedłuż w Ustawieniach.",
    "{what} endet am {date} (in {days} Tagen). Verlängern Sie in den Einstellungen.",
    "{what} termina el {date} (en {days} días). Renueva en Ajustes.",
    "{what} se termine le {date} (dans {days} jours). Prolongez dans les Réglages."),
  E("↩️ Платіж повернено ({provider})", "↩️ Payment refunded ({provider})", "↩️ Płatność zwrócona ({provider})", "↩️ Zahlung erstattet ({provider})", "↩️ Pago reembolsado ({provider})", "↩️ Paiement remboursé ({provider})"),
  E("⚠️ Пакет не списано", "⚠️ Package not used", "⚠️ Pakiet nie został użyty", "⚠️ Paket nicht verwendet", "⚠️ Paquete no aplicado", "⚠️ Forfait non utilisé"),
  E("термін пакета минув", "the package has expired", "pakiet wygasł", "das Paket ist abgelaufen", "el paquete ha caducado", "le forfait a expiré"),
  E("у пакеті не лишилось записів", "no visits left in the package", "w pakiecie nie ma już wizyt", "im Paket sind keine Termine mehr übrig", "no quedan citas en el paquete", "il ne reste plus de rendez-vous dans le forfait"),
  E("пакет не діє на цю послугу", "the package does not cover this service", "pakiet nie obejmuje tej usługi", "das Paket gilt nicht für diese Leistung", "el paquete no cubre este servicio", "le forfait ne couvre pas cette prestation"),
  E("пакет не знайдено", "package not found", "nie znaleziono pakietu", "Paket nicht gefunden", "paquete no encontrado", "forfait introuvable"),
  E("⚠️ Ціна запису нижча за розрахункову", "⚠️ Booking price is lower than expected", "⚠️ Cena wizyty niższa niż wyliczona", "⚠️ Terminpreis niedriger als berechnet", "⚠️ Precio de la cita inferior al calculado", "⚠️ Prix du rendez-vous inférieur au prix calculé"),
  E("{name} · {date} о {time}: {got} замість {expected}", "{name} · {date} at {time}: {got} instead of {expected}", "{name} · {date} o {time}: {got} zamiast {expected}", "{name} · {date} um {time}: {got} statt {expected}", "{name} · {date} a las {time}: {got} en lugar de {expected}", "{name} · {date} à {time} : {got} au lieu de {expected}"),
  E("{date} о {time} — цей час уже недоступний. Оберіть інший.", "{date} at {time} — this time is no longer available. Please choose another.", "{date} o {time} — ten termin jest już niedostępny. Wybierz inny.", "{date} um {time} — diese Zeit ist nicht mehr verfügbar. Bitte wählen Sie eine andere.", "{date} a las {time}: esta hora ya no está disponible. Elige otra.", "{date} à {time} — ce créneau n’est plus disponible. Choisissez-en un autre."),
  E("📅 З'явились нові слоти!", "📅 New slots are open!", "📅 Pojawiły się nowe terminy!", "📅 Neue Termine sind verfügbar!", "📅 ¡Hay nuevos huecos!", "📅 De nouveaux créneaux sont disponibles !"),
  E("Відкрились нові години для запису. Поспішай!", "New booking times have opened. Hurry!", "Otwarto nowe godziny zapisów. Pospiesz się!", "Neue Buchungszeiten sind offen. Buchen Sie jetzt!", "Se han abierto nuevas horas de reserva. ¡Date prisa!", "De nouveaux horaires sont ouverts. Dépêchez-vous !"),
  E("⛔ Клієнт забивав календар", "⛔ A client was blocking your calendar", "⛔ Klient blokował kalendarz", "⛔ Ein Kunde hat den Kalender blockiert", "⛔ Un cliente bloqueaba el calendario", "⛔ Un client bloquait le calendrier"),
  E("Обліковий запис займав слоти без запису ({n} за добу). Займати слоти йому заборонено на 24 год.", "An account took slots without booking ({n} per day). It cannot take slots for 24 h.", "Konto zajmowało terminy bez rezerwacji ({n} na dobę). Przez 24 godz. nie może zajmować terminów.", "Ein Konto hat Zeiten ohne Buchung belegt ({n} pro Tag). Es kann 24 Std. keine Zeiten belegen.", "Una cuenta ocupaba huecos sin reservar ({n} al día). No podrá ocupar huecos durante 24 h.", "Un compte occupait des créneaux sans réserver ({n} par jour). Il ne peut plus en occuper pendant 24 h."),
  E("🧹 Звільнено слоти без запису", "🧹 Slots without a booking released", "🧹 Zwolniono terminy bez rezerwacji", "🧹 Zeiten ohne Buchung freigegeben", "🧹 Huecos sin reserva liberados", "🧹 Créneaux sans réservation libérés"),
  E("Клієнт зайняв {n} слот(и) і не створив запис — їх знову відкрито.", "A client took {n} slot(s) without creating a booking — they are open again.", "Klient zajął terminy ({n}) i nie utworzył rezerwacji — są znów otwarte.", "Ein Kunde hat {n} Zeit(en) belegt, ohne zu buchen — sie sind wieder frei.", "Un cliente ocupó {n} hueco(s) sin crear una reserva; vuelven a estar abiertos.", "Un client a occupé {n} créneau(x) sans réserver — ils sont de nouveau ouverts."),
  E("Кошти повернено — термін підписки зменшено.", "The payment was refunded — the subscription period has been shortened.", "Środki zwrócono — okres subskrypcji skrócono.", "Der Betrag wurde erstattet — die Abolaufzeit wurde verkürzt.", "Se devolvió el pago; el período de suscripción se ha reducido.", "Le paiement a été remboursé — la durée de l’abonnement a été réduite."),
  E("Кошти повернено — підписку Juno знято.", "The payment was refunded — the Juno subscription has been removed.", "Środki zwrócono — subskrypcję Juno zdjęto.", "Der Betrag wurde erstattet — das Juno-Abonnement wurde aufgehoben.", "Se reembolsó el pago: la suscripción de Juno se ha retirado.", "Le paiement a été remboursé — l'abonnement Juno est supprimé."),
  E("✅ Оплата отримана ({provider})", "✅ Payment received ({provider})", "✅ Płatność otrzymana ({provider})", "✅ Zahlung eingegangen ({provider})", "✅ Pago recibido ({provider})", "✅ Paiement reçu ({provider})"),
  E("Підписку Juno продовжено на {period}.", "Your Juno subscription has been extended by {period}.", "Subskrypcję Juno przedłużono o {period}.", "Ihr Juno-Abonnement wurde um {period} verlängert.", "La suscripción de Juno se ha ampliado {period}.", "Votre abonnement Juno a été prolongé de {period}."),
  E("рік", "a year", "rok", "ein Jahr", "un año", "1 an"),
  E("місяць", "a month", "miesiąc", "einen Monat", "un mes", "1 mois"),
  // ── Шаблони: нові стандартні тексти й звертання «на Ви» ──
  E("👋 Привіт, {ім'я}! Раді бачити тебе в Juno!\nЯ — {майстер}, твій майстер.\nОбирай зручний час і записуйся онлайн — будемо раді тебе бачити! 🙂", "👋 Hi, {ім'я}! Welcome to Juno!\nI'm {майстер}, your specialist.\nPick a time that suits you and book online — we'd love to see you! 🙂", "👋 Cześć, {ім'я}! Witamy w Juno!\nJestem {майстер}, Twój specjalista.\nWybierz dogodny termin i umów się online — chętnie Cię zobaczymy! 🙂", "👋 Hallo, {ім'я}! Willkommen bei Juno!\nIch bin {майстер}, dein Profi.\nWähle eine passende Zeit und buche online — wir freuen uns auf dich! 🙂", "👋 ¡Hola, {ім'я}! ¡Bienvenido/a a Juno!\nSoy {майстер}, tu profesional.\nElige la hora que te venga bien y reserva online: ¡te esperamos! 🙂", "👋 Bonjour {ім'я} ! Bienvenue sur Juno !\nJe suis {майстер}, votre pro.\nChoisissez un horaire qui vous convient et réservez en ligne — à bientôt ! 🙂"),
  E("⏳ {ім'я}, з'явився вільний час {дата} о {час}! Щоб записатись — відкрий додаток.", "⏳ {ім'я}, a time has opened up: {дата} at {час}! Open the app to book it.", "⏳ {ім'я}, zwolnił się termin {дата} o {час}! Otwórz aplikację, aby się zapisać.", "⏳ {ім'я}, ein Termin ist frei: {дата} um {час}! Öffne die App, um ihn zu buchen.", "⏳ {ім'я}, ¡hay un hueco libre el {дата} a las {час}! Abre la app para reservarlo.", "⏳ {ім'я}, un créneau s'est libéré le {дата} à {час} ! Ouvrez l'application pour réserver."),
  E("🔄 {ім'я}, твій запис перенесено на {дата} о {час} (було {стара дата} о {старий час}). До зустрічі!", "🔄 {ім'я}, your appointment has been moved to {дата} at {час} (was {стара дата} at {старий час}). See you!", "🔄 {ім'я}, Twoja wizyta została przeniesiona na {дата} o {час} (było {стара дата} o {старий час}). Do zobaczenia!", "🔄 {ім'я}, dein Termin wurde auf {дата} um {час} verschoben (vorher {стара дата} um {старий час}). Bis bald!", "🔄 {ім'я}, tu cita se ha cambiado al {дата} a las {час} (antes {стара дата} a las {старий час}). ¡Hasta pronto!", "🔄 {ім'я}, votre rendez-vous a été déplacé au {дата} à {час} (avant : {стара дата} à {старий час}). À bientôt !"),
  E("💛 {ім'я}, дякуємо, що завітав! Сподіваємось, усе сподобалось. Будемо раді бачити тебе знову — записатись можна в додатку.", "💛 {ім'я}, thanks for coming! We hope you enjoyed it. We'd love to see you again — you can book in the app.", "💛 {ім'я}, dziękujemy za wizytę! Mamy nadzieję, że wszystko się podobało. Zapraszamy ponownie — zapisy w aplikacji.", "💛 {ім'я}, danke für deinen Besuch! Wir hoffen, es hat dir gefallen. Wir freuen uns auf ein Wiedersehen — buchen kannst du in der App.", "💛 {ім'я}, ¡gracias por venir! Esperamos que te haya gustado. Nos encantará verte de nuevo: puedes reservar en la app.", "💛 {ім'я}, merci de votre visite ! Nous espérons que tout vous a plu. Au plaisir de vous revoir — réservation dans l'application."),
  E("👋 {ім'я}, давно не бачились! Сумуємо 🙂 Обирай зручний час — записатись можна в додатку.", "👋 {ім'я}, it's been a while! We miss you 🙂 Pick a time that suits you — you can book in the app.", "👋 {ім'я}, dawno się nie widzieliśmy! Tęsknimy 🙂 Wybierz dogodny termin — zapisy w aplikacji.", "👋 {ім'я}, lange nicht gesehen! Wir vermissen dich 🙂 Wähle eine passende Zeit — buchen kannst du in der App.", "👋 {ім'я}, ¡cuánto tiempo! Te echamos de menos 🙂 Elige una hora: puedes reservar en la app.", "👋 {ім'я}, cela fait longtemps ! Vous nous manquez 🙂 Choisissez un horaire — réservation dans l'application."),
  E("🎉 {ім'я}, з днем народження! Бажаємо радості й гарного настрою. Чекаємо на тебе!", "🎉 Happy birthday, {ім'я}! Wishing you joy and a great mood. We look forward to seeing you!", "🎉 {ім'я}, wszystkiego najlepszego z okazji urodzin! Dużo radości i dobrego humoru. Czekamy na Ciebie!", "🎉 Alles Gute zum Geburtstag, {ім'я}! Viel Freude und gute Laune. Wir freuen uns auf dich!", "🎉 ¡Feliz cumpleaños, {ім'я}! Te deseamos alegría y buen humor. ¡Te esperamos!", "🎉 Joyeux anniversaire, {ім'я} ! Plein de joie et de bonne humeur. Au plaisir de vous voir !"),
  E("Добрий день, {ім'я}! 🔔 Нагадуємо про запис завтра {дата} о {час}. Чекаємо на Вас! Якщо потрібно перенести — напишіть нам.", "Hello, {ім'я}! 🔔 A reminder of your appointment tomorrow, {дата} at {час}. We look forward to seeing you! If you need to reschedule, please message us.", "Dzień dobry, {ім'я}! 🔔 Przypominamy o wizycie jutro, {дата} o {час}. Czekamy na Panią/Pana! Jeśli trzeba przełożyć — prosimy o wiadomość.", "Guten Tag, {ім'я}! 🔔 Wir erinnern an Ihren Termin morgen, {дата} um {час}. Wir freuen uns auf Sie! Falls Sie verschieben müssen, schreiben Sie uns.", "Buenos días, {ім'я}! 🔔 Le recordamos su cita mañana, {дата} a las {час}. ¡Le esperamos! Si necesita cambiarla, escríbanos.", "Bonjour {ім'я} ! 🔔 Nous vous rappelons votre rendez-vous demain, {дата} à {час}. Nous vous attendons ! Pour le déplacer, écrivez-nous."),
  E("🔔 Нагадуємо: Ваш запис {дата} о {час}. Майстер: {майстер}", "🔔 Reminder: your appointment is on {дата} at {час}. Specialist: {майстер}", "🔔 Przypominamy: wizyta {дата} o {час}. Specjalista: {майстер}", "🔔 Erinnerung: Ihr Termin ist am {дата} um {час}. Profi: {майстер}", "🔔 Recordatorio: su cita es el {дата} a las {час}. Profesional: {майстер}", "🔔 Rappel : votre rendez-vous est le {дата} à {час}. Pro : {майстер}"),
  E("🔔 Нагадуємо: Ваш запис сьогодні о {час}. Майстер: {майстер}", "🔔 Reminder: your appointment is today at {час}. Specialist: {майстер}", "🔔 Przypominamy: wizyta dziś o {час}. Specjalista: {майстер}", "🔔 Erinnerung: Ihr Termin ist heute um {час}. Profi: {майстер}", "🔔 Recordatorio: su cita es hoy a las {час}. Profesional: {майстер}", "🔔 Rappel : votre rendez-vous est aujourd'hui à {час}. Pro : {майстер}"),
  E("✅ {ім'я}, Ваш запис підтверджено!\n📅 {дата} о {час}\n💼 {послуга} — {ціна} ₴\nЧекаємо на Вас!", "✅ {ім'я}, your appointment is confirmed!\n📅 {дата} at {час}\n💼 {послуга} — {ціна} ₴\nWe look forward to seeing you!", "✅ {ім'я}, wizyta potwierdzona!\n📅 {дата} o {час}\n💼 {послуга} — {ціна} ₴\nCzekamy na Panią/Pana!", "✅ {ім'я}, Ihr Termin ist bestätigt!\n📅 {дата} um {час}\n💼 {послуга} — {ціна} ₴\nWir freuen uns auf Sie!", "✅ {ім'я}, ¡su cita está confirmada!\n📅 {дата} a las {час}\n💼 {послуга} — {ціна} ₴\n¡Le esperamos!", "✅ {ім'я}, votre rendez-vous est confirmé !\n📅 {дата} à {час}\n💼 {послуга} — {ціна} ₴\nNous vous attendons !"),
  E("❌ {ім'я}, на жаль, запис {дата} о {час} скасовано. Якщо бажаєте записатись на інший час — напишіть нам або відкрийте додаток.", "❌ {ім'я}, unfortunately your appointment on {дата} at {час} has been cancelled. To book another time, message us or open the app.", "❌ {ім'я}, niestety wizyta {дата} o {час} została odwołana. Aby umówić inny termin, prosimy o wiadomość lub skorzystanie z aplikacji.", "❌ {ім'я}, leider wurde Ihr Termin am {дата} um {час} abgesagt. Für einen anderen Termin schreiben Sie uns oder öffnen Sie die App.", "❌ {ім'я}, lamentablemente su cita del {дата} a las {час} ha sido cancelada. Para reservar otra hora, escríbanos o abra la app.", "❌ {ім'я}, votre rendez-vous du {дата} à {час} a malheureusement été annulé. Pour en réserver un autre, écrivez-nous ou ouvrez l'application."),
  E("👋 Вітаємо, {ім'я}! Раді бачити Вас у Juno!\nЯ — {майстер}, Ваш майстер.\nОбирайте зручний час і записуйтесь онлайн — будемо раді Вас бачити! 🙂", "👋 Hello, {ім'я}! Welcome to Juno!\nI'm {майстер}, your specialist.\nChoose a time that suits you and book online — we look forward to seeing you! 🙂", "👋 Dzień dobry, {ім'я}! Witamy w Juno!\nJestem {майстер}, Pani/Pana specjalista.\nProszę wybrać dogodny termin i umówić się online — zapraszamy! 🙂", "👋 Guten Tag, {ім'я}! Willkommen bei Juno!\nIch bin {майстер}, Ihr Profi.\nWählen Sie eine passende Zeit und buchen Sie online — wir freuen uns auf Sie! 🙂", "👋 ¡Buenos días, {ім'я}! ¡Bienvenido/a a Juno!\nSoy {майстер}, su profesional.\nElija la hora que le convenga y reserve online: ¡le esperamos! 🙂", "👋 Bonjour {ім'я} ! Bienvenue sur Juno !\nJe suis {майстер}, votre pro.\nChoisissez un horaire qui vous convient et réservez en ligne — à bientôt ! 🙂"),
  E("⏳ {ім'я}, з'явився вільний час {дата} о {час}! Щоб записатись — відкрийте додаток.", "⏳ {ім'я}, a time has opened up: {дата} at {час}! Please open the app to book it.", "⏳ {ім'я}, zwolnił się termin {дата} o {час}! Aby się zapisać, prosimy otworzyć aplikację.", "⏳ {ім'я}, ein Termin ist frei: {дата} um {час}! Öffnen Sie die App, um ihn zu buchen.", "⏳ {ім'я}, ¡hay un hueco libre el {дата} a las {час}! Abra la app para reservarlo.", "⏳ {ім'я}, un créneau s'est libéré le {дата} à {час} ! Ouvrez l'application pour réserver."),
  E("Добрий день, {ім'я}! Як пройшов Ваш запис {дата}? Будемо вдячні за відгук 🙏", "Hello, {ім'я}! How was your appointment on {дата}? We'd be grateful for your feedback 🙏", "Dzień dobry, {ім'я}! Jak minęła wizyta {дата}? Będziemy wdzięczni za opinię 🙏", "Guten Tag, {ім'я}! Wie war Ihr Termin am {дата}? Wir freuen uns über Ihre Bewertung 🙏", "Buenos días, {ім'я}! ¿Qué tal fue su cita del {дата}? Le agradeceremos su opinión 🙏", "Bonjour {ім'я} ! Comment s'est passé votre rendez-vous du {дата} ? Votre avis nous serait précieux 🙏"),
  E("🔄 {ім'я}, Ваш запис перенесено на {дата} о {час} (було {стара дата} о {старий час}). До зустрічі!", "🔄 {ім'я}, your appointment has been moved to {дата} at {час} (was {стара дата} at {старий час}). See you soon!", "🔄 {ім'я}, wizyta została przeniesiona na {дата} o {час} (było {стара дата} o {старий час}). Do zobaczenia!", "🔄 {ім'я}, Ihr Termin wurde auf {дата} um {час} verschoben (vorher {стара дата} um {старий час}). Bis bald!", "🔄 {ім'я}, su cita se ha cambiado al {дата} a las {час} (antes {стара дата} a las {старий час}). ¡Hasta pronto!", "🔄 {ім'я}, votre rendez-vous a été déplacé au {дата} à {час} (avant : {стара дата} à {старий час}). À bientôt !"),
  E("💛 {ім'я}, дякуємо, що завітали! Сподіваємось, усе сподобалось. Будемо раді бачити Вас знову — записатись можна в додатку.", "💛 {ім'я}, thank you for visiting! We hope you enjoyed it. We'd be glad to see you again — you can book in the app.", "💛 {ім'я}, dziękujemy za wizytę! Mamy nadzieję, że wszystko się podobało. Zapraszamy ponownie — zapisy w aplikacji.", "💛 {ім'я}, vielen Dank für Ihren Besuch! Wir hoffen, es hat Ihnen gefallen. Wir freuen uns auf ein Wiedersehen — buchen können Sie in der App.", "💛 {ім'я}, ¡gracias por su visita! Esperamos que le haya gustado. Nos alegrará verle de nuevo: puede reservar en la app.", "💛 {ім'я}, merci de votre visite ! Nous espérons que tout vous a plu. Au plaisir de vous revoir — réservation dans l'application."),
  E("👋 {ім'я}, давно не бачились! Будемо раді Вас бачити — оберіть зручний час у додатку.", "👋 {ім'я}, it's been a while! We'd be glad to see you — choose a convenient time in the app.", "👋 {ім'я}, dawno się nie widzieliśmy! Zapraszamy — prosimy wybrać dogodny termin w aplikacji.", "👋 {ім'я}, lange nicht gesehen! Wir freuen uns auf Sie — wählen Sie eine passende Zeit in der App.", "👋 {ім'я}, ¡cuánto tiempo! Nos alegrará verle: elija una hora en la app.", "👋 {ім'я}, cela fait longtemps ! Au plaisir de vous voir — choisissez un horaire dans l'application."),
  E("🎉 {ім'я}, вітаємо з днем народження! Бажаємо радості й гарного настрою. Чекаємо на Вас!", "🎉 {ім'я}, happy birthday! Wishing you joy and a great mood. We look forward to seeing you!", "🎉 {ім'я}, wszystkiego najlepszego z okazji urodzin! Dużo radości i dobrego humoru. Zapraszamy!", "🎉 {ім'я}, herzlichen Glückwunsch zum Geburtstag! Viel Freude und gute Laune. Wir freuen uns auf Sie!", "🎉 {ім'я}, ¡feliz cumpleaños! Le deseamos alegría y buen humor. ¡Le esperamos!", "🎉 {ім'я}, joyeux anniversaire ! Plein de joie et de bonne humeur. Au plaisir de vous voir !"),
  E("Запис перенесено", "Appointment rescheduled", "Wizyta przeniesiona", "Termin verschoben", "Cita reprogramada", "Rendez-vous déplacé"),
  E("Дякуємо за перший візит", "Thanks for your first visit", "Dziękujemy za pierwszą wizytę", "Danke für den ersten Besuch", "Gracias por tu primera visita", "Merci pour votre première visite"),
  E("Давно не були", "We miss you", "Dawno nas nie było", "Lange nicht gesehen", "Te echamos de menos", "Vous nous manquez"),
  E("З днем народження", "Happy birthday", "Wszystkiego najlepszego", "Alles Gute zum Geburtstag", "Feliz cumpleaños", "Joyeux anniversaire"),
  E("Нагадування", "Reminder", "Przypomnienie", "Erinnerung", "Recordatorio", "Rappel"),
  // Telegram-бот
  E("✅ Telegram підключено. Сюди надходитимуть нагадування про записи. Відключити — командою /stop або в кабінеті.", "✅ Telegram connected. Appointment reminders will arrive here. To disconnect, send /stop or use your account.", "✅ Telegram połączony. Tutaj będą przychodzić przypomnienia o wizytach. Aby odłączyć — /stop lub w koncie.", "✅ Telegram verbunden. Terminerinnerungen kommen hierher. Trennen mit /stop oder im Konto.", "✅ Telegram conectado. Aquí recibirás los recordatorios de citas. Para desconectar: /stop o desde tu cuenta.", "✅ Telegram connecté. Les rappels de rendez-vous arriveront ici. Pour déconnecter : /stop ou depuis votre compte."),
  E("Посилання застаріло. Відкрийте кабінет і натисніть «Підключити Telegram» ще раз.", "The link has expired. Open your account and tap “Connect Telegram” again.", "Link wygasł. Otwórz konto i naciśnij „Połącz Telegram” ponownie.", "Der Link ist abgelaufen. Öffnen Sie Ihr Konto und tippen Sie erneut auf „Telegram verbinden“.", "El enlace ha caducado. Abre tu cuenta y pulsa «Conectar Telegram» de nuevo.", "Le lien a expiré. Ouvrez votre compte et appuyez à nouveau sur « Connecter Telegram »."),
  E("Telegram відключено. Нагадування сюди більше не надходитимуть.", "Telegram disconnected. Reminders will no longer arrive here.", "Telegram odłączony. Przypomnienia nie będą już tu przychodzić.", "Telegram getrennt. Erinnerungen kommen nicht mehr hierher.", "Telegram desconectado. Ya no recibirá recordatorios aquí.", "Telegram déconnecté. Les rappels n'arriveront plus ici."),
  E("Щоб отримувати нагадування, відкрийте кабінет клієнта і натисніть «Підключити Telegram».", "To get reminders, open your client account and tap “Connect Telegram”.", "Aby otrzymywać przypomnienia, otwórz konto klienta i naciśnij „Połącz Telegram”.", "Um Erinnerungen zu erhalten, öffnen Sie Ihr Kundenkonto und tippen Sie auf „Telegram verbinden“.", "Para recibir recordatorios, abre tu cuenta de cliente y pulsa «Conectar Telegram».", "Pour recevoir les rappels, ouvrez votre compte client et appuyez sur « Connecter Telegram »."),
  E("Відкрити", "Open", "Otwórz", "Öffnen", "Abrir", "Ouvrir"),
  // ── Тарифи й вхід через Telegram ──
  E("Оберіть число, яке ви бачите на екрані входу в Juno. Якщо ви зараз самі не входите в Juno — нічого не натискайте.", "Choose the number you see on the Juno sign-in screen. If you are not signing in to Juno yourself right now, don't tap anything.", "Wybierz liczbę widoczną na ekranie logowania Juno. Jeśli teraz sam nie logujesz się do Juno, niczego nie naciskaj.", "Wählen Sie die Zahl, die Sie auf dem Juno-Anmeldebildschirm sehen. Wenn Sie sich gerade nicht selbst bei Juno anmelden, tippen Sie nichts an.", "Elige el número que ves en la pantalla de acceso de Juno. Si ahora no estás entrando tú en Juno, no pulses nada.", "Choisissez le nombre affiché sur l'écran de connexion Juno. Si vous ne vous connectez pas vous-même à Juno maintenant, n'appuyez sur rien."),
  E("Число не збігається, вхід скасовано. Якщо ви входили самі — почніть вхід у застосунку ще раз.", "The number doesn't match, sign-in cancelled. If it was you, start signing in in the app again.", "Liczba się nie zgadza, logowanie anulowane. Jeśli to Ty, zacznij logowanie w aplikacji jeszcze raz.", "Die Zahl stimmt nicht, Anmeldung abgebrochen. Wenn Sie es waren, starten Sie die Anmeldung in der App erneut.", "El número no coincide, acceso cancelado. Si eras tú, vuelve a iniciar el acceso en la app.", "Le nombre ne correspond pas, connexion annulée. Si c'était vous, recommencez la connexion dans l'application."),
  E("✅ Увійти в Juno", "✅ Sign in to Juno", "✅ Zaloguj się do Juno", "✅ Bei Juno anmelden", "✅ Entrar en Juno", "✅ Se connecter à Juno"),
  E("Посилання для входу застаріло. Поверніться в застосунок і натисніть «Увійти через Telegram» ще раз.", "This sign-in link has expired. Go back to the app and tap “Sign in with Telegram” again.", "Link do logowania wygasł. Wróć do aplikacji i ponownie stuknij „Zaloguj przez Telegram”.", "Dieser Anmeldelink ist abgelaufen. Kehren Sie zur App zurück und tippen Sie erneut auf „Mit Telegram anmelden“.", "Este enlace de acceso ha caducado. Vuelve a la aplicación y pulsa de nuevo «Entrar con Telegram».", "Ce lien de connexion a expiré. Revenez dans l'application et appuyez de nouveau sur « Se connecter avec Telegram »."),
  E("Підтвердіть вхід у Juno кнопкою нижче. Якщо ви зараз не входите в Juno — нічого не натискайте.", "Confirm signing in to Juno with the button below. If you are not signing in to Juno right now, don't tap anything.", "Potwierdź logowanie do Juno przyciskiem poniżej. Jeśli teraz nie logujesz się do Juno, niczego nie naciskaj.", "Bestätigen Sie die Anmeldung bei Juno mit der Schaltfläche unten. Wenn Sie sich gerade nicht bei Juno anmelden, tippen Sie nichts an.", "Confirma el acceso a Juno con el botón de abajo. Si ahora no estás entrando en Juno, no pulses nada.", "Confirmez la connexion à Juno avec le bouton ci-dessous. Si vous ne vous connectez pas à Juno maintenant, n'appuyez sur rien."),
  E("✅ Вхід підтверджено. Поверніться в застосунок Juno.", "✅ Sign-in confirmed. Go back to the Juno app.", "✅ Logowanie potwierdzone. Wróć do aplikacji Juno.", "✅ Anmeldung bestätigt. Kehren Sie zur Juno-App zurück.", "✅ Acceso confirmado. Vuelve a la aplicación Juno.", "✅ Connexion confirmée. Revenez dans l'application Juno."),
  E("Ліміт майстрів", "Specialist limit", "Limit specjalistów", "Limit an Fachkräften", "Límite de profesionales", "Limite de pros"),
  E("Тариф {name} дозволяє до {limit} майстрів. Новий майстер не доданий — змініть тариф у Налаштуваннях.", "The {name} plan allows up to {limit} specialists. The new specialist was not added — change your plan in Settings.", "Taryfa {name} pozwala na maksymalnie {limit} specjalistów. Nowy specjalista nie został dodany — zmień taryfę w Ustawieniach.", "Der Tarif {name} erlaubt bis zu {limit} Profis. Der neue Profi wurde nicht hinzugefügt — ändern Sie den Tarif in den Einstellungen.", "El plan {name} permite hasta {limit} profesionales. El nuevo profesional no se ha añadido: cambia de plan en Ajustes.", "L'offre {name} permet jusqu'à {limit} pros. Le nouveau pro n'a pas été ajouté — changez d'offre dans les Paramètres."),
]);

// Підстановка {змінних}: невідомі змінні (наприклад {ім'я} типового шаблону, що рендериться пізніше) лишаються як є
function fill(s, vars) {
  if (!vars) return s;
  return s.replace(/\{([^{}]+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : m));
}

// t(lang, ukText, vars) — текст мовою отримувача. uk / невідомий рядок → український текст (з підстановкою змінних)
function t(lang, ukText, vars) {
  if (typeof ukText !== "string") return ukText;
  const l = normLang(lang);
  const row = l === "uk" ? null : DICT[ukText];
  return fill((row && row[l]) || ukText, vars);
}

// Є вбудований переклад для цього тексту? (щоб відрізнити типовий шаблон від зміненого майстром)
const hasBuiltin = (ukText) => typeof ukText === "string" && Object.prototype.hasOwnProperty.call(DICT, ukText);

// "YYYY-MM-DD" → коротка дата мовою отримувача. uk — без змін (ISO, як і раніше); не-дата ("—") — як є
function fmtDate(lang, iso) {
  const l = normLang(lang);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (l === "uk" || !m) return iso;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
    .toLocaleDateString(LOCALE[l], { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
}

// "YYYY-MM-DD" → «ср, 10 червня» мовою отримувача (для uk — як раніше: toLocaleDateString("uk", …))
function fmtDateLong(lang, iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return iso; // не-дата («—», undefined) — як є
  return new Date(iso + "T00:00:00").toLocaleDateString(LOCALE[normLang(lang)], { day: "numeric", month: "long", weekday: "long" });
}

// Timestamp → дата dd.mm.yyyy за Києвом мовою отримувача
function fmtTsDate(lang, ts) {
  return new Date(ts).toLocaleDateString(LOCALE[normLang(lang)], { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric" });
}

module.exports = { LANGS, LOCALE, normLang, t, hasBuiltin, fmtDate, fmtDateLong, fmtTsDate, DICT };
