// Загрузка файла контрольных доек (зоотехник, руководитель). Вручную удои не вводятся — только файлом
// из доильной системы и лаборатории (Excel или CSV). Перед записью — проверка: что примем, что отбросим и почему.
import { hasRole, refreshIndex, saveMilkUpload, milkUploads } from '../api.js';
import { icon } from '../icons.js';
import { $, esc, tag, empty, failed, busy, toast, humanError, fmtDate, fmtNum, fmtDec, hint, today } from '../ui.js';

// Как в файле могут называться столбцы (выгрузка доильной системы, Excel заказчика, русские названия)
const COLS = {
  inv: /^(animal\s*id|инв|номер|ошейник|cow)/i,
  date: /^(test\s*date|дата)/i,
  kg: /^(milk|удой)/i,
  fat: /^(fat|жир)/i,
  protein: /^(protein|белок)/i,
  scc: /^(scc|сомат)/i,
  dim: /^(dim|дн|день\s*лакт)/i,
};
const MAX_KG = 90;   // больше — ошибка прибора; 99,9 — заглушка доильной системы

export async function render(main, _p, { setTitle }) {
  setTitle('Контрольная дойка');
  if (!hasRole('zoo')) { main.innerHTML = empty('Файл контрольных доек загружает зоотехник.'); return; }
  main.innerHTML = `
    <section class="stack">
      <h2>Загрузить контрольную дойку</h2>
      <p class="muted">Файл из доильной системы и лаборатории: Excel (.xlsx) или CSV. Нужны столбцы: номер коровы (Animal ID), дата (Test date), удой, кг.
        Жир, белок, соматика и день лактации — если есть.</p>
      ${hint('Удои вручную не вводятся. Сначала система покажет, какие строки примет и какие отбросит, — запишет только после вашего подтверждения.')}
      <div class="field">
        <label for="milk-file">Файл</label>
        <input class="input" type="file" id="milk-file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="padding:10px 12px">
      </div>
      <div id="milk-check" aria-live="polite"></div>
    </section>
    <div class="section-title"><h2>Прошлые загрузки</h2></div>
    <div id="milk-history">${'<div class="skeleton" style="height:96px"></div>'}</div>`;
  $('#milk-file').addEventListener('change', e => e.target.files[0] && check(e.target.files[0]));
  history();
}

async function history() {
  const box = $('#milk-history');
  try {
    const rows = await milkUploads();
    box.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>Когда</th><th>Файл</th><th class="num">Строк</th><th class="num">Принято</th><th class="num">Отброшено</th></tr></thead>
      <tbody>${rows.map(u => `<tr><td>${new Date(u.uploaded_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
        <td>${esc(u.file_name)}</td><td class="num">${fmtNum(u.rows_total)}</td><td class="num">${fmtNum(u.rows_loaded)}</td><td class="num">${fmtNum(u.rows_skipped)}</td></tr>`).join('')}</tbody></table></div>`
      : empty('Загрузок ещё не было.');
  } catch (err) { box.innerHTML = failed(err); $('#retry')?.addEventListener('click', history); }
}

// ---------- Чтение файла ----------
async function readRows(file) {
  if (/\.csv$/i.test(file.name)) {
    const text = await file.text();
    const sep = (text.split('\n')[0].match(/;/g) ?? []).length > (text.split('\n')[0].match(/,/g) ?? []).length ? ';' : ',';
    return text.split(/\r?\n/).filter(l => l.trim()).map(l => l.split(sep).map(c => c.trim().replace(/^"|"$/g, '')));
  }
  if (!window.ExcelJS) await new Promise((ok, fail) => document.head.append(Object.assign(document.createElement('script'),
    { src: 'vendor/exceljs.min.js', onload: ok, onerror: () => fail(new Error('Не загрузилась библиотека Excel. Проверьте сеть.')) })));
  const wb = new window.ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  // лист с удоями: где есть столбец «удой/milk», иначе первый
  const ws = wb.worksheets.find(s => s.getRow(1).values.some(v => COLS.kg.test(String(v ?? '')))) ?? wb.worksheets[0];
  const rows = [];
  ws.eachRow(row => rows.push(row.values.slice(1).map(v => v instanceof Date ? v : v?.result ?? v?.text ?? v)));
  return rows;
}

const num = v => v === null || v === undefined || v === '' ? null : Number(String(v).replace(',', '.').replace(/\s/g, ''));
function isoDate(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/))) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

// ---------- Проверка перед записью ----------
async function check(file) {
  const box = $('#milk-check');
  box.innerHTML = '<div class="skeleton" style="height:160px" aria-label="Проверяю файл"></div>';
  let rows, index;
  try { [rows, index] = await Promise.all([readRows(file), refreshIndex()]); }
  catch (err) { box.innerHTML = failed(err, 'milk-retry'); $('#milk-retry').addEventListener('click', () => check(file)); return; }

  const head = (rows[0] ?? []).map(h => String(h ?? '').trim());
  const col = Object.fromEntries(Object.entries(COLS).map(([k, re]) => [k, head.findIndex(h => re.test(h))]));
  const missing = ['inv', 'date', 'kg'].filter(k => col[k] < 0);
  if (missing.length) {
    box.innerHTML = `<div class="state error" role="alert">${icon('alarm', { size: 32 })}<p>В файле не нашлись столбцы: ${missing.map(k => ({ inv: 'номер коровы', date: 'дата', kg: 'удой' })[k]).join(', ')}.
      Первая строка файла должна содержать названия столбцов, например «Animal ID, Test date, Milk (kg)».</p></div>`;
    return;
  }
  // номер ошейника → корова в стаде (или выбывшая не раньше даты контроля)
  const byInv = new Map();
  for (const a of index) (byInv.get(a.inv_no) ?? byInv.set(a.inv_no, []).get(a.inv_no)).push(a);
  const ok = [], skipped = [], seen = new Set();
  rows.slice(1).forEach((r, i) => {
    const line = i + 2, inv = String(r[col.inv] ?? '').trim(), date = isoDate(r[col.date]), kg = num(r[col.kg]);
    const skip = reason => skipped.push({ line, inv, date, reason });
    if (!inv) return skip('нет номера коровы');
    if (!date) return skip(`дата не распознана: «${r[col.date] ?? ''}»`);
    if (date > today()) return skip('дата в будущем');
    if (kg === 99.9) return skip('удой 99,9 — заглушка доильной системы');
    if (!kg || kg <= 0 || kg >= MAX_KG) return skip(`удой ${r[col.kg] ?? 'пусто'} — вне 0–${MAX_KG} кг`);
    const cow = (byInv.get(inv) ?? []).find(a => a.status === 'active') ?? null;
    if (!cow) return skip('коровы с таким номером в стаде нет');
    if (seen.has(cow.id + date)) return skip('повтор: та же корова и дата уже есть в файле');
    seen.add(cow.id + date);
    ok.push({ animal_id: cow.id, inv, record_date: date, yield_kg: kg, fat_pct: num(r[col.fat]), protein_pct: num(r[col.protein]), scc: num(r[col.scc]), dim: num(r[col.dim]) });
  });
  const dates = [...new Set(ok.map(x => x.record_date))].sort();
  box.innerHTML = `
    <div class="block stack">
      <h3>${esc(file.name)}</h3>
      <div class="kpis">
        <div class="kpi"><p class="label">Строк в файле</p><p class="value">${fmtNum(rows.length - 1)}</p></div>
        <div class="kpi"><p class="label">Будет записано</p><p class="value">${fmtNum(ok.length)}</p><p class="muted">${dates.length ? `контроль ${dates.length === 1 ? fmtDate(dates[0]) : `${fmtDate(dates[0])} – ${fmtDate(dates.at(-1))}`}` : ''}</p></div>
        <div class="kpi"><p class="label">Отброшено</p><p class="value">${fmtNum(skipped.length)}</p></div>
      </div>
      ${ok.length ? `<details><summary>Первые строки, которые будут записаны</summary><div class="table-wrap"><table>
        <thead><tr><th>Корова</th><th>Дата</th><th class="num">Удой, кг</th><th class="num">Жир, %</th><th class="num">Белок, %</th><th class="num">Соматика</th></tr></thead>
        <tbody>${ok.slice(0, 10).map(x => `<tr><td>${tag(x.inv)}</td><td>${fmtDate(x.record_date)}</td><td class="num">${fmtDec(x.yield_kg)}</td><td class="num">${fmtDec(x.fat_pct, 2)}</td><td class="num">${fmtDec(x.protein_pct, 2)}</td><td class="num">${x.scc ?? '—'}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      ${skipped.length ? `<details ${ok.length ? '' : 'open'}><summary>Почему отброшены ${fmtNum(skipped.length)} строк</summary><div class="table-wrap"><table>
        <thead><tr><th class="num">Строка</th><th>Номер</th><th>Дата</th><th>Причина</th></tr></thead>
        <tbody>${skipped.slice(0, 100).map(s => `<tr><td class="num">${s.line}</td><td>${esc(s.inv || '—')}</td><td>${s.date ? fmtDate(s.date) : '—'}</td><td>${esc(s.reason)}</td></tr>`).join('')}</tbody></table></div>
        ${skipped.length > 100 ? `<p class="muted small">Показаны первые 100.</p>` : ''}</details>` : ''}
      <p class="muted small">Если по корове на эту дату удой уже был загружен, он заменится значением из файла.</p>
      <p class="err" id="milk-err" role="alert" style="color:var(--alarm)"></p>
      ${ok.length ? `<button class="btn primary block" id="milk-save">Записать удои: ${fmtNum(ok.length)}</button>` : ''}
    </div>`;
  $('#milk-save')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      await saveMilkUpload({ file_name: file.name, rows_total: rows.length - 1, rows_loaded: ok.length, rows_skipped: skipped.length,
        report: skipped.slice(0, 200).map(s => ({ row: s.line, inv: s.inv, problem: s.reason })) }, ok.map(({ inv, ...x }) => x));
      box.innerHTML = `<div class="block"><p class="tip-title">${icon('ok')}Записано удоев: ${fmtNum(ok.length)}</p>
        <p class="muted">Паспорта коров и советы системы («удой упал», «низкий удой в «Раздое»») уже учитывают новые данные.</p></div>`;
      $('#milk-file').value = '';
      toast(`Контрольная дойка загружена: ${fmtNum(ok.length)} записей.`);
      history();
    } catch (err) { $('#milk-err').textContent = `Не записано: ${humanError(err)}`; }
  }, 'Записываю…'));
}
