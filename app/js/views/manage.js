// «Управление» (руководитель): сотрудники, реестр коров, справочники.
// Права проверяет база и серверная функция admin-users; здесь только интерфейс.
import { employees, adminUsers, me, searchAnimals, saveAnimal, deleteAnimal, dict, saveDictRow, getAnimal } from '../api.js';
import { icon } from '../icons.js';
import { $, $$, esc, tag, sheet, closeSheet, toast, busy, humanError, empty, failed, fmtDate, hint } from '../ui.js';
import { ROLE_NAMES, STATUS_NAMES } from '../settings.js';

export async function render(main, [tab = 'staff'], { setTitle, go }) {
  const titles = { staff: 'Сотрудники', animals: 'Реестр коров', dicts: 'Справочники' };
  setTitle(titles[tab] ?? 'Управление');
  main.innerHTML = `<div class="chips no-print" role="tablist" aria-label="Разделы управления" style="margin-bottom:16px">
    ${Object.entries(titles).map(([k, n]) => `<a class="chip small" role="tab" href="#/manage/${k}" aria-selected="${k === tab}" aria-pressed="${k === tab}">${n}</a>`).join('')}</div>
    <div id="tab"></div>`;
  const box = $('#tab');
  if (tab === 'animals') return animals(box);
  if (tab === 'dicts') return dicts(box);
  return staff(box);
}

// ===================== Сотрудники =====================
async function staff(box) {
  box.innerHTML = '<div class="skeleton" style="height:320px"></div>';
  let list;
  try { list = await employees(); } catch (err) { box.innerHTML = failed(err); $('#retry')?.addEventListener('click', () => staff(box)); return; }
  box.innerHTML = `
    <div class="row wrap" style="margin-bottom:16px"><p class="grow muted">Всего: ${list.length}. Логин составляется сам: три буквы должности, точка, фамилия латиницей.</p>
      <button class="btn primary" id="add">${icon('userPlus')}Добавить сотрудника</button></div>
    <div class="table-wrap"><table>
      <thead><tr><th>ФИО</th><th>Логин</th><th>Должность</th><th>Доступ</th><th>Действия</th></tr></thead>
      <tbody>${list.map(e => `<tr>
        <td>${esc(e.full_name)}${e.id === me.id ? ' <span class="muted">(вы)</span>' : ''}</td>
        <td><code>${esc(e.login)}</code></td>
        <td>${esc([e.role, ...(e.extra_roles ?? [])].map(r => ROLE_NAMES[r]).join(', '))}</td>
        <td>${e.active ? (e.must_change_password ? '<span class="badge sky">Ждёт смены пароля</span>' : '<span class="badge">Включён</span>') : '<span class="badge alarm">Отключён</span>'}</td>
        <td><div class="row wrap">
          <button class="btn quiet" data-act="reset" data-id="${e.id}">${icon('key', { size: 20 })}Сбросить пароль</button>
          ${e.id !== me.id ? `<button class="btn quiet" data-act="${e.active ? 'off' : 'on'}" data-id="${e.id}">${icon(e.active ? 'block' : 'ok', { size: 20 })}${e.active ? 'Отключить' : 'Включить'}</button>
          <button class="btn quiet" data-act="edit" data-id="${e.id}">${icon('edit', { size: 20 })}Должность</button>
          <button class="btn quiet" data-act="del" data-id="${e.id}" style="color:var(--alarm)">${icon('trash', { size: 20 })}Удалить</button>` : ''}
        </div></td></tr>`).join('')}</tbody></table></div>`;
  const find = id => list.find(e => e.id === id);
  $('#add').addEventListener('click', () => staffForm(null, () => staff(box)));
  $$('[data-act]', box).forEach(b => b.addEventListener('click', () => {
    const e = find(b.dataset.id);
    ({ reset: () => resetPassword(e), off: () => setActive(e, false, () => staff(box)), on: () => setActive(e, true, () => staff(box)),
       edit: () => staffForm(e, () => staff(box)), del: () => removeEmployee(e, () => staff(box)) })[b.dataset.act]();
  }));
}

function rolesPicker(main = 'vet', extra = []) {
  return `<fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label" style="font-weight:500;margin-bottom:6px">Должность</legend>
      <div class="chips">${Object.entries(ROLE_NAMES).map(([k, n]) => `<button type="button" class="chip" data-role="${k}" aria-pressed="${k === main}">${n}</button>`).join('')}</div></fieldset>
    <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label" style="font-weight:500;margin-bottom:6px">Совмещает (необязательно)</legend>
      <div class="chips">${Object.entries(ROLE_NAMES).filter(([k]) => k !== 'ruk').map(([k, n]) => `<button type="button" class="chip small" data-extra="${k}" aria-pressed="${extra.includes(k)}">${n}</button>`).join('')}</div></fieldset>`;
}

function staffForm(emp, done) {
  const sh = sheet({ title: emp ? `Должность: ${esc(emp.full_name)}` : 'Новый сотрудник', body: `
    <form class="stack" id="sf" novalidate>
      <div class="field"><label for="fio">ФИО</label><input class="input" id="fio" value="${esc(emp?.full_name ?? '')}" autocomplete="off" aria-describedby="fio-err" placeholder="Айгерим Сапарова">
        <p class="err" id="fio-err"></p></div>
      ${rolesPicker(emp?.role ?? 'vet', emp?.extra_roles ?? [])}
      ${emp ? '<p class="muted small">При смене основной должности меняется и логин (первые три буквы).</p>' : ''}
      <p class="err" id="sf-err" role="alert" style="color:var(--alarm)"></p>
      <button class="btn primary block" id="sf-save">${emp ? 'Сохранить' : 'Создать и показать пароль'}</button>
    </form>` });
  const el = sh.el;
  let role = emp?.role ?? 'vet';
  const extra = new Set(emp?.extra_roles ?? []);
  $$('[data-role]', el).forEach(b => b.addEventListener('click', () => { role = b.dataset.role; $$('[data-role]', el).forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  $$('[data-extra]', el).forEach(b => b.addEventListener('click', () => {
    extra.has(b.dataset.extra) ? extra.delete(b.dataset.extra) : extra.add(b.dataset.extra);
    b.setAttribute('aria-pressed', String(extra.has(b.dataset.extra)));
  }));
  $('#sf', el).addEventListener('submit', async e => {
    e.preventDefault();
    const fio = $('#fio', el).value.trim();
    if (fio.split(/\s+/).length < 2) { $('#fio-err', el).textContent = 'Введите имя и фамилию: из фамилии составится логин.'; $('#fio', el).setAttribute('aria-invalid', 'true'); return; }
    await busy($('#sf-save', el), async () => {
      try {
        const extra_roles = [...extra].filter(r => r !== role);
        if (emp) {
          const r = await adminUsers({ action: 'update', id: emp.id, full_name: fio, role, extra_roles });
          closeSheet(); toast(`Сохранено. Логин: ${r.login}.`); done();
        } else {
          const r = await adminUsers({ action: 'create', full_name: fio, role, extra_roles });
          closeSheet(); showPassword(fio, r.login, r.temp_password); done();
        }
      } catch (ex) { $('#sf-err', el).textContent = humanError(ex); }
    });
  });
}

// Логин и временный пароль показываются один раз
function showPassword(name, login, password) {
  const sh = sheet({ title: 'Передайте сотруднику', body: `
    <div class="stack">
      <p>${esc(name)}</p>
      <div class="block" style="background:var(--bg)"><p class="muted small">Логин</p><p style="font-size:22px"><b>${esc(login)}</b></p>
        <p class="muted small" style="margin-top:8px">Временный пароль</p><p style="font-size:22px" class="num"><b>${esc(password)}</b></p></div>
      <p class="badge alarm">${icon('warning', { size: 18 })}Пароль показывается один раз. При первом входе сотрудник сменит его на свой.</p>
      <button class="btn block" id="copy">${icon('dict')}Скопировать логин и пароль</button>
      <button class="btn primary block" id="done">Готово, я записал</button>
    </div>` });
  $('#copy', sh.el).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(`BoviID\nЛогин: ${login}\nВременный пароль: ${password}`); toast('Скопировано.'); }
    catch { toast('Не удалось скопировать — перепишите вручную.', { kind: 'error' }); }
  });
  $('#done', sh.el).addEventListener('click', closeSheet);
}

function confirmSheet({ title, text, button, danger = false, onYes }) {
  const sh = sheet({ title, body: `<div class="stack"><p>${text}</p><p class="err" id="c-err" role="alert" style="color:var(--alarm)"></p>
    <button class="btn ${danger ? 'danger solid' : 'primary'} block" id="yes">${button}</button><button class="btn block" id="no">Отмена</button></div>` });
  $('#no', sh.el).addEventListener('click', closeSheet);
  $('#yes', sh.el).addEventListener('click', e => busy(e.currentTarget, async () => {
    try { await onYes(); } catch (ex) { $('#c-err', sh.el).textContent = humanError(ex); }
  }, 'Выполняю…'));
}

const resetPassword = e => confirmSheet({
  title: 'Сбросить пароль', text: `${esc(e.full_name)} получит новый временный пароль и при входе сменит его на свой. Старый пароль перестанет работать.`,
  button: 'Сбросить и показать пароль',
  onYes: async () => { const r = await adminUsers({ action: 'reset_password', id: e.id }); closeSheet(); showPassword(e.full_name, e.login, r.temp_password); },
});
const setActive = (e, active, done) => confirmSheet({
  title: active ? 'Включить доступ' : 'Отключить доступ',
  text: active ? `${esc(e.full_name)} снова сможет входить.` : `${esc(e.full_name)} не сможет входить. Все записи сотрудника останутся в истории.`,
  button: active ? 'Включить' : 'Отключить доступ', danger: !active,
  onYes: async () => { await adminUsers({ action: 'set_active', id: e.id, active }); closeSheet(); toast(active ? 'Доступ включён.' : 'Доступ отключён.'); done(); },
});
const removeEmployee = (e, done) => confirmSheet({
  title: 'Удалить сотрудника', text: `${esc(e.full_name)} больше не сможет входить, логин будет удалён. Записи сотрудника и его имя останутся в истории коров. Если человек может вернуться — лучше «Отключить».`,
  button: 'Удалить сотрудника', danger: true,
  onYes: async () => { await adminUsers({ action: 'delete', id: e.id }); closeSheet(); toast('Сотрудник удалён.'); done(); },
});

// ===================== Реестр коров =====================
async function animals(box) {
  box.innerHTML = `
    <div class="row wrap" style="margin-bottom:16px">
      <form class="input-group grow" id="af" role="search" style="min-width:240px">
        <label class="sr-only" for="aq">Номер, ИНЖ или кличка</label>
        <input class="input" id="aq" placeholder="Номер, ИНЖ или кличка" autocomplete="off"><button class="btn icon-btn" aria-label="Найти">${icon('search')}</button>
      </form>
      <button class="btn primary" id="anew">${icon('record')}Добавить животное</button>
    </div>
    ${hint('Корову продали, выбраковали или она пала — оформите «Выбытие» в её паспорте: история сохранится. Удалять стоит только ошибочные записи.')}
    <div id="ares" style="margin-top:16px">${empty('Найдите животное, чтобы изменить или удалить его.')}</div>`;
  const run = async () => {
    const q = $('#aq').value.trim(), res = $('#ares');
    if (!q) return;
    try {
      const rows = await searchAnimals(q, { limit: 50 });
      res.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>Номер</th><th>ИНЖ</th><th>Кличка</th><th>Статус</th><th>Рождение</th><th>Действия</th></tr></thead>
        <tbody>${rows.map(a => `<tr><td>${tag(a.inv_no, { muted: a.status !== 'active' })}</td><td class="num">${esc(a.inzh ?? '—')}</td><td>${esc(a.name ?? '—')}</td>
          <td>${STATUS_NAMES[a.status]}</td><td>${fmtDate(a.birth_date)}</td>
          <td><div class="row wrap"><a class="btn quiet" href="#/cow/${a.id}">Паспорт</a>
            <button class="btn quiet" data-edit="${a.id}">${icon('edit', { size: 20 })}Изменить</button>
            <button class="btn quiet" data-del="${a.id}" style="color:var(--alarm)">${icon('trash', { size: 20 })}Удалить</button></div></td></tr>`).join('')}</tbody></table></div>`
        : empty(`По запросу «${esc(q)}» никого нет.`);
      $$('[data-edit]', res).forEach(b => b.addEventListener('click', async () => animalForm(await getAnimal(b.dataset.edit), run)));
      $$('[data-del]', res).forEach(b => b.addEventListener('click', () => animalDelete(rows.find(r => r.id === b.dataset.del), run)));
    } catch (err) { res.innerHTML = failed(err); }
  };
  $('#af').addEventListener('submit', e => { e.preventDefault(); run(); });
  $('#anew').addEventListener('click', () => animalForm(null, run));
  $('#aq').focus();
}

async function animalForm(a, done) {
  const [groups, bulls] = await Promise.all([dict('groups'), dict('bulls')]);
  const f = (id, label, val = '', extra = '') => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" value="${esc(val ?? '')}" ${extra}></div>`;
  const opts = (list, val, name = x => x.name) => `<option value="">—</option>${list.map(x => `<option value="${x.id}" ${x.id == val ? 'selected' : ''}>${esc(name(x))}</option>`).join('')}`;
  const sh = sheet({ title: a ? `Изменить: ${esc(a.inv_no)}` : 'Новое животное', body: `
    <form class="stack" id="anf" novalidate>
      ${f('a-inv', 'Номер ошейника', a?.inv_no, 'inputmode="numeric" required')}
      ${f('a-inzh', 'ИНЖ (ушная бирка)', a?.inzh, 'placeholder="KZT123456789" autocapitalize="characters"')}
      ${f('a-name', 'Кличка', a?.name)}
      <div class="field"><label for="a-sex">Пол</label><select class="input" id="a-sex"><option value="F" ${a?.sex !== 'M' ? 'selected' : ''}>Тёлка / корова</option><option value="M" ${a?.sex === 'M' ? 'selected' : ''}>Бычок</option></select></div>
      ${f('a-birth', 'Дата рождения', a?.birth_date, 'type="date"')}
      ${f('a-breed', 'Порода', a?.breed ?? 'Голштинская')}
      <div class="field"><label for="a-group">Группа</label><select class="input" id="a-group">${opts(groups, a?.group_id)}</select></div>
      <div class="field"><label for="a-father">Отец (бык)</label><select class="input" id="a-father">${opts(bulls, a?.father_id, b => `${b.name} ${b.code}`)}</select></div>
      ${f('a-mother', 'Мать: номер ошейника', '', 'inputmode="numeric" placeholder="необязательно"')}
      <div class="field"><label for="a-origin">Происхождение</label><select class="input" id="a-origin">
        ${[['own', 'Собственного воспроизводства'], ['purchase', 'Покупка в Казахстане'], ['import', 'Импорт']].map(([v, n]) => `<option value="${v}" ${a?.origin === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      ${f('a-notes', 'Заметки', a?.notes)}
      <p class="err" id="an-err" role="alert" style="color:var(--alarm)"></p>
      <button class="btn primary block" id="an-save">${a ? 'Сохранить изменения' : 'Добавить животное'}</button>
    </form>` });
  const el = sh.el;
  $('#anf', el).addEventListener('submit', async e => {
    e.preventDefault();
    const v = id => $(`#${id}`, el).value.trim();
    const err = $('#an-err', el);
    const inzh = v('a-inzh').toUpperCase().replace(/\s/g, '').replace(/^T(\d{9})$/, 'KZT$1');
    if (!/^\d+$/.test(v('a-inv'))) { err.textContent = 'Номер ошейника — только цифры.'; $('#a-inv', el).focus(); return; }
    if (inzh && !/^KZT\d{9}$/.test(inzh)) { err.textContent = 'ИНЖ должен быть в виде KZT и 9 цифр, например KZT123456789.'; $('#a-inzh', el).focus(); return; }
    const row = { inv_no: v('a-inv'), inzh: inzh || null, name: v('a-name') || null, sex: v('a-sex'), birth_date: v('a-birth') || null,
      breed: v('a-breed') || null, group_id: v('a-group') ? +v('a-group') : null, father_id: v('a-father') ? +v('a-father') : null,
      origin: v('a-origin'), notes: v('a-notes') || null };
    if (a) row.id = a.id;
    if (v('a-mother')) {
      const m = (await searchAnimals(v('a-mother'))).find(x => x.inv_no === v('a-mother') && x.sex === 'F');
      if (!m) { err.textContent = `Корова с номером ${v('a-mother')} не найдена. Проверьте номер или оставьте поле пустым.`; return; }
      row.mother_id = m.id;
    }
    await busy($('#an-save', el), async () => {
      try {
        // офлайн-конфликт: если запись успели изменить, пока форма была открыта, — не затираем
        if (a) { const fresh = await getAnimal(a.id); if (fresh.updated_at !== a.updated_at) { err.textContent = 'Эту запись только что изменил другой сотрудник. Закройте окно и откройте заново.'; return; } }
        const saved = await saveAnimal(row); closeSheet(); toast(`Сохранено: ${saved.inv_no}.`); done();
      } catch (ex) { err.textContent = humanError(ex); }
    });
  });
}

function animalDelete(a, done) {
  const sh = sheet({ title: `Удалить ${esc(a.inv_no)}?`, body: `
    <div class="stack">
      <p>Удаление стирает животное и всю его историю. Если корову продали, выбраковали или она пала — закройте окно и оформите «Выбытие» в паспорте: история сохранится.</p>
      <div class="field"><label for="d-confirm">Для подтверждения введите номер ${tag(a.inv_no)}</label><input class="input" id="d-confirm" inputmode="numeric" autocomplete="off"></div>
      <p class="err" id="d-err" role="alert" style="color:var(--alarm)"></p>
      <button class="btn danger solid block" id="d-yes">Удалить навсегда</button>
      <button class="btn block" id="d-no">Отмена</button>
    </div>` });
  $('#d-no', sh.el).addEventListener('click', closeSheet);
  $('#d-yes', sh.el).addEventListener('click', e => {
    if ($('#d-confirm', sh.el).value.trim() !== a.inv_no) { $('#d-err', sh.el).textContent = `Введите номер ${a.inv_no} точно, чтобы подтвердить.`; return; }
    busy(e.currentTarget, async () => {
      try { await deleteAnimal(a.id); closeSheet(); toast(`Животное ${a.inv_no} удалено.`); done(); }
      catch (ex) { $('#d-err', sh.el).textContent = humanError(ex); }
    }, 'Удаляю…');
  });
}

// ===================== Справочники =====================
const DICTS = {
  drugs: { name: 'Препараты', cols: [['name', 'Название'], ['dose', 'Доза'], ['route', 'Способ'], ['course_days', 'Курс, дн.', 'number'],
    ['milk_withdrawal_days', 'Запрет молока, дн.', 'number'], ['meat_withdrawal_days', 'Запрет мяса, дн.', 'number']] },
  diagnoses: { name: 'Диагнозы', cols: [['name', 'Название'], ['category', 'Раздел', 'select', { udder: 'Вымя', reproduction: 'Воспроизводство', metabolic: 'Обмен веществ', hoof: 'Копыта', other: 'Другое' }],
    ['default_drug_id', 'Препарат по умолчанию', 'drug']] },
  procedures: { name: 'Ветмероприятия', cols: [['name', 'Название'], ['kind', 'Вид', 'select', { vaccination: 'Прививка', test: 'Исследование' }],
    ['product', 'Препарат или метод'], ['repeat_days', 'Повтор через, дн.', 'number']] },
  groups: { name: 'Группы', cols: [['name', 'Название'], ['kind', 'Тип', 'select', { newborn: 'Новорождённые', calves: 'Телята', heifers: 'Тёлки', breeding: 'Тёлки случного возраста',
    springers: 'Нетели', maternity: 'Родильное', fresh: 'Новотельные', high: 'Раздой', milking: 'Дойные', dry: 'Сухостой', hospital: 'Госпиталь', quarantine: 'Карантин', other: 'Другое' }],
    ['sort_order', 'Порядок', 'number']] },
};

async function dicts(box, table = 'drugs') {
  const d = DICTS[table];
  box.innerHTML = `<div class="chips" style="margin-bottom:16px">${Object.entries(DICTS).map(([k, v]) => `<button class="chip small" data-t="${k}" aria-pressed="${k === table}">${v.name}</button>`).join('')}</div>
    ${table === 'drugs' ? hint('Срок запрета мяса в Excel не вёлся — заполните его: по нему бухгалтерия видит запрет продажи на мясо.') : ''}
    <div id="dt">${'<div class="skeleton" style="height:240px"></div>'}</div>`;
  $$('[data-t]', box).forEach(b => b.addEventListener('click', () => dicts(box, b.dataset.t)));
  const [rows, drugs] = await Promise.all([dict(table), dict('drugs')]).catch(err => { $('#dt').innerHTML = failed(err); return [null]; });
  if (!rows) return;
  const show = (c, r) => c[2] === 'select' ? (c[3][r[c[0]]] ?? r[c[0]]) : c[2] === 'drug' ? (drugs.find(x => x.id === r[c[0]])?.name ?? '—') : (r[c[0]] ?? '—');
  $('#dt').innerHTML = `<div class="row" style="margin-bottom:12px"><span class="grow muted">Записей: ${rows.length}</span><button class="btn primary" id="dnew">${icon('record')}Добавить</button></div>
    <div class="table-wrap"><table><thead><tr>${d.cols.map(c => `<th>${c[1]}</th>`).join('')}<th></th></tr></thead>
    <tbody>${rows.map(r => `<tr>${d.cols.map(c => `<td class="${c[2] === 'number' ? 'num' : ''}">${esc(show(c, r))}</td>`).join('')}
      <td><button class="btn quiet" data-id="${r.id}">${icon('edit', { size: 20 })}Изменить</button></td></tr>`).join('')}</tbody></table></div>`;
  const form = r => {
    const sh = sheet({ title: r ? `Изменить: ${esc(r.name)}` : `Добавить: ${d.name.toLowerCase()}`, body: `<form class="stack" id="df" novalidate>
      ${d.cols.map(([k, label, type, map]) => `<div class="field"><label for="d-${k}">${label}</label>${
        type === 'select' ? `<select class="input" id="d-${k}">${Object.entries(map).map(([v, n]) => `<option value="${v}" ${r?.[k] === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`
        : type === 'drug' ? `<select class="input" id="d-${k}"><option value="">—</option>${drugs.map(x => `<option value="${x.id}" ${r?.[k] === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
        : `<input class="input" id="d-${k}" ${type === 'number' ? 'inputmode="numeric"' : ''} value="${esc(r?.[k] ?? '')}">`}</div>`).join('')}
      <p class="err" id="d-err" role="alert" style="color:var(--alarm)"></p>
      <button class="btn primary block" id="d-save">Сохранить</button></form>` });
    $('#df', sh.el).addEventListener('submit', async e => {
      e.preventDefault();
      const row = r ? { id: r.id } : {};
      for (const [k, , type] of d.cols) {
        const v = $(`#d-${k}`, sh.el).value.trim();
        row[k] = type === 'number' || type === 'drug' ? (v === '' ? null : Number(v)) : (v || null);
        if (type === 'number' && v !== '' && !(Number(v) >= 0)) { $('#d-err', sh.el).textContent = 'В числовых полях — только неотрицательные числа.'; return; }
      }
      if (!row.name) { $('#d-err', sh.el).textContent = 'Укажите название.'; return; }
      await busy($('#d-save', sh.el), async () => {
        try { await saveDictRow(table, row); closeSheet(); toast('Сохранено.'); dicts(box, table); }
        catch (ex) { $('#d-err', sh.el).textContent = humanError(ex); }
      });
    });
  };
  $('#dnew').addEventListener('click', () => form(null));
  $$('[data-id]', $('#dt')).forEach(b => b.addEventListener('click', () => form(rows.find(x => String(x.id) === b.dataset.id))));
}
