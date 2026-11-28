// Импорт Excel заказчика в базу Supabase: чтение → чистка → запись → отчёт.
// Запуск:  npm run import            — загрузить в базу
//          npm run import -- --dry-run — только посчитать, ничего не записывать
//          npm run import -- --update  — перезаписать уже загруженные строки (после исправлений в скрипте)
//
// Повторный запуск не создаёт дублей: у каждой записи постоянный id, вычисленный из
// «лист + строка Excel» (source_ref). Уже загруженные строки пропускаются.
// Отчёт: docs/import-report.md; строки, которые не удалось загрузить, — в таблице herd.import_issues.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { requireEnv } from './lib/env.mjs';
import { readWorkbook } from './lib/read-excel.mjs';
import * as C from './lib/clean.mjs';

const DRY = process.argv.includes('--dry-run');
const UPDATE = process.argv.includes('--update');
const FILE = process.argv.find(a => a.endsWith('.xlsx')) || 'data/Кейс 1. Набор данных (2).xlsx';
const BATCH = 1000;

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { db: { schema: 'herd' }, auth: { persistSession: false } });

// Постоянный id записи из её происхождения: одна и та же строка Excel всегда даёт один и тот же id
function idFrom(ref) {
  const h = createHash('sha1').update('boviid:' + ref).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

// ---------- Отчёт ----------
const report = {};   // лист → { 'строк в Excel', 'загружено', 'не загружено: причина', ... }
const issues = [];   // строки для herd.import_issues
const fixes = {};    // что исправили при чистке
let notLoaded = 0;   // строк Excel, которые не попали в базу
const bump = (sheet, key, n = 1) => { report[sheet] ??= {}; report[sheet][key] = (report[sheet][key] || 0) + n; };
const fixed = (key, n = 1) => { fixes[key] = (fixes[key] || 0) + n; };
function issue(sheet, row, problem, animal = null, loaded = false) {
  issues.push({ sheet, row_no: row._row, problem, animal_id: animal?.id ?? null,
    raw: Object.fromEntries(Object.entries(row).filter(([k]) => k !== '_row').map(([k, v]) => [k, C.cellText(v)])) });
  bump(sheet, loaded ? `загружено с замечанием: ${problem}` : `не загружено: ${problem}`);
  if (!loaded) notLoaded++;
}
// Посчитать исправления формата (для отчёта)
function noteDate(v) { const f = C.parseDate(v).format; if (f !== 'дата Excel' && f !== 'пусто' && f !== 'гггг-мм-дд') fixed('даты из текста в настоящие даты'); }
function noteInzh(z) { if (z.kind !== 'правильный' && z.kind !== 'пусто') fixed(`ИНЖ исправлен (${z.kind})`); }

console.log(`Читаю ${FILE} …`);
const S = await readWorkbook(FILE);

// ===================== Справочники из базы =====================
async function loadDict(table, cols = 'id, name') {
  const { data, error } = await db.from(table).select(cols);
  if (error) throw new Error(`Не читается herd.${table}: ${error.message}. Схема применена и herd открыта в Data API?`);
  return data;
}
const groupId = new Map((await loadDict('groups')).map(g => [g.name, g.id]));
const drugId = new Map((await loadDict('drugs')).map(d => [d.name, d.id]));
const diagId = new Map((await loadDict('diagnoses')).map(d => [d.name, d.id]));
const procId = new Map((await loadDict('procedures')).map(p => [p.name, p.id]));

// ===================== 1. Быки =====================
const bullRows = S['Быки'].map(r => ({ code: C.cellText(r['Код']), name: C.cellText(r['Кличка']), breed: C.cellText(r['Порода']),
  supplier: C.cellText(r['Поставщик']), country: C.cellText(r['Страна']) }));
if (!DRY) {
  const { error } = await db.from('bulls').upsert(bullRows, { onConflict: 'code', ignoreDuplicates: !UPDATE });
  if (error) throw new Error(`bulls: ${error.message}`);
}
const bullsInDb = DRY ? bullRows.map((b, i) => ({ ...b, id: i + 1 })) : await loadDict('bulls', 'id, code, name');
const bullCode = C.makeBullMatcher(bullsInDb);
const bullId = v => { const code = bullCode(v); return code ? bullsInDb.find(b => b.code === code).id : null; };
bump('Быки', 'строк в Excel', bullRows.length); bump('Быки', 'загружено', bullRows.length);

// ===================== 2. Реестр → животные =====================
const disposalByInzh = new Map();
for (const r of S['Выбытие']) { const z = C.normInzh(r['ИНЖ']).value; if (z) disposalByInzh.set(z, r); }
const REASON = { 'продажа': 'sold', 'продажа на племя': 'sold', 'выбраковка (продажа)': 'culled', 'вынужденная выбраковка': 'culled', 'гибель': 'dead' };
const STATUS = { 'в стаде': 'active', 'продана': 'sold', 'выбракована': 'culled', 'пала': 'dead' };
function originOf(text) {
  const s = (text || '').toLowerCase();
  if (s.startsWith('собствен')) return { origin: 'own', country: null };
  if (s.startsWith('импорт')) return { origin: 'import', country: text.split(',')[1]?.trim() || null };
  if (s.startsWith('покупка')) return { origin: 'purchase', country: text.split(',')[1]?.trim() || null };
  return { origin: null, country: null };
}

const animals = [];                 // все животные для записи
const byInzh = new Map();
for (const r of S['Реестр']) {
  bump('Реестр', 'строк в Excel');
  const z = C.normInzh(r['ИНЖ']); noteInzh(z);
  noteDate(r['Дата рождения']); noteDate(r['Дата поступления']);
  const inv = String(C.normInv(r['Инв. №']));
  const note = C.cellText(r['Примечание']);
  // Дубль по ИНЖ: одна корова в двух строках
  if (z.value && byInzh.has(z.value)) {
    const first = byInzh.get(z.value);
    if (note === 'перебиркована') {          // новая строка — новый номер на ошейнике
      first.altInv.push(first.inv_no); first.inv_no = inv;
      first.notes = `Перебиркована: прежний инв. № ${first.altInv.join(', ')}`;
      issue('Реестр', r, 'перебиркована — объединена с прежней строкой', first, true);
    } else {
      first.altInv.push(inv);
      issue('Реестр', r, 'дубль ИНЖ — объединена с первой строкой', first, true);
    }
    continue;
  }
  const disp = z.value ? disposalByInzh.get(z.value) : null;
  let status = STATUS[C.normStatus(r['Статус'])];
  if (!status) status = REASON[C.cellText(disp?.['Вид выбытия'])] ?? 'sold';
  if (C.normStatus(r['Статус'])?.startsWith('выбыла')) fixed('статус «выбыл(а)» уточнён по акту выбытия');
  const { origin, country } = originOf(C.cellText(r['Происхождение']));
  const ref = `Реестр:${z.value ?? 'стр.' + r._row}`;
  const a = {
    id: idFrom(ref), source_ref: ref, source: 'import', created_by: null,
    inv_no: inv, inzh: z.value, name: C.cellText(r['Кличка']), breed: C.normBreed(r['Порода']),
    sex: C.normSex(r['Пол']) === 'male' ? 'M' : 'F', birth_date: C.parseDate(r['Дата рождения']).iso,
    father_id: bullId(r['Отец']), group_id: status === 'active' ? groupId.get(C.normGroup(r['Группа'])) ?? null : null,
    origin, origin_country: country, origin_doc_no: C.cellText(r['Номер страны происхождения']),
    arrival_date: C.parseDate(r['Дата поступления']).iso, status,
    disposal_date: disp ? C.parseDate(disp['Дата']).iso : null, notes: note === 'проверить' ? null : note,
    // служебное (в базу не идёт)
    _row: r._row, motherRaw: C.cellText(r['Мать']), altInv: [],
  };
  if (!z.value) issue('Реестр', r, 'нет ИНЖ — загружена без ИНЖ', a, true);
  if (z.value) byInzh.set(z.value, a);
  animals.push(a);
}

// Найти животное по номеру ошейника на дату: номер «принадлежит» животному
// с рождения/поступления до выбытия (ошейник переходит к новой корове).
const byInv = new Map();
const indexInv = a => { for (const n of [a.inv_no, ...a.altInv]) (byInv.get(n) ?? byInv.set(n, []).get(n)).push(a); };
animals.forEach(indexInv);
function findByInv(inv, date) {
  const list = byInv.get(String(inv)) ?? [];
  const start = a => a.arrival_date ?? a.birth_date;
  return list.find(a => (!start(a) || start(a) <= date) && (!a.disposal_date || date <= a.disposal_date))
    ?? list.find(a => a.disposal_date && date > a.disposal_date && date <= addDays(a.disposal_date, 30)) // запись чуть позже акта
    ?? null;
}

// Мать
for (const a of animals) {
  if (!a.motherRaw) continue;
  const m = /^\d+$/.test(a.motherRaw) ? findByInv(a.motherRaw, a.birth_date) : byInzh.get(C.normInzh(a.motherRaw).value);
  if (m) a.mother_id = m.id;
  else issue('Реестр', { _row: a._row, 'Мать': a.motherRaw }, 'мать не найдена', a, true);
}

// ===================== 3. Осеменения (нужны раньше отёлов: отец телёнка) =====================
const insEvents = [];
const insByAnimal = new Map();
for (const r of S['Осеменения']) {
  bump('Осеменения', 'строк в Excel');
  noteDate(r['Дата']); noteDate(r['Дата УЗИ']);
  const date = C.parseDate(r['Дата']).iso;
  const a = findByInv(C.normInv(r['Инв. №']), date);
  if (!a) { issue('Осеменения', r, 'корова не найдена по номеру и дате'); continue; }
  const ref = `Осеменения:стр.${r._row}`;
  const bull = bullId(r['Бык']);
  const ev = { id: idFrom(ref), source_ref: ref, animal_id: a.id, type: 'insemination', event_date: date,
    author_name: C.cellText(r['Техник']),
    data: { bull_id: bull, sexed_semen: C.cellText(r['Семя с заданным полом']) === 'да', heat_detection: C.cellText(r['Как выявили готовность']) } };
  insEvents.push(ev);
  (insByAnimal.get(a) ?? insByAnimal.set(a, []).get(a)).push(ev);
  bump('Осеменения', 'загружено');
  const usg = C.cellText(r['Результат УЗИ']);
  if (usg) {
    const uref = `${ref}:УЗИ`;
    insEvents.push({ id: idFrom(uref), source_ref: uref, animal_id: a.id, type: 'pregnancy_check',
      event_date: C.parseDate(r['Дата УЗИ']).iso ?? date, author_name: C.cellText(r['Техник']),
      data: { result: usg === 'стельная' ? 'pregnant' : 'open', insemination_id: ev.id } });
    bump('Осеменения', 'из них с результатом УЗИ (отдельное событие)');
  }
}

// ===================== 4. Отёлы (и бычки, которых нет в реестре) =====================
// Акты выбытия по номеру — чтобы найти ИНЖ и судьбу бычков без паспорта
const disposalByInv = new Map();
for (const r of S['Выбытие']) { const n = String(C.normInv(r['Инв. №'])); (disposalByInv.get(n) ?? disposalByInv.set(n, []).get(n)).push(r); }
const calvEvents = [];
for (const r of S['Отёлы']) {
  bump('Отёлы', 'строк в Excel');
  noteDate(r['Дата отёла']);
  const date = C.parseDate(r['Дата отёла']).iso;
  const cow = findByInv(C.normInv(r['Инв. № коровы']), date);
  if (!cow) { issue('Отёлы', r, 'корова не найдена по номеру и дате'); continue; }
  const note = C.cellText(r['Примечание']) || '';
  const alive = !note.includes('не выжил');
  const sex = C.normSex(r['Пол телёнка']) === 'male' ? 'M' : 'F';
  const calfInv = C.normInv(r['Инв. № телёнка']);
  const calf = { sex, alive, weight_kg: C.normNumber(r['Вес телёнка, кг']).value, inv_no: calfInv ? String(calfInv) : null };
  if (alive && calfInv) {
    // телёнок в реестре: тот же номер, родился в этот день (±3 дня)
    let k = (byInv.get(String(calfInv)) ?? []).find(x => x.birth_date && Math.abs(C.daysBetween(x.birth_date, date)) <= 3);
    if (!k) {
      // бычка нет в реестре: создаём паспорт по журналу отёлов и акту продажи
      const d = (disposalByInv.get(String(calfInv)) ?? []).find(x => { const dd = C.parseDate(x['Дата']).iso; return dd >= date && !byInzh.has(C.normInzh(x['ИНЖ']).value); });
      const prior = (insByAnimal.get(cow) ?? []).filter(e => { const n = C.daysBetween(e.event_date, date); return n >= 255 && n <= 300; }).at(-1);
      const z = d ? C.normInzh(d['ИНЖ']).value : null;
      const ref = `Отёлы:стр.${r._row}:телёнок`;
      k = { id: idFrom(ref), source_ref: ref, source: 'import', created_by: null, inv_no: String(calfInv),
        inzh: z && !byInzh.has(z) ? z : null, sex, birth_date: date, mother_id: cow.id, father_id: prior?.data.bull_id ?? null,
        breed: cow.breed, origin: 'own', status: d ? REASON[C.cellText(d['Вид выбытия'])] ?? 'sold' : 'active',
        disposal_date: d ? C.parseDate(d['Дата']).iso : null,
        group_id: d ? null : groupId.get('Профилакторий') ?? null,   // не продан — значит, ещё на ферме
        notes: 'Паспорт создан при импорте: телёнка не было в реестре', altInv: [] };
      if (k.inzh) byInzh.set(k.inzh, k);
      animals.push(k); indexInv(k);
      bump('Отёлы', 'создано паспортов телят, которых не было в реестре');
      if (!d) issue('Отёлы', r, 'телёнок на ферме, но не внесён в реестр — паспорт создан', k, true);
    }
    calf.animal_id = k.id;
  }
  const lact = C.normNumber(r['№ лактации']).value;
  if (lact === 0) issue('Отёлы', r, '№ лактации = 0', cow, true);
  const ref = `Отёлы:стр.${r._row}`;
  calvEvents.push({ id: idFrom(ref), source_ref: ref, animal_id: cow.id, type: 'calving', event_date: date,
    data: { lactation_no: lact, ease: C.cellText(r['Ход отёла']), calves: [calf], notes: note || null } });
  bump('Отёлы', 'загружено');
}

// ===================== 5. Ветжурнал → лечение =====================
const vetEvents = [];
const byName = new Map();
for (const a of animals) if (a.name) { const n = a.name.toLowerCase(); byName.set(n, [...(byName.get(n) ?? []), a]); }
const drugByName = new Map((await loadDict('drugs', 'id, name, meat_withdrawal_days')).map(d => [d.name, d]));
for (const r of S['Ветжурнал']) {
  bump('Ветжурнал', 'строк в Excel');
  noteDate(r['Дата']);
  const date = C.parseDate(r['Дата']).iso;
  const raw = C.cellText(r['Животное']);
  const m = raw.match(/^(\d+)(?:\s+(.+))?$/);
  let a = m ? findByInv(m[1], date) : null;
  if (!m) {
    const same = byName.get(raw.toLowerCase()) ?? [];
    if (same.length === 1) a = same[0];
    else { issue('Ветжурнал', r, 'корова указана только кличкой, таких в реестре несколько — привязать вручную'); continue; }
  }
  if (!a) { issue('Ветжурнал', r, 'корова не найдена по номеру и дате'); continue; }
  const diag = C.normDiagnosis(r['Диагноз']);
  const drugName = C.cellText(r['Препарат']);
  const drug = drugByName.get(drugName);
  const course = C.normNumber(r['Курс, дн.']).value ?? 1;
  const wait = C.normNumber(r['Ожидание по молоку, дн.']).value ?? 0;
  const ref = `Ветжурнал:стр.${r._row}`;
  vetEvents.push({ id: idFrom(ref), source_ref: ref, animal_id: a.id, type: 'treatment', event_date: date,
    author_name: C.cellText(r['Ветврач']),
    milk_ban_until: wait > 0 ? addDays(date, course - 1 + wait) : null,
    meat_ban_until: drug?.meat_withdrawal_days ? addDays(date, course - 1 + drug.meat_withdrawal_days) : null,
    data: { diagnosis_id: diagId.get(diag) ?? null, diagnosis: diag, drug_id: drug?.id ?? null, drug: drugName,
      dose: C.cellText(r['Доза']), route: C.cellText(r['Способ введения']), course_days: course, milk_withdrawal_days: wait } });
  bump('Ветжурнал', 'загружено');
}

// ===================== 6. Ветмероприятия → прививки и исследования =====================
const vmEvents = [];
const procKind = new Map((await loadDict('procedures', 'id, name, kind')).map(p => [p.name, p]));
for (const r of S['Ветмероприятия']) {
  bump('Ветмероприятия', 'строк в Excel');
  noteDate(r['Дата']);
  const z = C.normInzh(r['ИНЖ']); noteInzh(z);
  const a = byInzh.get(z.value);
  if (!a) { issue('Ветмероприятия', r, 'ИНЖ не найден в реестре'); continue; }
  const p = procKind.get(C.cellText(r['Мероприятие']));
  const result = C.normResult(r['Результат']);
  const ref = `Ветмероприятия:стр.${r._row}`;
  vmEvents.push({ id: idFrom(ref), source_ref: ref, animal_id: a.id, type: p?.kind === 'test' ? 'vet_test' : 'vaccination',
    event_date: C.parseDate(r['Дата']).iso,
    data: { procedure_id: p?.id ?? null, procedure: C.cellText(r['Мероприятие']), product: C.cellText(r['Препарат / метод']),
      series: C.cellText(r['Серия']), result: result === 'unknown' ? null : result } });
  bump('Ветмероприятия', 'загружено');
}

// ===================== 7. Перемещения =====================
const mvEvents = [];
for (const r of S['Перемещения']) {
  bump('Перемещения', 'строк в Excel');
  noteDate(r['Дата']);
  const date = C.parseDate(r['Дата']).iso;
  const a = findByInv(C.normInv(r['Инв. №']), date);
  if (!a) { issue('Перемещения', r, 'животное не найдено по номеру и дате'); continue; }
  const to = C.cellText(r['Куда']);
  if (!to) issue('Перемещения', r, 'не указано, куда переведена', a, true);
  const ref = `Перемещения:стр.${r._row}`;
  mvEvents.push({ id: idFrom(ref), source_ref: ref, animal_id: a.id, type: 'movement', event_date: date,
    data: { group_id: groupId.get(C.normGroup(to)) ?? null, from_group_id: groupId.get(C.normGroup(r['Откуда'])) ?? null,
      reason: C.cellText(r['Основание']) } });
  bump('Перемещения', 'загружено');
}

// ===================== 8. Выбытие =====================
const dispEvents = [];
for (const r of S['Выбытие']) {
  bump('Выбытие', 'строк в Excel');
  noteDate(r['Дата']);
  const z = C.normInzh(r['ИНЖ']); noteInzh(z);
  const date = C.parseDate(r['Дата']).iso;
  const a = (z.value && byInzh.get(z.value)) || animals.find(x => x.inv_no === String(C.normInv(r['Инв. №'])) && x.disposal_date === date)
    || (byInv.get(String(C.normInv(r['Инв. №']))) ?? []).find(x => x.status !== 'active' && !x.disposal_date);
  if (!a) { issue('Выбытие', r, 'животное не найдено ни по ИНЖ, ни по номеру'); continue; }
  if (!a.disposal_date) { a.disposal_date = date; fixed('дата выбытия поставлена по акту (ИНЖ в акте не записан)'); }
  const kind = C.cellText(r['Вид выбытия']);
  const ref = `Выбытие:стр.${r._row}`;
  dispEvents.push({ id: idFrom(ref), source_ref: ref, animal_id: a.id, type: 'disposal', event_date: date,
    data: { reason: REASON[kind] ?? 'sold', kind, cause: C.cellText(r['Причина']),
      weight_kg: C.normNumber(r['Живой вес, кг']).value, act_no: C.cellText(r['Акт №']) } });
  bump('Выбытие', 'загружено');
}

// ===================== 9. Контрольные дойки =====================
const milk = [];
const seenMilk = new Set();
for (const r of S['Контрольные дойки']) {
  bump('Контрольные дойки', 'строк в Excel');
  const date = C.parseDate(r['Test date']).iso;
  const kg = C.normNumber(r['Milk (kg)']);
  if (kg.kind === 'текст') fixed('удой из текста «24,3» в число');
  const a = findByInv(C.normInv(r['Animal ID']), date);
  if (!a) { issue('Контрольные дойки', r, 'корова не найдена по номеру и дате'); continue; }
  if (kg.value === 99.9) { issue('Контрольные дойки', r, 'удой 99,9 кг — заглушка доильной системы', a); continue; }
  if (!kg.value) { issue('Контрольные дойки', r, 'удой 0 кг или пусто', a); continue; }
  if (seenMilk.has(a.id + date)) { issue('Контрольные дойки', r, 'повтор: та же корова и дата', a); continue; }
  seenMilk.add(a.id + date);
  milk.push({ animal_id: a.id, record_date: date, yield_kg: kg.value, fat_pct: C.normNumber(r['Fat (%)']).value,
    protein_pct: C.normNumber(r['Protein (%)']).value, scc: C.normNumber(r['SCC (x1000/ml)']).value, dim: C.normNumber(r['DIM']).value });
  bump('Контрольные дойки', 'загружено');
}

// ===================== Запись в базу =====================
const events = [...insEvents, ...calvEvents, ...vetEvents, ...vmEvents, ...mvEvents, ...dispEvents]
  .map(e => ({ source: 'import', created_by: null, milk_ban_until: null, meat_ban_until: null, author_name: null, ...e }));
const animalRows = animals
  .sort((x, y) => (x.birth_date ?? '').localeCompare(y.birth_date ?? ''))  // матери раньше телят
  .map(({ _row, motherRaw, altInv, ...a }) => ({ mother_id: null, ...a }));

async function save(table, rows, onConflict) {
  let done = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + BATCH), { onConflict, ignoreDuplicates: !UPDATE });
    if (error) throw new Error(`${table}, строки ${i}–${i + BATCH}: ${error.message}`);
    done += Math.min(BATCH, rows.length - i);
    process.stdout.write(`\r  ${table}: ${done} из ${rows.length}`);
  }
  if (rows.length) process.stdout.write('\n');
}

if (!DRY) {
  console.log('Записываю в базу …');
  await save('animals', animalRows, 'id');
  await save('events', events, 'id');
  // одна «загрузка» на весь исторический файл
  let { data: upl } = await db.from('milk_uploads').select('id').eq('file_name', FILE).maybeSingle();
  if (!upl) {
    const res = await db.from('milk_uploads').insert({ file_name: FILE, uploaded_by: null }).select('id').single();
    if (res.error) throw new Error(`milk_uploads: ${res.error.message}`);
    upl = res.data;
  }
  const milkSkipped = issues.filter(i => i.sheet === 'Контрольные дойки');
  await db.from('milk_uploads').update({ rows_total: S['Контрольные дойки'].length, rows_loaded: milk.length,
    rows_skipped: milkSkipped.length, report: milkSkipped.slice(0, 200).map(i => ({ row: i.row_no, problem: i.problem })) }).eq('id', upl.id);
  await save('milk_records', milk.map(m => ({ ...m, upload_id: upl.id })), 'animal_id,record_date');
  await save('import_issues', issues, 'sheet,row_no,problem');
}

// ===================== Отчёт =====================
const herd = animalRows.filter(a => a.status === 'active');
const lines = [
  '# Отчёт импорта Excel → база',
  '',
  `Файл: \`${FILE}\`. Скрипт: \`scripts/import-excel.mjs\` (\`npm run import\`). Повторный запуск не создаёт дублей.`,
  `Сформирован: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC${DRY ? ' — ПРОБНЫЙ ПРОГОН, в базу ничего не записано' : ''}.`,
  '',
  '## Итог',
  '',
  `- Животных в базе: **${animalRows.length}**, из них в стаде **${herd.length}**.`,
  `- Событий: **${events.length}** (осеменения и УЗИ ${insEvents.length}, отёлы ${calvEvents.length}, лечение ${vetEvents.length}, прививки и исследования ${vmEvents.length}, переводы ${mvEvents.length}, выбытие ${dispEvents.length}).`,
  `- Контрольных доек: **${milk.length}**.`,
  `- Строк, которые не удалось загрузить: **${notLoaded}**. Они и строки с замечаниями лежат в таблице \`herd.import_issues\` с номером строки Excel.`,
  '',
  '## По листам',
  '',
  '| Лист | Что | Строк |',
  '|---|---|---:|',
  ...Object.entries(report).flatMap(([sheet, r]) => Object.entries(r).map(([k, v]) => `| ${sheet} | ${k} | ${v} |`)),
  '',
  '## Что исправлено при чистке',
  '',
  '| Исправление | Сколько |',
  '|---|---:|',
  ...Object.entries(fixes).filter(([, v]) => v).map(([k, v]) => `| ${k} | ${v} |`),
  '',
  'Кроме того, все написания пород, групп, диагнозов, быков, статусов и результатов исследований сведены к справочникам (см. `docs/data-report.md`).',
];
writeFileSync('docs/import-report.md', lines.join('\n') + '\n');
console.log(lines.slice(6, 12).join('\n'));
console.log('\nПо листам:');
for (const [sheet, r] of Object.entries(report)) console.log(`  ${sheet}: ${Object.entries(r).map(([k, v]) => `${k} ${v}`).join('; ')}`);
console.log('\nОтчёт: docs/import-report.md');
