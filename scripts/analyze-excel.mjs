// Разбор Excel заказчика: форматы, дубли, пропуски, нестыковки между листами.
// Запуск:  npm run analyze
// Результат: цифры в консоли и файл docs/data-stats.json (по ним написан docs/data-report.md).
// Excel не меняется.

import { writeFileSync, mkdirSync } from 'node:fs';
import { readWorkbook } from './lib/read-excel.mjs';
import * as C from './lib/clean.mjs';

const FILE = process.argv[2] || 'data/Кейс 1. Набор данных (2).xlsx';
const PERIOD = { from: '2022-03-01', to: '2026-10-31' }; // период данных по описанию заказчика
const S = await readWorkbook(FILE);

// ---------- учёт проблем ----------
const stats = {};                 // цифры по листам
const examples = {};              // до 5 примеров (номер строки Excel) на каждую проблему
const problemAnimals = new Map(); // животное → какие нестыковки у него нашлись
const add = (obj, key, n = 1) => { obj[key] = (obj[key] || 0) + n; };
function flag(sheet, problem, row, detail, animal) {
  stats[sheet] ??= {}; add(stats[sheet], problem);
  examples[sheet] ??= {}; examples[sheet][problem] ??= [];
  if (examples[sheet][problem].length < 5) examples[sheet][problem].push(detail ? `стр. ${row}: ${detail}` : `стр. ${row}`);
  if (animal) (problemAnimals.get(animal) ?? problemAnimals.set(animal, new Set()).get(animal)).add(`${sheet}: ${problem}`);
}
const note = (sheet, key, value) => { stats[sheet] ??= {}; stats[sheet][key] = value; };
const tally = (rows, fn) => rows.reduce((o, r) => (add(o, fn(r) ?? 'пусто'), o), {});
const distinct = (rows, col) => new Set(rows.map(r => C.cellText(r[col])).filter(Boolean)).size;
const groupBy = (rows, fn) => { const m = new Map(); for (const r of rows) { const k = fn(r); if (k) (m.get(k) ?? m.set(k, []).get(k)).push(r); } return m; };

// Даты листа: какие форматы, есть ли нераспознанные и вне периода
function checkDates(sheet, rows, col) {
  note(sheet, `форматы даты «${col}»`, tally(rows, r => C.parseDate(r[col]).format));
  for (const r of rows) {
    const d = C.parseDate(r[col]);
    if (d.format === 'ошибка') flag(sheet, `${col}: дата не распознана`, r._row, C.cellText(r[col]));
    if (d.iso && col !== 'Дата рождения' && (d.iso < PERIOD.from || d.iso > PERIOD.to)) flag(sheet, `${col}: вне периода 03.2022–10.2026`, r._row, d.iso);
  }
}

// ===================== 1. Быки =====================
const bulls = S['Быки'].map(r => ({ code: C.cellText(r['Код']), name: C.cellText(r['Кличка']) }));
const bullOf = C.makeBullMatcher(bulls);
note('Быки', 'строк', bulls.length);

// ===================== 2. Реестр =====================
const regRows = S['Реестр'];
checkDates('Реестр', regRows, 'Дата рождения');
checkDates('Реестр', regRows, 'Дата поступления');
const reg = regRows.map(r => {
  const z = C.normInzh(r['ИНЖ']);
  const a = {
    row: r._row, inv: C.normInv(r['Инв. №']), inzh: z.value, name: C.cellText(r['Кличка']), sex: C.normSex(r['Пол']),
    breed: C.normBreed(r['Порода']), born: C.parseDate(r['Дата рождения']).iso, motherRaw: C.cellText(r['Мать']),
    fatherRaw: C.cellText(r['Отец']), father: bullOf(r['Отец']), origin: C.cellText(r['Происхождение']),
    originNo: C.cellText(r['Номер страны происхождения']), arrived: C.parseDate(r['Дата поступления']).iso,
    group: C.normGroup(r['Группа']), groupRaw: C.cellText(r['Группа']), status: C.normStatus(r['Статус']), note: C.cellText(r['Примечание']),
  };
  if (z.kind !== 'правильный') flag('Реестр', `ИНЖ: ${z.kind}`, a.row, C.cellText(r['ИНЖ']) ?? `инв. ${a.inv}`, z.kind === 'пусто' ? a : null);
  if (!a.breed) flag('Реестр', 'порода не распознана', a.row, C.cellText(r['Порода']));
  if (a.groupRaw && !a.group) flag('Реестр', 'группа не распознана', a.row, a.groupRaw);
  if (!a.status) flag('Реестр', 'статус не распознан', a.row, C.cellText(r['Статус']));
  if (a.fatherRaw && !a.father) flag('Реестр', 'отец не найден в справочнике быков', a.row, a.fatherRaw);
  return a;
});
const regByInzh = groupBy(reg, a => a.inzh);
const regByInv = groupBy(reg, a => a.inv);

// Одна корова — две строки (тот же ИНЖ)
for (const [z, list] of regByInzh) if (list.length > 1) {
  const why = list.some(a => a.note === 'перебиркована') ? 'перебиркована: новый номер, та же корова' : 'одна корова записана дважды';
  flag('Реестр', `дубль ИНЖ (${why})`, list[1].row, `${z}: инв. ${list.map(a => a.inv).join(' и ')}`, list[0]);
}
// Один инв. номер у разных животных: ошейник передали новому животному после выбытия старого
for (const [inv, list] of regByInv) if (new Set(list.map(a => a.inzh)).size > 1)
  flag('Реестр', 'инв. номер носили два разных животных', list[1].row, `№ ${inv}`);

Object.assign(stats['Реестр'], {
  'строк': reg.length, 'без клички': reg.filter(a => !a.name).length,
  'порода: написаний / на самом деле': `${distinct(regRows, 'Порода')} / ${new Set(reg.map(a => a.breed).filter(Boolean)).size}`,
  'группа: написаний / на самом деле': `${distinct(regRows, 'Группа')} / ${new Set(reg.map(a => a.group).filter(Boolean)).size}`,
  'статус: написаний / на самом деле': `${distinct(regRows, 'Статус')} / ${new Set(reg.map(a => a.status).filter(Boolean)).size}`,
  'отец: написаний / быков': `${distinct(regRows, 'Отец')} / ${new Set(reg.map(a => a.father).filter(Boolean)).size}`,
  'статусы': tally(reg, a => a.status), 'происхождение': tally(reg, a => a.origin),
  'мать записана': tally(reg, a => !a.motherRaw ? 'не указана (покупные)' : /^\d+$/.test(a.motherRaw) ? 'инв. номером' : 'ИНЖ'),
  'покупные без номера страны происхождения': reg.filter(a => !a.motherRaw && !a.originNo).length,
});

// ===================== 3. Выбытие =====================
checkDates('Выбытие', S['Выбытие'], 'Дата');
const disp = S['Выбытие'].map(r => {
  const z = C.normInzh(r['ИНЖ']);
  if (z.kind !== 'правильный') flag('Выбытие', `ИНЖ: ${z.kind}`, r._row, C.cellText(r['ИНЖ']) ?? `инв. ${C.cellText(r['Инв. №'])}`);
  return { row: r._row, date: C.parseDate(r['Дата']).iso, inzh: z.value, inv: C.normInv(r['Инв. №']),
    kind: C.cellText(r['Вид выбытия']), reason: C.cellText(r['Причина']), weight: C.normNumber(r['Живой вес, кг']).value };
});
// Акт выбытия ↔ животное: по ИНЖ, а если ИНЖ не записан — по номеру среди выбывших
for (const d of disp) {
  d.animal = d.inzh ? regByInzh.get(d.inzh)?.[0]
    : (regByInv.get(d.inv) ?? []).find(a => !a.inzh && a.status !== 'в стаде');
  if (d.animal) d.animal.disposal = d;
  if (!d.animal) flag('Выбытие', 'животного нет в реестре', d.row, `${d.inzh ?? 'без ИНЖ'}, инв. ${d.inv}, ${d.kind}`);
  else if (d.animal.status === 'в стаде') flag('Выбытие', 'в реестре всё ещё «в стаде»', d.row, `инв. ${d.inv}`, d.animal);
  if (d.weight === null && d.kind !== 'гибель') flag('Выбытие', 'не указан живой вес', d.row);
}
for (const a of reg) if (a.status && a.status !== 'в стаде' && !a.disposal && !regByInzh.get(a.inzh)?.some(x => x.disposal))
  flag('Реестр', 'выбыла по реестру, но акта выбытия нет', a.row, `инв. ${a.inv}, ${a.status}`, a);
Object.assign(stats['Выбытие'], {
  'строк': disp.length, 'вид выбытия': tally(disp, d => d.kind),
  'из них бычки на откорм, которых нет в реестре': disp.filter(d => !d.animal && d.reason === 'реализация бычков на откорм').length,
});
note('Реестр', 'статус «выбыла» без причины (причина только в акте)', reg.filter(a => a.status?.startsWith('выбыла')).length);

// ===================== 4. Номер + дата → животное =====================
// Номер ошейника переходит к новому животному, поэтому ищем по номеру И дате:
// номер «принадлежит» животному с даты рождения/поступления до даты выбытия.
for (const a of reg) {
  const twin = regByInzh.get(a.inzh) ?? [a];
  a.start = a.arrived ?? a.born;
  a.end = twin.map(x => x.disposal?.date).find(Boolean) ?? null;
}
function findByInv(inv, date) {
  const list = regByInv.get(inv) ?? [];
  if (!list.length) return { animal: null, why: 'номера нет в реестре' };
  const alive = list.filter(a => (!a.start || a.start <= date) && (!a.end || date <= a.end));
  if (alive.length) return { animal: alive[0], why: null };
  const after = list.find(a => a.end && date > a.end);
  return { animal: after ?? list[0], why: after ? 'запись после выбытия животного' : 'запись раньше рождения/поступления' };
}
const ageMonths = (a, date) => a?.born && date ? C.daysBetween(a.born, date) / 30.44 : null;

// Мать в реестре
for (const a of reg) {
  if (!a.motherRaw) continue;
  a.mother = /^\d+$/.test(a.motherRaw) ? findByInv(Number(a.motherRaw), a.born).animal : regByInzh.get(C.normInzh(a.motherRaw).value)?.[0];
  if (!a.mother) { flag('Реестр', 'мать не найдена в реестре', a.row, `мать ${a.motherRaw}`, a); continue; }
  if (a.mother.sex !== 'female') flag('Реестр', 'мать — бычок', a.row, `мать ${a.motherRaw}`, a);
  const age = ageMonths(a.mother, a.born);
  if (age !== null && age < 20) flag('Реестр', 'мать моложе 20 мес. при рождении телёнка', a.row, `мать ${a.motherRaw}: ${age.toFixed(1)} мес.`, a);
}

// ===================== 5. Осеменения =====================
checkDates('Осеменения', S['Осеменения'], 'Дата');
checkDates('Осеменения', S['Осеменения'], 'Дата УЗИ');
const ins = S['Осеменения'].map(r => {
  const x = { row: r._row, date: C.parseDate(r['Дата']).iso, inv: C.normInv(r['Инв. №']), bull: bullOf(r['Бык']),
    bullRaw: C.cellText(r['Бык']), tech: C.cellText(r['Техник']), usgDate: C.parseDate(r['Дата УЗИ']).iso, usg: C.cellText(r['Результат УЗИ']) };
  const f = findByInv(x.inv, x.date); const a = x.animal = f.animal;
  if (f.why) flag('Осеменения', f.why, x.row, `инв. ${x.inv}, ${x.date}`, a);
  if (!x.bull) flag('Осеменения', 'бык не найден в справочнике', x.row, x.bullRaw);
  if (a?.sex === 'male') flag('Осеменения', 'осеменён бычок', x.row, `инв. ${x.inv}`, a);
  const age = ageMonths(a, x.date);
  if (age !== null && age < 12) flag('Осеменения', 'тёлка моложе 12 мес.', x.row, `инв. ${x.inv}: ${age.toFixed(1)} мес.`, a);
  if (!x.usg) flag('Осеменения', 'нет результата УЗИ', x.row, `инв. ${x.inv}, ${x.date}`);
  if (x.usgDate && C.daysBetween(x.date, x.usgDate) < 25) flag('Осеменения', 'УЗИ раньше 25 дней после осеменения', x.row, `${x.date} → ${x.usgDate}`, a);
  // Близкородственное спаривание: бык — отец коровы или отец её матери.
  // Это риск для стада, а не ошибка записи, поэтому в «нестыковки» животного не идёт.
  if (x.bull && a?.father === x.bull) flag('Осеменения', 'бык — отец этой коровы (близкородственное)', x.row, `инв. ${x.inv}, бык ${x.bull}`);
  else if (x.bull && a?.mother?.father === x.bull) flag('Осеменения', 'бык — дед коровы по матери (близкородственное)', x.row, `инв. ${x.inv}, бык ${x.bull}`);
  return x;
});
const insByAnimal = groupBy(ins, x => x.animal);
Object.assign(stats['Осеменения'], {
  'строк': ins.length, 'бык: написаний / быков': `${distinct(S['Осеменения'], 'Бык')} / ${new Set(ins.map(x => x.bull).filter(Boolean)).size}`,
  'результат УЗИ': tally(ins, x => x.usg), 'всего по техникам': tally(ins, x => x.tech),
  'нет результата УЗИ — по техникам': tally(ins.filter(x => !x.usg), x => x.tech),
});

// ===================== 6. Отёлы =====================
checkDates('Отёлы', S['Отёлы'], 'Дата отёла');
const calv = S['Отёлы'].map(r => ({ row: r._row, date: C.parseDate(r['Дата отёла']).iso, inv: C.normInv(r['Инв. № коровы']),
  lact: C.normNumber(r['№ лактации']).value, sex: C.normSex(r['Пол телёнка']), weight: C.normNumber(r['Вес телёнка, кг']).value,
  calf: C.normInv(r['Инв. № телёнка']), course: C.cellText(r['Ход отёла']), note: C.cellText(r['Примечание']) || '' }));
for (const c of calv) {
  const f = findByInv(c.inv, c.date); const a = c.animal = f.animal;
  if (f.why) flag('Отёлы', f.why, c.row, `инв. ${c.inv}, ${c.date}`, a);
  if (a?.sex === 'male') flag('Отёлы', 'отёл у бычка', c.row, `инв. ${c.inv}`, a);
  if (c.lact === 0) flag('Отёлы', '№ лактации = 0', c.row, `инв. ${c.inv}`, a);
  if (c.weight === null) flag('Отёлы', 'не указан вес телёнка', c.row);
  if (!c.calf && !c.note.includes('не выжил')) flag('Отёлы', 'нет номера живого телёнка', c.row, `инв. ${c.inv}`, a);
  // Телёнок в реестре: тот же номер и дата рождения ±3 дня
  if (c.calf && !(regByInv.get(c.calf) ?? []).some(k => k.born && Math.abs(C.daysBetween(k.born, c.date)) <= 3)) {
    flag('Отёлы', 'телёнок не внесён в реестр', c.row, `телёнок ${c.calf} (${c.sex === 'male' ? 'бычок' : 'тёлочка'})`);
    add(stats['Отёлы'], `не внесён в реестр: ${c.sex === 'male' ? 'бычков' : 'тёлочек'}`);
  }
  const age = ageMonths(a, c.date);
  if (age !== null && age < 20) flag('Отёлы', 'отёл в возрасте до 20 мес.', c.row, `инв. ${c.inv}: ${age.toFixed(1)} мес.`, a);
  if (!a) continue;
  // Отёлу должно предшествовать осеменение за 255–300 дней (стельность ~280 дней)
  const window = (insByAnimal.get(a) ?? []).filter(x => { const d = C.daysBetween(x.date, c.date); return d >= 255 && d <= 300; });
  const canCheck = C.daysBetween(PERIOD.from, c.date) > 300 && (!a.arrived || C.daysBetween(a.arrived, c.date) > 300);
  if (!window.length && canCheck) flag('Отёлы', 'отёл без осеменения (нет записи за 255–300 дней)', c.row, `инв. ${c.inv}, ${c.date}`, a);
  if (!window.length && !canCheck) add(stats['Отёлы'], 'отёл без осеменения, но корова пришла стельной или до начала записей (не ошибка)');
  if (window.length && window.every(x => x.usg === 'яловая'))
    flag('Отёлы', 'отёл, хотя УЗИ после осеменения показало «яловая»', c.row, `инв. ${c.inv}, ${c.date}`, a);
}
const calvByAnimal = groupBy(calv, c => c.animal);
for (const [a, list] of calvByAnimal) {
  const byDate = [...new Map(list.filter(c => c.date).map(c => [c.date, c])).values()].sort((p, q) => p.date.localeCompare(q.date));
  for (let i = 1; i < byDate.length; i++) {
    const [p, q] = [byDate[i - 1], byDate[i]];
    if (C.daysBetween(p.date, q.date) < 300) flag('Отёлы', 'между отёлами меньше 300 дней', q.row, `инв. ${q.inv}: ${p.date} и ${q.date}`, a);
    if (q.lact !== p.lact + 1) flag('Отёлы', '№ лактации не по порядку', q.row, `инв. ${q.inv}: ${p.lact} → ${q.lact}`, a);
  }
}
Object.assign(stats['Отёлы'], {
  'строк': calv.length, 'пол телёнка: написаний': distinct(S['Отёлы'], 'Пол телёнка'),
  'ход отёла': tally(calv, c => c.course), 'телёнок не выжил': calv.filter(c => c.note.includes('не выжил')).length,
  'двойни (строк)': calv.filter(c => c.note.includes('двойня')).length,
});

// ===================== 7. Контрольные дойки =====================
const milkRows = S['Контрольные дойки'];
checkDates('Контрольные дойки', milkRows, 'Test date');
const seenMilk = new Set();
const milkByAnimal = new Map();
for (const r of milkRows) {
  const m = { row: r._row, inv: C.normInv(r['Animal ID']), date: C.parseDate(r['Test date']).iso, kg: C.normNumber(r['Milk (kg)']),
    fat: C.normNumber(r['Fat (%)']).value, scc: C.normNumber(r['SCC (x1000/ml)']).value, dim: C.normNumber(r['DIM']).value };
  const f = findByInv(m.inv, m.date); const a = f.animal;
  if (f.why) flag('Контрольные дойки', f.why, m.row, `инв. ${m.inv}, ${m.date}`, a);
  if (a?.sex === 'male') flag('Контрольные дойки', 'удой у бычка', m.row, `инв. ${m.inv}`, a);
  if (m.kg.kind === 'текст') add(stats['Контрольные дойки'], 'удой записан текстом с запятой («24,3»)');
  if (m.kg.value === 99.9) flag('Контрольные дойки', 'удой 99,9 кг (заглушка доильной системы)', m.row, `инв. ${m.inv}, ${m.date}`, a);
  else if (m.kg.value === 0) flag('Контрольные дойки', 'удой 0 кг', m.row, `инв. ${m.inv}, ${m.date}`, a);
  if (m.fat === null) add(stats['Контрольные дойки'], 'нет анализа лаборатории (жир, белок, соматика)');
  if (m.scc !== null && m.scc > 400) add(stats['Контрольные дойки'], 'соматика выше 400 тыс./мл (признак скрытого мастита)');
  const key = `${m.inv}|${m.date}`;
  if (seenMilk.has(key)) flag('Контрольные дойки', 'повтор: тот же номер и дата', m.row, key, a); else seenMilk.add(key);
  if (!a) continue;
  const last = (calvByAnimal.get(a) ?? []).map(c => c.date).filter(d => d && d <= m.date).sort().at(-1);
  if (!last) flag('Контрольные дойки', 'удой, а отёла в журнале нет', m.row, `инв. ${m.inv}, ${m.date}`, a);
  else if (m.dim !== null && Math.abs(C.daysBetween(last, m.date) - m.dim) > 5)
    flag('Контрольные дойки', 'дни лактации не сходятся с датой отёла', m.row, `инв. ${m.inv}: DIM ${m.dim}, по журналу ${C.daysBetween(last, m.date)}`, a);
  (milkByAnimal.get(a) ?? milkByAnimal.set(a, []).get(a)).push(m);
}
Object.assign(stats['Контрольные дойки'], { 'строк': milkRows.length, 'дат контроля': distinct(milkRows, 'Test date'), 'разных номеров': new Set(milkRows.map(r => C.normInv(r['Animal ID']))).size });

// ===================== 8. Ветжурнал =====================
checkDates('Ветжурнал', S['Ветжурнал'], 'Дата');
const byName = groupBy(reg.filter(a => a.name), a => a.name.toLowerCase());
const vet = S['Ветжурнал'].map(r => {
  const raw = C.cellText(r['Животное']);
  const x = { row: r._row, date: C.parseDate(r['Дата']).iso, raw, diag: C.normDiagnosis(r['Диагноз']), drug: C.cellText(r['Препарат']),
    wait: C.normNumber(r['Ожидание по молоку, дн.']).value, course: C.normNumber(r['Курс, дн.']).value, doctor: C.cellText(r['Ветврач']) };
  const m = raw.match(/^(\d+)(?:\s+(.+))?$/);
  x.how = !m ? 'только кличка' : m[2] ? 'номер и кличка' : 'номер';
  if (m) {
    const f = findByInv(Number(m[1]), x.date); x.animal = f.animal;
    if (f.why) flag('Ветжурнал', f.why, x.row, `${raw}, ${x.date}`, x.animal);
    if (m[2] && x.animal && x.animal.name?.toLowerCase() !== m[2].toLowerCase())
      flag('Ветжурнал', 'кличка не совпадает с реестром', x.row, `${raw}; в реестре «${x.animal.name ?? 'без клички'}»`, x.animal);
  } else {
    const n = byName.get(raw.toLowerCase())?.length ?? 0;
    if (n === 1) x.animal = byName.get(raw.toLowerCase())[0];
    flag('Ветжурнал', n === 0 ? 'только кличка, такой нет в реестре' : n === 1 ? 'только кличка (корову нашли)' : 'только кличка — не понять, какая корова',
      x.row, `«${raw}» — в реестре ${n} с такой кличкой`);
  }
  if (!x.diag) flag('Ветжурнал', 'диагноз не распознан', x.row, C.cellText(r['Диагноз']));
  return x;
});
// Продажа/выбраковка раньше, чем закончился срок ожидания после препарата
for (const x of vet) {
  const d = x.animal?.disposal ?? (regByInzh.get(x.animal?.inzh) ?? []).map(a => a.disposal).find(Boolean);
  if (!d || !x.wait || d.kind === 'гибель') continue;
  const days = C.daysBetween(x.date, d.date);
  if (days >= 0 && days <= x.course + x.wait)
    flag('Ветжурнал', 'продана/выбракована до конца срока ожидания', x.row, `инв. ${x.animal.inv}: ${x.drug} ${x.date}, ${d.kind} ${d.date}`, x.animal);
}
const vetByAnimal = groupBy(vet, x => x.animal);
Object.assign(stats['Ветжурнал'], {
  'строк': vet.length, 'как указано животное': tally(vet, x => x.how),
  'диагноз: написаний / на самом деле': `${distinct(S['Ветжурнал'], 'Диагноз')} / ${new Set(vet.map(x => x.diag).filter(Boolean)).size}`,
  'коров, у которых одна болезнь 3+ раза': [...vetByAnimal.values()].filter(l => Object.values(tally(l, x => x.diag)).some(n => n >= 3)).length,
  'всего по ветврачам': tally(vet, x => x.doctor), 'только кличка — по ветврачам': tally(vet.filter(x => x.how === 'только кличка'), x => x.doctor),
});

// ===================== 9. Ветмероприятия =====================
const vmRows = S['Ветмероприятия'];
checkDates('Ветмероприятия', vmRows, 'Дата');
const seenVm = new Set(); const positives = []; const lastVm = new Map();
for (const r of vmRows) {
  const z = C.normInzh(r['ИНЖ']); const date = C.parseDate(r['Дата']).iso; const ev = C.cellText(r['Мероприятие']);
  if (z.kind !== 'правильный') add(stats['Ветмероприятия'], `ИНЖ: ${z.kind}`);
  const a = regByInzh.get(z.value)?.[0];
  if (!a) flag('Ветмероприятия', 'ИНЖ нет в реестре', r._row, C.cellText(r['ИНЖ']));
  else if (a.end && date > a.end) flag('Ветмероприятия', 'запись после выбытия животного', r._row, `${z.value}, ${date}`, a);
  else if (a.start && date < a.start) flag('Ветмероприятия', 'запись раньше рождения/поступления', r._row, `${z.value}, ${date}`, a);
  const key = `${z.value}|${date}|${ev}`;
  if (seenVm.has(key)) flag('Ветмероприятия', 'повтор той же записи', r._row, key, a); else seenVm.add(key);
  if (C.normResult(r['Результат']) === 'positive') positives.push({ a, date, ev });
  if (a && (!lastVm.get(a) || lastVm.get(a) < date)) lastVm.set(a, date);
}
const posAnimals = new Set(positives.map(p => p.a).filter(Boolean));
Object.assign(stats['Ветмероприятия'], {
  'строк': vmRows.length, 'мероприятия': tally(vmRows, r => C.cellText(r['Мероприятие'])),
  'ИНЖ: разных написаний / животных': `${distinct(vmRows, 'ИНЖ')} / ${new Set(vmRows.map(r => C.normInzh(r['ИНЖ']).value)).size}`,
  'результат: написаний': distinct(vmRows, 'Результат'), 'результат': tally(vmRows, r => ({ negative: 'отрицательный', positive: 'положительный' })[C.normResult(r['Результат'])]),
  'положительные результаты': tally(positives, p => p.ev),
  'животных с положительным результатом': posAnimals.size, 'из них по реестру «в стаде»': [...posAnimals].filter(a => a.status === 'в стаде').length,
});

// ===================== 10. Перемещения =====================
const mvRows = S['Перемещения'];
checkDates('Перемещения', mvRows, 'Дата');
const moves = mvRows.map(r => {
  const x = { row: r._row, date: C.parseDate(r['Дата']).iso, inv: C.normInv(r['Инв. №']), from: C.normGroup(r['Откуда']),
    to: C.normGroup(r['Куда']), toRaw: C.cellText(r['Куда']), reason: C.cellText(r['Основание']) };
  const f = findByInv(x.inv, x.date); x.animal = f.animal;
  if (f.why === 'номера нет в реестре') add(stats['Перемещения'], 'номера нет в реестре (бычки, не внесённые в реестр)');
  else if (f.why) flag('Перемещения', f.why, x.row, `инв. ${x.inv}, ${x.date}`, x.animal);
  if (!x.toRaw) flag('Перемещения', 'не указано, куда переведена', x.row, `инв. ${x.inv}, «${x.reason ?? '—'}»`);
  if (!x.reason) add(stats['Перемещения'], 'не указано основание');
  return x;
});
for (const [a, list] of groupBy(moves, x => x.animal)) {
  list.sort((p, q) => p.date.localeCompare(q.date) || p.row - q.row);
  for (let i = 1; i < list.length; i++)
    if (list[i].from && list[i - 1].to && list[i].from !== list[i - 1].to)
      flag('Перемещения', 'пропущен перевод: «откуда» ≠ прошлому «куда»', list[i].row, `инв. ${a.inv}: была в «${list[i - 1].to}», пишут из «${list[i].from}»`, a);
  const lastTo = list.findLast(x => x.to)?.to;
  if (a.status === 'в стаде' && a.group && lastTo && lastTo !== a.group)
    flag('Перемещения', 'группа в реестре ≠ последнему переводу', list.at(-1).row, `инв. ${a.inv}: в реестре «${a.group}», перевод в «${lastTo}»`, a);
}
Object.assign(stats['Перемещения'], {
  'строк': moves.length, 'группа: написаний / на самом деле': `${new Set(mvRows.flatMap(r => [C.cellText(r['Откуда']), C.cellText(r['Куда'])]).filter(Boolean)).size} / ${new Set(moves.flatMap(x => [x.from, x.to]).filter(Boolean)).size}`,
});

// ===================== 11. Полнота паспорта у животных в стаде =====================
// Для каждого животного в стаде: сколько обязательных частей паспорта есть.
const herd = reg.filter(a => a.status === 'в стаде' && (regByInzh.get(a.inzh)?.[0] ?? a) === a);
function passportParts(a) {
  const age = ageMonths(a, PERIOD.to);
  const parts = {
    'ИНЖ': !!a.inzh,
    'происхождение (мать или документ о покупке)': a.motherRaw ? !!a.mother : !!a.originNo,
    'ветмероприятия за 12 мес.': age < 3 || (lastVm.get(a) && C.daysBetween(lastVm.get(a), PERIOD.to) <= 365),
    'нет нестыковок в записях': !problemAnimals.has(a),
  };
  if (a.sex === 'female' && age >= 26) {
    parts['осеменения'] = insByAnimal.has(a);
    parts['отёлы'] = calvByAnimal.has(a);
    parts['контрольные дойки'] = milkByAnimal.has(a);
  }
  return parts;
}
const missing = {}; let full = 0, sum = 0;
for (const a of herd) {
  const p = Object.entries(passportParts(a));
  const ok = p.filter(([, v]) => v).length;
  sum += ok / p.length; if (ok === p.length) full++;
  for (const [k, v] of p) if (!v) add(missing, k);
}
stats['Полнота'] = {
  'животных в стаде': herd.length, 'с полным паспортом': full, 'индекс полноты, %': Math.round(100 * sum / herd.length),
  'чего не хватает (животных)': missing, 'в стаде по группам': tally(herd, a => a.group),
  'всех животных с нестыковками (за 5 лет)': problemAnimals.size,
  'нестыковки у животных в стаде (животных)': herd.reduce((o, a) => { for (const p of problemAnimals.get(a) ?? []) add(o, p); return o; }, {}),
};

// ===================== Вывод =====================
mkdirSync('docs', { recursive: true });
writeFileSync('docs/data-stats.json', JSON.stringify({ file: FILE, generated: new Date().toISOString(), stats, examples }, null, 2));
for (const [sheet, s] of Object.entries(stats)) {
  console.log(`\n=== ${sheet}`);
  for (const [k, v] of Object.entries(s)) console.log(`  ${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
}
console.log('\nПримеры строк — в docs/data-stats.json');
