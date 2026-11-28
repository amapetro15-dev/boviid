// Один файл настроек: пороги советов системы и подписи.
// Пороги уходят в базу (функция herd.tips) — менять только здесь.

export const TIP_THRESHOLDS = {
  milk_drop_pct: 20,          // ветврачу: удой упал на столько % к среднему…
  milk_avg_months: 3,         // …за столько месяцев
  milk_recent_days: 60,       // учитывать контроль не старше, дн.
  vwp_days: 50,               // осеменять после отёла через, дн.
  heifer_breeding_months: 15, // тёлок осеменять с возраста, мес.
  repeat_heat_days: 21,       // после «яловая» повторить через, дн.
  preg_check_from: 30,        // УЗИ после осеменения с, дн.
  preg_check_late: 60,        // позже — «результата УЗИ нет»
  gestation_days: 280,        // стельность, дн.
  calving_soon_days: 14,      // «скоро отёл» за, дн.
  calving_overdue_days: 7,    // «отёл просрочен» через, дн.
  calving_overdue_max: 90,    // дольше не показывать (скорее пропущена запись)
  dry_off_days: 60,           // бригадиру: в сухостой за, дн. до отёла
  high_group_low_kg: 25,      // бригадиру: низкий удой в «Раздое», кг
  repeat_disease_count: 3,    // одна болезнь столько раз…
  repeat_disease_days: 365,   // …за столько дней
  cull_failed_ins: 4,         // осеменений без стельности — кандидат на выбраковку
  withdrawal_soon_days: 2,    // срок ожидания кончается в ближайшие, дн.
  revaccination_soon_days: 14,// ревакцинация в ближайшие, дн.
  adult_months: 26,           // в этом возрасте уже должен быть отёл, мес.
};

export const UNDO_SECONDS = 10;     // сколько секунд можно отменить запись
export const LOGIN_MAX_TRIES = 5;   // после стольких ошибок вход блокируется
export const LOGIN_LOCK_SECONDS = 60;
export const LOGIN_DOMAIN = 'boviid.local';  // логин vet.saparova → vet.saparova@boviid.local

export const ROLE_NAMES = {
  ruk: 'Руководитель', vet: 'Ветврач', zoo: 'Зоотехник', ins: 'Осеменатор',
  opr: 'Оператор родилки', brg: 'Бригадир', buh: 'Бухгалтерия',
};

// Виды событий: подпись, иконка, раздел ленты. Кто вносит и кто видит — так же, как в базе (01_schema.sql).
export const EVENT_TYPES = {
  treatment:       { name: 'Лечение',       icon: 'treatment',    section: 'health', write: ['vet'],        see: ['vet', 'buh', 'zoo'] },
  disease:         { name: 'Болезнь',       icon: 'disease',      section: 'health', write: ['vet'],        see: ['vet', 'buh', 'zoo'] },
  vaccination:     { name: 'Прививка',      icon: 'vaccination',  section: 'health', write: ['vet'],        see: ['vet', 'buh', 'zoo'] },
  vet_test:        { name: 'Исследование',  icon: 'vet_test',     section: 'health', write: ['vet'],        see: ['vet', 'buh', 'zoo'] },
  insemination:    { name: 'Осеменение',    icon: 'insemination', section: 'repro',  write: ['ins', 'zoo'], see: ['ins', 'opr', 'zoo'] },
  pregnancy_check: { name: 'УЗИ',           icon: 'pregnancy',    section: 'repro',  write: ['ins', 'zoo'], see: ['ins', 'opr', 'zoo'] },
  calving:         { name: 'Отёл',          icon: 'calving',      section: 'repro',  write: ['opr', 'zoo'], see: ['ins', 'opr', 'zoo'] },
  movement:        { name: 'Перевод',       icon: 'movement',     section: 'move',   write: ['brg', 'zoo'], see: ['brg', 'zoo'] },
  disposal:        { name: 'Выбытие',       icon: 'disposal',     section: 'out',    write: ['buh'],        see: ['buh', 'zoo'] },
  note:            { name: 'Заметка',       icon: 'note',         section: 'note',   write: ['*'],          see: ['*'] },
};
export const SECTIONS = { health: 'Здоровье', repro: 'Воспроизводство', move: 'Перемещения', out: 'Выбытие', note: 'Заметки' };

export const STATUS_NAMES = { active: 'В стаде', sold: 'Продана', culled: 'Выбракована', dead: 'Пала' };
export const DISPOSAL_KINDS = [
  { kind: 'продажа', reason: 'sold', name: 'Продажа' },
  { kind: 'продажа на племя', reason: 'sold', name: 'На племя' },
  { kind: 'выбраковка (продажа)', reason: 'culled', name: 'Выбраковка' },
  { kind: 'вынужденная выбраковка', reason: 'culled', name: 'Вынужденная выбраковка' },
  { kind: 'гибель', reason: 'dead', name: 'Гибель' },
];
