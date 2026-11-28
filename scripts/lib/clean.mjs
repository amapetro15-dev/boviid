// Чистка значений из Excel заказчика.
// Одни и те же вещи в таблицах записаны по-разному («голшт.», «Голштинская»,
// «KZT…», «T…», даты строкой и датой). Здесь всё приводится к одному виду.
// Этот файл используют и разбор данных (analyze-excel), и импорт в базу.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const ExcelJS = require('exceljs');

// Пустая ячейка: null, undefined, пустая строка или пробелы
export const isEmpty = v => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

// Текст ячейки (у ExcelJS бывают «богатые» ячейки и формулы)
export function cellText(v) {
  if (isEmpty(v)) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map(p => p.text).join('').trim() || null;
    if ('result' in v) return cellText(v.result);
    if (v.text) return String(v.text).trim() || null;
  }
  return String(v).trim();
}

// ---------- Даты ----------
// Встречаются: настоящая дата Excel, «08.06.2022», «23.04.22», «05/04/2022», «2022-05-12».
// Возвращает { iso: 'ГГГГ-ММ-ДД' | null, format: 'excel' | 'дд.мм.гггг' | ... | 'ошибка' }
export function parseDate(v) {
  if (isEmpty(v)) return { iso: null, format: 'пусто' };
  if (v instanceof Date) return { iso: v.toISOString().slice(0, 10), format: 'дата Excel' };
  const s = cellText(v);
  let m, d, mo, y, format;
  if ((m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/))) { [, d, mo, y] = m; format = 'дд.мм.гггг'; }
  else if ((m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2})$/))) { [, d, mo, y] = m; y = '20' + y; format = 'дд.мм.гг'; }
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) { [, d, mo, y] = m; format = 'дд/мм/гггг'; }
  else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) { [, y, mo, d] = m; format = 'гггг-мм-дд'; }
  else return { iso: null, format: 'ошибка' };
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(iso + 'T00:00:00Z');
  if (isNaN(dt) || dt.toISOString().slice(0, 10) !== iso) return { iso: null, format: 'ошибка' };
  return { iso, format };
}

// Разница в днях между двумя датами ISO (b - a)
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// ---------- Номера ----------
// ИНЖ по правилам РК: KZT + 9 цифр. В таблицах ещё «T123456789» (нет KZ) и «KZ T1 23456789» (пробелы).
export function normInzh(v) {
  const s = cellText(v);
  if (!s) return { value: null, kind: 'пусто' };
  const compact = s.toUpperCase().replace(/\s+/g, '');
  if (/^KZT\d{9}$/.test(compact)) {
    const kind = s === compact ? 'правильный' : /\s/.test(s) ? 'с пробелами' : 'строчными буквами';
    return { value: compact, kind };
  }
  if (/^T\d{9}$/.test(compact)) return { value: 'KZ' + compact, kind: 'без KZ' };
  return { value: null, kind: 'ошибка' };
}

// Инвентарный номер (ошейник): целое число
export function normInv(v) {
  const s = cellText(v);
  if (!s || !/^\d+$/.test(s)) return null;
  return Number(s);
}

// Число из ячейки: «24,3» (запятая) и 24.3 — одно и то же
export function normNumber(v) {
  if (isEmpty(v)) return { value: null, kind: 'пусто' };
  if (typeof v === 'number') return { value: v, kind: 'число' };
  const s = cellText(v).replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? { value: n, kind: 'текст' } : { value: null, kind: 'ошибка' };
}

// ---------- Справочники ----------
const lower = v => (cellText(v) || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

// Порода: 11 написаний → 4 породы
export function normBreed(v) {
  const s = lower(v);
  if (!s) return null;
  if (s.includes('ангус') || s === 'помесь') return 'Помесь (ангус × голштинская)';
  if (s.startsWith('голштино-фриз')) return 'Голштино-фризская';
  if (s.startsWith('голшт')) return 'Голштинская';
  if (s.startsWith('черно-пестр') || s === 'ч/п') return 'Чёрно-пёстрая';
  return null;
}

// Группа: 17–19 написаний → единые названия
const GROUPS = {
  'раздой': 'Раздой', 'новотельные': 'Новотельные', 'профилакторий': 'Профилакторий',
  'родильное': 'Родильное', 'сухостой': 'Сухостой', 'сухостойные': 'Сухостой',
  'дойное 1': 'Дойное 1', 'дойная гр. 1': 'Дойное 1', 'дойн.1': 'Дойное 1',
  'дойное 2': 'Дойное 2', 'дойная гр. 2': 'Дойное 2',
  'нетели': 'Нетели', 'телки случного возраста': 'Тёлки случного возраста',
  'телки 6-12 мес': 'Тёлки 6–12 мес', 'телки 6-12 мес.': 'Тёлки 6–12 мес',
  'телки 3-6 мес': 'Тёлки 3–6 мес', 'телята до 3 мес': 'Телята до 3 мес',
  'карантин': 'Карантин', 'госпиталь': 'Госпиталь',
};
export const normGroup = v => { const s = lower(v); return s ? (GROUPS[s] ?? null) : null; };

// Статус в реестре: 7 написаний → 4 состояния
export function normStatus(v) {
  const s = lower(v);
  if (s === 'в стаде') return 'в стаде';
  if (s.startsWith('продан')) return 'продана';
  if (s.startsWith('выбракован')) return 'выбракована';
  if (s.startsWith('погиб')) return 'пала';
  if (s.startsWith('выбыл')) return 'выбыла (причина не указана)';
  return null;
}

// Пол: «тёлка/тёлочка/т» → female, «бычок/б» → male
export function normSex(v) {
  const s = lower(v);
  if (['т', 'телка', 'телочка'].includes(s)) return 'female';
  if (['б', 'бычок'].includes(s)) return 'male';
  return null;
}

// Диагноз: 19 написаний → 12 диагнозов
export function normDiagnosis(v) {
  const s = lower(v);
  if (!s) return null;
  if (s.startsWith('мастит')) return 'Мастит клинический';
  if (s.includes('эндометрит')) return 'Эндометрит';
  if (s.includes('кетоз')) return 'Кетоз';
  if (s.includes('задержание последа')) return 'Задержание последа';
  if (s.includes('пододерматит')) return 'Пододерматит';
  if (s.includes('ламинит')) return 'Ламинит';
  if (s.includes('мортелларо')) return 'Болезнь Мортелларо';
  if (s.includes('язва подошвы')) return 'Язва подошвы';
  if (s.includes('хромота')) return 'Хромота';
  if (s.includes('прерывание стельности')) return 'Прерывание стельности (аборт)';
  if (s.includes('гипокальциемия')) return 'Гипокальциемия';
  if (s.includes('родильный парез')) return 'Родильный парез';
  return null;
}

// Результат исследования: «отр.», «отр», «-», «отрицательно» → negative; «пол.» → positive
export function normResult(v) {
  const s = lower(v);
  if (!s) return null;
  if (s === '-' || s.startsWith('отр')) return 'negative';
  if (s.startsWith('пол')) return 'positive';
  return 'unknown';
}

// Бык: в журналах записан кличкой, кодом, «кличка (код)», «кличка код», капсом.
// bulls — массив { code, name } из листа «Быки». Возвращает код быка или null.
export function makeBullMatcher(bulls) {
  const byCode = new Map(bulls.map(b => [b.code.toUpperCase(), b.code]));
  const byName = new Map(bulls.map(b => [lower(b.name), b.code]));
  return v => {
    const s = cellText(v);
    if (!s) return null;
    const code = s.toUpperCase().match(/[0-9]{3}HO[0-9]{5}|KZ-[A-Z]{2}-\d{4}/);
    if (code && byCode.has(code[0])) return byCode.get(code[0]);
    const name = lower(s.replace(/\(.*\)/, ''));
    return byName.get(name) ?? null;
  };
}
